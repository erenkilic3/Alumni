/**
 * Contact requests: messages members send to alumni from the directory
 * ("Ask for advice" / "Connect"). Stored in PostgreSQL, with an in-memory
 * fallback for local development without a database.
 */

const crypto = require('crypto');
const db = require('../db');

function mapRow(row) {
  return {
    id: String(row.id),
    alumniId: String(row.alumni_id ?? row.alumniId),
    fromUserId: String(row.from_user_id ?? row.fromUserId),
    fromName: row.from_name ?? row.fromName,
    fromEmail: row.from_email ?? row.fromEmail,
    message: row.message,
    isRead: Boolean(row.is_read ?? row.isRead),
    createdAt: row.created_at ?? row.createdAt
  };
}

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
      createdAt: new Date().toISOString()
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
