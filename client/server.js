const express = require('express');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const seo = require('./seo');
const { sendHtml } = require('./csp');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

app.disable('x-powered-by');
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
// Pages, scripts and styles go out compressed (brotli or gzip, whichever the browser takes).
app.use(compression());

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // Camera: organisers scan ticket QR codes on /events/:id/checkin.
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(self)'
  });
  next();
});

// Any other .html file (offline page, 404...) also goes out under the content policy.
app.use((req, res, next) => {
  if (req.method !== 'GET' || !/^\/[\w-]+\.html$/.test(req.path)) return next();
  const file = req.path.slice(1);
  if (!fs.existsSync(path.join(PUBLIC_DIR, file))) return next();
  return sendHtml(req, res, seo.template(file));
});

// Scripts and the manifest that carry the site's name, renamed for this school (branding.js).
app.use(require('./branding').staticFiles);

// HTML pages are served by the routes below; static assets get a short cache.
// The service worker and manifest are re-checked on every visit so updates roll out at once.
app.use(express.static(PUBLIC_DIR, {
  index: false,
  extensions: false,
  maxAge: '1h',
  setHeaders(res, file) {
    if (/[\\/](sw\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
  }
}));

// Health check endpoint
app.get(['/api/health', '/health'], (req, res) => {
  res.json({
    status: 'ok',
    message: 'healthy',
    online: true,
    service: 'alumni-client',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    serverVersion: '1.0.0'
  });
});

// Swagger documentation route redirect
app.get(['/api/swagger', '/swagger', '/api/docs'], (req, res) => {
  const backendPort = process.env.BACKEND_PORT || 5001;
  const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
  const targetOrigin = process.env.BACKEND_PUBLIC_URL || `http://localhost:${backendPort}`;
  res.redirect(`${targetOrigin.replace(/\/$/, '')}/api/swagger${queryString}`);
});

// Page routes: clean URL and legacy .html path both serve the page.
const PAGES = {
  '/': 'index.html',
  '/register': 'register.html',
  '/login': 'login.html',
  '/reset-password': 'reset-password.html',
  '/admin': 'admin.html',
  '/admin/mail': 'admin-mail.html',
  '/integrations': 'integrations.html',
  '/profile': 'profile.html',
  '/student': 'student.html',
  '/alumni-portal': 'alumni-portal.html',
  '/messages': 'messages.html',
  '/verify-email': 'verify-email.html',
  '/invite': 'invite.html',
  '/unsubscribe': 'unsubscribe.html',
  '/privacy': 'privacy.html',
  '/search': 'search.html',
  '/welcome': 'welcome.html',
  '/not-me': 'not-me.html',
  '/status': 'status.html'
};

Object.entries(PAGES).forEach(([route, file]) => {
  const paths = route === '/' ? ['/', '/index.html'] : [route, '/' + file];
  app.get(paths, seo.page(file));
});

// Search engines
app.get('/robots.txt', seo.robots);
app.get('/sitemap.xml', seo.sitemap);

// Job detail: /jobs/<job id>
// Short links to the tabs of the home page.
app.get(['/jobs', '/applications', '/directory'], (req, res) => {
  const tab = req.path === '/directory' ? 'directory' : req.path.slice(1);
  res.redirect(302, `/${tab === 'directory' ? '' : '#' + tab}`);
});

app.get('/jobs/:id', seo.page('job.html', 'job'));

// Announcements: /news and /news/<announcement id>
app.get('/news', seo.page('news.html'));
app.get('/news/:id', seo.page('news.html', 'news'));

// Mentorship requests (signed-in members)
app.get('/mentorship', seo.page('mentorship.html'));
app.get('/referrals', seo.page('referrals.html'));

// Events: /events and /events/<event id>
app.get('/events', seo.page('events.html'));
app.get('/events/:id', seo.page('events.html', 'event'));
app.get('/events/:id/checkin', seo.page('checkin.html'));

// Alumni stories and class pages.
app.get('/stories', seo.page('stories.html'));
app.get('/stories/:id', seo.page('stories.html', 'story'));
app.get('/classes', seo.page('classes.html'));
app.get('/classes/:id', seo.page('classes.html', 'class'));
// Volunteer pool and surveys.
app.get('/volunteers', seo.page('volunteers.html'));
app.get('/surveys', seo.page('surveys.html'));
app.get('/surveys/:id', seo.page('surveys.html'));

// Company pages, giving campaigns and the newsletter archive.
app.get('/companies', seo.page('companies.html'));
app.get('/companies/:id', seo.page('companies.html', 'company'));
app.get('/give', seo.page('give.html'));
app.get('/give/:id', seo.page('give.html', 'campaign'));
app.get('/newsletters', seo.page('newsletters.html'));
app.get('/newsletters/:id', seo.page('newsletters.html', 'newsletter'));
app.get('/app', seo.page('app.html'));
// Digital alumni card, and the public page its QR code opens.
app.get('/card', seo.page('card.html'));
app.get('/card/verify/:token', seo.page('card.html'));

// Groups: /groups and /groups/<group id>
app.get('/groups', seo.page('groups.html'));
app.get('/groups/:id', seo.page('groups.html', 'group'));

// Public alumni profile: /people/<alumni id>
app.get('/people/:id', seo.page('person.html', 'person'));

app.get('/favicon.ico', (req, res) => res.redirect(301, '/favicon.svg'));

// Anything else is a real 404, not a silent copy of the home page.
app.use((req, res) => {
  if (req.method === 'GET' && req.accepts('html')) {
    return sendHtml(req, res, seo.template('404.html'), 404);
  }
  res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, () => {
  console.log(`🌐 Frontend client running on http://localhost:${PORT}`);
});
