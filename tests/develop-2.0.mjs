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
const poll = async (e, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(150); } throw new Error('poll ' + e); };
const click = async (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

await send('Page.navigate', { url: BASE + '?skipintro=1#/edit' });
await wait(1800);
const doc = await send('DOM.getDocument');
const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: ['/tmp/joy_imports/landscape.jpg'] });
await wait(3600);
await poll(`document.querySelector('#canvas').width > 100`, 20000);
await wait(600);

const grab = () => ev(`window.__grab()`);
const diff = () => ev(`(() => { const a = window.__grab(); let n = 0, s = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - window.__base[i]) + Math.abs(a[i+1] - window.__base[i+1]) + Math.abs(a[i+2] - window.__base[i+2]); if (d > 6) n++; s += d; } return { changed: n, mean: +(s / (a.length / 4)).toFixed(2) }; })()`);
const setMax = (key) => ev(`(() => { const el = document.querySelector('.slider[data-key="${key}"]'); if (!el) return 'missing'; el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); return el.getValue(); })()`);
const resetKey = (key) => ev(`(() => { const el = document.querySelector('.slider[data-key="${key}"]'); if (!el) return 'missing'; el.resetValue(); return el.getValue(); })()`);
await ev(`window.__grab = () => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = 240; c.height = 180; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 240, 180); return Array.from(g.getImageData(0, 0, 240, 180).data); }; window.__base = window.__grab(); 'ok'`);

const gl = await ev(`!!document.querySelector('#canvas').getContext('webgl2')`);
ok('A0 WebGL2 renderer present', gl, String(gl));

// ------------------------------------------------------------ toolbar
const bar = await ev(`(() => { const t = document.querySelector('.dev-toolbar'); const d = document.querySelector('#dev-dock'); return { tools: t ? t.querySelectorAll('.icon-tool').length : 0, dock: d ? [...d.querySelectorAll('.dock-btn')].map((b) => b.id) : [] }; })()`);
ok('A1 toolbar has 7 view tools plus the AI coach and dock has reset/video/export', bar.tools === 8 && bar.dock.join(',') === 'btn-reset,btn-export-video,btn-export', JSON.stringify(bar));

await click('#btn-grid-toggle'); await wait(300);
const gridOn = await ev(`({ overlay: !document.querySelector('#grid-overlay').hidden, pressed: document.querySelector('#btn-grid-toggle').getAttribute('aria-pressed') })`);
await click('#btn-grid-toggle'); await wait(250);
const gridOff = await ev(`document.querySelector('#grid-overlay').hidden`);
ok('A2 grid toggle shows and hides the thirds overlay', gridOn.overlay && gridOn.pressed === 'true' && gridOff === true, JSON.stringify({ gridOn, gridOff }));

await click('#btn-zoom100'); await wait(600);
const zoom = await ev(`(() => { const s = document.querySelector('#stage'); const c = document.querySelector('#canvas'); return { cls: s.classList.contains('zoom100'), rect: Math.round(c.getBoundingClientRect().width), nat: c.width, scroll: s.scrollWidth > s.clientWidth }; })()`);
await click('#btn-fit'); await wait(500);
const fit = await ev(`(() => { const s = document.querySelector('#stage'); const c = document.querySelector('#canvas'); return { cls: s.classList.contains('zoom100'), rect: Math.round(c.getBoundingClientRect().width), stage: Math.round(s.clientWidth) }; })()`);
ok('A3 100% zooms to natural pixels and Fit restores the fitted view', zoom.cls && zoom.rect >= zoom.nat - 1 && !fit.cls && fit.rect <= fit.stage, JSON.stringify({ zoom, fit }));

await click('#btn-compare'); await wait(500);
const cmpOn = await ev(`({ on: document.querySelector('#btn-compare').getAttribute('aria-pressed'), cls: document.querySelector('#stage').classList.contains('comparing'), ba: !document.querySelector('#ba').hidden })`);
await click('#btn-compare'); await wait(400);
const cmpOff = await ev(`({ pressed: document.querySelector('#btn-compare').getAttribute('aria-pressed'), ba: document.querySelector('#ba').hidden })`);
ok('A4 Compare enables the draggable before/after and disables cleanly', cmpOn.on === 'true' && cmpOn.cls && cmpOn.ba && cmpOff.pressed === 'false' && cmpOff.ba, JSON.stringify({ cmpOn, cmpOff }));

await click('#btn-more'); await wait(300);
const menuOpen = await ev(`({ hidden: document.querySelector('#dev-menu').hidden, items: [...document.querySelectorAll('#dev-menu button')].map((b) => b.id) })`);
await ev(`document.body.click()`); await wait(250);
const menuClosed = await ev(`document.querySelector('#dev-menu').hidden`);
ok('A5 More opens the copy/paste/versions menu and closes outside', !menuOpen.hidden && menuOpen.items.join(',') === 'btn-copy,btn-paste,btn-versions' && menuClosed === true, JSON.stringify({ menuOpen, menuClosed }));

// hold-to-original with an active effect
await setMax('clarity'); await wait(800);
const eff = await diff();
await ev(`document.querySelector('#canvas-wrap').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, clientX: 500, clientY: 400 }))`);
await wait(550);
const hold = await ev(`({ osc: !document.querySelector('#canvas-wrap').classList.contains('holding-orig'), cls: document.querySelector('#stage').classList.contains('holding-orig') })`);
const holdDiff = await diff();
await ev(`document.querySelector('#canvas-wrap').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'mouse' }))`);
await wait(450);
const afterHold = await diff();
ok('A6 press-and-hold shows the untouched original and restores edits', eff.changed > 200 && hold.cls && holdDiff.changed === 0 && afterHold.changed > 200, JSON.stringify({ eff, hold, holdDiff, afterHold }));
await resetKey('clarity'); await wait(600);

// ------------------------------------------------------------ detail sliders
const fxBase = async (pre) => { await resetKey(pre); await wait(250); await setMax(pre); await wait(700); };
const sub = async (pre, key) => {
  await fxBase(pre);
  const before = await diff();
  await setMax(key); await wait(800);
  const after = await diff();
  await resetKey(key); await wait(350);
  await resetKey(pre); await wait(350);
  return { before, after };
};
const detail = {};
detail.sharpRadius = await sub('sharpAmount', 'sharpRadius');
detail.sharpDetail = await sub('sharpAmount', 'sharpDetail');
detail.sharpMask = await sub('sharpAmount', 'sharpMask');
detail.nrLumaDetail = await sub('nrLuma', 'nrLumaDetail');
detail.nrLumaContrast = await sub('nrLuma', 'nrLumaContrast');
detail.nrColorDetail = await sub('nrColor', 'nrColorDetail');
detail.nrColorSmooth = await sub('nrColor', 'nrColorSmooth');
const detailOk = Object.values(detail).every((d) => d.after.changed !== d.before.changed || d.after.mean !== d.before.mean);
ok('A7 sharpening and noise sub-controls change the render', detailOk, JSON.stringify(detail));
await ev(`document.querySelector('#btn-detail-100').scrollIntoView({ block: 'center' })`);
await click('#btn-detail-100'); await wait(600);
const dpOn = await ev(`document.querySelector('#stage').classList.contains('zoom100')`);
await click('#btn-detail-100'); await wait(500);
const dpOff = await ev(`document.querySelector('#stage').classList.contains('zoom100')`);
ok('A7b the Detail 100% preview jumps to pixel inspection and back', dpOn && !dpOff, JSON.stringify({ dpOn, dpOff }));

// ------------------------------------------------------------ reset protection
await setMax('exposure'); await wait(700);
const preReset = await diff();
await click('#btn-reset'); await wait(350);
const dlg = await ev(`({ open: !document.querySelector('#modal').hidden, title: document.querySelector('#modal h3')?.textContent || '' })`);
await click('#rs-cancel'); await wait(400);
const afterCancel = await diff();
await click('#btn-reset'); await wait(300);
await click('#rs-go'); await wait(700);
const afterReset = await diff();
ok('A8 reset asks first, cancel keeps edits, confirm clears them', dlg.open && dlg.title.length > 0 && afterCancel.changed === preReset.changed && afterReset.changed === 0, JSON.stringify({ dlg, preReset, afterCancel, afterReset }));

// ------------------------------------------------------------ preset XMP import via UI
fs.writeFileSync('/tmp/joy_ui_preset.xmp', `<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" crs:Exposure2012="0.5" crs:Contrast2012="20" crs:Temperature="6500" crs:PostCropVignetteAmount="-20"><dc:title><rdf:Alt><rdf:li>UI Import Test</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`);
const rootDoc = await send('DOM.getDocument', { depth: -1, pierce: true });
const xmpNode = await send('DOM.querySelector', { nodeId: rootDoc.root.nodeId, selector: 'input[type=file][accept*=".xmp"]' });
await send('DOM.setFileInputFiles', { nodeId: xmpNode.nodeId, files: ['/tmp/joy_ui_preset.xmp'] });
const imported = await poll(`(() => { const r = [...document.querySelectorAll('#pp-win .prow')].find((n) => /UI Import Test/i.test(n.textContent)); return r ? r.dataset.id : false; })()`, 15000);
await ev(`(() => { const r = [...document.querySelectorAll('#pp-win .prow')].find((n) => /UI Import Test/i.test(n.textContent)); if (r) r.click(); return 'ok'; })()`);
await wait(800);
const applied = await ev(`(() => { const el = document.querySelector('.slider[data-key="exposure"]'); return { exposure: el ? el.getValue() : null, vignette: document.querySelector('.slider[data-key="vignette"]')?.getValue() ?? null }; })()`);
ok('A8b an XMP preset imports through the panel UI and applies', !!imported && Math.abs(applied.exposure - 0.5) < 0.011 && Math.abs(applied.vignette - 20) < 0.5, JSON.stringify({ imported, applied }));
await click('#btn-reset'); await wait(250); await click('#rs-go'); await wait(600);

// ------------------------------------------------------------ crop + guides
await click('#btn-crop'); await wait(600);
const cropUi = await ev(`({ cropping: document.querySelector('#stage').classList.contains('cropping'), bar: !document.querySelector('#crop-bar').hidden, dock: getComputedStyle(document.querySelector('#dev-dock')).display, toolbar: getComputedStyle(document.querySelector('.stage-tools')).display })`);
ok('A9 crop mode shows the crop bar and hides the floating dock/toolbar', cropUi.cropping && cropUi.bar && cropUi.dock === 'none' && cropUi.toolbar === 'none', JSON.stringify(cropUi));

const names = [];
for (let i = 0; i < 5; i++) { await click('#crop-guide'); await wait(220); names.push(await ev(`({ n: document.querySelector('#crop-guide-name').textContent, svg: !!document.querySelector('#crop-guides .crop-spiral'), empty: document.querySelector('#crop-guides').innerHTML === '' })`)); }
const guideOk = names[0].n.toLowerCase().includes('golden') && names[1].svg && names[4].empty;
ok('A10 guides cycle thirds→golden→spiral→center→diagonal→off', guideOk, JSON.stringify(names));

await ev(`(() => { const s = document.querySelector('#crop-aspect'); s.value = '1.7778'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
await wait(500);
const cropBox = await ev(`(() => { const b = document.querySelector('#crop-box').getBoundingClientRect(); const c = document.querySelector('#canvas').getBoundingClientRect(); return { ratio: +(b.width / b.height).toFixed(3), box: [Math.round(b.width), Math.round(b.height)], canvas: [Math.round(c.width), Math.round(c.height)] }; })()`);
ok('A11 choosing 16:9 gives a 1.78 crop box', Math.abs(cropBox.ratio - 1.778) < 0.02, JSON.stringify(cropBox));

const beforeFlip = await diff();
await click('#flip-h'); await wait(700);
const flip = await ev(`({ on: document.querySelector('#flip-h').classList.contains('on'), painted: !document.querySelector('#canvas').classList.contains('nopaint') })`);
const afterFlip = await diff();
await click('#flip-h'); await wait(600);
ok('A12 flip H works inside crop and toggles off', flip.on && afterFlip.changed > beforeFlip.changed + 200, JSON.stringify({ beforeFlip, afterFlip, flip }));

await click('#crop-reset'); await wait(500);
const fullCrop = await ev(`(() => { const b = document.querySelector('#crop-box'); return { w: b.style.width, free: document.querySelector('#crop-aspect').value }; })()`);
await ev(`(() => { const s = document.querySelector('#crop-aspect'); s.value = '1.7778'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await wait(400);
ok('A13 crop reset clears the aspect before committing another', fullCrop.free === 'free', JSON.stringify(fullCrop));

// ------------------------------------------------------------ export with effects + geometry
const paths = ['/tmp/joy_dl_a', '/tmp/joy_dl_b'];
for (const p of paths) { fs.rmSync(p, { recursive: true, force: true }); fs.mkdirSync(p, { recursive: true }); }
const setDownload = (p) => bsend('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: p, eventsEnabled: true, browserContextId: ctx });
const waitFile = async (dir, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const f = fs.readdirSync(dir).filter((n) => !n.endsWith('.crdownload')); if (f.length) return dir + '/' + f[0]; await wait(250); } throw new Error('download timeout'); };
const jpegSize = (buf) => { let i = 2; while (i + 8 < buf.length) { if (buf[i] !== 0xFF) { i++; continue; } const m = buf[i + 1]; if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + buf.readUInt16BE(i + 2); } return null; };

await setMax('clarity'); await wait(400); await setMax('glow'); await wait(400); await setMax('rotate'); await wait(400); await setMax('distortion'); await wait(600);
await click('#crop-done'); await wait(700);
await setDownload(paths[0]);
await click('#btn-export');
const fileA = await waitFile(paths[0]);
const bufA = fs.readFileSync(fileA);
const sizeA = jpegSize(bufA);

await click('#btn-reset'); await wait(300); await click('#rs-go'); await wait(700);
await click('#btn-crop'); await wait(400);
await ev(`(() => { const s = document.querySelector('#crop-aspect'); s.value = '1.7778'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(400);
await click('#crop-done'); await wait(600);
await setDownload(paths[1]);
await click('#btn-export');
const fileB = await waitFile(paths[1]);
const bufB = fs.readFileSync(fileB);
const sizeB = jpegSize(bufB);
ok('A14 exported JPEG is full-resolution 16:9 (800×450)', sizeA && sizeA.w === 800 && sizeA.h === 450 && sizeB && sizeB.w === 800 && sizeB.h === 450 && bufA.length > 30000, JSON.stringify({ sizeA, sizeB, bytes: [bufA.length, bufB.length] }));
ok('A15 effects and geometry are baked into the export', bufA.length !== bufB.length && !bufA.equals(bufB), JSON.stringify({ bytes: [bufA.length, bufB.length] }));

ok('A16 no uncaught exceptions during the run', errors.length === 0, JSON.stringify(errors.slice(0, 6)));
console.log(errors.length ? 'ERRORS ' + JSON.stringify(errors.slice(0, 6)) : 'console clean');
console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILURES', JSON.stringify(fails, null, 2));
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
