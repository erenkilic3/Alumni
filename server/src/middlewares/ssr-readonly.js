/**
 * Server-rendered admin pages (/alumni, /announcements) are readable by anyone,
 * but every write route is admin-only. For everyone else, hide the controls that
 * would only end in a 401/403, so the page reads as a clean public listing.
 */
const READONLY_CSS = `<style id="ssr-readonly">
  a[href$="/edit"], a[href$="/new"], a[href$="/create"],
  form[method="POST" i], form[method="post"],
  .main-grid > section.card:has(form[action="/announcements"]) { display: none !important; }
  .main-grid:has(form[action="/announcements"]) { grid-template-columns: 1fr !important; }
</style>`;

const isAdmin = (req) => Boolean(req.user && String(req.user.role).toUpperCase() === 'ADMIN');

function ssrReadonly(req, res, next) {
  if (req.method !== 'GET' || isAdmin(req)) return next();
  if (!/^\/(alumni|announcements)(\/|$)/.test(req.path)) return next();

  const send = res.send.bind(res);
  res.send = (body) => {
    if (typeof body === 'string' && body.includes('</head>')) {
      body = body.replace('</head>', `${READONLY_CSS}\n</head>`);
    }
    return send(body);
  };
  next();
}

// Where the public site lives: same origin in production, the dev client otherwise.
const siteOrigin = () => (process.env.NODE_ENV === 'production' ? '' : (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, ''));

const RESERVED = new Set(['new', 'create']);

/**
 * The server-rendered /announcements and /alumni pages are the admin's management
 * screens. Everyone else browsing them is sent to the matching page of the public
 * site, which has the same content in the site's design.
 */
function publicRedirect(req, res, next) {
  if (req.method !== 'GET' || isAdmin(req)) return next();
  const accept = String(req.headers.accept || '');
  if (accept.includes('application/json') || !req.accepts('html')) return next();

  const m = /^\/(alumni|announcements)(?:\/([^/]+))?\/?$/.exec(req.path);
  if (!m || (m[2] && RESERVED.has(m[2]))) return next();

  const [, section, id] = m;
  const target = section === 'announcements'
    ? (id ? `/news/${encodeURIComponent(id)}` : '/news')
    : (id ? `/people/${encodeURIComponent(id)}` : '/');
  return res.redirect(302, siteOrigin() + target);
}

module.exports = { ssrReadonly, publicRedirect };
