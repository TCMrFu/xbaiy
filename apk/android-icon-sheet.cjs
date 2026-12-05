// 把安卓 mipmap 里的真实产物拼成一张对照图，用肉眼确认各档图标没糊、没缺角。
// 用法: node apk/android-icon-sheet.cjs
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { encodePng } = require('../ledger/tools/make-icons.cjs');

const RES = path.join(__dirname, 'android/app/src/main/res');

function decodePng(buf) {
  let off = 8, W = 0, H = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { W = data.readUInt32BE(0); H = data.readUInt32BE(4); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = W * 4;
  const out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) raw.copy(out, y * stride, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
  return { W, H, px: out };
}

const DESTS = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
const KINDS = ['ic_launcher', 'ic_launcher_round', 'ic_launcher_foreground'];

// 每格统一 200px 画布：legacy/round 缩放到 120，前景按 1.25 倍关系显示
const CELL = 200;
const PAD = 12;
const W = CELL * KINDS.length;
const H = CELL * DESTS.length;
const buf = Buffer.alloc(W * H * 4);

// 棋盘格背景，透明处能看出来
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const c = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 0xe8 : 0xf6;
    const i = (y * W + x) * 4;
    buf[i] = buf[i + 1] = buf[i + 2] = c; buf[i + 3] = 255;
  }
}

const blit = (src, ox, oy, target) => {
  for (let y = 0; y < src.H; y++) {
    for (let x = 0; x < src.W; x++) {
      const j = (y * src.W + x) * 4;
      const a = src.px[j + 3] / 255;
      if (!a) continue;
      const tx = ox + x, ty = oy + y;
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const i = (ty * W + tx) * 4;
      buf[i] = Math.round(src.px[j] * a + buf[i] * (1 - a));
      buf[i + 1] = Math.round(src.px[j + 1] * a + buf[i + 1] * (1 - a));
      buf[i + 2] = Math.round(src.px[j + 2] * a + buf[i + 2] * (1 - a));
    }
  }
};

DESTS.forEach((d, row) => {
  KINDS.forEach((k, col) => {
    const p = path.join(RES, `mipmap-${d}`, `${k}.png`);
    if (!fs.existsSync(p)) return;
    const img = decodePng(fs.readFileSync(p));
    // 前景层真实尺寸是 108dp 满幅，视觉上图案只占中间 72dp，实际显示会缩到 1/1.5
    const target = k === 'ic_launcher_foreground' ? Math.round(CELL * 0.72) : Math.round(CELL * 0.6);
    const scale = target / img.W;
    // 最近邻缩放太糙，这里按目标尺寸重采样（面积平均）。
    // 注意 upscale 时 step < 1，同一个源像素会被多格命中，
    // 起止边界必须向外取整再加 1，否则会出现空格算出 NaN、拼图上露出网点。
    const outW = Math.max(1, Math.round(img.W * scale));
    const scaled = Buffer.alloc(outW * outW * 4);
    const step = img.W / outW;
    for (let y = 0; y < outW; y++) {
      for (let x = 0; x < outW; x++) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        const sy0 = Math.floor(y * step);
        const sy1 = Math.max(sy0 + 1, Math.min(img.H, Math.ceil((y + 1) * step)));
        const sx0 = Math.floor(x * step);
        const sx1 = Math.max(sx0 + 1, Math.min(img.W, Math.ceil((x + 1) * step)));
        for (let sy = sy0; sy < sy1; sy++) {
          for (let sx = sx0; sx < sx1; sx++) {
            const j = (sy * img.W + sx) * 4;
            const al = img.px[j + 3] / 255;
            r += img.px[j] * al; g += img.px[j + 1] * al; b += img.px[j + 2] * al;
            a += al; n++;
          }
        }
        const i = (y * outW + x) * 4;
        if (!a || !n) { scaled[i + 3] = 0; continue; }
        scaled[i] = Math.round(r / a); scaled[i + 1] = Math.round(g / a); scaled[i + 2] = Math.round(b / a);
        scaled[i + 3] = Math.round((a / n) * 255);
      }
    }
    const ox = col * CELL + Math.round((CELL - outW) / 2);
    const oy = row * CELL + Math.round((CELL - outW) / 2);
    blit({ W: outW, H: outW, px: scaled }, ox, oy);
  });
});

const out = path.join(__dirname, 'android-icon-sheet.png');
fs.writeFileSync(out, encodePng(W, H, buf));
console.log(`android-icon-sheet.png  ${W}x${H}`);
console.log('列：ic_launcher / ic_launcher_round / ic_launcher_foreground');
console.log('行：mdpi / hdpi / xhdpi / xxhdpi / xxxhdpi');
console.log('棋盘格＝透明区。foreground 应只有白色图案、无底色。');
