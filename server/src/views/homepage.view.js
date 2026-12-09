/**
 * HomepageView
 *
 * Server-side rendered (SSR) presentation layer for GET /homepage.
 * Visual language matches the web client (client/public/styles.css + theme.css).
 */

class HomepageView {
  /**
   * Escape HTML to prevent XSS in view rendering
   * @param {string} str
   * @returns {string}
   */
  static escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Compute 1-2 uppercase initials for portrait fallbacks
   * @param {string} name
   * @returns {string}
   */
  static getInitials(name) {
    if (!name) return 'AS';
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  /**
   * Turn an enum-like value (e.g. "FULL_TIME", "GENERAL") into "Full time" / "General"
   * @param {string} value
   * @returns {string}
   */
  static humanize(value) {
    if (!value) return '';
    const s = String(value).replace(/[_-]+/g, ' ').trim().toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /**
   * Render the Homepage HTML Document
   * @param {Object} [options]
   * @param {Object} [options.stats]
   * @param {Object|null} [options.featuredMentor]
   * @param {Array} [options.recentAlumni]
   * @param {Array} [options.recentJobs]
   * @param {Array} [options.recentAnnouncements]
   * @returns {string} Complete HTML document
   */
  static renderHomepage({
    stats = {},
    featuredMentor = null,
    recentAlumni = [],
    recentJobs = [],
    recentAnnouncements = []
  } = {}) {
    const esc = (v) => this.escapeHtml(v);
    const clientUrl = esc((process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, ''));

    const totalAlumni = Number(stats.totalAlumni ?? 0);
    const mentorsAvailable = Number(stats.mentorsAvailable ?? 0);
    const activeJobs = Number(stats.activeJobs ?? 0);
    const totalAnnouncements = Number(stats.totalAnnouncements ?? 0);

    const mentorHtml = featuredMentor
      ? `
        <span class="card-label">Featured mentor</span>
        <div class="mentor-head">
          <div class="avatar avatar-lg" data-initials="${esc(this.getInitials(featuredMentor.name))}">
            ${featuredMentor.avatar ? `<img src="${esc(featuredMentor.avatar)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
          </div>
          <div>
            <h2>${esc(featuredMentor.name)}</h2>
            <p>${esc([featuredMentor.role, featuredMentor.company].filter(Boolean).join(' at '))}</p>
          </div>
        </div>
        <div class="mentor-meta">${esc([featuredMentor.department, featuredMentor.graduationYear ? `Class of ${featuredMentor.graduationYear}` : ''].filter(Boolean).join(' · '))}</div>
        <a href="/alumni" class="btn btn-secondary btn-sm">See all alumni</a>`
      : `
        <span class="card-label">Mentoring</span>
        <h2>No mentors yet</h2>
        <p>Alumni who mark themselves as open to mentoring will appear here.</p>`;

    const alumniCardsHtml = recentAlumni.length
      ? recentAlumni.slice(0, 6).map((person) => {
          const skills = Array.isArray(person.skills) ? person.skills.slice(0, 3) : [];
          const roleLine = [person.role, person.company].filter(Boolean).join(' at ');
          return `
          <article class="person-card">
            <div class="person-head">
              <div class="avatar" data-initials="${esc(this.getInitials(person.name))}">
                ${person.avatar ? `<img src="${esc(person.avatar)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
              </div>
              <div class="person-info">
                <h3>${esc(person.name)}</h3>
                ${roleLine ? `<div class="person-role">${esc(roleLine)}</div>` : ''}
              </div>
            </div>
            <div class="person-meta">
              ${esc([person.department, person.graduationYear].filter(Boolean).join(' · '))}${person.location ? ` · ${esc(person.location)}` : ''}
            </div>
            ${skills.length ? `<div class="tags">${skills.map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div>` : ''}
            ${person.isMentor ? '<div class="mentor-flag">Open to mentoring</div>' : ''}
          </article>`;
        }).join('')
      : `<div class="empty">No alumni yet. <a href="/alumni/new">Add the first profile</a></div>`;

    const jobsListHtml = recentJobs.length
      ? recentJobs.slice(0, 5).map((job) => `
        <li class="list-item">
          <div class="list-main">
            <strong>${esc(job.title)}</strong>
            <span>${esc(job.company || '')}${job.location ? ` · ${esc(job.location)}` : ''}</span>
          </div>
          <span class="pill">${esc(job.type || 'Full-Time')}</span>
        </li>`).join('')
      : `<li class="list-empty">No open jobs right now.</li>`;

    const announcementsListHtml = recentAnnouncements.length
      ? recentAnnouncements.slice(0, 5).map((item) => `
        <li class="list-item">
          <div class="list-main">
            <a href="/announcements/${esc(item.id)}">${esc(item.title)}</a>
            <span>${esc(item.author || 'Alumni office')}</span>
          </div>
          <span class="pill${item.priority && item.priority !== 'NORMAL' ? ' pill-warn' : ''}">${esc(this.humanize(item.priority && item.priority !== 'NORMAL' ? item.priority : (item.category || 'General')))}</span>
        </li>`).join('')
      : `<li class="list-empty">No announcements yet.</li>`;

    return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AlumniSphere</title>
  <meta name="description" content="Alumni directory, mentoring and job board for graduates and students.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
  <script>
    document.documentElement.setAttribute('data-theme', localStorage.getItem('alumni_theme') || 'light');
  </script>
  <style>
    :root {
      color-scheme: light;
      --paper: #ffffff;
      --surface: #ffffff;
      --surface-tint: #f6f7f8;
      --ink: #111418;
      --ink-soft: #3b4148;
      --muted: #646b73;
      --line: #e4e6e9;
      --line-strong: #d0d4d9;
      --green: #0b7a5f;
      --green-wash: #e8f5f0;
      --warn: #8a5a0b;
      --warn-wash: #fbf1df;
      --btn: #111418;
      --btn-text: #ffffff;
      --btn-hover: #2a2f35;
      --shadow: 0 4px 16px rgb(16 24 40 / 8%);
      --font: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }

    [data-theme="dark"] {
      color-scheme: dark;
      --paper: #0e1013;
      --surface: #16191d;
      --surface-tint: #1a1d21;
      --ink: #f2f4f6;
      --ink-soft: #c9ced4;
      --muted: #9aa1a9;
      --line: #262a30;
      --line-strong: #353a41;
      --green: #4fd1aa;
      --green-wash: rgb(79 209 170 / 12%);
      --warn: #e0b45e;
      --warn-wash: rgb(224 180 94 / 14%);
      --btn: #f2f4f6;
      --btn-text: #111418;
      --btn-hover: #d9dde2;
      --shadow: 0 4px 16px rgb(0 0 0 / 35%);
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      min-width: 320px;
      background: var(--paper);
      color: var(--ink);
      font: 400 15px/1.55 var(--font);
      -webkit-font-smoothing: antialiased;
    }

    a { color: inherit; }
    h1, h2, h3 { margin: 0; color: var(--ink); }

    a:focus-visible, button:focus-visible {
      outline: 2px solid var(--green);
      outline-offset: 2px;
    }

    .container {
      width: min(1200px, calc(100% - 48px));
      margin-inline: auto;
    }

    /* Navbar */
    .navbar {
      position: sticky;
      top: 0;
      z-index: 10;
      border-bottom: 1px solid var(--line);
      background: var(--paper);
    }

    .nav {
      min-height: 64px;
      display: flex;
      align-items: center;
      gap: 32px;
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-size: 16px;
      font-weight: 600;
      text-decoration: none;
    }

    .brand-logo {
      width: 32px;
      height: 32px;
      display: grid;
      place-items: center;
      border-radius: 8px;
      background: #00c896;
      color: #0a0a0a;
    }

    .nav-links {
      display: flex;
      align-self: stretch;
      gap: 4px;
    }

    .nav-links a {
      position: relative;
      display: inline-flex;
      align-items: center;
      padding: 0 12px;
      color: var(--muted);
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
    }

    .nav-links a:hover,
    .nav-links a.active { color: var(--ink); }

    .nav-links a.active::after {
      position: absolute;
      right: 12px;
      bottom: -1px;
      left: 12px;
      height: 2px;
      border-radius: 2px;
      background: var(--ink);
      content: "";
    }

    .nav-right {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-left: auto;
    }

    .icon-btn {
      width: 36px;
      height: 36px;
      display: inline-grid;
      place-items: center;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }

    .icon-btn:hover { background: var(--surface-tint); color: var(--ink); }

    [data-theme="light"] .moon-icon,
    [data-theme="dark"] .sun-icon { display: none; }

    /* Buttons */
    .btn {
      min-height: 40px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0 16px;
      border: 1px solid transparent;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
      white-space: nowrap;
      transition: background-color 150ms ease;
    }

    .btn-primary { background: var(--btn); color: var(--btn-text); }
    .btn-primary:hover { background: var(--btn-hover); }

    .btn-secondary {
      border-color: var(--line-strong);
      background: var(--surface);
      color: var(--ink);
    }

    .btn-secondary:hover { background: var(--surface-tint); }
    .btn-sm { min-height: 34px; padding: 0 12px; font-size: 13px; }

    /* Hero */
    .hero {
      padding-top: 72px;
      border-bottom: 1px solid var(--line);
      background: var(--surface-tint);
    }

    .hero-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.25fr) minmax(300px, 0.75fr);
      align-items: center;
      gap: 64px;
      padding-bottom: 56px;
    }

    .hero h1 {
      max-width: 620px;
      font-size: clamp(36px, 4.4vw, 52px);
      font-weight: 600;
      line-height: 1.1;
      letter-spacing: -0.025em;
    }

    .hero-sub {
      max-width: 520px;
      margin: 18px 0 28px;
      color: var(--ink-soft);
      font-size: 17px;
      line-height: 1.6;
    }

    .actions { display: flex; flex-wrap: wrap; gap: 10px; }

    .card {
      padding: 24px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--surface);
    }

    .card-label {
      display: block;
      margin-bottom: 16px;
      color: var(--muted);
      font-size: 13px;
      font-weight: 500;
    }

    .card h2 { font-size: 18px; font-weight: 600; line-height: 1.3; }
    .card p { margin: 2px 0 0; color: var(--ink-soft); font-size: 14px; }

    .mentor-head { display: flex; align-items: center; gap: 14px; }

    .mentor-meta {
      margin: 16px 0 18px;
      padding-top: 16px;
      border-top: 1px solid var(--line);
      color: var(--muted);
      font-size: 13px;
    }

    .avatar {
      position: relative;
      width: 48px;
      height: 48px;
      flex: 0 0 auto;
      overflow: hidden;
      border-radius: 50%;
      background: var(--green-wash);
    }

    .avatar-lg { width: 56px; height: 56px; }

    .avatar::after {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      color: var(--green);
      content: attr(data-initials);
      font-size: 15px;
      font-weight: 600;
    }

    .avatar img {
      position: relative;
      z-index: 1;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .stats {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 24px;
      padding: 28px 0 32px;
      border-top: 1px solid var(--line);
    }

    .stat strong {
      display: block;
      font-size: 28px;
      font-weight: 600;
      letter-spacing: -0.02em;
      line-height: 1.2;
    }

    .stat span { color: var(--muted); font-size: 14px; }

    /* Sections */
    main { padding: 48px 0 80px; }

    .section { margin-bottom: 56px; }

    .section-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 24px;
      margin-bottom: 20px;
    }

    .section-head h2 {
      font-size: 26px;
      font-weight: 600;
      letter-spacing: -0.015em;
      line-height: 1.25;
    }

    .section-head p { margin: 6px 0 0; color: var(--muted); }

    .people {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
      gap: 16px;
    }

    .person-card {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 20px;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: var(--surface);
      transition: box-shadow 150ms ease, border-color 150ms ease;
    }

    .person-card:hover { border-color: var(--line-strong); box-shadow: var(--shadow); }

    .person-head { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .person-info { min-width: 0; }
    .person-info h3 { font-size: 16px; font-weight: 600; line-height: 1.3; }

    .person-role {
      overflow: hidden;
      margin-top: 2px;
      color: var(--ink-soft);
      font-size: 14px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .person-meta { color: var(--muted); font-size: 13px; }

    .tags { display: flex; flex-wrap: wrap; gap: 6px; }

    .tag {
      padding: 3px 8px;
      border-radius: 6px;
      background: var(--surface-tint);
      color: var(--ink-soft);
      font-size: 12px;
      font-weight: 500;
    }

    .mentor-flag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--green);
      font-size: 13px;
      font-weight: 500;
    }

    .mentor-flag::before {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      content: "";
    }

    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
    }

    .panel {
      padding: 20px 24px 8px;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: var(--surface);
    }

    .panel-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 8px;
    }

    .panel-head h3 { font-size: 17px; font-weight: 600; }

    .panel-head a,
    .empty a {
      color: var(--green);
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
    }

    .panel-head a:hover,
    .empty a:hover { text-decoration: underline; text-underline-offset: 3px; }

    .list { margin: 0; padding: 0; list-style: none; }

    .list-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 0;
      border-top: 1px solid var(--line);
    }

    .list-main { min-width: 0; }

    .list-main strong,
    .list-main a {
      display: block;
      font-size: 15px;
      font-weight: 500;
      text-decoration: none;
    }

    .list-main a:hover { text-decoration: underline; text-underline-offset: 3px; }
    .list-main span { color: var(--muted); font-size: 13px; }

    .list-empty {
      padding: 16px 0;
      border-top: 1px solid var(--line);
      color: var(--muted);
      font-size: 14px;
    }

    .pill {
      flex: 0 0 auto;
      padding: 3px 9px;
      border-radius: 999px;
      background: var(--surface-tint);
      color: var(--ink-soft);
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
    }

    .pill-warn { background: var(--warn-wash); color: var(--warn); }

    .empty {
      grid-column: 1 / -1;
      padding: 48px 20px;
      border: 1px dashed var(--line-strong);
      border-radius: 10px;
      color: var(--muted);
      text-align: center;
    }

    .links {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 24px;
      font-size: 14px;
    }

    .links a {
      color: var(--green);
      font-weight: 500;
      text-decoration: none;
    }

    .links a:hover { text-decoration: underline; text-underline-offset: 3px; }

    /* Footer */
    .footer {
      border-top: 1px solid var(--line);
      background: var(--surface-tint);
    }

    .footer .container {
      min-height: 72px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      color: var(--muted);
      font-size: 14px;
    }

    .footer strong { margin-right: 10px; color: var(--ink); font-weight: 600; }

    @media (max-width: 960px) {
      .hero-grid { grid-template-columns: 1fr; gap: 32px; }
      .hero-grid .card { max-width: 480px; }
      .two-col { grid-template-columns: 1fr; }
    }

    @media (max-width: 820px) {
      .nav { flex-wrap: wrap; row-gap: 0; padding-top: 10px; }
      .nav-links { order: 3; width: 100%; min-height: 44px; margin: 0 -12px; overflow-x: auto; }
      .stats { grid-template-columns: repeat(2, 1fr); }
    }

    @media (max-width: 560px) {
      .container { width: calc(100% - 32px); }
      .nav { gap: 12px; }
      .hero { padding-top: 40px; }
      .hero-sub { font-size: 16px; }
      .people { grid-template-columns: minmax(0, 1fr); }
      .section-head { align-items: flex-start; flex-direction: column; gap: 14px; }
      .footer .container { align-items: flex-start; flex-direction: column; justify-content: center; gap: 4px; padding-block: 18px; }
    }
  </style>
</head>
<body>
  <header class="navbar">
    <div class="container nav">
      <a class="brand" href="/homepage" aria-label="AlumniSphere home">
        <span class="brand-logo">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 10v6M2 10l10-5 10 5-10 5z"/>
            <path d="M6 12v5c3 3 9 3 12 0v-5"/>
          </svg>
        </span>
        AlumniSphere
      </a>

      <nav class="nav-links" aria-label="Main navigation">
        <a href="/homepage" class="active" aria-current="page">Home</a>
        <a href="/alumni">Alumni</a>
        <a href="/announcements">Announcements</a>
        <a href="/users">Users</a>
      </nav>

      <div class="nav-right">
        <button id="themeToggleBtn" class="icon-btn" type="button" aria-label="Switch between light and dark theme">
          <svg class="sun-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="5"></circle>
            <line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line>
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
            <line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line>
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
          </svg>
          <svg class="moon-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
          </svg>
        </button>
        <a href="${clientUrl}" class="btn btn-primary">Open the app</a>
      </div>
    </div>
  </header>

  <section class="hero">
    <div class="container hero-grid">
      <div>
        <h1>Stay in touch with the people you studied with.</h1>
        <p class="hero-sub">
          Find classmates, ask alumni for career advice, and see jobs and internships shared by graduates.
        </p>
        <div class="actions">
          <a href="${clientUrl}" class="btn btn-primary">Open the app</a>
          <a href="/alumni" class="btn btn-secondary">Browse alumni</a>
        </div>
      </div>

      <aside class="card" aria-label="Featured mentor">
        ${mentorHtml}
      </aside>
    </div>

    <div class="container stats" aria-label="Network at a glance">
      <div class="stat"><strong>${totalAlumni}</strong><span>Alumni in the directory</span></div>
      <div class="stat"><strong>${mentorsAvailable}</strong><span>Open to mentoring</span></div>
      <div class="stat"><strong>${activeJobs}</strong><span>Open jobs</span></div>
      <div class="stat"><strong>${totalAnnouncements}</strong><span>Announcements</span></div>
    </div>
  </section>

  <main class="container">
    <section class="section" aria-labelledby="peopleHeading">
      <div class="section-head">
        <div>
          <h2 id="peopleHeading">Recently added alumni</h2>
          <p>A few of the people in the directory.</p>
        </div>
        <a href="/alumni" class="btn btn-secondary">View all</a>
      </div>
      <div class="people">
        ${alumniCardsHtml}
      </div>
    </section>

    <section class="section two-col" aria-label="Jobs and announcements">
      <div class="panel">
        <div class="panel-head">
          <h3>Open jobs</h3>
          <a href="${clientUrl}">See all</a>
        </div>
        <ul class="list">
          ${jobsListHtml}
        </ul>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3>Announcements</h3>
          <a href="/announcements">See all</a>
        </div>
        <ul class="list">
          ${announcementsListHtml}
        </ul>
      </div>
    </section>

    <section class="section" aria-labelledby="adminHeading">
      <div class="section-head">
        <div>
          <h2 id="adminHeading">Admin and API</h2>
        </div>
      </div>
      <div class="links">
        <a href="/alumni">Alumni records</a>
        <a href="/announcements">Announcements</a>
        <a href="/users">User accounts</a>
        <a href="/api/swagger">API documentation</a>
        <a href="/api/health">Health check</a>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container">
      <div><strong>AlumniSphere</strong>Alumni network</div>
      <div>© ${new Date().getFullYear()} AlumniSphere</div>
    </div>
  </footer>

  <script>
    (function () {
      var root = document.documentElement;
      document.getElementById('themeToggleBtn').addEventListener('click', function () {
        var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        localStorage.setItem('alumni_theme', next);
      });
    })();
  </script>
</body>
</html>`;
  }
}

module.exports = HomepageView;
