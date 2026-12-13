const express = require('express');
const router = express.Router();
const { signedIn, admin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const digest = require('../services/digest.service');
const Prefs = require('../models/notification-prefs.model');

/**
 * Weekly summary email.
 *
 *   GET  /api/me/digest/preview      this week's summary for the signed-in member { subject, html, text, empty }
 *   POST /api/digest/unsubscribe     { token }  from the link in the email, no sign-in needed
 *   GET  /api/admin/digest           last run and how many members are due
 *   POST /api/admin/digest/run       send to everyone due now { dryRun? }
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const unsubLimit = rateLimit({ name: 'digest-unsub', windowMs: 15 * 60 * 1000, max: 30 });

router.get('/api/me/digest/preview', signedIn, async (req, res, next) => {
  try {
    const mail = await digest.compose(req.user, { req });
    return res.json({ success: true, subject: mail.subject, html: mail.html, text: mail.text, empty: mail.digest.empty, lang: mail.lang });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/digest/unsubscribe', unsubLimit, async (req, res, next) => {
  try {
    const ok = await digest.unsubscribe(String((req.body && req.body.token) || ''));
    if (!ok) return bad(res, 'This link is no longer valid. You can turn the weekly summary off in your notification settings.', 404);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/digest', admin, async (req, res, next) => {
  try {
    return res.json({ success: true, lastRun: digest.lastRun(), due: (await Prefs.digestDue()).length, inWindow: digest.isSendWindow() });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/digest/run', admin, async (req, res, next) => {
  try {
    const stats = await digest.sendDue({ req, dryRun: Boolean(req.body && req.body.dryRun) });
    return res.json({ success: true, stats });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
