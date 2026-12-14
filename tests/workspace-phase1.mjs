import fs from 'node:fs';
setTimeout(() => { console.log("TIMEOUT"); process.exit(2); }, 420000);

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const DIR = '/tmp/joy_imports/';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fails.push(n + (x ? ' — ' + x : '')); console.log('FAIL', n, x); } };

const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (method, params = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method, params })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));

const ctx = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx });
const list = await (await fetch('http://127.0.0.1:9223/json')).json();
const page = list.find((t) => t.id === targetId);
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('ERR ' + m.params.args.map((a) => a.value || a.description).join(' '));
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (expr, ms = 30000, every = 200) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(expr).catch(() => false); if (v) return v; await wait(every); } throw new Error('poll: ' + expr); };
const rectOf = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
const mouse = async (x, y, { modifiers = 0, click = true } = {}) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, modifiers });
  if (click) { await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, modifiers }); }
  await wait(120);
};
const clickSel = async (sel, modifiers = 0) => {
  if (!modifiers) {
    const hit = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (!hit) throw new Error('no element ' + sel);
    await wait(180);
    return;
  }
  const r = await poll(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return b.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`, 15000);
  await mouse(r.x, r.y, { modifiers });
};
const key = async (k, code, vk, modifiers = 0) => {
  await ev(`(document.activeElement && document.activeElement.blur(), true)`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await wait(250);
};
const setFiles = async (files) => {
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
  await send('DOM.setFileInputFiles', { files, nodeId });
};
const LS = (k) => ev(`JSON.parse(localStorage.getItem(${JSON.stringify(k)}) || 'null')`);
const cards = () => ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, loose: document.querySelectorAll('#lib-grid .lib-loose').length, pairs: document.querySelectorAll('#lib-grid .pair-badge').length, empty: document.querySelector('#lib-grid .lib-empty')?.innerText || '' })`);
const slideTo = async (keyName, ratio) => {
  await poll(`!!document.querySelector('.slider[data-key="${keyName}"] .track')`, 30000);
  let last = null;
  for (let i = 0; i < 12; i++) {
    last = await ev(`(() => {
      const s = document.querySelector('.slider[data-key="${keyName}"]');
      s.scrollIntoView({ block: 'center', behavior: 'instant' });
      const b = s.querySelector('.track').getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, ih: window.innerHeight };
    })()`);
    if (last && last.w > 20 && last.y > 56 && last.y + last.h < last.ih - 14) {
      await mouse(last.x + last.w * ratio, last.y + last.h / 2);
      await wait(650);
      return;
    }
    await wait(500);
  }
  throw new Error('slider unreachable: ' + keyName + ' ' + JSON.stringify(last));
};
const editOf = async (pid) => (await LS('joy.edits.v1'))?.[pid] || null;

await send('Page.navigate', { url: `${BASE}?skipintro=1&t=${Date.now()}#/library` });
await poll(`document.readyState === 'complete' && document.querySelector('#lib-grid')`, 45000);
await poll(`document.querySelector('#joy-file-input')`, 20000);
await wait(1200);

const fresh = await ev(`({ nav: [...document.querySelectorAll('#lib-nav .lnav')].map(b => b.dataset.libview), empty: document.querySelector('#lib-grid .lib-empty')?.innerText || '', cards: document.querySelectorAll('#lib-grid .card').length, lang: document.documentElement.lang })`);
ok('P1 nav has four collections', JSON.stringify(fresh.nav) === '["all","recent","trash","edited"]', JSON.stringify(fresh.nav));
ok('P2 fresh profile → empty Library state', fresh.cards === 0 && /no library|import/i.test(fresh.empty), JSON.stringify({ cards: fresh.cards }));
ok('P3 no trashed/VC/history seeded', (await LS('joy.trash.v1')) === null && (await LS('joy.vcopies.v1')) === null && (await LS('joy.hist.v1')) === null);

await setFiles([DIR + 'IMG_2001.CR3', DIR + 'IMG_2001.JPG', DIR + 'mix39a.jpg', DIR + 'mix39b.jpg']);
await poll(`document.querySelectorAll('#lib-grid .card').length >= 3`, 90000);
await poll(`[...document.querySelectorAll('#lib-grid img')].every(i => i.naturalWidth > 0)`, 40000);
await wait(600);
let g = await cards();
ok('P4 four imported files render as 3 cards (pair grouped)', g.cards === 3 && g.pairs === 1, JSON.stringify(g));
const via = await ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].map(c => ({ id: c.dataset.pid, t: c.title, badge: c.querySelector('.pair-badge')?.textContent || '' }))`);
ok('P5 pair card carries format badge', via.some((c) => /CR3/.test(c.badge) && /JPG/.test(c.badge)), JSON.stringify(via));
const pairKey = await ev(`document.querySelector('#lib-grid .pair-split')?.dataset.pairSplit || ''`);
ok('P6 pair key recorded', !!pairKey, pairKey);

await clickSel('#lib-more');
await clickSel('[data-rawmode="raw"]');
await poll(`document.querySelectorAll('#lib-grid .card').length === 1`, 8000);
const rawOnly = await ev(`({ n: document.querySelectorAll('#lib-grid .card').length, pairs: document.querySelectorAll('#lib-grid .pair-badge').length, title: document.querySelector('#lib-grid .lib-loose')?.title || '' })`);
ok('P7 RAW only shows just the RAW file, unpaired', rawOnly.n === 1 && rawOnly.pairs === 0 && /\.CR3$/i.test(rawOnly.title), JSON.stringify(rawOnly));
await clickSel('#lib-more');
await clickSel('[data-rawmode="jpg"]');
await poll(`document.querySelectorAll('#lib-grid .card').length === 3`, 8000);
const jpgOnly = await ev(`({ n: document.querySelectorAll('#lib-grid .card').length, pairs: document.querySelectorAll('#lib-grid .pair-badge').length })`);
ok('P8 JPEG only shows the three JPEGs, unpaired', jpgOnly.n === 3 && jpgOnly.pairs === 0, JSON.stringify(jpgOnly));
await clickSel('#lib-more');
await clickSel('[data-rawmode="both"]');
await poll(`document.querySelectorAll('#lib-grid .pair-badge').length === 1 && document.querySelectorAll('#lib-grid .card').length === 3`, 8000);
ok('P8b RAW + JPEG regroups the matching capture', true);

await clickSel('[data-libview="recent"]');
await wait(400);
const recent = await ev(`({ active: document.querySelector('[data-libview="recent"]').classList.contains('active'), cards: document.querySelectorAll('#lib-grid .card').length, head: document.querySelector('#lib-intro h2')?.textContent || '' })`);
ok('P9 Recently Added lists imported photos', recent.active && recent.cards === 3 && /Recently Added/.test(recent.head), JSON.stringify(recent));
await clickSel('[data-libview="all"]');
await wait(300);

// Open the a photo and set exposure via slider
const ids = await ev(`(async () => { return [...document.querySelectorAll('#lib-grid .lib-loose')].map(c => c.dataset.pid); })()`);
const mixA = ids.find((_, i) => true);
const openMix = async (needle) => {
  await ev(`(() => { const c = [...document.querySelectorAll('#lib-grid .lib-loose')].find(x => new RegExp(${JSON.stringify(needle)}, 'i').test(x.title)); if (c) c.click(); return !!c; })()`);
};
await openMix('mix39a');
await poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas').width > 300`, 45000);
await wait(900);
const opened = await ev(`({ title: document.querySelector('#photo-title')?.textContent || '', strip: document.querySelectorAll('#filmstrip .strip-item').length })`);
ok('P10 Library card opens Develop with filmstrip', opened.strip >= 4, JSON.stringify(opened));

await slideTo('exposure', 0.75);
let eA = await editOf(ids.find((x) => /mix39a/.test(x)) || '');
const srcId = await ev(`document.querySelector('#filmstrip .strip-item.active')?.dataset.id || ''`);
eA = await editOf(srcId);
ok('P11 exposure slider writes an edit', !!eA && eA.exposure > 0, JSON.stringify(eA && { exposure: eA.exposure }));
const hNow = (await LS('joy.hist.v1'))?.[srcId];
ok('P12 edit history records the slider step', !!hNow && hNow.stack.length >= 2 && hNow.stack[hNow.idx].label === 'slider.exposure', JSON.stringify(hNow && hNow.stack.map((s) => s.label)));

await key('z', 'KeyZ', 90, 4);
let eUndo = await editOf(srcId);
ok('P13 Cmd+Z undoes the edit', !!eUndo && eUndo.exposure === 0, JSON.stringify(eUndo && { exposure: eUndo.exposure }));
await key('Z', 'KeyZ', 90, 12); // meta + shift
eA = await editOf(srcId);
ok('P14 Cmd+Shift+Z redoes the edit', !!eA && eA.exposure > 0, JSON.stringify(eA && { exposure: eA.exposure }));

// Copy settings and paste to current + a ctrl-clicked second photo
await clickSel('#btn-copy');
await poll(`document.querySelector('#cp-groups')`, 8000);
const groups = await ev(`document.querySelectorAll('#cp-groups input').length`);
ok('P15 copy dialog lists 11 engine groups', groups === 11, String(groups));
await clickSel('#cp-all');
await wait(300);
ok('P16 copy closes dialog and confirms', await ev(`document.querySelector('#modal').hidden === true`));

const otherId = await ev(`(() => { const items = [...document.querySelectorAll('#filmstrip .strip-item')]; const o = items.find(i => /mix39b/i.test(i.title)); return o ? o.dataset.id : ''; })()`);
await ev(`(() => { const el = document.querySelector('#filmstrip .strip-item[data-id=${JSON.stringify(otherId)}]'); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })); return true; })()`);
await wait(300);
const sel = await ev(`({ selected: document.querySelectorAll('#filmstrip .strip-item.selected').length, current: document.querySelector('#filmstrip .strip-item.active')?.dataset.id || '' })`);
ok('P17 ctrl-click adds a second target without switching', sel.selected === 1 && sel.current === srcId, JSON.stringify(sel));

await clickSel('#btn-paste');
await poll(`document.querySelector('#cp-targets')`, 8000);
const pasteUi = await ev(`({ rows: document.querySelectorAll('#cp-targets [data-paste-target]').length, go: document.querySelector('#cp-p-go')?.textContent || '' })`);
ok('P18 paste dialog counts both targets', pasteUi.rows === 2 && /2/.test(pasteUi.go), JSON.stringify(pasteUi));
await clickSel('#cp-p-go');
await wait(700);
const eOther = await editOf(otherId);
ok('P19 paste applied the copied exposure to the second photo', !!eOther && Math.abs(eOther.exposure - eA.exposure) < 0.01, JSON.stringify({ a: eA?.exposure, b: eOther?.exposure }));
const hOther = (await LS('joy.hist.v1'))?.[otherId];
ok('P20 paste created a history entry on the target', !!hOther && hOther.stack.some((s) => s.label === 'cp.pasted'), JSON.stringify(hOther && hOther.stack.map((s) => s.label)));

await clickSel(`#filmstrip .strip-item[data-id="${otherId}"]`);
await poll(`document.querySelector('#filmstrip .strip-item.active')?.dataset.id === ${JSON.stringify(otherId)}`, 8000);
await wait(500);
await key('z', 'KeyZ', 90, 4);
const eOtherUndo = await editOf(otherId);
ok('P21 undo on the target reverts the paste', !!eOtherUndo && eOtherUndo.exposure === 0, JSON.stringify(eOtherUndo && { exposure: eOtherUndo.exposure }));

// Paste only Light: the target's white balance must stay untouched
await slideTo('temp', 0.8);
const eTemp = await editOf(otherId);
ok('P21b target white balance changed', !!eTemp && eTemp.temp > 0, JSON.stringify(eTemp && { temp: eTemp.temp }));
await clickSel(`#filmstrip .strip-item[data-id="${srcId}"]`);
await poll(`document.querySelector('#filmstrip .strip-item.active')?.dataset.id === ${JSON.stringify(srcId)}`, 8000);
await wait(400);
await clickSel('#btn-copy');
await poll(`document.querySelector('#cp-groups')`, 8000);
await ev(`(() => { for (const i of document.querySelectorAll('#cp-groups input')) i.checked = i.value === 'light'; return [...document.querySelectorAll('#cp-groups input')].filter(i => i.checked).length; })()`);
await clickSel('#cp-sel');
await wait(300);
await ev(`(() => { const el = document.querySelector('#filmstrip .strip-item[data-id=${JSON.stringify(otherId)}]'); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })); return true; })()`);
await clickSel('#btn-paste');
await poll(`document.querySelector('#cp-paste-groups')`, 8000);
const subset = await ev(`[...document.querySelectorAll('#cp-paste-groups input')].map(i => i.value)`);
ok('P21c paste dialog only offers the copied group', JSON.stringify(subset) === '["light"]', JSON.stringify(subset));
await clickSel('#cp-p-go');
await wait(700);
const eT2 = await editOf(otherId);
ok('P21d paste applies Light and preserves the target white balance', !!eT2 && Math.abs(eT2.exposure - eA.exposure) < 0.01 && Math.abs(eT2.temp - eTemp.temp) < 0.01, JSON.stringify({ exposure: eT2?.exposure, temp: eT2?.temp }));

// Virtual copies
await clickSel(`#filmstrip .strip-item[data-id="${srcId}"]`);
await poll(`document.querySelector('#filmstrip .strip-item.active')?.dataset.id === ${JSON.stringify(srcId)}`, 8000);
await clickSel('#btn-versions');
await poll(`document.querySelector('.vlist .vrow')`, 8000);
const vRows = await ev(`document.querySelectorAll('.vlist .vrow').length`);
ok('P22 versions dialog starts with the original only', vRows === 1, String(vRows));
await clickSel('#vc-new');
await poll(`document.querySelectorAll('#filmstrip .strip-item.vc').length === 1`, 12000);
await wait(900);
const vcId = await ev(`document.querySelector('#filmstrip .strip-item.vc')?.dataset.id || ''`);
ok('P23 virtual copy materializes with badge and opens', !!vcId && vcId.startsWith(srcId + '_vc_'), vcId);
const vReg = await LS('joy.vcopies.v1');
ok('P24 registry stores a name for the copy', !!vReg?.[srcId]?.[0]?.name, JSON.stringify(vReg && Object.keys(vReg)));

await slideTo('exposure', 0.2);
const eVC = await editOf(vcId);
const eBaseNow = await editOf(srcId);
ok('P25 virtual copy edits are independent', !!eVC && eVC.exposure < 0 && Math.abs(eBaseNow.exposure - eA.exposure) < 0.01, JSON.stringify({ vc: eVC?.exposure, base: eBaseNow?.exposure }));

await clickSel('#btn-versions');
await poll(`document.querySelector('.vlist .vrow')`, 8000);
await poll(`document.querySelectorAll('.vlist .vrow').length === 2`, 6000);
const figs = await ev(`document.querySelectorAll('#vcmp .vfig img').length`);
ok('P26 versions strip renders real engine previews', figs === 2, String(figs));
await clickSel('.vlist .vrow.cur [data-vren]');
await poll(`document.querySelector('#vrn-name')`, 6000);
await ev(`(() => { const i = document.querySelector('#vrn-name'); i.value = 'Warm'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await clickSel('#vrn-save');
await wait(700);
const vReg2 = await LS('joy.vcopies.v1');
ok('P27 rename persists in the registry', vReg2?.[srcId]?.[0]?.name === 'Warm', JSON.stringify(vReg2));

// Refresh: virtual copies, edits and history must survive boot
await send('Page.navigate', { url: `${BASE}?skipintro=1&t=${Date.now()}#/edit/${srcId}` });
await poll(`document.readyState === 'complete' && document.querySelector('#filmstrip .strip-item')`, 45000);
await poll(`document.querySelectorAll('#filmstrip .strip-item.vc').length === 1`, 20000);
await wait(800);
const afterReload = await ev(`({ vc: document.querySelectorAll('#filmstrip .strip-item.vc').length, base: !!document.querySelector('#filmstrip .strip-item.active[data-id="${srcId}"]'), vcTitle: document.querySelector('#filmstrip .strip-item.vc')?.title || '' })`);
const histReload = (await LS('joy.hist.v1'))?.[srcId];
ok('P28 refresh restores the virtual copy and edit history', afterReload.vc === 1 && /Warm/.test(afterReload.vcTitle) && histReload && histReload.stack.some((s) => s.label === 'slider.exposure'), JSON.stringify(afterReload));
const vcId2 = await ev(`document.querySelector('#filmstrip .strip-item.vc')?.dataset.id || ''`);
const vcEditReload = await editOf(vcId2);
ok('P29 refresh restores the independent copy edit', !!vcEditReload && vcEditReload.exposure < 0, JSON.stringify(vcEditReload && { exposure: vcEditReload.exposure }));

await clickSel('#btn-versions');
await poll(`document.querySelector('.vlist [data-vdel]')`, 8000);
await clickSel('.vlist [data-vdel]');
await poll(`document.querySelector('#vd-yes')`, 6000);
await clickSel('#vd-yes');
await wait(800);
const afterDel = await ev(`({ vc: document.querySelectorAll('#filmstrip .strip-item.vc').length, active: document.querySelector('#filmstrip .strip-item.active')?.dataset.id || '', base: !![...document.querySelectorAll('#filmstrip .strip-item')].find(i => i.dataset.id === ${JSON.stringify(srcId)}) })`);
const vReg3 = await LS('joy.vcopies.v1');
ok('P29b deleting the copy keeps the original', afterDel.vc === 0 && afterDel.base && (!vReg3 || !vReg3[srcId]), JSON.stringify({ afterDel, vReg3 }));
ok('P29c original edits survive the copy deletion', Math.abs(((await editOf(srcId))?.exposure ?? 0) - eA.exposure) < 0.01);

// Library: trash → restore → purge
await clickSel('[data-tab="library"]');
await poll(`!document.querySelector('#view-library').hidden`, 8000);
await wait(500);
const targetCard = await ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].find(c => c.dataset.pid === ${JSON.stringify(otherId)}) ? ${JSON.stringify(otherId)} : [...document.querySelectorAll('#lib-grid .lib-loose')][0]?.dataset.pid`);
await clickSel(`#lib-grid .lib-loose[data-pid="${targetCard}"] .selbox`);
await wait(300);
const selbar = await ev(`({ hidden: document.querySelector('#lib-selbar').hidden, count: document.querySelector('#lib-sel-count')?.textContent || '' })`);
ok('P30 selecting a card opens the selection bar', !selbar.hidden && /1/.test(selbar.count), JSON.stringify(selbar));
await clickSel('#lib-sel-remove');
await wait(900);
const trashNow = await LS('joy.trash.v1');
const afterRemove = await cards();
ok('P31 Remove from Library moves the imported copy to Recently Deleted', !!trashNow?.[targetCard]?.at && afterRemove.cards === 2, JSON.stringify({ trash: Object.keys(trashNow || {}), cards: afterRemove.cards }));
const recStill = await ev(`new Promise((res) => { const r = indexedDB.open('joy.library.v1'); r.onsuccess = () => { const q = r.result.transaction('photos', 'readonly').objectStore('photos').get(${JSON.stringify(targetCard)}); q.onsuccess = () => res(!!q.result); q.onerror = () => res('err'); }; r.onerror = () => res('openfail'); })`);
ok('P32 removed copy is retained in IndexedDB for restore', recStill === true, String(recStill));

await clickSel('[data-libview="trash"]');
await poll(`document.querySelector('#lib-grid .trash-card')`, 10000);
const trashUi = await ev(`({ cards: document.querySelectorAll('#lib-grid .trash-card').length, when: document.querySelector('#lib-grid .trash-when')?.textContent || '', head: document.querySelector('#lib-intro h2')?.textContent || '' })`);
ok('P33 Recently Deleted shows the copy with deletion date', trashUi.cards === 1 && /\d{4}-\d{2}-\d{2}/.test(trashUi.when) && /Recently Deleted/.test(trashUi.head), JSON.stringify(trashUi));
await clickSel(`#lib-grid [data-trash-restore="${targetCard}"]`);
await wait(1200);
await clickSel('[data-libview="all"]');
await wait(500);
const restored = await cards();
const trashAfterRestore = await LS('joy.trash.v1');
ok('P34 Restore returns the photo to the Library', restored.cards >= 3 && !trashAfterRestore?.[targetCard], JSON.stringify({ cards: restored.cards }));

await clickSel(`#lib-grid .lib-loose[data-pid="${targetCard}"] .selbox`);
await clickSel('#lib-sel-remove');
await wait(800);
await clickSel('[data-libview="trash"]');
await poll(`document.querySelector('#lib-grid [data-trash-purge]')`, 10000);
await clickSel('#lib-grid [data-trash-purge]');
await poll(`document.querySelector('#tp-confirm')`, 8000);
const purgePh = await ev(`document.querySelector('#tp-confirm')?.placeholder || ''`);
ok('P35 permanent delete asks for typed confirmation', /DELETE/i.test(purgePh), purgePh);
await ev(`(() => { const i = document.querySelector('#tp-confirm'); i.value = 'DELETE'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await wait(200);
await clickSel('#tp-go');
await wait(1200);
const purged = await ev(`({ empty: document.querySelector('#lib-grid .lib-empty')?.innerText || '', cards: document.querySelectorAll('#lib-grid .trash-card').length })`);
const recGone = await ev(`new Promise((res) => { const r = indexedDB.open('joy.library.v1'); r.onsuccess = () => { const q = r.result.transaction('photos', 'readonly').objectStore('photos').get(${JSON.stringify(targetCard)}); q.onsuccess = () => res(!q.result); q.onerror = () => res('err'); }; r.onerror = () => res('openfail'); })`);
const editsNow = await LS('joy.edits.v1');
ok('P36 purge empties Recently Deleted and erases the browser copy', purged.cards === 0 && recGone === true && !(targetCard in (editsNow || {})), JSON.stringify({ purged, recGone, edited: targetCard in (editsNow || {}) }));

// Pair expand modal
await clickSel('[data-libview="all"]');
await poll(`document.querySelector('#lib-grid [data-pair-split]')`, 8000);
await clickSel('#lib-grid [data-pair-split]');
await poll(`document.querySelector('.vlist .vrow')`, 8000);
const pairModal = await ev(`({ rows: document.querySelectorAll('.vlist .vrow').length, txt: [...document.querySelectorAll('.vlist .vname')].map(e => e.textContent).join(',') })`);
ok('P37 pair modal lists both files separately', pairModal.rows === 2 && /CR3/.test(pairModal.txt) && /JPG/.test(pairModal.txt), JSON.stringify(pairModal));
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('/tmp/joy40-phase1.png', Buffer.from(shot.data, 'base64'));

const remaining = await ev(`({ photos: document.querySelectorAll('#lib-grid .card').length, keys: Object.keys(localStorage) })`);
ok('P38 remaining originals untouched after purge', remaining.photos === 2, JSON.stringify(remaining.photos));
ok('P39 no uncaught exceptions', logs.length === 0, JSON.stringify(logs.slice(0, 4)));

console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILURES', JSON.stringify(fails, null, 2));
await send('Page.close').catch(() => {});
await bsend('Target.disposeBrowserContext', { browserContextId: ctx }).catch(() => {});
process.exit(fails.length ? 1 : 0);
