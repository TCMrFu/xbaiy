// 安卓图标实际产物检查：把 mipmap 里各档真实 PNG 抠出来看，
// 顺便核对面性（自适应前景是否只有白图案 + 透明底）。
// 用法: node apk/inspect-android-icons.cjs
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RES = path.join(__dirname, 'android/app/src/main/res');

// 解 PNG（只支持本仓库产出的 8bit RGBA、filter 0）
function decodePng(buf) {
  let off = 8;
  let W = 0, H = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      W = data.readUInt32BE(0);
      H = data.readUInt32BE(4);
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = W * 4;
  const out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    const f = raw[y * (stride + 1)];
    if (f !== 0) throw new Error(`不支持的 filter=${f}（本仓库产出都是 0）`);
    raw.copy(out, y * stride, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
  }
  return { W, H, px: out };
}

const stat = (W, H, px) => {
  let opaque = 0, transparent = 0, white = 0;
  let rMin = 255, rMax = 0;
  for (let i = 0; i < W * H; i++) {
    const a = px[i * 4 + 3];
    if (a === 0) { transparent++; continue; }
    opaque++;
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    if (r > 240 && g > 240 && b > 240) white++;
    else { if (r < rMin) rMin = r; if (r > rMax) rMax = r; }
  }
  return { opaque, transparent, white, rMin, rMax, total: W * H };
};

const DENS = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
console.log('文件                                 尺寸        不透明   透明白  白占比  底色R范围');
for (const d of DENS) {
  for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
    const p = path.join(RES, `mipmap-${d}`, f);
    if (!fs.existsSync(p)) continue;
    const { W, H, px } = decodePng(fs.readFileSync(p));
    const s = stat(W, H, px);
    const label = `mipmap-${d}/${f}`;
    console.log(
      label.padEnd(36) +
      `${String(W).padStart(4)}x${String(H).padEnd(5)} ` +
      String(s.opaque).padStart(7) + ' ' +
      String(s.transparent).padStart(7) + ' ' +
      (s.white / s.opaque * 100).toFixed(0).padStart(5) + '%  ' +
      `${s.rMin}-${s.rMax}`
    );
  }
}
console.log();
console.log('判据（实测确认过的值，改动几何后要重新对一遍）：');
console.log('  - legacy / round：不透明占比 100%（满幅）/ 约 80%（正圆外切），白占比 5-9%');
console.log('    —— 白占比不高是因为卡片是 3.4/64 的描边，且 artScale 0.84 又把面积缩到 0.7 倍');
console.log('  - foreground：白占比 100%（只有图案、无底色），非白像素数应为 0');
