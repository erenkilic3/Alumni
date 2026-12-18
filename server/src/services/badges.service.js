/**
 * Badges: small marks on a profile for giving back to the community. They are worked out
 * from what a member has done (nothing is stored), so they appear and disappear on their own.
 *
 * Only things that are already public, or that the member chose to share, earn a badge:
 * an anonymous gift never shows a donor badge.
 */
const UserModel = require('../models/user.model');
const AlumniModel = require('../models/alumni.model');
const Mentorships = require('../models/mentorship.model');
const Referrals = require('../models/referral.model');
const Stories = require('../models/story.model');
const Events = require('../models/event.model');
const Volunteers = require('../models/volunteer.model');
const JobPostingModel = require('../models/job-posting.model');

/** Order on the profile: rarest / most generous first. */
const DEFS = {
  mentor: { label: 'Mentor', text: (n) => `Mentored ${n} ${n === 1 ? 'person' : 'people'}` },
  donor: { label: 'Donor', text: () => 'Supported a school campaign' },
  referrer: { label: 'Door opener', text: (n) => `Referred ${n} ${n === 1 ? 'person' : 'people'} for a job` },
  organizer: { label: 'Organiser', text: (n) => `Organised ${n} ${n === 1 ? 'event' : 'events'}` },
  recruiter: { label: 'Hiring', text: (n) => `Posted ${n} ${n === 1 ? 'job' : 'jobs'}` },
  storyteller: { label: 'Storyteller', text: (n) => `Shared ${n} ${n === 1 ? 'story' : 'stories'}` },
  volunteer: { label: 'Volunteer', text: () => 'In the volunteer pool' },
  verified: { label: 'Verified graduate', text: () => 'Graduation confirmed by the school' }
};

const safe = (p, fallback) => Promise.resolve(p).catch(() => fallback);

/**
 * @param {string} userId
 * @returns {Promise<{ key: string, label: string, text: string, count: number }[]>}
 */
async function forUser(userId) {
  if (!userId) return [];
  const id = String(userId);
  const [user, alumni, mentorships, referrals, stories, events, jobs] = await Promise.all([
    safe(UserModel.findById(id), null),
    safe(AlumniModel.findByUserId(id), null),
    safe(Mentorships.forUser(id), { asMentor: [] }),
    safe(Referrals.forUser(id), { received: [] }),
    safe(Stories.listForUser(id), []),
    safe(Events.findByCreator(id), []),
    safe(JobPostingModel.findAll({ userId: id }), [])
  ]);
  if (!user) return [];
  const offer = alumni ? await safe(Volunteers.get(alumni.id), null) : null;
  const donations = await safe(require('../routes/api-campaign.routes').Donations.listForUser(id), []);

  const counts = {
    mentor: new Set((mentorships.asMentor || []).filter((m) => ['ACCEPTED', 'ENDED'].includes(m.status)).map((m) => m.menteeUserId)).size,
    donor: (donations || []).filter((d) => d.status === 'CONFIRMED' && !d.anonymous).length,
    referrer: (referrals.received || []).filter((r) => r.status === 'REFERRED').length,
    organizer: (events || []).filter((e) => new Date(e.startsAt).getTime() < Date.now()).length,
    recruiter: (jobs || []).filter((j) => String(j.userId) === id).length,
    storyteller: (stories || []).filter((s) => s.status === 'APPROVED').length,
    volunteer: offer && offer.kinds && offer.kinds.length ? 1 : 0,
    verified: user.verifiedAt ? 1 : 0
  };
  return Object.keys(DEFS)
    .filter((k) => counts[k] > 0)
    .map((k) => ({ key: k, label: DEFS[k].label, text: DEFS[k].text(counts[k]), count: counts[k] }));
}

module.exports = { forUser, DEFS };
