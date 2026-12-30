const express = require('express');
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { v4: uuidv4 } = require('uuid');
const { helpers } = require('../db/database');
const { authenticate, requireRole } = require('../middleware/auth');
const {
  MAX_CAMERA_PEERS,
  sanitizeDevice,
  issueCameraSessionToken,
  issueViewerToken,
  verifyCameraSessionToken,
  extractBearerToken,
  createRateLimiter,
} = require('../services/streamAuth');
const router = express.Router();

const pairLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 15,
  message: 'Too many pairing attempts. Please wait a minute and try again.',
});

const refreshLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  message: 'Too many token refresh requests.',
});

function generatePairingToken() {
  // 16 hex chars (64 bits of cryptographic randomness)
  return crypto.randomBytes(8).toString('hex').toUpperCase();
}

function resolvePublicBaseUrl(req) {
  let baseUrl = (process.env.SERVER_URL || '').trim();
  let source = baseUrl ? 'env' : '';

  if (!baseUrl) {
    // 1. If this request arrived through a public tunnel / reverse proxy,
    //    use the public host the dashboard is currently being viewed on.
    const forwardedHost = (req.get('x-forwarded-host') || '').split(',')[0].trim();
    const requestHost = forwardedHost || req.get('host') || '';
    const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(requestHost);
    if (requestHost && !isLocalHost) {
      const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim();
      const proto = forwardedProto || (/(trycloudflare\.com|\.ts\.net)/i.test(requestHost) ? 'https' : req.protocol);
      baseUrl = `${proto}://${requestHost}`;
      source = 'request-host';
    }
  }

  if (!baseUrl) {
    // 2. Otherwise try the active Tailscale Funnel / Cloudflare Quick Tunnel URL
    try {
      const cfUrlFile = path.join(__dirname, '..', 'cloudflare_url.txt');
      if (fs.existsSync(cfUrlFile)) {
        const fileUrl = fs.readFileSync(cfUrlFile, 'utf8').trim();
        if (fileUrl) {
          baseUrl = fileUrl;
          source = 'tunnel';
        }
      }
    } catch (_) {}
  }

  if (!baseUrl) {
    // 3. Fall back to a LAN IP so phones on the same Wi-Fi can connect
    let host = req.get('host') || req.hostname || 'localhost:5173';
    if (host.includes('localhost') || host.includes('127.0.0.1')) {
      const interfaces = os.networkInterfaces();
      for (const name of Object.keys(interfaces)) {
        let found = false;
        for (const iface of interfaces[name] || []) {
          if (iface.family === 'IPv4' && !iface.internal) {
            host = host.replace(/localhost|127\.0\.0\.1/, iface.address);
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
    const proto = process.env.NODE_ENV === 'production' && !host.includes('192.168') && !host.includes('10.')
      ? 'https'
      : (req.get('x-forwarded-proto') || req.protocol);
    baseUrl = `${proto}://${host}`;
    source = 'lan';
  }

  return { baseUrl: baseUrl.replace(/\/+$/, ''), source };
}

router.get('/', authenticate, async (req, res) => {
  try {
    const { group, online, tag } = req.query;
    let devices;
    if (group) devices = await helpers.getDevicesByGroup(group);
    else if (online === '1') devices = await helpers.getOnlineDevices();
    else devices = await helpers.getAllDevices();

    const streamCtrl = req.app.get('streamController');
    const liveMap = streamCtrl?.getStreamingStates ? streamCtrl.getStreamingStates() : {};

    // Fetch tags and sanitize pairing_token out of list responses
    const safeDevices = [];
    for (const d of devices) {
      const tags = await helpers.getDeviceTags(d.id);
      const safe = sanitizeDevice(d);
      safe.tags = tags.map((t) => t.tag);
      const streamInfo = liveMap[d.id];
      if (streamInfo) {
        safe.is_streaming = Boolean(streamInfo.live);
        safe.stream_state = streamInfo.status;
        safe.active_stream_id = streamInfo.streamId;
        safe.transport_type = streamInfo.transport || '';
        safe.latency_ms = streamInfo.latencyMs ?? 0;
        safe.packet_loss = streamInfo.packetLoss ?? 0;
        safe.viewer_count = streamInfo.viewers ?? 0;
      } else {
        safe.is_streaming = false;
        safe.stream_state = d.is_online ? 'standby' : 'offline';
        safe.active_stream_id = null;
        safe.transport_type = '';
        safe.latency_ms = 0;
        safe.packet_loss = 0;
        safe.viewer_count = 0;
      }
      safeDevices.push(safe);
    }

    const filtered = tag ? safeDevices.filter((d) => d.tags.includes(tag)) : safeDevices;
    res.json({ devices: filtered });
  } catch (err) { console.error('[DEVICES]', err); res.status(500).json({ error: 'Failed' }); }
});

router.get('/:id', authenticate, async (req, res) => {
  const device = await helpers.getDeviceById(req.params.id);
  if (!device) return res.status(404).json({ error: 'Not found' });
  const tags = await helpers.getDeviceTags(device.id);
  const safe = sanitizeDevice(device);
  safe.tags = tags.map((t) => t.tag);
  res.json({ device: safe });
});

router.post('/', authenticate, requireRole('operator'), async (req, res) => {
  try {
    const { name, label, group_name } = req.body;
    const id = uuidv4();
    const token = generatePairingToken();
    await helpers.createDevice(id, name || 'Camera', label || '', group_name || 'Default', token);
    await helpers.addLog(null, 'device', 'system', `Device "${name || 'Camera'}" registered`, JSON.stringify({ device_id: id }));

    const io = req.app.get('io');
    if (io) {
      io.of('/production').emit('device:created', { id, name: name || 'Camera' });
    }

    res.status(201).json({ id, name: name || 'Camera', pairing_token: token });
  } catch (err) {
    console.error('[DEVICES] Create device error:', err);
    res.status(500).json({ error: 'Failed to create device: ' + (err.message || 'Server error') });
  }
});

router.put('/:id', authenticate, requireRole('operator'), async (req, res) => {
  const { name, label, group_name } = req.body;
  const d = await helpers.getDeviceById(req.params.id);
  if (!d) return res.status(404).json({ error: 'Not found' });
  await helpers.updateDeviceInfo(name || d.name, label ?? d.label, group_name || d.group_name, req.params.id);
  res.json({ success: true });
});

router.delete('/:id', authenticate, requireRole('production_admin'), async (req, res) => {
  try {
    const streamCtrl = req.app.get('streamController');
    if (streamCtrl?.disconnectDevice) {
      await streamCtrl.disconnectDevice(req.params.id, 'Device removed');
    }
    await helpers.deleteDevice(req.params.id);
    const io = req.app.get('io');
    if (io) {
      io.of('/production').emit('device:deleted', { id: req.params.id });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[DEVICES] Delete device error:', err);
    res.status(500).json({ error: 'Failed to delete device: ' + (err.message || 'Server error') });
  }
});

router.post('/:id/tags', authenticate, requireRole('operator'), async (req, res) => {
  await helpers.addDeviceTag(req.params.id, req.body.tag);
  res.json({ success: true });
});

router.delete('/:id/tags/:tag', authenticate, requireRole('operator'), async (req, res) => {
  await helpers.removeDeviceTag(req.params.id, req.params.tag);
  res.json({ success: true });
});

router.get('/:id/qr', authenticate, async (req, res) => {
  try {
    const d = await helpers.getDeviceById(req.params.id);
    if (!d) return res.status(404).json({ error: 'Not found' });
    const { baseUrl, source } = resolvePublicBaseUrl(req);
    const cameraUrl = `${baseUrl}/camera?token=${encodeURIComponent(d.pairing_token)}`;
    const qr = await QRCode.toDataURL(cameraUrl, { width: 400, margin: 2, color: { dark: '#00f0ff', light: '#0a0e1a' } });
    const isHttps = baseUrl.startsWith('https://');
    res.json({
      qr,
      pairing_token: d.pairing_token,
      camera_url: cameraUrl,
      base_url_source: source,
      is_https: isHttps,
      warning: isHttps ? '' : 'This link is HTTP/LAN only. Mobile browsers require HTTPS for camera access over 4G/5G (start Tailscale Funnel or Cloudflare Tunnel).',
    });
  } catch (err) { console.error('[DEVICES]', err); res.status(500).json({ error: 'QR failed' }); }
});

router.post('/:id/rotate-token', authenticate, requireRole('operator'), async (req, res) => {
  try {
    const d = await helpers.getDeviceById(req.params.id);
    if (!d) return res.status(404).json({ error: 'Not found' });
    const newToken = generatePairingToken();
    await helpers.updateDevicePairingToken(newToken, d.id);
    // Immediately kick any connected camera socket and invalidate old short-lived JWTs (fingerprint mismatch)
    const streamCtrl = req.app.get('streamController');
    if (streamCtrl?.disconnectDevice) {
      await streamCtrl.disconnectDevice(d.id, 'Pairing token rotated');
    }
    await helpers.addLog(null, 'device', 'system', `Pairing token rotated for "${d.name}"`, JSON.stringify({ device_id: d.id }));
    const { baseUrl, source } = resolvePublicBaseUrl(req);
    const cameraUrl = `${baseUrl}/camera?token=${encodeURIComponent(newToken)}`;
    const qr = await QRCode.toDataURL(cameraUrl, { width: 400, margin: 2, color: { dark: '#00f0ff', light: '#0a0e1a' } });
    res.json({
      qr,
      pairing_token: newToken,
      camera_url: cameraUrl,
      base_url_source: source,
      is_https: baseUrl.startsWith('https://'),
      message: 'Token rotated. Previous links and active camera sessions have been revoked.',
    });
  } catch (err) {
    console.error('[DEVICES] Rotate token error:', err);
    res.status(500).json({ error: 'Failed to rotate pairing token' });
  }
});

router.get('/:id/output-link', authenticate, async (req, res) => {
  try {
    const d = await helpers.getDeviceById(req.params.id);
    if (!d) return res.status(404).json({ error: 'Not found' });
    const issued = issueViewerToken({ scope: 'camera', deviceId: d.id });
    const { baseUrl } = resolvePublicBaseUrl(req);
    const outputPath = `/output/${encodeURIComponent(d.id)}?vt=${encodeURIComponent(issued.token)}`;
    const fwdHost = (req.get('x-forwarded-host') || '').split(',')[0].trim();
    const fwdProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim();
    res.json({
      device_id: d.id,
      device_name: d.name,
      url: `${baseUrl}${outputPath}`,
      local_url: `${fwdProto || req.protocol}://${fwdHost || req.get('host')}${outputPath}`,
      path: outputPath,
      viewer_token: issued.token,
      expires_at: issued.expiresAt,
      expires_in: issued.expiresIn,
      scope: issued.scope,
    });
  } catch (err) {
    console.error('[DEVICES] output-link error:', err);
    res.status(500).json({ error: 'Failed to generate isolated output link' });
  }
});

router.post('/pair', pairLimiter, async (req, res) => {
  try {
    const rawToken = String(req.body?.token || '').trim().toUpperCase();
    if (!rawToken) return res.status(400).json({ error: 'Token required' });
    const d = await helpers.getDeviceByPairingToken(rawToken);
    if (!d) return res.status(404).json({ error: 'Invalid or revoked pairing token' });

    const session = issueCameraSessionToken(d);
    res.json({
      device_id: d.id,
      device_name: d.name,
      session_token: session.token,
      session_id: session.sessionId,
      expires_at: session.expiresAt,
      expires_in: session.expiresIn,
      max_peers: MAX_CAMERA_PEERS,
      message: 'Paired',
    });
  } catch (err) {
    console.error('[DEVICES] pair error:', err);
    res.status(500).json({ error: 'Pairing failed' });
  }
});

router.post('/pair/refresh', refreshLimiter, async (req, res) => {
  try {
    const token = extractBearerToken(req);
    const verified = await verifyCameraSessionToken(token, helpers);
    if (!verified) {
      return res.status(401).json({ error: 'Camera session expired or revoked. Please re-pair.' });
    }
    const session = issueCameraSessionToken(verified.device, verified.payload.session_id);
    res.json({
      device_id: verified.device.id,
      device_name: verified.device.name,
      session_token: session.token,
      session_id: session.sessionId,
      expires_at: session.expiresAt,
      expires_in: session.expiresIn,
      max_peers: MAX_CAMERA_PEERS,
    });
  } catch (err) {
    console.error('[DEVICES] refresh error:', err);
    res.status(500).json({ error: 'Failed to refresh session' });
  }
});

router.post('/:id/tally', authenticate, requireRole('operator'), async (req, res) => {
  const { state } = req.body;
  if (!['off','preview','program'].includes(state)) return res.status(400).json({ error: 'Invalid state' });
  await helpers.updateTallyState(state, req.params.id);
  
  // Emit to production namespace so ProgramOutput switches instantly
  const io = req.app.get('io');
  if (io) {
    io.of('/production').emit('device:tally', { deviceId: req.params.id, state });
  }
  
  res.json({ success: true });
});

module.exports = router;
