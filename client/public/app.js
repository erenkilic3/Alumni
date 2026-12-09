// ==========================================================================
// Alumni Tracking System - Frontend Client Logic
// ==========================================================================

const IS_LOCAL_CLIENT_DEV =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port === '3000';
const API_BASE_URL = IS_LOCAL_CLIENT_DEV ? 'http://localhost:5001/api' : '/api';

// Fallback seed data in case API server is starting up
const fallbackAlumni = [
  {
    id: "1",
    name: "Hakan Tosun",
    graduationYear: 2021,
    department: "Computer Engineering",
    company: "Google",
    role: "Senior Software Engineer",
    location: "Zurich, Switzerland",
    industry: "Technology",
    skills: ["Go", "Kubernetes", "Distributed Systems", "Cloud"],
    avatar: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&auto=format&fit=crop&q=80",
    isMentor: true,
    bio: "Graduated with honors in 2021. Open for student mentorship in cloud infrastructure."
  },
  {
    id: "2",
    name: "Mehmet Raşid FamousHand",
    graduationYear: 2019,
    department: "Industrial Engineering",
    company: "Amazon",
    role: "Lead Product Manager",
    location: "Çorum",
    industry: "E-Commerce",
    skills: ["Product Strategy", "Agile", "Data Analytics", "UX"],
    avatar: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80",
    isMentor: true,
    bio: "Passionate about building customer-centric products. Mentor for tech career transitions."
  },
  {
    id: "3",
    name: "Erenk3",
    graduationYear: 2023,
    department: "Software Engineering",
    company: "Spotify",
    role: "Full Stack Engineer",
    location: "Stockholm, Sweden",
    industry: "Streaming & Media",
    skills: ["TypeScript", "Node.js", "React", "PostgreSQL"],
    avatar: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80",
    isMentor: false,
    bio: "Building audio discovery features. Alumni representative for Nordic region."
  },
  {
    id: "4",
    name: "Emre Çelik",
    graduationYear: 2018,
    department: "Electrical & Electronics Engineering",
    company: "Tesla",
    role: "Autopilot Firmware Engineer",
    location: "Berlin, Germany",
    industry: "Automotive & AI",
    skills: ["C++", "Embedded Systems", "Robotics", "Computer Vision"],
    avatar: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80",
    isMentor: true,
    bio: "Working on automotive autonomy. Happy to connect with junior engineers."
  },
  {
    id: "5",
    name: "Selin Öztürk",
    graduationYear: 2022,
    department: "Business Administration",
    company: "McKinsey & Company",
    role: "Associate Consultant",
    location: "Istanbul, Turkey",
    industry: "Management Consulting",
    skills: ["Financial Modeling", "Corporate Strategy", "Market Research"],
    avatar: "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=150&auto=format&fit=crop&q=80",
    isMentor: false,
    bio: "Consulting for energy and sustainability sectors."
  }
];

const fallbackJobs = [
  {
    id: "job-1",
    title: "Junior Backend Developer (Node.js / PostgreSQL)",
    company: "Peak Tech",
    location: "Remote / Istanbul",
    type: "Full-Time",
    description: "We are seeking a junior backend engineer to join our high-growth platform team working on scalable REST APIs and PostgreSQL databases.",
    requirements: ["Node.js", "PostgreSQL", "Express", "Docker", "Git"],
    salaryRange: "$40,000 - $55,000",
    contactEmail: "careers@peaktech.example.com",
    postedBy: "Burak Demir",
    status: "ACTIVE",
    deadline: "2026-10-15"
  },
  {
    id: "job-2",
    title: "Data Science Intern",
    company: "FinAnalytica",
    location: "Hybrid (Ankara)",
    type: "Internship",
    description: "Join our financial analytics lab to assist senior data scientists in predictive modeling, statistical reporting, and dashboard creation.",
    requirements: ["Python", "Pandas", "SQL", "Data Visualization", "Machine Learning Basics"],
    salaryRange: "Paid Internship",
    contactEmail: "interns@finanalytica.example.com",
    postedBy: "Selin Öztürk",
    status: "ACTIVE",
    deadline: "2026-11-01"
  }
];

const fallbackApplications = [
  {
    id: "app-1",
    jobId: "job-1",
    userId: "3",
    applicantName: "Burak Demir",
    applicantEmail: "burak.demir@peak.com",
    resumeUrl: "https://storage.alumni.edu/resumes/burak_demir_cv.pdf",
    coverLetter: "I have 2 years of experience with Node.js and PostgreSQL. Excited to apply for the Junior Backend role.",
    status: "REVIEWING",
    createdAt: "2026-10-10T12:00:00.000Z"
  },
  {
    id: "app-2",
    jobId: "job-2",
    userId: "5",
    applicantName: "Fatma Kaya",
    applicantEmail: "fatma@alumni.edu",
    resumeUrl: "https://storage.alumni.edu/resumes/fatma_kaya_portfolio.pdf",
    coverLetter: "Eager to contribute to predictive data models and statistical research dashboards.",
    status: "PENDING",
    createdAt: "2026-10-12T14:30:00.000Z"
  }
];

let alumniData = [...fallbackAlumni];
let jobsData = [...fallbackJobs];
let applicationsData = [...fallbackApplications];
let activeTab = 'directory';

// ==========================================================================
// Theme Management (Dark / Light Mode)
// ==========================================================================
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
async function loadAlumni() {
  try {
    const res = await fetch(`${API_BASE_URL}/alumni`);
    if (res.ok) {
      const data = await res.json();
      if (data.alumni && data.alumni.length > 0) {
        alumniData = data.alumni;
      }
    }
  } catch (e) {
    console.warn('Backend API not responding yet, showing interactive local state.');
  }
  renderAlumni();
}

async function loadStats() {
  try {
    const res = await fetch(`${API_BASE_URL}/stats`);
    if (res.ok) {
      const stats = await res.json();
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
  updateJobDropdowns();
  renderJobs();
}

function updateJobDropdowns() {
  const appJobFilter = document.getElementById('appJobSelectFilter');
  const appFormJobSelect = document.getElementById('appFormJobSelect');

  if (appJobFilter) {
    const currentVal = appJobFilter.value;
    appJobFilter.innerHTML = '<option value="All">All Jobs</option>' +
      jobsData.map(j => `<option value="${j.id}">${j.title} (${j.company})</option>`).join('');
    if (currentVal) appJobFilter.value = currentVal;
  }

  if (appFormJobSelect) {
    appFormJobSelect.innerHTML = jobsData.map(j =>
      `<option value="${j.id}">${j.title} — ${j.company} [${j.type}]</option>`
    ).join('');
  }
}

function getFilteredJobs() {
  const search = (document.getElementById('jobSearchInput')?.value || '').trim().toLowerCase();
  const type = document.getElementById('jobTypeFilter')?.value || 'All';
  const status = document.getElementById('jobStatusFilter')?.value || 'All';

  return jobsData.filter(j => {
    const matchesSearch = !search ||
      j.title.toLowerCase().includes(search) ||
      j.company.toLowerCase().includes(search) ||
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

  const filtered = getFilteredJobs();
  if (counter) counter.textContent = formatCount(filtered.length, jobsData.length, 'job', 'jobs');

  if (filtered.length === 0) {
    jobsList.innerHTML = `
      <div class="empty-state">
        <h3>No jobs match your filters</h3>
        <p>Try a different search or clear the filters.</p>
      </div>
    `;
    return;
  }

  jobsList.innerHTML = filtered.map(job => {
    const reqs = Array.isArray(job.requirements) ? job.requirements : [];
    const statusClass = (job.status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 'status-active' : 'status-closed';

    return `
      <article class="job-card" data-job-id="${job.id}">
        <div class="job-card-header">
          <div class="job-title-group">
            <h3>${job.title}</h3>
            <div class="job-company-badge">${job.company} · ${job.location || 'Remote'}</div>
          </div>
          <div class="job-badges">
            <span class="type-pill">${job.type || 'Full-Time'}</span>
            <span class="status-pill-badge ${statusClass}">${statusClass === 'status-active' ? 'Open' : 'Closed'}</span>
          </div>
        </div>

        ${(job.salaryRange || job.deadline || job.contactEmail) ? `
        <div class="job-meta-grid">
          ${job.salaryRange ? `<span class="job-meta-item">${job.salaryRange}</span>` : ''}
          ${job.deadline ? `<span class="job-meta-item">Apply by ${job.deadline}</span>` : ''}
          ${job.contactEmail ? `<span class="job-meta-item">${job.contactEmail}</span>` : ''}
        </div>` : '<div style="height:12px"></div>'}

        ${job.description ? `<p class="job-description">${job.description}</p>` : ''}

        ${reqs.length ? `
          <div class="job-requirements-list">
            ${reqs.map(r => `<span class="req-tag">${r}</span>`).join('')}
          </div>
        ` : ''}

        <div class="job-card-footer">
          <div class="job-poster-info">
            Posted by <strong>${job.postedBy || 'AlumniSphere'}</strong>
          </div>
          <div class="job-card-actions">
            <button class="btn btn-outline btn-sm" onclick="window.openJobAppsModal('${job.id}')">Applicants</button>
            <button class="btn btn-primary btn-sm" onclick="window.openApplyModal('${job.id}')">Apply</button>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// --------------------------------------------------------------------------
// Applications Hub Engine
// --------------------------------------------------------------------------
async function loadApplications() {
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

  const filtered = getFilteredApplications();
  if (counter) counter.textContent = formatCount(filtered.length, applicationsData.length, 'application', 'applications');

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <h3>No applications</h3>
        <p>Nothing matches the current filters.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = filtered.map(app => {
    const job = jobsData.find(j => String(j.id) === String(app.jobId));
    const jobTitle = job ? `${job.title} (${job.company})` : `Job #${app.jobId}`;
    const statusKey = (app.status || 'PENDING').toLowerCase();

    return `
      <article class="application-card" data-app-id="${app.id}">
        <div class="app-card-header">
          <div class="applicant-info">
            <h4>${app.applicantName}</h4>
            <div class="applicant-email">
              ${app.applicantEmail}
            </div>
          </div>
          <div class="application-meta">
            <span class="app-target-job">${jobTitle}</span>
            <span class="app-status-badge status-badge-${statusKey}">${formatStatus(app.status)}</span>
          </div>
        </div>

        ${app.coverLetter ? `
          <div class="app-cover-letter">${app.coverLetter}</div>
        ` : ''}

        <div class="app-card-footer">
          <div class="app-links">
            ${app.resumeUrl ? `
              <a href="${app.resumeUrl}" target="_blank" rel="noopener noreferrer" class="resume-btn-link">Resume</a>
            ` : '<span class="no-resume">No resume</span>'}
            <span class="app-submitted">Submitted ${new Date(app.createdAt).toLocaleDateString()}</span>
          </div>

          <div class="app-action-buttons">
            <button class="btn-tag" onclick="window.updateAppStatus('${app.id}', 'REVIEWING')">Reviewing</button>
            <button class="btn-tag" onclick="window.updateAppStatus('${app.id}', 'SHORTLISTED')">Shortlist</button>
            <button class="btn-tag btn-tag-accept" onclick="window.updateAppStatus('${app.id}', 'ACCEPTED')">Accept</button>
            <button class="btn-tag btn-tag-reject" onclick="window.updateAppStatus('${app.id}', 'REJECTED')">Reject</button>
            <button class="btn-tag btn-tag-danger" onclick="window.deleteApp('${app.id}')">Delete</button>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// --------------------------------------------------------------------------
// Window Application Actions
// --------------------------------------------------------------------------
window.openApplyModal = function(jobId = null) {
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
      title.textContent = `Apply for: ${job.title}`;
      subtitle.textContent = `Hiring at ${job.company} • ${job.location || 'Remote'}`;
    }
  } else {
    targetInput.value = '';
    title.textContent = 'Submit Job Application';
    subtitle.textContent = 'Choose an active opening and submit your qualifications';
  }

  modal.classList.add('open');
};

window.openJobAppsModal = async function(jobId) {
  const modal = document.getElementById('viewJobAppsModalOverlay');
  const title = document.getElementById('jobAppsModalJobTitle');
  const sub = document.getElementById('jobAppsModalJobSub');
  const container = document.getElementById('jobSpecificAppsList');

  const job = jobsData.find(j => String(j.id) === String(jobId));
  const jobName = job ? `${job.title} (${job.company})` : `Job #${jobId}`;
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
            <h4>${app.applicantName}</h4>
            <div class="candidate-email">${app.applicantEmail}</div>
          </div>
          <span class="app-status-badge status-badge-${(app.status || 'PENDING').toLowerCase()}">${formatStatus(app.status)}</span>
        </div>

        ${app.coverLetter ? `
          <div class="app-cover-letter">${app.coverLetter}</div>
        ` : ''}

        <div class="candidate-footer">
          ${app.resumeUrl ? `<a href="${app.resumeUrl}" target="_blank" rel="noopener noreferrer" class="resume-btn-link">Resume</a>` : '<span class="no-resume">No resume</span>'}
          <div class="app-action-buttons">
            <button class="btn-tag" onclick="window.updateAppStatus('${app.id}', 'REVIEWING')">Review</button>
            <button class="btn-tag" onclick="window.updateAppStatus('${app.id}', 'SHORTLISTED')">Shortlist</button>
            <button class="btn-tag btn-tag-accept" onclick="window.updateAppStatus('${app.id}', 'ACCEPTED')">Accept</button>
            <button class="btn-tag btn-tag-reject" onclick="window.updateAppStatus('${app.id}', 'REJECTED')">Reject</button>
          </div>
        </div>
      </div>
    `).join('');
  } catch (err) {
    container.innerHTML = `<div class="request-error" role="alert">Couldn't load applications. ${err.message}</div>`;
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
  alert(`Application status updated to: ${newStatus}`);
};

window.deleteApp = async function(appId) {
  if (!confirm('Are you sure you want to withdraw/delete this application?')) return;
  try {
    await fetch(`${API_BASE_URL}/applications/${appId}`, { method: 'DELETE' });
  } catch (e) {}
  applicationsData = applicationsData.filter(a => String(a.id) !== String(appId));
  renderApplications();
};

// ==========================================================================
// Filtering & Rendering
// ==========================================================================
function getFilteredAlumni() {
  const search = document.getElementById('searchInput').value.trim().toLowerCase();
  const dept = document.getElementById('deptFilter').value;
  const year = document.getElementById('yearFilter').value;
  const mentorOnly = document.getElementById('mentorFilter').checked;

  return alumniData.filter(item => {
    const matchesSearch = !search ||
      item.name.toLowerCase().includes(search) ||
      item.company.toLowerCase().includes(search) ||
      item.role.toLowerCase().includes(search) ||
      item.department.toLowerCase().includes(search) ||
      (item.skills && item.skills.some(s => s.toLowerCase().includes(search)));

    const matchesDept = dept === 'All' || item.department === dept;
    const matchesYear = year === 'All' || item.graduationYear.toString() === year;
    const matchesMentor = !mentorOnly || item.isMentor;

    return matchesSearch && matchesDept && matchesYear && matchesMentor;
  });
}

function renderAlumni() {
  const grid = document.getElementById('alumniGrid');
  const counter = document.getElementById('resultsCount');
  const filtered = getFilteredAlumni();

  renderMentorSpotlight();
  counter.textContent = formatCount(filtered.length, alumniData.length, 'person', 'people');

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" role="status">
        <h3>No one matches your filters</h3>
        <p>Try a different search or clear the filters.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(item => `
    <article class="alumni-card" role="listitem">
      <div class="card-top">
        <div class="avatar-wrapper" data-initials="${getInitials(item.name)}">
          ${item.avatar ? `<img class="alumni-avatar" src="${item.avatar}" alt="" loading="lazy">` : ''}
        </div>
        <div class="card-info">
          <h3 class="alumni-name">${item.name}</h3>
          <div class="alumni-role">${[item.role, item.company].filter(Boolean).join(' at ')}</div>
        </div>
      </div>

      <div class="alumni-meta">
        <span>${item.department} · ${item.graduationYear}</span>
        <span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
          ${item.location || 'Remote'}
        </span>
      </div>

      ${item.bio ? `<p class="alumni-bio">${item.bio}</p>` : ''}

      ${(item.skills || []).length ? `
      <div class="skills-list">
        ${item.skills.slice(0, 4).map(skill => `<span class="skill-tag">${skill}</span>`).join('')}
        ${item.skills.length > 4 ? `<span class="skill-tag">+${item.skills.length - 4}</span>` : ''}
      </div>` : ''}

      <div class="card-footer">
        ${item.isMentor ? '<span class="mentor-status">Open to mentoring</span>' : '<span class="mentor-status mentor-status-muted">Alumni</span>'}
        <button class="btn btn-secondary btn-sm" onclick="connectWithAlumni('${item.name}')">${item.isMentor ? 'Ask for advice' : 'Connect'}</button>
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
  if (mentor.avatar) avatar.src = mentor.avatar; else { avatar.removeAttribute('src'); avatar.classList.add('image-unavailable'); }
  avatar.alt = '';
  name.textContent = mentor.name;
  role.textContent = `${mentor.role} at ${mentor.company}`;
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

window.connectWithAlumni = function(name) {
  alert(`Request sent to ${name}.`);
};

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
    });
  });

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
      company: document.getElementById('formCompany').value.trim() || 'Independent',
      role: document.getElementById('formRole').value.trim() || 'Alumni Specialist',
      location: document.getElementById('formLocation').value.trim() || 'Global',
      skills: document.getElementById('formSkills').value.split(',').map(s => s.trim()).filter(Boolean),
      bio: document.getElementById('formBio').value.trim(),
      isMentor: document.getElementById('formIsMentor').checked,
      avatar: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80"
    };

    try {
      const res = await fetch(`${API_BASE_URL}/alumni`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProfile)
      });
      if (res.ok) {
        const saved = await res.json();
        alumniData.unshift(saved.profile);
      } else {
        alumniData.unshift({ id: Date.now().toString(), ...newProfile });
      }
    } catch (err) {
      alumniData.unshift({ id: Date.now().toString(), ...newProfile });
    }

    form.reset();
    closeModal();
    renderAlumni();
    alert(`${newProfile.name} was added to the alumni network.`);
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
      postedBy: document.getElementById('jobFormPostedBy').value.trim() || 'Alumni Career Network',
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
      if (res.ok) {
        const saved = await res.json();
        jobsData.unshift(saved.job);
      } else {
        jobsData.unshift({ id: `job-${Date.now()}`, ...newJob });
      }
    } catch (err) {
      jobsData.unshift({ id: `job-${Date.now()}`, ...newJob });
    }

    jobForm.reset();
    closeJobModal();
    updateJobDropdowns();
    renderJobs();
    alert(`"${newJob.title}" was published successfully.`);
  });

  // Application Form Submission
  const applicationForm = document.getElementById('applicationForm');
  applicationForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const explicitJobId = document.getElementById('appTargetJobId').value;
    const selectedJobId = document.getElementById('appFormJobSelect').value;
    const finalJobId = explicitJobId || selectedJobId || 'job-1';

    const newApp = {
      jobId: finalJobId,
      applicantName: document.getElementById('appFormName').value.trim(),
      applicantEmail: document.getElementById('appFormEmail').value.trim(),
      userId: document.getElementById('appFormUserId').value,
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
      if (res.ok) {
        const saved = await res.json();
        applicationsData.unshift(saved.application);
      } else {
        applicationsData.unshift({ id: `app-${Date.now()}`, createdAt: new Date().toISOString(), ...newApp });
      }
    } catch (err) {
      applicationsData.unshift({ id: `app-${Date.now()}`, createdAt: new Date().toISOString(), ...newApp });
    }

    applicationForm.reset();
    document.getElementById('appTargetJobId').value = '';
    applyModal?.classList.remove('open');
    renderApplications();
    alert(`Application submitted for ${newApp.applicantName}.`);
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
  loadAlumni();
  loadJobs();
  loadApplications();
  loadStats();
  checkBackendHealth();
  setInterval(checkBackendHealth, 10000);
});
