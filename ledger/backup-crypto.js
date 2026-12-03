// Password-protected backup envelope. Shared by browser and Node (UMD).
// Format: {"ledgerEncrypted":1,"app":"ledger","kdf":"PBKDF2-SHA256","iter":310000,
//          "salt":b64(16),"iv":b64(12),"ct":b64(ciphertext||tag16)}
// Key is derived in memory only and never exported or persisted.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BackupCrypto = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ITER = 310000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function subtle() {
    if (typeof crypto !== 'undefined' && crypto.subtle) return crypto;
    if (typeof require === 'function') return require('crypto').webcrypto;
    throw new Error('WebCrypto unavailable');
  }
  function b64(buf) {
    const bytes = new Uint8Array(buf);
    if (typeof btoa === 'function') return btoa(String.fromCharCode(...bytes));
    return Buffer.from(bytes).toString('base64');
  }
  function unb64(s) {
    if (typeof atob === 'function') return Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0));
    return new Uint8Array(Buffer.from(s.trim(), 'base64'));
  }
  function random(n) { return subtle().getRandomValues(new Uint8Array(n)); }

  async function derive(pass, salt, iterations) {
    const sc = subtle();
    const base = await sc.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return sc.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: iterations || ITER, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  function isEnvelope(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value) && value.ledgerEncrypted !== undefined;
  }

  async function encrypt(text, pass, iterations) {
    const iter = iterations || ITER;
    const salt = random(16);
    const iv = random(12);
    const key = await derive(pass, salt, iter);
    const ct = await subtle().subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
    return JSON.stringify({
      ledgerEncrypted: 1,
      app: 'ledger',
      kdf: 'PBKDF2-SHA256',
      iter,
      salt: b64(salt),
      iv: b64(iv),
      ct: b64(ct)
    }, null, 2);
  }

  // Returns the plaintext string. Throws Error('format') for broken files and Error('password') for a bad password.
  async function decrypt(input, pass) {
    let o = input;
    if (typeof input === 'string') {
      try { o = JSON.parse(input); } catch { throw new Error('format'); }
    }
    if (!isEnvelope(o)) throw new Error('format');
    let salt, iv, ct;
    const iter = o.iter;
    try { salt = unb64(o.salt); iv = unb64(o.iv); ct = unb64(o.ct); } catch { throw new Error('format'); }
    if (o.ledgerEncrypted !== 1 || o.kdf !== 'PBKDF2-SHA256' ||
        !Number.isInteger(iter) || iter < 1000 || iter > 10000000 ||
        salt.length < 8 || iv.length !== 12 || ct.length <= 16) throw new Error('format');
    let plain;
    try {
      const key = await derive(pass, salt, iter);
      plain = await subtle().subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    } catch {
      throw new Error('password');
    }
    return dec.decode(plain);
  }

  return { ITER, isEnvelope, derive, encrypt, decrypt };
});
