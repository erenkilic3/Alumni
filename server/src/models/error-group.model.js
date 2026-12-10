/**
 * Grouped error reports (server 5xx and browser errors). One row per fingerprint
 * with a counter, so a noisy error can't flood the table.
 * PostgreSQL when connected, in-memory otherwise.
 */
const crypto = require('crypto');
const db = require('../db');

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));

/** Route with ids replaced, so /api/jobs/123 and /api/jobs/456 group together. */
function normaliseRoute(route) {
  return String(route || '')
    .split('?')[0]
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, '/:id')
    .replace(/\/(?:[A-Za-z_]+-)?\d[\w-]*(?=\/|$)/g, '/:id')
    .slice(0, 300);
}

/** Message with volatile parts (numbers, ids, quoted values) removed for grouping. */
function normaliseMessage(msg) {
  return String(msg || '').replace(/\d+/g, 'N').replace(/(["'`]).{0,80}?\1/g, '"…"').slice(0, 300);
}

function fingerprint({ source, method, route, message }) {
  return crypto.createHash('sha1').update([source, method || '', normaliseRoute(route), normaliseMessage(message)].join('|')).digest('hex');
}

function mapRow(r) {
  return {
    fingerprint: String(r.fingerprint).trim(),
    source: r.source,
    message: r.message,
    route: r.route,
    method: r.method,
    status: r.status,
    sampleStack: r.sample_stack ?? r.sampleStack ?? null,
    userAgent: r.user_agent ?? r.userAgent ?? null,
    count: Number(r.count),
    firstSeen: iso(r.first_seen ?? r.firstSeen),
    lastSeen: iso(r.last_seen ?? r.lastSeen),
    notifiedAt: iso(r.notified_at ?? r.notifiedAt),
    resolvedAt: iso(r.resolved_at ?? r.resolvedAt)
  };
}

class ErrorGroupModel {
  constructor() { this.items = new Map(); }

  /**
   * Record one occurrence.
   * @returns {Promise<{ group: object, isNew: boolean, reopened: boolean }>}
   */
  async record(e) {
    const fp = fingerprint(e);
    const row = {
      source: e.source, message: clip(e.message, 1000) || 'Unknown error', route: normaliseRoute(e.route), method: clip(e.method, 10),
      status: e.status || null, stack: clip(e.stack, 4000), ua: clip(e.userAgent, 300)
    };
    if (db.isDbConnected) {
      const before = await db.query('SELECT resolved_at FROM error_groups WHERE fingerprint = $1', [fp]);
      const res = await db.query(
        `INSERT INTO error_groups (fingerprint, source, message, route, method, status, sample_stack, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (fingerprint) DO UPDATE SET count = error_groups.count + 1, last_seen = NOW(), resolved_at = NULL,
           message = EXCLUDED.message, sample_stack = COALESCE(EXCLUDED.sample_stack, error_groups.sample_stack),
           user_agent = COALESCE(EXCLUDED.user_agent, error_groups.user_agent), status = EXCLUDED.status
         RETURNING *`,
        [fp, row.source, row.message, row.route, row.method, row.status, row.stack, row.ua]
      );
      const prev = before.rows[0];
      return { group: mapRow(res.rows[0]), isNew: !prev, reopened: Boolean(prev && prev.resolved_at) };
    }
    const now = new Date().toISOString();
    const prev = this.items.get(fp);
    if (prev) {
      const reopened = Boolean(prev.resolvedAt);
      Object.assign(prev, { count: prev.count + 1, lastSeen: now, resolvedAt: null, message: row.message, status: row.status, sampleStack: row.stack || prev.sampleStack, userAgent: row.ua || prev.userAgent });
      return { group: mapRow(prev), isNew: false, reopened };
    }
    const item = { fingerprint: fp, source: row.source, message: row.message, route: row.route, method: row.method, status: row.status, sampleStack: row.stack, userAgent: row.ua, count: 1, firstSeen: now, lastSeen: now, notifiedAt: null, resolvedAt: null };
    this.items.set(fp, item);
    return { group: mapRow(item), isNew: true, reopened: false };
  }

  async markNotified(fp) {
    if (db.isDbConnected) { await db.query('UPDATE error_groups SET notified_at = NOW() WHERE fingerprint = $1', [fp]); return; }
    const it = this.items.get(fp); if (it) it.notifiedAt = new Date().toISOString();
  }

  /** Open groups first (most recent first), then resolved ones. */
  async list({ limit = 50 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
    if (db.isDbConnected) {
      const res = await db.query(`SELECT * FROM error_groups ORDER BY (resolved_at IS NULL) DESC, last_seen DESC LIMIT ${lim}`);
      return res.rows.map(mapRow);
    }
    return [...this.items.values()].map(mapRow)
      .sort((a, b) => (Number(!a.resolvedAt) - Number(!b.resolvedAt)) * -1 || b.lastSeen.localeCompare(a.lastSeen))
      .slice(0, lim);
  }

  async summary() {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT COUNT(*) FILTER (WHERE resolved_at IS NULL)::int AS open,
        COUNT(*) FILTER (WHERE last_seen > NOW() - INTERVAL '24 hours')::int AS last24h FROM error_groups`);
      return res.rows[0];
    }
    const day = Date.now() - 24 * 3600 * 1000;
    const all = [...this.items.values()];
    return { open: all.filter((g) => !g.resolvedAt).length, last24h: all.filter((g) => Date.parse(g.lastSeen) > day).length };
  }

  async resolve(fp) {
    if (db.isDbConnected) {
      const res = await db.query('UPDATE error_groups SET resolved_at = NOW() WHERE fingerprint = $1 RETURNING fingerprint', [String(fp)]);
      return res.rows.length > 0;
    }
    const it = this.items.get(String(fp));
    if (!it) return false;
    it.resolvedAt = new Date().toISOString();
    return true;
  }
}

module.exports = new ErrorGroupModel();
module.exports.normaliseRoute = normaliseRoute;
module.exports.fingerprint = fingerprint;
