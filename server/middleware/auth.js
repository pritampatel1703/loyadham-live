const jwt = require('jsonwebtoken');
const { helpers } = require('../db/database');
const {
  JWT_SECRET,
  extractBearerToken,
  verifyJwt,
  verifyCameraSessionToken,
  verifyViewerToken,
  isLocalStudioHttpRequest,
} = require('../services/streamAuth');

const JWT_EXPIRES = '24h';

// Role hierarchy (higher index = more permissions)
const ROLE_HIERARCHY = {
  viewer: 0,
  camera_operator: 1,
  operator: 2,
  production_admin: 3,
  super_admin: 4,
};

/**
 * Generate JWT token for a studio user
 */
function generateToken(user) {
  return jwt.sign(
    { type: 'user', id: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES }
  );
}

/**
 * Middleware: Authenticate studio operators/admins.
 * - Verifies Bearer user JWT strictly when provided (never accepts camera/viewer tokens).
 * - Permits direct loopback requests from the local studio PC ONLY when NODE_ENV !== 'production'
 *   and ENABLE_STRICT_AUTH !== 'true' and no external proxy/tunnel headers are present.
 * - Rejects unauthenticated requests arriving over Tailscale Funnel / Cloudflare Tunnel / remote IPs.
 */
function authenticate(req, res, next) {
  const token = extractBearerToken(req);
  if (token) {
    const payload = verifyJwt(token);
    if (!payload || (payload.type && payload.type !== 'user') || !payload.role) {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }
    req.user = payload;
    return next();
  }

  if (isLocalStudioHttpRequest(req)) {
    req.user = { id: 'local-admin', username: 'admin', role: 'super_admin', local: true };
    return next();
  }

  return res.status(401).json({ error: 'Authentication required' });
}

/**
 * Middleware: Allow authenticated studio users, verified short-lived camera publish sessions,
 * verified short-lived viewer tokens, or direct local studio loopback access (dev only).
 * Attaches req.streamAuth = { kind: 'user' | 'camera' | 'viewer', ... }.
 */
async function authenticateStreamAccess(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (token) {
      const camera = await verifyCameraSessionToken(token, helpers);
      if (camera) {
        req.streamAuth = { kind: 'camera', device: camera.device, payload: camera.payload };
        return next();
      }
      const viewer = verifyViewerToken(token);
      if (viewer) {
        req.streamAuth = { kind: 'viewer', payload: viewer };
        return next();
      }
      const user = verifyJwt(token);
      if (user && (!user.type || user.type === 'user') && user.role) {
        req.user = user;
        req.streamAuth = { kind: 'user', payload: user };
        return next();
      }
      return res.status(401).json({ error: 'Invalid or expired stream session token' });
    }

    if (isLocalStudioHttpRequest(req)) {
      req.user = { id: 'local-admin', username: 'admin', role: 'super_admin', local: true };
      req.streamAuth = { kind: 'user', payload: req.user };
      return next();
    }

    return res.status(401).json({ error: 'Authentication required for stream resources' });
  } catch (err) {
    console.error('[AUTH] authenticateStreamAccess error:', err);
    return res.status(500).json({ error: 'Authentication check failed' });
  }
}

/**
 * Middleware factory: Require minimum role level
 */
function requireRole(minRole) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const userLevel = ROLE_HIERARCHY[req.user.role] ?? -1;
    const requiredLevel = ROLE_HIERARCHY[minRole] ?? 999;
    if (userLevel < requiredLevel) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

/**
 * Middleware: Optional auth (attach user if token present, but don't block)
 */
function optionalAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (token) {
    const payload = verifyJwt(token);
    if (payload && (!payload.type || payload.type === 'user') && payload.role) {
      req.user = payload;
    }
  }
  next();
}

module.exports = {
  generateToken,
  authenticate,
  authenticateStreamAccess,
  requireRole,
  optionalAuth,
  JWT_SECRET,
  ROLE_HIERARCHY,
};
