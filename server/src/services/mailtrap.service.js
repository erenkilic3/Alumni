/**
 * Mailtrap Outbound Mailing Service
 *
 * Integrates with Mailtrap Email API (https://docs.mailtrap.io/api-docs):
 * - Sandbox (Testing) API:    POST https://sandbox.api.mailtrap.io/api/send/{inbox_id}
 * - Production Sending API:   POST https://send.api.mailtrap.io/api/send
 *
 * Uses native Node.js fetch() with zero external dependencies.
 * Keeps an in-memory delivery history log for the Admin Mail Test Page.
 */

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

    return {
      success: true,
      simulated: false,
      delivery,
      providerResponse
    };
  }

  /**
   * Non-blocking helper for sending a welcome email after registration
   * @param {Object} user
   */
  async sendWelcomeEmail(user) {
    if (!user || !user.email) return null;
    try {
      return await this.sendEmail({
        to: user.email,
        toName: user.name,
        subject: `Welcome to AlumniSphere, ${user.name}!`,
        text: `Hello ${user.name},\n\nYour AlumniSphere account (${user.role}) in ${user.department || 'University'} is now active.\n\nConnections that outlast graduation.`,
        html: `<h2>Welcome to AlumniSphere, ${user.name}!</h2><p>Your account (<strong>${user.role}</strong>) is now active.</p><p><em>Connections that outlast graduation.</em></p>`,
        category: 'Member Registration'
      });
    } catch (err) {
      console.warn('⚠️ Mailtrap welcome email failed (non-blocking):', err.message);
      return null;
    }
  }
}

const mailtrapService = new MailtrapService();

module.exports = mailtrapService;
module.exports.MailtrapService = MailtrapService;
