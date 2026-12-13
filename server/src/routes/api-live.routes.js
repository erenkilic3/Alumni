const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const realtime = require('../services/realtime.service');
const push = require('../services/push.service');
const Subscriptions = require('../models/push-subscription.model');

/**
 * Live updates and push notifications.
 *
 *   GET    /api/me/live?cursor=…   held open until something happens (long polling)
 *                                  → { cursor, events: [{ type: 'notification'|'message', … }], reset? }
 *   GET    /api/push/key            { publicKey }  the VAPID key browsers subscribe with
 *   GET    /api/me/push             { devices }    this member's subscribed browsers
 *   POST   /api/me/push             { subscription: { endpoint, keys: { p256dh, auth } }, lang }
 *   DELETE /api/me/push             { endpoint }   stop pushes to that browser
 *   POST   /api/me/push/test        sends a test notification to each subscribed browser
 */
router.get('/api/me/live', signedIn, (req, res, next) => {
  // The page says which language it shows; emails (weekly summary) follow it.
  if (req.query.lang) require('../models/notification-prefs.model').setLang(req.user.id, String(req.query.lang)).catch(() => null);
  return realtime.handle(req, res, next);
});

router.get('/api/push/key', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, publicKey: await push.publicKey() });
  } catch (err) {
    return next(err);
  }
});

const device = (s) => ({ id: s.id, userAgent: s.userAgent, lang: s.lang, createdAt: s.createdAt, lastSuccessAt: s.lastSuccessAt });

router.get('/api/me/push', signedIn, async (req, res, next) => {
  try {
    const subs = await Subscriptions.listForUser(req.user.id);
    const endpoint = String(req.query.endpoint || '');
    return res.json({ success: true, devices: subs.map(device), thisDevice: endpoint ? subs.some((s) => s.endpoint === endpoint) : undefined });
  } catch (err) {
    return next(err);
  }
});

const B64U = /^[A-Za-z0-9_-]+$/;

router.post('/api/me/push', signedIn, async (req, res, next) => {
  try {
    const sub = (req.body && req.body.subscription) || {};
    const endpoint = String(sub.endpoint || '');
    const keys = sub.keys || {};
    const p256dh = String(keys.p256dh || '');
    const auth = String(keys.auth || '');
    if (!endpoint || endpoint.length > 1000 || !push.allowedEndpoint(endpoint)) {
      return res.status(400).json({ success: false, error: 'This browser’s push service is not supported.' });
    }
    if (!B64U.test(p256dh) || push._fromB64u(p256dh).length !== 65 || !B64U.test(auth) || push._fromB64u(auth).length < 16) {
      return res.status(400).json({ success: false, error: 'The subscription keys are not valid.' });
    }
    const saved = await Subscriptions.upsert(req.user.id, {
      endpoint, p256dh, auth,
      lang: String((req.body && req.body.lang) || '').toLowerCase(),
      userAgent: req.get('user-agent')
    });
    return res.status(201).json({ success: true, device: device(saved) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/me/push', signedIn, async (req, res, next) => {
  try {
    const endpoint = String((req.body && req.body.endpoint) || req.query.endpoint || '');
    if (!endpoint) return res.status(400).json({ success: false, error: 'Which browser? Send its endpoint.' });
    const removed = await Subscriptions.removeEndpoint(endpoint, req.user.id);
    return res.json({ success: true, removed });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/push/test', signedIn, async (req, res, next) => {
  try {
    const sent = await push.test(req.user.id);
    if (!sent) return res.status(409).json({ success: false, error: 'No device received it. Turn notifications on in this browser first.' });
    return res.json({ success: true, sent });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
