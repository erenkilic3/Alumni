const path = require('path');
const express = require('express');
const compression = require('compression');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const { loggerMiddleware, guardian404Middleware, handle404Page, guardian5xxMiddleware, authMiddleware } = require('./middlewares');

const { securityHeaders, corsMiddleware, limits, requireDatabaseInProduction } = require('./middlewares/security');

const app = express();
const PORT = process.env.PORT || 5001;

app.disable('x-powered-by');
// Behind nginx / docker: trust private-network proxies so req.ip is the real client address.
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
// Express 5 parses ?a[b]=1 flat by default; keep the nested parsing the API was built on.
app.set('query parser', 'extended');
// Express 5 makes req.query a read-only getter; guards narrow it (e.g. scopeToSelf), so give each
// request its own writable copy.
app.use((req, res, next) => {
  Object.defineProperty(req, 'query', { value: { ...req.query }, writable: true, enumerable: true, configurable: true });
  next();
});

// JSON responses go out compressed (brotli or gzip).
app.use(compression());

// This school's name in place of "AlumniSphere" in API messages (see services/branding.service.js).
const Branding = require('./services/branding.service');
app.use((req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (Branding.nameSync() === Branding.DEFAULT_NAME || body == null) return json(body);
    const text = JSON.stringify(body);
    return text.includes('AlumniSphere') ? res.type('json').send(Branding.apply(text)) : json(body);
  };
  next();
});
app.use(loggerMiddleware);
app.use(securityHeaders);
app.use(corsMiddleware);

const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#111418"/><g fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" transform="translate(4 4)"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></g></svg>';
app.get(['/favicon.ico', '/favicon.svg'], (req, res) => {
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(FAVICON_SVG);
});

// Small JSON bodies everywhere except file uploads (base64 images / PDFs).
const UPLOAD_PATHS = new Set(['/api/integrations/cloudinary/upload']);
const jsonSmall = express.json({ limit: '1mb' });
const jsonLarge = express.json({ limit: '10mb' });
app.use((req, res, next) => (UPLOAD_PATHS.has(req.path) ? jsonLarge : jsonSmall)(req, res, next));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
// Express 5 leaves req.body undefined when there is no body; handlers expect an object.
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });

// Centralized PostgreSQL Database Module
const db = require('./db');
// The first connection also creates or updates the tables. Until it has finished (or
// failed), API requests wait, so nothing runs against a half-built schema at startup.
let dbStarting = true;
const dbFirstConnect = db.connectDb().catch(() => false).finally(() => { dbStarting = false; });
app.use('/api/', (req, res, next) => {
  if (!dbStarting) return next();
  let done = false;
  const go = () => { if (!done) { done = true; next(); } };
  const timer = setTimeout(go, 30000);
  dbFirstConnect.then(() => { clearTimeout(timer); go(); });
});

app.use(requireDatabaseInProduction);
app.use('/api/', limits.api);
app.use(authMiddleware);
app.use(require('./middlewares/audit.middleware').auditMiddleware);
app.use(require('./services/monitor.service').serverErrors);
// Big public lists are built once and served from memory until anything changes (see the file).
app.use(require('./middlewares/response-cache').middleware);
// Site search keeps its lists for a few seconds; any change makes it read them again.
app.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) res.on('finish', () => require('./routes/api-search.routes').forget());
  next();
});

// In-memory alumni used only when PostgreSQL is unavailable. No placeholder profiles.
let mockAlumni = [];

const mockJobs = [
  {
    id: "job-1",
    title: "Junior Backend Developer (Node.js / PostgreSQL)",
    company: "Peak Tech",
    location: "Remote / Istanbul",
    type: "Full-Time",
    postedBy: "Burak Demir",
    deadline: "2026-10-15"
  },
  {
    id: "job-2",
    title: "Data Science Intern",
    company: "FinAnalytica",
    location: "Hybrid (Ankara)",
    type: "Internship",
    postedBy: "Selin Öztürk",
    deadline: "2026-11-01"
  }
];

const utilityPageStyles = `
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-width: 320px;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    color: #111412;
    background: #fff;
    font: 14px/1.6 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: min(100%, 480px);
    padding: clamp(24px, 5vw, 40px);
    border: 1px solid #e6e8e7;
    border-top: 2px solid #00d4a4;
    border-radius: 8px;
    background: #fff;
    box-shadow: none;
    text-align: left;
  }
  h1 {
    margin: 0 0 10px;
    color: #111412;
    font-size: clamp(26px, 5vw, 32px);
    font-weight: 600;
    letter-spacing: -0.045em;
    line-height: 1.15;
  }
  p {
    margin: 0 0 24px;
    color: #68706c;
    font-size: 14px;
  }
  form { display: grid; gap: 12px; }
  input {
    width: 100%;
    min-height: 44px;
    padding: 0 13px;
    border: 1px solid #dfe3e1;
    border-radius: 6px;
    color: #111412;
    background: #fff;
    font: inherit;
  }
  input:focus {
    border-color: #00a981;
    outline: 0;
    box-shadow: 0 0 0 3px rgba(0, 185, 141, 0.12);
  }
  button {
    min-height: 42px;
    padding: 0 18px;
    border: 1px solid #111412;
    border-radius: 999px;
    color: #fff;
    background: #111412;
    font: inherit;
    font-weight: 550;
    cursor: pointer;
    transition: background-color 160ms ease, border-color 160ms ease;
  }
  button:hover { border-color: #333936; background: #333936; }
  button:focus-visible { outline: 2px solid #00a981; outline-offset: 3px; }
  @media (max-width: 480px) { body { padding: 16px; } }
`;

// Sum calculation handler
const handleSum = (req, res) => {
  const n1 = req.params.number1 ?? req.query.number1 ?? req.query.num1 ?? req.query.n1 ?? req.query.a;
  const n2 = req.params.number2 ?? req.query.number2 ?? req.query.num2 ?? req.query.n2 ?? req.query.b;

  if (n1 !== undefined && n2 !== undefined) {
    const num1 = parseFloat(n1);
    const num2 = parseFloat(n2);

    if (isNaN(num1) || isNaN(num2)) {
      return res.status(400).send('Invalid numbers');
    }

    const sum = num1 + num2;
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json({ number1: num1, number2: num2, sum });
    }
    return res.send(`${sum}`);
  }

  // Interactive form if no parameters provided
  res.send(`<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sum Calculator</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
      color: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 1rem;
    }
    .card {
      background: rgba(30, 41, 59, 0.7);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 16px;
      padding: 2.5rem;
      width: 100%;
      max-width: 420px;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
      text-align: center;
    }
    h1 {
      font-size: 1.75rem;
      font-weight: 700;
      margin-bottom: 0.75rem;
      color: #38bdf8;
    }
    p {
      color: #94a3b8;
      margin-bottom: 1.5rem;
      font-size: 0.95rem;
    }
    form {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    input {
      padding: 0.85rem 1rem;
      border-radius: 10px;
      border: 1px solid #334155;
      background: #0f172a;
      color: #f8fafc;
      font-size: 1rem;
      outline: none;
      transition: border-color 0.2s, box-shadow 0.2s;
    }
    input:focus {
      border-color: #38bdf8;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.2);
    }
    button {
      padding: 0.85rem;
      border-radius: 10px;
      border: none;
      background: #0284c7;
      color: white;
      font-size: 1rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.2s, transform 0.1s;
    }
    button:hover {
      background: #0369a1;
    }
    button:active {
      transform: scale(0.98);
    }
  </style>
  <style>${utilityPageStyles}</style>
</head>
<body>
  <div class="card">
    <h1>Toplama (Sum)</h1>
    <p>Toplamak için iki sayı girin:</p>
    <form action="/sum" method="GET">
      <input type="number" step="any" name="number1" placeholder="Birinci sayı (number1)" required autofocus />
      <input type="number" step="any" name="number2" placeholder="İkinci sayı (number2)" required />
      <button type="submit">Topla</button>
    </form>
  </div>
</body>
</html>`);
};

const { HomepageView } = require('./views');

// GET /homepage: AlumniSphere homepage using the shared Mintlify-inspired design system.
const handleHomepage = async (req, res) => {
  let stats = {
    totalAlumni: mockAlumni.length,
    mentorsAvailable: mockAlumni.filter((a) => a.isMentor).length,
    activeJobs: mockJobs.length,
    totalAnnouncements: 0
  };
  let recentAlumni = mockAlumni;
  let recentJobs = mockJobs;
  let recentAnnouncements = [];

  try {
    const { AlumniModel, AnnouncementModel, JobPostingModel } = require('./models');
    const [alumniList, announcementsList, jobsList] = await Promise.all([
      AlumniModel.findAll().catch(() => mockAlumni),
      AnnouncementModel.findAll().catch(() => []),
      JobPostingModel.findAll().catch(() => mockJobs)
    ]);

    if (Array.isArray(alumniList) && alumniList.length > 0) {
      recentAlumni = alumniList;
      stats.totalAlumni = alumniList.length;
      stats.mentorsAvailable = alumniList.filter((a) => a.isMentor).length;
    }
    if (Array.isArray(announcementsList)) {
      recentAnnouncements = announcementsList;
      stats.totalAnnouncements = announcementsList.length;
    }
    if (Array.isArray(jobsList) && jobsList.length > 0) {
      recentJobs = jobsList;
      stats.activeJobs = jobsList.length;
    }
  } catch (err) {
    // Fallback to in-memory seed arrays
  }

  const featuredMentor = recentAlumni.find((a) => a.isMentor) || recentAlumni[0] || null;

  res.send(HomepageView.renderHomepage({
    stats,
    featuredMentor,
    recentAlumni,
    recentJobs,
    recentAnnouncements
  }));
};

// Homepage route
app.get('/homepage', handleHomepage);

// Sum routes
app.get('/sum/:number1/:number2', handleSum);
app.get('/sum', handleSum);

// Root endpoint: Kullanıcıya isim sorar veya sum işlemi yapar
app.get('/', (req, res) => {
  const n1 = req.query.number1 ?? req.query.num1 ?? req.query.n1 ?? req.query.a;
  const n2 = req.query.number2 ?? req.query.num2 ?? req.query.n2 ?? req.query.b;
  if (n1 !== undefined && n2 !== undefined) {
    return handleSum(req, res);
  }

  const name = req.query.name;
  if (name) {
    return res.send(`hello ${name}`);
  }

  res.send(`<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Alumni</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
      color: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 1rem;
    }
    .card {
      background: rgba(30, 41, 59, 0.7);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 16px;
      padding: 2.5rem;
      width: 100%;
      max-width: 420px;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
      text-align: center;
    }
    h1 {
      font-size: 1.75rem;
      font-weight: 700;
      margin-bottom: 0.75rem;
      color: #38bdf8;
    }
    p {
      color: #94a3b8;
      margin-bottom: 1.5rem;
      font-size: 0.95rem;
    }
    form {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    input {
      padding: 0.85rem 1rem;
      border-radius: 10px;
      border: 1px solid #334155;
      background: #0f172a;
      color: #f8fafc;
      font-size: 1rem;
      outline: none;
      transition: border-color 0.2s, box-shadow 0.2s;
    }
    input:focus {
      border-color: #38bdf8;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.2);
    }
    button {
      padding: 0.85rem;
      border-radius: 10px;
      border: none;
      background: #0284c7;
      color: white;
      font-size: 1rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.2s, transform 0.1s;
    }
    button:hover {
      background: #0369a1;
    }
    button:active {
      transform: scale(0.98);
    }
  </style>
  <style>${utilityPageStyles}</style>
</head>
<body>
  <div class="card">
    <h1>Hoş Geldiniz</h1>
    <p>Lütfen isminizi girin:</p>
    <form action="/" method="GET">
      <input type="text" name="name" placeholder="İsminiz..." required autofocus autocomplete="off" />
      <button type="submit">Gönder</button>
    </form>
  </div>
</body>
</html>`);
});

// Health Check Endpoint
const handleHealth = (req, res) => {
  // In production the API is only healthy when it can reach PostgreSQL.
  const healthy = process.env.NODE_ENV !== 'production' || db.isDbConnected;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    message: healthy ? 'healthy' : 'database unavailable',
    online: true,
    timestamp: new Date().toISOString(),
    postgresConnected: db.isDbConnected,
    environment: process.env.NODE_ENV || 'development',
    serverVersion: '1.0.0',
    commit: process.env.GIT_COMMIT || null
  });
};

app.get('/api/health', handleHealth);
app.get('/health', handleHealth);

// ==========================================================================
// Route Modules (User & Announcement Web & REST API Routes)
// ==========================================================================
const {
  userRoutes,
  apiUserRoutes,
  announcementRoutes,
  apiAnnouncementRoutes,
  alumniRoutes,
  apiAlumniRoutes,
  apiJobRoutes,
  apiApplicationRoutes,
  apiMailRoutes,
  apiIntegrationsRoutes,
  nestedRoutes
} = require('./routes');
const { JobPostingModel, ApplicationModel } = require('./models');

// Non-admins browsing the management pages go to the public site; anything that
// still renders for them (e.g. non-browser clients) has the write controls hidden.
app.use(require('./middlewares/ssr-readonly').publicRedirect);
app.use(require('./middlewares/ssr-readonly').ssrReadonly);

// Mount Web UI User routes (/users, /users/:id, etc.)
app.use(userRoutes);

// Mount REST API User routes (/api/users, /api/user/:id, /api/users/count, etc.)
app.use(apiUserRoutes);

// Mount Web UI Announcement routes (/announcements, /announcements/:id, etc.)
app.use(announcementRoutes);

// Mount REST API Announcement routes (/api/announcements, /api/announcement/:id, etc.)
app.use(apiAnnouncementRoutes);

// Mount Web UI Alumni routes (/alumni, /alumni/:id, etc.)
app.use(alumniRoutes);

// Mount REST API Alumni routes (/api/alumni, /api/alumni/:id, etc.)
app.use(apiAlumniRoutes);

// Mount REST API Direct Job routes (/api/jobs, /api/jobs/:id, /api/jobs/count, etc.)
app.use(apiJobRoutes);

// Mount REST API Direct Application routes (/api/applications, /api/applications/:id, /api/applications/count, etc.)
app.use(apiApplicationRoutes);

// Mount Admin Mailtrap Test Page & API routes (/admin/mail, /api/admin/mail/*)
app.use(apiMailRoutes);

// Mount Unified External Integrations routes (/integrations, /api/integrations/*, /api/auth/linkedin*)
app.use(apiIntegrationsRoutes);

// Mount REST API Nested Relational routes (/api/users/:userId/..., /api/alumni/:alumniId/..., /api/jobs/:jobId/..., /api/applications/:applicationId/...)
app.use(nestedRoutes);

// Member → alumni messages
app.use(require('./routes/api-contact.routes'));
app.use(require('./routes/api-avatar.routes'));
app.use(require('./routes/api-verify.routes'));
app.use(require('./routes/api-notification.routes'));
app.use(require('./routes/api-live.routes'));
app.use(require('./routes/api-verification.routes'));
app.use(require('./routes/api-group.routes'));
app.use(require('./routes/api-referral.routes'));
app.use(require('./routes/api-invitation.routes'));
app.use(require('./routes/api-digest.routes'));
app.use(require('./routes/api-reports.routes'));
app.use(require('./routes/api-privacy.routes'));
app.use(require('./routes/api-branding.routes'));
app.use(require('./routes/api-held.routes'));
app.use(require('./routes/api-mail-health.routes'));
app.use(require('./routes/api-search.routes'));
app.use(require('./routes/api-passkey.routes'));
app.use(require('./routes/api-status.routes'));
app.use(require('./routes/api-applicant-tools.routes'));
app.use(require('./routes/api-card.routes'));
app.use(require('./routes/api-security.routes'));
app.use(require('./routes/api-account.routes'));
app.use(require('./routes/api-event.routes'));
app.use(require('./routes/api-story.routes'));
app.use(require('./routes/api-class.routes'));
app.use(require('./routes/api-volunteer.routes'));
app.use(require('./routes/api-survey.routes'));
app.use(require('./routes/api-company.routes'));
app.use(require('./routes/api-campaign.routes'));
app.use(require('./routes/api-newsletter.routes'));
app.use(require('./routes/api-mentorship.routes'));
app.use(require('./routes/api-saved-job.routes'));
app.use(require('./routes/api-profile.routes'));
app.use(require('./routes/api-moderation.routes'));
app.use(require('./routes/api-audit.routes'));
app.use(require('./routes/api-system.routes'));

// ==========================================================================
// Swagger / OpenAPI 3.0 Documentation Module
// ==========================================================================
const swaggerDocument = {
  openapi: "3.0.3",
  info: {
    title: "Alumni Tracking System REST API",
    version: "1.0.0",
    description: "Alumni Sphere - Alumni Tracking and Networking System RESTful API Documentation (Swagger / OpenAPI 3.0)",
    contact: {
      name: "Eren Kılıç",
      url: "https://github.com/erenkilic3/Alumni"
    }
  },
  servers: [
    {
      url: "http://localhost:5001",
      description: "Development Backend Server (:5001)"
    },
    {
      url: "http://localhost:3000",
      description: "Frontend / Homepage Server (:3000)"
    }
  ],
  tags: [
    { name: "Swagger", description: "API documentation and OpenAPI schema endpoints" },
    { name: "Health", description: "System and database health check" },
    { name: "ApiUser", description: "REST API JSON endpoints for in-memory user CRUD operations (ApiUserController)" },
    { name: "User", description: "Web UI and SSR endpoints for user dashboard management (UserController)" },
    { name: "ApiAnnouncement", description: "REST API JSON endpoints for announcement resources (ApiAnnouncementController)" },
    { name: "Announcement", description: "Web UI and management interface endpoints for announcements (AnnouncementController)" },
    { name: "Alumni", description: "Alumni directory and search endpoints" },
    { name: "Jobs", description: "Career opportunities and job postings" },
    { name: "Applications", description: "Job application submissions and applicant tracking" },
    { name: "NestedRoutes", description: "Hierarchical parent-child relational endpoints across Users, Alumni, Announcements, Jobs, and Applications" },
    { name: "Stats", description: "Platform overview and alumni statistics" },
    { name: "Calculator", description: "Utility arithmetic and legacy helper endpoints" }
  ],
  paths: {
    "/api/swagger": {
      get: {
        tags: ["Swagger"],
        summary: "Swagger UI and OpenAPI Specification",
        description: "Serves interactive Swagger UI HTML in the browser, or returns raw OpenAPI 3.0 JSON specification when requested with ?format=json or Accept: application/json.",
        parameters: [
          {
            name: "format",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["json"] },
            description: "Pass 'json' to directly retrieve the JSON schema"
          }
        ],
        responses: {
          "200": {
            description: "Swagger UI HTML or OpenAPI 3.0 JSON schema"
          }
        }
      }
    },
    "/api/health": {
      get: {
        tags: ["Health"],
        summary: "Check system health status",
        description: "Returns API server status and database connectivity in JSON format.",
        responses: {
          "200": {
            description: "Health status response",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: "ok" },
                    message: { type: "string", example: "healthy" },
                    online: { type: "boolean", example: true },
                    timestamp: { type: "string", example: "2026-09-30T10:00:00.000Z" },
                    postgresConnected: { type: "boolean", example: false },
                    environment: { type: "string", example: "development" },
                    serverVersion: { type: "string", example: "1.0.0" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/users": {
      get: {
        tags: ["ApiUser"],
        summary: "List all users (JSON with browser fallback)",
        description: "Retrieves all users stored in memory. Supports optional query parameters for role, department, and search keywords.",
        parameters: [
          {
            name: "role",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["ADMIN", "ALUMNI", "STUDENT"] },
            description: "Filter users by role"
          },
          {
            name: "department",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Filter users by academic department"
          },
          {
            name: "search",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Search keyword matching name or email"
          },
          {
            name: "format",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["json"] },
            description: "Force JSON output format"
          }
        ],
        responses: {
          "200": {
            description: "List of users",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    count: { type: "integer", example: 5 },
                    users: {
                      type: "array",
                      items: { $ref: "#/components/schemas/User" }
                    }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["ApiUser"],
        summary: "Create a new user (JSON API)",
        description: "Adds a new user to the in-memory data store without requiring a database connection.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateUserRequest" }
            },
            "application/x-www-form-urlencoded": {
              schema: { $ref: "#/components/schemas/CreateUserRequest" }
            }
          }
        },
        responses: {
          "201": {
            description: "User created successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "User successfully created (in-memory, no database)." },
                    user: { $ref: "#/components/schemas/User" },
                    totalUsers: { type: "integer", example: 6 }
                  }
                }
              }
            }
          },
          "400": {
            description: "Name or email field missing, or email already registered"
          }
        }
      }
    },
    "/api/users/count": {
      get: {
        tags: ["ApiUser"],
        summary: "Get total user count",
        description: "Returns the total number of registered users currently stored in memory.",
        responses: {
          "200": {
            description: "Total user count",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    count: { type: "integer", example: 5 }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/user/{id}": {
      get: {
        tags: ["ApiUser"],
        summary: "Get user by ID",
        description: "Retrieves a single user by their unique identifier.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": {
            description: "User found",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    user: { $ref: "#/components/schemas/User" }
                  }
                }
              }
            }
          },
          "404": { description: "User not found" }
        }
      },
      put: {
        tags: ["ApiUser"],
        summary: "Update user completely (PUT)",
        description: "Updates all attributes of a user (name and email are required).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateUserRequest" }
            }
          }
        },
        responses: {
          "200": {
            description: "User updated successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "User #1 updated successfully." },
                    user: { $ref: "#/components/schemas/User" }
                  }
                }
              }
            }
          },
          "400": { description: "Missing required fields" },
          "404": { description: "User not found" }
        }
      },
      patch: {
        tags: ["ApiUser"],
        summary: "Partially update user (PATCH)",
        description: "Updates only the supplied fields of an existing user.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PatchUserRequest" }
            }
          }
        },
        responses: {
          "200": {
            description: "User partially updated",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "User #1 updated successfully." },
                    user: { $ref: "#/components/schemas/User" }
                  }
                }
              }
            }
          },
          "404": { description: "User not found" }
        }
      },
      delete: {
        tags: ["ApiUser"],
        summary: "Delete user by ID (DELETE)",
        description: "Removes a user from the in-memory data store.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID to delete" }
        ],
        responses: {
          "200": {
            description: "User deleted successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "User #1 deleted successfully." },
                    deletedUser: { $ref: "#/components/schemas/User" },
                    remainingUsers: { type: "integer", example: 4 }
                  }
                }
              }
            }
          },
          "404": { description: "User not found" }
        }
      }
    },
    "/api/users/{id}": {
      get: {
        tags: ["ApiUser"],
        summary: "Get user by ID (Plural route alias)",
        description: "Alias for GET /api/user/{id}.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": {
            description: "User found",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    user: { $ref: "#/components/schemas/User" }
                  }
                }
              }
            }
          },
          "404": { description: "User not found" }
        }
      },
      put: {
        tags: ["ApiUser"],
        summary: "Update user completely (Plural route alias)",
        description: "Alias for PUT /api/user/{id}.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateUserRequest" }
            }
          }
        },
        responses: {
          "200": { description: "User updated successfully" },
          "400": { description: "Missing required fields" },
          "404": { description: "User not found" }
        }
      },
      patch: {
        tags: ["ApiUser"],
        summary: "Partially update user (Plural route alias)",
        description: "Alias for PATCH /api/user/{id}.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PatchUserRequest" }
            }
          }
        },
        responses: {
          "200": { description: "User partially updated" },
          "404": { description: "User not found" }
        }
      },
      delete: {
        tags: ["ApiUser"],
        summary: "Delete user by ID (Plural route alias)",
        description: "Alias for DELETE /api/user/{id}.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID to delete" }
        ],
        responses: {
          "200": {
            description: "User deleted successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "User #1 deleted successfully." },
                    deletedUser: { $ref: "#/components/schemas/User" },
                    remainingUsers: { type: "integer", example: 4 }
                  }
                }
              }
            }
          },
          "404": { description: "User not found" }
        }
      }
    },
    "/users": {
      get: {
        tags: ["User"],
        summary: "Render User Management Dashboard (Web UI)",
        description: "Server-side rendered HTML dashboard for viewing, searching, and managing users with interactive forms (handled by UserController.index & UserView.renderUsersList).",
        responses: {
          "200": {
            description: "HTML user dashboard page",
            content: {
              "text/html": {
                schema: { type: "string" }
              }
            }
          }
        }
      },
      post: {
        tags: ["User"],
        summary: "Process Web Form User Registration (Web UI)",
        description: "Processes standard URL-encoded form data or JSON submitted from the web dashboard and redirects to /users with status message (handled by UserController.create).",
        requestBody: {
          required: true,
          content: {
            "application/x-www-form-urlencoded": {
              schema: { $ref: "#/components/schemas/CreateUserRequest" }
            },
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateUserRequest" }
            }
          }
        },
        responses: {
          "200": { description: "HTML page re-rendered with new user" },
          "302": { description: "Redirect to /users upon successful creation" },
          "400": { description: "Validation error (missing name or email)" }
        }
      }
    },
    "/users/new": {
      get: {
        tags: ["User"],
        summary: "Render Create User Form (Web UI)",
        description: "Renders the dedicated server-side HTML form for registering a new user (handled by UserController.new & UserView.renderCreateForm).",
        responses: {
          "200": {
            description: "HTML create user form page",
            content: { "text/html": { schema: { type: "string" } } }
          }
        }
      }
    },
    "/users/{id}": {
      get: {
        tags: ["User"],
        summary: "Display User Detail View (Web UI)",
        description: "Renders single user profile details page (handled by UserController.show & UserView.renderUserDetails).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": {
            description: "HTML profile view or JSON user details",
            content: {
              "text/html": { schema: { type: "string" } }
            }
          },
          "404": { description: "User not found" }
        }
      },
      put: {
        tags: ["User"],
        summary: "Update User (Web UI / Form Action)",
        description: "Processes user update request (handled by UserController.update).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/UpdateUserRequest" } },
            "application/x-www-form-urlencoded": { schema: { $ref: "#/components/schemas/UpdateUserRequest" } }
          }
        },
        responses: {
          "200": { description: "User updated successfully" },
          "404": { description: "User not found" }
        }
      },
      post: {
        tags: ["User"],
        summary: "Update User via HTML Form (Web UI)",
        description: "Processes user update form submission (handled by UserController.update).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/x-www-form-urlencoded": { schema: { $ref: "#/components/schemas/UpdateUserRequest" } },
            "application/json": { schema: { $ref: "#/components/schemas/UpdateUserRequest" } }
          }
        },
        responses: {
          "200": { description: "User updated successfully" },
          "404": { description: "User not found" }
        }
      },
      patch: {
        tags: ["User"],
        summary: "Partially Update User (Web UI)",
        description: "Processes partial user update (handled by UserController.update).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/PatchUserRequest" } }
          }
        },
        responses: {
          "200": { description: "User updated successfully" },
          "404": { description: "User not found" }
        }
      },
      delete: {
        tags: ["User"],
        summary: "Delete User (Web UI Action)",
        description: "Removes user and returns updated HTML view or JSON confirmation (handled by UserController.delete).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": { description: "User deleted successfully" },
          "404": { description: "User not found" }
        }
      }
    },
    "/users/{id}/edit": {
      get: {
        tags: ["User"],
        summary: "Render Edit User Form (Web UI)",
        description: "Renders the dedicated server-side HTML form prefilled with user data for editing (handled by UserController.edit & UserView.renderEditForm).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "User ID to edit" }
        ],
        responses: {
          "200": {
            description: "HTML edit user form page",
            content: { "text/html": { schema: { type: "string" } } }
          },
          "404": { description: "User not found" }
        }
      }
    },
    "/api/announcements": {
      get: {
        tags: ["ApiAnnouncement"],
        summary: "List all announcements (JSON with browser fallback)",
        description: "Retrieves all announcements stored in memory. Supports optional query filters for category, priority, status, and search keywords.",
        parameters: [
          { name: "category", in: "query", required: false, schema: { type: "string", enum: ["ALL", "EVENT", "CAREER", "ACADEMIC", "GENERAL"] }, description: "Filter by category" },
          { name: "priority", in: "query", required: false, schema: { type: "string", enum: ["ALL", "NORMAL", "HIGH", "URGENT"] }, description: "Filter by priority" },
          { name: "status", in: "query", required: false, schema: { type: "string", enum: ["ALL", "ACTIVE", "ARCHIVED", "DRAFT"] }, description: "Filter by status" },
          { name: "search", in: "query", required: false, schema: { type: "string" }, description: "Search keyword matching title, content, or author" },
          { name: "format", in: "query", required: false, schema: { type: "string", enum: ["json"] }, description: "Force JSON output format" }
        ],
        responses: {
          "200": {
            description: "List of announcements",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    count: { type: "integer", example: 4 },
                    announcements: { type: "array", items: { $ref: "#/components/schemas/Announcement" } }
                  }
                }
              }
            }
          }
        }
      },
      post: {
        tags: ["ApiAnnouncement"],
        summary: "Publish a new announcement (JSON API)",
        description: "Adds a new announcement to the in-memory data store without requiring a database.",
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/CreateAnnouncementRequest" } }
          }
        },
        responses: {
          "201": {
            description: "Announcement published successfully",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string", example: "Announcement published successfully." },
                    announcement: { $ref: "#/components/schemas/Announcement" },
                    totalAnnouncements: { type: "integer", example: 5 }
                  }
                }
              }
            }
          },
          "400": { description: "Missing required fields (title, content)" }
        }
      }
    },
    "/api/announcements/count": {
      get: {
        tags: ["ApiAnnouncement"],
        summary: "Get total announcements count",
        description: "Returns the total number of announcements matching optional filters.",
        responses: {
          "200": {
            description: "Announcement count",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    count: { type: "integer", example: 4 }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/announcement/{id}": {
      get: {
        tags: ["ApiAnnouncement"],
        summary: "Get announcement by ID",
        description: "Retrieves a single announcement by its unique identifier.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        responses: {
          "200": {
            description: "Announcement found",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    announcement: { $ref: "#/components/schemas/Announcement" }
                  }
                }
              }
            }
          },
          "404": { description: "Announcement not found" }
        }
      },
      put: {
        tags: ["ApiAnnouncement"],
        summary: "Update announcement completely (PUT)",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/UpdateAnnouncementRequest" } } }
        },
        responses: {
          "200": { description: "Announcement updated successfully" },
          "400": { description: "Missing required fields" },
          "404": { description: "Announcement not found" }
        }
      },
      patch: {
        tags: ["ApiAnnouncement"],
        summary: "Partially update announcement (PATCH)",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/PatchAnnouncementRequest" } } }
        },
        responses: {
          "200": { description: "Announcement partially updated" },
          "404": { description: "Announcement not found" }
        }
      },
      delete: {
        tags: ["ApiAnnouncement"],
        summary: "Delete announcement by ID (DELETE)",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        responses: {
          "200": { description: "Announcement deleted successfully" },
          "404": { description: "Announcement not found" }
        }
      }
    },
    "/announcements": {
      get: {
        tags: ["Announcement"],
        summary: "Render Announcement Management Interface (Web UI)",
        description: "Renders the server-side HTML announcement management dashboard with summary metrics, live search filters, and publication form (handled by AnnouncementController.index & AnnouncementView.renderAnnouncementsList).",
        responses: {
          "200": {
            description: "HTML announcement management dashboard page",
            content: { "text/html": { schema: { type: "string" } } }
          }
        }
      },
      post: {
        tags: ["Announcement"],
        summary: "Publish Announcement via Web Form (Web UI)",
        description: "Processes standard URL-encoded form data submitted from the management interface (handled by AnnouncementController.create).",
        requestBody: {
          required: true,
          content: {
            "application/x-www-form-urlencoded": { schema: { $ref: "#/components/schemas/CreateAnnouncementRequest" } },
            "application/json": { schema: { $ref: "#/components/schemas/CreateAnnouncementRequest" } }
          }
        },
        responses: {
          "200": { description: "HTML page re-rendered with new announcement" },
          "302": { description: "Redirect upon successful creation" },
          "400": { description: "Validation error" }
        }
      }
    },
    "/announcements/new": {
      get: {
        tags: ["Announcement"],
        summary: "Render Create Announcement Form (Web UI)",
        description: "Renders the dedicated server-side HTML form for publishing an announcement (handled by AnnouncementController.new & AnnouncementView.renderCreateForm).",
        responses: {
          "200": {
            description: "HTML create announcement form page",
            content: { "text/html": { schema: { type: "string" } } }
          }
        }
      }
    },
    "/announcements/{id}": {
      get: {
        tags: ["Announcement"],
        summary: "Display Announcement Detail View (Web UI)",
        description: "Renders single announcement reading view with metadata and action buttons (handled by AnnouncementController.show & AnnouncementView.renderAnnouncementDetails).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        responses: {
          "200": {
            description: "HTML announcement detail page",
            content: { "text/html": { schema: { type: "string" } } }
          },
          "404": { description: "Announcement not found" }
        }
      },
      put: {
        tags: ["Announcement"],
        summary: "Update Announcement (Web UI / Form Action)",
        description: "Processes announcement update (handled by AnnouncementController.update).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/UpdateAnnouncementRequest" } },
            "application/x-www-form-urlencoded": { schema: { $ref: "#/components/schemas/UpdateAnnouncementRequest" } }
          }
        },
        responses: {
          "200": { description: "Announcement updated successfully" },
          "404": { description: "Announcement not found" }
        }
      },
      post: {
        tags: ["Announcement"],
        summary: "Update Announcement via HTML Form (Web UI)",
        description: "Processes announcement update form submission (handled by AnnouncementController.update).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/x-www-form-urlencoded": { schema: { $ref: "#/components/schemas/UpdateAnnouncementRequest" } },
            "application/json": { schema: { $ref: "#/components/schemas/UpdateAnnouncementRequest" } }
          }
        },
        responses: {
          "200": { description: "Announcement updated successfully" },
          "404": { description: "Announcement not found" }
        }
      },
      delete: {
        tags: ["Announcement"],
        summary: "Delete Announcement (Web UI Action)",
        description: "Removes announcement and returns updated HTML view (handled by AnnouncementController.delete).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID" }
        ],
        responses: {
          "200": { description: "Announcement deleted successfully" },
          "404": { description: "Announcement not found" }
        }
      }
    },
    "/announcements/{id}/edit": {
      get: {
        tags: ["Announcement"],
        summary: "Render Edit Announcement Form (Web UI)",
        description: "Renders the dedicated server-side HTML form prefilled with announcement data for editing (handled by AnnouncementController.edit & AnnouncementView.renderEditForm).",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Announcement ID to edit" }
        ],
        responses: {
          "200": {
            description: "HTML edit announcement form page",
            content: { "text/html": { schema: { type: "string" } } }
          },
          "404": { description: "Announcement not found" }
        }
      }
    },
    "/api/alumni": {
      get: {
        tags: ["Alumni"],
        summary: "Filter and list alumni profiles",
        description: "Search and filter alumni profiles by keyword, academic department, graduation year, or mentorship status.",
        parameters: [
          { name: "search", in: "query", required: false, schema: { type: "string" }, description: "Name, company, role, or skill search query" },
          { name: "department", in: "query", required: false, schema: { type: "string" }, description: "Academic department filter" },
          { name: "year", in: "query", required: false, schema: { type: "string" }, description: "Graduation year" },
          { name: "mentorOnly", in: "query", required: false, schema: { type: "boolean" }, description: "Filter mentors only" }
        ],
        responses: {
          "200": { description: "List of filtered alumni" }
        }
      },
      post: {
        tags: ["Alumni"],
        summary: "Create a new alumni profile",
        description: "Adds a new alumni profile to the system.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "graduationYear", "department"],
                properties: {
                  name: { type: "string", example: "Selin Öztürk" },
                  graduationYear: { type: "integer", example: 2022 },
                  department: { type: "string", example: "Business Administration" },
                  company: { type: "string", example: "McKinsey & Company" },
                  role: { type: "string", example: "Associate Consultant" },
                  location: { type: "string", example: "Istanbul, Turkey" },
                  industry: { type: "string", example: "Management Consulting" },
                  skills: { type: "array", items: { type: "string" }, example: ["Strategy", "Financial Modeling"] },
                  bio: { type: "string", example: "Consulting alumni open for networking." },
                  isMentor: { type: "boolean", example: true }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "Alumni profile created successfully" }
        }
      }
    },
    "/api/alumni/count": {
      get: {
        tags: ["Alumni"],
        summary: "Get total alumni count",
        description: "Returns the total number of alumni profiles in PostgreSQL matching optional filters.",
        responses: {
          "200": { description: "Total alumni count" }
        }
      }
    },
    "/api/alumni/{id}": {
      get: {
        tags: ["Alumni"],
        summary: "Get alumni profile by ID",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Alumni profile found" },
          "404": { description: "Alumni not found" }
        }
      },
      put: {
        tags: ["Alumni"],
        summary: "Update alumni profile (Full update)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object" } } }
        },
        responses: {
          "200": { description: "Alumni profile updated" },
          "404": { description: "Alumni not found" }
        }
      },
      patch: {
        tags: ["Alumni"],
        summary: "Update alumni profile (Partial update)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object" } } }
        },
        responses: {
          "200": { description: "Alumni profile patched" },
          "404": { description: "Alumni not found" }
        }
      },
      delete: {
        tags: ["Alumni"],
        summary: "Delete alumni profile",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Alumni deleted successfully" },
          "404": { description: "Alumni not found" }
        }
      }
    },
    "/api/stats": {
      get: {
        tags: ["Stats"],
        summary: "Platform statistics",
        description: "Returns platform overview metrics including alumni count, employment rate, active mentors, and industry distribution.",
        responses: {
          "200": { description: "Alumni and employment statistics" }
        }
      }
    },
    "/api/jobs": {
      get: {
        tags: ["Jobs"],
        summary: "Career and internship opportunities",
        description: "Returns active job and internship openings for alumni and students with optional filtering.",
        parameters: [
          { name: "type", in: "query", required: false, schema: { type: "string" }, description: "Filter by employment type (Full-Time, Internship)" },
          { name: "company", in: "query", required: false, schema: { type: "string" }, description: "Filter by hiring company name" },
          { name: "status", in: "query", required: false, schema: { type: "string" }, description: "Filter by status (ACTIVE, CLOSED)" },
          { name: "search", in: "query", required: false, schema: { type: "string" }, description: "Keyword search in title, company, description" }
        ],
        responses: {
          "200": { description: "List of jobs and internships" }
        }
      },
      post: {
        tags: ["Jobs"],
        summary: "Create a new job posting",
        description: "Publishes a new job or internship opportunity.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["title", "company"],
                properties: {
                  title: { type: "string", example: "Junior Frontend Engineer" },
                  company: { type: "string", example: "Vercel" },
                  location: { type: "string", example: "Remote" },
                  type: { type: "string", example: "Full-Time" },
                  description: { type: "string", example: "Work on Next.js core ecosystem." },
                  requirements: { type: "array", items: { type: "string" }, example: ["React", "TypeScript", "Next.js"] },
                  salaryRange: { type: "string", example: "$60,000 - $80,000" },
                  contactEmail: { type: "string", example: "careers@example.com" }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "Job posting created successfully" }
        }
      }
    },
    "/api/jobs/count": {
      get: {
        tags: ["Jobs"],
        summary: "Count total job postings",
        description: "Returns total number of job postings registered in the system.",
        responses: {
          "200": { description: "Total count of jobs" }
        }
      }
    },
    "/api/jobs/{id}": {
      get: {
        tags: ["Jobs"],
        summary: "Get job posting by ID",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        responses: {
          "200": { description: "Job posting details" },
          "404": { description: "Job posting not found" }
        }
      },
      put: {
        tags: ["Jobs"],
        summary: "Full update of job posting",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        responses: {
          "200": { description: "Job posting updated" },
          "404": { description: "Job posting not found" }
        }
      },
      delete: {
        tags: ["Jobs"],
        summary: "Delete job posting",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        responses: {
          "200": { description: "Job posting deleted" },
          "404": { description: "Job posting not found" }
        }
      }
    },
    "/api/applications": {
      get: {
        tags: ["Applications"],
        summary: "List all job applications",
        description: "Returns submitted job applications with optional filtering by status, jobId, userId, and search.",
        parameters: [
          { name: "status", in: "query", required: false, schema: { type: "string", enum: ["PENDING", "REVIEWING", "SHORTLISTED", "ACCEPTED", "REJECTED"] } },
          { name: "jobId", in: "query", required: false, schema: { type: "string" } },
          { name: "userId", in: "query", required: false, schema: { type: "string" } },
          { name: "search", in: "query", required: false, schema: { type: "string" } }
        ],
        responses: {
          "200": { description: "List of job applications" }
        }
      },
      post: {
        tags: ["Applications"],
        summary: "Submit a job application",
        description: "Submits a new application for a job opportunity.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateApplicationRequest" }
            }
          }
        },
        responses: {
          "201": { description: "Application submitted successfully" },
          "400": { description: "Missing required fields" }
        }
      }
    },
    "/api/applications/count": {
      get: {
        tags: ["Applications"],
        summary: "Count total applications",
        description: "Returns total count of submitted applications.",
        responses: {
          "200": { description: "Total count of applications" }
        }
      }
    },
    "/api/applications/{id}": {
      get: {
        tags: ["Applications"],
        summary: "Get application by ID",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } }
        ],
        responses: {
          "200": { description: "Application details" },
          "404": { description: "Application not found" }
        }
      },
      put: {
        tags: ["Applications"],
        summary: "Full update of application",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateApplicationRequest" }
            }
          }
        },
        responses: {
          "200": { description: "Application updated" },
          "404": { description: "Application not found" }
        }
      },
      patch: {
        tags: ["Applications"],
        summary: "Partial update of application status",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PatchApplicationRequest" }
            }
          }
        },
        responses: {
          "200": { description: "Application patched" },
          "404": { description: "Application not found" }
        }
      },
      delete: {
        tags: ["Applications"],
        summary: "Delete / withdraw application",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } }
        ],
        responses: {
          "200": { description: "Application deleted" },
          "404": { description: "Application not found" }
        }
      }
    },
    "/api/users/{userId}/announcements": {
      get: {
        tags: ["NestedRoutes"],
        summary: "List announcements authored by user",
        description: "Nested endpoint returning all announcements published by a specific user account.",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": { description: "User details and list of announcements" },
          "404": { description: "User not found" }
        }
      },
      post: {
        tags: ["NestedRoutes"],
        summary: "Create announcement under user",
        description: "Publishes a new announcement associated with the specified user account.",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "201": { description: "Announcement created under user" },
          "404": { description: "User not found" }
        }
      }
    },
    "/api/users/{userId}/alumni": {
      get: {
        tags: ["NestedRoutes"],
        summary: "Get alumni profile for user",
        description: "Retrieves the single alumni profile linked to the specified user account.",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": { description: "Alumni profile linked to user" },
          "404": { description: "User not found or no alumni profile linked" }
        }
      },
      post: {
        tags: ["NestedRoutes"],
        summary: "Create and link alumni profile to user",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "201": { description: "Alumni profile created and linked" },
          "404": { description: "User not found" }
        }
      }
    },
    "/api/users/{userId}/jobs": {
      get: {
        tags: ["NestedRoutes"],
        summary: "List job postings created by user",
        description: "Retrieves all career opportunities and job postings published by the specified user.",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": { description: "List of user job postings" },
          "404": { description: "User not found" }
        }
      },
      post: {
        tags: ["NestedRoutes"],
        summary: "Create job posting under user",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "201": { description: "Job posting created under user" },
          "404": { description: "User not found" }
        }
      }
    },
    "/api/alumni/{alumniId}/user": {
      get: {
        tags: ["NestedRoutes"],
        summary: "Get system user account for alumni",
        description: "Retrieves the user credentials and account linked to this alumni profile.",
        parameters: [
          { name: "alumniId", in: "path", required: true, schema: { type: "string" }, description: "Alumni ID" }
        ],
        responses: {
          "200": { description: "User account linked to alumni" },
          "404": { description: "Alumni or linked user not found" }
        }
      }
    },
    "/api/alumni/{alumniId}/jobs": {
      get: {
        tags: ["NestedRoutes"],
        summary: "List jobs referred by alumnus",
        description: "Retrieves all job opportunities and referrals submitted by this specific alumnus.",
        parameters: [
          { name: "alumniId", in: "path", required: true, schema: { type: "string" }, description: "Alumni ID" }
        ],
        responses: {
          "200": { description: "List of jobs referred by alumni" },
          "404": { description: "Alumni profile not found" }
        }
      },
      post: {
        tags: ["NestedRoutes"],
        summary: "Submit job referral by alumnus",
        parameters: [
          { name: "alumniId", in: "path", required: true, schema: { type: "string" }, description: "Alumni ID" }
        ],
        responses: {
          "201": { description: "Job referral created under alumni" },
          "404": { description: "Alumni profile not found" }
        }
      }
    },
    "/api/jobs/{jobId}/user": {
      get: {
        tags: ["NestedRoutes"],
        summary: "Get user account who posted this job",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        responses: {
          "200": { description: "User account who posted the job" },
          "404": { description: "Job or user not found" }
        }
      }
    },
    "/api/jobs/{jobId}/alumni": {
      get: {
        tags: ["NestedRoutes"],
        summary: "Get alumni profile who referred this job",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        responses: {
          "200": { description: "Alumni profile who referred the job" },
          "404": { description: "Job or alumni not found" }
        }
      }
    },
    "/api/users/{userId}/applications": {
      get: {
        tags: ["NestedRoutes"],
        summary: "List applications submitted by user",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        responses: {
          "200": { description: "List of applications submitted by user" },
          "404": { description: "User not found" }
        }
      },
      post: {
        tags: ["NestedRoutes"],
        summary: "Submit application under user",
        parameters: [
          { name: "userId", in: "path", required: true, schema: { type: "string" }, description: "User ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["jobId"],
                properties: {
                  jobId: { type: "string", example: "job-1" },
                  resumeUrl: { type: "string", example: "https://storage.alumni.edu/resumes/cv.pdf" },
                  coverLetter: { type: "string", example: "Excited to apply." },
                  status: { type: "string", example: "PENDING" }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "Application submitted" },
          "404": { description: "User or job not found" }
        }
      }
    },
    "/api/jobs/{jobId}/applications": {
      get: {
        tags: ["NestedRoutes"],
        summary: "List applications received for job",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        responses: {
          "200": { description: "List of applications for job" },
          "404": { description: "Job not found" }
        }
      },
      post: {
        tags: ["NestedRoutes"],
        summary: "Submit application for job",
        parameters: [
          { name: "jobId", in: "path", required: true, schema: { type: "string" }, description: "Job ID" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["userId"],
                properties: {
                  userId: { type: "string", example: "3" },
                  applicantName: { type: "string", example: "Burak Demir" },
                  applicantEmail: { type: "string", example: "burak.demir@peak.com" },
                  resumeUrl: { type: "string", example: "https://storage.alumni.edu/resumes/cv.pdf" },
                  coverLetter: { type: "string", example: "Excited to apply." }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "Application submitted for job" },
          "404": { description: "Job or user not found" }
        }
      }
    },
    "/api/applications/{applicationId}/user": {
      get: {
        tags: ["NestedRoutes"],
        summary: "Get applicant user profile for an application",
        parameters: [
          { name: "applicationId", in: "path", required: true, schema: { type: "string" }, description: "Application ID" }
        ],
        responses: {
          "200": { description: "Applicant user profile" },
          "404": { description: "Application or user not found" }
        }
      }
    },
    "/api/applications/{applicationId}/job": {
      get: {
        tags: ["NestedRoutes"],
        summary: "Get target job posting details for an application",
        parameters: [
          { name: "applicationId", in: "path", required: true, schema: { type: "string" }, description: "Application ID" }
        ],
        responses: {
          "200": { description: "Target job posting" },
          "404": { description: "Application or job not found" }
        }
      }
    },
    "/sum": {
      get: {
        tags: ["Calculator"],
        summary: "Sum two numbers (query parameters)",
        description: "Calculates the sum of number1 and number2 query parameters, returning either JSON or an interactive HTML calculator.",
        parameters: [
          { name: "number1", in: "query", required: false, schema: { type: "number" }, example: 5 },
          { name: "number2", in: "query", required: false, schema: { type: "number" }, example: 10 }
        ],
        responses: {
          "200": { description: "Sum result or calculation form" }
        }
      }
    },
    "/homepage": {
      get: {
        tags: ["Calculator"],
        summary: "Standalone homepage and about page",
        description: "Renders the standalone HTML home and information page.",
        responses: {
          "200": { description: "Homepage HTML document" }
        }
      }
    }
  },
  components: {
    schemas: {
      User: {
        type: "object",
        properties: {
          id: { type: "string", example: "1" },
          name: { type: "string", example: "Eren Kılıç" },
          email: { type: "string", example: "eren@alumni.edu" },
          role: { type: "string", enum: ["ADMIN", "ALUMNI", "STUDENT"], example: "ADMIN" },
          department: { type: "string", example: "Software Engineering" },
          createdAt: { type: "string", example: "2026-09-30T09:00:00.000Z" },
          updatedAt: { type: "string", example: "2026-09-30T10:30:00.000Z" }
        }
      },
      CreateUserRequest: {
        type: "object",
        required: ["name", "email"],
        properties: {
          name: { type: "string", example: "Ahmet Yılmaz" },
          email: { type: "string", example: "ahmet@alumni.edu" },
          role: { type: "string", enum: ["ADMIN", "ALUMNI", "STUDENT"], example: "STUDENT" },
          department: { type: "string", example: "Computer Engineering" }
        }
      },
      UpdateUserRequest: {
        type: "object",
        required: ["name", "email"],
        properties: {
          name: { type: "string", example: "Ahmet Yılmaz Updated" },
          email: { type: "string", example: "ahmet.updated@alumni.edu" },
          role: { type: "string", enum: ["ADMIN", "ALUMNI", "STUDENT"], example: "ALUMNI" },
          department: { type: "string", example: "Software Engineering" }
        }
      },
      PatchUserRequest: {
        type: "object",
        properties: {
          name: { type: "string", example: "Ahmet Yılmaz" },
          email: { type: "string", example: "ahmet@alumni.edu" },
          role: { type: "string", enum: ["ADMIN", "ALUMNI", "STUDENT"] },
          department: { type: "string", example: "Data Science" }
        }
      },
      Announcement: {
        type: "object",
        properties: {
          id: { type: "string", example: "1" },
          title: { type: "string", example: "Annual Alumni Homecoming Weekend 2026" },
          content: { type: "string", example: "Join us this October for the annual Homecoming Reunion! Connect with fellow graduates..." },
          category: { type: "string", enum: ["EVENT", "CAREER", "ACADEMIC", "GENERAL"], example: "EVENT" },
          priority: { type: "string", enum: ["NORMAL", "HIGH", "URGENT"], example: "HIGH" },
          author: { type: "string", example: "Alumni Relations Office" },
          isPinned: { type: "boolean", example: true },
          status: { type: "string", enum: ["ACTIVE", "ARCHIVED", "DRAFT"], example: "ACTIVE" },
          createdAt: { type: "string", example: "2026-10-05T09:00:00.000Z" },
          updatedAt: { type: "string", example: "2026-10-05T09:00:00.000Z" }
        }
      },
      CreateAnnouncementRequest: {
        type: "object",
        required: ["title", "content"],
        properties: {
          title: { type: "string", example: "AI in Engineering Tech Talk" },
          content: { type: "string", example: "Join our distinguished alumni panel exploring AI innovations in production." },
          category: { type: "string", enum: ["EVENT", "CAREER", "ACADEMIC", "GENERAL"], example: "EVENT" },
          priority: { type: "string", enum: ["NORMAL", "HIGH", "URGENT"], example: "HIGH" },
          author: { type: "string", example: "Faculty & Alumni Committee" },
          isPinned: { type: "boolean", example: false },
          status: { type: "string", enum: ["ACTIVE", "ARCHIVED", "DRAFT"], example: "ACTIVE" }
        }
      },
      UpdateAnnouncementRequest: {
        type: "object",
        required: ["title", "content"],
        properties: {
          title: { type: "string", example: "Updated AI Tech Talk Title" },
          content: { type: "string", example: "Updated detailed agenda and speaker roster." },
          category: { type: "string", enum: ["EVENT", "CAREER", "ACADEMIC", "GENERAL"], example: "CAREER" },
          priority: { type: "string", enum: ["NORMAL", "HIGH", "URGENT"], example: "URGENT" },
          author: { type: "string", example: "Senior Alumni Council" },
          isPinned: { type: "boolean", example: true },
          status: { type: "string", enum: ["ACTIVE", "ARCHIVED", "DRAFT"], example: "ACTIVE" }
        }
      },
      PatchAnnouncementRequest: {
        type: "object",
        properties: {
          title: { type: "string", example: "Quick Revised Title" },
          content: { type: "string", example: "Quick revised content snippet." },
          category: { type: "string", enum: ["EVENT", "CAREER", "ACADEMIC", "GENERAL"] },
          priority: { type: "string", enum: ["NORMAL", "HIGH", "URGENT"] },
          author: { type: "string", example: "Alumni Relations" },
          isPinned: { type: "boolean", example: false },
          status: { type: "string", enum: ["ACTIVE", "ARCHIVED", "DRAFT"] }
        }
      },
      Application: {
        type: "object",
        properties: {
          id: { type: "string", example: "app-1" },
          jobId: { type: "string", example: "job-1" },
          userId: { type: "string", example: "3" },
          applicantName: { type: "string", example: "Burak Demir" },
          applicantEmail: { type: "string", example: "burak.demir@peak.com" },
          resumeUrl: { type: "string", example: "https://storage.alumni.edu/resumes/burak_demir_cv.pdf" },
          coverLetter: { type: "string", example: "I have 2 years of experience with Node.js and PostgreSQL." },
          status: { type: "string", enum: ["PENDING", "REVIEWING", "SHORTLISTED", "ACCEPTED", "REJECTED"], example: "REVIEWING" },
          createdAt: { type: "string", example: "2026-10-10T12:00:00.000Z" },
          updatedAt: { type: "string", example: "2026-10-10T12:00:00.000Z" }
        }
      },
      CreateApplicationRequest: {
        type: "object",
        required: ["jobId", "userId", "applicantName", "applicantEmail"],
        properties: {
          jobId: { type: "string", example: "job-1" },
          userId: { type: "string", example: "3" },
          applicantName: { type: "string", example: "Burak Demir" },
          applicantEmail: { type: "string", example: "burak.demir@peak.com" },
          resumeUrl: { type: "string", example: "https://storage.alumni.edu/resumes/burak_demir_cv.pdf" },
          coverLetter: { type: "string", example: "Excited to apply for the backend opening." },
          status: { type: "string", enum: ["PENDING", "REVIEWING", "SHORTLISTED", "ACCEPTED", "REJECTED"], example: "PENDING" }
        }
      },
      UpdateApplicationRequest: {
        type: "object",
        properties: {
          jobId: { type: "string", example: "job-1" },
          userId: { type: "string", example: "3" },
          applicantName: { type: "string", example: "Burak Demir Updated" },
          applicantEmail: { type: "string", example: "burak.demir@peak.com" },
          resumeUrl: { type: "string", example: "https://storage.alumni.edu/resumes/burak_demir_cv_v2.pdf" },
          coverLetter: { type: "string", example: "Updated cover letter." },
          status: { type: "string", enum: ["PENDING", "REVIEWING", "SHORTLISTED", "ACCEPTED", "REJECTED"], example: "SHORTLISTED" }
        }
      },
      PatchApplicationRequest: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["PENDING", "REVIEWING", "SHORTLISTED", "ACCEPTED", "REJECTED"], example: "ACCEPTED" },
          resumeUrl: { type: "string", example: "https://storage.alumni.edu/resumes/burak_demir_cv_final.pdf" },
          coverLetter: { type: "string", example: "Revised cover note." }
        }
      }
    }
  }
};

// The site's own fonts, for the few pages the API renders itself (API docs, legacy views).
// The client's public folder is next to the server in the repository and mounted at
// /client/public in the container.
{
  const fontsDir = [path.resolve(__dirname, '../../client/public/fonts'), '/client/public/fonts'].find((d) => require('fs').existsSync(d));
  if (fontsDir) app.use('/fonts', express.static(fontsDir, { index: false, maxAge: '7d' }));
}

// Swagger UI's files come from the swagger-ui-dist package, served here (no third-party CDN).
app.use('/api/swagger-assets', express.static(require('swagger-ui-dist').getAbsoluteFSPath(), { index: false, maxAge: '7d' }));

const renderSwaggerUI = (spec) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Swagger UI - Alumni API Documentation</title>
  <link rel="stylesheet" href="/api/swagger-assets/swagger-ui.css" />
  <link rel="icon" type="image/png" href="/api/swagger-assets/favicon-32x32.png" sizes="32x32" />
  <link rel="icon" type="image/png" href="/api/swagger-assets/favicon-16x16.png" sizes="16x16" />
  <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/fonts/inter.css">
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #111412;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .custom-header {
      background: #fff;
      border-bottom: 1px solid #e6e8e7;
      padding: 14px clamp(16px, 4vw, 48px);
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: #111412;
      flex-wrap: wrap;
      gap: 1rem;
      position: sticky;
      top: 0;
      z-index: 2;
    }
    .custom-brand {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      font-size: 14px;
      font-weight: 600;
      color: #111412;
      letter-spacing: -0.02em;
    }
    .custom-links {
      display: flex;
      gap: 4px;
      flex-wrap: wrap;
    }
    .custom-links a {
      color: #59615c;
      text-decoration: none;
      font-size: 12px;
      font-weight: 500;
      padding: 8px 10px;
      border-radius: 999px;
      border: 1px solid transparent;
      background: transparent;
      transition: color 160ms ease, background-color 160ms ease;
    }
    .custom-links a:hover {
      color: #007b62;
      background: #f1faf6;
    }
    #swagger-ui {
      max-width: 1200px;
      margin: 0 auto;
      padding: 1.5rem 1rem;
    }
    .swagger-ui {
      color: #111412;
    }
    .swagger-ui .topbar { display: none !important; }
    .swagger-ui .scheme-container { background: #fff; box-shadow: none; }
    .swagger-ui .btn.authorize { border-color: #00a981; color: #007b62; }
    .swagger-ui .btn.authorize svg { fill: #007b62; }
    @media (max-width: 640px) {
      .custom-header { align-items: flex-start; }
      .custom-links { overflow-x: auto; flex-wrap: nowrap; max-width: 100%; }
      .custom-links a { flex: 0 0 auto; white-space: nowrap; }
    }
  </style>
</head>
<body>
  <div class="custom-header">
    <div class="custom-brand">
      <span>AlumniSphere API</span>
    </div>
    <div class="custom-links">
      <a href="/api/swagger?format=json" target="_blank">{ } OpenAPI JSON</a>
      <a href="/users">Users</a>
      <a href="/announcements">Announcements</a>
      <a href="/api/health" target="_blank">Health</a>
      <a href="/">Home</a>
    </div>
  </div>

  <div id="swagger-ui"></div>

  <script src="/api/swagger-assets/swagger-ui-bundle.js"></script>
  <script src="/api/swagger-assets/swagger-ui-standalone-preset.js"></script>
  <script>
    window.onload = function() {
      const spec = ${JSON.stringify(spec)};
      window.ui = SwaggerUIBundle({
        spec: spec,
        dom_id: '#swagger-ui',
        deepLinking: true,
        presets: [
          SwaggerUIBundle.presets.apis,
          SwaggerUIStandalonePreset
        ],
        plugins: [
          SwaggerUIBundle.plugins.DownloadUrl
        ],
        layout: "BaseLayout",
        defaultModelsExpandDepth: 1,
        defaultModelExpandDepth: 1,
        docExpansion: "list"
      });
    };
  </script>
</body>
</html>`;

// Swagger Documentation Handler
const handleSwagger = (req, res) => {
  const isJson = req.query.format === 'json' ||
    req.path.endsWith('.json') ||
    (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html'));

  if (isJson) {
    return res.json(swaggerDocument);
  }

  res.send(renderSwaggerUI(swaggerDocument));
};

app.get('/api/swagger', handleSwagger);
app.get('/api/swagger.json', (req, res) => res.json(swaggerDocument));
app.get('/swagger', handleSwagger);
app.get('/swagger.json', (req, res) => res.json(swaggerDocument));
app.get('/api/docs', handleSwagger);

// Statistics Endpoint
app.get('/api/stats', async (req, res) => {
  let alumni = mockAlumni;
  try {
    const { AlumniModel } = require('./models');
    const list = await AlumniModel.findAll();
    if (Array.isArray(list)) alumni = list;
  } catch (err) {
    console.error('Error fetching stats:', err.message);
  }

  const total = alumni.length;
  const employed = alumni.filter((a) => a.company && String(a.company).trim()).length;
  const companies = new Set(
    alumni.map((a) => String(a.company || '').trim().toLowerCase()).filter(Boolean)
  );
  const industryCounts = {};
  alumni.forEach((a) => {
    if (a.industry) industryCounts[a.industry] = (industryCounts[a.industry] || 0) + 1;
  });

  res.json({
    totalAlumni: total,
    employmentRate: total ? `${Math.round((employed / total) * 100)}%` : '–',
    activeMentors: alumni.filter((a) => a.isMentor).length,
    partnerCompanies: companies.size,
    topIndustries: Object.entries(industryCounts)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 4)
      .map(([name, count]) => ({ name, count }))
  });
});

// Generic 404 Page Route (Explicit endpoint)
app.get(['/404', '/not-found'], handle404Page);

// 404 Guardian Middleware: Intercepts all unmatched routes and redirects invalid requests
app.use(guardian404Middleware);

// 5xx Guardian Middleware: Intercepts unhandled exceptions and returns structured 5xx with reason
// Client errors raised by body parsing (malformed JSON, oversized body) are 4xx, not server faults.
app.use((err, req, res, next) => {
  const status = err && (err.status || err.statusCode);
  if (!status || status >= 500 || res.headersSent) return next(err);
  const messages = {
    400: 'The request body could not be read. Please send valid JSON.',
    413: 'The request is too large.'
  };
  return res.status(status).json({ success: false, error: messages[status] || 'The request could not be processed.' });
});

app.use(require('./services/monitor.service').keepError);
app.use(guardian5xxMiddleware);

if (require.main === module) {
  require('./services/monitor.service').watchProcess();
  app.listen(PORT, () => {
    console.log(`🚀 Alumni API server listening on http://localhost:${PORT}`);
    require('./services/job-match.service').startReminderSchedule();
    require('./services/digest.service').startDigestSchedule();
    require('./services/mail-health.service').start();
    require('./services/event-mail.service').start();
  });
}

module.exports = app;

