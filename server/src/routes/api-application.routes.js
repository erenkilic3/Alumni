const express = require('express');
const router = express.Router();
const { signedIn, admin, alumniOrAdmin, actAsSelf, fillApplicant, checkApplication, scopeToSelf, stripRoleUnlessAdmin, ownsAlumni, ownsJob, ownsApplication, ownsApplicationJob, inApplication, isSelfOrAdmin } = require('../middlewares/guards');

const STATUS_COPY = {
  REVIEWING: { label: 'In review', text: 'The poster has started reviewing your application.' },
  SHORTLISTED: { label: 'Shortlisted', text: "Good news — you're on the shortlist. Expect to hear about next steps." },
  ACCEPTED: { label: 'Accepted', text: 'Congratulations — your application was accepted. The poster will be in touch.' },
  REJECTED: { label: 'Not selected', text: "The poster decided not to move forward this time. Keep going — new roles are posted every week." }
};

const escapeHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Email the applicant when a reviewer changes their application's status. */
async function notifyStatusChange(req, res, next) {
  const status = req.body && req.body.status ? String(req.body.status).trim().toUpperCase() : null;
  if (!status || !STATUS_COPY[status]) return next();
  try {
    const { ApplicationModel, JobPostingModel } = require('../models');
    const before = await ApplicationModel.findById(req.params.id);
    if (!before || String(before.status || '').toUpperCase() === status) return next();
    const job = await JobPostingModel.findById(before.jobId);

    const send = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 300 && body && body.success !== false) {
        require('../services/notify.service').applicationStatus(before, job, status);
      }
      if (res.statusCode < 300 && body && body.success !== false && before.applicantEmail) {
        const copy = STATUS_COPY[status];
        const jobName = job ? `${job.title} at ${job.company}` : 'your application';
        const host = req.get('x-forwarded-host') || req.get('host');
        const link = (process.env.PUBLIC_URL || (host ? `${req.protocol}://${host}` : '')).replace(/\/$/, '') + (job ? `/jobs/${encodeURIComponent(job.id)}` : '/#applications');
        require('../services/mailtrap.service').sendEmail({
          to: before.applicantEmail,
          toName: before.applicantName,
          subject: `${copy.label}: ${jobName}`,
          category: 'Application Status',
          text: `Hi ${before.applicantName},\n\nYour application for ${jobName} is now: ${copy.label}.\n${copy.text}\n\nSee it on AlumniSphere: ${link}`,
          html: `<p>Hi ${escapeHtml(before.applicantName)},</p><p>Your application for <strong>${escapeHtml(jobName)}</strong> is now <strong>${escapeHtml(copy.label)}</strong>.</p><p>${escapeHtml(copy.text)}</p><p><a href="${escapeHtml(link)}">View it on AlumniSphere</a></p>`
        }).catch((err) => console.error('❌ Could not email status change:', err.message));
      }
      return send(body);
    };
  } catch (err) {
    console.error('Status notification setup failed:', err.message);
  }
  return next();
}

/** Tell the job's poster about a new application. */
function notifyNewApplication(req, res, next) {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 300 && body && body.success !== false && body.application) {
      const app = body.application;
      require('../models').JobPostingModel.findById(app.jobId)
        .then((job) => require('../services/notify.service').applicationReceived(job, app.applicantName, app.userId))
        .catch(() => {});
    }
    return send(body);
  };
  next();
}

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
router.post('/api/applications', signedIn, actAsSelf, fillApplicant, checkApplication, notifyNewApplication, ApiApplicationController.create);

// Direct single resource endpoints (both plural and singular aliases)
router.get('/api/applications/:id', inApplication, ApiApplicationController.getById);
router.get('/api/application/:id', inApplication, ApiApplicationController.getById);

router.put('/api/applications/:id', ownsApplicationJob, lockApplication, notifyStatusChange, ApiApplicationController.update);
router.put('/api/application/:id', ownsApplicationJob, lockApplication, notifyStatusChange, ApiApplicationController.update);

router.patch('/api/applications/:id', ownsApplicationJob, lockApplication, notifyStatusChange, ApiApplicationController.patch);
router.patch('/api/application/:id', ownsApplicationJob, lockApplication, notifyStatusChange, ApiApplicationController.patch);

router.delete('/api/applications/:id', ownsApplication, ApiApplicationController.delete);
router.delete('/api/application/:id', ownsApplication, ApiApplicationController.delete);

module.exports = router;
