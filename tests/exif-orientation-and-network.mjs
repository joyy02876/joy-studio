// Needs JOY_FIXTURES/portrait.jpg (600x900 stored pixels). Runs a mobile-UA and a desktop UA case.
import fs from 'node:fs';
const DIR = (process.env.JOY_FIXTURES || '/tmp/joy_imports').replace(/\/?$/, '/');
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 200000);

// Build a JPEG whose EXIF orientation is 6 (rotate 90° CW on display).
const jpg = fs.readFileSync(DIR + 'portrait.jpg'); // stored 600x900 portrait
const tiff = Buffer.concat([
  Buffer.from('Exif\0\0', 'latin1'),
  Buffer.from([0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08]),
  Buffer.from([0x00, 0x01]),
  Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00]),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
]);
const len = Buffer.alloc(2); len.writeUInt16BE(tiff.length + 2);
const app1 = Buffer.concat([Buffer.from([0xFF, 0xE1]), len, tiff]);
fs.writeFileSync(DIR + 'exif6.jpg', Buffer.concat([jpg.slice(0, 2), app1, jpg.slice(2)]));

let pass = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS', name, extra); } else { fails.push(name + ' — ' + extra); console.log('FAIL', name, extra); } };

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const BASE_ORIGIN = new URL(BASE).origin;
const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bpending = new Map();
const bsend = (method, params = {}) => new Promise((res, rej) => { const i = ++bid; bpending.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method, params })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bpending.has(m.id)) { const p = bpending.get(m.id); bpending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));

async function tab({ browserContextId, mobile }) {
  const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId });
  const list = await (await fetch('http://127.0.0.1:9223/json')).json();
  const page = list.find((t) => t.id === targetId);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map(); const reqs = [];
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method === 'Network.requestWillBeSent') reqs.push({ url: m.params.request.url, method: m.params.request.method });
  });
  await new Promise((r) => ws.addEventListener('open', r));
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable');
  if (mobile) {
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', platform: 'iPhone' });
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  } else {
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const poll = async (expr, ms = 30000, every = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(expr).catch(() => false); if (v) return v; await wait(every); } throw new Error('poll: ' + expr); };
  const setFiles = async (files) => {
    const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
    await send('DOM.setFileInputFiles', { files, nodeId });
  };
  const boot = async () => {
    await send('Page.navigate', { url: `${BASE}?skipintro=1&t=${Date.now()}#/library` });
    await poll(`document.readyState === 'complete' && document.querySelector('#lib-grid')`, 30000);
    await poll(`document.querySelector('#joy-file-input')`, 15000);
    await wait(900);
  };
  return { send, ev, poll, wait, setFiles, boot, reqs };
}

async function runCase(name, ctx, mobile) {
  const t = await tab({ browserContextId: ctx, mobile });
  await t.boot();
  await t.setFiles([DIR + 'exif6.jpg']);
  await t.poll(`[...document.querySelectorAll('#lib-grid .lib-loose')].some(c => /exif6/.test(c.title))`, 60000);
  await t.ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].find(c => /exif6/.test(c.title)).click(); true`);
  await t.poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas').width > 300`, 40000);
  await t.wait(700);
  const st = await t.ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, meta: document.querySelector('#photo-meta')?.textContent || '', info: document.querySelector('#stage-info')?.textContent || '' })`);
  ok(`${name} EXIF orientation applied (landscape 900×600)`, st.w > st.h && /900×600/.test(st.info + ' ' + st.meta), JSON.stringify(st));
  const ext = t.reqs.filter((r) => /^https?:\/\//.test(r.url));
  const offOrigin = ext.filter((r) => !r.url.startsWith(`${BASE_ORIGIN}/`));
  const writes = ext.filter((r) => r.method !== 'GET');
  ok(`${name} no photo uploads (same-origin GETs only)`, offOrigin.length === 0 && writes.length === 0, JSON.stringify({ off: offOrigin.slice(0, 3), writes: writes.slice(0, 3), n: ext.length }));
  await t.send('Page.close').catch(() => {});
}

const ctxM = (await new Promise(async (r) => r((await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId)));
await runCase('mobile', ctxM, true);
await runCase('desktop', undefined, false);

console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILURES', JSON.stringify(fails, null, 2));
await bsend('Target.disposeBrowserContext', { browserContextId: ctxM }).catch(() => {});
process.exit(fails.length ? 1 : 0);