/**
 * Browser end-to-end tests: real pages, real API (in-memory store), headless Chrome.
 * Run from the repository root:  npm run test:e2e
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServers, Browser, api, member, APP, API } from './lib.mjs';
import { createRequire } from 'node:module';
import { audit } from './a11y.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const totp = createRequire(import.meta.url)('../server/src/utils/totp.js');

let servers;
let browser;
let admin;

before(async () => {
  servers = await startServers();
  browser = await Browser.launch();

  // The in-memory store ships one admin account; give it a known password.
  const forgot = await api('POST', '/api/forgot-password', { body: { email: 'eren@alumni.edu' } });
  assert.ok(forgot.json && forgot.json.devResetToken, `no dev reset token: ${forgot.text}`);
  const reset = await api('POST', '/api/reset-password', { body: { token: forgot.json.devResetToken, password: 'password123', confirmPassword: 'password123' } });
  assert.equal(reset.status, 200, reset.text);
  const login = await api('POST', '/api/login', { body: { email: 'eren@alumni.edu', password: 'password123' } });
  assert.equal(login.status, 200, login.text);
  admin = { token: login.json.token, user: login.json.user };
});

after(async () => {
  if (browser) await browser.close();
  if (servers) servers.stop();
});

/** Run a scenario in a fresh, isolated tab; screenshot on failure; fail on page JS errors. */
function scenario(name, fn, viewport) {
  test(name, async () => {
    const page = await browser.newPage(viewport);
    try {
      await fn(page);
      assert.deepEqual(page.errors, [], 'no JavaScript errors on the page');
    } catch (err) {
      const shot = await page.screenshot(name).catch(() => null);
      if (shot) err.message += `\n  screenshot: ${shot}`;
      throw err;
    } finally {
      await page.close();
    }
  });
}

const verified = (m) => ({ ...m, userOverrides: { emailVerified: true } });

async function postJob(owner, title = 'Frontend Intern') {
  const res = await api('POST', '/api/jobs', {
    token: owner.token,
    body: { title, company: 'Acme', location: 'Istanbul', type: 'Internship', description: 'Build interfaces with our design team.' }
  });
  assert.ok(res.status === 200 || res.status === 201, res.text);
  return (res.json.data || res.json.job || res.json).id;
}

/* ------------------------------------------------------------------ public pages */

scenario('home page renders and the language toggle switches to Turkish and back', async (page) => {
  await page.goto('/');
  await page.waitFor(`document.querySelector('.lang-toggle-btn')`, { message: 'language toggle' });
  assert.equal(await page.eval(`document.documentElement.lang`), 'en');
  await page.click('.lang-toggle-btn');
  await page.waitFor(`document.documentElement.lang === 'tr' && localStorage.getItem('alumni_lang') === 'tr'`, { message: 'Turkish mode' });
  await page.goto('/news');
  await page.waitFor(`document.querySelector('.news-head h1')?.textContent === 'Duyurular'`, { message: 'Turkish heading on /news' });
  await page.click('.lang-toggle-btn');
  await page.waitFor(`document.documentElement.lang === 'en' && document.querySelector('.news-head h1')?.textContent === 'Announcements'`, { message: 'back to English' });
});

scenario('news: list, pinned first, category filter, search, detail and missing item', async (page) => {
  const make = (title, category, isPinned = false) => api('POST', '/api/announcements', {
    token: admin.token,
    body: { title, content: `${title}: details for everyone.`, category, isPinned, status: 'ACTIVE' }
  });
  assert.equal((await make('Career fair on campus', 'CAREER')).status, 201);
  assert.equal((await make('Spring reunion dinner', 'EVENT')).status, 201);
  assert.equal((await make('Library hours change', 'GENERAL', true)).status, 201);

  await page.goto('/news');
  await page.waitFor(`document.querySelectorAll('#newsList a.news-item').length >= 3`, { message: 'news items' });
  assert.ok(await page.eval(`document.querySelector('#newsList a.news-item').classList.contains('pinned')`), 'pinned first');
  const total = await page.eval(`document.querySelectorAll('#newsList a.news-item').length`);

  await page.click('.chip[data-cat=EVENT]');
  await page.waitFor(`location.search.includes('category=') && [...document.querySelectorAll('#newsList a.news-item')].every(a => a.textContent.includes('reunion') || a.querySelector('.tag-event'))`, { message: 'EVENT filter' });

  await page.goto('/news');
  await page.waitFor(`document.querySelectorAll('#newsList a.news-item').length === ${total}`);
  await page.eval(`(() => { const s = document.getElementById('newsSearch'); s.value = 'zzzz-nothing'; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await page.waitFor(`document.getElementById('newsReset')`, { message: 'empty state with reset' });
  await page.click('#newsReset');
  await page.waitFor(`document.querySelectorAll('#newsList a.news-item').length === ${total}`, { message: 'reset restores list' });

  await page.eval(`[...document.querySelectorAll('#newsList a.news-item')].find(a => a.textContent.includes('Career fair')).click(), true`);
  await page.waitFor(`location.pathname.startsWith('/news/') && document.querySelector('.article h1')?.textContent.includes('Career fair')`, { message: 'detail page' });

  await page.goto('/news/does-not-exist');
  await page.waitFor(`document.body.innerText.includes("isn't available")`, { message: 'missing announcement message' });
});

scenario('old server-rendered URLs redirect to the new pages', async (page) => {
  await page.goto('http://localhost:5001/announcements');
  await page.waitFor(`location.href === 'http://localhost:3000/news'`, { message: 'redirect /announcements → /news' });
});

/* ------------------------------------------------------------------ jobs and notifications */

scenario('student applies to a job; poster is notified and shortlists; student sees the new status', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Ayla Mezun', company: 'Acme', graduationYear: 2019 }));
  const student = verified(await member('STUDENT', { name: 'Can Öğrenci' }));
  const jobId = await postJob(alumna, 'Frontend Intern');

  // Guest sees the sign-in prompt.
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`/Log in to apply/.test(document.body.innerText)`, { message: 'guest call to action' });

  // Student applies through the form.
  await page.signIn(student);
  await page.goto(`/jobs/${jobId}`);
  await page.fill('#coverLetter', 'I build side projects in Node.js and would love to learn from your team.');
  await page.eval(`document.getElementById('applyForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('.tracker li.current')?.innerText.startsWith('Applied')`, { message: 'tracker shows Applied' });

  // Poster gets a notification and opens the job from it.
  await page.signIn(alumna);
  await page.goto('/');
  await page.waitFor(`document.querySelector('.notif-count') && !document.querySelector('.notif-count').hidden && document.querySelector('.notif-count').textContent === '1'`, { message: 'unread notification badge' });
  await page.click('.notif-trigger');
  await page.waitFor(`document.querySelector('.notif-item.unread')?.textContent.includes('Frontend Intern')`, { message: 'notification item' });
  await page.click('.notif-item');
  await page.waitFor(`location.pathname === '/jobs/${jobId}' && /Applicants \\(1\\)/.test(document.body.innerText)`, { message: 'job page with applicant' });

  // Poster shortlists the applicant.
  await page.waitFor(`document.querySelector('select[data-app]')`);
  await page.eval(`(() => { const s = document.querySelector('select[data-app]'); s.value = 'SHORTLISTED'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  let status;
  for (let i = 0; i < 50 && status !== 'SHORTLISTED'; i++) {
    const apps = await api('GET', `/api/jobs/${jobId}/applications`, { token: alumna.token });
    const list = apps.json.data || apps.json.applications || apps.json;
    status = String((Array.isArray(list) ? list : [])[0]?.status).toUpperCase();
    if (status !== 'SHORTLISTED') await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(status, 'SHORTLISTED', 'status saved');

  // Student sees the new status and a notification about it (in Turkish).
  await page.signIn(student, { lang: 'tr' });
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`document.querySelector('.tracker li.current')`, { message: 'tracker' });
  await page.click('.notif-trigger');
  await page.waitFor(`document.querySelector('.notif-item .notif-text')?.textContent.includes('Frontend Intern')`, { message: 'status notification' });
  await page.click('.notif-readall');
  await page.waitFor(`document.querySelector('.notif-count').hidden && !document.querySelector('.notif-item.unread')`, { message: 'mark all as read' });
});

scenario('saved jobs: bookmark from the list, filter to saved, recommendations, unsave on the job page', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Burcu Poster', company: 'Initech', graduationYear: 2016 }));
  const student = verified(await member('STUDENT', { name: 'Ece Arayan' }));
  const intern = await postJob(alumna, 'Software Intern');
  await postJob(alumna, 'Office Coordinator');

  await page.signIn(student);
  await page.goto('/#jobs');
  await page.waitFor(`document.querySelector('[data-save-job="${intern}"]')`, { message: 'bookmark button' });
  await page.waitFor(`!document.getElementById('jobRecs').hidden && document.querySelector('.job-rec')`, { message: 'recommendations' });
  assert.match(await page.text('#jobRecs'), /Software Intern[\s\S]*Internship/);

  await page.click(`[data-save-job="${intern}"]`);
  await page.waitFor(`document.querySelector('[data-save-job="${intern}"]').getAttribute('aria-pressed') === 'true'`, { message: 'saved' });
  await page.eval(`(() => { const c = document.getElementById('savedFilter'); c.checked = true; c.dispatchEvent(new Event('change')); return true; })()`);
  await page.waitFor(`document.querySelectorAll('#jobsList .job-card').length === 1 && location.search.includes('saved=1')`, { message: 'saved filter' });

  await page.goto(`/jobs/${intern}`);
  await page.waitFor(`document.getElementById('saveJobBtn') && !document.getElementById('saveJobBtn').hidden && document.getElementById('saveJobBtn').getAttribute('aria-pressed') === 'true'`, { message: 'saved on the job page' });
  await page.click('#saveJobBtn');
  await page.waitFor(`document.getElementById('saveJobBtn').getAttribute('aria-pressed') === 'false'`, { message: 'unsaved' });
  const saved = await api('GET', '/api/me/saved-jobs', { token: student.token });
  assert.deepEqual(saved.json.ids, []);
});

scenario('profiles: an alumna adds LinkedIn and experience; a student uploads a CV the poster can open', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Derya Profil', company: 'Globex', graduationYear: 2015 }));
  const student = verified(await member('STUDENT', { name: 'Kaan Başvuran' }));
  const jobId = await postJob(alumna, 'Backend Intern');

  // Alumna fills in links and experience on her dashboard.
  await page.signIn(alumna);
  await page.goto('/alumni-portal');
  await page.waitFor(`document.getElementById('alumniProfileForm')?.dataset.extras === 'ready' && document.querySelector('.exp-empty')`, { message: 'experience editor' });
  await page.fill('#apLinkedin', 'linkedin.com/in/derya');
  await page.click('#apAddExp');
  await page.eval(`(() => {
    const item = document.querySelector('.exp-item');
    const set = (f, v) => { item.querySelector('[data-f="' + f + '"]').value = v; };
    set('title', 'Staff Engineer'); set('company', 'Globex'); set('start', '2021-03');
    item.querySelector('[data-f="current"]').click();
    return true;
  })()`);
  await page.eval(`document.getElementById('alumniProfileForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('alumniAlert').textContent === 'Profile saved.'`, { message: 'profile saved' });
  assert.equal(await page.eval(`document.getElementById('apLinkedin').value`), 'https://linkedin.com/in/derya');

  await page.goto(`/people/${alumna.alumni.id}`);
  await page.waitFor(`document.querySelector('.timeline .t-title')?.textContent === 'Staff Engineer'`, { message: 'experience on the public profile' });
  assert.match(await page.text('.timeline .t-meta'), /Globex · .+ – Present/);
  assert.ok(await page.eval(`!!document.querySelector('.person-links a[href="https://linkedin.com/in/derya"]')`), 'LinkedIn link');

  // Student uploads a CV on their profile, then applies.
  await page.signIn(student);
  await page.goto('/profile');
  await page.waitFor(`document.getElementById('cvName')?.textContent === 'No CV uploaded'`, { message: 'CV panel' });
  await page.eval(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['%PDF-1.4\\n%%EOF\\n'], 'Kaan CV.pdf', { type: 'application/pdf' }));
    const input = document.getElementById('cvInput');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await page.waitFor(`document.getElementById('cvName').textContent === 'Kaan CV.pdf' && !document.getElementById('cvRemove').hidden`, { message: 'CV uploaded' });
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`document.getElementById('cvNote') && !document.getElementById('cvNote').hidden && document.getElementById('cvNote').textContent.includes('Kaan CV.pdf')`, { message: 'CV note on the apply form' });
  await page.fill('#coverLetter', 'I enjoy building APIs and would love to learn from your team.');
  await page.eval(`document.getElementById('applyForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('.tracker li.current')`, { message: 'applied' });

  // The poster downloads it from the applicant list.
  await page.signIn(alumna);
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`document.querySelector('[data-cv-user]')`, { message: 'CV button for the applicant' });
  await page.eval(`(() => { HTMLAnchorElement.prototype.click = function () { window.__download = this.download; }; document.querySelector('[data-cv-user]').click(); return true; })()`);
  await page.waitFor(`window.__download === 'Kaan Başvuran CV.pdf'`, { message: 'CV downloaded' });
});

/* ------------------------------------------------------------------ messaging */

scenario('student contacts an alumna from her profile; she replies in Messages', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Selin Mentor', company: 'Globex', graduationYear: 2017, isMentor: true }));
  const student = verified(await member('STUDENT', { name: 'Deniz Öğrenci' }));

  await page.goto('/messages');
  await page.waitFor(`location.pathname === '/login'`, { message: 'guest is sent to log in' });

  await page.signIn(student);
  await page.goto(`/people/${alumna.alumni.id}`);
  await page.fill('#contactText', 'Hello! How did you prepare for backend interviews?');
  await page.eval(`document.getElementById('contactForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('.form-msg.success')`, { message: 'message sent confirmation' });

  await page.signIn(alumna);
  await page.goto('/');
  await page.waitFor(`(() => { const b = document.querySelector('[data-unread]'); return b && !b.hidden && b.textContent === '1'; })()`, { message: 'unread message badge' });
  await page.goto('/messages');
  await page.waitFor(`/backend interviews/.test(document.getElementById('threadMessages')?.innerText || '')`, { message: 'thread opened' });
  await page.fill('#replyText', 'Mostly system design practice. Happy to have a call!');
  await page.eval(`document.getElementById('replyText').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), true`);
  await page.waitFor(`document.querySelectorAll('.bubble.mine').length === 1`, { message: 'reply shown' });
  await page.waitFor(`document.querySelector('[data-unread]').hidden`, { message: 'badge cleared' });
});

scenario('mentorship: a student requests, the mentor accepts into Messages, the student ends it', async (page) => {
  const mentor = verified(await member('ALUMNI', { name: 'Zeynep Mentor', company: 'Globex', jobTitle: 'Staff Engineer', graduationYear: 2014, isMentor: true }));
  const student = verified(await member('STUDENT', { name: 'Arda Öğrenci' }));

  // Student asks from the mentor's profile.
  await page.signIn(student);
  await page.goto(`/people/${mentor.alumni.id}`);
  await page.click('#mentorOpenBtn');
  await page.eval(`document.getElementById('mentorTopic').value = 'CV_INTERVIEWS', true`);
  await page.fill('#mentorText', 'short');
  await page.eval(`document.getElementById('mentorForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('mentorMsg').textContent.includes('20 characters')`, { message: 'length check' });
  await page.fill('#mentorText', 'I am a third-year student preparing for backend interviews this spring.');
  await page.eval(`document.getElementById('mentorForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('#mentorCard h2')?.textContent === 'Mentorship requested' && document.getElementById('withdrawBtn')`, { message: 'pending state' });

  // Mentor is notified, opens Mentorship and accepts with a note.
  await page.signIn(mentor);
  await page.goto('/');
  await page.click('.notif-trigger');
  await page.waitFor(`document.querySelector('.notif-item .notif-text')?.textContent === 'Arda Öğrenci asked you for mentorship.'`, { message: 'request notification' });
  await page.click('.notif-item');
  await page.waitFor(`location.pathname === '/mentorship' && document.querySelector('button[data-act="accept"]')`, { message: 'request on the mentorship page' });
  assert.match(await page.text('.ms-item'), /backend interviews/);
  const id = await page.eval(`document.querySelector('button[data-act="accept"]').dataset.id`);
  await page.fill(`#note-${id}`, 'Happy to help. Send me your CV and we will go through it.');
  await page.click('button[data-act="accept"]');
  await page.waitFor(`location.pathname === '/messages' && /Send me your CV/.test(document.getElementById('threadMessages')?.innerText || '')`, { message: 'conversation opened with the note' });

  // Student sees the mentor on the profile, then ends the mentorship.
  await page.signIn(student, { lang: 'tr' });
  await page.goto(`/people/${mentor.alumni.id}`);
  await page.waitFor(`document.querySelector('#mentorCard h2')?.textContent === 'Zeynep senin mentorun'`, { message: 'active mentorship (Turkish)' });
  await page.goto('/mentorship');
  await page.click('button[data-act="end"]');
  await page.waitFor(`document.querySelector('details.ms-history') && !document.querySelector('button[data-act="end"]')`, { message: 'moved to history' });
});

scenario('referrals: a student finds a graduate on a job page, asks for a referral, the graduate refers them', async (page) => {
  const grad = verified(await member('ALUMNI', { name: 'Selin Mezun', company: 'Initrode Labs A.Ş.', jobTitle: 'Engineering Manager', graduationYear: 2012 }));
  const poster = verified(await member('ALUMNI', { name: 'Kerem Poster', company: 'Elsewhere', graduationYear: 2015 }));
  const student = verified(await member('STUDENT', { name: 'Deniz Öğrenci' }));
  const job = await api('POST', '/api/jobs', { token: poster.token, body: { title: 'Platform Intern', company: 'Initrode Labs', location: 'Ankara', type: 'Internship', description: 'Help us run our build systems.' } });
  const jobId = (job.json.data || job.json.job || job.json).id;

  // The job page lists the graduate who works there; the link opens her profile with the role filled in.
  await page.signIn(student);
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`!document.getElementById('referrersCard')?.hidden && document.querySelector('.ref-people li')`, { message: 'graduates at the company' });
  assert.match(await page.text('#referrersCard'), /Selin Mezun/);
  await page.click('#referrersCard a.btn');
  await page.waitFor(`location.pathname === '/people/${grad.alumni.id}' && document.getElementById('refTitle')?.value === 'Platform Intern'`, { message: 'referral form filled from the job' });
  await page.fill('#refText', 'short');
  await page.eval(`document.getElementById('refForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('refMsg').textContent.includes('20 characters')`, { message: 'length check' });
  await page.fill('#refText', 'I maintain the build scripts for our student robotics team and love CI work.');
  await page.eval(`document.getElementById('refForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('#referralCard h2')?.textContent === 'Referral requested'`, { message: 'request sent' });

  // The graduate gets a notification, agrees, then marks it referred.
  await page.signIn(grad);
  await page.goto('/');
  await page.click('.notif-trigger');
  await page.waitFor(`document.querySelector('.notif-item .notif-text')?.textContent === 'Deniz Öğrenci asked you for a referral: Platform Intern at Initrode Labs.'`, { message: 'request notification' });
  await page.click('.notif-item');
  await page.waitFor(`location.pathname === '/referrals' && document.querySelector('button[data-act="accept"]')`, { message: 'request on the referrals page' });
  assert.match(await page.text('.ms-item'), /robotics team/);
  await page.click('button[data-act="accept"]');
  await page.waitFor(`document.querySelector('.ms-item .tag')?.textContent === 'Will refer'`, { message: 'accepted' });
  const id = await page.eval(`document.querySelector('button[data-act="referred"]').dataset.id`);
  await page.fill(`#note-${id}`, 'Sent your profile to the hiring manager.');
  await page.click('button[data-act="referred"]');
  await page.waitFor(`document.querySelector('details.ms-history') && !document.querySelector('button[data-act="referred"]')`, { message: 'moved to history' });

  // The student sees the outcome, in Turkish.
  await page.signIn(student, { lang: 'tr' });
  await page.goto('/referrals');
  await page.waitFor(`document.querySelector('details.ms-history')`, { message: 'history' });
  await page.eval(`document.querySelector('details.ms-history').open = true`);
  await page.waitFor(`document.querySelector('.ms-item .tag')?.textContent === 'Önerildi' && /hiring manager/.test(document.querySelector('.ms-note')?.textContent || '')`, { message: 'referred, with the note (Turkish)' });
});

/* ------------------------------------------------------------------ events */

scenario('events: an alumna creates an event, a student RSVPs, the place fills up and calendar links work', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Elif Organizer', company: 'Acme', graduationYear: 2015 }));
  const student = verified(await member('STUDENT', { name: 'Mert Katılımcı' }));
  const pad = (n) => String(n).padStart(2, '0');
  const t = new Date(Date.now() + 3 * 864e5);
  const local = (h) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(h)}:00`;

  // Organiser creates it through the form.
  await page.signIn(alumna);
  await page.goto('/events');
  await page.click('#newEventBtn');
  await page.fill('#evTitle', 'Spring career night');
  await page.fill('#evStart', local(18));
  await page.fill('#evEnd', local(17));
  await page.fill('#evLocation', 'Main campus, Hall A');
  await page.fill('#evCapacity', '1');
  await page.fill('#evDesc', 'Short talks from alumni, then networking.');
  await page.eval(`document.getElementById('eventForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('evMsg').classList.contains('error') && document.getElementById('evMsg').textContent.includes('end after')`, { message: 'end-before-start error' });
  await page.fill('#evEnd', local(20));
  await page.eval(`document.getElementById('eventForm').requestSubmit(), true`);
  await page.waitFor(`/^\\/events\\/\\d+$/.test(location.pathname) && document.querySelector('h1')?.textContent === 'Spring career night'`, { message: 'event page after publishing' });
  const eventId = await page.eval(`location.pathname.split('/').pop()`);
  assert.ok(await page.eval(`!!document.getElementById('editBtn')`), 'organiser can edit');

  // Student finds it, RSVPs and sees themselves listed.
  await page.signIn(student);
  await page.goto('/events');
  await page.waitFor(`[...document.querySelectorAll('#evList a.ev-item')].some((a) => a.getAttribute('href') === '/events/${eventId}')`, { message: 'event in the list' });
  await page.goto(`/events/${eventId}`);
  await page.waitFor(`document.querySelector('.ev-facts') && document.body.innerText.includes('1 place left of 1.')`, { message: 'capacity note' });
  assert.ok(await page.eval(`!document.getElementById('editBtn')`), 'others cannot edit');
  assert.match(await page.eval(`[...document.querySelectorAll('aside a')].map((a) => a.href).join(' ')`), /calendar\.google\.com.*\/api\/events\/\d+\/ics/s);
  const ics = await fetch(`http://localhost:5001/api/events/${eventId}/ics`).then((r) => r.text());
  assert.match(ics, /SUMMARY:Spring career night/);
  await page.click('#rsvpBtn');
  await page.waitFor(`document.body.innerText.includes("You're going ✓") && [...document.querySelectorAll('.people li')].some((li) => li.textContent.includes('Mert'))`, { message: 'RSVP recorded' });

  // A second student finds it full (in Turkish).
  const late = verified(await member('STUDENT', { name: 'Geç Kalan' }));
  await page.signIn(late, { lang: 'tr' });
  await page.goto(`/events/${eventId}`);
  await page.waitFor(`[...document.querySelectorAll('aside button')].some((b) => b.disabled && b.textContent === 'Kontenjan dolu')`, { message: 'full, in Turkish' });

  // The student cancels their RSVP; the place opens again.
  await page.signIn(student, { lang: 'en' });
  await page.goto(`/events/${eventId}`);
  await page.click('#rsvpBtn');
  await page.waitFor(`document.getElementById('rsvpBtn')?.dataset.action === 'join'`, { message: 'RSVP cancelled' });

  // Organiser cancels the event.
  await page.signIn(alumna);
  await page.goto(`/events/${eventId}`);
  await page.click('#deleteBtn');
  await page.waitFor(`location.pathname === '/events'`, { message: 'back to the list' });
  assert.equal((await api('GET', `/api/events/${eventId}`)).status, 404);
});

scenario('tickets: going gives a QR ticket; the organiser checks the guest in from the link, refuses a repeat and downloads attendance', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Nil Düzenleyen', company: 'Acme', graduationYear: 2012 }));
  const student = verified(await member('STUDENT', { name: 'Kaan Bilet' }));
  const created = await api('POST', '/api/events', { token: alumna.token, body: { title: 'Alumni breakfast', startsAt: new Date(Date.now() + 2 * 864e5).toISOString(), location: 'Library terrace' } });
  assert.equal(created.status, 201, created.text);
  const eventId = created.json.event.id;

  // No RSVP, no ticket.
  assert.equal((await api('GET', `/api/events/${eventId}/ticket`, { token: student.token })).status, 404);

  // The student says yes and the ticket opens at once: a QR code that links to check-in, and the code in letters.
  await page.signIn(student);
  await page.goto(`/events/${eventId}`);
  await page.click('#rsvpBtn');
  await page.waitFor(`document.querySelector('#ticketCard .qr svg') && /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(document.querySelector('#ticketCard .code').textContent)`, { message: 'ticket with QR and code' });
  const code = (await page.eval(`document.querySelector('#ticketCard .code').textContent`)).replace('-', '');
  assert.equal(await page.eval(`location.hash`), '#ticket');
  assert.equal(await page.eval(`!!document.getElementById('doorCard')`), false, 'guests do not get the door tools');

  // A guest cannot use the check-in API.
  assert.equal((await api('POST', `/api/events/${eventId}/checkins`, { token: student.token, body: { code } })).status, 403);

  // The organiser's phone camera opens the link from the QR code: the guest is checked in.
  await page.signIn(alumna);
  await page.goto(`/events/${eventId}`);
  await page.waitFor(`document.querySelector('#doorCard a')?.getAttribute('href') === '/events/${eventId}/checkin'`, { message: 'door card for the organiser' });
  await page.goto(`/events/${eventId}/checkin?code=${code}`);
  await page.waitFor(`document.getElementById('result')?.classList.contains('ok') && document.getElementById('result').textContent.includes('Kaan Bilet')`, { message: 'checked in from the link' });
  await page.waitFor(`document.getElementById('progress').textContent.replace(/\\s+/g, ' ').includes('1 / 1 checked in')`, { message: 'count updated' });
  assert.equal(await page.eval(`location.search`), '', 'the code is taken out of the address');

  // Typing the same code again is refused as a repeat; a wrong code is refused.
  await page.fill('#codeInput', code.slice(0, 4).toLowerCase() + '-' + code.slice(4));
  await page.eval(`document.getElementById('codeForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('result').classList.contains('warn') && document.getElementById('result').textContent.includes('Already checked in')`, { message: 'repeat scan warned' });
  await page.fill('#codeInput', 'ZZZZ-ZZZZ');
  await page.eval(`document.getElementById('codeForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('result').classList.contains('err')`, { message: 'unknown code refused' });

  // Attendance as CSV; the guest's ticket shows they are in.
  const csv = await fetch(`${API}/api/events/${eventId}/checkins?format=csv`, { headers: { Authorization: `Bearer ${alumna.token}` } }).then((r) => r.text());
  assert.match(csv, /Kaan Bilet,STUDENT,[^,]+,\d{4}-/);
  const ticket = await api('GET', `/api/events/${eventId}/ticket`, { token: student.token });
  assert.ok(ticket.json.ticket.checkedInAt, 'ticket marked as checked in');

  // Undo from the guest list.
  await page.click('button[data-act="undo"]');
  await page.waitFor(`document.querySelector('button[data-act="in"]') && document.getElementById('progress').textContent.includes('0 / 1')`, { message: 'check-in undone' });

  // In Turkish, a guest who opens the check-in page is told it is for the organiser.
  await page.signIn(student, { lang: 'tr' });
  await page.goto(`/events/${eventId}/checkin`);
  await page.waitFor(`document.body.innerText.includes('Bu sayfa düzenleyici içindir')`, { message: 'guest told, in Turkish' });
  await page.signIn(student, { lang: 'en' });
});

scenario('stories: a graduate shares a story, an admin approves it, it shows on the list, the home page and the class page', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Zeynep Hikâye', company: 'Aselsan', graduationYear: 2011 }));
  const student = verified(await member('STUDENT', { name: 'Ece Okur' }));
  const body = 'After graduating I joined the robotics team. Last month our rover won first prize at the national competition, and we are hiring interns.';

  // Students can't write stories.
  assert.equal((await api('POST', '/api/stories', { token: student.token, body: { title: 'Hello there', body } })).status, 403);

  // The graduate writes one through the form; it waits for review and is not public yet.
  await page.signIn(alumna);
  await page.goto('/stories');
  await page.click('#newStoryBtn');
  await page.fill('#stTitle', 'Our rover won the national robotics prize');
  await page.fill('#stBody', 'Too short.');
  await page.eval(`document.getElementById('storyForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('stMsg').classList.contains('error') && document.getElementById('stMsg').textContent.includes('80 characters')`, { message: 'too short' });
  await page.eval(`document.getElementById('stCategory').value = 'AWARD', true`);
  await page.fill('#stBody', body);
  await page.eval(`document.getElementById('storyForm').requestSubmit(), true`);
  await page.waitFor(`/^\\/stories\\/\\d+$/.test(location.pathname) && document.querySelector('.st-status')?.textContent.includes('Waiting for review')`, { message: 'story page, waiting for review' });
  const storyId = await page.eval(`location.pathname.split('/').pop()`);
  assert.equal((await api('GET', `/api/stories/${storyId}`)).status, 404, 'not public before review');
  assert.equal((await api('GET', '/api/stories')).json.stories.some((s) => s.id === storyId), false);

  // The admin is told, reviews it on the stories page and approves.
  const bell = await api('GET', '/api/me/notifications', { token: admin.token });
  assert.ok((bell.json.notifications || []).some((n) => n.type === 'story_submitted' && n.data.storyId === storyId), 'admin notified');
  await page.signIn(admin);
  await page.goto('/stories?review=1');
  await page.waitFor(`document.querySelector('#reviewQueue .st-row[data-id="${storyId}"]')`, { message: 'in the review queue' });
  await page.click(`#reviewQueue .st-row[data-id="${storyId}"] [data-decide="approve"]`);
  await page.waitFor(`[...document.querySelectorAll('#stList a.st-card')].some((a) => a.getAttribute('href') === '/stories/${storyId}')`, { message: 'published in the list' });

  // Public now: detail, home page strip, the class page, the sitemap; the author is told.
  const pub = await api('GET', `/api/stories/${storyId}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.story.graduationYear, 2011);
  const authorBell = await api('GET', '/api/me/notifications', { token: alumna.token });
  assert.ok((authorBell.json.notifications || []).some((n) => n.type === 'story_approved'), 'author notified');
  await page.signIn(student, { lang: 'tr' });
  await page.goto('/');
  await page.waitFor(`!document.getElementById('homeStories').hidden && document.querySelector('#homeStoriesGrid a[href="/stories/${storyId}"]') && document.getElementById('homeStoriesTitle').textContent === 'Mezun hikâyeleri'`, { message: 'story on the home page, in Turkish' });
  await page.goto(`/stories/${storyId}`);
  await page.waitFor(`document.querySelector('.st-cat')?.textContent === 'Ödül' && document.querySelector('.st-by a[href="/classes/2011"]')?.textContent === '2011 mezunu'`, { message: 'story page in Turkish with the class link' });
  assert.equal(await page.eval(`!!document.getElementById('editBtn')`), false, 'readers cannot edit');
  const cls = await api('GET', '/api/classes/2011');
  assert.ok(cls.json.class.stories.some((s) => s.id === storyId), 'story listed on its class page');
  const html = await fetch(`${APP}/stories/${storyId}`).then((r) => r.text());
  assert.match(html, /<meta property="og:title" content="Our rover won the national robotics prize/);

  // An edit sends it back to review; a rejection carries a note the author sees.
  const edited = await api('PATCH', `/api/stories/${storyId}`, { token: alumna.token, body: { title: 'Our rover won the national robotics prize!' } });
  assert.equal(edited.json.story.status, 'PENDING');
  assert.equal((await api('POST', `/api/admin/stories/${storyId}/decide`, { token: admin.token, body: { decision: 'reject' } })).status, 400, 'a rejection needs a note');
  const rejected = await api('POST', `/api/admin/stories/${storyId}/decide`, { token: admin.token, body: { decision: 'reject', note: 'Please add the competition name.' } });
  assert.equal(rejected.json.story.status, 'REJECTED');
  await page.signIn(alumna, { lang: 'en' });
  await page.goto('/stories');
  await page.waitFor(`document.querySelector('#myStories .badge.no') && document.getElementById('myStories').textContent.includes('Please add the competition name.')`, { message: 'author sees the note' });
});

scenario('classes: the class page lists graduates, the album is for members, a graduate adds a photo and starts the class group', async (page) => {
  const a1 = verified(await member('ALUMNI', { name: 'Arda Dönem', company: 'Globex', jobTitle: 'Engineer', graduationYear: 2009 }));
  await member('ALUMNI', { name: 'Beril Dönem', department: 'Industrial Engineering', graduationYear: 2009 });
  const other = verified(await member('ALUMNI', { name: 'Cem Başka', graduationYear: 2014 }));

  // All classes, and one class, for a visitor.
  await page.goto('/classes');
  await page.waitFor(`document.querySelector('a.year-card[href="/classes/2009"]')?.textContent.includes('2 graduates')`, { message: 'year card' });
  await page.goto('/classes/2009');
  await page.waitFor(`document.querySelectorAll('#peopleGrid a.person').length === 2`, { message: 'two graduates' });
  await page.click('.chip[data-dept="Industrial Engineering"]');
  await page.waitFor(`document.querySelectorAll('#peopleGrid a.person').length === 1 && document.querySelector('#peopleGrid').textContent.includes('Beril')`, { message: 'department filter' });
  await page.waitFor(`document.querySelector('#photoSlot a[href^="/login"]')`, { message: 'album asks visitors to log in' });
  assert.equal((await api('GET', '/api/classes/2009/photos')).status, 401);
  assert.equal((await api('GET', '/api/classes/1850')).status, 404);
  const meta = await fetch(`${APP}/classes/2009`).then((r) => r.text());
  assert.match(meta, /<meta name="robots" content="noindex/);

  // A graduate of another year can look but not add photos.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await api('POST', '/api/classes/2009/photos', { token: other.token, body: { image: png } })).status, 403);

  // A graduate of 2009 uploads through the page (the browser resizes it first).
  await page.signIn(a1);
  await page.goto('/classes/2009');
  await page.waitFor(`document.getElementById('photoFiles')`, { message: 'upload form for the class' });
  const file = path.join(os.tmpdir(), `class-photo-${Date.now()}.png`);
  fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
  const doc = await page.send('DOM.getDocument', {});
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#photoFiles' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [file] });
  await page.fill('#photoCaption', 'Graduation day');
  await page.eval(`document.getElementById('uploadForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelectorAll('.photo-grid .photo').length === 1 && document.getElementById('uploadMsg').textContent === 'Photo added.'`, { message: 'photo added' });
  await page.waitFor(`document.querySelector('.photo-grid .photo img')?.src.startsWith('blob:') && document.querySelector('.photo-grid .photo img').naturalWidth > 0`, { message: 'photo loads for members' });
  await page.click('.photo-grid .photo');
  await page.waitFor(`document.getElementById('lightbox').open && document.getElementById('lbCaption').textContent === 'Graduation day' && !document.getElementById('lbDelete').hidden`, { message: 'lightbox' });
  await page.click('#lbClose');

  // Members of another year see it too, and may report it.
  const photoId = (await api('GET', '/api/classes/2009/photos', { token: other.token })).json.photos[0].id;
  assert.equal((await api('POST', '/api/reports', { token: other.token, body: { targetType: 'class_photo', targetId: photoId, reason: 'OTHER', details: 'Not from our school' } })).status, 201);
  assert.equal((await api('DELETE', `/api/class-photos/${photoId}`, { token: other.token })).status, 403);

  // Starting the class group, in Turkish: named in Turkish, linked from the class page.
  await page.signIn(a1, { lang: 'tr' });
  await page.goto('/classes/2009');
  await page.waitFor(`document.querySelector('.cl-hero h1')?.textContent === '2009 Mezunları'`, { message: 'Turkish heading' });
  await page.click('#createGroupBtn');
  await page.waitFor(`/^\\/groups\\/\\d+$/.test(location.pathname)`, { message: 'group page' });
  const groupId = await page.eval(`location.pathname.split('/').pop()`);
  const c = (await api('GET', '/api/classes/2009', { token: a1.token })).json.class;
  assert.equal(c.group.id, groupId);
  assert.equal(c.group.name, '2009 Mezunları');
  assert.equal(c.canCreateGroup, false);
  await page.signIn(a1, { lang: 'en' });
});

scenario('messages: the sender sees "Seen" once the other person opens the conversation', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Sena Okudu', graduationYear: 2016 }));
  const student = verified(await member('STUDENT', { name: 'Ozan Yazdı' }));
  const sent = await api('POST', `/api/alumni/${alumna.alumni.id}/contact`, { token: student.token, body: { message: 'Hello, could you tell me about your first job?' } });
  assert.equal(sent.status, 201, sent.text);
  const convo = sent.json.conversationId;

  await page.signIn(student);
  await page.goto(`/messages?c=${convo}`);
  await page.waitFor(`document.querySelectorAll('.bubble.mine').length === 1`, { message: 'thread open' });
  assert.equal(await page.eval(`!!document.getElementById('seenMark')`), false, 'not seen yet');

  // She opens it elsewhere; the sender's page shows "Seen" without reloading.
  await api('GET', `/api/me/conversations/${convo}`, { token: alumna.token });
  await page.waitFor(`document.getElementById('seenMark')?.textContent.startsWith('Seen')`, { timeout: 12000, message: 'seen mark appears live' });

  // A new message from the sender is not "seen" until she opens it again.
  await api('POST', `/api/me/conversations/${convo}/messages`, { token: student.token, body: { message: 'Thanks in advance!' } });
  const again = await api('GET', `/api/me/conversations/${convo}`, { token: student.token });
  const last = again.json.messages[again.json.messages.length - 1];
  assert.ok(new Date(again.json.conversation.seenAt) < new Date(last.createdAt), 'older read time than the new message');
});

/* ------------------------------------------------------------------ account */

scenario('email verification: banner, resend, confirm page', async (page) => {
  const m = await member('ALUMNI', { name: 'Vera Mezun', company: 'Acme', graduationYear: 2019 });
  await page.signIn(m);
  await page.goto('/');
  await page.waitFor(`document.querySelector('.verify-banner')`, { message: 'verification banner' });
  await page.click('.verify-resend');
  await page.waitFor(`document.querySelector('.verify-dev')`, { message: 'development confirm link' });
  await page.click('.verify-dev');
  await page.waitFor(`document.querySelector('#verifyCard h1')?.textContent === 'Email confirmed'`, { message: 'confirmed' });
  assert.equal(await page.eval(`location.search`), '', 'token removed from the address bar');
  assert.equal(await page.eval(`JSON.parse(localStorage.getItem('alumni_auth_user')).emailVerified`), true);
  await page.goto('/');
  await page.waitFor(`document.querySelector('.primary-nav') && !document.querySelector('.verify-banner')`, { message: 'banner gone' });
  // Confirming an email address alone does not make someone a verified graduate.
  await page.goto(`/people/${m.alumni.id}`);
  await page.waitFor(`document.querySelector('.profile-hero h1, h1')?.textContent.includes('Vera Mezun')`, { message: 'profile loaded' });
  assert.equal(await page.eval(`Boolean(document.querySelector('.verified-badge'))`), false, 'no graduate badge without verification');
  await page.goto('/verify-email?token=bogus.x');
  await page.waitFor(`document.querySelector('#verifyCard h1')?.textContent === 'This link has expired'`, { message: 'bad link message' });
});

scenario('account: download my data, wrong password is refused, delete signs out', async (page) => {
  const m = verified(await member('ALUMNI', { name: 'Deniz Silinecek', company: 'Acme', graduationYear: 2018 }));
  await page.signIn(m);
  await page.goto('/profile');
  await page.waitFor(`document.getElementById('exportBtn') && getComputedStyle(document.getElementById('dataPanel')).display !== 'none'`, { message: 'data panel' });
  await page.eval(`(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = (b) => { window.__blob = b; return create(b); };
    HTMLAnchorElement.prototype.click = function () { window.__download = this.download; };
    document.getElementById('exportBtn').click();
    return true;
  })()`);
  await page.waitFor(`window.__download`, { message: 'export download' });
  assert.equal(await page.eval(`window.__blob.text().then((t) => JSON.parse(t).account.email)`), m.email);

  await page.click('#deleteOpenBtn');
  await page.fill('#deleteSecret', 'not-my-password');
  await page.eval(`document.getElementById('deleteForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('deleteMsg').textContent.trim()`, { message: 'wrong password message' });
  assert.ok(await page.eval(`!!localStorage.getItem('alumni_auth_token')`), 'still signed in');

  await page.fill('#deleteSecret', 'password123');
  await page.eval(`document.getElementById('deleteForm').requestSubmit(), true`);
  await page.waitFor(`location.pathname === '/' && document.body.innerText.includes('Your account has been deleted.')`, { message: 'deleted notice', timeout: 10000 });
  assert.equal(await page.eval(`localStorage.getItem('alumni_auth_token')`), null);
  const login = await api('POST', '/api/login', { body: { email: m.email, password: 'password123' } });
  assert.equal(login.status, 401);
});

/* ------------------------------------------------------------------ admin */

scenario('admin dashboard shows the insight charts with tooltips and table view', async (page) => {
  const now = Date.now();
  const day = (n) => new Date(now - n * 864e5).toISOString();
  const statuses = ['PENDING', 'REVIEWING', 'SHORTLISTED', 'ACCEPTED', 'REJECTED'];
  const depts = ['Computer Engineering', 'Industrial Engineering', 'Business Administration', 'Psychology', 'Architecture', 'Law', 'Medicine', 'Physics'];
  // Synthetic overview so the charts have a known shape regardless of the store.
  const overview = {
    success: true,
    admin: { name: 'Admin', role: 'ADMIN' },
    counts: { users: 30, alumni: 16, announcements: 0, jobs: 4, applications: 20 },
    data: {
      users: [...Array(30)].map((_, i) => ({ id: `u${i}`, name: `User ${i}`, email: `u${i}@x.test`, role: i < 2 ? 'ADMIN' : i % 3 ? 'STUDENT' : 'ALUMNI', createdAt: day((i * 37) % 84) })),
      alumni: [...Array(16)].map((_, i) => ({ id: `a${i}`, name: `Alum ${i}`, department: depts[(i * i) % depts.length], createdAt: day(i * 3) })),
      announcements: [],
      jobs: [...Array(4)].map((_, i) => ({ id: `j${i}`, title: `Job ${i}`, company: 'C', status: 'ACTIVE', createdAt: day(i * 5) })),
      applications: [...Array(20)].map((_, i) => ({ id: `p${i}`, jobId: 'j1', applicantName: 'X', status: statuses[i % 5], createdAt: day((i * 17) % 80) }))
    }
  };
  await page.beforeLoad(`
    localStorage.setItem('alumni_auth_token', ${JSON.stringify(admin.token)});
    localStorage.setItem('alumni_auth_user', ${JSON.stringify(JSON.stringify({ ...admin.user, emailVerified: true }))});
    const overview = ${JSON.stringify(JSON.stringify(overview))};
    const realFetch = window.fetch.bind(window);
    window.fetch = (url, opts) => String(url).includes('/api/admin/overview')
      ? Promise.resolve(new Response(overview, { status: 200, headers: { 'Content-Type': 'application/json' } }))
      : realFetch(url, opts);
  `);
  await page.goto('/admin');
  await page.waitFor(`document.querySelectorAll('#adminInsights .viz-card').length === 4`, { message: 'four chart cards' });
  assert.equal(await page.eval(`document.querySelectorAll('#adminInsights .viz-mark').length`), 24, '12 weeks × 2 series');
  assert.ok(await page.eval(`document.querySelectorAll('.viz-seg-part').length`) > 0, 'segmented bars');
  assert.ok(await page.eval(`document.querySelectorAll('.viz-rank-row').length`) >= 3, 'ranked bars');
  await page.eval(`document.querySelector('.viz-seg-part').dispatchEvent(new PointerEvent('pointerenter')), true`);
  await page.waitFor(`!document.querySelector('.viz-tip').hidden && document.querySelector('.viz-tip').textContent`, { message: 'tooltip' });
  await page.eval(`document.querySelectorAll('.viz-toggle')[0].click(), true`);
  await page.waitFor(`document.querySelectorAll('.viz-alt')[0].hidden === false && document.querySelectorAll('.viz-alt')[0].querySelectorAll('tbody tr').length === 12`, { message: 'table view' });
});

scenario('moderation: a member reports and blocks a profile; an admin suspends from the report queue', async (page) => {
  const target = verified(await member('ALUMNI', { name: 'Spam Hesap', company: 'Shady', graduationYear: 2010 }));
  const reporter = verified(await member('STUDENT', { name: 'Elif Bildiren' }));

  await page.signIn(reporter);
  await page.goto(`/people/${target.alumni.id}`);
  await page.waitFor(`document.getElementById('reportProfileBtn') && document.getElementById('contactForm')`, { message: 'safety links' });
  await page.click('#reportProfileBtn');
  await page.waitFor(`document.querySelector('dialog.mod-dialog[open]')`, { message: 'report dialog' });
  await page.click('dialog.mod-dialog [data-send]');
  await page.waitFor(`document.querySelector('.mod-msg').textContent === 'Choose a reason.'`, { message: 'reason required' });
  await page.click('dialog.mod-dialog input[value="FAKE"]');
  await page.fill('#modDetails', 'Copies another graduate\'s photo and name.');
  await page.click('dialog.mod-dialog [data-send]');
  await page.waitFor(`document.querySelector('.mod-msg.ok')`, { message: 'report sent' });
  await page.click('dialog.mod-dialog [data-send]'); // Done
  await page.waitFor(`!document.querySelector('dialog.mod-dialog')`, { message: 'dialog closed' });

  await page.click('#blockBtn'); // confirm() is accepted by the test browser
  await page.waitFor(`document.querySelector('#contactCard h2')?.textContent.startsWith('You blocked')`, { message: 'blocked state' });
  const blocked = await api('POST', `/api/alumni/${target.alumni.id}/contact`, { token: reporter.token, body: { message: 'Should not go through at all.' } });
  assert.equal(blocked.status, 403);

  await page.goto('/profile');
  await page.waitFor(`document.querySelector('[data-unblock]')`, { message: 'blocked list' });
  assert.match(await page.text('#blocksList'), /Spam Hesap/);
  await page.click('[data-unblock]');
  await page.waitFor(`document.getElementById('blocksList').textContent.includes("You haven't blocked anyone.")`, { message: 'unblocked' });

  // Admin handles it from the queue
  await page.signIn(admin);
  await page.goto('/admin?tab=reports');
  await page.waitFor(`document.getElementById('pane-reports').classList.contains('active') && [...document.querySelectorAll('.report-card')].some((c) => c.textContent.includes('Spam Hesap'))`, { message: 'report in the queue' });
  assert.ok(Number(await page.text('#reportCount')) >= 1);
  await page.eval(`(() => {
    const card = [...document.querySelectorAll('.report-card')].find((c) => c.textContent.includes('Spam Hesap'));
    card.querySelector('[data-note]').value = 'Fake profile';
    card.querySelector('[data-act="suspend"]').click();
    return true;
  })()`);
  await page.waitFor(`document.getElementById('adminAlert').textContent.includes('Member suspended')`, { message: 'suspended banner' });

  const login = await api('POST', '/api/login', { body: { email: target.email, password: target.password } });
  assert.equal(login.status, 403);
  assert.equal((await api('GET', '/api/me/conversations', { token: target.token })).json.suspended, true);

  await page.click('[data-report-status="CLOSED"]');
  await page.waitFor(`[...document.querySelectorAll('.report-card')].some((c) => c.textContent.includes('Spam Hesap') && c.textContent.includes('Member suspended'))`, { message: 'handled list' });
  await page.click('.panel-tab[data-pane="users"]');
  await page.waitFor(`[...document.querySelectorAll('#usersTableBody tr')].some((r) => r.textContent.includes('Spam Hesap') && r.textContent.includes('Lift suspension'))`, { message: 'suspended in users table' });

  // The change is in the persistent audit log, searchable, and survives a reload.
  await page.goto('/admin');
  await page.waitFor(`[...document.querySelectorAll('#adminAuditLog .audit-item')].some((i) => /Resolved report #\\d+: suspend/.test(i.textContent))`, { message: 'audit entry' });
  await page.fill('#auditSearch', 'zzz-no-match');
  await page.eval(`document.getElementById('auditSearch').dispatchEvent(new Event('input')), true`);
  await page.waitFor(`document.getElementById('adminAuditLog').textContent.includes('No changes match your search.')`, { message: 'audit search' });
});

scenario('pwa: installable, and visited pages still open offline', async (page) => {
  const manifest = await (await fetch(APP + '/manifest.webmanifest')).json();
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'), 'maskable icon');
  for (const icon of manifest.icons) assert.equal((await fetch(APP + icon.src)).status, 200, icon.src);
  assert.equal((await fetch(APP + '/sw.js')).headers.get('cache-control'), 'no-cache');

  await page.goto('/news');
  assert.ok(await page.eval(`!!document.querySelector('link[rel="manifest"]')`), 'manifest link');
  await page.waitFor(`navigator.serviceWorker.ready.then(() => true)`, { message: 'service worker active' });
  await page.goto('/news'); // now controlled by the worker, so it gets cached
  await page.waitFor(`!!navigator.serviceWorker.controller`, { message: 'page controlled' });
  await page.waitFor(`caches.keys().then((ks) => ks.find((k) => k.startsWith('alumnisphere-'))).then((k) => k && caches.open(k)).then((c) => c && c.match(location.origin + '/news')).then(Boolean)`, { message: 'page cached' });

  // Take both the tab and its service worker offline (the worker fetches on its own connection).
  const { targetInfos } = await page.b.send('Target.getTargets');
  const sw = targetInfos.find((t) => t.type === 'service_worker' && t.url.startsWith(APP) && t.browserContextId === page.contextId);
  assert.ok(sw, 'service worker target');
  const { sessionId: swSession } = await page.b.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
  const setOffline = async (offline) => {
    for (const sid of [page.sid, swSession]) {
      await page.b.send('Network.enable', {}, sid);
      await page.b.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, sid);
    }
  };
  await setOffline(true);
  try {
    await page.goto('/news');
    await page.waitFor(`document.querySelector('header, nav') && !document.title.includes('offline')`, { message: 'visited page offline' });
    await page.goto('/events');
    await page.waitFor(`document.querySelector('.off h1')?.textContent === "You're offline"`, { message: 'offline fallback page' });
  } finally {
    await setOffline(false);
  }
});

scenario('monitoring: a browser error shows up in Admin → System and can be resolved', async (page) => {
  const tag = 'E2E browser boom ' + Date.now().toString(36);
  const sent = await fetch(API + '/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: tag, source: APP + '/app.js', line: 7, page: '/jobs' }) });
  assert.equal(sent.status, 204);
  await page.signIn(admin);
  await page.goto('/admin?tab=system');
  await page.waitFor(`document.getElementById('pane-system').classList.contains('active') && document.querySelector('#sysTiles .sys-tile')`, { message: 'system tiles' });
  await page.waitFor(`[...document.querySelectorAll('#errorList .report-card')].some((c) => c.textContent.includes(${JSON.stringify(tag)}))`, { message: 'error listed' });
  assert.match(await page.text('#sysTiles'), /Running/);
  await page.eval(`[...document.querySelectorAll('#errorList .report-card')].find((c) => c.textContent.includes(${JSON.stringify(tag)})).querySelector('[data-resolve]').click(), true`);
  await page.waitFor(`[...document.querySelectorAll('#errorList .report-card.resolved')].some((c) => c.textContent.includes(${JSON.stringify(tag)}))`, { message: 'resolved' });
});

scenario('share previews: detail pages carry their own title and Open Graph tags; robots and sitemap', async (page) => {
  const poster = verified(await member('ALUMNI', { name: 'Seo Paylaşan', company: 'Initech', graduationYear: 2011 }));
  const jobId = await postJob(poster, 'Data Analyst Intern');
  const get = async (p) => { const r = await fetch(APP + p); return { status: r.status, text: await r.text(), type: r.headers.get('content-type') }; };
  const tag = (html, prop) => (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`)) || [])[1];

  const job = await get(`/jobs/${jobId}`);
  assert.equal(job.status, 200);
  assert.match(job.text, /<title>Data Analyst Intern at Acme — AlumniSphere<\/title>/);
  assert.equal(tag(job.text, 'og:title'), 'Data Analyst Intern at Acme');
  assert.match(tag(job.text, 'og:description'), /Internship · Istanbul — Build interfaces/);
  assert.equal(tag(job.text, 'og:image'), APP + '/icons/og-image.png');
  assert.equal(tag(job.text, 'twitter:card'), 'summary_large_image');
  assert.match(job.text, new RegExp(`<link rel="canonical" href="${APP}/jobs/${jobId}">`));
  assert.equal((await fetch(APP + '/icons/og-image.png')).status, 200);

  assert.equal((await get('/jobs/does-not-exist')).status, 404);

  const person = await get(`/people/${poster.alumni.id}`);
  assert.equal(tag(person.text, 'og:title'), 'Seo Paylaşan');
  assert.equal(tag(person.text, 'robots'), 'noindex', 'profiles are shareable but not indexed');

  const home = await get('/');
  assert.ok(tag(home.text, 'og:description').startsWith('The alumni network'));
  const admin = await get('/admin');
  assert.equal(tag(admin.text, 'robots'), 'noindex');

  const robots = await get('/robots.txt');
  assert.match(robots.text, /Disallow: \/admin/);
  assert.match(robots.text, new RegExp(`Sitemap: ${APP}/sitemap.xml`));
  const map = await get('/sitemap.xml');
  assert.match(map.type, /xml/);
  assert.ok(map.text.includes(`<loc>${APP}/jobs/${jobId}</loc>`), 'open jobs are listed');
  assert.ok(!map.text.includes('/people/'), 'profiles are not listed');

  // The page itself still works in a browser.
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`document.querySelector('h1')?.textContent.includes('Data Analyst Intern')`, { message: 'job page renders' });
});

scenario('paging: long lists show a page at a time with "Show more"', async (page) => {
  const stamp = Date.now().toString(36);
  for (let i = 1; i <= 14; i++) {
    const r = await api('POST', '/api/announcements', { token: admin.token, body: { title: `Paging notice ${stamp} ${i}`, content: 'One of many notices to test paging.', category: 'GENERAL' } });
    assert.ok([200, 201].includes(r.status), r.text);
  }
  await page.goto(`/news?q=${stamp}`);
  await page.waitFor(`document.getElementById('newsMore')`, { message: 'news show more' });
  assert.equal(await page.eval(`document.querySelectorAll('#newsList .news-item').length`), 12);
  assert.equal(await page.text('#newsMore'), 'Show 2 more');
  await page.click('#newsMore');
  await page.waitFor(`!document.getElementById('newsMore') && document.querySelectorAll('#newsList .news-item').length === 14`, { message: 'all news' });

  for (let i = 1; i <= 26; i++) {
    const r = await api('POST', '/api/alumni', { token: admin.token, body: { name: `Paging Person ${stamp} ${String(i).padStart(2, '0')}`, graduationYear: 2000 + (i % 20), department: 'Physics', company: 'Lab', role: 'Researcher' } });
    assert.ok([200, 201].includes(r.status), r.text);
  }
  await page.goto(`/?q=Paging%20Person%20${stamp}`);
  await page.waitFor(`document.querySelector('#alumniGridMore [data-show-more]')`, { message: 'directory show more' });
  assert.equal(await page.eval(`document.querySelectorAll('#alumniGrid .alumni-card').length`), 24);
  assert.match(await page.text('#alumniGridMore'), /Showing 24 of 26/);
  await page.click('#alumniGridMore [data-show-more]');
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 26 && !document.getElementById('alumniGridMore')`, { message: 'all people' });
  assert.ok(await page.eval(`document.activeElement && document.activeElement.closest('#alumniGrid .alumni-card') === document.querySelectorAll('#alumniGrid .alumni-card')[24]`), 'focus moves to the first new card');
});

/* ------------------------------------------------------------------ live updates, push, verification */

scenario('live: a new message appears in the open conversation and the bell count updates, without reloading', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Lale Canlı', company: 'Hooli', graduationYear: 2014 }));
  const student = verified(await member('STUDENT', { name: 'Ege Öğrenci' }));
  const first = await api('POST', `/api/alumni/${alumna.alumni.id}/contact`, { token: student.token, body: { message: 'Hi Lale, do you have a minute for a question?' } });
  assert.equal(first.status, 201, first.text);
  const convo = first.json.conversationId;

  await page.signIn(alumna);
  await page.goto(`/messages?c=${encodeURIComponent(convo)}`);
  await page.waitFor(`/a minute for a question/.test(document.getElementById('threadMessages')?.innerText || '')`, { message: 'thread opened' });
  await page.eval(`window.__sameDocument = true`);
  // Let the page settle into its held live request.
  await new Promise((r) => setTimeout(r, 600));

  const reply = await api('POST', `/api/me/conversations/${encodeURIComponent(convo)}/messages`, { token: student.token, body: { message: 'It is about system design interviews.' } });
  assert.equal(reply.status, 201, reply.text);
  await page.waitFor(`/system design interviews/.test(document.getElementById('threadMessages')?.innerText || '')`, { timeout: 5000, message: 'new message shown live' });

  const jobId = await postJob(alumna, 'Live Updates Intern');
  const applied = await api('POST', '/api/applications', { token: student.token, body: { jobId, coverLetter: 'I would like to apply for this role.' } });
  assert.ok(applied.status < 300, applied.text);
  await page.waitFor(`(() => { const c = document.querySelector('[data-notif-count]'); return c && !c.hidden && c.textContent === '1'; })()`, { timeout: 5000, message: 'bell count updated live' });
  assert.equal(await page.eval(`window.__sameDocument === true`), true, 'the page was not reloaded');
});

scenario('push: the profile offers notifications on this device; the bell prompt can be dismissed', async (page) => {
  const m = verified(await member('STUDENT', { name: 'Pelin Bildirim' }));
  await page.signIn(m);
  await page.goto('/profile');
  await page.waitFor(`document.getElementById('pushPanel')?.style.display === 'block' && document.getElementById('pushState').textContent !== 'Checking…'`, { message: 'push panel ready' });
  assert.equal(await page.text('#pushState'), 'Off');
  assert.equal(await page.eval(`document.getElementById('pushToggle').hidden`), false, 'Turn on is offered');
  assert.equal(await page.eval(`document.getElementById('pushTest').hidden`), true, 'no test before it is on');

  await page.goto('/');
  await page.waitFor(`document.querySelector('.notif-trigger')`, { message: 'bell' });
  await page.click('.notif-trigger');
  await page.waitFor(`(() => { const f = document.querySelector('.notif-foot'); return f && !f.hidden && f.querySelector('.notif-push-on'); })()`, { message: 'prompt in the bell panel' });
  await page.click('.notif-push-later');
  await page.waitFor(`document.querySelector('.notif-foot').hidden`, { message: 'prompt dismissed' });
  await page.click('.notif-trigger'); // close
  await page.click('.notif-trigger'); // open again
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.eval(`document.querySelector('.notif-foot').hidden`), true, 'stays dismissed');
});

scenario('verification: a graduate asks from the profile, an admin approves, the badge shows in the directory', async (page) => {
  const grad = verified(await member('ALUMNI', { name: 'Derya Doğrulanmış', company: 'Initech', graduationYear: 2016 }));
  const other = verified(await member('ALUMNI', { name: 'Kaan Bekleyen', company: 'Initrode', graduationYear: 2015 }));

  await page.signIn(grad);
  await page.goto('/profile');
  await page.waitFor(`document.getElementById('verifyForm')`, { message: 'verification form' });
  await page.fill('#vfYear', '2016');
  await page.fill('#vfNumber', '2012-0099');
  await page.eval(`document.getElementById('verifyForm').requestSubmit(), true`);
  await page.waitFor(`/Waiting for an admin/.test(document.getElementById('verifyBody').innerText)`, { message: 'request pending' });

  await page.signIn(admin);
  await page.goto('/admin?tab=verifications');
  await page.waitFor(`[...document.querySelectorAll('#verifList [data-verif]')].some((c) => c.innerText.includes('Derya Doğrulanmış'))`, { message: 'request in the admin queue' });
  assert.equal(await page.eval(`document.getElementById('verifCount').hidden`), false, 'tab shows a count');
  await page.eval(`[...document.querySelectorAll('#verifList [data-verif]')].find((c) => c.innerText.includes('Derya Doğrulanmış')).querySelector('[data-decide="approve"]').click(), true`);
  await page.waitFor(`![...document.querySelectorAll('#verifList [data-verif]')].some((c) => c.innerText.includes('Derya Doğrulanmış'))`, { message: 'approved and gone from the queue' });

  await page.signIn(grad);
  await page.goto('/profile');
  await page.waitFor(`document.querySelector('#verifyBody .verified-mark')?.innerText.includes('Verified graduate')`, { message: 'verified on the profile' });

  await page.goto('/?verified=1');
  await page.waitFor(`[...document.querySelectorAll('.alumni-card')].some((c) => c.innerText.includes('Derya Doğrulanmış') && c.querySelector('.verified-mark'))`, { message: 'badge on the directory card' });
  assert.equal(await page.eval(`[...document.querySelectorAll('.alumni-card')].some((c) => c.innerText.includes('Kaan Bekleyen'))`), false, 'verified-only filter hides others');
  assert.equal(await page.eval(`document.getElementById('verifiedFilter').checked`), true);

  await page.goto(`/people/${grad.alumni.id}`);
  await page.waitFor(`document.querySelector('.verified-badge')?.innerText.includes('Verified graduate')`, { message: 'badge on the profile page' });
  await page.goto(`/people/${other.alumni.id}`);
  await page.waitFor(`document.querySelector('h1')?.textContent.includes('Kaan Bekleyen')`, { message: 'other profile' });
  assert.equal(await page.eval(`Boolean(document.querySelector('.verified-badge'))`), false);
});

scenario('groups: an alumna creates a group, a student joins and posts, the post appears live for the owner', async (page) => {
  const alumna = verified(await member('ALUMNI', { name: 'Nil Kurucu', company: 'Globex', graduationYear: 2013 }));
  const student = verified(await member('STUDENT', { name: 'Ozan Katılımcı' }));
  const groupName = `Istanbul Grads ${Date.now().toString(36)}`;

  await page.signIn(alumna);
  await page.goto('/groups');
  await page.waitFor(`document.getElementById('newGroupBtn')`, { message: 'create button for alumni' });
  await page.click('#newGroupBtn');
  await page.fill('#grName', groupName);
  await page.eval(`document.getElementById('grKind').value = 'city', true`);
  await page.fill('#grDesc', 'Graduates living in Istanbul.');
  await page.eval(`document.getElementById('groupForm').requestSubmit(), true`);
  await page.waitFor(`/^\\/groups\\/\\d+$/.test(location.pathname) && document.querySelector('.gr-title h1')`, { message: 'group page' });
  const groupId = await page.eval(`location.pathname.split('/').pop()`);
  assert.equal(await page.text('.gr-title h1'), groupName);
  await page.waitFor(`document.getElementById('composer') && /No posts yet/.test(document.getElementById('posts').innerText)`, { message: 'empty feed with composer' });

  // The student finds it, joins from the list and posts.
  await page.signIn(student);
  await page.goto('/groups?kind=city');
  await page.waitFor(`[...document.querySelectorAll('.gr-card')].some((c) => c.innerText.includes(${JSON.stringify(groupName)}))`, { message: 'group in the list' });
  assert.equal(await page.eval(`Boolean(document.getElementById('newGroupBtn'))`), false, 'students cannot create groups');
  await page.eval(`[...document.querySelectorAll('.gr-card')].find((c) => c.innerText.includes(${JSON.stringify(groupName)})).querySelector('[data-join]').click(), true`);
  await page.waitFor(`location.pathname === '/groups/${groupId}' && document.getElementById('composer')`, { message: 'joined, composer shown' });
  await page.fill('#postText', 'Anyone up for coffee in Kadıköy this weekend?');
  await page.eval(`document.getElementById('composer').requestSubmit(), true`);
  await page.waitFor(`document.querySelectorAll('.post').length === 1 && /Kadıköy/.test(document.querySelector('.post').innerText)`, { message: 'post shown' });

  // The owner has the group open; a new post from the student shows up without reloading.
  await page.signIn(alumna);
  await page.goto(`/groups/${groupId}`);
  await page.waitFor(`document.querySelectorAll('.post').length === 1`, { message: 'owner sees the post' });
  await page.eval(`window.__sameDocument = true`);
  await new Promise((r) => setTimeout(r, 600));
  const r = await api('POST', `/api/groups/${groupId}/posts`, { token: student.token, body: { body: 'Saturday at 11 works for me.' } });
  assert.equal(r.status, 201, r.text);
  await page.waitFor(`document.querySelectorAll('.post').length === 2 && /Saturday at 11/.test(document.querySelector('.post').innerText)`, { timeout: 5000, message: 'new post appears live' });
  assert.equal(await page.eval(`window.__sameDocument === true`), true);
  // The owner can delete any post in the group.
  assert.equal(await page.eval(`document.querySelectorAll('.post [data-delete]').length`), 2);

  // Group events: planned from the group, listed on it.
  await page.click('a[href="/events?group=' + groupId + '"]');
  await page.waitFor(`document.getElementById('eventForm') && /Only its members/.test(document.getElementById('eventForm').innerText)`, { message: 'event form for the group' });
  await page.fill('#evTitle', 'Kadıköy coffee meet-up');
  const pad = (n) => String(n).padStart(2, '0');
  const t = new Date(Date.now() + 3 * 864e5);
  await page.fill('#evStart', `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T11:00`);
  await page.fill('#evLocation', 'Kadıköy');
  await page.eval(`document.getElementById('eventForm').requestSubmit(), true`);
  await page.waitFor(`/^\\/events\\/\\d+$/.test(location.pathname) && document.querySelector('.ev-facts a[href="/groups/${groupId}"]')`, { message: 'event linked to the group' });
  await page.goto(`/groups/${groupId}`);
  await page.waitFor(`/Kadıköy coffee meet-up/.test(document.querySelector('.mini-events')?.innerText || '')`, { message: 'event on the group page' });
});

scenario('notification preferences: a member turns event notifications off and mutes a group', async (page) => {
  const owner = verified(await member('ALUMNI', { name: 'Ece Kurucu', company: 'Hooli', graduationYear: 2013 }));
  const fan = verified(await member('STUDENT', { name: 'Mert Üye' }));
  const g = await api('POST', '/api/groups', { token: owner.token, body: { name: `Quiet club ${Date.now().toString(36)}`, kind: 'interest', description: 'A group to mute.' } });
  await api('POST', `/api/groups/${g.json.group.id}/join`, { token: fan.token });

  await page.signIn(fan);
  await page.goto('/profile');
  await page.waitFor(`document.querySelector('#prefsBody input[data-cat="events"][data-ch="inApp"]')`, { message: 'preferences table' });
  assert.equal(await page.eval(`document.querySelector('#prefsBody input[data-cat="messages"][data-ch="inApp"]').disabled`), true, 'messages always in the inbox');
  await page.click('#prefsBody input[data-cat="events"][data-ch="inApp"]');
  await page.waitFor(`document.getElementById('prefsMsg').textContent === 'Saved.'`, { message: 'saved' });
  await page.goto('/profile');
  await page.waitFor(`document.querySelector('#prefsBody input[data-cat="events"][data-ch="inApp"]') && !document.querySelector('#prefsBody input[data-cat="events"][data-ch="inApp"]').checked`, { message: 'kept after reload' });

  await page.goto(`/groups/${g.json.group.id}`);
  await page.waitFor(`document.getElementById('muteBtn')?.textContent === 'Mute notifications'`, { message: 'mute button' });
  await page.click('#muteBtn');
  await page.waitFor(`document.getElementById('muteBtn').textContent === 'Unmute notifications' && document.getElementById('muteBtn').getAttribute('aria-pressed') === 'true'`, { message: 'muted' });
  await api('POST', `/api/groups/${g.json.group.id}/posts`, { token: owner.token, body: { body: 'Nobody should be pinged by this.' } });
  const n = await api('GET', '/api/me/notifications', { token: fan.token });
  assert.ok(!n.json.notifications.some((x) => x.type === 'group_post'), 'muted group sends nothing');
});

scenario('invitations: an admin checks and sends a CSV, the invitee sets a password and lands on their dashboard', async (page) => {
  const tag = Date.now().toString(36);
  const csv = `name,email,role,department,graduationYear,company\nNazlı Davetli,nazli.${tag}@invite.test,alumni,Computer Engineering,2015,Globex\nBroken,not-an-email,alumni,,,\n`;
  await page.signIn(admin);
  await page.goto('/admin');
  await page.click('.panel-tab[data-pane="invitations"]');
  await page.fill('#invCsv', csv);
  await page.click('#invCheck');
  await page.waitFor(`document.querySelector('#invPreview .inv-table') && document.getElementById('invSend')`, { message: 'preview' });
  assert.match(await page.text('#invPreview'), /Email address is not valid/);
  assert.equal(await page.eval(`document.getElementById('invSend').textContent`), 'Send 1 invitation');
  await page.click('#invSend');
  await page.waitFor(`document.querySelector('#invResults [data-copy-link]')`, { message: 'results with a link' });
  assert.match(await page.text('#invResults'), /Email not sent \(no mail service\)/);
  await page.waitFor(`/Nazlı Davetli/.test(document.getElementById('invList').textContent)`, { message: 'listed as waiting' });

  // Get the link the way an admin would hand it over, then open it signed out.
  const pending = await api('GET', '/api/admin/invitations?status=pending', { token: admin.token });
  const inv = pending.json.invitations.find((r) => r.email === `nazli.${tag}@invite.test`);
  const again = await api('POST', `/api/admin/invitations/${inv.id}/resend`, { token: admin.token });
  const link = new URL(again.json.link);
  await page.eval(`localStorage.removeItem('alumni_auth_token'), localStorage.removeItem('alumni_auth_user'), true`);
  await page.goto(link.pathname + link.search);
  await page.waitFor(`document.getElementById('invForm') && location.search === ''`, { message: 'invitation form, token out of the address bar' });
  assert.match(await page.text('.inv-facts'), /Globex/);
  await page.fill('#invPass', 'password123');
  await page.fill('#invPass2', 'password999');
  await page.eval(`document.getElementById('invForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('invMsg').textContent === 'Passwords do not match.'`, { message: 'mismatch' });
  await page.fill('#invPass2', 'password123');
  await page.eval(`document.getElementById('invForm').requestSubmit(), true`);
  await page.waitFor(`location.pathname === '/alumni-portal' && localStorage.getItem('alumni_auth_token')`, { message: 'signed in on the dashboard' });
});

scenario('weekly summary: a member turns it off in the profile, and the email link unsubscribes without signing in', async (page) => {
  const fan = verified(await member('STUDENT', { name: 'Ozan Okur' }));
  await page.signIn(fan);
  await page.goto('/profile');
  await page.waitFor(`document.getElementById('digestToggle')?.checked === true`, { message: 'on by default' });
  await page.click('#digestToggle');
  await page.waitFor(`document.getElementById('prefsMsg').textContent === 'Saved.'`, { message: 'saved' });
  assert.equal((await api('GET', '/api/me/notification-prefs', { token: fan.token })).json.prefs.weeklyDigest, false);
  await page.click('#digestToggle');
  await page.waitFor(`document.getElementById('digestToggle').checked && !document.getElementById('digestToggle').disabled`, { message: 'back on' });

  const preview = await api('GET', '/api/me/digest/preview', { token: fan.token });
  const link = /\/unsubscribe\?token=[^"&]+/.exec(preview.json.html)[0];
  await page.eval(`localStorage.removeItem('alumni_auth_token'), localStorage.removeItem('alumni_auth_user'), true`);
  await page.goto(link);
  await page.waitFor(`document.querySelector('#verifyCard h1')?.textContent === "You won't get the weekly summary" && location.search === ''`, { message: 'unsubscribed' });
  assert.equal((await api('GET', '/api/me/notification-prefs', { token: fan.token })).json.prefs.weeklyDigest, false);
});

scenario('analytics: an admin reads the engagement report, switches the period and downloads a CSV', async (page) => {
  const grad = verified(await member('ALUMNI', { name: 'Rana Rapor', company: 'Umbrella', graduationYear: 2010 }));
  await api('GET', '/api/me', { token: grad.token });
  await page.signIn(admin);
  await page.goto('/admin?tab=analytics');
  await page.waitFor(`document.querySelectorAll('#engagementReport .eng-tile').length === 8`, { message: 'figures' });
  assert.match(await page.text('#engagementReport'), /Member activity/);
  assert.match(await page.text('#engagementReport'), /Where graduates work/);
  await page.click('[data-eng-days="7"]');
  await page.waitFor(`/last 7 days/.test(document.getElementById('engagementReport').textContent)`, { message: 'period switched' });
  assert.equal(await page.eval(`document.querySelector('[data-eng-days="7"]').getAttribute('aria-pressed')`), 'true');
  await page.screenshot('analytics');

  // The download is an authenticated fetch turned into a file; check it lands in the audit log.
  await page.eval(`(() => { window.__dl = []; const orig = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__dl.push(this.download); return; } return orig.call(this); }; return true; })()`);
  await page.eval(`document.getElementById('exportKind').value = 'jobs', true`);
  await page.click('#exportBtn');
  await page.waitFor(`window.__dl.length === 1 && /^alumnisphere-jobs-\\d{4}-\\d{2}-\\d{2}\\.csv$/.test(window.__dl[0])`, { message: 'file name' });
  await page.waitFor(`/Downloaded jobs CSV/.test(document.getElementById('adminAuditLog').textContent)`, { message: 'audited' });
});

scenario('two-step sign-in: a member turns it on with the QR key, signs in with a code, and signs out another device', async (page) => {
  const m = verified(await member('STUDENT', { name: 'Defne Güvenli' }));
  await page.signIn(m);
  await page.goto('/profile');
  await page.waitFor(`document.querySelector('[data-sec="on"]')`, { message: 'turn on button' });
  await page.click('[data-sec="on"]');
  await page.fill('#secPass', 'password123');
  await page.eval(`document.querySelector('#mfaFlow form').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('#mfaFlow .qr svg path') && document.getElementById('secKey')`, { message: 'QR code and key' });
  const secret = (await page.text('#secKey')).replace(/\s/g, '');
  const step = totp.currentStep();
  await page.fill('#secCode', totp.codeAt(secret, step));
  await page.eval(`document.querySelector('#mfaFlow form').requestSubmit(), true`);
  await page.waitFor(`document.querySelectorAll('.sec-codes li').length === 10`, { message: 'recovery codes shown' });
  await page.screenshot('two-step-codes');
  await page.click('[data-sec="done"]');
  await page.waitFor(`document.querySelector('.sec-state.on')`, { message: 'shown as on' });

  // Signing in again: the password, then the code.
  await page.eval(`localStorage.removeItem('alumni_auth_token'), localStorage.removeItem('alumni_auth_user'), true`);
  await page.goto('/login');
  await page.fill('#loginEmail', m.email);
  await page.fill('#loginPassword', 'password123');
  await page.eval(`document.getElementById('loginForm').requestSubmit(), true`);
  await page.waitFor(`!document.getElementById('mfaForm').hidden && document.getElementById('loginForm').hidden`, { message: 'code step' });
  await page.fill('#mfaCode', '000000' === totp.codeAt(secret, step + 1) ? '111111' : '000000');
  await page.eval(`document.getElementById('mfaForm').requestSubmit(), true`);
  await page.waitFor(`/not right/.test(document.getElementById('loginAlert').textContent)`, { message: 'wrong code refused' });
  await page.fill('#mfaCode', totp.codeAt(secret, step + 1));
  await page.eval(`document.getElementById('mfaForm').requestSubmit(), true`);
  await page.waitFor(`location.pathname === '/student' && localStorage.getItem('alumni_auth_token')`, { message: 'signed in' });

  // The registration session is listed as another device and can be signed out.
  await page.goto('/profile');
  await page.waitFor(`document.querySelectorAll('.sec-session').length >= 2 && document.querySelector('.sec-this')`, { message: 'sessions listed' });
  assert.equal((await api('GET', '/api/me', { token: m.token })).status, 200);
  await page.click('[data-revoke]');
  await page.waitFor(`document.getElementById('securityMsg').textContent === 'Signed out.'`, { message: 'signed out' });
  assert.equal((await api('GET', '/api/me', { token: m.token })).status, 401, 'the other device lost access');
});

scenario('privacy notice: an admin names the data controller, visitors read it in either language, sign-up links to it', async (page) => {
  await page.signIn(admin);
  await page.goto('/admin?tab=system');
  await page.waitFor(`document.getElementById('privacyForm') && document.getElementById('privacyForm').offsetParent && document.getElementById('privacyForm').dataset.loaded`, { message: 'privacy form loaded' });
  await page.fill('#privacyController', 'Example University, Alumni Office');
  await page.fill('#privacyContact', 'kvkk@example.edu.tr');
  await page.eval(`document.getElementById('privacyForm').requestSubmit(), true`);
  await page.waitFor(`/Set the privacy notice contact: Example University/.test(document.getElementById('adminAuditLog').textContent)`, { message: 'saved and audited' });

  // A visitor, in English, then in Turkish.
  await page.goto('/404-blank');
  await page.eval(`localStorage.clear(), true`);
  await page.goto('/privacy');
  await page.waitFor(`document.querySelector('[data-lang-block="en"] [data-contact] a[href="mailto:kvkk@example.edu.tr"]')`, { message: 'contact link' });
  assert.match(await page.text('[data-lang-block="en"] [data-controller]'), /Example University, Alumni Office/);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('[data-lang-block="tr"]')).display`), 'none');
  assert.ok(await page.eval(`!!document.querySelector('footer a[href="/privacy"]')`), 'footer links to it');
  await page.screenshot('privacy');
  await page.eval(`localStorage.setItem('alumni_lang', 'tr'), true`);
  await page.goto('/privacy');
  await page.waitFor(`document.querySelector('[data-lang-block="tr"] [data-contact] a')`, { message: 'Turkish contact' });
  assert.match(await page.text('[data-lang-block="tr"] h1'), /KVKK Aydınlatma Metni/);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('[data-lang-block="en"]')).display`), 'none');
  assert.match(await page.eval(`document.title`), /Aydınlatma Metni/);

  // Sign-up points to it; the old developer links are gone from the auth pages.
  await page.goto('/register');
  await page.waitFor(`document.querySelector('.auth-legal a[href="/privacy"]')`, { message: 'link on sign-up' });
  assert.match(await page.text('.auth-legal'), /Verilerinin nasıl kullanıldığı/);
  for (const p of ['/register', '/login', '/reset-password']) {
    await page.goto(p);
    assert.equal(await page.eval(`document.querySelectorAll('a[href="/users"], a[href="/api/swagger"], a[href="/admin/mail"], a[href="/homepage"]').length`), 0, p);
  }
  await page.eval(`localStorage.removeItem('alumni_lang'), true`);
});

scenario('self-hosted: pages load fonts, scripts and styles from this site only (map tiles and Google sign-in aside)', async (page) => {
  const allowed = /^https:\/\/([abc]\.)?tile\.openstreetmap\.org\/|^https:\/\/accounts\.google\.com\//;
  const outside = [];
  for (const p of ['/', '/news', '/events', '/integrations', '/login', '/register', '/privacy']) {
    await page.goto(p);
    await page.waitFor(`document.readyState === 'complete'`, { message: p });
    await new Promise((r) => setTimeout(r, 600));
    const urls = await page.eval(`performance.getEntriesByType('resource').map((e) => e.name)`);
    for (const u of urls) {
      const host = new URL(u).host;
      if (host === new URL(APP).host || host === new URL(API).host || allowed.test(u)) continue;
      outside.push(`${p}: ${u}`);
    }
    assert.ok(await page.eval(`document.fonts.check('16px Inter')`), `${p}: Inter is available`);
  }
  assert.deepEqual(outside, [], outside.join('\n'));
});

scenario('advanced search: more filters by city, industry, skill and volunteering, Turkish-insensitive search, shareable URL', async (page) => {
  const tag = Date.now().toString(36);
  const a = await member('ALUMNI', { name: `Deniz Filtre ${tag}`, company: 'Trendyol', graduationYear: 2014 });
  const b = await member('ALUMNI', { name: `Mert Filtre ${tag}`, company: 'Garanti BBVA', graduationYear: 2003 });
  await api('PATCH', `/api/alumni/${a.alumni.id}`, { token: a.token, body: { location: 'İzmir', industry: 'Software & Internet', skills: 'Kotlin, Go, Kafka' } });
  await api('PATCH', `/api/alumni/${b.alumni.id}`, { token: b.token, body: { location: 'Ankara', industry: 'Finance & Banking', skills: 'Risk, Python' } });
  await api('PUT', '/api/me/volunteer', { token: b.token, body: { kinds: ['JURY'], topics: 'Credit risk models' } });

  await page.goto(`/?q=${encodeURIComponent('filtre ' + tag)}`);
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 2`, { message: 'both found by name' });
  // "izmir" finds "İzmir": case and Turkish letters don't matter.
  await page.fill('#searchInput', `izmir ${tag}`);
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 1 && document.querySelector('#alumniGrid .alumni-card').textContent.includes('Deniz')`, { message: 'dotted İ ignored' });
  await page.fill('#searchInput', tag);
  await page.click('#moreFiltersBtn');
  await page.waitFor(`!document.getElementById('moreFilters').hidden && [...document.getElementById('cityFilter').options].some((o) => o.value === 'Ankara')`, { message: 'city list filled from profiles' });
  await page.eval(`(() => { const s = document.getElementById('cityFilter'); s.value = 'Ankara'; s.dispatchEvent(new Event('change')); return true; })()`);
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 1 && document.querySelector('#alumniGrid .alumni-card').textContent.includes('Mert') && document.getElementById('moreFiltersCount').textContent === '1'`, { message: 'city filter' });
  assert.match(await page.eval('location.search'), /city=Ankara/);
  assert.ok(await page.eval(`document.querySelector('#alumniGrid .alumni-card .volunteer-tag') !== null`), 'volunteer tag on the card');
  await page.eval(`(() => { const s = document.getElementById('cityFilter'); s.value = 'All'; s.dispatchEvent(new Event('change')); return true; })()`);
  await page.fill('#skillFilter', 'kafka');
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 1 && document.querySelector('#alumniGrid .alumni-card').textContent.includes('Deniz')`, { message: 'skill filter' });
  await page.fill('#skillFilter', '');
  await page.eval(`(() => { const s = document.getElementById('volunteerFilter'); s.value = 'JURY'; s.dispatchEvent(new Event('change')); return true; })()`);
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 1 && document.querySelector('#alumniGrid .alumni-card').textContent.includes('Mert')`, { message: 'volunteer filter' });
  await page.eval(`(() => { const s = document.getElementById('volunteerFilter'); s.value = 'All'; s.dispatchEvent(new Event('change')); const o = document.getElementById('sortFilter'); o.value = 'yearAsc'; o.dispatchEvent(new Event('change')); return true; })()`);
  await page.waitFor(`document.querySelector('#alumniGrid .alumni-card')?.textContent.includes('Mert')`, { message: 'oldest class first' });

  // A shared link opens with the same filters, and the panel open.
  await page.goto(`/?q=${tag}&ind=${encodeURIComponent('Software & Internet')}`);
  await page.waitFor(`document.querySelectorAll('#alumniGrid .alumni-card').length === 1 && !document.getElementById('moreFilters').hidden && document.getElementById('industryFilter').value === 'Software & Internet'`, { message: 'filters restored from the URL' });
  await page.click('#clearFiltersBtn');
  await page.waitFor(`document.getElementById('searchInput').value === '' && document.getElementById('moreFiltersCount').hidden`, { message: 'cleared' });
});

scenario('volunteer pool: a graduate joins from the page, a student finds and invites them, the profile shows it', async (page) => {
  const grad = verified(await member('ALUMNI', { name: 'Selin Gönüllü', company: 'Baykar', graduationYear: 2012 }));
  const student = verified(await member('STUDENT', { name: 'Kaan Davet' }));

  await page.signIn(grad);
  await page.goto('/volunteers#offer');
  await page.waitFor(`document.getElementById('offerForm')`, { message: 'offer form' });
  await page.eval(`document.getElementById('offerForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('offerMsg').textContent.includes('at least one')`, { message: 'needs a kind' });
  await page.eval(`document.querySelector('#offerForm input[value="SPEAKER"]').click(), document.querySelector('#offerForm input[value="INTERNSHIP"]').click(), true`);
  await page.fill('#offerTopics', 'Drone software, avionics careers');
  await page.eval(`document.getElementById('offerForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('offerMsg')?.textContent.includes('You are in the pool') && document.getElementById('leavePool')`, { message: 'joined' });
  await page.waitFor(`[...document.querySelectorAll('.vol-card')].some((c) => c.textContent.includes('Selin Gönüllü') && c.textContent.includes('Edit your offer'))`, { message: 'own card' });

  // A student filters the pool in Turkish and sends an invitation, which becomes a conversation.
  await page.signIn(student, { lang: 'tr' });
  await page.goto('/volunteers?kind=INTERNSHIP');
  await page.waitFor(`document.querySelector('h1').textContent === 'Gönüllü havuzu' && [...document.querySelectorAll('.vol-card')].some((c) => c.textContent.includes('Selin Gönüllü') && c.textContent.includes('Staj imkânı'))`, { message: 'pool in Turkish' });
  await page.click(`.vol-card [data-invite="${grad.alumni.id}"]`);
  await page.waitFor(`document.getElementById('inviteDialog').open && document.getElementById('inviteMsg').value.includes('Merhaba Selin')`, { message: 'invite drafted in Turkish' });
  await page.fill('#inviteDate', '12 Mart, 14:00');
  await page.eval(`document.getElementById('inviteForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('#inviteMsgState a[href^="/messages?c="]')`, { message: 'invitation sent' });
  const convs = await api('GET', '/api/me/conversations', { token: grad.token });
  assert.ok(JSON.stringify(convs.json).includes('12 Mart, 14:00'), 'the graduate received the invitation as a message');

  await page.goto(`/people/${grad.alumni.id}`);
  await page.waitFor(`document.body.textContent.includes('Konuk konuşmacı') && document.body.textContent.includes('Drone software')`, { message: 'profile lists the offer' });
});

scenario('surveys: an admin writes and opens one, a graduate is notified, answers and sees results; students are not asked', async (page) => {
  const grad = verified(await member('ALUMNI', { name: 'Burcu Anket', graduationYear: 2016 }));
  const student = verified(await member('STUDENT', { name: 'Okan Anket' }));
  const title = `Reunion survey ${Date.now().toString(36)}`;

  await page.signIn(admin);
  await page.goto('/surveys?new=1');
  await page.waitFor(`document.getElementById('editForm')`, { message: 'editor' });
  await page.fill('#eTitle', title);
  await page.eval(`(() => { const s = document.getElementById('eAud'); s.value = 'ALUMNI'; return true; })()`);
  await page.fill('.sv-eq[data-i="0"] [data-f="text"]', 'Which city should host it?');
  await page.fill('.sv-eq[data-i="0"] [data-f="options"]', 'Istanbul\nAnkara\nIzmir');
  await page.click('#addQ');
  await page.eval(`(() => { const s = document.querySelector('.sv-eq[data-i="1"] [data-f="type"]'); s.value = 'scale'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await page.waitFor(`document.querySelector('.sv-eq[data-i="1"] [data-f="low"]') && document.querySelector('.sv-eq[data-i="0"] [data-f="options"]').value.includes('Ankara')`, { message: 'scale question, first kept' });
  await page.fill('.sv-eq[data-i="1"] [data-f="text"]', 'How much would you enjoy it?');
  await page.eval(`document.getElementById('editForm').requestSubmit(), true`);
  await page.waitFor(`/^\\/surveys\\/\\d+$/.test(location.pathname) && document.querySelector('.sv-admin [data-act="open"]')`, { message: 'saved as draft' });
  const surveyId = await page.eval(`location.pathname.split('/').pop()`);
  assert.equal((await api('GET', `/api/surveys/${surveyId}`, { token: grad.token })).status, 404, 'drafts are hidden');
  await page.click('.sv-admin [data-act="open"]');
  await page.waitFor(`document.querySelector('.sv-admin [data-act="close"]')`, { message: 'opened' });

  const bell = await api('GET', '/api/me/notifications', { token: grad.token });
  assert.ok(bell.json.notifications.some((n) => n.type === 'survey' && n.data.surveyId === surveyId), 'graduate notified');
  const sBell = await api('GET', '/api/me/notifications', { token: student.token });
  assert.ok(!sBell.json.notifications.some((n) => n.type === 'survey' && n.data.surveyId === surveyId), 'students not asked');

  await page.signIn(grad, { lang: 'tr' });
  await page.goto('/surveys');
  await page.waitFor(`document.querySelector('h1').textContent === 'Anketler' && [...document.querySelectorAll('.sv-item')].some((i) => i.textContent.includes('${title}') && i.textContent.includes('Yanıtla'))`, { message: 'listed in Turkish' });
  await page.goto(`/surveys/${surveyId}`);
  await page.waitFor(`document.getElementById('answerForm')`, { message: 'answer form' });
  await page.eval(`document.getElementById('answerForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('answerMsg').textContent.includes('Lütfen 1. soruyu yanıtla') && document.querySelector('.sv-q.invalid')`, { message: 'required question flagged in Turkish' });
  await page.eval(`document.querySelector('input[name="q1"][value="1"]').click(), document.querySelector('input[name="q2"][value="5"]').click(), true`);
  await page.eval(`document.getElementById('answerForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('.sv-note')?.textContent.includes('Teşekkürler') && document.querySelector('.sv-bar.mine') && document.body.textContent.includes('Ortalama: 5 üzerinden 5')`, { message: 'results after answering' });

  await page.goto('/404-blank');
  await page.eval(`localStorage.setItem('alumni_lang', 'en'), true`);
  const csv = await fetch(`${API}/api/admin/surveys/${surveyId}/export.csv`, { headers: { Authorization: `Bearer ${admin.token}` } }).then((r) => r.text());
  assert.match(csv, /Which city should host it\?/);
  assert.match(csv, /Ankara/);
});

scenario('profile score: the dashboard shows what to add with links, saving raises the score, the home page nudges until 80%', async (page) => {
  const grad = verified(await member('ALUMNI', { name: 'Pelin Puan', graduationYear: 2018 }));
  await page.signIn(grad, { lang: 'tr' });
  await page.goto('/');
  await page.waitFor(`!document.getElementById('profileNudge').hidden && /Profilin %\\d+ tamamlandı/.test(document.getElementById('profileNudgeTitle').textContent)`, { message: 'home page nudge in Turkish' });
  const before = (await api('GET', '/api/me/profile-score', { token: grad.token })).json.score;

  await page.signIn(grad, { lang: 'en' });
  await page.goto('/alumni-portal');
  await page.waitFor(`[...document.querySelectorAll('#apMissing a')].some((a) => a.textContent === 'Choose your industry')`, { message: 'missing items listed' });
  await page.fill('#apCompany', 'Getir');
  await page.fill('#apRole', 'Product Manager');
  await page.eval(`(() => { const s = document.getElementById('apIndustry'); s.value = 'Retail & E-commerce'; s.dispatchEvent(new Event('change')); return true; })()`);
  await page.waitFor(`![...document.querySelectorAll('#apMissing a')].some((a) => a.textContent === 'Choose your industry')`, { message: 'updates while typing' });
  await page.eval(`document.getElementById('alumniProfileForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('alumniAlert').textContent.includes('Profile saved')`, { message: 'saved' });
  const after = (await api('GET', '/api/me/profile-score', { token: grad.token })).json;
  assert.ok(after.score >= before + 22, `score ${before} → ${after.score}`);
  assert.equal(after.items.find((i) => i.key === 'industry').done, true);
  await page.waitFor(`document.getElementById('apStrength').textContent === '${after.score}%'`, { message: 'dashboard shows the saved score' });

  // Closing the reminder hides it for a while.
  await page.goto('/');
  await page.waitFor(`!document.getElementById('profileNudge').hidden`, { message: 'still below 80%' });
  await page.click('#profileNudgeClose');
  await page.goto('/');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await page.eval(`document.getElementById('profileNudge').hidden`), true);
});

scenario('company pages: graduates grouped by company, open roles, a graduate who works there edits the about text', async (page) => {
  const tag = Date.now().toString(36);
  const company = `Kuzey Teknoloji ${tag} A.Ş.`;
  const a = verified(await member('ALUMNI', { name: 'Ece Şirket', company, graduationYear: 2015 }));
  await member('ALUMNI', { name: 'Burak Şirket', company: `kuzey teknoloji ${tag}`, graduationYear: 2018 });
  const outsider = verified(await member('ALUMNI', { name: 'Zeynep Dışarıda', company: 'Başka Firma' }));
  await api('POST', '/api/jobs', { token: a.token, body: { title: `Backend Engineer ${tag}`, company, location: 'İstanbul', type: 'Full-time', description: 'Node.js and PostgreSQL services for our logistics platform.' } });

  await page.signIn(a);
  await page.goto('/companies');
  await page.fill('#coSearch', `kuzey ${tag}`);
  await page.waitFor(`document.querySelectorAll('.co-card').length === 1 && document.querySelector('.co-card').textContent.includes('2')`, { message: 'one company, both graduates (legal suffix and case ignored)' });
  await page.click('.co-card');
  await page.waitFor(`document.querySelectorAll('.co-person').length === 2 && document.querySelector('.co-job')?.textContent.includes('Backend Engineer')`, { message: 'company page' });
  await page.click('#coEdit');
  await page.fill('#coDesc', 'Route planning software for 4,000 trucks.');
  await page.fill('#coWeb', 'kuzey.example');
  await page.eval(`document.getElementById('coForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('.co-about')?.textContent.includes('4,000 trucks') && document.querySelector('.co-stats a')?.href === 'https://kuzey.example/'`, { message: 'saved' });

  // Someone who works elsewhere sees it but can't edit; the person page links to the company.
  await page.signIn(outsider);
  await page.goto(`/people/${a.alumni.id}`);
  await page.waitFor(`document.querySelector('.detail-list a[href^="/companies/"]')`, { message: 'company link on the profile' });
  await page.click('.detail-list a[href^="/companies/"]');
  await page.waitFor(`document.querySelector('.co-about')?.textContent.includes('trucks') && !document.getElementById('coEdit')`, { message: 'read only' });
});

scenario('giving: an admin opens a campaign, a guest pledges and gets the transfer code, the admin confirms it and the wall shows it', async (page) => {
  await page.signIn(admin, { lang: 'tr' });
  await page.goto('/give?new=1');
  await page.fill('#cTitle', 'Robotik laboratuvarı için ekipman');
  await page.fill('#cSummary', 'Yeni dönem için on robot kiti.');
  await page.fill('#cGoal', '20000');
  await page.fill('#cAccount', 'Okul Vakfı');
  await page.fill('#cIban', 'TR12 3456');
  await page.eval(`(() => { const s = document.getElementById('cStatus'); s.value = 'ACTIVE'; return true; })()`);
  await page.eval(`document.getElementById('cForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('cMsg').textContent.includes('IBAN geçerli değil')`, { message: 'bad IBAN refused, in Turkish' });
  await page.fill('#cIban', 'TR33 0006 1005 1978 6457 8413 26');
  await page.eval(`document.getElementById('cForm').requestSubmit(), true`);
  await page.waitFor(`location.pathname.startsWith('/give/') && document.getElementById('manageBox')`, { message: 'campaign page' });
  const id = await page.eval(`location.pathname.split('/')[2]`);

  // A guest gives 750 TL.
  await page.goto('/404-blank');
  await page.eval(`localStorage.clear(), true`);
  await page.goto(`/give/${id}`);
  await page.waitFor(`document.getElementById('pledgeForm')`, { message: 'pledge form' });
  await page.fill('#pAmount', '750');
  await page.fill('#pName', 'Hakan Bağışçı');
  await page.fill('#pEmail', 'hakan@example.com');
  await page.fill('#pMsg', 'Kolay gelsin!');
  await page.eval(`document.getElementById('pledgeForm').requestSubmit(), true`);
  await page.waitFor(`/AS-[A-Z0-9]{8}/.test(document.getElementById('pRef')?.textContent || '') && document.querySelector('.gv-pay').textContent.includes('TR33 0006')`, { message: 'reference and IBAN shown' });
  const ref = (await page.text('#pRef')).match(/AS-[A-Z0-9]{8}/)[0];
  assert.ok(!(await page.text('.gv-wall, .gv-box')).includes('Hakan'), 'not on the wall before the money arrives');

  // The admin marks it received.
  await page.signIn(admin);
  await page.goto(`/give/${id}`);
  await page.waitFor(`[...document.querySelectorAll('#manageBox tr')].some((r) => r.textContent.includes(${JSON.stringify(ref)}))`, { message: 'pledge listed for the admin' });
  await page.click('#manageBox [data-act="confirm"]');
  await page.waitFor(`document.querySelector('.gv-wall')?.textContent.includes('Hakan Bağışçı') && document.querySelector('.gv-nums strong')?.textContent.includes('750')`, { message: 'on the wall, counted' });
  const pct = await page.eval(`document.querySelector('.gv-progress').getAttribute('aria-valuenow')`);
  assert.equal(pct, '4');
  // A campaign with confirmed gifts can't be deleted.
  const del = await api('DELETE', `/api/admin/campaigns/${id}`, { token: admin.token });
  assert.equal(del.status, 409);
});

scenario('newsletter: an admin builds an issue from blocks, previews it, sends it; it lands in the archive', async (page) => {
  const tag = Date.now().toString(36);
  await page.signIn(admin);
  await page.goto('/newsletters?new=1');
  await page.fill('#nSubject', `Winter news ${tag}`);
  await page.eval(`(() => { const s = document.getElementById('nLang'); s.value = 'en'; return true; })()`);
  await page.fill('#nIntro', 'Hello graduates.\n\nHere is what happened this term.');
  await page.fill('#nlBlocks .nl-block [data-f="title"]', 'From the principal');
  await page.fill('#nlBlocks .nl-block [data-f="body"]', 'The new library opens in March.');
  await page.click('[data-add="news"]');
  await page.waitFor(`document.querySelectorAll('#nlBlocks .nl-block').length === 5`, { message: 'block added' });
  await page.eval(`document.querySelector('#nlBlocks .nl-block:last-child [data-move="-1"]').click(), true`);
  await page.waitFor(`document.querySelectorAll('#nlBlocks .nl-block')[3].textContent.includes('Latest announcements')`, { message: 'moved up' });
  await page.eval(`document.getElementById('nlForm').requestSubmit(), true`);
  await page.waitFor(`location.pathname.startsWith('/newsletters/') && document.getElementById('nPreview')`, { message: 'draft saved' });
  assert.equal(await page.eval(`document.querySelector('#nlBlocks .nl-block [data-f="body"]').value`), 'The new library opens in March.');
  await page.click('#nPreview');
  await page.waitFor(`document.querySelector('.nl-preview')?.textContent.includes('The new library opens in March.') && document.getElementById('nlPreview').textContent.includes('members will get it')`, { message: 'email preview' });
  await page.click('#nTest');
  await page.waitFor(`/Test (built|sent)/.test(document.getElementById('nMsg').textContent)`, { message: 'test sent' });
  await page.click('#nSend');
  await page.waitFor(`location.search.includes('sent=') && document.querySelector('.nl-issue h1')?.textContent === ${JSON.stringify('Winter news ' + tag)}`, { message: 'sent and shown' });
  // Sent issues can't change; the archive is public.
  const id = await page.eval(`location.pathname.split('/')[2]`);
  assert.equal((await api('PATCH', `/api/admin/newsletters/${id}`, { token: admin.token, body: { subject: 'Changed' } })).status, 409);
  await page.goto('/404-blank');
  await page.eval(`localStorage.clear(), true`);
  await page.goto('/newsletters');
  await page.waitFor(`[...document.querySelectorAll('.nl-item')].some((a) => a.textContent.includes(${JSON.stringify('Winter news ' + tag)}))`, { message: 'in the public archive' });
  await page.goto(`/newsletters/${id}`);
  await page.waitFor(`document.querySelector('.nl-issue .text')?.textContent.includes('library')`, { message: 'web version' });
});

scenario('LinkedIn import: the data export ZIP fills the profile form and experience, then saves', async (page) => {
  const zlib = createRequire(import.meta.url)('node:zlib');
  // A small ZIP like LinkedIn's: Profile.csv stored, Positions.csv and Skills.csv deflated.
  const files = [
    ['Profile.csv', 'First Name,Last Name,Maiden Name,Address,Birth Date,Headline,Summary,Industry,Zip Code,Geo Location,Twitter Handles,Websites,Instant Messengers\nDeniz,Aktar,,,,"Engineer at Aselsan","I build radar software, and mentor students.",Defense & Space,,"Ankara, Türkiye",,,\n', false],
    ['Positions.csv', 'Company Name,Title,Description,Location,Started On,Finished On\nAselsan,Senior Software Engineer,"Radar signal processing, C++",Ankara,Mar 2019,\nHavelsan,Software Engineer,,Ankara,Eyl 2015,Şub 2019\n', true],
    ['Skills.csv', 'Name\nC++\nSignal Processing\nPython\n', true]
  ];
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text, deflate] of files) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(`Basic_LinkedInDataExport/${name}`);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(deflate ? 8 : 0, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, data); central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  const zip = path.join(os.tmpdir(), `linkedin-${Date.now()}.zip`);
  fs.writeFileSync(zip, Buffer.concat([...parts, cdBuf, end]));

  const grad = verified(await member('ALUMNI', { name: 'Deniz Aktar', graduationYear: 2014 }));
  await page.signIn(grad);
  await page.goto('/alumni-portal');
  await page.waitFor(`document.getElementById('alumniProfileForm').dataset.extras === 'ready'`, { message: 'portal loaded' });
  await page.eval(`document.getElementById('liImport').open = true, true`);
  const doc = await page.send('DOM.getDocument', {});
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#liFile' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [zip] });
  await page.waitFor(`!document.getElementById('liPreview').hidden && document.getElementById('liPreview').textContent.includes('2 positions')`, { message: 'preview' });
  await page.click('#liApply');
  await page.waitFor(`document.getElementById('apRole').value === 'Senior Software Engineer'`, { message: 'filled' });
  assert.equal(await page.eval(`document.getElementById('apCompany').value`), 'Aselsan');
  assert.equal(await page.eval(`document.getElementById('apLocation').value`), 'Ankara, Türkiye');
  assert.equal(await page.eval(`document.getElementById('apIndustry').value`), 'Defense & Aerospace');
  assert.match(await page.eval(`document.getElementById('apSkills').value`), /C\+\+, Signal Processing, Python/);
  assert.equal(await page.eval(`document.querySelectorAll('#apExperience .exp-item').length`), 2);
  assert.equal(await page.eval(`document.querySelectorAll('#apExperience [data-f="start"]')[1].value`), '2015-09');
  assert.equal(await page.eval(`document.querySelectorAll('#apExperience [data-f="current"]')[0].checked`), true);
  await page.eval(`document.getElementById('alumniProfileForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('alumniAlert').classList.contains('visible')`, { message: 'saved' });
  const me = await api('GET', `/api/alumni/${grad.alumni.id}`);
  assert.equal(me.json.alumni.company, 'Aselsan');
  assert.equal(me.json.alumni.experience.length, 2);
  assert.equal(me.json.alumni.experience[1].end, '2019-02');
});

scenario('alumni card: a graduate opens the card with its QR code, the check page says valid, badges show on the card and the profile', async (page) => {
  const mentor = verified(await member('ALUMNI', { name: 'Kart Sahibi', graduationYear: 2014 }));
  const mentee = verified(await member('STUDENT', { name: 'Rozet Gören' }));
  await api('PATCH', `/api/alumni/${mentor.alumni.id}`, { token: mentor.token, body: { isMentor: true } });
  const ask = await api('POST', `/api/alumni/${mentor.alumni.id}/mentorship`, { token: mentee.token, body: { topic: 'CAREER', message: 'I would love some advice on my first job search.' } });
  await api('POST', `/api/mentorships/${ask.json.mentorship.id}/accept`, { token: mentor.token, body: {} });

  await page.goto('/card');
  await page.waitFor(`document.querySelector('a[href^="/login"]')`, { message: 'guests are asked to sign in' });

  await page.signIn(mentor);
  await page.goto('/card');
  await page.waitFor(`document.querySelector('.acard .acard-qr svg') && document.querySelector('.acard-name')?.textContent === 'Kart Sahibi'`, { message: 'card with QR code' });
  assert.match(await page.text('.acard-meta'), /2014/);
  assert.match(await page.text('.acard-foot'), /2014-[A-Z0-9]{8}/);
  await page.waitFor(`/Mentored 1 person/.test(document.querySelector('.cd-badges').innerText)`, { message: 'mentor badge on the card page' });

  // The link in the QR code opens the public check page.
  const card = (await api('GET', '/api/me/card', { token: mentor.token })).json.card;
  await page.goto('/404-blank');
  await page.eval(`localStorage.clear(), true`);
  await page.goto(new URL(card.verifyUrl).pathname);
  await page.waitFor(`document.querySelector('.vf.ok h1')?.textContent === 'Valid card'`, { message: 'valid card' });
  assert.match(await page.text('.vf dl'), /Kart Sahibi/);
  await page.goto('/card/verify/' + card.token.slice(0, -2) + 'zz');
  await page.waitFor(`document.querySelector('.vf.bad h1')?.textContent === 'Not a valid card'`, { message: 'forged card' });

  // The badge on the public profile, for signed-in members.
  await page.signIn(mentee);
  await page.goto(`/people/${mentor.alumni.id}`);
  await page.waitFor(`!document.getElementById('badgeSection').hidden && /Mentor/.test(document.getElementById('badgeList').innerText)`, { message: 'badge on the profile' });
});

scenario('content filter: a rude group post waits for an admin, who approves it from Admin → Reports; it then appears in the group', async (page) => {
  const owner = verified(await member('ALUMNI', { name: 'Filtre Kurucu' }));
  const made = await api('POST', '/api/groups', { token: owner.token, body: { name: `Filter group ${Date.now().toString(36)}`, kind: 'interest' } });
  const groupId = made.json.group.id;

  await page.signIn(owner);
  await page.goto(`/groups/${groupId}`);
  await page.waitFor(`document.getElementById('composer')`, { message: 'composer' });
  await page.fill('#postText', 'Bu toplantı tam bir salaklık oldu');
  await page.eval(`document.getElementById('composer').requestSubmit(), true`);
  await page.waitFor(`/an admin has checked it/.test(document.getElementById('postMsg').textContent)`, { message: 'told it waits for an admin' });
  assert.equal(await page.eval(`document.querySelectorAll('.post').length`), 0, 'not published');

  await page.signIn(admin);
  await page.goto('/admin?tab=reports');
  await page.waitFor(`[...document.querySelectorAll('#heldList [data-held]')].some((c) => /salaklık/.test(c.innerText))`, { message: 'held post in the admin queue' });
  await page.eval(`[...document.querySelectorAll('#heldList [data-held]')].find((c) => /salaklık/.test(c.innerText)).querySelector('[data-held-act="approve"]').click(), true`);
  await page.waitFor(`![...document.querySelectorAll('#heldList [data-held]')].some((c) => /salaklık/.test(c.innerText))`, { message: 'gone from the queue' });

  await page.signIn(owner);
  await page.goto(`/groups/${groupId}`);
  await page.waitFor(`document.querySelectorAll('.post').length === 1 && /salaklık/.test(document.querySelector('.post').innerText)`, { message: 'published after approval' });
});

scenario('applicants: the poster filters by status, keeps a private note and downloads a CSV', async (page) => {
  const poster = verified(await member('ALUMNI', { name: 'İlan Sahibi' }));
  const a = verified(await member('STUDENT', { name: 'Birinci Aday' }));
  const b = verified(await member('STUDENT', { name: 'İkinci Aday' }));
  const jobId = await postJob(poster, 'Data Intern');
  for (const who of [a, b]) await api('POST', '/api/applications', { token: who.token, body: { jobId, coverLetter: 'I would love to work with your data team.' } });
  const apps = await api('GET', `/api/jobs/${jobId}/applications`, { token: poster.token });
  const first = (apps.json.applications || apps.json.data).find((x) => x.applicantName === 'Birinci Aday');
  await api('PATCH', `/api/applications/${first.id}`, { token: poster.token, body: { status: 'SHORTLISTED' } });

  await page.signIn(poster);
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`document.querySelectorAll('.applicant').length === 2 && document.querySelector('[data-filter="SHORTLISTED"]')`, { message: 'applicants with filters' });
  await page.click('[data-filter="SHORTLISTED"]');
  await page.waitFor(`[...document.querySelectorAll('.applicant')].filter((x) => !x.hidden).length === 1`, { message: 'filtered to shortlisted' });
  assert.match(await page.eval(`[...document.querySelectorAll('.applicant')].find((x) => !x.hidden).innerText`), /Birinci Aday/);

  await page.eval(`document.querySelector('.applicant:not([hidden]) .private-note').open = true, true`);
  await page.fill(`textarea[data-note="${first.id}"]`, 'Great SQL answers. Invite to interview.');
  await page.click(`[data-save-note="${first.id}"]`);
  await page.waitFor(`/Saved/.test(document.querySelector('[data-save-note="${first.id}"]').parentElement.innerText)`, { message: 'note saved' });
  const notes = await api('GET', `/api/jobs/${jobId}/applicant-notes`, { token: poster.token });
  assert.equal(notes.json.notes[first.id], 'Great SQL answers. Invite to interview.');
  await page.goto(`/jobs/${jobId}`);
  await page.waitFor(`document.querySelector('textarea[data-note="${first.id}"]')?.value === 'Great SQL answers. Invite to interview.'`, { message: 'note kept after reload' });

  await page.eval(`window.__csv = null; const orig = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((t) => { window.__csv = t; }); return orig(blob); }; true`);
  await page.click('#csvBtn');
  await page.waitFor(`window.__csv && window.__csv.includes('Great SQL answers')`, { message: 'CSV downloaded with the note' });
});

scenario('mentor suggestions and calendar subscription: matching mentors on the mentorship page; the events page offers a feed', async (page) => {
  const tag = Date.now().toString(36);
  const student = verified(await member('STUDENT', { name: 'Öneri Arayan', department: `Bölüm ${tag}` }));
  const mentor = verified(await member('ALUMNI', { name: 'Uygun Mentor', department: `Bölüm ${tag}` }));
  await api('PATCH', `/api/alumni/${mentor.alumni.id}`, { token: mentor.token, body: { isMentor: true, department: `Bölüm ${tag}`, industry: 'Data' } });

  await page.signIn(student);
  await page.goto('/mentorship');
  await page.waitFor(`!document.getElementById('msSuggest').hidden && /Uygun Mentor/.test(document.getElementById('sgList').innerText)`, { message: 'suggested mentor' });
  assert.match(await page.eval(`[...document.querySelectorAll('.sg-card')].find((c) => /Uygun Mentor/.test(c.innerText)).innerText`), /Same department/);

  await page.goto('/events');
  await page.waitFor(`document.getElementById('subApple')?.getAttribute('href')?.startsWith('webcal:')`, { message: 'webcal link' });
  assert.match(await page.eval(`document.getElementById('subGoogle').href`), /calendar\.google\.com.*cid=webcal/);
  const ics = await fetch(API + '/api/calendar.ics');
  assert.equal(ics.status, 200);
  assert.match(await ics.text(), /BEGIN:VCALENDAR/);
});

scenario('email: an admin sees delivery status, saves alert settings and the reminder count; Turkish sign-up page hides the bot field', async (page) => {
  await page.signIn(admin);
  await page.goto('/admin?tab=system');
  await page.waitFor(`/Today:/.test(document.getElementById('mailStats').textContent)`, { message: 'delivery status loaded' });
  assert.match(await page.eval(`document.getElementById('mailSuppressions').innerText`), /No blocked addresses/);
  await page.waitFor(`document.getElementById('alertOn').checked === true`, { message: 'alerts on by default' });
  await page.eval(`document.getElementById('alertQueue').checked = false; document.getElementById('alertForm').requestSubmit(), true`);
  await page.waitFor(`/Alert settings saved/.test(document.getElementById('adminAlert').textContent)`, { message: 'alert settings saved' });
  const saved = await api('GET', '/api/admin/mail-health', { token: admin.token });
  assert.equal(saved.json.alerts.kinds.queue, false);
  await api('PUT', '/api/admin/mail-health/alerts', { token: admin.token, body: { kinds: { queue: true } } });

  await page.goto('/admin?tab=verifications');
  await page.waitFor(`/have not confirmed their email/.test(document.getElementById('remindStats').textContent)`, { message: 'reminder preview' });
  assert.equal(await page.eval(`document.getElementById('remindRun').disabled`), true, 'nothing to send: test addresses are never reminded');

  // The hidden field is off-screen and out of the tab order; people never fill it in.
  await page.eval(`localStorage.removeItem('alumni_auth_token'); localStorage.removeItem('alumni_auth_user'); true`);
  await page.goto('/register');
  await page.waitFor(`document.getElementById('regWebsite')`, { message: 'register form' });
  const box = await page.eval(`(() => { const el = document.getElementById('regWebsite'); const r = el.getBoundingClientRect(); return { right: r.right, tab: el.tabIndex, hidden: el.closest('[aria-hidden="true"]') !== null }; })()`);
  assert.ok(box.right < 0, 'off-screen');
  assert.equal(box.tab, -1);
  assert.equal(box.hidden, true);
  assert.match(await page.eval(`document.cookie`), /alumni_lang=(en|tr)/, 'the page tells the server its language');
});

scenario('sign-up email confirmation: a new member lands on "check your inbox", fixes a typo, and the page moves on once the link is opened', async (page) => {
  const tag = Date.now().toString(36);
  await page.goto('/404-blank');
  await page.eval(`localStorage.removeItem('alumni_auth_token'); localStorage.removeItem('alumni_auth_user'); true`);
  await page.goto('/register');
  await page.waitFor(`document.getElementById('registerForm')`, { message: 'register form' });
  await page.fill('#regName', 'Yeni Üye');
  await page.fill('#regEmail', `new.${tag}@gmial.e2e.test`);
  await page.eval(`(() => { const sel = document.getElementById('regDepartment'); sel.value = sel.options[1].value; return true; })()`);
  await page.fill('#regPassword', 'password123');
  await page.fill('#regConfirmPassword', 'password123');
  await page.eval(`document.getElementById('registerForm').requestSubmit(), true`);

  await page.waitFor(`location.pathname === '/verify-email' && /Check your inbox/.test(document.querySelector('h1')?.textContent || '')`, { timeout: 15000, message: 'check-your-inbox screen after sign-up' });
  assert.match(await page.eval(`document.getElementById('vSent').innerText`), new RegExp(`new\\.${tag}@gmial`));
  assert.match(await page.eval(`document.getElementById('vResend').textContent`), /Resend in \d+ s/, 'first resend waits a minute');
  assert.match(await page.eval(`document.getElementById('vSkip').getAttribute('href')`), /^\/welcome\?next=%2Fstudent/);

  // The typo is fixed here; a new link goes to the right address.
  await page.eval(`document.getElementById('vChange').open = true, true`);
  await page.fill('#vEmail', `new.${tag}@gmail.com`);
  await page.eval(`document.getElementById('vForm').requestSubmit(), true`);
  await page.waitFor(`/Address changed/.test(document.getElementById('vMsg').textContent)`, { message: 'address changed' });
  assert.match(await page.eval(`document.getElementById('vSent').innerText`), new RegExp(`new\\.${tag}@gmail\\.com`));
  assert.equal(await page.eval(`document.getElementById('vOpen').textContent`), 'Open Gmail', 'a shortcut to the inbox');
  const token = await page.eval(`window.__devVerifyToken || ''`);
  assert.ok(token, 'a new link was sent');

  // Opened on another device: this page notices and moves on.
  const done = await api('POST', '/api/verify-email', { body: { token } });
  assert.equal(done.status, 200, done.text);
  await page.waitFor(`/Email confirmed/.test(document.querySelector('h1')?.textContent || '')`, { timeout: 15000, message: 'confirmed without reloading' });
  assert.match(await page.eval(`document.getElementById('vGo').getAttribute('href')`), /^\/welcome\?next=%2Fstudent/);
  assert.equal(await page.eval(`JSON.parse(localStorage.getItem('alumni_auth_user')).emailVerified`), true);
});

scenario('accessibility: pages have names for every control, alt text, a language and enough contrast, in both themes', async (page) => {
  const student = verified(await member('STUDENT', { name: 'Ada Erişim' }));
  const runs = [
    [null, ['/', '/news', '/events', '/groups', '/classes', '/stories', '/volunteers', '/give', '/newsletters', '/app', '/integrations', '/login', '/register', '/reset-password', '/privacy', '/card/verify/bad.token', '/nope', '/search?q=ay', '/status', '/not-me?token=x']],
    [student, ['/welcome?again=1', '/student', '/verify-email?sent=1', '/profile', '/messages', '/mentorship', '/referrals', '/groups', '/surveys', '/volunteers', '/card']],
    [admin, ['/admin', '/admin?tab=system', '/admin?tab=reports', '/admin?tab=verifications', '/admin/mail', '/alumni-portal', '/surveys?new=1', '/give?new=1', '/newsletters?new=1', '/companies']]
  ];
  const failures = [];
  for (const theme of ['light', 'dark']) {
    for (const [who, paths] of runs) {
      await page.goto('/404-blank');
      await page.eval(`localStorage.clear(), localStorage.setItem('alumni_theme', '${theme}'), true`);
      if (who) await page.signIn(who);
      for (const p of paths) {
        await page.goto(p);
        await page.waitFor(`document.readyState === 'complete'`, { message: p });
        await new Promise((r) => setTimeout(r, 700)); // let the page fill in from the API
        for (const problem of await audit(page)) failures.push(`[${theme}] ${p}: ${problem}`);
      }
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

scenario('mobile: navigation and pages fit a phone screen', async (page) => {
  const student = verified(await member('STUDENT', { name: 'Ece Mobil' }));
  await page.signIn(student);
  for (const path of ['/', '/news', '/events', '/mentorship', '/messages', '/profile']) {
    await page.goto(path);
    await page.waitFor(`document.readyState === 'complete' && document.querySelector('header, nav')`, { message: `page ${path}` });
    const overflow = await page.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(overflow <= 1, `${path} scrolls sideways by ${overflow}px`);
    // The header stays on one line: the menu button sits inside the bar.
    const headerFits = await page.eval(`(() => { const t = document.querySelector('.nav-menu-toggle'); const n = document.querySelector('.navbar'); return !t || t.getBoundingClientRect().bottom <= n.getBoundingClientRect().bottom; })()`);
    assert.ok(headerFits, `${path}: the menu button wrapped below the header`);
    // Fields use 16px text, so iOS does not zoom in when one is tapped.
    const smallField = await page.eval(`[...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), select, textarea')].filter((e) => e.offsetWidth && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id || e.name || e.tagName)[0] || ''`);
    assert.equal(smallField, '', `${path}: field "${smallField}" is smaller than 16px`);
  }
}, { width: 390, height: 800, mobile: true });

scenario('mobile: a 360px phone keeps the header on one line and offers the theme in the menu', async (page) => {
  for (const path of ['/', '/login', '/events']) {
    await page.goto(path);
    await page.waitFor(`document.querySelector('.nav-menu-toggle')`, { message: `menu button on ${path}` });
    const fits = await page.eval(`document.querySelector('.nav-menu-toggle').getBoundingClientRect().bottom <= document.querySelector('.navbar').getBoundingClientRect().bottom`);
    assert.ok(fits, `${path}: the menu button wrapped below the header`);
  }
  await page.goto('/');
  await page.waitFor(`document.querySelector('.nav-theme-item')`, { message: 'theme item in the menu' });
  await page.click('.nav-menu-toggle');
  const before = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  await page.click('.nav-theme-item');
  const after = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  assert.notEqual(after, before, 'the menu item switches the theme');
}, { width: 360, height: 740, mobile: true });

scenario('school branding: an admin sets the name, tagline, colours and logo; pages, translations, emails and the manifest follow; reset restores the defaults', async (page) => {
  // Stays last: other scenarios expect the default name.
  await page.signIn(admin);
  await page.goto('/admin?tab=system');
  await page.waitFor(`document.getElementById('brandForm')?.dataset.loaded === '1'`, { message: 'branding form' });
  await page.fill('#brandName', 'Kuzey Lisesi Mezunları');
  await page.fill('#brandTagline', 'Kuzey Lisesi mezunları ve öğrencileri bir arada');
  await page.fill('#brandAccent', '#f5d0d0');
  await page.eval(`document.getElementById('brandForm').requestSubmit(), true`);
  await page.waitFor(`document.querySelector('.alert-banner.visible.error')?.textContent.includes('too light')`, { message: 'pale colour refused' });
  await page.fill('#brandAccent', '#0f5132');
  await page.fill('#brandPrimary', '#3a1c57');
  const png = path.join(os.tmpdir(), `logo-${Date.now()}.png`);
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const doc = await page.send('DOM.getDocument', {});
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#brandLogoFile' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [png] });
  await page.waitFor(`!document.getElementById('brandLogoRemove').hidden`, { message: 'logo preview' });
  await page.eval(`document.getElementById('brandForm').requestSubmit(), true`);
  await page.waitFor(`document.getElementById('brandForm').dataset.loaded === '1' && document.getElementById('brandName').value === 'Kuzey Lisesi Mezunları'`, { message: 'saved' });
  const b = (await api('GET', '/api/branding')).json.branding;
  assert.equal(b.name, 'Kuzey Lisesi Mezunları');
  assert.match(b.logo, /^\/api\/branding\/logo\?v=/);
  const logo = await fetch(API + b.logo);
  assert.equal(logo.headers.get('content-type'), 'image/png');

  // A visitor sees the school everywhere (the site picks the change up within its cache time).
  await page.goto('/404-blank');
  await page.eval(`localStorage.clear(), localStorage.setItem('alumni_lang', 'tr'), true`);
  const deadline = Date.now() + 10000;
  for (;;) {
    await page.goto('/events');
    if (await page.eval(`document.title.includes('Kuzey Lisesi Mezunları')`)) break;
    if (Date.now() > deadline) throw new Error('branding never reached the pages');
    await new Promise((r) => setTimeout(r, 400));
  }
  await page.waitFor(`document.querySelector('.brand-title').textContent === 'Kuzey Lisesi Mezunları' && document.querySelector('.site-footer-brand')?.textContent.includes('bir arada')`, { message: 'navbar and footer' });
  assert.equal(await page.eval(`getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()`), '#0f5132');
  assert.match(await page.eval(`getComputedStyle(document.querySelector('.brand-logo')).backgroundImage`), /api\/branding\/logo/);
  assert.match(await page.eval(`document.querySelector('link[rel="icon"]').getAttribute('href')`), /api\/branding\/logo/);
  assert.ok(!(await page.eval(`document.body.innerText`)).includes('AlumniSphere'), 'no product name left on the page');
  const i18n = await (await fetch(APP + '/i18n.js')).text();
  assert.ok(!i18n.includes('AlumniSphere') && i18n.includes('Kuzey Lisesi Mezunları'), 'translations renamed');
  const manifest = await (await fetch(APP + '/manifest.webmanifest')).json();
  assert.equal(manifest.name, 'Kuzey Lisesi Mezunları');
  assert.equal(manifest.theme_color, '#3a1c57');
  assert.match(manifest.icons[0].src, /api\/branding\/logo/);
  // The installed app's page and the app install page follow too.
  await page.goto('/app');
  await page.waitFor(`document.querySelector('h1').textContent.includes('Kuzey Lisesi Mezunları')`, { message: 'app page' });

  // Back to the defaults.
  const reset = await api('PUT', '/api/admin/branding', { token: admin.token, body: { name: '', tagline: '', accent: '', primary: '', logo: null } });
  assert.equal(reset.json.branding.name, 'AlumniSphere');
  assert.equal(reset.json.branding.logo, '');
  const until = Date.now() + 10000;
  for (;;) {
    await page.goto('/events');
    if (await page.eval(`document.title.includes('AlumniSphere') && !document.getElementById('school-brand')`)) break;
    if (Date.now() > until) throw new Error('defaults never came back');
    await new Promise((r) => setTimeout(r, 400));
  }
});

scenario('site search: the header button and "/" open search; Turkish letters are optional; results are grouped and link to their pages', async (page) => {
  const tag = Date.now().toString(36);
  const alumna = verified(await member('ALUMNI', { name: `Şükriye Öztürkoğlu ${tag}` }));
  await page.signIn(alumna);
  await page.goto('/news');
  await page.waitFor(`document.querySelector('.navbar [data-chrome="search"]')`, { message: 'search button in the header' });
  await page.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })), true`);
  await page.waitFor(`location.pathname === '/search'`, { message: '"/" opens search' });
  await page.waitFor(`document.activeElement && document.activeElement.id === 'q'`, { message: 'search box focused' });
  await page.fill('#q', `sukriye ozturkoglu ${tag}`);
  await page.waitFor(`document.querySelector('.search-group .search-item')`, { message: 'a result' });
  const first = await page.eval(`(() => { const a = document.querySelector('.search-group .search-item'); return { href: a.getAttribute('href'), text: a.textContent, mark: a.querySelectorAll('mark').length }; })()`);
  assert.match(first.href, /^\/people\//);
  assert.match(first.text, /Şükriye Öztürkoğlu/);
  assert.ok(first.mark >= 2, 'typed words highlighted');
  assert.match(await page.eval(`location.search`), /q=sukriye/, 'the address keeps the search');
  await page.click('[data-type="people"]');
  await page.waitFor(`document.querySelector('[data-type="people"][aria-pressed="true"]')`, { message: 'people tab' });
  await page.fill('#q', 'zzqqxx-nothing');
  await page.waitFor(`/Nothing found/.test(document.getElementById('results').textContent)`, { message: 'empty state' });
});

scenario('welcome steps: a new graduate adds work details and skills, joins a group, and is not asked again', async (page) => {
  const tag = Date.now().toString(36);
  const owner = verified(await member('ALUMNI', { name: 'Grup Sahibi' }));
  const g = await api('POST', '/api/groups', { token: owner.token, body: { name: `Istanbul graduates ${tag}`, kind: 'city', description: 'Meetups in Istanbul.' } });
  assert.equal(g.status, 201, g.text);
  const alumna = verified(await member('ALUMNI', { name: 'Yeni Mezun' }));
  await page.signIn(alumna);
  await page.goto('/welcome?next=%2Falumni-portal');
  await page.waitFor(`/Add a photo/.test(document.querySelector('h1')?.textContent || '')`, { message: 'photo step' });
  await page.click('#wzSkip');
  await page.waitFor(`document.getElementById('wzRole')`, { message: 'work step' });
  await page.fill('#wzRole', 'Data Engineer');
  await page.fill('#wzCompany', `Acme ${tag}`);
  await page.fill('#wzCity', 'Istanbul');
  await page.eval(`document.getElementById('wzIndustry').value = 'Software & Internet', true`);
  await page.click('#wzNext');
  await page.waitFor(`document.getElementById('wzSkills')`, { message: 'skills step' });
  await page.fill('#wzSkills', 'Python, SQL');
  await page.eval(`document.getElementById('wzMentor').checked = true, true`);
  await page.click('#wzNext');
  await page.waitFor(`document.querySelector('[data-g]')`, { message: 'group suggestions' });
  const firstName = await page.eval(`document.querySelector('.wz-group strong').textContent`);
  assert.match(firstName, /Istanbul/i, 'a group for their city is suggested first');
  const sel = `[data-g="${g.json.group.id}"]`;
  await page.click(sel);
  await page.waitFor(`document.querySelector('${sel}[aria-pressed="true"]')`, { message: 'joined' });
  await page.click('#wzNext');
  await page.waitFor(`/all set/.test(document.querySelector('h1')?.textContent || '')`, { message: 'done screen' });
  assert.equal(await page.eval(`document.getElementById('wzGo').getAttribute('href')`), '/alumni-portal');

  const mine = await api('GET', `/api/users/${alumna.user.id}/alumni`, { token: alumna.token });
  assert.equal(mine.json.alumni.role, 'Data Engineer');
  assert.equal(mine.json.alumni.location, 'Istanbul');
  assert.equal(mine.json.alumni.isMentor, true);
  const joined = await api('GET', '/api/groups?mine=1', { token: alumna.token });
  assert.ok(joined.json.groups.some((x) => x.id === g.json.group.id), 'member of the group');

  await page.goto('/welcome?next=%2Falumni-portal');
  await page.waitFor(`location.pathname === '/alumni-portal'`, { message: 'not shown twice' });
});

scenario('passkeys: add one in the profile, then sign in with it from the sign-in page', async (page) => {
  await page.send('WebAuthn.enable', { enableUI: false });
  await page.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const student = verified(await member('STUDENT', { name: 'Pasa Anahtar' }));
  await page.signIn(student);
  await page.goto('/profile');
  await page.waitFor(`document.getElementById('passkeyBox') && !document.getElementById('passkeyBox').hidden`, { timeout: 12000, message: 'passkey box' });
  assert.match(await page.text('#passkeyList'), /no passkeys yet/);
  await page.click('#addPasskey');
  await page.waitFor(`document.querySelector('[data-passkey-remove]')`, { timeout: 12000, message: 'passkey listed' });
  assert.match(await page.text('#securityMsg'), /Passkey added/);

  await api('POST', '/api/logout', { token: student.token });
  await page.eval(`localStorage.removeItem('alumni_auth_token'); localStorage.removeItem('alumni_auth_user'); true`);
  await page.goto('/login');
  await page.waitFor(`!document.getElementById('passkeyLoginBtn').hidden`, { message: 'passkey button' });
  await page.click('#passkeyLoginBtn');
  await page.waitFor(`location.pathname === '/student'`, { timeout: 12000, message: 'signed in with the passkey' });
  assert.equal(await page.eval(`JSON.parse(localStorage.getItem('alumni_auth_user')).email`), student.email);
});

scenario('status page: 90 daily bars with a table, the overall state and outages', async (page) => {
  await page.goto('/status');
  await page.waitFor(`document.querySelectorAll('.st-bars i').length === 90`, { message: '90 bars' });
  assert.match(await page.text('.st-banner strong'), /working|slow|down/);
  assert.match(await page.text('#st'), /Recent outages/);
  const s = await api('GET', '/api/status');
  assert.equal(s.status, 200);
  assert.equal(s.json.days.length, 90);
});

scenario('"wasn\'t me" link: signs out every device and points to a new password; a bad link says so', async (page) => {
  const crypto = await import('node:crypto');
  const student = verified(await member('STUDENT', { name: 'Ben Değil' }));
  const payload = Buffer.from(JSON.stringify({ uid: String(student.user.id), exp: Date.now() + 3600e3 })).toString('base64url');
  const mac = crypto.createHmac('sha256', 'e2e-secret-e2e-secret-e2e-secret-0001').update('not-me.' + payload).digest('base64url');
  await page.goto('/not-me?token=bad.token');
  await page.click('#nmGo');
  await page.waitFor(`/expired/.test(document.getElementById('nmMsg').textContent)`, { message: 'bad link message' });
  await page.goto(`/not-me?token=${payload}.${mac}`);
  assert.equal(await page.eval(`location.search`), '', 'token taken out of the address');
  await page.click('#nmGo');
  await page.waitFor(`/signed out/.test(document.querySelector('h1').textContent)`, { message: 'signed out' });
  assert.match(await page.eval(`document.querySelector('.nm a.btn').getAttribute('href')`), /^\/reset-password/);
  assert.equal((await api('GET', '/api/me', { token: student.token })).status, 401, 'old session no longer works');
});

scenario('event feedback: after the event an attendee rates it from the email link, and the organiser sees the summary', async (page) => {
  const host = verified(await member('ALUMNI', { name: 'Etkinlik Sahibi' }));
  const guest = verified(await member('STUDENT', { name: 'Katılımcı Öğrenci' }));
  const made = await api('POST', '/api/events', { token: host.token, body: { title: 'Short meetup', startsAt: new Date(Date.now() - 60e3).toISOString(), endsAt: new Date(Date.now() + 4000).toISOString(), location: 'Cafe' } });
  assert.equal(made.status, 201, made.text);
  const id = made.json.event.id;
  const rsvp = await api('POST', `/api/events/${id}/rsvp`, { token: guest.token });
  assert.ok(rsvp.status < 300, rsvp.text);
  await new Promise((r) => setTimeout(r, 4500));
  await page.signIn(guest);
  await page.goto(`/events/${id}?rate=4#feedback`);
  await page.waitFor(`document.getElementById('fbForm')`, { message: 'feedback form' });
  assert.equal(await page.eval(`document.querySelector('input[name=fbRating]:checked').value`), '4', 'rating from the email link is preselected');
  await page.fill('#fbComment', 'Great talk, more like this.');
  await page.eval(`document.getElementById('fbForm').requestSubmit(), true`);
  await page.waitFor(`/saved/.test(document.getElementById('fbMsg').textContent)`, { message: 'saved' });

  await page.signIn(host);
  await page.goto(`/events/${id}`);
  await page.waitFor(`document.getElementById('feedbackSummary')`, { message: 'organiser summary' });
  const text = await page.text('#feedbackSummary');
  assert.match(text, /4\.0/);
  assert.match(text, /Great talk/);
  assert.equal(await page.eval(`document.querySelector('#feedbackSummary tr[data-stars="4"] td:last-child').textContent`), '1', 'the rating is counted on the 4-star row');
  assert.equal(await page.eval(`document.querySelector('#feedbackSummary tr[data-stars="3"] td:last-child').textContent`), '0');
});
