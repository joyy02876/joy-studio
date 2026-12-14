// Library polish verification: density, dates, Quick Look, pair source, unpair, selection, large collection.
import fs from 'node:fs';
const FILES = ['/tmp/joy_imports/mix39a.jpg', '/tmp/joy_imports/mix39b.jpg', '/tmp/joy_imports/IMG_2001.CR3', '/tmp/joy_imports/IMG_2001.JPG'];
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
const poll = async (expr, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(expr).catch(() => false); if (v) return v; await wait(200); } throw new Error('poll ' + expr); };
const key = async (k, code, vk, extra = {}) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...extra });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, ...extra });
};
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(name, Buffer.from(s.data, 'base64')); };
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);
const imp = async (files) => {
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
  await send('DOM.setFileInputFiles', { files, nodeId });
};
await imp(FILES);
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 3`);
const cards0 = await ev(`document.querySelectorAll('#lib-grid .lib-loose').length`);
ok('RAW+JPEG pair groups into one card (3 cards for 4 files)', cards0 === 3, String(cards0));
ok('pair card shows both formats', /CR3|RAW/.test(await ev(`(document.querySelector('#lib-grid .pair-badge')||{}).textContent||''`)));

// density
await ev(`document.querySelector('[data-density="compact"]').click()`);
await wait(300);
ok('density compact applies', await ev(`document.querySelector('#lib-grid').classList.contains('dens-compact')`));
ok('density saved', await ev(`JSON.parse(localStorage.getItem('joy.gridsize.v1') || '""') === 'compact'`));

// dates
await ev(`(() => { const c = document.querySelector('#lib-dates'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await wait(400);
const metaText = await ev(`[...document.querySelectorAll('#lib-grid .card-meta')].map((m) => m.textContent).join(' | ')`);
ok('capture dates appear on cards', /\d{4}-\d{2}-\d{2}/.test(metaText), metaText.slice(0, 180));
ok('dates persisted', await ev(`localStorage.getItem('joy.dates.v1') === 'true'`));

// pair editing source
await ev(`document.querySelector('[data-pair-split]').click()`);
await wait(400);
ok('pair modal opens with both files', await ev(`document.querySelectorAll('.modal .vrow').length === 2`));
ok('pair modal marks default source', await ev(`!!document.querySelector('.modal .pair-def')`));
const jpgPid = await ev(`(() => { const row = [...document.querySelectorAll('.modal .vrow')].find((r) => /JPG/i.test(r.textContent)); const b = row && row.querySelector('[data-pair-default]'); if (!b) return ''; const pid = b.dataset.pairDefault; b.click(); return pid; })()`);
await wait(500);
const pref = await ev(`localStorage.getItem('joy.pairsrc.v1') || ''`);
ok('choosing JPEG as editing source persists', /"jpg"/.test(pref), `${jpgPid} / ${pref}`);
const leadPid = await ev(`(document.querySelector('#lib-grid .lib-loose')||{}).dataset ? document.querySelector('#lib-grid .lib-loose').dataset.pid : ''`);
await key('Escape', 'Escape', 27);
await wait(300);
ok('lead switches to the chosen JPG', !!(jpgPid && leadPid === jpgPid), `${leadPid} vs ${jpgPid}`);

// separate pair
await ev(`document.querySelector('[data-pair-split]').click()`);
await wait(400);
const sep = await ev(`!!document.querySelector('#pair-sep')`);
ok('pair modal offers separate', sep);
if (sep) {
  await ev(`document.querySelector('#pair-sep').click()`);
  await wait(600);
  ok('separating restores two cards', await ev(`document.querySelectorAll('#lib-grid .lib-loose').length === 4`));
  ok('separation persisted', (await ev(`localStorage.getItem('joy.unpair.v1') || ''`)).length > 4);
}

// quick look via space
await ev(`document.querySelector('#lib-grid .lib-loose').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`);
await wait(150);
const hashBefore = await ev(`location.hash`);
await key(' ', 'Space', 32);
await poll(`(() => { const q = document.getElementById('ql'); return q && !q.hidden; })()`);
ok('Space opens Quick Look', true);
ok('Quick Look shows file name', ((await ev(`document.getElementById('ql-name').textContent`)) || '').length > 3);
const badge = await ev(`document.getElementById('ql-badge').textContent`);
ok('Quick Look shows dimensions/formats', /×/.test(badge) && /JPG|CR3|RAW/i.test(badge), badge);
const c1 = await ev(`document.getElementById('ql-count').textContent`);
await key('ArrowRight', 'ArrowRight', 39);
await wait(400);
const c2 = await ev(`document.getElementById('ql-count').textContent`);
ok('arrow steps to next photo', c1 !== c2, `${c1} -> ${c2}`);
await key('+', 'Equal', 187, { modifiers: 0 });
await wait(300);
const badge2 = await ev(`document.getElementById('ql-badge').textContent`);
ok('zoom updates badge', /%/.test(badge2), badge2);
const tf0 = await ev(`document.getElementById('ql-frame').style.transform`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 720, y: 450, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 620, y: 400, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 620, y: 400, button: 'left', clickCount: 1 });
await wait(200);
const tf1 = await ev(`document.getElementById('ql-frame').style.transform`);
ok('zoomed Quick Look can be panned', tf0 !== tf1 && /translate/.test(tf1), `${tf0} -> ${tf1}`);
await shot('/tmp/joy_ql.png');
await key('Escape', 'Escape', 27);
await wait(300);
ok('Escape closes Quick Look', await ev(`document.getElementById('ql').hidden === true`));
ok('Quick Look never leaves Library', (await ev(`location.hash`)) === hashBefore && (await ev(`document.getElementById('view-edit').hidden`)));
ok('grid position preserved (no navigation)', await ev(`document.querySelectorAll('#lib-grid .lib-loose').length >= 3`));

// selection shortcuts
await key('a', 'KeyA', 65, { modifiers: 4 });
await wait(400);
ok('Ctrl/Cmd+A selects all library items', await ev(`!document.getElementById('lib-selbar').hidden`));
const sc = await ev(`document.getElementById('lib-sel-count').textContent`);
ok('selection count shown', /\d/.test(sc), sc);
await key('Delete', 'Delete', 46);
await wait(700);
const afterDel = await ev(`({ modal: !document.getElementById('modal').hidden, cards: document.querySelectorAll('#lib-grid .lib-loose').length, toast: document.getElementById('toast').innerText, act: !!document.querySelector('#toast .toast-act') })`);
ok('Delete removes the selection immediately with Undo and no dialog', !afterDel.modal && afterDel.cards === 0 && /Undo/.test(afterDel.toast) && afterDel.act, JSON.stringify(afterDel));
await ev(`document.querySelector('#toast .toast-act').click()`); await wait(700);
const restoredN = await ev(`document.querySelectorAll('#lib-grid .lib-loose').length`);
ok('Undo restores the whole selection', restoredN === 4, String(restoredN));
await key('Escape', 'Escape', 27);
await wait(300);
ok('Escape clears selection', await ev(`document.getElementById('lib-selbar').hidden`));

// reload: prefs persist
await send('Page.reload');
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 3`);
ok('density persists across reload', await ev(`document.querySelector('#lib-grid').classList.contains('dens-compact')`));
ok('dates stay on across reload', await ev(`document.querySelector('#lib-dates').checked === true`));

// large synthetic library (~800 extra) to check chunked/lazy rendering
const seed = await ev(`(async () => {
  const blob = await (await fetch('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=')).blob();
  const db = await new Promise((res, rej) => { const r = indexedDB.open('joy.library.v1', 2); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = db.transaction('photos', 'readwrite');
  const st = tx.objectStore('photos');
  const now = Date.now();
  for (let i = 0; i < 800; i++) {
    const id = 'syn_' + i;
    st.put({ id, preview: blob, thumb: blob, raw: false, size: 1000, originalName: 'SYN_' + String(i).padStart(4, '0') + '.jpg',
      meta: { id, file: 'SYN_' + String(i).padStart(4, '0') + '.jpg', title: 'SYN ' + String(i).padStart(4, '0'), width: 4, height: 3, time: now - i * 60000, added: now - i * 60000, raw: false } });
  }
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close();
  return true;
})()`);
ok('seeded synthetic records', seed === true);
const t0 = Date.now();
await send('Page.reload');
const first = await poll(`document.querySelectorAll('#lib-grid > .card').length`, 30000);
const firstMs = Date.now() - t0;
await wait(2500);
const total = await ev(`document.querySelectorAll('#lib-grid > .card').length`);
ok('large grid paints incrementally', first >= 40 && total > first, `first ${first} (${firstMs}ms) total ${total}`);
ok('all ~800 cards present', total >= 800, String(total));
ok('cards use content-visibility', /auto/.test(await ev(`getComputedStyle(document.querySelector('#lib-grid > .card')).contentVisibility`)));
const asyncAll = await ev(`[...document.querySelectorAll('#lib-grid img')].every((i) => i.decoding === 'async')`);
ok('grid images decode async (no blocking full-res)', asyncAll);
const srcKind = await ev(`(() => { const s = [...document.querySelectorAll('#lib-grid img')].map((i) => i.getAttribute('src') || ''); return { blob: s.filter((x) => x.startsWith('blob:')).length, n: s.length }; })()`);
ok('grid uses cached thumb object URLs', srcKind.blob === srcKind.n, JSON.stringify(srcKind));
ok('grid render under 20s for 800', firstMs < 20000, String(firstMs));

console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
