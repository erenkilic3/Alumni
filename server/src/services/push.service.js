/**
 * Web Push: sends notifications to members' browsers and phones, even when the site
 * is closed. Implements the protocol with Node's own crypto (no extra dependency):
 *   - VAPID (RFC 8292): an ES256-signed token that identifies this server to the push service
 *   - message encryption (RFC 8291, aes128gcm) so the push service cannot read the content
 *
 * The VAPID key pair comes from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY when set; otherwise it
 * is generated once and kept in the app_settings table (in memory without a database), so
 * existing subscriptions keep working across restarts and deploys.
 *
 * Only well-known push services are contacted (the endpoint comes from the browser, and the
 * server must not be usable to send requests to arbitrary addresses).
 */
const Branding = require('./branding.service');
const crypto = require('crypto');
const db = require('../db');
const Subscriptions = require('../models/push-subscription.model');
const text = require('./push-text');

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/
];

/** Is this an endpoint we are willing to send to? */
function allowedEndpoint(endpoint) {
  let u;
  try { u = new URL(endpoint); } catch (e) { return false; }
  // Tests point subscriptions at a local receiver.
  const testOrigin = process.env.NODE_ENV === 'test' && process.env.PUSH_TEST_ORIGIN;
  if (testOrigin && u.origin === testOrigin) return true;
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  return PUSH_HOSTS.some((re) => re.test(u.hostname));
}

/* ------------------------------------------------------------------ keys */

let keysPromise = null;

function keysFromJwk(jwk) {
  const publicKey = Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]);
  const privateKey = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  return { publicKey: b64u(publicKey), privateKey, jwk };
}

function generateJwk() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d };
}

async function loadKeys() {
  const envPub = process.env.VAPID_PUBLIC_KEY;
  const envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) {
    const pub = fromB64u(envPub);
    return keysFromJwk({ kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: envPriv });
  }
  if (db.isDbConnected) {
    const found = await db.query("SELECT value FROM app_settings WHERE key = 'vapid_jwk'");
    if (found.rows[0]) return keysFromJwk(JSON.parse(found.rows[0].value));
    const jwk = generateJwk();
    // Another process may have created one at the same moment: keep whichever landed first.
    await db.query("INSERT INTO app_settings (key, value) VALUES ('vapid_jwk', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(jwk)]);
    const again = await db.query("SELECT value FROM app_settings WHERE key = 'vapid_jwk'");
    return keysFromJwk(JSON.parse(again.rows[0].value));
  }
  return keysFromJwk(generateJwk());
}

function keys() {
  if (!keysPromise) {
    // A key made without the database would be lost on restart; try again once it is back.
    const wasDb = db.isDbConnected;
    keysPromise = loadKeys().catch((err) => { keysPromise = null; throw err; });
    if (!wasDb) keysPromise.then(() => { if (db.isDbConnected) keysPromise = null; }).catch(() => {});
  }
  return keysPromise;
}

async function publicKey() { return (await keys()).publicKey; }

function subject() {
  const pub = String(process.env.PUBLIC_URL || '');
  if (/^https:\/\//.test(pub)) return pub.replace(/\/$/, '');
  return `mailto:${process.env.VAPID_SUBJECT || process.env.MAILTRAP_FROM_EMAIL || 'noreply@alumni.edu'}`;
}

function vapidToken(audience, privateKey) {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject() }));
  const input = `${header}.${claims}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64u(sig)}`;
}

/* ------------------------------------------------------------ encryption */

const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));

/** RFC 8291 aes128gcm body for one subscription. */
function encrypt(payload, p256dh, authSecret) {
  const uaPublic = fromB64u(p256dh);
  const auth = fromB64u(authSecret);
  if (uaPublic.length !== 65 || auth.length < 16) throw new Error('Bad subscription keys');
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/* ------------------------------------------------------------------ send */

const stats = { sent: 0, failed: 0, removed: 0, lastError: null };

/** Send one payload to one subscription. Removes subscriptions the push service says are gone. */
async function sendTo(sub, payload, { ttl = 86400, urgency = 'normal', topic } = {}) {
  if (!allowedEndpoint(sub.endpoint)) {
    await Subscriptions.removeEndpoint(sub.endpoint);
    return false;
  }
  const k = await keys();
  const body = encrypt(JSON.stringify(payload), sub.p256dh, sub.auth);
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Encoding': 'aes128gcm',
    TTL: String(ttl),
    Urgency: urgency,
    Authorization: `vapid t=${vapidToken(new URL(sub.endpoint).origin, k.privateKey)}, k=${k.publicKey}`
  };
  if (topic) headers.Topic = String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  try {
    const res = await fetch(sub.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
    if (res.status === 404 || res.status === 410) {
      await Subscriptions.removeEndpoint(sub.endpoint);
      stats.removed++;
      return false;
    }
    if (!res.ok) {
      stats.failed++;
      stats.lastError = `${res.status} from ${new URL(sub.endpoint).hostname}`;
      console.error('⚠️ Push rejected:', stats.lastError, (await res.text().catch(() => '')).slice(0, 200));
      return false;
    }
    stats.sent++;
    Subscriptions.markSuccess(sub.endpoint).catch(() => {});
    return true;
  } catch (err) {
    stats.failed++;
    stats.lastError = err.message;
    console.error('⚠️ Push failed:', err.message);
    return false;
  }
}

/** Never throws: a failed push must not fail what caused it. */
const quietly = (p) => Promise.resolve(p).catch((err) => { console.error('⚠️ Push failed:', err.message); return 0; });

async function sendMany(subs, build) {
  let ok = 0;
  // A few at a time, so an announcement to everyone does not open hundreds of connections.
  for (let i = 0; i < subs.length; i += 10) {
    const results = await Promise.all(subs.slice(i, i + 10).map((s) => { const p = build(s); return sendTo(s, { ...p, title: Branding.apply(p.title) }); }));
    ok += results.filter(Boolean).length;
  }
  return ok;
}

const disabled = () => process.env.PUSH_DISABLED === 'true';

function notificationPayload(n, lang) {
  const t = text.forNotification(n, lang);
  return { title: t.title, body: t.body, url: n.link && n.link.charAt(0) === '/' ? n.link : '/', tag: `n-${n.type}-${n.id || ''}` };
}

/** A notification was created for one member. */
function notification(userId, n) {
  if (disabled() || !userId || !n) return Promise.resolve(0);
  return quietly(Subscriptions.listForUser(userId).then((subs) => sendMany(subs, (s) => notificationPayload(n, s.lang))));
}

/** The same notification went to everyone (announcements, events). */
function notificationForEveryone(n, { exceptUserId = null, excludeUserIds = [] } = {}) {
  if (disabled() || !n) return Promise.resolve(0);
  const skip = new Set(excludeUserIds.map(String));
  return quietly(Subscriptions.listAll({ exceptUserId })
    .then((subs) => sendMany(subs.filter((s) => !skip.has(String(s.userId))), (s) => notificationPayload(n, s.lang))));
}

/** A new message in a conversation. */
function message(userId, { senderName, body, conversationId }) {
  if (disabled() || !userId) return Promise.resolve(0);
  return quietly(Subscriptions.listForUser(userId).then((subs) => sendMany(subs, (s) => {
    const t = text.forMessage(senderName, body, s.lang);
    return { title: t.title, body: t.body, url: `/messages?c=${encodeURIComponent(conversationId)}`, tag: `c-${conversationId}` };
  })));
}

/** One test notification to each of a member's browsers. */
function test(userId) {
  return Subscriptions.listForUser(userId).then((subs) => sendMany(subs, (s) => ({
    title: 'AlumniSphere',
    body: s.lang === 'tr' ? 'Bildirimler bu cihazda açık.' : 'Notifications are on for this device.',
    url: '/',
    tag: 'test'
  })));
}

async function status() {
  return { subscriptions: await Subscriptions.count().catch(() => null), ...stats };
}

module.exports = { publicKey, allowedEndpoint, notification, notificationForEveryone, message, test, status, encrypt, _b64u: b64u, _fromB64u: fromB64u };
