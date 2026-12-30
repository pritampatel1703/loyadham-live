const express = require('express');
const crypto = require('crypto');
const fetch = require('node-fetch');
const { authenticateStreamAccess } = require('../middleware/auth');
const { createRateLimiter, getClientIp } = require('../services/streamAuth');

const router = express.Router();

const turnLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  keyFn: (req) => {
    const subject = req.streamAuth?.device?.id || req.streamAuth?.payload?.id || req.streamAuth?.payload?.scope || 'anon';
    return `${getClientIp(req)}:${subject}`;
  },
  message: 'TURN credential rate limit exceeded. Wait a moment before retrying.',
});

function getTurnTtlSeconds() {
  const n = parseInt(process.env.TURN_TTL_SECONDS || '3600', 10);
  if (!Number.isFinite(n)) return 3600;
  return Math.max(300, Math.min(86400, n));
}

function buildCustomTurnServers(ttlSeconds) {
  const rawUrls = (process.env.TURN_URLS || '').trim();
  if (!rawUrls) return [];
  const urls = rawUrls.split(',').map((u) => u.trim()).filter(Boolean);
  if (!urls.length) return [];

  const turnSecret = (process.env.TURN_SECRET || '').trim();
  if (turnSecret) {
    // RFC 8489 / coturn REST API time-limited HMAC-SHA1 credentials
    const unixExpiry = Math.floor(Date.now() / 1000) + ttlSeconds;
    const username = `${unixExpiry}:loyadham`;
    const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');
    return [{ urls, username, credential }];
  }

  const username = (process.env.TURN_USERNAME || '').trim();
  const credential = (process.env.TURN_CREDENTIAL || '').trim();
  if (username && credential) {
    return [{ urls, username, credential }];
  }
  return [];
}

function enrichTwilioServers(servers) {
  const list = Array.isArray(servers) ? servers.map((s) => ({ ...s })) : [];
  const hasTurns443 = list.some((s) => {
    const u = Array.isArray(s.urls) ? s.urls.join(',') : String(s.urls || s.url || '');
    return /turns:.*:443/i.test(u);
  });
  if (!hasTurns443) {
    const tcp443 = list.find((s) => {
      const u = Array.isArray(s.urls) ? s.urls.join(',') : String(s.urls || s.url || '');
      return /turn:global\.turn\.twilio\.com:443\?transport=tcp/i.test(u) && s.username && s.credential;
    });
    if (tcp443) {
      // Twilio documents turns:global.turn.twilio.com:443?transport=tcp for TURN over TLS 443.
      list.push({
        urls: 'turns:global.turn.twilio.com:443?transport=tcp',
        username: tcp443.username,
        credential: tcp443.credential,
      });
    }
  }
  return list;
}

router.get('/', authenticateStreamAccess, turnLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ttlSeconds = getTurnTtlSeconds();

  try {
    // 1. Custom coturn / TURN server if configured
    const customTurn = buildCustomTurnServers(ttlSeconds);
    if (customTurn.length > 0) {
      return res.json({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun.cloudflare.com:3478' },
          ...customTurn,
        ],
        ttl: ttlSeconds,
        provider: process.env.TURN_SECRET ? 'coturn-hmac' : 'custom-turn',
        hasRelay: true,
        fetchedAt: Date.now(),
      });
    }

    // 2. Twilio Network Traversal Service (short-lived ephemeral credentials)
    const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
    const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
    if (accountSid && authToken) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 7000) : null;
      try {
        const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Tokens.json`, {
          method: 'POST',
          headers: {
            Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: `Ttl=${ttlSeconds}`,
          ...(controller ? { signal: controller.signal } : {}),
        });
        const data = await response.json();
        if (response.ok && Array.isArray(data?.ice_servers) && data.ice_servers.length > 0) {
          const iceServers = enrichTwilioServers(data.ice_servers);
          const actualTtl = parseInt(data.ttl, 10) || ttlSeconds;
          return res.json({
            iceServers,
            ttl: actualTtl,
            provider: 'twilio-nts',
            hasRelay: iceServers.some((s) => /turns?:/i.test(Array.isArray(s.urls) ? s.urls.join(',') : String(s.urls || s.url || ''))),
            fetchedAt: Date.now(),
          });
        }
        console.warn('[TURN API] Twilio returned non-OK:', response.status, data?.message || 'unknown error');
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // 3. Optional non-production public OpenRelay opt-in ONLY (never used by default)
    if (process.env.ALLOW_PUBLIC_OPENRELAY === 'true' && process.env.NODE_ENV !== 'production') {
      return res.json({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
          { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
        ],
        ttl: 3600,
        provider: 'openrelay-dev',
        hasRelay: true,
        warning: 'Using public OpenRelay (development only). Configure Twilio NTS or coturn for production.',
        fetchedAt: Date.now(),
      });
    }

    // 4. Safe STUN-only fallback (no untrusted hardcoded third-party TURN credentials)
    return res.json({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
      ttl: 300,
      provider: 'stun-only',
      hasRelay: false,
      warning: 'No TURN relay configured or provider unreachable. Connections across strict 4G/5G CGNAT may fail.',
      fetchedAt: Date.now(),
    });
  } catch (error) {
    console.error('[TURN API] Error fetching ICE servers:', error.message || error);
    return res.status(502).json({ error: 'Failed to fetch ICE servers' });
  }
});

module.exports = router;
