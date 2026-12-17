/**
 * Moderation: members report profiles, jobs, events, conversations, groups and group posts and block
 * other members; admins work through the report queue and suspend accounts.
 *
 *   POST   /api/reports                         { targetType, targetId, reason, details }
 *   GET    /api/me/blocks                       people I blocked
 *   GET    /api/users/:id/block                 { blocked, contactable }
 *   PUT    /api/users/:id/block                 block a member
 *   DELETE /api/users/:id/block                 unblock
 *   GET    /api/admin/reports?status=OPEN|CLOSED|ALL
 *   POST   /api/admin/reports/:id/resolve       { action: dismiss|remove|suspend, note }
 *   GET    /api/admin/suspensions
 *   PUT    /api/admin/users/:id/suspension      { reason }
 *   DELETE /api/admin/users/:id/suspension
 */
const express = require('express');
const router = express.Router();
const { signedIn, admin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const { Reports, Blocks, Suspensions } = require('../models/moderation.model');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const JobPostingModel = require('../models/job-posting.model');
const Events = require('../models/event.model');
const ContactModel = require('../models/contact.model');
const Notifications = require('../models/notification.model');
const notify = require('../services/notify.service');

const REASONS = ['SPAM', 'HARASSMENT', 'INAPPROPRIATE', 'FAKE', 'SCAM', 'OTHER'];
const TYPES = ['profile', 'job', 'event', 'conversation', 'group', 'group_post', 'story', 'class_photo'];
const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });

const reportLimit = rateLimit({
  name: 'report', windowMs: 60 * 60 * 1000, max: 20,
  key: (req) => (req.user ? String(req.user.id) : ''),
  message: 'You have sent a lot of reports recently. Please try again later.'
});

/** What a report points at: { userId (owner), label, link } or null when it doesn't exist / isn't visible. */
async function resolveTarget(type, id, me) {
  if (type === 'profile') {
    const a = await AlumniModel.findById(id);
    return a ? { userId: a.userId ? String(a.userId) : null, label: a.name, link: `/people/${encodeURIComponent(a.id)}` } : null;
  }
  if (type === 'job') {
    const j = await JobPostingModel.findById(id);
    return j ? { userId: j.userId ? String(j.userId) : null, label: `${j.title} · ${j.company}`, link: `/jobs/${encodeURIComponent(j.id)}` } : null;
  }
  if (type === 'event') {
    const e = await Events.findById(id);
    return e ? { userId: e.createdBy ? String(e.createdBy) : null, label: e.title, link: `/events/${encodeURIComponent(e.id)}` } : null;
  }
  if (type === 'group') {
    const Groups = require('../models/group.model');
    const g = await Groups.findById(id);
    return g ? { userId: g.createdBy ? String(g.createdBy) : null, label: g.name, link: `/groups/${encodeURIComponent(g.id)}` } : null;
  }
  if (type === 'group_post') {
    const Groups = require('../models/group.model');
    const p = await Groups.findPost(id);
    if (!p) return null;
    const g = await Groups.findById(p.groupId);
    return { userId: p.userId ? String(p.userId) : null, label: `Post by ${p.authorName} in ${g ? g.name : 'a group'}`, link: `/groups/${encodeURIComponent(p.groupId)}#post-${p.id}` };
  }
  if (type === 'story') {
    const s = await require('../models/story.model').findById(id);
    if (!s || (s.status !== 'APPROVED' && me && String(me) !== String(s.userId))) return null;
    return { userId: s.userId ? String(s.userId) : null, label: `Story: ${s.title}`, link: `/stories/${encodeURIComponent(s.id)}` };
  }
  if (type === 'class_photo') {
    const p = await require('./api-class.routes').ClassPhotos.find(id);
    return p ? { userId: p.userId ? String(p.userId) : null, label: `Photo in the class of ${p.classYear}${p.caption ? ': ' + p.caption : ''}`, link: `/classes/${p.classYear}#photo-${p.id}` } : null;
  }
  if (type === 'conversation') {
    const c = await ContactModel.findById(id);
    if (!c) return null;
    const a = await AlumniModel.findById(c.alumniId);
    const ownerId = a && a.userId ? String(a.userId) : null;
    // Only the two people in a conversation can report it; the target is the other one.
    if (me && String(me) !== c.fromUserId && String(me) !== ownerId) return null;
    const otherIsOwner = String(me) === c.fromUserId;
    return {
      userId: otherIsOwner ? ownerId : c.fromUserId,
      label: `Conversation with ${otherIsOwner ? (a ? a.name : 'alumni') : c.fromName}`,
      link: null
    };
  }
  return null;
}

/* ------------------------------------------------------------------ reports */

router.post('/api/reports', signedIn, reportLimit, async (req, res, next) => {
  try {
    const body = req.body || {};
    const targetType = String(body.targetType || '').toLowerCase();
    const targetId = String(body.targetId || '').trim();
    const reason = String(body.reason || '').toUpperCase();
    const details = String(body.details || '').trim();
    if (!TYPES.includes(targetType) || !targetId) return bad(res, 'Choose what you are reporting.');
    if (!REASONS.includes(reason)) return bad(res, 'Choose a reason.');
    if (details.length > 1000) return bad(res, 'Keep the details under 1000 characters.');
    if (reason === 'OTHER' && details.length < 5) return bad(res, 'Tell us briefly what is wrong.');

    const target = await resolveTarget(targetType, targetId, req.user.id);
    if (!target) return bad(res, 'We could not find that. It may have been removed.', 404);
    if (target.userId && target.userId === String(req.user.id)) return bad(res, "You can't report your own content.");

    const { report, duplicate } = await Reports.create({
      reporterUserId: req.user.id, targetType, targetId, targetUserId: target.userId, targetLabel: target.label, reason, details
    });
    if (!duplicate) {
      const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
      await Promise.all(admins.map((a) => Notifications.create(a.id, 'report_filed', {
        reportId: report.id, targetType, label: target.label, reason
      }, '/admin?tab=reports').catch(() => null)));
    }
    return res.status(duplicate ? 200 : 201).json({
      success: true,
      duplicate,
      message: duplicate ? 'You have already reported this. Our team is looking into it.' : 'Thanks for letting us know. An admin will review it.'
    });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------- blocks */

router.get('/api/me/blocks', signedIn, async (req, res, next) => {
  try {
    const rows = await Blocks.listBy(req.user.id);
    const people = await Promise.all(rows.map(async (b) => {
      const u = await UserModel.findById(b.userId).catch(() => null);
      const a = u ? await AlumniModel.findByUserId(u.id).catch(() => null) : null;
      return { userId: b.userId, name: u ? u.name : 'Former member', alumniId: a ? a.id : null, createdAt: b.createdAt };
    }));
    return res.json({ success: true, blocks: people });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/users/:id/block', signedIn, async (req, res, next) => {
  try {
    const blocked = await Blocks.has(req.user.id, req.params.id);
    const contactable = !(await Blocks.between(req.user.id, req.params.id));
    return res.json({ success: true, blocked, contactable });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/users/:id/block', signedIn, async (req, res, next) => {
  try {
    if (String(req.params.id) === String(req.user.id)) return bad(res, "You can't block yourself.");
    const other = await UserModel.findById(req.params.id);
    if (!other) return bad(res, 'Member not found.', 404);
    if (String(other.role).toUpperCase() === 'ADMIN') return bad(res, "Site administrators can't be blocked. Report a problem instead.");
    await Blocks.add(req.user.id, other.id);
    return res.json({ success: true, blocked: true, message: `${other.name} is blocked. You won't receive messages or requests from them.` });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/users/:id/block', signedIn, async (req, res, next) => {
  try {
    await Blocks.remove(req.user.id, req.params.id);
    return res.json({ success: true, blocked: false });
  } catch (err) {
    return next(err);
  }
});

/* -------------------------------------------------------------------- admin */

async function describe(reports) {
  const ids = new Set();
  reports.forEach((r) => { if (r.reporterUserId) ids.add(r.reporterUserId); if (r.targetUserId) ids.add(r.targetUserId); });
  const users = {};
  await Promise.all([...ids].map(async (id) => { users[id] = await UserModel.findById(id).catch(() => null); }));
  const against = await Reports.countAgainst(reports.map((r) => r.targetUserId));
  const suspended = await Suspensions.all();
  return Promise.all(reports.map(async (r) => {
    const t = r.status === 'OPEN' ? await resolveTarget(r.targetType, r.targetId, null).catch(() => null) : null;
    const tu = r.targetUserId && users[r.targetUserId];
    return {
      ...r,
      reporterName: r.reporterUserId && users[r.reporterUserId] ? users[r.reporterUserId].name : 'Former member',
      targetUserName: tu ? tu.name : null,
      targetUserRole: tu ? tu.role : null,
      targetUserSuspended: Boolean(r.targetUserId && suspended[r.targetUserId]),
      reportsAgainstUser: r.targetUserId ? against[r.targetUserId] || 0 : 0,
      targetExists: r.status === 'OPEN' ? Boolean(t) : null,
      targetLink: t ? t.link : null
    };
  }));
}

router.get('/api/admin/reports', admin, async (req, res, next) => {
  try {
    const status = ['OPEN', 'CLOSED', 'ALL'].includes(String(req.query.status || '').toUpperCase()) ? String(req.query.status).toUpperCase() : 'OPEN';
    const reports = await describe(await Reports.list({ status }));
    return res.json({ success: true, status, openCount: await Reports.countOpen(), reports });
  } catch (err) {
    return next(err);
  }
});

async function removeTarget(report, adminUser) {
  if (report.targetType === 'job') return Boolean(await JobPostingModel.delete(report.targetId));
  if (report.targetType === 'event') {
    const e = await Events.findById(report.targetId);
    if (!e) return false;
    const attendees = await Events.attendees(e.id);
    await Events.delete(e.id);
    if (new Date(e.endsAt || e.startsAt) > new Date()) await notify.eventCancelled(e, attendees, adminUser);
    return true;
  }
  if (report.targetType === 'conversation') return ContactModel.delete(report.targetId);
  if (report.targetType === 'story') return require('../models/story.model').delete(report.targetId);
  if (report.targetType === 'class_photo') return require('./api-class.routes').ClassPhotos.delete(report.targetId);
  if (report.targetType === 'group') return require('../models/group.model').delete(report.targetId);
  if (report.targetType === 'group_post') return require('../models/group.model').deletePost(report.targetId);
  return false;
}

async function suspend(userId, reason, adminUser) {
  const u = await UserModel.findById(userId);
  if (!u) return { error: 'That member no longer exists.', status: 404 };
  if (String(u.role).toUpperCase() === 'ADMIN') return { error: "Admins can't be suspended. Change their role first.", status: 400 };
  if (String(u.id) === String(adminUser.id)) return { error: "You can't suspend yourself.", status: 400 };
  return { suspension: await Suspensions.suspend(u.id, { reason, byUserId: adminUser.id }), user: u };
}

router.post('/api/admin/reports/:id/resolve', admin, async (req, res, next) => {
  try {
    const report = await Reports.findById(req.params.id);
    if (!report) return bad(res, 'Report not found.', 404);
    if (report.status !== 'OPEN') return bad(res, 'This report was already handled.', 409);
    const action = String((req.body && req.body.action) || '').toLowerCase();
    const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
    if (!['dismiss', 'remove', 'suspend'].includes(action)) return bad(res, 'Choose an action.');

    let resolution = 'dismissed';
    if (action === 'remove') {
      if (report.targetType === 'profile') return bad(res, 'Profiles are not removed from here. Suspend the account instead.');
      const removed = await removeTarget(report, req.user);
      resolution = removed ? 'removed' : 'already_gone';
    } else if (action === 'suspend') {
      if (!report.targetUserId) return bad(res, 'No member account is linked to this report.');
      const out = await suspend(report.targetUserId, note || `Report #${report.id}: ${report.reason.toLowerCase()}`, req.user);
      if (out.error) return bad(res, out.error, out.status);
      resolution = 'suspended';
    }
    const closed = await Reports.close(report, { resolution, note, adminId: req.user.id });
    return res.json({ success: true, resolution, closed });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/suspensions', admin, async (req, res, next) => {
  try {
    return res.json({ success: true, suspensions: await Suspensions.all() });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/admin/users/:id/suspension', admin, async (req, res, next) => {
  try {
    const out = await suspend(req.params.id, String((req.body && req.body.reason) || '').trim().slice(0, 500), req.user);
    if (out.error) return bad(res, out.error, out.status);
    return res.json({ success: true, suspension: out.suspension });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/users/:id/suspension', admin, async (req, res, next) => {
  try {
    await Suspensions.lift(req.params.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
