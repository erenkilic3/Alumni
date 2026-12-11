/**
 * Browsers that asked for push notifications, one row per browser (endpoint).
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const MAX_PER_USER = 10;

function mapRow(row) {
  if (!row) return null;
  const at = (v) => (v instanceof Date ? v.toISOString() : v || null);
  return {
    id: String(row.id),
    userId: String(row.user_id || row.userId),
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    lang: row.lang || 'en',
    userAgent: row.user_agent || row.userAgent || null,
    createdAt: at(row.created_at || row.createdAt),
    lastSuccessAt: at(row.last_success_at || row.lastSuccessAt)
  };
}

class PushSubscriptionModel {
  constructor() { this.items = []; this.seq = 0; }

  /** Save (or move to this member) the subscription for one browser. */
  async upsert(userId, { endpoint, p256dh, auth, lang, userAgent }) {
    const uid = String(userId);
    const l = lang === 'tr' ? 'tr' : 'en';
    const ua = userAgent ? String(userAgent).slice(0, 300) : null;
    let saved;
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, lang, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth, lang = EXCLUDED.lang, user_agent = EXCLUDED.user_agent
         RETURNING *`,
        [uid, endpoint, p256dh, auth, l, ua]
      );
      saved = mapRow(res.rows[0]);
      // Keep the newest few per member.
      await db.query(
        `DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN
           (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT ${MAX_PER_USER})`,
        [uid]
      );
      return saved;
    }
    let item = this.items.find((s) => s.endpoint === endpoint);
    if (item) Object.assign(item, { userId: uid, p256dh, auth, lang: l, userAgent: ua });
    else {
      item = { id: String(++this.seq), userId: uid, endpoint, p256dh, auth, lang: l, userAgent: ua, createdAt: new Date().toISOString(), lastSuccessAt: null };
      this.items.push(item);
    }
    const mine = this.items.filter((s) => s.userId === uid);
    if (mine.length > MAX_PER_USER) {
      const drop = new Set(mine.slice(0, mine.length - MAX_PER_USER));
      this.items = this.items.filter((s) => !drop.has(s));
    }
    return mapRow(item);
  }

  async listForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC', [String(userId)]);
      return res.rows.map(mapRow);
    }
    return this.items.filter((s) => s.userId === String(userId)).map(mapRow).reverse();
  }

  /** Every subscription, optionally except one member's (for messages to everyone). */
  async listAll({ exceptUserId = null } = {}) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM push_subscriptions WHERE $1::text IS NULL OR user_id <> $1::text', [exceptUserId ? String(exceptUserId) : null]);
      return res.rows.map(mapRow);
    }
    return this.items.filter((s) => !exceptUserId || s.userId !== String(exceptUserId)).map(mapRow);
  }

  async removeEndpoint(endpoint, userId = null) {
    if (db.isDbConnected) {
      const res = userId
        ? await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, String(userId)])
        : await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
      return res.rowCount;
    }
    const before = this.items.length;
    this.items = this.items.filter((s) => !(s.endpoint === endpoint && (!userId || s.userId === String(userId))));
    return before - this.items.length;
  }

  async markSuccess(endpoint) {
    if (db.isDbConnected) {
      await db.query('UPDATE push_subscriptions SET last_success_at = NOW() WHERE endpoint = $1', [endpoint]);
      return;
    }
    const item = this.items.find((s) => s.endpoint === endpoint);
    if (item) item.lastSuccessAt = new Date().toISOString();
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM push_subscriptions WHERE user_id = $1', [String(userId)]);
      return res.rowCount;
    }
    const before = this.items.length;
    this.items = this.items.filter((s) => s.userId !== String(userId));
    return before - this.items.length;
  }

  async count() {
    if (db.isDbConnected) {
      const res = await db.query('SELECT COUNT(*)::int AS n FROM push_subscriptions');
      return res.rows[0].n;
    }
    return this.items.length;
  }
}

module.exports = new PushSubscriptionModel();
