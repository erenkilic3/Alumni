/**
 * Inviting members: check a CSV (or a single entry), send invitation emails, and
 * turn an accepted invitation into an account.
 *
 * Accepting creates the account with the details the admin gave, a confirmed email
 * (the link reached that inbox) and, for graduates, the verified-graduate mark
 * (the school's own list vouches for them).
 */
const Invitations = require('../models/invitation.model');
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const MailtrapService = require('./mailtrap.service');
const { parse } = require('../utils/csv');
const { siteUrl } = require('../utils/site-url');

const MAX_ROWS = 1000;
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

// Header names understood in English and Turkish, compared without case, spaces or accents.
const HEADERS = {
  name: ['name', 'fullname', 'adsoyad', 'adsoyadi', 'isim', 'ad'],
  email: ['email', 'emailaddress', 'mail', 'eposta', 'epostaadresi'],
  role: ['role', 'type', 'rol', 'tur', 'uyelik'],
  department: ['department', 'program', 'bolum', 'bolumu'],
  graduationYear: ['graduationyear', 'classof', 'year', 'mezuniyetyili', 'mezuniyet', 'yil'],
  company: ['company', 'employer', 'sirket', 'firma', 'kurum'],
  jobTitle: ['jobtitle', 'title', 'position', 'pozisyon', 'unvan', 'gorev']
};
const ROLE_WORDS = {
  ALUMNI: ['alumni', 'alumnus', 'alumna', 'graduate', 'mezun'],
  STUDENT: ['student', 'ogrenci']
};

const fold = (s) => String(s || '').toLocaleLowerCase('tr')
  .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

function headerMap(cells) {
  const map = {};
  cells.forEach((c, i) => {
    const key = Object.keys(HEADERS).find((k) => HEADERS[k].includes(fold(c)));
    if (key && map[key] === undefined) map[key] = i;
  });
  return map;
}

function roleOf(value) {
  const v = fold(value);
  if (!v) return 'ALUMNI';
  for (const [role, words] of Object.entries(ROLE_WORDS)) if (words.includes(v)) return role;
  return null;
}

/** Validate one entry. @returns {{ value?, errors: string[] }} */
function validateEntry(raw) {
  const errors = [];
  const name = String(raw.name || '').trim().replace(/\s+/g, ' ');
  const email = String(raw.email || '').trim().toLowerCase();
  const role = roleOf(raw.role);
  const department = String(raw.department || '').trim();
  const yearText = String(raw.graduationYear ?? '').trim();
  const year = yearText ? Number(yearText) : null;
  const company = String(raw.company || '').trim();
  const jobTitle = String(raw.jobTitle || '').trim();
  const maxYear = new Date().getFullYear() + 6;

  if (name.length < 2 || name.length > 120) errors.push('Name is missing or too long.');
  if (!EMAIL_RE.test(email) || email.length > 255) errors.push('Email address is not valid.');
  if (!role) errors.push('Role must be alumni or student.');
  if (department.length > 120) errors.push('Department is too long.');
  if (yearText && (!Number.isInteger(year) || year < 1950 || year > maxYear)) errors.push(`Graduation year must be between 1950 and ${maxYear}.`);
  if (company.length > 200 || jobTitle.length > 200) errors.push('Company or job title is too long.');
  return {
    errors,
    value: errors.length ? null : { name, email, role, department, graduationYear: year, company, jobTitle }
  };
}

/**
 * Read a CSV and say what would happen to each row.
 * Row status: 'new' | 'resend' (an open invitation exists) | 'member' (already has an
 * account, skipped) | 'duplicate' (same address earlier in the file) | 'invalid'.
 */
async function check(csvText) {
  const rows = parse(csvText);
  if (!rows.length) return { error: 'The file is empty.' };
  const map = headerMap(rows[0]);
  if (map.name === undefined || map.email === undefined) {
    return { error: 'The first row must name the columns, with at least "name" and "email".' };
  }
  const body = rows.slice(1);
  if (!body.length) return { error: 'The file has no members under the header row.' };
  if (body.length > MAX_ROWS) return { error: `Import at most ${MAX_ROWS} members at a time.` };

  const seen = new Set();
  const out = [];
  for (let i = 0; i < body.length; i++) {
    const cells = body[i];
    const raw = {};
    for (const [key, idx] of Object.entries(map)) raw[key] = cells[idx] ?? '';
    const { value, errors } = validateEntry(raw);
    const line = i + 2;
    if (!value) { out.push({ line, status: 'invalid', errors, entry: raw }); continue; }
    if (seen.has(value.email)) { out.push({ line, status: 'duplicate', errors: [], entry: value }); continue; }
    seen.add(value.email);
    if (await UserModel.findByEmail(value.email).catch(() => null)) { out.push({ line, status: 'member', errors: [], entry: value }); continue; }
    const open = await Invitations.findOpenByEmail(value.email);
    out.push({ line, status: open ? 'resend' : 'new', errors: [], entry: value });
  }
  const summary = { total: out.length, new: 0, resend: 0, member: 0, duplicate: 0, invalid: 0 };
  for (const r of out) summary[r.status] += 1;
  return { rows: out, summary, columns: Object.keys(map) };
}

const inviteUrl = (req, token) => `${siteUrl(req)}/invite?token=${encodeURIComponent(token)}`;

async function sendEmail(req, invitation, token, inviter) {
  const url = inviteUrl(req, token);
  const esc = (v) => MailtrapService.escapeHtml(v);
  const from = inviter && inviter.name ? inviter.name : 'The alumni office';
  try {
    const result = await MailtrapService.sendEmail({
      to: invitation.email,
      toName: invitation.name,
      subject: "You're invited to AlumniSphere",
      text: [
        `Hello ${invitation.name},`,
        '',
        `${from} invited you to AlumniSphere, the network of our graduates and students.`,
        'Set a password to open your account. Your details are already filled in.',
        '',
        `Accept the invitation (valid for ${Invitations.TTL_DAYS} days):`,
        url,
        '',
        "If you weren't expecting this, you can ignore this email."
      ].join('\n'),
      html: `
        <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; color: #111827;">
          <p style="margin: 0 0 10px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; font-weight: 600;">AlumniSphere</p>
          <h2 style="margin: 0 0 14px; font-size: 22px; font-weight: 600;">You're invited</h2>
          <p style="margin: 0 0 20px; line-height: 1.6; color: #374151;">Hello ${esc(invitation.name)}, ${esc(from)} invited you to AlumniSphere, the network of our graduates and students. Set a password to open your account; your details are already filled in.</p>
          <p style="margin: 0 0 20px;"><a href="${esc(url)}" style="display: inline-block; padding: 11px 20px; background: #111827; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">Accept invitation</a></p>
          <p style="margin: 0 0 8px; font-size: 13px; color: #6b7280;">The link is valid for ${Invitations.TTL_DAYS} days.</p>
          <p style="margin: 0; font-size: 12px; color: #9ca3af;">If you weren't expecting this, you can ignore this email.</p>
        </div>`,
      category: 'Invitation'
    });
    const status = result.simulated ? 'SIMULATED' : (result.delivery && result.delivery.status) || 'SENT';
    await Invitations.setEmailStatus(invitation.id, status);
    return { status, url };
  } catch (err) {
    await Invitations.setEmailStatus(invitation.id, 'FAILED');
    return { status: 'FAILED', url, error: err.message };
  }
}

/**
 * Invite a list of checked entries. Members who already have an account are skipped.
 * @returns {Promise<{ results: object[], summary: object }>}
 */
async function inviteAll(req, entries, { send = true } = {}) {
  const batchId = `b${Date.now().toString(36)}`;
  const results = [];
  for (const entry of entries) {
    if (await UserModel.findByEmail(entry.email).catch(() => null)) {
      results.push({ email: entry.email, status: 'member' });
      continue;
    }
    const { invitation, token, refreshed } = await Invitations.upsert(entry, req.user.id, batchId);
    const mail = send ? await sendEmail(req, invitation, token, req.user) : { status: 'NOT_SENT', url: inviteUrl(req, token) };
    if (!send) await Invitations.setEmailStatus(invitation.id, 'NOT_SENT');
    results.push({ id: invitation.id, email: invitation.email, name: invitation.name, status: refreshed ? 'resent' : 'invited', emailStatus: mail.status, link: mail.url });
  }
  const summary = { invited: 0, resent: 0, member: 0, emailed: 0, notEmailed: 0 };
  for (const r of results) {
    summary[r.status] += 1;
    if (r.emailStatus === 'SENT' || r.emailStatus === 'DELIVERED' || r.emailStatus === 'QUEUED') summary.emailed += 1;
    else if (r.status !== 'member') summary.notEmailed += 1;
  }
  return { batchId, results, summary };
}

/** New link for an open invitation, emailed again. */
async function resend(req, id) {
  const inv = await Invitations.findById(id);
  if (!inv || inv.status === 'accepted' || inv.status === 'revoked') return null;
  const token = require('crypto').randomBytes(32).toString('base64url');
  const refreshed = await Invitations.refresh(inv.id, token);
  if (!refreshed) return null;
  const mail = await sendEmail(req, refreshed, token, req.user);
  return { invitation: { ...refreshed, emailStatus: mail.status }, link: mail.url, emailStatus: mail.status };
}

/**
 * Accept: create the account. @returns {{ user } | { error, status }}
 */
async function accept(token, { password }) {
  const inv = await Invitations.findByToken(token);
  if (!inv) return { error: 'This invitation link is no longer valid. Ask the alumni office for a new one.', status: 404 };
  if (await UserModel.findByEmail(inv.email).catch(() => null)) {
    await Invitations.revoke(inv.id).catch(() => null);
    return { error: 'An account with this email already exists. Log in instead.', status: 409 };
  }
  const { hashPassword, validatePassword } = require('../utils/password');
  const pwError = validatePassword(password);
  if (pwError) return { error: pwError, status: 400 };

  // Claim the invitation first so two clicks cannot create two accounts.
  const user = await UserModel.create({ name: inv.name, email: inv.email, role: inv.role, department: inv.department || 'Belirtilmedi' });
  const claimed = await Invitations.markAccepted(inv.id, user.id);
  if (!claimed) {
    await UserModel.delete(user.id).catch(() => null);
    return { error: 'This invitation link is no longer valid. Ask the alumni office for a new one.', status: 409 };
  }
  await UserModel.setPasswordHash(user.id, await hashPassword(password));
  let updated = (await UserModel.setEmailVerified(user.id, true)) || user;
  let alumniProfile = null;
  if (inv.role === 'ALUMNI') {
    alumniProfile = await AlumniModel.create({
      name: inv.name, graduationYear: inv.graduationYear || new Date().getFullYear(), department: inv.department || 'Belirtilmedi',
      company: inv.company || '', role: inv.jobTitle || '', userId: user.id
    }).catch(() => null);
    updated = (await UserModel.setVerified(user.id, { method: 'import', by: inv.invitedBy })) || updated;
  }
  return { user: updated, alumniProfile, invitation: claimed };
}

module.exports = { check, validateEntry, inviteAll, resend, accept, MAX_ROWS };
