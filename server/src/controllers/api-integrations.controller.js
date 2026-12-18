const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const JobPostingModel = require('../models/job-posting.model');
const {
  MailtrapService,
  GoogleAuthService,
  LinkedInAuthService,
  GitHubService,
  NotificationMailService,
  EventsMentorshipService,
  GeoMapService,
  CloudinaryService,
  GeminiAiService
} = require('../services');

/**
 * ApiIntegrationsController
 *
 * Exposes all 6 external integration categories:
 * 1. Profile, Career & Identity (LinkedIn OpenID Connect + GitHub REST API)
 * 2. Email & Notification Automation (Resend / Brevo / Mailtrap)
 * 3. Events & Mentorship Scheduling (Google Calendar + Zoom / Calendly)
 * 4. Location & Alumni Map (Google Maps / Mapbox Geocoding)
 * 5. Media & File Management (Cloudinary API)
 * 6. Smart AI Features (Google Gemini API)
 */
class ApiIntegrationsController {
  constructor() {
    this.getStatus = this.getStatus.bind(this);
    this.getLinkedInConfig = this.getLinkedInConfig.bind(this);
    this.startLinkedInAuth = this.startLinkedInAuth.bind(this);
    this.handleLinkedInCallback = this.handleLinkedInCallback.bind(this);
    this.getGitHubPortfolio = this.getGitHubPortfolio.bind(this);
    this.getNotificationMailConfig = this.getNotificationMailConfig.bind(this);
    this.sendNotificationMail = this.sendNotificationMail.bind(this);
    this.listCalendarEvents = this.listCalendarEvents.bind(this);
    this.createCalendarEvent = this.createCalendarEvent.bind(this);
    this.listZoomMeetings = this.listZoomMeetings.bind(this);
    this.createZoomMeeting = this.createZoomMeeting.bind(this);
    this.getAlumniMap = this.getAlumniMap.bind(this);
    this.geocodeQuery = this.geocodeQuery.bind(this);
    this.getCloudinaryConfig = this.getCloudinaryConfig.bind(this);
    this.signCloudinaryUpload = this.signCloudinaryUpload.bind(this);
    this.uploadCloudinaryAsset = this.uploadCloudinaryAsset.bind(this);
    this.matchMentors = this.matchMentors.bind(this);
    this.summarizeJob = this.summarizeJob.bind(this);
  }

  /**
   * GET /api/integrations/status
   */
  async getStatus(req, res) {
    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      categories: {
        identityAndCareer: {
          googleAuth: GoogleAuthService.getPublicConfig(),
          linkedinOidc: LinkedInAuthService.getPublicConfig(),
          githubRest: GitHubService.getPublicConfig()
        },
        emailAutomation: NotificationMailService.getPublicConfig(),
        eventsAndMentorship: EventsMentorshipService.getPublicConfig(),
        locationAndMap: GeoMapService.getPublicConfig(),
        mediaAndFiles: CloudinaryService.getPublicConfig(),
        aiSmartFeatures: GeminiAiService.getPublicConfig()
      }
    });
  }

  // --- 1. LinkedIn OpenID Connect & GitHub REST API ---

  async getLinkedInConfig(req, res) {
    return res.status(200).json({
      success: true,
      ...LinkedInAuthService.getPublicConfig()
    });
  }

  async startLinkedInAuth(req, res) {
    try {
      const { role, department, returnTo } = req.query || {};
      const { url } = LinkedInAuthService.createAuthorizationUrl({ role, department, returnTo });
      if (req.headers.accept && req.headers.accept.includes('application/json') && req.query.mode === 'json') {
        return res.status(200).json({ success: true, authorizationUrl: url });
      }
      return res.redirect(url);
    } catch (err) {
      return res.status(err.statusCode || 503).json({
        success: false,
        error: err.message
      });
    }
  }

  async handleLinkedInCallback(req, res) {
    const clientUrl = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');
    try {
      const { code, state, error, error_description: errorDesc } = req.query || {};
      if (error) {
        return res.redirect(`${clientUrl}/login?oauth_error=${encodeURIComponent(errorDesc || error)}`);
      }

      const stateCtx = LinkedInAuthService.consumeState(state);
      if (!stateCtx) {
        return res.redirect(`${clientUrl}/login?oauth_error=${encodeURIComponent('Invalid or expired LinkedIn OAuth state.')}`);
      }

      const profile = await LinkedInAuthService.exchangeCodeForProfile(code);
      let user = await UserModel.findByEmail(profile.email);
      let isNewUser = false;

      if (!user) {
        isNewUser = true;
        const safeRole = ['STUDENT', 'ALUMNI'].includes(String(stateCtx.role || '').toUpperCase())
          ? String(stateCtx.role).toUpperCase()
          : 'ALUMNI';

        user = await UserModel.create({
          name: profile.name,
          email: profile.email,
          role: safeRole,
          department: stateCtx.department || 'Belirtilmedi'
        });

        if (user.role === 'ALUMNI') {
          await AlumniModel.create({
            name: user.name,
            graduationYear: 2024,
            department: user.department,
            company: '',
            role: '',
            location: '',
            industry: '',
            skills: '',
            avatar: profile.picture || undefined,
            isMentor: false,
            bio: '',
            userId: user.id
          }).catch(() => null);
        }

        require('../utils/mail-lang').forUser(req, user).then((lang) => MailtrapService.sendWelcomeEmail(user, { lang })).catch(() => {});
      }

      if (profile.emailVerified) {
        user = await require('../services/email-verification.service').markVerified(user);
      }
      const done = await require('../services/signin.service').complete(req, null, user, { method: 'linkedin' });
      if (done.mfaRequired) {
        // The code step happens on the sign-in page; the token stays out of the query string.
        return res.redirect(`${clientUrl}/login#mfa=${encodeURIComponent(done.mfaToken)}`);
      }
      const token = done.token;
      const returnPath = stateCtx.returnTo && stateCtx.returnTo.startsWith('/') ? stateCtx.returnTo : '/login';
      const redirectParams = new URLSearchParams({
        linkedin_token: token,
        linkedin_new: String(isNewUser),
        linkedin_name: user.name,
        linkedin_email: user.email,
        linkedin_role: user.role,
        linkedin_id: String(user.id),
        linkedin_dept: user.department || 'Belirtilmedi'
      });

      return res.redirect(`${clientUrl}${returnPath}?${redirectParams.toString()}`);
    } catch (err) {
      return res.redirect(`${clientUrl}/login?oauth_error=${encodeURIComponent(err.message || 'LinkedIn authentication failed.')}`);
    }
  }

  async getGitHubPortfolio(req, res) {
    try {
      const portfolio = await GitHubService.getUserPortfolio(req.params.username);
      return res.status(200).json({
        success: true,
        portfolio
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  }

  // --- 2. Email & Notification Automation (Resend / Brevo / Mailtrap) ---

  async getNotificationMailConfig(req, res) {
    return res.status(200).json({
      success: true,
      config: NotificationMailService.getPublicConfig(),
      history: NotificationMailService.getHistory()
    });
  }

  async sendNotificationMail(req, res) {
    try {
      const result = await NotificationMailService.sendNotification(req.body || {});
      return res.status(200).json(result);
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        error: err.message
      });
    }
  }

  // --- 3. Events (Google Calendar) & Mentorship (Zoom / Calendly) ---

  async listCalendarEvents(req, res) {
    return res.status(200).json({
      success: true,
      events: EventsMentorshipService.listEvents()
    });
  }

  async createCalendarEvent(req, res) {
    try {
      const result = await EventsMentorshipService.createCalendarEvent(req.body || {});
      return res.status(201).json(result);
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        error: err.message
      });
    }
  }

  async listZoomMeetings(req, res) {
    return res.status(200).json({
      success: true,
      meetings: EventsMentorshipService.listMeetings()
    });
  }

  async createZoomMeeting(req, res) {
    try {
      const result = await EventsMentorshipService.createZoomMentorshipMeeting(req.body || {});
      return res.status(201).json(result);
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        error: err.message
      });
    }
  }

  // --- 4. Location & Alumni Map (Google Maps / Mapbox) ---

  async getAlumniMap(req, res) {
    try {
      const alumniList = await AlumniModel.findAll();
      const mapData = await GeoMapService.buildAlumniMap(alumniList);
      return res.status(200).json({
        success: true,
        ...mapData
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to generate alumni map data: ' + err.message
      });
    }
  }

  async geocodeQuery(req, res) {
    try {
      const q = (req.query.q || '').trim();
      if (!q) {
        return res.status(400).json({ success: false, error: 'Query parameter "q" is required.' });
      }
      const location = await GeoMapService.geocodeLocation(q);
      return res.status(200).json({ success: true, query: q, location });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }

  // --- 5. Media & File Management (Cloudinary) ---

  async getCloudinaryConfig(req, res) {
    return res.status(200).json({
      success: true,
      config: CloudinaryService.getPublicConfig(),
      uploads: CloudinaryService.listUploads()
    });
  }

  async signCloudinaryUpload(req, res) {
    try {
      const signaturePayload = CloudinaryService.generateUploadSignature(req.body || {});
      return res.status(200).json({
        success: true,
        ...signaturePayload
      });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }

  async uploadCloudinaryAsset(req, res) {
    try {
      const { file, fileName, assetType } = req.body || {};
      const userId = req.user ? req.user.id : null;
      const result = await CloudinaryService.uploadAsset({ file, fileName, assetType, userId });
      return res.status(201).json(result);
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        error: err.message
      });
    }
  }

  // --- 6. Smart AI Features (Google Gemini API) ---

  async matchMentors(req, res) {
    try {
      const { department, skills, goals } = req.body || {};
      const alumniList = await AlumniModel.findAll();
      const matchData = await GeminiAiService.matchMentors({ department, skills, goals, alumniList });
      return res.status(200).json({
        success: true,
        ...matchData
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message
      });
    }
  }

  async summarizeJob(req, res) {
    try {
      let { jobId, title, company, description, location, type } = req.body || {};
      if (jobId) {
        const job = await JobPostingModel.findById(jobId);
        if (!job) {
          return res.status(404).json({ success: false, error: `Job posting #${jobId} not found.` });
        }
        title = title || job.title;
        company = company || job.company;
        description = description || job.description;
        location = location || job.location;
        type = type || job.type;
      }

      const aiData = await GeminiAiService.summarizeAndTagJob({ title, company, description, location, type });
      return res.status(200).json({
        success: true,
        ...aiData
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        error: err.message
      });
    }
  }
}

const apiIntegrationsController = new ApiIntegrationsController();

module.exports = apiIntegrationsController;
module.exports.ApiIntegrationsController = ApiIntegrationsController;
