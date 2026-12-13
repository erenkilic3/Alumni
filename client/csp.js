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
    `script-src 'self' 'nonce-${nonce}' https://accounts.google.com/gsi/ https://unpkg.com/leaflet@1.9.4/`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/ https://unpkg.com/leaflet@1.9.4/",
    "font-src 'self' data: https://fonts.gstatic.com",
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
  res.status(status).type('html').send(html.replace(/<script(?=[\s>])/gi, `<script nonce="${nonce}"`));
}

module.exports = { sendHtml, policy };
