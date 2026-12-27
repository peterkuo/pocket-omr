'use strict';

const el = id => document.getElementById(id);
const LANG_KEY = 'pocket-omr.language';
const DATA_KEY = 'pocket-omr.data.v1';
const SCHEMA_VERSION = 1;
const MAX_THUMBS = 36;

// Global error escape hatch — never leave users on a dead screen
window.addEventListener('error', () => {
  const b = el('errBanner');
  if (b) b.hidden = false;
});
window.addEventListener('unhandledrejection', () => {
  const b = el('errBanner');
  if (b) b.hidden = false;
});

function defaultKeyFor(n) {
  const base = [0, 1, 2, 3, 1, 0, 2, 3, 0, 1, 2, 0, 3, 1, 2, 3, 0, 1, 3, 2];
  return base.slice(0, n);
}

const DEFAULT_EXAM = {
  title: 'Unit 3 Quiz',
  numQ: 10,
  maxScore: 100,
  answerKey: defaultKeyFor(10)
};

let state = loadState();
let activeTab = 'scan';
let sortMode = 'seat';
let soundEnabled = true;
let audioCtx = null;

let isCameraActive = false;
let cameraStream = null;
let rafId = null;
let lastFrameTime = 0;
let consensusSig = '';
let consensusCount = 0;
let lastLockedSig = '';
let lastLockedAt = 0;
let pendingDuplicate = null;
let activeRecordId = null;
let lastScanRecordId = null;
let demoCounter = 0;
let undoSnapshot = null; // { records, exam? }
let toastTimer = null;
let currentWarpCache = new Map(); // recordId -> { warpedRGBA, layout, gradedCanvas }

const language = el('language');
const helpDialog = el('helpDialog');
const detailDialog = el('detailDialog');
let langChoice = matchLanguage(new URLSearchParams(location.search).get('lang'));
try { langChoice ||= matchLanguage(localStorage.getItem(LANG_KEY)); } catch {}

language.add(new Option('', 'auto'));
for (const [code, text] of Object.entries(messages)) {
  language.add(new Option(text.name, code));
}

function activeLang() {
  return langChoice || detectLanguage(navigator.languages, navigator.language);
}

function tr(key, vars) {
  const code = activeLang();
  const dict = messages[code] || messages.en;
  let str = dict[key] ?? messages.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
  }
  return str;
}

function loadState() {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.schemaVersion === SCHEMA_VERSION && parsed.exam && Array.isArray(parsed.records)) {
        const numQ = [5, 10, 15, 20].includes(parsed.exam.numQ) ? parsed.exam.numQ : 10;
        const key = Array.isArray(parsed.exam.answerKey) && parsed.exam.answerKey.length === numQ
          ? parsed.exam.answerKey.map(v => (v >= 0 && v < 4 ? v : 0))
          : defaultKeyFor(numQ);
        return {
          schemaVersion: SCHEMA_VERSION,
          exam: {
            title: String(parsed.exam.title || DEFAULT_EXAM.title).slice(0, 40),
            numQ,
            maxScore: Math.max(5, Math.min(1000, Number(parsed.exam.maxScore) || 100)),
            answerKey: key
          },
          records: parsed.records.filter(r => r && typeof r.id === 'string' && Array.isArray(r.answers)),
          sound: parsed.sound !== false
        };
      }
    }
  } catch { /* fallback to fresh state */ }
  return {
    schemaVersion: SCHEMA_VERSION,
    exam: { ...DEFAULT_EXAM, answerKey: DEFAULT_EXAM.answerKey.slice() },
    records: [],
    sound: true
  };
}

function saveState() {
  try {
    // Keep thumbnails lean so storage never blows up
    const trimmed = state.records.map((r, idx) => {
      if (idx < state.records.length - MAX_THUMBS && r.thumb) {
        return { ...r, thumb: '' };
      }
      return r;
    });
    const payload = JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      exam: state.exam,
      records: trimmed,
      sound: soundEnabled
    });
    localStorage.setItem(DATA_KEY, payload);
  } catch {
    // Retry without thumbnails if quota exceeded
    try {
      const bare = state.records.map(r => ({ ...r, thumb: '' }));
      localStorage.setItem(DATA_KEY, JSON.stringify({
        schemaVersion: SCHEMA_VERSION,
        exam: state.exam,
        records: bare,
        sound: soundEnabled
      }));
    } catch { /* safe ignore in strict private mode */ }
  }
}

soundEnabled = state.sound !== false;

function playChime(type) {
  if (!soundEnabled) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    if (type === 'warn') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(440, now + 0.08);
    } else if (type === 'dup') {
      osc.frequency.setValueAtTime(380, now);
    } else {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.09);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch { /* ignore blocked audio */ }
}

function hideToast() {
  const t = el('toast');
  if (!t) return;
  try {
    if (typeof t.hidePopover === 'function' && t.matches(':popover-open')) t.hidePopover();
  } catch { /* ignore */ }
  t.hidden = true;
}

function showToast(text, withUndo) {
  clearTimeout(toastTimer);
  const t = el('toast');
  el('toastText').textContent = text;
  el('toastUndoBtn').hidden = !withUndo;
  t.hidden = false;
  try {
    if (typeof t.showPopover === 'function') t.showPopover();
  } catch { /* fallback to fixed overlay */ }
  toastTimer = setTimeout(() => {
    hideToast();
    if (!withUndo) undoSnapshot = null;
  }, withUndo ? 5500 : 1900);
}

function setGuideVisible(visible) {
  const g = el('guideOverlay');
  if (g) g.hidden = !visible;
}

function updateExamSpecBar() {
  const node = el('examSpecText');
  if (!node) return;
  node.textContent = tr('examSpecSummary', {
    title: state.exam.title,
    n: state.exam.numQ,
    max: state.exam.maxScore
  });
}

function renderRichText(node, raw) {
  node.replaceChildren();
  const parts = String(raw).split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (part.startsWith('**') && part.endsWith('**')) {
      const b = document.createElement('strong');
      b.textContent = part.slice(2, -2);
      node.append(b);
    } else if (part) {
      node.append(document.createTextNode(part));
    }
  }
}

function translateUI() {
  const code = activeLang();
  const t = messages[code] || messages.en;
  document.documentElement.lang = code;
  document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
  document.title = t.appName;
  language.options[0].textContent = t.auto;
  language.value = langChoice || 'auto';
  el('version').textContent = RELEASE + ' · ' + t.betaBadge;
  el('language').setAttribute('aria-label', t.language);
  el('help').setAttribute('aria-label', t.help);
  el('close').setAttribute('aria-label', t.close);
  el('closeDetailBtn').setAttribute('aria-label', t.close);
  el('shareAppBtn').setAttribute('aria-label', t.shareApp);
  el('examTitleInput').placeholder = t.examTitlePlaceholder;

  for (const node of document.querySelectorAll('[data-text]')) {
    const k = node.dataset.text;
    if (t[k]) node.textContent = t[k];
  }
  for (const node of document.querySelectorAll('[data-rich]')) {
    const k = node.dataset.rich;
    if (t[k]) renderRichText(node, t[k]);
  }
  el('btnToggleCam').textContent = isCameraActive ? tr('stopCamera') : tr('startCamera');
  el('btnSound').textContent = soundEnabled ? tr('soundOn') : tr('soundOff');
  el('btnSound').setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
  el('btnUpdateDup').textContent = pendingDuplicate?.scanResult
    ? tr('updateExisting', { seat: pendingDuplicate.scanResult.seat })
    : tr('updateExisting').replace(/\s*#?\{seat\}/g, '').trim();
  updateExamSpecBar();
  updatePointsPerQLabel();
  renderAnswerKey();
  renderClassPanel();
  renderPrintPreview();
  if (lastScanRecordId) renderLastScanCard();
}

language.onchange = () => {
  langChoice = matchLanguage(language.value);
  try {
    if (langChoice) localStorage.setItem(LANG_KEY, langChoice);
    else localStorage.removeItem(LANG_KEY);
  } catch {}
  if (location.protocol !== 'file:') {
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    history.replaceState(null, '', url);
  }
  translateUI();
};
window.addEventListener('languagechange', () => { if (!langChoice) translateUI(); });

// Tabs
function switchTab(tab) {
  activeTab = tab;
  const map = {
    scan: ['tabBtnScan', 'panelScan'],
    key: ['tabBtnKey', 'panelKey'],
    class: ['tabBtnClass', 'panelClass'],
    print: ['tabBtnPrint', 'panelPrint']
  };
  for (const [k, [btnId, panelId]] of Object.entries(map)) {
    const on = k === tab;
    el(btnId).setAttribute('aria-selected', on ? 'true' : 'false');
    el(panelId).hidden = !on;
  }
  if (tab === 'class') renderClassPanel();
  if (tab === 'print') renderPrintPreview();
  if (tab !== 'scan' && isCameraActive) stopCamera();
}
for (const id of ['tabBtnScan', 'tabBtnKey', 'tabBtnClass', 'tabBtnPrint']) {
  el(id).addEventListener('click', () => switchTab(el(id).dataset.tab));
}
el('btnGoScan').addEventListener('click', () => switchTab('scan'));
el('btnOpenClass').addEventListener('click', () => switchTab('class'));
el('examSpecBar').addEventListener('click', () => switchTab('key'));

// Help & error banner
el('help').onclick = () => helpDialog.showModal();
el('errReloadBtn').onclick = () => {
  el('errBanner').hidden = true;
  if (isCameraActive) stopCamera();
  translateUI();
  drawIdleViewport();
};
document.addEventListener('keydown', e => {
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (e.key === '?' && !helpDialog.open && !detailDialog.open) {
    e.preventDefault();
    helpDialog.showModal();
  }
});

// Share app (R053)
el('shareAppBtn').addEventListener('click', async () => {
  const url = location.protocol === 'file:' ? 'https://peterkuo.github.io/pocket-omr/' : location.href.split('#')[0];
  const shareData = { title: tr('appName'), text: tr('shareText'), url };
  if (navigator.share) {
    try { await navigator.share(shareData); return; } catch { /* fall through to clipboard */ }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast(tr('copiedToast'));
  } catch {
    showToast(url);
  }
});

// Idle placeholder canvas artwork
function drawIdleViewport() {
  setGuideVisible(true);
  const canvas = el('scanCanvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#1d2621';
  ctx.fillRect(0, 0, W, H);
  // Subtle sample strip silhouette inside viewport so users immediately understand orientation
  const dw = W * 0.80;
  const dh = dw * (PocketOMR.STRIP_H_MM / PocketOMR.STRIP_W_MM);
  const x0 = (W - dw) / 2, y0 = (H - dh) / 2;
  ctx.save();
  ctx.globalAlpha = 0.22;
  PocketSheet.drawStrip(ctx, x0, y0, dw / PocketOMR.STRIP_W_MM, {
    numQ: state.exam.numQ,
    seatNum: 1,
    title: state.exam.title,
    hintText: tr('printHintText', { n: state.exam.numQ }),
    seatWord: tr('seatWord'),
    nameWord: tr('nameWord'),
    cutLine: false
  });
  ctx.restore();
}

function setStatus(msg, tone) {
  const p = el('statusPill');
  p.textContent = msg;
  p.className = 'status-pill' + (tone ? ' ' + tone : '');
}

// Answer Key Editor
function updatePointsPerQLabel() {
  const pts = Math.round((state.exam.maxScore / state.exam.numQ) * 100) / 100;
  el('ptsPerQLabel').textContent = tr('pointsPerQ', { pts });
}

function renderAnswerKey() {
  el('examTitleInput').value = state.exam.title;
  el('numQSelect').value = String(state.exam.numQ);
  el('maxScoreInput').value = String(state.exam.maxScore);
  updatePointsPerQLabel();

  const grid = el('answerKeyGrid');
  grid.replaceChildren();
  for (let i = 0; i < state.exam.numQ; i++) {
    const row = document.createElement('div');
    row.className = 'key-row';
    const qn = document.createElement('span');
    qn.className = 'qnum';
    qn.textContent = 'Q' + (i + 1);
    row.append(qn);
    for (let c = 0; c < 4; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt-btn' + (state.exam.answerKey[i] === c ? ' picked' : '');
      btn.textContent = PocketOMR.CHOICES[c];
      btn.setAttribute('aria-pressed', state.exam.answerKey[i] === c ? 'true' : 'false');
      btn.addEventListener('click', () => {
        state.exam.answerKey[i] = c;
        regradeAllRecords();
        saveState();
        renderAnswerKey();
        renderPrintPreview();
      });
      row.append(btn);
    }
    grid.append(row);
  }
}

el('examTitleInput').addEventListener('input', () => {
  state.exam.title = el('examTitleInput').value.trim().slice(0, 40) || tr('examTitlePlaceholder');
  saveState();
  updateExamSpecBar();
  renderPrintPreview();
});

el('numQSelect').addEventListener('change', () => {
  const n = Number(el('numQSelect').value) || 10;
  const old = state.exam.answerKey;
  const next = defaultKeyFor(n);
  for (let i = 0; i < Math.min(old.length, n); i++) next[i] = old[i];
  state.exam.numQ = n;
  state.exam.answerKey = next;
  // Re-align existing records length if any
  for (const r of state.records) {
    while (r.answers.length < n) r.answers.push(-1);
    if (r.answers.length > n) r.answers = r.answers.slice(0, n);
  }
  regradeAllRecords();
  saveState();
  updateExamSpecBar();
  renderAnswerKey();
  renderPrintPreview();
  if (!isCameraActive && !lastScanRecordId) drawIdleViewport();
});

el('maxScoreInput').addEventListener('change', () => {
  const v = Math.max(5, Math.min(1000, Number(el('maxScoreInput').value) || 100));
  state.exam.maxScore = v;
  el('maxScoreInput').value = String(v);
  regradeAllRecords();
  saveState();
  updateExamSpecBar();
  updatePointsPerQLabel();
  renderClassPanel();
});

el('btnResetKey').addEventListener('click', () => {
  state.exam.answerKey = defaultKeyFor(state.exam.numQ);
  regradeAllRecords();
  saveState();
  renderAnswerKey();
  renderPrintPreview();
  showToast(tr('presetDemoKey'));
});

function rebuildGradedAssets(rec) {
  const entry = currentWarpCache.get(rec.id);
  if (!entry || !entry.warpedRGBA) return;
  const layout = entry.layout && entry.layout.numQ === state.exam.numQ
    ? entry.layout
    : PocketOMR.getBubbleLayout(state.exam.numQ);
  const { thumb, canvas } = makeGradedThumb(entry.warpedRGBA, layout, rec);
  entry.layout = layout;
  entry.gradedCanvas = canvas;
  if (thumb) rec.thumb = thumb;
}

function regradeAllRecords() {
  for (const r of state.records) {
    const g = PocketOMR.gradeAnswers(r.answers, state.exam.answerKey, state.exam.maxScore);
    Object.assign(r, {
      score: g.score,
      maxScore: g.maxScore,
      correct: g.correct,
      wrong: g.wrong,
      blank: g.blank,
      ambig: g.ambig,
      items: g.items
    });
    rebuildGradedAssets(r);
  }
  updateClassBadge();
  if (lastScanRecordId) renderLastScanCard();
  if (detailDialog.open && activeRecordId) {
    const activeRec = state.records.find(r => r.id === activeRecordId);
    if (activeRec) renderDetailModal(activeRec);
  }
}

function updateClassBadge() {
  el('classCountBadge').textContent = String(state.records.length);
}

// Record creation & persistence
function makeGradedThumb(warpedRGBA, layout, grade) {
  if (!warpedRGBA) return { thumb: '', canvas: null };
  const full = PocketOMR.renderGradedStripCanvas(warpedRGBA, layout, grade);
  // Downscale thumbnail for browser storage efficiency (~12-18KB JPEG)
  const tc = document.createElement('canvas');
  tc.width = 490;
  tc.height = 85;
  tc.getContext('2d').drawImage(full, 0, 0, tc.width, tc.height);
  return { thumb: tc.toDataURL('image/jpeg', 0.72), canvas: full };
}

function commitScan(scanResult, allowOverwrite, extraOpts) {
  if (scanResult.isKey) {
    const picked = scanResult.answers.map(a => (a >= 0 && a < 4 ? a : 0));
    state.exam.answerKey = picked;
    regradeAllRecords();
    saveState();
    renderAnswerKey();
    setStatus(tr('statusKeyScanned', { n: picked.length }), 'ok');
    playChime('ok');
    showToast(tr('statusKeyScanned', { n: picked.length }));
    return null;
  }

  const grade = PocketOMR.gradeAnswers(scanResult.answers, state.exam.answerKey, state.exam.maxScore);
  const existing = scanResult.seat ? state.records.find(r => r.seat === scanResult.seat) : null;

  if (existing && !allowOverwrite) {
    pendingDuplicate = { scanResult, existingId: existing.id };
    el('dupActionRow').hidden = false;
    el('btnUpdateDup').textContent = tr('updateExisting', { seat: scanResult.seat });
    setStatus(tr('statusDuplicate', { seat: scanResult.seat }), 'warn');
    playChime('dup');
    return existing;
  }

  pendingDuplicate = null;
  el('dupActionRow').hidden = true;

  const id = existing ? existing.id : 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const { thumb, canvas } = makeGradedThumb(scanResult.warpedRGBA, scanResult.layout, grade);
  if (scanResult.warpedRGBA || canvas) {
    currentWarpCache.set(id, {
      warpedRGBA: scanResult.warpedRGBA || null,
      layout: scanResult.layout || null,
      gradedCanvas: canvas || null
    });
  }

  const rec = {
    id,
    seat: scanResult.seat || '',
    answers: scanResult.answers.slice(),
    gradedAt: new Date().toISOString(),
    gradedDate: new Date().toLocaleDateString(activeLang() === 'zh-TW' ? 'zh-TW' : 'en-CA'),
    flipped: Boolean(scanResult.flipped),
    isDemo: Boolean(extraOpts?.isDemo),
    thumb,
    ...grade
  };

  if (existing) {
    const idx = state.records.findIndex(r => r.id === existing.id);
    if (idx >= 0) state.records[idx] = rec;
  } else {
    state.records.push(rec);
  }
  lastScanRecordId = rec.id;
  saveState();
  updateClassBadge();
  renderLastScanCard();

  const seatDisp = rec.seat || '--';
  const statusMsg = rec.ambig > 0
    ? `${tr('statusLocked', { seat: seatDisp, score: rec.score })} · ${tr('statusNeedReview', { n: rec.ambig })}`
    : tr('statusLocked', { seat: seatDisp, score: rec.score }) + (rec.flipped ? ' · ' + tr('statusFlipped') : '');
  setStatus(statusMsg, rec.ambig > 0 ? 'warn' : 'ok');
  playChime(rec.ambig > 0 ? 'warn' : 'ok');
  return rec;
}

function renderLastScanCard() {
  const rec = state.records.find(r => r.id === lastScanRecordId);
  const card = el('lastScanCard');
  if (!rec) { card.hidden = true; return; }
  card.hidden = false;
  el('lastSeatInput').value = rec.seat;
  el('lastScoreVal').textContent = String(rec.score);
  el('lastScoreMax').textContent = '/' + rec.maxScore;

  const flagged = rec.items.filter(it => it.verdict === 'ambig');
  const wrap = el('reviewStripWrap');
  const rows = el('reviewRows');
  rows.replaceChildren();
  if (flagged.length === 0) {
    wrap.hidden = true;
  } else {
    wrap.hidden = false;
    for (const item of flagged) {
      const r = document.createElement('div');
      r.className = 'review-row';
      const qn = document.createElement('span');
      qn.className = 'qnum';
      qn.textContent = 'Q' + (item.index + 1);
      r.append(qn);
      for (let c = 0; c < 4; c++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'opt-btn' + (rec.answers[item.index] === c ? ' picked' : '');
        b.textContent = PocketOMR.CHOICES[c];
        b.addEventListener('click', () => updateRecordAnswer(rec.id, item.index, c));
        r.append(b);
      }
      const blankBtn = document.createElement('button');
      blankBtn.type = 'button';
      blankBtn.className = 'opt-btn' + (rec.answers[item.index] === -1 ? ' picked' : '');
      blankBtn.textContent = tr('clearBtn');
      blankBtn.addEventListener('click', () => updateRecordAnswer(rec.id, item.index, -1));
      r.append(blankBtn);
      rows.append(r);
    }
  }
}

function updateRecordAnswer(recordId, qIndex, choice) {
  const rec = state.records.find(r => r.id === recordId);
  if (!rec) return;
  rec.answers[qIndex] = choice;
  const g = PocketOMR.gradeAnswers(rec.answers, state.exam.answerKey, state.exam.maxScore);
  Object.assign(rec, g);
  rebuildGradedAssets(rec);
  saveState();
  renderLastScanCard();
  renderClassPanel();
  if (detailDialog.open && activeRecordId === recordId) renderDetailModal(rec);
}

el('lastSeatInput').addEventListener('change', () => {
  const rec = state.records.find(r => r.id === lastScanRecordId);
  if (!rec) return;
  const digits = el('lastSeatInput').value.replace(/\D/g, '').slice(0, 3);
  const nextSeat = digits ? digits.padStart(2, '0') : '';
  if (nextSeat && state.records.some(r => r.id !== rec.id && r.seat === nextSeat)) {
    el('lastSeatInput').value = rec.seat;
    showToast(tr('seatDuplicateToast', { seat: nextSeat }));
    return;
  }
  rec.seat = nextSeat;
  el('lastSeatInput').value = rec.seat;
  saveState();
  renderClassPanel();
});

el('btnUpdateDup').addEventListener('click', () => {
  if (!pendingDuplicate) return;
  commitScan(pendingDuplicate.scanResult, true);
});
el('btnSkipDup').addEventListener('click', () => {
  pendingDuplicate = null;
  el('dupActionRow').hidden = true;
  lastLockedSig = '';
  setStatus(tr('statusSearching'));
});
el('btnLastDetail').addEventListener('click', () => {
  const rec = state.records.find(r => r.id === lastScanRecordId);
  if (rec) openDetailModal(rec);
});

// Sound toggle
el('btnSound').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  el('btnSound').textContent = soundEnabled ? tr('soundOn') : tr('soundOff');
  el('btnSound').setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
  saveState();
});

// Pure AR viewport renderer (never mutates records or triggers duplicate checks)
function renderScanViewport(sourceCanvas, result, scale, isKeyScan) {
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;
  const view = el('scanCanvas');
  view.width = W;
  view.height = H;
  const vctx = view.getContext('2d');
  vctx.drawImage(sourceCanvas, 0, 0, W, H);
  if (!result || !result.found) return;

  vctx.save();
  vctx.strokeStyle = result.isKey ? '#225444' : '#189e5c';
  vctx.lineWidth = Math.max(3, W * 0.004);
  vctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const p = result.corners[i];
    const vx = p.x / scale, vy = p.y / scale;
    if (i === 0) vctx.moveTo(vx, vy);
    else vctx.lineTo(vx, vy);
  }
  vctx.closePath();
  vctx.stroke();
  vctx.restore();

  const grade = PocketOMR.gradeAnswers(result.answers, state.exam.answerKey, state.exam.maxScore);
  if (!result.isKey && !isKeyScan) {
    PocketOMR.drawARMarks(vctx, result.layout, grade, result.Hinv, 1 / scale, 1 / scale);
  }
}

// Live Camera + 2-frame Consensus Engine
function processCanvasFrame(sourceCanvas, isLive, isKeyScan, extraOpts) {
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;
  // Working downscale max width 760 for snappy pure-JS scanning
  const maxW = 760;
  const scale = W > maxW ? maxW / W : 1;
  const rw = Math.round(W * scale);
  const rh = Math.round(H * scale);
  const work = document.createElement('canvas');
  work.width = rw;
  work.height = rh;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(sourceCanvas, 0, 0, rw, rh);
  const imgData = wctx.getImageData(0, 0, rw, rh);

  const result = PocketOMR.analyzeImageData(imgData.data, rw, rh, state.exam.numQ, true);
  renderScanViewport(sourceCanvas, result, scale, isKeyScan);
  if (!isLive) setGuideVisible(false);

  if (!result.found) {
    consensusSig = '';
    consensusCount = 0;
    if (!isLive) {
      setStatus(tr('statusNotFound'), 'bad');
      playChime('warn');
    } else {
      setStatus(tr('statusSearching'));
    }
    return false;
  }

  if (isKeyScan) {
    result.isKey = true;
    commitScan(result, true, extraOpts);
    return true;
  }

  if (!isLive) {
    commitScan(result, Boolean(extraOpts?.allowOverwrite), extraOpts);
    return true;
  }

  // Live 2-frame consensus lock
  const sig = (result.seat || 'NOSEAT') + ':' + result.answers.join(',');
  const now = performance.now();
  if (sig === lastLockedSig && now - lastLockedAt < 2400) {
    return true;
  }
  if (sig === consensusSig) {
    consensusCount++;
  } else {
    consensusSig = sig;
    consensusCount = 1;
  }
  if (consensusCount >= 2) {
    lastLockedSig = sig;
    lastLockedAt = now;
    consensusCount = 0;
    commitScan(result, false, extraOpts);
  } else {
    setStatus(tr('statusLocking', { n: consensusCount }));
  }
  return true;
}

function stopCamera() {
  isCameraActive = false;
  if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) track.stop();
    cameraStream = null;
  }
  const vid = el('cameraVideo');
  vid.srcObject = null;
  el('btnToggleCam').textContent = tr('startCamera');
  setGuideVisible(!lastScanRecordId);
}

async function startCamera() {
  if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    el('camNotice').textContent = tr('camHttpWarn');
    setStatus(tr('camHttpWarn'), 'warn');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    el('camNotice').textContent = tr('camFallback');
    setStatus(tr('camFallback'), 'warn');
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    const vid = el('cameraVideo');
    vid.srcObject = cameraStream;
    await vid.play();
    isCameraActive = true;
    consensusSig = '';
    consensusCount = 0;
    setGuideVisible(true);
    el('btnToggleCam').textContent = tr('stopCamera');
    setStatus(tr('statusSearching'));

    const grab = document.createElement('canvas');
    const gctx = grab.getContext('2d');
    const loop = ts => {
      if (!isCameraActive) return;
      if (ts - lastFrameTime > 170 && vid.readyState >= 2 && vid.videoWidth > 0) {
        lastFrameTime = ts;
        grab.width = vid.videoWidth;
        grab.height = vid.videoHeight;
        gctx.drawImage(vid, 0, 0);
        processCanvasFrame(grab, true, false);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  } catch (err) {
    const msg = err?.name === 'NotAllowedError' ? tr('camPermissionDenied') : tr('camFallback');
    el('camNotice').textContent = msg;
    setStatus(msg, 'warn');
  }
}

el('btnToggleCam').addEventListener('click', () => {
  if (isCameraActive) stopCamera();
  else startCamera();
});

// Static photo upload fallback (grading & teacher KEY scan)
function handlePhotoFile(file, isKeyScan) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const maxDim = 1400;
      const sc = Math.max(img.width, img.height) > maxDim ? maxDim / Math.max(img.width, img.height) : 1;
      c.width = Math.round(img.width * sc);
      c.height = Math.round(img.height * sc);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      if (isCameraActive) stopCamera();
      switchTab('scan');
      processCanvasFrame(c, false, isKeyScan);
    };
    img.setAttribute('src', reader.result);
  };
  reader.readAsDataURL(file);
}
el('photoInput').addEventListener('change', e => {
  handlePhotoFile(e.target.files?.[0], false);
  e.target.value = '';
});
el('keyPhotoInput').addEventListener('change', e => {
  handlePhotoFile(e.target.files?.[0], true);
  e.target.value = '';
});

// Realistic Sample / Demo Mode (feeds real synthetic tilted/shadowed frames through PocketOMR!)
function buildDemoStudent(idx, seatOffset) {
  const key = state.exam.answerKey;
  const n = state.exam.numQ;
  const seat = Math.min(99, (seatOffset || 0) + (idx % 5) + 1);
  const ans = key.slice();
  const trapQ = Math.min(n - 1, Math.floor(n * 0.5)); // deliberate class misconception question
  const trapChoice = (key[trapQ] + 1) % 4;

  let ink = '#2d3134'; // 2B graphite
  let upsideDown = false;
  if (idx % 5 === 0) {
    // High score + 1 deliberate ambiguous smudge for immediate Quick Review demo!
    if (n > 2) ans[2] = [[key[2], 0.55], [(key[2] + 2) % 4, 0.52]];
  } else if (idx % 5 === 1) {
    // Common misconception + one careless miss
    ans[trapQ] = trapChoice;
    ans[0] = (key[0] + 2) % 4;
    ink = '#233b6e'; // blue ballpoint pen
  } else if (idx % 5 === 2) {
    // Common misconception + blank last question + 180° upside-down test!
    ans[trapQ] = trapChoice;
    ans[n - 1] = -1;
    upsideDown = true;
  } else if (idx % 5 === 3) {
    // Common misconception + 2 misses
    ans[trapQ] = trapChoice;
    if (n > 1) ans[1] = (key[1] + 3) % 4;
    if (n > 4) ans[4] = (key[4] + 1) % 4;
    ink = '#24292c';
  } else {
    // Perfect paper!
  }
  return { seatNum: seat, filledAnswers: ans, inkColor: ink, upsideDown };
}

el('btnDemoOne').addEventListener('click', () => {
  if (isCameraActive) stopCamera();
  const hasReal = state.records.some(r => !r.isDemo);
  const offset = hasReal ? 90 : 0;
  const spec = buildDemoStudent(demoCounter++, offset);
  const frame = PocketSheet.generateSyntheticExamFrame({
    numQ: state.exam.numQ,
    seatNum: spec.seatNum,
    title: state.exam.title,
    seatWord: tr('seatWord'),
    nameWord: tr('nameWord'),
    filledAnswers: spec.filledAnswers,
    inkColor: spec.inkColor,
    upsideDown: spec.upsideDown,
    shadow: true
  });
  processCanvasFrame(frame, false, false, { isDemo: true, allowOverwrite: true });
  if (hasReal) showToast(tr('demoProtectedToast', { range: String(spec.seatNum).padStart(2, '0') }));
});

el('btnDemoBatch').addEventListener('click', () => {
  if (isCameraActive) stopCamera();
  const hasReal = state.records.some(r => !r.isDemo);
  const offset = hasReal ? 90 : 0;
  let lastFrame = null;
  let lastRes = null;
  let lastScale = 1;
  for (let i = 0; i < 5; i++) {
    const spec = buildDemoStudent(i, offset);
    const frame = PocketSheet.generateSyntheticExamFrame({
      numQ: state.exam.numQ,
      seatNum: spec.seatNum,
      title: state.exam.title,
      seatWord: tr('seatWord'),
      nameWord: tr('nameWord'),
      filledAnswers: spec.filledAnswers,
      inkColor: spec.inkColor,
      upsideDown: spec.upsideDown,
      shadow: true
    });
    const maxW = 760;
    const scale = frame.width > maxW ? maxW / frame.width : 1;
    const work = document.createElement('canvas');
    work.width = Math.round(frame.width * scale);
    work.height = Math.round(frame.height * scale);
    work.getContext('2d').drawImage(frame, 0, 0, work.width, work.height);
    const imgData = work.getContext('2d').getImageData(0, 0, work.width, work.height);
    const res = PocketOMR.analyzeImageData(imgData.data, work.width, work.height, state.exam.numQ, true);
    if (res.found) {
      commitScan(res, true, { isDemo: true });
      lastFrame = frame;
      lastRes = res;
      lastScale = scale;
    }
  }
  demoCounter = Math.max(demoCounter, 5);
  if (lastFrame && lastRes) {
    renderScanViewport(lastFrame, lastRes, lastScale, false);
    setGuideVisible(false);
  }
  renderClassPanel();
  if (hasReal) {
    showToast(tr('demoProtectedToast', { range: '91–95' }));
  } else {
    showToast(tr('statCount') + ': ' + state.records.length);
  }
});

// Class Panel: Stats + Error Heatmap + Student Table
function renderClassPanel() {
  const recs = state.records;
  updateClassBadge();
  el('statCountVal').textContent = String(recs.length);
  if (!recs.length) {
    el('statAvgVal').textContent = '—';
    el('statHighVal').textContent = '—';
    el('statLowVal').textContent = '—';
    el('statReviewVal').textContent = '0';
  } else {
    const scores = recs.map(r => r.score);
    const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
    el('statAvgVal').textContent = String(avg);
    el('statHighVal').textContent = String(Math.max(...scores));
    el('statLowVal').textContent = String(Math.min(...scores));
    el('statReviewVal').textContent = String(recs.reduce((a, r) => a + (r.ambig || 0), 0));
  }

  // Error Heatmap sorted worst-first so teachers spot top misconceptions immediately
  const hm = el('heatmapList');
  hm.replaceChildren();
  if (!recs.length) {
    const p = document.createElement('p');
    p.className = 'hint-text';
    p.textContent = tr('heatmapEmpty');
    hm.append(p);
  } else {
    const rows = [];
    for (let q = 0; q < state.exam.numQ; q++) {
      let ok = 0, bad = 0, amb = 0;
      const dist = [0, 0, 0, 0, 0]; // A,B,C,D,blank
      for (const r of recs) {
        const it = r.items[q];
        if (!it) continue;
        if (it.verdict === 'ok') { ok++; dist[it.given]++; }
        else if (it.verdict === 'ambig') { amb++; }
        else if (it.verdict === 'blank') { bad++; dist[4]++; }
        else { bad++; if (it.given >= 0 && it.given < 4) dist[it.given]++; }
      }
      const total = Math.max(1, recs.length);
      const errRate = (bad + amb) / total;
      // Find top wrong choice
      let topWrongIdx = -1, topWrongCount = 0;
      for (let c = 0; c < 4; c++) {
        if (c === state.exam.answerKey[q]) continue;
        if (dist[c] > topWrongCount) { topWrongCount = dist[c]; topWrongIdx = c; }
      }
      rows.push({ q, ok, bad, amb, total, errRate, dist, topWrongIdx, topWrongCount });
    }
    rows.sort((a, b) => b.errRate - a.errRate || a.q - b.q);
    for (const r of rows) {
      const card = document.createElement('div');
      card.className = 'heat-row';
      const top = document.createElement('div');
      top.className = 'heat-top';
      const title = document.createElement('strong');
      title.textContent = `Q${r.q + 1} · ${tr('tabKey')} ${PocketOMR.CHOICES[state.exam.answerKey[r.q]]}`;
      const rate = document.createElement('span');
      rate.textContent = `${Math.round((r.ok / r.total) * 100)}% ${tr('correctLabel')} (${r.ok}/${r.total})`;
      top.append(title, rate);

      const bar = document.createElement('div');
      bar.className = 'heat-bar';
      const okSeg = document.createElement('div');
      okSeg.className = 'seg-ok';
      okSeg.style.width = `${(r.ok / r.total) * 100}%`;
      const badSeg = document.createElement('div');
      badSeg.className = 'seg-bad';
      badSeg.style.width = `${(r.bad / r.total) * 100}%`;
      const ambSeg = document.createElement('div');
      ambSeg.className = 'seg-amb';
      ambSeg.style.width = `${(r.amb / r.total) * 100}%`;
      bar.append(okSeg, badSeg, ambSeg);

      const meta = document.createElement('div');
      meta.className = 'heat-meta';
      const distText = document.createElement('span');
      distText.dir = 'ltr';
      distText.textContent = `A:${r.dist[0]}  B:${r.dist[1]}  C:${r.dist[2]}  D:${r.dist[3]}  —:${r.dist[4]}`;
      meta.append(distText);
      if (r.topWrongCount > 0) {
        const trap = document.createElement('span');
        trap.className = 'trap-badge';
        trap.textContent = tr('heatmapMisconception', {
          opt: PocketOMR.CHOICES[r.topWrongIdx],
          pct: Math.round((r.topWrongCount / r.total) * 100)
        });
        meta.append(trap);
      }
      card.append(top, bar, meta);
      hm.append(card);
    }
  }

  // Student list
  const list = el('studentList');
  list.replaceChildren();
  const sorted = recs.slice().sort((a, b) => {
    if (sortMode === 'score') return b.score - a.score || (a.seat || '').localeCompare(b.seat || '');
    return (a.seat || 'zz').localeCompare(b.seat || 'zz', undefined, { numeric: true });
  });
  for (const r of sorted) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'student-row';
    const left = document.createElement('div');
    left.className = 's-left';
    const pill = document.createElement('span');
    pill.className = 'seat-pill';
    pill.textContent = r.seat ? '#' + r.seat : tr('unassignedSeat');
    const info = document.createElement('div');
    const meta = document.createElement('span');
    meta.className = 's-meta';
    meta.textContent = `${tr('correctLabel')} ${r.correct}/${state.exam.numQ}`;
    info.append(meta);
    left.append(pill, info);
    if (r.ambig > 0) {
      const fl = document.createElement('span');
      fl.className = 'flag-dot';
      fl.textContent = `? ${r.ambig}`;
      left.append(fl);
    }
    const sc = document.createElement('span');
    sc.className = 's-score' + (r.score < r.maxScore * 0.6 ? ' low' : '');
    sc.dir = 'ltr';
    sc.textContent = String(r.score);
    btn.append(left, sc);
    btn.addEventListener('click', () => openDetailModal(r));
    list.append(btn);
  }
}

el('btnSortSeat').addEventListener('click', () => {
  sortMode = 'seat';
  el('btnSortSeat').classList.add('active');
  el('btnSortScore').classList.remove('active');
  renderClassPanel();
});
el('btnSortScore').addEventListener('click', () => {
  sortMode = 'score';
  el('btnSortScore').classList.add('active');
  el('btnSortSeat').classList.remove('active');
  renderClassPanel();
});

// CSV Export (UTF-8 BOM so Excel opens Traditional Chinese cleanly)
function triggerDownload(url, filename) {
  const a = document.createElement('a');
  a.setAttribute('href', url);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
}

el('btnExportCsv').addEventListener('click', () => {
  if (!state.records.length) { showToast(tr('noRecordsToast')); return; }
  const qHeaders = [];
  for (let i = 0; i < state.exam.numQ; i++) qHeaders.push('Q' + (i + 1));
  const header = ['Seat', 'Score', 'MaxScore', 'Correct', 'Wrong', 'Blank', 'Unclear', ...qHeaders, 'GradedAt'];
  const csvEsc = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  const rows = [header.map(csvEsc).join(',')];
  const sorted = state.records.slice().sort((a, b) => (a.seat || 'zz').localeCompare(b.seat || 'zz', undefined, { numeric: true }));
  for (const r of sorted) {
    const qVals = r.answers.map(a => (a >= 0 ? PocketOMR.CHOICES[a] : (a === -1 ? '' : '?')));
    rows.push([r.seat || '', r.score, r.maxScore, r.correct, r.wrong, r.blank, r.ambig, ...qVals, r.gradedAt].map(csvEsc).join(','));
  }
  const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeName = (state.exam.title || 'pocket-omr').replace(/[^\w\u4e00-\u9fff-]+/g, '_');
  triggerDownload(url, safeName + '_scores.csv');
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast(tr('csvExportedToast'));
});

el('btnBackupJson').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ schemaVersion: SCHEMA_VERSION, exam: state.exam, records: state.records }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, 'pocket-omr-backup.json');
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});

el('restoreJsonInput').addEventListener('change', e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || ''));
      if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION || !parsed.exam || !Array.isArray(parsed.records)) {
        showToast(tr('invalidBackupToast'));
        return;
      }
      const numQ = [5, 10, 15, 20].includes(Number(parsed.exam.numQ)) ? Number(parsed.exam.numQ) : 10;
      const key = Array.isArray(parsed.exam.answerKey) && parsed.exam.answerKey.length === numQ
        ? parsed.exam.answerKey.map(v => (v >= 0 && v < 4 ? v : 0))
        : defaultKeyFor(numQ);
      const cleanRecords = parsed.records
        .filter(r => r && typeof r.id === 'string' && Array.isArray(r.answers))
        .map(r => {
          const answers = r.answers.slice(0, numQ).map(a => (a >= -2 && a <= 3 ? a : -1));
          while (answers.length < numQ) answers.push(-1);
          return {
            id: r.id,
            seat: String(r.seat || '').slice(0, 6),
            answers,
            gradedAt: typeof r.gradedAt === 'string' ? r.gradedAt : new Date().toISOString(),
            gradedDate: typeof r.gradedDate === 'string' ? r.gradedDate : '',
            flipped: Boolean(r.flipped),
            isDemo: Boolean(r.isDemo),
            thumb: typeof r.thumb === 'string' ? r.thumb : ''
          };
        });

      undoSnapshot = {
        exam: { ...state.exam, answerKey: state.exam.answerKey.slice() },
        records: state.records.slice()
      };
      state.exam = {
        title: String(parsed.exam.title || DEFAULT_EXAM.title).slice(0, 40),
        numQ,
        maxScore: Math.max(5, Math.min(1000, Number(parsed.exam.maxScore) || 100)),
        answerKey: key
      };
      state.records = cleanRecords;
      lastScanRecordId = cleanRecords.length ? cleanRecords[cleanRecords.length - 1].id : null;
      currentWarpCache.clear();
      regradeAllRecords();
      saveState();
      updateExamSpecBar();
      renderAnswerKey();
      renderClassPanel();
      renderPrintPreview();
      showToast(tr('restoredBackupToast', { n: state.records.length }), true);
    } catch {
      showToast(tr('invalidBackupToast'));
    }
  };
  reader.readAsText(file);
});

el('btnClearAll').addEventListener('click', () => {
  if (!state.records.length) { showToast(tr('noRecordsToast')); return; }
  undoSnapshot = { records: state.records.slice(), exam: null };
  state.records = [];
  lastScanRecordId = null;
  saveState();
  renderLastScanCard();
  renderClassPanel();
  if (!isCameraActive) drawIdleViewport();
  showToast(tr('clearedToast'), true);
});

el('toastUndoBtn').addEventListener('click', () => {
  if (!undoSnapshot) return;
  if (undoSnapshot.exam) {
    state.exam = undoSnapshot.exam;
    updateExamSpecBar();
    renderAnswerKey();
    renderPrintPreview();
  }
  state.records = undoSnapshot.records;
  undoSnapshot = null;
  saveState();
  renderLastScanCard();
  renderClassPanel();
  hideToast();
  showToast(tr('restoredToast'));
});

// Student Detail & Parent Card Modal
function drawParentCard(rec, imgObj) {
  const target = el('parentCardCanvas');
  const card = PocketSheet.renderParentCardCanvas(
    { ...rec, gradedImg: imgObj || null },
    state.exam,
    {
      seat: tr('seatWord'),
      unassigned: tr('unassignedSeat'),
      correct: tr('correctLabel'),
      wrong: tr('wrongLabel'),
      blank: tr('blankLabel'),
      ambig: tr('ambigLabel'),
      review: tr('reviewLabel'),
      perfect: tr('perfectLabel'),
      privacyNote: tr('privacyCardNote')
    }
  );
  const ctx = target.getContext('2d');
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(card, 0, 0);
}

function renderDetailModal(rec) {
  activeRecordId = rec.id;
  el('detailMeta').textContent = `${rec.seat ? '#' + rec.seat : tr('unassignedSeat')} · ${rec.score} / ${rec.maxScore}`;

  const cachedEntry = currentWarpCache.get(rec.id);
  const cachedCanvas = cachedEntry?.gradedCanvas || null;
  if (cachedCanvas) {
    drawParentCard(rec, cachedCanvas);
  } else if (rec.thumb) {
    const img = new Image();
    img.onload = () => drawParentCard(rec, img);
    img.setAttribute('src', rec.thumb);
  } else {
    drawParentCard(rec, null);
  }

  const grid = el('detailGrid');
  grid.replaceChildren();
  for (let i = 0; i < state.exam.numQ; i++) {
    const item = rec.items[i];
    const row = document.createElement('div');
    row.className = 'key-row status-' + (item?.verdict === 'ok' ? 'ok' : item?.verdict === 'ambig' ? 'ambig' : 'wrong');
    const qn = document.createElement('span');
    qn.className = 'qnum';
    qn.textContent = 'Q' + (i + 1);
    row.append(qn);
    for (let c = 0; c < 4; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt-btn' + (rec.answers[i] === c ? ' picked' : '');
      btn.textContent = PocketOMR.CHOICES[c];
      btn.addEventListener('click', () => updateRecordAnswer(rec.id, i, c));
      row.append(btn);
    }
    const blankBtn = document.createElement('button');
    blankBtn.type = 'button';
    blankBtn.className = 'opt-btn' + (rec.answers[i] === -1 ? ' picked' : '');
    blankBtn.textContent = '—';
    blankBtn.setAttribute('aria-label', tr('clearBtn'));
    blankBtn.title = tr('clearBtn');
    blankBtn.addEventListener('click', () => updateRecordAnswer(rec.id, i, -1));
    row.append(blankBtn);
    const tag = document.createElement('span');
    tag.className = 'ans-tag';
    tag.textContent = PocketOMR.CHOICES[state.exam.answerKey[i]];
    row.append(tag);
    grid.append(row);
  }
}

function openDetailModal(rec) {
  renderDetailModal(rec);
  detailDialog.showModal();
}

el('btnDownloadCard').addEventListener('click', () => {
  const rec = state.records.find(r => r.id === activeRecordId);
  if (!rec) return;
  const dataUrl = el('parentCardCanvas').toDataURL('image/png');
  triggerDownload(dataUrl, `pocket-omr_seat_${rec.seat || 'card'}.png`);
  showToast(tr('cardSavedToast'));
});

el('btnShareCard').addEventListener('click', async () => {
  const rec = state.records.find(r => r.id === activeRecordId);
  if (!rec) return;
  const canvas = el('parentCardCanvas');
  if (navigator.canShare && canvas.toBlob) {
    canvas.toBlob(async blob => {
      if (!blob) return;
      const file = new File([blob], `pocket-omr_seat_${rec.seat || 'card'}.png`, { type: 'image/png' });
      try {
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: `${state.exam.title} #${rec.seat || ''}` });
          return;
        }
      } catch { /* fallback to download */ }
      el('btnDownloadCard').click();
    }, 'image/png');
  } else {
    el('btnDownloadCard').click();
  }
});

el('btnDeleteRecord').addEventListener('click', () => {
  if (!activeRecordId) return;
  const target = state.records.find(r => r.id === activeRecordId);
  if (!target) return;
  undoSnapshot = { records: state.records.slice(), exam: null };
  const seatDisp = target.seat || '--';
  state.records = state.records.filter(r => r.id !== activeRecordId);
  if (lastScanRecordId === activeRecordId) lastScanRecordId = null;
  saveState();
  detailDialog.close();
  renderLastScanCard();
  renderClassPanel();
  showToast(tr('deletedRecordToast', { seat: seatDisp }), true);
});

// Print Strip Generator Panel
function currentPrintOpts() {
  return {
    numQ: state.exam.numQ,
    title: state.exam.title,
    startSeat: Math.max(1, Math.min(99, Number(el('printStartInput').value) || 1)),
    totalStrips: Number(el('printCountSelect').value) || 8,
    blankSeats: el('printBlankCheck').checked,
    includeKey: el('printKeyCheck').checked,
    answerKey: state.exam.answerKey,
    sheetHeader: tr('printSheetHeader') + ' · ' + state.exam.title,
    scaleNote: tr('printScaleNote'),
    keyLabel: tr('printKeyLabel'),
    seatWord: tr('seatWord'),
    nameWord: tr('nameWord'),
    hintText: tr('printHintText', { n: state.exam.numQ })
  };
}

function renderPrintPreview() {
  const c = el('printPreviewCanvas');
  const ctx = c.getContext('2d');
  const opts = currentPrintOpts();
  ctx.clearRect(0, 0, c.width, c.height);
  PocketSheet.drawStrip(ctx, 0, 0, PocketOMR.PX_PER_MM, {
    numQ: opts.numQ,
    seatNum: opts.blankSeats ? 0 : opts.startSeat,
    isKey: false,
    title: opts.title,
    seatWord: opts.seatWord,
    nameWord: opts.nameWord,
    hintText: opts.hintText,
    cutLine: true
  });
}

for (const id of ['printStartInput', 'printCountSelect', 'printBlankCheck', 'printKeyCheck']) {
  el(id).addEventListener('change', renderPrintPreview);
}

el('btnDownloadPdf').addEventListener('click', () => {
  const opts = currentPrintOpts();
  const blob = PocketSheet.generateA4PdfBlob(opts);
  const url = URL.createObjectURL(blob);
  const safeName = (opts.title || 'pocket-omr').replace(/[^\w\u4e00-\u9fff-]+/g, '_');
  triggerDownload(url, `${safeName}_A4_8up.pdf`);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  showToast(tr('pdfSavedToast'));
});

el('btnDownloadPng').addEventListener('click', () => {
  const opts = currentPrintOpts();
  const dataUrl = PocketSheet.generateHeaderStripDataURL({
    numQ: opts.numQ,
    seatNum: opts.blankSeats ? 0 : opts.startSeat,
    title: opts.title,
    seatWord: opts.seatWord,
    nameWord: opts.nameWord,
    hintText: opts.hintText
  });
  const safeName = (opts.title || 'pocket-omr').replace(/[^\w\u4e00-\u9fff-]+/g, '_');
  triggerDownload(dataUrl, `${safeName}_header_strip.png`);
  showToast(tr('pngSavedToast'));
});

// Boot
translateUI();
drawIdleViewport();
updateClassBadge();
