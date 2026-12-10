/**
 * Admin audit log. PostgreSQL when connected, in-memory otherwise (capped).
 */
const db = require('../db');

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const MEMORY_CAP = 2000;

function mapRow(r) {
  let details = r.details ?? null;
  if (typeof details === 'string') { try { details = JSON.parse(details); } catch (e) { details = null; } }
  return {
    id: String(r.id),
    actorUserId: r.actor_user_id ?? r.actorUserId ?? null,
    actorName: r.actor_name ?? r.actorName ?? '',
    action: r.action,
    targetType: r.target_type ?? r.targetType ?? null,
    targetId: r.target_id ?? r.targetId ?? null,
    summary: r.summary,
    details,
    ip: r.ip || null,
    createdAt: iso(r.created_at ?? r.createdAt)
  };
}

class AuditModel {
  constructor() { this.items = []; this.seq = 0; }

  async add(entry) {
    const e = {
      actorUserId: entry.actorUserId ? String(entry.actorUserId) : null,
      actorName: entry.actorName || '',
      action: String(entry.action).slice(0, 80),
      targetType: entry.targetType || null,
      targetId: entry.targetId ? String(entry.targetId).slice(0, 255) : null,
      summary: String(entry.summary || entry.action).slice(0, 500),
      details: entry.details && Object.keys(entry.details).length ? entry.details : null,
      ip: entry.ip ? String(entry.ip).slice(0, 64) : null
    };
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO audit_log (actor_user_id, actor_name, action, target_type, target_id, summary, details, ip)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [e.actorUserId, e.actorName, e.action, e.targetType, e.targetId, e.summary, e.details ? JSON.stringify(e.details) : null, e.ip]
      );
      return mapRow(res.rows[0]);
    }
    const row = { id: String(++this.seq), ...e, createdAt: new Date().toISOString() };
    this.items.push(row);
    if (this.items.length > MEMORY_CAP) this.items.shift();
    return mapRow(row);
  }

  /**
   * Newest first. `before` is the id of the last entry already shown (keyset pagination).
   * @returns {Promise<{ entries: object[], nextBefore: string|null }>}
   */
  async list({ limit = 50, before = null, actorUserId = null, q = '' } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const term = String(q || '').trim().toLowerCase().slice(0, 100);
    let rows;
    if (db.isDbConnected) {
      const where = [];
      const params = [];
      if (before && /^\d+$/.test(String(before))) { params.push(String(before)); where.push(`id < $${params.length}`); }
      if (actorUserId) { params.push(String(actorUserId)); where.push(`actor_user_id = $${params.length}`); }
      if (term) { params.push(`%${term}%`); where.push(`(LOWER(summary) LIKE $${params.length} OR LOWER(actor_name) LIKE $${params.length})`); }
      params.push(lim + 1);
      const res = await db.query(
        `SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT $${params.length}`,
        params
      );
      rows = res.rows.map(mapRow);
    } else {
      rows = this.items.slice().reverse()
        .filter((r) => !before || Number(r.id) < Number(before))
        .filter((r) => !actorUserId || r.actorUserId === String(actorUserId))
        .filter((r) => !term || r.summary.toLowerCase().includes(term) || r.actorName.toLowerCase().includes(term))
        .slice(0, lim + 1)
        .map(mapRow);
    }
    const more = rows.length > lim;
    const entries = rows.slice(0, lim);
    return { entries, nextBefore: more ? entries[entries.length - 1].id : null };
  }
}

module.exports = new AuditModel();
