// 校验金属灰渐变的两件事，别混在一起：
//   1) 白线读不读得清 —— 只看白线**实际落点**的对比度（硬要求，≥4.5:1）
//   2) 图标在白色桌面上有没有边界 —— 看顶边那条「暗边」与白底的对比
// 8% 处那道高光带很亮（对白只有 1.7:1），但那里没有白图案，不构成问题；
// 真正要紧的是它在白底上会不会「化掉」，所以第 0 秒的暗边必须存在。
// 用法: node tools/check-contrast.cjs
const { BG_STOPS, gradientAt } = require('./make-icons.cjs');

const srgb = v => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const lum = ([r, g, b]) => 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
const ratio = (c1, c2) => {
  const l1 = lum(c1), l2 = lum(c2);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
};
const WHITE = [255, 255, 255];
const hex = c => '#' + c.map(n => n.toString(16).padStart(2, '0')).join('');

// 白图案在坐标系 0..64 里的实际落点（见 make-icons.cjs 的 shade()）
const POINTS = [
  { name: '卡片上边框', y: 20.5 },
  { name: '磁条', y: 27.2 },
  { name: '芯片上沿', y: 35.7 },
  { name: '芯片下沿', y: 39.1 },
  { name: '卡片下边框', y: 44.5 },
];

let fail = 0;
console.log('【1】白线落点的对比度（硬要求 ≥4.5:1）');
let worstGeo = { ratio: 99 };
for (const p of POINTS) {
  const bg = gradientAt(BG_STOPS, p.y, 64);
  const r = ratio(WHITE, bg);
  if (r < worstGeo.ratio) worstGeo = { ratio: r, name: p.name, y: p.y };
  const ok = r >= 4.5;
  if (!ok) fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${p.name.padEnd(6, '　')} y=${String(p.y).padStart(4)}  底色 ${hex(bg)}  ${r.toFixed(2)}:1`);
}
console.log(`  最低 ${worstGeo.ratio.toFixed(2)}:1（${worstGeo.name}）\n`);

// 顶边暗边：0% 处的颜色 vs 纯白底。不需要 3:1，但要能看出边界（≥1.3:1 肉眼可辨）
console.log('【2】图标顶边在白色桌面上的边界感');
const top = gradientAt(BG_STOPS, 0, 64);
const topR = ratio(WHITE, top);
const bandY = BG_STOPS[1][0] * 64;
const band = gradientAt(BG_STOPS, bandY, 64);
const bandR = ratio(WHITE, band);
const okTop = topR >= 1.3;
if (!okTop) fail++;
console.log(`  ${okTop ? 'ok  ' : 'FAIL'} 顶边 ${hex(top)} vs 白底  ${topR.toFixed(2)}:1  ${okTop ? '能看出边界' : '会化进白底'}`);
console.log(`  ---- 高光带 ${hex(band)} vs 白底  ${bandR.toFixed(2)}:1  （这里没有白图案，不要求对比，只记录）`);
console.log(`  ---- 因顶边比高光带更暗，形成一圈「暗边包亮带」的金属轮廓，白底上仍有边界\n`);

// 高光带确实比上下都亮，否则就不叫高光了
const above = gradientAt(BG_STOPS, bandY - 2, 64);
const below = gradientAt(BG_STOPS, bandY + 4, 64);
const isHighlight = lum(band) > lum(above) && lum(band) > lum(below);
if (!isHighlight) fail++;
console.log('【3】高光带构成');
console.log(`  ${isHighlight ? 'ok  ' : 'FAIL'} ${hex(above)} → ${hex(band)} → ${hex(below)}  中间确实比两侧亮，是反光带而不是渐变中点`);

console.log();
console.log(fail ? `✗ ${fail} 项不达标` : '✓ 全部通过');
process.exit(fail ? 1 : 0);
