/**
 * Finishing a sign-in: every way in (password, Google, LinkedIn, accepting an invitation,
 * registering) goes through here, so sessions are recorded and two-step sign-in can't be
 * skipped by choosing another way in.
 *
 *   complete(req, res, user, { method })  → { token } or { mfaRequired: true, mfaToken }
 *   verifyMfa(req, res, mfaToken, code)   → { token, user, recoveryLeft? } or { error, status }
 */
const { issueToken, setSessionCookie, signLink, verifyLink, TOKEN_TTL_MS } = require('../middlewares/auth.middleware');
const { Sessions, Mfa } = require('../models/security.model');
const totp = require('../utils/totp');
const crypto = require('crypto');

const MFA_TTL_MS = 5 * 60 * 1000;
const MAX_TRIES = 5;
const attempts = new Map(); // nonce → { tries, used, exp }

function sweep() {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.exp < now) attempts.delete(k);
}

/** Record a session and issue its token (sets the session cookie too). */
async function startSession(req, res, user, method = 'password') {
  const sid = Sessions.newId();
  await Sessions.create({
    id: sid, userId: user.id, method,
    ip: req.ip, userAgent: req.get ? req.get('user-agent') : '',
    expiresAt: Date.now() + TOKEN_TTL_MS
  });
  const token = issueToken(user, { sid });
  if (res) setSessionCookie(res, token);
  // A device this member hasn't used before gets a "was this you?" email.
  await require('./new-device.service').check(req, user, method);
  return token;
}

async function complete(req, res, user, { method = 'password' } = {}) {
  if (await Mfa.enabled(user.id)) {
    const nonce = crypto.randomBytes(12).toString('base64url');
    sweep();
    attempts.set(nonce, { tries: 0, used: false, exp: Date.now() + MFA_TTL_MS });
    return { mfaRequired: true, mfaToken: signLink('mfa-login', { id: String(user.id), method, n: nonce }, MFA_TTL_MS) };
  }
  return { token: await startSession(req, res, user, method) };
}

/**
 * Check a 6-digit code (or a recovery code) for a member with two-step sign-in on.
 * @returns {Promise<{ ok: true, recovery?: { left: number } } | { ok: false }>}
 */
async function checkCode(userId, code) {
  const m = await Mfa.get(userId);
  if (!m.enabledAt) return { ok: false };
  const secret = totp.open(m.secret);
  if (secret) {
    const step = totp.verify(secret, code);
    if (step !== null) return (await Mfa.claimStep(userId, step)) ? { ok: true } : { ok: false, reused: true };
  }
  if (totp.looksLikeRecovery(code)) {
    const used = await Mfa.claimRecovery(userId, totp.hashRecovery(code));
    if (used) return { ok: true, recovery: used };
  }
  return { ok: false };
}

async function verifyMfa(req, res, mfaToken, code) {
  const data = verifyLink('mfa-login', String(mfaToken || ''));
  const state = data && attempts.get(data.n);
  if (!data || !state || state.used) return { status: 401, error: 'This sign-in has expired. Enter your email and password again.' };
  if (state.tries >= MAX_TRIES) return { status: 429, error: 'Too many wrong codes. Enter your email and password again.' };
  state.tries += 1;

  const UserModel = require('../models/user.model');
  const user = await UserModel.findById(data.id);
  if (!user) return { status: 401, error: 'This sign-in has expired. Enter your email and password again.' };
  const result = await checkCode(user.id, code);
  if (!result.ok) {
    const left = MAX_TRIES - state.tries;
    return { status: 401, error: result.reused ? 'That code was already used. Wait for the next one.' : left > 0 ? 'That code is not right. Check the time on your phone and try again.' : 'Too many wrong codes. Enter your email and password again.' };
  }
  state.used = true;
  const { Suspensions } = require('../models/moderation.model');
  if (await Suspensions.isSuspended(user.id)) return { status: 403, error: require('../middlewares/auth.middleware').SUSPENDED_MESSAGE };
  const token = await startSession(req, res, user, data.method || 'password');
  return { token, user, recoveryLeft: result.recovery ? result.recovery.left : undefined };
}

module.exports = { complete, startSession, verifyMfa, checkCode };
