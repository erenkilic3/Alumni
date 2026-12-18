/* Passkeys in the browser: add one to your account, or sign in with one.
 * The server sends options with base64url strings; WebAuthn wants ArrayBuffers. */
(function (global) {
  'use strict';
  const API_BASE = ((location.hostname === 'localhost' || location.hostname === '127.0.0.1') && location.port === '3000') ? 'http://localhost:5001' : '';

  function toBuf(s) {
    const b64 = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function toB64u(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function call(method, path, body) {
    const res = await fetch(API_BASE + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const err = new Error(data.error || 'Something went wrong. Please try again.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // The browser's own wording for "cancelled" varies; say it plainly.
  function friendly(err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) return new Error('The passkey prompt was closed or timed out.');
    if (err && err.name === 'InvalidStateError') return new Error('This device already has a passkey for your account.');
    if (err && err.name === 'SecurityError') return new Error('Passkeys only work on the site\'s secure (https) address.');
    return err;
  }

  const supported = () => Boolean(global.PublicKeyCredential && global.isSecureContext && navigator.credentials && navigator.credentials.create);

  async function register(name) {
    const { options: o } = await call('POST', '/api/me/passkeys/options');
    let cred;
    try {
      cred = await navigator.credentials.create({
        publicKey: Object.assign({}, o, {
          challenge: toBuf(o.challenge),
          user: Object.assign({}, o.user, { id: toBuf(o.user.id) }),
          excludeCredentials: (o.excludeCredentials || []).map((c) => Object.assign({}, c, { id: toBuf(c.id) }))
        })
      });
    } catch (e) { throw friendly(e); }
    const r = cred.response;
    const credential = {
      id: cred.id,
      rawId: toB64u(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: toB64u(r.clientDataJSON),
        attestationObject: toB64u(r.attestationObject),
        transports: typeof r.getTransports === 'function' ? r.getTransports() : []
      }
    };
    return (await call('POST', '/api/me/passkeys', { credential, name: name || '' })).passkey;
  }

  /** @returns the sign-in response ({ token, user } or { mfaRequired, mfaToken }) */
  async function login() {
    const { options: o } = await call('POST', '/api/passkeys/login/options');
    let cred;
    try {
      cred = await navigator.credentials.get({
        publicKey: Object.assign({}, o, {
          challenge: toBuf(o.challenge),
          allowCredentials: (o.allowCredentials || []).map((c) => Object.assign({}, c, { id: toBuf(c.id) }))
        })
      });
    } catch (e) { throw friendly(e); }
    const r = cred.response;
    return call('POST', '/api/passkeys/login', {
      credential: {
        id: cred.id,
        rawId: toB64u(cred.rawId),
        type: cred.type,
        response: {
          clientDataJSON: toB64u(r.clientDataJSON),
          authenticatorData: toB64u(r.authenticatorData),
          signature: toB64u(r.signature),
          userHandle: r.userHandle ? toB64u(r.userHandle) : null
        }
      }
    });
  }

  const list = async () => (await call('GET', '/api/me/passkeys')).passkeys || [];
  const remove = (id) => call('DELETE', '/api/me/passkeys/' + encodeURIComponent(id));

  global.AlumniPasskey = { supported, register, login, list, remove };
})(window);
