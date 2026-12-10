/**
 * Creates in-app notifications for things members should hear about. Never throws:
 * a failed notification must not fail the action that caused it.
 */
const Notifications = require('../models/notification.model');

const safe = (p) => Promise.resolve(p).catch((err) => { console.error('⚠️ Notification failed:', err.message); return null; });

/** The applicant's application changed status. */
function applicationStatus(application, job, status) {
  if (!application || !application.userId) return null;
  return safe(Notifications.create(application.userId, 'application_status', {
    jobId: job ? String(job.id) : String(application.jobId),
    jobTitle: job ? job.title : '',
    company: job ? job.company : '',
    status: String(status).toUpperCase()
  }, job ? `/jobs/${encodeURIComponent(job.id)}` : '/#applications'));
}

/** Someone applied to a job; tell whoever posted it. */
function applicationReceived(job, applicantName, applicantUserId) {
  if (!job || !job.userId || String(job.userId) === String(applicantUserId || '')) return null;
  return safe(Notifications.create(job.userId, 'application_received', {
    jobId: String(job.id),
    jobTitle: job.title,
    applicantName: applicantName || ''
  }, `/jobs/${encodeURIComponent(job.id)}`));
}

/** A published announcement goes to every member except its author. */
function announcement(item, author) {
  if (!item || (item.status && String(item.status).toUpperCase() !== 'ACTIVE')) return null;
  return safe(Notifications.createForEveryone('announcement', {
    announcementId: String(item.id),
    title: item.title,
    category: item.category || 'GENERAL'
  }, `/news/${encodeURIComponent(item.id)}`, { exceptUserId: author && author.id }));
}

module.exports = { applicationStatus, applicationReceived, announcement };
