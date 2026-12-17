/* JOY STUDIO — Adaptive Experience (v59)
   Experience level (learner / creator / professional), Learning Mode and
   behaviour signals that tune how much guidance the workspace offers.
   Stored per browser in joy.experience.v1; never uploaded. */

export const LEVELS = ['learner', 'creator', 'professional'];
const KEY = 'joy.experience.v1';
const NUDGE_SUPPRESS_MS = 6 * 60 * 60 * 1000;
const LIGHT_KEYS = new Set(['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']);
const WB_KEYS = new Set(['temp', 'tint']);
const STRUGGLE_LABEL = /^(slider\.(contrast|highlights|shadows|whites|blacks|temp|tint|vibrance|saturation)|curve|grading|hist\.curve|hist\.wb)/;

const fresh = () => ({
  v: 1,
  level: 'creator',
  learning: false,
  chosen: false,
  tourDone: false,
  advOpen: false,
  signals: {
    light: 0, wb: 0, tone: 0, toneUndos: 0, undos: 0,
    coachDismiss: 0, explains: 0, coachOpens: 0, coachApplies: 0,
    hints: {}, nudgeDismissedAt: 0,
  },
  updatedAt: 0,
});

let exp = null;
const subs = new Set();
let saveTimer = 0;
let emitTimer = 0;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100000) : 0;
}

function sanitize(raw) {
  const out = fresh();
  if (!raw || typeof raw !== 'object') return out;
  if (LEVELS.includes(raw.level)) out.level = raw.level;
  out.learning = raw.learning === true;
  out.chosen = raw.chosen === true;
  out.tourDone = raw.tourDone === true;
  out.advOpen = raw.advOpen === true;
  const s = raw.signals && typeof raw.signals === 'object' ? raw.signals : {};
  for (const k of ['light', 'wb', 'tone', 'toneUndos', 'undos', 'coachDismiss', 'explains', 'coachOpens', 'coachApplies', 'nudgeDismissedAt']) out.signals[k] = num(s[k]);
  if (s.hints && typeof s.hints === 'object') {
    for (const k of Object.keys(s.hints)) if (s.hints[k]) out.signals.hints[k] = true;
  }
  out.updatedAt = num(raw.updatedAt);
  return out;
}

function ensure() {
  if (exp) return exp;
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { raw = null; }
  exp = sanitize(raw);
  return exp;
}

function save() {
  const x = ensure();
  x.updatedAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* private mode: keep in memory */ }
}

function emit() {
  for (const fn of [...subs]) {
    try { fn(getExperience()); } catch (err) { console.error(err); }
  }
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 350);
}

function emitSoon() {
  clearTimeout(emitTimer);
  emitTimer = setTimeout(emit, 420);
}

export function getExperience() {
  return JSON.parse(JSON.stringify(ensure()));
}

export function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export function applyAdaptive() {
  const x = ensure();
  const r = typeof document !== 'undefined' ? document.documentElement : null;
  if (r) {
    r.dataset.level = x.level;
    r.dataset.learn = x.learning ? '1' : '0';
  }
  return x;
}

export function initAdaptive() {
  applyAdaptive();
  return getExperience();
}

export function setLevel(level, { chosen = true } = {}) {
  if (!LEVELS.includes(level)) return getExperience();
  const x = ensure();
  const changed = x.level !== level || !x.chosen;
  x.level = level;
  if (chosen) x.chosen = true;
  if (changed) x.learning = level === 'learner';
  if (level !== 'learner') x.advOpen = false;
  save();
  applyAdaptive();
  emit();
  return getExperience();
}

export function setLearning(on) {
  const x = ensure();
  x.learning = !!on;
  save();
  applyAdaptive();
  emit();
  return getExperience();
}

export function setAdvOpen(open) {
  const x = ensure();
  x.advOpen = !!open;
  save();
  applyAdaptive();
  emit();
  return getExperience();
}

export function completeTour() {
  const x = ensure();
  x.tourDone = true;
  save();
  return getExperience();
}

export function resetSignals() {
  const x = ensure();
  x.signals = fresh().signals;
  x.advOpen = false;
  save();
  applyAdaptive();
  emit();
  return getExperience();
}

/* ------------------------------------------------------------ behaviour */
export function sliderGroup(key) {
  if (LIGHT_KEYS.has(key)) return 'light';
  if (WB_KEYS.has(key)) return 'wb';
  return 'tone';
}

export function noteSlider(key) {
  const x = ensure();
  x.signals[sliderGroup(key)] += 1;
  saveSoon();
  emitSoon();
}

export function noteUndo(label = '') {
  const x = ensure();
  x.signals.undos += 1;
  if (STRUGGLE_LABEL.test(String(label || ''))) x.signals.toneUndos += 1;
  saveSoon();
  emitSoon();
}

export function noteCoach(type) {
  const x = ensure();
  const s = x.signals;
  if (type === 'open') s.coachOpens += 1;
  else if (type === 'apply') s.coachApplies += 1;
  else if (type === 'explain') s.explains += 1;
  else if (type === 'dismiss') s.coachDismiss += 1;
  else if (type === 'nudge-dismiss') s.nudgeDismissedAt = Date.now();
  else return;
  save();
  emitSoon();
}

export function dismissHint(id) {
  const x = ensure();
  if (!id) return;
  x.signals.hints[id] = true;
  save();
  emit();
}

export function restoreHints() {
  const x = ensure();
  x.signals.hints = {};
  save();
  emit();
}

export function dismissNudge() {
  noteCoach('nudge-dismiss');
  emit();
}

/* -------------------------------------------------------------- decisions */
export function mastery(x = ensure()) {
  const s = x.signals;
  const light = s.light >= 16;
  const wb = s.wb >= 8;
  const steady = s.toneUndos < 2;
  return { light, wb, steady, basics: light && wb && steady };
}

export function advCollapsed(x = ensure()) {
  return x.level === 'learner' && !mastery(x).basics && !x.advOpen;
}

function nudgesSuppressed(x) {
  const s = x.signals;
  return s.coachDismiss >= 3 || (s.nudgeDismissedAt > 0 && Date.now() - s.nudgeDismissedAt < NUDGE_SUPPRESS_MS);
}

export function nudgeFor(counts = {}) {
  const x = ensure();
  if (nudgesSuppressed(x)) return null;
  const total = counts.total || 0;
  if (x.level === 'learner' && total > 0) return { key: 'guidance.nudge.learner', vars: { n: total } };
  if (x.level === 'creator' && (counts.issue || 0) > 0) return { key: 'guidance.nudge.creator', vars: { n: counts.issue } };
  return null;
}

export function guidance() {
  const x = ensure();
  const s = x.signals;
  const m = mastery(x);
  const wantsExplain = s.explains >= 2;
  const tips = [];
  if (x.level === 'learner' && !m.light) tips.push({ id: 'light', key: 'guidance.tip.light' });
  else if (x.level === 'learner' && !m.wb) tips.push({ id: 'wb', key: 'guidance.tip.wb' });
  if (s.toneUndos >= 2) tips.push({ id: 'toneStruggle', key: 'guidance.tip.toneStruggle' });
  if (m.basics && x.level === 'learner') tips.push({ id: 'mastered', key: 'guidance.tip.mastered' });
  if (wantsExplain && x.level !== 'professional') tips.push({ id: 'explain', key: 'guidance.tip.explain' });
  const visible = tips.filter((tp) => !s.hints[tp.id]).slice(0, 2);
  if (!visible.length && x.learning && x.level !== 'professional' && !s.hints.learn) visible.push({ id: 'learn', key: 'guidance.tip.learn' });
  return {
    level: x.level,
    learning: x.learning,
    mastery: m,
    basicsMastered: m.basics,
    suppressNudges: nudgesSuppressed(x),
    wantsExplain,
    advCollapsed: advCollapsed(x),
    tips: visible,
  };
}

export function adaptiveSnapshot() {
  const x = ensure();
  return {
    level: x.level, learning: x.learning, chosen: x.chosen, tourDone: x.tourDone, advOpen: x.advOpen,
    signals: JSON.parse(JSON.stringify(x.signals)), guidance: guidance(), nudgeSuppressed: nudgesSuppressed(x),
  };
}
