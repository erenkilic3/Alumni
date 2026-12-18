// ==========================================================================
// Alumni Tracking System - Frontend Client Logic
// ==========================================================================

const IS_LOCAL_CLIENT_DEV =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port === '3000';
const API_BASE_URL = IS_LOCAL_CLIENT_DEV ? 'http://localhost:5001/api' : '/api';

// Data is loaded from the API; nothing is shown until it arrives.
let alumniData = [];
let jobsData = [];
let applicationsData = [];
let alumniLoadFailed = false;
let activeTab = 'directory';

// ==========================================================================
// Theme Management (Dark / Light Mode)
// ==========================================================================
// Everything rendered from API data goes through h() so user-supplied text can't inject markup.
function h(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeUrl(url) {
  return /^https?:\/\//i.test(String(url || '').trim()) ? String(url).trim() : '#';
}

// The API used to fill every profile with the same stock photo; show initials instead of it.
const PLACEHOLDER_AVATAR = /images\.unsplash\.com\/photo-1535713875002/;
function realAvatar(url) {
  return typeof url === 'string' && (/^https?:\/\//.test(url) || url.startsWith('/api/avatars/')) && !PLACEHOLDER_AVATAR.test(url);
}
// Uploaded photos are served by the API; in local dev that's a different origin.
function avatarSrc(url) {
  return url.startsWith('/api/') ? API_BASE_URL.replace(/\/api$/, '') + url : url;
}
function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function initTheme() {
  const savedTheme = localStorage.getItem('alumni_theme') || 'light';
  applyTheme(savedTheme);

  const themeBtn = document.getElementById('themeToggleBtn');
  themeBtn.addEventListener('click', () => {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
    const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('alumni_theme', theme);
  const themeLabel = document.getElementById('themeLabel');
  if (themeLabel) themeLabel.textContent = theme === 'dark' ? 'Dark' : 'Light';
}

// ==========================================================================
// Health & Backend API Sync
// ==========================================================================
async function checkBackendHealth() {
  const backendPill = document.getElementById('backendStatusPill');
  const dbPill = document.getElementById('dbStatusPill');
  if (!backendPill || !dbPill) return false;

  try {
    const res = await fetch(`${API_BASE_URL}/health`);
    if (res.ok) {
      const data = await res.json();
      backendPill.innerHTML = `
        <span class="status-dot active"></span>
        <span class="status-text">API: online</span>
      `;
      if (data.postgresConnected) {
        dbPill.innerHTML = `
          <span class="status-dot active"></span>
          <span class="status-text">Database: connected</span>
        `;
      } else {
        dbPill.innerHTML = `
          <span class="status-dot"></span>
          <span class="status-text">Database: not connected</span>
        `;
      }
      return true;
    }
  } catch (err) {
    backendPill.innerHTML = `
      <span class="status-dot"></span>
      <span class="status-text">API: offline</span>
    `;
  }
  return false;
}

// ==========================================================================
// Fetch Alumni Data
// ==========================================================================
let alumniLoaded = false;
async function loadAlumni() {
  try {
    const res = await fetch(`${API_BASE_URL}/alumni`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    alumniData = Array.isArray(data.alumni) ? data.alumni : [];
    alumniLoadFailed = false;
  } catch (e) {
    console.warn('Could not load alumni:', e);
    alumniLoadFailed = true;
  }
  alumniLoaded = true;
  addMissingDepartments();
  populateDirectoryFilters();
  renderAlumni();
}

/** Search that ignores case, accents and Turkish dotted/dotless i: "istanbul" finds "İstanbul". */
function foldText(value) {
  return String(value || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
}

// The address the page opened with: other lists (jobs) may rewrite the URL before the directory loads.
const INITIAL_URL_PARAMS = new URLSearchParams(window.location.search);

/** Years, cities, industries, companies and skills come from the profiles themselves. */
function populateDirectoryFilters() {
  const params = INITIAL_URL_PARAMS;
  const fill = (id, values, keepFirst = true) => {
    const el = document.getElementById(id);
    if (!el) return;
    const current = el.value;
    const first = keepFirst && el.tagName === 'SELECT' ? el.options[0] : null;
    el.innerHTML = '';
    if (first) el.appendChild(first);
    values.forEach((v) => el.appendChild(new Option(v, v)));
    if ([...(el.options || [])].some((o) => o.value === current)) el.value = current;
  };
  const uniq = (list) => {
    const seen = new Map();
    list.map((v) => String(v || '').trim()).filter(Boolean).forEach((v) => { const k = foldText(v); if (!seen.has(k)) seen.set(k, v); });
    return [...seen.values()].sort((a, b) => a.localeCompare(b, 'tr'));
  };
  const years = [...new Set(alumniData.map((a) => Number(a.graduationYear)).filter(Boolean))].sort((a, b) => b - a).map(String);
  fill('yearFilter', years);
  fill('cityFilter', uniq(alumniData.map((a) => a.location)));
  fill('industryFilter', uniq(alumniData.map((a) => a.industry)));
  const list = (id, values) => {
    const dl = document.getElementById(id);
    if (dl) dl.innerHTML = values.slice(0, 300).map((v) => `<option value="${escapeAttr(v)}"></option>`).join('');
  };
  list('companyList', uniq(alumniData.map((a) => a.company)));
  list('skillList', uniq(alumniData.flatMap((a) => a.skills || [])));
  // Values in the URL may only exist now that the options do.
  [['year', 'yearFilter'], ['city', 'cityFilter'], ['ind', 'industryFilter']].forEach(([key, id]) => {
    const el = document.getElementById(id);
    const wanted = params.get(key);
    if (el && wanted && [...el.options].some((o) => o.value === wanted)) el.value = wanted;
  });
  updateMoreFiltersCount();
}

const MORE_FILTERS = [['cityFilter', 'All'], ['industryFilter', 'All'], ['companyFilter', ''], ['skillFilter', ''], ['volunteerFilter', 'All'], ['sortFilter', 'new']];

function updateMoreFiltersCount() {
  const n = MORE_FILTERS.filter(([id, empty]) => { const el = document.getElementById(id); return el && String(el.value || '').trim() !== empty; }).length;
  const badge = document.getElementById('moreFiltersCount');
  if (!badge) return;
  badge.hidden = n === 0;
  badge.textContent = String(n);
  // Open the panel when a shared link already uses one of its filters.
  const panel = document.getElementById('moreFilters');
  if (n && panel && panel.hidden && !updateMoreFiltersCount.opened) {
    updateMoreFiltersCount.opened = true;
    panel.hidden = false;
    document.getElementById('moreFiltersBtn').setAttribute('aria-expanded', 'true');
  }
}

/** Rough completeness from what the directory shows, for sorting. */
function cardCompleteness(a) {
  return [realAvatar(a.avatar), a.role && a.company, a.bio && a.bio !== 'New alumni profile.' && a.bio.length >= 60, a.location, a.industry, (a.skills || []).length >= 3, a.verified, a.isMentor || (a.volunteer || []).length]
    .filter(Boolean).length;
}

/** Departments typed in by members that the fixed list doesn't cover still need to be filterable. */
function addMissingDepartments() {
  const select = document.getElementById('deptFilter');
  if (!select) return;
  const known = new Set([...select.options].map(o => o.value));
  const extra = [...new Set(alumniData.map(a => String(a.department || '').trim()).filter(d => d && !known.has(d)))].sort();
  if (!extra.length) return;
  let group = select.querySelector('optgroup[data-extra]');
  if (!group) {
    group = document.createElement('optgroup');
    group.label = 'Other';
    group.setAttribute('data-extra', '');
    select.appendChild(group);
  }
  extra.forEach(d => group.appendChild(new Option(d, d)));
  // A department in the URL may only exist now.
  const wanted = INITIAL_URL_PARAMS.get('dept');
  if (wanted && select.value !== wanted && [...select.options].some(o => o.value === wanted)) select.value = wanted;
}

async function loadStats() {
  try {
    const res = await fetch(`${API_BASE_URL}/stats`);
    if (res.ok) {
      const stats = await res.json();
      const grid = document.querySelector('.metrics-grid');
      if (grid) grid.hidden = !stats.totalAlumni;
      // A percentage over a handful of people is noise, not a statistic.
      const rateCard = document.getElementById('metricEmploymentRate')?.closest('.metric-card');
      if (rateCard) rateCard.hidden = stats.totalAlumni < 5;
      document.getElementById('metricTotalAlumni').textContent = stats.totalAlumni.toLocaleString();
      document.getElementById('metricEmploymentRate').textContent = stats.employmentRate;
      document.getElementById('metricMentors').textContent = stats.activeMentors;
      document.getElementById('metricPartners').textContent = stats.partnerCompanies;
      return;
    }
  } catch (e) {
    console.warn('Backend API did not return network statistics.');
  }
  // Fall back to what we can count from the locally loaded directory.
  const grid = document.querySelector('.metrics-grid');
  if (grid) grid.hidden = alumniData.length === 0;
  document.getElementById('metricTotalAlumni').textContent = alumniData.length;
  document.getElementById('metricMentors').textContent = alumniData.filter(a => a.isMentor).length;
  ['metricEmploymentRate', 'metricPartners'].forEach(id => {
    const card = document.getElementById(id)?.closest('.metric-card');
    if (card) card.hidden = true;
  });
}

// ==========================================================================
// Job Board & Applications Management
// ==========================================================================
let jobsLoaded = false;
let savedJobIds = new Set();

async function loadSavedJobs() {
  const wrap = document.getElementById('savedFilterWrap');
  if (!getCurrentUser()) { savedJobIds = new Set(); if (wrap) wrap.hidden = true; return; }
  try {
    const res = await fetch(`${API_BASE_URL}/me/saved-jobs`);
    if (res.ok) savedJobIds = new Set(((await res.json()).ids || []).map(String));
  } catch (e) { /* keep what we have */ }
  if (wrap) wrap.hidden = false;
  renderJobs();
}

async function toggleSavedJob(jobId, btn) {
  const on = !savedJobIds.has(String(jobId));
  btn.disabled = true;
  try {
    const res = await fetch(`${API_BASE_URL}/jobs/${encodeURIComponent(jobId)}/save`, { method: on ? 'PUT' : 'DELETE' });
    if (res.ok) {
      if (on) savedJobIds.add(String(jobId)); else savedJobIds.delete(String(jobId));
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? 'Remove from saved jobs' : 'Save job');
      btn.title = on ? 'Saved' : 'Save';
      if (!on && document.getElementById('savedFilter')?.checked) renderJobs();
    }
  } catch (e) { /* ignore */ }
  btn.disabled = false;
}

const BOOKMARK_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';

async function loadJobRecommendations() {
  const box = document.getElementById('jobRecs');
  if (!box) return;
  const role = userRole();
  if (!getCurrentUser() || role === 'ADMIN') { box.hidden = true; return; }
  try {
    const res = await fetch(`${API_BASE_URL}/me/recommended-jobs?limit=3`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const recs = ((await res.json()).recommendations || []).filter(r => r.score > 0);
    if (!recs.length) { box.hidden = true; return; }
    box.innerHTML = `
      <h3 id="jobRecsTitle">Recommended for you</h3>
      <div class="job-recs-grid">
        ${recs.map(({ job, reasons }) => `
          <a class="job-rec" href="/jobs/${encodeURIComponent(job.id)}">
            <strong class="user-content">${h(job.title)}</strong>
            <span class="job-rec-company user-content">${h(job.company)}${job.location ? ' · ' + h(job.location) : ''}</span>
            <span class="job-rec-reasons">${reasons.slice(0, 3).map(r => `<span class="job-rec-reason">${h(r)}</span>`).join('')}</span>
          </a>`).join('')}
      </div>`;
    box.hidden = false;
  } catch (e) {
    box.hidden = true;
  }
}

async function loadJobs() {
  try {
    const res = await fetch(`${API_BASE_URL}/jobs`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.jobs)) {
        jobsData = data.jobs;
      } else if (Array.isArray(data)) {
        jobsData = data;
      }
    }
  } catch (e) {
    console.warn('Backend API not responding for jobs, using local store.');
  }
  jobsLoaded = true;
  updateJobDropdowns();
  renderJobs();
  // Application cards show job titles, so refresh them once jobs are known.
  if (applicationsData.length) renderApplications();
}

function updateJobDropdowns() {
  const appJobFilter = document.getElementById('appJobSelectFilter');
  const appFormJobSelect = document.getElementById('appFormJobSelect');

  if (appJobFilter) {
    const currentVal = appJobFilter.value;
    appJobFilter.innerHTML = '<option value="All">All jobs</option>' +
      jobsData.map(j => `<option value="${h(j.id)}">${h(j.title)} (${h(j.company)})</option>`).join('');
    if (currentVal) appJobFilter.value = currentVal;
  }

  if (appFormJobSelect) {
    appFormJobSelect.innerHTML = jobsData.map(j =>
      `<option value="${h(j.id)}">${h(j.title)} — ${h(j.company)} [${h(j.type)}]</option>`
    ).join('');
  }
}

function getFilteredJobs() {
  const search = (document.getElementById('jobSearchInput')?.value || '').trim().toLowerCase();
  const type = document.getElementById('jobTypeFilter')?.value || 'All';
  const status = document.getElementById('jobStatusFilter')?.value || 'All';
  const savedOnly = Boolean(document.getElementById('savedFilter')?.checked) && Boolean(getCurrentUser());

  return jobsData.filter(j => {
    if (savedOnly && !savedJobIds.has(String(j.id))) return false;
    const matchesSearch = !search ||
      j.title.toLowerCase().includes(search) ||
      String(j.company || '').toLowerCase().includes(search) ||
      (j.description && j.description.toLowerCase().includes(search)) ||
      (Array.isArray(j.requirements) && j.requirements.some(r => r.toLowerCase().includes(search)));

    const matchesType = type === 'All' || j.type.toLowerCase() === type.toLowerCase();
    const matchesStatus = status === 'All' || j.status.toUpperCase() === status.toUpperCase();

    return matchesSearch && matchesType && matchesStatus;
  });
}

function renderJobs() {
  const jobsList = document.getElementById('jobsList');
  const counter = document.getElementById('jobsCount');
  if (!jobsList) return;

  if (!jobsLoaded) return;
  jobsList.removeAttribute('aria-busy');
  const filtered = getFilteredJobs();
  syncFiltersToUrl();
  if (counter) counter.textContent = formatCount(filtered.length, jobsData.length, 'job', 'jobs');

  if (filtered.length === 0) {
    renderMore('jobs', jobsList, 0);
    const role = userRole();
    if (jobsData.length > 0 && document.getElementById('savedFilter')?.checked && !savedJobIds.size) {
      jobsList.innerHTML = emptyState('No saved jobs yet', 'Tap the bookmark on a job to keep it here. We remind you two days before a saved job closes.');
    } else if (jobsData.length > 0) {
      jobsList.innerHTML = emptyState('No jobs match your filters', 'Try a different search or clear the filters.');
    } else if (role === 'ALUMNI' || role === 'ADMIN') {
      jobsList.innerHTML = emptyState('No openings yet', 'Know of a role at your company? Share it with students — it takes a minute.', { label: 'Post the first job', href: '/alumni-portal' });
    } else if (!role) {
      jobsList.innerHTML = emptyState('No openings yet', 'Graduates share jobs and internships here. Are you an alumnus? Sign up and post one.', { label: 'Join as alumni', href: '/register' });
    } else {
      jobsList.innerHTML = emptyState('No openings yet', 'Graduates share jobs and internships here. Check back soon — new posts appear right away.');
    }
    return;
  }

  const visible = pageOf('jobs', filtered);
  renderMore('jobs', jobsList, filtered.length);
  jobsList.innerHTML = visible.map(job => {
    const reqs = Array.isArray(job.requirements) ? job.requirements : [];
    const statusClass = (job.status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 'status-active' : 'status-closed';

    return `
      <article class="job-card" data-job-id="${h(job.id)}">
        <div class="job-card-header">
          <div class="job-title-group">
            <h3><a class="job-title-link" href="/jobs/${encodeURIComponent(job.id)}">${h(job.title)}</a></h3>
            <div class="job-company-badge">${h(job.company)} · ${h(job.location || 'Remote')}</div>
          </div>
          <div class="job-badges">
            ${getCurrentUser() && !isOwnJob(job) ? `<button type="button" class="save-job-btn" data-save-job="${h(job.id)}" aria-pressed="${savedJobIds.has(String(job.id))}" aria-label="${savedJobIds.has(String(job.id)) ? 'Remove from saved jobs' : 'Save job'}" title="${savedJobIds.has(String(job.id)) ? 'Saved' : 'Save'}">${BOOKMARK_ICON}</button>` : ''}
            <span class="type-pill">${h(job.type || 'Full-Time')}</span>
            <span class="status-pill-badge ${statusClass}">${statusClass === 'status-active' ? 'Open' : 'Closed'}</span>
          </div>
        </div>

        ${(job.salaryRange || job.deadline || job.contactEmail) ? `
        <div class="job-meta-grid">
          ${job.salaryRange ? `<span class="job-meta-item">${h(job.salaryRange)}</span>` : ''}
          ${job.deadline ? `<span class="job-meta-item">Apply by ${h(job.deadline)}</span>` : ''}
          ${job.contactEmail ? `<span class="job-meta-item">${h(job.contactEmail)}</span>` : ''}
        </div>` : '<div style="height:12px"></div>'}

        ${job.description ? `<p class="job-description">${h(job.description)}</p>` : ''}

        ${reqs.length ? `
          <div class="job-requirements-list">
            ${reqs.map(r => `<span class="req-tag">${h(r)}</span>`).join('')}
          </div>
        ` : ''}

        <div class="job-card-footer">
          <div class="job-poster-info">
            Posted by <strong>${h(job.postedBy || 'AlumniSphere')}</strong>
          </div>
          <div class="job-card-actions">
            ${canManageJob(job) ? `<a class="btn btn-outline btn-sm" href="/jobs/${encodeURIComponent(job.id)}">Manage applicants</a>` : ''}
            ${statusClass !== 'status-active'
              ? '<span class="job-closed-note">No longer accepting applications</span>'
              : (isOwnJob(job) ? '' : (applicationsData.some(a => String(a.jobId) === String(job.id))
                  ? `<a class="btn btn-secondary btn-sm" href="/jobs/${encodeURIComponent(job.id)}">Applied · track</a>`
                  : `<a class="btn btn-primary btn-sm" href="/jobs/${encodeURIComponent(job.id)}">View &amp; apply</a>`))}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// --------------------------------------------------------------------------
// Paging: long lists render a page at a time with a "Show more" button
// --------------------------------------------------------------------------
const PAGE_SIZE = { alumni: 24, jobs: 15, applications: 20 };
const pageState = {};

/** The slice of `filtered` to show. Changing the filters starts again from the first page. */
function pageOf(kind, filtered) {
  const key = filtered.length + ':' + (filtered[0] && filtered[0].id) + ':' + (filtered[filtered.length - 1] && filtered[filtered.length - 1].id);
  const st = pageState[kind] || (pageState[kind] = { key: null, shown: PAGE_SIZE[kind] });
  if (st.key !== key) { st.key = key; st.shown = PAGE_SIZE[kind]; }
  return filtered.slice(0, st.shown);
}

/** Put (or clear) the "Show more" button right after the list container. */
function renderMore(kind, container, total) {
  const id = container.id + 'More';
  let box = document.getElementById(id);
  const shown = Math.min((pageState[kind] || {}).shown || total, total);
  if (shown >= total) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.id = id;
    box.className = 'list-more';
    container.insertAdjacentElement('afterend', box);
  }
  const step = Math.min(PAGE_SIZE[kind], total - shown);
  box.innerHTML = `<p class="list-more-note">Showing ${shown} of ${total}</p>
    <button type="button" class="btn btn-secondary" data-show-more="${kind}">Show ${step} more</button>`;
}

const RENDERERS = { alumni: () => renderAlumni(), jobs: () => renderJobs(), applications: () => renderApplications() };
const CONTAINERS = { alumni: 'alumniGrid', jobs: 'jobsList', applications: 'applicationsList' };
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-show-more]');
  if (!btn) return;
  const kind = btn.dataset.showMore;
  const st = pageState[kind];
  if (!st) return;
  const before = st.shown;
  st.shown += PAGE_SIZE[kind];
  RENDERERS[kind]();
  // Move focus to the first new item so keyboard and screen reader users continue from there.
  const container = document.getElementById(CONTAINERS[kind]);
  const first = container && container.children[before];
  const target = first && (first.querySelector('a, button') || first);
  if (target) { if (!target.matches('a, button')) target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: false }); }
});

// --------------------------------------------------------------------------
// Applications Hub Engine
// --------------------------------------------------------------------------
async function loadApplications() {
  if (!getCurrentUser()) {
    applicationsData = [];
    return;
  }
  try {
    const res = await fetch(`${API_BASE_URL}/applications`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.applications)) {
        applicationsData = data.applications;
      } else if (Array.isArray(data)) {
        applicationsData = data;
      }
    }
  } catch (e) {
    console.warn('Backend API not responding for applications, using local store.');
  }
  renderApplications();
  // Job cards show "Applied" once we know which jobs this user applied to.
  if (jobsData.length) renderJobs();
}

function getFilteredApplications() {
  const search = (document.getElementById('appSearchInput')?.value || '').trim().toLowerCase();
  const status = document.getElementById('appStatusFilter')?.value || 'All';
  const jobId = document.getElementById('appJobSelectFilter')?.value || 'All';

  return applicationsData.filter(app => {
    const matchesSearch = !search ||
      app.applicantName.toLowerCase().includes(search) ||
      app.applicantEmail.toLowerCase().includes(search) ||
      (app.coverLetter && app.coverLetter.toLowerCase().includes(search));

    const matchesStatus = status === 'All' || app.status.toUpperCase() === status.toUpperCase();
    const matchesJob = jobId === 'All' || String(app.jobId) === String(jobId);

    return matchesSearch && matchesStatus && matchesJob;
  });
}

function renderApplications() {
  const list = document.getElementById('applicationsList');
  const counter = document.getElementById('applicationsCount');
  if (!list) return;
  const intro = document.getElementById('applicationsIntro');
  if (intro) {
    intro.textContent = isAdminUser()
      ? 'Every application on the network. Update a status or remove spam.'
      : "Jobs you've applied to. To review people who applied to your posts, open Jobs → Applicants.";
  }

  const filtered = getFilteredApplications();
  if (counter) counter.textContent = formatCount(filtered.length, applicationsData.length, 'application', 'applications');

  if (filtered.length === 0) {
    renderMore('applications', list, 0);
    list.innerHTML = applicationsData.length > 0
      ? emptyState('No applications match', 'Nothing matches the current filters.')
      : isAdminUser()
        ? emptyState('No applications yet', 'Applications from students will appear here.')
        : emptyState("You haven't applied anywhere yet", 'Find an opening that fits you and apply in a couple of clicks.', { label: 'Browse jobs', tab: 'jobs' });
    return;
  }

  const visible = pageOf('applications', filtered);
  renderMore('applications', list, filtered.length);
  list.innerHTML = visible.map(app => {
    const job = jobsData.find(j => String(j.id) === String(app.jobId));
    const jobTitle = job ? `${job.title} (${job.company})` : (jobsLoaded ? 'Job no longer listed' : 'Loading job…');
    const statusKey = (app.status || 'PENDING').toLowerCase();
    const mine = isOwnApplication(app);
    const jobLink = job ? `<a href="/jobs/${encodeURIComponent(job.id)}">${h(mine ? job.title : jobTitle)}</a>` : h(jobTitle);

    return `
      <article class="application-card" data-app-id="${h(app.id)}">
        <div class="app-card-header">
          <div class="applicant-info">
            ${mine
              ? `<h4 class="app-target-job">${jobLink}</h4><div class="applicant-email">${h(job ? [job.company, job.location].filter(Boolean).join(' · ') : '')}</div>`
              : `<h4>${h(app.applicantName)}</h4><div class="applicant-email">${h(app.applicantEmail)}</div>`}
          </div>
          <div class="application-meta">
            ${mine ? '' : `<span class="app-target-job">${jobLink}</span>`}
            <span class="app-status-badge status-badge-${h(statusKey)}">${formatStatus(app.status)}</span>
          </div>
        </div>

        ${isOwnApplication(app) ? applicationProgress(app.status) : ''}

        ${app.coverLetter ? `
          <div class="app-cover-letter">${h(app.coverLetter)}</div>
        ` : ''}

        <div class="app-card-footer">
          <div class="app-links">
            ${app.resumeUrl ? `
              <a href="${h(safeUrl(app.resumeUrl))}" target="_blank" rel="noopener noreferrer" class="resume-btn-link">Resume</a>
            ` : '<span class="no-resume">No resume</span>'}
            <span class="app-submitted">Submitted ${new Date(app.createdAt).toLocaleDateString(document.documentElement.lang || 'en', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
          </div>

          <div class="app-action-buttons">
            ${job && canManageJob(job) ? `
            <button class="btn-tag" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;REVIEWING&quot;]">Reviewing</button>
            <button class="btn-tag" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;SHORTLISTED&quot;]">Shortlist</button>
            <button class="btn-tag btn-tag-accept" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;ACCEPTED&quot;]">Accept</button>
            <button class="btn-tag btn-tag-reject" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;REJECTED&quot;]">Reject</button>` : ''}
            ${isAdminUser() || isOwnApplication(app) ? `<button class="btn-tag btn-tag-danger" data-onclick="deleteApp" data-args="[${h(JSON.stringify(String(app.id)))}]">${isOwnApplication(app) ? 'Withdraw' : 'Delete'}</button>` : ''}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

/** Four-step progress bar for an applicant's own application. */
function applicationProgress(status) {
  const s = String(status || 'PENDING').toUpperCase();
  const steps = ['Applied', 'In review', 'Shortlisted', s === 'ACCEPTED' ? 'Accepted' : s === 'REJECTED' ? 'Not selected' : 'Decision'];
  const reached = { PENDING: 0, REVIEWING: 1, SHORTLISTED: 2, ACCEPTED: 3, REJECTED: 3 }[s] ?? 0;
  const tone = s === 'ACCEPTED' ? 'accepted' : s === 'REJECTED' ? 'rejected' : '';
  return `
    <div class="app-progress ${tone}" role="img" aria-label="Progress: ${h(steps[reached])}">
      ${steps.map((label, i) => `<div class="app-progress-step ${i <= reached ? 'reached' : ''} ${i === reached ? 'current' : ''}"><span></span>${h(label)}</div>`).join('')}
    </div>`;
}

// --------------------------------------------------------------------------
// Window Application Actions
// --------------------------------------------------------------------------
function getCurrentUser() {
  try {
    const user = JSON.parse(localStorage.getItem('alumni_auth_user') || 'null');
    return user && user.id ? user : null;
  } catch (e) {
    return null;
  }
}

/**
 * Empty-state block with an optional call to action.
 * action: { label, href } for a link or { label, tab } to switch tabs.
 */
function emptyState(heading, text, action, tag = 'h3') {
  let cta = '';
  if (action && action.href) {
    cta = `<a class="btn btn-primary btn-sm empty-cta" href="${escapeAttr(action.href)}">${h(action.label)}</a>`;
  } else if (action && action.tab) {
    cta = `<button type="button" class="btn btn-primary btn-sm empty-cta" data-goto-tab="${escapeAttr(action.tab)}">${h(action.label)}</button>`;
  }
  return `
    <div class="empty-state" role="status">
      <${tag}>${h(heading)}</${tag}>
      <p>${h(text)}</p>
      ${cta}
    </div>`;
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-goto-tab]');
  if (!btn) return;
  const tab = document.querySelector(`.tab-btn[data-tab="${CSS.escape(btn.dataset.gotoTab)}"]`);
  if (tab) tab.click();
});

function userRole() {
  const user = getCurrentUser();
  return user ? String(user.role || '').toUpperCase() : null;
}

window.openApplyModal = function(jobId = null) {
  const user = getCurrentUser();
  if (!user) {
    window.location.href = '/login?next=' + encodeURIComponent('/#jobs');
    return;
  }
  const nameInput = document.getElementById('appFormName');
  const emailInput = document.getElementById('appFormEmail');
  if (nameInput && !nameInput.value) nameInput.value = user.name || '';
  if (emailInput && !emailInput.value) emailInput.value = user.email || '';

  const modal = document.getElementById('applyModalOverlay');
  const targetInput = document.getElementById('appTargetJobId');
  const jobSelectGroup = document.getElementById('appJobSelectGroup');
  const jobSelect = document.getElementById('appFormJobSelect');
  const title = document.getElementById('applyModalTitle');
  const subtitle = document.getElementById('applyModalSubtitle');

  updateJobDropdowns();

  if (jobId) {
    const job = jobsData.find(j => String(j.id) === String(jobId));
    targetInput.value = jobId;
    if (jobSelect) jobSelect.value = jobId;
    if (job) {
      title.textContent = `Apply: ${job.title}`;
      subtitle.textContent = `${job.company} · ${job.location || 'Remote'}`;
    }
  } else {
    targetInput.value = '';
    title.textContent = 'Apply for a job';
    subtitle.textContent = 'Choose an open job.';
  }

  modal.classList.add('open');
};

window.openJobAppsModal = async function(jobId) {
  const modal = document.getElementById('viewJobAppsModalOverlay');
  const title = document.getElementById('jobAppsModalJobTitle');
  const sub = document.getElementById('jobAppsModalJobSub');
  const container = document.getElementById('jobSpecificAppsList');

  const job = jobsData.find(j => String(j.id) === String(jobId));
  const jobName = job ? `${job.title} (${job.company})` : 'this job';
  title.textContent = `Applicants — ${jobName}`;

  container.innerHTML = '<div class="loading-state" role="status">Loading…</div>';
  modal.classList.add('open');

  try {
    let jobApps = [];
    const res = await fetch(`${API_BASE_URL}/jobs/${jobId}/applications`);
    if (res.ok) {
      const data = await res.json();
      jobApps = data.applications || [];
    } else {
      jobApps = applicationsData.filter(a => String(a.jobId) === String(jobId));
    }

    sub.textContent = jobApps.length === 1 ? '1 application' : `${jobApps.length} applications`;

    if (jobApps.length === 0) {
      container.innerHTML = `
        <div class="empty-state" role="status">
          <h4>No applications yet</h4>
          <p>Applications for this job will show up here.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = jobApps.map(app => `
      <div class="candidate-item-card">
        <div class="candidate-header">
          <div>
            <h4>${h(app.applicantName)}</h4>
            <div class="candidate-email">${h(app.applicantEmail)}</div>
          </div>
          <span class="app-status-badge status-badge-${h((app.status || 'PENDING').toLowerCase())}">${formatStatus(app.status)}</span>
        </div>

        ${app.coverLetter ? `
          <div class="app-cover-letter">${h(app.coverLetter)}</div>
        ` : ''}

        <div class="candidate-footer">
          ${app.resumeUrl ? `<a href="${h(safeUrl(app.resumeUrl))}" target="_blank" rel="noopener noreferrer" class="resume-btn-link">Resume</a>` : '<span class="no-resume">No resume</span>'}
          <div class="app-action-buttons">
            <button class="btn-tag" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;REVIEWING&quot;]">Review</button>
            <button class="btn-tag" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;SHORTLISTED&quot;]">Shortlist</button>
            <button class="btn-tag btn-tag-accept" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;ACCEPTED&quot;]">Accept</button>
            <button class="btn-tag btn-tag-reject" data-onclick="updateAppStatus" data-args="[${h(JSON.stringify(String(app.id)))}, &quot;REJECTED&quot;]">Reject</button>
          </div>
        </div>
      </div>
    `).join('');
  } catch (err) {
    container.innerHTML = `<div class="request-error" role="alert">Couldn't load applications. ${h(err.message)}</div>`;
  }
};

window.updateAppStatus = async function(appId, newStatus) {
  try {
    const res = await fetch(`${API_BASE_URL}/applications/${appId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    if (res.ok) {
      const data = await res.json();
      const updated = data.application;
      const idx = applicationsData.findIndex(a => String(a.id) === String(appId));
      if (idx !== -1) applicationsData[idx] = updated;
    } else {
      const idx = applicationsData.findIndex(a => String(a.id) === String(appId));
      if (idx !== -1) applicationsData[idx].status = newStatus;
    }
  } catch (err) {
    const idx = applicationsData.findIndex(a => String(a.id) === String(appId));
    if (idx !== -1) applicationsData[idx].status = newStatus;
  }
  renderApplications();
  showToast(`Application marked as ${formatStatus(newStatus).toLowerCase()}.`);
};

window.deleteApp = async function(appId) {
  if (!confirm('Remove this application? This cannot be undone.')) return;
  try {
    await fetch(`${API_BASE_URL}/applications/${appId}`, { method: 'DELETE' });
  } catch (e) {}
  applicationsData = applicationsData.filter(a => String(a.id) !== String(appId));
  renderApplications();
};

// ==========================================================================
// Filters live in the URL so a search can be bookmarked or shared
//   ?q=&dept=&year=&mentor=1   (directory)    ?jq=&type=   (jobs)
// ==========================================================================
const URL_FILTERS = [
  ['q', 'searchInput', 'value'],
  ['dept', 'deptFilter', 'value'],
  ['year', 'yearFilter', 'value'],
  ['mentor', 'mentorFilter', 'checked'],
  ['verified', 'verifiedFilter', 'checked'],
  ['city', 'cityFilter', 'value'],
  ['ind', 'industryFilter', 'value'],
  ['co', 'companyFilter', 'value'],
  ['skill', 'skillFilter', 'value'],
  ['vol', 'volunteerFilter', 'value'],
  ['sort', 'sortFilter', 'value'],
  ['jq', 'jobSearchInput', 'value'],
  ['type', 'jobTypeFilter', 'value'],
  ['saved', 'savedFilter', 'checked']
];
let filtersRestored = false;

function restoreFiltersFromUrl() {
  const params = new URLSearchParams(window.location.search);
  URL_FILTERS.forEach(([key, id, prop]) => {
    const el = document.getElementById(id);
    if (!el || !params.has(key)) return;
    const value = params.get(key);
    if (prop === 'checked') {
      el.checked = value === '1';
    } else if (el.tagName === 'SELECT') {
      if ([...el.options].some(o => o.value === value)) el.value = value;
    } else {
      el.value = value;
      el.dispatchEvent(new Event('input'));
    }
  });
  filtersRestored = true;
}

function syncFiltersToUrl() {
  if (!filtersRestored) return;
  const params = new URLSearchParams();
  URL_FILTERS.forEach(([key, id, prop]) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (prop === 'checked') { if (el.checked) params.set(key, '1'); return; }
    const value = String(el.value || '').trim();
    if (value && value !== 'All' && !(key === 'sort' && value === 'new')) params.set(key, value);
  });
  const query = params.toString();
  const next = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
  if (next !== window.location.pathname + window.location.search + window.location.hash) {
    history.replaceState(null, '', next);
  }
}

// ==========================================================================
// Filtering & Rendering
// ==========================================================================
function getFilteredAlumni() {
  const val = (id) => { const el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
  const words = foldText(val('searchInput')).split(/\s+/).filter(Boolean);
  const dept = val('deptFilter') || 'All';
  const year = val('yearFilter') || 'All';
  const mentorOnly = document.getElementById('mentorFilter').checked;
  const verifiedOnly = Boolean(document.getElementById('verifiedFilter') && document.getElementById('verifiedFilter').checked);
  const city = val('cityFilter') || 'All';
  const industry = val('industryFilter') || 'All';
  const company = foldText(val('companyFilter'));
  const skill = foldText(val('skillFilter'));
  const volunteer = val('volunteerFilter') || 'All';
  const sort = val('sortFilter') || 'new';

  const list = alumniData.filter(item => {
    // Every word must appear somewhere: "data istanbul" finds data scientists in Istanbul.
    if (words.length) {
      const hay = foldText([item.name, item.company, item.role, item.department, item.location, item.industry, item.bio, (item.skills || []).join(' '), item.graduationYear].join(' '));
      if (!words.every(w => hay.includes(w))) return false;
    }
    if (dept !== 'All' && item.department !== dept) return false;
    if (year !== 'All' && String(item.graduationYear) !== year) return false;
    if (mentorOnly && !item.isMentor) return false;
    if (verifiedOnly && !item.verified) return false;
    if (city !== 'All' && foldText(item.location) !== foldText(city)) return false;
    if (industry !== 'All' && foldText(item.industry) !== foldText(industry)) return false;
    if (company && !foldText(item.company).includes(company)) return false;
    if (skill && !(item.skills || []).some(s => foldText(s).includes(skill))) return false;
    const kinds = item.volunteer || [];
    if (volunteer === 'ANY' && !kinds.length) return false;
    if (volunteer !== 'All' && volunteer !== 'ANY' && !kinds.includes(volunteer)) return false;
    return true;
  });

  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'tr');
  if (sort === 'name') list.sort(byName);
  else if (sort === 'yearDesc') list.sort((a, b) => (b.graduationYear - a.graduationYear) || byName(a, b));
  else if (sort === 'yearAsc') list.sort((a, b) => (a.graduationYear - b.graduationYear) || byName(a, b));
  else if (sort === 'complete') list.sort((a, b) => (cardCompleteness(b) - cardCompleteness(a)) || byName(a, b));
  return list;
}

// Shown next to the names of members the school has verified.
const VERIFIED_MARK = '<span class="verified-mark icon-only" title="Verified graduate" aria-label="Verified graduate" role="img"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg></span>';

function renderAlumni() {
  if (!alumniLoaded) return;
  const grid = document.getElementById('alumniGrid');
  const counter = document.getElementById('resultsCount');
  const filtered = getFilteredAlumni();

  renderMentorSpotlight();
  grid.removeAttribute('aria-busy');
  counter.textContent = formatCount(filtered.length, alumniData.length, 'person', 'people');
  syncFiltersToUrl();

  if (filtered.length === 0) {
    renderMore('alumni', grid, 0);
    const role = userRole();
    if (alumniLoadFailed) {
      grid.innerHTML = emptyState("Couldn't load the directory", 'Please refresh the page in a moment.');
    } else if (alumniData.length > 0) {
      grid.innerHTML = emptyState('No one matches your filters', 'Try a different search or clear the filters.');
    } else if (!role) {
      grid.innerHTML = emptyState('Be the first graduate here', 'The directory is just getting started. Create your profile so classmates and students can find you.', { label: 'Create your profile', href: '/register' });
    } else if (role === 'ALUMNI') {
      grid.innerHTML = emptyState('Your profile can be the first', 'Add your company, role and skills so students can find you.', { label: 'Complete your profile', href: '/alumni-portal' });
    } else {
      grid.innerHTML = emptyState('No alumni yet', 'Profiles will appear here as graduates join. Know a graduate? Send them the link to this site.');
    }
    return;
  }

  const visible = pageOf('alumni', filtered);
  renderMore('alumni', grid, filtered.length);
  grid.innerHTML = visible.map(item => `
    <article class="alumni-card" role="listitem">
      <div class="card-top">
        <div class="avatar-wrapper" data-initials="${h(getInitials(item.name))}">
          ${realAvatar(item.avatar) ? `<img class="alumni-avatar" src="${escapeAttr(avatarSrc(item.avatar))}" alt="" loading="lazy">` : ''}
        </div>
        <div class="card-info">
          <h3 class="alumni-name"><a class="alumni-name-link" href="/people/${encodeURIComponent(item.id)}">${h(item.name)}</a>${item.verified ? ' ' + VERIFIED_MARK : ''}</h3>
          <div class="alumni-role">${h([item.role, item.company].filter(Boolean).join(' at '))}</div>
        </div>
      </div>

      <div class="alumni-meta">
        <span>${h(item.department)} · ${h(item.graduationYear)}</span>
        ${item.location ? `<span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
          ${h(item.location)}
        </span>` : ''}
        ${(item.volunteer || []).length ? `<span class="volunteer-tag"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>Volunteer</span>` : ''}
      </div>

      ${item.bio && item.bio !== 'New alumni profile.' ? `<p class="alumni-bio">${h(item.bio)}</p>` : ''}

      ${(item.skills || []).length ? `
      <div class="skills-list">
        ${item.skills.slice(0, 4).map(skill => `<span class="skill-tag">${h(skill)}</span>`).join('')}
        ${item.skills.length > 4 ? `<span class="skill-tag">+${item.skills.length - 4}</span>` : ''}
      </div>` : ''}

      <div class="card-footer">
        ${item.isMentor ? '<span class="mentor-status">Open to mentoring</span>' : '<span class="mentor-status mentor-status-muted">Alumni</span>'}
        ${isOwnProfile(item) ? '<span class="mentor-status mentor-status-muted">Your profile</span>' : `<button class="btn btn-secondary btn-sm" data-onclick="openContactModal" data-args="[${h(JSON.stringify(String(item.id)))}]">${item.isMentor ? 'Ask for advice' : 'Message'}</button>`}
      </div>
    </article>
  `).join('');

  grid.querySelectorAll('.alumni-avatar').forEach(image => {
    image.addEventListener('error', () => image.remove(), { once: true });
  });
}

function formatCount(shown, total, singular, plural) {
  const word = total === 1 ? singular : plural;
  return shown === total ? `${total} ${word}` : `${shown} of ${total} ${word}`;
}

function formatStatus(status = 'PENDING') {
  const s = String(status).toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function getInitials(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0].toUpperCase())
    .join('') || 'A';
}

function renderMentorSpotlight() {
  const mentor = alumniData.find(item => item.isMentor);
  const avatar = document.getElementById('spotlightAvatar');
  const name = document.getElementById('spotlightName');
  const role = document.getElementById('spotlightRole');
  const meta = document.getElementById('spotlightMeta');
  if (!avatar || !name || !role || !meta) return;

  const card = avatar.closest('.mentor-feature');
  if (card) card.hidden = !mentor;
  const invite = document.getElementById('heroInviteCard');
  if (invite) {
    invite.hidden = Boolean(mentor) || alumniLoadFailed;
    const role = userRole();
    const cta = document.getElementById('heroInviteCta');
    const text = document.getElementById('heroInviteText');
    if (cta && text) {
      if (role === 'ALUMNI') {
        text.textContent = 'Turn on "Open to mentoring" in your dashboard and you will be featured here for students.';
        cta.textContent = 'Become a mentor'; cta.href = '/alumni-portal';
      } else if (role) {
        text.textContent = 'Mentors will appear here as graduates join. You can already browse jobs shared by alumni.';
        cta.textContent = 'Browse jobs'; cta.href = '/#jobs';
      } else {
        text.textContent = 'Graduates can create a profile in a minute and offer advice to students from their department.';
        cta.textContent = 'Join as alumni'; cta.href = '/register';
      }
    }
  }

  if (!mentor) {
    avatar.removeAttribute('src');
    avatar.alt = '';
    avatar.classList.add('image-unavailable');
    avatar.parentElement.dataset.initials = 'AS';
    name.textContent = 'Alumni mentors';
    role.textContent = 'Graduates who volunteer to help students.';
    meta.textContent = 'Mentorship';
    return;
  }

  avatar.classList.remove('image-unavailable');
  avatar.parentElement.dataset.initials = getInitials(mentor.name);
  avatar.onerror = () => avatar.classList.add('image-unavailable');
  if (realAvatar(mentor.avatar)) avatar.src = avatarSrc(mentor.avatar); else { avatar.removeAttribute('src'); avatar.classList.add('image-unavailable'); }
  avatar.alt = '';
  name.textContent = mentor.name;
  role.textContent = [mentor.role, mentor.company].filter(Boolean).join(' at ');
  meta.textContent = `${mentor.department} · Class of ${mentor.graduationYear}`;
}

function exploreMentors() {
  const directoryTab = document.querySelector('.tab-btn[data-tab="directory"]');
  if (directoryTab && !directoryTab.classList.contains('active')) directoryTab.click();
  const mentorFilter = document.getElementById('mentorFilter');
  if (mentorFilter) {
    mentorFilter.checked = true;
    renderAlumni();
  }
  document.getElementById('tab-directory')?.scrollIntoView({ block: 'start' });
}

function isAdminUser() {
  const user = getCurrentUser();
  return Boolean(user && String(user.role).toUpperCase() === 'ADMIN');
}
function isOwnJob(job) {
  const user = getCurrentUser();
  return Boolean(user && job && job.userId && String(job.userId) === String(user.id));
}
function canManageJob(job) {
  return isAdminUser() || isOwnJob(job);
}
function isOwnApplication(app) {
  const user = getCurrentUser();
  return Boolean(user && app && String(app.userId) === String(user.id));
}

function isOwnProfile(item) {
  const user = getCurrentUser();
  return Boolean(user && item.userId && String(item.userId) === String(user.id));
}

window.openContactModal = function(alumniId) {
  const user = getCurrentUser();
  if (!user) {
    window.location.href = '/login?next=' + encodeURIComponent('/');
    return;
  }
  const person = alumniData.find(a => String(a.id) === String(alumniId));
  if (!person) return;
  document.getElementById('contactAlumniId').value = person.id;
  document.getElementById('contactModalTitle').textContent = person.isMentor ? `Ask ${person.name} for advice` : `Message ${person.name}`;
  document.getElementById('contactModalSubtitle').textContent = `${person.name} will get your name and email (${user.email}) so they can reply.`;
  document.getElementById('contactError').hidden = true;
  document.getElementById('contactModalOverlay').classList.add('open');
  setTimeout(() => document.getElementById('contactMessage').focus(), 50);
};

function closeContactModal() {
  document.getElementById('contactModalOverlay').classList.remove('open');
}

function setupContactModal() {
  const form = document.getElementById('contactForm');
  if (!form) return;
  const textarea = document.getElementById('contactMessage');
  const counter = document.getElementById('contactCount');
  const errorEl = document.getElementById('contactError');
  const sendBtn = document.getElementById('sendContactBtn');
  textarea.addEventListener('input', () => { counter.textContent = textarea.value.length; });
  document.getElementById('closeContactModalBtn').addEventListener('click', closeContactModal);
  document.getElementById('cancelContactModalBtn').addEventListener('click', closeContactModal);
  document.getElementById('contactModalOverlay').addEventListener('click', (e) => {
    if (e.target.id === 'contactModalOverlay') closeContactModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.getElementById('contactModalOverlay').classList.contains('open')) closeContactModal();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = textarea.value.trim();
    if (message.length < 10) {
      errorEl.textContent = 'Please write at least 10 characters.';
      errorEl.hidden = false;
      return;
    }
    errorEl.hidden = true;
    sendBtn.disabled = true;
    sendBtn.textContent = 'Sending…';
    try {
      const id = document.getElementById('contactAlumniId').value;
      const res = await fetch(`${API_BASE_URL}/alumni/${encodeURIComponent(id)}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'The message could not be sent.');
      form.reset();
      counter.textContent = '0';
      closeContactModal();
      showToast((data.message || 'Message sent.') + ' Replies appear in Messages.');
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send message';
    }
  });
}

function showToast(text, type = 'success') {
  let toast = document.getElementById('appToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'appToast';
    toast.className = 'app-toast';
    toast.setAttribute('role', 'status');
    document.body.appendChild(toast);
  }
  toast.textContent = text;
  toast.classList.toggle('error', type === 'error');
  toast.classList.add('visible');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('visible'), 3500);
}

// ==========================================================================
// Event Listeners & UI Binding
// ==========================================================================
function setupEventListeners() {
  document.getElementById('exploreMentorsBtn')?.addEventListener('click', exploreMentors);
  document.getElementById('spotlightExploreBtn')?.addEventListener('click', exploreMentors);
  document.getElementById('heroJobsBtn')?.addEventListener('click', () => {
    document.getElementById('nav-jobs')?.click();
    document.getElementById('tab-jobs')?.scrollIntoView({ block: 'start' });
  });

  // Search input & clear
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');

  searchInput.addEventListener('input', () => {
    clearSearchBtn.style.display = searchInput.value.length > 0 ? 'block' : 'none';
    renderAlumni();
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearSearchBtn.style.display = 'none';
    renderAlumni();
  });

  // Dropdowns & Checkboxes
  document.getElementById('deptFilter').addEventListener('change', renderAlumni);
  document.getElementById('yearFilter').addEventListener('change', renderAlumni);
  document.getElementById('mentorFilter').addEventListener('change', renderAlumni);
  const verifiedFilter = document.getElementById('verifiedFilter');
  if (verifiedFilter) verifiedFilter.addEventListener('change', renderAlumni);

  // More filters: city, industry, company, skill, volunteering, sort order
  const moreBtn = document.getElementById('moreFiltersBtn');
  const morePanel = document.getElementById('moreFilters');
  if (moreBtn && morePanel) {
    moreBtn.addEventListener('click', () => {
      morePanel.hidden = !morePanel.hidden;
      moreBtn.setAttribute('aria-expanded', String(!morePanel.hidden));
      updateMoreFiltersCount.opened = true;
      if (!morePanel.hidden) document.getElementById('cityFilter')?.focus();
    });
    MORE_FILTERS.forEach(([id]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { updateMoreFiltersCount(); renderAlumni(); });
    });
    document.getElementById('clearFiltersBtn')?.addEventListener('click', () => {
      MORE_FILTERS.forEach(([id, empty]) => { const el = document.getElementById(id); if (el) el.value = empty; });
      ['deptFilter', 'yearFilter'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = 'All'; });
      ['mentorFilter', 'verifiedFilter'].forEach((id) => { const el = document.getElementById(id); if (el) el.checked = false; });
      searchInput.value = '';
      clearSearchBtn.style.display = 'none';
      updateMoreFiltersCount();
      renderAlumni();
    });
  }

  // Job Filter Listeners
  const jobSearchInput = document.getElementById('jobSearchInput');
  const clearJobSearchBtn = document.getElementById('clearJobSearchBtn');
  if (jobSearchInput) {
    jobSearchInput.addEventListener('input', () => {
      if (clearJobSearchBtn) clearJobSearchBtn.style.display = jobSearchInput.value.length > 0 ? 'block' : 'none';
      renderJobs();
    });
  }
  if (clearJobSearchBtn) {
    clearJobSearchBtn.addEventListener('click', () => {
      if (jobSearchInput) jobSearchInput.value = '';
      clearJobSearchBtn.style.display = 'none';
      renderJobs();
    });
  }
  document.getElementById('jobTypeFilter')?.addEventListener('change', renderJobs);
  document.getElementById('savedFilter')?.addEventListener('change', renderJobs);
  document.getElementById('jobsList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-save-job]');
    if (btn) { e.preventDefault(); toggleSavedJob(btn.dataset.saveJob, btn); }
  });
  document.getElementById('jobStatusFilter')?.addEventListener('change', renderJobs);

  // Application Filter Listeners
  const appSearchInput = document.getElementById('appSearchInput');
  const clearAppSearchBtn = document.getElementById('clearAppSearchBtn');
  if (appSearchInput) {
    appSearchInput.addEventListener('input', () => {
      if (clearAppSearchBtn) clearAppSearchBtn.style.display = appSearchInput.value.length > 0 ? 'block' : 'none';
      renderApplications();
    });
  }
  if (clearAppSearchBtn) {
    clearAppSearchBtn.addEventListener('click', () => {
      if (appSearchInput) appSearchInput.value = '';
      clearAppSearchBtn.style.display = 'none';
      renderApplications();
    });
  }
  document.getElementById('appStatusFilter')?.addEventListener('change', renderApplications);
  document.getElementById('appJobSelectFilter')?.addEventListener('change', renderApplications);

  // Tabs switching
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.querySelectorAll('.tab-btn').forEach(b => b.removeAttribute('aria-current'));

      btn.classList.add('active');
      btn.setAttribute('aria-current', 'page');
      const targetId = `tab-${btn.dataset.tab}`;
      const targetContent = document.getElementById(targetId);
      document.querySelectorAll('.tab-content').forEach(content => content.setAttribute('aria-hidden', 'true'));
      if (targetContent) {
        targetContent.classList.add('active');
        targetContent.setAttribute('aria-hidden', 'false');
      }

      if (btn.dataset.tab === 'jobs') loadJobs();
      if (btn.dataset.tab === 'applications') loadApplications();

      const hash = btn.dataset.tab === 'directory' ? '' : '#' + btn.dataset.tab;
      if (window.location.hash !== hash) history.replaceState(null, '', window.location.pathname + hash);
    });
  });

  // Deep links such as /#jobs open the matching tab.
  const openTabFromHash = () => {
    const name = window.location.hash.replace('#', '');
    const btn = name && document.querySelector(`.tab-btn[data-tab="${CSS.escape(name)}"]`);
    if (btn && !btn.hidden && btn.style.display !== 'none') btn.click();
  };
  window.addEventListener('hashchange', openTabFromHash);
  openTabFromHash();

  // Alumni Modal Handlers
  const modal = document.getElementById('addModalOverlay');
  const openBtn = document.getElementById('openModalBtn');
  const closeBtn = document.getElementById('closeModalBtn');
  const cancelBtn = document.getElementById('cancelModalBtn');

  const openModal = () => modal?.classList.add('open');
  const closeModal = () => modal?.classList.remove('open');

  openBtn?.addEventListener('click', openModal);
  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  // Post Job Modal Handlers
  const jobModal = document.getElementById('addJobModalOverlay');
  const openJobBtn = document.getElementById('openAddJobModalBtn');
  const closeJobBtn = document.getElementById('closeJobModalBtn');
  const cancelJobBtn = document.getElementById('cancelJobModalBtn');

  const openJobModal = () => jobModal?.classList.add('open');
  const closeJobModal = () => jobModal?.classList.remove('open');

  openJobBtn?.addEventListener('click', openJobModal);
  closeJobBtn?.addEventListener('click', closeJobModal);
  cancelJobBtn?.addEventListener('click', closeJobModal);
  jobModal?.addEventListener('click', (e) => {
    if (e.target === jobModal) closeJobModal();
  });

  // Apply Modal Handlers
  const applyModal = document.getElementById('applyModalOverlay');
  const openApplyBtn = document.getElementById('openDirectApplyModalBtn');
  const closeApplyBtn = document.getElementById('closeApplyModalBtn');
  const cancelApplyBtn = document.getElementById('cancelApplyModalBtn');

  openApplyBtn?.addEventListener('click', () => window.openApplyModal());
  closeApplyBtn?.addEventListener('click', () => applyModal?.classList.remove('open'));
  cancelApplyBtn?.addEventListener('click', () => applyModal?.classList.remove('open'));
  applyModal?.addEventListener('click', (e) => {
    if (e.target === applyModal) applyModal?.classList.remove('open');
  });

  // View Applicants Modal Handlers
  const jobAppsModal = document.getElementById('viewJobAppsModalOverlay');
  const closeJobAppsBtn = document.getElementById('closeJobAppsModalBtn');
  const closeJobAppsFooterBtn = document.getElementById('closeJobAppsFooterBtn');

  closeJobAppsBtn?.addEventListener('click', () => jobAppsModal?.classList.remove('open'));
  closeJobAppsFooterBtn?.addEventListener('click', () => jobAppsModal?.classList.remove('open'));
  jobAppsModal?.addEventListener('click', (e) => {
    if (e.target === jobAppsModal) jobAppsModal?.classList.remove('open');
  });

  // Alumni Form Submission
  const form = document.getElementById('alumniForm');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newProfile = {
      name: document.getElementById('formName').value.trim(),
      graduationYear: parseInt(document.getElementById('formYear').value, 10),
      department: document.getElementById('formDept').value,
      company: document.getElementById('formCompany').value.trim(),
      role: document.getElementById('formRole').value.trim(),
      location: document.getElementById('formLocation').value.trim(),
      skills: document.getElementById('formSkills').value.split(',').map(s => s.trim()).filter(Boolean),
      bio: document.getElementById('formBio').value.trim(),
      isMentor: document.getElementById('formIsMentor').checked
    };

    try {
      const res = await fetch(`${API_BASE_URL}/alumni`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProfile)
      });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(saved.error || saved.message || `HTTP ${res.status}`);
      alumniData.unshift(saved.profile || saved.alumni || saved);
    } catch (err) {
      showToast(`The profile could not be saved. ${err.message}`, 'error');
      return;
    }

    form.reset();
    closeModal();
    renderAlumni();
    showToast(`${newProfile.name} was added to the directory.`);
  });

  // Job Form Submission
  const jobForm = document.getElementById('jobForm');
  jobForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newJob = {
      title: document.getElementById('jobFormTitle').value.trim(),
      company: document.getElementById('jobFormCompany').value.trim(),
      location: document.getElementById('jobFormLocation').value.trim() || 'Remote',
      type: document.getElementById('jobFormType').value,
      salaryRange: document.getElementById('jobFormSalary').value.trim(),
      contactEmail: document.getElementById('jobFormEmail').value.trim(),
      postedBy: document.getElementById('jobFormPostedBy').value.trim(),
      deadline: document.getElementById('jobFormDeadline').value || null,
      requirements: document.getElementById('jobFormRequirements').value.split(',').map(s => s.trim()).filter(Boolean),
      description: document.getElementById('jobFormDescription').value.trim(),
      status: 'ACTIVE'
    };

    try {
      const res = await fetch(`${API_BASE_URL}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newJob)
      });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(saved.error || saved.message || `HTTP ${res.status}`);
      if (saved.held) {
        // The content filter held it: an admin publishes it after a look.
        jobForm.reset();
        closeJobModal();
        showToast(saved.message);
        return;
      }
      jobsData.unshift(saved.job || saved);
    } catch (err) {
      showToast(`The job could not be posted. ${err.message}`, 'error');
      return;
    }

    jobForm.reset();
    closeJobModal();
    updateJobDropdowns();
    renderJobs();
    showToast(`"${newJob.title}" was posted.`);
  });

  // Application Form Submission
  const applicationForm = document.getElementById('applicationForm');
  applicationForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const explicitJobId = document.getElementById('appTargetJobId').value;
    const selectedJobId = document.getElementById('appFormJobSelect').value;
    const finalJobId = explicitJobId || selectedJobId;
    const currentUser = getCurrentUser();
    if (!currentUser) {
      window.location.href = '/login';
      return;
    }

    const newApp = {
      jobId: finalJobId,
      applicantName: document.getElementById('appFormName').value.trim(),
      applicantEmail: document.getElementById('appFormEmail').value.trim(),
      userId: String(currentUser.id),
      resumeUrl: document.getElementById('appFormResume').value.trim(),
      coverLetter: document.getElementById('appFormCoverLetter').value.trim(),
      status: 'PENDING'
    };

    try {
      const res = await fetch(`${API_BASE_URL}/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newApp)
      });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(saved.error || saved.message || `HTTP ${res.status}`);
      applicationsData.unshift(saved.application || saved);
    } catch (err) {
      showToast(`Your application could not be submitted. ${err.message}`, 'error');
      return;
    }

    applicationForm.reset();
    document.getElementById('appTargetJobId').value = '';
    applyModal?.classList.remove('open');
    renderApplications();
    showToast('Your application was submitted.');
  });
}

// ==========================================================================
// Session / Auth State Management (Login & Logout)
// ==========================================================================
function renderAuthNavState() {
  if (window.AlumniNav && typeof window.AlumniNav.refresh === 'function') {
    window.AlumniNav.refresh();
    return;
  }

  const loginLink = document.getElementById('navLoginLink');
  const registerLink = document.getElementById('navRegisterLink');
  const authGroup = document.getElementById('navAuthGroup');
  const userBadge = document.getElementById('navUserBadge');

  let user = null;
  try {
    const raw = localStorage.getItem('alumni_auth_user');
    user = raw ? JSON.parse(raw) : null;
  } catch (e) {
    user = null;
  }

  if (user && user.name) {
    if (loginLink) loginLink.style.display = 'none';
    if (registerLink) registerLink.style.display = 'none';
    if (authGroup) authGroup.style.display = 'inline-flex';
    if (userBadge) userBadge.textContent = `${user.name} (${user.role || 'STUDENT'})`;
  } else {
    if (loginLink) loginLink.style.display = '';
    if (registerLink) registerLink.style.display = '';
    if (authGroup) authGroup.style.display = 'none';
    if (userBadge) userBadge.textContent = '';
  }
}

function initAuthSession() {
  renderAuthNavState();
  const logoutBtn = document.getElementById('navLogoutBtn');
  if (!logoutBtn) return;

  logoutBtn.addEventListener('click', async () => {
    const token = localStorage.getItem('alumni_auth_token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      await fetch(`${API_BASE_URL}/logout`, { method: 'POST', headers });
    } catch (e) {
      // Ignore network errors when clearing client session
    }
    localStorage.removeItem('alumni_auth_user');
    localStorage.removeItem('alumni_auth_token');
    renderAuthNavState();
  });
}

// Initialize on DOM load
document.addEventListener('DOMContentLoaded', () => {
  const footerYear = document.getElementById('footerYear');
  if (footerYear) footerYear.textContent = new Date().getFullYear();
  initTheme();
  initAuthSession();
  setupEventListeners();
  setupContactModal();
  restoreFiltersFromUrl();
  loadAlumni();
  loadJobs();
  loadSavedJobs();
  loadJobRecommendations();
  loadApplications();
  loadStats();
  checkBackendHealth();
  setInterval(checkBackendHealth, 10000);
});
