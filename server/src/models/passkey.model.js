/**
 * Passkeys a member registered (public keys and signature counters only).
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapRow(r) {
  if (!r) return null;
  let jwk = r.public_key ?? r.jwk;
  if (typeof jwk === 'string') { try { jwk = JSON.parse(jwk); } catch (_) { jwk = null; } }
  return {
    id: String(r.id),
    userId: String(r.user_id ?? r.userId),
    credentialId: r.credential_id ?? r.credentialId,
    jwk,
    alg: Number(r.alg),
    signCount: Number(r.sign_count ?? r.signCount ?? 0),
    transports: String(r.transports || '').split(',').filter(Boolean),
    backedUp: Boolean(r.backed_up ?? r.backedUp),
    name: r.name,
    createdAt: iso(r.created_at ?? r.createdAt),
    lastUsedAt: iso(r.last_used_at ?? r.lastUsedAt)
  };
}

class PasskeyModel {
  constructor() { this.items = []; this.seq = 0; }

  async create({ userId, credentialId, jwk, alg, signCount, transports, backedUp, name }) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO passkeys (user_id, credential_id, public_key, alg, sign_count, transports, backed_up, name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [String(userId), credentialId, JSON.stringify(jwk), alg, signCount || 0, (transports || []).join(','), Boolean(backedUp), name]);
      return mapRow(res.rows[0]);
    }
    if (this.items.some((x) => x.credentialId === credentialId)) throw Object.assign(new Error('duplicate'), { code: '23505' });
    const row = { id: String(++this.seq), userId: String(userId), credentialId, jwk, alg, signCount: signCount || 0, transports: (transports || []).join(','), backedUp: Boolean(backedUp), name, createdAt: new Date().toISOString(), lastUsedAt: null };
    this.items.push(row);
    return mapRow(row);
  }

  async findByCredentialId(credentialId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM passkeys WHERE credential_id = $1', [String(credentialId)]);
      return mapRow(res.rows[0]);
    }
    return mapRow(this.items.find((x) => x.credentialId === String(credentialId)));
  }

  async listForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM passkeys WHERE user_id = $1 ORDER BY created_at', [String(userId)]);
      return res.rows.map(mapRow);
    }
    return this.items.filter((x) => x.userId === String(userId)).map(mapRow);
  }

  async used(id, signCount) {
    if (db.isDbConnected) {
      await db.query('UPDATE passkeys SET sign_count = $2, last_used_at = NOW() WHERE id = $1', [String(id), signCount]);
      return;
    }
    const r = this.items.find((x) => x.id === String(id));
    if (r) { r.signCount = signCount; r.lastUsedAt = new Date().toISOString(); }
  }

  async remove(id, userId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM passkeys WHERE id = $1 AND user_id = $2', [String(id), String(userId)]);
      return res.rowCount > 0;
    }
    const i = this.items.findIndex((x) => x.id === String(id) && x.userId === String(userId));
    if (i < 0) return false;
    this.items.splice(i, 1);
    return true;
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) { await db.query('DELETE FROM passkeys WHERE user_id = $1', [String(userId)]); return; }
    this.items = this.items.filter((x) => x.userId !== String(userId));
  }
}

module.exports = new PasskeyModel();
