const express = require('express');
const router = express.Router();
const db = require('../db');
const { signedIn, isAdmin } = require('../middlewares/guards');
const AlumniModel = require('../models/alumni.model');
const JobPostingModel = require('../models/job-posting.model');
const UserModel = require('../models/user.model');

/**
 * Company pages, built from where graduates work and the jobs posted.
 *
 *   GET /api/companies?q=            companies with graduates or open jobs, most graduates first
 *   GET /api/companies/:slug         one company: graduates, open jobs, departments, cities, about text
 *   PUT /api/companies/:slug         { description, website }  graduates working there and admins
 *
 * "Garanti BBVA A.Ş." and "garanti bbva" are the same company: names are folded
 * (case, Turkish letters, legal suffixes) into a slug.
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const TR = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
const SUFFIX = /\b(a\.?\s?s\.?|anonim sirketi|ltd\.?(\s?sti\.?)?|limited sirketi|sti\.?|inc\.?|llc|l\.?l\.?c\.?|gmbh|corp\.?|corporation|co\.?|plc|s\.?a\.?|b\.?v\.?|ag)$/;

function slugOf(name) {
  let s = String(name || '').toLocaleLowerCase('tr').replace(/[çğıiöşüâîû]/g, (c) => TR[c] || c)
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i++) s = s.replace(SUFFIX, '').trim();
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
}

// ---- About text, kept per slug ----
const memory = new Map();
async function getProfile(slug) {
  if (db.isDbConnected) {
    const r = await db.query('SELECT name, description, website, updated_at FROM company_profiles WHERE slug = $1', [slug]);
    const row = r.rows[0];
    return row ? { description: row.description, website: row.website, updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at } : null;
  }
  return memory.get(slug) || null;
}
async function setProfile(slug, name, { description, website }, by) {
  if (db.isDbConnected) {
    await db.query(
      `INSERT INTO company_profiles (slug, name, description, website, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, website = EXCLUDED.website,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [slug, name, description, website, by]
    );
    return getProfile(slug);
  }
  memory.set(slug, { description, website, updatedAt: new Date().toISOString() });
  return memory.get(slug);
}

/** Everything grouped by company slug. */
async function collect() {
  const [alumni, jobs] = await Promise.all([
    AlumniModel.findAll({}).catch(() => []),
    JobPostingModel.findAll({ status: 'ACTIVE' }).catch(() => [])
  ]);
  const map = new Map();
  const entry = (name) => {
    const slug = slugOf(name);
    if (!slug) return null;
    if (!map.has(slug)) map.set(slug, { slug, names: new Map(), alumni: [], jobs: [] });
    const e = map.get(slug);
    const n = String(name).trim();
    e.names.set(n, (e.names.get(n) || 0) + 1);
    return e;
  };
  for (const a of alumni) { const e = a.company && entry(a.company); if (e) e.alumni.push(a); }
  for (const j of jobs) {
    if (j.deadline && new Date(j.deadline + 'T23:59:59') < new Date()) continue;
    const e = j.company && entry(j.company);
    if (e) e.jobs.push(j);
  }
  for (const e of map.values()) e.name = [...e.names.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
  return map;
}

const top = (list, n = 5) => {
  const counts = new Map();
  list.filter(Boolean).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'tr')).slice(0, n).map(([name, count]) => ({ name, count }));
};

router.get('/api/companies', async (req, res, next) => {
  try {
    const q = slugOf(req.query.q || '');
    const all = [...(await collect()).values()]
      .filter((e) => !q || e.slug.includes(q))
      .map((e) => ({
        slug: e.slug,
        name: e.name,
        alumniCount: e.alumni.length,
        jobCount: e.jobs.length,
        industry: (top(e.alumni.map((a) => a.industry), 1)[0] || {}).name || null,
        cities: top(e.alumni.map((a) => a.location), 3).map((c) => c.name)
      }))
      .sort((a, b) => b.alumniCount - a.alumniCount || b.jobCount - a.jobCount || a.name.localeCompare(b.name, 'tr'));
    return res.json({ success: true, companies: all.slice(0, 500), total: all.length });
  } catch (err) {
    return next(err);
  }
});

async function canEdit(req, e) {
  if (!req.user) return false;
  if (isAdmin(req)) return true;
  const mine = await AlumniModel.findByUserId(req.user.id).catch(() => null);
  return Boolean(mine && slugOf(mine.company) === e.slug);
}

router.get('/api/companies/:slug', async (req, res, next) => {
  try {
    const slug = slugOf(req.params.slug);
    const e = (await collect()).get(slug);
    if (!e) return bad(res, 'Company not found.', 404);
    const verifiedIds = await UserModel.verifiedIds().catch(() => new Set());
    const about = await getProfile(slug);
    return res.json({
      success: true,
      company: {
        slug,
        name: e.name,
        description: about ? about.description : '',
        website: about ? about.website : '',
        alumniCount: e.alumni.length,
        departments: top(e.alumni.map((a) => a.department), 6),
        cities: top(e.alumni.map((a) => a.location), 6),
        industries: top(e.alumni.map((a) => a.industry), 3),
        alumni: e.alumni
          .sort((a, b) => b.graduationYear - a.graduationYear || a.name.localeCompare(b.name, 'tr'))
          .map((a) => ({ id: a.id, name: a.name, role: a.role, graduationYear: a.graduationYear, department: a.department, location: a.location, avatar: a.avatar, isMentor: a.isMentor, verified: Boolean(a.userId && verifiedIds.has(String(a.userId))) })),
        jobs: e.jobs.map((j) => ({ id: j.id, title: j.title, location: j.location, type: j.type, deadline: j.deadline, createdAt: j.createdAt })),
        canEdit: await canEdit(req, e)
      }
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/companies/:slug', signedIn, async (req, res, next) => {
  try {
    const slug = slugOf(req.params.slug);
    const e = (await collect()).get(slug);
    if (!e) return bad(res, 'Company not found.', 404);
    if (!(await canEdit(req, e))) return bad(res, 'Only graduates who work here and admins can edit this page.', 403);
    const description = String((req.body && req.body.description) || '').replace(/\r\n/g, '\n').trim();
    if (description.length > 1500) return bad(res, 'The description can be at most 1500 characters.');
    let website = String((req.body && req.body.website) || '').trim();
    if (website && !/^https?:\/\//i.test(website)) website = 'https://' + website;
    if (website) {
      try {
        const u = new URL(website);
        if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error('bad');
        website = u.toString();
      } catch (err) {
        return bad(res, 'The website address is not valid.');
      }
    }
    if (website.length > 300) return bad(res, 'The website address is too long.');
    const about = await setProfile(slug, e.name, { description, website }, req.user.id);
    return res.json({ success: true, description: about.description, website: about.website });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.slugOf = slugOf;
