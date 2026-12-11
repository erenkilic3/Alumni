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

const eventData = (e) => ({ eventId: String(e.id), title: e.title, startsAt: e.startsAt });

/** A new event goes to every member except its organiser. */
function event(e, organiser) {
  if (!e) return null;
  return safe(Notifications.createForEveryone('event', eventData(e), `/events/${encodeURIComponent(e.id)}`, { exceptUserId: organiser && organiser.id }));
}

/** A new event in a group goes to the group's members, not to everyone. */
function groupEvent(e, group, organiser) {
  if (!e || !group) return null;
  const Groups = require('../models/group.model');
  return safe(Groups.memberIds(group.id).then((ids) => Promise.all(ids
    .filter((id) => !organiser || id !== String(organiser.id))
    .map((id) => Notifications.create(id, 'group_event', { ...eventData(e), groupId: group.id, groupName: group.name }, `/events/${encodeURIComponent(e.id)}`)))));
}

/** A new post in a group: tell its other members. */
function groupPost(group, post, author) {
  if (!group || !post) return null;
  const Groups = require('../models/group.model');
  return safe(Groups.memberIds(group.id).then((ids) => Promise.all(ids
    .filter((id) => !author || id !== String(author.id))
    .map((id) => Notifications.create(id, 'group_post', {
      groupId: group.id, groupName: group.name, postId: post.id, name: author ? author.name : '', snippet: String(post.body).slice(0, 140)
    }, `/groups/${encodeURIComponent(group.id)}#post-${post.id}`)))));
}

const toAttendees = (attendees, by, fn) => safe(Promise.all((attendees || [])
  .filter((a) => !by || String(a.userId) !== String(by.id))
  .map(fn)));

/** Time or place changed: tell the people going. */
function eventChanged(e, attendees, by) {
  if (!e) return null;
  return toAttendees(attendees, by, (a) => Notifications.create(a.userId, 'event_changed', eventData(e), `/events/${encodeURIComponent(e.id)}`));
}

/** Event cancelled: tell the people going. */
function eventCancelled(e, attendees, by) {
  if (!e) return null;
  return toAttendees(attendees, by, (a) => Notifications.create(a.userId, 'event_cancelled', eventData(e), '/events'));
}

/** Someone asked an alumni mentor for mentorship. */
function mentorshipRequested(m, mentee) {
  if (!m) return null;
  return safe(Notifications.create(m.mentorUserId, 'mentorship_request', {
    mentorshipId: m.id, name: mentee ? mentee.name : '', topic: m.topic
  }, '/mentorship'));
}

/** The mentor accepted or declined. */
function mentorshipAnswered(m, mentor, outcome) {
  if (!m) return null;
  const link = outcome === 'accepted' && m.conversationId ? `/messages?c=${encodeURIComponent(m.conversationId)}` : '/mentorship';
  return safe(Notifications.create(m.menteeUserId, outcome === 'accepted' ? 'mentorship_accepted' : 'mentorship_declined', {
    mentorshipId: m.id, name: mentor ? mentor.name : ''
  }, link));
}

/** One side ended an active mentorship: tell the other. */
function mentorshipEnded(m, by) {
  if (!m || !by) return null;
  const other = String(by.id) === m.mentorUserId ? m.menteeUserId : m.mentorUserId;
  return safe(Notifications.create(other, 'mentorship_ended', { mentorshipId: m.id, name: by.name }, '/mentorship'));
}

/** A member asked a graduate for a referral. */
function referralRequested(r, requester) {
  if (!r) return null;
  return safe(Notifications.create(r.referrerUserId, 'referral_request', {
    referralId: r.id, name: requester ? requester.name : '', jobTitle: r.jobTitle, company: r.company
  }, '/referrals'));
}

/** The graduate accepted, declined, or has referred the member. */
function referralAnswered(r, referrer, outcome) {
  if (!r) return null;
  return safe(Notifications.create(r.requesterUserId, `referral_${outcome}`, {
    referralId: r.id, name: referrer ? referrer.name : '', jobTitle: r.jobTitle, company: r.company
  }, '/referrals'));
}

module.exports = {
  applicationStatus, applicationReceived, announcement, event, eventChanged, eventCancelled, groupEvent, groupPost,
  mentorshipRequested, mentorshipAnswered, mentorshipEnded, referralRequested, referralAnswered
};
