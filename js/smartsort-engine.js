/* Smart Sort analysis engine — on-device image metrics, perceptual hashing,
   genre/quality heuristics and an optional external vision provider.
   Nothing here uploads a photograph unless the user explicitly configures a
   remote endpoint and chooses it as the provider. */

export const ANALYSIS_VERSION = 1;

const clamp01 = (v) => Math.min(1, Math.max(0, v));

async function decodeBlob(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* retry plain */ }
    try { return await createImageBitmap(blob); } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, close() { URL.revokeObjectURL(url); }, _img: img };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function paint(src, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src._img || src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

/* Extracts objective measurements from a reduced preview. All values come
   from pixels actually present in the preview — nothing is invented. */
export async function extractMetrics(blob) {
  const src = await decodeBlob(blob);
  try {
    const sw = src.width || 1;
    const sh = src.height || 1;
    const N = 128;
    const data = paint(src, N, N);
    const n = N * N;
    const gray = new Float32Array(n);
    let sumL = 0;
    let skin = 0; let skyTop = 0; let green = 0; let warm = 0; let hi = 0; let lo = 0;
    let sumR = 0; let sumG = 0; let sumB = 0; let satSum = 0; let dark = 0; let bright = 0;
    const rgArr = new Float32Array(n); const ybArr = new Float32Array(n);
    const skyRows = Math.max(1, Math.round(N * 0.45));
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4;
        const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
        const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        gray[y * N + x] = l;
        sumL += l;
        if (l >= 0.96) hi++;
        if (l <= 0.05) lo++;
        if (l < 0.12) dark++;
        if (l > 0.85) bright++;
        sumR += r; sumG += g; sumB += b;
        const mx = Math.max(r, g, b); const mn = Math.min(r, g, b);
        satSum += mx ? (mx - mn) / mx : 0;
        if (r > 95 && g > 40 && b > 20 && mx - mn > 15 && Math.abs(r - g) > 15 && r > g && r > b) skin++;
        if (y < skyRows && ((b > r + 14 && b >= g - 6 && l > 0.24) || (l > 0.82 && Math.abs(r - b) < 26 && (mx - mn) < 40))) skyTop++;
        if (g > r + 6 && g >= b - 2 && l > 0.1 && l < 0.9) green++;
        if (r > b + 22 && r >= g - 8 && l > 0.12) warm++;
        rgArr[y * N + x] = (r - g) / 255;
        ybArr[y * N + x] = (0.5 * (r + g) - b) / 255;
      }
    }
    const meanL = sumL / n;
    let varL = 0; for (let k = 0; k < n; k++) { const d = gray[k] - meanL; varL += d * d; }
    const contrast = Math.sqrt(varL / n);
    // Laplacian variance: focus / blur estimate.
    let lapSum = 0; let lapSq = 0; let lapN = 0;
    let gxSum = 0; let gySum = 0; let edge = 0; let magSum = 0; let centerMass = 0; let totalMass = 0;
    const c0 = Math.floor(N * 0.25); const c1 = Math.ceil(N * 0.75);
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - N] - gray[i + N];
        lapSum += lap; lapSq += lap * lap; lapN++;
        const gx = Math.abs(gray[i + 1] - gray[i - 1]);
        const gy = Math.abs(gray[i + N] - gray[i - N]);
        gxSum += gx; gySum += gy;
        const mag = Math.hypot(gx, gy);
        magSum += mag;
        if (mag > 0.085) edge++;
        if (mag > 0.05) {
          totalMass += mag;
          if (x >= c0 && x < c1 && y >= c0 && y < c1) centerMass += mag;
        }
      }
    }
    const varLap = Math.max(0, lapSq / Math.max(1, lapN) - (lapSum / Math.max(1, lapN)) ** 2);
    const edgeDensity = edge / Math.max(1, lapN);
    const gxMean = gxSum / Math.max(1, lapN); const gyMean = gySum / Math.max(1, lapN);
    const anisotropy = Math.abs(gxMean - gyMean) / (gxMean + gyMean + 1e-6);
    const colorfulnessRaw = Math.sqrt(rgArr.reduce((a, v) => a + v * v, 0) / n + ybArr.reduce((a, v) => a + v * v, 0) / n);
    const mr = rgArr.reduce((a, v) => a + v, 0) / n; const my = ybArr.reduce((a, v) => a + v, 0) / n;
    const colorfulness = clamp01((colorfulnessRaw + 0.3 * Math.hypot(mr, my)) / 0.42);
    // dHash (9×8) for perceptual similarity.
    const hw = 9; const hh = 8;
    const hd = paint(src, hw, hh);
    const hg = new Float32Array(hw * hh);
    for (let k = 0; k < hw * hh; k++) hg[k] = 0.2126 * hd[k * 4] + 0.7152 * hd[k * 4 + 1] + 0.0722 * hd[k * 4 + 2];
    let bits = 0n;
    let bitPos = 0;
    for (let y = 0; y < hh; y++) {
      for (let x = 0; x < hw - 1; x++) {
        if (hg[y * hw + x] > hg[y * hw + x + 1]) bits |= (1n << BigInt(bitPos));
        bitPos++;
      }
    }
    const hash = bits.toString(16).padStart(16, '0');
    // Featureless dark cells touching the frame — possible obstruction / heavy vignette.
    let darkCells = 0; let cells = 0;
    const cs = 16;
    for (let cy = 0; cy < N; cy += cs) {
      for (let cx = 0; cx < N; cx += cs) {
        cells++;
        let s = 0; let s2 = 0; let cnt = 0;
        for (let y = cy; y < cy + cs; y++) for (let x = cx; x < cx + cs; x++) { const v = gray[y * N + x]; s += v; s2 += v * v; cnt++; }
        const m = s / cnt; const sd = Math.sqrt(Math.max(0, s2 / cnt - m * m));
        const border = cy === 0 || cx === 0 || cy + cs >= N || cx + cs >= N;
        if (border && m < 0.09 && sd < 0.045) darkCells++;
      }
    }
    const darkEdgeCellFrac = darkCells / Math.max(1, cells);
    const sharpness = clamp01((Math.log10(varLap * 255 * 255 * 4 + 1) - 1.4) / 2.7);
    return {
      width: sw, height: sh, aspect: sw / sh,
      meanL, contrast, clipHigh: hi / n, clipLow: lo / n, darkFrac: dark / n, brightFrac: bright / n,
      skinFrac: skin / n, skyFrac: Math.min(1, skyTop / (skyRows * N)), greenFrac: green / n, warmFrac: warm / n,
      saturation: satSum / n, colorfulness, edgeDensity, meanGradient: magSum / Math.max(1, lapN),
      anisotropy, centerMass: totalMass ? centerMass / totalMass : 0.25, darkEdgeCellFrac,
      varLap, sharpness, hash,
    };
  } finally {
    src?.close?.();
  }
}

export function hamming(aHex, bHex) {
  if (!aHex || !bHex) return 64;
  let x = BigInt(`0x${aHex}`) ^ BigInt(`0x${bHex}`);
  let c = 0;
  while (x) { x &= x - 1n; c++; }
  return c;
}

/* Genre scores are transparent weighted sums of measured features. They are
   heuristics, not a semantic model: the UI always labels them as such. */
export function classifyGenre(f) {
  const skin = Math.min(1.6, Math.max(0, f.metrics?.skinFrac ?? f.skinFrac) / 0.06);
  const green = Math.min(1.4, Math.max(0, (f.metrics?.greenFrac ?? f.greenFrac) / 0.35));
  const sky = Math.min(1.3, Math.max(0, (f.metrics?.skyFrac ?? f.skyFrac) / 0.30));
  const col = Math.min(1.4, Math.max(0, (f.metrics?.colorfulness ?? f.colorfulness) / 0.55));
  const edge = Math.min(1.4, Math.max(0, (f.metrics?.edgeDensity ?? f.edgeDensity) / 0.22));
  const warm = Math.min(1.3, Math.max(0, (f.metrics?.warmFrac ?? f.warmFrac) / 0.45));
  const sharp = clamp01(f.metrics?.sharpness ?? f.sharpness ?? 0);
  const composition = clamp01(f.metrics?.composition ?? f.composition ?? 0.4);
  const meanL = f.metrics?.meanL ?? f.meanL ?? 0.45;
  const contrastN = clamp01((f.metrics?.contrast ?? f.contrast ?? 0.15) / 0.30);
  const darkN = clamp01((f.metrics?.darkFrac ?? f.darkFrac ?? 0) / 0.25);
  const wide = f.aspect > 1.15 ? 1 : 0;
  const tall = f.aspect < 0.85 ? 1 : 0;
  const lowSkin = 1 - clamp01((f.metrics?.skinFrac ?? f.skinFrac ?? 0) / 0.04);
  const scores = {
    landscape: sky * 1.4 + green * 1.1 + wide * 0.35 + lowSkin * 0.35 + sharp * 0.25,
    portrait: skin * 1.35 + tall * 0.3 + composition * 0.55 + warm * 0.25 + sharp * 0.15,
    sports: green * 0.95 + edge * 0.9 + col * 0.55 + skin * 0.35 + wide * 0.15 - sky * 0.2,
    events: skin * 0.75 + warm * 0.6 + col * 0.45 + sharp * 0.2 + ((meanL > 0.32 && meanL < 0.72) ? 0.15 : 0),
    street: edge * 0.85 + col * 0.5 + contrastN * 0.45 + darkN * 0.3 - green * 0.25 - sky * 0.3,
    other: 0.28,
  };
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [genre, top] = ranked[0];
  const second = ranked[1][1];
  const margin = Math.max(0, top - second);
  const genreConfidence = Math.round(Math.min(95, Math.max(20, 34 + (top / 4) * 34 + Math.min(0.6, margin) * 46)));
  return { genre, genreConfidence, genreScores: scores };
}

function exposureScoreOf(m) {
  const meanDist = Math.abs(m.meanL - 0.46) / 0.40;
  return clamp01(1 - Math.min(1, meanDist * 0.72 + m.clipHigh * 1.6 + m.clipLow * 1.2));
}

function clarityOf(m) {
  return clamp01(0.55 * clamp01(m.edgeDensity / 0.16) + 0.45 * clamp01(m.contrast / 0.24));
}

function compositionOf(m) {
  // Central 50% of the frame holds 25% of its area; saliency above that is a centred subject.
  return clamp01((m.centerMass - 0.18) / 0.55);
}

/* Turns measurements into a classification with calibrated confidence.
   Confidence is a deterministic function of the score's distance from the
   decision thresholds — it is not a probability from a trained model. */
export function classifyFromMetrics(rawMetrics) {
  const m = { ...rawMetrics };
  m.exposure = exposureScoreOf(m);
  m.clarity = clarityOf(m);
  m.composition = compositionOf(m);
  const g = classifyGenre(m);
  m.genre = g.genre; m.genreConfidence = g.genreConfidence;
  const weights = {
    landscape: [0.36, 0.34, 0.20, 0.10],
    portrait: [0.46, 0.28, 0.10, 0.16],
    events: [0.36, 0.32, 0.14, 0.18],
    sports: [0.34, 0.28, 0.20, 0.18],
    street: [0.34, 0.30, 0.20, 0.16],
    other: [0.40, 0.30, 0.16, 0.14],
  }[g.genre];
  const sharpness = m.sharpness;
  let effSharp = sharpness;
  const notes = [];
  let motionBlurIntentional = false;
  if (g.genre === 'sports' && sharpness < 0.42 && m.exposure > 0.45) {
    // Panning / motion blur can be a deliberate choice in sport.
    motionBlurIntentional = true;
    effSharp = Math.max(sharpness, 0.5);
    notes.push('motionAllowed');
  }
  let base = weights[0] * effSharp + weights[1] * m.exposure + weights[2] * m.clarity + weights[3] * m.composition;
  if (g.genre === 'portrait' && sharpness < 0.3) base -= (0.3 - sharpness) * 0.5;
  if (g.genre === 'landscape' && m.clipHigh > 0.22) base -= 0.12;
  if (g.genre === 'events' && m.meanL < 0.22) base -= 0.08;
  const score = clamp01(base);
  const severeBlur = sharpness < 0.16 && !motionBlurIntentional;
  const severeExpo = m.exposure < 0.18;
  const severe = severeBlur || severeExpo || m.clipHigh > 0.45 || m.clipLow > 0.5;
  const near = (a, b) => Math.abs(a - b) <= 0.035;
  let classification;
  if (severe) classification = score < 0.5 ? 'red' : 'yellow';
  else if (near(score, 0.66) || near(score, 0.40)) classification = 'uncertain';
  else if (score >= 0.66) classification = 'green';
  else if (score >= 0.40) classification = 'yellow';
  else classification = 'red';
  const conflict = (sharpness >= 0.7 && m.exposure <= 0.3) || (sharpness <= 0.22 && m.exposure >= 0.6 && m.composition >= 0.6 && !motionBlurIntentional);
  if (!severe && conflict) classification = 'uncertain';
  let confidence;
  if (classification === 'uncertain') {
    const edgeDist = Math.abs(score - (score >= 0.53 ? 0.66 : 0.40));
    confidence = Math.round(Math.min(55, Math.max(30, 42 - Math.min(0.15, edgeDist) * 80)));
  } else if (classification === 'green') {
    confidence = Math.round(clamp01(0) + Math.min(96, Math.max(45, 52 + (score - 0.66) * 330)));
  } else if (classification === 'yellow') {
    const margin = Math.min(score - 0.40, 0.66 - score);
    confidence = Math.round(Math.min(92, Math.max(45, 52 + margin * 330)));
  } else {
    confidence = Math.round(Math.min(96, Math.max(48, 55 + (0.40 - score) * 300 + (severe ? 10 : 0))));
  }
  confidence = Math.min(96, Math.max(30, confidence));
  // Reason tokens (translated in the UI).
  const reasons = [];
  if (motionBlurIntentional) reasons.push('r.motionAllowed');
  if (sharpness >= 0.62) reasons.push('r.sharp');
  else if (sharpness >= 0.38) reasons.push('r.moderateFocus');
  else reasons.push('r.softFocus');
  if (m.clipHigh > 0.2) reasons.push('r.clippedHighlights');
  if (m.meanL < 0.22 || m.clipLow > 0.25) reasons.push('r.underexposed');
  else if (m.meanL > 0.74) reasons.push('r.overexposed');
  else if (m.exposure >= 0.68) reasons.push('r.goodExposure');
  else reasons.push('r.exposureMixed');
  if (m.composition >= 0.58) reasons.push('r.centered');
  else if (m.composition <= 0.28) reasons.push('r.offCenter');
  if (m.contrast < 0.085) reasons.push('r.lowContrast');
  if (m.colorfulness >= 0.55) reasons.push('r.vivid');
  if (m.darkEdgeCellFrac > 0.22) reasons.push('r.possibleObstruction');
  const trimmed = reasons.slice(0, 4);
  const subjects = [];
  if (m.skinFrac >= 0.035) subjects.push('people');
  if (m.skyFrac >= 0.16) subjects.push('sky');
  if (m.greenFrac >= 0.2) subjects.push('foliage');
  const observations = {
    sharpness: sharpness >= 0.62 ? 'high' : sharpness >= 0.38 ? 'moderate' : 'low',
    focusDetail: sharpness >= 0.62 ? 'focused' : (motionBlurIntentional ? 'motionIntentional' : (m.anisotropy >= 0.32 ? 'movement' : 'soft')),
    exposure: (m.meanL < 0.22 || m.clipLow > 0.25) ? 'dark' : (m.meanL > 0.74 || m.clipHigh > 0.2) ? 'bright' : 'good',
    highlights: Math.round(m.clipHigh * 100),
    shadows: Math.round(m.clipLow * 100),
    contrast: m.contrast < 0.085 ? 'low' : m.contrast > 0.3 ? 'strong' : 'normal',
    color: m.colorfulness < 0.28 ? 'muted' : m.colorfulness > 0.58 ? 'vivid' : 'balanced',
    subject: m.composition >= 0.55 ? 'centered' : 'spread',
    obstructionRisk: m.darkEdgeCellFrac > 0.22,
    motionAllowed: motionBlurIntentional,
  };
  return {
    classification, confidence, reasons: trimmed, notes, observations, subjects,
    genre: g.genre, genreConfidence: g.genreConfidence, genreScores: g.genreScores,
    metrics: {
      sharpness: +sharpness.toFixed(3), exposure: +m.exposure.toFixed(3), clarity: +m.clarity.toFixed(3),
      composition: +m.composition.toFixed(3), score: +score.toFixed(3),
      meanL: +m.meanL.toFixed(3), contrast: +m.contrast.toFixed(3),
      clipHigh: +m.clipHigh.toFixed(3), clipLow: +m.clipLow.toFixed(3),
      skinFrac: +m.skinFrac.toFixed(3), skyFrac: +m.skyFrac.toFixed(3), greenFrac: +m.greenFrac.toFixed(3),
      warmFrac: +m.warmFrac.toFixed(3), colorfulness: +m.colorfulness.toFixed(3),
      edgeDensity: +m.edgeDensity.toFixed(3), centerMass: +m.centerMass.toFixed(3),
      darkEdgeCellFrac: +m.darkEdgeCellFrac.toFixed(3), varLap: +m.varLap.toFixed(2),
    },
  };
}

export async function analyzeLocal(blob, meta = {}) {
  const raw = await extractMetrics(blob);
  const res = classifyFromMetrics({ ...raw, width: meta.width || raw.width, height: meta.height || raw.height });
  return {
    analysisVersion: ANALYSIS_VERSION,
    provider: 'local',
    analysisStatus: 'done',
    analyzedAt: Date.now(),
    hash: raw.hash,
    aspect: raw.aspect,
    ...res,
    customExplanation: '',
  };
}

async function reducedJpeg(blob, max = 512) {
  const src = await decodeBlob(blob);
  try {
    const sw = src.width || 1; const sh = src.height || 1;
    const s = Math.min(1, max / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * s)); const h = Math.max(1, Math.round(sh * s));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d'); ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src._img || src, 0, 0, w, h);
    return await new Promise((resolve) => cv.toBlob(resolve, 'image/jpeg', 0.82));
  } finally {
    src?.close?.();
  }
}

/* Optional external vision provider. Sends only a reduced JPEG preview (never
   the RAW original) to the HTTPS endpoint the user configured in-app. */
export async function analyzeRemote(blob, meta, cfg = {}, signal) {
  if (!cfg.endpoint) throw Object.assign(new Error('No vision endpoint configured'), { kind: 'not-configured' });
  const localRaw = await extractMetrics(blob);
  const localRes = classifyFromMetrics({ ...localRaw, width: meta.width || localRaw.width, height: meta.height || localRaw.height });
  const small = await reducedJpeg(blob, 512);
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error || new Error('read failed'));
    fr.readAsDataURL(small);
  });
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.key) headers.Authorization = `Bearer ${cfg.key}`;
  const res = await fetch(cfg.endpoint, {
    method: 'POST', headers, signal,
    body: JSON.stringify({
      task: 'photo-cull-classification',
      filename: meta.originalFilename || meta.file || '',
      width: meta.width || localRaw.width, height: meta.height || localRaw.height,
      taken: meta.captureTime || null,
      image: dataUrl,
    }),
  });
  if (!res.ok) throw Object.assign(new Error(`Vision service answered ${res.status}`), { kind: 'remote-http', status: res.status });
  const data = await res.json();
  const cls = String(data.classification || '').toLowerCase();
  if (!['green', 'yellow', 'red', 'uncertain'].includes(cls)) throw Object.assign(new Error('Vision service returned no valid classification'), { kind: 'remote-format' });
  const conf = Math.min(100, Math.max(0, Math.round(Number(data.confidence) || 0)));
  return {
    analysisVersion: ANALYSIS_VERSION,
    provider: 'remote',
    analysisStatus: 'done',
    analyzedAt: Date.now(),
    hash: localRaw.hash,
    aspect: localRaw.aspect,
    classification: cls,
    confidence: conf,
    reasons: [],
    customExplanation: String(data.explanation || '').slice(0, 400),
    notes: [],
    subjects: Array.isArray(data.subjects) ? data.subjects.slice(0, 6).map((s) => String(s).slice(0, 40)) : [],
    genre: data.genre ? String(data.genre).toLowerCase().slice(0, 24) : localRes.genre,
    genreConfidence: data.genre ? conf : localRes.genreConfidence,
    observations: localRes.observations,
    metrics: localRes.metrics,
    endpointHost: (() => { try { return new URL(cfg.endpoint).host; } catch { return ''; } })(),
  };
}

/* Similarity grouping over shots (RAWS/JPEG pairs already collapsed). Uses
   perceptual hash plus timeline proximity; never filename matching alone. */
export function buildSimilarityGroups(shots, opts = {}) {
  const HAM = opts.ham ?? 12;
  const BURST_HAM = opts.burstHam ?? 20;
  const BURST_MS = opts.burstMs ?? 3000;
  const parent = new Map();
  const find = (x) => { let p = parent.get(x); while (p !== x) { parent.set(x, parent.get(p)); x = parent.get(x); p = parent.get(x); } return x; };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const eligible = shots.filter((s) => s.hash && !s.noSimGroup);
  for (const s of eligible) parent.set(s.id, s.id);
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const a = eligible[i]; const b = eligible[j];
      const ar = a.aspect && b.aspect ? Math.max(a.aspect / b.aspect, b.aspect / a.aspect) : 1;
      if (ar > 1.35) continue;
      const h = hamming(a.hash, b.hash);
      let link = false;
      if (h <= HAM) link = true;
      else if (h <= BURST_HAM && a.time && b.time && Math.abs(a.time - b.time) <= BURST_MS) link = true;
      if (link) union(a.id, b.id);
    }
  }
  const buckets = new Map();
  for (const s of eligible) {
    const r = find(s.id);
    if (!buckets.has(r)) buckets.set(r, []);
    buckets.get(r).push(s);
  }
  const groups = new Map();
  const members = [...buckets.values()].filter((g) => g.length >= 2)
    .sort((a, b) => (Math.min(...a.map((s) => s.time || Infinity))) - (Math.min(...b.map((s) => s.time || Infinity))));
  members.forEach((g, i) => {
    const gid = `sg_${i + 1}`;
    for (const s of g) groups.set(s.id, gid);
  });
  return { groups: members, groupOf: groups };
}

export function preferredMember(members) {
  const scored = members.filter((m) => m.analysis?.metrics).map((m) => {
    const metrics = m.analysis.metrics;
    return { id: m.id, score: metrics.score, sharpness: metrics.sharpness, exposure: metrics.exposure, composition: metrics.composition };
  });
  if (!scored.length) return null;
  const bestSharp = Math.max(...scored.map((s) => s.sharpness));
  const bestExpo = Math.max(...scored.map((s) => s.exposure));
  const bestComp = Math.max(...scored.map((s) => s.composition));
  scored.sort((a, b) => b.score - a.score || b.sharpness - a.sharpness || b.exposure - a.exposure);
  const top = scored[0];
  const reasons = [];
  if (top.exposure >= bestExpo - 0.02 && top.score >= 0) reasons.push('pref.balance');
  if (top.sharpness >= bestSharp - 0.02 && top.sharpness >= 0.45) reasons.push('pref.focus');
  else if (top.sharpness < bestSharp - 0.12) reasons.push('pref.notSharpest');
  if (top.composition >= bestComp - 0.02) reasons.push('pref.composition');
  if (!reasons.length) reasons.push('pref.balance');
  return { id: top.id, reasons: reasons.slice(0, 2), score: top.score };
}
