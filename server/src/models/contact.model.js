/**
 * Contact requests: messages members send to alumni from the directory
 * ("Ask for advice" / "Connect"). Stored in PostgreSQL, with an in-memory
 * fallback for local development without a database.
 */

const crypto = require('crypto');
const db = require('../db');

const toIso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapRow(row) {
  return {
    id: String(row.id),
    alumniId: String(row.alumni_id ?? row.alumniId),
    fromUserId: String(row.from_user_id ?? row.fromUserId),
    fromName: row.from_name ?? row.fromName,
    fromEmail: row.from_email ?? row.fromEmail,
    message: row.message,
    isRead: Boolean(row.is_read ?? row.isRead),
    senderUnread: Boolean(row.sender_unread ?? row.senderUnread),
    ownerReadAt: toIso(row.owner_read_at ?? row.ownerReadAt),
    senderReadAt: toIso(row.sender_read_at ?? row.senderReadAt),
    createdAt: row.created_at ?? row.createdAt,
    lastMessageAt: row.last_message_at ?? row.lastMessageAt ?? row.created_at ?? row.createdAt
  };
}

const newId = (prefix) => prefix + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

class ContactModel {
  constructor() {
    this.items = [];
  }

  async create({ alumniId, fromUserId, fromName, fromEmail, message }) {
    const record = {
      id: 'msg_' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'),
      alumniId: String(alumniId),
      fromUserId: String(fromUserId),
      fromName,
      fromEmail,
      message,
      isRead: false,
      senderUnread: false,
      replies: [],
      createdAt: new Date().toISOString(),
      lastMessageAt: new Date().toISOString()
    };
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO contact_requests (id, alumni_id, from_user_id, from_name, from_email, message)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [record.id, record.alumniId, record.fromUserId, fromName, fromEmail, message]
      );
      return mapRow(res.rows[0]);
    }
    this.items.unshift(record);
    return record;
  }

  /** Messages sent to any alumni profile owned by `userId`. */
  async findForOwner(userId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT c.* FROM contact_requests c
         JOIN alumni a ON a.id = c.alumni_id
         WHERE a.user_id = $1
         ORDER BY c.created_at DESC
         LIMIT 200`,
        [String(userId)]
      );
      return res.rows.map(mapRow);
    }
    const AlumniModel = require('./alumni.model');
    const profile = await AlumniModel.findByUserId(userId);
    if (!profile) return [];
    return this.items.filter((m) => m.alumniId === String(profile.id));
  }

  async findById(id) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM contact_requests WHERE id = $1', [String(id)]);
      return res.rows[0] ? mapRow(res.rows[0]) : null;
    }
    return this.items.find((m) => m.id === String(id)) || null;
  }

  async markRead(id, isRead = true) {
    if (db.isDbConnected) {
      const res = await db.query('UPDATE contact_requests SET is_read = $2 WHERE id = $1 RETURNING *', [String(id), Boolean(isRead)]);
      return res.rows[0] ? mapRow(res.rows[0]) : null;
    }
    const item = this.items.find((m) => m.id === String(id));
    if (item) item.isRead = Boolean(isRead);
    return item || null;
  }

  async delete(id) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM contact_requests WHERE id = $1', [String(id)]);
      return res.rowCount > 0;
    }
    const before = this.items.length;
    this.items = this.items.filter((m) => m.id !== String(id));
    return this.items.length < before;
  }

  /* ------------------------------------------------------------ conversations */

  /** The existing conversation between a member and an alumni profile, if any. */
  async findThreadBetween(fromUserId, alumniId) {
    if (db.isDbConnected) {
      const res = await db.query(
        'SELECT * FROM contact_requests WHERE from_user_id = $1 AND alumni_id = $2 ORDER BY created_at DESC LIMIT 1',
        [String(fromUserId), String(alumniId)]
      );
      return res.rows[0] ? mapRow(res.rows[0]) : null;
    }
    return this.items.find((m) => m.fromUserId === String(fromUserId) && m.alumniId === String(alumniId)) || null;
  }

  /**
   * Every conversation `userId` takes part in — as the alumni who was contacted
   * (owner) or as the member who started it — newest activity first.
   */
  async findThreadsForUser(userId) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT c.*, a.name AS alumni_name, a.user_id AS owner_user_id,
                COALESCE(r.body, c.message) AS last_body,
                COALESCE(r.from_user_id, c.from_user_id) AS last_from_user_id,
                COALESCE(r.created_at, c.created_at) AS last_at
         FROM contact_requests c
         JOIN alumni a ON a.id = c.alumni_id
         LEFT JOIN LATERAL (
           SELECT body, from_user_id, created_at FROM contact_replies
           WHERE contact_id = c.id ORDER BY created_at DESC LIMIT 1
         ) r ON TRUE
         WHERE a.user_id = $1 OR c.from_user_id = $1
         ORDER BY last_at DESC
         LIMIT 200`,
        [uid]
      );
      return res.rows.map((row) => ({
        ...mapRow(row),
        alumniName: row.alumni_name,
        ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
        lastBody: row.last_body,
        lastFromUserId: String(row.last_from_user_id),
        lastMessageAt: row.last_at
      }));
    }
    const AlumniModel = require('./alumni.model');
    const out = [];
    for (const m of this.items) {
      const alumni = await AlumniModel.findById(m.alumniId);
      const ownerUserId = alumni && alumni.userId ? String(alumni.userId) : null;
      if (ownerUserId !== uid && m.fromUserId !== uid) continue;
      const last = (m.replies || [])[m.replies.length - 1];
      out.push({
        ...m,
        alumniName: alumni ? alumni.name : 'Alumni',
        ownerUserId,
        lastBody: last ? last.body : m.message,
        lastFromUserId: last ? last.fromUserId : m.fromUserId,
        lastMessageAt: last ? last.createdAt : m.createdAt
      });
    }
    return out.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  }

  /** Messages in a conversation, oldest first; the opening message comes first. */
  async findReplies(contactId) {
    if (db.isDbConnected) {
      const res = await db.query(
        'SELECT id, from_user_id, body, created_at FROM contact_replies WHERE contact_id = $1 ORDER BY created_at ASC',
        [String(contactId)]
      );
      return res.rows.map((r) => ({ id: r.id, fromUserId: String(r.from_user_id), body: r.body, createdAt: r.created_at }));
    }
    const item = this.items.find((m) => m.id === String(contactId));
    return item ? [...(item.replies || [])] : [];
  }

  /** Add a reply and flag the conversation as unread for the other side. */
  async addReply(contactId, fromUserId, body, { fromOwner }) {
    const reply = { id: newId('rep_'), fromUserId: String(fromUserId), body, createdAt: new Date().toISOString() };
    if (db.isDbConnected) {
      const res = await db.query(
        'INSERT INTO contact_replies (id, contact_id, from_user_id, body) VALUES ($1, $2, $3, $4) RETURNING created_at',
        [reply.id, String(contactId), reply.fromUserId, body]
      );
      reply.createdAt = res.rows[0].created_at;
      await db.query(
        fromOwner
          ? 'UPDATE contact_requests SET sender_unread = TRUE, last_message_at = NOW() WHERE id = $1'
          : 'UPDATE contact_requests SET is_read = FALSE, last_message_at = NOW() WHERE id = $1',
        [String(contactId)]
      );
      return reply;
    }
    const item = this.items.find((m) => m.id === String(contactId));
    if (!item) return null;
    item.replies = item.replies || [];
    item.replies.push(reply);
    if (fromOwner) item.senderUnread = true; else item.isRead = false;
    item.lastMessageAt = reply.createdAt;
    return reply;
  }

  /**
   * Mark a conversation read for one side and remember when (for "Seen").
   * @returns {Promise<boolean>} true when it was unread for that side
   */
  async markReadFor(contactId, { asOwner }) {
    if (db.isDbConnected) {
      const res = await db.query(
        asOwner
          ? 'UPDATE contact_requests SET is_read = TRUE, owner_read_at = NOW() WHERE id = $1 AND (is_read = FALSE OR owner_read_at IS NULL)'
          : 'UPDATE contact_requests SET sender_unread = FALSE, sender_read_at = NOW() WHERE id = $1 AND (sender_unread = TRUE OR sender_read_at IS NULL)',
        [String(contactId)]
      );
      return res.rowCount > 0;
    }
    const item = this.items.find((m) => m.id === String(contactId));
    if (!item) return false;
    const now = new Date().toISOString();
    if (asOwner) {
      const changed = !item.isRead || !item.ownerReadAt;
      item.isRead = true;
      if (changed) item.ownerReadAt = now;
      return changed;
    }
    const changed = item.senderUnread || !item.senderReadAt;
    item.senderUnread = false;
    if (changed) item.senderReadAt = now;
    return changed;
  }

  /** Number of conversations with something new for `userId`. */
  async unreadCount(userId) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT COUNT(*)::int AS n FROM contact_requests c JOIN alumni a ON a.id = c.alumni_id
         WHERE (a.user_id = $1 AND c.is_read = FALSE) OR (c.from_user_id = $1 AND c.sender_unread = TRUE)`,
        [uid]
      );
      return res.rows[0].n;
    }
    const threads = await this.findThreadsForUser(uid);
    return threads.filter((t) => (t.ownerUserId === uid ? !t.isRead : t.senderUnread)).length;
  }

  /** Has `fromUserId` already messaged this alumni in the last `hours` hours? */
  async recentlySent(fromUserId, alumniId, hours = 24) {
    const since = Date.now() - hours * 3600 * 1000;
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT 1 FROM contact_requests WHERE from_user_id = $1 AND alumni_id = $2 AND created_at > $3 LIMIT 1`,
        [String(fromUserId), String(alumniId), new Date(since)]
      );
      return res.rowCount > 0;
    }
    return this.items.some((m) => m.fromUserId === String(fromUserId) && m.alumniId === String(alumniId) && new Date(m.createdAt).getTime() > since);
  }
}

module.exports = new ContactModel();
module.exports.ContactModel = ContactModel;
