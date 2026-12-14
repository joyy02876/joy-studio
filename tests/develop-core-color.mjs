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
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (e, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(150); } throw new Error('poll ' + e); };
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 }); const fs = await import('node:fs'); fs.writeFileSync('/tmp/' + name + '.jpg', Buffer.from(s.data, 'base64')); console.log('shot', name); };
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };
const canvasSum = () => ev(`(() => { const c = document.getElementById('canvas'); const d = document.createElement('canvas'); d.width = 48; d.height = 48; const x = d.getContext('2d'); x.drawImage(c, 0, 0, 48, 48); const p = x.getImageData(0, 0, 48, 48).data; let s = 0; for (let i = 0; i < p.length; i += 4) s += p[i] * 3 + p[i + 1] * 5 + p[i + 2]; return s; })()`);
const editState = () => ev(`(() => { const cur = document.querySelector('.strip-item.active')?.dataset.id; const all = JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'); return cur ? all[cur] : null; })()`);
const keySlider = (key, k, shift = false) => ev(`document.querySelector('.slider[data-key="${key}"]').dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', shiftKey: ${shift}, bubbles: true, cancelable: true })); true`);

await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`!!document.getElementById('joy-file-input')`, 30000);
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: ['/tmp/joy_imports/landscape.jpg', '/tmp/joy_imports/mix39a.jpg'], nodeId });
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 1`, 60000);
await ev(`(() => { const c = [...document.querySelectorAll('#lib-grid .lib-loose')].find(x => /landscape/i.test(x.title)); if (c) c.click(); return !!c; })()`);
await wait(400);
await ev(`location.hash = '#/edit'`);
await poll(`!document.getElementById('view-edit').hidden && !!document.querySelector('.wb-mode')`, 20000);
await poll(`/landscape/i.test(document.querySelector('.strip-item.active')?.title || '')`, 20000);
await wait(800);

const base = await ev(`({
  modes: [...document.querySelectorAll('.wb-mode')].map(b => b.textContent.trim()),
  mode: document.querySelector('.wb-mode.on')?.dataset.wb,
  pick: !!document.getElementById('wb-pick'),
  tempGrad: getComputedStyle(document.querySelector('.slider[data-key=temp] .track'), '::before').backgroundImage,
  tintGrad: getComputedStyle(document.querySelector('.slider[data-key=tint] .track'), '::before').backgroundImage,
  before: !!document.getElementById('btn-before'),
  hold: !!document.getElementById('hold-badge'),
  curvePresets: [...document.querySelectorAll('.curve-preset')].map(b => b.textContent.trim()),
  chips: [...document.querySelectorAll('.mix-chip')].map(b => b.textContent.trim()),
  gradeName: document.getElementById('grade-name')?.textContent,
  arrows: !!document.getElementById('grade-prev') && !!document.getElementById('grade-next')
})`);
ok('WB exposes As shot / Auto / Custom plus eyedropper', base.modes.join('|') === 'As shot|Auto|Custom' && base.pick, JSON.stringify(base.modes));
ok('initial WB mode is As shot', base.mode === 'shot');
ok('temperature slider has a blue-to-yellow gradient', /linear-gradient/.test(base.tempGrad) && /rgb\(63, 127, 181\)/.test(base.tempGrad) && /rgb\(227, 181, 78\)/.test(base.tempGrad), base.tempGrad);
ok('tint slider has a green-to-magenta gradient', /linear-gradient/.test(base.tintGrad) && /rgb\(79, 154, 98\)/.test(base.tintGrad) && /rgb\(189, 85, 174\)/.test(base.tintGrad), base.tintGrad);
ok('prominent Before button is gone, hold badge exists', !base.before && base.hold);
ok('curve presets are the six curated looks and Linear is not listed', base.curvePresets.join('|') === 'Soft contrast|S-curve|Low contrast|Medium contrast|High contrast|Matte fade', base.curvePresets.join('|'));
ok('eight named mixer chips', base.chips.length === 8 && /Aqua/.test(base.chips.join('|')) && /Magenta/.test(base.chips.join('|')), base.chips.join('|'));
ok('grading wheel has arrows and an active-range label', base.arrows && base.gradeName === 'Shadows', `${base.gradeName} ${base.arrows}`);
const wheelGeo = await ev(`(() => { const c = document.querySelector('.grade-wheel'); const r = c.getBoundingClientRect(); return { aw: c.width, ah: c.height, w: Math.round(r.width), h: Math.round(r.height) }; })()`);
ok('grading wheel renders circular (square canvas)', wheelGeo.aw === wheelGeo.ah && Math.abs(wheelGeo.w - wheelGeo.h) <= 1, JSON.stringify(wheelGeo));

const sum0 = await canvasSum();
await ev(`document.querySelector('.wb-mode[data-wb="auto"]').click()`);
await wait(700);
const auto = await ev(`({ mode: document.querySelector('.wb-mode.on')?.dataset.wb, note: document.getElementById('wb-note').textContent, temp: document.querySelector('.slider[data-key=temp] output').textContent, tint: document.querySelector('.slider[data-key=tint] output').textContent })`);
const sumAuto = await canvasSum();
const stAuto = await editState();
ok('Auto WB computes a real correction and marks the mode', auto.mode === 'auto' && stAuto.wbMode === 'auto' && Number.isFinite(stAuto.temp) && Number.isFinite(stAuto.tint), JSON.stringify(auto));
ok('Auto WB changes the rendered photograph', sumAuto !== sum0, `${sum0} -> ${sumAuto}`);
ok('Auto WB note is shown', /Calculated/.test(auto.note), auto.note);
await shot('p1_wb_auto');

await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`);
await wait(500);
const und = await ev(`({ mode: document.querySelector('.wb-mode.on')?.dataset.wb, temp: document.querySelector('.slider[data-key=temp] output').textContent, tint: document.querySelector('.slider[data-key=tint] output').textContent })`);
ok('Ctrl+Z restores the pre-Auto white balance', und.mode === 'shot' && und.temp === '0' && und.tint === '0', JSON.stringify(und));

await ev(`document.querySelector('.wb-mode[data-wb="shot"]').click()`);
await wait(400);
ok('As shot resets temperature and tint', (await editState()).temp === 0 && (await editState()).tint === 0);

const rect = await ev(`(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await ev(`document.getElementById('wb-pick').click()`);
const armed = await ev(`({ on: document.getElementById('wb-pick').classList.contains('on'), stage: document.getElementById('stage').classList.contains('picking-wb') })`);
ok('eyedropper arms and switches the cursor', armed.on && armed.stage, JSON.stringify(armed));
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
await wait(600);
const eyed = await ev(`({ mode: document.querySelector('.wb-mode.on')?.dataset.wb, armed: document.getElementById('wb-pick').classList.contains('on') })`);
const stEye = await editState();
ok('eyedropper samples the photo, sets Custom and disarms', eyed.mode === 'custom' && !eyed.armed && stEye.wbMode === 'custom', JSON.stringify(eyed));

await keySlider('temp', 'ArrowRight', true);
await wait(400);
ok('manual temperature change switches WB to Custom', (await editState()).wbMode === 'custom', JSON.stringify(await editState()));

// Tone curve presets
const sumPreCurve = await canvasSum();
await ev(`document.querySelector('[data-curve-preset="scurve"]').click()`);
await wait(500);
const sCurve = await ev(`(() => { const cur = document.querySelector('.strip-item.active')?.dataset.id; const e = JSON.parse(localStorage.getItem('joy.edits.v1'))[cur]; return e.curves.rgb; })()`);
ok('S-curve preset writes a real curve configuration', Array.isArray(sCurve) && sCurve.length === 5 && Math.abs(sCurve[1][1] - 0.11) < 0.001 && Math.abs(sCurve[3][1] - 0.89) < 0.001, JSON.stringify(sCurve));
const sumCurve = await canvasSum();
ok('S-curve preset changes the rendered photograph', sumCurve !== sumPreCurve, `${sumPreCurve} -> ${sumCurve}`);
await ev(`document.getElementById('curve-reset').click()`);
await wait(500);
const lin = await ev(`(() => { const cur = document.querySelector('.strip-item.active')?.dataset.id; const e = JSON.parse(localStorage.getItem('joy.edits.v1'))[cur]; return e.curves; })()`);
const isId = (pts) => pts.every(([x, y]) => Math.abs(x - y) < 0.002);
ok('Curve reset restores identity curves (the default neutral state)', isId(lin.rgb) && isId(lin.r) && isId(lin.g) && isId(lin.b), JSON.stringify(lin.rgb));
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`);
await wait(500);
const undoCurve = await ev(`(() => { const cur = document.querySelector('.strip-item.active')?.dataset.id; const e = JSON.parse(localStorage.getItem('joy.edits.v1'))[cur]; return e.curves.rgb; })()`);
ok('curve preset apply is undoable', Array.isArray(undoCurve) && Math.abs(undoCurve[1][1] - 0.11) < 0.001 && Math.abs(undoCurve[3][1] - 0.89) < 0.001, JSON.stringify(undoCurve));

// Mixer gradients
const gradRed = await ev(`getComputedStyle(document.querySelector('.slider[data-key=mixH] .track'), '::before').backgroundImage`);
await ev(`document.querySelector('.mix-chip[data-mix="green"]').click()`);
await wait(300);
const gradGreen = await ev(`getComputedStyle(document.querySelector('.slider[data-key=mixH] .track'), '::before').backgroundImage`);
const gradSat = await ev(`getComputedStyle(document.querySelector('.slider[data-key=mixS] .track'), '::before').backgroundImage`);
const gradLum = await ev(`getComputedStyle(document.querySelector('.slider[data-key=mixL] .track'), '::before').backgroundImage`);
ok('mixer hue gradient follows the selected channel', gradRed !== gradGreen && /rgb\(13, 242, 13\)/.test(gradGreen), gradGreen);
ok('mixer saturation and luminance gradients are painted', /linear-gradient/.test(gradSat) && /linear-gradient/.test(gradLum) && /rgb\(11, 11, 13\)/.test(gradLum), gradLum);
await ev(`document.querySelector('.slider[data-key="mixH"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))`);
await wait(350);
const mix = await editState();
ok('mixer slider still writes the selected channel', mix.hsl.green.h === 5, JSON.stringify(mix.hsl.green));

// Grading navigation
await ev(`document.getElementById('grade-next').click()`);
await wait(250);
const g2 = await ev(`document.getElementById('grade-name').textContent`);
await ev(`document.getElementById('grade-prev').click()`);
await wait(250);
const g1 = await ev(`document.getElementById('grade-name').textContent`);
const nav = await ev(`document.querySelector('.grade-nav').dispatchEvent(new WheelEvent('wheel', { deltaX: 90, deltaY: 2, bubbles: true, cancelable: true })); true`);
await wait(350);
const g3 = await ev(`document.getElementById('grade-name').textContent`);
ok('grading arrows and horizontal trackpad step ranges', g2 === 'Midtones' && g1 === 'Shadows' && g3 === 'Midtones', `${g1}|${g2}|${g3}`);
await ev(`document.querySelector('.slider[data-key="gradeH"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))`);
await wait(400);
const grade = await editState();
ok('direct numeric grading control writes the active wheel', grade.grading.midtones.h === 5, JSON.stringify(grade.grading.midtones));
await shot('p1_curve_grading');

// Press-and-hold original
await ev(`document.querySelector('.wb-mode[data-wb="shot"]').click()`);
await wait(300);
for (let i = 0; i < 16; i++) await keySlider('exposure', 'ArrowRight', true);
await wait(700);
const editedSum = await canvasSum();
const editsBeforeHold = await ev(`localStorage.getItem('joy.edits.v1')`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
await wait(350);
const hold = await ev(`({ cls: document.getElementById('stage').classList.contains('holding-orig'), badge: !document.getElementById('hold-badge').hidden })`);
const holdSum = await canvasSum();
const editsDuring = await ev(`localStorage.getItem('joy.edits.v1')`);
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
await wait(450);
const released = await ev(`({ cls: document.getElementById('stage').classList.contains('holding-orig'), badge: document.getElementById('hold-badge').hidden })`);
const afterSum = await canvasSum();
const editsAfter = await ev(`localStorage.getItem('joy.edits.v1')`);
ok('press-and-hold shows the original rendering', hold.cls && hold.badge && holdSum !== editedSum, `${editedSum} vs ${holdSum}`);
ok('releasing restores the edited rendering', !released.cls && released.badge && afterSum === editedSum, `${released.cls} ${afterSum}/${editedSum}`);
ok('holding never modifies the edit state', editsDuring === editsBeforeHold && editsAfter === editsBeforeHold, `${editsBeforeHold === editsDuring}/${editsBeforeHold === editsAfter}`);

// Persistence across reload
await ev(`document.querySelector('.wb-mode[data-wb="auto"]').click()`);
await wait(600);
await shot('p1_hold_after');
const persisted = await editState();
await send('Page.reload');
await poll(`!document.getElementById('view-edit').hidden && !!document.querySelector('.wb-mode')`, 30000);
await wait(900);
const reload = await ev(`({ mode: document.querySelector('.wb-mode.on')?.dataset.wb, temp: document.querySelector('.slider[data-key=temp] output').textContent, tint: document.querySelector('.slider[data-key=tint] output').textContent })`);
ok('WB mode and values survive a reload', reload.mode === 'auto' && reload.temp === `${persisted.temp > 0 ? '+' : ''}${persisted.temp}` && reload.tint === `${persisted.tint > 0 ? '+' : ''}${persisted.tint}`, JSON.stringify({ reload, persisted }));

// mobile pass: no overflow, picker reachable
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await wait(600);
const mob = await ev(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, wb: !!document.querySelector('.wb-mode'), overflow: document.documentElement.scrollWidth <= innerWidth })`);
ok('390 px Develop has no horizontal overflow', mob.overflow && mob.wb, JSON.stringify(mob));
await shot('p1_mobile');

ok('no console errors', errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e)).length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
