const express = require('express');
const router = express.Router();
const db = require('../db');
const { signedIn, admin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const UserModel = require('../models/user.model');
const Prefs = require('../models/notification-prefs.model');
const { Suspensions } = require('../models/moderation.model');
const Stories = require('../models/story.model');
const Events = require('../models/event.model');
const JobPostingModel = require('../models/job-posting.model');
const AnnouncementModel = require('../models/announcement.model');
const MailtrapService = require('../services/mailtrap.service');
const { signLink, verifyLink } = require('../middlewares/auth.middleware');
const { siteUrl } = require('../utils/site-url');

/**
 * Newsletter builder. An admin writes an issue from text blocks and live sections
 * (latest stories, upcoming events, new jobs, announcements), previews it, sends a
 * test to themself, then sends it to every member with a confirmed email who has not
 * turned newsletters off. Sent issues are frozen (what the sections said that day)
 * and archived on /newsletters.
 *
 *   GET    /api/newsletters                   sent issues (public archive)
 *   GET    /api/newsletters/:id               one sent issue (admins can read drafts)
 *   POST   /api/newsletter/unsubscribe        { token }  from the email link, no sign-in
 *   GET    /api/admin/newsletters             all issues
 *   POST   /api/admin/newsletters             { subject, intro, lang, blocks[] }
 *   PATCH  /api/admin/newsletters/:id         drafts only
 *   DELETE /api/admin/newsletters/:id         drafts only
 *   GET    /api/admin/newsletters/:id/preview the email as it would go out now
 *   POST   /api/admin/newsletters/:id/test    send it to me
 *   POST   /api/admin/newsletters/:id/send    send it to everyone (once)
 *
 * Blocks: { type: 'text', title, body } | { type: 'stories'|'events'|'jobs'|'news', count }.
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const unsubLimit = rateLimit({ name: 'newsletter-unsub', windowMs: 15 * 60 * 1000, max: 30 });
const testLimit = rateLimit({ name: 'newsletter-test', windowMs: 60 * 60 * 1000, max: 20, key: (req) => String(req.user ? req.user.id : '') });
const UNSUB = 'newsletter-unsubscribe';
const LIVE = ['stories', 'events', 'jobs', 'news'];
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (v, fb) => { if (v == null) return fb; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return fb; } };

const T = {
  en: {
    stories: 'Alumni stories', events: 'Coming up', jobs: 'New jobs and internships', news: 'From the school',
    read: 'Read on the website', footer: 'You get this newsletter because you are a member of AlumniSphere.',
    unsubscribe: 'Stop newsletters', settings: 'Notification settings', web: 'View in your browser'
  },
  tr: {
    stories: 'Mezun hikâyeleri', events: 'Yaklaşan etkinlikler', jobs: 'Yeni iş ve staj ilanları', news: 'Okuldan haberler',
    read: 'Sitede oku', footer: 'Bu bülteni AlumniSphere üyesi olduğun için alıyorsun.',
    unsubscribe: 'Bültenleri durdur', settings: 'Bildirim ayarları', web: 'Tarayıcıda görüntüle'
  }
};

function mapRow(r) {
  if (!r) return null;
  return {
    id: String(r.id),
    subject: r.subject,
    intro: r.intro || '',
    lang: r.lang === 'en' ? 'en' : 'tr',
    blocks: json(r.blocks, []),
    snapshot: json(r.snapshot, null),
    status: r.status || 'DRAFT',
    recipients: Number(r.recipients || 0),
    createdAt: iso(r.created_at ?? r.createdAt),
    updatedAt: iso(r.updated_at ?? r.updatedAt),
    sentAt: iso(r.sent_at ?? r.sentAt)
  };
}

// ---------------------------------------------------------------- storage
const mem = { items: [], seq: 0 };
const Issues = {
  async list() {
    if (db.isDbConnected) return (await db.query('SELECT * FROM newsletters ORDER BY COALESCE(sent_at, created_at) DESC, id DESC LIMIT 200')).rows.map(mapRow);
    return mem.items.map(mapRow).sort((a, b) => new Date(b.sentAt || b.createdAt) - new Date(a.sentAt || a.createdAt) || Number(b.id) - Number(a.id));
  },
  async find(id) {
    if (!/^\d+$/.test(String(id || ''))) return null;
    if (db.isDbConnected) return mapRow((await db.query('SELECT * FROM newsletters WHERE id = $1', [String(id)])).rows[0]);
    return mapRow(mem.items.find((x) => x.id === String(id)));
  },
  async create(v, by) {
    if (db.isDbConnected) {
      const r = await db.query('INSERT INTO newsletters (subject, intro, lang, blocks, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [v.subject, v.intro, v.lang, JSON.stringify(v.blocks), by]);
      return mapRow(r.rows[0]);
    }
    const now = new Date().toISOString();
    const it = { ...v, id: String(++mem.seq), status: 'DRAFT', recipients: 0, createdAt: now, updatedAt: now, sentAt: null, snapshot: null };
    mem.items.push(it);
    return mapRow(it);
  },
  async update(id, v) {
    if (db.isDbConnected) {
      await db.query('UPDATE newsletters SET subject=$2, intro=$3, lang=$4, blocks=$5, updated_at=NOW() WHERE id=$1 AND status = \'DRAFT\'',
        [String(id), v.subject, v.intro, v.lang, JSON.stringify(v.blocks)]);
      return this.find(id);
    }
    const it = mem.items.find((x) => x.id === String(id));
    if (it && it.status === 'DRAFT') Object.assign(it, v, { updatedAt: new Date().toISOString() });
    return this.find(id);
  },
  /** Draft → SENDING, once. @returns {Promise<boolean>} false when someone else already started it */
  async claim(id, snapshot) {
    if (db.isDbConnected) {
      const r = await db.query(`UPDATE newsletters SET status = 'SENDING', snapshot = $2, sent_at = NOW() WHERE id = $1 AND status = 'DRAFT'`, [String(id), JSON.stringify(snapshot)]);
      return r.rowCount === 1;
    }
    const it = mem.items.find((x) => x.id === String(id));
    if (!it || it.status !== 'DRAFT') return false;
    Object.assign(it, { status: 'SENDING', snapshot, sentAt: new Date().toISOString() });
    return true;
  },
  async finish(id, recipients) {
    if (db.isDbConnected) { await db.query(`UPDATE newsletters SET status = 'SENT', recipients = $2 WHERE id = $1`, [String(id), recipients]); return; }
    const it = mem.items.find((x) => x.id === String(id));
    if (it) Object.assign(it, { status: 'SENT', recipients });
  },
  async delete(id) {
    if (db.isDbConnected) { await db.query(`DELETE FROM newsletters WHERE id = $1 AND status = 'DRAFT'`, [String(id)]); return; }
    mem.items = mem.items.filter((x) => !(x.id === String(id) && x.status === 'DRAFT'));
  }
};

// ---------------------------------------------------------------- content
function validate(body) {
  const subject = String(body.subject || '').trim().replace(/\s+/g, ' ');
  if (subject.length < 3 || subject.length > 200) return { error: 'The subject needs 3 to 200 characters.' };
  const intro = String(body.intro || '').replace(/\r\n/g, '\n').trim();
  if (intro.length > 4000) return { error: 'The opening text can be at most 4000 characters.' };
  const lang = body.lang === 'en' ? 'en' : 'tr';
  const raw = Array.isArray(body.blocks) ? body.blocks : [];
  if (raw.length > 12) return { error: 'An issue can have at most 12 sections.' };
  const blocks = [];
  for (const [i, b] of raw.entries()) {
    const type = String((b && b.type) || '');
    if (type === 'text') {
      const title = String(b.title || '').trim().slice(0, 160);
      const text = String(b.body || '').replace(/\r\n/g, '\n').trim();
      if (!title && !text) continue;
      if (text.length > 4000) return { error: `Section ${i + 1}: the text can be at most 4000 characters.` };
      blocks.push({ type, title, body: text });
    } else if (LIVE.includes(type)) {
      const count = Math.min(Math.max(parseInt(b.count, 10) || 3, 1), 6);
      blocks.push({ type, count, title: String(b.title || '').trim().slice(0, 160) });
    } else {
      return { error: `Section ${i + 1}: unknown kind of section.` };
    }
  }
  if (!intro && !blocks.length) return { error: 'Write something or add a section.' };
  return { value: { subject, intro, lang, blocks } };
}

/** Fill the live sections with what is on the site now. */
const JOB_TYPES_TR = { 'full-time': 'Tam zamanlı', 'part-time': 'Yarı zamanlı', internship: 'Staj', contract: 'Sözleşmeli', remote: 'Uzaktan', freelance: 'Serbest' };
const jobType = (type, lang) => (lang === 'en' ? type : JOB_TYPES_TR[String(type || '').toLowerCase()] || type);

async function resolve(issue) {
  const t = T[issue.lang] || T.tr;
  const locale = issue.lang === 'en' ? 'en-GB' : 'tr-TR';
  const when = (v) => new Date(v).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
  const sections = [];
  for (const b of issue.blocks) {
    if (b.type === 'text') { sections.push({ type: 'text', title: b.title, body: b.body, items: [] }); continue; }
    let items = [];
    if (b.type === 'stories') {
      const { items: list } = await Stories.list({ status: 'APPROVED', limit: b.count }).catch(() => ({ items: [] }));
      items = list.map((s) => ({ text: s.title, sub: [s.authorName, s.graduationYear ? (issue.lang === 'en' ? `Class of ${s.graduationYear}` : `${s.graduationYear} mezunu`) : ''].filter(Boolean).join(' · '), path: `/stories/${encodeURIComponent(s.id)}` }));
    } else if (b.type === 'events') {
      const list = await Events.list({ when: 'upcoming', limit: 30 }).catch(() => []);
      items = list.filter((e) => !e.groupId && !e.cancelledAt && e.status !== 'CANCELLED').slice(0, b.count)
        .map((e) => ({ text: e.title, sub: [when(e.startsAt), e.location].filter(Boolean).join(' · '), path: `/events/${encodeURIComponent(e.id)}` }));
    } else if (b.type === 'jobs') {
      const list = await JobPostingModel.findAll({ status: 'ACTIVE' }).catch(() => []);
      items = list.sort((a, c) => new Date(c.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, b.count)
        .map((j) => ({ text: j.title, sub: [j.company, j.location, jobType(j.type, issue.lang)].filter(Boolean).join(' · '), path: `/jobs/${encodeURIComponent(j.id)}` }));
    } else if (b.type === 'news') {
      const list = await AnnouncementModel.findAll({ status: 'ACTIVE' }).catch(() => []);
      items = list.sort((a, c) => new Date(c.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, b.count)
        .map((n) => ({ text: n.title, sub: String(n.content || '').slice(0, 140) + (String(n.content || '').length > 140 ? '…' : ''), path: `/news/${encodeURIComponent(n.id)}` }));
    }
    // An empty live section is left out rather than sent as a heading with nothing under it.
    if (items.length) sections.push({ type: b.type, title: b.title || t[b.type], items });
  }
  return { intro: issue.intro, sections };
}

function render(issue, snapshot, { base, unsubUrl, webUrl }) {
  const t = T[issue.lang] || T.tr;
  const para = (s) => String(s || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const text = [
    issue.subject, '', ...para(snapshot.intro).flatMap((p) => [p, '']),
    ...snapshot.sections.flatMap((s) => [
      (s.title || '').toLocaleUpperCase(issue.lang === 'en' ? 'en' : 'tr'),
      ...(s.type === 'text' ? para(s.body) : s.items.map((i) => `- ${i.text}${i.sub ? ` (${i.sub})` : ''}\n  ${base}${i.path}`)), ''
    ]),
    webUrl ? `${t.web}: ${webUrl}` : '', '', t.footer, unsubUrl ? `${t.unsubscribe}: ${unsubUrl}` : '', `${t.settings}: ${base}/profile`
  ].join('\n');
  const html = `
    <div lang="${issue.lang}" style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto; padding: 30px; background: #fffefa; border: 1px solid #e4e0d6; border-radius: 10px; color: #1d2b24;">
      <p style="margin: 0 0 6px; font-size: 12px; letter-spacing: .1em; color: #8b2635; font-weight: 700;">ALUMNISPHERE</p>
      <h1 style="margin: 0 0 16px; font-family: Georgia, serif; font-size: 26px; line-height: 1.25; font-weight: 600;">${esc(issue.subject)}</h1>
      ${para(snapshot.intro).map((p) => `<p style="margin: 0 0 14px; font-size: 16px; line-height: 1.65; white-space: pre-line;">${esc(p)}</p>`).join('')}
      ${snapshot.sections.map((s) => `
        <h2 style="margin: 28px 0 10px; padding-top: 18px; border-top: 1px solid #e4e0d6; font-size: 13px; letter-spacing: .06em; text-transform: uppercase; color: #8b2635;">${esc(s.title || '')}</h2>
        ${s.type === 'text'
          ? para(s.body).map((p) => `<p style="margin: 0 0 12px; font-size: 15px; line-height: 1.65; white-space: pre-line;">${esc(p)}</p>`).join('')
          : `<ul style="margin: 0; padding: 0; list-style: none;">${s.items.map((i) => `<li style="padding: 9px 0; border-bottom: 1px solid #f0ede5;"><a href="${esc(base + i.path)}" style="color: #1d2b24; font-size: 15px; font-weight: 600; text-decoration: none;">${esc(i.text)}</a>${i.sub ? `<div style="margin-top: 2px; font-size: 13px; color: #6b756e;">${esc(i.sub)}</div>` : ''}</li>`).join('')}</ul>`}`).join('')}
      ${webUrl ? `<p style="margin: 26px 0 0;"><a href="${esc(webUrl)}" style="display: inline-block; padding: 10px 18px; background: #1d2b24; color: #fffefa; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px;">${esc(t.read)}</a></p>` : ''}
      <p style="margin: 26px 0 0; font-size: 12px; color: #8a918b; line-height: 1.6;">${esc(t.footer)}<br>
        ${unsubUrl ? `<a href="${esc(unsubUrl)}" style="color: #6b756e;">${esc(t.unsubscribe)}</a> · ` : ''}<a href="${esc(base)}/profile" style="color: #6b756e;">${esc(t.settings)}</a></p>
    </div>`;
  return { subject: issue.subject, text, html };
}

const unsubToken = (userId) => signLink(UNSUB, { uid: String(userId) }, 180 * 864e5);

async function mailTo(user, issue, snapshot, base) {
  const unsubUrl = `${base}/unsubscribe?kind=newsletter&token=${encodeURIComponent(unsubToken(user.id))}`;
  const mail = render(issue, snapshot, { base, unsubUrl, webUrl: `${base}/newsletters/${encodeURIComponent(issue.id)}` });
  return MailtrapService.sendEmail({ to: user.email, toName: user.name, subject: mail.subject, text: mail.text, html: mail.html, category: 'Newsletter' });
}

/** Members who get newsletters: confirmed email, not suspended, not opted out. */
async function audience() {
  const users = await UserModel.findAll().catch(() => []);
  const out = [];
  for (const u of users || []) {
    if (!u.email || u.emailVerified !== true) continue;
    if (await Suspensions.isSuspended(u.id).catch(() => false)) continue;
    const p = await Prefs.get(u.id).catch(() => null);
    if (p && p.newsletter === false) continue;
    out.push(u);
  }
  return out;
}

// ---------------------------------------------------------------- public
const archiveView = (n) => ({ id: n.id, subject: n.subject, lang: n.lang, sentAt: n.sentAt, intro: n.intro.slice(0, 240) });

router.get('/api/newsletters', async (req, res, next) => {
  try {
    const list = (await Issues.list()).filter((n) => n.status === 'SENT' || n.status === 'SENDING');
    return res.json({ success: true, newsletters: list.map(archiveView) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/newsletters/:id', async (req, res, next) => {
  try {
    const n = await Issues.find(req.params.id);
    if (!n || (n.status === 'DRAFT' && !isAdmin(req))) return bad(res, 'Newsletter not found.', 404);
    const snapshot = n.snapshot || await resolve(n);
    return res.json({ success: true, newsletter: { id: n.id, subject: n.subject, lang: n.lang, status: n.status, sentAt: n.sentAt, ...snapshot } });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/newsletter/unsubscribe', unsubLimit, async (req, res, next) => {
  try {
    const data = verifyLink(UNSUB, String((req.body && req.body.token) || ''));
    const user = data && data.uid ? await UserModel.findById(data.uid).catch(() => null) : null;
    if (!user) return bad(res, 'This link is not valid any more. Turn newsletters off in your notification settings.');
    await Prefs.update(user.id, { newsletter: false });
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------- admin
router.get('/api/admin/newsletters', admin, async (req, res, next) => {
  try {
    const list = await Issues.list();
    return res.json({ success: true, newsletters: list.map((n) => ({ ...n, snapshot: undefined })), audience: (await audience()).length });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/newsletters', admin, async (req, res, next) => {
  try {
    const { value, error } = validate(req.body || {});
    if (error) return bad(res, error);
    return res.status(201).json({ success: true, newsletter: await Issues.create(value, req.user.id) });
  } catch (err) {
    return next(err);
  }
});

router.patch('/api/admin/newsletters/:id', admin, async (req, res, next) => {
  try {
    const n = await Issues.find(req.params.id);
    if (!n) return bad(res, 'Newsletter not found.', 404);
    if (n.status !== 'DRAFT') return bad(res, 'This issue has been sent and can no longer change.', 409);
    const { value, error } = validate({ ...n, ...(req.body || {}) });
    if (error) return bad(res, error);
    return res.json({ success: true, newsletter: await Issues.update(n.id, value) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/newsletters/:id', admin, async (req, res, next) => {
  try {
    const n = await Issues.find(req.params.id);
    if (!n) return bad(res, 'Newsletter not found.', 404);
    if (n.status !== 'DRAFT') return bad(res, 'Sent issues stay in the archive.', 409);
    await Issues.delete(n.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/newsletters/:id/preview', admin, async (req, res, next) => {
  try {
    const n = await Issues.find(req.params.id);
    if (!n) return bad(res, 'Newsletter not found.', 404);
    const base = siteUrl(req);
    const snapshot = n.snapshot || await resolve(n);
    const mail = render(n, snapshot, { base, unsubUrl: `${base}/unsubscribe?kind=newsletter`, webUrl: `${base}/newsletters/${n.id}` });
    return res.json({ success: true, ...mail, snapshot, audience: (await audience()).length });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/newsletters/:id/test', admin, testLimit, async (req, res, next) => {
  try {
    const n = await Issues.find(req.params.id);
    if (!n) return bad(res, 'Newsletter not found.', 404);
    const me = await UserModel.findById(req.user.id);
    const result = await mailTo(me, n, n.snapshot || await resolve(n), siteUrl(req));
    return res.json({ success: true, to: me.email, simulated: Boolean(result && result.simulated) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/newsletters/:id/send', admin, async (req, res, next) => {
  try {
    const n = await Issues.find(req.params.id);
    if (!n) return bad(res, 'Newsletter not found.', 404);
    if (n.status !== 'DRAFT') return bad(res, 'This issue has already been sent.', 409);
    const snapshot = await resolve(n);
    if (!(await Issues.claim(n.id, snapshot))) return bad(res, 'This issue has already been sent.', 409);
    const people = await audience();
    const base = siteUrl(req);
    // Answer at once; the emails go out one by one in the background.
    res.status(202).json({ success: true, recipients: people.length });
    let sent = 0;
    for (const u of people) {
      try { await mailTo(u, n, snapshot, base); sent += 1; } catch (err) { console.error('⚠️ Newsletter mail failed:', err.message); }
    }
    await Issues.finish(n.id, sent);
    return undefined;
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
