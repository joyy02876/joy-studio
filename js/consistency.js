/* JOY STUDIO — Session Consistency panel (v59)
   Suggests per-photo corrections toward a chosen reference for a group of
   photos picked in Library, Cull or the Develop filmstrip. Analysis runs in
   a Worker on the user's own rendered pixels; local by default. An optional
   external endpoint is called only after an explicit consent dialog, and the
   key lives in sessionStorage only. */
import { t } from './i18n.js?v=59';
import {
  imageStats, classifyLighting, suggestReference, planCorrections,
  normalizeRemoteConsistency, CONSISTENCY_VERSION, CONSISTENCY_FIELDS, FIELD_RANGE, formatFieldValue,
  LIGHTING_CLASSES,
} from './consistency-engine.js?v=59';

const PROVIDER_KEY = 'joy.cs.provider.v1';
const KEY_SESSION = 'joy.cs.key';
const REMOTE_TIMEOUT_MS = 20000;
const FRAME_MAX = 256;
const PREVIEW_H = 112;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const yieldUI = () => new Promise((r) => setTimeout(r, 0));

const cs = {
  bridge: null, root: null, inited: false, open: false, origin: '',
  ids: [], names: new Map(),
  status: 'idle', error: null, cancelled: false,
  progress: { done: 0, total: 0 },
  items: [], referenceId: '', referenceReason: null,
  rows: [], decision: new Map(), manual: new Map(), excluded: new Set(), preserve: new Set(),
  applied: null, appliedIds: new Set(),
  cache: new Map(), cacheHit: false, runs: 0, runner: '',
  worker: null, workerBroken: false, wseq: 0, wpending: new Map(),
  seq: 0, previews: { done: 0, total: 0, token: 0 },
  remote: { error: null, busy: false, result: null, lastConsent: 0 },
  el: {},
};

const tSafe = (key, vars) => { const s = t(key, vars); return s === key && vars ? key : s; };
const envLabel = (env) => tSafe(`cs.env.${env}`);

/* --------------------------------------------------------------- helpers */
function statsKey(ids) {
  return JSON.stringify([...ids].sort().map((id) => {
    const e = cs.bridge.getEditSnapshot(id) || {};
    const p = cs.bridge.getPhoto(id) || {};
    return [id, p.width || 0, p.height || 0, e.exposure, e.temp, e.tint, e.contrast, e.highlights, e.shadows,
      e.whites, e.blacks, e.vibrance, e.saturation, e.bw ? 1 : 0, e.crop, e.curves, e.hsl ? 1 : 0, e.grading ? 1 : 0];
  }));
}

function itemOf(id) { return cs.items.find((x) => x.id === id) || null; }
function rowOf(id) { return cs.rows.find((r) => r.id === id) || null; }

function effectiveFields(row) {
  if (row.status !== 'correct') return {};
  const m = cs.manual.get(row.id);
  return m ? { ...m } : { ...row.fields };
}

function decisionOf(row) {
  if (row.status !== 'correct') return null;
  const d = cs.decision.get(row.id);
  if (d === 'accept' || d === 'reject') return d;
  return row.defaultAccept ? 'accept' : null;
}

function acceptedRows() {
  return cs.rows.filter((r) => r.status === 'correct' && decisionOf(r) === 'accept');
}

/* ---------------------------------------------------------------- worker */
function getWorker() {
  if (cs.workerBroken) return null;
  if (cs.worker) return cs.worker;
  try {
    const w = new Worker(new URL('./consistency-worker.js?v=59', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const { id, results, error } = e.data || {};
      const p = cs.wpending.get(id);
      if (!p) return;
      cs.wpending.delete(id);
      clearTimeout(p.timer);
      if (error) p.reject(new Error(error));
      else p.resolve(results);
    };
    w.onerror = () => {
      cs.workerBroken = true;
      try { w.terminate(); } catch { /* ignore */ }
      cs.worker = null;
      for (const p of cs.wpending.values()) { clearTimeout(p.timer); p.reject(new Error('worker-error')); }
      cs.wpending.clear();
    };
    cs.worker = w;
    return w;
  } catch {
    cs.workerBroken = true;
    return null;
  }
}

function statsInWorker(frames) {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('no-worker'));
  const id = ++cs.wseq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (cs.wpending.has(id)) { cs.wpending.delete(id); reject(new Error('worker-timeout')); }
    }, 15000);
    cs.wpending.set(id, { resolve, reject, timer });
    try {
      w.postMessage({ id, frames });
    } catch (err) {
      clearTimeout(timer);
      cs.wpending.delete(id);
      reject(err);
    }
  });
}

async function statsFor(frames) {
  try {
    const res = await statsInWorker(frames);
    cs.runner = 'worker';
    return res;
  } catch {
    cs.runner = 'inline';
    return frames.map((f) => {
      const stats = imageStats(f);
      return { id: f.id, error: stats ? null : 'empty-frame', stats, lighting: stats ? classifyLighting(stats) : null };
    });
  }
}

/* ---------------------------------------------------------------- analyse */
export function openConsistency(ids = [], opts = {}) {
  if (!cs.bridge) return false;
  const unique = [];
  for (const id of ids) {
    if (id && !unique.includes(id) && cs.bridge.getPhoto(id) && !cs.bridge.getPhoto(id).failed) unique.push(id);
  }
  if (unique.length < 2) {
    try { cs.bridge.toast(t('cs.needTwo'), 2800); } catch { /* ignore */ }
    return false;
  }
  cs.ids = unique;
  cs.origin = opts.origin || '';
  cs.names = new Map(unique.map((id) => [id, cs.bridge.getPhoto(id)?.title || id]));
  cs.status = 'analyzing';
  cs.error = null;
  cs.cancelled = false;
  cs.items = [];
  cs.rows = [];
  cs.referenceId = '';
  cs.referenceReason = null;
  cs.decision = new Map();
  cs.manual = new Map();
  cs.excluded = new Set();
  cs.preserve = new Set();
  cs.applied = null;
  cs.appliedIds = new Set();
  cs.cacheHit = false;
  cs.remote = { error: null, busy: false, result: null, lastConsent: cs.remote.lastConsent || 0 };
  cs.open = true;
  const seq = ++cs.seq;
  ensureRoot();
  cs.root.hidden = false;
  document.body.classList.add('cs-open');
  render();
  runAnalysis(seq);
  return true;
}

export function closeConsistency() {
  if (!cs.open) return;
  cs.seq += 1;
  cs.open = false;
  cs.status = cs.status === 'analyzing' ? 'cancelled' : cs.status;
  if (cs.root) cs.root.hidden = true;
  document.body.classList.remove('cs-open');
  try { cs.bridge?.closeModal?.(); } catch { /* ignore */ }
}

async function runAnalysis(seq) {
  const ids = cs.ids.slice();
  cs.status = 'analyzing';
  cs.error = null;
  cs.cancelled = false;
  cs.cacheHit = false;
  cs.progress = { done: 0, total: ids.length + 1 };
  render();
  const key = statsKey(ids);
  if (cs.cache.has(key)) {
    const hit = cs.cache.get(key);
    if (seq !== cs.seq) return;
    cs.items = hit.items;
    cs.cacheHit = true;
    cs.runner = 'cache';
    cs.progress.done = cs.progress.total;
    finishAnalysis({ keepReference: !!cs.referenceId && hit.items.some((i) => i.id === cs.referenceId) });
    return;
  }
  const frames = [];
  for (let i = 0; i < ids.length; i += 1) {
    if (seq !== cs.seq || cs.cancelled) return;
    const id = ids[i];
    try {
      const frame = await cs.bridge.renderFrame(id, null, FRAME_MAX);
      frames.push({ id, width: frame.width, height: frame.height, data: frame.data });
    } catch (err) {
      console.warn('Consistency frame failed', id, err);
    }
    if (seq !== cs.seq || cs.cancelled) return;
    cs.progress.done = i + 1;
    updateProgress();
    await yieldUI();
  }
  if (seq !== cs.seq || cs.cancelled) return;
  let results;
  try {
    results = await statsFor(frames);
  } catch (err) {
    if (seq !== cs.seq) return;
    cs.status = 'error';
    cs.error = { kind: 'stats', msg: String(err?.message || err).slice(0, 160) };
    render();
    return;
  }
  if (seq !== cs.seq || cs.cancelled) return;
  const byId = new Map(results.map((r) => [r.id, r]));
  cs.items = ids.map((id) => {
    const r = byId.get(id);
    return { id, name: cs.names.get(id) || id, stats: r?.stats || null, lighting: r?.lighting || null };
  });
  cs.runs += 1;
  cs.cache.set(key, { items: cs.items });
  if (cs.cache.size > 6) cs.cache.delete(cs.cache.keys().next().value);
  cs.progress.done = cs.progress.total;
  finishAnalysis({ keepReference: false });
}

function finishAnalysis({ keepReference }) {
  if (!keepReference || !cs.referenceId || !cs.items.some((i) => i.id === cs.referenceId)) {
    const sug = suggestReference(cs.items);
    cs.referenceId = sug?.id || cs.items[0]?.id || '';
    cs.referenceReason = sug ? { key: sug.reasonKey, vars: sug.reasonVars, user: false } : null;
  } else if (cs.referenceReason && cs.referenceReason.user) {
    const it = itemOf(cs.referenceId);
    cs.referenceReason = { key: 'cs.ref.user', vars: { name: it?.name || '' }, user: true };
  }
  planAndRender();
  cs.status = 'done';
  render();
  paintPreviews();
}

function planAndRender() {
  const plan = planCorrections(cs.items, {
    referenceId: cs.referenceId,
    excludeIds: [...cs.excluded],
    preserveIds: [...cs.preserve],
  });
  cs.rows = plan.rows;
  cs.counts = plan.counts;
  cs.decision = new Map();
  cs.manual = new Map();
  for (const r of cs.rows) if (r.status === 'correct') cs.decision.set(r.id, r.defaultAccept ? 'accept' : null);
}

function setReference(id, user) {
  const it = itemOf(id);
  if (!it) return;
  cs.referenceId = id;
  if (user) {
    const sug = suggestReference(cs.items);
    cs.referenceReason = sug && sug.id === id
      ? { key: sug.reasonKey, vars: sug.reasonVars, user: false }
      : { key: 'cs.ref.user', vars: { name: it.name }, user: true };
  }
  planAndRender();
  render();
  paintPreviews();
}

/* --------------------------------------------------------------- previews */
let previewTimers = new Map();
function rowFieldsSig(row) { return JSON.stringify(effectiveFields(row)); }

async function paintRow(rowEl, row, token) {
  if (!rowEl || token !== cs.previews.token) return;
  const origCv = rowEl.querySelector('canvas[data-cs-prev="orig"]');
  const sugCv = rowEl.querySelector('canvas[data-cs-prev="sug"]');
  const pw = Number(origCv?.width) || 140;
  const ph = Number(origCv?.height) || PREVIEW_H;
  try {
    const oc = await cs.bridge.renderPreview(row.id, null, pw, ph);
    if (token !== cs.previews.token || !origCv.isConnected) { try { oc.width = 0; } catch { /* ignore */ } return; }
    const octx = origCv.getContext('2d');
    octx.clearRect(0, 0, pw, ph);
    octx.drawImage(oc, 0, 0, pw, ph);
    const fields = effectiveFields(row);
    if (sugCv) {
      const sctx = sugCv.getContext('2d');
      sctx.clearRect(0, 0, pw, ph);
      if (Object.keys(fields).length) {
        const sc = await cs.bridge.renderPreview(row.id, fields, pw, ph);
        if (token !== cs.previews.token || !sugCv.isConnected) { try { sc.width = 0; } catch { /* ignore */ } try { oc.width = 0; } catch { /* ignore */ } return; }
        sctx.drawImage(sc, 0, 0, pw, ph);
        try { sc.width = 0; } catch { /* ignore */ }
      } else {
        sctx.drawImage(oc, 0, 0, pw, ph);
      }
    }
    try { oc.width = 0; } catch { /* ignore */ }
    rowEl.dataset.painted = '1';
  } catch (err) {
    console.warn('Consistency preview failed', row.id, err);
  } finally {
    cs.previews.done += 1;
  }
}

async function paintPreviews() {
  const token = ++cs.previews.token;
  const rows = cs.rows.slice();
  cs.previews.done = 0;
  cs.previews.total = rows.reduce((n, r) => n + (r.role === 'reference' || r.status === 'excluded' ? 1 : 2), 0);
  for (const row of rows) {
    if (token !== cs.previews.token || !cs.open) return;
    const rowEl = cs.root.querySelector(`[data-cs-row="${row.id}"]`);
    await paintRow(rowEl, row, token);
    await yieldUI();
  }
  if (token === cs.previews.token) { cs.previews.done = cs.previews.total; updateFoot(); }
}

function refreshSuggested(rowEl, row) {
  clearTimeout(previewTimers.get(row.id));
  previewTimers.set(row.id, setTimeout(async () => {
    const token = cs.previews.token;
    if (!rowEl || !rowEl.isConnected) return;
    const sugCv = rowEl.querySelector('canvas[data-cs-prev="sug"]');
    if (!sugCv) return;
    const pw = Number(sugCv.width) || 140;
    const ph = Number(sugCv.height) || PREVIEW_H;
    const fields = effectiveFields(row);
    try {
      const sctx = sugCv.getContext('2d');
      if (!Object.keys(fields).length) {
        const origCv = rowEl.querySelector('canvas[data-cs-prev="orig"]');
        sctx.clearRect(0, 0, pw, ph);
        if (origCv) sctx.drawImage(origCv, 0, 0, pw, ph);
        return;
      }
      const sc = await cs.bridge.renderPreview(row.id, fields, pw, ph);
      if (token !== cs.previews.token || !sugCv.isConnected) { try { sc.width = 0; } catch { /* ignore */ } return; }
      sctx.clearRect(0, 0, pw, ph);
      sctx.drawImage(sc, 0, 0, pw, ph);
      try { sc.width = 0; } catch { /* ignore */ }
    } catch (err) {
      console.warn('Consistency adjust preview failed', row.id, err);
    }
  }, 90));
}

/* ------------------------------------------------------------------ DOM */
function ensureRoot() {
  if (cs.root) return;
  const root = document.createElement('div');
  root.className = 'consistency-overlay';
  root.id = 'consistency-overlay';
  root.hidden = true;
  root.innerHTML = '<div class="consistency-modal" role="dialog" aria-modal="true" aria-label="Session consistency"></div>';
  document.body.appendChild(root);
  cs.root = root;
  cs.modal = root.querySelector('.consistency-modal');
  root.addEventListener('click', onRootClick);
  root.addEventListener('change', onRootChange);
  root.addEventListener('input', onRootInput);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cs.open && cs.root && !cs.root.hidden) {
      e.stopPropagation();
      closeConsistency();
    }
  }, true);
}

function rowHTML(row) {
  const it = itemOf(row.id);
  const name = it?.name || cs.names.get(row.id) || row.id;
  const st = it?.stats;
  const sw = st?.width || 4;
  const sh = st?.height || 3;
  const ph = PREVIEW_H;
  const pw = Math.max(72, Math.min(200, Math.round((ph * sw) / Math.max(1, sh))));
  const isRef = row.role === 'reference';
  const dec = decisionOf(row);
  const fields = effectiveFields(row);
  const env = it?.lighting?.env || '';
  const adjusted = cs.manual.has(row.id);
  const applied = cs.appliedIds.has(row.id);
  const flags = [];
  if (isRef) flags.push(`<span class="cs-badge cs-ref">${esc(t('cs.reference'))}</span>`);
  if (row.status === 'correct') flags.push(`<span class="cs-badge cs-conf">${esc(t('cs.conf', { p: Math.round(row.confidence * 100) }))}</span>`);
  if (row.flagged && row.flagged !== 'excluded') flags.push(`<span class="cs-badge cs-flag">${esc(t(`cs.flag.${row.flagged}`))}</span>`);
  if (applied) flags.push(`<span class="cs-badge cs-applied">${esc(t('cs.appliedBadge'))}</span>`);
  const whyKey = row.status === 'excluded' ? 'cs.why.excluded' : row.reasonKey;
  const why = whyKey ? `<p class="cs-why">${esc(tSafe(whyKey, row.reasonVars || {}))}</p>` : '';
  let fieldsHTML = '';
  if (row.status === 'correct') {
    const keys = Object.keys(row.fields);
    fieldsHTML = `<div class="cs-fields">${keys.map((k) => {
      const range = FIELD_RANGE[k];
      const v = Number.isFinite(fields[k]) ? fields[k] : row.fields[k];
      return `<label class="cs-field" data-cs-field-row="${k}"><span class="cs-field-name">${esc(t(`cs.field.${k}`))}</span>
        <input type="range" data-cs-field="${k}" min="${range[0]}" max="${range[1]}" step="${range[2]}" value="${v}">
        <output data-cs-out="${k}">${esc(formatFieldValue(k, v))}</output></label>`;
    }).join('')}</div>`;
  }
  let actions = '';
  if (row.status === 'correct') {
    actions = `<div class="cs-actions">
      <label class="cs-accept"><input type="checkbox" data-cs-accept ${dec === 'accept' ? 'checked' : ''}> <span>${esc(t('cs.accept'))}</span></label>
      <button type="button" class="tbtn sm" data-cs-reject>${esc(t('cs.reject'))}</button>
      <button type="button" class="tbtn sm" data-cs-exclude>${esc(t('cs.exclude'))}</button>
      ${adjusted ? `<span class="cs-adjusted">${esc(t('cs.adjusted'))}</span>` : ''}
    </div>`;
  } else if (row.status === 'excluded') {
    actions = `<div class="cs-actions"><button type="button" class="tbtn sm" data-cs-restore-include>${esc(t('cs.restore'))}</button></div>`;
  }
  const sugFig = row.status === 'excluded'
    ? ''
    : `<figure><canvas data-cs-prev="sug" width="${pw}" height="${ph}"></canvas><figcaption>${esc(t('cs.suggested'))}</figcaption></figure>`;
  return `<article class="cs-row" data-cs-row="${esc(row.id)}" data-status="${esc(row.status)}" data-flagged="${esc(row.flagged || '')}" data-decision="${esc(dec || '')}" data-adjusted="${adjusted ? '1' : '0'}" data-applied="${applied ? '1' : '0'}">
    <header class="cs-row-head">
      <label class="cs-refpick"><input type="radio" name="cs-ref" data-cs-ref="${esc(row.id)}" ${isRef ? 'checked' : ''} aria-label="${esc(t('cs.useAsReference'))}"><span class="cs-name">${esc(name)}</span></label>
      <span class="cs-badge cs-env">${esc(envLabel(env))}</span>
      ${flags.join('')}
    </header>
    <div class="cs-body">
      <div class="cs-previews">
        <figure><canvas data-cs-prev="orig" width="${pw}" height="${ph}"></canvas><figcaption>${esc(t('cs.original'))}</figcaption></figure>
        ${sugFig}
      </div>
      <div class="cs-info">
        ${why}
        ${fieldsHTML}
        ${actions}
      </div>
    </div>
  </article>`;
}

function rowsHTML() {
  if (!cs.rows.length) return '';
  return cs.rows.map(rowHTML).join('');
}

function statusHTML() {
  if (cs.status === 'analyzing') {
    const { done, total } = cs.progress;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return `<div class="cs-progress-bar"><i style="width:${pct}%"></i></div>
      <p class="cs-status-line" data-cs-status-line>${esc(t('cs.analyzing', { done, total }))}</p>`;
  }
  if (cs.status === 'cancelled') {
    return `<p class="cs-status-line" data-cs-status-line>${esc(t('cs.cancelled'))}</p>`;
  }
  if (cs.status === 'error') {
    return `<p class="cs-status-line cs-err" data-cs-status-line>${esc(t('cs.failed', { msg: cs.error?.msg || '' }))}</p>`;
  }
  const c = cs.counts || { correct: 0, close: 0, flagged: 0, excluded: 0 };
  const parts = [t('cs.summary', { correct: c.correct, close: c.close })];
  if (c.flagged) parts.push(t('cs.flaggedN', { n: c.flagged }));
  if (cs.cacheHit) parts.push(t('cs.cache'));
  return `<p class="cs-status-line" data-cs-status-line>${esc(parts.join(' · '))}</p>`;
}

function footInfoHTML() {
  if (cs.status !== 'done') return '';
  const ref = itemOf(cs.referenceId);
  const reason = cs.referenceReason ? tSafe(cs.referenceReason.key, cs.referenceReason.vars) : '';
  return `<p class="cs-ref-line" data-cs-ref-line>${esc(t('cs.referenceIs', { name: ref?.name || '', reason }))} ${esc(t('cs.pickRef'))}</p>`;
}

function render() {
  if (!cs.modal) return;
  const analyzing = cs.status === 'analyzing';
  const c = cs.counts || { correct: 0, close: 0, flagged: 0, excluded: 0 };
  const nAcc = acceptedRows().length;
  const ref = itemOf(cs.referenceId);
  const reason = cs.referenceReason ? tSafe(cs.referenceReason.key, cs.referenceReason.vars) : '';
  const remoteLine = cs.remote.busy
    ? `<p class="cs-remote-line" data-cs-remote-line>${esc(t('cs.remote.sending'))}</p>`
    : cs.remote.error
      ? `<p class="cs-remote-line cs-err" data-cs-remote-line>${esc(cs.remote.error)}</p>`
      : cs.remote.result
        ? `<p class="cs-remote-line" data-cs-remote-line>${esc(t('cs.remote.done', { n: cs.remote.result.count }))}</p>`
        : '';
  const appliedLine = cs.applied
    ? `<div class="cs-applied-banner" data-cs-applied><span>${esc(t('cs.applied', { n: cs.applied.count }))}</span><button type="button" class="tbtn sm" id="cs-undo">${esc(t('cs.undo'))}</button></div>`
    : '';
  cs.modal.innerHTML = `
    <header class="cs-head">
      <div>
        <h3>${esc(t('cs.title'))}</h3>
        <p class="cs-sub">${esc(t('cs.sub', { n: cs.ids.length }))}</p>
      </div>
      <div class="cs-head-actions">
        <button type="button" class="tbtn" id="cs-remote-open" ${cs.status === 'done' ? '' : 'disabled'}>${esc(t('cs.remote.open'))}</button>
        <button type="button" class="tbtn" id="cs-close">${esc(t('cs.close'))}</button>
      </div>
    </header>
    <div class="cs-progress" data-cs-progress>${statusHTML()}
      ${analyzing ? `<button type="button" class="tbtn sm" id="cs-cancel">${esc(t('cs.cancel'))}</button>` : ''}
      ${cs.status === 'cancelled' || cs.status === 'error' ? `<button type="button" class="tbtn sm primary" id="cs-retry">${esc(t('cs.retry'))}</button>` : ''}
    </div>
    ${appliedLine}
    ${remoteLine}
    <div class="cs-list" data-cs-list>${cs.status === 'done' ? rowsHTML() : `<div class="cs-wait">${analyzing ? `<span class="cs-spin" aria-hidden="true"></span>${esc(t('cs.preparing'))}` : ''}</div>`}</div>
    <footer class="cs-foot" data-cs-foot>
      <div class="cs-foot-info">
        ${cs.status === 'done' ? `<p class="cs-ref-line" data-cs-ref-line>${esc(t('cs.referenceIs', { name: ref?.name || '', reason }))}</p><p class="cs-foot-note">${esc(t('cs.pickRef'))} ${esc(t('cs.footNote'))}</p>` : ''}
      </div>
      <div class="cs-foot-actions">
        ${cs.status === 'done' ? `<button type="button" class="tbtn" id="cs-accept-all">${esc(t('cs.acceptAll'))}</button>
        <button type="button" class="tbtn" id="cs-analyze-again">${esc(t('cs.analyzeAgain'))}</button>
        <button type="button" class="tbtn primary" id="cs-apply" ${nAcc ? '' : 'disabled'}>${esc(nAcc === 1 ? t('cs.applyOne') : t('cs.apply', { n: nAcc }))}</button>` : ''}
      </div>
    </footer>`;
  // Re-create the radio check state: rowsHTML includes checked on the reference row.
  if (cs.status === 'done') updateFoot();
}

function updateProgress() {
  if (!cs.modal || cs.status !== 'analyzing') return;
  const bar = cs.modal.querySelector('.cs-progress-bar i');
  const line = cs.modal.querySelector('[data-cs-status-line]');
  const { done, total } = cs.progress;
  if (bar) bar.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  if (line) line.textContent = t('cs.analyzing', { done, total });
}

function updateFoot() {
  if (!cs.modal || cs.status !== 'done') return;
  const nAcc = acceptedRows().length;
  const btn = cs.modal.querySelector('#cs-apply');
  if (btn) {
    btn.disabled = !nAcc;
    btn.textContent = nAcc === 1 ? t('cs.applyOne') : t('cs.apply', { n: nAcc });
  }
  const footNote = cs.modal.querySelector('.cs-foot-note');
  if (footNote && !footNote.dataset.full) {
    footNote.dataset.full = '1';
    footNote.textContent = `${t('cs.pickRef')} ${t('cs.footNote')}`;
  }
}

function syncRow(rowEl, row) {
  if (!rowEl) return;
  const dec = decisionOf(row);
  rowEl.dataset.decision = dec || '';
  const cb = rowEl.querySelector('[data-cs-accept]');
  if (cb) cb.checked = dec === 'accept';
  rowEl.dataset.adjusted = cs.manual.has(row.id) ? '1' : '0';
  updateFoot();
}

function onRootChange(e) {
  const el = e.target;
  if (!el || !el.dataset) return;
  if (el.dataset.csRef !== undefined) {
    setReference(el.dataset.csRef, true);
    return;
  }
  if (el.dataset.csAccept !== undefined) {
    const rowEl = el.closest('[data-cs-row]');
    const row = rowEl ? rowOf(rowEl.dataset.csRow) : null;
    if (!row) return;
    cs.decision.set(row.id, el.checked ? 'accept' : 'reject');
    syncRow(rowEl, row);
  }
}

function onRootInput(e) {
  const el = e.target;
  if (!el || !el.dataset || el.dataset.csField === undefined) return;
  const rowEl = el.closest('[data-cs-row]');
  const row = rowEl ? rowOf(rowEl.dataset.csRow) : null;
  if (!row) return;
  const key = el.dataset.csField;
  const range = FIELD_RANGE[key];
  if (!range) return;
  const raw = Number(el.value);
  if (!Number.isFinite(raw)) return;
  const step = range[2];
  const v = Math.round(raw / step) * step;
  const cur = cs.manual.get(row.id) ? { ...cs.manual.get(row.id) } : { ...row.fields };
  cur[key] = key === 'exposure' ? Math.round(v * 100) / 100 : Math.round(v);
  cs.manual.set(row.id, cur);
  const out = rowEl.querySelector(`[data-cs-out="${key}"]`);
  if (out) out.textContent = formatFieldValue(key, cur[key]);
  if (cs.decision.get(row.id) !== 'reject') cs.decision.set(row.id, 'accept');
  syncRow(rowEl, row);
  refreshSuggested(rowEl, row);
}

function onRootClick(e) {
  const el = e.target;
  if (!el || !el.closest) return;
  if (el === cs.root) { closeConsistency(); return; }
  const rowEl = el.closest('[data-cs-row]');
  const row = rowEl ? rowOf(rowEl.dataset.csRow) : null;
  if (el.closest('#cs-close')) { closeConsistency(); return; }
  if (el.closest('#cs-cancel')) {
    cs.cancelled = true;
    cs.seq += 1;
    cs.status = 'cancelled';
    render();
    return;
  }
  if (el.closest('#cs-retry') || el.closest('#cs-analyze-again')) {
    const seq = ++cs.seq;
    cs.cacheHit = false;
    cs.cache.delete(statsKey(cs.ids));
    runAnalysis(seq);
    return;
  }
  if (el.closest('#cs-accept-all')) {
    for (const r of cs.rows) if (r.status === 'correct' && !r.flagged) cs.decision.set(r.id, 'accept');
    render();
    paintPreviews();
    return;
  }
  if (el.closest('#cs-apply')) { applyAccepted(); return; }
  if (el.closest('#cs-undo')) { undoApplied(); return; }
  if (el.closest('#cs-remote-open')) { openRemoteModal(); return; }
  if (!row) return;
  if (el.closest('[data-cs-reject]')) {
    cs.decision.set(row.id, 'reject');
    syncRow(rowEl, row);
    return;
  }
  if (el.closest('[data-cs-exclude]')) {
    cs.excluded.add(row.id);
    if (cs.referenceId === row.id) {
      const alt = cs.items.find((i) => !cs.excluded.has(i.id));
      if (alt) { cs.referenceId = alt.id; cs.referenceReason = null; }
    }
    planAndRenderKeepApplied();
    render();
    paintPreviews();
    return;
  }
  if (el.closest('[data-cs-restore-include]')) {
    cs.excluded.delete(row.id);
    planAndRenderKeepApplied();
    render();
    paintPreviews();
  }
}

function planAndRenderKeepApplied() {
  const appliedIds = new Set(cs.appliedIds);
  const preserved = new Map();
  for (const r of cs.rows) {
    const m = cs.manual.get(r.id);
    if (m) preserved.set(r.id, m);
    if (cs.decision.get(r.id)) preserved.set(`${r.id}:d`, cs.decision.get(r.id));
  }
  const keepRef = cs.referenceId;
  const refReason = cs.referenceReason;
  planAndRender();
  cs.referenceId = keepRef;
  cs.referenceReason = refReason;
  for (const [k, v] of preserved) {
    if (k.endsWith(':d')) { if (rowOf(k.slice(0, -2))?.status === 'correct') cs.decision.set(k.slice(0, -2), v); }
    else if (rowOf(k)?.status === 'correct') cs.manual.set(k, v);
  }
  cs.appliedIds = appliedIds;
}

/* ----------------------------------------------------------------- apply */
function applyAccepted() {
  const rows = acceptedRows();
  if (!rows.length) return;
  const entries = rows.map((r) => ({ id: r.id, fields: effectiveFields(r) })).filter((x) => Object.keys(x.fields).length);
  if (!entries.length) return;
  let applied = [];
  try {
    applied = cs.bridge.applyBatch(entries) || [];
  } catch (err) {
    console.error(err);
    try { cs.bridge.toast(t('cs.applyFailed'), 3200); } catch { /* ignore */ }
    return;
  }
  cs.applied = { batch: applied, count: applied.length };
  cs.appliedIds = new Set(applied.map((a) => a.id));
  render();
  paintPreviews();
  try { cs.bridge.toast(t('cs.applied', { n: applied.length }), 2600); } catch { /* ignore */ }
}

function undoApplied() {
  if (!cs.applied) return;
  const batch = cs.applied.batch;
  try { cs.bridge.undoBatch(batch); } catch (err) { console.error(err); }
  cs.applied = null;
  cs.appliedIds = new Set();
  cs.manual = new Map();
  const seq = ++cs.seq;
  cs.cacheHit = false;
  try { cs.bridge.toast(t('cs.undone'), 2400); } catch { /* ignore */ }
  runAnalysis(seq);
}

/* ---------------------------------------------------------------- remote */
function loadRemoteConfig() {
  let endpoint = '';
  try { endpoint = JSON.parse(localStorage.getItem(PROVIDER_KEY) || '{}')?.endpoint || ''; } catch { endpoint = ''; }
  let key = '';
  try { key = sessionStorage.getItem(KEY_SESSION) || ''; } catch { key = ''; }
  return { endpoint, key };
}

function saveRemoteEndpoint(endpoint) {
  try { localStorage.setItem(PROVIDER_KEY, JSON.stringify({ endpoint })); } catch { /* ignore */ }
}

function hostOf(url) { try { return new URL(url).host; } catch { return String(url || ''); } }

function openRemoteModal() {
  const cfg = loadRemoteConfig();
  const rows = acceptedRows().length ? acceptedRows() : cs.rows.filter((r) => r.status === 'correct');
  const n = rows.length || cs.rows.length;
  cs.bridge.openModal(`<h3>${esc(t('cs.remote.title'))}</h3>
    <p class="mnote">${esc(t('cs.remote.body', { n }))}</p>
    <div class="mrow"><label>${esc(t('cs.remote.endpoint'))}</label><input type="url" id="cs-remote-endpoint" placeholder="https://…" value="${esc(cfg.endpoint)}"></div>
    <div class="mrow"><label>${esc(t('cs.remote.key'))}</label><input type="password" id="cs-remote-key" autocomplete="off" value="${cfg.key ? esc(cfg.key) : ''}"></div>
    <p class="mnote">${esc(t('cs.remote.note'))}</p>
    <p class="mnote cs-err" id="cs-remote-err" hidden></p>
    <div class="fin-actions">
      <button type="button" class="tbtn" id="cs-remote-cancel">${esc(t('cs.remote.cancel'))}</button>
      <button type="button" class="tbtn primary" id="cs-remote-send">${esc(t('cs.remote.send'))}</button>
    </div>`);
  const endpoint = document.getElementById('cs-remote-endpoint');
  const keyEl = document.getElementById('cs-remote-key');
  const errEl = document.getElementById('cs-remote-err');
  const send = document.getElementById('cs-remote-send');
  const cancel = document.getElementById('cs-remote-cancel');
  cancel.onclick = () => cs.bridge.closeModal();
  send.onclick = async () => {
    const ep = String(endpoint.value || '').trim();
    const k = String(keyEl.value || '').trim();
    if (!/^https?:\/\//i.test(ep)) {
      errEl.hidden = false;
      errEl.textContent = t('cs.remote.needEndpoint');
      return;
    }
    saveRemoteEndpoint(ep);
    try { if (k) sessionStorage.setItem(KEY_SESSION, k); else sessionStorage.removeItem(KEY_SESSION); } catch { /* ignore */ }
    cs.remote.lastConsent = Date.now();
    cs.bridge.closeModal();
    await runRemote(ep, k);
  };
}

async function runRemote(endpoint, key) {
  cs.remote = { error: null, busy: true, result: null, lastConsent: cs.remote.lastConsent };
  render();
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(); } catch { /* ignore */ } }, REMOTE_TIMEOUT_MS);
  const photos = [];
  try {
    for (const it of cs.items) {
      const frame = await cs.bridge.renderFrame(it.id, null, FRAME_MAX);
      photos.push({ id: it.id, name: it.name, width: frame.width, height: frame.height, image: frame.jpeg(0.6) });
      await yieldUI();
    }
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST', headers, signal: ac.signal,
        body: JSON.stringify({ task: 'session-consistency', version: CONSISTENCY_VERSION, photos }),
      });
    } catch (err) {
      clearTimeout(timer);
      cs.remote = { error: t('cs.remote.network', { msg: err?.name === 'AbortError' ? 'timeout' : (err?.message || err) }), busy: false, result: null, lastConsent: cs.remote.lastConsent };
      render();
      return;
    }
    clearTimeout(timer);
    if (!res.ok) {
      cs.remote = { error: t('cs.remote.http', { status: res.status }), busy: false, result: null, lastConsent: cs.remote.lastConsent };
      render();
      return;
    }
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    const norm = normalizeRemoteConsistency(json, cs.ids);
    if (!norm) {
      cs.remote = { error: t('cs.remote.bad'), busy: false, result: null, lastConsent: cs.remote.lastConsent };
      render();
      return;
    }
    // Merge valid remote corrections into local rows; local results stay for others.
    const byId = new Map(norm.map((r) => [r.id, r]));
    let count = 0;
    for (const row of cs.rows) {
      const rr = byId.get(row.id);
      if (!rr || row.role === 'reference' || row.status === 'excluded') continue;
      row.fields = { ...rr.fields };
      row.primary = Object.keys(rr.fields)[0];
      row.reasonKey = 'cs.why.remote';
      row.reasonVars = { text: rr.reason ? ` (${rr.reason.slice(0, 160)})` : '' };
      row.confidence = rr.confidence;
      row.remote = true;
      row.status = 'correct';
      row.flagged = null;
      row.defaultAccept = true;
      cs.manual.delete(row.id);
      cs.decision.set(row.id, 'accept');
      count += 1;
    }
    cs.remote = { error: null, busy: false, result: { count }, lastConsent: cs.remote.lastConsent };
    render();
    paintPreviews();
  } catch (err) {
    clearTimeout(timer);
    cs.remote = { error: t('cs.remote.failed'), busy: false, result: null, lastConsent: cs.remote.lastConsent };
    render();
  }
}

/* --------------------------------------------------------------- exports */
export function initConsistency(bridge) {
  cs.bridge = bridge;
  cs.inited = true;
  try {
    window.__joyConsistency = {
      snapshot: () => getConsistencySnapshot(),
      open: (ids, opts) => openConsistency(ids, opts),
      close: () => closeConsistency(),
    };
  } catch { /* diagnostics only */ }
  return cs;
}

export function getConsistencySnapshot() {
  return {
    open: cs.open, origin: cs.origin, status: cs.status, error: cs.error,
    ids: cs.ids.slice(), progress: { ...cs.progress },
    referenceId: cs.referenceId, referenceReason: cs.referenceReason ? { ...cs.referenceReason } : null,
    cacheHit: cs.cacheHit, runs: cs.runs, runner: cs.runner, workerBroken: cs.workerBroken,
    previews: { done: cs.previews.done, total: cs.previews.total },
    counts: cs.counts ? { ...cs.counts } : null,
    rows: cs.rows.map((r) => ({
      id: r.id, name: itemOf(r.id)?.name || cs.names.get(r.id) || r.id,
      role: r.role, status: r.status, flagged: r.flagged, defaultAccept: r.defaultAccept,
      confidence: r.confidence, reasonKey: r.reasonKey, reasonVars: r.reasonVars || null,
      fields: { ...r.fields }, manual: cs.manual.has(r.id) ? { ...cs.manual.get(r.id) } : null,
      decision: decisionOf(r), remote: !!r.remote,
      applied: cs.appliedIds.has(r.id),
      env: itemOf(r.id)?.lighting?.env || '', envConf: itemOf(r.id)?.lighting?.conf || 0,
      stats: itemOf(r.id)?.stats || null,
    })),
    applied: cs.applied ? { count: cs.applied.count, ids: cs.applied.batch.map((b) => b.id), changes: cs.applied.batch.map((b) => b.changes) } : null,
    remote: { busy: cs.remote.busy, error: cs.remote.error, result: cs.remote.result, lastConsent: cs.remote.lastConsent || 0 },
  };
}

export { CONSISTENCY_FIELDS };
