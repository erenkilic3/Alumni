/**
 * Multi-Provider Email & Notification Automation Service
 *
 * Supports:
 * - Resend API:  POST https://api.resend.com/emails
 * - Brevo API:   POST https://api.brevo.com/v3/smtp/email
 * - Mailtrap:    Delegated to MailtrapService
 *
 * Provides ready-to-use alumni notification templates:
 * - reunion_invite (Mezun Buluşması Davetiyesi)
 * - job_alert (Yeni İş İlanı Bildirimi)
 * - account_verification (Hesap Doğrulama)
 * - welcome (Hoş Geldiniz)
 */

const MailtrapService = require('./mailtrap.service');

const MAX_HISTORY = 40;

class NotificationMailService {
  constructor() {
    this.history = [];
  }

  getPublicConfig() {
    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const brevoKey = (process.env.BREVO_API_KEY || '').trim();
    const mailtrap = MailtrapService.getPublicConfig();

    return {
      defaultProvider: (process.env.MAIL_PROVIDER || (resendKey ? 'resend' : brevoKey ? 'brevo' : 'mailtrap')).toLowerCase(),
      providers: {
        resend: {
          name: 'Resend API',
          endpoint: 'https://api.resend.com/emails',
          configured: Boolean(resendKey),
          fromEmail: (process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev').trim()
        },
        brevo: {
          name: 'Brevo (Sendinblue) API',
          endpoint: 'https://api.brevo.com/v3/smtp/email',
          configured: Boolean(brevoKey),
          fromEmail: (process.env.BREVO_FROM_EMAIL || process.env.MAILTRAP_FROM_EMAIL || 'noreply@alumni.edu').trim()
        },
        mailtrap: {
          name: 'Mailtrap Email API',
          endpoint: mailtrap.endpoint,
          configured: mailtrap.configured,
          mode: mailtrap.mode,
          fromEmail: mailtrap.fromEmail
        }
      }
    };
  }

  recordHistory(entry) {
    this.history.unshift({
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry
    });
    if (this.history.length > MAX_HISTORY) this.history.length = MAX_HISTORY;
    return this.history[0];
  }

  getHistory() {
    return [...this.history];
  }

  escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  buildTemplate(templateName, data = {}) {
    const name = this.escapeHtml(data.recipientName || 'Alumni Member');
    const eventTitle = this.escapeHtml(data.eventTitle || 'Annual Alumni Reunion & Career Networking');
    const eventDate = this.escapeHtml(data.eventDate || 'June 15, 2026 — 18:00 TRT');
    const eventLocation = this.escapeHtml(data.eventLocation || 'University Main Campus & Online');
    const jobTitle = this.escapeHtml(data.jobTitle || 'Senior Full Stack Engineer');
    const company = this.escapeHtml(data.company || 'Alumni Partner Tech');
    const verifyCode = this.escapeHtml(data.verifyCode || 'ALUM-849201');

    switch (templateName) {
      case 'reunion_invite':
        return {
          subject: data.subject || `Invitation: ${data.eventTitle || 'Annual Alumni Reunion'}`,
          text: `Hello ${data.recipientName || 'Alumni Member'},\n\nYou are invited to ${data.eventTitle || 'Annual Alumni Reunion'}.\nDate: ${data.eventDate || 'June 15, 2026 — 18:00 TRT'}\nLocation: ${data.eventLocation || 'University Main Campus'}\n\nWe look forward to seeing you there!`,
          html: `<div style="font-family:Inter,sans-serif;max-width:560px;padding:24px;background:#fbfaf6;border:1px solid #d8d8cf;color:#1d2b24;"><p style="font-size:11px;letter-spacing:.12em;color:#b75e45;font-weight:700;">ALUMNISPHERE &middot; EVENT INVITATION</p><h2 style="font-family:Georgia,serif;">${eventTitle}</h2><p>Hello ${name}, you are warmly invited to reconnect with fellow graduates and faculty.</p><div style="padding:12px 14px;background:#f5f3ed;border-left:3px solid #245442;"><strong>Date:</strong> ${eventDate}<br><strong>Location:</strong> ${eventLocation}</div></div>`
        };
      case 'job_alert':
        return {
          subject: data.subject || `New Alumni Job Opportunity: ${data.jobTitle || 'Senior Full Stack Engineer'} at ${data.company || 'Alumni Partner Tech'}`,
          text: `Hello ${data.recipientName || 'Alumni Member'},\n\nA new career opportunity was posted on AlumniSphere:\nRole: ${data.jobTitle || 'Senior Full Stack Engineer'}\nCompany: ${data.company || 'Alumni Partner Tech'}\n\nSign in to apply with alumni referral priority.`,
          html: `<div style="font-family:Inter,sans-serif;max-width:560px;padding:24px;background:#fbfaf6;border:1px solid #d8d8cf;color:#1d2b24;"><p style="font-size:11px;letter-spacing:.12em;color:#245442;font-weight:700;">ALUMNISPHERE &middot; CAREER ALERT</p><h2 style="font-family:Georgia,serif;">${jobTitle}</h2><p>Hello ${name}, a new alumni-posted role at <strong>${company}</strong> matches your network interests.</p></div>`
        };
      case 'account_verification':
        return {
          subject: data.subject || 'Verify your AlumniSphere account',
          text: `Hello ${data.recipientName || 'Alumni Member'},\n\nYour AlumniSphere verification code is: ${data.verifyCode || 'ALUM-849201'}`,
          html: `<div style="font-family:Inter,sans-serif;max-width:560px;padding:24px;background:#fbfaf6;border:1px solid #d8d8cf;color:#1d2b24;"><p style="font-size:11px;letter-spacing:.12em;color:#245442;font-weight:700;">ALUMNISPHERE &middot; VERIFICATION</p><h2 style="font-family:Georgia,serif;">Confirm your email address</h2><p>Hello ${name}, enter this code to verify your account:</p><div style="font-family:monospace;font-size:20px;font-weight:700;letter-spacing:.15em;padding:12px 16px;background:#f5f3ed;border:1px solid #d8d8cf;display:inline-block;">${verifyCode}</div></div>`
        };
      default:
        return {
          subject: data.subject || 'AlumniSphere Notification',
          text: data.text || `Hello ${data.recipientName || 'Alumni Member'}, welcome to AlumniSphere!`,
          html: data.html || `<div style="font-family:Inter,sans-serif;max-width:560px;padding:24px;background:#fbfaf6;border:1px solid #d8d8cf;color:#1d2b24;"><h2 style="font-family:Georgia,serif;">AlumniSphere Notification</h2><p>Hello ${name}, ${this.escapeHtml(data.text || 'Welcome to AlumniSphere!')}</p></div>`
        };
    }
  }

  /**
   * Dispatch a templated or custom notification through Resend, Brevo, or Mailtrap
   */
  async sendNotification({
    provider = 'resend',
    template = 'reunion_invite',
    to,
    toName = '',
    subject,
    text,
    html,
    data = {},
    dryRun = false
  } = {}) {
    if (!to || !String(to).trim()) {
      const err = new Error('Recipient email ("to") is required.');
      err.statusCode = 400;
      throw err;
    }

    const normalizedProvider = String(provider || 'resend').toLowerCase();
    const compiled = this.buildTemplate(template, { ...data, recipientName: toName || data.recipientName, subject, text, html });

    if (normalizedProvider === 'mailtrap') {
      const result = await MailtrapService.sendEmail({
        to,
        toName,
        subject: compiled.subject,
        text: compiled.text,
        html: compiled.html,
        category: `Notification:${template}`,
        provider: 'mailtrap',
        dryRun
      });
      const logEntry = this.recordHistory({
        provider: 'mailtrap',
        template,
        to,
        subject: compiled.subject,
        status: result.simulated ? 'SIMULATED' : 'SENT',
        reason: result.reason || null
      });
      return { success: true, provider: 'mailtrap', simulated: Boolean(result.simulated), delivery: logEntry, providerResponse: result.providerResponse };
    }

    if (normalizedProvider === 'resend') {
      const apiKey = (process.env.RESEND_API_KEY || '').trim();
      const from = (process.env.RESEND_FROM_EMAIL || 'AlumniSphere <onboarding@resend.dev>').trim();

      if (dryRun || !apiKey) {
        const reason = dryRun ? 'Dry-run requested.' : 'RESEND_API_KEY is not configured; simulated locally.';
        const delivery = this.recordHistory({ provider: 'resend', template, to, subject: compiled.subject, status: 'SIMULATED', reason });
        return { success: true, provider: 'resend', simulated: true, reason, delivery, providerResponse: { id: delivery.id, simulated: true } };
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from,
          to: [String(to).trim()],
          subject: compiled.subject,
          html: compiled.html,
          text: compiled.text
        })
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = body.message || body.error || `Resend API returned HTTP ${res.status}`;
        this.recordHistory({ provider: 'resend', template, to, subject: compiled.subject, status: 'FAILED', error: errMsg });
        const err = new Error(errMsg);
        err.statusCode = res.status;
        throw err;
      }

      const delivery = this.recordHistory({ provider: 'resend', template, to, subject: compiled.subject, status: 'SENT', providerId: body.id });
      return { success: true, provider: 'resend', simulated: false, delivery, providerResponse: body };
    }

    if (normalizedProvider === 'brevo') {
      const apiKey = (process.env.BREVO_API_KEY || '').trim();
      const fromEmail = (process.env.BREVO_FROM_EMAIL || process.env.MAILTRAP_FROM_EMAIL || 'noreply@alumni.edu').trim();
      const fromName = (process.env.BREVO_FROM_NAME || 'AlumniSphere').trim();

      if (dryRun || !apiKey) {
        const reason = dryRun ? 'Dry-run requested.' : 'BREVO_API_KEY is not configured; simulated locally.';
        const delivery = this.recordHistory({ provider: 'brevo', template, to, subject: compiled.subject, status: 'SIMULATED', reason });
        return { success: true, provider: 'brevo', simulated: true, reason, delivery, providerResponse: { messageId: delivery.id, simulated: true } };
      }

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          sender: { name: fromName, email: fromEmail },
          to: [{ email: String(to).trim(), name: toName || String(to).trim() }],
          subject: compiled.subject,
          htmlContent: compiled.html,
          textContent: compiled.text
        })
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = body.message || body.code || `Brevo API returned HTTP ${res.status}`;
        this.recordHistory({ provider: 'brevo', template, to, subject: compiled.subject, status: 'FAILED', error: errMsg });
        const err = new Error(errMsg);
        err.statusCode = res.status;
        throw err;
      }

      const delivery = this.recordHistory({ provider: 'brevo', template, to, subject: compiled.subject, status: 'SENT', providerId: body.messageId });
      return { success: true, provider: 'brevo', simulated: false, delivery, providerResponse: body };
    }

    const err = new Error(`Unsupported mail provider "${provider}". Allowed: resend, brevo, mailtrap.`);
    err.statusCode = 400;
    throw err;
  }
}

const notificationMailService = new NotificationMailService();

module.exports = notificationMailService;
module.exports.NotificationMailService = NotificationMailService;
