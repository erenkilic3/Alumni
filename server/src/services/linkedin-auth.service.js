/**
 * LinkedIn OpenID Connect API Service
 *
 * Implements standard OAuth 2.0 Authorization Code flow with OpenID Connect scopes
 * (`openid profile email`) to fetch a graduate's verified name, email, and profile photo
 * from LinkedIn (`https://api.linkedin.com/v2/userinfo`).
 */

const crypto = require('crypto');

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

class LinkedInAuthService {
  constructor() {
    this.states = new Map();
  }

  getConfig() {
    const clientId = (process.env.LINKEDIN_CLIENT_ID || '').trim();
    const clientSecret = (process.env.LINKEDIN_CLIENT_SECRET || '').trim();
    const port = process.env.PORT || 5001;
    const redirectUri = (
      process.env.LINKEDIN_REDIRECT_URI ||
      `http://localhost:${port}/api/auth/linkedin/callback`
    ).trim();

    return {
      clientId,
      clientSecret,
      redirectUri,
      scope: 'openid profile email',
      enabled: Boolean(clientId && clientSecret)
    };
  }

  getPublicConfig() {
    const cfg = this.getConfig();
    return {
      provider: 'LinkedIn OpenID Connect API',
      enabled: cfg.enabled,
      clientIdConfigured: Boolean(cfg.clientId),
      redirectUri: cfg.redirectUri,
      scope: cfg.scope
    };
  }

  /**
   * Generate LinkedIn OpenID Connect authorization URL with anti-CSRF state
   * @param {Object} [context={}] Optional role/department/returnTo passed through state
   */
  createAuthorizationUrl(context = {}) {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      const err = new Error('LinkedIn OpenID Connect is not configured (missing LINKEDIN_CLIENT_ID or LINKEDIN_CLIENT_SECRET).');
      err.statusCode = 503;
      throw err;
    }

    const state = crypto.randomBytes(16).toString('hex');
    this.states.set(state, {
      createdAt: Date.now(),
      role: context.role || 'ALUMNI',
      department: context.department || 'Belirtilmedi',
      returnTo: context.returnTo || '/register'
    });

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      state,
      scope: cfg.scope
    });

    return {
      state,
      url: `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`
    };
  }

  /**
   * Validate and consume OAuth state token
   * @param {string} state
   */
  consumeState(state) {
    if (!state || !this.states.has(state)) {
      return null;
    }
    const entry = this.states.get(state);
    this.states.delete(state);
    if (Date.now() - entry.createdAt > STATE_TTL_MS) {
      return null;
    }
    return entry;
  }

  /**
   * Exchange authorization code for access token and fetch OpenID Connect userinfo
   * @param {string} code
   */
  async exchangeCodeForProfile(code) {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      const err = new Error('LinkedIn OpenID Connect is not configured.');
      err.statusCode = 503;
      throw err;
    }

    if (!code || !String(code).trim()) {
      const err = new Error('LinkedIn authorization code is required.');
      err.statusCode = 400;
      throw err;
    }

    const tokenBody = new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code).trim(),
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret
    });

    const tokenRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: tokenBody.toString()
    });

    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) {
      const err = new Error(tokenData.error_description || tokenData.error || 'Failed to exchange LinkedIn authorization code.');
      err.statusCode = 401;
      throw err;
    }

    const userRes = await fetch('https://api.linkedin.com/v2/userinfo', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/json'
      }
    });

    const userData = await userRes.json().catch(() => ({}));
    if (!userRes.ok || !userData.email) {
      const err = new Error(userData.message || 'Failed to retrieve LinkedIn OpenID Connect user profile.');
      err.statusCode = 401;
      throw err;
    }

    return {
      linkedinId: String(userData.sub || ''),
      name: String(userData.name || `${userData.given_name || ''} ${userData.family_name || ''}`.trim() || userData.email.split('@')[0]).trim(),
      email: String(userData.email).trim().toLowerCase(),
      picture: userData.picture || null,
      emailVerified: Boolean(userData.email_verified)
    };
  }
}

const linkedInAuthService = new LinkedInAuthService();

module.exports = linkedInAuthService;
module.exports.LinkedInAuthService = LinkedInAuthService;
