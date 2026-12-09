const express = require('express');
const router = express.Router();
const { signedIn, admin, alumniOrAdmin, actAsSelf, fillApplicant, checkApplication, scopeToSelf, stripRoleUnlessAdmin, ownsAlumni, ownsJob, ownsApplication, ownsApplicationJob, inApplication, isSelfOrAdmin } = require('../middlewares/guards');

// Reviewers may change an application's status/notes, never who applied or to which job.
function lockApplication(req, res, next) {
  const isAdmin = req.user && String(req.user.role).toUpperCase() === 'ADMIN';
  if (req.body && !isAdmin) {
    ['userId', 'user_id', 'jobId', 'job_id', 'applicantName', 'applicant_name', 'applicantEmail', 'applicant_email'].forEach((k) => delete req.body[k]);
  }
  next();
}
const { ApiApplicationController } = require('../controllers');

/**
 * ============================================================================
 * Application REST API Routes (Direct Endpoints)
 * ============================================================================
 * Mapped to ApiApplicationController
 *
 * 1. GET    /api/applications/count   -> Total count of applications
 * 2. GET    /api/applications         -> Retrieve all applications (filterable)
 * 3. GET    /api/applications/:id     -> Retrieve single application by ID
 * 4. POST   /api/applications         -> Submit a new application
 * 5. PUT    /api/applications/:id     -> Full update of application
 * 6. PATCH  /api/applications/:id     -> Partial update of application
 * 7. DELETE /api/applications/:id     -> Delete / withdraw application
 */

// Count endpoint (must precede /:id)
router.get('/api/applications/count', signedIn, scopeToSelf, ApiApplicationController.count);

// Direct collection endpoints
router.get('/api/applications', signedIn, scopeToSelf, ApiApplicationController.getAll);
router.post('/api/applications', signedIn, actAsSelf, fillApplicant, checkApplication, ApiApplicationController.create);

// Direct single resource endpoints (both plural and singular aliases)
router.get('/api/applications/:id', inApplication, ApiApplicationController.getById);
router.get('/api/application/:id', inApplication, ApiApplicationController.getById);

router.put('/api/applications/:id', ownsApplicationJob, lockApplication, ApiApplicationController.update);
router.put('/api/application/:id', ownsApplicationJob, lockApplication, ApiApplicationController.update);

router.patch('/api/applications/:id', ownsApplicationJob, lockApplication, ApiApplicationController.patch);
router.patch('/api/application/:id', ownsApplicationJob, lockApplication, ApiApplicationController.patch);

router.delete('/api/applications/:id', ownsApplication, ApiApplicationController.delete);
router.delete('/api/application/:id', ownsApplication, ApiApplicationController.delete);

module.exports = router;
