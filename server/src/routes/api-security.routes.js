const express = require('express');
const router = express.Router();
const { signedIn, admin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const { clearSessionCookie, revokeToken } = require('../middlewares/auth.middleware');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const { Sessions, Mfa } = require('../models/security.model');
const signin = require('../services/signin.service');
const totp = require('../utils/totp');
const { verifyPassword } = require('../utils/password');

/**
 * Sign-in security.
 *
 *   POST   /api/login/2fa                        { mfaToken, code }  second step of signing in
 *   POST   /api/security/not-me                  { token }  from the new-device email: sign out everywhere
 *   GET    /api/me/security                      two-step status and where the member is signed in
 *   POST   /api/me/2fa/setup                     { password }  new secret + otpauth link (not on yet)
 *   POST   /api/me/2fa/enable                    { code }  turns it on, returns recovery codes (shown once)
 *   POST   /api/me/2fa/disable                   { password, code }
 *   POST   /api/me/2fa/recovery-codes            { code }  a fresh set; the old ones stop working
 *   DELETE /api/me/sessions/:id                  sign one device out
 *   POST   /api/me/sessions/sign-out-others      sign out everywhere else (this device gets a new token)
 *   GET    /api/admin/security                   admins and whether they use two-step sign-in
 *   DELETE /api/admin/users/:id/2fa              turn it off for a member who lost their phone and codes
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const mfaLimit = rateLimit({ name: 'mfa', windowMs: 15 * 60 * 1000, max: 30 });
const setupLimit = rateLimit({ name: 'mfa-setup', windowMs: 15 * 60 * 1000, max: 20 });

const { device } = require('../utils/device');

/** Members who have a password must give it again for these changes. */
async function passwordOk(user, password) {
  const hash = await UserModel.getPasswordHash(user.id);
  if (!hash) return true; // Google / LinkedIn only account
  return Boolean(password) && Boolean(await verifyPassword(String(password), hash));
}

router.post('/api/login/2fa', mfaLimit, async (req, res, next) => {
  try {
    const { mfaToken, code } = req.body || {};
    if (!code || !String(code).trim()) return bad(res, 'Enter the code from your authenticator app.');
    const out = await signin.verifyMfa(req, res, mfaToken, String(code));
    if (out.error) return bad(res, out.error, out.status);
    const alumniProfile = await AlumniModel.findByUserId(out.user.id).catch(() => null);
    return res.json({ success: true, token: out.token, user: out.user, alumniProfile, recoveryLeft: out.recoveryLeft });
  } catch (err) {
    return next(err);
  }
});

// "It wasn't me" from the new sign-in email: no sign-in needed (whoever has the email can do it).
const notMeLimit = rateLimit({ name: 'not-me', windowMs: 15 * 60 * 1000, max: 10 });
router.post('/api/security/not-me', notMeLimit, async (req, res, next) => {
  try {
    const out = await require('../services/new-device.service').notMe(req.body && req.body.token);
    if (!out.ok) return bad(res, 'This link has expired. Sign in and use “Sign out everywhere else” in your security settings.');
    clearSessionCookie(res);
    return res.json({ success: true, email: out.user.email });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/security', signedIn, async (req, res, next) => {
  try {
    const m = await Mfa.get(req.user.id);
    const current = req.auth && req.auth.claims ? req.auth.claims.sid : null;
    const sessions = (await Sessions.listForUser(req.user.id)).map((s) => ({
      id: s.id, current: s.id === current, method: s.method, device: device(s.userAgent), ip: s.ip,
      createdAt: s.createdAt, lastSeenAt: s.lastSeenAt
    }));
    sessions.sort((a, b) => (b.current - a.current));
    return res.json({
      success: true,
      mfa: { enabled: Boolean(m.enabledAt), enabledAt: m.enabledAt, recoveryLeft: m.enabledAt ? m.recovery.length : 0 },
      hasPassword: Boolean(await UserModel.getPasswordHash(req.user.id)),
      sessions,
      // Sign-ins from before sessions were recorded don't appear in the list.
      untracked: !current
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/2fa/setup', signedIn, setupLimit, async (req, res, next) => {
  try {
    if (await Mfa.enabled(req.user.id)) return bad(res, 'Two-step sign-in is already on.', 409);
    if (!(await passwordOk(req.user, req.body && req.body.password))) return bad(res, 'Your password is not right.', 403);
    const secret = totp.newSecret();
    await Mfa.save(req.user.id, { pending: totp.seal(secret) });
    return res.json({ success: true, secret, uri: totp.otpauthUri(secret, req.user.email) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/2fa/enable', signedIn, setupLimit, async (req, res, next) => {
  try {
    const m = await Mfa.get(req.user.id);
    if (m.enabledAt) return bad(res, 'Two-step sign-in is already on.', 409);
    const secret = m.pending ? totp.open(m.pending) : null;
    if (!secret) return bad(res, 'Start the set-up again.', 409);
    const step = totp.verify(secret, req.body && req.body.code);
    if (step === null) return bad(res, 'That code is not right. Check the time on your phone and try again.');
    const codes = totp.newRecoveryCodes();
    await Mfa.save(req.user.id, {
      secret: m.pending, pending: null, enabledAt: new Date().toISOString(),
      recovery: codes.map(totp.hashRecovery), lastStep: step
    });
    return res.json({ success: true, recoveryCodes: codes });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/2fa/disable', signedIn, setupLimit, async (req, res, next) => {
  try {
    const { password, code } = req.body || {};
    if (!(await Mfa.enabled(req.user.id))) return bad(res, 'Two-step sign-in is not on.', 409);
    if (!(await passwordOk(req.user, password))) return bad(res, 'Your password is not right.', 403);
    const check = await signin.checkCode(req.user.id, String(code || ''));
    if (!check.ok) return bad(res, 'That code is not right.', 403);
    await Mfa.disable(req.user.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/2fa/recovery-codes', signedIn, setupLimit, async (req, res, next) => {
  try {
    if (!(await Mfa.enabled(req.user.id))) return bad(res, 'Two-step sign-in is not on.', 409);
    const check = await signin.checkCode(req.user.id, String((req.body && req.body.code) || ''));
    if (!check.ok) return bad(res, 'That code is not right.', 403);
    const codes = totp.newRecoveryCodes();
    await Mfa.save(req.user.id, { recovery: codes.map(totp.hashRecovery) });
    return res.json({ success: true, recoveryCodes: codes });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/me/sessions/:id', signedIn, async (req, res, next) => {
  try {
    const ok = await Sessions.revoke(req.params.id, req.user.id);
    if (!ok) return bad(res, 'Session not found.', 404);
    const current = req.auth && req.auth.claims && req.auth.claims.sid === req.params.id;
    if (current) { revokeToken(req.auth.token); clearSessionCookie(res); }
    return res.json({ success: true, signedOut: Boolean(current) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/sessions/sign-out-others', signedIn, async (req, res, next) => {
  try {
    await Sessions.revokeAll(req.user.id);
    // Keep this device signed in with a fresh session.
    await new Promise((r) => setTimeout(r, 2)); // a later issue time than the cut-off
    const sid = req.auth.claims && req.auth.claims.sid;
    const before = sid ? await Sessions.findById(sid) : null;
    const token = await signin.startSession(req, res, req.user, before ? before.method : 'password');
    return res.json({ success: true, token });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/security', admin, async (req, res, next) => {
  try {
    const admins = await UserModel.findAll({ role: 'ADMIN' });
    const on = await Mfa.enabledAmong(admins.map((a) => a.id));
    return res.json({
      success: true,
      admins: admins.map((a) => ({ id: String(a.id), name: a.name, email: a.email, mfa: on.has(String(a.id)), you: String(a.id) === String(req.user.id) }))
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/users/:id/2fa', admin, async (req, res, next) => {
  try {
    if (String(req.params.id) === String(req.user.id)) return bad(res, 'Turn your own two-step sign-in off from your profile.', 400);
    const user = await UserModel.findById(req.params.id);
    if (!user) return bad(res, 'User not found.', 404);
    if (!(await Mfa.enabled(user.id))) return bad(res, 'Two-step sign-in is not on for this member.', 409);
    await Mfa.disable(user.id);
    await Sessions.revokeAll(user.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.device = device;
