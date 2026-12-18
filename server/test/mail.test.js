/**
 * Unit tests for the mail provider switch: with a Resend key, emails go to Resend with
 * this school's name on the sender; Mailtrap is still used when a caller asks for it.
 *
 *   node --test test/mail.test.js
 */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const KEYS = ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'MAIL_PROVIDER', 'MAILTRAP_API_TOKEN', 'MAILTRAP_INBOX_ID', 'MAILTRAP_MODE'];
let saved;
let calls;
const realFetch = global.fetch;
const Mail = require('../src/services/mailtrap.service');

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  KEYS.forEach((k) => delete process.env[k]);
  calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'em_123' }) };
  };
});
afterEach(() => {
  KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
  global.fetch = realFetch;
});

test('without any key, mail is simulated and nothing is sent', async () => {
  const r = await Mail.sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'x' });
  assert.equal(r.simulated, true);
  assert.equal(calls.length, 0);
});

test('with a Resend key, mail goes to Resend from the configured address', async () => {
  process.env.RESEND_API_KEY = 're_test';
  process.env.RESEND_FROM_EMAIL = 'AlumniSphere <noreply@alumnisphere.com.tr>';
  const r = await Mail.sendEmail({ to: 'a@example.com', toName: 'A', subject: 'Welcome', html: '<p>hi</p>', text: 'hi' });
  assert.equal(r.simulated, false);
  assert.equal(r.provider, 'resend');
  assert.deepEqual(r.providerResponse.message_ids, ['em_123']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer re_test');
  assert.match(calls[0].body.from, /<noreply@alumnisphere\.com\.tr>$/);
  assert.deepEqual(calls[0].body.to, ['a@example.com']);
  assert.equal(calls[0].body.subject, 'Welcome');
  assert.equal(calls[0].body.html, '<p>hi</p>');
});

test('the welcome and verification emails use Resend too', async () => {
  process.env.RESEND_API_KEY = 're_test';
  await Mail.sendVerificationEmail({ email: 'b@example.com', name: 'B' }, { verifyUrl: 'https://x/verify?t=1', welcome: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.match(calls[0].body.from, /<onboarding@resend\.dev>$/);
});

test('a Resend error is reported, not hidden', async () => {
  process.env.RESEND_API_KEY = 're_test';
  global.fetch = async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ message: 'The domain is not verified' }) });
  await assert.rejects(Mail.sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'x' }), /not verified/);
  assert.equal(Mail.getHistory()[0].status, 'FAILED');
});

test('Mailtrap is used when the caller asks for it', async () => {
  process.env.RESEND_API_KEY = 're_test';
  process.env.MAILTRAP_API_TOKEN = 'mt';
  process.env.MAILTRAP_MODE = 'production';
  await Mail.sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'x', provider: 'mailtrap' });
  assert.equal(calls[0].url, 'https://send.api.mailtrap.io/api/send');
});

test('MAIL_PROVIDER=mailtrap keeps Mailtrap even with a Resend key', async () => {
  process.env.RESEND_API_KEY = 're_test';
  process.env.MAIL_PROVIDER = 'mailtrap';
  const r = await Mail.sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'x' });
  assert.equal(r.simulated, true);
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------- templates, language, suppression

const Templates = require('../src/services/mail-templates');
const EmailLog = require('../src/models/email-log.model');
const Domains = require('../src/services/email-domain.service');
const MailLang = require('../src/utils/mail-lang');

test('account emails come in Turkish and English', () => {
  const user = { name: 'Ayşe' };
  const tr = Templates.verify(user, { verifyUrl: 'https://x/v?t=1', welcome: true, lang: 'tr' });
  assert.match(tr.subject, /hoş geldin/);
  assert.match(tr.html, /lang="tr"/);
  assert.match(tr.html, /E-postayı onayla/);
  assert.ok(tr.text.includes('https://x/v?t=1'));
  const en = Templates.verify(user, { verifyUrl: 'https://x/v?t=1', reminder: true, lang: 'en' });
  assert.match(en.subject, /^Reminder/);
  assert.match(Templates.reset(user, { resetUrl: 'https://x/r', token: 'abc', lang: 'tr' }).subject, /şifreni sıfırla/);
  assert.match(Templates.passwordChanged(user, { loginUrl: 'https://x', lang: 'en' }).subject, /changed/);
  const alert = Templates.adminAlert({ title: { en: 'Down', tr: 'Kapalı' }, lines: [{ en: 'a<b', tr: 'c<d' }], url: 'https://x/admin', lang: 'tr' });
  assert.match(alert.subject, /Kapalı/);
  assert.ok(alert.html.includes('c&lt;d'), 'escaped');
  // Names are escaped in HTML.
  assert.ok(!Templates.welcome({ name: '<script>' }, { loginUrl: 'https://x', lang: 'en' }).html.includes('<script>'));
});

test('email language: the page language first, then the saved one, then the browser', async () => {
  assert.equal(await MailLang.forUser({ headers: { cookie: 'a=1; alumni_lang=tr' } }, null), 'tr');
  assert.equal(await MailLang.forUser({ headers: {}, body: { lang: 'tr' } }, null), 'tr');
  assert.equal(await MailLang.forUser({ headers: { 'accept-language': 'tr-TR,tr;q=0.9,en;q=0.8' } }, null), 'tr');
  assert.equal(await MailLang.forUser({ headers: { 'accept-language': 'de-DE' } }, null), 'en');
  assert.equal(await MailLang.forUser(null, null), 'en');
});

test('a bounced address gets no more email; a spam complaint still gets requested ones', async () => {
  process.env.RESEND_API_KEY = 're_test';
  await EmailLog.suppress('gone@example.com', 'bounce', 'test');
  const r1 = await Mail.sendEmail({ to: 'gone@example.com', subject: 'Hi', text: 'x', category: 'Password Reset' });
  assert.equal(r1.suppressed, true);
  assert.equal(calls.length, 0);

  await EmailLog.suppress('angry@example.com', 'complaint', 'test');
  const r2 = await Mail.sendEmail({ to: 'angry@example.com', subject: 'News', text: 'x', category: 'Newsletter' });
  assert.equal(r2.suppressed, true, 'no newsletter');
  const r3 = await Mail.sendEmail({ to: 'angry@example.com', subject: 'Reset', text: 'x', category: 'Password Reset' });
  assert.equal(r3.suppressed, undefined, 'the reset they asked for still goes');
  assert.equal(calls.length, 1);

  // A complaint never downgrades a bounce.
  await EmailLog.suppress('gone@example.com', 'complaint');
  assert.equal((await EmailLog.getSuppression('gone@example.com')).reason, 'bounce');

  // The account-email helpers report it instead of claiming it was sent.
  const v = await Mail.sendVerificationEmail({ email: 'gone@example.com', name: 'G' }, { verifyUrl: 'https://x' });
  assert.equal(v.sent, false);
  assert.equal(v.suppressed, true);
  await EmailLog.unsuppress('gone@example.com');
  await EmailLog.unsuppress('angry@example.com');
});

test('mass mail stops at 80% of the daily limit; account emails still go', async () => {
  process.env.RESEND_API_KEY = 're_test';
  process.env.MAIL_DAILY_LIMIT = '5';
  try {
    for (let i = 0; i < 4; i++) await Mail.sendEmail({ to: `n${i}@example.com`, subject: 'News', text: 'x', category: 'Newsletter' });
    const sentBefore = calls.length;
    const blocked = await Mail.sendEmail({ to: 'n9@example.com', subject: 'News', text: 'x', category: 'Newsletter' });
    assert.equal(blocked.suppressed, true);
    assert.equal(blocked.code, 'daily_limit');
    assert.equal(calls.length, sentBefore);
    const reset = await Mail.sendEmail({ to: 'n9@example.com', subject: 'Reset', text: 'x', category: 'Password Reset' });
    assert.equal(reset.simulated, false);
  } finally {
    delete process.env.MAIL_DAILY_LIMIT;
  }
});

test('delivery check: a bounce or complaint reported by Resend suppresses the address', async () => {
  process.env.RESEND_API_KEY = 're_test';
  const Health = require('../src/services/mail-health.service');
  Health._reset();
  const events = { em_b: 'bounced', em_c: 'complained', em_d: 'delivered', em_q: 'queued' };
  const addr = { em_b: 'b@example.com', em_c: 'c@example.com', em_d: 'd@example.com', em_q: 'q@example.com' };
  // Old enough to be checked.
  for (const id of Object.keys(events)) {
    await EmailLog.record({ provider: 'resend', providerId: id, email: addr[id], category: 'Email Verification' });
    EmailLog.log[EmailLog.log.length - 1].createdAt = new Date(Date.now() - 5 * 60e3).toISOString();
  }
  const fetchImpl = async (url) => {
    const id = url.split('/').pop();
    return { ok: true, status: 200, json: async () => ({ id, last_event: events[id] }) };
  };
  await Health.checkDeliveries({ fetchImpl, pauseMs: 0 });
  assert.equal((await EmailLog.getSuppression('b@example.com')).reason, 'bounce');
  assert.equal((await EmailLog.getSuppression('c@example.com')).reason, 'complaint');
  assert.equal(await EmailLog.getSuppression('d@example.com'), null);
  assert.equal(await EmailLog.getSuppression('q@example.com'), null);
  const byId = Object.fromEntries(EmailLog.log.filter((r) => events[r.providerId]).map((r) => [r.providerId, r.status]));
  assert.deepEqual(byId, { em_b: 'bounced', em_c: 'complained', em_d: 'delivered', em_q: 'sent' });

  // A key that can't read emails back turns the checks off instead of failing every time.
  Health._reset();
  await EmailLog.record({ provider: 'resend', providerId: 'em_x', email: 'x@example.com' });
  EmailLog.log[EmailLog.log.length - 1].createdAt = new Date(Date.now() - 5 * 60e3).toISOString();
  let asked = 0;
  await Health.checkDeliveries({ fetchImpl: async () => { asked += 1; return { ok: false, status: 401, json: async () => ({}) }; }, pauseMs: 0 });
  await Health.checkDeliveries({ fetchImpl: async () => { asked += 1; return { ok: false, status: 401 }; }, pauseMs: 0 });
  assert.equal(asked, 1);
  Health._reset();
});

test('address checks: throwaway services, sample accounts and placeholder domains', () => {
  assert.equal(Domains.isDisposable('a@mailinator.com'), true);
  assert.equal(Domains.isDisposable('a@sub.guerrillamail.com'), true);
  assert.equal(Domains.isDisposable('a@gmail.com'), false);
  assert.equal(Domains.isPlaceholder('eren@alumni.edu'), true);
  assert.equal(Domains.isPlaceholder('x@foo.example.com'), true);
  assert.equal(Domains.isPlaceholder('x@test.local'), true);
  assert.equal(Domains.isPlaceholder('x@gmail.com'), false);
});
