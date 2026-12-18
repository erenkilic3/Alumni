/**
 * "New sign-in to your account" emails.
 *
 * Each member's devices are remembered by their browser and system ("Chrome on Windows").
 * The first device of an account is learnt quietly; so are the devices of sessions that
 * existed before this was added. A sign-in from any other device emails the member with
 * the time, the device and the network address, and a link that signs them out everywhere
 * if it wasn't them (POST /api/security/not-me).
 */
const db = require('../db');
const { device } = require('../utils/device');
const { signLink, verifyLink } = require('../middlewares/auth.middleware');

const NOT_ME_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const KnownDevices = {
  memory: new Map(), // userId → Map(label → { firstSeen, lastSeen })

  async list(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT label, first_seen, last_seen FROM known_devices WHERE user_id = $1 ORDER BY last_seen DESC', [String(userId)]);
      return res.rows.map((r) => ({ label: r.label, firstSeen: r.first_seen, lastSeen: r.last_seen }));
    }
    const m = this.memory.get(String(userId));
    return m ? [...m.entries()].map(([label, v]) => ({ label, ...v })) : [];
  },

  /** Remember a device. @returns {Promise<boolean>} true when it was new. */
  async touch(userId, label) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO known_devices (user_id, label) VALUES ($1, $2)
         ON CONFLICT (user_id, label) DO UPDATE SET last_seen = NOW()
         RETURNING (xmax = 0) AS inserted`, [String(userId), label]);
      return Boolean(res.rows[0] && res.rows[0].inserted);
    }
    const id = String(userId);
    if (!this.memory.has(id)) this.memory.set(id, new Map());
    const m = this.memory.get(id);
    const now = new Date().toISOString();
    const isNew = !m.has(label);
    m.set(label, { firstSeen: isNew ? now : m.get(label).firstSeen, lastSeen: now });
    return isNew;
  },

  async forget(userId) {
    if (db.isDbConnected) { await db.query('DELETE FROM known_devices WHERE user_id = $1', [String(userId)]); return; }
    this.memory.delete(String(userId));
  }
};

function maskIp(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s.split('.').slice(0, 3).join('.') + '.x';
  if (s.includes(':')) return s.split(':').slice(0, 3).join(':') + ':…';
  return s || 'unknown';
}

/**
 * Called for every new session. Never throws and never delays the sign-in.
 * @param {{ ip?: string, get?: Function }} req
 */
async function check(req, user, method) {
  try {
    if (!user || !user.id) return { isNew: false };
    const label = device(req && req.get ? req.get('user-agent') : '');
    const known = await KnownDevices.list(user.id);
    if (!known.length) {
      // First time we look at this account: learn its devices without emailing.
      const { Sessions } = require('../models/security.model');
      const earlier = await Sessions.listForUser(user.id).catch(() => []);
      for (const s of earlier) await KnownDevices.touch(user.id, device(s.userAgent));
      await KnownDevices.touch(user.id, label);
      return { isNew: false, learnt: true };
    }
    const isNew = await KnownDevices.touch(user.id, label);
    if (!isNew) return { isNew: false };
    if (process.env.NODE_ENV === 'test' && !process.env.DEVICE_MAIL_IN_TESTS) return { isNew: true, mailed: false };
    sendAlert(req, user, { label, method }).catch((err) => console.warn('⚠️ New sign-in email failed:', err.message));
    return { isNew: true };
  } catch (err) {
    console.warn('⚠️ New-device check failed:', err.message);
    return { isNew: false };
  }
}

function notMeToken(user) {
  return signLink('not-me', { uid: String(user.id) }, NOT_ME_TTL_MS);
}

async function sendAlert(req, user, { label, method }) {
  const Mail = require('./mailtrap.service');
  const Templates = require('./mail-templates');
  const lang = await require('../utils/mail-lang').forUser(req, user);
  const base = require('../utils/site-url').siteUrl(req);
  const when = new Date().toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-GB', { timeZone: 'Europe/Istanbul', dateStyle: 'long', timeStyle: 'short' });
  const mail = Templates.newDevice(user, {
    lang, device: label, when, ip: maskIp(req && req.ip), method,
    notMeUrl: `${base}/not-me?token=${encodeURIComponent(notMeToken(user))}`,
    securityUrl: `${base}/profile#security`
  });
  return Mail.sendEmail({ to: user.email, toName: user.name, ...mail, category: 'Security Alert' });
}

/**
 * "It wasn't me": sign out everywhere and forget the devices.
 * @returns {Promise<{ ok: boolean, user?: object }>}
 */
async function notMe(token) {
  const data = verifyLink('not-me', String(token || ''));
  if (!data || !data.uid) return { ok: false };
  const UserModel = require('../models/user.model');
  const user = await UserModel.findById(data.uid);
  if (!user) return { ok: false };
  const { Sessions } = require('../models/security.model');
  await Sessions.revokeAll(user.id);
  await KnownDevices.forget(user.id);
  return { ok: true, user };
}

module.exports = { check, notMe, notMeToken, maskIp, KnownDevices };
