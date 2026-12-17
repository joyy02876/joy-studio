/* JOY STUDIO — AI Photo Coach engine (v59)
   Pure computation on a reduced RGBA preview frame. No DOM, no network:
   the same function runs in coach-worker.js or on the main thread.
   Every suggestion maps to real Develop controls, or is a creative
   observation with no Apply action. */

export const COACH_VERSION = 1;

export const COACH_KEYS = [
  'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'temp', 'tint', 'vibrance', 'saturation', 'vignette', 'grain',
  'texture', 'clarity', 'dehaze', 'sharpAmount', 'sharpRadius',
  'nrLuma', 'nrColor', 'rotate',
];
export const COACH_CATEGORIES = ['exposure', 'color', 'composition', 'focus', 'background'];
export const COACH_KINDS = ['issue', 'improve', 'try', 'creative'];
export const COACH_LIMITS = { exposure: 1.5, rotate: 12, temp: 40, tint: 40 };

/* Thresholds calibrated against the synthetic fixtures in /tmp/joy_imports
   and the in-page calibration photographs; exported so the suite can assert
   the same numbers the engine uses. */
export const COACH_THRESHOLDS = {
  underIssue: 0.16, underImprove: 0.255,
  overImprove: 0.62, overIssue: 0.72,
  clipHiImprove: 0.02, clipHiIssue: 0.10,
  clipLoImprove: 0.03, clipLoIssue: 0.10,
  lowContrastIssue: 0.075, lowContrastImprove: 0.12,
  harshContrast: 0.31,
  castWarm: 0.06, castCool: 0.05, castGreen: 0.035, castMagenta: 0.032,
  mutedSat: 0.17, mutedColor: 0.085, overSat: 0.14, overSatMean: 0.5,
  skinMin: 0.05, skinDark: 0.30, skinBright: 0.80,
  tiltMin: 1.2, tiltMax: 12,
  softImprove: 0.022, softIssue: 0.011,
  motionAniso: 0.32,
  noise: 0.055,
  busyRatio: 1.22,
  uneven: 0.24,
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const round5 = (v) => Math.round(v / 5) * 5;
const r4 = (v) => Math.round(v * 10000) / 10000;
const r3 = (v) => Math.round(v * 1000) / 1000;

export function analyzeCoachFrame(frame) {
  const { width: W, height: H, data: src } = frame || {};
  if (!W || !H || !src) throw new Error('invalid frame data');
  // The worker path transfers an ArrayBuffer, the inline path passes a Uint8ClampedArray.
  const D = src instanceof ArrayBuffer
    ? new Uint8ClampedArray(src)
    : ArrayBuffer.isView(src) ? new Uint8ClampedArray(src.buffer, src.byteOffset, src.byteLength) : src;
  if (!(D.length >= W * H * 4)) throw new Error('invalid frame data');
  const N = W * H;
  const L = new Float32Array(N);
  const hist = new Int32Array(32);
  let sumL = 0, sumL2 = 0, clipHi = 0, clipLo = 0, nearHi = 0, nearLo = 0;
  let satSum = 0, satN = 0, overSat = 0, colorSum = 0;
  let neuN = 0, rbSum = 0, gmSum = 0;
  let skinN = 0, skinLumaSum = 0, skinSatSum = 0, skinRbSum = 0;
  const bandN = [0, 0, 0], bandRb = [0, 0, 0];
  const cellL = new Float64Array(9), cellN = new Float64Array(9);

  for (let y = 0; y < H; y++) {
    const cy = Math.min(2, (y * 3 / H) | 0);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const o = i * 4;
      const r = D[o] / 255, g = D[o + 1] / 255, b = D[o + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      L[i] = l; sumL += l; sumL2 += l * l;
      hist[l >= 1 ? 31 : (l * 32) | 0]++;
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (l >= 0.96) clipHi++;
      if (l <= 0.04 && mx <= 0.07) clipLo++;
      if (l >= 0.88) nearHi++;
      if (l <= 0.10) nearLo++;
      const cx = Math.min(2, (x * 3 / W) | 0);
      const ci = cy * 3 + cx;
      cellL[ci] += l; cellN[ci]++;
      const chroma = mx - mn;
      const sat = mx > 1e-4 ? chroma / mx : 0;
      colorSum += (Math.abs(r - g) + Math.abs(g - b)) * 0.5;
      if (l > 0.08 && l < 0.97) {
        satSum += sat; satN++;
        if (sat > 0.72) overSat++;
      }
      if (chroma < 0.10 && l > 0.18 && l < 0.88) {
        const rb = clamp((r - b) / (r + b + 1e-3), -0.6, 0.6);
        const gm = clamp((g - (r + b) * 0.5) / ((r + b) * 0.5 + 1e-3), -0.6, 0.6);
        neuN++; rbSum += rb; gmSum += gm;
        bandN[cx]++; bandRb[cx] += rb;
      }
      if (r > 0.12 && r >= g * 0.92 && g >= b * 0.85 && chroma > 0.04) {
        let h;
        if (mx === r) h = 60 * (((g - b) / chroma) % 6);
        else if (mx === g) h = 60 * ((b - r) / chroma + 2);
        else h = 60 * ((r - g) / chroma + 4);
        if (h < 0) h += 360;
        if (h >= 6 && h <= 50 && sat >= 0.12 && sat <= 0.80 && l >= 0.16 && l <= 0.92) {
          skinN++; skinLumaSum += l; skinSatSum += sat; skinRbSum += (r - b) / (r + b + 1e-3);
        }
      }
    }
  }

  const pct = (q) => {
    const target = q * N;
    let acc = 0;
    for (let b = 0; b < 32; b++) {
      acc += hist[b];
      if (acc >= target) return Math.min(1, (b + 0.5) / 32);
    }
    return 1;
  };
  const p05 = pct(0.05), p50 = pct(0.5), p95 = pct(0.95);
  const mean = sumL / N;
  const std = Math.sqrt(Math.max(0, sumL2 / N - mean * mean));

  let totMag = 0, cX = 0, cY = 0, sumAbsGx = 0, sumAbsGy = 0, totE = 0;
  let lapAbs = 0, lapSq = 0, lapN = 0;
  const cellE = new Float64Array(9), cellEN = new Float64Array(9);
  const cellSharp = new Float64Array(9), cellSharpN = new Float64Array(9);
  let flatN = 0, flatLapSq = 0;
  let tiltNum = 0, tiltDen = 0, tiltSq = 0, horizE = 0, horizY = 0, diagE = 0;
  const mx0 = Math.floor(W * 0.08), mx1 = W - mx0;
  const my0 = Math.floor(H * 0.08), my1 = H - my0;

  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = (L[i + 1] - L[i - 1]) * 0.5;
      const gy = (L[i + W] - L[i - W]) * 0.5;
      const agx = gx < 0 ? -gx : gx, agy = gy < 0 ? -gy : gy;
      const mag = Math.sqrt(gx * gx + gy * gy);
      const ci = Math.min(2, (y * 3 / H) | 0) * 3 + Math.min(2, (x * 3 / W) | 0);
      cellE[ci] += mag; cellEN[ci]++;
      totMag += mag; totE += mag;
      cX += mag * (x / (W - 1)); cY += mag * (y / (H - 1));
      sumAbsGx += agx; sumAbsGy += agy;
      if (mag > 0.004) {
        if (agx < 0.45 * agy) {
          horizE += agy;
          if (x >= mx0 && x < mx1 && y >= my0 && y < my1) {
            tiltNum += gx * (gy >= 0 ? 1 : -1);
            tiltDen += agy;
            tiltSq += (gx * gx) / (agy + 1e-6);
            horizY += agy * (y / (H - 1));
          }
        }
        if (Math.min(agx, agy) > 0.55 * Math.max(agx, agy) && Math.max(agx, agy) > 0.012) diagE += mag;
      }
      const lap = L[i - 1] + L[i + 1] + L[i - W] + L[i + W] - 4 * L[i];
      const al = lap < 0 ? -lap : lap;
      lapAbs += al; lapSq += lap * lap; lapN++;
      cellSharp[ci] += al; cellSharpN[ci]++;
      if (agx + agy < 0.006) { flatN++; flatLapSq += lap * lap; }
    }
  }

  const innerN = Math.max(1, (W - 2) * (H - 2));
  const edgeDensity = totMag / innerN;
  const sharpness = lapAbs / Math.max(1, lapN);
  const cellMean = new Float64Array(9), cellEdge = new Float64Array(9), cellSharpMean = new Float64Array(9);
  for (let i = 0; i < 9; i++) {
    cellMean[i] = cellN[i] ? cellL[i] / cellN[i] : 0;
    cellEdge[i] = cellEN[i] ? cellE[i] / cellEN[i] : 0;
    cellSharpMean[i] = cellSharpN[i] ? cellSharp[i] / cellSharpN[i] : 0;
  }
  const borderIdx = [0, 1, 2, 3, 5, 6, 7, 8];
  const borderEdge = borderIdx.reduce((s, i) => s + cellEdge[i], 0) / borderIdx.length;
  const busyRatio = borderEdge / (cellEdge[4] + 1e-5);
  let quietCells = 0;
  for (let i = 0; i < 9; i++) if (cellEdge[i] < 0.35 * edgeDensity) quietCells++;
  const meanEdge = edgeDensity;
  const maxCellMean = Math.max(...cellMean);
  let darkEdge = 0;
  for (const i of borderIdx) if (cellMean[i] < 0.055 && cellEdge[i] < 0.5 * meanEdge && maxCellMean - cellMean[i] > 0.12) darkEdge++;
  const quad = [
    (cellL[0] + cellL[1] + cellL[3] + cellL[4]) / Math.max(1, cellN[0] + cellN[1] + cellN[3] + cellN[4]),
    (cellL[2] + cellL[5]) / Math.max(1, cellN[2] + cellN[5]),
    (cellL[6] + cellL[7]) / Math.max(1, cellN[6] + cellN[7]),
    cellMean[8],
  ];
  const quadSpread = Math.max(...quad) - Math.min(...quad);

  const centroidX = totMag > 1e-9 ? cX / totMag : 0.5;
  const centroidY = totMag > 1e-9 ? cY / totMag : 0.5;
  const centroidOffset = Math.hypot(centroidX - 0.5, centroidY - 0.5);

  let tiltDeg = 0, tiltConf = 0, horizFrac = 0, horizonY = 0.5;
  if (tiltDen > 0) {
    const slope = tiltNum / tiltDen;
    tiltDeg = Math.atan(slope) * 180 / Math.PI;
    const variance = Math.max(0, tiltSq / tiltDen - slope * slope);
    tiltConf = clamp(1 - Math.sqrt(variance) / (Math.abs(slope) + 0.015), 0.2, 0.92);
  }
  horizFrac = horizE / (totE + 1e-9);
  horizonY = tiltDen > 0 ? horizY / tiltDen : 0.5;
  const diagFrac = diagE / (totE + 1e-9);
  const anisotropy = Math.abs(sumAbsGx - sumAbsGy) / (sumAbsGx + sumAbsGy + 1e-9);
  const motionDir = sumAbsGx > sumAbsGy ? 'h' : 'v';
  const noise = flatN > N * 0.015 ? Math.sqrt(flatLapSq / flatN) : 0;

  return {
    v: COACH_VERSION, width: W, height: H,
    mean: r4(mean), std: r4(std), p05: r4(p05), p50: r4(p50), p95: r4(p95), dynRange: r4(p95 - p05),
    clipHi: r4(clipHi / N), clipLo: r4(clipLo / N), nearHi: r4(nearHi / N), nearLo: r4(nearLo / N),
    rb: neuN ? r4(rbSum / neuN) : 0, gm: neuN ? r4(gmSum / neuN) : 0,
    neutralFrac: r4(neuN / N),
    rbL: bandN[0] > N * 0.015 ? r4(bandRb[0] / bandN[0]) : 0,
    rbR: bandN[2] > N * 0.015 ? r4(bandRb[2] / bandN[2]) : 0,
    satMean: satN ? r4(satSum / satN) : 0, overSat: satN ? r4(overSat / satN) : 0,
    colorfulness: r4(colorSum / N),
    skinFrac: r4(skinN / N), skinLuma: skinN ? r4(skinLumaSum / skinN) : 0,
    skinSat: skinN ? r4(skinSatSum / skinN) : 0, skinRb: skinN ? r4(skinRbSum / skinN) : 0,
    edgeDensity: r4(edgeDensity), centroidX: r4(centroidX), centroidY: r4(centroidY), centroidOffset: r4(centroidOffset),
    quad: quad.map(r4), quadSpread: r4(quadSpread), quietCells,
    cellEdge: Array.from(cellEdge, r4), cellMean: Array.from(cellMean, r4),
    darkEdge, busyRatio: r4(busyRatio), borderEdge: r4(borderEdge), centerEdge: r4(cellEdge[4]),
    tiltDeg: r4(tiltDeg), tiltConf: r4(tiltConf), horizFrac: r4(horizFrac), horizonY: r4(horizonY), diagFrac: r4(diagFrac),
    sharpness: r4(sharpness), sharpCells: Array.from(cellSharpMean, r4),
    anisotropy: r4(anisotropy), motionDir, noise: r4(noise), flatN: r4(flatN / N),
  };
}

const signed2 = (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;

export function buildCoachFeedback(m, opts = {}) {
  const TH = COACH_THRESHOLDS;
  const edit = opts.edit || null;
  const bw = !!edit?.bw;
  const fullCrop = !edit || !edit.crop || (edit.crop.x <= 0.0005 && edit.crop.y <= 0.0005 && edit.crop.w >= 0.999 && edit.crop.h >= 0.999);
  const items = [];
  const pct = (v) => String(Math.round(v * 1000) / 10);
  const add = (id, category, kind, severity, confidence, extra = {}) => {
    const fields = extra.fields || null;
    items.push({
      id, category, kind,
      severity: r4(clamp(severity, 0, 1)), confidence: r4(clamp(confidence, 0.3, 0.95)),
      titleKey: `coach.r.${id}.title`, whatKey: `coach.r.${id}.what`, whyKey: `coach.r.${id}.why`,
      vars: extra.vars || {},
      controls: extra.controls || (fields ? Object.keys(fields) : []),
      fields,
    });
  };

  /* ---- exposure & lighting ---- */
  const brightScene = m.nearHi > 0.10 && m.mean < TH.underImprove;
  if (m.mean < TH.underImprove && m.clipHi < 0.3) {
    const kind = m.mean < TH.underIssue && !brightScene ? 'issue' : 'improve';
    const dEv = clamp(Math.round((2.2 * Math.log2(0.34 / Math.max(0.04, m.mean))) * 20) / 20, 0.15, 1.3);
    const fields = { exposure: dEv };
    if (m.clipLo > 0.04) fields.shadows = 12;
    add('underexposed', 'exposure', kind, (TH.underImprove - m.mean) / 0.14, brightScene ? 0.55 : 0.86,
      { vars: { ev: signed2(dEv) }, fields });
  }
  if (m.mean > TH.overImprove && m.clipLo < 0.2) {
    const kind = m.mean > TH.overIssue ? 'issue' : 'improve';
    const dEv = clamp(Math.round((2.2 * Math.log2(0.55 / m.mean)) * 20) / 20, -1.2, -0.15);
    const fields = { exposure: dEv };
    if (m.clipHi > 0.06) fields.highlights = -12;
    add('overexposed', 'exposure', kind, (m.mean - TH.overImprove) / 0.14, 0.85,
      { vars: { ev: signed2(dEv) }, fields });
  }
  if (m.clipHi > TH.clipHiImprove) {
    const kind = m.clipHi > TH.clipHiIssue ? 'issue' : 'improve';
    const hl = -clamp(Math.round(m.clipHi * 180) + 8, 10, 35);
    const wh = -clamp(Math.round(m.clipHi * 45), 4, 15);
    add('clippedHighlights', 'exposure', kind, clamp(m.clipHi / 0.2, 0.2, 1), 0.82,
      { vars: { pct: pct(m.clipHi) }, fields: { highlights: hl, whites: wh } });
  }
  if (m.clipLo > TH.clipLoImprove) {
    const kind = m.clipLo > TH.clipLoIssue ? 'issue' : 'improve';
    const sh = clamp(Math.round(m.clipLo * 150) + 8, 10, 30);
    const bl = clamp(Math.round(m.clipLo * 40), 3, 12);
    add('blockedShadows', 'exposure', kind, clamp(m.clipLo / 0.2, 0.2, 1), 0.8,
      { vars: { pct: pct(m.clipLo) }, fields: { shadows: sh, blacks: bl } });
  }
  if (m.std < TH.lowContrastImprove && m.dynRange < 0.55 && m.mean > TH.underIssue && m.mean < TH.overImprove) {
    const kind = m.std < TH.lowContrastIssue ? 'issue' : 'improve';
    const c = clamp(Math.round((0.13 - m.std) * 200) + 8, 10, 28);
    add('lowContrast', 'exposure', kind, (TH.lowContrastImprove - m.std) / 0.09, 0.72,
      { vars: { spread: String(Math.round(m.std * 100)) }, fields: { contrast: c } });
  }
  if (m.std > TH.harshContrast && m.nearHi > 0.12 && m.nearLo > 0.12 && (m.clipHi > 0.03 || m.clipLo > 0.03)) {
    add('harshContrast', 'exposure', 'improve', 0.5, 0.66, { fields: { highlights: -10, shadows: 10 } });
  }
  if (m.quadSpread > TH.uneven) {
    const lo = Math.round(Math.min(...m.quad) * 100), hi = Math.round(Math.max(...m.quad) * 100);
    add('unevenLight', 'exposure', 'creative', clamp(m.quadSpread / 0.4, 0.2, 1), 0.6, { vars: { lo: String(lo), hi: String(hi) } });
  }

  /* ---- colour & white balance ---- */
  const hasNeutral = m.neutralFrac > 0.04;
  if (!bw && hasNeutral && m.rb > TH.castWarm) {
    const d = -clamp(round5((m.rb / 0.35) * 100), 10, 35);
    add('warmCast', 'color', 'improve', clamp(m.rb / 0.14, 0.25, 0.9), 0.68, { fields: { temp: d } });
  } else if (!bw && hasNeutral && m.rb < -TH.castCool) {
    const d = clamp(round5((-m.rb / 0.35) * 100), 10, 35);
    add('coolCast', 'color', 'improve', clamp(-m.rb / 0.12, 0.25, 0.9), 0.68, { fields: { temp: d } });
  }
  if (!bw && hasNeutral && m.gm > TH.castGreen) {
    const d = clamp(round5((m.gm / 0.18) * 100), 8, 30);
    add('greenCast', 'color', 'improve', clamp(m.gm / 0.09, 0.25, 0.9), 0.64, { fields: { tint: d } });
  } else if (!bw && hasNeutral && m.gm < -TH.castMagenta) {
    const d = -clamp(round5((-m.gm / 0.18) * 100), 8, 30);
    add('magentaCast', 'color', 'improve', clamp(-m.gm / 0.09, 0.25, 0.9), 0.64, { fields: { tint: d } });
  }
  if (!bw && m.mean > 0.2 && m.mean <= TH.overImprove && m.satMean < TH.mutedSat && m.colorfulness < TH.mutedColor && m.clipHi < 0.15) {
    const v = clamp(Math.round((0.19 - m.satMean) * 130) + 6, 8, 24);
    add('mutedColors', 'color', 'improve', clamp((TH.mutedSat - m.satMean) / 0.12, 0.2, 0.8), 0.6, { fields: { vibrance: v } });
  }
  if (!bw && m.mean > 0.25 && (m.overSat > TH.overSat || m.satMean > TH.overSatMean)) {
    const strong = m.satMean > 0.58 || m.overSat > 0.22;
    add('oversaturated', 'color', 'improve', strong ? 0.7 : 0.45, 0.6,
      { fields: strong ? { vibrance: -12, saturation: -12 } : { vibrance: -10, saturation: -8 } });
  }
  const skinVisible = m.mean > 0.22;
  if (!bw && skinVisible && m.skinFrac >= TH.skinMin && m.skinLuma < TH.skinDark) {
    const fields = { shadows: 12 };
    if (m.skinLuma < 0.22) fields.exposure = 0.25;
    add('skinDark', 'color', 'improve', clamp((TH.skinDark - m.skinLuma) / 0.12, 0.25, 0.85), 0.62,
      { vars: { pct: String(Math.round(m.skinFrac * 100)) }, fields });
  } else if (!bw && skinVisible && m.skinFrac >= TH.skinMin && m.skinLuma > TH.skinBright) {
    add('skinBright', 'color', 'improve', clamp((m.skinLuma - TH.skinBright) / 0.12, 0.25, 0.85), 0.62,
      { vars: { pct: String(Math.round(m.skinFrac * 100)) }, fields: { highlights: -12 } });
  }
  const mixDiff = hasNeutral ? Math.abs(m.rbL - m.rbR) : 0;
  if (!bw && hasNeutral && mixDiff > 0.07) {
    add('mixedLighting', 'color', 'creative', clamp(mixDiff / 0.14, 0.2, 1), 0.55, { vars: { diff: String(Math.round(mixDiff * 100)) } });
  }

  /* ---- composition ---- */
  if (Math.abs(m.tiltDeg) >= TH.tiltMin && Math.abs(m.tiltDeg) <= TH.tiltMax && m.horizFrac >= 0.18 && m.edgeDensity > 0.012 && m.tiltConf >= 0.35) {
    // The GL renderer's `rotate` turns the opposite way to a positive tilt, so the correction carries the same sign as tiltDeg.
    const delta = Math.round(m.tiltDeg * 10) / 10;
    add('tiltedHorizon', 'composition', 'improve', clamp(Math.abs(m.tiltDeg) / 6, 0.25, 0.9), clamp(m.tiltConf, 0.45, 0.85),
      { vars: { deg: Math.abs(m.tiltDeg).toFixed(1) }, fields: { rotate: delta } });
  }
  if (fullCrop && m.quietCells >= 3 && m.centroidOffset > 0.10 && m.edgeDensity > 0.006) {
    const s = r3(clamp(2 * Math.min(m.centroidX, 1 - m.centroidX, m.centroidY, 1 - m.centroidY) + 0.06, 0.5, 0.86));
    const x = r3(clamp(m.centroidX - s / 2, 0, 1 - s));
    const y = r3(clamp(m.centroidY - s / 2, 0, 1 - s));
    add('excessSpace', 'composition', 'try', clamp(m.centroidOffset / 0.2, 0.25, 0.9), 0.5,
      { vars: { pct: String(Math.round(s * 100)), side: m.centroidX < 0.5 ? 'left' : 'right' }, fields: { crop: { x, y, w: s, h: s } } });
  }
  if (m.centroidOffset < 0.045 && m.edgeDensity > 0.015) {
    add('centeredSubject', 'composition', 'creative', clamp(1 - m.centroidOffset / 0.045, 0.2, 1), 0.5);
  }
  if (m.horizFrac >= 0.25 && m.horizonY > 0.42 && m.horizonY < 0.58 && m.edgeDensity > 0.012) {
    add('horizonCenter', 'composition', 'creative', 0.45, 0.5, { vars: { pct: String(Math.round(m.horizonY * 100)) } });
  }
  if (m.diagFrac > 0.42 && m.edgeDensity > 0.012) {
    add('strongDiagonals', 'composition', 'creative', clamp(m.diagFrac / 0.6, 0.2, 1), 0.5);
  }

  /* ---- focus & technical ---- */
  const soft = m.mean > 0.2 && m.mean < 0.92 && m.sharpness < TH.softImprove && m.edgeDensity > 0.006;
  if (soft) {
    const kind = m.sharpness < TH.softIssue ? 'issue' : 'improve';
    const amt = clamp(Math.round((1 - m.sharpness / TH.softImprove) * 26) + 16, 18, 42);
    add('softFocus', 'focus', kind, clamp((TH.softImprove - m.sharpness) / TH.softImprove, 0.25, 0.9), 0.58, { fields: { sharpAmount: amt } });
  }
  if (soft && m.anisotropy > TH.motionAniso) {
    add('motionBlur', 'focus', 'improve', 0.5, 0.5, { vars: { dirKey: m.motionDir === 'h' ? 'coach.dir.h' : 'coach.dir.v' }, fields: { sharpAmount: 14 } });
  }
  if (m.noise > TH.noise) {
    const l = clamp(Math.round(((m.noise - TH.noise) / TH.noise) * 16) + 18, 18, 36);
    add('noise', 'focus', 'improve', clamp((m.noise - TH.noise) / TH.noise, 0.25, 0.9), 0.55, { fields: { nrLuma: l, nrColor: 12 } });
  }

  /* ---- background & separation ---- */
  if (m.busyRatio > TH.busyRatio && m.edgeDensity > 0.03 && m.borderEdge > 0.025) {
    add('busyBackground', 'background', 'try', clamp((m.busyRatio - TH.busyRatio) / 0.5, 0.2, 0.85), 0.5, { fields: { vignette: 10, clarity: 6 } });
  }
  if (m.darkEdge >= 2) {
    add('darkEdge', 'background', 'creative', clamp(m.darkEdge / 4, 0.2, 1), 0.5, { vars: { n: String(m.darkEdge) } });
  }

  const KW = { issue: 0, improve: 1, try: 2, creative: 3 };
  items.sort((a, b) => (KW[a.kind] - KW[b.kind]) || (b.severity * b.confidence - a.severity * a.confidence) || a.id.localeCompare(b.id));

  const counts = { issues: 0, improves: 0, tries: 0, creative: 0, total: items.length };
  for (const it of items) {
    if (it.kind === 'issue') counts.issues++;
    else if (it.kind === 'improve') counts.improves++;
    else if (it.kind === 'try') counts.tries++;
    else counts.creative++;
  }
  let summary;
  if (!counts.total) summary = { key: 'coach.sum.clean', vars: {} };
  else if (counts.issues) summary = { key: 'coach.sum.issues', vars: { issues: counts.issues, improves: counts.improves, creative: counts.creative } };
  else if (counts.improves) summary = { key: 'coach.sum.improve', vars: { improves: counts.improves, creative: counts.creative } };
  else if (counts.tries) summary = { key: 'coach.sum.try', vars: { tries: counts.tries, creative: counts.creative } };
  else summary = { key: 'coach.sum.creative', vars: { creative: counts.creative } };

  return { v: COACH_VERSION, metrics: m, items, counts, summary };
}

export function clampCoachDelta(key, delta) {
  if (!COACH_KEYS.includes(key) || !Number.isFinite(delta)) return null;
  const lim = COACH_LIMITS[key] ?? 40;
  const d = clamp(delta, -lim, lim);
  if (Math.abs(d) < 0.005) return null;
  if (key === 'exposure') return Math.round(d * 100) / 100;
  if (key === 'rotate') return Math.round(d * 10) / 10;
  return Math.round(d);
}

/* Applies a suggestion to a copy of the edit object. Returns the list of
   parameter changes; the caller clamps with the real Develop rules. */
export function mergeCoachFields(edit, fields) {
  const changes = [];
  if (!edit || !fields || typeof fields !== 'object') return changes;
  for (const key of Object.keys(fields)) {
    const delta = fields[key];
    if (key === 'crop') {
      if (delta && [delta.x, delta.y, delta.w, delta.h].every(Number.isFinite)) {
        const from = { ...(edit.crop || { x: 0, y: 0, w: 1, h: 1 }) };
        edit.crop = { x: delta.x, y: delta.y, w: delta.w, h: delta.h };
        changes.push({ key: 'crop', from, to: { ...edit.crop } });
      }
      continue;
    }
    if (!COACH_KEYS.includes(key) || !Number.isFinite(delta)) continue;
    const from = Number.isFinite(edit[key]) ? edit[key] : 0;
    let to = from + delta;
    if (key === 'exposure') to = Math.round(to * 100) / 100;
    else if (key === 'rotate') to = Math.round(to * 10) / 10;
    else to = Math.round(to);
    if (to === from) continue;
    edit[key] = to;
    changes.push({ key, from, to });
  }
  return changes;
}

/* Validates and normalises a remote coach response. Anything malformed is
   dropped; unknown controls or deltas outside the real control ranges are
   never applied. Returns null when the payload is not coach feedback. */
export function normalizeRemoteResponse(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.items)) return null;
  const items = [];
  json.items.slice(0, 20).forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : '';
    const whatRaw = raw.explanation ?? raw.what;
    const what = typeof whatRaw === 'string' ? whatRaw.trim().slice(0, 600) : '';
    if (!title || !what) return;
    const category = COACH_CATEGORIES.includes(raw.category) ? raw.category : 'composition';
    let kind = COACH_KINDS.includes(raw.kind) ? raw.kind : 'creative';
    let fields = null;
    if (kind !== 'creative' && typeof raw.control === 'string') {
      const d = clampCoachDelta(raw.control, Number(raw.delta));
      if (d != null) fields = { [raw.control]: d };
    }
    const it = {
      id: `r${i}`, category, kind, severity: 0.5, confidence: 0.6,
      remote: true, title, what,
      why: typeof raw.why === 'string' ? raw.why.trim().slice(0, 600) : '',
      titleKey: '', whatKey: '', whyKey: '', vars: {},
      controls: fields ? Object.keys(fields) : [], fields,
    };
    if (fields && kind === 'creative') kind = 'improve';
    it.kind = kind;
    items.push(it);
  });
  const counts = { issues: 0, improves: 0, tries: 0, creative: 0, total: items.length };
  for (const it of items) {
    if (it.kind === 'issue') counts.issues++;
    else if (it.kind === 'improve') counts.improves++;
    else if (it.kind === 'try') counts.tries++;
    else counts.creative++;
  }
  return {
    items, counts,
    summary: typeof json.summary === 'string' ? json.summary.trim().slice(0, 600) : '',
  };
}
