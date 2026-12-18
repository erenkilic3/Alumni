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
