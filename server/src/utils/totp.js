/**
 * Time-based one-time codes (RFC 6238, as used by Google Authenticator, Microsoft
 * Authenticator, 1Password, Authy...): 6 digits, 30-second steps, HMAC-SHA1.
 *
 * Secrets are stored encrypted (AES-256-GCM, key derived from AUTH_SECRET), so a copy
 * of the database alone is not enough to produce codes.
 */
const crypto = require('crypto');

const STEP = 30;
const DIGITS = 6;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret, base32 (160 bits, as RFC 4226 recommends). */
function newSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function codeAt(secret, step) {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const n = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP);

/**
 * Check a code, allowing one step of clock drift either way.
 * @returns {number|null} the step that matched (to refuse it being used twice), or null
 */
function verify(secret, code, { now = Date.now(), window = 1 } = {}) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const s = currentStep(now);
  for (let d = -window; d <= window; d++) {
    const expected = Buffer.from(codeAt(secret, s + d));
    if (crypto.timingSafeEqual(expected, Buffer.from(c))) return s + d;
  }
  return null;
}

/** The link an authenticator app reads from the QR code. */
function otpauthUri(secret, account, issuer = 'AlumniSphere') {
  const label = encodeURIComponent(issuer) + ':' + encodeURIComponent(account);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
}

/* ------------------------------------------------------------------ storage encryption */

function key() {
  const secret = process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32 ? process.env.AUTH_SECRET : null;
  if (!secret) {
    if (!key.fallback) key.fallback = crypto.randomBytes(32);
    return key.fallback;
  }
  return crypto.createHash('sha256').update('totp-at-rest:' + secret).digest();
}

function seal(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}

function open(sealed) {
  try {
    const [v, iv, tag, enc] = String(sealed).split('.');
    if (v !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(enc, 'base64url')), decipher.final()]).toString('utf8');
  } catch (err) {
    return null;
  }
}

/* ------------------------------------------------------------------ recovery codes */

const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes (0/o, 1/l/i)

function newRecoveryCodes(n = 10) {
  const codes = [];
  for (let i = 0; i < n; i++) {
    let s = '';
    const bytes = crypto.randomBytes(10);
    for (const b of bytes) s += RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length];
    codes.push(s.slice(0, 5) + '-' + s.slice(5));
  }
  return codes;
}

const normaliseRecovery = (code) => String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hashRecovery = (code) => crypto.createHash('sha256').update('recovery:' + normaliseRecovery(code)).digest('hex');
const looksLikeRecovery = (code) => normaliseRecovery(code).length === 10;

module.exports = {
  newSecret, verify, codeAt, currentStep, otpauthUri, base32Encode, base32Decode,
  seal, open, newRecoveryCodes, hashRecovery, looksLikeRecovery, STEP
};
