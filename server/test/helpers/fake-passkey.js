/**
 * A software passkey for tests: produces the registration and sign-in responses a browser
 * would send, signed with a real P-256 key.
 */
const crypto = require('crypto');
const WebAuthn = require('../../src/utils/webauthn');

// ---------------------------------------------------------------- a tiny CBOR encoder (what an authenticator sends)
function cborHead(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}
function cbor(v) {
  if (Number.isInteger(v)) return v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([cborHead(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([cborHead(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([cborHead(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('unsupported');
}

/** A software passkey: makes registration and sign-in responses like a browser would. */
function fakeAuthenticator({ origin, rpId, userId }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16);
  let counter = 0;
  const clientData = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false }));
  const authData = (flags, withKey, rp = rpId) => {
    const head = Buffer.concat([WebAuthn.sha256(rp), Buffer.from([flags]), Buffer.alloc(4)]);
    head.writeUInt32BE(counter, 33);
    if (!withKey) return head;
    const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
    const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
    return Buffer.concat([head, Buffer.alloc(16), len, credId, cbor(cose)]);
  };
  return {
    id: WebAuthn.b64u(credId),
    register(challenge, { o, rp } = {}) {
      const ad = authData(0x45, true, rp); // UP + UV + AT
      return {
        id: WebAuthn.b64u(credId), rawId: WebAuthn.b64u(credId), type: 'public-key',
        response: {
          clientDataJSON: WebAuthn.b64u(clientData('webauthn.create', challenge, o)),
          attestationObject: WebAuthn.b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]))),
          transports: ['internal', 'hybrid']
        }
      };
    },
    sign(challenge, { uv = true, bump = 1, o } = {}) {
      counter += bump;
      const ad = authData(uv ? 0x05 : 0x01, false);
      const cd = clientData('webauthn.get', challenge, o);
      const sig = crypto.sign('sha256', Buffer.concat([ad, WebAuthn.sha256(cd)]), privateKey);
      return {
        id: WebAuthn.b64u(credId), rawId: WebAuthn.b64u(credId), type: 'public-key',
        response: { clientDataJSON: WebAuthn.b64u(cd), authenticatorData: WebAuthn.b64u(ad), signature: WebAuthn.b64u(sig), userHandle: WebAuthn.b64u(Buffer.from(String(userId))) }
      };
    }
  };
}

module.exports = { fakeAuthenticator, cbor };
