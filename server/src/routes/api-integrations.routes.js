const express = require('express');
const path = require('path');
const router = express.Router();
const { signedIn, admin, alumniOrAdmin, actAsSelf, scopeToSelf, stripRoleUnlessAdmin, ownsAlumni, ownsJob, ownsApplication, ownsApplicationJob, inApplication, isSelfOrAdmin } = require('../middlewares/guards');
const { ApiIntegrationsController } = require('../controllers');

/**
 * Unified External Integrations Routes
 * Covers LinkedIn OpenID Connect, GitHub REST, Resend/Brevo, Google Calendar,
 * Zoom API, Google Maps/Mapbox Geocoding, Cloudinary Media, and Google Gemini AI.
 */

// Standalone Integrations Hub & Map page
router.get('/integrations', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/integrations.html'));
});

// Unified status overview across all 6 categories
router.get('/api/integrations/status', ApiIntegrationsController.getStatus);

// 1. Profile, Career & Identity (LinkedIn OpenID Connect + GitHub REST API)
router.get('/api/auth/linkedin/config', ApiIntegrationsController.getLinkedInConfig);
router.get('/api/auth/linkedin', ApiIntegrationsController.startLinkedInAuth);
router.get('/api/auth/linkedin/callback', ApiIntegrationsController.handleLinkedInCallback);
router.get('/api/integrations/github/:username', ApiIntegrationsController.getGitHubPortfolio);

// 2. Email & Notification Automation (Resend / Brevo / Mailtrap)
router.get('/api/integrations/mail/config', ApiIntegrationsController.getNotificationMailConfig);
router.post('/api/integrations/mail/notify', admin, ApiIntegrationsController.sendNotificationMail);

// 3. Events (Google Calendar) & Mentorship (Zoom / Calendly)
router.get('/api/integrations/calendar/events', signedIn, ApiIntegrationsController.listCalendarEvents);
router.post('/api/integrations/calendar/events', signedIn, ApiIntegrationsController.createCalendarEvent);
router.get('/api/integrations/zoom/meetings', signedIn, ApiIntegrationsController.listZoomMeetings);
router.post('/api/integrations/zoom/meetings', signedIn, ApiIntegrationsController.createZoomMeeting);

// 4. Location & Alumni World / Turkey Map (Google Maps / Mapbox)
router.get('/api/integrations/map/alumni', ApiIntegrationsController.getAlumniMap);
router.get('/api/integrations/map/geocode', ApiIntegrationsController.geocodeQuery);

// 5. Media & File Management (Cloudinary)
router.get('/api/integrations/cloudinary/config', ApiIntegrationsController.getCloudinaryConfig);
router.post('/api/integrations/cloudinary/sign', signedIn, ApiIntegrationsController.signCloudinaryUpload);
router.post('/api/integrations/cloudinary/upload', signedIn, ApiIntegrationsController.uploadCloudinaryAsset);

// 6. Smart AI Features (Google Gemini API)
router.post('/api/integrations/ai/match-mentors', signedIn, ApiIntegrationsController.matchMentors);
router.post('/api/integrations/ai/summarize-job', signedIn, ApiIntegrationsController.summarizeJob);

module.exports = router;
