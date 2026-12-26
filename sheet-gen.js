'use strict';

// Pure-JS printable strip generator (A4 8-up 1:1 PDF 1.4, Header Strip PNG)
// and realistic synthetic camera-frame generator for Demo/Sample testing.
(function (root) {
  function drawCornerTarget(ctx, cx, cy, size) {
    const mod = size / 7;
    const x0 = cx - size / 2;
    const y0 = cy - size / 2;
    ctx.fillStyle = '#0c100e';
    ctx.fillRect(x0, y0, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x0 + mod, y0 + mod, mod * 5, mod * 5);
    ctx.fillStyle = '#0c100e';
    ctx.fillRect(x0 + mod * 2, y0 + mod * 2, mod * 3, mod * 3);
  }

  function drawQRCode(ctx, x, y, size, text) {
    const QR = root.PocketQR;
    const grid = QR.encodeQR(text);
    const mod = size / QR.SIZE;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - mod * 0.8, y - mod * 0.8, size + mod * 1.6, size + mod * 1.6);
    ctx.fillStyle = '#0c100e';
    for (let r = 0; r < QR.SIZE; r++) {
      for (let c = 0; c < QR.SIZE; c++) {
        if (grid[r][c]) {
          ctx.fillRect(x + c * mod, y + r * mod, mod + 0.04, mod + 0.04);
        }
      }
    }
  }

  // Draw one 196 x 34 mm answer strip onto ctx at (ox, oy) with scale pxPerMm.
  // opts: { numQ, seatText ('01'..'99'|'KEY'|''), title, hintText, filledAnswers, strokeStyle, smudgeQuestion, cutLine }
  function drawStrip(ctx, ox, oy, pxPerMm, opts) {
    const OMR = root.PocketOMR;
    const s = pxPerMm;
    const W = OMR.STRIP_W_MM * s;
    const H = OMR.STRIP_H_MM * s;
    const layout = OMR.getBubbleLayout(opts.numQ || 10);

    ctx.save();
    ctx.translate(ox, oy);

    // White paper base
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // Subtle scissor cut line at outer boundary
    if (opts.cutLine !== false) {
      ctx.save();
      ctx.strokeStyle = '#9aa19b';
      ctx.lineWidth = Math.max(1, 0.25 * s);
      ctx.setLineDash([2.2 * s, 1.8 * s]);
      ctx.strokeRect(0.2 * s, 0.2 * s, W - 0.4 * s, H - 0.4 * s);
      ctx.restore();
    }

    // 4 Corner Finder Targets (8.4 x 8.4 mm, 1:1:3:1:1)
    for (const t of OMR.TARGETS_MM) {
      drawCornerTarget(ctx, t.x * s, t.y * s, OMR.TARGET_SIZE_MM * s);
    }

    // QR Code (genuine Version 1-M)
    const seatStr = opts.isKey ? 'KEY'
      : opts.seatNum > 0 ? 'S' + String(opts.seatNum).padStart(2, '0')
      : 'S00';
    drawQRCode(
      ctx,
      OMR.QR_BOX_MM.x * s,
      OMR.QR_BOX_MM.y * s,
      OMR.QR_BOX_MM.size * s,
      seatStr
    );

    // Human-readable Seat Label / KEY badge next to QR
    ctx.fillStyle = '#18221d';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (opts.isKey) {
      ctx.fillStyle = '#225444';
      ctx.fillRect(33.2 * s, 11.2 * s, 10.6 * s, 7.6 * s);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${3.3 * s}px system-ui, sans-serif`;
      ctx.fillText('KEY', 38.5 * s, 15.1 * s);
      ctx.fillStyle = '#4c5750';
      ctx.font = `600 ${2.1 * s}px system-ui, sans-serif`;
      ctx.fillText(opts.keyLabel || 'ANS', 38.5 * s, 21.8 * s);
    } else {
      ctx.font = `700 ${4.2 * s}px system-ui, sans-serif`;
      const disp = opts.seatNum > 0 ? '#' + String(opts.seatNum).padStart(2, '0') : '#__';
      ctx.fillText(disp, 38.6 * s, 14.2 * s);
      ctx.strokeStyle = '#9aa19b';
      ctx.lineWidth = Math.max(0.8, 0.22 * s);
      ctx.beginPath();
      ctx.moveTo(33.4 * s, 23.6 * s);
      ctx.lineTo(43.8 * s, 23.6 * s);
      ctx.stroke();
      ctx.fillStyle = '#5c665f';
      ctx.font = `500 ${1.9 * s}px system-ui, sans-serif`;
      ctx.fillText(opts.seatWord || 'Seat', 38.6 * s, 20.8 * s);
      ctx.fillText(opts.nameWord || 'Name', 38.6 * s, 26.2 * s);
    }

    // Small strip header line
    ctx.fillStyle = '#334039';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${2.15 * s}px system-ui, sans-serif`;
    const title = (opts.title || 'PocketOMR').slice(0, 26);
    ctx.fillText(title, 46.5 * s, 3.6 * s);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#6c766f';
    ctx.font = `500 ${1.7 * s}px system-ui, sans-serif`;
    ctx.fillText(opts.hintText || `${layout.numQ}Q · ● Fill bubble`, 181.5 * s, 3.6 * s);

    // Light divider between seat block and bubble grid
    ctx.strokeStyle = '#d3d7d1';
    ctx.lineWidth = Math.max(0.8, 0.22 * s);
    ctx.beginPath();
    ctx.moveTo(44.8 * s, 6.2 * s);
    ctx.lineTo(44.8 * s, 29.8 * s);
    ctx.stroke();

    // Draw bubble grid with external A/B/C/D labels (bubble interiors stay pure white!)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (layout.mode === 'vertical') {
      ctx.fillStyle = '#24302a';
      ctx.font = `700 ${2.35 * s}px system-ui, sans-serif`;
      for (let c = 0; c < 4; c++) {
        ctx.fillText(OMR.CHOICES[c], layout.choiceAxisLabels[c].x * s, layout.choiceAxisLabels[c].y * s);
      }
      for (const q of layout.questions) {
        ctx.fillStyle = '#2c3932';
        ctx.font = `700 ${2.35 * s}px system-ui, sans-serif`;
        ctx.fillText(q.label, q.headerX * s, q.headerY * s);
        for (const b of q.bubbles) {
          ctx.beginPath();
          ctx.arc(b.x * s, b.y * s, b.r * s, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#3c4740';
          ctx.lineWidth = Math.max(1, 0.28 * s);
          ctx.stroke();
        }
      }
    } else {
      for (const gh of layout.groupHeaders) {
        ctx.fillStyle = '#4a564f';
        ctx.font = `700 ${1.9 * s}px system-ui, sans-serif`;
        for (const lbl of gh.labels) {
          ctx.fillText(lbl.text, lbl.x * s, lbl.y * s);
        }
      }
      for (const q of layout.questions) {
        ctx.fillStyle = '#24302a';
        ctx.textAlign = 'right';
        ctx.font = `700 ${2.05 * s}px system-ui, sans-serif`;
        ctx.fillText(q.label, (q.headerX + 2.8) * s, q.headerY * s);
        ctx.textAlign = 'center';
        for (const b of q.bubbles) {
          ctx.beginPath();
          ctx.arc(b.x * s, b.y * s, b.r * s, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#3c4740';
          ctx.lineWidth = Math.max(1, 0.26 * s);
          ctx.stroke();
        }
      }
    }

    // Optional filled marks (for Answer Key printout preview or Synthetic Demo frames!)
    if (Array.isArray(opts.filledAnswers)) {
      const ink = opts.inkColor || '#262b2d'; // 2B graphite or blue ballpoint
      const jitter = opts.jitter || 0;
      for (const q of layout.questions) {
        const pick = opts.filledAnswers[q.index];
        if (pick >= 0 && pick < 4) {
          const b = q.bubbles[pick];
          drawFilledBubble(ctx, b.x * s, b.y * s, b.r * s, ink, opts.fillStrength ?? 0.92, jitter * s);
        } else if (Array.isArray(pick)) {
          // Multi-mark smudge for ambiguous test cases
          for (const [ch, strength] of pick) {
            const b = q.bubbles[ch];
            if (b) drawFilledBubble(ctx, b.x * s, b.y * s, b.r * s, ink, strength, jitter * s);
          }
        }
      }
    }

    ctx.restore();
  }

  function drawFilledBubble(ctx, cx, cy, r, color, strength, jitter) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.1, Math.min(1, strength));
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(
      cx + (Math.random() - 0.5) * jitter,
      cy + (Math.random() - 0.5) * jitter,
      r * 0.88,
      r * 0.84,
      (Math.random() - 0.5) * 0.4,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();
  }

  function generateHeaderStripDataURL(opts) {
    const OMR = root.PocketOMR;
    const scale = 9; // ~228 DPI crisp Word/Docs header PNG (1764 x 306 px)
    const c = document.createElement('canvas');
    c.width = OMR.STRIP_W_MM * scale;
    c.height = OMR.STRIP_H_MM * scale;
    const ctx = c.getContext('2d');
    drawStrip(ctx, 0, 0, scale, { ...opts, cutLine: true });
    return c.toDataURL('image/png');
  }

  // Render an A4 page (210 x 297 mm) containing 8 horizontal 196 x 34 mm strips
  function renderA4PageCanvas(pageOpts) {
    const OMR = root.PocketOMR;
    const dpiScale = pageOpts.pxPerMm || 7; // 1470 x 2079 px (~178 DPI, crisp & compact PDF!)
    const pageW = Math.round(210 * dpiScale);
    const pageH = Math.round(297 * dpiScale);
    const c = document.createElement('canvas');
    c.width = pageW;
    c.height = pageH;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageW, pageH);

    // Top instruction band (12 mm tall)
    ctx.fillStyle = '#24302a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${3.0 * dpiScale}px system-ui, sans-serif`;
    ctx.fillText(pageOpts.sheetHeader || 'PocketOMR · A4 (8 strips / page)', 7 * dpiScale, 5.2 * dpiScale);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#5c665f';
    ctx.font = `500 ${2.1 * dpiScale}px system-ui, sans-serif`;
    ctx.fillText(pageOpts.scaleNote || 'Print at 100% Actual Size · Cut on dashed lines', 203 * dpiScale, 5.2 * dpiScale);

    ctx.strokeStyle = '#d3d7d1';
    ctx.lineWidth = Math.max(1, 0.2 * dpiScale);
    ctx.beginPath();
    ctx.moveTo(7 * dpiScale, 9.2 * dpiScale);
    ctx.lineTo(203 * dpiScale, 9.2 * dpiScale);
    ctx.stroke();

    const ox = (210 - OMR.STRIP_W_MM) / 2 * dpiScale; // 7 mm left/right margin
    const topY = 12.0;
    const gapY = 0.6;
    for (let i = 0; i < pageOpts.strips.length && i < 8; i++) {
      const sy = (topY + i * (OMR.STRIP_H_MM + gapY)) * dpiScale;
      drawStrip(ctx, ox, sy, dpiScale, pageOpts.strips[i]);
    }
    return c;
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Pure-JS PDF 1.4 writer embedding JPEG-compressed A4 pages (exact 595.28 x 841.89 pt = 210 x 297 mm)
  function buildPdfFromJpegs(pages) {
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [0]; // obj 0 placeholder
    let pos = 0;

    function pushBytes(arr) {
      parts.push(arr);
      pos += arr.length;
    }
    function pushStr(str) {
      pushBytes(enc.encode(str));
    }
    function startObj(id) {
      offsets[id] = pos;
      pushStr(id + ' 0 obj\n');
    }
    function endObj() {
      pushStr('\nendobj\n');
    }

    pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

    // Objects: 1 = Catalog, 2 = Pages, then per page (imgObj, contentObj, pageObj)
    const pageObjIds = [];
    const pageEntries = [];
    let nextId = 3;
    for (const pg of pages) {
      const imgId = nextId++;
      const contentId = nextId++;
      const pageId = nextId++;
      pageObjIds.push(pageId);
      pageEntries.push({ pg, imgId, contentId, pageId });
    }

    startObj(1);
    pushStr('<< /Type /Catalog /Pages 2 0 R >>');
    endObj();

    startObj(2);
    pushStr(`<< /Type /Pages /Kids [${pageObjIds.map(id => id + ' 0 R').join(' ')}] /Count ${pageObjIds.length} >>`);
    endObj();

    const a4W = '595.28';
    const a4H = '841.89';
    for (const e of pageEntries) {
      startObj(e.imgId);
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${e.pg.width} /Height ${e.pg.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${e.pg.jpeg.length} >>\nstream\n`
      );
      pushBytes(e.pg.jpeg);
      pushStr('\nendstream');
      endObj();

      const stream = `q\n${a4W} 0 0 ${a4H} 0 0 cm\n/Im0 Do\nQ\n`;
      const streamBytes = enc.encode(stream);
      startObj(e.contentId);
      pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      pushStr('\nendstream');
      endObj();

      startObj(e.pageId);
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${a4W} ${a4H}] ` +
        `/Resources << /XObject << /Im0 ${e.imgId} 0 R >> >> /Contents ${e.contentId} 0 R >>`
      );
      endObj();
    }

    const xrefPos = pos;
    const total = nextId;
    pushStr(`xref\n0 ${total}\n0000000000 65535 f \n`);
    for (let i = 1; i < total; i++) {
      pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    }
    pushStr(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

    return new Blob(parts, { type: 'application/pdf' });
  }

  function generateA4PdfBlob(opts) {
    const startSeat = Number(opts.startSeat) || 1;
    const totalStrips = Math.max(1, Math.min(80, Number(opts.totalStrips) || 8));
    const blankSeats = Boolean(opts.blankSeats);
    const includeKey = Boolean(opts.includeKey);

    const queue = [];
    if (includeKey) {
      queue.push({
        numQ: opts.numQ,
        isKey: true,
        title: opts.title,
        keyLabel: opts.keyLabel,
        hintText: opts.hintText,
        filledAnswers: opts.answerKey
      });
    }
    for (let i = 0; i < totalStrips; i++) {
      queue.push({
        numQ: opts.numQ,
        isKey: false,
        seatNum: blankSeats ? 0 : startSeat + i,
        title: opts.title,
        seatWord: opts.seatWord,
        nameWord: opts.nameWord,
        hintText: opts.hintText
      });
    }

    const pages = [];
    for (let p = 0; p < queue.length; p += 8) {
      const slice = queue.slice(p, p + 8);
      const canvas = renderA4PageCanvas({
        pxPerMm: 7,
        sheetHeader: opts.sheetHeader + ` (${Math.floor(p / 8) + 1}/${Math.ceil(queue.length / 8)})`,
        scaleNote: opts.scaleNote,
        strips: slice
      });
      const dataUrl = canvas.toDataURL('image/jpeg', 0.90);
      const jpeg = base64ToBytes(dataUrl.split(',')[1]);
      pages.push({ width: canvas.width, height: canvas.height, jpeg });
    }
    return buildPdfFromJpegs(pages);
  }

  // Generate a realistic tilted + shadow-gradient classroom camera photo of a filled strip
  // for Demo Mode and automated end-to-end verification through the real CV pipeline.
  function generateSyntheticExamFrame(opts) {
    const OMR = root.PocketOMR;
    const stripScale = 4; // 784 x 136 strip canvas
    const stripCanvas = document.createElement('canvas');
    stripCanvas.width = OMR.STRIP_W_MM * stripScale;
    stripCanvas.height = OMR.STRIP_H_MM * stripScale;
    const sctx = stripCanvas.getContext('2d');
    drawStrip(sctx, 0, 0, stripScale, {
      numQ: opts.numQ,
      seatNum: opts.seatNum,
      isKey: opts.isKey,
      title: opts.title || 'Quiz',
      seatWord: opts.seatWord || 'Seat',
      nameWord: opts.nameWord || 'Name',
      filledAnswers: opts.filledAnswers,
      inkColor: opts.inkColor || '#2f3438',
      fillStrength: opts.fillStrength ?? 0.88,
      jitter: 0.25,
      cutLine: true
    });

    // Place onto desk background with slight tilt, shadow gradient, and optional 180-deg flip
    const W = opts.frameW || 960;
    const H = opts.frameH || 420;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Warm classroom wooden desk background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#c8b69b');
    bg.addColorStop(1, '#9c8a71');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle paper drop shadow & affine tilt
    const angle = opts.angleRad ?? ((opts.seatNum || 1) % 2 === 0 ? 0.045 : -0.04) + (opts.upsideDown ? Math.PI : 0);
    const drawW = W * (opts.scale || 0.84);
    const drawH = drawW * (OMR.STRIP_H_MM / OMR.STRIP_W_MM);

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(angle);
    ctx.shadowColor = 'rgba(20, 16, 10, 0.35)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-drawW / 2, -drawH / 2, drawW, drawH);
    ctx.shadowColor = 'transparent';
    ctx.drawImage(stripCanvas, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    // Realistic uneven indoor diagonal shadow across right side of paper
    if (opts.shadow !== false) {
      const sh = ctx.createLinearGradient(0, 0, W, H * 0.6);
      sh.addColorStop(0, 'rgba(255, 250, 238, 0.06)');
      sh.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
      sh.addColorStop(1, 'rgba(18, 22, 20, 0.24)');
      ctx.fillStyle = sh;
      ctx.fillRect(0, 0, W, H);
    }
    return canvas;
  }

  // Render a shareable Parent Grading Card PNG (rectified strip + AR marks + score summary)
  function renderParentCardCanvas(record, exam, labels) {
    const W = 1080;
    const H = 640;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    // Warm Muji paper card background
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fffdf8';
    ctx.strokeStyle = '#d8d4c7';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(32, 32, W - 64, H - 64, 24);
    ctx.fill();
    ctx.stroke();

    // Top bar: Exam title + seat badge + big score
    ctx.fillStyle = '#225444';
    ctx.font = '700 32px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(exam.title || 'PocketOMR', 72, 96);

    ctx.fillStyle = '#5c665f';
    ctx.font = '500 22px system-ui, sans-serif';
    const seatDisp = record.seat ? `${labels.seat} #${record.seat}` : labels.unassigned;
    ctx.fillText(`${seatDisp}  ·  ${record.gradedDate || ''}`, 72, 138);

    // Score pill
    const pct = record.maxScore > 0 ? record.score / record.maxScore : 0;
    ctx.fillStyle = pct >= 0.6 ? '#1f7a4c' : '#b8322f';
    ctx.beginPath();
    ctx.roundRect(W - 290, 66, 218, 96, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '800 54px system-ui, sans-serif';
    ctx.fillText(`${record.score}`, W - 181, 108);
    ctx.font = '500 18px system-ui, sans-serif';
    ctx.fillText(`/ ${record.maxScore}`, W - 181, 144);

    // Embedded graded strip image area
    const sx = 72, sy = 190, sw = W - 144, sh = Math.round(sw * (34 / 196));
    ctx.fillStyle = '#ebe7dc';
    ctx.beginPath();
    ctx.roundRect(sx - 6, sy - 6, sw + 12, sh + 12, 14);
    ctx.fill();
    if (record.gradedImg) {
      ctx.drawImage(record.gradedImg, sx, sy, sw, sh);
    }

    // Breakdown pills below strip
    const by = sy + sh + 52;
    ctx.textAlign = 'left';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.fillStyle = '#1f7a4c';
    ctx.fillText(`● ${labels.correct}: ${record.correct}`, 72, by);
    ctx.fillStyle = '#b8322f';
    ctx.fillText(`✕ ${labels.wrong}: ${record.wrong}`, 290, by);
    ctx.fillStyle = '#6c766f';
    ctx.fillText(`○ ${labels.blank}: ${record.blank}`, 495, by);
    ctx.fillStyle = '#b46d0d';
    ctx.fillText(`? ${labels.ambig}: ${record.ambig}`, 700, by);

    // Missed question summary
    const missed = [];
    for (const item of record.items) {
      if (item.verdict !== 'ok') {
        const g = item.given >= 0 ? root.PocketOMR.CHOICES[item.given] : (item.given === -1 ? '—' : '?');
        const k = root.PocketOMR.CHOICES[item.key];
        missed.push(`Q${item.index + 1}(${g}→${k})`);
      }
    }
    ctx.fillStyle = '#24302a';
    ctx.font = '600 22px system-ui, sans-serif';
    const missLine = missed.length
      ? `${labels.review}: ${missed.slice(0, 8).join('  ')}${missed.length > 8 ? ' …' : ''}`
      : labels.perfect;
    ctx.fillText(missLine, 72, by + 56, W - 144);

    // Privacy footer
    ctx.strokeStyle = '#e2dfd4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(72, H - 92);
    ctx.lineTo(W - 72, H - 92);
    ctx.stroke();
    ctx.fillStyle = '#6c766f';
    ctx.font = '500 18px system-ui, sans-serif';
    ctx.fillText(labels.privacyNote, 72, H - 62);
    ctx.textAlign = 'right';
    const ver = (typeof RELEASE !== 'undefined' && RELEASE) ? RELEASE : 'v002';
    ctx.fillText(`PocketOMR · ${ver} · Beta`, W - 72, H - 62);
    return c;
  }

  const api = {
    drawStrip,
    generateHeaderStripDataURL,
    renderA4PageCanvas,
    generateA4PdfBlob,
    generateSyntheticExamFrame,
    renderParentCardCanvas
  };
  root.PocketSheet = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
