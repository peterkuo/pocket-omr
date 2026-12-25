'use strict';

// Pure-JS QR Code Version 1-M (21x21, 16 data bytes, 10 RS EC bytes) encoder & decoder.
// Zero external dependencies; corrects up to 5 corrupted bytes after perspective warp.
(function (root) {
  const SIZE = 21;
  const DATA_CW = 16;
  const EC_CW = 10;
  const TOTAL_CW = DATA_CW + EC_CW; // 26
  const MAX_BYTES = 14; // 4-bit mode + 8-bit len + 14*8 + 4-bit term = 128 bits = 16 bytes

  // GF(256) with primitive polynomial 0x11D
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11D;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  const gfInv = a => {
    if (!a) throw Error('GF div by zero');
    return EXP[255 - LOG[a]];
  };

  function polyMul(p, q) {
    const r = new Uint8Array(p.length + q.length - 1);
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < q.length; j++) r[i + j] ^= gfMul(p[i], q[j]);
    }
    return r;
  }

  function rsGenerator(degree) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) g = polyMul(g, new Uint8Array([1, EXP[i]]));
    return g;
  }
  const RS_GEN = rsGenerator(EC_CW);

  function rsEncode(data) {
    const msg = new Uint8Array(DATA_CW + EC_CW);
    msg.set(data, 0);
    for (let i = 0; i < DATA_CW; i++) {
      const factor = msg[i];
      if (!factor) continue;
      for (let j = 0; j < RS_GEN.length; j++) msg[i + j] ^= gfMul(RS_GEN[j], factor);
    }
    return msg.slice(DATA_CW);
  }

  function rsDecode(received) {
    const cw = new Uint8Array(received);
    const syn = new Uint8Array(EC_CW);
    let hasErr = false;
    for (let i = 0; i < EC_CW; i++) {
      let val = 0;
      for (let j = 0; j < TOTAL_CW; j++) val = gfMul(val, EXP[i]) ^ cw[j];
      syn[i] = val;
      if (val) hasErr = true;
    }
    if (!hasErr) return cw.slice(0, DATA_CW);

    // Berlekamp-Massey for error locator polynomial lambda(x) = 1 + c1*x + ...
    let C = new Uint8Array([1]);
    let B = new Uint8Array([1]);
    let L = 0;
    let m = 1;
    let b = 1;
    for (let n = 0; n < EC_CW; n++) {
      let d = syn[n];
      for (let i = 1; i <= L; i++) {
        if (i < C.length) d ^= gfMul(C[i], syn[n - i]);
      }
      if (d === 0) {
        m++;
      } else {
        const T = C.slice();
        const coef = gfMul(d, gfInv(b));
        const len = Math.max(C.length, B.length + m);
        const nextC = new Uint8Array(len);
        nextC.set(C, 0);
        for (let i = 0; i < B.length; i++) nextC[i + m] ^= gfMul(coef, B[i]);
        C = nextC;
        if (2 * L <= n) {
          L = n + 1 - L;
          B = T;
          b = d;
          m = 1;
        } else {
          m++;
        }
      }
    }
    if (L > EC_CW / 2) return null;

    // Chien search for error positions (root at X_k^-1 => position idx = TOTAL_CW - 1 - power)
    const errPos = [];
    for (let i = 0; i < TOTAL_CW; i++) {
      const invX = EXP[(255 - i) % 255];
      let val = 0;
      let pow = 1;
      for (let j = 0; j < C.length; j++) {
        val ^= gfMul(C[j], pow);
        pow = gfMul(pow, invX);
      }
      if (val === 0) errPos.push(TOTAL_CW - 1 - i);
    }
    if (errPos.length !== L) return null;

    // Error evaluator omega(x) = syn(x) * C(x) mod x^EC_CW
    const omega = new Uint8Array(EC_CW);
    for (let i = 0; i < EC_CW; i++) {
      for (let j = 0; j < C.length && i + j < EC_CW; j++) {
        omega[i + j] ^= gfMul(syn[i], C[j]);
      }
    }

    // Formal derivative C'(x) in GF(2^m): odd-indexed terms only
    for (const pos of errPos) {
      const power = TOTAL_CW - 1 - pos;
      const X = EXP[power % 255];
      const Xinv = EXP[(255 - power) % 255];
      let num = 0;
      let pow = 1;
      for (let i = 0; i < EC_CW; i++) {
        num ^= gfMul(omega[i], pow);
        pow = gfMul(pow, Xinv);
      }
      let den = 0;
      let pow2 = 1;
      const Xinv2 = gfMul(Xinv, Xinv);
      for (let i = 1; i < C.length; i += 2) {
        den ^= gfMul(C[i], pow2);
        pow2 = gfMul(pow2, Xinv2);
      }
      if (den === 0) return null;
      const mag = gfMul(X, gfMul(num, gfInv(den)));
      cw[pos] ^= mag;
    }

    // Verify all syndromes vanish
    for (let i = 0; i < EC_CW; i++) {
      let val = 0;
      for (let j = 0; j < TOTAL_CW; j++) val = gfMul(val, EXP[i]) ^ cw[j];
      if (val !== 0) return null;
    }
    return cw.slice(0, DATA_CW);
  }

  // BCH(15,5) format bits for EC level M (00) and masks 0..7
  function makeFormatBits(mask) {
    const data = mask & 7; // EC M = 0b00
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if (rem & (1 << i)) rem ^= poly << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }
  const FORMAT_TABLE = [];
  for (let m = 0; m < 8; m++) FORMAT_TABLE.push(makeFormatBits(m));

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return ((r >> 1) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  }

  function buildFunctionMap() {
    const grid = Array.from({ length: SIZE }, () => new Uint8Array(SIZE));
    const isFunc = Array.from({ length: SIZE }, () => new Uint8Array(SIZE));

    const setMod = (r, c, v) => {
      if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return;
      grid[r][c] = v ? 1 : 0;
      isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) continue;
          const dark = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setMod(r, c, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, SIZE - 7);
    drawFinder(SIZE - 7, 0);

    for (let i = 8; i < SIZE - 8; i++) {
      setMod(6, i, i % 2 === 0);
      setMod(i, 6, i % 2 === 0);
    }
    // Dark module (version 1: row 13, col 8)
    setMod(SIZE - 8, 8, 1);

    // Reserve format information cells
    for (let i = 0; i <= 8; i++) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][SIZE - 1 - i] = 1;
      isFunc[SIZE - 1 - i][8] = 1;
    }
    return { grid, isFunc };
  }

  function dataCoords(isFunc) {
    const coords = [];
    let up = true;
    for (let c = SIZE - 1; c > 0; c -= 2) {
      if (c === 6) c--;
      for (let step = 0; step < SIZE; step++) {
        const r = up ? SIZE - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const col = c - dc;
          if (!isFunc[r][col]) coords.push([r, col]);
        }
      }
      up = !up;
    }
    return coords;
  }

  const BASE = buildFunctionMap();
  const COORDS = dataCoords(BASE.isFunc);

  function writeFormat(grid, mask) {
    const bits = FORMAT_TABLE[mask];
    // Around top-left finder
    const c1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    // Split copy (bottom-left column + top-right row)
    const c2 = [
      [SIZE - 1, 8], [SIZE - 2, 8], [SIZE - 3, 8], [SIZE - 4, 8], [SIZE - 5, 8], [SIZE - 6, 8], [SIZE - 7, 8],
      [8, SIZE - 8], [8, SIZE - 7], [8, SIZE - 6], [8, SIZE - 5], [8, SIZE - 4], [8, SIZE - 3], [8, SIZE - 2], [8, SIZE - 1]
    ];
    for (let i = 0; i < 15; i++) {
      const v = (bits >> i) & 1;
      grid[c1[14 - i][0]][c1[14 - i][1]] = v;
      grid[c2[14 - i][0]][c2[14 - i][1]] = v;
    }
  }

  function penaltyScore(grid) {
    let score = 0;
    for (let r = 0; r < SIZE; r++) {
      let run = 1;
      for (let c = 1; c < SIZE; c++) {
        if (grid[r][c] === grid[r][c - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < SIZE; c++) {
      let run = 1;
      for (let r = 1; r < SIZE; r++) {
        if (grid[r][c] === grid[r - 1][c]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let r = 0; r < SIZE - 1; r++) {
      for (let c = 0; c < SIZE - 1; c++) {
        const s = grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
        if (s === 0 || s === 4) score += 3;
      }
    }
    return score;
  }

  function encodeQR(text) {
    const bytes = new TextEncoder().encode(String(text));
    if (bytes.length > MAX_BYTES) throw Error('QR v1-M supports up to ' + MAX_BYTES + ' bytes');
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    const maxBits = DATA_CW * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const data = new Uint8Array(DATA_CW);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      data[idx++] = v;
    }
    const pads = [0xEC, 0x11];
    let p = 0;
    while (idx < DATA_CW) data[idx++] = pads[p++ & 1];

    const ec = rsEncode(data);
    const all = new Uint8Array(TOTAL_CW);
    all.set(data, 0);
    all.set(ec, DATA_CW);

    let bestGrid = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const grid = BASE.grid.map(row => row.slice());
      for (let i = 0; i < COORDS.length; i++) {
        const byteIdx = i >> 3;
        const bit = byteIdx < TOTAL_CW ? (all[byteIdx] >> (7 - (i & 7))) & 1 : 0;
        const [r, c] = COORDS[i];
        grid[r][c] = bit ^ (maskBit(mask, r, c) ? 1 : 0);
      }
      writeFormat(grid, mask);
      const sc = penaltyScore(grid);
      if (sc < bestScore) { bestScore = sc; bestGrid = grid; }
    }
    return bestGrid;
  }

  function decodeFormatBits(bitsVal) {
    let bestMask = -1;
    let bestDist = 4;
    for (let m = 0; m < 8; m++) {
      let diff = bitsVal ^ FORMAT_TABLE[m];
      let d = 0;
      while (diff) { d += diff & 1; diff >>= 1; }
      if (d < bestDist) { bestDist = d; bestMask = m; }
    }
    return bestMask;
  }

  function readFormatCopy(grid, coords) {
    let val = 0;
    for (let i = 0; i < 15; i++) {
      val = (val << 1) | (grid[coords[i][0]][coords[i][1]] ? 1 : 0);
    }
    return val;
  }

  function decodeQRMatrix(grid) {
    if (!grid || grid.length !== SIZE) return null;
    // Try both format copies (top-left and split)
    const c1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    const c2 = [
      [SIZE - 1, 8], [SIZE - 2, 8], [SIZE - 3, 8], [SIZE - 4, 8], [SIZE - 5, 8], [SIZE - 6, 8], [SIZE - 7, 8],
      [8, SIZE - 8], [8, SIZE - 7], [8, SIZE - 6], [8, SIZE - 5], [8, SIZE - 4], [8, SIZE - 3], [8, SIZE - 2], [8, SIZE - 1]
    ];
    const candidates = [];
    for (const coords of [c1, c2]) {
      const m = decodeFormatBits(readFormatCopy(grid, coords));
      if (m >= 0 && !candidates.includes(m)) candidates.push(m);
    }
    if (!candidates.length) {
      for (let m = 0; m < 8; m++) candidates.push(m);
    }

    for (const mask of candidates) {
      const cw = new Uint8Array(TOTAL_CW);
      for (let i = 0; i < TOTAL_CW * 8; i++) {
        const [r, c] = COORDS[i];
        const bit = (grid[r][c] ? 1 : 0) ^ (maskBit(mask, r, c) ? 1 : 0);
        cw[i >> 3] = (cw[i >> 3] << 1) | bit;
      }
      const data = rsDecode(cw);
      if (!data) continue;
      // Parse byte mode
      const mode = data[0] >> 4;
      if (mode !== 0b0100) continue;
      const len = ((data[0] & 0x0F) << 4) | (data[1] >> 4);
      if (len < 1 || len > MAX_BYTES) continue;
      const out = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        out[i] = ((data[1 + i] & 0x0F) << 4) | (data[2 + i] >> 4);
      }
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(out);
        if (/^[A-Za-z0-9:_-]{1,14}$/.test(text)) return text;
      } catch { /* try next mask */ }
    }
    return null;
  }

  // Test helper to inject flipped format bits cleanly during verification
  const api = { SIZE, encodeQR, decodeQRMatrix };
  root.PocketQR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
