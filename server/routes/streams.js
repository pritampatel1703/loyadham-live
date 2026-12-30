const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { helpers } = require('../db/database');
const { authenticate, authenticateStreamAccess, requireRole } = require('../middleware/auth');
const { issueViewerToken } = require('../services/streamAuth');
const router = express.Router();

router.get('/', authenticate, async (req, res) => {
  const streams = req.query.active === '1' ? await helpers.getActiveStreams() : await helpers.getAllStreams();
  res.json({ streams });
});

router.get('/:id', authenticate, async (req, res) => {
  const s = await helpers.getStreamById(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  res.json({ stream: s });
});

router.post('/', authenticate, requireRole('operator'), async (req, res) => {
  const { device_id, endpoint_url, protocol, resolution, fps, bitrate, codec } = req.body;
  const id = uuidv4();
  await helpers.createStream(id, device_id || null, endpoint_url || '', protocol || 'webrtc', 'connecting', resolution || '1920x1080', fps || 30, bitrate || 4000, codec || 'H264');
  await helpers.addLog(null, 'stream', 'system', 'Stream started', JSON.stringify({ stream_id: id, device_id }));
  res.status(201).json({ id, status: 'connecting' });
});

router.put('/:id/status', authenticate, requireRole('operator'), async (req, res) => {
  const { status, latency_ms, packet_loss, uptime_seconds } = req.body;
  await helpers.updateStreamStatus(status, latency_ms||0, packet_loss||0, uptime_seconds||0, req.params.id);
  res.json({ success: true });
});

router.post('/viewer-token', authenticate, async (req, res) => {
  try {
    const scope = req.body?.scope === 'camera' ? 'camera' : 'pgm';
    const deviceId = scope === 'camera' ? String(req.body?.device_id || '').trim() : null;
    if (scope === 'camera') {
      if (!deviceId) return res.status(400).json({ error: 'device_id required for camera scope' });
      const d = await helpers.getDeviceById(deviceId);
      if (!d) return res.status(404).json({ error: 'Device not found' });
    }
    const issued = issueViewerToken({ scope, deviceId });
    const path = scope === 'camera'
      ? `/output/${encodeURIComponent(deviceId)}?vt=${encodeURIComponent(issued.token)}`
      : `/output/pgm?vt=${encodeURIComponent(issued.token)}`;
    res.json({
      viewer_token: issued.token,
      scope: issued.scope,
      device_id: issued.deviceId,
      path,
      expires_at: issued.expiresAt,
      expires_in: issued.expiresIn,
    });
  } catch (err) {
    console.error('[STREAMS] viewer-token error:', err);
    res.status(500).json({ error: 'Failed to issue viewer token' });
  }
});

router.put('/:id/metrics', authenticateStreamAccess, async (req, res) => {
  if (req.streamAuth?.kind === 'viewer') {
    return res.status(403).json({ error: 'Viewers cannot update stream metrics' });
  }
  const existing = await helpers.getStreamById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Stream not found' });
  if (req.streamAuth?.kind === 'camera' && existing.device_id !== req.streamAuth.device.id) {
    return res.status(403).json({ error: 'Cannot update metrics for another device stream' });
  }
  const { bitrate, fps, latency_ms, packet_loss, resolution, uptime_seconds } = req.body;
  await helpers.updateStreamMetrics(bitrate||0, fps||0, latency_ms||0, packet_loss||0, resolution||'', uptime_seconds||0, req.params.id);
  res.json({ success: true });
});

router.post('/:id/end', authenticate, requireRole('operator'), async (req, res) => {
  await helpers.endStream(req.params.id);
  await helpers.addLog(null, 'stream', 'system', 'Stream ended', JSON.stringify({ stream_id: req.params.id }));
  res.json({ success: true });
});

module.exports = router;
