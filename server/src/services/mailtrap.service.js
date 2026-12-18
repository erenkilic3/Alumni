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
const Templates = require('./mail-templates');
const EmailLog = require('../models/email-log.model');

// Sent even to an address that marked our mail as spam: the member asked for these just now.
const REQUESTED = ['Password Reset', 'Email Verification', 'Security Alert'];
// Mass mailings. They stop at 80% of the daily limit so account emails always have room.
const BULK = ['Newsletter', 'Weekly Digest', 'Verification Reminder', 'Event Reminder', 'Event Feedback'];
const dailyLimit = () => Math.max(1, Number(process.env.MAIL_DAILY_LIMIT) || 100);
const startOfDayUtc = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d; };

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
   * Why an email must not go out, or null. One recipient is the normal case; for a list,
   * it is blocked only when every address is.
   * @returns {Promise<null|{code: string, reason: string}>}
   */
  async checkBlocked(recipients, category) {
    let blocked = 0;
    let last = null;
    for (const r of recipients) {
      const sup = await EmailLog.getSuppression(r.email).catch(() => null);
      if (sup && (sup.reason === 'bounce' || !REQUESTED.includes(category))) {
        blocked += 1;
        last = sup.reason === 'bounce'
          ? { code: 'bounced', reason: 'Email to this address bounced before, so no more is sent to it.' }
          : { code: 'complained', reason: 'This address marked our email as spam, so only emails the member asks for are sent.' };
      }
    }
    if (blocked && blocked === recipients.length) return last;
    if (BULK.includes(category)) {
      const today = await EmailLog.countSince(startOfDayUtc()).catch(() => 0);
      if (today >= Math.floor(dailyLimit() * 0.8)) {
        return { code: 'daily_limit', reason: `Today's sending limit for mass email is reached (${Math.floor(dailyLimit() * 0.8)} of ${dailyLimit()}). The rest goes out tomorrow.` };
      }
    }
    return null;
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
    for (const r of recipients) {
      await EmailLog.record({ provider: 'resend', providerId: providerResponse.id, email: r.email, category: payload.category }).catch(() => null);
    }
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

    // Addresses that bounced (or marked us as spam) and the daily sending limit.
    if (!dryRun) {
      const blocked = await this.checkBlocked(recipients, payload.category);
      if (blocked) {
        const delivery = this.recordHistory({ status: 'SUPPRESSED', mode: 'none', to: recipients.map((r) => r.email).join(', '), subject: payload.subject, category: payload.category, reason: blocked.reason });
        return { success: true, simulated: true, suppressed: true, code: blocked.code, reason: blocked.reason, delivery, providerResponse: { suppressed: true } };
      }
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

    if (cfg.mode === 'production') {
      for (const r of recipients) await EmailLog.record({ provider: 'mailtrap', providerId: null, email: r.email, category: payload.category }).catch(() => null);
    }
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

  /** Shape every account-email helper returns (never throws). */
  async sendAccountEmail(user, mail, category, label) {
    try {
      const result = await this.sendEmail({ to: user.email, toName: user.name, ...mail, category });
      return {
        sent: !result.simulated,
        simulated: Boolean(result.simulated),
        suppressed: Boolean(result.suppressed),
        status: result.delivery?.status || (result.simulated ? 'SIMULATED' : 'SENT'),
        mode: result.delivery?.mode || this.getConfig().mode,
        reason: result.reason || null
      };
    } catch (err) {
      console.warn(`⚠️ ${label} email failed (non-blocking):`, err.message);
      return { sent: false, simulated: false, status: 'FAILED', mode: this.getConfig().mode, error: err.message };
    }
  }

  /**
   * Welcome email after registration (used where no confirmation is needed, e.g. Google sign-in)
   * @param {Object} user
   * @param {{ lang?: string }} [options]
   */
  async sendWelcomeEmail(user, { lang } = {}) {
    if (!user || !user.email) return null;
    const loginUrl = `${require('../utils/site-url').siteUrl()}/login`;
    return this.sendAccountEmail(user, Templates.welcome(user, { loginUrl, lang }), 'Member Registration', 'Welcome');
  }

  /**
   * Password reset email with a one-time link and token
   * @param {Object} user
   * @param {{ token: string, resetUrl: string, expiresInMinutes?: number, lang?: string }} options
   */
  async sendPasswordResetEmail(user, { token, resetUrl, expiresInMinutes = 15, lang } = {}) {
    if (!user || !user.email) throw new Error('Recipient user email is required for password reset.');
    return this.sendAccountEmail(user, Templates.reset(user, { token, resetUrl, expiresInMinutes, lang }), 'Password Reset', 'Password reset');
  }

  /**
   * Ask a member to confirm their email address (sign-up, on request, or an admin's reminder)
   * @param {Object} user
   * @param {{ verifyUrl: string, expiresInHours?: number, welcome?: boolean, reminder?: boolean, lang?: string }} options
   */
  async sendVerificationEmail(user, { verifyUrl, expiresInHours = 48, welcome = false, reminder = false, lang } = {}) {
    if (!user || !user.email) throw new Error('Recipient user email is required for verification.');
    const mail = Templates.verify(user, { verifyUrl, expiresInHours, welcome, reminder, lang });
    return this.sendAccountEmail(user, mail, reminder ? 'Verification Reminder' : 'Email Verification', 'Verification');
  }

  /**
   * Security notice after a password is changed
   * @param {Object} user
   * @param {{ lang?: string }} [options]
   */
  async sendPasswordChangedEmail(user, { lang } = {}) {
    if (!user || !user.email) return null;
    const loginUrl = `${require('../utils/site-url').siteUrl()}/login`;
    return this.sendAccountEmail(user, Templates.passwordChanged(user, { loginUrl, lang }), 'Security Alert', 'Password changed');
  }
}

const mailtrapService = new MailtrapService();

module.exports = mailtrapService;
module.exports.MailtrapService = MailtrapService;

module.exports.dailyLimit = dailyLimit;
module.exports.startOfDayUtc = startOfDayUtc;
