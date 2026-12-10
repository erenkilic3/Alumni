/**
 * Moderation data: reports members file about people or content, blocks between
 * members, and account suspensions. PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const str = (v) => (v === null || v === undefined ? null : String(v));

function mapReport(r) {
  if (!r) return null;
  return {
    id: String(r.id),
    reporterUserId: str(r.reporter_user_id ?? r.reporterUserId),
    targetType: r.target_type ?? r.targetType,
    targetId: String(r.target_id ?? r.targetId),
    targetUserId: str(r.target_user_id ?? r.targetUserId),
    targetLabel: r.target_label ?? r.targetLabel ?? '',
    reason: r.reason,
    details: r.details || '',
    status: r.status,
    resolution: r.resolution || null,
    adminNote: r.admin_note ?? r.adminNote ?? '',
    handledBy: str(r.handled_by ?? r.handledBy),
    handledAt: iso(r.handled_at ?? r.handledAt),
    createdAt: iso(r.created_at ?? r.createdAt)
  };
}

class ReportModel {
  constructor() { this.items = []; this.seq = 0; }

  /** @returns {Promise<{report: object, duplicate: boolean}>} */
  async create(data) {
    const open = await this.findOpenBy(data.reporterUserId, data.targetType, data.targetId);
    if (open) return { report: open, duplicate: true };
    if (db.isDbConnected) {
      try {
        const res = await db.query(
          `INSERT INTO reports (reporter_user_id, target_type, target_id, target_user_id, target_label, reason, details)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [String(data.reporterUserId), data.targetType, String(data.targetId), str(data.targetUserId), data.targetLabel || '', data.reason, data.details || '']
        );
        return { report: mapReport(res.rows[0]), duplicate: false };
      } catch (err) {
        if (err.code === '23505') return { report: await this.findOpenBy(data.reporterUserId, data.targetType, data.targetId), duplicate: true };
        throw err;
      }
    }
    const row = {
      id: String(++this.seq), reporterUserId: String(data.reporterUserId), targetType: data.targetType, targetId: String(data.targetId),
      targetUserId: str(data.targetUserId), targetLabel: data.targetLabel || '', reason: data.reason, details: data.details || '',
      status: 'OPEN', resolution: null, adminNote: '', handledBy: null, handledAt: null, createdAt: new Date().toISOString()
    };
    this.items.push(row);
    return { report: mapReport(row), duplicate: false };
  }

  async findOpenBy(reporterUserId, targetType, targetId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT * FROM reports WHERE reporter_user_id = $1 AND target_type = $2 AND target_id = $3 AND status = 'OPEN' LIMIT 1`,
        [String(reporterUserId), targetType, String(targetId)]
      );
      return mapReport(res.rows[0]);
    }
    return mapReport(this.items.find((r) => r.reporterUserId === String(reporterUserId) && r.targetType === targetType && r.targetId === String(targetId) && r.status === 'OPEN'));
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM reports WHERE id = $1', [String(id)]);
      return mapReport(res.rows[0]);
    }
    return mapReport(this.items.find((r) => r.id === String(id)));
  }

  /** Newest first. status: OPEN | CLOSED (resolved or dismissed) | ALL */
  async list({ status = 'OPEN', limit = 200 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 200, 1), 500);
    if (db.isDbConnected) {
      const where = status === 'OPEN' ? `WHERE status = 'OPEN'` : status === 'CLOSED' ? `WHERE status <> 'OPEN'` : '';
      const res = await db.query(`SELECT * FROM reports ${where} ORDER BY created_at DESC, id DESC LIMIT ${lim}`);
      return res.rows.map(mapReport);
    }
    return this.items
      .filter((r) => (status === 'OPEN' ? r.status === 'OPEN' : status === 'CLOSED' ? r.status !== 'OPEN' : true))
      .slice().reverse().slice(0, lim).map(mapReport);
  }

  async countOpen() {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT COUNT(*)::int AS n FROM reports WHERE status = 'OPEN'`);
      return res.rows[0].n;
    }
    return this.items.filter((r) => r.status === 'OPEN').length;
  }

  /** How many reports (any status) name this member, so admins can spot repeat offenders. */
  async countAgainst(userIds) {
    const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
    const out = {};
    if (!ids.length) return out;
    if (db.isDbConnected) {
      const res = await db.query('SELECT target_user_id AS id, COUNT(*)::int AS n FROM reports WHERE target_user_id = ANY($1) GROUP BY target_user_id', [ids]);
      for (const r of res.rows) out[r.id] = r.n;
      return out;
    }
    for (const r of this.items) if (r.targetUserId && ids.includes(r.targetUserId)) out[r.targetUserId] = (out[r.targetUserId] || 0) + 1;
    return out;
  }

  /** Close every open report about the same target in one go. */
  async close(report, { resolution, note, adminId }) {
    const status = resolution === 'dismissed' ? 'DISMISSED' : 'RESOLVED';
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE reports SET status = $1, resolution = $2, admin_note = $3, handled_by = $4, handled_at = NOW()
         WHERE target_type = $5 AND target_id = $6 AND status = 'OPEN' RETURNING id`,
        [status, resolution, note || '', String(adminId), report.targetType, report.targetId]
      );
      return res.rows.length;
    }
    let n = 0;
    for (const r of this.items) {
      if (r.targetType === report.targetType && r.targetId === report.targetId && r.status === 'OPEN') {
        Object.assign(r, { status, resolution, adminNote: note || '', handledBy: String(adminId), handledAt: new Date().toISOString() });
        n++;
      }
    }
    return n;
  }

  async byReporter(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM reports WHERE reporter_user_id = $1 ORDER BY created_at DESC', [String(userId)]);
      return res.rows.map(mapReport);
    }
    return this.items.filter((r) => r.reporterUserId === String(userId)).map(mapReport);
  }

  /** On account deletion: keep reports for the record but drop the link to the person. */
  async forgetUser(userId) {
    if (db.isDbConnected) return; // FKs use ON DELETE SET NULL
    for (const r of this.items) {
      if (r.reporterUserId === String(userId)) r.reporterUserId = null;
      if (r.targetUserId === String(userId)) r.targetUserId = null;
    }
  }
}

class BlockModel {
  constructor() { this.items = []; }

  async add(blocker, blocked) {
    if (db.isDbConnected) {
      await db.query('INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [String(blocker), String(blocked)]);
      return;
    }
    if (!this.items.some((b) => b.blocker === String(blocker) && b.blocked === String(blocked))) {
      this.items.push({ blocker: String(blocker), blocked: String(blocked), createdAt: new Date().toISOString() });
    }
  }

  async remove(blocker, blocked) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2', [String(blocker), String(blocked)]);
      return;
    }
    this.items = this.items.filter((b) => !(b.blocker === String(blocker) && b.blocked === String(blocked)));
  }

  /** People this member blocked, newest first: [{ userId, createdAt }] */
  async listBy(blocker) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT blocked_user_id, created_at FROM blocks WHERE blocker_user_id = $1 ORDER BY created_at DESC', [String(blocker)]);
      return res.rows.map((r) => ({ userId: String(r.blocked_user_id), createdAt: iso(r.created_at) }));
    }
    return this.items.filter((b) => b.blocker === String(blocker)).reverse().map((b) => ({ userId: b.blocked, createdAt: b.createdAt }));
  }

  async has(blocker, blocked) {
    if (!blocker || !blocked) return false;
    if (db.isDbConnected) {
      const res = await db.query('SELECT 1 FROM blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2', [String(blocker), String(blocked)]);
      return res.rows.length > 0;
    }
    return this.items.some((b) => b.blocker === String(blocker) && b.blocked === String(blocked));
  }

  /** True when either member blocked the other. */
  async between(a, b) {
    if (!a || !b) return false;
    return (await this.has(a, b)) || (await this.has(b, a));
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) return; // ON DELETE CASCADE
    this.items = this.items.filter((b) => b.blocker !== String(userId) && b.blocked !== String(userId));
  }
}

class SuspensionModel {
  constructor() { this.items = new Map(); }

  async get(userId) {
    if (!userId) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id, reason, by_user_id, created_at FROM suspensions WHERE user_id = $1', [String(userId)]);
      const r = res.rows[0];
      return r ? { userId: String(r.user_id), reason: r.reason || '', byUserId: str(r.by_user_id), createdAt: iso(r.created_at) } : null;
    }
    return this.items.get(String(userId)) || null;
  }

  async isSuspended(userId) { return Boolean(await this.get(userId)); }

  async suspend(userId, { reason, byUserId }) {
    if (db.isDbConnected) {
      await db.query(
        `INSERT INTO suspensions (user_id, reason, by_user_id) VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET reason = EXCLUDED.reason, by_user_id = EXCLUDED.by_user_id`,
        [String(userId), reason || '', str(byUserId)]
      );
    } else {
      this.items.set(String(userId), { userId: String(userId), reason: reason || '', byUserId: str(byUserId), createdAt: new Date().toISOString() });
    }
    return this.get(userId);
  }

  async lift(userId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM suspensions WHERE user_id = $1', [String(userId)]);
      return;
    }
    this.items.delete(String(userId));
  }

  /** userId -> suspension, for the admin users table. */
  async all() {
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id, reason, created_at FROM suspensions');
      return Object.fromEntries(res.rows.map((r) => [String(r.user_id), { reason: r.reason || '', createdAt: iso(r.created_at) }]));
    }
    return Object.fromEntries([...this.items.values()].map((s) => [s.userId, { reason: s.reason, createdAt: s.createdAt }]));
  }
}

module.exports = {
  Reports: new ReportModel(),
  Blocks: new BlockModel(),
  Suspensions: new SuspensionModel()
};
