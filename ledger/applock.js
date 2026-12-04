// App lock for the web client: PIN hash (never plaintext), auto-lock on background,
// and a full-screen cover. UMD so Node can verify the hash logic.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AppLock = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const KEY = 'ledger.lock';
  const FKEY = 'ledger.lock.fail';
  const ITER = 120000;
  const enc = new TextEncoder();
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

  function subtle() {
    if (typeof crypto !== 'undefined' && crypto.subtle) return crypto;
    if (typeof require === 'function') return require('crypto').webcrypto;
    throw new Error('WebCrypto unavailable');
  }
  function random(n) { return subtle().getRandomValues(new Uint8Array(n)); }

  async function hash(pin, saltHex) {
    const salt = Uint8Array.from(saltHex.match(/../g) || [], b => parseInt(b, 16));
    const base = await subtle().subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle().subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, 256
    );
    return hex(bits);
  }

  function configured() {
    try { return !!JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return false; }
  }
  function getConf() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
  }
  async function enable(pin, delaySec) {
    if (!/^\d{6,8}$/.test(pin)) throw new Error('PIN 需要 6 到 8 位数字');
    const saltHex = hex(random(16));
    const conf = { salt: saltHex, hash: await hash(pin, saltHex), delay: delaySec || 0 };
    localStorage.setItem(KEY, JSON.stringify(conf));
    localStorage.removeItem(FKEY);
    return conf;
  }
  function disable() { localStorage.removeItem(KEY); localStorage.removeItem(FKEY); }

  // 失败计数放 localStorage：重启应用也绕不过等待期。
  function fails() {
    try { return JSON.parse(localStorage.getItem(FKEY) || 'null') || { n: 0, until: 0 }; }
    catch { return { n: 0, until: 0 }; }
  }
  function waitLeft() { return Math.max(0, (fails().until || 0) - Date.now()); }
  function penalty() {
    const n = fails().n + 1;
    // 前 3 次不罚，之后 5s 起翻倍，上限 5 分钟
    const ms = n <= 3 ? 0 : Math.min(300000, 5000 * Math.pow(2, n - 4));
    localStorage.setItem(FKEY, JSON.stringify({ n, until: Date.now() + ms }));
    return ms;
  }

  async function verify(pin) {
    const conf = getConf();
    if (!conf) return false;
    if (waitLeft() > 0) return false;
    if ((await hash(pin, conf.salt)) === conf.hash) { localStorage.removeItem(FKEY); return true; }
    penalty();
    return false;
  }
  function delay() { return getConf()?.delay || 0; }

  return { KEY, ITER, hash, configured, getConf, enable, disable, verify, delay, waitLeft, fails };
});
