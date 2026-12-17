const express = require('express');
const router = express.Router();
const { signedIn, admin, alumniOrAdmin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const Stories = require('../models/story.model');
const AlumniModel = require('../models/alumni.model');
const UserModel = require('../models/user.model');
const Notifications = require('../models/notification.model');

/**
 * Alumni stories ("A new job", "An award"…). Graduates write them; an admin approves
 * them before they are public. Editing an approved story sends it back to review.
 *
 *   GET    /api/stories?page=&limit=&classYear=   approved stories (public), newest first
 *   GET    /api/stories/:id                        one story: approved ones for everyone, others for the author and admins
 *   GET    /api/me/stories                         my stories with their review status
 *   POST   /api/stories                            { category, title, body }   (alumni, admin)
 *   PATCH  /api/stories/:id                        same fields (author, admin)
 *   DELETE /api/stories/:id                        (author, admin)
 *   GET    /api/admin/stories?status=PENDING       review queue (admin)
 *   POST   /api/admin/stories/:id/decide           { decision: 'approve'|'reject', note }   (admin)
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const createLimit = rateLimit({ name: 'story-create', windowMs: 60 * 60 * 1000, max: 10, key: (req) => String(req.user ? req.user.id : '') });
const MAX_PER_DAY = 3;

function validate(body) {
  const category = String(body.category || 'CAREER').toUpperCase();
  if (!Stories.CATEGORIES.includes(category)) return { error: 'Choose what the story is about.' };
  const title = String(body.title || '').trim().replace(/\s+/g, ' ');
  if (title.length < 5) return { error: 'Give the story a title (at least 5 characters).' };
  if (title.length > 160) return { error: 'The title can be at most 160 characters.' };
  const text = String(body.body || '').replace(/\r\n/g, '\n').trim();
  if (text.length < 80) return { error: 'Tell a little more: the story needs at least 80 characters.' };
  if (text.length > 6000) return { error: 'The story can be at most 6000 characters.' };
  return { value: { category, title, body: text } };
}

const isAuthor = (req, s) => Boolean(req.user && s.userId && String(s.userId) === String(req.user.id));

/** What the public sees; review details only for the author and admins. */
function view(req, s) {
  const mine = isAuthor(req, s);
  const out = { ...s, mine, canEdit: mine || isAdmin(req) };
  delete out.userId;
  if (!mine && !isAdmin(req)) delete out.reviewNote;
  return out;
}

async function tellAdmins(story) {
  const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
  await Promise.all((admins || [])
    .filter((a) => String(a.id) !== String(story.userId))
    .map((a) => Notifications.create(a.id, 'story_submitted', { storyId: story.id, title: story.title, name: story.authorName }, '/stories?review=1').catch(() => null)));
}

router.get('/api/stories', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const classYear = /^\d{4}$/.test(String(req.query.classYear || '')) ? Number(req.query.classYear) : null;
    const { items, total } = await Stories.list({ status: 'APPROVED', classYear, limit, offset: (page - 1) * limit });
    return res.json({
      success: true,
      stories: items.map((s) => view(req, s)),
      pagination: { page, limit, total, pages: Math.max(Math.ceil(total / limit), 1) }
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/stories', signedIn, async (req, res, next) => {
  try {
    const stories = await Stories.listForUser(req.user.id);
    return res.json({ success: true, stories: stories.map((s) => view(req, s)) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/stories/:id', async (req, res, next) => {
  try {
    const s = await Stories.findById(req.params.id);
    if (!s || (s.status !== 'APPROVED' && !isAuthor(req, s) && !isAdmin(req))) return bad(res, 'Story not found.', 404);
    return res.json({ success: true, story: view(req, s) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/stories', alumniOrAdmin, createLimit, async (req, res, next) => {
  try {
    const { value, error } = validate(req.body || {});
    if (error) return bad(res, error);
    const profile = await AlumniModel.findByUserId(req.user.id).catch(() => null);
    if (!profile && !isAdmin(req)) return bad(res, 'Create your alumni profile first, so readers know who you are.', 409);
    if (!isAdmin(req) && (await Stories.recentCount(req.user.id)) >= MAX_PER_DAY) {
      return bad(res, `You can share up to ${MAX_PER_DAY} stories a day. Please try again tomorrow.`, 429);
    }
    // Admins publish straight away; everyone else waits for review.
    const story = await Stories.create({
      ...value,
      userId: req.user.id,
      alumniId: profile ? profile.id : null,
      authorName: profile ? profile.name : req.user.name,
      status: isAdmin(req) ? 'APPROVED' : 'PENDING'
    });
    if (story.status === 'PENDING') await tellAdmins(story);
    return res.status(201).json({ success: true, story: view(req, story) });
  } catch (err) {
    return next(err);
  }
});

router.patch('/api/stories/:id', signedIn, async (req, res, next) => {
  try {
    const current = await Stories.findById(req.params.id);
    if (!current) return bad(res, 'Story not found.', 404);
    if (!isAuthor(req, current) && !isAdmin(req)) return bad(res, 'Only the author can change this story.', 403);
    const { value, error } = validate({ ...current, ...(req.body || {}) });
    if (error) return bad(res, error);
    // An admin's correction keeps the status; an author's edit is reviewed again.
    const status = isAdmin(req) ? current.status : 'PENDING';
    const story = await Stories.update(current.id, { ...value, status });
    if (status === 'PENDING' && current.status !== 'PENDING') await tellAdmins(story);
    return res.json({ success: true, story: view(req, story) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/stories/:id', signedIn, async (req, res, next) => {
  try {
    const current = await Stories.findById(req.params.id);
    if (!current) return bad(res, 'Story not found.', 404);
    if (!isAuthor(req, current) && !isAdmin(req)) return bad(res, 'Only the author can delete this story.', 403);
    await Stories.delete(current.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/stories', admin, async (req, res, next) => {
  try {
    const status = Stories.STATUSES.includes(String(req.query.status || '').toUpperCase()) ? String(req.query.status).toUpperCase() : 'PENDING';
    const { items, total } = await Stories.list({ status, limit: 100 });
    return res.json({ success: true, stories: items.map((s) => view(req, s)), total, pending: await Stories.countPending() });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/stories/:id/decide', admin, async (req, res, next) => {
  try {
    const current = await Stories.findById(req.params.id);
    if (!current) return bad(res, 'Story not found.', 404);
    const decision = String((req.body && req.body.decision) || '');
    if (!['approve', 'reject'].includes(decision)) return bad(res, 'Approve or reject the story.');
    const note = String((req.body && req.body.note) || '').trim().slice(0, 500) || null;
    if (decision === 'reject' && !note) return bad(res, 'Tell the author why, so they can change it.');
    const story = await Stories.review(current.id, { status: decision === 'approve' ? 'APPROVED' : 'REJECTED', note, by: req.user.id });
    if (current.userId && String(current.userId) !== String(req.user.id)) {
      await Notifications.create(current.userId, decision === 'approve' ? 'story_approved' : 'story_rejected',
        { storyId: story.id, title: story.title }, decision === 'approve' ? `/stories/${encodeURIComponent(story.id)}` : '/stories?mine=1').catch(() => null);
    }
    return res.json({ success: true, story: view(req, story) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
