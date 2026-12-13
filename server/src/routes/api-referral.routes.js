const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const Referrals = require('../models/referral.model');
const AlumniModel = require('../models/alumni.model');
const UserModel = require('../models/user.model');
const JobPostingModel = require('../models/job-posting.model');
const { Cvs } = require('../models/profile.model');
const notify = require('../services/notify.service');
const { Blocks } = require('../models/moderation.model');

/**
 * Referral requests.
 *
 *   POST /api/alumni/:id/referral        ask this graduate   { jobTitle, company?, jobUrl?, jobId?, message }
 *   GET  /api/jobs/:id/referrers          graduates who work at the job's company (signed in)
 *   GET  /api/me/referrals                { received, sent, pending }
 *   POST /api/referrals/:id/accept        graduate agrees to refer       { note? }
 *   POST /api/referrals/:id/referred      graduate has passed it on      { note? }
 *   POST /api/referrals/:id/decline       graduate declines              { note? }
 *   POST /api/referrals/:id/withdraw      requester withdraws an open request
 */

const MIN_MESSAGE = 20;
const MAX_MESSAGE = 1500;
const MAX_NOTE = 1000;
const MAX_REQUESTS_PER_DAY = 5;

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const clip = (v, n) => String(v || '').trim().slice(0, n);
const noteOf = (body) => clip(body && body.note, MAX_NOTE);

/** Company names compared loosely: case, punctuation and legal suffixes ignored. */
const SUFFIXES = new Set(['inc', 'ltd', 'llc', 'gmbh', 'corp', 'corporation', 'co', 'company', 'plc', 'limited', 'as', 'aş', 'a', 'ş', 'şti', 'sti', 'şirketi', 'sirketi', 'ag', 'sa', 'bv']);
function companyKey(name) {
  const words = String(name || '').replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(' ');
}
const sameCompany = (a, b) => {
  const ka = companyKey(a);
  const kb = companyKey(b);
  return Boolean(ka && kb && ka === kb);
};

function safeUrl(v) {
  const s = clip(v, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch (e) {
    return null;
  }
}

/** Is this user a graduate who can refer (alumni account or admin with a profile)? */
const canRefer = (user) => Boolean(user && ['ALUMNI', 'ADMIN'].includes(String(user.role).toUpperCase()));

/** Names, profile links and CV availability for both sides; never emails. */
async function describe(r, viewerId) {
  const [referrer, requester] = await Promise.all([
    UserModel.findById(r.referrerUserId).catch(() => null),
    UserModel.findById(r.requesterUserId).catch(() => null)
  ]);
  const [referrerProfile, requesterProfile] = await Promise.all([
    r.alumniId ? AlumniModel.findById(r.alumniId).catch(() => null) : null,
    requester ? AlumniModel.findByUserId(requester.id).catch(() => null) : null
  ]);
  const isReferrer = String(viewerId) === r.referrerUserId;
  const cv = isReferrer && requester && ['PENDING', 'ACCEPTED', 'REFERRED'].includes(r.status) ? await Cvs.info(requester.id).catch(() => null) : null;
  return {
    ...r,
    referrer: {
      name: referrer ? referrer.name : 'Former member',
      alumniId: referrerProfile ? String(referrerProfile.id) : null,
      jobTitle: referrerProfile ? referrerProfile.role || '' : '',
      company: referrerProfile ? referrerProfile.company || '' : ''
    },
    requester: {
      name: requester ? requester.name : 'Former member',
      role: requester ? requester.role : null,
      department: requester ? requester.department || '' : '',
      alumniId: requesterProfile ? String(requesterProfile.id) : null,
      cvUrl: cv ? `/api/users/${encodeURIComponent(requester.id)}/cv` : null
    }
  };
}

router.post('/api/alumni/:id/referral', signedIn, async (req, res, next) => {
  try {
    const body = req.body || {};
    const message = String(body.message || '').trim();
    if (message.length < MIN_MESSAGE) return bad(res, `Tell the graduate about yourself and why you fit the role (at least ${MIN_MESSAGE} characters).`);
    if (message.length > MAX_MESSAGE) return bad(res, `Keep the request under ${MAX_MESSAGE} characters.`);

    const profile = await AlumniModel.findById(req.params.id);
    if (!profile || !profile.userId) return bad(res, 'This alumni profile no longer exists.', 404);
    if (String(profile.userId) === String(req.user.id)) return bad(res, "You can't ask yourself for a referral.");
    const referrer = await UserModel.findById(profile.userId);
    if (!canRefer(referrer)) return bad(res, 'Only graduates can be asked for referrals.', 409);
    if (!String(profile.company || '').trim()) return bad(res, "This graduate hasn't listed a company, so they can't refer you yet.", 409);
    if (await Blocks.between(req.user.id, profile.userId)) return bad(res, "You can't send a request to this member.", 403);

    let jobId = null;
    let jobTitle = clip(body.jobTitle, 200);
    let company = clip(body.company, 200) || profile.company;
    let jobUrl = safeUrl(body.jobUrl);
    if (jobUrl === null) return bad(res, 'The job link must start with http:// or https://.');
    if (body.jobId) {
      const job = await JobPostingModel.findById(body.jobId).catch(() => null);
      if (!job) return bad(res, 'That job is no longer listed.', 404);
      jobId = String(job.id);
      jobTitle = job.title;
      company = job.company;
      jobUrl = '';
    }
    if (jobTitle.length < 2) return bad(res, 'Which role would you like to be referred for?');
    if (!sameCompany(company, profile.company)) {
      return bad(res, `This graduate works at ${profile.company}. Ask someone at ${company} instead.`, 409);
    }
    // Without a listing, the role is at the graduate's company as their profile spells it.
    if (!jobId) company = profile.company;

    if (await Referrals.findOpen(profile.userId, req.user.id, jobTitle, company)) {
      return bad(res, 'You already asked this graduate about this role.', 409);
    }
    if (await Referrals.recentRequestsBy(req.user.id, 24) >= MAX_REQUESTS_PER_DAY) {
      return bad(res, `You can send up to ${MAX_REQUESTS_PER_DAY} referral requests a day. Please wait for replies.`, 429);
    }

    const created = await Referrals.create({
      requesterUserId: req.user.id, referrerUserId: profile.userId, alumniId: profile.id,
      jobId, company, jobTitle, jobUrl, message
    });
    if (!created) return bad(res, 'You already asked this graduate about this role.', 409);
    await notify.referralRequested(created, req.user);
    return res.status(201).json({ success: true, referral: await describe(created, req.user.id) });
  } catch (err) {
    return next(err);
  }
});

/** Graduates at the job's company who can be asked for a referral. */
router.get('/api/jobs/:id/referrers', signedIn, async (req, res, next) => {
  try {
    const job = await JobPostingModel.findById(req.params.id).catch(() => null);
    if (!job) return bad(res, 'Job not found.', 404);
    const key = companyKey(job.company);
    if (!key) return res.json({ success: true, company: job.company, referrers: [] });
    const candidates = await AlumniModel.findAll({ search: key.split(' ')[0] });
    const referrers = [];
    for (const a of candidates) {
      if (!a.userId || String(a.userId) === String(req.user.id) || !sameCompany(a.company, job.company)) continue;
      const user = await UserModel.findById(a.userId).catch(() => null);
      if (!canRefer(user)) continue;
      if (await Blocks.between(req.user.id, a.userId).catch(() => false)) continue;
      const open = await Referrals.findOpen(a.userId, req.user.id, job.title, job.company);
      referrers.push({
        alumniId: String(a.id), name: a.name, role: a.role || '', graduationYear: a.graduationYear || null,
        department: a.department || '', hasPhoto: Boolean(a.avatar), requested: open ? open.status : null
      });
      if (referrers.length >= 12) break;
    }
    return res.json({ success: true, company: job.company, referrers });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/referrals', signedIn, async (req, res, next) => {
  try {
    const { received, sent } = await Referrals.forUser(req.user.id);
    return res.json({
      success: true,
      received: await Promise.all(received.map((r) => describe(r, req.user.id))),
      sent: await Promise.all(sent.map((r) => describe(r, req.user.id))),
      pending: received.filter((r) => r.status === 'PENDING').length
    });
  } catch (err) {
    return next(err);
  }
});

/** Load a request and check the caller's side. */
async function load(req, res, side) {
  const r = await Referrals.findById(req.params.id);
  const me = String(req.user.id);
  const isReferrer = r && r.referrerUserId === me;
  const isRequester = r && r.requesterUserId === me;
  if (!r || (!isReferrer && !isRequester)) { bad(res, 'Referral request not found.', 404); return null; }
  if (side === 'referrer' && !isReferrer) { bad(res, 'Only the graduate who was asked can do this.', 403); return null; }
  if (side === 'requester' && !isRequester) { bad(res, 'Only the person who asked can do this.', 403); return null; }
  return r;
}

const conflict = (res) => bad(res, 'This request has already been answered. Refresh to see its current state.', 409);

const STEPS = {
  accept: { side: 'referrer', from: ['PENDING'], to: 'ACCEPTED', outcome: 'accepted' },
  referred: { side: 'referrer', from: ['PENDING', 'ACCEPTED'], to: 'REFERRED', outcome: 'referred' },
  decline: { side: 'referrer', from: ['PENDING', 'ACCEPTED'], to: 'DECLINED', outcome: 'declined' },
  withdraw: { side: 'requester', from: ['PENDING', 'ACCEPTED'], to: 'WITHDRAWN', outcome: null }
};

router.post('/api/referrals/:id/:step', signedIn, async (req, res, next) => {
  if (!Object.hasOwn(STEPS, req.params.step)) return next();
  try {
    const step = STEPS[req.params.step];
    const r = await load(req, res, step.side);
    if (!r) return undefined;
    if (!step.from.includes(r.status)) return conflict(res);
    const updated = await Referrals.transition(r.id, step.from, step.to, { note: step.side === 'referrer' ? noteOf(req.body) : '' });
    if (!updated) return conflict(res);
    if (step.outcome) await notify.referralAnswered(updated, req.user, step.outcome);
    return res.json({ success: true, referral: await describe(updated, req.user.id) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.companyKey = companyKey;
