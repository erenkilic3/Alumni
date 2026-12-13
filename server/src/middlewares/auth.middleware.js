/**
 * Authentication & Authorization Middleware
 *
 * Implements token extraction/verification, session attachment (`req.user`),
 * token revocation on logout, and role/ownership guards aligned with ddd.md:
 * - `authMiddleware`: Non-blocking context attacher (`req.user`, `req.auth`)
 * - `requireAuth`: Blocks unauthenticated requests (401 JSON or /login redirect)
 * - `requireRole(...roles)`: Enforces RBAC role authorization (ADMIN, ALUMNI, STUDENT)
 * - `requireOwnershipOrAdmin(paramKey)`: Enforces resource ownership or ADMIN bypass
 */

const crypto = require('crypto');
const UserModel = require('../models/user.model');
const db = require('../db');

const TOKEN_PREFIX = 'as_tok_';
const SUSPENDED_MESSAGE = 'This account has been suspended. Contact the site administrators if you think this is a mistake.';
const SESSION_COOKIE = 'as_session';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const revokedTokens = new Set(); // sha256 hashes of logged-out tokens

// Tokens are HMAC-signed with AUTH_SECRET from the environment. Without it, a secret is
// generated once and kept in the database (app_settings), so sessions and two-step sign-in
// secrets still survive restarts and deploys; with no database at all it is per process.
const SECRET_FROM_ENV = Boolean(process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32);
let AUTH_SECRET = SECRET_FROM_ENV ? process.env.AUTH_SECRET : crypto.randomBytes(32).toString('hex');
let secretSource = SECRET_FROM_ENV ? 'env' : 'process';
if (!SECRET_FROM_ENV) {
  console.warn('⚠️ AUTH_SECRET is not set (or shorter than 32 chars): using a secret kept in the database (or per process without one).');
  db.onConnect(async () => {
    const Settings = require('../models/settings.model');
    const stored = await Settings.get('auth_secret_fallback');
    if (typeof stored === 'string' && stored.length >= 32) AUTH_SECRET = stored;
    else await Settings.set('auth_secret_fallback', AUTH_SECRET);
    secretSource = 'database';
  });
}
/** The signing secret (also the key for sealing two-step sign-in secrets). */
const authSecret = () => AUTH_SECRET;

function sign(payloadB64) {
  return crypto.createHmac('sha256', AUTH_SECRET).update(payloadB64).digest('base64url');
}

/**
 * Single-purpose signed links (e.g. email confirmation). The purpose is part of the
 * signed input, so these can never be replayed as session tokens or vice versa.
 */
function signLink(purpose, data, ttlMs) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + ttlMs }), 'utf8').toString('base64url');
  const mac = crypto.createHmac('sha256', AUTH_SECRET).update(purpose + '.' + payload).digest('base64url');
  return `${payload}.${mac}`;
}

function verifyLink(purpose, token) {
  if (!token || typeof token !== 'string' || token.length > 2048) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const expected = Buffer.from(crypto.createHmac('sha256', AUTH_SECRET).update(purpose + '.' + payload).digest('base64url'));
  const actual = Buffer.from(token.slice(dot + 1));
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.exp || Date.now() > data.exp) return null;
    return data;
  } catch (err) {
    return null;
  }
}

/**
 * Issue a signed bearer token for an authenticated user
 * @param {Object} user
 * @returns {string}
 */
function issueToken(user, { sid = null } = {}) {
  const now = Date.now();
  const payload = Buffer.from(JSON.stringify({
    id: String(user.id),
    iat: now,
    exp: now + TOKEN_TTL_MS,
    ...(sid ? { sid } : {})
  }), 'utf8').toString('base64url');
  return `${TOKEN_PREFIX}${payload}.${sign(payload)}`;
}

/**
 * Mark a token as revoked (used on logout)
 * @param {string|null} token
 * @returns {boolean}
 */
function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function tokenExpiry(token) {
  try {
    const body = token.slice(TOKEN_PREFIX.length);
    const claims = JSON.parse(Buffer.from(body.slice(0, body.lastIndexOf('.')), 'base64url').toString('utf8'));
    if (claims && claims.exp) return new Date(claims.exp);
  } catch (err) { /* fall through */ }
  return new Date(Date.now() + TOKEN_TTL_MS);
}

function revokeToken(token) {
  if (!token || typeof token !== 'string') return false;
  const hash = tokenHash(token);
  revokedTokens.add(hash);
  // Persist so a logged-out token stays invalid after a restart.
  if (db.isDbConnected) {
    db.query(
      'INSERT INTO revoked_tokens (token_hash, expires_at) VALUES ($1, $2) ON CONFLICT (token_hash) DO NOTHING',
      [hash, tokenExpiry(token)]
    ).catch((err) => console.error('❌ Could not persist revoked token:', err.message));
  }
  return true;
}

/**
 * Check whether a token has been revoked
 * @param {string|null} token
 * @returns {boolean}
 */
function isTokenRevoked(token) {
  return Boolean(token && revokedTokens.has(tokenHash(token)));
}

db.onConnect(async () => {
  const res = await db.query('SELECT token_hash FROM revoked_tokens WHERE expires_at > NOW()');
  res.rows.forEach((row) => revokedTokens.add(String(row.token_hash).trim()));
});

function readCookie(req, name) {
  const header = req.headers && req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Extract token from the Authorization header, x-auth-token header, or the session cookie
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function extractToken(req) {
  if (!req) return null;

  const authHeader = req.headers && req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.trim()) {
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length === 2 && /^Bearer$/i.test(parts[0])) return parts[1].trim();
    if (parts.length === 1 && parts[0].startsWith(TOKEN_PREFIX)) return parts[0];
  }

  const headerToken = req.headers && req.headers['x-auth-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();

  return readCookie(req, SESSION_COOKIE);
}

/**
 * Verify signature, expiry and revocation of a token
 * @param {string|null} token
 * @returns {{ id: string, iat: number, exp: number } | null}
 */
function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) return null;
  if (isTokenRevoked(token)) return null;

  const body = token.slice(TOKEN_PREFIX.length);
  const dot = body.lastIndexOf('.');
  if (dot <= 0) return null;

  const payloadB64 = body.slice(0, dot);
  const expected = Buffer.from(sign(payloadB64));
  const actual = Buffer.from(body.slice(dot + 1));
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!claims || !claims.id || !claims.exp || Date.now() > claims.exp) return null;
    return { id: String(claims.id), iat: claims.iat, exp: claims.exp, sid: claims.sid || null };
  } catch (err) {
    return null;
  }
}

/**
 * Set / clear the HttpOnly session cookie (lets same-origin pages and forms authenticate)
 */
function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: TOKEN_TTL_MS,
    path: '/'
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

/**
 * Check whether the client prefers an HTML browser redirect instead of JSON
 * @param {import('express').Request} req
 * @returns {boolean}
 */
function wantsBrowserHtml(req) {
  const path = req.originalUrl || req.url || '';
  if (path.startsWith('/api/')) return false;
  const accept = (req.headers && req.headers.accept) || '';
  return accept.includes('text/html') && !accept.includes('application/json');
}

/**
 * Attach `req.user` and `req.auth` when a valid token is present without blocking public routes
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function authMiddleware(req, res, next) {
  req.user = null;
  req.auth = { isAuthenticated: false, token: null };

  try {
    const token = extractToken(req);
    if (!token) {
      return next();
    }

    const claims = verifyToken(token);
    // Signed out from another device ("sign out this session" / "everywhere else"), or a
    // password reset since this token was issued.
    if (claims) {
      const { Sessions } = require('../models/security.model');
      if (Sessions.isRevoked(claims.sid) || claims.iat < Sessions.cutoff(claims.id)) {
        req.auth = { isAuthenticated: false, token, revoked: true };
        return next();
      }
    }
    if (!claims) {
      req.auth = {
        isAuthenticated: false,
        token,
        revoked: isTokenRevoked(token)
      };
      return next();
    }

    // The token only carries the user id; role and identity always come from the database.
    const user = await UserModel.findById(claims.id).catch(() => null);
    if (user) {
      // A suspended account keeps its token but can't act until an admin lifts the suspension.
      const { Suspensions } = require('../models/moderation.model');
      if (await Suspensions.isSuspended(user.id).catch(() => false)) {
        req.auth = { isAuthenticated: false, token, suspended: true };
        return next();
      }
      req.user = user;
      req.auth = { isAuthenticated: true, token, claims };
      UserModel.touchLastSeen(user.id);
      if (claims.sid) require('../models/security.model').Sessions.touch(claims.sid, req.ip);
    }
  } catch (err) {
    // Non-blocking context resolution: fallback to unauthenticated state
  }

  return next();
}

/**
 * Require an authenticated user (`req.user`) on protected routes
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function requireAuth(req, res, next) {
  if (!req.user) {
    await authMiddleware(req, res, () => {});
  }

  if (req.user) {
    return next();
  }

  if (wantsBrowserHtml(req)) {
    return res.redirect('/login');
  }

  if (req.auth && req.auth.suspended) {
    return res.status(401).json({ success: false, status: 401, error: SUSPENDED_MESSAGE, suspended: true });
  }

  const reason = req.auth && req.auth.revoked
    ? 'Session token has been revoked via logout. Please sign in again.'
    : 'Authentication required: Provide a valid Bearer token in the Authorization header or x-auth-token header.';

  return res.status(401).json({
    success: false,
    status: 401,
    error: 'Unauthorized',
    reason
  });
}

/**
 * Require one of the specified RBAC roles (`ADMIN`, `ALUMNI`, `STUDENT`)
 * @param {...string} allowedRoles
 * @returns {import('express').RequestHandler}
 */
function requireRole(...allowedRoles) {
  const normalizedAllowed = allowedRoles.map((r) => String(r).toUpperCase());

  return async (req, res, next) => {
    if (!req.user) {
      await authMiddleware(req, res, () => {});
    }

    if (!req.user) {
      if (wantsBrowserHtml(req)) {
        return res.redirect('/login');
      }
      return res.status(401).json({
        success: false,
        status: 401,
        error: 'Unauthorized',
        reason: 'Authentication required to access this resource.'
      });
    }

    const currentRole = String(req.user.role || 'STUDENT').toUpperCase();
    if (!normalizedAllowed.includes(currentRole)) {
      return res.status(403).json({
        success: false,
        status: 403,
        error: 'Forbidden',
        reason: `Role '${currentRole}' is not authorized for this action. Required roles: ${normalizedAllowed.join(', ')}.`,
        requiredRoles: normalizedAllowed,
        currentRole
      });
    }

    return next();
  };
}

/**
 * Require the authenticated user to be the target resource owner (by route param) or `ADMIN`
 * @param {string} [paramKey='id']
 * @returns {import('express').RequestHandler}
 */
function requireOwnershipOrAdmin(paramKey = 'id') {
  return async (req, res, next) => {
    if (!req.user) {
      await authMiddleware(req, res, () => {});
    }

    if (!req.user) {
      if (wantsBrowserHtml(req)) {
        return res.redirect('/login');
      }
      return res.status(401).json({
        success: false,
        status: 401,
        error: 'Unauthorized',
        reason: 'Authentication required to access or modify this user-owned resource.'
      });
    }

    const currentRole = String(req.user.role || 'STUDENT').toUpperCase();
    const targetId = req.params ? req.params[paramKey] : undefined;

    if (currentRole === 'ADMIN' || (targetId !== undefined && String(req.user.id) === String(targetId))) {
      return next();
    }

    return res.status(403).json({
      success: false,
      status: 403,
      error: 'Forbidden',
      reason: `Access denied: Only an ADMIN or resource owner (#${targetId}) may perform this action.`,
      requiredRoles: ['ADMIN'],
      currentRole
    });
  };
}

/**
 * Allow ADMIN, or the user who owns the resource. `getOwnerId(req)` resolves the owning user id
 * (or null when the resource does not exist, which lets the controller return 404).
 * @param {(req: import('express').Request) => Promise<string|null>} getOwnerId
 * @returns {import('express').RequestHandler}
 */
function requireOwnerOrAdmin(getOwnerId) {
  return async (req, res, next) => {
    if (!req.user) await authMiddleware(req, res, () => {});
    if (!req.user) {
      return res.status(401).json({ success: false, status: 401, error: 'Unauthorized', reason: 'Please sign in.' });
    }
    if (String(req.user.role).toUpperCase() === 'ADMIN') return next();

    let ownerId = null;
    try {
      ownerId = await getOwnerId(req);
    } catch (err) {
      ownerId = null;
    }
    if (ownerId === undefined) return next(); // resource not found: let the controller answer 404
    const owners = Array.isArray(ownerId) ? ownerId : [ownerId];
    if (owners.some((o) => o !== null && o !== undefined && String(o) === String(req.user.id))) return next();

    return res.status(403).json({
      success: false,
      status: 403,
      error: 'Forbidden',
      reason: 'You can only change your own records.'
    });
  };
}

module.exports = authMiddleware;
module.exports.authMiddleware = authMiddleware;
module.exports.requireAuth = requireAuth;
module.exports.requireRole = requireRole;
module.exports.requireOwnershipOrAdmin = requireOwnershipOrAdmin;
module.exports.requireOwnerOrAdmin = requireOwnerOrAdmin;
module.exports.issueToken = issueToken;
module.exports.TOKEN_TTL_MS = TOKEN_TTL_MS;
module.exports.authSecret = authSecret;
module.exports.secretSource = () => secretSource;
module.exports.signLink = signLink;
module.exports.verifyLink = verifyLink;
module.exports.setSessionCookie = setSessionCookie;
module.exports.clearSessionCookie = clearSessionCookie;
module.exports.verifyToken = verifyToken;
module.exports.extractToken = extractToken;
module.exports.revokeToken = revokeToken;
module.exports.isTokenRevoked = isTokenRevoked;
module.exports.SUSPENDED_MESSAGE = SUSPENDED_MESSAGE;
