const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const Mentorships = require('../models/mentorship.model');
const AlumniModel = require('../models/alumni.model');
const UserModel = require('../models/user.model');
const ContactModel = require('../models/contact.model');
const notify = require('../services/notify.service');
const { Blocks } = require('../models/moderation.model');

/**
 * Mentorship requests.
 *
 *   POST /api/alumni/:id/mentorship      ask this mentor   { topic, message }
 *   GET  /api/me/mentorships             { asMentor, asMentee, pending }
 *   POST /api/mentorships/:id/accept     mentor accepts    { note? }  opens a conversation in Messages
 *   POST /api/mentorships/:id/decline    mentor declines   { note? }
 *   POST /api/mentorships/:id/withdraw   mentee withdraws a pending request
 *   POST /api/mentorships/:id/end        either side ends an active mentorship
 */

const TOPICS = ['CAREER', 'CV_INTERVIEWS', 'TECHNICAL', 'FIELD', 'OTHER'];
const MIN_MESSAGE = 20;
const MAX_MESSAGE = 1000;
const MAX_NOTE = 1000;
const MAX_REQUESTS_PER_DAY = 5;

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });

/** Names and profile links for both sides; never emails. */
async function describe(m) {
  const [mentor, mentee] = await Promise.all([UserModel.findById(m.mentorUserId).catch(() => null), UserModel.findById(m.menteeUserId).catch(() => null)]);
  const [mentorProfile, menteeProfile] = await Promise.all([
    m.alumniId ? AlumniModel.findById(m.alumniId).catch(() => null) : null,
    mentee ? AlumniModel.findByUserId(mentee.id).catch(() => null) : null
  ]);
  return {
    ...m,
    mentor: {
      name: mentor ? mentor.name : 'Former member',
      alumniId: mentorProfile ? String(mentorProfile.id) : null,
      jobTitle: mentorProfile ? mentorProfile.role || mentorProfile.jobTitle || '' : '',
      company: mentorProfile ? mentorProfile.company || '' : ''
    },
    mentee: {
      name: mentee ? mentee.name : 'Former member',
      role: mentee ? mentee.role : null,
      department: mentee ? mentee.department || '' : '',
      alumniId: menteeProfile ? String(menteeProfile.id) : null
    }
  };
}

const noteOf = (body) => String((body && body.note) || '').trim().slice(0, MAX_NOTE);

router.post('/api/alumni/:id/mentorship', signedIn, async (req, res, next) => {
  try {
    const body = req.body || {};
    const topic = String(body.topic || 'OTHER').toUpperCase();
    const message = String(body.message || '').trim();
    if (!TOPICS.includes(topic)) return bad(res, 'Choose what you would like help with.');
    if (message.length < MIN_MESSAGE) return bad(res, `Tell the mentor a little about yourself and your goal (at least ${MIN_MESSAGE} characters).`);
    if (message.length > MAX_MESSAGE) return bad(res, `Keep the request under ${MAX_MESSAGE} characters.`);

    const profile = await AlumniModel.findById(req.params.id);
    if (!profile || !profile.userId) return bad(res, 'This alumni profile no longer exists.', 404);
    if (!profile.isMentor) return bad(res, 'This graduate is not taking mentorship requests right now.', 409);
    if (String(profile.userId) === String(req.user.id)) return bad(res, "You can't request mentorship from yourself.");
    if (await Blocks.between(req.user.id, profile.userId)) return bad(res, "You can't send a request to this member.", 403);
    if (await Mentorships.findOpen(profile.userId, req.user.id)) return bad(res, 'You already have a request or mentorship with this mentor.', 409);
    if (await Mentorships.recentRequestsBy(req.user.id, 24) >= MAX_REQUESTS_PER_DAY) {
      return bad(res, `You can send up to ${MAX_REQUESTS_PER_DAY} mentorship requests a day. Please wait for replies.`, 429);
    }

    const created = await Mentorships.create({ mentorUserId: profile.userId, menteeUserId: req.user.id, alumniId: profile.id, topic, message });
    if (!created) return bad(res, 'You already have a request or mentorship with this mentor.', 409);
    await notify.mentorshipRequested(created, req.user);
    return res.status(201).json({ success: true, mentorship: await describe(created) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/mentorships', signedIn, async (req, res, next) => {
  try {
    const { asMentor, asMentee } = await Mentorships.forUser(req.user.id);
    return res.json({
      success: true,
      asMentor: await Promise.all(asMentor.map(describe)),
      asMentee: await Promise.all(asMentee.map(describe)),
      pending: asMentor.filter((m) => m.status === 'PENDING').length
    });
  } catch (err) {
    return next(err);
  }
});

/** Load a mentorship and check the caller's side. */
async function load(req, res, side) {
  const m = await Mentorships.findById(req.params.id);
  const me = String(req.user.id);
  const isMentor = m && m.mentorUserId === me;
  const isMentee = m && m.menteeUserId === me;
  if (!m || (!isMentor && !isMentee)) { bad(res, 'Mentorship request not found.', 404); return null; }
  if (side === 'mentor' && !isMentor) { bad(res, 'Only the mentor can do this.', 403); return null; }
  if (side === 'mentee' && !isMentee) { bad(res, 'Only the person who asked can do this.', 403); return null; }
  return m;
}

const conflict = (res) => bad(res, 'This request has already been answered. Refresh to see its current state.', 409);

router.post('/api/mentorships/:id/accept', signedIn, async (req, res, next) => {
  try {
    const m = await load(req, res, 'mentor');
    if (!m) return undefined;
    if (m.status !== 'PENDING') return conflict(res);
    const note = noteOf(req.body);

    // Continue (or start) the conversation in Messages so they can talk right away.
    let conversationId = null;
    const mentee = await UserModel.findById(m.menteeUserId);
    if (m.alumniId && mentee) {
      let convo = await ContactModel.findThreadBetween(mentee.id, m.alumniId);
      if (!convo) {
        convo = await ContactModel.create({ alumniId: m.alumniId, fromUserId: mentee.id, fromName: mentee.name, fromEmail: mentee.email, message: m.message });
        await ContactModel.markReadFor(convo.id, { asOwner: true }).catch(() => null);
      }
      if (note) await ContactModel.addReply(convo.id, req.user.id, note, { fromOwner: true });
      conversationId = convo.id;
    }

    const updated = await Mentorships.transition(m.id, 'PENDING', 'ACCEPTED', { note, conversationId });
    if (!updated) return conflict(res);
    await notify.mentorshipAnswered(updated, req.user, 'accepted');
    return res.json({ success: true, mentorship: await describe(updated) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/mentorships/:id/decline', signedIn, async (req, res, next) => {
  try {
    const m = await load(req, res, 'mentor');
    if (!m) return undefined;
    const updated = await Mentorships.transition(m.id, 'PENDING', 'DECLINED', { note: noteOf(req.body) });
    if (!updated) return conflict(res);
    await notify.mentorshipAnswered(updated, req.user, 'declined');
    return res.json({ success: true, mentorship: await describe(updated) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/mentorships/:id/withdraw', signedIn, async (req, res, next) => {
  try {
    const m = await load(req, res, 'mentee');
    if (!m) return undefined;
    const updated = await Mentorships.transition(m.id, 'PENDING', 'WITHDRAWN');
    if (!updated) return conflict(res);
    return res.json({ success: true, mentorship: await describe(updated) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/mentorships/:id/end', signedIn, async (req, res, next) => {
  try {
    const m = await load(req, res);
    if (!m) return undefined;
    const updated = await Mentorships.transition(m.id, 'ACCEPTED', 'ENDED');
    if (!updated) return bad(res, 'Only an active mentorship can be ended.', 409);
    await notify.mentorshipEnded(updated, req.user);
    return res.json({ success: true, mentorship: await describe(updated) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
