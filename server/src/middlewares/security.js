/**
 * HTTP hardening: security headers, CORS allow-list, rate limits and a production
 * guard that refuses to serve data while PostgreSQL is unavailable.
 */

const cors = require('cors');
const db = require('../db');

const isProduction = () => process.env.NODE_ENV === 'production';

/* ------------------------------------------------------------------ headers */

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    // API answers are data, never pages: nothing in them may run or be framed.
    if (!/^\/api\/(swagger|docs)/.test(req.path)) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    } else {
      // The API documentation page: its own scripts and styles only (it starts Swagger UI inline).
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'");
    }
  }
  next();
}

/* --------------------------------------------------------------------- CORS */

function allowedOrigins() {
  const list = new Set(
    String(process.env.CORS_ORIGINS || process.env.CLIENT_URL || '')
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean)
  );
  if (!isProduction()) {
    ['http://localhost:3000', 'http://127.0.0.1:3000'].forEach((o) => list.add(o));
  }
  return list;
}

const corsMiddleware = cors({
  origin(origin, callback) {
    // Same-origin requests and server-to-server calls carry no Origin header.
    if (!origin) return callback(null, true);
    return callback(null, allowedOrigins().has(origin.replace(/\/$/, '')));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'x-auth-token', 'X-File-Name'],
  exposedHeaders: ['Content-Disposition'],
  maxAge: 600
});

/* -------------------------------------------------------------- rate limits */

const buckets = new Map();

// Drop expired buckets so the map can't grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 60 * 1000).unref();

/**
 * Fixed-window limiter.
 * @param {Object} opts
 * @param {string} opts.name      bucket namespace
 * @param {number} opts.windowMs
 * @param {number} opts.max       requests allowed per window
 * @param {(req) => string} [opts.key] extra key (e.g. email) appended to the client IP
 * @param {string} [opts.message]
 */
function rateLimit({ name, windowMs, max, key, message }) {
  return function limiter(req, res, next) {
    if (process.env.DISABLE_RATE_LIMIT === 'true') return next();
    const id = `${name}:${req.ip}:${key ? key(req) : ''}`;
    const now = Date.now();
    let bucket = buckets.get(id);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(id, bucket);
    }
    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    if (bucket.count > max) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        error: message || 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds: retryAfter
      });
    }
    return next();
  };
}

const emailKey = (req) => String((req.body && req.body.email) || '').trim().toLowerCase();

const limits = {
  api: rateLimit({ name: 'api', windowMs: 60 * 1000, max: 600 }),
  login: rateLimit({
    name: 'login', windowMs: 15 * 60 * 1000, max: 10, key: emailKey,
    message: 'Too many login attempts. Please wait 15 minutes and try again.'
  }),
  register: rateLimit({
    name: 'register', windowMs: 60 * 60 * 1000, max: Number(process.env.REGISTER_LIMIT_PER_HOUR) || 10,
    message: 'Too many sign-ups from this network. Please try again later.'
  }),
  passwordReset: rateLimit({
    name: 'reset', windowMs: 15 * 60 * 1000, max: 5, key: emailKey,
    message: 'Too many password reset requests. Please wait 15 minutes.'
  }),
  contact: rateLimit({
    name: 'contact', windowMs: 60 * 60 * 1000, max: 20,
    key: (req) => (req.user ? String(req.user.id) : ''),
    message: 'You have sent a lot of messages recently. Please try again later.'
  })
};

/* ------------------------------------------------------ production DB guard */

// In production we never fall back to the in-memory store: writes there would be lost.
function requireDatabaseInProduction(req, res, next) {
  if (!isProduction() || db.isDbConnected) return next();
  if (!req.path.startsWith('/api/') || req.path === '/api/health') return next();
  res.setHeader('Retry-After', '10');
  return res.status(503).json({
    success: false,
    error: 'The service is temporarily unavailable. Please try again in a moment.'
  });
}

module.exports = {
  securityHeaders,
  corsMiddleware,
  rateLimit,
  limits,
  requireDatabaseInProduction
};
