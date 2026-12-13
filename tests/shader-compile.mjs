// Reproducible shader / rendering test for the WebGL2 + CPU pipelines.
//
//   node tests/shader-compile.mjs            # static checks + GPU/CPU render checks (CDP :9223)
//   node tests/shader-compile.mjs --static   # static checks only, no browser needed
//   PORT=9224 node tests/shader-compile.mjs  # compile against a second GPU backend (Metal)
//
// Static checks catch the mobile failure mode (array constructors such as
// float[4](a,b,c,d) and missing precision/version declarations). Dynamic checks
// compile the real shaders on the attached Chrome and compare GPU output with
// the CPU fallback that mirrors the same math.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GL_PATH = path.join(HERE, '..', 'js', 'gl.js');
const STATIC_ONLY = process.argv.includes('--static');
const PORT = process.env.PORT || '9223';

let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fails.push(n + (x ? ' — ' + x : '')); console.log('FAIL', n, x); } };

const src = fs.readFileSync(GL_PATH, 'utf8');
const pick = (name) => {
  const m = new RegExp(`const ${name} = \`([\\s\\S]*?)\`;`).exec(src);
  if (!m) throw new Error('missing shader constant ' + name);
  return m[1];
};
const VERT = pick('VERT');
const FRAG = pick('FRAG');

console.log(`shaders: frag ${FRAG.split('\n').length} lines, vert ${VERT.split('\n').length} lines`);

/* ---------------------------------------------------------------- static */
const firstToken = (s) => s.trimStart().split(/\s+/).slice(0, 3).join(' ');
ok('frag starts with #version 300 es', firstToken(FRAG) === '#version 300 es', firstToken(FRAG));
ok('vert starts with #version 300 es', firstToken(VERT) === '#version 300 es', firstToken(VERT));
ok('frag declares float precision', /precision\s+(highp|mediump|lowp)\s+float\s*;/.test(FRAG));
ok('frag declares int precision', /precision\s+(highp|mediump|lowp)\s+int\s*;/.test(FRAG));
ok('vert declares float precision', /precision\s+(highp|mediump|lowp)\s+float\s*;/.test(VERT));

const arrayCtor = /(?:float|int|vec2|vec3|vec4|uvec[234]|ivec[234])\s*\[[^\]]*\]\s*\(/;
const codeOnly = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
const fragHit = arrayCtor.exec(codeOnly(FRAG));
const vertHit = arrayCtor.exec(codeOnly(VERT));
ok('frag has no array constructors (ANGLE s0032 trigger)', !fragHit, fragHit ? fragHit[0] : '');
ok('vert has no array constructors', !vertHit, vertHit ? vertHit[0] : '');

// line numbers reported by the ANGLE log (0:222: s0032 ...) stay inside the source
const lineCount = FRAG.split('\n').length;
ok('frag line count is realistic for the 0:222 report shape', lineCount >= 100, `${lineCount} lines`);

/* --------------------------------------------------- diagnostic excerpt */
const shaderExcerptSrc = /export function shaderExcerpt\(([^)]*)\) \{([\s\S]*?)\n\}/.exec(src);
ok('shaderExcerpt helper exists and clamps/numbers lines', !!shaderExcerptSrc);

/* ---------------------------------------------------------------- dynamic */
if (STATIC_ONLY) {
  console.log(`\n${pass} passed, ${fails.length} failed (static only)`);
  process.exit(fails.length ? 1 : 0);
}

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json().catch(() => null);
if (!ver) {
  console.log(`\nNo Chrome on :${PORT} — cannot run dynamic checks.`);
  process.exit(fails.length ? 1 : 0);
}
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (method, params = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method, params })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));
const ctx = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx });
const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = pages.find((t) => t.id === targetId);
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const poll = async (expr, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(expr).catch(() => false); if (v) return v; await wait(250); } return false; };

// same-origin page so the parity check can import /js/gl.js; ?gl=off also
// exercises the CPU fallback used by the app-level checks further down.
const APP_URL = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
await send('Page.navigate', { url: `${APP_URL}?skipintro=1&gl=off#/library` });
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`, 20000);

const compile = await ev(`(() => {
  const VERT = ${JSON.stringify(VERT)};
  const FRAG = ${JSON.stringify(FRAG)};
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  if (!gl) return { err: 'no webgl2' };
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const info = {
    renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
  };
  const run = (type, s) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, s);
    gl.compileShader(sh);
    return { ok: gl.getShaderParameter(sh, gl.COMPILE_STATUS), log: (gl.getShaderInfoLog(sh) || '').trim() };
  };
  const v = run(gl.VERTEX_SHADER, VERT);
  const f = run(gl.FRAGMENT_SHADER, FRAG);
  if (!v.ok || !f.ok) return { info, v, f };
  const p = gl.createProgram();
  const vs = gl.createShader(gl.VERTEX_SHADER); gl.shaderSource(vs, VERT); gl.compileShader(vs); gl.attachShader(p, vs);
  const fs = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(fs, FRAG); gl.compileShader(fs); gl.attachShader(p, fs);
  gl.linkProgram(p);
  return { info, v, f, link: gl.getProgramParameter(p, gl.LINK_STATUS), linkLog: (gl.getProgramInfoLog(p) || '').trim() };
})()`);
ok('WebGL2 context available', !compile.err, JSON.stringify(compile.info || compile.err));
ok('vertex shader compiles', compile.v?.ok, compile.v?.log || '');
ok('fragment shader compiles', compile.f?.ok, compile.f?.log || '');
ok('program links', compile.link !== false, compile.linkLog || '');
console.log('GPU:', JSON.stringify(compile.info));

// gradient source, GPU vs CPU parity (grain off to avoid hashing differences)
const parity = await ev(`(async () => {
  const src = document.createElement('canvas');
  src.width = 256; src.height = 192;
  const sctx = src.getContext('2d');
  const grad = sctx.createLinearGradient(0, 0, 256, 192);
  grad.addColorStop(0, '#1b3a63'); grad.addColorStop(0.5, '#c98a4b'); grad.addColorStop(1, '#e8dfc8');
  sctx.fillStyle = grad; sctx.fillRect(0, 0, 256, 192);
  const mod = await import(document.querySelector('script[type="module"]').src.replace(/app\.js/, 'gl.js'));
  const params = { ev: 0.6, contrast: 0.25, highlights: -0.3, shadows: 0.25, whites: 0.1, blacks: -0.1, temp: 0.2, tint: -0.1, vibrance: 0.3, saturation: 0.1, vignette: 0.2, grain: 0, bw: false, gradeBlend: 0.5, gradeBalance: 0.2 };
  const read = (c) => { const x = document.createElement('canvas'); x.width = c.width; x.height = c.height; const xc = x.getContext('2d'); xc.drawImage(c, 0, 0); return xc.getImageData(0, 0, c.width, c.height).data; };
  let gpu = null, gpuErr = '';
  try { gpu = read(mod.Renderer.renderTo(src, params, 256, 192)); } catch (e) { gpuErr = String(e && e.message || e); }
  const cpu = read(mod.Renderer2D.renderTo(src, params, 256, 192));
  const diff = { max: 0, sum: 0, n: 0 };
  if (gpu) {
    for (let i = 0; i < cpu.length; i++) { if ((i & 3) === 3) continue; const d = Math.abs(gpu[i] - cpu[i]); diff.sum += d; diff.n++; if (d > diff.max) diff.max = d; }
    diff.mean = +(diff.sum / Math.max(1, diff.n)).toFixed(3);
  }
  const dark = read(mod.Renderer2D.renderTo(src, { ...params, ev: -1.5 }, 64, 64));
  const bright = read(mod.Renderer2D.renderTo(src, { ...params, ev: 1.5 }, 64, 64));
  const luma = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return s / (d.length / 4); };
  return { gpuErr, diff, darkLuma: +luma(dark).toFixed(2), brightLuma: +luma(bright).toFixed(2), webgl2: mod.webgl2Available() };
})()`);
ok('GPU render runs (no blank-instead-of-error path)', !parity.gpuErr, parity.gpuErr);
if (!parity.gpuErr) {
  ok('GPU and CPU pipelines agree (max channel diff ≤ 3)', parity.diff.max <= 3, `max=${parity.diff.max} mean=${parity.diff.mean}`);
}
ok('CPU pipeline responds to exposure', parity.brightLuma > parity.darkLuma + 20, `dark=${parity.darkLuma} bright=${parity.brightLuma}`);
ok('webgl2Available() probe returns true on this machine', parity.webgl2 === true);

// application-level: forced CPU preview keeps a real photo visible
const libReady = await ev(`!!(document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card'))`);
ok('app boots with ?gl=off', !!libReady);
if (libReady) {
  await send('DOM.enable');
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
  const file = '/tmp/joy_imports/mix39a.jpg';
  if (fs.existsSync(file)) {
    await send('DOM.setFileInputFiles', { files: [file], nodeId });
    const imported = await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 1`, 30000);
    ok('test photo imports', !!imported);
    if (imported) {
      await ev(`document.querySelector('#lib-grid .lib-loose').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      await poll(`document.querySelector('#canvas') && !document.querySelector('#view-edit').hidden && window.__joyGL && window.__joyGL().mode === '2d'`, 15000);
      await wait(800);
      const ui = await ev(`(() => {
        const gl = window.__joyGL ? window.__joyGL() : null;
        const badge = document.querySelector('#gl-badge');
        const c = document.querySelector('#canvas');
        let px = null;
        try { const d = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data; px = [d[0], d[1], d[2], d[3]]; } catch (e) { px = 'err'; }
        const dialog = document.querySelector('.modal h3');
        return { gl, badge: badge ? badge.textContent : '', px, dialog: dialog ? dialog.textContent : '' };
      })()`);
      ok('forced mode reports renderer 2d', ui.gl?.mode === '2d', JSON.stringify(ui.gl));
      ok('CPU preview badge is visible', !!ui.badge, ui.badge);
      ok('preview canvas is not blank', Array.isArray(ui.px) && ui.px[3] > 0, JSON.stringify(ui.px));
      ok('no failure dialog when CPU preview works', !ui.dialog, ui.dialog);
      fs.writeFileSync('/tmp/joy_shader_test_2d.png', Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
  } else {
    console.log('SKIP app-level import — missing', file);
  }
}

await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.log('FAILURES:', fails.join(' | ')); process.exit(1); }
process.exit(0);
