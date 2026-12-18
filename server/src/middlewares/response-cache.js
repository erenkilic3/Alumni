/**
 * Response cache for the big public lists (directory, jobs, companies, stories, …).
 *
 * These answers are the same for every visitor and can be large (thousands of profiles), so
 * building, serialising and compressing them on every request is what slows the server down
 * under load. The first request stores the body; later ones get the stored bytes, already
 * compressed (brotli or gzip), or a 304 when the browser has them.
 *
 * Never stale: every write request (anything but GET/HEAD/OPTIONS) bumps a version, both when
 * it starts and when it ends, and an entry is only used while the version is the one it was
 * built under. Writes that bypass HTTP (scheduled jobs) are covered by a short TTL.
 * Only listed paths are cached, and only routes whose answer does not depend on who asks.
 */
const crypto = require('crypto');
const zlib = require('zlib');

const PATHS = new Set([
  '/api/alumni',
  '/api/jobs',
  '/api/companies',
  '/api/stories',
  '/api/newsletters',
  '/api/announcements',
  '/api/calendar.ics'
]);
const TTL_MS = Number(process.env.RESPONSE_CACHE_TTL_MS || 30000);
const MAX_ENTRIES = 200;
const MAX_BYTES = 8 * 1024 * 1024;

let version = 0;
const cache = new Map(); // key → { version, at, status, type, body, etag, br?, gz? }

function bump() {
  version += 1;
  cache.clear();
}

const isRead = (m) => m === 'GET' || m === 'HEAD' || m === 'OPTIONS';

function encodingFor(req) {
  const ae = String(req.headers['accept-encoding'] || '');
  if (/\bbr\b/.test(ae)) return 'br';
  if (/\bgzip\b/.test(ae)) return 'gzip';
  return null;
}

function compressed(entry, enc) {
  if (enc === 'br') {
    if (!entry.br) entry.br = zlib.brotliCompressSync(entry.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: entry.body.length } });
    return entry.br;
  }
  if (!entry.gz) entry.gz = zlib.gzipSync(entry.body, { level: 6 });
  return entry.gz;
}

function middleware(req, res, next) {
  if (!isRead(req.method)) {
    // A write: whatever it changes, cached lists built before it are not used again.
    bump();
    res.on('finish', bump);
    return next();
  }
  if (req.method !== 'GET' || !PATHS.has(req.path) || process.env.RESPONSE_CACHE === 'off') return next();
  // The announcements route also renders HTML for browsers that ask for it; cache JSON only.
  const accept = String(req.headers.accept || '');
  if (accept.includes('text/html') && !accept.includes('application/json')) return next();

  const key = req.originalUrl;
  const hit = cache.get(key);
  if (hit && hit.version === version && Date.now() - hit.at < TTL_MS) {
    res.setHeader('ETag', hit.etag);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('X-Cache', 'HIT');
    if (req.headers['if-none-match'] === hit.etag) {
      res.statusCode = 304;
      return res.end();
    }
    const enc = encodingFor(req);
    const buf = enc ? compressed(hit, enc) : hit.body;
    res.statusCode = hit.status;
    res.setHeader('Content-Type', hit.type);
    if (enc) res.setHeader('Content-Encoding', enc); // the compression middleware leaves encoded bodies alone
    res.setHeader('Content-Length', String(buf.length));
    return res.end(buf);
  }

  // Miss: remember the body this request sends, if it is a plain 200.
  const builtUnder = version;
  const send = res.send.bind(res);
  res.send = (body) => {
    try {
      if (res.statusCode === 200 && builtUnder === version && (typeof body === 'string' || Buffer.isBuffer(body))) {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
        const type = String(res.getHeader('Content-Type') || (typeof body === 'string' ? 'application/json; charset=utf-8' : 'application/octet-stream'));
        if (buf.length <= MAX_BYTES && !res.getHeader('Set-Cookie')) {
          if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
          const etag = 'W/"' + crypto.createHash('sha1').update(buf).digest('base64url') + '"';
          cache.set(key, { version: builtUnder, at: Date.now(), status: 200, type, body: buf, etag });
          res.setHeader('X-Cache', 'MISS');
        }
      }
    } catch (_) { /* caching is best effort */ }
    return send(body);
  };
  return next();
}

module.exports = { middleware, bump, PATHS, _cache: cache };
