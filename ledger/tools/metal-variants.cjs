// 金属灰备选方案对比：同一套几何，只换底色渐变，看哪种最像金属。
// 用法: node tools/metal-variants.cjs
const fs = require('fs');
const path = require('path');

const SDF = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};

const STROKE = 1.7;

// 与 make-icons.cjs 完全一致的前景几何
const fgAt = (x, y) => {
  const card = Math.abs(SDF(x, y, 32, 32.5, 18, 12, 4.5)) <= STROKE;
  const stripe = Math.abs(y - 27.2) <= STROKE && x >= 14 - STROKE && x <= 50 + STROKE;
  const chip = SDF(x, y, 21.6, 37.4, 2.3, 1.7, 0.7) <= 0;
  return card || stripe || chip;
};

const lerpStops = (stops, t) => {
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

const VARIANTS = [
  {
    name: 'A 当前（平滑六段）',
    stops: [
      [0.00, [0xad, 0xb4, 0xbd]], [0.18, [0x84, 0x8c, 0x96]],
      [0.36, [0x62, 0x6a, 0x74]], [0.64, [0x4e, 0x55, 0x5e]],
      [0.88, [0x41, 0x47, 0x4f]], [1.00, [0x39, 0x3f, 0x47]],
    ],
  },
  {
    name: 'B 窄高光带（宝丽来金属）',
    stops: [
      [0.00, [0x9a, 0xa2, 0xac]], [0.08, [0xc4, 0xca, 0xd2]],
      [0.16, [0x7d, 0x85, 0x90]], [0.34, [0x5a, 0x62, 0x6c]],
      [0.70, [0x47, 0x4e, 0x57]], [0.92, [0x3d, 0x43, 0x4b]],
      [1.00, [0x35, 0x3a, 0x42]],
    ],
  },
  {
    name: 'C 高对比深灰（枪灰）',
    stops: [
      [0.00, [0xb8, 0xbf, 0xc8]], [0.12, [0x8e, 0x96, 0xa1]],
      [0.30, [0x53, 0x5b, 0x65]], [0.55, [0x3c, 0x42, 0x4a]],
      [0.85, [0x2c, 0x31, 0x38]], [1.00, [0x26, 0x2b, 0x31]],
    ],
  },
  {
    name: 'D 钛灰（轻微冷调）',
    stops: [
      [0.00, [0xb5, 0xb9, 0xbe]], [0.15, [0x92, 0x97, 0x9e]],
      [0.32, [0x6b, 0x71, 0x78]], [0.58, [0x55, 0x5a, 0x61]],
      [0.86, [0x46, 0x4b, 0x51]], [1.00, [0x3e, 0x43, 0x49]],
    ],
  },
];

const crcTable = (() => {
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
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const encodePng = (w, h, rgba) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    const off = y * (w * 4 + 1);
    raw[off] = 0;
    rgba.copy(raw, off + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', require('zlib').deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

const SIZE = 192;
const S = 4;
const PAD = 24;
const LABEL_H = 30;

const render = stops => {
  const buf = Buffer.alloc(SIZE * SIZE * 4);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = ((px + (sx + 0.5) / S) / SIZE) * 64;
          const y = ((py + (sy + 0.5) / S) / SIZE) * 64;
          const inside = SDF(x, y, 32, 32, 32, 32, 15) <= 0;
          if (!inside) continue;
          let c;
          if (fgAt(x, y)) c = [255, 255, 255];
          else c = lerpStops(stops, y / 64);
          r += c[0]; g += c[1]; b += c[2]; a += 1;
        }
      }
      const n = S * S;
      const i = (py * SIZE + px) * 4;
      if (a === 0) { buf[i] = buf[i + 1] = buf[i + 2] = buf[i + 3] = 0; }
      else {
        buf[i] = Math.round(r / a); buf[i + 1] = Math.round(g / a);
        buf[i + 2] = Math.round(b / a); buf[i + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return buf;
};

// 拼图：每个变体一行，浅底/深底各一列
const cellW = SIZE + PAD * 2;
const W = cellW * 2;
const H = (SIZE + PAD + LABEL_H) * VARIANTS.length + PAD;
const out = Buffer.alloc(W * H * 4);

const fillRect = (x0, y0, w, h, c) => {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = (y * W + x) * 4;
      out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
    }
  }
};

fillRect(0, 0, W, H, [0xf2, 0xf2, 0xf7]);
fillRect(cellW, 0, cellW, H, [0x11, 0x11, 0x14]);

VARIANTS.forEach((v, row) => {
  const oy = PAD + row * (SIZE + PAD + LABEL_H);
  const art = render(v.stops);
  [0, 1].forEach(col => {
    const ox = col * cellW + PAD;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const j = (y * SIZE + x) * 4;
        const a = art[j + 3] / 255;
        if (!a) continue;
        const i = ((oy + y) * W + ox + x) * 4;
        out[i] = Math.round(art[j] * a + out[i] * (1 - a));
        out[i + 1] = Math.round(art[j + 1] * a + out[i + 1] * (1 - a));
        out[i + 2] = Math.round(art[j + 2] * a + out[i + 2] * (1 - a));
      }
    }
    // 顶部与底部的实测色，方便直接读数
    const topIdx = (oy * W + ox + 96) * 4;
    const botIdx = ((oy + SIZE - 20) * W + ox + 96) * 4;
    const hex = i => '#' + [out[i], out[i + 1], out[i + 2]].map(n => n.toString(16).padStart(2, '0')).join('');
    console.log(`${v.name}  [${col ? '深底' : '浅底'}] 顶${hex(topIdx)} 底${hex(botIdx)}`);
  });
});

fs.writeFileSync(path.join(__dirname, 'metal-variants.png'), encodePng(W, H, out));
console.log(`\nmetal-variants.png  ${W}x${H}  （左列浅底 / 右列深底，自上而下 A B C D）`);
