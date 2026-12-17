/**
 * Alumni stories: a graduate shares news (a new job, an award, a company they founded).
 * New and edited stories wait for an admin; only approved ones are public.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const CATEGORIES = ['CAREER', 'AWARD', 'EDUCATION', 'ENTREPRENEURSHIP', 'COMMUNITY', 'OTHER'];
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapRow(row) {
  if (!row) return null;
  const year = row.graduation_year ?? row.graduationYear;
  return {
    id: String(row.id),
    userId: (row.user_id ?? row.userId) != null ? String(row.user_id ?? row.userId) : null,
    alumniId: (row.alumni_id ?? row.alumniId) != null ? String(row.alumni_id ?? row.alumniId) : null,
    authorName: row.author_name ?? row.authorName ?? '',
    graduationYear: year != null && !Number.isNaN(Number(year)) ? Number(year) : null,
    department: row.department ?? null,
    avatar: row.avatar ?? null,
    category: row.category || 'OTHER',
    title: row.title,
    body: row.body,
    status: row.status || 'PENDING',
    reviewNote: row.review_note ?? row.reviewNote ?? null,
    createdAt: iso(row.created_at ?? row.createdAt),
    updatedAt: iso(row.updated_at ?? row.updatedAt),
    publishedAt: iso(row.published_at ?? row.publishedAt)
  };
}

// The author's class and department come from their alumni profile, so they stay current.
const COLUMNS = `s.id, s.user_id, s.alumni_id, s.author_name, s.category, s.title, s.body, s.status, s.review_note,
  s.created_at, s.updated_at, s.published_at, a.graduation_year, a.department, a.avatar`;
const FROM = 'stories s LEFT JOIN alumni a ON a.id = s.alumni_id';

class StoryModel {
  constructor() {
    this.items = [];
    this.seq = 0;
  }

  async withProfile(s) {
    if (!s.alumniId) return mapRow(s);
    const a = await require('./alumni.model').findById(s.alumniId).catch(() => null);
    return mapRow({ ...s, graduationYear: a ? a.graduationYear : null, department: a ? a.department : null, avatar: a ? a.avatar : null });
  }

  /**
   * @param {{ status?: string, userId?: string, classYear?: number, limit?: number, offset?: number }} opts
   * @returns {Promise<{ items: object[], total: number }>}
   */
  async list({ status = 'APPROVED', userId = null, classYear = null, limit = 20, offset = 0 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const skip = Math.max(Number(offset) || 0, 0);
    const order = status === 'APPROVED' ? 'published_at' : 'created_at';
    if (db.isDbConnected) {
      const conds = [];
      const params = [];
      if (status) { params.push(status); conds.push(`s.status = $${params.length}`); }
      if (userId) { params.push(String(userId)); conds.push(`s.user_id = $${params.length}`); }
      if (classYear) { params.push(Number(classYear)); conds.push(`a.graduation_year = $${params.length}`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const [rows, count] = await Promise.all([
        db.query(`SELECT ${COLUMNS} FROM ${FROM} ${where} ORDER BY s.${order} DESC NULLS LAST, s.id DESC LIMIT ${max} OFFSET ${skip}`, params),
        db.query(`SELECT COUNT(*)::int AS n FROM ${FROM} ${where}`, params)
      ]);
      return { items: rows.rows.map(mapRow), total: count.rows[0].n };
    }
    let list = this.items.filter((s) => (!status || s.status === status) && (!userId || s.userId === String(userId)));
    let mapped = await Promise.all(list.map((s) => this.withProfile(s)));
    if (classYear) mapped = mapped.filter((s) => s.graduationYear === Number(classYear));
    mapped.sort((a, b) => new Date(b[order === 'published_at' ? 'publishedAt' : 'createdAt'] || 0) - new Date(a[order === 'published_at' ? 'publishedAt' : 'createdAt'] || 0) || Number(b.id) - Number(a.id));
    list = mapped;
    return { items: list.slice(skip, skip + max), total: list.length };
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE s.id = $1`, [String(id)]);
      return mapRow(res.rows[0]);
    }
    const s = this.items.find((x) => x.id === String(id));
    return s ? this.withProfile(s) : null;
  }

  async create({ userId, alumniId, authorName, category, title, body, status = 'PENDING' }) {
    const published = status === 'APPROVED';
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO stories (user_id, alumni_id, author_name, category, title, body, status, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, ${published ? 'NOW()' : 'NULL'}) RETURNING id`,
        [String(userId), alumniId ? String(alumniId) : null, authorName, category, title, body, status]
      );
      return this.findById(res.rows[0].id);
    }
    const now = new Date().toISOString();
    const s = {
      id: String(++this.seq), userId: String(userId), alumniId: alumniId ? String(alumniId) : null, authorName, category, title, body,
      status, reviewNote: null, createdAt: now, updatedAt: now, publishedAt: published ? now : null
    };
    this.items.push(s);
    return this.withProfile(s);
  }

  /** Change the text; the story goes back to review unless `status` says otherwise. */
  async update(id, { category, title, body, status = 'PENDING' }) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE stories SET category = $2, title = $3, body = $4, status = $5, review_note = NULL, updated_at = NOW(),
                published_at = CASE WHEN $6::boolean THEN COALESCE(published_at, NOW()) ELSE NULL END
          WHERE id = $1`,
        [String(id), category, title, body, status, status === 'APPROVED']
      );
      return this.findById(id);
    }
    const s = this.items.find((x) => x.id === String(id));
    if (!s) return null;
    Object.assign(s, { category, title, body, status, reviewNote: null, updatedAt: new Date().toISOString() });
    s.publishedAt = status === 'APPROVED' ? s.publishedAt || new Date().toISOString() : null;
    return this.withProfile(s);
  }

  /** An admin's decision. */
  async review(id, { status, note = null, by = null }) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE stories SET status = $2, review_note = $3, reviewed_by = $4, updated_at = NOW(),
                published_at = CASE WHEN $5::boolean THEN COALESCE(published_at, NOW()) ELSE NULL END
          WHERE id = $1`,
        [String(id), status, note, by ? String(by) : null, status === 'APPROVED']
      );
      return this.findById(id);
    }
    const s = this.items.find((x) => x.id === String(id));
    if (!s) return null;
    Object.assign(s, { status, reviewNote: note, reviewedBy: by, updatedAt: new Date().toISOString() });
    s.publishedAt = status === 'APPROVED' ? s.publishedAt || new Date().toISOString() : null;
    return this.withProfile(s);
  }

  async delete(id) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM stories WHERE id = $1', [String(id)]);
      return res.rowCount > 0;
    }
    const before = this.items.length;
    this.items = this.items.filter((s) => s.id !== String(id));
    return this.items.length < before;
  }

  async countPending() {
    if (db.isDbConnected) {
      const res = await db.query("SELECT COUNT(*)::int AS n FROM stories WHERE status = 'PENDING'");
      return res.rows[0].n;
    }
    return this.items.filter((s) => s.status === 'PENDING').length;
  }

  /** How many stories the member submitted in the last `hours` hours (spam guard). */
  async recentCount(userId, hours = 24) {
    const since = new Date(Date.now() - hours * 3600e3);
    if (db.isDbConnected) {
      const res = await db.query('SELECT COUNT(*)::int AS n FROM stories WHERE user_id = $1 AND created_at > $2', [String(userId), since]);
      return res.rows[0].n;
    }
    return this.items.filter((s) => s.userId === String(userId) && new Date(s.createdAt) > since).length;
  }

  async listForUser(userId) {
    return (await this.list({ status: null, userId, limit: 100 })).items;
  }

  async deleteForUser(userId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM stories WHERE user_id = $1', [String(userId)]);
      return res.rowCount;
    }
    const before = this.items.length;
    this.items = this.items.filter((s) => s.userId !== String(userId));
    return before - this.items.length;
  }
}

module.exports = new StoryModel();
module.exports.StoryModel = StoryModel;
module.exports.CATEGORIES = CATEGORIES;
module.exports.STATUSES = STATUSES;
