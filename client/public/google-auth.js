/**
 * Shared Google Identity Services (GSI) Client Helper for AlumniSphere
 * Used on /register and /login pages.
 */
(function () {
  // Hide a sign-in provider that is not configured, and the "or" divider once no provider is left.
  function hideProvider(containerEl, statusEl) {
    if (containerEl) {
      containerEl.innerHTML = '';
      containerEl.hidden = true;
      containerEl.style.display = 'none';
    }
    if (statusEl) statusEl.textContent = '';
    document.querySelectorAll('.social-auth').forEach(function (group) {
      const visible = Array.prototype.some.call(group.children, function (el) {
        return !el.hidden && el.style.display !== 'none' && !el.classList.contains('social-status');
      });
      if (!visible) {
        group.hidden = true;
        const divider = group.parentElement && group.parentElement.querySelector('.auth-divider');
        if (divider) divider.hidden = true;
      }
    });
  }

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
        hideProvider(containerEl, statusEl);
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

            if (data.mfaRequired) {
              // Two-step sign-in is on for this account: the code is asked on the sign-in page.
              if (typeof options.onMfa === 'function') options.onMfa(data);
              else window.location.href = '/login#mfa=' + encodeURIComponent(data.mfaToken);
              return;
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
        statusEl.textContent = '';
      }
    } catch (err) {
      hideProvider(containerEl, statusEl);
      console.warn('[google-auth]', err);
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
        '<span>Continue with LinkedIn</span>';

      if (!res.ok || !cfg.enabled) {
        hideProvider(containerEl);
        return;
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
      hideProvider(containerEl);
    }
  }

  window.AlumniGoogleAuth = { init: initGoogleAuth };
  window.AlumniLinkedInAuth = { init: initLinkedInAuth };
})();
