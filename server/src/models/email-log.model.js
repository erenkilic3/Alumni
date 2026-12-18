/**
 * Email log and suppression list.
 *
 * email_log: every email the provider accepted, with its provider id. A background check
 * (services/mail-health.service.js) asks the provider what happened to each one and marks
 * the address suppressed when it bounced or the recipient marked it as spam.
 *
 * email_suppressions: addresses we no longer send to.
 *   bounce    → no email at all (the address does not exist or refuses mail)
 *   complaint → only emails the member asked for (password reset, confirmation)
 *
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const lower = (e) => String(e || '').trim().toLowerCase();

class EmailLogModel {
  constructor() { this.log = []; this.seq = 0; this.suppressed = new Map(); }

  async record({ provider, providerId, email, category }) {
    const row = { provider, providerId: providerId || null, email: lower(email), category: category || null };
    if (db.isDbConnected) {
      await db.query('INSERT INTO email_log (provider, provider_id, email, category) VALUES ($1,$2,$3,$4)',
        [row.provider, row.providerId, row.email, row.category]);
      return;
    }
    this.log.push({ id: String(++this.seq), ...row, status: 'sent', checks: 0, checkedAt: null, createdAt: new Date().toISOString() });
    if (this.log.length > 5000) this.log.splice(0, this.log.length - 5000);
  }

  /** How many emails went out since a time (all categories, or only these). */
  async countSince(since, categories) {
    const t = since instanceof Date ? since : new Date(since);
    if (db.isDbConnected) {
      const res = categories && categories.length
        ? await db.query('SELECT COUNT(*)::int AS n FROM email_log WHERE created_at >= $1 AND category = ANY($2)', [t, categories])
        : await db.query('SELECT COUNT(*)::int AS n FROM email_log WHERE created_at >= $1', [t]);
      return res.rows[0].n;
    }
    return this.log.filter((r) => new Date(r.createdAt) >= t && (!categories || !categories.length || categories.includes(r.category))).length;
  }

  /** When an email of this category last went to this address (or null). */
  async lastSent(email, category) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT MAX(created_at) AS at FROM email_log WHERE email = $1 AND category = $2', [lower(email), category]);
      return iso(res.rows[0] && res.rows[0].at);
    }
    const rows = this.log.filter((r) => r.email === lower(email) && r.category === category);
    return rows.length ? rows[rows.length - 1].createdAt : null;
  }

  /** Emails whose delivery isn't known yet: sent in the last two days, at least a minute ago. */
  async pendingChecks(limit = 40) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT id, provider, provider_id, email, checks FROM email_log
          WHERE status = 'sent' AND provider_id IS NOT NULL
            AND created_at BETWEEN NOW() - INTERVAL '2 days' AND NOW() - INTERVAL '1 minute'
            AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '10 minutes')
          ORDER BY checked_at NULLS FIRST, created_at LIMIT $1`, [limit]);
      return res.rows.map((r) => ({ id: String(r.id), provider: r.provider, providerId: r.provider_id, email: r.email, checks: r.checks }));
    }
    const now = Date.now();
    return this.log.filter((r) => r.status === 'sent' && r.providerId
      && now - new Date(r.createdAt) > 60e3 && now - new Date(r.createdAt) < 2 * 864e5
      && (!r.checkedAt || now - new Date(r.checkedAt) > 600e3)).slice(0, limit);
  }

  /** status: sent (still unknown) | delivered | bounced | complained | failed */
  async setStatus(id, status) {
    if (db.isDbConnected) {
      await db.query('UPDATE email_log SET status = $2, checks = checks + 1, checked_at = NOW() WHERE id = $1', [String(id), status]);
      return;
    }
    const r = this.log.find((x) => x.id === String(id));
    if (r) { r.status = status; r.checks += 1; r.checkedAt = new Date().toISOString(); }
  }

  /** Counts by status for the last N days. */
  async summary(days = 30) {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT status, COUNT(*)::int AS n FROM email_log WHERE created_at >= NOW() - ($1 || ' days')::interval GROUP BY status`, [String(days)]);
      return Object.fromEntries(res.rows.map((r) => [r.status, r.n]));
    }
    const since = Date.now() - days * 864e5;
    const out = {};
    this.log.filter((r) => new Date(r.createdAt) >= since).forEach((r) => { out[r.status] = (out[r.status] || 0) + 1; });
    return out;
  }

  // ---- suppressions ----

  async suppress(email, reason, detail = '') {
    const e = lower(email);
    if (!e) return;
    if (db.isDbConnected) {
      // A bounce outranks a complaint; never downgrade.
      await db.query(
        `INSERT INTO email_suppressions (email, reason, detail) VALUES ($1,$2,$3)
         ON CONFLICT (email) DO UPDATE SET reason = CASE WHEN email_suppressions.reason = 'bounce' THEN 'bounce' ELSE EXCLUDED.reason END,
           detail = EXCLUDED.detail, created_at = NOW()`, [e, reason, String(detail).slice(0, 500)]);
      return;
    }
    const prev = this.suppressed.get(e);
    this.suppressed.set(e, { email: e, reason: prev && prev.reason === 'bounce' ? 'bounce' : reason, detail: String(detail).slice(0, 500), createdAt: new Date().toISOString() });
  }

  async getSuppression(email) {
    const e = lower(email);
    if (!e) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT email, reason, detail, created_at FROM email_suppressions WHERE email = $1', [e]);
      const r = res.rows[0];
      return r ? { email: r.email, reason: r.reason, detail: r.detail || '', createdAt: iso(r.created_at) } : null;
    }
    return this.suppressed.get(e) || null;
  }

  async listSuppressions() {
    if (db.isDbConnected) {
      const res = await db.query('SELECT email, reason, detail, created_at FROM email_suppressions ORDER BY created_at DESC LIMIT 500');
      return res.rows.map((r) => ({ email: r.email, reason: r.reason, detail: r.detail || '', createdAt: iso(r.created_at) }));
    }
    return [...this.suppressed.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async unsuppress(email) {
    const e = lower(email);
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM email_suppressions WHERE email = $1', [e]);
      return res.rowCount > 0;
    }
    return this.suppressed.delete(e);
  }
}

module.exports = new EmailLogModel();
