/**
 * Email confirmation links.
 *
 * Links are signed (no table needed), bound to the address they were sent to, and
 * valid for 48 hours. Changing the email on an account invalidates older links.
 */
const { signLink, verifyLink } = require('../middlewares/auth.middleware');
const UserModel = require('../models/user.model');
const MailtrapService = require('./mailtrap.service');

const PURPOSE = 'email-verify';
const TTL_HOURS = 48;

const { siteUrl: siteBase } = require('../utils/site-url');

function createToken(user) {
  return signLink(PURPOSE, { uid: String(user.id), email: String(user.email).toLowerCase() }, TTL_HOURS * 3600 * 1000);
}

/**
 * Send (or re-send) the confirmation email, in the member's language.
 * @returns {Promise<{ emailDelivery: object, devVerifyToken?: string }>}
 */
async function sendVerification(req, user, { welcome = false, reminder = false } = {}) {
  const token = createToken(user);
  const verifyUrl = `${siteBase(req)}/verify-email?token=${encodeURIComponent(token)}`;
  // A reminder is started by an admin: their page language says nothing about the member's.
  const lang = await require('../utils/mail-lang').forUser(reminder ? null : req, user);
  const emailDelivery = await MailtrapService.sendVerificationEmail(user, { verifyUrl, expiresInHours: TTL_HOURS, welcome, reminder, lang })
    .catch((err) => ({ sent: false, status: 'FAILED', error: err.message }));
  const out = { emailDelivery };
  // Local development without a mail provider: hand the token back so the flow can be tested.
  if (emailDelivery && emailDelivery.simulated && process.env.NODE_ENV !== 'production') out.devVerifyToken = token;
  return out;
}

/**
 * Confirm an address from a link token.
 * @returns {Promise<object|null>} the updated user, or null if the link is invalid
 */
async function confirm(token) {
  const data = verifyLink(PURPOSE, token);
  if (!data || !data.uid || !data.email) return null;
  const user = await UserModel.findById(data.uid);
  if (!user || String(user.email).toLowerCase() !== data.email) return null;
  if (user.emailVerified === true) return user;
  const updated = await UserModel.setEmailVerified(user.id, true);
  // A confirmed school address also makes the member a verified graduate.
  const verified = await require('./verification.service').autoVerify(updated);
  return verified || updated;
}

// Accounts signed in through a provider that has already verified the address.
async function markVerified(user) {
  if (!user) return user;
  const updated = user.emailVerified === true ? user : ((await UserModel.setEmailVerified(user.id, true)) || user);
  if (updated.verifiedAt) return updated;
  return (await require('./verification.service').autoVerify(updated)) || updated;
}

module.exports = { sendVerification, confirm, markVerified, createToken };
