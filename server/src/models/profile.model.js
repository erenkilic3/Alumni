/**
 * Extra profile details (links, work experience) and CVs.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

class ProfileExtrasModel {
  constructor() {
    this.items = new Map(); // alumniId -> { linkedinUrl, websiteUrl, experience, updatedAt }
  }

  empty() {
    return { linkedinUrl: '', websiteUrl: '', experience: [] };
  }

  async get(alumniId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT linkedin_url, website_url, experience FROM profile_extras WHERE alumni_id = $1', [String(alumniId)]);
      const r = res.rows[0];
      if (!r) return this.empty();
      let experience = r.experience || [];
      if (typeof experience === 'string') { try { experience = JSON.parse(experience); } catch (e) { experience = []; } }
      return { linkedinUrl: r.linkedin_url || '', websiteUrl: r.website_url || '', experience };
    }
    const item = this.items.get(String(alumniId));
    return item ? { linkedinUrl: item.linkedinUrl, websiteUrl: item.websiteUrl, experience: item.experience } : this.empty();
  }

  async set(alumniId, { linkedinUrl, websiteUrl, experience }) {
    if (db.isDbConnected) {
      await db.query(
        `INSERT INTO profile_extras (alumni_id, linkedin_url, website_url, experience, updated_at) VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (alumni_id) DO UPDATE SET linkedin_url = EXCLUDED.linkedin_url, website_url = EXCLUDED.website_url,
           experience = EXCLUDED.experience, updated_at = NOW()`,
        [String(alumniId), linkedinUrl || null, websiteUrl || null, JSON.stringify(experience || [])]
      );
    } else {
      this.items.set(String(alumniId), { linkedinUrl: linkedinUrl || '', websiteUrl: websiteUrl || '', experience: experience || [], updatedAt: new Date().toISOString() });
    }
    return this.get(alumniId);
  }

  async delete(alumniId) {
    if (db.isDbConnected) { await db.query('DELETE FROM profile_extras WHERE alumni_id = $1', [String(alumniId)]); return; }
    this.items.delete(String(alumniId));
  }
}

class CvModel {
  constructor() {
    this.items = new Map(); // userId -> { filename, size, data, updatedAt }
  }

  /** @returns {Promise<{ filename, size, updatedAt }|null>} */
  async info(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT filename, size, updated_at FROM cvs WHERE user_id = $1', [String(userId)]);
      const r = res.rows[0];
      return r ? { filename: r.filename, size: Number(r.size), updatedAt: iso(r.updated_at) } : null;
    }
    const item = this.items.get(String(userId));
    return item ? { filename: item.filename, size: item.size, updatedAt: item.updatedAt } : null;
  }

  /** Which of these members have a CV. */
  async whoHas(userIds) {
    const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
    if (!ids.length) return new Set();
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id FROM cvs WHERE user_id = ANY($1::text[])', [ids]);
      return new Set(res.rows.map((r) => String(r.user_id)));
    }
    return new Set(ids.filter((id) => this.items.has(id)));
  }

  async file(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT filename, data FROM cvs WHERE user_id = $1', [String(userId)]);
      return res.rows[0] ? { filename: res.rows[0].filename, data: res.rows[0].data } : null;
    }
    const item = this.items.get(String(userId));
    return item ? { filename: item.filename, data: item.data } : null;
  }

  async set(userId, filename, data) {
    if (db.isDbConnected) {
      await db.query(
        `INSERT INTO cvs (user_id, filename, size, data, updated_at) VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (user_id) DO UPDATE SET filename = EXCLUDED.filename, size = EXCLUDED.size, data = EXCLUDED.data, updated_at = NOW()`,
        [String(userId), filename, data.length, data]
      );
    } else {
      this.items.set(String(userId), { filename, size: data.length, data, updatedAt: new Date().toISOString() });
    }
    return this.info(userId);
  }

  async delete(userId) {
    if (db.isDbConnected) { await db.query('DELETE FROM cvs WHERE user_id = $1', [String(userId)]); return; }
    this.items.delete(String(userId));
  }
}

module.exports = { ProfileExtras: new ProfileExtrasModel(), Cvs: new CvModel() };
