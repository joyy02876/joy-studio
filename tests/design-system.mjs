// v46 redesign acceptance: first launch, themes, home, sections, mobile.
// Run with JOY_BASE=https://joyy02876.github.io/joy-studio/ to target the live site.
import fs from 'node:fs';
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 600000);

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const FILES = ['/tmp/joy_imports/landscape.jpg', '/tmp/joy_imports/mix39a.jpg', '/tmp/joy_imports/mix39b.jpg', '/tmp/joy_imports/exif6.jpg'].filter((f) => fs.existsSync(f));

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fails.push(n + (x ? ' — ' + x : '')); console.log('FAIL', n, x); } };
const rgb = (s) => (String(s).match(/\d+(?:\.\d+)?/g) || []).slice(0, 3).map(Number);
const near = (a, b) => { const A = rgb(a), B = rgb(b); return A.length === 3 && B.length === 3 && A.every((v, i) => Math.abs(v - B[i]) <= 2); };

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
  else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('LOG ' + m.params.entry.text);
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (e, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(180); } throw new Error('poll: ' + e); };
const click = async (sel) => { const hit = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`); if (!hit) throw new Error('no element ' + sel); await wait(260); };
const shot = async (name, format = 'jpeg') => {
  const s = await send('Page.captureScreenshot', format === 'png' ? { format } : { format, quality: 86 });
  fs.writeFileSync(`/tmp/v46ds_${name}.${format}`, Buffer.from(s.data, 'base64'));
};
const LS = (k) => ev(`localStorage.getItem(${JSON.stringify(k)})`);
const view = () => ev(`({ home: !document.getElementById('view-home').hidden, library: !document.getElementById('view-library').hidden, cull: !document.getElementById('view-cull').hidden, edit: !document.getElementById('view-edit').hidden, presets: !document.getElementById('view-presets').hidden, settings: !document.getElementById('view-settings').hidden })`);
const go = async (hash, key) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await poll(`!document.getElementById('view-${key}').hidden`, 15000); await wait(400); };
const probe = () => ev(`(() => {
  const cs = getComputedStyle(document.documentElement);
  const col = (el) => el ? getComputedStyle(el).backgroundColor : '';
  return {
    theme: document.documentElement.dataset.theme,
    meta: document.querySelector('meta[name="theme-color"]')?.content || '',
    accent: cs.getPropertyValue('--accent').trim(),
    body: col(document.body),
    side: col(document.querySelector('.side')),
    lib: col(document.querySelector('.lib-grid')),
    panelEdit: col(document.querySelector('#view-edit .panel')),
    stage: col(document.querySelector('#stage')),
    grid: col(document.querySelector('#grid')),
    pcard: col(document.querySelector('#pv-grid .preset-card')),
    modal: col(document.querySelector('#modal-box')),
  };
})()`);
const overflow = () => ev(`({ sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, iw: innerWidth })`);

const EXPECT = {
  atelier: { body: 'rgb(244, 240, 232)', ws: 'rgb(230, 223, 210)', panel: 'rgb(251, 249, 245)', accent: '#8A674B', meta: '#F4F0E8' },
  studio: { body: 'rgb(11, 12, 14)', ws: 'rgb(32, 32, 32)', panel: 'rgb(15, 17, 21)', accent: '#5aa5ff', meta: '#0b0c0e' },
  darkroom: { body: 'rgb(18, 17, 16)', ws: 'rgb(13, 12, 11)', panel: 'rgb(26, 25, 23)', accent: '#c08a4e', meta: '#121110' },
};
const pickTheme = async (theme) => {
  await click('#btn-settings');
  await poll(`document.querySelector('#set-themes .theme-card')`, 10000);
  await click(`#set-themes .theme-card[data-theme-choice="${theme}"]`);
  await click(`#set-modes [data-mode-choice="${theme === 'atelier' ? 'light' : 'dark'}"]`);
  await wait(300);
  const t = await ev(`document.documentElement.dataset.theme`);
  await click('#set-done');
  await wait(350);
  return t;
};

// ---------------------------------------------------------- 1. first launch
await send('Page.navigate', { url: BASE });
await poll(`!document.getElementById('onboard').hidden`, 25000);
await wait(700);
const ob1 = await ev(`({ step: document.querySelector('#onboard .ob-step:not([hidden])')?.dataset.step || '', start: !!document.getElementById('ob-start'), explore: !!document.getElementById('ob-explore'), tag: document.querySelector('.ob-tag')?.textContent || '' })`);
ok('D1 first launch opens the welcome screen', ob1.step === 'welcome' && ob1.start && ob1.explore, JSON.stringify(ob1));
const t0 = await probe();
ok('D2 initial theme follows a light system preference (Atelier)', t0.theme === 'atelier' && near(t0.body, EXPECT.atelier.body), JSON.stringify({ theme: t0.theme, body: t0.body }));
const previews = await ev(`(() => [...document.querySelectorAll('#ob-themes .theme-card .tp')].map((tp) => { const side = tp.querySelector('.tp-side'); return { theme: tp.dataset.theme, bg: getComputedStyle(tp).backgroundColor, sideArt: getComputedStyle(side).backgroundImage, grid: tp.querySelectorAll('.tp-grid b').length, bar: !!tp.querySelector('.tp-bar') }; }))()`);
ok('D3 onboarding shows three real theme previews, not swatches', previews.length === 3 && previews.every((p) => p.sideArt !== 'none' && p.grid === 4 && p.bar) && new Set(previews.map((p) => p.bg)).size === 3 && new Set(previews.map((p) => p.sideArt)).size === 3, JSON.stringify(previews.map((p) => ({ theme: p.theme, bg: p.bg, grid: p.grid }))));
await shot('ob_welcome');

await click('#ob-start');
const kick0 = await ev(`({ step: document.querySelector('#onboard .ob-step:not([hidden])')?.dataset.step || '', n: document.querySelector('.ob-step:not([hidden]) [data-ob-stepnum]')?.textContent || '', levels: [...document.querySelectorAll('#ob-levels [data-level-choice]')].map((b) => b.dataset.levelChoice) })`);
ok('D4 setup step 1 asks the experience level', kick0.step === 'level' && /1 of 4/.test(kick0.n) && kick0.levels.join(',') === 'learner,creator,professional', JSON.stringify(kick0));
await click('[data-level-choice="creator"]');
await click('#ob-level-next');
await wait(250);
const kick1 = await ev(`({ step: document.querySelector('#onboard .ob-step:not([hidden])')?.dataset.step || '', n: document.querySelector('.ob-step:not([hidden]) [data-ob-stepnum]')?.textContent || '', opt: !!document.getElementById('ob-name-skip') })`);
ok('D4b setup step 2 asks an optional workspace name', kick1.step === 'name' && /2 of 4/.test(kick1.n) && kick1.opt, JSON.stringify(kick1));
await ev(`(() => { const i = document.getElementById('ob-name'); i.value = 'Atelier Test'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await shot('ob_name');
await click('#ob-name-next');
const kick2 = await ev(`({ step: document.querySelector('#onboard .ob-step:not([hidden])')?.dataset.step || '', n: document.querySelector('.ob-step:not([hidden]) [data-ob-stepnum]')?.textContent || '' })`);
ok('D5 setup step 3 offers the appearance picker', kick2.step === 'theme' && /3 of 4/.test(kick2.n), JSON.stringify(kick2));
await click('#ob-themes .theme-card[data-theme-choice="darkroom"]');
await wait(400);
const tDark = await ev(`({ theme: document.documentElement.dataset.theme, saved: localStorage.getItem('joy.theme.v1'), body: getComputedStyle(document.body).backgroundColor })`);
ok('D6 picking Darkroom repaints the app and persists immediately', tDark.theme === 'darkroom' && /darkroom/.test(tDark.saved || '') && near(tDark.body, 'rgb(239, 234, 226)'), JSON.stringify(tDark));
await shot('ob_theme');
await click('#ob-theme-next');
const kick3 = await ev(`({ step: document.querySelector('#onboard .ob-step:not([hidden])')?.dataset.step || '', n: document.querySelector('.ob-step:not([hidden]) [data-ob-stepnum]')?.textContent || '', rows: document.querySelectorAll('.ob-step:not([hidden]) .flow-row').length })`);
ok('D7 setup step 4 introduces the five sections', kick3.step === 'flow' && /4 of 4/.test(kick3.n) && kick3.rows === 5, JSON.stringify(kick3));
await shot('ob_flow');
await click('#ob-flow-done');
await poll(`!document.getElementById('view-home').hidden`, 15000);
await wait(700);

// ---------------------------------------------------------- 2. home landing
const home1 = await ev(`({ obHidden: document.getElementById('onboard').hidden, homeShown: !document.getElementById('view-home').hidden, ws: document.getElementById('ws-name')?.textContent || '', kicker: document.querySelector('#home-wrap .home-kicker')?.textContent || '', h1: document.querySelector('#home-wrap h1')?.textContent || '', empty: !!document.querySelector('#home-wrap .home-empty'), qa: document.querySelectorAll('#home-wrap .qa:not([disabled])').length, proj: document.querySelectorAll('#home-wrap .proj-card').length, stats: [...document.querySelectorAll('.home-stat b')].map((b) => b.textContent) })`);
ok('D8 finishing setup lands on the Home dashboard', home1.obHidden && home1.homeShown && home1.empty, JSON.stringify(home1));
ok('D9 home is a clean empty state with the restored kicker and no workspace-name clutter or fake projects', /An empty, private workspace/i.test(home1.kicker) && !home1.h1.includes('Atelier Test') && home1.proj === 0 && home1.stats.length === 0, JSON.stringify(home1));
ok('D10 setup completion is stored', /"done"\s*:\s*true/.test(await LS('joy.onboard.v1') || '') && (await LS('joy.wsname.v1')) === 'Atelier Test');
await shot('home_empty');

await send('Page.reload');
await poll(`document.querySelector('#home-wrap .home-inner')`, 25000);
await wait(800);
const afterReload1 = await ev(`({ ob: document.getElementById('onboard').hidden, view: !document.getElementById('view-home').hidden, theme: document.documentElement.dataset.theme })`);
ok('D11 refresh does not restart onboarding and keeps the theme', afterReload1.ob && afterReload1.view && afterReload1.theme === 'darkroom', JSON.stringify(afterReload1));

// ---------------------------------------------------------- 3. real import
await click('#home-wrap [data-act="import-files"]');
await poll(`location.hash === '#/library' && !document.getElementById('view-library').hidden`, 15000);
await wait(500);
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
ok('D12 home import action reaches the real library importer', !!nodeId);
await send('DOM.setFileInputFiles', { files: FILES, nodeId });
await poll(`document.querySelectorAll('#lib-grid .card').length >= 2`, 60000);
await poll(`[...document.querySelectorAll('#lib-grid img')].filter((i) => i.naturalWidth > 0).length >= 2`, 30000);
await wait(800);
const lib1 = await ev(`({ cards: document.querySelectorAll('#lib-grid .card').length, loose: document.querySelectorAll('#lib-grid .lib-loose').length })`);
ok('D13 imported files render as real photos in the library', lib1.cards >= 2 && lib1.loose >= 2, JSON.stringify(lib1));
await shot('library_atelier_darkroom');

await go('#/home', 'home');
await wait(600);
const home2 = await ev(`({ empty: !!document.querySelector('#home-wrap .home-empty'), stats: [...document.querySelectorAll('.home-stat b')].map((b) => b.textContent), strip: document.querySelectorAll('#home-wrap .hs-item').length, acts: document.querySelectorAll('#home-wrap .act-row').length })`);
ok('D14 home reflects the real import without stat counters', !home2.empty && home2.stats.length === 0 && home2.strip >= 2 && home2.acts >= 2, JSON.stringify(home2));
await shot('home_populated_darkroom');

// ---------------------------------------------------------- 4. themes everywhere
for (const theme of ['atelier', 'studio', 'darkroom']) {
  const E = EXPECT[theme];
  const got = await pickTheme(theme);
  ok(`D15.${theme} settings selector applies the theme`, got === theme, got);
  const h = await probe();
  ok(`D16.${theme} home + sidebar use the shared tokens`, near(h.body, E.body) && near(h.side, E.panel) && h.meta === E.meta && h.accent.toLowerCase() === E.accent.toLowerCase(), JSON.stringify(h));
  await go('#/library', 'library');
  const l = await probe();
  const loaded = await ev(`document.querySelectorAll('#lib-grid .card').length`);
  ok(`D17.${theme} library retints and keeps its photos`, near(l.lib, E.ws) && loaded >= 2, JSON.stringify({ lib: l.lib, loaded }));
  await go('#/presets', 'presets');
  await poll(`document.querySelector('#pv-grid .preset-card')`, 10000);
  const pr = await probe();
  ok(`D18.${theme} presets retint`, near(pr.pcard, E.panel), JSON.stringify({ pcard: pr.pcard }));
  await ev(`location.hash = '#/edit'`); await poll(`!document.getElementById('view-edit').hidden`, 15000); await wait(600);
  const ed = await probe();
  ok(`D19.${theme} develop panels retint`, near(ed.panelEdit, E.panel), JSON.stringify({ panel: ed.panelEdit }));
  await go('#/cull', 'cull');
  await poll(`document.querySelector('#grid .card')`, 10000);
  const cu = await probe();
  ok(`D20.${theme} cull grid retints`, near(cu.grid, E.ws), JSON.stringify({ grid: cu.grid }));
  await ev(`location.hash = '#/settings/export'`);
  await poll(`document.getElementById('set-open-save')`, 8000);
  await click('#set-open-save');
  await poll(`document.querySelector('#s-format')`, 8000);
  const mo = await probe();
  const exportOk = await ev(`({ fmt: !!document.getElementById('s-format'), round: !!document.getElementById('s-round'), close: !!document.getElementById('s-close') })`);
  ok(`D21.${theme} dialogs retint and export opens without a round selector`, near(mo.modal, E.panel) && exportOk.fmt && !exportOk.round && exportOk.close, JSON.stringify({ modal: mo.modal, exportOk }));
  await shot(`export_${theme}`);
  await click('#s-close');
  await go('#/home', 'home');
}
// keep Atelier for the delivery screenshots
await pickTheme('atelier');
const fin = await probe();
ok('D22 Atelier is the delivered theme with warm surfaces', fin.theme === 'atelier' && near(fin.body, EXPECT.atelier.body), JSON.stringify({ theme: fin.theme, body: fin.body }));
await go('#/library', 'library');
await shot('library_atelier');
await go('#/home', 'home');
const themesLive = await ev(`({ ts: localStorage.getItem('joy.theme.v1'), onboard: localStorage.getItem('joy.onboard.v1') })`);
ok('D23 preferences survive the theme tour', /atelier/.test(themesLive.ts || '') && /"done"/.test(themesLive.onboard || ''), JSON.stringify(themesLive));

// ---------------------------------------------------------- 5. develop + persistence
await ev(`location.hash = '#/library'`); await poll(`!document.getElementById('view-library').hidden`);
await wait(400);
await ev(`document.querySelector('#lib-grid .card')?.click()`);
await poll(`location.hash.startsWith('#/edit/') && !document.getElementById('view-edit').hidden`, 20000);
await wait(900);
const editId = (await ev(`location.hash`)).replace('#/edit/', '');
await poll(`document.querySelector('.slider[data-key="exposure"] .track')`, 30000);
const slide = await ev(`(() => { const s = document.querySelector('.slider[data-key="exposure"]'); s.scrollIntoView({ block: 'center' }); const b = s.querySelector('.track').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: slide.x + slide.w * 0.68, y: slide.y + slide.h / 2 });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: slide.x + slide.w * 0.68, y: slide.y + slide.h / 2, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: slide.x + slide.w * 0.68, y: slide.y + slide.h / 2, button: 'left', clickCount: 1 });
await wait(700);
const e1 = await ev(`JSON.parse(localStorage.getItem('joy.edits.v1') || '{}')[${JSON.stringify(editId)}]?.exposure ?? 0`);
ok('D24 develop slider edits are stored for the real photo', Math.abs(e1) > 0.05, String(e1));
await shot('develop_atelier');
await send('Page.reload');
await poll(`document.querySelector('#filmstrip .strip-item')`, 30000);
await poll(`location.hash.startsWith('#/edit/') && !document.getElementById('view-edit').hidden`, 30000);
await wait(800);
const e2 = await ev(`JSON.parse(localStorage.getItem('joy.edits.v1') || '{}')[${JSON.stringify(editId)}]?.exposure ?? 0`);
const cardsAfter = await ev(`(async () => { location.hash = '#/library'; await new Promise(r => setTimeout(r, 700)); return document.querySelectorAll('#lib-grid .card').length; })()`);
ok('D25 edits and photos survive a refresh', Math.abs(e2 - e1) < 0.001 && cardsAfter >= 2, JSON.stringify({ e1, e2, cardsAfter }));

// ---------------------------------------------------------- 6. presets + cull interactions
await go('#/presets', 'presets');
await poll(`document.querySelectorAll('#pv-grid .preset-card').length >= 5`, 15000);
await poll(`document.querySelector('#pv-grid .pc-thumb canvas')`, 20000);
const presetInfo = await ev(`({ cards: document.querySelectorAll('#pv-grid .preset-card').length, canvases: document.querySelectorAll('#pv-grid .pc-thumb canvas').length, chips: document.querySelectorAll('#pv-cats .pv-cat').length, metaSplit: (() => { const m = document.querySelector('#pv-grid .pc-meta'); return m ? getComputedStyle(m).display : 'none'; })() })`);
ok('D26 presets render real previews', presetInfo.cards >= 5 && presetInfo.canvases >= 1 && presetInfo.chips >= 4, JSON.stringify(presetInfo));
ok('D27 preset meta keeps the name and source separated', presetInfo.metaSplit === 'flex', presetInfo.metaSplit);
await shot('presets_atelier');
await click('#pv-grid .preset-card');
await poll(`!document.getElementById('pv-modal').hidden`, 8000);
ok('D28 preset click opens the isolated large preview', await ev(`document.getElementById('pvm-name').textContent.length > 0 && document.getElementById('pvm-before').width > 100`));
await click('#pvm-close-2');
await poll(`document.getElementById('pv-modal').hidden`, 8000);
await go('#/cull', 'cull');
await poll(`document.querySelector('#grid .card')`, 15000);
await wait(700);
const cull1 = await ev(`({ cards: document.querySelectorAll('#grid .card').length, img: document.querySelector('#grid .card img')?.naturalWidth || 0, bar: document.querySelectorAll('.cull-bar [data-ws]').length })`);
ok('D29 cull shows the photos without canvas swatches', cull1.cards >= 2 && cull1.img > 0 && cull1.bar === 0, JSON.stringify(cull1));
await click('#grid .card .vbtn.pick');
await wait(400);
const picked = await ev(`({ pk: document.querySelector('#grid .card').classList.contains('pk'), stages: JSON.parse(localStorage.getItem('joy.cull.v3') || 'null')?.stages?.[0]?.length ?? -1 })`);
ok('D30 picking a frame is stored as a pick', picked.pk && picked.stages >= 1, JSON.stringify(picked));
await shot('cull_atelier');

// ---------------------------------------------------------- 7. shell + routes
const routes = [];
for (const [hash, key] of [['#/home', 'home'], ['#/library', 'library'], ['#/cull', 'cull'], ['#/presets', 'presets'], ['#/settings', 'settings'], ['#/edit', 'edit']]) {
  await ev(`location.hash = ${JSON.stringify(hash)}`);
  await poll(`!document.getElementById('view-${key}').hidden`, 15000);
  await wait(300);
  const v = await view();
  const visible = Object.entries(v).filter(([, on]) => on).map(([k]) => k);
  routes.push({ hash, key, only: visible.length === 1 && visible[0] === key, visible });
}
ok('D31 every route opens exactly its own section', routes.every((r) => r.only), JSON.stringify(routes));
await go('#/home', 'home');
const bar = await ev(`(() => { const s = document.querySelector('.side'); const r = s.getBoundingClientRect(); const cs = getComputedStyle(s); const btn = document.querySelector('#btn-side'); return { w: Math.round(r.width), h: Math.round(r.height), dir: cs.flexDirection, btn: getComputedStyle(btn).display, label: getComputedStyle(s.querySelector('.nav-item span')).display }; })()`);
ok('D32 the shell renders a full-width horizontal top bar', bar.w >= 1200 && bar.h <= 70 && bar.dir === 'row' && bar.btn === 'none' && bar.label !== 'none', JSON.stringify(bar));
await send('Page.reload');
await poll(`document.querySelector('#home-wrap .home-inner')`, 25000);
await wait(700);
const bar2 = await ev(`(() => { const s = document.querySelector('.side'); const r = s.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), labels: [...s.querySelectorAll('.nav-item span')].map((n) => n.textContent.trim()) }; })()`);
ok('D33 the top bar survives reload with Catalog, Presets and Edit', bar2.w >= 1200 && bar2.h <= 70 && ['Catalog', 'Presets', 'Edit'].every((l) => bar2.labels.includes(l)), JSON.stringify(bar2));
await shot('home_atelier_topbar');
await click('#btn-settings');
await poll(`document.querySelector('#set-themes .theme-card')`, 10000);
const settingsInfo = await ev(`({ cards: document.querySelectorAll('#set-themes .theme-card').length, tp: [...document.querySelectorAll('#set-themes .tp')].map((t) => t.dataset.theme), note: !!document.querySelector('#set-pane .set-lead'), hash: location.hash, secs: document.querySelectorAll('#set-nav [data-setsec]').length })`);
await click('#set-nav [data-setsec="workspace"]');
await poll(`document.getElementById('set-ws')`, 10000);
const wsInfo = await ev(`({ name: document.getElementById('set-ws')?.value, replay: !!document.getElementById('set-replay') })`);
ok('D34 settings is a page with sections, theme previews and the workspace name field', settingsInfo.cards === 3 && settingsInfo.tp.join(',') === 'atelier,studio,darkroom' && settingsInfo.note && settingsInfo.secs === 10 && /#\/settings/.test(settingsInfo.hash) && wsInfo.name === 'Atelier Test' && wsInfo.replay, JSON.stringify({ settingsInfo, wsInfo }));
await shot('settings_atelier');
await click('#set-replay');
await poll(`!document.getElementById('onboard').hidden`, 12000);
await wait(600);
const replay = await ev(`document.querySelector('#onboard .ob-step:not([hidden])')?.dataset.step || ''`);
ok('D35 the introduction can be replayed from Settings', replay === 'welcome', replay);
await click('#ob-close');
await wait(500);
ok('D36 closing the replay returns to the workspace without resetting it', (await ev(`!document.getElementById('view-home').hidden`)) && (await ev(`localStorage.getItem('joy.onboard.v1')`)).includes('done'));

// ---------------------------------------------------------- 8. mobile
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await go('#/home', 'home');
await wait(700);
const mHome = await overflow();
const mNav = await ev(`(() => { const m = document.getElementById('mnav'); const cs = getComputedStyle(m); const r = m.getBoundingClientRect(); return { display: cs.display, fixed: cs.position, bottom: Math.round(innerHeight - r.bottom), items: m.querySelectorAll('[data-mtab]').length }; })()`);
ok('D37 mobile home fits the viewport and shows the bottom nav', mHome.sw <= mHome.iw + 1 && mHome.bw <= mHome.iw + 1 && mNav.items === 4 && mNav.bottom <= 2, JSON.stringify({ mHome, mNav }));
await shot('mobile_home');
await click('#mnav [data-mtab="library"]');
await poll(`!document.getElementById('view-library').hidden`, 12000);
await wait(700);
const mLib = await overflow();
const mCards = await ev(`document.querySelectorAll('#lib-grid .card').length`);
ok('D38 mobile library adapts with no horizontal overflow', mLib.sw <= mLib.iw + 1 && mLib.bw <= mLib.iw + 1 && mCards >= 2, JSON.stringify({ mLib, mCards }));
await shot('mobile_library');
await click('#mnav [data-mtab="edit"]');
await poll(`!document.getElementById('view-edit').hidden`, 12000);
await wait(700);
const mEdit = await overflow();
ok('D39 mobile edit fits the viewport', mEdit.sw <= mEdit.iw + 1 && mEdit.bw <= mEdit.iw + 1, JSON.stringify(mEdit));
await shot('mobile_edit');
await ev(`location.hash = '#/presets'`); await poll(`!document.getElementById('view-presets').hidden`, 12000); await wait(900);
const mPv = await overflow();
ok('D40 mobile presets fit the viewport', mPv.sw <= mPv.iw + 1, JSON.stringify(mPv));
await shot('mobile_presets');
await click('#m-settings');
await poll(`document.querySelector('#set-themes .theme-card')`, 10000);
const mSet = await overflow();
ok('D41 the mobile settings page fits and shows theme previews', mSet.sw <= mSet.iw + 1 && (await ev(`document.querySelectorAll('#set-themes .theme-card').length`)) === 3, JSON.stringify(mSet));
await click('#set-nav [data-setsec="workspace"]');
await poll(`document.getElementById('set-replay')`, 10000);
await click('#set-replay');
await poll(`!document.getElementById('onboard').hidden`, 12000);
await wait(700);
const mOb = await overflow();
const mObCard = await ev(`(() => { const r = document.getElementById('ob-card').getBoundingClientRect(); return { w: Math.round(r.width), iw: innerWidth }; })()`);
ok('D42 onboarding is usable on mobile without overflow', mOb.sw <= mOb.iw + 1 && mObCard.w <= mObCard.iw, JSON.stringify({ mOb, mObCard }));
await shot('mobile_onboarding');
await click('#ob-close');
await wait(500);
await go('#/home', 'home');
const themeBack = await ev(`document.documentElement.dataset.theme`);
ok('D43 mobile keeps the chosen theme', themeBack === 'atelier', themeBack);

// ---------------------------------------------------------- 9. clean console
await wait(500);
const realErrors = errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e));
ok('D44 no console errors across the whole run', realErrors.length === 0, realErrors.slice(0, 6).join(' | '));

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILED:\n' + fails.join('\n'));
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
