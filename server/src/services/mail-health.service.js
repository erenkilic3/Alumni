/**
 * Mail health:
 *
 * 1. Delivery checks. Every 10 minutes, asks Resend what happened to emails sent in the last
 *    two days. A bounce or a spam complaint puts the address on the suppression list
 *    (models/email-log.model.js) so we stop sending to it.
 *
 * 2. Admin alert emails, to admins with a confirmed address, each kind at most once per
 *    cooldown, switchable in Admin → System (app_settings 'admin_alerts'):
 *      downtime     the server was not running for more than 5 minutes (heartbeat gap)
 *      errors       10+ server errors within 10 minutes
 *      queue        daily 09:00 Istanbul: posts awaiting approval, reports, graduate checks
 *
 * 3. Confirmation reminders. An admin starts one run; it emails members whose address is
 *    still unconfirmed (no sample accounts, no domain without a mail server, nobody reminded
 *    in the last 7 days), one every ~1.5 s, within the day's mass-mail limit.
 */
const EmailLog = require('../models/email-log.model');
const Settings = require('../models/settings.model');
const Domains = require('./email-domain.service');

const TEST = () => process.env.NODE_ENV === 'test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- 1. delivery checks

let resendKeyRejected = false;
const deliveryStats = { lastRun: null, checked: 0, bounced: 0, complained: 0, error: null };

function mapEvent(ev) {
  const e = String(ev || '').toLowerCase();
  if (e === 'bounced') return 'bounced';
  if (e === 'complained') return 'complained';
  if (e === 'delivered' || e === 'opened' || e === 'clicked') return 'delivered';
  if (e === 'failed' || e === 'canceled' || e === 'cancelled') return 'failed';
  return null; // still on its way (sent, queued, delivery_delayed, scheduled)
}

async function checkDeliveries({ fetchImpl = (...a) => fetch(...a), pauseMs = 600 } = {}) {
  const key = (process.env.RESEND_API_KEY || '').trim();
  if (!key || resendKeyRejected) return { checked: 0 };
  const rows = await EmailLog.pendingChecks(40);
  let checked = 0;
  for (const row of rows) {
    if (row.provider !== 'resend') continue;
    const res = await fetchImpl(`https://api.resend.com/emails/${encodeURIComponent(row.providerId)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }
    }).catch((err) => ({ ok: false, status: 0, error: err }));
    if (res.status === 401 || res.status === 403) {
      // A sending-only key can't read emails back; stop asking (it would fail every time).
      resendKeyRejected = true;
      deliveryStats.error = 'The Resend key cannot read delivery status (it needs Full access).';
      console.warn('⚠️ Mail delivery checks off:', deliveryStats.error);
      break;
    }
    if (!res.ok) { await EmailLog.setStatus(row.id, 'sent'); continue; }
    const body = await res.json().catch(() => ({}));
    const status = mapEvent(body.last_event);
    await EmailLog.setStatus(row.id, status || 'sent');
    checked += 1;
    if (status === 'bounced') {
      deliveryStats.bounced += 1;
      await EmailLog.suppress(row.email, 'bounce', 'Resend reported a bounce');
    } else if (status === 'complained') {
      deliveryStats.complained += 1;
      await EmailLog.suppress(row.email, 'complaint', 'The recipient marked the email as spam');
    }
    if (pauseMs) await sleep(pauseMs);
  }
  deliveryStats.lastRun = new Date().toISOString();
  deliveryStats.checked += checked;
  return { checked };
}

// ---------------------------------------------------------------- 2. admin alerts

const ALERT_KINDS = ['downtime', 'errors', 'queue', 'weekly'];
const COOLDOWN_MS = { downtime: 0, errors: 60 * 60 * 1000, queue: 20 * 60 * 60 * 1000, weekly: 6 * 24 * 60 * 60 * 1000 };
const lastAlert = {}; // kind → ms (also kept in app_settings so a restart doesn't repeat it)

async function alertSettings() {
  const s = await Settings.get('admin_alerts', null).catch(() => null);
  const out = { enabled: true, kinds: { downtime: true, errors: true, queue: true, weekly: true } };
  if (s && typeof s === 'object') {
    if (typeof s.enabled === 'boolean') out.enabled = s.enabled;
    ALERT_KINDS.forEach((k) => { if (s.kinds && typeof s.kinds[k] === 'boolean') out.kinds[k] = s.kinds[k]; });
  }
  return out;
}

async function saveAlertSettings(input = {}) {
  const cur = await alertSettings();
  const next = { enabled: typeof input.enabled === 'boolean' ? input.enabled : cur.enabled, kinds: { ...cur.kinds } };
  if (input.kinds && typeof input.kinds === 'object') {
    ALERT_KINDS.forEach((k) => { if (typeof input.kinds[k] === 'boolean') next.kinds[k] = input.kinds[k]; });
  }
  await Settings.set('admin_alerts', next);
  return next;
}

/** Admins who can get alert email: confirmed address, not a sample account, not suppressed. */
async function alertRecipients() {
  const UserModel = require('../models/user.model');
  const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
  const out = [];
  for (const a of admins) {
    if (!a.email || a.emailVerified !== true || Domains.isPlaceholder(a.email)) continue;
    const sup = await EmailLog.getSuppression(a.email).catch(() => null);
    if (!sup) out.push(a);
  }
  return out;
}

/**
 * Email every eligible admin, unless alerts of this kind are off or one went out recently.
 * @returns {Promise<{sent: number, skipped?: string}>}
 */
async function alertAdmins(kind, { title, lines, path = '/admin' }, { force = false } = {}) {
  const settings = await alertSettings();
  if (!force && (!settings.enabled || !settings.kinds[kind])) return { sent: 0, skipped: 'off' };
  const stored = await Settings.get('admin_alert_last', {}).catch(() => ({})) || {};
  const last = Math.max(lastAlert[kind] || 0, Number(stored[kind]) || 0);
  if (!force && COOLDOWN_MS[kind] && Date.now() - last < COOLDOWN_MS[kind]) return { sent: 0, skipped: 'cooldown' };
  const recipients = await alertRecipients();
  if (!recipients.length) return { sent: 0, skipped: 'no_recipients' };

  const Mail = require('./mailtrap.service');
  const Templates = require('./mail-templates');
  const lang = require('../utils/mail-lang');
  const url = `${require('../utils/site-url').siteUrl()}${path}`;
  let sent = 0;
  for (const admin of recipients) {
    const mail = Templates.adminAlert({ title, lines, url, lang: await lang.forUser(null, admin) });
    const r = await Mail.sendEmail({ to: admin.email, toName: admin.name, ...mail, category: 'Admin Alert' }).catch(() => null);
    if (r && !r.simulated) sent += 1;
  }
  lastAlert[kind] = Date.now();
  await Settings.set('admin_alert_last', { ...stored, [kind]: Date.now() }).catch(() => null);
  return { sent };
}

// errors: a rolling count of server 5xx responses (fed by monitor.service).
const ERROR_WINDOW_MS = 10 * 60 * 1000;
const errorThreshold = () => Math.max(1, Number(process.env.ALERT_ERROR_THRESHOLD) || 10);
let recentErrors = [];

function noteServerError(route) {
  if (TEST() && !process.env.ALERTS_IN_TESTS) return;
  const now = Date.now();
  recentErrors = recentErrors.filter((e) => now - e.at < ERROR_WINDOW_MS);
  recentErrors.push({ at: now, route: String(route || '').slice(0, 120) });
  if (recentErrors.length === errorThreshold()) {
    const routes = [...new Set(recentErrors.map((e) => e.route))].slice(0, 5).join(', ');
    alertAdmins('errors', {
      title: { en: 'Many server errors', tr: 'Çok sayıda sunucu hatası' },
      lines: [
        { en: `${recentErrors.length} requests failed with a server error in the last 10 minutes.`, tr: `Son 10 dakikada ${recentErrors.length} istek sunucu hatasıyla sonuçlandı.` },
        { en: `Pages involved: ${routes}`, tr: `İlgili adresler: ${routes}` },
        { en: 'Details are in Admin → System → Errors.', tr: 'Ayrıntılar Yönetim → Sistem → Hatalar bölümünde.' }
      ],
      path: '/admin?tab=system'
    }).catch(() => null);
  }
}

// downtime: a heartbeat every minute; a gap at start-up means the site was down.
const HEARTBEAT_MS = 60 * 1000;
const DOWN_AFTER_MS = 5 * 60 * 1000;

async function checkDowntimeAtStart(now = Date.now()) {
  const prev = await Settings.get('heartbeat', null).catch(() => null);
  await Settings.set('heartbeat', now).catch(() => null);
  const last = Number(prev);
  if (!last || now - last < DOWN_AFTER_MS) return null;
  const minutes = Math.round((now - last) / 60000);
  await require('./status.service').recordIncident(last, now).catch(() => null);
  const fmt = (ms, locale) => new Date(ms).toLocaleString(locale, { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' });
  return alertAdmins('downtime', {
    title: { en: `The site was down for about ${minutes} minutes`, tr: `Site yaklaşık ${minutes} dakika kapalıydı` },
    lines: [
      { en: `The server stopped after ${fmt(last, 'en-GB')} and was back at ${fmt(now, 'en-GB')} (Istanbul time).`, tr: `Sunucu ${fmt(last, 'tr-TR')} sonrasında durdu, ${fmt(now, 'tr-TR')} itibarıyla yeniden çalışıyor (İstanbul saati).` },
      { en: 'It is running again; nothing needs doing unless this keeps happening.', tr: 'Site yeniden çalışıyor; tekrar etmedikçe bir şey yapmana gerek yok.' }
    ],
    path: '/admin?tab=system'
  });
}

// queue: once a day, what is waiting for an admin.
async function queueCounts() {
  const Held = require('../models/held-content.model');
  const Moderation = require('../models/moderation.model');
  const Verification = require('../models/verification.model');
  const [held, reports, grads] = await Promise.all([
    Held.countPending().catch(() => 0),
    Moderation.Reports.countOpen().catch(() => 0),
    Verification.countPending().catch(() => 0)
  ]);
  return { held: Number(held) || 0, reports: Number(reports) || 0, grads: Number(grads) || 0 };
}

async function sendQueueSummary() {
  const c = await queueCounts();
  if (!c.held && !c.reports && !c.grads) return { sent: 0, skipped: 'empty' };
  const lines = [];
  if (c.held) lines.push({ en: `${c.held} post(s) held by the content filter are waiting for approval.`, tr: `İçerik filtresinin tuttuğu ${c.held} gönderi onay bekliyor.` });
  if (c.reports) lines.push({ en: `${c.reports} report(s) from members are open.`, tr: `Üyelerden gelen ${c.reports} şikâyet açık.` });
  if (c.grads) lines.push({ en: `${c.grads} graduate verification request(s) are waiting.`, tr: `${c.grads} mezuniyet doğrulama isteği bekliyor.` });
  return alertAdmins('queue', {
    title: { en: 'Waiting for an admin', tr: 'Yönetici onayı bekleyenler' },
    lines,
    path: '/admin?tab=reports'
  });
}

function isQueueHour(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour === 9;
}

// weekly: Monday morning, how the site did over the last 7 days compared with the 7 before.
async function weeklyStats(now = Date.now()) {
  const WEEK = 7 * 864e5;
  const inWeek = (t, back = 0) => { const x = Date.parse(t); return x > now - WEEK * (back + 1) && x <= now - WEEK * back; };
  const UserModel = require('../models/user.model');
  const Jobs = require('../models/job-posting.model');
  const Events = require('../models/event.model');
  const Applications = require('../models/application.model');
  const [users, seen, jobs, events, apps, mail] = await Promise.all([
    UserModel.findAll({}).catch(() => []),
    UserModel.lastSeenMap().catch(() => new Map()),
    Jobs.findAll({}).catch(() => []),
    Events.list({ when: 'all', limit: 200 }).catch(() => []),
    (Applications.findAll ? Applications.findAll({}) : Promise.resolve([])).catch(() => []),
    EmailLog.summary(7).catch(() => ({}))
  ]);
  const seenTimes = seen instanceof Map ? [...seen.values()] : Object.values(seen || {});
  const pair = (list, field) => [list.filter((x) => x[field] && inWeek(x[field])).length, list.filter((x) => x[field] && inWeek(x[field], 1)).length];
  return {
    members: users.length,
    newMembers: pair(users, 'createdAt'),
    confirmed: users.filter((u) => u.emailVerified === true).length,
    active: [seenTimes.filter((t) => t && inWeek(t)).length, seenTimes.filter((t) => t && inWeek(t, 1)).length],
    jobs: pair(jobs, 'createdAt'),
    applications: pair(apps, 'createdAt'),
    events: pair(events, 'createdAt'),
    upcomingEvents: events.filter((e) => Date.parse(e.startsAt) > now).length,
    mail: { sent: Object.values(mail).reduce((a, b) => a + b, 0), bounced: mail.bounced || 0, complained: mail.complained || 0 }
  };
}

function isWeeklyReportTime(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  return parts.find((p) => p.type === 'weekday').value === 'Mon' && Number(parts.find((p) => p.type === 'hour').value) === 8;
}

async function sendWeeklyReport({ force = false } = {}) {
  const s = await weeklyStats();
  const trend = ([now, before], lang) => {
    if (now === before) return lang === 'tr' ? '(geçen haftayla aynı)' : '(same as last week)';
    const d = now - before;
    return lang === 'tr' ? `(geçen hafta ${before}, ${d > 0 ? '+' : ''}${d})` : `(last week ${before}, ${d > 0 ? '+' : ''}${d})`;
  };
  const line = (en, tr, pairV) => ({ en: `${en}: ${pairV[0]} ${trend(pairV, 'en')}`, tr: `${tr}: ${pairV[0]} ${trend(pairV, 'tr')}` });
  const lines = [
    { en: `Members: ${s.members} in total, ${s.confirmed} with a confirmed email.`, tr: `Üyeler: toplam ${s.members}, e-postası onaylı ${s.confirmed}.` },
    line('New members', 'Yeni üyeler', s.newMembers),
    line('Members who used the site', 'Siteyi kullanan üyeler', s.active),
    line('New job posts', 'Yeni iş ilanları', s.jobs),
    line('Job applications', 'İş başvuruları', s.applications),
    line('New events', 'Yeni etkinlikler', s.events),
    { en: `Upcoming events: ${s.upcomingEvents}.`, tr: `Yaklaşan etkinlikler: ${s.upcomingEvents}.` },
    { en: `Emails sent: ${s.mail.sent} (${s.mail.bounced} bounced, ${s.mail.complained} marked as spam).`, tr: `Gönderilen e-postalar: ${s.mail.sent} (${s.mail.bounced} geri döndü, ${s.mail.complained} spam olarak işaretlendi).` }
  ];
  const q = await queueCounts().catch(() => null);
  if (q && (q.held || q.reports || q.grads)) {
    lines.push({ en: `Waiting for an admin: ${q.held} held post(s), ${q.reports} report(s), ${q.grads} graduate check(s).`, tr: `Yönetici bekleyenler: ${q.held} gönderi, ${q.reports} şikâyet, ${q.grads} mezuniyet doğrulaması.` });
  }
  return alertAdmins('weekly', { title: { en: 'Your weekly report', tr: 'Haftalık rapor' }, lines, path: '/admin?tab=analytics' }, { force });
}

// ---------------------------------------------------------------- 3. confirmation reminders

const REMIND_EVERY_DAYS = 7;
const reminder = { running: false, startedAt: null, finishedAt: null, total: 0, sent: 0, skipped: 0, failed: 0, stoppedReason: null };

/** Members a reminder may go to, and why the others are left out. */
async function reminderCandidates() {
  const UserModel = require('../models/user.model');
  const Moderation = require('../models/moderation.model');
  const users = (await UserModel.findAll({}).catch(() => [])).filter((u) => u.email && u.emailVerified !== true);
  const out = { eligible: [], excluded: { sample: 0, suppressed: 0, recentlyReminded: 0, suspended: 0 } };
  const since = Date.now() - REMIND_EVERY_DAYS * 864e5;
  for (const u of users) {
    if (Domains.isPlaceholder(u.email)) { out.excluded.sample += 1; continue; }
    if (await EmailLog.getSuppression(u.email).catch(() => null)) { out.excluded.suppressed += 1; continue; }
    const susp = await Moderation.Suspensions.isSuspended(u.id).catch(() => false);
    if (susp) { out.excluded.suspended += 1; continue; }
    const last = await EmailLog.lastSent(u.email, 'Verification Reminder').catch(() => null);
    if (last && Date.parse(last) > since) { out.excluded.recentlyReminded += 1; continue; }
    out.eligible.push(u);
  }
  return out;
}

/** How many reminders today's mass-mail allowance still has room for. */
async function reminderRoom() {
  const Mail = require('./mailtrap.service');
  const today = await EmailLog.countSince(Mail.startOfDayUtc()).catch(() => 0);
  return Math.max(0, Math.floor(Mail.dailyLimit() * 0.8) - today);
}

async function reminderPreview() {
  const c = await reminderCandidates();
  const room = await reminderRoom();
  const Mail = require('./mailtrap.service');
  return {
    unconfirmed: c.eligible.length + Object.values(c.excluded).reduce((a, b) => a + b, 0),
    eligible: c.eligible.length,
    excluded: c.excluded,
    canSendToday: Math.min(room, c.eligible.length),
    dailyLimit: Mail.dailyLimit(),
    providerReady: Mail.activeProvider() === 'resend' || Mail.getConfig().configured,
    run: { ...reminder }
  };
}

/**
 * Start a reminder run in the background. Returns at once with how many will be sent.
 * @param {{ pauseMs?: number }} [opts]
 */
async function startReminders(req, { pauseMs = 1500 } = {}) {
  if (reminder.running) return { started: false, reason: 'running', run: { ...reminder } };
  const c = await reminderCandidates();
  const room = await reminderRoom();
  const batch = c.eligible.slice(0, room);
  if (!batch.length) return { started: false, reason: c.eligible.length ? 'daily_limit' : 'nobody', run: { ...reminder } };

  Object.assign(reminder, { running: true, startedAt: new Date().toISOString(), finishedAt: null, total: batch.length, sent: 0, skipped: 0, failed: 0, stoppedReason: null });
  const Verification = require('./email-verification.service');
  (async () => {
    for (const user of batch) {
      if (Domains.dnsCheckEnabled() && !(await Domains.hasMailServer(user.email))) { reminder.skipped += 1; continue; }
      const r = await Verification.sendVerification(req, user, { reminder: true }).catch(() => null);
      const d = r && r.emailDelivery;
      if (d && d.suppressed && d.reason && /limit/i.test(d.reason)) { reminder.stoppedReason = 'daily_limit'; break; }
      if (d && d.sent) reminder.sent += 1;
      else if (d && (d.suppressed || d.simulated)) reminder.skipped += 1;
      else reminder.failed += 1;
      if (pauseMs) await sleep(pauseMs);
    }
    reminder.running = false;
    reminder.finishedAt = new Date().toISOString();
  })().catch((err) => {
    reminder.running = false;
    reminder.finishedAt = new Date().toISOString();
    reminder.stoppedReason = err.message;
  });
  return { started: true, count: batch.length, run: { ...reminder } };
}

// ---------------------------------------------------------------- schedule

let timers = [];
function start() {
  if (timers.length || TEST()) return;
  // Only with a database: in memory there is no earlier heartbeat to compare with.
  const db = require('../db');
  db.onConnect(() => checkDowntimeAtStart().catch(() => null));
  const Status = require('./status.service');
  timers.push(setInterval(() => {
    if (!db.isDbConnected) return;
    Settings.set('heartbeat', Date.now()).catch(() => null);
    Status.beat().catch(() => null);
  }, HEARTBEAT_MS));
  db.onConnect(() => Status.beat().catch(() => null));
  timers.push(setInterval(() => { if (isWeeklyReportTime()) sendWeeklyReport().catch(() => null); }, 30 * 60 * 1000));
  timers.push(setInterval(() => checkDeliveries().catch((err) => { deliveryStats.error = err.message; }), 10 * 60 * 1000));
  timers.push(setInterval(() => { if (isQueueHour()) sendQueueSummary().catch(() => null); }, 30 * 60 * 1000));
  timers.forEach((t) => t.unref());
}

async function status() {
  return {
    deliveries: { ...deliveryStats, last30Days: await EmailLog.summary(30).catch(() => ({})) },
    alerts: await alertSettings(),
    alertRecipients: (await alertRecipients()).length,
    suppressions: await EmailLog.listSuppressions().catch(() => [])
  };
}

module.exports = {
  checkDeliveries, mapEvent,
  alertAdmins, alertSettings, saveAlertSettings, alertRecipients, noteServerError, checkDowntimeAtStart,
  sendQueueSummary, queueCounts, isQueueHour, weeklyStats, sendWeeklyReport, isWeeklyReportTime,
  reminderPreview, startReminders, reminderCandidates, reminderState: () => ({ ...reminder }),
  start, status,
  _reset() { resendKeyRejected = false; recentErrors = []; Object.keys(lastAlert).forEach((k) => delete lastAlert[k]); }
};
