/**
 * Mentorship requests: a member asks an alumni mentor for guidance; the mentor
 * accepts or declines; either side can end an active mentorship.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const OPEN = ['PENDING', 'ACCEPTED'];
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    mentorUserId: String(row.mentor_user_id ?? row.mentorUserId),
    menteeUserId: String(row.mentee_user_id ?? row.menteeUserId),
    alumniId: (row.alumni_id ?? row.alumniId) ? String(row.alumni_id ?? row.alumniId) : null,
    topic: row.topic || 'OTHER',
    message: row.message || '',
    status: row.status,
    note: row.note || '',
    conversationId: row.conversation_id ?? row.conversationId ?? null,
    createdAt: iso(row.created_at ?? row.createdAt),
    respondedAt: iso(row.responded_at ?? row.respondedAt),
    endedAt: iso(row.ended_at ?? row.endedAt)
  };
}

class MentorshipModel {
  constructor() {
    this.items = [];
    this.seq = 0;
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM mentorships WHERE id = $1', [String(id)]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((m) => m.id === String(id)));
  }

  /** The open (pending or accepted) mentorship between two members, if any. */
  async findOpen(mentorUserId, menteeUserId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT * FROM mentorships WHERE mentor_user_id = $1 AND mentee_user_id = $2 AND status IN ('PENDING', 'ACCEPTED') LIMIT 1`,
        [String(mentorUserId), String(menteeUserId)]
      );
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((m) => m.mentorUserId === String(mentorUserId) && m.menteeUserId === String(menteeUserId) && OPEN.includes(m.status)));
  }

  /** @returns {Promise<object|null>} null when an open request already exists */
  async create({ mentorUserId, menteeUserId, alumniId, topic, message }) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO mentorships (mentor_user_id, mentee_user_id, alumni_id, topic, message)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING *`,
        [String(mentorUserId), String(menteeUserId), alumniId ? String(alumniId) : null, topic, message]
      );
      return mapRow(res.rows[0]);
    }
    if (await this.findOpen(mentorUserId, menteeUserId)) return null;
    const item = {
      id: String(++this.seq), mentorUserId: String(mentorUserId), menteeUserId: String(menteeUserId),
      alumniId: alumniId ? String(alumniId) : null, topic, message, status: 'PENDING', note: '', conversationId: null,
      createdAt: new Date().toISOString(), respondedAt: null, endedAt: null
    };
    this.items.push(item);
    return mapRow(item);
  }

  /**
   * Move from one status to another; only succeeds if the current status is `from`
   * (so two clicks cannot both win). @returns {Promise<object|null>}
   */
  async transition(id, from, to, { note, conversationId } = {}) {
    const stamp = to === 'ENDED' ? 'ended_at' : 'responded_at';
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE mentorships SET status = $3, ${stamp} = NOW(),
           note = COALESCE($4, note), conversation_id = COALESCE($5, conversation_id)
         WHERE id = $1 AND status = $2 RETURNING *`,
        [String(id), from, to, note ?? null, conversationId ?? null]
      );
      return mapRow(res.rows[0]);
    }
    const m = this.items.find((x) => x.id === String(id) && x.status === from);
    if (!m) return null;
    m.status = to;
    m[to === 'ENDED' ? 'endedAt' : 'respondedAt'] = new Date().toISOString();
    if (note != null) m.note = note;
    if (conversationId != null) m.conversationId = conversationId;
    return mapRow(m);
  }

  /** Everything a member is part of, newest first: { asMentor, asMentee }. */
  async forUser(userId) {
    let rows;
    if (db.isDbConnected) {
      const res = await db.query(
        'SELECT * FROM mentorships WHERE mentor_user_id = $1 OR mentee_user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200',
        [String(userId)]
      );
      rows = res.rows.map(mapRow);
    } else {
      rows = this.items.filter((m) => m.mentorUserId === String(userId) || m.menteeUserId === String(userId)).slice().reverse().map(mapRow);
    }
    return {
      asMentor: rows.filter((m) => m.mentorUserId === String(userId)),
      asMentee: rows.filter((m) => m.menteeUserId === String(userId))
    };
  }

  async countPendingFor(mentorUserId) {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT COUNT(*)::int AS n FROM mentorships WHERE mentor_user_id = $1 AND status = 'PENDING'`, [String(mentorUserId)]);
      return res.rows[0].n;
    }
    return this.items.filter((m) => m.mentorUserId === String(mentorUserId) && m.status === 'PENDING').length;
  }

  /** How many requests a member sent in the last `hours`. */
  async recentRequestsBy(menteeUserId, hours = 24) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT COUNT(*)::int AS n FROM mentorships WHERE mentee_user_id = $1 AND created_at > NOW() - ($2 || ' hours')::interval`,
        [String(menteeUserId), String(hours)]
      );
      return res.rows[0].n;
    }
    const since = Date.now() - hours * 3600e3;
    return this.items.filter((m) => m.menteeUserId === String(menteeUserId) && new Date(m.createdAt).getTime() > since).length;
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM mentorships WHERE mentor_user_id = $1 OR mentee_user_id = $1', [String(userId)]);
      return res.rowCount;
    }
    const before = this.items.length;
    this.items = this.items.filter((m) => m.mentorUserId !== String(userId) && m.menteeUserId !== String(userId));
    return before - this.items.length;
  }
}

module.exports = new MentorshipModel();
module.exports.MentorshipModel = MentorshipModel;
