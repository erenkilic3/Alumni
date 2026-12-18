/**
 * Title and body for a push notification, in the language the browser subscribed with.
 * Mirrors the sentences the notification panel builds in client/public/nav-role.js
 * (and their Turkish versions in client/public/i18n.js).
 */
const STATUS = {
  en: { PENDING: 'Pending', REVIEWING: 'In review', SHORTLISTED: 'Shortlisted', ACCEPTED: 'Accepted', REJECTED: 'Not selected' },
  tr: { PENDING: 'Beklemede', REVIEWING: 'İncelemede', SHORTLISTED: 'Ön elemeyi geçti', ACCEPTED: 'Kabul edildi', REJECTED: 'Seçilmedi' }
};

const clip = (s, n = 140) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

const TEXT = {
  en: {
    application_status: (d) => `Your application for ${d.jobTitle || 'a job'} is now ${STATUS.en[d.status] || d.status}.`,
    application_received: (d) => `${d.applicantName || 'Someone'} applied to ${d.jobTitle || 'your job'}.`,
    announcement: (d) => `New announcement: ${d.title || ''}`,
    event: (d) => `New event: ${d.title || ''}`,
    event_changed: (d) => `Time or place changed: ${d.title || ''}`,
    event_cancelled: (d) => `Event cancelled: ${d.title || ''}`,
    job_deadline: (d) => `${d.jobTitle || 'A saved job'}${Number(d.days) <= 0 ? ' closes today.' : Number(d.days) === 1 ? ' closes tomorrow.' : ` closes in ${d.days} days.`}`,
    mentorship_request: (d) => `${d.name || 'Someone'} asked you for mentorship.`,
    mentorship_accepted: (d) => `${d.name || 'Your mentor'} accepted your mentorship request.`,
    mentorship_declined: (d) => `${d.name || 'The mentor'} declined your mentorship request.`,
    mentorship_ended: (d) => `${d.name || 'Someone'} ended your mentorship.`,
    referral_request: (d) => `${d.name || 'Someone'} asked you for a referral: ${d.jobTitle || ''} at ${d.company || ''}.`,
    referral_accepted: (d) => `${d.name || 'The graduate'} agreed to refer you for ${d.jobTitle || 'the role'}.`,
    referral_referred: (d) => `${d.name || 'The graduate'} referred you for ${d.jobTitle || 'the role'} at ${d.company || ''}.`,
    referral_declined: (d) => `${d.name || 'The graduate'} can't refer you for ${d.jobTitle || 'the role'}.`,
    report_filed: (d) => `New report to review: ${d.label || ''}`,
    content_held: (d) => `Held by the content filter: ${d.label || ''}`,
    held_approved: (d) => `Your post was approved and published: ${d.label || ''}`,
    held_rejected: (d) => `Your post was not published: ${d.label || ''}`,
    system_error: (d) => `${d.source === 'client' ? 'Browser error: ' : 'Server error: '}${d.message || ''}`,
    group_post: (d) => `${d.name || 'Someone'} posted in ${d.groupName || 'your group'}: ${d.snippet || ''}`,
    group_event: (d) => `New event in ${d.groupName || 'your group'}: ${d.title || ''}`,
    verification_request: (d) => `${d.name || 'A member'} asked to be verified.`,
    verification_approved: () => 'Your account is now verified.',
    verification_rejected: () => 'Your verification request was not approved.',
    fallback: () => 'You have a new notification.',
    message: (name) => `New message from ${name || 'a member'}`
  },
  tr: {
    application_status: (d) => `${d.jobTitle || 'Bir ilan'} ilanına başvurunun durumu: ${STATUS.tr[d.status] || d.status}.`,
    application_received: (d) => `${d.applicantName || 'Biri'}, ${d.jobTitle || 'ilanın'} ilanına başvurdu.`,
    announcement: (d) => `Yeni duyuru: ${d.title || ''}`,
    event: (d) => `Yeni etkinlik: ${d.title || ''}`,
    event_changed: (d) => `Zamanı ya da yeri değişti: ${d.title || ''}`,
    event_cancelled: (d) => `Etkinlik iptal edildi: ${d.title || ''}`,
    job_deadline: (d) => `${d.jobTitle || 'Kaydettiğin bir ilan'}${Number(d.days) <= 0 ? ' bugün kapanıyor.' : Number(d.days) === 1 ? ' yarın kapanıyor.' : ` ${d.days} gün içinde kapanıyor.`}`,
    mentorship_request: (d) => `${d.name || 'Biri'} senden mentorluk istedi.`,
    mentorship_accepted: (d) => `${d.name || 'Mentorun'} mentorluk talebini kabul etti.`,
    mentorship_declined: (d) => `${d.name || 'Mentor'} mentorluk talebini reddetti.`,
    mentorship_ended: (d) => `${d.name || 'Biri'} mentorluğunuzu bitirdi.`,
    referral_request: (d) => `${d.name || 'Biri'} senden referans istedi: ${d.company || ''}, ${d.jobTitle || ''}.`,
    referral_accepted: (d) => `${d.name || 'Mezun'} seni ${d.jobTitle || 'pozisyon'} için önermeyi kabul etti.`,
    referral_referred: (d) => `${d.name || 'Mezun'} seni ${d.company || ''} şirketinde ${d.jobTitle || 'pozisyon'} için önerdi.`,
    referral_declined: (d) => `${d.name || 'Mezun'} seni ${d.jobTitle || 'bu pozisyon'} için öneremiyor.`,
    report_filed: (d) => `İncelenecek yeni şikâyet: ${d.label || ''}`,
    content_held: (d) => `İçerik filtresine takıldı: ${d.label || ''}`,
    held_approved: (d) => `Gönderin onaylandı ve yayınlandı: ${d.label || ''}`,
    held_rejected: (d) => `Gönderin yayınlanmadı: ${d.label || ''}`,
    system_error: (d) => `${d.source === 'client' ? 'Tarayıcı hatası: ' : 'Sunucu hatası: '}${d.message || ''}`,
    group_post: (d) => `${d.name || 'Biri'}, ${d.groupName || 'grubun'} grubunda paylaştı: ${d.snippet || ''}`,
    group_event: (d) => `${d.groupName || 'Grubun'} grubunda yeni etkinlik: ${d.title || ''}`,
    verification_request: (d) => `${d.name || 'Bir üye'} doğrulama istedi.`,
    verification_approved: () => 'Hesabın artık doğrulandı.',
    verification_rejected: () => 'Doğrulama talebin onaylanmadı.',
    fallback: () => 'Yeni bir bildirimin var.',
    message: (name) => `${name || 'Bir üye'} sana mesaj gönderdi`
  }
};

/** @returns {{ title: string, body: string }} */
function forNotification(n, lang) {
  const t = TEXT[lang === 'tr' ? 'tr' : 'en'];
  const fn = t[n.type] || t.fallback;
  return { title: 'AlumniSphere', body: clip(fn(n.data || {}), 180) };
}

/** @returns {{ title: string, body: string }} */
function forMessage(senderName, body, lang) {
  const t = TEXT[lang === 'tr' ? 'tr' : 'en'];
  return { title: clip(t.message(senderName), 80), body: clip(body, 140) };
}

module.exports = { forNotification, forMessage };
