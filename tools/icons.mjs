// Custom PocketOMR icon: exam-ink-green backdrop, cream answer strip, 4 corner targets, green/red checkmarks & radar corners.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';

function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([number(data.length), input, number(crc32(input))]);
}

function insideRoundRect(px, py, x, y, w, h, r) {
  const cx = Math.max(x + r, Math.min(x + w - r, px));
  const cy = Math.max(y + r, Math.min(y + h - r, py));
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

function sampleColor(u, v) {
  const bg = 0x225444;
  const cream = 0xf7f4ec;
  const ink = 0x24302a;
  const ok = 0x218a55;
  const bad = 0xc9423e;
  const dim = 0xc4c0b4;
  const radar = 0xdff0e6;

  // Soft radar L-brackets in the corners
  const bracket = (x, y) => {
    const t = 0.042, len = 0.14, m = 0.13;
    const inLeft = x >= m && x <= m + t;
    const inRight = x >= 1 - m - t && x <= 1 - m;
    const inTop = y >= m && y <= m + t;
    const inBot = y >= 1 - m - t && y <= 1 - m;
    const spanX = (x >= m && x <= m + len) || (x >= 1 - m - len && x <= 1 - m);
    const spanY = (y >= m && y <= m + len) || (y >= 1 - m - len && y <= 1 - m);
    return ((inLeft || inRight) && spanY) || ((inTop || inBot) && spanX);
  };
  if (bracket(u, v)) return radar;

  // Horizontal mini answer-strip card
  const cx0 = 0.14, cy0 = 0.30, cw = 0.72, ch = 0.40;
  if (!insideRoundRect(u, v, cx0, cy0, cw, ch, 0.04)) return bg;

  // 4 mini corner finder targets inside strip
  const targets = [
    [cx0 + 0.085, cy0 + 0.085],
    [cx0 + cw - 0.085, cy0 + 0.085],
    [cx0 + 0.085, cy0 + ch - 0.085],
    [cx0 + cw - 0.085, cy0 + ch - 0.085]
  ];
  for (const [tx, ty] of targets) {
    const dx = Math.abs(u - tx), dy = Math.abs(v - ty);
    const d = Math.max(dx, dy);
    if (d <= 0.048) {
      if (d <= 0.017) return ink;
      if (d <= 0.032) return cream;
      return ink;
    }
  }

  // 3 bubble columns (simulating graded choices!)
  const cols = [0.36, 0.50, 0.64];
  const rows = [0.41, 0.50, 0.59];
  const filled = { '0,0': ok, '1,1': ok, '2,0': bad, '2,2': ok };
  for (let c = 0; c < cols.length; c++) {
    for (let r = 0; r < rows.length; r++) {
      const dist = Math.hypot(u - cols[c], v - rows[r]);
      const key = c + ',' + r;
      if (filled[key]) {
        if (dist <= 0.032) return filled[key];
      } else {
        if (dist <= 0.032 && dist >= 0.020) return dim;
      }
    }
  }

  // Small horizontal laser scan line across strip
  if (Math.abs(v - 0.50) < 0.008 && u > cx0 + 0.02 && u < cx0 + cw - 0.02) return 0x39b575;

  return cream;
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const target = 'icons/app-' + n + '.png';
  if (existsSync(target) && !process.argv.includes('--force')) continue;
  const data = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      data.writeUIntBE(sampleColor((x + 0.5) / n, (y + 0.5) / n), y * (n * 3 + 1) + 1 + x * 3, 3);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([number(n), number(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync(target, png);
}
console.log('Icons ready');
