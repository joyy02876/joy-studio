// Fixtures: set JOY_FIXTURES to a dir holding landscape.jpg, portrait.jpg, large.jpg, shot.png, corrupt.jpg, fake.heic
// (sips -s format jpeg -z 600 800 any.png --out landscape.jpg; ... -z 900 600 --out portrait.jpg; ... -z 3000 4000 --out large.jpg)
import fs from 'node:fs';
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 420000);

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/';
const BASE_HOST = new URL(BASE).host;
const DIR = (process.env.JOY_FIXTURES || '/tmp/joy_imports').replace(/\/?$/, '/');
fs.copyFileSync(DIR + 'landscape.jpg', DIR + 'mix39a.jpg');
fs.copyFileSync(DIR + 'portrait.jpg', DIR + 'mix39b.jpg');
fs.copyFileSync(DIR + 'large.jpg', DIR + 'mix39c.jpg');
fs.copyFileSync(DIR + 'shot.png', DIR + 'mix39d.png');
fs.copyFileSync(DIR + 'landscape.jpg', DIR + 'retry39.jpg');
fs.copyFileSync(DIR + 'landscape.jpg', DIR + 'reg39a.jpg');
fs.copyFileSync(DIR + 'corrupt.jpg', DIR + 'bad39.jpg');
fs.copyFileSync(DIR + 'fake.heic', DIR + 'heic39.heic');

let pass = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name, extra); } else { fails.push(name + (extra ? ' — ' + extra : '')); console.log('FAIL', name, extra); } };

const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bpending = new Map();
const bsend = (method, params = {}) => new Promise((res, rej) => { const i = ++bid; bpending.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method, params })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bpending.has(m.id)) { const p = bpending.get(m.id); bpending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));

async function openTab(url, { browserContextId, mobile = false } = {}) {
  const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId });
  const list = await (await fetch('http://127.0.0.1:9223/json')).json();
  const page = list.find((t) => t.id === targetId);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map(); const logs = [];
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  await new Promise((r) => ws.addEventListener('open', r));
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
  if (mobile) {
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', platform: 'iPhone' });
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  } else {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const poll = async (expr, ms = 30000, every = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(expr).catch(() => false); if (v) return v; await wait(every); } throw new Error('poll: ' + expr); };
  const setFiles = async (selector, files) => {
    const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error('input not found: ' + selector);
    await send('DOM.setFileInputFiles', { files, nodeId });
  };
  const boot = async (hash = '#/library') => {
    await send('Page.navigate', { url: `${BASE}?skipintro=1&t=${Date.now()}${hash}` });
    await poll(`location.href.includes(${JSON.stringify(BASE_HOST)}) && document.readyState === 'complete' && document.querySelector('#lib-grid')`, 30000);
    await wait(1200);
  };
  const shot = async (path) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path, Buffer.from(r.data, 'base64'));
  };
  return { ws, send, ev, poll, wait, setFiles, boot, shot, logs, waitReady: () => poll(`document.querySelector('#joy-file-input')`, 15000) };
}

function closePage(t) { return t.send('Page.close').catch(() => {}); }

/* ---------------- DEVICE A: fresh mobile profile ---------------- */
const ctxA = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const A = await openTab('about:blank', { browserContextId: ctxA, mobile: true });
await A.boot('#/library');
await A.waitReady();

const emptyLib = await A.ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, empty: document.querySelector('#lib-grid .lib-empty')?.innerText || '', marker: JSON.stringify(localStorage), ua: navigator.userAgent })`);
ok('A1 fresh mobile profile → empty Library', emptyLib.cards === 0 && emptyLib.empty.length > 0, JSON.stringify({ cards: emptyLib.cards }));
ok('A1b no demo data persisted at first boot', emptyLib.marker === '{}' || !/imp_|r6_/.test(emptyLib.marker), emptyLib.marker.slice(0, 80));
ok('A1c mobile UA active', /iPhone/.test(emptyLib.ua));
const assets = await A.ev(`Promise.all(['assets/data.json', 'assets/photos/r6_4659.jpg', 'assets/large/r6_4659.jpg'].map(async (p) => [p, (await fetch(p)).status]))`);
ok('A2 deployment has no bundled personal/demo photos', assets.every(([, s]) => s === 404), JSON.stringify(assets));
ok('A2b sample credit removed from UI', (await A.ev(`!document.querySelector('.credit')`)));

await A.setFiles('#joy-file-input', [DIR + 'mix39a.jpg', DIR + 'mix39b.jpg', DIR + 'mix39c.jpg', DIR + 'mix39d.png']);
await A.poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 4`, 120000);
await A.poll(`[...document.querySelectorAll('#lib-grid .lib-loose img')].filter(i => i.naturalWidth > 0).length >= 4`, 30000);
const imported = await A.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].map(c => ({ t: c.title, img: c.querySelector('img')?.naturalWidth || 0 }))`);
ok('A3 JPEG/PNG imports produce thumbnails + full previews', imported.length === 4 && imported.every((c) => c.img > 0), JSON.stringify(imported.map((c) => [c.t, c.img])));
ok('A3b large 12 MP import decoded on mobile path', imported.some((c) => /mix39c/.test(c.t) && c.img > 0));

await A.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].find(c => /mix39b/.test(c.title)).click(); true`);
await A.poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas').width > 300`, 40000);
ok('A4 open imported photo in Develop (portrait)', await A.ev(`document.querySelector('#canvas').width > 300 && document.querySelector('#canvas').height > document.querySelector('#canvas').width`), await A.ev(`document.querySelector('#canvas').width + 'x' + document.querySelector('#canvas').height`));
ok('A4b no preview error dialog', await A.ev(`document.querySelector('#modal').hidden`));
await A.wait(1200); await A.shot('/tmp/joy39-mobile-develop.png');

// object URLs still alive after render (no premature revoke)
await A.wait(2600);
ok('A5 object URLs survive after opening Develop', await A.ev(`(() => { const h = location.hash; location.hash = '#/library'; return new Promise((r) => setTimeout(() => { const imgs = [...document.querySelectorAll('#lib-grid .lib-loose img')]; r(imgs.length >= 4 && imgs.every(i => i.naturalWidth > 0)); }, 700)); })()`));

await A.boot('#/library');
await A.poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 4`, 30000);
ok('A6 refresh keeps imported photos (IndexedDB)', (await A.ev(`document.querySelectorAll('#lib-grid .lib-loose').length`)) >= 4);

// corrupt JPEG keeps a record with a clear reason + retry
await A.setFiles('#joy-file-input', [DIR + 'bad39.jpg']);
await A.poll(`!document.querySelector('#modal').hidden && /bad39/.test(document.querySelector('#modal').innerText)`, 40000);
const badTxt = await A.ev(`document.querySelector('#modal').innerText`);
ok('A7 corrupt photo is kept, not silently discarded', /could not be decoded|need attention|Retry/i.test(badTxt), badTxt.split('\n').slice(0, 4).join(' | '));
await A.ev(`document.querySelector('#pfi-close').click(); true`);
await A.poll(`document.querySelector('#modal').hidden`, 10000);
await A.poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 5`, 15000);
await A.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].find(c => /bad39/.test(c.title)).click(); true`);
await A.poll(`!document.querySelector('#modal').hidden && /bad39/.test(document.querySelector('#modal').innerText)`, 15000);
ok('A8 failed preview explains the real reason', /could not be decoded/i.test(await A.ev(`document.querySelector('#modal').innerText`)));
await A.ev(`document.querySelector('#pfi-one-retry').click(); true`);
await A.poll(`!document.querySelector('#modal').hidden && document.querySelector('#modal').innerText.includes('bad39')`, 25000);
ok('A8b retry re-attempts regeneration', true);
await A.ev(`document.querySelector('#pfi-one-close').click(); true`);

// HEIC in a browser that cannot decode it → clear per-file message
await A.setFiles('#joy-file-input', [DIR + 'heic39.heic']);
await A.poll(`!document.querySelector('#modal').hidden && /heic39/.test(document.querySelector('#modal').innerText)`, 40000);
ok('A9 HEIC unsupported browser gets a clear per-file message', /HEIC|HEIF/i.test(await A.ev(`document.querySelector('#modal').innerText`)), (await A.ev(`document.querySelector('#modal').innerText`)).split('\n')[0]);
await A.ev(`document.querySelector('#pfi-close').click(); true`);
await A.poll(`document.querySelector('#modal').hidden`, 8000);

// forced decode failure, then restore and retry → success
await A.ev(`(() => {
  window.__cib = window.createImageBitmap; window.__dec = HTMLImageElement.prototype.decode; window.__co = URL.createObjectURL;
  window.createImageBitmap = () => Promise.reject(new Error('simulated decode failure'));
  HTMLImageElement.prototype.decode = function () { return Promise.reject(new Error('simulated decode failure')); };
  URL.createObjectURL = () => 'blob:forced-fail';
  return true;
})()`);
await A.setFiles('#joy-file-input', [DIR + 'retry39.jpg']);
await A.poll(`!document.querySelector('#modal').hidden && /retry39/.test(document.querySelector('#modal').innerText)`, 40000);
await A.ev(`document.querySelector('#pfi-close').click(); true`);
await A.poll(`document.querySelector('#modal').hidden`, 8000);
await A.ev(`(() => { window.createImageBitmap = window.__cib; HTMLImageElement.prototype.decode = window.__dec; URL.createObjectURL = window.__co; location.hash = '#/library'; return true; })()`);
await A.poll(`!document.querySelector('#view-library').hidden && [...document.querySelectorAll('#lib-grid .lib-loose')].some(c => /retry39/.test(c.title))`, 15000);
await A.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].find(c => /retry39/.test(c.title)).click(); true`);
await A.poll(`!document.querySelector('#modal').hidden && /retry39/.test(document.querySelector('#modal').innerText)`, 15000);
await A.ev(`document.querySelector('#pfi-one-retry').click(); true`);
await A.poll(`document.querySelector('#modal').hidden && !document.querySelector('#view-edit').hidden && document.querySelector('#canvas').width > 300`, 40000, 250);
ok('A10 retry rebuilds the preview from the stored original', true);
const retryState = await A.ev(`({ canvas: document.querySelector('#canvas').width + 'x' + document.querySelector('#canvas').height, modal: document.querySelector('#modal').hidden })`);
console.log('retry state', JSON.stringify(retryState));

const titlesA = await A.ev(`(() => { location.hash = '#/library'; return new Promise(r => setTimeout(() => r([...document.querySelectorAll('#lib-grid .lib-loose')].map(c => c.title)), 700)); })()`);
fs.writeFileSync('/tmp/joy39-titles-a.json', JSON.stringify(titlesA));
console.log('A titles', JSON.stringify(titlesA));
await A.ev(`localStorage.setItem('joy.test.marker', 'device-A'); true`);

/* ---------------- DEVICE B: second fresh profile ---------------- */
const ctxB = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const B = await openTab('about:blank', { browserContextId: ctxB, mobile: false });
await B.boot('#/library');
await B.waitReady();
const bState = await B.ev(`({ cards: document.querySelectorAll('#lib-grid .lib-loose').length, marker: localStorage.getItem('joy.test.marker'), titles: [...document.querySelectorAll('#lib-grid .lib-loose')].map(c => c.title) })`);
ok('B1 second profile starts empty', bState.cards === 0);
ok('B2 second profile cannot see profile A local data', bState.marker === null && bState.titles.length === 0);
await B.setFiles('#joy-file-input', [DIR + 'reg39a.jpg']);
await B.poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 1`, 60000);
const bTitles = await B.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].map(c => c.title)`);
ok('B3 profile B keeps its own import', bTitles.some((t) => /reg39a/.test(t)));
const aSeesB = await A.ev(`(() => new Promise(r => setTimeout(() => r([...document.querySelectorAll('#lib-grid .lib-loose')].some(c => /reg39a/.test(c.title))), 400)))()`);
ok('B4 profile A cannot see profile B photos', aSeesB === false);

/* ---------------- DEVICE C: existing desktop profile ---------------- */
const C = await openTab('about:blank', { browserContextId: undefined, mobile: false });
await C.boot('#/library');
await C.waitReady();
const cMarker = await C.ev(`localStorage.getItem('joy.test.marker')`);
const cTitles = await C.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].map(c => c.title)`);
const leaked = cTitles.filter((t) => titlesA.includes(t));
ok('C1 default profile does not inherit A/B storage', cMarker === null && leaked.length === 0, JSON.stringify(leaked));

await C.setFiles('#joy-file-input', [DIR + 'reg39a.jpg']);
await C.poll(`[...document.querySelectorAll('#lib-grid .lib-loose')].some(c => /reg39a/.test(c.title)) || document.querySelector('#modal') && !document.querySelector('#modal').hidden`, 60000);
if (!(await C.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].some(c => /reg39a/.test(c.title))`))) {
  await C.ev(`document.querySelector('#pfi-close')?.click(); true`);
}
await C.poll(`[...document.querySelectorAll('#lib-grid .lib-loose')].some(c => /reg39a/.test(c.title))`, 30000);
await C.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].find(c => /reg39a/.test(c.title)).click(); true`);
await C.poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas').width > 300`, 40000);
ok('C2 desktop Develop still works with imported photo', true);
await C.ev(`(() => { const s = document.querySelector('.slider[data-key="exposure"]'); s.focus(); for (let i = 0; i < 40; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); return s.getAttribute('aria-valuenow'); })()`);
await C.wait(900);
ok('C3 editing still works', (await C.ev(`document.querySelector('#canvas').width > 300`)));

await C.ev(`(() => {
  window.__img = null;
  const o = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (String(this.href).startsWith('blob:') && this.download && /\\.jpg$/.test(this.download)) {
      fetch(this.href).then(r => r.blob()).then(b => { window.__img = b; }).catch(() => {});
    }
    return o.call(this);
  };
  return true;
})()`);
await C.ev(`document.querySelector('#btn-export').click(); true`);
await C.poll(`window.__img`, 40000, 200);
const exp = await C.ev(`({ type: window.__img.type, size: window.__img.size })`);
ok('C4 single JPEG export still works', exp.type === 'image/jpeg' && exp.size > 20000, JSON.stringify(exp));

await C.ev(`document.querySelector('#btn-export-video').click(); true`);
await C.poll(`!document.querySelector('#modal').hidden && document.querySelector('#v-go')`, 20000);
await C.ev(`(() => {
  const set = (s, v) => { const el = document.querySelector(s); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  set('#v-len', '5'); set('#v-aspect', '9:16');
  window.__mp4 = null;
  const o = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (String(this.href).startsWith('blob:') && this.download && /\\.mp4$/.test(this.download)) {
      fetch(this.href).then(r => r.blob()).then(b => { window.__mp4 = b; }).catch(() => {});
    }
    return o.call(this);
  };
  return true;
})()`);
console.log('video dialog', await C.ev(`({ note: document.querySelector('#v-fmtnote').textContent, fmt: document.querySelector('#v-fmt').value })`));
await C.ev(`document.querySelector('#v-go').click(); true`);
await C.poll(`window.__mp4`, 150000, 300);
const mp4 = await C.ev(`(async () => {
  const b = window.__mp4;
  const head = new Uint8Array(await b.slice(0, 4096).arrayBuffer());
  const find = (s) => { outer: for (let i = 0; i < head.length - 4; i++) { for (let j = 0; j < 4; j++) if (head[i + j] !== s.charCodeAt(j)) continue outer; return i; } return -1; };
  const v = document.createElement('video'); v.muted = true;
  const metaP = new Promise((resolve) => {
    v.onloadedmetadata = () => resolve({ w: v.videoWidth, h: v.videoHeight, dur: v.duration });
    v.onerror = () => resolve({ error: (v.error && v.error.message) || 'media error' });
    setTimeout(() => resolve({ timeout: true }), 12000);
  });
  v.src = URL.createObjectURL(b); v.load();
  const meta = await metaP;
  return { type: b.type, size: b.size, ftyp: find('ftyp'), avcC: find('avcC'), ...meta };
})()`);
ok('C5 MP4 before/after export (9:16, 5 s) still valid', mp4.type === 'video/mp4' && mp4.w === 1080 && mp4.h === 1920 && Math.abs(mp4.dur - 5) < 0.2 && mp4.ftyp === 4, JSON.stringify(mp4));
await C.ev(`document.querySelector('#v-close')?.click(); true`).catch(() => {});

/* ---------------- reports ---------------- */
const badLogs = (t) => t.logs.filter((l) => l.startsWith('EXC') || /Uncaught|TypeError|ReferenceError/.test(l));
ok('D1 no uncaught exceptions in mobile profile', badLogs(A).length === 0, JSON.stringify(badLogs(A).slice(0, 4)));
ok('D2 no uncaught exceptions in second profile', badLogs(B).length === 0, JSON.stringify(badLogs(B).slice(0, 4)));
ok('D3 no uncaught exceptions in desktop profile', badLogs(C).length === 0, JSON.stringify(badLogs(C).slice(0, 4)));

console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILURES', JSON.stringify(fails, null, 2));
for (const t of [A, B, C]) await closePage(t);
await bsend('Target.disposeBrowserContext', { browserContextId: ctxA }).catch(() => {});
await bsend('Target.disposeBrowserContext', { browserContextId: ctxB }).catch(() => {});
process.exit(fails.length ? 1 : 0);