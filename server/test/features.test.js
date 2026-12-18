/**
 * Unit tests (in-memory, no server): passkeys (WebAuthn checks with a real P-256 key),
 * new-device detection, event reminder/feedback emails, the status page numbers and the
 * weekly admin report.
 *
 *   node --test test/features.test.js
 */
process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const WebAuthn = require('../src/utils/webauthn');

const { fakeAuthenticator } = require('./helpers/fake-passkey');

const ctx = { origins: ['https://alumnisphere.com.tr'], rpId: 'alumnisphere.com.tr' };

test('passkeys: a real P-256 key registers and signs in; tampering, other sites and copied keys are refused', () => {
  const auth = fakeAuthenticator({ origin: ctx.origins[0], rpId: ctx.rpId, userId: '42' });
  const ch = WebAuthn.newChallenge();
  const reg = WebAuthn.verifyRegistration(auth.register(ch), { ...ctx, challenge: ch });
  assert.equal(reg.credentialId, auth.id);
  assert.equal(reg.alg, -7);
  assert.equal(reg.jwk.crv, 'P-256');
  assert.deepEqual(reg.transports, ['internal', 'hybrid']);

  // Wrong challenge, wrong origin, wrong site.
  assert.throws(() => WebAuthn.verifyRegistration(auth.register(ch), { ...ctx, challenge: WebAuthn.newChallenge() }), /expired/);
  assert.throws(() => WebAuthn.verifyRegistration(auth.register(ch, { o: 'https://evil.example' }), { ...ctx, challenge: ch }), /another site/);
  assert.throws(() => WebAuthn.verifyRegistration(auth.register(ch, { rp: 'evil.example' }), { ...ctx, challenge: ch }), /made for another site/);

  const stored = { jwk: reg.jwk, signCount: reg.signCount };
  const c2 = WebAuthn.newChallenge();
  const ok = WebAuthn.verifyAssertion(auth.sign(c2), stored, { ...ctx, challenge: c2 });
  assert.equal(ok.userVerified, true);
  assert.equal(ok.signCount, 1);
  stored.signCount = ok.signCount;

  // A changed signature fails.
  const c3 = WebAuthn.newChallenge();
  const bad = auth.sign(c3);
  const sig = Buffer.from(bad.response.signature, 'base64url'); sig[sig.length - 1] ^= 1;
  bad.response.signature = WebAuthn.b64u(sig);
  assert.throws(() => WebAuthn.verifyAssertion(bad, stored, { ...ctx, challenge: c3 }), /not valid/);

  // A counter that doesn't move forward means a copied key.
  const c4 = WebAuthn.newChallenge();
  assert.throws(() => WebAuthn.verifyAssertion(auth.sign(c4, { bump: 0 }), { ...stored, signCount: 5 }, { ...ctx, challenge: c4 }), /copied/);

  // Without user verification the flag says so (the route then asks for the 2FA code).
  const c5 = WebAuthn.newChallenge();
  assert.equal(WebAuthn.verifyAssertion(auth.sign(c5, { uv: false }), stored, { ...ctx, challenge: c5 }).userVerified, false);
});

test('CBOR: rejects truncated input instead of reading past the end', () => {
  assert.throws(() => WebAuthn.cborDecode(Buffer.from([0x5a, 0, 0, 0, 10, 1, 2])), /out of range/);
  assert.throws(() => WebAuthn.cborDecode(Buffer.from([])), /unexpected end/);
});

test('new device: the first devices are learnt quietly; a different browser is reported once', async () => {
  const NewDevice = require('../src/services/new-device.service');
  const req = (ua) => ({ ip: '203.0.113.7', get: (h) => (h === 'user-agent' ? ua : '') });
  const user = { id: 'dev-user-1', email: 'd@example.com', name: 'D' };
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  assert.equal((await NewDevice.check(req(mac), user, 'password')).isNew, false, 'first sign-in: learnt');
  assert.equal((await NewDevice.check(req(mac), user, 'password')).isNew, false, 'same device');
  assert.equal((await NewDevice.check(req(win), user, 'password')).isNew, true, 'a new device');
  assert.equal((await NewDevice.check(req(win), user, 'password')).isNew, false, 'only once');
  assert.deepEqual((await NewDevice.KnownDevices.list(user.id)).map((d) => d.label).sort(), ['Chrome on Windows', 'Chrome on macOS']);
  assert.equal(NewDevice.maskIp('203.0.113.7'), '203.0.113.x');

  // "It wasn't me": signs out everywhere and forgets the devices.
  const UserModel = require('../src/models/user.model');
  const real = await UserModel.create({ name: 'Not Me', email: `notme.${Date.now()}@gmail.com`, role: 'STUDENT', department: 'CE' });
  await NewDevice.check(req(mac), real, 'password');
  const { Sessions } = require('../src/models/security.model');
  await Sessions.create({ id: Sessions.newId(), userId: real.id, method: 'password', ip: '1.1.1.1', userAgent: mac, expiresAt: Date.now() + 3600e3 });
  const out = await NewDevice.notMe(NewDevice.notMeToken(real));
  assert.equal(out.ok, true);
  assert.equal((await NewDevice.KnownDevices.list(real.id)).length, 0);
  assert.equal((await NewDevice.notMe('forged.token')).ok, false);
  assert.equal(NewDevice.maskIp('::ffff:10.1.2.3'), '10.1.2.x');
});

test('new-device email: Turkish and English, with a working "it wasn\'t me" link', () => {
  const T = require('../src/services/mail-templates');
  const tr = T.newDevice({ name: 'Ayşe' }, { lang: 'tr', device: 'Chrome on Windows', when: '19 Aralık', ip: '203.0.113.x', notMeUrl: 'https://x/not-me?token=a', securityUrl: 'https://x/profile' });
  assert.match(tr.subject, /yeni bir cihazdan/);
  assert.ok(tr.html.includes('https://x/not-me?token=a'));
  assert.ok(tr.text.includes('203.0.113.x'));
  const en = T.newDevice({ name: '<b>' }, { lang: 'en', device: 'Safari on iOS', when: 'now', ip: 'x', notMeUrl: 'https://x/n', securityUrl: 'https://x/p' });
  assert.match(en.subject, /New sign-in/);
  assert.ok(!en.html.includes('<b>'), 'names are escaped');
});

test('event emails: a reminder the day before and a rating request after, once each, only to confirmed members who want them', async () => {
  const Events = require('../src/models/event.model');
  const UserModel = require('../src/models/user.model');
  const Prefs = require('../src/models/notification-prefs.model');
  const EventMail = require('../src/services/event-mail.service');
  const mk = async (email, verified = true) => {
    const u = await UserModel.create({ name: email.split('@')[0], email, role: 'STUDENT', department: 'CE' });
    if (verified) await UserModel.setEmailVerified(u.id, true);
    return u;
  };
  const a = await mk(`ev.a.${Date.now()}@gmail.com`);
  const b = await mk(`ev.b.${Date.now()}@gmail.com`);
  const c = await mk(`ev.c.${Date.now()}@gmail.com`, false);
  const now = Date.now();
  const tomorrow = await Events.create({ title: 'Tomorrow talk', description: '', location: 'Hall', startsAt: new Date(now + 24 * 3600e3).toISOString(), endsAt: new Date(now + 26 * 3600e3).toISOString(), createdBy: a.id, organizerName: 'A' });
  const done = await Events.create({ title: 'Last night', description: '', location: 'Hall', startsAt: new Date(now - 8 * 3600e3).toISOString(), endsAt: new Date(now - 6 * 3600e3).toISOString(), createdBy: a.id, organizerName: 'A' });
  const far = await Events.create({ title: 'Next month', description: '', location: 'Hall', startsAt: new Date(now + 30 * 864e5).toISOString(), createdBy: a.id, organizerName: 'A' });
  for (const u of [a, b, c]) { await Events.addRsvp(tomorrow.id, u.id); await Events.addRsvp(done.id, u.id); await Events.addRsvp(far.id, u.id); }
  await Prefs.update(b.id, { eventEmails: false });

  const first = await EventMail.run({ now });
  assert.equal(first.reminders, 1, 'only a: b turned them off, c has not confirmed');
  assert.equal(first.feedback, 1);
  assert.equal(await EventMail.Store.wasSent(tomorrow.id, a.id, 'reminder'), true);
  assert.equal(await EventMail.Store.wasSent(far.id, a.id, 'reminder'), false, 'not a month ahead');
  const again = await EventMail.run({ now });
  assert.deepEqual(again, { reminders: 0, feedback: 0 }, 'never twice');

  const mail = EventMail.mailFor('feedback', done, a, 'tr', 'https://x');
  assert.match(mail.subject, /nasıldı/);
  assert.ok(mail.html.includes(`/events/${done.id}?rate=5#feedback`));

  await EventMail.Store.saveFeedback(done.id, a.id, 5, 'Great');
  await EventMail.Store.saveFeedback(done.id, b.id, 3, '');
  await EventMail.Store.saveFeedback(done.id, a.id, 4, 'Good'); // changed their mind
  const sum = await EventMail.Store.summary(done.id);
  assert.equal(sum.count, 2);
  assert.equal(sum.average, 3.5);
  assert.deepEqual(sum.byRating, [0, 0, 1, 1, 0]);
  assert.equal(sum.comments.length, 1);
});

test('status: minutes counted per day become uptime; an outage is listed', async () => {
  const Status = require('../src/services/status.service');
  Status._reset();
  const start = Date.parse('2026-12-10T10:00:00Z');
  for (let i = 0; i < 60; i++) await Status.beat(start + i * 60e3);
  await Status.beat(start + 59.5 * 60e3); // a second beat within a minute does not count
  const r = await Status.report(start + 120 * 60e3, { fresh: true });
  assert.equal(r.days.length, 90);
  const today = r.days[r.days.length - 1];
  assert.equal(today.day, '2026-12-10');
  assert.equal(today.uptime, 50, '60 of the 120 minutes since tracking began');
  assert.equal(r.days[0].uptime, null, 'before tracking: no data');
  await Status.recordIncident(start + 60 * 60e3, start + 120 * 60e3);
  const r2 = await Status.report(start + 121 * 60e3, { fresh: true });
  assert.equal(r2.incidents.length, 1);
  assert.equal(r2.incidents[0].minutes, 60);
  Status._reset();
});

test('weekly report numbers: this week against last week', async () => {
  const Health = require('../src/services/mail-health.service');
  const s = await Health.weeklyStats();
  for (const k of ['newMembers', 'active', 'jobs', 'applications', 'events']) {
    assert.equal(s[k].length, 2, k);
    assert.ok(s[k].every((n) => Number.isInteger(n) && n >= 0), k);
  }
  assert.ok(s.members >= 1);
  assert.equal(Health.isWeeklyReportTime(new Date('2026-12-21T05:30:00Z')), true, 'Monday 08:30 in Istanbul');
  assert.equal(Health.isWeeklyReportTime(new Date('2026-12-22T05:30:00Z')), false, 'Tuesday');
});
