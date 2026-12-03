#!/usr/bin/env node
// sites.js 的体检：格式、分类合法性、重名、重域名、域名可用性，以及和 import-parse 的分类表对不对得上。
// 站点表靠手写维护，条目一多就会手滑，这套测试是防止「加了一条同名站点，findPreset 静默只认前一条」。
// 跑法：node tools/test-sites.cjs
'use strict';

const assert = require('assert');
const SiteCatalog = require('../sites.js');
const ImportParse = require('../import-parse.js');

const { PRESETS, CATEGORIES } = SiteCatalog;
let pass = 0;
const cases = [];
const test = (name, fn) => cases.push({ name, fn });

test('规模：覆盖到 450 个以上站点', () => {
  assert.ok(PRESETS.length >= 450, '只有 ' + PRESETS.length + ' 条');
});

test('每条都是四元组，字段类型正确', () => {
  for (const p of PRESETS) {
    assert.strictEqual(p.length, 4, p[0] + ' 字段数不对');
    const [name, domain, cat, color] = p;
    assert.ok(typeof name === 'string' && name.trim() === name && name.length > 0, '名称非法：' + name);
    assert.ok(typeof domain === 'string', '域名非法：' + name);
    assert.ok(CATEGORIES.includes(cat), '分类不在表内：' + cat + '（' + name + '）');
    assert.ok(/^#[0-9a-f]{6}$/i.test(color), '配色不是 #rrggbb：' + color + '（' + name + '）');
  }
});

test('域名格式：小写、无协议头、无路径', () => {
  for (const [name, domain] of PRESETS) {
    if (!domain) continue; // 允许留空（没有独立域名）
    assert.ok(domain === domain.toLowerCase(), name + ' 域名含大写：' + domain);
    assert.ok(!/^https?:\/\//.test(domain), name + ' 域名带了协议头');
    assert.ok(!domain.includes('/'), name + ' 域名带了路径');
    assert.ok(/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(domain), name + ' 域名不像域名：' + domain);
  }
});

test('名称唯一（导入按名称匹配站点）', () => {
  const seen = new Map();
  for (const [name] of PRESETS) {
    assert.ok(!seen.has(name), '重名：' + name);
    seen.set(name, true);
  }
});

test('域名唯一（导入按域名匹配站点）', () => {
  const seen = new Map();
  for (const [name, domain] of PRESETS) {
    if (!domain) continue;
    assert.ok(!seen.has(domain), `域名重复：${domain}（${seen.get(domain)} 与 ${name}）`);
    seen.set(domain, name);
  }
});

test('分类都有实际条目，且与 import-parse 的关键词分类表同一套', () => {
  for (const c of CATEGORIES) {
    assert.ok(PRESETS.some(p => p[2] === c), c + ' 分类下一条都没有');
  }
  // import-parse 认不出的站点会落到关键词分类；两边分类名必须一致，否则筛选页签会出现孤类
  const sample = ['某不知名的电商商城', '某某视频站', '某某银行', '某云盘工具', '某某 AI 助手'];
  for (const name of sample) {
    const cat = ImportParse.categorize(name, '', '', PRESETS);
    assert.ok(CATEGORIES.includes(cat), `关键词分类给出了表外分类：${cat}（${name}）`);
  }
});

test('重点站点都在表里（覆盖主流 + AI）', () => {
  const must = [
    '微信', 'QQ', '淘宝', '京东', '支付宝', '招商银行', '美团', '滴滴出行', '携程',
    '哔哩哔哩', '抖音', '小红书', '知乎', '网易云音乐', '百度网盘', 'WPS', '钉钉',
    'GitHub', '阿里云', 'Figma', 'Steam', 'TapTap',
    'ChatGPT', 'Claude', 'Gemini', 'DeepSeek', 'Kimi', '豆包', '通义千问', '文心一言',
    'Midjourney', 'Cursor', 'Suno', '可灵', '即梦', 'Hugging Face',
    'YouTube', 'Google', 'Apple', 'Netflix', 'Spotify', 'PayPal', 'Steam'
  ];
  const names = new Set(PRESETS.map(p => p[0]));
  const missing = must.filter(n => !names.has(n));
  assert.deepStrictEqual(missing, [], '缺：' + missing.join('、'));
});

test('AI 分类有 50 条以上，且都是 AI 分类', () => {
  const ai = PRESETS.filter(p => p[2] === 'AI');
  assert.ok(ai.length >= 50, 'AI 只有 ' + ai.length + ' 条');
  for (const [name, , cat] of ai) assert.strictEqual(cat, 'AI', name);
});

test('加进来的站点能被 import-parse 按域名认出来', () => {
  const rows = [['名称', '域名'], ['某某网盘', 'pan.baidu.com'], ['某银行', 'cmbchina.com'], ['某 AI', 'chatgpt.com']];
  const text = rows.map(r => r.join(',')).join('\n');
  const parsed = ImportParse.build(text, { filename: 'x.csv', presets: PRESETS });
  assert.deepStrictEqual(parsed.accounts.map(a => a.category), ['工具', '金融', 'AI']);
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
console.log(`\n${pass}/${cases.length} 通过（目录共 ${PRESETS.length} 条 / ${CATEGORIES.length} 个分类）`);
