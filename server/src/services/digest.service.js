/**
 * Weekly summary email.
 *
 * Once a week (Monday morning, Istanbul time) each member with a confirmed email who
 * has not turned it off gets a short summary: jobs that fit them, upcoming events,
 * activity in their groups, and what is waiting for them (messages, notifications,
 * mentorship and referral requests). Nothing to say means no email.
 *
 * Every email carries a one-click unsubscribe link (signed, no sign-in needed).
 */
const UserModel = require('../models/user.model');
const Prefs = require('../models/notification-prefs.model');
const Events = require('../models/event.model');
const Groups = require('../models/group.model');
const ContactModel = require('../models/contact.model');
const Notifications = require('../models/notification.model');
const Mentorships = require('../models/mentorship.model');
const Referrals = require('../models/referral.model');
const { Suspensions } = require('../models/moderation.model');
const MailtrapService = require('./mailtrap.service');
const { recommendFor } = require('./job-match.service');
const { signLink, verifyLink } = require('../middlewares/auth.middleware');
const { siteUrl } = require('../utils/site-url');

const UNSUB_PURPOSE = 'digest-unsubscribe';
const UNSUB_TTL_MS = 90 * 864e5;
const WEEK_MS = 7 * 864e5;

const lastRun = { at: null, checked: 0, sent: 0, skipped: 0, failed: 0, simulated: 0 };

const T = {
  en: {
    subject: (n) => `Your week on AlumniSphere${n ? ` — ${n} new for you` : ''}`,
    hello: (name) => `Hello ${name},`,
    intro: "Here's what happened in your network this week.",
    jobs: 'Jobs that fit you',
    events: 'Coming up',
    groups: 'In your groups',
    groupLine: (name, n) => `${name}: ${n === 1 ? '1 new post' : `${n} new posts`}`,
    waiting: 'Waiting for you',
    messages: (n) => (n === 1 ? '1 conversation with new messages' : `${n} conversations with new messages`),
    notifications: (n) => (n === 1 ? '1 unread notification' : `${n} unread notifications`),
    mentorship: (n) => (n === 1 ? '1 mentorship request to answer' : `${n} mentorship requests to answer`),
    referrals: (n) => (n === 1 ? '1 referral request to answer' : `${n} referral requests to answer`),
    open: 'Open AlumniSphere',
    footer: 'You get this weekly summary because you have an AlumniSphere account.',
    unsubscribe: 'Stop these emails',
    settings: 'Notification settings'
  },
  tr: {
    subject: (n) => `AlumniSphere'de bu hafta${n ? ` — senin için ${n} yeni şey` : ''}`,
    hello: (name) => `Merhaba ${name},`,
    intro: 'Bu hafta ağında olanlar.',
    jobs: 'Sana uygun ilanlar',
    events: 'Yaklaşan etkinlikler',
    groups: 'Gruplarında',
    groupLine: (name, n) => `${name}: ${n} yeni paylaşım`,
    waiting: 'Seni bekleyenler',
    messages: (n) => `Yeni mesaj olan ${n} konuşma`,
    notifications: (n) => `${n} okunmamış bildirim`,
    mentorship: (n) => `Yanıt bekleyen ${n} mentorluk talebi`,
    referrals: (n) => `Yanıt bekleyen ${n} referans talebi`,
    open: "AlumniSphere'i aç",
    footer: 'Bu haftalık özeti AlumniSphere hesabın olduğu için alıyorsun.',
    unsubscribe: 'Bu e-postaları durdur',
    settings: 'Bildirim ayarları'
  }
};

function unsubscribeToken(userId) {
  return signLink(UNSUB_PURPOSE, { uid: String(userId) }, UNSUB_TTL_MS);
}

/** Turn the summary off from an email link. @returns {Promise<boolean>} */
async function unsubscribe(token) {
  const data = verifyLink(UNSUB_PURPOSE, token);
  if (!data || !data.uid) return false;
  const user = await UserModel.findById(data.uid).catch(() => null);
  if (!user) return false;
  await Prefs.update(user.id, { weeklyDigest: false });
  return true;
}

/** What the summary would say for one member. @returns {Promise<object>} */
async function build(user, { now = new Date() } = {}) {
  const since = new Date(now.getTime() - WEEK_MS);
  const role = String(user.role || '').toUpperCase();
  const [recs, events, groups, unreadMessages, unreadNotifications, mentorship, referrals] = await Promise.all([
    recommendFor(user, { limit: 10 }).catch(() => []),
    Events.list({ when: 'upcoming', limit: 30 }).catch(() => []),
    Groups.newPostsFor(user.id, since).catch(() => []),
    ContactModel.unreadCount(user.id).catch(() => 0),
    Notifications.unreadCount(user.id).catch(() => 0),
    role === 'STUDENT' ? 0 : Mentorships.countPendingFor(user.id).catch(() => 0),
    role === 'STUDENT' ? 0 : Referrals.countPendingFor(user.id).catch(() => 0)
  ]);
  const jobs = recs
    .filter((r) => new Date(r.job.createdAt).getTime() > since.getTime())
    .slice(0, 3)
    .map((r) => ({ id: String(r.job.id), title: r.job.title, company: r.job.company, location: r.job.location || '' }));
  const horizon = now.getTime() + 14 * 864e5;
  const upcoming = (events || [])
    .filter((e) => !e.groupId && new Date(e.startsAt).getTime() > now.getTime() && new Date(e.startsAt).getTime() < horizon)
    .slice(0, 3)
    .map((e) => ({ id: String(e.id), title: e.title, startsAt: e.startsAt, location: e.location || (e.onlineUrl ? 'Online' : '') }));
  const waiting = { messages: unreadMessages || 0, notifications: unreadNotifications || 0, mentorship: mentorship || 0, referrals: referrals || 0 };
  const count = jobs.length + upcoming.length + groups.reduce((n, g) => n + g.count, 0)
    + waiting.messages + waiting.mentorship + waiting.referrals;
  return { jobs, events: upcoming, groups, waiting, count, empty: count === 0 && waiting.notifications === 0 };
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Subject, plain text and HTML for one member's summary. */
function render(user, digest, { lang = 'en', base, unsubUrl }) {
  const t = T[lang] || T.en;
  const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
  const when = (iso) => new Date(iso).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
  const first = String(user.name || '').split(' ')[0] || (lang === 'tr' ? 'merhaba' : 'there');
  const sections = [];
  if (digest.jobs.length) {
    sections.push({ title: t.jobs, items: digest.jobs.map((j) => ({ text: `${j.title} · ${j.company}${j.location ? ` · ${j.location}` : ''}`, url: `${base}/jobs/${encodeURIComponent(j.id)}` })) });
  }
  if (digest.events.length) {
    sections.push({ title: t.events, items: digest.events.map((e) => ({ text: `${e.title} · ${when(e.startsAt)}${e.location ? ` · ${e.location}` : ''}`, url: `${base}/events/${encodeURIComponent(e.id)}` })) });
  }
  if (digest.groups.length) {
    sections.push({ title: t.groups, items: digest.groups.slice(0, 5).map((g) => ({ text: t.groupLine(g.name, g.count), url: `${base}/groups/${encodeURIComponent(g.groupId)}` })) });
  }
  const w = digest.waiting;
  const waitItems = [
    w.messages && { text: t.messages(w.messages), url: `${base}/messages` },
    w.mentorship && { text: t.mentorship(w.mentorship), url: `${base}/mentorship` },
    w.referrals && { text: t.referrals(w.referrals), url: `${base}/referrals` },
    w.notifications && { text: t.notifications(w.notifications), url: `${base}/` }
  ].filter(Boolean);
  if (waitItems.length) sections.push({ title: t.waiting, items: waitItems });

  const text = [
    t.hello(first), '', t.intro, '',
    ...sections.flatMap((s) => [s.title.toLocaleUpperCase(locale), ...s.items.map((i) => `- ${i.text}\n  ${i.url}`), '']),
    `${t.open}: ${base}/`, '', t.footer, `${t.unsubscribe}: ${unsubUrl}`, `${t.settings}: ${base}/profile`
  ].join('\n');

  const html = `
    <div lang="${lang === 'tr' ? 'tr' : 'en'}" style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; color: #111827;">
      <p style="margin: 0 0 10px; font-size: 12px; letter-spacing: 0.08em; color: #6b7280; font-weight: 600;">ALUMNISPHERE</p>
      <p style="margin: 0 0 6px; font-size: 16px; font-weight: 600;">${esc(t.hello(first))}</p>
      <p style="margin: 0 0 20px; line-height: 1.6; color: #374151;">${esc(t.intro)}</p>
      ${sections.map((s) => `
        <h3 style="margin: 22px 0 8px; font-size: 13px; letter-spacing: .04em; color: #6b7280;">${esc(s.title.toLocaleUpperCase(locale))}</h3>
        <ul style="margin: 0; padding: 0; list-style: none;">
          ${s.items.map((i) => `<li style="padding: 8px 0; border-top: 1px solid #f0f0f0;"><a href="${esc(i.url)}" style="color: #111827; text-decoration: none; font-size: 15px;">${esc(i.text)}</a></li>`).join('')}
        </ul>`).join('')}
      <p style="margin: 26px 0 22px;"><a href="${esc(base)}/" style="display: inline-block; padding: 11px 20px; background: #111827; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">${esc(t.open)}</a></p>
      <p style="margin: 0; font-size: 12px; color: #9ca3af; line-height: 1.6;">${esc(t.footer)}<br>
        <a href="${esc(unsubUrl)}" style="color: #6b7280;">${esc(t.unsubscribe)}</a> · <a href="${esc(base)}/profile" style="color: #6b7280;">${esc(t.settings)}</a></p>
    </div>`;
  return { subject: t.subject(digest.count), text, html };
}

/** Build and render one member's summary (for previews and sending). */
async function compose(user, { req = null, now = new Date() } = {}) {
  const prefs = await Prefs.get(user.id);
  const lang = prefs.lang || 'en';
  const digest = await build(user, { now });
  const base = siteUrl(req);
  const unsubUrl = `${base}/unsubscribe?token=${encodeURIComponent(unsubscribeToken(user.id))}`;
  return { digest, lang, ...render(user, digest, { lang, base, unsubUrl }) };
}

/**
 * Send the summary to everyone due. @returns run statistics
 * @param {{ force?: boolean, onlyUserIds?: string[], dryRun?: boolean }} opts
 *   force: ignore the once-a-week check (admin "send now" still skips anyone sent today)
 */
async function sendDue({ req = null, now = new Date(), dryRun = false, onlyUserIds = null } = {}) {
  const stats = { at: now.toISOString(), checked: 0, sent: 0, skipped: 0, failed: 0, simulated: 0, dryRun };
  const ids = onlyUserIds || await Prefs.digestDue();
  for (const id of ids) {
    stats.checked += 1;
    const user = await UserModel.findById(id).catch(() => null);
    if (!user || !user.email || user.emailVerified !== true || await Suspensions.isSuspended(user.id).catch(() => false)) { stats.skipped += 1; continue; }
    try {
      const mail = await compose(user, { req, now });
      if (mail.digest.empty) { stats.skipped += 1; await Prefs.markDigestSent(user.id); continue; }
      if (dryRun) { stats.sent += 1; continue; }
      const result = await MailtrapService.sendEmail({ to: user.email, toName: user.name, subject: mail.subject, text: mail.text, html: mail.html, category: 'Weekly Digest' });
      if (result && result.simulated) stats.simulated += 1; else stats.sent += 1;
      await Prefs.markDigestSent(user.id);
    } catch (err) {
      stats.failed += 1;
      console.error('⚠️ Weekly summary failed for a member:', err.message);
    }
  }
  if (!dryRun) Object.assign(lastRun, stats);
  return stats;
}

/** Monday, 09:00–11:59 in Istanbul. */
function isSendWindow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const day = parts.find((p) => p.type === 'weekday').value;
  const hour = Number(parts.find((p) => p.type === 'hour').value);
  return day === 'Mon' && hour >= 9 && hour < 12;
}

let timer = null;
/** Check every hour; send during the Monday morning window. */
function startDigestSchedule() {
  if (timer || process.env.NODE_ENV === 'test' || process.env.DIGEST_DISABLED === 'true') return;
  const run = () => {
    if (!isSendWindow()) return;
    sendDue().catch((err) => console.error('⚠️ Weekly summary run failed:', err.message));
  };
  timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
  setTimeout(run, 60 * 1000).unref();
}

module.exports = { build, render, compose, sendDue, unsubscribe, unsubscribeToken, isSendWindow, startDigestSchedule, lastRun: () => ({ ...lastRun }) };
