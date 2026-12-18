const crypto = require('crypto');
const { paginate } = require('../utils/paginate');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const AnnouncementModel = require('../models/announcement.model');
const JobPostingModel = require('../models/job-posting.model');
const ApplicationModel = require('../models/application.model');
const { MailtrapService, GoogleAuthService } = require('../services');
const { extractToken, revokeToken, clearSessionCookie, SUSPENDED_MESSAGE } = require('../middlewares/auth.middleware');
const { Suspensions } = require('../models/moderation.model');
const { Sessions } = require('../models/security.model');
const signin = require('../services/signin.service');
const { hashPassword, verifyPassword, validatePassword } = require('../utils/password');

/**
 * ApiUserController
 *
 * RESTful API Controller for User resources.
 * Handles pure JSON request/response workflows with standard HTTP status codes.
 */
class ApiUserController {
  constructor(model = UserModel) {
    this.model = model;
    this.passwords = new Map();
    this.resetTokens = new Map();

    // Bind methods to ensure correct 'this' context when used as route handlers
    this.getAll = this.getAll.bind(this);
    this.getById = this.getById.bind(this);
    this.create = this.create.bind(this);
    this.register = this.register.bind(this);
    this.login = this.login.bind(this);
    this.logout = this.logout.bind(this);
    this.forgotPassword = this.forgotPassword.bind(this);
    this.resetPassword = this.resetPassword.bind(this);
    this.googleAuthConfig = this.googleAuthConfig.bind(this);
    this.googleAuth = this.googleAuth.bind(this);
    this.me = this.me.bind(this);
    this.assignAdminToMe = this.assignAdminToMe.bind(this);
    this.adminOverview = this.adminOverview.bind(this);
    this.update = this.update.bind(this);
    this.patch = this.patch.bind(this);
    this.delete = this.delete.bind(this);
    this.count = this.count.bind(this);
  }

  /**
   * GET /api/users
   * Retrieve all users, optionally filtered by role, department, or search query
   */
  async getAll(req, res) {
    try {
      const { role, department, search } = req.query;
      const users = await this.model.findAll({ role, department, search });

      const { items, pagination } = paginate(users, req.query);
      return res.status(200).json({
        success: true,
        count: items.length,
        users: items,
        ...(pagination ? { pagination } : {})
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to retrieve users: ' + err.message
      });
    }
  }

  /**
   * GET /api/users/:id or GET /api/user/:id
   * Retrieve a single user by ID
   */
  async getById(req, res) {
    try {
      const { id } = req.params;
      const user = await this.model.findById(id);

      if (!user) {
        return res.status(404).json({
          success: false,
          error: `User not found (ID: ${id})`
        });
      }

      return res.status(200).json({
        success: true,
        user
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to retrieve user: ' + err.message
      });
    }
  }

  /**
   * POST /api/users
   * Create a new user
   */
  async create(req, res) {
    try {
      const { name, email, role, department } = req.body || {};

      if (!name || !name.trim() || !email || !email.trim()) {
        return res.status(400).json({
          success: false,
          error: 'name and email fields are required.'
        });
      }

      const newUser = await this.model.create({ name, email, role, department });
      const totalUsers = await this.model.count();

      return res.status(201).json({
        success: true,
        message: 'User created successfully.',
        user: newUser,
        totalUsers
      });
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: err.message
      });
    }
  }

  /**
   * PUT /api/user/:id or PUT /api/users/:id
   * Fully update a user (requires both name and email)
   */
  async update(req, res) {
    try {
      const { id } = req.params;
      const { name, email, role, department } = req.body || {};
      const isPartial = req.method === 'PATCH';

      // Full update (PUT) requires name and email
      if (!isPartial && (!name || !String(name).trim() || !email || !String(email).trim())) {
        return res.status(400).json({
          success: false,
          error: 'PUT request requires both "name" and "email" fields.'
        });
      }

      if (isPartial && name === undefined && email === undefined && role === undefined && department === undefined) {
        return res.status(400).json({
          success: false,
          error: 'PATCH request requires at least one field to update (name, email, role, department).'
        });
      }

      const updatedUser = await this.model.update(
        id,
        { name, email, role, department },
        isPartial
      );

      if (!updatedUser) {
        return res.status(404).json({
          success: false,
          error: `User not found (ID: ${id})`
        });
      }

      return res.status(200).json({
        success: true,
        message: `User #${id} updated successfully via ${req.method}.`,
        method: req.method,
        user: updatedUser
      });
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: err.message
      });
    }
  }

  /**
   * PATCH /api/user/:id or PATCH /api/users/:id
   * Partially update user attributes
   */
  async patch(req, res) {
    return this.update(req, res);
  }

  /**
   * DELETE /api/users/:id or DELETE /api/user/:id
   * Delete a user
   */
  async delete(req, res) {
    try {
      const { id } = req.params;
      const deletedUser = await this.model.delete(id);

      if (!deletedUser) {
        return res.status(404).json({
          success: false,
          error: `User not found (ID: ${id})`
        });
      }

      const remainingUsers = await this.model.count();

      return res.status(200).json({
        success: true,
        message: `User #${id} (${deletedUser.name}) deleted successfully.`,
        deletedUser,
        remainingUsers
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to delete user: ' + err.message
      });
    }
  }

  /**
   * GET /api/users/count
   * Return the total count of registered users
   */
  async count(req, res) {
    try {
      const count = await this.model.count();
      return res.status(200).json({
        success: true,
        count
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to count users: ' + err.message
      });
    }
  }

  /**
   * POST /api/register or POST /register
   * Register a new user account and optionally create linked 1:1 alumni profile
   */
  async register(req, res) {
    try {
      const {
        name,
        email,
        password,
        confirmPassword,
        role,
        department,
        graduationYear,
        company,
        jobTitle,
        location,
        industry,
        skills,
        isMentor,
        bio
      } = req.body || {};

      if (!name || !String(name).trim() || !email || !String(email).trim()) {
        return res.status(400).json({
          success: false,
          error: 'Full name and email address are required.'
        });
      }

      // Bots: a hidden form field people never see or fill in.
      if (req.body && typeof req.body.website === 'string' && req.body.website.trim()) {
        return res.status(400).json({ success: false, error: 'The sign-up could not be completed. Please try again.' });
      }
      const Domains = require('../services/email-domain.service');
      const cleanEmail = String(email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return res.status(400).json({ success: false, field: 'email', error: 'Please enter a valid email address.' });
      }
      if (Domains.isDisposable(cleanEmail)) {
        return res.status(400).json({ success: false, field: 'email', error: 'Temporary email addresses can\'t be used. Please sign up with an address you keep.' });
      }
      if (Domains.dnsCheckEnabled() && !(await Domains.hasMailServer(cleanEmail))) {
        return res.status(400).json({ success: false, field: 'email', error: `The domain "${Domains.domainOf(cleanEmail)}" doesn't accept email. Please check the address for typos.` });
      }

      const passwordError = validatePassword(password);
      if (passwordError) {
        return res.status(400).json({ success: false, error: passwordError });
      }
      if (confirmPassword !== undefined && String(password) !== String(confirmPassword)) {
        return res.status(400).json({
          success: false,
          error: 'Passwords do not match.'
        });
      }

      // Self-registration can never grant ADMIN; admins are promoted by another admin.
      const allowedRoles = ['ALUMNI', 'STUDENT'];
      const requestedRole = role ? String(role).trim().toUpperCase() : 'STUDENT';
      if (!allowedRoles.includes(requestedRole)) {
        return res.status(400).json({
          success: false,
          error: `Invalid role "${role}". Allowed roles: ${allowedRoles.join(', ')}.`
        });
      }

      const newUser = await this.model.create({
        name: String(name).trim(),
        email: String(email).trim(),
        role: requestedRole,
        department: department && String(department).trim() ? String(department).trim() : 'Belirtilmedi'
      });

      await this.model.setPasswordHash(newUser.id, await hashPassword(password));

      let alumniProfile = null;
      const shouldCreateAlumni =
        newUser.role === 'ALUMNI' &&
        (graduationYear || company || jobTitle || skills || bio || isMentor !== undefined);

      if (newUser.role === 'ALUMNI' || shouldCreateAlumni) {
        alumniProfile = await AlumniModel.create({
          name: newUser.name,
          graduationYear: Number(graduationYear) || 2024,
          department: newUser.department,
          company: company ? String(company).trim() : '',
          role: jobTitle ? String(jobTitle).trim() : '',
          location: location ? String(location).trim() : '',
          industry: industry ? String(industry).trim() : '',
          skills: skills || '',
          isMentor: Boolean(isMentor),
          bio: bio ? String(bio).trim() : '',
          userId: newUser.id
        });
      }

      // Later emails (digest, reminders) follow the language the member signed up in.
      require('../utils/mail-lang').remember(req, newUser);
      // Welcome + confirm-your-email message (never blocks or fails registration).
      const verification = await require('../services/email-verification.service')
        .sendVerification(req, newUser, { welcome: true })
        .catch(() => ({ emailDelivery: null }));
      const welcomeEmail = verification.emailDelivery;

      const token = await signin.startSession(req, res, newUser, 'password');
      return res.status(201).json({
        success: true,
        message: 'Registration completed successfully.',
        token,
        user: newUser,
        alumniProfile,
        welcomeEmail,
        ...(verification.devVerifyToken ? { devVerifyToken: verification.devVerifyToken } : {})
      });
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: err.message
      });
    }
  }

  /**
   * POST /api/login or POST /login
   * Sign in using email and password
   */
  async login(req, res) {
    try {
      const { email, password } = req.body || {};

      if (!email || !String(email).trim() || !password || !String(password)) {
        return res.status(400).json({
          success: false,
          error: 'Email address and password are required.'
        });
      }

      const user = await this.model.findByEmail(String(email).trim());
      const storedHash = user ? await this.model.getPasswordHash(user.id) : null;
      const valid = storedHash ? await verifyPassword(password, storedHash) : false;
      if (!user || !valid) {
        return res.status(401).json({
          success: false,
          error: user && !storedHash
            ? 'This account has no password yet. Use "Forgot password" to set one.'
            : 'Invalid email or password.'
        });
      }

      if (await Suspensions.isSuspended(user.id)) {
        return res.status(403).json({ success: false, error: SUSPENDED_MESSAGE, suspended: true });
      }

      // Two-step sign-in: the password was right; the code comes next (POST /api/login/2fa).
      const done = await signin.complete(req, res, user, { method: 'password' });
      if (done.mfaRequired) {
        return res.status(200).json({ success: true, mfaRequired: true, mfaToken: done.mfaToken });
      }
      const token = done.token;
      const alumniProfile = await AlumniModel.findByUserId(user.id).catch(() => null);

      return res.status(200).json({
        success: true,
        message: 'Signed in successfully.',
        token,
        user,
        alumniProfile
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Login failed: ' + err.message
      });
    }
  }

  /**
   * POST /api/logout or POST /logout
   * End current user session and revoke active token
   */
  async logout(req, res) {
    const token = extractToken(req);
    const revoked = revokeToken(token);
    const claims = req.auth && req.auth.claims;
    if (claims && claims.sid) await Sessions.revoke(claims.sid).catch(() => null);
    clearSessionCookie(res);
    return res.status(200).json({
      success: true,
      message: 'Signed out successfully.',
      tokenRevoked: revoked
    });
  }

  /**
   * POST /api/forgot-password or POST /forgot-password
   * Generate a time-limited password reset token and dispatch it via Mailtrap
   */
  async forgotPassword(req, res) {
    try {
      const { email } = req.body || {};

      if (!email || !String(email).trim()) {
        return res.status(400).json({
          success: false,
          error: 'Email address is required.'
        });
      }

      const normalizedEmail = String(email).trim();
      const user = await this.model.findByEmail(normalizedEmail);
      if (!user) {
        // Same answer as for a real account, so the endpoint can't be used to discover emails.
        return res.status(200).json({
          success: true,
          message: 'If an account exists for that email, reset instructions have been sent.'
        });
      }

      // Remove any previous active tokens for this user
      for (const [existingToken, entry] of this.resetTokens.entries()) {
        if (entry.email === user.email) {
          this.resetTokens.delete(existingToken);
        }
      }

      const expiresInMinutes = 15;
      const token = crypto.randomBytes(24).toString('hex');
      const expiresAt = Date.now() + expiresInMinutes * 60 * 1000;
      this.resetTokens.set(token, {
        email: user.email,
        userId: user.id,
        expiresAt
      });

      const clientUrl = require('../utils/site-url').siteUrl(req);
      const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(token)}`;

      const emailDelivery = await MailtrapService.sendPasswordResetEmail(user, {
        token,
        resetUrl,
        expiresInMinutes,
        lang: await require('../utils/mail-lang').forUser(req, user)
      });

      const responsePayload = {
        success: true,
        message: emailDelivery && emailDelivery.simulated
          ? 'Password reset token generated (Mailtrap simulated locally).'
          : 'Password reset instructions have been emailed to your address.',
        expiresInMinutes,
        emailDelivery
      };

      // Expose devResetToken only in local development; in production it would let anyone reset any password.
      if (emailDelivery && emailDelivery.simulated && process.env.NODE_ENV !== 'production') {
        responsePayload.devResetToken = token;
      }

      return res.status(200).json(responsePayload);
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to process password reset request: ' + err.message
      });
    }
  }

  /**
   * POST /api/reset-password or POST /reset-password
   * Validate reset token, update password, and send confirmation email via Mailtrap
   */
  async resetPassword(req, res) {
    try {
      const { token, password, confirmPassword } = req.body || {};

      if (!token || !String(token).trim()) {
        return res.status(400).json({
          success: false,
          error: 'Password reset token is required.'
        });
      }

      const passwordError = validatePassword(password);
      if (passwordError) {
        return res.status(400).json({ success: false, error: passwordError });
      }

      if (confirmPassword !== undefined && String(password) !== String(confirmPassword)) {
        return res.status(400).json({
          success: false,
          error: 'Passwords do not match.'
        });
      }

      const trimmedToken = String(token).trim();
      const entry = this.resetTokens.get(trimmedToken);
      if (!entry) {
        return res.status(400).json({
          success: false,
          error: 'Invalid or already used password reset token.'
        });
      }

      if (Date.now() > entry.expiresAt) {
        this.resetTokens.delete(trimmedToken);
        return res.status(400).json({
          success: false,
          error: 'Password reset token has expired. Please request a new one.'
        });
      }

      const user = await this.model.findByEmail(entry.email);
      if (!user) {
        this.resetTokens.delete(trimmedToken);
        return res.status(404).json({
          success: false,
          error: 'Account associated with this reset token no longer exists.'
        });
      }

      await this.model.setPasswordHash(user.id, await hashPassword(password));
      this.resetTokens.delete(trimmedToken);
      // A new password signs out every device (someone else may have known the old one).
      await Sessions.revokeAll(user.id);

      const confirmationEmail = await MailtrapService.sendPasswordChangedEmail(user, { lang: await require('../utils/mail-lang').forUser(req, user) }).catch(() => null);

      return res.status(200).json({
        success: true,
        message: 'Your password has been updated successfully. You can now sign in.',
        confirmationEmail
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to reset password: ' + err.message
      });
    }
  }

  /**
   * GET /api/auth/google/config
   * Expose Google Identity Services public Client ID & availability to the frontend
   */
  async googleAuthConfig(req, res) {
    return res.status(200).json({
      success: true,
      ...GoogleAuthService.getPublicConfig()
    });
  }

  /**
   * POST /api/auth/google
   * Verify Google ID token and sign in or register a user account
   */
  async googleAuth(req, res) {
    try {
      const {
        credential,
        role,
        department,
        graduationYear,
        company,
        jobTitle,
        location,
        industry,
        skills,
        isMentor,
        bio
      } = req.body || {};

      const googleProfile = await GoogleAuthService.verifyIdToken(credential);

      let user = await this.model.findByEmail(googleProfile.email);
      let isNewUser = false;
      const Verification = require('../services/email-verification.service');
      let alumniProfile = null;
      let welcomeEmail = null;

      if (!user) {
        isNewUser = true;
        const allowedGoogleRoles = ['STUDENT', 'ALUMNI'];
        const requestedRole = role ? String(role).trim().toUpperCase() : 'STUDENT';
        const safeRole = allowedGoogleRoles.includes(requestedRole) ? requestedRole : 'STUDENT';

        user = await this.model.create({
          name: googleProfile.name,
          email: googleProfile.email,
          role: safeRole,
          department: department && String(department).trim() ? String(department).trim() : 'Belirtilmedi'
        });

        if (user.role === 'ALUMNI') {
          alumniProfile = await AlumniModel.create({
            name: user.name,
            graduationYear: Number(graduationYear) || 2024,
            department: user.department,
            company: company ? String(company).trim() : '',
            role: jobTitle ? String(jobTitle).trim() : '',
            location: location ? String(location).trim() : '',
            industry: industry ? String(industry).trim() : '',
            skills: skills || '',
            isMentor: Boolean(isMentor),
            bio: bio ? String(bio).trim() : '',
            userId: user.id
          });
        }

        // Dispatch welcome email via Mailtrap outbound service
        require('../utils/mail-lang').remember(req, user);
        welcomeEmail = await MailtrapService.sendWelcomeEmail(user, { lang: await require('../utils/mail-lang').forUser(req, user) }).catch(() => null);
      } else {
        alumniProfile = await AlumniModel.findByUserId(user.id).catch(() => null);
      }

      if (!isNewUser && await Suspensions.isSuspended(user.id)) {
        return res.status(403).json({ success: false, error: SUSPENDED_MESSAGE, suspended: true });
      }

      // Google only returns verified addresses (checked in GoogleAuthService).
      user = await Verification.markVerified(user);
      const done = await signin.complete(req, res, user, { method: 'google' });
      if (done.mfaRequired) {
        return res.status(200).json({ success: true, provider: 'google', mfaRequired: true, mfaToken: done.mfaToken });
      }
      const token = done.token;

      return res.status(isNewUser ? 201 : 200).json({
        success: true,
        provider: 'google',
        isNewUser,
        message: isNewUser
          ? 'Account registered with Google successfully.'
          : 'Signed in with Google successfully.',
        token,
        user,
        googleProfile: {
          picture: googleProfile.picture,
          emailVerified: googleProfile.emailVerified
        },
        alumniProfile,
        welcomeEmail
      });
    } catch (err) {
      const statusCode = err.statusCode || 400;
      return res.status(statusCode).json({
        success: false,
        error: err.message || 'Google authentication failed.'
      });
    }
  }

  /**
   * GET /api/me or GET /api/auth/me
   * Return the currently authenticated user profile
   */
  async me(req, res) {
    const alumniProfile = req.user && req.user.id
      ? await AlumniModel.findByUserId(req.user.id).catch(() => null)
      : null;

    return res.status(200).json({
      success: true,
      authenticated: true,
      user: req.user,
      alumniProfile
    });
  }

  /**
   * POST /api/admin/assign-me
   * Ensure the current user (defaulting to Eren Kılıç) holds the ADMIN role and issue an ADMIN token
   */
  async assignAdminToMe(req, res) {
    // Removed: this endpoint let anyone obtain an ADMIN token. Admins are promoted via PATCH /api/users/:id by another admin.
    return res.status(410).json({
      success: false,
      error: 'This endpoint has been removed. Ask an existing admin to change your role.'
    });
  }

  /**
   * GET /api/admin/overview
   * Aggregated overview across all 5 system entities for ADMIN users
   */
  async adminOverview(req, res) {
    try {
      const [users, alumni, announcements, jobs, applications] = await Promise.all([
        this.model.findAll(),
        AlumniModel.findAll(),
        AnnouncementModel.findAll(),
        JobPostingModel.findAll(),
        ApplicationModel.findAll()
      ]);

      return res.status(200).json({
        success: true,
        admin: req.user,
        counts: {
          users: users.length,
          alumni: alumni.length,
          announcements: announcements.length,
          jobs: jobs.length,
          applications: applications.length
        },
        data: {
          users,
          alumni,
          announcements,
          jobs,
          applications
        }
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: 'Failed to load admin overview: ' + err.message
      });
    }
  }
}

// Export singleton instance as default, and class definition
const apiUserController = new ApiUserController();

module.exports = apiUserController;
module.exports.ApiUserController = ApiUserController;
