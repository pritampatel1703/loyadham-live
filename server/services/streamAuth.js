const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

// Never fall back to a hardcoded secret. Operators should set JWT_SECRET in server/.env
// for tokens that survive server restarts.
let JWT_SECRET = (process.env.JWT_SECRET || '').trim();
if (!JWT_SECRET) {
  JWT_SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('[SECURITY] JWT_SECRET is not set — generated an ephemeral signing secret for this process. Set JWT_SECRET in server/.env for persistent sessions.');
}

const parsePositiveInt = (val, fallback, min, max) => {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

const CAMERA_TOKEN_TTL_SECONDS = parsePositiveInt(process.env.CAMERA_TOKEN_TTL_SECONDS, 7200, 300, 86400);
const VIEWER_TOKEN_TTL_SECONDS = parsePositiveInt(process.env.VIEWER_TOKEN_TTL_SECONDS, 43200, 300, 86400);
const MAX_CAMERA_PEERS = parsePositiveInt(process.env.MAX_CAMERA_PEERS, 3, 1, 10);

const cloudflareUrlFile = path.join(__dirname, '..', 'cloudflare_url.txt');
let cachedTunnelOrigin = { origin: '', mtimeMs: -1, checkedAt: 0 };

function isStrictAuth() {
  return process.env.ENABLE_STRICT_AUTH === 'true' || process.env.NODE_ENV === 'production';
}

function pairingFingerprint(pairingToken) {
  if (!pairingToken) return '';
  return crypto.createHash('sha256').update(String(pairingToken)).digest('hex').slice(0, 16);
}

function issueCameraSessionToken(device, existingSessionId = null) {
  const sessionId = existingSessionId || crypto.randomUUID();
  const jti = crypto.randomUUID();
  const expiresIn = CAMERA_TOKEN_TTL_SECONDS;
  const expiresAt = Date.now() + expiresIn * 1000;
  const token = jwt.sign(
    {
      type: 'camera_publish',
      device_id: device.id,
      session_id: sessionId,
      pfp: pairingFingerprint(device.pairing_token),
      jti,
    },
    JWT_SECRET,
    { expiresIn }
  );
  return { token, sessionId, expiresAt, expiresIn };
}

function issueViewerToken({ scope = 'pgm', deviceId = null } = {}) {
  const normalizedScope = scope === 'camera' && deviceId ? 'camera' : 'pgm';
  const expiresIn = VIEWER_TOKEN_TTL_SECONDS;
  const expiresAt = Date.now() + expiresIn * 1000;
  const payload = {
    type: 'stream_viewer',
    scope: normalizedScope,
    jti: crypto.randomUUID(),
  };
  if (normalizedScope === 'camera') payload.device_id = String(deviceId);
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn });
  return { token, scope: normalizedScope, deviceId: payload.device_id || null, expiresAt, expiresIn };
}

function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (_) {
    return null;
  }
}

async function verifyCameraSessionToken(token, helpers) {
  const payload = verifyJwt(token);
  if (!payload || payload.type !== 'camera_publish' || !payload.device_id || !payload.pfp) {
    return null;
  }
  const device = await helpers.getDeviceById(payload.device_id);
  if (!device || !device.pairing_token) return null;
  if (pairingFingerprint(device.pairing_token) !== payload.pfp) return null;
  return { device, payload };
}

function verifyViewerToken(token) {
  const payload = verifyJwt(token);
  if (!payload || payload.type !== 'stream_viewer') return null;
  if (payload.scope === 'pgm') return payload;
  if (payload.scope === 'camera' && payload.device_id) return payload;
  return null;
}

function extractBearerToken(req) {
  const authHeader = req?.headers?.authorization || '';
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  const alt = req?.headers?.['x-stream-token'];
  if (typeof alt === 'string' && alt.trim()) return alt.trim();
  return '';
}

function extractSocketToken(socket) {
  const auth = socket?.handshake?.auth || {};
  if (typeof auth.token === 'string' && auth.token.trim()) return auth.token.trim();
  if (typeof auth.sessionToken === 'string' && auth.sessionToken.trim()) return auth.sessionToken.trim();
  if (typeof auth.viewerToken === 'string' && auth.viewerToken.trim()) return auth.viewerToken.trim();
  const hdr = socket?.handshake?.headers?.authorization || '';
  if (hdr.startsWith('Bearer ')) return hdr.slice(7).trim();
  return '';
}

function normalizeIp(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('::ffff:')) return s.slice(7);
  return s;
}

function isLoopbackIp(raw) {
  const ip = normalizeIp(raw);
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

function isLoopbackHost(raw) {
  const host = String(raw || '').trim().toLowerCase();
  if (!host) return false;
  return /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
}

function isLocalHeaders(headers, remoteAddress) {
  if (!isLoopbackIp(remoteAddress)) return false;
  if (!headers || typeof headers !== 'object') return false;

  // Reject any proxy/tunnel identity header from Tailscale Funnel or Cloudflare
  if (
    headers['cf-connecting-ip'] ||
    headers['cf-ray'] ||
    headers['true-client-ip'] ||
    headers['tailscale-user-login'] ||
    headers['tailscale-headers-info']
  ) {
    return false;
  }

  const forwardedFor = headers['x-forwarded-for'];
  if (forwardedFor) {
    const hops = String(forwardedFor).split(',').map((h) => h.trim()).filter(Boolean);
    if (hops.length === 0 || !hops.every(isLoopbackIp)) return false;
  }

  const realIp = headers['x-real-ip'];
  if (realIp && !isLoopbackIp(realIp)) return false;

  const forwardedHost = headers['x-forwarded-host'];
  if (forwardedHost) {
    const hosts = String(forwardedHost).split(',').map((h) => h.trim()).filter(Boolean);
    if (!hosts.every(isLoopbackHost)) return false;
  }

  const host = headers.host;
  if (host && !isLoopbackHost(host)) return false;

  const origin = headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (!isLoopbackHost(parsed.hostname)) return false;
    } catch (_) {
      return false;
    }
  }

  return true;
}

/**
 * Returns true ONLY for direct loopback requests from the studio PC itself
 * when strict auth / production mode is disabled. Any request arriving via
 * Tailscale Funnel, Cloudflare Tunnel, or a remote IP returns false.
 */
function isLocalStudioHttpRequest(req) {
  if (isStrictAuth()) return false;
  const remoteAddress = req?.socket?.remoteAddress || req?.connection?.remoteAddress || '';
  return isLocalHeaders(req?.headers, remoteAddress);
}

function isLocalStudioSocket(socket) {
  if (isStrictAuth()) return false;
  const remoteAddress = socket?.handshake?.address || socket?.conn?.remoteAddress || '';
  return isLocalHeaders(socket?.handshake?.headers, remoteAddress);
}

function sanitizeDevice(device) {
  if (!device || typeof device !== 'object') return device;
  const { pairing_token, ...safe } = device;
  return safe;
}

function getClientIp(req) {
  const cfIp = req?.headers?.['cf-connecting-ip'];
  if (cfIp) return normalizeIp(cfIp);
  const xff = req?.headers?.['x-forwarded-for'];
  if (xff) return normalizeIp(String(xff).split(',')[0]);
  return normalizeIp(req?.socket?.remoteAddress || req?.ip || 'unknown');
}

function createRateLimiter({ windowMs = 60_000, max = 20, keyFn = null, message = 'Too many requests. Please wait and retry.' } = {}) {
  const buckets = new Map();
  const MAX_BUCKETS = 2000;

  const prune = (now) => {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
    if (buckets.size > MAX_BUCKETS) {
      const excess = buckets.size - MAX_BUCKETS;
      let removed = 0;
      for (const key of buckets.keys()) {
        buckets.delete(key);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  };

  return (req, res, next) => {
    const now = Date.now();
    if (buckets.size > 200 && Math.random() < 0.05) prune(now);
    const key = keyFn ? keyFn(req) : getClientIp(req);
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

function getActiveTunnelOrigin() {
  const now = Date.now();
  if (now - cachedTunnelOrigin.checkedAt < 5000) return cachedTunnelOrigin.origin;
  cachedTunnelOrigin.checkedAt = now;
  try {
    if (!fs.existsSync(cloudflareUrlFile)) {
      cachedTunnelOrigin.origin = '';
      cachedTunnelOrigin.mtimeMs = -1;
      return '';
    }
    const stat = fs.statSync(cloudflareUrlFile);
    if (stat.mtimeMs !== cachedTunnelOrigin.mtimeMs) {
      const raw = fs.readFileSync(cloudflareUrlFile, 'utf8').trim();
      cachedTunnelOrigin.mtimeMs = stat.mtimeMs;
      try {
        cachedTunnelOrigin.origin = raw ? new URL(raw).origin : '';
      } catch (_) {
        cachedTunnelOrigin.origin = '';
      }
    }
  } catch (_) {
    cachedTunnelOrigin.origin = '';
  }
  return cachedTunnelOrigin.origin;
}

function isPrivateLanOrigin(origin) {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    return false;
  } catch (_) {
    return false;
  }
}

function getExplicitOrigins() {
  const set = new Set();
  const addCsv = (val) => {
    String(val || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((raw) => {
      try { set.add(new URL(raw).origin); } catch (_) { set.add(raw.replace(/\/+$/, '')); }
    });
  };
  addCsv(process.env.ALLOWED_ORIGINS);
  addCsv(process.env.CLIENT_URL);
  addCsv(process.env.SERVER_URL);
  if (!isStrictAuth()) {
    set.add('http://localhost:5173');
    set.add('https://localhost:5173');
    set.add('http://127.0.0.1:5173');
    set.add('http://localhost:3001');
    set.add('http://localhost:3000');
  }
  return set;
}

function isOriginAllowed(origin) {
  if (!origin) return true; // Same-origin / CLI / non-browser client
  const explicit = getExplicitOrigins();
  if (explicit.has(origin)) return true;
  const tunnelOrigin = getActiveTunnelOrigin();
  if (tunnelOrigin && origin === tunnelOrigin) return true;
  if (!isStrictAuth() && isPrivateLanOrigin(origin)) return true;
  return false;
}

function buildCorsOriginHandler() {
  return (origin, callback) => {
    if (isOriginAllowed(origin)) return callback(null, true);
    return callback(null, false);
  };
}

module.exports = {
  JWT_SECRET,
  CAMERA_TOKEN_TTL_SECONDS,
  VIEWER_TOKEN_TTL_SECONDS,
  MAX_CAMERA_PEERS,
  isStrictAuth,
  pairingFingerprint,
  issueCameraSessionToken,
  issueViewerToken,
  verifyJwt,
  verifyCameraSessionToken,
  verifyViewerToken,
  extractBearerToken,
  extractSocketToken,
  isLoopbackIp,
  isLocalStudioHttpRequest,
  isLocalStudioSocket,
  sanitizeDevice,
  getClientIp,
  createRateLimiter,
  getActiveTunnelOrigin,
  isOriginAllowed,
  buildCorsOriginHandler,
};
