'use strict';

// Pure-JS deterministic OMR engine for PocketOMR answer strips (196 x 34 mm).
// Single source of truth for canonical geometry, integral-image adaptive binarization,
// 4-corner target detection, DLT Homography warp, Seat QR decode, and relative darkness grading.
(function (root) {
  const STRIP_W_MM = 196;
  const STRIP_H_MM = 34;
  const PX_PER_MM = 5;
  const WARP_W = STRIP_W_MM * PX_PER_MM; // 980
  const WARP_H = STRIP_H_MM * PX_PER_MM; // 170

  // 4 outer concentric finder targets (1:1:3:1:1 square pattern, 8.4 x 8.4 mm)
  const TARGET_SIZE_MM = 8.4;
  const TARGETS_MM = [
    { x: 6.0, y: 6.0 },   // TL
    { x: 190.0, y: 6.0 }, // TR
    { x: 190.0, y: 28.0 },// BR
    { x: 6.0, y: 28.0 }   // BL
  ];

  // Genuine QR v1-M (21x21 modules) placed strictly inside the TL-TR-BR-BL quad
  const QR_BOX_MM = { x: 14.0, y: 8.2, size: 17.6 }; // 0.838 mm/module
  const SEAT_LABEL_MM = { x: 38.2, y: 18.8 };
  const CHOICES = ['A', 'B', 'C', 'D'];

  // Single source of truth for bubble coordinates (in mm on 196 x 34 strip).
  // Labels A/B/C/D sit outside the bubble so bubble interior stays pure white when blank.
  function getBubbleLayout(numQ) {
    const qCount = [5, 10, 15, 20].includes(numQ) ? numQ : 10;
    const questions = [];
    if (qCount <= 10) {
      // 1-row vertical column layout: big comfortable bubbles (d = 3.7 mm)
      const areaX = 48.0;
      const areaW = 133.0;
      const stepX = qCount === 5 ? 24.0 : areaW / qCount;
      const startX = qCount === 5 ? areaX + (areaW - stepX * 5) / 2 + stepX / 2 : areaX + stepX / 2;
      const rowYs = [10.6, 15.8, 21.0, 26.2];
      const r = 1.85;
      const labelPos = rowYs.map(y => ({ x: startX - Math.min(stepX * 0.56, 7.2), y }));
      for (let q = 0; q < qCount; q++) {
        const cx = startX + q * stepX;
        questions.push({
          index: q,
          label: String(q + 1),
          headerX: cx,
          headerY: 7.0,
          bubbles: rowYs.map((cy, c) => ({ choice: c, x: cx, y: cy, r }))
        });
      }
      return { numQ: qCount, mode: 'vertical', r, questions, choiceAxisLabels: labelPos };
    }
    // 2-row/4-group compact horizontal layout (5 questions per column-group)
    const groups = Math.ceil(qCount / 5); // 3 for 15Q, 4 for 20Q
    const areaX = 46.5;
    const areaW = 136.0;
    const groupW = areaW / 4;
    const rowYs = [9.5, 14.0, 18.5, 23.0, 27.5];
    const r = 1.62;
    const choiceOffsets = [6.8, 12.6, 18.4, 24.2];
    const groupOffset = groups === 3 ? (groupW * 0.5) : 0;
    const groupHeaders = [];
    for (let g = 0; g < groups; g++) {
      const gx = areaX + groupOffset + g * groupW + 1.8;
      groupHeaders.push({
        x: gx,
        y: 6.2,
        labels: choiceOffsets.map((dx, c) => ({ text: CHOICES[c], x: gx + dx, y: 6.2 }))
      });
      for (let row = 0; row < 5; row++) {
        const q = g * 5 + row;
        if (q >= qCount) break;
        const cy = rowYs[row];
        questions.push({
          index: q,
          label: String(q + 1),
          headerX: gx + 1.0,
          headerY: cy,
          bubbles: choiceOffsets.map((dx, c) => ({ choice: c, x: gx + dx, y: cy, r }))
        });
      }
    }
    return { numQ: qCount, mode: 'horizontal', r, questions, groupHeaders };
  }

  function toGrayscale(rgba, w, h) {
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return gray;
  }

  function buildIntegral(gray, w, h) {
    const stride = w + 1;
    const ii = new Uint32Array(stride * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const gRow = y * w;
      const iCur = (y + 1) * stride;
      const iPrev = y * stride;
      for (let x = 0; x < w; x++) {
        rowSum += gray[gRow + x];
        ii[iCur + x + 1] = ii[iPrev + x + 1] + rowSum;
      }
    }
    return ii;
  }

  function adaptiveBinarize(gray, w, h, ii, radius, offset) {
    const bin = new Uint8Array(w * h);
    const stride = w + 1;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h, y + radius + 1);
      const r0 = y0 * stride;
      const r1 = y1 * stride;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w, x + radius + 1);
        const sum = ii[r1 + x1] - ii[r0 + x1] - ii[r1 + x0] + ii[r0 + x0];
        const area = (y1 - y0) * (x1 - x0);
        bin[row + x] = gray[row + x] * area < (sum - offset * area) ? 1 : 0;
      }
    }
    return bin;
  }

  // Check if 5 consecutive run lengths [b0, w1, b2, w3, b4] match 1:1:3:1:1 finder ratio
  function matchRatio(r0, r1, r2, r3, r4) {
    const total = r0 + r1 + r2 + r3 + r4;
    if (total < 10) return false;
    const mod = total / 7;
    const tol = mod * 0.72;
    return (
      Math.abs(r0 - mod) < tol &&
      Math.abs(r1 - mod) < tol &&
      Math.abs(r2 - 3 * mod) < tol * 1.45 &&
      Math.abs(r3 - mod) < tol &&
      Math.abs(r4 - mod) < tol &&
      r0 >= 1 && r1 >= 1 && r2 >= 3 && r3 >= 1 && r4 >= 1
    );
  }

  function verifyVerticalRun(bin, w, h, cx, cy, expectedTotal) {
    const x = Math.round(cx);
    let y = Math.round(cy);
    if (x < 0 || x >= w || y < 0 || y >= h || !bin[y * w + x]) return null;
    let cTop = y;
    while (cTop >= 0 && bin[cTop * w + x]) cTop--;
    let cBot = y;
    while (cBot < h && bin[cBot * w + x]) cBot++;
    const r2 = cBot - cTop - 1;
    if (r2 < 2 || r2 > expectedTotal) return null;

    let p = cTop;
    while (p >= 0 && !bin[p * w + x]) p--;
    const r1 = cTop - p;
    let q = p;
    while (q >= 0 && bin[q * w + x]) q--;
    const r0 = p - q;

    p = cBot;
    while (p < h && !bin[p * w + x]) p++;
    const r3 = p - cBot;
    q = p;
    while (q < h && bin[q * w + x]) q++;
    const r4 = q - p;

    if (!matchRatio(r0, r1, r2, r3, r4)) return null;
    const vTotal = r0 + r1 + r2 + r3 + r4;
    if (vTotal < expectedTotal * 0.55 || vTotal > expectedTotal * 1.8) return null;
    return { cy: (cTop + 1 + cBot - 1) / 2, total: vTotal };
  }

  function detectFinders(bin, w, h) {
    const clusters = [];
    const step = h > 360 ? 2 : 1;

    function addHit(cx, cy, size) {
      for (const cl of clusters) {
        const d = Math.hypot(cl.x - cx, cl.y - cy);
        if (d < Math.max(cl.size, size) * 0.55) {
          const n = cl.count + 1;
          cl.x = (cl.x * cl.count + cx) / n;
          cl.y = (cl.y * cl.count + cy) / n;
          cl.size = (cl.size * cl.count + size) / n;
          cl.count = n;
          return;
        }
      }
      clusters.push({ x: cx, y: cy, size, count: 1 });
    }

    for (let y = 2; y < h - 2; y += step) {
      const row = y * w;
      const runs = [0, 0, 0, 0, 0];
      let state = 0; // 0:b0, 1:w1, 2:b2, 3:w3, 4:b4
      let inBlack = bin[row] === 1;
      let runStart = 0;
      if (!inBlack) state = -1;

      for (let x = 0; x <= w; x++) {
        const val = x < w ? bin[row + x] === 1 : !inBlack;
        if (val !== inBlack) {
          const len = x - runStart;
          if (state === -1) {
            if (val) { state = 0; runs[0] = 0; }
          } else {
            runs[state] = len;
            if (state === 4) {
              if (matchRatio(runs[0], runs[1], runs[2], runs[3], runs[4])) {
                const total = runs[0] + runs[1] + runs[2] + runs[3] + runs[4];
                const cx = x - runs[4] - runs[3] - runs[2] / 2;
                const v = verifyVerticalRun(bin, w, h, cx, y, total);
                if (v) addHit(cx, v.cy, (total + v.total) / 2);
              }
              runs[0] = runs[2];
              runs[1] = runs[3];
              runs[2] = runs[4];
              runs[3] = 0;
              runs[4] = 0;
              state = 3; // waiting for white3 end -> black4
            } else {
              state++;
            }
          }
          inBlack = val;
          runStart = x;
        }
      }
    }
    return clusters.filter(c => c.count >= 2 && c.size >= 10);
  }

  function orderQuadPoints(pts) {
    // Sort by centroid angle, then identify the long vs short edge to assign TL, TR, BR, BL
    let mx = 0, my = 0;
    for (const p of pts) { mx += p.x; my += p.y; }
    mx /= 4; my /= 4;
    const sorted = pts.slice().sort((a, b) => Math.atan2(a.y - my, a.x - mx) - Math.atan2(b.y - my, b.x - mx));
    // Measure edge lengths
    const d01 = Math.hypot(sorted[1].x - sorted[0].x, sorted[1].y - sorted[0].y);
    const d12 = Math.hypot(sorted[2].x - sorted[1].x, sorted[2].y - sorted[1].y);
    let ordered;
    // Choose orientation so 0->1 is a long edge (strip width)
    if (d01 >= d12) ordered = sorted;
    else ordered = [sorted[1], sorted[2], sorted[3], sorted[0]];

    // Normalize so 0->1 roughly points left-to-right (smallest sum or horizontal direction)
    if (ordered[0].x > ordered[1].x) {
      ordered = [ordered[2], ordered[3], ordered[0], ordered[1]];
    }
    // Check cross product to ensure clockwise (screen coords: +x right, +y down)
    const cross = (ordered[1].x - ordered[0].x) * (ordered[2].y - ordered[0].y) -
                  (ordered[1].y - ordered[0].y) * (ordered[2].x - ordered[0].x);
    if (cross < 0) ordered = [ordered[3], ordered[2], ordered[1], ordered[0]];
    return ordered;
  }

  function isConvexQuad(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-3) return false;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
    return true;
  }

  function quadArea(q) {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      s += a.x * b.y - b.x * a.y;
    }
    return Math.abs(s) / 2;
  }

  function pickStripCorners(finders, imgW, imgH) {
    if (finders.length < 4) return null;
    // Take top candidates by hit count + size (strip corners are larger than QR finders)
    const cands = finders
      .slice()
      .sort((a, b) => (b.size * Math.min(b.count, 8)) - (a.size * Math.min(a.count, 8)))
      .slice(0, 14);

    let best = null;
    let bestScore = -1;
    const minArea = imgW * imgH * 0.012;

    for (let i = 0; i < cands.length - 3; i++) {
      for (let j = i + 1; j < cands.length - 2; j++) {
        for (let k = j + 1; k < cands.length - 1; k++) {
          for (let l = k + 1; l < cands.length; l++) {
            const raw = [cands[i], cands[j], cands[k], cands[l]];
            // Sizes of 4 corners should be compatible under mild perspective
            const sizes = raw.map(p => p.size);
            const minS = Math.min(...sizes), maxS = Math.max(...sizes);
            if (minS / maxS < 0.48) continue;

            const q = orderQuadPoints(raw);
            if (!isConvexQuad(q)) continue;
            const area = quadArea(q);
            if (area < minArea) continue;

            const topLen = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
            const botLen = Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y);
            const rightLen = Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y);
            const leftLen = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
            const avgW = (topLen + botLen) / 2;
            const avgH = (leftLen + rightLen) / 2;
            if (avgH < 14 || avgW < 100) continue;

            // Opposite edges shouldn't warp impossibly wildly
            const wSym = Math.min(topLen, botLen) / Math.max(topLen, botLen);
            const hSym = Math.min(leftLen, rightLen) / Math.max(leftLen, rightLen);
            if (wSym < 0.55 || hSym < 0.50) continue;

            // Canonical center-to-center ratio is 184 / 22 ≈ 8.36
            const aspect = avgW / avgH;
            if (aspect < 4.2 || aspect > 15.5) continue;
            const targetRatio = (TARGETS_MM[1].x - TARGETS_MM[0].x) / (TARGETS_MM[3].y - TARGETS_MM[0].y);
            const ratioFit = Math.exp(-Math.pow(Math.log(aspect / targetRatio), 2) / 0.5);

            // Corner target physical ratio vs span: 8.4 / 184 ≈ 0.0457
            const avgTargetSize = (sizes[0] + sizes[1] + sizes[2] + sizes[3]) / 4;
            const relSize = avgTargetSize / avgW;
            if (relSize < 0.022 || relSize > 0.11) continue;

            const score = area * ratioFit * (0.6 + 0.4 * wSym * hSym);
            if (score > bestScore) {
              bestScore = score;
              best = q;
            }
          }
        }
      }
    }
    return best;
  }

  // Solve 8x8 linear system with partial pivoting
  function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; col++) {
      let maxRow = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[maxRow][col])) maxRow = r;
      }
      if (Math.abs(M[maxRow][col]) < 1e-10) return null;
      if (maxRow !== col) { const t = M[col]; M[col] = M[maxRow]; M[maxRow] = t; }
      const piv = M[col][col];
      for (let c = col; c <= n; c++) M[col][c] /= piv;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col];
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    return M.map(row => row[n]);
  }

  // Computes H mapping src (x,y) -> dst (u,v)
  function computeHomography(src, dst) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = src[i];
      const { x: u, y: v } = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    const h = solveLinear(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function applyHomography(H, x, y) {
    const d = H[6] * x + H[7] * y + H[8];
    return {
      x: (H[0] * x + H[1] * y + H[2]) / d,
      y: (H[3] * x + H[4] * y + H[5]) / d
    };
  }

  function warpStripGray(gray, imgW, imgH, Hmat) {
    const out = new Uint8Array(WARP_W * WARP_H);
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hmat;
    for (let y = 0; y < WARP_H; y++) {
      const row = y * WARP_W;
      for (let x = 0; x < WARP_W; x++) {
        const d = h6 * x + h7 * y + h8;
        const sx = (h0 * x + h1 * y + h2) / d;
        const sy = (h3 * x + h4 * y + h5) / d;
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        if (x0 < 0 || y0 < 0 || x0 >= imgW - 1 || y0 >= imgH - 1) {
          out[row + x] = 240;
          continue;
        }
        const fx = sx - x0, fy = sy - y0;
        const p00 = gray[y0 * imgW + x0];
        const p10 = gray[y0 * imgW + x0 + 1];
        const p01 = gray[(y0 + 1) * imgW + x0];
        const p11 = gray[(y0 + 1) * imgW + x0 + 1];
        const top = p00 + (p10 - p00) * fx;
        const bot = p01 + (p11 - p01) * fx;
        out[row + x] = top + (bot - top) * fy;
      }
    }
    return out;
  }

  function warpStripRGBA(rgba, imgW, imgH, Hmat) {
    const out = new Uint8ClampedArray(WARP_W * WARP_H * 4);
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hmat;
    for (let y = 0; y < WARP_H; y++) {
      for (let x = 0; x < WARP_W; x++) {
        const d = h6 * x + h7 * y + h8;
        const sx = (h0 * x + h1 * y + h2) / d;
        const sy = (h3 * x + h4 * y + h5) / d;
        const oi = (y * WARP_W + x) * 4;
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        if (x0 < 0 || y0 < 0 || x0 >= imgW - 1 || y0 >= imgH - 1) {
          out[oi] = out[oi + 1] = out[oi + 2] = 245;
          out[oi + 3] = 255;
          continue;
        }
        const fx = sx - x0, fy = sy - y0;
        const i00 = (y0 * imgW + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + imgW * 4;
        const i11 = i01 + 4;
        for (let c = 0; c < 3; c++) {
          const top = rgba[i00 + c] + (rgba[i10 + c] - rgba[i00 + c]) * fx;
          const bot = rgba[i01 + c] + (rgba[i11 + c] - rgba[i01 + c]) * fx;
          out[oi + c] = top + (bot - top) * fy;
        }
        out[oi + 3] = 255;
      }
    }
    return out;
  }

  function sampleRegionMean(gray, w, h, cx, cy, half) {
    let sum = 0, n = 0;
    const x0 = Math.max(0, Math.floor(cx - half));
    const x1 = Math.min(w - 1, Math.ceil(cx + half));
    const y0 = Math.max(0, Math.floor(cy - half));
    const y1 = Math.min(h - 1, Math.ceil(cy + half));
    for (let y = y0; y <= y1; y++) {
      const r = y * w;
      for (let x = x0; x <= x1; x++) { sum += gray[r + x]; n++; }
    }
    return n ? sum / n : 255;
  }

  function readSeatQR(warpedGray) {
    const QR = root.PocketQR;
    if (!QR) return null;
    const bx = QR_BOX_MM.x * PX_PER_MM;
    const by = QR_BOX_MM.y * PX_PER_MM;
    const bs = QR_BOX_MM.size * PX_PER_MM;
    const mod = bs / QR.SIZE;
    // Measure local threshold from the 3 corner finder patterns (dark center vs white ring)
    let minVal = 255, maxVal = 0;
    const vals = [];
    for (let r = 0; r < QR.SIZE; r++) {
      const row = [];
      for (let c = 0; c < QR.SIZE; c++) {
        const cx = bx + (c + 0.5) * mod;
        const cy = by + (r + 0.5) * mod;
        const v = sampleRegionMean(warpedGray, WARP_W, WARP_H, cx, cy, mod * 0.22);
        row.push(v);
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
      vals.push(row);
    }
    if (maxVal - minVal < 25) return null;
    // Try three threshold biases around midpoint for printed ink spread
    const mid = (minVal + maxVal) / 2;
    for (const shift of [0, -14, 14, -28, 28]) {
      const thr = mid + shift;
      const mat = vals.map(row => row.map(v => (v < thr ? 1 : 0)));
      const decoded = QR.decodeQRMatrix(mat);
      if (decoded) return decoded;
    }
    return null;
  }

  function rotateGray180(src) {
    const out = new Uint8Array(src.length);
    const n = src.length;
    for (let i = 0; i < n; i++) out[i] = src[n - 1 - i];
    return out;
  }

  function rotateRGBA180(src) {
    const out = new Uint8ClampedArray(src.length);
    const px = src.length >> 2;
    for (let i = 0; i < px; i++) {
      const si = (px - 1 - i) << 2;
      const di = i << 2;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = 255;
    }
    return out;
  }

  // Compute local paper baseline (75th percentile brightness) strictly around a question
  function localPaperLevel(gray, q) {
    const samples = [];
    for (const b of q.bubbles) {
      const cx = b.x * PX_PER_MM;
      const cy = b.y * PX_PER_MM;
      const rr = b.r * PX_PER_MM * 1.45;
      for (let a = 0; a < 8; a++) {
        const ang = (a * Math.PI) / 4;
        const px = Math.round(cx + Math.cos(ang) * rr);
        const py = Math.round(cy + Math.sin(ang) * rr);
        if (px >= 0 && px < WARP_W && py >= 0 && py < WARP_H) {
          samples.push(gray[py * WARP_W + px]);
        }
      }
    }
    if (!samples.length) return 220;
    samples.sort((a, b) => a - b);
    return Math.max(85, samples[Math.floor(samples.length * 0.78)]);
  }

  function measureBubbleInk(gray, bubble, paperBg) {
    const cx = bubble.x * PX_PER_MM;
    const cy = bubble.y * PX_PER_MM;
    const innerR = bubble.r * PX_PER_MM * 0.58; // strictly inside printed ring
    const r2 = innerR * innerR;
    const x0 = Math.max(0, Math.floor(cx - innerR));
    const x1 = Math.min(WARP_W - 1, Math.ceil(cx + innerR));
    const y0 = Math.max(0, Math.floor(cy - innerR));
    const y1 = Math.min(WARP_H - 1, Math.ceil(cy + innerR));
    let darkSum = 0, n = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const row = y * WARP_W;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const drop = Math.max(0, paperBg - gray[row + x]);
          darkSum += drop / paperBg;
          n++;
        }
      }
    }
    return n ? darkSum / n : 0;
  }

  function sampleAnswers(warpedGray, numQ) {
    const layout = getBubbleLayout(numQ);
    const answers = [];
    const details = [];
    for (const q of layout.questions) {
      const paperBg = localPaperLevel(warpedGray, q);
      const scores = q.bubbles.map(b => measureBubbleInk(warpedGray, b, paperBg));
      const ranked = scores.map((s, c) => ({ s, c })).sort((a, b) => b.s - a.s);
      const top = ranked[0];
      const second = ranked[1];
      let choice = -1; // -1 blank, -2 ambiguous, 0..3 selected
      let status = 'blank';
      let guess = top.c;
      if (top.s < 0.14) {
        choice = -1;
        status = 'blank';
        guess = -1;
      } else if (second.s >= 0.13 && second.s >= top.s * 0.60) {
        choice = -2;
        status = 'ambiguous';
      } else if (top.s < 0.21) {
        choice = -2;
        status = 'faint';
      } else {
        choice = top.c;
        status = 'ok';
      }
      answers.push(choice);
      details.push({ index: q.index, scores, choice, status, guess, confidence: Math.max(0, top.s - second.s) });
    }
    return { layout, answers, details };
  }

  // Refine target alignment slightly by checking if the 4 targets are flipped upside-down
  function analyzeImageData(rgba, imgW, imgH, numQ, wantWarpRGBA) {
    const gray = toGrayscale(rgba, imgW, imgH);
    const ii = buildIntegral(gray, imgW, imgH);
    const radius = Math.max(8, Math.round(Math.min(imgW, imgH) / 28));
    let corners = null;
    for (const offset of [12, 8, 18, 5]) {
      const bin = adaptiveBinarize(gray, imgW, imgH, ii, radius, offset);
      const finders = detectFinders(bin, imgW, imgH);
      corners = pickStripCorners(finders, imgW, imgH);
      if (corners) break;
    }
    if (!corners) return { found: false };

    const dstCorners = TARGETS_MM.map(t => ({ x: t.x * PX_PER_MM, y: t.y * PX_PER_MM }));
    const Hinv = computeHomography(dstCorners, corners);
    if (!Hinv) return { found: false };

    let warpedGray = warpStripGray(gray, imgW, imgH, Hinv);
    let qrText = readSeatQR(warpedGray);
    let flipped = false;

    if (!qrText) {
      const rotGray = rotateGray180(warpedGray);
      const rotQR = readSeatQR(rotGray);
      if (rotQR) {
        warpedGray = rotGray;
        qrText = rotQR;
        flipped = true;
        corners = [corners[2], corners[3], corners[0], corners[1]];
      }
    }

    const Hfinal = flipped ? computeHomography(dstCorners, corners) : Hinv;
    const sampled = sampleAnswers(warpedGray, numQ);
    let seat = null;
    let isKey = false;
    if (qrText === 'KEY') {
      isKey = true;
      seat = 'KEY';
    } else if (qrText && /^S(\d{1,3})$/i.test(qrText)) {
      const n = Number(qrText.slice(1));
      seat = n === 0 ? null : String(n).padStart(2, '0');
    } else if (qrText) {
      seat = qrText.slice(0, 6);
    }

    let warpedRGBA = null;
    if (wantWarpRGBA && Hfinal) {
      warpedRGBA = warpStripRGBA(rgba, imgW, imgH, Hfinal);
    }

    return {
      found: true,
      corners,
      Hinv: Hfinal,
      qrText: qrText || '',
      seat,
      isKey,
      flipped,
      numQ: sampled.layout.numQ,
      layout: sampled.layout,
      answers: sampled.answers,
      details: sampled.details,
      warpedRGBA
    };
  }

  function gradeAnswers(answers, answerKey, maxScore) {
    const n = answerKey.length;
    const perQ = maxScore / n;
    let correct = 0, wrong = 0, blank = 0, ambig = 0;
    const items = [];
    for (let i = 0; i < n; i++) {
      const given = answers[i] ?? -1;
      const key = answerKey[i] ?? 0;
      let verdict = 'wrong';
      if (given === -2) { verdict = 'ambig'; ambig++; }
      else if (given === -1) { verdict = 'blank'; blank++; }
      else if (given === key) { verdict = 'ok'; correct++; }
      else { verdict = 'wrong'; wrong++; }
      items.push({ index: i, given, key, verdict });
    }
    const rawScore = correct * perQ;
    const score = Math.round(rawScore * 10) / 10;
    return { score, maxScore, correct, wrong, blank, ambig, items };
  }

  // Draw AR red/green/amber overlay onto a canvas in EITHER camera coordinates (using HdstToSrc) or warped coordinates
  function drawARMarks(ctx, layout, grade, Hmat, scaleX, scaleY) {
    const mapPt = (mmX, mmY) => {
      if (Hmat) {
        const p = applyHomography(Hmat, mmX * PX_PER_MM, mmY * PX_PER_MM);
        return { x: p.x * scaleX, y: p.y * scaleY };
      }
      return { x: mmX * PX_PER_MM * scaleX, y: mmY * PX_PER_MM * scaleY };
    };

    const rBase = layout.r * PX_PER_MM * scaleX * (Hmat ? 0.55 : 1.0);
    // Estimate visual radius from adjacent bubble spacing when projected
    ctx.save();
    for (let i = 0; i < layout.questions.length; i++) {
      const q = layout.questions[i];
      const item = grade.items[i];
      if (!item) continue;
      let rad = rBase;
      if (Hmat) {
        const p0 = mapPt(q.bubbles[0].x, q.bubbles[0].y);
        const p1 = mapPt(q.bubbles[0].x + q.bubbles[0].r, q.bubbles[0].y);
        rad = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y) * 1.15);
      } else {
        rad = q.bubbles[0].r * PX_PER_MM * scaleX * 1.18;
      }

      if (item.verdict === 'ok') {
        const p = mapPt(q.bubbles[item.key].x, q.bubbles[item.key].y);
        ctx.strokeStyle = '#189e5c';
        ctx.fillStyle = 'rgba(24, 158, 92, 0.22)';
        ctx.lineWidth = Math.max(2, rad * 0.24);
        ctx.beginPath();
        ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (item.verdict === 'wrong') {
        const pg = mapPt(q.bubbles[item.given].x, q.bubbles[item.given].y);
        ctx.strokeStyle = '#d63330';
        ctx.fillStyle = 'rgba(214, 51, 48, 0.18)';
        ctx.lineWidth = Math.max(2, rad * 0.24);
        ctx.beginPath();
        ctx.arc(pg.x, pg.y, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // X inside wrong pick
        const d = rad * 0.45;
        ctx.beginPath();
        ctx.moveTo(pg.x - d, pg.y - d); ctx.lineTo(pg.x + d, pg.y + d);
        ctx.moveTo(pg.x + d, pg.y - d); ctx.lineTo(pg.x - d, pg.y + d);
        ctx.stroke();
        // Highlight correct bubble with green ring
        const pk = mapPt(q.bubbles[item.key].x, q.bubbles[item.key].y);
        ctx.strokeStyle = '#189e5c';
        ctx.fillStyle = 'rgba(24, 158, 92, 0.18)';
        ctx.beginPath();
        ctx.arc(pk.x, pk.y, rad * 0.96, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (item.verdict === 'blank') {
        const pk = mapPt(q.bubbles[item.key].x, q.bubbles[item.key].y);
        ctx.strokeStyle = '#d63330';
        ctx.setLineDash([Math.max(2, rad * 0.35), Math.max(2, rad * 0.28)]);
        ctx.lineWidth = Math.max(1.8, rad * 0.22);
        ctx.beginPath();
        ctx.arc(pk.x, pk.y, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (item.verdict === 'ambig') {
        const pk = mapPt(q.bubbles[item.key].x, q.bubbles[item.key].y);
        ctx.strokeStyle = '#d4820a';
        ctx.fillStyle = 'rgba(235, 160, 20, 0.25)';
        ctx.lineWidth = Math.max(2, rad * 0.26);
        ctx.beginPath();
        ctx.arc(pk.x, pk.y, rad * 1.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#9e5600';
        ctx.font = `700 ${Math.max(10, Math.round(rad * 1.35))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', pk.x, pk.y + 0.5);
      }
    }
    ctx.restore();
  }

  function renderGradedStripCanvas(warpedRGBA, layout, grade) {
    const c = document.createElement('canvas');
    c.width = WARP_W;
    c.height = WARP_H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(WARP_W, WARP_H);
    img.data.set(warpedRGBA);
    ctx.putImageData(img, 0, 0);
    drawARMarks(ctx, layout, grade, null, 1, 1);
    return c;
  }

  const api = {
    STRIP_W_MM, STRIP_H_MM, PX_PER_MM, WARP_W, WARP_H,
    TARGET_SIZE_MM, TARGETS_MM, QR_BOX_MM, SEAT_LABEL_MM, CHOICES,
    getBubbleLayout,
    toGrayscale, buildIntegral, adaptiveBinarize, detectFinders, pickStripCorners,
    computeHomography, applyHomography, warpStripGray, warpStripRGBA,
    analyzeImageData, gradeAnswers, drawARMarks, renderGradedStripCanvas
  };
  root.PocketOMR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
