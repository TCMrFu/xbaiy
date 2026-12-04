// 生成 Android 启动图标与启动背景，几何全部复用 ledger/tools/make-icons.cjs，
// 不另存一份常数——改造型只改 icon.svg 和那个文件。
// 用法: node make-android-icons.cjs
const fs = require('fs');
const path = require('path');
const { render, renderRGBA, encodePng } = require('../ledger/tools/make-icons.cjs');

const RES = path.join(__dirname, 'android/app/src/main/res');
const BRAND = [0x5b, 0x5b, 0xd6]; // --accent

// 密度 → [传统图标边长, 自适应前景边长(108dp)]
const DENSITIES = [
  ['mdpi', 48, 108],
  ['hdpi', 72, 162],
  ['xhdpi', 96, 216],
  ['xxhdpi', 144, 324],
  ['xxxhdpi', 192, 432],
];

function writeMipmaps() {
  for (const [d, legacy, fg] of DENSITIES) {
    const dir = path.join(RES, `mipmap-${d}`);
    if (!fs.existsSync(dir)) continue;
    // API<26 用传统图标：方形满幅，图案略收
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), render(legacy, { bleed: true, artScale: 0.84 }));
    // 需要圆形图标时由 launcher 直接取这张，所以自己先裁成正圆
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), render(legacy, { round: true, artScale: 0.78 }));
    // API>=26 自适应前景：只画白色图案，底色由 ic_launcher_background 提供
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), render(fg, { foreground: true, artScale: 1.15 }));
    console.log(`mipmap-${d}  legacy=${legacy}  foreground=${fg}`);
  }
}

// 启动图：品牌色底 + 居中的白色卡片图案，尺寸沿用 Capacitor 原图，避免拉伸
// 启动图：品牌渐变底 + 居中的白色卡片图案，尺寸沿用 Capacitor 原图，避免拉伸。
// 底色跟图标同一套垂直渐变，否则从启动页进到桌面图标会像两个 App。
const BRAND_TOP = [0x6e, 0x6b, 0xf2];
const BRAND_BOT = [0x4a, 0x42, 0xc8];

function writeSplash() {
  const dirs = fs.readdirSync(RES).filter(n => /^drawable(-|$)/.test(n));
  for (const d of dirs) {
    const p = path.join(RES, d, 'splash.png');
    if (!fs.existsSync(p)) continue;
    const old = fs.readFileSync(p);
    const W = old.readUInt32BE(16);
    const H = old.readUInt32BE(20);
    // 图案占短边的 34%：原来 30% 在大屏上偏小，四周空得太多
    const art = Math.round(Math.min(W, H) * 0.34);
    const a = renderRGBA(art, { foreground: true, artScale: 1.12 });
    const ox = Math.round((W - art) / 2);
    const oy = Math.round((H - art) / 2);
    const buf = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) {
      // 渐变按整张图的高度算，同一台设备横竖屏的观感才一致
      const t = Math.min(1, Math.max(0, y / H));
      const br = Math.round(BRAND_TOP[0] + (BRAND_BOT[0] - BRAND_TOP[0]) * t);
      const bg = Math.round(BRAND_TOP[1] + (BRAND_BOT[1] - BRAND_TOP[1]) * t);
      const bb = Math.round(BRAND_TOP[2] + (BRAND_BOT[2] - BRAND_TOP[2]) * t);
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        buf[i] = br; buf[i + 1] = bg; buf[i + 2] = bb; buf[i + 3] = 255;
        const ax = x - ox, ay = y - oy;
        if (ax < 0 || ay < 0 || ax >= art || ay >= art) continue;
        const j = (ay * art + ax) * 4;
        const al = a[j + 3] / 255;
        if (!al) continue;
        buf[i] = Math.round(a[j] * al + br * (1 - al));
        buf[i + 1] = Math.round(a[j + 1] * al + bg * (1 - al));
        buf[i + 2] = Math.round(a[j + 2] * al + bb * (1 - al));
      }
    }
    fs.writeFileSync(p, encodePng(W, H, buf));
    console.log(`splash ${d}  ${W}x${H}  art=${art}`);
  }
}

// 自适应图标底色：模板给的是 #FFFFFF，白图案配白底等于什么都看不见。
// 底色用 drawable/ic_launcher_bg_gradient.xml 的渐变（与图标同一套），这里只保证
// mipmap-anydpi-v26 指向它、并且 color 资源还在（有些 ROM 会读旧引用）。
function writeBackgroundColor() {
  const p = path.join(RES, 'values/ic_launcher_background.xml');
  fs.writeFileSync(p,
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<resources>\n' +
    '    <color name="ic_launcher_background">#5B5BD6</color>\n' +
    '</resources>\n');

  const grad = path.join(RES, 'drawable/ic_launcher_bg_gradient.xml');
  if (!fs.existsSync(grad)) {
    console.warn('缺少 drawable/ic_launcher_bg_gradient.xml —— 自适应图标会退回纯色底');
    return;
  }
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const f = path.join(RES, 'mipmap-anydpi-v26', name);
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    const next = text.replace('android:drawable="@color/ic_launcher_background"',
      'android:drawable="@drawable/ic_launcher_bg_gradient"');
    if (next !== text) fs.writeFileSync(f, next);
  }
  console.log('ic_launcher 底色 -> 渐变（drawable/ic_launcher_bg_gradient）');
}

writeMipmaps();
writeSplash();
writeBackgroundColor();
