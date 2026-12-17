/* JOY STUDIO — Session Consistency engine (v59)
   Pure image statistics and correction planning for a group of photographs.
   No DOM, no network: shared by the worker, the inline fallback and Node tests.
   Every correction is a delta from a photo's own current state toward a
   user-chosen (or suggested) reference, expressed only with real edit fields. */

export const CONSISTENCY_VERSION = 1;
export const CONSISTENCY_FIELDS = ['exposure', 'temp', 'tint', 'contrast', 'highlights', 'shadows', 'vibrance', 'saturation'];
export const FIELD_RANGE = {
  exposure: [-1.5, 1.5, 0.05], temp: [-50, 50, 1], tint: [-40, 40, 1],
  contrast: [-30, 30, 1], highlights: [-30, 30, 1], shadows: [-30, 30, 1],
  vibrance: [-30, 30, 1], saturation: [-20, 20, 1],
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------- statistics */
export function imageStats(frame) {
  const width = Math.max(1, Math.round(Number(frame?.width) || 0));
  const height = Math.max(1, Math.round(Number(frame?.height) || 0));
  const raw = frame?.data;
  const data = raw instanceof ArrayBuffer ? new Uint8ClampedArray(raw) : raw;
  const n = width * height;
  if (!data || data.length < n * 4) return null;
  const hist = new Float64Array(256);
  const lum = new Float32Array(n);
  let sum = 0;
  let sum2 = 0;
  let sumSat = 0;
  let clipHi = 0;
  let clipLo = 0;
  let dark = 0;
  let bright = 0;
  let allR = 0; let allG = 0; let allB = 0;
  const neu = { n: 0, r: 0, g: 0, b: 0, l: { n: 0, r: 0, b: 0 }, rt: { n: 0, r: 0, b: 0 } };
  const mid = { n: 0, r: 0, g: 0, b: 0 };
  for (let p = 0; p < n; p += 1) {
    const o = p * 4;
    const r = data[o] / 255;
    const g = data[o + 1] / 255;
    const b = data[o + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lum[p] = y;
    sum += y;
    sum2 += y * y;
    hist[Math.min(255, Math.max(0, Math.round(y * 255)))] += 1;
    if (y >= 0.985) clipHi += 1;
    if (y <= 0.02) clipLo += 1;
    if (y < 0.15) dark += 1;
    if (y > 0.85) bright += 1;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx > 0.001 ? (mx - mn) / mx : 0;
    sumSat += sat;
    allR += r; allG += g; allB += b;
    if (y >= 0.15 && y <= 0.9) {
      mid.n += 1; mid.r += r; mid.g += g; mid.b += b;
      const chroma = (mx - mn) / (mx + mn + 1e-4);
      if (chroma <= 0.3) {
        neu.n += 1; neu.r += r; neu.g += g; neu.b += b;
        const x = p % width;
        if (x < width / 2) { neu.l.n += 1; neu.l.r += r; neu.l.b += b; }
        else { neu.rt.n += 1; neu.rt.r += r; neu.rt.b += b; }
      }
    }
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  const pct = (q) => {
    const target = q * n;
    let acc = 0;
    for (let i = 0; i < 256; i += 1) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };
  const src = neu.n >= n * 0.02 ? neu : mid;
  let wbR = src.b > 1e-4 ? src.r / src.b : 1;
  let wbG = src.r > 1e-4 && src.b > 1e-4 ? src.g / Math.sqrt(src.r * src.b) : 1;
  if (!Number.isFinite(wbR) || wbR <= 0) wbR = allB > 1e-4 ? allR / allB : 1;
  if (!Number.isFinite(wbG) || wbG <= 0) wbG = allR > 1e-4 && allB > 1e-4 ? allG / Math.sqrt(allR * allB) : 1;
  const rbL = neu.l.n >= 8 && neu.l.b > 1e-4 ? neu.l.r / neu.l.b : wbR;
  const rbR = neu.rt.n >= 8 && neu.rt.b > 1e-4 ? neu.rt.r / neu.rt.b : wbR;

  let edge = 0;
  let edgeN = 0;
  let noise = 0;
  let noiseN = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const c = lum[i];
      const dx = Math.abs(lum[i + 1] - c);
      const dy = Math.abs(lum[i + width] - c);
      edge += dx + dy;
      edgeN += 2;
      if (dx + dy < 0.04) {
        const lap = 4 * c - lum[i - 1] - lum[i + 1] - lum[i - width] - lum[i + width];
        noise += Math.abs(lap);
        noiseN += 1;
      }
    }
  }
  return {
    v: CONSISTENCY_VERSION, width, height, count: n,
    mean: r2(mean), std: r2(std), p05: r2(pct(0.05)), p50: r2(pct(0.5)), p95: r2(pct(0.95)),
    clipHi: r2(clipHi / n), clipLo: r2(clipLo / n), darkFrac: r2(dark / n), brightFrac: r2(bright / n),
    sat: r2(sumSat / n), wbR: r2(wbR), wbG: r2(wbG), rbL: r2(rbL), rbR: r2(rbR),
    sharp: edgeN ? r2(edge / edgeN) : 0, noise: noiseN ? r2(noise / noiseN) : 0,
  };
}

/* ------------------------------------------------------- lighting class */
export const LIGHTING_CLASSES = ['daylight', 'warmIndoor', 'night', 'flash', 'mixed'];

export function classifyLighting(st) {
  if (!st) return { env: 'daylight', conf: 0.3 };
  const lr = Math.log(Math.max(st.wbR || 1, 0.2));
  const split = Math.abs((st.rbL || 1) - (st.rbR || 1));
  let env;
  let conf;
  if (st.mean < 0.24 && st.darkFrac > 0.42) {
    env = 'night';
    conf = clamp(0.55 + (0.24 - st.mean) * 2.2, 0.5, 0.95);
  } else if (split > 0.18) {
    env = 'mixed';
    conf = clamp(0.5 + (split - 0.18) * 1.6, 0.45, 0.9);
  } else if (st.clipHi > 0.06 && st.std > 0.24 && st.mean > 0.35) {
    env = 'flash';
    conf = clamp(0.5 + (st.clipHi - 0.06) * 3, 0.45, 0.9);
  } else if (lr > 0.09) {
    env = 'warmIndoor';
    conf = clamp(0.5 + (lr - 0.09) * 2.6, 0.45, 0.92);
  } else {
    env = 'daylight';
    conf = clamp(0.52 + (0.09 - Math.abs(lr)) * 2, 0.4, 0.88);
  }
  return { env, conf: r2(conf) };
}

/* ------------------------------------------------------------ reference */
export function suggestReference(items = []) {
  const list = items.filter((it) => it && it.stats);
  if (!list.length) return null;
  const counts = new Map();
  for (const it of list) {
    const e = it.lighting?.env || 'daylight';
    counts.set(e, (counts.get(e) || 0) + 1);
  }
  let majority = 'daylight';
  let majorityN = 0;
  for (const [e, c] of counts) if (c > majorityN) { majority = e; majorityN = c; }
  const hits = list.filter((it) => (it.lighting?.env || 'daylight') === majority);
  const bursts = burstVariants(list);
  const steady = hits.filter((it) => !bursts.has(it.id));
  const pool = steady.length ? steady : hits;
  const means = pool.map((it) => it.stats.mean).sort((a, b) => a - b);
  const median = means[Math.floor(means.length / 2)];
  let best = pool[0];
  let bestScore = Infinity;
  for (const it of pool) {
    const cast = Math.abs(Math.log(Math.max(it.stats.wbR || 1, 0.2)));
    const score = Math.abs(it.stats.mean - median) * 3 + cast * 1.1 +
      (1 - (it.lighting?.conf || 0.5)) * 0.25 + (it.stats.clipHi || 0) * 0.8 + (it.stats.clipLo || 0) * 0.8;
    if (score < bestScore - 1e-9) { best = it; bestScore = score; }
  }
  return {
    id: best.id,
    env: majority,
    reasonKey: majorityN >= 2 ? 'cs.ref.median' : 'cs.ref.neutral',
    reasonVars: { n: majorityN },
  };
}

/* ------------------------------------------------- burst / variant names */
const stemOf = (name) => String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '');
const baseOf = (name) => stemOf(name).replace(/(?:[-_ ]?(?:copy|\(\d+\)|\d+)?)$/i, '').replace(/(?:[-_ ]?[a-d])$/i, '');

export function burstVariants(items = []) {
  const out = new Set();
  const seen = new Map();
  for (const it of items) {
    const stem = stemOf(it.name);
    const base = baseOf(it.name);
    const variant = base !== stem;
    const dims = it.stats ? `${it.stats.width}x${it.stats.height}` : '';
    const key = `${base}|${dims}`;
    if (!variant) { if (!seen.has(key)) seen.set(key, it.id); continue; }
    if (seen.has(key)) out.add(it.id);
    else seen.set(key, it.id);
  }
  return out;
}

/* ------------------------------------------------------------ corrections */
function computeFields(st, r) {
  const f = {};
  const exp = Math.log2((r.mean + 0.03) / (st.mean + 0.03));
  if (Math.abs(exp) >= 0.08) {
    const v = clamp(Math.round(exp / 0.05) * 0.05, -1.5, 1.5);
    if (v) f.exposure = r2(v);
  }
  const lr = Math.log((st.wbR || 1) / (r.wbR || 1));
  if (Number.isFinite(lr) && Math.abs(lr) >= 0.025) {
    const v = clamp(Math.round(-lr * 70), -45, 45);
    if (v) f.temp = v;
  }
  const lg = Math.log((st.wbG || 1) / (r.wbG || 1));
  if (Number.isFinite(lg) && Math.abs(lg) >= 0.02) {
    const v = clamp(Math.round(lg * 70), -40, 40);
    if (v) f.tint = v;
  }
  const rc = (r.std - st.std) / Math.max(r.std, 0.04);
  if (Math.abs(rc) >= 0.07) {
    const v = clamp(Math.round(rc * 40), -25, 25);
    if (v) f.contrast = v;
  }
  const dh = r.p95 - st.p95;
  if (Math.abs(dh) >= 0.05) {
    const v = clamp(Math.round(dh * 80), -20, 20);
    if (v) f.highlights = v;
  }
  const ds = r.p05 - st.p05;
  if (Math.abs(ds) >= 0.04) {
    const v = clamp(Math.round(ds * 90), -20, 20);
    if (v) f.shadows = v;
  }
  const dSat = r.sat - st.sat;
  if (Math.abs(dSat) >= 0.03) {
    const v = clamp(Math.round(dSat * 70), -20, 20);
    if (v) f.vibrance = v;
  }
  if (Math.abs(dSat) >= 0.12) {
    const v = clamp(Math.round(dSat * 60), -15, 15);
    if (v) f.saturation = v;
  }
  return f;
}

const IMPACT = { exposure: 0.5, temp: 25, tint: 20, contrast: 15, highlights: 15, shadows: 15, vibrance: 12, saturation: 10 };

export function formatFieldValue(key, v) {
  if (key === 'exposure') return `${v > 0 ? '+' : ''}${Number(v).toFixed(2)} EV`;
  return `${v > 0 ? '+' : ''}${Math.round(v)}`;
}

export function planCorrections(items = [], opts = {}) {
  const map = new Map(items.map((it) => [it.id, it]));
  const refId = map.has(opts.referenceId) ? opts.referenceId : suggestReference(items)?.id;
  const ref = map.get(refId);
  if (!ref || !ref.stats) return { referenceId: null, rows: [], counts: { correct: 0, close: 0, flagged: 0, excluded: 0 } };
  const exclude = new Set(opts.excludeIds || []);
  const preserve = new Set(opts.preserveIds || []);
  const bursts = opts.burstIds ? new Set(opts.burstIds) : burstVariants(items);
  const rows = items.map((it) => {
    if (it.id === refId) {
      return { id: it.id, role: 'reference', status: 'reference', fields: {}, confidence: 1, flagged: null, defaultAccept: false, reasonKey: '', primary: null };
    }
    if (exclude.has(it.id) || !it.stats) {
      return { id: it.id, role: 'member', status: 'excluded', fields: {}, confidence: 0, flagged: 'excluded', defaultAccept: false, reasonKey: 'cs.why.excluded', primary: null };
    }
    const fields = computeFields(it.stats, ref.stats);
    const keys = Object.keys(fields);
    if (!keys.length) {
      return { id: it.id, role: 'member', status: 'close', fields: {}, confidence: 0.9, flagged: null, defaultAccept: false, reasonKey: 'cs.why.close', primary: null };
    }
    let flagged = null;
    if (it.lighting && ref.lighting && it.lighting.env !== ref.lighting.env && it.lighting.conf >= 0.5 && ref.lighting.conf >= 0.5) flagged = 'lighting';
    else if (bursts.has(it.id) || preserve.has(it.id)) flagged = 'burst';
    const primary = keys.slice().sort((a, b) => (Math.abs(fields[b]) / IMPACT[b]) - (Math.abs(fields[a]) / IMPACT[a]) || a.localeCompare(b))[0];
    let conf = 0.56 + 0.26 * Math.min(1, Math.abs(fields[primary]) / IMPACT[primary]) + 0.08 * ((ref.lighting?.conf || 0.5));
    if (flagged === 'lighting') conf *= 0.6;
    else if (flagged === 'burst') conf *= 0.82;
    return {
      id: it.id, role: 'member', status: 'correct', fields, primary,
      confidence: r2(clamp(conf, 0.35, 0.95)),
      flagged, defaultAccept: !flagged,
      reasonKey: `cs.why.${primary}`,
      reasonVars: { v: formatFieldValue(primary, fields[primary]), ref: ref.name || '' },
    };
  });
  const counts = { correct: 0, close: 0, flagged: 0, excluded: 0 };
  for (const r of rows) {
    if (r.status === 'correct') { counts.correct += 1; if (r.flagged) counts.flagged += 1; }
    else if (r.status === 'close') counts.close += 1;
    else if (r.status === 'excluded') counts.excluded += 1;
  }
  return { referenceId: refId, rows, counts };
}

/* --------------------------------------------------------------- helpers */
export function mergeConsistencyFields(edit, fields) {
  if (!edit || !fields) return [];
  const changed = [];
  for (const k of CONSISTENCY_FIELDS) {
    if (!Number.isFinite(fields[k])) continue;
    const range = FIELD_RANGE[k];
    const from = Number(edit[k]) || 0;
    const to = Math.round(clamp(from + fields[k], range[0], range[1]) / range[2]) * range[2];
    const to2 = Math.round(to * 100) / 100;
    if (Math.abs(to2 - from) > 1e-9) {
      edit[k] = to2;
      changed.push({ key: k, from, to: to2 });
    }
  }
  if (('temp' in fields || 'tint' in fields) && changed.length) edit.wbMode = 'custom';
  return changed;
}

export function normalizeRemoteConsistency(json, validIds = []) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.corrections)) return null;
  const ids = new Set(validIds);
  const out = [];
  for (const raw of json.corrections) {
    if (!raw || typeof raw !== 'object' || !ids.has(raw.id)) continue;
    const fields = {};
    const src = raw.fields && typeof raw.fields === 'object' ? raw.fields : {};
    for (const k of CONSISTENCY_FIELDS) {
      if (!Number.isFinite(src[k])) continue;
      const range = FIELD_RANGE[k];
      const v = clamp(src[k], range[0], range[1]);
      if (Math.abs(v) < range[2] * 0.5) continue;
      fields[k] = k === 'exposure' ? Math.round(v / 0.05) * 0.05 : Math.round(v);
    }
    if (!Object.keys(fields).length) continue;
    out.push({
      id: raw.id, fields,
      confidence: Number.isFinite(raw.confidence) ? r2(clamp(raw.confidence, 0, 1)) : 0.6,
      reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 300) : '',
    });
  }
  return out.length ? out : null;
}
