// v56 — workflow fixes & final Develop refinements (nav, soft delete + undo,
// appearance × display mode, canvas background, visual sliders, tone curve).
const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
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
let id = 0; const pend = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('ERR ' + m.params.args.map((a) => a.value || a.description).join(' '));
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fs = await import('node:fs');
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (e, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(180); } throw new Error('poll ' + e); };
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);
const key = async (k, code, vk, mods = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: code || k, windowsVirtualKeyCode: vk || 0, nativeVirtualKeyCode: vk || 0, modifiers: mods });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: code || k, windowsVirtualKeyCode: vk || 0, nativeVirtualKeyCode: vk || 0, modifiers: mods });
};
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };
const setFiles = async (files) => {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#joy-file-input' });
  await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
};

// ---------------------------------------------------------------- navigation
await send('Page.navigate', { url: BASE + '?skipintro=1#/home' });
await wait(1600);
const navDesktop = await ev(`[...document.querySelectorAll('.side-nav [data-tab]')].map((a) => ({ tab: a.dataset.tab, label: a.textContent.trim() }))`);
ok('B1 desktop navigation is Catalog → Cull → Edit → Presets', JSON.stringify(navDesktop) === JSON.stringify([{ tab: 'library', label: 'Catalog' }, { tab: 'cull', label: 'Cull' }, { tab: 'edit', label: 'Edit' }, { tab: 'presets', label: 'Presets' }]), JSON.stringify(navDesktop));
await click('.side-nav [data-tab="cull"]'); await wait(700);
const cullView = await ev(`({ hash: location.hash, shown: !document.querySelector('#view-cull').hidden, active: document.querySelector('.side-nav [data-tab="cull"]').classList.contains('active'), has: ['#f-show', '#btn-pin', '#btn-finalize', '#btn-side2', '#btn-side4', '#btn-group', '#btn-large', '#grid'].every((s) => !!document.querySelector(s)) })`);
ok('B2 Cull opens as its own destination with picking/compare/similar/side-by-side/finalize intact', cullView.hash === '#/cull' && cullView.shown && cullView.active && cullView.has, JSON.stringify(cullView));

await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await wait(600);
const navMobile = await ev(`[...document.querySelectorAll('#mnav [data-mtab]')].map((a) => a.dataset.mtab)`);
const navMobileVisible = await ev(`(() => { const m = document.querySelector('#mnav'); const cs = getComputedStyle(m); return cs.display !== 'none' && [...m.querySelectorAll('[data-mtab]')].every((a) => a.getBoundingClientRect().width > 20); })()`);
ok('B3 mobile navigation keeps the same Catalog → Cull → Edit → Presets order', JSON.stringify(navMobile) === JSON.stringify(['library', 'cull', 'edit', 'presets']) && navMobileVisible, JSON.stringify({ navMobile, navMobileVisible }));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await wait(500);

// ---------------------------------------------------------------- appearance × display mode
await ev(`location.hash = '#/settings/appearance'`); await wait(700);
const combos = {};
for (const th of ['atelier', 'studio', 'darkroom']) {
  await click(`[data-theme-choice="${th}"]`); await wait(250);
  for (const md of ['light', 'dark']) {
    await click(`[data-mode-choice="${md}"]`); await wait(350);
    combos[`${th}+${md}`] = await ev(`(() => { const cs = getComputedStyle(document.body); return { theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode, bg: cs.backgroundColor, scheme: getComputedStyle(document.documentElement).colorScheme, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() }; })()`);
  }
}
const lum = (rgb) => { const m = rgb.match(/\d+(\.\d+)?/g).map(Number); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
const sixOk = Object.entries(combos).every(([k, v]) => { const [th, md] = k.split('+'); return v.theme === th && v.mode === md; });
const bgSet = new Set(Object.values(combos).map((v) => v.bg));
const pairOk = ['atelier', 'studio', 'darkroom'].every((th) => lum(combos[`${th}+light`].bg) > lum(combos[`${th}+dark`].bg) + 60 && combos[`${th}+light`].scheme === 'light' && combos[`${th}+dark`].scheme === 'dark');
const accents = new Set(['atelier', 'studio', 'darkroom'].map((th) => combos[`${th}+dark`].accent));
ok('B4 all six appearance × display-mode combinations resolve with distinct light/dark surfaces', sixOk && bgSet.size === 6 && pairOk && accents.size === 3, JSON.stringify({ combos, bgSet: bgSet.size, pairOk, accents: accents.size }));

// persistence of appearance + mode across reload
await click('[data-theme-choice="atelier"]'); await wait(250);
await click('[data-mode-choice="dark"]'); await wait(350);
await send('Page.reload'); await wait(1500);
const persisted = await ev(`({ theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode, bg: getComputedStyle(document.body).backgroundColor })`);
ok('B5 appearance and display mode are independent and persist across reload', persisted.theme === 'atelier' && persisted.mode === 'dark' && lum(persisted.bg) < 60, JSON.stringify(persisted));

// ---------------------------------------------------------------- canvas background independence
await ev(`location.hash = '#/settings/appearance'`); await wait(600);
await click('[data-mode-choice="light"]'); await wait(300);
const canvasRead = {};
for (const c of ['dark', 'grey', 'light']) {
  await click(`[data-canvas-choice="${c}"]`); await wait(300);
  canvasRead[c] = await ev(`(() => { const cs = (s) => getComputedStyle(document.querySelector(s)); return { attr: document.documentElement.dataset.canvas, stage: cs('#stage').backgroundColor, body: getComputedStyle(document.body).backgroundColor, panel: cs('.panel').backgroundColor, topbar: cs('#side').backgroundColor }; })()`);
}
ok('B6 canvas background changes only the Develop stage, never the shell', canvasRead.dark.stage !== canvasRead.grey.stage && canvasRead.grey.stage !== canvasRead.light.stage && canvasRead.dark.body === canvasRead.light.body && canvasRead.dark.panel === canvasRead.light.panel && canvasRead.dark.topbar === canvasRead.light.topbar && canvasRead.light.body === combos['atelier+light'].bg, JSON.stringify(canvasRead));
await click('[data-canvas-choice="light"]'); await wait(250);
await send('Page.reload'); await wait(1400);
const canvasPersist = await ev(`({ canvas: document.documentElement.dataset.canvas, stage: getComputedStyle(document.querySelector('#stage')).backgroundColor, theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode })`);
ok('B7 canvas background persists independently of appearance and mode', canvasPersist.canvas === 'light' && canvasPersist.theme === 'atelier' && canvasPersist.mode === 'light' && lum(canvasPersist.stage) > 200, JSON.stringify(canvasPersist));

// ---------------------------------------------------------------- import photos
await send('Page.navigate', { url: BASE + '?skipintro=1#/library' });
await wait(1400);
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);
await setFiles(['/tmp/joy_imports/mix39a.jpg', '/tmp/joy_imports/mix39b.jpg', '/tmp/joy_imports/mix39c.jpg']);
await poll(`document.querySelectorAll('#lib-grid .card').length >= 3`, 40000);
await wait(600);
const total0 = await ev(`document.querySelectorAll('#lib-grid .card').length`);

// ---------------------------------------------------------------- delete + undo (single, button)
await ev(`document.querySelector('#lib-grid .card').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`);
await wait(300);
await click('#lib-sel-del'); await wait(700);
const del1 = await ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, modal: !document.querySelector('#modal').hidden, toast: document.querySelector('#toast').innerText, act: !!document.querySelector('#toast .toast-act'), trash: Object.keys(JSON.parse(localStorage.getItem('joy.trash.v1') || '{}')).length })`);
ok('B8 single delete needs no typed confirmation, drops the photo at once and offers Undo', del1.cards === total0 - 1 && !del1.modal && del1.act && /deleted/i.test(del1.toast) && del1.trash >= 1, JSON.stringify({ del1, total0 }));
await click('#toast .toast-act'); await wait(900);
const undo1 = await ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, trash: Object.keys(JSON.parse(localStorage.getItem('joy.trash.v1') || '{}')).length, toast: document.querySelector('#toast').innerText })`);
ok('B9 Undo restores the photograph to the Catalog', undo1.cards === total0 && undo1.trash === 0 && /restored/i.test(undo1.toast), JSON.stringify(undo1));

// multi-select delete via keyboard
await click('#lib-sel-all'); await wait(350);
const selectedN = await ev(`document.querySelectorAll('#lib-grid .card.sel, #lib-grid .lib-photo.sel, #lib-grid .lib-photo.selected').length`);
await key('Delete', 'Delete', 46); await wait(800);
const delAll = await ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, toast: document.querySelector('#toast').innerText, act: !!document.querySelector('#toast .toast-act') })`);
ok('B10 Delete key removes every selected photo in one action and reports the count', delAll.cards === 0 && delAll.act && new RegExp(`${total0} photos deleted`).test(delAll.toast), JSON.stringify({ delAll, selectedN, total0 }));
await click('#toast .toast-act'); await wait(1100);
const undoAll = await ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, toast: document.querySelector('#toast').innerText })`);
ok('B11 Undo restores the whole batch', undoAll.cards === total0 && /restored/i.test(undoAll.toast), JSON.stringify(undoAll));

// Backspace deletes too
await ev(`document.querySelector('#lib-grid .card').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`);
await wait(300);
await key('Backspace', 'Backspace', 8); await wait(700);
const delBs = await ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, act: !!document.querySelector('#toast .toast-act') })`);
ok('B12 Backspace also deletes the selection on macOS', delBs.cards === total0 - 1 && delBs.act, JSON.stringify({ delBs, total0 }));
await click('#toast .toast-act'); await wait(900);

// cull delete: one key, no modal, undo
await ev(`location.hash = '#/cull'`); await wait(900);
const cullN0 = await ev(`document.querySelectorAll('#grid .card').length`);
await key('Delete', 'Delete', 46); await wait(800);
const cullDel = await ev(`({ cards: document.querySelectorAll('#grid .card').length, modal: !document.querySelector('#modal').hidden, toast: document.querySelector('#toast').innerText, act: !!document.querySelector('#toast .toast-act') })`);
ok('B13 Cull delete is immediate with Undo and no confirmation dialog', cullDel.cards === cullN0 - 1 && !cullDel.modal && cullDel.act, JSON.stringify({ cullDel, cullN0 }));
await click('#toast .toast-act'); await wait(1000);
const cullUndo = await ev(`document.querySelectorAll('#grid .card').length`);
ok('B14 Undo restores the cull photograph', cullUndo === cullN0, JSON.stringify({ cullUndo, cullN0 }));

// Recently Deleted: permanent purge still protected by typed DELETE
await ev(`location.hash = '#/library'`); await wait(700);
await ev(`document.querySelector('#lib-grid .card').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`); await wait(250);
await click('#lib-sel-del'); await wait(600);
await click('[data-libview="trash"]'); await wait(900);
const trashCard = await ev(`document.querySelectorAll('[data-trash-purge]').length`);
await click('[data-trash-purge]'); await wait(400);
const purgeDlg = await ev(`({ open: !document.querySelector('#portal-modal, #modal').hidden, confirm: !!document.querySelector('#tp-confirm'), disabled: document.querySelector('#tp-go')?.disabled })`);
ok('B15 permanent deletion from Recently Deleted still requires typing DELETE', trashCard === 1 && purgeDlg.open && purgeDlg.confirm && purgeDlg.disabled === true, JSON.stringify({ trashCard, purgeDlg }));
await ev(`document.querySelector('#tp-cancel')?.click()`); await wait(300);
await click('[data-trash-restore]'); await wait(900);

// ---------------------------------------------------------------- visual sliders
await ev(`location.hash = '#/edit'`); await wait(1400);
await poll(`document.querySelector('#canvas') && document.querySelector('#canvas').width > 100`, 25000);
await wait(700);
const grads = await ev(`(() => {
  const bg = (k) => { const el = document.querySelector('.slider[data-key="' + k + '"]'); return el ? getComputedStyle(el.querySelector('.track'), '::before').backgroundImage : 'missing'; };
  return { temp: bg('temp'), tint: bg('tint'), exposure: bg('exposure'), contrast: bg('contrast'), highlights: bg('highlights'), shadows: bg('shadows'), whites: bg('whites'), blacks: bg('blacks'), gradeH: bg('gradeH'), gradeS: bg('gradeS'), gradeL: bg('gradeL') };
})()`);
const hasGrad = (v) => typeof v === 'string' && /linear-gradient/.test(v) && v !== 'none';
ok('B16 White Balance Temperature (blue→neutral→yellow) and Tint (green→neutral→magenta) carry real gradients', hasGrad(grads.temp) && hasGrad(grads.tint) && /rgb\(63, 127, 181\)/.test(grads.temp) && /rgb\(227, 181, 78\)/.test(grads.temp) && grads.tint.includes('rgb(79, 154, 98)') && grads.tint.includes('rgb(189, 85, 174)'), JSON.stringify({ temp: grads.temp, tint: grads.tint }));
const tones = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'];
const toneDistinct = new Set(tones.map((t) => grads[t])).size === tones.length;
ok('B17 Exposure/Contrast/Highlights/Shadows/Whites/Blacks each have their own tonal gradient', tones.every((t) => hasGrad(grads[t])) && toneDistinct && /rgb\(12, 12, 13\)/.test(grads.exposure) && /rgb\(255, 253, 243\)/.test(grads.exposure), JSON.stringify(Object.fromEntries(tones.map((t) => [t, grads[t]]))));
ok('B18 Color Grading hue slider shows the full spectrum and S/L follow the selected hue', hasGrad(grads.gradeH) && hasGrad(grads.gradeS) && hasGrad(grads.gradeL) && (grads.gradeH.match(/rgb\(/g) || []).length >= 7, JSON.stringify({ h: grads.gradeH.slice(0, 90), s: grads.gradeS, l: grads.gradeL }));
// move grading hue to ~25% of the range and re-read saturation/luminance gradients
await ev(`(() => { const el = document.querySelector('.slider[data-key="gradeH"]'); el.focus(); for (let i = 0; i < 90; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); return el.getValue(); })()`);
await wait(600);
const gradeAfter = await ev(`(() => { const el = (k) => document.querySelector('.slider[data-key="' + k + '"]'); const bg = (k) => getComputedStyle(el(k).querySelector('.track'), '::before').backgroundImage; return { hue: el('gradeH').getValue(), s: bg('gradeS'), l: bg('gradeL'), sVal: el('gradeS').getValue() }; })()`);
const exp90 = await ev(`(() => { const d = document.createElement('span'); d.style.color = 'hsl(90 95% 50%)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
ok('B19 pushing the grading hue slider repaints the saturation swatch with the chosen hue', gradeAfter.hue === 90 && gradeAfter.s !== grads.gradeS && gradeAfter.l !== grads.gradeL && gradeAfter.s.includes(exp90), JSON.stringify({ ...gradeAfter, exp90 }));

// Color Mixer gradients for every channel + hue/sat/lum semantics
const mixCh = {};
for (const ch of ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']) {
  await ev(`document.querySelector('.mix-chip[data-mix="${ch}"]').click()`); await wait(180);
  mixCh[ch] = await ev(`(() => { const bg = (k) => getComputedStyle(document.querySelector('.slider[data-key="' + k + '"] .track'), '::before').backgroundImage; return { on: document.querySelector('.mix-chip[data-mix="${ch}"]').classList.contains('on'), h: bg('mixH'), s: bg('mixS'), l: bg('mixL') }; })()`);
}
const mixOk = Object.values(mixCh).every((m) => m.on && hasGrad(m.h) && hasGrad(m.s) && hasGrad(m.l))
  && new Set(Object.values(mixCh).map((m) => m.h)).size === 8 && new Set(Object.values(mixCh).map((m) => m.s)).size === 8
  && mixCh.green.s.includes('rgb(6, 249, 6)') && mixCh.blue.s.includes('rgb(6, 107, 249)') && mixCh.red.s.includes('rgb(249, 6, 6)');
const lumOk = Object.values(mixCh).every((m) => m.l.startsWith('linear-gradient(90deg, rgb(11, 11, 13)') && m.l.includes('rgb(244, 245, 247)'));
ok('B20 all eight Color Mixer channels repaint hue, grey→saturated and dark→light gradients', mixOk && lumOk, JSON.stringify({ green: mixCh.green, blue: mixCh.blue, magenta: mixCh.magenta }));

// ---------------------------------------------------------------- tone curve
const curveUi = await ev(`({ tabs: [...document.querySelectorAll('.curve-tab')].map((b) => ({ ch: b.dataset.ch, label: b.textContent.trim(), on: b.classList.contains('on') })), presets: [...document.querySelectorAll('.curve-preset')].map((b) => b.textContent.trim()) })`);
ok('B21 tone curve exposes four real channels labelled White / R / G / B', JSON.stringify(curveUi.tabs.map((t) => t.ch)) === JSON.stringify(['rgb', 'r', 'g', 'b']) && curveUi.tabs[0].label === 'White' && curveUi.tabs[0].on, JSON.stringify(curveUi.tabs));
ok('B22 curve presets are the six curated looks, with no Linear entry', JSON.stringify(curveUi.presets) === JSON.stringify(['Soft contrast', 'S-curve', 'Low contrast', 'Medium contrast', 'High contrast', 'Matte fade']), JSON.stringify(curveUi.presets));

await ev(`window.__grab = () => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 240; c.height = 180; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 240, 180); return Array.from(g.getImageData(0, 0, 240, 180).data); }; window.__base = window.__grab(); window.__pg = []; 'ok'`);
const baseSum = await ev(`window.__base.reduce((a, b) => a + b, 0)`);
ok('B22b baseline canvas capture has real pixels to compare against', baseSum > 100000, String(baseSum));
await ev(`document.querySelector('.curve-tab[data-ch="rgb"]').scrollIntoView({ block: 'center' })`); await wait(300);
const presetStats = [];
for (let i = 0; i < curveUi.presets.length; i++) {
  await ev(`document.querySelectorAll('.curve-preset')[${i}].click()`); await wait(650);
  presetStats.push(await ev(`(() => { const a = window.__grab(); let n = 0, s = 0; const ch = [0, 0, 0]; for (let k = 0; k < a.length; k += 4) { const d0 = a[k] - window.__base[k], d1 = a[k + 1] - window.__base[k + 1], d2 = a[k + 2] - window.__base[k + 2]; if (Math.abs(d0) + Math.abs(d1) + Math.abs(d2) > 6) n++; s += Math.abs(d0) + Math.abs(d1) + Math.abs(d2); ch[0] += Math.abs(d0); ch[1] += Math.abs(d1); ch[2] += Math.abs(d2); } window.__pg.push({ n, s, ch, mean: +(s / (a.length / 4)).toFixed(2), changed: n }); return { name: document.querySelectorAll('.curve-preset')[${i}].textContent.trim(), changed: n, mean: +(s / (a.length / 4)).toFixed(2), ch: ch.map((v) => +(v / (a.length / 4)).toFixed(2)), mod: document.querySelector('.curve-tab[data-ch="rgb"]').classList.contains('mod') }; })()`));
}
await wait(300);
const pairDiffs = await ev(`(() => { const g = window.__pg; const out = []; for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) out.push(Math.abs(g[i].mean - g[j].mean) + Math.abs(g[i].changed - g[j].changed) / 5000); return out; })()`);
ok('B23 every curve preset applies a genuine, pixel-changing master curve', presetStats.every((s) => s.changed > 250 && s.mean > 1.2 && s.mod), JSON.stringify(presetStats));
ok('B24 the six presets produce meaningfully different curves', Math.min(...pairDiffs) > 0.35 && new Set(presetStats.map((s) => s.mean)).size === 6, JSON.stringify({ pairDiffs, means: presetStats.map((s) => s.mean) }));

// White modifies the composite: all three channels move, not just red
const sc = presetStats[1];
await ev(`document.querySelectorAll('.curve-preset')[1].click()`); await wait(650);
const whiteOnly = await ev(`(() => { const a = window.__grab(); const ch = [0, 0, 0]; for (let k = 0; k < a.length; k += 4) { ch[0] += Math.abs(a[k] - window.__base[k]); ch[1] += Math.abs(a[k + 1] - window.__base[k + 1]); ch[2] += Math.abs(a[k + 2] - window.__base[k + 2]); } return ch.map((v) => +(v / (a.length / 4)).toFixed(2)); })()`);
ok('B25 the White (RGB/Master) curve changes R, G and B together', whiteOnly.every((v) => v > 1.5), JSON.stringify({ whiteOnly, sc }));

// channel independence: Red curve only moves red
await ev(`document.querySelector('.curve-tab[data-ch="r"]').click()`); await wait(250);
await ev(`window.__preRed = window.__grab(); 'ok'`);
await ev(`document.querySelector('.curve-cv').scrollIntoView({ block: 'center' })`); await wait(350);
// add a bright red point via pointer at 75% x, 25% from top -> lifted red
const cvRect = await ev(`(() => { const r = document.querySelector('.curve-cv').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, inView: r.top >= 0 && r.bottom <= innerHeight }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cvRect.x + cvRect.w * 0.75, y: cvRect.y + cvRect.h * 0.25, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cvRect.x + cvRect.w * 0.75, y: cvRect.y + cvRect.h * 0.08, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cvRect.x + cvRect.w * 0.75, y: cvRect.y + cvRect.h * 0.08, button: 'left', clickCount: 1 });
await wait(800);
const redCh = await ev(`(() => { const a = window.__grab(); const b = window.__preRed || window.__base; const ch = [0, 0, 0]; for (let k = 0; k < a.length; k += 4) { ch[0] += Math.abs(a[k] - b[k]); ch[1] += Math.abs(a[k + 1] - b[k + 1]); ch[2] += Math.abs(a[k + 2] - b[k + 2]); } return ch.map((v) => +(v / (a.length / 4)).toFixed(2)); })()`);
ok('B26 the Red channel tab edits only the red response, independently of White', cvRect.inView && redCh[0] > 1 && redCh[1] < redCh[0] * 0.35 && redCh[2] < redCh[0] * 0.35, JSON.stringify({ redCh, cvRect }));

// Undo restores curve state in history; then reapply S-curve for persistence/export
await ev(`document.activeElement?.blur?.(); document.querySelector('#stage')?.focus?.(); 'ok'`); await wait(150);
await key('z', 'KeyZ', 90, 4); await wait(800);
const undone = await ev(`(() => { const a = window.__grab(); let n = 0; for (let k = 0; k < a.length; k += 4) { if (Math.abs(a[k] - window.__base[k]) + Math.abs(a[k + 1] - window.__base[k + 1]) + Math.abs(a[k + 2] - window.__base[k + 2]) > 6) n++; } return { changed: n, mods: [...document.querySelectorAll('.curve-tab.mod')].map((b) => b.dataset.ch) }; })()`);
ok('B27 Undo steps the curve edit back through editing history', undone.mods.join(',') === 'rgb' && Math.abs(undone.changed - presetStats[1].changed) < presetStats[1].changed * 0.15, JSON.stringify({ undone, sCurveChanged: presetStats[1].changed }));
// clear remaining curve edits so only the master S-curve is under test
await ev(`document.querySelector('.curve-tab[data-ch="rgb"]').click(); document.querySelectorAll('.curve-preset')[1].click()`); await wait(700);
const preReload = await ev(`(() => { const a = window.__grab(); const ch = [0, 0, 0]; for (let k = 0; k < a.length; k += 4) { ch[0] += Math.abs(a[k] - window.__base[k]); ch[1] += Math.abs(a[k + 1] - window.__base[k + 1]); ch[2] += Math.abs(a[k + 2] - window.__base[k + 2]); } return { ch: ch.map((v) => +(v / (a.length / 4)).toFixed(2)), id: location.hash.split('/')[2], href: location.href }; })()`);

// export with the white curve baked in
const dlDir = '/tmp/joy_dl_curve'; fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true });
await bsend('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true, browserContextId: ctx });
await click('#btn-export');
const waitFile = async (dir, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const f = fs.readdirSync(dir).filter((n) => !n.endsWith('.crdownload')); if (f.length) return dir + '/' + f[0]; await wait(250); } throw new Error('download timeout'); };
const fileA = await waitFile(dlDir); const bufA = fs.readFileSync(fileA);
await wait(600);
// reload and reopen the same photograph: the master curve must come back
await send('Page.reload'); await wait(2200);
await poll(`(() => { const cv = document.querySelector('#canvas'); if (!cv || cv.width < 400 || !document.querySelector('.curve-tab[data-ch="rgb"]')) return false; try { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 64, 48); const a = g.getImageData(0, 0, 64, 48).data; let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2]; return s > 1000; } catch { return false; } })()`, 30000);
await wait(900);
const reopened = await ev(`(() => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 240; c.height = 180; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 240, 180); const a = g.getImageData(0, 0, 240, 180).data; return { mods: [...document.querySelectorAll('.curve-tab.mod')].map((b) => b.dataset.ch), whiteMod: document.querySelector('.curve-tab[data-ch="rgb"]')?.classList.contains('mod'), sample: Array.from(a.slice(0, 4000)).reduce((s, v) => s + v, 0) }; })()`);
ok('B28 the White curve is restored when reopening the photograph', reopened.whiteMod === true && reopened.mods.includes('rgb'), JSON.stringify(reopened));
// compare pixels against identity by resetting the curve
await click('#curve-reset'); await wait(700);
const afterReset = await ev(`(() => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 240; c.height = 180; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 240, 180); const a = g.getImageData(0, 0, 240, 180).data; return { mods: [...document.querySelectorAll('.curve-tab.mod')].length, sample: Array.from(a.slice(0, 4000)).reduce((s, v) => s + v, 0) }; })()`);
ok('B29 resetting the curve restores the neutral linear baseline', afterReset.mods === 0 && Math.abs(afterReset.sample - reopened.sample) > 200, JSON.stringify({ reopened: reopened.sample, afterReset: afterReset.sample }));

// B30 export sanity: JPEG generated, and the White curve changes the exported file
await fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true });
await click('#btn-export');
const fileB = await waitFile(dlDir); const bufB = fs.readFileSync(fileB);
ok('B30 a full-resolution JPEG export succeeds and bakes the White curve into the file', bufA.length > 20000 && bufB.length > 20000 && !bufA.equals(bufB), JSON.stringify({ curved: bufA.length, neutral: bufB.length }));
await ev(`document.querySelectorAll('.curve-preset')[1].click()`); await wait(800);
await fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true });
await click('#btn-export');
const fileC = await waitFile(dlDir); const bufC = fs.readFileSync(fileC);
ok('B30b re-applying the White curve after reset is baked into the next export', bufC.length > 20000 && !bufC.equals(bufB), JSON.stringify({ curved: bufC.length, neutral: bufB.length }));


// ---------------------------------------------------------------- RAW photograph with the new controls
await ev(`location.hash = '#/library'`); await wait(1000);
await setFiles(['/tmp/joy_imports/IMG_2001.CR3']);
const rawCardSel = `[...document.querySelectorAll('#lib-grid .card, #lib-grid .lib-loose')].find((c) => /IMG_2001/i.test((c.title || '') + ' ' + (c.textContent || '')))`;
await poll(`!!${rawCardSel}`, 120000);
await ev(`(${rawCardSel}).click(); 'ok'`); await wait(500);
await ev(`location.hash = '#/edit'`);
await poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas') && document.querySelector('#canvas').width >= 100 && !!document.querySelector('.curve-tab[data-ch="rgb"]')`, 40000);
await wait(1400);
const rawUi = await ev(`(() => {
  const bg = (k) => { const el = document.querySelector('.slider[data-key="' + k + '"]'); return el ? getComputedStyle(el.querySelector('.track'), '::before').backgroundImage : 'missing'; };
  return {
    dims: { w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height },
    temp: bg('temp'), tint: bg('tint'), exp: bg('exposure'), contrast: bg('contrast'),
    tabs: [...document.querySelectorAll('.curve-tab')].map((b) => b.dataset.ch),
    presets: [...document.querySelectorAll('.curve-preset')].map((b) => b.textContent.trim()),
  };
})()`);
ok('B32 RAW photograph opens in Develop with the new gradient tracks and four curve channels', rawUi.dims.w >= 100 && rawUi.dims.h >= 100 && [rawUi.temp, rawUi.tint, rawUi.exp, rawUi.contrast].every((v) => /linear-gradient/.test(v)) && JSON.stringify(rawUi.tabs) === JSON.stringify(['rgb', 'r', 'g', 'b']) && rawUi.presets.length === 6, JSON.stringify(rawUi));
const rawSum = () => ev(`(() => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 64; c.height = 48; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 64, 48); const a = g.getImageData(0, 0, 64, 48).data; let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] * 3 + a[i + 1] * 5 + a[i + 2]; return s; })()`);
await click('#curve-reset'); await wait(700);
const rawNeutral = await rawSum();
await fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true });
await click('#btn-export');
const rawFileA = await waitFile(dlDir); const rawBufA = fs.readFileSync(rawFileA);
await ev(`document.querySelectorAll('.curve-preset')[1].click()`); await wait(1000);
const rawCurved = await rawSum();
ok('B33 White S-curve visibly changes the RAW render', Math.abs(rawCurved - rawNeutral) > 25000, JSON.stringify({ rawNeutral, rawCurved }));
await wait(300);
await fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true });
await click('#btn-export');
const rawFileB = await waitFile(dlDir); const rawBufB = fs.readFileSync(rawFileB);
ok('B34 RAW full-resolution JPEG export succeeds and bakes the White curve', rawBufA.length > 20000 && rawBufB.length > 20000 && !rawBufA.equals(rawBufB), JSON.stringify({ neutral: rawBufA.length, curved: rawBufB.length }));

// ---------------------------------------------------------------- Display mode: System follows the OS live
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await ev(`location.hash = '#/settings/appearance'`); await wait(600);
await click('[data-mode-choice="system"]'); await wait(450);
const sysLight = await ev(`({ mode: document.documentElement.dataset.mode, pref: JSON.parse(localStorage.getItem('joy.mode.v1')), on: document.querySelector('[data-mode-choice="system"]').classList.contains('on') })`);
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await wait(550);
const sysDark = await ev(`({ mode: document.documentElement.dataset.mode, meta: document.querySelector('meta[name="theme-color"]').getAttribute('content') })`);
ok('B35 System display mode follows the OS light/dark preference live', sysLight.mode === 'light' && sysLight.pref === 'system' && sysLight.on && sysDark.mode === 'dark', JSON.stringify({ sysLight, sysDark }));

ok('B36 no uncaught exceptions during the run', errors.length === 0, JSON.stringify(errors.slice(0, 6)));
console.log(errors.length ? 'ERRORS ' + JSON.stringify(errors.slice(0, 6)) : 'console clean');
console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILURES', JSON.stringify(fails, null, 2));
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
