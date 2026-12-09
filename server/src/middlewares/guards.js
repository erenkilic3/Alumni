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
  scopeToSelf,
  stripRoleUnlessAdmin,
  ownsAlumni: requireOwnerOrAdmin(alumniOwner),
  ownsJob: requireOwnerOrAdmin(jobOwner),
  ownsApplication: requireOwnerOrAdmin(applicantOwner),
  ownsApplicationJob: requireOwnerOrAdmin(applicationJobOwner),
  inApplication: requireOwnerOrAdmin(applicationParticipants),
  isSelfOrAdmin: requireOwnerOrAdmin(userOwner)
};
