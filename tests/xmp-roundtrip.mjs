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
let id = 0; const pend = new Map();
const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => ws.addEventListener('open', r));
await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:4173/index.html?skipintro=1#/edit' });
await new Promise((r) => setTimeout(r, 2000));
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

const edit = {
  exposure: 0.4, contrast: 12, highlights: -20, shadows: 25, whites: 8, blacks: -12,
  temp: 15, tint: -10, vibrance: 20, saturation: -5, vignette: 12, grain: 15, bw: false,
  texture: 18, clarity: 22, dehaze: 9,
  sharpAmount: 60, sharpRadius: 1.4, sharpDetail: 30, sharpMask: 40,
  nrLuma: 20, nrLumaDetail: 55, nrLumaContrast: 5, nrColor: 25, nrColorDetail: 60, nrColorSmooth: 45,
  glow: 30, glowRadius: 40, glowThreshold: 55, glowSoftness: 25, glowProtect: 10,
  bloom: 12, bloomRadius: 20, bloomThreshold: 70,
  diffusion: 15, diffusionRadius: 25, diffusionSoftness: 30,
  halation: 18, halationRadius: 22, halationThreshold: 60, halationHue: 12,
  motion: 10, motionAngle: 90, motionLength: 50,
  streak: 8, streakAngle: 45, streakLength: 60,
  ca: 20, vigCorr: -15, rotate: 3, perspV: 12, perspH: -7, distortion: 4,
  flipH: true, flipV: false,
  hsl: { red: { h: 10, s: 20, l: -5 }, blue: { h: 0, s: -10, l: 5 } },
  grading: {
    shadows: { h: 200, s: 20, l: -4 }, midtones: { h: 0, s: 0, l: 0 },
    highlights: { h: 40, s: 15, l: 6 }, global: { h: 0, s: 0, l: 0 },
    blend: 60, balance: -10,
  },
  curves: { rgb: [[0, 0], [0.3, 0.25], [1, 1]], r: [[0, 0], [1, 0.9]] },
};

const result = await ev(`(async () => {
  const { buildPresetXmp, parsePresetXmp } = await import('/js/xmp.js?v=55');
  const edit = ${JSON.stringify(edit)};
  const xml = buildPresetXmp(edit);
  const back = parsePresetXmp(xml, 'Roundtrip');
  const checks = [];
  const eq = (key, want, tol = 0.011) => {
    const got = back.adj[key];
    const ok = typeof want === 'number' ? Math.abs((got ?? NaN) - want) <= tol : !!got === !!want;
    checks.push({ key, want, got, ok });
  };
  for (const k of ['exposure','contrast','highlights','shadows','whites','blacks','temp','tint','vibrance','saturation','vignette','grain','texture','clarity','dehaze','sharpAmount','sharpRadius','sharpDetail','sharpMask','nrLuma','nrLumaDetail','nrLumaContrast','nrColor','nrColorDetail','nrColorSmooth','glow','glowRadius','glowThreshold','glowSoftness','glowProtect','bloom','bloomRadius','bloomThreshold','diffusion','diffusionRadius','diffusionSoftness','halation','halationRadius','halationThreshold','halationHue','motion','motionAngle','motionLength','streak','streakAngle','streakLength','ca','vigCorr','rotate','perspV','perspH','distortion']) eq(k, edit[k]);
  eq('flipH', true); eq('flipV', false);
  const hslOk = ['red','blue'].every((k) => ['h','s','l'].every((c) => Math.abs((back.adj.hsl?.[k]?.[c] ?? 999) - edit.hsl[k][c]) <= 0.011));
  checks.push({ key: 'hsl', want: 'red/blue', got: JSON.stringify(back.adj.hsl), ok: hslOk });
  const g = ['shadows','highlights'].every((k) => ['h','s','l'].every((c) => Math.abs((back.adj.grading?.[k]?.[c] ?? 999) - edit.grading[k][c]) <= 0.011));
  const gb = Math.abs((back.adj.grading?.blend ?? -1) - 60) <= 0.011 && Math.abs((back.adj.grading?.balance ?? 999) + 10) <= 0.011;
  checks.push({ key: 'grading', want: 'shadows/highlights+blend/balance', got: JSON.stringify(back.adj.grading), ok: g && gb });
  const curveOk = JSON.stringify(back.adj.curves?.rgb?.map((p) => p.map((v) => +v.toFixed(2)))) === JSON.stringify([[0,0],[0.3,0.25],[1,1]])
    && JSON.stringify(back.adj.curves?.r?.map((p) => p.map((v) => +v.toFixed(2)))) === JSON.stringify([[0,0],[1,0.9]]);
  checks.push({ key: 'curves', want: 'rgb+r', got: JSON.stringify(back.adj.curves), ok: curveOk });
  return { xmlBytes: xml.length, heading: xml.slice(0, 40), matched: back.matched, name: back.name, checks, failed: checks.filter((c) => !c.ok) };
})()`);
console.log('XML head:', result.heading.replace(/\n/g, '\\n'));
console.log('bytes:', result.xmlBytes, 'matched:', result.matched, 'name:', result.name);
console.log('checks:', result.checks.length, 'failed:', result.failed.length);
for (const f of result.failed) console.log('FAIL', JSON.stringify(f));

// External Lightroom-style preset must still import.
const lr = await ev(`(async () => {
  const { parsePresetXmp } = await import('/js/xmp.js?v=55');
  const xml = '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" crs:Exposure2012="0.65" crs:Contrast2012="18" crs:Temperature="6200" crs:Tint="8"><dc:title><rdf:Alt><rdf:li>Golden Hour</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>';
  const p = parsePresetXmp(xml, 'x');
  return { name: p.name, exposure: p.adj.exposure, contrast: p.adj.contrast, temp: p.adj.temp, tint: p.adj.tint, matched: p.matched };
})()`);
console.log('LR import:', JSON.stringify(lr));

const pass = result.failed.length === 0 && result.matched >= 40 && lr.name === 'Golden Hour' && Math.abs(lr.exposure - 0.65) < 0.011 && lr.temp === 13;
console.log(pass ? 'XMP PASS' : 'XMP FAIL');
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
process.exit(pass ? 0 : 1);
