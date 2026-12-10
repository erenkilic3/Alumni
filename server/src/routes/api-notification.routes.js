const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const Notifications = require('../models/notification.model');

/**
 * In-app notifications for the signed-in member.
 *
 *   GET  /api/me/notifications?limit=20     { notifications, unread }
 *   POST /api/me/notifications/read          { ids?: [...] }  marks those, or all, as read
 */
router.get('/api/me/notifications', signedIn, async (req, res, next) => {
  try {
    const [notifications, unread] = await Promise.all([
      Notifications.listForUser(req.user.id, req.query.limit),
      Notifications.unreadCount(req.user.id)
    ]);
    return res.json({ success: true, notifications, unread });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/notifications/read', signedIn, async (req, res, next) => {
  try {
    const ids = req.body && Array.isArray(req.body.ids) ? req.body.ids : null;
    const updated = await Notifications.markRead(req.user.id, ids);
    return res.json({ success: true, updated, unread: await Notifications.unreadCount(req.user.id) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
