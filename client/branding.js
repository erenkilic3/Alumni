/**
 * This school's name, tagline, colours and logo (set by an admin in Admin → System,
 * served by GET /api/branding) applied to everything this server sends:
 *   - pages: "AlumniSphere" becomes the school's name, the colours and logo are added
 *     as a small stylesheet, and window.ALUMNI_BRAND carries the tagline for scripts;
 *   - the scripts and manifest that carry the name (i18n.js, nav-role.js, …).
 * Fetched in the background and kept for 30 s, so a change shows within a minute.
 * The API refuses names with quotes or angle brackets, so the name is safe to drop
 * into HTML and JavaScript strings as it is.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API = (process.env.INTERNAL_API_URL || 'http://localhost:5001').replace(/\/$/, '');
const DEFAULT = { name: 'AlumniSphere', isDefault: true, tagline: '', accent: '', primary: '', logo: '', logoType: '', updatedAt: null };
const SAFE_NAME = /^[\p{L}\p{N}\p{M} .,()’-]{2,60}$/u;
const COLOR = /^#[0-9a-f]{6}$/i;

// How long a fetched copy is used (tests shorten it).
const TTL = Math.max(Number(process.env.BRANDING_TTL_MS) || 30 * 1000, 100);

let brand = DEFAULT;
let fetchedAt = 0;
let pending = null;

function refresh() {
  if (pending) return pending;
  pending = fetch(API + '/api/branding', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const b = d && d.branding;
      if (b && SAFE_NAME.test(b.name || '')) {
        brand = {
          ...DEFAULT, ...b,
          accent: COLOR.test(b.accent || '') ? b.accent : '',
          primary: COLOR.test(b.primary || '') ? b.primary : '',
          logo: /^\/api\/branding\/logo\?v=[\w%:.-]+$/.test(b.logo || '') ? b.logo : ''
        };
      }
      fetchedAt = Date.now();
    })
    .catch(() => { fetchedAt = Date.now() - TTL + Math.min(TTL, 10 * 1000); }) // API down: try again in ~10 s
    .finally(() => { pending = null; });
  return pending;
}

/** The current branding (refreshes in the background when older than 30 s). */
function current() {
  if (Date.now() - fetchedAt > TTL) refresh();
  return brand;
}

const isDefault = (b) => b.name === DEFAULT.name && !b.accent && !b.primary && !b.logo && !b.tagline;

/** Rename in a text file (script, manifest). */
function renameText(text, b = current()) {
  return b.name === DEFAULT.name ? text : text.replace(/AlumniSphere/g, b.name);
}

/** The extra stylesheet for the colours and logo. `apiOrigin` is '' in production. */
function style(b, apiOrigin) {
  const rules = [];
  if (b.accent) {
    rules.push(`html:not([data-theme="dark"]){--clay:${b.accent};--brand:${b.accent};--green-bright:${b.accent};--clay-wash:color-mix(in srgb,${b.accent} 11%,#fff)}`);
    rules.push(`html[data-theme="dark"]{--brand:${b.accent}}`);
  }
  if (b.primary) {
    rules.push(`html:not([data-theme="dark"]){--button-primary:${b.primary};--button-primary-hover:color-mix(in srgb,${b.primary} 82%,#000);--band:${b.primary}}`);
  }
  if (b.logo) {
    rules.push(`.brand-logo{background:#fff url("${apiOrigin}${b.logo}") center/cover no-repeat!important;border:1px solid var(--line)}.brand-logo svg{visibility:hidden}`);
  }
  return rules.length ? `<style id="school-brand">${rules.join('')}</style>` : '';
}

/** Apply the branding to a page before it is sent. */
function page(html, apiOrigin = '') {
  const b = current();
  if (isDefault(b)) return html;
  let out = renameText(html, b);
  if (b.name !== DEFAULT.name) {
    // Renamed scripts get their own URL, so browsers don't keep using a cached copy with the old name.
    const v = crypto.createHash('sha1').update(b.name + '|' + (b.updatedAt || '')).digest('hex').slice(0, 10);
    out = out.replace(/src="\/(i18n|nav-role|app|google-auth)\.js"/g, (m, f) => `src="/${f}.js?b=${v}"`);
  }
  const data = JSON.stringify({ name: b.name, tagline: b.tagline }).replace(/</g, '\\u003c');
  out = out.replace(/<\/head>/i, `${style(b, apiOrigin)}<script>window.ALUMNI_BRAND=${data};</script></head>`);
  if (b.logo) {
    const src = apiOrigin + b.logo;
    out = out.replace(/<link rel="icon"[^>]*>/i, `<link rel="icon" href="${src}" type="${b.logoType || 'image/png'}">`)
      .replace(/<link rel="apple-touch-icon"[^>]*>/i, `<link rel="apple-touch-icon" href="${src}">`);
  }
  return out;
}

// Scripts and the manifest that mention the name: renamed copies, cached by content.
const PUBLIC_DIR = path.join(__dirname, 'public');
const TEXT_FILES = { '/i18n.js': 'js', '/nav-role.js': 'js', '/app.js': 'js', '/google-auth.js': 'js', '/sw.js': 'js', '/manifest.webmanifest': 'manifest' };

function manifest(text, b) {
  const m = JSON.parse(renameText(text, b));
  if (b.primary) m.theme_color = b.primary;
  if (b.logo) m.icons = [{ src: b.logo, sizes: '512x512', type: b.logoType || 'image/png', purpose: 'any' }, ...m.icons.filter((i) => i.purpose === 'maskable')];
  return JSON.stringify(m, null, 2);
}

/** Express middleware: serve renamed copies of TEXT_FILES once a school has its own name or logo. */
function staticFiles(req, res, next) {
  const kind = TEXT_FILES[req.path];
  if (req.method !== 'GET' || !kind) return next();
  const b = current();
  if (b.name === DEFAULT.name && !(kind === 'manifest' && (b.logo || b.primary))) return next();
  fs.readFile(path.join(PUBLIC_DIR, req.path), 'utf8', (err, text) => {
    if (err) return next();
    let body;
    try { body = kind === 'manifest' ? manifest(text, b) : renameText(text, b); } catch (e) { return next(); }
    const etag = '"b-' + crypto.createHash('sha1').update(body).digest('base64url').slice(0, 20) + '"';
    res.set({ ETag: etag, 'Cache-Control': kind === 'manifest' || req.path === '/sw.js' ? 'no-cache' : 'public, max-age=300' });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.type(kind === 'manifest' ? 'application/manifest+json' : 'application/javascript').send(body);
  });
}

refresh();

module.exports = { current, page, staticFiles, renameText, refresh };
