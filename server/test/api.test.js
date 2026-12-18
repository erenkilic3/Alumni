/**
 * End-to-end API tests. Boots the real server on a free port with the in-memory
 * store (no database, no outgoing email) and exercises it over HTTP.
 *
 *   npm test
 *   TEST_DATABASE_URL=postgres://user:pw@localhost:5432/scratch npm test   # against PostgreSQL
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

let server;
let BASE;

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.unref();
  srv.on('error', reject);
  srv.listen(0, () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
});

// Each test calls from its own address (through the trusted local proxy), so the
// per-address API limit (600 a minute) applies to one test, not to the whole run.
let testNo = 0;
beforeEach(() => { testNo += 1; });

async function api(method, url, { body, token, headers = {}, raw } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      'X-Forwarded-For': `10.66.${Math.floor(testNo / 250)}.${(testNo % 250) + 1}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual'
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* HTML or empty */ }
  return { status: res.status, headers: res.headers, json, text };
}

const uid = Date.now().toString(36);
const users = {};

let signups = 0;
async function register(key, role, extra = {}) {
  const email = `${key}.${uid}@test.local`;
  // Each sign-up comes from its own address (through the trusted local proxy), so the
  // sign-up rate limit, which is per address, does not cap how many members tests create.
  signups += 1;
  const res = await api('POST', '/api/register', {
    headers: { 'X-Forwarded-For': `10.77.${Math.floor(signups / 250)}.${signups % 250 + 1}` },
    body: { name: `${key[0].toUpperCase()}${key.slice(1)} Tester`, email, password: 'password123', role, department: 'Computer Engineering', ...extra }
  });
  assert.equal(res.status, 201, `register ${key}: ${res.text}`);
  users[key] = { email, token: res.json.token, user: res.json.user, alumni: res.json.alumniProfile, devVerifyToken: res.json.devVerifyToken };
  return users[key];
}

/**
 * A token for an admin. The in-memory store ships one admin (password set through the
 * development reset flow); on PostgreSQL a test member is promoted directly.
 */
async function adminToken() {
  if (process.env.TEST_DATABASE_URL) {
    const member = users.host; // promoted rather than registered: sign-ups are rate limited
    const { Client } = require('pg');
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    await client.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [String(member.user.id)]);
    await client.end();
    return member.token;
  }
  // Once per run: a password reset signs out the admin's other sessions, and sign-ins are rate limited.
  if (adminToken.cached) return adminToken.cached;
  const forgot = await api('POST', '/api/forgot-password', { body: { email: 'eren@alumni.edu' } });
  await api('POST', '/api/reset-password', { body: { token: forgot.json.devResetToken, password: 'password123', confirmPassword: 'password123' } });
  adminToken.cached = (await api('POST', '/api/login', { body: { email: 'eren@alumni.edu', password: 'password123' } })).json.token;
  return adminToken.cached;
}

// A stand-in push service: records what the API sends to subscribed browsers.
const pushInbox = [];
let pushReceiver;
let PUSH_ORIGIN;

before(async () => {
  pushReceiver = require('node:http').createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      pushInbox.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.statusCode = req.url.includes('/gone') ? 410 : 201;
      res.end();
    });
  });
  await new Promise((r) => pushReceiver.listen(0, '127.0.0.1', r));
  PUSH_ORIGIN = `http://127.0.0.1:${pushReceiver.address().port}`;
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'index.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      MONITOR_NOTIFY_IN_TESTS: '1',
      PUSH_TEST_ORIGIN: PUSH_ORIGIN,
      LIVE_WAIT_MS: '1500',
      DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://invalid:invalid@127.0.0.1:1/none',
      DB_HOST: '127.0.0.1',
      DB_PORT: '1',
      SEED_DEMO_DATA: 'false',
      AUTH_SECRET: 'test-secret-for-node-test',
      MAIL_PROVIDER: 'none',
      MAILTRAP_API_TOKEN: '',
      RESEND_API_KEY: '',
      BREVO_API_KEY: '',
      CLIENT_URL: 'http://allowed.example'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });

  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(BASE + '/api/health');
      if (res.ok) return;
    } catch (_) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start:\n' + log);
});

after(() => { if (server) server.kill(); if (pushReceiver) pushReceiver.close(); });

// ---------------------------------------------------------------- platform

test('health check answers 200', async () => {
  const res = await api('GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.status, 'ok');
});

test('security headers are set and the framework is not advertised', async () => {
  const res = await api('GET', '/api/health');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.match(res.headers.get('cache-control') || '', /no-store/);
});

test('CORS allows the configured client and refuses other origins', async () => {
  const ok = await api('GET', '/api/health', { headers: { Origin: 'http://allowed.example' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://allowed.example');
  const evil = await api('GET', '/api/health', { headers: { Origin: 'https://evil.example' } });
  assert.notEqual(evil.headers.get('access-control-allow-origin'), 'https://evil.example');
});

test('unknown API routes return 404 JSON', async () => {
  const res = await api('GET', '/api/definitely-not-here');
  assert.equal(res.status, 404);
  assert.equal(res.json.success, false);
});

test('malformed JSON is a 400, an oversized body is a 413', async () => {
  const bad = await api('POST', '/api/login', { raw: '{not json', headers: { 'Content-Type': 'application/json' } });
  assert.equal(bad.status, 400);
  const big = await api('POST', '/api/login', { body: { email: 'x@y.z', password: 'a'.repeat(2 * 1024 * 1024) } });
  assert.equal(big.status, 413);
});

test('favicon is served', async () => {
  const res = await api('GET', '/favicon.ico');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /svg/);
});

// ---------------------------------------------------------------- auth

test('registration validates input and never returns the password hash', async () => {
  const weak = await api('POST', '/api/register', { body: { name: 'W', email: `weak.${uid}@test.local`, password: '1', role: 'STUDENT' } });
  assert.equal(weak.status, 400);

  const student = await register('student', 'STUDENT');
  assert.ok(student.token.startsWith('as_tok_'));
  assert.equal(student.user.password, undefined);
  assert.equal(student.user.passwordHash, undefined);

  const dup = await api('POST', '/api/register', { body: { name: 'Dup', email: student.email, password: 'password123', role: 'STUDENT' } });
  assert.ok(dup.status === 409 || dup.status === 400, `duplicate email should be rejected, got ${dup.status}`);
});

test('nobody can register themselves as an admin', async () => {
  const res = await api('POST', '/api/register', { body: { name: 'Sneaky', email: `sneaky.${uid}@test.local`, password: 'password123', role: 'ADMIN' } });
  if (res.status === 201) assert.notEqual(String(res.json.user.role).toUpperCase(), 'ADMIN');
});

test('login works with the right password and fails with the wrong one', async () => {
  await register('alumna', 'ALUMNI', { graduationYear: 2019, company: 'Acme', jobTitle: 'Engineer', isMentor: true });
  const ok = await api('POST', '/api/login', { body: { email: users.alumna.email, password: 'password123' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.token);
  const bad = await api('POST', '/api/login', { body: { email: users.alumna.email, password: 'wrong-password' } });
  assert.equal(bad.status, 401);
});

test('forged and tampered tokens are rejected', async () => {
  const forged = await api('GET', '/api/me/messages', { token: 'as_tok_eyJpZCI6IjEifQ.fake' });
  assert.equal(forged.status, 401);
  const t = users.student.token;
  const tampered = t.slice(0, -2) + (t.endsWith('A') ? 'BB' : 'AA');
  const res = await api('GET', '/api/me/messages', { token: tampered });
  assert.equal(res.status, 401);
});

test('logout revokes the token', async () => {
  const temp = await register('temp', 'STUDENT');
  const before = await api('GET', '/api/me/messages', { token: temp.token });
  assert.equal(before.status, 200);
  const out = await api('POST', '/api/logout', { token: temp.token });
  assert.equal(out.status, 200);
  const after = await api('GET', '/api/me/messages', { token: temp.token });
  assert.equal(after.status, 401);
});

test('repeated failed logins for one account are rate limited', async () => {
  const email = `bruteforce.${uid}@test.local`;
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await api('POST', '/api/login', { body: { email, password: 'wrong' } });
  }
  assert.equal(last.status, 429);
  const other = await api('POST', '/api/login', { body: { email: users.alumna.email, password: 'password123' } });
  assert.equal(other.status, 200, 'other accounts must not be locked out');
});

// ---------------------------------------------------------------- access control

test('admin-only pages and writes are refused to others', async () => {
  const guestUsers = await api('GET', '/users');
  assert.equal(guestUsers.status, 401);
  const studentPost = await api('POST', '/announcements', { token: users.student.token, body: { title: 'x', content: 'y' } });
  assert.equal(studentPost.status, 403);
  const guestDelete = await api('DELETE', `/api/alumni/${users.alumna.alumni.id}`);
  assert.equal(guestDelete.status, 401);
});

test('non-admins browsing management pages are sent to the public site', async () => {
  const html = { Accept: 'text/html' };
  const cases = [
    ['/announcements', /\/news$/],
    ['/announcements/1', /\/news\/1$/],
    ['/alumni', /\/$/],
    [`/alumni/${users.alumna.alumni.id}`, new RegExp(`/people/${users.alumna.alumni.id}$`)]
  ];
  for (const [url, target] of cases) {
    const res = await api('GET', url, { token: users.student.token, headers: html });
    assert.equal(res.status, 302, url);
    assert.match(res.headers.get('location'), target, url);
  }

  // Clients asking for JSON are not redirected, and see no write controls.
  const json = await api('GET', '/announcements/1', { headers: { Accept: 'application/json' } });
  assert.notEqual(json.status, 302);
  const plain = await api('GET', '/announcements', { headers: { Accept: 'text/plain' } });
  assert.equal(plain.status, 200);
  assert.match(plain.text, /id="ssr-readonly"/);
});

test('users cannot edit someone else\'s account or promote themselves', async () => {
  const other = await api('PATCH', `/api/user/${users.alumna.user.id}`, { token: users.student.token, body: { name: 'Hacked' } });
  assert.equal(other.status, 403);
  const self = await api('PATCH', `/api/user/${users.student.user.id}`, { token: users.student.token, body: { role: 'ADMIN' } });
  assert.ok(self.status < 500);
  const me = await api('POST', '/api/login', { body: { email: users.student.email, password: 'password123' } });
  assert.notEqual(String(me.json.user.role).toUpperCase(), 'ADMIN');
});

test('public endpoints never reveal another user\'s email', async () => {
  const id = users.alumna.user.id;
  for (const url of [`/api/users/${id}/jobs`, `/api/users/${id}/alumni`, `/api/users/${id}/announcements`, `/api/alumni/${users.alumna.alumni.id}`, '/api/alumni']) {
    const guest = await api('GET', url);
    assert.ok(!guest.text.includes(users.alumna.email), `${url} leaked an email to a guest`);
    const other = await api('GET', url, { token: users.student.token });
    assert.ok(!other.text.includes(users.alumna.email), `${url} leaked an email to another user`);
  }
});

// ---------------------------------------------------------------- contact

test('contacting an alumnus: validation, delivery, inbox and privacy', async () => {
  const alumniId = users.alumna.alumni.id;
  const url = `/api/alumni/${encodeURIComponent(alumniId)}/contact`;

  assert.equal((await api('POST', url, { body: { message: 'Hello there, long enough.' } })).status, 401);
  assert.equal((await api('POST', url, { token: users.student.token, body: { message: 'short' } })).status, 400);
  assert.equal((await api('POST', url, { token: users.alumna.token, body: { message: 'Messaging my own profile.' } })).status, 400);
  assert.equal((await api('POST', '/api/alumni/does-not-exist/contact', { token: users.student.token, body: { message: 'Hello there, long enough.' } })).status, 404);

  const sent = await api('POST', url, { token: users.student.token, body: { message: 'Could you share advice on <b>interviews</b>?' } });
  assert.equal(sent.status, 201, sent.text);
  const again = await api('POST', url, { token: users.student.token, body: { message: 'Second message within a day.' } });
  assert.equal(again.status, 201, 'writing again continues the conversation');
  assert.equal(again.json.conversationId, sent.json.conversationId);

  const inbox = await api('GET', '/api/me/messages', { token: users.alumna.token });
  assert.equal(inbox.status, 200);
  assert.equal(inbox.json.unread, 1);
  const msg = inbox.json.messages[0];
  assert.equal(msg.fromEmail, users.student.email);

  const studentInbox = await api('GET', '/api/me/messages', { token: users.student.token });
  assert.equal(studentInbox.json.count, 0, 'the sender must not see the recipient\'s inbox');

  const snoop = await api('PATCH', `/api/me/messages/${msg.id}`, { token: users.student.token, body: { isRead: true } });
  assert.equal(snoop.status, 404);

  const read = await api('PATCH', `/api/me/messages/${msg.id}`, { token: users.alumna.token, body: { isRead: true } });
  assert.equal(read.status, 200);
  assert.equal((await api('GET', '/api/me/messages', { token: users.alumna.token })).json.unread, 0);

  // Conversation: both sides read and reply in the app.
  const convoUrl = `/api/me/conversations/${msg.id}`;
  const thread = await api('GET', convoUrl, { token: users.alumna.token });
  assert.equal(thread.status, 200);
  assert.equal(thread.json.messages.length, 2);
  assert.match(thread.json.messages[0].body, /<b>interviews<\/b>/, 'stored as typed; escaping is the client\'s job');

  const reply = await api('POST', `${convoUrl}/messages`, { token: users.alumna.token, body: { message: 'Happy to help — when are you free?' } });
  assert.equal(reply.status, 201);
  assert.equal((await api('GET', '/api/me/unread', { token: users.student.token })).json.unread, 1);
  const studentList = await api('GET', '/api/me/conversations', { token: users.student.token });
  assert.equal(studentList.json.conversations[0].unread, true);
  assert.equal(studentList.json.conversations[0].withName, users.alumna.user.name);
  const studentView = await api('GET', convoUrl, { token: users.student.token });
  assert.equal(studentView.json.messages.length, 3);
  assert.equal(studentView.json.messages[2].mine, false);
  assert.equal((await api('GET', '/api/me/unread', { token: users.student.token })).json.unread, 0);

  await api('POST', `${convoUrl}/messages`, { token: users.student.token, body: { message: 'Thursday afternoon works.' } });
  assert.equal((await api('GET', '/api/me/unread', { token: users.alumna.token })).json.unread, 1);
  assert.equal((await api('POST', `${convoUrl}/messages`, { token: users.student.token, body: { message: '   ' } })).status, 400);

  const stranger = await register('stranger', 'STUDENT');
  assert.equal((await api('GET', convoUrl, { token: stranger.token })).status, 404);
  assert.equal((await api('POST', `${convoUrl}/messages`, { token: stranger.token, body: { message: 'Let me in' } })).status, 404);
  assert.equal((await api('GET', convoUrl)).status, 401);

  const del = await api('DELETE', `/api/me/messages/${msg.id}`, { token: users.alumna.token });
  assert.equal(del.status, 200);
  assert.equal((await api('GET', '/api/me/messages', { token: users.alumna.token })).json.count, 0);
});

// ---------------------------------------------------------------- photos

test('profile photos: owner uploads, others cannot, fakes are rejected', async () => {
  const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const url = `/api/alumni/${users.alumna.alumni.id}/avatar`;

  assert.equal((await api('PUT', url, { body: { image: jpeg } })).status, 401);
  assert.equal((await api('PUT', url, { token: users.student.token, body: { image: jpeg } })).status, 403);
  const fake = 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64');
  assert.equal((await api('PUT', url, { token: users.alumna.token, body: { image: fake } })).status, 400);
  assert.equal((await api('PUT', url, { token: users.alumna.token, body: { image: 'data:image/svg+xml;base64,PHN2Zz4=' } })).status, 400);

  const up = await api('PUT', url, { token: users.alumna.token, body: { image: jpeg } });
  assert.equal(up.status, 200, up.text);
  assert.match(up.json.avatar, /^\/api\/avatars\//);
  const profile = await api('GET', `/api/alumni/${users.alumna.alumni.id}`);
  assert.equal(profile.json.alumni.avatar, up.json.avatar);

  const img = await fetch(BASE + up.json.avatar);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.match(img.headers.get('cache-control'), /max-age/);

  assert.equal((await api('DELETE', url, { token: users.alumna.token })).status, 200);
  assert.equal((await fetch(BASE + up.json.avatar)).status, 404);
});

// ---------------------------------------------------------------- jobs

test('alumni can post jobs, students can apply once, only the owner manages them', async () => {
  const job = await api('POST', '/api/jobs', {
    token: users.alumna.token,
    body: { title: 'Backend Intern', company: 'Acme', location: 'Remote', type: 'Internship', description: 'Build APIs with us for the summer.' }
  });
  assert.ok(job.status === 201 || job.status === 200, job.text);
  const jobData = job.json.data || job.json.job || job.json;
  const jobId = jobData.id;
  assert.ok(jobId, 'job id returned');
  assert.equal(jobData.postedBy, users.alumna.user.name, 'job is credited to the poster');
  assert.equal(jobData.alumniId, users.alumna.alumni.id, 'job links to the poster\'s profile');

  const studentPost = await api('POST', '/api/jobs', { token: users.student.token, body: { title: 'x', company: 'y', description: 'z' } });
  assert.equal(studentPost.status, 403);

  const apply = await api('POST', '/api/applications', {
    token: users.student.token,
    body: { jobId, coverLetter: 'I would love to join the team for the summer.' }
  });
  assert.ok(apply.status === 201 || apply.status === 200, apply.text);
  const appId = (apply.json.application || apply.json.data || apply.json).id;
  const review = await api('PATCH', `/api/applications/${appId}`, { token: users.alumna.token, body: { status: 'SHORTLISTED' } });
  assert.equal(review.status, 200, review.text);
  const mine = await api('GET', '/api/applications', { token: users.student.token });
  assert.equal(mine.json.applications.find((a) => a.id === appId).status, 'SHORTLISTED');
  const selfPromote = await api('PATCH', `/api/applications/${appId}`, { token: users.student.token, body: { status: 'ACCEPTED' } });
  assert.equal(selfPromote.status, 403, 'applicants cannot set their own status');

  const twice = await api('POST', '/api/applications', { token: users.student.token, body: { jobId, coverLetter: 'Applying a second time.' } });
  assert.ok(twice.status >= 400 && twice.status < 500, `duplicate application should be refused, got ${twice.status}`);

  const ownJob = await api('POST', '/api/applications', { token: users.alumna.token, body: { jobId, coverLetter: 'Applying to my own job.' } });
  assert.equal(ownJob.status, 400);

  const late = await register('late', 'STUDENT');
  await api('PATCH', `/api/jobs/${jobId}`, { token: users.alumna.token, body: { status: 'CLOSED' } });
  const closed = await api('POST', '/api/applications', { token: late.token, body: { jobId, coverLetter: 'Is it too late?' } });
  assert.equal(closed.status, 409);

  const outsider = await register('outsider', 'ALUMNI', { graduationYear: 2015 });
  const hijack = await api('PATCH', `/api/jobs/${jobId}`, { token: outsider.token, body: { status: 'CLOSED' } });
  assert.equal(hijack.status, 403);
});

// ---------------------------------------------------------------- email verification

test('email verification: new accounts start unverified and confirm through a signed link', async () => {
  const email = `verify.${uid}@test.local`;
  const reg = await api('POST', '/api/register', { body: { name: 'Vera Tester', email, password: 'password123', role: 'STUDENT' } });
  assert.equal(reg.status, 201);
  assert.equal(reg.json.user.emailVerified, false);
  const token = reg.json.devVerifyToken;
  assert.ok(token, 'sign-up sends a confirmation link (token exposed outside production)');

  // Tampered and empty links are refused.
  const tampered = await api('POST', '/api/verify-email', { body: { token: token.slice(0, -2) + (token.endsWith('A') ? 'BB' : 'AA') } });
  assert.equal(tampered.status, 400);
  assert.equal((await api('POST', '/api/verify-email', { body: {} })).status, 400);
  // A session token is not a confirmation link.
  assert.equal((await api('POST', '/api/verify-email', { body: { token: reg.json.token } })).status, 400);

  const ok = await api('POST', '/api/verify-email', { body: { token } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.emailVerified, true);

  const me = await api('GET', '/api/me', { token: reg.json.token });
  assert.equal(me.json.user.emailVerified, true);
  const again = await api('POST', '/api/me/verify-email', { token: reg.json.token });
  assert.equal(again.json.alreadyVerified, true);

  // Resending requires sign-in.
  assert.equal((await api('POST', '/api/me/verify-email')).status, 401);
});

test('email verification: changing the address invalidates older links', async () => {
  const email = `move.${uid}@test.local`;
  const reg = await api('POST', '/api/register', { body: { name: 'Mo Tester', email, password: 'password123', role: 'STUDENT' } });
  const oldToken = reg.json.devVerifyToken;
  const moved = await api('PATCH', `/api/user/${reg.json.user.id}`, { token: reg.json.token, body: { email: `moved.${uid}@test.local` } });
  assert.ok(moved.status < 300, moved.text);
  assert.equal((await api('POST', '/api/verify-email', { body: { token: oldToken } })).status, 400);

  const resend = await api('POST', '/api/me/verify-email', { token: reg.json.token });
  assert.equal(resend.status, 200, resend.text);
  assert.ok(resend.json.devVerifyToken);
  const ok = await api('POST', '/api/verify-email', { body: { token: resend.json.devVerifyToken } });
  assert.equal(ok.status, 200);
});

test('alumni profiles say whether the owner is a verified graduate and confirmed their email', async () => {
  const res = await api('GET', `/api/alumni/${users.alumna.alumni.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.json.alumni.verified, false);
  assert.equal(res.json.alumni.emailConfirmed, false);
});

// ---------------------------------------------------------------- notifications

async function waitFor(fn, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

test('notifications: posters hear about applications, applicants about status changes', async () => {
  const poster = await register('notifposter', 'ALUMNI', { graduationYear: 2016, company: 'Globex' });
  const seeker = await register('notifseeker', 'STUDENT');
  const job = await api('POST', '/api/jobs', {
    token: poster.token,
    body: { title: 'Data Intern', company: 'Globex', location: 'Remote', type: 'Internship', description: 'Help us analyse data this summer.' }
  });
  const jobId = (job.json.data || job.json.job || job.json).id;

  assert.equal((await api('GET', '/api/me/notifications')).status, 401);
  const empty = await api('GET', '/api/me/notifications', { token: seeker.token });
  assert.equal(empty.json.unread, 0);

  const apply = await api('POST', '/api/applications', { token: seeker.token, body: { jobId, coverLetter: 'I enjoy working with data and would love to help.' } });
  const appId = (apply.json.application || apply.json).id;

  const received = await waitFor(async () => {
    const r = await api('GET', '/api/me/notifications', { token: poster.token });
    return r.json.notifications.find((n) => n.type === 'application_received') && r.json;
  });
  assert.ok(received, 'poster is notified');
  const note = received.notifications.find((n) => n.type === 'application_received');
  assert.equal(note.data.jobTitle, 'Data Intern');
  assert.equal(note.data.applicantName, 'Notifseeker Tester');
  assert.equal(note.link, `/jobs/${jobId}`);
  assert.equal(note.read, false);

  const unread = await api('GET', '/api/me/unread', { token: poster.token });
  assert.ok(unread.json.notifications >= 1, 'nav badge count includes notifications');

  await api('PATCH', `/api/applications/${appId}`, { token: poster.token, body: { status: 'ACCEPTED' } });
  const status = await waitFor(async () => {
    const r = await api('GET', '/api/me/notifications', { token: seeker.token });
    return r.json.notifications.find((n) => n.type === 'application_status');
  });
  assert.ok(status, 'applicant is notified');
  assert.equal(status.data.status, 'ACCEPTED');

  // Marking read is scoped to your own notifications.
  const foreign = await api('POST', '/api/me/notifications/read', { token: seeker.token, body: { ids: [note.id] } });
  assert.equal(foreign.json.updated, 0);
  const one = await api('POST', '/api/me/notifications/read', { token: poster.token, body: { ids: [note.id] } });
  assert.equal(one.json.updated, 1);
  const all = await api('POST', '/api/me/notifications/read', { token: seeker.token, body: {} });
  assert.equal(all.json.unread, 0);
});

// ---------------------------------------------------------------- personal data

test('members can download their data and delete their account', async () => {
  const leaver = await register('leaver', 'ALUMNI', { graduationYear: 2014, company: 'Initech', isMentor: true });
  const friend = await register('friend', 'STUDENT');

  const job = await api('POST', '/api/jobs', {
    token: leaver.token,
    body: { title: 'QA Intern', company: 'Initech', location: 'Remote', type: 'Internship', description: 'Test our product with us this summer.' }
  });
  const jobId = (job.json.data || job.json.job || job.json).id;
  await api('POST', '/api/applications', { token: friend.token, body: { jobId, coverLetter: 'I am careful and curious, a good fit for QA.' } });
  const msg = await api('POST', `/api/alumni/${leaver.alumni.id}/contact`, { token: friend.token, body: { message: 'Hello! Could I ask about your career path?' } });
  assert.ok(msg.status < 300, msg.text);

  // Export
  assert.equal((await api('GET', '/api/me/export')).status, 401);
  const exp = await api('GET', '/api/me/export', { token: leaver.token });
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get('content-disposition'), /attachment; filename="alumnisphere-my-data-/);
  const data = JSON.parse(exp.text);
  assert.equal(data.account.email, leaver.email);
  assert.equal(data.alumniProfile.id, leaver.alumni.id);
  assert.equal(data.jobsPosted.length, 1);
  assert.equal(data.jobsPosted[0].applicationsReceived, 1);
  assert.equal(data.conversations.length, 1);
  assert.equal(data.conversations[0].messages[0].from, 'them');
  assert.ok(!/applicantEmail/.test(JSON.stringify(data.jobsPosted)), 'applicants\' details are not exported to the poster');

  // Delete: needs the right password
  assert.equal((await api('DELETE', '/api/me', { token: leaver.token, body: { password: 'wrong-password' } })).status, 403);
  assert.equal((await api('DELETE', '/api/me', { token: leaver.token, body: {} })).status, 403);
  const del = await api('DELETE', '/api/me', { token: leaver.token, body: { password: 'password123' } });
  assert.equal(del.status, 200, del.text);
  assert.equal(del.json.jobs, 1);
  assert.equal(del.json.conversations, 1);

  // Gone everywhere
  assert.equal((await api('GET', '/api/me', { token: leaver.token })).status, 401);
  assert.equal((await api('POST', '/api/login', { body: { email: leaver.email, password: 'password123' } })).status, 401);
  assert.equal((await api('GET', `/api/alumni/${leaver.alumni.id}`)).status, 404);
  assert.equal((await api('GET', `/api/jobs/${jobId}`)).status, 404);
  const friendApps = await api('GET', '/api/applications', { token: friend.token });
  assert.equal(friendApps.json.applications.filter((a) => a.jobId === jobId).length, 0);
  const friendConvos = await api('GET', '/api/me/conversations', { token: friend.token });
  assert.equal((friendConvos.json.conversations || []).length, 0);
  // The same email can register again.
  const again = await api('POST', '/api/register', { body: { name: 'Leaver Again', email: leaver.email, password: 'password123', role: 'STUDENT' } });
  assert.equal(again.status, 201, again.text);
});

test('events: alumni organise, members RSVP within capacity, attendees hear about changes', async () => {
  const host = await register('host', 'ALUMNI', { graduationYear: 2012, company: 'Umbrella' });
  const s1 = await register('guest1', 'STUDENT');
  const s2 = await register('guest2', 'STUDENT');
  const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
  const body = { title: 'Career night', description: 'Talks and networking.', location: 'Main hall', startsAt: soon(48), endsAt: soon(50), capacity: 1 };

  // Who can create, and validation
  assert.equal((await api('POST', '/api/events', { body })).status, 401);
  assert.equal((await api('POST', '/api/events', { token: s1.token, body })).status, 403);
  assert.equal((await api('POST', '/api/events', { token: host.token, body: { ...body, title: '' } })).status, 400);
  assert.equal((await api('POST', '/api/events', { token: host.token, body: { ...body, startsAt: soon(-24) } })).status, 400);
  assert.equal((await api('POST', '/api/events', { token: host.token, body: { ...body, endsAt: soon(47) } })).status, 400);
  assert.equal((await api('POST', '/api/events', { token: host.token, body: { ...body, location: '', onlineUrl: 'javascript:alert(1)' } })).status, 400);
  const created = await api('POST', '/api/events', { token: host.token, body });
  assert.equal(created.status, 201, created.text);
  const id = created.json.event.id;
  assert.equal(created.json.event.organizerName, host.user.name);

  // Everyone else hears about it
  const n1 = await api('GET', '/api/me/notifications', { token: s1.token });
  assert.ok(n1.json.notifications.some((n) => n.type === 'event' && n.data.eventId === id));

  // Public list and detail; attendees only for members
  const list = await api('GET', '/api/events');
  assert.ok(list.json.events.some((e) => e.id === id && e.goingCount === 0));
  assert.equal((await api('GET', `/api/events/${id}`)).json.attendees, null);

  // RSVP with capacity 1
  assert.equal((await api('POST', `/api/events/${id}/rsvp`)).status, 401);
  const going = await api('POST', `/api/events/${id}/rsvp`, { token: s1.token });
  assert.equal(going.status, 201, going.text);
  assert.equal(going.json.event.going, true);
  assert.equal(going.json.event.full, true);
  assert.equal((await api('POST', `/api/events/${id}/rsvp`, { token: s1.token })).status, 200, 'second RSVP is a no-op');
  assert.equal((await api('POST', `/api/events/${id}/rsvp`, { token: s2.token })).status, 409, 'full');
  const detail = await api('GET', `/api/events/${id}`, { token: s2.token });
  assert.deepEqual(detail.json.attendees.map((a) => a.userId), [String(s1.user.id)]);
  assert.ok(!JSON.stringify(detail.json).includes(s1.email), 'attendee emails are not exposed');

  // Organiser rules
  assert.equal((await api('PATCH', `/api/events/${id}`, { token: s1.token, body: { title: 'Hijack' } })).status, 403);
  assert.equal((await api('PATCH', `/api/events/${id}`, { token: host.token, body: { capacity: 0 } })).status, 400);
  const moved = await api('PATCH', `/api/events/${id}`, { token: host.token, body: { location: 'Room 101', capacity: 2 } });
  assert.equal(moved.status, 200, moved.text);
  const n2 = await api('GET', '/api/me/notifications', { token: s1.token });
  assert.ok(n2.json.notifications.some((n) => n.type === 'event_changed' && n.data.eventId === id), 'attendee told about the change');
  assert.equal((await api('POST', `/api/events/${id}/rsvp`, { token: s2.token })).status, 201, 'room after raising capacity');

  // Calendar file
  const ics = await api('GET', `/api/events/${id}/ics`);
  assert.equal(ics.status, 200);
  assert.match(ics.headers.get('content-type'), /text\/calendar/);
  assert.match(ics.text, /BEGIN:VEVENT[\s\S]*SUMMARY:Career night[\s\S]*LOCATION:Room 101/);

  // Leaving and cancelling
  const left = await api('DELETE', `/api/events/${id}/rsvp`, { token: s2.token });
  assert.equal(left.json.event.going, false);
  assert.equal((await api('DELETE', `/api/events/${id}`, { token: s1.token })).status, 403);
  assert.equal((await api('DELETE', `/api/events/${id}`, { token: host.token })).status, 200);
  assert.equal((await api('GET', `/api/events/${id}`)).status, 404);
  const n3 = await api('GET', '/api/me/notifications', { token: s1.token });
  assert.ok(n3.json.notifications.some((n) => n.type === 'event_cancelled' && n.data.eventId === id), 'attendee told about the cancellation');
  assert.equal((await api('GET', '/api/events/abc')).status, 404);
});

test('deleting an account removes the events it organised and its RSVPs', async () => {
  const host = await register('host2', 'ALUMNI', { graduationYear: 2011 });
  const guest = users.guest2; // registering is rate limited, so reuse members from the test above
  const startsAt = new Date(Date.now() + 72 * 3600e3).toISOString();
  const e1 = (await api('POST', '/api/events', { token: host.token, body: { title: 'Reunion', onlineUrl: 'https://meet.example/x', startsAt } })).json.event;
  const other = users.host;
  const e2 = (await api('POST', '/api/events', { token: other.token, body: { title: 'Panel', location: 'Hall B', startsAt } })).json.event;
  await api('POST', `/api/events/${e2.id}/rsvp`, { token: guest.token });
  await api('POST', `/api/events/${e1.id}/rsvp`, { token: guest.token });

  const exp = JSON.parse((await api('GET', '/api/me/export', { token: guest.token })).text);
  assert.equal(exp.eventsGoing.length, 2);
  assert.equal(JSON.parse((await api('GET', '/api/me/export', { token: host.token })).text).eventsOrganised.length, 1);

  assert.equal((await api('DELETE', '/api/me', { token: host.token, body: { password: 'password123' } })).status, 200);
  assert.equal((await api('GET', `/api/events/${e1.id}`)).status, 404);
  assert.equal((await api('DELETE', '/api/me', { token: guest.token, body: { password: 'password123' } })).status, 200);
  assert.equal((await api('GET', `/api/events/${e2.id}`)).json.event.goingCount, 0);
});

test('mentorship: request a mentor, accept into a conversation, decline, withdraw and end', async () => {
  // Registration is rate limited per network, so this reuses members from earlier tests.
  const mentor = users.alumna;      // registered with isMentor: true
  const mentee = users.student;
  const other = users.guest1;
  const notMentor = users.host;     // alumni without isMentor
  const ask = (who, alumniId, body) => api('POST', `/api/alumni/${alumniId}/mentorship`, { token: who && who.token, body });
  const good = { topic: 'CV_INTERVIEWS', message: 'I am preparing for backend interviews and would love your advice.' };

  assert.equal((await ask(null, mentor.alumni.id, good)).status, 401);
  assert.equal((await ask(mentee, mentor.alumni.id, { ...good, message: 'too short' })).status, 400);
  assert.equal((await ask(mentee, mentor.alumni.id, { ...good, topic: 'NOPE' })).status, 400);
  assert.equal((await ask(mentee, notMentor.alumni.id, good)).status, 409, 'not a mentor');
  assert.equal((await ask(mentor, mentor.alumni.id, good)).status, 400, 'not yourself');

  const req1 = await ask(mentee, mentor.alumni.id, good);
  assert.equal(req1.status, 201, req1.text);
  const id = req1.json.mentorship.id;
  assert.equal(req1.json.mentorship.status, 'PENDING');
  assert.equal((await ask(mentee, mentor.alumni.id, good)).status, 409, 'one open request per mentor');

  // Mentor sees it, with a notification; no emails exposed.
  const mine = await api('GET', '/api/me/mentorships', { token: mentor.token });
  assert.equal(mine.json.pending >= 1, true);
  const row = mine.json.asMentor.find((m) => m.id === id);
  assert.equal(row.mentee.name, mentee.user.name);
  assert.ok(!JSON.stringify(mine.json).includes(mentee.email), 'no emails');
  const n = await api('GET', '/api/me/notifications', { token: mentor.token });
  assert.ok(n.json.notifications.some((x) => x.type === 'mentorship_request' && x.data.mentorshipId === id));

  // Only the mentor answers; the mentee cannot accept their own request.
  assert.equal((await api('POST', `/api/mentorships/${id}/accept`, { token: mentee.token })).status, 403);
  assert.equal((await api('POST', `/api/mentorships/${id}/accept`, { token: other.token })).status, 404);
  const acc = await api('POST', `/api/mentorships/${id}/accept`, { token: mentor.token, body: { note: 'Happy to help! Send me your CV.' } });
  assert.equal(acc.status, 200, acc.text);
  assert.equal(acc.json.mentorship.status, 'ACCEPTED');
  assert.ok(acc.json.mentorship.conversationId, 'conversation opened');
  assert.equal((await api('POST', `/api/mentorships/${id}/decline`, { token: mentor.token })).status, 409, 'already answered');

  // The conversation has the request and the note; the mentee is notified.
  const convo = await api('GET', `/api/me/conversations/${acc.json.mentorship.conversationId}`, { token: mentee.token });
  assert.equal(convo.status, 200, convo.text);
  assert.match(JSON.stringify(convo.json), /Send me your CV/);
  const n2 = await api('GET', '/api/me/notifications', { token: mentee.token });
  assert.ok(n2.json.notifications.some((x) => x.type === 'mentorship_accepted' && x.link.startsWith('/messages?c=')));

  // Either side can end it; then a new request is possible.
  assert.equal((await api('POST', `/api/mentorships/${id}/end`, { token: mentee.token })).status, 200);
  assert.equal((await api('POST', `/api/mentorships/${id}/end`, { token: mentee.token })).status, 409);
  const n3 = await api('GET', '/api/me/notifications', { token: mentor.token });
  assert.ok(n3.json.notifications.some((x) => x.type === 'mentorship_ended'));

  // Decline and withdraw
  const req2 = await ask(mentee, mentor.alumni.id, { ...good, topic: 'CAREER' });
  assert.equal(req2.status, 201, 'can ask again after ending');
  const dec = await api('POST', `/api/mentorships/${req2.json.mentorship.id}/decline`, { token: mentor.token, body: { note: 'Fully booked this month.' } });
  assert.equal(dec.json.mentorship.status, 'DECLINED');
  const req3 = await ask(other, mentor.alumni.id, good);
  assert.equal((await api('POST', `/api/mentorships/${req3.json.mentorship.id}/withdraw`, { token: mentor.token })).status, 403);
  const wd = await api('POST', `/api/mentorships/${req3.json.mentorship.id}/withdraw`, { token: other.token });
  assert.equal(wd.json.mentorship.status, 'WITHDRAWN');
  assert.equal((await api('POST', '/api/mentorships/abc/accept', { token: mentor.token })).status, 404);

  // Exported with the rest of the member's data.
  const exp = JSON.parse((await api('GET', '/api/me/export', { token: mentee.token })).text);
  assert.ok(exp.mentorshipsAsMentee.length >= 2);
});

test('saved jobs, recommendations and deadline reminders', async () => {
  const poster = users.alumna;   // Computer Engineering graduate
  const student = users.student; // Computer Engineering student
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const post = async (body) => {
    const r = await api('POST', '/api/jobs', { token: poster.token, body: { company: 'Acme', location: 'Istanbul', ...body } });
    assert.ok(r.status < 300, r.text);
    return (r.json.data || r.json.job || r.json).id;
  };
  const intern = await post({ title: 'Software Intern', type: 'Internship', description: 'Build web software with our backend team.', deadline: day(1) });
  const sales = await post({ title: 'Sales Lead', type: 'Full-Time', description: 'Grow our customer base in the region.', deadline: day(30) });

  // Saving
  assert.equal((await api('PUT', `/api/jobs/${intern}/save`)).status, 401);
  assert.equal((await api('PUT', '/api/jobs/does-not-exist/save', { token: student.token })).status, 404);
  assert.equal((await api('PUT', `/api/jobs/${intern}/save`, { token: student.token })).status, 200);
  assert.equal((await api('PUT', `/api/jobs/${intern}/save`, { token: student.token })).status, 200, 'saving twice is fine');
  assert.equal((await api('PUT', `/api/jobs/${sales}/save`, { token: student.token })).status, 200);
  let saved = await api('GET', '/api/me/saved-jobs', { token: student.token });
  assert.deepEqual(saved.json.ids.slice(0, 2).sort(), [intern, sales].sort());
  assert.equal((await api('DELETE', `/api/jobs/${sales}/save`, { token: student.token })).status, 200);
  saved = await api('GET', '/api/me/saved-jobs', { token: student.token });
  assert.ok(saved.json.ids.includes(intern) && !saved.json.ids.includes(sales));

  // Recommendations: the internship in the student's field ranks above the sales role, with reasons.
  const rec = await api('GET', '/api/me/recommended-jobs', { token: student.token });
  assert.equal(rec.status, 200, rec.text);
  const ids = rec.json.recommendations.map((r) => r.job.id);
  assert.ok(ids.indexOf(intern) !== -1 && (ids.indexOf(sales) === -1 || ids.indexOf(intern) < ids.indexOf(sales)), JSON.stringify(ids));
  const reasons = rec.json.recommendations.find((r) => r.job.id === intern).reasons;
  assert.ok(reasons.includes('Internship') && reasons.some((x) => /Computer Engineering/.test(x)), reasons.join(' | '));
  const own = await api('GET', '/api/me/recommended-jobs', { token: poster.token });
  assert.ok(!own.json.recommendations.some((r) => r.job.id === intern), 'own jobs are not recommended');

  // Deadline reminder (admin can run the hourly check on demand)
  const adminTok = await adminToken();
  assert.equal((await api('POST', '/api/admin/job-reminders', { token: student.token })).status, 403);
  const run = await api('POST', '/api/admin/job-reminders', { token: adminTok });
  assert.equal(run.status, 200, run.text);
  assert.ok(run.json.sent >= 1);
  const n = await api('GET', '/api/me/notifications', { token: student.token });
  assert.ok(n.json.notifications.some((x) => x.type === 'job_deadline' && x.data.jobId === intern));
  assert.equal((await api('POST', '/api/admin/job-reminders', { token: adminTok })).json.sent, 0, 'reminded once');
});

test('profiles: links and experience; CVs are private except to posters of jobs applied to', async () => {
  const owner = users.alumna;
  const student = users.student;   // applied to one of owner's jobs earlier
  const stranger = users.guest1;
  const id = owner.alumni.id;

  // Links and experience
  const exp = [
    { title: 'Engineer', company: 'Acme', start: '2019-07', end: '2021-12', description: 'APIs and payments.' },
    { title: 'Staff Engineer', company: 'Globex', start: '2022-01', end: '' }
  ];
  assert.equal((await api('PUT', `/api/alumni/${id}/extras`, { token: student.token, body: { experience: exp } })).status, 403);
  assert.equal((await api('PUT', `/api/alumni/${id}/extras`, { token: owner.token, body: { linkedinUrl: 'https://evil.example/in/x' } })).status, 400);
  assert.equal((await api('PUT', `/api/alumni/${id}/extras`, { token: owner.token, body: { websiteUrl: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await api('PUT', `/api/alumni/${id}/extras`, { token: owner.token, body: { experience: [{ title: 'X', company: 'Y', start: '2022-05', end: '2021-01' }] } })).status, 400);
  const saved = await api('PUT', `/api/alumni/${id}/extras`, { token: owner.token, body: { linkedinUrl: 'linkedin.com/in/alumna', websiteUrl: 'https://alumna.dev', experience: exp } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.linkedinUrl, 'https://linkedin.com/in/alumna');
  assert.equal(saved.json.experience[0].company, 'Globex', 'current role first');
  const pub = await api('GET', `/api/alumni/${id}`);
  assert.equal(pub.json.alumni.experience.length, 2);
  assert.equal(pub.json.alumni.websiteUrl, 'https://alumna.dev/');

  // CV upload
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
  const upload = (who, body, name = 'My CV.pdf') => fetch(`${BASE}/api/me/cv`, {
    method: 'PUT', body, headers: { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent(name), ...(who ? { Authorization: `Bearer ${who.token}` } : {}) }
  });
  assert.equal((await upload(null, pdf)).status, 401);
  assert.equal((await upload(student, Buffer.from('<html>not a pdf</html>'))).status, 400);
  assert.equal((await upload(student, Buffer.concat([pdf, Buffer.alloc(5 * 1024 * 1024)]))).status, 413);
  const up = await upload(student, pdf, 'Öğrenci CV.pdf');
  assert.equal(up.status, 200, await up.clone().text());
  const info = await api('GET', '/api/me/cv/info', { token: student.token });
  assert.equal(info.json.cv.filename, 'Öğrenci CV.pdf');
  assert.equal(info.json.cv.size, pdf.length);

  // Who can download it
  const mine = await fetch(`${BASE}/api/me/cv`, { headers: { Authorization: `Bearer ${student.token}` } });
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get('content-type'), 'application/pdf');
  assert.match(mine.headers.get('content-disposition'), /attachment/);
  assert.equal(mine.headers.get('content-security-policy'), 'sandbox');
  assert.equal(Buffer.from(await mine.arrayBuffer()).toString(), pdf.toString());
  const get = (who) => api('GET', `/api/users/${student.user.id}/cv`, { token: who && who.token });
  assert.equal((await get(null)).status, 401);
  assert.equal((await get(stranger)).status, 404, 'not shared with members unrelated to an application');
  assert.equal((await get(owner)).status, 200, 'the poster of a job the student applied to');

  // The poster sees which applicants have a CV
  const jobs = await api('GET', '/api/jobs');
  const studentApps = (await api('GET', '/api/applications', { token: student.token })).json.applications;
  const ownerJob = jobs.json.jobs.find((j) => String(j.userId) === String(owner.user.id) && studentApps.some((a) => String(a.jobId) === String(j.id)));
  const apps = await api('GET', `/api/jobs/${ownerJob.id}/applications`, { token: owner.token });
  assert.ok(apps.json.applications.some((a) => String(a.userId) === String(student.user.id) && a.applicantHasCv === true), apps.text);

  // Removing
  assert.equal((await api('DELETE', '/api/me/cv', { token: student.token })).status, 200);
  assert.equal((await api('GET', '/api/me/cv/info', { token: student.token })).json.cv, null);
  assert.equal((await get(owner)).status, 404);
});

test('moderation: reports go to the admin queue; blocks stop contact; suspended members are locked out', async () => {
  const reporter = users.guest1;
  const bad = users.outsider;          // alumni with a profile
  const adminTok = await adminToken();

  // Reporting a profile
  const report = (who, body) => api('POST', '/api/reports', { token: who && who.token, body });
  assert.equal((await report(null, { targetType: 'profile', targetId: bad.alumni.id, reason: 'SPAM' })).status, 401);
  assert.equal((await report(reporter, { targetType: 'profile', targetId: bad.alumni.id, reason: 'NOPE' })).status, 400);
  assert.equal((await report(reporter, { targetType: 'profile', targetId: bad.alumni.id, reason: 'OTHER' })).status, 400, 'OTHER needs details');
  assert.equal((await report(reporter, { targetType: 'job', targetId: 'missing', reason: 'SPAM' })).status, 404);
  assert.equal((await report(bad, { targetType: 'profile', targetId: bad.alumni.id, reason: 'SPAM' })).status, 400, 'not your own');
  const first = await report(reporter, { targetType: 'profile', targetId: bad.alumni.id, reason: 'FAKE', details: 'Not a real graduate.' });
  assert.equal(first.status, 201, first.text);
  const again = await report(reporter, { targetType: 'profile', targetId: bad.alumni.id, reason: 'FAKE' });
  assert.equal(again.status, 200);
  assert.equal(again.json.duplicate, true);

  // Reporting a job, which the admin removes
  const job = await api('POST', '/api/jobs', { token: bad.token, body: { title: 'Easy money', company: 'Shady', location: 'Remote', type: 'Full-time', description: 'Send us a fee to apply.' } });
  assert.equal(job.status, 201, job.text);
  const jobId = (job.json.job || job.json.jobPosting || job.json).id;
  assert.equal((await report(reporter, { targetType: 'job', targetId: jobId, reason: 'SCAM' })).status, 201);

  // Admin queue
  assert.equal((await api('GET', '/api/admin/reports', { token: reporter.token })).status, 403);
  const queue = await api('GET', '/api/admin/reports', { token: adminTok });
  assert.equal(queue.status, 200, queue.text);
  const profileReport = queue.json.reports.find((r) => r.targetType === 'profile' && r.targetId === String(bad.alumni.id));
  const jobReport = queue.json.reports.find((r) => r.targetType === 'job' && r.targetId === String(jobId));
  assert.ok(profileReport && jobReport, queue.text);
  assert.equal(profileReport.targetUserId, String(bad.user.id));
  assert.equal(profileReport.reportsAgainstUser, 2);
  assert.equal(profileReport.targetLink, `/people/${bad.alumni.id}`);
  assert.ok(queue.json.openCount >= 2);
  const adminNotes = await api('GET', '/api/me/notifications', { token: adminTok });
  assert.ok((adminNotes.json.notifications || []).some((n) => n.type === 'report_filed'), 'admins are notified');

  const resolve = (id, body) => api('POST', `/api/admin/reports/${id}/resolve`, { token: adminTok, body });
  assert.equal((await resolve(profileReport.id, { action: 'remove' })).status, 400, 'profiles are suspended, not removed');
  const removed = await resolve(jobReport.id, { action: 'remove', note: 'Asks for a fee.' });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(removed.json.resolution, 'removed');
  assert.equal((await api('GET', `/api/jobs/${jobId}`)).status, 404);
  assert.equal((await resolve(jobReport.id, { action: 'dismiss' })).status, 409, 'already handled');

  // Blocking: the reported member can no longer message the reporter's... the other way round
  assert.equal((await api('PUT', `/api/users/${reporter.user.id}/block`, { token: reporter.token })).status, 400, 'not yourself');
  assert.equal((await api('PUT', `/api/users/${bad.user.id}/block`, { token: reporter.token })).status, 200);
  const state = await api('GET', `/api/users/${bad.user.id}/block`, { token: reporter.token });
  assert.deepEqual([state.json.blocked, state.json.contactable], [true, false]);
  const theirView = await api('GET', `/api/users/${reporter.user.id}/block`, { token: bad.token });
  assert.deepEqual([theirView.json.blocked, theirView.json.contactable], [false, false]);
  const msg = await api('POST', `/api/alumni/${bad.alumni.id}/contact`, { token: reporter.token, body: { message: 'Hello there, a question for you.' } });
  assert.equal(msg.status, 403, msg.text);
  const list = await api('GET', '/api/me/blocks', { token: reporter.token });
  assert.equal(list.json.blocks[0].userId, String(bad.user.id));
  assert.equal(list.json.blocks[0].alumniId, String(bad.alumni.id));
  assert.equal((await api('DELETE', `/api/users/${bad.user.id}/block`, { token: reporter.token })).status, 200);
  assert.equal((await api('POST', `/api/alumni/${bad.alumni.id}/contact`, { token: reporter.token, body: { message: 'Hello there, a question for you.' } })).status, 201);

  // Suspension from the report
  const suspended = await resolve(profileReport.id, { action: 'suspend', note: 'Fake profile.' });
  assert.equal(suspended.status, 200, suspended.text);
  const locked = await api('GET', '/api/me/conversations', { token: bad.token });
  assert.equal(locked.status, 401);
  assert.equal(locked.json.suspended, true);
  const login = await api('POST', '/api/login', { body: { email: bad.email, password: 'password123' } });
  assert.equal(login.status, 403);
  assert.match(login.json.error, /suspended/);
  const closed = await api('GET', '/api/admin/reports?status=CLOSED', { token: adminTok });
  assert.ok(closed.json.reports.some((r) => r.id === profileReport.id && r.resolution === 'suspended'));
  const all = await api('GET', '/api/admin/suspensions', { token: adminTok });
  assert.ok(all.json.suspensions[String(bad.user.id)]);

  // Admins can't be suspended; lifting restores access
  const me = (await api('GET', '/api/me', { token: adminTok })).json;
  const adminId = (me.user || me).id;
  assert.equal((await api('PUT', `/api/admin/users/${adminId}/suspension`, { token: adminTok, body: {} })).status, 400);
  assert.equal((await api('DELETE', `/api/admin/users/${bad.user.id}/suspension`, { token: adminTok })).status, 200);
  assert.equal((await api('POST', '/api/login', { body: { email: bad.email, password: 'password123' } })).status, 200);
});

test('audit log: admin changes are recorded with who and what; members and personal actions are not', async () => {
  const adminTok = await adminToken();
  const member = users.guest1;
  const ann = await api('POST', '/api/announcements', { token: adminTok, body: { title: 'Audit check notice', content: 'Testing the audit log entries.', category: 'GENERAL' } });
  assert.ok([200, 201].includes(ann.status), ann.text);
  const annId = (ann.json.announcement || ann.json.data || ann.json).id;
  assert.equal((await api('DELETE', `/api/announcements/${annId}`, { token: adminTok })).status, 200);
  const temp = users.temp || users.stranger;
  await api('PATCH', `/api/users/${temp.user.id}`, { token: adminTok, body: { department: 'Physics' } });
  // A personal action by the admin and a member's own change are not logged
  await api('PUT', `/api/users/${member.user.id}/block`, { token: adminTok });
  await api('DELETE', `/api/users/${member.user.id}/block`, { token: adminTok });
  await api('PATCH', `/api/users/${member.user.id}`, { token: member.token, body: { department: 'Chemistry' } });
  await new Promise((r) => setTimeout(r, 150)); // entries are written when the response finishes

  assert.equal((await api('GET', '/api/admin/audit', { token: member.token })).status, 403);
  const log = await api('GET', '/api/admin/audit?limit=5', { token: adminTok });
  assert.equal(log.status, 200, log.text);
  const summaries = log.json.entries.map((e) => e.summary);
  assert.ok(summaries.includes('Deleted announcement "Audit check notice"'), summaries.join(' | '));
  assert.ok(summaries.some((x) => x.startsWith('Created announcement')), summaries.join(' | '));
  assert.ok(summaries.some((x) => x.startsWith('Updated user') && x.includes(temp.user.name || '')), summaries.join(' | '));
  assert.ok(!summaries.some((x) => /block|Chemistry/i.test(x)), 'personal and member actions are not logged');
  const created = log.json.entries.find((e) => e.summary.startsWith('Created announcement'));
  assert.ok(created.actorName && created.createdAt && created.action === 'announcement.create', JSON.stringify(created));
  assert.equal(created.details.title, 'Audit check notice');

  // Paging and search
  const page2 = await api('GET', `/api/admin/audit?limit=1&before=${log.json.entries[0].id}`, { token: adminTok });
  assert.equal(page2.json.entries.length, 1);
  assert.ok(Number(page2.json.entries[0].id) < Number(log.json.entries[0].id));
  const found = await api('GET', '/api/admin/audit?q=audit%20check', { token: adminTok });
  assert.ok(found.json.entries.length >= 2 && found.json.entries.every((e) => /audit check/i.test(e.summary)));
});

test('list endpoints page with ?limit and ?page/offset, and return everything without them', async () => {
  const all = await api('GET', '/api/jobs');
  assert.equal(all.json.pagination, undefined, 'unpaged by default');
  const total = all.json.jobs.length;
  assert.ok(total >= 2, 'needs a few jobs');

  const p1 = await api('GET', '/api/jobs?limit=1&page=1');
  assert.equal(p1.json.jobs.length, 1);
  assert.deepEqual(
    { total: p1.json.pagination.total, page: p1.json.pagination.page, pages: p1.json.pagination.pages, hasMore: p1.json.pagination.hasMore },
    { total, page: 1, pages: total, hasMore: true }
  );
  const p2 = await api('GET', '/api/jobs?limit=1&offset=1');
  assert.equal(p2.json.jobs[0].id, all.json.jobs[1].id);
  assert.equal(p2.json.pagination.page, 2);
  const last = await api('GET', `/api/jobs?limit=1&page=${total}`);
  assert.equal(last.json.pagination.hasMore, false);
  const capped = await api('GET', '/api/alumni?limit=100000');
  assert.equal(capped.json.pagination.limit, 100);
  const bad = await api('GET', '/api/alumni?limit=abc&page=-3');
  assert.equal(bad.json.pagination.limit, 20);
  assert.equal(bad.json.pagination.page, 1);
  const anns = await api('GET', '/api/announcements?limit=2', { headers: { Accept: 'application/json' } });
  assert.ok(anns.json.pagination && anns.json.announcements.length <= 2);
});

test('monitoring: server 5xx and browser errors are grouped, admins are told, and can resolve them', async () => {
  const adminTok = await adminToken();
  assert.equal((await api('GET', '/api/test/boom')).status, 500);
  assert.equal((await api('GET', '/api/test/boom?again=1')).status, 500);
  assert.equal((await api('POST', '/api/client-errors', { body: { message: "TypeError: Cannot read properties of undefined (reading 'name')", source: 'https://site.example/app.js', line: 42, page: '/jobs?q=x', stack: 'at render (app.js:42:7)' } })).status, 204);
  assert.equal((await api('POST', '/api/client-errors', { body: { message: 'Script error.' } })).status, 204);
  assert.equal((await api('POST', '/api/client-errors', { body: { message: 'boom', source: 'chrome-extension://abc/x.js' } })).status, 204);

  assert.equal((await api('GET', '/api/admin/system', { token: users.guest1.token })).status, 403);
  const sys = await api('GET', '/api/admin/system', { token: adminTok });
  assert.equal(sys.status, 200, sys.text);
  assert.ok(sys.json.server.uptimeSeconds >= 0 && sys.json.server.node.startsWith('v'));
  const boom = sys.json.errors.groups.find((g) => g.route === '/api/test/boom');
  assert.ok(boom, JSON.stringify(sys.json.errors.groups));
  assert.equal(boom.count, 2, 'two hits, one group');
  assert.equal(boom.status, 500);
  assert.match(boom.message, /Test explosion/);
  const client = sys.json.errors.groups.find((g) => g.source === 'client' && g.route === '/jobs');
  assert.ok(client && /app\.js:42/.test(client.message), 'browser error with its location');
  assert.ok(!sys.json.errors.groups.some((g) => /Script error|chrome-extension/.test(g.message)), 'noise is ignored');
  assert.ok(sys.json.errors.open >= 2);

  const notes = await api('GET', '/api/me/notifications', { token: adminTok });
  assert.ok(notes.json.notifications.some((n) => n.type === 'system_error'), 'admins are told');

  assert.equal((await api('POST', `/api/admin/errors/${boom.fingerprint}/resolve`, { token: adminTok })).status, 200);
  assert.equal((await api('POST', '/api/admin/errors/nope/resolve', { token: adminTok })).status, 404);
  let after = (await api('GET', '/api/admin/system', { token: adminTok })).json.errors.groups.find((g) => g.fingerprint === boom.fingerprint);
  assert.ok(after.resolvedAt);
  await api('GET', '/api/test/boom');
  await new Promise((r) => setTimeout(r, 100));
  after = (await api('GET', '/api/admin/system', { token: adminTok })).json.errors.groups.find((g) => g.fingerprint === boom.fingerprint);
  assert.equal(after.resolvedAt, null, 'comes back when it happens again');
  assert.equal(after.count, 3);
});

// ---------------------------------------------------------------- live updates & push

test('live updates: a held request answers as soon as a message or notification arrives', async () => {
  const alum = await register('livealum', 'ALUMNI', { graduationYear: 2013, company: 'Hooli' });
  const fan = await register('livefan', 'STUDENT');

  assert.equal((await api('GET', '/api/me/live')).status, 401);
  const first = await api('GET', '/api/me/live', { token: alum.token });
  assert.equal(first.status, 200);
  assert.match(first.json.cursor, /^[0-9a-f]{8}\.\d+$/);
  assert.deepEqual(first.json.events, []);

  // Nothing happens: answers empty after the wait (1.5 s in tests).
  let t0 = Date.now();
  const idle = await api('GET', `/api/me/live?cursor=${first.json.cursor}`, { token: alum.token });
  assert.deepEqual(idle.json.events, []);
  assert.ok(Date.now() - t0 >= 1200, 'the request was held');

  // A message arrives while the request is held: it answers at once.
  t0 = Date.now();
  const held = api('GET', `/api/me/live?cursor=${idle.json.cursor}`, { token: alum.token });
  await new Promise((r) => setTimeout(r, 150));
  const sent = await api('POST', `/api/alumni/${alum.alumni.id}/contact`, { token: fan.token, body: { message: 'Hello, could we talk about careers?' } });
  assert.equal(sent.status, 201, sent.text);
  const woke = await held;
  assert.ok(Date.now() - t0 < 1200, 'answered before the wait ran out');
  assert.equal(woke.json.events.length, 1);
  assert.equal(woke.json.events[0].type, 'message');
  assert.equal(woke.json.events[0].conversationId, String(sent.json.conversationId));

  // Events that happened between two requests are not lost.
  const reply = await api('POST', `/api/me/conversations/${sent.json.conversationId}/messages`, { token: alum.token, body: { message: 'Sure, happy to.' } });
  assert.equal(reply.status, 201);
  const fanFirst = await api('GET', '/api/me/live', { token: fan.token });
  const job = await api('POST', '/api/jobs', { token: alum.token, body: { title: 'Live Engineer', company: 'Hooli', location: 'Remote', type: 'Full-time', description: 'Build realtime things for members.' } });
  assert.ok(job.status < 300, job.text);
  const jobId = (job.json.data || job.json.job || job.json).id;
  const applied = await api('POST', '/api/applications', { token: fan.token, body: { jobId, coverLetter: 'I would love to build this.' } });
  assert.ok(applied.status < 300, applied.text);
  // Poll like a page does: keep asking with the latest cursor until the notification shows up.
  let cursor = woke.json.cursor;
  let note = null;
  const seen = [];
  for (let i = 0; i < 4 && !note; i++) {
    const r = await api('GET', `/api/me/live?cursor=${cursor}`, { token: alum.token });
    cursor = r.json.cursor;
    seen.push(...r.json.events);
    note = r.json.events.find((e) => e.type === 'notification');
  }
  assert.ok(note, JSON.stringify(seen));
  assert.ok(seen.some((e) => e.type === 'message' && e.mine), 'their own reply reached their other tabs');
  assert.equal(note.notification.type, 'application_received');
  // The sender's own other tabs hear about their reply too, but strangers hear nothing.
  const fanEvents = await api('GET', `/api/me/live?cursor=${fanFirst.json.cursor}`, { token: fan.token });
  assert.ok(!fanEvents.json.events.some((e) => e.type === 'notification' && e.notification.type === 'application_received'));

  // A cursor from before a restart is answered with a reset and a fresh cursor.
  const stale = await api('GET', '/api/me/live?cursor=deadbeef.12', { token: alum.token });
  assert.equal(stale.json.reset, true);
  assert.notEqual(stale.json.cursor, 'deadbeef.12');
});

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** A browser's side of a push subscription: its keys, and decryption of what arrives (RFC 8291). */
function fakeBrowser(name) {
  const crypto = require('node:crypto');
  const ecdh = crypto.createECDH('prime256v1');
  const pub = ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
  return {
    subscription: { endpoint: `${PUSH_ORIGIN}/push/${name}`, keys: { p256dh: b64u(pub), auth: b64u(auth) } },
    decrypt(body) {
      const salt = body.subarray(0, 16);
      const idlen = body.readUInt8(20);
      const asPub = body.subarray(21, 21 + idlen);
      const ct = body.subarray(21 + idlen);
      const shared = ecdh.computeSecret(asPub);
      const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), pub, asPub]), 32);
      const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
      const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
      const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
      d.setAuthTag(ct.subarray(ct.length - 16));
      const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
      assert.equal(plain[plain.length - 1], 2, 'last-record delimiter');
      return JSON.parse(plain.subarray(0, -1).toString());
    }
  };
}

/** Checks the VAPID header: a valid ES256 token for the push service, signed with the advertised key. */
function checkVapid(headers, publicKey) {
  const crypto = require('node:crypto');
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(headers.authorization || '');
  assert.ok(m, headers.authorization);
  assert.equal(m[2], publicKey);
  const [h, c, sig] = m[1].split('.');
  const claims = JSON.parse(fromB64u(c).toString());
  assert.equal(claims.aud, PUSH_ORIGIN);
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600);
  assert.match(claims.sub, /^(mailto:|https:)/);
  const raw = fromB64u(publicKey);
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, fromB64u(sig)), 'signature');
  assert.equal(headers['content-encoding'], 'aes128gcm');
  assert.ok(Number(headers.ttl) > 0);
}

test('push: browsers subscribe, get encrypted notifications and messages, and gone ones are dropped', async () => {
  const keyRes = await api('GET', '/api/push/key');
  assert.equal(keyRes.status, 200);
  const publicKey = keyRes.json.publicKey;
  assert.equal(fromB64u(publicKey).length, 65);
  assert.equal((await api('GET', '/api/push/key')).json.publicKey, publicKey, 'the key stays the same');

  const alum = await register('pushalum', 'ALUMNI', { graduationYear: 2010, company: 'Pied Piper' });
  const kid = await register('pushkid', 'STUDENT');
  const phone = fakeBrowser(`phone-${uid}`);

  // Validation: sign-in, allowed push services only, real keys.
  assert.equal((await api('POST', '/api/me/push', { body: { subscription: phone.subscription } })).status, 401);
  for (const endpoint of ['http://169.254.169.254/latest', 'https://evil.example/push', 'https://fcm.googleapis.com:8443/x', 'not a url']) {
    const bad = await api('POST', '/api/me/push', { token: alum.token, body: { subscription: { ...phone.subscription, endpoint } } });
    assert.equal(bad.status, 400, `refuses ${endpoint}`);
  }
  const badKeys = await api('POST', '/api/me/push', { token: alum.token, body: { subscription: { ...phone.subscription, keys: { p256dh: 'abc', auth: 'def' } } } });
  assert.equal(badKeys.status, 400);

  const sub = await api('POST', '/api/me/push', { token: alum.token, body: { subscription: phone.subscription, lang: 'tr' } });
  assert.equal(sub.status, 201, sub.text);
  const devices = await api('GET', `/api/me/push?endpoint=${encodeURIComponent(phone.subscription.endpoint)}`, { token: alum.token });
  assert.equal(devices.json.devices.length, 1);
  assert.equal(devices.json.thisDevice, true);
  assert.ok(!('endpoint' in devices.json.devices[0]), 'endpoints are not handed back');

  // A test push arrives, encrypted for this browser, in its language.
  const before = pushInbox.length;
  const t = await api('POST', '/api/me/push/test', { token: alum.token });
  assert.equal(t.status, 200, t.text);
  const testPush = pushInbox[before];
  assert.equal(testPush.path, `/push/phone-${uid}`);
  checkVapid(testPush.headers, publicKey);
  assert.match(phone.decrypt(testPush.body).body, /Bildirimler bu cihazda açık/);

  // A message to the alumnus is pushed with the sender and a snippet.
  const sent = await api('POST', `/api/alumni/${alum.alumni.id}/contact`, { token: kid.token, body: { message: 'Hi! Could you look at my CV some time?' } });
  assert.equal(sent.status, 201);
  const msgPush = await waitFor(() => pushInbox.slice(before + 1).find((p) => phone.decrypt(p.body).tag === `c-${sent.json.conversationId}`));
  assert.ok(msgPush, 'message pushed');
  const msg = phone.decrypt(msgPush.body);
  assert.equal(msg.title, 'Pushkid Tester sana mesaj gönderdi');
  assert.match(msg.body, /look at my CV/);
  assert.equal(msg.url, `/messages?c=${encodeURIComponent(sent.json.conversationId)}`);

  // Notifications are pushed too.
  const job = await api('POST', '/api/jobs', { token: alum.token, body: { title: 'Push Engineer', company: 'Pied Piper', location: 'Remote', type: 'Full-time', description: 'Make phones buzz at the right time.' } });
  const pushJobId = (job.json.data || job.json.job || job.json).id;
  const applied = await api('POST', '/api/applications', { token: kid.token, body: { jobId: pushJobId, coverLetter: 'Count me in for this one.' } });
  assert.ok(applied.status < 300, applied.text);
  const notePush = await waitFor(() => pushInbox.find((p) => p.path === `/push/phone-${uid}` && /başvurdu/.test(phone.decrypt(p.body).body)));
  assert.ok(notePush, 'application notification pushed');
  assert.equal(phone.decrypt(notePush.body).url, `/jobs/${encodeURIComponent(pushJobId)}`);

  // Unsubscribing stops pushes; others cannot remove someone else's browser.
  assert.equal((await api('DELETE', '/api/me/push', { token: kid.token, body: { endpoint: phone.subscription.endpoint } })).json.removed, 0);
  assert.equal((await api('DELETE', '/api/me/push', { token: alum.token, body: { endpoint: phone.subscription.endpoint } })).json.removed, 1);
  assert.equal((await api('POST', '/api/me/push/test', { token: alum.token })).status, 409);

  // A browser the push service says is gone (410) is forgotten.
  const old = fakeBrowser(`gone-${uid}`);
  await api('POST', '/api/me/push', { token: kid.token, body: { subscription: old.subscription } });
  assert.equal((await api('POST', '/api/me/push/test', { token: kid.token })).status, 409);
  assert.equal((await api('GET', '/api/me/push', { token: kid.token })).json.devices.length, 0);
});

// ---------------------------------------------------------------- graduate verification

test('graduate verification: members ask, admins approve or reject, badges show, school emails verify themselves', async () => {
  const adminTok = await adminToken();
  const grad = await register('verigrad', 'ALUMNI', { graduationYear: 2018, company: 'Initrode' });
  const pupil = await register('veripupil', 'STUDENT');

  let st = await api('GET', '/api/me/verification', { token: grad.token });
  assert.equal(st.status, 200);
  assert.equal(st.json.verified, false);
  assert.equal(st.json.request, null);

  // Validation.
  const thisYear = new Date().getFullYear();
  assert.equal((await api('POST', '/api/me/verification', { token: grad.token, body: { graduationYear: thisYear + 2, department: 'CE' } })).status, 400);
  assert.equal((await api('POST', '/api/me/verification', { token: grad.token, body: { graduationYear: 2018 } })).status, 400);
  assert.equal((await api('POST', '/api/me/verification', { token: grad.token, body: { graduationYear: 2018, department: 'CE', studentNumber: 'x; drop' } })).status, 400);
  assert.equal((await api('POST', '/api/me/verification', { token: adminTok, body: { graduationYear: 2018, department: 'CE' } })).status, 400);

  const asked = await api('POST', '/api/me/verification', { token: grad.token, body: { graduationYear: 2018, department: 'Computer Engineering', studentNumber: '2014-0042', note: 'Class of 2018.' } });
  assert.equal(asked.status, 201, asked.text);
  assert.equal(asked.json.verified, false);
  assert.equal(asked.json.request.status, 'pending');
  assert.equal((await api('POST', '/api/me/verification', { token: grad.token, body: { graduationYear: 2018, department: 'CE' } })).status, 409, 'one request at a time');

  // A student can ask with an expected graduation year.
  const pupilAsk = await api('POST', '/api/me/verification', { token: pupil.token, body: { graduationYear: thisYear + 2, department: 'Architecture' } });
  assert.equal(pupilAsk.status, 201, pupilAsk.text);

  // Admins hear about it and see the queue; others cannot.
  const adminNotes = await api('GET', '/api/me/notifications', { token: adminTok });
  assert.ok(adminNotes.json.notifications.some((n) => n.type === 'verification_request' && n.data.name === 'Verigrad Tester'));
  assert.equal((await api('GET', '/api/admin/verifications', { token: grad.token })).status, 403);
  const queue = await api('GET', '/api/admin/verifications', { token: adminTok });
  assert.equal(queue.status, 200);
  const req1 = queue.json.requests.find((r) => r.userId === String(grad.user.id));
  assert.ok(req1 && req1.name === 'Verigrad Tester' && req1.studentNumber === '2014-0042');
  assert.ok(queue.json.pending >= 2);

  // Approve: the member is verified, told, and gets a badge in the directory.
  assert.equal((await api('POST', `/api/admin/verifications/${req1.id}/decide`, { token: adminTok, body: { decision: 'maybe' } })).status, 400);
  const ok = await api('POST', `/api/admin/verifications/${req1.id}/decide`, { token: adminTok, body: { decision: 'approve' } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await api('POST', `/api/admin/verifications/${req1.id}/decide`, { token: adminTok, body: { decision: 'reject' } })).status, 409);
  st = await api('GET', '/api/me/verification', { token: grad.token });
  assert.equal(st.json.verified, true);
  assert.equal(st.json.method, 'admin');
  assert.ok((await api('GET', '/api/me/notifications', { token: grad.token })).json.notifications.some((n) => n.type === 'verification_approved'));
  const profile = await api('GET', `/api/alumni/${grad.alumni.id}`);
  assert.equal(profile.json.alumni.verified, true);
  const list = await api('GET', '/api/alumni?verified=1');
  assert.ok(list.json.alumni.some((a) => a.id === grad.alumni.id));
  assert.ok(list.json.alumni.every((a) => a.verified === true));
  assert.equal((await api('POST', '/api/me/verification', { token: grad.token, body: { graduationYear: 2018, department: 'CE' } })).status, 409);

  // Reject: the member is told, with the reason, and may ask again.
  const req2 = (await api('GET', '/api/admin/verifications', { token: adminTok })).json.requests.find((r) => r.userId === String(pupil.user.id));
  const no = await api('POST', `/api/admin/verifications/${req2.id}/decide`, { token: adminTok, body: { decision: 'reject', note: 'Please add your student number.' } });
  assert.equal(no.status, 200);
  const pupilNotes = await api('GET', '/api/me/notifications', { token: pupil.token });
  const rejected = pupilNotes.json.notifications.find((n) => n.type === 'verification_rejected');
  assert.equal(rejected.data.note, 'Please add your student number.');
  st = await api('GET', '/api/me/verification', { token: pupil.token });
  assert.equal(st.json.verified, false);
  assert.equal(st.json.request.status, 'rejected');
  assert.equal(st.json.request.decisionNote, 'Please add your student number.');

  // Admins can verify or un-verify directly; it is in the audit log.
  assert.equal((await api('PUT', `/api/admin/users/${pupil.user.id}/verification`, { token: grad.token })).status, 403);
  assert.equal((await api('PUT', `/api/admin/users/${pupil.user.id}/verification`, { token: adminTok })).json.user.verifiedMethod, 'admin');
  assert.equal((await api('DELETE', `/api/admin/users/${pupil.user.id}/verification`, { token: adminTok })).json.user.verifiedAt, null);
  // Entries are written when each response finishes: allow a moment for the last one.
  let actions = [];
  for (let i = 0; i < 20; i++) {
    actions = (await api('GET', '/api/admin/audit', { token: adminTok })).json.entries.map((e) => e.action);
    if (actions.includes('user.unverify')) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(actions.includes('verification.approve') && actions.includes('verification.reject') && actions.includes('user.verify') && actions.includes('user.unverify'), actions.join(','));

  // School email domains: a confirmed address on one verifies by itself.
  assert.equal((await api('PUT', '/api/admin/settings/verification', { token: grad.token, body: { schoolDomains: ['x.edu'] } })).status, 403);
  const set = await api('PUT', '/api/admin/settings/verification', { token: adminTok, body: { schoolDomains: ['@School.Test', 'not a domain', 'school.test'] } });
  assert.deepEqual(set.json.schoolDomains, ['school.test']);
  const domainLog = await api('GET', '/api/admin/audit?limit=5', { token: adminTok });
  assert.ok(domainLog.json.entries.some((e) => e.action === 'settings.verification' && /school\.test/i.test(e.summary)), 'the audit log names the domains');
  const email = `auto.${uid}@mail.school.test`;
  const reg = await api('POST', '/api/register', { headers: { 'X-Forwarded-For': '10.78.0.1' }, body: { name: 'Auto Tester', email, password: 'password123', role: 'ALUMNI', graduationYear: 2020 } });
  assert.equal(reg.status, 201, reg.text);
  st = await api('GET', '/api/me/verification', { token: reg.json.token });
  assert.equal(st.json.verified, false, 'not before the address is confirmed');
  assert.equal(st.json.onSchoolDomain, true);
  await api('POST', '/api/verify-email', { body: { token: reg.json.devVerifyToken } });
  st = await api('GET', '/api/me/verification', { token: reg.json.token });
  assert.equal(st.json.verified, true);
  assert.equal(st.json.method, 'email');
  // Moving to another address takes an email-based verification away.
  await api('PATCH', `/api/user/${reg.json.user.id}`, { token: reg.json.token, body: { email: `auto.${uid}@elsewhere.test` } });
  st = await api('GET', '/api/me/verification', { token: reg.json.token });
  assert.equal(st.json.verified, false);

  // The export lists verification requests.
  const exp = await api('GET', '/api/me/export', { token: grad.token });
  assert.equal(exp.status, 200, exp.text);
  const data = exp.json.data || exp.json;
  assert.equal(data.verificationRequests[0].status, 'approved');
  await api('PUT', '/api/admin/settings/verification', { token: adminTok, body: { schoolDomains: [] } });
});

// ---------------------------------------------------------------- groups

test('groups: alumni create, members join and post, owners and admins moderate, group events reach members', async () => {
  const adminTok = await adminToken();
  const owner = await register('grpowner', 'ALUMNI', { graduationYear: 2012, company: 'Vandelay' });
  const fan = await register('grpfan', 'STUDENT');
  const outsider = await register('grpout', 'STUDENT');
  const name = `CE Class of 2012 ${uid}`;

  // Creating: alumni and admins only; validation; unique names.
  assert.equal((await api('POST', '/api/groups', { body: { name, kind: 'class' } })).status, 401);
  assert.equal((await api('POST', '/api/groups', { token: fan.token, body: { name, kind: 'class' } })).status, 403);
  assert.equal((await api('POST', '/api/groups', { token: owner.token, body: { name: 'x', kind: 'class' } })).status, 400);
  assert.equal((await api('POST', '/api/groups', { token: owner.token, body: { name, kind: 'planet' } })).status, 400);
  const made = await api('POST', '/api/groups', { token: owner.token, body: { name, kind: 'class', description: 'Everyone who graduated in 2012.' } });
  assert.equal(made.status, 201, made.text);
  const g = made.json.group;
  assert.equal(g.memberCount, 1);
  assert.equal(g.myRole, 'owner');
  assert.equal((await api('POST', '/api/groups', { token: owner.token, body: { name: name.toUpperCase(), kind: 'class' } })).status, 409);

  // Listing and search are public; `joined` follows the member.
  const pub = await api('GET', `/api/groups?q=${encodeURIComponent('class of 2012 ' + uid)}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.groups.length, 1);
  assert.equal(pub.json.groups[0].joined, false);
  assert.ok((await api('GET', '/api/groups?kind=class')).json.groups.some((x) => x.id === g.id));
  assert.ok(!(await api('GET', '/api/groups?kind=city')).json.groups.some((x) => x.id === g.id));
  assert.equal((await api('GET', '/api/groups?mine=1')).status, 401);
  const detailGuest = await api('GET', `/api/groups/${g.id}`);
  assert.equal(detailGuest.status, 200);
  assert.equal(detailGuest.json.members, undefined, 'guests do not see members');
  assert.equal((await api('GET', `/api/groups/${g.id}/posts`)).status, 401, 'guests do not see posts');
  assert.equal((await api('GET', '/api/groups/999999')).status, 404);

  // Joining and posting.
  assert.equal((await api('POST', `/api/groups/${g.id}/posts`, { token: fan.token, body: { body: 'Hello all!' } })).status, 403, 'members only');
  const joined = await api('POST', `/api/groups/${g.id}/join`, { token: fan.token });
  assert.equal(joined.json.group.memberCount, 2);
  assert.equal(joined.json.group.joined, true);
  assert.ok((await api('GET', '/api/groups?mine=1', { token: fan.token })).json.groups.some((x) => x.id === g.id));
  assert.equal((await api('POST', `/api/groups/${g.id}/posts`, { token: fan.token, body: { body: 'x' } })).status, 400);
  const post = await api('POST', `/api/groups/${g.id}/posts`, { token: fan.token, body: { body: 'Hello everyone! Who is coming to the reunion?' } });
  assert.equal(post.status, 201, post.text);
  assert.equal(post.json.post.authorName, 'Grpfan Tester');

  // The other members hear about it; the author does not.
  const ownerNote = await waitFor(async () => (await api('GET', '/api/me/notifications', { token: owner.token })).json.notifications.find((n) => n.type === 'group_post'));
  assert.ok(ownerNote, 'owner notified');
  assert.equal(ownerNote.data.groupName, name);
  assert.equal(ownerNote.link, `/groups/${g.id}#post-${post.json.post.id}`);
  assert.ok(!(await api('GET', '/api/me/notifications', { token: fan.token })).json.notifications.some((n) => n.type === 'group_post'));

  // Reading posts: newest first, with paging.
  const second = await api('POST', `/api/groups/${g.id}/posts`, { token: owner.token, body: { body: 'Me! See you there.' } });
  const page1 = await api('GET', `/api/groups/${g.id}/posts?limit=1`, { token: outsider.token });
  assert.equal(page1.status, 200, 'any signed-in member can read');
  assert.equal(page1.json.posts[0].id, second.json.post.id);
  assert.equal(page1.json.more, true);
  const page2 = await api('GET', `/api/groups/${g.id}/posts?limit=1&before=${second.json.post.id}`, { token: outsider.token });
  assert.equal(page2.json.posts[0].id, post.json.post.id);
  assert.equal(page2.json.more, false);

  // Deleting posts: author, owner or admin.
  const third = await api('POST', `/api/groups/${g.id}/posts`, { token: fan.token, body: { body: 'Another message from me.' } });
  assert.equal((await api('DELETE', `/api/groups/${g.id}/posts/${third.json.post.id}`, { token: outsider.token })).status, 403);
  assert.equal((await api('DELETE', `/api/groups/${g.id}/posts/${third.json.post.id}`, { token: owner.token })).status, 200, 'owner moderates');
  assert.equal((await api('DELETE', `/api/groups/${g.id}/posts/${second.json.post.id}`, { token: adminTok })).status, 200, 'admin moderates');
  const audit = await api('GET', '/api/admin/audit', { token: adminTok });
  assert.ok(audit.json.entries.some((e) => e.action === 'group.post.delete'), 'admin deletion is audited');

  // Reports: a post can be reported and removed from the queue.
  const rep = await api('POST', '/api/reports', { token: outsider.token, body: { targetType: 'group_post', targetId: post.json.post.id, reason: 'SPAM' } });
  assert.equal(rep.status, 201, rep.text);
  const queue = await api('GET', '/api/admin/reports', { token: adminTok });
  const item = queue.json.reports.find((r) => r.targetType === 'group_post' && r.targetId === post.json.post.id);
  assert.ok(item && item.targetLink === `/groups/${g.id}#post-${post.json.post.id}`);
  assert.equal((await api('POST', `/api/admin/reports/${item.id}/resolve`, { token: adminTok, body: { action: 'remove' } })).status, 200);
  assert.equal((await api('GET', `/api/groups/${g.id}/posts`, { token: fan.token })).json.posts.length, 0);

  // Group events: only members may create them, only members are told.
  const start = new Date(Date.now() + 7 * 864e5).toISOString();
  const outsiderAlum = await register('grpoutalum', 'ALUMNI', { graduationYear: 2011 });
  assert.equal((await api('POST', '/api/events', { token: outsiderAlum.token, body: { title: 'Gatecrash', startsAt: start, location: 'Somewhere', groupId: g.id } })).status, 403);
  const ev = await api('POST', '/api/events', { token: owner.token, body: { title: 'Class of 2012 reunion', startsAt: start, location: 'Campus', groupId: g.id } });
  assert.equal(ev.status, 201, ev.text);
  assert.equal(ev.json.event.groupId, g.id);
  assert.equal(ev.json.event.groupName, name);
  const fanNote = await waitFor(async () => (await api('GET', '/api/me/notifications', { token: fan.token })).json.notifications.find((n) => n.type === 'group_event'));
  assert.ok(fanNote, 'group member told');
  assert.ok(!(await api('GET', '/api/me/notifications', { token: outsider.token })).json.notifications.some((n) => n.type === 'event' && n.data.eventId === ev.json.event.id), 'non-members are not told');
  const detail = await api('GET', `/api/groups/${g.id}`, { token: fan.token });
  assert.ok(detail.json.events.some((e) => e.id === ev.json.event.id));
  assert.equal(detail.json.members.length, 2);
  assert.equal(detail.json.members[0].memberRole, 'owner');
  assert.ok((await api('GET', `/api/events?groupId=${g.id}`)).json.events.every((e) => e.groupId === g.id));

  // Managing: owner edits; others cannot; owner leaving hands the group on.
  assert.equal((await api('PATCH', `/api/groups/${g.id}`, { token: fan.token, body: { description: 'hijack' } })).status, 403);
  assert.equal((await api('PATCH', `/api/groups/${g.id}`, { token: owner.token, body: { description: 'Updated.' } })).json.group.description, 'Updated.');
  await api('DELETE', `/api/groups/${g.id}/join`, { token: owner.token });
  const after = await api('GET', `/api/groups/${g.id}`, { token: fan.token });
  assert.equal(after.json.group.myRole, 'owner', 'the remaining member now owns it');

  // Export lists groups and posts; deleting the group removes it.
  const exp = JSON.parse((await api('GET', '/api/me/export', { token: fan.token })).text);
  assert.ok(exp.groups.some((x) => x.name === name && x.role === 'owner'));
  assert.equal((await api('DELETE', `/api/groups/${g.id}`, { token: outsider.token })).status, 403);
  assert.equal((await api('DELETE', `/api/groups/${g.id}`, { token: fan.token })).status, 200);
  assert.equal((await api('GET', `/api/groups/${g.id}`)).status, 404);
});

test('referrals: ask a graduate at the company, share the CV while open, accept, refer, decline and withdraw', async () => {
  const grad = await register('refgrad', 'ALUMNI', { graduationYear: 2016, company: 'Vandelay Industries Ltd.' });
  const nocompany = await register('refnoco', 'ALUMNI', { graduationYear: 2017 });
  const seeker = await register('refseeker', 'STUDENT');
  const other = await register('refother', 'STUDENT');
  const ask = (who, alumniId, body) => api('POST', `/api/alumni/${alumniId}/referral`, { token: who && who.token, body });
  const good = { jobTitle: 'Junior Importer', jobUrl: 'https://careers.example/vandelay/1', message: 'I studied logistics and ran imports for a student club for two years.' };

  // Validation and who can be asked
  assert.equal((await ask(null, grad.alumni.id, good)).status, 401);
  assert.equal((await ask(seeker, grad.alumni.id, { ...good, message: 'short' })).status, 400);
  assert.equal((await ask(seeker, grad.alumni.id, { ...good, jobTitle: '' })).status, 400);
  assert.equal((await ask(seeker, grad.alumni.id, { ...good, jobUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await ask(seeker, grad.alumni.id, { ...good, company: 'Kramerica' })).status, 409, 'graduate works elsewhere');
  assert.equal((await ask(seeker, nocompany.alumni.id, good)).status, 409, 'no company listed');
  assert.equal((await ask(grad, grad.alumni.id, good)).status, 400, 'not yourself');
  assert.equal((await ask(seeker, 'nope', good)).status, 404);

  // The seeker has a CV; a stranger graduate cannot read it before a request.
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
  const up = await fetch(`${BASE}/api/me/cv`, { method: 'PUT', body: pdf, headers: { 'Content-Type': 'application/pdf', 'X-File-Name': 'cv.pdf', Authorization: `Bearer ${seeker.token}` } });
  assert.equal(up.status, 200);
  const cv = () => api('GET', `/api/users/${seeker.user.id}/cv`, { token: grad.token });
  assert.equal((await cv()).status, 404);

  const r1 = await ask(seeker, grad.alumni.id, { ...good, company: 'vandelay industries' });
  assert.equal(r1.status, 201, r1.text);
  const id = r1.json.referral.id;
  assert.equal(r1.json.referral.company, 'Vandelay Industries Ltd.', 'stored as the graduate spells it');
  assert.equal(r1.json.referral.status, 'PENDING');
  assert.equal((await ask(seeker, grad.alumni.id, { ...good, jobTitle: 'junior importer' })).status, 409, 'one open request per role');
  assert.equal((await cv()).status, 200, 'the graduate can read the CV while the request is open');

  // The graduate sees it with the CV link and a notification; no emails exposed.
  const mine = await api('GET', '/api/me/referrals', { token: grad.token });
  assert.equal(mine.json.pending, 1);
  const row = mine.json.received.find((r) => r.id === id);
  assert.equal(row.requester.name, seeker.user.name);
  assert.equal(row.requester.cvUrl, `/api/users/${seeker.user.id}/cv`);
  assert.ok(!JSON.stringify(mine.json).includes(seeker.email), 'no emails');
  const n = await api('GET', '/api/me/notifications', { token: grad.token });
  assert.ok(n.json.notifications.some((x) => x.type === 'referral_request' && x.data.referralId === id && x.link === '/referrals'));
  const sent = await api('GET', '/api/me/referrals', { token: seeker.token });
  assert.equal(sent.json.sent[0].referrer.company, 'Vandelay Industries Ltd.');
  assert.equal(sent.json.sent[0].requester.cvUrl, null, 'only the graduate gets the CV link');

  // Only the graduate answers; accept, then mark as referred.
  assert.equal((await api('POST', `/api/referrals/${id}/accept`, { token: seeker.token })).status, 403);
  assert.equal((await api('POST', `/api/referrals/${id}/accept`, { token: other.token })).status, 404);
  const acc = await api('POST', `/api/referrals/${id}/accept`, { token: grad.token, body: { note: 'Will do this week.' } });
  assert.equal(acc.json.referral.status, 'ACCEPTED');
  assert.equal((await api('POST', `/api/referrals/${id}/accept`, { token: grad.token })).status, 409);
  for (const step of ['constructor', 'toString', 'nope']) {
    assert.equal((await api('POST', `/api/referrals/${id}/${step}`, { token: grad.token })).status, 404, `unknown step ${step}`);
  }
  const done = await api('POST', `/api/referrals/${id}/referred`, { token: grad.token, body: { note: 'Sent to the hiring manager.' } });
  assert.equal(done.json.referral.status, 'REFERRED');
  assert.equal(done.json.referral.note, 'Sent to the hiring manager.');
  assert.equal((await api('POST', `/api/referrals/${id}/withdraw`, { token: seeker.token })).status, 409, 'closed requests stay closed');
  const n2 = await api('GET', '/api/me/notifications', { token: seeker.token });
  assert.ok(n2.json.notifications.some((x) => x.type === 'referral_accepted'));
  assert.ok(n2.json.notifications.some((x) => x.type === 'referral_referred' && x.data.company === 'Vandelay Industries Ltd.'));

  // From a job: title and company come from the listing; the job page lists the graduate.
  const job = await api('POST', '/api/jobs', { token: nocompany.token, body: { title: 'Latex Sales Associate', company: 'VANDELAY INDUSTRIES', description: 'Sell latex to the trade.' } });
  const jobId = (job.json.data || job.json.job || job.json).id;
  assert.equal((await api('GET', `/api/jobs/${jobId}/referrers`)).status, 401);
  const refs = await api('GET', `/api/jobs/${jobId}/referrers`, { token: other.token });
  assert.equal(refs.status, 200, refs.text);
  assert.deepEqual(refs.json.referrers.map((a) => a.alumniId), [String(grad.alumni.id)]);
  assert.equal(refs.json.referrers[0].requested, null);
  const r2 = await ask(other, grad.alumni.id, { jobId, jobTitle: 'ignored', message: 'I sold cars for three summers and love talking to customers.' });
  assert.equal(r2.status, 201, r2.text);
  assert.equal(r2.json.referral.jobTitle, 'Latex Sales Associate');
  assert.equal(r2.json.referral.jobId, String(jobId));
  assert.equal((await api('GET', `/api/jobs/${jobId}/referrers`, { token: other.token })).json.referrers[0].requested, 'PENDING');
  const dec = await api('POST', `/api/referrals/${r2.json.referral.id}/decline`, { token: grad.token, body: { note: 'Not hiring juniors right now.' } });
  assert.equal(dec.json.referral.status, 'DECLINED');
  assert.ok((await api('GET', '/api/me/notifications', { token: other.token })).json.notifications.some((x) => x.type === 'referral_declined'));

  // Withdraw ends CV access; blocks stop requests.
  const r3 = await ask(seeker, grad.alumni.id, { ...good, jobTitle: 'Senior Importer' });
  assert.equal((await api('POST', `/api/referrals/${r3.json.referral.id}/withdraw`, { token: grad.token })).status, 403);
  assert.equal((await api('POST', `/api/referrals/${r3.json.referral.id}/withdraw`, { token: seeker.token })).json.referral.status, 'WITHDRAWN');
  assert.equal((await api('PUT', `/api/users/${other.user.id}/block`, { token: grad.token })).status, 200);
  assert.equal((await ask(other, grad.alumni.id, { ...good, jobTitle: 'Analyst' })).status, 403);
  assert.equal((await api('GET', `/api/jobs/${jobId}/referrers`, { token: other.token })).json.referrers.length, 0);

  // Exported with the member's data; deleting the account removes the requests.
  const exp = JSON.parse((await api('GET', '/api/me/export', { token: seeker.token })).text);
  assert.equal(exp.referralsSent.length, 2);
  assert.equal((await api('DELETE', '/api/me', { token: seeker.token, body: { password: 'password123' } })).status, 200);
  const left = await api('GET', '/api/me/referrals', { token: grad.token });
  assert.ok(!left.json.received.some((r) => r.requesterUserId === String(seeker.user.id)));
});

test('notification preferences: members turn kinds off for the bell or devices, and mute single groups', async () => {
  const alum = await register('prefalum', 'ALUMNI', { graduationYear: 2014, company: 'Soylent' });
  const fan = await register('preffan', 'STUDENT');
  const adminTok = await adminToken();

  assert.equal((await api('GET', '/api/me/notification-prefs')).status, 401);
  const start = await api('GET', '/api/me/notification-prefs', { token: fan.token });
  assert.equal(start.status, 200);
  const cats = start.json.prefs.categories;
  assert.ok(cats.every((c) => c.inApp && c.push), 'everything on by default');
  assert.ok(!cats.some((c) => c.key === 'admin'), 'admin kinds only for admins');
  assert.equal(cats.find((c) => c.key === 'messages').inAppLocked, true);
  assert.ok((await api('GET', '/api/me/notification-prefs', { token: adminTok })).json.prefs.categories.some((c) => c.key === 'admin'));

  assert.equal((await api('PUT', '/api/me/notification-prefs', { token: fan.token, body: {} })).status, 400);
  const off = await api('PUT', '/api/me/notification-prefs', { token: fan.token, body: { categories: { events: { inApp: false }, announcements: { push: false }, messages: { inApp: false }, nope: { inApp: false } } } });
  assert.equal(off.status, 200, off.text);
  const by = (p, k) => p.categories.find((c) => c.key === k);
  assert.equal(by(off.json.prefs, 'events').inApp, false);
  assert.equal(by(off.json.prefs, 'events').push, true, 'other channel untouched');
  assert.equal(by(off.json.prefs, 'announcements').push, false);
  assert.equal(by(off.json.prefs, 'messages').inApp, true, 'messages always reach the inbox');

  // Events no longer land in the bell; announcements still do.
  const count = async (type) => (await api('GET', '/api/me/notifications?limit=50', { token: fan.token })).json.notifications.filter((n) => n.type === type).length;
  const eventsBefore = await count('event');
  const annBefore = await count('announcement');
  const ev = await api('POST', '/api/events', { token: alum.token, body: { title: `Prefs mixer ${uid}`, startsAt: new Date(Date.now() + 7 * 864e5).toISOString(), location: 'Campus', description: 'Meet other graduates.' } });
  assert.equal(ev.status, 201, ev.text);
  const ann = await api('POST', '/api/announcements', { token: adminTok, body: { title: `Prefs news ${uid}`, content: 'Something to read.', category: 'GENERAL' } });
  assert.ok(ann.status === 201 || ann.status === 200, ann.text);
  assert.ok(await waitFor(async () => (await count('announcement')) > annBefore));
  assert.equal(await count('event'), eventsBefore, 'muted kind skipped');

  // Muting one group.
  const g = await api('POST', '/api/groups', { token: alum.token, body: { name: `Prefs club ${uid}`, kind: 'interest', description: 'For testing preferences.' } });
  assert.equal(g.status, 201, g.text);
  const gid = g.json.group.id;
  await api('POST', `/api/groups/${gid}/join`, { token: fan.token });
  assert.equal((await api('PUT', '/api/me/notification-prefs/groups/999999', { token: fan.token, body: { muted: true } })).status, 404);
  const mute = await api('PUT', `/api/me/notification-prefs/groups/${gid}`, { token: fan.token, body: { muted: true } });
  assert.equal(mute.json.muted, true);
  assert.deepEqual(mute.json.prefs.mutedGroups, [String(gid)]);
  assert.equal((await api('GET', `/api/groups/${gid}`, { token: fan.token })).json.group.muted, true);
  await api('POST', `/api/groups/${gid}/posts`, { token: alum.token, body: { body: 'First post while muted.' } });
  assert.equal(await count('group_post'), 0, 'muted group is quiet');
  await api('PUT', `/api/me/notification-prefs/groups/${gid}`, { token: fan.token, body: { muted: false } });
  await api('POST', `/api/groups/${gid}/posts`, { token: alum.token, body: { body: 'Second post after unmuting.' } });
  assert.ok(await waitFor(async () => (await count('group_post')) === 1));

  // Part of the data export.
  const exp = JSON.parse((await api('GET', '/api/me/export', { token: fan.token })).text);
  assert.equal(exp.notificationPrefs.categories.events.inApp, false);
});

test('invitations: admins import a CSV, invitees accept with a password, links are single-use', async () => {
  const adminTok = await adminToken();
  const outsider = await register('invoutsider', 'STUDENT');
  const tag = uid.replace(/[^a-z0-9]/g, '');
  const csv = [
    'Ad Soyad;E-posta;Rol;Bölüm;Mezuniyet Yılı;Şirket;Unvan',
    `"Ayşe; Yılmaz";ayse.${tag}@invite.test;mezun;Computer Engineering;2016;Acme;Engineer`,
    `Can Demir;can.${tag}@invite.test;öğrenci;Industrial Engineering;;;`,
    `Bad Row;not-an-email;mezun;;1890;;`,
    `Ayşe Again;AYSE.${tag}@invite.test;mezun;;;;`,
    `Existing;${outsider.email};student;;;;`
  ].join('\n');

  assert.equal((await api('POST', '/api/admin/invitations/check', { token: outsider.token, body: { csv } })).status, 403);
  assert.equal((await api('POST', '/api/admin/invitations/check', { token: adminTok, body: { csv: 'foo,bar\n1,2' } })).status, 400, 'needs name and email columns');
  const check = await api('POST', '/api/admin/invitations/check', { token: adminTok, body: { csv } });
  assert.equal(check.status, 200, check.text);
  assert.deepEqual(check.json.summary, { total: 5, new: 2, resend: 0, member: 1, duplicate: 1, invalid: 1 });
  assert.equal(check.json.rows[0].entry.name, 'Ayşe; Yılmaz', 'quoted cell with the delimiter');
  assert.equal(check.json.rows[1].entry.role, 'STUDENT');
  assert.equal(check.json.rows[2].errors.length, 2);

  // Send (no mail service in tests, so the emails are simulated and the links come back to copy).
  const sent = await api('POST', '/api/admin/invitations', { token: adminTok, body: { csv } });
  assert.equal(sent.status, 201, sent.text);
  assert.equal(sent.json.summary.invited, 2);
  const ayse = sent.json.results.find((r) => r.email === `ayse.${tag}@invite.test`);
  assert.match(ayse.link, /\/invite\?token=/);
  const token = decodeURIComponent(ayse.link.split('token=')[1]);

  const list = await api('GET', '/api/admin/invitations?status=pending', { token: adminTok });
  assert.ok(list.json.invitations.some((r) => r.email === `ayse.${tag}@invite.test` && r.emailStatus));
  assert.ok(!JSON.stringify(list.json).includes(token), 'the link is not stored or listed');

  // The invitee sees their details, then accepts.
  assert.equal((await api('GET', '/api/invitations/nonsense-token-that-is-long-enough')).status, 404);
  const view = await api('GET', `/api/invitations/${encodeURIComponent(token)}`);
  assert.equal(view.status, 200, view.text);
  assert.equal(view.json.invitation.company, 'Acme');
  assert.equal(view.json.invitation.invitedBy, undefined);
  assert.equal((await api('POST', `/api/invitations/${encodeURIComponent(token)}/accept`, { body: { password: 'short' } })).status, 400);
  assert.equal((await api('POST', `/api/invitations/${encodeURIComponent(token)}/accept`, { body: { password: 'password123', confirmPassword: 'nope' } })).status, 400);
  const acc = await api('POST', `/api/invitations/${encodeURIComponent(token)}/accept`, { body: { password: 'password123', confirmPassword: 'password123' } });
  assert.equal(acc.status, 201, acc.text);
  assert.equal(acc.json.user.emailVerified, true);
  assert.ok(acc.json.user.verifiedAt, 'graduates from the school list are verified');
  assert.equal(acc.json.alumniProfile.company, 'Acme');
  assert.equal(acc.json.alumniProfile.graduationYear, 2016);
  assert.equal((await api('POST', `/api/invitations/${encodeURIComponent(token)}/accept`, { body: { password: 'password123' } })).status, 404, 'single use');
  const login = await api('POST', '/api/login', { body: { email: `ayse.${tag}@invite.test`, password: 'password123' } });
  assert.equal(login.status, 200, login.text);
  assert.equal((await api('GET', '/api/admin/invitations?status=accepted', { token: adminTok })).json.invitations.some((r) => r.email === `ayse.${tag}@invite.test`), true);

  // Sending again replaces the link; withdrawing stops it.
  const can = (await api('GET', '/api/admin/invitations?status=pending', { token: adminTok })).json.invitations.find((r) => r.email === `can.${tag}@invite.test`);
  const oldToken = decodeURIComponent(sent.json.results.find((r) => r.email === can.email).link.split('token=')[1]);
  const again = await api('POST', `/api/admin/invitations/${can.id}/resend`, { token: adminTok });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.invitation.sentCount, 2);
  assert.equal((await api('GET', `/api/invitations/${encodeURIComponent(oldToken)}`)).status, 404, 'old link replaced');
  const newToken = decodeURIComponent(again.json.link.split('token=')[1]);
  assert.equal((await api('DELETE', `/api/admin/invitations/${can.id}`, { token: adminTok })).status, 200);
  assert.equal((await api('GET', `/api/invitations/${encodeURIComponent(newToken)}`)).status, 404, 'withdrawn');
  assert.equal((await api('POST', `/api/admin/invitations/${can.id}/resend`, { token: adminTok })).status, 409);

  // A single entry, validated.
  assert.equal((await api('POST', '/api/admin/invitations', { token: adminTok, body: { entry: { name: 'X', email: 'bad' } } })).status, 400);
  const one = await api('POST', '/api/admin/invitations', { token: adminTok, body: { entry: { name: 'Deniz Tek', email: `deniz.${tag}@invite.test`, role: 'STUDENT' }, send: false } });
  assert.equal(one.status, 201, one.text);
  assert.equal(one.json.results[0].emailStatus, 'NOT_SENT');

  // Template download and audit entry.
  const tpl = await api('GET', '/api/admin/invitations/template.csv', { token: adminTok });
  assert.match(tpl.text, /name,email,role,department,graduationYear,company,jobTitle/);
  const audit = await api('GET', '/api/admin/audit', { token: adminTok });
  assert.ok(audit.json.entries.some((e) => e.action === 'invitation.revoke'), audit.text.slice(0, 300));
});

test('weekly summary: members with a confirmed email get one a week in their language, with a working unsubscribe link', async () => {
  const adminTok = await adminToken();
  const poster = await register('digposter', 'ALUMNI', { graduationYear: 2012, company: 'Initech' });
  const fan = await register('digfan', 'STUDENT');
  const quiet = await register('digquiet', 'STUDENT');
  const confirm = (m) => api('POST', '/api/verify-email', { body: { token: m.devVerifyToken } });
  assert.ok(fan.devVerifyToken, 'dev verify token returned without a mail service');
  assert.equal((await confirm(fan)).status, 200);
  assert.equal((await confirm(quiet)).status, 200);

  // The page tells the server its language; the summary follows it.
  await api('GET', '/api/me/live?lang=tr', { token: fan.token });
  const job = await api('POST', '/api/jobs', { token: poster.token, body: { title: `Digest Backend Intern ${uid}`, company: 'Initech', type: 'Internship', description: 'Build APIs with our software team.' } });
  assert.ok(job.status === 201 || job.status === 200, job.text);

  assert.equal((await api('GET', '/api/me/digest/preview')).status, 401);
  const preview = await api('GET', '/api/me/digest/preview', { token: fan.token });
  assert.equal(preview.status, 200, preview.text);
  assert.equal(preview.json.lang, 'tr');
  assert.match(preview.json.subject, /AlumniSphere'de bu hafta/);
  assert.ok(preview.json.html.includes(`Digest Backend Intern ${uid}`), 'new job that fits');
  const unsub = /\/unsubscribe\?token=([^"&]+)/.exec(preview.json.html);
  assert.ok(unsub, 'unsubscribe link in the email');

  // Turning it off from the profile, and back on.
  const off = await api('PUT', '/api/me/notification-prefs', { token: quiet.token, body: { weeklyDigest: false } });
  assert.equal(off.json.prefs.weeklyDigest, false);

  // Sending: the admin runs it now; the fan gets one, the quiet member none, and nobody twice.
  assert.equal((await api('POST', '/api/admin/digest/run', { token: fan.token })).status, 403);
  const run = await api('POST', '/api/admin/digest/run', { token: adminTok, body: {} });
  assert.equal(run.status, 200, run.text);
  const history = async () => (await api('GET', '/api/admin/mail/history', { token: adminTok })).json.history.filter((h) => h.category === 'Weekly Digest');
  const sentTo = async (m) => (await history()).filter((h) => h.to === m.email).length;
  assert.equal(await sentTo(fan), 1);
  assert.equal(await sentTo(quiet), 0, 'turned off');
  assert.equal(await sentTo(poster), 0, 'email not confirmed');
  await api('POST', '/api/admin/digest/run', { token: adminTok, body: {} });
  assert.equal(await sentTo(fan), 1, 'at most one a week');
  const status = await api('GET', '/api/admin/digest', { token: adminTok });
  assert.ok(status.json.lastRun.at);

  // One-click unsubscribe from the email, no sign-in.
  assert.equal((await api('POST', '/api/digest/unsubscribe', { body: { token: 'forged.token' } })).status, 404);
  assert.equal((await api('POST', '/api/digest/unsubscribe', { body: { token: decodeURIComponent(unsub[1]) } })).status, 200);
  assert.equal((await api('GET', '/api/me/notification-prefs', { token: fan.token })).json.prefs.weeklyDigest, false);
});

test('engagement reports: admins see members, activity against the period before, weekly series, and download CSV exports', async () => {
  const adminTok = await adminToken();
  const grad = await register('repgrad', 'ALUMNI', { graduationYear: 2011, company: 'Reportco' });
  const student = await register('repstudent', 'STUDENT');
  await api('GET', '/api/me', { token: grad.token }); // being signed in counts as being active
  const job = await api('POST', '/api/jobs', { token: grad.token, body: { title: `Report Analyst ${uid}`, company: 'Reportco', type: 'Full-Time', description: 'Make sense of numbers for the team.' } });
  assert.ok(job.status === 201 || job.status === 200, job.text);

  assert.equal((await api('GET', '/api/admin/engagement')).status, 401);
  assert.equal((await api('GET', '/api/admin/engagement', { token: student.token })).status, 403);
  const res = await api('GET', '/api/admin/engagement?days=7', { token: adminTok });
  assert.equal(res.status, 200, res.text);
  const r = res.json.report;
  assert.equal(r.period, 7);
  assert.ok(r.members.total >= 2 && r.members.newInPeriod >= 2, 'new sign-ups counted');
  assert.ok(r.members.newByRole.STUDENT >= 1 && r.members.newByRole.ALUMNI >= 1);
  assert.ok(r.members.active7 >= 2, 'members seen this week');
  assert.ok(r.activity.jobs.current >= 1);
  assert.equal(typeof r.activity.messages.previous, 'number');
  assert.ok(r.series.length >= 4 && r.series.every((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.week)));
  assert.ok(r.series[r.series.length - 1].members >= 2, 'this week in the series');
  assert.ok(r.top.companies.some((c) => c.label === 'Reportco'));
  assert.equal((await api('GET', '/api/admin/engagement?days=13', { token: adminTok })).json.report.period, 30, 'unknown periods fall back to 30 days');

  // CSV exports: admins only, Excel friendly, formulas defused, every download in the audit log.
  assert.equal((await api('GET', '/api/admin/exports/members.csv', { token: student.token })).status, 403);
  assert.equal((await api('GET', '/api/admin/exports/passwords.csv', { token: adminTok })).status, 404);
  const members = await api('GET', '/api/admin/exports/members.csv', { token: adminTok });
  assert.equal(members.status, 200);
  assert.match(members.headers.get('content-type'), /text\/csv/);
  assert.match(members.headers.get('content-disposition'), /attachment; filename="alumnisphere-members-\d{4}-\d{2}-\d{2}\.csv"/);
  const bytes = new Uint8Array(await (await fetch(BASE + '/api/admin/exports/members.csv', { headers: { Authorization: `Bearer ${adminTok}` } })).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'byte-order mark for Excel');
  assert.ok(members.text.includes(grad.email) && members.text.includes('Reportco'));
  assert.ok(!/password|hash/i.test(members.text.split('\r\n')[0]), 'no secrets in the columns');
  for (const kind of ['jobs', 'applications', 'events', 'invitations']) {
    const out = await api('GET', `/api/admin/exports/${kind}.csv`, { token: adminTok });
    assert.equal(out.status, 200, `${kind}: ${out.text}`);
  }
  assert.ok((await api('GET', '/api/admin/exports/jobs.csv', { token: adminTok })).text.includes(`Report Analyst ${uid}`));
  await new Promise((done) => setTimeout(done, 150));
  const log = await api('GET', '/api/admin/audit?q=CSV', { token: adminTok });
  assert.ok(log.json.entries.some((e) => /Downloaded members CSV/.test(e.summary)), 'download audited');
});

test('sign-in security: two-step codes, recovery codes, signed-in devices, signing out elsewhere, admin reset', async () => {
  const totp = require('../src/utils/totp');
  const adminTok = await adminToken();
  const m = await register('twostep', 'ALUMNI', { graduationYear: 2014 });
  let n = 0;
  const login = () => api('POST', '/api/login', { headers: { 'X-Forwarded-For': `10.88.0.${++n}` }, body: { email: m.email, password: 'password123' } });
  const me = (token) => api('GET', '/api/me', { token });

  let sec = await api('GET', '/api/me/security', { token: m.token });
  assert.equal(sec.status, 200, sec.text);
  assert.equal(sec.json.mfa.enabled, false);
  assert.equal(sec.json.sessions.length, 1);
  assert.equal(sec.json.sessions[0].current, true);

  // Set-up: password again, then a code from the app turns it on.
  assert.equal((await api('POST', '/api/me/2fa/setup', { token: m.token, body: { password: 'nope-nope-nope' } })).status, 403);
  const setup = await api('POST', '/api/me/2fa/setup', { token: m.token, body: { password: 'password123' } });
  assert.equal(setup.status, 200, setup.text);
  assert.match(setup.json.uri, /^otpauth:\/\/totp\/AlumniSphere:.+\?secret=[A-Z2-7]{32}&issuer=AlumniSphere/);
  const secret = setup.json.secret;
  const step = totp.currentStep();
  assert.equal((await api('POST', '/api/me/2fa/enable', { token: m.token, body: { code: '000000' === totp.codeAt(secret, step) ? '111111' : '000000' } })).status, 400);
  const on = await api('POST', '/api/me/2fa/enable', { token: m.token, body: { code: totp.codeAt(secret, step) } });
  assert.equal(on.status, 200, on.text);
  assert.equal(on.json.recoveryCodes.length, 10);
  assert.match(on.json.recoveryCodes[0], /^[a-z2-9]{5}-[a-z2-9]{5}$/);

  // Signing in now takes a code; the password alone gives no token.
  const first = await login();
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.mfaRequired, true);
  assert.equal(first.json.token, undefined);
  assert.equal((await api('POST', '/api/login/2fa', { body: { mfaToken: first.json.mfaToken, code: totp.codeAt(secret, step) } })).status, 401, 'a code works once');
  assert.equal((await api('POST', '/api/login/2fa', { body: { mfaToken: 'forged.token', code: totp.codeAt(secret, step + 1) } })).status, 401);
  const second = await api('POST', '/api/login/2fa', { body: { mfaToken: first.json.mfaToken, code: totp.codeAt(secret, step + 1) } });
  assert.equal(second.status, 200, second.text);
  assert.equal((await me(second.json.token)).status, 200);
  assert.equal((await api('POST', '/api/login/2fa', { body: { mfaToken: first.json.mfaToken, code: totp.codeAt(secret, step + 1) } })).status, 401, 'each step of signing in is single-use');

  // A recovery code instead of the app, once.
  const viaRecovery = await api('POST', '/api/login/2fa', { body: { mfaToken: (await login()).json.mfaToken, code: on.json.recoveryCodes[0].toUpperCase() } });
  assert.equal(viaRecovery.status, 200, viaRecovery.text);
  assert.equal(viaRecovery.json.recoveryLeft, 9);
  assert.equal((await api('POST', '/api/login/2fa', { body: { mfaToken: (await login()).json.mfaToken, code: on.json.recoveryCodes[0] } })).status, 401);

  // Guessing is cut off after five tries.
  const guess = (await login()).json.mfaToken;
  for (let i = 0; i < 5; i++) await api('POST', '/api/login/2fa', { body: { mfaToken: guess, code: '123456' } });
  assert.equal((await api('POST', '/api/login/2fa', { body: { mfaToken: guess, code: totp.codeAt(secret, step + 1) } })).status, 429);

  // Devices: listed, one signed out, then everywhere else.
  sec = await api('GET', '/api/me/security', { token: m.token });
  assert.equal(sec.json.mfa.enabled, true);
  assert.equal(sec.json.mfa.recoveryLeft, 9);
  assert.ok(sec.json.sessions.length >= 3);
  const other = sec.json.sessions.find((s) => !s.current);
  assert.ok(other.device && other.createdAt);
  const notMine = await api('DELETE', `/api/me/sessions/${other.id}`, { token: adminTok });
  assert.equal(notMine.status, 404, 'only your own: ' + notMine.status + notMine.text);
  assert.equal((await api('DELETE', `/api/me/sessions/${other.id}`, { token: m.token })).status, 200);
  const stillIn = [second.json.token, viaRecovery.json.token];
  const statuses = await Promise.all(stillIn.map(async (t) => (await me(t)).status));
  assert.ok(statuses.includes(401), 'the signed-out device lost access');
  const out = await api('POST', '/api/me/sessions/sign-out-others', { token: m.token });
  assert.equal(out.status, 200, out.text);
  assert.equal((await me(m.token)).status, 401, 'old token of this device replaced');
  for (const t of stillIn) assert.equal((await me(t)).status, 401);
  assert.equal((await me(out.json.token)).status, 200);
  assert.equal((await api('GET', '/api/me/security', { token: out.json.token })).json.sessions.length, 1);

  // Admins see who protects an admin account, and can turn it off for someone who lost their phone.
  const list = await api('GET', '/api/admin/security', { token: adminTok });
  assert.equal(list.status, 200, list.text);
  assert.ok(list.json.admins.some((a) => a.you));
  assert.equal((await api('DELETE', `/api/admin/users/${m.user.id}/2fa`, { token: out.json.token })).status, 403);
  assert.equal((await api('DELETE', `/api/admin/users/${m.user.id}/2fa`, { token: adminTok })).status, 200);
  assert.equal((await me(out.json.token)).status, 401, 'and their sessions end');
  const plain = await login();
  assert.ok(plain.json.token && !plain.json.mfaRequired, 'password alone again');

  // Turning it off yourself needs the password and a code.
  const s2 = (await api('POST', '/api/me/2fa/setup', { token: plain.json.token, body: { password: 'password123' } })).json.secret;
  const st2 = totp.currentStep();
  await api('POST', '/api/me/2fa/enable', { token: plain.json.token, body: { code: totp.codeAt(s2, st2) } });
  assert.equal((await api('POST', '/api/me/2fa/disable', { token: plain.json.token, body: { password: 'password123', code: '999999' === totp.codeAt(s2, st2 + 1) ? '888888' : '999999' } })).status, 403);
  assert.equal((await api('POST', '/api/me/2fa/disable', { token: plain.json.token, body: { password: 'password123', code: totp.codeAt(s2, st2 + 1) } })).status, 200);

  // A new password signs out every device.
  const forgot = await api('POST', '/api/forgot-password', { body: { email: m.email } });
  await api('POST', '/api/reset-password', { body: { token: forgot.json.devResetToken, password: 'password456', confirmPassword: 'password456' } });
  assert.equal((await me(plain.json.token)).status, 401);
});

test('responses are compressed for browsers that accept it, and plain for those that do not', async () => {
  const big = await api('GET', '/api/alumni', { headers: { 'Accept-Encoding': 'br, gzip' } });
  assert.equal(big.status, 200);
  assert.ok(big.text.length > 1024, 'the directory is big enough to be worth compressing');
  assert.match(big.headers.get('content-encoding') || '', /^(br|gzip)$/);
  assert.ok(Array.isArray(big.json?.alumni) || Array.isArray(big.json), 'and still decodes to the directory');
  const plain = await api('GET', '/api/health', { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get('content-encoding'), null);
});

test('privacy notice details: public to read, only admins change them, and changes are audited', async () => {
  const empty = await api('GET', '/api/privacy');
  assert.equal(empty.status, 200);
  assert.equal(typeof empty.json.controller, 'string');

  const member = await register('privacy-member');
  assert.equal((await api('PUT', '/api/admin/settings/privacy', { token: member.token, body: { controller: 'X' } })).status, 403);
  assert.equal((await api('PUT', '/api/admin/settings/privacy', { body: { controller: 'X' } })).status, 401);

  const admin = await adminToken();
  const bad = await api('PUT', '/api/admin/settings/privacy', { token: admin, body: { controller: 'Example University', contactEmail: 'not-an-email' } });
  assert.equal(bad.status, 400);
  assert.equal((await api('PUT', '/api/admin/settings/privacy', { token: admin, body: { controller: 'x'.repeat(201) } })).status, 400);

  const ok = await api('PUT', '/api/admin/settings/privacy', { token: admin, body: { controller: '  Example   University, Alumni Office ', contactEmail: 'KVKK@Example.edu.tr' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.controller, 'Example University, Alumni Office');
  assert.equal(ok.json.contactEmail, 'kvkk@example.edu.tr');

  const pub = await api('GET', '/api/privacy');
  assert.equal(pub.json.controller, 'Example University, Alumni Office');
  assert.equal(pub.json.contactEmail, 'kvkk@example.edu.tr');
  assert.ok(pub.json.updatedAt);

  let entry;
  for (let i = 0; i < 20 && !entry; i++) {
    const log = await api('GET', '/api/admin/audit?limit=20', { token: admin });
    entry = (log.json.entries || log.json.items || []).find((e) => e.action === 'settings.privacy');
    if (!entry) await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(entry, 'the change is in the audit log');
  assert.match(entry.summary, /Example University, Alumni Office, kvkk@example\.edu\.tr/i);
});

test('event tickets: a code per guest, check-in by code or from the list, repeats and undo, attendance CSV', async () => {
  const org = await register('ticketorg', 'ALUMNI', { graduationYear: 2013 });
  const guest = await register('ticketguest', 'STUDENT');
  const other = await register('ticketother', 'STUDENT');
  const ev = await api('POST', '/api/events', { token: org.token, body: { title: 'Ticketed talk', startsAt: new Date(Date.now() + 864e5).toISOString(), location: 'Hall B' } });
  assert.equal(ev.status, 201, ev.text);
  const id = ev.json.event.id;

  assert.equal((await api('GET', `/api/events/${id}/ticket`, { token: guest.token })).status, 404, 'no ticket before RSVP');
  await api('POST', `/api/events/${id}/rsvp`, { token: guest.token });
  await api('POST', `/api/events/${id}/rsvp`, { token: other.token });
  const t1 = await api('GET', `/api/events/${id}/ticket`, { token: guest.token });
  assert.equal(t1.status, 200, t1.text);
  assert.match(t1.json.ticket.code, /^[2-9A-HJKMNP-Z]{8}$/);
  assert.equal(t1.json.ticket.display, `${t1.json.ticket.code.slice(0, 4)}-${t1.json.ticket.code.slice(4)}`);
  assert.equal((await api('GET', `/api/events/${id}/ticket`, { token: guest.token })).json.ticket.code, t1.json.ticket.code, 'the code stays the same');

  // Only the organiser checks in; a guest's attendee list doesn't show who has arrived.
  assert.equal((await api('POST', `/api/events/${id}/checkins`, { token: guest.token, body: { code: t1.json.ticket.code } })).status, 403);
  assert.equal((await api('GET', `/api/events/${id}/checkins`, { token: guest.token })).status, 403);
  assert.equal((await api('POST', `/api/events/${id}/checkins`, { token: org.token, body: { code: 'not a code' } })).status, 404);

  // From the QR link, lower case and with the dash: all the same code.
  const link = `https://example.org/events/${id}/checkin?code=${t1.json.ticket.code.toLowerCase()}`;
  const c1 = await api('POST', `/api/events/${id}/checkins`, { token: org.token, body: { code: link } });
  assert.equal(c1.status, 201, c1.text);
  assert.equal(c1.json.status, 'checked_in');
  assert.equal(c1.json.attendee.userId, String(guest.user.id));
  const c2 = await api('POST', `/api/events/${id}/checkins`, { token: org.token, body: { code: t1.json.ticket.display } });
  assert.equal(c2.status, 200);
  assert.equal(c2.json.status, 'already');

  // The other guest by name from the list.
  const c3 = await api('POST', `/api/events/${id}/checkins`, { token: org.token, body: { userId: other.user.id } });
  assert.equal(c3.json.status, 'checked_in');
  const list = await api('GET', `/api/events/${id}/checkins`, { token: org.token });
  assert.equal(list.json.total, 2);
  assert.equal(list.json.checkedIn, 2);
  const pub = await api('GET', `/api/events/${id}`, { token: guest.token });
  assert.ok(pub.json.attendees.every((a) => a.checkedInAt === undefined), 'arrivals hidden from guests');

  // Undo, then the CSV shows one arrival.
  assert.equal((await api('DELETE', `/api/events/${id}/checkins/${other.user.id}`, { token: org.token })).status, 200);
  assert.equal((await api('DELETE', `/api/events/${id}/checkins/${other.user.id}`, { token: org.token })).status, 404);
  const csv = await api('GET', `/api/events/${id}/checkins?format=csv`, { token: org.token });
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const rows = csv.text.trim().split('\r\n');
  assert.equal(rows.length, 3);
  assert.equal(rows.filter((r) => /^\d{4}-\d\d-\d\dT/.test(r.split(',').pop())).length, 1);

  // Leaving the event removes the ticket.
  await api('DELETE', `/api/events/${id}/rsvp`, { token: other.token });
  assert.equal((await api('GET', `/api/events/${id}/ticket`, { token: other.token })).status, 404);
});

test('stories: graduates write, admins approve or reject with a note, edits go back to review, readers see approved ones only', async () => {
  const author = await register('storyauthor', 'ALUMNI', { graduationYear: 1987 });
  const reader = await register('storyreader', 'STUDENT');
  const adminTok = await adminToken();
  const body = 'I started as an intern at a small shipyard and now lead the design team building electric ferries for the Bosphorus.';

  assert.equal((await api('POST', '/api/stories', { token: reader.token, body: { title: 'Students cannot', body } })).status, 403);
  assert.equal((await api('POST', '/api/stories', { token: author.token, body: { title: 'Hi', body } })).status, 400);
  assert.equal((await api('POST', '/api/stories', { token: author.token, body: { title: 'Electric ferries', body: 'Too short' } })).status, 400);
  assert.equal((await api('POST', '/api/stories', { token: author.token, body: { title: 'Electric ferries', body, category: 'NOPE' } })).status, 400);

  const created = await api('POST', '/api/stories', { token: author.token, body: { title: 'Electric ferries for the Bosphorus', body, category: 'career' } });
  assert.equal(created.status, 201, created.text);
  const s = created.json.story;
  assert.equal(s.status, 'PENDING');
  assert.equal(s.category, 'CAREER');
  assert.equal(s.graduationYear, 1987);
  assert.equal(s.userId, undefined, 'author account id is not exposed');

  assert.equal((await api('GET', `/api/stories/${s.id}`)).status, 404, 'hidden before review');
  assert.equal((await api('GET', `/api/stories/${s.id}`, { token: author.token })).status, 200, 'the author can read it');
  assert.equal((await api('GET', '/api/admin/stories', { token: reader.token })).status, 403);
  const queue = await api('GET', '/api/admin/stories?status=PENDING', { token: adminTok });
  assert.ok(queue.json.stories.some((x) => x.id === s.id));

  assert.equal((await api('POST', `/api/admin/stories/${s.id}/decide`, { token: adminTok, body: { decision: 'reject' } })).status, 400, 'a rejection needs a note');
  const ok = await api('POST', `/api/admin/stories/${s.id}/decide`, { token: adminTok, body: { decision: 'approve' } });
  assert.equal(ok.json.story.status, 'APPROVED');
  assert.ok(ok.json.story.publishedAt);
  const pub = await api('GET', `/api/stories/${s.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.story.reviewNote, undefined);
  assert.equal(pub.json.story.canEdit, false);
  const listed = await api('GET', '/api/stories?classYear=1987');
  assert.deepEqual(listed.json.stories.map((x) => x.id), [s.id]);
  assert.equal(listed.json.pagination.total, 1);
  const notes = await api('GET', '/api/me/notifications', { token: author.token });
  assert.ok(notes.json.notifications.some((n) => n.type === 'story_approved' && n.data.storyId === s.id));

  // Others can't change it; the author's edit sends it back to review.
  assert.equal((await api('PATCH', `/api/stories/${s.id}`, { token: reader.token, body: { title: 'Hacked title' } })).status, 403);
  const edited = await api('PATCH', `/api/stories/${s.id}`, { token: author.token, body: { title: 'Electric ferries, one year on' } });
  assert.equal(edited.json.story.status, 'PENDING');
  assert.equal((await api('GET', `/api/stories/${s.id}`)).status, 404);
  const no = await api('POST', `/api/admin/stories/${s.id}/decide`, { token: adminTok, body: { decision: 'reject', note: 'Add a photo credit.' } });
  assert.equal(no.json.story.status, 'REJECTED');
  const mine = await api('GET', '/api/me/stories', { token: author.token });
  assert.equal(mine.json.stories[0].reviewNote, 'Add a photo credit.');

  // Reports, export, delete.
  const again = await api('POST', `/api/admin/stories/${s.id}/decide`, { token: adminTok, body: { decision: 'approve' } });
  assert.equal(again.json.story.status, 'APPROVED');
  assert.equal((await api('POST', '/api/reports', { token: reader.token, body: { targetType: 'story', targetId: s.id, reason: 'SPAM' } })).status, 201);
  const exp = await api('GET', '/api/me/export', { token: author.token });
  if (exp.status === 200) assert.ok(exp.json.stories.some((x) => x.id === s.id), 'in the data export');
  assert.equal((await api('DELETE', `/api/stories/${s.id}`, { token: reader.token })).status, 403);
  assert.equal((await api('DELETE', `/api/stories/${s.id}`, { token: author.token })).status, 200);
  assert.equal((await api('GET', `/api/stories/${s.id}`)).status, 404);
});

test('classes: years with counts, one class with graduates, group and stories; photos for members, uploads for the class only', async () => {
  const year = 1950 + Math.floor(Math.random() * 30);
  const g1 = await register('classgrad1', 'ALUMNI', { graduationYear: year });
  await register('classgrad2', 'ALUMNI', { graduationYear: year, department: 'Civil Engineering' });
  const outsider = await register('classout', 'ALUMNI', { graduationYear: year + 1 });

  const all = await api('GET', '/api/classes');
  const mine = all.json.classes.find((c) => c.year === year);
  assert.equal(mine.count, 2);
  assert.equal((await api('GET', '/api/classes/1700')).status, 404);
  assert.equal((await api('GET', '/api/classes/abcd')).status, 404);

  const c = (await api('GET', `/api/classes/${year}`)).json.class;
  assert.equal(c.count, 2);
  assert.equal(c.departments.length, 2);
  assert.equal(c.group, null);
  assert.equal(c.canUpload, false, 'visitors cannot upload');
  assert.equal(c.alumni[0].userId, undefined, 'account ids are not exposed');
  assert.equal((await api('GET', `/api/classes/${year}`, { token: g1.token })).json.class.canCreateGroup, true);

  // Photos: members only; graduates of the year upload; real images only.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await api('GET', `/api/classes/${year}/photos`)).status, 401);
  assert.equal((await api('POST', `/api/classes/${year}/photos`, { token: outsider.token, body: { image: png } })).status, 403);
  assert.equal((await api('POST', `/api/classes/${year}/photos`, { token: g1.token, body: { image: 'data:image/png;base64,aGVsbG8=' } })).status, 400);
  const up = await api('POST', `/api/classes/${year}/photos`, { token: g1.token, body: { image: png, caption: '  Graduation   day ', width: 1, height: 1 } });
  assert.equal(up.status, 201, up.text);
  assert.equal(up.json.photo.caption, 'Graduation day');
  const photos = await api('GET', `/api/classes/${year}/photos`, { token: outsider.token });
  assert.equal(photos.json.photos.length, 1);
  assert.equal(photos.json.canUpload, false);
  assert.equal(photos.json.photos[0].canDelete, false);
  const img = await fetch(BASE + photos.json.photos[0].url, { headers: { Authorization: `Bearer ${outsider.token}` } });
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await img.arrayBuffer()).length, 70);
  assert.equal((await fetch(BASE + photos.json.photos[0].url)).status, 401);
  assert.equal((await api('GET', '/api/classes')).json.classes.find((x) => x.year === year).photoCount, 1);
  assert.equal((await api('POST', '/api/reports', { token: outsider.token, body: { targetType: 'class_photo', targetId: up.json.photo.id, reason: 'INAPPROPRIATE' } })).status, 201);
  assert.equal((await api('DELETE', `/api/class-photos/${up.json.photo.id}`, { token: outsider.token })).status, 403);

  // The class group: only the class starts it, once; asking again joins it.
  assert.equal((await api('POST', `/api/classes/${year}/group`, { token: outsider.token })).status, 403);
  const made = await api('POST', `/api/classes/${year}/group`, { token: g1.token, body: { lang: 'tr' } });
  assert.equal(made.status, 201, made.text);
  assert.equal(made.json.group.name, `${year} Mezunları`);
  assert.equal(made.json.group.classYear, year);
  const twice = await api('POST', `/api/classes/${year}/group`, { token: g1.token });
  assert.equal(twice.json.created, false);
  const withGroup = (await api('GET', `/api/classes/${year}`, { token: g1.token })).json.class;
  assert.equal(withGroup.group.id, made.json.group.id);
  assert.equal(withGroup.group.isMember, true);
  assert.equal(withGroup.canCreateGroup, false);

  // Removing a photo, and account deletion removes the member's photos.
  const up2 = await api('POST', `/api/classes/${year}/photos`, { token: g1.token, body: { image: png } });
  assert.equal((await api('DELETE', `/api/class-photos/${up.json.photo.id}`, { token: g1.token })).status, 200);
  assert.equal((await api('GET', `/api/classes/${year}/photos`, { token: g1.token })).json.photos.length, 1);
  const del = await api('DELETE', '/api/me', { token: g1.token, body: { password: 'password123', confirm: g1.email } });
  if (del.status === 200) {
    assert.equal((await api('GET', `/api/classes/${year}/photos`, { token: outsider.token })).json.photos.some((p) => p.id === up2.json.photo.id), false);
  }
});

test('read receipts: each side sees when the other last opened the conversation', async () => {
  const owner = await register('seenowner', 'ALUMNI', { graduationYear: 2016 });
  const sender = await register('seensender', 'STUDENT');
  const sent = await api('POST', `/api/alumni/${owner.alumni.id}/contact`, { token: sender.token, body: { message: 'Hello! Could we talk about internships?' } });
  assert.equal(sent.status, 201, sent.text);
  const id = sent.json.conversationId;

  assert.equal((await api('GET', `/api/me/conversations/${id}`, { token: sender.token })).json.conversation.seenAt, null);
  const opened = await api('GET', `/api/me/conversations/${id}`, { token: owner.token });
  assert.equal(opened.status, 200);
  const seen = (await api('GET', `/api/me/conversations/${id}`, { token: sender.token })).json.conversation.seenAt;
  assert.ok(seen && !Number.isNaN(Date.parse(seen)), 'sender sees when it was read');

  // Opening it again without anything new keeps the time.
  await api('GET', `/api/me/conversations/${id}`, { token: owner.token });
  assert.equal((await api('GET', `/api/me/conversations/${id}`, { token: sender.token })).json.conversation.seenAt, seen);

  // The owner replies; the sender has not opened it yet, then does.
  await api('POST', `/api/me/conversations/${id}/messages`, { token: owner.token, body: { message: 'Sure, what about Thursday?' } });
  const before = (await api('GET', `/api/me/conversations/${id}`, { token: owner.token })).json.conversation.seenAt;
  // (The sender's read above was before the reply.)
  const reply = (await api('GET', `/api/me/conversations/${id}`, { token: owner.token })).json.messages.pop();
  assert.ok(!before || new Date(before) < new Date(reply.createdAt));
  await api('GET', `/api/me/conversations/${id}`, { token: sender.token });
  const after = (await api('GET', `/api/me/conversations/${id}`, { token: owner.token })).json.conversation.seenAt;
  assert.ok(new Date(after) >= new Date(reply.createdAt), 'owner sees the reply was read');
});

test('volunteer pool: graduates offer talks or internships, others filter the pool, offers show on the directory card', async () => {
  const vol = await register('volunteer', 'ALUMNI', { graduationYear: 1999 });
  const student = await register('volstudent', 'STUDENT');

  assert.equal((await api('PUT', '/api/me/volunteer', { body: { kinds: ['SPEAKER'] } })).status, 401);
  assert.equal((await api('PUT', '/api/me/volunteer', { token: student.token, body: { kinds: ['SPEAKER'], topics: 'x' } })).status, 409, 'needs an alumni profile');
  assert.equal((await api('PUT', '/api/me/volunteer', { token: vol.token, body: { kinds: ['NOPE'], topics: 'x' } })).status, 400);
  assert.equal((await api('PUT', '/api/me/volunteer', { token: vol.token, body: { kinds: ['SPEAKER'] } })).status, 400, 'topics are required');

  const saved = await api('PUT', '/api/me/volunteer', { token: vol.token, body: { kinds: ['speaker', 'INTERNSHIP'], topics: 'Ship design, electric ferries', availability: 'IN_PERSON', note: 'Weekdays after 5' } });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.json.offer.kinds, ['SPEAKER', 'INTERNSHIP']);

  const pool = await api('GET', '/api/volunteers?kind=INTERNSHIP');
  const me = pool.json.volunteers.find((v) => v.alumniId === vol.alumni.id);
  assert.ok(me, 'listed under internships');
  assert.equal(me.topics, 'Ship design, electric ferries');
  assert.equal(me.userId, undefined);
  assert.ok(pool.json.counts.SPEAKER >= 1);
  assert.ok(!(await api('GET', '/api/volunteers?kind=JURY')).json.volunteers.some((v) => v.alumniId === vol.alumni.id));
  assert.ok((await api('GET', '/api/volunteers?availability=IN_PERSON')).json.volunteers.some((v) => v.alumniId === vol.alumni.id));
  assert.ok(!(await api('GET', '/api/volunteers?availability=ONLINE')).json.volunteers.some((v) => v.alumniId === vol.alumni.id));

  const dir = await api('GET', '/api/alumni');
  assert.deepEqual(dir.json.alumni.find((a) => a.id === vol.alumni.id).volunteer, ['SPEAKER', 'INTERNSHIP']);
  const person = await api('GET', `/api/alumni/${vol.alumni.id}`);
  assert.deepEqual(person.json.alumni.volunteer.kinds, ['SPEAKER', 'INTERNSHIP']);

  const exp = await api('GET', '/api/me/export', { token: vol.token });
  if (exp.status === 200) assert.deepEqual(exp.json.volunteerOffer.kinds, ['SPEAKER', 'INTERNSHIP']);

  // Clearing every kind leaves the pool.
  assert.equal((await api('PUT', '/api/me/volunteer', { token: vol.token, body: { kinds: [] } })).json.offer, null);
  assert.ok(!(await api('GET', '/api/volunteers')).json.volunteers.some((v) => v.alumniId === vol.alumni.id));
  assert.equal((await api('GET', '/api/me/volunteer', { token: vol.token })).json.offer, null);
});

test('profile score: items add up to 100, filling the profile raises it, and the missing items link to where to fix them', async () => {
  const grad = await register('scoregrad', 'ALUMNI', { graduationYear: 2010 });
  const student = await register('scorestudent', 'STUDENT');
  assert.equal((await api('GET', '/api/me/profile-score')).status, 401);
  const none = await api('GET', '/api/me/profile-score', { token: student.token });
  assert.equal(none.json.hasProfile, false);

  const before = await api('GET', '/api/me/profile-score', { token: grad.token });
  assert.equal(before.json.hasProfile, true);
  assert.equal(before.json.items.reduce((s, i) => s + i.weight, 0), 100);
  assert.ok(before.json.items.every((i) => i.href && i.label));
  assert.ok(before.json.score < 50);

  const patched = await api('PATCH', `/api/alumni/${grad.alumni.id}`, { token: grad.token, body: {
    role: 'Naval Architect', company: 'Bosphorus Yards', location: 'Istanbul', industry: 'Manufacturing',
    skills: 'CAD, Hydrodynamics, Leadership', bio: 'I design electric ferries and enjoy helping students find their first internship.'
  } });
  assert.equal(patched.status, 200, patched.text);
  await api('PUT', '/api/me/volunteer', { token: grad.token, body: { kinds: ['CAREER_TALK'], topics: 'Ship design' } });
  const after = await api('GET', '/api/me/profile-score', { token: grad.token });
  const done = Object.fromEntries(after.json.items.map((i) => [i.key, i.done]));
  assert.equal(done.headline, true);
  assert.equal(done.bio, true);
  assert.equal(done.skills, true);
  assert.equal(done.industry, true);
  assert.equal(done.giveBack, true);
  assert.equal(done.photo, false);
  assert.ok(after.json.score >= before.json.score + 50, `score went from ${before.json.score} to ${after.json.score}`);
});

test('surveys: admins write and open them, the audience answers once and may change it, results without names, CSV for admins', async () => {
  const adminTok = await adminToken();
  const grad = await register('surveygrad', 'ALUMNI');
  const grad2 = await register('surveygrad2', 'ALUMNI');
  const student = await register('surveystudent', 'STUDENT');
  const questions = [
    { type: 'single', text: 'Would you come to a spring reunion?', options: ['Yes', 'No', 'Maybe'] },
    { type: 'multi', text: 'Which days suit you?', options: ['Friday', 'Saturday', 'Sunday'] },
    { type: 'scale', text: 'How useful is the site?', low: 'Not at all', high: 'Very' },
    { type: 'text', text: 'Anything else?', required: false }
  ];

  assert.equal((await api('POST', '/api/admin/surveys', { token: grad.token, body: { title: 'Reunion survey', questions } })).status, 403);
  assert.equal((await api('POST', '/api/admin/surveys', { token: adminTok, body: { title: 'Reunion survey', questions: [] } })).status, 400);
  assert.equal((await api('POST', '/api/admin/surveys', { token: adminTok, body: { title: 'Reunion survey', questions: [{ type: 'single', text: 'Pick', options: ['Only one'] }] } })).status, 400);
  const created = await api('POST', '/api/admin/surveys', { token: adminTok, body: { title: 'Spring reunion survey', description: 'Two minutes.', audience: 'ALUMNI', questions } });
  assert.equal(created.status, 201, created.text);
  const s = created.json.survey;
  assert.equal(s.status, 'DRAFT');
  assert.deepEqual(s.questions.map((q) => q.id), ['q1', 'q2', 'q3', 'q4']);

  // Drafts are hidden; students are outside the audience.
  assert.equal((await api('GET', `/api/surveys/${s.id}`, { token: grad.token })).status, 404);
  assert.ok(!(await api('GET', '/api/surveys', { token: grad.token })).json.surveys.some((x) => x.id === s.id));
  const opened = await api('POST', `/api/admin/surveys/${s.id}/open`, { token: adminTok });
  assert.equal(opened.json.survey.status, 'OPEN');
  assert.equal(opened.json.notified, true);
  assert.equal((await api('GET', `/api/surveys/${s.id}`, { token: student.token })).status, 404);
  const notes = await api('GET', '/api/me/notifications', { token: grad.token });
  assert.ok(notes.json.notifications.some((n) => n.type === 'survey' && n.data.surveyId === s.id));
  assert.ok(!(await api('GET', '/api/me/notifications', { token: student.token })).json.notifications.some((n) => n.type === 'survey' && n.data.surveyId === s.id));

  const view = await api('GET', `/api/surveys/${s.id}`, { token: grad.token });
  assert.equal(view.json.survey.canAnswer, true);
  assert.equal(view.json.results, null, 'results only after answering');

  assert.equal((await api('PUT', `/api/surveys/${s.id}/response`, { token: grad.token, body: { answers: { q1: 0 } } })).status, 400, 'required questions');
  assert.equal((await api('PUT', `/api/surveys/${s.id}/response`, { token: grad.token, body: { answers: { q1: 7, q2: [1], q3: 4 } } })).status, 400);
  assert.equal((await api('PUT', `/api/surveys/${s.id}/response`, { token: grad.token, body: { answers: { q1: 0, q2: [1], q3: 9 } } })).status, 400);
  const first = await api('PUT', `/api/surveys/${s.id}/response`, { token: grad.token, body: { answers: { q1: 0, q2: [1, 2, 2], q3: 4, q4: 'Bring the old yearbooks' } } });
  assert.equal(first.status, 201, first.text);
  assert.deepEqual(first.json.myAnswers.q2, [1, 2]);
  assert.ok(first.json.results, 'results after answering');
  const changed = await api('PUT', `/api/surveys/${s.id}/response`, { token: grad.token, body: { answers: { q1: 2, q2: [1], q3: 5 } } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.first, false);
  await api('PUT', `/api/surveys/${s.id}/response`, { token: grad2.token, body: { answers: { q1: 0, q2: [0, 1], q3: 3, q4: 'See you there' } } });

  const res = (await api('GET', `/api/surveys/${s.id}`, { token: grad.token })).json;
  assert.equal(res.survey.responseCount, 2);
  assert.deepEqual(res.results[0].counts, [1, 0, 1]);
  assert.deepEqual(res.results[1].counts, [1, 2, 0]);
  assert.equal(res.results[2].average, 4);
  assert.deepEqual(res.results[3].texts, ['See you there'], 'the changed answer replaced the old text');
  assert.ok(!JSON.stringify(res).includes(grad2.email), 'no names or emails in results');

  // Questions are fixed once answered; the title can still change.
  assert.equal((await api('PATCH', `/api/admin/surveys/${s.id}`, { token: adminTok, body: { questions: questions.slice(0, 2) } })).status, 409);
  assert.equal((await api('PATCH', `/api/admin/surveys/${s.id}`, { token: adminTok, body: { title: 'Spring reunion 2027' } })).json.survey.title, 'Spring reunion 2027');

  const csv = await api('GET', `/api/admin/surveys/${s.id}/export.csv`, { token: adminTok });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Would you come to a spring reunion\?/);
  assert.ok(!csv.text.includes(grad.email), 'anonymous survey: no emails in the export');
  assert.equal((await api('GET', `/api/admin/surveys/${s.id}/export.csv`, { token: grad.token })).status, 403);

  await api('POST', `/api/admin/surveys/${s.id}/close`, { token: adminTok });
  assert.equal((await api('PUT', `/api/surveys/${s.id}/response`, { token: grad.token, body: { answers: { q1: 0, q2: [1], q3: 4 } } })).status, 409);
  const exp = await api('GET', '/api/me/export', { token: grad.token });
  if (exp.status === 200) assert.ok(exp.json.surveyAnswers.some((x) => x.surveyId === s.id));
  assert.equal((await api('DELETE', `/api/admin/surveys/${s.id}`, { token: adminTok })).status, 200);
  assert.equal((await api('GET', `/api/surveys/${s.id}`, { token: grad.token })).status, 404);
});

test('companies: pages built from where graduates work, names folded together, open jobs, about text for staff and admins', async () => {
  const tag = Date.now().toString(36);
  const a = await register('compa', 'ALUMNI', { graduationYear: 2001 });
  const b = await register('compb', 'ALUMNI', { graduationYear: 2011 });
  const outsider = await register('compc', 'ALUMNI');
  await api('PATCH', `/api/alumni/${a.alumni.id}`, { token: a.token, body: { company: `Kuzey Gemi ${tag} A.Ş.`, location: 'İstanbul', industry: 'Manufacturing' } });
  await api('PATCH', `/api/alumni/${b.alumni.id}`, { token: b.token, body: { company: `kuzey gemi ${tag}`, location: 'İzmir' } });
  await api('PATCH', `/api/alumni/${outsider.alumni.id}`, { token: outsider.token, body: { company: 'Elsewhere Ltd' } });

  const list = await api('GET', `/api/companies?q=${tag}`);
  assert.equal(list.json.companies.length, 1, 'both spellings are one company');
  const c = list.json.companies[0];
  assert.equal(c.slug, `kuzey-gemi-${tag}`);
  assert.equal(c.alumniCount, 2);

  const page = await api('GET', `/api/companies/${c.slug}`);
  assert.equal(page.status, 200);
  assert.equal(page.json.company.alumni.length, 2);
  assert.equal(page.json.company.alumni[0].graduationYear, 2011, 'newest class first');
  assert.equal(page.json.company.canEdit, false);
  assert.equal((await api('GET', `/api/companies/${c.slug}`, { token: a.token })).json.company.canEdit, true);
  assert.equal((await api('GET', '/api/companies/no-such-company-zz')).status, 404);

  assert.equal((await api('PUT', `/api/companies/${c.slug}`, { token: outsider.token, body: { description: 'Not mine' } })).status, 403);
  assert.equal((await api('PUT', `/api/companies/${c.slug}`, { token: a.token, body: { website: 'javascript:alert(1)' } })).status, 400);
  const saved = await api('PUT', `/api/companies/${c.slug}`, { token: a.token, body: { description: 'We build electric ferries.', website: 'kuzeygemi.example.com' } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.website, 'https://kuzeygemi.example.com/');
  assert.equal((await api('GET', `/api/companies/${c.slug}`)).json.company.description, 'We build electric ferries.');
});

test('donation campaigns: admins open one with a valid IBAN, donors pledge with a reference code, confirmed gifts count', async () => {
  const adminTok = await adminToken();
  const donor = await register('donor', 'ALUMNI');
  const IBAN = 'TR33 0006 1005 1978 6457 8413 26';
  const base = { title: 'Scholarships for 2027', summary: 'Ten scholarships', story: 'Help students.', goalAmount: 50000 };

  assert.equal((await api('POST', '/api/admin/campaigns', { token: donor.token, body: base })).status, 403);
  assert.equal((await api('POST', '/api/admin/campaigns', { token: adminTok, body: { ...base, iban: 'TR00 1234' } })).status, 400, 'bad IBAN');
  assert.equal((await api('POST', '/api/admin/campaigns', { token: adminTok, body: { ...base, status: 'ACTIVE' } })).status, 400, 'no way to pay');
  const created = await api('POST', '/api/admin/campaigns', { token: adminTok, body: { ...base, iban: IBAN, accountName: 'School Foundation', bankName: 'Bank' } });
  assert.equal(created.status, 201, created.text);
  const c = created.json.campaign;
  assert.equal(c.iban, 'TR330006100519786457841326');
  assert.equal((await api('GET', `/api/campaigns/${c.id}`)).status, 404, 'drafts hidden');
  await api('PATCH', `/api/admin/campaigns/${c.id}`, { token: adminTok, body: { status: 'ACTIVE' } });
  const listed = await api('GET', '/api/campaigns');
  const pub = listed.json.campaigns.find((x) => x.id === c.id);
  assert.ok(pub);
  assert.equal(pub.iban, undefined, 'bank details only on the campaign page');

  assert.equal((await api('POST', `/api/campaigns/${c.id}/pledges`, { body: { amount: 5 , name: 'Guest Giver', email: 'g@example.com' } })).status, 400);
  assert.equal((await api('POST', `/api/campaigns/${c.id}/pledges`, { body: { amount: 100, name: 'Guest Giver', email: 'nope' } })).status, 400);
  const guest = await api('POST', `/api/campaigns/${c.id}/pledges`, { body: { amount: 250, name: 'Guest Giver', email: 'g@example.com', message: 'Good luck!' } });
  assert.equal(guest.status, 201, guest.text);
  assert.match(guest.json.pledge.reference, /^AS-[2-9A-Z]{8}$/);
  assert.equal(guest.json.payment.ibanFormatted, 'TR33 0006 1005 1978 6457 8413 26');
  const mine = await api('POST', `/api/campaigns/${c.id}/pledges`, { token: donor.token, body: { amount: 1000.5, anonymous: true } });
  assert.equal(mine.status, 201);

  const before = (await api('GET', `/api/campaigns/${c.id}`, { token: donor.token })).json;
  assert.equal(before.campaign.raised, 0, 'pledges do not count until confirmed');
  assert.equal(before.myPledges.length, 1);
  const bell = await api('GET', '/api/me/notifications', { token: adminTok });
  assert.ok(bell.json.notifications.some((n) => n.type === 'donation_pledged'));

  const all = await api('GET', `/api/admin/campaigns/${c.id}/donations`, { token: adminTok });
  assert.equal(all.json.donations.length, 2);
  const mineRow = all.json.donations.find((d) => d.reference === mine.json.pledge.reference);
  const guestRow = all.json.donations.find((d) => d.reference === guest.json.pledge.reference);
  assert.equal((await api('POST', `/api/admin/donations/${mineRow.id}/confirm`, { token: donor.token })).status, 403);
  const ok = await api('POST', `/api/admin/donations/${mineRow.id}/confirm`, { token: adminTok });
  assert.equal(ok.json.campaign.raised, 1000.5);
  await api('POST', `/api/admin/donations/${guestRow.id}/confirm`, { token: adminTok });
  const after = (await api('GET', `/api/campaigns/${c.id}`)).json;
  assert.equal(after.campaign.raised, 1250.5);
  assert.equal(after.campaign.donorCount, 2);
  assert.ok(after.wall.some((w) => w.name === null), 'anonymous gift has no name');
  assert.ok(after.wall.some((w) => w.name === 'Guest Giver' && w.message === 'Good luck!'));
  assert.ok(!JSON.stringify(after.wall).includes('g@example.com'), 'no emails on the wall');
  const dn = await api('GET', '/api/me/notifications', { token: donor.token });
  assert.ok(dn.json.notifications.some((n) => n.type === 'donation_confirmed'));

  const csv = await api('GET', `/api/admin/campaigns/${c.id}/donations.csv`, { token: adminTok });
  assert.match(csv.text, /Guest Giver/);
  assert.equal((await api('DELETE', `/api/admin/campaigns/${c.id}`, { token: adminTok })).status, 409, 'kept as a record');
  const exp = await api('GET', '/api/me/export', { token: donor.token });
  if (exp.status === 200) assert.equal(exp.json.donations[0].amount, 1000.5);
});

test('newsletters: admins compose from text and live sections, preview, test, send once to members who want them; archive is public', async () => {
  const adminTok = await adminToken();
  const reader = await register('nlreader', 'ALUMNI');
  const optedOut = await register('nlout', 'ALUMNI');
  await api('PUT', '/api/me/notification-prefs', { token: optedOut.token, body: { newsletter: false } });
  assert.equal((await api('GET', '/api/me/notification-prefs', { token: optedOut.token })).json.prefs.newsletter, false);

  assert.equal((await api('POST', '/api/admin/newsletters', { token: reader.token, body: { subject: 'Hi' } })).status, 403);
  assert.equal((await api('POST', '/api/admin/newsletters', { token: adminTok, body: { subject: 'December news', blocks: [{ type: 'weird' }] } })).status, 400);
  const created = await api('POST', '/api/admin/newsletters', { token: adminTok, body: {
    subject: 'December news', intro: 'Hello everyone,\n\nA short update.', lang: 'en',
    blocks: [{ type: 'text', title: 'Reunion', body: 'Save the date: 14 March.' }, { type: 'jobs', count: 2 }, { type: 'stories', count: 9 }]
  } });
  assert.equal(created.status, 201, created.text);
  const n = created.json.newsletter;
  assert.equal(n.blocks[2].count, 6, 'counts are capped');
  assert.equal((await api('GET', `/api/newsletters/${n.id}`)).status, 404, 'drafts are not public');

  const preview = await api('GET', `/api/admin/newsletters/${n.id}/preview`, { token: adminTok });
  assert.equal(preview.status, 200);
  assert.match(preview.json.html, /Save the date: 14 March\./);
  assert.match(preview.json.text, /REUNION/);
  assert.ok(!/<script/i.test(preview.json.html));
  assert.equal((await api('POST', `/api/admin/newsletters/${n.id}/test`, { token: adminTok })).status, 200);

  const sent = await api('POST', `/api/admin/newsletters/${n.id}/send`, { token: adminTok });
  assert.equal(sent.status, 202, sent.text);
  assert.equal((await api('POST', `/api/admin/newsletters/${n.id}/send`, { token: adminTok })).status, 409, 'only once');
  assert.equal((await api('PATCH', `/api/admin/newsletters/${n.id}`, { token: adminTok, body: { subject: 'Changed' } })).status, 409);
  await new Promise((r) => setTimeout(r, 300));
  const archive = await api('GET', '/api/newsletters');
  assert.ok(archive.json.newsletters.some((x) => x.id === n.id));
  const web = await api('GET', `/api/newsletters/${n.id}`);
  assert.equal(web.json.newsletter.sections[0].title, 'Reunion');

  // The email link turns newsletters off without signing in.
  const bad = await api('POST', '/api/newsletter/unsubscribe', { body: { token: 'nope' } });
  assert.equal(bad.status, 400);
});

test('branding: admins set the school name, colours and logo; unsafe values are refused; API messages and emails use the name', async () => {
  const adminTok = await adminToken();
  const m = await register('brandStudent', 'STUDENT');
  const put = (body, token = adminTok) => api('PUT', '/api/admin/branding', { token, body });
  assert.equal((await api('GET', '/api/branding')).json.branding.name, 'AlumniSphere');
  assert.equal((await put({ name: 'Mine' }, m.token)).status, 403);
  assert.equal((await put({ name: 'Bad "quote"' })).status, 400, 'quotes could break pages');
  assert.equal((await put({ name: '<b>x</b>' })).status, 400);
  assert.equal((await put({ name: 'Kuzey Lisesi', accent: '#ffeeee' })).status, 400, 'too light to read');
  assert.equal((await put({ name: 'Kuzey Lisesi', accent: 'red' })).status, 400);
  const svg = 'data:image/png;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  assert.equal((await put({ name: 'Kuzey Lisesi', logo: svg })).status, 400, 'only real PNG/JPEG/WebP bytes');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ok = await put({ name: 'Kuzey Lisesi Mezunları', tagline: 'Bir arada', accent: '#0F5132', primary: '#3a1c57', logo: png });
  assert.equal(ok.status, 200, ok.text);
  const b = (await api('GET', '/api/branding')).json.branding;
  assert.deepEqual([b.name, b.tagline, b.accent, b.primary, b.isDefault], ['Kuzey Lisesi Mezunları', 'Bir arada', '#0f5132', '#3a1c57', false]);
  const logo = await fetch(BASE + b.logo);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  assert.equal(logo.headers.get('content-security-policy'), "default-src 'none'");
  // Keeping the logo: leaving it out of the request changes nothing.
  assert.ok((await put({ name: 'Kuzey Lisesi Mezunları' })).json.branding.logo);
  // Server messages that named the product now name the school.
  // 1931: no test registers graduates that early (the class test picks 1950–1979).
  const cls = await api('GET', '/api/classes/1931');
  assert.match(cls.text, /Kuzey Lisesi Mezunları/);
  assert.ok(!cls.text.includes('AlumniSphere'));
  // Back to the defaults (other tests expect them).
  const reset = await put({ name: '', tagline: '', accent: '', primary: '', logo: null });
  assert.equal(reset.json.branding.name, 'AlumniSphere');
  assert.equal(reset.json.branding.logo, '');
  assert.equal((await fetch(BASE + '/api/branding/logo')).status, 404);
});

test('content filter: flagged posts, groups, events and jobs wait for an admin; approving publishes them, rejecting tells the author', async () => {
  const adminTok = await adminToken();
  const author = await register('filtera', 'ALUMNI');
  const tag = Date.now().toString(36);
  const made = await api('POST', '/api/groups', { token: author.token, body: { name: `Filter club ${tag}`, kind: 'interest' } });
  assert.equal(made.status, 201, made.text);
  const g = made.json.group;

  // A clean post goes straight through.
  const clean = await api('POST', `/api/groups/${g.id}/posts`, { token: author.token, body: { body: 'Who is coming to the reunion on Saturday?' } });
  assert.equal(clean.status, 201, clean.text);

  // Bad language is held: nothing appears in the group.
  const rude = await api('POST', `/api/groups/${g.id}/posts`, { token: author.token, body: { body: 'Sen tam bir gerizekalısın' } });
  assert.equal(rude.status, 202, rude.text);
  assert.equal(rude.json.held, true);
  let posts = await api('GET', `/api/groups/${g.id}/posts`, { token: author.token });
  assert.equal(posts.json.posts.length, 1, 'the held post is not visible');

  // Spam job posting is held too (link shortener + spam words).
  const spamJob = await api('POST', '/api/jobs', { token: author.token, body: { title: `Earn crypto ${tag}`, company: 'Bonus Ltd', description: 'Kazan! Bonus casino https://bit.ly/xyz' } });
  assert.equal(spamJob.status, 202, spamJob.text);
  const jobs = await api('GET', `/api/jobs?search=${tag}`);
  assert.equal((jobs.json.jobs || jobs.json.data || []).length, 0, 'the held job is not listed');

  // Admins see the queue; members cannot.
  assert.equal((await api('GET', '/api/admin/held', { token: author.token })).status, 403);
  const queue = await api('GET', '/api/admin/held', { token: adminTok });
  assert.equal(queue.status, 200, queue.text);
  const heldPost = queue.json.items.find((i) => i.id === rude.json.heldId);
  const heldJob = queue.json.items.find((i) => i.id === spamJob.json.heldId);
  assert.equal(heldPost.reason, 'INAPPROPRIATE');
  assert.equal(heldJob.reason, 'SPAM');
  assert.equal(heldPost.authorName, author.user.name);

  // Approve the post: it is published under the author's name.
  const ok = await api('POST', `/api/admin/held/${heldPost.id}/decide`, { token: adminTok, body: { decision: 'approve' } });
  assert.equal(ok.status, 200, ok.text);
  posts = await api('GET', `/api/groups/${g.id}/posts`, { token: author.token });
  assert.equal(posts.json.posts.length, 2);
  assert.ok(posts.json.posts.some((p) => p.body === 'Sen tam bir gerizekalısın' && p.mine));
  assert.equal((await api('POST', `/api/admin/held/${heldPost.id}/decide`, { token: adminTok, body: { decision: 'reject' } })).status, 409, 'decided once');

  // Reject the job: the author is told, nothing is published.
  assert.equal((await api('POST', `/api/admin/held/${heldJob.id}/decide`, { token: adminTok, body: { decision: 'reject', note: 'Looks like a scam.' } })).status, 200);
  const notes = await api('GET', '/api/me/notifications', { token: author.token });
  const list = notes.json.notifications || [];
  assert.ok(list.some((n) => n.type === 'held_rejected'), 'author told about the rejection');
  assert.ok(list.some((n) => n.type === 'held_approved'), 'author told about the approval');

  // Admins are never filtered; the filter can be turned off and given extra words.
  const adminPost = await api('POST', '/api/jobs', { token: adminTok, body: { title: `Casino bonus ${tag}`, company: 'Admin Co', description: 'https://bit.ly/a bonus casino kazan' } });
  assert.ok([200, 201].includes(adminPost.status), adminPost.text);
  const saved = await api('PUT', '/api/admin/content-filter', { token: adminTok, body: { enabled: true, words: `Zorgblat${tag}, kötü kelime` } });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.json.words, [`zorgblat${tag}`, 'kotu kelime']);
  const custom = await api('POST', `/api/groups/${g.id}/posts`, { token: author.token, body: { body: `This is ZORGBLAT${tag} again` } });
  assert.equal(custom.status, 202, 'extra words are held');
  await api('PUT', '/api/admin/content-filter', { token: adminTok, body: { enabled: false, words: '' } });
  const off = await api('POST', `/api/groups/${g.id}/posts`, { token: author.token, body: { body: 'salak bir şaka, filtre kapalı' } });
  assert.equal(off.status, 201, 'nothing is held when the filter is off');
  await api('PUT', '/api/admin/content-filter', { token: adminTok, body: { enabled: true, words: '' } });
});

test('applicant tools: the poster keeps private notes, filters by status and downloads a CSV; applicants never see the notes', async () => {
  const poster = await register('tooler', 'ALUMNI');
  const applicant = await register('toolee', 'STUDENT');
  const job = await api('POST', '/api/jobs', { token: poster.token, body: { title: 'Data Intern', company: 'Numbers Inc', description: 'Help us clean data for the summer.' } });
  const jobId = (job.json.job || job.json).id;
  const apply = await api('POST', '/api/applications', { token: applicant.token, body: { jobId, coverLetter: '=HYPERLINK("http://evil")' } });
  const appId = (apply.json.application || apply.json).id;

  assert.equal((await api('PUT', `/api/applications/${appId}/note`, { token: applicant.token, body: { note: 'me' } })).status, 403);
  assert.equal((await api('PUT', `/api/applications/${appId}/note`, { token: poster.token, body: { note: 'x'.repeat(2001) } })).status, 400);
  const saved = await api('PUT', `/api/applications/${appId}/note`, { token: poster.token, body: { note: 'Strong SQL. Call on Monday.' } });
  assert.equal(saved.status, 200, saved.text);
  const notes = await api('GET', `/api/jobs/${jobId}/applicant-notes`, { token: poster.token });
  assert.equal(notes.json.notes[appId], 'Strong SQL. Call on Monday.');
  assert.equal((await api('GET', `/api/jobs/${jobId}/applicant-notes`, { token: applicant.token })).status, 403);

  const mine = await api('GET', `/api/applications/${appId}`, { token: applicant.token });
  assert.ok(!JSON.stringify(mine.json).includes('Call on Monday'), 'the applicant never sees the note');

  const csv = await api('GET', `/api/jobs/${jobId}/applications.csv`, { token: poster.token });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.text, /Strong SQL\. Call on Monday\./);
  assert.match(csv.text, /"'=HYPERLINK\(""http:\/\/evil""\)"/, 'formulas are neutralised');
  assert.equal((await api('GET', `/api/jobs/${jobId}/applications.csv`, { token: applicant.token })).status, 403);
});

test('alumni card: signed number and QR link; anyone can check it; a suspended account stops checking out; badges', async () => {
  const adminTok = await adminToken();
  const holder = await register('cardholder', 'ALUMNI', { graduationYear: 2015 });
  assert.equal((await api('GET', '/api/me/card')).status, 401);
  const mine = await api('GET', '/api/me/card', { token: holder.token });
  assert.equal(mine.status, 200, mine.text);
  const c = mine.json.card;
  assert.equal(c.name, holder.user.name);
  assert.equal(c.kind, 'alumni');
  assert.match(c.number, /^2015-[A-Z0-9]{8}$/);
  assert.ok(c.verifyUrl.endsWith('/card/verify/' + c.token));

  const check = await api('GET', `/api/card/verify/${c.token}`);
  assert.equal(check.json.valid, true);
  assert.equal(check.json.card.name, holder.user.name);
  assert.equal(check.json.card.number, c.number);
  assert.ok(!JSON.stringify(check.json).includes(holder.email), 'no email on the check page');

  // A forged or edited token fails.
  const forged = c.token.slice(0, -1) + (c.token.endsWith('A') ? 'B' : 'A');
  assert.equal((await api('GET', `/api/card/verify/${forged}`)).json.valid, false);
  assert.equal((await api('GET', `/api/card/verify/${Buffer.from('1').toString('base64url')}.AAAAAAAAAAAAAAAA`)).json.valid, false);

  await api('PUT', `/api/admin/users/${holder.user.id}/suspension`, { token: adminTok, body: { reason: 'test' } });
  const suspended = await api('GET', `/api/card/verify/${c.token}`);
  assert.equal(suspended.json.valid, false);
  assert.equal(suspended.json.reason, 'suspended');
  await api('DELETE', `/api/admin/users/${holder.user.id}/suspension`, { token: adminTok });
  assert.equal((await api('GET', `/api/card/verify/${c.token}`)).json.valid, true);

  // Badges come from what a member did.
  const mentor = await register('badgementor', 'ALUMNI');
  const mentee = await register('badgementee', 'STUDENT');
  await api('PATCH', `/api/alumni/${mentor.alumni.id}`, { token: mentor.token, body: { isMentor: true } });
  assert.deepEqual((await api('GET', '/api/me/badges', { token: mentor.token })).json.badges, []);
  const ask = await api('POST', `/api/alumni/${mentor.alumni.id}/mentorship`, { token: mentee.token, body: { topic: 'CAREER', message: 'I would like advice about my first job search, please.' } });
  assert.equal(ask.status, 201, ask.text);
  await api('POST', `/api/mentorships/${ask.json.mentorship.id}/accept`, { token: mentor.token, body: {} });
  const badges = await api('GET', `/api/alumni/${mentor.alumni.id}/badges`, { token: mentee.token });
  assert.equal(badges.status, 200, badges.text);
  assert.deepEqual(badges.json.badges.map((b) => b.key), ['mentor']);
  assert.equal(badges.json.badges[0].text, 'Mentored 1 person');
  assert.equal((await api('GET', `/api/alumni/${mentor.alumni.id}/badges`)).status, 401, 'members only');
});

test('mentor suggestions: mentors who share department, industry, skills or city come first; asked mentors drop out', async () => {
  const tag = Date.now().toString(36);
  const me = await register('sgme', 'ALUMNI', { graduationYear: 2022 });
  await api('PATCH', `/api/alumni/${me.alumni.id}`, { token: me.token, body: { department: `Dept ${tag}`, industry: `Ind ${tag}`, skills: [`skill${tag}`, 'SQL'], location: 'Ankara' } });
  const close = await register('sgclose', 'ALUMNI', { graduationYear: 2015 });
  await api('PATCH', `/api/alumni/${close.alumni.id}`, { token: close.token, body: { isMentor: true, department: `Dept ${tag}`, industry: `Ind ${tag}`, skills: [`Skill${tag}`], location: 'Ankara, Türkiye' } });
  const some = await register('sgsome', 'ALUMNI');
  await api('PATCH', `/api/alumni/${some.alumni.id}`, { token: some.token, body: { isMentor: true, department: 'Other', industry: `ind ${tag}`, location: 'İzmir' } });
  const none = await register('sgnone', 'ALUMNI');
  await api('PATCH', `/api/alumni/${none.alumni.id}`, { token: none.token, body: { isMentor: true, department: 'Nothing alike', industry: 'Mining', location: 'Remote' } });

  const res = await api('GET', '/api/me/mentor-suggestions', { token: me.token });
  assert.equal(res.status, 200, res.text);
  const ids = res.json.suggestions.map((s) => s.alumniId);
  assert.ok(ids.indexOf(close.alumni.id) === 0, 'the closest match is first');
  assert.ok(ids.includes(some.alumni.id));
  assert.ok(!ids.includes(none.alumni.id), 'no overlap, no suggestion');
  const top = res.json.suggestions[0];
  assert.equal(top.reasons.sameDepartment, `Dept ${tag}`);
  assert.deepEqual(top.reasons.skills, [`Skill${tag}`]);
  assert.equal(top.reasons.sameCity, 'Ankara');
  assert.equal(top.reasons.yearsAhead, 7);

  await api('POST', `/api/alumni/${close.alumni.id}/mentorship`, { token: me.token, body: { topic: 'CAREER', message: 'Could you help me plan the next step of my career?' } });
  const after = await api('GET', '/api/me/mentor-suggestions', { token: me.token });
  assert.ok(!after.json.suggestions.some((s) => s.alumniId === close.alumni.id), 'already asked');
});

test('calendar feed: one subscription with every event from the last two months on', async () => {
  const host = await register('calhost', 'ALUMNI');
  const startsAt = new Date(Date.now() + 5 * 86400e3).toISOString();
  const made = await api('POST', '/api/events', { token: host.token, body: { title: 'Feed reunion, with commas; and semicolons', startsAt, location: 'Main hall' } });
  assert.equal(made.status, 201, made.text);
  const feed = await api('GET', '/api/calendar.ics');
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get('content-type'), /text\/calendar/);
  assert.match(feed.text, /^BEGIN:VCALENDAR\r\n/);
  assert.match(feed.text, /X-WR-CALNAME:/);
  assert.match(feed.text, new RegExp(`UID:event-${made.json.event.id}@alumnisphere`));
  assert.ok(feed.text.includes('SUMMARY:Feed reunion\\, with commas\\; and semicolons'), 'commas and semicolons are escaped');
  assert.match(feed.text, /END:VCALENDAR\r\n$/);
});

test('response cache: big public lists are served from memory, revalidate with ETag, and never go stale after a change', async () => {
  const a = await register('cachea', 'ALUMNI');
  const first = await api('GET', '/api/alumni');
  const second = await api('GET', '/api/alumni', { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(second.headers.get('x-cache'), 'HIT');
  assert.equal(second.headers.get('content-encoding'), 'br');
  assert.equal(second.text, first.text, 'same body');
  const etag = second.headers.get('etag');
  assert.equal((await api('GET', '/api/alumni', { headers: { 'If-None-Match': etag } })).status, 304);

  // A change anywhere: the next list is built again and shows it.
  const renamed = `Cache Changed ${Date.now().toString(36)}`;
  assert.equal((await api('PATCH', `/api/alumni/${a.alumni.id}`, { token: a.token, body: { company: renamed } })).status, 200);
  const after = await api('GET', '/api/alumni');
  assert.notEqual(after.headers.get('x-cache'), 'HIT');
  assert.ok(after.text.includes(renamed), 'fresh after the change');

  // Answers that depend on who asks are never cached.
  assert.equal((await api('GET', '/api/events', { token: a.token })).headers.get('x-cache'), null);
});

test('sign-up protection: hidden bot field, temporary addresses and malformed emails are turned away', async () => {
  const base = { name: 'Bot Check', password: 'password123', role: 'STUDENT', department: 'Computer Engineering' };
  const from = (n) => ({ 'X-Forwarded-For': `10.88.0.${n}` });
  const bot = await api('POST', '/api/register', { headers: from(1), body: { ...base, email: `bot.${uid}@test.local`, website: 'http://spam.example' } });
  assert.equal(bot.status, 400);
  const temp = await api('POST', '/api/register', { headers: from(2), body: { ...base, email: `t.${uid}@mailinator.com` } });
  assert.equal(temp.status, 400);
  assert.equal(temp.json.field, 'email');
  assert.match(temp.json.error, /Temporary email/);
  const sub = await api('POST', '/api/register', { headers: from(3), body: { ...base, email: `t.${uid}@x.yopmail.com` } });
  assert.equal(sub.status, 400, 'subdomains of a throwaway service too');
  const bad = await api('POST', '/api/register', { headers: from(4), body: { ...base, email: 'not-an-email' } });
  assert.equal(bad.status, 400);
  // A person leaves the hidden field empty and signs up normally.
  const ok = await api('POST', '/api/register', { headers: from(5), body: { ...base, email: `human.${uid}@test.local`, website: '' } });
  assert.equal(ok.status, 201, ok.text);
});

test('mail health: admins see delivery status, set alert emails, and preview confirmation reminders', async () => {
  const member = await register('mailmember', 'STUDENT');
  assert.equal((await api('GET', '/api/admin/mail-health')).status, 401);
  assert.equal((await api('GET', '/api/admin/mail-health', { token: member.token })).status, 403);
  const token = await adminToken();

  const health = await api('GET', '/api/admin/mail-health', { token });
  assert.equal(health.status, 200, health.text);
  assert.equal(typeof health.json.dailyLimit, 'number');
  assert.equal(typeof health.json.sentToday, 'number');
  assert.ok(Array.isArray(health.json.suppressions));
  assert.equal(health.json.alerts.enabled, true, 'alerts are on by default');

  const saved = await api('PUT', '/api/admin/mail-health/alerts', { token, body: { enabled: true, kinds: { errors: false } } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.alerts.kinds, { downtime: true, errors: false, queue: true, weekly: true });
  const back = await api('GET', '/api/admin/mail-health', { token });
  assert.equal(back.json.alerts.kinds.errors, false);
  await api('PUT', '/api/admin/mail-health/alerts', { token, body: { kinds: { errors: true } } });

  // The sample admin's address is not a real inbox, so a test alert has nowhere to go.
  const test = await api('POST', '/api/admin/mail-health/alerts/test', { token });
  if (!process.env.TEST_DATABASE_URL) assert.equal(test.status, 409);

  const preview = await api('GET', '/api/admin/verification-reminders', { token });
  assert.equal(preview.status, 200, preview.text);
  assert.ok(preview.json.unconfirmed >= 1, 'the new member has not confirmed');
  assert.equal(preview.json.eligible, 0, 'test addresses (.local) are never reminded');
  assert.ok(preview.json.excluded.sample >= 1);

  assert.equal((await api('DELETE', '/api/admin/mail-health/suppressions/nobody%40example.com', { token })).status, 404);
  assert.equal((await api('POST', '/api/admin/verification-reminders', { token })).status, 409, 'nobody to remind');
});

test('unconfirmed address: a typo at sign-up is fixed and a new link goes to the new address; confirmed accounts use the profile', async () => {
  const m = await register('typo', 'STUDENT');
  assert.equal((await api('PUT', '/api/me/unconfirmed-email', { body: { email: 'x@y.com' } })).status, 401);
  assert.equal((await api('PUT', '/api/me/unconfirmed-email', { token: m.token, body: { email: 'nope' } })).status, 400);
  assert.equal((await api('PUT', '/api/me/unconfirmed-email', { token: m.token, body: { email: m.email } })).status, 400, 'same address');
  assert.equal((await api('PUT', '/api/me/unconfirmed-email', { token: m.token, body: { email: `t.${uid}@mailinator.com` } })).status, 400, 'throwaway');
  const other = await register('typoother', 'STUDENT');
  const taken = await api('PUT', '/api/me/unconfirmed-email', { token: m.token, body: { email: other.email } });
  assert.equal(taken.status, 409);

  const fixed = `typo.fixed.${uid}@test.local`;
  const ok = await api('PUT', '/api/me/unconfirmed-email', { token: m.token, body: { email: fixed } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.user.email, fixed);
  assert.equal(ok.json.user.emailVerified, false);
  assert.ok(ok.json.devVerifyToken, 'a new link (handed back in tests, where no mail goes out)');
  // The old link no longer works: links are bound to the address they were sent to.
  assert.equal((await api('POST', '/api/verify-email', { body: { token: m.devVerifyToken } })).status, 400);
  assert.equal((await api('POST', '/api/verify-email', { body: { token: ok.json.devVerifyToken } })).status, 200);
  const again = await api('PUT', '/api/me/unconfirmed-email', { token: m.token, body: { email: `typo.third.${uid}@test.local` } });
  assert.equal(again.status, 409, 'confirmed: change it from the profile');
});

test('site search: one box finds people, jobs, groups and companies, ignoring Turkish letters', async () => {
  const tag = uid.replace(/[^a-z]/g, '').slice(0, 5) || 'zz';
  const person = await register('searcher', 'ALUMNI', { company: `Şirketçi${tag} AŞ`, graduationYear: 2015 });
  await api('PATCH', `/api/users/${person.user.id}`, { token: person.token, body: { name: `Gülşen Öztürk${tag}` } });
  await api('PATCH', `/api/alumni/${person.alumni.id}`, { token: person.token, body: { name: `Gülşen Öztürk${tag}`, role: 'Veri Bilimci' } });

  const short = await api('GET', '/api/search?q=a');
  assert.equal(short.status, 200);
  assert.equal(short.json.total, 0, 'one letter is too short');

  // Typed without Turkish letters.
  const r = await api('GET', `/api/search?q=${encodeURIComponent('gulsen ozturk' + tag)}`);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.results.people.items.some((p) => p.id === String(person.alumni.id)), 'found by name');
  const hit = r.json.results.people.items.find((p) => p.id === String(person.alumni.id));
  assert.equal(hit.url, `/people/${person.alumni.id}`);

  const company = await api('GET', `/api/search?q=${encodeURIComponent('sirketci' + tag)}&type=companies`);
  assert.equal(company.json.results.companies.items.length, 1);
  assert.match(company.json.results.companies.items[0].url, /^\/companies\//);
  assert.equal(company.json.results.people, undefined, 'only the asked type');

  // Every word must match.
  const none = await api('GET', `/api/search?q=${encodeURIComponent('gulsen' + tag + ' nonexistentword')}`);
  assert.equal(none.json.total, 0);
});

test('passkeys over HTTP: add one, sign in with it (no password), list and remove it', async () => {
  const { fakeAuthenticator } = require('./helpers/fake-passkey');
  const m = await register('passkeyer', 'STUDENT');
  const origin = 'http://localhost:3000';
  const H = { Origin: origin };

  assert.equal((await api('GET', '/api/me/passkeys')).status, 401);
  // Not from an allowed origin.
  assert.equal((await api('POST', '/api/me/passkeys/options', { token: m.token, headers: { Origin: 'https://evil.example' } })).status, 400);

  const opt = await api('POST', '/api/me/passkeys/options', { token: m.token, headers: H });
  assert.equal(opt.status, 200, opt.text);
  assert.equal(opt.json.options.rp.id, 'localhost');
  assert.equal(opt.json.options.authenticatorSelection.residentKey, 'required');
  const auth = fakeAuthenticator({ origin, rpId: 'localhost', userId: m.user.id });
  const added = await api('POST', '/api/me/passkeys', { token: m.token, headers: H, body: { credential: auth.register(opt.json.options.challenge), name: 'My laptop' } });
  assert.equal(added.status, 201, added.text);
  assert.equal(added.json.passkey.name, 'My laptop');
  // The same challenge can't be used twice.
  assert.equal((await api('POST', '/api/me/passkeys', { token: m.token, headers: H, body: { credential: auth.register(opt.json.options.challenge) } })).status, 400);

  // Sign in with it, signed out.
  const lo = await api('POST', '/api/passkeys/login/options', { headers: H });
  assert.equal(lo.status, 200);
  const signed = await api('POST', '/api/passkeys/login', { headers: H, body: { credential: auth.sign(lo.json.options.challenge) } });
  assert.equal(signed.status, 200, signed.text);
  assert.equal(signed.json.user.id, m.user.id);
  assert.ok(signed.json.token);
  const me = await api('GET', '/api/me/passkeys', { token: signed.json.token });
  assert.equal(me.json.passkeys.length, 1);
  assert.ok(me.json.passkeys[0].lastUsedAt, 'last use recorded');

  // A replayed response fails (its challenge is used up).
  assert.equal((await api('POST', '/api/passkeys/login', { headers: H, body: { credential: auth.sign(lo.json.options.challenge) } })).status, 401);
  // A passkey nobody added.
  const stranger = fakeAuthenticator({ origin, rpId: 'localhost', userId: 'x' });
  const lo2 = await api('POST', '/api/passkeys/login/options', { headers: H });
  assert.equal((await api('POST', '/api/passkeys/login', { headers: H, body: { credential: stranger.sign(lo2.json.options.challenge) } })).status, 401);

  assert.equal((await api('DELETE', `/api/me/passkeys/${me.json.passkeys[0].id}`, { token: m.token })).status, 200);
  const lo3 = await api('POST', '/api/passkeys/login/options', { headers: H });
  assert.equal((await api('POST', '/api/passkeys/login', { headers: H, body: { credential: auth.sign(lo3.json.options.challenge) } })).status, 401, 'removed passkeys stop working');
});

test('security link, status page, event feedback rules and the weekly report', async () => {
  // "It wasn't me" needs a valid link.
  assert.equal((await api('POST', '/api/security/not-me', { body: { token: 'nope' } })).status, 400);
  // (A valid link is tested in features.test.js, where the link and the check share a secret.)

  const status = await api('GET', '/api/status');
  assert.equal(status.status, 200);
  assert.equal(status.json.days.length, 90);
  assert.ok(['operational', 'degraded'].includes(status.json.status));

  const host = await register('fbhost', 'ALUMNI');
  const guest = await register('fbguest', 'STUDENT');
  const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
  const ev = await api('POST', '/api/events', { token: host.token, body: { title: 'Feedback night', description: 'x', location: 'Hall', startsAt: soon(30), endsAt: soon(32) } });
  const id = ev.json.event.id;
  await api('POST', `/api/events/${id}/rsvp`, { token: guest.token });
  assert.equal((await api('PUT', `/api/events/${id}/feedback`, { token: guest.token, body: { rating: 5 } })).status, 400, 'not over yet');
  const g = await api('GET', `/api/events/${id}/feedback`, { token: guest.token });
  assert.equal(g.json.canRate, false);
  assert.equal(g.json.summary, undefined, 'guests do not see the summary');
  const h = await api('GET', `/api/events/${id}/feedback`, { token: host.token });
  assert.equal(h.json.summary.count, 0, 'the organiser does');

  const admin = await adminToken();
  const weekly = await api('POST', '/api/admin/mail-health/weekly-report', { token: admin });
  if (!process.env.TEST_DATABASE_URL) assert.equal(weekly.status, 409, 'no admin with a confirmed address');
});
