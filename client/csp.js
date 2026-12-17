/**
 * Content-Security-Policy for the pages.
 *
 * Every page gets a fresh nonce: only <script> tags carrying it (ours, stamped in here)
 * and scripts from the listed origins run. Injected markup can't run code: inline
 * onclick="" handlers and javascript: links are blocked (pages use data-onclick, see
 * nav-role.js). Styles still allow inline style="" attributes.
 */
const crypto = require('crypto');

/** Where pages reach the API: same origin in production, port 5001 when developing locally. */
function apiOrigin(req) {
  if (process.env.BACKEND_PUBLIC_URL) return process.env.BACKEND_PUBLIC_URL.replace(/\/$/, '');
  const host = String(req.headers.host || '');
  return /^(localhost|127\.0\.0\.1):3000$/.test(host) ? `http://${host.split(':')[0]}:5001` : '';
}

function policy(nonce, req) {
  const api = apiOrigin(req);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://accounts.google.com/gsi/`,
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:" + (api ? ' ' + api : ''),
    `connect-src 'self'${api ? ' ' + api : ''} https://accounts.google.com/gsi/`,
    'frame-src https://accounts.google.com/gsi/',
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self'${api ? ' ' + api : ''}`,
    "frame-ancestors 'self'"
  ].join('; ');
}

/** Send an HTML page under the policy, with the nonce on each of its <script> tags. */
function sendHtml(req, res, html, status = 200) {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.set('Content-Security-Policy', policy(nonce, req));
  // The school's own name, colours and logo (branding.js) before the scripts get their nonce.
  let out = require('./branding').page(html, apiOrigin(req)).replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`);
  if (process.env.STAGING === 'true') {
    // Test copy of the site: say so on every page and keep it out of search engines.
    res.set('X-Robots-Tag', 'noindex, nofollow');
    out = out.replace(/<body([^>]*)>/i, '<body$1><div role="note" style="position:sticky;top:0;z-index:9999;background:#7a4b00;color:#fff;text-align:center;font:600 13px/1.4 system-ui,sans-serif;padding:6px 12px">Staging: a test copy of this site. Data here is not real and emails are not sent.</div>');
  }
  res.status(status).type('html').send(out);
}

module.exports = { sendHtml, policy };
