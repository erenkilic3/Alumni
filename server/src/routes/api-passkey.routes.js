/**
 * Passkeys: sign in with the phone's or computer's screen lock instead of a password.
 *
 *   GET    /api/me/passkeys                 my passkeys
 *   POST   /api/me/passkeys/options         start adding one (returns creation options)
 *   POST   /api/me/passkeys                 { credential, name }  finish adding it
 *   DELETE /api/me/passkeys/:id             remove one
 *   POST   /api/passkeys/login/options      start signing in (no account needed yet)
 *   POST   /api/passkeys/login              { credential }  finish: a session, like a password sign-in
 *
 * Passkeys only work on the site's own https address (browsers refuse them on a bare IP).
 * A passkey that confirmed the person (fingerprint, face, PIN) counts as two-step sign-in;
 * one that didn't still asks for the authenticator code when two-step sign-in is on.
 */
const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const Passkeys = require('../models/passkey.model');
const WebAuthn = require('../utils/webauthn');

const CHALLENGE_MS = 5 * 60 * 1000;
const challenges = new Map(); // challenge → { kind, userId?, origin, rpId, exp }
function sweep() { const now = Date.now(); for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k); }

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });

/** The origin this request comes from, if passkeys may be used there. */
function originFor(req) {
  const origin = String(req.get('origin') || '');
  const allowed = new Set();
  try { allowed.add(new URL(require('../utils/site-url').siteUrl(req)).origin); } catch (_) { /* ignore */ }
  if (origin && allowed.has(origin) && origin.startsWith('https://')) return origin;
  // Development and tests: localhost is a secure context for browsers.
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}
const rpIdOf = (origin) => new URL(origin).hostname;
const siteName = () => require('../services/branding.service').apply('AlumniSphere');

const optionsLimit = rateLimit({ name: 'passkey-options', windowMs: 60 * 1000, max: 30 });
const loginLimit = rateLimit({ name: 'passkey-login', windowMs: 15 * 60 * 1000, max: 30 });

router.get('/api/me/passkeys', signedIn, async (req, res, next) => {
  try {
    const list = await Passkeys.listForUser(req.user.id);
    return res.json({ success: true, passkeys: list.map((p) => ({ id: p.id, name: p.name, backedUp: p.backedUp, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })) });
  } catch (err) { return next(err); }
});

router.post('/api/me/passkeys/options', signedIn, optionsLimit, async (req, res, next) => {
  try {
    const origin = originFor(req);
    if (!origin) return bad(res, 'Passkeys can only be added on the site\'s secure (https) address.');
    const existing = await Passkeys.listForUser(req.user.id);
    if (existing.length >= 10) return bad(res, 'You already have 10 passkeys. Remove one first.');
    sweep();
    const challenge = WebAuthn.newChallenge();
    const rpId = rpIdOf(origin);
    challenges.set(challenge, { kind: 'reg', userId: String(req.user.id), origin, rpId, exp: Date.now() + CHALLENGE_MS });
    return res.json({
      success: true,
      options: {
        challenge,
        rp: { id: rpId, name: siteName() },
        user: { id: WebAuthn.b64u(Buffer.from(String(req.user.id))), name: req.user.email, displayName: req.user.name || req.user.email },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        timeout: 120000,
        attestation: 'none',
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
        excludeCredentials: existing.map((p) => ({ type: 'public-key', id: p.credentialId, transports: p.transports }))
      }
    });
  } catch (err) { return next(err); }
});

router.post('/api/me/passkeys', signedIn, optionsLimit, async (req, res, next) => {
  try {
    const credential = req.body && req.body.credential;
    let challenge = '';
    try { challenge = JSON.parse(WebAuthn.fromB64u(credential.response.clientDataJSON).toString('utf8')).challenge; } catch (_) { /* checked below */ }
    const pending = challenges.get(challenge);
    if (!pending || pending.kind !== 'reg' || pending.userId !== String(req.user.id) || pending.exp < Date.now()) {
      return bad(res, 'This passkey request has expired. Please try again.');
    }
    challenges.delete(challenge);
    let checked;
    try {
      checked = WebAuthn.verifyRegistration(credential, { challenge, origins: [pending.origin], rpId: pending.rpId });
    } catch (e) { return bad(res, e.message); }
    const name = String((req.body && req.body.name) || '').replace(/\s+/g, ' ').trim().slice(0, 60)
      || require('../utils/device').device(req.get('user-agent'));
    try {
      const saved = await Passkeys.create({ userId: req.user.id, credentialId: checked.credentialId, jwk: checked.jwk, alg: checked.alg, signCount: checked.signCount, transports: checked.transports, backedUp: checked.backedUp, name });
      return res.status(201).json({ success: true, passkey: { id: saved.id, name: saved.name, backedUp: saved.backedUp, createdAt: saved.createdAt, lastUsedAt: null } });
    } catch (e) {
      if (e.code === '23505') return bad(res, 'This passkey is already added.', 409);
      throw e;
    }
  } catch (err) { return next(err); }
});

router.delete('/api/me/passkeys/:id', signedIn, async (req, res, next) => {
  try {
    const ok = await Passkeys.remove(req.params.id, req.user.id);
    if (!ok) return bad(res, 'Passkey not found.', 404);
    return res.json({ success: true });
  } catch (err) { return next(err); }
});

router.post('/api/passkeys/login/options', optionsLimit, (req, res) => {
  const origin = originFor(req);
  if (!origin) return bad(res, 'Passkeys can only be used on the site\'s secure (https) address.');
  sweep();
  const challenge = WebAuthn.newChallenge();
  const rpId = rpIdOf(origin);
  challenges.set(challenge, { kind: 'login', origin, rpId, exp: Date.now() + CHALLENGE_MS });
  return res.json({ success: true, options: { challenge, rpId, timeout: 120000, userVerification: 'preferred', allowCredentials: [] } });
});

router.post('/api/passkeys/login', loginLimit, async (req, res, next) => {
  try {
    const credential = req.body && req.body.credential;
    let challenge = '';
    try { challenge = JSON.parse(WebAuthn.fromB64u(credential.response.clientDataJSON).toString('utf8')).challenge; } catch (_) { /* checked below */ }
    const pending = challenges.get(challenge);
    if (!pending || pending.kind !== 'login' || pending.exp < Date.now()) return bad(res, 'This sign-in has expired. Please try again.', 401);
    challenges.delete(challenge);

    const stored = credential && credential.id ? await Passkeys.findByCredentialId(credential.id) : null;
    if (!stored) return bad(res, 'This passkey is not linked to an account here. Sign in with your password and add it again.', 401);
    const handle = credential.response && credential.response.userHandle;
    if (handle && WebAuthn.fromB64u(handle).toString('utf8') !== stored.userId) return bad(res, 'This passkey does not match the account.', 401);

    let checked;
    try {
      checked = WebAuthn.verifyAssertion(credential, stored, { challenge, origins: [pending.origin], rpId: pending.rpId });
    } catch (e) { return bad(res, e.message, 401); }
    await Passkeys.used(stored.id, checked.signCount);

    const UserModel = require('../models/user.model');
    const user = await UserModel.findById(stored.userId);
    if (!user) return bad(res, 'This account no longer exists.', 401);
    const { Suspensions } = require('../models/moderation.model');
    if (await Suspensions.isSuspended(user.id)) return res.status(403).json({ success: false, error: require('../middlewares/auth.middleware').SUSPENDED_MESSAGE, suspended: true });

    const signin = require('../services/signin.service');
    let token;
    if (checked.userVerified) {
      token = await signin.startSession(req, res, user, 'passkey');
    } else {
      const done = await signin.complete(req, res, user, { method: 'passkey' });
      if (done.mfaRequired) return res.json({ success: true, mfaRequired: true, mfaToken: done.mfaToken });
      token = done.token;
    }
    const alumniProfile = await require('../models/alumni.model').findByUserId(user.id).catch(() => null);
    return res.json({ success: true, message: 'Signed in successfully.', token, user, alumniProfile });
  } catch (err) { return next(err); }
});

module.exports = router;
