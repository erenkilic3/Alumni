/**
 * "Recommended for you" jobs and saved-job deadline reminders.
 *
 * Recommendations are a transparent score, not a black box: each point comes with
 * a reason that is shown to the member (department match, skills, internship for
 * students, new, closing soon).
 */
const JobPostingModel = require('../models/job-posting.model');
const ApplicationModel = require('../models/application.model');
const AlumniModel = require('../models/alumni.model');
const SavedJobs = require('../models/saved-job.model');
const Notifications = require('../models/notification.model');

const GENERIC = new Set(['engineering', 'science', 'sciences', 'studies', 'administration', 'department', 'faculty', 'and', 'the', 'belirtilmedi']);
// Words a job in the field is likely to use, by department keyword.
const RELATED = {
  computer: ['software', 'developer', 'backend', 'frontend', 'web', 'data', 'cloud', 'devops'],
  software: ['software', 'developer', 'backend', 'frontend', 'web', 'cloud', 'devops'],
  electrical: ['hardware', 'embedded', 'electronics', 'power'],
  electronics: ['hardware', 'embedded', 'electrical'],
  industrial: ['operations', 'supply', 'logistics', 'analyst', 'process'],
  business: ['marketing', 'sales', 'finance', 'analyst', 'operations'],
  economics: ['finance', 'analyst', 'economist', 'banking'],
  psychology: ['research', 'hr', 'people', 'user research'],
  architecture: ['design', 'architect', 'autocad'],
  mechanical: ['manufacturing', 'cad', 'design', 'automotive'],
  civil: ['construction', 'structural', 'site']
};

const today = () => new Date().toISOString().slice(0, 10);
const isOpen = (job) => String(job.status || 'ACTIVE').toUpperCase() === 'ACTIVE' && (!job.deadline || job.deadline >= today());
const daysUntil = (date) => Math.round((new Date(date + 'T00:00:00Z') - new Date(today() + 'T00:00:00Z')) / 864e5);

function keywords(department) {
  const words = String(department || '').toLowerCase().split(/[^a-zçğıöşü]+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
  const related = words.flatMap((w) => RELATED[w] || []);
  return { own: words, related: [...new Set(related)] };
}

const jobText = (job) => [job.title, job.description, ...(job.requirements || [])].join(' ').toLowerCase();
const hasWord = (text, word) => new RegExp(`(^|[^a-z0-9çğıöşü])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9çğıöşü]|$)`).test(text);

/**
 * @returns {Promise<Array<{ job: object, score: number, reasons: string[] }>>}
 */
async function recommendFor(user, { limit = 6 } = {}) {
  const [jobs, applications, profile] = await Promise.all([
    JobPostingModel.findAll(),
    ApplicationModel.findByUserId(user.id).catch(() => []),
    AlumniModel.findByUserId(user.id).catch(() => null)
  ]);
  const applied = new Set((applications || []).map((a) => String(a.jobId)));
  const role = String(user.role || '').toUpperCase();
  const department = (profile && profile.department) || user.department;
  const { own, related } = keywords(department);
  const skills = (profile && Array.isArray(profile.skills) ? profile.skills : []).map((s) => String(s).toLowerCase().trim()).filter((s) => s.length >= 2);

  const candidates = (jobs || []).filter((j) => isOpen(j) && String(j.userId || '') !== String(user.id) && !applied.has(String(j.id)));
  const posterDept = new Map();
  for (const j of candidates) {
    if (j.alumniId && !posterDept.has(j.alumniId)) {
      const a = await AlumniModel.findById(j.alumniId).catch(() => null);
      posterDept.set(j.alumniId, a ? a.department : null);
    }
  }

  const scored = candidates.map((job) => {
    const text = jobText(job);
    let score = 0;
    const reasons = [];
    // Field fit counts most; who shared it is a weaker signal.
    const ownHit = own.find((w) => hasWord(text, w));
    const relHit = related.filter((w) => hasWord(text, w));
    if (ownHit || relHit.length) {
      score += ownHit ? 3 : 2;
      reasons.push(`Fits ${department}`);
    }
    if (department && job.alumniId && posterDept.get(job.alumniId) && String(posterDept.get(job.alumniId)).toLowerCase() === String(department).toLowerCase()) {
      score += 1.5; reasons.push(`Shared by a ${department} graduate`);
    }
    const skillHits = skills.filter((s) => text.includes(s)).slice(0, 3);
    if (skillHits.length) { score += skillHits.length; reasons.push(`Mentions ${skillHits.join(', ')}`); }
    const type = String(job.type || '').toLowerCase();
    if (role === 'STUDENT' && (type.includes('intern') || type.includes('part'))) { score += 1.5; reasons.push(type.includes('intern') ? 'Internship' : 'Part-time'); }
    const ageDays = (Date.now() - new Date(job.createdAt).getTime()) / 864e5;
    if (ageDays <= 14) { score += 1; reasons.push('New'); }
    if (job.deadline && daysUntil(job.deadline) <= 7) { score += 0.5; reasons.push(daysUntil(job.deadline) <= 0 ? 'Closes today' : `Closes in ${daysUntil(job.deadline)} days`); }
    return { job, score, reasons, ageDays };
  });

  scored.sort((a, b) => b.score - a.score || a.ageDays - b.ageDays);
  return scored.slice(0, limit).map(({ job, score, reasons }) => ({ job, score: Math.round(score * 10) / 10, reasons }));
}

/**
 * Remind members about saved jobs that close within two days and that they have
 * not applied to yet. Each saved job is reminded about once.
 * @returns {Promise<number>} reminders sent
 */
async function sendDeadlineReminders() {
  let sent = 0;
  for (const { userId, jobId } of await SavedJobs.notReminded()) {
    const job = await JobPostingModel.findById(jobId).catch(() => null);
    if (!job || !job.deadline || !isOpen(job)) continue;
    const days = daysUntil(job.deadline);
    if (days < 0 || days > 2) continue;
    const apps = (await ApplicationModel.findByUserId(userId).catch(() => [])) || [];
    if (!apps.some((a) => String(a.jobId) === String(jobId))) {
      await Notifications.create(userId, 'job_deadline', { jobId: String(job.id), jobTitle: job.title, company: job.company, deadline: job.deadline, days }, `/jobs/${encodeURIComponent(job.id)}`).catch(() => null);
      sent++;
    }
    await SavedJobs.markReminded(userId, jobId);
  }
  return sent;
}

let timer = null;
/** Check for reminders now and then every hour. */
function startReminderSchedule() {
  if (timer || process.env.NODE_ENV === 'test') return;
  const run = () => sendDeadlineReminders().catch((err) => console.error('⚠️ Deadline reminders failed:', err.message));
  setTimeout(run, 30 * 1000).unref();
  timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}

module.exports = { recommendFor, sendDeadlineReminders, startReminderSchedule, isOpen };
