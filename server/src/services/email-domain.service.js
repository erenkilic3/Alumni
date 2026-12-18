/**
 * Checks on an email address's domain, used at sign-up and before mass mailings:
 *   isDisposable   throwaway inbox services (mailinator, 10minutemail, …)
 *   isPlaceholder  addresses that can't be real: the sample accounts, example/test domains
 *   hasMailServer  whether the domain accepts email at all (MX, or an A record as fallback);
 *                  unknown (DNS timeout) counts as yes, so a slow resolver never blocks anyone
 */
const dns = require('node:dns').promises;

const DISPOSABLE = new Set(`
0-mail.com 10mail.org 10minutemail.com 10minutemail.net 20minutemail.com 33mail.com dispostable.com
mailinator.com mailinator.net mailinator.org mailinator2.com guerrillamail.com guerrillamail.net guerrillamail.org
guerrillamail.biz guerrillamail.de guerrillamailblock.com sharklasers.com grr.la pokemail.net spam4.me
yopmail.com yopmail.net yopmail.fr cool.fr.nf jetable.fr.nf nospam.ze.tc nomail.xl.cx mega.zik.dj speed.1s.fr
courriel.fr.nf moncourrier.fr.nf monemail.fr.nf monmail.fr.nf temp-mail.org temp-mail.io tempmail.com tempmail.net
tempmailo.com tempmail.dev tempmail.plus tempr.email tempail.com tempinbox.com throwawaymail.com trashmail.com
trashmail.de trashmail.net trashmail.me trash-mail.com trashmail.ws mytrashmail.com getnada.com nada.email
getairmail.com maildrop.cc mailnesia.com mailcatch.com mailpoof.com mintemail.com mohmal.com moakt.com
emailondeck.com fakeinbox.com fakemail.net fake-mail.net fakemailgenerator.com emailfake.com email-fake.com
burnermail.io discard.email discardmail.com discardmail.de spambox.us spamgourmet.com spamex.com spaml.com
mailexpire.com mailforspam.com mailmetrash.com mailnull.com mailshell.com incognitomail.com anonbox.net
anonymbox.com deadaddress.com dodgit.com e4ward.com emailsensei.com emailtemporanea.com emailtemporario.com.br
filzmail.com harakirimail.com hidemail.de inboxkitten.com instant-mail.de jetable.org kasmail.com
kurzepost.de lroid.com mail-temp.com mailtemp.info mailtothis.com meltmail.com mvrht.com mytemp.email
no-spam.ws objectmail.com onewaymail.com owlymail.com pookmail.com proxymail.eu rcpt.at receiveee.com
safetymail.info selfdestructingmail.com sendspamhere.com shortmail.net sneakemail.com sofort-mail.de
spamavert.com spambog.com spambog.de spamcero.com spamfree24.org spamhole.com spamify.com spaminator.de
spammotel.com spamspot.com spamthis.co.uk superrito.com teleworm.us tempemail.net temporaryemail.net
temporaryinbox.com thankyou2010.com trbvm.com wegwerfmail.de wegwerfmail.net wh4f.org yepmail.net
zetmail.com zoemail.org 1secmail.com 1secmail.net 1secmail.org esiix.com wwjmp.com xojxe.com yoggm.com
emltmp.com dropmail.me 10minmail.com minuteinbox.com tmail.ws tmpmail.org tmpmail.net mailsac.com
inboxbear.com luxusmail.org spamdecoy.net tempmailaddress.com fexbox.org fexpost.com mailbox.in.ua
`.trim().split(/\s+/));

// The sample accounts the seeders create (see db/cleanup-demo.js); none of them is a real inbox.
const SAMPLE_EMAILS = new Set([
  'eren@alumni.edu', 'ayse.yilmaz@google.com', 'burak.demir@peak.com', 'mehmet@tesla.com', 'fatma@alumni.edu',
  'hakatosun@student.com', 'hakan.tosun@google.com', 'memetk3@student.com'
]);
const PLACEHOLDER_DOMAIN = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost|local|alumni\.edu|student\.com)$/i;

const domainOf = (email) => String(email || '').trim().toLowerCase().split('@')[1] || '';

function isDisposable(email) {
  const d = domainOf(email);
  if (!d) return false;
  if (DISPOSABLE.has(d)) return true;
  // Subdomains of a throwaway service (abc.mailinator.com).
  const parts = d.split('.');
  for (let i = 1; i < parts.length - 1; i++) if (DISPOSABLE.has(parts.slice(i).join('.'))) return true;
  return false;
}

function isPlaceholder(email) {
  const e = String(email || '').trim().toLowerCase();
  return SAMPLE_EMAILS.has(e) || PLACEHOLDER_DOMAIN.test(domainOf(e));
}

const cache = new Map(); // domain → { ok, at }
const CACHE_MS = 6 * 60 * 60 * 1000;

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms).unref())]);

/** @returns {Promise<boolean>} false only when DNS says the domain takes no email. */
async function hasMailServer(email, { timeoutMs = 5000 } = {}) {
  const d = domainOf(email);
  if (!d) return false;
  // A trailing dot makes the name absolute: the resolver doesn't also try it under the
  // container's search domains, which made answers for missing domains take seconds.
  const fqdn = `${d}.`;
  const hit = cache.get(d);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ok;
  let ok = true;
  try {
    const mx = await withTimeout(dns.resolveMx(fqdn), timeoutMs);
    // A "null MX" (RFC 7505: a single record with an empty exchange) means "no mail here".
    ok = mx.some((r) => r.exchange && r.exchange !== '.');
  } catch (err) {
    if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') {
      // No MX: mail falls back to the A/AAAA record, if there is one.
      try { ok = (await withTimeout(dns.resolve(fqdn), timeoutMs)).length > 0; } catch (e2) { ok = !(e2.code === 'ENOTFOUND' || e2.code === 'ENODATA'); }
    } else {
      ok = true; // timeout / server failure: don't block on our own DNS trouble
    }
  }
  cache.set(d, { ok, at: Date.now() });
  return ok;
}

/** Turned on in production (or with SIGNUP_DNS_CHECK=on); tests and local runs have no reliable DNS. */
const dnsCheckEnabled = () => {
  const v = String(process.env.SIGNUP_DNS_CHECK || '').toLowerCase();
  if (v === 'on' || v === 'true') return true;
  if (v === 'off' || v === 'false') return false;
  return process.env.NODE_ENV === 'production';
};

/**
 * Checks for an address someone is about to use (sign-up, fixing a typo).
 * @returns {Promise<string|null>} the error to show, or null when it is fine
 */
async function problemWith(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return 'Please enter a valid email address.';
  if (isDisposable(e)) return "Temporary email addresses can't be used. Please sign up with an address you keep.";
  if (dnsCheckEnabled() && !(await hasMailServer(e))) return `The domain "${domainOf(e)}" doesn't accept email. Please check the address for typos.`;
  return null;
}

module.exports = { isDisposable, isPlaceholder, hasMailServer, dnsCheckEnabled, domainOf, problemWith };
