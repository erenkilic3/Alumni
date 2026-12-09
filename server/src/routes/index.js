const express = require('express');
const router = express.Router();
const userRoutes = require('./user.routes');
const apiUserRoutes = require('./api-user.routes');
const announcementRoutes = require('./announcement.routes');
const apiAnnouncementRoutes = require('./api-announcement.routes');
const alumniRoutes = require('./alumni.routes');
const apiAlumniRoutes = require('./api-alumni.routes');
const apiJobRoutes = require('./api-job.routes');
const apiApplicationRoutes = require('./api-application.routes');
const nestedRoutes = require('./nested.routes');
const apiMailRoutes = require('./api-mail.routes');
const apiIntegrationsRoutes = require('./api-integrations.routes');
const apiContactRoutes = require('./api-contact.routes');

router.use(userRoutes);
router.use(apiUserRoutes);
router.use(announcementRoutes);
router.use(apiAnnouncementRoutes);
router.use(alumniRoutes);
router.use(apiAlumniRoutes);
router.use(apiJobRoutes);
router.use(apiApplicationRoutes);
router.use(nestedRoutes);
router.use(apiMailRoutes);
router.use(apiIntegrationsRoutes);
router.use(apiContactRoutes);

module.exports = {
  router,
  userRoutes,
  apiUserRoutes,
  announcementRoutes,
  apiAnnouncementRoutes,
  alumniRoutes,
  apiAlumniRoutes,
  apiJobRoutes,
  apiApplicationRoutes,
  nestedRoutes,
  apiMailRoutes,
  apiIntegrationsRoutes
};

