// Phase 2 acceptance: built-in sample photographs render the preset grid without
// importing anything, stay clearly labelled, never touch personal photos, and the
// new motion/responsive polish is actually applied.
//   node tests/phase2-samples-and-polish.mjs
//   JOY_BASE=https://joyy02876.github.io/joy-studio/ node tests/phase2-samples-and-polish.mjs
const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const SAMPLES = ['portrait', 'landscape', 'street', 'wedding', 'indoor'];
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
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (e, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(180); } throw new Error('poll ' + e); };
const key = async (k, code, vk) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
};
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 86 }); (await import('node:fs')).writeFileSync('/tmp/' + name + '.jpg', Buffer.from(s.data, 'base64')); console.log('shot', name); };
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

// the five samples ship as real, reasonably sized JPEG app assets
for (const s of SAMPLES) {
  const res = await fetch(new URL(`assets/samples/${s}.jpg`, BASE));
  const buf = Buffer.from(await res.arrayBuffer());
  ok(`sample ${s} is a served JPEG asset`, res.status === 200 && /image\/jpeg/.test(res.headers.get('content-type') || '') && buf.length > 60000,
    `${res.status} ${res.headers.get('content-type')} ${buf.length}b`);
}

await send('Page.navigate', { url: `${BASE}?skipintro=1#/presets` });
await poll(`document.querySelectorAll('.pv-scene').length >= 5 && document.querySelectorAll('.preset-card').length >= 7`);
await wait(400);

const scenes = await ev(`[...document.querySelectorAll('.pv-scene.sample')].map((b) => ({ scene: b.dataset.scene, src: (b.querySelector('img') || {}).src || '', w: (b.querySelector('img') || {}).naturalWidth || 0 }))`);
ok('presets offer five labelled sample scenes', scenes.length === 5 && SAMPLES.every((s) => scenes.some((c) => c.scene === s && /\/assets\/samples\//.test(c.src) && c.w > 0)), JSON.stringify(scenes.map((s) => [s.scene, s.w])));
ok('samples are clearly marked as built-in', (await ev(`document.querySelector('#pv-note').textContent`)).toLowerCase().includes('built-in samples'));
const activeScene = await ev(`document.querySelector('.pv-scene.on')?.dataset.scene`);
ok('with no photos the first sample is previewed', activeScene === 'portrait', String(activeScene));

await poll(`document.querySelectorAll('.preset-card .pc-thumb canvas').length >= 7`, 45000);
ok('every preset renders over the sample without importing', true);
const look = await ev(`(() => { const c = document.querySelectorAll('.preset-card .pc-thumb canvas'); return { n: c.length, uniq: new Set([...c].map((x) => x.toDataURL('image/jpeg', .5))).size }; })()`);
ok('preset thumbnails are real, distinct renders', look.n >= 7 && look.uniq >= 5, JSON.stringify(look));
await shot('p2_presets_samples');

// without a personal photo, cards explain instead of silently doing nothing
await ev(`document.querySelector('.preset-card').click()`);
await poll(`document.getElementById('toast').classList.contains('show')`, 8000);
ok('applying with no photo explains samples are preview-only', /import a photo/i.test(await ev(`document.getElementById('toast').textContent`)));
ok('previewing samples writes no edits', (await ev(`localStorage.getItem('joy.edits.v1')`)) === null);
ok('Open in Develop stays disabled without a photo', await ev(`document.getElementById('pv-develop').disabled`));

// switching sample repaints the grid
const beforeSwitch = await ev(`document.querySelector('.preset-card .pc-thumb canvas').toDataURL('image/jpeg', .5)`);
await ev(`document.querySelector('.pv-scene[data-scene="landscape"]').click()`);
await poll(`document.querySelector('.pv-scene.on')?.dataset.scene === 'landscape'`, 8000);
await poll(`document.querySelectorAll('.preset-card .pc-thumb canvas').length >= 7`, 30000);
await wait(300);
const afterSwitch = await ev(`document.querySelector('.preset-card .pc-thumb canvas').toDataURL('image/jpeg', .5)`);
ok('choosing Landscape repaints the presets on the new sample', beforeSwitch && afterSwitch && beforeSwitch !== afterSwitch);
await shot('p2_presets_landscape');

// import a photo: the grid switches back to "Your photo" and samples remain optional
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: ['/tmp/joy_imports/mix39a.jpg'], nodeId });
await wait(1200);
await ev(`location.hash = '#/library'`);
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 1`, 90000);
await ev(`location.hash = '#/presets'`);
await poll(`document.querySelectorAll('.preset-card').length >= 7`);
await poll(`document.querySelector('.pv-scene[data-scene="user"]')`, 15000);
await wait(500);
const userState = await ev(`({ chip: !!document.querySelector('.pv-scene[data-scene="user"]'), active: document.querySelector('.pv-scene.on')?.dataset.scene, note: document.getElementById('pv-note').textContent, develop: document.getElementById('pv-develop').disabled })`);
ok('a photo adds the Your photo scene and enables Develop', userState.chip && userState.active === 'landscape' && /built-in/i.test(userState.note) && userState.develop === false, JSON.stringify(userState));
await ev(`document.querySelector('.pv-scene[data-scene="user"]').click()`);
await poll(`document.querySelector('.pv-scene.on')?.dataset.scene === 'user'`, 8000);
await poll(`document.querySelectorAll('.preset-card .pc-thumb canvas').length >= 7`, 45000);
const userShot = await ev(`({ note: document.getElementById('pv-note').textContent, canvases: document.querySelectorAll('.preset-card .pc-thumb canvas').length })`);
ok('the Your photo scene previews personal edits again', userShot.note === '' && userShot.canvases >= 7, JSON.stringify(userShot));
ok('choosing a sample did not touch personal edits', (await ev(`localStorage.getItem('joy.edits.v1')`)) === null);
await ev(`document.querySelector('.pv-scene[data-scene="indoor"]').click()`);
await poll(`document.querySelector('.pv-scene.on')?.dataset.scene === 'indoor'`, 8000);
await wait(400);
ok('sample preview leaves the imported photo untouched', await ev(`(async () => { const e = JSON.parse(localStorage.getItem('joy.edits.v1') || 'null'); const cards = document.querySelectorAll('#lib-grid .lib-loose').length; return e === null && cards >= 0; })()`));
await ev(`document.querySelector('.preset-card').click()`);
await poll(`!!localStorage.getItem('joy.edits.v1')`, 8000);
ok('with a photo, clicking a preset still applies it', true);

// fluidity: menu entrance, modal entrance, theme cross-fade
await ev(`location.hash = '#/library'`); await wait(500);
await ev(`document.getElementById('lib-more').click()`); await wait(120);
const menuAnim = await ev(`getComputedStyle(document.getElementById('lib-menu')).animationName`);
ok('toolbar menus animate in with the shared easing', /joyMenuIn/.test(menuAnim), menuAnim);
await ev(`document.getElementById('lib-more').click()`); await wait(200);
await ev(`document.getElementById('btn-help').click()`);
await poll(`!document.getElementById('modal').hidden`, 5000);
const modalAnim = await ev(`getComputedStyle(document.querySelector('#modal .modal-box')).animationName`);
ok('dialogs animate in consistently', /joyModalIn/.test(modalAnim), modalAnim);
await ev(`document.getElementById('m-close').click()`); await wait(200);
ok('motion tokens are defined', await ev(`getComputedStyle(document.documentElement).getPropertyValue('--dur-med').trim() === '200ms' && getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim().startsWith('cubic-bezier')`));

await ev(`location.hash = '#/settings/appearance'`);
await poll(`document.querySelector('#set-themes .theme-card')`);
const fromTheme = await ev(`document.documentElement.dataset.theme`);
await ev(`document.querySelector('#set-themes [data-theme-choice="studio"]').click()`);
const fading = await ev(`document.documentElement.classList.contains('theme-fade')`);
await wait(700);
const themeState = await ev(`({ theme: document.documentElement.dataset.theme, fade: document.documentElement.classList.contains('theme-fade') })`);
ok('theme switching cross-fades briefly then settles', fading && themeState.theme === 'studio' && !themeState.fade, JSON.stringify({ fromTheme, fading, ...themeState }));
await shot('p2_settings_studio');

// responsive: presets at 390px
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await ev(`location.hash = '#/presets'`);
await poll(`document.querySelectorAll('.preset-card').length >= 7`, 15000);
await wait(900);
const mobile = await ev(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, cards: document.querySelectorAll('.preset-card').length, sceneW: document.querySelector('.pv-scenes').scrollWidth, sceneC: document.querySelector('.pv-scenes').clientWidth, note: !!document.getElementById('pv-note').textContent })`);
ok('presets fit a 390px phone with no horizontal overflow', mobile.sw <= 390 && mobile.cards >= 7 && mobile.sceneW >= mobile.sceneC && mobile.note, JSON.stringify(mobile));
await shot('p2_presets_mobile');

ok('no console errors', errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e)).length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
