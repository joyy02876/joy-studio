import { Renderer } from './gl.js';
import { createSlider } from './sliders.js';
import { parsePresetXmp, buildPresetXmp, ratingXmp, HSL_CHANNELS } from './xmp.js';
import { t, getLang, setLang, applyI18n } from './i18n.js';
import { listLocal, putLocal, importFile, isSupported } from './library.js';
import { createWheel } from './wheels.js';

const HSL_KEYS = HSL_CHANNELS.map(([key]) => key);
const GRADES = ['shadows', 'midtones', 'highlights', 'global'];
const NUMERIC_KEYS = [
  'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'temp', 'tint', 'vibrance', 'saturation', 'vignette', 'grain',
];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function hslZero() {
  return Object.fromEntries(HSL_KEYS.map((k) => [k, { h: 0, s: 0, l: 0 }]));
}

function gradeZero() {
  return {
    shadows: { h: 0, s: 0, l: 0 }, midtones: { h: 0, s: 0, l: 0 },
    highlights: { h: 0, s: 0, l: 0 }, global: { h: 0, s: 0, l: 0 },
    blend: 50, balance: 0,
  };
}

function newEdit() {
  return {
    exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    temp: 0, tint: 0, vibrance: 0, saturation: 0, vignette: 0, grain: 0, bw: false,
    hsl: hslZero(), grading: gradeZero(),
  };
}

const DEFAULTS = newEdit();

const SLIDERS = [
  { group: 'light', key: 'exposure', min: -2, max: 2, step: 0.01,
    format: (v) => (v > 0 ? '+' : '') + v.toFixed(2) },
  { group: 'light', key: 'contrast' },
  { group: 'light', key: 'highlights' },
  { group: 'light', key: 'shadows' },
  { group: 'light', key: 'whites' },
  { group: 'light', key: 'blacks' },
  { group: 'color', key: 'temp' },
  { group: 'color', key: 'tint' },
  { group: 'color', key: 'vibrance' },
  { group: 'color', key: 'saturation' },
  { group: 'effects', key: 'vignette' },
  { group: 'effects', key: 'grain' },
];

const BUILTIN_PRESETS = [
  { id: 'punchy', name: 'Punchy', adj: { contrast: 18, highlights: -12, shadows: 8, blacks: -6, vibrance: 22, saturation: 4, vignette: 6 } },
  { id: 'golden', name: 'Golden', adj: { temp: 30, tint: 5, contrast: 8, highlights: -10, vibrance: 14, vignette: 5, grain: 3 } },
  { id: 'cobalt', name: 'Cobalt', adj: { temp: -30, tint: -4, contrast: 8, shadows: 10, vibrance: 10 } },
  { id: 'faded', name: 'Faded', adj: { contrast: -16, blacks: 24, shadows: 16, highlights: -10, saturation: -14, grain: 8 } },
  { id: 'cinema', name: 'Cinema', adj: { contrast: 10, highlights: -16, shadows: 10, vibrance: -6 }, grading: { shadows: { h: 205, s: 28, l: -2 }, highlights: { h: 38, s: 22, l: 2 }, midtones: { h: 0, s: 0, l: 0 }, global: { h: 0, s: 0, l: 0 }, blend: 60, balance: 0 } },
  { id: 'mono', name: 'Mono', adj: { bw: true, contrast: 18, highlights: -8, blacks: -10, grain: 5 } },
  { id: 'film', name: 'Film', adj: { temp: 10, tint: 4, contrast: -4, highlights: -8, shadows: 6, vibrance: 6, grain: 12, vignette: 8 } },
];

const GROUP_COLORS = ['#4c9ffe', '#f2b84b', '#3ecf8e', '#c084fc', '#f472b6', '#f97316'];
const SHORTCUTS = [
  ['← → ↑ ↓', 'help.arrows'],
  ['Space', 'help.space'],
  ['Enter', 'help.enter'],
  ['2 3 4', 'help.digits'],
  ['1 2 3 4', 'help.digits'],
  ['G', 'help.g'],
  ['C', 'help.c'],
  ['Ctrl + click', 'help.c'],
  ['V', 'help.v'],
  ['Z', 'help.z'],
  ['N', 'help.n'],
  ['B', 'help.b'],
  ['F', 'help.f'],
  ['Ctrl + S', 'help.s'],
  ['?', 'help.question'],
  ['Esc', 'help.esc'],
];

const INT = (v) => (v > 0 ? `+${v}` : `${v}`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (sel) => document.querySelector(sel);
const extOf = (p) => ((p.file.match(/\.([^.]+)$/) || [])[1] || (p.raw ? 'RAW' : 'IMG')).toUpperCase();
const baseName = (p) => p.file.split('/').pop();

function pickNames(list) {
  const bases = list.map(baseName);
  const tally = new Map();
  bases.forEach((b) => tally.set(b, (tally.get(b) || 0) + 1));
  return list.map((p, i) => {
    if (tally.get(bases[i]) === 1) return bases[i];
    const dir = p.file.split('/').slice(0, -1).filter((s) => s !== 'RAW').join('/');
    return dir ? `${dir}/${bases[i]}` : bases[i];
  });
}
const timeOf = (p) => p.time || 0;

const els = {
  viewCull: $('#view-cull'),
  viewEdit: $('#view-edit'),
  stages: $('#stages'),
  status: $('#status'),
  save: $('#btn-save'),
  help: $('#btn-help'),
  grid: $('#grid'),
  show: $('#f-show'),
  sort: $('#f-sort'),
  gap: $('#f-gap'),
  size: $('#f-size'),
  large: $('#btn-large'),
  side2: $('#btn-side2'),
  side4: $('#btn-side4'),
  group: $('#btn-group'),
  pinBox: $('#pin-box'),
  pinText: $('#pin-text'),
  pin: $('#btn-pin'),
  pinClear: $('#btn-pin-clear'),
  next: $('#btn-next'),
  developBtn: $('#btn-develop'),
  count: $('#count'),
  addFiles: $('#btn-add-files'),
  addFolder: $('#btn-add-folder'),
  lang: $('#btn-lang'),
  stage: $('#stage'),
  canvas: $('#canvas'),
  stageInfo: $('#stage-info'),
  panelScroll: $('#panel-scroll'),
  photoTitle: $('#photo-title'),
  photoMeta: $('#photo-meta'),
  filmstrip: $('#filmstrip'),
  before: $('#btn-before'),
  reset: $('#btn-reset'),
  export: $('#btn-export'),
  toast: $('#toast'),
  cullTab: document.querySelector('[data-tab="cull"]'),
  editTab: document.querySelector('[data-tab="edit"]'),
  viewer: $('#viewer'),
  vInfo: $('#v-info'),
  vBack: $('#v-back'),
  vGroup: $('#v-group'),
  vZoom: $('#v-zoom'),
  vDevelop: $('#v-develop'),
  panes: $('#panes'),
  modal: $('#modal'),
  modalBox: $('#modal-box'),
};

const state = {
  view: 'cull',
  current: null,
  selected: null,
  lastPreset: null,
  activeMix: 'red',
  activeGrade: 'shadows',
};

const cull = {
  stages: [new Set()],
  round: 0,
  show: 'all',
  sort: 'time',
  gap: 2,
  size: 210,
  cursor: 0,
  view: 'grid',
  n: 1,
  group: false,
  pinMode: false,
  zoom: false,
  pin: [],
};

let photos = [];
let sorted = [];
const sliderEls = new Map();
const sliderExtras = [];
let bwInput = null;
let mixSliders = null;
let gradeSliders = null;
let gradeWheel = null;
let fileInput = null;
let folderInput = null;

const edits = readStore('joy.edits.v1', {});
const importedPresets = readStore('joy.presets.v1', []);

let renderer = null;
let currentImage = null;
let renderQueued = false;
let saveTimer = 0;
const imageCache = new Map();
let syncing = false;

/* ----------------------------------------------------------- persistence */
function readStore(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

function saveStore() {
  try {
    localStorage.setItem('joy.edits.v1', JSON.stringify(edits));
  } catch {
    /* private mode: keep edits in memory */
  }
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveStore, 250);
}

function normalizeEdit(raw = {}) {
  const e = newEdit();
  for (const k of NUMERIC_KEYS) if (Number.isFinite(raw[k])) e[k] = raw[k];
  e.bw = !!raw.bw;
  if (raw.hsl) {
    for (const c of HSL_KEYS) {
      const v = raw.hsl[c];
      if (!v) continue;
      if (Number.isFinite(v.h)) e.hsl[c].h = clamp(v.h, -100, 100);
      if (Number.isFinite(v.s)) e.hsl[c].s = clamp(v.s, -100, 100);
      if (Number.isFinite(v.l)) e.hsl[c].l = clamp(v.l, -100, 100);
    }
  }
  if (raw.grading) {
    for (const g of GRADES) {
      const v = raw.grading[g];
      if (!v) continue;
      if (Number.isFinite(v.h)) e.grading[g].h = clamp(v.h, 0, 360);
      if (Number.isFinite(v.s)) e.grading[g].s = clamp(v.s, 0, 100);
      if (Number.isFinite(v.l)) e.grading[g].l = clamp(v.l, -100, 100);
    }
    if (Number.isFinite(raw.grading.blend)) e.grading.blend = clamp(raw.grading.blend, 0, 100);
    if (Number.isFinite(raw.grading.balance)) e.grading.balance = clamp(raw.grading.balance, -100, 100);
  }
  return e;
}

function ensureEdit(id) {
  const edit = normalizeEdit(edits[id]);
  edits[id] = edit;
  return edit;
}

function applyEdit(target, source) {
  const next = normalizeEdit(source);
  for (const k of NUMERIC_KEYS) target[k] = next[k];
  target.bw = next.bw;
  target.hsl = next.hsl;
  target.grading = next.grading;
  return target;
}

/* ---------------------------------------------------------------- helpers */
const photoById = (id) => photos.find((p) => p.id === id);

function loadImage(src) {
  if (imageCache.has(src)) return imageCache.get(src);
  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Image failed: ${src}`));
    img.src = src;
  });
  imageCache.set(src, promise);
  return promise;
}

function toGL(edit) {
  const e = normalizeEdit(edit);
  return {
    ev: e.exposure,
    contrast: e.contrast / 100,
    highlights: e.highlights / 100,
    shadows: e.shadows / 100,
    whites: e.whites / 100,
    blacks: e.blacks / 100,
    temp: e.temp / 100,
    tint: e.tint / 100,
    vibrance: e.vibrance / 100,
    saturation: e.saturation / 100,
    vignette: e.vignette / 100,
    grain: e.grain / 100,
    bw: !!e.bw,
    hslHue: new Float32Array(HSL_KEYS.map((k) => e.hsl[k].h / 100)),
    hslSat: new Float32Array(HSL_KEYS.map((k) => e.hsl[k].s / 100)),
    hslLum: new Float32Array(HSL_KEYS.map((k) => e.hsl[k].l / 100)),
    grade: new Float32Array(GRADES.flatMap((g) => [e.grading[g].h / 360, e.grading[g].s / 100, e.grading[g].l / 100])),
    gradeBlend: e.grading.blend / 100,
    gradeBalance: e.grading.balance / 100,
  };
}

const readyCount = () => photos.filter((p) => p.preview).length;

function updateStatus() {
  els.status.textContent = t('status.previews', { n: readyCount(), total: photos.length });
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => els.toast.classList.remove('show'), 2100);
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function setBypass(on) {
  if (!renderer) return;
  renderer.setBypass(on);
  renderer.render();
}

/* ------------------------------------------------------------- rendering */
function getRenderer() {
  if (!renderer) renderer = new Renderer(els.canvas);
  return renderer;
}

function fitCanvas() {
  if (!currentImage) return;
  const pad = window.innerWidth <= 900 ? 24 : 40;
  const availW = Math.max(1, els.stage.clientWidth - pad);
  const availH = Math.max(1, els.stage.clientHeight - pad);
  const scale = Math.min(availW / currentImage.width, availH / currentImage.height);
  const cssW = Math.max(1, Math.floor(currentImage.width * scale));
  const cssH = Math.max(1, Math.floor(currentImage.height * scale));
  els.canvas.style.width = `${cssW}px`;
  els.canvas.style.height = `${cssH}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer?.resize(Math.round(cssW * dpr), Math.round(cssH * dpr));
}

function draw() {
  if (!renderer || !currentImage || !state.current) return;
  fitCanvas();
  renderer.setParams(toGL(ensureEdit(state.current)));
  renderer.render();
}

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    draw();
  });
}

/* ------------------------------------------------------------------ cull */
function stageSet(round) {
  if (!cull.stages[round]) cull.stages[round] = new Set();
  return cull.stages[round];
}

function resort() {
  sorted = [...photos];
  if (cull.sort === 'time') {
    sorted.sort((a, b) => (timeOf(a) - timeOf(b)) || a.title.localeCompare(b.title, undefined, { numeric: true }));
  } else {
    sorted.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  }
  let g = 0;
  let prev = null;
  for (const p of sorted) {
    if (prev && !(cull.sort === 'time' && timeOf(p) && timeOf(prev) && timeOf(p) - timeOf(prev) <= cull.gap * 1000)) g += 1;
    p.g = g;
    prev = p;
  }
}

function poolAt(round) {
  if (round === 0) return sorted;
  const prev = cull.stages[round - 1] || new Set();
  return sorted.filter((p) => prev.has(p.id));
}

function currentList() {
  const pool = poolAt(cull.round);
  if (cull.show === 'checked') return pool.filter((p) => stageSet(cull.round).has(p.id));
  if (cull.show === 'unchecked') return pool.filter((p) => !stageSet(cull.round).has(p.id));
  return pool;
}

function rating(id) {
  let r = 0;
  for (const set of cull.stages) if (set.has(id)) r += 1;
  return r;
}

function loadCullState() {
  const saved = readStore('joy.cull.v3', null);
  if (saved) {
    const stages = (saved.stages || []).map((ids) => new Set((ids || []).filter((id) => photoById(id))));
    if (stages.length) cull.stages = stages;
    cull.round = Math.min(Math.max(0, saved.cur | 0), cull.stages.length - 1);
    cull.show = ['all', 'checked', 'unchecked'].includes(saved.show) ? saved.show : 'all';
    cull.sort = saved.sort === 'name' ? 'name' : 'time';
    cull.gap = [1, 2, 5, 10, 30].includes(+saved.gap) ? +saved.gap : 2;
    cull.size = Math.min(400, Math.max(120, +saved.size || 210));
  } else {
    const v2 = readStore('joy.cull.v2', null);
    if (v2) {
      const map = new Map(Object.entries(v2.checks || {})
        .map(([k, v]) => [Number(k), new Set((v || []).filter((id) => photoById(id)))]));
      const max = Math.max(0, ...map.keys());
      cull.stages = Array.from({ length: max + 1 }, (_, i) => map.get(i) || new Set());
      cull.round = Math.min(Math.max(0, +v2.round || 0), cull.stages.length - 1);
    } else {
      const legacy = readStore('joy.flags.v1', {});
      const picked = Object.keys(legacy).filter((id) => legacy[id] === 'picked' && photoById(id));
      cull.stages = [new Set(picked)];
    }
  }
  if (!cull.stages.length) cull.stages = [new Set()];
  while (cull.round > 0 && poolAt(cull.round).length === 0) cull.round -= 1;
  resort();
}

function persistCull() {
  const stages = cull.stages.map((set) => [...set]);
  try {
    localStorage.setItem('joy.cull.v3', JSON.stringify({
      stages, cur: cull.round, show: cull.show, sort: cull.sort, gap: cull.gap, size: cull.size,
    }));
  } catch {
    /* private mode: keep state in memory */
  }
}

function gridCols() {
  return Math.max(1, getComputedStyle(els.grid).gridTemplateColumns.split(' ').length);
}

function emptyText() {
  if (!photos.length) return t('empty.import');
  return t('empty.round');
}

/* -------------------------------------------------------------- sharpness */
function sharpnessOf(img) {
  const w = img.width;
  const h = img.height;
  if (w < 16 || h < 16) return null;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0);
  let data;
  try {
    data = cx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < w * h; i += 1, j += 4) {
    g[i] = data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114;
  }
  const N = 4;
  const sum = new Float64Array(N * N);
  const sq = new Float64Array(N * N);
  const cnt = new Float64Array(N * N);
  for (let y = 1; y < h - 1; y += 1) {
    const ty = Math.min(N - 1, ((y * N) / h) | 0) * N;
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      const t = ty + Math.min(N - 1, ((x * N) / w) | 0);
      sum[t] += l;
      sq[t] += l * l;
      cnt[t] += 1;
    }
  }
  const v = [];
  for (let t = 0; t < N * N; t += 1) {
    if (cnt[t]) {
      const m = sum[t] / cnt[t];
      v.push(sq[t] / cnt[t] - m * m);
    }
  }
  v.sort((a, b) => b - a);
  return v.length ? (v[0] + (v[1] ?? v[0])) / 2 : null;
}

async function computeSharpness() {
  const cached = readStore('joy.sharp.v1', {});
  let changed = false;
  for (const p of photos) {
    if (Number.isFinite(cached[p.id])) p.sharp = cached[p.id];
  }
  await Promise.all(photos.filter((p) => p.sharp == null).map(async (p) => {
    try {
      p.sharp = sharpnessOf(await loadImage(p.thumb));
      cached[p.id] = p.sharp;
      changed = true;
    } catch {
      /* leave unknown */
    }
  }));
  if (changed) {
    try {
      localStorage.setItem('joy.sharp.v1', JSON.stringify(cached));
    } catch {
      /* ignore */
    }
  }
  if (state.view === 'cull') {
    if (cull.view === 'viewer') renderViewer();
    else renderGrid();
  }
}

function sharpBadge(p, list) {
  if (p.sharp == null || cull.sort !== 'time') return '';
  const group = list.filter((x) => x.g === p.g);
  if (group.length < 2 || group.some((x) => x.sharp == null)) return '';
  const max = Math.max(...group.map((x) => x.sharp || 0));
  if (!(max > 0)) return '';
  if (p.sharp === max) return 'best';
  return p.sharp < max * 0.5 ? 'blur' : '';
}

/* ------------------------------------------------------------ cull render */
function renderStages() {
  els.stages.innerHTML = cull.stages.map((st, k) => `
    <button class="stg ${k === cull.round ? 'on' : ''}" data-stage="${k}" title="${t('round.pill', { n: k + 1 })}">
      ${t('round.pill', { n: k + 1 })} <small>· ${st.size} / ${poolAt(k).length}</small>
    </button>`).join('');
}

function updateToolbar() {
  document.documentElement.style.setProperty('--tw', `${cull.size}px`);
  els.show.value = cull.show;
  els.sort.value = cull.sort;
  els.gap.value = String(cull.gap);
  els.size.value = String(cull.size);
  els.pinBox.hidden = cull.pin.length === 0;
  els.pinText.textContent = t('bar.pinText', { n: cull.pin.length });
  els.pin.disabled = cull.pin.length < 2;
  els.next.disabled = stageSet(cull.round).size === 0;
  const list = currentList();
  if (els.count) els.count.textContent = t('count.showing', { n: list.length, total: poolAt(cull.round).length });
  updateStatus();
  updateBatchButton();
}

function paintCursor() {
  const cards = els.grid.querySelectorAll('.card');
  cards.forEach((c) => {
    const on = +c.dataset.i === cull.cursor;
    c.classList.toggle('cur', on);
    if (on) c.scrollIntoView({ block: 'nearest' });
  });
  const list = currentList();
  if (list[cull.cursor]) state.selected = list[cull.cursor].id;
  updateEditTab();
}

function setCursor(i) {
  const list = currentList();
  if (!list.length) return;
  cull.cursor = Math.max(0, Math.min(list.length - 1, i));
  if (cull.view === 'viewer') renderViewer();
  else paintCursor();
}

function renderGrid() {
  const list = currentList();
  if (cull.cursor >= list.length) cull.cursor = Math.max(0, list.length - 1);
  const st = stageSet(cull.round);
  els.grid.innerHTML = list.map((p, i) => {
    const checked = st.has(p.id);
    const pinIdx = cull.pin.indexOf(p.id);
    const sb = sharpBadge(p, list);
    const prevG = i > 0 ? list[i - 1].g : -1;
    const nextG = i < list.length - 1 ? list[i + 1].g : -1;
    const grouped = cull.sort === 'time' && (p.g === prevG || p.g === nextG);
    const stars = rating(p.id);
    return `
    <article class="card ${checked ? 'pk' : ''} ${i === cull.cursor ? 'cur' : ''} ${pinIdx >= 0 ? 'pinned' : ''}"
      data-id="${p.id}" data-i="${i}" tabindex="0">
      <div class="shot">
        <img src="${p.thumb}" alt="${esc(p.title)}" loading="lazy" decoding="async">
        <span class="tag">${extOf(p)}</span>
        ${pinIdx >= 0 ? `<span class="pin-badge">${'ABCD'[pinIdx]}</span>` : ''}
        <button class="check-badge ${checked ? 'on' : ''}" data-check aria-pressed="${checked}"
          aria-label="${checked ? t('card.uncheck') : t('card.check')} ${esc(p.title)}">✓</button>
        ${grouped ? `<span class="gb" style="background:${GROUP_COLORS[p.g % GROUP_COLORS.length]}"></span>` : ''}
        ${sb ? `<span class="shp ${sb}">${t(sb === 'best' ? 'sharp.best' : 'sharp.soft')}</span>` : ''}
      </div>
      <div class="card-info">
        <div class="card-name"><span>${esc(p.title)}</span>${stars ? `<span class="stars">${'★'.repeat(stars)}</span>` : ''}<span class="idx">${i + 1}</span></div>
        <div class="card-meta">${cardMeta(p)}</div>
      </div>
    </article>`;
  }).join('') || `<p class="grid-empty">${emptyText()}</p>`;
  if (list[cull.cursor]) state.selected = list[cull.cursor].id;
  updateToolbar();
  updateEditTab();
}

function cardMeta(p) {
  const parts = [
    p.camera,
    p.iso ? `ISO ${p.iso}` : '',
    p.shutter,
    p.aperture ? `ƒ/${p.aperture}` : '',
    p.focal ? `${Math.round(p.focal)} mm` : '',
  ].filter(Boolean);
  if (!parts.length) return `${p.width}×${p.height} · ${p.mpx} MP`;
  return parts.join(' · ');
}

function fmtTime(p) {
  if (!p.time) return '';
  const d = new Date(p.time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/* ------------------------------------------------------------ cull actions */
function toggle(id) {
  if (!id) return;
  const st = stageSet(cull.round);
  if (st.has(id)) {
    st.delete(id);
    for (let k = cull.round + 1; k < cull.stages.length; k += 1) cull.stages[k].delete(id);
  } else {
    st.add(id);
  }
  persistCull();
  renderStages();
  updateToolbar();
  if (cull.view === 'viewer') {
    markPanes();
  } else {
    const keep = cull.cursor;
    renderGrid();
    cull.cursor = Math.min(keep, Math.max(0, currentList().length - 1));
    paintCursor();
  }
  updateBatchButton();
}

function goStage(k) {
  if (k < 0 || k >= cull.stages.length) return;
  cull.round = k;
  cull.cursor = 0;
  cull.show = 'all';
  els.show.value = 'all';
  persistCull();
  renderStages();
  updateToolbar();
  if (cull.view === 'viewer') renderViewer();
  else renderGrid();
}

function nextStage() {
  if (!stageSet(cull.round).size) {
    toast(t('toast.checkFirst'));
    return;
  }
  if (cull.round === cull.stages.length - 1) cull.stages.push(new Set());
  cull.round += 1;
  cull.cursor = 0;
  cull.show = 'all';
  els.show.value = 'all';
  persistCull();
  renderStages();
  updateToolbar();
  if (cull.view === 'viewer') renderViewer();
  else renderGrid();
  toast(t('toast.round', { n: cull.round + 1, count: poolAt(cull.round).length }));
}

function prevStage() {
  if (cull.round === 0) return;
  cull.round -= 1;
  cull.cursor = 0;
  cull.show = 'all';
  els.show.value = 'all';
  persistCull();
  renderStages();
  updateToolbar();
  if (cull.view === 'viewer') renderViewer();
  else renderGrid();
}

function cycleShow() {
  const order = ['all', 'checked', 'unchecked'];
  cull.show = order[(order.indexOf(cull.show) + 1) % order.length];
  els.show.value = cull.show;
  cull.cursor = 0;
  persistCull();
  if (cull.view === 'viewer') renderViewer();
  else renderGrid();
  toast(t('toast.view', { name: t(`opt.${cull.show}`) }));
}

function togglePin(id) {
  if (!id) return;
  const i = cull.pin.indexOf(id);
  if (i >= 0) {
    cull.pin.splice(i, 1);
  } else if (cull.pin.length >= 4) {
    toast(t('toast.maxPin'));
    return;
  } else {
    cull.pin.push(id);
    if (cull.pin.length === 1) toast(t('toast.pressC'), 3500);
  }
  if (cull.view === 'viewer') renderViewer();
  else {
    const keep = cull.cursor;
    renderGrid();
    cull.cursor = keep;
    paintCursor();
  }
  updateToolbar();
}

function clearPin() {
  cull.pin = [];
  if (cull.view === 'viewer') renderViewer();
  else renderGrid();
  updateToolbar();
}

function openPin() {
  const visible = currentList().filter((p) => cull.pin.includes(p.id));
  if (visible.length < 2) {
    toast(t('toast.pressCAny'), 3500);
    return;
  }
  openViewer(cull.n, false, true);
}

/* ----------------------------------------------------------------- viewer */
function viewIdx() {
  const list = currentList();
  if (!list.length) return [];
  if (cull.pinMode) {
    return list.map((p, i) => (cull.pin.includes(p.id) ? i : -1)).filter((i) => i >= 0).slice(0, 4);
  }
  if (cull.group) {
    const g = list[cull.cursor].g;
    let start = cull.cursor;
    while (start > 0 && list[start - 1].g === g && cull.cursor - start < 4) start -= 1;
    const out = [];
    for (let i = start; i < list.length && list[i].g === g && out.length < 4; i += 1) out.push(i);
    return out;
  }
  const out = [];
  for (let i = cull.cursor; i < list.length && out.length < cull.n; i += 1) out.push(i);
  return out;
}

function openViewer(n, group = false, pinMode = false) {
  const list = currentList();
  if (!list.length) return;
  if (n) cull.n = n;
  cull.group = !!group;
  cull.pinMode = !!pinMode;
  cull.view = 'viewer';
  cull.zoom = false;
  els.viewer.hidden = false;
  renderViewer();
}

function closeViewer() {
  cull.view = 'grid';
  cull.zoom = false;
  cull.pinMode = false;
  cull.group = false;
  els.viewer.hidden = true;
  els.panes.innerHTML = '';
  renderGrid();
}

function renderViewer() {
  const list = currentList();
  const idx = viewIdx();
  if (!idx.length) {
    closeViewer();
    return;
  }
  els.viewer.hidden = false;
  const cnt = idx.length;
  els.panes.innerHTML = '';
  els.panes.style.gridTemplateColumns = cnt <= 1 ? '1fr' : cnt === 3 ? '1fr 1fr 1fr' : '1fr 1fr';
  els.panes.style.gridTemplateRows = cnt === 4 ? '1fr 1fr' : '1fr';
  const first = idx[0];
  const last = idx[idx.length - 1];
  els.vInfo.textContent = cull.pinMode
    ? `${t('round.pill', { n: cull.round + 1 })} · ${t('viewer.pinned')}: ${idx.map((i) => i + 1).join(', ')}`
    : `${t('round.pill', { n: cull.round + 1 })} · ${first + 1}${cnt > 1 ? `~${last + 1}` : ''} / ${list.length}${cull.group ? ` · ${t('viewer.group')}` : ''}`;
  els.viewer.querySelectorAll('[data-n]').forEach((b) => {
    b.classList.toggle('on', !cull.group && !cull.pinMode && +b.dataset.n === cull.n);
  });
  els.vGroup.classList.toggle('on', cull.group);
  els.vZoom.classList.toggle('on', cull.zoom);

  idx.forEach((i, k) => {
    const it = list[i];
    const sb = sharpBadge(it, list);
    const pane = document.createElement('div');
    pane.className = 'pane' + (cull.zoom ? ' zoom' : '');
    pane.dataset.id = it.id;
    pane.innerHTML = `
      <div class="sc"><img src="${it.large}" alt="${esc(it.title)}" draggable="false"></div>
      <div class="cap">
        <kbd>${k + 1}</kbd><span class="num">#${i + 1}</span>
        <b>${esc(it.title)}</b><span class="tag-txt">${extOf(it)}</span><span class="time">${fmtTime(it)}</span>
        ${sb ? `<span class="shp ${sb}">${t(sb === 'best' ? 'sharp.best' : 'sharp.soft')}</span>` : ''}
        <span class="state"></span>
      </div>`;
    els.panes.append(pane);
    const sc = pane.querySelector('.sc');
    sc.addEventListener('click', (e) => zoomAt(sc, e));
    sc.addEventListener('scroll', () => syncScroll(sc));
    sc.querySelector('img').addEventListener('load', () => {
      if (cull.zoom) centerZoom(sc);
    });
    pane.querySelector('.cap').addEventListener('click', () => toggle(it.id));
  });
  markPanes();
}

function markPanes() {
  const st = stageSet(cull.round);
  els.panes.querySelectorAll('.pane').forEach((pane) => {
    const on = st.has(pane.dataset.id);
    pane.classList.toggle('pk', on);
    const stateEl = pane.querySelector('.state');
    if (stateEl) stateEl.textContent = on ? `✓ ${t('viewer.checked')}` : t('viewer.unchecked');
  });
}

function vMove(dir) {
  const list = currentList();
  if (cull.pinMode || !list.length) return;
  const idx = viewIdx();
  if (dir > 0) {
    const next = idx[idx.length - 1] + 1;
    if (next >= list.length) return;
    cull.cursor = next;
  } else {
    if (cull.cursor === 0) return;
    if (cull.group) {
      const g = list[cull.cursor - 1].g;
      let i = cull.cursor - 1;
      while (i > 0 && list[i - 1].g === g && cull.cursor - i < 4) i -= 1;
      cull.cursor = i;
    } else {
      cull.cursor = Math.max(0, cull.cursor - cull.n);
    }
  }
  cull.zoom = false;
  renderViewer();
  const cur = els.grid.querySelector('.card.cur');
  if (cur) cur.classList.remove('cur');
  const card = els.grid.querySelector(`.card[data-i="${cull.cursor}"]`);
  if (card) card.classList.add('cur');
  state.selected = list[cull.cursor].id;
  updateEditTab();
}

function centerZoom(sc, fx = 0.5, fy = 0.5) {
  sc.scrollLeft = fx * Math.max(0, sc.scrollWidth - sc.clientWidth);
  sc.scrollTop = fy * Math.max(0, sc.scrollHeight - sc.clientHeight);
}

function syncScroll(src) {
  if (syncing || !cull.zoom) return;
  syncing = true;
  const fx = src.scrollLeft / Math.max(1, src.scrollWidth - src.clientWidth);
  const fy = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
  els.panes.querySelectorAll('.sc').forEach((sc) => {
    if (sc !== src) {
      sc.scrollLeft = fx * Math.max(0, sc.scrollWidth - sc.clientWidth);
      sc.scrollTop = fy * Math.max(0, sc.scrollHeight - sc.clientHeight);
    }
  });
  requestAnimationFrame(() => { syncing = false; });
}

function setZoom(on, fx = 0.5, fy = 0.5) {
  cull.zoom = !!on;
  els.panes.querySelectorAll('.pane').forEach((p) => p.classList.toggle('zoom', cull.zoom));
  els.vZoom.classList.toggle('on', cull.zoom);
  if (cull.zoom) {
    syncing = true;
    els.panes.querySelectorAll('.sc').forEach((sc) => centerZoom(sc, fx, fy));
    requestAnimationFrame(() => { syncing = false; });
  }
}

function zoomAt(sc, e) {
  const img = sc.querySelector('img');
  if (!img) return;
  let fx = 0.5;
  let fy = 0.5;
  if (!cull.zoom && e && img.naturalWidth) {
    const r = img.getBoundingClientRect();
    const scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
    const pw = img.naturalWidth * scale;
    const ph = img.naturalHeight * scale;
    const left = r.left + (r.width - pw) / 2;
    const top = r.top + (r.height - ph) / 2;
    fx = Math.min(1, Math.max(0, (e.clientX - left) / pw));
    fy = Math.min(1, Math.max(0, (e.clientY - top) / ph));
  }
  setZoom(!cull.zoom, fx, fy);
}

/* ------------------------------------------------------------- modal + save */
function openModal(html) {
  els.modalBox.innerHTML = html;
  els.modal.hidden = false;
}

function closeModal() {
  els.modal.hidden = true;
  els.modalBox.innerHTML = '';
}

function openHelp() {
  openModal(`<h3>${t('help.title')}</h3>
    <table class="keys">${SHORTCUTS.map(([k, key]) =>
      `<tr><td>${k.split(' ').map((x) => (x === '+' ? '+' : `<kbd>${x}</kbd>`)).join(' ')}</td><td>${t(key)}</td></tr>`).join('')}</table>
    <p class="mnote">${t('help.rounds')}</p>
    <p class="mnote">${t('help.note')}</p>
    <div class="mrow right"><button class="tbtn" id="m-close">${t('help.close')}</button></div>`);
  $('#m-close').onclick = closeModal;
}

function picksFor(round) {
  return sorted.filter((p) => cull.stages[round]?.has(p.id));
}

function baseFileName(p) {
  return baseName(p).replace(/\.[^.]+$/, '');
}

function safeFolderName(name) {
  return String(name || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'JOY picks';
}

function uniqueJobName(name, used) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let candidate = name;
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${stem}-${n++}${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

async function jpegFor(p) {
  const src = p.originalUrl && !p.raw ? p.originalUrl : p.large;
  const img = await loadImage(src);
  let w = img.width;
  let h = img.height;
  const maxDim = Math.max(w, h);
  if (maxDim > 12000) {
    const s = 12000 / maxDim;
    w = Math.max(1, Math.round(w * s));
    h = Math.max(1, Math.round(h * s));
  }
  const canvas = Renderer.renderTo(img, toGL(ensureEdit(p.id)), w, h);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  if (!blob) throw new Error('JPEG encoding failed');
  return blob;
}

async function writeFile(dir, name, blob) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}

function openSave() {
  if (!photos.length) return;
  const opts = cull.stages.map((s, k) =>
    `<option value="${k}" ${k === cull.round ? 'selected' : ''}>${t('save.roundPicks', { n: k + 1, count: s.size })}</option>`).join('');
  const canFs = typeof window.showDirectoryPicker === 'function';
  openModal(`<h3>${t('save.title')}</h3>
    <div class="mrow"><label>${t('save.round')}</label><select id="s-round">${opts}</select></div>
    <div class="mrow"><label>${t('save.format')}</label><select id="s-format">
      <option value="jpeg">${t('save.fmt.jpeg')}</option>
      <option value="raw">${t('save.fmt.raw')}</option>
      <option value="both">${t('save.fmt.both')}</option>
    </select></div>
    ${canFs ? `<div class="savedest">
      <label class="savenew"><input type="checkbox" id="s-new" checked> ${t('save.newFolder')}</label>
      <input id="s-name" class="savename" value="JOY picks" spellcheck="false" aria-label="${t('save.folderName')}">
      <p class="mnote">${t('save.fsNote')}</p>
    </div>` : `<p class="mnote">${t('save.dlNote')}</p>`}
    <p class="mnote" id="s-fmt-note" hidden>${t('save.rawNote')}</p>
    <div class="mrow">
      <button class="tbtn primary" id="s-go">${canFs ? t('save.pick') : t('save.download')}</button>
      <button class="tbtn" id="s-list">${t('save.list')}</button>
      <button class="tbtn" id="s-xmp">${t('save.ratings')}</button>
    </div>
    <p class="mnote" id="s-msg"></p>
    <div class="mrow right"><button class="tbtn" id="s-close">${t('save.close')}</button></div>`);
  const msg = $('#s-msg');
  const roundSel = $('#s-round');
  const fmtSel = $('#s-format');
  const pickList = () => picksFor(+roundSel.value);

  $('#s-close').onclick = closeModal;
  fmtSel.addEventListener('change', () => {
    $('#s-fmt-note').hidden = fmtSel.value === 'jpeg';
  });

  $('#s-list').onclick = () => {
    const list = pickList();
    if (!list.length) { msg.textContent = t('save.none'); return; }
    const names = pickNames(list);
    downloadBlob(new Blob([`${names.join('\r\n')}\r\n`], { type: 'text/plain' }), `round${+roundSel.value + 1}_picks.txt`);
    msg.textContent = `${names.length} × .txt`;
    toast(t('toast.list'));
  };

  $('#s-xmp').onclick = async () => {
    const list = pickList();
    if (!list.length) { msg.textContent = t('save.none'); return; }
    $('#s-xmp').disabled = true;
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      msg.textContent = `${i + 1} / ${list.length}`;
      downloadBlob(new Blob([ratingXmp(rating(p.id))], { type: 'application/rdf+xml' }),
        `${baseFileName(p)}.xmp`);
      await new Promise((r) => setTimeout(r, 300));
    }
    $('#s-xmp').disabled = false;
    toast(t('toast.ratings'));
  };

  $('#s-go').onclick = async () => {
    const list = pickList();
    if (!list.length) { msg.textContent = t('save.none'); return; }
    const format = fmtSel.value;
    const jobs = [];
    const used = new Set();
    let skipped = 0;
    for (const p of list) {
      if (format !== 'raw') {
        jobs.push({ name: uniqueJobName(`${baseFileName(p)}_joy.jpg`, used), make: () => jpegFor(p) });
      }
      if (format !== 'jpeg') {
        if (p.raw && p.rawBlob) jobs.push({ name: uniqueJobName(p.originalName || baseName(p), used), make: async () => p.rawBlob });
        else skipped += 1;
      }
    }
    if (!jobs.length) { msg.textContent = t('toast.rawNone'); return; }
    $('#s-go').disabled = true;
    msg.textContent = t('save.working', { n: jobs.length });
    try {
      let dir = null;
      let folder = '';
      if (canFs) {
        const useNew = $('#s-new')?.checked;
        const parent = await window.showDirectoryPicker({ id: 'joy-save', mode: 'readwrite' });
        folder = useNew ? safeFolderName($('#s-name')?.value) : (parent.name || '');
        dir = useNew ? await parent.getDirectoryHandle(folder, { create: true }) : parent;
      }
      let done = 0;
      for (const job of jobs) {
        const blob = await job.make();
        if (dir) await writeFile(dir, job.name, blob);
        else {
          downloadBlob(blob, job.name);
          await new Promise((r) => setTimeout(r, 140));
        }
        done += 1;
        msg.textContent = `${done} / ${jobs.length}`;
      }
      msg.textContent = dir
        ? t('save.done', { n: done, folder })
        : t('save.doneDl', { n: done });
      if (skipped) msg.textContent += ` ${t('save.skipRaw', { n: skipped })}`;
      toast(t('toast.exported', { n: done }));
    } catch (err) {
      console.error(err);
      if (err?.name === 'AbortError') msg.textContent = '';
      else msg.textContent = t('toast.exportFail', { msg: err?.message || err });
    } finally {
      $('#s-go').disabled = false;
    }
  };
}

/* ------------------------------------------------------------ filters/XMP */
const allPresets = () => [...BUILTIN_PRESETS, ...importedPresets];
const presetById = (id) => allPresets().find((p) => p.id === id);

function presetEdit(preset) {
  return normalizeEdit(preset.adj);
}

function sameEdit(a, b) {
  return JSON.stringify(normalizeEdit(a)) === JSON.stringify(normalizeEdit(b));
}

function savePresets() {
  try {
    localStorage.setItem('joy.presets.v1', JSON.stringify(importedPresets));
  } catch {
    /* private mode */
  }
}

let presetInput = null;

function renderPresets() {
  if (!els.presets) return;
  const edit = state.current ? ensureEdit(state.current) : null;
  els.presets.innerHTML = allPresets().map((p) => {
    const on = edit && sameEdit(edit, presetEdit(p));
    return `<button class="preset ${on ? 'on' : ''}" data-id="${p.id}" title="${esc(p.name)}">${esc(p.name)}${p.xmp ? `<span class="x" data-remove title="${t('presets.remove')}">×</span>` : ''}</button>`;
  }).join('');
  updateBatchButton();
}

function usePreset(id) {
  const preset = presetById(id);
  if (!preset || !state.current) return;
  applyEdit(ensureEdit(state.current), presetEdit(preset));
  state.lastPreset = id;
  syncPanel();
  scheduleRender();
  saveSoon();
  renderPresets();
  toast(t('toast.filter', { name: preset.name }));
}

function removePreset(id) {
  const i = importedPresets.findIndex((p) => p.id === id);
  if (i < 0) return;
  const [gone] = importedPresets.splice(i, 1);
  if (state.lastPreset === id) state.lastPreset = null;
  savePresets();
  renderPresets();
  toast(t('presets.removedName', { name: gone.name }));
}

function updateBatchButton() {
  if (!els.applyChecked) return;
  const preset = presetById(state.lastPreset);
  const n = stageSet(cull.round).size;
  if (!preset) {
    els.applyChecked.textContent = t('presets.noPick');
    els.applyChecked.disabled = true;
    return;
  }
  els.applyChecked.textContent = t('presets.apply', { name: preset.name, n });
  els.applyChecked.disabled = n === 0;
}

function applyBatch() {
  const preset = presetById(state.lastPreset);
  if (!preset) { toast(t('toast.noChecks')); return; }
  const set = stageSet(cull.round);
  if (!set.size) { toast(t('toast.noChecks')); return; }
  const presetValues = presetEdit(preset);
  for (const id of set) {
    ensureEdit(id);
    applyEdit(edits[id], presetValues);
  }
  saveStore();
  if (state.current && set.has(state.current)) {
    syncPanel();
    scheduleRender();
  }
  renderPresets();
  toast(t('toast.applied', { name: preset.name, n: set.size }));
}

async function importXmpFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  let last = null;
  for (const file of files) {
    try {
      const { name, adj, matched } = parsePresetXmp(await file.text(), file.name);
      if (!matched) {
        toast(t('presets.noSettingsName', { file: file.name }));
        continue;
      }
      let unique = name;
      let n = 2;
      const taken = new Set(allPresets().map((p) => p.name.toLowerCase()));
      while (taken.has(unique.toLowerCase())) unique = `${name} ${n++}`;
      const preset = { id: `xmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, name: unique, adj, xmp: true };
      importedPresets.push(preset);
      savePresets();
      last = preset;
    } catch (err) {
      console.error(err);
      toast(t('presets.readFail', { file: file.name }));
    }
  }
  renderPresets();
  if (last) {
    usePreset(last.id);
    toast(t('presets.imported', { name: last.name }));
  }
}

function exportCurrentXmp() {
  if (!state.current) return;
  const p = photoById(state.current);
  const blob = new Blob([buildPresetXmp(ensureEdit(state.current))], { type: 'application/rdf+xml' });
  downloadBlob(blob, `${p.id}_joy.xmp`);
  toast(t('presets.exported'));
}

/* ------------------------------------------------------------------ edit */
const MIX_SWATCH = {
  red: '#f24d4d', orange: '#f2994a', yellow: '#f2d24b', green: '#57c76a',
  aqua: '#3ecfcf', blue: '#4c9ffe', purple: '#9b7bf2', magenta: '#e35fd0',
};

function setMix(dim, value) {
  if (!state.current) return;
  ensureEdit(state.current).hsl[state.activeMix][dim] = value;
  scheduleRender();
  saveSoon();
}

function syncMix() {
  if (!mixSliders || !state.current) return;
  const ch = ensureEdit(state.current).hsl[state.activeMix];
  mixSliders.h.setValue(ch.h);
  mixSliders.sat.setValue(ch.s);
  mixSliders.lum.setValue(ch.l);
}

function setGrade(dim, value) {
  if (!state.current) return;
  ensureEdit(state.current).grading[state.activeGrade][dim] = value;
  scheduleRender();
  saveSoon();
}

function syncGrade() {
  if (!gradeSliders || !state.current) return;
  const g = ensureEdit(state.current).grading;
  const act = g[state.activeGrade];
  gradeSliders.h.setValue(act.h);
  gradeSliders.sat.setValue(act.s);
  gradeSliders.lum.setValue(act.l);
  gradeSliders.blend.setValue(g.blend);
  gradeSliders.balance.setValue(g.balance);
  gradeWheel?.setState({ h: act.h, s: act.s });
  const read = $('#wheel-read');
  if (read) read.textContent = `${act.h}° · ${act.s}%`;
  els.panelScroll.querySelectorAll('.grade-tab').forEach((b) => {
    b.classList.toggle('on', b.dataset.grade === state.activeGrade);
  });
}

function buildMixer() {
  const group = document.createElement('div');
  group.className = 'group';
  group.innerHTML = `<h3>${t('panel.groups.mixer')}</h3>
    <div class="mix-chips">${HSL_KEYS.map((k) =>
      `<button class="mix-chip ${k === state.activeMix ? 'on' : ''}" data-mix="${k}" style="--sw:${MIX_SWATCH[k]}"><i></i>${t(`mix.${k}`)}</button>`).join('')}</div>
    <div class="tiny-note">${t('mix.hint')}</div>`;
  els.panelScroll.append(group);

  group.querySelectorAll('.mix-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeMix = chip.dataset.mix;
      group.querySelectorAll('.mix-chip').forEach((c) => c.classList.toggle('on', c === chip));
      syncMix();
    });
  });

  const mk = (key, label, dim, min, max) => {
    const el = createSlider({
      key,
      label,
      min,
      max,
      def: 0,
      step: 1,
      format: INT,
      onInput: (value) => setMix(dim, value),
    });
    sliderExtras.push(el);
    group.append(el);
    return el;
  };
  mixSliders = {
    h: mk('mixH', t('mix.hue'), 'h', -100, 100),
    sat: mk('mixS', t('mix.sat'), 's', -100, 100),
    lum: mk('mixL', t('mix.lum'), 'l', -100, 100),
  };
}

function buildGrading() {
  const group = document.createElement('div');
  group.className = 'group';
  group.innerHTML = `<h3>${t('panel.groups.grading')}</h3>
    <div class="grade-tabs">${GRADES.map((g) =>
      `<button class="grade-tab" data-grade="${g}">${t(`grade.${g}`)}</button>`).join('')}</div>
    <div class="grade-wheel-wrap">
      <canvas class="grade-wheel" aria-label="${t('grade.wheelAria')}"></canvas>
      <span class="wheel-read" id="wheel-read"></span>
    </div>
    <div class="tiny-note">${t('grade.hint')}</div>`;
  els.panelScroll.append(group);

  gradeWheel?.destroy();
  gradeWheel = createWheel(group.querySelector('.grade-wheel'), (next, reset) => {
    if (!state.current) return;
    const ch = ensureEdit(state.current).grading[state.activeGrade];
    ch.h = next.h;
    ch.s = next.s;
    if (reset) ch.l = 0;
    scheduleRender();
    saveSoon();
    syncGrade();
  });

  group.querySelectorAll('.grade-tab').forEach((b) => {
    b.addEventListener('click', () => {
      state.activeGrade = b.dataset.grade;
      syncGrade();
    });
  });

  const mk = (key, label, min, max, def, format, onInput) => {
    const el = createSlider({ key, label, min, max, def, step: 1, format, onInput });
    sliderExtras.push(el);
    group.append(el);
    return el;
  };
  gradeSliders = {
    h: mk('gradeH', t('mix.hue'), 0, 360, 0, (v) => `${v}°`, (v) => setGrade('h', v)),
    sat: mk('gradeS', t('mix.sat'), 0, 100, 0, INT, (v) => setGrade('s', v)),
    lum: mk('gradeL', t('mix.lum'), -100, 100, 0, INT, (v) => setGrade('l', v)),
    blend: mk('gradeBlend', t('grade.blend'), 0, 100, 50, INT, (v) => {
      if (!state.current) return;
      ensureEdit(state.current).grading.blend = v;
      scheduleRender();
      saveSoon();
    }),
    balance: mk('gradeBalance', t('grade.balance'), -100, 100, 0, INT, (v) => {
      if (!state.current) return;
      ensureEdit(state.current).grading.balance = v;
      scheduleRender();
      saveSoon();
    }),
  };
}

function buildPanel() {
  gradeWheel?.destroy();
  gradeWheel = null;
  els.panelScroll.innerHTML = '';
  sliderEls.clear();
  sliderExtras.length = 0;
  mixSliders = null;
  gradeSliders = null;
  bwInput = null;

  const filters = document.createElement('div');
  filters.className = 'group';
  filters.innerHTML = `<h3>${t('panel.groups.filters')}</h3>
    <div class="presets" id="presets"></div>
    <div class="preset-row">
      <button class="mini" id="btn-import-xmp">${t('presets.import')}</button>
      <button class="mini" id="btn-export-xmp">${t('presets.export')}</button>
    </div>
    <button class="apply-batch" id="btn-apply-checked" disabled>${t('presets.noPick')}</button>
    <div class="preset-note">${t('presets.note')}</div>`;
  els.panelScroll.append(filters);
  els.presets = $('#presets');
  els.applyChecked = $('#btn-apply-checked');

  if (!presetInput) {
    presetInput = document.createElement('input');
    presetInput.type = 'file';
    presetInput.accept = '.xmp,application/rdf+xml,text/xml';
    presetInput.multiple = true;
    presetInput.hidden = true;
    document.body.append(presetInput);
    presetInput.addEventListener('change', () => {
      importXmpFiles(presetInput.files);
      presetInput.value = '';
    });
  }
  $('#btn-import-xmp').addEventListener('click', () => presetInput.click());
  $('#btn-export-xmp').addEventListener('click', exportCurrentXmp);
  els.applyChecked.addEventListener('click', applyBatch);
  els.presets.addEventListener('click', (e) => {
    const chip = e.target.closest('.preset');
    if (!chip) return;
    if (e.target.closest('[data-remove]')) {
      removePreset(chip.dataset.id);
      return;
    }
    usePreset(chip.dataset.id);
  });

  let group = null;
  let groupEl = null;
  for (const spec of SLIDERS) {
    if (spec.group !== group) {
      if (group === 'color' && spec.group === 'effects') {
        buildMixer();
        buildGrading();
      }
      group = spec.group;
      groupEl = document.createElement('div');
      groupEl.className = 'group';
      groupEl.innerHTML = `<h3>${t(`panel.groups.${group}`)}</h3>`;
      els.panelScroll.append(groupEl);
    }
    const el = createSlider({
      ...spec,
      label: t(`slider.${spec.key}`),
      def: 0,
      format: spec.format || INT,
      onInput: (value) => {
        if (!state.current) return;
        ensureEdit(state.current)[spec.key] = value;
        scheduleRender();
        saveSoon();
      },
    });
    sliderEls.set(spec.key, el);
    groupEl.append(el);

    if (spec.key === 'saturation') {
      const label = document.createElement('label');
      label.className = 'switch';
      label.innerHTML = `<span>${t('slider.bw')}</span><input type="checkbox">`;
      bwInput = label.querySelector('input');
      bwInput.addEventListener('change', () => {
        if (!state.current) return;
        ensureEdit(state.current).bw = bwInput.checked;
        scheduleRender();
        saveSoon();
      });
      groupEl.append(label);
    }
  }
  syncMix();
  syncGrade();
  renderPresets();
}

function syncPanel() {
  if (!state.current) return;
  const edit = ensureEdit(state.current);
  for (const [key, el] of sliderEls) el.setValue(edit[key]);
  if (bwInput) bwInput.checked = !!edit.bw;
  syncMix();
  syncGrade();
}

function updateMeta(p) {
  els.photoTitle.textContent = p.title;
  els.photoMeta.textContent = cardMeta(p);
  els.stageInfo.textContent = p.local
    ? `${p.width}×${p.height} · ${p.mpx} MP${p.raw ? ' · RAW' : ''}`
    : t('stage.sample', { w: p.width, h: p.height, m: p.mpx });
}

function buildFilmstrip() {
  els.filmstrip.innerHTML = photos.map((p) => `
    <div class="strip-item" data-id="${p.id}" title="${p.title}">
      <img src="${p.thumb}" alt="${p.title}" loading="lazy" decoding="async">
    </div>`).join('');
}

function updateFilmstrip() {
  for (const item of els.filmstrip.querySelectorAll('.strip-item')) {
    const active = item.dataset.id === state.current;
    item.classList.toggle('active', active);
    if (active) {
      const left = item.offsetLeft - (els.filmstrip.clientWidth - item.clientWidth) / 2;
      els.filmstrip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  }
}

function updateEditTab() {
  const target = state.current || state.selected || photos[0]?.id;
  els.editTab.href = target ? `#/edit/${target}` : '#/edit';
}

function setTabs(view) {
  els.cullTab.classList.toggle('active', view === 'cull');
  els.editTab.classList.toggle('active', view === 'edit');
  updateEditTab();
}

async function enterEdit(id) {
  const p = photoById(id);
  if (!p) return;
  state.view = 'edit';
  state.current = id;
  state.selected = id;
  cull.view = 'grid';
  cull.zoom = false;
  els.viewer.hidden = true;
  els.viewCull.hidden = true;
  els.viewEdit.hidden = false;
  setTabs('edit');
  updateMeta(p);
  syncPanel();
  renderPresets();
  updateFilmstrip();
  document.title = `${t('title.edit')} — ${p.title}`;
  try {
    const img = await loadImage(p.preview);
    if (state.current !== id) return;
    currentImage = img;
    getRenderer().setImage(img);
    draw();
  } catch (err) {
    console.error(err);
    toast(t('toast.previewFail'));
  }
}

function showCull() {
  state.view = 'cull';
  els.viewCull.hidden = false;
  els.viewEdit.hidden = true;
  setTabs('cull');
  renderStages();
  renderGrid();
  updateToolbar();
  document.title = t('title.cull');
}

function openPhoto(id) {
  const hash = `#/edit/${id}`;
  if (location.hash === hash) enterEdit(id);
  else location.hash = hash;
}

function stepPhoto(delta) {
  if (!photos.length) return;
  const idx = photos.findIndex((p) => p.id === state.current);
  const next = photos[(idx + delta + photos.length) % photos.length];
  if (next) openPhoto(next.id);
}

/* ---------------------------------------------------------------- export */
async function exportPhoto() {
  if (!state.current) return;
  const p = photoById(state.current);
  els.export.disabled = true;
  els.export.textContent = t('editor.exporting');
  try {
    const img = await loadImage(p.originalUrl && !p.raw ? p.originalUrl : p.large);
    let w = img.width;
    let h = img.height;
    const maxDim = Math.max(w, h);
    if (maxDim > 12000) {
      const s = 12000 / maxDim;
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }
    const canvas = Renderer.renderTo(img, toGL(ensureEdit(p.id)), w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    if (!blob) throw new Error('Encoding failed');
    downloadBlob(blob, `${baseFileName(p)}_joy.jpg`);
    toast(t('toast.exportedDims', { w, h }));
  } catch (err) {
    console.error(err);
    toast(t('toast.exportFailed'));
  } finally {
    els.export.disabled = false;
    els.export.textContent = t('editor.export');
  }
}

/* ---------------------------------------------------------------- imports */
function hydrateLocal(rec) {
  const preview = URL.createObjectURL(rec.preview);
  return {
    ...rec.meta,
    preview,
    thumb: URL.createObjectURL(rec.thumb),
    large: preview,
    originalUrl: URL.createObjectURL(rec.original),
    rawBlob: rec.raw ? rec.original : null,
    originalName: rec.originalName,
    raw: !!rec.raw,
    local: true,
  };
}

async function importFiles(fileList) {
  const all = [...fileList];
  if (!all.length) return;
  const files = all.filter(isSupported);
  if (!files.length) {
    toast(t('toast.noFiles'), 3200);
    return;
  }
  toast(t('toast.importing', { n: files.length }), 8000);
  let added = 0;
  let skipped = all.length - files.length;
  let notStored = 0;
  const newIds = new Set();
  for (const file of files) {
    try {
      const rec = await importFile(file);
      try {
        await putLocal(rec);
      } catch (err) {
        console.warn('Import kept in memory only', err);
        notStored += 1;
      }
      const p = hydrateLocal(rec);
      photos.push(p);
      newIds.add(p.id);
      added += 1;
    } catch {
      skipped += 1;
    }
  }
  if (!added) {
    toast(t('toast.noFiles'), 3200);
    return;
  }
  resort();
  if (state.view === 'cull') {
    cull.round = 0;
    cull.show = 'all';
    const firstNew = sorted.findIndex((p) => newIds.has(p.id));
    cull.cursor = firstNew >= 0 ? firstNew : 0;
    persistCull();
    renderStages();
    if (cull.view === 'viewer') renderViewer();
    else renderGrid();
    updateToolbar();
  }
  buildFilmstrip();
  updateEditTab();
  updateStatus();
  let message = skipped ? t('toast.importedSkip', { n: added, skipped }) : t('toast.imported', { n: added });
  if (notStored) message += ` ${t('toast.notStored', { n: notStored })}`;
  toast(message, 3600);
  computeSharpness();
}

function setupImportInputs() {
  const rawExt = '.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2,.pef,.srw,.3fr,.x3f,.rwl,.nrw';
  fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = `image/*,${rawExt}`;
  fileInput.multiple = true;
  fileInput.hidden = true;
  document.body.append(fileInput);
  fileInput.addEventListener('change', () => {
    importFiles(fileInput.files);
    fileInput.value = '';
  });

  folderInput = document.createElement('input');
  folderInput.type = 'file';
  folderInput.webkitdirectory = true;
  folderInput.multiple = true;
  folderInput.hidden = true;
  document.body.append(folderInput);
  folderInput.addEventListener('change', () => {
    importFiles(folderInput.files);
    folderInput.value = '';
  });
}

function refreshLanguage() {
  applyI18n(document);
  els.lang.textContent = getLang().toUpperCase();
  els.lang.title = t('lang.switch');
  els.lang.setAttribute('aria-label', t('lang.switch'));
  buildPanel();
  renderStages();
  if (state.current) {
    syncPanel();
    renderPresets();
    const p = photoById(state.current);
    if (p) updateMeta(p);
  }
  if (state.view === 'cull') {
    if (cull.view === 'viewer') renderViewer();
    else renderGrid();
    updateToolbar();
    document.title = t('title.cull');
  } else if (state.current) {
    const p = photoById(state.current);
    if (p) document.title = `${t('title.edit')} — ${p.title}`;
  }
  updateStatus();
  if (!els.modal.hidden) closeModal();
}

/* ----------------------------------------------------------------- events */
function bindEvents() {
  els.stages.addEventListener('click', (e) => {
    const b = e.target.closest('[data-stage]');
    if (!b) return;
    const k = +b.dataset.stage;
    if (state.view !== 'cull') {
      cull.round = k;
      cull.cursor = 0;
      cull.show = 'all';
      persistCull();
      location.hash = '#/cull';
      return;
    }
    goStage(k);
  });

  els.show.addEventListener('change', () => {
    cull.show = els.show.value;
    cull.cursor = 0;
    persistCull();
    if (cull.view === 'viewer') renderViewer();
    else renderGrid();
  });
  els.sort.addEventListener('change', () => {
    cull.sort = els.sort.value;
    resort();
    cull.cursor = 0;
    persistCull();
    if (cull.view === 'viewer') renderViewer();
    else renderGrid();
  });
  els.gap.addEventListener('change', () => {
    cull.gap = +els.gap.value;
    resort();
    cull.cursor = 0;
    persistCull();
    if (cull.view === 'viewer') renderViewer();
    else renderGrid();
  });
  els.size.addEventListener('input', () => {
    cull.size = +els.size.value;
    document.documentElement.style.setProperty('--tw', `${cull.size}px`);
    persistCull();
  });

  els.large.addEventListener('click', () => openViewer(1));
  els.side2.addEventListener('click', () => openViewer(2));
  els.side4.addEventListener('click', () => openViewer(4));
  els.group.addEventListener('click', () => openViewer(cull.n, true));
  els.pin.addEventListener('click', openPin);
  els.pinClear.addEventListener('click', clearPin);
  els.next.addEventListener('click', nextStage);
  els.developBtn.addEventListener('click', () => {
    const list = currentList();
    const p = list[cull.cursor] || photoById(state.selected);
    if (p) openPhoto(p.id);
  });

  els.save.addEventListener('click', openSave);
  els.help.addEventListener('click', openHelp);
  els.addFiles.addEventListener('click', () => fileInput?.click());
  els.addFolder.addEventListener('click', () => folderInput?.click());
  els.lang.addEventListener('click', () => {
    setLang(getLang() === 'fr' ? 'en' : 'fr');
    refreshLanguage();
    toast(t('toast.lang'));
  });

  els.grid.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    const i = +card.dataset.i;
    if (e.target.closest('[data-check]')) {
      cull.cursor = i;
      toggle(card.dataset.id);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      cull.cursor = i;
      togglePin(card.dataset.id);
      return;
    }
    setCursor(i);
  });

  els.grid.addEventListener('dblclick', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    cull.cursor = +card.dataset.i;
    openViewer(cull.n);
  });

  els.vBack.addEventListener('click', closeViewer);
  els.viewer.querySelectorAll('[data-n]').forEach((b) => {
    b.addEventListener('click', () => {
      cull.n = +b.dataset.n;
      cull.group = false;
      cull.pinMode = false;
      renderViewer();
    });
  });
  els.vGroup.addEventListener('click', () => {
    cull.group = !cull.group;
    cull.pinMode = false;
    renderViewer();
  });
  els.vZoom.addEventListener('click', () => setZoom(!cull.zoom));
  els.vDevelop.addEventListener('click', () => {
    const list = currentList();
    const idx = viewIdx();
    if (!idx.length) return;
    const id = list[idx[0]].id;
    closeViewer();
    openPhoto(id);
  });

  els.modal.addEventListener('click', (e) => {
    if (e.target === els.modal) closeModal();
  });

  els.editTab.addEventListener('click', () => {
    const target = state.current || state.selected || photos[0]?.id;
    if (target) openPhoto(target);
  });

  els.filmstrip.addEventListener('click', (e) => {
    const item = e.target.closest('.strip-item');
    if (item) openPhoto(item.dataset.id);
  });

  els.before.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    els.before.classList.add('on');
    els.before.setPointerCapture(e.pointerId);
    setBypass(true);
  });
  for (const evt of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.before.addEventListener(evt, () => {
      els.before.classList.remove('on');
      setBypass(false);
    });
  }

  els.reset.addEventListener('click', () => {
    if (!state.current) return;
    applyEdit(ensureEdit(state.current), newEdit());
    syncPanel();
    renderPresets();
    scheduleRender();
    saveSoon();
    toast(t('toast.reset'));
  });

  els.export.addEventListener('click', exportPhoto);

  new ResizeObserver(() => scheduleRender()).observe(els.stage);

  window.addEventListener('hashchange', route);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveStore();
    else scheduleRender();
  });
  window.addEventListener('pagehide', saveStore);

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) setTimeout(() => b.blur(), 0);
  }, true);
  document.addEventListener('change', (e) => {
    if (e.target.tagName === 'SELECT' || e.target.type === 'range') e.target.blur();
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!els.modal.hidden) {
      if (e.key === 'Escape') closeModal();
      return;
    }
    if (e.target.closest('input, textarea, select, .slider')) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === 's' && photos.length) {
        e.preventDefault();
        openSave();
      }
      return;
    }
    if (e.altKey) return;
    if (e.key === '?') {
      e.preventDefault();
      openHelp();
      return;
    }
    if (state.view === 'cull') {
      const list = currentList();
      if (cull.view === 'viewer') {
        viewerKey(e, list);
      } else {
        gridKey(e, list);
      }
      return;
    }
    if (state.view === 'edit') {
      if (e.key === 'ArrowRight') { e.preventDefault(); stepPhoto(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepPhoto(-1); }
      else if (e.key === '\\') { e.preventDefault(); setBypass(true); }
      else if (e.key === 'Escape') location.hash = '#/cull';
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === '\\' && state.view === 'edit') setBypass(false);
  });
}

function gridKey(e, list) {
  if (!list.length) return;
  const k = e.key;
  if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'ArrowDown' || k === 'ArrowUp') {
    e.preventDefault();
    const cols = gridCols();
    const d = k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : k === 'ArrowDown' ? cols : -cols;
    setCursor(cull.cursor + d);
  } else if (k === ' ') {
    e.preventDefault();
    toggle(list[cull.cursor].id);
  } else if (k === 'Enter') {
    e.preventDefault();
    openViewer(cull.n);
  } else if (/^[1-4]$/.test(k)) {
    e.preventDefault();
    openViewer(+k);
  } else if (k === 'g' || k === 'G') {
    openViewer(cull.n, true);
  } else if (k === 'c' || k === 'C') {
    togglePin(list[cull.cursor].id);
  } else if (k === 'v' || k === 'V') {
    openPin();
  } else if (k === 'n' || k === 'N') {
    nextStage();
  } else if (k === 'b' || k === 'B' || k === 'Backspace') {
    e.preventDefault();
    prevStage();
  } else if (k === 'f' || k === 'F') {
    cycleShow();
  } else if (k === 'Home') {
    e.preventDefault();
    setCursor(0);
  } else if (k === 'End') {
    e.preventDefault();
    setCursor(list.length - 1);
  }
}

function viewerKey(e, list) {
  const idx = viewIdx();
  const k = e.key;
  if (k === 'Escape' || k === 'Enter') {
    e.preventDefault();
    closeViewer();
  } else if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'ArrowDown' || k === 'ArrowUp') {
    e.preventDefault();
    vMove(k === 'ArrowRight' || k === 'ArrowDown' ? 1 : -1);
  } else if (k === ' ') {
    e.preventDefault();
    if (idx.length === 1) toggle(list[idx[0]].id);
    else toast(t('viewer.paneKeys'));
  } else if (/^[1-4]$/.test(k)) {
    e.preventDefault();
    const i = idx[+k - 1];
    if (i !== undefined) toggle(list[i].id);
  } else if (k === 'g' || k === 'G') {
    cull.group = !cull.group;
    cull.pinMode = false;
    renderViewer();
  } else if (k === 'z' || k === 'Z') {
    setZoom(!cull.zoom);
  } else if (k === 'c' || k === 'C') {
    if (idx.length === 1) togglePin(list[idx[0]].id);
  } else if (k === 'v' || k === 'V') {
    openPin();
  } else if (k === 'n' || k === 'N') {
    nextStage();
  } else if (k === 'b' || k === 'B' || k === 'Backspace') {
    e.preventDefault();
    prevStage();
  } else if (k === 'f' || k === 'F') {
    cycleShow();
  } else if (k === 'Home') {
    e.preventDefault();
    cull.cursor = 0;
    renderViewer();
  } else if (k === 'End') {
    e.preventDefault();
    cull.cursor = Math.max(0, list.length - 1);
    renderViewer();
  }
}

/* ---------------------------------------------------------------- routing */
function route() {
  const hash = location.hash || '#/cull';
  const match = hash.match(/^#\/edit\/([\w-]+)/);
  if (match && photoById(match[1])) {
    enterEdit(match[1]);
    return;
  }
  if (hash.startsWith('#/edit')) {
    const target = state.current || state.selected || photos[0]?.id;
    if (target) {
      location.replace(`#/edit/${target}`);
      return;
    }
  }
  els.viewer.hidden = true;
  showCull();
}

/* ------------------------------------------------------------------- boot */
async function init() {
  applyI18n(document);
  els.lang.textContent = getLang().toUpperCase();
  els.lang.title = t('lang.switch');
  const res = await fetch('assets/data.json');
  if (!res.ok) throw new Error(`data.json: HTTP ${res.status}`);
  const data = await res.json();
  photos = data.photos.map((p) => ({ ...p, time: Date.parse(p.taken) || 0 }));
  try {
    const recs = await listLocal();
    for (const rec of recs) {
      try {
        const p = hydrateLocal(rec);
        if (p.preview && p.width) photos.push(p);
      } catch (err) {
        console.warn('Skipped stored photo', err);
      }
    }
  } catch (err) {
    console.warn('Library unavailable', err);
  }
  resort();
  loadCullState();
  buildPanel();
  buildFilmstrip();
  setupImportInputs();
  bindEvents();
  updateStatus();
  route();
  computeSharpness();
}

init().catch((err) => {
  console.error(err);
  document.body.innerHTML = `
    <div style="padding:40px;font:14px/1.6 -apple-system,sans-serif;color:#e9edf3">
      <h1 style="font-size:18px">JOY STUDIO could not start</h1>
      <p style="color:#9aa3b1">${String(err.message || err)}</p>
      <p style="color:#6b7381">Serve this folder over HTTP (e.g. <code>python3 -m http.server</code>) — WebGL2 is required.</p>
    </div>`;
});
