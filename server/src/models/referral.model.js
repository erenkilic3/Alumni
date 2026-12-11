/**
 * Referral requests: a member asks a graduate to refer them for a role at the
 * graduate's company. The graduate accepts (will refer), declines, or marks the
 * request as referred once they have passed it on; the requester can withdraw.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const OPEN = ['PENDING', 'ACCEPTED'];
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

function mapRow(row) {
  if (!row) return null;
  const pick = (snake, camel) => row[snake] ?? row[camel];
  const alumniId = pick('alumni_id', 'alumniId');
  const jobId = pick('job_id', 'jobId');
  return {
    id: String(row.id),
    requesterUserId: String(pick('requester_user_id', 'requesterUserId')),
    referrerUserId: String(pick('referrer_user_id', 'referrerUserId')),
    alumniId: alumniId ? String(alumniId) : null,
    jobId: jobId ? String(jobId) : null,
    company: row.company || '',
    jobTitle: pick('job_title', 'jobTitle') || '',
    jobUrl: pick('job_url', 'jobUrl') || '',
    message: row.message || '',
    status: row.status,
    note: row.note || '',
    createdAt: iso(pick('created_at', 'createdAt')),
    decidedAt: iso(pick('decided_at', 'decidedAt'))
  };
}

class ReferralModel {
  constructor() {
    this.items = [];
    this.seq = 0;
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM referrals WHERE id = $1', [String(id)]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((r) => r.id === String(id)));
  }

  /** An open request from this member to this graduate for the same role, if any. */
  async findOpen(referrerUserId, requesterUserId, jobTitle, company) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT * FROM referrals WHERE referrer_user_id = $1 AND requester_user_id = $2
           AND lower(job_title) = lower($3) AND lower(company) = lower($4) AND status IN ('PENDING', 'ACCEPTED') LIMIT 1`,
        [String(referrerUserId), String(requesterUserId), jobTitle, company]
      );
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((r) => r.referrerUserId === String(referrerUserId) && r.requesterUserId === String(requesterUserId)
      && same(r.jobTitle, jobTitle) && same(r.company, company) && OPEN.includes(r.status)));
  }

  /** Is there any open request between these two members (either direction)? Used for CV access. */
  async hasOpenFrom(requesterUserId, referrerUserId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT 1 FROM referrals WHERE requester_user_id = $1 AND referrer_user_id = $2 AND status IN ('PENDING', 'ACCEPTED', 'REFERRED') LIMIT 1`,
        [String(requesterUserId), String(referrerUserId)]
      );
      return res.rows.length > 0;
    }
    return this.items.some((r) => r.requesterUserId === String(requesterUserId) && r.referrerUserId === String(referrerUserId)
      && ['PENDING', 'ACCEPTED', 'REFERRED'].includes(r.status));
  }

  /** @returns {Promise<object|null>} null when an open request for the same role already exists */
  async create(data) {
    const row = {
      requesterUserId: String(data.requesterUserId), referrerUserId: String(data.referrerUserId),
      alumniId: data.alumniId ? String(data.alumniId) : null, jobId: data.jobId ? String(data.jobId) : null,
      company: data.company, jobTitle: data.jobTitle, jobUrl: data.jobUrl || '', message: data.message
    };
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO referrals (requester_user_id, referrer_user_id, alumni_id, job_id, company, job_title, job_url, message)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING *`,
        [row.requesterUserId, row.referrerUserId, row.alumniId, row.jobId, row.company, row.jobTitle, row.jobUrl || null, row.message]
      );
      return mapRow(res.rows[0]);
    }
    if (await this.findOpen(row.referrerUserId, row.requesterUserId, row.jobTitle, row.company)) return null;
    const item = { id: String(++this.seq), ...row, status: 'PENDING', note: '', createdAt: new Date().toISOString(), decidedAt: null };
    this.items.push(item);
    return mapRow(item);
  }

  /** Move between statuses only if the current status is one of `from`, so two clicks cannot both win. */
  async transition(id, from, to, { note } = {}) {
    const froms = [].concat(from);
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE referrals SET status = $3, decided_at = NOW(), note = COALESCE($4, note)
         WHERE id = $1 AND status = ANY($2::text[]) RETURNING *`,
        [String(id), froms, to, note || null]
      );
      return mapRow(res.rows[0]);
    }
    const r = this.items.find((x) => x.id === String(id) && froms.includes(x.status));
    if (!r) return null;
    r.status = to;
    r.decidedAt = new Date().toISOString();
    if (note) r.note = note;
    return mapRow(r);
  }

  /** Everything a member is part of, newest first: { received, sent }. */
  async forUser(userId) {
    let rows;
    if (db.isDbConnected) {
      const res = await db.query(
        'SELECT * FROM referrals WHERE referrer_user_id = $1 OR requester_user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200',
        [String(userId)]
      );
      rows = res.rows.map(mapRow);
    } else {
      rows = this.items.filter((r) => r.referrerUserId === String(userId) || r.requesterUserId === String(userId)).slice().reverse().map(mapRow);
    }
    return {
      received: rows.filter((r) => r.referrerUserId === String(userId)),
      sent: rows.filter((r) => r.requesterUserId === String(userId))
    };
  }

  async countPendingFor(referrerUserId) {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT COUNT(*)::int AS n FROM referrals WHERE referrer_user_id = $1 AND status = 'PENDING'`, [String(referrerUserId)]);
      return res.rows[0].n;
    }
    return this.items.filter((r) => r.referrerUserId === String(referrerUserId) && r.status === 'PENDING').length;
  }

  /** How many requests a member sent in the last `hours`. */
  async recentRequestsBy(requesterUserId, hours = 24) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT COUNT(*)::int AS n FROM referrals WHERE requester_user_id = $1 AND created_at > NOW() - ($2 || ' hours')::interval`,
        [String(requesterUserId), String(hours)]
      );
      return res.rows[0].n;
    }
    const since = Date.now() - hours * 3600e3;
    return this.items.filter((r) => r.requesterUserId === String(requesterUserId) && new Date(r.createdAt).getTime() > since).length;
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM referrals WHERE referrer_user_id = $1 OR requester_user_id = $1', [String(userId)]);
      return res.rowCount;
    }
    const before = this.items.length;
    this.items = this.items.filter((r) => r.referrerUserId !== String(userId) && r.requesterUserId !== String(userId));
    return before - this.items.length;
  }
}

module.exports = new ReferralModel();
module.exports.ReferralModel = ReferralModel;
