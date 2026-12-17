// Phase 1 acceptance: Adaptive Experience (onboarding levels, guided tour, Learning Mode,
// behaviour signals, Settings › Guidance) and the AI Photo Coach (local analysis, review diff,
// apply/undo against the real edit, dismissal persistence, honest remote provider flow).
//   node tests/adaptive-coach.mjs
// Requires: local server on :4173 and headless Chrome on :9223 with /tmp/joy_imports fixtures.
import fs from 'node:fs';
const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const ORIGIN = new URL(BASE).origin;
const FIX = '/tmp/joy_imports';
const SHOTS = '/tmp/joy_shots_v59';
fs.mkdirSync(SHOTS, { recursive: true });

const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (m, p = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method: m, params: p })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

async function newPage(tag) {
  const ctx = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
  const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx });
  const list = await (await fetch('http://127.0.0.1:9223/json')).json();
  const page = list.find((t) => t.id === targetId);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pend = new Map(); const errors = []; const net = [];
  const send = (m, p = {}) => new Promise((res, rej) => {
    const i = ++id;
    const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('cdp timeout ' + m)); } }, 60000);
    pend.set(i, { res: (v) => { clearTimeout(to); res(v); }, rej: (e) => { clearTimeout(to); rej(e); } });
    ws.send(JSON.stringify({ id: i, method: m, params: p }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(tag + ' EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(tag + ' ERR ' + m.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 200));
    else if (m.method === 'Network.requestWillBeSent') { const u = m.params.request.url; if (!(u.startsWith(ORIGIN + '/') || /^(data:|blob:|about:)/.test(u))) net.push(tag + ' NET ' + u); }
  });
  await new Promise((r) => ws.addEventListener('open', r));
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('EVAL ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 400)); return r.result.value; };
  const poll = async (e, ms = 30000, label = '') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(150); } throw new Error('poll ' + (label || e)); };
  const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const setFiles = async (sel, files) => { const doc = await send('DOM.getDocument', { depth: -1, pierce: true }); const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel }); await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files }); };
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(s.data, 'base64')); console.log('shot', name); };
  const key = async (k, code, vk, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const nav = async (url) => { await send('Page.navigate', { url }); await wait(1400); };
  const close = async () => { try { await bsend('Target.closeTarget', { targetId }); await bsend('Target.disposeBrowserContext', { browserContextId: ctx }); } catch { /* ignore */ } };
  return { send, ev, poll, click, setFiles, shot, key, nav, close, errors, net, wait };
}

const P = await newPage('main');
const { ev, poll, click, shot, key, wait: _w } = { ...P, wait };
const S = (expr) => P.ev(expr);
const snap = () => P.ev(`window.__joyCoach.snapshot()`);
const expS = () => P.ev(`window.__joyAdaptive.snapshot()`);
const edits = () => P.ev(`JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')`);
const sumExpr = `(() => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 48; c.height = 48; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 48, 48); const a = g.getImageData(0, 0, 48, 48).data; let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] * 3 + a[i + 1] * 5 + a[i + 2]; return s + ':' + cv.width + 'x' + cv.height; })()`;
const sum = () => P.ev(sumExpr);
const visStep = () => P.ev(`(() => { const s = document.querySelector('#onboard .ob-step:not([hidden])'); return s ? s.dataset.step : null; })()`);
const isOpen = () => P.ev(`!document.getElementById('coach-panel').hidden && document.getElementById('view-edit').classList.contains('coach-open')`);
const waitCoach = (pid, ms = 30000) => poll(`(() => { const s = window.__joyCoach.snapshot(); return s.photoId === ${JSON.stringify(pid)} && s.status === 'done' && s.open; })()`, ms, 'coach done ' + pid);
const openEdit = async (pid, { auto = false } = {}) => {
  await P.ev(`location.hash = '#/library'`); await wait(350);
  await P.ev(`location.hash = '#/edit/${pid}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'edit view');
  await wait(550);
  if (!auto && !(await snap()).open) {
    const opened = await click('#btn-coach');
    if (!opened) throw new Error('coach button missing');
  }
  await waitCoach(pid);
  return snap();
};
const T = async (k, vars) => P.ev(`import('./js/i18n.js?v=59').then((I) => I.t(${JSON.stringify(k)}, ${JSON.stringify(vars || null)}))`);
const slider = (k, n, kk = 'ArrowRight') => P.ev(`(() => { const el = document.querySelector('.slider[data-key="${k}"]'); if (!el) return null; for (let i = 0; i < ${n}; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: '${kk}', bubbles: true, cancelable: true })); return el.getAttribute('aria-valuenow'); })()`);

const PIDS = {};
try {
  /* ============================ 1. Onboarding: learner ============================ */
  await P.nav(`${BASE}#/library`);
  ok('A1 fresh profile opens onboarding on the welcome step', await P.ev(`!document.getElementById('onboard').hidden && [...document.querySelectorAll('#onboard .ob-step:not([hidden])')].map(s=>s.dataset.step).join(',')==='welcome'`));
  await click('#ob-start'); await wait(350);
  const lv = await P.ev(`({ step: [...document.querySelectorAll('#onboard .ob-step:not([hidden])')].map(s=>s.dataset.step).join(','), num: document.querySelector('#onboard .ob-step:not([hidden]) [data-ob-stepnum]')?.textContent, levels: [...document.querySelectorAll('#ob-levels [data-level-choice]')].map(b=>b.dataset.levelChoice), names: [...document.querySelectorAll('#ob-levels .lc-name')].map(n=>n.textContent.trim()), descs: [...document.querySelectorAll('#ob-levels .lc-desc')].map(n=>n.textContent.trim()), on: [...document.querySelectorAll('#ob-levels .level-card.on')].map(b=>b.dataset.levelChoice) })`);
  ok('A2 level step: three named levels with descriptions, step 1 of 4, creator preselected', lv.step === 'level' && /1 of 4/.test(lv.num || '') && lv.levels.join(',') === 'learner,creator,professional' && lv.names.every(Boolean) && lv.descs.every((d) => d.length > 20) && lv.on.join(',') === 'creator', JSON.stringify(lv));
  await shot('ac-01-onboard-level');
  await click('#ob-levels [data-level-choice="learner"]'); await wait(200);
  ok('A3 choosing learner highlights the card and sets aria-pressed', await P.ev(`document.querySelector('#ob-levels [data-level-choice="learner"]').classList.contains('on') && document.querySelector('#ob-levels [data-level-choice="learner"]').getAttribute('aria-pressed') === 'true' && !document.querySelector('#ob-levels [data-level-choice="creator"]').classList.contains('on')`));
  await click('#ob-level-next'); await wait(350);
  ok('A4 step 2 asks an optional workspace name', (await visStep()) === 'name' && /2 of 4/.test(await P.ev(`document.querySelector('#onboard .ob-step:not([hidden]) [data-ob-stepnum]')?.textContent`)) && await P.ev(`!!document.getElementById('ob-name-skip')`));
  await P.ev(`(() => { const i = document.querySelector('#ob-name'); i.value = 'Atelier Test'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await click('#ob-name-next'); await wait(350);
  ok('A5 step 3 offers the three themes', (await visStep()) === 'theme' && /3 of 4/.test(await P.ev(`document.querySelector('#onboard .ob-step:not([hidden]) [data-ob-stepnum]')?.textContent`)) && await P.ev(`document.querySelectorAll('#ob-themes .theme-card').length === 3`));
  await click('#ob-themes [data-theme-choice="studio"]'); await wait(150);
  await click('#ob-theme-next'); await wait(350);
  const fl = await P.ev(`({ step: [...document.querySelectorAll('#onboard .ob-step:not([hidden])')].map(s=>s.dataset.step).join(','), num: document.querySelector('#onboard .ob-step:not([hidden]) [data-ob-stepnum]')?.textContent, rows: document.querySelectorAll('#onboard .flow-row').length })`);
  ok('A6 step 4 introduces the five rooms', fl.step === 'flow' && /4 of 4/.test(fl.num || '') && fl.rows === 5, JSON.stringify(fl));
  await click('#ob-flow-done'); await wait(900);
  const obDone = await P.ev(`({ hash: location.hash, onboard: document.getElementById('onboard').hidden, tour: !document.getElementById('tour').hidden, kicker: document.getElementById('tour-kicker').textContent, title: document.getElementById('tour-title').textContent, body: document.getElementById('tour-body').textContent, level: document.documentElement.dataset.level, learn: document.documentElement.dataset.learn, ws: document.getElementById('ws-name')?.textContent || '' })`);
  ok('A7 finishing onboarding opens Home with the guided tour on step 1 of 4; learner turns Learning Mode on', obDone.onboard && obDone.tour && /1 of 4/.test(obDone.kicker) && obDone.title.length > 2 && obDone.body.length > 10 && obDone.level === 'learner' && obDone.learn === '1', JSON.stringify(obDone));
  await shot('ac-02-tour');
  ok('A8 tour has Back hidden on step 1 and Skip available', await P.ev(`document.getElementById('tour-back').hidden && !document.getElementById('tour-skip').hidden && document.getElementById('tour-skip').textContent.trim().length > 0`));
  await click('#tour-next'); await wait(350);
  const t2 = await P.ev(`({ k: document.getElementById('tour-kicker').textContent, back: !document.getElementById('tour-back').hidden, next: document.getElementById('tour-next').textContent })`);
  ok('A9 tour advances to step 2 with Back visible', /2 of 4/.test(t2.k) && t2.back, JSON.stringify(t2));
  await click('#tour-back'); await wait(250);
  ok('A10 tour Back returns to step 1', /1 of 4/.test(await P.ev(`document.getElementById('tour-kicker').textContent`)));
  for (let i = 0; i < 3; i++) { await click('#tour-next'); await wait(300); }
  const t4 = await P.ev(`({ k: document.getElementById('tour-kicker').textContent, next: document.getElementById('tour-next').textContent, done: document.getElementById('tour-next').textContent === ${JSON.stringify(await T('tour.done'))} })`);
  ok('A11 tour reaches step 4 of 4 with a Done label', /4 of 4/.test(t4.k) && t4.done, JSON.stringify(t4));
  await click('#tour-next'); await wait(450);
  const exp1 = await expS();
  ok('A12 finishing the tour closes it, marks tourDone and persists the learner choice', await P.ev(`document.getElementById('tour').hidden`) && exp1.tourDone && exp1.level === 'learner' && exp1.chosen && exp1.learning, JSON.stringify({ tourDone: exp1.tourDone, level: exp1.level, learning: exp1.learning }));
  const lsExp = await P.ev(`JSON.parse(localStorage.getItem('joy.experience.v1')||'{}')`);
  ok('A13 experience is stored in the user’s own settings only (joy.experience.v1)', lsExp.level === 'learner' && lsExp.learning === true && lsExp.tourDone === true && Object.keys(lsExp.signals).length >= 10);
  await P.send('Page.reload'); await wait(2000);
  const re = await P.ev(`({ onboard: document.getElementById('onboard').hidden, tour: document.getElementById('tour').hidden, level: document.documentElement.dataset.level, learn: document.documentElement.dataset.learn, hash: location.hash })`);
  ok('A14 reload keeps onboarding and tour dismissed with the learner profile active', re.onboard && re.tour && re.level === 'learner' && re.learn === '1', JSON.stringify(re));

  /* ============================ 2. Settings › Guidance ============================ */
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(300);
  await click('#set-nav [data-setsec="guidance"]'); await poll(`document.getElementById('guidance-pane')`); await wait(250);
  const gn = await P.ev(`({ hash: location.hash, on: document.querySelector('#guidance-pane .level-card.on')?.dataset.levelChoice, cards: document.querySelectorAll('#guidance-pane [data-level-choice]').length, learn: document.querySelector('#set-pane #set-learn')?.checked, prov: document.querySelector('#set-pane #set-coach-provider [aria-pressed="true"]')?.dataset.coachProvider, ep: !!document.querySelector('#set-pane #set-coach-endpoint'), key: document.querySelector('#set-pane #set-coach-key')?.type, reset: !!document.querySelector('#set-pane #set-signals-reset'), restore: !!document.querySelector('#set-pane #set-hints-restore'), note: document.querySelector('#set-pane').innerText })`);
  ok('B1 Guidance section shows the current level, Learning Mode on, local provider and the signal summary', gn.hash.includes('/settings/guidance') && gn.on === 'learner' && gn.cards === 3 && gn.learn === true && gn.prov === 'local' && gn.ep && gn.key === 'password' && gn.reset && gn.restore && /learner/i.test(gn.note), JSON.stringify({ ...gn, note: undefined }));
  await shot('ac-09-settings-guidance');
  await click('#guidance-pane [data-level-choice="professional"]'); await wait(500);
  const prof = await expS();
  const profDom = await P.ev(`({ level: document.documentElement.dataset.level, learn: document.documentElement.dataset.learn, on: document.querySelector('#guidance-pane .level-card.on')?.dataset.levelChoice, learnChecked: document.querySelector('#set-pane #set-learn')?.checked, adv: window.__joyAdaptive.snapshot().guidance.advCollapsed })`);
  ok('B2 switching to Professional applies at once: advanced tools stay open and Learning Mode defaults off', prof.level === 'professional' && profDom.level === 'professional' && profDom.learn === '0' && profDom.on === 'professional' && profDom.learnChecked === false && profDom.adv === false, JSON.stringify(profDom));
  await click('#set-pane #set-learn'); await wait(500);
  ok('B3 Learning Mode can be turned on for any level', await P.ev(`document.documentElement.dataset.learn === '1' && document.querySelector('#set-pane #set-learn').checked === true`));
  await click('#set-pane #set-learn'); await wait(500);
  ok('B4 Learning Mode can be turned off again', await P.ev(`document.documentElement.dataset.learn === '0' && document.querySelector('#set-pane #set-learn').checked === false`));
  await click('#guidance-pane [data-level-choice="learner"]'); await wait(500);
  const back = await expS();
  ok('B5 returning to Learner restores Learning Mode and the learner profile', back.level === 'learner' && back.learning === true && await P.ev(`document.documentElement.dataset.level === 'learner' && document.documentElement.dataset.learn === '1'`), JSON.stringify({ level: back.level, learning: back.learning }));

  /* ============================ 3. Import fixtures ============================ */
  await P.ev(`location.hash = '#/library'`); await wait(600);
  const files = ['v58_bright.jpg', 'v58_blur.jpg', 'v58_dark.jpg', 'v59_tilt.jpg', 'v59_space.jpg', 'v58_sharpA.jpg'].map((f) => `${FIX}/${f}`);
  await P.setFiles('#joy-file-input', files);
  await poll(`document.querySelectorAll('#lib-grid .card[data-pid]').length >= 6`, 120000, 'import');
  await wait(1200);
  const cards = await P.ev(`[...document.querySelectorAll('#lib-grid .card[data-pid]')].map(c => [c.dataset.pid, c.getAttribute('title') || '', c.innerText.slice(0, 60)])`);
  const findPid = (name) => { const needle = name.toLowerCase(); const hit = cards.find((c) => (c[1] + ' ' + c[2]).toLowerCase().includes(needle)); if (!hit) throw new Error('no card for ' + name); return hit[0]; };
  PIDS.bright = findPid('v58_bright'); PIDS.blur = findPid('v58_blur'); PIDS.dark = findPid('v58_dark');
  PIDS.tilt = findPid('v59_tilt'); PIDS.space = findPid('v59_space'); PIDS.sharp = findPid('v58_sharpA');
  ok('C1 six fixtures imported locally', Object.values(PIDS).every(Boolean) && Object.values(PIDS).length === 6);

  /* ============================ 4. Learner enters Develop: coach auto-opens ============================ */
  await P.ev(`location.hash = '#/edit/${PIDS.bright}'`);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden && location.hash.startsWith('#/edit')`, 20000, 'edit view');
  await poll(`window.__joyCoach && window.__joyCoach.snapshot().open === true && window.__joyCoach.snapshot().photoId === ${JSON.stringify(PIDS.bright)}`, 6000, 'auto open coach');
  ok('D1 Learner: the AI Photo Coach opens by itself on entering Develop', await isOpen());
  await waitCoach(PIDS.bright);
  const b = await snap();
  const bDom = await P.ev(`({ title: document.getElementById('coach-title').textContent, sub: document.getElementById('coach-sub').textContent, src: document.querySelector('#coach-summary .coach-src')?.textContent, sum: document.querySelector('#coach-summary .coach-sum-line')?.innerText || '', foot: document.getElementById('coach-foot-note').textContent, badge: document.getElementById('coach-count').textContent, badgeHidden: document.getElementById('coach-count').hidden, press: document.getElementById('btn-coach').getAttribute('aria-pressed'), source: document.getElementById('coach-panel').dataset.source, chips: [...document.querySelectorAll('#coach-chips [data-coach-filter]')].map(c=>c.dataset.coachFilter), arts: [...document.querySelectorAll('#coach-list .coach-item')].map(a => ({ id: a.dataset.item, cat: a.dataset.cat, kind: a.dataset.kind, cls: a.className, kindL: a.querySelector('.ci-kind')?.textContent, catL: a.querySelector('.ci-cat')?.textContent, title: a.querySelector('.ci-title')?.textContent, what: a.querySelector('.ci-what')?.textContent, whyOpen: a.querySelector('.ci-why') ? a.querySelector('.ci-why').classList.contains('open') : false, why: a.querySelector('.ci-why')?.innerText || '', ctl: a.querySelector('.ci-ctl')?.textContent || '', btns: [...a.querySelectorAll('[data-coach]')].map(x => x.dataset.coach) })) })`);
  const byId = Object.fromEntries(b.items.map((i) => [i.id, i]));
  const mFinite = b.metrics && Object.values(b.metrics).every((v) => typeof v === 'number' && Number.isFinite(v));
  ok('D2 local analysis finished in a worker on a real reduced frame with finite metrics', b.source === 'local' && b.runner === 'worker' && b.frame.w > 200 && b.frame.w <= 320 && b.frame.h > 100 && mFinite && !b.error, JSON.stringify({ source: b.source, runner: b.runner, frame: b.frame, error: b.error }));
  ok('D3 overexposed frame: issue on exposure, improvement on colour cast and on clipped highlights', byId.overexposed?.kind === 'issue' && byId.overexposed?.category === 'exposure' && byId.overexposed?.fields?.exposure < -0.15 && byId.greenCast?.kind === 'improve' && byId.greenCast?.category === 'color' && byId.greenCast?.fields?.tint > 0 && byId.clippedHighlights?.kind === 'improve' && byId.clippedHighlights?.fields?.highlights < 0, JSON.stringify(b.items.map((i) => [i.id, i.kind, i.category, i.fields])));
  ok('D4 panel lists every observation with kind/category labels, title, explanation, controls and an open "why" in Learning Mode', bDom.arts.length === b.counts.total && bDom.arts.every((a) => a.kindL && a.catL && a.title && a.what && a.why && a.whyOpen > 0) && bDom.chips[0] === 'all' && bDom.chips.length === new Set(b.items.map((i) => i.category)).size + 1, JSON.stringify({ arts: bDom.arts.length, total: b.counts.total, chips: bDom.chips }));
  ok('D5 summary, source badge, footer, badge and pressed state reflect the learner run', bDom.title.length > 2 && bDom.sub.length > 4 && bDom.sum.length > 10 && bDom.src === await T('coach.source.local') && bDom.source === 'local' && bDom.foot.includes('320') && String(bDom.badge) === String(b.counts.total) && !bDom.badgeHidden && bDom.press === 'true' && b.summaryText.length > 5 && /^coach\.sum\./.test(b.summaryKey), JSON.stringify({ title: bDom.title, sum: bDom.sum, foot: bDom.foot, badge: bDom.badge, key: b.summaryKey }));
  ok('D6 issue carries exposure controls; learning labels come from i18n', bDom.arts.find((a) => a.id === 'overexposed').ctl.includes(await T('coach.ctl.exposure')) && bDom.arts.find((a) => a.id === 'overexposed').kindL === await T('coach.kind.issue') && bDom.arts.find((a) => a.id === 'greenCast').kindL === await T('coach.kind.improve'));
  await shot('ac-03-edit-coach-why');
  await click('#coach-chips [data-coach-filter="color"]'); await wait(250);
  const filt = await P.ev(`[...document.querySelectorAll('#coach-list .coach-item')].map(a => a.dataset.cat)`);
  ok('D7 category chip filters the list', filt.length > 0 && filt.every((c) => c === 'color'), JSON.stringify(filt));
  await click('#coach-chips [data-coach-filter="all"]'); await wait(250);
  ok('D8 "all" chip restores the whole list', (await P.ev(`document.querySelectorAll('#coach-list .coach-item').length`)) === b.counts.total);

  /* ============================ 5. Review → Apply → Undo on the real edit ============================ */
  const sum0 = await sum();
  const expFields = byId.overexposed.fields.exposure;
  await click('[data-coach="review"][data-id="overexposed"]'); await wait(250);
  const rev = await P.ev(`(() => { const r = document.querySelector('.ci-review[data-review="overexposed"]'); return r ? { rows: [...r.querySelectorAll('.ci-change')].map(x => x.innerText.replace(/\\s+/g, ' ').trim()), note: r.querySelector('.ci-review-note')?.textContent || '', btns: [...r.querySelectorAll('[data-coach]')].map(x => x.dataset.coach) } : null; })()`);
  ok('E1 Review shows the exact parameter diff before anything is applied', rev && rev.rows.length >= 1 && rev.rows.some((r) => /exposure/i.test(r) && r.includes('→') && r.includes('0.00') && r.includes(String(expFields.toFixed(2)).replace('-', '-'))) && rev.note.length > 10 && rev.btns.join(',') === 'apply,cancel', JSON.stringify(rev));
  ok('E2 clicking Review does not change the edit or the pixels', JSON.stringify((await edits())[PIDS.bright]?.exposure ?? 0) === '0' && (await sum()) === sum0 && !(await snap()).expanded.includes('x'));
  await shot('ac-04-review-diff');
  const t0 = Date.now();
  await click('[data-coach="apply"][data-id="overexposed"]');
  await poll(`JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.bright)}]?.exposure === ${expFields}`, 4000, 'exposure saved');
  await poll(`${sumExpr} !== ${JSON.stringify(sum0)}`, 8000, 'pixels change');
  const s1 = await snap();
  const toast1 = await P.ev(`({ show: document.getElementById('toast').classList.contains('show'), text: document.getElementById('toast').innerText, act: document.querySelector('#toast .toast-act')?.textContent || '' })`);
  const lsDis = await P.ev(`JSON.parse(localStorage.getItem('joy.coach.dismissed.v1')||'{}')[${JSON.stringify(PIDS.bright)}] || []`);
  ok('E3 Apply writes the real exposure parameter, re-renders pixels and logs the applied suggestion', s1.lastApply?.id === 'overexposed' && s1.dismissed.includes('overexposed') && lsDis.includes('overexposed') && Math.abs(Number((await edits())[PIDS.bright].exposure) - expFields) < 1e-9 && (Date.now() - t0) < 6000, JSON.stringify({ last: s1.lastApply, dismissed: s1.dismissed, ex: (await edits())[PIDS.bright].exposure }));
  ok('E4 toast offers Undo after applying', toast1.show && toast1.act === await T('coach.undo') && toast1.text.length > 5, JSON.stringify(toast1));
  await shot('ac-05-after-apply');
  await P.ev(`document.querySelector('#toast .toast-act').click()`); await wait(250);
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && s.items.some(i => i.id === 'overexposed') && !s.dismissed.includes('overexposed'); })()`, 8000, 'undo restores item');
  const und1 = await edits();
  await poll(`${sumExpr} === ${JSON.stringify(sum0)}`, 8000, 'undo pixels back');
  ok('E5 Undo restores the previous edit, pixels, history and the suggestion', (und1[PIDS.bright].exposure ?? 0) === 0 && (await sum()) === sum0 && (await P.ev(`document.querySelector('.coach-item[data-item="overexposed"]') !== null`)), JSON.stringify({ ex: und1[PIDS.bright].exposure, sum: await sum() }));
  // apply a second time, then undo with Cmd+Z (history entry hist.coach)
  await click('[data-coach="review"][data-id="overexposed"]'); await wait(200);
  await click('[data-coach="apply"][data-id="overexposed"]'); await wait(150);
  await poll(`JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.bright)}]?.exposure === ${expFields}`, 4000, 'exposure re-saved');
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && !s.items.some(i => i.id === 'overexposed'); })()`, 12000, 'reanalysis clears overexposed');
  await poll(`${sumExpr} !== ${JSON.stringify(sum0)}`, 8000, 'pixels changed again');
  const s2 = await snap();
  ok('E6 after applying, the coach re-analyses the edited frame and the issue is gone', !s2.items.some((i) => i.id === 'overexposed') && s2.status === 'done' && s2.source === 'local', JSON.stringify(s2.items.map((i) => i.id)));
  await P.ev(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`);
  await key('z', 'KeyZ', 90, 4);
  await poll(`(JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.bright)}]?.exposure ?? 0) === 0`, 4000, 'cmd+z exposure back');
  await poll(`${sumExpr} === ${JSON.stringify(sum0)}`, 8000, 'cmd+z pixels back');
  ok('E7 Cmd+Z undoes the coach history entry and restores the image', await P.ev(`document.getElementById('toast').innerText.includes(${JSON.stringify(await T('hist.undone'))})`));
  await click('#coach-reanalyze'); await wait(300);
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && s.items.some(i => i.id === 'overexposed'); })()`, 12000, 'reanalyze');
  const dis2 = await snap();
  const shown = await P.ev(`({ art: !!document.querySelector('.coach-item[data-item="overexposed"]'), btn: !document.getElementById('coach-show-dismissed').hidden, btnT: document.getElementById('coach-show-dismissed').textContent })`);
  ok('E8 the suggestion stays dismissed until restored; the dismissed toggle appears', dis2.dismissed.includes('overexposed') && !shown.art && shown.btn && shown.btnT.length > 3, JSON.stringify(shown));
  await click('#coach-show-dismissed'); await wait(250);
  const dd = await P.ev(`({ n: document.querySelectorAll('#coach-list .coach-item.dismissed').length, restore: !!document.querySelector('.coach-item.dismissed[data-item="overexposed"] [data-coach="restore"]'), sep: !!document.querySelector('#coach-list .coach-sep') })`);
  ok('E9 show dismissed lists applied items with a Restore action', dd.n >= 1 && dd.restore && dd.sep, JSON.stringify(dd));
  await shot('ac-06-dismissed');
  await click('[data-coach="restore"][data-id="overexposed"]'); await wait(300);
  ok('E10 Restore brings the suggestion back to the active list', await P.ev(`!!document.querySelector('.coach-item[data-item="overexposed"]:not(.dismissed)') && !window.__joyCoach.snapshot().dismissed.includes('overexposed')`));
  await click('#coach-show-dismissed'); await wait(200);

  /* ============================ 6. Dismiss + creative observations ============================ */
  await click('[data-coach="dismiss"][data-id="greenCast"]'); await wait(400);
  const sig1 = (await expS()).signals;
  ok('F1 Dismiss hides the item, persists it and records the dismissal signal', (await snap()).dismissed.includes('greenCast') && sig1.coachDismiss >= 1 && await P.ev(`!document.querySelector('.coach-item[data-item="greenCast"]')`), JSON.stringify({ dismiss: sig1.coachDismiss }));

  await openEdit(PIDS.blur);
  const bl = await snap();
  const blDom = await P.ev(`(() => { const a = document.querySelector('.coach-item[data-item="unevenLight"]'); const s = document.querySelector('.coach-item[data-item="softFocus"]'); return { creative: a ? { kind: a.dataset.kind, cls: a.className, kindL: a.querySelector('.ci-kind')?.textContent, what: a.querySelector('.ci-what')?.textContent, why: a.querySelector('.ci-why')?.innerText || '', ctl: !!a.querySelector('.ci-ctl'), btns: [...a.querySelectorAll('[data-coach]')].map(x => x.dataset.coach), hasReview: !!a.querySelector('[data-coach="review"]'), hasApply: !!a.querySelector('[data-coach="apply"]') } : null, soft: s ? { kind: s.dataset.kind, cat: s.dataset.cat, kindL: s.querySelector('.ci-kind')?.textContent, btns: [...s.querySelectorAll('[data-coach]')].map(x => x.dataset.coach), ctl: s.querySelector('.ci-ctl')?.textContent || '' } : null }; })()`);
  const blById = Object.fromEntries(bl.items.map((i) => [i.id, i]));
  ok('F2 blurry frame: softFocus is an issue, motionBlur an improvement, unevenLight a creative observation without controls', blById.softFocus?.kind === 'issue' && blById.softFocus?.category === 'focus' && blById.softFocus?.fields?.sharpAmount > 15 && blById.motionBlur?.kind === 'improve' && blById.unevenLight?.kind === 'creative' && blById.unevenLight?.fields === null && blById.unevenLight?.controls.length === 0, JSON.stringify(bl.items.map((i) => [i.id, i.kind, i.category, i.fields])));
  ok('F3 creative observation is labelled as such, has no Apply/Review, only Acknowledge + Why, and still explains why it matters', blDom.creative && blDom.creative.kind === 'creative' && blDom.creative.kindL === await T('coach.kind.creative') && blDom.creative.what.length > 15 && blDom.creative.why.length > 15 && !blDom.creative.ctl && !blDom.creative.hasReview && !blDom.creative.hasApply && blDom.creative.btns.join(',') === 'ack,explain', JSON.stringify(blDom.creative));
  ok('F4 technical items list their real controls', blDom.soft && blDom.soft.kindL === await T('coach.kind.issue') && blDom.soft.ctl.includes(await T('coach.ctl.sharpAmount')) && blDom.soft.btns.includes('review') && blDom.soft.btns.includes('dismiss'), JSON.stringify(blDom.soft));
  await shot('ac-07-creative');
  await click('[data-coach="ack"][data-id="unevenLight"]'); await wait(300);
  ok('F5 Acknowledge dismisses a creative observation (no edit change)', (await snap()).dismissed.includes('unevenLight') && (await P.ev(`!document.querySelector('.coach-item[data-item="unevenLight"]')`)) && (await P.ev(`(JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.blur)}]?.exposure ?? 0) === 0`)));
  await click('[data-coach="dismiss"][data-id="motionBlur"]'); await wait(350);
  ok('F6 second dismissal recorded', (await expS()).signals.coachDismiss >= 2);

  /* ============================ 7. Tilted horizon: rotate suggestion straightens the photo ============================ */
  await openEdit(PIDS.tilt);
  const ti = await snap();
  const tiIt = ti.items.find((i) => i.id === 'tiltedHorizon');
  ok('G1 tilted horizon detected as a composition improvement with a real rotate field', tiIt && tiIt.kind === 'improve' && tiIt.category === 'composition' && tiIt.fields && tiIt.fields.rotate < -2 && tiIt.fields.rotate > -10 && tiIt.controls.includes('rotate'), JSON.stringify(ti.items.map((i) => [i.id, i.kind, i.fields])));
  const sumT0 = await sum();
  await click('[data-coach="review"][data-id="tiltedHorizon"]'); await wait(250);
  const revT = await P.ev(`[...document.querySelectorAll('.ci-review[data-review="tiltedHorizon"] .ci-change')].map(x => x.innerText.replace(/\\s+/g, ' ').trim())`);
  ok('G2 review diff shows the rotation in degrees', revT.some((r) => r.includes('°') && r.includes('→') && r.includes('0.0°')), JSON.stringify(revT));
  await click('[data-coach="apply"][data-id="tiltedHorizon"]');
  await poll(`JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.tilt)}]?.rotate === ${tiIt.fields.rotate}`, 4000, 'rotate saved');
  await poll(`${sumExpr} !== ${JSON.stringify(sumT0)}`, 8000, 'tilt pixels changed');
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && !s.items.some(i => i.id === 'tiltedHorizon'); })()`, 12000, 'tilt fixed after reanalysis');
  const ti2 = await snap();
  ok('G3 applying the rotation straightens the frame: re-analysis no longer reports a tilted horizon', !ti2.items.some((i) => i.id === 'tiltedHorizon') && ti2.lastApply?.id === 'tiltedHorizon' && ti2.metrics && Math.abs(ti2.metrics.tiltDeg) < Math.abs(ti.metrics.tiltDeg) / 2, JSON.stringify({ before: ti.metrics.tiltDeg, after: ti2.metrics && ti2.metrics.tiltDeg }));
  await P.ev(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`);
  await key('z', 'KeyZ', 90, 4);
  await poll(`(JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.tilt)}]?.rotate ?? 0) === 0`, 4000, 'rotate undone');
  await poll(`${sumExpr} === ${JSON.stringify(sumT0)}`, 8000, 'tilt pixels restored');
  ok('G4 Cmd+Z restores the original rotation and pixels', true);
  await click('#coach-reanalyze'); await wait(250);
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && s.items.some(i => i.id === 'tiltedHorizon'); })()`, 12000, 'tilt re-detected');
  const ti3 = await snap();
  ok('G5 the restored frame reports the tilt again, still dismissed until restored', ti3.items.some((i) => i.id === 'tiltedHorizon') && ti3.dismissed.includes('tiltedHorizon') && await P.ev(`!document.querySelector('.coach-item[data-item="tiltedHorizon"]')`));

  /* ============================ 8. Excess space: crop suggestion changes the real crop ============================ */
  await openEdit(PIDS.space);
  const sp = await snap();
  const spIt = sp.items.find((i) => i.id === 'excessSpace');
  ok('H1 off-centre subject with empty room: "consider trying" crop suggestion with a concrete crop', spIt && spIt.kind === 'try' && spIt.category === 'composition' && spIt.fields && spIt.fields.crop && Math.abs(spIt.fields.crop.w - 0.5) < 0.02 && spIt.fields.crop.x === 0 && spIt.fields.crop.y > 0.2, JSON.stringify(sp.items.map((i) => [i.id, i.kind, i.fields])));
  const sumS0 = await sum();
  const dims0 = await P.ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height })`);
  await click('[data-coach="review"][data-id="excessSpace"]'); await wait(250);
  const revS = await P.ev(`[...document.querySelectorAll('.ci-review[data-review="excessSpace"] .ci-change')].map(x => x.innerText.replace(/\\s+/g, ' ').trim())`);
  const cropLbl = await T('coach.ctl.crop');
  ok('H2 review diff describes the crop in percent', revS.some((r) => r.includes(cropLbl) && r.includes('50')), JSON.stringify(revS));
  await shot('ac-08-excess-space');
  await click('[data-coach="apply"][data-id="excessSpace"]');
  await poll(`(() => { const c = JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.space)}]?.crop; return c && Math.abs(c.w - 0.5) < 0.02 && c.x === 0; })()`, 4000, 'crop saved');
  await poll(`${sumExpr} !== ${JSON.stringify(sumS0)}`, 8000, 'crop pixels changed');
  const sumS1 = await sum();
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && !s.items.some(i => i.id === 'excessSpace'); })()`, 12000, 'crop converges');
  const sp2 = await snap();
  ok('H3 applying the crop re-renders the zoomed frame and the suggestion does not come back', sumS1 !== sumS0 && sp.metrics && sp2.metrics && sp2.metrics.sharpness > sp.metrics.sharpness * 1.5 && sp2.lastApply?.id === 'excessSpace' && !sp2.items.some((i) => i.id === 'excessSpace'), JSON.stringify({ sum0: sumS0, sum1: sumS1, sharp0: sp.metrics?.sharpness, sharp1: sp2.metrics?.sharpness, dims0 }));

  /* ============================ 9. Adaptive signals in Develop ============================ */
  await openEdit(PIDS.sharp);
  const sh = await snap();
  const shById = Object.fromEntries(sh.items.map((i) => [i.id, i]));
  ok('I1 vivid frame: oversaturated improvement maps to vibrance + saturation; creative observations carry no controls', shById.oversaturated?.kind === 'improve' && shById.oversaturated?.category === 'color' && shById.oversaturated?.fields && shById.oversaturated.fields.vibrance < 0 && shById.oversaturated.fields.saturation < 0 && shById.centeredSubject?.kind === 'creative' && shById.centeredSubject?.fields === null, JSON.stringify(sh.items.map((i) => [i.id, i.kind, i.fields])));
  await click('[data-coach="dismiss"][data-id="oversaturated"]'); await wait(500);
  const sup = await expS();
  ok('I2 three dismissals suppress guidance nudges', sup.signals.coachDismiss >= 3 && sup.nudgeSuppressed === true && sup.guidance.suppressNudges === true && await P.ev(`!document.querySelector('#guidance-strip .gs-nudge')`), JSON.stringify({ d: sup.signals.coachDismiss, sup: sup.nudgeSuppressed }));

  // progressive disclosure for learner before mastery
  const adv0 = await P.ev(`(() => { const t = document.getElementById('adv-toggle'); const g = document.querySelector('.group[data-adv="1"]'); const ln = document.querySelector('.learn-note'); return { toggle: !!t, hidden: t.hidden, label: t.innerText.replace(/\\s+/g, ' ').trim(), collapsed: document.getElementById('panel-scroll').classList.contains('adv-collapsed'), advDisplay: g ? getComputedStyle(g).display : 'missing', advCount: document.querySelectorAll('.group[data-adv="1"]').length, learnDisplay: ln ? getComputedStyle(ln).display : 'missing', sliders: [...document.querySelectorAll('.slider[data-key]')].map(s => s.dataset.key) }; })()`);
  ok('I3 Learner before mastery: advanced groups are collapsed behind a visible reveal toggle; Learning Mode shows the notes', adv0.toggle && !adv0.hidden && adv0.collapsed && adv0.advDisplay === 'none' && adv0.advCount >= 3 && adv0.learnDisplay === 'block' && ['exposure', 'temp', 'tint', 'contrast'].every((k) => adv0.sliders.includes(k)), JSON.stringify(adv0));
  await click('#adv-toggle'); await wait(450);
  const adv1 = await P.ev(`(() => { const t = document.getElementById('adv-toggle'); const g = document.querySelector('.group[data-adv="1"]'); return { collapsed: document.getElementById('panel-scroll').classList.contains('adv-collapsed'), advDisplay: getComputedStyle(g).display, expanded: t.getAttribute('aria-expanded'), advOpen: window.__joyAdaptive.snapshot().advOpen }; })()`);
  ok('I4 the reveal toggle exposes the advanced tools on demand', !adv1.collapsed && adv1.advDisplay !== 'none' && adv1.expanded === 'true' && adv1.advOpen === true, JSON.stringify(adv1));
  await click('#adv-toggle'); await wait(450);
  ok('I5 clicking again collapses them', await P.ev(`document.getElementById('panel-scroll').classList.contains('adv-collapsed') && !window.__joyAdaptive.snapshot().advOpen`));

  // repeated correct use of light + WB sliders → basics mastered → advanced tools no longer collapsed
  await slider('exposure', 16); await slider('temp', 8);
  await poll(`(() => { const s = window.__joyAdaptive.snapshot(); return s.signals.light >= 16 && s.signals.wb >= 8; })()`, 4000, 'slider signals');
  await poll(`(() => { const s = window.__joyAdaptive.snapshot(); return s.guidance.basicsMastered === true && s.guidance.advCollapsed === false && document.getElementById('adv-toggle').hidden === true && getComputedStyle(document.querySelector('.group[data-adv="1"]')).display !== 'none'; })()`, 5000, 'mastery reveal');
  const adv2 = await expS();
  ok('I6 repeated correct light and white-balance edits reduce the basics: advanced tools open and the light/WB tips give way to a mastery note', adv2.guidance.mastery.light && adv2.guidance.mastery.wb && adv2.guidance.basicsMastered && adv2.guidance.tips.some((t) => t.id === 'mastered') && !adv2.guidance.tips.some((t) => t.id === 'light' || t.id === 'wb'), JSON.stringify({ mastery: adv2.guidance.mastery, tips: adv2.guidance.tips.map((t) => t.id) }));

  // struggling with tonal tools (undoing contrast twice) → guidance for tonal work, basics collapse again
  const contrast0 = await P.ev(`document.querySelector('.slider[data-key="contrast"]').getAttribute('aria-valuenow')`);
  await slider('contrast', 1); await wait(650);
  await P.ev(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`);
  await key('z', 'KeyZ', 90, 4); await wait(650);
  await slider('contrast', 1); await wait(650);
  await key('z', 'KeyZ', 90, 4); await wait(600);
  await poll(`window.__joyAdaptive.snapshot().signals.toneUndos >= 2`, 5000, 'tone undos');
  await poll(`(() => { const s = window.__joyAdaptive.snapshot(); return s.guidance.tips.some(t => t.id === 'toneStruggle') && s.guidance.basicsMastered === false; })()`, 5000, 'tone struggle tip');
  const adv3 = await expS();
  await poll(`(() => { const t = document.getElementById('adv-toggle'); return !t.hidden && document.getElementById('panel-scroll').classList.contains('adv-collapsed'); })()`, 5000, 'collapse after struggle');
  ok('I7 undoing tonal work twice triggers tonal guidance and re-folds the advanced groups', adv3.guidance.tips.some((t) => t.id === 'toneStruggle') && adv3.guidance.basicsMastered === false && adv3.guidance.mastery.steady === false && (await P.ev(`document.querySelector('.slider[data-key="contrast"]').getAttribute('aria-valuenow') === ${JSON.stringify(contrast0)}`)), JSON.stringify({ tips: adv3.guidance.tips.map((t) => t.id), mastery: adv3.guidance.mastery }));
  const strip = await P.ev(`({ hidden: document.getElementById('guidance-strip').hidden, tips: [...document.querySelectorAll('#guidance-strip [data-gs-tip]')].map(x => x.dataset.gsTip), nudge: !!document.querySelector('#guidance-strip .gs-nudge'), learn: !!document.querySelector('#guidance-strip .is-learn'), text: document.getElementById('guidance-strip').innerText.replace(/\\s+/g, ' ').slice(0, 220) })`);
  ok('I8 guidance strip shows the Learning Mode pill and the tonal tip, but no nudge while dismissals suppress it', !strip.hidden && strip.learn && strip.tips.includes('toneStruggle') && !strip.nudge, JSON.stringify(strip));
  await shot('ac-10-guidance-strip');

  /* ============================ 10. Guidance hints, nudge, explains ============================ */
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(250);
  await click('#set-nav [data-setsec="guidance"]'); await poll(`document.getElementById('guidance-pane')`); await wait(250);
  await click('#set-pane #set-signals-reset'); await wait(500);
  const re0 = await expS();
  ok('J1 reset signals clears the behaviour signals and the nudge suppression', Object.values(re0.signals).filter((v) => typeof v === 'number').every((v) => v === 0) && re0.nudgeSuppressed === false && re0.signals.hints && Object.keys(re0.signals.hints).length === 0, JSON.stringify(re0.signals));
  await P.ev(`location.hash = '#/edit/${PIDS.sharp}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'edit view 2');
  await wait(500);
  if (!(await snap()).open) await click('#btn-coach');
  await waitCoach(PIDS.sharp);
  await wait(600);
  const strip2 = await P.ev(`({ tips: [...document.querySelectorAll('#guidance-strip [data-gs-tip]')].map(x => x.dataset.gsTip), tipText: document.querySelector('#guidance-strip [data-gs-tip]')?.innerText || '', nudge: !!document.querySelector('#guidance-strip .gs-nudge'), nudgeText: document.querySelector('#guidance-strip .gs-nudge')?.innerText || '', openBtn: !!document.querySelector('#guidance-strip [data-gs-open-coach]') })`);
  ok('J2 learner gets the first contextual tip plus a coach nudge pointing at the observations', strip2.tips.includes('light') && strip2.tipText.length > 30 && strip2.nudge && strip2.openBtn && strip2.nudgeText.length > 15, JSON.stringify(strip2));
  await click('#guidance-strip [data-gs-dismiss="light"]'); await wait(350);
  const g2 = await expS();
  ok('J3 dismissing a tip stores the hint and falls back to the Learning Mode tip', g2.signals.hints.light === true && g2.guidance.tips.some((t) => t.id === 'learn') && await P.ev(`!document.querySelector('#guidance-strip [data-gs-tip="light"]') && !!document.querySelector('#guidance-strip [data-gs-tip="learn"]')`), JSON.stringify(g2.guidance.tips));
  await click('#coach-close'); await wait(400);
  ok('J4 closing the panel hides it and un-presses the Coach button', !(await snap()).open && !(await isOpen()) && await P.ev(`document.getElementById('btn-coach').getAttribute('aria-pressed') === 'false'`));
  await click('#guidance-strip [data-gs-open-coach]'); await wait(500);
  await waitCoach(PIDS.sharp);
  ok('J5 the nudge’s Open Coach button reopens the assistant', (await snap()).open && await isOpen());
  await click('#guidance-strip [data-gs-dismiss-nudge]'); await wait(350);
  const g3 = await expS();
  ok('J6 dismissing the nudge suppresses nudges and remembers when', g3.signals.nudgeDismissedAt > 0 && g3.nudgeSuppressed && await P.ev(`!document.querySelector('#guidance-strip .gs-nudge')`), JSON.stringify({ at: g3.signals.nudgeDismissedAt, sup: g3.nudgeSuppressed }));

  // explains: Learning Mode off → why collapsed until asked; two explanations → wantsExplain tip
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(250);
  await click('#set-nav [data-setsec="guidance"]'); await poll(`document.getElementById('guidance-pane')`); await wait(250);
  await click('#set-pane #set-learn'); await wait(450);
  ok('J7 Learning Mode off switches the page to clean mode', await P.ev(`document.documentElement.dataset.learn === '0'`));
  await click('#set-pane #set-hints-restore'); await wait(350);
  await P.ev(`location.hash = '#/edit/${PIDS.sharp}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'edit view 3');
  await wait(500);
  if (!(await snap()).open) await click('#btn-coach');
  await waitCoach(PIDS.sharp);
  const clean = await P.ev(`({ open: document.querySelectorAll('#coach-list .ci-why.open').length, notes: [...document.querySelectorAll('.learn-note')].filter(n => getComputedStyle(n).display !== 'none').length, explains: [...document.querySelectorAll('#coach-list [data-coach="explain"]')].map(b => b.dataset.id) })`);
  ok('J8 clean mode collapses every "why" note and the Develop learning notes', clean.open === 0 && clean.notes === 0 && clean.explains.length >= 1, JSON.stringify(clean));
  await click('[data-coach="explain"][data-id="centeredSubject"]'); await wait(300);
  const ex1 = await expS();
  ok('J9 asking for an explanation opens that "why" and is counted', (await snap()).whyOpen.includes('centeredSubject') && await P.ev(`document.querySelector('.coach-item[data-item="centeredSubject"] .ci-why').classList.contains('open')`) && ex1.signals.explains >= 1, JSON.stringify({ ex: ex1.signals.explains }));
  await click('[data-coach="explain"][data-id="unevenLight"]'); await wait(900);
  const ex2 = await expS();
  const strip3 = await P.ev(`[...document.querySelectorAll('#guidance-strip [data-gs-tip]')].map(x => x.dataset.gsTip + ':' + x.innerText.replace(/\\s+/g, ' ').slice(0, 50))`);
  ok('J10 two explanation requests turn on wantsExplain and surface the explanation tip', ex2.signals.explains >= 2 && ex2.guidance.wantsExplain === true && ex2.guidance.tips.some((t) => t.id === 'explain') && strip3.some((t) => t.startsWith('explain:')), JSON.stringify({ tips: ex2.guidance.tips.map((t) => t.id), strip3 }));

  /* ============================ 11. Remote provider: consent, key hygiene, honest errors ============================ */
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(250);
  await click('#set-nav [data-setsec="guidance"]'); await poll(`document.getElementById('guidance-pane')`); await wait(250);
  await click('#set-pane #set-learn'); await wait(400); // Learning Mode back on
  await click('#set-pane [data-coach-provider="remote"]'); await wait(400);
  const prov0 = await P.ev(`({ ls: JSON.parse(localStorage.getItem('joy.coach.provider.v1')||'{}'), on: document.querySelector('#set-pane #set-coach-provider [aria-pressed="true"]')?.dataset.coachProvider })`);
  ok('K1 choosing the remote provider is stored in preferences without any key', prov0.on === 'remote' && prov0.ls.mode === 'remote' && !('key' in prov0.ls) && (await snap()).provider.mode === 'remote', JSON.stringify(prov0));
  const SECRET = 'sk-test-secret-4271';
  await P.ev(`(() => { const ep = document.querySelector('#set-pane #set-coach-endpoint'); ep.value = 'https://coach.example.test/v1/analyze'; ep.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(350);
  await P.ev(`(() => { const k = document.querySelector('#set-pane #set-coach-key'); k.value = ${JSON.stringify(SECRET)}; k.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(350);
  const hy = await P.ev(`({ sess: sessionStorage.getItem('joy.coach.key'), ls: JSON.stringify(localStorage), prov: JSON.parse(localStorage.getItem('joy.coach.provider.v1')||'{}'), input: document.querySelector('#set-pane #set-coach-key')?.value, ph: document.querySelector('#set-pane #set-coach-key')?.placeholder || '' })`);
  ok('K2 endpoint is saved; the key lives only in sessionStorage and is never written to localStorage', hy.sess === SECRET && !hy.ls.includes(SECRET) && !hy.ls.includes('coach.key') && hy.prov.key === undefined && hy.input === '' && hy.prov.endpoint === 'https://coach.example.test/v1/analyze', JSON.stringify({ sess: !!hy.sess, prov: hy.prov, input: hy.input, ph: hy.ph }));
  ok('K3 snapshot reports the provider with a key present but never exposes it', (await snap()).provider.mode === 'remote' && (await snap()).provider.hasKey === true && !JSON.stringify(await snap()).includes(SECRET));

  // fetch stub: captures exactly what would be sent, lets us script responses
  await P.ev(`(() => { window.__fetchLog = []; window.__fetchMode = 'ok'; window.__fetchPayload = { summary: 'Remote coach summary', items: [ { title: 'Slight warm cast', explanation: 'The neutrals lean warm; cooling will balance them.', why: 'Neutral greys should sit near R=G=B.', category: 'color', kind: 'improve', control: 'temp', delta: -14 }, { title: 'Strong leading diagonals', explanation: 'The diagonals carry the eye through the frame.', category: 'composition', kind: 'creative' }, { bad: true } ] }; window.fetch = async (url, opts = {}) => { window.__fetchLog.push({ url: String(url), method: opts.method || 'GET', auth: (opts.headers && opts.headers.Authorization) || '', body: opts.body ? JSON.parse(opts.body) : null }); const m = window.__fetchMode; if (m === 'network') throw new TypeError('Failed to fetch'); if (m === 'http500') return new Response('server error', { status: 500 }); if (m === 'bad') return new Response(JSON.stringify({ hello: 'world' }), { status: 200, headers: { 'Content-Type': 'application/json' } }); return new Response(JSON.stringify(window.__fetchPayload), { status: 200, headers: { 'Content-Type': 'application/json' } }); }; return true; })()`);
  await P.ev(`location.hash = '#/edit/${PIDS.sharp}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'edit view 4');
  await wait(500);
  if (!(await snap()).open) await click('#btn-coach');
  await poll(`window.__joyCoach.snapshot().consentOpen === true`, 10000, 'consent modal');
  const cons = await P.ev(`({ modal: !document.getElementById('modal').hidden, text: document.getElementById('modal').innerText.replace(/\\s+/g, ' '), send: !!document.getElementById('coach-consent-send'), cancel: !!document.getElementById('coach-consent-cancel'), sent: window.__fetchLog.length, status: window.__joyCoach.snapshot().status, consent: window.__joyCoach.snapshot().consentOpen })`);
  ok('K4 before anything is sent the consent dialog names the destination host and the frame being shared', cons.modal && cons.send && cons.cancel && cons.text.includes('coach.example.test') && cons.text.includes('320') && cons.text.includes('213') && cons.sent === 0 && cons.status === 'analyzing' && cons.consent, JSON.stringify({ sent: cons.sent, status: cons.status, text: cons.text.slice(0, 180) }));
  await shot('ac-11-remote-consent');
  await click('#coach-consent-cancel'); await wait(500);
  const canc = await snap();
  ok('K5 cancelling consent sends nothing and never claims an AI ran', canc.status === 'cancelled' && !canc.consentOpen && canc.source === 'local' && canc.items.length === 0 && (await P.ev(`window.__fetchLog.length === 0 && document.getElementById('modal').hidden`)) && await P.ev(`!!document.querySelector('[data-coach="retry"]')`), JSON.stringify({ status: canc.status, items: canc.items.length, sent: await P.ev(`window.__fetchLog.length`) }));
  await click('[data-coach="retry"]');
  await poll(`window.__joyCoach.snapshot().consentOpen === true`, 8000, 'consent modal 2');
  await click('#coach-consent-send');
  await poll(`window.__joyCoach.snapshot().status === 'done' && window.__joyCoach.snapshot().source === 'remote'`, 10000, 'remote done');
  const rm = await snap();
  const rmLog = await P.ev(`window.__fetchLog`);
  const body0 = rmLog[0] ? rmLog[0].body : {};
  ok('K6 confirming sends exactly one request with the bearer key and the reduced JPEG frame', rmLog.length === 1 && rmLog[0].url === 'https://coach.example.test/v1/analyze' && rmLog[0].method === 'POST' && rmLog[0].auth === 'Bearer ' + SECRET && body0.task === 'photo-coach' && typeof body0.image === 'string' && body0.image.startsWith('data:image/jpeg') && body0.width === 320 && body0.height > 100 && typeof body0.filename === 'string' && body0.filename.length > 0, JSON.stringify({ n: rmLog.length, url: rmLog[0]?.url, m: rmLog[0]?.method, auth: !!rmLog[0]?.auth, task: body0.task, img: (body0.image || '').slice(0, 22), w: body0.width, h: body0.height, fn: body0.filename }));
  ok('K7 remote observations are labelled remote, keep only valid entries and show the remote summary', rm.source === 'remote' && rm.runner === 'remote' && rm.items.length === 2 && rm.items[0].remote && rm.items[0].id === 'r0' && rm.items[0].kind === 'improve' && rm.items[0].fields.temp === -14 && rm.items[1].kind === 'creative' && rm.items[1].fields === null && rm.summaryText === 'Remote coach summary' && rm.metrics === null, JSON.stringify(rm.items.map((i) => [i.id, i.kind, i.fields])));
  const rmDom = await P.ev(`({ src: document.querySelector('#coach-summary .coach-src')?.textContent, foot: document.getElementById('coach-foot-note').textContent, r0title: document.querySelector('.coach-item[data-item="r0"] .ci-title')?.textContent, r0why: document.querySelector('.coach-item[data-item="r0"] .ci-why')?.innerText || '', r1btns: [...(document.querySelector('.coach-item[data-item="r1"]')?.querySelectorAll('[data-coach]') || [])].map(x => x.dataset.coach), r1why: document.querySelector('.coach-item[data-item="r1"] .ci-why')?.innerText || '' })`);
  ok('K8 the remote result is rendered as such (remote badge/footer, verbatim text and why)', rmDom.src === await T('coach.source.remote') && rmDom.foot === await T('coach.footRemote') && rmDom.r0title === 'Slight warm cast' && rmDom.r0why.includes('Neutral greys') && rmDom.r1btns.join(',') === 'ack' && rmDom.r1why.length === 0, JSON.stringify(rmDom));
  await shot('ac-12-remote-done');
  await click('[data-coach="review"][data-id="r0"]'); await wait(250);
  const rr = await P.ev(`[...document.querySelectorAll('.ci-review[data-review="r0"] .ci-change')].map(x => x.innerText.replace(/\\s+/g, ' ').trim())`);
  ok('K9 a remote suggestion is translated into a real control diff', rr.some((r) => /temp/i.test(r) && r.includes('→') && r.includes('14')), JSON.stringify(rr));
  await click('[data-coach="apply"][data-id="r0"]');
  await poll(`(() => { const e = JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.sharp)}]; return e && e.temp === -14; })()`, 4000, 'remote temp applied');
  const rAp = await snap();
  ok('K10 applying a remote suggestion edits the real white balance (temp and custom WB mode)', rAp.lastApply?.id === 'r0' && await P.ev(`(() => { const e = JSON.parse(localStorage.getItem('joy.edits.v1')||'{}')[${JSON.stringify(PIDS.sharp)}]; return e.temp === -14 && e.wbMode === 'custom'; })()`), JSON.stringify(rAp.lastApply));
  // the follow-up re-analysis goes through consent again; decline it
  await poll(`window.__joyCoach.snapshot().consentOpen === true || window.__joyCoach.snapshot().status === 'done'`, 8000, 'post-apply reanalysis');
  if ((await snap()).consentOpen) { await click('#coach-consent-cancel'); await wait(400); }
  ok('K11 re-analysis after applying asks for consent again and cancelling sends nothing more', await P.ev(`window.__fetchLog.length === 1`));

  // error paths — never claim an AI ran when it did not
  const retryIfNeeded = async () => { await click('#coach-reanalyze'); await poll(`window.__joyCoach.snapshot().consentOpen === true`, 10000, 'consent again'); await click('#coach-consent-send'); };
  await P.ev(`window.__fetchMode = 'http500'`);
  await retryIfNeeded();
  await poll(`window.__joyCoach.snapshot().status === 'error'`, 8000, 'http error');
  const e500 = await snap();
  const e500Dom = await P.ev(`({ text: document.querySelector('#coach-summary .coach-err p')?.textContent || '', btns: [...document.querySelectorAll('#coach-summary [data-coach]')].map(b => b.dataset.coach), arts: document.querySelectorAll('#coach-list .coach-item').length })`);
  ok('K12 an HTTP failure is reported honestly with the status, a local fallback and a retry', e500.error?.kind === 'remote-http' && e500.error?.status === 500 && e500Dom.text === await T('coach.err.remoteHttp', { status: 500 }) && e500Dom.btns.join(',') === 'run-local,retry' && e500Dom.arts === 0 && await P.ev(`window.__fetchLog.length === 2`), JSON.stringify({ err: e500.error, dom: e500Dom }));
  await shot('ac-13-remote-error');
  await click('#coach-summary [data-coach="run-local"]');
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.status === 'done' && s.source === 'local'; })()`, 12000, 'run local fallback');
  const fb = await snap();
  ok('K13 "Run locally instead" performs the on-device analysis and labels it local', fb.source === 'local' && fb.runner === 'worker' && fb.error === null && fb.items.length >= 1 && fb.items.every((i) => !i.remote) && fb.items.some((i) => i.id === 'centeredSubject' || i.id === 'unevenLight'), JSON.stringify(fb.items.map((i) => i.id)));
  ok('K14 the local fallback is visibly labelled as local', await P.ev(`document.querySelector('#coach-summary .coach-src')?.textContent === ${JSON.stringify(await T('coach.source.local'))}`));
  await P.ev(`window.__fetchMode = 'bad'`);
  await retryIfNeeded();
  await poll(`window.__joyCoach.snapshot().status === 'error'`, 8000, 'bad response error');
  const ebad = await snap();
  const ebadDom = await P.ev(`({ text: document.querySelector('#coach-summary .coach-err p')?.textContent || '', local: !!document.querySelector('#coach-summary [data-coach="run-local"]') })`);
  ok('K15 an invalid remote response is rejected (not rendered as AI output)', ebad.error?.kind === 'remote-bad' && ebadDom.text === await T('coach.err.remoteBad') && ebadDom.local && ebad.items.every((i) => !i.remote), JSON.stringify({ err: ebad.error, items: ebad.items.map((i) => i.id) }));
  await P.ev(`window.__fetchMode = 'network'`);
  await retryIfNeeded();
  await poll(`window.__joyCoach.snapshot().status === 'error'`, 8000, 'network error');
  const enet = await snap();
  ok('K16 a network failure is reported as a network error, not as a result', enet.error?.kind === 'remote-network' && await P.ev(`(document.querySelector('#coach-summary .coach-err p')?.textContent || '') === ${JSON.stringify(await T('coach.err.remoteNetwork', { msg: 'Failed to fetch' }))}`), JSON.stringify(enet.error));

  // key hygiene on screen, missing key, then back to local
  ok('K17 the secret never appears in the DOM', await P.ev(`!document.documentElement.outerHTML.includes(${JSON.stringify(SECRET)}) && !JSON.stringify(localStorage).includes(${JSON.stringify(SECRET)})`));
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(250);
  await click('#set-nav [data-setsec="guidance"]'); await poll(`document.getElementById('guidance-pane')`); await wait(250);
  await click('#set-pane #set-coach-clear'); await wait(350);
  ok('K18 clearing the key removes it from sessionStorage', await P.ev(`sessionStorage.getItem('joy.coach.key') === null && window.__joyCoach.snapshot().provider.hasKey === false`));
  await P.ev(`location.hash = '#/edit/${PIDS.space}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'edit view 5');
  await wait(500);
  await click('#coach-reanalyze'); await wait(500);
  const nokey = await snap();
  const nkDom = await P.ev(`({ text: document.querySelector('#coach-summary .coach-err p')?.textContent || '', local: !!document.querySelector('#coach-summary [data-coach="run-local"]'), modal: document.getElementById('modal').hidden, sent: window.__fetchLog.length })`);
  ok('K19 remote mode without a key reports the missing key and sends nothing (no consent dialog)', nokey.error?.kind === 'remote-key' && nkDom.text === await T('coach.err.remoteKey') && nkDom.local && nkDom.modal && nkDom.sent === 4, JSON.stringify({ err: nokey.error, dom: nkDom }));
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(250);
  await click('#set-nav [data-setsec="guidance"]'); await poll(`document.getElementById('guidance-pane')`); await wait(250);
  await click('#set-pane [data-coach-provider="local"]'); await wait(350);
  const loc = await P.ev(`({ ls: JSON.parse(localStorage.getItem('joy.coach.provider.v1')||'{}'), snap: window.__joyCoach.snapshot().provider })`);
  ok('K20 switching back to Local keeps the endpoint preference but uses on-device analysis', loc.ls.mode === 'local' && loc.snap.mode === 'local' && loc.snap.hasKey === false, JSON.stringify(loc));

  /* ============================ 12. French rendering ============================ */
  await click('#set-nav [data-setsec="workspace"]'); await wait(350);
  await click('#set-pane #set-lang'); await wait(600);
  ok('L1 workspace language switch renders French', await P.ev(`document.documentElement.lang === 'fr'`));
  await click('#set-nav [data-setsec="guidance"]'); await wait(450);
  const frSet = await P.ev(`({ h: document.querySelector('#guidance-pane h4')?.textContent || '', learn: document.querySelector('#set-pane label.switch span')?.textContent || '' })`);
  const frKeys = await P.ev(`import('./js/i18n.js?v=59').then((I) => ({ levelTitle: I.t('guidance.levelTitle'), switching: I.t('guidance.learningSwitch'), en: I.t('guidance.levelTitle', null, 'en') }))`);
  ok('L2 guidance pane renders from the French dictionary', frSet.h === frKeys.levelTitle && frSet.learn === frKeys.switching && frSet.h !== 'Guidance', JSON.stringify(frSet));
  await P.ev(`location.hash = '#/edit/${PIDS.sharp}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'edit view 6');
  await wait(500);
  if (!(await snap()).open) await click('#btn-coach');
  await poll(`(() => { const s = window.__joyCoach.snapshot(); return s.open && s.status === 'done' && s.photoId === ${JSON.stringify(PIDS.sharp)}; })()`, 12000, 'fr coach done');
  const frC = await P.ev(`import('./js/i18n.js?v=59').then((I) => { const s = window.__joyCoach.snapshot(); const art = document.querySelector('#coach-list .coach-item'); const first = art ? s.items.find((i) => i.id === art.dataset.item) : null; return { n: document.querySelectorAll('#coach-list .coach-item').length, title: document.getElementById('coach-title').textContent, tTitle: I.t('coach.title'), re: document.getElementById('coach-reanalyze').textContent, tRe: I.t('coach.reanalyze'), artTitle: art?.querySelector('.ci-title')?.textContent || '', sTitle: first?.title || '', artWhat: art?.querySelector('.ci-what')?.textContent || '', sWhat: first?.what || '', kindL: art?.querySelector('.ci-kind')?.textContent || '', sKind: first ? I.t('coach.kind.' + first.kind) : '', catL: art?.querySelector('.ci-cat')?.textContent || '', sCat: first ? I.t('coach.cat.' + first.category) : '', ctl: art?.querySelector('.ci-ctl')?.textContent || '', sCtl: first && first.controls.length ? I.t('coach.controls', { list: first.controls.map(k => I.t('coach.ctl.' + k)).join(', ') }) : '', sub: document.getElementById('coach-sub').textContent, tSub: I.t('coach.subLocal'), btns: [...(art?.querySelectorAll('button[data-coach]') || [])].map((b) => b.dataset.coach + '|' + b.textContent).join(';'), exp: first ? (first.fields ? ['review|' + I.t('coach.review'), 'dismiss|' + I.t('coach.dismiss')] : ['ack|' + I.t('coach.ack')]) : [] }; })`);
  ok('L3 coach panel and observation text render in French', frC.n >= 1 && frC.title === frC.tTitle && frC.re === frC.tRe && frC.sub === frC.tSub && frC.artTitle === frC.sTitle && frC.artTitle.length > 3 && frC.artWhat === frC.sWhat && frC.kindL === frC.sKind && frC.catL === frC.sCat && frC.ctl === frC.sCtl && frC.exp.length > 0 && frC.exp.every((e) => frC.btns.split(';').includes(e)) && frC.title !== 'AI Photo Coach' && frC.artTitle !== 's', JSON.stringify({ ...frC, ctl: undefined }));
  await shot('ac-14-fr-coach');
  await click('#btn-settings'); await poll(`document.querySelector('#set-nav [data-setsec]')`); await wait(250);
  await click('#set-nav [data-setsec="workspace"]'); await wait(350);
  await click('#set-pane #set-lang'); await wait(550);
  ok('L4 language switches back to English', await P.ev(`document.documentElement.lang === 'en'`));

  /* ============================ 13. Existing profile is not disrupted ============================ */
  const E = await newPage('existing');
  await E.nav(`${BASE}?skipintro=1#/library`);
  await E.ev(`(() => { localStorage.setItem('joy.onboard.v1', JSON.stringify({ done: true, at: 1700000000000 })); localStorage.removeItem('joy.experience.v1'); return true; })()`);
  await E.send('Page.navigate', { url: `${BASE}#/library` }); await wait(2000);
  const ex0 = await E.ev(`({ onboard: document.getElementById('onboard').hidden, tour: document.getElementById('tour').hidden, level: document.documentElement.dataset.level, learn: document.documentElement.dataset.learn, snap: window.__joyAdaptive.snapshot() })`);
  ok('M1 an existing profile that finished onboarding before v59 sees no onboarding or tour and keeps the neutral creator defaults', ex0.onboard && ex0.tour && ex0.level === 'creator' && ex0.learn === '0' && ex0.snap.chosen === false && ex0.snap.learning === false && ex0.snap.tourDone === false, JSON.stringify({ level: ex0.level, learn: ex0.learn, chosen: ex0.snap.chosen }));
  await E.setFiles('#joy-file-input', [`${FIX}/v58_dark.jpg`]);
  await E.poll(`document.querySelectorAll('#lib-grid .card[data-pid]').length >= 1`, 60000, 'existing import');
  await wait(900);
  const ePid = await E.ev(`document.querySelector('#lib-grid .card[data-pid]').dataset.pid`);
  await E.ev(`location.hash = '#/edit/${ePid}'`);
  await E.poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'existing edit');
  await wait(1500);
  const exEd = await E.ev(`({ open: window.__joyCoach.snapshot().open, view: document.getElementById('view-edit').classList.contains('coach-open'), advToggleHidden: document.getElementById('adv-toggle').hidden, advToggleShown: document.getElementById('adv-toggle').offsetWidth > 0, collapsed: document.getElementById('panel-scroll').classList.contains('adv-collapsed'), advVisible: [...document.querySelectorAll('.group[data-adv="1"]')].filter(g => getComputedStyle(g).display !== 'none').length, advTotal: document.querySelectorAll('.group[data-adv="1"]').length, learnNotes: [...document.querySelectorAll('.learn-note')].filter(n => getComputedStyle(n).display !== 'none').length, strip: document.getElementById('guidance-strip').hidden, badge: document.getElementById('coach-count').hidden })`);
  ok('M2 creator default: the Coach never opens by itself and every advanced tool is visible without a reveal step', !exEd.open && !exEd.view && exEd.advToggleHidden && exEd.collapsed === false && exEd.advVisible === exEd.advTotal && exEd.advTotal >= 3 && exEd.learnNotes === 0 && exEd.strip && exEd.badge, JSON.stringify(exEd));
  await E.click('#btn-coach'); await E.poll(`(() => { const s = window.__joyCoach.snapshot(); return s.open && s.photoId === ${JSON.stringify(ePid)} && s.status === 'done'; })()`, 30000, 'existing coach');
  const exC = await E.ev(`({ items: window.__joyCoach.snapshot().items.map(i => [i.id, i.kind]), openWhy: document.querySelectorAll('#coach-list .ci-why.open').length })`);
  ok('M3 the creator opens the Coach on demand; explanations stay folded until asked', exC.items.length >= 1 && exC.items.some((i) => i[1] === 'issue') && exC.openWhy === 0, JSON.stringify(exC));
  await E.click('#coach-close'); await wait(700);
  const exN = await E.ev(`({ nudge: !!document.querySelector('#guidance-strip .gs-nudge'), text: document.querySelector('#guidance-strip .gs-nudge')?.innerText.replace(/\\s+/g, ' ') || '', openBtn: !!document.querySelector('#guidance-strip [data-gs-open-coach]'), tips: document.querySelectorAll('#guidance-strip [data-gs-tip]').length })`);
  ok('M4 creator guidance is contextual: a nudge about detected issues appears once observations exist, no learner tips', exN.nudge && exN.openBtn && exN.tips === 0 && exN.text.length > 10 && exN.text.toLowerCase().includes('issue'), JSON.stringify(exN));
  await E.click('#guidance-strip [data-gs-dismiss-nudge]'); await wait(400);
  ok('M5 dismissing the nudge hides it and suppresses further nudges', await E.ev(`!document.querySelector('#guidance-strip .gs-nudge') && window.__joyAdaptive.snapshot().nudgeSuppressed === true`));
  await E.ev(`location.hash = '#/settings/guidance'`); await E.wait(900);
  await E.click('#guidance-pane [data-level-choice="professional"]'); await E.wait(600);
  await E.click('#set-pane #set-learn'); await E.wait(400);
  await E.ev(`location.hash = '#/edit/${ePid}'`);
  await E.poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 20000, 'existing edit 2');
  await wait(800);
  ok('M6 Professional profile: no auto-coach, no nudge after dismissal, Learning Mode can still be switched on for anyone', await E.ev(`window.__joyAdaptive.snapshot().level === 'professional' && document.documentElement.dataset.level === 'professional' && !window.__joyCoach.snapshot().open && !document.querySelector('#guidance-strip .gs-nudge') && document.getElementById('adv-toggle').hidden === true && document.documentElement.dataset.learn === '1'`));
  ok('M7 existing profile: zero console errors and no external requests', E.errors.length === 0 && E.net.length === 0, JSON.stringify({ errors: E.errors.slice(0, 3), net: E.net.slice(0, 3) }));
  await E.shot('ac-15-existing-creator');
  await E.close();

  ok('N1 main context: zero console errors', P.errors.length === 0, JSON.stringify(P.errors.slice(0, 5)));
  ok('N2 main context: no external network requests (local analysis and stubbed remote only)', P.net.length === 0, JSON.stringify(P.net.slice(0, 5)));
} catch (e) {
  console.log('FATAL', e && (e.stack || e));
  fails.push('fatal');
}
console.log(`\nRESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILED:', fails.join(' | '));
await P.close();
process.exit(fails.length ? 1 : 0);
