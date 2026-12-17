/**
 * Profile completeness: how much of a graduate's profile is filled in, and what to add next.
 * The weights add up to 100. Each missing item links to where it is fixed.
 */
const AlumniModel = require('../models/alumni.model');
const UserModel = require('../models/user.model');
const Volunteers = require('../models/volunteer.model');
const { ProfileExtras, Cvs } = require('../models/profile.model');

const realPhoto = (v) => /^https?:\/\//.test(String(v || '')) || String(v || '').startsWith('/api/avatars/') || String(v || '').startsWith('data:image/');
const realBio = (v) => String(v || '').trim() !== 'New alumni profile.' && String(v || '').trim().length >= 60;

/**
 * @param {string} userId
 * @returns {Promise<{ hasProfile: boolean, score: number, items: { key, label, done, weight, href }[] }>}
 */
async function scoreFor(userId) {
  const [user, alumni] = await Promise.all([
    UserModel.findById(userId).catch(() => null),
    AlumniModel.findByUserId(userId).catch(() => null)
  ]);
  if (!alumni) {
    return {
      hasProfile: false,
      score: 0,
      items: [{ key: 'profile', label: 'Create your directory profile', done: false, weight: 100, href: '/alumni-portal' }]
    };
  }
  const [extras, cv, offer] = await Promise.all([
    ProfileExtras.get(alumni.id).catch(() => ProfileExtras.empty()),
    Cvs.info(userId).catch(() => null),
    Volunteers.get(alumni.id).catch(() => null)
  ]);
  const dash = '/alumni-portal';
  const items = [
    { key: 'photo', label: 'Add a photo', done: realPhoto(alumni.avatar), weight: 15, href: dash + '#apPhoto' },
    { key: 'headline', label: 'Add your job title and company', done: Boolean(alumni.role && alumni.company), weight: 15, href: dash + '#apRole' },
    { key: 'bio', label: 'Write a short bio', done: realBio(alumni.bio), weight: 15, href: dash + '#apBio' },
    { key: 'location', label: 'Add your city', done: Boolean(alumni.location), weight: 8, href: dash + '#apLocation' },
    { key: 'industry', label: 'Choose your industry', done: Boolean(alumni.industry), weight: 7, href: dash + '#apIndustry' },
    { key: 'skills', label: 'List 3 or more skills', done: (alumni.skills || []).filter(Boolean).length >= 3, weight: 10, href: dash + '#apSkills' },
    { key: 'experience', label: 'Add your work experience', done: (extras.experience || []).length > 0, weight: 10, href: dash + '#apExperience' },
    { key: 'links', label: 'Add your LinkedIn or website', done: Boolean(extras.linkedinUrl || extras.websiteUrl), weight: 5, href: dash + '#apLinkedin' },
    { key: 'email', label: 'Confirm your email address', done: Boolean(user && user.emailVerified), weight: 5, href: '/profile' },
    { key: 'verified', label: 'Get verified as a graduate', done: Boolean(user && user.verifiedAt), weight: 5, href: '/profile#verifyPanel' },
    { key: 'giveBack', label: 'Offer mentoring or join the volunteer pool', done: Boolean(alumni.isMentor || (offer && offer.kinds.length)), weight: 5, href: '/volunteers#offer' }
  ];
  // A CV is useful but optional; it is shown as a tip and not counted.
  const score = items.reduce((sum, i) => sum + (i.done ? i.weight : 0), 0);
  return { hasProfile: true, score, items, alumniId: alumni.id, hasCv: Boolean(cv) };
}

module.exports = { scoreFor };
