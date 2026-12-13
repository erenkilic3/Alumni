/**
 * Invitations: an admin invites someone by email (one by one or from a CSV import).
 * The link carries a random token; only its SHA-256 hash is stored. An invitation is
 * open until it is accepted, revoked or expires; sending again issues a new token.
 * PostgreSQL when connected, in-memory otherwise.
 */
const crypto = require('crypto');
const db = require('../db');

const TTL_DAYS = 14;
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const expiry = () => new Date(Date.now() + TTL_DAYS * 864e5);

function statusOf(r) {
  if (r.acceptedAt) return 'accepted';
  if (r.revokedAt) return 'revoked';
  if (new Date(r.expiresAt).getTime() < Date.now()) return 'expired';
  return 'pending';
}

function mapRow(row) {
  if (!row) return null;
  const pick = (snake, camel) => (row[snake] !== undefined ? row[snake] : row[camel]);
  const out = {
    id: String(row.id),
    email: row.email,
    name: row.name,
    role: row.role,
    department: row.department || '',
    graduationYear: pick('graduation_year', 'graduationYear') ? Number(pick('graduation_year', 'graduationYear')) : null,
    company: row.company || '',
    jobTitle: pick('job_title', 'jobTitle') || '',
    batchId: pick('batch_id', 'batchId') || null,
    invitedBy: pick('invited_by', 'invitedBy') || null,
    emailStatus: pick('email_status', 'emailStatus') || null,
    sentCount: Number(pick('sent_count', 'sentCount') || 1),
    createdAt: iso(pick('created_at', 'createdAt')),
    lastSentAt: iso(pick('last_sent_at', 'lastSentAt')),
    expiresAt: iso(pick('expires_at', 'expiresAt')),
    acceptedAt: iso(pick('accepted_at', 'acceptedAt')),
    acceptedUserId: pick('accepted_user_id', 'acceptedUserId') ? String(pick('accepted_user_id', 'acceptedUserId')) : null,
    revokedAt: iso(pick('revoked_at', 'revokedAt'))
  };
  out.status = statusOf(out);
  return out;
}

class InvitationModel {
  constructor() {
    this.items = [];
    this.seq = 0;
  }

  /** The open (not accepted, not revoked) invitation for an address, expired or not. */
  async findOpenByEmail(email) {
    const e = String(email).trim().toLowerCase();
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM invitations WHERE lower(email) = $1 AND accepted_at IS NULL AND revoked_at IS NULL LIMIT 1', [e]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((r) => r.email.toLowerCase() === e && !r.acceptedAt && !r.revokedAt));
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM invitations WHERE id = $1', [String(id)]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((r) => r.id === String(id)));
  }

  /** A pending invitation for a link token, or null (unknown, used, revoked or expired). */
  async findByToken(token) {
    if (!token || String(token).length < 20) return null;
    const h = hash(token);
    let row;
    if (db.isDbConnected) {
      row = mapRow((await db.query('SELECT * FROM invitations WHERE token_hash = $1', [h])).rows[0]);
    } else {
      row = mapRow(this.items.find((r) => r.tokenHash === h));
    }
    return row && row.status === 'pending' ? row : null;
  }

  /**
   * Create an invitation, or refresh the open one for the same address (new token,
   * new expiry, updated details). @returns {{ invitation, token, refreshed }}
   */
  async upsert(data, invitedBy, batchId = null) {
    const token = newToken();
    const fields = {
      email: String(data.email).trim().toLowerCase(), name: data.name, role: data.role,
      department: data.department || null, graduationYear: data.graduationYear || null,
      company: data.company || null, jobTitle: data.jobTitle || null
    };
    const open = await this.findOpenByEmail(fields.email);
    if (open) {
      const updated = await this.refresh(open.id, token, fields);
      return { invitation: updated, token, refreshed: true };
    }
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO invitations (email, name, role, department, graduation_year, company, job_title, token_hash, batch_id, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
        [fields.email, fields.name, fields.role, fields.department, fields.graduationYear, fields.company, fields.jobTitle,
          hash(token), batchId, invitedBy ? String(invitedBy) : null, expiry()]
      );
      return { invitation: mapRow(res.rows[0]), token, refreshed: false };
    }
    const now = new Date().toISOString();
    const item = {
      id: String(++this.seq), ...fields, tokenHash: hash(token), batchId, invitedBy: invitedBy ? String(invitedBy) : null,
      emailStatus: null, sentCount: 1, createdAt: now, lastSentAt: now, expiresAt: expiry().toISOString(),
      acceptedAt: null, acceptedUserId: null, revokedAt: null
    };
    this.items.push(item);
    return { invitation: mapRow(item), token, refreshed: false };
  }

  /** New token and expiry for an open invitation (and optionally new details). */
  async refresh(id, token, fields = null) {
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE invitations SET token_hash = $2, expires_at = $3, last_sent_at = NOW(), sent_count = sent_count + 1,
           name = COALESCE($4, name), role = COALESCE($5, role), department = COALESCE($6, department),
           graduation_year = COALESCE($7, graduation_year), company = COALESCE($8, company), job_title = COALESCE($9, job_title)
         WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING *`,
        [String(id), hash(token), expiry(), fields && fields.name, fields && fields.role, fields && fields.department,
          fields && fields.graduationYear, fields && fields.company, fields && fields.jobTitle]
      );
      return mapRow(res.rows[0]);
    }
    const r = this.items.find((x) => x.id === String(id) && !x.acceptedAt && !x.revokedAt);
    if (!r) return null;
    Object.assign(r, { tokenHash: hash(token), expiresAt: expiry().toISOString(), lastSentAt: new Date().toISOString(), sentCount: r.sentCount + 1 });
    if (fields) for (const [k, v] of Object.entries(fields)) if (v != null && k !== 'email') r[k] = v;
    return mapRow(r);
  }

  async setEmailStatus(id, status) {
    if (db.isDbConnected) {
      await db.query('UPDATE invitations SET email_status = $2 WHERE id = $1', [String(id), String(status).slice(0, 20)]);
      return;
    }
    const r = this.items.find((x) => x.id === String(id));
    if (r) r.emailStatus = String(status).slice(0, 20);
  }

  /** Mark accepted; only once. @returns the invitation or null if it was already used */
  async markAccepted(id, userId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE invitations SET accepted_at = NOW(), accepted_user_id = $2
         WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING *`,
        [String(id), String(userId)]
      );
      return mapRow(res.rows[0]);
    }
    const r = this.items.find((x) => x.id === String(id) && !x.acceptedAt && !x.revokedAt);
    if (!r) return null;
    r.acceptedAt = new Date().toISOString();
    r.acceptedUserId = String(userId);
    return mapRow(r);
  }

  async revoke(id) {
    if (db.isDbConnected) {
      const res = await db.query('UPDATE invitations SET revoked_at = NOW() WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING *', [String(id)]);
      return mapRow(res.rows[0]);
    }
    const r = this.items.find((x) => x.id === String(id) && !x.acceptedAt && !x.revokedAt);
    if (!r) return null;
    r.revokedAt = new Date().toISOString();
    return mapRow(r);
  }

  /** Newest first, filtered by status ('pending' | 'accepted' | 'expired' | 'revoked' | 'all'). */
  async list({ status = 'all', limit = 200 } = {}) {
    let rows;
    if (db.isDbConnected) {
      rows = (await db.query('SELECT * FROM invitations ORDER BY created_at DESC, id DESC LIMIT 2000')).rows.map(mapRow);
    } else {
      rows = this.items.slice().reverse().map(mapRow);
    }
    const counts = { pending: 0, accepted: 0, expired: 0, revoked: 0 };
    for (const r of rows) counts[r.status] += 1;
    const shown = status === 'all' ? rows : rows.filter((r) => r.status === status);
    return { invitations: shown.slice(0, limit), counts, total: shown.length };
  }

  /** Forget the link between an accepted invitation and a deleted account. */
  async forgetUser(userId) {
    if (db.isDbConnected) {
      await db.query('UPDATE invitations SET accepted_user_id = NULL WHERE accepted_user_id = $1', [String(userId)]).catch(() => null);
      return;
    }
    for (const r of this.items) if (r.acceptedUserId === String(userId)) r.acceptedUserId = null;
  }
}

module.exports = new InvitationModel();
module.exports.InvitationModel = InvitationModel;
module.exports.TTL_DAYS = TTL_DAYS;
