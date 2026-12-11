const express = require('express');
const router = express.Router();
const { signedIn, ownsAlumni, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const AlumniModel = require('../models/alumni.model');
const ApplicationModel = require('../models/application.model');
const JobPostingModel = require('../models/job-posting.model');
const { ProfileExtras, Cvs } = require('../models/profile.model');

/**
 * Richer profiles.
 *
 *   PUT    /api/alumni/:id/extras    { linkedinUrl, websiteUrl, experience: [...] }   owner or admin
 *   GET    /api/me/cv/info           { cv: { filename, size, updatedAt } | null }
 *   PUT    /api/me/cv                upload a PDF (raw body, Content-Type: application/pdf, X-File-Name)
 *   GET    /api/me/cv                download your CV
 *   DELETE /api/me/cv                remove your CV
 *   GET    /api/users/:id/cv         download a member's CV: the member, an admin, or someone
 *                                    whose job posting that member applied to
 *
 * Experience entries: { title, company, start: "YYYY-MM", end: "YYYY-MM" | "" (current), description }
 */

const CV_MAX_BYTES = 5 * 1024 * 1024;
const MAX_EXPERIENCE = 15;
const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const uploadLimit = rateLimit({ name: 'cv-upload', windowMs: 60 * 60 * 1000, max: 20, key: (req) => String(req.user ? req.user.id : '') });

const MONTH = /^(19[5-9]\d|20\d\d)-(0[1-9]|1[0-2])$/;

function cleanUrl(value, { linkedin = false } = {}) {
  const v = String(value || '').trim();
  if (!v) return { value: '' };
  let url;
  try { url = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v); } catch (e) { return { error: linkedin ? 'Enter your LinkedIn profile address.' : 'Enter a valid web address.' }; }
  if (!/^https?:$/.test(url.protocol) || v.length > 300) return { error: 'Enter a valid web address.' };
  if (linkedin && !/(^|\.)linkedin\.com$/i.test(url.hostname)) return { error: 'The LinkedIn link must be a linkedin.com address.' };
  return { value: url.toString() };
}

function cleanExperience(list) {
  if (list == null) return { value: [] };
  if (!Array.isArray(list)) return { error: 'Experience must be a list.' };
  if (list.length > MAX_EXPERIENCE) return { error: `Add at most ${MAX_EXPERIENCE} positions.` };
  const out = [];
  for (const raw of list) {
    const e = raw || {};
    const title = String(e.title || '').trim().slice(0, 100);
    const company = String(e.company || '').trim().slice(0, 100);
    const start = String(e.start || '').trim();
    const end = String(e.end || '').trim();
    const description = String(e.description || '').trim().slice(0, 600);
    if (!title || !company) return { error: 'Each position needs a title and a company.' };
    if (!MONTH.test(start)) return { error: `Choose when you started at ${company}.` };
    if (end && !MONTH.test(end)) return { error: `The end date at ${company} is not valid.` };
    if (end && end < start) return { error: `The end date at ${company} is before the start date.` };
    out.push({ title, company, start, end, description });
  }
  // Current roles first, then by most recent start.
  out.sort((a, b) => (a.end ? 1 : 0) - (b.end ? 1 : 0) || (b.end || '9999').localeCompare(a.end || '9999') || b.start.localeCompare(a.start));
  return { value: out };
}

router.put('/api/alumni/:id/extras', ownsAlumni, async (req, res, next) => {
  try {
    const profile = await AlumniModel.findById(req.params.id);
    if (!profile) return bad(res, 'Profile not found.', 404);
    const body = req.body || {};
    const linkedin = cleanUrl(body.linkedinUrl, { linkedin: true });
    if (linkedin.error) return bad(res, linkedin.error);
    const website = cleanUrl(body.websiteUrl);
    if (website.error) return bad(res, website.error);
    const experience = cleanExperience(body.experience);
    if (experience.error) return bad(res, experience.error);
    const extras = await ProfileExtras.set(profile.id, { linkedinUrl: linkedin.value, websiteUrl: website.value, experience: experience.value });
    return res.json({ success: true, ...extras });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ CV */

const safeName = (name) => {
  let n = String(name || '').trim();
  try { n = decodeURIComponent(n); } catch (e) { /* keep as is */ }
  n = n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!n) n = 'CV';
  return /\.pdf$/i.test(n) ? n : n + '.pdf';
};

function sendPdf(res, file) {
  const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('Cache-Control', 'private, no-store');
  res.type('application/pdf');
  return res.send(Buffer.from(file.data));
}

router.get('/api/me/cv/info', signedIn, async (req, res, next) => {
  try {
    return res.json({ success: true, cv: await Cvs.info(req.user.id) });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/me/cv', signedIn, uploadLimit, express.raw({ type: () => true, limit: CV_MAX_BYTES + 1024 }), async (req, res, next) => {
  try {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!data.length) return bad(res, 'Choose a PDF file to upload.');
    if (data.length > CV_MAX_BYTES) return bad(res, 'The file is too large (max 5 MB).', 413);
    if (data.slice(0, 5).toString('ascii') !== '%PDF-') return bad(res, 'Upload your CV as a PDF file.');
    const cv = await Cvs.set(req.user.id, safeName(req.get('X-File-Name')), data);
    return res.json({ success: true, cv });
  } catch (err) {
    if (err && err.type === 'entity.too.large') return bad(res, 'The file is too large (max 5 MB).', 413);
    return next(err);
  }
});

router.get('/api/me/cv', signedIn, async (req, res, next) => {
  try {
    const file = await Cvs.file(req.user.id);
    if (!file) return bad(res, 'You have not uploaded a CV.', 404);
    return sendPdf(res, file);
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/me/cv', signedIn, async (req, res, next) => {
  try {
    await Cvs.delete(req.user.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

/** May the signed-in member read `userId`'s CV? */
async function canReadCv(req, userId) {
  if (String(req.user.id) === String(userId) || isAdmin(req)) return true;
  // A graduate the member asked for a referral can read the CV while the request is open.
  if (await require('../models/referral.model').hasOpenFrom(userId, req.user.id).catch(() => false)) return true;
  const apps = (await ApplicationModel.findByUserId(userId).catch(() => [])) || [];
  for (const a of apps) {
    const job = await JobPostingModel.findById(a.jobId).catch(() => null);
    if (job && job.userId && String(job.userId) === String(req.user.id)) return true;
  }
  return false;
}

router.get('/api/users/:id/cv', signedIn, async (req, res, next) => {
  try {
    // Same answer whether the CV is missing or not shared with you.
    if (!(await canReadCv(req, req.params.id))) return bad(res, 'CV not found.', 404);
    const file = await Cvs.file(req.params.id);
    if (!file) return bad(res, 'CV not found.', 404);
    return sendPdf(res, file);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
