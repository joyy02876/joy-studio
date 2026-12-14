const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const JOY_NS = 'https://joystudio.local/xmp/1.0/';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const HSL_CHANNELS = [
  ['red', 'Red'], ['orange', 'Orange'], ['yellow', 'Yellow'], ['green', 'Green'],
  ['aqua', 'Aqua'], ['blue', 'Blue'], ['purple', 'Purple'], ['magenta', 'Magenta'],
];

const GRADES = ['Shadows', 'Midtones', 'Highlights', 'Global'];

function num(raw, lo, hi) {
  if (raw == null) return null;
  const v = parseFloat(String(raw).replace(/[^0-9.+-]/g, ''));
  return Number.isFinite(v) ? clamp(v, lo, hi) : null;
}

function curveNumbers(text) {
  const nums = String(text).split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push([clamp(nums[i] / 255, 0, 1), clamp(nums[i + 1] / 255, 0, 1)]);
  }
  return pts;
}

function cleanCurve(pts) {
  const out = [];
  for (const [x, y] of pts.sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - x) < 1e-4) last[1] = y;
    else out.push([x, y]);
  }
  return out.length >= 2 ? out : null;
}

function readCurve(text, crs, names) {
  for (const name of names) {
    const re = new RegExp(`<crs:${name}(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/crs:${name}>`, 'i');
    const m = re.exec(text);
    if (!m) continue;
    const pts = [...m[1].matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi)]
      .flatMap((li) => curveNumbers(li[1]));
    const clean = cleanCurve(pts);
    if (clean) return clean;
  }
  for (const name of names) {
    const flat = crs.get(name);
    if (!flat) continue;
    const clean = cleanCurve(curveNumbers(flat));
    if (clean) return clean;
  }
  return null;
}

function splitMaps(desc) {
  const crs = new Map();
  const joy = new Map();
  const put = (map, name, val) => {
    if (name && String(val).trim()) map.set(name, String(val).trim());
  };
  for (const a of desc.attributes || []) {
    if (a.namespaceURI === JOY_NS || a.name.startsWith('joy:')) put(joy, a.localName, a.value);
    else put(crs, a.localName, a.value);
  }
  for (const el of desc.children || []) {
    if (el.children.length) continue;
    if (el.namespaceURI === JOY_NS || el.nodeName.startsWith('joy:')) put(joy, el.localName, el.textContent);
    else put(crs, el.localName, el.textContent);
  }
  return { crs, joy };
}

export function parsePresetXmp(text, fallbackName = 'Imported preset') {
  let doc = null;
  try {
    doc = new DOMParser().parseFromString(text, 'application/xml');
  } catch {
    doc = null;
  }
  const broken = !doc || doc.querySelector('parsererror');
  let desc = null;
  let title = '';

  if (!broken) {
    desc = doc.getElementsByTagNameNS('http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'Description')[0]
      || doc.getElementsByTagName('rdf:Description')[0];
    const t = doc.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', 'title')[0];
    const li = t && [...t.getElementsByTagName('*')].find((n) => n.localName === 'li');
    if (li) title = li.textContent.trim();
  }

  if (!desc) {
    const block = /<rdf:Description\b([\s\S]*?)(\/>|>)/.exec(text);
    const attrs = [...(block ? block[1] : '').matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)]
      .map(([, name, value]) => ({ localName: name.replace(/^joy:/, ''), name, value, namespaceURI: '' }));
    const tm = /<dc:title>[\s\S]*?<rdf:li[^>]*>([^<]+)</.exec(text);
    if (tm) title = tm[1].trim();
    desc = { attributes: attrs, children: [] };
  }

  const { crs, joy } = splitMaps(desc);
  const adj = {};
  let matched = 0;
  const set = (key, val) => {
    if (val !== null && Number.isFinite(val)) {
      adj[key] = val;
      matched += 1;
    }
  };

  set('exposure', num(crs.get('Exposure2012'), -2, 2));
  set('contrast', num(crs.get('Contrast2012'), -100, 100));
  set('highlights', num(crs.get('Highlights2012'), -100, 100));
  set('shadows', num(crs.get('Shadows2012'), -100, 100));
  set('whites', num(crs.get('Whites2012'), -100, 100));
  set('blacks', num(crs.get('Blacks2012'), -100, 100));
  set('vibrance', num(crs.get('Vibrance'), -100, 100));
  set('saturation', num(crs.get('Saturation'), -100, 100));

  const kelvin = num(crs.get('Temperature'), 2000, 50000);
  if (kelvin !== null) set('temp', Math.round(clamp((kelvin - 5500) / 55, -100, 100)));
  const tint = num(crs.get('Tint'), -150, 150);
  if (tint !== null) set('tint', Math.round(tint / 1.5));
  const vig = num(crs.get('PostCropVignetteAmount'), -100, 100);
  if (vig !== null) set('vignette', Math.round(-vig));
  set('grain', num(crs.get('GrainAmount'), 0, 100));

  set('temp', num(joy.get('Temp'), -100, 100));
  set('tint', num(joy.get('Tint'), -100, 100));
  set('vignette', num(joy.get('Vignette'), -100, 100));
  set('grain', num(joy.get('Grain'), -100, 100));

  const from = (crsNames, joyName, lo, hi) => {
    for (const n of crsNames) {
      const v = num(crs.get(n), lo, hi);
      if (v !== null) return v;
    }
    return num(joy.get(joyName || crsNames[0]), lo, hi);
  };
  set('texture', from(['Texture'], null, -100, 100));
  set('clarity', from(['Clarity2012', 'Clarity'], null, -100, 100));
  set('dehaze', from(['Dehaze'], null, -100, 100));
  set('sharpAmount', from(['Sharpness'], null, -100, 100));
  set('sharpRadius', from(['SharpenRadius'], null, 0, 10));
  set('sharpDetail', from(['SharpenDetail'], null, 0, 100));
  set('sharpMask', from(['SharpenEdgeMasking'], null, 0, 100));
  set('nrLuma', from(['LuminanceSmoothing'], null, 0, 100));
  set('nrLumaDetail', from(['LuminanceNoiseReductionDetail'], null, 0, 100));
  set('nrLumaContrast', from(['LuminanceNoiseReductionContrast'], null, 0, 100));
  set('nrColor', from(['ColorNoiseReduction'], null, 0, 100));
  set('nrColorDetail', from(['ColorNoiseReductionDetail'], null, 0, 100));
  set('nrColorSmooth', from(['ColorNoiseReductionSmoothness'], null, 0, 100));

  const JOY_NUMS = [
    ['glow', 'Glow', 0, 100], ['glowRadius', 'GlowRadius', 0, 100],
    ['glowThreshold', 'GlowThreshold', 0, 100], ['glowSoftness', 'GlowSoftness', 0, 100],
    ['glowProtect', 'GlowProtect', 0, 100],
    ['bloom', 'Bloom', 0, 100], ['bloomRadius', 'BloomRadius', 0, 100],
    ['bloomThreshold', 'BloomThreshold', 0, 100],
    ['diffusion', 'Diffusion', 0, 100], ['diffusionRadius', 'DiffusionRadius', 0, 100],
    ['diffusionSoftness', 'DiffusionSoftness', 0, 100],
    ['halation', 'Halation', 0, 100], ['halationRadius', 'HalationRadius', 0, 100],
    ['halationThreshold', 'HalationThreshold', 0, 100], ['halationHue', 'HalationHue', 0, 360],
    ['motion', 'Motion', 0, 100], ['motionAngle', 'MotionAngle', 0, 360],
    ['motionLength', 'MotionLength', 0, 100],
    ['streak', 'Streak', 0, 100], ['streakAngle', 'StreakAngle', 0, 360],
    ['streakLength', 'StreakLength', 0, 100],
    ['ca', 'CA', 0, 100], ['vigCorr', 'VigCorr', -100, 100],
    ['rotate', 'Rotate', -45, 45], ['perspV', 'PerspectiveVertical', -100, 100],
    ['perspH', 'PerspectiveHorizontal', -100, 100], ['distortion', 'Distortion', -100, 100],
  ];
  for (const [key, name, lo, hi] of JOY_NUMS) {
    const v = num(joy.get(name), lo, hi);
    const crsName = key === 'perspV' ? 'PerspectiveVertical' : key === 'perspH' ? 'PerspectiveHorizontal' : key === 'distortion' ? 'LensManualDistortionAmount' : null;
    const cv = crsName ? num(crs.get(crsName), lo, hi) : null;
    if (v !== null) set(key, v);
    else if (cv !== null) set(key, cv);
  }
  if (String(joy.get('FlipH') || '').toLowerCase() === 'true') { adj.flipH = true; matched += 1; }
  if (String(joy.get('FlipV') || '').toLowerCase() === 'true') { adj.flipV = true; matched += 1; }
  const orientation = num(joy.get('Orientation'), 0, 3);
  if (orientation !== null) { adj.orientation = ((Math.round(orientation) % 4) + 4) % 4; matched += 1; }
  const lensCorrRaw = String(joy.get('LensCorrections') || '').toLowerCase();
  if (lensCorrRaw === 'true' || lensCorrRaw === 'false') { adj.lensCorr = lensCorrRaw === 'true'; matched += 1; }

  const grayscale = String(crs.get('ConvertToGrayscale') || joy.get('BW') || '').toLowerCase();
  const treatment = String(crs.get('Treatment') || '').toLowerCase();
  if (grayscale === 'true' || grayscale === '1' || treatment.includes('black and white')) {
    adj.bw = true;
    matched += 1;
  }

  const hsl = {};
  for (const [key, cap] of HSL_CHANNELS) {
    const h = num(crs.get(`HueAdjustment${cap}`), -100, 100);
    const s = num(crs.get(`SaturationAdjustment${cap}`), -100, 100);
    const l = num(crs.get(`LuminanceAdjustment${cap}`), -100, 100);
    if (h === null && s === null && l === null) continue;
    hsl[key] = { h: h || 0, s: s || 0, l: l || 0 };
    matched += 1;
  }
  if (Object.keys(hsl).length) adj.hsl = hsl;

  const grading = {};
  const gv = (field, lo, hi) => num(joy.get(`Grade${field}`), lo, hi);
  for (const g of GRADES) {
    const h = gv(`${g}Hue`, 0, 360);
    const s = gv(`${g}Sat`, 0, 100);
    const l = gv(`${g}Lum`, -100, 100);
    if (h !== null || s !== null || l !== null) {
      grading[g.toLowerCase()] = { h: h || 0, s: s || 0, l: l || 0 };
      matched += 1;
    }
  }
  if (!grading.shadows) {
    const sh = num(crs.get('SplitToningShadowHue'), 0, 360);
    const ss = num(crs.get('SplitToningShadowSaturation'), 0, 100);
    if (sh !== null || ss !== null) grading.shadows = { h: sh || 0, s: ss || 0, l: 0 };
  }
  if (!grading.highlights) {
    const hh = num(crs.get('SplitToningHighlightHue'), 0, 360);
    const hs = num(crs.get('SplitToningHighlightSaturation'), 0, 100);
    if (hh !== null || hs !== null) grading.highlights = { h: hh || 0, s: hs || 0, l: 0 };
  }
  const gb = num(joy.get('GradeBlend'), 0, 100);
  if (gb !== null) { grading.blend = gb; matched += 1; }
  const gbal = num(joy.get('GradeBalance'), -100, 100);
  if (gbal !== null) { grading.balance = gbal; matched += 1; }
  const stb = num(crs.get('SplitToningBalance'), -100, 100);
  if (grading.blend == null && stb !== null) grading.balance = stb;
  if (Object.keys(grading).length) adj.grading = grading;

  const curves = {};
  const rgb = readCurve(text, crs, ['ToneCurvePV2012', 'ToneCurve']);
  if (rgb) curves.rgb = rgb;
  const channels = [
    ['r', ['ToneCurveRedPV2012', 'ToneCurveRed']],
    ['g', ['ToneCurveGreenPV2012', 'ToneCurveGreen']],
    ['b', ['ToneCurveBluePV2012', 'ToneCurveBlue']],
  ];
  for (const [key, names] of channels) {
    const pts = readCurve(text, crs, names);
    if (pts) curves[key] = pts;
  }
  if (Object.keys(curves).length) { adj.curves = curves; matched += 1; }

  const name = (title || fallbackName).replace(/\.xmp$/i, '').trim().slice(0, 40) || 'Imported preset';
  return { name, adj, matched };
}

const one = (v) => String(Math.round((Number(v) || 0) * 100) / 100);

export function buildPresetXmp(edit) {
  const hslZero = Object.fromEntries(HSL_CHANNELS.map(([k]) => [k, { h: 0, s: 0, l: 0 }]));
  const gradeZero = {
    shadows: { h: 0, s: 0, l: 0 }, midtones: { h: 0, s: 0, l: 0 },
    highlights: { h: 0, s: 0, l: 0 }, global: { h: 0, s: 0, l: 0 },
    blend: 50, balance: 0,
  };
  const e = {
    exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    temp: 0, tint: 0, vibrance: 0, saturation: 0, vignette: 0, grain: 0, bw: false,
    ...edit,
    hsl: { ...hslZero, ...(edit?.hsl || {}) },
    grading: { ...gradeZero, ...(edit?.grading || {}) },
  };
  const kelvin = clamp(Math.round(5500 + e.temp * 55), 2000, 50000);
  const hslLines = HSL_CHANNELS.map(([key, cap]) => {
    const ch = e.hsl[key];
    return `    crs:HueAdjustment${cap}="${Math.round(ch.h)}"
    crs:SaturationAdjustment${cap}="${Math.round(ch.s)}"
    crs:LuminanceAdjustment${cap}="${Math.round(ch.l)}"`;
  }).join('\n');
  const g = e.grading;
  const curveXmlFor = (name, raw) => {
    const pts = cleanCurve((Array.isArray(raw) ? raw : [])
      .filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))
      .map(([x, y]) => [clamp(+x, 0, 1), clamp(+y, 0, 1)])) || [];
    if (pts.length < 2 || pts.every(([x, y]) => Math.abs(x - y) < 0.002)) return '';
    return `    <crs:${name}>
      <rdf:Seq>
${pts.map(([x, y]) => `        <rdf:li>${Math.round(x * 255)}, ${Math.round(y * 255)}</rdf:li>`).join('\n')}
      </rdf:Seq>
    </crs:${name}>`;
  };
  const curvesSrc = e.curves && typeof e.curves === 'object'
    ? e.curves
    : (Array.isArray(e.curve) ? { rgb: e.curve } : {});
  const curveXml = [
    ['ToneCurvePV2012', curvesSrc.rgb],
    ['ToneCurveRedPV2012', curvesSrc.r],
    ['ToneCurveGreenPV2012', curvesSrc.g],
    ['ToneCurveBluePV2012', curvesSrc.b],
  ].map(([name, raw]) => curveXmlFor(name, raw)).filter(Boolean).join('\n');
  const gradeLines = [
    `    crs:SplitToningShadowHue="${Math.round(g.shadows.h)}"`,
    `    crs:SplitToningShadowSaturation="${Math.round(g.shadows.s)}"`,
    `    crs:SplitToningHighlightHue="${Math.round(g.highlights.h)}"`,
    `    crs:SplitToningHighlightSaturation="${Math.round(g.highlights.s)}"`,
    `    crs:SplitToningBalance="${Math.round(g.balance)}"`,
    ...GRADES.flatMap((cap) => {
      const ch = g[cap.toLowerCase()];
      return [
        `    joy:Grade${cap}Hue="${Math.round(ch.h)}"`,
        `    joy:Grade${cap}Sat="${Math.round(ch.s)}"`,
        `    joy:Grade${cap}Lum="${Math.round(ch.l)}"`,
      ];
    }),
    `    joy:GradeBlend="${Math.round(g.blend)}"`,
    `    joy:GradeBalance="${Math.round(g.balance)}"`,
  ].join('\n');
  const joyFx = [
    ['Glow', 'glow'], ['GlowRadius', 'glowRadius'], ['GlowThreshold', 'glowThreshold'],
    ['GlowSoftness', 'glowSoftness'], ['GlowProtect', 'glowProtect'],
    ['Bloom', 'bloom'], ['BloomRadius', 'bloomRadius'], ['BloomThreshold', 'bloomThreshold'],
    ['Diffusion', 'diffusion'], ['DiffusionRadius', 'diffusionRadius'], ['DiffusionSoftness', 'diffusionSoftness'],
    ['Halation', 'halation'], ['HalationRadius', 'halationRadius'],
    ['HalationThreshold', 'halationThreshold'], ['HalationHue', 'halationHue'],
    ['Motion', 'motion'], ['MotionAngle', 'motionAngle'], ['MotionLength', 'motionLength'],
    ['Streak', 'streak'], ['StreakAngle', 'streakAngle'], ['StreakLength', 'streakLength'],
    ['CA', 'ca'], ['VigCorr', 'vigCorr'],
    ['Rotate', 'rotate'], ['PerspectiveVertical', 'perspV'],
    ['PerspectiveHorizontal', 'perspH'], ['Distortion', 'distortion'],
  ].map(([name, key]) => `    joy:${name}="${one(e[key] ?? 0)}"`).join('\n');
  const joyFlip = `    joy:FlipH="${e.flipH ? 'true' : 'false'}"
    joy:FlipV="${e.flipV ? 'true' : 'false'}"
    joy:Orientation="${((Math.round(Number(e.orientation) || 0) % 4) + 4) % 4}"
    joy:LensCorrections="${e.lensCorr ? 'true' : 'false'}"`;
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="JOY STUDIO">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="${CRS_NS}"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:joy="${JOY_NS}"
    xmp:CreatorTool="JOY STUDIO"
    crs:Version="15.0"
    crs:ProcessVersion="11.0"
    crs:WhiteBalance="${e.temp || e.tint ? 'Custom' : 'As Shot'}"
    crs:Temperature="${kelvin}"
    crs:Tint="${Math.round(e.tint * 1.5)}"
    crs:Exposure2012="${one(e.exposure)}"
    crs:Contrast2012="${Math.round(e.contrast)}"
    crs:Highlights2012="${Math.round(e.highlights)}"
    crs:Shadows2012="${Math.round(e.shadows)}"
    crs:Whites2012="${Math.round(e.whites)}"
    crs:Blacks2012="${Math.round(e.blacks)}"
    crs:Vibrance="${Math.round(e.vibrance)}"
    crs:Saturation="${Math.round(e.saturation)}"
    crs:ConvertToGrayscale="${e.bw ? 'True' : 'False'}"
    crs:PostCropVignetteAmount="${Math.round(-e.vignette)}"
    crs:GrainAmount="${Math.max(0, Math.round(e.grain))}"
    crs:Texture="${Math.round(e.texture ?? 0)}"
    crs:Clarity2012="${Math.round(e.clarity ?? 0)}"
    crs:Dehaze="${Math.round(e.dehaze ?? 0)}"
    crs:Sharpness="${Math.round(e.sharpAmount ?? 0)}"
    crs:SharpenRadius="${one(e.sharpRadius ?? 1)}"
    crs:SharpenDetail="${Math.round(e.sharpDetail ?? 25)}"
    crs:SharpenEdgeMasking="${Math.round(e.sharpMask ?? 0)}"
    crs:LuminanceSmoothing="${Math.round(e.nrLuma ?? 0)}"
    crs:LuminanceNoiseReductionDetail="${Math.round(e.nrLumaDetail ?? 50)}"
    crs:LuminanceNoiseReductionContrast="${Math.round(e.nrLumaContrast ?? 0)}"
    crs:ColorNoiseReduction="${Math.round(e.nrColor ?? 0)}"
    crs:ColorNoiseReductionDetail="${Math.round(e.nrColorDetail ?? 50)}"
    crs:ColorNoiseReductionSmoothness="${Math.round(e.nrColorSmooth ?? 50)}"
    crs:PerspectiveVertical="${Math.round(e.perspV ?? 0)}"
    crs:PerspectiveHorizontal="${Math.round(e.perspH ?? 0)}"
    crs:LensManualDistortionAmount="${Math.round(e.distortion ?? 0)}"
${hslLines}
${gradeLines}
    joy:Temp="${Math.round(e.temp)}"
    joy:Tint="${Math.round(e.tint)}"
    joy:Vignette="${Math.round(e.vignette)}"
    joy:Grain="${Math.round(e.grain)}"
    joy:BW="${e.bw ? 'True' : 'False'}"
${joyFx}
${joyFlip}${curveXml ? '>' : '/>'}
${curveXml ? `${curveXml}\n  </rdf:Description>` : ''}
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}

export function ratingXmp(rating) {
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="JOY STUDIO">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmp:Rating="${Math.max(0, Math.min(5, rating | 0))}"/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}
