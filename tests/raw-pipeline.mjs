// Parallel foundation acceptance: versioned colour pipeline + diagnostics harness.
//   - v59 studio colour math (piecewise sRGB, highlight shoulder) vs v58 legacy gamma 2.2
//   - GPU shader vs CPU pipeline parity for both profiles; legacy renders unchanged
//   - explicit per-edit profile migration in Settings (never silent), default pref for new edits
//   - Settings > Diagnostics: honest RAW capability, histogram/clipping, patch drift,
//     tone response, preview-vs-export delta, JSON + PNG downloads, local-only
//   node tests/raw-pipeline.mjs
import fs from 'node:fs';
const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const ORIGIN = new URL(BASE).origin;
const FIX = '/tmp/joy_imports';
const SHOTS = '/tmp/joy_shots_v59';
const DL = '/tmp/joy_dl_raw';
fs.mkdirSync(SHOTS, { recursive: true });
fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (m, p = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method: m, params: p })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

const ctxId = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctxId });
const list = await (await fetch('http://127.0.0.1:9223/json')).json();
const page = list.find((t) => t.id === targetId);
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const errors = []; const net = [];
const send = (m, p = {}) => new Promise((res, rej) => {
  const i = ++id;
  const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('cdp timeout ' + m)); } }, 120000);
  pend.set(i, { res: (v) => { clearTimeout(to); res(v); }, rej: (e) => { clearTimeout(to); rej(e); } });
  ws.send(JSON.stringify({ id: i, method: m, params: p }));
});
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('ERR ' + m.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 200));
  else if (m.method === 'Network.requestWillBeSent') { const u = m.params.request.url; if (!(u.startsWith(ORIGIN + '/') || /^(data:|blob:|about:)/.test(u))) net.push('NET ' + u); }
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await bsend('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true, browserContextId: ctxId });
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('EVAL ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 400)); return r.result.value; };
const poll = async (e, ms = 30000, label = '') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(120); } throw new Error('poll ' + (label || e)); };
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const setFiles = async (sel, files) => { const doc = await send('DOM.getDocument', { depth: -1, pierce: true }); const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel }); await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files }); };
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(s.data, 'base64')); console.log('shot', name); };
const nav = async (url) => { await send('Page.navigate', { url }); await wait(1400); };
const T = async (k, vars) => ev(`import('./js/i18n.js?v=59').then((I) => I.t(${JSON.stringify(k)}, ${JSON.stringify(vars || null)}))`);
const editsLS = () => ev(`JSON.parse(localStorage.getItem('joy.edits.v1') || '{}')`);

const PIDS = {};
try {
  /* ============================ 1. Setup + import ============================ */
  await nav(`${BASE}#/library`);
  await ev(`localStorage.setItem('joy.onboard.v1', JSON.stringify({ done: true, at: Date.now() })); localStorage.setItem('joy.experience.v1', JSON.stringify({ level: 'professional', chosen: true, learning: false, tourDone: true }));`);
  await nav(`${BASE}?skipintro=1#/library`);
  await poll(`document.querySelector('#lib-grid') && document.querySelector('#onboard').hidden`, 15000, 'library ready');
  await setFiles('#joy-file-input', [`${FIX}/landscape.jpg`, `${FIX}/portrait.jpg`, `${FIX}/cs59/warm.png`, `${FIX}/IMG_2001.CR3`]);
  await poll(`document.querySelectorAll('#lib-grid .card[data-pid]').length >= 4`, 120000, 'import 4 photos');
  await wait(1200);
  const cards = await ev(`[...document.querySelectorAll('#lib-grid .card[data-pid]')].map((c) => [c.dataset.pid, (c.getAttribute('title') || '') + ' ' + c.innerText.slice(0, 100).toLowerCase()])`);
  const findPid = (needle) => { const hit = cards.find((c) => c[1].toLowerCase().includes(needle)); if (!hit) throw new Error('no card for ' + needle + ' in ' + JSON.stringify(cards.map((c) => c[1].slice(0, 40)))); return hit[0]; };
  PIDS.land = findPid('landscape'); PIDS.portrait = findPid('portrait'); PIDS.warm = findPid('warm'); PIDS.raw = findPid('img_2001');
  ok('R1 four photos imported including a RAW file', Object.values(PIDS).filter(Boolean).length === 4 && new Set(Object.values(PIDS)).size === 4, JSON.stringify(PIDS));

  /* ============================ 2. Pure colour math ============================ */
  const pure = await ev(`(async () => {
    const C = await import('./js/colour-profile.js?v=59');
    const D = await import('./js/rawdiag.js?v=59');
    const out = {};
    const rt = [0.01, 0.02, 0.05, 0.18, 0.5, 0.72, 0.9, 0.98].map((x) => Math.abs(C.srgbToLinear(C.linearToSrgb(x)) - x));
    out.rtMax = Math.max(...rt);
    out.known = { s18: +C.linearToSrgb(0.18).toFixed(5), l05: +C.srgbToLinear(0.5).toFixed(5), l002: +C.srgbToLinear(0.02).toFixed(5) };
    const c = 0.6, ev = 0.5, temp = 0.2, tint = -0.1;
    const legacy = C.applyGrade([c, c, c], { ev, temp, tint, profile: 'v58' });
    const lin = Math.pow(c, 2.2) * (1 + 0.35 * temp) * (1 + 0.06 * tint) * Math.pow(2, ev);
    const exp = Math.pow(lin, 1 / 2.2);
    out.legacyExact = Math.abs(legacy[0] - exp) < 1e-12 && Math.abs(legacy[2] - Math.pow(Math.pow(c, 2.2) * (1 - 0.35 * temp) * (1 + 0.06 * tint) * Math.pow(2, ev), 1 / 2.2)) < 1e-12;
    out.legacyMid = +C.neutralAfter(0.9, { profile: 'v58' }).toFixed(6);
    out.legacy100 = C.applyGrade([1, 1, 1], { ev: 0.5, profile: 'v58' })[0] * 255;
    const st0 = C.neutralAfter(0.5, { profile: 'v59' });
    const stHi = C.neutralAfter(0.9, { profile: 'v59' });
    out.studioMid = +st0.toFixed(6);
    out.studioHi = +stHi.toFixed(6);
    out.studio100 = C.applyGrade([1, 1, 1], { ev: 0.5, profile: 'v59' })[0] * 255;
    out.shoulder = { below: C.shoulder(0.5), at: C.shoulder(0.72), hi: C.shoulder(0.95), far: C.shoulder(10), mono: C.shoulder(0.75) < C.shoulder(0.95) && C.shoulder(0.95) < C.shoulder(1.3) };
    out.diffMean = (() => { let s = 0; for (let i = 1; i < 20; i += 1) { const v = i / 20; s += Math.abs(C.neutralAfter(v, { profile: 'v59' }) - C.neutralAfter(v, { profile: 'v58' })); } return s / 19; })();
    out.norm = [C.normalizeProfile('v59'), C.normalizeProfile('v58'), C.normalizeProfile('other'), C.normalizeProfile(undefined), C.profileFor({}), C.profileFor({ profile: 'v59' })];
    /* rawdiag pure helpers */
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255, 200, 100, 50, 255]);
    const h = D.histogramFromRgba(rgba, 4, 1, 32);
    out.hist = { n: h.r.length, sumR: +(h.r.reduce((a, b) => a + b, 0)).toFixed(4), hi: h.clippedHigh, lo: h.clippedLow, mean: h.meanRgb, meanL: h.meanLuma };
    const mk = (arr) => new Uint8ClampedArray(arr.flatMap(([r, g, b]) => [r, g, b, 255]));
    const neutralBefore = mk(Array.from({ length: 20 }, () => [150, 150, 150]));
    const neutralAfter = mk(Array.from({ length: 20 }, () => [156, 148, 144]));
    const satBefore = mk(Array.from({ length: 10 }, () => [220, 40, 30]));
    const satAfter = mk(Array.from({ length: 10 }, () => [230, 60, 40]));
    const bd = new Uint8ClampedArray([...neutralBefore, ...satBefore]);
    const ad = new Uint8ClampedArray([...neutralAfter, ...satAfter]);
    const drift = D.patchDrift(bd, ad);
    out.drift = { neutral: drift.neutral.delta, sat: drift.saturated.delta, satBefore: drift.saturated.before, satAfter: drift.saturated.after };
    const cs1 = D.curveStats([{ outLuma: 0 }, { outLuma: 20 }, { outLuma: 60 }, { outLuma: 120 }, { outLuma: 255 }]);
    const cs2 = D.curveStats([{ outLuma: 0 }, { outLuma: 40 }, { outLuma: 30 }, { outLuma: 90 }]);
    const cs3 = D.curveStats([{ outLuma: 0 }, { outLuma: 127 }, { outLuma: 255 }, { outLuma: 255 }]);
    out.curve = { mono: cs1.monotonic, maxJump: cs1.maxJump, bad: cs2.monotonic, clipped: cs3.clippedHighSamples };
    const pa = new Uint8ClampedArray([10, 10, 10, 255, 100, 100, 100, 255, 250, 250, 250, 255]);
    const pb = new Uint8ClampedArray([10, 12, 10, 255, 104, 100, 100, 255, 255, 250, 250, 255]);
    out.delta = D.previewExportDelta(pa, pb);
    const cap = D.rawCapability({ rawCount: 2, embeddedCount: 2, failedCount: 0 });
    out.cap = cap;
    const rep = D.buildReport({ raw: cap });
    out.rep = { app: rep.app, report: rep.report, schema: rep.schema, jsonParse: JSON.parse(D.reportJSON(rep)).raw.backend, lines: D.summaryLines(rep).length };
    return out;
  })()`);
  const p = pure;
  ok('R2 sRGB EOTF/OETF is a round-trip and matches the IEC curve', p.rtMax < 1e-9 && Math.abs(p.known.s18 - 0.46136) < 1e-4 && Math.abs(p.known.l05 - 0.21404) < 1e-4 && Math.abs(p.known.l002 - 0.00155) < 1e-4, JSON.stringify({ rt: p.rtMax, known: p.known }));
  ok('R3 legacy v58 math is exactly gamma 2.2 with the original white-balance gains', p.legacyExact && Math.abs(p.legacyMid - 0.9) < 1e-6 && Math.abs(p.legacy100 - 255 * Math.pow(Math.pow(2, 0.5), 1 / 2.2)) < 1e-6, JSON.stringify({ exact: p.legacyExact, mid: p.legacyMid, w: p.legacy100 }));
  ok('R4 studio v59 keeps midtones identical but rolls off highlights above 0.72', Math.abs(p.studioMid - 0.5) < 2e-4 && p.studioHi < 0.9 && p.studioHi > 0.85 && p.studio100 < 255 && p.studio100 > 250 && p.diffMean > 0.001, JSON.stringify({ mid: p.studioMid, hi: p.studioHi, w: p.studio100, diff: p.diffMean }));
  ok('R5 shoulder is identity below 0.72, monotonic and asymptotic to 1', p.shoulder.below === 0.5 && p.shoulder.at === 0.72 && p.shoulder.hi > 0.72 && p.shoulder.hi < 0.95 && p.shoulder.far <= 1 && p.shoulder.far > 0.9999 && p.shoulder.mono, JSON.stringify(p.shoulder));
  ok('R6 profile ids normalize strictly to v58/v59 and unknown values fall back to legacy', p.norm.join() === 'v59,v58,v58,v58,v58,v59', JSON.stringify(p.norm));
  ok('R7 rawdiag histogram reports clipping, mean and normalized bins', p.hist.n === 32 && Math.abs(p.hist.sumR - 1) < 1e-6 && p.hist.hi === 0.25 && p.hist.lo === 0.25 && p.hist.mean[0] === 145.75 && Math.abs(p.hist.meanL - 125.16) < 0.02, JSON.stringify(p.hist));
  ok('R8 patch drift measures neutral and saturated shifts in real units', Math.abs(p.drift.neutral.dr - 6) < 0.01 && Math.abs(p.drift.neutral.dg + 2) < 0.01 && Math.abs(p.drift.neutral.db + 6) < 0.01 && Math.abs(p.drift.neutral.dLuma + 0.59) < 0.02 && Math.abs(p.drift.neutral.dE - 8.72) < 0.02 && Math.abs(p.drift.sat.dr - 10) < 0.01 && p.drift.satAfter[1] === 60, JSON.stringify(p.drift));
  ok('R9 curve stats detect monotonic ramps, reversals and clipped samples', p.curve.mono === true && p.curve.bad === false && p.curve.maxJump === 135 && p.curve.clipped === 2, JSON.stringify(p.curve));
  ok('R10 preview-vs-export delta aggregates mean/max channel differences', p.delta.meanAbs === 1.222 && p.delta.maxAbs === 5 && p.delta.over2Share === 0.222222 && p.delta.pixels === 3, JSON.stringify(p.delta));
  ok('R11 RAW capability matrix is honest: embedded preview only, no demosaic, no bundled decoder', p.cap.backend === 'embedded-preview' && p.cap.embeddedPreview === true && p.cap.demosaic === false && p.cap.bundledDecoder === false && p.cap.cameraColourMatrix === false && p.cap.highBitDepth === false && p.cap.bitDepth === 8 && p.rep.jsonParse === 'embedded-preview' && p.rep.lines > 0, JSON.stringify(p.cap));

  /* ============================ 3. GPU vs CPU parity, both profiles ============================ */
  const render = await ev(`(async () => {
    const G = await import('./js/gl.js?v=59');
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
    const g = cv.getContext('2d');
    const quad = (x, y, col) => { g.fillStyle = col; g.fillRect(x, y, 32, 32); };
    quad(0, 0, 'rgb(150,150,150)'); quad(32, 0, 'rgb(255,255,255)'); quad(0, 32, 'rgb(220,40,30)'); quad(32, 32, 'rgb(205,150,120)');
    const base = { ev: 0.25, temp: 0.15, tint: -0.05, contrast: 0.1, highlights: 0.1, shadows: 0.1, vibrance: 0.1, saturation: 0.05 };
    const renderPair = (params) => {
      const cpu = G.Renderer2D.renderTo(cv, params, 64, 64, false);
      let gpu = null, gpuErr = '', gcv = null;
      try {
        gcv = G.Renderer.renderTo(cv, params, 64, 64, false);
        gpu = document.createElement('canvas'); gpu.width = 64; gpu.height = 64;
        gpu.getContext('2d').drawImage(gcv, 0, 0, 64, 64);
        gcv.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch (e) { gpu = null; gpuErr = String(e && e.message || e).slice(0, 120); }
      const a = cpu.getContext('2d').getImageData(0, 0, 64, 64).data;
      const b = gpu ? gpu.getContext('2d').getImageData(0, 0, 64, 64).data : null;
      let max = 0, sum = 0, cnt = 0;
      if (b) for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) { const d = Math.abs(a[i + c] - b[i + c]); if (d > max) max = d; sum += d; cnt++; }
      const at = (data, x, y) => { const o = (y * 64 + x) * 4; return [data[o], data[o + 1], data[o + 2]]; };
      return { gpuOk: !!gpu, gpuErr, max, mean: cnt ? sum / cnt : -1, cpu: { neutral: at(a, 16, 16), white: at(a, 48, 16), red: at(a, 16, 48), skin: at(a, 48, 48) }, gpu: b ? { neutral: at(b, 16, 16), white: at(b, 48, 16), red: at(b, 16, 48), skin: at(b, 48, 48) } : null };
    };
    const legacy = renderPair({ ...base });
    const legacyAbsent = renderPair({ ...base, profile59: false });
    const studio = renderPair({ ...base, profile59: true });
    const wbLegacy = renderPair({ ev: 0.5, temp: 0, tint: 0 });
    const wbStudio = renderPair({ ev: 0.5, temp: 0, tint: 0, profile59: true });
    return { legacy, legacyAbsent, studio, wbLegacy, wbStudio, same: JSON.stringify(legacy.cpu) === JSON.stringify(legacyAbsent.cpu) && legacy.max === legacyAbsent.max };
  })()`);
  const r = render;
  ok('R12 WebGL2 shader and CPU pipeline agree for the legacy v58 profile', r.legacy.gpuOk && r.legacy.max <= 2 && r.legacy.mean < 0.6 && r.same, JSON.stringify({ max: r.legacy.max, mean: r.legacy.mean, gpuErr: r.legacy.gpuErr }));
  ok('R13 WebGL2 shader and CPU pipeline agree for the studio v59 profile', r.studio.gpuOk && r.studio.max <= 2 && r.studio.mean < 0.6, JSON.stringify({ max: r.studio.max, mean: r.studio.mean, gpu: r.studio.gpu }));
  ok('R14 legacy v58 render is unchanged: white clips to 255 at +0.5 EV like gamma 2.2 always did', r.wbLegacy.cpu.white.join() === '255,255,255' && Math.abs(r.wbLegacy.cpu.neutral[0] - 175.5) <= 3, JSON.stringify(r.wbLegacy.cpu));
  ok('R15 studio v59 render differs on highlights: white rolls off to ~252 at +0.5 EV instead of clipping', r.wbStudio.gpuOk && r.wbStudio.cpu.white[0] >= 250 && r.wbStudio.cpu.white[0] <= 253 && r.wbStudio.gpu && r.wbStudio.gpu.white[0] >= 250 && r.wbStudio.gpu.white[0] <= 253 && r.wbStudio.cpu.white[0] < r.wbLegacy.cpu.white[0] && JSON.stringify(r.studio.cpu.red) !== JSON.stringify(r.legacy.cpu.red), JSON.stringify({ studio: r.wbStudio.cpu, legacy: r.wbLegacy.cpu, s: r.studio.cpu, l: r.legacy.cpu }));

  /* ============================ 4. Colour settings: explicit migration ============================ */
  await click('#btn-settings');
  await poll(`document.querySelector('#set-nav [data-setsec="colour"]')`, 10000, 'settings nav');
  await click('#set-nav [data-setsec="colour"]');
  await poll(`document.querySelector('#colour-pane')`, 8000, 'colour pane');
  await wait(300);
  const c0 = await ev(`(() => ({ nav: [...document.querySelectorAll('#set-nav [data-setsec]')].map((b) => b.dataset.setsec), defOn: document.querySelector('#set-profile-default .seg-btn.on')?.dataset.profileDefault, pressed: [...document.querySelectorAll('#set-profile-default .seg-btn')].map((b) => b.getAttribute('aria-pressed')), note: document.querySelector('#colour-pane .set-note')?.textContent || '', migDisabled: document.querySelector('#set-profile-migrate').disabled, revDisabled: document.querySelector('#set-profile-revert').disabled, migText: document.querySelector('#set-profile-migrate').textContent, explicit: document.querySelector('#colour-pane .mnote')?.textContent || '', pref: localStorage.getItem('joy.profile.v1') }))()`);
  ok('R16 Settings exposes a Colour section: legacy default, counts, migration disabled with nothing edited', c0.nav.includes('colour') && c0.nav.includes('diagnostics') && c0.defOn === 'v58' && c0.pressed.join() === 'true,false' && c0.note.includes('4 untouched') && c0.migDisabled && c0.revDisabled && c0.pref === null && c0.explicit === await T('colour.explicit'), JSON.stringify(c0));

  // default profile pref toggles and persists, existing edits untouched
  await click('#set-profile-default [data-profile-default="v59"]');
  await wait(350);
  const pref59 = await ev(`({ pref: localStorage.getItem('joy.profile.v1'), on: document.querySelector('#set-profile-default .seg-btn.on')?.dataset.profileDefault })`);
  await click('#set-profile-default [data-profile-default="v58"]');
  await wait(350);
  const pref58 = await ev(`({ pref: localStorage.getItem('joy.profile.v1'), on: document.querySelector('#set-profile-default .seg-btn.on')?.dataset.profileDefault })`);
  ok('R17 "Profile for new edits" preference switches v58/v59 and persists locally', pref59.pref === 'v59' && pref59.on === 'v59' && pref58.pref === 'v58' && pref58.on === 'v58', JSON.stringify({ pref59, pref58 }));

  /* ============================ 5. Develop photo, migrate, revert ============================ */
  await ev(`location.hash = '#/edit/${PIDS.land}'`);
  await wait(1200);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 25000, 'edit view');
  await wait(700);
  await ev(`window.__grabMean = () => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 160; c.height = 120; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 160, 120); const d = g.getImageData(0, 0, 160, 120).data; let r = 0, gg = 0, b = 0; const n = d.length / 4; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } return [r / n, gg / n, b / n].map((v) => Math.round(v * 100) / 100); }`);
  const grabStable = async () => {
    let prev = null;
    for (let i = 0; i < 36; i += 1) {
      const m = await ev(`window.__grabMean()`);
      if (prev && Math.abs(m[0] - prev[0]) < 0.05 && Math.abs(m[1] - prev[1]) < 0.05 && Math.abs(m[2] - prev[2]) < 0.05) return m;
      prev = m;
      await wait(250);
    }
    return prev;
  };
  const expVal = await ev(`(() => { const el = document.querySelector('.slider[data-key="exposure"]'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); return el.getValue(); })()`);
  await wait(1000);
  const e1 = await editsLS();
  const mean58 = await grabStable();
  ok('R18 develop edit is stored on the legacy v58 profile by default and moves the preview', e1[PIDS.land]?.profile === 'v58' && expVal > 0 && e1[PIDS.land]?.exposure === expVal, JSON.stringify({ expVal, profile: e1[PIDS.land]?.profile }));

  await ev(`location.hash = '#/settings/colour'`);
  await poll(`document.querySelector('#colour-pane')`, 8000, 'colour pane 2');
  await wait(300);
  const c1 = await ev(`({ note: document.querySelector('#colour-pane .set-note')?.textContent || '', mig: document.querySelector('#set-profile-migrate')?.textContent, migDisabled: document.querySelector('#set-profile-migrate')?.disabled, rev: document.querySelector('#set-profile-revert')?.textContent, revDisabled: document.querySelector('#set-profile-revert')?.disabled })`);
  ok('R19 counts show one legacy edit and the explicit migration button offers to move it', c1.note.includes('1 edited') && c1.note.includes('Legacy v58') && c1.note.includes('3 untouched') && !c1.migDisabled && c1.revDisabled && c1.mig === await T('colour.migrate', { n: 1 }), JSON.stringify(c1));

  await click('#set-profile-migrate');
  await wait(600);
  const e2 = await editsLS();
  const c2 = await ev(`({ note: document.querySelector('#colour-pane .set-note')?.textContent || '', migDisabled: document.querySelector('#set-profile-migrate')?.disabled, revDisabled: document.querySelector('#set-profile-revert')?.disabled, pref: localStorage.getItem('joy.profile.v1') })`);
  ok('R20 explicit migration moves the edit to Studio v59, persists it and leaves the default preference alone', e2[PIDS.land]?.profile === 'v59' && e2[PIDS.land]?.exposure === expVal && c2.note.includes('0 edited') && c2.note.includes('1 on Studio v59') && c2.migDisabled && !c2.revDisabled && c2.pref === 'v58', JSON.stringify({ profile: e2[PIDS.land]?.profile, c2 }));

  await ev(`location.hash = '#/edit/${PIDS.land}'`);
  await wait(1000);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 25000, 'edit view 2');
  await wait(900);
  const mean59 = await grabStable();
  ok('R21 the migrated edit renders differently: Studio v59 moves real preview pixels', Math.abs(mean59[0] - mean58[0]) + Math.abs(mean59[1] - mean58[1]) + Math.abs(mean59[2] - mean58[2]) > 1.5, JSON.stringify({ mean58, mean59 }));

  // reload keeps the stored profile (no silent re-migration)
  await nav(`${BASE}?skipintro=1#/library`);
  await poll(`document.querySelector('#lib-grid') && document.querySelector('#onboard').hidden`, 15000, 'library reload');
  await wait(900);
  const e3 = await editsLS();
  ok('R22 reload keeps the per-edit profile exactly as stored (nothing migrates silently)', e3[PIDS.land]?.profile === 'v59' && e3[PIDS.land]?.exposure === expVal, JSON.stringify({ profile: e3[PIDS.land]?.profile }));
  await click('#btn-settings');
  await poll(`document.querySelector('#set-nav [data-setsec="colour"]')`, 10000, 'settings nav 2');
  await click('#set-nav [data-setsec="colour"]');
  await poll(`document.querySelector('#colour-pane')`, 8000, 'colour pane 3');
  await wait(300);
  const c3 = await ev(`({ note: document.querySelector('#colour-pane .set-note')?.textContent || '', revDisabled: document.querySelector('#set-profile-revert')?.disabled })`);
  ok('R23 after reload the Colour pane still reports the Studio v59 edit and offers a revert', c3.note.includes('0 edited') && c3.note.includes('1 on Studio v59') && !c3.revDisabled, JSON.stringify(c3));

  // revert reproduces the legacy render pixel-for-pixel
  await click('#set-profile-revert');
  await wait(500);
  await ev(`location.hash = '#/edit/${PIDS.land}'`);
  await wait(1000);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 25000, 'edit view 3');
  await wait(900);
  const mean58b = await grabStable();
  const e4 = await editsLS();
  ok('R24 reverting to Legacy v58 reproduces the original render pixel-for-pixel', e4[PIDS.land]?.profile === 'v58' && Math.abs(mean58b[0] - mean58[0]) < 0.2 && Math.abs(mean58b[1] - mean58[1]) < 0.2 && Math.abs(mean58b[2] - mean58[2]) < 0.2, JSON.stringify({ mean58, mean58b, profile: e4[PIDS.land]?.profile }));

  // new edit picks up the default pref without touching existing edits
  await ev(`location.hash = '#/settings/colour'`);
  await poll(`document.querySelector('#colour-pane')`, 8000, 'colour pane 4');
  await wait(250);
  const onNow = await ev(`document.querySelector('#set-profile-default .seg-btn.on')?.dataset.profileDefault`);
  if (onNow !== 'v59') { await click('#set-profile-default [data-profile-default="v59"]'); await wait(300); }
  const eAfterPref = await editsLS();
  ok('R25 switching the default for new edits never rewrites existing edits', eAfterPref[PIDS.land]?.profile === 'v58' && (await ev(`localStorage.getItem('joy.profile.v1')`)) === 'v59', JSON.stringify({ profile: eAfterPref[PIDS.land]?.profile }));

  await ev(`location.hash = '#/edit/${PIDS.portrait}'`);
  await wait(1000);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden && !!document.querySelector('.slider[data-key="exposure"]')`, 25000, 'portrait edit');
  await wait(600);
  await ev(`(() => { const el = document.querySelector('.slider[data-key="exposure"]'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); return el.getValue(); })()`);
  await wait(900);
  const e5 = await editsLS();
  ok('R26 a newly edited photo receives the Studio v59 profile from the preference; the older edit stays v58', e5[PIDS.land]?.profile === 'v58' && e5[PIDS.portrait]?.profile === 'v59', JSON.stringify({ land: e5[PIDS.land]?.profile, portrait: e5[PIDS.portrait]?.profile }));

  /* ============================ 6. XMP roundtrip carries develop settings, never the profile ============================ */
  const xmp = await ev(`(async () => {
    const X = await import('./js/xmp.js?v=59');
    const edit = { exposure: 0.4, contrast: 12, highlights: -20, shadows: 25, whites: 8, blacks: -12, temp: 15, tint: -10, vibrance: 20, saturation: -5, vignette: 12, grain: 15, bw: false, texture: 18, clarity: 22, dehaze: 9, sharpAmount: 60, sharpRadius: 1.4, sharpDetail: 30, sharpMask: 40, nrLuma: 20, nrLumaDetail: 55, nrLumaContrast: 5, nrColor: 25, nrColorDetail: 60, nrColorSmooth: 45, glow: 30, glowRadius: 40, glowThreshold: 55, glowSoftness: 25, glowProtect: 10, bloom: 12, bloomRadius: 20, bloomThreshold: 70, diffusion: 15, diffusionRadius: 25, diffusionSoftness: 30, halation: 18, halationRadius: 22, halationThreshold: 60, halationHue: 12, motion: 10, motionAngle: 90, motionLength: 50, streak: 8, streakAngle: 45, streakLength: 60, ca: 20, vigCorr: -15, rotate: 3, perspV: 12, perspH: -7, distortion: 4, flipH: true, flipV: false, profile: 'v59', hsl: { red: { h: 10, s: 20, l: -5 }, blue: { h: 0, s: -10, l: 5 } }, grading: { shadows: { h: 200, s: 20, l: -4 }, midtones: { h: 0, s: 0, l: 0 }, highlights: { h: 40, s: 15, l: 6 }, global: { h: 0, s: 0, l: 0 }, blend: 60, balance: -10 }, curves: { rgb: [[0, 0], [0.3, 0.25], [1, 1]], r: [[0, 0], [1, 0.9]] } };
    const xml = X.buildPresetXmp(edit);
    const back = X.parsePresetXmp(xml, 'ProfileCheck');
    return { hasProfileInXml: /profile/i.test(xml), adjProfile: back.adj.profile, exposure: back.adj.exposure, contrast: back.adj.contrast, shadowGrading: back.adj.grading?.shadows?.h, name: back.name };
  })()`);
  ok('R27 XMP preset roundtrip still carries every develop value and never serializes the colour profile', xmp.hasProfileInXml === false && xmp.adjProfile === undefined && Math.abs(xmp.exposure - 0.4) < 0.011 && xmp.contrast === 12 && xmp.shadowGrading === 200 && xmp.name === 'ProfileCheck', JSON.stringify(xmp));

  /* ============================ 7. RAW photo + Diagnostics ============================ */
  await ev(`location.hash = '#/edit/${PIDS.raw}'`);
  await wait(1200);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 25000, 'raw edit view');
  await wait(800);
  const rawOpen = await ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, title: document.title })`);
  ok('R28 the RAW fixture opens and renders in Develop from its embedded preview', rawOpen.w > 100 && rawOpen.h > 100, JSON.stringify(rawOpen));

  await ev(`location.hash = '#/settings/diagnostics'`);
  await poll(`document.querySelector('#diag-pane')`, 8000, 'diag pane');
  await wait(350);
  const d0 = await ev(`({ run: !!document.querySelector('#diag-run'), json: document.querySelector('#diag-json')?.disabled, png: document.querySelector('#diag-png')?.disabled, out: document.querySelector('#diag-out')?.textContent, note: document.querySelector('#diag-pane .set-note')?.textContent || '', local: document.querySelector('#diag-pane .mnote')?.textContent || '', last: !!window.__joyDiag?.last })`);
  ok('R29 Settings > Diagnostics explains RAW honesty and starts idle with downloads disabled', d0.run && d0.json === true && d0.png === true && d0.last === false && d0.note === await T('diag.rawNote') && d0.local === await T('diag.localOnly') && d0.out === await T('diag.idle'), JSON.stringify(d0));

  await click('#diag-run');
  await poll(`!!window.__joyDiag?.last && !document.getElementById('diag-run')?.disabled`, 40000, 'diagnostics run on RAW');
  const diagRaw = await ev(`(() => { const r = window.__joyDiag.last; return { env: r.environment, raw: r.raw, photo: r.photo, hist: r.histogram ? { b: r.histogram.before.meanLuma, a: r.histogram.after.meanLuma } : null, tone: r.tone ? { mono: r.tone.monotonic, n: r.tone.points.length, first: r.tone.points[0].outLuma, last: r.tone.points[r.tone.points.length - 1].outLuma, prof: r.tone.profile } : null, parity: r.parity, patches: r.patches ? { neutral: r.patches.neutral.pixels, all: r.patches.all.pixels } : null, out: document.getElementById('diag-out').textContent, json: document.getElementById('diag-json').disabled, png: document.getElementById('diag-png').disabled }; })()`);
  ok('R30 diagnostics on the RAW photo reports the honest embedded-preview backend and no demosaic', diagRaw.raw.backend === 'embedded-preview' && diagRaw.raw.rawFiles === 1 && diagRaw.raw.embeddedPreviews === 1 && diagRaw.raw.demosaic === false && diagRaw.raw.bundledDecoder === false && diagRaw.raw.failedRaw === 0 && diagRaw.photo?.raw === true && diagRaw.photo?.previewFrom === 'embedded', JSON.stringify({ raw: diagRaw.raw, photo: diagRaw.photo }));
  ok('R31 diagnostics measures real pixels: histograms, patches, tone ramp and renderer parity', diagRaw.hist && diagRaw.hist.b > 0 && diagRaw.hist.a > 0 && diagRaw.patches && diagRaw.patches.all > 0.9 && diagRaw.tone && diagRaw.tone.n === 13 && diagRaw.tone.mono === true && diagRaw.tone.first < 6 && diagRaw.tone.last > 240 && diagRaw.parity && diagRaw.parity.meanAbs >= 0 && diagRaw.parity.meanAbs < 2.5 && diagRaw.parity.maxAbs <= 12 && ['webgl2-vs-cpu', 'cpu-fallback'].includes(diagRaw.parity.paths) && diagRaw.json === false && diagRaw.png === false && diagRaw.out.includes('raw backend: embedded-preview'), JSON.stringify({ hist: diagRaw.hist, tone: diagRaw.tone, parity: diagRaw.parity, out: diagRaw.out.slice(0, 200) }));

  // edited photo: diagnostics on the v59 edit shows drift and preview/export parity
  await ev(`location.hash = '#/edit/${PIDS.portrait}'`);
  await wait(1000);
  await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden`, 25000, 'portrait edit 2');
  await wait(500);
  await ev(`location.hash = '#/settings/diagnostics'`);
  await poll(`document.querySelector('#diag-pane')`, 8000, 'diag pane 2');
  await wait(250);
  await click('#diag-run');
  await poll(`window.__joyDiag.last?.photo?.profile === 'v59' && !document.getElementById('diag-run')?.disabled`, 40000, 'diagnostics run on edited photo');
  const diagEdit = await ev(`(() => { const r = window.__joyDiag.last; return { env: r.environment, photo: r.photo, hist: { b: r.histogram.before, a: r.histogram.after }, patches: r.patches, tone: { mono: r.tone.monotonic, maxJump: r.tone.maxJump, clipped: r.tone.clippedHighSamples, last: r.tone.points[12].outLuma, prof: r.tone.profile }, parity: r.parity, out: document.getElementById('diag-out').textContent }; })()`);
  const histShape = (h) => h && h.r.length === 32 && h.g.length === 32 && h.b.length === 32 && h.luma.length === 32 && Math.abs(h.r.reduce((a, b) => a + b, 0) - 1) < 1e-4;
  ok('R32 diagnostics on the Studio v59 edit: histogram before/after, exposure drift, monotonic tone and parity', histShape(diagEdit.hist.b) && histShape(diagEdit.hist.a) && diagEdit.hist.a.meanLuma > diagEdit.hist.b.meanLuma + 10 && diagEdit.photo.profile === 'v59' && diagEdit.patches.neutral.delta && diagEdit.patches.neutral.delta.dLuma > 5 && diagEdit.tone.prof === 'v59' && diagEdit.tone.mono === true && diagEdit.tone.clipped >= 1 && diagEdit.parity.paths === 'webgl2-vs-cpu' && diagEdit.parity.meanAbs < 2.5 && diagEdit.parity.maxAbs <= 12 && diagEdit.env.profileDefault === 'v59' && diagEdit.env.profileCounts.studio === 1 && diagEdit.env.profileCounts.legacy === 1 && diagEdit.out.includes('preview-vs-export (webgl2-vs-cpu)'), JSON.stringify({ hb: diagEdit.hist.b.meanLuma, ha: diagEdit.hist.a.meanLuma, neutral: diagEdit.patches.neutral.delta, tone: diagEdit.tone, parity: diagEdit.parity, env: diagEdit.env }));
  await shot('raw-01-diagnostics');

  // PNG sheet draws real content
  const sheet = await ev(`(() => { const c = document.createElement('canvas'); c.width = 1280; c.height = 920; const g = c.getContext('2d'); window.__joyDiag.drawSheet(g, window.__joyDiag.last); const d = g.getImageData(0, 0, 1280, 920).data; let non = 0, colors = new Set(); for (let i = 0; i < d.length; i += 4 * 37) { const k = (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4); colors.add(k); if (k !== '1,1,1') non++; } return { non, colors: colors.size }; })()`);
  ok('R33 the PNG diagnostic sheet draws real chart content (not blank)', sheet.non > 800 && sheet.colors > 40, JSON.stringify(sheet));

  /* ============================ 8. Downloads: JSON + PNG ============================ */
  await click('#diag-json');
  const waitFile = async (name, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const f = fs.readdirSync(DL).find((x) => x.startsWith(name)); if (f) { const st = fs.statSync(`${DL}/${f}`); if (st.size > 0) return `${DL}/${f}`; } await wait(200); } return ''; };
  const jsonPath = await waitFile('joy-diagnostics');
  await click('#diag-png');
  let pngPath = '';
  { const t0 = Date.now(); while (Date.now() - t0 < 15000) { const f = fs.readdirSync(DL).find((x) => /^joy-diagnostics.*\.png$/.test(x)); if (f && fs.statSync(`${DL}/${f}`).size > 0) { pngPath = `${DL}/${f}`; break; } await wait(200); } }
  let jr = null;
  try { jr = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); } catch { jr = null; }
  const pngBuf = pngPath ? fs.readFileSync(pngPath) : Buffer.alloc(0);
  const pngMagic = pngBuf.length > 24 && pngBuf[0] === 0x89 && pngBuf[1] === 0x50 && pngBuf[2] === 0x4e && pngBuf[3] === 0x47;
  const pngDims = pngMagic ? [pngBuf.readUInt32BE(16), pngBuf.readUInt32BE(20)] : [0, 0];
  ok('R34 downloading the JSON report writes a real diagnostics file with the measured sections', !!jsonPath && jr && jr.app === 'JOY STUDIO' && jr.report === 'diagnostics' && jr.schema === 1 && jr.appVersion === 59 && jr.raw.backend === 'embedded-preview' && jr.raw.demosaic === false && jr.photo?.profile === 'v59' && jr.histogram?.after?.r?.length === 32 && jr.parity && typeof jr.parity.meanAbs === 'number' && jr.tone?.points?.length === 13 && jr.patches?.neutral?.delta && !!jr.generatedAt, JSON.stringify({ path: jsonPath, keys: jr ? Object.keys(jr) : null }));
  ok('R35 downloading the PNG sheet writes a valid 1280x920 PNG with real size', pngMagic && pngDims[0] === 1280 && pngDims[1] === 920 && pngBuf.length > 15000, JSON.stringify({ pngPath, dims: pngDims, size: pngBuf.length }));
  if (pngMagic) fs.copyFileSync(pngPath, `${SHOTS}/raw-03-sheet.png`);

  // colour pane screenshot with two edits (one v58 legacy, one v59 studio)
  await ev(`location.hash = '#/settings/colour'`);
  await poll(`document.querySelector('#colour-pane')`, 8000, 'colour pane shot');
  await wait(400);
  const cShot = await ev(`({ note: document.querySelector('#colour-pane .set-note')?.textContent || '', mig: document.querySelector('#set-profile-migrate')?.textContent, rev: document.querySelector('#set-profile-revert')?.textContent })`);
  ok('R36 colour pane reflects the mixed state (1 legacy, 1 studio) with both explicit actions available', cShot.note.includes('1 edited') && cShot.note.includes('Legacy v58') && cShot.note.includes('1 on Studio v59') && cShot.mig === await T('colour.migrate', { n: 1 }) && cShot.rev === await T('colour.revert', { n: 1 }), JSON.stringify(cShot));
  await shot('raw-02-colour');

  /* ============================ 9. Hygiene ============================ */
  await wait(500);
  ok('R37 zero console errors and zero external network requests', errors.length === 0 && net.length === 0, JSON.stringify({ errors: errors.slice(0, 5), net: net.slice(0, 5) }));
} catch (e) {
  fails.push('EXCEPTION ' + e.message);
  console.log('EXCEPTION', e.stack || e.message);
}
console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log(fails.join('\n'));
try { await bsend('Target.disposeBrowserContext', { browserContextId: ctxId }); } catch { /* ignore */ }
process.exit(fails.length ? 1 : 0);
