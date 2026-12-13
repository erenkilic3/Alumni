/**
 * Engagement reports for admins, and CSV exports.
 *
 * Every activity source is read as a list of timestamps (one query per source, or the
 * in-memory store), then counted for the chosen period, the period before it, and
 * week by week. The numbers are the same whichever store is in use.
 */
const db = require('../db');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const JobPostingModel = require('../models/job-posting.model');
const ApplicationModel = require('../models/application.model');
const ContactModel = require('../models/contact.model');
const Events = require('../models/event.model');
const Groups = require('../models/group.model');
const Mentorships = require('../models/mentorship.model');
const Referrals = require('../models/referral.model');
const Invitations = require('../models/invitation.model');

const DAY = 864e5;
const PERIODS = [7, 30, 90, 365];

// key → [SQL returning one timestamp column "t", in-memory list of timestamps]
const SOURCES = {
  members: ['SELECT created_at AS t FROM users', () => UserModel.users.map((u) => u.createdAt)],
  jobs: ['SELECT created_at AS t FROM job_postings', () => (JobPostingModel.jobs || []).map((j) => j.createdAt)],
  applications: ['SELECT created_at AS t FROM applications', () => (ApplicationModel.applications || []).map((a) => a.createdAt)],
  conversations: ['SELECT created_at AS t FROM contact_requests', () => ContactModel.items.map((c) => c.createdAt)],
  messages: ['SELECT created_at AS t FROM contact_replies', () => ContactModel.items.flatMap((c) => (c.replies || []).map((r) => r.createdAt))],
  events: ['SELECT created_at AS t FROM events', () => Events.events.map((e) => e.createdAt)],
  rsvps: ['SELECT created_at AS t FROM event_rsvps', () => Events.rsvps.map((r) => r.createdAt)],
  groupPosts: ['SELECT created_at AS t FROM group_posts', () => Groups.posts.map((p) => p.createdAt)],
  mentorshipRequests: ['SELECT created_at AS t FROM mentorships', () => Mentorships.items.map((m) => m.createdAt)],
  mentorshipsAccepted: [
    "SELECT responded_at AS t FROM mentorships WHERE status IN ('ACCEPTED', 'ENDED')",
    () => Mentorships.items.filter((m) => m.status === 'ACCEPTED' || m.status === 'ENDED').map((m) => m.respondedAt)
  ],
  referralRequests: ['SELECT created_at AS t FROM referrals', () => Referrals.items.map((r) => r.createdAt)],
  referralsReferred: ["SELECT decided_at AS t FROM referrals WHERE status = 'REFERRED'", () => Referrals.items.filter((r) => r.status === 'REFERRED').map((r) => r.decidedAt)],
  invitationsSent: ['SELECT created_at AS t FROM invitations', () => Invitations.items.map((i) => i.createdAt)],
  invitationsAccepted: ['SELECT accepted_at AS t FROM invitations', () => Invitations.items.map((i) => i.acceptedAt)]
};

async function timestamps(key) {
  const [sql, mem] = SOURCES[key];
  let raw;
  if (db.isDbConnected) {
    try { raw = (await db.query(sql)).rows.map((r) => r.t); } catch (err) { raw = []; }
  } else {
    raw = mem();
  }
  return raw.filter(Boolean).map((v) => new Date(v).getTime()).filter((n) => Number.isFinite(n));
}

const inRange = (list, from, to) => list.reduce((n, t) => n + (t >= from && t < to ? 1 : 0), 0);

/** Monday 00:00 (UTC) of the week containing `ms`. */
function weekStart(ms) {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

function topCounts(values, limit = 8) {
  const map = new Map();
  for (const raw of values) {
    const v = String(raw || '').trim();
    if (!v || v === 'Belirtilmedi') continue;
    const key = v.toLocaleLowerCase('tr');
    const cur = map.get(key) || { label: v, count: 0 };
    cur.count += 1;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

/**
 * @param {{ days?: number, now?: Date }} opts
 */
async function engagement({ days = 30, now = new Date() } = {}) {
  const period = PERIODS.includes(Number(days)) ? Number(days) : 30;
  const end = now.getTime();
  const from = end - period * DAY;
  const prevFrom = from - period * DAY;

  const keys = Object.keys(SOURCES);
  const lists = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await timestamps(k)])));
  const activity = {};
  for (const k of keys) {
    activity[k] = { current: inRange(lists[k], from, end + 1), previous: inRange(lists[k], prevFrom, from) };
  }

  // Weekly series for the last 12 weeks (or fewer for a short period).
  const weeks = Math.min(12, Math.max(4, Math.ceil(period / 7)));
  const firstWeek = weekStart(end) - (weeks - 1) * 7 * DAY;
  const series = [];
  for (let i = 0; i < weeks; i++) {
    const s = firstWeek + i * 7 * DAY;
    const e = s + 7 * DAY;
    series.push({
      week: new Date(s).toISOString().slice(0, 10),
      members: inRange(lists.members, s, e),
      applications: inRange(lists.applications, s, e),
      messages: inRange(lists.conversations, s, e) + inRange(lists.messages, s, e),
      groupPosts: inRange(lists.groupPosts, s, e)
    });
  }

  const [users, alumni, lastSeen] = await Promise.all([UserModel.findAll(), AlumniModel.findAll(), UserModel.lastSeenMap()]);
  const seenWithin = (ms) => [...lastSeen.values()].filter((v) => new Date(v).getTime() >= end - ms).length;
  const byRole = { ALUMNI: 0, STUDENT: 0, ADMIN: 0 };
  for (const u of users) byRole[String(u.role).toUpperCase()] = (byRole[String(u.role).toUpperCase()] || 0) + 1;
  const newByRole = { ALUMNI: 0, STUDENT: 0, ADMIN: 0 };
  for (const u of users) {
    const t = new Date(u.createdAt).getTime();
    if (t >= from && t <= end) newByRole[String(u.role).toUpperCase()] = (newByRole[String(u.role).toUpperCase()] || 0) + 1;
  }

  const groupActivity = [];
  if (db.isDbConnected) {
    const res = await db.query(
      `SELECT g.id, g.name, COUNT(p.id)::int AS n FROM member_groups g JOIN group_posts p ON p.group_id = g.id AND p.created_at >= $1
        GROUP BY g.id, g.name ORDER BY n DESC, g.name LIMIT 8`, [new Date(from)]
    ).catch(() => ({ rows: [] }));
    for (const r of res.rows) groupActivity.push({ label: r.name, count: r.n, id: String(r.id) });
  } else {
    const counts = new Map();
    for (const p of Groups.posts) if (new Date(p.createdAt).getTime() >= from) counts.set(p.groupId, (counts.get(p.groupId) || 0) + 1);
    for (const [gid, n] of counts) {
      const g = Groups.groups.find((x) => String(x.id) === String(gid));
      if (g) groupActivity.push({ label: g.name, count: n, id: String(gid) });
    }
    groupActivity.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).splice(8);
  }

  const invited = activity.invitationsSent.current;
  return {
    period,
    from: new Date(from).toISOString(),
    to: new Date(end).toISOString(),
    members: {
      total: users.length,
      byRole,
      newInPeriod: activity.members.current,
      newByRole,
      emailConfirmed: users.filter((u) => u.emailVerified === true).length,
      verifiedGraduates: users.filter((u) => u.verifiedAt).length,
      active7: seenWithin(7 * DAY),
      active30: seenWithin(30 * DAY),
      activeInPeriod: seenWithin(period * DAY),
      alumniProfiles: alumni.length,
      mentors: alumni.filter((a) => a.isMentor).length
    },
    activity,
    rates: {
      invitationAcceptance: invited ? Math.round((activity.invitationsAccepted.current / invited) * 100) : null,
      mentorshipAcceptance: activity.mentorshipRequests.current ? Math.round((activity.mentorshipsAccepted.current / activity.mentorshipRequests.current) * 100) : null,
      referralSuccess: activity.referralRequests.current ? Math.round((activity.referralsReferred.current / activity.referralRequests.current) * 100) : null
    },
    series,
    top: {
      departments: topCounts(alumni.map((a) => a.department)),
      classes: topCounts(alumni.map((a) => a.graduationYear)).sort((a, b) => Number(b.label) - Number(a.label)),
      companies: topCounts(alumni.map((a) => a.company)),
      cities: topCounts(alumni.map((a) => a.location)),
      groups: groupActivity
    }
  };
}

/* ------------------------------------------------------------------ CSV exports */

const iso = (v) => (v ? new Date(v).toISOString().replace('T', ' ').slice(0, 16) : '');

/** Rows and columns for one export. @returns {Promise<{ rows, columns, filename } | null>} */
async function exportData(kind) {
  if (kind === 'members') {
    const [users, alumni, lastSeen] = await Promise.all([UserModel.findAll(), AlumniModel.findAll(), UserModel.lastSeenMap()]);
    const profile = new Map(alumni.filter((a) => a.userId).map((a) => [String(a.userId), a]));
    return {
      filename: 'members',
      rows: users.map((u) => ({ ...u, profile: profile.get(String(u.id)) || {}, lastSeen: lastSeen.get(String(u.id)) })),
      columns: [
        ['id', 'id'], ['name', 'name'], ['email', 'email'], ['role', 'role'], ['department', 'department'],
        ['graduationYear', (r) => r.profile.graduationYear || ''], ['company', (r) => r.profile.company || ''], ['jobTitle', (r) => r.profile.role || ''],
        ['city', (r) => r.profile.location || ''], ['mentor', (r) => (r.profile.isMentor ? 'yes' : '')],
        ['emailConfirmed', (r) => (r.emailVerified ? 'yes' : 'no')], ['verifiedGraduate', (r) => (r.verifiedAt ? 'yes' : 'no')],
        ['joined', (r) => iso(r.createdAt)], ['lastSeen', (r) => iso(r.lastSeen)]
      ]
    };
  }
  if (kind === 'jobs') {
    const jobs = await JobPostingModel.findAll();
    const apps = await ApplicationModel.findAll().catch(() => []);
    const count = new Map();
    for (const a of apps || []) count.set(String(a.jobId), (count.get(String(a.jobId)) || 0) + 1);
    return {
      filename: 'jobs',
      rows: jobs,
      columns: [
        ['id', 'id'], ['title', 'title'], ['company', 'company'], ['location', 'location'], ['type', 'type'], ['status', 'status'],
        ['postedBy', 'postedBy'], ['deadline', 'deadline'], ['applications', (r) => count.get(String(r.id)) || 0], ['posted', (r) => iso(r.createdAt)]
      ]
    };
  }
  if (kind === 'applications') {
    const [apps, jobs] = await Promise.all([ApplicationModel.findAll(), JobPostingModel.findAll()]);
    const jobById = new Map(jobs.map((j) => [String(j.id), j]));
    return {
      filename: 'applications',
      rows: apps || [],
      columns: [
        ['id', 'id'], ['job', (r) => (jobById.get(String(r.jobId)) || {}).title || ''], ['company', (r) => (jobById.get(String(r.jobId)) || {}).company || ''],
        ['applicant', (r) => r.applicantName || r.name || ''], ['applicantEmail', (r) => r.applicantEmail || r.email || ''],
        ['status', 'status'], ['applied', (r) => iso(r.createdAt)], ['updated', (r) => iso(r.updatedAt)]
      ]
    };
  }
  if (kind === 'events') {
    const list = await Events.list({ when: 'all', limit: 200 }).catch(() => []);
    return {
      filename: 'events',
      rows: list,
      columns: [
        ['id', 'id'], ['title', 'title'], ['starts', (r) => iso(r.startsAt)], ['ends', (r) => iso(r.endsAt)], ['location', 'location'],
        ['online', (r) => (r.onlineUrl ? 'yes' : '')], ['group', (r) => r.groupName || ''], ['capacity', (r) => r.capacity || ''],
        ['going', (r) => r.goingCount], ['organiser', (r) => r.organizerName || '']
      ]
    };
  }
  if (kind === 'invitations') {
    const { invitations } = await Invitations.list({ status: 'all', limit: 5000 });
    return {
      filename: 'invitations',
      rows: invitations,
      columns: [
        ['name', 'name'], ['email', 'email'], ['role', 'role'], ['department', 'department'], ['graduationYear', 'graduationYear'],
        ['status', 'status'], ['emailStatus', 'emailStatus'], ['timesSent', 'sentCount'], ['invited', (r) => iso(r.createdAt)], ['joined', (r) => iso(r.acceptedAt)]
      ]
    };
  }
  return null;
}

const EXPORTS = ['members', 'jobs', 'applications', 'events', 'invitations'];

module.exports = { engagement, exportData, EXPORTS, PERIODS };
