// Verify the delete dialog on any host: no disk-permission step, Remove works, Recently Deleted holds it.
// Run with JOY_BASE=https://joyy02876.github.io/joy-studio/ to target the live site.
import fs from 'node:fs';
const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const FILES = ['/tmp/joy_imports/mix39a.jpg', '/tmp/joy_imports/mix39b.jpg'];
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
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: FILES, nodeId });
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 2`);

// Library delete: immediate soft delete, no typed confirmation, Undo toast
await ev(`document.querySelector('#lib-grid .lib-loose').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`);
await wait(300);
await ev(`document.querySelector('#lib-sel-del').click()`);
await wait(600);
const libState = await ev(`(() => { const m = document.querySelector('#modal'); const toast = document.querySelector('#toast'); return { modalOpen: !!(m && !m.hidden), toast: toast?.innerText || '', act: !!document.querySelector('#toast .toast-act'), cards: document.querySelectorAll('#lib-grid .lib-loose').length, trash: Object.keys(JSON.parse(localStorage.getItem('joy.trash.v1') || '{}')).length }; })()`);
ok('library delete needs no typed confirmation and shows an Undo toast', !libState.modalOpen && libState.act && /deleted/i.test(libState.toast) && libState.trash >= 1, JSON.stringify(libState));
ok('library delete removes the selected photo', libState.cards === 1, JSON.stringify(libState));
await ev(`document.querySelector('#toast .toast-act')?.click()`);
await wait(700);
const afterUndo = await ev(`document.querySelectorAll('#lib-grid .lib-loose').length`);
ok('library Undo restores the photograph', afterUndo === 2, String(afterUndo));
await ev(`document.querySelector('#lib-grid .lib-loose')?.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`);
await wait(250);
await ev(`document.querySelector('#lib-sel-del').click()`);
await wait(600);

// Cull delete: immediate with Undo, no dialog and no disk step
await send('Page.navigate', { url: `${BASE}?skipintro=1#/cull` });
await wait(2000);
const { root: root2 } = await send('DOM.getDocument', { depth: -1, pierce: true });
const q2 = await send('DOM.querySelector', { nodeId: root2.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: ['/tmp/joy_imports/mix39a.jpg'], nodeId: q2.nodeId });
await wait(1800);
const cullBefore = await ev(`document.querySelectorAll('#grid .cull-card, #grid [data-pid], #grid .card').length`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
await wait(800);
const cullState = await ev(`(() => { const m = document.querySelector('#modal'); const toast = document.querySelector('#toast'); return { modalOpen: !!(m && !m.hidden), toast: toast?.innerText || '', act: !!document.querySelector('#toast .toast-act'), cards: document.querySelectorAll('#grid .cull-card, #grid [data-pid], #grid .card').length }; })()`);
ok('cull Delete acts immediately without a dialog', !cullState.modalOpen && cullState.act && /deleted/i.test(cullState.toast) && cullState.cards === cullBefore - 1, JSON.stringify({ cullBefore, cullState }));
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('/tmp/joy_cull_delete_v41.png', Buffer.from(shot.data, 'base64'));
await ev(`document.querySelector('#toast .toast-act')?.click()`);
await wait(700);
const cullAfterUndo = await ev(`document.querySelectorAll('#grid .cull-card, #grid [data-pid], #grid .card').length`);
ok('cull Undo restores the photograph', cullAfterUndo === cullBefore, JSON.stringify({ cullBefore, cullAfterUndo }));
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
await wait(700);

// Recently Deleted holds it
await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await wait(1600);
const nav = await ev(`(() => { const navs = [...document.querySelectorAll('.lib-nav button, .lib-nav a, [data-nav]')]; return navs.map((n) => n.textContent.trim()); })()`);
console.log('nav:', JSON.stringify(nav));
const hit = await ev(`(() => { const el = [...document.querySelectorAll('button, a')].find((n) => /Recently Deleted|Supprimées récemment/i.test(n.textContent)); if (!el) return false; el.click(); return true; })()`);
await wait(800);
const trashText = await ev(`document.querySelector('#lib-grid')?.innerText || ''`);
ok('Recently Deleted shows the removed photo', hit && /Restore|Restaurer/.test(trashText), trashText.slice(0, 200));

console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
