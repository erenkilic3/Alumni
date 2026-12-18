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
 *   GET  /api/me/mentor-suggestions      mentors who fit my department, industry, skills and city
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

/* ------------------------------------------------------- mentor suggestions */

// Case and Turkish letters folded, so "Industry", "ındustry" and "İstanbul"/"istanbul" compare equal.
const norm = (v) => String(v || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const cityOf = (v) => norm(String(v || '').split(/[,/]/)[0]);
const VAGUE_CITY = ['remote', 'uzaktan', ''];

/**
 * Score one mentor for me. Returns { score, reasons } — reasons are data, the page words them.
 * Department and industry count most, then shared skills, then the same city.
 */
function scoreMentor(me, m) {
  const reasons = {};
  let score = 0;
  if (me.department && norm(m.department) === norm(me.department)) { score += 3; reasons.sameDepartment = m.department; }
  if (me.industry && norm(m.industry) === norm(me.industry)) { score += 3; reasons.sameIndustry = m.industry; }
  const mine = new Set((me.skills || []).map(norm).filter(Boolean));
  const shared = (m.skills || []).filter((x) => mine.has(norm(x)));
  if (shared.length) { score += Math.min(shared.length, 3) * 2; reasons.skills = shared.slice(0, 3); }
  const city = cityOf(m.location);
  if (!VAGUE_CITY.includes(city) && city === cityOf(me.location)) { score += 2; reasons.sameCity = String(m.location).split(/[,/]/)[0].trim(); }
  if (me.goals && me.goals.length) {
    const text = norm([m.role, m.company, m.industry, ...(m.skills || [])].join(' '));
    const hits = me.goals.filter((g) => g.length >= 3 && text.includes(g));
    if (hits.length) { score += 2; reasons.interests = hits.slice(0, 3); }
  }
  // A mentor a few years ahead is usually the most relatable.
  if (me.graduationYear && m.graduationYear) {
    const gap = me.graduationYear - m.graduationYear;
    if (gap >= 2 && gap <= 12) { score += 1; reasons.yearsAhead = gap; }
  } else if (!me.graduationYear && m.graduationYear) {
    score += 0.5;
  }
  return { score, reasons };
}

router.get('/api/me/mentor-suggestions', signedIn, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.user.id);
    const mine = await AlumniModel.findByUserId(req.user.id).catch(() => null);
    // Optional: what the member wants to learn, typed on the mentorship page (comma separated).
    const goals = String(req.query.interests || '').split(',').map(norm).filter(Boolean).slice(0, 5);
    const me = {
      department: (mine && mine.department) || (user && user.department) || '',
      industry: mine ? mine.industry : '',
      skills: mine ? mine.skills : [],
      location: mine ? mine.location : '',
      graduationYear: mine ? mine.graduationYear : null,
      goals
    };
    const mentors = (await AlumniModel.findAll({ mentorOnly: true })).filter((m) => m.isMentor && m.userId && String(m.userId) !== String(req.user.id));
    const { asMentee } = await Mentorships.forUser(req.user.id);
    const asked = new Set(asMentee.filter((m) => ['PENDING', 'ACCEPTED'].includes(m.status)).map((m) => m.mentorUserId));
    const { Suspensions } = require('../models/moderation.model');
    const suspended = await Suspensions.all().catch(() => ({}));

    const scored = [];
    for (const m of mentors) {
      if (asked.has(String(m.userId)) || suspended[String(m.userId)]) continue;
      if (await Blocks.between(req.user.id, m.userId).catch(() => false)) continue;
      const { score, reasons } = scoreMentor(me, m);
      if (score >= 2) scored.push({ m, score, reasons });
    }
    scored.sort((a, b) => b.score - a.score || String(b.m.createdAt || '').localeCompare(String(a.m.createdAt || '')));
    const limit = Math.min(Math.max(Number(req.query.limit) || 6, 1), 12);
    return res.json({
      success: true,
      // Students have no directory profile; their department (from sign-up) is enough to match on.
      hasProfile: Boolean(mine || me.department),
      suggestions: scored.slice(0, limit).map(({ m, score, reasons }) => ({
        alumniId: m.id, name: m.name, role: m.role, company: m.company, location: m.location,
        graduationYear: m.graduationYear, department: m.department, avatar: m.avatar || null,
        score, reasons
      }))
    });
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
module.exports.scoreMentor = scoreMentor;
