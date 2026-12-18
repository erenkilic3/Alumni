/**
 * Which language an email to a member should be in:
 *   1. the language the site is showing right now (alumni_lang cookie, set by i18n.js), or
 *      a lang field the page sent;
 *   2. the language the member last used the site in (notification preferences);
 *   3. the browser's preferred language (Accept-Language);
 *   4. English.
 */
const ok = (v) => {
  const s = String(v || '').trim().toLowerCase().slice(0, 2);
  return s === 'tr' || s === 'en' ? s : null;
};

function cookieLang(req) {
  const raw = (req && req.headers && req.headers.cookie) || '';
  const m = /(?:^|;\s*)alumni_lang=([a-z]{2})/i.exec(raw);
  return m ? ok(m[1]) : null;
}

/** The language a request asks for, without looking anything up. */
function fromRequest(req) {
  if (!req) return null;
  return cookieLang(req) || ok(req.body && req.body.lang) || ok(req.query && req.query.lang);
}

function fromAcceptLanguage(req) {
  const header = String((req && req.headers && req.headers['accept-language']) || '');
  const first = header.split(',')[0];
  return ok(first);
}

async function forUser(req, user) {
  const direct = fromRequest(req);
  if (direct) return direct;
  if (user && user.id) {
    const prefs = await require('../models/notification-prefs.model').get(user.id).catch(() => null);
    if (prefs && ok(prefs.lang)) return prefs.lang;
  }
  return fromAcceptLanguage(req) || 'en';
}

/** Remember the language a request was made in for later emails (sign-up, password reset). */
function remember(req, user) {
  const lang = fromRequest(req) || fromAcceptLanguage(req);
  if (!lang || !user || !user.id) return;
  require('../models/notification-prefs.model').setLang(user.id, lang).catch(() => null);
}

module.exports = { forUser, fromRequest, fromAcceptLanguage, remember };
