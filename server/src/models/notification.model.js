/**
 * In-app notifications.
 *
 * Each row belongs to one member and carries a type plus a small data object; the
 * client turns these into sentences (so they can be shown in any language).
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const KEEP_PER_USER = 200; // older notifications are trimmed

// Delivery beyond the bell: open pages hear at once, subscribed browsers get a push.
// Required lazily so this model loads without them (and in scripts).
// Each member's preferences decide whether a notification goes in the bell, to their devices, or both.
const Prefs = require('./notification-prefs.model');

function deliver(userId, n, { inApp = true, push = true } = {}) {
  try {
    if (inApp) require('../services/realtime.service').publish(userId, { type: 'notification', notification: n });
    if (push) require('../services/push.service').notification(userId, n);
  } catch (err) { console.error('⚠️ Notification delivery failed:', err.message); }
}
async function deliverToEveryone(n, exceptUserId) {
  try {
    require('../services/realtime.service').publishToConnected({ type: 'notification' }, { exceptUserId });
    const excludeUserIds = await Prefs.optedOut(n.type, 'push');
    require('../services/push.service').notificationForEveryone(n, { exceptUserId, excludeUserIds });
  } catch (err) { console.error('⚠️ Notification delivery failed:', err.message); }
}

function mapRow(row) {
  if (!row) return null;
  let data = row.data || {};
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = {}; } }
  const createdAt = row.created_at || row.createdAt;
  return {
    id: String(row.id),
    type: row.type,
    data,
    link: row.link || null,
    read: Boolean(row.read_at || row.readAt),
    createdAt: createdAt instanceof Date ? createdAt.toISOString() : createdAt
  };
}

class NotificationModel {
  constructor() {
    this.items = [];
    this.seq = 0;
  }

  /** @returns {Promise<object|null>} */
  async create(userId, type, data = {}, link = null) {
    if (!userId || !type) return null;
    const [inApp, push] = await Promise.all([Prefs.allows(userId, type, 'inApp', data), Prefs.allows(userId, type, 'push', data)]);
    if (!inApp) {
      // Not kept in the bell; still pushed to their devices if they want that.
      if (push) deliver(userId, { id: null, type, data, link, read: false, createdAt: new Date().toISOString() }, { inApp: false });
      return null;
    }
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO notifications (user_id, type, data, link) VALUES ($1, $2, $3, $4)
         RETURNING id, type, data, link, read_at, created_at`,
        [String(userId), type, JSON.stringify(data), link]
      );
      await db.query(
        `DELETE FROM notifications WHERE user_id = $1 AND id NOT IN
           (SELECT id FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT ${KEEP_PER_USER})`,
        [String(userId)]
      ).catch(() => {});
      const created = mapRow(res.rows[0]);
      deliver(userId, created, { push });
      return created;
    }
    const item = { id: String(++this.seq), userId: String(userId), type, data, link, readAt: null, createdAt: new Date().toISOString() };
    this.items.push(item);
    const mine = this.items.filter((n) => n.userId === item.userId);
    if (mine.length > KEEP_PER_USER) {
      const drop = new Set(mine.slice(0, mine.length - KEEP_PER_USER));
      this.items = this.items.filter((n) => !drop.has(n));
    }
    const created = mapRow(item);
    deliver(item.userId, created, { push });
    return created;
  }

  /** One notification for every member except `exceptUserId`. @returns {Promise<number>} */
  async createForEveryone(type, data = {}, link = null, { exceptUserId = null } = {}) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO notifications (user_id, type, data, link)
         SELECT id, $1, $2, $3 FROM users WHERE ($4::text IS NULL OR id <> $4::text) AND NOT (id = ANY($5::text[]))`,
        [type, JSON.stringify(data), link, exceptUserId ? String(exceptUserId) : null, await Prefs.optedOut(type, 'inApp')]
      );
      deliverToEveryone({ type, data, link }, exceptUserId ? String(exceptUserId) : null);
      return res.rowCount;
    }
    const UserModel = require('./user.model');
    const users = await UserModel.findAll();
    let n = 0;
    for (const u of users) {
      if (exceptUserId && String(u.id) === String(exceptUserId)) continue;
      await this.create(u.id, type, data, link);
      n++;
    }
    return n;
  }

  async listForUser(userId, limit = 20) {
    const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT id, type, data, link, read_at, created_at FROM notifications
         WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT ${max}`,
        [String(userId)]
      );
      return res.rows.map(mapRow);
    }
    return this.items.filter((n) => n.userId === String(userId)).slice(-max).reverse().map(mapRow);
  }

  async unreadCount(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [String(userId)]);
      return res.rows[0].n;
    }
    return this.items.filter((n) => n.userId === String(userId) && !n.readAt).length;
  }

  /** Mark some (ids) or all of a member's notifications as read. */
  async markRead(userId, ids = null) {
    const list = Array.isArray(ids) ? ids.map(String).filter((x) => /^\d+$/.test(x)).slice(0, 100) : null;
    if (list && !list.length) return 0;
    if (db.isDbConnected) {
      const res = list
        ? await db.query('UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::bigint[])', [String(userId), list])
        : await db.query('UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL', [String(userId)]);
      return res.rowCount;
    }
    let n = 0;
    const now = new Date().toISOString();
    this.items.forEach((item) => {
      if (item.userId === String(userId) && !item.readAt && (!list || list.includes(item.id))) { item.readAt = now; n++; }
    });
    return n;
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM notifications WHERE user_id = $1', [String(userId)]);
      return;
    }
    this.items = this.items.filter((n) => n.userId !== String(userId));
  }
}

module.exports = new NotificationModel();
module.exports.NotificationModel = NotificationModel;
