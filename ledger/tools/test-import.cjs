#!/usr/bin/env node
// import-parse.js 的用例：表格 / TSV / 记事本文档 / 去重 / 关联 / 异常输入。
// 不依赖 DOM，也不写任何文件。跑法：node tools/test-import.cjs
'use strict';

const assert = require('assert');
const ImportParse = require('../import-parse.js');

// 与 app.js 的 PRESETS 同结构，测试只用很少几条，够验证「站点表优先于关键词」。
const PRESETS = [
  ['微信', 'weixin.qq.com', '社交', '#07c160'],
  ['淘宝', 'taobao.com', '购物', '#ff5000'],
  ['京东', 'jd.com', '购物', '#e1251b'],
  ['哔哩哔哩', 'bilibili.com', '内容', '#fb7299'],
  ['招商银行', 'cmbchina.com', '金融', '#c7000b'],
  ['GitHub', 'github.com', '开发', '#24292f'],
  ['Notion', 'notion.so', '效率', '#111111'],
  ['ChatGPT', 'chatgpt.com', 'AI', '#10a37f']
];

let pass = 0;
const cases = [];
function test(name, fn) { cases.push({ name, fn }); }

// ---------- 表格 ----------
test('CSV 带表头：归类走站点表，身份走邮箱列', () => {
  const csv = [
    '网站,邮箱,分类,备注',
    '淘宝,zhang@qq.com,,常用',
    'GitHub,zhang@qq.com,,主力',
    '某不知名论坛,zhang@qq.com,社交,'
  ].join('\n');
  const r = ImportParse.build(csv, { filename: 'accounts.csv', presets: PRESETS });
  assert.deepStrictEqual(r.identities, [{ type: 'email', value: 'zhang@qq.com', label: '' }]);
  assert.strictEqual(r.accounts.length, 3);
  assert.strictEqual(r.accounts[0].category, '购物');
  assert.strictEqual(r.accounts[1].category, '开发');
  assert.strictEqual(r.accounts[2].category, '社交', '显式分类列优先');
  assert.strictEqual(r.accounts[0].notes, '常用');
  // 全篇只有一个身份 → 三条都关联它
  for (const a of r.accounts) assert.deepStrictEqual(a.refs, [{ type: 'email', value: 'zhang@qq.com' }]);
});

test('CSV 无表头：按内容猜列', () => {
  const csv = ['淘宝,13800001111', '京东,13800001111'].join('\n');
  const r = ImportParse.build(csv, { filename: 'x.csv', presets: PRESETS });
  assert.strictEqual(r.identities.length, 1);
  assert.strictEqual(r.identities[0].type, 'phone');
  assert.strictEqual(r.identities[0].value, '13800001111');
  assert.deepStrictEqual(r.accounts.map(a => a.name), ['淘宝', '京东']);
  assert.ok(r.accounts.every(a => a.refs.length === 1));
});

test('TSV：制表符分隔同样能识别', () => {
  const tsv = ['平台\t账号\t手机', '微信\twx_zhang\t138-0000-1111', '淘宝\tzhang\t13800001111'].join('\n');
  const r = ImportParse.build(tsv, { filename: 'x.tsv', presets: PRESETS });
  assert.strictEqual(r.accounts.length, 2);
  assert.deepStrictEqual(r.accounts.map(a => a.handle), ['wx_zhang', 'zhang']);
  assert.strictEqual(r.identities[0].value, '13800001111', '手机号要归一成 11 位');
  assert.strictEqual(r.identities.length, 1, '两个写法归一后是同一个身份');
});

test('CSV 引号里的逗号不切开', () => {
  const csv = '网站,备注\n淘宝,"常用, 有两个子账号"';
  const r = ImportParse.build(csv, { filename: 'q.csv', presets: PRESETS });
  assert.strictEqual(r.accounts[0].notes, '常用, 有两个子账号');
});

test('域名列优先于站名，未知站点按关键词归类', () => {
  const csv = '名称,域名\n某某云盘,pan.example.com\n某某银行,mybank.example.cn';
  const r = ImportParse.build(csv, { filename: 'd.csv', presets: PRESETS });
  assert.strictEqual(r.accounts[0].domain, 'pan.example.com');
  assert.strictEqual(r.accounts[0].category, '工具');
  assert.strictEqual(r.accounts[1].category, '金融');
});

// ---------- 记事本文档 ----------
test('一段话：多个站点 + 邮箱 + 手机，全部关联', () => {
  const txt = '我注册了淘宝、京东、B站，还有招商银行。\n邮箱 zhang@qq.com，手机 13800001111。';
  const r = ImportParse.build(txt, { filename: 'notes.txt', presets: PRESETS });
  const names = r.accounts.map(a => a.name).sort();
  assert.deepStrictEqual(names, ['京东', '哔哩哔哩', '招商银行', '淘宝'].sort());
  assert.strictEqual(r.identities.length, 2);
  for (const a of r.accounts) assert.strictEqual(a.refs.length, 2, a.name + ' 应同时关联邮箱和手机');
});

test('多身份分行共现：只关联同一行的身份', () => {
  const txt = [
    '淘宝 用 a@qq.com 注册',
    '京东 用 b@qq.com 注册',
    'github.com 用的也是 b@qq.com'
  ].join('\n');
  const r = ImportParse.build(txt, { filename: 'n.txt', presets: PRESETS });
  const byName = Object.fromEntries(r.accounts.map(a => [a.name, a.refs.map(x => x.value)]));
  assert.deepStrictEqual(byName['淘宝'], ['a@qq.com']);
  assert.deepStrictEqual(byName['京东'], ['b@qq.com']);
  assert.deepStrictEqual(byName['GitHub'], ['b@qq.com'], '命中站点表后用规范名');
});

test('同一站点多行合并成一个，身份取并集', () => {
  const txt = ['淘宝 a@qq.com', '淘宝 b@qq.com', '淘宝 a@qq.com'].join('\n');
  const r = ImportParse.build(txt, { filename: 'n.txt', presets: PRESETS });
  assert.strictEqual(r.accounts.length, 1);
  assert.strictEqual(r.accounts[0].refs.length, 2);
  assert.strictEqual(r.identities.length, 2);
});

test('纯链接列表也能吃', () => {
  const txt = ['https://github.com/settings', 'https://notion.so/abc'].join('\n');
  const r = ImportParse.build(txt, { filename: 'urls.txt', presets: PRESETS });
  assert.deepStrictEqual(r.accounts.map(a => a.domain), ['github.com', 'notion.so']);
  assert.deepStrictEqual(r.accounts.map(a => a.category), ['开发', '效率']);
});

// ---------- 边界 ----------
test('空文件和乱码不炸', () => {
  for (const t of ['', '   \n\n', '???', '!!!###']) {
    const r = ImportParse.build(t, { filename: 'x.txt', presets: PRESETS });
    assert.strictEqual(r.accounts.length, 0);
  }
});

test('BOM 不影响第一列表头识别', () => {
  const r = ImportParse.build('\uFEFF网站,邮箱\n淘宝,a@qq.com', { filename: 'bom.csv', presets: PRESETS });
  assert.strictEqual(r.accounts.length, 1);
  assert.strictEqual(r.accounts[0].name, '淘宝');
});

test('同一账号出现在身份列和备注列只算一次', () => {
  const csv = '网站,邮箱,备注\n淘宝,a@qq.com,备用 a@qq.com';
  const r = ImportParse.build(csv, { filename: 'x.csv', presets: PRESETS });
  assert.strictEqual(r.identities.length, 1);
  assert.strictEqual(r.accounts[0].refs.length, 1);
});

// ---------- 跑 ----------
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
