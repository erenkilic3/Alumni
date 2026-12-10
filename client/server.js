const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

app.disable('x-powered-by');
app.set('trust proxy', 'loopback, linklocal, uniquelocal');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)'
  });
  next();
});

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
  '/verify-email': 'verify-email.html'
};

Object.entries(PAGES).forEach(([route, file]) => {
  const paths = route === '/' ? ['/', '/index.html'] : [route, '/' + file];
  app.get(paths, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(PUBLIC_DIR, file));
  });
});

// Job detail: /jobs/<job id>
// Short links to the tabs of the home page.
app.get(['/jobs', '/applications', '/directory'], (req, res) => {
  const tab = req.path === '/directory' ? 'directory' : req.path.slice(1);
  res.redirect(302, `/${tab === 'directory' ? '' : '#' + tab}`);
});

app.get('/jobs/:id', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'job.html'));
});

// Announcements: /news and /news/<announcement id>
app.get(['/news', '/news/:id'], (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'news.html'));
});

// Mentorship requests (signed-in members)
app.get('/mentorship', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'mentorship.html'));
});

// Events: /events and /events/<event id>
app.get(['/events', '/events/:id'], (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'events.html'));
});

// Public alumni profile: /people/<alumni id>
app.get('/people/:id', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'person.html'));
});

app.get('/favicon.ico', (req, res) => res.redirect(301, '/favicon.svg'));

// Anything else is a real 404, not a silent copy of the home page.
app.use((req, res) => {
  if (req.method === 'GET' && req.accepts('html')) {
    return res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'));
  }
  res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, () => {
  console.log(`🌐 Frontend client running on http://localhost:${PORT}`);
});
