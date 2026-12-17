/**
 * The school's own name, tagline, colours and logo for this deployment.
 *
 * Every installation is one school. An admin sets these in Admin → System; until then
 * the site is called AlumniSphere with its yearbook colours. Kept in app_settings
 * ('branding'); the logo is a small PNG/JPEG/WebP (no SVG: it could carry script).
 *
 * The name replaces the word "AlumniSphere" everywhere it is shown (pages, emails,
 * push notifications), so it is restricted to characters that are safe inside HTML
 * and JavaScript strings.
 */
const Settings = require('../models/settings.model');

const KEY = 'branding';
const DEFAULT_NAME = 'AlumniSphere';
const NAME = /^[\p{L}\p{N}\p{M} .,()’-]{2,60}$/u;
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_LOGO = 300 * 1024;

let cache = null;
let cachedAt = 0;

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
/** Contrast ratio between two #rrggbb colours (WCAG). */
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function sniffImage(buf) {
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function shape(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    name: typeof s.name === 'string' && NAME.test(s.name) ? s.name : DEFAULT_NAME,
    tagline: typeof s.tagline === 'string' ? s.tagline : '',
    accent: typeof s.accent === 'string' && COLOR.test(s.accent) ? s.accent.toLowerCase() : '',
    primary: typeof s.primary === 'string' && COLOR.test(s.primary) ? s.primary.toLowerCase() : '',
    logo: s.logo && typeof s.logo.data === 'string' && typeof s.logo.type === 'string' ? s.logo : null,
    updatedAt: s.updatedAt || null
  };
}

async function get() {
  if (cache && Date.now() - cachedAt < 30 * 1000) return cache;
  cache = shape(await Settings.get(KEY, null).catch(() => null));
  cachedAt = Date.now();
  return cache;
}

/** The name from the last read, for places that can't wait (falls back to the default). */
function nameSync() {
  if (!cache || Date.now() - cachedAt > 30 * 1000) get().catch(() => null);
  return cache ? cache.name : DEFAULT_NAME;
}

/** Put the school's name where the product name was written. */
function apply(text) {
  const name = nameSync();
  return name === DEFAULT_NAME || typeof text !== 'string' ? text : text.replace(/AlumniSphere/g, name);
}

/** What anyone may see (no logo bytes). */
function publicView(b) {
  return {
    name: b.name,
    isDefault: b.name === DEFAULT_NAME,
    tagline: b.tagline,
    accent: b.accent,
    primary: b.primary,
    logo: b.logo ? `/api/branding/logo?v=${encodeURIComponent(b.updatedAt || '1')}` : '',
    logoType: b.logo ? b.logo.type : '',
    updatedAt: b.updatedAt
  };
}

/** Check an admin's changes; returns { value } or { error }. */
function validate(body, current) {
  const name = String(body.name ?? '').replace(/\s+/g, ' ').trim() || DEFAULT_NAME;
  if (!NAME.test(name)) return { error: 'The name needs 2 to 60 letters, digits, spaces or . , ( ) - characters.' };
  const tagline = String(body.tagline ?? '').replace(/\s+/g, ' ').trim();
  if (tagline.length > 120) return { error: 'The tagline can be at most 120 characters.' };
  const out = { name, tagline, accent: '', primary: '', logo: current.logo };
  for (const k of ['accent', 'primary']) {
    const v = String(body[k] ?? '').trim().toLowerCase();
    if (!v) continue;
    if (!COLOR.test(v)) return { error: 'Choose colours as #rrggbb.' };
    // Both are used for text on the light paper and behind light text: keep them readable.
    if (contrast(v, '#fbf8f1') < 4.5) return { error: k === 'accent' ? 'The accent colour is too light to read on the page. Choose a darker shade.' : 'The main colour is too light to read on the page. Choose a darker shade.' };
    out[k] = v;
  }
  if (body.logo === null || body.logo === '') out.logo = null;
  else if (typeof body.logo === 'string') {
    const m = body.logo.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return { error: 'The logo must be a PNG, JPEG or WebP image.' };
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_LOGO) return { error: 'The logo is too large (300 KB at most).' };
    const type = sniffImage(buf);
    if (!type) return { error: 'The logo must be a PNG, JPEG or WebP image.' };
    out.logo = { type, data: buf.toString('base64') };
  }
  return { value: out };
}

async function save(value) {
  const saved = { ...value, updatedAt: new Date().toISOString() };
  await Settings.set(KEY, saved);
  cache = shape(saved);
  cachedAt = Date.now();
  return cache;
}

get().catch(() => null);

module.exports = { get, save, validate, publicView, apply, nameSync, contrast, DEFAULT_NAME };
