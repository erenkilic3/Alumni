/**
 * Site-wide search.
 *
 *   GET /api/search?q=…&type=all|people|jobs|events|groups|stories|companies&limit=
 *
 * One query across the directory, open job posts, events, groups, approved stories and
 * companies. Matching ignores case and Turkish letters (ş/s, ı/i, ğ/g, ü/u, ö/o, ç/c), and
 * every word must appear somewhere in the item. Results are ranked: a match at the start of
 * the name/title first, then anywhere in it, then in the other fields.
 * Only what is public anyway is searched (the same items the list pages show).
 */
const express = require('express');
const router = express.Router();
const { rateLimit } = require('../middlewares/security');

const TYPES = ['people', 'jobs', 'events', 'groups', 'stories', 'companies'];
const searchLimit = rateLimit({ name: 'search', windowMs: 60 * 1000, max: 120 });

/** Lower case, Turkish letters folded to ASCII, accents dropped, spaces squeezed. */
function fold(s) {
  return String(s == null ? '' : s)
    .replace(/[İIı]/g, 'i').toLowerCase()
    .replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ').trim();
}

/** Score an item: 0 = no match. title is the main text, rest the other fields. */
function score(words, title, rest) {
  const t = fold(title);
  const all = `${t} ${fold(rest)}`;
  if (!words.every((w) => all.includes(w))) return 0;
  let s = 1;
  if (words.every((w) => t.includes(w))) s += 4;
  if (t.startsWith(words[0])) s += 4;
  if (t.split(' ').some((part) => part.startsWith(words[0]))) s += 2;
  if (t === words.join(' ')) s += 6;
  return s;
}

// The lists change rarely compared with how often people type; keep them for 20 seconds.
const cache = { at: 0, data: null, pending: null };
async function sources() {
  if (cache.data && Date.now() - cache.at < 20 * 1000) return cache.data;
  if (cache.pending) return cache.pending;
  cache.pending = (async () => {
    const AlumniModel = require('../models/alumni.model');
    const JobPostingModel = require('../models/job-posting.model');
    const EventModel = require('../models/event.model');
    const GroupModel = require('../models/group.model');
    const StoryModel = require('../models/story.model');
    const [alumni, jobs, upcoming, past, groups, stories] = await Promise.all([
      AlumniModel.findAll({}).catch(() => []),
      JobPostingModel.findAll({}).catch(() => []),
      EventModel.list({ when: 'upcoming', limit: 200 }).catch(() => []),
      EventModel.list({ when: 'past', limit: 100 }).catch(() => []),
      GroupModel.list({}).catch(() => []),
      StoryModel.list({ status: 'APPROVED', limit: 100 }).then((r) => (Array.isArray(r) ? r : r.items || [])).catch(() => [])
    ]);
    const data = { alumni, jobs: jobs.filter((j) => String(j.status || 'ACTIVE').toUpperCase() !== 'CLOSED'), events: [...upcoming, ...past], groups, stories };
    cache.data = data;
    cache.at = Date.now();
    return data;
  })().finally(() => { cache.pending = null; });
  return cache.pending;
}

function forget() { cache.data = null; cache.at = 0; }

const list = (v) => (Array.isArray(v) ? v.join(' ') : String(v || ''));

async function search(q, { type = 'all', limit = 5 } = {}) {
  const words = fold(q).split(' ').filter(Boolean).slice(0, 6);
  if (!words.length || words.join('').length < 2) return { query: q, results: {}, total: 0 };
  const want = type === 'all' ? TYPES : TYPES.filter((t) => t === type);
  const max = Math.min(Math.max(Number(limit) || 5, 1), type === 'all' ? 10 : 50);
  const src = await sources();
  const { slugOf } = require('./api-company.routes');
  const results = {};
  const rank = (items) => items.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title), 'tr'));

  if (want.includes('people')) {
    results.people = rank(src.alumni.map((a) => ({
      score: score(words, a.name, [a.company, a.role, a.department, a.location, a.industry, list(a.skills), a.graduationYear].join(' ')),
      id: String(a.id), title: a.name,
      sub: [a.role && a.company ? `${a.role} · ${a.company}` : a.role || a.company, a.graduationYear ? `'${String(a.graduationYear).slice(-2)}` : '', a.department].filter(Boolean).join(' · '),
      avatar: /^\/api\/avatars\//.test(String(a.avatar || '')) ? a.avatar : null,
      url: `/people/${encodeURIComponent(a.id)}`
    })));
  }
  if (want.includes('jobs')) {
    results.jobs = rank(src.jobs.map((j) => ({
      score: score(words, j.title, [j.company, j.location, j.type, j.description].join(' ')),
      id: String(j.id), title: j.title, sub: [j.company, j.location, j.type].filter(Boolean).join(' · '),
      url: `/jobs/${encodeURIComponent(j.id)}`
    })));
  }
  if (want.includes('events')) {
    results.events = rank(src.events.map((e) => ({
      score: score(words, e.title, [e.location, e.organizerName, e.description, e.groupName].join(' ')),
      id: String(e.id), title: e.title, sub: [e.location, e.groupName].filter(Boolean).join(' · '), startsAt: e.startsAt,
      url: `/events/${encodeURIComponent(e.id)}`
    })));
  }
  if (want.includes('groups')) {
    results.groups = rank(src.groups.map((g) => ({
      score: score(words, g.name, [g.description, g.kind].join(' ')),
      id: String(g.id), title: g.name, sub: g.description ? String(g.description).slice(0, 90) : '', members: g.memberCount,
      url: `/groups/${encodeURIComponent(g.id)}`
    })));
  }
  if (want.includes('stories')) {
    results.stories = rank(src.stories.map((s) => ({
      score: score(words, s.title, [s.authorName, s.category, String(s.body || '').slice(0, 600)].join(' ')),
      id: String(s.id), title: s.title, sub: s.authorName || '',
      url: `/stories/${encodeURIComponent(s.id)}`
    })));
  }
  if (want.includes('companies')) {
    const byCompany = new Map();
    for (const a of src.alumni) {
      const name = String(a.company || '').trim();
      if (!name) continue;
      const slug = slugOf(name);
      if (!slug) continue;
      const c = byCompany.get(slug) || { name, slug, count: 0 };
      c.count += 1;
      byCompany.set(slug, c);
    }
    results.companies = rank([...byCompany.values()].map((c) => ({
      score: score(words, c.name, ''), id: c.slug, title: c.name, count: c.count, url: `/companies/${encodeURIComponent(c.slug)}`
    })));
  }

  let total = 0;
  for (const k of Object.keys(results)) {
    total += results[k].length;
    results[k] = { count: results[k].length, items: results[k].slice(0, max).map(({ score: _s, ...rest }) => rest) };
  }
  return { query: q, results, total };
}

router.get('/api/search', searchLimit, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').slice(0, 100);
    const type = TYPES.includes(String(req.query.type)) ? String(req.query.type) : 'all';
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...(await search(q, { type, limit: req.query.limit })) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.fold = fold;
module.exports.search = search;
module.exports.forget = forget;
