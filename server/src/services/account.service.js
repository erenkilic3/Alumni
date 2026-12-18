/**
 * Personal data: export everything we hold about a member, or delete the account.
 *
 * Works through the models (PostgreSQL or the in-memory store) instead of relying
 * on foreign keys, which older databases may not have.
 */
const UserModel = require('../models/user.model');
const { Sessions, Mfa } = require('../models/security.model');
const AlumniModel = require('../models/alumni.model');
const JobPostingModel = require('../models/job-posting.model');
const ApplicationModel = require('../models/application.model');
const ContactModel = require('../models/contact.model');
const Notifications = require('../models/notification.model');
const Events = require('../models/event.model');
const Mentorships = require('../models/mentorship.model');
const Referrals = require('../models/referral.model');
const NotificationPrefs = require('../models/notification-prefs.model');
const SavedJobs = require('../models/saved-job.model');
const { ProfileExtras, Cvs } = require('../models/profile.model');
const { Reports, Blocks, Suspensions } = require('../models/moderation.model');
const PushSubscriptions = require('../models/push-subscription.model');
const Verifications = require('../models/verification.model');
const Groups = require('../models/group.model');
const Stories = require('../models/story.model');
const Surveys = require('../models/survey.model');
const Volunteers = require('../models/volunteer.model');
const Held = require('../models/held-content.model');
const donations = () => require('../routes/api-campaign.routes').Donations;
const classPhotos = () => require('../routes/api-class.routes').ClassPhotos;

async function jobsOf(user, alumni) {
  const byUser = await JobPostingModel.findByUserId(user.id).catch(() => []);
  const byProfile = alumni ? await JobPostingModel.findByAlumniId(alumni.id).catch(() => []) : [];
  const seen = new Map();
  [...(byUser || []), ...(byProfile || [])].forEach((j) => seen.set(String(j.id), j));
  return [...seen.values()];
}

async function conversationsOf(user) {
  return (await ContactModel.findThreadsForUser(user.id).catch(() => [])) || [];
}

/** Everything we store about this member, as plain JSON. */
async function exportData(userId) {
  const user = await UserModel.findById(userId);
  if (!user) return null;
  const alumni = await AlumniModel.findByUserId(user.id).catch(() => null);
  const jobs = await jobsOf(user, alumni);
  const applications = (await ApplicationModel.findByUserId(user.id).catch(() => [])) || [];

  const jobsPosted = [];
  for (const job of jobs) {
    const received = (await ApplicationModel.findByJobId(job.id).catch(() => [])) || [];
    // Applicants' own details belong to them, so only the count is included.
    jobsPosted.push({ ...job, applicationsReceived: received.length });
  }

  const myApplications = [];
  for (const a of applications) {
    const job = await JobPostingModel.findById(a.jobId).catch(() => null);
    myApplications.push({ ...a, job: job ? { id: job.id, title: job.title, company: job.company } : null });
  }

  const conversations = [];
  for (const c of await conversationsOf(user)) {
    const replies = (await ContactModel.findReplies(c.id).catch(() => [])) || [];
    const mine = (fromId) => String(fromId) === String(user.id);
    conversations.push({
      id: c.id,
      with: mine(c.fromUserId) ? (c.alumniName || 'Alumni') : (c.fromName || c.senderName || 'Member'),
      startedAt: c.createdAt,
      messages: [
        { from: mine(c.fromUserId) ? 'you' : 'them', body: c.message, at: c.createdAt },
        ...replies.map((r) => ({ from: mine(r.fromUserId) ? 'you' : 'them', body: r.body, at: r.createdAt }))
      ]
    });
  }

  const notifications = await Notifications.listForUser(user.id, 50).catch(() => []);
  const eventsOrganised = await Events.findByCreator(user.id).catch(() => []);
  const eventsGoing = await Events.rsvpsOf(user.id).catch(() => []);
  const mentorships = await Mentorships.forUser(user.id).catch(() => ({ asMentor: [], asMentee: [] }));
  const referrals = await Referrals.forUser(user.id).catch(() => ({ received: [], sent: [] }));
  const savedJobIds = await SavedJobs.idsFor(user.id).catch(() => []);
  const extras = alumni ? await ProfileExtras.get(alumni.id).catch(() => null) : null;
  const cv = await Cvs.info(user.id).catch(() => null);
  const reportsFiled = (await Reports.byReporter(user.id).catch(() => [])).map((r) => ({
    targetType: r.targetType, about: r.targetLabel, reason: r.reason, details: r.details, status: r.status, createdAt: r.createdAt
  }));
  const blockedMembers = await Blocks.listBy(user.id).catch(() => []);
  const pushDevices = (await PushSubscriptions.listForUser(user.id).catch(() => [])).map((d) => ({
    browser: d.userAgent, language: d.lang, since: d.createdAt, lastNotified: d.lastSuccessAt
  }));
  const verificationRequests = (await Verifications.listForUser(user.id).catch(() => [])).map((v) => ({
    graduationYear: v.graduationYear, department: v.department, studentNumber: v.studentNumber, note: v.note,
    status: v.status, decidedAt: v.decidedAt, decisionNote: v.decisionNote, createdAt: v.createdAt
  }));
  const notificationPrefs = await NotificationPrefs.get(user.id).catch(() => null);
  const sessions = (await Sessions.listForUser(user.id).catch(() => [])).map((x) => ({ method: x.method, ip: x.ip, userAgent: x.userAgent, createdAt: x.createdAt, lastSeenAt: x.lastSeenAt }));
  const knownDevices = await require('./new-device.service').KnownDevices.list(user.id).catch(() => []);
  const passkeys = (await require('../models/passkey.model').listForUser(user.id).catch(() => [])).map((p) => ({ name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt }));
  const mfa = await Mfa.get(user.id).catch(() => null);
  const groupData = await Groups.exportFor(user.id).catch(() => ({ groups: [], posts: [] }));
  const stories = await Stories.listForUser(user.id).catch(() => []);
  const photos = await classPhotos().listForUser(user.id).catch(() => []);
  const surveyAnswers = await Surveys.listForUser(user.id).catch(() => []);
  const myDonations = await donations().listForUser(user.id).catch(() => []);
  const volunteerOffer = alumni ? await Volunteers.get(alumni.id).catch(() => null) : null;
  const heldPosts = await Held.forUser(user.id).catch(() => []);
  const { avatar, ...profile } = alumni || {};

  return {
    exportedAt: new Date().toISOString(),
    about: 'Personal data held by AlumniSphere for this account.',
    account: user,
    alumniProfile: alumni ? { ...profile, ...(extras || {}), hasPhoto: Boolean(avatar) } : null,
    cv: cv ? { ...cv, note: 'Download the file itself from your profile page.' } : null,
    jobsPosted,
    applications: myApplications,
    conversations,
    eventsOrganised,
    eventsGoing,
    mentorshipsAsMentor: mentorships.asMentor,
    mentorshipsAsMentee: mentorships.asMentee,
    referralsReceived: referrals.received,
    referralsSent: referrals.sent,
    savedJobIds,
    reportsFiled,
    blockedMembers,
    pushDevices,
    verificationRequests,
    groups: groupData.groups,
    groupPosts: groupData.posts,
    stories: stories.map((s) => ({ id: s.id, category: s.category, title: s.title, body: s.body, status: s.status, createdAt: s.createdAt, publishedAt: s.publishedAt })),
    classPhotos: photos,
    surveyAnswers,
    donations: myDonations.map((d) => ({ campaign: d.campaignTitle, amount: d.amount, reference: d.reference, status: d.status, anonymous: d.anonymous, message: d.message, createdAt: d.createdAt, confirmedAt: d.confirmedAt })),
    volunteerOffer: volunteerOffer ? { kinds: volunteerOffer.kinds, topics: volunteerOffer.topics, availability: volunteerOffer.availability, note: volunteerOffer.note, updatedAt: volunteerOffer.updatedAt } : null,
    postsWaitingForReview: heldPosts.map((h) => ({ kind: h.kind, content: h.payload, status: h.status, createdAt: h.createdAt, decidedAt: h.decidedAt })),
    notificationPrefs,
    signIn: { twoStep: Boolean(mfa && mfa.enabledAt), twoStepSince: mfa ? mfa.enabledAt : null, sessions, knownDevices, passkeys },
    notifications
  };
}

/**
 * Delete the account and everything that belongs to it: profile and photo, job
 * posts (with their applications), applications, conversations, notifications,
 * events they organised and their RSVPs, mentorships, saved jobs, CV and profile links.
 * Announcements stay, as they are published content of the network.
 */
async function deleteAccount(userId) {
  const user = await UserModel.findById(userId);
  if (!user) return { deleted: false };
  const alumni = await AlumniModel.findByUserId(user.id).catch(() => null);
  const summary = { jobs: 0, applications: 0, conversations: 0 };

  for (const job of await jobsOf(user, alumni)) {
    const received = (await ApplicationModel.findByJobId(job.id).catch(() => [])) || [];
    for (const a of received) await ApplicationModel.delete(a.id).catch(() => null);
    if (await JobPostingModel.delete(job.id).catch(() => null)) summary.jobs++;
  }
  for (const a of (await ApplicationModel.findByUserId(user.id).catch(() => [])) || []) {
    if (await ApplicationModel.delete(a.id).catch(() => null)) summary.applications++;
  }
  for (const c of await conversationsOf(user)) {
    if (await ContactModel.delete(c.id).catch(() => null)) summary.conversations++;
  }
  if (alumni) await AlumniModel.delete(alumni.id);
  await Notifications.deleteForUser(user.id).catch(() => null);
  summary.events = await Events.deleteForUser(user.id).catch(() => 0);
  await Mentorships.deleteForUser(user.id).catch(() => 0);
  await Referrals.deleteForUser(user.id).catch(() => 0);
  await NotificationPrefs.deleteForUser(user.id).catch(() => null);
  await require('../models/invitation.model').forgetUser(user.id).catch(() => null);
  await SavedJobs.deleteForUser(user.id).catch(() => null);
  await Cvs.delete(user.id).catch(() => null);
  if (alumni) await ProfileExtras.delete(alumni.id).catch(() => null);
  await Blocks.deleteForUser(user.id).catch(() => null);
  await Reports.forgetUser(user.id).catch(() => null);
  await Suspensions.lift(user.id).catch(() => null);
  await PushSubscriptions.deleteForUser(user.id).catch(() => null);
  await Verifications.deleteForUser(user.id).catch(() => null);
  await Groups.deleteForUser(user.id).catch(() => null);
  await Stories.deleteForUser(user.id).catch(() => null);
  await classPhotos().deleteForUser(user.id).catch(() => null);
  await Surveys.deleteForUser(user.id).catch(() => null);
  await Volunteers.deleteForUser(user.id).catch(() => null);
  await Held.deleteForUser(user.id).catch(() => null);
  await donations().forgetUser(user.id).catch(() => null);
  await Sessions.deleteForUser(user.id).catch(() => null);
  await Mfa.deleteForUser(user.id).catch(() => null);
  await require('./new-device.service').KnownDevices.forget(user.id).catch(() => null);
  await require('./event-mail.service').Store.deleteForUser(user.id).catch(() => null);
  await require('../models/passkey.model').deleteForUser(user.id).catch(() => null);
  require('./realtime.service').forget(user.id);
  await UserModel.delete(user.id);
  if (UserModel.passwordHashes) UserModel.passwordHashes.delete(String(user.id));
  return { deleted: true, ...summary, profile: Boolean(alumni) };
}

module.exports = { exportData, deleteAccount };
