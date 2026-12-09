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

  const MENU_BY_ROLE = {
    GUEST: [
      { label: 'Directory', href: '/' },
      { label: 'Integrations & Map', href: '/integrations' },
      { label: 'Login', href: '/login' },
      { label: 'Register', href: '/register' }
    ],
    STUDENT: [
      { label: 'Directory', href: '/' },
      { label: 'Student Portal', href: '/student' },
      { label: 'Integrations & AI', href: '/integrations' },
      { label: 'My Profile', href: '/profile' },
      { label: 'Announcements', href: BACKEND_ORIGIN + '/announcements', external: true }
    ],
    ALUMNI: [
      { label: 'Directory', href: '/' },
      { label: 'Alumni Portal', href: '/alumni-portal' },
      { label: 'Integrations & Map', href: '/integrations' },
      { label: 'My Profile', href: '/profile' },
      { label: 'Announcements', href: BACKEND_ORIGIN + '/announcements', external: true }
    ],
    ADMIN: [
      { label: 'Directory', href: '/' },
      { label: 'Admin', href: '/admin' },
      { label: 'Integrations', href: '/integrations' },
      { label: 'Mail Test', href: '/admin/mail' },
      { label: 'My Profile', href: '/profile' },
      { label: 'Users', href: BACKEND_ORIGIN + '/users', external: true },
      { label: 'API Docs', href: BACKEND_ORIGIN + '/api/swagger', external: true }
    ]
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

  function renderDynamicNavContainers(role) {
    if (typeof document === 'undefined') return;
    const containers = document.querySelectorAll('.primary-nav[data-dynamic-nav="true"]');
    if (!containers.length) return;

    const pathname = (window.location && window.location.pathname) || '/';
    const items = getMenuItemsForRole(role);

    containers.forEach(function (nav) {
      nav.innerHTML = items
        .map(function (item) {
          const isActive = !item.external && (pathname === item.href || pathname === item.href + '.html');
          const attrs = item.external ? ' target="_blank" rel="noopener noreferrer"' : '';
          const aria = isActive ? ' aria-current="page"' : '';
          return (
            '<a href="' + item.href + '" class="nav-link' + (isActive ? ' active' : '') + '"' + attrs + aria + '>' +
            item.label +
            '</a>'
          );
        })
        .join('');
    });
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
    renderDynamicNavContainers(role);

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
    refresh: applyRoleNavigation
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
