/*
 * AlumniSphere service worker.
 *
 * Pages and assets are fetched from the network first so a deploy is visible
 * immediately; the last good copy is kept so pages you've visited still open
 * offline, and anything else falls back to /offline.html.
 * API calls, uploads and other origins are never touched.
 */
const VERSION = 'v1';
const CACHE = 'alumnisphere-' + VERSION;
const PRECACHE = ['/offline.html', '/styles.css', '/site-chrome.css', '/theme.css', '/i18n.js', '/favicon.svg', '/icons/icon-192.png'];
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
