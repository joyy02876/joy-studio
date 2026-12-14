// v57 — final UI/UX corrections & Develop refinements (appearance×mode, adaptive
// settings icon, canvas isolation, Home hero, visible Catalog/Cull actions,
// preset preview layout + browsing, curve undo/redo, rotation/orientation,
// Optics checkboxes with real processing, JPEG + RAW, desktop + mobile).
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
const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('cdp timeout ' + m)); } }, 30000); pend.set(i, { res: (v) => { clearTimeout(to); res(v); }, rej: (e) => { clearTimeout(to); rej(e); } }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('ERR ' + m.params.args.map((a) => a.value || a.description).join(' '));
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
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
const setFiles = async (files) => {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#joy-file-input' });
  await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
};
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };
const lum = (rgb) => { const m = rgb.match(/\d+(\.\d+)?/g).map(Number); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
const grab = (w = 240, h = 180) => ev(`(() => { const cv = document.querySelector('#canvas'); const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, ${w}, ${h}); return Array.from(g.getImageData(0, 0, ${w}, ${h}).data); })()`);
const diffStats = (a, b) => { let n = 0, s = 0; const ch = [0, 0, 0]; for (let k = 0; k < a.length; k += 4) { const d0 = Math.abs(a[k] - b[k]), d1 = Math.abs(a[k + 1] - b[k + 1]), d2 = Math.abs(a[k + 2] - b[k + 2]); if (d0 + d1 + d2 > 6) n++; s += d0 + d1 + d2; ch[0] += d0; ch[1] += d1; ch[2] += d2; } const px = a.length / 4; return { changed: n, mean: +(s / px).toFixed(2), ch: ch.map((v) => +(v / px).toFixed(2)), px }; };
const jpegSize = (buf) => { let i = 2; while (i < buf.length - 9) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m >= 0xc0 && m <= 0xc3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + buf.readUInt16BE(i + 2); } return null; };
const dlDir = '/tmp/joy_dl_v57'; fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true });
await bsend('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true, browserContextId: ctx });
const waitFile = async (dir, ms = 40000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const f = fs.readdirSync(dir).filter((n) => !n.endsWith('.crdownload')); if (f.length) return dir + '/' + f[0]; await wait(250); } throw new Error('download timeout'); };
const freshDl = () => { fs.rmSync(dlDir, { recursive: true, force: true }); fs.mkdirSync(dlDir, { recursive: true }); };

// ---------------------------------------------------------------- 1. Home + appearance × mode + adaptive settings + canvas bg
await send('Page.navigate', { url: BASE + '?skipintro=1#/home' });
await wait(1600);
const home0 = await ev(`(() => {
  const q = (s) => document.querySelector(s); const art = q('.home-empty-art'); const kick = q('.home-empty-copy .home-kicker');
  const r = art ? art.getBoundingClientRect() : null; const b = art ? getComputedStyle(art, '::before') : null; const a = art ? getComputedStyle(art, '::after') : null;
  return { has: !!art, kicker: kick ? kick.textContent.trim() : '', kickW: kick ? kick.getBoundingClientRect().width : 0, kickTt: kick ? getComputedStyle(kick).textTransform : '', kickLs: kick ? getComputedStyle(kick).letterSpacing : '', title: q('.home-empty-copy h2')?.textContent.trim(), artW: r ? Math.round(r.width) : 0, artH: r ? Math.round(r.height) : 0, beforeContent: b?.content, beforeRadius: b?.borderRadius, beforeBg: b?.backgroundImage, afterContent: a?.content, afterBg: a?.backgroundImage };
})()`);
ok('H1 Home empty hero carries the restored kicker above the title', /empty, private workspace/i.test(home0.kicker) && home0.kickW > 0 && home0.kickTt === 'uppercase' && parseFloat(home0.kickLs) > 0.5 && /favou?rite photograph/i.test(home0.title || ''), JSON.stringify(home0));
ok('H2 Home hero art has the original circular orb + hill composition', home0.has && home0.artW > 200 && home0.artH > 200 && home0.beforeContent !== 'none' && home0.beforeRadius === '50%' && /radial-gradient/.test(home0.beforeBg) && home0.afterContent !== 'none' && /linear-gradient/.test(home0.afterBg), JSON.stringify(home0));

await ev(`location.hash = '#/settings/appearance'`); await wait(700);
const combos = {}; const layoutSig = [];
for (const th of ['atelier', 'studio', 'darkroom']) {
  await click(`[data-theme-choice="${th}"]`); await wait(200);
  for (const md of ['light', 'dark']) {
    await click(`[data-mode-choice="${md}"]`); await wait(320);
    const c = await ev(`(() => { const q = (s) => document.querySelector(s); const btn = q('#btn-settings'); const r = btn.getBoundingClientRect(); const sr = btn.querySelector('.sr-only')?.getBoundingClientRect(); const gear = btn.querySelector('.set-gear'); const side = q('#side')?.getBoundingClientRect(); const nav = q('.side-nav')?.getBoundingClientRect();
      return { theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode, bg: getComputedStyle(document.body).backgroundColor, scheme: getComputedStyle(document.documentElement).colorScheme, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        btn: { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), top: Math.round(r.top), title: btn.title, aria: btn.getAttribute('aria-label'), dTheme: btn.dataset.theme, dMode: btn.dataset.mode, color: getComputedStyle(btn).color, hasSvg: !!gear, visibleText: (() => { const cl = btn.cloneNode(true); cl.querySelectorAll('.sr-only').forEach((n) => n.remove()); return cl.textContent.trim(); })(), srW: sr ? Math.round(sr.width) : 99, srH: sr ? Math.round(sr.height) : 99 },
        side: side ? [Math.round(side.left), Math.round(side.top), Math.round(side.width), Math.round(side.height)] : null, nav: nav ? [Math.round(nav.left), Math.round(nav.width)] : null };
    })()`);
    combos[`${th}+${md}`] = c; layoutSig.push(JSON.stringify({ side: c.side, btn: [c.btn.w, c.btn.h, c.btn.right, c.btn.top] }));
    await ev(`location.hash = '#/home'`); await wait(360);
    c.homeArtBg = await ev(`(() => { const art = document.querySelector('.home-empty-art'); if (!art) return ''; return getComputedStyle(art).backgroundImage + '|' + getComputedStyle(art, '::before').backgroundImage + '|' + getComputedStyle(art, '::after').backgroundImage; })()`);
    c.homeRect = await ev(`(() => { const a = document.querySelector('.home-empty-art'); const k = document.querySelector('.home-empty-copy .home-kicker'); const r = a?.getBoundingClientRect(); const kr = k?.getBoundingClientRect(); return { art: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, kick: kr ? [Math.round(kr.left), Math.round(kr.top), Math.round(kr.width), Math.round(kr.height)] : null }; })()`);
    await ev(`location.hash = '#/settings/appearance'`); await wait(360);
  }
}
const sixOk = Object.entries(combos).every(([k, v]) => { const [th, md] = k.split('+'); return v.theme === th && v.mode === md; });
const bgSet = new Set(Object.values(combos).map((v) => v.bg));
const pairOk = ['atelier', 'studio', 'darkroom'].every((th) => lum(combos[`${th}+light`].bg) > lum(combos[`${th}+dark`].bg) + 60 && combos[`${th}+light`].scheme === 'light' && combos[`${th}+dark`].scheme === 'dark');
const accents = new Set(['atelier', 'studio', 'darkroom'].map((th) => combos[`${th}+dark`].accent));
ok('A1 all six appearance × display-mode combinations resolve with distinct light/dark surfaces', sixOk && bgSet.size === 6 && pairOk && accents.size === 3, JSON.stringify({ bgSet: bgSet.size, pairOk, accents: accents.size, combos: Object.fromEntries(Object.entries(combos).map(([k, v]) => [k, { bg: v.bg, mode: v.mode, theme: v.theme, scheme: v.scheme, accent: v.accent }])) }));
const layoutSame = new Set(layoutSig).size === 1;
ok('A2 layout of shell and Settings button is identical across all six combos', layoutSame, JSON.stringify([...new Set(layoutSig)]));
const btnOk = Object.values(combos).every((v) => v.btn.w <= 40 && v.btn.h <= 40 && v.btn.w >= 26 && v.btn.w === v.btn.h && v.btn.hasSvg && v.btn.visibleText === '' && v.btn.srW <= 2 && v.btn.srH <= 2 && v.btn.dTheme === v.theme && v.btn.dMode === v.mode && v.btn.title.endsWith(v.mode === 'light' ? 'Light' : 'Dark') && v.btn.title.length > 6 && v.btn.right <= 1440 && v.btn.top >= 0);
ok('A3 Settings stays a compact icon-only button whose title/dataset track the active appearance and mode', btnOk, JSON.stringify(Object.fromEntries(Object.entries(combos).map(([k, v]) => [k, v.btn]))));
const colorAdapt = ['atelier', 'studio', 'darkroom'].every((th) => combos[`${th}+light`].btn.color !== combos[`${th}+dark`].btn.color);
const titleAdapt = new Set(Object.values(combos).map((v) => v.btn.title)).size === 6;
ok('A4 Settings icon colour and label adapt for every light/dark variant', colorAdapt && titleAdapt, JSON.stringify({ colorAdapt, titles: Object.fromEntries(Object.entries(combos).map(([k, v]) => [k, v.btn.color])) }));
const artPair = ['atelier', 'studio', 'darkroom'].every((th) => combos[`${th}+light`].homeArtBg !== combos[`${th}+dark`].homeArtBg);
const rectEq = (a, b) => a && b && a.art && b.art && a.kick && b.kick && JSON.stringify(a) === JSON.stringify(b);
const homeLayoutOk = ['atelier', 'studio', 'darkroom'].every((th) => rectEq(combos[`${th}+light`].homeRect, combos[`${th}+dark`].homeRect));
ok('H3 Home hero art changes colour between light and dark of each appearance while keeping the layout identical', artPair && homeLayoutOk && Object.values(combos).every((v) => /radial-gradient/.test(v.homeArtBg) && v.homeRect.art[2] > 300), JSON.stringify({ artPair, homeLayoutOk, byKey: Object.fromEntries(Object.entries(combos).map(([k, v]) => [k, v.homeRect])) }));

// persistence
await click('[data-theme-choice="studio"]'); await wait(250);
await click('[data-mode-choice="light"]'); await wait(320);
await send('Page.reload'); await wait(1500);
const pers = await ev(`({ theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode, bg: getComputedStyle(document.body).backgroundColor, btnTitle: document.querySelector('#btn-settings')?.title, btnDt: document.querySelector('#btn-settings')?.dataset.theme, btnDm: document.querySelector('#btn-settings')?.dataset.mode })`);
ok('A5 appearance + display mode + adaptive Settings button persist across reload', pers.theme === 'studio' && pers.mode === 'light' && lum(pers.bg) > 180 && pers.btnDt === 'studio' && pers.btnDm === 'light' && /Blue/i.test(pers.btnTitle), JSON.stringify(pers));

// canvas background independence
await ev(`location.hash = '#/settings/appearance'`); await wait(600);
const canvasRead = {};
for (const c of ['dark', 'grey', 'light']) {
  await click(`[data-canvas-choice="${c}"]`); await wait(300);
  canvasRead[c] = await ev(`(() => { const cs = (s) => getComputedStyle(document.querySelector(s)); return { attr: document.documentElement.dataset.canvas, stage: cs('#stage').backgroundColor, body: getComputedStyle(document.body).backgroundColor, panel: cs('.panel').backgroundColor, topbar: cs('#side').backgroundColor }; })()`);
}
ok('C1 canvas background changes only the Develop stage, never the shell', canvasRead.dark.stage !== canvasRead.grey.stage && canvasRead.grey.stage !== canvasRead.light.stage && canvasRead.dark.body === canvasRead.light.body && canvasRead.dark.panel === canvasRead.light.panel && canvasRead.dark.topbar === canvasRead.light.topbar, JSON.stringify(canvasRead));
await click('[data-canvas-choice="light"]'); await wait(250);
await send('Page.reload'); await wait(1400);
const cp = await ev(`({ canvas: document.documentElement.dataset.canvas, stage: getComputedStyle(document.querySelector('#stage')).backgroundColor, theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode })`);
ok('C2 canvas background persists independently of appearance and mode', cp.canvas === 'light' && cp.theme === 'studio' && cp.mode === 'light' && lum(cp.stage) > 200, JSON.stringify(cp));
await ev(`location.hash = '#/settings/appearance'`); await wait(500);
await click('[data-mode-choice="dark"]'); await wait(250); await click('[data-theme-choice="atelier"]'); await wait(250); await click('[data-canvas-choice="dark"]'); await wait(250);

// ---------------------------------------------------------------- 2. Navigation (desktop + mobile)
await ev(`location.hash = '#/home'`); await wait(500);
const navDesktop = await ev(`[...document.querySelectorAll('.side-nav [data-tab]')].map((a) => ({ tab: a.dataset.tab, label: a.textContent.trim() }))`);
ok('N1 desktop navigation is Catalog → Cull → Edit → Presets', JSON.stringify(navDesktop) === JSON.stringify([{ tab: 'library', label: 'Catalog' }, { tab: 'cull', label: 'Cull' }, { tab: 'edit', label: 'Edit' }, { tab: 'presets', label: 'Presets' }]), JSON.stringify(navDesktop));
const logoHome = await ev(`(() => { const logo = document.querySelector('.brand, .side-brand, [data-home], #brand'); return { exists: !!logo, href: logo ? (logo.getAttribute('href') || logo.dataset.tab || '') : '', text: logo ? logo.textContent.trim() : '' }; })()`);
ok('N2 JOY STUDIO logo remains the direct route to Home', logoHome.exists && /joy/i.test(logoHome.text), JSON.stringify(logoHome));
await click('.side-nav [data-tab="cull"]'); await wait(700);
const cullView = await ev(`({ hash: location.hash, shown: !document.querySelector('#view-cull').hidden, active: document.querySelector('.side-nav [data-tab="cull"]').classList.contains('active'), has: ['#f-show', '#btn-pin', '#btn-finalize', '#btn-side2', '#btn-side4', '#btn-group', '#btn-large', '#grid'].every((s) => !!document.querySelector(s)) })`);
ok('N3 Cull is an independent destination with picking/compare/similar/finalize intact', cullView.hash === '#/cull' && cullView.shown && cullView.active && cullView.has, JSON.stringify(cullView));
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await wait(600);
const navMobile = await ev(`[...document.querySelectorAll('#mnav [data-mtab]')].map((a) => a.dataset.mtab)`);
const navMobileVisible = await ev(`(() => { const m = document.querySelector('#mnav'); const cs = getComputedStyle(m); const mb = document.querySelector('#m-settings'); const r = mb.getBoundingClientRect(); const cl = mb.cloneNode(true); cl.querySelectorAll('.sr-only').forEach((n) => n.remove()); return { shown: cs.display !== 'none', links: [...m.querySelectorAll('[data-mtab]')].every((a) => a.getBoundingClientRect().width > 20), settings: { w: Math.round(r.width), h: Math.round(r.height), visibleText: cl.textContent.trim(), hasSvg: !!mb.querySelector('svg'), title: mb.title, dt: mb.dataset.theme, dm: mb.dataset.mode } }; })()`);
ok('N4 mobile navigation keeps the same order and a compact icon-only Settings button', JSON.stringify(navMobile) === JSON.stringify(['library', 'cull', 'edit', 'presets']) && navMobileVisible.shown && navMobileVisible.links && navMobileVisible.settings.w <= 60 && navMobileVisible.settings.h <= 40 && navMobileVisible.settings.visibleText === '' && navMobileVisible.settings.hasSvg && navMobileVisible.settings.title.length > 6, JSON.stringify({ navMobile, navMobileVisible }));
await ev(`document.querySelector('.m-brand, [data-mhome], .topbar .brand')?.click()`); await wait(500);
await ev(`location.hash = '#/home'`); await wait(400);
const homeMob = await ev(`(() => { const a = document.querySelector('.home-empty-art'); const k = document.querySelector('.home-empty-copy .home-kicker'); const r = a?.getBoundingClientRect(); const kr = k?.getBoundingClientRect(); return { art: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, kick: kr ? [Math.round(kr.left), Math.round(kr.top), Math.round(kr.width), Math.round(kr.height)] : null, before: a ? getComputedStyle(a, '::before').content : '' }; })()`);
ok('H4 mobile Home keeps the circular hero art visible with the restored kicker', homeMob.art && homeMob.art[2] > 200 && homeMob.art[3] > 100 && homeMob.kick && homeMob.kick[2] > 100 && homeMob.before !== 'none', JSON.stringify(homeMob));
await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 }).then((r) => fs.writeFileSync('/tmp/v57_mobile_home.jpg', Buffer.from(r.data, 'base64')));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await wait(500);

// ---------------------------------------------------------------- 3. Catalog + Cull visible actions
await ev(`location.hash = '#/library'`); await wait(700);
await poll(`!!document.querySelector('#joy-file-input')`);
const catBar = await ev(`(() => { const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { text: el.innerText.replace(/\\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, svg: !!el.querySelector('svg'), title: el.title, hidden: el.hidden || getComputedStyle(el).display === 'none' }; }; return { add: vis(document.querySelector('#lib-import-photos')), folder: vis(document.querySelector('#lib-new')), more: vis(document.querySelector('#lib-more')), menuHidden: document.querySelector('#lib-menu')?.hidden, nav: [...document.querySelectorAll('#lib-nav [data-libview], .lib-side [data-libview]')].map((b) => b.dataset.libview) }; })()`);
ok('K1 Catalog toolbar shows Add Photos and New Folder directly, without opening More', catBar.add && catBar.folder && catBar.add.w > 40 && catBar.folder.w > 40 && /Add Photos/i.test(catBar.add.text) && /New Folder/i.test(catBar.folder.text) && catBar.add.inView && catBar.folder.inView && catBar.add.svg && catBar.folder.svg && !catBar.add.hidden && !catBar.folder.hidden && catBar.more && catBar.more.w > 20 && catBar.menuHidden, JSON.stringify(catBar));
const catNavOk = ['all', 'recent', 'trash', 'edited'].every((v) => catBar.nav.includes(v));
ok('K2 Catalog keeps All Photos, Recently Added, Recently Deleted and Edited views', catNavOk, JSON.stringify(catBar.nav));
await ev(`window.__fc = 0; const __fi = document.querySelector('#joy-file-input'); window.__fiOrig = __fi.click; __fi.click = function () { window.__fc++; }; 'ok'`);
await click('#lib-import-photos'); await wait(200);
const fc = await ev(`window.__fc`);
ok('K3 Catalog Add Photos is wired to the real file picker', fc === 1, String(fc));
await ev(`location.hash = '#/cull'`); await wait(800);
const cullBar = await ev(`(() => { const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { text: el.innerText.replace(/\\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, svg: !!el.querySelector('svg'), hidden: el.hidden || getComputedStyle(el).display === 'none' }; }; return { add: vis(document.querySelector('#btn-add-files')), folder: vis(document.querySelector('#btn-add-folder')), menuHidden: document.querySelector('#cull-menu')?.hidden, finalize: !!document.querySelector('#btn-finalize') }; })()`);
ok('K4 Cull toolbar shows Add Photos and New Folder directly, consistent with Catalog', cullBar.add && cullBar.folder && cullBar.add.w > 40 && cullBar.folder.w > 40 && /Add Photos/i.test(cullBar.add.text) && /New Folder/i.test(cullBar.folder.text) && cullBar.add.inView && cullBar.folder.inView && cullBar.add.svg && cullBar.folder.svg && !cullBar.add.hidden && !cullBar.folder.hidden && cullBar.menuHidden && cullBar.finalize, JSON.stringify(cullBar));
await ev(`window.__fc2 = 0; const fi = document.querySelector('#joy-file-input'); fi.click = function () { window.__fc2++; }; 'ok'`);
await click('#btn-add-files'); await wait(200);
const fc2 = await ev(`window.__fc2`);
ok('K5 Cull Add Photos is wired to the real file picker', fc2 === 1, String(fc2));
await ev(`(() => { const fi = document.querySelector('#joy-file-input'); if (window.__fiOrig) fi.click = window.__fiOrig; return 'ok'; })()`);

// mobile toolbars still show both actions
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await wait(500);
await ev(`location.hash = '#/library'`); await wait(650);
const catMob = await ev(`(() => { const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; }; return { add: vis('#lib-import-photos'), folder: vis('#lib-new') }; })()`);
await ev(`location.hash = '#/cull'`); await wait(650);
const cullMob = await ev(`(() => { const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; }; return { add: vis('#btn-add-files'), folder: vis('#btn-add-folder') }; })()`);
ok('K6 Add Photos and New Folder stay visible on mobile in Catalog and Cull', [catMob.add, catMob.folder, cullMob.add, cullMob.folder].every((b) => b && b.w > 30 && b.h > 20 && b.inView), JSON.stringify({ catMob, cullMob }));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await wait(500);

// ---------------------------------------------------------------- 4. import JPEG fixtures
await ev(`location.hash = '#/library'`); await wait(650);
await poll(`document.querySelector('#lib-grid') && !!document.querySelector('#joy-file-input')`);
await setFiles(['/tmp/joy_imports/canon_24-70.jpg', '/tmp/joy_imports/plain_nolens.jpg']);
await poll(`document.querySelectorAll('#lib-grid .card, #lib-grid .lib-photo').length >= 2`, 40000);
await wait(900);
const imp = await ev(`new Promise((res, rej) => { const r = indexedDB.open('joy.library.v1'); r.onsuccess = () => { const db = r.result; const q = db.transaction('photos', 'readonly').objectStore('photos').getAll(); q.onsuccess = () => res({ cards: document.querySelectorAll('#lib-grid .card, #lib-grid .lib-photo').length, photos: q.result.map((p) => ({ id: p.id, name: p.meta?.file || p.meta?.title || '', camera: p.meta?.camera || '', lens: p.meta?.lens || '' })) }); q.onerror = () => rej(q.error); }; r.onerror = () => rej(r.error); })`);
const canonMeta = imp.photos.find((p) => /canon_24-70/i.test(p.name || ''));
const plainMeta = imp.photos.find((p) => /plain_nolens/i.test(p.name || ''));
ok('I1 imported JPEGs carry parsed camera/lens metadata for lens profiles', imp.cards >= 2 && canonMeta && /Canon/i.test(canonMeta.camera || '') && /RF24-70/i.test(canonMeta.lens || '') && plainMeta && !plainMeta.camera && !plainMeta.lens, JSON.stringify(imp));

// open the Canon photo in Develop
const openPhoto = async (re) => {
  await ev(`location.hash = '#/library'`); await wait(650);
  await ev(`(() => { const cards = [...document.querySelectorAll('#lib-grid .card, #lib-grid .lib-photo, #lib-grid .lib-loose')]; const c = cards.find((x) => ${re}.test((x.title || '') + ' ' + (x.textContent || '') + ' ' + (x.dataset.id || '') + ' ' + (x.getAttribute('aria-label') || ''))); if (c) c.click(); return c ? 'ok' : 'missing'; })()`);
  await wait(700);
  await ev(`location.hash = '#/edit'`);
  await poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100`, 40000);
  await wait(900);
};
// Titles may contain only photo name; fallback by matching card index via photos metadata
const openByName = async (name) => {
  await ev(`location.hash = '#/library'`); await wait(700);
  const clicked = await ev(`(() => { const cards = [...document.querySelectorAll('#lib-grid .card, #lib-grid .lib-photo, #lib-grid .lib-loose')]; const c = cards.find((x) => (x.title || '').includes(${JSON.stringify(name)}) || (x.textContent || '').includes(${JSON.stringify(name)})); if (c) { c.click(); return 'ok'; } return 'missing'; })()`);
  if (clicked !== 'ok') {
    const pid = await ev(`new Promise((res) => { const r = indexedDB.open('joy.library.v1'); r.onsuccess = () => { const q = r.result.transaction('photos', 'readonly').objectStore('photos').getAll(); q.onsuccess = () => { const p = q.result.find((x) => ((x.meta?.file || '') + ' ' + (x.meta?.title || '')).includes(${JSON.stringify(name)})); res(p ? p.id : ''); }; }; r.onerror = () => res(''); })`);
    if (!pid) throw new Error('photo not found ' + name);
    await ev(`location.hash = '#/edit/${pid}'`);
  } else { await wait(650); await ev(`location.hash = '#/edit'`); }
  await poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100`, 40000);
  await wait(900);
};
await openByName('canon_24-70');

// ---------------------------------------------------------------- 5. Preset preview layout + browsing + isolation (desktop)
const editIdAtOpen = await ev(`location.hash.split('/')[2] || ''`);
const preOpen = await ev(`({ edits: localStorage.getItem('joy.edits.v1') || '', hist: localStorage.getItem('joy.hist.v1') || '', cur: location.hash })`);
await ev(`location.hash = '#/presets'`); await wait(900);
await poll(`document.querySelectorAll('#pv-grid .preset-card').length >= 5`, 15000);
await wait(800);
const previewBefore = await ev(`({ edits: localStorage.getItem('joy.edits.v1') || '', hist: localStorage.getItem('joy.hist.v1') || '', photo: location.hash })`);
const firstPid = await ev(`document.querySelector('#pv-grid .preset-card')?.dataset.pid || ''`);
await click('#pv-grid .preset-card');
await poll(`!document.getElementById('pv-modal').hidden && document.getElementById('pvm-after').width > 100`, 15000);
await wait(700);
const dl = await ev(`(() => { const R = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }; }; const box = document.querySelector('.pvm-box'); return { box: R('.pvm-box'), cols: getComputedStyle(box).gridTemplateColumns, stage: R('#pvm-stage'), after: R('#pvm-after'), toolbar: R('.pvm-toolbar'), prev: R('#pvm-prev'), next: R('#pvm-next'), count: R('#pvm-count'), close2: R('#pvm-close-2'), close: R('#pvm-close'), apply: R('#pvm-apply'), side: R('.pvm-side'), name: R('#pvm-name'), cats: R('#pvm-cats'), applyText: document.querySelector('#pvm-apply').textContent.trim(), applyDisabled: document.querySelector('#pvm-apply').disabled, catLabels: [...document.querySelectorAll('#pvm-cats .pvm-cat')].map((b) => b.textContent.trim()), catOn: document.querySelector('#pvm-cats .pvm-cat.on')?.textContent.trim(), vw: innerWidth, vh: innerHeight }; })()`);
const above = (a) => a.visible && a.b <= dl.stage.t + 2 && a.t >= 0;
const beside = (a) => a.visible && a.l >= dl.after.r - 6 && a.t >= 0 && a.b <= dl.vh;
ok('P1 desktop preview puts Prev / count / Next / Close in a toolbar above the image', above(dl.prev) && above(dl.count) && above(dl.next) && above(dl.close2) && dl.toolbar.visible && dl.toolbar.b <= dl.stage.t + 2, JSON.stringify({ toolbar: dl.toolbar, stage: dl.stage, prev: dl.prev, next: dl.next, count: dl.count, close2: dl.close2 }));
ok('P2 desktop preview puts preset info, Apply and Close in a side panel beside the image', beside(dl.close) && beside(dl.apply) && beside(dl.name) && dl.side.visible && dl.side.l >= dl.stage.r - 2 && dl.applyText.includes('Apply to Current Photo') && !dl.applyDisabled && dl.apply.h >= 30, JSON.stringify({ side: dl.side, stage: dl.stage, apply: dl.apply, close: dl.close, name: dl.name, text: dl.applyText }));
const noBelow = [dl.prev, dl.next, dl.close2, dl.apply, dl.close].every((a) => a.t < dl.after.b - 2);
ok('P3 no navigation or action controls sit below the preview image; the photo is the visual priority', noBelow && Math.max(dl.after.w, dl.after.h) >= 500 && Math.min(dl.after.w, dl.after.h) >= 280 && dl.after.visible && dl.stage.w > dl.side.w * 1.6 && dl.box.visible && dl.cols.split(' ').length >= 2, JSON.stringify({ after: dl.after, stage: dl.stage, side: dl.side, cols: dl.cols, box: dl.box }));
ok('P4 preview categories include Landscape, Street, Portrait and Vintage as direct selectors', ['Landscape', 'Street', 'Portrait', 'Vintage'].every((c) => dl.catLabels.some((l) => l.toLowerCase() === c.toLowerCase())) && !!dl.catOn, JSON.stringify(dl.catLabels));

// category switch filters the set and keeps the active chip identifiable
await click('#pvm-cats [data-pvm-cat="bcat:street"]');
await wait(700);
const street = await ev(`({ on: document.querySelector('#pvm-cats .pvm-cat.on')?.textContent.trim(), count: document.querySelector('#pvm-count').textContent.trim(), name: document.querySelector('#pvm-name').textContent.trim(), source: document.querySelector('#pvm-source').textContent.trim(), cards: document.querySelectorAll('#pv-grid .preset-card').length, catVisible: (() => { const box = document.querySelector('#pvm-cats'); const b = box.getBoundingClientRect(); const r = box.querySelector('.pvm-cat.on').getBoundingClientRect(); return r.left >= b.left - 2 && r.right <= b.right + 2; })() })`);
ok('P5 choosing a category switches the preview set at once and marks the selected chip', street.on === 'Street' && /^1 of 3$/.test(street.count) && street.cards === 3 && /Street/i.test(street.source), JSON.stringify(street));

// prev/next
await click('#pvm-next'); await wait(500);
const nxt = await ev(`({ name: document.querySelector('#pvm-name').textContent.trim(), count: document.querySelector('#pvm-count').textContent.trim() })`);
await click('#pvm-prev'); await wait(500);
const prv = await ev(`({ name: document.querySelector('#pvm-name').textContent.trim(), count: document.querySelector('#pvm-count').textContent.trim() })`);
ok('P6 Previous/Next preset navigation is immediate and updates the position counter', nxt.name !== street.name && nxt.count === '2 of 3' && prv.name === street.name && prv.count === '1 of 3', JSON.stringify({ street: street.name, nxt, prv }));

// swipe + wheel gestures
await wait(350);
const stageC = await ev(`(() => { const r = document.querySelector('#pvm-stage').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: stageC.x + 110, y: stageC.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: stageC.x + 20, y: stageC.y, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: stageC.x - 110, y: stageC.y, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: stageC.x - 110, y: stageC.y, button: 'left', clickCount: 1 });
await wait(600);
const afterSwipe = await ev(`({ name: document.querySelector('#pvm-name').textContent.trim(), count: document.querySelector('#pvm-count').textContent.trim() })`);
await wait(350);
await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: stageC.x, y: stageC.y, deltaX: 140, deltaY: 0 });
await wait(650);
const afterWheel = await ev(`({ name: document.querySelector('#pvm-name').textContent.trim(), count: document.querySelector('#pvm-count').textContent.trim() })`);
ok('P7 swiping and horizontal trackpad wheel step through presets without reloading', afterSwipe.name !== prv.name && afterSwipe.count === '2 of 3' && afterWheel.name !== afterSwipe.name && afterWheel.count === '3 of 3', JSON.stringify({ prv: prv.name, afterSwipe, afterWheel }));
const modalStill = await ev(`({ open: !document.getElementById('pv-modal').hidden, name: document.getElementById('pvm-name').textContent.trim() })`);
const isoMid = await ev(`({ edits: localStorage.getItem('joy.edits.v1') || '', hist: localStorage.getItem('joy.hist.v1') || '', photo: location.hash })`);
ok('P8 browsing presets never edits the photo or its history', modalStill.open && isoMid.edits === previewBefore.edits && isoMid.hist === previewBefore.hist && isoMid.photo === previewBefore.photo, JSON.stringify({ editsSame: isoMid.edits === previewBefore.edits, histSame: isoMid.hist === previewBefore.hist }));
await click('#pvm-close-2'); await wait(500);
const closed = await ev(`({ hidden: document.getElementById('pv-modal').hidden, edits: localStorage.getItem('joy.edits.v1') || '', hist: localStorage.getItem('joy.hist.v1') || '', photo: location.hash })`);
ok('P9 closing the preview leaves the original editing state untouched', closed.hidden && closed.edits === previewBefore.edits && closed.hist === previewBefore.hist, JSON.stringify({ hidden: closed.hidden, editsSame: closed.edits === previewBefore.edits, histSame: closed.hist === previewBefore.hist }));
// reopen a fresh category, apply to current photo, verify only Apply changes the edit
await click('#pv-grid .preset-card'); await poll(`!document.getElementById('pv-modal').hidden && document.getElementById('pvm-after').width > 100`, 12000); await wait(500);
await click('#pvm-cats [data-pvm-cat="bcat:landscape"]'); await wait(600);
await click('#pv-grid .preset-card'); await wait(300);
const applyName = await ev(`document.querySelector('#pvm-name').textContent.trim()`);
await click('#pvm-apply'); await wait(900);
const applied = await ev(`(() => {
  const editsRaw = localStorage.getItem('joy.edits.v1') || '';
  const edits = JSON.parse(editsRaw || '{}');
  const prev = JSON.parse(${JSON.stringify(previewBefore.edits)} || '{}');
  const changedIds = Object.keys(edits).filter((k) => JSON.stringify(edits[k]) !== JSON.stringify(prev[k]));
  const hist = JSON.parse(localStorage.getItem('joy.hist.v1') || '{}');
  const prevHist = JSON.parse(${JSON.stringify(previewBefore.hist)} || '{}');
  const newPreset = [];
  for (const [id, h] of Object.entries(hist)) {
    const ph = prevHist[id] || { stack: [] };
    const oldN = (ph.stack || []).filter((s) => /^preset\./.test(s && s.label || '')).length;
    const all = (h.stack || []).filter((s) => /^preset\./.test(s && s.label || ''));
    if (all.length > oldN) newPreset.push({ id, labels: all.map((s) => s.label) });
  }
  return { changedIds, newPreset, modalHidden: document.getElementById('pv-modal').hidden };
})()`);
ok('P10 only Apply to Current Photo writes the preset into the photo edit', applied.changedIds.length === 1 && applied.newPreset.length >= 1, JSON.stringify({ applyName, applied }));
if (!(await ev(`document.getElementById('pv-modal').hidden`))) { await click('#pvm-close-2'); await wait(300); }

// ---------------------------------------------------------------- 6. back in Develop: curve White channel + undo/redo (via panel)
await openByName('canon_24-70'); await wait(700);
// make sure curve group is expanded
await ev(`(() => { const grp = [...document.querySelectorAll('.panel-scroll .group')].find((g) => /curve/i.test(g.querySelector('.grp-title')?.textContent || '') || g.querySelector('.curve-tab')); if (!grp) return 'missing'; if (grp.classList.contains('collapsed')) grp.querySelector('.grp-toggle').click(); grp.scrollIntoView({ block: 'center' }); return 'ok'; })()`); await wait(500);
const cTabs = await ev(`({ tabs: [...document.querySelectorAll('.curve-tab')].map((b) => ({ ch: b.dataset.ch, label: b.textContent.trim() })), presets: [...document.querySelectorAll('.curve-preset')].map((b) => b.textContent.trim()), hasHist: !!document.querySelector('.curve-cv'), undo: !!document.querySelector('#curve-undo'), redo: !!document.querySelector('#curve-redo') })`);
ok('T1 tone curve exposes four real channels (White / R / G / B) and no Linear preset', JSON.stringify(cTabs.tabs.map((t) => t.ch)) === JSON.stringify(['rgb', 'r', 'g', 'b']) && cTabs.tabs[0].label === 'White' && cTabs.presets.length === 6 && !cTabs.presets.some((p) => /linear/i.test(p)) && cTabs.hasHist && cTabs.undo && cTabs.redo, JSON.stringify(cTabs));
const cBase = await grab(200, 150);
await ev(`document.querySelectorAll('.curve-preset')[1].click()`); await wait(800);
const cCurved = await grab(200, 150); const cDiff = diffStats(cCurved, cBase);
const cState1 = await ev(`({ mod: [...document.querySelectorAll('.curve-tab.mod')].map((b) => b.dataset.ch), undoOn: !document.querySelector('#curve-undo').disabled, redoOn: !document.querySelector('#curve-redo').disabled })`);
ok('T2 a curve preset applies a real White curve that changes R, G and B together', cDiff.changed > 150 && cDiff.ch.every((v) => v > 0.8) && cState1.mod.join(',') === 'rgb' && cState1.undoOn && !cState1.redoOn, JSON.stringify({ cDiff, cState1 }));
await click('#curve-undo'); await wait(750);
const cUndone = await grab(200, 150); const cUndoDiff = diffStats(cUndone, cBase);
const cState2 = await ev(`({ mod: [...document.querySelectorAll('.curve-tab.mod')].map((b) => b.dataset.ch), undoOn: !document.querySelector('#curve-undo').disabled, redoOn: !document.querySelector('#curve-redo').disabled, curves: JSON.parse(localStorage.getItem('joy.edits.v1') || '{}') })`);
ok('T3 the curve Undo button restores the neutral composite', cUndoDiff.mean < 0.3 && cState2.mod.length === 0 && cState2.redoOn, JSON.stringify({ cUndoDiff, cState2: { mod: cState2.mod, undoOn: cState2.undoOn, redoOn: cState2.redoOn } }));
await click('#curve-redo'); await wait(750);
const cRedone = await grab(200, 150); const cRedoDiff = diffStats(cRedone, cBase);
const cState3 = await ev(`({ mod: [...document.querySelectorAll('.curve-tab.mod')].map((b) => b.dataset.ch), undoOn: !document.querySelector('#curve-undo').disabled, redoOn: !document.querySelector('#curve-redo').disabled })`);
ok('T4 the curve Redo button re-applies the S-curve and its pixels', Math.abs(cRedoDiff.mean - cDiff.mean) < 0.5 && cRedoDiff.changed > 150 && cState3.mod.join(',') === 'rgb' && !cState3.redoOn, JSON.stringify({ cRedoDiff, cDiff, cState3 }));
// Red channel independence
await ev(`document.querySelector('.curve-tab[data-ch="r"]').click()`); await wait(250);
const preRed = await grab(200, 150);
await ev(`document.querySelector('.curve-cv').scrollIntoView({ block: 'center' })`); await wait(350);
const cvR = await ev(`(() => { const r = document.querySelector('.curve-cv').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cvR.x + cvR.w * 0.72, y: cvR.y + cvR.h * 0.30, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cvR.x + cvR.w * 0.72, y: cvR.y + cvR.h * 0.05, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cvR.x + cvR.w * 0.72, y: cvR.y + cvR.h * 0.05, button: 'left', clickCount: 1 });
await wait(800);
const redGrab = await grab(200, 150); const redDiff = diffStats(redGrab, preRed);
ok('T5 editing the Red tab changes only the red response, independently of the White curve', redDiff.ch[0] > 0.5 && redDiff.ch[1] < redDiff.ch[0] * 0.4 && redDiff.ch[2] < redDiff.ch[0] * 0.4, JSON.stringify(redDiff));
await click('#curve-reset'); await wait(800);
const cReset = await grab(200, 150); const cResetDiff = diffStats(cReset, cBase);
ok('T6 Reset returns all channels to the neutral linear baseline', cResetDiff.mean < 0.3 && (await ev(`document.querySelectorAll('.curve-tab.mod').length`)) === 0, JSON.stringify(cResetDiff));

// ---------------------------------------------------------------- 7. Optics checkboxes (real processing)
await ev(`(() => { const grp = [...document.querySelectorAll('.panel-scroll .group')].find((g) => /optics/i.test(g.querySelector('.grp-title')?.textContent || '') || g.querySelector('#opt-remove-ca')); if (!grp) return 'missing'; if (grp.classList.contains('collapsed')) grp.querySelector('.grp-toggle').click(); grp.scrollIntoView({ block: 'center' }); return 'ok'; })()`); await wait(500);
const optUi = await ev(`(() => { const ca = document.querySelector('#opt-remove-ca'), lc = document.querySelector('#opt-lens-corr'); return { ca: ca ? { type: ca.type, checked: ca.checked, label: ca.closest('label')?.innerText.replace(/\\s+/g, ' ').trim() } : null, lc: lc ? { type: lc.type, checked: lc.checked, label: lc.closest('label')?.innerText.replace(/\\s+/g, ' ').trim() } : null, ranges: document.querySelectorAll('.panel-scroll input[type="range"][data-key="ca"], .panel-scroll input[type="range"][data-key="vigCorr"], .panel-scroll .slider[data-key="ca"], .panel-scroll .slider[data-key="vigCorr"]').length, opticsRanges: [...document.querySelectorAll('.panel-scroll .group')].filter((g) => /optics/i.test(g.querySelector('.grp-title')?.textContent || '')).reduce((n, g) => n + g.querySelectorAll('input[type="range"]').length, 0) }; })()`);
ok('O1 Optics presents two checkboxes and no chromatic-aberration or vignette sliders', optUi.ca && optUi.lc && optUi.ca.type === 'checkbox' && optUi.lc.type === 'checkbox' && /Chromatic Aberration/i.test(optUi.ca.label) && /Lens Correction/i.test(optUi.lc.label) && optUi.ranges === 0 && optUi.opticsRanges === 0, JSON.stringify(optUi));
const oBase = await grab(240, 180);
await click('#opt-remove-ca'); await wait(900);
const oCa = await grab(240, 180); const caDiff = diffStats(oCa, oBase);
const caState = await ev(`({ checked: document.querySelector('#opt-remove-ca').checked, edit: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.ca })`);
ok('O2 Remove Chromatic Aberration genuinely activates processing and changes rendered pixels', caState.checked === true && caState.edit === 100 && caDiff.changed > 20 && caDiff.mean > 0.05, JSON.stringify({ caDiff, edit: caState.edit }));
await click('#opt-remove-ca'); await wait(800);
const oCaOff = await grab(240, 180); const caOffDiff = diffStats(oCaOff, oBase);
ok('O3 disabling Remove Chromatic Aberration restores the original render', caOffDiff.mean < 0.2, JSON.stringify(caOffDiff));
await click('#opt-lens-corr'); await wait(900);
const oLens = await grab(240, 180); const lensDiff = diffStats(oLens, oBase);
const lensState = await ev(`({ checked: document.querySelector('#opt-lens-corr').checked, status: document.querySelector('#opt-lens-status')?.textContent.trim(), on: document.querySelector('#opt-lens-status')?.classList.contains('on'), edit: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.lensCorr, hist: localStorage.getItem('joy.hist.v1') || '' })`);
ok('O4 Enable Lens Corrections genuinely applies the matched Canon profile (distortion + vignetting) and changes pixels', lensState.checked === true && lensState.edit === true && /Canon 24-70mm/i.test(lensState.status) && /Distortion and vignetting/i.test(lensState.status) && lensState.on && lensDiff.changed > 300 && lensDiff.mean > 1, JSON.stringify({ lensDiff, lensState }));
await wait(900);
const optHist = await ev(`(() => { const hist = JSON.parse(localStorage.getItem('joy.hist.v1') || '{}'); const labels = Object.values(hist).flatMap((h) => (h && h.stack || []).map((s) => s && s.label || '')); return { total: labels.length, optics: labels.filter((l) => /optics/i.test(l)).length }; })()`);
ok('O5 Optics changes are saved with the photo editing history', optHist.optics >= 2, JSON.stringify(optHist));
// persistence across reload
await send('Page.reload'); await wait(2200);
await poll(`(() => { const cv = document.querySelector('#canvas'); return !document.getElementById('view-edit').hidden && cv && cv.width > 100 && !!document.querySelector('#opt-lens-corr'); })()`, 40000);
await wait(1100);
const oReload = await ev(`({ ca: document.querySelector('#opt-remove-ca')?.checked, lc: document.querySelector('#opt-lens-corr')?.checked, status: document.querySelector('#opt-lens-status')?.textContent.trim() })`);
ok('O6 lens correction choice survives a reload and keeps the profile note', oReload.ca === false && oReload.lc === true && /Canon 24-70mm/i.test(oReload.status), JSON.stringify(oReload));
await click('#opt-lens-corr'); await wait(800);
const oLensOff = await grab(240, 180); const lensOffDiff = diffStats(oLensOff, oBase);
ok('O7 disabling Lens Corrections restores the original render', lensOffDiff.mean < 0.25, JSON.stringify(lensOffDiff));
// lensCorr toggle becomes the latest history step: undo/redo works for it
await ev(`document.activeElement?.blur?.(); document.querySelector('#stage')?.focus?.(); 'ok'`); await wait(150);
await key('z', 'KeyZ', 90, 4); await wait(900);
const oUndo = await ev(`({ lc: document.querySelector('#opt-lens-corr')?.checked, edit: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.lensCorr })`);
ok('O8 Cmd+Z steps the Optics change back through editing history', oUndo.lc === true, JSON.stringify(oUndo));
await click('#opt-lens-corr'); await wait(700); // back off for later tests

// ---------------------------------------------------------------- 8. Rotation / orientation in Crop & Geometry
const rotUi = await ev(`(() => { const vis = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { text: el.innerText.replace(/\\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden', inCropTools: !!el.closest('#crop-tools'), title: el.title }; }; return { ccw: vis('#rot-ccw'), cw: vis('#rot-cw'), r180: vis('#rot-180'), fh: vis('#flip-h'), fv: vis('#flip-v'), straight: !!document.querySelector('.slider[data-key="rotate"]'), section: !!document.querySelector('#crop-tools') }; })()`);
ok('R1 rotation controls live inside the Crop & Geometry tools (90° CCW, 90° CW, 180°, plus flips and straighten)', ['ccw', 'cw', 'r180', 'fh', 'fv'].every((k) => rotUi[k] && rotUi[k].visible && rotUi[k].inCropTools && rotUi[k].w > 20) && rotUi.straight && rotUi.section, JSON.stringify(rotUi));
await ev(`document.querySelector('#crop-tools')?.scrollIntoView({ block: 'end' })`); await wait(400);
const size0 = await ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, ori: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.orientation || 0, hash: location.hash })`);
const rotBase = await grab(240, 180);
ok('R2 starting photograph is landscape before rotation', size0.w > size0.h && size0.ori === 0, JSON.stringify(size0));
await click('#rot-cw'); await wait(1100);
const size1 = await ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, ori: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.orientation, pressed: document.querySelector('#rot-cw').getAttribute('aria-pressed') })`);
const rotCwGrab = await grab(240, 180); const rotCwDiff = diffStats(rotCwGrab, rotBase);
ok('R3 Rotate 90° clockwise genuinely turns the photograph into a portrait (dimensions swap + pixels change)', Math.abs((size0.w / size0.h) * (size1.w / size1.h) - 1) < 0.04 && size1.h > size1.w && size1.ori === 1 && size1.pressed === 'true' && rotCwDiff.changed > 1000, JSON.stringify({ size0, size1, rotCwDiff }));
// export while rotated: full-resolution JPEG must be portrait
freshDl();
await click('#btn-export');
const rotFile = await waitFile(dlDir); const rotBuf = fs.readFileSync(rotFile); const rotJpg = jpegSize(rotBuf);
ok('R4 full-resolution export applies the rotation (portrait JPEG matches rotated dimensions)', rotJpg && rotJpg.h > rotJpg.w && Math.abs(rotJpg.w / rotJpg.h - size1.w / size1.h) < 0.02 && rotBuf.length > 20000, JSON.stringify({ rotJpg, canvas: size1, bytes: rotBuf.length }));
// Before/After comparison still works while rotated
await click('#btn-compare'); await wait(500);
const cmp = await ev(`({ pressed: document.querySelector('#btn-compare').getAttribute('aria-pressed'), ba: !document.querySelector('#ba').hidden, on: document.querySelector('#stage').classList.contains('comparing'), beforeW: document.querySelector('#canvas-before').width, beforeH: document.querySelector('#canvas-before').height, w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height })`);
await click('#btn-compare'); await wait(400);
const cmpOff = await ev(`({ pressed: document.querySelector('#btn-compare').getAttribute('aria-pressed'), ba: document.querySelector('#ba').hidden })`);
ok('R5 Before/After comparison keeps working with a rotated photograph', cmp.pressed === 'true' && cmp.ba && cmp.on && cmp.beforeW === cmp.w && cmp.beforeH === cmp.h && cmpOff.pressed === 'false' && cmpOff.ba, JSON.stringify({ cmp, cmpOff }));
// CCW returns to the original landscape
await click('#rot-ccw'); await wait(1000);
const size2 = await ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, ori: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.orientation, pressed: document.querySelector('#rot-ccw').getAttribute('aria-pressed') })`);
const rotBack = await grab(240, 180); const rotBackDiff = diffStats(rotBack, rotBase);
ok('R6 Rotate 90° counterclockwise returns the photograph to its original landscape orientation', Math.abs(size2.w / size2.h - size0.w / size0.h) < 0.02 && size2.w > size2.h && size2.ori === 0 && size2.pressed === 'false' && rotBackDiff.mean < 1.2, JSON.stringify({ size2, rotBackDiff }));
// CCW from landscape = 270° (landscape->portrait the other way, pixels differ from CW)
await click('#rot-ccw'); await wait(1000);
const rotCcwGrab = await grab(240, 180); const cwVsCcw = diffStats(rotCcwGrab, rotCwGrab);
await click('#rot-cw'); await wait(900);
// 180° keeps landscape dimensions while flipping the image
await click('#rot-180'); await wait(1000);
const size180 = await ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, ori: Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0]?.orientation })`);
const rot180Grab = await grab(240, 180); const rot180Diff = diffStats(rot180Grab, rotBase);
ok('R7 Rotate 180° keeps the frame size and turns the picture upside down; CCW and CW produce opposite orientations', size180.w === size0.w && size180.h === size0.h && size180.ori === 2 && rot180Diff.changed > 1000 && cwVsCcw.changed > 1000, JSON.stringify({ size180, rot180Diff, cwVsCcw: cwVsCcw.changed }));
await click('#rot-180'); await wait(900);
// set CW again, keep it, validate crop after rotation
await click('#rot-cw'); await wait(900);
await click('#btn-crop'); await poll(`!document.getElementById('crop-bar').hidden`, 6000); await wait(500);
const cropUiR = await ev(`({ ui: !document.getElementById('crop-ui').hidden, bar: !document.getElementById('crop-bar').hidden, box: (() => { const b = document.getElementById('crop-box').getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; })() })`);
await ev(`(() => { const s = document.getElementById('crop-aspect'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(550);
await click('#crop-done'); await wait(900);
const cropAfterRot = await ev(`(() => { const ed = Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0] || {}; const c = ed.crop || {}; const cv = document.querySelector('#canvas'); return { ori: ed.orientation, crop: { x: c.x, y: c.y, w: c.w, h: c.h }, cw: cv.width, ch: cv.height, mode: !document.getElementById('crop-ui').hidden }; })()`);
ok('R8 crop still composes correctly on the rotated photograph (1:1 crop commits on the rotated frame)', cropUiR.ui && cropUiR.bar && !cropAfterRot.mode && (cropAfterRot.crop.w < 0.999 || cropAfterRot.crop.h < 0.999) && cropAfterRot.crop.x >= 0 && cropAfterRot.crop.y >= 0 && cropAfterRot.crop.x + cropAfterRot.crop.w <= 1.0001 && cropAfterRot.crop.y + cropAfterRot.crop.h <= 1.0001 && Math.abs(cropAfterRot.cw - cropAfterRot.ch) <= 2 && cropAfterRot.ori === 1, JSON.stringify({ cropUiR, cropAfterRot }));
// rotating again after cropping keeps the crop valid
await click('#rot-cw'); await wait(1000);
const cropRot2 = await ev(`(() => { const ed = Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0] || {}; const c = ed.crop || {}; const cv = document.querySelector('#canvas'); return { ori: ed.orientation, inBounds: c.x >= 0 && c.y >= 0 && c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001, cw: cv.width, ch: cv.height }; })()`);
ok('R9 rotating a cropped photograph keeps the crop rectangle valid and inside the frame', cropRot2.ori === 2 && cropRot2.inBounds && Math.abs(cropRot2.cw - cropRot2.ch) <= 2, JSON.stringify(cropRot2));
await click('#rot-ccw'); await wait(900); // back to orientation 1
// persistence across reload
await send('Page.reload'); await wait(2200);
await poll(`(() => { const cv = document.querySelector('#canvas'); return !document.getElementById('view-edit').hidden && cv && cv.width > 100 && !!document.querySelector('#rot-cw'); })()`, 40000);
await wait(1100);
const rotReload = await ev(`(() => { const ed = Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0] || {}; const cv = document.querySelector('#canvas'); return { ori: ed.orientation, cw: cv.width, ch: cv.height, pressed: document.querySelector('#rot-cw').getAttribute('aria-pressed'), meta: document.querySelector('#photo-meta')?.textContent.trim(), info: document.querySelector('#stage-info')?.textContent.trim() }; })()`);
ok('R10 rotation and crop save nondestructively and restore after reload', rotReload.ori === 1 && Math.abs(rotReload.cw - rotReload.ch) <= 2 && rotReload.pressed === 'true', JSON.stringify(rotReload));
// reset crop for cleanliness, then verify lossless full-frame export after CW (reset crop via crop reset? keep simple: use crop-reset in crop UI)
await click('#btn-crop'); await poll(`!document.getElementById('crop-bar').hidden`, 6000); await wait(300);
await click('#crop-reset'); await wait(500);
await click('#crop-done'); await wait(800);
const afterCropReset = await ev(`(() => { const ed = Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'))[0] || {}; const c = ed.crop || {}; return { w: c.w, h: c.h, ori: ed.orientation }; })()`);
ok('R11 crop reset keeps the rotation intact and restores the full frame', afterCropReset.ori === 1 && Math.abs(afterCropReset.w - 1) < 0.001 && Math.abs(afterCropReset.h - 1) < 0.001, JSON.stringify(afterCropReset));

// ---------------------------------------------------------------- 9. generic lens profile (photo without camera/lens metadata)
await openByName('plain_nolens'); await wait(500);
await ev(`(() => { const grp = [...document.querySelectorAll('.panel-scroll .group')].find((g) => g.querySelector('#opt-lens-corr')); if (grp && grp.classList.contains('collapsed')) grp.querySelector('.grp-toggle').click(); grp?.scrollIntoView({ block: 'center' }); return 'ok'; })()`); await wait(450);
await click('#opt-lens-corr'); await wait(900);
const plainSt = await ev(`({ checked: document.querySelector('#opt-lens-corr')?.checked, status: document.querySelector('#opt-lens-status')?.textContent.trim(), on: document.querySelector('#opt-lens-status')?.classList.contains('on') })`);
ok('O9 a photo with no lens metadata is honest about the generic profile instead of faking a match', plainSt.checked === true && /No camera or lens metadata/i.test(plainSt.status) && /generic lens profile/i.test(plainSt.status) && plainSt.on, JSON.stringify(plainSt));
await click('#opt-lens-corr'); await wait(500);

// ---------------------------------------------------------------- 10. mobile preset preview layout + swipe
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await wait(600);
await ev(`location.hash = '#/presets'`); await wait(900);
await poll(`document.querySelectorAll('#pv-grid .preset-card').length >= 5`, 15000); await wait(500);
const pvBeforeM = await ev(`({ edits: localStorage.getItem('joy.edits.v1') || '', hist: localStorage.getItem('joy.hist.v1') || '' })`);
await click('#pv-grid .preset-card');
await poll(`!document.getElementById('pv-modal').hidden && document.getElementById('pvm-after').width > 100`, 15000); await wait(700);
const ml = await ev(`(() => { const R = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 }; }; const box = document.querySelector('.pvm-box'); const cats = document.querySelector('#pvm-cats'); const cs = getComputedStyle(cats); return { box: R('.pvm-box'), stage: R('#pvm-stage'), after: R('#pvm-after'), prev: R('#pvm-prev'), count: R('#pvm-count'), next: R('#pvm-next'), close2: R('#pvm-close-2'), apply: R('#pvm-apply'), close: R('#pvm-close'), name: R('#pvm-name'), cats: R('#pvm-cats'), catsScroll: cs.overflowX, catsScrollable: cats.scrollWidth > cats.clientWidth + 4, vw: innerWidth, vh: innerHeight, applyText: document.querySelector('#pvm-apply').textContent.trim() }; })()`);
const inView = (a) => a && a.visible && a.t >= 0 && a.b <= ml.vh && a.l >= 0 && a.r <= ml.vw;
ok('P11 mobile preview keeps the image, name, Prev/Next, Close and Apply on screen without scrolling', inView(ml.after) && Math.max(ml.after.w, ml.after.h) >= 250 && Math.min(ml.after.w, ml.after.h) >= 140 && inView(ml.prev) && inView(ml.next) && inView(ml.count) && inView(ml.close2) && inView(ml.apply) && inView(ml.close) && inView(ml.name) && ml.apply.h >= 30 && ml.apply.w >= 150 && ml.applyText.includes('Apply to Current Photo'), JSON.stringify(ml));
ok('P12 mobile category selector is a compact horizontal scroller with the active chip visible', ml.catsScroll === 'auto' && ml.catsScrollable && ml.cats.visible && ml.cats.t >= 0 && ml.cats.b <= ml.vh && (await ev(`(() => { const box = document.querySelector('#pvm-cats'); const b = box.getBoundingClientRect(); const r = box.querySelector('.pvm-cat.on').getBoundingClientRect(); return r.left >= b.left - 4 && r.right <= b.right + 4; })()`)), JSON.stringify({ catsScroll: ml.catsScroll, scrollable: ml.catsScrollable, cats: ml.cats, stage: ml.stage }));
// mobile swipe next/prev
const mC = await ev(`(() => { const r = document.querySelector('#pvm-stage').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const mName0 = await ev(`document.querySelector('#pvm-name').textContent.trim()`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mC.x + 90, y: mC.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mC.x + 10, y: mC.y, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mC.x - 90, y: mC.y, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mC.x - 90, y: mC.y, button: 'left', clickCount: 1 });
await wait(600);
const mName1 = await ev(`document.querySelector('#pvm-name').textContent.trim()`);
await wait(320);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mC.x - 90, y: mC.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mC.x - 10, y: mC.y, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mC.x + 90, y: mC.y, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mC.x + 90, y: mC.y, button: 'left', clickCount: 1 });
await wait(600);
const mName2 = await ev(`document.querySelector('#pvm-name').textContent.trim()`);
ok('P13 touch-style swipes step forward and back through presets on mobile', mName1 !== mName0 && mName2 === mName0, JSON.stringify({ mName0, mName1, mName2 }));
await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 }).then((r) => fs.writeFileSync('/tmp/v57_mobile_preview.jpg', Buffer.from(r.data, 'base64')));
await click('#pvm-close-2'); await wait(450);
const pvAfterM = await ev(`({ hidden: document.getElementById('pv-modal').hidden, edits: localStorage.getItem('joy.edits.v1') || '', hist: localStorage.getItem('joy.hist.v1') || '' })`);
ok('P14 mobile preview browsing/close leaves edits and history untouched', pvAfterM.hidden && pvAfterM.edits === pvBeforeM.edits && pvAfterM.hist === pvBeforeM.hist, JSON.stringify({ hidden: pvAfterM.hidden, editsSame: pvAfterM.edits === pvBeforeM.edits, histSame: pvAfterM.hist === pvBeforeM.hist }));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await wait(500);

// ---------------------------------------------------------------- 11. RAW photograph: rotation + optics + export
await ev(`location.hash = '#/library'`); await wait(800);
await poll(`!!document.querySelector('#joy-file-input')`);
await setFiles(['/tmp/joy_imports/IMG_2001.CR3']);
const rawCardSel = `[...document.querySelectorAll('#lib-grid .card, #lib-grid .lib-photo, #lib-grid .lib-loose')].find((c) => /IMG_2001/i.test((c.title || '') + ' ' + (c.textContent || '')))`;
await poll(`!!${rawCardSel}`, 120000);
await ev(`(${rawCardSel}).click()`); await wait(700);
await ev(`location.hash = '#/edit'`);
await poll(`!document.querySelector('#view-edit').hidden && document.querySelector('#canvas') && document.querySelector('#canvas').width > 100`, 90000);
await wait(1500);
const raw0 = await ev(`({ w: document.querySelector('#canvas').width, h: document.querySelector('#canvas').height, name: document.querySelector('#photo-title')?.textContent.trim() || '', meta: document.querySelector('#photo-meta')?.textContent.trim() || '' })`);
const rawBase = await grab(200, 150);
await ev(`document.querySelector('#crop-tools')?.scrollIntoView({ block: 'end' })`); await wait(350);
await click('#rot-cw'); await wait(1800);
const raw1 = await ev(`(() => { const ed = Object.values(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}')).find((e) => e && e.curves) || {}; const cv = document.querySelector('#canvas'); return { w: cv.width, h: cv.height }; })()`);
const rawRot = await grab(200, 150); const rawRotDiff = diffStats(rawRot, rawBase);
ok('W1 RAW photograph rotates 90° clockwise: preview orientation swaps from portrait to landscape', Math.abs((raw0.w / raw0.h) * (raw1.w / raw1.h) - 1) < 0.05 && raw0.h > raw0.w && raw1.w > raw1.h && rawRotDiff.changed > 500, JSON.stringify({ raw0, raw1, rawRotDiff: rawRotDiff.changed }));
// optics on RAW
await ev(`(() => { const grp = [...document.querySelectorAll('.panel-scroll .group')].find((g) => g.querySelector('#opt-lens-corr')); if (grp && grp.classList.contains('collapsed')) grp.querySelector('.grp-toggle').click(); grp?.scrollIntoView({ block: 'center' }); return 'ok'; })()`); await wait(450);
await click('#opt-remove-ca'); await wait(900);
const rawCa = await grab(200, 150); const rawCaDiff = diffStats(rawCa, rawRot);
await click('#opt-lens-corr'); await wait(900);
const rawLens = await grab(200, 150); const rawLensDiff = diffStats(rawLens, rawCa);
const rawSt = await ev(`({ ca: document.querySelector('#opt-remove-ca')?.checked, lc: document.querySelector('#opt-lens-corr')?.checked, status: document.querySelector('#opt-lens-status')?.textContent.trim(), on: document.querySelector('#opt-lens-status')?.classList.contains('on') })`);
ok('W2 Optics checkboxes genuinely process the RAW render too (CA + lens corrections both change pixels)', rawSt.ca && rawSt.lc && rawCaDiff.changed > 10 && rawCaDiff.mean > 0.03 && rawLensDiff.changed > 200 && rawLensDiff.mean > 0.5 && rawSt.on && rawSt.status.length > 10, JSON.stringify({ rawSt, rawCaDiff, rawLensDiff }));
// RAW export: portrait JPEG with the corrections baked
freshDl();
await click('#btn-export');
const rawFile = await waitFile(dlDir, 60000); const rawBuf = fs.readFileSync(rawFile); const rawJpg = jpegSize(rawBuf);
ok('W3 full-resolution RAW export is generated and applies the rotation', rawBuf.length > 20000 && rawJpg && rawJpg.w > rawJpg.h && Math.abs(rawJpg.w / rawJpg.h - raw1.w / raw1.h) < 0.03, JSON.stringify({ rawJpg, canvas: raw1, bytes: rawBuf.length }));
// export is not byte-identical to a neutral export (optics + rotation baked)
await click('#opt-remove-ca'); await click('#opt-lens-corr'); await wait(900);
freshDl();
await click('#btn-export');
const rawFile2 = await waitFile(dlDir, 60000); const rawBuf2 = fs.readFileSync(rawFile2);
ok('W4 RAW export honours the Optics checkboxes (corrected vs neutral exports differ)', rawBuf2.length > 20000 && !rawBuf.equals(rawBuf2), JSON.stringify({ corrected: rawBuf.length, neutral: rawBuf2.length }));
await click('#opt-remove-ca'); await click('#opt-lens-corr'); await wait(700);
// RAW reload persistence
await send('Page.reload'); await wait(2400);
await poll(`(() => { const cv = document.querySelector('#canvas'); return !document.getElementById('view-edit').hidden && cv && cv.width > 100 && !!document.querySelector('#rot-cw'); })()`, 90000);
await wait(1200);
const rawReload = await ev(`(() => { const cv = document.querySelector('#canvas'); const ed = JSON.parse(localStorage.getItem('joy.edits.v1') || '{}'); const withOri = Object.values(ed).filter((e) => e && e.orientation === 1 && (e.ca === 100 || e.lensCorr === true)); return { w: cv.width, h: cv.height, matched: withOri.length, ca: document.querySelector('#opt-remove-ca')?.checked, lc: document.querySelector('#opt-lens-corr')?.checked }; })()`);
ok('W5 RAW rotation + Optics choices persist after reload and stay applied', rawReload.w > rawReload.h && rawReload.matched >= 1 && rawReload.ca === true && rawReload.lc === true, JSON.stringify(rawReload));

ok('Z1 no uncaught exceptions during the run', errors.length === 0, JSON.stringify(errors.slice(0, 6)));
console.log(errors.length ? 'ERRORS ' + JSON.stringify(errors.slice(0, 6)) : 'console clean');
console.log(`RESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILURES', JSON.stringify(fails, null, 2));
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(fails.length ? 1 : 0);
