const express = require('express');
const router = express.Router();
const { signedIn, isAdmin } = require('../middlewares/guards');
const Notifications = require('../models/notification.model');
const Prefs = require('../models/notification-prefs.model');

/**
 * In-app notifications for the signed-in member.
 *
 *   GET  /api/me/notifications?limit=20     { notifications, unread }
 *   POST /api/me/notifications/read          { ids?: [...] }  marks those, or all, as read
 *   GET  /api/me/notification-prefs          { prefs: { categories, mutedGroups }, categories: [...] }
 *   PUT  /api/me/notification-prefs          { categories: { events: { push: false } } }
 *   PUT  /api/me/notification-prefs/groups/:id   { muted: true|false }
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

/** The categories this member can set, in display order (admin ones only for admins). */
function describePrefs(req, prefs) {
  const admin = isAdmin(req);
  const categories = Object.entries(Prefs.CATEGORIES)
    .filter(([, c]) => admin || !c.adminOnly)
    .map(([key, c]) => ({ key, inAppLocked: Boolean(c.inAppLocked), ...prefs.categories[key] }));
  return { categories, mutedGroups: prefs.mutedGroups, weeklyDigest: prefs.weeklyDigest, newsletter: prefs.newsletter, eventEmails: prefs.eventEmails };
}

router.get('/api/me/notification-prefs', signedIn, async (req, res, next) => {
  try {
    return res.json({ success: true, prefs: describePrefs(req, await Prefs.get(req.user.id)) });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/me/notification-prefs', signedIn, async (req, res, next) => {
  try {
    const body = req.body || {};
    const hasCats = body.categories && typeof body.categories === 'object' && !Array.isArray(body.categories);
    if (!hasCats && typeof body.weeklyDigest !== 'boolean' && typeof body.newsletter !== 'boolean' && typeof body.eventEmails !== 'boolean') {
      return res.status(400).json({ success: false, error: 'Send the categories to change.' });
    }
    const prefs = await Prefs.update(req.user.id, { categories: hasCats ? body.categories : {}, weeklyDigest: body.weeklyDigest, newsletter: body.newsletter, eventEmails: body.eventEmails });
    return res.json({ success: true, prefs: describePrefs(req, prefs) });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/me/notification-prefs/groups/:id', signedIn, async (req, res, next) => {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ success: false, error: 'Group not found.' });
    const group = await require('../models/group.model').findById(req.params.id);
    if (!group) return res.status(404).json({ success: false, error: 'Group not found.' });
    const muted = Boolean(req.body && req.body.muted);
    const prefs = await Prefs.setGroupMuted(req.user.id, group.id, muted);
    return res.json({ success: true, muted, prefs: describePrefs(req, prefs) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
