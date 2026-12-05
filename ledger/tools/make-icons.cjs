// 把 icon.svg 的几何按 SDF 光栅化成 PNG，无第三方依赖。
// 用法: node tools/make-icons.cjs
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// ---- PNG 编码 ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

const crc32 = buf => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};

const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

const encodePng = (w, h, rgba) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    const off = y * (w * 4 + 1);
    raw[off] = 0; // filter: none
    rgba.copy(raw, off + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

// ---- 几何（坐标系与 icon.svg 的 viewBox 0 0 64 64 一致）----
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
};

// ---- 金属灰底色 ----
// 金属感和塑料感的差别不在色相，而在「纵向亮度怎么分布」：
// 塑料是匀速线性渐变；金属表面反射天光，顶部会压出一道「窄而亮」的高光带，
// 之后迅速沉下去；最底部因为地面反射再微微回提。
// 所以关键在第 1→2→3 个色标：0.08 处那道 #c4cad2 的窄带，才是金属的来源。
// 另一个硬约束是白色图案：卡片上边框落在 y≈20.5/64=32%，那里必须已经够暗，
// 否则白细线在亮银上会「发虚」（对比度掉到 3:1 以下）。第 4 个色标就是压这个点的。
const BG_STOPS = [
  [0.00, [0x9a, 0xa2, 0xac]],
  [0.08, [0xc4, 0xca, 0xd2]], // 窄高光带：金属感的全部来源
  [0.16, [0x7d, 0x85, 0x90]],
  [0.34, [0x5a, 0x62, 0x6c]], // ← 白图案上边框所在，白对比约 5.5:1
  [0.70, [0x47, 0x4e, 0x57]],
  [0.92, [0x3d, 0x43, 0x4b]],
  [1.00, [0x35, 0x3a, 0x42]], // 底：地面反射略回提
];
const BG_MID = BG_STOPS[3][1]; // 纯色兜底用（无渐变的场景：旧 ROM、values 里的 color）

// 在色标之间线性插值。分离出来是因为启动图也按它算，两边不能各写一套。
const gradientAt = (stops, y, h) => {
  const t = Math.min(1, Math.max(0, y / h));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      return [0, 1, 2].map(j => Math.round(c0[j] + (c1[j] - c0[j]) * k));
    }
  }
  return stops[stops.length - 1][1].slice();
};

const BG = BG_MID;
const FG = [0xff, 0xff, 0xff];
const STROKE = 1.7; // 3.4 的一半，与 icon.svg 的 stroke-width 对应

const bgAt = y => gradientAt(BG_STOPS, y, 64);

// 返回该点的不透明度/颜色 [r,g,b,a]，a ∈ [0,1]
const shade = (x, y, opts) => {
  // 内部图案按安全区收缩
  const ax = (x - 32) / opts.artScale + 32;
  const ay = (y - 32) / opts.artScale + 32;

  const card = Math.abs(sdRoundRect(ax, ay, 32, 32.5, 18, 12, 4.5)) <= STROKE;
  const stripe = Math.abs(ay - 27.2) <= STROKE && ax >= 14 - STROKE && ax <= 50 + STROKE;
  // 芯片是实心填充（SD 负值在内部），比圆点更像一张卡
  const chip = sdRoundRect(ax, ay, 21.6, 37.4, 2.3, 1.7, 0.7) <= 0;
  const fg = card || stripe || chip;

  // 自适应图标的前景层：只要白色图案，底色交给系统合成
  if (opts.foreground) return fg ? [FG[0], FG[1], FG[2], 1] : [0, 0, 0, 0];

  // 外层底色：圆形版裁正圆，maskable 铺满整块，普通版保留圆角透明出血
  const bgA = opts.round
    ? (Math.hypot(x - 32, y - 32) <= 32 ? 1 : 0)
    : opts.bleed
      ? 1
      : sdRoundRect(x, y, 32, 32, 32, 32, 15) <= 0 ? 1 : 0;
  if (bgA === 0) return [0, 0, 0, 0];

  if (fg) return [FG[0], FG[1], FG[2], bgA];
  const bg = bgAt(y);
  return [bg[0], bg[1], bg[2], bgA];
};

const renderRGBA = (size, opts = {}) => {
  const o = { bleed: false, artScale: 1, ...opts };
  const S = 4; // 每像素 4x4 子采样抗锯齿
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = ((px + (sx + 0.5) / S) / size) * 64;
          const y = ((py + (sy + 0.5) / S) / size) * 64;
          const c = shade(x, y, o);
          r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
        }
      }
      const n = S * S;
      const i = (py * size + px) * 4;
      if (a === 0) {
        buf[i] = buf[i + 1] = buf[i + 2] = buf[i + 3] = 0;
      } else {
        // 颜色按 alpha 加权平均，alpha 取平均
        buf[i] = Math.round(r / a);
        buf[i + 1] = Math.round(g / a);
        buf[i + 2] = Math.round(b / a);
        buf[i + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return buf;
};

const render = (size, opts) => encodePng(size, size, renderRGBA(size, opts));

module.exports = { render, renderRGBA, encodePng, BG_STOPS, BG_MID, gradientAt };

if (require.main === module) {
  const dir = path.join(__dirname, '..');
  const targets = [
    { file: 'icon-192.png', size: 192, opts: {} },
    { file: 'icon-256.png', size: 256, opts: {} }, // Windows 桌面快捷方式 / 任务栏按 256 取图
    { file: 'icon-512.png', size: 512, opts: {} },
    { file: 'icon-maskable-512.png', size: 512, opts: { bleed: true, artScale: 0.78 } },
    { file: 'apple-touch-icon.png', size: 180, opts: { bleed: true, artScale: 0.82 } },
  ];

  for (const t of targets) {
    const png = render(t.size, t.opts);
    fs.writeFileSync(path.join(dir, t.file), png);
    console.log(`${t.file}  ${t.size}x${t.size}  ${(png.length / 1024).toFixed(1)} KB`);
  }
}
