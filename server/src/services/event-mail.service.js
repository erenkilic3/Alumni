/**
 * Event emails to the people who said they are going:
 *
 *   reminder  the day before (sent when the event starts in 18–30 hours), with the time,
 *             the place or online link, and the ticket page
 *   feedback  after it ends (2–48 hours later): "How was it?" with a 1–5 rating link
 *
 * Each goes once per person and event (table event_mails). Members can turn both off
 * (notification preference eventEmails). Checked every 30 minutes. Feedback is kept in
 * event_feedback; organisers and admins see the average and the comments.
 */
const db = require('../db');
const Events = require('../models/event.model');

const HOUR = 3600e3;
const endOf = (e) => new Date(e.endsAt || new Date(new Date(e.startsAt).getTime() + 3 * HOUR)).getTime();

const memory = { mails: new Set(), feedback: new Map() }; // "event|user|kind"; "event|user" → row

const Store = {
  async wasSent(eventId, userId, kind) {
    if (db.isDbConnected) {
      const r = await db.query('SELECT 1 FROM event_mails WHERE event_id = $1 AND user_id = $2 AND kind = $3', [String(eventId), String(userId), kind]);
      return r.rowCount > 0;
    }
    return memory.mails.has(`${eventId}|${userId}|${kind}`);
  },
  /** Claim the send (so two runs never send twice). @returns {Promise<boolean>} */
  async claim(eventId, userId, kind) {
    if (db.isDbConnected) {
      const r = await db.query('INSERT INTO event_mails (event_id, user_id, kind) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [String(eventId), String(userId), kind]);
      return r.rowCount > 0;
    }
    const k = `${eventId}|${userId}|${kind}`;
    if (memory.mails.has(k)) return false;
    memory.mails.add(k);
    return true;
  },
  async release(eventId, userId, kind) {
    if (db.isDbConnected) { await db.query('DELETE FROM event_mails WHERE event_id = $1 AND user_id = $2 AND kind = $3', [String(eventId), String(userId), kind]); return; }
    memory.mails.delete(`${eventId}|${userId}|${kind}`);
  },
  async saveFeedback(eventId, userId, rating, comment) {
    if (db.isDbConnected) {
      await db.query(
        `INSERT INTO event_feedback (event_id, user_id, rating, comment) VALUES ($1,$2,$3,$4)
         ON CONFLICT (event_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = NOW()`,
        [String(eventId), String(userId), rating, comment]);
      return;
    }
    memory.feedback.set(`${eventId}|${userId}`, { eventId: String(eventId), userId: String(userId), rating, comment, at: new Date().toISOString() });
  },
  async feedbackOf(eventId, userId) {
    if (db.isDbConnected) {
      const r = await db.query('SELECT rating, comment FROM event_feedback WHERE event_id = $1 AND user_id = $2', [String(eventId), String(userId)]);
      return r.rows[0] ? { rating: r.rows[0].rating, comment: r.rows[0].comment } : null;
    }
    const f = memory.feedback.get(`${eventId}|${userId}`);
    return f ? { rating: f.rating, comment: f.comment } : null;
  },
  async summary(eventId) {
    let rows;
    if (db.isDbConnected) {
      const r = await db.query(
        `SELECT f.rating, f.comment, f.updated_at, u.name FROM event_feedback f JOIN users u ON u.id = f.user_id
          WHERE f.event_id = $1 ORDER BY f.updated_at DESC`, [String(eventId)]);
      rows = r.rows.map((x) => ({ rating: x.rating, comment: x.comment, name: x.name, at: x.updated_at instanceof Date ? x.updated_at.toISOString() : x.updated_at }));
    } else {
      const UserModel = require('../models/user.model');
      rows = [];
      for (const f of [...memory.feedback.values()].filter((x) => x.eventId === String(eventId))) {
        const u = await UserModel.findById(f.userId).catch(() => null);
        rows.push({ rating: f.rating, comment: f.comment, name: u ? u.name : '', at: f.at });
      }
    }
    const count = rows.length;
    const average = count ? Math.round((rows.reduce((a, r) => a + r.rating, 0) / count) * 10) / 10 : null;
    const byRating = [1, 2, 3, 4, 5].map((n) => rows.filter((r) => r.rating === n).length);
    return { count, average, byRating, comments: rows.filter((r) => r.comment).map((r) => ({ rating: r.rating, comment: r.comment, name: r.name, at: r.at })) };
  },
  async deleteForUser(userId) {
    if (db.isDbConnected) return; // ON DELETE CASCADE
    for (const k of [...memory.mails]) if (k.split('|')[1] === String(userId)) memory.mails.delete(k);
    for (const [k, v] of memory.feedback) if (v.userId === String(userId)) memory.feedback.delete(k);
  }
};

function fmtWhen(e, lang) {
  const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
  return new Date(e.startsAt).toLocaleString(locale, { timeZone: 'Europe/Istanbul', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

function mailFor(kind, e, user, lang, base) {
  const T = require('./mail-templates');
  const esc = T.esc;
  const url = `${base}/events/${encodeURIComponent(e.id)}`;
  const name = String(user.name || '').trim();
  const where = e.onlineUrl ? (lang === 'tr' ? 'Çevrim içi' : 'Online') : e.location || '';
  if (kind === 'reminder') {
    const title = lang === 'tr' ? `Yarın: ${e.title}` : `Tomorrow: ${e.title}`;
    const lines = lang === 'tr'
      ? [`Merhaba ${esc(name)}, katılacağını söylediğin etkinlik yarın.`, `<strong>${esc(e.title)}</strong><br>${esc(fmtWhen(e, lang))}${where ? '<br>' + esc(where) : ''}`, 'Biletin ve giriş kodun etkinlik sayfasında. Gelemeyeceksen oradan katılımını geri al, yerin başkasına açılsın.']
      : [`Hello ${esc(name)}, the event you are going to is tomorrow.`, `<strong>${esc(e.title)}</strong><br>${esc(fmtWhen(e, lang))}${where ? '<br>' + esc(where) : ''}`, "Your ticket and check-in code are on the event page. If you can't make it, cancel there so someone else can have your place."];
    return {
      subject: title,
      text: [lang === 'tr' ? `Merhaba ${name},` : `Hello ${name},`, '', e.title, fmtWhen(e, lang), where, '', url].join('\n'),
      html: T.layout({ lang, kicker: lang === 'tr' ? 'Etkinlik hatırlatması' : 'Event reminder', title, paragraphs: lines, button: { url, label: lang === 'tr' ? 'Etkinliği ve biletimi aç' : 'Open the event and my ticket' }, footer: lang === 'tr' ? 'Etkinlik e-postalarını profilindeki bildirim ayarlarından kapatabilirsin.' : 'You can turn event emails off in the notification settings on your profile.' })
    };
  }
  const title = lang === 'tr' ? `${e.title} nasıldı?` : `How was ${e.title}?`;
  const stars = [1, 2, 3, 4, 5].map((n) => `<a href="${esc(url)}?rate=${n}#feedback" style="display:inline-block;width:40px;height:40px;line-height:40px;margin:0 4px 0 0;border:1px solid #d1d5db;border-radius:8px;text-align:center;color:#111827;text-decoration:none;font-weight:600">${n}</a>`).join('');
  return {
    subject: title,
    text: [lang === 'tr' ? `Merhaba ${name},` : `Hello ${name},`, '', lang === 'tr' ? 'Etkinliği 1 ile 5 arasında puanlar mısın? Bir dakika sürer:' : 'Would you rate the event from 1 to 5? It takes a minute:', `${url}#feedback`].join('\n'),
    html: T.layout({
      lang, kicker: lang === 'tr' ? 'Geri bildirim' : 'Feedback', title,
      paragraphs: [lang === 'tr' ? `Merhaba ${esc(name)}, katıldığın için teşekkürler! Etkinliği nasıl buldun? Bir puana tıkla (5 en iyisi); istersen bir not da bırakabilirsin.` : `Hello ${esc(name)}, thanks for coming! How did you find it? Click a number (5 is best); you can add a note too.`, stars],
      footer: lang === 'tr' ? 'Puanlar düzenleyicilerin bir sonraki etkinliği daha iyi yapmasına yardım eder.' : 'Ratings help the organisers make the next one better.'
    })
  };
}

const status = { lastRun: null, reminders: 0, feedback: 0 };

/** One pass: send what is due now. @returns {Promise<{ reminders: number, feedback: number }>} */
async function run({ now = Date.now() } = {}) {
  const Mail = require('./mailtrap.service');
  const UserModel = require('../models/user.model');
  const Prefs = require('../models/notification-prefs.model');
  const MailLang = require('../utils/mail-lang');
  const Domains = require('./email-domain.service');
  const base = require('../utils/site-url').siteUrl();
  const [upcoming, past] = await Promise.all([Events.list({ when: 'upcoming', limit: 200 }), Events.list({ when: 'past', limit: 100 })]);
  const due = [];
  for (const e of upcoming) {
    const t = new Date(e.startsAt).getTime() - now;
    if (t > 18 * HOUR && t <= 30 * HOUR) due.push(['reminder', e]);
  }
  for (const e of past) {
    const since = now - endOf(e);
    if (since >= 2 * HOUR && since <= 48 * HOUR) due.push(['feedback', e]);
  }
  const out = { reminders: 0, feedback: 0 };
  for (const [kind, e] of due) {
    const people = await Events.attendees(e.id).catch(() => []);
    for (const p of people) {
      // Feedback only from people who were there (checked in), when the organiser used check-in.
      if (kind === 'feedback' && people.some((x) => x.checkedInAt) && !p.checkedInAt) continue;
      if (await Store.wasSent(e.id, p.userId, kind)) continue;
      const user = await UserModel.findById(p.userId).catch(() => null);
      if (!user || !user.email || user.emailVerified !== true || Domains.isPlaceholder(user.email)) continue;
      const prefs = await Prefs.get(user.id).catch(() => null);
      if (prefs && prefs.eventEmails === false) continue;
      if (!(await Store.claim(e.id, user.id, kind))) continue;
      const lang = await MailLang.forUser(null, user);
      const r = await Mail.sendEmail({ to: user.email, toName: user.name, ...mailFor(kind, e, user, lang, base), category: kind === 'reminder' ? 'Event Reminder' : 'Event Feedback' }).catch(() => null);
      if (!r || (r.suppressed && r.code === 'daily_limit')) {
        await Store.release(e.id, user.id, kind); // try again on the next run
        if (r && r.code === 'daily_limit') return out;
        continue;
      }
      out[kind === 'reminder' ? 'reminders' : 'feedback'] += 1;
    }
  }
  status.lastRun = new Date(now).toISOString();
  status.reminders += out.reminders;
  status.feedback += out.feedback;
  return out;
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test' || process.env.EVENT_MAILS_DISABLED === 'true') return;
  timer = setInterval(() => run().catch((err) => console.warn('⚠️ Event emails failed:', err.message)), 30 * 60 * 1000);
  timer.unref();
  setTimeout(() => run().catch(() => null), 2 * 60 * 1000).unref();
}

module.exports = { run, start, Store, mailFor, status: () => ({ ...status }) };
