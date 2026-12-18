/**
 * Content filter: catches profanity and spam in what members post, before it is published.
 * Flagged posts are not rejected — they wait for an admin (see models/held-content.model.js).
 *
 * Settings (app_settings key 'content_filter'): { enabled: boolean, words: string[] }
 * `words` are extra blocked words the admin adds; matching ignores case, Turkish letters and
 * repeated letters ("aptallll" matches "aptal").
 */
const Settings = require('../models/settings.model');

// Base list: common insults and slurs (Turkish and English). Whole words only, so "Sikkim" or
// "Scunthorpe" are not hit. Words that are also everyday words once folded ("göt" → "got", "piç" → "pic", "mal")
// are left out. Words of 5+ letters also match with Turkish suffixes ("gerizekalısın"). Kept short on purpose: admins add their own in Admin → Reports.
const BASE_WORDS = [
  // Turkish
  'amk', 'orospu', 'orosbu', 'yarrak', 'yarak', 'sikerim', 'siktir', 'sikik', 'sikeyim',
  'götveren', 'gotveren', 'ibne', 'puşt', 'pust', 'kahpe', 'şerefsiz', 'serefsiz', 'gerizekalı', 'gerizekali',
  'salak', 'aptal', 'dangalak', 'yavşak', 'yavsak', 'pezevenk', 'kaltak',
  // English
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bullshit', 'bitch', 'bastard', 'asshole', 'cunt', 'dick', 'whore',
  'slut', 'faggot', 'nigger', 'nigga'
];

// Words that are only spam in context; one of them plus a link is enough to hold a post.
const SPAM_WORDS = [
  'casino', 'kumarhane', 'bahis', 'bet', 'betting', 'iddaa', 'slot', 'rulet', 'jackpot', 'bonus', 'freespin',
  'kripto', 'crypto', 'bitcoin', 'forex', 'yatırım', 'investment', 'kazan', 'earn', 'profit', 'kâr', 'kar',
  'viagra', 'cialis', 'escort', 'loan', 'kredi', 'takipçi', 'followers', 'whatsapp', 'telegram'
];

const SHORTENERS = /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|cutt\.ly|is\.gd|shorturl\.at|rebrand\.ly|t\.me|wa\.me)\//i;

/** Lower case, Turkish letters folded to ASCII, accents stripped. */
function fold(text) {
  return String(text || '')
    .toLocaleLowerCase('tr')
    .replace(/[çćč]/g, 'c').replace(/ğ/g, 'g').replace(/[ıìíîï]/g, 'i').replace(/[öòóôõ]/g, 'o')
    .replace(/[şśš]/g, 's').replace(/[üùúû]/g, 'u').replace(/[âàáä]/g, 'a').replace(/[êèéë]/g, 'e')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/** Words of a text, folded, with letters repeated 3+ times squeezed ("çooook" → "cok"). */
function words(text) {
  // Leetspeak that keeps a word readable: s1kt1r, @ptal.
  const plain = fold(text).replace(/[@4]/g, 'a').replace(/[1!|]/g, 'i').replace(/0/g, 'o').replace(/3/g, 'e').replace(/\$/g, 's');
  return plain.split(/[^a-z0-9]+/).filter(Boolean).map((w) => w.replace(/(.)\1{2,}/g, '$1'));
}

let cache = null;
let cacheAt = 0;
async function settings() {
  if (cache && Date.now() - cacheAt < 30000) return cache;
  const raw = await Settings.get('content_filter', null).catch(() => null);
  cache = {
    enabled: !raw || raw.enabled !== false,
    words: Array.isArray(raw && raw.words) ? raw.words.map(String).filter(Boolean).slice(0, 300) : []
  };
  cacheAt = Date.now();
  return cache;
}

function forget() { cache = null; }

/** Clean up a list of words typed by an admin. */
function cleanWords(list) {
  const out = [];
  (Array.isArray(list) ? list : String(list || '').split(/[\n,]/)).forEach((w) => {
    // Stored as typed (folded, no look-alike digits) so the admin sees their own words back.
    const f = fold(w).split(/[^a-z0-9]+/).filter(Boolean).join(' ');
    if (f.length >= 2 && f.length <= 40 && !out.includes(f)) out.push(f);
  });
  return out.slice(0, 300);
}

async function save({ enabled, words: list }) {
  const value = { enabled: enabled !== false, words: cleanWords(list) };
  await Settings.set('content_filter', value);
  forget();
  return value;
}

/**
 * Check one or more pieces of text.
 * @returns {Promise<{ flagged: false } | { flagged: true, reason: 'INAPPROPRIATE'|'SPAM', why: string }>}
 */
async function check(...parts) {
  const conf = await settings();
  if (!conf.enabled) return { flagged: false };
  return checkWith(conf.words, parts.flat().filter((p) => p != null).map(String).join('\n'));
}

/** Pure check against a given extra word list (exported for tests). */
function checkWith(extraWords, text) {
  const list = words(text);
  const set = new Set(list);
  const joined = ' ' + list.join(' ') + ' ';
  const blocked = BASE_WORDS.concat(extraWords || []).map((w) => words(w).join(' ')).filter(Boolean);
  const hit = blocked.find((w) => (w.includes(' ')
    ? joined.includes(' ' + w + ' ')
    : set.has(w) || (w.length >= 5 && list.some((x) => x.startsWith(w)))));
  if (hit) return { flagged: true, reason: 'INAPPROPRIATE', why: `Contains a blocked word ("${hit}")` };

  const links = (String(text).match(/https?:\/\/|www\./gi) || []).length;
  const spamHits = SPAM_WORDS.filter((w) => set.has(fold(w))).length;
  if (links >= 4) return { flagged: true, reason: 'SPAM', why: `${links} links in one post` };
  if (links && SHORTENERS.test(text)) return { flagged: true, reason: 'SPAM', why: 'Uses a link shortener' };
  if (links && spamHits >= 2) return { flagged: true, reason: 'SPAM', why: 'Links with typical spam words' };
  if (spamHits >= 4) return { flagged: true, reason: 'SPAM', why: 'Many typical spam words' };

  const letters = String(text).replace(/[^\p{L}]/gu, '');
  const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
  if (letters.length >= 40 && upper / letters.length > 0.8) return { flagged: true, reason: 'SPAM', why: 'Written almost entirely in capitals' };
  if (/(.)\1{14,}/u.test(text)) return { flagged: true, reason: 'SPAM', why: 'The same character repeated many times' };
  if (/(\+?\d[\d\s-]{9,}\d)/.test(text) && spamHits >= 1) return { flagged: true, reason: 'SPAM', why: 'A phone number with typical spam words' };
  return { flagged: false };
}

module.exports = { check, checkWith, settings, save, forget, cleanWords, fold, words, BASE_WORDS };
