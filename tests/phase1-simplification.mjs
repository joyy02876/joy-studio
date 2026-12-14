// Phase 1 acceptance: Library opens with everything, nav is four views, canvas pickers
// live only in Develop, rare actions sit behind More, one Settings entry routes to a
// seven-section page, and Finalize Cull states what is kept and removed.
//   node tests/phase1-simplification.mjs
//   JOY_BASE=https://joyy02876.github.io/joy-studio/ node tests/phase1-simplification.mjs
import fs from 'node:fs';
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
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (e, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(180); } throw new Error('poll ' + e); };
const key = async (k, code, vk, extra = {}) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...extra });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, ...extra });
};
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 86 }); fs.writeFileSync('/tmp/' + name + '.jpg', Buffer.from(s.data, 'base64')); console.log('shot', name); };
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);
await wait(800);
const nav = await ev(`({ tabs: [...document.querySelectorAll('#lib-nav .lnav')].map(b=>b.dataset.libview), active: document.querySelector('#lib-nav .lnav.active')?.dataset.libview })`);
ok('library nav is four tabs with All active', JSON.stringify(nav.tabs) === '["all","recent","trash","edited"]' && nav.active === 'all', JSON.stringify(nav));
ok('no canvas picker in library', await ev(`document.querySelectorAll('.lib-bar [data-ws], #view-library [data-ws-swatches]').length === 0`));
const rare = await ev(`({ more: !!document.getElementById('lib-more'), addW: document.getElementById('lib-import-photos').offsetWidth, newW: document.getElementById('lib-new').offsetWidth, addT: document.getElementById('lib-import-photos').textContent.trim(), newT: document.getElementById('lib-new').textContent.trim(), menuHidden: document.getElementById('lib-menu').hidden })`);
ok('Add Photos and New Folder are directly visible in Catalog; More stays secondary', rare.more && rare.addW > 0 && rare.newW > 0 && /Add Photos/i.test(rare.addT) && /New Folder/i.test(rare.newT) && rare.menuHidden, JSON.stringify(rare));
await ev(`document.getElementById('lib-more').click()`); await wait(250);
ok('library More menu opens', await ev(`!document.getElementById('lib-menu').hidden && document.getElementById('lib-new').offsetWidth > 0`));
await shot('p1_library_more');
await ev(`document.getElementById('lib-more').click()`); await wait(200);
ok('library More menu closes', await ev(`document.getElementById('lib-menu').hidden`));

// import photos so the cull/library grids have content
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: ['/tmp/joy_imports/mix39a.jpg', '/tmp/joy_imports/mix39b.jpg'], nodeId });
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 2`, 60000);
ok('individual photos appear on All Photos immediately', true);

// settings route
await ev(`document.getElementById('btn-settings').click()`);
await poll(`document.querySelector('#set-themes .theme-card')`);
const set = await ev(`({ hash: location.hash, secs: [...document.querySelectorAll('#set-nav [data-setsec]')].map(b=>b.dataset.setsec), cards: document.querySelectorAll('#set-themes .theme-card').length, view: !document.getElementById('view-settings').hidden, settingsEntries: document.querySelectorAll('.side-foot #btn-settings, #btn-theme').length })`);
ok('one Settings entry opens a routed page with seven sections', set.view && set.cards === 3 && set.secs.length === 7 && set.settingsEntries === 1 && /#\/settings\/appearance/.test(set.hash), JSON.stringify(set));
await shot('p1_settings_appearance');
await ev(`document.querySelector('#set-nav [data-setsec="workspace"]').click()`);
await poll(`document.getElementById('set-ws')`);
ok('workspace section deep-links and names the local workspace', await ev(`location.hash.includes('/settings/workspace') && !!document.getElementById('set-replay')`));
await shot('p1_settings_workspace');
await ev(`document.querySelector('#set-nav [data-setsec="account"]').click()`);
await poll(`document.querySelector('#set-pane .set-lead')`);
const acct = await ev(`({ pw: document.querySelectorAll('#set-pane input[type=password]').length, text: document.querySelector('#set-pane').innerText })`);
ok('account section shows no fake login', acct.pw === 0 && /without accounts|no login/i.test(acct.text), JSON.stringify({ pw: acct.pw }));
await shot('p1_settings_account');
await ev(`location.hash = '#/home'`); await wait(500);

// cull toolbar
await ev(`location.hash = '#/cull'`);
await poll(`document.querySelectorAll('#grid .card').length >= 2`);
await wait(600);
const bar = await ev(`(() => {
  const vis = (id) => { const e = document.getElementById(id); return !!e && e.offsetWidth > 0 && e.offsetHeight > 0; };
  return { show: vis('f-show'), pin: vis('btn-pin'), pick: vis('btn-pick-current'), reject: vis('btn-reject-batch'), cine: vis('btn-cine'), develop: vis('btn-develop'), more: vis('btn-cull-more'), finalize: vis('btn-finalize'), addFiles: vis('btn-add-files'), addFolder: vis('btn-add-folder'), addT: document.getElementById('btn-add-files').textContent.trim(), foldT: document.getElementById('btn-add-folder').textContent.trim(), group: vis('btn-group'), next: vis('btn-next'), labels: vis('btn-labels'), ws: document.querySelectorAll('.cull-bar [data-ws]').length };
})()`);
ok('cull toolbar keeps core actions plus visible Add Photos/New Folder', bar.show && bar.pin && bar.pick && bar.develop && bar.more && bar.finalize && bar.addFiles && bar.addFolder && /Add Photos/i.test(bar.addT) && /New Folder/i.test(bar.foldT) && !bar.reject && !bar.cine && !bar.group && !bar.next && !bar.labels && bar.ws === 0, JSON.stringify(bar));
await ev(`document.getElementById('btn-cull-more').click()`); await wait(250);
const moreOpen = await ev(`({ open: !document.getElementById('cull-menu').hidden, fin: document.getElementById('btn-finalize').offsetWidth > 0, sim: document.getElementById('btn-group').offsetWidth > 0 })`);
ok('cull More menu exposes advanced actions', moreOpen.open && moreOpen.fin && moreOpen.sim, JSON.stringify(moreOpen));
await shot('p1_cull_more');
await ev(`document.getElementById('btn-cull-more').click()`); await wait(200);

// keyboard shortcuts survive the simplification
const current = await ev(`document.querySelector('#grid .card')?.dataset.id || ''`);
await ev(`document.querySelector('#grid .card').click()`); await wait(300);
await key('p', 'KeyP', 80);
await wait(500);
const picked = await ev(`(() => { const s = JSON.parse(localStorage.getItem('joy.cull.v3')||'{}'); const sets = s.sets || s.stages || {}; return Object.values(sets).flat().length || 0; })()`);
ok('P shortcut still picks a frame after the toolbar move', !!current && picked >= 1, JSON.stringify({ current, picked }));

// import a real project folder so Finalize has handled originals
await ev(`(async () => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('Proj', { create: true });
  for (const [name, color] of [['P_01.JPG', '#345'], ['P_02.JPG', '#654']]) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240;
    const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 320, 240);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(blob); await w.close();
  }
  window.showDirectoryPicker = async () => dir;
  return true;
})()`);
await ev(`document.getElementById('btn-add-folder').click()`);
await poll(`document.querySelectorAll('#grid .card').length >= 4`, 60000);
await ev(`document.getElementById('btn-cull-more').click()`); await wait(200);
await ev(`document.getElementById('btn-finalize').click()`);
await poll(`document.querySelector('#modal .fin-summary')`, 20000);
const fin = await ev(`document.querySelector('#modal').innerText`);
ok('finalize cull explains what is kept and removed', /What happens/i.test(fin) && /Keep/i.test(fin) && /copied/i.test(fin), fin.slice(0, 120));
await ev(`document.getElementById('f-cancel').click()`); await wait(200);

// reload keeps library on All, not a folder view
await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);
await wait(700);
ok('reload opens All Photos, not a folder view', await ev(`document.querySelector('[data-libview="all"]').classList.contains('active') && document.getElementById('lib-crumbs').hidden`));

ok('no console errors', errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e)).length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
