// 图标预览：把几档真实尺寸并排铺开，分别放在浅色和深色底上，
// 用来判断小尺寸下白线会不会糊、渐变在缩略图里还看得出金属感吗。
// 用法: node tools/icon-preview.cjs
const fs = require('fs');
const path = require('path');
const { renderRGBA, encodePng } = require('./make-icons.cjs');

const SIZES = [48, 64, 72, 96, 120, 144, 192, 256];
const PAD = 16;

// 三种底色：浅色壁纸、深色壁纸、中间灰（最考验对比度）
const BGS = [
  ['浅底 #f2f2f7', [0xf2, 0xf2, 0xf7]],
  ['深底 #111114', [0x11, 0x11, 0x14]],
  ['中灰 #7a7a80', [0x7a, 0x7a, 0x80]],
];

const cellW = SIZES.reduce((a, s) => a + s + PAD, PAD);
const cellH = SIZES[SIZES.length - 1] + PAD * 2;
const W = cellW;
const H = cellH * BGS.length;

const buf = Buffer.alloc(W * H * 4);

BGS.forEach(([, bg], row) => {
  const oy0 = row * cellH;
  // 铺底色
  for (let y = 0; y < cellH; y++) {
    for (let x = 0; x < W; x++) {
      const i = ((oy0 + y) * W + x) * 4;
      buf[i] = bg[0]; buf[i + 1] = bg[1]; buf[i + 2] = bg[2]; buf[i + 3] = 255;
    }
  }
  let ox = PAD;
  for (const s of SIZES) {
    const art = renderRGBA(s, { bleed: false });
    const oy = oy0 + cellH - PAD - s; // 底对齐，小图和大图在同一基线上比白线粗细
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const j = (y * s + x) * 4;
        const a = art[j + 3] / 255;
        if (!a) continue;
        const i = ((oy + y) * W + ox + x) * 4;
        buf[i] = Math.round(art[j] * a + buf[i] * (1 - a));
        buf[i + 1] = Math.round(art[j + 1] * a + buf[i + 1] * (1 - a));
        buf[i + 2] = Math.round(art[j + 2] * a + buf[i + 2] * (1 - a));
      }
    }
    ox += s + PAD;
  }
});

const out = path.join(__dirname, 'icon-preview.png');
fs.writeFileSync(out, encodePng(W, H, buf));
console.log(`icon-preview.png  ${W}x${H}  尺寸: ${SIZES.join(' / ')}  px`);
