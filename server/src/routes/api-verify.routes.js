const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const UserModel = require('../models/user.model');
const Verification = require('../services/email-verification.service');

/**
 * Email confirmation.
 *
 *   POST /api/me/verify-email        send a new confirmation link to the signed-in member
 *   POST /api/verify-email {token}   confirm an address from the link (no sign-in needed)
 */
const resendLimit = rateLimit({
  name: 'verify-send', windowMs: 15 * 60 * 1000, max: 3,
  key: (req) => (req.user ? String(req.user.id) : ''),
  message: 'We just sent you a link. Please check your inbox, or try again in 15 minutes.'
});
const confirmLimit = rateLimit({ name: 'verify-confirm', windowMs: 15 * 60 * 1000, max: 30 });

router.post('/api/me/verify-email', signedIn, resendLimit, async (req, res) => {
  try {
    const user = await UserModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, error: 'Account not found.' });
    if (user.emailVerified === true) return res.json({ success: true, alreadyVerified: true, user });
    const result = await Verification.sendVerification(req, user);
    if (result.emailDelivery && result.emailDelivery.suppressed) {
      return res.status(422).json({
        success: false,
        code: 'email_undeliverable',
        error: 'Email to this address could not be delivered before. Please check it in your profile, or use another address.'
      });
    }
    const delivered = result.emailDelivery && result.emailDelivery.status !== 'FAILED';
    return res.status(delivered ? 200 : 502).json({
      success: delivered,
      message: delivered ? `We sent a confirmation link to ${user.email}.` : 'The email could not be sent. Please try again later.',
      ...result
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Could not send the confirmation email.' });
  }
});

router.post('/api/verify-email', confirmLimit, async (req, res) => {
  const token = req.body && typeof req.body.token === 'string' ? req.body.token.trim() : '';
  if (!token) return res.status(400).json({ success: false, error: 'The confirmation link is incomplete.' });
  try {
    const user = await Verification.confirm(token);
    if (!user) {
      return res.status(400).json({ success: false, error: 'This confirmation link has expired or is no longer valid.' });
    }
    return res.json({ success: true, message: 'Your email address is confirmed.', user });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Could not confirm your email right now.' });
  }
});

module.exports = router;
