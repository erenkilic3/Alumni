/**
 * Google Identity Services (OAuth 2.0 ID Token) Verification Service
 *
 * Verifies Google Sign-In / Sign-Up ID tokens (JWT credentials returned by
 * Google Identity Services on the client) using Google's official tokeninfo
 * endpoint and native Node.js fetch() with zero external dependencies.
 */

class GoogleAuthService {
  /**
   * Read active Google OAuth Client ID from environment variables
   */
  getClientId() {
    return (process.env.GOOGLE_CLIENT_ID || '').trim();
  }

  /**
   * Public configuration safe to expose to the frontend
   */
  getPublicConfig() {
    const clientId = this.getClientId();
    return {
      provider: 'Google Identity Services',
      enabled: Boolean(clientId),
      clientId: clientId || null
    };
  }

  /**
   * Verify a Google ID token via Google's official tokeninfo endpoint
   * @param {string} idToken
   * @returns {Promise<{googleId: string, email: string, name: string, picture: string|null, emailVerified: boolean}>}
   */
  async verifyIdToken(idToken) {
    const clientId = this.getClientId();
    if (!clientId) {
      const err = new Error('Google Sign-In is not configured on this server (missing GOOGLE_CLIENT_ID).');
      err.statusCode = 503;
      throw err;
    }

    if (!idToken || !String(idToken).trim()) {
      const err = new Error('Google ID token ("credential") is required.');
      err.statusCode = 400;
      throw err;
    }

    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(String(idToken).trim())}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.error_description || data.error) {
      const err = new Error(data.error_description || data.error || 'Invalid or expired Google ID token.');
      err.statusCode = 401;
      throw err;
    }

    if (data.aud !== clientId) {
      const err = new Error('Google ID token audience does not match this application.');
      err.statusCode = 401;
      throw err;
    }

    const emailVerified = data.email_verified === true || data.email_verified === 'true';
    if (!data.email || !emailVerified) {
      const err = new Error('Google account email is missing or not verified.');
      err.statusCode = 401;
      throw err;
    }

    if (data.exp && Number(data.exp) * 1000 < Date.now()) {
      const err = new Error('Google ID token has expired. Please try signing in again.');
      err.statusCode = 401;
      throw err;
    }

    return {
      googleId: String(data.sub || ''),
      email: String(data.email).trim().toLowerCase(),
      name: String(data.name || data.given_name || data.email.split('@')[0]).trim(),
      picture: data.picture || null,
      emailVerified: true
    };
  }
}

const googleAuthService = new GoogleAuthService();

module.exports = googleAuthService;
module.exports.GoogleAuthService = GoogleAuthService;
