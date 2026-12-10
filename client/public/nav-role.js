/**
 * Dynamic Role-Based Navigation Helper (AlumniNav)
 *
 * Dynamically shows, hides, and renders navigation menu items and role-gated actions
 * based on the authenticated user's role (`GUEST`, `STUDENT`, `ALUMNI`, `ADMIN`)
 * stored in localStorage (`alumni_auth_user`), aligned with ddd.md RBAC rules.
 */
(function (global) {
  'use strict';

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
  }

  function pollUnread(role) {
    if (unreadTimer) { clearInterval(unreadTimer); unreadTimer = null; }
    if (role === 'GUEST') return setUnread(0);
    const check = function () {
      if (document.hidden) return;
      fetch(BACKEND_ORIGIN + '/api/me/unread')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d) setUnread(d.unread); })
        .catch(function () { /* offline: keep the last value */ });
    };
    check();
    unreadTimer = setInterval(check, 60000);
    if (!pollUnread.listening) {
      pollUnread.listening = true;
      document.addEventListener('visibilitychange', function () { if (!document.hidden && unreadTimer) check(); });
    }
  }

  async function logout() {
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
        '<div class="site-footer-brand"><strong>AlumniSphere</strong><span>The alumni network for our graduates and students.</span></div>' +
        '<nav class="site-footer-links" aria-label="Footer">' +
          '<a href="/">Directory</a><a href="/#jobs">Jobs</a><a href="/integrations">Alumni map</a><a href="/news">Announcements</a>' +
        '</nav>' +
        '<div class="site-footer-copy">&copy; ' + new Date().getFullYear() + ' AlumniSphere</div>' +
      '</div>';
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
    renderAccount(user, role);
    renderFooter();
    renderVerifyBanner(user, role);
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
    logout: logout
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AlumniNav;
  }

  if (typeof global !== 'undefined') {
    global.AlumniNav = AlumniNav;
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
