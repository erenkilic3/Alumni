const crypto = require('crypto');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const AnnouncementModel = require('../models/announcement.model');
const JobPostingModel = require('../models/job-posting.model');
const ApplicationModel = require('../models/application.model');
const { MailtrapService, GoogleAuthService } = require('../services');
const { issueToken, extractToken, revokeToken } = require('../middlewares/auth.middleware');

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

      return res.status(200).json({
        success: true,
        count: users.length,
        users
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

      if (password !== undefined && password !== null && String(password).length > 0) {
        if (String(password).length < 6) {
          return res.status(400).json({
            success: false,
            error: 'Password must be at least 6 characters long.'
          });
        }
        if (confirmPassword !== undefined && String(password) !== String(confirmPassword)) {
          return res.status(400).json({
            success: false,
            error: 'Passwords do not match.'
          });
        }
      }

      const allowedRoles = ['ADMIN', 'ALUMNI', 'STUDENT'];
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

      if (password !== undefined && password !== null && String(password).length > 0) {
        this.passwords.set(newUser.email, String(password));
      }

      let alumniProfile = null;
      const shouldCreateAlumni =
        newUser.role === 'ALUMNI' &&
        (graduationYear || company || jobTitle || skills || bio || isMentor !== undefined);

      if (newUser.role === 'ALUMNI' || shouldCreateAlumni) {
        alumniProfile = await AlumniModel.create({
          name: newUser.name,
          graduationYear: Number(graduationYear) || 2024,
          department: newUser.department,
          company: company && String(company).trim() ? String(company).trim() : 'Freelance / Independent',
          role: jobTitle && String(jobTitle).trim() ? String(jobTitle).trim() : 'Alumni Member',
          location: location && String(location).trim() ? String(location).trim() : 'Remote',
          industry: industry && String(industry).trim() ? String(industry).trim() : 'Technology',
          skills: skills || '',
          isMentor: Boolean(isMentor),
          bio: bio ? String(bio).trim() : '',
          userId: newUser.id
        });
      }

      // Dispatch welcome email via Mailtrap outbound service (never blocks/fails registration)
      const welcomeEmail = await MailtrapService.sendWelcomeEmail(newUser).catch(() => null);

      return res.status(201).json({
        success: true,
        message: 'Registration completed successfully.',
        token: issueToken(newUser),
        user: newUser,
        alumniProfile,
        welcomeEmail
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
      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Invalid email or password. No account found for this email.'
        });
      }

      if (this.passwords.has(user.email) && this.passwords.get(user.email) !== String(password)) {
        return res.status(401).json({
          success: false,
          error: 'Invalid email or password.'
        });
      }

      const alumniProfile = await AlumniModel.findByUserId(user.id).catch(() => null);
      const token = issueToken(user);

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
        return res.status(404).json({
          success: false,
          error: 'No account found with that email address.'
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

      const clientUrl = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');
      const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(token)}`;

      const emailDelivery = await MailtrapService.sendPasswordResetEmail(user, {
        token,
        resetUrl,
        expiresInMinutes
      });

      const responsePayload = {
        success: true,
        message: emailDelivery && emailDelivery.simulated
          ? 'Password reset token generated (Mailtrap simulated locally).'
          : 'Password reset instructions have been emailed to your address.',
        expiresInMinutes,
        emailDelivery
      };

      // Expose devResetToken only when simulated locally so developers can still test without credentials
      if (emailDelivery && emailDelivery.simulated) {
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

      if (!password || String(password).length < 6) {
        return res.status(400).json({
          success: false,
          error: 'New password must be at least 6 characters long.'
        });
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

      this.passwords.set(user.email, String(password));
      this.resetTokens.delete(trimmedToken);

      const confirmationEmail = await MailtrapService.sendPasswordChangedEmail(user).catch(() => null);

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
            company: company && String(company).trim() ? String(company).trim() : 'Freelance / Independent',
            role: jobTitle && String(jobTitle).trim() ? String(jobTitle).trim() : 'Alumni Member',
            location: location && String(location).trim() ? String(location).trim() : 'Remote',
            industry: industry && String(industry).trim() ? String(industry).trim() : 'Technology',
            skills: skills || '',
            isMentor: Boolean(isMentor),
            bio: bio ? String(bio).trim() : '',
            userId: user.id
          });
        }

        // Dispatch welcome email via Mailtrap outbound service
        welcomeEmail = await MailtrapService.sendWelcomeEmail(user).catch(() => null);
      } else {
        alumniProfile = await AlumniModel.findByUserId(user.id).catch(() => null);
      }

      const token = issueToken(user);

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
    try {
      const { userId, email, name, department } = req.body || {};
      let target = null;

      if (userId) {
        target = await this.model.findById(userId);
      }
      if (!target && email) {
        target = await this.model.findByEmail(String(email).trim());
      }
      if (!target && req.user && req.user.id) {
        target = await this.model.findById(req.user.id);
      }
      if (!target) {
        target = (await this.model.findByEmail('eren@alumni.edu')) || (await this.model.findById('1'));
      }

      if (!target) {
        target = await this.model.create({
          name: name && String(name).trim() ? String(name).trim() : 'Eren Kılıç',
          email: email && String(email).trim() ? String(email).trim() : 'eren@alumni.edu',
          role: 'ADMIN',
          department: department && String(department).trim() ? String(department).trim() : 'Software Engineering'
        });
      } else if (String(target.role).toUpperCase() !== 'ADMIN') {
        target = await this.model.update(target.id, { role: 'ADMIN' }, true);
      }

      const token = issueToken(target);
      return res.status(200).json({
        success: true,
        message: `ADMIN role assigned to ${target.name}`,
        token,
        user: target
      });
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: 'Failed to assign ADMIN role: ' + err.message
      });
    }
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
