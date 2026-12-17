/* JOY STUDIO — AI Photo Coach panel (v59)
   Analyses the current Develop preview (reduced frame rendered by the app),
   lists ranked observations tied to real Develop controls, and applies a
   suggestion to the real edit only after an explicit "Apply changes".
   Local by default. An optional remote vision endpoint is used only after
   the user confirms what is sent; the key lives in sessionStorage only. */
import { t } from './i18n.js?v=59';
import * as adaptive from './adaptive.js?v=59';
import {
  analyzeCoachFrame, buildCoachFeedback, mergeCoachFields, normalizeRemoteResponse,
  COACH_CATEGORIES, COACH_VERSION,
} from './coach-engine.js?v=59';

const PROVIDER_KEY = 'joy.coach.provider.v1';
const KEY_SESSION = 'joy.coach.key';
const DISMISS_KEY = 'joy.coach.dismissed.v1';
const REMOTE_TIMEOUT_MS = 20000;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const coach = {
  bridge: null, panel: null, inited: false,
  panelOpen: false, userClosed: false, autoShown: false,
  photoId: null, status: 'idle', source: 'local', runner: '',
  error: null, items: [], metrics: null, summary: null,
  counts: { issues: 0, improves: 0, tries: 0, creative: 0, total: 0 },
  filter: 'all', expanded: new Set(), whyOpen: new Set(), showDismissed: false,
  provider: { mode: 'local', endpoint: '' }, key: '',
  reqSeq: 0, abort: null, timers: [], consent: null, consentIv: 0, lastApply: null,
  frameW: 0, frameH: 0,
  worker: null, workerBroken: false, wseq: 0, wpending: new Map(),
};
let dismissedMap = {};

const toastSafe = (...args) => { try { coach.bridge?.toast?.(...args); } catch { /* ignore */ } };
const isLearnOn = () => document.documentElement.dataset.learn === '1';
const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url || '').replace(/^https?:\/\//, '').split('/')[0]; } };

/* ------------------------------------------------------------- storage */
function loadDismissed() {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}');
    dismissedMap = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { dismissedMap = {}; }
}
function saveDismissed() {
  try { localStorage.setItem(DISMISS_KEY, JSON.stringify(dismissedMap)); } catch { /* private mode */ }
}
function dismissedFor(photoId) {
  if (!Array.isArray(dismissedMap[photoId])) dismissedMap[photoId] = [];
  return new Set(dismissedMap[photoId]);
}
function setDismissed(photoId, set) {
  dismissedMap[photoId] = [...set];
  saveDismissed();
}

export function loadProvider() {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(PROVIDER_KEY) || '{}') || {}; } catch { raw = {}; }
  coach.provider = {
    mode: raw.mode === 'remote' ? 'remote' : 'local',
    endpoint: typeof raw.endpoint === 'string' ? raw.endpoint : '',
  };
  let key = '';
  try { key = sessionStorage.getItem(KEY_SESSION) || ''; } catch { key = ''; }
  coach.key = key;
  return { ...coach.provider };
}

export function coachProvider() {
  return { ...coach.provider, hasKey: !!coach.key };
}

export function saveCoachProvider(patch = {}) {
  const cur = loadProvider();
  const next = { ...cur, ...patch };
  next.mode = next.mode === 'remote' ? 'remote' : 'local';
  next.endpoint = String(next.endpoint || '').trim().slice(0, 300);
  try { localStorage.setItem(PROVIDER_KEY, JSON.stringify({ mode: next.mode, endpoint: next.endpoint })); } catch { /* ignore */ }
  coach.provider = { mode: next.mode, endpoint: next.endpoint };
  renderPanel();
  return coachProvider();
}

export function setCoachKey(key) {
  const k = String(key || '').trim();
  coach.key = k;
  try { if (k) sessionStorage.setItem(KEY_SESSION, k); else sessionStorage.removeItem(KEY_SESSION); } catch { /* ignore */ }
  return !!coach.key;
}

/* -------------------------------------------------------------- engine */
function getWorker() {
  if (coach.workerBroken) return null;
  if (coach.worker) return coach.worker;
  try {
    const w = new Worker(new URL('./coach-worker.js?v=59', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const { id, metrics, error } = e.data || {};
      const p = coach.wpending.get(id);
      if (!p) return;
      coach.wpending.delete(id);
      clearTimeout(p.timer);
      if (error) p.reject(new Error(error)); else p.resolve(metrics);
    };
    w.onerror = () => {
      coach.workerBroken = true;
      for (const [, p] of coach.wpending) { clearTimeout(p.timer); p.reject(new Error('coach worker failed')); }
      coach.wpending.clear();
      try { w.terminate(); } catch { /* ignore */ }
      coach.worker = null;
    };
    coach.worker = w;
  } catch {
    coach.workerBroken = true;
    coach.worker = null;
  }
  return coach.worker;
}

function copyFrameData(frame) {
  return new Uint8ClampedArray(frame.data.slice(0));
}

function runEngine(frame) {
  const w = getWorker();
  if (!w) {
    coach.runner = 'inline';
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        try { resolve(analyzeCoachFrame({ width: frame.width, height: frame.height, data: copyFrameData(frame) })); }
        catch (err) { reject(err); }
      }, 0);
    });
  }
  return new Promise((resolve, reject) => {
    const id = ++coach.wseq;
    const timer = setTimeout(() => {
      if (coach.wpending.has(id)) { coach.wpending.delete(id); reject(new Error('coach worker timeout')); }
    }, 15000);
    coach.wpending.set(id, {
      timer,
      resolve: (m) => { coach.runner = 'worker'; resolve(m); },
      reject,
    });
    try {
      const buf = frame.data.slice(0);
      w.postMessage({ id, frame: { width: frame.width, height: frame.height, data: buf } }, [buf]);
    } catch (err) {
      clearTimeout(timer);
      coach.wpending.delete(id);
      coach.workerBroken = true;
      try { w.terminate(); } catch { /* ignore */ }
      coach.worker = null;
      coach.runner = 'inline';
      try { resolve(analyzeCoachFrame({ width: frame.width, height: frame.height, data: copyFrameData(frame) })); }
      catch (e2) { reject(e2); }
    }
  });
}

/* ------------------------------------------------------------- helpers */
function sumFromCounts(c) {
  if (!c.total) return { key: 'coach.sum.clean', vars: {} };
  if (c.issues) return { key: 'coach.sum.issues', vars: { issues: c.issues, improves: c.improves, creative: c.creative } };
  if (c.improves) return { key: 'coach.sum.improve', vars: { improves: c.improves, creative: c.creative } };
  if (c.tries) return { key: 'coach.sum.try', vars: { tries: c.tries, creative: c.creative } };
  return { key: 'coach.sum.creative', vars: { creative: c.creative } };
}

function itemVars(it) {
  const v = { ...(it.vars || {}) };
  if (v.dirKey) v.dir = t(v.dirKey);
  if (v.side === 'left' || v.side === 'right') v.side = t(`coach.side.${v.side}`);
  return v;
}
function itemTitle(it) { return it.remote ? it.title : t(it.titleKey, itemVars(it)); }
function itemWhat(it) { return it.remote ? it.what : t(it.whatKey, itemVars(it)); }
function itemWhy(it) { return it.remote ? (it.why || '') : t(it.whyKey, itemVars(it)); }

function summaryText() {
  const s = coach.summary;
  if (!s) return '';
  if (s.text) return s.text;
  return s.key ? t(s.key, s.vars) : '';
}

function errorText() {
  const e = coach.error;
  if (!e) return '';
  if (e.kind === 'remote-http') return t('coach.err.remoteHttp', { status: e.status });
  if (e.kind === 'remote-key') return t('coach.err.remoteKey');
  if (e.kind === 'remote-config') return t('coach.err.remoteConfig');
  if (e.kind === 'remote-network') return t('coach.err.remoteNetwork', { msg: e.msg || '' });
  if (e.kind === 'remote-bad') return t('coach.err.remoteBad');
  return t('coach.err.local', { msg: e.msg || '' });
}

function fmtFrom(key, v) {
  if (key === 'exposure') return Number(v).toFixed(2);
  if (key === 'rotate') return `${Number(v).toFixed(1)}°`;
  return String(Math.round(Number(v) || 0));
}
function fmtTo(key, v) {
  if (key === 'exposure') return `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}`;
  if (key === 'rotate') return `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}°`;
  return `${v > 0 ? '+' : ''}${Math.round(Number(v) || 0)}`;
}

export function getCoachCounts() {
  const d = coach.photoId ? new Set(dismissedMap[coach.photoId] || []) : new Set();
  const c = { issues: 0, improves: 0, tries: 0, creative: 0, total: 0 };
  for (const it of coach.items) {
    if (d.has(it.id)) continue;
    c.total++;
    if (it.kind === 'issue') c.issues++;
    else if (it.kind === 'improve') c.improves++;
    else if (it.kind === 'try') c.tries++;
    else c.creative++;
  }
  return c;
}

/* ------------------------------------------------------------ panel DOM */
function ensurePanel() {
  if (coach.panel) return coach.panel;
  const editor = document.querySelector('#view-edit .editor');
  if (!editor) return null;
  const el = document.createElement('aside');
  el.className = 'coach-panel';
  el.id = 'coach-panel';
  el.hidden = true;
  el.setAttribute('aria-label', 'AI Photo Coach');
  el.innerHTML = `
    <div class="coach-head">
      <span class="coach-mark" aria-hidden="true">✦</span>
      <div class="coach-head-text">
        <div class="coach-title" id="coach-title"></div>
        <div class="coach-sub" id="coach-sub"></div>
      </div>
      <button type="button" class="coach-close" id="coach-close" aria-label="Close">×</button>
    </div>
    <div class="coach-scroll" id="coach-scroll">
      <div class="coach-summary" id="coach-summary"></div>
      <div class="coach-chips" id="coach-chips" role="group"></div>
      <div class="coach-list" id="coach-list"></div>
    </div>
    <div class="coach-foot">
      <div class="coach-foot-note" id="coach-foot-note"></div>
      <div class="coach-foot-actions">
        <button type="button" class="tbtn" id="coach-show-dismissed" hidden></button>
        <button type="button" class="tbtn primary" id="coach-reanalyze"></button>
      </div>
    </div>`;
  editor.append(el);
  coach.panel = el;
  el.querySelector('#coach-close').addEventListener('click', () => closeCoach(true));
  el.querySelector('#coach-reanalyze').addEventListener('click', () => runAnalysis());
  el.querySelector('#coach-show-dismissed').addEventListener('click', () => { coach.showDismissed = !coach.showDismissed; renderPanel(); });
  el.addEventListener('click', onPanelClick);
  return el;
}

function previewChanges(it) {
  const ed = coach.bridge?.getEditSnapshot?.();
  if (!ed) return [];
  return mergeCoachFields(ed, it.fields);
}

function itemHTML(it, dismissed = false) {
  const title = esc(itemTitle(it));
  const what = esc(itemWhat(it));
  const why = esc(itemWhy(it));
  const kindLabel = t(`coach.kind.${it.kind}`);
  const catLabel = t(`coach.cat.${it.category}`);
  const ctl = it.controls?.length
    ? `<div class="ci-ctl">${esc(t('coach.controls', { list: it.controls.map((k) => t(`coach.ctl.${k}`)).join(', ') }))}</div>`
    : '';
  const whyOpen = coach.whyOpen.has(it.id) || (isLearnOn() && !!why);
  const whyHtml = why ? `<div class="ci-why${whyOpen ? ' open' : ''}"><b>${esc(t('coach.whyLabel'))}</b> ${why}</div>` : '';
  const isOpen = coach.expanded.has(it.id);
  let review = '';
  if (isOpen && it.fields) {
    const ch = previewChanges(it);
    const rows = ch.map((c) => (c.key === 'crop'
      ? `<div class="ci-change"><span>${esc(t('coach.ctl.crop'))}</span><b>${esc(t('coach.cropChange', { pct: String(Math.round(c.to.w * 100)) }))}</b></div>`
      : `<div class="ci-change"><span>${esc(t(`coach.ctl.${c.key}`))}</span><b>${esc(fmtFrom(c.key, c.from))} → ${esc(fmtTo(c.key, c.to))}</b></div>`)).join('');
    review = `<div class="ci-review" data-review="${esc(it.id)}">
      ${rows}
      <p class="ci-review-note">${esc(t('coach.reviewNote'))}</p>
      <div class="ci-actions">
        <button type="button" class="ci-btn primary" data-coach="apply" data-id="${esc(it.id)}">${esc(t('coach.apply'))}</button>
        <button type="button" class="ci-btn" data-coach="cancel" data-id="${esc(it.id)}">${esc(t('coach.cancel'))}</button>
      </div>
    </div>`;
  }
  let actions;
  if (dismissed) {
    actions = `<div class="ci-actions"><button type="button" class="ci-btn" data-coach="restore" data-id="${esc(it.id)}">${esc(t('coach.restore'))}</button></div>`;
  } else {
    actions = `<div class="ci-actions">
      ${it.fields
        ? `<button type="button" class="ci-btn primary" data-coach="review" data-id="${esc(it.id)}" aria-expanded="${isOpen}">${esc(isOpen ? t('coach.hideReview') : t('coach.review'))}</button>`
        : `<button type="button" class="ci-btn" data-coach="ack" data-id="${esc(it.id)}">${esc(t('coach.ack'))}</button>`}
      ${why ? `<button type="button" class="ci-btn ci-explain${coach.whyOpen.has(it.id) ? ' on' : ''}" data-coach="explain" data-id="${esc(it.id)}" aria-pressed="${whyOpen}">${esc(t('coach.explain'))}</button>` : ''}
      ${it.fields ? `<button type="button" class="ci-btn ci-dismiss" data-coach="dismiss" data-id="${esc(it.id)}">${esc(t('coach.dismiss'))}</button>` : ''}
    </div>`;
  }
  return `<article class="coach-item k-${esc(it.kind)}${dismissed ? ' dismissed' : ''}" data-item="${esc(it.id)}" data-cat="${esc(it.category)}" data-kind="${esc(it.kind)}">
    <div class="ci-top"><span class="ci-kind">${esc(kindLabel)}</span><span class="ci-cat">${esc(catLabel)}</span></div>
    <h4 class="ci-title">${title}</h4>
    <p class="ci-what">${what}</p>
    ${whyHtml}${ctl}${review}${actions}
  </article>`;
}

function renderPanel() {
  const el = coach.panel || ensurePanel();
  if (!el) return;
  const q = (s) => el.querySelector(s);
  q('#coach-title').textContent = t('coach.title');
  q('#coach-close').setAttribute('aria-label', t('coach.close'));
  const prov = coach.provider;
  const sub = prov.mode === 'remote' && prov.endpoint
    ? t('coach.subRemote', { host: hostOf(prov.endpoint) })
    : (prov.mode === 'remote' ? t('coach.subRemoteNoEndpoint') : t('coach.subLocal'));
  q('#coach-sub').textContent = sub;
  el.dataset.source = prov.mode;

  const sumEl = q('#coach-summary');
  const chipsEl = q('#coach-chips');
  const listEl = q('#coach-list');
  const footEl = q('#coach-foot-note');
  const showBtn = q('#coach-show-dismissed');
  const reBtn = q('#coach-reanalyze');

  const dset = coach.photoId ? new Set(dismissedMap[coach.photoId] || []) : new Set();
  const visible = coach.items.filter((it) => !dset.has(it.id));
  const dismissedItems = coach.items.filter((it) => dset.has(it.id));
  const analyzing = coach.status === 'analyzing';

  let sumHtml = '';
  if (analyzing && !coach.items.length) {
    sumHtml = `<div class="coach-status" role="status"><span class="coach-spin" aria-hidden="true"></span><span>${esc(t('coach.analyzing'))}</span></div>`;
  } else if (coach.status === 'error') {
    const kind = coach.error?.kind || 'local';
    sumHtml = `<div class="coach-err" role="alert">
      <p>${esc(errorText())}</p>
      <div class="ci-actions">
        ${kind !== 'local' ? `<button type="button" class="ci-btn primary" data-coach="run-local">${esc(t('coach.runLocal'))}</button>` : ''}
        <button type="button" class="ci-btn" data-coach="retry">${esc(t('coach.retry'))}</button>
      </div></div>`;
  } else if (coach.status === 'cancelled') {
    sumHtml = `<div class="coach-status" role="status"><span>${esc(t('coach.cancelled'))}</span></div>
      <div class="ci-actions"><button type="button" class="ci-btn primary" data-coach="retry">${esc(t('coach.analyze'))}</button></div>`;
  } else if (coach.status === 'idle' && !coach.items.length) {
    sumHtml = `<p class="coach-prompt">${esc(t('coach.prompt'))}</p>
      <div class="ci-actions"><button type="button" class="ci-btn primary" data-coach="retry">${esc(t('coach.analyze'))}</button></div>`;
  } else {
    const srcBadge = `<span class="coach-src">${esc(t(coach.source === 'remote' ? 'coach.source.remote' : 'coach.source.local'))}</span>`;
    const st = summaryText();
    sumHtml = `<div class="coach-sum-line">${srcBadge}<span class="coach-sum-text">${esc(st)}</span></div>${analyzing ? `<div class="coach-busy" role="status"><span class="coach-spin" aria-hidden="true"></span>${esc(t('coach.reanalyzing'))}</div>` : ''}`;
  }
  sumEl.innerHTML = sumHtml;

  const cats = COACH_CATEGORIES.filter((c) => visible.some((it) => it.category === c));
  if (coach.filter !== 'all' && !cats.includes(coach.filter)) coach.filter = 'all';
  if (visible.length) {
    chipsEl.hidden = false;
    chipsEl.innerHTML = `<button type="button" class="coach-chip${coach.filter === 'all' ? ' on' : ''}" data-coach-filter="all" aria-pressed="${coach.filter === 'all'}">${esc(t('coach.filterAll'))}<i>${visible.length}</i></button>`
      + cats.map((c) => {
        const n = visible.filter((it) => it.category === c).length;
        return `<button type="button" class="coach-chip${coach.filter === c ? ' on' : ''}" data-coach-filter="${c}" aria-pressed="${coach.filter === c}">${esc(t(`coach.cat.${c}`))}<i>${n}</i></button>`;
      }).join('');
  } else {
    chipsEl.hidden = true;
    chipsEl.innerHTML = '';
  }

  let listHtml = '';
  if (coach.status === 'done' || (analyzing && coach.items.length)) {
    const shown = visible.filter((it) => coach.filter === 'all' || it.category === coach.filter);
    if (!coach.items.length) {
      listHtml = `<div class="coach-empty">${esc(t('coach.empty'))}</div>`;
    } else if (!shown.length && !(coach.showDismissed && dismissedItems.length)) {
      listHtml = `<div class="coach-empty">${esc(coach.filter !== 'all' ? t('coach.noneCat') : t('coach.empty'))}</div>`;
    }
    listHtml += shown.map((it) => itemHTML(it, false)).join('');
    if (coach.showDismissed && dismissedItems.length) {
      listHtml += `<div class="coach-sep"><span>${esc(t('coach.dismissedHead', { n: dismissedItems.length }))}</span></div>`;
      listHtml += dismissedItems.map((it) => itemHTML(it, true)).join('');
    }
  }
  listEl.innerHTML = listHtml;

  footEl.textContent = coach.provider.mode === 'remote'
    ? t('coach.footRemote')
    : t('coach.footLocal', { w: coach.frameW || '—', h: coach.frameH || '—' });
  showBtn.hidden = !dismissedItems.length;
  showBtn.textContent = coach.showDismissed ? t('coach.hideDismissed') : t('coach.showDismissed', { n: dismissedItems.length });
  reBtn.disabled = analyzing;
  reBtn.textContent = analyzing ? t('coach.analyzingShort') : t('coach.reanalyze');
  const btn = document.querySelector('#btn-coach');
  if (btn) btn.setAttribute('aria-pressed', String(coach.panelOpen));
  updateBadge();
}

function rerenderPanel() {
  if (coach.panelOpen) renderPanel();
  else updateBadge();
}

function updateBadge() {
  const c = getCoachCounts();
  const lvl = adaptive.getExperience().level;
  const n = lvl === 'learner' ? c.total : c.issues;
  const badge = document.getElementById('coach-count');
  if (badge) {
    badge.textContent = n > 0 ? String(n) : '';
    badge.hidden = !(n > 0);
  }
  try { coach.bridge?.onCounts?.(); } catch { /* ignore */ }
}

/* -------------------------------------------------------------- actions */
function cancelPending() {
  coach.reqSeq += 1;
  for (const tm of coach.timers) { clearTimeout(tm); clearInterval(tm); }
  coach.timers = [];
  if (coach.consentIv) { clearInterval(coach.consentIv); coach.consentIv = 0; }
  try { coach.abort?.abort(); } catch { /* ignore */ }
  coach.abort = null;
  if (coach.consent) {
    const c = coach.consent;
    coach.consent = null;
    try { coach.bridge?.closeModal?.(); } catch { /* ignore */ }
    try { c.resolve(false); } catch { /* ignore */ }
  }
}

const stale = (seq) => seq !== coach.reqSeq;

function askConsent(frame, prov, seq) {
  return new Promise((resolve) => {
    const host = hostOf(prov.endpoint);
    coach.consent = { seq, resolve };
    coach.bridge.openModal(`<h3>${esc(t('coach.consentTitle'))}</h3>
      <p class="mnote">${esc(t('coach.consentBody', { w: frame.width, h: frame.height, host }))}</p>
      <p class="mnote">${esc(t('coach.consentNote', { host }))}</p>
      <div class="fin-actions">
        <button class="tbtn" id="coach-consent-cancel">${esc(t('coach.consentCancel'))}</button>
        <button class="tbtn primary" id="coach-consent-send">${esc(t('coach.consentSend'))}</button>
      </div>`);
    const finish = (ok) => {
      if (!coach.consent || coach.consent.seq !== seq) return;
      coach.consent = null;
      if (coach.consentIv) { clearInterval(coach.consentIv); coach.consentIv = 0; }
      try { coach.bridge.closeModal(); } catch { /* ignore */ }
      resolve(ok);
    };
    const send = document.getElementById('coach-consent-send');
    const cancel = document.getElementById('coach-consent-cancel');
    if (send) send.onclick = () => finish(true);
    if (cancel) cancel.onclick = () => finish(false);
    coach.consentIv = setInterval(() => {
      const m = document.getElementById('modal');
      if (!m || m.hidden) {
        if (coach.consent && coach.consent.seq === seq) { coach.consent = null; clearInterval(coach.consentIv); coach.consentIv = 0; resolve(false); }
        else { clearInterval(coach.consentIv); coach.consentIv = 0; }
      }
    }, 150);
  });
}

async function runLocal(frame, seq, photoId) {
  let metrics;
  try {
    metrics = await runEngine(frame);
    if (stale(seq) || coach.photoId !== photoId) return;
    const fb = buildCoachFeedback(metrics, { edit: coach.bridge.getEditSnapshot() });
    if (stale(seq) || coach.photoId !== photoId) return;
    coach.metrics = fb.metrics;
    coach.items = fb.items;
    coach.counts = fb.counts;
    coach.summary = fb.summary;
    coach.source = 'local';
    coach.status = 'done';
    coach.error = null;
    coach.expanded.clear();
    renderPanel();
  } catch (err) {
    if (stale(seq)) return;
    if (coach.runner !== 'inline') {
      coach.workerBroken = true;
      try { coach.worker?.terminate(); } catch { /* ignore */ }
      coach.worker = null;
      for (const [, p] of coach.wpending) clearTimeout(p.timer);
      coach.wpending.clear();
      try {
        coach.runner = 'inline';
        const m2 = analyzeCoachFrame({ width: frame.width, height: frame.height, data: copyFrameData(frame) });
        if (stale(seq)) return;
        const fb = buildCoachFeedback(m2, { edit: coach.bridge.getEditSnapshot() });
        coach.metrics = fb.metrics;
        coach.items = fb.items;
        coach.counts = fb.counts;
        coach.summary = fb.summary;
        coach.source = 'local';
        coach.status = 'done';
        coach.error = null;
        coach.expanded.clear();
        renderPanel();
        return;
      } catch (err2) { err = err2; }
    }
    coach.status = 'error';
    coach.error = { kind: 'local', msg: String(err?.message || err).slice(0, 160) };
    renderPanel();
  }
}

async function runRemote(frame, prov, seq, photoId) {
  const photo = coach.bridge.getPhoto(photoId);
  const ac = new AbortController();
  coach.abort = ac;
  const timer = setTimeout(() => { try { ac.abort(); } catch { /* ignore */ } }, REMOTE_TIMEOUT_MS);
  coach.timers.push(timer);
  const headers = { 'Content-Type': 'application/json' };
  if (coach.key) headers.Authorization = `Bearer ${coach.key}`;
  let res;
  try {
    res = await fetch(prov.endpoint, {
      method: 'POST', headers, signal: ac.signal,
      body: JSON.stringify({
        task: 'photo-coach', version: COACH_VERSION,
        filename: photo?.file || photo?.title || '',
        width: frame.width, height: frame.height,
        image: frame.jpeg(0.72),
      }),
    });
  } catch (err) {
    clearTimeout(timer);
    if (stale(seq)) return;
    coach.status = 'error';
    coach.error = { kind: 'remote-network', msg: String(err?.name === 'AbortError' ? 'timeout' : (err?.message || err)).slice(0, 120) };
    renderPanel();
    return;
  }
  clearTimeout(timer);
  if (stale(seq)) return;
  if (!res.ok) {
    coach.status = 'error';
    coach.error = { kind: 'remote-http', status: res.status };
    renderPanel();
    return;
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (stale(seq)) return;
  const norm = normalizeRemoteResponse(json);
  if (!norm) {
    coach.status = 'error';
    coach.error = { kind: 'remote-bad' };
    renderPanel();
    return;
  }
  coach.items = norm.items;
  coach.counts = norm.counts;
  coach.summary = norm.summary ? { text: norm.summary } : sumFromCounts(norm.counts);
  coach.metrics = null;
  coach.source = 'remote';
  coach.runner = 'remote';
  coach.status = 'done';
  coach.error = null;
  coach.expanded.clear();
  renderPanel();
}

async function runAnalysis({ local = false } = {}) {
  const bridge = coach.bridge;
  const photoId = coach.photoId;
  if (!bridge || !photoId) return;
  cancelPending();
  const seq = ++coach.reqSeq;
  const prov = loadProvider();
  coach.error = null;
  coach.status = 'analyzing';
  renderPanel();
  let frame;
  try {
    frame = await bridge.renderFrame(photoId, bridge.getEditSnapshot());
  } catch (err) {
    if (stale(seq)) return;
    coach.status = 'error';
    coach.error = { kind: 'local', msg: String(err?.message || err).slice(0, 160) };
    renderPanel();
    return;
  }
  if (stale(seq) || coach.photoId !== photoId) return;
  coach.frameW = frame.width;
  coach.frameH = frame.height;
  if (prov.mode === 'remote' && !local) {
    if (!prov.endpoint) {
      coach.status = 'error';
      coach.error = { kind: 'remote-config' };
      renderPanel();
      return;
    }
    if (!coach.key) {
      coach.status = 'error';
      coach.error = { kind: 'remote-key' };
      renderPanel();
      return;
    }
    renderPanel();
    const ok = await askConsent(frame, prov, seq);
    if (!ok || stale(seq) || coach.photoId !== photoId) {
      if (!stale(seq) && coach.photoId === photoId && coach.status === 'analyzing') {
        coach.status = 'cancelled';
        renderPanel();
      }
      return;
    }
    await runRemote(frame, prov, seq, photoId);
    return;
  }
  await runLocal(frame, seq, photoId);
}

function scheduleReanalysis(photoId, delay = 420) {
  const tm = setTimeout(() => {
    if (coach.photoId === photoId && coach.panelOpen && coach.bridge?.getPhoto?.(photoId)) runAnalysis();
  }, delay);
  coach.timers.push(tm);
}

function applyItem(id) {
  const it = coach.items.find((x) => x.id === id);
  if (!it || !it.fields || !coach.bridge || !coach.photoId) return;
  const photoId = coach.photoId;
  const changes = coach.bridge.applyFields(photoId, it.fields);
  if (!changes || !changes.length) {
    toastSafe(t('coach.noChange'));
    renderPanel();
    return;
  }
  const d = dismissedFor(photoId);
  d.add(id);
  setDismissed(photoId, d);
  coach.expanded.delete(id);
  coach.lastApply = { photoId, id, title: itemTitle(it), changes };
  adaptive.noteCoach('apply');
  renderPanel();
  toastSafe(t('coach.applied', { title: itemTitle(it) }), 5200, { label: t('coach.undo'), onClick: () => undoApply(photoId, id) });
  scheduleReanalysis(photoId);
}

function undoApply(photoId, id) {
  if (!coach.bridge) return false;
  const ok = coach.bridge.undo(photoId);
  if (!ok) return false;
  const d = dismissedFor(photoId);
  d.delete(id);
  setDismissed(photoId, d);
  if (coach.lastApply?.id === id) coach.lastApply = null;
  if (coach.photoId === photoId) {
    if (coach.panelOpen) scheduleReanalysis(photoId, 40);
    else updateBadge();
  }
  return true;
}

function dismissItem(id, ack = false) {
  if (!coach.photoId) return;
  const it = coach.items.find((x) => x.id === id);
  if (!it) return;
  const d = dismissedFor(coach.photoId);
  d.add(id);
  setDismissed(coach.photoId, d);
  coach.expanded.delete(id);
  adaptive.noteCoach(ack ? 'ack' : 'dismiss');
  renderPanel();
}

function restoreItem(id) {
  if (!coach.photoId) return;
  const d = dismissedFor(coach.photoId);
  d.delete(id);
  setDismissed(coach.photoId, d);
  renderPanel();
}

function explainItem(id) {
  if (coach.whyOpen.has(id)) coach.whyOpen.delete(id);
  else {
    coach.whyOpen.add(id);
    adaptive.noteCoach('explain');
  }
  renderPanel();
}

function onPanelClick(e) {
  const chip = e.target.closest('[data-coach-filter]');
  if (chip) {
    coach.filter = chip.dataset.coachFilter;
    renderPanel();
    return;
  }
  const b = e.target.closest('[data-coach]');
  if (!b) return;
  const act = b.dataset.coach;
  const id = b.dataset.id || '';
  if (act === 'review') {
    if (coach.expanded.has(id)) coach.expanded.delete(id); else coach.expanded.add(id);
    renderPanel();
  } else if (act === 'cancel') {
    coach.expanded.delete(id);
    renderPanel();
  } else if (act === 'apply') applyItem(id);
  else if (act === 'dismiss') dismissItem(id, false);
  else if (act === 'ack') dismissItem(id, true);
  else if (act === 'explain') explainItem(id);
  else if (act === 'restore') restoreItem(id);
  else if (act === 'retry') runAnalysis();
  else if (act === 'run-local') runAnalysis({ local: true });
}

/* ------------------------------------------------------------- lifecycle */
export function openCoach() {
  const el = ensurePanel();
  if (!el || !coach.panelOpen && !coach.bridge?.getPhoto?.(coach.photoId)) return;
  const was = coach.panelOpen;
  coach.panelOpen = true;
  coach.userClosed = false;
  el.hidden = false;
  document.getElementById('view-edit')?.classList.add('coach-open');
  if (!was) adaptive.noteCoach('open');
  renderPanel();
  if (coach.status === 'idle' || coach.status === 'cancelled') runAnalysis();
}

export function closeCoach(user = true) {
  cancelPending();
  coach.panelOpen = false;
  if (user) coach.userClosed = true;
  if (coach.panel) coach.panel.hidden = true;
  document.getElementById('view-edit')?.classList.remove('coach-open');
  const btn = document.querySelector('#btn-coach');
  if (btn) btn.setAttribute('aria-pressed', 'false');
  if (coach.status === 'analyzing') coach.status = coach.items.length ? 'done' : 'idle';
  if (coach.consent) { /* handled by cancelPending */ }
  updateBadge();
}

export function toggleCoach() {
  if (coach.panelOpen) closeCoach(true);
  else openCoach();
}

export function isCoachOpen() {
  return coach.panelOpen;
}

export function onPhotoChange(photoId) {
  if (coach.photoId === photoId) { updateBadge(); return; }
  cancelPending();
  coach.photoId = photoId || null;
  coach.items = [];
  coach.metrics = null;
  coach.summary = null;
  coach.error = null;
  coach.status = 'idle';
  coach.source = 'local';
  coach.runner = '';
  coach.frameW = 0;
  coach.frameH = 0;
  coach.expanded.clear();
  coach.whyOpen.clear();
  coach.showDismissed = false;
  coach.filter = 'all';
  coach.lastApply = null;
  if (!photoId) { updateBadge(); return; }
  if (coach.panelOpen) {
    renderPanel();
    runAnalysis();
    return;
  }
  updateBadge();
  const x = adaptive.getExperience();
  if (x.level === 'learner' && !coach.autoShown && !coach.userClosed) {
    coach.autoShown = true;
    const tm = setTimeout(() => {
      if (coach.photoId === photoId && !coach.panelOpen && coach.bridge?.getPhoto?.(photoId)) openCoach();
    }, 420);
    coach.timers.push(tm);
  }
}

export function onLeaveEdit() {
  cancelPending();
  coach.panelOpen = false;
  coach.userClosed = false;
  if (coach.panel) coach.panel.hidden = true;
  document.getElementById('view-edit')?.classList.remove('coach-open');
  const btn = document.querySelector('#btn-coach');
  if (btn) btn.setAttribute('aria-pressed', 'false');
  coach.photoId = null;
  coach.items = [];
  coach.metrics = null;
  coach.summary = null;
  coach.error = null;
  coach.status = 'idle';
  coach.source = 'local';
  coach.runner = '';
  coach.frameW = 0;
  coach.frameH = 0;
  coach.expanded.clear();
  coach.whyOpen.clear();
  coach.showDismissed = false;
  coach.filter = 'all';
  coach.lastApply = null;
  updateBadge();
}

export function refreshCoach() {
  if (coach.panelOpen && coach.photoId) runAnalysis();
}

export function rerenderCoach() {
  if (coach.panelOpen) renderPanel();
}

export function initPhotoCoach(bridge) {
  coach.bridge = bridge;
  if (coach.inited) return;
  coach.inited = true;
  loadProvider();
  loadDismissed();
  ensurePanel();
  const btn = document.getElementById('btn-coach');
  if (btn) btn.addEventListener('click', () => toggleCoach());
  renderPanel();
  window.__joyCoach = { snapshot: getCoachSnapshot, open: openCoach, close: closeCoach, refresh: () => runAnalysis() };
}

export function getCoachSnapshot() {
  const d = coach.photoId ? new Set(dismissedMap[coach.photoId] || []) : new Set();
  const m = coach.metrics;
  return {
    open: coach.panelOpen, photoId: coach.photoId, status: coach.status, source: coach.source, runner: coach.runner,
    error: coach.error ? { ...coach.error } : null,
    summaryKey: coach.source === 'local' ? (coach.summary?.key || '') : '',
    summaryText: summaryText(),
    counts: getCoachCounts(), rawCounts: { ...coach.counts },
    items: coach.items.map((it) => ({
      id: it.id, category: it.category, kind: it.kind, title: itemTitle(it), what: itemWhat(it), why: itemWhy(it),
      controls: [...it.controls], fields: it.fields ? JSON.parse(JSON.stringify(it.fields)) : null,
      confidence: it.confidence, severity: it.severity, dismissed: d.has(it.id), remote: !!it.remote,
    })),
    dismissed: [...d], expanded: [...coach.expanded], whyOpen: [...coach.whyOpen],
    showDismissed: coach.showDismissed, filter: coach.filter,
    provider: { mode: coach.provider.mode, endpoint: coach.provider.endpoint, hasKey: !!coach.key },
    consentOpen: !!coach.consent,
    lastApply: coach.lastApply ? { photoId: coach.lastApply.photoId, id: coach.lastApply.id, title: coach.lastApply.title } : null,
    frame: { w: coach.frameW || 0, h: coach.frameH || 0 },
    metrics: m ? {
      mean: m.mean, std: m.std, clipHi: m.clipHi, clipLo: m.clipLo, rb: m.rb, gm: m.gm,
      tiltDeg: m.tiltDeg, sharpness: m.sharpness, noise: m.noise, edgeDensity: m.edgeDensity,
      satMean: m.satMean, skinFrac: m.skinFrac, anisotropy: m.anisotropy, busyRatio: m.busyRatio,
    } : null,
  };
}

/* ------------------------------------------------- settings › Guidance pane */
export function guidancePaneHTML(back = '') {
  const x = adaptive.getExperience();
  const p = loadProvider();
  const s = x.signals;
  const levelCards = adaptive.LEVELS.map((lv) => `<button type="button" class="level-card${x.level === lv ? ' on' : ''}" data-level-choice="${lv}" aria-pressed="${x.level === lv}"><span class="lc-name">${esc(t(`level.${lv}`))}</span><span class="lc-desc">${esc(t(`level.${lv}Desc`))}</span></button>`).join('');
  return `
    <div class="set-group guidance-pane" id="guidance-pane">
      <h4>${esc(t('guidance.levelTitle'))}</h4>
      <p class="set-lead">${esc(t('guidance.levelNote'))}</p>
      <div class="level-cards set-levels" id="set-levels" role="group" aria-label="${esc(t('guidance.levelTitle'))}">${levelCards}</div>
    </div>
    <div class="set-group">
      <h4>${esc(t('guidance.learningTitle'))}</h4>
      <p class="set-lead">${esc(t('guidance.learningNote'))}</p>
      <div class="set-row">
        <span class="set-lbl"><b>${esc(t('guidance.learningTitle'))}</b><span>${esc(t('guidance.learningHint'))}</span></span>
        <span class="set-inline"><label class="switch"><span>${esc(t('guidance.learningSwitch'))}</span><input type="checkbox" id="set-learn"${x.learning ? ' checked' : ''}></label></span>
      </div>
    </div>
    <div class="set-group">
      <h4>${esc(t('guidance.signalsTitle'))}</h4>
      <p class="set-lead">${esc(t('guidance.signalsNote'))}</p>
      <div class="set-note"><span>${esc(t('guidance.signalsBody', { light: s.light, wb: s.wb, toneUndos: s.toneUndos, explains: s.explains, dismissals: s.coachDismiss }))}</span></div>
      <div class="set-actions">
        <button class="tbtn" id="set-signals-reset">${esc(t('guidance.resetSignals'))}</button>
        <button class="tbtn" id="set-hints-restore">${esc(t('guidance.restoreTips'))}</button>
      </div>
    </div>
    <div class="set-group">
      <h4>${esc(t('guidance.coachTitle'))}</h4>
      <p class="set-lead">${esc(t('guidance.coachNote'))}</p>
      <div class="set-seg" id="set-coach-provider" role="group" aria-label="${esc(t('coach.title'))}">
        <button type="button" class="seg-btn${p.mode === 'local' ? ' on' : ''}" data-coach-provider="local" aria-pressed="${p.mode === 'local'}">${esc(t('guidance.providerLocal'))}</button>
        <button type="button" class="seg-btn${p.mode === 'remote' ? ' on' : ''}" data-coach-provider="remote" aria-pressed="${p.mode === 'remote'}">${esc(t('guidance.providerRemote'))}</button>
      </div>
      <p class="set-lead">${esc(t(p.mode === 'local' ? 'guidance.providerLocalDesc' : 'guidance.providerRemoteDesc'))}</p>
      <div class="set-row">
        <span class="set-lbl"><b>${esc(t('guidance.endpoint'))}</b><span>${esc(t('guidance.endpointHint'))}</span></span>
        <span class="set-inline"><input class="set-name" id="set-coach-endpoint" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="${esc(t('guidance.endpointPh'))}" value="${esc(p.endpoint)}"></span>
      </div>
      <div class="set-row">
        <span class="set-lbl"><b>${esc(t('guidance.key'))}</b><span>${esc(t('guidance.keyHint'))}</span></span>
        <span class="set-inline"><input class="set-name" id="set-coach-key" type="password" autocomplete="new-password" spellcheck="false" placeholder="${esc(coach.key ? t('guidance.keySet') : t('guidance.keyPh'))}" value=""><button class="tbtn" id="set-coach-clear">${esc(t('guidance.clearKey'))}</button></span>
      </div>
      <div class="set-note"><span>${esc(t('guidance.keyNote'))}</span></div>
      <p class="set-lead">${esc(t('guidance.consentNote'))}</p>
    </div>
    ${back}`;
}

export function bindGuidancePane(pane, { rerender } = {}) {
  if (!pane) return;
  const root = pane.querySelector('#guidance-pane');
  if (!root) return;
  for (const b of root.querySelectorAll('[data-level-choice]')) {
    b.addEventListener('click', () => {
      adaptive.setLevel(b.dataset.levelChoice);
      toastSafe(t('guidance.levelSet', { level: t(`level.${b.dataset.levelChoice}`) }));
      rerender?.();
    });
  }
  const learn = pane.querySelector('#set-learn');
  learn?.addEventListener('change', () => { adaptive.setLearning(learn.checked); rerender?.(); });
  pane.querySelector('#set-signals-reset')?.addEventListener('click', () => { adaptive.resetSignals(); toastSafe(t('guidance.resetDone')); rerender?.(); });
  pane.querySelector('#set-hints-restore')?.addEventListener('click', () => { adaptive.restoreHints(); toastSafe(t('guidance.resetDone')); rerender?.(); });
  for (const b of pane.querySelectorAll('[data-coach-provider]')) {
    b.addEventListener('click', () => { saveCoachProvider({ mode: b.dataset.coachProvider }); rerender?.(); });
  }
  const ep = pane.querySelector('#set-coach-endpoint');
  ep?.addEventListener('change', () => { saveCoachProvider({ endpoint: ep.value }); ep.value = coach.provider.endpoint; toastSafe(t('guidance.saved')); });
  const keyIn = pane.querySelector('#set-coach-key');
  keyIn?.addEventListener('change', () => {
    if (!keyIn.value.trim()) return;
    setCoachKey(keyIn.value);
    keyIn.value = '';
    keyIn.placeholder = t('guidance.keySet');
    toastSafe(t('guidance.keySaved'));
  });
  pane.querySelector('#set-coach-clear')?.addEventListener('click', () => {
    setCoachKey('');
    if (keyIn) { keyIn.value = ''; keyIn.placeholder = t('guidance.keyPh'); }
    toastSafe(t('guidance.keyCleared'));
  });
}
