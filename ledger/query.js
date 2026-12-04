// 搜索、排序、回收站的纯逻辑。浏览器与 Node 共用（UMD），不碰 DOM、不碰 localStorage。
// 抽出来是为了能单测：匹配规则和排序的边界最容易在改渲染时被悄悄改坏。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LedgerQuery = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRASH_DAYS = 30;
  const TRASH_MAX = 50;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s ?? '').toLowerCase().trim();

  // 空格分词，全部命中才算命中（AND）。引号里的空格不切，方便搜「微信 支付」这种带空格的名称。
  function parseQuery(q) {
    const raw = String(q ?? '').trim();
    if (!raw) return [];
    const terms = [];
    const re = /"([^"]*)"|(\S+)/g;
    let m;
    while ((m = re.exec(raw))) {
      const t = norm(m[1] !== undefined ? m[1] : m[2]);
      if (t) terms.push(t);
    }
    return terms;
  }

  // 一条账号能被搜到的所有文本。关联身份也算，这样搜「zhang@qq.com」能带出它注册过的站。
  function haystackOf(account, identities) {
    const parts = [account?.name, account?.domain, account?.handle, account?.category, account?.notes];
    for (const id of account?.identityIds || []) {
      const it = identities.find(x => x.id === id);
      if (it) parts.push(it.value, it.label);
    }
    return norm(parts.filter(Boolean).join(' '));
  }

  function identityHaystack(identity) {
    return norm([identity?.value, identity?.label, identity?.notes, identity?.type].filter(Boolean).join(' '));
  }

  function matches(haystack, terms) {
    return terms.every(t => haystack.includes(t));
  }

  // 收藏优先 → 再按传入的比较器。收藏是「我常用的那几个」，必须永远在顶上。
  const byRecent = (a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
  const byName = (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh-CN');
  const byCategory = (a, b) => String(a.category ?? '').localeCompare(String(b.category ?? ''), 'zh-CN') || byName(a, b);
  // 手工顺序：没排过的条目（order 为空）统一沉到末尾，彼此保持插入顺序（sort 是稳定的）
  const byOrder = (a, b) => (a.order ?? 1e9) - (b.order ?? 1e9);

  const SORTS = { recent: byRecent, name: byName, category: byCategory, manual: byOrder };

  function sortAccounts(list, mode) {
    // 自定义排序完全按手工顺序，不把收藏顶上去——否则拖过收藏行会被弹回去，等于跟用户对着干
    if (mode === 'manual') return [...list].sort(byOrder);
    const cmp = SORTS[mode] || SORTS.recent;
    return [...list].sort((a, b) => {
      const fa = a.fav ? 1 : 0;
      const fb = b.fav ? 1 : 0;
      if (fa !== fb) return fb - fa;
      return cmp(a, b);
    });
  }

  // 把命中的词包成 <mark>，其余部分转义。先按位置切分原文，再逐段转义，避免对已插入的标签二次转义。
  function highlight(text, terms) {
    const src = String(text ?? '');
    if (!terms.length || !src) return esc(src);
    const lower = src.toLowerCase();
    // 找出所有命中区间，合并重叠，再统一包标签
    const hits = [];
    for (const t of terms) {
      if (!t) continue;
      let from = 0;
      while (from <= lower.length) {
        const at = lower.indexOf(t, from);
        if (at < 0) break;
        hits.push([at, at + t.length]);
        from = at + t.length;
      }
    }
    if (!hits.length) return esc(src);
    hits.sort((a, b) => a[0] - b[0]);
    const merged = [hits[0]];
    for (const h of hits.slice(1)) {
      const last = merged[merged.length - 1];
      if (h[0] <= last[1]) last[1] = Math.max(last[1], h[1]);
      else merged.push(h);
    }
    let out = '';
    let at = 0;
    for (const [s, e] of merged) {
      out += esc(src.slice(at, s)) + '<mark>' + esc(src.slice(s, e)) + '</mark>';
      at = e;
    }
    out += esc(src.slice(at));
    return out;
  }

  // 搜索入口：账号与身份分开返回，交给调用方决定怎么呈现
  function search(state, q) {
    const terms = parseQuery(q);
    const identities = state?.identities || [];
    const accounts = state?.accounts || [];
    if (!terms.length) return { terms, accounts: [], identities: [] };
    return {
      terms,
      accounts: accounts.filter(a => matches(haystackOf(a, identities), terms)),
      identities: identities.filter(i => matches(identityHaystack(i), terms)),
    };
  }

  // 搜索框空着时不要返回「全部」，让调用方自己判断 terms.length
  const isEmpty = q => parseQuery(q).length === 0;

  // ---------- 回收站 ----------
  // 只在本机，不进同步 state：它是防手滑的安全网，不需要跨设备，也不该把墓碑撑大。
  function trashPush(trash, entry, now) {
    const item = { ...entry, at: Number(entry?.at) || Number(now) || Date.now() };
    return [item, ...(Array.isArray(trash) ? trash : [])]
      .filter(x => x && x.id)
      .slice(0, TRASH_MAX);
  }

  function trashPrune(trash, now) {
    const cut = Number(now) - TRASH_DAYS * 86400000;
    return (Array.isArray(trash) ? trash : []).filter(x => x && Number(x.at) >= cut).slice(0, TRASH_MAX);
  }

  function remainingDays(entry, now) {
    const gone = Number(entry?.at) + TRASH_DAYS * 86400000;
    return Math.max(0, Math.ceil((gone - Number(now)) / 86400000));
  }

  return {
    TRASH_DAYS, TRASH_MAX,
    parseQuery, matches, haystackOf, identityHaystack, sortAccounts, highlight, search, isEmpty,
    trashPush, trashPrune, remainingDays,
  };
});
