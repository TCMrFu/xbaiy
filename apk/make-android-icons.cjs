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
function writeSplash() {
  const dirs = fs.readdirSync(RES).filter(n => /^drawable(-|$)/.test(n));
  for (const d of dirs) {
    const p = path.join(RES, d, 'splash.png');
    if (!fs.existsSync(p)) continue;
    const old = fs.readFileSync(p);
    const W = old.readUInt32BE(16);
    const H = old.readUInt32BE(20);
    const art = Math.round(Math.min(W, H) * 0.30);
    const a = renderRGBA(art, { foreground: true, artScale: 1.15 });
    const ox = Math.round((W - art) / 2);
    const oy = Math.round((H - art) / 2);
    const buf = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        buf[i] = BRAND[0]; buf[i + 1] = BRAND[1]; buf[i + 2] = BRAND[2]; buf[i + 3] = 255;
        const ax = x - ox, ay = y - oy;
        if (ax < 0 || ay < 0 || ax >= art || ay >= art) continue;
        const j = (ay * art + ax) * 4;
        const al = a[j + 3] / 255;
        if (!al) continue;
        buf[i] = Math.round(a[j] * al + BRAND[0] * (1 - al));
        buf[i + 1] = Math.round(a[j + 1] * al + BRAND[1] * (1 - al));
        buf[i + 2] = Math.round(a[j + 2] * al + BRAND[2] * (1 - al));
      }
    }
    fs.writeFileSync(p, encodePng(W, H, buf));
    console.log(`splash ${d}  ${W}x${H}`);
  }
}

// 自适应图标底色：模板给的是 #FFFFFF，白图案配白底等于什么都看不见
function writeBackgroundColor() {
  const p = path.join(RES, 'values/ic_launcher_background.xml');
  fs.writeFileSync(p,
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<resources>\n' +
    '    <color name="ic_launcher_background">#5B5BD6</color>\n' +
    '</resources>\n');
  console.log('ic_launcher_background -> #5B5BD6');
}

writeMipmaps();
writeSplash();
writeBackgroundColor();
