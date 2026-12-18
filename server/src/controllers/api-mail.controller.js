const { MailtrapService } = require('../services');

/**
 * ApiMailController
 *
 * Admin-only REST controller for inspecting Mailtrap configuration,
 * sending test emails, and reviewing recent outbound delivery logs.
 */
class ApiMailController {
  constructor(service = MailtrapService) {
    this.service = service;
    this.getConfig = this.getConfig.bind(this);
    this.getHistory = this.getHistory.bind(this);
    this.sendTest = this.sendTest.bind(this);
  }

  /**
   * GET /api/admin/mail/config
   */
  getConfig(req, res) {
    return res.status(200).json({
      success: true,
      config: this.service.getPublicConfig(),
      history: this.service.getHistory()
    });
  }

  /**
   * GET /api/admin/mail/history
   */
  getHistory(req, res) {
    const history = this.service.getHistory();
    return res.status(200).json({
      success: true,
      count: history.length,
      history
    });
  }

  /**
   * POST /api/admin/mail/test
   */
  async sendTest(req, res) {
    try {
      const {
        to,
        toName,
        fromEmail,
        fromName,
        subject,
        text,
        html,
        category,
        mode,
        inboxId,
        apiToken,
        dryRun
      } = req.body || {};

      const result = await this.service.sendEmail({
        to,
        toName,
        fromEmail,
        fromName,
        subject,
        text,
        html,
        category: category || 'Admin Mailtrap Test',
        mode,
        inboxId,
        apiToken,
        dryRun: Boolean(dryRun)
      });

      return res.status(200).json({
        success: true,
        simulated: result.simulated,
        message: result.simulated
          ? `Test email simulated (${result.reason})`
          : `Test email sent successfully via ${result.provider === 'resend' ? 'Resend' : 'Mailtrap'} API.`,
        delivery: result.delivery,
        providerResponse: result.providerResponse
      });
    } catch (err) {
      const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 400;

      return res.status(status).json({
        success: false,
        error: err.message,
        delivery: err.delivery || null,
        providerResponse: err.providerResponse || null
      });
    }
  }
}

const apiMailController = new ApiMailController();

module.exports = apiMailController;
module.exports.ApiMailController = ApiMailController;
