/**
 * Sign-in security: the sessions a member is signed in with, and two-step sign-in (TOTP).
 *
 * Revoked session ids and "signed out everywhere" times are kept in memory as well, so
 * the check on every request needs no query; both are loaded again at startup.
 */
const crypto = require('crypto');
const db = require('../db');

const iso = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const TOUCH_EVERY_MS = 5 * 60 * 1000;

/* ------------------------------------------------------------------ sessions */

function mapSession(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId),
    method: row.method || 'password',
    ip: row.ip || '',
    userAgent: row.user_agent ?? row.userAgent ?? '',
    createdAt: iso(row.created_at ?? row.createdAt),
    lastSeenAt: iso(row.last_seen_at ?? row.lastSeenAt),
    expiresAt: iso(row.expires_at ?? row.expiresAt),
    revokedAt: iso(row.revoked_at ?? row.revokedAt)
  };
}

class SessionModel {
  constructor() {
    this.items = [];
    this.revoked = new Set();
    this.cutoffs = new Map(); // userId → ms: tokens issued before it are refused
    this.touched = new Map();
  }

  newId() {
    return crypto.randomBytes(16).toString('hex');
  }

  async create({ id, userId, method, ip, userAgent, expiresAt }) {
    const row = {
      id, userId: String(userId), method: method || 'password', ip: String(ip || '').slice(0, 64),
      userAgent: String(userAgent || '').slice(0, 400), createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(), expiresAt: new Date(expiresAt).toISOString(), revokedAt: null
    };
    if (db.isDbConnected) {
      await db.query(
        'INSERT INTO sessions (id, user_id, method, ip, user_agent, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [row.id, row.userId, row.method, row.ip, row.userAgent, row.expiresAt]
      );
    } else {
      this.items.push(row);
    }
    this.touched.set(id, Date.now());
    return row;
  }

  /** Note that the session was used (at most every five minutes, never awaited). */
  touch(id, ip) {
    if (!id) return;
    const now = Date.now();
    if (now - (this.touched.get(id) || 0) < TOUCH_EVERY_MS) return;
    this.touched.set(id, now);
    if (this.touched.size > 50000) this.touched.clear();
    const addr = String(ip || '').slice(0, 64);
    if (db.isDbConnected) {
      db.query('UPDATE sessions SET last_seen_at = NOW(), ip = COALESCE(NULLIF($2, \'\'), ip) WHERE id = $1', [id, addr]).catch(() => null);
      return;
    }
    const s = this.items.find((x) => x.id === id);
    if (s) { s.lastSeenAt = new Date(now).toISOString(); if (addr) s.ip = addr; }
  }

  isRevoked(id) {
    return Boolean(id && this.revoked.has(id));
  }

  /** Tokens issued before this time (ms) are refused. */
  cutoff(userId) {
    return this.cutoffs.get(String(userId)) || 0;
  }

  async listForUser(userId) {
    let rows;
    if (db.isDbConnected) {
      rows = (await db.query(
        'SELECT * FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW() ORDER BY last_seen_at DESC LIMIT 50',
        [String(userId)]
      )).rows.map(mapSession);
    } else {
      const now = Date.now();
      rows = this.items.filter((s) => s.userId === String(userId) && !s.revokedAt && new Date(s.expiresAt).getTime() > now)
        .map(mapSession).sort((a, b) => (a.lastSeenAt < b.lastSeenAt ? 1 : -1));
    }
    const cut = this.cutoff(userId);
    return rows.filter((s) => new Date(s.createdAt).getTime() >= cut - 1000);
  }

  async findById(id) {
    if (db.isDbConnected) return mapSession((await db.query('SELECT * FROM sessions WHERE id = $1', [String(id)])).rows[0]);
    return mapSession(this.items.find((s) => s.id === String(id)));
  }

  /** Sign one session out. @returns {Promise<boolean>} false when it isn't the member's */
  async revoke(id, userId) {
    const s = await this.findById(id);
    if (!s || (userId && s.userId !== String(userId))) return false;
    this.revoked.add(String(id));
    if (db.isDbConnected) await db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL', [String(id)]);
    else s && (this.items.find((x) => x.id === String(id)).revokedAt = new Date().toISOString());
    return true;
  }

  /**
   * Sign out every session of a member (also tokens from before sessions were recorded).
   * The caller issues a fresh token afterwards when the current device should stay signed in.
   */
  async revokeAll(userId) {
    const uid = String(userId);
    const now = Date.now();
    this.cutoffs.set(uid, now);
    if (db.isDbConnected) {
      const res = await db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id', [uid]);
      res.rows.forEach((r) => this.revoked.add(String(r.id)));
      await db.query(
        `INSERT INTO user_security (user_id, sessions_valid_after) VALUES ($1, to_timestamp($2 / 1000.0))
         ON CONFLICT (user_id) DO UPDATE SET sessions_valid_after = EXCLUDED.sessions_valid_after, updated_at = NOW()`,
        [uid, now]
      );
    } else {
      for (const s of this.items) {
        if (s.userId === uid && !s.revokedAt) { s.revokedAt = new Date(now).toISOString(); this.revoked.add(s.id); }
      }
    }
  }

  async deleteForUser(userId) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM sessions WHERE user_id = $1 RETURNING id', [uid]);
      res.rows.forEach((r) => this.revoked.add(String(r.id)));
    } else {
      this.items.filter((s) => s.userId === uid).forEach((s) => this.revoked.add(s.id));
      this.items = this.items.filter((s) => s.userId !== uid);
    }
    this.cutoffs.set(uid, Date.now());
  }

  async load() {
    const rev = await db.query("SELECT id FROM sessions WHERE revoked_at IS NOT NULL AND expires_at > NOW()");
    rev.rows.forEach((r) => this.revoked.add(String(r.id)));
    const cut = await db.query('SELECT user_id, sessions_valid_after FROM user_security WHERE sessions_valid_after IS NOT NULL');
    cut.rows.forEach((r) => this.cutoffs.set(String(r.user_id), new Date(r.sessions_valid_after).getTime()));
    await db.query("DELETE FROM sessions WHERE expires_at < NOW() - INTERVAL '1 day'").catch(() => null);
  }
}

/* ------------------------------------------------------------------ two-step sign-in */

class MfaModel {
  constructor() {
    this.items = new Map(); // userId → { secret, pending, enabledAt, recovery: [hash], lastStep }
  }

  async get(userId) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const r = (await db.query('SELECT * FROM user_security WHERE user_id = $1', [uid])).rows[0];
      if (!r) return { secret: null, pending: null, enabledAt: null, recovery: [], lastStep: null };
      return {
        secret: r.totp_secret, pending: r.totp_pending, enabledAt: iso(r.totp_enabled_at),
        recovery: Array.isArray(r.recovery) ? r.recovery : [], lastStep: r.last_step == null ? null : Number(r.last_step)
      };
    }
    const m = this.items.get(uid);
    return m ? { ...m, recovery: [...m.recovery] } : { secret: null, pending: null, enabledAt: null, recovery: [], lastStep: null };
  }

  async enabled(userId) {
    return Boolean((await this.get(userId)).enabledAt);
  }

  /** Which of these members have two-step sign-in on. @returns {Promise<Set<string>>} */
  async enabledAmong(userIds) {
    const ids = userIds.map(String);
    if (!ids.length) return new Set();
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id FROM user_security WHERE totp_enabled_at IS NOT NULL AND user_id = ANY($1)', [ids]);
      return new Set(res.rows.map((r) => String(r.user_id)));
    }
    return new Set(ids.filter((id) => this.items.get(id) && this.items.get(id).enabledAt));
  }

  async save(userId, change) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const cols = { secret: 'totp_secret', pending: 'totp_pending', enabledAt: 'totp_enabled_at', recovery: 'recovery', lastStep: 'last_step' };
      const keys = Object.keys(change).filter((k) => cols[k]);
      const values = keys.map((k) => (k === 'recovery' ? JSON.stringify(change[k]) : change[k]));
      await db.query(
        `INSERT INTO user_security (user_id, ${keys.map((k) => cols[k]).join(', ')}) VALUES ($1, ${keys.map((_, i) => '$' + (i + 2)).join(', ')})
         ON CONFLICT (user_id) DO UPDATE SET ${keys.map((k) => `${cols[k]} = EXCLUDED.${cols[k]}`).join(', ')}, updated_at = NOW()`,
        [uid, ...values]
      );
      return;
    }
    const cur = this.items.get(uid) || { secret: null, pending: null, enabledAt: null, recovery: [], lastStep: null };
    this.items.set(uid, { ...cur, ...change });
  }

  /**
   * Use a code once: refuses a step at or before the last one used. Atomic on PostgreSQL,
   * so the same code can't sign in twice even from two requests at the same moment.
   */
  async claimStep(userId, step) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const res = await db.query(
        'UPDATE user_security SET last_step = $2 WHERE user_id = $1 AND (last_step IS NULL OR last_step < $2) RETURNING user_id',
        [uid, step]
      );
      return res.rowCount === 1;
    }
    const cur = this.items.get(uid);
    if (!cur || (cur.lastStep != null && cur.lastStep >= step)) return false;
    cur.lastStep = step;
    return true;
  }

  /** Use a recovery code (each works once). */
  async claimRecovery(userId, hash) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE user_security SET recovery = recovery - $2::text, updated_at = NOW()
          WHERE user_id = $1 AND recovery ? $2::text RETURNING jsonb_array_length(recovery) AS left`,
        [uid, hash]
      );
      return res.rowCount === 1 ? { left: Number(res.rows[0].left) } : null;
    }
    const cur = this.items.get(uid);
    if (!cur || !cur.recovery.includes(hash)) return null;
    cur.recovery = cur.recovery.filter((h) => h !== hash);
    return { left: cur.recovery.length };
  }

  async disable(userId) {
    await this.save(userId, { secret: null, pending: null, enabledAt: null, recovery: [], lastStep: null });
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) await db.query('DELETE FROM user_security WHERE user_id = $1', [String(userId)]);
    else this.items.delete(String(userId));
  }
}

const Sessions = new SessionModel();
const Mfa = new MfaModel();

db.onConnect(() => Sessions.load());

module.exports = { Sessions, Mfa, SessionModel, MfaModel };
