/**
 * Content filter and the "held for review" queue.
 *
 * Group posts, groups, events and job postings run through services/content-filter.service.js
 * before they are saved. When the filter flags one, nothing is published: the submission waits
 * here and the author is told an admin will look at it. Admins are never filtered.
 *
 *   GET  /api/admin/held?status=PENDING|DONE      the queue (admin)
 *   POST /api/admin/held/:id/decide                { decision: approve|reject, note }   (admin)
 *   GET  /api/admin/content-filter                 { enabled, words, baseCount } (admin)
 *   PUT  /api/admin/content-filter                 { enabled, words }            (admin)
 */
const express = require('express');
const router = express.Router();
const { admin, isAdmin } = require('../middlewares/guards');
const Filter = require('../services/content-filter.service');
const Held = require('../models/held-content.model');
const Notifications = require('../models/notification.model');
const UserModel = require('../models/user.model');

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });

// A short line naming the submission (its title or the start of the post); the kind is sent separately.
const LABEL = {
  group_post: (p) => String(p.body || '').replace(/\s+/g, ' ').slice(0, 80),
  group: (p) => p.name || '',
  event: (p) => (p.value && p.value.title) || '',
  job: (p) => `${p.title || ''}${p.company ? ' · ' + p.company : ''}`
};
const label = (item) => (LABEL[item.kind] ? LABEL[item.kind](item.payload) : item.kind).slice(0, 140);

/**
 * Check a submission; when it is flagged, keep it for review and answer 202.
 * @returns {Promise<boolean>} true when the response was sent (the caller must stop).
 */
async function holdIfFlagged(req, res, kind, payload, texts) {
  if (!req.user || isAdmin(req)) return false;
  const verdict = await Filter.check(texts).catch(() => ({ flagged: false }));
  if (!verdict.flagged) return false;
  const item = await Held.create({ kind, userId: req.user.id, payload, reason: verdict.reason, why: verdict.why });
  const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
  await Promise.all(admins.map((a) => Notifications.create(a.id, 'content_held', { label: label(item), kind, name: req.user.name }, '/admin?tab=reports#heldSection').catch(() => null)));
  res.status(202).json({
    success: true,
    held: true,
    heldId: item.id,
    message: 'Thanks! Your post will appear once an admin has checked it.'
  });
  return true;
}

/** Publish a held submission as if the author had just sent it. Returns { id, link } or throws. */
async function publish(item) {
  const user = await UserModel.findById(item.userId);
  if (!user) throw new Error('The author no longer has an account.');
  const p = item.payload;
  const notify = require('../services/notify.service');

  if (item.kind === 'group_post') {
    const Groups = require('../models/group.model');
    const g = await Groups.findById(p.groupId);
    if (!g) throw new Error('That group no longer exists.');
    if (!(await Groups.roleOf(g.id, user.id))) throw new Error('The author has left the group.');
    const post = await Groups.addPost(g.id, user.id, String(p.body || ''));
    notify.groupPost(g, post, user);
    return { id: post.id, link: `/groups/${encodeURIComponent(g.id)}#post-${post.id}` };
  }
  if (item.kind === 'group') {
    const Groups = require('../models/group.model');
    if (await Groups.nameTaken(p.name)) throw new Error('A group with this name was created in the meantime.');
    const g = await Groups.create({ name: p.name, description: p.description, kind: p.kind, createdBy: user.id });
    return { id: g.id, link: `/groups/${encodeURIComponent(g.id)}` };
  }
  if (item.kind === 'event') {
    const Events = require('../models/event.model');
    const value = p.value || {};
    if (new Date(value.startsAt).getTime() < Date.now()) throw new Error('The event has already started. Reject it instead.');
    let group = null;
    if (p.groupId) {
      group = await require('../models/group.model').findById(p.groupId);
      if (!group) throw new Error('The event\'s group no longer exists.');
    }
    const event = await Events.create({ ...value, createdBy: user.id, organizerName: user.name, groupId: group ? group.id : null });
    if (group) await notify.groupEvent(event, group, user);
    else await notify.event(event, user);
    return { id: event.id, link: `/events/${encodeURIComponent(event.id)}` };
  }
  if (item.kind === 'job') {
    const job = await require('../models/job-posting.model').create({ ...p, userId: user.id });
    return { id: job.id, link: `/jobs/${encodeURIComponent(job.id)}` };
  }
  throw new Error('Unknown kind.');
}

router.get('/api/admin/held', admin, async (req, res, next) => {
  try {
    const status = String(req.query.status || '').toUpperCase() === 'DONE' ? 'DONE' : 'PENDING';
    const items = await Held.list({ status });
    const names = {};
    await Promise.all([...new Set(items.map((i) => i.userId).filter(Boolean))].map(async (id) => {
      const u = await UserModel.findById(id).catch(() => null);
      names[id] = u ? u.name : null;
    }));
    return res.json({
      success: true,
      status,
      pending: await Held.countPending(),
      items: items.map((i) => ({ ...i, label: label(i), authorName: names[i.userId] || 'Former member' }))
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/held/:id/decide', admin, async (req, res, next) => {
  try {
    const item = await Held.findById(req.params.id);
    if (!item) return bad(res, 'Not found.', 404);
    if (item.status !== 'PENDING') return bad(res, 'This was already decided.', 409);
    const decision = String((req.body && req.body.decision) || '').toLowerCase();
    const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
    if (!['approve', 'reject'].includes(decision)) return bad(res, 'Choose approve or reject.');

    if (decision === 'reject') {
      const done = await Held.decide(item.id, { status: 'REJECTED', adminId: req.user.id });
      if (!done) return bad(res, 'This was already decided.', 409);
      await Notifications.create(item.userId, 'held_rejected', { label: label(item), kind: item.kind, note }, null).catch(() => null);
      return res.json({ success: true, item: done });
    }
    // Claim it first so two admins can't publish it twice.
    const claimed = await Held.decide(item.id, { status: 'APPROVED', adminId: req.user.id });
    if (!claimed) return bad(res, 'This was already decided.', 409);
    let out;
    try {
      out = await publish(item);
    } catch (err) {
      // Put it back so the admin can reject it instead.
      await Held.reopen(item.id).catch(() => null);
      return bad(res, `Could not publish it: ${err.message}`, 409);
    }
    await Held.setResult(item.id, out.id).catch(() => null);
    await Notifications.create(item.userId, 'held_approved', { label: label(item), kind: item.kind }, out.link).catch(() => null);
    return res.json({ success: true, item: { ...claimed, resultId: String(out.id) }, link: out.link });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/content-filter', admin, async (req, res, next) => {
  try {
    const s = await Filter.settings();
    return res.json({ success: true, enabled: s.enabled, words: s.words, baseCount: Filter.BASE_WORDS.length });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/admin/content-filter', admin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const list = Array.isArray(body.words) ? body.words : String(body.words || '');
    const saved = await Filter.save({ enabled: body.enabled !== false, words: list });
    return res.json({ success: true, enabled: saved.enabled, words: saved.words, baseCount: Filter.BASE_WORDS.length });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.holdIfFlagged = holdIfFlagged;
