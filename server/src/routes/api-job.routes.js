const express = require('express');
const router = express.Router();
const { signedIn, admin, alumniOrAdmin, actAsSelf, fillPoster, scopeToSelf, stripRoleUnlessAdmin, ownsAlumni, ownsJob, ownsApplication, ownsApplicationJob, inApplication, isSelfOrAdmin } = require('../middlewares/guards');
const { ApiJobController } = require('../controllers');

/**
 * ============================================================================
 * Job Posting REST API Routes (Direct Endpoints)
 * ============================================================================
 * Mapped to ApiJobController
 *
 * 1. GET    /api/jobs/count   -> Total count of job postings
 * 2. GET    /api/jobs         -> Retrieve all job postings (filterable)
 * 3. GET    /api/jobs/:id     -> Retrieve single job posting by ID
 * 4. POST   /api/jobs         -> Create a new job posting
 * 5. PUT    /api/jobs/:id     -> Full update of job posting
 * 6. PATCH  /api/jobs/:id     -> Partial update of job posting
 * 7. DELETE /api/jobs/:id     -> Delete job posting
 */

const JOB_FIELDS = ['title', 'company', 'location', 'type', 'description', 'requirements', 'salaryRange', 'contactEmail', 'postedBy', 'alumniId', 'deadline', 'status'];

/** A job posting the content filter flags waits for an admin (routes/api-held.routes.js). */
async function holdJob(req, res, next) {
  try {
    const b = req.body || {};
    if (!String(b.title || '').trim() || !String(b.company || '').trim()) return next(); // the controller explains what is missing
    const payload = {};
    JOB_FIELDS.forEach((k) => { if (b[k] !== undefined) payload[k] = b[k]; });
    if (req.params.alumniId) payload.alumniId = String(req.params.alumniId);
    const reqs = Array.isArray(b.requirements) ? b.requirements : [b.requirements];
    const held = await require('./api-held.routes').holdIfFlagged(req, res, 'job', payload, [b.title, b.company, b.description, b.location, ...reqs]);
    return held ? undefined : next();
  } catch (err) {
    return next(err);
  }
}

// Count endpoint (must precede /:id)
router.get('/api/jobs/count', ApiJobController.count);

// Direct collection endpoints
router.get('/api/jobs', ApiJobController.getAll);
router.post('/api/jobs', alumniOrAdmin, actAsSelf, fillPoster, holdJob, ApiJobController.create);

// Direct single resource endpoints (both plural and singular aliases)
router.get('/api/jobs/:id', ApiJobController.getById);
router.get('/api/job/:id', ApiJobController.getById);

router.put('/api/jobs/:id', ownsJob, actAsSelf, ApiJobController.update);
router.put('/api/job/:id', ownsJob, actAsSelf, ApiJobController.update);

router.patch('/api/jobs/:id', ownsJob, actAsSelf, ApiJobController.patch);
router.patch('/api/job/:id', ownsJob, actAsSelf, ApiJobController.patch);

router.delete('/api/jobs/:id', ownsJob, ApiJobController.delete);
router.delete('/api/job/:id', ownsJob, ApiJobController.delete);

module.exports = router;
module.exports.holdJob = holdJob;
