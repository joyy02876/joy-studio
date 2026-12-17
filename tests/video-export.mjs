// Phase 3 acceptance: Before & After Video Generator extension.
//   - transitions: wipe sweep / split screen / cross-fade, speed, direction (pure pixel probes)
//   - resolution tiers 1080p/720p and frame math per aspect (even dims, no stretch)
//   - JOY wordmark watermark, preset caption, live preview canvas (play/pause/scrub, real frames)
//   - sequence source (filmstrip multi-selection) split into equal clips
//   - real MP4 + WebM output decodable by <video>, honest no-codec path, cancel path
//   node tests/video-export.mjs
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
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('EVAL ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 400)); return r.result.value; };
const poll = async (e, ms = 30000, label = '') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(120); } throw new Error('poll ' + (label || e)); };
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const setFiles = async (sel, files) => { const doc = await send('DOM.getDocument', { depth: -1, pierce: true }); const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel }); await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files }); };
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(s.data, 'base64')); console.log('shot', name); };
const nav = async (url) => { await send('Page.navigate', { url }); await wait(1400); };
const T = async (k, vars) => ev(`import('./js/i18n.js?v=59').then((I) => I.t(${JSON.stringify(k)}, ${JSON.stringify(vars || null)}))`);
const setSel = (sel, v) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const prev = () => ev(`window.__joyVideo?.ctl ? window.__joyVideo.ctl.preview : null`);
const waitPrev = (pred, ms = 30000) => poll(`(() => { const c = window.__joyVideo?.ctl; if (!c) return false; const p = c.preview; return (${pred}) ? p : false; })()`, ms, 'preview ' + pred);

const PIDS = {};
try {
  /* ============================ 1. Setup + import ============================ */
  await nav(`${BASE}#/library`);
  await ev(`localStorage.setItem('joy.onboard.v1', JSON.stringify({ done: true, at: Date.now() })); localStorage.setItem('joy.experience.v1', JSON.stringify({ level: 'professional', chosen: true, learning: false, tourDone: true }));`);
  await nav(`${BASE}?skipintro=1#/library`);
  await poll(`document.querySelector('#lib-grid') && !window.__joyCoach?.snapshot().open && document.querySelector('#onboard').hidden`, 15000, 'library ready');
  await setFiles('#joy-file-input', [`${FIX}/landscape.jpg`, `${FIX}/portrait.jpg`, `${FIX}/cs59/warm.png`]);
  await poll(`document.querySelectorAll('#lib-grid .card[data-pid]').length >= 3`, 120000, 'import 3 photos');
  await wait(1200);
  const cards = await ev(`[...document.querySelectorAll('#lib-grid .card[data-pid]')].map((c) => [c.dataset.pid, (c.getAttribute('title') || '') + ' ' + c.innerText.slice(0, 80).toLowerCase()])`);
  const findPid = (needle) => { const hit = cards.find((c) => c[1].toLowerCase().includes(needle)); if (!hit) throw new Error('no card for ' + needle); return hit[0]; };
  PIDS.land = findPid('landscape'); PIDS.portrait = findPid('portrait'); PIDS.warm = findPid('warm');
  ok('V1 three photos imported for video tests', Object.values(PIDS).filter(Boolean).length === 3 && new Set(Object.values(PIDS)).size === 3, JSON.stringify(PIDS));

  /* ============================ 2. Pure drawing + math probes ============================ */
  const probe = await ev(`(() => {
    const V = window.__joyVideo;
    const mk = (w, h, r, g, b) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')'; x.fillRect(0, 0, w, h); return c; };
    const red = mk(400, 200, 220, 20, 20);
    const blue = mk(400, 200, 20, 40, 220);
    const cv = document.createElement('canvas'); cv.width = 400; cv.height = 200;
    const g = cv.getContext('2d');
    const px = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3);
    const draw = (style, p, vertical, o) => { g.clearRect(0, 0, 400, 200); V.drawBAFrame(g, red, blue, 400, 200, p, vertical, 'B', 'A', Object.assign({ style }, o || {})); };
    const out = {};
    draw('wipe', 0.25, false); out.wipeH = { l: px(60, 70), r: px(340, 70) };
    draw('wipe', 0.25, true); out.wipeV = { t: px(300, 40), b: px(300, 170) };
    draw('wipe', 0, false); out.wipeFull = px(100, 150);
    draw('wipe', 1, false); out.wipeStart = px(100, 150);
    draw('split', 0.5, false); out.splitH = { l: px(100, 120), r: px(300, 120), div: px(200, 160) };
    draw('split', 0.5, true); out.splitV = { t: px(100, 60), b: px(100, 150), div: px(300, 100) };
    draw('fade', 0, false); out.fade0 = px(100, 150);
    draw('fade', 1, false); out.fade1 = px(100, 150);
    draw('fade', 0.5, false); out.fadeMid = px(100, 150);
    out.wipeAt = {
      start: V.wipeAt(0, 1), end: V.wipeAt(1, 1),
      mid: V.wipeAt(0.5, 1, 'normal'),
      n40: +V.wipeAt(0.4, 1, 'normal').toFixed(4), s40: +V.wipeAt(0.4, 1, 'slow').toFixed(4), f40: +V.wipeAt(0.4, 1, 'fast').toFixed(4),
      fHold: V.wipeAt(0.05, 1, 'fast'), f26: +V.wipeAt(0.26, 1, 'fast').toFixed(4), sEnd: +V.wipeAt(1, 1, 'slow').toFixed(4), sMid: V.wipeAt(0.5, 1, 'slow'),
    };
    out.dims = {
      a169: V.videoDims('16:9', '1080', 3000, 2000), a916: V.videoDims('9:16', '1080', 3000, 2000),
      b169: V.videoDims('16:9', '720', 3000, 2000), b916: V.videoDims('9:16', '720', 3000, 2000),
      b45: V.videoDims('4:5', '720', 3000, 2000), b11: V.videoDims('1:1', '720', 3000, 2000),
      origBig: V.videoDims('orig', '720', 3000, 2000), origSmall: V.videoDims('orig', '720', 640, 480), origOdd: V.videoDims('orig', '1080', 1001, 667),
    };
    const oc = document.createElement('canvas'); oc.width = 640; oc.height = 360;
    const og = oc.getContext('2d');
    const count = (x0, y0, x1, y1) => { const d = og.getImageData(x0, y0, x1 - x0, y1 - y0).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 128) + Math.abs(d[i + 1] - 128) + Math.abs(d[i + 2] - 128) > 18) n++; return n; };
    og.fillStyle = 'rgb(128,128,128)'; og.fillRect(0, 0, 640, 360); V.drawVideoOverlays(og, 640, 360, null, '');
    out.ovNone = { br: count(440, 240, 640, 360), bl: count(0, 290, 200, 360) };
    og.fillStyle = 'rgb(128,128,128)'; og.fillRect(0, 0, 640, 360); V.drawVideoOverlays(og, 640, 360, 'joy', '');
    out.ovJoy = { br: count(440, 240, 640, 360), bl: count(0, 290, 200, 360) };
    og.fillStyle = 'rgb(128,128,128)'; og.fillRect(0, 0, 640, 360); V.drawVideoOverlays(og, 640, 360, null, 'Golden hour');
    out.ovPreset = { br: count(440, 240, 640, 360), bl: count(0, 290, 200, 360) };
    return out;
  })()`);
  const isRed = (c) => c[0] > 170 && c[2] < 70;
  const isBlue = (c) => c[2] > 170 && c[0] < 70;
  const isWhite = (c) => c[0] > 170 && c[1] > 170 && c[2] > 170;
  ok('V2 wipe style splits before (left) and after (right) horizontally', isRed(probe.wipeH.l) && isBlue(probe.wipeH.r) && isWhite(probe.wipeStart) === false && isRed(probe.wipeStart) && isBlue(probe.wipeFull), JSON.stringify(probe.wipeH));
  ok('V3 wipe vertical direction splits top/bottom and p=1 is fully before, p=0 fully after', isRed(probe.wipeV.t) && isBlue(probe.wipeV.b) && isRed(probe.wipeStart) && isBlue(probe.wipeFull), JSON.stringify({ wipeV: probe.wipeV, full: probe.wipeFull, start: probe.wipeStart }));
  ok('V4 split screen shows cover-fit before on one half, after on the other and a bright divider', isRed(probe.splitH.l) && isBlue(probe.splitH.r) && isWhite(probe.splitH.div) && isRed(probe.splitV.t) && isBlue(probe.splitV.b) && isWhite(probe.splitV.div), JSON.stringify(probe.splitH));
  ok('V5 cross-fade blends before and after by progress (p=0 after, p=1 before, p=0.5 mix)', isBlue(probe.fade0) && isRed(probe.fade1) && probe.fadeMid[0] > 90 && probe.fadeMid[0] < 160 && probe.fadeMid[2] > 90 && probe.fadeMid[2] < 160, JSON.stringify(probe.fadeMid));
  const wa = probe.wipeAt;
  ok('V6 wipe loop starts and ends on before, holds after mid-cycle, speed changes the sweep curve', wa.start === 1 && wa.end === 1 && wa.mid === 0 && Math.abs(wa.n40 - 0.2857) < 0.002 && Math.abs(wa.s40 - 0.2381) < 0.002 && Math.abs(wa.f40 - 0.3846) < 0.002 && wa.fHold === 1 && Math.abs(wa.f26 - 0.9231) < 0.002 && Math.abs(wa.sEnd - 1) < 1e-6 && wa.sMid === 0, JSON.stringify(wa));
  const dm = probe.dims;
  ok('V7 resolution tiers and aspect math: 1080p/720p fixed frames, original aspect never upscales, dims stay even', dm.a169.join() === '1920,1080' && dm.a916.join() === '1080,1920' && dm.b169.join() === '1280,720' && dm.b916.join() === '720,1280' && dm.b45.join() === '720,900' && dm.b11.join() === '720,720' && dm.origBig.join() === '720,480' && dm.origSmall.join() === '640,480' && dm.origOdd[0] % 2 === 0 && dm.origOdd[1] % 2 === 0 && Math.abs(dm.origOdd[0] - 1001) <= 1 && Math.abs(dm.origOdd[1] - 667) <= 1, JSON.stringify(dm));
  ok('V8 JOY wordmark watermark draws real pixels bottom-right; preset caption draws bottom-left; none draws nothing', probe.ovNone.br === 0 && probe.ovNone.bl === 0 && probe.ovJoy.br > 60 && probe.ovJoy.bl === 0 && probe.ovPreset.bl > 30 && probe.ovPreset.br === 0, JSON.stringify({ none: probe.ovNone, joy: probe.ovJoy, preset: probe.ovPreset }));

  /* ============================ 3. Develop + live preview ============================ */
  await ev(`location.hash = '#/edit/${PIDS.land}'`);
  await poll(`location.hash.startsWith('#/edit') && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100 && !document.getElementById('view-edit').hidden && document.querySelectorAll('#filmstrip .strip-item').length === 3`, 25000, 'edit view');
  await wait(600);
  await ev(`(() => { const el = document.querySelector('.slider[data-key="exposure"]'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); return el.getValue(); })()`);
  await wait(900);

  await click('#btn-export-video');
  await poll(`!!document.querySelector('#v-preview') && !!window.__joyVideo.ctl`, 20000, 'video dialog');
  const p0 = await waitPrev(`p.ready`);
  const dom0 = await ev(`({ style: document.querySelector('#v-style').value, speed: document.querySelector('#v-speed').value, res: document.querySelector('#v-res').value, wm: document.querySelector('#v-wm-mode').value, src: [...document.querySelectorAll('#v-source option')].map((o) => o.value), styles: [...document.querySelectorAll('#v-style option')].map((o) => o.value), speeds: [...document.querySelectorAll('#v-speed option')].map((o) => o.value), hasCanvas: !!document.querySelector('#v-preview'), info: document.querySelector('#v-prev-info').textContent, play: document.querySelector('#v-play').textContent, scrub: !!document.querySelector('#v-scrub') })`);
  ok('V9 video dialog exposes style, speed, resolution, watermark mode, source, play/scrub and a live preview canvas', dom0.style === 'wipe' && dom0.speed === 'normal' && dom0.res === '1080' && dom0.wm === 'none' && dom0.src.join() === 'current' && dom0.styles.join() === 'wipe,split,fade' && dom0.speeds.join() === 'slow,normal,fast' && dom0.hasCanvas && dom0.scrub && dom0.play === await T('video.pause'), JSON.stringify(dom0));
  ok('V10 preview renders real frames: 16:9 preview canvas, 1920x1080 output info, animation running', p0.style === 'wipe' && p0.outW === 1920 && p0.outH === 1080 && p0.w === 360 && Math.abs(p0.w / p0.h - 16 / 9) < 0.02 && p0.playing === true && dom0.info === await T('video.previewInfo', { w: 1920, h: 1080 }), JSON.stringify(p0));
  await shot('video-01-dialog');

  await click('#v-play');
  await wait(180);
  const paused = await ev(`({ p: window.__joyVideo.ctl.preview, label: document.querySelector('#v-play').textContent })`);
  ok('V11 pause stops the preview loop and flips the button to Play', paused.p.playing === false && paused.label === await T('video.play'), JSON.stringify({ playing: paused.p.playing, label: paused.label }));
  const samp = async (t, x, y) => ev(`(() => { window.__joyVideo.ctl.at(${t}); return window.__joyVideo.ctl.sample(${x}, ${y}); })()`);
  const s0 = await samp(0, 180, 150);
  const sMid = await samp(2.5, 180, 150);
  const lum = (c) => c[0] + c[1] + c[2];
  ok('V12 scrubbing the preview changes real pixels: start shows Before, half-cycle shows After (brighter with +EV)', lum(sMid) - lum(s0) > 45, JSON.stringify({ s0, sMid }));

  await setSel('#v-style', 'split');
  const ps = await waitPrev(`p.ready && p.style === 'split'`);
  await ev(`window.__joyVideo.ctl.at(0)`);
  const sp = await ev(`({ l: window.__joyVideo.ctl.sample(80, 150), r: window.__joyVideo.ctl.sample(280, 150) })`);
  ok('V13 split screen preview: left half Before (darker), right half After (brighter) on the real photo', ps.style === 'split' && ps.w === 360 && lum(sp.r) - lum(sp.l) > 45, JSON.stringify({ ps: ps.style, sp }));
  await shot('video-02-split-preview');

  await setSel('#v-style', 'fade');
  await waitPrev(`p.ready && p.style === 'fade'`);
  const f0 = await samp(0, 180, 150);
  const fMid = await samp(1.625, 180, 150);
  const f1 = await samp(2.5, 180, 150);
  ok('V14 cross-fade preview: p=1 Before (darker), p=0 After (brighter), mid-sweep strictly between', lum(f1) > lum(f0) + 45 && lum(fMid) > lum(f0) + 15 && lum(fMid) < lum(f1) - 15, JSON.stringify({ f0, fMid, f1 }));

  await setSel('#v-style', 'wipe');
  await setSel('#v-res', '720');
  await setSel('#v-aspect', '9:16');
  const port = await waitPrev(`p.ready && p.res === '720' && p.aspect === '9:16'`);
  const infoPort = await ev(`({ info: document.querySelector('#v-prev-info').textContent, cw: document.querySelector('#v-preview').width, ch: document.querySelector('#v-preview').height })`);
  ok('V15 720p + 9:16 switches the preview to a portrait canvas and 720x1280 output', port.outW === 720 && port.outH === 1280 && infoPort.ch > infoPort.cw && infoPort.info === await T('video.previewInfo', { w: 720, h: 1280 }), JSON.stringify({ port, infoPort }));

  /* ============================ 4. Real export (MP4, watermark, preset) ============================ */
  await setSel('#v-aspect', '16:9');
  await setSel('#v-res', '720');
  await setSel('#v-len', '10');
  await waitPrev(`p.ready && p.aspect === '16:9' && p.res === '720'`);
  await ev(`(() => {
    window.__vids = [];
    const o = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (String(this.href).startsWith('blob:') && this.download && /\\.(mp4|webm)$/.test(this.download)) {
        const name = this.download;
        fetch(this.href).then((r) => r.blob()).then((b) => { window.__vids.push({ name, blob: b }); }).catch(() => {});
        return;
      }
      o.call(this);
    };
    return true;
  })()`);
  await ev(`(() => { const m = document.querySelector('#v-wm-mode'); m.value = 'joy'; m.dispatchEvent(new Event('change', { bubbles: true })); const p = document.querySelector('#v-preset'); p.value = 'Golden hour'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(300);
  const wmRow = await ev(`({ hidden: document.querySelector('#v-wm-row').hidden, mode: document.querySelector('#v-wm-mode').value })`);
  ok('V16 choosing the JOY wordmark keeps the logo picker hidden; the logo mode reveals it', wmRow.mode === 'joy' && wmRow.hidden === true && await ev(`(() => { const m = document.querySelector('#v-wm-mode'); m.value = 'logo'; m.dispatchEvent(new Event('change', { bubbles: true })); return !document.querySelector('#v-wm-row').hidden; })()`) === true, JSON.stringify(wmRow));
  await setSel('#v-wm-mode', 'joy');
  const editsBefore = await ev(`localStorage.getItem('joy.edits.v1') || ''`);
  await click('#v-go');
  await poll(`window.__vids && window.__vids.length >= 1`, 180000, 'mp4 export');
  await wait(500);
  const modalGone = await ev(`document.querySelector('#modal').hidden`);
  const r1 = await ev(`window.__joyVideo.lastResult`);
  ok('V17 MP4 export finishes at 720p 16:9 (300 frames for 10 s), closes the dialog and records honest metadata', r1 && r1.format === 'mp4' && r1.width === 1280 && r1.height === 720 && r1.frames === 300 && r1.res === '720' && r1.style === 'wipe' && r1.photos === 1 && r1.seconds === 10 && modalGone === true, JSON.stringify(r1));
  const vid1 = await ev(`(async () => {
    const v = window.__vids[0];
    const head = new Uint8Array(await v.blob.slice(0, 12).arrayBuffer());
    const ftyp = String.fromCharCode(...head.slice(4, 8));
    const el = document.createElement('video'); el.muted = true;
    const meta = await new Promise((resolve) => {
      el.onloadedmetadata = () => resolve({ w: el.videoWidth, h: el.videoHeight, dur: +el.duration.toFixed(2) });
      el.onerror = () => resolve({ error: (el.error && el.error.message) || 'media error' });
      setTimeout(() => resolve({ timeout: true }), 15000);
      el.src = URL.createObjectURL(v.blob); el.load();
    });
    return { name: v.name, type: v.blob.type, size: v.blob.size, ftyp, meta };
  })()`);
  ok('V18 exported file decodes as a real 1280x720 10 s MP4 named *_before-after.mp4', vid1.ftyp === 'ftyp' && vid1.type === 'video/mp4' && vid1.size > 20000 && vid1.name === 'landscape_before-after.mp4' && vid1.meta.w === 1280 && vid1.meta.h === 720 && Math.abs(vid1.meta.dur - 10) < 0.25, JSON.stringify(vid1));
  const editsAfter = await ev(`localStorage.getItem('joy.edits.v1') || ''`);
  ok('V19 video export never modifies the photo edits or source files', editsBefore === editsAfter);

  /* ============================ 5. WebM + split-screen 1:1 ============================ */
  // The module-scoped photo list is not global; drive the same encoders through the dialog.
  await click('#btn-export-video');
  await poll(`!!document.querySelector('#v-preview') && !!window.__joyVideo.ctl`, 20000, 'video dialog 2');
  await waitPrev(`p.ready`);
  await setSel('#v-style', 'split');
  await setSel('#v-aspect', '1:1');
  await setSel('#v-res', '720');
  await setSel('#v-len', '5');
  await setSel('#v-fmt', 'webm');
  await waitPrev(`p.ready && p.style === 'split' && p.aspect === '1:1' && p.res === '720'`);
  await click('#v-go');
  await poll(`window.__vids.length >= 2`, 180000, 'webm export');
  await wait(500);
  const r2 = await ev(`window.__joyVideo.lastResult`);
  const vid2 = await ev(`(async () => {
    const v = window.__vids.find((x) => /\\.webm$/.test(x.name));
    if (!v) return { missing: true };
    const head = new Uint8Array(await v.blob.slice(0, 4).arrayBuffer());
    const el = document.createElement('video'); el.muted = true;
    const meta = await new Promise((resolve) => {
      el.onloadedmetadata = () => resolve({ w: el.videoWidth, h: el.videoHeight, dur: +el.duration.toFixed(2) });
      el.onerror = () => resolve({ error: (el.error && el.error.message) || 'media error' });
      setTimeout(() => resolve({ timeout: true }), 15000);
      el.src = URL.createObjectURL(v.blob); el.load();
    });
    return { name: v.name, type: v.blob.type, size: v.blob.size, magic: [head[0], head[1], head[2], head[3]].join(','), meta };
  })()`);
  ok('V20 split-screen 1:1 720p WebM export: 150 frames, 720x720, EBML header, decodable, named *_before-after.webm', r2 && r2.format === 'webm' && r2.style === 'split' && r2.width === 720 && r2.height === 720 && r2.frames === 150 && r2.photos === 1 && vid2.magic === '26,69,223,163' && vid2.type === 'video/webm' && vid2.name === 'landscape_before-after.webm' && vid2.meta.w === 720 && vid2.meta.h === 720 && Math.abs(vid2.meta.dur - 5) < 0.25, JSON.stringify({ r2, vid2 }));

  /* ============================ 6. Sequence source (filmstrip selection) ============================ */
  await ev(`(() => { const el = document.querySelector('.strip-item[data-id="${PIDS.portrait}"]'); el.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); })()`);
  await wait(400);
  await click('#btn-export-video');
  await poll(`!!document.querySelector('#v-preview') && !!window.__joyVideo.ctl`, 20000, 'video dialog 3');
  const srcOpts = await ev(`({ opts: [...document.querySelectorAll('#v-source option')].map((o) => o.value + ':' + o.textContent.trim()), noteHidden: document.querySelector('#v-seq-note')?.hidden })`);
  await setSel('#v-source', 'seq');
  await wait(200);
  const seqNote = await ev(`({ hidden: document.querySelector('#v-seq-note')?.hidden, text: document.querySelector('#v-seq-note')?.textContent, info: document.querySelector('#v-prev-info').textContent })`);
  ok('V21 with two filmstrip photos the dialog offers a 2-photo sequence source and explains the split', srcOpts.opts.length === 2 && srcOpts.opts[1].startsWith('seq:') && srcOpts.opts[1].includes('2') && srcOpts.noteHidden === true && seqNote.hidden === false && seqNote.text === await T('video.seqNote', { n: 2 }), JSON.stringify({ srcOpts, seqNote }));
  await setSel('#v-aspect', '16:9');
  await setSel('#v-res', '720');
  await setSel('#v-len', '10');
  await setSel('#v-fmt', 'mp4');
  await setSel('#v-style', 'fade');
  await setSel('#v-speed', 'fast');
  await setSel('#v-wm-mode', 'joy');
  await waitPrev(`p.ready && p.source === 'seq' && p.photos === 2`);
  await shot('video-03-sequence-dialog');
  await click('#v-go');
  await poll(`window.__vids.length >= 3`, 180000, 'sequence export');
  await wait(500);
  const r3 = await ev(`window.__joyVideo.lastResult`);
  const vid3 = await ev(`(async () => {
    const v = window.__vids.find((x) => /_sequence_before-after\\.mp4$/.test(x.name));
    if (!v) return { missing: true };
    const el = document.createElement('video'); el.muted = true;
    const meta = await new Promise((resolve) => {
      el.onloadedmetadata = () => resolve({ w: el.videoWidth, h: el.videoHeight, dur: +el.duration.toFixed(2) });
      el.onerror = () => resolve({ error: (el.error && el.error.message) || 'media error' });
      setTimeout(() => resolve({ timeout: true }), 15000);
      el.src = URL.createObjectURL(v.blob); el.load();
    });
    return { name: v.name, size: v.blob.size, meta };
  })()`);
  ok('V22 sequence export: 2 photos share 300 frames, fade + fast speed recorded, file named *_sequence_before-after.mp4 and decodes at 10 s', r3 && r3.photos === 2 && r3.frames === 300 && r3.style === 'fade' && r3.speed === 'fast' && r3.width === 1280 && r3.height === 720 && vid3.name === 'landscape_sequence_before-after.mp4' && vid3.meta.w === 1280 && vid3.meta.h === 720 && Math.abs(vid3.meta.dur - 10) < 0.25 && vid3.size > 20000, JSON.stringify({ r3, vid3 }));

  /* ============================ 7. Cancel + honest no-codec ============================ */
  await click('#btn-export-video');
  await poll(`!!document.querySelector('#v-preview') && !!window.__joyVideo.ctl`, 20000, 'video dialog 4');
  await waitPrev(`p.ready`);
  await setSel('#v-res', '1080');
  await waitPrev(`p.ready && p.res === '1080'`);
  const beforeCancel = await ev(`window.__joyVideo.lastResult`);
  await click('#v-go');
  await poll(`!document.querySelector('#v-prog').hidden`, 8000, 'progress shown');
  await wait(150);
  await click('#v-cancel');
  await poll(`document.querySelector('#modal').hidden`, 30000, 'dialog closed on cancel');
  await wait(300);
  const afterCancel = await ev(`({ last: window.__joyVideo.lastResult, toast: document.querySelector('#toast')?.textContent || '', vids: window.__vids.length })`);
  ok('V23 cancelling mid-render stops honestly: dialog closes, toast says cancelled, no file is produced or recorded', afterCancel.vids === 3 && JSON.stringify(afterCancel.last) === JSON.stringify(beforeCancel) && afterCancel.toast.includes(await T('video.cancelled')), JSON.stringify(afterCancel));
  // Simulate a browser without a usable encoder and reopen the dialog.
  await ev(`(() => { window.__origIsCfg = VideoEncoder.isConfigSupported; VideoEncoder.isConfigSupported = async () => ({ supported: false }); return true; })()`);
  await click('#btn-export-video');
  await poll(`!!document.querySelector('#v-go')`, 15000, 'dialog in no-codec mode');
  const noCodec = await ev(`({ note: document.querySelector('#v-fmtnote').textContent, go: document.querySelector('#v-go').disabled, mp4: document.querySelector('#v-fmt option[value="mp4"]').disabled, webm: document.querySelector('#v-fmt option[value="webm"]').disabled })`);
  ok('V24 when no WebCodecs encoder is available the dialog disables Render and says so honestly', noCodec.go === true && noCodec.mp4 === true && noCodec.webm === true && noCodec.note === await T('video.noCodec'), JSON.stringify(noCodec));
  await click('#v-close');
  await ev(`(() => { VideoEncoder.isConfigSupported = window.__origIsCfg; return true; })()`);
  await click('#btn-export-video');
  await poll(`!!document.querySelector('#v-go') && !!window.__joyVideo.ctl`, 15000, 'dialog after restoring codec');
  await waitPrev(`p.ready`);
  const restored = await ev(`({ go: document.querySelector('#v-go').disabled, note: document.querySelector('#v-fmtnote').textContent, prev: window.__joyVideo.ctl.preview.ready })`);
  ok('V25 restoring codec support re-enables rendering and the preview still renders', restored.go === false && restored.prev === true && restored.note !== await T('video.noCodec'), JSON.stringify(restored));
  await click('#v-close');
  await wait(250);

  /* ============================ 8. Environment hygiene ============================ */
  ok('V26 zero console errors and zero external network requests', errors.length === 0 && net.length === 0, JSON.stringify({ errors, net }));
} catch (err) {
  fails.push('EXCEPTION ' + (err?.stack || err));
  console.log('EXCEPTION', err?.stack || err);
} finally {
  try { console.log('RESULT', pass, 'passed,', fails.length, 'failed'); if (fails.length) console.log('FAILED:', fails.join(' | ')); process.exitCode = fails.length ? 1 : 0; } catch { process.exit(1); }
  try { await bsend('Target.closeTarget', { targetId }); await bsend('Target.disposeBrowserContext', { browserContextId: ctxId }); } catch {}
  await wait(150);
  process.exit(process.exitCode || 0);
}
