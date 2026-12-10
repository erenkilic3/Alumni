const express = require('express');
const router = express.Router();
const { signedIn, admin } = require('../middlewares/guards');
const JobPostingModel = require('../models/job-posting.model');
const SavedJobs = require('../models/saved-job.model');
const JobMatch = require('../services/job-match.service');

/**
 * Saved jobs and recommendations.
 *
 *   GET    /api/me/saved-jobs           { ids, jobs }   jobs that still exist, newest saved first
 *   PUT    /api/jobs/:id/save           bookmark a job
 *   DELETE /api/jobs/:id/save           remove the bookmark
 *   GET    /api/me/recommended-jobs     [{ job, score, reasons }]
 *   POST   /api/admin/job-reminders     send due deadline reminders now (admin; also runs hourly)
 */

router.get('/api/me/saved-jobs', signedIn, async (req, res, next) => {
  try {
    const ids = await SavedJobs.idsFor(req.user.id);
    const jobs = [];
    for (const id of ids) {
      const job = await JobPostingModel.findById(id).catch(() => null);
      if (job) jobs.push(job);
    }
    return res.json({ success: true, ids: jobs.map((j) => String(j.id)), jobs });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/jobs/:id/save', signedIn, async (req, res, next) => {
  try {
    const job = await JobPostingModel.findById(req.params.id);
    if (!job) return res.status(404).json({ success: false, error: 'Job not found.' });
    await SavedJobs.save(req.user.id, job.id);
    return res.json({ success: true, saved: true });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/jobs/:id/save', signedIn, async (req, res, next) => {
  try {
    await SavedJobs.unsave(req.user.id, req.params.id);
    return res.json({ success: true, saved: false });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/recommended-jobs', signedIn, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 6, 1), 20);
    const recommendations = await JobMatch.recommendFor(req.user, { limit });
    return res.json({ success: true, recommendations });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/job-reminders', admin, async (req, res, next) => {
  try {
    const sent = await JobMatch.sendDeadlineReminders();
    return res.json({ success: true, sent });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
