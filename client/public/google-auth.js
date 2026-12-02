/**
 * Shared Google Identity Services (GSI) Client Helper for AlumniSphere
 * Used on /register and /login pages.
 */
(function () {
  function loadGsiScript() {
    return new Promise(function (resolve, reject) {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        resolve();
        return;
      }
      const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(); });
        existing.addEventListener('error', function () { reject(new Error('Failed to load Google Sign-In script.')); });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('Failed to load Google Sign-In script.')); };
      document.head.appendChild(script);
    });
  }

  async function initGoogleAuth(options) {
    const {
      apiBase,
      containerEl,
      statusEl,
      buttonText = 'signup_with',
      getExtraPayload = function () { return {}; },
      onSuccess = function () {},
      onError = function () {}
    } = options;

    if (!containerEl) return;

    try {
      const cfgRes = await fetch(apiBase + '/api/auth/google/config', {
        headers: { Accept: 'application/json' }
      });
      const cfg = await cfgRes.json();

      if (!cfgRes.ok || !cfg.enabled || !cfg.clientId) {
        containerEl.innerHTML =
          '<button type="button" class="btn btn-outline" style="width:100%;opacity:0.7;cursor:not-allowed;" disabled>' +
            '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">' +
              '<path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z"/>' +
              '<path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1C3.3 21.3 7.3 24 12 24z"/>' +
              '<path fill="#FBBC05" d="M5.3 14.2c-.2-.7-.4-1.5-.4-2.2s.1-1.5.4-2.2V6.7H1.3C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l4-3.1z"/>' +
              '<path fill="#EA4335" d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l4 3.1c.9-2.9 3.6-5 6.7-5z"/>' +
            '</svg>' +
            '<span>Continue with Google (Configure GOOGLE_CLIENT_ID in .env)</span>' +
          '</button>';
        if (statusEl) {
          statusEl.textContent = 'Add GOOGLE_CLIENT_ID to .env and restart the backend to enable one-click Google sign-up.';
        }
        return;
      }

      await loadGsiScript();

      const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'filled_black' : 'outline';

      window.google.accounts.id.initialize({
        client_id: cfg.clientId,
        callback: async function (response) {
          if (!response || !response.credential) {
            onError(new Error('Google did not return a valid credential.'));
            return;
          }

          try {
            const extra = typeof getExtraPayload === 'function' ? (getExtraPayload() || {}) : {};
            const authRes = await fetch(apiBase + '/api/auth/google', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json'
              },
              body: JSON.stringify(Object.assign({}, extra, { credential: response.credential }))
            });

            const data = await authRes.json();
            if (!authRes.ok || !data.success) {
              throw new Error(data.error || 'Google authentication failed.');
            }

            if (data.user && data.user.id) {
              localStorage.setItem('alumni_auth_user', JSON.stringify(data.user));
              if (data.token) localStorage.setItem('alumni_auth_token', data.token);
              if (window.AlumniNav) window.AlumniNav.refresh();
            }

            onSuccess(data);
          } catch (err) {
            onError(err);
          }
        }
      });

      containerEl.innerHTML = '';
      window.google.accounts.id.renderButton(containerEl, {
        type: 'standard',
        theme: theme,
        size: 'large',
        text: buttonText,
        shape: 'rectangular',
        width: Math.min(containerEl.offsetWidth || 380, 420)
      });

      if (statusEl) {
        statusEl.textContent = 'Uses your verified Google email. New users receive a Mailtrap welcome email automatically.';
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = 'Google Sign-In unavailable: ' + (err.message || 'Check network or backend.');
      }
    }
  }

  async function initLinkedInAuth(options) {
    const {
      apiBase,
      containerEl,
      returnTo = '/login',
      getExtraParams = function () { return {}; },
      onCallbackSuccess = function () {},
      onCallbackError = function () {}
    } = options;

    // 1. Handle redirect callback (?linkedin_token=... or ?oauth_error=...)
    const params = new URLSearchParams(window.location.search);
    if (params.get('oauth_error')) {
      onCallbackError(new Error(params.get('oauth_error')));
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (params.get('linkedin_token')) {
      const user = {
        id: params.get('linkedin_id') || '0',
        name: params.get('linkedin_name') || 'LinkedIn Member',
        email: params.get('linkedin_email') || '',
        role: params.get('linkedin_role') || 'ALUMNI',
        department: params.get('linkedin_dept') || 'Belirtilmedi'
      };
      const token = params.get('linkedin_token');
      const isNewUser = params.get('linkedin_new') === 'true';
      localStorage.setItem('alumni_auth_user', JSON.stringify(user));
      localStorage.setItem('alumni_auth_token', token);
      if (window.AlumniNav) window.AlumniNav.refresh();
      window.history.replaceState({}, document.title, window.location.pathname);
      onCallbackSuccess({ user, token, isNewUser, provider: 'linkedin' });
    }

    if (!containerEl) return;

    try {
      const res = await fetch(apiBase + '/api/auth/linkedin/config', {
        headers: { Accept: 'application/json' }
      });
      const cfg = await res.json();

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline';
      btn.style.width = '100%';
      btn.style.justifyContent = 'center';
      btn.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="#0A66C2" aria-hidden="true">' +
          '<path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z"/>' +
        '</svg>' +
        '<span>' + (cfg.enabled ? 'Continue with LinkedIn (OpenID Connect)' : 'Continue with LinkedIn (Set LINKEDIN_CLIENT_ID in .env)') + '</span>';

      if (!cfg.enabled) {
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.style.cursor = 'not-allowed';
      } else {
        btn.addEventListener('click', function () {
          const extra = typeof getExtraParams === 'function' ? (getExtraParams() || {}) : {};
          const q = new URLSearchParams(Object.assign({ returnTo: returnTo }, extra));
          window.location.href = apiBase + '/api/auth/linkedin?' + q.toString();
        });
      }

      containerEl.innerHTML = '';
      containerEl.appendChild(btn);
    } catch (err) {
      containerEl.innerHTML = '';
    }
  }

  window.AlumniGoogleAuth = { init: initGoogleAuth };
  window.AlumniLinkedInAuth = { init: initLinkedInAuth };
})();
