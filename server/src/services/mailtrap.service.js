/**
 * Mailtrap Outbound Mailing Service
 *
 * Integrates with Mailtrap Email API (https://docs.mailtrap.io/api-docs):
 * - Sandbox (Testing) API:    POST https://sandbox.api.mailtrap.io/api/send/{inbox_id}
 * - Production Sending API:   POST https://send.api.mailtrap.io/api/send
 *
 * When a Resend key is set (RESEND_API_KEY, or MAIL_PROVIDER=resend), every email goes out through
 * Resend instead (POST https://api.resend.com/emails), unless the caller passes Mailtrap settings
 * or provider: 'mailtrap'. Sender: RESEND_FROM_EMAIL's address with this school's name.
 *
 * Uses native Node.js fetch() with zero external dependencies.
 * Keeps an in-memory delivery history log for the Admin Mail Test Page.
 */
const Branding = require('./branding.service');

const MAX_HISTORY = 50;

class MailtrapService {
  constructor() {
    this.history = [];
  }

  /**
   * Read active Mailtrap configuration from environment variables
   * @param {Object} [overrides={}]
   */
  getConfig(overrides = {}) {
    const mode = String(overrides.mode || process.env.MAILTRAP_MODE || 'sandbox').toLowerCase() === 'production'
      ? 'production'
      : 'sandbox';
    const apiToken = (overrides.apiToken !== undefined && String(overrides.apiToken).trim())
      ? String(overrides.apiToken).trim()
      : (process.env.MAILTRAP_API_TOKEN || '').trim();
    const inboxId = (overrides.inboxId !== undefined && String(overrides.inboxId).trim())
      ? String(overrides.inboxId).trim()
      : (process.env.MAILTRAP_INBOX_ID || '').trim();
    const fromEmail = (overrides.fromEmail && String(overrides.fromEmail).trim())
      || (process.env.MAILTRAP_FROM_EMAIL || process.env.MAIL_FROM_EMAIL || 'noreply@alumni.edu').trim();
    const fromName = (overrides.fromName && String(overrides.fromName).trim())
      || (process.env.MAILTRAP_FROM_NAME || 'AlumniSphere').trim();

    const endpoint = mode === 'sandbox'
      ? `https://sandbox.api.mailtrap.io/api/send/${inboxId || '{inbox_id}'}`
      : 'https://send.api.mailtrap.io/api/send';

    return {
      mode,
      apiToken,
      inboxId,
      fromEmail,
      fromName,
      endpoint,
      configured: Boolean(apiToken && (mode === 'production' || inboxId))
    };
  }

  /**
   * Which service sends mail by default: 'resend' when a Resend key is set (or MAIL_PROVIDER says
   * so and a key exists), otherwise 'mailtrap'.
   */
  activeProvider() {
    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const wanted = String(process.env.MAIL_PROVIDER || '').trim().toLowerCase();
    if (!resendKey) return 'mailtrap';
    return wanted && wanted !== 'resend' ? 'mailtrap' : 'resend';
  }

  /** The bare address in RESEND_FROM_EMAIL ("Name <a@b>" or "a@b"). */
  resendFromAddress() {
    const raw = (process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev').trim().replace(/^"|"$/g, '');
    const m = raw.match(/<([^>]+)>/);
    return (m ? m[1] : raw).trim();
  }

  async sendViaResend({ recipients, payload, fromName }) {
    const name = String(fromName || 'AlumniSphere').replace(/[<>"\r\n]/g, '').trim() || 'AlumniSphere';
    const from = `${name} <${this.resendFromAddress()}>`;
    const body = {
      from,
      to: recipients.map((r) => r.email),
      subject: payload.subject,
      ...(payload.html ? { html: payload.html } : {}),
      ...(payload.text ? { text: payload.text } : {})
    };
    const endpoint = 'https://api.resend.com/emails';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${(process.env.RESEND_API_KEY || '').trim()}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body)
    });
    const rawText = await response.text();
    let providerResponse = {};
    try { providerResponse = rawText ? JSON.parse(rawText) : {}; } catch (e) { providerResponse = { raw: rawText }; }
    const to = recipients.map((r) => r.email).join(', ');

    if (!response.ok) {
      const errMsg = providerResponse.message || providerResponse.error || `Resend API returned HTTP ${response.status}`;
      const delivery = this.recordHistory({
        status: 'FAILED', httpStatus: response.status, mode: 'resend', endpoint, to,
        subject: payload.subject, category: payload.category, error: errMsg
      });
      const err = new Error(errMsg);
      err.statusCode = response.status;
      err.delivery = delivery;
      err.providerResponse = providerResponse;
      throw err;
    }

    const delivery = this.recordHistory({
      status: 'SENT', httpStatus: response.status, mode: 'resend', endpoint, to,
      subject: payload.subject, category: payload.category, messageIds: providerResponse.id ? [providerResponse.id] : []
    });
    console.log(`📧 Resend SENT -> ${recipients.length} recipient(s) | "${payload.subject}" | id=${providerResponse.id || '-'}`);
    return {
      success: true,
      simulated: false,
      provider: 'resend',
      delivery,
      providerResponse: { ...providerResponse, message_ids: delivery.messageIds }
    };
  }

  /**
   * Return sanitized configuration safe to expose to the Admin UI
   */
  getPublicConfig() {
    const cfg = this.getConfig();
    const tokenMasked = cfg.apiToken
      ? `${cfg.apiToken.slice(0, 4)}••••${cfg.apiToken.slice(-4)}`
      : null;

    return {
      provider: 'Mailtrap Email API',
      docsUrl: 'https://docs.mailtrap.io/api-docs',
      mode: cfg.mode,
      inboxId: cfg.inboxId || null,
      fromEmail: cfg.fromEmail,
      fromName: cfg.fromName,
      endpoint: cfg.endpoint,
      configured: cfg.configured,
      tokenMasked
    };
  }

  /**
   * Record a delivery attempt in memory
   * @param {Object} entry
   */
  recordHistory(entry) {
    this.history.unshift({
      id: `mail_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry
    });
    if (this.history.length > MAX_HISTORY) {
      this.history.length = MAX_HISTORY;
    }
    return this.history[0];
  }

  /**
   * Retrieve recent delivery attempts
   */
  getHistory() {
    return [...this.history];
  }

  /**
   * Send an email via Mailtrap HTTP API (or simulate in dry-run / unconfigured fallback mode)
   * @param {Object} params
   */
  async sendEmail({
    to,
    toName = '',
    fromEmail,
    fromName,
    subject,
    text = '',
    html = '',
    category = 'AlumniSphere Notification',
    mode,
    inboxId,
    apiToken,
    provider,
    dryRun = false
  } = {}) {
    if (!to || !String(to).trim()) {
      throw new Error('Recipient email ("to") is required.');
    }
    if (!subject || !String(subject).trim()) {
      throw new Error('Email subject ("subject") is required.');
    }

    const recipients = Array.isArray(to)
      ? to.map((item) => (typeof item === 'string' ? { email: item.trim() } : item)).filter((r) => r && r.email)
      : [{ email: String(to).trim(), ...(toName ? { name: String(toName).trim() } : {}) }];

    if (!recipients.length) {
      throw new Error('At least one valid recipient email is required.');
    }

    const cfg = this.getConfig({ mode, inboxId, apiToken, fromEmail, fromName });
    // This school's name in place of the product name (see branding.service).
    cfg.fromName = Branding.apply(cfg.fromName);
    subject = Branding.apply(subject);
    text = Branding.apply(text);
    html = Branding.apply(html);

    const payload = {
      from: {
        email: cfg.fromEmail,
        name: cfg.fromName
      },
      to: recipients,
      subject: String(subject).trim(),
      category: String(category || 'AlumniSphere Notification').trim()
    };

    if (text && String(text).trim()) {
      payload.text = String(text);
    }
    if (html && String(html).trim()) {
      payload.html = String(html);
    }
    if (!payload.text && !payload.html) {
      payload.text = payload.subject;
    }

    // Resend, unless this call asked for Mailtrap (explicitly or by passing its settings).
    const mailtrapAsked = provider === 'mailtrap' || [mode, inboxId, apiToken].some((v) => v !== undefined && v !== null && String(v).trim() !== '');
    if (!dryRun && !mailtrapAsked && this.activeProvider() === 'resend') {
      return this.sendViaResend({ recipients, payload, fromName: cfg.fromName });
    }

    // Dry-run or missing credentials fallback
    if (dryRun || !cfg.apiToken || (cfg.mode === 'sandbox' && !cfg.inboxId)) {
      const reason = dryRun
        ? 'Dry-run simulation requested.'
        : (!cfg.apiToken
          ? 'MAILTRAP_API_TOKEN is not configured; simulated locally.'
          : 'MAILTRAP_INBOX_ID is required for Mailtrap Sandbox mode; simulated locally.');

      const delivery = this.recordHistory({
        status: 'SIMULATED',
        mode: cfg.mode,
        endpoint: cfg.endpoint,
        to: recipients.map((r) => r.email).join(', '),
        subject: payload.subject,
        category: payload.category,
        reason,
        payload
      });

      return {
        success: true,
        simulated: true,
        reason,
        delivery,
        providerResponse: {
          success: true,
          simulated: true,
          message_ids: [delivery.id]
        }
      };
    }

    const response = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const rawText = await response.text();
    let providerResponse = {};
    try {
      providerResponse = rawText ? JSON.parse(rawText) : {};
    } catch (e) {
      providerResponse = { raw: rawText };
    }

    if (!response.ok) {
      const errMsg = Array.isArray(providerResponse.errors)
        ? providerResponse.errors.join('; ')
        : (providerResponse.error || providerResponse.message || `Mailtrap API returned HTTP ${response.status}`);

      const delivery = this.recordHistory({
        status: 'FAILED',
        httpStatus: response.status,
        mode: cfg.mode,
        endpoint: cfg.endpoint,
        to: recipients.map((r) => r.email).join(', '),
        subject: payload.subject,
        category: payload.category,
        error: errMsg
      });

      const err = new Error(errMsg);
      err.statusCode = response.status;
      err.delivery = delivery;
      err.providerResponse = providerResponse;
      throw err;
    }

    const delivery = this.recordHistory({
      status: 'SENT',
      httpStatus: response.status,
      mode: cfg.mode,
      endpoint: cfg.endpoint,
      to: recipients.map((r) => r.email).join(', '),
      subject: payload.subject,
      category: payload.category,
      messageIds: providerResponse.message_ids || []
    });

    console.log(`📧 Mailtrap SENT (${cfg.mode}) -> ${delivery.to} | "${payload.subject}" | ids=${JSON.stringify(delivery.messageIds)}`);

    return {
      success: true,
      simulated: false,
      delivery,
      providerResponse
    };
  }

  /**
   * Escape HTML special characters for safe email templates
   * @param {string} value
   */
  escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Non-blocking helper for sending a welcome email after registration
   * @param {Object} user
   */
  async sendWelcomeEmail(user) {
    if (!user || !user.email) return null;
    const clientUrl = require('../utils/site-url').siteUrl();
    const safeName = this.escapeHtml(user.name || 'Member');
    const safeRole = this.escapeHtml(user.role || 'STUDENT');
    const safeDept = this.escapeHtml(user.department || 'University');
    const loginUrl = `${clientUrl}/login`;

    try {
      const result = await this.sendEmail({
        to: user.email,
        toName: user.name,
        subject: `Welcome to AlumniSphere, ${user.name}!`,
        text: [
          `Hello ${user.name},`,
          '',
          `Welcome to AlumniSphere! Your account is now active.`,
          `Role: ${user.role || 'STUDENT'}`,
          `Department: ${user.department || 'University'}`,
          '',
          `Sign in to your portal: ${loginUrl}`,
          '',
          'Connections that outlast graduation.'
        ].join('\n'),
        html: `
          <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #fbfaf6; border: 1px solid #d8d8cf; color: #1d2b24;">
            <p style="margin: 0 0 10px; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #b75e45; font-weight: 600;">ALUMNISPHERE &middot; WELCOME</p>
            <h2 style="margin: 0 0 14px; font-family: Georgia, serif; font-weight: 500; font-size: 26px; color: #1d2b24;">Welcome to AlumniSphere, ${safeName}!</h2>
            <p style="margin: 0 0 16px; line-height: 1.6; color: #415149;">Your university alumni &amp; student network account is now active.</p>
            <div style="padding: 14px 16px; background: #f5f3ed; border-left: 3px solid #245442; margin: 0 0 20px; font-size: 14px;">
              <strong>Role:</strong> ${safeRole}<br>
              <strong>Department:</strong> ${safeDept}
            </div>
            <p style="margin: 0 0 22px;">
              <a href="${loginUrl}" style="display: inline-block; padding: 10px 18px; background: #245442; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px;">Open AlumniSphere &rarr;</a>
            </p>
            <p style="margin: 0; font-size: 12px; color: #6b756e;">Connections that outlast graduation.</p>
          </div>
        `,
        category: 'Member Registration'
      });

      return {
        sent: !result.simulated,
        simulated: Boolean(result.simulated),
        status: result.delivery?.status || (result.simulated ? 'SIMULATED' : 'SENT'),
        mode: result.delivery?.mode || this.getConfig().mode,
        reason: result.reason || null
      };
    } catch (err) {
      console.warn('⚠️ Mailtrap welcome email failed (non-blocking):', err.message);
      return {
        sent: false,
        simulated: false,
        status: 'FAILED',
        mode: this.getConfig().mode,
        error: err.message
      };
    }
  }

  /**
   * Send a password reset email containing a secure one-time link & token
   * @param {Object} user
   * @param {Object} options
   * @param {string} options.token
   * @param {string} options.resetUrl
   * @param {number} [options.expiresInMinutes=15]
   */
  async sendPasswordResetEmail(user, { token, resetUrl, expiresInMinutes = 15 } = {}) {
    if (!user || !user.email) {
      throw new Error('Recipient user email is required for password reset.');
    }

    const safeName = this.escapeHtml(user.name || 'Member');
    const safeToken = this.escapeHtml(token);
    const safeUrl = this.escapeHtml(resetUrl);

    try {
      const result = await this.sendEmail({
        to: user.email,
        toName: user.name,
        subject: 'Reset your AlumniSphere password',
        text: [
          `Hello ${user.name || 'Member'},`,
          '',
          'We received a request to reset your AlumniSphere password.',
          `Open the link below within ${expiresInMinutes} minutes to set a new password:`,
          resetUrl,
          '',
          `Or paste this reset token manually: ${token}`,
          '',
          'If you did not request a password reset, you can safely ignore this email.'
        ].join('\n'),
        html: `
          <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #fbfaf6; border: 1px solid #d8d8cf; color: #1d2b24;">
            <p style="margin: 0 0 10px; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #b75e45; font-weight: 600;">ALUMNISPHERE &middot; PASSWORD RESET</p>
            <h2 style="margin: 0 0 14px; font-family: Georgia, serif; font-weight: 500; font-size: 26px; color: #1d2b24;">Reset your password</h2>
            <p style="margin: 0 0 16px; line-height: 1.6; color: #415149;">Hello ${safeName}, we received a request to reset the password for your AlumniSphere account.</p>
            <p style="margin: 0 0 20px;">
              <a href="${safeUrl}" style="display: inline-block; padding: 11px 20px; background: #245442; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px;">Reset Password &rarr;</a>
            </p>
            <div style="padding: 12px 14px; background: #f5f3ed; border: 1px solid #d8d8cf; margin: 0 0 18px; font-family: monospace; font-size: 12px; word-break: break-all;">
              <strong>Reset Token:</strong> ${safeToken}
            </div>
            <p style="margin: 0 0 8px; font-size: 13px; color: #415149;">This link and token expire in <strong>${expiresInMinutes} minutes</strong>.</p>
            <p style="margin: 0; font-size: 12px; color: #6b756e;">If you did not request this change, you can safely ignore this email.</p>
          </div>
        `,
        category: 'Password Reset'
      });

      return {
        sent: !result.simulated,
        simulated: Boolean(result.simulated),
        status: result.delivery?.status || (result.simulated ? 'SIMULATED' : 'SENT'),
        mode: result.delivery?.mode || this.getConfig().mode,
        reason: result.reason || null
      };
    } catch (err) {
      console.warn('⚠️ Mailtrap password reset email failed:', err.message);
      return {
        sent: false,
        simulated: false,
        status: 'FAILED',
        mode: this.getConfig().mode,
        error: err.message
      };
    }
  }

  /**
   * Ask a member to confirm their email address (sent on sign-up and on request)
   * @param {Object} user
   * @param {{ verifyUrl: string, expiresInHours?: number, welcome?: boolean }} options
   */
  async sendVerificationEmail(user, { verifyUrl, expiresInHours = 48, welcome = false } = {}) {
    if (!user || !user.email) throw new Error('Recipient user email is required for verification.');
    const safeName = this.escapeHtml(user.name || 'there');
    const safeUrl = this.escapeHtml(verifyUrl);
    const intro = welcome
      ? 'Welcome to AlumniSphere! Please confirm this is your email address so classmates and students know your profile is genuine.'
      : 'Please confirm this is your email address so classmates and students know your profile is genuine.';
    try {
      const result = await this.sendEmail({
        to: user.email,
        toName: user.name,
        subject: welcome ? 'Welcome to AlumniSphere — confirm your email' : 'Confirm your AlumniSphere email',
        text: [
          `Hello ${user.name || 'there'},`,
          '',
          intro,
          '',
          `Confirm your email (link valid for ${expiresInHours} hours):`,
          verifyUrl,
          '',
          "If you didn't create an AlumniSphere account, you can ignore this email."
        ].join('\n'),
        html: `
          <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; color: #111827;">
            <p style="margin: 0 0 10px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; font-weight: 600;">AlumniSphere</p>
            <h2 style="margin: 0 0 14px; font-size: 22px; font-weight: 600;">Confirm your email</h2>
            <p style="margin: 0 0 20px; line-height: 1.6; color: #374151;">Hello ${safeName}, ${this.escapeHtml(intro.charAt(0).toLowerCase() + intro.slice(1))}</p>
            <p style="margin: 0 0 20px;">
              <a href="${safeUrl}" style="display: inline-block; padding: 11px 20px; background: #111827; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">Confirm email</a>
            </p>
            <p style="margin: 0 0 8px; font-size: 13px; color: #6b7280;">The link is valid for ${expiresInHours} hours.</p>
            <p style="margin: 0; font-size: 12px; color: #9ca3af;">If you didn't create an AlumniSphere account, you can ignore this email.</p>
          </div>
        `,
        category: 'Email Verification'
      });
      return {
        sent: !result.simulated,
        simulated: Boolean(result.simulated),
        status: result.delivery?.status || (result.simulated ? 'SIMULATED' : 'SENT'),
        reason: result.reason || null
      };
    } catch (err) {
      console.warn('⚠️ Verification email failed:', err.message);
      return { sent: false, simulated: false, status: 'FAILED', error: err.message };
    }
  }

  /**
   * Non-blocking security confirmation email after a password is updated
   * @param {Object} user
   */
  async sendPasswordChangedEmail(user) {
    if (!user || !user.email) return null;
    const clientUrl = require('../utils/site-url').siteUrl();
    const safeName = this.escapeHtml(user.name || 'Member');
    const loginUrl = `${clientUrl}/login`;

    try {
      const result = await this.sendEmail({
        to: user.email,
        toName: user.name,
        subject: 'Your AlumniSphere password has been updated',
        text: [
          `Hello ${user.name || 'Member'},`,
          '',
          'Your AlumniSphere account password was successfully updated.',
          `You can now sign in at: ${loginUrl}`,
          '',
          'If you did not make this change, please contact your administrator immediately.'
        ].join('\n'),
        html: `
          <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #fbfaf6; border: 1px solid #d8d8cf; color: #1d2b24;">
            <p style="margin: 0 0 10px; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #245442; font-weight: 600;">ALUMNISPHERE &middot; SECURITY NOTICE</p>
            <h2 style="margin: 0 0 14px; font-family: Georgia, serif; font-weight: 500; font-size: 24px; color: #1d2b24;">Password updated successfully</h2>
            <p style="margin: 0 0 16px; line-height: 1.6; color: #415149;">Hello ${safeName}, your AlumniSphere password has been changed.</p>
            <p style="margin: 0 0 20px;">
              <a href="${loginUrl}" style="display: inline-block; padding: 10px 18px; background: #245442; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px;">Sign In Now &rarr;</a>
            </p>
            <p style="margin: 0; font-size: 12px; color: #6b756e;">If you did not perform this action, please contact your university administrator immediately.</p>
          </div>
        `,
        category: 'Security Alert'
      });

      return {
        sent: !result.simulated,
        simulated: Boolean(result.simulated),
        status: result.delivery?.status || (result.simulated ? 'SIMULATED' : 'SENT'),
        mode: result.delivery?.mode || this.getConfig().mode,
        reason: result.reason || null
      };
    } catch (err) {
      console.warn('⚠️ Mailtrap password changed email failed (non-blocking):', err.message);
      return {
        sent: false,
        simulated: false,
        status: 'FAILED',
        mode: this.getConfig().mode,
        error: err.message
      };
    }
  }
}

const mailtrapService = new MailtrapService();

module.exports = mailtrapService;
module.exports.MailtrapService = MailtrapService;
