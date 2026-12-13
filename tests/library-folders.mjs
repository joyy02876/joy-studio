// Folder covers / open / count / drag-move with a real OPFS directory handle.
import fs from 'node:fs';
const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (m, p = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method: m, params: p })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));
const ctx = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx });
const list = await (await fetch('http://127.0.0.1:9223/json')).json();
const page = list.find((t) => t.id === targetId);
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (expr, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(expr).catch(() => false); if (v) return v; await wait(250); } throw new Error('poll ' + expr); };
const key = async (k, code, vk, extra = {}) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...extra });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, ...extra });
};
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);

const built = await ev(`(async () => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('Shoot A', { create: true });
  async function write(name, color) {
    const c = document.createElement('canvas'); c.width = 640; c.height = 480;
    const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 640, 480);
    x.fillStyle = '#fff'; x.font = '44px sans-serif'; x.fillText(name, 30, 240);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(blob); await w.close();
  }
  await write('SHOOT_01.JPG', '#3b4a5a');
  await write('SHOOT_02.JPG', '#5a4a3b');
  await write('SHOOT_03.CR3', '#3b5a45');
  window.__opfsRoot = root;
  window.showDirectoryPicker = async () => root.getDirectoryHandle('Shoot A');
  return true;
})()`);
ok('OPFS test folder + picker mock ready', built === true);

await ev(`document.querySelector('#lib-import').click()`);
await poll(`document.querySelector('#toast').classList.contains('show')`, 20000);
await poll(`document.querySelector('#lib-grid .fcard[data-fid]')`, 30000);
await wait(500);
const fid = await ev(`document.querySelector('#lib-grid .fcard[data-fid]').dataset.fid`);
ok('folder registers as a card', !!fid);
ok('imported folder appears on All Photos', await ev(`document.querySelector('[data-libview="all"]').classList.contains('active')`));
await poll(`(() => { const i = document.querySelector('.fcard[data-fid] .fcover img'); return i && i.src.startsWith('blob:'); })()`, 30000);
ok('folder auto cover shows a photo thumb', true);
const cover1 = await ev(`document.querySelector('.fcard[data-fid] .fcover img').src`);
const count1 = await ev(`document.querySelector('.fcard[data-fid] .fcount, .fcard[data-fid] .fmeta')?.textContent || ''`);
ok('folder shows count/meta', /\d/.test(count1), count1);

// zoom (in the folder view) via clicking fcard
await ev(`document.querySelector('.fcard[data-fid] .fopen').click()`);
await poll(`document.querySelectorAll('#lib-grid .lib-photo').length === 3`, 30000);
ok('opening folder lists its 3 photos', true);
await wait(6000);
const thumbInfo = await ev(`[...document.querySelectorAll('#lib-grid .lib-photo')].map((c) => ({ n: c.dataset.photo, busy: c.classList.contains('busy'), src: (c.querySelector('img')||{}).src || '' }))`);
console.log('  thumbs:', JSON.stringify(thumbInfo));
ok('folder photos get thumbnails', thumbInfo.filter((t) => t.src.startsWith('blob:')).length >= 2, JSON.stringify(thumbInfo));

// quick look inside the folder
await ev(`document.querySelector('#lib-grid .lib-photo').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`);
await wait(200);
await key(' ', 'Space', 32);
await poll(`(() => { const q = document.getElementById('ql'); return q && !q.hidden; })()`, 15000);
await poll(`/×/.test((document.getElementById('ql-badge') || {}).textContent || '')`, 20000);
await poll(`/1 of 3/.test((document.getElementById('ql-count') || {}).textContent || '')`, 20000);
const qlName = await ev(`document.getElementById('ql-name').textContent`);
const qlCount = await ev(`document.getElementById('ql-count').textContent`);
const qlBadge = await ev(`document.getElementById('ql-badge').textContent`);
ok('Quick Look works on folder files', /SHOOT/.test(qlName) && /1 of 3/.test(qlCount), `${qlName} ${qlCount} ${qlBadge}`);
ok('folder Quick Look shows dimensions', /×/.test(qlBadge), qlBadge);
await key('Escape', 'Escape', 27);
await wait(300);
ok('folder Quick Look closes back to the folder', await ev(`document.getElementById('ql').hidden && document.querySelectorAll('#lib-grid .lib-photo').length === 3`));

// choose cover from the library root
await ev(`document.querySelector('[data-libview="all"]').click()`);
await poll(`document.querySelector('.fcard[data-fid] .fmenu')`, 20000);
await wait(400);
await ev(`document.querySelector('.fcard[data-fid] .fmenu').click()`);
await wait(300);
ok('folder menu opens', await ev(`!!document.querySelector('#fm-cover')`));
await ev(`document.querySelector('#fm-cover').click()`);
await poll(`document.querySelectorAll('#cover-grid .cover-pick').length >= 3`, 30000);
ok('cover picker lists folder photos', true);
await wait(4000);
const cpInfo = await ev(`[...document.querySelectorAll('#cover-grid .cover-pick')].map((b) => ({ n: b.dataset.cover, src: (b.querySelector('img')||{}).src || '' }))`);
ok('cover picker fills thumbnails', cpInfo.filter((t) => t.src.startsWith('blob:')).length >= 2, JSON.stringify(cpInfo));
await ev(`document.querySelector('[data-cover="SHOOT_02.JPG"]').click()`);
await poll(`document.getElementById('modal').hidden === true`, 15000);
const covers = await ev(`localStorage.getItem('joy.covers.v1') || ''`);
ok('chosen cover persists', covers.includes(fid) && /SHOOT_02/.test(covers), covers.slice(0, 160));

// cover changes on the root card
await wait(600);
await poll(`document.querySelector('.fcard[data-fid] .fcover img')`, 30000);
await wait(1200);
const cover2 = await ev(`document.querySelector('.fcard[data-fid] .fcover img').src`);
ok('root cover reflects the chosen photo', cover1 !== cover2 && cover2.startsWith('blob:'), `${cover1} -> ${cover2}`);

// drag a loose photo into the folder
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: ['/tmp/joy_imports/mix39a.jpg'], nodeId });
await poll(`document.querySelector('#lib-grid .lib-loose')`);
ok('loose photo present for drag', true);
const moved = await ev(`(() => {
  const card = document.querySelector('.lib-loose');
  const target = document.querySelector('.fcard[data-fid]');
  const dt = new DataTransfer();
  card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  return true;
})()`);
await wait(2500);
const looseLeft = await ev(`document.querySelectorAll('#lib-grid .lib-loose').length`);
ok('drag into folder moves the photo out of All Photos', moved && looseLeft === 0, String(looseLeft));
await ev(`document.querySelector('.fcard[data-fid] .fopen').click()`);
await poll(`document.querySelectorAll('#lib-grid .lib-photo').length === 4`, 30000);
ok('dropped photo now lives in the folder', true);
const dupCheck = await ev(`(() => { const names = [...document.querySelectorAll('#lib-grid .lib-photo')].map((c) => c.dataset.photo); return new Set(names).size === names.length; })()`);
ok('no duplicate copies in folder view', dupCheck);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('/tmp/joy_folder_cover.png', Buffer.from(shot.data, 'base64'));

console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
