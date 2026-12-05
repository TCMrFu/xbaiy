(() => {
  'use strict';

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const now = () => Date.now();

  // ---------- presets ----------
  const KINDS = [
    { id: 'email', name: '邮箱' },
    { id: 'phone', name: '手机号' },
    { id: 'social', name: '社交账号' }
  ];
  const kindName = id => (KINDS.find(k => k.id === id) || KINDS[0]).name;
  // 站点表在 sites.js：492 个主流站点与 AI 服务，纯数据、可单独维护。
  // 它挂在 window.SiteCatalog 上，index.html 要在 app.js 之前引入；缺了整个应用就跑不起来，
  // 所以这里直接抛错，而不是退化成空表让选择器悄悄变空。
  if (!window.SiteCatalog || !Array.isArray(window.SiteCatalog.PRESETS)) throw new Error('sites.js 没加载');
  const PRESETS = window.SiteCatalog.PRESETS;
  const findPreset = name => PRESETS.find(p => p[0] === name);
  // 选择器搜索用：名称、域名、别名都算命中。别名的意义就是「用户嘴上怎么叫」——
  // 找 X 的人会打「推特」，找 YouTube 的人会打「油管」，只搜名称让他以为目录里没有。
  const presetHaystack = p => (p[0] + ' ' + (p[1] || '') + ' ' + (p[4] || '')).toLowerCase();
  const categories = ['全部', ...window.SiteCatalog.CATEGORIES];

  // ---------- state ----------
  const KEY = 'ledger.v1';
  const empty = () => ({ v: 1, identities: [], accounts: [], deleted: {}, clock: 0 });
  const normalize = s => { s.deleted = s.deleted || {}; s.clock = s.clock || 0; return s; };
  const isValidState = s => !!s && Array.isArray(s.identities) && Array.isArray(s.accounts);

  // 有应用锁时，ledger.v1 存 BackupCrypto 信封（PIN 派生密钥），密钥和盐只留在
  // 解锁后的内存里；锁屏 / 切后台时丢掉。没开锁则保持原来的明文行为。
  let storeKey = null;
  let storeSalt = null;
  let storeIter = BackupCrypto.ITER;
  let writeSeq = 0;

  function load() {
    if (AppLock.configured()) return empty(); // 锁着不把任何明文读进内存
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (isValidState(s)) return normalize(s);
    } catch { /* corrupt store starts fresh */ }
    return empty();
  }
  let state = load();

  function newSaltB64() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return BackupCrypto.toB64(b);
  }
  async function deriveStoreKey(pin, saltB64, iter) {
    return BackupCrypto.derive(pin, BackupCrypto.fromB64(saltB64), iter);
  }
  async function persistNow() {
    const seq = ++writeSeq;
    const text = JSON.stringify(state);
    if (!AppLock.configured()) { localStorage.setItem(KEY, text); return; }
    if (!storeKey || !storeSalt) return; // 锁着时绝不写明文
    const key = storeKey, salt = storeSalt, iter = storeIter;
    const env = await BackupCrypto.encryptWithKey(text, key, salt, iter);
    if (seq !== writeSeq) return; // 只落最新一次，避免旧写入覆盖新写入
    localStorage.setItem(KEY, env);
  }
  // 解锁：信封用 PIN 派生密钥解开；旧版明文在解锁成功后立刻加密写回，不丢数据。
  async function unlockStore(pin) {
    let parsed = null;
    try { parsed = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { parsed = null; }
    if (parsed && BackupCrypto.isEnvelope(parsed)) {
      const salt = String(parsed.salt || '');
      const iter = Number.isInteger(parsed.iter) ? parsed.iter : BackupCrypto.ITER;
      const key = await deriveStoreKey(pin, salt, iter);
      const data = JSON.parse(await BackupCrypto.decryptWithKey(parsed, key));
      if (!isValidState(data)) throw new Error('format');
      storeKey = key; storeSalt = salt; storeIter = iter;
      state = normalize(data);
      await loadTrash(); // 回收站用同一把密钥，解锁后才能读
      return;
    }
    state = isValidState(parsed) ? normalize(parsed) : empty();
    storeSalt = newSaltB64();
    storeIter = BackupCrypto.ITER;
    storeKey = await deriveStoreKey(pin, storeSalt, storeIter);
    await persistNow();
    await loadTrash(); // 盘上的旧明文回收站会在这里就地迁移成密文
  }

  // Logical clock: every local mutation gets a monotonic counter. Sync merges by this,
  // never by the device's wall clock (see remediation item P1-4).
  function touch(item) {
    state.clock = (state.clock || 0) + 1;
    if (item) { item.clock = state.clock; item.updatedAt = Date.now(); }
    return state.clock;
  }
  function commit() {
    const p = persistNow();
    p.catch(() => toast('保存失败：浏览器存储不可用'));
    render();
    return p;
  }

  // 关锁专用：直接把明文落盘，不走 persistNow 里「有没有锁」的判断。
  // 存在的意义是让调用方能控制顺序——先把明文写成功，再摘锁。
  function writePlainSync() {
    localStorage.setItem(KEY, JSON.stringify(state));
  }
  // ---------- 回收站 ----------
  // 只存本机，不进同步 state：它是防手滑的安全网，不需要跨设备，也不该把墓碑撑大。
  // 删身份/站点时整条快照进来，30 天或攒够 50 条自动清。
  // 里面是账号值和备注的原样快照，所以它跟主账本一样属于敏感数据：开了应用锁就
  // 用同一把密钥加密，且解锁之前不读进内存（否则锁屏挡不住内存里的明文）。
  const TRASH_KEY = 'ledger.trash';
  let trash = [];
  async function writeTrash(list) {
    const pruned = LedgerQuery.trashPrune(list, Date.now());
    if (!storeKey || !storeSalt) {
      localStorage.setItem(TRASH_KEY, JSON.stringify(pruned));
      return;
    }
    const env = await BackupCrypto.encryptWithKey(JSON.stringify(pruned), storeKey, storeSalt, storeIter);
    localStorage.setItem(TRASH_KEY, env);
  }
  // 调用点大多是同步逻辑（删条目、清空），写入失败不该打断它们
  function saveTrash() {
    writeTrash(trash).catch(() => { /* 满盘或存储不可用就算了 */ });
  }
  // 关锁时用：即使 storeKey 还在，也强制按明文写（摘锁之后就没有密钥了）
  function writeTrashPlain() {
    localStorage.setItem(TRASH_KEY, JSON.stringify(LedgerQuery.trashPrune(trash, Date.now())));
  }
  // 解锁之后才调：锁着的时候即使盘上是明文旧格式也不读。
  async function loadTrash() {
    const raw = localStorage.getItem(TRASH_KEY);
    if (!raw) { trash = []; return; }
    try {
      const parsed = JSON.parse(raw);
      if (BackupCrypto.isEnvelope(parsed)) {
        if (!storeKey) { trash = []; return; }
        const text = await BackupCrypto.decryptWithKey(raw, storeKey);
        trash = LedgerQuery.trashPrune(JSON.parse(text), Date.now());
        return;
      }
      // 老版本留下的明文回收站：读出来按当前状态重写一遍，等于就地迁移
      trash = LedgerQuery.trashPrune(Array.isArray(parsed) ? parsed : [], Date.now());
      if (storeKey) saveTrash();
    } catch { trash = []; }
  }
  function pushTrash(entry) {
    trash = LedgerQuery.trashPush(trash, entry, Date.now());
    saveTrash();
  }
  let masked = localStorage.getItem('ledger.mask') !== '0';
  const ui = {
    tab: 'wallet', kind: 'email', cat: '全部', focus: null, active: 0, revealed: new Set(), closed: new Set(),
    q: '', sort: 'recent', sharedOpen: new Set(),
  };
  const shown = (v, id) => (!masked || ui.revealed.has(id)) ? esc(v) : '<span class="masked">' + '•'.repeat(Math.min(14, Math.max(6, String(v ?? '').length))) + '</span>';

  function toast(text, undo, ms) {
    const el = $('#toast');
    el.innerHTML = esc(text) + (undo ? '<button id="undoBtn">撤销</button>' : '');
    el.hidden = false;
    clearTimeout(el._timer);
    // 出错信息要留久一点，否则用户刚低头找文件，提示已经没了
    el._timer = setTimeout(() => { el.hidden = true; }, ms || (undo ? 6000 : 2400));
    if (undo) $('#undoBtn').onclick = () => { undo(); el.hidden = true; };
  }

  // Clipboard API 在部分 Android WebView 里会拒绝，降级到 execCommand
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (e) { /* 落到下面的兜底 */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy failed');
  }

  // ---------- sheet ----------
  function openSheet(title, body, footer) {
    closeSheet();
    $('#sheetRoot').innerHTML = `<div class="sheet-backdrop"><div class="sheet" role="dialog" aria-modal="true">
      <div class="sheet-bar"><button id="sheetCancel">取消</button><span class="t">${esc(title)}</span>${footer ? '<span id="sheetFooter"></span>' : '<button id="sheetClose">关闭</button>'}</div>
      <div class="sheet-body">${body}</div>
    </div></div>`;
    if (footer) $('#sheetFooter').innerHTML = footer;
    $('.sheet-backdrop').addEventListener('click', e => { if (e.target.classList.contains('sheet-backdrop')) closeSheet(); });
    // 软键盘弹起后 viewport 缩到 468，最后一个字段会压在边界外。WebView 不会自己把
    // 聚焦的元素滚进安全区，这里补一手：等键盘动画走完再滚（立刻滚算的还是旧视口）。
    $('.sheet-body').addEventListener('focusin', e => {
      const el = e.target;
      if (!el.matches('input, textarea, select')) return;
      setTimeout(() => { try { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { el.scrollIntoView(); } }, 280);
    });
    $('#sheetCancel').onclick = closeSheet;
    if ($('#sheetClose')) $('#sheetClose').onclick = closeSheet;
  }
  // 任何关闭（取消、点遮罩、上锁、换弹层）都要结束 askPassword 的 Promise，
  // 否则导入流程会挂着，还可能把文件内容留在闭包里。
  let pendingAsk = null;
  function closeSheet() {
    if (pendingAsk) { const f = pendingAsk; pendingAsk = null; f(null); }
    $('#sheetRoot').innerHTML = '';
  }
  function askPassword(title) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; if (pendingAsk === finish) pendingAsk = null; resolve(v); };
      openSheet(title, '<div class="field"><label>备份密码</label><input id="askP" type="password" autocomplete="current-password"></div>', '<button class="btn" id="askOk">解锁</button>');
      pendingAsk = finish;
      $('#askOk').onclick = () => { const v = $('#askP').value; finish(v); closeSheet(); };
      $('#sheetCancel').onclick = () => { finish(null); closeSheet(); };
      $('#askP').onkeydown = e => { if (e.key === 'Enter') $('#askOk').click(); };
      setTimeout(() => $('#askP')?.focus(), 50);
    });
  }

  // 破坏性操作前的验证：清空回收站、清空全部数据都要过这一关。
  // 开了应用锁就验 PIN——这才是真的「证明是你」；且必须复用 AppLock 的失败计数，
  // 否则从这个入口能无限试 PIN，等于把应用锁的等待期绕开了。
  // 没开锁时没有可验证的秘密，退一步要求手打确认词：挡住连点两下就清库的手滑。
  // 返回 Promise<boolean>，取消或不通过都是 false。
  function verifyDanger(hint, word) {
    return new Promise(resolve => {
      const usePin = AppLock.configured();
      let done = false;
      const finish = v => { if (done) return; done = true; if (pendingAsk === finish) pendingAsk = null; resolve(v === true); };
      const body = usePin
        ? `<p class="hint">${esc(hint)}</p>
           <div class="field"><label>输入应用锁 PIN 确认</label><input id="dgP" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></div>`
        : `<p class="hint">${esc(hint)}</p>
           <div class="field"><label>输入「${esc(word)}」确认</label><input id="dgP" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="${esc(word)}"></div>`;
      openSheet('确认操作', body, `<button class="btn danger" id="dgOk" disabled>${usePin ? '确认' : '确认删除'}</button>`);
      pendingAsk = finish;
      const inp = $('#dgP');
      const ok = $('#dgOk');
      const sync = () => { ok.disabled = usePin ? !inp.value : inp.value.trim() !== word; };
      inp.oninput = sync;
      const submit = async () => {
        if (ok.disabled) return;
        if (!usePin) return finish(true), closeSheet();
        const pin = inp.value;
        if (await AppLock.verify(pin)) return finish(true), closeSheet();
        const left = AppLock.waitLeft();
        inp.value = '';
        toast(left > 0 ? `PIN 错误，请等待 ${Math.ceil(left / 1000)} 秒` : 'PIN 错误');
      };
      ok.onclick = submit;
      inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
      $('#sheetCancel').onclick = () => { finish(false); closeSheet(); };
      setTimeout(() => inp?.focus(), 50);
    });
  }

  // ---------- render ----------
  function render() {
    // 软件名下面不再挂「N 个身份 · N 个网站」的总览：那是每次看都要略过的数字，
    // 而具体数量在分类页签和列表里本来就看得到。留着这块地方给标题本身。
    $('#btnMask').classList.toggle('off', !masked);
    // 菜单里的回收站角标：有东西才显示，数字就是条数
    const badge = $('#trashN');
    if (badge) {
      const n = LedgerQuery.trashPrune(trash, Date.now()).length;
      badge.textContent = n ? String(n) : '';
      badge.hidden = !n;
    }
    renderKinds();
    renderWallet();
    renderSites();
    renderGroups();
    renderMap();
  }
  function renderKinds() {
    $('#kindSeg').innerHTML = KINDS.map(k => `<button data-kind="${k.id}" class="${ui.kind === k.id ? 'on' : ''}">${k.name} ${state.identities.filter(i => i.type === k.id).length}</button>`).join('');
  }
  function accountsOf(id) { return state.accounts.filter(a => (a.identityIds || []).includes(id)); }
  function renderWallet() {
    const list = state.identities.filter(i => i.type === ui.kind).sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
    $('#wallet').innerHTML = list.length ? list.map(i => `
      <div class="wcard ${esc(i.type)}${i.value.length > 20 ? ' dense' : ''}" data-id="${i.id}">
        ${i.type === 'phone' ? '<div class="sim-chip" aria-hidden="true"></div>' : ''}
        <div class="card-top"><span>${kindName(i.type)}</span><span class="card-kind">${esc(i.label || '未命名')}</span></div>
        <div><div class="card-value">${shown(i.value, i.id)}</div><div class="card-label">${esc(i.notes || '')}</div></div>
        <div class="card-foot">
          <div><div class="card-count">${accountsOf(i.id).length}</div><span>个网站与 App</span></div>
          <div class="card-actions">
            <button data-eye="${i.id}" title="临时显示"><svg viewBox="0 0 24 24"><path d="M2.5 12s3.6-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.6 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.6"/></svg></button>
            <button data-copy="${i.id}" title="复制"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button>
            <button data-edit-id="${i.id}" title="编辑"><svg viewBox="0 0 24 24"><path d="m14 5 5 5M4 20l4.5-1 11-11a2 2 0 0 0-3-3l-11 11L4 20Z"/></svg></button>
          </div>
        </div>
      </div>`).join('') : '<div class="empty">这个分类还没有身份卡。点下面的按钮添加。</div>';
    $('#dots').innerHTML = list.map((_, k) => `<i class="${k === ui.active ? 'on' : ''}"></i>`).join('');
    $('#wallet').onscroll = () => {
      const w = $('#wallet');
      const idx = Math.round(w.scrollLeft / (w.firstElementChild?.getBoundingClientRect().width + 16 || 1));
      if (idx !== ui.active) { ui.active = Math.max(0, Math.min(list.length - 1, idx)); $$('#dots i').forEach((d, k) => d.classList.toggle('on', k === ui.active)); }
    };
  }
  // 搜索在站点页顶部。分词 AND、命中高亮、跨身份（搜邮箱能带出它注册过的站）。
  // 分类筛选与搜索是叠加关系：先按分类筛，再在结果里搜。
  const SORT_LABEL = { recent: '最近更新', name: '名称', category: '分类', manual: '自定义' };
  // 排序是显示偏好，不是数据：单独存一个小键，免得用户排好序换个页签回来就变回去了
  const SORT_KEY = 'ledger.sort';
  ui.sort = (() => {
    try { const v = localStorage.getItem(SORT_KEY); return v && SORT_LABEL[v] ? v : 'recent'; } catch { return 'recent'; }
  })();

  // 分类栏只露几个常用的，其余收进「更多」。15 个分类一字排开，常用的反而要横向滚去找。
  // 「全部」固定占第一格、不参与钉选，所以默认露出的 4 个是：全部 + 下面这三个。
  const ALL_CATS = categories.slice(1);
  const PINS_KEY = 'ledger.catPins';
  const DEFAULT_PINS = ['社交', 'AI', '购物'];
  const readPins = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(PINS_KEY) || 'null');
      // 目录改了分类名之后，存下来的旧值要能自愈，否则会钉出一个不存在的分类
      const valid = Array.isArray(raw) ? raw.filter(c => ALL_CATS.includes(c)) : [];
      if (valid.length) return valid;
    } catch { /* 存坏了就当没设过 */ }
    return DEFAULT_PINS.slice();
  };
  let catPins = readPins();
  let catMoreOpen = false;   // 「更多」是否展开，纯界面状态，不持久化

  // 分类栏分两段：固定露出的 + 折叠的。
  // 当前选中的分类若被折叠了，也得留在可见处，否则用户看不出自己在哪一格。
  function splitCats(active) {
    const shown = ['全部', ...catPins.filter(c => c !== '全部')];
    if (active !== TIDY && ALL_CATS.includes(active) && !shown.includes(active)) shown.push(active);
    return { shown, folded: ALL_CATS.filter(c => !shown.includes(c)) };
  }

  function siteRows(list, terms) {
    if (!list.length) return '';
    return list.map(a => {
      const p = findPreset(a.name);
      const color = a.color || p?.[3] || 'var(--site-fallback)';
      const linked = (a.identityIds || []).map(id => state.identities.find(i => i.id === id)).filter(Boolean);
      // 搜索时：命中身份的那几个直接高亮原文（是用户自己敲的词，不算泄露），
      // 其余保持打码。否则搜邮箱会得到一行没有任何高亮的「疑似误命中」。
      const links = linked.length
        ? linked.map(i => {
          // 多词查询是跨字段 AND：这一行只涵盖其中一部分词，所以只要沾上任意一个词就该点亮
          const hay = LedgerQuery.identityHaystack(i);
          const hit = terms.some(t => LedgerQuery.matches(hay, [t]));
          return hit ? `<span class="site-hit">${LedgerQuery.highlight(i.value, terms)}</span>` : shown(i.value, a.id);
        }).join(' · ')
        : '<span class="warn">未关联身份</span>';
      // 搜索时把名称、账号、域名都过一遍高亮，用户一眼能看到为什么命中
      const name = terms.length ? LedgerQuery.highlight(a.name, terms) : esc(a.name);
      const handle = a.handle ? (terms.length ? LedgerQuery.highlight(a.handle, terms) : shown(a.handle, a.id)) : '';
          const domain = a.domain
            ? (terms.length
              ? `<button class="site-domain" data-open="${esc(a.domain)}" title="打开 ${esc(a.domain)}">${LedgerQuery.highlight(a.domain, terms)}</button>`
              : `<button class="site-domain" data-open="${esc(a.domain)}" title="打开 ${esc(a.domain)}">${esc(a.domain)}</button>`)
            : '';
      return `<div class="site-row${a.fav ? ' fav' : ''}" data-id="${a.id}">
        <div class="site-icon" style="background:${esc(color)}">${esc(a.name.slice(0, 1).toUpperCase())}</div>
        <div class="site-meta">
          <div class="site-name">${name}${a.category ? `<span class="tag">${esc(a.category)}</span>` : ''}</div>
          ${handle ? `<div class="site-handle">账号：${handle}</div>` : ''}
          <div class="site-links">${domain}${links}</div>
        </div>
        <div class="site-actions">
          <button data-fav="${a.id}" class="fav-btn${a.fav ? ' on' : ''}" title="${a.fav ? '取消收藏' : '收藏并置顶'}" aria-pressed="${a.fav ? 'true' : 'false'}">
            <svg viewBox="0 0 24 24"><path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.8l5.9-.9Z"/></svg>
          </button>
          <button data-eye="${a.id}" title="临时显示"><svg viewBox="0 0 24 24"><path d="M2.5 12s3.6-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.6 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.6"/></svg></button>
          <button data-edit-acc="${a.id}" title="编辑"><svg viewBox="0 0 24 24"><path d="m14 5 5 5M4 20l4.5-1 11-11a2 2 0 0 0-3-3l-11 11L4 20Z"/></svg></button>
        </div>
      </div>`;
    }).join('');
  }

  // 「待整理」不是真分类，是个筛选开关：找出没挂身份的站点，或是空壳身份。
  const TIDY = '__tidy';
  function renderSites() {
    const terms = LedgerQuery.parseQuery(ui.q);
    const unlinked = state.accounts.filter(a => !(a.identityIds || []).length);
    const inCat = ui.cat === TIDY
      ? unlinked
      : state.accounts.filter(a => ui.cat === '全部' || a.category === ui.cat);
    const filtered = terms.length ? inCat.filter(a => LedgerQuery.matches(LedgerQuery.haystackOf(a, state.identities), terms)) : inCat;
    const list = LedgerQuery.sortAccounts(filtered, ui.sort);

    // 页签带计数：分类多的时候，先知道哪一格有东西再点，少点几次空页
    const tally = {};
    for (const a of state.accounts) tally[a.category] = (tally[a.category] || 0) + 1;
    const nOf = c => (c === '全部' ? state.accounts.length : (tally[c] || 0));
    const chip = (c, cls = '') => `<button data-cat="${esc(c)}" class="${ui.cat === c ? 'on' : ''}${cls}">${esc(c)}<span class="chip-n">${nOf(c)}</span></button>`;

    const { shown, folded } = splitCats(ui.cat);
    const chips = shown.map(c => chip(c));
    if (folded.length) {
      chips.push(`<button data-more="1" class="more-chip ${catMoreOpen ? 'on' : ''}">${catMoreOpen ? '收起' : '更多'}<span class="chip-n">${folded.length}</span></button>`);
      if (catMoreOpen) chips.push(...folded.map(c => chip(c, ' is-folded')));
    }
    // 待整理只在真有东西挂着时出现，否则这个页签永远是 0，白占地方
    if (unlinked.length) chips.push(`<button data-cat="${TIDY}" class="tidy-chip ${ui.cat === TIDY ? 'on' : ''}">待整理<span class="chip-n">${unlinked.length}</span></button>`);
    if (catMoreOpen) chips.push('<button data-pin-edit="1" class="pin-edit">改常用</button>');
    $('#siteFilters').innerHTML = chips.join('');
    // 展开时换行，把 15 个分类一次摆出来；收起时仍是一行
    $('#siteFilters').classList.toggle('expanded', catMoreOpen);

    $('#siteSort').innerHTML = Object.entries(SORT_LABEL).map(([k, label]) =>
      `<button data-sort="${k}" class="${ui.sort === k ? 'on' : ''}">${label}</button>`).join('');

    if (!list.length) {
      $('#siteList').innerHTML = terms.length
        ? `<div class="empty">没找到「${esc(ui.q.trim())}」<br><span class="hint">换个词试试，或者清空搜索看全部。</span></div>`
        : ui.cat === TIDY
          ? '<div class="empty">没有待整理的站点。<br><span class="hint">每个网站都挂到身份上了。</span></div>'
          : '<div class="empty">这个分类还没有网站。点右下角的加号添加。</div>';
      return;
    }
    const hint = ui.cat === TIDY
      ? '<p class="map-hint">这些站点还没关联身份，点右边的编辑补上。</p>'
      : ui.sort === 'manual' ? '<p class="map-hint">按住行拖到想要的位置，松手即保存。收藏置顶只在其它排序里生效。</p>' : '';
    $('#siteList').innerHTML = hint + siteRows(list, terms);
  }

  // 按身份分组：一个问题一条答案——这个邮箱/手机号到底注册过哪些站。
  // 组按站点数从多到少排，空组也留着（说明这个身份还没录任何站点），
  // 没挂身份的记录单独一桶，方便回头补关联。
  function renderGroups() {
    const wrap = $('#groupList');
    if (!wrap) return;
    if (!state.identities.length) {
      wrap.innerHTML = '<div class="empty">还没有身份。先在卡包页添加一个邮箱或手机号，站点才会归到它名下。</div>';
      return;
    }
    const groups = state.identities
      .map(i => ({ id: i, sites: accountsOf(i.id) }))
      .sort((a, b) => b.sites.length - a.sites.length || (a.id.order ?? 1e9) - (b.id.order ?? 1e9));
    const unlinked = state.accounts.filter(a => !(a.identityIds || []).length);

    // 一个站点可能被两个身份共用（两个邮箱都注册过 GitHub）。若在每张卡里都铺一遍，
    // 同一行会重复出现好几次，看着像数据重复。这里按卡片顺序（站点多的在前）第一次
    // 完整显示，后续卡片把共用的收成一行可展开的引用——数字仍然对得上，信息也不丢。
    const seen = new Set();
    const laid = groups.map(g => {
      const own = [], shared = [];
      for (const a of g.sites) (seen.has(a.id) ? shared : own).push(a);
      own.forEach(a => seen.add(a.id));
      return { ...g, own, shared };
    });

    const siteRow = a => {
      const p = findPreset(a.name);
      const color = a.color || p?.[3] || 'var(--site-fallback)';
      return `<div class="site-row" data-id="${a.id}">
        <div class="site-icon" style="background:${esc(color)}">${esc(a.name.slice(0, 1).toUpperCase())}</div>
        <div class="site-meta">
          <div class="site-name">${esc(a.name)}${a.category ? `<span class="tag">${esc(a.category)}</span>` : ''}</div>
          ${a.handle ? `<div class="site-handle">账号：${shown(a.handle, a.id)}</div>` : ''}
        </div>
        <div class="site-actions">
          <button data-edit-acc="${a.id}" title="编辑"><svg viewBox="0 0 24 24"><path d="m14 5 5 5M4 20l4.5-1 11-11a2 2 0 0 0-3-3l-11 11L4 20Z"/></svg></button>
        </div>
      </div>`;
    };

    const sharedBlock = (key, shared) => {
      const open = ui.sharedOpen.has(key);
      const names = shared.slice(0, 3).map(a => esc(a.name)).join('、') + (shared.length > 3 ? ' 等' : '');
      return `<div class="group-shared${open ? ' open' : ''}">
        <button class="shared-toggle" data-shared-toggle="${key}" aria-expanded="${open ? 'true' : 'false'}">
          <span>另有 ${shared.length} 个与上方共用 · ${names}</span>
          <svg class="group-caret" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        ${open ? `<div class="shared-body">${shared.map(siteRow).join('')}</div>` : ''}
      </div>`;
    };

    const card = (key, dot, name, own, shared, total, collapsed) => `
      <section class="group-card${collapsed ? ' closed' : ''}">
        <button class="group-head" data-group="${key}" aria-expanded="${collapsed ? 'false' : 'true'}">
          <span class="group-dot" style="background:${dot}"></span>
          <span class="group-name">${name}</span>
          <span class="group-count">${total}</span>
          <svg class="group-caret" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <div class="group-body">
          ${own.length ? own.map(siteRow).join('') : (shared.length ? '' : '<div class="group-empty">这个身份还没有记录任何网站</div>')}
          ${shared.length ? sharedBlock(key, shared) : ''}
        </div>
      </section>`;

    const nameOf = mapNames();
    const emptyIds = groups.filter(g => !g.sites.length);
    // 顶部一条「待整理」提示：把两类欠收拾的东西报个数，点一下就跳到对应的站点筛选
    const tidy = (unlinked.length || emptyIds.length)
      ? `<div class="tidy-bar">
          <span class="tidy-text">${unlinked.length ? `<b>${unlinked.length}</b> 个站点没关联身份` : ''}${unlinked.length && emptyIds.length ? ' · ' : ''}${emptyIds.length ? `<b>${emptyIds.length}</b> 个身份还没站点` : ''}</span>
          ${unlinked.length ? '<button class="tidy-go" data-tidy-go>去整理</button>' : ''}
        </div>`
      : '';
    wrap.innerHTML = tidy + laid.map(g => {
      // 打码时所有邮箱都是等长圆点，光靠颜色分不清，借 mapNames 的「类型 + 序号」或标签
      const nm = masked
        ? nameOf(g.id)
        : `<span class="group-kind">${kindName(g.id.type)}</span>${nameOf(g.id)}`;
      return card('i:' + g.id.id, colorOf(g.id.id), nm, g.own, g.shared, g.sites.length, ui.closed.has('i:' + g.id.id));
    }).join('') + (unlinked.length
      ? card('unlinked', 'var(--sub)', '未关联身份', unlinked, [], unlinked.length, ui.closed.has('unlinked'))
      : '');
  }

  // 打码后所有身份都是等长圆点，关系图里必须另有办法区分：颜色跟身份走，文字优先用标签。
  // 位置取模保证相邻身份一定不同色；label 为空时退到「类型 + 序号」，序号按同类型内的真实次序算。
  const colorOf = id => 'var(--id-' + (state.identities.findIndex(x => x.id === id) % 8 + 1) + ')';
  function mapNames() {
    const seq = {};
    return i => {
      seq[i.type] = (seq[i.type] || 0) + 1;
      if (!masked) return esc(i.value);
      return i.label ? esc(i.label) : esc(kindName(i.type) + ' ' + seq[i.type]);
    };
  }
  function renderMap() {
    const left = state.identities;
    const right = state.accounts;
    if (!left.length || !right.length) { $('#map').innerHTML = '<div class="empty">至少添加一个身份和一个网站，关系图才会出现。</div>'; return; }
    const related = id => {
      if (!ui.focus) return true;
      if (ui.focus.startsWith('i:')) { const fid = ui.focus.slice(2); return id === fid || (state.accounts.find(a => a.id === id)?.identityIds || []).includes(fid); }
      const acc = state.accounts.find(a => a.id === ui.focus.slice(2));
      return id === ui.focus.slice(2) || (acc?.identityIds || []).includes(id);
    };
    const nameOf = mapNames();
    $('#map').innerHTML = `
      <svg id="mapLines" aria-hidden="true"></svg>
      <div class="map-col"><h3>身份</h3>${left.map(i => `<button class="map-node ${ui.focus === 'i:' + i.id ? 'focus' : ''} ${related(i.id) ? '' : 'dim'}" data-focus="i:${i.id}" data-id="${i.id}"><span class="node-dot" style="background:${colorOf(i.id)}"></span><span class="node-text">${nameOf(i)}</span></button>`).join('')}</div>
      <div class="map-col"><h3>网站与 App</h3>${right.map(a => `<button class="map-node ${ui.focus === 'a:' + a.id ? 'focus' : ''} ${related(a.id) ? '' : 'dim'}" data-focus="a:${a.id}" data-id="${a.id}"><span class="node-dot" style="background:${findPreset(a.name)?.[3] || 'var(--site-fallback)'}"></span><span class="node-text">${esc(a.name)}</span></button>`).join('')}</div>`;
    requestAnimationFrame(drawLines);
  }
  function drawLines() {
    const wrap = $('#map');
    const svg = $('#mapLines');
    if (!wrap || !svg) return;
    const box = wrap.getBoundingClientRect();
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    let out = '';
    state.accounts.forEach(a => (a.identityIds || []).forEach(id => {
      const l = $(`[data-focus="i:${id}"]`, wrap);
      const r = $(`[data-focus="a:${a.id}"]`, wrap);
      if (!l || !r) return;
      const lb = l.getBoundingClientRect(), rb = r.getBoundingClientRect();
      const x1 = lb.right - box.left, y1 = lb.top + lb.height / 2 - box.top;
      const x2 = rb.left - box.left, y2 = rb.top + rb.height / 2 - box.top;
      const mx = (x1 + x2) / 2;
      const active = ui.focus === 'i:' + id || ui.focus === 'a:' + a.id;
      const dim = ui.focus && !active;
      out += `<path d="M${x1} ${y1} C${mx} ${y1},${mx} ${y2},${x2} ${y2}" fill="none" stroke="${colorOf(id)}" stroke-opacity="${dim ? .06 : active ? .9 : .55}" stroke-width="${dim ? 1 : active ? 2.6 : 2}"/>`;
    }));
    svg.innerHTML = out;
  }

  // ---------- forms ----------
  // 标签是给人扫的短标记，用来在同类型身份里一眼分开（主力 / 小号 / 工作…）。
  // 做成可选项而不是自由输入：同一个意思被写成「主力」「主号」「常用」，
  // 这个字段就失去分辨作用了。
  const LABELS = ['主力', '小号', '工作', '生活', '家人', '学校', '游戏', '海淘'];

  function identityForm(id) {
    const item = id ? state.identities.find(x => x.id === id) : null;
    const type = item?.type || ui.kind;
    const labelOf = item?.label || '';
    // 老数据里可能有自己写的标签，留成一个额外选项，编辑时别把它静默抹掉
    const labelOpts = LABELS.includes(labelOf) || !labelOf ? LABELS : [labelOf, ...LABELS];
    let pickedLabel = labelOf;
    openSheet(item ? '编辑身份' : '添加身份', `
      <div class="field"><label>类型</label><select id="fType">${KINDS.map(k => `<option value="${k.id}" ${type === k.id ? 'selected' : ''}>${k.name}</option>`).join('')}</select></div>
      <div class="field"><label>${type === 'phone' ? '手机号' : type === 'email' ? '邮箱地址' : '账号名'}</label><input id="fValue" value="${esc(item?.value || '')}" autocapitalize="off" spellcheck="false"></div>
      <div class="field"><label>标签</label>
        <div class="segmented label-picks" id="fLabelSeg">
          <button data-label="" class="${pickedLabel ? '' : 'on'}">不设</button>
          ${labelOpts.map(l => `<button data-label="${esc(l)}" class="${l === pickedLabel ? 'on' : ''}">${esc(l)}</button>`).join('')}
        </div>
      </div>
      <div class="field"><label>备注</label><textarea id="fNotes" placeholder="运营商、是否实名、找回方式">${esc(item?.notes || '')}</textarea></div>
      ${item ? '<button class="btn danger" id="fDelete">删除这个身份</button>' : ''}
    `, `<button class="btn" id="fSave">保存</button>`);
    $('#fLabelSeg').onclick = e => {
      const b = e.target.closest('[data-label]');
      if (!b) return;
      pickedLabel = b.dataset.label;
      $$('#fLabelSeg button').forEach(x => x.classList.toggle('on', x === b));
    };
    $('#fSave').onclick = () => {
      const value = $('#fValue').value.trim();
      if (!value) return toast('请填写账号');
      const data = { type: $('#fType').value, value, label: pickedLabel, notes: $('#fNotes').value.trim() };
      if (item) { Object.assign(item, data); touch(item); }
      else state.identities.push({ id: uid(), order: state.identities.length, ...data, clock: touch() });
      ui.kind = data.type;
      closeSheet();
      commit();
    };
    if (item) $('#fDelete').onclick = () => {
      const idx = state.identities.indexOf(item);
      const links = state.accounts.map(a => ({ acc: a, ids: [...(a.identityIds || [])] }));
      const t = touch();
      state.deleted[id] = t;
      state.identities.splice(idx, 1);
      state.accounts.forEach(a => { a.identityIds = (a.identityIds || []).filter(x => x !== id); });
      // 快照连同「它连过哪些站」一起存，恢复时能原样接回去
      pushTrash({ kind: 'identity', id, item, links: links.map(x => ({ id: x.acc.id, ids: x.ids })) });
      closeSheet(); commit();
      toast('已删除身份', () => {
        state.identities.splice(idx, 0, item);
        links.forEach(x => { x.acc.identityIds = x.ids; });
        delete state.deleted[id];
        touch(item);
        trash = trash.filter(x => !(x.kind === 'identity' && x.id === id));
        saveTrash();
        commit();
      });
    };
  }

  function accountPicker() {
    let picked = new Set();
    let query = '';
    let cat = '全部';
    openSheet('选择网站或 App', `
      <div class="field"><input id="pkQ" placeholder="搜索名称或域名" autocomplete="off"></div>
      <div class="filters" id="pkCats"></div>
      <div class="picks" id="pkGrid"></div>
    `, '<button class="btn" id="pkNext" disabled>下一步</button>');
    let pkMore = false;
    function draw() {
      // 跟站点页同一套：常用几个 + 更多。分类栏在弹层里，展开也不占额外地方。
      const { shown, folded } = splitCats(cat);
      const cats = shown.map(c => `<button data-cat="${esc(c)}" class="${cat === c ? 'on' : ''}">${esc(c)}</button>`);
      if (folded.length) {
        cats.push(`<button data-pkmore="1" class="more-chip ${pkMore ? 'on' : ''}">${pkMore ? '收起' : '更多'}</button>`);
        if (pkMore) cats.push(...folded.map(c => `<button data-cat="${esc(c)}" class="is-folded ${cat === c ? 'on' : ''}">${esc(c)}</button>`));
      }
      $('#pkCats').innerHTML = cats.join('');
      // 展开时换行，跟站点页的分类栏保持一致
      $('#pkCats').classList.toggle('expanded', pkMore);
      const q = query.toLowerCase();
      const list = PRESETS.filter(p => (cat === '全部' || p[2] === cat) && (!q || presetHaystack(p).includes(q)));
      // 只靠别名命中时，在名字底下标出命中的那个别名：搜「推特」出来 X，得让人知道为什么。
      const aliasHit = p => {
        if (!q || p[0].toLowerCase().includes(q) || (p[1] || '').toLowerCase().includes(q)) return '';
        return String(p[4] || '').split(',').map(s => s.trim())
          .find(a => a && a.toLowerCase().includes(q)) || '';
      };
      $('#pkGrid').innerHTML = list.length ? list.map(p => {
        const ah = aliasHit(p);
        return `<button class="pick ${picked.has(p[0]) ? 'on' : ''}" data-pick="${esc(p[0])}"><span class="pdot" style="background:${p[3]}">${esc(p[0].slice(0, 1))}</span><span>${esc(p[0])}${ah ? `<em class="pick-alias">${esc(ah)}</em>` : ''}</span></button>`;
      }).join('') : '<div class="empty">没有匹配的网站</div>';
      $('#pkNext').disabled = !picked.size;
      $('#pkNext').textContent = picked.size ? `下一步（${picked.size}）` : '下一步';
    }
    $('#pkQ').oninput = e => { query = e.target.value.trim(); draw(); };
    $('#pkCats').onclick = e => {
      if (e.target.closest('[data-pkmore]')) { pkMore = !pkMore; draw(); return; }
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      cat = b.dataset.cat;
      if (b.classList.contains('is-folded')) pkMore = false;
      draw();
    };
    $('#pkGrid').onclick = e => {
      const b = e.target.closest('[data-pick]');
      if (!b) return;
      const name = b.dataset.pick;
      picked.has(name) ? picked.delete(name) : picked.add(name);
      draw();
    };
    $('#pkNext').onclick = () => accountDetails([...picked]);
    draw();
  }

  function identityPicksHtml(selected) {
    if (!state.identities.length) return '<p class="hint">还没有身份，先添加一个邮箱或手机号。</p>';
    return '<div class="reveal-list">' + state.identities.map(i => `<button class="identity-row ${selected.has(i.id) ? 'on' : ''}" data-idp="${i.id}"><span class="node-dot" style="background:var(--kind-${i.type}, var(--kind-social))"></span><span class="node-text">${shown(i.value, i.id)}</span></button>`).join('') + '</div>';
  }

  function accountDetails(names, existing) {
    const selected = new Set(existing?.identityIds || []);
    const handles = {};
    names.forEach(n => { handles[n] = existing?.name === n ? (existing.handle || '') : ''; });
    const cat = existing?.category || findPreset(names[0])?.[2] || '其他';
    const notes = existing?.notes || '';
    openSheet(existing ? '编辑网站账号' : '确认添加', `
      <div class="section-title">用哪个身份注册 / 登录（可多选）</div>
      <div id="idPicks">${identityPicksHtml(selected)}</div>
      <div class="section-title">账号名（选填，用来区分同一网站的多个账号）</div>
      ${names.map(n => `<div class="field">${names.length > 1 ? `<label>${esc(n)}</label>` : ''}<input data-handle="${esc(n)}" value="${esc(handles[n])}" spellcheck="false" placeholder="这个站上你用的用户名，可留空"></div>`).join('')}
      <div class="field"><label>分类</label><select id="aCat">${categories.slice(1).concat('其他').map(c => `<option ${cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="field">
        <label>备注</label>
        <textarea id="aNotes" placeholder="例：密码 Ab…yz（只记前 2 后 2，中间省略）；已开两步验证；会员 2027-01 到期">${esc(notes)}</textarea>
        <p class="hint">不用记完整密码：记前几位和后几位，中间用省略号代替，看到就能想起来。</p>
      </div>
      ${existing ? '<button class="btn danger" id="aDelete">删除这个网站</button>' : ''}
    `, `<button class="btn" id="aSave">保存</button>`);
    $('#idPicks').onclick = e => {
      const b = e.target.closest('[data-idp]');
      if (!b) return;
      const id = b.dataset.idp;
      selected.has(id) ? selected.delete(id) : selected.add(id);
      b.classList.toggle('on', selected.has(id));
    };
    $('#aSave').onclick = () => {
      if (existing) {
        existing.identityIds = [...selected];
        existing.category = $('#aCat').value;
        existing.notes = $('#aNotes').value.trim();
        existing.handle = $$('[data-handle]').find(el => el.dataset.handle === existing.name)?.value.trim() || '';
        touch(existing);
      } else {
        names.forEach(n => {
          const p = findPreset(n);
          state.accounts.push({
            id: uid(), name: n, domain: p?.[1] || '', color: p?.[3] || '',
            handle: $$('[data-handle]').find(el => el.dataset.handle === n)?.value.trim() || '',
            identityIds: [...selected], category: $('#aCat').value, notes: $('#aNotes').value.trim(),
            order: state.accounts.length, clock: touch()
          });
        });
      }
      closeSheet(); commit();
      toast(existing ? '已保存' : `已添加 ${names.length} 个网站`);
    };
    if (existing) $('#aDelete').onclick = () => {
      const idx = state.accounts.indexOf(existing);
      const t = touch();
      state.deleted[existing.id] = t;
      state.accounts.splice(idx, 1);
      pushTrash({ kind: 'account', id: existing.id, item: existing });
      closeSheet(); commit();
      toast('已删除网站', () => {
        state.accounts.splice(idx, 0, existing);
        delete state.deleted[existing.id];
        touch(existing);
        trash = trash.filter(x => !(x.kind === 'account' && x.id === existing.id));
        saveTrash();
        commit();
      });
    };
  }

  // ---------- backup ----------
  // 导出落盘。浏览器里用 <a download>，安卓 WebView 里必须走原生通道：
  // WebView 对 blob: URL 的下载请求交给 WebViewClient.onDownloadStart，而 Capacitor
  // 没实现它，没设 DownloadListener 就等于把请求丢掉——界面上还会弹「已下载」，
  // 文件却不存在。原生侧见 MainActivity 里的 LedgerDownload。
  // 返回 { ok, where }：调用方据此给出真实提示，不能再一律说「已下载」。
  function toBase64(text) {
    // btoa 只吃按字节理解的字符串，中文必须先过 TextEncoder，否则抛 InvalidCharacterError
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  async function download(name, text) {
    const native = window.LedgerDownload;
    if (native && typeof native.save === 'function') {
      let where;
      try {
        where = native.save(name, toBase64(text));
      } catch (e) {
        return { ok: false, where: '', reason: e.message || '原生保存调用失败' };
      }
      if (typeof where === 'string' && where.startsWith('ERR:')) {
        return { ok: false, where: '', reason: where.slice(4) };
      }
      return { ok: true, where: where || 'Download' };
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return { ok: true, where: '浏览器下载目录' };
  }
  function exportSheet() {
    openSheet('导出加密备份', `
      <p class="hint">导出文件用密码加密，密钥只在这次操作中派生，不会保存在设备上。密码丢失无法找回。</p>
      <div class="field"><label>备份密码（至少 8 位）</label><input id="expP1" type="password" autocomplete="new-password"></div>
      <div class="field"><label>再输一次</label><input id="expP2" type="password" autocomplete="new-password"></div>
    `, '<button class="btn" id="expGo">生成备份文件</button>');
    $('#expGo').onclick = async () => {
      const p1 = $('#expP1').value;
      if (p1.length < 8) return toast('密码至少 8 位');
      if (p1 !== $('#expP2').value) return toast('两次密码不一致');
      const text = await BackupCrypto.encrypt(JSON.stringify(state), p1);
      const d = new Date().toISOString().slice(0, 10);
      const res = await download(`ledger-backup-${d}.json`, text);
      closeSheet();
      if (res.ok) toast(`备份已保存到 ${res.where}`);
      else toast(`导出失败：${res.reason || '未知原因'}`, undefined, 6000);
    };
  }
  // 导入分两路：.json 当备份还原（加密信封先问密码）；表格 / 记事本文档交给 ImportParse
  // 解析成身份与网站，先出预览，用户确认后才落库，落库后可撤销。
  async function importFile(file) {
    const isJson = /\.json$/i.test(file.name || '') || file.type === 'application/json';
    if (isJson) return importBackup(file);
    return importDocument(file);
  }

  async function importBackup(file) {
    let text = await file.text();
    if (locked) return; // 读文件期间上锁了，别再往下走
    let data;
    try {
      const parsed = JSON.parse(text);
      if (BackupCrypto.isEnvelope(parsed)) {
        const pass = await askPassword('加密备份 · 输入密码');
        if (pass == null) return toast('已取消导入');
        text = await BackupCrypto.decrypt(parsed, pass);
        if (locked) return;
      }
      data = JSON.parse(text);
    } catch (e) {
      toast(e.message === 'password' ? '密码错误' : '不是有效的备份文件');
      return;
    }
    if (locked) return;
    if (!data || !Array.isArray(data.identities) || !Array.isArray(data.accounts)) return toast('备份格式不对');
    state = LedgerSync.merge(state, data);
    commit();
    toast(`已导入：${data.identities.length} 个身份，${data.accounts.length} 个网站`);
  }

  const MAX_IMPORT = 5 * 1024 * 1024;

  // 回收站：删掉的东西在这里躺 30 天（最多 50 条），可单条恢复或清空。
  // 恢复时按快照重建，并跳过已存在的同 id 条目——同步可能已经把同一条从别的设备带回来。
  function trashSheet() {
    const list = LedgerQuery.trashPrune(trash, Date.now());
    trash = list;
    saveTrash();
    const rows = list.length ? list.map(t => {
      const isId = t.kind === 'identity';
      const name = isId ? `${kindName(t.item.type)} ${t.item.value}` : t.item.name;
      const sub = isId
        ? (t.item.label ? esc(t.item.label) : '身份')
        : [t.item.domain, t.item.category].filter(Boolean).map(esc).join(' · ');
      const days = LedgerQuery.remainingDays(t, Date.now());
      return `<div class="trash-row">
        <div class="site-meta">
          <div class="site-name">${esc(name)}<span class="tag">${isId ? '身份' : '网站'}</span></div>
          <div class="site-links">${sub || '—'} · 还有 ${days} 天</div>
        </div>
        <button class="btn small" data-restore="${esc(t.kind)}:${esc(t.id)}">恢复</button>
      </div>`;
    }).join('') : '<div class="empty">回收站是空的。<br><span class="hint">删除的网站和身份会在这里保留 30 天。</span></div>';

    openSheet('回收站', `
      <p class="hint">删除的条目在这里保留 30 天，最多 50 条。恢复会把它和原来的关联一起接回去。</p>
      <div class="trash-list">${rows}</div>
    `, list.length ? '<button class="btn danger" id="trashEmpty">清空回收站</button>' : '');

    $('#sheetRoot').onclick = e => {
      const b = e.target.closest('[data-restore]');
      if (!b) return;
      const [kind, id] = b.dataset.restore.split(':');
      restoreFromTrash(kind, id);
    };
    if (list.length) $('#trashEmpty').onclick = async () => {
      const n = LedgerQuery.trashPrune(trash, Date.now()).length;
      if (!await verifyDanger(`回收站里的 ${n} 条记录会被永久删除，无法从这里撤销。`, '清空')) {
        trashSheet(); // 取消后回到回收站列表，而不是被扔回主页
        return;
      }
      trash = [];
      saveTrash();
      closeSheet();
      render();
      toast('回收站已清空');
    };
  }

  function restoreFromTrash(kind, id) {
    const entry = trash.find(t => t.kind === kind && t.id === id);
    if (!entry) return toast('这条已经不在回收站了');
    const list = kind === 'identity' ? state.identities : state.accounts;
    if (list.some(x => x.id === id)) {
      // 同步或另一台设备已经把它带回来了，直接从回收站移掉即可
      trash = trash.filter(t => !(t.kind === kind && t.id === id));
      saveTrash();
      closeSheet(); commit();
      return toast('这条已经在列表里了');
    }
    // 清掉墓碑，否则下次同步会把它再次判死
    delete state.deleted[id];
    touch(entry.item);
    entry.item.order = list.length;
    list.push(entry.item);
    if (kind === 'identity') {
      for (const link of entry.links || []) {
        const acc = state.accounts.find(a => a.id === link.id);
        if (acc) {
          acc.identityIds = [...new Set([...(acc.identityIds || []), ...link.ids])];
          touch(acc);
        }
      }
    }
    trash = trash.filter(t => !(t.kind === kind && t.id === id));
    saveTrash();
    closeSheet(); commit();
    toast(kind === 'identity' ? '身份已恢复' : '网站已恢复');
  }


  async function importDocument(file) {
    if (file.size > MAX_IMPORT) return toast('文件超过 5MB，先拆小一点再导');
    let text;
    try {
      text = await file.text();
    } catch {
      return toast('这个文件读不出来');
    }
    if (locked) return; // 读文件期间上锁了，别再解析或弹预览
    const parsed = ImportParse.build(text, { filename: file.name || '', presets: PRESETS });
    if (!parsed.stats.accounts) {
      openSheet('没认出内容', `
        <p class="hint">${esc(file.name || '这个文件')} 里没有认出任何网站或身份。</p>
        <p class="hint">表格第一行建议写成表头，比如：<br><code>网站,邮箱,手机,分类</code><br>记事本文档里直接写站点名和邮箱 / 手机号就行，一行一件事更好认。</p>
      `, '<button class="btn" id="impCancel">知道了</button>');
      $('#impCancel').onclick = closeSheet;
      return;
    }
    previewImport(parsed, file.name || '');
  }

  function previewImport(parsed, filename) {
    const byCat = {};
    parsed.accounts.forEach(a => { byCat[a.category] = (byCat[a.category] || 0) + 1; });
    const catLine = Object.entries(byCat).sort((a, b) => b[1] - a[1])
      .map(([c, n]) => `<span class="tag">${esc(c)} ${n}</span>`).join(' ');
    const preview = parsed.accounts.slice(0, 12).map(a => {
      const p = findPreset(a.name);
      const color = p?.[3] || 'var(--site-fallback)';
      const ids = a.refs.length ? a.refs.map(r => shown(r.value, 'preview-' + r.value)).join(' · ') : '未关联身份';
      return `<div class="site-row">
        <div class="site-icon" style="background:${esc(color)}">${esc(a.name.slice(0, 1).toUpperCase())}</div>
        <div class="site-meta">
          <div class="site-name">${esc(a.name)}<span class="tag">${esc(a.category)}</span></div>
          <div class="site-links">${ids}</div>
        </div>
      </div>`;
    }).join('');
    const more = parsed.accounts.length > 12 ? `<p class="hint">还有 ${parsed.accounts.length - 12} 条没展开。</p>` : '';
    const warn = parsed.warnings.length ? `<p class="hint">${parsed.warnings.map(esc).join('<br>')}</p>` : '';

    openSheet('导入预览', `
      <p class="hint">${esc(filename)} · 认出 <b>${parsed.stats.identities}</b> 个身份、<b>${parsed.stats.accounts}</b> 个网站，其中 <b>${parsed.stats.linked}</b> 个能自动关联到身份。</p>
      <div class="section-title">分类分布</div>
      <p>${catLine || '<span class="hint">没有分类</span>'}</p>
      ${warn}
      <div class="section-title">将要写入</div>
      ${preview}
      ${more}
      <p class="hint">已有的身份和网站不会重复创建，同名的会合并并补上关联。导入后可以撤销。</p>
    `, '<button class="btn" id="impGo">导入这些记录</button>');
    $('#impGo').onclick = () => { applyImport(parsed); };
  }

  function accKeyOf(a) {
    return a.domain ? 'd:' + String(a.domain).toLowerCase() : 'n:' + String(a.name).toLowerCase();
  }

  function applyImport(parsed) {
    const snapshot = JSON.parse(JSON.stringify(state));
    const idByKey = new Map(state.identities.map(i => [i.type + ':' + i.value, i]));
    let newIds = 0;
    let newAccs = 0;
    let linked = 0;

    for (const rec of parsed.identities) {
      const key = rec.type + ':' + rec.value;
      if (idByKey.has(key)) continue;
      const item = {
        id: uid(), type: rec.type, value: rec.value, label: rec.label || '', notes: '',
        order: state.identities.length, clock: touch()
      };
      state.identities.push(item);
      idByKey.set(key, item);
      newIds++;
    }

    const accByKey = new Map(state.accounts.map(a => [accKeyOf(a), a]));
    for (const rec of parsed.accounts) {
      // 域名要以「落库后会用的那个」为准：表格里往往只有站名，域名是这里才从站点表补的。
      // 之前直接拿 rec.domain 算 key，空域名就成了 n:github，跟已有记录的 d:github.com 对不上，
      // 于是同一个站被建成两条——站点页和按身份视图里都会看见重复。
      const p = findPreset(rec.name);
      const domain = rec.domain || p?.[1] || '';
      const key = domain ? 'd:' + domain.toLowerCase() : 'n:' + rec.name.toLowerCase();
      const ids = rec.refs.map(r => idByKey.get(r.type + ':' + r.value)?.id).filter(Boolean);
      // 再兜一层按名称匹配：老数据里可能有域名空着的同站记录
      const existing = accByKey.get(key) || accByKey.get('n:' + rec.name.toLowerCase());
      if (existing) {
        const before = (existing.identityIds || []).length;
        const merged = [...new Set([...(existing.identityIds || []), ...ids])];
        let dirty = false;
        if (merged.length !== before) { existing.identityIds = merged; linked += merged.length - before; dirty = true; }
        // 已有的记录域名空着、这次能认出来，就顺手补上，下次导入才能按域名合并
        if (!existing.domain && domain) { existing.domain = domain; accByKey.set(key, existing); dirty = true; }
        if (dirty) touch(existing);
        continue;
      }
      const item = {
        id: uid(), name: rec.name, domain, color: p?.[3] || '',
        handle: rec.handle || '', identityIds: ids, category: rec.category || '其他',
        notes: rec.notes || '', order: state.accounts.length, clock: touch()
      };
      state.accounts.push(item);
      accByKey.set(key, item);
      newAccs++;
      linked += ids.length;
    }

    closeSheet();
    commit();
    toast(`已导入 ${newIds} 个身份、${newAccs} 个网站，建立 ${linked} 条关联`, () => {
      state = snapshot;
      touch();
      ui.focus = null;
      commit();
      toast('已撤销导入');
    });
  }


  // ---------- sync ----------
  // Config holds only non-secret metadata (provider, gist id, WebDAV URL/user, salt).
  // The access token and the derived key live in memory for this session only.
  const SYNC_CONF = 'ledger.sync';
  let syncConf = (() => { try { return JSON.parse(localStorage.getItem(SYNC_CONF)); } catch { return null; } })();
  let syncKey = null;
  let syncToken = null;
  let syncBusy = false;
  const syncStatus = { text: syncConf ? '未解锁' : '未开启', at: 0 };

  function saveSyncConf() {
    if (syncConf) localStorage.setItem(SYNC_CONF, JSON.stringify(syncConf));
    else localStorage.removeItem(SYNC_CONF);
  }
  function syncLine() {
    if (!syncConf) return '未开启';
    if (!syncKey) return '已配置 · 待解锁';
    return syncStatus.text + (syncStatus.at ? ' · ' + new Date(syncStatus.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '');
  }

  async function syncUnlock(pass) {
    if (!syncConf) throw new Error('请先配置同步');
    const salt = Uint8Array.from(syncConf.salt.match(/../g) || [], b => parseInt(b, 16));
    const key = await LedgerSync.derive(pass, salt);
    if (locked) { syncKey = null; throw new Error('已锁定'); }
    syncKey = key;
    return true;
  }
  function syncLock() {
    syncKey = null;
    syncToken = null;
    syncStatus.text = '未解锁';
  }

  async function syncRun() {
    if (!syncConf || !syncKey || !syncToken) throw new Error('请先输入令牌和同步密码');
    if (syncBusy) return;
    syncBusy = true;
    syncStatus.text = '同步中';
    try {
      const conf = { ...syncConf, token: syncToken };
      let remoteText, etag = null;
      if (conf.provider === 'dav') {
        const r = await LedgerSync.readDav(conf);
        remoteText = r.text; etag = r.etag;
      } else {
        remoteText = await LedgerSync.pull(conf);
      }
      if (locked) throw new Error('已锁定'); // 请求期间上锁就别再把明文装回内存
      const remote = remoteText ? await LedgerSync.open(remoteText, syncKey) : LedgerSync.emptyState();
      if (locked) throw new Error('已锁定');
      const merged = LedgerSync.merge(state, remote);
      state = merged;
      await persistNow();
      render();
      if (locked) return;
      const changed = JSON.stringify(merged) !== JSON.stringify(remote);
      if (changed || !remoteText) {
        const content = await LedgerSync.seal(merged, syncKey, syncConf.salt);
        await LedgerSync.push(conf, content, etag);
      }
      syncStatus.text = '已同步';
      syncStatus.at = Date.now();
      toast('同步完成');
    } finally {
      syncBusy = false;
    }
  }

  function syncSheet() {
    if (!syncConf) {
      openSheet('加密同步', `
        <p class="hint">数据用你的同步密码在本地加密后，存进 GitHub 私密 Gist 或你自己的 WebDAV 服务。令牌和密码只在这次会话的内存里，不会写进浏览器存储。WebDAV 需支持 CORS 并暴露 ETag（Access-Control-Expose-Headers: ETag），否则无法防止并发覆盖。</p>
        <div class="field"><label>后端</label><select id="syProvider"><option value="gist">GitHub 私密 Gist</option><option value="dav">WebDAV</option></select></div>
        <div id="syGist">
          <div class="field"><label>GitHub 个人访问令牌（只勾 gist 权限）</label><input id="syToken" type="password" autocomplete="off"></div>
        </div>
        <div id="syDav" hidden>
          <div class="field"><label>WebDAV 地址（文件完整 URL）</label><input id="syUrl" placeholder="https://dav.example.com/ledger.enc.json"></div>
          <div class="field"><label>账号</label><input id="syUser" autocomplete="off"></div>
          <div class="field"><label>应用密码</label><input id="syDavPass" type="password" autocomplete="off"></div>
        </div>
        <div class="field"><label>同步密码（用于加密，丢失无法找回）</label><input id="syPass" type="password" autocomplete="new-password"></div>
      `, '<button class="btn" id="syEnable">开启同步</button>');
      const swap = () => {
        const gist = $('#syProvider').value === 'gist';
        $('#syGist').hidden = !gist;
        $('#syDav').hidden = gist;
      };
      $('#syProvider').onchange = swap;
      $('#syEnable').onclick = async () => {
        const pass = $('#syPass').value;
        if (pass.length < 8) return toast('同步密码至少 8 位');
        const provider = $('#syProvider').value;
        const token = provider === 'gist' ? $('#syToken').value.trim() : $('#syDavPass').value;
        if (!token) return toast('请填写令牌 / 应用密码');
        const conf = { provider };
        if (provider === 'gist') conf.gistId = null;
        else {
          conf.url = $('#syUrl').value.trim();
          conf.user = $('#syUser').value.trim();
          if (!conf.url) return toast('请填写 WebDAV 地址');
          if (!/^https:\/\//i.test(conf.url)) return toast('WebDAV 地址必须是 https://（安卓禁止明文 HTTP）');
        }
        const byteSalt = new Uint8Array(16);
        crypto.getRandomValues(byteSalt);
        conf.salt = [...byteSalt].map(b => b.toString(16).padStart(2, '0')).join('');
        syncConf = conf;
        syncToken = token;
        try {
          // 云端已有数据时先采信信封里的 salt 再派生密钥，否则每台设备各用自己的新 salt，
          // 第二台设备必定解不开（见 README「跨设备」一条）。
          const probe = await LedgerSync.probe({ ...conf, token });
          if (locked) return;
          if (provider === 'gist' && probe && probe.id) conf.gistId = probe.id;
          const remoteText = (provider === 'gist' ? !!conf.gistId : !!(probe && probe.exists))
            ? await LedgerSync.pull({ ...conf, token }) : null;
          if (locked) return;
          const peerSalt = remoteText && LedgerSync.saltOf(remoteText);
          if (peerSalt) conf.salt = peerSalt;
          await syncUnlock(pass);
          const sealed = await LedgerSync.seal(state, syncKey, conf.salt);
          if (locked) return;
          if (remoteText) {
            const remoteState = await LedgerSync.open(remoteText, syncKey);
            if (locked) return;
            state = LedgerSync.merge(state, remoteState);
            const content = await LedgerSync.seal(state, syncKey, conf.salt);
            if (locked) return;
            await LedgerSync.push({ ...conf, token }, content, probe.etag);
          } else if (provider === 'gist') {
            // initGist 内部赋的是它自己那份 conf 的 gistId，必须把返回值接回来，
            // 否则本机没存下 id，下一次同步 pull 直接返回 null、push 打到 /gists/undefined。
            conf.gistId = await LedgerSync.initGist({ ...conf, token }, sealed);
          } else {
            await LedgerSync.push({ ...conf, token }, sealed);
          }
          if (locked) return;
          saveSyncConf();
          await persistNow();
          if (locked) return;
          syncStatus.text = '已同步';
          syncStatus.at = Date.now();
          render();
          closeSheet();
          toast('同步已开启');
        } catch (e) {
          syncConf = null; syncKey = null; syncToken = null;
          saveSyncConf();
          toast(/operation|decrypt|password/i.test(e.message || '') ? '同步密码不对，或云端数据不是本工具加密的' : (e.message || '开启失败'));
        }
      };
      return;
    }

    if (!syncKey) {
      openSheet('解锁同步', `
        <p class="hint">同步密钥不保存在设备上。每次打开页面后重新输入一次同步密码即可继续同步。</p>
        <div class="field"><label>${syncConf.provider === 'gist' ? 'GitHub 令牌' : 'WebDAV 应用密码'}</label><input id="unToken" type="password" autocomplete="off"></div>
        <div class="field"><label>同步密码</label><input id="unPass" type="password" autocomplete="current-password"></div>
      `, '<button class="btn" id="unGo">解锁并同步</button>');
      $('#unGo').onclick = async () => {
        syncToken = $('#unToken').value.trim();
        try {
          await syncUnlock($('#unPass').value);
          closeSheet();
          await syncRun();
        } catch (e) { toast(e.message === 'format' ? '密码错误' : (e.message || '解锁失败')); }
      };
      return;
    }

    openSheet('加密同步', `
      <p class="hint">当前状态：${esc(syncLine())}</p>
      <p class="hint">后端：${syncConf.provider === 'gist' ? 'GitHub 私密 Gist' : 'WebDAV'}。令牌和密钥只在内存里，锁屏或关闭页面即消失。云端只有加密后的文件。</p>
      <div class="group"><button class="btn" id="syNow">立即同步</button></div>
      <div style="height:8px"></div>
      <button class="btn secondary" id="syOff">在这台设备上关闭同步配置</button>
    `);
    $('#syNow').onclick = async () => { closeSheet(); try { await syncRun(); } catch (e) { toast(e.message || '同步失败'); } };
    $('#syOff').onclick = () => {
      syncConf = null; syncLock(); saveSyncConf();
      closeSheet(); render(); toast('已关闭本机同步配置，云端数据保留');
    };
  }

  // ---------- demo ----------
  function loadDemo() {
    const ids = [
      { id: 'demo-e1', type: 'email', value: 'main@example.com', label: '主力邮箱', order: 0, updatedAt: now() },
      { id: 'demo-p1', type: 'phone', value: '13800138000', label: '常用号码', order: 0, updatedAt: now() },
      { id: 'demo-s1', type: 'social', value: '微信主号', label: '微信', order: 0, updatedAt: now() }
    ];
    const accs = [
      ['GitHub', ['demo-e1'], 'octocat'], ['微信', ['demo-p1'], ''], ['支付宝', ['demo-p1'], ''],
      ['淘宝', ['demo-e1', 'demo-p1'], 'taobao_user'], ['Gmail', ['demo-e1'], 'main.example']
    ].map(([name, identityIds, handle], k) => {
      const p = findPreset(name);
      return { id: 'demo-a' + k, name, domain: p?.[1] || '', color: p?.[3] || '', handle, identityIds, category: p?.[2] || '其他', notes: '', order: k, updatedAt: now(), demo: true };
    });
    ids.forEach(i => i.demo = true);
    state.identities = state.identities.filter(i => !i.demo).concat(ids);
    state.accounts = state.accounts.filter(a => !a.demo).concat(accs);
    state.identities.concat(state.accounts).forEach(x => { x.clock = touch(); });
    ui.focus = null;
    commit();
    toast('示例数据已载入，可像普通数据一样删除');
  }

  // ---------- app lock ----------
  let locked = false;
  function showLock() {
    $('#lockRoot').innerHTML = `
      <div class="lock-screen">
        <div class="lock-mark"><svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg></div>
        <h2>账号簿已锁定</h2>
        <p>输入 PIN 解锁</p>
        <input id="pinInput" type="password" inputmode="numeric" maxlength="8" autocomplete="off">
        <div class="lock-error" id="pinErr"></div>
        <button class="btn" id="pinGo">解锁</button>
      </div>`;
    const attempt = async () => {
      const pin = $('#pinInput').value;
      if (await AppLock.verify(pin)) {
        try {
          await unlockStore(pin);
          locked = false;
          $('#lockRoot').innerHTML = '';
          render();
          // 派生密钥期间如果已经切到后台，解锁完也别把明文留在后台。
          if (document.hidden) { lockNow(); return; }
          if (pendingImport) { const f = pendingImport; pendingImport = null; importFile(f); }
        } catch (e) {
          storeKey = null; storeSalt = null;
          $('#pinErr').textContent = 'PIN 正确，但本地数据解不开';
          $('#pinInput').value = '';
          $('#pinInput').focus();
        }
      } else {
        const left = AppLock.waitLeft();
        $('#pinErr').textContent = left > 0 ? `PIN 错误，请等待 ${Math.ceil(left / 1000)} 秒` : 'PIN 错误';
        $('#pinInput').value = '';
        $('#pinInput').focus();
      }
    };
    $('#pinGo').onclick = attempt;
    $('#pinInput').onkeydown = e => { if (e.key === 'Enter') attempt(); };
    setTimeout(() => $('#pinInput')?.focus(), 50);
  }
  // 锁定：立刻丢掉内存里的明文 state、存储密钥和界面上的明文，再盖锁屏。
  function lockNow() {
    if (!AppLock.configured()) return;
    locked = true;
    state = empty();
    trash = []; // 回收站的明文快照同样不能留在内存里
    storeKey = null;
    storeSalt = null;
    ui.revealed.clear();
    ui.focus = null;
    closeSheet();
    $('#menu').hidden = true;
    syncLock();
    render();
    showLock();
  }
  function appLockSheet() {
    const conf = AppLock.getConf();
    if (!conf) {
      openSheet('设置应用锁', `
        <p class="hint">PIN 用 PBKDF2 加盐哈希保存，不存明文。开启后本地账本用这个 PIN 加密存放；切到后台、锁屏或点「立即锁定」时，内存与界面里的明文会清空，回来要重新输入 PIN。</p>
        <div class="field"><label>PIN（6-8 位数字）</label><input id="lockP1" type="password" inputmode="numeric" maxlength="8"></div>
        <div class="field"><label>再输一次</label><input id="lockP2" type="password" inputmode="numeric" maxlength="8"></div>
      `, '<button class="btn" id="lockSet">开启</button>');
      $('#lockSet').onclick = async () => {
        const p1 = $('#lockP1').value;
        if (p1 !== $('#lockP2').value) return toast('两次 PIN 不一致');
        try {
          await AppLock.enable(p1, 0);
          storeSalt = newSaltB64();
          storeIter = BackupCrypto.ITER;
          storeKey = await deriveStoreKey(p1, storeSalt, storeIter);
          await persistNow();
          saveTrash(); // 回收站跟着加密，明文那份不能留在盘上
          closeSheet();
          toast('应用锁已开启，账本已加密存放');
        } catch (e) {
          AppLock.disable();
          storeKey = null; storeSalt = null;
          toast(e.message || '开启失败');
        }
      };
      return;
    }
    openSheet('应用锁', `
      <p class="hint">已开启。切到后台或锁屏会立即锁定，内存与界面里的明文会清空。</p>
      <div class="group"><button class="btn secondary" id="lockNow">立即锁定</button></div>
      <div style="height:8px"></div>
      <button class="btn danger" id="lockOff">关闭应用锁</button>
    `);
    $('#lockNow').onclick = () => { closeSheet(); lockNow(); };
    $('#lockOff').onclick = async () => {
      openSheet('关闭应用锁', '<p class="hint">需要验证当前 PIN。关闭后账本会恢复为明文存放。</p><div class="field"><input id="offPin" type="password" inputmode="numeric"></div>', '<button class="btn danger" id="offGo">关闭</button>');
      $('#offGo').onclick = async () => {
        if (!await AppLock.verify($('#offPin').value)) {
          const left = AppLock.waitLeft();
          return toast(left > 0 ? `PIN 错误，请等待 ${Math.ceil(left / 1000)} 秒` : 'PIN 错误');
        }
        // 顺序必须是「先写明文、成功了再摘锁」。反过来——先 disable 再写——一旦
        // setItem 抛错（配额满、存储被禁用）或进程正好被杀，盘上留下的就是加密信封；
        // 而下次启动时因为已经没有锁标记，会把它当明文解析，必然失败 → 空库。
        // 数据其实还在盘上，但界面上没了，用户再一开锁就用新 salt 覆盖，彻底救不回。
        try {
          writePlainSync();
          // 回收站同理：摘锁之后就没有密钥了，必须先按明文写一遍，
          // 否则它会留在盘上变成一份没有密钥可解的密文。
          writeTrashPlain();
        } catch (e) {
          return toast('关闭失败：存储不可用，应用锁保持开启');
        }
        AppLock.disable();
        storeKey = null; storeSalt = null;
        closeSheet(); toast('应用锁已关闭');
      };
    };
  }

  // ---------- skins ----------
  const SKINS = {
    default: { name: '默认', light: '#f5f5f7', dark: '#111114', theme: 'light', swatch: '#5b5bd6' },
    night:   { name: '夜光', light: '#F4F0FF', dark: '#07060B', theme: 'dark',  swatch: '#FF3D8F' },
    candy:   { name: '软糖', light: '#FFF6F2', dark: '#2A2428', theme: 'light', swatch: '#F25C7A' },
    acid:    { name: '酸柠', light: '#F3F3F0', dark: '#0B0B0B', theme: 'light', swatch: '#C8F000' }
  };
  let skin = localStorage.getItem('ledger.skin');
  if (!SKINS[skin]) skin = 'default';
  let theme = localStorage.getItem('ledger.theme');
  if (theme !== 'light' && theme !== 'dark') theme = SKINS[skin].theme;

  // ---------- events ----------
  function applyTheme(next) {
    theme = next;
    document.documentElement.dataset.theme = next;
    localStorage.setItem('ledger.theme', next);
    const bg = SKINS[skin][next];
    $('meta[name="theme-color"]').content = bg;
    syncStatusBar(bg);
  }
  // 安卓状态栏跟着当前皮肤/主题走。不这么做的话，状态栏会一直是 Capacitor 模板的
  // 靛蓝 #3F51B5，跟这套浅灰界面完全打架；而 Android 15 起系统会把内容画到状态栏
  // 底下，图标颜色不对就更糟——浅底配浅图标等于看不见。
  // 深浅由底色亮度判断，皮肤换了也自动跟上，不用在原生侧维护一张颜色表。
  function syncStatusBar(hex) {
    const ui = window.LedgerUI;
    if (!ui || typeof ui.setStatusBar !== 'function') return;
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return;
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    // 相对亮度（sRGB 近似），0.55 是深浅分界，比单纯看 hex 高低更稳。
    // 传的是「底色是不是浅的」：浅底要深图标，深底要浅图标。
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    try { ui.setStatusBar('#' + m[1], lum >= 0.55); } catch (e) { /* 非安卓平台无所谓 */ }
  }
  function applySkin(next) {
    skin = SKINS[next] ? next : 'default';
    document.documentElement.dataset.skin = skin;
    localStorage.setItem('ledger.skin', skin);
    applyTheme(SKINS[skin].theme);
  }
  function skinSheet() {
    openSheet('选择风格', `
      <p class="hint">选一套配色与卡片样式，立即生效，刷新后保留。右上角的深浅色按钮继续控制当前风格的浅色 / 深色。</p>
      <div class="reveal-list" id="skinList">${Object.entries(SKINS).map(([id, s]) => `<button class="identity-row ${skin === id ? 'on' : ''}" data-skin-pick="${id}"><span class="node-dot" style="background:${s.swatch}"></span><span class="node-text">${s.name}</span></button>`).join('')}</div>
    `);
    $('#skinList').onclick = e => {
      const b = e.target.closest('[data-skin-pick]');
      if (!b) return;
      applySkin(b.dataset.skinPick);
      $$('#skinList .identity-row').forEach(x => x.classList.toggle('on', x.dataset.skinPick === skin));
    };
  }
  $('#btnTheme').onclick = e => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    if (!document.startViewTransition) return applyTheme(next);
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX || r.left + r.width / 2;
    const y = e.clientY || r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const t = document.startViewTransition(() => applyTheme(next));
    t.ready.then(() => document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 420, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }
    )).catch(() => {});
  };
  $('#btnMask').onclick = () => {
    masked = !masked;
    ui.revealed.clear();
    localStorage.setItem('ledger.mask', masked ? '1' : '0');
    render();
  };
  $('#btnMenu').onclick = e => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
  document.addEventListener('click', () => { $('#menu').hidden = true; });
  $('#menu').onclick = e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action;
    if (a === 'sync') syncSheet();
    if (a === 'lock') appLockSheet();
    if (a === 'skin') skinSheet();
    if (a === 'export') exportSheet();
    if (a === 'import') $('#fileInput').click();
    if (a === 'demo') loadDemo();
    if (a === 'trash') trashSheet();
    if (a === 'about') openSheet('关于账号簿', '<p class="hint">本地优先的账号关系管理工具。数据默认只存在这台设备的浏览器里；导出备份时用你的密码加密，密钥不会保存。清空浏览器数据会一并清掉本地记录，请定期导出备份。</p>');
    if (a === 'wipe') {
      openSheet('清空全部数据', '<p class="hint">这会删除这台设备上的所有身份和网站记录，连同回收站、应用锁与同步配置一起清掉，无法撤销。建议先导出备份。</p>', '<button class="btn danger" id="wipeGo">确认清空</button>');
      $('#wipeGo').onclick = async () => {
        const trashN = LedgerQuery.trashPrune(trash, Date.now()).length;
        const what = `会删除 ${state.identities.length} 个身份、${state.accounts.length} 个网站`
          + (trashN ? `、回收站里的 ${trashN} 条记录` : '')
          + '，连同应用锁与同步配置一起清掉，无法撤销。';
        if (!await verifyDanger(what, '删除')) return;
        state = empty();
        // 回收站也得一起清：它是账号值与备注的原样快照，留着等于「清空」了还残留一份旧数据
        trash = [];
        try { localStorage.removeItem(TRASH_KEY); } catch { /* 存储不可用就算了 */ }
        ui.focus = null;
        ui.revealed.clear();
        pendingImport = null;
        AppLock.disable();
        storeKey = null; storeSalt = null;
        syncConf = null;
        syncLock();
        saveSyncConf();
        closeSheet();
        commit();
        toast('已清空');
      };
    }
  };
  function setTab(name) {
    ui.tab = name;
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'map') requestAnimationFrame(drawLines);
  }
  $('.tabs').onclick = e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    setTab(b.dataset.tab);
  };
  $('#kindSeg').onclick = e => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    ui.kind = b.dataset.kind;
    ui.active = 0;
    renderKinds(); renderWallet();
    $('#wallet').scrollLeft = 0;
  };
  // 改常用：选几个钉在分类栏前面。目录里 15 个分类，每个人常用的就那三四个。
  function editPins() {
    const chosen = new Set(catPins);
    openSheet('常用分类', `
      <p class="hint">选几个常用的钉在分类栏前面，其余收进「更多」。「全部」固定在第一格，不占这里的名额。</p>
      <div class="picks" id="pinGrid">
        ${ALL_CATS.map(c => `<button class="pick ${chosen.has(c) ? 'on' : ''}" data-pin="${esc(c)}"><span>${esc(c)}</span></button>`).join('')}
      </div>
    `, '<button class="btn" id="pinGo">保存</button>');
    $('#pinGrid').onclick = e => {
      const b = e.target.closest('[data-pin]');
      if (!b) return;
      const c = b.dataset.pin;
      if (chosen.has(c)) chosen.delete(c); else chosen.add(c);
      b.classList.toggle('on', chosen.has(c));
    };
    $('#pinGo').onclick = () => {
      if (!chosen.size) { toast('至少留一个常用分类'); return; }
      // 按目录次序排，而不是点击次序——否则每次改完位置都在跳
      catPins = ALL_CATS.filter(c => chosen.has(c));
      try { localStorage.setItem(PINS_KEY, JSON.stringify(catPins)); } catch { /* 存不下就只是这次生效 */ }
      catMoreOpen = false;
      closeSheet();
      renderSites();
      toast('常用分类已更新');
    };
  }

  $('#siteFilters').onclick = e => {
    if (e.target.closest('[data-more]')) { catMoreOpen = !catMoreOpen; renderSites(); return; }
    if (e.target.closest('[data-pin-edit]')) { editPins(); return; }
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    ui.cat = b.dataset.cat;
    // 从「更多」里选的，选完就收起来，省得分类栏一直占着两行
    if (b.classList.contains('is-folded')) catMoreOpen = false;
    renderSites();
  };
  $('#siteSort').onclick = e => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    ui.sort = b.dataset.sort;
    try { localStorage.setItem(SORT_KEY, ui.sort); } catch { /* 存不下就只是这次生效 */ }
    renderSites();
  };
  // 搜索即时过滤：本地数据全在内存，几十上百条没有必要防抖，反而会显得迟滞
  const siteQ = $('#siteQ');
  siteQ.oninput = () => {
    ui.q = siteQ.value;
    $('#siteQClear').hidden = !siteQ.value;
    renderSites();
  };
  $('#siteQClear').onclick = () => {
    siteQ.value = '';
    ui.q = '';
    $('#siteQClear').hidden = true;
    renderSites();
    siteQ.focus();
  };
  // 桌面端按 / 直接跳进搜索框，按 Esc 清空——这是列表类应用的通行手感
  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '');
    if (e.key === '/' && !typing && !$('#sheetRoot').firstChild) {
      e.preventDefault();
      setTab('sites');
      siteQ.focus();
      siteQ.select();
      return;
    }
    if (e.key === 'Escape' && e.target === siteQ) {
      siteQ.value = '';
      ui.q = '';
      $('#siteQClear').hidden = true;
      renderSites();
    }
  });
  $('#addIdentity').onclick = () => identityForm();
  $('#fab').onclick = () => ui.tab === 'wallet' ? identityForm() : accountPicker();
  document.addEventListener('click', e => {
    const fav = e.target.closest('[data-fav]');
    if (fav) {
      const a = state.accounts.find(x => x.id === fav.dataset.fav);
      if (a) {
        a.fav = !a.fav;
        touch(a);
        commit();
        toast(a.fav ? '已收藏，会排在列表最前' : '已取消收藏');
      }
      return;
    }
    // 点域名直达：先确认再跳，列表里误触一下就离开页面会很难受
    const open = e.target.closest('[data-open]');
    if (open) {
      const host = open.dataset.open;
      const url = 'https://' + host;
      // 原生壳里不能用 target="_blank"：Capacitor 的 WebView 没有开多窗口支持
      // （setSupportMultipleWindows 默认 false、也没实现 onCreateWindow），点了直接被吞掉、
      // shouldOverrideUrlLoading 都不触发。改成当前文档跳转，由它交给系统浏览器。
      const native = !!window.Capacitor?.isNativePlatform?.();
      openSheet('打开网站',
        `<p class="hint">将在${native ? '系统浏览器' : '新标签页'}打开 <b>${esc(host)}</b>。应用锁不影响外部页面，请自行留意。</p>`,
        `<button class="btn" id="openGo">打开 ${esc(host)}</button>`);
      $('#openGo').onclick = () => {
        closeSheet();
        if (native) location.href = url;
        else window.open(url, '_blank', 'noopener');
      };
      return;
    }
    const eye = e.target.closest('[data-eye]');
    if (eye) {
      const id = eye.dataset.eye;
      ui.revealed.has(id) ? ui.revealed.delete(id) : ui.revealed.add(id);
      render();
      return;
    }
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const i = state.identities.find(x => x.id === copy.dataset.copy);
      if (i) copyText(i.value).then(() => toast('已复制')).catch(() => toast('复制失败'));
      return;
    }
    const editId = e.target.closest('[data-edit-id]');
    if (editId) return identityForm(editId.dataset.editId);
    const editAcc = e.target.closest('[data-edit-acc]');
    if (editAcc) {
      const a = state.accounts.find(x => x.id === editAcc.dataset.editAcc);
      if (a) accountDetails([a.name], a);
      return;
    }
    const focus = e.target.closest('[data-focus]');
    if (focus) {
      ui.focus = ui.focus === focus.dataset.focus ? null : focus.dataset.focus;
      renderMap();
    }
  });
  // 系统文件选择器会把应用切到后台；如果因此上锁，先把挑好的 File 记在内存里，
  // 解锁后接着导入，不丢这次操作。
  let pendingImport = null;
  $('#fileInput').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (locked) { pendingImport = f; return; }
    await importFile(f);
  };

  // 分组页：折叠状态只放内存，不落 localStorage——它不是数据，重启回默认全展开更好找
  $('#groupList').onclick = e => {
    if (e.target.closest('[data-tidy-go]')) {
      ui.cat = TIDY;
      renderSites();
      setTab('sites');
      return;
    }
    // 共用站点那一行是纯展开/收起，不参与卡片折叠
    const tog = e.target.closest('[data-shared-toggle]');
    if (tog) {
      const k = tog.dataset.sharedToggle;
      ui.sharedOpen.has(k) ? ui.sharedOpen.delete(k) : ui.sharedOpen.add(k);
      renderGroups();
      return;
    }
    const head = e.target.closest('[data-group]');
    if (!head) return;
    const key = head.dataset.group;
    ui.closed.has(key) ? ui.closed.delete(key) : ui.closed.add(key);
    const card = head.closest('.group-card');
    const closed = ui.closed.has(key);
    card.classList.toggle('closed', closed);
    head.setAttribute('aria-expanded', closed ? 'false' : 'true');
  };

  // ---------- 拖拽排序 ----------
  // 原来只挂 HTML5 的 dragstart/dragover/drop：触摸屏上 dragstart 根本不触发，
  // 手机里一根手指拖不动（桌面端正常，所以一直没暴露）。现在自己实现一套指针拖拽：
  // 鼠标按下移动 5px 就起拖；触摸要长按 350ms——立刻起拖会和列表滚动抢手势。
  const ROW = '.wcard[data-id], .site-row[data-id]';
  const dnd = { el: null, list: null, horizontal: false, active: false, timer: 0, x: 0, y: 0 };

  // 站点只有「自定义」排序下才允许拖。别的排序里拖一下会被立刻排回去，等于骗人。
  // 注意按钮要按事件目标判断：el 已经是行本身，拿行去 closest('button') 永远是 null。
  function canDrag(el, target) {
    if (!el) return false;
    if (target?.closest('button, a, input, textarea, select')) return false;
    return !(el.classList.contains('site-row') && ui.sort !== 'manual');
  }
  function dndArm(el) {
    dnd.el = el;
    dnd.list = el.classList.contains('wcard') ? 'identities' : 'accounts';
    dnd.horizontal = el.classList.contains('wcard');
  }
  const dndBlock = e => { if (dnd.active) e.preventDefault(); };
  function dndStart() {
    if (!dnd.el || dnd.active) return;
    dnd.active = true;
    dnd.el.classList.add('dragging');
    document.body.classList.add('dnd-lock');
    // 长按在 Android 上会弹系统菜单、选框，拖拽期间一律拦掉
    window.addEventListener('contextmenu', dndBlock, true);
    window.addEventListener('selectstart', dndBlock, true);
    navigator.vibrate?.(8);
  }
  function dndReset() {
    clearTimeout(dnd.timer);
    dnd.timer = 0;
    if (dnd.el) dnd.el.classList.remove('dragging');
    document.body.classList.remove('dnd-lock');
    window.removeEventListener('contextmenu', dndBlock, true);
    window.removeEventListener('selectstart', dndBlock, true);
    dnd.el = null; dnd.list = null; dnd.active = false;
  }
  function dndMove(x, y) {
    const el = dnd.el;
    if (!el) return;
    // 元素自己会挡住下面的目标，但它越过分界就会立刻让位，所以不会卡住
    const hit = document.elementFromPoint(x, y)?.closest(ROW);
    if (hit && hit !== el && hit.parentElement === el.parentElement) {
      const r = hit.getBoundingClientRect();
      const before = dnd.horizontal ? x < r.left + r.width / 2 : y < r.top + r.height / 2;
      hit.parentElement.insertBefore(el, before ? hit : hit.nextSibling);
    }
    // 拖到边缘时顺手滚一点，长列表里才够得着远处
    if (dnd.horizontal) {
      const box = el.parentElement.getBoundingClientRect();
      if (x < box.left + 60) el.parentElement.scrollLeft -= 14;
      else if (x > box.right - 60) el.parentElement.scrollLeft += 14;
    } else if (y < 70) window.scrollBy(0, -14);
    else if (y > window.innerHeight - 70) window.scrollBy(0, 14);
  }
  function dndEnd() {
    clearTimeout(dnd.timer);
    dnd.timer = 0;
    if (!dnd.active || !dnd.el) return dndReset();
    const el = dnd.el;
    const ids = [...el.parentElement.querySelectorAll('[data-id]')].map(n => n.dataset.id);
    const arr = state[dnd.list];
    // 只写回可见行的相对次序：被搜索/分类筛掉的条目留在原槽位，
    // 否则拖一次就把它们全挤到末尾了。槽位先取快照，下面再动数组。
    const slots = ids.map(id => arr.findIndex(x => x.id === id)).filter(i => i >= 0).sort((a, b) => a - b);
    const picked = ids.map(id => arr.find(x => x.id === id)).filter(Boolean);
    let changed = false;
    slots.forEach((slot, k) => {
      if (arr[slot] !== picked[k]) changed = true;
      arr[slot] = picked[k];
    });
    dndReset();
    if (!changed) return; // 拖回原处就别写盘，也别白涨一次时钟
    arr.forEach((x, k) => { if (x.order !== k) { x.order = k; touch(x); } });
    commit();
    toast('顺序已保存');
  }

  // 鼠标：按下后移动 5px 起拖，是桌面端的常规手感
  document.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = e.target.closest(ROW);
    if (!canDrag(el, e.target)) return;
    dndArm(el); dnd.x = e.clientX; dnd.y = e.clientY;
  });
  document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !dnd.el) return;
    if (!dnd.active) {
      if (Math.hypot(e.clientX - dnd.x, e.clientY - dnd.y) < 5) return;
      dndStart();
    }
    e.preventDefault();
    dndMove(e.clientX, e.clientY);
  });
  document.addEventListener('pointerup', e => { if (e.pointerType === 'mouse') dndEnd(); });
  document.addEventListener('pointercancel', e => { if (e.pointerType === 'mouse') dndEnd(); });

  // 触摸：长按 350ms 起拖；这期间手指移动超过 8px 就认定是在滚列表，放弃
  document.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    const el = e.target.closest(ROW);
    if (!canDrag(el, e.target)) return;
    dndArm(el);
    dnd.x = e.touches[0].clientX; dnd.y = e.touches[0].clientY;
    clearTimeout(dnd.timer);
    dnd.timer = setTimeout(() => { if (dnd.el) dndStart(); }, 350);
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!dnd.el) return;
    const t = e.touches[0];
    if (!dnd.active) {
      if (Math.hypot(t.clientX - dnd.x, t.clientY - dnd.y) > 8) dndReset();
      return;
    }
    e.preventDefault(); // 拖拽期间不许滚页面；这个监听器必须非 passive 才生效
    dndMove(t.clientX, t.clientY);
  }, { passive: false });
  document.addEventListener('touchend', () => dndEnd());
  document.addEventListener('touchcancel', () => dndEnd());

  // 从系统拖文件进来导入：只有这条还需要 HTML5 拖放（网页里没别的途径拿到文件）
  document.addEventListener('dragover', e => {
    if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  });
  document.addEventListener('drop', e => {
    const files = e.dataTransfer?.files;
    if (files && files.length) { e.preventDefault(); importFile(files[0]); }
  });

  // ---------- init ----------
  document.documentElement.dataset.skin = skin;
  applyTheme(theme); // 同时写 theme-color
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  window.addEventListener('resize', () => { if (ui.tab === 'map') drawLines(); });
  // 切到后台就锁：内存与 DOM 里的明文不能留给任务切换缩略图或驻留进程。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && AppLock.configured() && !locked) lockNow();
  });
  if (AppLock.configured()) lockNow();
  else loadTrash().then(render); // 没开锁时回收站是明文，可以直接读；读失败也会回 []

  // ---------- Android 返回键 ----------
  // 由浅到深逐层退：锁屏（最小化，不许一按就退出绕过）→ 弹层 → 菜单 → 关系图聚焦 → 回首页 → 退出。
  // 只在原生平台注册：浏览器里 Plugins.App 是 AppWeb 空实现，挂上去只会得到一堆 unimplemented。
  const Cap = window.Capacitor;
  const App = Cap?.isNativePlatform?.() ? Cap.Plugins?.App : null;
  if (App) {
    App.addListener('backButton', () => {
      // 锁屏上不能关掉锁屏（等于绕过），也不能真退出——最小化，看起来像退出，重进还要解锁
      if ($('#lockRoot').firstChild) return App.minimizeApp();
      if ($('#sheetRoot').firstChild) return closeSheet();
      if (!$('#menu').hidden) { $('#menu').hidden = true; return; }
      if (ui.focus) { ui.focus = null; renderMap(); return; }
      if (ui.tab !== 'wallet') return setTab('wallet');
      App.exitApp();
    });
  }
})();
