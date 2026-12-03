// Run: node tools/test-transport.cjs
// Mocks fetch at the network boundary to verify headers, endpoints, error mapping
// and that tokens never appear in URLs. No real credentials required.
const assert = require('assert');
const S = require('../sync.js');

let calls = [];
function mockFetch(handler) {
  global.fetch = async (url, opt) => {
    calls.push({ url: String(url), opt: opt || {} });
    return handler(String(url), opt || {});
  };
}
function res(status, body, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: k => headers[k] || null },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}
function assertNoTokenInUrls(token) {
  for (const c of calls) assert.ok(!c.url.includes(token), 'token leaked into URL: ' + c.url);
}
function assertHeader(name, value) {
  for (const c of calls) assert.strictEqual(c.opt.headers?.[name], value, name + ' missing: ' + c.url);
}

async function main() {
// 1. Gist: create is private, Bearer header used, token never in URL.
{
  calls = [];
  mockFetch((url, opt) => {
    if (url === 'https://api.github.com/gists' && opt.method === 'POST') return res(201, { id: 'g1' });
    if (url === 'https://api.github.com/gists/g1' && opt.method === 'PATCH') return res(200, {});
    if (url === 'https://api.github.com/gists/g1') return res(200, { files: { [S.FILE]: { content: 'cipher' } } });
    if (url.startsWith('https://api.github.com/gists?')) return res(200, [{ id: 'g1', files: { [S.FILE]: {} } }]);
    throw new Error('unexpected request: ' + url);
  });
  const conf = { provider: 'gist', token: 'SECRET_GIST_TOKEN' };
  assert.strictEqual(await S.initGist(conf, 'first'), 'g1');
  assert.strictEqual(JSON.parse(calls[0].opt.body).public, false);
  await S.push(conf, 'second');
  assert.strictEqual(await S.pull(conf), 'cipher');
  assert.deepStrictEqual(await S.probe(conf), { id: 'g1', files: [S.FILE] });
  assertHeader('Authorization', 'Bearer SECRET_GIST_TOKEN');
  assertNoTokenInUrls('SECRET_GIST_TOKEN');
}

// 2. Gist: error mapping and truncated file fallback to raw_url with auth.
{
  calls = [];
  mockFetch((url, opt) => {
    if (url === 'https://api.github.com/gists/bad') return res(401, {});
    if (url === 'https://api.github.com/gists/nope') return res(404, {});
    if (url === 'https://api.github.com/gists/trunc') return res(200, { files: { [S.FILE]: { truncated: true, raw_url: 'https://gist.githubusercontent.com/r/raw' } } });
    if (url === 'https://gist.githubusercontent.com/r/raw') return res(200, 'full-cipher');
    throw new Error('unexpected request: ' + url);
  });
  await assert.rejects(() => S.pull({ provider: 'gist', token: 'T', gistId: 'bad' }), /令牌无效/);
  await assert.rejects(() => S.pull({ provider: 'gist', token: 'T', gistId: 'nope' }), /gist 不存在/);
  assert.strictEqual(await S.pull({ provider: 'gist', token: 'T', gistId: 'trunc' }), 'full-cipher');
  assertNoTokenInUrls('T');
}

// 3. WebDAV: Basic header, ETag conditional write, 412 conflict, no token in URL.
{
  calls = [];
  let stored = 'remote-cipher';
  mockFetch((url, opt) => {
    if (!opt.method || opt.method === 'GET') return res(200, stored, { etag: '"e1"' });
    if (opt.method === 'PUT') {
      if (opt.headers['If-Match'] !== '"e1"') return res(412, {});
      stored = JSON.parse(opt.body).text;
      return res(204, '');
    }
    throw new Error('unexpected method: ' + opt.method);
  });
  const conf = { provider: 'webdav', url: 'https://dav.example.com/ledger.enc.json', user: 'alice', token: 'DAV_PASS' };
  const probe = await S.probe(conf);
  assert.strictEqual(probe.exists, true);
  assert.strictEqual(probe.etag, '"e1"');
  assert.strictEqual(await S.pull(conf), 'remote-cipher');
  await S.push(conf, JSON.stringify({ text: 'local-cipher' }), '"e1"');
  assert.strictEqual(stored, 'local-cipher');
  await assert.rejects(() => S.push(conf, 'x', '"stale"'), /412|先写入/);
  assert.ok(calls.every(c => c.opt.headers.Authorization.startsWith('Basic ')));
  assertNoTokenInUrls('DAV_PASS');
}

// 4. WebDAV: 404 means empty remote, 401/403 maps to auth failure.
{
  calls = [];
  mockFetch((url, opt) => {
    if (url.includes('missing')) return res(404, {});
    if (url.includes('denied')) return res(403, {});
    throw new Error('unexpected request: ' + url);
  });
  assert.strictEqual(await S.pull({ provider: 'webdav', url: 'https://d/missing', token: 'x' }), null);
  await assert.rejects(() => S.pull({ provider: 'webdav', url: 'https://d/denied', token: 'x' }), /认证失败/);
}

// 5. Envelope roundtrip: browser-only WebCrypto path also works in Node.
{
  const salt = S.derive ? require('crypto').randomBytes(16) : null;
  const key = await S.derive('syncpass', new Uint8Array(salt));
  const box = await S.seal({ v: 1, identities: [{ id: 'i1' }], accounts: [], deleted: {}, clock: 1 }, key, Buffer.from(salt).toString('base64'));
  const parsed = JSON.parse(box);
  assert.strictEqual(parsed.salt, Buffer.from(salt).toString('base64'));
  assert.deepStrictEqual((await S.open(box, key)).identities, [{ id: 'i1' }]);
}

// 6. Gist listing follows Link rel="next" until the file is found; foreign links are ignored.
{
  calls = [];
  mockFetch(url => {
    if (url === 'https://api.github.com/gists?per_page=100') {
      return res(200, [{ id: 'other', files: { 'notes.txt': {} } }],
        { Link: '<https://api.github.com/gists?per_page=100&page=2>; rel="next"' });
    }
    if (url === 'https://api.github.com/gists?per_page=100&page=2') {
      return res(200, [{ id: 'found', files: { [S.FILE]: {} } }]);
    }
    throw new Error('unexpected request: ' + url);
  });
  assert.deepStrictEqual(await S.probe({ provider: 'gist', token: 'T' }), { id: 'found', files: [S.FILE] });
  assert.strictEqual(calls.length, 2);
}
{
  calls = [];
  mockFetch(() => res(200, [{ id: 'other', files: {} }],
    { Link: '<https://evil.example/gists?page=2>; rel="next"' }));
  assert.strictEqual(await S.probe({ provider: 'gist', token: 'T' }), null);
  assert.strictEqual(calls.length, 1);
}

// 7. A saved gistId still goes straight to that gist, no listing.
{
  calls = [];
  mockFetch(url => {
    if (url === 'https://api.github.com/gists/saved') return res(200, { files: { [S.FILE]: { content: 'cipher' } } });
    throw new Error('unexpected request: ' + url);
  });
  assert.strictEqual(await S.pull({ provider: 'gist', token: 'T', gistId: 'saved' }), 'cipher');
  assert.strictEqual(calls.length, 1);
}

console.log('transport tests passed: gist auth/private/error/raw/pagination, webdav basic/etag/412/404, envelope roundtrip');
}

main().catch(e => { console.error(e); process.exit(1); });
