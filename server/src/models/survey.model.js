/**
 * Surveys: an admin writes the questions, members answer. One answer per member,
 * which they may change while the survey is open. Results are counted here so
 * individual answers of an anonymous survey never leave the server with a name.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const AUDIENCES = ['ALL', 'ALUMNI', 'STUDENTS'];
const TYPES = ['single', 'multi', 'scale', 'text'];
const STATUSES = ['DRAFT', 'OPEN', 'CLOSED'];

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const json = (v, fallback) => {
  if (v == null) return fallback;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return fallback; }
};

function mapRow(row) {
  if (!row) return null;
  const s = {
    id: String(row.id),
    title: row.title,
    description: row.description || '',
    questions: json(row.questions, []),
    audience: row.audience || 'ALL',
    anonymous: row.anonymous !== false,
    resultsPublic: (row.results_public ?? row.resultsPublic) !== false,
    status: row.status || 'DRAFT',
    closesAt: iso(row.closes_at ?? row.closesAt),
    createdBy: (row.created_by ?? row.createdBy) != null ? String(row.created_by ?? row.createdBy) : null,
    createdAt: iso(row.created_at ?? row.createdAt),
    updatedAt: iso(row.updated_at ?? row.updatedAt),
    openedAt: iso(row.opened_at ?? row.openedAt),
    closedAt: iso(row.closed_at ?? row.closedAt),
    responseCount: Number(row.response_count ?? row.responseCount ?? 0)
  };
  // A survey past its closing time counts as closed even before anyone closes it.
  if (s.status === 'OPEN' && s.closesAt && new Date(s.closesAt) <= new Date()) s.status = 'CLOSED';
  return s;
}

const COUNT = '(SELECT COUNT(*)::int FROM survey_responses r WHERE r.survey_id = s.id) AS response_count';

class SurveyModel {
  constructor() {
    this.items = [];
    this.responses = new Map(); // surveyId -> Map(userId -> { answers, createdAt, updatedAt })
    this.seq = 0;
  }

  countFor(id) {
    return (this.responses.get(String(id)) || new Map()).size;
  }

  async list() {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT s.*, ${COUNT} FROM surveys s ORDER BY COALESCE(s.opened_at, s.created_at) DESC, s.id DESC LIMIT 200`);
      return res.rows.map(mapRow);
    }
    return this.items
      .map((s) => mapRow({ ...s, responseCount: this.countFor(s.id) }))
      .sort((a, b) => new Date(b.openedAt || b.createdAt) - new Date(a.openedAt || a.createdAt) || Number(b.id) - Number(a.id));
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id || ''))) return null;
    if (db.isDbConnected) {
      const res = await db.query(`SELECT s.*, ${COUNT} FROM surveys s WHERE s.id = $1`, [String(id)]);
      return mapRow(res.rows[0]);
    }
    const s = this.items.find((x) => x.id === String(id));
    return s ? mapRow({ ...s, responseCount: this.countFor(s.id) }) : null;
  }

  async create(data) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO surveys (title, description, questions, audience, anonymous, results_public, closes_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *, 0 AS response_count`,
        [data.title, data.description, JSON.stringify(data.questions), data.audience, data.anonymous, data.resultsPublic, data.closesAt, data.createdBy]
      );
      return mapRow(res.rows[0]);
    }
    const now = new Date().toISOString();
    const s = { ...data, id: String(++this.seq), status: 'DRAFT', createdAt: now, updatedAt: now, openedAt: null, closedAt: null };
    this.items.push(s);
    return mapRow(s);
  }

  async update(id, data) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE surveys SET title = $2, description = $3, questions = $4, audience = $5, anonymous = $6, results_public = $7,
           closes_at = $8, updated_at = NOW() WHERE id = $1`,
        [String(id), data.title, data.description, JSON.stringify(data.questions), data.audience, data.anonymous, data.resultsPublic, data.closesAt]
      );
      return this.findById(id);
    }
    const s = this.items.find((x) => x.id === String(id));
    if (s) Object.assign(s, data, { updatedAt: new Date().toISOString() });
    return this.findById(id);
  }

  /** OPEN or CLOSED. Opening again clears a closing time that has already passed. */
  async setStatus(id, status) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE surveys SET status = $2, updated_at = NOW(),
           opened_at = CASE WHEN $3::boolean THEN COALESCE(opened_at, NOW()) ELSE opened_at END,
           closed_at = CASE WHEN $3::boolean THEN NULL ELSE NOW() END,
           closes_at = CASE WHEN $3::boolean AND closes_at <= NOW() THEN NULL ELSE closes_at END
         WHERE id = $1`,
        [String(id), status, status === 'OPEN']
      );
      return this.findById(id);
    }
    const s = this.items.find((x) => x.id === String(id));
    if (s) {
      const now = new Date().toISOString();
      s.status = status;
      s.updatedAt = now;
      if (status === 'OPEN') {
        s.openedAt = s.openedAt || now;
        s.closedAt = null;
        if (s.closesAt && new Date(s.closesAt) <= new Date()) s.closesAt = null;
      } else {
        s.closedAt = now;
      }
    }
    return this.findById(id);
  }

  async delete(id) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM surveys WHERE id = $1', [String(id)]);
      return;
    }
    this.items = this.items.filter((x) => x.id !== String(id));
    this.responses.delete(String(id));
  }

  async responseOf(surveyId, userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT answers, created_at, updated_at FROM survey_responses WHERE survey_id = $1 AND user_id = $2', [String(surveyId), String(userId)]);
      const r = res.rows[0];
      return r ? { answers: json(r.answers, {}), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) } : null;
    }
    const r = (this.responses.get(String(surveyId)) || new Map()).get(String(userId));
    return r ? { ...r } : null;
  }

  /** Which of these surveys the member has answered. @returns {Promise<Set<string>>} */
  async answeredBy(userId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT survey_id FROM survey_responses WHERE user_id = $1', [String(userId)]);
      return new Set(res.rows.map((r) => String(r.survey_id)));
    }
    const out = new Set();
    for (const [sid, m] of this.responses) if (m.has(String(userId))) out.add(sid);
    return out;
  }

  /** Saves or replaces the member's answers. @returns {Promise<boolean>} true when it was their first answer */
  async respond(surveyId, userId, answers) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO survey_responses (survey_id, user_id, answers) VALUES ($1, $2, $3)
         ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers, updated_at = NOW()
         RETURNING (xmax = 0) AS inserted`,
        [String(surveyId), String(userId), JSON.stringify(answers)]
      );
      return Boolean(res.rows[0] && res.rows[0].inserted);
    }
    if (!this.responses.has(String(surveyId))) this.responses.set(String(surveyId), new Map());
    const m = this.responses.get(String(surveyId));
    const now = new Date().toISOString();
    const prev = m.get(String(userId));
    m.set(String(userId), { answers, createdAt: prev ? prev.createdAt : now, updatedAt: now });
    return !prev;
  }

  /** Every response, with the member's id (for counting and the admin export only). */
  async allResponses(surveyId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id, answers, created_at, updated_at FROM survey_responses WHERE survey_id = $1 ORDER BY created_at', [String(surveyId)]);
      return res.rows.map((r) => ({ userId: String(r.user_id), answers: json(r.answers, {}), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) }));
    }
    return [...(this.responses.get(String(surveyId)) || new Map()).entries()].map(([userId, r]) => ({ userId, ...r }));
  }

  async listForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT s.id, s.title, r.answers, r.created_at, r.updated_at FROM survey_responses r JOIN surveys s ON s.id = r.survey_id
         WHERE r.user_id = $1 ORDER BY r.created_at DESC`, [String(userId)]);
      return res.rows.map((r) => ({ surveyId: String(r.id), title: r.title, answers: json(r.answers, {}), createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) }));
    }
    const out = [];
    for (const [sid, m] of this.responses) {
      const r = m.get(String(userId));
      if (!r) continue;
      const s = this.items.find((x) => x.id === sid);
      out.push({ surveyId: sid, title: s ? s.title : '', ...r });
    }
    return out;
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM survey_responses WHERE user_id = $1', [String(userId)]);
      return;
    }
    for (const m of this.responses.values()) m.delete(String(userId));
  }
}

const model = new SurveyModel();
module.exports = model;
module.exports.AUDIENCES = AUDIENCES;
module.exports.TYPES = TYPES;
module.exports.STATUSES = STATUSES;
