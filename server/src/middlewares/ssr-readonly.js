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

module.exports = { ssrReadonly };
