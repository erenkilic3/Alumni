/**
 * Passkeys (WebAuthn), with node:crypto only.
 *
 * Registration asks for no attestation ("none"): we trust the browser's word that the key was
 * made on this device, which is what passkeys are for. We check the challenge, the origin,
 * the relying party id hash and the user-presence flag, and keep the public key (as a JWK).
 * Sign-in checks the same, then the signature over authenticatorData ‖ SHA-256(clientDataJSON)
 * and the signature counter (a counter that goes backwards means a cloned key).
 *
 * Supported keys: ES256 (P-256, alg -7, what nearly every passkey uses) and RS256 (alg -257,
 * Windows Hello on older machines).
 */
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();

// ---------------------------------------------------------------- CBOR (the subset WebAuthn uses)

function cborDecode(buf, offset = 0) {
  const initial = buf[offset];
  if (initial === undefined) throw new Error('CBOR: unexpected end');
  const major = initial >> 5;
  const info = initial & 0x1f;
  let pos = offset + 1;
  let len;
  if (info < 24) len = info;
  else if (info === 24) { len = buf.readUInt8(pos); pos += 1; }
  else if (info === 25) { len = buf.readUInt16BE(pos); pos += 2; }
  else if (info === 26) { len = buf.readUInt32BE(pos); pos += 4; }
  else if (info === 27) { len = Number(buf.readBigUInt64BE(pos)); pos += 8; }
  else throw new Error('CBOR: indefinite lengths are not supported');

  switch (major) {
    case 0: return [len, pos];
    case 1: return [-1 - len, pos];
    case 2: { if (pos + len > buf.length) throw new Error('CBOR: bytes out of range'); return [buf.subarray(pos, pos + len), pos + len]; }
    case 3: { if (pos + len > buf.length) throw new Error('CBOR: text out of range'); return [buf.subarray(pos, pos + len).toString('utf8'), pos + len]; }
    case 4: {
      const arr = [];
      for (let i = 0; i < len; i++) { const [v, p] = cborDecode(buf, pos); arr.push(v); pos = p; }
      return [arr, pos];
    }
    case 5: {
      const obj = {};
      for (let i = 0; i < len; i++) {
        const [k, p1] = cborDecode(buf, pos);
        const [v, p2] = cborDecode(buf, p1);
        obj[String(k)] = v;
        pos = p2;
      }
      return [obj, pos];
    }
    case 7: {
      if (info === 20) return [false, pos];
      if (info === 21) return [true, pos];
      if (info === 22 || info === 23) return [null, pos];
      throw new Error('CBOR: floats are not supported');
    }
    default: throw new Error('CBOR: tags are not supported');
  }
}

// ---------------------------------------------------------------- authenticator data

function parseAuthData(buf) {
  if (buf.length < 37) throw new Error('Authenticator data is too short.');
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  const out = {
    rpIdHash, signCount,
    userPresent: Boolean(flags & 0x01),
    userVerified: Boolean(flags & 0x04),
    backupEligible: Boolean(flags & 0x08),
    backedUp: Boolean(flags & 0x10),
    hasCredential: Boolean(flags & 0x40)
  };
  if (out.hasCredential) {
    let pos = 37 + 16; // aaguid
    const idLen = buf.readUInt16BE(pos); pos += 2;
    out.credentialId = buf.subarray(pos, pos + idLen); pos += idLen;
    const [coseKey] = cborDecode(buf, pos);
    out.coseKey = coseKey;
  }
  return out;
}

/** COSE public key → { alg, jwk } */
function coseToJwk(cose) {
  const kty = cose['1'];
  const alg = cose['3'];
  if (kty === 2 && alg === -7 && cose['-1'] === 1) {
    return { alg: -7, jwk: { kty: 'EC', crv: 'P-256', x: b64u(cose['-2']), y: b64u(cose['-3']) } };
  }
  if (kty === 3 && alg === -257) {
    return { alg: -257, jwk: { kty: 'RSA', n: b64u(cose['-1']), e: b64u(cose['-2']) } };
  }
  throw new Error('This passkey uses a key type we do not support.');
}

// ---------------------------------------------------------------- checks

function checkClientData(clientDataJSON, { type, challenge, origins }) {
  let c;
  try { c = JSON.parse(fromB64u(clientDataJSON).toString('utf8')); } catch (_) { throw new Error('The browser sent data we could not read.'); }
  if (c.type !== type) throw new Error('The browser sent the wrong kind of response.');
  if (!challenge || c.challenge !== challenge) throw new Error('This passkey request has expired. Please try again.');
  if (!origins.includes(c.origin)) throw new Error('This passkey request came from another site.');
  return c;
}

/**
 * Check a new passkey. @returns {{ credentialId, alg, jwk, signCount, backedUp, transports }}
 */
function verifyRegistration(credential, { challenge, origins, rpId }) {
  const r = (credential && credential.response) || {};
  checkClientData(r.clientDataJSON, { type: 'webauthn.create', challenge, origins });
  const [att] = cborDecode(fromB64u(r.attestationObject));
  if (!att || !Buffer.isBuffer(att.authData)) throw new Error('The passkey response is incomplete.');
  const a = parseAuthData(att.authData);
  if (!a.rpIdHash.equals(sha256(rpId))) throw new Error('This passkey was made for another site.');
  if (!a.userPresent) throw new Error('The passkey was not confirmed on the device.');
  if (!a.hasCredential) throw new Error('The passkey response has no key.');
  const { alg, jwk } = coseToJwk(a.coseKey);
  // Make sure the key really is a key.
  crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const credentialId = b64u(a.credentialId);
  if (credential.id && credential.id !== credentialId) throw new Error('The passkey response does not match.');
  const transports = Array.isArray(r.transports) ? r.transports.filter((t) => /^[a-z-]{2,20}$/.test(t)).slice(0, 6) : [];
  return { credentialId, alg, jwk, signCount: a.signCount, backedUp: a.backedUp, userVerified: a.userVerified, transports };
}

/**
 * Check a sign-in with a stored passkey. @returns {{ signCount, userVerified }}
 */
function verifyAssertion(credential, stored, { challenge, origins, rpId }) {
  const r = (credential && credential.response) || {};
  const clientData = fromB64u(r.clientDataJSON);
  checkClientData(r.clientDataJSON, { type: 'webauthn.get', challenge, origins });
  const authData = fromB64u(r.authenticatorData);
  const a = parseAuthData(authData);
  if (!a.rpIdHash.equals(sha256(rpId))) throw new Error('This passkey was made for another site.');
  if (!a.userPresent) throw new Error('The passkey was not confirmed on the device.');
  const key = crypto.createPublicKey({ key: stored.jwk, format: 'jwk' });
  const data = Buffer.concat([authData, sha256(clientData)]);
  const ok = crypto.verify('sha256', data, key, fromB64u(r.signature));
  if (!ok) throw new Error('The passkey signature is not valid.');
  const prev = Number(stored.signCount) || 0;
  if ((a.signCount !== 0 || prev !== 0) && a.signCount <= prev) throw new Error('This passkey looks copied. Remove it and add it again.');
  return { signCount: a.signCount, userVerified: a.userVerified };
}

const newChallenge = () => b64u(crypto.randomBytes(32));

module.exports = { cborDecode, parseAuthData, coseToJwk, verifyRegistration, verifyAssertion, newChallenge, b64u, fromB64u, sha256 };
