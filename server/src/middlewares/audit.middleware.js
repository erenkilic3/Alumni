/**
 * Records every change an admin makes through the API in the audit log
 * (who, what, when, from where). Personal actions an admin takes as a member
 * (messages, RSVPs, saved jobs, their own account) are not logged.
 */
const Audit = require('../models/audit.model');

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Request fields worth keeping; never passwords, tokens or free text bodies.
const KEEP = ['name', 'email', 'role', 'department', 'status', 'title', 'company', 'category', 'priority', 'isPinned', 'isMentor', 'graduationYear', 'action', 'reason', 'note', 'startsAt', 'capacity', 'decision', 'schoolDomains', 'controller', 'contactEmail'];
const PERSONAL = [
  /^\/api\/me(\/|$)/, /^\/api\/(login|logout|register|forgot-password|reset-password|auth\/)/,
  /^\/api\/alumni\/[^/]+\/(contact|mentorship|referral)$/, /^\/api\/(mentorships|referrals)\//, /^\/api\/events\/[^/]+\/rsvp$/,
  /^\/api\/jobs\/[^/]+\/save$/, /^\/api\/reports$/, /^\/api\/users\/[^/]+\/block$/, /^\/api\/notifications/,
  /^\/api\/verify/, /^\/api\/me$/, /^\/api\/groups\/[^/]+\/join$/, /^\/api\/groups\/[^/]+\/posts$/,
  /^\/api\/admin\/invitations\/check$/, /^\/api\/invitations\//, /^\/api\/digest\//, /^\/api\/surveys\/[^/]+\/response$/, /^\/api\/campaigns\/[^/]+\/pledges$/, /^\/api\/companies\//, /^\/api\/admin\/newsletters\/[^/]+\/test$/
];

const SINGULAR = { user: 'users', job: 'jobs', announcement: 'announcements', application: 'applications' };
const LABEL = { users: 'user', alumni: 'alumni profile', announcements: 'announcement', jobs: 'job', applications: 'application', events: 'event', groups: 'group' };

function normalise(path) {
  return path.replace(/^\/api\/(user|job|announcement|application)\//, (m, w) => `/api/${SINGULAR[w]}/`).replace(/\/+$/, '');
}

function pick(body) {
  const out = {};
  if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) return out;
  for (const k of KEEP) {
    if (body[k] === undefined || body[k] === null || body[k] === '') continue;
    out[k] = typeof body[k] === 'string' ? body[k].slice(0, 200) : body[k];
  }
  return out;
}

const VERB = { POST: 'Created', PUT: 'Updated', PATCH: 'Updated', DELETE: 'Deleted' };

/** A readable one-line summary plus action key and target. */
function describe(method, path, body, before) {
  const name = (x) => (x && (x.name || x.title)) ? `"${x.name || x.title}"` : '';
  let m;
  if ((m = path.match(/^\/api\/admin\/reports\/([^/]+)\/resolve$/))) {
    return { action: 'report.resolve', targetType: 'report', targetId: m[1], summary: `Resolved report #${m[1]}: ${body && body.action ? body.action : ''}`.trim() };
  }
  if ((m = path.match(/^\/api\/admin\/users\/([^/]+)\/suspension$/))) {
    const who = name(before) || `#${m[1]}`;
    return method === 'DELETE'
      ? { action: 'user.unsuspend', targetType: 'user', targetId: m[1], summary: `Lifted suspension of user ${who}` }
      : { action: 'user.suspend', targetType: 'user', targetId: m[1], summary: `Suspended user ${who}` };
  }
  if ((m = path.match(/^\/api\/admin\/stories\/([^/]+)\/decide$/))) {
    const approve = body && body.decision === 'approve';
    return { action: approve ? 'story.approve' : 'story.reject', targetType: 'story', targetId: m[1], summary: `${approve ? 'Approved' : 'Rejected'} story #${m[1]}` };
  }
  if (path === '/api/admin/campaigns' && method === 'POST') return { action: 'campaign.create', targetType: 'campaign', summary: `Created donation campaign ${name(body)}`.trim() };
  if ((m = path.match(/^\/api\/admin\/campaigns\/([^/]+)$/))) {
    return method === 'DELETE'
      ? { action: 'campaign.delete', targetType: 'campaign', targetId: m[1], summary: `Deleted donation campaign #${m[1]}` }
      : { action: 'campaign.update', targetType: 'campaign', targetId: m[1], summary: `Updated donation campaign #${m[1]}${body && body.status ? ` (status → ${String(body.status).toUpperCase()})` : ''}` };
  }
  if ((m = path.match(/^\/api\/admin\/donations\/([^/]+)\/(confirm|cancel)$/))) {
    return { action: `donation.${m[2]}`, targetType: 'donation', targetId: m[1], summary: `${m[2] === 'confirm' ? 'Confirmed' : 'Cancelled'} donation #${m[1]}` };
  }
  if (path === '/api/admin/newsletters' && method === 'POST') return { action: 'newsletter.create', targetType: 'newsletter', summary: 'Created a newsletter draft' };
  if ((m = path.match(/^\/api\/admin\/newsletters\/([^/]+)(?:\/(send))?$/))) {
    if (m[2]) return { action: 'newsletter.send', targetType: 'newsletter', targetId: m[1], summary: `Sent newsletter #${m[1]} to members` };
    return method === 'DELETE'
      ? { action: 'newsletter.delete', targetType: 'newsletter', targetId: m[1], summary: `Deleted newsletter draft #${m[1]}` }
      : { action: 'newsletter.update', targetType: 'newsletter', targetId: m[1], summary: `Updated newsletter draft #${m[1]}` };
  }
  if (path === '/api/admin/surveys' && method === 'POST') {
    return { action: 'survey.create', targetType: 'survey', summary: `Created survey ${name(body)}`.trim() };
  }
  if ((m = path.match(/^\/api\/admin\/surveys\/([^/]+)(?:\/(open|close))?$/))) {
    const what = name(before) || `#${m[1]}`;
    if (m[2]) return { action: `survey.${m[2]}`, targetType: 'survey', targetId: m[1], summary: `${m[2] === 'open' ? 'Opened' : 'Closed'} survey ${what}` };
    return method === 'DELETE'
      ? { action: 'survey.delete', targetType: 'survey', targetId: m[1], summary: `Deleted survey ${what}` }
      : { action: 'survey.update', targetType: 'survey', targetId: m[1], summary: `Updated survey ${what}` };
  }
  if ((m = path.match(/^\/api\/admin\/verifications\/([^/]+)\/decide$/))) {
    const approve = body && body.decision === 'approve';
    return { action: approve ? 'verification.approve' : 'verification.reject', targetType: 'verification', targetId: m[1], summary: `${approve ? 'Approved' : 'Rejected'} verification request #${m[1]}` };
  }
  if ((m = path.match(/^\/api\/admin\/users\/([^/]+)\/verification$/))) {
    const who = name(before) || `#${m[1]}`;
    return method === 'DELETE'
      ? { action: 'user.unverify', targetType: 'user', targetId: m[1], summary: `Removed the verified mark of user ${who}` }
      : { action: 'user.verify', targetType: 'user', targetId: m[1], summary: `Verified user ${who}` };
  }
  if (path === '/api/admin/settings/verification') {
    const list = body && Array.isArray(body.schoolDomains) ? body.schoolDomains.join(', ') : '';
    return { action: 'settings.verification', summary: `Set school email domains: ${list || '(none)'}`.slice(0, 300) };
  }
  if ((m = path.match(/^\/api\/admin\/held\/([^/]+)\/decide$/))) {
    const approve = body && String(body.decision || '').toLowerCase() === 'approve';
    return { action: approve ? 'held.approve' : 'held.reject', targetType: 'held_content', targetId: m[1], summary: `${approve ? 'Approved' : 'Rejected'} held post #${m[1]}` };
  }
  if (path === '/api/admin/content-filter') {
    const n = body && Array.isArray(body.words) ? body.words.length : String((body && body.words) || '').split(/[\n,]/).filter((w) => w.trim()).length;
    return { action: 'settings.content_filter', summary: `Content filter ${body && body.enabled === false ? 'turned off' : 'on'}, ${n} extra word(s)` };
  }
  if (path === '/api/admin/mail-health/alerts') {
    return { action: 'settings.admin_alerts', summary: `Alert emails ${body && body.enabled === false ? 'turned off' : 'on'}` };
  }
  if (path === '/api/admin/mail-health/alerts/test') {
    return { action: 'mail.alert_test', summary: 'Sent a test alert email to admins' };
  }
  if ((m = path.match(/^\/api\/admin\/mail-health\/suppressions\/(.+)$/))) {
    return { action: 'mail.unsuppress', summary: `Allowed email to ${decodeURIComponent(m[1])} again`.slice(0, 300) };
  }
  if (path === '/api/admin/mail-health/weekly-report') {
    return { action: 'mail.weekly_report', summary: 'Sent the weekly report to admins' };
  }
  if (path === '/api/admin/verification-reminders') {
    return { action: 'mail.verification_reminders', summary: 'Sent email confirmation reminders to unconfirmed members' };
  }
  if (path === '/api/admin/branding') {
    const name = (body && String(body.name || '').replace(/\s+/g, ' ').trim()) || 'AlumniSphere';
    const logo = body && body.logo === null ? ', logo removed' : body && typeof body.logo === 'string' ? ', new logo' : '';
    return { action: 'settings.branding', summary: `Set the school branding: ${name}${logo}`.slice(0, 300) };
  }
  if (path === '/api/admin/settings/privacy') {
    const who = (body && String(body.controller || '').replace(/\s+/g, ' ').trim()) || '(none)';
    const mail = (body && String(body.contactEmail || '').trim().toLowerCase()) || '(none)';
    return { action: 'settings.privacy', summary: `Set the privacy notice contact: ${who}, ${mail}`.slice(0, 300) };
  }
  if (path === '/api/admin/invitations') return { action: 'invitation.send', targetType: 'invitation', summary: 'Sent invitations' };
  if ((m = path.match(/^\/api\/admin\/invitations\/([^/]+)\/resend$/))) {
    return { action: 'invitation.resend', targetType: 'invitation', targetId: m[1], summary: `Sent invitation #${m[1]} again` };
  }
  if ((m = path.match(/^\/api\/admin\/invitations\/([^/]+)$/)) && method === 'DELETE') {
    return { action: 'invitation.revoke', targetType: 'invitation', targetId: m[1], summary: `Withdrew invitation #${m[1]}` };
  }
  if ((m = path.match(/^\/api\/admin\/users\/([^/]+)\/2fa$/))) {
    return { action: 'user.mfa.reset', targetType: 'user', targetId: m[1], summary: `Turned off two-step sign-in of user ${name(before) || '#' + m[1]}` };
  }
  if (path === '/api/admin/digest/run') return { action: 'digest.run', summary: 'Sent the weekly summary' };
  if (path === '/api/admin/mail/test') return { action: 'mail.test', summary: 'Sent a test email' };
  if (path === '/api/admin/job-reminders') return { action: 'jobs.reminders', summary: 'Ran job deadline reminders' };
  if ((m = path.match(/^\/api\/alumni\/([^/]+)\/(avatar|extras)$/))) {
    const what = m[2] === 'avatar' ? 'photo' : 'links and experience';
    return { action: `alumni.${m[2]}`, targetType: 'alumni', targetId: m[1], summary: `${method === 'DELETE' ? 'Removed' : 'Updated'} ${what} of alumni profile ${name(before) || '#' + m[1]}` };
  }
  if ((m = path.match(/^\/api\/groups\/([^/]+)\/posts\/([^/]+)$/)) && method === 'DELETE') {
    return { action: 'group.post.delete', targetType: 'group', targetId: m[1], summary: `Deleted post #${m[2]} in group ${name(before) || '#' + m[1]}` };
  }
  if ((m = path.match(/^\/api\/(users|alumni|announcements|jobs|applications|events|groups)(?:\/([^/]+))?(\/.*)?$/))) {
    const [, coll, id, rest] = m;
    const label = LABEL[coll];
    const target = name(before) || name(body) || (id ? `#${id}` : '');
    let summary = `${VERB[method]} ${label}${target ? ' ' + target : ''}`;
    if (rest) summary = `${method} ${label} ${id ? '#' + id : ''} ${rest}`.replace(/\s+/g, ' ').trim();
    if (method !== 'DELETE' && body && coll === 'users' && body.role && before && String(before.role).toUpperCase() !== String(body.role).toUpperCase()) {
      summary += ` (role ${before.role} → ${String(body.role).toUpperCase()})`;
    }
    if (method !== 'DELETE' && body && body.status && (coll === 'jobs' || coll === 'applications')) summary += ` (status → ${String(body.status).toUpperCase()})`;
    return { action: `${label.replace(/ .*/, '')}.${method === 'POST' && !id ? 'create' : method === 'DELETE' ? 'delete' : 'update'}`, targetType: label.replace(/ .*/, ''), targetId: id || null, summary };
  }
  return { action: `${method.toLowerCase()} ${path}`.slice(0, 80), summary: `${method} ${path}` };
}

/** Look the target up before the change, so deletions still have a name. */
async function lookup(path) {
  const m = path.match(/^\/api\/(users|alumni|announcements|jobs|events|groups|admin\/users|admin\/surveys)\/([^/]+)/);
  if (!m) return null;
  try {
    if (m[1] === 'users' || m[1] === 'admin/users') return await require('../models/user.model').findById(m[2]);
    if (m[1] === 'alumni') return await require('../models/alumni.model').findById(m[2]);
    if (m[1] === 'announcements') return await require('../models/announcement.model').findById(m[2]);
    if (m[1] === 'jobs') return await require('../models/job-posting.model').findById(m[2]);
    if (m[1] === 'events') return await require('../models/event.model').findById(m[2]);
    if (m[1] === 'groups') return await require('../models/group.model').findById(m[2]);
    if (m[1] === 'admin/surveys') return await require('../models/survey.model').findById(m[2]);
  } catch (e) { /* best effort */ }
  return null;
}

async function auditMiddleware(req, res, next) {
  try {
    if (!MUTATING.has(req.method) || !req.user || String(req.user.role).toUpperCase() !== 'ADMIN') return next();
    const path = normalise(req.path);
    if (!path.startsWith('/api/') || PERSONAL.some((re) => re.test(path))) return next();
    const actor = { id: req.user.id, name: req.user.name };
    const body = pick(req.body);
    const before = await lookup(path);
    // Written before the response ends, so an admin page that reloads the log right after a
    // change already sees it (waits at most 2 s for the database, then answers anyway).
    const end = res.end;
    let written = false;
    res.end = function auditedEnd(...args) {
      if (written || res.statusCode >= 400) return end.apply(this, args);
      written = true;
      const d = describe(req.method, path, body, before);
      const write = Audit.add({
        actorUserId: actor.id, actorName: actor.name, action: d.action, targetType: d.targetType, targetId: d.targetId,
        summary: d.summary, details: body, ip: req.ip
      }).catch((err) => console.error('⚠️ Audit log write failed:', err.message));
      Promise.race([write, new Promise((r) => setTimeout(r, 2000).unref())]).finally(() => end.apply(this, args));
      return this;
    };
  } catch (err) {
    console.error('⚠️ Audit middleware:', err.message);
  }
  return next();
}

module.exports = { auditMiddleware, describe };
