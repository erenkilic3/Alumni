/**
 * Route guards shared by the API and server-rendered routes.
 *
 * Access rules
 * - Reading alumni, jobs and announcements is public.
 * - Alumni profiles and jobs: created by ALUMNI/ADMIN, changed by their owner or an ADMIN.
 * - Announcements and user management: ADMIN only.
 * - Applications: a signed-in user applies as themselves and sees only their own;
 *   the job's poster and ADMIN can review applications for that job.
 */

const {
  requireAuth,
  requireRole,
  requireOwnerOrAdmin
} = require('./auth.middleware');

const isAdmin = (req) => Boolean(req.user && String(req.user.role).toUpperCase() === 'ADMIN');

// Lazy-load models to avoid circular requires at startup.
const models = () => require('../models');

// Owner resolvers: return the owning user id, null when there is no owner,
// or undefined when the record does not exist (so the controller can answer 404).
async function alumniOwner(req) {
  const id = req.params.id || req.params.alumniId;
  const profile = await models().AlumniModel.findById(id);
  return profile ? profile.userId || null : undefined;
}

async function jobOwner(req) {
  const id = req.params.id || req.params.jobId;
  const job = await models().JobPostingModel.findById(id);
  return job ? job.userId || null : undefined;
}

async function applicantOwner(req) {
  const id = req.params.id || req.params.applicationId;
  const app = await models().ApplicationModel.findById(id);
  return app ? app.userId || null : undefined;
}

async function applicationJobOwner(req) {
  const id = req.params.id || req.params.applicationId;
  const app = await models().ApplicationModel.findById(id);
  if (!app) return undefined;
  const job = await models().JobPostingModel.findById(app.jobId);
  return job ? job.userId || null : null;
}

// Applicant or the poster of the job applied to.
async function applicationParticipants(req) {
  const id = req.params.id || req.params.applicationId;
  const app = await models().ApplicationModel.findById(id);
  if (!app) return undefined;
  const job = await models().JobPostingModel.findById(app.jobId);
  return [app.userId || null, job ? job.userId || null : null];
}

function userOwner(req) {
  return Promise.resolve(req.params.id || req.params.userId);
}

/** Non-admins always act as themselves: overwrite any user id sent in the body. */
function actAsSelf(req, res, next) {
  if (req.user && !isAdmin(req)) {
    req.body = req.body || {};
    req.body.userId = String(req.user.id);
    delete req.body.user_id;
  }
  next();
}

/**
 * Rules for a new application: the job must exist and be open, you cannot apply
 * to your own posting or apply twice, and only admins may choose the status.
 */
async function checkApplication(req, res, next) {
  try {
    const body = req.body || {};
    const jobId = req.params.jobId || body.jobId;
    if (!jobId) return next();
    const { JobPostingModel, ApplicationModel } = models();
    const job = await JobPostingModel.findById(jobId);
    if (!job) return next();

    if (!isAdmin(req)) {
      delete body.status;
      if (String(job.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') {
        return res.status(409).json({ success: false, error: 'This job is no longer accepting applications.' });
      }
      if (job.userId && String(job.userId) === String(req.user.id)) {
        return res.status(400).json({ success: false, error: 'You cannot apply to your own job posting.' });
      }
    }

    const applicantId = String(body.userId || req.user.id);
    const existing = await ApplicationModel.findByUserId(applicantId);
    if ((existing || []).some((a) => String(a.jobId) === String(jobId))) {
      return res.status(409).json({ success: false, error: 'You have already applied to this job.' });
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** A new job is credited to the person posting it and linked to their alumni profile. */
async function fillPoster(req, res, next) {
  try {
    if (req.user && req.body) {
      const posterId = String(req.body.userId || req.user.id);
      if (!isAdmin(req) || !req.body.postedBy) {
        const poster = posterId === String(req.user.id) ? req.user : await models().UserModel.findById(posterId);
        if (poster && poster.name) req.body.postedBy = poster.name;
      }
      if (!req.body.alumniId) {
        const profile = await models().AlumniModel.findByUserId(posterId);
        if (profile) req.body.alumniId = profile.id;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** A signed-in applicant need not retype their name and email. */
function fillApplicant(req, res, next) {
  if (req.user && req.body) {
    if (!req.body.applicantName && req.user.name) req.body.applicantName = req.user.name;
    if (!req.body.applicantEmail && req.user.email) req.body.applicantEmail = req.user.email;
  }
  next();
}

/** Non-admins may only list their own records. */
function scopeToSelf(req, res, next) {
  if (req.user && !isAdmin(req)) {
    req.query.userId = String(req.user.id);
  }
  next();
}

/** Only admins can change roles. */
function stripRoleUnlessAdmin(req, res, next) {
  if (req.body && !isAdmin(req)) delete req.body.role;
  next();
}

const signedIn = requireAuth;
const admin = requireRole('ADMIN');
const alumniOrAdmin = requireRole('ALUMNI', 'ADMIN');

module.exports = {
  isAdmin,
  signedIn,
  admin,
  alumniOrAdmin,
  actAsSelf,
  fillApplicant,
  fillPoster,
  checkApplication,
  scopeToSelf,
  stripRoleUnlessAdmin,
  ownsAlumni: requireOwnerOrAdmin(alumniOwner),
  ownsJob: requireOwnerOrAdmin(jobOwner),
  ownsApplication: requireOwnerOrAdmin(applicantOwner),
  ownsApplicationJob: requireOwnerOrAdmin(applicationJobOwner),
  inApplication: requireOwnerOrAdmin(applicationParticipants),
  isSelfOrAdmin: requireOwnerOrAdmin(userOwner)
};
