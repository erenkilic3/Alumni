/**
 * Dynamic Role-Based Navigation Helper (AlumniNav)
 *
 * Dynamically shows, hides, and renders navigation menu items and role-gated actions
 * based on the authenticated user's role (`GUEST`, `STUDENT`, `ALUMNI`, `ADMIN`)
 * stored in localStorage (`alumni_auth_user`), aligned with ddd.md RBAC rules.
 */
(function (global) {
  'use strict';

  // Buttons in rendered lists say what they do with data attributes instead of inline
  // onclick="" handlers, which the Content-Security-Policy blocks:
  //   data-onclick="fnName" data-args='["id", true]'  (data-onchange: + data-pass-value adds the value)
  //   <img data-remove-on-error> drops a picture that fails to load.
  function callAction(el, kind) {
    const name = el.getAttribute(kind);
    if (name === 'reload') { window.location.reload(); return; }
    const fn = name && name.split('.').reduce((o, k) => (o ? o[k] : undefined), window);
    if (typeof fn !== 'function') return;
    let args = [];
    try { args = JSON.parse(el.getAttribute('data-args') || '[]'); } catch (e) { args = []; }
    if (el.hasAttribute('data-pass-value')) args.push(el.value);
    fn.apply(window, args);
  }
  // The theme button shows only an icon on most pages: give it a name for screen readers.
  function nameThemeButton() {
    const b = document.getElementById('themeToggleBtn');
    if (b && !b.getAttribute('aria-label')) {
      b.setAttribute('aria-label', global.AlumniI18n ? global.AlumniI18n.t('Switch light or dark theme') : 'Switch light or dark theme');
    }
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', nameThemeButton); else nameThemeButton();
  }
  if (typeof document !== 'undefined' && !global.__alumniActions) {
    global.__alumniActions = true;
    document.addEventListener('click', (e) => {
      const el = e.target.closest && e.target.closest('[data-onclick]');
      if (el) callAction(el, 'data-onclick');
    });
    document.addEventListener('change', (e) => {
      const el = e.target.closest && e.target.closest('[data-onchange]');
      if (el) callAction(el, 'data-onchange');
    });
    document.addEventListener('error', (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.hasAttribute('data-remove-on-error')) t.remove();
    }, true);
  }

  const IS_LOCAL_CLIENT_DEV =
    typeof window !== 'undefined' &&
    window.location &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    window.location.port === '3000';

  const BACKEND_ORIGIN = IS_LOCAL_CLIENT_DEV ? 'http://localhost:5001' : '';

  // Attach the signed-in user's token to every API request, and drop the local session
  // when the server says it is no longer valid (expired, revoked or signed with an old secret).
  if (typeof window !== 'undefined' && typeof window.fetch === 'function' && !window.fetch.__alumniAuth) {
    const nativeFetch = window.fetch.bind(window);
    const isApiUrl = function (url) {
      try {
        const u = new URL(url, window.location.href);
        const sameApp = u.origin === window.location.origin || (BACKEND_ORIGIN && u.origin === BACKEND_ORIGIN);
        return sameApp && (u.pathname.startsWith('/api/') || u.pathname === '/logout');
      } catch (e) {
        return false;
      }
    };

    const authFetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const token = global.localStorage && global.localStorage.getItem('alumni_auth_token');
      if (!token || !isApiUrl(url)) return nativeFetch(input, init);

      const options = Object.assign({}, init || {});
      const headers = new Headers(options.headers || (typeof input !== 'string' && input.headers) || {});
      if (!headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + token);
      options.headers = headers;

      return nativeFetch(input, options).then(function (res) {
        const path = new URL(url, window.location.href).pathname;
        if (res.status === 401 && !/\/(login|register|logout)$/.test(path)) {
          global.localStorage.removeItem('alumni_auth_token');
          global.localStorage.removeItem('alumni_auth_user');
          if (global.AlumniNav) global.AlumniNav.refresh();
        }
        return res;
      });
    };
    authFetch.__alumniAuth = true;
    window.fetch = authFetch;
  }

  const DASHBOARD_BY_ROLE = {
    STUDENT: { label: 'Dashboard', href: '/student' },
    ALUMNI: { label: 'Dashboard', href: '/alumni-portal' },
    ADMIN: { label: 'Admin', href: '/admin' }
  };

  // Primary navigation. Items with `tab` map to the in-page tabs on the directory page.
  function buildMenu(role) {
    const items = [
      { label: 'Directory', href: '/', tab: 'directory' },
      { label: 'Jobs', href: '/#jobs', tab: 'jobs' }
    ];
    if (role !== 'GUEST') items.push({ label: 'Applications', href: '/#applications', tab: 'applications' });
    items.push({ label: 'Alumni map', href: '/integrations' });
    items.push({ label: 'News', href: '/news' });
    items.push({ label: 'Events', href: '/events' });
    items.push({ label: 'Groups', href: '/groups' });
    items.push({ label: 'Classes', href: '/classes' });
    items.push({ label: 'Stories', href: '/stories' });
    // Guests' bar is full; they reach these from the footer and the directory.
    if (role !== 'GUEST') items.push({ label: 'Volunteers', href: '/volunteers' });
    if (role !== 'GUEST') items.push({ label: 'Surveys', href: '/surveys' });
    if (role !== 'GUEST') items.push({ label: 'Messages', href: '/messages', badge: 'unread' });
    if (DASHBOARD_BY_ROLE[role]) items.push(DASHBOARD_BY_ROLE[role]);
    return items;
  }

  const MENU_BY_ROLE = {
    GUEST: buildMenu('GUEST'),
    STUDENT: buildMenu('STUDENT'),
    ALUMNI: buildMenu('ALUMNI'),
    ADMIN: buildMenu('ADMIN')
  };

  function getCurrentUser() {
    try {
      const raw = global.localStorage && global.localStorage.getItem('alumni_auth_user');
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function getCurrentRole(user) {
    const activeUser = user !== undefined ? user : getCurrentUser();
    if (!activeUser || !activeUser.role) return 'GUEST';
    const normalized = String(activeUser.role).trim().toUpperCase();
    return MENU_BY_ROLE[normalized] ? normalized : 'STUDENT';
  }

  function getMenuItemsForRole(role) {
    const key = String(role || 'GUEST').toUpperCase();
    return MENU_BY_ROLE[key] || MENU_BY_ROLE.GUEST;
  }

  function isRoleAllowed(attrValue, currentRole) {
    if (!attrValue) return true;
    const allowed = String(attrValue)
      .split(',')
      .map(function (r) { return r.trim().toUpperCase(); })
      .filter(Boolean);
    if (!allowed.length) return true;
    if (allowed.includes('ALL')) return true;
    if (allowed.includes('AUTH') && currentRole !== 'GUEST') return true;
    return allowed.includes(currentRole);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    const first = parts[0][0] || '';
    const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
    return (first + last).toUpperCase();
  }

  const ROLE_LABEL = { STUDENT: 'Student', ALUMNI: 'Alumni', ADMIN: 'Administrator' };

  function isActive(item, pathname) {
    if (item.tab) return false;
    return pathname === item.href || pathname === item.href + '.html' || pathname.indexOf(item.href + '/') === 0;
  }

  function renderNav(role) {
    const nav = document.querySelector('.navbar .primary-nav');
    if (!nav) return;
    const pathname = (window.location && window.location.pathname) || '/';
    const hasTabs = !!nav.querySelector('.tab-btn');
    const items = getMenuItemsForRole(role).filter(function (item) { return !(hasTabs && item.tab); });

    nav.querySelectorAll('[data-chrome-link]').forEach(function (el) { el.remove(); });
    if (!hasTabs) nav.innerHTML = '';

    items.forEach(function (item) {
      const a = document.createElement('a');
      a.href = item.href;
      a.className = 'nav-link' + (isActive(item, pathname) ? ' active' : '');
      if (isActive(item, pathname)) a.setAttribute('aria-current', 'page');
      a.setAttribute('data-chrome-link', '');
      a.textContent = item.label;
      if (item.badge) {
        const badge = document.createElement('span');
        badge.className = 'nav-badge';
        badge.setAttribute('data-unread', '');
        badge.hidden = true;
        a.appendChild(badge);
      }
      nav.appendChild(a);
    });
    setUnread(lastUnread);
  }

  /* Unread conversations badge ------------------------------------------- */
  let lastUnread = 0;
  let unreadTimer = null;

  function setUnread(count) {
    lastUnread = Number(count) || 0;
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-unread]').forEach(function (el) {
      el.hidden = lastUnread === 0;
      el.textContent = lastUnread > 9 ? '9+' : String(lastUnread);
      el.setAttribute('aria-label', lastUnread + ' unread');
    });
    const toggle = document.querySelector('.nav-menu-toggle');
    if (toggle) toggle.classList.toggle('has-unread', lastUnread > 0);
    updateAppBadge();
  }

  // The number on the installed app's icon (where the system supports it).
  function updateAppBadge() {
    if (typeof navigator === 'undefined' || !navigator.setAppBadge) return;
    const total = lastUnread + (typeof notifCount === 'number' ? notifCount : 0);
    (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(function () { /* not allowed here */ });
  }

  function refreshCounts() {
    return fetch(BACKEND_ORIGIN + '/api/me/unread')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d) { setUnread(d.unread); setNotifCount(d.notifications); } })
      .catch(function () { /* offline: keep the last value */ });
  }

  /* Live updates ---------------------------------------------------------- */
  // One held request at a time (GET /api/me/live): the server answers as soon as a
  // message or notification arrives, or after ~25 s with nothing, and we ask again.
  // Paused while the tab is hidden; counts are refreshed when it comes back.
  const live = { role: null, cursor: null, ctrl: null, timer: null, failures: 0, running: false };

  function emitLive(event) {
    try { window.dispatchEvent(new CustomEvent('alumni:live', { detail: event })); } catch (e) { /* old browsers */ }
  }

  function handleLive(events) {
    let counts = false;
    events.forEach(function (ev) {
      if (ev.type === 'message' || ev.type === 'notification') counts = true;
      if (ev.type === 'notification') bellChanged();
      emitLive(ev);
    });
    if (counts) refreshCounts();
  }

  function liveLoop() {
    if (live.running || live.role === 'GUEST' || !live.role || document.hidden) return;
    live.running = true;
    live.ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const lang = (document.documentElement.lang || 'en').slice(0, 2);
    const url = BACKEND_ORIGIN + '/api/me/live?lang=' + encodeURIComponent(lang) + (live.cursor ? '&cursor=' + encodeURIComponent(live.cursor) : '');
    fetch(url, { cache: 'no-store', signal: live.ctrl ? live.ctrl.signal : undefined })
      .then(function (r) {
        if (r.status === 401) { live.role = 'GUEST'; return null; }
        if (!r.ok) throw new Error('live ' + r.status);
        return r.json();
      })
      .then(function (d) {
        live.running = false;
        if (!d) return;
        live.failures = 0;
        if (d.reset) refreshCounts();
        live.cursor = d.cursor || live.cursor;
        if (d.events && d.events.length) handleLive(d.events);
        liveLoop();
      })
      .catch(function (err) {
        live.running = false;
        if (err && err.name === 'AbortError') return;
        // Back off: 2 s, 4 s, 8 s … up to a minute.
        live.failures++;
        clearTimeout(live.timer);
        live.timer = setTimeout(liveLoop, Math.min(60000, 1000 * Math.pow(2, live.failures)));
      });
  }

  function stopLive() {
    clearTimeout(live.timer);
    if (live.ctrl) { try { live.ctrl.abort(); } catch (e) { /* ignore */ } }
    live.running = false;
  }

  function pollUnread(role) {
    const changed = live.role !== role;
    live.role = role;
    if (role === 'GUEST') { stopLive(); live.cursor = null; setNotifCount(0); return setUnread(0); }
    if (changed) { stopLive(); live.cursor = null; }
    refreshCounts();
    liveLoop();
    push.sync();
    if (!pollUnread.listening) {
      pollUnread.listening = true;
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) { stopLive(); return; }
        if (live.role && live.role !== 'GUEST') { refreshCounts(); liveLoop(); }
      });
      window.addEventListener('online', function () { live.failures = 0; liveLoop(); });
    }
  }

  /* Push notifications ------------------------------------------------------ */
  // Notifications on this device even when the site is closed (Web Push).
  // Needs HTTPS, a service worker and the browser's permission; on iPhone/iPad the site
  // must be added to the Home Screen first.
  function b64uToBytes(s) {
    const pad = '='.repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function bytesToB64u(buf) {
    const bytes = new Uint8Array(buf);
    let str = '';
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const isIos = function () { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); };
  const isStandalone = function () { return (global.matchMedia && global.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; };
  const currentLang = function () {
    let l = '';
    try { l = global.localStorage.getItem('alumni_lang') || ''; } catch (e) { /* ignore */ }
    return (l || document.documentElement.lang || 'en').slice(0, 2).toLowerCase() === 'tr' ? 'tr' : 'en';
  };

  const push = {
    supported: function () {
      return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in global && 'Notification' in global && global.isSecureContext;
    },
    registration: function () {
      if (!('serviceWorker' in navigator)) return Promise.resolve(null);
      return navigator.serviceWorker.getRegistration('/').then(function (r) {
        return r || navigator.serviceWorker.register('/sw.js');
      }).then(function () { return navigator.serviceWorker.ready; });
    },
    /**
     * 'on' | 'off' | 'denied' | 'insecure' (open over HTTPS) | 'ios-install' (add to Home Screen) | 'unsupported'
     */
    state: function () {
      if (!global.isSecureContext) return Promise.resolve('insecure');
      if (!push.supported()) return Promise.resolve(isIos() && !isStandalone() ? 'ios-install' : 'unsupported');
      if (Notification.permission === 'denied') return Promise.resolve('denied');
      return push.registration().then(function (reg) { return reg.pushManager.getSubscription(); })
        .then(function (sub) { return sub && Notification.permission === 'granted' ? 'on' : 'off'; })
        .catch(function () { return 'unsupported'; });
    },
    send: function (sub) {
      const json = sub.toJSON ? sub.toJSON() : sub;
      return fetch(BACKEND_ORIGIN + '/api/me/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: { endpoint: json.endpoint, keys: json.keys }, lang: currentLang() })
      }).then(function (r) {
        if (r.ok) return true;
        return r.json().catch(function () { return {}; }).then(function (d) { throw new Error(d.error || 'Could not turn on notifications.'); });
      });
    },
    enable: function () {
      if (!push.supported()) return Promise.reject(new Error('This browser cannot show notifications.'));
      return Notification.requestPermission().then(function (perm) {
        if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked. Allow them for this site in your browser settings.' : 'Notifications were not allowed.');
        return Promise.all([push.registration(), fetch(BACKEND_ORIGIN + '/api/push/key').then(function (r) { return r.json(); })]);
      }).then(function (both) {
        const reg = both[0];
        const key = both[1] && both[1].publicKey;
        if (!key) throw new Error('Could not turn on notifications.');
        return reg.pushManager.getSubscription().then(function (old) {
          // A subscription made with another server key cannot receive our pushes.
          const oldKey = old && old.options && old.options.applicationServerKey ? bytesToB64u(old.options.applicationServerKey) : null;
          if (old && oldKey && oldKey !== key) return old.unsubscribe().then(function () { return null; });
          return old;
        }).then(function (sub) {
          return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
        });
      }).then(function (sub) { return push.send(sub).then(function () { return 'on'; }); });
    },
    disable: function () {
      if (!push.supported()) return Promise.resolve('off');
      return push.registration().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
        if (!sub) return 'off';
        const endpoint = sub.endpoint;
        return sub.unsubscribe().catch(function () {}).then(function () {
          return fetch(BACKEND_ORIGIN + '/api/me/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: endpoint }) }).catch(function () {});
        }).then(function () { return 'off'; });
      }).catch(function () { return 'off'; });
    },
    test: function () {
      return fetch(BACKEND_ORIGIN + '/api/me/push/test', { method: 'POST' }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Could not send a test notification.'); return d; });
      });
    },
    // Once per session: make sure the server still has this browser (and its language) for this member.
    sync: function () {
      if (!push.supported() || Notification.permission !== 'granted') return;
      try { if (global.sessionStorage.getItem('alumni_push_synced') === currentLang()) return; } catch (e) { /* ignore */ }
      push.registration().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
        if (!sub) return;
        return push.send(sub).then(function () { try { global.sessionStorage.setItem('alumni_push_synced', currentLang()); } catch (e) { /* ignore */ } });
      }).catch(function () {});
    }
  };

  async function logout() {
    stopLive();
    try { await push.disable(); } catch (e) { /* ignore */ }
    try { global.sessionStorage.removeItem('alumni_push_synced'); } catch (e) { /* ignore */ }
    try {
      await fetch(BACKEND_ORIGIN + '/api/logout', { method: 'POST' });
    } catch (e) { /* ignore network errors, still clear the local session */ }
    global.localStorage.removeItem('alumni_auth_token');
    global.localStorage.removeItem('alumni_auth_user');
    window.location.href = '/';
  }

  function renderAccount(user, role) {
    const right = document.querySelector('.navbar .nav-right');
    if (!right) return;

    // Older pages ship their own auth buttons; the shared account area replaces them.
    Array.prototype.forEach.call(right.children, function (child) {
      if (child.id === 'themeToggleBtn' || child.id === 'openModalBtn' || child.hasAttribute('data-chrome')) return;
      child.setAttribute('data-legacy-nav', '');
    });

    let area = right.querySelector('[data-chrome="account"]');
    if (!area) {
      area = document.createElement('div');
      area.className = 'nav-account';
      area.setAttribute('data-chrome', 'account');
      right.appendChild(area);
    }

    if (role === 'GUEST') {
      const path = window.location.pathname;
      area.innerHTML =
        (path === '/login' ? '' : '<a class="btn btn-ghost btn-sm" href="/login">Log in</a>') +
        (path === '/register' ? '' : '<a class="btn btn-primary btn-sm" href="/register">Sign up</a>');
      return;
    }

    const dashboard = DASHBOARD_BY_ROLE[role];
    const links = [];
    if (dashboard) links.push('<a role="menuitem" href="' + dashboard.href + '">' + (role === 'ADMIN' ? 'Admin dashboard' : 'Dashboard') + '</a>');
    links.push('<a role="menuitem" href="/profile">My profile</a>');
    links.push('<a role="menuitem" href="/search">Search</a>');
    links.push('<a role="menuitem" href="/card">Alumni card</a>');
    links.push('<a role="menuitem" href="/mentorship">Mentorship</a>');
    links.push('<a role="menuitem" href="/referrals">Referrals</a>');
    if (role === 'ADMIN') links.push('<a role="menuitem" href="/admin/mail">Email</a>');

    area.innerHTML =
      '<button type="button" class="account-trigger" aria-haspopup="menu" aria-expanded="false">' +
        '<span class="account-avatar" aria-hidden="true">' + escapeHtml(initialsOf(user.name)) + '</span>' +
        '<span class="account-name">' + escapeHtml(String(user.name || 'Account').split(' ')[0]) + '</span>' +
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
      '</button>' +
      '<div class="account-menu" role="menu" hidden>' +
        '<div class="account-menu-head">' +
          '<strong>' + escapeHtml(user.name || 'Account') + '</strong>' +
          (user.email ? '<span>' + escapeHtml(user.email) + '</span>' : '') +
          '<em>' + escapeHtml(ROLE_LABEL[role] || role) + '</em>' +
        '</div>' +
        links.join('') +
        '<button type="button" role="menuitem" class="account-logout">Log out</button>' +
      '</div>';

    const trigger = area.querySelector('.account-trigger');
    const menu = area.querySelector('.account-menu');
    const close = function () { menu.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      const open = menu.hidden;
      menu.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', function (e) { if (!area.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    area.querySelector('.account-logout').addEventListener('click', logout);
  }

  function renderFooter() {
    let footer = document.querySelector('footer.footer');
    if (!footer) {
      footer = document.createElement('footer');
      footer.className = 'footer';
      const firstScript = document.body.querySelector(':scope > script');
      document.body.insertBefore(footer, firstScript);
    }
    if (footer.hasAttribute('data-chrome')) return;
    footer.setAttribute('data-chrome', '');
    footer.innerHTML =
      '<div class="container site-footer">' +
        '<div class="site-footer-brand"><strong>AlumniSphere</strong>' + footerTagline() + '</div>' +
        '<nav class="site-footer-links" aria-label="Footer">' +
          '<a href="/">Directory</a><a href="/#jobs">Jobs</a><a href="/integrations">Alumni map</a><a href="/news">Announcements</a><a href="/events">Events</a><a href="/groups">Groups</a><a href="/classes">Classes</a><a href="/stories">Alumni stories</a><a href="/volunteers">Volunteer pool</a><a href="/surveys">Surveys</a><a href="/companies">Companies</a><a href="/give">Give</a><a href="/newsletters">Newsletter</a><a href="/app">Get the app</a><a href="/search">Search</a><a href="/status">Status</a><a href="/privacy">Privacy</a>' +
        '</nav>' +
        '<div class="site-footer-copy">&copy; ' + new Date().getFullYear() + ' AlumniSphere</div>' +
      '</div>';
  }

  // The school's own line (Admin → System → Branding), shown as written; otherwise the default, translated.
  function footerTagline() {
    const b = global.ALUMNI_BRAND;
    if (b && b.tagline) {
      const span = document.createElement('span');
      span.className = 'user-content';
      span.textContent = b.tagline;
      return span.outerHTML;
    }
    return '<span>The alumni network for our graduates and students.</span>';
  }

  function ensureMenuToggle() {
    const container = document.querySelector('.navbar .nav-container');
    if (!container || container.querySelector('.nav-menu-toggle')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-menu-toggle';
    btn.setAttribute('aria-label', 'Menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    btn.addEventListener('click', function () {
      const navbar = document.querySelector('.navbar');
      const open = !navbar.classList.contains('nav-open');
      navbar.classList.toggle('nav-open', open);
      btn.setAttribute('aria-expanded', String(open));
    });
    container.appendChild(btn);
    const nav = container.querySelector('.primary-nav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        if (e.target.closest('a, button')) {
          document.querySelector('.navbar').classList.remove('nav-open');
          btn.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }


  // On narrow phones the header hides the theme button; offer it in the menu instead.
  // Runs after renderNav, which may rebuild the menu.
  function ensureThemeItem() {
    const nav = document.querySelector('.navbar .primary-nav');
    const themeBtn = document.getElementById('themeToggleBtn');
    const toggle = document.querySelector('.nav-menu-toggle');
    if (!nav || !themeBtn || nav.querySelector('.nav-theme-item')) return;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'nav-link nav-theme-item';
    item.setAttribute('data-no-i18n', '');
    const label = function () {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      const text = dark ? 'Light theme' : 'Dark theme';
      item.textContent = global.AlumniI18n ? global.AlumniI18n.t(text) : text;
    };
    item.addEventListener('click', function () { themeBtn.click(); label(); });
    if (toggle) toggle.addEventListener('click', label);
    label();
    nav.appendChild(item);
  }

  /* Collapse the menu when it does not fit ---------------------------------- */
  let fitQueued = false;
  function fitNav() {
    fitQueued = false;
    const navbar = document.querySelector('.navbar');
    const nav = navbar && navbar.querySelector('.primary-nav');
    if (!nav) return;
    const wasCompact = navbar.classList.contains('nav-compact');
    navbar.classList.remove('nav-compact');
    if (global.matchMedia && global.matchMedia('(max-width: 860px)').matches) return;
    const overflows = nav.scrollWidth > nav.clientWidth + 1;
    navbar.classList.toggle('nav-compact', overflows);
    if (!overflows && wasCompact) navbar.classList.remove('nav-open');
  }
  function queueFitNav() {
    if (fitQueued) return;
    fitQueued = true;
    (global.requestAnimationFrame || setTimeout)(fitNav);
  }
  function watchNavFit() {
    const nav = document.querySelector('.navbar .primary-nav');
    if (!nav || nav.dataset.fitWatched) return;
    nav.dataset.fitWatched = '1';
    global.addEventListener('resize', queueFitNav);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueFitNav);
    // Labels change when the language switches or the menu is re-rendered.
    if (global.MutationObserver) new MutationObserver(queueFitNav).observe(nav, { childList: true, subtree: true, characterData: true });
  }

  /* Notifications bell ---------------------------------------------------- */
  let notifCount = 0;
  const STATUS_LABEL = { PENDING: 'Pending', REVIEWING: 'In review', SHORTLISTED: 'Shortlisted', ACCEPTED: 'Accepted', REJECTED: 'Not selected' };

  function setNotifCount(n) {
    notifCount = Number(n) || 0;
    document.querySelectorAll('[data-notif-count]').forEach(function (el) {
      el.hidden = notifCount === 0;
      el.textContent = notifCount > 9 ? '9+' : String(notifCount);
    });
    const btn = document.querySelector('.notif-trigger');
    if (btn) btn.setAttribute('aria-label', notifCount ? 'Notifications (' + notifCount + ' unread)' : 'Notifications');
    updateAppBadge();
  }

  // Sentences are built here (not stored) so they follow the selected language.
  function notifText(n) {
    const d = n.data || {};
    if (n.type === 'application_status') return 'Your application for ' + (d.jobTitle || 'a job') + ' is now ' + (STATUS_LABEL[d.status] || d.status) + '.';
    if (n.type === 'application_received') return (d.applicantName || 'Someone') + ' applied to ' + (d.jobTitle || 'your job') + '.';
    if (n.type === 'announcement') return 'New announcement: ' + (d.title || '');
    if (n.type === 'event') return 'New event: ' + (d.title || '');
    if (n.type === 'event_changed') return 'Time or place changed: ' + (d.title || '');
    if (n.type === 'event_cancelled') return 'Event cancelled: ' + (d.title || '');
    if (n.type === 'job_deadline') return (d.jobTitle || 'A saved job') + (Number(d.days) <= 0 ? ' closes today.' : Number(d.days) === 1 ? ' closes tomorrow.' : ' closes in ' + d.days + ' days.');
    if (n.type === 'mentorship_request') return (d.name || 'Someone') + ' asked you for mentorship.';
    if (n.type === 'mentorship_accepted') return (d.name || 'Your mentor') + ' accepted your mentorship request.';
    if (n.type === 'mentorship_declined') return (d.name || 'The mentor') + ' declined your mentorship request.';
    if (n.type === 'mentorship_ended') return (d.name || 'Someone') + ' ended your mentorship.';
    if (n.type === 'referral_request') return (d.name || 'Someone') + ' asked you for a referral: ' + (d.jobTitle || '') + ' at ' + (d.company || '') + '.';
    if (n.type === 'referral_accepted') return (d.name || 'The graduate') + ' agreed to refer you for ' + (d.jobTitle || 'the role') + '.';
    if (n.type === 'referral_referred') return (d.name || 'The graduate') + ' referred you for ' + (d.jobTitle || 'the role') + ' at ' + (d.company || '') + '.';
    if (n.type === 'referral_declined') return (d.name || 'The graduate') + " can't refer you for " + (d.jobTitle || 'the role') + '.';
    if (n.type === 'report_filed') return 'New report to review: ' + (d.label || '');
    if (n.type === 'content_held') return 'Held by the content filter: ' + (d.label || '');
    if (n.type === 'held_approved') return 'Your post was approved and published: ' + (d.label || '');
    if (n.type === 'held_rejected') return 'Your post was not published: ' + (d.label || '') + (d.note ? ' — ' + d.note : '');
    if (n.type === 'group_post') return (d.name || 'Someone') + ' posted in ' + (d.groupName || 'your group') + '.';
    if (n.type === 'group_event') return 'New event in ' + (d.groupName || 'your group') + ': ' + (d.title || '');
    if (n.type === 'verification_request') return (d.name || 'A member') + ' asked to be verified.';
    if (n.type === 'verification_approved') return 'Your account is now verified.';
    if (n.type === 'verification_rejected') return 'Your verification request was not approved.';
    if (n.type === 'survey') return 'New survey: ' + (d.title || '');
    if (n.type === 'donation_pledged') return 'New pledge to confirm: ' + (d.title || '');
    if (n.type === 'donation_confirmed') return 'Your gift arrived. Thank you! ' + (d.title || '');
    if (n.type === 'story_submitted') return 'New story to review: ' + (d.title || '');
    if (n.type === 'story_approved') return 'Your story was published: ' + (d.title || '');
    if (n.type === 'story_rejected') return 'Your story needs changes: ' + (d.title || '');
    if (n.type === 'system_error') return (d.source === 'client' ? 'Browser error: ' : 'Server error: ') + (d.message || '');
    return 'You have a new notification.';
  }

  const NOTIF_ICONS = {
    application_status: '<path d="M20 6 9 17l-5-5"/>',
    application_received: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
    announcement: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    event: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    event_changed: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    event_cancelled: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M10 14l4 4M14 14l-4 4"/>',
    job_deadline: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/>',
    mentorship_request: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    mentorship_accepted: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    mentorship_declined: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    mentorship_ended: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    referral_request: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    referral_accepted: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    referral_referred: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    referral_declined: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    survey: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    donation_pledged: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    donation_confirmed: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    story_submitted: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    story_approved: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    story_rejected: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    system_error: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
    group_post: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    group_event: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    verification_request: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    verification_approved: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    verification_rejected: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M10 9l4 4M14 9l-4 4"/>',
    content_held: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v4M12 16h.01"/>',
    held_approved: '<path d="M20 6 9 17l-5-5"/>',
    held_rejected: '<path d="M18 6 6 18M6 6l12 12"/>',
    report_filed: '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.33 2q2 0 3.67-.8a.5.5 0 0 1 .7.46v9.62a1 1 0 0 1-.4.8A6 6 0 0 1 16 15c-3 0-5-2-7.33-2q-2 0-3.67.8"/>'
  };

  function timeAgo(iso) {
    const diff = (new Date(iso).getTime() - Date.now()) / 1000;
    const lang = document.documentElement.lang || 'en';
    const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }) : null;
    const steps = [[60, 'second'], [3600, 'minute', 60], [86400, 'hour', 3600], [604800, 'day', 86400], [Infinity, 'week', 604800]];
    for (let i = 0; i < steps.length; i++) {
      if (Math.abs(diff) < steps[i][0]) {
        const unit = steps[i][1], div = steps[i][2] || 1;
        const v = Math.round(diff / div);
        return rtf ? rtf.format(v, unit) : Math.abs(v) + ' ' + unit + 's ago';
      }
    }
    return '';
  }

  let bellReload = null;
  function bellChanged() {
    if (bellReload) bellReload();
    const btn = document.querySelector('.notif-trigger');
    if (btn && !(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      btn.classList.remove('ring');
      void btn.offsetWidth; // restart the animation
      btn.classList.add('ring');
    }
  }

  // A search button for everyone (on phones it lives in the account menu / footer instead).
  function renderSearch() {
    const right = document.querySelector('.navbar .nav-right');
    if (!right || right.querySelector('[data-chrome="search"]') || window.location.pathname === '/search') return;
    const a = document.createElement('a');
    a.className = 'nav-search';
    a.href = '/search';
    a.setAttribute('data-chrome', 'search');
    a.setAttribute('aria-label', 'Search');
    a.title = 'Search (/)';
    a.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    right.insertBefore(a, right.firstChild);
    // "/" anywhere (outside a text field) opens search.
    document.addEventListener('keydown', function (e) {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      window.location.href = '/search';
    });
  }

  function renderBell(role) {
    const right = document.querySelector('.navbar .nav-right');
    let wrap = right && right.querySelector('[data-chrome="bell"]');
    if (role === 'GUEST' || !right) { if (wrap) wrap.remove(); return; }
    if (wrap) return;

    wrap = document.createElement('div');
    wrap.className = 'notif-wrap';
    wrap.setAttribute('data-chrome', 'bell');
    wrap.innerHTML =
      '<button type="button" class="notif-trigger" aria-haspopup="true" aria-expanded="false" aria-label="Notifications">' +
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>' +
        '<span class="notif-count" data-notif-count hidden></span>' +
      '</button>' +
      '<div class="notif-panel" hidden>' +
        '<div class="notif-head"><strong>Notifications</strong><button type="button" class="notif-readall">Mark all as read</button></div>' +
        '<div class="notif-list" role="list"></div>' +
        '<div class="notif-foot" hidden></div>' +
      '</div>';
    const account = right.querySelector('[data-chrome="account"]');
    right.insertBefore(wrap, account || null);

    const trigger = wrap.querySelector('.notif-trigger');
    const panel = wrap.querySelector('.notif-panel');
    const list = wrap.querySelector('.notif-list');

    function draw(items) {
      if (!items.length) {
        list.innerHTML = '<p class="notif-empty">You\'re all caught up.</p>';
        return;
      }
      list.innerHTML = '';
      items.forEach(function (n) {
        const a = document.createElement('a');
        a.className = 'notif-item' + (n.read ? '' : ' unread');
        a.setAttribute('role', 'listitem');
        a.href = n.link && n.link.charAt(0) === '/' ? n.link : '#';
        a.innerHTML =
          '<span class="notif-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (NOTIF_ICONS[n.type] || NOTIF_ICONS.announcement) + '</svg></span>' +
          '<span class="notif-body"><span class="notif-text"></span><time></time></span>';
        a.querySelector('.notif-text').textContent = notifText(n);
        const time = a.querySelector('time');
        time.dateTime = n.createdAt;
        time.textContent = timeAgo(n.createdAt);
        time.setAttribute('data-no-i18n', '');
        a.addEventListener('click', function (e) {
          if (!n.read) {
            e.preventDefault();
            const go = function () { window.location.href = a.href; };
            fetch(BACKEND_ORIGIN + '/api/me/notifications/read', {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [n.id] })
            }).then(go, go);
          }
        });
        list.appendChild(a);
      });
    }

    function load() {
      list.innerHTML = '<p class="notif-empty">Loading…</p>';
      fetch(BACKEND_ORIGIN + '/api/me/notifications?limit=15')
        .then(function (r) { return r.ok ? r.json() : Promise.reject(r); })
        .then(function (d) { draw(d.notifications || []); setNotifCount(d.unread); })
        .catch(function () { list.innerHTML = '<p class="notif-empty">Could not load notifications.</p>'; });
    }

    // Offer notifications on this device at the bottom of the panel.
    const foot = wrap.querySelector('.notif-foot');
    function drawFoot() {
      push.state().then(function (st) {
        let dismissed = false;
        try { dismissed = global.localStorage.getItem('alumni_push_prompt') === 'dismissed'; } catch (e) { /* ignore */ }
        if (st === 'off' && !dismissed) {
          foot.innerHTML = '<span>Get notifications on this device, even when the site is closed.</span><span class="notif-foot-actions"><button type="button" class="notif-push-later">Not now</button><button type="button" class="notif-push-on">Turn on</button></span>';
          foot.hidden = false;
          foot.querySelector('.notif-push-later').addEventListener('click', function (e) {
            e.stopPropagation();
            try { global.localStorage.setItem('alumni_push_prompt', 'dismissed'); } catch (err) { /* ignore */ }
            foot.hidden = true;
          });
          foot.querySelector('.notif-push-on').addEventListener('click', function (e) {
            e.stopPropagation();
            const btn = e.currentTarget;
            btn.disabled = true;
            push.enable().then(function () {
              foot.innerHTML = '<span>Notifications are on for this device.</span>';
              setTimeout(function () { foot.hidden = true; }, 4000);
            }).catch(function (err) {
              foot.innerHTML = '<span class="notif-foot-error"></span>';
              foot.firstChild.textContent = err.message;
            });
          });
        } else if (st === 'ios-install' && !dismissed) {
          foot.innerHTML = '<span>To get notifications on iPhone, add this site to your Home Screen (Share → Add to Home Screen) and open it from there.</span>';
          foot.hidden = false;
        } else {
          foot.hidden = true;
        }
      });
    }
    bellReload = function () { if (!panel.hidden) load(); };

    const close = function () { panel.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      const open = panel.hidden;
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) { load(); drawFoot(); }
    });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    wrap.querySelector('.notif-readall').addEventListener('click', function () {
      fetch(BACKEND_ORIGIN + '/api/me/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(function () {
          list.querySelectorAll('.notif-item.unread').forEach(function (el) { el.classList.remove('unread'); });
          setNotifCount(0);
        })
        .catch(function () { /* keep state */ });
    });
    setNotifCount(notifCount);
  }

  function showDeletedNotice() {
    let flag = null;
    try { flag = global.sessionStorage.getItem('alumni_account_deleted'); global.sessionStorage.removeItem('alumni_account_deleted'); } catch (e) { /* ignore */ }
    const header = document.querySelector('header.navbar');
    if (!flag || !header) return;
    const bar = document.createElement('div');
    bar.className = 'verify-banner';
    bar.setAttribute('role', 'status');
    bar.innerHTML = '<div class="container verify-banner-inner"><span class="verify-text"><strong>Your account has been deleted.</strong> <span>Thank you for being part of AlumniSphere.</span></span></div>';
    header.insertAdjacentElement('afterend', bar);
    setTimeout(function () { bar.remove(); }, 8000);
  }

  /* Email confirmation banner ------------------------------------------- */
  const SESSION_CHECK_KEY = 'alumni_me_checked';
  const BANNER_DISMISS_KEY = 'alumni_verify_dismissed';

  // Refresh the stored user from the server now and then, so flags such as
  // emailVerified stay current (e.g. after confirming in another tab or device).
  function refreshCurrentUser(role) {
    if (role === 'GUEST') return;
    try {
      const last = Number(global.sessionStorage.getItem(SESSION_CHECK_KEY) || 0);
      if (Date.now() - last < 5 * 60 * 1000) return;
      global.sessionStorage.setItem(SESSION_CHECK_KEY, String(Date.now()));
    } catch (e) { /* storage blocked: check every load */ }
    fetch(BACKEND_ORIGIN + '/api/me')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.user) return;
        const current = getCurrentUser() || {};
        const merged = Object.assign({}, current, d.user);
        if (JSON.stringify(merged) === JSON.stringify(current)) return;
        global.localStorage.setItem('alumni_auth_user', JSON.stringify(merged));
        renderVerifyBanner(merged, getCurrentRole(merged));
      })
      .catch(function () { /* offline */ });
  }

  function renderVerifyBanner(user, role) {
    const existing = document.querySelector('[data-chrome="verify"]');
    const path = window.location.pathname;
    let dismissed = false;
    try { dismissed = global.sessionStorage.getItem(BANNER_DISMISS_KEY) === '1'; } catch (e) { /* ignore */ }
    const show = role !== 'GUEST' && user && user.emailVerified === false && !dismissed && path !== '/verify-email';
    if (!show) { if (existing) existing.remove(); return; }
    if (existing) return;

    const header = document.querySelector('header.navbar');
    if (!header) return;
    const bar = document.createElement('div');
    bar.className = 'verify-banner';
    bar.setAttribute('data-chrome', 'verify');
    bar.setAttribute('role', 'status');
    bar.innerHTML =
      '<div class="container verify-banner-inner">' +
        '<span class="verify-text"><strong>Confirm your email address.</strong> <span>We sent a link to</span> <span class="verify-email" data-no-i18n></span></span>' +
        '<span class="verify-actions">' +
          '<button type="button" class="verify-resend">Resend link</button>' +
          '<a class="verify-resend verify-change" href="/verify-email">Wrong address?</a>' +
          '<button type="button" class="verify-close" aria-label="Dismiss">&times;</button>' +
        '</span>' +
      '</div>';
    bar.querySelector('.verify-email').textContent = user.email || '';
    header.insertAdjacentElement('afterend', bar);

    const resend = bar.querySelector('.verify-resend');
    resend.addEventListener('click', function () {
      resend.disabled = true;
      resend.textContent = 'Sending…';
      fetch(BACKEND_ORIGIN + '/api/me/verify-email', { method: 'POST' })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (res.d.alreadyVerified) {
            const u = Object.assign({}, getCurrentUser() || {}, { emailVerified: true });
            global.localStorage.setItem('alumni_auth_user', JSON.stringify(u));
            bar.remove();
            return;
          }
          resend.textContent = res.ok ? 'Link sent' : 'Could not send';
          if (!res.ok) resend.title = res.d.error || res.d.message || '';
          // Local development without a mail provider: offer the link directly.
          if (res.d.devVerifyToken && !bar.querySelector('.verify-dev')) {
            const a = document.createElement('a');
            a.className = 'verify-dev';
            a.href = '/verify-email?token=' + encodeURIComponent(res.d.devVerifyToken);
            a.textContent = 'Open link (dev)';
            resend.insertAdjacentElement('afterend', a);
          }
        })
        .catch(function () { resend.textContent = 'Could not send'; })
        .finally(function () { setTimeout(function () { resend.disabled = false; resend.textContent = 'Resend link'; }, 30000); });
    });
    bar.querySelector('.verify-close').addEventListener('click', function () {
      try { global.sessionStorage.setItem(BANNER_DISMISS_KEY, '1'); } catch (e) { /* ignore */ }
      bar.remove();
    });
  }

  function renderChrome(user, role) {
    ensureMenuToggle();
    renderNav(role);
    ensureThemeItem();
    renderAccount(user, role);
    renderBell(role);
    renderSearch();
    renderFooter();
    renderVerifyBanner(user, role);
    showDeletedNotice();
    refreshCurrentUser(role);
    const brand = document.querySelector('.navbar .brand');
    if (brand) brand.setAttribute('href', '/');
  }

  function applyRoleNavigation() {
    if (typeof document === 'undefined') return;

    const user = getCurrentUser();
    const role = getCurrentRole(user);

    document.documentElement.setAttribute('data-user-role', role);

    // 1. Toggle visibility on every role-annotated element
    const roleNodes = document.querySelectorAll('[data-roles]');
    roleNodes.forEach(function (el) {
      const allowed = isRoleAllowed(el.getAttribute('data-roles'), role);
      if (allowed) {
        el.hidden = false;
        if (el.getAttribute('data-display')) {
          el.style.display = el.getAttribute('data-display');
        } else if (el.style.display === 'none') {
          el.style.display = '';
        }
      } else {
        el.hidden = true;
        el.style.display = 'none';
      }
    });

    // 2. Update authenticated user badge if present
    const userBadge = document.getElementById('navUserBadge');
    if (userBadge) {
      userBadge.textContent = user && user.name ? user.name + ' (' + role + ')' : '';
    }

    // 3. If active tab in SPA became hidden for current role, fall back to Directory tab
    const activeTabBtn = document.querySelector('.primary-nav .tab-btn.active');
    if (activeTabBtn && (activeTabBtn.hidden || activeTabBtn.style.display === 'none')) {
      const fallbackBtn = document.getElementById('nav-directory');
      if (fallbackBtn) {
        fallbackBtn.click();
      }
    }

    // 4. Render dynamic nav bars on standalone pages (login, register, admin)
    renderChrome(user, role);
    pollUnread(role);
    watchNavFit();
    queueFitNav();

    // 5. Resolve backend-hosted links cleanly across localhost:3000 and production domains
    document.querySelectorAll('a[data-backend-path]').forEach(function (link) {
      const targetPath = link.getAttribute('data-backend-path');
      if (targetPath) {
        link.setAttribute('href', BACKEND_ORIGIN + targetPath);
      }
    });

    return { user: user, role: role };
  }

  const AlumniNav = {
    MENU_BY_ROLE: MENU_BY_ROLE,
    getCurrentUser: getCurrentUser,
    getCurrentRole: getCurrentRole,
    getMenuItemsForRole: getMenuItemsForRole,
    isRoleAllowed: isRoleAllowed,
    refresh: applyRoleNavigation,
    setUnread: setUnread,
    refreshCounts: refreshCounts,
    stopLive: function () { live.role = null; stopLive(); },
    push: push,
    logout: logout
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AlumniNav;
  }

  if (typeof global !== 'undefined') {
    global.AlumniNav = AlumniNav;
  }

  // Report JavaScript errors so admins see them in Admin → System. A few per page at most.
  if (typeof window !== 'undefined' && window.addEventListener && !global.__alumniErrorReporter) {
    global.__alumniErrorReporter = true;
    let sent = 0;
    const seen = new Set();
    const report = function (p) {
      if (sent >= 5 || !p.message) return;
      const key = p.message + '|' + (p.source || '') + '|' + (p.line || '');
      if (seen.has(key)) return;
      seen.add(key);
      sent++;
      try {
        fetch(BACKEND_ORIGIN + '/api/client-errors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({}, p, { page: location.pathname + location.search })),
          keepalive: true
        }).catch(function () {});
      } catch (e) { /* ignore */ }
    };
    window.addEventListener('error', function (e) {
      if (!e || !e.message) return; // failed images/scripts carry no message
      report({ message: String(e.message).slice(0, 500), source: e.filename, line: e.lineno, col: e.colno, stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 3000) : '' });
    });
    // Something the content security policy blocked (a script or connection it doesn't allow).
    document.addEventListener('securitypolicyviolation', function (e) {
      report({ message: 'Blocked by the content security policy: ' + e.effectiveDirective + ' ' + (e.blockedURI || 'inline'), source: e.sourceFile, line: e.lineNumber });
    });
    window.addEventListener('unhandledrejection', function (e) {
      const r = e && e.reason;
      report({ message: 'Unhandled promise rejection: ' + String((r && r.message) || r).slice(0, 400), stack: r && r.stack ? String(r.stack).slice(0, 3000) : '' });
    });
  }

  // Installable app + offline copies of visited pages. Needs a secure origin (HTTPS or localhost).
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && global.isSecureContext) {
    global.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* optional */ });
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', applyRoleNavigation);
    } else {
      applyRoleNavigation();
    }
    window.addEventListener('storage', function (e) {
      if (e.key === 'alumni_auth_user' || e.key === 'alumni_auth_token') {
        applyRoleNavigation();
      }
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
