/**
 * Email delivery, admin alerts and confirmation reminders (all admin only).
 *
 *   GET    /api/admin/mail-health                       delivery counts, suppressions, alert settings
 *   PUT    /api/admin/mail-health/alerts                { enabled, kinds: { downtime, errors, queue, weekly } }
 *   POST   /api/admin/mail-health/alerts/test           sends a test alert to every eligible admin
 *   POST   /api/admin/mail-health/weekly-report         sends this week's report now
 *   DELETE /api/admin/mail-health/suppressions/:email   allow email to an address again
 *   GET    /api/admin/verification-reminders            who would get one, today's room
 *   POST   /api/admin/verification-reminders            start sending (background)
 */
const express = require('express');
const router = express.Router();
const { admin } = require('../middlewares/guards');
const Health = require('../services/mail-health.service');
const EmailLog = require('../models/email-log.model');
const rateLimit = require('../middlewares/security').rateLimit;

const fail = (res, err) => res.status(500).json({ success: false, error: err.message || 'Something went wrong.' });

router.get('/api/admin/mail-health', admin, async (req, res) => {
  try {
    const Mail = require('../services/mailtrap.service');
    return res.json({
      success: true,
      provider: Mail.activeProvider(),
      dailyLimit: Mail.dailyLimit(),
      sentToday: await EmailLog.countSince(Mail.startOfDayUtc()),
      ...(await Health.status())
    });
  } catch (err) { return fail(res, err); }
});

router.put('/api/admin/mail-health/alerts', admin, async (req, res) => {
  try {
    return res.json({ success: true, alerts: await Health.saveAlertSettings(req.body || {}) });
  } catch (err) { return fail(res, err); }
});

const testLimit = rateLimit({ name: 'alert-test', windowMs: 60 * 60 * 1000, max: 5, key: (req) => (req.user ? String(req.user.id) : '') });
router.post('/api/admin/mail-health/alerts/test', admin, testLimit, async (req, res) => {
  try {
    const r = await Health.alertAdmins('queue', {
      title: { en: 'Test alert', tr: 'Deneme uyarısı' },
      lines: [{ en: 'Alert emails work. You will get one like this when something needs attention.', tr: 'Uyarı e-postaları çalışıyor. Dikkat gereken bir durum olduğunda buna benzer bir e-posta alacaksın.' }],
      path: '/admin?tab=system'
    }, { force: true });
    if (r.skipped === 'no_recipients') {
      return res.status(409).json({ success: false, error: 'No admin has a confirmed email address, so alerts have nowhere to go.' });
    }
    return res.json({ success: true, sent: r.sent });
  } catch (err) { return fail(res, err); }
});

router.post('/api/admin/mail-health/weekly-report', admin, testLimit, async (req, res) => {
  try {
    const r = await Health.sendWeeklyReport({ force: true });
    if (r.skipped === 'no_recipients') {
      return res.status(409).json({ success: false, error: 'No admin has a confirmed email address, so alerts have nowhere to go.' });
    }
    return res.json({ success: true, sent: r.sent, stats: await Health.weeklyStats() });
  } catch (err) { return fail(res, err); }
});

router.delete('/api/admin/mail-health/suppressions/:email', admin, async (req, res) => {
  try {
    const removed = await EmailLog.unsuppress(req.params.email);
    if (!removed) return res.status(404).json({ success: false, error: 'That address is not on the list.' });
    return res.json({ success: true });
  } catch (err) { return fail(res, err); }
});

router.get('/api/admin/verification-reminders', admin, async (req, res) => {
  try {
    return res.json({ success: true, ...(await Health.reminderPreview()) });
  } catch (err) { return fail(res, err); }
});

router.post('/api/admin/verification-reminders', admin, async (req, res) => {
  try {
    const r = await Health.startReminders(req);
    if (!r.started) {
      const msg = {
        running: 'Reminders are already being sent.',
        daily_limit: "Today's sending limit is used up. Try again tomorrow.",
        nobody: 'There is nobody to remind.'
      }[r.reason] || 'Nothing was sent.';
      return res.status(409).json({ success: false, code: r.reason, error: msg, run: r.run });
    }
    return res.status(202).json({ success: true, count: r.count, run: r.run });
  } catch (err) { return fail(res, err); }
});

module.exports = router;
