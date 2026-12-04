#!/usr/bin/env node
// query.js 的用例：分词、跨身份搜索、高亮与转义、排序（收藏置顶）、回收站进出与过期。
// 跑法：node tools/test-query.cjs
'use strict';

const assert = require('assert');
const Q = require('../query.js');

let pass = 0;
const cases = [];
const test = (name, fn) => cases.push({ name, fn });

const state = () => ({
  identities: [
    { id: 'i1', type: 'email', value: 'zhang@qq.com', label: '主号' },
    { id: 'i2', type: 'phone', value: '13800001111', label: '' },
  ],
  accounts: [
    { id: 'a1', name: '淘宝', domain: 'taobao.com', category: '购物', identityIds: ['i1'], updatedAt: 100 },
    { id: 'a2', name: 'GitHub', domain: 'github.com', category: '开发', handle: 'zhang', identityIds: [], updatedAt: 300, fav: true },
    { id: 'a3', name: '京东', domain: 'jd.com', category: '购物', identityIds: ['i1', 'i2'], updatedAt: 200 },
    { id: 'a4', name: 'Notion', domain: 'notion.so', category: '效率', notes: '团队空间', identityIds: ['i2'], updatedAt: 400 },
  ],
});

// ---------- 分词 ----------
test('空格分词，引号里不切', () => {
  assert.deepStrictEqual(Q.parseQuery('  淘宝  "weixin pay"  '), ['淘宝', 'weixin pay']);
});
test('空查询解析成空数组', () => {
  assert.deepStrictEqual(Q.parseQuery(''), []);
  assert.deepStrictEqual(Q.parseQuery('   '), []);
  assert.strictEqual(Q.isEmpty('  '), true);
  assert.strictEqual(Q.isEmpty('a'), false);
});
test('多个词是 AND，不是 OR', () => {
  const r = Q.search(state(), '购物 淘宝');
  assert.deepStrictEqual(r.accounts.map(a => a.name), ['淘宝']);
});

// ---------- 搜索 ----------
test('按站点名搜', () => {
  assert.deepStrictEqual(Q.search(state(), 'github').accounts.map(a => a.name), ['GitHub']);
});
test('按域名搜', () => {
  assert.deepStrictEqual(Q.search(state(), 'taobao').accounts.map(a => a.name), ['淘宝']);
});
test('按账号名搜（关联了同邮箱的站也会命中，这是设计意图）', () => {
  assert.deepStrictEqual(Q.search(state(), 'zhang').accounts.map(a => a.name).sort(),
    ['GitHub', '京东', '淘宝'].sort());
});
test('按备注搜', () => {
  assert.deepStrictEqual(Q.search(state(), '团队').accounts.map(a => a.name), ['Notion']);
});
test('按分类搜', () => {
  assert.deepStrictEqual(Q.search(state(), '购物').accounts.map(a => a.name).sort(), ['京东', '淘宝'].sort());
});
test('搜邮箱能带出它注册过的所有站', () => {
  assert.deepStrictEqual(Q.search(state(), 'zhang@qq.com').accounts.map(a => a.name).sort(), ['京东', '淘宝'].sort());
});
test('搜手机号同理', () => {
  const names = Q.search(state(), '13800001111').accounts.map(a => a.name).sort();
  assert.deepStrictEqual(names, ['京东', 'Notion'].sort());
});
test('身份也单独返回（卡包页要能搜）', () => {
  const r = Q.search(state(), '主号');
  assert.deepStrictEqual(r.identities.map(i => i.id), ['i1']);
});
test('大小写不敏感', () => {
  assert.strictEqual(Q.search(state(), 'NOTION').accounts.length, 1);
});
test('搜不到就是空，不要返回全部', () => {
  const r = Q.search(state(), 'zzz');
  assert.deepStrictEqual(r.accounts, []);
  assert.deepStrictEqual(r.identities, []);
});
test('空查询不返回全部', () => {
  const r = Q.search(state(), '   ');
  assert.deepStrictEqual(r.accounts, []);
});

// ---------- 高亮 ----------
test('命中包 mark', () => {
  assert.strictEqual(Q.highlight('GitHub', ['github']), '<mark>GitHub</mark>');
});
test('多词分别高亮', () => {
  assert.strictEqual(Q.highlight('taobao.com', ['tao', 'com']), '<mark>tao</mark>bao.<mark>com</mark>');
});
test('重叠区间合并不嵌套', () => {
  assert.strictEqual(Q.highlight('abcabc', ['abc', 'bca']), '<mark>abcabc</mark>');
});
test('高亮前先转义，不能注入标签', () => {
  const out = Q.highlight('<script>&', ['script']);
  assert.ok(!out.includes('<script>'), out);
  assert.ok(out.includes('&lt;') && out.includes('&amp;'), out);
});
test('没命中就原样转义返回', () => {
  assert.strictEqual(Q.highlight('a<b', ['zzz']), 'a&lt;b');
});
test('空词或空串不崩', () => {
  assert.strictEqual(Q.highlight('', ['a']), '');
  assert.strictEqual(Q.highlight('abc', []), 'abc');
});

// ---------- 排序 ----------
test('收藏永远置顶，即使更新时间更早', () => {
  const sorted = Q.sortAccounts(state().accounts, 'recent');
  assert.strictEqual(sorted[0].name, 'GitHub');
});
test('非收藏按最近更新降序', () => {
  const sorted = Q.sortAccounts(state().accounts, 'recent').filter(a => !a.fav);
  assert.deepStrictEqual(sorted.map(a => a.name), ['Notion', '京东', '淘宝']);
});
test('按名称排序（中文走 zh-CN 拼音序，汉字在拉丁字母之前）', () => {
  const sorted = Q.sortAccounts(state().accounts, 'name');
  assert.strictEqual(sorted[0].name, 'GitHub'); // 收藏置顶
  // 京东(jingdong) < 淘宝(taobao) < Notion：zh-CN 排序把汉字排在拉丁字母前
  assert.deepStrictEqual(sorted.slice(1).map(a => a.name), ['京东', '淘宝', 'Notion']);
});
test('按分类排序，同分类内按名称', () => {
  const sorted = Q.sortAccounts(state().accounts, 'category').filter(a => !a.fav);
  // 购物 < 效率（拼音 gou < xiao），购物里 京东 < 淘宝
  assert.deepStrictEqual(sorted.map(a => a.category), ['购物', '购物', '效率']);
  assert.deepStrictEqual(sorted.map(a => a.name), ['京东', '淘宝', 'Notion']);
});
test('自定义排序按 order，收藏也不置顶', () => {
  const list = [
    { id: 'a', name: '淘宝', order: 2 },
    { id: 'b', name: '京东', order: 0, fav: true },
    { id: 'c', name: 'GitHub', order: 1 },
  ];
  assert.deepStrictEqual(Q.sortAccounts(list, 'manual').map(a => a.id), ['b', 'c', 'a']);
});
test('自定义排序里没有 order 的沉到末尾，彼此保持插入顺序', () => {
  const list = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B', order: 5 },
    { id: 'c', name: 'C' },
  ];
  assert.deepStrictEqual(Q.sortAccounts(list, 'manual').map(a => a.id), ['b', 'a', 'c']);
});
test('自定义排序同样不改原数组', () => {
  const list = [{ id: 'a', order: 1 }, { id: 'b', order: 0 }];
  const before = list.map(x => x.id);
  Q.sortAccounts(list, 'manual');
  assert.deepStrictEqual(list.map(x => x.id), before);
});

test('未知排序键退回最近更新，不抛错', () => {
  assert.doesNotThrow(() => Q.sortAccounts(state().accounts, 'nope'));
});
test('排序不改原数组', () => {
  const list = state().accounts;
  const before = list.map(a => a.id);
  Q.sortAccounts(list, 'name');
  assert.deepStrictEqual(list.map(a => a.id), before);
});

// ---------- 回收站 ----------
const DAY = 86400000;

test('新条目排在最前', () => {
  let t = Q.trashPush([], { kind: 'account', id: 'a1', item: {} }, 1000);
  t = Q.trashPush(t, { kind: 'account', id: 'a2', item: {} }, 2000);
  assert.deepStrictEqual(t.map(x => x.id), ['a2', 'a1']);
});
test('写入时补上时间戳', () => {
  const t = Q.trashPush([], { kind: 'account', id: 'a1', item: {} }, 12345);
  assert.strictEqual(t[0].at, 12345);
});
test('超过 30 天的条目被清掉', () => {
  const old = { kind: 'account', id: 'a1', item: {}, at: 1000 };
  const fresh = { kind: 'account', id: 'a2', item: {}, at: 1000 + 31 * DAY };
  const kept = Q.trashPrune([old, fresh], 1000 + 31 * DAY);
  assert.deepStrictEqual(kept.map(x => x.id), ['a2']);
});
test('上限 50 条，多的从尾部丢', () => {
  let t = [];
  for (let i = 0; i < 60; i++) t = Q.trashPush(t, { kind: 'account', id: 'a' + i, item: {} }, 1000 + i);
  assert.strictEqual(t.length, Q.TRASH_MAX);
  assert.strictEqual(t[0].id, 'a59');
});
test('剩余天数四舍五入到天', () => {
  const now = 1000;
  assert.strictEqual(Q.remainingDays({ at: now }, now), 30);
  assert.strictEqual(Q.remainingDays({ at: now - 29 * DAY }, now), 1);
  assert.strictEqual(Q.remainingDays({ at: now - 40 * DAY }, now), 0);
});
test('脏数据不崩', () => {
  assert.deepStrictEqual(Q.trashPrune(null, 1), []);
  assert.deepStrictEqual(Q.trashPrune([null, {}, { id: 'x', at: 'nope' }], 1), []);
  assert.deepStrictEqual(Q.search(null, 'a').accounts, []);
});

for (const c of cases) {
  try {
    c.fn();
    pass++;
    console.log('  ok   ' + c.name);
  } catch (e) {
    console.log('  FAIL ' + c.name);
    console.log('       ' + (e && e.message));
    process.exitCode = 1;
  }
}
console.log(`\n${pass}/${cases.length} 通过`);
