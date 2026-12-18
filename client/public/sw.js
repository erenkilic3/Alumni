/*
 * AlumniSphere service worker.
 *
 * Pages and assets are fetched from the network first so a deploy is visible
 * immediately; the last good copy is kept so pages you've visited still open
 * offline, and anything else falls back to /offline.html.
 * API calls, uploads and other origins are never touched.
 *
 * It also shows push notifications (new messages, mentorship answers, …) and opens
 * the right page when one is tapped.
 */
const VERSION = 'v11';
const CACHE = 'alumnisphere-' + VERSION;
const PRECACHE = ['/offline.html', '/styles.css', '/site-chrome.css', '/theme.css', '/i18n.js', '/favicon.svg', '/icons/icon-192.png', '/fonts/inter.css', '/fonts/inter-latin.woff2', '/fonts/serif-latin.woff2'];
const MAX_ENTRIES = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('alumnisphere-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js' || url.pathname === '/health') return;
  if (req.headers.get('range')) return;

  const isPage = req.mode === 'navigate';
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      // Keep successful, plain responses only (not redirects, errors or partials).
      if (res.ok && res.status === 200 && res.type === 'basic') {
        // Pages are cached without their query string so /jobs?q=x still opens /jobs offline.
        const key = isPage ? url.origin + url.pathname : req;
        cache.put(key, res.clone()).then(() => trim(cache)).catch(() => {});
      }
      return res;
    } catch (err) {
      const hit = await cache.match(isPage ? url.origin + url.pathname : req);
      if (hit) return hit;
      if (isPage) return (await cache.match('/offline.html')) || Response.error();
      return Response.error();
    }
  })());
});

/* ------------------------------------------------------------ push */

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  const url = typeof data.url === 'string' && data.url.charAt(0) === '/' ? data.url : '/';
  event.waitUntil((async () => {
    // Someone is looking at the site right now: the page updates live, no need to buzz.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.some((w) => w.focused && w.visibilityState === 'visible')) return;
    await self.registration.showNotification(data.title || 'AlumniSphere', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of windows) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      await w.focus();
      if ('navigate' in w) return w.navigate(url);
      return undefined;
    }
    return self.clients.openWindow(url);
  })());
});
