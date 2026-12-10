/**
 * The public address of the site, for links in emails and redirects.
 *
 * PUBLIC_URL (e.g. https://143-198-77-124.sslip.io) wins when set. In production
 * without it, the host of the current request is used; in development, CLIENT_URL.
 */
function siteUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  if (process.env.NODE_ENV === 'production' && req && typeof req.get === 'function') {
    const host = req.get('x-forwarded-host') || req.get('host');
    if (host) return `${req.protocol}://${host}`;
  }
  return (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');
}

module.exports = { siteUrl };
