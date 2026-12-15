// v58 — Smart Sort end-to-end suite (CDP, headless Chrome, local server required)
// Covers: entry/nav, import + pairing + issues, analysis cancel/resume, genuine local analysis,
// suggestions, undo/redo, similar-shots compare, folders, info/overrides/shortcuts, manual
// approval gating, mock File System Access copy/move/skip/retry/rollback, persistence,
// remote-vision failure honesty, mobile layout, themes, language, existing views.
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const CHROME = 'http://127.0.0.1:9223';
const FIX = '/tmp/joy_imports';
const SHOTS = '/tmp/joy_shots_v58';
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0;
const fails = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fails.push(name); console.log('FAIL', name, detail ? ':: ' + String(detail).slice(0, 420) : ''); }
};
const waitN = (ms) => new Promise((r) => setTimeout(r, ms));
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/* ---------------------------------------------------------------- browser ---- */
const ver = await (await fetch(CHROME + '/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (m, p = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method: m, params: p })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));

async function makeClient(tag) {
  const ctx = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
  const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx });
  const list = await (await fetch(CHROME + '/json')).json();
  const page = list.find((t) => t.id === targetId);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pend = new Map(); const errors = []; const warnings = []; const reqs = []; const resps = [];
  const send = (m, p = {}) => new Promise((res, rej) => {
    const i = ++id;
    const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('cdp timeout ' + m)); } }, 60000);
    pend.set(i, { res: (v) => { clearTimeout(to); res(v); }, rej: (e) => { clearTimeout(to); rej(e); } });
    ws.send(JSON.stringify({ id: i, method: m, params: p }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('ERROR ' + m.params.args.map((a) => a.value || a.description).join(' '));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') warnings.push(m.params.args.map((a) => (a.value || a.description || '')).join(' ').slice(0, 160));
    else if (m.method === 'Network.requestWillBeSent') reqs.push({ url: m.params.request.url, method: m.params.request.method, type: m.params.type });
    else if (m.method === 'Network.responseReceived') resps.push({ url: m.params.response.url, status: m.params.response.status });
  });
  await new Promise((r) => ws.addEventListener('open', r));
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const wait = waitN;
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('EVAL ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + ' :: ' + String(x).slice(0, 160));
    return r.result.value;
  };
  const poll = async (expr, ms = 25000, label = '') => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = await ev(expr).catch(() => false);
      if (v) return v;
      await wait(120);
    }
    throw new Error('poll timeout ' + (label || expr.slice(0, 120)));
  };
  const snap = () => ev(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot())`);
  const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const setVal = (sel, val, evt = 'change') => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'missing'; el.value = ${JSON.stringify(val)}; el.dispatchEvent(new Event(${JSON.stringify(evt)}, { bubbles: true })); return 'ok'; })()`);
  const setRadio = (name, val) => ev(`(() => { const el = document.querySelector('input[name=' + ${JSON.stringify(JSON.stringify(name))} + '][value=' + ${JSON.stringify(JSON.stringify(val))} + ']'); if (!el) return 'missing'; el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
  const setFiles = async (sel, files) => {
    const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel });
    if (!node.nodeId) throw new Error('no node ' + sel);
    await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
  };
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOTS + '/' + name, Buffer.from(r.data, 'base64')); };
  const KEYS = { 'Escape': ['Escape', 27], 'Enter': ['Enter', 13], ' ': ['Space', 32], 'ArrowLeft': ['ArrowLeft', 37], 'ArrowRight': ['ArrowRight', 39], '+': ['Equal', 187], '-': ['Minus', 189], '0': ['Digit0', 48], '1': ['Digit1', 49], '2': ['Digit2', 50], '3': ['Digit3', 51], '4': ['Digit4', 52], 'p': ['KeyP', 80], 'x': ['KeyX', 88], 'c': ['KeyC', 67], 'f': ['KeyF', 70], 'z': ['KeyZ', 90] };
  const key = async (k, mods = 0) => {
    const [code, vk] = KEYS[k];
    const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods };
    if (k === '+') base.text = '+';
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const close = async () => { try { await bsend('Target.disposeBrowserContext', { browserContextId: ctx }); } catch { /* ignore */ } };
  const external = () => reqs.filter((r) => /^https?:\/\//i.test(r.url) && !r.url.startsWith('http://127.0.0.1:4173')).map((r) => r.url);
  return { tag, send, ev, poll, wait, snap, click, setVal, setRadio, setFiles, shot, key, close, errors, warnings, reqs, resps, external, targetId };
}

async function newClient(tag, hash = '/cull') {
  const c = await makeClient(tag);
  await c.send('Page.navigate', { url: BASE + '?skipintro=1#/home' });
  await c.wait(1500);
  await c.ev(`localStorage.setItem('joy.lang','en'); localStorage.setItem('joy.theme.v1', JSON.stringify('atelier')); localStorage.setItem('joy.mode.v1', JSON.stringify('light'));`);
  await c.send('Page.reload');
  await c.wait(1600);
  await c.ev(`location.hash = ${JSON.stringify('#' + hash)}`);
  await c.wait(900);
  return c;
}

/* ---------------------------------------------------------------- fixtures ---- */
const ORIG = ['landscape.jpg', 'portrait.jpg', 'canon_24-70.jpg', 'IMG_2001.JPG', 'IMG_2001.CR3', 'shot.png', 'corrupt.jpg'];
const shaBefore = Object.fromEntries(ORIG.map((n) => [n, shaFile(FIX + '/' + n)]));
fs.writeFileSync(FIX + '/notes_v58.txt', 'plain text file — not a supported photograph\n');

const IDB_ALL = (store) => `new Promise((res, rej) => { const r = indexedDB.open('joy.library.v1'); r.onerror = () => rej(r.error); r.onsuccess = () => { const db = r.result; const tx = db.transaction(${JSON.stringify(store)}, 'readonly'); const q = tx.objectStore(${JSON.stringify(store)}).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }; })`;

const MOCK_FS = `(() => {
  const err = (name, msg) => new DOMException(msg || name, name);
  window.__mockFs = { fail: { write: new Set(), remove: new Set() }, src: null, dest: null };
  const mkDir = (name) => ({
    kind: 'directory', name, _files: new Map(), _dirs: new Map(),
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    async getDirectoryHandle(n, opts = {}) {
      if (this._dirs.has(n)) return this._dirs.get(n);
      if (opts && opts.create) { const d = mkDir(n); this._dirs.set(n, d); return d; }
      throw err('NotFoundError', 'dir not found: ' + n);
    },
    async getFileHandle(n, opts = {}) {
      const files = this._files;
      if (!files.has(n) && !(opts && opts.create)) throw err('NotFoundError', 'file not found: ' + n);
      if (!files.has(n)) files.set(n, new Blob([]));
      return {
        kind: 'file', name: n,
        queryPermission: async () => 'granted',
        requestPermission: async () => 'granted',
        async getFile() {
          if (!files.has(n)) throw err('NotFoundError', 'file not found: ' + n);
          const b = files.get(n);
          return new File([b], n, { type: b.type || '', lastModified: 1700000000000 });
        },
        async createWritable() {
          let buf = null, aborted = false;
          return {
            async write(d) {
              if (window.__mockFs.fail.write.has(n)) throw err('QuotaExceededError', 'Simulated write failure');
              buf = d instanceof Blob ? d : new Blob([d]);
            },
            async close() {
              if (aborted) return;
              if (window.__mockFs.fail.write.has(n)) throw err('QuotaExceededError', 'Simulated write failure');
              if (buf == null) throw err('InvalidStateError', 'nothing written');
              files.set(n, buf);
            },
            async abort() { aborted = true; },
          };
        },
      };
    },
    async removeEntry(n) {
      if (window.__mockFs.fail.remove.has(n)) throw err('InvalidModificationError', 'Simulated remove failure');
      if (this._files.has(n)) { this._files.delete(n); return; }
      if (this._dirs.has(n)) { this._dirs.delete(n); return; }
      throw err('NotFoundError', 'no entry: ' + n);
    },
    async *values() {
      for (const n of [...this._files.keys()]) yield await this.getFileHandle(n);
      for (const n of [...this._dirs.keys()]) yield this._dirs.get(n);
    },
  });
  const put = async (dir, segs, blob) => { let d = dir; for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true }); d._files.set(segs[segs.length - 1], blob); };
  const tree = (dir) => { const out = { files: {}, dirs: {} }; for (const [n, b] of dir._files) out.files[n] = b.size; for (const [n, d] of dir._dirs) out.dirs[n] = tree(d); return out; };
  const dig = async (dir, segs) => { let d = dir; for (const s of segs) d = await d.getDirectoryHandle(s); return d; };
  const fileText = async (dir, segs) => { const d = await dig(dir, segs.slice(0, -1)); return d._files.get(segs[segs.length - 1]).text(); };
  const fileSha = async (dir, segs) => { const d = await dig(dir, segs.slice(0, -1)); const b = d._files.get(segs[segs.length - 1]); const h = await crypto.subtle.digest('SHA-256', await b.arrayBuffer()); return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join(''); };
  const b64ToBlob = (b64, type) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: type || '' }); };
  window.__mockFs.mkDir = mkDir; window.__mockFs.put = put; window.__mockFs.tree = tree; window.__mockFs.fileText = fileText; window.__mockFs.fileSha = fileSha; window.__mockFs.b64ToBlob = b64ToBlob;
})()`;
const STUB_PICKER = `(() => { window.showDirectoryPicker = async (opts) => ((opts && opts.id === 'joy-smartsort-src') ? window.__mockFs.src : window.__mockFs.dest); })()`;

const errorsAll = [];
const extAll = [];
const warnAll = [];

/* =================================================================== MAIN ==== */
const c = await newClient('main', '/cull');
const wait = c.wait;

/* ---------- A. entry point & navigation ---------- */
{
  const tabs = await c.ev(`[...document.querySelectorAll('.side-nav a')].map((a) => a.dataset.tab)`);
  ok('A1 nav keeps 4 destinations', JSON.stringify(tabs) === JSON.stringify(['library', 'cull', 'edit', 'presets']), JSON.stringify(tabs));
  const entry = await c.ev(`(() => { const b = document.querySelector('#btn-smart-sort'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), w: r.width, h: r.height, inCull: !!b.closest('#view-cull .cull-bar') }; })()`);
  ok('A2 Smart Sort entry lives in Cull bar', !!entry && entry.inCull && entry.w > 40 && /Smart Sort/.test(entry.text), JSON.stringify(entry));
  await c.click('#btn-smart-sort');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().active)`, 8000, 'open');
  await wait(500);
  const s0 = await c.snap();
  const welcome = await c.ev(`(() => { const w = document.querySelector('#ss-root .ss-welcome-card'); if (!w) return null; return { acts: [...w.querySelectorAll('.ss-welcome-actions [data-ss-act]')].map((b) => b.dataset.ssAct), title: w.querySelector('h2')?.textContent || '' }; })()`);
  ok('A3 entry opens Smart Sort inside Cull', (await c.ev(`location.hash`)) === '#/cull/smart' && s0.active && s0.session === null && s0.mode === 'grid', JSON.stringify({ hash: await c.ev('location.hash'), active: s0.active }));
  ok('A4 welcome offers import choices', !!welcome && welcome.acts.includes('add-photos') && welcome.acts.includes('add-folder') && welcome.acts.includes('pick-fs-folder'), JSON.stringify(welcome));
  await c.shot('01-welcome.png');
  await c.click('.ss-top [data-ss-act="close"]');
  await wait(400);
  const closed = await c.snap();
  const cullVisible = await c.ev(`(() => { const v = document.querySelector('#view-cull'); return v && !v.hidden && !!document.querySelector('#btn-smart-sort')?.offsetParent; })()`);
  ok('A5 close returns to Cull with entry still visible', (await c.ev(`location.hash`)) === '#/cull' && !closed.active && cullVisible, JSON.stringify({ hash: await c.ev('location.hash'), active: closed.active }));
  await c.click('#btn-smart-sort');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().active)`, 8000);
  await wait(300);
}

/* ---------- synth fixtures via in-page canvas ---------- */
{
  const b64s = await c.ev(`(async () => {
    const mk = (fn) => new Promise((res) => { const cv = document.createElement('canvas'); cv.width = 480; cv.height = 320; const g = cv.getContext('2d'); fn(g); cv.toBlob(async (b) => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); res(btoa(s)); }, 'image/jpeg', 0.92); });
    const scene = (g) => {
      const sky = g.createLinearGradient(0, 0, 0, 190); sky.addColorStop(0, '#3d7fd6'); sky.addColorStop(1, '#a8cdf2'); g.fillStyle = sky; g.fillRect(0, 0, 480, 190);
      const gr = g.createLinearGradient(0, 190, 0, 320); gr.addColorStop(0, '#3c7a36'); gr.addColorStop(1, '#1d4a1d'); g.fillStyle = gr; g.fillRect(0, 190, 480, 130);
      g.fillStyle = '#e3a375'; g.beginPath(); g.arc(240, 150, 46, 0, 7); g.fill();
      g.fillStyle = '#7a4a2e'; g.beginPath(); g.arc(240, 128, 26, 0, 7); g.fill();
      g.fillStyle = '#f4f4f4'; g.fillRect(300, 60, 90, 50); g.fillStyle = '#202020'; for (let i = 0; i < 6; i++) g.fillRect(306 + i * 14, 66, 6, 38);
      g.strokeStyle = '#ffffff'; g.lineWidth = 3; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(40 + i * 18, 200); g.lineTo(48 + i * 18, 250); g.stroke(); }
    };
    return {
      v58_sharpA: await mk(scene),
      v58_burstA: await mk(scene),
      v58_burstB: await mk((g) => { g.translate(4, 2); scene(g); }),
      v58_blur: await mk((g) => { g.filter = 'blur(12px)'; scene(g); g.filter = 'none'; }),
      v58_dark: await mk((g) => { scene(g); g.fillStyle = 'rgba(0,0,0,0.84)'; g.fillRect(0, 0, 480, 320); }),
      v58_bright: await mk((g) => { scene(g); g.fillStyle = 'rgba(255,255,255,0.72)'; g.fillRect(0, 0, 480, 320); }),
    };
  })()`);
  for (const [k, v] of Object.entries(b64s)) fs.writeFileSync(`${FIX}/${k}.jpg`, Buffer.from(v, 'base64'));
  ok('S1 synth fixtures written', Object.keys(b64s).length === 6 && fs.statSync(FIX + '/v58_sharpA.jpg').size > 2000);
}
const SYNTH = ['v58_sharpA.jpg', 'v58_burstA.jpg', 'v58_burstB.jpg', 'v58_blur.jpg', 'v58_dark.jpg', 'v58_bright.jpg'];
const shaSynth = Object.fromEntries(SYNTH.map((n) => [n, shaFile(FIX + '/' + n)]));

/* ---------- B. import ---------- */
let sid = null;
{
  const files = [...ORIG, ...SYNTH, 'notes_v58.txt'].map((n) => FIX + '/' + n);
  await c.setFiles('#ss-file-input', files);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session && s.session.imageCount === 13 && !!document.querySelector('#ss-modal[data-mtype="issues"]'); })`, 60000, 'import');
  const issues = await c.ev(`[...document.querySelectorAll('#ss-modal .ss-issue-list li')].map((li) => li.textContent)`);
  ok('B1 unsupported & corrupt files reported', issues.length === 2 && issues.some((x) => /notes_v58\.txt/.test(x)) && issues.some((x) => /corrupt\.jpg/.test(x)), JSON.stringify(issues));
  await c.click('#ss-modal [data-ss-act="modal-close"]');
  await wait(300);
  const s = await c.snap();
  sid = s.session.id;
  const byName = Object.fromEntries(s.images.map((i) => [i.name, i]));
  ok('B2 session created with unique id', /^ss_/.test(sid) && s.session.imageCount === 13 && s.images.length === 13, JSON.stringify({ sid, n: s.images.length }));
  ok('B3 filenames preserved for all imported files', ORIG.every((n) => !!byName[n]) && SYNTH.every((n) => !!byName[n]), s.images.map((i) => i.name).join(','));
  ok('B4 RAW/JPEG pair detected', byName['IMG_2001.JPG'].pair === true && byName['IMG_2001.CR3'].pair === true && byName['IMG_2001.CR3'].primaryId === byName['IMG_2001.JPG'].id && byName['IMG_2001.JPG'].primaryId === null, JSON.stringify({ jpg: byName['IMG_2001.JPG'], cr3: byName['IMG_2001.CR3'] }));
  const rawInfo = await c.ev(`import('./js/smartsort.js?v=59').then(m => { const st = m.getSmartBridgeForTests().ss; const by = (n) => st.images.find((i) => i.originalFilename === n); return { cr3: by('IMG_2001.CR3').fileType, jpg: by('IMG_2001.JPG').fileType, canon: by('canon_24-70.jpg').metadata, srcLocs: st.images.map((i) => [i.originalFilename, i.sourceLocation && i.sourceLocation.length > 0]) }; })`);
  ok('B5 file types & camera/lens EXIF read; missing capture date labeled honestly', rawInfo.cr3 === 'raw' && rawInfo.jpg === 'jpeg' && /Canon/i.test(rawInfo.canon.camera || '') && /24-70/.test(rawInfo.canon.lens || '') && rawInfo.canon.takenExif === 0 && rawInfo.canon.timeSource === 'file-modified' && rawInfo.canon.captureTime > 0 && rawInfo.srcLocs.every((x) => x[1]), JSON.stringify({ cr3: rawInfo.cr3, jpg: rawInfo.jpg, cam: rawInfo.canon.camera, lens: rawInfo.canon.lens, ts: rawInfo.canon.timeSource, exif: rawInfo.canon.takenExif }));
  const prev = await c.ev(`(async () => { const all = await ${IDB_ALL('smartPreviews')}; let withThumb = 0; for (const p of all) if (p && p.thumb && p.preview) withThumb++; return { n: all.length, withThumb }; })()`);
  ok('B6 lightweight previews + thumbs generated', prev.withThumb >= 12, JSON.stringify(prev));
  ok('B7 corrupt file handled as failed, not crash', byName['corrupt.jpg'].status === 'failed' && byName['corrupt.jpg'].cls === 'failed' && /preview/.test(byName['corrupt.jpg'].error || '') && s.images.filter((i) => i.originalStored === false || !i.originalStored).length === 0, JSON.stringify(byName['corrupt.jpg']));
  const btn = await c.ev(`(() => { const b = document.querySelector('#ss-analyze'); return b ? { act: b.dataset.ssAct, text: b.textContent.trim(), disabled: b.disabled } : null; })()`);
  ok('B8 analyze button offers 11 pending shots', !!btn && btn.act === 'analyze' && /11/.test(btn.text) && !btn.disabled, JSON.stringify(btn));
  ok('B9 no folders or approval decisions before analysis', s.folders.length === 0 && s.images.every((i) => !i.folderId && !i.proposed && !i.keep && !i.approvedAt), JSON.stringify(s.folders));
  ok('B10 originals untouched on disk after import', ORIG.every((n) => shaFile(FIX + '/' + n) === shaBefore[n]) && SYNTH.every((n) => shaFile(FIX + '/' + n) === shaSynth[n]));
  await c.shot('02-imported.png');
}

/* ---------- C. analysis: cancel, resume, genuine output ---------- */
let S = null;
let byName = null;
{
  const canc = await c.ev(`(async () => {
    const mod = await import('./js/smartsort.js?v=59');
    const b = document.querySelector('#ss-analyze'); if (!b || b.dataset.ssAct !== 'analyze') return { err: 'no analyze button: ' + (b && b.dataset.ssAct) };
    b.click();
    const t0 = performance.now(); let clicked = false;
    while (performance.now() - t0 < 20000) {
      const s = mod.getSmartSnapshot();
      const done = s.images.filter((i) => i.status === 'done').length;
      if (done >= 1) { const cb = document.querySelector('[data-ss-act="cancel-analysis"]'); if (cb) { cb.click(); clicked = true; break; } }
      await new Promise((r) => setTimeout(r, 3));
    }
    while (performance.now() - t0 < 25000) { const s = mod.getSmartSnapshot(); const a = s.session && s.session.analysis; if (a && (a.status === 'cancelled' || a.status === 'done')) break; await new Promise((r) => setTimeout(r, 12)); }
    await new Promise((r) => setTimeout(r, 200));
    const s = mod.getSmartSnapshot();
    return { clicked, status: s.session.analysis.status, done: s.session.analysis.done, total: s.session.analysis.total, analyzed: s.images.filter((i) => i.status === 'done').length, queued: s.images.filter((i) => i.status === 'queued' && !i.primaryId).length, failed: s.images.filter((i) => i.status === 'failed' && !i.primaryId).length };
  })()`);
  const s = await c.snap();
  ok('C1 cancel stops analysis early', canc.clicked === true && canc.status === 'cancelled' && canc.analyzed >= 1 && canc.analyzed < 11 && canc.queued === 10 && canc.failed === 1, JSON.stringify(canc));
  const btn = await c.ev(`(() => { const b = document.querySelector('#ss-analyze'); return b ? { act: b.dataset.ssAct, text: b.textContent.trim() } : null; })()`);
  ok('C2 resume offered for remaining pending', !!btn && btn.act === 'analyze' && /Resume analysis \(\d+\)/.test(btn.text) && /\(10\)/.test(btn.text), JSON.stringify(btn));
  ok('C3 partial analysis never forces folders or decisions', s.folders.every((f) => !f.accepted && !f.userModified && !f.rejected) && s.images.every((i) => !i.keep && !i.folderId), JSON.stringify(s.folders));
  await c.click('#ss-analyze');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session && s.session.analysis && s.session.analysis.status === 'done' && !!document.querySelector('#ss-analyze[data-ss-act="analyze"]'); })`, 90000, 'analyze done');
  await wait(600);
  S = await c.snap();
  byName = Object.fromEntries(S.images.map((i) => [i.name, i]));
  const btn2 = await c.ev(`document.querySelector('#ss-analyze')?.textContent.trim()`);
  ok('C4 resume completes analysis', S.session.analysis.status === 'done' && S.images.filter((i) => i.status === 'done').length === 11 && S.images.filter((i) => i.status === 'failed').length === 1 && /Re-analyze all/.test(btn2 || ''), JSON.stringify({ a: S.session.analysis, btn2 }));
  const shots = S.images.filter((i) => !i.primaryId);
  const validGenre = shots.every((i) => i.status !== 'done' || (typeof i.analysis.genre === 'string' && i.analysis.genre.length > 0));
  const metaOk = shots.every((i) => i.status !== 'done' || (i.analysis.provider === 'local' && Number.isFinite(i.analysis.conf) && i.analysis.conf >= 30 && i.analysis.conf <= 96 && Array.isArray(i.analysis.reasons) && i.analysis.reasons.length > 0 && !!i.analysis.hash));
  ok('C5 analysis is genuine local heuristic with calibrated confidence', validGenre && metaOk, JSON.stringify(shots.filter((i) => i.status === 'done').map((i) => [i.name, i.analysis.cls, i.analysis.conf, i.analysis.provider, i.analysis.reasons])));
  ok('C6 synthetic calibration: sharp green, blur red, dark red, bright uncertain', byName['v58_sharpA.jpg'].cls === 'green' && byName['v58_blur.jpg'].cls === 'red' && byName['v58_dark.jpg'].cls === 'red' && byName['v58_bright.jpg'].cls === 'uncertain', JSON.stringify(SYNTH.map((n) => [n, byName[n].cls, byName[n].analysis && byName[n].analysis.conf])));
  ok('C7 corrupt stays failed with no fabricated analysis', byName['corrupt.jpg'].status === 'failed' && byName['corrupt.jpg'].analysis === null && byName['corrupt.jpg'].cls === 'failed');
  const trio = [byName['v58_sharpA.jpg'], byName['v58_burstA.jpg'], byName['v58_burstB.jpg']];
  const gids = new Set(shots.filter((i) => i.simGroup).map((i) => i.simGroup));
  ok('C8 burst/near-duplicate similarity grouping', !!trio[0].simGroup && trio[0].simGroup === trio[1].simGroup && trio[1].simGroup === trio[2].simGroup && gids.size >= 2, JSON.stringify({ trio: trio.map((t) => t.simGroup), gids: [...gids] }));
  const roots = S.folders.filter((f) => f.suggested && !f.parentId);
  ok('C9 AI proposes evidence-based folders without forcing', roots.length >= 1 && S.folders.every((f) => f.suggested && !f.accepted && !f.userModified) && shots.every((i) => i.folderId === null) && shots.some((i) => !!i.proposed), JSON.stringify(S.folders.map((f) => [f.name, f.parentId, f.accepted])));
  ok('C10 nothing auto-kept or auto-approved', S.images.every((i) => !i.keep && !i.approvedAt && !i.catalogId));
  ok('C11 no external network requests during local analysis', c.external().length === 0, JSON.stringify(c.external()));
  await c.shot('03-analyzed.png');
}

/* ---------- D. suggestions accept/reject, undo/redo, compare ---------- */
let accRoot = null; let rejRoot = null;
let detachedId = null; let detachedGroup = null; let cmpGid = null; let cmpCount = 0;
{
  const desc = (fid) => { const set = new Set([fid]); let grew = true; while (grew) { grew = false; for (const f of S.folders) if (f.parentId && set.has(f.parentId) && !set.has(f.id)) { set.add(f.id); grew = true; } } return set; };
  const roots = S.folders.filter((f) => f.suggested && !f.parentId);
  const shots = S.images.filter((i) => !i.primaryId);
  const countFor = (r) => { const set = desc(r.id); return shots.filter((i) => i.proposed && set.has(i.proposed)).length; };
  const ranked = roots.map((r) => ({ r, n: countFor(r) })).sort((a, b) => b.n - a.n);
  accRoot = ranked[0].r; rejRoot = (ranked[1] || {}).r || null;
  ok('D1 at least two suggested folder roots', roots.length >= 2, JSON.stringify(roots.map((r) => r.name)));
  const accSet = desc(accRoot.id);
  await c.click(`.ss-side [data-ss-act="accept-sug"][data-id="${accRoot.id}"]`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); const f = s.folders.find((x) => x.id === ${JSON.stringify(accRoot.id)}); return !!(f && f.accepted && s.images.some((i) => i.folderId)); })`, 8000, 'accept');
  let s = await c.snap();
  const movedAcc = s.images.filter((i) => i.folderId && !i.primaryId && accSet.has(i.folderId)).length;
  const cr3 = s.images.find((i) => i.name === 'IMG_2001.CR3'); const jpg = s.images.find((i) => i.name === 'IMG_2001.JPG');
  ok('D2 accepting suggestion moves its shots (and RAW/JPEG pair together)', movedAcc === ranked[0].n && movedAcc >= 2 && s.images.filter((i) => i.folderId).every((i) => accSet.has(i.folderId)) && cr3.folderId === jpg.folderId, JSON.stringify({ movedAcc, want: ranked[0].n, cr3: cr3.folderId, jpg: jpg.folderId }));
  if (rejRoot) {
    const rejIds = s.images.filter((i) => !i.primaryId && i.proposed && desc(rejRoot.id).has(i.proposed)).map((i) => i.id);
    await c.click(`.ss-side [data-ss-act="reject-sug"][data-id="${rejRoot.id}"]`);
    await c.poll(`import('./js/smartsort.js?v=59').then(m => { const f = m.getSmartSnapshot().folders.find((x) => x.id === ${JSON.stringify(rejRoot.id)}); return !!(f && f.rejected); })`, 8000, 'reject');
    s = await c.snap();
    ok('D3 rejecting suggestion leaves shots unsorted', rejIds.length >= 1 && rejIds.every((id) => { const im = s.images.find((x) => x.id === id); return im && im.folderId === null && im.proposed === null; }), JSON.stringify(rejIds));
    await c.click(`.ss-nav[data-view="unsorted"]`);
    await wait(250);
    const unsortedCards = await c.ev(`[...document.querySelectorAll('.ss-card')].map((el) => el.dataset.ssId)`);
    ok('D4 rejected shots appear under Unsorted', rejIds.every((id) => unsortedCards.includes(id)), JSON.stringify({ unsortedCards, rejIds }));
    await c.click(`.ss-nav[data-view="all"]`);
    await wait(200);
  } else ok('D3 rejecting suggestion leaves shots unsorted', false, 'no second root');
  // undo / redo buttons
  await c.click('.ss-top [data-ss-act="undo"]');
  await wait(350);
  s = await c.snap();
  const rejUndone = rejRoot ? !s.folders.find((x) => x.id === rejRoot.id).rejected : true;
  await c.click('.ss-top [data-ss-act="undo"]');
  await wait(350);
  s = await c.snap();
  const accUndone = !s.folders.find((x) => x.id === accRoot.id).accepted && s.images.every((i) => i.folderId === null);
  await c.click('.ss-top [data-ss-act="redo"]');
  await c.click('.ss-top [data-ss-act="redo"]');
  await wait(400);
  s = await c.snap();
  const redone = s.folders.find((x) => x.id === accRoot.id).accepted && (!rejRoot || s.folders.find((x) => x.id === rejRoot.id).rejected) && s.images.some((i) => i.folderId);
  ok('D5 undo/redo buttons revert and re-apply organization', rejUndone && accUndone && redone, JSON.stringify({ rejUndone, accUndone, redone }));
  // keyboard undo/redo
  await c.ev(`document.querySelector('.ss-card')?.focus()`);
  await c.key('z', 4);
  await wait(350);
  s = await c.snap();
  const kbUndo = rejRoot ? !s.folders.find((x) => x.id === rejRoot.id).rejected : true;
  await c.ev(`document.querySelector('.ss-card')?.focus()`);
  await c.key('z', 4 | 8);
  await wait(350);
  s = await c.snap();
  const kbRedo = !rejRoot || s.folders.find((x) => x.id === rejRoot.id).rejected;
  ok('D6 keyboard undo/redo works', kbUndo && kbRedo, JSON.stringify({ kbUndo, kbRedo }));

  // Similar shots view
  await c.click('.ss-nav[data-view="similar"]');
  await wait(350);
  const groups = await c.ev(`[...document.querySelectorAll('.ss-group')].map((g) => ({ gid: g.dataset.gid, n: g.querySelectorAll('.ss-card').length, pref: g.querySelector('.ss-chip-pref')?.textContent.trim() || '' }))`);
  ok('D7 similar view groups shots with AI-preferred mark', groups.length >= 2 && groups.every((g) => g.n >= 2) && groups.some((g) => g.pref.length > 0), JSON.stringify(groups));
  const big = [...groups].sort((a, b) => b.n - a.n)[0];
  cmpGid = big.gid; cmpCount = big.n;
  await c.click(`.ss-group[data-gid="${cmpGid}"] [data-ss-act="compare-open"]`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().mode === 'compare')`, 6000, 'compare open');
  await wait(600);
  const cmp = await c.ev(`(() => { const panes = [...document.querySelectorAll('#ss-compare-panes .ss-pane')]; return { n: panes.length, ids: panes.map((p) => p.dataset.ssId), badges: document.querySelectorAll('.ss-pref-badge').length, pos: document.querySelector('#ss-cmp-pos')?.textContent.trim(), note: document.querySelector('#ss-compare .ss-cmp-note')?.textContent.trim() || '', why: [...document.querySelectorAll('.ss-pane-why')].map((p) => p.textContent.trim()).filter(Boolean), focused: document.querySelector('.ss-pane.focused')?.dataset.idx, img: (() => { const im = document.querySelector('.ss-cmp-img'); return im ? { complete: im.complete, nw: im.naturalWidth, src: im.src.slice(0, 5) } : null; })(), zoomBtns: [...document.querySelectorAll('.ss-pane .ss-zb')].length }; })()`);
  ok('D8 side-by-side compare shows preferred candidate + explanation', cmp.n === cmpCount && cmp.badges === 1 && cmp.pos === `1 / ${cmpCount}` && cmp.focused === '0' && (cmp.note.length > 8 || cmp.why.some((w) => w.length > 8)) && cmp.zoomBtns >= 3 && cmp.ids.every(Boolean), JSON.stringify(cmp));
  ok('D9 compare images load from preview proxy', !!cmp.img && (cmp.img.complete ? cmp.img.nw > 0 : true) && cmp.img.src === 'blob:', JSON.stringify(cmp.img));
  await c.shot('05-compare.png');
  await c.click('[data-ss-act="compare-next"]');
  await wait(200);
  const pos2 = await c.ev(`({ pos: document.querySelector('#ss-cmp-pos')?.textContent.trim(), focused: document.querySelector('.ss-pane.focused')?.dataset.idx })`);
  await c.click('[data-ss-act="compare-prev"]');
  await wait(200);
  const pos1 = await c.ev(`({ pos: document.querySelector('#ss-cmp-pos')?.textContent.trim(), focused: document.querySelector('.ss-pane.focused')?.dataset.idx })`);
  ok('D10 move between similar images', pos2.pos === `2 / ${cmpCount}` && pos2.focused === '1' && pos1.pos === `1 / ${cmpCount}` && pos1.focused === '0', JSON.stringify({ pos2, pos1 }));
  await c.ev(`document.querySelector('.ss-pane.focused')?.focus()`);
  await c.key('ArrowRight');
  await wait(200);
  const posK = await c.ev(`({ pos: document.querySelector('#ss-cmp-pos')?.textContent.trim(), focused: document.querySelector('.ss-pane.focused')?.dataset.idx })`);
  await c.key('ArrowLeft');
  await wait(200);
  ok('D11 arrow keys move between images', posK.pos === `2 / ${cmpCount}` && posK.focused === '1', JSON.stringify(posK));
  await c.click('[data-ss-act="zoom-in"]'); await wait(120);
  await c.click('[data-ss-act="zoom-in"]'); await wait(120);
  const z = await c.ev(`(async () => ({ z: (await import('./js/smartsort.js?v=59')).getSmartSnapshot().compare.zoom, style: (document.querySelector('.ss-pane.focused .ss-cmp-img') || document.querySelector('.ss-cmp-img'))?.style.getPropertyValue('--ss-zoom') || '' }))()`);
  await c.click('[data-ss-act="zoom-out"]'); await wait(120);
  const z2 = await c.ev(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().compare.zoom)`);
  await c.click('[data-ss-act="zoom-reset"]'); await wait(120);
  const z3 = await c.ev(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().compare.zoom)`);
  await c.ev(`document.querySelector('.ss-pane.focused')?.focus()`);
  await c.key('+'); await wait(150);
  const zk = await c.ev(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().compare.zoom)`);
  await c.ev(`document.querySelector('.ss-pane.focused')?.focus()`);
  await c.key('0'); await wait(150);
  const zk0 = await c.ev(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().compare.zoom)`);
  ok('D12 zoom controls and shortcuts', z.z === 2 && z.style === '2' && z2 === 1.5 && z3 === 1 && zk === 1.5 && zk0 === 1, JSON.stringify({ z, z2, z3, zk, zk0 }));
  await c.click('[data-ss-act="compare-full"]'); await wait(350);
  const full = await c.ev(`(() => { const el = document.querySelector('#ss-compare'); const r = el?.getBoundingClientRect(); return { cls: el?.classList.contains('ss-fullscreen'), w: r?.width, h: r?.height }; })()`);
  await c.shot('05b-compare-full.png');
  await c.ev(`document.querySelector('.ss-pane.focused')?.focus()`);
  await c.key('Escape'); await wait(300);
  const afterEsc1 = await c.ev(`(async () => ({ mode: (await import('./js/smartsort.js?v=59')).getSmartSnapshot().mode, full: document.querySelector('#ss-compare')?.classList.contains('ss-fullscreen') || false }))()`);
  await c.ev(`document.querySelector('.ss-pane.focused')?.focus()`);
  await c.key('Escape'); await wait(350);
  const afterEsc2 = await c.ev(`import('./js/smartsort.js?v=59').then(m => ({ mode: m.getSmartSnapshot().mode, hasCompare: !!document.querySelector('#ss-compare') }))`);
  ok('D13 fullscreen compare + Esc steps out', full.cls === true && full.w >= 1400 && full.h >= 850 && afterEsc1.mode === 'compare' && afterEsc1.full === false && afterEsc2.mode === 'grid' && !afterEsc2.hasCompare, JSON.stringify({ full, afterEsc1, afterEsc2 }));
  // reopen compare for approval actions
  await c.click(`.ss-group[data-gid="${cmpGid}"] [data-ss-act="compare-open"]`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().mode === 'compare')`, 6000);
  await wait(400);
  const paneIds = await c.ev(`[...document.querySelectorAll('#ss-compare-panes .ss-pane')].map((p) => p.dataset.ssId)`);
  for (const pid of paneIds) {
    await c.ev(`(() => { const pane = document.querySelector('.ss-pane[data-ss-id=' + ${JSON.stringify(JSON.stringify(pid))} + ']'); const btn = pane && pane.querySelector('[data-ss-act="pane-approve"]'); if (btn) btn.click(); })()`);
    await wait(200);
  }
  let s2 = await c.snap();
  ok('D14 manual selection of multiple similar images', paneIds.every((pid) => s2.images.find((i) => i.id === pid)?.keep === true), JSON.stringify(paneIds.map((pid) => [pid, s2.images.find((i) => i.id === pid)?.keep])));
  const keepAllBefore = await c.ev(`(() => { const b = document.querySelector('#ss-compare [data-ss-act="keepall"]'); return b ? b.disabled : null; })()`);
  // detach one pane first, verify member leaves group, then keepall on remaining? keepall marks all members incl. detached? detached noSimGroup → excluded from group members. Do keepall first on whole group being >= 2.
  await c.click('[data-ss-act="compare-close"]'); await wait(300);
  // reset: clear keeps for this group to test keepall cleanly
  await c.click('.ss-nav[data-view="all"]'); await wait(250);
  for (const pid of paneIds) {
    await c.ev(`(() => { const chk = document.querySelector('.ss-check[data-id=' + ${JSON.stringify(JSON.stringify(pid))} + ']'); if (chk && !chk.getAttribute('aria-checked')?.includes('true')) chk.click(); })()`);
    await wait(80);
  }
  // simpler: select those cards then sel-exclude then sel-clear
  for (const pid of paneIds) {
    const checked = await c.ev(`document.querySelector('.ss-card[data-ss-id=' + ${JSON.stringify(JSON.stringify(pid))} + ']')?.classList.contains('sel')`);
    if (!checked) { await c.click(`.ss-check[data-id="${pid}"]`); await wait(120); }
  }
  await c.click('[data-ss-act="sel-exclude"]'); await wait(200);
  await c.click('[data-ss-act="sel-clear"]'); await wait(200);
  S = await c.snap();
  ok('D15 cleared keeps via selection bar', paneIds.every((pid) => S.images.find((i) => i.id === pid)?.keep === false) && keepAllBefore === false, JSON.stringify({ keepAllBefore }));
  await c.click('.ss-nav[data-view="similar"]'); await wait(300);
  await c.click(`.ss-group[data-gid="${cmpGid}"] [data-ss-act="compare-open"]`); await wait(500);
  await c.click('#ss-compare [data-ss-act="keepall"]'); await wait(350);
  S = await c.snap();
  const keepAllState = await c.ev(`(() => { const b = document.querySelector('#ss-compare [data-ss-act="keepall"]'); return b ? b.disabled : null; })()`);
  ok('D16 keep all in a similar group', paneIds.every((pid) => S.images.find((i) => i.id === pid)?.keep === true) && keepAllState === true, JSON.stringify({ keepAllState, keeps: paneIds.map((pid) => S.images.find((i) => i.id === pid)?.keep) }));
  // detach last pane
  const lastId = paneIds[paneIds.length - 1];
  detachedId = lastId; detachedGroup = cmpGid;
  await c.ev(`(() => { const pane = document.querySelector('#ss-compare-panes .ss-pane[data-ss-id=' + ${JSON.stringify(JSON.stringify(lastId))} + ']'); pane?.querySelector('[data-ss-act="detach"]')?.click(); })()`);
  await wait(350);
  S = await c.snap();
  const stillCompare = S.mode === 'compare';
  ok('D17 moving an image out of a similar group', S.images.find((i) => i.id === lastId)?.noSimGroup === true && S.images.find((i) => i.id === lastId)?.simGroup == null, JSON.stringify({ stillCompare, detached: S.images.find((i) => i.id === lastId) }));
  if (stillCompare) { await c.click('[data-ss-act="compare-close"]'); await wait(300); }
  await c.click('.ss-nav[data-view="all"]'); await wait(250);
  await c.click(`.ss-thumb[data-id="${lastId}"]`); await wait(300);
  const rejoinExists = await c.ev(`!!document.querySelector('#ss-info [data-ss-act="rejoin"]')`);
  await c.click('#ss-info [data-ss-act="rejoin"]'); await wait(350);
  S = await c.snap();
  ok('D18 removed image can be rejoined to its group', rejoinExists && S.images.find((i) => i.id === lastId)?.noSimGroup !== true, JSON.stringify({ rejoinExists, img: S.images.find((i) => i.id === lastId) }));
  await c.click('#ss-info [data-ss-act="focus-clear"]'); await wait(150);
  const starCheck = await c.ev(`(() => { const h = document.querySelector('#ss-root').innerHTML; return { star: /[★☆]/.test(h), starCls: !!document.querySelector('#ss-root [class*="star"]') }; })()`);
  ok('D19 no star ratings anywhere in Smart Sort', !starCheck.star && !starCheck.starCls, JSON.stringify(starCheck));
  // clear all keeps set by keepall for later sections
  await c.click('[data-ss-act="sel-all-visible"]'); await wait(200);
  await c.click('[data-ss-act="sel-exclude"]'); await wait(200);
  await c.click('[data-ss-act="sel-clear"]'); await wait(200);
  S = await c.snap();
  ok('D20 keeps reset for next steps', S.images.every((i) => !i.keep));
}

/* ---------- E. folders: create, rename, subfolder, split, merge, delete ---------- */
let csId = null; let subId = null; let sfId = null; let fpFolder = null;
{
  const mkFolder = async (name, viaEnter = false) => {
    await c.click('#ss-new-folder');
    await c.poll(`!!document.querySelector('#ss-modal[data-mtype="folder-new"] #ss-modal-input')`, 4000, 'folder modal');
    await c.ev(`(() => { const i = document.querySelector('#ss-modal-input'); i.value = ${JSON.stringify(name)}; i.focus(); })()`);
    if (viaEnter) await c.key('Enter'); else await c.click('#ss-modal-ok');
    await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().folders.some((f) => f.name === ${JSON.stringify(name)}))`, 6000, 'folder ' + name);
    await wait(600);
    const s = await c.snap();
    return s.folders.find((f) => f.name === name).id;
  };
  csId = await mkFolder('Client Selects');
  sfId = await mkFolder('Second Folder', true);
  let s = await c.snap();
  const created = s.folders.filter((f) => [csId, sfId].includes(f.id));
  ok('E1 create folders (button + Enter key)', created.length === 2 && created.every((f) => !f.suggested && !f.parentId), JSON.stringify(created));
  // move two shots
  const canonId = byName['canon_24-70.jpg'].id; const pairJpgId = byName['IMG_2001.JPG'].id;
  await c.click(`.ss-check[data-id="${canonId}"]`); await wait(160);
  await c.click(`.ss-check[data-id="${pairJpgId}"]`); await wait(160);
  const selbar = await c.ev(`(() => { const b = document.querySelector('#ss-selbar'); return b ? { n: b.querySelector('.ss-sel-n')?.textContent.trim(), opts: [...b.querySelectorAll('#ss-move-select option')].map((o) => o.value), cbtns: [...b.querySelectorAll('.ss-cbtn')].map((x) => x.dataset.cls) } : null; })()`);
  await c.setVal('#ss-move-select', csId, 'change');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.images.find((i) => i.id === ${JSON.stringify(canonId)}).folderId === ${JSON.stringify(csId)} && s.images.find((i) => i.id === ${JSON.stringify(pairJpgId)}).folderId === ${JSON.stringify(csId)} && s.sel.length === 0; })`, 6000, 'move');
  ok('E2 selection bar moves shots into a folder', !!selbar && selbar.opts.includes(csId) && selbar.opts.includes('__unsorted') && selbar.cbtns.includes('green') && selbar.cbtns.includes('') && selbar.n.includes('2'), JSON.stringify(selbar));
  // remove one from folder without deleting
  await c.click(`.ss-check[data-id="${canonId}"]`); await wait(160);
  await c.click('[data-ss-act="sel-remove-folder"]'); await wait(300);
  s = await c.snap();
  ok('E3 remove from folder keeps the photograph', s.images.find((i) => i.id === canonId)?.folderId === null && !!s.images.find((i) => i.id === canonId) && s.images.find((i) => i.id === pairJpgId)?.folderId === csId, JSON.stringify(s.images.find((i) => i.id === canonId)));
  // rename via folder menu
  await c.click(`.ss-frow [data-ss-act="folder-menu"][data-id="${csId}"]`); await wait(250);
  const menu = await c.ev(`(() => { const m = document.querySelector('#ss-modal[data-mtype="folder-menu"]'); return m ? [...m.querySelectorAll('.ss-menu-item')].map((b) => ({ act: b.dataset.ssAct, dis: b.disabled })) : null; })()`);
  await c.click('#ss-modal [data-ss-act="menu-rename"]'); await wait(250);
  await c.ev(`(() => { const i = document.querySelector('#ss-modal-input'); i.value = 'Client Picks'; i.focus(); })()`);
  await c.click('#ss-modal-ok');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().folders.some((f) => f.id === ${JSON.stringify(csId)} && f.name === 'Client Picks'))`, 5000, 'rename');
  ok('E4 folder menu offers management actions & rename works', !!menu && ['menu-rename', 'menu-subfolder', 'menu-merge', 'menu-delete'].every((a) => menu.some((x) => x.act === a)) && true, JSON.stringify(menu));
  // subfolder
  await c.click(`.ss-frow [data-ss-act="folder-menu"][data-id="${csId}"]`); await wait(250);
  await c.click('#ss-modal [data-ss-act="menu-subfolder"]'); await wait(250);
  await c.ev(`(() => { const i = document.querySelector('#ss-modal-input'); i.value = 'Web Size'; i.focus(); })()`);
  await c.click('#ss-modal-ok');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().folders.some((f) => f.name === 'Web Size' && f.parentId === ${JSON.stringify(csId)}))`, 5000, 'subfolder');
  s = await c.snap();
  subId = s.folders.find((f) => f.name === 'Web Size').id;
  ok('E5 subfolder created under parent', !!subId);
  // split: navigate into Client Picks, select its shot, split
  await c.click(`.ss-fname[data-view="folder"][data-id="${csId}"]`); await wait(350);
  const folderView = await c.ev(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return { view: s.view, cards: [...document.querySelectorAll('.ss-card')].map((el) => el.dataset.ssId) }; })`);
  ok('E6 folder view lists its photographs', folderView.view.type === 'folder' && folderView.view.id === csId && folderView.cards.length === 1 && folderView.cards[0] === byName['IMG_2001.JPG'].id, JSON.stringify(folderView));
  await c.click(`.ss-check[data-id="${byName['IMG_2001.JPG'].id}"]`); await wait(160);
  await c.click('[data-ss-act="split-open"]'); await wait(250);
  await c.ev(`(() => { const i = document.querySelector('#ss-modal-input'); i.value = 'Best of'; i.focus(); })()`);
  await c.click('#ss-modal-ok');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().folders.some((f) => f.name === 'Best of'))`, 5000, 'split');
  s = await c.snap();
  let bestId = s.folders.find((f) => f.name === 'Best of').id;
  const bestF = s.folders.find((f) => f.id === bestId);
  ok('E7 split folder creates sibling and moves selected shots', bestF.parentId === null && s.images.find((i) => i.id === byName['IMG_2001.JPG'].id)?.folderId === bestId, JSON.stringify(bestF));
  // merge Best of into Second Folder
  await c.click('.ss-nav[data-view="all"]'); await wait(250);
  await c.click(`.ss-frow [data-ss-act="folder-menu"][data-id="${bestId}"]`); await wait(250);
  await c.click('#ss-modal [data-ss-act="menu-merge"]'); await wait(250);
  const mergeOpts = await c.ev(`[...document.querySelectorAll('#ss-modal[data-mtype="folder-merge"] #ss-modal-select option')].map((o) => o.value)`);
  const mergeOk = await c.setVal('#ss-modal-select', sfId, 'change');
  await c.click('#ss-modal-ok');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return !s.folders.some((f) => f.id === ${JSON.stringify(bestId)}) && s.images.find((i) => i.id === ${JSON.stringify(byName['IMG_2001.JPG'].id)}).folderId === ${JSON.stringify(sfId)}; })`, 6000, 'merge');
  ok('E8 merge folders moves photographs to target', mergeOk === 'ok' && mergeOpts.includes(sfId) && !mergeOpts.includes(bestId), JSON.stringify({ mergeOpts }));
  // delete Client Picks (with subfolder), images untouched
  await c.click(`.ss-frow [data-ss-act="folder-menu"][data-id="${csId}"]`); await wait(250);
  await c.click('#ss-modal [data-ss-act="menu-delete"]'); await wait(250);
  const delModal = await c.ev(`!!document.querySelector('#ss-modal[data-mtype="folder-delete"]')`);
  await c.click('#ss-modal-ok'); await wait(350);
  s = await c.snap();
  ok('E9 delete folder removes hierarchy only, never photos', delModal && !s.folders.some((f) => f.id === csId) && !s.folders.some((f) => f.id === subId) && s.images.length === 13, JSON.stringify(s.folders.map((f) => f.name)));
  await c.click('.ss-top [data-ss-act="undo"]'); await wait(300);
  const undoDel = (await c.snap()).folders.some((f) => f.id === csId);
  await c.click('.ss-top [data-ss-act="redo"]'); await wait(300);
  const redoDel = !(await c.snap()).folders.some((f) => f.id === csId);
  ok('E10 folder delete is undoable/redoable', undoDel && redoDel);
  S = await c.snap();
  await c.shot('04-folders.png');
}

/* ---------- F. info panel, overrides, selection, filters ---------- */
{
  const canonId = byName['canon_24-70.jpg'].id; const blurId = byName['v58_blur.jpg'].id; const brightId = byName['v58_bright.jpg'].id; const burstAId = byName['v58_burstA.jpg'].id;
  await c.click(`.ss-thumb[data-id="${canonId}"]`); await wait(500);
  const info = await c.ev(`(() => { const p = document.querySelector('#ss-info'); if (!p) return null; const dl = [...p.querySelectorAll('.ss-dl dt')].map((dt) => [dt.textContent.trim(), dt.nextElementSibling ? dt.nextElementSibling.textContent.trim() : '']); const im = p.querySelector('.ss-info-img img'); return { text: p.innerText, dl, badge: p.querySelector('.ss-badge')?.textContent.trim() || '', conf: p.querySelector('.ss-conf-line')?.textContent.trim() || '', explain: p.querySelector('.ss-explain')?.textContent.trim() || '', chips: p.querySelectorAll('.ss-chip').length, ov: [...p.querySelectorAll('[data-ss-act="override"]')].map((b) => b.dataset.cls), img: im ? { complete: im.complete, nw: im.naturalWidth, src: im.src.slice(0, 5) } : null }; })()`);
  const has = (re) => info.dl.some((r) => re.test(r[0])) || info.dl.some((r) => re.test(r[1]));
  ok('F1 info panel shows AI classification, confidence & explanation', !!info && /canon_24-70\.jpg/.test(info.text) && /%/.test(info.conf) && info.explain.length > 12 && (info.badge.includes('Strong') || info.badge.includes('Review') || info.badge.includes('Weak') || info.badge.includes('Uncertain')), JSON.stringify({ badge: info?.badge, conf: info?.conf, explain: info?.explain }));
  ok('F2 info panel shows file metadata (type, capture date source, camera, lens)', has(/JPEG/i) && has(/modified|EXIF/i) && has(/Canon/i) && has(/24-70/), JSON.stringify(info.dl));
  ok('F3 info panel shows scene, subjects & preview', info.chips >= 1 && !!info.img && info.img.src === 'blob:' && /detected scene/i.test(info.text), JSON.stringify({ chips: info.chips, img: info.img, labels: info.text.slice(0, 160) }));
  ok('F4 override controls present for 3 colors + uncertain + unclassified', ['green', 'yellow', 'red', 'uncertain', 'unclassified'].every((x) => info.ov.includes(x)), JSON.stringify(info.ov));
  await c.shot('06-info.png');
  // pair info
  await c.click(`.ss-thumb[data-id="${byName['IMG_2001.JPG'].id}"]`); await wait(350);
  const pairTxt = await c.ev(`document.querySelector('#ss-info')?.innerText || ''`);
  ok('F5 info panel explains RAW/JPEG pair', /RAW/i.test(pairTxt) && /IMG_2001\.CR3/.test(pairTxt));
  // override + clear
  await c.click(`.ss-thumb[data-id="${canonId}"]`); await wait(350);
  const aiCls = S.images.find((i) => i.id === canonId).cls;
  await c.click(`#ss-info [data-ss-act="override"][data-id="${canonId}"][data-cls="yellow"]`); await wait(300);
  let s = await c.snap();
  const ov = await c.ev(`({ manualCard: !!document.querySelector('.ss-card[data-ss-id="${canonId}"] .ss-manual'), clearBtn: !!document.querySelector('#ss-info [data-ss-act="override-clear"]'), state: document.querySelector('#ss-info .ss-info-state')?.textContent.trim() || '' })`);
  ok('F6 single override marks manual & persists as app data', s.images.find((i) => i.id === canonId).manual === 'yellow' && s.images.find((i) => i.id === canonId).cls === 'yellow' && ov.manualCard && ov.clearBtn, JSON.stringify({ manual: s.images.find((i) => i.id === canonId).manual, ov }));
  await c.click(`#ss-info [data-ss-act="override-clear"][data-id="${canonId}"]`); await wait(300);
  s = await c.snap();
  ok('F7 clearing override restores AI classification', s.images.find((i) => i.id === canonId).manual === null && s.images.find((i) => i.id === canonId).cls === aiCls, JSON.stringify({ manual: s.images.find((i) => i.id === canonId).manual, cls: s.images.find((i) => i.id === canonId).cls, aiCls }));
  // keyboard quick override 1-4 (focus via clicking the thumb, then DOM-focus the card inside #ss-root)
  await c.click(`.ss-thumb[data-id="${burstAId}"]`); await wait(300);
  await c.ev(`document.querySelector('.ss-card.focused')?.focus()`);
  await c.key('3'); await wait(300);
  const m3 = (await c.snap()).images.find((i) => i.id === burstAId).manual;
  await c.ev(`document.querySelector('.ss-card.focused')?.focus()`);
  await c.key('4'); await wait(300);
  const m4 = (await c.snap()).images.find((i) => i.id === burstAId).manual;
  await c.click('.ss-top [data-ss-act="undo"]'); await wait(300);
  const u1 = (await c.snap()).images.find((i) => i.id === burstAId).manual;
  await c.click('.ss-top [data-ss-act="undo"]'); await wait(300);
  const u2 = (await c.snap()).images.find((i) => i.id === burstAId).manual;
  ok('F8 keyboard 3/4 quick-classifies and stays undoable', m3 === 'red' && m4 === 'uncertain' && u1 === 'red' && u2 === null, JSON.stringify({ m3, m4, u1, u2 }));
  // bulk classify
  await c.click(`.ss-check[data-id="${blurId}"]`); await wait(150);
  await c.click(`.ss-check[data-id="${brightId}"]`); await wait(150);
  await c.click('#ss-selbar [data-ss-act="bulk-class"][data-cls="green"]'); await wait(300);
  let s2 = await c.snap();
  const bulkG = [blurId, brightId].map((id) => s2.images.find((i) => i.id === id).manual);
  await c.click('#ss-selbar [data-ss-act="bulk-class"][data-cls=""]'); await wait(300);
  s2 = await c.snap();
  const bulkC = [blurId, brightId].map((id) => s2.images.find((i) => i.id === id).manual);
  ok('F9 bulk classification applies & AI-clear restores', bulkG.every((x) => x === 'green') && bulkC.every((x) => x === null), JSON.stringify({ bulkG, bulkC }));
  // mark / exclude bulk
  await c.click('#ss-selbar [data-ss-act="sel-mark"]'); await wait(300);
  s2 = await c.snap();
  const marked = [blurId, brightId].map((id) => s2.images.find((i) => i.id === id).keep);
  await c.click('#ss-selbar [data-ss-act="sel-exclude"]'); await wait(300);
  s2 = await c.snap();
  const excluded = [blurId, brightId].map((id) => s2.images.find((i) => i.id === id).keep);
  await c.click('#ss-selbar [data-ss-act="sel-clear"]'); await wait(200);
  ok('F10 mark for approval / exclude toggles', marked.every((x) => x === true) && excluded.every((x) => x === false), JSON.stringify({ marked, excluded }));
  // keyboard p / x / space / escape (focusId set by clicking the thumb)
  await c.click(`.ss-thumb[data-id="${blurId}"]`); await wait(300);
  await c.ev(`document.querySelector('.ss-card.focused')?.focus()`);
  await c.key('p'); await wait(250);
  const kp = (await c.snap()).images.find((i) => i.id === blurId).keep;
  await c.ev(`document.querySelector('.ss-card.focused')?.focus()`);
  await c.key('x'); await wait(250);
  const kx = (await c.snap()).images.find((i) => i.id === blurId).keep;
  await c.ev(`document.querySelector('.ss-card.focused')?.focus()`);
  await c.key(' '); await wait(250);
  let ks = await c.snap();
  const kspace = { sel: ks.sel.includes(blurId), focus: ks.focusId };
  await c.ev(`document.querySelector('.ss-card.focused')?.focus()`);
  await c.key('Escape'); await wait(250);
  ks = await c.snap();
  const kesc1 = { focus: ks.focusId, sel: ks.sel.length };
  await c.ev(`document.querySelector('.ss-card')?.focus()`);
  await c.key('Escape'); await wait(250);
  ks = await c.snap();
  ok('F11 keyboard p/x/space/Escape selection shortcuts', kp === true && kx === false && kspace.sel && kspace.focus === blurId && kesc1.focus === null && kesc1.sel === 1 && ks.sel.length === 0 && ks.focusId === null, JSON.stringify({ kp, kx, kspace, kesc1, s: ks.sel.length }));
  // unclassified override
  await c.click(`.ss-thumb[data-id="${blurId}"]`); await wait(300);
  await c.click(`#ss-info [data-ss-act="override"][data-id="${blurId}"][data-cls="unclassified"]`); await wait(300);
  let s3 = await c.snap();
  const uncls = { manual: s3.images.find((i) => i.id === blurId).manual, cls: s3.images.find((i) => i.id === blurId).cls };
  await c.click(`#ss-info [data-ss-act="override-clear"][data-id="${blurId}"]`); await wait(300);
  s3 = await c.snap();
  ok('F12 can leave a photo unclassified, then restore AI', uncls.manual === 'unclassified' && uncls.cls === 'unclassified' && s3.images.find((i) => i.id === blurId).cls === 'red', JSON.stringify({ uncls, after: s3.images.find((i) => i.id === blurId).cls }));
  await c.click('#ss-info [data-ss-act="focus-clear"]'); await wait(200);
  // filters, search, sort
  await c.setVal('#ss-filter', 'uncertain', 'change'); await wait(400);
  const cardsU = await c.ev(`[...document.querySelectorAll('.ss-card')].map((el) => el.dataset.ssId)`);
  await c.setVal('#ss-filter', 'all', 'change'); await wait(300);
  await c.ev(`(() => { const el = document.querySelector('#ss-search'); el.value = 'canon'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(400);
  const cardsS = await c.ev(`[...document.querySelectorAll('.ss-card')].map((el) => el.dataset.ssId)`);
  await c.ev(`(() => { const el = document.querySelector('#ss-search'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(300);
  await c.setVal('#ss-sort', 'name', 'change'); await wait(300);
  const sortState = (await c.snap()).sort;
  await c.setVal('#ss-sort', 'time', 'change'); await wait(300);
  ok('F13 filter, search & sort narrow the grid', cardsU.length >= 1 && cardsU.includes(brightId) && cardsS.length === 1 && cardsS[0] === canonId && sortState === 'name', JSON.stringify({ cardsU: cardsU.length, cardsS, sortState }));
}

/* ---------- G. persistence, gating, copy approval, catalog, edit ---------- */
let fpId = null; let gTxnId = null;
{
  const keepNames = ['canon_24-70.jpg', 'IMG_2001.JPG', 'v58_sharpA.jpg', 'v58_burstA.jpg', 'v58_burstB.jpg'];
  const canonId = byName['canon_24-70.jpg'].id; const pairJpgId = byName['IMG_2001.JPG'].id;
  const keepIds = [canonId, pairJpgId, byName['v58_sharpA.jpg'].id, byName['v58_burstA.jpg'].id, byName['v58_burstB.jpg'].id];
  const blurId = byName['v58_blur.jpg'].id;
  // folder for picks
  await c.click('.ss-nav[data-view="all"]'); await wait(250);
  await c.click('#ss-new-folder');
  await c.poll(`!!document.querySelector('#ss-modal[data-mtype="folder-new"] #ss-modal-input')`, 4000);
  await c.ev(`(() => { const i = document.querySelector('#ss-modal-input'); i.value = 'Final Picks'; i.focus(); })()`);
  await c.click('#ss-modal-ok');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().folders.some((f) => f.name === 'Final Picks'))`, 5000);
  fpId = (await c.snap()).folders.find((f) => f.name === 'Final Picks').id;
  await wait(800);
  // move the five kept shots into Final Picks
  for (const id of keepIds) { await c.click(`.ss-check[data-id="${id}"]`); await wait(150); }
  await c.setVal('#ss-move-select', fpId, 'change');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().images.filter((i) => i.folderId === ${JSON.stringify(fpId)} && !i.primaryId).length === 5)`, 6000, 'move picks');
  await wait(400);
  // clear keeps, set final keeps
  await c.click('[data-ss-act="sel-all-visible"]'); await wait(180);
  await c.click('[data-ss-act="sel-exclude"]'); await wait(220);
  await c.click('[data-ss-act="sel-clear"]'); await wait(200);
  for (const id of keepIds) { await c.click(`.ss-check[data-id="${id}"]`); await wait(140); }
  await c.click('[data-ss-act="sel-mark"]'); await wait(300);
  await c.click('[data-ss-act="sel-clear"]'); await wait(200);
  // persistence marker: manual override on blur
  await c.click(`.ss-thumb[data-id="${blurId}"]`); await wait(300);
  await c.click(`#ss-info [data-ss-act="override"][data-id="${blurId}"][data-cls="yellow"]`); await wait(300);
  await c.click('#ss-info [data-ss-act="focus-clear"]'); await wait(200);
  const sB = await c.snap();
  const before = {
    keeps: sB.images.filter((i) => i.keep && !i.primaryId).map((i) => i.name).sort(),
    folderMap: Object.fromEntries(sB.images.filter((i) => !i.primaryId).map((i) => [i.name, i.folderId])),
    folders: sB.folders.map((f) => [f.name, f.parentId, !!f.rejected]).sort(),
    manual: sB.images.find((i) => i.id === blurId).manual,
    keepCount: sB.images.filter((i) => i.keep).length,
  };
  const txBefore = await c.ev(IDB_ALL('smartTx'));
  const shasBeforeApproval = { orig: ORIG.map((n) => shaFile(FIX + '/' + n) === shaBefore[n]), synth: SYNTH.map((n) => shaFile(FIX + '/' + n) === shaSynth[n]) };
  ok('G1 nothing written / no transaction before approval', txBefore.length === 0 && before.keeps.length === 5 && shasBeforeApproval.orig.every(Boolean) && shasBeforeApproval.synth.every(Boolean), JSON.stringify({ tx: txBefore.length, keeps: before.keeps }));
  // RELOAD → persistence
  await c.send('Page.reload');
  await wait(1800);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && s.session && s.images.length === 13; })`, 15000, 'reload session');
  await wait(600);
  const sR = await c.snap();
  const after = {
    sid: sR.session.id,
    status: sR.session.analysis?.status,
    keeps: sR.images.filter((i) => i.keep && !i.primaryId).map((i) => i.name).sort(),
    folderMap: Object.fromEntries(sR.images.filter((i) => !i.primaryId).map((i) => [i.name, i.folderId])),
    folders: sR.folders.map((f) => [f.name, f.parentId, !!f.rejected]).sort(),
    manual: sR.images.find((i) => i.id === blurId)?.manual,
    keepCount: sR.images.filter((i) => i.keep).length,
    mode: sR.mode,
  };
  ok('G2 restart keeps session, analysis, organization and overrides', after.sid === sid && after.status === 'done' && JSON.stringify(after.keeps) === JSON.stringify(before.keeps) && JSON.stringify(after.folderMap) === JSON.stringify(before.folderMap) && JSON.stringify(after.folders) === JSON.stringify(before.folders) && after.manual === 'yellow' && after.keepCount === before.keepCount && after.mode === 'grid', JSON.stringify({ before, after }));
  byName = Object.fromEntries(sR.images.map((i) => [i.name, i]));
  // install mock FSA + dest with conflict pre-seed
  await c.ev(MOCK_FS);
  await c.ev(`(async () => { window.__mockFs.dest = window.__mockFs.mkDir('JoyDest'); await window.__mockFs.put(window.__mockFs.dest, ['Final Picks', 'canon_24-70.jpg'], new Blob(['EXISTING'], { type: 'text/plain' })); })()`);
  await c.ev(STUB_PICKER);
  // open review
  await c.click('.ss-review-btn');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().mode === 'approval')`, 8000, 'approval');
  await wait(500);
  const rev = await c.ev(`(() => { const ap = document.querySelector('#ss-approval'); if (!ap) return null; const stat = (k) => ap.querySelector('[data-stat="' + k + '"]')?.textContent.trim(); const op = (v) => { const r = ap.querySelector('input[name="ss-op"][value="' + v + '"]'); return r ? { dis: r.disabled, chk: r.checked } : null; }; return { stats: { selected: stat('selected'), excluded: stat('excluded'), pairs: stat('pairs'), dups: stat('dups'), conflicts: stat('conflicts'), bytes: stat('bytes') }, tree: ap.querySelector('#ss-tree')?.innerText || '', summaries: [...ap.querySelectorAll('#ss-tree summary')].length, lis: [...ap.querySelectorAll('#ss-tree li')].map((li) => li.textContent.trim()), ops: { copy: op('copy'), move: op('move'), catalog: op('catalog') }, approveText: ap.querySelector('#ss-approve')?.textContent.trim() || '', destTxt: ap.querySelector('.ss-dl')?.innerText || '', lead: ap.querySelector('.ss-ap-lead')?.textContent.trim() || '' }; })()`);
  ok('G3 final review lists stats, hierarchy and selected files', !!rev && rev.stats.selected === '5' && rev.stats.excluded === '7' && rev.stats.pairs === '1' && Number.isFinite(Number(rev.stats.dups)) && /KB|MB|B$/.test(rev.stats.bytes) && rev.stats.conflicts === '0' && /Final Picks/.test(rev.tree) && rev.lis.length === 6 && keepNames.every((n) => rev.lis.includes(n) || rev.lis.some((x) => x.includes(n))) && rev.lis.includes('IMG_2001.CR3'), JSON.stringify({ stats: rev?.stats, tree: rev?.tree?.slice(0, 200), lis: rev?.lis }));
  ok('G4 before destination only Catalog add is possible', !!rev && rev.ops.copy?.dis === true && rev.ops.move?.dis === true && rev.ops.catalog?.chk === true && /Catalog/i.test(rev.approveText) && !rev.destTxt.includes('JoyDest'), JSON.stringify({ ops: rev?.ops, txt: rev?.approveText }));
  await c.shot('07-review.png');
  // choose destination
  await c.click('#ss-choose-dest');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().mode === 'approval').then(() => { const dd = document.querySelector('#ss-approval .ss-dl'); const cfl = document.querySelector('[data-stat="conflicts"]')?.textContent.trim(); return !!(dd && dd.textContent.includes('JoyDest') && cfl === '1'); })`, 8000, 'dest chosen');
  await wait(400);
  const rev2 = await c.ev(`(() => { const ap = document.querySelector('#ss-approval'); const op = (v) => { const r = ap.querySelector('input[name="ss-op"][value="' + v + '"]'); return r ? { dis: r.disabled, chk: r.checked } : null; }; return { ops: { copy: op('copy'), move: op('move'), catalog: op('catalog') }, conflicts: [...ap.querySelectorAll('#ss-conflicts li')].map((li) => ({ kind: li.dataset.kind, text: li.textContent.trim() })), approveText: ap.querySelector('#ss-approve')?.textContent.trim() || '', stat: ap.querySelector('[data-stat="conflicts"]')?.textContent.trim() }; })()`);
  ok('G5 choosing destination enables copy & flags filename conflict', rev2.ops.copy?.chk === true && rev2.ops.copy?.dis === false && rev2.ops.move?.dis === true && rev2.stat === '1' && rev2.conflicts.length === 1 && rev2.conflicts[0].kind === 'exists' && /canon_24-70\.jpg/.test(rev2.conflicts[0].text) && /copy \(6 files\)/i.test(rev2.approveText), JSON.stringify(rev2));
  const preTree = await c.ev(`window.__mockFs.tree(window.__mockFs.dest)`);
  ok('G6 no destination writes before approval', JSON.stringify(preTree) === JSON.stringify({ files: {}, dirs: { 'Final Picks': { files: { 'canon_24-70.jpg': 8 }, dirs: {} } } }) && (await c.ev(IDB_ALL('smartTx'))).length === 0, JSON.stringify(preTree));
  // approve → confirm modal → cancel
  await c.click('#ss-approve');
  await c.poll(`!!document.querySelector('#ss-modal[data-mtype="confirm-approval"]')`, 4000, 'confirm modal');
  const cf = await c.ev(`(() => { const m = document.querySelector('#ss-modal[data-mtype="confirm-approval"]'); return { txt: m.innerText, ok: m.querySelector('#ss-confirm-approve')?.textContent.trim() || '', cancel: !!m.querySelector('#ss-confirm-cancel') }; })()`);
  ok('G7 approval asks for explicit confirmation describing the operation', /JoyDest/.test(cf.txt) && /6 files/.test(cf.txt) && /Originals remain untouched/.test(cf.txt) && /Approve copy \(6\)/.test(cf.ok) && cf.cancel, JSON.stringify(cf));
  await c.shot('08-confirm.png');
  await c.click('#ss-confirm-cancel'); await wait(350);
  const afterCancel = { modal: await c.ev(`!!document.querySelector('#ss-modal[data-mtype="confirm-approval"]')`), tree: await c.ev(`window.__mockFs.tree(window.__mockFs.dest)`), tx: (await c.ev(IDB_ALL('smartTx'))).length, mode: (await c.snap()).mode };
  ok('G8 cancelling confirmation performs no operation', !afterCancel.modal && afterCancel.tx === 0 && afterCancel.mode === 'approval' && JSON.stringify(afterCancel.tree) === JSON.stringify(preTree), JSON.stringify(afterCancel));
  // approve for real
  await c.click('#ss-approve');
  await c.poll(`!!document.querySelector('#ss-modal[data-mtype="confirm-approval"]')`, 4000);
  await c.click('#ss-confirm-approve');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && !!s.txn && s.txn.status !== 'in-progress'; })`, 30000, 'copy result');
  await wait(500);
  const sD = await c.snap();
  const txn = sD.txn; gTxnId = txn.id;
  const result = await c.ev(`(() => { const ap = document.querySelector('#ss-approval'); return { status: ap?.dataset.status, res: ap?.querySelector('#ss-res-status')?.textContent.trim(), rows: ap?.querySelectorAll('#ss-log-table tbody tr').length || 0, logTxt: ap?.querySelector('#ss-log-table')?.innerText || '', okLine: !!ap?.querySelector('.ss-ok-line'), catBtn: !!ap?.querySelector('#ss-open-catalog'), editBtn: !!ap?.querySelector('#ss-open-edit-approved'), rbBtn: !!ap?.querySelector('#ss-rollback'), txt: ap?.innerText || '' }; })()`);
  ok('G9 copy operation completes and is verified', txn.op === 'copy' && txn.status === 'completed' && txn.log.length === 6 && txn.log.every((l) => l.status === 'copied' && l.created === true) && result.status === 'completed' && result.res === 'Completed' && result.rows === 6 && result.okLine, JSON.stringify({ op: txn.op, status: txn.status, res: result.res, log: txn.log.map((l) => [l.file, l.dest, l.status]) }));
  const canonLog = txn.log.find((l) => l.file === 'canon_24-70.jpg');
  ok('G10 conflicted file auto-renamed, never overwritten', canonLog && canonLog.dest === 'Final Picks/canon_24-70-1.jpg' && canonLog.status === 'copied', JSON.stringify(canonLog));
  const tree = await c.ev(`window.__mockFs.tree(window.__mockFs.dest)`);
  const fp = tree.dirs['Final Picks'];
  const fpFiles = fp ? fp.files : {};
  const wantDest = ['canon_24-70.jpg', 'canon_24-70-1.jpg', 'IMG_2001.JPG', 'IMG_2001.CR3', ...SYNTH.filter((n) => keepNames.includes(n))];
  const destNames = Object.keys(fpFiles).sort();
  const excludedAbsent = ['portrait.jpg', 'landscape.jpg', 'shot.png', 'corrupt.jpg', 'v58_blur.jpg', 'v58_dark.jpg', 'v58_bright.jpg'].every((n) => !destNames.includes(n));
  const shas = await c.ev(`(async () => { const M = window.__mockFs; const d = M.dest; return { canonNew: await M.fileSha(d, ['Final Picks', 'canon_24-70-1.jpg']), jpg: await M.fileSha(d, ['Final Picks', 'IMG_2001.JPG']), cr3: await M.fileSha(d, ['Final Picks', 'IMG_2001.CR3']), sharp: await M.fileSha(d, ['Final Picks', 'v58_sharpA.jpg']), oldTxt: await M.fileText(d, ['Final Picks', 'canon_24-70.jpg']) }; })()`);
  ok('G11 destination holds exactly selected files with original bytes', Object.keys(fpFiles).length === 7 && wantDest.every((n) => destNames.includes(n)) && excludedAbsent && shas.canonNew === shaBefore['canon_24-70.jpg'] && shas.jpg === shaBefore['IMG_2001.JPG'] && shas.cr3 === shaBefore['IMG_2001.CR3'] && shas.sharp === shaSynth['v58_sharpA.jpg'] && shas.oldTxt === 'EXISTING', JSON.stringify({ destNames, shas }));
  const photos = await c.ev(IDB_ALL('photos'));
  const catRecs = photos.filter((p) => String(p.id).startsWith('ssa_'));
  const keepShotIds = [byName['canon_24-70.jpg'], byName['IMG_2001.JPG'], byName['v58_sharpA.jpg'], byName['v58_burstA.jpg'], byName['v58_burstB.jpg']].map((x) => x.id);
  const catOk = catRecs.length === 5 && keepShotIds.every((id) => catRecs.some((r) => r.id === 'ssa_' + id && r.meta && r.meta.smartSort === true && /Final Picks\//.test(r.meta.file || ''))) && !photos.some((p) => String(p.id).startsWith('ssa_') && !keepShotIds.includes(String(p.id).slice(4)));
  ok('G12 approved images added to Catalog, excluded never added', txn.catalog && txn.catalog.stored === 5 && catOk, JSON.stringify({ stored: txn.catalog?.stored, cat: catRecs.map((r) => [r.id, r.meta?.file]) }));
  ok('G13 source originals still untouched after copy', ORIG.every((n) => shaFile(FIX + '/' + n) === shaBefore[n]) && SYNTH.every((n) => shaFile(FIX + '/' + n) === shaSynth[n]));
  const sE = await c.snap();
  ok('G14 approved shots flagged in session snapshot', keepShotIds.every((id) => { const im = sE.images.find((i) => i.id === id); return im && im.approvedAt > 0 && im.catalogId === 'ssa_' + id; }) && sE.images.filter((i) => i.approvedAt).length === 5);
  await c.shot('09-result.png');
  // open approved in Edit
  await c.click('#ss-open-edit-approved');
  await c.poll(`location.hash.startsWith('#/edit/ssa_') && !!document.querySelector('#view-edit') && !document.querySelector('#view-edit').hidden`, 10000, 'edit view');
  await wait(1200);
  const edit = await c.ev(`({ hash: location.hash, canv: [...document.querySelectorAll('#view-edit canvas')].map((cv) => [cv.width, cv.height]), vis: !document.querySelector('#view-edit').hidden })`);
  ok('G15 approved image opens in the existing Edit workflow', /^#\/edit\/ssa_/.test(edit.hash) && edit.vis && edit.canv.length > 0, JSON.stringify(edit));
  // Catalog view
  await c.click('.side-nav a[data-tab="library"]');
  await c.poll(`(() => { const v = document.querySelector('#view-library'); return v && !v.hidden && document.querySelectorAll('#lib-grid .card[data-pid^="ssa_"]').length === 5; })()`, 12000, 'library recs');
  await wait(400);
  await c.shot('10-catalog.png');
  await c.click('#lib-nav [data-libview="recent"]');
  await wait(600);
  const recentN = await c.ev(`document.querySelectorAll('#lib-grid .card[data-pid^="ssa_"]').length`);
  await c.click('#lib-nav [data-libview="all"]');
  await wait(300);
  const libAll = await c.ev(`document.querySelectorAll('#lib-grid .card[data-pid^="ssa_"]').length`);
  ok('G16 Catalog shows approved images (All + Recently Added)', libAll === 5 && recentN === 5, JSON.stringify({ libAll, recentN }));
  // back to smart sort and transaction log persistence
  await c.ev(`location.hash = '#/cull/smart'`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && s.mode === 'grid' && s.session && s.session.id === ${JSON.stringify(sid)}; })`, 12000, 'reopen smart');
  await wait(400);
  await c.send('Page.reload'); await wait(1800);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && s.session && s.images.length === 13; })`, 15000, 'reload2');
  await wait(500);
  await c.click('.ss-review-btn');
  await c.poll(`!!document.querySelector('#ss-approval .ss-tx-list')`, 8000, 'approval tx list');
  await wait(400);
  const txRows = await c.ev(`[...document.querySelectorAll('#ss-approval .ss-tx-ul li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`);
  await c.click(`#ss-approval [data-ss-act="view-tx"]`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && !!s.txn; })`, 8000, 'view tx');
  await wait(350);
  const old = await c.ev(`(() => { const ap = document.querySelector('#ss-approval'); return { status: ap?.dataset.status, res: ap?.querySelector('#ss-res-status')?.textContent.trim(), rows: ap?.querySelectorAll('#ss-log-table tbody tr').length || 0, raw: !!ap?.querySelector('#ss-approval')?.querySelector('.ss-raw') }; })()`);
  const sT = await c.snap();
  const noDestHandle = await c.ev(`import('./js/smartsort.js?v=59').then(m => { const st = m.getSmartBridgeForTests().ss; return { destHandle: !!st.txn?.destHandle, rollbackAbsent: !document.querySelector('#ss-rollback') }; })`);
  ok('G17 transaction log survives restart (read-only rollback honesty)', txRows.length === 1 && /Completed/.test(txRows[0]) && /JoyDest/.test(txRows[0]) && old.status === 'completed' && old.rows === 6 && sT.txn.id === gTxnId && noDestHandle.destHandle === false && noDestHandle.rollbackAbsent === true, JSON.stringify({ txRows, old, id: sT.txn?.id, gTxnId, noDestHandle }));
  await c.click('#ss-approval .ss-res-actions [data-ss-act="approval-back"]'); await wait(350);
}

/* ---------- H. skip conflict policy ---------- */
{
  // fresh page JS context (after reload above): reinstall mock fs & choose new dest with pre-seeded root conflict
  await c.ev(MOCK_FS);
  await c.ev(`(async () => { window.__mockFs.dest = window.__mockFs.mkDir('JoySkip'); await window.__mockFs.put(window.__mockFs.dest, ['portrait.jpg'], new Blob(['ROOT-OLD'], { type: 'text/plain' })); })()`);
  await c.ev(STUB_PICKER);
  const s0 = await c.snap();
  ok('H0 back in grid after transaction view', s0.mode === 'grid', s0.mode);
  await c.click('.ss-nav[data-view="all"]'); await wait(250);
  const portraitId = byName['portrait.jpg'].id; const blurId = byName['v58_blur.jpg'].id;
  await c.click('[data-ss-act="sel-all-visible"]'); await wait(200);
  await c.click('[data-ss-act="sel-exclude"]'); await wait(220);
  await c.click('[data-ss-act="sel-clear"]'); await wait(200);
  await c.click(`.ss-check[data-id="${portraitId}"]`); await wait(150);
  await c.click(`.ss-check[data-id="${blurId}"]`); await wait(150);
  await c.click('[data-ss-act="sel-mark"]'); await wait(300);
  await c.click('[data-ss-act="sel-clear"]'); await wait(200);
  await c.click('.ss-review-btn');
  await c.poll(`!!document.querySelector('#ss-approval') && !!document.querySelector('#ss-choose-dest')`, 8000, 'skip review');
  await c.click('#ss-choose-dest');
  await c.poll(`document.querySelector('[data-stat="conflicts"]')?.textContent.trim() === '1'`, 8000, 'skip conflicts');
  await c.setVal('#ss-conflict-policy', 'skip', 'change'); await wait(350);
  const pol = await c.ev(`document.querySelector('#ss-conflict-policy')?.value`);
  await c.click('#ss-approve');
  await c.poll(`!!document.querySelector('#ss-modal[data-mtype="confirm-approval"]')`, 4000);
  await c.click('#ss-confirm-approve');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && !!s.txn && s.txn.status !== 'in-progress'; })`, 30000, 'skip result');
  await wait(400);
  const s = await c.snap();
  const txn = s.txn;
  const ui = await c.ev(`(() => { const ap = document.querySelector('#ss-approval'); return { status: ap?.dataset.status, skipped: ap?.querySelectorAll('#ss-log-table tr.ss-log-skipped').length || 0, copied: ap?.querySelectorAll('#ss-log-table tr.ss-log-copied').length || 0, okLine: !!ap?.querySelector('.ss-ok-line'), txt: ap?.querySelector('#ss-log-table')?.innerText || '' }; })()`);
  const logP = txn.log.find((l) => l.file === 'portrait.jpg'); const logB = txn.log.find((l) => l.file === 'v58_blur.jpg');
  const tree = await c.ev(`window.__mockFs.tree(window.__mockFs.dest)`);
  const oldTxt = await c.ev(`window.__mockFs.fileText(window.__mockFs.dest, ['portrait.jpg'])`);
  const blurSha = await c.ev(`window.__mockFs.fileSha(window.__mockFs.dest, ['v58_blur.jpg'])`);
  const photos = await c.ev(IDB_ALL('photos'));
  const catRecs = photos.filter((p) => String(p.id).startsWith('ssa_'));
  ok('H1 skip policy leaves conflicting destination file untouched', pol === 'skip' && txn.status === 'completed' && ui.status === 'completed' && logP?.status === 'skipped' && oldTxt === 'ROOT-OLD' && tree.files['portrait.jpg'] === 8, JSON.stringify({ pol, status: txn.status, logP, oldTxt, tree }));
  ok('H2 non-conflicting file copied and verified; skipped reported in log', logB?.status === 'copied' && logB?.created === true && blurSha === shaSynth['v58_blur.jpg'] && ui.skipped === 1 && ui.copied === 1 && !ui.okLine, JSON.stringify({ logB, blurSha, ui: { skipped: ui.skipped, copied: ui.copied, okLine: ui.okLine } }));
  ok('H3 skipped image not added to Catalog, copied one is', txn.catalog?.stored === 1 && catRecs.length === 6 && catRecs.some((r) => r.id === 'ssa_' + blurId) && !catRecs.some((r) => r.id === 'ssa_' + portraitId), JSON.stringify(catRecs.map((r) => r.id)));
  ok('H4 originals untouched after skip run', ORIG.every((n) => shaFile(FIX + '/' + n) === shaBefore[n]) && SYNTH.every((n) => shaFile(FIX + '/' + n) === shaSynth[n]));
  await c.shot('11-skip-result.png');
  await c.click('#ss-approval .ss-res-actions [data-ss-act="approval-back"]'); await wait(350);
}

/* ---------- K. mobile layout (main client) ---------- */
{
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await c.send('Page.reload'); await wait(1800);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && s.session && s.mode === 'grid' && document.querySelectorAll('.ss-card').length > 0; })`, 15000, 'mobile open');
  await wait(700);
  const mob = await c.ev(`(() => { const de = document.documentElement; const side = document.querySelector('.ss-side')?.getBoundingClientRect(); const top = document.querySelector('.ss-top')?.getBoundingClientRect(); const grid = document.querySelector('.ss-grid')?.getBoundingClientRect(); return { innerW: window.innerWidth, innerH: window.innerHeight, scrollW: de.scrollWidth, side: side ? { l: side.left, r: side.right, w: side.width, h: side.height } : null, top: top ? { l: top.left, r: top.right } : null, gridW: grid?.width, cards: document.querySelectorAll('.ss-card').length, mq: matchMedia('(max-width: 900px)').matches }; })()`);
  ok('K1 mobile grid fits viewport, sidebar reflows horizontally', mob.innerW <= 390 && mob.scrollW <= mob.innerW + 1 && mob.mq && mob.cards >= 8 && mob.side && mob.side.r <= mob.innerW + 1 && mob.top && mob.top.r <= mob.innerW + 1, JSON.stringify(mob));
  await c.shot('12-mobile-grid.png');
  await c.ev(`document.querySelector('.ss-thumb')?.click()`); await wait(700);
  const mInfo = await c.ev(`(() => { const inf = document.querySelector('#ss-info'); if (!inf) return null; const r = inf.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, scrollW: document.documentElement.scrollWidth }; })()`);
  ok('K2 info panel works as bottom sheet on mobile', !!mInfo && mInfo.r <= 391 && mInfo.b <= 845 && mInfo.l >= -1 && mInfo.h > 100 && mInfo.scrollW <= 391, JSON.stringify(mInfo));
  await c.shot('13-mobile-info.png');
  await c.click('#ss-info [data-ss-act="focus-clear"]'); await wait(250);
  await c.click('.ss-review-btn');
  await c.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().mode === 'approval')`, 8000, 'mobile approval');
  await wait(500);
  const mAp = await c.ev(`(() => { const de = document.documentElement; const wrap = document.querySelector('#ss-approval') || document.querySelector('.ss-ap-wrap'); const r = wrap?.getBoundingClientRect(); return { innerW: window.innerWidth, scrollW: de.scrollWidth, wrapW: r?.width, wrapR: r?.right, hasApprove: !!document.querySelector('#ss-approve'), hasBack: !!document.querySelector('[data-ss-act="approval-back"]') }; })()`);
  ok('K3 final review responsive on mobile', !!mAp && mAp.scrollW <= mAp.innerW + 1 && mAp.wrapR <= mAp.innerW + 1 && mAp.hasApprove && mAp.hasBack, JSON.stringify(mAp));
  await c.shot('14-mobile-review.png');
  await c.click('.ss-top [data-ss-act="approval-back"]'); await wait(350);
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await wait(400);
  ok('K4 returned to grid after mobile review', (await c.snap()).mode === 'grid');
}

/* ---------- L. themes, existing views, language ---------- */
{
  const combos = [['atelier', 'light'], ['studio', 'light'], ['darkroom', 'light'], ['atelier', 'dark'], ['studio', 'dark'], ['darkroom', 'dark']];
  const sigs = [];
  const themeNames = { atelier: 'Atelier Warm', studio: 'Studio Blue', darkroom: 'Darkroom' };
  for (const [th, md] of combos) {
    await c.ev(`location.hash = '#/settings/appearance'`); await wait(700);
    await c.poll(`!!document.querySelector('#set-themes [data-theme-choice="${th}"]')`, 6000, 'theme panel');
    await c.click(`#set-themes [data-theme-choice="${th}"]`); await wait(150);
    await c.click(`#set-modes [data-mode-choice="${md}"]`); await wait(200);
    await c.ev(`location.hash = '#/cull/smart'`);
    await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && !!document.querySelector('.ss-card') && !!document.querySelector('.ss-top'); })`, 10000, 'theme smart ' + th + md);
    await wait(300);
    const sig = await c.ev(`(() => { const cs = (sel) => getComputedStyle(document.querySelector(sel)); return { th: document.documentElement.dataset.theme, md: document.documentElement.dataset.mode, bodyBg: cs('body').backgroundColor, topBg: cs('.ss-top').backgroundColor, topC: cs('.ss-top').color, cardBg: cs('.ss-card').backgroundColor, cardC: cs('.ss-card').color, sideBg: cs('.ss-side').backgroundColor, label: document.querySelector('.ss-title h2')?.textContent.trim() || '' }; })()`);
    sigs.push({ th, md, ...sig });
    if (th === 'darkroom' && md === 'dark') await c.shot('15-darkroom.png');
  }
  const uniq = new Set(sigs.map((x) => [x.bodyBg, x.topBg, x.cardBg, x.topC, x.cardC].join('|')));
  const atLight = sigs.find((x) => x.th === 'atelier' && x.md === 'light'); const atDark = sigs.find((x) => x.th === 'atelier' && x.md === 'dark');
  const lum = (rgb) => { const m = /rgba?\((\d+), (\d+), (\d+)/.exec(rgb || ''); return m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : NaN; };
  ok('L1 three appearances × light/dark all style Smart Sort', sigs.every((x) => x.th === x.th && x.md === x.md) && uniq.size >= 5 && sigs.every((x) => x.label === 'Smart Sort') && atLight && atDark && lum(atDark.cardBg) < lum(atLight.cardBg) - 40, JSON.stringify({ uniq: uniq.size, sigs: sigs.map((x) => [x.th, x.md, x.bodyBg, x.cardBg, x.topBg]) }));
  // restore atelier light
  await c.ev(`location.hash = '#/settings/appearance'`); await wait(700);
  await c.poll(`!!document.querySelector('#set-themes [data-theme-choice="atelier"]')`, 6000);
  await c.click(`#set-themes [data-theme-choice="atelier"]`); await wait(150);
  await c.click(`#set-modes [data-mode-choice="light"]`); await wait(150);
  // existing views smoke
  await c.click('.side-nav a[data-tab="library"]'); await wait(700);
  const libOk = await c.ev(`(() => { const v = document.querySelector('#view-library'); return !!(v && !v.hidden && document.querySelector('#lib-grid')); })()`);
  await c.click('.side-nav a[data-tab="presets"]'); await wait(500);
  const preOk = await c.ev(`(() => { const v = document.querySelector('#view-presets'); return !!(v && !v.hidden); })()`);
  await c.click('.side-nav a[data-tab="edit"]'); await wait(400);
  const editOk = await c.ev(`(() => { const v = document.querySelector('#view-edit'); return !!v; })()`);
  await c.click('.side-nav a[data-tab="cull"]'); await wait(600);
  const cullOk = await c.ev(`(() => { const v = document.querySelector('#view-cull'); return !!(v && !v.hidden && document.querySelector('#btn-smart-sort')?.offsetParent); })()`);
  ok('L2 existing Library, Presets, Edit and Cull views still work', libOk && preOk && editOk && cullOk, JSON.stringify({ libOk, preOk, editOk, cullOk }));
  // language toggle (FR then back EN)
  await c.ev(`location.hash = '#/settings/workspace'`); await wait(800);
  await c.poll(`!!document.querySelector('#set-lang')`, 8000, 'workspace settings');
  await c.click('#set-lang'); await wait(400);
  await c.ev(`location.hash = '#/cull/smart'`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && (document.querySelector('#ss-root')?.innerText || '').includes('Toutes les photos'); })`, 10000, 'FR smart');
  await wait(350);
  const fr = await c.ev(`({ lang: localStorage.getItem('joy.lang'), html: document.documentElement.lang, txt: document.querySelector('#ss-root').innerText.slice(0, 400), hash: location.hash })`);
  await c.ev(`location.hash = '#/settings/workspace'`); await wait(800);
  await c.poll(`!!document.querySelector('#set-lang')`, 6000);
  await c.click('#set-lang'); await wait(400);
  await c.ev(`location.hash = '#/cull/smart'`);
  await c.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.active && (document.querySelector('#ss-root')?.innerText || '').includes('All shots'); })`, 10000, 'EN smart');
  await wait(300);
  const en = await c.ev(`({ lang: localStorage.getItem('joy.lang'), txt: document.querySelector('#ss-root').innerText.slice(0, 200) })`);
  ok('L3 Smart Sort follows EN/FR language switch', fr.lang === 'fr' && fr.html === 'fr' && /Toutes les photos/.test(fr.txt) && /Tri intelligent/.test(fr.txt) && en.lang === 'en' && /All shots/.test(en.txt), JSON.stringify({ fr: fr.txt.slice(0, 90), en: en.txt.slice(0, 90) }));
}

errorsAll.push({ tag: 'main', errors: c.errors, warnings: c.warnings });
extAll.push({ tag: 'main', urls: c.external() });
warnAll.push(...c.warnings.map((w) => 'main: ' + w));
await c.close();

/* =================================================================== FSA ==== */
{
  const c2 = await newClient('fsa', '/cull/smart');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().active)`, 10000, 'fsa open');
  await c2.wait(400);
  await c2.ev(MOCK_FS);
  const b64 = (p) => fs.readFileSync(p).toString('base64');
  await c2.ev(`(async () => {
    const M = window.__mockFs;
    M.src = M.mkDir('SourceCard');
    await M.put(M.src, ['DCIM', 'alpha.jpg'], M.b64ToBlob(${JSON.stringify(b64(FIX + '/landscape.jpg'))}, 'image/jpeg'));
    await M.put(M.src, ['DCIM', 'beta.jpg'], M.b64ToBlob(${JSON.stringify(b64(FIX + '/canon_24-70.jpg'))}, 'image/jpeg'));
    await M.put(M.src, ['gamma.jpg'], M.b64ToBlob(${JSON.stringify(b64(FIX + '/portrait.jpg'))}, 'image/jpeg'));
    await M.put(M.src, ['notes.txt'], new Blob(['plain'], { type: 'text/plain' }));
    M.dest = M.mkDir('JoyCardDest');
  })()`);
  await c2.ev(STUB_PICKER);
  const clickedFolder = await c2.click('.ss-welcome [data-ss-act="add-folder"]');
  try {
    await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session && s.images.length === 3 && !document.querySelector('#ss-import-progress'); })`, 30000, 'fs import');
  } catch (err) {
    const sDbg = await c2.snap().catch(() => null);
    console.log('DBG fsa click', clickedFolder, 'errors', JSON.stringify(c2.errors), 'warnings', JSON.stringify(c2.warnings));
    console.log('DBG fsa snap', JSON.stringify({ active: sDbg?.active, session: sDbg?.session, n: sDbg?.images?.length, mode: sDbg?.mode }));
    console.log('DBG fsa dom', JSON.stringify(await c2.ev(`({ picker: typeof window.showDirectoryPicker, src: window.__mockFs?.src?.name, txt: document.body.innerText.slice(0, 600), modal: document.querySelector('#ss-modal')?.innerText || null, job: !!document.querySelector('#ss-import-progress') })`).catch((e) => String(e))));
    throw err;
  }
  await c2.wait(400);
  let s = await c2.snap();
  const bn = Object.fromEntries(s.images.map((i) => [i.name, i]));
  const raw = await c2.ev(`import('./js/smartsort.js?v=59').then(m => m.getSmartBridgeForTests().ss.images.map((i) => ({ n: i.originalFilename, src: i.sourceLocation, kind: i.sourceKind, h: !!i._fileHandle, dir: !!i._dirHandle })))`);
  ok('I1 folder import via browser directory picker (mock FSA) walks nested files', s.images.length === 3 && s.images.every((i) => i.handleAvailable) && raw.every((r) => r.h && r.dir), JSON.stringify(raw));
  ok('I2 source locations preserved for folder import', raw.find((r) => r.n === 'alpha.jpg')?.src === 'SourceCard/DCIM/alpha.jpg' && raw.find((r) => r.n === 'gamma.jpg')?.src === 'SourceCard/gamma.jpg' && raw.every((r) => r.kind === 'fs-folder'), JSON.stringify(raw));
  await c2.click('#ss-analyze');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session?.analysis?.status === 'done' && !!document.querySelector('#ss-analyze[data-ss-act="analyze"]'); })`, 60000, 'fsa analyze');
  await c2.wait(400);
  await c2.click('[data-ss-act="sel-all-visible"]'); await c2.wait(200);
  await c2.click('[data-ss-act="sel-mark"]'); await c2.wait(300);
  await c2.click('[data-ss-act="sel-clear"]'); await c2.wait(250);
  await c2.click('.ss-review-btn');
  await c2.poll(`!!document.querySelector('#ss-choose-dest')`, 8000, 'fsa review');
  await c2.click('#ss-choose-dest');
  await c2.poll(`!!document.querySelector('#ss-approval .ss-dl')?.textContent.includes('JoyCardDest') || document.querySelector('#ss-approval .ss-dl')?.textContent.includes('JoyCardDest')`, 8000, 'fsa dest');
  await c2.wait(400);
  const ops = await c2.ev(`(() => { const op = (v) => { const r = document.querySelector('input[name="ss-op"][value="' + v + '"]'); return r ? { dis: r.disabled, chk: r.checked } : null; }; return { copy: op('copy'), move: op('move'), catalog: op('catalog'), txt: document.querySelector('#ss-approval').innerText }; })()`);
  ok('I3 move option unlocked for folder-handle imports', ops.copy?.chk === true && ops.copy?.dis === false && ops.move?.dis === false, JSON.stringify({ copy: ops.copy, move: ops.move }));
  // inject write failure on alpha, copy flow
  await c2.ev(`window.__mockFs.fail.write.add('alpha.jpg')`);
  await c2.click('#ss-approve');
  await c2.poll(`!!document.querySelector('#ss-modal[data-mtype="confirm-approval"]')`, 4000);
  await c2.click('#ss-confirm-approve');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && !!s.txn && s.txn.status !== 'in-progress'; })`, 30000, 'fsa copy1');
  await c2.wait(400);
  s = await c2.snap();
  let txn = s.txn;
  let log = Object.fromEntries(txn.log.map((l) => [l.file, l]));
  const ui1 = await c2.ev(`(() => { const ap = document.querySelector('#ss-approval'); return { status: ap?.dataset.status, res: ap?.querySelector('#ss-res-status')?.textContent.trim() || '', failed: ap?.querySelectorAll('#ss-log-table tr.ss-log-failed').length || 0, retry: ap?.querySelector('#ss-retry-failed')?.textContent.trim() || '', rb: !!ap?.querySelector('#ss-rollback'), logTxt: ap?.querySelector('#ss-log-table')?.innerText || '' }; })()`);
  const dest1 = await c2.ev(`window.__mockFs.tree(window.__mockFs.dest)`);
  ok('I4 failed transfer is reported, not silent', txn.status === 'partial' && ui1.status === 'partial' && log['alpha.jpg']?.status === 'failed' && log['alpha.jpg']?.reason === 'error' && log['beta.jpg']?.status === 'copied' && log['gamma.jpg']?.status === 'copied' && ui1.failed === 1 && /Retry failed \(1\)/.test(ui1.retry) && !Object.keys(dest1.files).includes('alpha.jpg') && txn.catalog?.stored === 2, JSON.stringify({ status: txn.status, res: ui1.res, log: txn.log.map((l) => [l.file, l.status, l.reason]), dest1, retry: ui1.retry, stored: txn.catalog?.stored }));
  ok('I5 retry & rollback controls offered after partial run', ui1.rb === true && /Simulated write failure/.test(ui1.logTxt), ui1.logTxt.slice(0, 200));
  // retry
  await c2.ev(`window.__mockFs.fail.write.delete('alpha.jpg')`);
  await c2.click('#ss-retry-failed');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && s.txn && s.txn.status === 'completed'; })`, 30000, 'fsa retry');
  await c2.wait(400);
  s = await c2.snap(); txn = s.txn;
  log = Object.fromEntries(txn.log.map((l) => [l.file, l]));
  const dest2 = await c2.ev(`(async () => { const M = window.__mockFs; return { tree: M.tree(M.dest), a: await M.fileSha(M.dest, ['alpha.jpg']), b: await M.fileSha(M.dest, ['beta.jpg']), g: await M.fileSha(M.dest, ['gamma.jpg']) }; })()`);
  ok('I6 retry completes failed transfer and verifies all copies', txn.status === 'completed' && txn.log.every((l) => l.status === 'copied' && l.created) && txn.catalog?.stored === 3 && dest2.a === shaBefore['landscape.jpg'] && dest2.b === shaBefore['canon_24-70.jpg'] && dest2.g === shaBefore['portrait.jpg'] && Object.keys(dest2.tree.files).sort().join(',') === 'alpha.jpg,beta.jpg,gamma.jpg', JSON.stringify({ status: txn.status, stored: txn.catalog?.stored, files: Object.keys(dest2.tree.files) }));
  // rollback copy run
  await c2.click('#ss-rollback');
  await c2.poll(`!!document.querySelector('#ss-modal[data-mtype="rollback-confirm"]')`, 4000, 'rb modal');
  const rbModal = await c2.ev(`document.querySelector('#ss-modal[data-mtype="rollback-confirm"]').innerText`);
  await c2.click('#ss-confirm-rollback');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.txn && !!s.txn.rollback; })`, 15000, 'rolled back');
  await c2.wait(400);
  s = await c2.snap(); txn = s.txn;
  const afterRb = await c2.ev(`(async () => { const M = window.__mockFs; const src = M.src; const dcim = src._dirs.get('DCIM'); return { dest: M.tree(M.dest), srcRoot: [...src._files.keys()], srcDcim: [...dcim._files.keys()], photos: (await ${IDB_ALL('photos')}).filter((p) => String(p.id).startsWith('ssa_')).length, rbBtn: !!document.querySelector('#ss-rollback'), txt: document.querySelector('#ss-approval')?.innerText || '' }; })()`);
  ok('I7 rollback removes created copies and keeps sources', /3/.test(rbModal) && txn.status === 'rolled-back' && txn.rollback.removed === 3 && txn.rollback.skippedMoved === 0 && txn.rollback.errors === 0 && Object.keys(afterRb.dest.files).length === 0 && afterRb.srcDcim.sort().join(',') === 'alpha.jpg,beta.jpg' && afterRb.srcRoot.includes('gamma.jpg') && afterRb.rbBtn === false && /Rollback: 3 copies removed, 0 moved files not restored, 0 errors/.test(afterRb.txt), JSON.stringify({ rb: txn.rollback, status: txn.status, dest: afterRb.dest, srcDcim: afterRb.srcDcim, srcRoot: afterRb.srcRoot, rbBtn: afterRb.rbBtn }));
  ok('I8 rollback keeps Catalog entries (no silent deletion)', afterRb.photos === 3, String(afterRb.photos));
  await c2.shot('15-fsa-rollback.png');
  // move run
  await c2.click('#ss-approval .ss-res-actions [data-ss-act="approval-back"]'); await c2.wait(400);
  await c2.click('.ss-review-btn');
  await c2.poll(`!!document.querySelector('#ss-approval input[name="ss-op"][value="move"]')`, 8000, 'review again');
  await c2.wait(300);
  await c2.setRadio('ss-op', 'move'); await c2.wait(350);
  const mv = await c2.ev(`({ chk: !!document.querySelector('input[name="ss-op"][value="move"]:checked'), txt: document.querySelector('#ss-approve')?.textContent.trim() || '' })`);
  ok('I9 move operation selectable with confirmation wording', mv.chk && /move \(3 files\)/i.test(mv.txt), JSON.stringify(mv));
  await c2.ev(`window.__mockFs.fail.write.add('beta.jpg'); window.__mockFs.fail.remove.add('gamma.jpg');`);
  await c2.click('#ss-approve');
  await c2.poll(`!!document.querySelector('#ss-modal[data-mtype="confirm-approval"]')`, 4000);
  const cfMove = await c2.ev(`(() => { const m = document.querySelector('#ss-modal[data-mtype="confirm-approval"]'); return { txt: m.innerText, ok: m.querySelector('#ss-confirm-approve')?.textContent.trim() || '' }; })()`);
  ok('I10 move confirmation discloses source removal', /Move 3 files/.test(cfMove.txt) && /JoyCardDest/.test(cfMove.txt) && /cannot always be undone/i.test(cfMove.txt) && /Approve move \(3\)/.test(cfMove.ok), JSON.stringify(cfMove));
  await c2.shot('16-fsa-move-confirm.png');
  await c2.click('#ss-confirm-approve');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && !!s.txn && s.txn.status !== 'in-progress'; })`, 30000, 'move result');
  await c2.wait(400);
  s = await c2.snap(); txn = s.txn;
  log = Object.fromEntries(txn.log.map((l) => [l.file, l]));
  const mvState = await c2.ev(`(() => { const M = window.__mockFs; const src = M.src; const dcim = src._dirs.get('DCIM'); const ap = document.querySelector('#ss-approval'); return { dest: M.tree(M.dest), srcRoot: [...src._files.keys()], srcDcim: [...dcim._files.keys()], status: ap?.dataset.status, retry: ap?.querySelector('#ss-retry-failed')?.textContent.trim() || '', logTxt: ap?.querySelector('#ss-log-table')?.innerText || '' }; })()`);
  ok('I11 move: copied-then-removed, failed and source-not-removed states logged honestly', txn.status === 'partial' && log['alpha.jpg']?.status === 'moved' && log['beta.jpg']?.status === 'failed' && log['beta.jpg']?.reason === 'error' && log['gamma.jpg']?.status === 'copied' && log['gamma.jpg']?.note === 'source-not-removed' && txn.catalog?.stored === 2 && mvState.srcDcim.includes('beta.jpg') && !mvState.srcDcim.includes('gamma.jpg') && !mvState.srcDcim.includes('alpha.jpg') && mvState.srcRoot.includes('gamma.jpg') && Object.keys(mvState.dest.files).sort().join(',') === 'alpha.jpg,gamma.jpg' && /Copied and verified; the source file was not removed/.test(mvState.logTxt), JSON.stringify({ status: txn.status, log: txn.log.map((l) => [l.file, l.status, l.reason, l.note]), srcDcim: mvState.srcDcim, dest: mvState.dest }));
  // retry move
  await c2.ev(`window.__mockFs.fail.write.delete('beta.jpg'); window.__mockFs.fail.remove.delete('gamma.jpg');`);
  await c2.click('#ss-retry-failed');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.approval && s.approval.view === 'result' && s.txn && s.txn.status === 'completed'; })`, 30000, 'move retry');
  await c2.wait(400);
  s = await c2.snap(); txn = s.txn;
  log = Object.fromEntries(txn.log.map((l) => [l.file, l]));
  const mvDone = await c2.ev(`(() => { const M = window.__mockFs; const dcim = M.src._dirs.get('DCIM'); return { tree: M.tree(M.dest), srcDcim: [...dcim._files.keys()], srcRoot: [...M.src._files.keys()] }; })()`);
  ok('I12 retried move completes: beta moved, gamma stays flagged copied', txn.status === 'completed' && log['alpha.jpg'].status === 'moved' && log['beta.jpg'].status === 'moved' && log['gamma.jpg'].status === 'copied' && log['gamma.jpg'].note === 'source-not-removed' && txn.catalog?.stored === 3 && mvDone.srcDcim.length === 0 && mvDone.srcRoot.includes('gamma.jpg') && Object.keys(mvDone.tree.files).sort().join(',') === 'alpha.jpg,beta.jpg,gamma.jpg', JSON.stringify({ status: txn.status, log: txn.log.map((l) => [l.file, l.status, l.note]), mvDone }));
  // rollback after move
  await c2.click('#ss-rollback');
  await c2.poll(`!!document.querySelector('#ss-modal[data-mtype="rollback-confirm"]')`, 4000);
  const rb2 = await c2.ev(`document.querySelector('#ss-modal[data-mtype="rollback-confirm"]').innerText`);
  await c2.click('#ss-confirm-rollback');
  await c2.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.txn && !!s.txn.rollback && s.txn.status === 'rolled-back'; })`, 15000, 'move rollback');
  await c2.wait(400);
  s = await c2.snap(); txn = s.txn;
  const rbDone = await c2.ev(`(async () => { const M = window.__mockFs; const dcim = M.src._dirs.get('DCIM'); const ap = document.querySelector('#ss-approval'); return { tree: M.tree(M.dest), srcDcim: [...dcim._files.keys()], srcRoot: [...M.src._files.keys()], photos: (await ${IDB_ALL('photos')}).filter((p) => String(p.id).startsWith('ssa_')).length, txt: ap?.innerText || '', res: ap?.querySelector('#ss-res-status')?.textContent.trim() || '' }; })()`);
  const rbLog = Object.fromEntries(txn.log.map((l) => [l.file, l]));
  ok('I13 rollback after move restores what it can and discloses moved files', /2 files were moved/.test(rb2) && /cannot be restored/.test(rb2) && txn.rollback.removed === 1 && txn.rollback.skippedMoved === 2 && txn.rollback.errors === 0 && Object.keys(rbDone.tree.files).sort().join(',') === 'alpha.jpg,beta.jpg' && rbDone.srcDcim.length === 0 && rbDone.srcRoot.includes('gamma.jpg') && rbLog['alpha.jpg'].rollback === 'moved-not-restored' && rbLog['gamma.jpg'].rollback === 'removed' && /Rollback: 1 copies removed, 2 moved files not restored, 0 errors/.test(rbDone.txt) && rbDone.res === 'Rolled back', JSON.stringify({ rb: txn.rollback, files: Object.keys(rbDone.tree.files), srcDcim: rbDone.srcDcim, srcRoot: rbDone.srcRoot, logs: txn.log.map((l) => [l.file, l.rollback]) }));
  ok('I14 moved files are not silently reported as restored', rbDone.res === 'Rolled back' && rbLog['alpha.jpg'].rollback === 'moved-not-restored' && rbLog['beta.jpg'].rollback === 'moved-not-restored');
  await c2.shot('17-fsa-move-rollback.png');
  errorsAll.push({ tag: 'fsa', errors: c2.errors, warnings: c2.warnings });
  extAll.push({ tag: 'fsa', urls: c2.external() });
  warnAll.push(...c2.warnings.map((w) => 'fsa: ' + w));
  await c2.close();
}

/* ================================================================ REMOTE ==== */
{
  const c3 = await newClient('remote', '/cull/smart');
  await c3.poll(`import('./js/smartsort.js?v=59').then(m => m.getSmartSnapshot().active)`, 10000, 'remote open');
  await c3.wait(400);
  await c3.setFiles('#ss-file-input', [FIX + '/landscape.jpg', FIX + '/portrait.jpg']);
  await c3.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session && s.images.length === 2 && !document.querySelector('#ss-import-progress'); })`, 30000, 'remote import');
  await c3.wait(400);
  await c3.click('#ss-progress [data-ss-act="open-settings"]');
  await c3.poll(`!!document.querySelector('#ss-modal[data-mtype="settings"]')`, 4000, 'settings modal');
  await c3.setRadio('ss-prov', 'remote'); await c3.wait(200);
  const fieldsShown = await c3.ev(`!!document.querySelector('.ss-remote-fields:not(.off)')`);
  const endpoint = await c3.ev(`location.origin + '/__no_such_vision__'`);
  await c3.ev(`(() => { document.querySelector('#ss-set-endpoint').value = ${JSON.stringify(endpoint)}; document.querySelector('#ss-set-key').value = 'sk-test-dummy-key-000'; })()`);
  await c3.click('#ss-set-save');
  await c3.poll(`!document.querySelector('#ss-modal[data-mtype="settings"]')`, 4000, 'settings saved');
  await c3.wait(250);
  const store = await c3.ev(`(() => { const prov = JSON.parse(localStorage.getItem('joy.smartsort.provider.v1') || '{}'); let leakLocal = null; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); const v = localStorage.getItem(k) || ''; if (v.includes('sk-test-dummy')) leakLocal = k; } return { prov, leakLocal, key: sessionStorage.getItem('joy.smartsort.key') }; })()`);
  ok('J1 remote vision configured; key kept out of localStorage', fieldsShown && store.prov.mode === 'remote' && store.prov.endpoint === endpoint && store.leakLocal === null && store.key === 'sk-test-dummy-key-000', JSON.stringify(store));
  await c3.click('#ss-analyze');
  await c3.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session && s.session.analysis && ['failed', 'done'].includes(s.session.analysis.status); })`, 60000, 'remote analyze');
  await c3.wait(500);
  let s = await c3.snap();
  const uiFail = await c3.ev(`(() => { const sc = [...document.querySelectorAll('#ss-root .ss-conf')].length; const prog = document.querySelector('#ss-progress')?.innerText || ''; return { sc, prog }; })()`);
  const postResp = c3.resps.filter((r) => r.url.includes('__no_such_vision__'));
  const postReq = c3.reqs.filter((r) => r.url.includes('__no_such_vision__'));
  ok('J2 unreachable vision service fails honestly — no fabricated classification', s.session.analysis.status === 'failed' && s.images.every((i) => i.status === 'failed' && i.analysis === null && i.cls === 'failed' && /^remote-http:(404|501)$/.test(i.error)) && uiFail.sc === 0, JSON.stringify({ analysis: s.session.analysis, images: s.images.map((i) => [i.name, i.status, i.cls, i.error, !!i.analysis]), sc: uiFail.sc }));
  ok('J3 remote request sent as POST with error status recorded', postReq.length === 2 && postReq.every((r) => r.method === 'POST') && postResp.length === 2 && postResp.every((r) => [404, 501].includes(r.status)), JSON.stringify({ req: postReq, resp: postResp }));
  // switch back to local
  await c3.click('#ss-progress [data-ss-act="open-settings"]');
  await c3.poll(`!!document.querySelector('#ss-modal[data-mtype="settings"]')`, 4000);
  await c3.setRadio('ss-prov', 'local'); await c3.wait(200);
  await c3.ev(`(() => { document.querySelector('#ss-set-key').value = ''; })()`);
  await c3.click('#ss-set-save');
  await c3.poll(`!document.querySelector('#ss-modal[data-mtype="settings"]')`, 4000);
  await c3.wait(250);
  const store2 = await c3.ev(`(() => { const prov = JSON.parse(localStorage.getItem('joy.smartsort.provider.v1') || '{}'); let leak = null; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); const v = localStorage.getItem(k) || ''; if (v.includes('sk-test-dummy')) leak = k; } return { prov, leak, key: sessionStorage.getItem('joy.smartsort.key') }; })()`);
  ok('J4 switching back to local clears stored key', store2.prov.mode === 'local' && store2.leak === null && store2.key === null, JSON.stringify(store2));
  await c3.click('#ss-analyze');
  await c3.poll(`import('./js/smartsort.js?v=59').then(m => { const s = m.getSmartSnapshot(); return s.session && s.session.analysis && s.session.analysis.status === 'done' && !!document.querySelector('#ss-analyze[data-ss-act="analyze"]'); })`, 60000, 'local fallback analyze');
  await c3.wait(500);
  s = await c3.snap();
  const sc2 = await c3.ev(`document.querySelectorAll('#ss-root .ss-conf').length`);
  const valid = ['green', 'yellow', 'red', 'uncertain'];
  ok('J5 local engine takes over after failed remote', s.images.every((i) => i.status === 'done' && i.analysis && i.analysis.provider === 'local' && valid.includes(i.cls) && i.analysis.conf >= 30 && i.analysis.conf <= 96) && sc2 === 2, JSON.stringify({ a: s.session.analysis, imgs: s.images.map((i) => [i.name, i.status, i.cls, i.analysis?.provider, i.analysis?.conf]), sc2 }));
  ok('J6 remote runs made no external network calls', c3.external().length === 0, JSON.stringify(c3.external()));
  errorsAll.push({ tag: 'remote', errors: c3.errors, warnings: c3.warnings });
  extAll.push({ tag: 'remote', urls: c3.external() });
  warnAll.push(...c3.warnings.map((w) => 'remote: ' + w));
  await c3.close();
}

/* ================================================================ FINAL ===== */
for (const e of errorsAll) ok(`Z console clean (${e.tag})`, e.errors.length === 0, JSON.stringify(e.errors.slice(0, 4)));
for (const x of extAll) ok(`Z no external network (${x.tag})`, x.urls.length === 0, JSON.stringify(x.urls.slice(0, 4)));
ok('Z source fixtures unchanged end-to-end', ORIG.every((n) => shaFile(FIX + '/' + n) === shaBefore[n]) && SYNTH.every((n) => shaFile(FIX + '/' + n) === shaSynth[n]));
const uiWarnings = warnAll.filter((w) => !/Folder registration not stored/.test(w));
if (warnAll.length) console.log('warnings (expected mock-handle folder registration only):', JSON.stringify(warnAll.slice(0, 6)));
ok('Z only expected mock-handle warnings', uiWarnings.length === 0, JSON.stringify(uiWarnings.slice(0, 5)));

console.log(`\nRESULT ${pass} passed, ${fails.length} failed`);
if (fails.length) console.log('FAILED: ' + fails.join(' | '));
try { bws.close(); } catch { /* ignore */ }
process.exit(fails.length ? 1 : 0);
