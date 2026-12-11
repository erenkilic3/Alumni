/**
 * Graduate verification.
 *
 * A member becomes "verified" in one of two ways:
 *   - email: their confirmed email address is on one of the school's domains
 *     (set by an admin, e.g. alumni.edu) — checked when they confirm their address
 *     or ask to be verified;
 *   - admin: an admin approves their request (or verifies them from the users table).
 */
const UserModel = require('../models/user.model');
const Verifications = require('../models/verification.model');
const Settings = require('../models/settings.model');
const Notifications = require('../models/notification.model');

const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

function cleanDomains(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : String(list || '').split(/[\s,;]+/)) {
    const d = String(raw || '').trim().toLowerCase().replace(/^@/, '');
    if (d && DOMAIN.test(d) && !out.includes(d)) out.push(d);
  }
  return out.slice(0, 20);
}

async function schoolDomains() {
  const fromEnv = cleanDomains(process.env.SCHOOL_EMAIL_DOMAINS || '');
  const saved = cleanDomains(await Settings.get('school_email_domains', []).catch(() => []));
  return Array.from(new Set([...saved, ...fromEnv]));
}

async function setSchoolDomains(list) {
  const clean = cleanDomains(list);
  await Settings.set('school_email_domains', clean);
  return clean;
}

/** Does this address belong to the school (the domain or a subdomain of it)? */
function onSchoolDomain(email, domains) {
  const host = String(email || '').toLowerCase().split('@')[1] || '';
  return Boolean(host) && domains.some((d) => host === d || host.endsWith('.' + d));
}

const notifyMember = (userId, approved, note) => Notifications.create(userId, approved ? 'verification_approved' : 'verification_rejected', note ? { note } : {}, '/profile').catch(() => null);

/**
 * Verify the member automatically when their confirmed address is on a school domain.
 * Never throws. @returns {Promise<object|null>} the updated user when it verified them
 */
async function autoVerify(user) {
  try {
    if (!user || user.verifiedAt || user.emailVerified !== true) return null;
    if (String(user.role).toUpperCase() === 'ADMIN') return null;
    if (!onSchoolDomain(user.email, await schoolDomains())) return null;
    const updated = await UserModel.setVerified(user.id, { method: 'email' });
    await Verifications.closePendingFor(user.id, { note: 'Verified by school email address' });
    await notifyMember(user.id, true);
    return updated;
  } catch (err) {
    console.error('⚠️ Automatic verification failed:', err.message);
    return null;
  }
}

/** Status for the member's own profile page. */
async function statusFor(user) {
  const [requests, domains] = await Promise.all([Verifications.listForUser(user.id), schoolDomains()]);
  return {
    verified: Boolean(user.verifiedAt),
    verifiedAt: user.verifiedAt || null,
    method: user.verifiedMethod || null,
    request: requests[0] || null,
    schoolDomains: domains,
    onSchoolDomain: onSchoolDomain(user.email, domains),
    emailVerified: user.emailVerified === true
  };
}

async function notifyAdmins(user, request) {
  const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
  await Promise.all(admins.map((a) => Notifications.create(a.id, 'verification_request', {
    requestId: request.id, name: user.name
  }, '/admin?tab=verifications').catch(() => null)));
}

async function approve(request, admin, note) {
  const decided = await Verifications.decide(request.id, { status: 'approved', by: admin.id, note });
  if (!decided) return null;
  await UserModel.setVerified(request.userId, { method: 'admin', by: admin.id });
  await notifyMember(request.userId, true);
  return decided;
}

async function reject(request, admin, note) {
  const decided = await Verifications.decide(request.id, { status: 'rejected', by: admin.id, note });
  if (!decided) return null;
  await notifyMember(request.userId, false, note);
  return decided;
}

async function verifyDirectly(userId, admin) {
  const user = await UserModel.setVerified(userId, { method: 'admin', by: admin.id });
  if (!user) return null;
  await Verifications.closePendingFor(userId, { by: admin.id, note: 'Verified by an admin' });
  await notifyMember(userId, true);
  return user;
}

module.exports = { schoolDomains, setSchoolDomains, cleanDomains, onSchoolDomain, autoVerify, statusFor, notifyAdmins, approve, reject, verifyDirectly };
