import { Renderer, Renderer2D, webgl2Available, shaderExcerpt } from './gl.js?v=59';
import { createSlider } from './sliders.js?v=59';
import { parsePresetXmp, buildPresetXmp, ratingXmp, HSL_CHANNELS } from './xmp.js?v=59';
import { t, getLang, setLang, applyI18n } from './i18n.js?v=59';
const tN = (key, n, vars = {}) => t(n === 1 ? `${key}One` : key, { n, ...vars });
import {
  listLocal, getLocal, putLocal, importFile, failedImportRecord, isSupported, canUseFs, listFolders, putFolder, removeFolderLocal,
  getCachedThumb, putCachedThumb, clearPhotos, clearThumbs, listDirectory, walkProject, findSidecar,
  ensurePermission, permissionState, verifyCopy, storageEstimate, removeLocal,
} from './library.js?v=59';
import { createWheel } from './wheels.js?v=59';
import { CloudAccount } from './account.js?v=59';
import { initSmartSort, openSmart, closeSmart, isSmartOpen, rerenderSmartSort } from './smartsort.js?v=59';
import * as adaptive from './adaptive.js?v=59';
import {
  initPhotoCoach, onPhotoChange, onLeaveEdit, openCoach, closeCoach, toggleCoach, isCoachOpen,
  getCoachCounts, rerenderCoach, guidancePaneHTML, bindGuidancePane,
} from './coach.js?v=59';
import { mergeCoachFields } from './coach-engine.js?v=59';
import { initConsistency, openConsistency, getConsistencySnapshot } from './consistency.js?v=59';
import { mergeConsistencyFields } from './consistency-engine.js?v=59';
import { PROFILE_LEGACY, PROFILE_STUDIO, PROFILE_PREF_KEY, normalizeProfile, profileFor } from './colour-profile.js?v=59';
import * as rawdiag from './rawdiag.js?v=59';

const HSL_KEYS = HSL_CHANNELS.map(([key]) => key);
const GRADES = ['shadows', 'midtones', 'highlights', 'global'];
const EFFECT_KEYS = [
  'glow', 'glowRadius', 'glowThreshold', 'glowSoftness', 'glowProtect',
  'bloom', 'bloomRadius', 'bloomThreshold',
  'diffusion', 'diffusionRadius', 'diffusionSoftness',
  'halation', 'halationRadius', 'halationThreshold', 'halationHue',
  'motion', 'motionAngle', 'motionLength',
  'streak', 'streakAngle', 'streakLength',
  'texture', 'clarity', 'dehaze',
];
const DETAIL_KEYS = [
  'sharpAmount', 'sharpRadius', 'sharpDetail', 'sharpMask',
  'nrLuma', 'nrLumaDetail', 'nrLumaContrast',
  'nrColor', 'nrColorDetail', 'nrColorSmooth',
];
const OPTICS_KEYS = ['ca', 'vigCorr'];
const GEOMETRY_KEYS = ['rotate', 'orientation', 'perspV', 'perspH', 'distortion'];
const LENS_PROFILES = [
  { name: 'Canon 24-70mm f/2.8 class', re: /canon.*(rf|ef).*24-70|24-70mm.*(canon|usm)/i, distort: 0.11, vig: 0.24 },
  { name: 'Nikon Z 24-70mm f/2.8 class', re: /(nikon|nikkor).*(z\s*)?24-70|24-70mm.*(nikon|nikkor)/i, distort: 0.1, vig: 0.22 },
  { name: 'Sony FE 24-70mm f/2.8 class', re: /sony.*(fe\s*)?24-70|fe\s*24-70mm/i, distort: 0.09, vig: 0.21 },
  { name: 'Canon 50mm prime class', re: /canon.*\b50mm\b|\b(ef|rf)\s*50mm/i, distort: -0.04, vig: 0.17 },
  { name: 'Nikon 50mm prime class', re: /(nikon|nikkor).*\b50mm\b/i, distort: -0.035, vig: 0.16 },
  { name: 'Fujinon 23mm prime class', re: /(fujinon|fujifilm).*(xf\s*)?23mm/i, distort: 0.07, vig: 0.2 },
  { name: 'Sigma 35mm prime class', re: /sigma.*35mm/i, distort: 0.05, vig: 0.18 },
  { name: 'Phone wide camera', re: /(iphone|pixel|samsung|galaxy|sm-g|sm-s|pixel\s*\d)/i, distort: 0.16, vig: 0.3 },
];
const GENERIC_LENS = { name: 'Generic lens profile', distort: 0.07, vig: 0.14 };
const NUMERIC_KEYS = [
  'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'temp', 'tint', 'vibrance', 'saturation', 'vignette', 'grain',
  ...EFFECT_KEYS, ...DETAIL_KEYS, ...OPTICS_KEYS, ...GEOMETRY_KEYS,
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

const IDENTITY_CURVE = [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1]];
const CURVE_CHANNELS = ['rgb', 'r', 'g', 'b'];
const CURVE_COLORS = { rgb: '#4c9ffe', r: '#ff6b6b', g: '#57c76a', b: '#6ea8ff' };
const CURVE_PRESETS = [
  { id: 'soft', key: 'curve.p.soft', pts: [[0, 0.025], [0.25, 0.225], [0.5, 0.5], [0.75, 0.775], [1, 0.975]] },
  { id: 'scurve', key: 'curve.p.scurve', pts: [[0, 0], [0.25, 0.11], [0.5, 0.5], [0.75, 0.89], [1, 1]] },
  { id: 'low', key: 'curve.p.low', pts: [[0, 0.11], [0.25, 0.36], [0.5, 0.5], [0.75, 0.64], [1, 0.89]] },
  { id: 'medium', key: 'curve.p.medium', pts: [[0, 0.045], [0.25, 0.17], [0.5, 0.5], [0.75, 0.83], [1, 0.955]] },
  { id: 'high', key: 'curve.p.high', pts: [[0, 0], [0.2, 0.06], [0.5, 0.5], [0.8, 0.94], [1, 1]] },
  { id: 'matte', key: 'curve.p.matte', pts: [[0, 0.19], [0.3, 0.37], [0.7, 0.68], [1, 0.84]] },
];

function identityCurve() {
  return IDENTITY_CURVE.map((p) => [p[0], p[1]]);
}

function identityCurves() {
  const out = {};
  for (const ch of CURVE_CHANNELS) out[ch] = identityCurve();
  return out;
}

function normCurve(raw) {
  if (!Array.isArray(raw)) return identityCurve();
  const pts = raw
    .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)])
    .sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-4) last[1] = p[1];
    else out.push(p);
  }
  return out.length >= 2 ? out : identityCurve();
}

function normCurves(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const ch of CURVE_CHANNELS) out[ch] = normCurve(src[ch]);
  return out;
}

function isIdentityCurve(curve) {
  return normCurve(curve).every(([x, y]) => Math.abs(x - y) < 0.002);
}

function isIdentityCurves(curves) {
  return CURVE_CHANNELS.every((ch) => isIdentityCurve(curves[ch]));
}

function curveSpline(pts) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const n = pts.length;
  const h = [];
  const d = [];
  for (let i = 0; i < n - 1; i++) {
    h[i] = xs[i + 1] - xs[i];
    d[i] = (ys[i + 1] - ys[i]) / h[i];
  }
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return { xs, ys, h, m };
}

function evalCurve(sp, x) {
  const { xs, ys, h, m } = sp;
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const t = (x - xs[i]) / h[i];
  const t2 = t * t;
  const t3 = t2 * t;
  return clamp(
    (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
      + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1],
    0, 1,
  );
}

function compositeCurveLut(curves) {
  const c = normCurves(curves);
  if (isIdentityCurves(c)) return null;
  const sp = {};
  for (const ch of CURVE_CHANNELS) sp[ch] = curveSpline(c[ch]);
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const base = evalCurve(sp.rgb, i / 255);
    lut[i * 4] = Math.round(evalCurve(sp.r, base) * 255);
    lut[i * 4 + 1] = Math.round(evalCurve(sp.g, base) * 255);
    lut[i * 4 + 2] = Math.round(evalCurve(sp.b, base) * 255);
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

function blendCurve(from, to, f) {
  const a = normCurve(from);
  const b = normCurve(to);
  if (f >= 1) return b.map((p) => [p[0], p[1]]);
  const xs = [...new Set([...a.map((p) => p[0]), ...b.map((p) => p[0])])].sort((p, q) => p - q);
  const sa = curveSpline(a);
  const sb = curveSpline(b);
  return xs.map((x) => [x, clamp(evalCurve(sa, x) + (evalCurve(sb, x) - evalCurve(sa, x)) * f, 0, 1)]);
}

function blendCurves(from, to, f) {
  const out = {};
  for (const ch of CURVE_CHANNELS) out[ch] = blendCurve(from[ch], to[ch], f);
  return out;
}

function newEdit() {
  return {
    exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    temp: 0, tint: 0, vibrance: 0, saturation: 0, vignette: 0, grain: 0, bw: false,
    glow: 0, glowRadius: 30, glowThreshold: 60, glowSoftness: 50, glowProtect: 30,
    bloom: 0, bloomRadius: 25, bloomThreshold: 72,
    diffusion: 0, diffusionRadius: 40, diffusionSoftness: 50,
    halation: 0, halationRadius: 30, halationThreshold: 65, halationHue: 22,
    motion: 0, motionAngle: 0, motionLength: 20,
    streak: 0, streakAngle: 0, streakLength: 40,
    texture: 0, clarity: 0, dehaze: 0,
    sharpAmount: 0, sharpRadius: 1, sharpDetail: 25, sharpMask: 0,
    nrLuma: 0, nrLumaDetail: 50, nrLumaContrast: 0,
    nrColor: 0, nrColorDetail: 50, nrColorSmooth: 50,
    ca: 0, vigCorr: 0,
    rotate: 0, perspV: 0, perspH: 0, distortion: 0,
    flipH: false, flipV: false, orientation: 0, lensCorr: false,
    wbMode: 'shot', profile: PROFILE_LEGACY,
    hsl: hslZero(), grading: gradeZero(), curves: identityCurves(),
    crop: { x: 0, y: 0, w: 1, h: 1 },
  };
}

const FULL_CROP = { x: 0, y: 0, w: 1, h: 1 };

const EDIT_RANGES = {
  exposure: [-2, 2], rotate: [-45, 45], orientation: [0, 3],
  sharpRadius: [0, 10], glowRadius: [0, 100], bloomRadius: [0, 100],
  diffusionRadius: [0, 100], halationRadius: [0, 100],
  motionAngle: [0, 360], streakAngle: [0, 360], halationHue: [0, 360],
  motionLength: [0, 100], streakLength: [0, 100],
  vigCorr: [-100, 100], distortion: [-100, 100],
  perspV: [-100, 100], perspH: [-100, 100],
};

function clampEdit(e) {
  for (const k of NUMERIC_KEYS) {
    if (!Number.isFinite(e[k])) { e[k] = 0; continue; }
    const r = EDIT_RANGES[k];
    e[k] = r ? clamp(e[k], r[0], r[1]) : clamp(e[k], -100, 100);
  }
}

function isFullCrop(c) {
  return !c || (c.x <= 0.0005 && c.y <= 0.0005 && c.w >= 0.999 && c.h >= 0.999);
}

function normCrop(raw) {
  if (!raw || ![raw.x, raw.y, raw.w, raw.h].every(Number.isFinite)) return { ...FULL_CROP };
  const x = clamp(raw.x, 0, 0.98);
  const y = clamp(raw.y, 0, 0.98);
  return { x, y, w: clamp(raw.w, 0.02, 1 - x), h: clamp(raw.h, 0.02, 1 - y) };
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

  { group: 'creative', section: 'fx.look', key: 'texture' },
  { group: 'creative', section: 'fx.look', key: 'clarity' },
  { group: 'creative', section: 'fx.look', key: 'dehaze' },
  { group: 'creative', section: 'fx.glow', key: 'glow' },
  { group: 'creative', section: 'fx.glow', key: 'glowRadius', min: 0, max: 100, def: 30, format: (v) => String(v) },
  { group: 'creative', section: 'fx.glow', key: 'glowThreshold', min: 0, max: 100, def: 60 },
  { group: 'creative', section: 'fx.glow', key: 'glowSoftness', min: 0, max: 100, def: 50 },
  { group: 'creative', section: 'fx.glow', key: 'glowProtect', min: 0, max: 100, def: 30 },
  { group: 'creative', section: 'fx.bloom', key: 'bloom' },
  { group: 'creative', section: 'fx.bloom', key: 'bloomRadius', min: 0, max: 100, def: 25, format: (v) => String(v) },
  { group: 'creative', section: 'fx.bloom', key: 'bloomThreshold', min: 0, max: 100, def: 72 },
  { group: 'creative', section: 'fx.diffusion', key: 'diffusion' },
  { group: 'creative', section: 'fx.diffusion', key: 'diffusionRadius', min: 0, max: 100, def: 40, format: (v) => String(v) },
  { group: 'creative', section: 'fx.diffusion', key: 'diffusionSoftness', min: 0, max: 100, def: 50 },
  { group: 'creative', section: 'fx.halation', key: 'halation' },
  { group: 'creative', section: 'fx.halation', key: 'halationRadius', min: 0, max: 100, def: 30, format: (v) => String(v) },
  { group: 'creative', section: 'fx.halation', key: 'halationThreshold', min: 0, max: 100, def: 65 },
  { group: 'creative', section: 'fx.halation', key: 'halationHue', min: 0, max: 360, def: 22, format: (v) => `${v}°` },
  { group: 'creative', section: 'fx.motion', key: 'motion' },
  { group: 'creative', section: 'fx.motion', key: 'motionAngle', min: 0, max: 360, format: (v) => `${v}°` },
  { group: 'creative', section: 'fx.motion', key: 'motionLength', min: 0, max: 100, def: 20, format: (v) => String(v) },
  { group: 'creative', section: 'fx.streak', key: 'streak' },
  { group: 'creative', section: 'fx.streak', key: 'streakAngle', min: 0, max: 360, format: (v) => `${v}°` },
  { group: 'creative', section: 'fx.streak', key: 'streakLength', min: 0, max: 100, def: 40, format: (v) => String(v) },

  { group: 'detail', section: 'fx.sharp', key: 'sharpAmount' },
  { group: 'detail', section: 'fx.sharp', key: 'sharpRadius', min: 0, max: 10, step: 0.1, def: 1, format: (v) => v.toFixed(1) },
  { group: 'detail', section: 'fx.sharp', key: 'sharpDetail', min: 0, max: 100, def: 25 },
  { group: 'detail', section: 'fx.sharp', key: 'sharpMask', min: 0, max: 100 },
  { group: 'detail', section: 'fx.nr', key: 'nrLuma' },
  { group: 'detail', section: 'fx.nr', key: 'nrLumaDetail', min: 0, max: 100, def: 50 },
  { group: 'detail', section: 'fx.nr', key: 'nrLumaContrast', min: 0, max: 100 },
  { group: 'detail', section: 'fx.nr', key: 'nrColor' },
  { group: 'detail', section: 'fx.nr', key: 'nrColorDetail', min: 0, max: 100, def: 50 },
  { group: 'detail', section: 'fx.nr', key: 'nrColorSmooth', min: 0, max: 100, def: 50 },

  { group: 'geometry', section: 'fx.geom', key: 'rotate', min: -45, max: 45, step: 0.1,
    format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°` },
  { group: 'geometry', section: 'fx.geom', key: 'perspV' },
  { group: 'geometry', section: 'fx.geom', key: 'perspH' },
  { group: 'geometry', section: 'fx.geom', key: 'distortion' },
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
const LABEL_COLORS = [
  ['red', '#e5484d', 'labels.red'],
  ['yellow', '#f2b84b', 'labels.yellow'],
  ['green', '#3ecf8e', 'labels.green'],
  ['blue', '#4c9ffe', 'labels.blue'],
  ['purple', '#c084fc', 'labels.purple'],
];
const LABEL_MEANS_KEY = 'joy.labelmeans.v1';
const labelMeans = readStore(LABEL_MEANS_KEY, {});
function labelHex(key) {
  return LABEL_COLORS.find((c) => c[0] === key)?.[1] || '';
}
function labelName(key) {
  return labelMeans[key] || t(`labels.default.${key}`);
}
const SHORTCUTS = [
  ['← → ↑ ↓', 'help.arrows'],
  ['P X U', 'help.pxu'],
  ['Space', 'help.space'],
  ['Enter', 'help.enter'],
  ['2 3 4', 'help.digits'],
  ['G', 'help.g'],
  ['C', 'help.c'],
  ['Ctrl + click', 'help.c'],
  ['V', 'help.v'],
  ['S', 'viewer.swap'],
  ['T', 'help.t'],
  ['Z', 'help.z'],
  ['Del', 'help.del'],
  ['⌘/Ctrl + Z', 'help.undo'],
  ['Shift + 1 2 3 4 5', 'help.labels'],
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
  deleteBtn: $('#btn-delete'),
  rejectBatch: $('#btn-reject-batch'),
  rejectCount: $('#reject-count'),
  labelsBtn: $('#btn-labels'),
  keysBtn: $('#btn-keys'),
  vDelete: $('#v-delete'),
  vSwap: $('#v-swap'),
  vStrip: $('#v-strip'),
  vFull: $('#v-full'),
  vstrip: $('#vstrip'),
  developBtn: $('#btn-develop'),
  count: $('#count'),
  addFiles: $('#btn-add-files'),
  addFolder: $('#btn-add-folder'),
  stage: $('#stage'),
  stageTools: $('#stage-tools'),
  canvas: $('#canvas'),
  canvasBefore: $('#canvas-before'),
  holdBadge: $('#hold-badge'),
  canvasWrap: $('#canvas-wrap'),
  ba: $('#ba'),
  baLine: $('#ba-line'),
  baGrip: $('#ba-grip'),
  cropBtn: $('#btn-crop'),
  compareBtn: $('#btn-compare'),
  fitBtn: $('#btn-fit'),
  zoomBtn: $('#btn-zoom100'),
  gridBtn: $('#btn-grid-toggle'),
  fullBtn: $('#btn-fullscreen'),
  originalBtn: $('#btn-original'),
  moreBtn: $('#btn-more'),
  devMenu: $('#dev-menu'),
  gridOverlay: $('#grid-overlay'),
  flipH: $('#flip-h'),
  rotCcw: $('#rot-ccw'),
  rotCw: $('#rot-cw'),
  rot180: $('#rot-180'),
  flipV: $('#flip-v'),
  geomLock: $('#geom-lock'),
  cropUi: $('#crop-ui'),
  cropBox: $('#crop-box'),
  cropGuides: $('#crop-guides'),
  cropBar: $('#crop-bar'),
  cropAspect: $('#crop-aspect'),
  cropGuide: $('#crop-guide'),
  cropGuideName: $('#crop-guide-name'),
  cropReset: $('#crop-reset'),
  cropDone: $('#crop-done'),
  stageInfo: $('#stage-info'),
  panelScroll: $('#panel-scroll'),
  photoTitle: $('#photo-title'),
  photoMeta: $('#photo-meta'),
  filmstrip: $('#filmstrip'),
  reset: $('#btn-reset'),
  copyBtn: $('#btn-copy'),
  pasteBtn: $('#btn-paste'),
  versionsBtn: $('#btn-versions'),
  libNav: $('#lib-nav'),
  export: $('#btn-export'),
  exportVideo: $('#btn-export-video'),
  toast: $('#toast'),
  libTab: document.querySelector('[data-tab="library"]'),
  cullTab: null,
  editTab: document.querySelector('[data-tab="edit"]'),
  viewLibrary: $('#view-library'),
  libCrumbs: $('#lib-crumbs'),
  libGrid: $('#lib-grid'),
  libIntro: $('#lib-intro'),
  libSearch: $('#lib-search'),
  libSort: $('#lib-sort'),
  libDensity: [...document.querySelectorAll('#lib-density .tbtn')],
  libDates: $('#lib-dates'),
  libCache: $('#lib-cache'),
  libNew: $('#lib-new'),
  libImport: $('#lib-import'),
  libImportPhotos: $('#lib-import-photos'),
  libSelBar: $('#lib-selbar'),
  libSelCount: $('#lib-sel-count'),
  libSelAll: $('#lib-sel-all'),
  libSelNone: $('#lib-sel-none'),
  libSelInvert: $('#lib-sel-invert'),
  libSelMove: $('#lib-sel-move'),
  libSelExport: $('#lib-sel-export'),
  libSelRemove: $('#lib-sel-remove'),
  libSelDel: $('#lib-sel-del'),
  libSelClear: $('#lib-sel-clear'),
  ctxMenu: $('#ctxmenu'),
  finalizeBtn: $('#btn-finalize'),
  viewer: $('#viewer'),
  vInfo: $('#v-info'),
  vBack: $('#v-back'),
  vGroup: $('#v-group'),
  vZoom: $('#v-zoom'),
  vDevelop: $('#v-develop'),
  panes: $('#panes'),
  modal: $('#modal'),
  modalBox: $('#modal-box'),
  // redesign shell (v46)
  side: $('#side'),
  btnSide: $('#btn-side'),
  btnSettings: $('#btn-settings'),
  mSettings: $('#m-settings'),
  viewHome: $('#view-home'),
  homeWrap: $('#home-wrap'),
  viewSettings: $('#view-settings'),
  setNav: $('#set-nav'),
  setPane: $('#set-pane'),
  libMore: $('#lib-more'),
  libMenu: $('#lib-menu'),
  cullMore: $('#btn-cull-more'),
  cullMenu: $('#cull-menu'),
  pickCurrent: $('#btn-pick-current'),
  btnCine: $('#btn-cine'),
  viewPresets: $('#view-presets'),
  pvCats: $('#pv-cats'),
  pvScenes: $('#pv-scenes'),
  pvNote: $('#pv-note'),
  pvGrid: $('#pv-grid'),
  onboard: $('#onboard'),
  guidanceStrip: $('#guidance-strip'),
  tour: $('#tour'),
  tourSpot: $('#tour-spot'),
  tourCard: $('#tour-card'),
  tourKicker: $('#tour-kicker'),
  tourTitle: $('#tour-title'),
  tourBody: $('#tour-body'),
  tourSkip: $('#tour-skip'),
  tourBack: $('#tour-back'),
  tourNext: $('#tour-next'),
  obStart: $('#ob-start'),
  obLevels: $('#ob-levels'),
  obLevelBack: $('#ob-level-back'),
  obLevelNext: $('#ob-level-next'),
  obExplore: $('#ob-explore'),
  obClose: $('#ob-close'),
  obName: $('#ob-name'),
  obNameSkip: $('#ob-name-skip'),
  obNameNext: $('#ob-name-next'),
  obThemeBack: $('#ob-theme-back'),
  obThemeNext: $('#ob-theme-next'),
  obFlowBack: $('#ob-flow-back'),
  obFlowDone: $('#ob-flow-done'),
};

const state = {
  view: 'cull',
  current: null,
  selected: null,
  lastPreset: null,
  activeMix: 'red',
  activeGrade: 'shadows',
  cropMode: false,
  compare: false,
  wbPick: false,
  ba: 0.5,
  guide: 'thirds',
  cropAspect: 0,
  preview: null,
  devSel: new Set(),
  compareRef: null,
  showGrid: false,
  zoom100: false,
  geomLock: true,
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
  rejects: new Set(),
  labels: {},
  undo: [],
  cine: false,
  strip: false,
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
const LIBMAP_KEY = 'joy.libmap.v1';
const libmap = readStore(LIBMAP_KEY, {});
const LIBHIDDEN_KEY = 'joy.libhidden.v1';
const libHidden = readStore(LIBHIDDEN_KEY, {});
const LIBNames_KEY = 'joy.libnames.v1';
const libNames = readStore(LIBNames_KEY, {});

/* ---------------------------------------------- trash, versions, history */
const TRASH_KEY = 'joy.trash.v1';
const trash = readStore(TRASH_KEY, {});
const VCOPY_KEY = 'joy.vcopies.v1';
const vcopies = readStore(VCOPY_KEY, {});
const HIST_KEY = 'joy.hist.v1';
const editHist = readStore(HIST_KEY, {});
const RAWMODE_KEY = 'joy.rawmode.v1';
const RAW_MODES = ['both', 'raw', 'jpg'];
let rawMode = readStore(RAWMODE_KEY, 'both');
if (!RAW_MODES.includes(rawMode)) rawMode = 'both';
const NAV_KEY = 'joy.libnav.v1';
const NAV_VIEWS = ['all', 'recent', 'trash', 'edited'];
let libCollection = NAV_VIEWS.includes(readStore(NAV_KEY, 'all')) ? readStore(NAV_KEY, 'all') : 'all';
const GRID_KEY = 'joy.gridsize.v1';
const GRID_SIZES = ['compact', 'comfortable', 'large'];
let libDensity = readStore(GRID_KEY, 'comfortable');
if (!GRID_SIZES.includes(libDensity)) libDensity = 'comfortable';
const DATES_KEY = 'joy.dates.v1';
let libShowDates = readStore(DATES_KEY, false) === true;
const COVERS_KEY = 'joy.covers.v1';
const coverChoice = readStore(COVERS_KEY, {}) || {};
const PAIRSRC_KEY = 'joy.pairsrc.v1';
const pairPref = readStore(PAIRSRC_KEY, {}) || {};
const UNPAIR_KEY = 'joy.unpair.v1';
const unpaired = new Set(readStore(UNPAIR_KEY, []) || []);

const saveTrash = () => { try { localStorage.setItem(TRASH_KEY, JSON.stringify(trash)); } catch { /* private mode */ } };
const saveVcopies = () => { try { localStorage.setItem(VCOPY_KEY, JSON.stringify(vcopies)); } catch { /* private mode */ } };
const saveEditHist = () => { try { localStorage.setItem(HIST_KEY, JSON.stringify(editHist)); } catch { /* private mode */ } };
const saveRawMode = () => { try { localStorage.setItem(RAWMODE_KEY, JSON.stringify(rawMode)); } catch { /* private mode */ } };
const saveLibCollection = () => { try { localStorage.setItem(NAV_KEY, JSON.stringify(libCollection)); } catch { /* private mode */ } };
const saveDensity = () => { try { localStorage.setItem(GRID_KEY, JSON.stringify(libDensity)); } catch { /* private mode */ } };
const saveDates = () => { try { localStorage.setItem(DATES_KEY, JSON.stringify(libShowDates)); } catch { /* private mode */ } };
const saveCovers = () => { try { localStorage.setItem(COVERS_KEY, JSON.stringify(coverChoice)); } catch { /* private mode */ } };
const savePairPref = () => { try { localStorage.setItem(PAIRSRC_KEY, JSON.stringify(pairPref)); } catch { /* private mode */ } };
const saveUnpaired = () => { try { localStorage.setItem(UNPAIR_KEY, JSON.stringify([...unpaired])); } catch { /* private mode */ } };

function isTrashable(p) {
  return !!(p && p.local && !p.virtualOf && !p.handle && !p.project);
}

function cloneEdit(e) {
  return JSON.parse(JSON.stringify(normalizeEdit(e)));
}

/* Per-photo edit history: each entry is a full edit snapshot. Slider drags are
   coalesced by scheduleHistory so one gesture becomes one undoable step. */
function histFor(id) {
  if (!editHist[id] || !Array.isArray(editHist[id].stack)) editHist[id] = { stack: [], idx: -1 };
  return editHist[id];
}

function commitHistory(id, label, before = null) {
  if (!id) return;
  const h = histFor(id);
  const cur = cloneEdit(ensureEdit(id));
  if (h.idx < 0) {
    h.stack.push({ edit: before ? cloneEdit(before) : newEdit(), label: 'hist.initial', t: Date.now() });
    h.idx = 0;
  }
  if (sameEdit(h.stack[h.idx]?.edit, cur)) return;
  h.stack = h.stack.slice(0, h.idx + 1);
  h.stack.push({ edit: cur, label, t: Date.now() });
  if (h.stack.length > 80) h.stack.splice(0, h.stack.length - 80);
  h.idx = h.stack.length - 1;
  saveEditHist();
}

let histTimer = 0;
let histPending = null;
function scheduleHistory(id, label, before = null) {
  clearTimeout(histTimer);
  histPending = { id, label, before };
  histTimer = window.setTimeout(flushHistory, 650);
}
function flushHistory() {
  clearTimeout(histTimer);
  const p = histPending;
  histPending = null;
  if (p) commitHistory(p.id, p.label, p.before);
}
function applyHistEntry(id, entry) {
  if (!entry) return;
  edits[id] = cloneEdit(entry.edit);
  saveStore();
  if (state.current === id) {
    state.preview = null;
    rendererImage = null;
    croppedCache = { key: '', src: null };
    syncPanel();
    scheduleRender();
    updateMeta(photoById(id));
  }
}
function undoEdit(id = state.current) {
  flushHistory();
  if (!id) return false;
  const h = editHist[id];
  if (!h || h.idx <= 0) { toast(t('hist.none')); return false; }
  const undone = h.stack[h.idx]?.label || '';
  h.idx -= 1;
  applyHistEntry(id, h.stack[h.idx]);
  saveEditHist();
  adaptive.noteUndo(undone);
  toast(t('hist.undone'), 1200);
  return true;
}
function redoEdit(id = state.current) {
  flushHistory();
  if (!id) return false;
  const h = editHist[id];
  if (!h || h.idx >= h.stack.length - 1) { toast(t('hist.noRedo')); return false; }
  h.idx += 1;
  applyHistEntry(id, h.stack[h.idx]);
  saveEditHist();
  toast(t('hist.redone'), 1200);
  return true;
}

/* Photo memory helpers (never touch disk) */
function photoUrls(p) {
  return [p?.preview, p?.thumb, p?.large, p?.originalUrl].filter((u) => typeof u === 'string' && u.startsWith('blob:'));
}
function removePhotosFromMemory(ids, { revoke = true } = {}) {
  const gone = new Set(ids);
  const urls = new Set();
  for (const id of gone) {
    const p = photoById(id);
    if (p && revoke) for (const u of photoUrls(p)) urls.add(u);
    lib.sel.delete(`p:${id}`);
  }
  photos = photos.filter((x) => !gone.has(x.id));
  cull.pin = cull.pin.filter((x) => !gone.has(x));
  if (state.current && gone.has(state.current)) {
    state.current = null;
    currentImage = null;
  }
  if (state.selected && gone.has(state.selected)) state.selected = null;
  for (const u of urls) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
}
function trashPhoto(id) {
  const p = photoById(id);
  if (!isTrashable(p)) return false;
  trash[id] = { at: Date.now() };
  saveTrash();
  const ids = [id, ...photos.filter((x) => x.virtualOf === id).map((x) => x.id)];
  removePhotosFromMemory(ids);
  return true;
}

/* Virtual copies share the original's preview/original blobs and storage
   record; only editing instructions and history are duplicated. */
function materializeVC(base, vc) {
  return {
    ...base,
    id: `${base.id}_vc_${vc.id}`,
    title: `${base.title} · ${vc.name}`,
    virtualOf: base.id,
    vcId: vc.id,
    vcName: vc.name,
  };
}
function versionsOf(id) {
  const p = photoById(id);
  const baseId = p?.virtualOf || id;
  return vcopies[baseId] || [];
}
function uniqueVCName(base, wanted = '') {
  const used = new Set((vcopies[base.id] || []).map((v) => v.name));
  let name = String(wanted || '').trim();
  if (!name) {
    let n = 1;
    while (used.has(`${t('vc.defaultName')} ${n}`)) n += 1;
    return `${t('vc.defaultName')} ${n}`;
  }
  if (!used.has(name)) return name;
  let n = 2;
  while (used.has(`${name} ${n}`)) n += 1;
  return `${name} ${n}`;
}
function makeVirtualCopy(fromId = state.current, { name = '', open = true } = {}) {
  const src = photoById(fromId);
  if (!src) return null;
  const baseId = src.virtualOf || src.id;
  const base = photoById(baseId);
  if (!base) return null;
  const vc = { id: uid('v'), name: uniqueVCName(base, name), created: Date.now() };
  (vcopies[baseId] ||= []).push(vc);
  saveVcopies();
  const clone = materializeVC(base, vc);
  const at = photos.findIndex((p) => p.id === src.id);
  photos.splice(at >= 0 ? at + 1 : photos.length, 0, clone);
  edits[clone.id] = cloneEdit(ensureEdit(src.id));
  editHist[clone.id] = { stack: [{ edit: cloneEdit(edits[clone.id]), label: 'hist.initial', t: Date.now() }], idx: 0 };
  saveStore();
  saveEditHist();
  resort();
  buildFilmstrip();
  updateStatus();
  toast(t('vc.created', { name: vc.name }), 2200);
  if (open) openPhoto(clone.id);
  return clone;
}
function syncVirtualCopies() {
  photos = photos.filter((p) => !p.virtualOf);
  for (const base of [...photos]) {
    const list = vcopies[base.id] || [];
    const clones = list.map((vc) => materializeVC(base, vc));
    if (!clones.length) continue;
    const at = photos.indexOf(base);
    photos.splice(at + 1, 0, ...clones);
  }
  buildFilmstrip();
}
function renameVirtualCopy(id, name) {
  const p = photoById(id);
  if (!p?.virtualOf) return;
  const list = vcopies[p.virtualOf] || [];
  const vc = list.find((v) => v.id === p.vcId);
  if (!vc) return;
  vc.name = uniqueVCName(photoById(p.virtualOf), name);
  p.vcName = vc.name;
  p.title = `${photoById(p.virtualOf)?.title || ''} · ${vc.name}`;
  saveVcopies();
  buildFilmstrip();
  if (state.current === id) { updateMeta(p); document.title = `${t('title.edit')} — ${p.title}`; }
}
function deleteVirtualCopy(id) {
  const p = photoById(id);
  if (!p?.virtualOf) return;
  const base = photoById(p.virtualOf);
  const list = vcopies[p.virtualOf] || [];
  const at = list.findIndex((v) => v.id === p.vcId);
  if (at >= 0) list.splice(at, 1);
  if (!list.length) delete vcopies[p.virtualOf];
  saveVcopies();
  delete edits[id];
  delete editHist[id];
  saveStore();
  saveEditHist();
  removePhotosFromMemory([id], { revoke: false });
  resort();
  buildFilmstrip();
  updateStatus();
  toast(t('vc.deleted'), 2000);
  if (state.current === id || state.view === 'edit') {
    if (base) openPhoto(base.id);
    else location.hash = '#/library';
  }
}

/* RAW+JPEG logical pairing (display grouping only; both files stay intact) */
const RAW_FILE_RE = /\.(cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|rw2|orf|dng|pef|srw|3fr|iiq|mos)$/i;
const JPG_FILE_RE = /\.(jpe?g|png|webp|heic|heif|tiff?)$/i;
const JPEG_ONLY_RE = /\.jpe?g$/i;
const pairIndex = new Map();
function insideName(p) {
  return p?.originalName || p?.file || p?.title || p?.name || '';
}
function isRawPhoto(p) {
  return !!p?.raw || RAW_FILE_RE.test(insideName(p));
}
function rawModeList(list) {
  if (rawMode === 'raw') return list.filter(isRawPhoto);
  if (rawMode === 'jpg') return list.filter((p) => !isRawPhoto(p) && JPEG_ONLY_RE.test(insideName(p)));
  return list;
}
function pairStem(p) {
  return splitName(insideName(p)).stem.toLowerCase().replace(/[\s_-]+/g, '');
}
function groupPairs(list) {
  list = rawModeList(list);
  if (rawMode !== 'both') { pairIndex.clear(); return list.map((p) => ({ lead: p, members: [p] })); }
  const buckets = new Map();
  for (const p of list) {
    const key = p.virtualOf ? `solo:${p.id}` : `pair:${p.handle ? p.srcName || '' : 'lib'}:${pairStem(p)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(p);
  }
  const out = [];
  pairIndex.clear();
  for (const [key, members] of buckets) {
    const hasRaw = members.some(isRawPhoto);
    const hasJpg = members.some((p) => JPG_FILE_RE.test(insideName(p)));
    if (members.length > 1 && hasRaw && hasJpg && !unpaired.has(key)) {
      const usable = members.filter((p) => !p.failed);
      const pref = pairPref[key];
      let lead = usable.find(isRawPhoto) || usable[0] || members[0];
      if (pref && usable.length) {
        const wanted = usable.find((p) => (pref === 'raw') === isRawPhoto(p));
        if (wanted) lead = wanted;
      }
      pairIndex.set(key, members.map((m) => m.id));
      out.push({ lead, members, key });
    } else {
      for (const m of members) out.push({ lead: m, members: [m] });
    }
  }
  return out;
}

/* Copy / paste settings groups actually supported by the engine */
const COPY_GROUPS = [
  { key: 'wb', label: 'cp.g.wb', keys: ['temp', 'tint'] },
  { key: 'light', label: 'cp.g.light', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  { key: 'curve', label: 'cp.g.curve' },
  { key: 'hsl', label: 'cp.g.hsl' },
  { key: 'color', label: 'cp.g.color', keys: ['vibrance', 'saturation', 'bw'] },
  { key: 'grading', label: 'cp.g.grading' },
  { key: 'effects', label: 'cp.g.effects', keys: ['vignette', 'grain', ...EFFECT_KEYS] },
  { key: 'detail', label: 'cp.g.detail', keys: DETAIL_KEYS },
  { key: 'optics', label: 'cp.g.optics', keys: [...OPTICS_KEYS, 'lensCorr'] },
  { key: 'crop', label: 'cp.g.crop' },
  { key: 'geometry', label: 'cp.g.geometry', keys: [...GEOMETRY_KEYS, 'flipH', 'flipV'] },
];
let settingsClip = null;
const BOOL_KEYS = new Set(['bw', 'flipH', 'flipV', 'lensCorr']);

function copyAdj(edit, groups) {
  const adj = {};
  for (const key of groups) {
    const g = COPY_GROUPS.find((x) => x.key === key);
    if (!g) continue;
    if (g.keys) for (const k of g.keys) adj[k] = BOOL_KEYS.has(k) ? !!edit[k] : edit[k];
    else if (key === 'curve') adj.curves = normCurves(edit.curves);
    else if (key === 'hsl') adj.hsl = JSON.parse(JSON.stringify(edit.hsl));
    else if (key === 'grading') adj.grading = JSON.parse(JSON.stringify(edit.grading));
    else if (key === 'crop') adj.crop = { ...normCrop(edit.crop) };
  }
  return adj;
}

const lib = {
  folders: [],
  loaded: false,
  stack: [],
  files: [],
  subs: [],
  search: '',
  sort: 'name',
  token: 0,
  urls: [],
  thumbs: new Map(),
  covers: new Map(),
  counts: new Map(),
  coverPending: new Set(),
  queue: [],
  running: 0,
  opening: false,
  sel: new Set(),
  focus: '',
  hoverTimer: 0,
};

const finalize = {
  busy: false,
  abort: false,
  dest: null,
  destName: '',
};

let renderer = null;
let rendererMode = '';
let glFailure = null;
let glNoticeShown = false;
let glBadge = null;
const COMPAT_KEY = 'joy.gl2d';
let currentImage = null;
let rendererImage = null;
let croppedCache = { key: '', src: null };
let orientedCache = { key: '', src: null };
let optRemoveCa = null;
let optLensCorr = null;
let cropDrag = null;
let cropHistoryBefore = null;
let renderQueued = false;
let saveTimer = 0;
let cloud = null;
let libSearchTimer = 0;
const imageCache = new Map();
let syncing = false;
let holdingOriginal = false;
let wbSampleCache = { key: '', canvas: null };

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
  saveTimer = window.setTimeout(() => {
    saveStore();
    cloud?.scheduleSync();
  }, 250);
}

function normalizeEdit(raw = {}) {
  const e = newEdit();
  for (const k of NUMERIC_KEYS) if (Number.isFinite(raw[k])) e[k] = raw[k];
  clampEdit(e);
  e.bw = !!raw.bw;
  e.flipH = !!raw.flipH;
  e.flipV = !!raw.flipV;
  e.orientation = ((Math.round(Number(raw.orientation) || 0) % 4) + 4) % 4;
  e.lensCorr = !!raw.lensCorr;
  e.profile = normalizeProfile(raw.profile);
  e.wbMode = ['shot', 'auto', 'custom'].includes(raw.wbMode)
    ? raw.wbMode
    : (e.temp !== 0 || e.tint !== 0 ? 'custom' : 'shot');
  e.curves = normCurves(raw.curves || (Array.isArray(raw.curve) ? { rgb: raw.curve } : null));
  e.crop = normCrop(raw.crop);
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

function profileDefaultPref() {
  try {
    return normalizeProfile(localStorage.getItem(PROFILE_PREF_KEY));
  } catch {
    return PROFILE_LEGACY;
  }
}

function setProfileDefaultPref(v) {
  const id = normalizeProfile(v);
  try { localStorage.setItem(PROFILE_PREF_KEY, id); } catch { /* private mode: keep in memory */ }
  return id;
}

function ensureEdit(id) {
  const edit = normalizeEdit(edits[id]);
  if (developSignature(edit) === developSignature(DEFAULTS)) edit.profile = profileDefaultPref();
  edits[id] = edit;
  return edit;
}

function applyEdit(target, source) {
  const next = normalizeEdit(source);
  for (const k of NUMERIC_KEYS) target[k] = next[k];
  target.bw = next.bw;
  target.flipH = next.flipH;
  target.flipV = next.flipV;
  target.orientation = next.orientation;
  target.lensCorr = next.lensCorr;
  target.profile = next.profile;
  target.wbMode = next.wbMode;
  target.curves = next.curves;
  target.hsl = next.hsl;
  target.grading = next.grading;
  if (source && source.crop) target.crop = next.crop;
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
    img.onerror = () => reject(new Error(`Image failed to load (${src.startsWith('blob:') ? 'blob URL' : src.startsWith('data:') ? 'data URL' : src})`));
    img.src = src;
  });
  // A rejected promise must not be cached, otherwise retrying can never succeed.
  promise.catch(() => { if (imageCache.get(src) === promise) imageCache.delete(src); });
  imageCache.set(src, promise);
  return promise;
}

function lensProfileFor(photo) {
  const text = [photo?.lens, photo?.camera].filter(Boolean).join(' ').trim();
  if (!text) return null;
  for (const p of LENS_PROFILES) if (p.re.test(text)) return p;
  return null;
}

function lensCorrectionFor(photo) {
  const profile = lensProfileFor(photo);
  if (profile) return { ...profile, matched: true };
  return { ...GENERIC_LENS, matched: false };
}

function lensStatusText(edit, photo) {
  if (!edit?.lensCorr) return t('optics.statusOff');
  const profile = lensProfileFor(photo);
  const ident = photo?.lens || photo?.camera || '';
  if (profile) return t('optics.statusMatched', { profile: profile.name, lens: ident });
  if (ident) return t('optics.statusGeneric', { lens: ident });
  return t('optics.statusNoMeta');
}

function toGL(edit, photo = null) {
  const e = normalizeEdit(edit);
  const p = photo || (state.current ? photoById(state.current) : null);
  const lens = e.lensCorr ? lensCorrectionFor(p) : null;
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
    glow: e.glow / 100,
    glowRadius: e.glowRadius,
    glowThreshold: e.glowThreshold / 100,
    glowSoft: e.glowSoftness / 100,
    glowProtect: e.glowProtect / 100,
    bloom: e.bloom / 100,
    bloomRadius: e.bloomRadius,
    bloomThreshold: e.bloomThreshold / 100,
    diffusion: e.diffusion / 100,
    diffusionRadius: e.diffusionRadius,
    diffusionSoft: e.diffusionSoftness / 100,
    halation: e.halation / 100,
    halationRadius: e.halationRadius,
    halationThreshold: e.halationThreshold / 100,
    halationHue: e.halationHue / 360,
    motion: e.motion / 100,
    motionAngle: e.motionAngle,
    motionLength: e.motionLength,
    streak: e.streak / 100,
    streakAngle: e.streakAngle,
    streakLength: e.streakLength,
    texture: e.texture / 100,
    clarity: e.clarity / 100,
    dehaze: e.dehaze / 100,
    sharp: e.sharpAmount / 100,
    sharpRadius: e.sharpRadius,
    sharpDetail: e.sharpDetail / 100,
    sharpMask: e.sharpMask / 100,
    nrL: e.nrLuma / 100,
    nrLDetail: e.nrLumaDetail / 100,
    nrLContrast: e.nrLumaContrast / 100,
    nrC: e.nrColor / 100,
    nrCDetail: e.nrColorDetail / 100,
    nrCSmooth: e.nrColorSmooth / 100,
    ca: e.ca / 100,
    profile59: e.profile === PROFILE_STUDIO,
    vigCorr: clamp(e.vigCorr / 100 + (lens ? lens.vig : 0), -1, 1),
    rot: e.rotate,
    perspV: e.perspV / 100,
    perspH: e.perspH / 100,
    distort: clamp(e.distortion / 100 + (lens ? lens.distort : 0), -1.5, 1.5),
    flipH: e.flipH ? 1 : 0,
    flipV: e.flipV ? 1 : 0,
    curveLut: compositeCurveLut(e.curves),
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
  if (!els.status) return;
  els.status.textContent = t('status.previews', { n: readyCount(), total: photos.length });
}

function toast(message, ms = 2100, action = null) {
  clearTimeout(toast.timer);
  els.toast.textContent = '';
  const text = document.createElement('span');
  text.textContent = message;
  els.toast.append(text);
  if (action && action.label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-act';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      clearTimeout(toast.timer);
      els.toast.classList.remove('show');
      action.onClick?.();
    });
    els.toast.append(btn);
  }
  els.toast.classList.toggle('has-act', !!(action && action.label));
  els.toast.classList.add('show');
  toast.timer = window.setTimeout(() => els.toast.classList.remove('show'), ms);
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
function compatRequested() {
  let flag = '';
  try {
    const q = new URLSearchParams(location.search).get('gl');
    if (q === 'off') sessionStorage.setItem(COMPAT_KEY, '1');
    if (q === 'on') sessionStorage.removeItem(COMPAT_KEY);
    flag = sessionStorage.getItem(COMPAT_KEY) || '';
  } catch { /* storage blocked */ }
  return flag === '1';
}

/* A canvas that already holds a WebGL context can never hand out a 2D one,
   so switching to the compatibility renderer swaps in a fresh element. */
function replaceCanvas() {
  const old = els.canvas;
  const fresh = document.createElement('canvas');
  for (const attr of old.attributes) fresh.setAttribute(attr.name, attr.value);
  fresh.width = old.width || 2;
  fresh.height = old.height || 2;
  old.replaceWith(fresh);
  els.canvas = fresh;
  rendererImage = null;
}

function setRenderBadge(text, warn = false) {
  if (!els.stageTools) return;
  if (!text) {
    glBadge?.remove();
    glBadge = null;
    return;
  }
  if (!glBadge) {
    glBadge = document.createElement('button');
    glBadge.type = 'button';
    glBadge.id = 'gl-badge';
    glBadge.className = 'gl-badge';
    glBadge.addEventListener('click', () => openRenderIssue(glFailure));
    els.stageTools.insertBefore(glBadge, els.stageTools.firstChild);
  }
  glBadge.textContent = text;
  glBadge.title = t('gl.compatTitle');
  glBadge.classList.toggle('warn', warn);
}

function watchContextLoss(r) {
  r.onLost = () => setRenderBadge(t('gl.restoring'), true);
  r.onRestored = (err) => {
    if (err) {
      console.error('Graphics context restore failed', err);
      setRenderBadge(t('gl.compatBadge'));
      return;
    }
    rendererImage = null;
    setRenderBadge(null);
    if (state.view === 'edit' && state.current) {
      try { draw(); } catch (e) { console.error(e); }
    }
  };
}

function getRenderer() {
  if (renderer) return renderer;
  if (compatRequested()) {
    replaceCanvas();
    renderer = new Renderer2D(els.canvas);
    rendererMode = '2d';
    setRenderBadge(t('gl.compatBadge'));
    return renderer;
  }
  try {
    renderer = new Renderer(els.canvas);
    rendererMode = 'gl';
    setRenderBadge(null);
    watchContextLoss(renderer);
  } catch (err) {
    console.error('WebGL2 renderer failed', err);
    glFailure = err;
    replaceCanvas();
    renderer = new Renderer2D(els.canvas);
    rendererMode = '2d';
    setRenderBadge(t('gl.compatBadge'));
    if (!glNoticeShown) {
      glNoticeShown = true;
      setTimeout(() => openRenderIssue(err), 80);
    }
  }
  return renderer;
}

window.__joyGL = () => ({
  mode: rendererMode,
  failure: glFailure?.kind || '',
  line: glFailure?.shader?.line || 0,
  info: glFailure?.glinfo || renderer?.info || null,
  webgl2: webgl2Available(),
});

function use2DForExport() {
  return rendererMode === '2d' || compatRequested() || !webgl2Available();
}

function renderToCompat(img, params, w, h, bypass = false) {
  if (!use2DForExport()) {
    try {
      return Renderer.renderTo(img, params, w, h, bypass);
    } catch (err) {
      console.error('WebGL export failed, falling back to CPU pipeline', err);
      if (!glFailure) glFailure = err;
      setRenderBadge(t('gl.compatBadge'));
    }
  }
  return Renderer2D.renderTo(img, params, w, h, bypass);
}

function fitCanvas(src = currentImage) {
  if (!src) return;
  elStageZoom();
  if (state.zoom100 && !state.cropMode) {
    const cap = 4096;
    const k = Math.min(1, cap / Math.max(src.width, src.height));
    const cssW = Math.max(1, Math.round(src.width * k));
    const cssH = Math.max(1, Math.round(src.height * k));
    els.canvas.style.width = `${cssW}px`;
    els.canvas.style.height = `${cssH}px`;
    renderer?.resize(cssW, cssH);
    return;
  }
  const pad = window.innerWidth <= 900 ? 24 : 40;
  const cropPad = state.cropMode ? 64 : 0;
  const toolsH = els.stageTools ? els.stageTools.offsetHeight : 0;
  const availW = Math.max(1, els.stage.clientWidth - pad);
  const availH = Math.max(1, els.stage.clientHeight - pad - cropPad - toolsH);
  const scale = Math.min(availW / src.width, availH / src.height);
  const cssW = Math.max(1, Math.floor(src.width * scale));
  const cssH = Math.max(1, Math.floor(src.height * scale));
  els.canvas.style.width = `${cssW}px`;
  els.canvas.style.height = `${cssH}px`;
  if (renderer?.mode === '2d') {
    const cap = window.innerWidth <= 900 ? 1000 : 1280;
    const k = Math.min(1, cap / Math.max(cssW, cssH));
    renderer.resize(Math.max(1, Math.round(cssW * k)), Math.max(1, Math.round(cssH * k)));
    return;
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer?.resize(Math.round(cssW * dpr), Math.round(cssH * dpr));
}

function elStageZoom() {
  els.stage.classList.toggle('zoom100', !!state.zoom100 && !state.cropMode);
}

function syncDevTools() {
  els.zoomBtn?.classList.toggle('on', state.zoom100);
  els.zoomBtn?.setAttribute('aria-pressed', state.zoom100 ? 'true' : 'false');
  els.gridBtn?.classList.toggle('on', state.showGrid);
  els.gridBtn?.setAttribute('aria-pressed', state.showGrid ? 'true' : 'false');
  els.gridOverlay && (els.gridOverlay.hidden = !state.showGrid);
  els.fullBtn?.classList.toggle('on', !!document.fullscreenElement);
  els.compareBtn?.setAttribute('aria-pressed', state.compare ? 'true' : 'false');
  els.cropBtn?.classList.toggle('on', state.cropMode);
}

function setZoom100(on) {
  if (!state.current) return;
  if (on && state.cropMode) setCrop(false);
  state.zoom100 = !!on;
  syncDevTools();
  scheduleRender();
  if (on) {
    setTimeout(() => {
      els.stage.scrollLeft = Math.max(0, (els.stage.scrollWidth - els.stage.clientWidth) / 2);
      els.stage.scrollTop = Math.max(0, (els.stage.scrollHeight - els.stage.clientHeight) / 2);
    }, 80);
  }
}

function setGrid(on) {
  state.showGrid = !!on;
  syncDevTools();
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
    return;
  }
  els.stage.requestFullscreen?.().catch(() => toast(t('toast.fullscreenBlocked')));
}

function toggleDevMenu(force) {
  if (!els.devMenu) return;
  const show = force ?? els.devMenu.hidden;
  els.devMenu.hidden = !show;
  els.moreBtn?.setAttribute('aria-expanded', show ? 'true' : 'false');
}

function cropSource(img, c) {
  if (!img || isFullCrop(c)) return img;
  const w = img.width;
  const h = img.height;
  const sw = Math.max(1, Math.round(w * c.w));
  const sh = Math.max(1, Math.round(h * c.h));
  const sx = clamp(Math.round(w * c.x), 0, w - sw);
  const sy = clamp(Math.round(h * c.y), 0, h - sh);
  const cv = document.createElement('canvas');
  cv.width = sw;
  cv.height = sh;
  cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return cv;
}

function orientationOf(edit) {
  const q = Math.round(Number(edit?.orientation) || 0);
  return ((q % 4) + 4) % 4;
}

function orientedSource(img, q) {
  if (!img || !q) return img;
  const cv = document.createElement('canvas');
  cv.width = q % 2 ? img.height : img.width;
  cv.height = q % 2 ? img.width : img.height;
  const ctx = cv.getContext('2d');
  if (!ctx) return img;
  ctx.imageSmoothingQuality = 'high';
  if (q === 1) { ctx.translate(cv.width, 0); ctx.rotate(Math.PI / 2); }
  else if (q === 2) { ctx.translate(cv.width, cv.height); ctx.rotate(Math.PI); }
  else { ctx.translate(0, cv.height); ctx.rotate(-Math.PI / 2); }
  ctx.drawImage(img, 0, 0);
  return cv;
}

function editOrientedSource(edit) {
  if (!currentImage) return null;
  const q = orientationOf(edit);
  const key = `${state.current}:${q}:${currentImage.width}x${currentImage.height}`;
  if (orientedCache.key !== key) orientedCache = { key, src: orientedSource(currentImage, q) };
  return orientedCache.src;
}

function orientedDims(img, edit) {
  if (!img) return { w: 0, h: 0 };
  return orientationOf(edit) % 2 ? { w: img.height, h: img.width } : { w: img.width, h: img.height };
}

function displaySource(edit) {
  const c = state.cropMode ? FULL_CROP : normCrop(edit.crop);
  const base = editOrientedSource(edit);
  const key = `${orientedCache.key}:${c.x.toFixed(4)}:${c.y.toFixed(4)}:${c.w.toFixed(4)}:${c.h.toFixed(4)}`;
  if (croppedCache.key !== key) croppedCache = { key, src: cropSource(base, c) };
  return croppedCache.src;
}

function draw() {
  if (!currentImage || !state.current) return;
  getRenderer();
  const edit = state.preview && state.preview.photo === state.current
    ? state.preview.edit
    : ensureEdit(state.current);
  const src = displaySource(edit);
  if (rendererImage !== src) {
    renderer.setImage(src);
    rendererImage = src;
  }
  fitCanvas(src);
  renderer.setParams(toGL(edit, state.current ? photoById(state.current) : null));
  renderer.setBypass(holdingOriginal);
  renderer.render();
  syncDevTools();
  if (holdingOriginal) return;
  refreshCompare();
  refreshCurveHistogram();
  if (state.cropMode) layoutCrop();
}

/* ------------------------------------------------------- compare / crop */
function applyBA() {
  const p = clamp(state.ba, 0.02, 0.98) * 100;
  els.canvasBefore.style.clipPath = `inset(0 ${100 - p}% 0 0)`;
  els.baLine.style.left = `${p}%`;
  els.baGrip.style.left = `${p}%`;
}

function refreshCompare() {
  const on = state.compare && !state.cropMode;
  els.ba.hidden = !on;
  els.canvasBefore.hidden = !on;
  if (!on) return;
  const cw = els.canvas.width;
  const ch = els.canvas.height;
  if (els.canvasBefore.width !== cw) els.canvasBefore.width = cw;
  if (els.canvasBefore.height !== ch) els.canvasBefore.height = ch;
  renderer.setBypass(true);
  renderer.render();
  const ctx = els.canvasBefore.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);
  ctx.drawImage(els.canvas, 0, 0);
  renderer.setBypass(false);
  renderer.render();
  applyBA();
}

function baSet(clientX) {
  const r = els.canvas.getBoundingClientRect();
  if (!r.width) return;
  state.ba = clamp((clientX - r.left) / r.width, 0.02, 0.98);
  applyBA();
}

function syncStageMode() {
  els.stage.classList.toggle('cropping', state.cropMode);
  els.stage.classList.toggle('comparing', state.compare);
}

function setCompare(on) {
  if (on && (state.cropMode || !state.current)) return;
  state.compare = !!on;
  els.compareBtn.classList.toggle('on', state.compare);
  els.compareBtn.setAttribute('aria-pressed', state.compare ? 'true' : 'false');
  if (state.compare) { state.ba = 0.5; setWBPick(false); toggleDevMenu(false); }
  syncStageMode();
  scheduleRender();
}

const GUIDE_ORDER = ['thirds', 'golden', 'spiral', 'center', 'diag', 'off'];

function drawGuides() {
  const g = state.guide;
  els.cropGuideName.textContent = t(`crop.guide.${g}`);
  els.cropGuides.className = `crop-guides${g === 'diag' ? ' diag' : ''}`;
  if (g === 'diag' || g === 'off') {
    els.cropGuides.innerHTML = '';
    return;
  }
  if (g === 'spiral') {
    els.cropGuides.innerHTML = '<svg class="crop-spiral" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M100 0 A61.8 61.8 0 0 1 38.2 61.8 A38.2 38.2 0 0 1 0 23.6 A23.6 23.6 0 0 1 23.6 0 A14.6 14.6 0 0 1 38.2 14.6"/></svg>';
    return;
  }
  const pos = g === 'thirds' ? [33.333, 66.667] : g === 'golden' ? [38.2, 61.8] : [50];
  els.cropGuides.innerHTML = `${pos.map((v) => `<i class="v" style="left:${v}%"></i>`).join('')}${pos.map((v) => `<i class="h" style="top:${v}%"></i>`).join('')}`;
}

function layoutCrop() {
  if (!state.cropMode || !state.current) return;
  const c = normCrop(ensureEdit(state.current).crop);
  const box = els.cropBox;
  box.style.left = `${c.x * 100}%`;
  box.style.top = `${c.y * 100}%`;
  box.style.width = `${c.w * 100}%`;
  box.style.height = `${c.h * 100}%`;
  els.cropUi.style.setProperty('--cx', `${c.x * 100}%`);
  els.cropUi.style.setProperty('--cy', `${c.y * 100}%`);
  els.cropUi.style.setProperty('--cw', `${c.w * 100}%`);
  els.cropUi.style.setProperty('--ch', `${c.h * 100}%`);
  drawGuides();
}

function setCrop(on) {
  if (on === state.cropMode) return;
  if (on && !state.current) return;
  state.cropMode = !!on;
  if (state.cropMode) {
    state.compare = false;
    state.zoom100 = false;
    state.cropAspect = 0;
    els.cropAspect.value = 'free';
    setWBPick(false);
    toggleDevMenu(false);
  }
  els.cropBtn.classList.toggle('on', state.cropMode);
  els.compareBtn.classList.remove('on');
  els.compareBtn.setAttribute('aria-pressed', 'false');
  els.cropBar.hidden = !state.cropMode;
  els.cropUi.hidden = !state.cropMode;
  els.ba.hidden = true;
  els.canvasBefore.hidden = true;
  saveSoon();
  syncDevTools();
  if (!state.cropMode) toast(t('toast.cropped'));
  syncStageMode();
  scheduleRender();
}

function aspectValue() {
  const v = els.cropAspect.value;
  if (v === 'free') return 0;
  if (v === 'orig') { const d = orientedDims(currentImage, ensureEdit(state.current)); return d.w && d.h ? d.w / d.h : 0; }
  return +v || 0;
}

function centeredAspect(a, edit) {
  if (!a || !currentImage) return { ...FULL_CROP };
  const d = orientedDims(currentImage, edit || ensureEdit(state.current));
  const k = (a * d.h) / d.w;
  const h = Math.min(1, 1 / k);
  const w = Math.min(1, h * k);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

function setAspect() {
  if (!state.current) return;
  state.cropAspect = aspectValue();
  if (state.cropAspect) {
    const ed = ensureEdit(state.current);
    const before = cloneEdit(ed);
    ed.crop = centeredAspect(state.cropAspect, ed);
    saveSoon();
    commitHistory(state.current, 'hist.crop', before);
  }
  layoutCrop();
}

function lockAspectRect(r, mode, s) {
  const a = state.geomLock ? state.cropAspect : 0;
  if (!a || mode === 'move' || !currentImage) return r;
  const d = orientedDims(currentImage, ensureEdit(state.current));
  const k = (a * d.h) / d.w;
  const MIN = 0.04;
  let w = mode === 'n' || mode === 's' ? r.h * k : r.w;
  if (mode.length === 2) {
    const dw = Math.abs(r.w - s.w);
    const dh = Math.abs(r.h - s.h);
    if (dh * k > dw) w = r.h * k;
  }
  const ax = mode.includes('w') ? s.x + s.w : mode.includes('e') ? s.x : s.x + s.w / 2;
  const ay = mode.includes('n') ? s.y + s.h : mode.includes('s') ? s.y : s.y + s.h / 2;
  const maxW = mode.includes('w') ? ax : mode.includes('e') ? 1 - ax : 2 * Math.min(ax, 1 - ax);
  const maxH = mode.includes('n') ? ay : mode.includes('s') ? 1 - ay : 2 * Math.min(ay, 1 - ay);
  w = Math.min(Math.max(w, MIN, MIN * k), maxW, maxH * k);
  let h = w / k;
  if (h > maxH) {
    h = maxH;
    w = h * k;
  }
  const x = mode.includes('w') ? ax - w : mode.includes('e') ? ax : ax - w / 2;
  const y = mode.includes('n') ? ay - h : mode.includes('s') ? ay : ay - h / 2;
  return { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h };
}

function cropDown(e) {
  if (!state.cropMode || !state.current) return;
  const handle = e.target.closest?.('.ch');
  if (!handle && !e.target.closest?.('#crop-box')) return;
  e.preventDefault();
  cropHistoryBefore = cloneEdit(ensureEdit(state.current));
  cropDrag = {
    id: e.pointerId,
    mode: handle ? handle.dataset.h : 'move',
    startX: e.clientX,
    startY: e.clientY,
    rect: { ...normCrop(ensureEdit(state.current).crop) },
    box: els.canvas.getBoundingClientRect(),
  };
  els.cropUi.setPointerCapture(e.pointerId);
}

function cropMove(e) {
  if (!cropDrag || e.pointerId !== cropDrag.id) return;
  e.preventDefault();
  const { mode, rect: s } = cropDrag;
  const dx = (e.clientX - cropDrag.startX) / (cropDrag.box.width || 1);
  const dy = (e.clientY - cropDrag.startY) / (cropDrag.box.height || 1);
  const MIN = 0.04;
  let r;
  if (mode === 'move') {
    r = { ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) };
  } else {
    let x0 = s.x;
    let y0 = s.y;
    let x1 = s.x + s.w;
    let y1 = s.y + s.h;
    if (mode.includes('w')) x0 = clamp(s.x + dx, 0, x1 - MIN);
    if (mode.includes('e')) x1 = clamp(s.x + s.w + dx, x0 + MIN, 1);
    if (mode.includes('n')) y0 = clamp(s.y + dy, 0, y1 - MIN);
    if (mode.includes('s')) y1 = clamp(s.y + s.h + dy, y0 + MIN, 1);
    r = lockAspectRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, mode, s);
  }
  ensureEdit(state.current).crop = r;
  layoutCrop();
}

function cropUp(e) {
  if (!cropDrag || e.pointerId !== cropDrag.id) return;
  cropDrag = null;
  saveSoon();
  if (state.current && cropHistoryBefore) commitHistory(state.current, 'hist.crop', cropHistoryBefore);
  cropHistoryBefore = null;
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
  const picked = stageSet(cull.round);
  if (cull.show === 'picked' || cull.show === 'checked') return pool.filter((p) => picked.has(p.id));
  if (cull.show === 'rejected') return pool.filter((p) => cull.rejects.has(p.id));
  if (cull.show === 'unmarked' || cull.show === 'unchecked') return pool.filter((p) => !picked.has(p.id) && !cull.rejects.has(p.id));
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
    cull.show = ['all', 'picked', 'rejected', 'unmarked', 'checked', 'unchecked'].includes(saved.show) ? saved.show : 'all';
    if (cull.show === 'checked') cull.show = 'picked';
    if (cull.show === 'unchecked') cull.show = 'unmarked';
    cull.rejects = new Set((saved.rejects || []).filter((id) => photoById(id)));
    cull.labels = {};
    for (const [id, key] of Object.entries(saved.labels || {})) {
      if (photoById(id) && labelHex(key)) cull.labels[id] = key;
    }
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
  // Rounds are no longer a user-facing concept: keep every earlier pick in the
  // single selection set so nothing disappears when an older workspace loads.
  if (cull.stages.length > 1) {
    const allPicks = new Set();
    for (const set of cull.stages) for (const id of set) allPicks.add(id);
    cull.stages = [allPicks];
  }
  cull.round = 0;
  resort();
}

function persistCull() {
  const stages = cull.stages.map((set) => [...set]);
  try {
    localStorage.setItem('joy.cull.v3', JSON.stringify({
      stages, cur: cull.round, show: cull.show, sort: cull.sort, gap: cull.gap, size: cull.size,
      rejects: [...cull.rejects], labels: cull.labels,
    }));
  } catch {
    /* private mode: keep state in memory */
  }
}
function saveLabelMeans() {
  try {
    localStorage.setItem(LABEL_MEANS_KEY, JSON.stringify(labelMeans));
  } catch { /* private mode */ }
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
  await Promise.all(photos.filter((p) => p.sharp == null && !p.failed).map(async (p) => {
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
  if (els.stages) els.stages.innerHTML = '';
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
  els.pin.title = t('bar.pinTitle');
  const list = currentList();
  els.deleteBtn.disabled = !list.length;
  const rej = poolAt(cull.round).filter((p) => cull.rejects.has(p.id)).length;
  if (els.rejectCount) els.rejectCount.textContent = `(${rej})`;
  if (els.rejectBatch) els.rejectBatch.disabled = rej === 0;
  if (els.vDelete) els.vDelete.disabled = !list.length;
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
    const rejected = cull.rejects.has(p.id);
    const pinIdx = cull.pin.indexOf(p.id);
    const sb = sharpBadge(p, list);
    const prevG = i > 0 ? list[i - 1].g : -1;
    const nextG = i < list.length - 1 ? list[i + 1].g : -1;
    const grouped = cull.sort === 'time' && (p.g === prevG || p.g === nextG);
    const lbl = cull.labels[p.id] || '';
    return `<article class="card ${checked ? 'pk' : ''} ${rejected ? 'rj' : ''} ${i === cull.cursor ? 'cur' : ''} ${pinIdx >= 0 ? 'pinned' : ''}"
      data-id="${p.id}" data-i="${i}" tabindex="0">
      <div class="shot">
        <img src="${p.thumb}" alt="${esc(p.title)}" loading="lazy" decoding="async">
        <span class="tag">${extOf(p)}</span>
        ${pinIdx >= 0 ? `<span class="pin-badge">${'ABCD'[pinIdx]}</span>` : ''}
        <span class="verdict" aria-hidden="true"><button class="vbtn pick ${checked ? 'on' : ''}" data-pick title="${t('viewer.pickBtn')} (P)">✓</button><button class="vbtn rej ${rejected ? 'on' : ''}" data-reject title="${t('viewer.rejectBtn')} (X)">✗</button></span>
        <button class="check-badge ${checked ? 'on' : ''}" data-check aria-pressed="${checked}"
          aria-label="${checked ? t('card.uncheck') : t('card.check')} ${esc(p.title)}">✓</button>
        <span class="lbl-row" data-lblrow>${LABEL_COLORS.map(([k, hex]) => `<button class="lbl-dot ${lbl === k ? 'on' : ''}" data-lbl="${k}" style="--c:${hex}" title="${esc(labelName(k))}"></button>`).join('')}</span>
        ${grouped ? `<span class="gb" style="background:${GROUP_COLORS[p.g % GROUP_COLORS.length]}"></span>` : ''}
        ${sb ? `<span class="shp ${sb}">${t(sb === 'best' ? 'sharp.best' : 'sharp.soft')}</span>` : ''}
      </div>
      <div class="card-info">
        <div class="card-name">${lbl ? `<span class="clr-dot" style="--c:${labelHex(lbl)}" title="${esc(labelName(lbl))}"></span>` : ''}<span>${esc(p.title)}</span><span class="idx">${i + 1}</span></div>
        <div class="card-meta">${cardMeta(p)}</div>
      </div>
    </article>`;
  }).join('') || `<div class="grid-empty">
    <p>${esc(emptyText())}</p>
    ${photos.length ? '' : `<div class="empty-actions">
      <button class="tbtn primary" data-empty-add="files">${esc(t('bar.addFiles'))}</button>
      <button class="tbtn" data-empty-add="folder">${esc(t('bar.addFolder'))}</button>
    </div>`}
  </div>`;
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
async function removeFromCull(id, opts = {}) {
  const p = photoById(id);
  if (!p) return;
  const name = p.title || p.file || '';
  // Imported browser copies move to Recently Deleted (recoverable). Folder
  // files are only unlinked from JOY; their disk file is never touched here.
  const recoverable = !!opts.recoverable && isTrashable(p);
  if (recoverable) {
    trash[id] = { at: Date.now() };
    saveTrash();
  }
  const ids = [id, ...photos.filter((x) => x.virtualOf === id).map((x) => x.id)];
  if (!recoverable) {
    cull.rejects.delete(id);
    delete cull.labels[id];
    for (const st of cull.stages) st.delete(id);
  }
  removePhotosFromMemory(ids);
  if (!recoverable) {
    for (const pid of ids) { delete edits[pid]; delete editHist[pid]; }
    saveStore();
    saveEditHist();
    removeLocal(id);
    if (p.virtualOf) deleteVirtualCopy(id);
  }
  if (state.selected === id) state.selected = null;
  persistCull();
  resort();
  renderStages();
  cull.cursor = Math.min(cull.cursor, Math.max(0, currentList().length - 1));
  if (cull.view === 'viewer') {
    if (!currentList().length) closeViewer();
    else renderViewer();
  } else {
    renderGrid();
  }
  updateToolbar();
  updateEditTab();
  if (!opts.quiet) toast(recoverable ? t('toast.movedTrash', { name }) : t('toast.cullRemoved', { name }));
}

function removeCurrentFromCull() {
  requestDeleteCurrent();
}

function focusedId() {
  const list = currentList();
  if (cull.view === 'viewer') {
    const idx = viewIdx();
    if (idx.length) return list[idx[0]]?.id || null;
  }
  return list[cull.cursor]?.id || null;
}

function requestDeleteCurrent() {
  const id = focusedId();
  if (!id) return;
  softDeletePhotos([`p:${id}`]);
}

function openCullDelete(ids, opts = {}) {
  const list = ids.map(photoById).filter(Boolean);
  if (!list.length) { toast(t('rejected.none')); return; }
  const size = list.reduce((n, p) => n + (+p.size || 0), 0);
  const dirNames = [...new Set(list.map((p) => p.srcName).filter(Boolean))];
  const dest = dirNames.length
    ? t('del.destJoyDir', { name: dirNames.join(', ') })
    : t('del.destJoy');
  openModal(`<h3>${list.length > 1 ? t('del.title') : t('del.reqTitle')}</h3>
    <div class="fin-stats">
      <div class="fin-stat"><b>${list.length}</b><span>${list.length === 1 ? t('del.countOne') : t('del.count', { n: list.length })}</span></div>
      ${size ? `<div class="fin-stat"><b>${fmtBytes(size)}</b><span>${t('del.sizeLabel')}</span></div>` : ''}
    </div>
    ${opts.rejected ? `<p class="mnote">${t('rejected.summary', { n: list.length, size: size ? fmtBytes(size) : '—' })}</p>` : ''}
    ${list.length > 1 ? `<p class="mnote">${t('rejected.names')} ${list.slice(0, 8).map((p) => esc(p.title)).join(', ')}${list.length > 8 ? '…' : ''}</p>` : ''}
    <p class="del-dest"><b>${t('del.dest')}</b> ${esc(dest)}</p>
    <p class="mnote">${t('del.note')}</p>
    <div class="del-actions">
      <button class="tbtn primary" id="cd-remove">${t('del.remove')}</button>
      <button class="tbtn" id="cd-cancel">${t('del.cancel')}</button>
    </div>
    <p class="mnote" id="cd-msg"></p>`);

  $('#cd-cancel').onclick = closeModal;
  $('#cd-remove').onclick = () => {
    closeModal();
    softDeletePhotos(list.map((p) => `p:${p.id}`));
  };
}

function openRejectedDialog() {
  const ids = poolAt(cull.round).filter((p) => cull.rejects.has(p.id)).map((p) => p.id);
  if (!ids.length) { toast(t('rejected.none')); return; }
  openCullDelete(ids, { rejected: true });
}

function openLabelsDialog() {
  const rows = LABEL_COLORS.map(([k, hex]) => `
    <div class="lbl-edit-row">
      <span class="clr-dot" style="--c:${hex}"></span>
      <label for="lm-${k}">${t(`labels.${k}`)}</label>
      <input id="lm-${k}" data-lm="${k}" value="${esc(labelMeans[k] ?? t(`labels.default.${k}`))}" spellcheck="false">
    </div>`).join('');
  openModal(`<h3>${t('labels.title')}</h3>
    <p class="mnote">${t('labels.note')}</p>
    <div class="lbl-form">${rows}</div>
    <div class="mrow right">
      <button class="tbtn" id="lm-clear">${t('labels.clear')}</button>
      <button class="tbtn" id="lm-cancel">${t('del.cancel')}</button>
      <button class="tbtn primary" id="lm-save">${t('labels.save')}</button>
    </div>`);
  $('#lm-cancel').onclick = closeModal;
  $('#lm-save').onclick = () => {
    for (const inp of document.querySelectorAll('[data-lm]')) {
      const v = inp.value.trim();
      if (v) labelMeans[inp.dataset.lm] = v;
      else delete labelMeans[inp.dataset.lm];
    }
    saveLabelMeans();
    closeModal();
    refreshCull();
    toast(t('labels.saved'), 2000);
  };
  $('#lm-clear').onclick = () => {
    cull.labels = {};
    persistCull();
    closeModal();
    refreshCull();
    toast(t('labels.cleared'), 2400);
  };
}

function toggle(id) {
  if (!id) return;
  pickAction(id, stageSet(cull.round).has(id) ? 'unmark' : 'pick');
}

function markState(id) {
  return { picked: cull.stages.map((s) => s.has(id)), rejected: cull.rejects.has(id), label: cull.labels[id] || '' };
}

function pushUndo(entry) {
  cull.undo.push(entry);
  if (cull.undo.length > 100) cull.undo.shift();
}

function refreshCull() {
  if (cull.view === 'viewer') {
    if (cull.show === 'all') markPanes();
    else renderViewer();
    buildViewerStrip();
  } else {
    const keep = cull.cursor;
    renderGrid();
    cull.cursor = Math.min(keep, Math.max(0, currentList().length - 1));
    paintCursor();
  }
  updateToolbar();
}

function pickAction(id, mode, opts = {}) {
  const p = photoById(id);
  if (!p) return;
  const before = markState(id);
  if (mode === 'pick') {
    stageSet(cull.round).add(id);
    cull.rejects.delete(id);
  } else {
    for (const st of cull.stages) st.delete(id);
    if (mode === 'reject') cull.rejects.add(id);
    else cull.rejects.delete(id);
  }
  if (opts.undo !== false) pushUndo({ type: 'mark', id, before });
  persistCull();
  renderStages();
  refreshCull();
  if (!opts.silent) {
    toast(mode === 'pick' ? t('toast.picked') : mode === 'reject' ? t('toast.rejected') : t('toast.unmarked'), 1300);
  }
}

function setLabel(id, key, opts = {}) {
  if (!photoById(id)) return;
  const before = cull.labels[id] || '';
  const next = before === key ? '' : key;
  if (next) cull.labels[id] = next;
  else delete cull.labels[id];
  if (opts.undo !== false) pushUndo({ type: 'label', id, before });
  persistCull();
  refreshCull();
  if (!opts.silent) toast(next ? t('toast.label', { name: labelName(next) }) : t('toast.labelOff'), 1300);
}

function undoLast() {
  const e = cull.undo.pop();
  if (!e) { toast(t('undo.none')); return; }
  if (!photoById(e.id)) { toast(t('undo.none')); return; }
  if (e.type === 'mark') {
    cull.stages.forEach((st, k) => {
      if (e.before.picked[k]) st.add(e.id);
      else st.delete(e.id);
    });
    if (e.before.rejected) cull.rejects.add(e.id);
    else cull.rejects.delete(e.id);
  } else if (e.type === 'label') {
    if (e.before) cull.labels[e.id] = e.before;
    else delete cull.labels[e.id];
  }
  persistCull();
  renderStages();
  refreshCull();
  toast(t('undo.done'), 1100);
}

function cycleShow() {
  const order = ['all', 'picked', 'rejected', 'unmarked'];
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
    return cull.pin.map((id) => list.findIndex((p) => p.id === id)).filter((i) => i >= 0).slice(0, 4);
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

function setCine(on) {
  cull.cine = !!on;
  document.body.classList.toggle('cine', cull.cine);
  els.viewer.classList.toggle('cine', cull.cine);
  if (cull.cine) {
    if (els.vFull) els.vFull.classList.add('on');
    els.viewer.requestFullscreen?.().catch(() => {});
  } else {
    if (els.vFull) els.vFull.classList.remove('on');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
}

function openCine() {
  openViewer(1);
  setCine(true);
}

function swapPinned() {
  if (cull.pin.length < 2) return;
  [cull.pin[0], cull.pin[1]] = [cull.pin[1], cull.pin[0]];
  renderViewer();
}

function closeViewer() {
  cull.view = 'grid';
  cull.zoom = false;
  cull.pinMode = false;
  cull.group = false;
  if (cull.cine) setCine(false);
  els.viewer.hidden = true;
  els.panes.innerHTML = '';
  if (els.vstrip) els.vstrip.hidden = true;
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
    ? `${t('viewer.selected')}: ${idx.map((i) => i + 1).join(', ')}`
    : `${first + 1}${cnt > 1 ? `~${last + 1}` : ''} / ${list.length}${cull.group ? ` · ${t('viewer.group')}` : ''}`;
  els.viewer.querySelectorAll('[data-n]').forEach((b) => {
    b.classList.toggle('on', !cull.group && !cull.pinMode && +b.dataset.n === cull.n);
  });
  els.vGroup.classList.toggle('on', cull.group);
  els.vZoom.classList.toggle('on', cull.zoom);
  if (els.vSwap) els.vSwap.hidden = !(cull.pinMode && cnt === 2);
  els.viewer.classList.toggle('cine', cull.cine);

  idx.forEach((i, k) => {
    const it = list[i];
    const sb = sharpBadge(it, list);
    const lbl = cull.labels[it.id] || '';
    const pane = document.createElement('div');
    pane.className = 'pane' + (cull.zoom ? ' zoom' : '');
    pane.dataset.id = it.id;
    pane.innerHTML = `
      <div class="sc"><img src="${it.large}" alt="${esc(it.title)}" draggable="false"></div>
      <div class="cap">
        <kbd>${k + 1}</kbd><span class="num">#${i + 1}</span>
        ${lbl ? `<span class="clr-dot" style="--c:${labelHex(lbl)}" title="${esc(labelName(lbl))}"></span>` : ''}
        <b>${esc(it.title)}</b><span class="tag-txt">${extOf(it)}</span><span class="time">${fmtTime(it)}</span>
        ${sb ? `<span class="shp ${sb}">${t(sb === 'best' ? 'sharp.best' : 'sharp.soft')}</span>` : ''}
        <span class="state"></span>
        <span class="pane-act">
          <button class="vbtn pick" data-pane-pick title="${t('viewer.pickBtn')} (P)">✓</button>
          <button class="vbtn rej" data-pane-reject title="${t('viewer.rejectBtn')} (X)">✗</button>
        </span>
      </div>`;
    els.panes.append(pane);
    const sc = pane.querySelector('.sc');
    sc.addEventListener('click', (e) => zoomAt(sc, e));
    sc.addEventListener('scroll', () => syncScroll(sc));
    sc.querySelector('img').addEventListener('load', () => {
      if (cull.zoom) centerZoom(sc);
    });
    pane.querySelector('.cap').addEventListener('click', (e) => {
      if (e.target.closest('[data-pane-pick], [data-pane-reject]')) return;
      toggle(it.id);
    });
    pane.querySelector('[data-pane-pick]').addEventListener('click', (e) => {
      e.stopPropagation();
      pickAction(it.id, stageSet(cull.round).has(it.id) ? 'unmark' : 'pick');
    });
    pane.querySelector('[data-pane-reject]').addEventListener('click', (e) => {
      e.stopPropagation();
      pickAction(it.id, cull.rejects.has(it.id) ? 'unmark' : 'reject');
    });
  });
  markPanes();
  buildViewerStrip();
}

function buildViewerStrip() {
  if (!els.vstrip) return;
  els.vstrip.hidden = !cull.strip || cull.view !== 'viewer';
  if (els.vstrip.hidden) return;
  const list = currentList();
  const idx = viewIdx();
  els.vstrip.innerHTML = list.map((p, i) => `
    <button class="vsc ${idx.includes(i) ? 'on' : ''} ${cull.rejects.has(p.id) ? 'rj' : ''} ${stageSet(cull.round).has(p.id) ? 'pk' : ''}"
      data-vsc="${i}" title="${esc(p.title)}">
      <img src="${p.thumb}" alt="" loading="lazy" decoding="async">
      ${cull.labels[p.id] ? `<i class="clr-dot" style="--c:${labelHex(cull.labels[p.id])}"></i>` : ''}
    </button>`).join('');
}

function toggleStrip() {
  cull.strip = !cull.strip;
  buildViewerStrip();
  toast(cull.strip ? t('viewer.strip') : '—', 1000);
}

function markPanes() {
  const st = stageSet(cull.round);
  els.panes.querySelectorAll('.pane').forEach((pane) => {
    const id = pane.dataset.id;
    const on = st.has(id);
    const rej = cull.rejects.has(id);
    pane.classList.toggle('pk', on);
    pane.classList.toggle('rj', rej);
    const stateEl = pane.querySelector('.state');
    if (stateEl) {
      stateEl.textContent = on ? `✓ ${t('viewer.pickedState')}` : rej ? `✗ ${t('viewer.rejectedState')}` : t('viewer.unmarkedState');
    }
    const pkBtn = pane.querySelector('[data-pane-pick]');
    const rjBtn = pane.querySelector('[data-pane-reject]');
    if (pkBtn) pkBtn.classList.toggle('on', on);
    if (rjBtn) rjBtn.classList.toggle('on', rej);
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
  if (finalize.busy) return;
  els.modal.hidden = true;
  els.modalBox.innerHTML = '';
}

function openHelp() {
  openModal(`<h3>${t('help.title')}</h3>
    <table class="keys">${SHORTCUTS.map(([k, key]) =>
      `<tr><td>${k.split(' ').map((x) => (x === '+' ? '+' : `<kbd>${x}</kbd>`)).join(' ')}</td><td>${t(key)}</td></tr>`).join('')}</table>
    <p class="mnote">${t('help.note')}</p>
    <div class="mrow right"><button class="tbtn" id="m-close">${t('help.close')}</button></div>`);
  $('#m-close').onclick = closeModal;
}

function picksFor() {
  return sorted.filter((p) => cull.stages.some((s) => s?.has(p.id)));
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
  const edit = ensureEdit(p.id);
  const base = cropSource(orientedSource(img, orientationOf(edit)), normCrop(edit.crop));
  let w = base.width;
  let h = base.height;
  const maxDim = Math.max(w, h);
  if (maxDim > 12000) {
    const s = 12000 / maxDim;
    w = Math.max(1, Math.round(w * s));
    h = Math.max(1, Math.round(h * s));
  }
  const canvas = renderToCompat(base, toGL(edit, p), w, h);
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
  const canFs = typeof window.showDirectoryPicker === 'function';
  openModal(`<h3>${t('save.title')}</h3>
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
  const fmtSel = $('#s-format');
  const pickList = () => picksFor();

  $('#s-close').onclick = closeModal;
  fmtSel.addEventListener('change', () => {
    $('#s-fmt-note').hidden = fmtSel.value === 'jpeg';
  });

  $('#s-list').onclick = () => {
    const list = pickList();
    if (!list.length) { msg.textContent = t('save.none'); return; }
    const names = pickNames(list);
    downloadBlob(new Blob([`${names.join('\r\n')}\r\n`], { type: 'text/plain' }), 'joy_picks.txt');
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
        if (p.raw && (p.rawBlob || p.handle)) {
          jobs.push({
            name: uniqueJobName(p.originalName || baseName(p), used),
            make: async () => p.rawBlob || (await p.handle.getFile()),
          });
        } else skipped += 1;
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

/* ---------------------------------------------------------------- library */
const FOLDER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${i === 0 || v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function saveLibmap() {
  try { localStorage.setItem(LIBMAP_KEY, JSON.stringify(libmap)); } catch { /* ignore */ }
}

function splitName(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' };
}

async function loadFoldersIntoLib() {
  try {
    lib.folders = await listFolders();
  } catch {
    lib.folders = [];
  }
  lib.loaded = true;
  lib.folders.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
}

function clearLibUrls() {
  for (const url of lib.urls) URL.revokeObjectURL(url);
  lib.urls = [];
}

async function showLibrary() {
  state.preview = null;
  state.view = 'library';
  if (isSmartOpen()) closeSmart();
  if (cull.cine) setCine(false);
  if (libCollection === 'folders' && lib.stack.length) {
    libCollection = 'all';
    lib.stack = [];
    lib.files = [];
    lib.subs = [];
    lib.sel.clear();
  }
  els.viewCull.hidden = true;
  els.viewEdit.hidden = true;
  els.viewer.hidden = true;
  els.viewHome.hidden = true;
  els.viewPresets.hidden = true;
  els.viewSettings.hidden = true;
  els.viewLibrary.hidden = false;
  setTabs('library');
  document.title = t('title.library');
  lib.sel.clear();
  if (!lib.loaded) loadFoldersIntoLib().then(() => { if (state.view === 'library') renderLibrary(); });
  renderLibrary();
}

function applyGridPrefs() {
  const g = els.libGrid;
  if (!g) return;
  g.classList.toggle('dens-compact', libDensity === 'compact');
  g.classList.toggle('dens-large', libDensity === 'large');
  if (els.libDates) els.libDates.checked = libShowDates;
  for (const b of els.libDensity || []) b.classList.toggle('on', b.dataset.density === libDensity);
}

/* Chunked paint keeps a 10 000-photo collection responsive: the first screenful
   is synchronous, the rest streams in during idle frames. Offscreen cards also
   skip layout/paint via content-visibility (see .lib-grid > .card). */
const GRID_CHUNK = 80;
let gridPaintToken = 0;
function paintGrid(parts, after) {
  const token = ++gridPaintToken;
  const g = els.libGrid;
  g.innerHTML = parts.slice(0, GRID_CHUNK).join('');
  after?.();
  if (parts.length <= GRID_CHUNK) return;
  let i = GRID_CHUNK;
  const step = () => {
    if (token !== gridPaintToken || state.view !== 'library') return;
    const end = Math.min(parts.length, i + GRID_CHUNK);
    g.insertAdjacentHTML('beforeend', parts.slice(i, end).join(''));
    i = end;
    after?.();
    if (i < parts.length) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderLibrary() {
  if (state.view !== 'library') return;
  cancelFolderHover();
  applyGridPrefs();
  lib.search = (els.libSearch.value || '').trim().toLowerCase();
  els.libSort.value = lib.sort;
  const browsing = libCollection === 'folders' && lib.stack.length > 0;
  els.libCrumbs.hidden = !browsing;
  for (const b of els.libNav.querySelectorAll('[data-libview]')) {
    const active = libCollection === 'folders' ? 'all' : libCollection;
    b.classList.toggle('active', b.dataset.libview === active);
  }
  if (libCollection !== 'trash') clearTrashPhotos();
  if (browsing) renderFolder();
  else if (libCollection === 'all' || libCollection === 'folders') renderRoot();
  else renderCollection();
  renderSelBar();
  updateCacheLabel();
}

function setLibCollection(view) {
  if (!NAV_VIEWS.includes(view)) return;
  libCollection = view;
  saveLibCollection();
  lib.stack = [];
  lib.sel.clear();
  if (view !== 'trash') clearTrashPhotos();
  showLibrary();
}

const addedOf = (p) => +p.added || +p.importedAt || +p.time || 0;
const developSignature = (e) => JSON.stringify({ ...normalizeEdit(e), profile: PROFILE_LEGACY });
const hasEdits = (p) => !!p && developSignature(ensureEdit(p.id)) !== developSignature(DEFAULTS);
const pad2 = (n) => String(n).padStart(2, '0');
function shotDate(p) {
  const t = +p?.time || Date.parse(p?.taken || '') || 0;
  if (!t) return '';
  const d = new Date(t);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function dateOf(ms) {
  const t = +ms || 0;
  if (!t) return '';
  const d = new Date(t);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function collectionList() {
  const q = lib.search;
  let list = loosePhotos().filter((p) =>
    !q || String(p.title || p.file || '').toLowerCase().includes(q) || String(p.originalName || '').toLowerCase().includes(q));
  if (libCollection === 'recent') list = list.sort((a, b) => addedOf(b) - addedOf(a));
  else if (libCollection === 'edited') list = list.filter(hasEdits).sort((a, b) => addedOf(b) - addedOf(a));
  else if (lib.sort === 'date') list = list.sort((a, b) => addedOf(b) - addedOf(a));
  else list = list.sort((a, b) => String(a.title || a.file).localeCompare(String(b.title || b.file), undefined, { numeric: true }));
  return list;
}

function renderPhotoGrid(list) {
  const groups = groupPairs(list);
  paintGrid(groups.map((g) => g.members.length > 1 ? pairCard(g) : loosePhotoCard(g.lead)), observeThumbs);
}

function emptyCollection(q, title, hint, action = '') {
  els.libGrid.innerHTML = `<div class="lib-empty"><b>${esc(q ? t('lib.noMatch') : title)}</b><br>${esc(hint)}${action ? `<div class="empty-actions">${action}</div>` : ''}</div>`;
}

function renderCollection() {
  if (libCollection === 'trash') { renderTrashView(); return; }
  const list = collectionList();
  const titles = { all: 'nav.all', recent: 'nav.recent', edited: 'nav.edited' };
  els.libIntro.innerHTML = `<h2>${esc(t(titles[libCollection] || 'nav.all'))}</h2>`;
  if (!list.length) {
    if (lib.search) emptyCollection(true, '', t('lib.noMatch'));
    else if (libCollection === 'edited') emptyCollection(false, t('nav.editedEmpty'), t('nav.editedEmptyHint'));
    else emptyCollection(false, t('nav.allEmpty'), t('nav.allEmptyHint'),
      `<button class="tbtn primary" data-empty-add="files">${esc(t('bar.addFiles'))}</button>
       <button class="tbtn" data-empty-add="folder">${esc(t('bar.addFolder'))}</button>`);
    return;
  }
  renderPhotoGrid(list);
}

/* Recently Deleted: imported copies stay in IndexedDB until an explicit
   permanent delete, so restore is real (folder files are never claimed). */
let trashPhotos = [];
let trashToken = 0;
let trashLoadKey = '';
function clearTrashPhotos() {
  if (!trashPhotos.length) return;
  for (const p of trashPhotos) {
    for (const u of photoUrls(p)) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
  }
  trashPhotos = [];
}
async function loadTrashPhotos() {
  const token = ++trashToken;
  clearTrashPhotos();
  const ids = Object.keys(trash).filter((id) => !photoById(id));
  for (const id of ids) {
    try {
      const rec = await getLocal(id);
      if (rec && token === trashToken) trashPhotos.push(hydrateLocal(rec));
    } catch { /* missing record */ }
  }
}
function trashCard(p) {
  const at = +trash[p.id]?.at || 0;
  const d = at ? new Date(at) : null;
  const pad = (n) => String(n).padStart(2, '0');
  const when = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  return `<article class="card lib-loose trash-card" data-trash-id="${esc(p.id)}" title="${esc(p.title || p.file)}">
    <div class="shot">
      ${p.thumb ? `<img src="${p.thumb}" alt="${esc(p.title)}" decoding="async">` : ''}
      <span class="trash-when">${esc(when)}</span>
    </div>
    <div class="card-info">
      <div class="card-name"><span>${esc(p.title || p.file)}</span></div>
      <div class="card-meta">${esc(t('trash.kept'))}</div>
    </div>
    <div class="trash-actions">
      <button class="tbtn" data-trash-restore="${esc(p.id)}">${esc(t('trash.restore'))}</button>
      <button class="tbtn danger" data-trash-purge="${esc(p.id)}">${esc(t('trash.purge'))}</button>
    </div>
  </article>`;
}
function renderTrashView() {
  const q = lib.search;
  const ids = Object.keys(trash).filter((id) => !photoById(id));
  const sig = ids.slice().sort().join('|');
  if (sig !== trashLoadKey) {
    trashLoadKey = sig;
    loadTrashPhotos().then(() => {
      if (state.view === 'library' && libCollection === 'trash') renderTrashView();
    });
  }
  const list = trashPhotos
    .filter((p) => !q || String(p.title || p.file || '').toLowerCase().includes(q))
    .sort((a, b) => (+trash[b.id]?.at || 0) - (+trash[a.id]?.at || 0));
  els.libIntro.innerHTML = `<h2>${esc(t('nav.trash'))}</h2>
    ${list.length ? `<button class="tbtn danger" id="lib-trash-empty">${esc(t('trash.empty'))}</button>` : ''}`;
  if (!list.length) {
    emptyCollection(false, t('trash.emptyTitle'), t('trash.emptyHint'));
    return;
  }
  els.libGrid.innerHTML = list.map(trashCard).join('');
}

async function restorePhoto(id, { quiet = false } = {}) {
  let rec = null;
  try { rec = await getLocal(id); } catch { /* ignore */ }
  delete trash[id];
  saveTrash();
  if (!rec) {
    if (quiet) return false;
    toast(t('trash.missing'), 3600);
    showLibrary();
    return false;
  }
  try {
    const p = hydrateLocal(rec);
    if (!photoById(id)) photos.push(p);
    for (const vc of vcopies[id] || []) {
      const clone = materializeVC(p, vc);
      if (!photoById(clone.id)) photos.push(clone);
    }
    resort();
    buildFilmstrip();
    updateStatus();
    if (!quiet) {
      showLibrary();
      toast(t('trash.restored'), 2200);
    }
    return true;
  } catch (err) {
    console.warn('Restore failed', err);
    if (quiet) return false;
    toast(t('trash.missing'), 3600);
    showLibrary();
    return false;
  }
}

function purgePhotoData(id) {
  delete trash[id];
  saveTrash();
  delete edits[id];
  delete editHist[id];
  delete cull.labels[id];
  cull.rejects.delete(id);
  for (const st of cull.stages) st.delete(id);
  const vcs = vcopies[id] || [];
  for (const vc of vcs) {
    const cloneId = `${id}_vc_${vc.id}`;
    delete edits[cloneId];
    delete editHist[cloneId];
  }
  delete vcopies[id];
  saveVcopies();
  saveStore();
  saveEditHist();
  persistCull();
  removePhotosFromMemory([id, ...vcs.map((vc) => `${id}_vc_${vc.id}`)]);
}

async function purgePhoto(id) {
  try { await removeLocal(id); } catch (err) { console.warn('Permanent delete failed', err); }
  purgePhotoData(id);
  lib.sel.delete(`p:${id}`);
  buildFilmstrip();
  updateStatus();
  renderLibSafe();
}

function renderLibSafe() {
  if (state.view === 'library') showLibrary();
}

function openPurgeDialog(ids) {
  const list = ids.filter((id) => trash[id]);
  if (!list.length) return;
  const titles = list.slice(0, 6).map((id) => photoById(id)?.title || photoById(id)?.file || id);
  openModal(`<h3>${esc(t('trash.purgeTitle'))}</h3>
    <p class="mnote">${esc(tN('trash.purgeNote', list.length))}</p>
    <p class="mnote pfail-detail">${esc(titles.join(', '))}${list.length > 6 ? '…' : ''}</p>
    <div class="fin-row"><input id="tp-confirm" class="fin-name" placeholder="${esc(t('trash.confirmPh'))}" autocomplete="off" spellcheck="false" aria-label="DELETE"></div>
    <div class="fin-actions">
      <button class="tbtn" id="tp-cancel">${esc(t('fin.cancel'))}</button>
      <button class="tbtn danger" id="tp-go" disabled>${esc(t('trash.purgeGo'))}</button>
    </div>`);
  const input = $('#tp-confirm');
  const go = $('#tp-go');
  input.addEventListener('input', () => { go.disabled = input.value.trim().toUpperCase() !== 'DELETE'; });
  input.focus();
  $('#tp-cancel').onclick = closeModal;
  go.onclick = async () => {
    go.disabled = true;
    for (const id of list) await purgePhoto(id);
    closeModal();
    toast(tN('trash.purged', list.length), 3200);
  };
}

function openPairModal(key) {
  const ids = pairIndex.get(key) || [];
  const members = ids.map(photoById).filter(Boolean);
  if (members.length < 2) return;
  const pref = pairPref[key];
  const defRaw = pref ? pref === 'raw' : true;
  const rows = members.map((p) => {
    const ext = splitName(insideName(p)).ext.replace('.', '').toUpperCase() || 'IMG';
    const isDefault = (defRaw === isRawPhoto(p)) && !p.failed;
    return `<div class="vrow${isDefault ? ' cur' : ''}">
      ${p.thumb ? `<img src="${p.thumb}" alt="">` : '<span class="vph"></span>'}
      <div class="vmeta"><div class="vname">${esc(ext)}${isDefault ? ` <span class="pair-def">${esc(t('pair.default'))}</span>` : ''}</div>
        <div class="vsub">${esc(insideName(p))} · ${p.width}×${p.height}${p.failed ? ` · ${esc(t('pfail.cardHint'))}` : ''}</div></div>
      <div class="vacts">
        <button class="tbtn" data-pair-open="${esc(p.id)}">${esc(p.failed ? t('pfail.retry') : t('vc.open'))}</button>
        ${p.failed ? '' : `<button class="tbtn" data-pair-default="${esc(p.id)}"${isDefault ? ' disabled' : ''}>${esc(t('pair.makeDefault'))}</button>`}
      </div>
    </div>`;
  }).join('');
  openModal(`<h3>${esc(t('pair.title'))}</h3>
    <p class="mnote">${esc(t('pair.note'))}</p>
    <div class="vlist">${rows}</div>
    <p class="mnote">${esc(t('pair.sepNote'))}</p>
    <div class="fin-actions">
      <button class="tbtn danger" id="pair-sep">${esc(t('pair.separate'))}</button>
      <button class="tbtn" id="pair-close">${esc(t('fin.close'))}</button>
    </div>`);
  $('#pair-close').onclick = closeModal;
  $('#pair-sep').onclick = () => {
    unpaired.add(key);
    saveUnpaired();
    closeModal();
    renderLibrary();
    toast(t('pair.separated'), 3000);
  };
  for (const b of els.modalBox.querySelectorAll('[data-pair-open]')) {
    b.addEventListener('click', () => {
      const id = b.dataset.pairOpen;
      closeModal();
      const p = photoById(id);
      if (p?.failed) retryPreview(id);
      else openPhoto(id);
    });
  }
  for (const b of els.modalBox.querySelectorAll('[data-pair-default]')) {
    b.addEventListener('click', () => {
      const p = photoById(b.dataset.pairDefault);
      if (!p) return;
      pairPref[key] = isRawPhoto(p) ? 'raw' : 'jpg';
      savePairPref();
      closeModal();
      renderLibrary();
      toast(t('pair.defaultSet', { name: insideName(p) }), 2800);
    });
  }
}

/* Settings copy / paste */
function openCopyDialog() {
  if (!state.current) return;
  const p = photoById(state.current);
  const groups = COPY_GROUPS.map((g) => `<label><input type="checkbox" value="${g.key}" checked><span>${esc(t(g.label))}</span></label>`).join('');
  openModal(`<h3>${esc(t('cp.copyTitle'))}</h3>
    <p class="mnote">${esc(t('cp.copyNote', { name: p.title }))}</p>
    <div class="cp-groups" id="cp-groups">${groups}</div>
    <p class="mnote">${esc(t('cp.unsupported'))}</p>
    <div class="fin-actions">
      <button class="tbtn" id="cp-cancel">${esc(t('fin.cancel'))}</button>
      <button class="tbtn" id="cp-all">${esc(t('cp.copyAll'))}</button>
      <button class="tbtn primary" id="cp-sel">${esc(t('cp.copySelected'))}</button>
    </div>`);
  const checkedGroups = () => [...els.modalBox.querySelectorAll('#cp-groups input:checked')].map((i) => i.value);
  const doCopy = (list) => {
    if (!list.length) { toast(t('cp.none')); return; }
    settingsClip = { from: p.id, fromName: p.title, edit: cloneEdit(ensureEdit(p.id)), groups: list, at: Date.now() };
    closeModal();
    toast(t('cp.copied', { n: list.length }), 2400);
  };
  $('#cp-cancel').onclick = closeModal;
  $('#cp-all').onclick = () => doCopy(COPY_GROUPS.map((g) => g.key));
  $('#cp-sel').onclick = () => doCopy(checkedGroups());
}

function pasteTargets() {
  const ids = [state.current, ...state.devSel].filter((id, i, arr) => id && arr.indexOf(id) === i && photoById(id));
  return ids;
}

function openPasteDialog() {
  if (!settingsClip) { toast(t('cp.empty')); return; }
  const targets = pasteTargets();
  if (!targets.length) return;
  const groups = COPY_GROUPS.filter((g) => settingsClip.groups.includes(g.key))
    .map((g) => `<label><input type="checkbox" value="${g.key}" checked><span>${esc(t(g.label))}</span></label>`).join('');
  const rows = targets.map((id) => {
    const p = photoById(id);
    return `<label class="vrow" style="cursor:pointer">
      <img src="${p.thumb}" alt="">
      <div class="vmeta"><div class="vname">${esc(p.title)}</div><div class="vsub">${esc(id === state.current ? t('cp.currentPhoto') : t('cp.selectedPhoto'))}</div></div>
      <input type="checkbox" checked value="${esc(id)}" data-paste-target>
    </label>`;
  }).join('');
  openModal(`<h3>${esc(t('cp.pasteTitle'))}</h3>
    <p class="mnote">${esc(t('cp.pasteFrom', { name: settingsClip.fromName }))}</p>
    <div class="cp-groups" id="cp-paste-groups">${groups}</div>
    <div class="vlist" id="cp-targets">${rows}</div>
    <div class="fin-actions">
      <button class="tbtn" id="cp-p-cancel">${esc(t('fin.cancel'))}</button>
      <button class="tbtn primary" id="cp-p-go">${esc(t('cp.pasteGo'))}</button>
    </div>`);
  const refreshCount = () => {
    const n = els.modalBox.querySelectorAll('[data-paste-target]:checked').length;
    $('#cp-p-go').textContent = t('cp.pasteN', { n });
    $('#cp-p-go').disabled = n === 0;
  };
  for (const box of els.modalBox.querySelectorAll('[data-paste-target]')) box.addEventListener('change', refreshCount);
  refreshCount();
  $('#cp-p-cancel').onclick = closeModal;
  $('#cp-p-go').onclick = () => {
    const groupsSel = [...els.modalBox.querySelectorAll('#cp-paste-groups input:checked')].map((i) => i.value);
    if (!groupsSel.length) { toast(t('cp.none')); return; }
    const ids = [...els.modalBox.querySelectorAll('[data-paste-target]:checked')].map((i) => i.value);
    const adj = copyAdj(settingsClip.edit, groupsSel);
    let n = 0;
    for (const id of ids) {
      const before = cloneEdit(ensureEdit(id));
      applyPresetValues(ensureEdit(id), adj, 100);
      commitHistory(id, 'cp.pasted', before);
      n += 1;
    }
    saveStore();
    closeModal();
    if (state.current) { syncPanel(); scheduleRender(); updateMeta(photoById(state.current)); }
    toast(tN('cp.pastedN', n), 2600);
  };
}

/* Versions: original + virtual copies rendered through the same engine */
let altRenderer = null;
let altCanvas = null;
function getAltRenderer() {
  if (!altRenderer) {
    altCanvas = document.createElement('canvas');
    try {
      altRenderer = new Renderer(altCanvas);
    } catch (err) {
      console.error('Version preview renderer failed, using CPU pipeline', err);
      altCanvas = document.createElement('canvas');
      altRenderer = new Renderer2D(altCanvas);
    }
  }
  return altRenderer;
}
async function versionThumb(baseId, editId) {
  const base = photoById(baseId);
  if (!base?.preview) return '';
  const img = await loadImage(base.preview);
  const edit = ensureEdit(editId);
  const cr = normCrop(edit.crop);
  const oriented = orientedSource(img, orientationOf(edit));
  const src = isFullCrop(cr) ? oriented : cropSource(oriented, cr);
  const scale = Math.min(1, 420 / Math.max(1, src.width));
  const w = Math.max(40, Math.round(src.width * scale));
  const h = Math.max(40, Math.round(src.height * scale));
  const r = getAltRenderer();
  r.resize(w, h);
  r.setImage(src);
  r.setParams(toGL(edit, base));
  r.setBypass(false);
  r.render();
  return altCanvas.toDataURL('image/jpeg', 0.82);
}
function openVersions() {
  const cur = photoById(state.current);
  if (!cur) return;
  const baseId = cur.virtualOf || cur.id;
  const base = photoById(baseId);
  if (!base) return;
  const list = vcopies[baseId] || [];
  const rows = [{ id: baseId, name: t('vc.original'), at: 0, isBase: true }, ...list]
    .map((v) => {
      const p = photoById(v.isBase ? baseId : `${baseId}_vc_${v.id}`);
      if (!p) return '';
      const when = v.at ? new Date(v.at).toLocaleDateString() : '';
      return `<div class="vrow${p.id === state.current ? ' cur' : ''}" data-vid="${esc(p.id)}">
        <img data-vthumb="${esc(p.id)}" src="${esc(p.thumb)}" alt="">
        <div class="vmeta"><div class="vname">${esc(v.name)}</div>
          <div class="vsub">${esc(v.isBase ? t('vc.originalSub') : t('vc.meta', { date: when }))}</div></div>
        <div class="vacts">
          <button class="tbtn" data-vopen="${esc(p.id)}">${esc(t('vc.open'))}</button>
          ${v.isBase ? '' : `<button class="tbtn" data-vren="${esc(p.id)}">${esc(t('vc.rename'))}</button>
            <button class="tbtn danger" data-vdel="${esc(p.id)}">${esc(t('vc.delete'))}</button>`}
        </div>
      </div>`;
    }).join('');
  openModal(`<h3>${esc(t('vc.title'))}</h3>
    <p class="mnote">${esc(t('vc.note'))}</p>
    <div class="vcmp" id="vcmp"><span class="mnote">${esc(t('vc.rendering'))}</span></div>
    <div class="vlist">${rows}</div>
    <div class="fin-actions">
      <button class="tbtn" id="vc-close">${esc(t('fin.close'))}</button>
      <button class="tbtn primary" id="vc-new">${esc(t('vc.create'))}</button>
    </div>`);
  $('#vc-close').onclick = closeModal;
  $('#vc-new').onclick = () => {
    closeModal();
    makeVirtualCopy(state.current);
  };
  for (const b of els.modalBox.querySelectorAll('[data-vopen]')) {
    b.addEventListener('click', () => { closeModal(); openPhoto(b.dataset.vopen); });
  }
  for (const b of els.modalBox.querySelectorAll('[data-vren]')) {
    b.addEventListener('click', () => openRenameVC(b.dataset.vren));
  }
  for (const b of els.modalBox.querySelectorAll('[data-vdel]')) {
    b.addEventListener('click', () => {
      openModal(`<h3>${esc(t('vc.deleteTitle'))}</h3>
        <p class="mnote">${esc(t('vc.deleteNote'))}</p>
        <div class="fin-actions">
          <button class="tbtn" id="vd-no">${esc(t('fin.cancel'))}</button>
          <button class="tbtn danger" id="vd-yes">${esc(t('vc.delete'))}</button>
        </div>`);
      $('#vd-no').onclick = openVersions;
      $('#vd-yes').onclick = () => { closeModal(); deleteVirtualCopy(b.dataset.vdel); };
    });
  }
  // Real renders of every version, through the existing Develop engine.
  (async () => {
    for (const v of [{ id: baseId }, ...list.map((x) => ({ id: `${baseId}_vc_${x.id}` })), null]) {
      if (!v) return;
      if (!document.getElementById('vcmp')) return;
      try {
        const url = await versionThumb(baseId, v.id);
        const holder = document.getElementById('vcmp');
        if (!holder || !url) continue;
        holder.querySelector('.mnote')?.remove();
        const fig = document.createElement('figure');
        fig.className = 'vfig';
        fig.innerHTML = `<img src="${url}" alt=""><figcaption>${esc(v.id === baseId ? t('vc.original') : (versionsOf(baseId).find((x) => `${baseId}_vc_${x.id}` === v.id)?.name || ''))}</figcaption>`;
        holder.append(fig);
        const rowThumb = els.modalBox.querySelector(`[data-vthumb="${v.id}"]`);
        if (rowThumb) rowThumb.src = url;
      } catch { /* render fallback: stored thumbnail stays */ }
    }
  })();
}
function openRenameVC(id) {
  const p = photoById(id);
  if (!p) return;
  openModal(`<h3>${esc(t('vc.renameTitle'))}</h3>
    <div class="fin-row"><input id="vrn-name" class="fin-name" value="${esc(p.vcName || '')}" spellcheck="false"></div>
    <div class="fin-actions">
      <button class="tbtn" id="vrn-cancel">${esc(t('fin.cancel'))}</button>
      <button class="tbtn primary" id="vrn-save">${esc(t('vc.save'))}</button>
    </div>`);
  const input = $('#vrn-name');
  input.focus();
  input.select();
  $('#vrn-cancel').onclick = openVersions;
  $('#vrn-save').onclick = () => {
    const name = input.value.trim();
    if (!name) return;
    renameVirtualCopy(id, name);
    openVersions();
  };
}


function renderCrumbs() {
  const parts = [];
  if (lib.stack.length) {
    parts.push(`<button class="crumb-back" data-crumb="back" aria-label="${esc(t('lib.back'))}" title="${esc(t('lib.back'))}">←</button>`);
  }
  parts.push(`<button data-crumb="-1">${esc(t('tab.library'))}</button>`);
  lib.stack.forEach((entry, i) => {
    parts.push('<span class="sep">›</span>');
    parts.push(i === lib.stack.length - 1
      ? `<span class="here">${esc(entry.name)}</span>`
      : `<button data-crumb="${i}">${esc(entry.name)}</button>`);
  });
  els.libCrumbs.innerHTML = parts.join('');
}

function loosePhotos() {
  return photos.filter((p) => p.local && !libmap[p.id] && !p.handle && !p.project);
}

function currentRel(name) {
  const root = lib.stack[0];
  if (!root) return name;
  return `${lib.stack.slice(1).map((s) => s.name).join('/')}${lib.stack.length > 1 ? '/' : ''}${name}`;
}

function hiddenKey(name) {
  const root = lib.stack[0];
  return root ? `${root.id}:${currentRel(name)}` : '';
}

function isHidden(name) {
  return !!libHidden[hiddenKey(name)];
}

function saveLibHidden() {
  try { localStorage.setItem(LIBHIDDEN_KEY, JSON.stringify(libHidden)); } catch { /* ignore */ }
}

function saveLibNames() {
  try { localStorage.setItem(LIBNames_KEY, JSON.stringify(libNames)); } catch { /* ignore */ }
}

function libSelKeys() {
  const keys = [];
  for (const f of lib.files) if (!isHidden(f.name)) keys.push(`f:${f.name}`);
  return keys;
}

function visibleSelKeys() {
  if (lib.stack.length) return libSelKeys();
  return loosePhotos().filter((p) => !lib.search || String(p.title || p.file).toLowerCase().includes(lib.search)).map((p) => `p:${p.id}`);
}

function toggleLibSel(key) {
  if (!String(key).startsWith('g:')) { selToggle(key); return; }
  const ids = pairIndex.get(key.slice(2)) || [];
  if (!ids.length) return;
  const on = !ids.every((id) => lib.sel.has(`p:${id}`));
  for (const id of ids) {
    if (on) lib.sel.add(`p:${id}`);
    else lib.sel.delete(`p:${id}`);
  }
  renderLibrary();
}

function selToggle(key) {
  const on = !lib.sel.has(key);
  if (on) lib.sel.add(key);
  else lib.sel.delete(key);
  for (const btn of document.querySelectorAll('.selbox')) {
    if (btn.dataset.sel !== key) continue;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.closest('.card')?.classList.toggle('sel', on);
  }
  renderSelBar();
}

function setSelection(mode) {
  const keys = visibleSelKeys();
  if (mode === 'all') lib.sel = new Set(keys);
  else if (mode === 'none') lib.sel.clear();
  else {
    const next = new Set();
    for (const k of keys) if (!lib.sel.has(k)) next.add(k);
    lib.sel = next;
  }
  renderLibrary();
}

function renderSelBar() {
  const bar = els.libSelBar;
  if (!bar) return;
  const n = lib.sel.size;
  bar.hidden = !n;
  if (!n) return;
  els.libSelCount.textContent = tN('lib.selN', n);
  const inFolder = lib.stack.length > 0;
  els.libSelRemove.textContent = inFolder ? t('lib.removeLib') : t('lib.removeBrowser');
  els.libSelDel.textContent = t('lib.deleteBrowser');
  els.libSelMove.hidden = !lib.folders.length;
  const csBtn = $('#lib-sel-consistency');
  if (csBtn) csBtn.disabled = libConsistencyIds().length < 2;
}

function folderMeta(f) {
  const date = dateOf(f.addedAt);
  return date ? `<span>${esc(date)}</span>` : '';
}

function folderCard(f) {
  const cover = lib.covers.get(f.id);
  return `<article class="fcard" data-fid="${f.id}">
    <button class="fopen" data-open="${f.id}" aria-label="${esc(t('lib.open'))} ${esc(f.name)}">
      <span class="fcover">${cover ? `<img src="${cover}" alt="" class="ready">` : FOLDER_SVG}</span>
    </button>
    <div class="frow">
      <button class="fname" data-open="${f.id}" title="${esc(f.name)}">${esc(f.name)}</button>
      <button class="fmenu" data-menu="${f.id}" aria-label="${esc(t('lib.more'))}">⋯</button>
    </div>
    <div class="fmeta">${folderMeta(f)}</div>
  </article>`;
}

function renderRoot() {
  const q = lib.search;
  const lps = loosePhotos()
    .filter((p) => !q || String(p.title || p.file || '').toLowerCase().includes(q) || String(p.originalName || '').toLowerCase().includes(q))
    .sort(lib.sort === 'date'
      ? (a, b) => (b.time || 0) - (a.time || 0)
      : (a, b) => String(a.title || a.file).localeCompare(String(b.title || b.file), undefined, { numeric: true }));
  const list = lib.folders
    .filter((f) => !q || String(f.name).toLowerCase().includes(q))
    .sort(lib.sort === 'date'
      ? (a, b) => (b.addedAt || 0) - (a.addedAt || 0)
      : (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  els.libIntro.innerHTML = `<h2>${esc(t('nav.all'))}</h2>`;
  const parts = [];
  if (lps.length) {
    const groups = groupPairs(lps);
    parts.push(`<div class="lib-sec"><h3>${esc(t('lib.individualSection'))}</h3><span class="lib-sec-hint">${esc(t('lib.individualHint'))}</span></div>`);
    for (const g of groups) parts.push(g.members.length > 1 ? pairCard(g) : loosePhotoCard(g.lead));
  }
  if (list.length) {
    parts.push(`<div class="lib-sec"><h3>${esc(t('lib.foldersSection'))}</h3></div>`);
    for (const f of list) parts.push(folderCard(f));
  }
  if (!parts.length) {
    els.libGrid.innerHTML = `<div class="lib-empty"><b>${q ? esc(t('lib.noMatch')) : esc(t('lib.empty'))}</b><br>${esc(t('lib.emptyHint'))}${q ? '' : `<div class="empty-actions">
      <button class="tbtn primary" data-empty-add="files">${esc(t('bar.addFiles'))}</button>
      <button class="tbtn" data-empty-add="folder">${esc(t('bar.addFolder'))}</button></div>`}</div>`;
    return;
  }
  paintGrid(parts, () => { for (const f of list) primeFolder(f); });
}

async function primeFolder(f) {
  if (!f.handle) return;
  const state = await permissionState(f.handle, 'read');
  if (state !== 'granted') {
    const meta = els.libGrid.querySelector(`.fcard[data-fid="${f.id}"] .fmeta`);
    if (meta) meta.innerHTML = `<span class="fperm">${esc(t('lib.reconnect'))}</span>`;
    return;
  }
  let files = [];
  try {
    files = (await listDirectory(f.handle)).files;
  } catch {
    return;
  }
  lib.counts.set(f.id, files.length);
  const meta = els.libGrid.querySelector(`.fcard[data-fid="${f.id}"] .fmeta`);
  if (meta) meta.innerHTML = folderMeta(f);
  if (!files.length || lib.covers.has(f.id)) return;
  if (lib.coverPending.has(f.id)) return;
  lib.coverPending.add(f.id);
  try {
    const wanted = coverChoice[f.id];
    const target = (wanted && files.find((x) => x.name === wanted)) || files[0];
    const blob = await thumbForHandle(target, `cover:${f.id}:${target.name}`);
    const url = URL.createObjectURL(blob);
    lib.covers.set(f.id, url);
    const img = els.libGrid.querySelector(`.fcard[data-fid="${f.id}"] .fcover`);
    if (img) img.innerHTML = `<img src="${url}" alt="" class="ready">`;
  } catch {
    /* no cover */
  } finally {
    lib.coverPending.delete(f.id);
  }
}

async function setFolderCover(f, entry) {
  const blob = await thumbForHandle(entry, `cover:${f.id}:${entry.name}`);
  const url = URL.createObjectURL(blob);
  const old = lib.covers.get(f.id);
  if (old) URL.revokeObjectURL(old);
  lib.covers.set(f.id, url);
  coverChoice[f.id] = entry.name;
  saveCovers();
  const img = els.libGrid.querySelector(`.fcard[data-fid="${f.id}"] .fcover`);
  if (img) img.innerHTML = `<img src="${url}" alt="" class="ready">`;
}

function setCoverFromKey(key) {
  if (!key.startsWith('f:') || !lib.stack.length) return;
  const name = key.slice(2);
  const entry = lib.files.find((x) => x.name === name);
  const f = lib.stack[lib.stack.length - 1];
  if (!entry || !f) return;
  setFolderCover(f, entry)
    .then(() => toast(t('lib.coverSet'), 2200))
    .catch((err) => { console.warn('Cover failed', err); toast(t('lib.coverEmpty'), 2600); });
}

async function openCoverPicker(f) {
  if (!f.handle) return;
  if (!(await ensurePermission(f.handle, 'read'))) { toast(t('lib.needPerm'), 3200); return; }
  let files = [];
  try { files = (await listDirectory(f.handle)).files; } catch { /* unreadable */ }
  if (!files.length) { toast(t('lib.coverEmpty'), 2800); return; }
  const top = files.slice(0, 60);
  const temp = [];
  openModal(`<h3>${esc(t('lib.coverTitle'))}</h3>
    <p class="mnote">${esc(t('lib.coverHint'))}</p>
    <div class="cover-grid" id="cover-grid">${top.map((e) => `
      <button class="cover-pick${coverChoice[f.id] === e.name ? ' on' : ''}" data-cover="${esc(e.name)}" title="${esc(e.name)}">
        <img src="${lib.thumbs.get(e.name) || ''}" alt="" loading="lazy">
      </button>`).join('')}</div>
    <div class="fin-actions">
      <button class="tbtn" id="cover-auto">${esc(t('lib.coverAuto'))}</button>
      <button class="tbtn" id="cover-cancel">${esc(t('lib.cancel'))}</button>
    </div>`);
  const grid = $('#cover-grid');
  const close = () => { for (const u of temp) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } } };
  grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cover]');
    if (!btn) return;
    const entry = top.find((x) => x.name === btn.dataset.cover);
    if (!entry) return;
    try {
      await setFolderCover(f, entry);
      toast(t('lib.coverSet'), 2200);
    } catch (err) {
      console.warn('Cover failed', err);
      toast(t('lib.coverEmpty'), 2600);
    }
    close();
    closeModal();
    primeFolder(f);
  });
  $('#cover-auto').onclick = async () => {
    delete coverChoice[f.id];
    saveCovers();
    const old = lib.covers.get(f.id);
    if (old) { URL.revokeObjectURL(old); lib.covers.delete(f.id); }
    close();
    closeModal();
    primeFolder(f);
  };
  $('#cover-cancel').onclick = () => { close(); closeModal(); };
  // Fill missing thumbnails without blocking the dialog.
  for (const e of top) {
    if (lib.thumbs.get(e.name)) continue;
    thumbForHandle(e, `coverpick:${f.id}:${e.name}`).then((blob) => {
      if (!grid.isConnected) return;
      const url = URL.createObjectURL(blob);
      temp.push(url);
      const img = grid.querySelector(`[data-cover="${CSS.escape(e.name)}"] img`);
      if (img) img.src = url;
    }).catch(() => { /* unreadable */ });
  }
}

function photoCard(entry, ext) {
  const url = lib.thumbs.get(entry.name);
  const on = lib.sel.has(`f:${entry.name}`);
  return `<article class="card lib-photo${url ? '' : ' busy'}${on ? ' sel' : ''}" data-photo="${esc(entry.name)}" title="${esc(entry.name)}">
    <div class="shot"><img alt="${esc(entry.name)}" ${url ? `src="${url}" class="ready"` : ''} decoding="async">
      <button class="check-badge selbox${on ? ' on' : ''}" data-sel="f:${esc(entry.name)}" aria-label="${esc(t('lib.select'))}" aria-pressed="${on}">✓</button>
      <button class="pmenu" data-pmenu="f:${esc(entry.name)}" aria-label="${esc(t('lib.more'))}">⋯</button>
    </div>
    <div class="card-info">
      <div class="card-name"><span>${esc(entry.name)}</span></div>
      <div class="card-meta">${esc(ext || 'photo')}</div>
    </div>
  </article>`;
}

function loosePhotoCard(p) {
  const key = `p:${p.id}`;
  const on = lib.sel.has(key);
  const label = p.originalName || p.file || p.title;
  return `<article class="card lib-loose${on ? ' sel' : ''}" data-pid="${esc(p.id)}" title="${esc(label)}" draggable="true">
    <div class="shot">
      ${p.thumb ? `<img src="${p.thumb}" alt="${esc(p.title)}" decoding="async">` : ''}
      ${p.virtualOf ? '<span class="vc-badge">VC</span>' : ''}
      <button class="check-badge selbox${on ? ' on' : ''}" data-sel="${esc(key)}" aria-label="${esc(t('lib.select'))}" aria-pressed="${on}">✓</button>
      <button class="pmenu" data-pmenu="${esc(key)}" aria-label="${esc(t('lib.more'))}">⋯</button>
    </div>
    <div class="card-info">
      <div class="card-name"><span>${esc(p.title || p.file)}</span></div>
      <div class="card-meta">${p.failed ? esc(t('pfail.cardHint')) : `${esc(t('lib.individual'))}${p.size ? ` · ${esc(fmtBytes(p.size))}` : ''}${libShowDates && shotDate(p) ? ` · ${esc(shotDate(p))}` : ''}`}</div>
    </div>
  </article>`;
}

function pairCard(entry) {
  const { lead: p, members, key } = entry;
  const on = members.every((m) => lib.sel.has(`p:${m.id}`));
  const label = insideName(p);
  const formats = [...new Set(members.map((m) => splitName(insideName(m)).ext.replace('.', '').toUpperCase() || 'IMG'))].join('+');
  return `<article class="card lib-loose${on ? ' sel' : ''}" data-pid="${esc(p.id)}" title="${esc(label)}" draggable="true">
    <div class="shot">
      ${p.thumb ? `<img src="${p.thumb}" alt="${esc(p.title)}" decoding="async">` : ''}
      <span class="pair-badge">${esc(formats)}</span>
      <button class="check-badge selbox${on ? ' on' : ''}" data-sel="g:${esc(key)}" aria-label="${esc(t('lib.select'))}" aria-pressed="${on}">✓</button>
      <button class="pmenu" data-pmenu="${esc(`p:${p.id}`)}" aria-label="${esc(t('lib.more'))}">⋯</button>
      <button class="pair-split" data-pair-split="${esc(key)}" title="${esc(t('pair.open'))}">${esc(t('pair.split'))}</button>
    </div>
    <div class="card-info">
      <div class="card-name"><span>${esc(p.title || p.file)}</span></div>
      <div class="card-meta">${esc(t('pair.meta', { formats }))} · ${esc(tN('lib.photosN', members.length))}${libShowDates && shotDate(p) ? ` · ${esc(shotDate(p))}` : ''}</div>
    </div>
  </article>`;
}

/* ------------------------------------------------------------ quick look */
let ql = null;
const qlEl = () => document.getElementById('ql');
const qlOpen = () => { const el = qlEl(); return !!(el && !el.hidden); };

function quickLookItems() {
  if (lib.stack.length) {
    return lib.files.filter((f) => !isHidden(f.name)).map((f) => ({ kind: 'file', name: f.name, entry: f }));
  }
  return collectionList().map((p) => ({ kind: 'photo', p }));
}

function qlKeyOf(it) {
  return it.kind === 'photo' ? `p:${it.p.id}` : `f:${it.name}`;
}

function buildQuickLook() {
  let el = qlEl();
  if (el) return el;
  el = document.createElement('div');
  el.id = 'ql';
  el.className = 'ql';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="ql-top">
      <div class="ql-name" id="ql-name"></div>
      <div class="ql-badge" id="ql-badge"></div>
      <span class="sp"></span>
      <span class="ql-count" id="ql-count"></span>
      <button class="tbtn" id="ql-close" aria-label="${esc(t('ql.close'))}">✕</button>
    </div>
    <div class="ql-stage" id="ql-stage"><div class="ql-frame" id="ql-frame"><img id="ql-img" alt=""></div></div>
    <div class="ql-bar">
      <button class="tbtn" id="ql-prev" aria-label="previous">‹</button>
      <button class="tbtn" id="ql-zo" aria-label="${esc(t('ql.zoomOut'))}">−</button>
      <button class="tbtn" id="ql-fit">${esc(t('ql.fit'))}</button>
      <button class="tbtn" id="ql-zi" aria-label="${esc(t('ql.zoomIn'))}">+</button>
      <button class="tbtn" id="ql-next" aria-label="next">›</button>
      <span class="ql-hint">${esc(t('ql.hint'))}</span>
    </div>`;
  document.body.appendChild(el);
  $('#ql-close').addEventListener('click', closeQuickLook);
  $('#ql-prev').addEventListener('click', () => qlStep(-1));
  $('#ql-next').addEventListener('click', () => qlStep(1));
  $('#ql-zi').addEventListener('click', () => qlZoom(1.35));
  $('#ql-zo').addEventListener('click', () => qlZoom(1 / 1.35));
  $('#ql-fit').addEventListener('click', () => { if (ql) { ql.zoom = 1; qlZoom(1); } });
  $('#ql-stage').addEventListener('wheel', (e) => {
    e.preventDefault();
    qlZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
  }, { passive: false });
  const stage = $('#ql-stage');
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (!ql || ql.zoom <= 1.01) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('dragging');
    drag = { x: e.clientX, y: e.clientY, px: ql.pan.x, py: ql.pan.y };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || !ql) return;
    ql.pan.x = drag.px + (e.clientX - drag.x);
    ql.pan.y = drag.py + (e.clientY - drag.y);
    qlFrame();
  });
  const endDrag = (e) => {
    if (!drag) return;
    drag = null;
    stage.classList.remove('dragging');
    try { stage.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  el.addEventListener('click', (e) => { if (e.target === el) closeQuickLook(); });
  return el;
}

function qlFrame() {
  const img = $('#ql-img');
  const stage = $('#ql-stage');
  const frame = $('#ql-frame');
  if (!img || !stage || !frame || !ql) return;
  const nw = img.naturalWidth || 1;
  const nh = img.naturalHeight || 1;
  const pad = 32;
  const fit = Math.min((stage.clientWidth - pad) / nw, (stage.clientHeight - pad) / nh, 1);
  ql.fitScale = fit > 0 ? fit : 0.2;
  const w = Math.round(nw * ql.fitScale * ql.zoom);
  const h = Math.round(nh * ql.fitScale * ql.zoom);
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  const maxX = Math.max(0, (w - (stage.clientWidth - pad)) / 2);
  const maxY = Math.max(0, (h - (stage.clientHeight - pad)) / 2);
  ql.pan.x = clamp(ql.pan.x, -maxX, maxX);
  ql.pan.y = clamp(ql.pan.y, -maxY, maxY);
  frame.style.transform = `translate(${Math.round(ql.pan.x)}px, ${Math.round(ql.pan.y)}px)`;
  stage.classList.toggle('zoomed', ql.zoom > 1.01);
}

function qlZoom(factor) {
  if (!ql) return;
  ql.zoom = clamp(ql.zoom * factor, 1, 8);
  if (ql.zoom <= 1.01) { ql.pan.x = 0; ql.pan.y = 0; }
  qlFrame();
  const badge = $('#ql-badge');
  if (badge && ql.baseBadge) badge.textContent = ql.zoom > 1.01 ? `${ql.baseBadge} · ${Math.round(ql.zoom * 100)}%` : ql.baseBadge;
}

async function openQuickLook() {
  if (state.view !== 'library' || libCollection === 'trash' || qlOpen()) return;
  const items = quickLookItems();
  if (!items.length) return;
  let idx = 0;
  const focusKey = lib.focus || (lib.sel.size ? [...lib.sel][0] : '');
  if (focusKey) {
    const i = items.findIndex((it) => qlKeyOf(it) === focusKey);
    if (i >= 0) idx = i;
  }
  ql = { items, idx, zoom: 1, pan: { x: 0, y: 0 }, urls: [], token: 0, baseBadge: '' };
  buildQuickLook().hidden = false;
  await loadQuickLook();
}

async function loadQuickLook() {
  if (!ql) return;
  const token = ++ql.token;
  for (const u of ql.urls) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
  ql.urls = [];
  const it = ql.items[ql.idx];
  if (!it) return;
  const img = $('#ql-img');
  const name = $('#ql-name');
  const badge = $('#ql-badge');
  const count = $('#ql-count');
  ql.zoom = 1;
  ql.pan.x = 0;
  ql.pan.y = 0;
  let src = '';
  let dims = '';
  const formats = [];
  if (it.kind === 'photo') {
    const p = it.p;
    src = p.preview || p.large || p.originalUrl || '';
    if (p.width && p.height) dims = `${p.width}×${p.height}`;
    formats.push(isRawPhoto(p) ? t('ql.raw') : t('ql.jpg'));
    if (p.virtualOf) formats.push(t('vc.original'));
    for (const [key, ids] of pairIndex) {
      if (!ids.includes(p.id)) continue;
      const others = ids.map(photoById).filter((m) => m && m.id !== p.id);
      for (const m of others) formats.push(isRawPhoto(m) ? t('ql.raw') : t('ql.jpg'));
      break;
    }
    name.textContent = insideName(p) || p.title || '';
  } else {
    name.textContent = it.name;
    const rawName = /\.(cr2|cr3|nef|arw|dng|raf|orf|rw2|pef|srw|3fr|x3f|rwl|nrw)$/i.test(it.name);
    formats.push(((it.name.match(/\.([^.]+)$/) || [])[1] || '').toUpperCase());
    if (rawName) {
      formats.unshift(t('ql.raw'));
      src = lib.thumbs.get(it.name) || '';
    } else {
      try {
        const file = await it.entry.handle.getFile();
        if (token !== ql.token) return;
        src = URL.createObjectURL(file);
        ql.urls.push(src);
      } catch {
        src = lib.thumbs.get(it.name) || '';
      }
    }
  }
  img.onload = () => {
    if (token !== ql.token) return;
    if (!dims && img.naturalWidth) dims = `${img.naturalWidth}×${img.naturalHeight}`;
    const parts = [dims, ...formats].filter(Boolean);
    ql.baseBadge = parts.join(' · ');
    badge.textContent = ql.baseBadge;
    qlFrame();
  };
  img.src = src;
  img.alt = name.textContent;
  badge.textContent = [dims, ...formats].filter(Boolean).join(' · ');
  count.textContent = t('ql.count', { i: ql.idx + 1, n: ql.items.length });
  qlFrame();
}

function qlStep(delta) {
  if (!ql) return;
  ql.idx = (ql.idx + delta + ql.items.length) % ql.items.length;
  loadQuickLook();
}

function closeQuickLook() {
  if (!ql) return;
  const el = qlEl();
  if (el) el.hidden = true;
  for (const u of ql.urls) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
  const img = $('#ql-img');
  if (img) img.removeAttribute('src');
  ql = null;
}

function quickLookKey(e) {
  const k = e.key;
  if (k === ' ' || k === 'Escape') { e.preventDefault(); closeQuickLook(); }
  else if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); qlStep(1); }
  else if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); qlStep(-1); }
  else if (k === '+' || k === '=') { e.preventDefault(); qlZoom(1.35); }
  else if (k === '-' || k === '_') { e.preventDefault(); qlZoom(1 / 1.35); }
  else if (k === '0') { e.preventDefault(); if (ql) { ql.zoom = 1; qlZoom(1); } }
}

function renderFolder() {
  renderCrumbs();
  const cur = lib.stack[lib.stack.length - 1];
  const q = lib.search;
  const files = rawModeList(lib.files.filter((f) => !isHidden(f.name) && (!q || f.name.toLowerCase().includes(q))));
  const subs = lib.subs.filter((s) => !q || s.name.toLowerCase().includes(q));
  els.libIntro.innerHTML = `<h2>${esc(cur.name)}</h2>`;
  const cards = [];
  for (const sub of subs) {
    cards.push(`<article class="fcard" data-sub="${esc(sub.name)}">
      <button class="fopen" data-sub="${esc(sub.name)}" aria-label="${esc(t('lib.open'))} ${esc(sub.name)}">
        <span class="fcover">${FOLDER_SVG}</span>
      </button>
      <div class="frow"><button class="fname" data-sub="${esc(sub.name)}">${esc(sub.name)}</button></div>
      <div class="fmeta"><span>${esc(t('lib.folderShort'))}</span></div>
    </article>`);
  }
  for (const f of files) {
    const ext = (f.name.match(/\.([^.]+)$/) || [])[1] || '';
    cards.push(photoCard(f, ext.toUpperCase()));
  }
  if (!cards.length) {
    els.libGrid.innerHTML = `<div class="lib-empty">${esc(q ? t('lib.emptyPhotoMatch') : t('lib.emptyFolder'))}</div>`;
    return;
  }
  paintGrid(cards, () => { observeThumbs(); renderSelBar(); });
}

/* -------------------------------------------------- library multi-select */
let ctxAnchor = null;

function closeCtxMenu() {
  if (!els.ctxMenu) return;
  els.ctxMenu.hidden = true;
  els.ctxMenu.innerHTML = '';
  ctxAnchor = null;
}

function closeBarMenus() {
  for (const [btn, menu] of [[els.libMore, els.libMenu], [els.cullMore, els.cullMenu]]) {
    if (menu) menu.hidden = true;
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      btn.classList.remove('on');
    }
  }
}

function openCtxMenu(x, y, items) {
  const el = els.ctxMenu;
  if (!el) return;
  ctxAnchor = { x, y };
  el.innerHTML = items.map((it, i) => (it.sep
    ? '<div class="ctx-sep"></div>'
    : `<button class="ctx-item${it.danger ? ' danger' : ''}" role="menuitem" data-ci="${i}">${esc(it.label)}</button>`)).join('');
  el.hidden = false;
  el.style.left = '0px';
  el.style.top = '0px';
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  el.style.left = `${Math.max(6, Math.min(x, window.innerWidth - w - 8))}px`;
  el.style.top = `${Math.max(6, Math.min(y, window.innerHeight - h - 8))}px`;
  el.onclick = (ev) => {
    const b = ev.target.closest('[data-ci]');
    if (!b) return;
    const item = items[+b.dataset.ci];
    closeCtxMenu();
    if (item?.run) item.run();
  };
}

function keyTitle(key) {
  if (key.startsWith('p:')) {
    const p = photoById(key.slice(2));
    return p ? (p.originalName || p.file || p.title) : key;
  }
  return key.slice(2);
}

function keysForContext(key) {
  return lib.sel.has(key) ? [...lib.sel] : [key];
}

function photoContextMenu(key, x, y) {
  const keys = keysForContext(key);
  const isLoose = key.startsWith('p:');
  const loose = isLoose ? photoById(key.slice(2)) : null;
  const items = [
    { label: t('lib.openDevelop'), run: () => ctxOpen(key) },
  ];
  if (loose?.failed) items.push({ label: t('pfail.retry'), run: () => retryPreview(loose.id) });
  items.push(
    { label: t('lib.renamePhoto'), run: () => (isLoose ? renameLooseDialog(key.slice(2)) : openRenameFile(key.slice(2))) },
  );
  if (!isLoose && lib.stack.length) items.push({ label: t('lib.setCover'), run: () => setCoverFromKey(key) });
  if (lib.folders.length) items.push({ label: t('lib.moveTo'), run: () => moveSelected(keys) });
  items.push(
    { label: keys.length > 1 ? t('lib.exportN', { n: keys.length }) : t('lib.export'), run: () => exportSelected(keys) },
    { sep: true },
    { label: t('lib.reveal'), run: () => revealInfo(key) },
    { label: isLoose ? t('lib.removeBrowser') : t('lib.removeLib'), run: () => removeSelected(keys) },
    { label: t('lib.deleteBrowser'), danger: true, run: () => softDeletePhotos(keys) },
  );
  openCtxMenu(x, y, items);
}

function folderContextMenu(id, x, y) {
  const f = lib.folders.find((x) => x.id === id);
  if (!f) return;
  openCtxMenu(x, y, [
    { label: t('lib.open'), run: () => openRegisteredFolder(id) },
    { label: t('lib.coverTitle'), run: () => openCoverPicker(f) },
    { label: t('lib.rename'), run: () => renameFolderDialog(f) },
    { sep: true },
    { label: t('lib.reveal'), run: () => revealInfo(null, f.name) },
    { label: t('lib.forget'), run: () => forgetFolderDialog(f) },
  ]);
}

function subContextMenu(name, x, y) {
  openCtxMenu(x, y, [
    { label: t('lib.open'), run: () => { const h = lib.subs.find((s) => s.name === name); if (h) enterSub(h); } },
    { label: t('lib.reveal'), run: () => revealInfo(null, name) },
  ]);
}

function ctxOpen(key) {
  if (key.startsWith('p:')) { openPhoto(key.slice(2)); return; }
  const entry = lib.files.find((f) => f.name === key.slice(2));
  if (entry) openLibraryPhoto(entry);
}

/* ------------------------------------------------------- library actions */
function dropPhotoFromMemory(id) {
  const p = photoById(id);
  const clones = photos.filter((x) => x.virtualOf === id).map((x) => x.id);
  const ids = [id, ...clones];
  for (const pid of ids) {
    const ph = photoById(pid);
    if (ph) for (const u of photoUrls(ph)) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
    delete edits[pid];
    delete editHist[pid];
    delete trash[pid];
  }
  delete vcopies[id];
  photos = photos.filter((x) => !ids.includes(x.id));
  cull.pin = cull.pin.filter((x) => !ids.includes(x));
  saveStore();
  saveEditHist();
  saveTrash();
  saveVcopies();
  if (state.current && ids.includes(state.current)) state.current = null;
  for (const pid of ids) lib.sel.delete(`p:${pid}`);
}

function renameLooseDialog(id) {
  const p = photoById(id);
  if (!p) return;
  openModal(`<h3>${t('lib.renamePhoto')}</h3>
    <p class="mnote">${t('lib.renameLooseNote')}</p>
    <div class="fin-row"><input id="lr-name" class="fin-name" value="${esc(p.title || '')}" spellcheck="false" aria-label="${t('lib.renamePhoto')}"></div>
    <div class="fin-actions">
      <button class="tbtn" id="lr-cancel">${t('lib.cancel')}</button>
      <button class="tbtn primary" id="lr-go">${t('lib.renameGo')}</button>
    </div>`);
  const input = $('#lr-name');
  input.focus();
  input.select();
  $('#lr-cancel').onclick = closeModal;
  $('#lr-go').onclick = () => {
    const name = input.value.trim().slice(0, 80);
    if (!name) return;
    p.title = name;
    libNames[p.id] = name;
    saveLibNames();
    closeModal();
    renderLibrary();
    toast(t('lib.renamed', { name }), 2400);
  };
}

function sanitizeFileName(name, oldName) {
  let n = String(name || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  if (!n) return '';
  const ext = (String(oldName).match(/\.[^.]+$/) || [])[0] || '';
  if (ext && !/\.[^.]+$/.test(n)) n += ext;
  return n.slice(0, 120);
}

function openRenameFile(name) {
  openModal(`<h3>${t('lib.renamePhoto')}</h3>
    <p class="mnote">${t('lib.renameFileNote')}</p>
    <div class="fin-row"><input id="rf-name" class="fin-name" value="${esc(name)}" spellcheck="false" aria-label="${t('lib.renamePhoto')}"></div>
    <div class="fin-actions">
      <button class="tbtn" id="rf-cancel">${t('lib.cancel')}</button>
      <button class="tbtn primary" id="rf-go">${t('lib.renameGo')}</button>
    </div>`);
  const input = $('#rf-name');
  input.focus();
  input.select();
  $('#rf-cancel').onclick = closeModal;
  $('#rf-go').onclick = () => renameFileOnDisk(name, input.value);
}

async function renameFileOnDisk(oldName, newName) {
  const dir = lib.stack[lib.stack.length - 1]?.handle;
  const entry = lib.files.find((f) => f.name === oldName);
  if (!dir || !entry) return;
  if (!(await ensurePermission(dir, 'readwrite'))) {
    toast(t('lib.needPerm'), 3600);
    return;
  }
  const target = sanitizeFileName(newName, oldName);
  if (!target || target === oldName) { closeModal(); return; }
  try {
    let exists = true;
    try { await dir.getFileHandle(target); } catch { exists = false; }
    if (exists) throw new Error('exists');
    let moved = false;
    if (typeof entry.handle.move === 'function') {
      try { await entry.handle.move(target); moved = true; } catch { moved = false; }
    }
    if (!moved) {
      const file = await entry.handle.getFile();
      await writeFile(dir, target, file);
      const copy = await (await dir.getFileHandle(target)).getFile();
      if (!(await verifyCopy(file, copy))) {
        await dir.removeEntry(target).catch(() => {});
        throw new Error('verify');
      }
      await dir.removeEntry(oldName);
    }
    const root = lib.stack[0];
    const oldRel = currentRel(oldName);
    const newRel = currentRel(target);
    for (const map of Object.values(libmap)) {
      if (map.fid === root.id && map.path === oldRel) map.path = newRel;
    }
    saveLibmap();
    lib.sel.clear();
    closeModal();
    await loadFolderContents();
    toast(t('lib.renamed', { name: target }), 2600);
  } catch (err) {
    console.warn('Rename failed', err);
    closeModal();
    toast(err?.message === 'exists' ? t('lib.renameExists') : t('lib.renameFail'), 4200);
  }
}

function revealInfo(key, folderName) {
  let body = '';
  let path = '';
  if (key && key.startsWith('p:')) {
    body = `<p class="mnote">${t('lib.revealBrowser')}</p>`;
  } else {
    path = folderName || (key
      ? `${lib.stack.map((s) => s.name).join('/')}/${key.slice(2)}`
      : lib.stack.map((s) => s.name).join('/'));
    body = `<p class="mnote">${t('lib.revealNoApi')}</p>${path ? `<div class="pathbox" id="rv-path">${esc(path)}</div>` : ''}`;
  }
  openModal(`<h3>${t('lib.reveal')}</h3>${body}
    <div class="fin-actions">
      ${path ? `<button class="tbtn" id="rv-copy">${t('lib.copyPath')}</button>` : ''}
      <button class="tbtn primary" id="rv-close">${t('lib.close')}</button>
    </div>`);
  $('#rv-close').onclick = closeModal;
  if (path) {
    $('#rv-copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText($('#rv-path').textContent);
        toast(t('lib.copied'), 2000);
      } catch {
        toast(t('lib.copyFail'), 3200);
      }
    };
  }
}

function moveSelected(keys) {
  if (!keys?.length) return;
  if (!canUseFs()) {
    toast(t('lib.unsupported'), 4200);
    return;
  }
  const list = lib.folders
    .map((f) => `<button class="tbtn mv-target" data-mv="${esc(f.id)}">${FOLDER_SVG}<span>${esc(f.name)}</span></button>`)
    .join('');
  openModal(`<h3>${t('lib.moveTitle')}</h3>
    <p class="mnote">${tN('lib.moveNote', keys.length)}</p>
    <div class="mv-list">${list || `<p class="mnote">${t('lib.noFolders')}</p>`}</div>
    <div class="fin-row" id="mv-newrow" hidden>
      <input id="mv-name" class="fin-name" placeholder="${esc(t('lib.newTitle'))}" spellcheck="false" aria-label="${t('lib.newTitle')}">
      <button class="tbtn primary" id="mv-create">${t('lib.new')}</button>
    </div>
    <div class="fin-actions">
      <button class="tbtn" id="mv-new">${t('lib.moveNew')}</button>
      <button class="tbtn" id="mv-cancel">${t('lib.cancel')}</button>
    </div>`);
  $('#mv-cancel').onclick = closeModal;
  for (const b of document.querySelectorAll('[data-mv]')) {
    b.onclick = () => {
      const f = lib.folders.find((x) => x.id === b.dataset.mv);
      if (f) performMove(keys, f);
    };
  }
  $('#mv-new').onclick = () => {
    const row = $('#mv-newrow');
    row.hidden = !row.hidden;
    if (!row.hidden) $('#mv-name').focus();
  };
  $('#mv-create').onclick = async () => {
    const name = safeFolderName($('#mv-name').value);
    if (!name) return;
    let parent = null;
    try {
      parent = await window.showDirectoryPicker({ id: 'joy-move-new', mode: 'readwrite' });
    } catch (err) {
      if (err?.name !== 'AbortError') console.warn(err);
      return;
    }
    if (!(await ensurePermission(parent, 'readwrite'))) {
      toast(t('lib.denied'), 3200);
      return;
    }
    try {
      const handle = await parent.getDirectoryHandle(name, { create: true });
      const rec = await registerLibraryFolder(handle, name);
      await performMove(keys, rec);
    } catch (err) {
      console.warn(err);
      toast(t('lib.createFail'), 3200);
    }
  };
}

async function performMove(keys, folder) {
  const dir = folder.handle;
  if (!(await ensurePermission(dir, 'readwrite'))) {
    toast(t('lib.needPerm'), 3600);
    return;
  }
  const used = new Set();
  try {
    for await (const entry of dir.values()) used.add(entry.name.toLowerCase());
  } catch { /* fall back to in-batch uniqueness */ }
  const unmovable = [];
  let done = 0;
  for (const key of keys) {
    try {
      if (key.startsWith('p:')) {
        const p = photoById(key.slice(2));
        if (!p) continue;
        const rec = await getLocal(p.id);
        let blob = rec?.original || p.rawBlob || null;
        let name = p.originalName || rec?.originalName || `${baseFileName(p)}.jpg`;
        if (!blob) {
          blob = await jpegFor(p);
          name = `${baseFileName(p)}_joy.jpg`;
        }
        await writeFile(dir, uniqueJobName(name, used), blob);
        await removeLocal(p.id);
        dropPhotoFromMemory(p.id);
        done += 1;
      } else {
        const entry = lib.files.find((f) => f.name === key.slice(2));
        if (!entry) continue;
        if (!canUseFs()) { unmovable.push(key); continue; }
        const file = await entry.handle.getFile();
        const name = uniqueJobName(file.name, used);
        await writeFile(dir, name, file);
        const copy = await (await dir.getFileHandle(name)).getFile();
        if (!(await verifyCopy(file, copy))) {
          await dir.removeEntry(name).catch(() => {});
          throw new Error('verify');
        }
        await lib.stack[lib.stack.length - 1].handle.removeEntry(entry.name);
        done += 1;
      }
    } catch (err) {
      console.warn('Move failed', key, err);
      unmovable.push(key);
    }
  }
  lib.sel.clear();
  closeModal();
  resort();
  updateStatus();
  buildFilmstrip();
  if (lib.stack.length) await loadFolderContents();
  renderLibrary();
  if (done) {
    toast(unmovable.length
      ? t('lib.movePartial', { done, failed: unmovable.length })
      : tN('lib.moved', done, { name: folder.name }), 3800);
  } else {
    toast(t('lib.moveFailed'), 4200);
  }
}

async function exportSelected(keys) {
  let dir = null;
  if (canUseFs()) {
    try {
      dir = await window.showDirectoryPicker({ id: 'joy-lib-export', mode: 'readwrite' });
    } catch (err) {
      if (err?.name !== 'AbortError') console.warn(err);
      return;
    }
    if (!(await ensurePermission(dir, 'readwrite'))) {
      toast(t('lib.denied'), 3200);
      return;
    }
  }
  const used = new Set();
  if (dir) {
    try {
      for await (const entry of dir.values()) used.add(entry.name.toLowerCase());
    } catch { /* fall back to in-batch uniqueness */ }
  }
  let done = 0;
  let failed = 0;
  toast(t('lib.exporting', { n: keys.length }), 7000);
  for (const key of keys) {
    try {
      let blob = null;
      let name = '';
      if (key.startsWith('p:')) {
        const p = photoById(key.slice(2));
        if (!p) continue;
        const rec = await getLocal(p.id);
        blob = rec?.original || p.rawBlob || null;
        name = p.originalName || rec?.originalName || `${baseFileName(p)}.jpg`;
        if (!blob) {
          blob = await jpegFor(p);
          name = `${baseFileName(p)}_joy.jpg`;
        }
      } else {
        const entry = lib.files.find((f) => f.name === key.slice(2));
        if (!entry) continue;
        blob = await entry.handle.getFile();
        name = entry.name;
      }
      name = uniqueJobName(name, used);
      if (dir) await writeFile(dir, name, blob);
      else {
        downloadBlob(blob, name);
        await new Promise((r) => setTimeout(r, 170));
      }
      done += 1;
    } catch (err) {
      console.warn('Export failed', key, err);
      failed += 1;
    }
  }
  toast(failed
    ? t('lib.exportPartial', { done, failed })
    : tN('lib.exportedN', done), 4000);
}

async function removeSelected(keys) {
  let loose = 0;
  let files = 0;
  for (const key of keys) {
    if (key.startsWith('p:')) {
      const id = key.slice(2);
      if (!trashPhoto(id)) {
        await removeLocal(id);
        dropPhotoFromMemory(id);
      }
      loose += 1;
    } else {
      libHidden[hiddenKey(key.slice(2))] = Date.now();
      files += 1;
    }
  }
  saveLibHidden();
  lib.sel.clear();
  resort();
  buildFilmstrip();
  updateStatus();
  renderLibrary();
  toast(files && !loose ? tN('lib.hiddenN', files) : loose ? tN('lib.trashedN', loose) : tN('lib.removedN', loose + files), 3800);
}

/* Ordinary delete: immediate, recoverable, undoable. Imported browser copies
   move to Recently Deleted; folder files are only unlinked from JOY. Nothing
   here ever touches a file on disk. */
async function softDeletePhotos(keys) {
  const ids = keys.filter((k) => k.startsWith('p:')).map((k) => k.slice(2));
  const fileNames = keys.filter((k) => k.startsWith('f:')).map((k) => k.slice(2));
  const undo = [];
  let trashed = 0;
  let hidden = 0;
  let removed = 0;
  for (const name of fileNames) {
    const k = hiddenKey(name);
    if (!k) continue;
    libHidden[k] = Date.now();
    undo.push(() => { delete libHidden[k]; });
    hidden += 1;
  }
  if (hidden) saveLibHidden();
  for (const id of ids) {
    const p = photoById(id);
    if (!p) continue;
    if (isTrashable(p)) {
      if (trashPhoto(id)) {
        undo.push(() => restorePhoto(id, { quiet: true }));
        trashed += 1;
      }
    } else if (p.virtualOf) {
      const baseId = p.virtualOf;
      const list = vcopies[baseId] || [];
      const at = list.findIndex((v) => v.id === p.vcId);
      const saved = at >= 0 ? list.splice(at, 1)[0] : null;
      if (!list.length) delete vcopies[baseId];
      saveVcopies();
      removePhotosFromMemory([id], { revoke: false });
      undo.push(() => {
        if (saved) { if (!vcopies[baseId]) vcopies[baseId] = []; vcopies[baseId].push(saved); saveVcopies(); }
        if (!photoById(id)) photos.push(p);
      });
      removed += 1;
    } else {
      // Folder / project photograph: unlink from JOY only. Keep edits, history
      // and cull marks so Undo restores the exact state.
      const mark = {
        label: cull.labels[id],
        rejected: cull.rejects.has(id),
        stages: cull.stages.map((st) => st.has(id)),
        hiddenKey: p.handle ? hiddenKey(p.file || '') : '',
      };
      removePhotosFromMemory([id]);
      if (mark.hiddenKey) { libHidden[mark.hiddenKey] = Date.now(); saveLibHidden(); }
      undo.push(() => {
        if (mark.hiddenKey) { delete libHidden[mark.hiddenKey]; saveLibHidden(); }
        if (!photoById(id)) photos.push(p);
        if (mark.label !== undefined) cull.labels[id] = mark.label;
        if (mark.rejected) cull.rejects.add(id);
        mark.stages.forEach((on, i) => { if (on && cull.stages[i]) cull.stages[i].add(id); });
      });
      removed += 1;
    }
  }
  const total = trashed + hidden + removed;
  if (!total) return;

  const refresh = () => {
    lib.sel.clear();
    resort();
    persistCull();
    renderStages();
    buildFilmstrip();
    updateStatus();
    updateEditTab();
    if (state.view === 'library') {
      if (lib.stack.length && hidden) loadFolderContents();
      else renderLibrary();
    } else if (state.view === 'cull') {
      cull.cursor = Math.min(cull.cursor, Math.max(0, currentList().length - 1));
      if (cull.view === 'viewer') {
        if (!currentList().length) closeViewer();
        else renderViewer();
      } else renderGrid();
      updateToolbar();
    } else if (state.view === 'edit') {
      if (state.current && !photoById(state.current)) {
        const next = photos[0];
        if (next) location.replace(`#/edit/${next.id}`);
        else location.hash = '#/library';
      }
    }
  };
  refresh();

  const msg = hidden && !trashed && !removed
    ? tN('lib.hiddenN', hidden)
    : tN('lib.deleteToastN', total);
  toast(msg, 8000, {
    label: t('lib.undo'),
    onClick: async () => {
      for (const fn of undo.reverse()) await fn();
      refresh();
      toast(tN('lib.restoredN', total), 2400);
    },
  });
}

async function deleteSelected(keys) {
  const inFolder = lib.stack.length > 0;
  const fileKeys = keys.filter((k) => k.startsWith('f:'));
  const looseKeys = keys.filter((k) => k.startsWith('p:'));
  let size = 0;
  for (const key of keys) {
    if (key.startsWith('p:')) {
      const p = photoById(key.slice(2));
      size += p?.size || 0;
    } else if (inFolder) {
      const entry = lib.files.find((f) => f.name === key.slice(2));
      if (entry) {
        try { size += (await entry.handle.getFile()).size; } catch { /* ignore */ }
      }
    }
  }
  const folderName = esc(lib.stack.map((s) => s.name).join(' / '));
  const dest = [
    fileKeys.length && inFolder ? t('lib.deleteDestFolder', { name: folderName }) : '',
    looseKeys.length ? t('lib.deleteDestBrowser') : '',
  ].filter(Boolean).join('<br>');
  openModal(`<h3>${t('lib.deleteTitle')}</h3>
    <div class="fin-stats">
      <div class="fin-stat"><b>${keys.length}</b><span>${t('lib.photoWord')}</span></div>
      <div class="fin-stat"><b>${esc(fmtBytes(size))}</b><span>${t('lib.sizeWord')}</span></div>
    </div>
    <p class="mnote">${dest}</p>
    <p class="mnote warn">${t('lib.deleteNote')}</p>
    <div class="fin-row"><input id="ld-confirm" class="fin-name" placeholder="${esc(t('fin.confirmPh'))}" autocomplete="off" spellcheck="false" aria-label="DELETE"></div>
    <div class="fin-actions">
      <button class="tbtn" id="ld-cancel">${t('lib.cancel')}</button>
      <button class="tbtn danger" id="ld-go" disabled>${t('lib.deleteGo')}</button>
    </div>`);
  const input = $('#ld-confirm');
  const go = $('#ld-go');
  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase();
    go.disabled = input.value !== 'DELETE';
  });
  input.focus();
  $('#ld-cancel').onclick = closeModal;
  go.onclick = async () => {
    go.disabled = true;
    let done = 0;
    const errs = [];
    for (const key of fileKeys) {
      libHidden[hiddenKey(key.slice(2))] = Date.now();
      done += 1;
    }
    if (fileKeys.length) saveLibHidden();
    for (const key of looseKeys) {
      try {
        await removeLocal(key.slice(2));
        dropPhotoFromMemory(key.slice(2));
        done += 1;
      } catch (err) {
        console.warn('Delete failed', err);
        errs.push(key);
      }
    }
    lib.sel.clear();
    closeModal();
    resort();
    renderStages();
    buildFilmstrip();
    updateStatus();
    if (lib.stack.length) await loadFolderContents();
    renderLibrary();
    toast(errs.length
      ? t('lib.deletePartial', { done, failed: errs.length })
      : fileKeys.length && !looseKeys.length ? tN('lib.hiddenN', done)
      : looseKeys.length && !fileKeys.length ? tN('lib.deletedN', done)
      : tN('lib.removedN', done), 4200);
  };
}

let thumbObserver = null;

function observeThumbs() {
  thumbObserver?.disconnect();
  thumbObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      thumbObserver.unobserve(en.target);
      queueThumb(en.target);
    }
  }, { root: els.libGrid, rootMargin: '360px' });
  for (const img of els.libGrid.querySelectorAll('.lib-photo img')) thumbObserver.observe(img);
}

function queueThumb(img) {
  const card = img.closest('.lib-photo');
  const name = card?.dataset.photo;
  const entry = lib.files.find((f) => f.name === name);
  if (!entry) return;
  lib.queue.push({ img, entry });
  pumpThumbs();
}

async function thumbForHandle(handle, keyBase) {
  const file = await handle.getFile();
  const key = `${keyBase}|${file.size}|${file.lastModified}`;
  const cached = await getCachedThumb(key);
  if (cached) return cached;
  const rec = await importFile(file, { keepOriginal: false });
  await putCachedThumb(key, rec.thumb);
  return rec.thumb;
}

async function pumpThumbs() {
  if (lib.running >= 2) return;
  const job = lib.queue.shift();
  if (!job) return;
  lib.running += 1;
  const rootId = lib.stack[0]?.id || 'lib';
  const rel = (lib.stack.length > 1 ? `${lib.stack.slice(1).map((s) => s.name).join('/')}/` : '') + job.entry.name;
  try {
    const blob = await thumbForHandle(job.entry.handle, `lib:${rootId}:${rel}`);
    if (!job.img.isConnected) throw new Error('detached');
    const url = URL.createObjectURL(blob);
    lib.urls.push(url);
    lib.thumbs.set(job.entry.name, url);
    job.img.src = url;
    job.img.classList.add('ready');
    job.img.closest('.card')?.classList.remove('busy');
  } catch {
    job.img.closest('.card')?.classList.remove('busy');
    job.img.closest('.card')?.classList.add('fail');
  }
  lib.running -= 1;
  pumpThumbs();
}

let folderHoverEl = null;

function cancelFolderHover() {
  clearTimeout(lib.hoverTimer);
  lib.hoverTimer = 0;
  if (folderHoverEl) {
    folderHoverEl.remove();
    folderHoverEl = null;
  }
}

function scheduleFolderHover(card) {
  cancelFolderHover();
  const url = lib.covers.get(card.dataset.fid);
  if (!url) return;
  lib.hoverTimer = window.setTimeout(() => {
    const r = card.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'fhover';
    el.innerHTML = `<img src="${url}" alt="">`;
    document.body.append(el);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let x = r.left + r.width / 2 - w / 2;
    let y = r.bottom + 10;
    if (y + h > window.innerHeight - 8) y = r.top - h - 10;
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, y)}px`;
    if (!card.isConnected) {
      el.remove();
      return;
    }
    folderHoverEl = el;
  }, 420);
}

async function enterFolder(handle, name, rootId) {
  lib.sel.clear();
  if (libCollection !== 'folders') { libCollection = 'folders'; saveLibCollection(); }
  if (!(await ensurePermission(handle, 'read'))) {
    toast(t('lib.needPerm'), 3200);
    return;
  }
  clearLibUrls();
  lib.queue = [];
  lib.files = [];
  lib.subs = [];
  lib.thumbs.clear();
  lib.stack = [{ id: rootId, name, handle }];
  await loadFolderContents();
}

async function enterSub(handle) {
  const root = lib.stack[0];
  if (!root) return;
  lib.sel.clear();
  lib.queue = [];
  lib.thumbs.clear();
  lib.stack.push({ id: root.id, name: handle.name, handle });
  await loadFolderContents();
}

async function loadFolderContents() {
  const cur = lib.stack[lib.stack.length - 1];
  if (!cur) return;
  const token = ++lib.token;
  els.libGrid.innerHTML = `<div class="lib-empty">…</div>`;
  try {
    const { files, subs } = await listDirectory(cur.handle);
    if (token !== lib.token || state.view !== 'library') return;
    lib.files = files.map((handle) => ({ handle, name: handle.name }));
    lib.subs = subs;
    renderFolder();
  } catch (err) {
    console.error(err);
    if (token === lib.token) toast(t('lib.openFail'), 3200);
  }
}

async function goCrumb(index) {
  lib.sel.clear();
  if (index < 0) {
    clearLibUrls();
    lib.queue = [];
    lib.thumbs.clear();
    lib.stack = [];
    lib.files = [];
    lib.subs = [];
    renderLibrary();
    return;
  }
  if (index >= lib.stack.length - 1) return;
  lib.stack = lib.stack.slice(0, index + 1);
  clearLibUrls();
  lib.queue = [];
  lib.thumbs.clear();
  await loadFolderContents();
}

async function openRegisteredFolder(id) {
  const f = lib.folders.find((x) => x.id === id);
  if (!f) return;
  await enterFolder(f.handle, f.name, f.id);
}

async function applySidecarEdit(dir, fileName, id) {
  if (edits[id]) return;
  const sc = await findSidecar(dir, fileName);
  if (!sc) return;
  try {
    const text = await (await sc.handle.getFile()).text();
    const parsed = parsePresetXmp(text, fileName);
    if (parsed.matched) {
      edits[id] = normalizeEdit(parsed.adj);
      saveStore();
    }
  } catch { /* sidecar unreadable */ }
}

async function openLibraryPhoto(entry) {
  if (lib.opening) return;
  const root = lib.stack[0];
  if (!root) return;
  lib.opening = true;
  const dir = lib.stack[lib.stack.length - 1].handle;
  if (!(await ensurePermission(dir, 'read'))) {
    toast(t('lib.needPerm'), 3200);
    lib.opening = false;
    return;
  }
  const rel = `${lib.stack.slice(1).map((s) => s.name).join('/')}${lib.stack.length > 1 ? '/' : ''}${entry.name}`;
  const id = `lib_${root.id}_${fnv(rel)}`;
  try {
    if (photoById(id)) {
      openPhoto(id);
      return;
    }
    toast(t('lib.loading', { name: entry.name }), 9000);
    const file = await entry.handle.getFile();
    const rec = await importFile(file, { keepOriginal: false, handle: entry.handle, dir, path: rel });
    rec.meta.id = id;
    rec.meta.file = rel;
    rec.meta.project = false;
    rec.meta.srcName = root.name;
    const p = hydrateLocal(rec);
    p.handle = entry.handle;
    p.dir = dir;
    p.size = file.size;
    photos.push(p);
    resort();
    await applySidecarEdit(dir, entry.name, id);
    libmap[id] = { fid: root.id, path: rel };
    saveLibmap();
    buildFilmstrip();
    updateStatus();
    openPhoto(id);
  } catch (err) {
    console.error(err);
    toast(`${t('lib.photoFail')} ${pfailReason(err?.kind)}`, 4200);
  } finally {
    lib.opening = false;
  }
}

async function resolveLibraryPhoto(id) {
  const map = libmap[id];
  if (!map) return null;
  if (!lib.loaded) await loadFoldersIntoLib();
  const root = lib.folders.find((f) => f.id === map.fid);
  if (!root || (await permissionState(root.handle, 'read')) !== 'granted') return null;
  try {
    const segs = map.path.split('/');
    let dir = root.handle;
    for (const seg of segs.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
    const handle = await dir.getFileHandle(segs[segs.length - 1]);
    const file = await handle.getFile();
    const rec = await importFile(file, { keepOriginal: false, handle, dir, path: map.path });
    rec.meta.id = id;
    rec.meta.file = map.path;
    rec.meta.project = false;
    rec.meta.srcName = root.name;
    const p = hydrateLocal(rec);
    p.handle = handle;
    p.dir = dir;
    p.size = file.size;
    await applySidecarEdit(dir, file.name, id);
    return p;
  } catch (err) {
    console.warn('Could not reopen library photo', err);
    return null;
  }
}

async function registerLibraryFolder(handle, name) {
  let rec = lib.folders.find((f) => f.name === name);
  if (rec && rec.handle?.isSameEntry) {
    try {
      if (!(await rec.handle.isSameEntry(handle))) rec = null;
    } catch {
      rec = null;
    }
  }
  if (!rec) {
    rec = { id: `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, name, handle, addedAt: Date.now() };
    lib.folders.push(rec);
  } else {
    rec.handle = handle;
    rec.addedAt = Date.now();
  }
  try {
    await putFolder({ id: rec.id, name: rec.name, handle: rec.handle, addedAt: rec.addedAt });
  } catch (err) {
    console.warn('Folder registration not stored', err);
  }
  lib.loaded = true;
  lib.folders.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  lib.counts.delete(rec.id);
  if (lib.covers.has(rec.id)) {
    URL.revokeObjectURL(lib.covers.get(rec.id));
    lib.covers.delete(rec.id);
  }
  lib.coverPending.delete(rec.id);
  return rec;
}

async function importFolderToLibrary() {
  if (!canUseFs()) {
    toast(t('lib.unsupported'), 4200);
    return;
  }
  let handle = null;
  try {
    handle = await window.showDirectoryPicker({ id: 'joy-library', mode: 'read' });
  } catch (err) {
    if (err?.name !== 'AbortError') console.warn(err);
    return;
  }
  if (!(await ensurePermission(handle, 'read'))) {
    toast(t('lib.denied'), 3000);
    return;
  }
  const rec = await registerLibraryFolder(handle, handle.name || 'Folder');
  toast(t('lib.added', { name: rec.name }), 2400);
  lib.sel.clear();
  lib.stack = [];
  libCollection = 'folders';
  saveLibCollection();
  renderLibrary();
  flashLibraryCard(`[data-fid="${CSS.escape(rec.id)}"]`);
}

async function createLibraryFolder() {
  if (!canUseFs()) {
    toast(t('lib.unsupported'), 4200);
    return;
  }
  let parent = null;
  try {
    parent = await window.showDirectoryPicker({ id: 'joy-newfolder', mode: 'readwrite' });
  } catch (err) {
    if (err?.name !== 'AbortError') toast(t('lib.createFail'), 3200);
    return;
  }
  if (!(await ensurePermission(parent, 'readwrite'))) {
    toast(t('lib.denied'), 3000);
    return;
  }
  openModal(`<h3>${t('lib.newTitle')}</h3>
    <p class="mnote">${t('lib.newNote')}</p>
    <div class="fin-row"><input id="nf-name" class="fin-name" value="${esc(t('lib.newTitle'))}" spellcheck="false" aria-label="${t('lib.newTitle')}"></div>
    <div class="fin-actions">
      <button class="tbtn" id="nf-cancel">${t('lib.cancel')}</button>
      <button class="tbtn primary" id="nf-go">${t('lib.new')}</button>
    </div>`);
  $('#nf-cancel').onclick = closeModal;
  $('#nf-go').onclick = async () => {
    const name = safeFolderName($('#nf-name').value);
    if (!name) return;
    try {
      const handle = await parent.getDirectoryHandle(name, { create: true });
      await registerLibraryFolder(handle, name);
      closeModal();
      toast(t('lib.created', { name }), 2400);
      lib.sel.clear();
      lib.stack = [];
      libCollection = 'folders';
      saveLibCollection();
      renderLibrary();
      const made = lib.folders.find((f) => f.name === name);
      if (made) flashLibraryCard(`[data-fid="${CSS.escape(made.id)}"]`);
    } catch (err) {
      console.error(err);
      toast(t('lib.createFail'), 3200);
    }
  };
}

function openFolderMenu(id) {
  const f = lib.folders.find((x) => x.id === id);
  if (!f) return;
  openModal(`<h3>${esc(f.name)}</h3>
    <div class="mrow">
      <button class="tbtn" id="fm-open">${t('lib.open')}</button>
      <button class="tbtn" id="fm-cover">${t('lib.coverTitle')}</button>
      <button class="tbtn" id="fm-rename">${t('lib.rename')}</button>
      <button class="tbtn" id="fm-forget">${t('lib.forget')}</button>
      <button class="tbtn" id="fm-cancel">${t('lib.cancel')}</button>
    </div>`);
  $('#fm-cancel').onclick = closeModal;
  $('#fm-open').onclick = () => { closeModal(); openRegisteredFolder(id); };
  $('#fm-cover').onclick = () => { closeModal(); openCoverPicker(f); };
  $('#fm-rename').onclick = () => renameFolderDialog(f);
  $('#fm-forget').onclick = () => forgetFolderDialog(f);
}

function renameFolderDialog(f) {
  openModal(`<h3>${t('lib.rename')}</h3>
    <p class="mnote">${t('lib.renameNote')}</p>
    <div class="fin-row"><input id="fr-name" class="fin-name" value="${esc(f.name)}" spellcheck="false" aria-label="${t('lib.rename')}"></div>
    <div class="fin-actions">
      <button class="tbtn" id="fr-cancel">${t('lib.cancel')}</button>
      <button class="tbtn primary" id="fr-go">${t('lib.renameGo')}</button>
    </div>`);
  $('#fr-cancel').onclick = closeModal;
  $('#fr-go').onclick = async () => {
    const name = $('#fr-name').value.trim().slice(0, 80);
    if (!name) return;
    f.name = name;
    try { await putFolder({ id: f.id, name: f.name, handle: f.handle, addedAt: f.addedAt }); } catch { /* ignore */ }
    closeModal();
    lib.folders.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
    renderLibrary();
  };
}

function forgetFolderDialog(f) {
  openModal(`<h3>${esc(f.name)}</h3>
    <p class="mnote">${t('lib.forgetNote')}</p>
    <div class="fin-actions">
      <button class="tbtn" id="ff-cancel">${t('lib.cancel')}</button>
      <button class="tbtn primary" id="ff-go">${t('lib.forgetGo')}</button>
    </div>`);
  $('#ff-cancel').onclick = closeModal;
  $('#ff-go').onclick = async () => {
    try { await removeFolderLocal(f.id); } catch { /* ignore */ }
    lib.folders = lib.folders.filter((x) => x.id !== f.id);
    lib.counts.delete(f.id);
    if (lib.covers.has(f.id)) {
      URL.revokeObjectURL(lib.covers.get(f.id));
      lib.covers.delete(f.id);
    }
    closeModal();
    toast(t('lib.forgot'), 2200);
    renderLibrary();
  };
}

async function updateCacheLabel() {
  const est = await storageEstimate();
  els.libCache.textContent = est.usage ? `${t('lib.cache')} · ${fmtBytes(est.usage)}` : t('lib.cache');
}

async function openCacheDialog() {
  const est = await storageEstimate();
  const imported = photos.filter((p) => p.local).length;
  openModal(`<h3>${t('lib.cacheTitle')}</h3>
    <p class="mnote">${t('lib.cacheNote')}</p>
    <p class="mnote">${t('lib.usage', { size: fmtBytes(est.usage) })} · ${t('lib.importedN', { n: imported })}</p>
    <div class="fin-actions">
      <button class="tbtn" id="cc-cancel">${t('lib.cancel')}</button>
      <button class="tbtn primary" id="cc-go" ${imported ? '' : 'disabled'}>${t('lib.clear')}</button>
    </div>`);
  $('#cc-cancel').onclick = closeModal;
  $('#cc-go').onclick = async () => {
    $('#cc-go').disabled = true;
    await clearProjectCache();
    closeModal();
  };
}

async function clearProjectCache() {
  for (const p of photos) {
    if (!p.local) continue;
    for (const url of [p.preview, p.thumb, p.large, p.originalUrl]) {
      if (url) URL.revokeObjectURL(url);
    }
  }
  photos = photos.filter((p) => !p.local);
  cull.stages = [new Set()];
  cull.round = 0;
  cull.cursor = 0;
  cull.pin = [];
  cull.pinMode = false;
  persistCull();
  try {
    await clearPhotos();
    await clearThumbs();
  } catch { /* disposable anyway */ }
  clearLibUrls();
  lib.queue = [];
  lib.thumbs.clear();
  lib.covers.clear();
  lib.counts.clear();
  lib.coverPending.clear();
  resort();
  renderStages();
  renderGrid();
  updateToolbar();
  updateStatus();
  buildFilmstrip();
  updateEditTab();
  updateCacheLabel();
  toast(t('lib.cleared'), 2400);
  if (state.view === 'edit' && !photoById(state.current)) location.hash = '#/cull';
}

/* --------------------------------------------------------------- finalize */
async function openFinalize() {
  if (finalize.busy) return;
  const all = photos.filter((p) => p.handle && p.dir && p.originalName && !p.moved);
  if (!all.length) {
    openModal(`<h3>${t('fin.title')}</h3>
      <p class="mnote">${t('fin.noProject')}</p>
      <div class="fin-actions"><button class="tbtn" id="m-close">${t('fin.close')}</button></div>`);
    $('#m-close').onclick = closeModal;
    return;
  }
  if (!(await ensurePermission(all[0].dir, 'read'))) {
    toast(t('lib.needPerm'), 3200);
    return;
  }
  const pickedIds = new Set();
  for (const stage of cull.stages) for (const id of stage) pickedIds.add(id);
  const picked = all.filter((p) => pickedIds.has(p.id));
  const rejected = all.filter((p) => !pickedIds.has(p.id));
  finalize.abort = false;
  finalize.dest = null;
  const srcName = all.find((p) => p.srcName)?.srcName || 'Project';
  finalize.destName = safeFolderName(`${srcName}_Selected`);
  const pickedSize = picked.reduce((sum, p) => sum + (p.size || 0), 0);
  const rejectedSize = rejected.reduce((sum, p) => sum + (p.size || 0), 0);
  const unmovable = photos.filter((p) => p.local && !p.handle).length;
  const canFs = canUseFs();
  openModal(`<h3>${t('fin.title')}</h3>
    <div class="fin-stats">
      <div class="fin-stat"><b>${all.length}</b><span>${t('fin.imported')}</span></div>
      <div class="fin-stat"><b>${picked.length}</b><span>${t('fin.picked')}</span></div>
      <div class="fin-stat"><b>${rejected.length}</b><span>${t('fin.rejected')}</span></div>
      <div class="fin-stat"><b>${esc(fmtBytes(rejectedSize))}</b><span>${t('fin.freed')}</span></div>
    </div>
    <div class="fin-summary">
      <h4>${t('fin.what')}</h4>
      <p class="fin-keep">${esc(t('fin.keepLine', { n: picked.length }))}</p>
      <p class="fin-remove">${rejected.length ? esc(t('fin.removeLine', { n: rejected.length })) : esc(t('fin.removeNone'))}</p>
    </div>
    ${unmovable ? `<p class="mnote">${esc(t('fin.unmovable', { n: unmovable }))}</p>` : ''}
    <div class="fin-sec">
      <h4>${t('fin.dest')}<span>${esc(fmtBytes(pickedSize))} ${t('fin.retained')}</span></h4>
      <div class="fin-row">
        <input class="fin-name" id="f-name" value="${esc(finalize.destName)}" spellcheck="false" aria-label="${t('fin.destName')}">
        <button class="tbtn" id="f-pick" ${canFs ? '' : 'disabled'}>${t('fin.destPick')}</button>
      </div>
      <p class="mnote" id="f-loc">${canFs ? t('fin.destNote') : t('lib.unsupported')}</p>
    </div>
    ${rejected.length ? `<div class="fin-sec">
      <h4>${t('fin.rejects')}<span>${rejected.length} · ${esc(fmtBytes(rejectedSize))}</span></h4>
      <label class="fin-opt"><input type="radio" name="f-mode" value="leave" checked> <span>${t('fin.leave')}</span></label>
      <label class="fin-opt"><input type="radio" name="f-mode" value="delete"> <span>${t('fin.delete')}</span></label>
      <div class="fin-danger" id="f-del" hidden>
        <div id="f-del-warn"></div>
        <input id="f-confirm" placeholder="${esc(t('fin.confirmPh'))}" autocomplete="off" spellcheck="false">
      </div>
    </div>` : ''}
    <div class="fin-prog" id="f-prog" hidden>
      <progress id="f-bar" max="1" value="0"></progress>
      <div class="ptext"><span id="f-ptext"></span><span id="f-pcount"></span></div>
    </div>
    <div class="fin-actions">
      <span class="mnote" style="margin:0 auto 0 0;max-width:250px">${t('fin.noteCrash')}</span>
      <button class="tbtn" id="f-cancel">${t('fin.cancel')}</button>
      <button class="tbtn primary" id="f-go" disabled>${t('fin.go')}</button>
    </div>`);

  const go = $('#f-go');
  const confirmInput = $('#f-confirm');
  const warn = $('#f-del-warn');
  const modeNow = () => document.querySelector('input[name="f-mode"]:checked')?.value || 'leave';
  const updateGo = () => {
    const name = $('#f-name').value.trim();
    const mode = modeNow();
    const confirmed = mode === 'leave' || (confirmInput?.value || '') === 'DELETE';
    go.disabled = !(canFs && finalize.dest && name && picked.length && confirmed);
  };
  $('#f-name').addEventListener('input', updateGo);
  for (const radio of document.querySelectorAll('input[name="f-mode"]')) {
    radio.addEventListener('change', () => {
      const isDelete = modeNow() === 'delete';
      $('#f-del').hidden = !isDelete;
      if (isDelete && warn) {
        warn.textContent = tN('fin.deleteWarn', rejected.length, {
          size: fmtBytes(rejectedSize),
          folder: srcName,
        });
      }
      updateGo();
    });
  }
  if (confirmInput) {
    confirmInput.addEventListener('input', () => {
      confirmInput.value = confirmInput.value.toUpperCase();
      updateGo();
    });
  }
  $('#f-pick').onclick = async () => {
    try {
      const parent = await window.showDirectoryPicker({
        id: 'joy-finalize',
        mode: 'readwrite',
        startIn: all[0].dir,
      });
      if (!(await ensurePermission(parent, 'readwrite'))) {
        toast(t('lib.denied'), 3000);
        return;
      }
      finalize.dest = parent;
      $('#f-loc').textContent = t('fin.destPicked', { name: parent.name });
      updateGo();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error(err);
        toast(t('fin.destMissing'), 3200);
      }
    }
  };
  $('#f-cancel').onclick = closeModal;
  go.onclick = async () => {
    if (finalize.busy) return;
    const destName = safeFolderName($('#f-name').value);
    if (!destName || !finalize.dest) return;
    if (!picked.length) { toast(t('fin.noPicks'), 2800); return; }
    const mode = modeNow();
    if (mode === 'delete' && (confirmInput?.value || '') !== 'DELETE') {
      toast(t('fin.needConfirm'), 3000);
      return;
    }
    finalize.busy = true;
    go.disabled = true;
    $('#f-name').disabled = true;
    $('#f-pick').disabled = true;
    const cancelBtn = $('#f-cancel');
    cancelBtn.textContent = t('fin.stop');
    cancelBtn.onclick = () => {
      finalize.abort = true;
      cancelBtn.disabled = true;
    };
    $('#f-prog').hidden = false;
    const bar = $('#f-bar');
    const ptext = $('#f-ptext');
    const pcount = $('#f-pcount');
    const step = ({ phase, n, total, name }) => {
      bar.max = total;
      bar.value = n;
      ptext.textContent = phase === 'delete' ? t('fin.deleting', { n, total }) : t('fin.working', { n, total });
      pcount.textContent = name || '';
    };
    try {
      const rec = await runFinalize(
        { destParent: finalize.dest, destName, picked, rejected, mode, abort: () => finalize.abort },
        step,
      );
      if (rec.delIds.length) {
        const gone = new Set(rec.delIds);
        for (const stage of cull.stages) for (const id of gone) stage.delete(id);
        photos = photos.filter((p) => !gone.has(p.id));
        persistCull();
        resort();
        renderStages();
        renderGrid();
        updateStatus();
      }
      renderFinalizeReport(rec, destName);
      toast(t('fin.moved', { n: rec.ok, name: destName }), 3200);
    } catch (err) {
      console.error(err);
      $('#f-prog').hidden = true;
      toast(t('fin.fail', { msg: err?.message || String(err) }), 5000);
    } finally {
      finalize.busy = false;
      finalize.abort = false;
    }
  };
}

async function chooseDestName(destDir, used, srcFile) {
  const { stem, ext } = splitName(srcFile.name);
  for (let n = 1; n <= 500; n++) {
    const name = n === 1 ? srcFile.name : `${stem}-${n}${ext}`;
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return { name, resumed: false };
    }
    try {
      const existing = await (await destDir.getFileHandle(name)).getFile();
      if (existing.size === srcFile.size) return { name, resumed: true };
    } catch { /* name free again */ }
  }
  throw new Error('duplicate names');
}

async function sidecarForPhoto(p, destDir, srcName, destName) {
  const sc = await findSidecar(p.dir, srcName);
  const sideName = `${destName.replace(/\.[^.]+$/, '')}.xmp`;
  let blob = null;
  if (sc) {
    blob = await sc.handle.getFile();
  } else {
    const edit = edits[p.id];
    if (edit && developSignature(edit) !== developSignature(DEFAULTS)) {
      blob = new Blob([buildPresetXmp(edit)], { type: 'application/rdf+xml' });
    }
  }
  if (!blob) return { wrote: false, src: sc };
  await writeFile(destDir, sideName, blob);
  const copy = await (await destDir.getFileHandle(sideName)).getFile();
  if (copy.size !== blob.size) throw new Error(t('fin.badVerify'));
  return { wrote: true, src: sc };
}

async function runFinalize(cfg, onStep) {
  const destDir = await cfg.destParent.getDirectoryHandle(cfg.destName, { create: true });
  const used = new Set();
  for await (const name of destDir.keys()) used.add(name.toLowerCase());
  const res = {
    ok: 0, failed: [], renamed: [], resumed: 0, srcKept: [], skipped: 0,
    deleted: 0, delFailed: [], delIds: [], sidecars: 0, folder: null,
    destName: cfg.destName, aborted: false,
  };
  let done = 0;
  for (const p of cfg.picked) {
    if (cfg.abort()) {
      res.skipped = cfg.picked.length - done;
      break;
    }
    done += 1;
    const srcName = p.originalName || baseName(p);
    onStep({ phase: 'copy', n: done, total: cfg.picked.length, name: srcName });
    try {
      const srcFile = await p.handle.getFile();
      const choice = await chooseDestName(destDir, used, srcFile);
      if (choice.resumed) {
        const copy = await (await destDir.getFileHandle(choice.name)).getFile();
        if (!(await verifyCopy(srcFile, copy))) throw new Error(t('fin.badVerify'));
        res.resumed += 1;
      } else {
        const out = await destDir.getFileHandle(choice.name, { create: true });
        const writable = await out.createWritable();
        await srcFile.stream().pipeTo(writable);
        const copy = await out.getFile();
        if (!(await verifyCopy(srcFile, copy))) {
          try { await destDir.removeEntry(choice.name); } catch { /* best effort */ }
          throw new Error(t('fin.badVerify'));
        }
      }
      const side = await sidecarForPhoto(p, destDir, srcName, choice.name);
      if (side.wrote) res.sidecars += 1;
      let removed = true;
      try {
        await p.dir.removeEntry(srcName);
      } catch (err) {
        console.warn('Source not removed', srcName, err);
        removed = false;
      }
      if (!removed) res.srcKept.push(choice.name);
      if (removed && side.src) {
        try { await p.dir.removeEntry(side.src.name); } catch { /* leave the sidecar */ }
      }
      if (choice.name !== srcName) res.renamed.push(`${srcName} → ${choice.name}`);
      res.ok += 1;
      p.moved = true;
      p.originalName = choice.name;
      p.file = choice.name;
      p.title = choice.name.replace(/\.[^.]+$/, '');
      p.dir = destDir;
      try { p.handle = await destDir.getFileHandle(choice.name); } catch { /* keep old handle */ }
    } catch (err) {
      console.warn('Finalize failed', srcName, err);
      res.failed.push({ name: srcName, msg: err?.message || String(err) });
    }
  }
  if (cfg.mode === 'delete' && cfg.rejected.length && !cfg.abort()) {
    let n = 0;
    for (const p of cfg.rejected) {
      if (cfg.abort()) break;
      n += 1;
      const srcName = p.originalName || baseName(p);
      onStep({ phase: 'delete', n, total: cfg.rejected.length, name: srcName });
      try {
        const sc = await findSidecar(p.dir, srcName);
        await p.dir.removeEntry(srcName);
        if (sc) { try { await p.dir.removeEntry(sc.name); } catch { /* leave it */ } }
        res.deleted += 1;
        res.delIds.push(p.id);
      } catch (err) {
        res.delFailed.push({ name: srcName, msg: err?.message || String(err) });
      }
    }
  }
  res.aborted = cfg.abort();
  res.folder = await registerLibraryFolder(destDir, cfg.destName);
  return res;
}

function renderFinalizeReport(res, destName) {
  const fails = [...res.failed, ...res.delFailed];
  const lines = [];
  lines.push(`<div class="fin-stat"><b>${res.ok}</b><span>${t('fin.picked')}</span></div>`);
  lines.push(`<div class="fin-stat"><b>${res.failed.length}</b><span>${t('fin.shortFail')}</span></div>`);
  lines.push(`<div class="fin-stat"><b>${res.deleted}</b><span>${t('fin.shortDeleted')}</span></div>`);
  lines.push(`<div class="fin-stat"><b>${res.renamed.length}</b><span>${t('fin.shortRenamed')}</span></div>`);
  const notes = [];
  if (res.resumed) notes.push(tN('fin.resumed', res.resumed));
  if (res.renamed.length) notes.push(tN('fin.renamed', res.renamed.length));
  if (res.srcKept.length) notes.push(tN('fin.srcKept', res.srcKept.length));
  if (res.deleted) notes.push(tN('fin.deleted', res.deleted));
  if (res.sidecars) notes.push(t('fin.sidecars'));
  if (res.aborted) notes.push(t('fin.stopped') || '');
  const failList = fails.length
    ? `<div class="fin-report"><h4>${t('fin.failList')}</h4><ul>${fails.slice(0, 30).map((f) =>
      `<li class="bad">${esc(f.name)} — ${esc(f.msg)}</li>`).join('')}</ul>${fails.length > 30 ? `<p class="fin-more">+${fails.length - 30}</p>` : ''}</div>`
    : '';
  openModal(`<h3>${t('fin.done')}</h3>
    <p class="mnote">${esc(t('fin.report', { ok: res.ok, fail: res.failed.length, skip: res.skipped }))} · “${esc(destName)}”</p>
    <div class="fin-stats">${lines.join('')}</div>
    ${notes.filter(Boolean).map((n) => `<p class="mnote">${esc(n)}</p>`).join('')}
    ${failList}
    <div class="fin-actions">
      <button class="tbtn" id="fr-close">${t('fin.close')}</button>
      <button class="tbtn primary" id="fr-open">${t('fin.openLib')}</button>
    </div>`);
  $('#fr-close').onclick = closeModal;
  $('#fr-open').onclick = () => {
    closeModal();
    const fid = res.folder?.id;
    lib.stack = [];
    location.hash = '#/library';
    showLibrary();
    if (fid) openRegisteredFolder(fid);
  };
}

/* --------------------------------------------------------- presets/XMP */
const PP_STORE = 'joy.presets.v2';
const PP_UI_KEY = 'joy.presetsUI.v1';
const PP_ROW = 30;
const PP_SRC_LABEL = { builtin: 'pp.builtin', xmp: 'pp.imported', user: 'pp.user' };
const PP_GROUPS = [
  { key: 'wb', label: 'pp.g.wb' },
  { key: 'light', label: 'pp.g.light' },
  { key: 'curve', label: 'pp.g.curve' },
  { key: 'color', label: 'pp.g.color' },
  { key: 'effects', label: 'pp.g.effects' },
  { key: 'hsl', label: 'pp.g.hsl' },
  { key: 'grading', label: 'pp.g.grading' },
  { key: 'detail', label: 'pp.g.detail' },
  { key: 'optics', label: 'pp.g.optics' },
  { key: 'crop', label: 'pp.g.crop' },
  { key: 'geometry', label: 'pp.g.geometry' },
];
const PP_GROUP_NUM = {
  wb: ['temp', 'tint'],
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['vibrance', 'saturation', 'bw'],
  effects: ['vignette', 'grain', ...EFFECT_KEYS],
  detail: DETAIL_KEYS,
  optics: [...OPTICS_KEYS, 'lensCorr'],
  geometry: [...GEOMETRY_KEYS, 'flipH', 'flipV'],
};

const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

const sameEdit = (a, b) => JSON.stringify(normalizeEdit(a)) === JSON.stringify(normalizeEdit(b));

const presetUI = Object.assign(
  { collapsed: false, cat: '__all', src: '__all', q: '', intensity: 100 },
  readStore(PP_UI_KEY, {}),
);

let ppIds = [];
let ppHover = null;
let ppMenu = null;
let ppMenuOff = null;
let ppScrollRaf = 0;
let ppSearchTimer = 0;

function loadPresetLib() {
  const lib = { categories: [], presets: [], recent: [] };
  const raw = readStore(PP_STORE, null);
  if (raw && Array.isArray(raw.presets)) {
    lib.categories = (raw.categories || [])
      .filter((c) => c && c.id && c.name)
      .map((c) => ({ id: String(c.id), name: String(c.name), parent: c.parent || null }));
    const ids = new Set(lib.categories.map((c) => c.id));
    for (const c of lib.categories) if (c.parent && !ids.has(c.parent)) c.parent = null;
    lib.presets = raw.presets
      .filter((p) => p && p.id && p.name && p.adj)
      .map((p) => ({
        id: String(p.id),
        name: String(p.name),
        adj: p.adj,
        groups: Array.isArray(p.groups) ? p.groups : null,
        source: ['builtin', 'xmp', 'user'].includes(p.source) ? p.source : 'user',
        category: p.category && ids.has(p.category) ? p.category : null,
        favorite: !!p.favorite,
        created: Number(p.created) || 0,
      }));
    lib.recent = (raw.recent || []).filter((id) => lib.presets.some((p) => p.id === id)).slice(0, 40);
  } else {
    for (const p of readStore('joy.presets.v1', [])) {
      if (!p || !p.name || !p.adj) continue;
      lib.presets.push({
        id: p.id || uid('xmp'), name: String(p.name), adj: p.adj, groups: null,
        source: 'xmp', category: null, favorite: false, created: Date.now(),
      });
    }
  }
  for (const b of BUILTIN_PRESETS) {
    const hit = lib.presets.find((p) => p.id === b.id);
    if (hit) { hit.source = 'builtin'; hit.name = b.name; }
    else lib.presets.push({
      id: b.id, name: b.name,
      adj: b.grading ? { ...b.adj, grading: b.grading } : b.adj,
      groups: null,
      source: 'builtin', category: null, favorite: false, created: 0,
    });
  }
  return lib;
}

const presetLib = loadPresetLib();

function savePresetLib() {
  try {
    localStorage.setItem(PP_STORE, JSON.stringify(presetLib));
  } catch {
    /* private mode */
  }
  try {
    localStorage.setItem('joy.presets.v1', JSON.stringify(
      presetLib.presets.filter((p) => p.source === 'xmp')
        .map((p) => ({ id: p.id, name: p.name, adj: p.adj, xmp: true })),
    ));
  } catch {
    /* private mode */
  }
  cloud?.scheduleSync();
}

function savePresetUI() {
  try {
    localStorage.setItem(PP_UI_KEY, JSON.stringify(presetUI));
  } catch {
    /* private mode */
  }
}

const presetById = (id) => presetLib.presets.find((p) => p.id === id);

/* ------------------------------------------- optional cloud account (v49)
   Supabase auth + PostgREST + private storage, consent-gated. Local data is
   the source of truth; the cloud only mirrors small metadata that the user
   explicitly chooses to sync. */
function cloudPrefsSnapshot() {
  return {
    theme: currentTheme(),
    name: wsNameStored(),
    lang: getLang(),
  };
}

function applyCloudPrefs(v) {
  if (!v || typeof v !== 'object') return;
  if (THEMES.includes(v.theme)) applyTheme(v.theme);
  if (typeof v.name === 'string') setWsName(v.name, { persist: true });
  if ((v.lang === 'fr' || v.lang === 'en') && v.lang !== getLang()) {
    setLang(v.lang);
    refreshLanguage();
  }
}

function mergeCloudEdits(v) {
  if (!v || typeof v !== 'object') return;
  let added = 0;
  for (const [id, adj] of Object.entries(v)) {
    if (!adj || typeof adj !== 'object' || id in edits) continue;
    edits[id] = adj;
    added += 1;
  }
  if (added) saveStore();
  if (added && state.view === 'library') renderLibrary();
}

function cloudPresetsSnapshot() {
  return {
    categories: presetLib.categories.map((c) => ({ id: c.id, name: c.name, parent: c.parent || null })),
    presets: presetLib.presets.filter((p) => p.source !== 'builtin').map((p) => ({
      id: p.id, name: p.name, adj: p.adj, groups: p.groups, source: p.source,
      category: p.category, favorite: p.favorite, created: p.created,
    })),
    recent: presetLib.recent.slice(0, 40),
  };
}

function mergeCloudPresets(v) {
  if (!v || typeof v !== 'object') return;
  let changed = false;
  for (const c of Array.isArray(v.categories) ? v.categories : []) {
    if (!c?.id || !c?.name || presetLib.categories.some((x) => x.id === String(c.id))) continue;
    presetLib.categories.push({ id: String(c.id), name: String(c.name), parent: c.parent || null });
    changed = true;
  }
  for (const p of Array.isArray(v.presets) ? v.presets : []) {
    if (!p?.id || !p?.name || !p?.adj || presetLib.presets.some((x) => x.id === String(p.id))) continue;
    presetLib.presets.push({
      id: String(p.id), name: String(p.name), adj: p.adj,
      groups: Array.isArray(p.groups) ? p.groups : null,
      source: ['xmp', 'user'].includes(p.source) ? p.source : 'user',
      category: p.category || null, favorite: !!p.favorite, created: Number(p.created) || Date.now(),
    });
    changed = true;
  }
  for (const id of Array.isArray(v.recent) ? v.recent : []) {
    if (!presetLib.presets.some((p) => p.id === id) || presetLib.recent.includes(id)) continue;
    presetLib.recent.unshift(id);
    changed = true;
  }
  presetLib.recent = presetLib.recent.slice(0, 40);
  if (changed) {
    savePresetLib();
    if (state.view === 'presets') renderPresetsView();
  }
}

async function cloudThumbs() {
  const out = [];
  for (const p of photos) {
    if (out.length >= 40) break;
    if (!p.local || !p.thumb) continue;
    try {
      const res = await fetch(p.thumb);
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob.type === 'image/jpeg' && blob.size) out.push({ id: p.id, blob });
    } catch { /* skip unreadable thumbnails */ }
  }
  return out;
}

cloud = new CloudAccount({
  read: (key) => (key === 'prefs' ? cloudPrefsSnapshot()
    : key === 'edits' ? edits
      : key === 'presets' ? cloudPresetsSnapshot() : null),
  apply: (key, value) => {
    if (key === 'prefs') applyCloudPrefs(value);
    else if (key === 'edits') mergeCloudEdits(value);
    else if (key === 'presets') mergeCloudPresets(value);
  },
  thumbs: cloudThumbs,
  onSync: (r) => {
    if (state.view === 'settings' && settingsSection === 'account') renderSettingsPane();
    if (r?.pulled?.length) toast(t('account.pulled'));
  },
});
try { window.__joyCloud = cloud; } catch { /* expose for diagnostics */ }

function adjFromGroups(edit, groups) {
  const adj = {};
  for (const key of groups) {
    if (PP_GROUP_NUM[key]) {
      for (const k of PP_GROUP_NUM[key]) adj[k] = BOOL_KEYS.has(k) ? !!edit[k] : edit[k];
    } else if (key === 'hsl') adj.hsl = JSON.parse(JSON.stringify(edit.hsl));
    else if (key === 'grading') adj.grading = JSON.parse(JSON.stringify(edit.grading));
    else if (key === 'curve') adj.curves = normCurves(edit.curves);
    else if (key === 'crop') adj.crop = { ...normCrop(edit.crop) };
  }
  return adj;
}

const mixN = (a, b, f) => (f >= 1 ? b : Math.round((a + (b - a) * f) * 100) / 100);
const mixInt = (a, b, f) => (f >= 1 ? b : Math.round(a + (b - a) * f));
function mixHue(a, b, f) {
  if (f >= 1) return b;
  const d = ((b - a + 540) % 360) - 180;
  return Math.round((a + d * f + 360) % 360);
}

function applyPresetValues(target, adj, intensity = 100, opts = {}) {
  if (!adj) return target;
  const f = clamp(intensity, 0, 100) / 100;
  if (!f) return target;
  for (const k of NUMERIC_KEYS) {
    if (Number.isFinite(adj[k])) target[k] = mixN(target[k], adj[k], f);
  }
  if (typeof adj.bw === 'boolean' && f >= 1) target.bw = adj.bw;
  if (typeof adj.flipH === 'boolean' && f >= 1) target.flipH = adj.flipH;
  if (typeof adj.flipV === 'boolean' && f >= 1) target.flipV = adj.flipV;
  if (typeof adj.lensCorr === 'boolean' && f >= 1) target.lensCorr = adj.lensCorr;
  if (adj.hsl) {
    for (const c of HSL_KEYS) {
      const v = adj.hsl[c];
      if (!v) continue;
      if (Number.isFinite(v.h)) target.hsl[c].h = mixInt(target.hsl[c].h, clamp(v.h, -100, 100), f);
      if (Number.isFinite(v.s)) target.hsl[c].s = mixInt(target.hsl[c].s, clamp(v.s, -100, 100), f);
      if (Number.isFinite(v.l)) target.hsl[c].l = mixInt(target.hsl[c].l, clamp(v.l, -100, 100), f);
    }
  }
  if (adj.grading) {
    const g = adj.grading;
    for (const name of GRADES) {
      const v = g[name];
      if (!v) continue;
      if (Number.isFinite(v.h)) target.grading[name].h = mixHue(target.grading[name].h, clamp(v.h, 0, 360), f);
      if (Number.isFinite(v.s)) target.grading[name].s = mixInt(target.grading[name].s, clamp(v.s, 0, 100), f);
      if (Number.isFinite(v.l)) target.grading[name].l = mixInt(target.grading[name].l, clamp(v.l, -100, 100), f);
    }
    if (Number.isFinite(g.blend)) target.grading.blend = mixInt(target.grading.blend, clamp(g.blend, 0, 100), f);
    if (Number.isFinite(g.balance)) target.grading.balance = mixInt(target.grading.balance, clamp(g.balance, -100, 100), f);
  }
  if (adj.curves && typeof adj.curves === 'object') {
    target.curves = blendCurves(target.curves, normCurves(adj.curves), f);
  } else if (Array.isArray(adj.curve)) {
    target.curves = blendCurves(target.curves, { rgb: adj.curve }, f);
  }
  if (adj.crop && f >= 1 && !opts.skipCrop) target.crop = normCrop(adj.crop);
  return target;
}

/* hover preview: render-only override, never touches edits/save/history */
function previewPreset(id, force = false) {
  if (!state.current || state.cropMode) return;
  const preset = presetById(id);
  if (!preset) return;
  if (!force && state.preview && state.preview.id === id && state.preview.intensity === presetUI.intensity) return;
  const base = normalizeEdit(JSON.parse(JSON.stringify(ensureEdit(state.current))));
  applyPresetValues(base, preset.adj, presetUI.intensity, { skipCrop: true });
  state.preview = { id, photo: state.current, intensity: presetUI.intensity, edit: base };
  markPreviewRow(id);
  scheduleRender();
}

function clearPreview(render = true) {
  ppHover = null;
  const had = !!state.preview;
  state.preview = null;
  markPreviewRow(null);
  if (had && render) scheduleRender();
}

function markPreviewRow(id) {
  if (!els.ppWin) return;
  for (const row of els.ppWin.querySelectorAll('.prow')) {
    row.classList.toggle('prev', row.dataset.id === id);
  }
}

function touchRecent(id) {
  presetLib.recent = [id, ...presetLib.recent.filter((x) => x !== id)].slice(0, 40);
  savePresetLib();
}

function usePreset(id) {
  const preset = presetById(id);
  if (!preset || !state.current) return;
  const before = cloneEdit(ensureEdit(state.current));
  applyPresetValues(ensureEdit(state.current), preset.adj, presetUI.intensity);
  state.lastPreset = id;
  state.preview = null;
  ppHover = null;
  touchRecent(id);
  commitHistory(state.current, `preset.${preset.name}`, before);
  syncPanel();
  scheduleRender();
  saveSoon();
  renderPresets();
  updateBatchButton();
  toast(t('toast.filter', { name: preset.name }));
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
  for (const id of set) {
    const before = cloneEdit(ensureEdit(id));
    applyPresetValues(edits[id], preset.adj, 100);
    commitHistory(id, `preset.${preset.name}`, before);
  }
  saveStore();
  if (state.current && set.has(state.current)) {
    syncPanel();
    scheduleRender();
  }
  renderPresets();
  toast(t('toast.applied', { name: preset.name, n: set.size }));
}

/* categories */
function categoryDescendants(id) {
  const set = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of presetLib.categories) {
      if (c.parent && set.has(c.parent) && !set.has(c.id)) { set.add(c.id); grew = true; }
    }
  }
  return set;
}

function catOptions(selected = null) {
  const out = [];
  const walk = (parent, depth) => {
    const kids = presetLib.categories
      .filter((c) => c.parent === parent)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const c of kids) {
      const pad = '&nbsp;&nbsp;'.repeat(depth);
      const mark = depth ? '↳ ' : '';
      out.push(`<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${pad}${mark}${esc(c.name)}</option>`);
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out.join('');
}

function categorySelectHTML(selected, noneLabel = null) {
  return `<option value=""${selected ? '' : ' selected'}>${esc(noneLabel || t('pp.uncat'))}</option>${catOptions(selected)}`;
}

function catName(id) {
  return presetLib.categories.find((c) => c.id === id)?.name || '';
}

/* list filtering + virtual window */
function computePresetIds() {
  const q = presetUI.q.trim().toLowerCase();
  let list = presetLib.presets;
  if (presetUI.cat === '__fav') list = list.filter((p) => p.favorite);
  else if (presetUI.cat === '__recent') list = presetLib.recent.map((id) => presetById(id)).filter(Boolean);
  else if (presetUI.cat === '__none') {
    const ids = new Set(presetLib.categories.map((c) => c.id));
    list = list.filter((p) => !p.category || !ids.has(p.category));
  } else if (presetUI.cat !== '__all') {
    const set = categoryDescendants(presetUI.cat);
    list = list.filter((p) => p.category && set.has(p.category));
  }
  if (presetUI.src !== '__all') list = list.filter((p) => p.source === presetUI.src);
  if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
  const sorted = presetUI.cat === '__recent'
    ? list
    : [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return sorted.map((p) => p.id);
}

function presetRow(p) {
  if (!p) return '';
  const on = state.lastPreset === p.id && state.current;
  const prev = state.preview?.id === p.id;
  const src = p.source === 'builtin' ? '' : `<span class="psrc">${esc(t(PP_SRC_LABEL[p.source]))}</span>`;
  return `<div class="prow${on ? ' on' : ''}${prev ? ' prev' : ''}" data-id="${esc(p.id)}">
    <button class="pstar${p.favorite ? ' fav' : ''}" data-fav aria-label="${t('pp.favToggle')}" title="${t('pp.favToggle')}">${p.favorite ? '★' : '☆'}</button>
    <button class="pname" title="${esc(p.name)}">${esc(p.name)}</button>
    ${src}
    <button class="pmore" data-menu aria-label="${t('pp.actions')}" title="${t('pp.actions')}">⋯</button>
  </div>`;
}

function renderPresetWindow() {
  if (!els.ppWin || !els.ppList) return;
  const h = els.ppList.clientHeight || 236;
  const start = Math.max(0, Math.floor(els.ppList.scrollTop / PP_ROW) - 4);
  const count = Math.ceil(h / PP_ROW) + 8;
  const slice = ppIds.slice(start, start + count);
  els.ppWin.style.transform = `translateY(${start * PP_ROW}px)`;
  els.ppWin.innerHTML = slice.map((id) => presetRow(presetById(id))).join('');
}

function refreshPresetList() {
  if (!els.ppWin) return;
  ppIds = computePresetIds();
  if (els.ppCount) els.ppCount.textContent = t('pp.count', { n: ppIds.length });
  if (els.ppSizer) els.ppSizer.style.height = `${ppIds.length * PP_ROW}px`;
  const maxTop = Math.max(0, ppIds.length * PP_ROW - els.ppList.clientHeight);
  if (els.ppList.scrollTop > maxTop) els.ppList.scrollTop = maxTop;
  if (els.ppEmpty) {
    els.ppEmpty.hidden = ppIds.length > 0;
    els.ppEmpty.textContent = presetLib.presets.length ? t('pp.emptyFilter') : t('pp.empty');
    els.ppList.style.height = ppIds.length ? '' : '34px';
  }
  if (state.preview && !ppIds.includes(state.preview.id)) clearPreview(false);
  renderPresetWindow();
  markPreviewRow(state.preview?.id || null);
  updateBatchButton();
}

function syncPresetChrome() {
  if (!els.ppCat) return;
  els.ppCat.innerHTML = [
    `<option value="__all">${t('pp.all')}</option>`,
    `<option value="__fav">${t('pp.favorite')}</option>`,
    `<option value="__recent">${t('pp.recent')}</option>`,
    `<option value="__none">${t('pp.uncat')}</option>`,
    presetLib.categories.length ? '<option value="__sep" disabled>────────</option>' : '',
    catOptions(null),
  ].join('');
  if (![...els.ppCat.options].some((o) => o.value === presetUI.cat)) presetUI.cat = '__all';
  els.ppCat.value = presetUI.cat;
  els.ppSrc.innerHTML = `<option value="__all">${t('pp.srcAll')}</option>
    <option value="builtin">${t('pp.builtin')}</option>
    <option value="xmp">${t('pp.imported')}</option>
    <option value="user">${t('pp.user')}</option>`;
  els.ppSrc.value = presetUI.src;
  els.ppSearch.value = presetUI.q;
  els.ppInt.value = presetUI.intensity;
  els.ppIntV.textContent = `${presetUI.intensity}%`;
  els.ppBody.hidden = !!presetUI.collapsed;
  els.ppToggle.setAttribute('aria-expanded', String(!presetUI.collapsed));
  els.ppToggle.classList.toggle('closed', !!presetUI.collapsed);
}

function renderPresets() {
  if (!els.ppWin) return;
  syncPresetChrome();
  refreshPresetList();
}

/* actions */
function uniquePresetName(base) {
  const taken = new Set(presetLib.presets.map((p) => p.name.toLowerCase()));
  let name = base;
  let n = 2;
  while (taken.has(name.toLowerCase())) name = `${base} ${n++}`;
  return name;
}

function toggleFavorite(id) {
  const p = presetById(id);
  if (!p) return;
  p.favorite = !p.favorite;
  savePresetLib();
  refreshPresetList();
  toast(p.favorite ? t('pp.favAdded', { name: p.name }) : t('pp.favRemoved', { name: p.name }));
}

function duplicatePreset(id) {
  const p = presetById(id);
  if (!p) return;
  const copy = {
    id: uid('u'),
    name: uniquePresetName(`${p.name} copy`),
    adj: JSON.parse(JSON.stringify(p.adj)),
    groups: p.groups ? [...p.groups] : null,
    source: 'user',
    category: p.category,
    favorite: false,
    created: Date.now(),
  };
  presetLib.presets.push(copy);
  savePresetLib();
  renderPresets();
  toast(t('pp.dupDone', { name: copy.name }));
}

function openRenamePreset(id) {
  const p = presetById(id);
  if (!p) return;
  openModal(`<h3>${t('pp.rename')}</h3>
    <div class="mrow"><label>${t('cp.name')}</label><input class="pp-namein" id="rn-name" maxlength="48" value="${esc(p.name)}" spellcheck="false"></div>
    <p class="mnote warn" id="rn-err" hidden></p>
    <div class="mrow right"><button class="tbtn primary" id="rn-go">${t('pp.save')}</button><button class="tbtn" id="rn-cancel">${t('pp.cancel')}</button></div>`);
  $('#rn-cancel').onclick = closeModal;
  $('#rn-go').onclick = () => {
    const name = $('#rn-name').value.trim().slice(0, 48);
    if (!name) return;
    if (presetLib.presets.some((q) => q.id !== id && q.name.toLowerCase() === name.toLowerCase())) {
      const err = $('#rn-err');
      err.hidden = false;
      err.textContent = t('pp.nameTaken');
      return;
    }
    p.name = name;
    savePresetLib();
    closeModal();
    renderPresets();
    toast(t('pp.renamed', { name }));
  };
  setTimeout(() => { $('#rn-name')?.focus(); $('#rn-name')?.select(); }, 30);
}

function openDeletePreset(id) {
  const p = presetById(id);
  if (!p) return;
  openModal(`<h3>${t('pp.deleteTitle')}</h3>
    <p class="mnote">${t('pp.deleteMsg', { name: esc(p.name) })}</p>
    <div class="mrow right"><button class="tbtn danger" id="dp-go">${t('pp.delete')}</button><button class="tbtn" id="dp-cancel">${t('pp.cancel')}</button></div>`);
  $('#dp-cancel').onclick = closeModal;
  $('#dp-go').onclick = () => {
    presetLib.presets = presetLib.presets.filter((q) => q.id !== id);
    presetLib.recent = presetLib.recent.filter((x) => x !== id);
    if (state.lastPreset === id) state.lastPreset = null;
    if (state.preview?.id === id) state.preview = null;
    savePresetLib();
    closeModal();
    renderPresets();
    scheduleRender();
    toast(t('pp.deleted', { name: p.name }));
  };
}

function openMovePreset(id) {
  const p = presetById(id);
  if (!p) return;
  openModal(`<h3>${t('pp.moveTitle')}</h3>
    <div class="mrow"><label>${t('pp.cat')}</label><select id="mv-cat">${categorySelectHTML(p.category)}</select></div>
    <div class="mrow right"><button class="tbtn primary" id="mv-go">${t('pp.move')}</button><button class="tbtn" id="mv-cancel">${t('pp.cancel')}</button></div>`);
  $('#mv-cancel').onclick = closeModal;
  $('#mv-go').onclick = () => {
    p.category = $('#mv-cat').value || null;
    savePresetLib();
    closeModal();
    renderPresets();
    toast(t('pp.moved', { name: p.name }));
  };
}

function openCreatePreset() {
  if (!state.current) return;
  const edit = ensureEdit(state.current);
  const startCat = presetUI.cat.startsWith('__') ? null : presetUI.cat;
  openModal(`<h3>${t('cp.title')}</h3>
    <div class="mrow"><label>${t('cp.name')}</label><input class="pp-namein" id="cp-name" maxlength="48" placeholder="${t('cp.namePh')}" spellcheck="false"></div>
    <div class="mrow"><label>${t('cp.cat')}</label><select id="cp-cat">${categorySelectHTML(startCat)}</select></div>
    <div class="pp-gh">${t('cp.groups')}<span class="pp-gh-actions"><button class="mini" id="cp-all">${t('cp.selectAll')}</button><button class="mini" id="cp-none">${t('cp.deselectAll')}</button></span></div>
    <div class="pp-groups">${PP_GROUPS.map((g) => `<label class="pp-g"><input type="checkbox" value="${g.key}" checked><span>${t(g.label)}</span></label>`).join('')}</div>
    <p class="mnote">${t('cp.note')}</p>
    <p class="mnote warn" id="cp-err" hidden></p>
    <div class="mrow right"><button class="tbtn primary" id="cp-go">${t('cp.save')}</button><button class="tbtn" id="cp-cancel">${t('pp.cancel')}</button></div>`);
  const boxes = () => [...document.querySelectorAll('.pp-groups input')];
  const showErr = (msg) => { const e = $('#cp-err'); e.hidden = false; e.textContent = msg; };
  $('#cp-all').onclick = () => boxes().forEach((b) => { b.checked = true; });
  $('#cp-none').onclick = () => boxes().forEach((b) => { b.checked = false; });
  $('#cp-cancel').onclick = closeModal;
  $('#cp-go').onclick = () => {
    const name = $('#cp-name').value.trim().slice(0, 48);
    const groups = boxes().filter((b) => b.checked).map((b) => b.value);
    if (!name) { showErr(t('cp.needName')); return; }
    if (!groups.length) { showErr(t('cp.needGroup')); return; }
    if (presetLib.presets.some((p) => p.name.toLowerCase() === name.toLowerCase())) { showErr(t('pp.nameTaken')); return; }
    const preset = {
      id: uid('u'),
      name,
      adj: adjFromGroups(edit, groups),
      groups,
      source: 'user',
      category: $('#cp-cat').value || null,
      favorite: false,
      created: Date.now(),
    };
    presetLib.presets.push(preset);
    savePresetLib();
    presetUI.cat = preset.category || '__none';
    presetUI.q = '';
    savePresetUI();
    closeModal();
    if (els.ppList) els.ppList.scrollTop = 0;
    renderPresets();
    toast(t('cp.saved', { name }));
  };
  setTimeout(() => $('#cp-name')?.focus(), 30);
}

/* category manager */
function openCategoryForm({ title, name = '', parent = null, onSave }) {
  openModal(`<h3>${esc(title)}</h3>
    <div class="mrow"><label>${t('cc.name')}</label><input class="pp-namein" id="cf-name" maxlength="40" value="${esc(name)}" spellcheck="false"></div>
    <div class="mrow"><label>${t('cc.parent')}</label><select id="cf-parent"><option value="">${t('cc.parentNone')}</option>${catOptions(parent)}</select></div>
    <p class="mnote warn" id="cf-err" hidden></p>
    <div class="mrow right"><button class="tbtn primary" id="cf-go">${t('pp.save')}</button><button class="tbtn" id="cf-cancel">${t('pp.cancel')}</button></div>`);
  $('#cf-cancel').onclick = () => openCategoryManager();
  $('#cf-go').onclick = () => {
    const name = $('#cf-name').value.trim().slice(0, 40);
    const parentId = $('#cf-parent').value || null;
    if (!name) return;
    const clash = presetLib.categories.some((c) =>
      c.parent === parentId && c.name.toLowerCase() === name.toLowerCase());
    if (clash) {
      const err = $('#cf-err');
      err.hidden = false;
      err.textContent = t('cc.nameTaken');
      return;
    }
    onSave(name, parentId);
  };
  setTimeout(() => $('#cf-name')?.focus(), 30);
}

function openCategoryManager() {
  closePresetMenu();
  const rows = [];
  const walk = (parent, depth) => {
    const kids = presetLib.categories
      .filter((c) => c.parent === parent)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const c of kids) {
      const count = presetLib.presets.filter((p) => p.category === c.id).length;
      rows.push(`<div class="cc-row" data-id="${esc(c.id)}" style="--d:${depth}">
        <span class="cc-name">${esc(c.name)}</span>
        <span class="cc-count">${count}</span>
        <button class="cc-act" data-cc="add" title="${t('cc.addChild')}">＋</button>
        <button class="cc-act" data-cc="rename" title="${t('cc.rename')}">✎</button>
        <button class="cc-act bad" data-cc="del" title="${t('cc.delete')}">✕</button>
      </div>`);
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  openModal(`<h3>${t('cc.title')}</h3>
    <div class="cc-new">
      <input class="pp-namein" id="cc-name" maxlength="40" placeholder="${t('cc.newPh')}" spellcheck="false">
      <select id="cc-parent"><option value="">${t('cc.parentNone')}</option>${catOptions(null)}</select>
      <button class="tbtn primary" id="cc-add">${t('cc.add')}</button>
    </div>
    <p class="mnote warn" id="cc-err" hidden></p>
    <div class="cc-list">${rows.join('') || `<p class="mnote">${t('cc.empty')}</p>`}</div>
    <p class="mnote">${t('cc.note')}</p>
    <div class="mrow right"><button class="tbtn" id="cc-close">${t('pp.close')}</button></div>`);
  const err = (msg) => { const e = $('#cc-err'); e.hidden = false; e.textContent = msg; };
  $('#cc-close').onclick = closeModal;
  $('#cc-add').onclick = () => {
    const name = $('#cc-name').value.trim().slice(0, 40);
    const parentId = $('#cc-parent').value || null;
    if (!name) return;
    if (presetLib.categories.some((c) => c.parent === parentId && c.name.toLowerCase() === name.toLowerCase())) {
      err(t('cc.nameTaken'));
      return;
    }
    presetLib.categories.push({ id: uid('cat'), name, parent: parentId });
    savePresetLib();
    renderPresets();
    openCategoryManager();
  };
  $('.cc-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cc]');
    if (!btn) return;
    const id = btn.closest('.cc-row').dataset.id;
    const cat = presetLib.categories.find((c) => c.id === id);
    if (!cat) return;
    if (btn.dataset.cc === 'add') {
      openCategoryForm({
        title: t('cc.addChild'),
        parent: id,
        onSave: (name, parentId) => {
          presetLib.categories.push({ id: uid('cat'), name, parent: parentId });
          savePresetLib();
          renderPresets();
          openCategoryManager();
        },
      });
    } else if (btn.dataset.cc === 'rename') {
      openCategoryForm({
        title: t('cc.rename'),
        name: cat.name,
        parent: cat.parent,
        onSave: (name, parentId) => {
          cat.name = name;
          const desc = categoryDescendants(cat.id);
          if (parentId && desc.has(parentId)) parentId = cat.parent;
          cat.parent = parentId === cat.id ? cat.parent : parentId;
          savePresetLib();
          renderPresets();
          openCategoryManager();
        },
      });
    } else if (btn.dataset.cc === 'del') {
      openCategoryDelete(cat);
    }
  });
}

function openCategoryDelete(cat) {
  const count = presetLib.presets.filter((p) => p.category === cat.id).length;
  const others = presetLib.categories.filter((c) => c.id !== cat.id);
  openModal(`<h3>${t('cc.deleteTitle')}</h3>
    <p class="mnote">${t('cc.deleteMsg', { name: esc(cat.name), n: count })}</p>
    <div class="mrow"><label>${t('cc.dest')}</label><select id="cd-dest"></select></div>
    <div class="mrow right"><button class="tbtn danger" id="cd-go">${t('pp.delete')}</button><button class="tbtn" id="cd-cancel">${t('pp.cancel')}</button></div>`);
  const destSel = $('#cd-dest');
  const walk = (parent, depth) => {
    for (const c of others.filter((x) => x.parent === parent).sort((a, b) => a.name.localeCompare(b.name))) {
      const pad = '&nbsp;&nbsp;'.repeat(depth);
      destSel.insertAdjacentHTML('beforeend', `<option value="${esc(c.id)}">${pad}${depth ? '↳ ' : ''}${esc(c.name)}</option>`);
      walk(c.id, depth + 1);
    }
  };
  destSel.innerHTML = `<option value="">${t('pp.uncat')}</option>`;
  walk(null, 0);
  $('#cd-cancel').onclick = () => openCategoryManager();
  $('#cd-go').onclick = () => {
    const dest = destSel.value || null;
    for (const p of presetLib.presets) if (p.category === cat.id) p.category = dest;
    for (const c of presetLib.categories) if (c.parent === cat.id) c.parent = cat.parent;
    presetLib.categories = presetLib.categories.filter((c) => c.id !== cat.id);
    if (presetUI.cat === cat.id) presetUI.cat = '__all';
    savePresetLib();
    savePresetUI();
    closeModal();
    renderPresets();
    openCategoryManager();
    toast(t('cc.deleted', { name: cat.name }));
  };
}

/* action menu */
function closePresetMenu() {
  if (ppMenu) ppMenu.remove();
  ppMenu = null;
  if (ppMenuOff) {
    ppMenuOff();
    ppMenuOff = null;
  }
}

function openPresetMenu(id, anchor) {
  closePresetMenu();
  const p = presetById(id);
  if (!p) return;
  clearPreview();
  const r = anchor.getBoundingClientRect();
  const builtin = p.source === 'builtin';
  const menu = document.createElement('div');
  menu.className = 'pmenu';
  menu.innerHTML = `<div class="pmenu-head">${esc(p.name)}<span>${esc(t(PP_SRC_LABEL[p.source]))}</span></div>
    <button data-act="apply">${t('pp.apply')}</button>
    <button data-act="fav">${p.favorite ? t('pp.unfav') : t('pp.fav')}</button>
    ${builtin ? '' : `<button data-act="rename">${t('pp.rename')}</button>`}
    <button data-act="dup">${t('pp.dup')}</button>
    <button data-act="move">${t('pp.move')}</button>
    ${builtin ? '' : `<button data-act="delete" class="bad">${t('pp.delete')}</button>`}`;
  document.body.append(menu);
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  const x = Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8);
  let y = r.bottom + 6;
  if (y + mh > window.innerHeight - 8) y = Math.max(8, r.top - mh - 6);
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  ppMenu = menu;
  const off = () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey);
  };
  ppMenuOff = off;
  const onDown = (e) => { if (!menu.contains(e.target)) closePresetMenu(); };
  const onKey = (e) => { if (e.key === 'Escape') closePresetMenu(); };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
  document.addEventListener('keydown', onKey);
  menu.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    closePresetMenu();
    if (act === 'apply') usePreset(id);
    else if (act === 'fav') toggleFavorite(id);
    else if (act === 'rename') openRenamePreset(id);
    else if (act === 'dup') duplicatePreset(id);
    else if (act === 'move') openMovePreset(id);
    else if (act === 'delete') openDeletePreset(id);
  });
}

let presetInput = null;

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
      const preset = {
        id: uid('xmp'),
        name: uniquePresetName(name),
        adj,
        groups: null,
        source: 'xmp',
        category: null,
        favorite: false,
        created: Date.now(),
      };
      presetLib.presets.push(preset);
      savePresetLib();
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
const MIX_HUE = {
  red: 0, orange: 30, yellow: 52, green: 120, aqua: 180, blue: 215, purple: 265, magenta: 320,
};

const PANEL_UI_KEY = 'joy.panelUI.v1';
const panelUI = Object.assign({}, readStore(PANEL_UI_KEY, {}));
const GROUP_LEARN = { light: 1, color: 1, effects: 1, creative: 1, detail: 1, optics: 1, mixer: 1, grading: 1, curve: 1 };
const ADV_GROUPS = new Set(['creative', 'detail', 'optics', 'mixer', 'grading', 'curve']);

function savePanelUI() {
  try {
    localStorage.setItem(PANEL_UI_KEY, JSON.stringify(panelUI));
  } catch {
    /* private mode */
  }
}

function makePanelGroup(key, title, headExtra = '') {
  const el = document.createElement('div');
  const collapsed = !!panelUI[key];
  el.className = `group${collapsed ? ' collapsed' : ''}`;
  if (ADV_GROUPS.has(key)) el.dataset.adv = '1';
  el.innerHTML = `<div class="grp-head">
      <button class="grp-toggle${collapsed ? ' closed' : ''}" aria-expanded="${!collapsed}">
        <span class="pp-chev" aria-hidden="true"></span><span class="grp-title">${esc(title)}</span>
      </button>${headExtra}
    </div>
    <div class="grp-body"></div>`;
  const body = el.querySelector('.grp-body');
  if (GROUP_LEARN[key]) {
    const note = document.createElement('p');
    note.className = 'learn-note';
    note.innerHTML = `<b>${esc(t('learn.label'))}</b> ${esc(t(`learn.note.${key}`))}`;
    body.append(note);
  }
  const toggle = el.querySelector('.grp-toggle');
  toggle.addEventListener('click', () => {
    const now = !panelUI[key];
    panelUI[key] = now;
    savePanelUI();
    el.classList.toggle('collapsed', now);
    toggle.classList.toggle('closed', now);
    toggle.setAttribute('aria-expanded', String(!now));
    if (!now && key === 'curve') requestAnimationFrame(() => refreshCurveHistogram(true));
  });
  return { el, body: el.querySelector('.grp-body') };
}

let curveCv = null;
let curveDrag = -1;
let curveHistoryBefore = null;
let curveChannel = 'rgb';
let curveTabs = null;
let curveHist = null;
let histCanvas = null;
let histStamp = 0;

function sampleHistogram() {
  const src = els.canvas;
  if (!src || !src.width || !src.height) return null;
  const W = 160;
  const H = 100;
  if (!histCanvas) histCanvas = document.createElement('canvas');
  histCanvas.width = W;
  histCanvas.height = H;
  const cx = histCanvas.getContext('2d', { willReadFrequently: true });
  cx.clearRect(0, 0, W, H);
  cx.drawImage(src, 0, 0, W, H);
  let data;
  try {
    data = cx.getImageData(0, 0, W, H).data;
  } catch {
    return null;
  }
  const r = new Float32Array(256);
  const g = new Float32Array(256);
  const b = new Float32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    r[data[i]] += 1;
    g[data[i + 1]] += 1;
    b[data[i + 2]] += 1;
  }
  return { r, g, b };
}

function refreshCurveHistogram(force = false) {
  if (!curveCv || !curveCv.isConnected || !curveCv.offsetParent) return;
  const now = performance.now();
  if (!force && now - histStamp < 140) return;
  histStamp = now;
  const next = sampleHistogram();
  if (!next) return;
  curveHist = next;
  drawCurve();
}

const HIST_FILL = { r: 'rgba(255, 94, 94,', g: 'rgba(84, 205, 112,', b: 'rgba(96, 152, 255,' };

function drawHistogram(ctx, w, h) {
  const channels = curveChannel === 'rgb' ? ['r', 'g', 'b'] : [curveChannel];
  ctx.save();
  ctx.globalCompositeOperation = curveChannel === 'rgb' ? 'lighter' : 'source-over';
  for (const ch of channels) {
    const bins = curveHist[ch];
    let max = 0;
    for (let i = 0; i < 256; i += 1) if (bins[i] > max) max = bins[i];
    if (!max) continue;
    const path = new Path2D();
    path.moveTo(0, h);
    for (let i = 0; i < 256; i += 1) {
      const v = (bins[Math.max(0, i - 1)] + 2 * bins[i] + bins[Math.min(255, i + 1)]) / 4;
      const a = Math.min(1, v / max) ** 0.55;
      path.lineTo((i / 255) * w, h - a * (h - 5));
    }
    path.lineTo(w, h);
    path.closePath();
    ctx.fillStyle = `${HIST_FILL[ch]}${curveChannel === 'rgb' ? '0.34)' : '0.42)'}`;
    ctx.fill(path);
    if (curveChannel !== 'rgb') {
      ctx.strokeStyle = `${HIST_FILL[ch]}0.8)`;
      ctx.lineWidth = 1;
      ctx.stroke(path);
    }
  }
  ctx.restore();
}

function curvePointAt(e, cv) {
  const r = cv.getBoundingClientRect();
  return [
    clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1),
    clamp(1 - (e.clientY - r.top) / Math.max(1, r.height), 0, 1),
  ];
}

function curveNearest(pts, nx, ny, cv) {
  const r = cv.getBoundingClientRect();
  let best = -1;
  let bestD = 1e9;
  pts.forEach(([x, y], i) => {
    const d = Math.hypot((x - nx) * r.width, (y - ny) * r.height);
    if (d < bestD) { bestD = d; best = i; }
  });
  return bestD <= 14 ? best : -1;
}

function drawCurve() {
  const cv = curveCv;
  if (!cv || !state.current) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = cv.clientWidth || 240;
  const cssH = cv.clientHeight || 132;
  const W = Math.round(cssW * dpr);
  const H = Math.round(cssH * dpr);
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0c0e11';
  ctx.fillRect(0, 0, cssW, cssH);
  if (curveHist) drawHistogram(ctx, cssW, cssH);
  ctx.strokeStyle = '#1d2127';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const x = Math.round((cssW * i) / 4) + 0.5;
    const y = Math.round((cssH * i) / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, cssH); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cssW, y); ctx.stroke();
  }
  ctx.strokeStyle = '#2c3138';
  ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(0, cssH); ctx.lineTo(cssW, 0); ctx.stroke();
  ctx.setLineDash([]);
  const curves = ensureEdit(state.current).curves;
  const path = (pts) => {
    const sp = curveSpline(pts);
    ctx.beginPath();
    for (let i = 0; i <= 128; i++) {
      const x = i / 128;
      const px = x * cssW;
      const py = (1 - evalCurve(sp, x)) * cssH;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  };
  for (const ch of CURVE_CHANNELS) {
    if (ch === curveChannel || isIdentityCurve(curves[ch])) continue;
    ctx.globalAlpha = 0.38;
    ctx.strokeStyle = CURVE_COLORS[ch];
    ctx.lineWidth = 1.2;
    path(normCurve(curves[ch]));
    ctx.globalAlpha = 1;
  }
  const pts = normCurve(curves[curveChannel]);
  ctx.strokeStyle = CURVE_COLORS[curveChannel];
  ctx.lineWidth = 1.8;
  path(pts);
  for (const [x, y] of pts) {
    ctx.beginPath();
    ctx.arc(x * cssW, (1 - y) * cssH, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = '#e8ebf0';
    ctx.fill();
    ctx.strokeStyle = '#0b0c0e';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (curveTabs) {
    for (const tab of curveTabs) {
      tab.classList.toggle('on', tab.dataset.ch === curveChannel);
      tab.classList.toggle('mod', !isIdentityCurve(curves[tab.dataset.ch]));
    }
  }
  syncCurveHistoryButtons();
}

function syncCurveHistoryButtons() {
  const h = state.current ? editHist[state.current] : null;
  const ub = $('#curve-undo');
  const rb = $('#curve-redo');
  if (ub) ub.disabled = !(h && h.idx > 0);
  if (rb) rb.disabled = !(h && h.idx < h.stack.length - 1);
}

function buildCurveGroup(host = els.panelScroll) {
  const g = makePanelGroup('curve', t('panel.groups.curve'),
    `<span class="grp-acts"><button type="button" class="mini grp-act" id="curve-undo" title="${esc(t('curve.undo'))}" aria-label="${esc(t('curve.undo'))}">↶</button><button type="button" class="mini grp-act" id="curve-redo" title="${esc(t('curve.redo'))}" aria-label="${esc(t('curve.redo'))}">↷</button><button class="mini grp-act" id="curve-reset">${t('curve.reset')}</button></span>`);
  g.body.innerHTML = `<div class="curve-tabs">${CURVE_CHANNELS.map((ch) =>
      `<button class="curve-tab${ch === curveChannel ? ' on' : ''}" data-ch="${ch}" title="${esc(ch === 'rgb' ? t('curve.whiteTitle') : ch.toUpperCase())}">${esc(ch === 'rgb' ? t('curve.white') : ch.toUpperCase())}</button>`).join('')}</div>
    <div class="curve-wrap"><canvas class="curve-cv" id="curve-cv"></canvas></div>
    <div class="curve-presets" role="group" aria-label="${t('curve.presets')}">${CURVE_PRESETS.map((p) =>
      `<button type="button" class="curve-preset" data-curve-preset="${p.id}" title="${t(p.key)}">${t(p.key)}</button>`).join('')}</div>
    <div class="tiny-note">${t('curve.hint')}</div>`;
  host.append(g.el);
  curveCv = g.body.querySelector('.curve-cv');
  curveTabs = [...g.body.querySelectorAll('.curve-tab')];
  const cv = curveCv;

  curveTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      curveChannel = tab.dataset.ch;
      drawCurve();
    });
  });

  g.body.querySelectorAll('.curve-preset').forEach((b) => {
    b.addEventListener('click', () => {
      if (!state.current) return;
      const def = CURVE_PRESETS.find((p) => p.id === b.dataset.curvePreset);
      if (!def) return;
      const before = cloneEdit(ensureEdit(state.current));
      const ed = ensureEdit(state.current);
      ed.curves.rgb = def.pts.map((p) => [p[0], p[1]]);
      curveChannel = 'rgb';
      scheduleRender();
      saveSoon();
      commitHistory(state.current, 'hist.curve', before);
      drawCurve();
    });
  });

  const touch = (e) => {
    e.preventDefault();
    if (!state.current) return;
    curveHistoryBefore = cloneEdit(ensureEdit(state.current));
    const [nx, ny] = curvePointAt(e, cv);
    const ed = ensureEdit(state.current);
    const ch = curveChannel;
    const pts = normCurve(ed.curves[ch]).map((p) => [p[0], p[1]]);
    let i = curveNearest(pts, nx, ny, cv);
    if (i < 0) {
      if (nx <= 0.01) i = 0;
      else if (nx >= 0.99) i = pts.length - 1;
      else {
        i = pts.findIndex((p) => p[0] > nx);
        if (i < 0) i = pts.length;
        pts.splice(i, 0, [nx, ny]);
        ed.curves[ch] = pts;
        scheduleRender();
        saveSoon();
      }
    }
    curveDrag = i;
    try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    drawCurve();
  };

  cv.addEventListener('pointerdown', touch);
  cv.addEventListener('pointermove', (e) => {
    if (curveDrag < 0 || !state.current) return;
    const [nx, ny] = curvePointAt(e, cv);
    const ed = ensureEdit(state.current);
    const ch = curveChannel;
    const pts = normCurve(ed.curves[ch]).map((p) => [p[0], p[1]]);
    const i = curveDrag;
    if (i <= 0) pts[0][1] = ny;
    else if (i >= pts.length - 1) pts[pts.length - 1][1] = ny;
    else {
      pts[i][0] = clamp(nx, pts[i - 1][0] + 0.01, pts[i + 1][0] - 0.01);
      pts[i][1] = ny;
    }
    ed.curves[ch] = pts;
    scheduleRender();
    drawCurve();
  });
  const release = (e) => {
    if (curveDrag < 0) return;
    curveDrag = -1;
    try { cv.releasePointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    saveSoon();
    if (state.current && curveHistoryBefore) commitHistory(state.current, 'hist.curve', curveHistoryBefore);
    curveHistoryBefore = null;
  };
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', release);
  cv.addEventListener('dblclick', (e) => {
    if (!state.current) return;
    const before = cloneEdit(ensureEdit(state.current));
    const [nx, ny] = curvePointAt(e, cv);
    const ed = ensureEdit(state.current);
    const ch = curveChannel;
    const pts = normCurve(ed.curves[ch]);
    const i = curveNearest(pts, nx, ny, cv);
    if (i <= 0 || i >= pts.length - 1) return;
    ed.curves[ch] = pts.filter((_, k) => k !== i).map((p) => [p[0], p[1]]);
    scheduleRender();
    saveSoon();
    commitHistory(state.current, 'hist.curve', before);
    drawCurve();
  });
  g.el.querySelector('#curve-undo').addEventListener('click', (e) => {
    e.stopPropagation();
    if (!state.current) return;
    if (undoEdit(state.current)) { drawCurve(); refreshCurveHistogram(true); }
  });
  g.el.querySelector('#curve-redo').addEventListener('click', (e) => {
    e.stopPropagation();
    if (!state.current) return;
    if (redoEdit(state.current)) { drawCurve(); refreshCurveHistogram(true); }
  });
  g.el.querySelector('#curve-reset').addEventListener('click', (e) => {
    e.stopPropagation();
    if (!state.current) return;
    const before = cloneEdit(ensureEdit(state.current));
    ensureEdit(state.current).curves = identityCurves();
    scheduleRender();
    saveSoon();
    commitHistory(state.current, 'hist.curve', before);
    drawCurve();
  });
  drawCurve();
  requestAnimationFrame(() => refreshCurveHistogram(true));
}

function setMix(dim, value) {
  if (!state.current) return;
  ensureEdit(state.current).hsl[state.activeMix][dim] = value;
  scheduleRender();
  saveSoon();
  scheduleHistory(state.current, 'hist.mix');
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
  if (dim === 'h' && gradeSliders) {
    const gh = ((value % 360) + 360) % 360;
    gradeSliders.sat.style.setProperty('--grad', `linear-gradient(90deg, hsl(${gh} 8% 46%), hsl(${gh} 95% 50%))`);
    gradeSliders.lum.style.setProperty('--grad', `linear-gradient(90deg, #0b0b0d, hsl(${gh} 85% 50%) 52%, #f5f5f7)`);
  }
  scheduleRender();
  saveSoon();
  scheduleHistory(state.current, 'hist.grading');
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
  const name = $('#grade-name');
  if (name) name.textContent = t(`grade.${state.activeGrade}`);
  gradeSliders.h.classList.add('grade-grad');
  gradeSliders.sat.classList.add('grade-grad');
  gradeSliders.lum.classList.add('grade-grad');
  const gh = ((act.h % 360) + 360) % 360;
  gradeSliders.sat.style.setProperty('--grad', `linear-gradient(90deg, hsl(${gh} 8% 46%), hsl(${gh} 95% 50%))`);
  gradeSliders.lum.style.setProperty('--grad', `linear-gradient(90deg, #0b0b0d, hsl(${gh} 85% 50%) 52%, #f5f5f7)`);
  els.panelScroll.querySelectorAll('.grade-tab').forEach((b) => {
    b.classList.toggle('on', b.dataset.grade === state.activeGrade);
  });
}

function buildMixer(host = els.panelScroll) {
  const { el, body } = makePanelGroup('mixer', t('panel.groups.mixer'));
  el.classList.add('subgroup');
  body.innerHTML = `<div class="mix-chips">${HSL_KEYS.map((k) =>
      `<button class="mix-chip ${k === state.activeMix ? 'on' : ''}" data-mix="${k}" style="--sw:${MIX_SWATCH[k]}"><i></i>${t(`mix.${k}`)}</button>`).join('')}</div>
    <div class="tiny-note">${t('mix.hint')}</div>`;
  host.append(el);

  body.querySelectorAll('.mix-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeMix = chip.dataset.mix;
      body.querySelectorAll('.mix-chip').forEach((c) => c.classList.toggle('on', c === chip));
      syncMix();
      paintMixGradients();
    });
  });

  const mk = (key, label, dim, min, max) => {
    const node = createSlider({
      key,
      label,
      min,
      max,
      def: 0,
      step: 1,
      format: INT,
      onInput: (value) => setMix(dim, value),
    });
    sliderExtras.push(node);
    body.append(node);
    return node;
  };
  mixSliders = {
    h: mk('mixH', t('mix.hue'), 'h', -100, 100),
    sat: mk('mixS', t('mix.sat'), 's', -100, 100),
    lum: mk('mixL', t('mix.lum'), 'l', -100, 100),
  };
  for (const node of Object.values(mixSliders)) node.classList.add('mix-grad');
  paintMixGradients();
}

function buildGrading() {
  const { el, body } = makePanelGroup('grading', t('panel.groups.grading'));
  body.innerHTML = `<div class="grade-tabs">${GRADES.map((g) =>
      `<button class="grade-tab" data-grade="${g}">${t(`grade.${g}`)}</button>`).join('')}</div>
    <div class="grade-nav">
      <button type="button" class="grade-arrow" id="grade-prev" title="${t('grade.prev')}" aria-label="${t('grade.prev')}">‹</button>
      <div class="grade-wheel-wrap">
        <canvas class="grade-wheel" aria-label="${t('grade.wheelAria')}"></canvas>
        <span class="grade-name" id="grade-name"></span>
        <span class="wheel-read" id="wheel-read"></span>
      </div>
      <button type="button" class="grade-arrow" id="grade-next" title="${t('grade.next')}" aria-label="${t('grade.next')}">›</button>
    </div>
    <div class="tiny-note">${t('grade.hint')}</div>`;
  els.panelScroll.append(el);

  gradeWheel?.destroy();
  gradeWheel = createWheel(body.querySelector('.grade-wheel'), (next, reset) => {
    if (!state.current) return;
    const ch = ensureEdit(state.current).grading[state.activeGrade];
    ch.h = next.h;
    ch.s = next.s;
    if (reset) ch.l = 0;
    scheduleRender();
    saveSoon();
    scheduleHistory(state.current, 'hist.grading');
    syncGrade();
  });

  body.querySelectorAll('.grade-tab').forEach((b) => {
    b.addEventListener('click', () => {
      state.activeGrade = b.dataset.grade;
      syncGrade();
    });
  });

  const stepGrade = (d) => {
    const i = GRADES.indexOf(state.activeGrade);
    state.activeGrade = GRADES[(i + d + GRADES.length) % GRADES.length];
    syncGrade();
  };
  body.querySelector('#grade-prev').addEventListener('click', () => stepGrade(-1));
  body.querySelector('#grade-next').addEventListener('click', () => stepGrade(1));
  let wheelAcc = 0;
  let wheelStamp = 0;
  body.querySelector('.grade-nav').addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    const now = performance.now();
    if (now - wheelStamp < 240) return;
    wheelAcc += e.deltaX;
    if (Math.abs(wheelAcc) >= 36) {
      stepGrade(wheelAcc > 0 ? 1 : -1);
      wheelAcc = 0;
      wheelStamp = now;
    }
  }, { passive: false });

  const mk = (key, label, min, max, def, format, onInput) => {
    const node = createSlider({ key, label, min, max, def, step: 1, format, onInput });
    sliderExtras.push(node);
    body.append(node);
    return node;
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
      scheduleHistory(state.current, 'hist.grading');
    }),
    balance: mk('gradeBalance', t('grade.balance'), -100, 100, 0, INT, (v) => {
      if (!state.current) return;
      ensureEdit(state.current).grading.balance = v;
      scheduleRender();
      saveSoon();
      scheduleHistory(state.current, 'hist.grading');
    }),
  };
  paintGradeGradients();
}

const TONAL_GRAD_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'];
function paintGradeGradients() {
  if (!gradeSliders) return;
  const h = ((gradeSliders.h.getValue?.() ?? 0) + 360) % 360;
  gradeSliders.h.classList.add('grade-grad');
  gradeSliders.sat.classList.add('grade-grad');
  gradeSliders.lum.classList.add('grade-grad');
  gradeSliders.h.style.setProperty('--grad',
    'linear-gradient(90deg, #ff3b30 0%, #ffcc00 17%, #34c759 33%, #32ade6 50%, #3f5bff 64%, #af52de 80%, #ff2d95 92%, #ff3b30 100%)');
  gradeSliders.sat.style.setProperty('--grad',
    `linear-gradient(90deg, hsl(${h} 8% 46%), hsl(${h} 95% 50%))`);
  gradeSliders.lum.style.setProperty('--grad',
    `linear-gradient(90deg, #0b0b0d, hsl(${h} 85% 50%) 52%, #f5f5f7)`);
}

function paintMixGradients() {
  if (!mixSliders) return;
  const hue = MIX_HUE[state.activeMix] ?? 0;
  const wrap = (h) => ((h % 360) + 360) % 360;
  mixSliders.h.style.setProperty('--grad',
    `linear-gradient(90deg, hsl(${wrap(hue - 43)} 85% 50%), hsl(${hue} 90% 50%), hsl(${wrap(hue + 43)} 85% 50%))`);
  mixSliders.sat.style.setProperty('--grad',
    `linear-gradient(90deg, hsl(${hue} 8% 46%), hsl(${hue} 95% 50%))`);
  mixSliders.lum.style.setProperty('--grad',
    `linear-gradient(90deg, #0b0b0d, hsl(${hue} 90% 50%) 52%, #f4f5f7)`);
}

function wbSampleCanvas() {
  if (!currentImage) return null;
  const ed = ensureEdit(state.current);
  const base = editOrientedSource(ed);
  const key = `${state.current}:${orientationOf(ed)}:${base.width}x${base.height}`;
  if (wbSampleCache.key === key && wbSampleCache.canvas) return wbSampleCache.canvas;
  const k = Math.min(1, 1024 / Math.max(1, base.width, base.height));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(base.width * k));
  cv.height = Math.max(1, Math.round(base.height * k));
  cv.getContext('2d', { willReadFrequently: true }).drawImage(base, 0, 0, cv.width, cv.height);
  wbSampleCache = { key, canvas: cv };
  return cv;
}

/* Solve the shader's temperature/tint gains so the sampled colour becomes neutral. */
function wbSolve(r, g, b) {
  if (!(r > 1e-4 && g > 1e-4 && b > 1e-4)) return null;
  const t = clamp((b - r) / (0.35 * (b + r)), -1, 1);
  const k = (g / r) / (1 + 0.35 * t);
  const u = clamp((k - 1) / (0.06 + 0.12 * k), -1, 1);
  return { temp: Math.round(t * 100), tint: Math.round(u * 100) };
}

function wbApply(vals, mode, message) {
  if (!state.current || !vals) return false;
  const before = cloneEdit(ensureEdit(state.current));
  const ed = ensureEdit(state.current);
  ed.temp = clamp(vals.temp, -100, 100);
  ed.tint = clamp(vals.tint, -100, 100);
  ed.wbMode = mode;
  sliderEls.get('temp')?.setValue(ed.temp);
  sliderEls.get('tint')?.setValue(ed.tint);
  commitHistory(state.current, 'hist.wb', before);
  saveSoon();
  syncWB();
  scheduleRender();
  if (message) toast(message);
  return true;
}

function wbAsShot() {
  if (!state.current) return;
  const before = cloneEdit(ensureEdit(state.current));
  const ed = ensureEdit(state.current);
  ed.temp = 0;
  ed.tint = 0;
  ed.wbMode = 'shot';
  sliderEls.get('temp')?.setValue(0);
  sliderEls.get('tint')?.setValue(0);
  commitHistory(state.current, 'hist.wb', before);
  saveSoon();
  syncWB();
  scheduleRender();
}

function wbAuto() {
  const cv = wbSampleCanvas();
  if (!cv) return;
  const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let sr = 0; let sg = 0; let sb = 0; let n = 0;
  for (let i = 0; i < data.length; i += 4 * 19) {
    const r = (data[i] / 255) ** 2.2;
    const g = (data[i + 1] / 255) ** 2.2;
    const b = (data[i + 2] / 255) ** 2.2;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum < 0.01 || lum > 0.95) continue;
    sr += r; sg += g; sb += b; n += 1;
  }
  const vals = n ? wbSolve(sr / n, sg / n, sb / n) : null;
  if (!vals) { toast(t('wb.pickFail')); return; }
  wbApply(vals, 'auto', t('wb.autoDone'));
}

function wbPickAt(clientX, clientY) {
  const cv = wbSampleCanvas();
  if (!cv || !state.current) return;
  const rect = els.canvas.getBoundingClientRect();
  if (!rect.width) return;
  const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
  const ny = clamp((clientY - rect.top) / rect.height, 0, 1);
  const c = state.cropMode ? FULL_CROP : normCrop(ensureEdit(state.current).crop);
  const cx = Math.round((c.x + nx * c.w) * (cv.width - 1));
  const cy = Math.round((c.y + ny * c.h) * (cv.height - 1));
  const x0 = clamp(cx - 2, 0, cv.width - 1);
  const y0 = clamp(cy - 2, 0, cv.height - 1);
  const w = Math.min(5, cv.width - x0);
  const h = Math.min(5, cv.height - y0);
  const px = cv.getContext('2d').getImageData(x0, y0, w, h).data;
  let sr = 0; let sg = 0; let sb = 0; let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = (px[i] / 255) ** 2.2;
    const g = (px[i + 1] / 255) ** 2.2;
    const b = (px[i + 2] / 255) ** 2.2;
    if (0.2126 * r + 0.7152 * g + 0.0722 * b < 0.005) continue;
    sr += r; sg += g; sb += b; n += 1;
  }
  const vals = n ? wbSolve(sr / n, sg / n, sb / n) : null;
  if (!vals) { toast(t('wb.pickFail')); return; }
  wbApply(vals, 'custom', t('wb.pickDone'));
}

function setWBPick(on) {
  const next = !!on && !!state.current && !state.cropMode && !state.compare;
  if (state.wbPick === next) return;
  state.wbPick = next;
  els.canvasWrap.classList.toggle('picking-wb', next);
  els.stage.classList.toggle('picking-wb', next);
  syncWB();
  if (next) toast(t('wb.pickOn'));
}

function syncWB() {
  const mode = state.current ? ensureEdit(state.current).wbMode : 'shot';
  document.querySelectorAll('.wb-mode').forEach((b) => {
    b.classList.toggle('on', b.dataset.wb === mode);
  });
  const note = $('#wb-note');
  if (note) {
    const suffix = mode === 'auto' ? 'Auto' : mode === 'custom' ? 'Custom' : 'Shot';
    note.textContent = t(`wb.note${suffix}`);
  }
  const pick = $('#wb-pick');
  if (pick) pick.classList.toggle('on', state.wbPick);
}

const WB_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="m13.5 5.5 5 5M4 20l4.6-1L20 7.5a2.12 2.12 0 0 0-3-3L5.6 15.4 4 20Z"/></svg>';

function buildWB(host) {
  const box = document.createElement('div');
  box.className = 'wb-box';
  box.innerHTML = `<div class="wb-modes" role="group" aria-label="${t('wb.modesAria')}">
      <button type="button" class="wb-mode" data-wb="shot">${t('wb.asShot')}</button>
      <button type="button" class="wb-mode" data-wb="auto">${t('wb.auto')}</button>
      <button type="button" class="wb-mode" data-wb="custom">${t('wb.custom')}</button>
      <button type="button" class="wb-pick" id="wb-pick" title="${t('wb.pick')}" aria-label="${t('wb.pick')}">${WB_ICON}</button>
    </div>
    <div class="tiny-note" id="wb-note"></div>`;
  host.append(box);
  box.querySelector('[data-wb="shot"]').addEventListener('click', wbAsShot);
  box.querySelector('[data-wb="auto"]').addEventListener('click', wbAuto);
  box.querySelector('[data-wb="custom"]').addEventListener('click', () => {
    if (!state.current) return;
    ensureEdit(state.current).wbMode = 'custom';
    saveSoon();
    syncWB();
  });
  $('#wb-pick').addEventListener('click', () => setWBPick(!state.wbPick));
}

function startHoldOriginal(e) {
  if (state.view !== 'edit' || !state.current || state.cropMode || state.compare || state.wbPick) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  holdingOriginal = true;
  if (els.holdBadge) els.holdBadge.hidden = false;
  els.stage.classList.add('holding-orig');
  setBypass(true);
  try { els.canvasWrap.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
}

function endHoldOriginal() {
  if (!holdingOriginal) return;
  holdingOriginal = false;
  if (els.holdBadge) els.holdBadge.hidden = true;
  els.stage.classList.remove('holding-orig');
  if (state.view === 'edit' && !state.compare && !state.cropMode) setBypass(false);
}

function syncOpticsStatus(edit = state.current ? ensureEdit(state.current) : newEdit()) {
  const box = $('#opt-lens-status');
  if (!box) return;
  const p = state.current ? photoById(state.current) : null;
  box.textContent = lensStatusText(edit, p);
  box.classList.toggle('on', !!edit.lensCorr);
}

function buildOpticsGroup(hosts) {
  const g = makePanelGroup('optics', t('panel.groups.optics'));
  g.body.innerHTML = `<label class="opt-row" for="opt-remove-ca">
      <span class="opt-tx"><b>${esc(t('optics.removeCa'))}</b><small>${esc(t('optics.removeCaHint'))}</small></span>
      <input type="checkbox" id="opt-remove-ca">
    </label>
    <label class="opt-row" for="opt-lens-corr">
      <span class="opt-tx"><b>${esc(t('optics.lensCorr'))}</b><small>${esc(t('optics.lensCorrHint'))}</small></span>
      <input type="checkbox" id="opt-lens-corr">
    </label>
    <p class="fx-note opt-status" id="opt-lens-status"></p>
    <p class="fx-note">${esc(t('optics.note'))}</p>`;
  els.panelScroll.append(g.el);
  hosts.optics = g.body;
  optRemoveCa = g.body.querySelector('#opt-remove-ca');
  optLensCorr = g.body.querySelector('#opt-lens-corr');
  optRemoveCa.addEventListener('change', () => {
    if (!state.current) return;
    const id = state.current;
    const before = cloneEdit(ensureEdit(id));
    ensureEdit(id).ca = optRemoveCa.checked ? 100 : 0;
    commitHistory(id, 'hist.optics', before);
    scheduleRender();
    saveSoon();
    syncOpticsStatus();
  });
  optLensCorr.addEventListener('change', () => {
    if (!state.current) return;
    const id = state.current;
    const before = cloneEdit(ensureEdit(id));
    ensureEdit(id).lensCorr = optLensCorr.checked;
    commitHistory(id, 'hist.optics', before);
    scheduleRender();
    saveSoon();
    syncOpticsStatus();
  });
  syncOpticsStatus();
}

function buildPanel() {
  closePresetMenu();
  gradeWheel?.destroy();
  gradeWheel = null;
  els.panelScroll.innerHTML = '';
  sliderEls.clear();
  sliderExtras.length = 0;
  mixSliders = null;
  gradeSliders = null;
  bwInput = null;
  curveCv = null;
  curveTabs = null;
  curveDrag = -1;

  const filters = document.createElement('div');
  filters.className = 'group pp';
  filters.id = 'pp';
  filters.innerHTML = `<div class="pp-head">
      <button class="pp-toggle" id="pp-toggle" aria-expanded="true">
        <span class="pp-chev" aria-hidden="true"></span>
        <span class="pp-title">${t('pp.title')}</span>
        <span class="pp-count" id="pp-count"></span>
      </button>
      <button class="mini pp-new" id="pp-create" title="${t('pp.create')}" aria-label="${t('pp.create')}">+</button>
    </div>
    <div class="pp-body" id="pp-body">
      <div class="pp-tools">
        <input class="pp-search" id="pp-search" type="search" placeholder="${t('pp.searchPh')}" autocomplete="off" spellcheck="false">
        <div class="pp-selrow">
          <select id="pp-cat" aria-label="${t('pp.category')}"></select>
          <select id="pp-src" aria-label="${t('pp.source')}"></select>
        </div>
      </div>
      <div class="pp-list" id="pp-list"><div class="pp-sizer" id="pp-sizer"><div class="pp-win" id="pp-win"></div></div></div>
      <div class="pp-empty" id="pp-empty" hidden></div>
      <div class="pp-int">
        <label for="pp-intensity">${t('pp.intensity')}</label>
        <input type="range" id="pp-intensity" min="0" max="100" step="5">
        <span id="pp-int-v">100%</span>
      </div>
      <div class="pp-foot">
        <button class="mini" id="pp-cats">${t('pp.categories')}</button>
        <button class="mini" id="pp-import">${t('presets.import')}</button>
        <button class="mini" id="pp-export">${t('presets.export')}</button>
      </div>
      <button class="apply-batch" id="btn-apply-checked" disabled>${t('presets.noPick')}</button>
      <div class="preset-note" id="pp-note">${t('pp.note')}</div>
    </div>`;
  els.panelScroll.append(filters);
  els.ppToggle = $('#pp-toggle');
  els.ppBody = $('#pp-body');
  els.ppCount = $('#pp-count');
  els.ppSearch = $('#pp-search');
  els.ppCat = $('#pp-cat');
  els.ppSrc = $('#pp-src');
  els.ppList = $('#pp-list');
  els.ppSizer = $('#pp-sizer');
  els.ppWin = $('#pp-win');
  els.ppEmpty = $('#pp-empty');
  els.ppInt = $('#pp-intensity');
  els.ppIntV = $('#pp-int-v');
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

  els.ppToggle.addEventListener('click', () => {
    presetUI.collapsed = !presetUI.collapsed;
    savePresetUI();
    if (presetUI.collapsed) clearPreview();
    syncPresetChrome();
    refreshPresetList();
  });
  $('#pp-create').addEventListener('click', openCreatePreset);
  $('#pp-cats').addEventListener('click', openCategoryManager);
  $('#pp-import').addEventListener('click', () => presetInput.click());
  $('#pp-export').addEventListener('click', exportCurrentXmp);
  els.applyChecked.addEventListener('click', applyBatch);

  els.ppSearch.addEventListener('input', () => {
    clearTimeout(ppSearchTimer);
    ppSearchTimer = setTimeout(() => {
      presetUI.q = els.ppSearch.value;
      savePresetUI();
      refreshPresetList();
    }, 120);
  });
  els.ppCat.addEventListener('change', () => {
    presetUI.cat = els.ppCat.value;
    savePresetUI();
    clearPreview();
    refreshPresetList();
  });
  els.ppSrc.addEventListener('change', () => {
    presetUI.src = els.ppSrc.value;
    savePresetUI();
    clearPreview();
    refreshPresetList();
  });
  const previewId = () => state.preview?.id || ppHover || state.lastPreset;
  els.ppInt.addEventListener('pointerdown', () => {
    const id = previewId();
    if (id) previewPreset(id, true);
  });
  els.ppInt.addEventListener('input', () => {
    presetUI.intensity = clamp(+els.ppInt.value || 0, 0, 100);
    els.ppIntV.textContent = `${presetUI.intensity}%`;
    savePresetUI();
    const id = previewId();
    if (id) previewPreset(id, true);
  });

  els.ppList.addEventListener('scroll', () => {
    clearPreview();
    if (ppScrollRaf) return;
    ppScrollRaf = requestAnimationFrame(() => {
      ppScrollRaf = 0;
      renderPresetWindow();
    });
  });
  els.ppWin.addEventListener('pointerover', (e) => {
    const row = e.target.closest('.prow');
    if (!row || ppHover === row.dataset.id) return;
    ppHover = row.dataset.id;
    previewPreset(row.dataset.id);
  });
  filters.addEventListener('pointerleave', () => clearPreview());
  els.ppWin.addEventListener('click', (e) => {
    const row = e.target.closest('.prow');
    if (!row) return;
    const id = row.dataset.id;
    if (e.target.closest('[data-fav]')) { toggleFavorite(id); return; }
    if (e.target.closest('[data-menu]')) { openPresetMenu(id, e.target.closest('[data-menu]')); return; }
    usePreset(id);
  });
  els.ppWin.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.prow');
    if (!row) return;
    e.preventDefault();
    openPresetMenu(row.dataset.id, row.querySelector('.pmore'));
  });

  const hosts = {};
  const panelFor = (key) => {
    if (!hosts[key]) {
      const g = makePanelGroup(key, t(`panel.groups.${key}`));
      els.panelScroll.append(g.el);
      hosts[key] = g.body;
    }
    return hosts[key];
  };
  panelFor('light');
  const colorBody = panelFor('color');
  buildWB(colorBody);
  buildCurveGroup();
  buildGrading();
  panelFor('effects');

  const sectionOf = new Map();
  for (const spec of SLIDERS) {
    if (spec.group === 'geometry' && !hosts.optics) buildOpticsGroup(hosts);
    const host = panelFor(spec.group);
    if (spec.section && sectionOf.get(spec.group) !== spec.section) {
      sectionOf.set(spec.group, spec.section);
      const head = document.createElement('div');
      head.className = 'fx-head';
      const title = document.createElement('span');
      title.textContent = t(spec.section);
      head.append(title);
      host.append(head);
    }
    const el = createSlider({
      ...spec,
      label: t(`slider.${spec.key}`),
      def: spec.def ?? 0,
      format: spec.format || INT,
      onInput: (value) => {
        if (!state.current) return;
        const ed = ensureEdit(state.current);
        ed[spec.key] = value;
        if (spec.key === 'temp' || spec.key === 'tint') {
          ed.wbMode = 'custom';
          syncWB();
        }
        scheduleRender();
        saveSoon();
        scheduleHistory(state.current, `slider.${spec.key}`);
        adaptive.noteSlider(spec.key);
      },
    });
    if (spec.key === 'temp') el.classList.add('wb-grad', 'wb-temp');
    if (spec.key === 'tint') el.classList.add('wb-grad', 'wb-tint');
    if (TONAL_GRAD_KEYS.includes(spec.key)) el.classList.add('tone-grad', `tone-${spec.key}`);
    if (spec.key === 'rotate') el.classList.add('rotate-slider');
    sliderEls.set(spec.key, el);
    host.append(el);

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
        scheduleHistory(state.current, 'slider.bw');
      });
      host.append(label);
    }
  }
  if (hosts.detail) {
    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'fx-zoom';
    zoomBtn.id = 'btn-detail-100';
    zoomBtn.textContent = t('detail.preview100');
    zoomBtn.addEventListener('click', () => setZoom100(!state.zoom100));
    hosts.detail.prepend(zoomBtn);
  }
  if (hosts.creative) {
    const note = document.createElement('p');
    note.className = 'fx-note';
    note.textContent = t('fx.note');
    hosts.creative.append(note);
  }
  buildMixer(colorBody);
  syncMix();
  syncGrade();
  buildAdvToggle();
  syncAdvToggle();
  renderPresets();
}

function buildAdvToggle() {
  if (!els.panelScroll) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'adv-toggle';
  btn.id = 'adv-toggle';
  btn.innerHTML = `<span class="adv-label"></span><span class="adv-n"></span>`;
  btn.addEventListener('click', () => {
    const x = adaptive.getExperience();
    if (adaptive.advCollapsed(x)) adaptive.setAdvOpen(true);
    else adaptive.setAdvOpen(false);
  });
  els.panelScroll.append(btn);
}

function syncAdvToggle() {
  const btn = $('#adv-toggle');
  if (!btn || !els.panelScroll) return;
  const x = adaptive.getExperience();
  const collapsed = adaptive.advCollapsed(x);
  els.panelScroll.classList.toggle('adv-collapsed', collapsed);
  btn.hidden = !(x.level === 'learner' && !adaptive.mastery(x).basics);
  const n = els.panelScroll.querySelectorAll('.group[data-adv="1"]').length;
  btn.dataset.open = x.advOpen ? '1' : '0';
  btn.setAttribute('aria-expanded', String(!!x.advOpen));
  btn.querySelector('.adv-label').textContent = collapsed ? t('learn.advShow') : t('learn.advHide');
  btn.querySelector('.adv-n').textContent = t('learn.advCount', { n });
}

function syncPanel() {
  if (!state.current) return;
  const edit = ensureEdit(state.current);
  for (const [key, el] of sliderEls) el.setValue(edit[key]);
  if (bwInput) bwInput.checked = !!edit.bw;
  els.flipH?.classList.toggle('on', !!edit.flipH);
  els.flipV?.classList.toggle('on', !!edit.flipV);
  const ori = orientationOf(edit);
  if (els.rotCcw) { els.rotCcw.classList.toggle('on', ori === 3); els.rotCcw.setAttribute('aria-pressed', String(ori === 3)); }
  if (els.rotCw) { els.rotCw.classList.toggle('on', ori === 1); els.rotCw.setAttribute('aria-pressed', String(ori === 1)); }
  if (els.rot180) { els.rot180.classList.toggle('on', ori === 2); els.rot180.setAttribute('aria-pressed', String(ori === 2)); }
  if (optRemoveCa) optRemoveCa.checked = edit.ca > 0;
  if (optLensCorr) optLensCorr.checked = !!edit.lensCorr;
  syncOpticsStatus(edit);
  if (els.geomLock) els.geomLock.checked = state.geomLock;
  syncWB();
  syncMix();
  syncGrade();
  drawCurve();
}

function updateMeta(p) {
  els.photoTitle.textContent = p.title;
  els.photoMeta.textContent = cardMeta(p);
  const ed = state.current === p.id && currentImage ? ensureEdit(p.id) : null;
  const od = ed && orientationOf(ed) % 2 ? { w: p.height, h: p.width } : { w: p.width, h: p.height };
  els.stageInfo.textContent = p.failed
    ? t('pfail.cardHint')
    : p.local
      ? `${od.w}×${od.h} · ${p.mpx} MP${p.raw ? ' · RAW' : ''}`
      : t('stage.sample', { w: od.w, h: od.h, m: p.mpx });
}

function buildFilmstrip() {
  els.filmstrip.innerHTML = photos.map((p) => `
    <div class="strip-item${p.virtualOf ? ' vc' : ''}${state.devSel.has(p.id) ? ' selected' : ''}" data-id="${p.id}" title="${esc(p.title)}">
      <img src="${p.thumb}" alt="${esc(p.title)}" loading="lazy" decoding="async">
      ${p.virtualOf ? `<span class="vc-badge">VC</span>` : ''}
    </div>`).join('');
}

function updateFilmstrip() {
  for (const item of els.filmstrip.querySelectorAll('.strip-item')) {
    const active = item.dataset.id === state.current;
    item.classList.toggle('active', active);
    item.classList.toggle('selected', state.devSel.has(item.dataset.id));
    if (active) {
      const left = item.offsetLeft - (els.filmstrip.clientWidth - item.clientWidth) / 2;
      els.filmstrip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  }
  const csTools = $('#strip-tools');
  if (csTools) csTools.hidden = state.devSel.size < 1;
}

function updateEditTab() {
  const target = state.current || state.selected || photos[0]?.id;
  els.editTab.href = target ? `#/edit/${target}` : '#/edit';
}

function setTabs(view) {
  for (const el of document.querySelectorAll('[data-tab]')) {
    el.classList.toggle('active', el.dataset.tab === view);
  }
  for (const el of document.querySelectorAll('[data-mtab]')) {
    el.classList.toggle('active', el.dataset.mtab === view);
  }
  els.editTab?.classList.toggle('active', view === 'edit');
  updateEditTab();
}

async function enterEdit(id) {
  const p = photoById(id);
  if (!p) return;
  state.preview = null;
  state.view = 'edit';
  if (isSmartOpen()) closeSmart();
  if (cull.cine) setCine(false);
  state.current = id;
  state.selected = id;
  cull.view = 'grid';
  cull.zoom = false;
  els.viewer.hidden = true;
  els.viewCull.hidden = true;
  els.viewLibrary.hidden = true;
  els.viewHome.hidden = true;
  els.viewPresets.hidden = true;
  els.viewSettings.hidden = true;
  els.viewEdit.hidden = false;
  const devEmpty = $('#dev-empty');
  if (devEmpty) devEmpty.hidden = true;
  const editor = els.viewEdit.querySelector('.editor');
  if (editor) editor.hidden = false;
  els.filmstrip.hidden = false;
  setTabs('edit');
  state.cropMode = false;
  state.compare = false;
  state.ba = 0.5;
  state.cropAspect = 0;
  els.cropBtn.classList.remove('on');
  els.compareBtn.classList.remove('on');
  els.cropBar.hidden = true;
  els.cropUi.hidden = true;
  els.ba.hidden = true;
  els.canvasBefore.hidden = true;
  setWBPick(false);
  els.cropAspect.value = 'free';
  syncStageMode();
  updateMeta(p);
  syncPanel();
  renderPresets();
  updateFilmstrip();
  document.title = `${t('title.edit')} — ${p.title}`;
  onPhotoChange(id);
  renderGuidanceStrip();
  if (p.failed) {
    openPreviewIssue(p);
    return;
  }
  let img;
  try {
    img = await loadImage(p.preview);
  } catch (err) {
    console.error('Preview load failed', { file: p.file, size: p.size, src: String(p.preview).slice(0, 28) }, err);
    openPreviewIssue(p, err);
    return;
  }
  if (state.current !== id) return;
  currentImage = img;
  rendererImage = null;
  orientedCache = { key: '', src: null };
  croppedCache = { key: '', src: null };
  try {
    draw();
  } catch (err) {
    console.error('Develop render failed', err);
    openRenderIssue(err);
  }
}

function showDevelopEmpty() {
  state.preview = null;
  state.view = 'edit';
  onPhotoChange(null);
  renderGuidanceStrip();
  if (cull.cine) setCine(false);
  els.viewer.hidden = true;
  els.viewCull.hidden = true;
  els.viewLibrary.hidden = true;
  els.viewHome.hidden = true;
  els.viewPresets.hidden = true;
  els.viewSettings.hidden = true;
  els.viewEdit.hidden = false;
  const editor = els.viewEdit.querySelector('.editor');
  if (editor) editor.hidden = true;
  els.filmstrip.hidden = true;
  const devEmpty = $('#dev-empty');
  if (devEmpty) devEmpty.hidden = false;
  setTabs('edit');
  document.title = t('title.edit');
}

function previewIssueDetail(p, err) {
  const kind = p.failed?.kind || 'load';
  const bits = [
    p.file,
    p.size ? fmtBytes(p.size) : '',
    p.width ? `${p.width}×${p.height}` : '',
    err?.name ? `${err.name}: ${err.message || ''}` : (p.failed?.message || err?.message || ''),
  ].filter(Boolean);
  return { kind, detail: bits.join(' · ') };
}

function openPreviewIssue(p, err) {
  const { kind, detail } = previewIssueDetail(p, err);
  const canRebuild = !!(p.originalUrl || p.handle);
  openModal(`<h3>${esc(t('pfail.title'))}</h3>
    <p class="mnote">${esc(pfailReason(kind))}</p>
    <p class="mnote pfail-detail">${esc(detail || '—')}</p>
    <p class="mnote">${esc(canRebuild ? t('pfail.storedNote') : t('pfail.noOriginalShort'))}</p>
    <div class="fin-actions">
      <button class="tbtn" id="pfi-one-close">${t('pfail.close')}</button>
      <button class="tbtn primary" id="pfi-one-retry">${t('pfail.retry')}</button>
    </div>`);
  $('#pfi-one-close').onclick = closeModal;
  $('#pfi-one-retry').onclick = async () => {
    closeModal();
    await retryPreview(p.id);
  };
}

function glReason(err) {
  const kind = err?.kind || '';
  if (kind === 'webgl2-missing') return t('gl.reasonMissing');
  if (kind === 'shader-compile') return t('gl.reasonCompile');
  if (kind === 'shader-link') return t('gl.reasonLink');
  if (kind === 'context-lost') return t('gl.reasonLost');
  return t('gl.reasonGeneric');
}

function openRenderIssue(err) {
  const sh = err?.shader;
  const line = sh?.line || 0;
  const excerpt = sh?.source ? shaderExcerpt(sh.source, line) : '';
  const info = err?.glinfo || {};
  const meta = [info.version, info.vendor, info.renderer].filter(Boolean).join(' · ');
  const canCompat = rendererMode !== '2d';
  openModal(`<h3>${esc(t('gl.title'))}</h3>
    <p class="mnote">${esc(glReason(err))}</p>
    <p class="mnote pfail-detail">${esc(sh ? `${sh.stage} · ${t('gl.line')} ${line || '?'}` : String(err?.message || err || ''))}</p>
    ${meta ? `<p class="mnote pfail-detail">${esc(meta)}</p>` : ''}
    ${sh ? `<details class="gl-details"><summary>${esc(t('gl.log'))}</summary><pre class="gl-pre">${esc(sh.log)}</pre></details>
      <details class="gl-details"><summary>${esc(t('gl.source'))}</summary><pre class="gl-pre">${esc(excerpt)}</pre></details>` : ''}
    <div class="fin-actions">
      <button class="tbtn" id="gl-copy">${esc(t('gl.copy'))}</button>
      ${canCompat ? `<button class="tbtn primary" id="gl-compat">${esc(t('gl.useCompat'))}</button>` : ''}
      <button class="tbtn" id="gl-retry">${esc(t('gl.retry'))}</button>
      <button class="tbtn" id="gl-close">${t('pfail.close')}</button>
    </div>`);
  $('#gl-close').onclick = closeModal;
  $('#gl-copy').onclick = async () => {
    const text = [
      `kind: ${err?.kind || ''}`,
      err?.message || '',
      sh ? `stage: ${sh.stage}  line: ${sh.line}` : '',
      sh ? `log:\n${sh.log}` : '',
      sh ? `source:\n${sh.source}` : '',
      meta ? `gpu: ${meta}` : '',
      `ua: ${navigator.userAgent}`,
    ].filter(Boolean).join('\n\n');
    try { await navigator.clipboard.writeText(text); toast(t('gl.copied')); }
    catch { toast(t('gl.copyFail')); }
  };
  $('#gl-retry').onclick = () => {
    closeModal();
    try { sessionStorage.removeItem(COMPAT_KEY); } catch { /* ignore */ }
    replaceCanvas();
    renderer = null;
    rendererMode = '';
    glFailure = null;
    glNoticeShown = false;
    try { getRenderer(); draw(); } catch (e) { console.error(e); }
  };
  const compat = $('#gl-compat');
  if (compat) compat.onclick = () => {
    try { sessionStorage.setItem(COMPAT_KEY, '1'); } catch { /* ignore */ }
    closeModal();
    renderer = null;
    rendererMode = '';
    rendererImage = null;
    glNoticeShown = true;
    try { draw(); } catch (e) { console.error(e); }
  };
}

function showCull() {
  state.preview = null;
  state.view = 'cull';
  els.viewCull.hidden = false;
  els.viewEdit.hidden = true;
  els.viewLibrary.hidden = true;
  els.viewHome.hidden = true;
  els.viewPresets.hidden = true;
  els.viewSettings.hidden = true;
  setTabs('cull');
  renderStages();
  renderGrid();
  updateToolbar();
  if (location.hash.startsWith('#/cull/smart')) {
    document.title = t('ss.title');
    openSmart();
  } else {
    if (isSmartOpen()) closeSmart();
    document.title = t('title.cull');
  }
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
  if (p?.failed) {
    openPreviewIssue(p);
    return;
  }
  els.export.disabled = true;
  els.export.textContent = t('editor.exporting');
  try {
    const img = await loadImage(p.originalUrl && !p.raw ? p.originalUrl : p.large);
    const edit = ensureEdit(p.id);
    const base = cropSource(orientedSource(img, orientationOf(edit)), normCrop(edit.crop));
    let w = base.width;
    let h = base.height;
    const maxDim = Math.max(w, h);
    if (maxDim > 12000) {
      const s = 12000 / maxDim;
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }
    const canvas = renderToCompat(base, toGL(edit, p), w, h);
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

/* ---------------------------------------------------- before/after video */
function videoCodecList(format, width, height) {
  if (format === 'mp4') {
    // 1080p frames exceed level 3.1's 3600 macroblocks, even at 1:1.
    const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
    const lvl = mbs > 3600 ? '28' : '1F';
    return [`avc1.6400${lvl}`, `avc1.4D40${lvl}`, `avc1.42E0${lvl}`, 'avc1.64001F', 'avc1.42E01F'];
  }
  return ['vp09.00.10.08', 'vp8'];
}

async function pickVideoCodec(format, width, height, bitrate, framerate) {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null;
  for (const codec of videoCodecList(format, width, height)) {
    try {
      const res = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate, framerate });
      if (res.supported) return codec;
    } catch {}
  }
  return null;
}

const WIPE_SPEED = { slow: [0.08, 0.42], normal: [0.15, 0.35], fast: [0.24, 0.26] };

function wipeAt(t, dur, speed = 'normal') {
  const [hold, sweep] = WIPE_SPEED[speed] || WIPE_SPEED.normal;
  const x = clamp(t / Math.max(1e-6, dur), 0, 1);
  if (x < hold) return 1;
  if (x < hold + sweep) return 1 - (x - hold) / sweep;
  if (x < 2 * hold + sweep) return 0;
  return clamp((x - 2 * hold - sweep) / sweep, 0, 1);
}

function drawBATag(ctx, text, x, y, size, align) {
  ctx.save();
  ctx.font = `600 ${Math.round(size * 0.62)}px system-ui, -apple-system, sans-serif`;
  const padX = size * 0.5;
  const padY = size * 0.32;
  const tw = ctx.measureText(text).width;
  const bh = size * 0.62 + padY * 2;
  const bx = align === 'right' ? x - tw - padX * 2 : x;
  ctx.fillStyle = 'rgba(10, 11, 13, 0.55)';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(bx, y - bh / 2, tw + padX * 2, bh, 4);
    ctx.fill();
  } else {
    ctx.fillRect(bx, y - bh / 2, tw + padX * 2, bh);
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + padX, y + 1);
  ctx.restore();
}

function drawCoverRect(ctx, img, dx, dy, dw, dh) {
  const iw = img.width || 1;
  const ih = img.height || 1;
  const s = Math.max(dw / iw, dh / ih);
  const sw = dw / s;
  const sh = dh / s;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, dx, dy, dw, dh);
}

function drawBAFrame(ctx, before, after, w, h, p, vertical, tagBefore, tagAfter, opts = {}) {
  const style = opts.style === 'split' || opts.style === 'fade' ? opts.style : 'wipe';
  const ratio = clamp(Number.isFinite(opts.ratio) ? opts.ratio : 0.5, 0.05, 0.95);
  let pos = 0;
  if (style === 'fade') {
    ctx.drawImage(after, 0, 0, w, h);
    const a = clamp(p, 0, 1);
    if (a >= 1) {
      ctx.drawImage(before, 0, 0, w, h);
    } else if (a > 0) {
      ctx.save();
      ctx.globalAlpha = a;
      ctx.drawImage(before, 0, 0, w, h);
      ctx.restore();
    }
  } else if (style === 'split') {
    ctx.drawImage(after, 0, 0, w, h);
    pos = Math.round(ratio * (vertical ? h : w));
    ctx.save();
    ctx.beginPath();
    if (vertical) ctx.rect(0, 0, w, pos);
    else ctx.rect(0, 0, pos, h);
    ctx.clip();
    if (vertical) drawCoverRect(ctx, before, 0, 0, w, pos);
    else drawCoverRect(ctx, before, 0, 0, pos, h);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    if (vertical) ctx.rect(0, pos, w, h - pos);
    else ctx.rect(pos, 0, w - pos, h);
    ctx.clip();
    if (vertical) drawCoverRect(ctx, after, 0, pos, w, h - pos);
    else drawCoverRect(ctx, after, pos, 0, w - pos, h);
    ctx.restore();
  } else {
    ctx.drawImage(after, 0, 0, w, h);
    pos = Math.round(clamp(p, 0, 1) * (vertical ? h : w));
    if (pos > 0) {
      ctx.save();
      ctx.beginPath();
      if (vertical) ctx.rect(0, 0, w, pos);
      else ctx.rect(0, 0, pos, h);
      ctx.clip();
      ctx.drawImage(before, 0, 0, w, h);
      ctx.restore();
    }
  }
  if (style !== 'fade') {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    if (vertical) ctx.fillRect(0, pos - 1, w, 2);
    else ctx.fillRect(pos - 1, 0, 2, h);
    const cx = vertical ? w / 2 : pos;
    const cy = vertical ? pos : h / 2;
    const r = Math.max(14, Math.round(Math.min(w, h) * 0.016));
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(12, 13, 15, 0.6)';
    ctx.fill();
    ctx.lineWidth = Math.max(2, Math.round(h * 0.0026));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(cx - r * 0.34, cy + dir * r * 0.46);
        ctx.lineTo(cx, cy + dir * r * 0.16);
        ctx.lineTo(cx + r * 0.34, cy + dir * r * 0.46);
      } else {
        ctx.moveTo(cx + dir * r * 0.46, cy - r * 0.34);
        ctx.lineTo(cx + dir * r * 0.16, cy);
        ctx.lineTo(cx + dir * r * 0.46, cy + r * 0.34);
      }
      ctx.lineWidth = Math.max(2, Math.round(h * 0.0032));
      ctx.stroke();
    }
    ctx.restore();
  }
  const size = Math.max(18, Math.round(h * 0.03));
  drawBATag(ctx, tagBefore, size * 0.9, size * 0.95, size, 'left');
  drawBATag(ctx, tagAfter, w - size * 0.9, size * 0.95, size, 'right');
}

function drawJoyWordmark(ctx, w, h, pad) {
  const size = Math.max(16, Math.round(h * 0.03));
  ctx.save();
  ctx.font = `800 ${Math.round(size * 0.72)}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';
  const label = 'JOY STUDIO';
  const tw = ctx.measureText(label).width;
  const boxW = tw + size * 1.5;
  const boxH = size * 1.42;
  const bx = w - pad - boxW;
  const by = h - pad - boxH;
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = 'rgba(10, 11, 13, 0.55)';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, boxH * 0.22);
    ctx.fill();
  } else {
    ctx.fillRect(bx, by, boxW, boxH);
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.fillText(label, bx + size * 0.75, by + boxH / 2 + 1);
  ctx.restore();
}

function drawVideoOverlays(ctx, w, h, watermark, presetName) {
  const pad = Math.round(Math.min(w, h) * 0.038);
  if (presetName) {
    drawBATag(ctx, presetName, pad, h - pad, Math.max(16, Math.round(h * 0.026)), 'left');
  }
  if (watermark === 'joy') {
    drawJoyWordmark(ctx, w, h, pad);
  } else if (watermark && watermark.width) {
    const mw = Math.min(w * 0.18, (h * 0.11 * watermark.width) / watermark.height);
    const mh = (mw * watermark.height) / watermark.width;
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.drawImage(watermark, w - pad - mw, h - pad - mh, mw, mh);
    ctx.restore();
  }
}

/* Minimal WebM (EBML) writer: VP8/VP9 video track, one cluster per keyframe. */
function idBytes(id) {
  if (id > 0xFFFFFF) return Uint8Array.of((id >>> 24) & 255, (id >>> 16) & 255, (id >>> 8) & 255, id & 255);
  if (id > 0xFFFF) return Uint8Array.of((id >>> 16) & 255, (id >>> 8) & 255, id & 255);
  if (id > 0xFF) return Uint8Array.of((id >>> 8) & 255, id & 255);
  return Uint8Array.of(id);
}

function sizeVint(n) {
  let len = 1;
  while (len < 8 && n >= 2 ** (7 * len) - 1) len += 1;
  const out = new Uint8Array(len);
  let v = n;
  for (let i = len - 1; i >= 0; i -= 1) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 1 << (8 - len);
  return out;
}

function joinBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function element(id, payload) {
  const idb = idBytes(id);
  const size = sizeVint(payload.length);
  const out = new Uint8Array(idb.length + size.length + payload.length);
  out.set(idb, 0);
  out.set(size, idb.length);
  out.set(payload, idb.length + size.length);
  return out;
}

function uintPayload(n) {
  const bytes = [];
  let v = Math.max(0, Math.floor(n));
  do {
    bytes.unshift(v % 256);
    v = Math.floor(v / 256);
  } while (v > 0);
  return Uint8Array.from(bytes);
}

function uintEl(id, n) { return element(id, uintPayload(n)); }
function strEl(id, s) { return element(id, new TextEncoder().encode(s)); }
function floatEl(id, n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n, false);
  return element(id, b);
}
function i16(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setInt16(0, n, false);
  return b;
}

function muxWebm({ width, height, codec, fps, durationMs, clusters }) {
  const ebml = element(0x1A45DFA3, joinBytes([
    uintEl(0x4286, 1), uintEl(0x42F7, 1), uintEl(0x42F2, 4), uintEl(0x42F3, 8),
    strEl(0x4282, 'webm'), uintEl(0x4287, 2), uintEl(0x4285, 2),
  ]));
  const info = element(0x1549A966, joinBytes([
    uintEl(0x2AD7B1, 1000000),
    floatEl(0x4489, durationMs),
    strEl(0x4D80, 'JOY STUDIO'),
    strEl(0x5741, 'JOY STUDIO'),
  ]));
  const track = element(0xAE, joinBytes([
    uintEl(0xD7, 1),
    uintEl(0x73C5, Math.floor(Math.random() * 2 ** 32)),
    uintEl(0x83, 1),
    strEl(0x86, codec === 'vp8' ? 'V_VP8' : 'V_VP9'),
    uintEl(0x23E383, Math.round(1e9 / fps)),
    element(0xE0, joinBytes([uintEl(0xB0, width), uintEl(0xBA, height)])),
  ]));
  const clusterEls = clusters.map((c) => element(0x1F43B675, joinBytes([
    uintEl(0xE7, c.time),
    ...c.frames.map((f) => element(0xA3, joinBytes([
      Uint8Array.of(0x81), i16(f.rel), Uint8Array.of(f.key ? 0x80 : 0x00), f.data,
    ]))),
  ])));
  const tracksEl = element(0x1654AE6B, track);
  let cuePos = info.length + tracksEl.length;
  const cueEls = clusterEls.map((el, i) => {
    const cue = element(0xBB, joinBytes([
      uintEl(0xB3, clusters[i].time),
      element(0xB7, joinBytes([uintEl(0xF7, 1), uintEl(0xF1, cuePos)])),
    ]));
    cuePos += el.length;
    return cue;
  });
  const segment = element(0x18538067, joinBytes([
    info, tracksEl, ...clusterEls, element(0x1C53BB6B, joinBytes(cueEls)),
  ]));
  return new Blob([ebml, segment], { type: 'video/webm' });
}

/* Minimal non-fragmented MP4 (ISO BMFF) writer: one AVC1 video track.
   Expects AVCC samples (length-prefixed NAL units) and the encoder's avcC
   description, so the result opens in QuickTime/Safari/Chrome/editors. */
function mp4u16(n) {
  return Uint8Array.of((n >> 8) & 255, n & 255);
}
function mp4u32(n) {
  return Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}
function mp4fourcc(s) {
  return Uint8Array.of(s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3));
}
function mp4box(type, ...parts) {
  const payload = joinBytes(parts);
  return joinBytes([mp4u32(payload.length + 8), mp4fourcc(type), payload]);
}
function mp4full(type, version, flags, ...parts) {
  return mp4box(type, Uint8Array.of(version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255), ...parts);
}
const MP4_MATRIX = joinBytes([
  mp4u32(0x00010000), mp4u32(0), mp4u32(0),
  mp4u32(0), mp4u32(0x00010000), mp4u32(0),
  mp4u32(0), mp4u32(0), mp4u32(0x40000000),
]);

function muxMp4({ width, height, fps, samples, description }) {
  const timescale = 90000;
  const delta = Math.round(timescale / fps);
  const mediaDur = delta * samples.length;
  const movieMs = Math.round((samples.length * 1000) / fps);
  const ftyp = mp4box('ftyp', mp4fourcc('isom'), mp4u32(512), mp4fourcc('isom'), mp4fourcc('iso2'), mp4fourcc('avc1'), mp4fourcc('mp41'));
  const mdatPayload = joinBytes(samples.map((s) => s.data));
  if (mdatPayload.length + 8 > 0xFFFFFFFF) throw new Error('Video exceeds the 4 GB MP4 limit');
  const offsetBase = ftyp.length + 8;
  let cursor = offsetBase;
  const offsets = samples.map((s) => {
    const at = cursor;
    cursor += s.data.length;
    if (at > 0xFFFFFFFF) throw new Error('Video exceeds the 4 GB MP4 limit');
    return at;
  });
  const avc1 = mp4box('avc1',
    new Uint8Array(6), mp4u16(1), new Uint8Array(16),
    mp4u16(width), mp4u16(height),
    mp4u32(0x00480000), mp4u32(0x00480000),
    mp4u32(0), mp4u16(1), new Uint8Array(32),
    mp4u16(0x0018), mp4u16(0xFFFF),
    mp4box('avcC', description));
  const stsd = mp4full('stsd', 0, 0, mp4u32(1), avc1);
  const stts = mp4full('stts', 0, 0, mp4u32(1), mp4u32(samples.length), mp4u32(delta));
  const keyIdx = [];
  samples.forEach((s, i) => { if (s.key) keyIdx.push(i + 1); });
  const stssParts = keyIdx.length && keyIdx.length < samples.length
    ? [mp4full('stss', 0, 0, mp4u32(keyIdx.length), ...keyIdx.map(mp4u32))]
    : [];
  const stsc = mp4full('stsc', 0, 0, mp4u32(1), mp4u32(1), mp4u32(1), mp4u32(1));
  const stsz = mp4full('stsz', 0, 0, mp4u32(0), mp4u32(samples.length), ...samples.map((s) => mp4u32(s.data.length)));
  const stco = mp4full('stco', 0, 0, mp4u32(offsets.length), ...offsets.map(mp4u32));
  const stbl = mp4box('stbl', stsd, stts, ...stssParts, stsc, stsz, stco);
  const vmhd = mp4full('vmhd', 0, 1, mp4u16(0), mp4u16(0), mp4u16(0), mp4u16(0));
  const dinf = mp4box('dinf', mp4full('dref', 0, 0, mp4u32(1), mp4full('url ', 0, 1)));
  const minf = mp4box('minf', vmhd, dinf, stbl);
  const hdlr = mp4full('hdlr', 0, 0, mp4u32(0), mp4fourcc('vide'), mp4u32(0), mp4u32(0), mp4u32(0), new TextEncoder().encode('VideoHandler\0'));
  const mdhd = mp4full('mdhd', 0, 0, mp4u32(0), mp4u32(0), mp4u32(timescale), mp4u32(mediaDur), mp4u16(0x55C4), mp4u16(0));
  const mdia = mp4box('mdia', mdhd, hdlr, minf);
  const tkhd = mp4full('tkhd', 0, 3,
    mp4u32(0), mp4u32(0), mp4u32(1), mp4u32(0), mp4u32(movieMs),
    mp4u32(0), mp4u32(0), mp4u16(0), mp4u16(0), mp4u16(0), mp4u16(0),
    MP4_MATRIX, mp4u32(width * 65536), mp4u32(height * 65536));
  const trak = mp4box('trak', tkhd, mdia);
  const mvhd = mp4full('mvhd', 0, 0,
    mp4u32(0), mp4u32(0), mp4u32(1000), mp4u32(movieMs),
    mp4u32(0x00010000), mp4u16(0x0100), mp4u16(0),
    mp4u32(0), mp4u32(0), MP4_MATRIX,
    mp4u32(0), mp4u32(0), mp4u32(0), mp4u32(0), mp4u32(0), mp4u32(0),
    mp4u32(2));
  const moov = mp4box('moov', mvhd, trak);
  return new Blob([ftyp, mp4u32(mdatPayload.length + 8), mp4fourcc('mdat'), mdatPayload, moov], { type: 'video/mp4' });
}

const VIDEO_TIERS = {
  '1080': { '16:9': [1920, 1080], '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080] },
  '720': { '16:9': [1280, 720], '9:16': [720, 1280], '4:5': [720, 900], '1:1': [720, 720] },
};

function videoDims(aspect, res, baseW, baseH) {
  const tier = VIDEO_TIERS[res === '720' ? '720' : '1080'];
  const fixed = tier[aspect];
  if (fixed) return fixed.slice();
  const long = res === '720' ? 720 : 1080;
  const scale = Math.min(1, long / Math.max(baseW, baseH));
  return [Math.max(2, Math.round((baseW * scale) / 2) * 2), Math.max(2, Math.round((baseH * scale) / 2) * 2)];
}

function makeFramed(base, vw, vh) {
  if (base.width === vw && base.height === vh) return base;
  const framed = document.createElement('canvas');
  framed.width = vw;
  framed.height = vh;
  const fctx = framed.getContext('2d', { alpha: false });
  fctx.imageSmoothingQuality = 'high';
  drawCoverRect(fctx, base, 0, 0, vw, vh);
  return framed;
}

async function photoBase(p) {
  const img = await loadImage(p.originalUrl && !p.raw ? p.originalUrl : p.large);
  const edit = ensureEdit(p.id);
  return { edit, base: cropSource(orientedSource(img, orientationOf(edit)), normCrop(edit.crop)) };
}

/* Renders a before/after clip for one photo or an equal-split sequence.
   Every frame is drawn from the real edits with the same drawBAFrame /
   drawVideoOverlays used by the live preview. */
async function encodeBeforeAfterVideo(p, opts, onProgress, isCancelled) {
  const {
    seconds, aspect = 'orig', wipe = 'h', format = 'mp4', watermark = null, presetName = '',
    style = 'wipe', speed = 'normal', res = '1080', photos = null,
  } = opts || {};
  const list = Array.isArray(photos) && photos.length ? photos : [p];
  const fps = 30;
  const tier = res === '720' ? '720' : '1080';
  const first = await photoBase(list[0]);
  const [vw, vh] = videoDims(aspect, tier, first.base.width, first.base.height);
  const bitrate = Math.min(16_000_000, Math.max(3_000_000, Math.round(vw * vh * fps * (format === 'mp4' ? 0.14 : 0.09))));
  const codec = await pickVideoCodec(format, vw, vh, bitrate, fps);
  if (!codec) throw Object.assign(new Error(t(format === 'mp4' ? 'video.noMp4' : 'video.noCodec')), { code: 'NOCODEC' });

  const totalFrames = Math.max(1, Math.round(seconds * fps));
  const clips = [];
  const rendered = [];
  for (let k = 0; k < list.length; k += 1) {
    const ph = list[k];
    const src = k === 0 ? first : await photoBase(ph);
    const framed = makeFramed(src.base, vw, vh);
    const gl = toGL(src.edit, ph);
    const after = renderToCompat(framed, gl, vw, vh);
    const before = renderToCompat(framed, gl, vw, vh, true);
    rendered.push(after, before);
    clips.push({ before, after, frames: 0 });
  }
  let left = totalFrames;
  for (let k = 0; k < clips.length; k += 1) {
    const n = Math.floor(left / (clips.length - k));
    clips[k].frames = n;
    left -= n;
  }

  const comp = document.createElement('canvas');
  comp.width = vw;
  comp.height = vh;
  const ctx = comp.getContext('2d', { alpha: false });

  const chunks = [];
  let encErr = null;
  let avcDesc = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (format === 'mp4' && !avcDesc && meta?.decoderConfig?.description) {
        avcDesc = Uint8Array.from(new Uint8Array(meta.decoderConfig.description));
      }
      chunks.push({ ts: chunk.timestamp, key: chunk.type === 'key', data });
    },
    error: (e) => { encErr = e; },
  });
  const config = { codec, width: vw, height: vh, bitrate, framerate: fps };
  if (format === 'mp4') config.avc = { format: 'avc' };
  encoder.configure(config);
  const tagBefore = t('editor.beforeTag');
  const tagAfter = t('editor.afterTag');
  const vertical = wipe === 'v';
  let lastKey = -Infinity;
  let cancelled = false;
  let i = 0;
  try {
    for (let k = 0; k < clips.length && !cancelled; k += 1) {
      const clip = clips[k];
      if (!clip.frames) continue;
      const clipDur = clip.frames / fps;
      for (let j = 0; j < clip.frames; j += 1) {
        if (isCancelled?.()) { cancelled = true; break; }
        if (encErr) throw encErr;
        const pFrame = wipeAt(j / fps, clipDur, speed);
        drawBAFrame(ctx, clip.before, clip.after, vw, vh, pFrame, vertical, tagBefore, tagAfter, { style });
        drawVideoOverlays(ctx, vw, vh, watermark, presetName);
        const frame = new VideoFrame(comp, {
          timestamp: Math.round((i * 1e6) / fps),
          duration: Math.round(1e6 / fps),
        });
        const key = i - lastKey >= fps * 2;
        if (key) lastKey = i;
        encoder.encode(frame, { keyFrame: key });
        frame.close();
        i += 1;
        onProgress?.(i, totalFrames);
        if (encoder.encodeQueueSize > 12) {
          while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 8));
        } else {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    }
    if (!cancelled) await encoder.flush();
  } finally {
    if (encoder.state === 'configured') encoder.close();
    for (const c of rendered) c.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  if (cancelled) return null;
  if (encErr) throw encErr;

  const meta = {
    width: vw, height: vh, codec, seconds, style, speed, wipe, res: tier,
    frames: i, photos: clips.length,
  };
  if (format === 'mp4') {
    if (!avcDesc) throw new Error('Encoder did not provide an avcC description');
    const blob = muxMp4({
      width: vw,
      height: vh,
      fps,
      samples: chunks.map((c) => ({ data: c.data, key: c.key })),
      description: avcDesc,
    });
    return { ...meta, blob, format: 'mp4' };
  }

  const clusters = [];
  let cur = null;
  for (const c of chunks) {
    const ms = Math.round(c.ts / 1000);
    if (!cur || (c.key && ms > cur.time) || ms - cur.time > 30000) {
      cur = { time: ms, frames: [] };
      clusters.push(cur);
    }
    cur.frames.push({ rel: ms - cur.time, key: c.key, data: c.data });
  }
  const blob = muxWebm({ width: vw, height: vh, codec, fps, durationMs: Math.round((i / fps) * 1000), clusters });
  return { ...meta, blob, format: 'webm' };
}

window.__joyVideo = {
  version: 59,
  wipeAt, drawBAFrame, drawVideoOverlays, videoDims, encodeBeforeAfterVideo, openVideoExport,
  lastResult: null, lastError: null, ctl: null,
};

function videoSourcePhotos() {
  const ids = [];
  if (state.current) ids.push(state.current);
  for (const id of state.devSel || []) if (!ids.includes(id)) ids.push(id);
  return ids.map((id) => photoById(id)).filter((p) => p && !p.failed);
}

async function openVideoExport() {
  if (!state.current) return;
  const p = photoById(state.current);
  if (!p) return;
  if (p.failed) {
    openPreviewIssue(p);
    return;
  }
  const seqPhotos = videoSourcePhotos().length >= 2 ? videoSourcePhotos() : null;
  const hasWebCodecs = typeof VideoEncoder === 'function' && typeof VideoFrame === 'function';
  const mp4Codec = hasWebCodecs ? await pickVideoCodec('mp4', 1920, 1080, 8_000_000, 30) : null;
  const webmCodec = hasWebCodecs ? await pickVideoCodec('webm', 1280, 720, 4_000_000, 30) : null;
  const anyCodec = !!(mp4Codec || webmCodec);
  const portrait = currentImage && state.current ? (() => { const d = orientedDims(currentImage, ensureEdit(state.current)); return d.h > d.w; })() : false;
  const lastPreset = state.lastPreset ? presetById(state.lastPreset) : null;
  const presetVal = lastPreset ? lastPreset.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;') : '';
  openModal(`<h3>${t('video.title')}</h3>
    <div class="vprev-wrap">
      <div class="vprev-stage"><canvas id="v-preview" width="2" height="2" aria-label="${t('video.preview')}"></canvas></div>
      <div class="vprev-ctl">
        <button class="tbtn" id="v-play" type="button">${t('video.pause')}</button>
        <input type="range" id="v-scrub" min="0" max="1000" value="0" aria-label="${t('video.preview')}">
      </div>
      <p class="mnote" id="v-prev-info">${t('video.preparing')}</p>
      <p class="mnote">${t('video.previewNote')}</p>
    </div>
    <div class="mrow"><label>${t('video.source')}</label><select id="v-source">
      <option value="current" selected>${t('video.sourceCurrent')}</option>
      ${seqPhotos ? `<option value="seq">${esc(t('video.sourceSeq', { n: seqPhotos.length }))}</option>` : ''}
    </select></div>
    ${seqPhotos ? `<p class="mnote" id="v-seq-note" hidden>${esc(t('video.seqNote', { n: seqPhotos.length }))}</p>` : ''}
    <div class="mrow"><label>${t('video.style')}</label><select id="v-style">
      <option value="wipe" selected>${t('video.styleWipe')}</option>
      <option value="split">${t('video.styleSplit')}</option>
      <option value="fade">${t('video.styleFade')}</option>
    </select></div>
    <div class="mrow"><label>${t('video.wipe')}</label><select id="v-wipe">
      <option value="h" selected>${t('video.wipeH')}</option>
      <option value="v">${t('video.wipeV')}</option>
    </select></div>
    <div class="mrow"><label>${t('video.speed')}</label><select id="v-speed">
      <option value="slow">${t('video.speedSlow')}</option>
      <option value="normal" selected>${t('video.speedNormal')}</option>
      <option value="fast">${t('video.speedFast')}</option>
    </select></div>
    <div class="mrow"><label>${t('video.length')}</label><select id="v-len">
      <option value="5" selected>${t('video.secs', { n: 5 })}</option>
      <option value="10">${t('video.secs', { n: 10 })}</option>
      <option value="15">${t('video.secs', { n: 15 })}</option>
    </select></div>
    <div class="mrow"><label>${t('video.aspect')}</label><select id="v-aspect">
      <option value="16:9" ${portrait ? '' : 'selected'}>${t('video.aspect169')}</option>
      <option value="9:16" ${portrait ? 'selected' : ''}>${t('video.aspect916')}</option>
      <option value="4:5">${t('video.aspect45')}</option>
      <option value="1:1">${t('video.aspect11')}</option>
      <option value="orig">${t('video.aspectOrig')}</option>
    </select></div>
    <div class="mrow"><label>${t('video.resolution')}</label><select id="v-res">
      <option value="1080" selected>${t('video.res1080')}</option>
      <option value="720">${t('video.res720')}</option>
    </select></div>
    <div class="mrow"><label>${t('video.format')}</label><select id="v-fmt">
      <option value="mp4" ${mp4Codec ? 'selected' : 'disabled'}>${t('video.fmtMp4')}</option>
      <option value="webm" ${!mp4Codec && webmCodec ? 'selected' : ''} ${webmCodec ? '' : 'disabled'}>${t('video.fmtWebm')}</option>
    </select></div>
    <div class="mrow"><label>${t('video.wmMode')}</label><select id="v-wm-mode">
      <option value="none" selected>${t('video.wmModeNone')}</option>
      <option value="joy">${t('video.wmModeJoy')}</option>
      <option value="logo">${t('video.wmModeLogo')}</option>
    </select></div>
    <div class="mrow" id="v-wm-row" hidden><label>${t('video.wm')}</label>
      <input type="file" id="v-wm-file" accept="image/png,image/jpeg,image/webp" hidden>
      <button class="tbtn" id="v-wm-pick">${t('video.wmPick')}</button>
      <span class="mnote" id="v-wm-name">${t('video.wmNone')}</span>
      <button class="tbtn" id="v-wm-x" hidden>${t('video.wmClear')}</button>
    </div>
    <div class="mrow"><label>${t('video.presetName')}</label>
      <input type="text" id="v-preset" maxlength="40" placeholder="${t('video.presetPh')}" value="${presetVal}">
    </div>
    <p class="mnote" id="v-fmtnote">${mp4Codec ? t('video.noteMp4') : webmCodec ? t('video.noteWebm') : t('video.noCodec')}</p>
    <p class="mnote">${t('video.fps')}</p>
    <p class="mnote">${t('video.noteCover')} ${t('video.noteNoUpscale')}</p>
    <p class="mnote">${t('video.noteRender')}</p>
    <div class="vprog" id="v-prog" hidden><div class="vbar"><i id="v-bar"></i></div><span id="v-progtxt"></span></div>
    <div class="mrow">
      <button class="tbtn primary" id="v-go" ${anyCodec ? '' : 'disabled'}>${t('video.go')}</button>
      <button class="tbtn" id="v-cancel" hidden>${t('video.cancel')}</button>
      <button class="tbtn" id="v-close">${t('video.close')}</button>
    </div>`);
  let cancelFlag = false;
  let wmImg = null;
  const previewEl = $('#v-preview');
  let preview = null;
  let previewToken = 0;
  let previewState = { ready: false, playing: false, time: 0, style: 'wipe', speed: 'normal', aspect: '', res: '', source: 'current', w: 0, h: 0, outW: 0, outH: 0, photos: 1, error: null };
  let rafId = 0;
  let playing = true;
  let playStart = 0;
  let previewTime = 0;
  let presetTimer = 0;

  const opts = () => {
    const wmMode = $('#v-wm-mode').value;
    return {
      seconds: +$('#v-len').value,
      aspect: $('#v-aspect').value,
      res: $('#v-res').value,
      style: $('#v-style').value,
      wipe: $('#v-wipe').value,
      speed: $('#v-speed').value,
      format: $('#v-fmt').value,
      source: $('#v-source').value,
      watermark: wmMode === 'joy' ? 'joy' : wmMode === 'logo' ? wmImg : null,
      presetName: $('#v-preset').value.trim(),
    };
  };

  const paintPreview = (tSec) => {
    if (!preview || !previewEl.isConnected || !previewEl.getContext) return;
    const pctx = previewEl.getContext('2d');
    if (!pctx) return;
    const o = opts();
    const dur = Math.max(0.001, preview.frames / 30);
    const pFrame = wipeAt(tSec, dur, o.speed);
    drawBAFrame(pctx, preview.before, preview.after, preview.w, preview.h, pFrame, o.wipe === 'v', t('editor.beforeTag'), t('editor.afterTag'), { style: o.style });
    drawVideoOverlays(pctx, preview.w, preview.h, o.watermark, o.presetName);
  };

  const tick = (now) => {
    rafId = 0;
    if (!previewEl.isConnected || !preview || !playing) return;
    const dur = Math.max(0.001, preview.frames / 30);
    if (!playStart) playStart = now - previewTime * 1000;
    previewTime = ((now - playStart) / 1000) % dur;
    paintPreview(previewTime);
    const scrub = $('#v-scrub');
    if (scrub) scrub.value = String(Math.round((previewTime / dur) * 1000));
    previewState.time = Math.round(previewTime * 1000) / 1000;
    rafId = requestAnimationFrame(tick);
  };
  const stopPlay = () => { if (rafId) cancelAnimationFrame(rafId); rafId = 0; };
  const startPlay = () => {
    if (!preview || rafId || !previewEl.isConnected) return;
    playing = true;
    playStart = 0;
    const btn = $('#v-play');
    if (btn) btn.textContent = t('video.pause');
    previewState.playing = true;
    rafId = requestAnimationFrame(tick);
  };
  const pausePlay = () => {
    playing = false;
    stopPlay();
    const btn = $('#v-play');
    if (btn) btn.textContent = t('video.play');
    previewState.playing = false;
  };

  const buildPreview = async () => {
    if (!previewEl.isConnected) return;
    const token = ++previewToken;
    const el = $('#v-preview');
    if (!el) return;
    const o = opts();
    const wasPlaying = playing;
    pausePlay();
    previewState.ready = false;
    previewState.error = null;
    const ph = o.source === 'seq' && seqPhotos ? seqPhotos[0] : p;
    let built = null;
    try {
      const { edit, base } = await photoBase(ph);
      if (token !== previewToken || !el.isConnected) return;
      const [vw, vh] = videoDims(o.aspect, o.res, base.width, base.height);
      const s = 360 / Math.max(vw, vh);
      const pvW = Math.max(2, Math.round((vw * s) / 2) * 2);
      const pvH = Math.max(2, Math.round((vh * s) / 2) * 2);
      const framed = makeFramed(base, pvW, pvH);
      const gl = toGL(edit, ph);
      const after = renderToCompat(framed, gl, pvW, pvH);
      const before = renderToCompat(framed, gl, pvW, pvH, true);
      const copy = (src) => {
        const c = document.createElement('canvas');
        c.width = pvW;
        c.height = pvH;
        c.getContext('2d').drawImage(src, 0, 0, pvW, pvH);
        src.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
        return c;
      };
      const beforeC = copy(before);
      const afterC = copy(after);
      const totalFrames = Math.max(1, Math.round(o.seconds * 30));
      const n = o.source === 'seq' && seqPhotos ? seqPhotos.length : 1;
      const firstClip = Math.floor(totalFrames / n) + (totalFrames % n ? 1 : 0);
      built = { before: beforeC, after: afterC, w: pvW, h: pvH, frames: Math.max(1, firstClip), photos: n, outW: vw, outH: vh };
    } catch (err) {
      console.warn('Video preview failed', err);
      if (token !== previewToken) return;
      previewState.error = String(err?.message || err);
      return;
    }
    if (token !== previewToken || !el.isConnected) return;
    preview = built;
    el.width = built.w;
    el.height = built.h;
    previewState = {
      ...previewState, ready: true, style: o.style, speed: o.speed, aspect: o.aspect, res: o.res,
      source: o.source, w: built.w, h: built.h, outW: built.outW, outH: built.outH, photos: built.photos, error: null,
    };
    const info = $('#v-prev-info');
    if (info) info.textContent = t('video.previewInfo', { w: built.outW, h: built.outH });
    previewTime = 0;
    playStart = 0;
    paintPreview(0);
    if (wasPlaying) startPlay();
  };

  const nameEl = $('#v-wm-name');
  const clearBtn = $('#v-wm-x');
  const setWatermark = (file) => {
    wmImg = null;
    clearBtn.hidden = true;
    nameEl.textContent = t('video.wmNone');
    paintPreview(previewTime);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        wmImg = im;
        nameEl.textContent = file.name;
        clearBtn.hidden = false;
        paintPreview(previewTime);
      };
      im.onerror = () => { nameEl.textContent = t('video.wmNone'); };
      im.src = reader.result;
    };
    reader.readAsDataURL(file);
  };
  $('#v-wm-pick').onclick = () => $('#v-wm-file').click();
  $('#v-wm-file').onchange = (e) => setWatermark(e.target.files[0] || null);
  clearBtn.onclick = () => { $('#v-wm-file').value = ''; setWatermark(null); };
  $('#v-wm-mode').onchange = () => {
    $('#v-wm-row').hidden = $('#v-wm-mode').value !== 'logo';
    paintPreview(previewTime);
  };
  $('#v-fmt').onchange = () => {
    $('#v-fmtnote').textContent = $('#v-fmt').value === 'mp4' ? t('video.noteMp4') : t('video.noteWebm');
  };
  const onOption = () => {
    const note = $('#v-seq-note');
    if (note) note.hidden = $('#v-source').value !== 'seq';
    buildPreview();
  };
  for (const id of ['#v-style', '#v-wipe', '#v-speed', '#v-len', '#v-aspect', '#v-res', '#v-source']) {
    $(id).onchange = onOption;
  }
  $('#v-preset').oninput = () => {
    clearTimeout(presetTimer);
    presetTimer = setTimeout(() => paintPreview(previewTime), 120);
  };
  $('#v-play').onclick = () => {
    if (playing) {
      pausePlay();
    } else {
      playStart = 0;
      startPlay();
    }
  };
  $('#v-scrub').oninput = (e) => {
    pausePlay();
    if (!preview) return;
    const dur = Math.max(0.001, preview.frames / 30);
    previewTime = (Number(e.target.value) / 1000) * dur;
    playStart = 0;
    previewState.time = Math.round(previewTime * 1000) / 1000;
    paintPreview(previewTime);
  };
  const closeVideo = () => { stopPlay(); closeModal(); };
  $('#v-close').onclick = closeVideo;
  $('#v-cancel').onclick = () => { cancelFlag = true; };

  window.__joyVideo.ctl = {
    pause: pausePlay,
    play: startPlay,
    at: (tSec) => {
      if (!preview || !previewEl.isConnected) return false;
      pausePlay();
      previewTime = Math.max(0, Number(tSec) || 0);
      playStart = 0;
      previewState.time = previewTime;
      paintPreview(previewTime);
      return true;
    },
    sample: (x, y) => {
      if (!preview || !previewEl.isConnected) return null;
      const d = previewEl.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data;
      return [d[0], d[1], d[2], d[3]];
    },
    get preview() { return { ...previewState }; },
  };
  buildPreview();

  $('#v-go').onclick = async () => {
    const go = $('#v-go');
    const prog = $('#v-prog');
    const bar = $('#v-bar');
    const txt = $('#v-progtxt');
    const cancelBtn = $('#v-cancel');
    const closeBtn = $('#v-close');
    go.disabled = true;
    cancelBtn.hidden = false;
    closeBtn.disabled = true;
    prog.hidden = false;
    bar.style.width = '0%';
    txt.textContent = t('video.preparing');
    window.__joyVideo.lastError = null;
    pausePlay();
    try {
      const o = opts();
      const photos = o.source === 'seq' && seqPhotos ? seqPhotos : null;
      const out = await encodeBeforeAfterVideo(p, { ...o, photos }, (i, n) => {
        bar.style.width = `${((i / n) * 100).toFixed(1)}%`;
        txt.textContent = t('video.rendering', { i, n });
      }, () => cancelFlag);
      if (!out) {
        toast(t('video.cancelled'));
        closeVideo();
        return;
      }
      window.__joyVideo.lastResult = {
        width: out.width, height: out.height, codec: out.codec, seconds: out.seconds, format: out.format,
        style: out.style, speed: out.speed, wipe: out.wipe, res: out.res, frames: out.frames, photos: out.photos, size: out.blob.size,
      };
      const mb = (out.blob.size / 1048576).toFixed(1);
      downloadBlob(out.blob, `${baseFileName(p)}${photos ? '_sequence' : ''}_before-after.${out.format === 'mp4' ? 'mp4' : 'webm'}`);
      toast(t('video.exported', { w: out.width, h: out.height, mb }));
      closeVideo();
    } catch (err) {
      console.error(err);
      window.__joyVideo.lastError = { message: err?.message || String(err), code: err?.code || '' };
      txt.textContent = '';
      prog.hidden = true;
      toast(err?.code === 'NOCODEC' ? t('video.noCodec') : t('video.failed', { msg: err?.message || err }));
      go.disabled = false;
      cancelBtn.hidden = true;
      closeBtn.disabled = false;
      playStart = 0;
      startPlay();
    }
  };
}

/* ---------------------------------------------------------------- imports */
function previewPlaceholder(kind = 'decode') {
  const tag = kind === 'heic' ? 'HEIC' : kind === 'no-preview' ? 'RAW' : kind === 'encode' ? 'MEM' : '!';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#17191d"/><g fill="none" stroke="#4a5160" stroke-width="3"><rect x="84" y="58" width="312" height="186" rx="14"/><path d="M84 208l78-64 62 46 74-68 82 66"/><circle cx="336" cy="96" r="16"/></g><text x="240" y="284" font-family="system-ui,sans-serif" font-size="17" fill="#8a93a2" text-anchor="middle">${tag}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function hydrateLocal(rec) {
  const base = {
    ...rec.meta,
    originalName: rec.originalName,
    raw: !!rec.raw,
    size: rec.size || rec.meta?.size || 0,
    local: true,
  };
  if (!rec.preview || !rec.thumb) {
    const placeholder = previewPlaceholder(rec.meta?.failed?.kind);
    return {
      ...base,
      preview: placeholder,
      thumb: placeholder,
      large: placeholder,
      originalUrl: rec.original ? URL.createObjectURL(rec.original) : null,
      rawBlob: rec.raw && rec.original ? rec.original : null,
      failed: rec.meta?.failed || { kind: 'decode', message: '' },
    };
  }
  const preview = URL.createObjectURL(rec.preview);
  return {
    ...base,
    preview,
    thumb: URL.createObjectURL(rec.thumb),
    large: preview,
    originalUrl: rec.original ? URL.createObjectURL(rec.original) : null,
    rawBlob: rec.raw && rec.original ? rec.original : null,
  };
}

async function importFiles(fileList) {
  const all = [...fileList];
  if (!all.length) return;
  const files = [];
  const issues = [];
  for (const file of all) {
    if (isSupported(file)) files.push(file);
    else issues.push({ name: file.name || '', kind: 'unsupported', stored: false });
  }
  if (!files.length) {
    toast(t('toast.noFiles'), 3200);
    if (issues.length) showImportIssues(issues);
    return;
  }
  toast(t('toast.importing', { n: files.length }), 8000);
  let added = 0;
  let skipped = 0;
  let notStored = 0;
  let pending = 0;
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
    } catch (err) {
      // Never drop an import silently: keep a record (with its original when
      // possible) so the preview can be rebuilt or the reason explained.
      console.warn('Import needs attention', file.name, err);
      let rec = null;
      try { rec = failedImportRecord(file, err); } catch (e) { console.warn(e); }
      if (!rec) {
        skipped += 1;
        issues.push({ name: file.name || '', kind: err?.kind || 'decode', stored: false });
        continue;
      }
      try {
        await putLocal(rec);
      } catch (e) {
        console.warn('Failed import kept in memory only', e);
        notStored += 1;
      }
      photos.push(hydrateLocal(rec));
      newIds.add(rec.meta.id);
      added += 1;
      pending += 1;
      issues.push({ name: file.name || '', kind: rec.meta.failed.kind, id: rec.meta.id, stored: !!rec.original });
    }
  }
  if (!added) {
    toast(t('toast.noFiles'), 3200);
    if (issues.length) showImportIssues(issues);
    return;
  }
  afterImport(newIds, added, skipped, notStored, pending);
  if (issues.length) showImportIssues(issues);
}

function pfailReason(kind) {
  const key = `pfail.${kind}`;
  const val = t(key);
  return val === key ? t('pfail.unknown') : val;
}

function showImportIssues(issues) {
  const rows = issues.slice(0, 14)
    .map((it) => `<li><b>${esc(it.name || '?')}</b><span>${esc(pfailReason(it.kind))}</span></li>`)
    .join('');
  const storedIds = issues.filter((it) => it.id && it.stored).map((it) => it.id);
  openModal(`<h3>${esc(t('pfail.issuesTitle', { n: issues.length }))}</h3>
    <p class="mnote">${esc(t('pfail.issuesNote'))}</p>
    <ul class="pfail-list">${rows}${issues.length > 14 ? '<li>…</li>' : ''}</ul>
    <div class="fin-actions">
      <button class="tbtn" id="pfi-close">${t('pfail.close')}</button>
      ${storedIds.length ? `<button class="tbtn primary" id="pfi-retry">${t('pfail.retryAll')}</button>` : ''}
    </div>`);
  $('#pfi-close').onclick = closeModal;
  const btn = $('#pfi-retry');
  if (btn) {
    btn.onclick = async () => {
      closeModal();
      let ok = 0;
      for (const id of storedIds) {
        if (await retryPreview(id, { quiet: true })) ok += 1;
      }
      toast(ok ? t('pfail.retryOkN', { n: ok }) : t('pfail.retryFail'), 3200);
    };
  }
}

async function retryPreview(id, opts = {}) {
  const p = photoById(id);
  if (!p) return false;
  let rec = null;
  try { rec = await getLocal(id); } catch { /* storage unavailable */ }
  if (!rec) {
    if (!opts.quiet) toast(t('pfail.notStored'), 3200);
    return false;
  }
  if (!rec.original && rec.meta?.handle) {
    try { rec.original = await rec.meta.handle.getFile(); } catch { /* permission or file gone */ }
  }
  if (!rec.original) {
    if (!opts.quiet) {
      toast(t('pfail.noOriginal'), 4200);
      fileInput?.click();
    }
    return false;
  }
  const detach = () => {
    for (const u of [p.preview, p.thumb, p.large, p.originalUrl]) {
      if (u && String(u).startsWith('blob:')) {
        try { URL.revokeObjectURL(u); } catch { /* ignore */ }
      }
    }
  };
  try {
    const fresh = await importFile(rec.original, {
      id,
      path: rec.meta?.file,
      srcName: rec.meta?.srcName,
      handle: rec.meta?.handle || null,
      dir: rec.meta?.dir || null,
    });
    fresh.meta.title = rec.meta?.title || fresh.meta.title;
    await putLocal(fresh);
    detach();
    const np = hydrateLocal(fresh);
    const idx = photos.findIndex((x) => x.id === id);
    if (idx >= 0) photos[idx] = np;
    resort();
    if (state.view === 'edit' && state.current === id) enterEdit(id);
    else if (state.view === 'library') renderLibrary();
    else if (state.view === 'cull') {
      renderStages();
      if (cull.view === 'viewer') renderViewer();
      else renderGrid();
    }
    if (!opts.quiet) toast(t('pfail.retryOk'), 2600);
    return true;
  } catch (err) {
    console.warn('Preview retry failed', err);
    const failed = failedImportRecord(rec.original, err, { id, path: rec.meta?.file });
    failed.meta.title = rec.meta?.title || failed.meta.title;
    try { await putLocal(failed); } catch { /* memory only */ }
    detach();
    const np = hydrateLocal(failed);
    const idx = photos.findIndex((x) => x.id === id);
    if (idx >= 0) photos[idx] = np;
    if (state.view === 'library') renderLibrary();
    else if (state.view === 'cull') {
      renderStages();
      if (cull.view === 'viewer') renderViewer();
      else renderGrid();
    }
    if (!opts.quiet) {
      toast(t('pfail.retryFail'), 3000);
      openPreviewIssue(np, err);
    }
    return false;
  }
}

function flashLibraryCard(selector) {
  let left = 80;
  const tick = () => {
    const el = els.libGrid.querySelector(selector);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      el.classList.add('flash');
      window.setTimeout(() => el.classList.remove('flash'), 1800);
    } else if (--left > 0) {
      requestAnimationFrame(tick);
    }
  };
  requestAnimationFrame(tick);
}

function afterImport(newIds, added, skipped, notStored, pending = 0) {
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
  if (state.view === 'library') {
    lib.sel.clear();
    lib.stack = [];
    if (libCollection === 'edited' || libCollection === 'trash') {
      libCollection = 'all';
      saveLibCollection();
    }
    renderLibrary();
    const findHit = () => groupPairs(collectionList()).find((g) => g.members.some((m) => newIds.has(m.id)));
    let hit = findHit();
    if (!hit && lib.search) {
      lib.search = '';
      els.libSearch.value = '';
      renderLibrary();
      hit = findHit();
    }
    if (hit) flashLibraryCard(`[data-pid="${CSS.escape(hit.lead.id)}"]`);
  }
  if (state.view === 'home') renderHome();
  else if (state.view === 'presets') renderPresetsView();
  buildFilmstrip();
  if (state.view === 'edit' && !state.current && photos.length) {
    enterEdit((sorted[0] || photos[0]).id);
  }
  updateEditTab();
  updateStatus();
  let message = pending
    ? t('toast.importedIssues', { n: added, pending })
    : skipped
      ? t('toast.importedSkip', { n: added, skipped })
      : tN('toast.imported', added);
  if (notStored) message += ` ${t('toast.notStored', { n: notStored })}`;
  toast(message, 3600);
  computeSharpness();
}

async function importProjectFolder() {
  if (!canUseFs()) {
    folderInput?.click();
    return;
  }
  let root = null;
  try {
    root = await window.showDirectoryPicker({ id: 'joy-project', mode: 'read' });
  } catch (err) {
    if (err?.name !== 'AbortError') console.warn('Folder picker failed', err);
    return;
  }
  if (!(await ensurePermission(root, 'read'))) {
    toast(t('lib.denied'), 3000);
    return;
  }
  toast(t('lib.scanning'), 12000);
  let items = [];
  try {
    items = await walkProject(root);
  } catch (err) {
    console.error(err);
    toast(t('lib.openFail'), 3200);
    return;
  }
  if (!items.length) {
    toast(t('toast.noFiles'), 3200);
    return;
  }
  toast(t('toast.importing', { n: items.length }), 12000);
  let added = 0;
  let skipped = 0;
  const newIds = new Set();
  const issues = [];
  for (const item of items) {
    try {
      const rec = await importFile(item.file, {
        keepOriginal: false,
        handle: item.handle,
        dir: item.dir,
        path: item.path,
        project: true,
        srcName: root.name,
      });
      try {
        await putLocal(rec);
      } catch (err) {
        console.warn('Import kept in memory only', err);
      }
      const p = hydrateLocal(rec);
      photos.push(p);
      newIds.add(p.id);
      added += 1;
    } catch (err) {
      let rec = null;
      try {
        rec = failedImportRecord(item.file, err, {
          keepOriginal: false,
          handle: item.handle,
          dir: item.dir,
          path: item.path,
          project: true,
          srcName: root.name,
        });
      } catch { /* reason still reported below */ }
      if (rec) {
        try { await putLocal(rec); } catch { /* memory only */ }
        photos.push(hydrateLocal(rec));
        newIds.add(rec.meta.id);
        added += 1;
        issues.push({ name: item.file.name, kind: rec.meta.failed.kind, id: rec.meta.id, stored: true });
      } else {
        skipped += 1;
        issues.push({ name: item.file.name, kind: err?.kind || 'decode', stored: false });
      }
    }
  }
  if (!added) {
    toast(t('toast.noFiles'), 3200);
    if (issues.length) showImportIssues(issues);
    return;
  }
  toast(t('lib.projectAdded', { name: root.name }), 2400);
  if (issues.length) showImportIssues(issues);
  afterImport(newIds, added, skipped, 0);
}

function setupImportInputs() {
  const rawExt = '.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2,.pef,.srw,.3fr,.x3f,.rwl,.nrw';
  fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.id = 'joy-file-input';
  fileInput.accept = `image/*,.heic,.heif,${rawExt}`;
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
  if (isSmartOpen()) rerenderSmartSort();
  syncSettingsButtons();
  buildPanel();
  rerenderCoach();
  renderGuidanceStrip();
  renderStages();
  if (state.current) {
    syncPanel();
    renderPresets();
    const p = photoById(state.current);
    if (p) updateMeta(p);
  }
  if (state.view === 'library') {
    renderLibrary();
    document.title = t('title.library');
  } else if (state.view === 'home') {
    renderHome();
    document.title = t('title.home');
  } else if (state.view === 'presets') {
    renderPresetsView();
    document.title = t('title.presets');
  } else if (state.view === 'settings') {
    renderSettingsPane();
    document.title = t('title.settings');
  } else if (state.view === 'cull') {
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
/* ----------------------------------------------------------- Smart Sort bridge */
const smartBridge = {
  async addApproved(recs) {
    const out = { ids: [], stored: 0, failed: 0 };
    for (const rec of recs) {
      try {
        await putLocal(rec);
        out.stored++;
      } catch (err) {
        out.failed++;
        out.error = String(err?.message || err).slice(0, 200);
        continue;
      }
      try {
        const p = hydrateLocal(rec);
        const i = photos.findIndex((x) => x.id === p.id);
        if (i >= 0) photos[i] = p;
        else photos.push(p);
        out.ids.push(p.id);
      } catch (err) {
        out.failed++;
        out.error = String(err?.message || err).slice(0, 200);
      }
    }
    if (out.ids.length) {
      resort();
      buildFilmstrip();
      computeSharpness();
      updateStatus();
      if (state.view === 'library') renderLibrary();
      if (state.view === 'cull') { renderGrid(); updateToolbar(); }
    }
    return out;
  },
  async registerFolder(handle, name) {
    try {
      const rec = await registerLibraryFolder(handle, name);
      return rec ? { id: rec.id, name: rec.name } : null;
    } catch (err) {
      console.warn('Smart Sort folder registration failed', err);
      return null;
    }
  },
  toast(msg) { toast(msg, 3200); },
  closeSmart() {
    closeSmart();
    if (location.hash.startsWith('#/cull/smart')) location.hash = '#/cull';
    else showCull();
  },
  openCatalog() { location.hash = '#/library'; },
  openEdit(id) { openPhoto(id); },
};

function bindEvents() {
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
  els.developBtn.addEventListener('click', () => {
    const list = currentList();
    const p = list[cull.cursor] || photoById(state.selected);
    if (p) openPhoto(p.id);
  });

  els.addFiles.addEventListener('click', () => fileInput?.click());
  els.addFolder.addEventListener('click', () => {
    if (canUseFs()) importProjectFolder();
    else folderInput?.click();
  });
  els.finalizeBtn.addEventListener('click', openFinalize);
  els.deleteBtn.addEventListener('click', removeCurrentFromCull);

  els.libImport.addEventListener('click', importFolderToLibrary);
  els.libNew.addEventListener('click', createLibraryFolder);
  els.libCache.addEventListener('click', openCacheDialog);
  els.libImportPhotos.addEventListener('click', () => fileInput?.click());
  els.libSelAll.addEventListener('click', () => setSelection('all'));
  els.libSelNone.addEventListener('click', () => setSelection('none'));
  els.libSelInvert.addEventListener('click', () => setSelection('invert'));
  els.libSelClear.addEventListener('click', () => { lib.sel.clear(); renderLibrary(); });
  els.libSelMove.addEventListener('click', () => moveSelected([...lib.sel]));
  els.libSelExport.addEventListener('click', () => exportSelected([...lib.sel]));
  els.libSelRemove.addEventListener('click', () => removeSelected([...lib.sel]));
  els.libSelDel.addEventListener('click', () => softDeletePhotos([...lib.sel]));
  els.libSearch.addEventListener('input', () => {
    clearTimeout(libSearchTimer);
    libSearchTimer = window.setTimeout(renderLibrary, 140);
  });
  els.libSort.addEventListener('change', () => {
    lib.sort = els.libSort.value;
    renderLibrary();
  });
  for (const b of els.libDensity) {
    b.addEventListener('click', () => {
      libDensity = b.dataset.density;
      saveDensity();
      applyGridPrefs();
    });
  }
  els.libDates?.addEventListener('change', () => {
    libShowDates = !!els.libDates.checked;
    saveDates();
    renderLibrary();
  });
  els.libNav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-libview]');
    if (b) setLibCollection(b.dataset.libview);
  });
  const bindBarMenu = (btn, menu) => {
    if (!btn || !menu) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.hidden;
      closeBarMenus();
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      btn.classList.toggle('on', open);
    });
  };
  bindBarMenu(els.libMore, els.libMenu);
  bindBarMenu(els.cullMore, els.cullMenu);
  els.pickCurrent?.addEventListener('click', () => {
    const list = currentList();
    const p = list[cull.cursor];
    if (p) pickAction(p.id, 'pick');
  });
  els.btnCine?.addEventListener('click', () => {
    if (cull.view === 'viewer' && cull.cine) setCine(false);
    else openCine();
  });
  const paintRawModes = () => {
    for (const b of document.querySelectorAll('[data-rawmode]')) {
      const on = b.dataset.rawmode === rawMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
  };
  paintRawModes();
  for (const b of document.querySelectorAll('[data-rawmode]')) {
    b.addEventListener('click', () => {
      rawMode = RAW_MODES.includes(b.dataset.rawmode) ? b.dataset.rawmode : 'both';
      saveRawMode();
      paintRawModes();
      closeBarMenus();
      renderLibrary();
    });
  }
  els.libIntro.addEventListener('click', (e) => {
    if (e.target.closest('#lib-trash-empty')) openPurgeDialog(Object.keys(trash));
  });
  els.libCrumbs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-crumb]');
    if (!btn) return;
    if (btn.dataset.crumb === 'back') {
      goCrumb(lib.stack.length - 2);
      return;
    }
    goCrumb(+btn.dataset.crumb);
  });
  els.libGrid.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.lib-loose, .lib-photo, .fcard');
    if (!card) return;
    e.preventDefault();
    closeCtxMenu();
    if (card.classList.contains('lib-loose')) {
      photoContextMenu(`p:${card.dataset.pid}`, e.clientX, e.clientY);
      return;
    }
    if (card.classList.contains('lib-photo')) {
      photoContextMenu(`f:${card.dataset.photo}`, e.clientX, e.clientY);
      return;
    }
    if (card.dataset.fid) folderContextMenu(card.dataset.fid, e.clientX, e.clientY);
    else if (card.dataset.sub) subContextMenu(card.dataset.sub, e.clientX, e.clientY);
  });
  els.libGrid.addEventListener('click', (e) => {
    closeCtxMenu();
    const addEmpty = e.target.closest('[data-empty-add]');
    if (addEmpty) {
      if (addEmpty.dataset.emptyAdd === 'folder') els.libImport.click();
      else els.libImportPhotos.click();
      return;
    }
    const restore = e.target.closest('[data-trash-restore]');
    if (restore) { restorePhoto(restore.dataset.trashRestore); return; }
    const purge = e.target.closest('[data-trash-purge]');
    if (purge) { openPurgeDialog([purge.dataset.trashPurge]); return; }
    const pair = e.target.closest('[data-pair-split]');
    if (pair) { openPairModal(pair.dataset.pairSplit); return; }
    const sel = e.target.closest('[data-sel]');
    if (sel) {
      e.stopPropagation();
      toggleLibSel(sel.dataset.sel);
      return;
    }
    const pmenu = e.target.closest('[data-pmenu]');
    if (pmenu) {
      e.stopPropagation();
      const r = pmenu.getBoundingClientRect();
      photoContextMenu(pmenu.dataset.pmenu, r.left, r.bottom + 4);
      return;
    }
    const menu = e.target.closest('[data-menu]');
    if (menu) { openFolderMenu(menu.dataset.menu); return; }
    const open = e.target.closest('[data-open]');
    if (open) { openRegisteredFolder(open.dataset.open); return; }
    const sub = e.target.closest('[data-sub]');
    if (sub) {
      const handle = lib.subs.find((s) => s.name === sub.dataset.sub);
      if (handle) enterSub(handle);
      return;
    }
    const loose = e.target.closest('.lib-loose');
    if (loose) {
      lib.focus = `p:${loose.dataset.pid}`;
      if (e.ctrlKey || e.metaKey) selToggle(`p:${loose.dataset.pid}`);
      else openPhoto(loose.dataset.pid);
      return;
    }
    const photo = e.target.closest('.lib-photo');
    if (photo) {
      lib.focus = `f:${photo.dataset.photo}`;
      if (e.ctrlKey || e.metaKey) { selToggle(`f:${photo.dataset.photo}`); return; }
      const entry = lib.files.find((f) => f.name === photo.dataset.photo);
      if (entry) openLibraryPhoto(entry);
    }
  });

  els.libGrid.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.lib-loose');
    if (!card) return;
    let keys;
    if (lib.sel.has(`p:${card.dataset.pid}`)) keys = [...lib.sel].filter((k) => k.startsWith('p:'));
    else {
      const pair = [...pairIndex.values()].find((ids) => ids.includes(card.dataset.pid));
      keys = pair ? pair.map((id) => `p:${id}`) : [`p:${card.dataset.pid}`];
    }
    e.dataTransfer.setData('application/x-joy-photos', JSON.stringify(keys));
    e.dataTransfer.effectAllowed = 'move';
  });
  els.libGrid.addEventListener('dragover', (e) => {
    const card = e.target.closest('.fcard[data-fid]');
    if (!card || !e.dataTransfer.types.includes('application/x-joy-photos')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    card.classList.add('drop');
  });
  els.libGrid.addEventListener('dragleave', (e) => {
    const card = e.target.closest('.fcard[data-fid]');
    if (card && !card.contains(e.relatedTarget)) card.classList.remove('drop');
  });
  els.libGrid.addEventListener('drop', (e) => {
    const card = e.target.closest('.fcard[data-fid]');
    if (!card) {
      for (const c of els.libGrid.querySelectorAll('.fcard.drop')) c.classList.remove('drop');
      return;
    }
    e.preventDefault();
    card.classList.remove('drop');
    let keys = [];
    try { keys = JSON.parse(e.dataTransfer.getData('application/x-joy-photos') || '[]'); } catch { /* ignore */ }
    const f = lib.folders.find((x) => x.id === card.dataset.fid);
    if (f && keys.length) performMove(keys, f);
  });
  els.libGrid.addEventListener('pointerover', (e) => {
    const card = e.target.closest('.fcard[data-fid]');
    if (!card) return;
    scheduleFolderHover(card);
  });
  els.libGrid.addEventListener('pointerout', (e) => {
    const card = e.target.closest('.fcard[data-fid]');
    if (!card || card.contains(e.relatedTarget)) return;
    cancelFolderHover();
  });
  els.libGrid.addEventListener('scroll', cancelFolderHover, { passive: true });

  document.addEventListener('pointerdown', (e) => {
    if (els.libMenu && !els.libMenu.hidden && !els.libMenu.contains(e.target) && !els.libMore?.contains(e.target)) closeBarMenus();
    if (els.cullMenu && !els.cullMenu.hidden && !els.cullMenu.contains(e.target) && !els.cullMore?.contains(e.target)) closeBarMenus();
    if (els.ctxMenu.hidden) return;
    if (els.ctxMenu.contains(e.target)) return;
    closeCtxMenu();
  }, true);
  window.addEventListener('resize', closeCtxMenu);
  window.addEventListener('blur', closeCtxMenu);

  els.grid.addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-empty-add]');
    if (addBtn) {
      e.preventDefault();
      if (addBtn.dataset.emptyAdd === 'folder') importProjectFolder();
      else fileInput?.click();
      return;
    }
    const card = e.target.closest('.card');
    if (!card) return;
    const i = +card.dataset.i;
    if (e.target.closest('[data-lbl]')) {
      e.stopPropagation();
      setLabel(card.dataset.id, e.target.closest('[data-lbl]').dataset.lbl);
      return;
    }
    if (e.target.closest('[data-pick]')) {
      e.stopPropagation();
      cull.cursor = i;
      const id = card.dataset.id;
      pickAction(id, stageSet(cull.round).has(id) ? 'unmark' : 'pick');
      return;
    }
    if (e.target.closest('[data-reject]')) {
      e.stopPropagation();
      cull.cursor = i;
      pickAction(card.dataset.id, cull.rejects.has(card.dataset.id) ? 'unmark' : 'reject');
      return;
    }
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
  els.vDelete.addEventListener('click', removeCurrentFromCull);
  els.vDevelop.addEventListener('click', () => {
    const list = currentList();
    const idx = viewIdx();
    if (!idx.length) return;
    const id = list[idx[0]].id;
    closeViewer();
    openPhoto(id);
  });
  els.rejectBatch.addEventListener('click', openRejectedDialog);
  els.labelsBtn.addEventListener('click', openLabelsDialog);
  els.keysBtn.addEventListener('click', openHelp);
  els.vSwap.addEventListener('click', swapPinned);
  els.vStrip.addEventListener('click', toggleStrip);
  els.vFull.addEventListener('click', () => setCine(!cull.cine));
  els.vstrip.addEventListener('click', (e) => {
    const b = e.target.closest('[data-vsc]');
    if (!b) return;
    cull.cursor = +b.dataset.vsc;
    cull.zoom = false;
    if (cull.pinMode) {
      cull.pinMode = false;
      cull.group = false;
      cull.n = 1;
    }
    renderViewer();
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && cull.cine) setCine(false);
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
    if (!item) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const id = item.dataset.id;
      if (id === state.current) { state.devSel.delete(id); } else if (state.devSel.has(id)) state.devSel.delete(id);
      else state.devSel.add(id);
      updateFilmstrip();
      return;
    }
    state.devSel.clear();
    openPhoto(item.dataset.id);
  });

  els.canvasWrap.addEventListener('pointerdown', (e) => {
    if (state.wbPick) {
      e.preventDefault();
      wbPickAt(e.clientX, e.clientY);
      setWBPick(false);
      return;
    }
    startHoldOriginal(e);
  });
  for (const evt of ['pointerup', 'pointercancel']) {
    els.canvasWrap.addEventListener(evt, endHoldOriginal);
  }
  els.canvasWrap.addEventListener('lostpointercapture', endHoldOriginal);

  els.cropBtn.addEventListener('click', () => setCrop(!state.cropMode));
  els.compareBtn.addEventListener('click', () => setCompare(!state.compare));
  els.cropDone.addEventListener('click', () => setCrop(false));
  els.cropReset.addEventListener('click', () => {
    if (!state.current) return;
    const before = cloneEdit(ensureEdit(state.current));
    state.cropAspect = 0;
    els.cropAspect.value = 'free';
    ensureEdit(state.current).crop = { ...FULL_CROP };
    saveSoon();
    commitHistory(state.current, 'hist.crop', before);
    layoutCrop();
  });
  els.cropGuide.addEventListener('click', () => {
    state.guide = GUIDE_ORDER[(GUIDE_ORDER.indexOf(state.guide) + 1) % GUIDE_ORDER.length];
    drawGuides();
  });
  els.cropAspect.addEventListener('change', setAspect);
  els.cropUi.addEventListener('pointerdown', cropDown);
  els.cropUi.addEventListener('pointermove', cropMove);
  els.cropUi.addEventListener('pointerup', cropUp);
  els.cropUi.addEventListener('pointercancel', cropUp);
  els.ba.addEventListener('pointerdown', (e) => {
    if (!state.compare) return;
    e.preventDefault();
    els.ba.setPointerCapture(e.pointerId);
    baSet(e.clientX);
  });
  els.ba.addEventListener('pointermove', (e) => {
    if (!state.compare || !e.buttons) return;
    baSet(e.clientX);
  });

  els.reset.addEventListener('click', () => {
    if (!state.current) return;
    const id = state.current;
    toggleDevMenu(false);
    openModal(`<h3>${esc(t('editor.resetConfirmTitle'))}</h3>
      <p class="mnote">${esc(t('editor.resetConfirmNote'))}</p>
      <div class="fin-actions">
        <button class="tbtn" id="rs-cancel">${esc(t('fin.cancel'))}</button>
        <button class="tbtn danger" id="rs-go">${esc(t('editor.reset'))}</button>
      </div>`);
    $('#rs-cancel').onclick = closeModal;
    $('#rs-go').onclick = () => {
      const before = cloneEdit(ensureEdit(id));
      state.cropAspect = 0;
      state.zoom100 = false;
      els.cropAspect.value = 'free';
      applyEdit(ensureEdit(id), newEdit());
      commitHistory(id, 'editor.reset', before);
      syncPanel();
      renderPresets();
      scheduleRender();
      saveSoon();
      closeModal();
      toast(t('toast.reset'));
    };
  });

  els.fitBtn?.addEventListener('click', () => setZoom100(false));
  els.zoomBtn?.addEventListener('click', () => setZoom100(!state.zoom100));
  els.gridBtn?.addEventListener('click', () => setGrid(!state.showGrid));
  els.fullBtn?.addEventListener('click', toggleFullscreen);
  els.moreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleDevMenu();
  });
  document.addEventListener('click', (e) => {
    if (els.devMenu && !els.devMenu.hidden && !e.target.closest('#dev-menu, #btn-more')) toggleDevMenu(false);
  });
  document.addEventListener('fullscreenchange', () => {
    syncDevTools();
    scheduleRender();
  });
  if (els.originalBtn) {
    els.originalBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { els.originalBtn.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      startHoldOriginal(e);
    });
    const end = () => endHoldOriginal();
    els.originalBtn.addEventListener('pointerup', end);
    els.originalBtn.addEventListener('pointercancel', end);
    els.originalBtn.addEventListener('lostpointercapture', end);
  }
  const syncFlipButtons = () => {
    if (!state.current) return;
    const ed = ensureEdit(state.current);
    els.flipH?.classList.toggle('on', ed.flipH);
    els.flipV?.classList.toggle('on', ed.flipV);
    const ori = orientationOf(ed);
    if (els.rotCcw) { els.rotCcw.classList.toggle('on', ori === 3); els.rotCcw.setAttribute('aria-pressed', String(ori === 3)); }
    if (els.rotCw) { els.rotCw.classList.toggle('on', ori === 1); els.rotCw.setAttribute('aria-pressed', String(ori === 1)); }
    if (els.rot180) { els.rot180.classList.toggle('on', ori === 2); els.rot180.setAttribute('aria-pressed', String(ori === 2)); }
    els.geomLock.checked = state.geomLock;
  };
  const rotateCropRect = (c, step) => {
    const q = ((step % 4) + 4) % 4;
    if (q === 1) return { x: 1 - (c.y + c.h), y: c.x, w: c.h, h: c.w };
    if (q === 2) return { x: 1 - (c.x + c.w), y: 1 - (c.y + c.h), w: c.w, h: c.h };
    if (q === 3) return { x: c.y, y: 1 - (c.x + c.w), w: c.h, h: c.w };
    return c;
  };
  const rotateQuarter = (step) => {
    if (!state.current) return;
    const id = state.current;
    const ed = ensureEdit(id);
    const before = cloneEdit(ed);
    ed.orientation = (orientationOf(ed) + step + 4) % 4;
    if (!isFullCrop(ed.crop)) ed.crop = normCrop(rotateCropRect(normCrop(ed.crop), step));
    commitHistory(id, 'hist.geom', before);
    rendererImage = null;
    croppedCache = { key: '', src: null };
    syncFlipButtons();
    syncPanel();
    updateMeta(photoById(id));
    scheduleRender();
    saveSoon();
  };
  els.rotCw?.addEventListener('click', () => rotateQuarter(1));
  els.rotCcw?.addEventListener('click', () => rotateQuarter(3));
  els.rot180?.addEventListener('click', () => rotateQuarter(2));
  els.flipH?.addEventListener('click', () => {
    if (!state.current) return;
    const id = state.current;
    const ed = ensureEdit(id);
    const before = cloneEdit(ed);
    ed.flipH = !ed.flipH;
    commitHistory(id, 'hist.geom', before);
    syncFlipButtons();
    scheduleRender();
    saveSoon();
  });
  els.flipV?.addEventListener('click', () => {
    if (!state.current) return;
    const id = state.current;
    const ed = ensureEdit(id);
    const before = cloneEdit(ed);
    ed.flipV = !ed.flipV;
    commitHistory(id, 'hist.geom', before);
    syncFlipButtons();
    scheduleRender();
    saveSoon();
  });
  els.geomLock?.addEventListener('change', () => {
    state.geomLock = els.geomLock.checked;
  });
  syncFlipButtons();

  els.copyBtn.addEventListener('click', () => { toggleDevMenu(false); openCopyDialog(); });
  els.pasteBtn.addEventListener('click', () => { toggleDevMenu(false); openPasteDialog(); });
  els.versionsBtn.addEventListener('click', () => { toggleDevMenu(false); openVersions(); });

  els.export.addEventListener('click', exportPhoto);
  els.exportVideo.addEventListener('click', openVideoExport);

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
    if (!$('#pv-modal')?.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closePresetPreview(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); pvmStep(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); pvmStep(-1); }
      return;
    }
    if (!els.ctxMenu.hidden) {
      if (e.key === 'Escape') closeCtxMenu();
      return;
    }
    if (!els.modal.hidden) {
      if (e.key === 'Escape') closeModal();
      return;
    }
    if (els.tour && !els.tour.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); endTour({ done: false }); }
      return;
    }
    if (qlOpen()) { quickLookKey(e); return; }
    if (e.target instanceof Element && e.target.closest('input, textarea, select, .slider')) return;
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 's' && photos.length) {
        e.preventDefault();
        openSave();
      } else if (k === 'a' && state.view === 'library') {
        e.preventDefault();
        setSelection('all');
      } else if (k === 'z' && state.view === 'edit') {
        e.preventDefault();
        if (e.shiftKey) redoEdit();
        else undoEdit();
      } else if (k === 'y' && state.view === 'edit') {
        e.preventDefault();
        redoEdit();
      } else if (k === 'z' && state.view === 'cull' && !e.shiftKey) {
        e.preventDefault();
        undoLast();
      } else if (e.shiftKey && k === 'c' && state.view === 'edit') {
        e.preventDefault();
        openCopyDialog();
      } else if (e.shiftKey && k === 'v' && state.view === 'edit') {
        e.preventDefault();
        openPasteDialog();
      }
      return;
    }
    if (e.altKey) return;
    if (e.shiftKey && state.view === 'cull' && /^Digit[0-5]$/.test(e.code)) {
      const id = focusedId();
      if (id) {
        e.preventDefault();
        const n = +e.code.slice(5);
        setLabel(id, n ? LABEL_COLORS[n - 1][0] : '');
      }
      return;
    }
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
    if (state.view === 'library') {
      if (e.key === ' ') { e.preventDefault(); openQuickLook(); }
      else if (e.key === 'Escape' && lib.sel.size) { lib.sel.clear(); renderLibrary(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && lib.sel.size) { e.preventDefault(); softDeletePhotos([...lib.sel]); }
      return;
    }
    if (state.view === 'edit') {
      if (e.key === 'Escape') {
        if (state.wbPick) setWBPick(false);
        else if (state.cropMode) setCrop(false);
        else if (state.compare) setCompare(false);
        else if (isCoachOpen()) closeCoach();
        else location.hash = '#/cull';
      } else if (e.key === 'ArrowRight') { e.preventDefault(); stepPhoto(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepPhoto(-1); }
      else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); setCrop(!state.cropMode); }
      else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); setCompare(!state.compare); }
      else if (e.key === '\\') {
        e.preventDefault();
        if (!state.compare && !state.cropMode) setBypass(true);
      }
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === '\\' && state.view === 'edit' && !state.compare && !state.cropMode) setBypass(false);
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
    openCine();
  } else if (k === 'p' || k === 'P') {
    e.preventDefault();
    pickAction(list[cull.cursor].id, 'pick');
  } else if (k === 'x' || k === 'X') {
    e.preventDefault();
    pickAction(list[cull.cursor].id, 'reject');
  } else if (k === 'u' || k === 'U') {
    e.preventDefault();
    pickAction(list[cull.cursor].id, 'unmark');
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
  } else if (k === 'Delete' || k === 'Backspace') {
    e.preventDefault();
    requestDeleteCurrent();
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
  if (k === 'Escape') {
    e.preventDefault();
    if (cull.cine) setCine(false);
    else closeViewer();
  } else if (k === 'Enter') {
    e.preventDefault();
    closeViewer();
  } else if (k === ' ') {
    e.preventDefault();
    setCine(!cull.cine);
  } else if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'ArrowDown' || k === 'ArrowUp') {
    e.preventDefault();
    vMove(k === 'ArrowRight' || k === 'ArrowDown' ? 1 : -1);
  } else if (k === 'p' || k === 'P') {
    e.preventDefault();
    const id = focusedId();
    if (id) pickAction(id, 'pick');
  } else if (k === 'x' || k === 'X') {
    e.preventDefault();
    const id = focusedId();
    if (id) pickAction(id, 'reject');
  } else if (k === 'u' || k === 'U') {
    e.preventDefault();
    const id = focusedId();
    if (id) pickAction(id, 'unmark');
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
  } else if (k === 't' || k === 'T') {
    toggleStrip();
  } else if (k === 's' || k === 'S') {
    if (cull.pinMode && idx.length === 2) swapPinned();
  } else if (k === 'c' || k === 'C') {
    if (idx.length === 1) togglePin(list[idx[0]].id);
  } else if (k === 'v' || k === 'V') {
    openPin();
  } else if (k === 'Delete' || k === 'Backspace') {
    e.preventDefault();
    requestDeleteCurrent();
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
  const hash = location.hash || '#/home';
  if (!hash.startsWith('#/edit')) onLeaveEdit();
  if (!$('#pv-modal')?.hidden && !hash.startsWith('#/presets')) closePresetPreview();
  if (hash.startsWith('#/home')) {
    els.viewer.hidden = true;
    showHome();
    return;
  }
  if (hash.startsWith('#/cull')) {
    els.viewer.hidden = true;
    showCull();
    return;
  }
  if (hash.startsWith('#/presets')) {
    els.viewer.hidden = true;
    showPresetsView();
    return;
  }
  if (hash.startsWith('#/settings')) {
    els.viewer.hidden = true;
    const sec = (hash.match(/^#\/settings\/([a-z]+)/) || [])[1];
    showSettings(sec);
    return;
  }
  if (hash.startsWith('#/library')) {
    els.viewer.hidden = true;
    showLibrary();
    return;
  }
  const match = hash.match(/^#\/edit\/([\w-]+)/);
  if (match) {
    const id = match[1];
    if (photoById(id)) {
      enterEdit(id);
      return;
    }
    if (libmap[id]) {
      resolveLibraryPhoto(id).then((p) => {
        if (!p) {
          toast(t('lib.photoFail'), 3200);
          history.replaceState(null, '', '#/library');
          showLibrary();
          return;
        }
        photos.push(p);
        resort();
        buildFilmstrip();
        updateStatus();
        if (location.hash === hash) enterEdit(p.id);
      });
      return;
    }
  }
  if (hash.startsWith('#/edit')) {
    const target = state.current || state.selected || photos[0]?.id;
    if (target) {
      location.replace(`#/edit/${target}`);
      return;
    }
    els.viewer.hidden = true;
    showDevelopEmpty();
    return;
  }
  els.viewer.hidden = true;
  showCull();
}

/* ================================================================ redesign v46
   Themes, sidebar, workspace identity, Home, Presets view, Settings and
   first-launch onboarding. Everything reads the same local stores the rest
   of the app uses — no data is invented and nothing is uploaded.
   ======================================================================== */

const THEME_KEY = 'joy.theme.v1';
const MODE_KEY = 'joy.mode.v1';
const CANVASBG_KEY = 'joy.canvasbg.v1';
const SIDEBAR_KEY = 'joy.sidebar.v1';
const WSNAME_KEY = 'joy.wsname.v1';
const OB_KEY = 'joy.onboard.v1';
const THEMES = ['atelier', 'studio', 'darkroom'];
const MODES = ['light', 'dark', 'system'];
const CANVAS_BGS = ['dark', 'light', 'grey'];
const THEME_COLORS = {
  atelier: { light: '#F4F0E8', dark: '#17130F' },
  studio: { light: '#EEF1F6', dark: '#0b0c0e' },
  darkroom: { light: '#EFEAE2', dark: '#121110' },
};
const darkMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

const currentTheme = () => (THEMES.includes(document.documentElement.dataset.theme)
  ? document.documentElement.dataset.theme : 'atelier');

function readPref(key, fallback) {
  try {
    let v = JSON.parse(localStorage.getItem(key) || 'null');
    if (typeof v !== 'string') v = localStorage.getItem(key);
    return typeof v === 'string' ? v : fallback;
  } catch { return fallback; }
}

const modePref = () => {
  const v = readPref(MODE_KEY, 'system');
  return MODES.includes(v) ? v : 'system';
};
const resolvedMode = (pref = modePref()) => (pref === 'dark' || (pref === 'system' && !!darkMq?.matches) ? 'dark' : 'light');
const currentMode = () => resolvedMode();
const currentCanvasBg = () => {
  const v = document.documentElement.dataset.canvas || readPref(CANVASBG_KEY, 'dark');
  return CANVAS_BGS.includes(v) ? v : 'dark';
};

function syncMetaColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  const map = THEME_COLORS[currentTheme()] || THEME_COLORS.atelier;
  const mode = document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light';
  if (meta) meta.setAttribute('content', map[mode]);
}

function applyTheme(name, { persist = true } = {}) {
  const theme = THEMES.includes(name) ? name : 'atelier';
  const prev = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = theme;
  if (prev && prev !== theme) {
    document.documentElement.classList.add('theme-fade');
    clearTimeout(applyTheme._fade);
    applyTheme._fade = setTimeout(() => document.documentElement.classList.remove('theme-fade'), 420);
  }
  if (persist) { try { localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch { /* private mode */ } }
  syncMetaColor();
  syncSettingsButtons();
  if (persist) cloud?.scheduleSync();
  for (const c of document.querySelectorAll('[data-theme-choice]')) {
    c.classList.toggle('on', c.dataset.themeChoice === theme);
    c.setAttribute('aria-pressed', String(c.dataset.themeChoice === theme));
  }
}

function applyMode(pref, { persist = true } = {}) {
  const p = MODES.includes(pref) ? pref : 'system';
  document.documentElement.dataset.mode = resolvedMode(p);
  if (persist) { try { localStorage.setItem(MODE_KEY, JSON.stringify(p)); } catch { /* private mode */ } }
  syncMetaColor();
  syncSettingsButtons();
  for (const c of document.querySelectorAll('[data-mode-choice]')) {
    c.classList.toggle('on', c.dataset.modeChoice === p);
    c.setAttribute('aria-pressed', String(c.dataset.modeChoice === p));
  }
}

function syncSettingsButtons() {
  const theme = currentTheme();
  const pref = modePref();
  const mode = resolvedMode();
  const themeKey = `theme.${theme}`;
  const modeKey = pref === 'light' ? 'settings.modeLight' : pref === 'dark' ? 'settings.modeDark' : 'settings.modeSystem';
  const label = `${t('settings.title')} · ${t(themeKey)} · ${t(modeKey)}`;
  for (const b of [els.btnSettings, els.mSettings]) {
    if (!b) continue;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.dataset.theme = theme;
    b.dataset.mode = mode;
    b.dataset.modePref = pref;
  }
}

function applyCanvasBg(bg, { persist = true } = {}) {
  const v = CANVAS_BGS.includes(bg) ? bg : 'dark';
  document.documentElement.dataset.canvas = v;
  if (persist) { try { localStorage.setItem(CANVASBG_KEY, JSON.stringify(v)); } catch { /* private mode */ } }
  for (const c of document.querySelectorAll('[data-canvas-choice]')) {
    c.classList.toggle('on', c.dataset.canvasChoice === v);
    c.setAttribute('aria-pressed', String(c.dataset.canvasChoice === v));
  }
}

darkMq?.addEventListener?.('change', () => { if (modePref() === 'system') applyMode('system', { persist: false }); });

function setSidebar(collapsed, { persist = false } = {}) {
  els.side.classList.toggle('collapsed', !!collapsed);
  if (els.btnSide) {
    els.btnSide.setAttribute('aria-expanded', String(!collapsed));
    els.btnSide.title = collapsed ? t('side.expand') : t('side.collapse');
    els.btnSide.setAttribute('aria-label', els.btnSide.title);
  }
  if (persist) { try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ } }
}

const wsNameStored = () => {
  try { return (localStorage.getItem(WSNAME_KEY) || '').slice(0, 40); } catch { return ''; }
};

function setWsName(name, { persist = false } = {}) {
  const clean = String(name || '').trim().slice(0, 40);
  if (persist) {
    try { clean ? localStorage.setItem(WSNAME_KEY, clean) : localStorage.removeItem(WSNAME_KEY); } catch { /* ignore */ }
    cloud?.scheduleSync();
  }
  if (state.view === 'home') renderHome();
  return clean;
}

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const QA_ICONS = {
  import: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><path d="M12 15V4m0 0 3.5 3.5M12 4 8.5 7.5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
  library: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><rect x="3.5" y="4.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="4.5" width="7" height="7" rx="1.4"/><rect x="3.5" y="14.5" width="7" height="5" rx="1.4"/><rect x="13.5" y="14.5" width="7" height="5" rx="1.4"/></svg>`,
  cull: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><path d="M5 4h14v16l-7-4-7 4z"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><path d="M4 7h9M19 7h1M4 12h3M13 12h7M4 17h11M21 17h0"/><circle cx="15.5" cy="7" r="2"/><circle cx="9.5" cy="12" r="2"/><circle cx="17.5" cy="17" r="2"/></svg>`,
  editAct: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><path d="M12 5v14M5 12h14"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>`,
  photo: `<svg viewBox="0 0 24 24" aria-hidden="true" ${STROKE}><rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17 4.7-4.6a2 2 0 0 1 2.8 0L20 20"/></svg>`,
};

const tpHTML = (theme) => `<span class="tp" data-theme="${theme}"><span class="tp-side"></span><span class="tp-main"><i class="tp-bar"></i><span class="tp-grid"><b></b><b></b><b></b><b></b></span></span></span>`;

function themeCardHTML(active) {
  return THEMES.map((id) => `<button type="button" class="theme-card${id === active ? ' on' : ''}" data-theme-choice="${id}" aria-pressed="${id === active}">
    ${tpHTML(id)}
    <span class="tc-name">${t(`theme.${id}`)}</span>
    <span class="tc-desc">${t(`theme.${id}Desc`)}</span>
  </button>`).join('');
}

function bindThemeChoices(root) {
  for (const c of root.querySelectorAll('[data-theme-choice]')) {
    if (c.dataset.bound) continue;
    c.dataset.bound = '1';
    c.addEventListener('click', () => applyTheme(c.dataset.themeChoice));
  }
}

/* ------------------------------------------------------------ home data */
function relTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const min = 60000;
  const hr = 3600000;
  const day = 86400000;
  if (diff < min) return t('home.justNow');
  if (diff < hr) return t('home.minAgo', { n: Math.floor(diff / min) });
  if (diff < day) return t('home.hrAgo', { n: Math.floor(diff / hr) });
  if (diff < 7 * day) return t('home.dayAgo', { n: Math.floor(diff / day) });
  return new Date(ts).toLocaleDateString(getLang() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' });
}

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return t('home.night');
  if (h < 12) return t('home.morning');
  if (h < 18) return t('home.afternoon');
  return t('home.evening');
}

const photoLabel = (p) => p?.title || p?.originalName || (p?.file ? baseName(p) : t('home.untitled'));

function homePickedCount() {
  const ids = new Set();
  for (const st of cull.stages) for (const id of st) ids.add(id);
  return ids.size;
}

function homeActivity() {
  const items = [];
  for (const f of lib.folders) if (f.addedAt) items.push({ kind: 'folder', id: f.id, ts: f.addedAt, name: f.name });
  for (const p of photos) {
    const ts = addedOf(p);
    if (ts) items.push({ kind: 'import', id: p.id, ts, name: photoLabel(p) });
  }
  for (const id of Object.keys(editHist)) {
    if (!photoById(id)) continue;
    const h = editHist[id];
    const ts = h?.stack?.[h.stack.length - 1]?.t || 0;
    if (ts) items.push({ kind: 'edit', id, ts, name: photoLabel(photoById(id)) });
  }
  return items.sort((a, b) => b.ts - a.ts).slice(0, 7);
}

function renderHome() {
  if (!els.homeWrap) return;
  const folders = [...lib.folders].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 4);
  const recent = [...photos].sort((a, b) => addedOf(b) - addedOf(a)).slice(0, 6);
  const activity = homeActivity();
  const hasContent = photos.length > 0 || lib.folders.length > 0;

  const qa = (act, icon, label, hint) => `<button type="button" class="qa" data-act="${act}">
      ${icon}
      <span>${esc(label)}</span>
      <small>${esc(hint)}</small>
    </button>`;

  const projCards = folders.map((f) => `<button type="button" class="proj-card" data-act="open-project" data-pid="${esc(f.id)}">
      <span class="proj-cover"><img data-cover="${esc(f.id)}" alt="" onload="this.classList.add('loaded')"><span class="proj-ph">${QA_ICONS.folder}</span></span>
      <span class="proj-meta"><b>${esc(f.name)}</b><span>${esc(t('home.addedAgo', { when: relTime(f.addedAt) }))}</span></span>
    </button>`).join('');

  const actIcons = { import: QA_ICONS.import, edit: QA_ICONS.editAct, folder: QA_ICONS.folder };
  const actRows = activity.map((it) => `<button type="button" class="act-row" data-act="act-${it.kind}" data-id="${esc(it.id)}">
      <span class="act-ic">${actIcons[it.kind] || QA_ICONS.photo}</span>
      <span class="act-tx"><b>${esc(it.name)}</b><span>${esc(t(`home.act.${it.kind}`, { when: relTime(it.ts) }))}</span></span>
    </button>`).join('');

  const strip = recent.map((p) => `<button type="button" class="hs-item" data-act="open-photo" data-id="${esc(p.id)}" title="${esc(p.title || baseName(p))}">
      <img src="${esc(p.thumb || p.preview || '')}" alt="${esc(photoLabel(p))}" loading="lazy">
    </button>`).join('');

  const emptyBlock = !hasContent ? `<div class="home-empty">
      <div class="home-empty-copy">
        <p class="home-kicker">${esc(t('home.emptyKicker'))}</p>
        <h2>${esc(t('home.emptyTitle'))}</h2>
        <p>${esc(t('home.emptyLead'))}</p>
        <div class="home-empty-actions">
          <button type="button" class="btn primary" data-act="import-files">${esc(t('home.importPhotos'))}</button>
          <button type="button" class="btn ghost" data-act="import-folder">${esc(t('home.importFolder'))}</button>
        </div>
      </div>
      <div class="home-empty-art" aria-hidden="true"></div>
    </div>` : '';

  const contentBlock = hasContent ? `
    <div class="home-cols">
      <section class="home-sec" style="margin-top:0">
        <div class="home-sec-head"><h2>${esc(t('home.projects'))}</h2><button type="button" data-act="open-library">${esc(t('home.allPhotos'))}</button></div>
        <div class="proj-grid">${projCards}${folders.length < 4 ? `<button type="button" class="proj-new" data-act="new-folder">${QA_ICONS.plus}${esc(t('home.newFolder'))}</button>` : ''}</div>
      </section>
      <section class="home-sec" style="margin-top:0">
        <div class="home-sec-head"><h2>${esc(t('home.activity'))}</h2></div>
        <div class="act-list">${actRows || `<p class="act-empty">${esc(t('home.noActivity'))}</p>`}</div>
      </section>
    </div>
    ${recent.length ? `<section class="home-sec">
      <div class="home-sec-head"><h2>${esc(t('home.recentPhotos'))}</h2><button type="button" data-act="open-library">${esc(t('home.openLibrary'))}</button></div>
      <div class="home-strip">${strip}</div>
    </section>` : ''}` : emptyBlock;

  els.homeWrap.innerHTML = `<div class="home-inner">
    <div class="home-hero">
      <div class="home-greet">
        <h1>${esc(greeting())}.</h1>
        <p>${esc(t('home.ready'))}</p>
      </div>
      <div class="home-tools" role="group" aria-label="${esc(t('home.quickSettings'))}">
        <button type="button" class="home-tool" data-act="cycle-theme" title="${esc(t('home.appearanceHint'))}">
          <span class="home-tool-dot" aria-hidden="true"></span>${esc(t(`theme.${currentTheme()}`))}
        </button>
        <button type="button" class="home-tool" data-act="language" title="${esc(t('lang.switch'))}">${getLang().toUpperCase()}</button>
        <button type="button" class="home-tool" data-act="help" title="${esc(t('help.title'))}" aria-label="${esc(t('help.title'))}">?</button>
      </div>
    </div>
    <section class="home-sec">
      <div class="home-sec-head"><h2>${esc(t('home.quick'))}</h2></div>
      <div class="qa-grid">
        ${qa('import-files', QA_ICONS.import, t('home.importPhotos'), t('home.importPhotosHint'))}
        ${qa('import-folder', QA_ICONS.folder, t('home.importFolder'), t('home.importFolderHint'))}
        ${qa('open-library', QA_ICONS.library, t('home.openLibrary'), t('home.openLibraryHint'))}
        ${qa('start-cull', QA_ICONS.cull, t('home.startCull'), t('home.startCullHint'))}
        ${qa('continue-edit', QA_ICONS.edit, t('home.continueEdit'), t('home.continueEditHint'))}
      </div>
    </section>
    ${contentBlock}
  </div>`;

  for (const f of folders) {
    if (lib.covers.get(f.id)) {
      const img = els.homeWrap.querySelector(`[data-cover="${CSS.escape(f.id)}"]`);
      if (img) img.src = lib.covers.get(f.id);
    } else {
      primeFolder(f).then(() => {
        const url = lib.covers.get(f.id);
        const img = els.homeWrap.querySelector(`[data-cover="${CSS.escape(f.id)}"]`);
        if (img && url) img.src = url;
      }).catch(() => {});
    }
  }
}

function showHome() {
  state.preview = null;
  state.view = 'home';
  if (isSmartOpen()) closeSmart();
  if (cull.cine) setCine(false);
  els.viewer.hidden = true;
  els.viewCull.hidden = true;
  els.viewLibrary.hidden = true;
  els.viewEdit.hidden = true;
  els.viewPresets.hidden = true;
  els.viewSettings.hidden = true;
  els.viewHome.hidden = false;
  setTabs('home');
  document.title = t('title.home');
  renderHome();
}

function goHome() {
  if (location.hash === '#/home') showHome();
  else location.hash = '#/home';
}

function homeAct(act, el) {
  switch (act) {
    case 'import-files':
      location.hash = '#/library';
      setTimeout(() => els.libImportPhotos?.click(), 90);
      break;
    case 'import-folder':
      location.hash = '#/library';
      setTimeout(() => { els.libImport?.click(); }, 90);
      break;
    case 'new-folder':
      location.hash = '#/library';
      setTimeout(() => { els.libNew?.click(); }, 90);
      break;
    case 'open-library':
      location.hash = '#/library';
      break;
    case 'start-cull':
      location.hash = '#/cull';
      break;
    case 'continue-edit': {
      const target = state.current || photos[0]?.id;
      location.hash = target ? `#/edit/${target}` : '#/edit';
      break;
    }
    case 'cycle-theme': {
      const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];
      applyTheme(next);
      renderHome();
      toast(t('theme.cycleToast', { name: t(`theme.${next}`) }));
      break;
    }
    case 'language':
      setLang(getLang() === 'fr' ? 'en' : 'fr');
      refreshLanguage();
      renderHome();
      toast(t('toast.lang'));
      break;
    case 'help':
      openHelp();
      break;
    case 'open-project':
      openProjectFromHome(el.dataset.pid);
      break;
    case 'open-photo':
      location.hash = `#/edit/${el.dataset.id}`;
      break;
    case 'act-import':
      location.hash = '#/library';
      break;
    case 'act-edit':
      location.hash = `#/edit/${el.dataset.id}`;
      break;
    case 'act-folder':
      openProjectFromHome(el.dataset.id);
      break;
    default:
      break;
  }
}

function openProjectFromHome(fid) {
  if (!fid) return;
  location.hash = '#/library';
  setTimeout(() => { openRegisteredFolder(fid).catch((err) => { console.warn(err); toast(t('lib.needPerm'), 3200); }); }, 120);
}

/* --------------------------------------------------------- presets view */
const PV_SAMPLES = [
  { id: 'portrait', file: 'assets/samples/portrait.jpg', label: 'pv.scene.portrait' },
  { id: 'landscape', file: 'assets/samples/landscape.jpg', label: 'pv.scene.landscape' },
  { id: 'street', file: 'assets/samples/street.jpg', label: 'pv.scene.street' },
  { id: 'wedding', file: 'assets/samples/wedding.jpg', label: 'pv.scene.wedding' },
  { id: 'indoor', file: 'assets/samples/indoor.jpg', label: 'pv.scene.indoor' },
];
const PV_BUILTIN_CATS = [
  { id: 'bcat:landscape', label: 'pv.cat.landscape', ids: ['golden', 'cobalt', 'film', 'faded'] },
  { id: 'bcat:street', label: 'pv.cat.street', ids: ['punchy', 'cinema', 'mono'] },
  { id: 'bcat:portrait', label: 'pv.cat.portrait', ids: ['golden', 'faded', 'film', 'punchy'] },
  { id: 'bcat:vintage', label: 'pv.cat.vintage', ids: ['faded', 'film', 'golden'] },
  { id: 'bcat:bw', label: 'pv.cat.bw', ids: ['mono'] },
];
const pvState = { cat: 'all', scene: 'auto' };
let pvToken = 0;
let pvTarget = null;

function pvSceneFor() {
  if (PV_SAMPLES.some((s) => s.id === pvState.scene)) return pvState.scene;
  return PV_SAMPLES[0].id;
}

function pvSample(id) {
  return PV_SAMPLES.find((s) => s.id === id) || PV_SAMPLES[0];
}

function pvChips() {
  const chips = [
    ['all', t('pp.all')],
    ['fav', t('pp.favorite')],
    ['builtin', t('pp.builtin')],
    ['xmp', t('pp.imported')],
    ['user', t('pp.user')],
  ];
  for (const c of PV_BUILTIN_CATS) chips.push([c.id, t(c.label)]);
  for (const c of presetLib.categories) chips.push([`c:${c.id}`, c.name]);
  return chips;
}

function pvFiltered() {
  let list = [...presetLib.presets];
  if (pvState.cat === 'fav') list = list.filter((p) => p.favorite);
  else if (pvState.cat === 'builtin') list = list.filter((p) => p.source === 'builtin');
  else if (pvState.cat === 'xmp') list = list.filter((p) => p.source === 'xmp');
  else if (pvState.cat === 'user') list = list.filter((p) => p.source === 'user');
  else if (pvState.cat.startsWith('bcat:')) {
    const cat = PV_BUILTIN_CATS.find((c) => c.id === pvState.cat);
    const ids = new Set(cat ? cat.ids : []);
    list = list.filter((p) => p.source === 'builtin' && ids.has(p.id));
  } else if (pvState.cat.startsWith('c:')) {
    const ids = categoryDescendants(pvState.cat.slice(2));
    list = list.filter((p) => p.category && ids.has(p.category));
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, getLang() === 'fr' ? 'fr' : 'en', { numeric: true }));
}

function renderPvScenes(_p, scene) {
  if (!els.pvScenes) return;
  const sampleChips = PV_SAMPLES.map((s) => `<button type="button" class="pv-scene sample${scene === s.id ? ' on' : ''}" data-scene="${s.id}" title="${esc(t(s.label))} — ${esc(t('pv.sampleBadge'))}" aria-label="${esc(t(s.label))} — ${esc(t('pv.sampleBadge'))}">
      <span class="pv-scene-ph"><img src="${esc(s.file)}" alt="" loading="lazy"></span>
      <span>${esc(t(s.label))}</span>
    </button>`).join('');
  els.pvScenes.innerHTML = sampleChips;
  if (els.pvNote) els.pvNote.textContent = t('pv.sampleNote');
}

function renderPresetsView() {
  if (!els.pvGrid) return;
  pvTarget = state.current || state.selected || photos[0]?.id || null;
  const p = pvTarget ? photoById(pvTarget) : null;
  const scene = pvSceneFor(p);
  renderPvScenes(p, scene);
  els.pvCats.innerHTML = pvChips().map(([id, label]) => `<button type="button" class="pv-cat${pvState.cat === id ? ' on' : ''}" data-pvcat="${esc(id)}">${esc(label)}</button>`).join('');
  const list = pvFiltered();
  if (!list.length) {
    els.pvGrid.innerHTML = `<p class="pv-empty"><b>${esc(t('pv.emptyTitle'))}</b>${esc(t('pv.emptyLead'))}</p>`;
    return;
  }
  els.pvGrid.innerHTML = list.map((preset) => {
    const dots = LABEL_COLORS.slice(0, 4).map(([, hex]) => `<span class="pc-dot" style="background:${hex}"></span>`).join('');
    return `<button type="button" class="preset-card" data-pid="${esc(preset.id)}">
      <span class="pc-thumb"><span class="pc-ph">${esc(preset.name)}</span><span class="pc-strip">${dots}</span></span>
      <span class="pc-meta"><b>${esc(preset.name)}</b><span class="${preset.favorite ? 'pc-fav' : ''}">${preset.favorite ? '★' : esc(t(PP_SRC_LABEL[preset.source] || 'pp.builtin'))}</span></span>
    </button>`;
  }).join('');
  paintPresetThumbs();
}

async function paintPresetThumbs() {
  const token = ++pvToken;
  const scene = pvSceneFor();
  let img;
  try {
    img = await loadImage(pvSample(scene).file);
  } catch { return; }
  if (token !== pvToken) return;
  for (const card of [...els.pvGrid.querySelectorAll('.preset-card')]) {
    if (token !== pvToken) return;
    const preset = presetById(card.dataset.pid);
    if (!preset) continue;
    const adj = normalizeEdit({});
    applyPresetValues(adj, preset.adj, 100, { skipCrop: true });
    try {
      const cv = renderToCompat(img, toGL(adj), 252, 189);
      const slot = card.querySelector('.pc-thumb');
      if (!slot || token !== pvToken) return;
      slot.querySelector('.pc-ph')?.remove();
      slot.prepend(cv);
    } catch (err) { /* keep the name placeholder if this device cannot render */ }
    await new Promise((r) => requestAnimationFrame(r));
  }
}

function applyPresetTo(id, presetId) {
  const preset = presetById(presetId);
  const p = id ? photoById(id) : null;
  if (!preset || !p) { toast(t('home.noPhotos')); return; }
  const before = cloneEdit(ensureEdit(id));
  applyPresetValues(ensureEdit(id), preset.adj, presetUI.intensity);
  state.lastPreset = presetId;
  touchRecent(presetId);
  commitHistory(id, `preset.${preset.name}`, before);
  saveSoon();
  toast(t('toast.filter', { name: preset.name }));
  renderPresetsView();
}

/* Isolated preset preview: always rendered on a bundled sample and never
   written to the open photo, its history or saved state. */
let pvmPid = null;
let pvmToken = 0;

function openPresetPreview(pid) {
  if (!presetById(pid)) return;
  pvmPid = pid;
  const modal = $('#pv-modal');
  if (modal) modal.hidden = false;
  document.body.classList.add('pvm-open');
  renderPresetPreview();
}

function closePresetPreview() {
  const modal = $('#pv-modal');
  if (modal) modal.hidden = true;
  document.body.classList.remove('pvm-open');
}

function pvmStep(dir) {
  const list = pvFiltered();
  if (!list.length) return;
  let i = list.findIndex((p) => p.id === pvmPid);
  if (i < 0) i = 0;
  pvmPid = list[(i + dir + list.length) % list.length].id;
  renderPresetPreview();
}

let pvmGestureAt = 0;
function pvmGesture(dir) {
  const now = Date.now();
  if (now - pvmGestureAt < 280) return;
  pvmGestureAt = now;
  pvmStep(dir);
}

function pvRevealChip(box, active) {
  if (!box || !active) return;
  const left = active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2;
  if (typeof box.scrollTo === 'function') box.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
  else box.scrollLeft = Math.max(0, left);
}

async function renderPresetPreview() {
  const modal = $('#pv-modal');
  if (!modal || modal.hidden) return;
  const list = pvFiltered();
  if (!list.length) { closePresetPreview(); return; }
  if (!list.some((p) => p.id === pvmPid)) pvmPid = list[0].id;
  const preset = presetById(pvmPid);
  const idx = list.findIndex((p) => p.id === pvmPid);
  const sample = pvSample(pvSceneFor(null));
  const token = ++pvmToken;

  const cat = PV_BUILTIN_CATS.find((c) => preset.source === 'builtin' && c.ids.includes(preset.id));
  $('#pvm-name').textContent = preset.name;
  $('#pvm-source').textContent = `${t(PP_SRC_LABEL[preset.source] || 'pp.builtin')}${cat ? ` · ${t(cat.label)}` : ''} · ${t('pv.sampleOnly')}`;
  $('#pvm-count').textContent = t('pv.position', { n: idx + 1, total: list.length });
  const scenesBox = $('#pvm-scenes');
  const catsBox = $('#pvm-cats');
  const sceneNow = pvSceneFor(null);
  scenesBox.innerHTML = PV_SAMPLES.map((s) => `<button type="button" class="pvm-scene${sceneNow === s.id ? ' on' : ''}" data-pvm-scene="${s.id}" title="${esc(t(s.label))}" aria-pressed="${sceneNow === s.id}">
      <img src="${esc(s.file)}" alt="" loading="lazy"><span>${esc(t(s.label))}</span>
    </button>`).join('');
  catsBox.innerHTML = pvChips().map(([id, label]) => `<button type="button" class="pvm-cat${pvState.cat === id ? ' on' : ''}" data-pvm-cat="${esc(id)}" aria-pressed="${pvState.cat === id}">${esc(label)}</button>`).join('');
  pvRevealChip(catsBox, catsBox.querySelector('.pvm-cat.on'));
  pvRevealChip(scenesBox, scenesBox.querySelector('.pvm-scene.on'));
  const applyBtn = $('#pvm-apply');
  const target = state.current || state.selected || photos[0]?.id;
  applyBtn.disabled = !target;
  applyBtn.title = target ? t('pv.applyHint') : t('pv.needPhoto');

  let img;
  try { img = await loadImage(sample.file); } catch { return; }
  if (token !== pvmToken) return;
  const ar = (img.width || 3) / (img.height || 2);
  const W = ar >= 1 ? 900 : Math.round(900 * ar);
  const H = ar >= 1 ? Math.round(900 / ar) : 900;
  const cvB = $('#pvm-before');
  const cvA = $('#pvm-after');
  cvB.width = W; cvB.height = H;
  cvA.width = W; cvA.height = H;
  const cx = cvB.getContext('2d');
  cx.drawImage(img, 0, 0, W, H);
  const adj = normalizeEdit({});
  applyPresetValues(adj, preset.adj, 100, { skipCrop: true });
  try {
    const rendered = renderToCompat(img, toGL(adj), W, H);
    const ax = cvA.getContext('2d');
    ax.drawImage(rendered, 0, 0, W, H);
  } catch {
    const ax = cvA.getContext('2d');
    ax.drawImage(img, 0, 0, W, H);
  }
  for (const cv of [cvB, cvA]) {
    cv.style.aspectRatio = `${W} / ${H}`;
    cv.style.width = '';
    cv.style.height = '';
  }
}

function showPresetsView() {
  state.preview = null;
  state.view = 'presets';
  if (isSmartOpen()) closeSmart();
  if (cull.cine) setCine(false);
  els.viewer.hidden = true;
  els.viewCull.hidden = true;
  els.viewLibrary.hidden = true;
  els.viewEdit.hidden = true;
  els.viewHome.hidden = true;
  els.viewSettings.hidden = true;
  els.viewPresets.hidden = false;
  setTabs('presets');
  document.title = t('title.presets');
  renderPresetsView();
}

/* ------------------------------------------------------------- settings */
const SET_SECTIONS = ['appearance', 'workspace', 'colour', 'guidance', 'import', 'export', 'shortcuts', 'storage', 'diagnostics', 'account'];
let settingsSection = 'appearance';

function openSettings(section) {
  const sec = SET_SECTIONS.includes(section) ? section : 'appearance';
  const hash = `#/settings/${sec}`;
  if (location.hash === hash) showSettings(sec);
  else location.hash = hash;
}

function showSettings(section = settingsSection) {
  state.preview = null;
  state.view = 'settings';
  if (isSmartOpen()) closeSmart();
  if (cull.cine) setCine(false);
  els.viewer.hidden = true;
  els.viewCull.hidden = true;
  els.viewLibrary.hidden = true;
  els.viewEdit.hidden = true;
  els.viewHome.hidden = true;
  els.viewPresets.hidden = true;
  els.viewSettings.hidden = false;
  setTabs('settings');
  settingsSection = SET_SECTIONS.includes(section) ? section : 'appearance';
  for (const b of els.setNav.querySelectorAll('[data-setsec]')) {
    b.classList.toggle('active', b.dataset.setsec === settingsSection);
  }
  renderSettingsPane();
  document.title = t('title.settings');
}

function settingsBack() {
  if (history.length > 1) history.back();
  else goHome();
}

function profileCounts() {
  let legacy = 0, studio = 0, unedited = 0;
  const base = developSignature(DEFAULTS);
  for (const p of photos) {
    const e = edits[p.id];
    if (!e || developSignature(e) === base) { unedited += 1; continue; }
    if (profileFor(e) === PROFILE_STUDIO) studio += 1; else legacy += 1;
  }
  return { legacy, studio, unedited, total: photos.length };
}

/* Explicit migration only: called from the Colour settings buttons (or the
   exposed diagnostics hook), never from import, load or sync paths. */
function migrateProfiles(to) {
  const target = normalizeProfile(to);
  const base = developSignature(DEFAULTS);
  let moved = 0;
  for (const p of photos) {
    const e = edits[p.id];
    if (!e || profileFor(e) === target || developSignature(e) === base) continue;
    e.profile = target;
    moved += 1;
  }
  if (moved) {
    saveStore();
    if (state.current && state.view === 'edit') { syncPanel(); scheduleRender(); }
    if (state.view === 'library') renderLibrary();
  }
  return moved;
}

function colourPaneHTML(back) {
  const c = profileCounts();
  const def = profileDefaultPref();
  return `<div class="set-group" id="colour-pane">
      <h4>${esc(t('settings.colour'))}</h4>
      <p class="set-lead">${esc(t('colour.lead'))}</p>
      <div class="set-row">
        <span class="set-lbl"><b>${esc(t('colour.defaultLabel'))}</b><span>${esc(t('colour.defaultHint'))}</span></span>
        <span class="set-inline"><span class="set-seg" id="set-profile-default" role="group" aria-label="${esc(t('colour.defaultLabel'))}">
          <button type="button" class="seg-btn${def === PROFILE_LEGACY ? ' on' : ''}" data-profile-default="v58" aria-pressed="${def === PROFILE_LEGACY}">${esc(t('colour.legacy'))}</button>
          <button type="button" class="seg-btn${def === PROFILE_STUDIO ? ' on' : ''}" data-profile-default="v59" aria-pressed="${def === PROFILE_STUDIO}">${esc(t('colour.studio'))}</button>
        </span></span>
      </div>
      <div class="set-note"><span>${esc(t('colour.counts', { legacy: c.legacy, studio: c.studio, unedited: c.unedited }))}</span></div>
      <div class="set-actions">
        <button class="tbtn" id="set-profile-migrate"${c.legacy ? '' : ' disabled'}>${esc(t('colour.migrate', { n: c.legacy }))}</button>
        <button class="tbtn" id="set-profile-revert"${c.studio ? '' : ' disabled'}>${esc(t('colour.revert', { n: c.studio }))}</button>
      </div>
      <p class="mnote">${esc(t('colour.explicit'))}</p>
    </div>
    ${back}`;
}

function bindColourPane(pane) {
  for (const b of pane.querySelectorAll('[data-profile-default]')) {
    b.addEventListener('click', () => {
      if (profileDefaultPref() === b.dataset.profileDefault) return;
      setProfileDefaultPref(b.dataset.profileDefault);
      renderSettingsPane();
    });
  }
  pane.querySelector('#set-profile-migrate')?.addEventListener('click', () => {
    const n = migrateProfiles(PROFILE_STUDIO);
    toast(t('colour.migrated', { n }));
    renderSettingsPane();
  });
  pane.querySelector('#set-profile-revert')?.addEventListener('click', () => {
    const n = migrateProfiles(PROFILE_LEGACY);
    toast(t('colour.reverted', { n }));
    renderSettingsPane();
  });
}

function diagPaneHTML(back) {
  const last = window.__joyDiag?.last;
  return `<div class="set-group" id="diag-pane">
      <h4>${esc(t('settings.diagnostics'))}</h4>
      <p class="set-lead">${esc(t('diag.lead'))}</p>
      <div class="set-note"><span>${esc(t('diag.rawNote'))}</span></div>
      <div class="set-actions">
        <button class="tbtn primary" id="diag-run">${esc(t('diag.run'))}</button>
        <button class="tbtn" id="diag-json"${last ? '' : ' disabled'}>${esc(t('diag.json'))}</button>
        <button class="tbtn" id="diag-png"${last ? '' : ' disabled'}>${esc(t('diag.png'))}</button>
      </div>
      <pre class="diag-out" id="diag-out">${esc(last ? rawdiag.summaryLines(last).join('\n') : t('diag.idle'))}</pre>
      <p class="mnote">${esc(t('diag.localOnly'))}</p>
    </div>
    ${back}`;
}

function bindDiagPane(pane) {
  const out = pane.querySelector('#diag-out');
  const jsonBtn = pane.querySelector('#diag-json');
  const pngBtn = pane.querySelector('#diag-png');
  const runBtn = pane.querySelector('#diag-run');
  const sync = () => {
    const rep = window.__joyDiag?.last;
    if (rep && out) out.textContent = rawdiag.summaryLines(rep).join('\n');
    if (jsonBtn) jsonBtn.disabled = !rep;
    if (pngBtn) pngBtn.disabled = !rep;
  };
  sync();
  runBtn?.addEventListener('click', async () => {
    runBtn.disabled = true;
    if (out) out.textContent = t('diag.running');
    try {
      await window.__joyDiag.run();
      window.__joyDiag.lastError = null;
    } catch (err) {
      console.warn('Diagnostics failed', err);
      window.__joyDiag.lastError = { message: err?.message || String(err) };
      if (out) out.textContent = t('diag.failed', { msg: err?.message || err });
    }
    runBtn.disabled = false;
    sync();
  });
  jsonBtn?.addEventListener('click', () => {
    const rep = window.__joyDiag?.last;
    if (!rep) return;
    downloadBlob(new Blob([rawdiag.reportJSON(rep)], { type: 'application/json' }), 'joy-diagnostics.json');
    toast(t('diag.savedJson'));
  });
  pngBtn?.addEventListener('click', () => {
    const rep = window.__joyDiag?.last;
    if (!rep) return;
    const c = document.createElement('canvas');
    c.width = 1280;
    c.height = 920;
    rawdiag.drawDiagSheet(c.getContext('2d'), rep);
    c.toBlob((blob) => {
      if (!blob) return;
      downloadBlob(blob, 'joy-diagnostics.png');
      toast(t('diag.savedPng'));
    }, 'image/png');
  });
}

/* Local-only diagnostic run: measures the real renderer on a downscaled copy
   of the current photo plus a synthetic tone strip. Nothing leaves the tab. */
async function collectDiagnostics() {
  const rawPhotos = photos.filter(isRawPhoto);
  const rep = rawdiag.buildReport({
    environment: {
      renderer: rendererMode,
      webgl2: webgl2Available(),
      profileDefault: profileDefaultPref(),
      profileCounts: profileCounts(),
      photoCount: photos.length,
    },
    raw: rawdiag.rawCapability({
      rawCount: rawPhotos.length,
      embeddedCount: rawPhotos.filter((x) => (x.previewFrom || (x.raw ? 'embedded' : 'file')) === 'embedded' && !x.failed).length,
      failedCount: rawPhotos.filter((x) => x.failed).length,
    }),
  });
  const p = (state.current && photoById(state.current)) || photos.find((x) => !x.failed) || null;
  if (!p) {
    rep.note = 'no-photo';
    return rep;
  }
  const { edit, base } = await photoBase(p);
  const scale = Math.min(1, 512 / Math.max(base.width, base.height));
  const w = Math.max(2, Math.round((base.width * scale) / 2) * 2);
  const h = Math.max(2, Math.round((base.height * scale) / 2) * 2);
  const framed = makeFramed(base, w, h);
  const gl = toGL(edit, p);
  const read2d = (src, cw, ch) => {
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, cw, ch);
    src.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    return g.getImageData(0, 0, cw, ch);
  };
  const beforeC = renderToCompat(framed, gl, w, h, true);
  const afterC = renderToCompat(framed, gl, w, h);
  const bd = read2d(beforeC, w, h);
  const ad = read2d(afterC, w, h);
  rep.photo = {
    title: p.title || p.name || p.id,
    width: base.width,
    height: base.height,
    raw: isRawPhoto(p),
    previewFrom: p.previewFrom || (p.raw ? 'embedded' : 'file'),
    profile: profileFor(edit),
    sampledW: w,
    sampledH: h,
  };
  rep.histogram = {
    before: rawdiag.histogramFromRgba(bd.data, w, h),
    after: rawdiag.histogramFromRgba(ad.data, w, h),
  };
  rep.patches = rawdiag.patchDrift(bd.data, ad.data);
  const cpuC = Renderer2D.renderTo(framed, gl, w, h, false);
  const cd = cpuC.getContext('2d').getImageData(0, 0, w, h);
  let gpu = null;
  if (webgl2Available()) {
    try {
      gpu = Renderer.renderTo(framed, gl, w, h, false);
    } catch (err) {
      console.warn('Diagnostics GPU path unavailable', err);
      gpu = null;
    }
  }
  if (gpu) {
    const copy = document.createElement('canvas');
    copy.width = w;
    copy.height = h;
    const cg = copy.getContext('2d', { willReadFrequently: true });
    cg.drawImage(gpu, 0, 0, w, h);
    gpu.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    const gd = cg.getImageData(0, 0, w, h);
    rep.parity = { ...rawdiag.previewExportDelta(gd.data, cd.data), paths: 'webgl2-vs-cpu' };
  } else {
    rep.parity = { ...rawdiag.previewExportDelta(ad.data, cd.data), paths: 'cpu-fallback' };
  }
  const pointCount = 13;
  const sw = 8;
  const strip = document.createElement('canvas');
  strip.width = pointCount * sw;
  strip.height = sw;
  const sctx = strip.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < pointCount; i += 1) {
    const v = Math.round((i * 255) / (pointCount - 1));
    sctx.fillStyle = `rgb(${v},${v},${v})`;
    sctx.fillRect(i * sw, 0, sw, sw);
  }
  const toneC = renderToCompat(strip, gl, strip.width, strip.height);
  const td = read2d(toneC, strip.width, strip.height).data;
  const points = [];
  for (let i = 0; i < pointCount; i += 1) {
    const o = (Math.floor(sw / 2) * strip.width + i * sw + Math.floor(sw / 2)) * 4;
    points.push({
      in: Math.round((i * 255) / (pointCount - 1)),
      outRgb: [td[o], td[o + 1], td[o + 2]],
      outLuma: Math.round(rawdiag.lumaOf(td[o], td[o + 1], td[o + 2]) * 100) / 100,
    });
  }
  rep.tone = { profile: profileFor(edit), ...rawdiag.curveStats(points), points };
  return rep;
}

window.__joyProfile = {
  version: 59,
  defaultPref: profileDefaultPref,
  setDefaultPref: (v) => { setProfileDefaultPref(v); renderSettingsPane(); },
  counts: profileCounts,
  migrate: migrateProfiles,
  profiles: [PROFILE_LEGACY, PROFILE_STUDIO],
};
window.__joyDiag = {
  version: 59,
  run: async () => {
    const r = await collectDiagnostics();
    window.__joyDiag.last = r;
    return r;
  },
  last: null,
  lastError: null,
  rawCapability: rawdiag.rawCapability,
  drawSheet: rawdiag.drawDiagSheet,
};

function renderSettingsPane() {
  const ws = wsNameStored();
  const sec = settingsSection;
  const back = `<div class="set-actions set-foot"><button class="tbtn primary" id="set-done" data-set-back>${esc(t('settings.back'))}</button></div>`;
  const pane = {
    appearance: `
      <div class="set-group">
        <h4>${esc(t('settings.appearance'))}</h4>
        <p class="set-lead">${esc(t('settings.appearanceNote'))}</p>
        <div class="set-themes" id="set-themes">${themeCardHTML(currentTheme())}</div>
      </div>
      <div class="set-group">
        <h4>${esc(t('settings.displayMode'))}</h4>
        <p class="set-lead">${esc(t('settings.displayModeNote'))}</p>
        <div class="set-seg" id="set-modes" role="group" aria-label="${esc(t('settings.displayMode'))}">
          ${[['light', 'settings.modeLight'], ['dark', 'settings.modeDark'], ['system', 'settings.modeSystem']].map(([id, key]) =>
            `<button type="button" class="seg-btn${modePref() === id ? ' on' : ''}" data-mode-choice="${id}" aria-pressed="${modePref() === id}">${esc(t(key))}</button>`).join('')}
        </div>
      </div>
      <div class="set-group">
        <h4>${esc(t('settings.canvasBg'))}</h4>
        <p class="set-lead">${esc(t('settings.canvasBgNote'))}</p>
        <div class="set-seg" id="set-canvas" role="group" aria-label="${esc(t('settings.canvasBg'))}">
          ${[['dark', 'settings.canvasDark', '#0b0b0c'], ['grey', 'settings.canvasGrey', '#6e6e6e'], ['light', 'settings.canvasLight', '#f2f2f0']].map(([id, key, sw]) =>
            `<button type="button" class="seg-btn canvas-opt${currentCanvasBg() === id ? ' on' : ''}" data-canvas-choice="${id}" aria-pressed="${currentCanvasBg() === id}"><i style="background:${sw}"></i>${esc(t(key))}</button>`).join('')}
        </div>
      </div>
      ${back}`,
    workspace: `
      <div class="set-group">
        <h4>${esc(t('settings.workspace'))}</h4>
        <p class="set-lead">${esc(t('settings.workspaceNote'))}</p>
        <div class="set-row">
          <span class="set-lbl"><b>${esc(t('settings.wsName'))}</b><span>${esc(t('settings.wsNameHint'))}</span></span>
          <span class="set-inline"><input class="set-name" id="set-ws" maxlength="40" autocomplete="off" value="${esc(ws)}" placeholder="${esc(t('side.defaultName'))}"><button class="tbtn" id="set-ws-save">${esc(t('settings.saveName'))}</button></span>
        </div>
        <div class="set-row">
          <span class="set-lbl"><b>${esc(t('settings.language'))}</b><span>${esc(getLang() === 'fr' ? 'Français' : 'English')}</span></span>
          <span class="set-inline"><button class="tbtn" id="set-lang">${esc(t('settings.switchLang'))}</button></span>
        </div>
        <div class="set-row">
          <span class="set-lbl"><b>${esc(t('settings.intro'))}</b><span>${esc(t('settings.introHint'))}</span></span>
          <span class="set-inline"><button class="tbtn" id="set-replay">${esc(t('settings.replay'))}</button></span>
        </div>
      </div>
      ${back}`,
    guidance: guidancePaneHTML(back),
    colour: colourPaneHTML(back),
    diagnostics: diagPaneHTML(back),
    import: `
      <div class="set-group">
        <h4>${esc(t('settings.import'))}</h4>
        <p class="set-lead">${esc(t('settings.importNote'))}</p>
        <div class="set-actions">
          <button class="tbtn" id="set-import-files">${esc(t('lib.importPhotos'))}</button>
          <button class="tbtn primary" id="set-import-folder">${esc(t('lib.import'))}</button>
        </div>
      </div>
      ${back}`,
    export: `
      <div class="set-group">
        <h4>${esc(t('settings.export'))}</h4>
        <p class="set-lead">${esc(t('settings.exportNote'))}</p>
        <div class="set-actions"><button class="tbtn" id="set-open-save">${esc(t('settings.exportOpen'))}</button></div>
      </div>
      ${back}`,
    shortcuts: `
      <div class="set-group">
        <h4>${esc(t('settings.shortcuts'))}</h4>
        <p class="set-lead">${esc(t('settings.shortcutsNote'))}</p>
        <div class="set-keys">${SHORTCUTS.slice(0, 12).map(([k, key]) =>
          `<div class="set-key-row"><span>${k.split(' ').map((x) => (x === '+' ? '+' : `<kbd>${x}</kbd>`)).join(' ')}</span><span>${t(key)}</span></div>`).join('')}</div>
        <div class="set-actions"><button class="tbtn" id="set-open-keys">${esc(t('settings.shortcutsAll'))}</button></div>
      </div>
      ${back}`,
    storage: `
      <div class="set-group">
        <h4>${esc(t('settings.storage'))}</h4>
        <p class="set-lead">${esc(t('settings.storageLead'))}</p>
        <div class="set-note">${QA_ICONS.lock}<span>${esc(t('settings.storageBody', { photos: photos.filter((p) => p.local).length, folders: lib.folders.length }))}</span></div>
        <div class="set-actions"><button class="tbtn" id="set-cache">${esc(t('settings.cacheClear'))}</button></div>
      </div>
      ${back}`,
    account: accountPaneHTML(),
  };
  els.setPane.innerHTML = pane[sec] || pane.appearance;
  bindSettingsPane();
}

function bindSettingsPane() {
  const pane = els.setPane;
  if (!pane) return;
  bindThemeChoices(pane);
  for (const b of pane.querySelectorAll('[data-mode-choice]')) {
    b.addEventListener('click', () => applyMode(b.dataset.modeChoice));
  }
  for (const b of pane.querySelectorAll('[data-canvas-choice]')) {
    b.addEventListener('click', () => applyCanvasBg(b.dataset.canvasChoice));
  }
  for (const b of pane.querySelectorAll('[data-set-back]')) b.addEventListener('click', settingsBack);
  const scoped = (id) => pane.querySelector(`#${id}`);
  const saveName = () => {
    const input = scoped('set-ws');
    const v = setWsName(input.value, { persist: true });
    input.value = v;
    toast(t('settings.nameSaved'));
  };
  scoped('set-ws-save')?.addEventListener('click', saveName);
  scoped('set-ws')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(); });
  scoped('set-lang')?.addEventListener('click', () => {
    setLang(getLang() === 'fr' ? 'en' : 'fr');
    refreshLanguage();
    renderSettingsPane();
  });
  scoped('set-replay')?.addEventListener('click', () => openOnboarding('welcome'));
  scoped('set-import-files')?.addEventListener('click', () => els.libImportPhotos.click());
  scoped('set-import-folder')?.addEventListener('click', () => els.libImport.click());
  scoped('set-open-save')?.addEventListener('click', () => {
    if (photos.length) openSave();
    else toast(t('home.noPhotos'));
  });
  scoped('set-open-keys')?.addEventListener('click', openHelp);
  scoped('set-cache')?.addEventListener('click', openCacheDialog);
  bindGuidancePane(pane, { rerender: () => renderSettingsPane() });
  bindColourPane(pane);
  bindDiagPane(pane);
  bindAccount(pane);
}

/* ------------------------------------------------------ account & security */
const acctState = { mode: 'in', notice: '', kind: '' };

function acctErrorText(err) {
  switch (err?.code) {
    case 'url': return t('account.errUrl');
    case 'key': return t('account.errKey');
    case 'service': return t('account.errService');
    case 'unreachable':
    case 'network': return t('account.errNetwork');
    case 'credentials': return t('account.errCredentials');
    case 'exists': return t('account.errExists');
    case 'unconfirmed': return t('account.errUnconfirmed');
    case 'weak': return t('account.errWeak');
    case 'rate': return t('account.errRate');
    case 'consent': return t('account.errConsent');
    case 'signed-out': return t('account.errSignedOut');
    case 'auth': return t('account.errGeneric', { msg: err.message });
    default: return t('account.errGeneric', { msg: err?.message || '' });
  }
}

function accountPaneHTML() {
  const back = `<div class="set-actions set-foot"><button class="tbtn primary" id="set-done" data-set-back>${esc(t('settings.back'))}</button></div>`;
  const head = `<h4>${esc(t('settings.account'))}</h4>`;
  const status = `<p class="acct-status${acctState.kind ? ` ${acctState.kind}` : ''}" id="acct-status" role="status">${esc(acctState.notice)}</p>`;
  if (!cloud?.configured) {
    return `<div class="set-group acct">
      ${head}
      <p class="set-lead">${esc(t('account.setupLead'))}</p>
      <div class="set-note">${QA_ICONS.lock}<span>${esc(t('account.offline'))}</span></div>
      <div class="acct-form">
        <label class="acct-field"><span>${esc(t('account.url'))}</span><input id="acct-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-project.supabase.co"></label>
        <label class="acct-field"><span>${esc(t('account.key'))}</span><input id="acct-key" type="text" autocomplete="off" spellcheck="false" placeholder="eyJhbGciOi…"></label>
        <div class="acct-actions"><button class="tbtn primary" id="acct-connect">${esc(t('account.connect'))}</button></div>
      </div>
      ${status}
      <p class="acct-hint">${esc(t('account.keyHint'))}</p>
    </div>
    ${back}`;
  }
  if (!cloud.signedIn) {
    const mode = acctState.mode;
    const tabs = `<div class="acct-tabs" role="tablist">
      <button type="button" role="tab" data-acct-tab="in" class="${mode === 'in' ? 'on' : ''}" aria-selected="${mode === 'in'}">${esc(t('account.signIn'))}</button>
      <button type="button" role="tab" data-acct-tab="up" class="${mode === 'up' ? 'on' : ''}" aria-selected="${mode === 'up'}">${esc(t('account.signUp'))}</button>
    </div>`;
    if (mode === 'reset') {
      return `<div class="set-group acct">
        ${head}
        <p class="set-lead">${esc(t('account.resetLead', { host: cloud.host }))}</p>
        <div class="acct-form">
          <label class="acct-field"><span>${esc(t('account.email'))}</span><input id="acct-email" type="email" inputmode="email" autocomplete="username" spellcheck="false" placeholder="you@example.com"></label>
          <div class="acct-actions">
            <button class="tbtn primary" id="acct-reset-send">${esc(t('account.sendReset'))}</button>
            <button class="tbtn" type="button" data-acct-tab="in">${esc(t('account.signIn'))}</button>
          </div>
        </div>
        ${status}
        <button class="tbtn acct-remove" id="acct-remove">${esc(t('account.remove'))}</button>
      </div>
      ${back}`;
    }
    return `<div class="set-group acct">
      ${head}
      <p class="set-lead">${esc(t('account.authLead', { host: cloud.host }))}</p>
      ${tabs}
      <div class="acct-form">
        <label class="acct-field"><span>${esc(t('account.email'))}</span><input id="acct-email" type="email" inputmode="email" autocomplete="username" spellcheck="false" placeholder="you@example.com"></label>
        <label class="acct-field"><span>${esc(t('account.password'))}</span><input id="acct-pw" type="password" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}"></label>
        <div class="acct-actions">
          <button class="tbtn primary" id="acct-submit">${esc(mode === 'up' ? t('account.createBtn') : t('account.signInBtn'))}</button>
          <button class="tbtn" type="button" id="acct-forgot">${esc(t('account.forgot'))}</button>
        </div>
      </div>
      ${status}
      <p class="acct-hint">${esc(t('account.authHint'))}</p>
      <button class="tbtn acct-remove" id="acct-remove">${esc(t('account.remove'))}</button>
    </div>
    ${back}`;
  }
  const user = cloud.session.user;
  const when = cloud.meta.syncedAt ? relTime(cloud.meta.syncedAt) : '';
  return `<div class="set-group acct">
    ${head}
    <p class="set-lead">${esc(t('account.signedAs', { email: user.email || cloud.uid.slice(0, 8) }))}${user.confirmed ? '' : ` · ${esc(t('account.unverified'))}`}</p>
    <div class="set-row">
      <span class="set-lbl"><b>${esc(t('account.syncTitle'))}</b><span>${esc(t('account.syncHint'))}</span></span>
      <label class="pair-toggle"><input type="checkbox" id="acct-sync" ${cloud.consent.sync ? 'checked' : ''}></label>
    </div>
    <div class="set-row">
      <span class="set-lbl"><b>${esc(t('account.previewsTitle'))}</b><span>${esc(t('account.previewsHint'))}</span></span>
      <label class="pair-toggle"><input type="checkbox" id="acct-previews" ${cloud.consent.previews ? 'checked' : ''} ${cloud.consent.sync ? '' : 'disabled'}></label>
    </div>
    <div class="set-actions">
      <button class="tbtn primary" id="acct-sync-now" ${cloud.consent.sync ? '' : 'disabled'}>${esc(t('account.syncNow'))}</button>
      <span class="acct-last" id="acct-last">${esc(when ? t('account.lastSync', { when }) : t('account.neverSynced'))}</span>
    </div>
    ${status}
    <div class="set-note">${QA_ICONS.lock}<span>${esc(t('account.neverRaw'))} ${esc(t('account.localKept'))}</span></div>
    <div class="acct-actions">
      <button class="tbtn" id="acct-signout">${esc(t('account.signOut'))}</button>
      <button class="tbtn" id="acct-remove">${esc(t('account.remove'))}</button>
    </div>
  </div>
  ${back}`;
}

function bindAccount(pane) {
  if (!pane.querySelector('.acct')) return;
  const scoped = (id) => pane.querySelector(`#${id}`);
  const showStatus = (text, kind) => {
    const el = scoped('acct-status');
    if (!el) return;
    el.textContent = text;
    el.className = `acct-status${kind ? ` ${kind}` : ''}`;
  };
  const setBusy = (btn, busy, label) => {
    if (!btn) return;
    btn.disabled = busy;
    if (label) btn.textContent = label;
  };
  const settle = (key, kind) => {
    acctState.notice = key ? t(key) : '';
    acctState.kind = kind || '';
    renderSettingsPane();
  };

  scoped('acct-connect')?.addEventListener('click', async () => {
    const url = scoped('acct-url').value;
    const key = scoped('acct-key').value;
    const btn = scoped('acct-connect');
    const saved = cloud.saveConfig(url, key);
    if (saved.error) { showStatus(acctErrorText({ code: saved.error }), 'err'); return; }
    setBusy(btn, true, t('account.testing'));
    try {
      await cloud.test();
      settle('account.connectedStatus', 'ok');
    } catch (err) {
      cloud.removeConfig();
      setBusy(btn, false, t('account.connect'));
      showStatus(acctErrorText(err), 'err');
    }
  });

  for (const b of pane.querySelectorAll('[data-acct-tab]')) {
    b.addEventListener('click', () => {
      acctState.mode = b.dataset.acctTab === 'up' ? 'up' : 'in';
      acctState.notice = '';
      acctState.kind = '';
      renderSettingsPane();
    });
  }

  const submitAuth = async () => {
    const email = (scoped('acct-email')?.value || '').trim();
    const pw = scoped('acct-pw')?.value || '';
    if (!email || !pw) { showStatus(t('account.errFields'), 'err'); return; }
    const btn = scoped('acct-submit');
    const label = btn.textContent;
    setBusy(btn, true, t('account.working'));
    try {
      if (acctState.mode === 'up') {
        const r = await cloud.signUp(email, pw);
        acctState.mode = 'in';
        acctState.notice = r.needsConfirm ? t('account.checkEmail', { email }) : '';
        acctState.kind = r.needsConfirm ? 'ok' : '';
        renderSettingsPane();
      } else {
        await cloud.signIn(email, pw);
        acctState.notice = '';
        acctState.kind = '';
        renderSettingsPane();
      }
    } catch (err) {
      setBusy(btn, false, label);
      showStatus(acctErrorText(err), 'err');
    }
  };
  scoped('acct-submit')?.addEventListener('click', submitAuth);
  scoped('acct-pw')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });

  scoped('acct-forgot')?.addEventListener('click', () => {
    acctState.mode = 'reset';
    acctState.notice = '';
    acctState.kind = '';
    renderSettingsPane();
  });

  scoped('acct-reset-send')?.addEventListener('click', async () => {
    const email = (scoped('acct-email')?.value || '').trim();
    if (!email) { showStatus(t('account.errFields'), 'err'); return; }
    const btn = scoped('acct-reset-send');
    setBusy(btn, true, t('account.working'));
    try {
      await cloud.recover(email);
      settle('account.resetSent', 'ok');
    } catch (err) {
      setBusy(btn, false, t('account.sendReset'));
      showStatus(acctErrorText(err), 'err');
    }
  });

  scoped('acct-sync')?.addEventListener('change', (e) => {
    const sync = !!e.target.checked;
    cloud.setConsent({ sync, previews: sync ? cloud.consent.previews : false });
    acctState.notice = '';
    acctState.kind = '';
    renderSettingsPane();
  });

  scoped('acct-previews')?.addEventListener('change', (e) => {
    cloud.setConsent({ previews: !!e.target.checked });
    acctState.notice = '';
    acctState.kind = '';
    renderSettingsPane();
  });

  scoped('acct-sync-now')?.addEventListener('click', async () => {
    const btn = scoped('acct-sync-now');
    setBusy(btn, true, t('account.syncing'));
    try {
      const r = await cloud.syncNow();
      acctState.notice = (r.pulled.length || r.pushed.length || r.previews)
        ? t('account.syncDone', { pulled: r.pulled.length, pushed: r.pushed.length, previews: r.previews })
        : t('account.upToDate');
      acctState.kind = 'ok';
    } catch (err) {
      acctState.notice = acctErrorText(err);
      acctState.kind = 'err';
    }
    renderSettingsPane();
  });

  scoped('acct-signout')?.addEventListener('click', async () => {
    await cloud.signOut();
    acctState.mode = 'in';
    acctState.notice = '';
    acctState.kind = '';
    renderSettingsPane();
  });

  for (const b of pane.querySelectorAll('#acct-remove')) {
    b.addEventListener('click', () => {
      cloud.removeConfig();
      acctState.mode = 'in';
      acctState.notice = '';
      acctState.kind = '';
      renderSettingsPane();
    });
  }
}

/* ----------------------------------------------------------- onboarding */
const obState = { step: 'welcome', level: null };

function onboardDone() {
  try { return JSON.parse(localStorage.getItem(OB_KEY) || 'null')?.done === true; } catch { return false; }
}

function markOnboard() {
  try { localStorage.setItem(OB_KEY, JSON.stringify({ done: true, at: Date.now() })); } catch { /* ignore */ }
}

function obOrder() {
  const lv = obState.level || adaptive.getExperience().level;
  return lv === 'professional' ? ['level', 'name', 'theme'] : ['level', 'name', 'theme', 'flow'];
}

function syncObLevels() {
  const cur = obState.level || adaptive.getExperience().level;
  for (const c of els.onboard.querySelectorAll('[data-level-choice]')) {
    const on = c.dataset.levelChoice === cur;
    c.classList.toggle('on', on);
    c.setAttribute('aria-pressed', String(on));
  }
}

function obStep(name) {
  obState.step = name;
  if (name === 'level' && !obState.level) obState.level = adaptive.getExperience().level;
  const order = obOrder();
  for (const s of els.onboard.querySelectorAll('.ob-step')) s.hidden = s.dataset.step !== name;
  const idx = Math.max(0, order.indexOf(name));
  for (const k of els.onboard.querySelectorAll('[data-ob-stepnum]')) {
    k.textContent = t('ob.stepOf', { n: idx + 1, total: order.length });
  }
  syncObLevels();
  if (name === 'name' && els.obName && !els.obName.value) els.obName.value = wsNameStored();
  if (name === 'theme') applyTheme(currentTheme(), { persist: false });
}

function openOnboarding(step = 'welcome') {
  if (!els.onboard) return;
  obState.level = null;
  els.onboard.hidden = false;
  obStep(step);
  setTimeout(() => {
    const focusEl = step === 'welcome' ? els.obStart
      : step === 'level' ? (els.onboard.querySelector('.level-card.on') || els.obLevelNext)
        : els.obName;
    focusEl?.focus?.();
  }, 60);
}

function finishOnboarding({ go = true, tour: withTour = true } = {}) {
  els.onboard.hidden = true;
  markOnboard();
  const x = adaptive.getExperience();
  if (go) {
    goHome();
    if (withTour && x.level === 'learner' && x.chosen && !x.tourDone) startTour();
  }
}

/* ---------------------------------------------------------- guided tour */
const TOUR_STEPS = [
  { sel: '[data-tab="library"]', title: 'tour.s1.title', body: 'tour.s1.body' },
  { sel: '[data-tab="cull"]', title: 'tour.s2.title', body: 'tour.s2.body' },
  { sel: '[data-tab="edit"]', title: 'tour.s3.title', body: 'tour.s3.body' },
  { sel: '#btn-settings', title: 'tour.s4.title', body: 'tour.s4.body' },
];
const tour = { open: false, i: 0 };

function startTour() {
  if (!els.tour) return;
  tour.open = true;
  tour.i = 0;
  els.tour.hidden = false;
  showTourStep(0);
}

function showTourStep(i) {
  if (!els.tour || !tour.open) return;
  tour.i = clamp(i, 0, TOUR_STEPS.length - 1);
  const step = TOUR_STEPS[tour.i];
  const target = document.querySelector(step.sel);
  const rect = target ? target.getBoundingClientRect() : null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const visible = !!rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < vh;
  const spot = els.tourSpot;
  const card = els.tourCard;
  const cw = Math.min(320, vw - 24);
  if (visible) {
    const pad = 5;
    const x = Math.max(4, rect.left - pad);
    const y = Math.max(4, rect.top - pad);
    const w = Math.min(vw - x - 4, rect.width + pad * 2);
    const h = rect.height + pad * 2;
    spot.style.left = `${x}px`;
    spot.style.top = `${y}px`;
    spot.style.width = `${w}px`;
    spot.style.height = `${h}px`;
    spot.style.opacity = '1';
    const ch = card.offsetHeight || 190;
    let cx = rect.right + 18;
    if (cx + cw > vw - 12) cx = Math.max(12, vw - cw - 12);
    let cy = rect.top - 8;
    if (cy + ch > vh - 12) cy = Math.max(12, vh - ch - 12);
    card.style.left = `${cx}px`;
    card.style.top = `${cy}px`;
  } else {
    spot.style.opacity = '0';
    const ch = card.offsetHeight || 190;
    card.style.left = `${Math.round((vw - cw) / 2)}px`;
    card.style.top = `${Math.round((vh - ch) / 2)}px`;
  }
  els.tourKicker.textContent = t('tour.kicker', { n: tour.i + 1, total: TOUR_STEPS.length });
  els.tourTitle.textContent = t(step.title);
  els.tourBody.textContent = t(step.body);
  els.tourSkip.textContent = t('tour.skip');
  els.tourBack.hidden = tour.i === 0;
  els.tourBack.textContent = t('tour.back');
  els.tourNext.textContent = tour.i >= TOUR_STEPS.length - 1 ? t('tour.done') : t('tour.next');
}

function endTour({ done = true } = {}) {
  if (!els.tour) return;
  tour.open = false;
  els.tour.hidden = true;
  adaptive.completeTour();
  if (done) toast(t('tour.finished'), 2200);
}

/* ------------------------------------------------- adaptive guidance + coach bridge */
const COACH_FRAME_MAX = 320;

function renderGuidanceStrip() {
  const el = els.guidanceStrip;
  if (!el) return;
  const g = adaptive.guidance();
  const x = adaptive.getExperience();
  const counts = getCoachCounts();
  const nudge = adaptive.nudgeFor({ total: counts.total, issue: counts.issues });
  const parts = [];
  if (x.learning) {
    parts.push(`<div class="gs-item is-learn"><span class="gs-ic" aria-hidden="true">◈</span><p><b>${esc(t('guidance.learnPill'))}</b></p></div>`);
  }
  for (const tip of g.tips) {
    parts.push(`<div class="gs-item" data-gs-tip="${esc(tip.id)}"><span class="gs-ic" aria-hidden="true">✦</span><p>${esc(t(tip.key))}</p><button type="button" class="gs-x" data-gs-dismiss="${esc(tip.id)}" aria-label="${esc(t('guidance.dismissTip'))}">×</button></div>`);
  }
  if (nudge) {
    parts.push(`<div class="gs-item is-nudge gs-nudge"><span class="gs-ic" aria-hidden="true">✦</span><p>${esc(t(nudge.key, nudge.vars))}</p><button type="button" class="gs-btn" data-gs-open-coach>${esc(t('guidance.openCoach'))}</button><button type="button" class="gs-x" data-gs-dismiss-nudge aria-label="${esc(t('guidance.dismissTip'))}">×</button></div>`);
  }
  if (!parts.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = parts.join('');
}

const coachBridge = {
  getPhoto: (id) => photoById(id),
  getEdit: (id) => ensureEdit(id),
  getEditSnapshot: (id) => cloneEdit(ensureEdit(id || state.current)),
  async renderFrame(id) {
    const p = photoById(id);
    if (!p) throw new Error('photo not found');
    const img = await loadImage(p.preview);
    const ed = normalizeEdit(ensureEdit(id));
    const base = cropSource(orientedSource(img, orientationOf(ed)), normCrop(ed.crop));
    const bw = base.width || img.width;
    const bh = base.height || img.height;
    const scale = Math.min(1, COACH_FRAME_MAX / Math.max(bw, bh));
    const w = Math.max(24, Math.round(bw * scale));
    const h = Math.max(24, Math.round(bh * scale));
    const rendered = renderToCompat(base, toGL(ed, p), w, h);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(rendered, 0, 0, w, h);
    const im = ctx.getImageData(0, 0, w, h);
    try { rendered.width = 0; rendered.height = 0; } catch { /* ignore */ }
    return { width: w, height: h, data: im.data.buffer, jpeg: (q = 0.72) => out.toDataURL('image/jpeg', q) };
  },
  applyFields(photoId, fields) {
    if (!photoId || photoId !== state.current || !fields) return [];
    const ed = ensureEdit(photoId);
    const before = cloneEdit(ed);
    mergeCoachFields(ed, fields);
    if ('temp' in fields || 'tint' in fields) ed.wbMode = 'custom';
    clampEdit(ed);
    const out = [];
    if (fields.crop) {
      const c = normCrop(ed.crop);
      ed.crop = { ...c };
      out.push({ key: 'crop', from: before.crop, to: { ...c } });
    }
    for (const k of Object.keys(fields)) {
      if (k === 'crop' || typeof fields[k] !== 'number') continue;
      const from = Number(before[k]) || 0;
      const to = Number(ed[k]) || 0;
      if (Math.abs(to - from) > 1e-9) out.push({ key: k, from, to });
    }
    if (!out.length) {
      applyEdit(ed, before);
      return [];
    }
    state.preview = null;
    rendererImage = null;
    croppedCache = { key: '', src: null };
    syncPanel();
    scheduleRender();
    saveSoon();
    flushHistory();
    commitHistory(photoId, 'hist.coach', before);
    updateMeta(photoById(photoId));
    return out;
  },
  undo: (id) => undoEdit(id || state.current),
  toast: (msg, ms, action) => toast(msg, ms, action),
  openModal: (html) => openModal(html),
  closeModal: () => closeModal(),
  onCounts: () => renderGuidanceStrip(),
};

const consistencyBridge = {
  getPhoto: (id) => photoById(id),
  getEdit: (id) => ensureEdit(id),
  getEditSnapshot: (id) => cloneEdit(ensureEdit(id || state.current)),
  async _prep(id, fields) {
    const p = photoById(id);
    if (!p) throw new Error('photo not found');
    const img = await loadImage(p.preview);
    const ed = normalizeEdit(ensureEdit(id));
    const base = cropSource(orientedSource(img, orientationOf(ed)), normCrop(ed.crop));
    let params;
    if (!fields || !Object.keys(fields).length) {
      params = toGL(ed, p);
    } else {
      const tmp = cloneEdit(ed);
      mergeConsistencyFields(tmp, fields);
      clampEdit(tmp);
      params = toGL(tmp, p);
    }
    return { img, base, params };
  },
  async renderFrame(id, fields = null, maxDim = 256) {
    const { img, base, params } = await this._prep(id, fields);
    const bw = base.width || img.width;
    const bh = base.height || img.height;
    const scale = Math.min(1, maxDim / Math.max(bw, bh));
    const w = Math.max(24, Math.round(bw * scale));
    const h = Math.max(24, Math.round(bh * scale));
    const rendered = renderToCompat(base, params, w, h);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(rendered, 0, 0, w, h);
    const im = ctx.getImageData(0, 0, w, h);
    try { rendered.width = 0; rendered.height = 0; } catch { /* ignore */ }
    return { width: w, height: h, data: im.data.buffer, jpeg: (q = 0.72) => out.toDataURL('image/jpeg', q) };
  },
  async renderPreview(id, fields, w, h) {
    const { base, params } = await this._prep(id, fields);
    const rendered = renderToCompat(base, params, w, h);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    out.getContext('2d').drawImage(rendered, 0, 0, w, h);
    try { rendered.width = 0; rendered.height = 0; } catch { /* ignore */ }
    return out;
  },
  _refresh(ids) {
    if (!ids.length) return;
    if (ids.includes(state.current)) {
      state.preview = null;
      rendererImage = null;
      croppedCache = { key: '', src: null };
      syncPanel();
      scheduleRender();
      updateMeta(photoById(state.current));
    }
    if (state.view === 'library') renderLibrary();
    try { renderGuidanceStrip(); } catch { /* optional */ }
  },
  applyBatch(entries) {
    const applied = [];
    for (const entry of entries || []) {
      if (!entry || !entry.id || !entry.fields) continue;
      const p = photoById(entry.id);
      if (!p) continue;
      const ed = ensureEdit(entry.id);
      const before = cloneEdit(ed);
      const changes = mergeConsistencyFields(ed, entry.fields);
      if (!changes.length) continue;
      clampEdit(ed);
      applied.push({ id: entry.id, before, changes });
    }
    if (!applied.length) return [];
    flushHistory();
    for (const a of applied) commitHistory(a.id, 'hist.consistency', a.before);
    saveSoon();
    this._refresh(applied.map((a) => a.id));
    return applied;
  },
  undoBatch(batch) {
    const done = [];
    if (!Array.isArray(batch)) return done;
    flushHistory();
    for (const a of batch) {
      const ed = edits[a?.id];
      if (!ed || !a.before) continue;
      applyEdit(ed, a.before);
      commitHistory(a.id, 'hist.consistencyUndo', null);
      done.push(a.id);
    }
    if (done.length) {
      saveSoon();
      this._refresh(done);
    }
    return done;
  },
  toast: (msg, ms, action) => toast(msg, ms, action),
  openModal: (html) => openModal(html),
  closeModal: () => closeModal(),
};

function libConsistencyIds() {
  return [...lib.sel].filter((k) => k.startsWith('p:')).map((k) => k.slice(2));
}
function cullConsistencyIds() {
  if (cull.pin.length >= 2) return cull.pin.slice();
  const picks = picksFor().map((p) => p.id);
  if (picks.length >= 2) return picks;
  return currentList().map((p) => p.id);
}
function stripConsistencyIds() {
  const ids = [];
  if (state.current) ids.push(state.current);
  for (const id of state.devSel) if (!ids.includes(id)) ids.push(id);
  return ids;
}
function openConsistencyFrom(origin) {
  if (origin === 'library') openConsistency(libConsistencyIds(), { origin });
  else if (origin === 'cull') openConsistency(cullConsistencyIds(), { origin });
  else openConsistency(stripConsistencyIds(), { origin });
}

function bindShell() {
  if (els.btnSide) els.btnSide.addEventListener('click', () => setSidebar(!els.side.classList.contains('collapsed'), { persist: true }));
  for (const b of [els.btnSettings, els.mSettings]) b?.addEventListener('click', () => openSettings('appearance'));
  for (const link of document.querySelectorAll('[data-tab="library"], [data-mtab="library"]')) {
    link.addEventListener('click', () => {
      if (state.view === 'library' && lib.stack.length) setLibCollection('all');
    });
  }
  els.setNav?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-setsec]');
    if (b) openSettings(b.dataset.setsec);
  });

  els.homeWrap?.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled) return;
    homeAct(a.dataset.act, a);
  });

  $('#dev-empty')?.addEventListener('click', (e) => {
    if (!e.target.closest('[data-dev-import]')) return;
    location.hash = '#/library';
    setTimeout(() => els.libImportPhotos?.click(), 90);
  });

  els.pvCats?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-pvcat]');
    if (!c) return;
    pvState.cat = c.dataset.pvcat;
    renderPresetsView();
  });
  els.pvScenes?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-scene]');
    if (!c) return;
    pvState.scene = c.dataset.scene;
    renderPresetsView();
  });
  els.pvGrid?.addEventListener('click', (e) => {
    const card = e.target.closest('.preset-card');
    if (!card) return;
    openPresetPreview(card.dataset.pid);
  });
  $('#pvm-close')?.addEventListener('click', closePresetPreview);
  $('#pvm-close-2')?.addEventListener('click', closePresetPreview);
  $('#pvm-prev')?.addEventListener('click', () => pvmStep(-1));
  $('#pvm-next')?.addEventListener('click', () => pvmStep(1));
  $('#pvm-apply')?.addEventListener('click', () => {
    const target = state.current || state.selected || photos[0]?.id;
    if (!target) { toast(t('pv.needPhoto')); return; }
    applyPresetTo(target, pvmPid);
  });
  const pvModal = $('#pv-modal');
  pvModal?.addEventListener('wheel', (e) => {
    const ax = Math.abs(e.deltaX);
    const ay = Math.abs(e.deltaY);
    const horiz = (ax > 12 && ax >= ay) || (e.shiftKey && ay > 12);
    if (!horiz) return;
    e.preventDefault();
    const d = (ax > 12 && ax >= ay) ? e.deltaX : e.deltaY;
    pvmGesture(d > 0 ? 1 : -1);
  }, { passive: false });
  const pvmStage = $('#pvm-stage');
  let pvmSwipe = null;
  pvmStage?.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pvmSwipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  const endPvmSwipe = (e, cancel) => {
    if (!pvmSwipe || e.pointerId !== pvmSwipe.id) return;
    const dx = e.clientX - pvmSwipe.x;
    const dy = e.clientY - pvmSwipe.y;
    pvmSwipe = null;
    if (cancel) return;
    if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.25) pvmGesture(dx < 0 ? 1 : -1);
  };
  pvmStage?.addEventListener('pointerup', (e) => endPvmSwipe(e, false));
  pvmStage?.addEventListener('pointercancel', (e) => endPvmSwipe(e, true));
  pvModal?.addEventListener('click', (e) => {
    if (e.target.id === 'pv-modal') closePresetPreview();
    const scene = e.target.closest('[data-pvm-scene]');
    if (scene) {
      pvState.scene = scene.dataset.pvmScene;
      renderPresetsView();
      renderPresetPreview();
      return;
    }
    const cat = e.target.closest('[data-pvm-cat]');
    if (cat) {
      pvState.cat = cat.dataset.pvmCat;
      renderPresetsView();
      renderPresetPreview();
    }
  });

  els.obStart?.addEventListener('click', () => obStep('level'));
  els.obExplore?.addEventListener('click', () => finishOnboarding({ tour: false }));
  els.obClose?.addEventListener('click', () => finishOnboarding({ tour: false }));
  els.obLevels?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-level-choice]');
    if (!c) return;
    obState.level = c.dataset.levelChoice;
    syncObLevels();
  });
  els.obLevelBack?.addEventListener('click', () => obStep('welcome'));
  els.obLevelNext?.addEventListener('click', () => {
    adaptive.setLevel(obState.level || adaptive.getExperience().level, { chosen: true });
    obStep('name');
  });
  els.obNameSkip?.addEventListener('click', () => obStep('theme'));
  els.obNameNext?.addEventListener('click', () => {
    setWsName(els.obName.value, { persist: true });
    obStep('theme');
  });
  els.obName?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      setWsName(els.obName.value, { persist: true });
      obStep('theme');
    }
  });
  els.obThemeBack?.addEventListener('click', () => obStep('name'));
  els.obThemeNext?.addEventListener('click', () => {
    const lv = obState.level || adaptive.getExperience().level;
    if (lv === 'professional') finishOnboarding();
    else obStep('flow');
  });
  els.obFlowBack?.addEventListener('click', () => obStep('theme'));
  els.obFlowDone?.addEventListener('click', () => finishOnboarding());
  bindThemeChoices(els.onboard);

  els.tourNext?.addEventListener('click', () => {
    if (tour.i >= TOUR_STEPS.length - 1) endTour();
    else showTourStep(tour.i + 1);
  });
  els.tourBack?.addEventListener('click', () => showTourStep(tour.i - 1));
  els.tourSkip?.addEventListener('click', () => endTour({ done: false }));
  window.addEventListener('resize', () => { if (tour.open) showTourStep(tour.i); });

  els.guidanceStrip?.addEventListener('click', (e) => {
    const d = e.target.closest('[data-gs-dismiss]');
    if (d) { adaptive.dismissHint(d.dataset.gsDismiss); renderGuidanceStrip(); return; }
    if (e.target.closest('[data-gs-dismiss-nudge]')) { adaptive.dismissNudge(); renderGuidanceStrip(); return; }
    if (e.target.closest('[data-gs-open-coach]')) openCoach();
  });

  $('#lib-sel-consistency')?.addEventListener('click', () => openConsistencyFrom('library'));
  $('#btn-cull-consistency')?.addEventListener('click', () => openConsistencyFrom('cull'));
  $('#btn-strip-consistency')?.addEventListener('click', () => openConsistencyFrom('filmstrip'));
}

/* ------------------------------------------------------------------- boot */
async function init() {
  applyI18n(document);
  applyTheme(document.documentElement.dataset.theme || 'atelier', { persist: false });
  applyMode(modePref(), { persist: false });
  applyCanvasBg(readPref(CANVASBG_KEY, 'dark'), { persist: false });
  setWsName(wsNameStored());
  try { setSidebar(localStorage.getItem(SIDEBAR_KEY) === '1'); } catch { /* ignore */ }
  bindShell();
  adaptive.initAdaptive();
  initPhotoCoach(coachBridge);
  initConsistency(consistencyBridge);
  adaptive.subscribe(() => {
    syncAdvToggle();
    renderGuidanceStrip();
    if (state.view === 'settings' && settingsSection === 'guidance') renderSettingsPane();
  });
  try {
    window.__joyAdaptive = {
      snapshot: adaptive.adaptiveSnapshot,
      guidance: adaptive.guidance,
      experience: adaptive.getExperience,
      mastery: adaptive.mastery,
    };
  } catch { /* diagnostics only */ }
  // The Library starts empty on every browser profile; only photos the user
  // imports into this browser's IndexedDB are shown.
  try {
    const recs = await listLocal();
    for (const rec of recs) {
      try {
        const p = hydrateLocal(rec);
        if (p.preview && (p.width || p.failed)) photos.push(p);
      } catch (err) {
        console.warn('Skipped stored photo', err);
      }
    }
  } catch (err) {
    console.warn('Library unavailable', err);
  }
  for (const p of photos) if (libNames[p.id]) p.title = libNames[p.id];
  await loadFoldersIntoLib();
  syncVirtualCopies();
  resort();
  loadCullState();
  buildPanel();
  buildFilmstrip();
  setupImportInputs();
  bindEvents();
  initSmartSort({ bridge: smartBridge });
  const smartBtn = $('#btn-smart-sort');
  if (smartBtn) smartBtn.addEventListener('click', () => { location.hash = '#/cull/smart'; });
  updateStatus();
  if (cloud.captureRedirect()) { /* email-confirmation link adopted */ }
  cloud.restore().then((ok) => {
    if (ok && state.view === 'settings' && settingsSection === 'account') renderSettingsPane();
  }).catch(() => { /* stay signed out */ });
  route();
  const skipIntro = new URLSearchParams(location.search).has('skipintro');
  if (!skipIntro && !onboardDone()) openOnboarding('welcome');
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
