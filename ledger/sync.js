// Encrypted sync transport + merge. UMD so Node can test the merge logic.
// Two backends: GitHub Gist (Bearer header) and WebDAV (Basic header).
// Tokens and the derived key are never persisted; both are held in memory by the caller.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LedgerSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FILE = 'ledger.enc.json';
  const DESC = '账号簿 · 加密数据（只有同步密码能解开）';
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

  async function derive(pass, salt) {
    const sc = subtle();
    const base = await sc.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return sc.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  async function seal(obj, key, saltB64) {
    const iv = random(12);
    const ct = await subtle().subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
    return JSON.stringify({ v: 1, salt: saltB64, iv: b64(iv), ct: b64(ct), at: Date.now() });
  }
  async function open(text, key) {
    const box = JSON.parse(text);
    if (box.v !== 1 || !box.iv || !box.ct) throw new Error('format');
    const pt = await subtle().subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
    return JSON.parse(dec.decode(pt));
  }

  // ---------- merge (logical clock, deterministic ties) ----------
  const emptyState = () => ({ v: 1, identities: [], accounts: [], deleted: {}, clock: 0 });
  const ck = x => Number(x?.clock) || 0;
  const sig = x => JSON.stringify(x);

  function merge(local, remote) {
    const out = emptyState();
    out.clock = Math.max(ck({ clock: local.clock }), ck({ clock: remote.clock }));
    const del = {};
    for (const src of [local.deleted || {}, remote.deleted || {}]) {
      for (const [id, t] of Object.entries(src)) {
        const v = Number(t) || 0;
        del[id] = Math.max(del[id] || 0, v);
      }
    }
    out.deleted = del;

    for (const kind of ['identities', 'accounts']) {
      const map = new Map();
      for (const x of [...(local[kind] || []), ...(remote[kind] || [])]) {
        if (!x || !x.id) continue;
        const cur = map.get(x.id);
        if (!cur) { map.set(x.id, x); continue; }
        const a = ck(x), b = ck(cur);
        if (a > b || (a === b && sig(x) > sig(cur))) map.set(x.id, x);
      }
      out[kind] = [...map.values()].filter(x => (del[x.id] || 0) < ck(x));
      out[kind].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
    }
    const ids = new Set(out.identities.map(i => i.id));
    for (const a of out.accounts) a.identityIds = (a.identityIds || []).filter(id => ids.has(id));
    return out;
  }

  // ---------- transport ----------
  function basic(user, pass) {
    const raw = `${user}:${pass}`;
    if (typeof btoa === 'function') return 'Basic ' + btoa(unescape(encodeURIComponent(raw)));
    return 'Basic ' + Buffer.from(raw, 'utf8').toString('base64');
  }
  function headers(conf, extra) {
    if (conf.provider === 'gist') {
      return { Authorization: 'Bearer ' + conf.token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', ...(extra || {}) };
    }
    return { Authorization: basic(conf.user || '', conf.token || ''), ...(extra || {}) };
  }

  async function readGist(conf) {
    const r = await fetch(`https://api.github.com/gists/${encodeURIComponent(conf.gistId)}`, { headers: headers(conf), cache: 'no-store' });
    if (r.status === 401) throw new Error('令牌无效或已过期');
    if (r.status === 403 || r.status === 404) throw new Error('令牌没有 gist 权限，或 gist 不存在');
    if (!r.ok) throw new Error('GitHub 返回 ' + r.status);
    const g = await r.json();
    const f = g.files && g.files[FILE];
    if (!f) return null;
    if (f.truncated || f.content == null) {
      const raw = await fetch(f.raw_url, { headers: headers(conf), cache: 'no-store' });
      if (!raw.ok) throw new Error('读取 gist 文件失败');
      return await raw.text();
    }
    return f.content;
  }
  async function writeGist(conf, content) {
    const r = await fetch(`https://api.github.com/gists/${encodeURIComponent(conf.gistId)}`, {
      method: 'PATCH', headers: headers(conf),
      body: JSON.stringify({ description: DESC, files: { [FILE]: { content } } })
    });
    if (r.status === 401) throw new Error('令牌无效或已过期');
    if (!r.ok) throw new Error('写入 gist 失败（' + r.status + '）');
  }
  // GitHub 的 Gist 列表分页在 Link 头里（rel="next"）。只拉第一页会漏掉
  // 第 100 条以后的旧文件，进而重复新建。只跟随 api.github.com 的下一页。
  function nextLink(link) {
    if (!link) return null;
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(link);
    if (!m) return null;
    try {
      const u = new URL(m[1]);
      return u.origin === 'https://api.github.com' ? u.href : null;
    } catch { return null; }
  }
  async function findGist(conf) {
    let url = 'https://api.github.com/gists?per_page=100';
    for (let page = 0; url && page < 50; page++) {
      const r = await fetch(url, { headers: headers(conf), cache: 'no-store' });
      if (!r.ok) throw new Error('列出 gist 失败（' + r.status + '）');
      const list = await r.json();
      const g = list.find(x => x.files && x.files[FILE]);
      if (g) return { id: g.id, files: Object.keys(g.files) };
      url = nextLink(r.headers?.get?.('Link'));
    }
    return null;
  }
  async function createGist(conf, content) {
    const r = await fetch('https://api.github.com/gists', {
      method: 'POST', headers: headers(conf),
      body: JSON.stringify({ description: DESC, public: false, files: { [FILE]: { content } } })
    });
    if (!r.ok) throw new Error('创建 gist 失败（' + r.status + '）');
    const g = await r.json();
    return g.id;
  }

  async function readDav(conf) {
    const r = await fetch(conf.url, { headers: headers(conf), cache: 'no-store' });
    if (r.status === 404) return { text: null, etag: null };
    if (r.status === 401 || r.status === 403) throw new Error('WebDAV 认证失败');
    if (!r.ok) throw new Error('WebDAV 返回 ' + r.status);
    return { text: await r.text(), etag: r.headers.get('etag') };
  }
  async function writeDav(conf, content, etag) {
    const h = headers(conf, { 'Content-Type': 'application/json' });
    if (etag) h['If-Match'] = etag;
    const r = await fetch(conf.url, { method: 'PUT', headers: h, body: content });
    if (r.status === 412) throw new Error('WebDAV 上有人先写入了，请重试');
    if (!r.ok) throw new Error('WebDAV 写入失败（' + r.status + '）');
  }

  async function pull(conf) {
    if (conf.provider === 'gist') {
      if (!conf.gistId) return null;
      return await readGist(conf);
    }
    return (await readDav(conf)).text;
  }
  async function push(conf, content, etag) {
    if (conf.provider === 'gist') return await writeGist(conf, content);
    return await writeDav(conf, content, etag);
  }
  async function probe(conf) {
    if (conf.provider === 'gist') return await findGist(conf);
    const r = await readDav(conf);
    return { exists: !!r.text, etag: r.etag };
  }
  async function initGist(conf, content) {
    conf.gistId = await createGist(conf, content);
    return conf.gistId;
  }

  // 云端信封里的 salt。多设备场景必须采信它：每台设备开同步都会新生成 salt，
  // 各用各的等于两把不同的密钥，第二台设备永远打不开云端数据。
  function saltOf(text) {
    try {
      const box = JSON.parse(text);
      return typeof box.salt === 'string' && /^[0-9a-f]+$/i.test(box.salt) ? box.salt : null;
    } catch { return null; }
  }

  return { FILE, DESC, ITER, derive, seal, open, saltOf, merge, emptyState, pull, push, probe, initGist, readDav };
});
