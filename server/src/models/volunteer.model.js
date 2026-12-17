/**
 * Volunteer pool: what a graduate offers the school beyond mentoring — giving a talk,
 * a career chat, hosting an intern, letting a student shadow them, sitting on a
 * project jury, running a workshop. One offer per alumni profile.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const KINDS = ['SPEAKER', 'CAREER_TALK', 'INTERNSHIP', 'JOB_SHADOW', 'JURY', 'WORKSHOP'];
const AVAILABILITY = ['ONLINE', 'IN_PERSON', 'BOTH'];

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function parseKinds(v) {
  const list = Array.isArray(v) ? v : String(v || '').replace(/[{}"]/g, '').split(',');
  return KINDS.filter((k) => list.map((x) => String(x).trim().toUpperCase()).includes(k));
}

function mapRow(row) {
  if (!row) return null;
  return {
    alumniId: String(row.alumni_id ?? row.alumniId),
    userId: (row.user_id ?? row.userId) != null ? String(row.user_id ?? row.userId) : null,
    kinds: parseKinds(row.kinds),
    topics: row.topics || '',
    availability: AVAILABILITY.includes(row.availability) ? row.availability : 'BOTH',
    note: row.note || '',
    updatedAt: iso(row.updated_at ?? row.updatedAt)
  };
}

class VolunteerModel {
  constructor() {
    this.items = new Map();
  }

  async get(alumniId) {
    if (!alumniId) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT * FROM volunteer_offers WHERE alumni_id = $1', [String(alumniId)]);
      return mapRow(res.rows[0]);
    }
    return this.items.has(String(alumniId)) ? { ...this.items.get(String(alumniId)) } : null;
  }

  /** Every offer with at least one kind. @returns {Promise<object[]>} */
  async listAll() {
    if (db.isDbConnected) {
      const res = await db.query("SELECT * FROM volunteer_offers WHERE cardinality(kinds) > 0 ORDER BY updated_at DESC");
      return res.rows.map(mapRow);
    }
    return [...this.items.values()].filter((o) => o.kinds.length).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  /** alumniId → kinds, for marking directory cards. @returns {Promise<Map<string,string[]>>} */
  async kindsByAlumni() {
    const all = await this.listAll();
    return new Map(all.map((o) => [o.alumniId, o.kinds]));
  }

  /** Saves the offer; an empty list of kinds removes it. */
  async save(alumniId, userId, { kinds, topics, availability, note }) {
    const offer = {
      alumniId: String(alumniId),
      userId: userId != null ? String(userId) : null,
      kinds: parseKinds(kinds),
      topics: String(topics || ''),
      availability: AVAILABILITY.includes(availability) ? availability : 'BOTH',
      note: String(note || ''),
      updatedAt: new Date().toISOString()
    };
    if (!offer.kinds.length) {
      await this.delete(alumniId);
      return null;
    }
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO volunteer_offers (alumni_id, user_id, kinds, topics, availability, note, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (alumni_id) DO UPDATE SET user_id = EXCLUDED.user_id, kinds = EXCLUDED.kinds, topics = EXCLUDED.topics,
           availability = EXCLUDED.availability, note = EXCLUDED.note, updated_at = NOW()
         RETURNING *`,
        [offer.alumniId, offer.userId, offer.kinds, offer.topics, offer.availability, offer.note]
      );
      return mapRow(res.rows[0]);
    }
    this.items.set(offer.alumniId, offer);
    return { ...offer };
  }

  async delete(alumniId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM volunteer_offers WHERE alumni_id = $1', [String(alumniId)]);
      return;
    }
    this.items.delete(String(alumniId));
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM volunteer_offers WHERE user_id = $1', [String(userId)]);
      return;
    }
    for (const [k, o] of this.items) if (o.userId === String(userId)) this.items.delete(k);
  }
}

module.exports = new VolunteerModel();
module.exports.KINDS = KINDS;
module.exports.AVAILABILITY = AVAILABILITY;
