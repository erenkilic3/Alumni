const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const Volunteers = require('../models/volunteer.model');
const AlumniModel = require('../models/alumni.model');
const UserModel = require('../models/user.model');
const { scoreFor } = require('../services/profile-score.service');

/**
 * Volunteer pool and profile completeness.
 *
 *   GET    /api/volunteers?kind=&availability=   graduates who offer their time (public)
 *   GET    /api/me/volunteer                     my offer (null when I have none)
 *   PUT    /api/me/volunteer                     { kinds[], topics, availability, note }; no kinds removes it
 *   DELETE /api/me/volunteer
 *   GET    /api/me/profile-score                 how complete my profile is, and what to add
 *
 * Inviting someone from the pool uses the normal message endpoint (POST /api/alumni/:id/contact),
 * so blocks, rate limits and notifications all apply.
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });

function card(a, offer, verified) {
  return {
    alumniId: a.id,
    name: a.name,
    graduationYear: a.graduationYear,
    department: a.department,
    company: a.company,
    role: a.role,
    location: a.location,
    industry: a.industry,
    avatar: a.avatar,
    isMentor: a.isMentor,
    verified,
    kinds: offer.kinds,
    topics: offer.topics,
    availability: offer.availability,
    note: offer.note,
    updatedAt: offer.updatedAt
  };
}

router.get('/api/volunteers', async (req, res, next) => {
  try {
    const kind = String(req.query.kind || '').toUpperCase();
    const availability = String(req.query.availability || '').toUpperCase();
    const offers = await Volunteers.listAll();
    const verifiedIds = await UserModel.verifiedIds().catch(() => new Set());
    const out = [];
    for (const o of offers) {
      if (Volunteers.KINDS.includes(kind) && !o.kinds.includes(kind)) continue;
      // "Online" also matches people who do both, and so does "In person".
      if (['ONLINE', 'IN_PERSON'].includes(availability) && o.availability !== availability && o.availability !== 'BOTH') continue;
      const a = await AlumniModel.findById(o.alumniId).catch(() => null);
      if (!a) continue;
      out.push(card(a, o, Boolean(a.userId && verifiedIds.has(String(a.userId)))));
    }
    const counts = Object.fromEntries(Volunteers.KINDS.map((k) => [k, offers.filter((o) => o.kinds.includes(k)).length]));
    return res.json({ success: true, volunteers: out, counts, total: offers.length });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/volunteer', signedIn, async (req, res, next) => {
  try {
    const alumni = await AlumniModel.findByUserId(req.user.id).catch(() => null);
    const offer = alumni ? await Volunteers.get(alumni.id) : null;
    return res.json({ success: true, hasProfile: Boolean(alumni), alumniId: alumni ? alumni.id : null, offer });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/me/volunteer', signedIn, async (req, res, next) => {
  try {
    const alumni = await AlumniModel.findByUserId(req.user.id).catch(() => null);
    if (!alumni) return bad(res, 'Create your alumni profile first, so schools and students know who you are.', 409);
    const body = req.body || {};
    const kinds = Array.isArray(body.kinds) ? body.kinds : [];
    const unknown = kinds.filter((k) => !Volunteers.KINDS.includes(String(k).toUpperCase()));
    if (unknown.length) return bad(res, 'Choose from the listed ways to help.');
    const topics = String(body.topics || '').trim().replace(/\s+/g, ' ');
    if (topics.length > 300) return bad(res, 'Topics can be at most 300 characters.');
    const note = String(body.note || '').replace(/\r\n/g, '\n').trim();
    if (note.length > 600) return bad(res, 'The note can be at most 600 characters.');
    const availability = String(body.availability || 'BOTH').toUpperCase();
    if (!Volunteers.AVAILABILITY.includes(availability)) return bad(res, 'Choose online, in person or both.');
    if (kinds.length && !topics) return bad(res, 'Tell people what you can talk about or help with.');
    const offer = await Volunteers.save(alumni.id, req.user.id, { kinds, topics, availability, note });
    return res.json({ success: true, offer });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/me/volunteer', signedIn, async (req, res, next) => {
  try {
    const alumni = await AlumniModel.findByUserId(req.user.id).catch(() => null);
    if (alumni) await Volunteers.delete(alumni.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/profile-score', signedIn, async (req, res, next) => {
  try {
    return res.json({ success: true, ...(await scoreFor(req.user.id)) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
