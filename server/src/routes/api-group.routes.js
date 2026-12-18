const express = require('express');
const router = express.Router();
const { signedIn, alumniOrAdmin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const Groups = require('../models/group.model');
const Events = require('../models/event.model');
const notify = require('../services/notify.service');
// Flagged posts wait for an admin instead of being published (routes/api-held.routes.js).
const holdIfFlagged = (...args) => require('./api-held.routes').holdIfFlagged(...args);
const realtime = require('../services/realtime.service');

/**
 * Groups: communities for a graduating class, a department, a city or an interest.
 *
 *   GET    /api/groups?q=&kind=&mine=1          list (public); `joined` for the signed-in member
 *   GET    /api/groups/:id                      one group (public) with upcoming events; members preview for members
 *   POST   /api/groups                          create (alumni, admin)  { name, description, kind }
 *   PATCH  /api/groups/:id                      change (owner, admin)
 *   DELETE /api/groups/:id                      delete (owner, admin)
 *   POST   /api/groups/:id/join                 join (signed in)
 *   DELETE /api/groups/:id/join                 leave
 *   GET    /api/groups/:id/members              members (signed in)
 *   GET    /api/groups/:id/posts?before=        posts, newest first (signed in)
 *   POST   /api/groups/:id/posts                post (members)  { body }
 *   DELETE /api/groups/:id/posts/:postId        delete (author, owner, admin)
 */

const createLimit = rateLimit({ name: 'group-create', windowMs: 24 * 60 * 60 * 1000, max: 5, key: (req) => String(req.user ? req.user.id : ''), message: 'You can create up to 5 groups a day.' });
const POSTS_PER_HOUR = 30;

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const KIND_SET = new Set(Groups.KINDS);

function validate(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (!partial || has('name')) {
    const name = String(body.name || '').replace(/\s+/g, ' ').trim();
    if (name.length < 3 || name.length > 80) return { error: 'Give the group a name of 3 to 80 characters.' };
    out.name = name;
  }
  if (has('description')) {
    const d = String(body.description || '').trim();
    if (d.length > 2000) return { error: 'Keep the description under 2000 characters.' };
    out.description = d;
  }
  if (!partial || has('kind')) {
    const kind = String(body.kind || 'interest').toLowerCase();
    if (!KIND_SET.has(kind)) return { error: 'Choose what kind of group this is.' };
    out.kind = kind;
  }
  return { value: out };
}

async function decorate(req, g, myIds) {
  const role = req.user ? (myIds ? (myIds.has(g.id) ? await Groups.roleOf(g.id, req.user.id) : null) : await Groups.roleOf(g.id, req.user.id)) : null;
  return { ...g, joined: Boolean(role), myRole: role, canManage: Boolean(req.user && (isAdmin(req) || role === 'owner')) };
}

async function load(req, res) {
  const g = await Groups.findById(req.params.id);
  if (!g) { bad(res, 'Group not found.', 404); return null; }
  return g;
}

router.get('/api/groups', async (req, res, next) => {
  try {
    const mine = ['1', 'true'].includes(String(req.query.mine || ''));
    if (mine && !req.user) return bad(res, 'Sign in to see your groups.', 401);
    const list = await Groups.list({ q: req.query.q, kind: req.query.kind, userId: req.user && req.user.id, mineOnly: mine });
    const myIds = req.user ? await Groups.myGroupIds(req.user.id) : null;
    const groups = await Promise.all(list.map((g) => decorate(req, g, myIds)));
    return res.json({ success: true, count: groups.length, groups });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/groups/:id', async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    const group = await decorate(req, g);
    const events = await Events.list({ when: 'upcoming', groupId: g.id, limit: 20 });
    const out = { success: true, group, events };
    if (req.user) out.members = (await Groups.members_(g.id, { limit: 12 }));
    if (req.user) group.muted = (await require('../models/notification-prefs.model').get(req.user.id)).mutedGroups.includes(String(g.id));
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

router.post('/api/groups', alumniOrAdmin, createLimit, async (req, res, next) => {
  try {
    const { value, error } = validate(req.body || {});
    if (error) return bad(res, error);
    if (await Groups.nameTaken(value.name)) return bad(res, 'A group with this name already exists.', 409);
    if (await holdIfFlagged(req, res, 'group', value, [value.name, value.description])) return undefined;
    const g = await Groups.create({ ...value, createdBy: req.user.id });
    return res.status(201).json({ success: true, group: await decorate(req, g) });
  } catch (err) {
    return next(err);
  }
});

router.patch('/api/groups/:id', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    if (!(await decorate(req, g)).canManage) return bad(res, 'Only the group owner or an admin can change it.', 403);
    const { value, error } = validate(req.body || {}, { partial: true });
    if (error) return bad(res, error);
    if (value.name && await Groups.nameTaken(value.name, g.id)) return bad(res, 'A group with this name already exists.', 409);
    const updated = await Groups.update(g.id, value);
    return res.json({ success: true, group: await decorate(req, updated) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/groups/:id', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    if (!(await decorate(req, g)).canManage) return bad(res, 'Only the group owner or an admin can delete it.', 403);
    await Groups.delete(g.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/groups/:id/join', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    await Groups.join(g.id, req.user.id);
    return res.json({ success: true, group: await decorate(req, await Groups.findById(g.id)) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/groups/:id/join', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    await Groups.leave(g.id, req.user.id);
    return res.json({ success: true, group: await decorate(req, await Groups.findById(g.id)) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/groups/:id/members', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    return res.json({ success: true, members: await Groups.members_(g.id) });
  } catch (err) {
    return next(err);
  }
});

const postView = (req, post, group) => ({
  ...post,
  mine: Boolean(req.user && post.userId && String(post.userId) === String(req.user.id)),
  canDelete: Boolean(req.user && (isAdmin(req) || group.myRole === 'owner' || (post.userId && String(post.userId) === String(req.user.id))))
});

router.get('/api/groups/:id/posts', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    const group = await decorate(req, g);
    const { posts, more } = await Groups.posts_(g.id, { before: req.query.before, limit: req.query.limit });
    return res.json({ success: true, posts: posts.map((p) => postView(req, p, group)), more });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/groups/:id/posts', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    const group = await decorate(req, g);
    if (!group.joined) return bad(res, 'Join the group to post in it.', 403);
    const body = String((req.body && req.body.body) || '').trim();
    if (body.length < 2) return bad(res, 'Write something first.');
    if (body.length > 2000) return bad(res, 'Posts can be at most 2000 characters.');
    if (await Groups.recentPostCount(req.user.id) >= POSTS_PER_HOUR) return bad(res, 'You have posted a lot in the last hour. Please wait a little.', 429);
    if (await holdIfFlagged(req, res, 'group_post', { groupId: g.id, body }, [body])) return undefined;
    const post = await Groups.addPost(g.id, req.user.id, body);
    notify.groupPost(g, post, req.user);
    // The author's other tabs update too (other members hear through their notification).
    realtime.publish(req.user.id, { type: 'group_post', groupId: g.id, postId: post.id });
    return res.status(201).json({ success: true, post: postView(req, post, group) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/groups/:id/posts/:postId', signedIn, async (req, res, next) => {
  try {
    const g = await load(req, res);
    if (!g) return undefined;
    const post = await Groups.findPost(req.params.postId);
    if (!post || post.groupId !== g.id) return bad(res, 'Post not found.', 404);
    const group = await decorate(req, g);
    if (!postView(req, post, group).canDelete) return bad(res, 'You can only delete your own posts.', 403);
    await Groups.deletePost(post.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
