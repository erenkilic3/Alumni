/**
 * Graduate verification requests: a member asks to be marked as a verified graduate
 * (or current student); an admin approves or rejects. PostgreSQL when connected,
 * in-memory otherwise.
 */
const db = require('../db');

const at = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id || row.userId),
    graduationYear: row.graduation_year != null ? Number(row.graduation_year) : (row.graduationYear != null ? Number(row.graduationYear) : null),
    department: row.department || null,
    studentNumber: row.student_number || row.studentNumber || null,
    note: row.note || null,
    status: row.status,
    decidedBy: row.decided_by || row.decidedBy || null,
    decidedAt: at(row.decided_at || row.decidedAt),
    decisionNote: row.decision_note || row.decisionNote || null,
    createdAt: at(row.created_at || row.createdAt),
    // joined from users when listing for admins
    name: row.name || undefined,
    email: row.email || undefined,
    role: row.role || undefined
  };
}

class VerificationModel {
  constructor() { this.items = []; this.seq = 0; }

  async create(userId, { graduationYear, department, studentNumber, note }) {
    const vals = [String(userId), graduationYear || null, department || null, studentNumber || null, note || null];
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO verification_requests (user_id, graduation_year, department, student_number, note)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`, vals);
      return mapRow(res.rows[0]);
    }
    const item = {
      id: String(++this.seq), userId: vals[0], graduationYear: vals[1], department: vals[2], studentNumber: vals[3], note: vals[4],
      status: 'pending', decidedBy: null, decidedAt: null, decisionNote: null, createdAt: new Date().toISOString()
    };
    this.items.push(item);
    return mapRow(item);
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM verification_requests WHERE id = $1', [String(id)]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((v) => v.id === String(id)));
  }

  async pendingFor(userId) {
    if (db.isDbConnected) {
      const res = await db.query("SELECT * FROM verification_requests WHERE user_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1", [String(userId)]);
      return mapRow(res.rows[0]);
    }
    return mapRow([...this.items].reverse().find((v) => v.userId === String(userId) && v.status === 'pending'));
  }

  async listForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM verification_requests WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [String(userId)]);
      return res.rows.map(mapRow);
    }
    return this.items.filter((v) => v.userId === String(userId)).reverse().map(mapRow);
  }

  /** Requests for the admin queue, newest first, with the member's name and email. */
  async list({ status = 'pending', limit = 100 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
    const st = ['pending', 'approved', 'rejected', 'all'].includes(status) ? status : 'pending';
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT v.*, u.name, u.email, u.role FROM verification_requests v JOIN users u ON u.id = v.user_id
         WHERE $1 = 'all' OR v.status = $1 ORDER BY v.created_at DESC, v.id DESC LIMIT ${max}`, [st]);
      return res.rows.map(mapRow);
    }
    const UserModel = require('./user.model');
    const out = [];
    for (const v of [...this.items].reverse()) {
      if (st !== 'all' && v.status !== st) continue;
      const u = await UserModel.findById(v.userId);
      if (!u) continue;
      out.push(mapRow({ ...v, name: u.name, email: u.email, role: u.role }));
      if (out.length >= max) break;
    }
    return out;
  }

  async countPending() {
    if (db.isDbConnected) {
      const res = await db.query("SELECT COUNT(*)::int AS n FROM verification_requests WHERE status = 'pending'");
      return res.rows[0].n;
    }
    return this.items.filter((v) => v.status === 'pending').length;
  }

  /** Approve or reject a pending request. Returns null if it was already decided. */
  async decide(id, { status, by, note }) {
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE verification_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4
         WHERE id = $1 AND status = 'pending' RETURNING *`,
        [String(id), status, by ? String(by) : null, note || null]
      );
      return mapRow(res.rows[0]);
    }
    const v = this.items.find((x) => x.id === String(id) && x.status === 'pending');
    if (!v) return null;
    Object.assign(v, { status, decidedBy: by ? String(by) : null, decidedAt: new Date().toISOString(), decisionNote: note || null });
    return mapRow(v);
  }

  /** Close any pending request for this member (they were verified another way). */
  async closePendingFor(userId, { by, note }) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE verification_requests SET status = 'approved', decided_by = $2, decided_at = NOW(), decision_note = $3
         WHERE user_id = $1 AND status = 'pending'`, [String(userId), by ? String(by) : null, note || null]);
      return;
    }
    this.items.filter((v) => v.userId === String(userId) && v.status === 'pending')
      .forEach((v) => Object.assign(v, { status: 'approved', decidedBy: by ? String(by) : null, decidedAt: new Date().toISOString(), decisionNote: note || null }));
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM verification_requests WHERE user_id = $1', [String(userId)]);
      return;
    }
    this.items = this.items.filter((v) => v.userId !== String(userId));
  }
}

module.exports = new VerificationModel();
