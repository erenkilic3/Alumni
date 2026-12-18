/**
 * Digital alumni card and badges.
 *
 *   GET /api/me/card                     my card: name, class, number, the link its QR code holds
 *   GET /api/card/verify/:token          anyone (a door, a partner shop) checks a card: valid or not
 *   GET /api/me/badges                   my badges
 *   GET /api/alumni/:id/badges           a graduate's badges (signed-in members)
 *
 * The card number is a signature of the account id, so it can't be guessed or forged, and a
 * suspended or deleted account's card stops checking out at once. The check page shows only
 * what the card itself shows (name, class, department, verified mark) — never contact details.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const { authSecret } = require('../middlewares/auth.middleware');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const { Suspensions } = require('../models/moderation.model');
const Badges = require('../services/badges.service');
const { siteUrl } = require('../utils/site-url');

const mac = (userId) => crypto.createHmac('sha256', authSecret()).update('alumni-card.' + String(userId)).digest('base64url').slice(0, 16);
const tokenFor = (userId) => `${Buffer.from(String(userId), 'utf8').toString('base64url')}.${mac(userId)}`;

function userIdFrom(token) {
  const m = /^([A-Za-z0-9_-]{1,120})\.([A-Za-z0-9_-]{16})$/.exec(String(token || ''));
  if (!m) return null;
  const userId = Buffer.from(m[1], 'base64url').toString('utf8');
  const expected = Buffer.from(mac(userId));
  const actual = Buffer.from(m[2]);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual) ? userId : null;
}

/** A short printable number: the class year plus 8 characters of the signature. */
const cardNumber = (userId, year) => `${year || 'M'}-${mac(userId).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`;

async function cardOf(user) {
  const alumni = await AlumniModel.findByUserId(user.id).catch(() => null);
  const role = String(user.role || '').toUpperCase();
  return {
    name: (alumni && alumni.name) || user.name,
    kind: role === 'STUDENT' ? 'student' : role === 'ADMIN' ? 'staff' : 'alumni',
    graduationYear: alumni && alumni.graduationYear ? alumni.graduationYear : null,
    department: (alumni && alumni.department) || user.department || '',
    verified: Boolean(user.verifiedAt),
    memberSince: user.createdAt || null,
    number: cardNumber(user.id, alumni && alumni.graduationYear)
  };
}

router.get('/api/me/card', signedIn, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, error: 'Account not found.' });
    const card = await cardOf(user);
    const token = tokenFor(user.id);
    return res.json({ success: true, card: { ...card, token, verifyUrl: `${siteUrl(req)}/card/verify/${token}` } });
  } catch (err) {
    return next(err);
  }
});

const verifyLimit = rateLimit({ name: 'card-verify', windowMs: 60 * 1000, max: 30, message: 'Too many checks. Please wait a minute.' });

router.get('/api/card/verify/:token', verifyLimit, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const userId = userIdFrom(req.params.token);
    if (!userId) return res.json({ success: true, valid: false, reason: 'unknown' });
    const user = await UserModel.findById(userId).catch(() => null);
    if (!user) return res.json({ success: true, valid: false, reason: 'closed' });
    if (await Suspensions.isSuspended(user.id).catch(() => false)) return res.json({ success: true, valid: false, reason: 'suspended' });
    const { name, kind, graduationYear, department, verified, number } = await cardOf(user);
    return res.json({ success: true, valid: true, checkedAt: new Date().toISOString(), card: { name, kind, graduationYear, department, verified, number } });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/badges', signedIn, async (req, res, next) => {
  try {
    return res.json({ success: true, badges: await Badges.forUser(req.user.id) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/alumni/:id/badges', signedIn, async (req, res, next) => {
  try {
    const a = await AlumniModel.findById(req.params.id);
    if (!a) return res.status(404).json({ success: false, error: 'Profile not found.' });
    return res.json({ success: true, badges: a.userId ? await Badges.forUser(a.userId) : [] });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.tokenFor = tokenFor;
module.exports.userIdFrom = userIdFrom;
