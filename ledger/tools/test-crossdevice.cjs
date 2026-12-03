// 跨设备同步：第二台设备开同步时必须采信云端信封里的 salt，否则两把密钥解不开。
// 用假的 GitHub Gist 后端跑两台「设备」，验证 merge / 解密 / 回写都对。
const S = require('../sync.js');

const FILE = S.FILE;
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const randSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const toBytes = h => Uint8Array.from(h.match(/../g), b => parseInt(b, 16));

// ---- 假 Gist ----
const store = new Map();
let seq = 0;
global.fetch = async (url, opt = {}) => {
  const u = new URL(url);
  const m = (opt.method || 'GET').toUpperCase();
  const json = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  if (u.pathname === '/gists' && m === 'GET') {
    return json([...store.entries()].map(([id, g]) => ({ id, files: { [FILE]: { content: g.content } } })));
  }
  if (u.pathname === '/gists' && m === 'POST') {
    const id = 'g' + (++seq);
    const body = JSON.parse(opt.body);
    store.set(id, { content: body.files[FILE].content, isPublic: body.public });
    return json({ id });
  }
  const id = decodeURIComponent(u.pathname.replace('/gists/', ''));
  if (m === 'GET' && store.has(id)) {
    return json({ files: { [FILE]: { content: store.get(id).content } } });
  }
  if (m === 'PATCH' && store.has(id)) {
    store.get(id).content = JSON.parse(opt.body).files[FILE].content;
    return json({ id });
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); }
};

(async () => {
  const PW = 'shared-password-8';
  const token = 'ghp_fake';

  // ---- 设备 A：首次开启，建 gist ----
  const saltA = randSalt();
  const keyA = await S.derive(PW, toBytes(saltA));
  const stateA = { v: 1, identities: [{ id: 'e1', kind: 'email', label: '', value: 'a@x.com', clock: 1 }], accounts: [], deleted: {}, clock: 1 };
  const confA = { provider: 'gist', gistId: null, salt: saltA };
  const probeA = await S.probe({ ...confA, token });
  ok('设备 A 首次探测：没有已有 gist', probeA === null);
  const sealedA = await S.seal(stateA, keyA, saltA);
  confA.gistId = await S.initGist({ ...confA, token }, sealedA);
  ok('设备 A 建出了私密 gist', typeof confA.gistId === 'string' && store.get(confA.gistId).isPublic === false);

  // ---- 设备 B：新 random salt，必须采信云端的 ----
  const saltB = randSalt();
  ok('两台设备的 salt 本来就不同（复现场景成立）', saltA !== saltB);
  const confB = { provider: 'gist', gistId: null, salt: saltB };
  const probeB = await S.probe({ ...confB, token });
  ok('设备 B 探测到已有 gist', probeB && probeB.id === confA.gistId, probeB);
  confB.gistId = probeB.id;
  const remoteText = await S.pull({ ...confB, token });
  const peerSalt = S.saltOf(remoteText);
  ok('从信封里取到了 salt', peerSalt === saltA, { peerSalt, saltA });
  if (peerSalt) confB.salt = peerSalt;

  // 反证：不采信就会失败
  let rejected = false;
  try { await S.open(remoteText, await S.derive(PW, toBytes(saltB))); } catch { rejected = true; }
  ok('不采信云端 salt 时确实解不开（这就是修前的现象）', rejected === true);

  // 采信后正常
  const keyB = await S.derive(PW, toBytes(confB.salt));
  const stateB = { v: 1, identities: [{ id: 'p1', kind: 'phone', label: '', value: '+86 138', clock: 2 }], accounts: [], deleted: {}, clock: 2 };
  const merged = S.merge(stateB, await S.open(remoteText, keyB));
  ok('设备 B 解开并合并出两条身份', merged.identities.length === 2, merged.identities.map(i => i.id));
  await S.push({ ...confB, token }, await S.seal(merged, keyB, confB.salt), probeB.etag);

  // ---- 设备 A 再拉一次：能看到 B 的数据 ----
  const back = await S.pull({ ...confA, token });
  const backState = await S.open(back, keyA);
  ok('设备 A 读到 B 写入后的两条身份', backState.identities.length === 2, backState.identities.map(i => i.id));
  // 只查 '138' 会误报：base64/hex 的密文、salt、at 时间戳里凑出三位数字是常事（实测约 5% 概率）。
  // 用带空格的完整片段，base64 字母表里没有空格，随机不可能出现，真有明文则必然出现。
  ok('云端存的仍是密文（无明文邮箱/手机）', !back.includes('a@x.com') && !back.includes('+86 138'));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
