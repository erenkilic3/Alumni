/**
 * Link previews and search engines.
 *
 * Pages are static HTML filled in by JavaScript, which link-preview bots
 * (WhatsApp, LinkedIn, Slack, X…) and many crawlers don't run. So before a page
 * is sent, its <title>, description and Open Graph / Twitter tags are filled in
 * here — for detail pages (jobs, events, announcements, people) from the API.
 *
 * Also serves /robots.txt and /sitemap.xml. Member profiles are kept out of the
 * sitemap and marked noindex: they can be shared, but aren't pushed to search
 * engines (personal data).
 */
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, 'public');
// Where this server reaches the API: inside Docker the "server" service, locally port 5001.
const API = (process.env.INTERNAL_API_URL || 'http://localhost:5001').replace(/\/$/, '');
const SITE = 'AlumniSphere';
const DEFAULT_DESCRIPTION = 'The alumni network for our graduates and students: find classmates, ask alumni for career advice, and see jobs, internships and events shared by graduates.';
const PRIVATE_PATHS = ['/admin', '/profile', '/messages', '/alumni-portal', '/student', '/mentorship', '/referrals', '/login', '/register', '/reset-password', '/verify-email', '/invite', '/unsubscribe', '/welcome', '/not-me', '/search', '/api/'];

const cache = new Map();
function template(file) {
  const full = path.join(PUBLIC_DIR, file);
  const hit = cache.get(full);
  if (hit && process.env.NODE_ENV === 'production') return hit;
  const html = fs.readFileSync(full, 'utf8');
  cache.set(full, html);
  return html;
}

const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (v, n) => {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
};

/** Public origin of this request. Named hosts are served over HTTPS; the bare IP over HTTP. */
function originOf(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const fwd = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const named = /[a-z]/i.test(host.replace(/:\d+$/, '')) && !/^localhost(:\d+)?$/i.test(host);
  const proto = fwd === 'https' || (named && !/^localhost/i.test(host)) ? 'https' : (req.protocol || 'http');
  return `${proto}://${host}`;
}

/**
 * The address search engines should list. With PUBLIC_URL set (production:
 * https://alumnisphere.com.tr) every host (the bare IP, sslip.io) points there, so the
 * copies are not indexed as separate sites. Without it, the request's own origin.
 */
function canonicalOrigin(req) {
  const fixed = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^/\s]+$/i.test(fixed) ? fixed : originOf(req);
}

async function apiGet(p) {
  try {
    const res = await fetch(API + p, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(1500) });
    if (res.status === 404) return { missing: true };
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    return null; // API slow or down: fall back to the generic tags
  }
}

/** Put title, description and preview tags into a page. */
function render(html, req, meta) {
  const origin = canonicalOrigin(req);
  const title = meta.title ? `${meta.title} — ${SITE}` : null;
  const description = clip(meta.description || DEFAULT_DESCRIPTION, 200);
  const url = origin + (meta.path || req.path);
  const image = meta.image ? (meta.image.startsWith('http') ? meta.image : origin + meta.image) : `${origin}/icons/og-image.png`;
  const bigImage = !meta.image;

  if (title) html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  const shownTitle = title || (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || SITE;
  html = html.replace(/\s*<meta name="description"[^>]*>/, '');
  const tags = [
    `<meta name="description" content="${esc(description)}">`,
    meta.noindex ? (/<meta name="robots"/.test(html) ? '' : '<meta name="robots" content="noindex">') : `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:site_name" content="${SITE}">`,
    `<meta property="og:type" content="${meta.type || 'website'}">`,
    `<meta property="og:title" content="${esc(meta.title || shownTitle.replace(/\s+—\s+AlumniSphere$/, '').replace(/&amp;/g, '&'))}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    bigImage ? '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' : '',
    `<meta property="og:image:alt" content="${esc(meta.imageAlt || SITE)}">`,
    `<meta name="twitter:card" content="${bigImage ? 'summary_large_image' : 'summary'}">`
  ].filter(Boolean).join('\n  ');
  return html.replace('</head>', `  ${tags}\n</head>`);
}

/** Static pages. */
const PAGE_META = {
  '/': { title: null, description: DEFAULT_DESCRIPTION },
  '/news': { title: 'Announcements', description: 'News, events and career opportunities for graduates and students.' },
  '/events': { title: 'Events', description: 'Reunions, career days and talks. See what is coming up and add it to your calendar.' },
  '/integrations': { title: 'Alumni map', description: 'Where our graduates live and work, on a map.' },
  '/groups': { title: 'Groups', description: 'Communities for your graduating class, department, city and interests.' },
  '/stories': { title: 'Alumni stories', description: 'New jobs, awards and companies founded: news from our graduates.' },
  '/classes': { title: 'Classes', description: 'Every graduating class: its graduates, reunions, stories and photos.' },
  '/volunteers': { title: 'Volunteer pool', description: 'Graduates who give talks, host interns, sit on project juries and run workshops for students.' },
  '/surveys': { title: 'Surveys', description: 'Short surveys from the school for graduates and students.', noindex: true },
  '/card': { title: 'Alumni card', description: 'Your digital alumni card with a QR code the school can check.', noindex: true },
  '/companies': { title: 'Companies', description: 'Where our graduates work: companies, open roles and the alumni inside them.', noindex: true },
  '/give': { title: 'Give', description: 'Support scholarships and school projects: campaigns run by the alumni network.' },
  '/app': { title: 'Get the app', description: 'Install AlumniSphere on your phone or computer: its own icon, notifications and offline pages.' },
  '/newsletters': { title: 'Newsletter', description: 'Past issues of the AlumniSphere newsletter: news from the school and the alumni network.' }
};

function staticMeta(req) {
  const m = PAGE_META[req.path];
  if (m) return m;
  if (/^\/events\/[^/]+\/checkin\/?$/.test(req.path)) return { title: 'Check-in', noindex: true };
  if (/^\/surveys\/[^/]+\/?$/.test(req.path)) return { title: 'Survey', noindex: true };
  if (/^\/card\/verify\/[^/]+\/?$/.test(req.path)) return { title: 'Card check', noindex: true };
  return { noindex: PRIVATE_PATHS.some((p) => req.path === p || req.path.startsWith(p + '/')) };
}

/** Detail pages: the record behind the URL, or { status: 404 } when it doesn't exist. */
async function detailMeta(kind, id) {
  const enc = encodeURIComponent(id);
  if (kind === 'job') {
    const d = await apiGet(`/api/jobs/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Job not found' };
    const j = d && d.job;
    if (!j) return {};
    const closed = String(j.status || 'ACTIVE').toUpperCase() !== 'ACTIVE';
    return {
      title: `${j.title} at ${j.company}`,
      description: [[j.type, j.location].filter(Boolean).join(' · '), j.description].filter(Boolean).join(' — '),
      type: 'article',
      noindex: closed
    };
  }
  if (kind === 'event') {
    const d = await apiGet(`/api/events/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Event not found' };
    const e = d && d.event;
    if (!e) return {};
    let when = '';
    try { when = new Date(e.startsAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }); } catch (err) { /* ignore */ }
    return {
      title: e.title,
      description: [when, e.location || (e.onlineUrl ? 'Online' : ''), e.description].filter(Boolean).join(' · '),
      type: 'article'
    };
  }
  if (kind === 'group') {
    const d = await apiGet(`/api/groups/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Group not found' };
    const g = d && d.group;
    if (!g) return {};
    const members = `${g.memberCount} ${g.memberCount === 1 ? 'member' : 'members'}`;
    return { title: g.name, description: [members, g.description].filter(Boolean).join(' · '), type: 'website' };
  }
  if (kind === 'news') {
    const d = await apiGet(`/api/announcements/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Announcement not found' };
    const a = d && d.announcement;
    if (!a) return {};
    return { title: a.title, description: a.content, type: 'article', noindex: String(a.status || 'ACTIVE').toUpperCase() !== 'ACTIVE' };
  }
  if (kind === 'story') {
    const d = await apiGet(`/api/stories/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Story not found' };
    const s = d && d.story;
    if (!s) return {};
    const by = [s.authorName, s.graduationYear ? `Class of ${s.graduationYear}` : ''].filter(Boolean).join(', ');
    const photo = typeof s.avatar === 'string' && s.avatar.startsWith('/api/avatars/') ? s.avatar : null;
    return { title: s.title, description: [by, s.body].filter(Boolean).join(' — '), type: 'article', image: photo, imageAlt: s.authorName };
  }
  if (kind === 'class') {
    if (!/^\d{4}$/.test(String(id))) return { status: 404, noindex: true, title: 'Class not found' };
    const d = await apiGet(`/api/classes/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Class not found' };
    const c = d && d.class;
    if (!c) return { noindex: true };
    // Lists members by name: shareable, but not pushed to search engines (like profiles).
    return { title: `The class of ${c.year}`, description: `${c.count} ${c.count === 1 ? 'graduate' : 'graduates'} of ${c.year} on AlumniSphere: reunions, stories and photos.`, type: 'website', noindex: true };
  }
  if (kind === 'company') {
    const d = await apiGet(`/api/companies/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Company not found' };
    const c = d && d.company;
    if (!c) return { noindex: true };
    // Lists graduates by name, like class pages: shareable, not indexed.
    return { title: c.name, description: c.description || `Graduates working at ${c.name}, and its open roles.`, noindex: true };
  }
  if (kind === 'campaign') {
    const d = await apiGet(`/api/campaigns/${enc}`);
    if (d && d.missing) return { noindex: true }; // drafts are hidden from the API but admins open them here
    const c = d && d.campaign;
    if (!c) return {};
    return { title: c.title, description: c.summary || c.story, type: 'article', noindex: c.status !== 'ACTIVE' };
  }
  if (kind === 'newsletter') {
    const d = await apiGet(`/api/newsletters/${enc}`);
    if (d && d.missing) return { noindex: true }; // drafts: see above
    const n = d && d.newsletter;
    if (!n) return {};
    return { title: n.subject, description: n.intro, type: 'article' };
  }
  if (kind === 'person') {
    const d = await apiGet(`/api/alumni/${enc}`);
    if (d && d.missing) return { status: 404, noindex: true, title: 'Profile not found' };
    const p = d && d.alumni;
    if (!p) return { noindex: true };
    const headline = [p.role, p.company].filter(Boolean).join(' at ');
    const photo = typeof p.avatar === 'string' && p.avatar.startsWith('/api/avatars/') ? p.avatar : null;
    return {
      title: p.name,
      description: [headline, `${p.department} · Class of ${p.graduationYear}`, p.bio].filter(Boolean).join(' — '),
      type: 'profile',
      image: photo,
      imageAlt: p.name,
      noindex: true
    };
  }
  return {};
}

/** Express handler factory: send `file` with tags filled in. */
function page(file, kind) {
  return async (req, res) => {
    let meta = staticMeta(req);
    if (kind) meta = { ...meta, ...(await detailMeta(kind, req.params.id)) };
    res.set('Cache-Control', 'no-cache');
    require('./csp').sendHtml(req, res, render(template(file), req, meta), meta.status || 200);
  };
}

function robots(req, res) {
  const origin = canonicalOrigin(req);
  if (process.env.STAGING === 'true') {
    return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  }
  res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send([
    'User-agent: *',
    ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`),
    'Disallow: /people/',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    ''
  ].join('\n'));
}

let sitemapCache = { at: 0, body: null, origin: null };
async function sitemap(req, res) {
  const origin = canonicalOrigin(req);
  if (sitemapCache.body && sitemapCache.origin === origin && Date.now() - sitemapCache.at < 10 * 60 * 1000) {
    return res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(sitemapCache.body);
  }
  const [jobs, events, news, groups, stories] = await Promise.all([apiGet('/api/jobs?status=ACTIVE'), apiGet('/api/events'), apiGet('/api/announcements?status=ACTIVE'), apiGet('/api/groups'), apiGet('/api/stories?limit=50')]);
  const day = (v) => { try { return new Date(v).toISOString().slice(0, 10); } catch (e) { return null; } };
  const urls = [
    { loc: '/', freq: 'daily', priority: '1.0' },
    { loc: '/news', freq: 'daily', priority: '0.8' },
    { loc: '/events', freq: 'daily', priority: '0.8' },
    { loc: '/integrations', freq: 'weekly', priority: '0.5' },
    { loc: '/groups', freq: 'daily', priority: '0.6' },
    { loc: '/stories', freq: 'daily', priority: '0.7' },
    { loc: '/classes', freq: 'weekly', priority: '0.5' },
    { loc: '/volunteers', freq: 'weekly', priority: '0.5' },
    { loc: '/give', freq: 'weekly', priority: '0.6' },
    { loc: '/newsletters', freq: 'monthly', priority: '0.5' },
    ...((stories && stories.stories) || []).map((s) => ({ loc: `/stories/${encodeURIComponent(s.id)}`, lastmod: day(s.updatedAt || s.publishedAt), freq: 'monthly', priority: '0.6' })),
    { loc: '/privacy', freq: 'yearly', priority: '0.2' },
    { loc: '/status', freq: 'daily', priority: '0.1' },
    ...((groups && groups.groups) || []).map((g) => ({ loc: `/groups/${encodeURIComponent(g.id)}`, lastmod: day(g.lastActivityAt || g.updatedAt || g.createdAt), freq: 'weekly', priority: '0.5' })),
    ...((jobs && jobs.jobs) || []).filter((j) => String(j.status || 'ACTIVE').toUpperCase() === 'ACTIVE')
      .map((j) => ({ loc: `/jobs/${encodeURIComponent(j.id)}`, lastmod: day(j.updatedAt || j.createdAt), freq: 'weekly', priority: '0.7' })),
    ...((events && events.events) || []).map((e) => ({ loc: `/events/${encodeURIComponent(e.id)}`, lastmod: day(e.updatedAt || e.createdAt), freq: 'weekly', priority: '0.6' })),
    ...((news && news.announcements) || []).filter((a) => String(a.status || 'ACTIVE').toUpperCase() === 'ACTIVE')
      .map((a) => ({ loc: `/news/${encodeURIComponent(a.id)}`, lastmod: day(a.updatedAt || a.createdAt), freq: 'monthly', priority: '0.6' }))
  ];
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map((u) => `  <url><loc>${esc(origin + u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<changefreq>${u.freq}</changefreq><priority>${u.priority}</priority></url>`).join('\n')
    + '\n</urlset>\n';
  if (jobs && events && news) sitemapCache = { at: Date.now(), body, origin };
  res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(body);
}

module.exports = { template, page, robots, sitemap, render, originOf, canonicalOrigin };
