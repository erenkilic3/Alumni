/**
 * Held content: posts the content filter caught. The submission is kept as it was sent
 * (kind + payload) and only published when an admin approves it.
 * PostgreSQL when connected, in-memory otherwise.
 *
 * kind: group_post | job | event | group
 * status: PENDING | APPROVED | REJECTED
 */
const db = require('../db');

const KINDS = ['group_post', 'job', 'event', 'group'];
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const str = (v) => (v === null || v === undefined ? null : String(v));

function mapRow(r) {
  if (!r) return null;
  let payload = r.payload;
  if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (_) { payload = {}; } }
  return {
    id: String(r.id),
    kind: r.kind,
    userId: str(r.user_id ?? r.userId),
    payload: payload || {},
    reason: r.reason,
    why: r.why || '',
    status: r.status,
    resultId: str(r.result_id ?? r.resultId),
    decidedBy: str(r.decided_by ?? r.decidedBy),
    decidedAt: iso(r.decided_at ?? r.decidedAt),
    createdAt: iso(r.created_at ?? r.createdAt)
  };
}

class HeldContentModel {
  constructor() { this.items = []; this.seq = 0; }

  async create({ kind, userId, payload, reason, why }) {
    if (!KINDS.includes(kind)) throw new Error('Unknown held content kind');
    if (db.isDbConnected) {
      const res = await db.query(
        'INSERT INTO held_content (kind, user_id, payload, reason, why) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [kind, String(userId), JSON.stringify(payload || {}), reason, why || '']
      );
      return mapRow(res.rows[0]);
    }
    const row = { id: String(++this.seq), kind, userId: String(userId), payload: JSON.parse(JSON.stringify(payload || {})), reason, why: why || '', status: 'PENDING', resultId: null, decidedBy: null, decidedAt: null, createdAt: new Date().toISOString() };
    this.items.push(row);
    return mapRow(row);
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM held_content WHERE id = $1', [String(id)]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((r) => r.id === String(id)));
  }

  /** status: PENDING | DONE | ALL; newest first. */
  async list({ status = 'PENDING', limit = 200 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 200, 1), 500);
    if (db.isDbConnected) {
      const where = status === 'PENDING' ? "WHERE status = 'PENDING'" : status === 'DONE' ? "WHERE status <> 'PENDING'" : '';
      const res = await db.query(`SELECT * FROM held_content ${where} ORDER BY created_at DESC, id DESC LIMIT ${max}`);
      return res.rows.map(mapRow);
    }
    return this.items
      .filter((r) => status === 'ALL' || (status === 'PENDING' ? r.status === 'PENDING' : r.status !== 'PENDING'))
      .sort((a, b) => Number(b.id) - Number(a.id)).slice(0, max).map(mapRow);
  }

  async countPending() {
    if (db.isDbConnected) {
      const res = await db.query("SELECT COUNT(*)::int AS n FROM held_content WHERE status = 'PENDING'");
      return res.rows[0].n;
    }
    return this.items.filter((r) => r.status === 'PENDING').length;
  }

  /** Mark a pending item decided. Returns null when it was already decided (race). */
  async decide(id, { status, adminId, resultId = null }) {
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE held_content SET status = $2, decided_by = $3, decided_at = NOW(), result_id = $4
         WHERE id = $1 AND status = 'PENDING' RETURNING *`,
        [String(id), status, str(adminId), str(resultId)]
      );
      return mapRow(res.rows[0]);
    }
    const row = this.items.find((r) => r.id === String(id) && r.status === 'PENDING');
    if (!row) return null;
    Object.assign(row, { status, decidedBy: str(adminId), decidedAt: new Date().toISOString(), resultId: str(resultId) });
    return mapRow(row);
  }

  /** Undo an approval whose publishing failed, so the admin can decide again. */
  async reopen(id) {
    if (db.isDbConnected) {
      await db.query("UPDATE held_content SET status = 'PENDING', decided_by = NULL, decided_at = NULL WHERE id = $1", [String(id)]);
      return;
    }
    const row = this.items.find((r) => r.id === String(id));
    if (row) Object.assign(row, { status: 'PENDING', decidedBy: null, decidedAt: null });
  }

  /** Remember what an approved item became (the new post, event, group or job id). */
  async setResult(id, resultId) {
    if (db.isDbConnected) {
      await db.query('UPDATE held_content SET result_id = $2 WHERE id = $1', [String(id), str(resultId)]);
      return;
    }
    const row = this.items.find((r) => r.id === String(id));
    if (row) row.resultId = str(resultId);
  }

  /** The member's own items (for the data export). */
  async forUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM held_content WHERE user_id = $1 ORDER BY id DESC', [String(userId)]);
      return res.rows.map(mapRow);
    }
    return this.items.filter((r) => r.userId === String(userId)).map(mapRow);
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM held_content WHERE user_id = $1', [String(userId)]);
      return;
    }
    this.items = this.items.filter((r) => r.userId !== String(userId));
  }
}

module.exports = new HeldContentModel();
module.exports.KINDS = KINDS;
