/**
 * Jobs a member bookmarked. PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

class SavedJobModel {
  constructor() {
    this.items = []; // { userId, jobId, createdAt, remindedAt }
  }

  /** Job ids saved by the member, newest first. */
  async idsFor(userId) {
    if (!userId) return [];
    if (db.isDbConnected) {
      const res = await db.query('SELECT job_id FROM saved_jobs WHERE user_id = $1 ORDER BY created_at DESC', [String(userId)]);
      return res.rows.map((r) => String(r.job_id));
    }
    return this.items.filter((s) => s.userId === String(userId)).slice().reverse().map((s) => s.jobId);
  }

  async save(userId, jobId) {
    if (db.isDbConnected) {
      await db.query('INSERT INTO saved_jobs (user_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [String(userId), String(jobId)]);
      return;
    }
    if (!this.items.some((s) => s.userId === String(userId) && s.jobId === String(jobId))) {
      this.items.push({ userId: String(userId), jobId: String(jobId), createdAt: new Date().toISOString(), remindedAt: null });
    }
  }

  async unsave(userId, jobId) {
    if (db.isDbConnected) {
      await db.query('DELETE FROM saved_jobs WHERE user_id = $1 AND job_id = $2', [String(userId), String(jobId)]);
      return;
    }
    this.items = this.items.filter((s) => !(s.userId === String(userId) && s.jobId === String(jobId)));
  }

  /** Saved jobs that still need a reminder: [{ userId, jobId }]. */
  async notReminded() {
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id, job_id FROM saved_jobs WHERE reminded_at IS NULL');
      return res.rows.map((r) => ({ userId: String(r.user_id), jobId: String(r.job_id) }));
    }
    return this.items.filter((s) => !s.remindedAt).map(({ userId, jobId }) => ({ userId, jobId }));
  }

  async markReminded(userId, jobId) {
    if (db.isDbConnected) {
      await db.query('UPDATE saved_jobs SET reminded_at = NOW() WHERE user_id = $1 AND job_id = $2', [String(userId), String(jobId)]);
      return;
    }
    const s = this.items.find((x) => x.userId === String(userId) && x.jobId === String(jobId));
    if (s) s.remindedAt = new Date().toISOString();
  }

  /** Remove a member's bookmarks, or every bookmark of a deleted job. */
  async deleteForUser(userId) {
    if (db.isDbConnected) { await db.query('DELETE FROM saved_jobs WHERE user_id = $1', [String(userId)]); return; }
    this.items = this.items.filter((s) => s.userId !== String(userId));
  }

  async deleteForJob(jobId) {
    if (db.isDbConnected) { await db.query('DELETE FROM saved_jobs WHERE job_id = $1', [String(jobId)]); return; }
    this.items = this.items.filter((s) => s.jobId !== String(jobId));
  }
}

module.exports = new SavedJobModel();
module.exports.SavedJobModel = SavedJobModel;
