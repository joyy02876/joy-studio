/* Diagnostics engine: pure measurement helpers for the in-app Diagnostics
   panel. Everything here is local-first: no uploads, no network, no claims
   of RAW demosaicing (RAW files are shown from their embedded preview). */
export const DIAG_SCHEMA = 1;
export const DIAG_APP_VERSION = 59;

/* Honest capability matrix. RAW files are decoded through the preview image
   embedded in the container; JOY STUDIO does not demosaic sensor data. */
export function rawCapability({ rawCount = 0, embeddedCount = 0, failedCount = 0 } = {}) {
  return {
    backend: 'embedded-preview',
    rawFiles: rawCount,
    embeddedPreviews: embeddedCount,
    failedRaw: failedCount,
    embeddedPreview: true,
    demosaic: false,
    cameraColourMatrix: false,
    highBitDepth: false,
    bundledDecoder: false,
    bitDepth: 8,
  };
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/* RGBA (8-bit) -> per-channel histograms + clipping + mean. Counts are
   fractions of total pixels so reports stay comparable across sizes. */
export function histogramFromRgba(data, width, height, bins = 32) {
  const n = Math.max(1, Math.floor(data.length / 4));
  const step = 255 / bins;
  const r = new Array(bins).fill(0);
  const g = new Array(bins).fill(0);
  const b = new Array(bins).fill(0);
  const l = new Array(bins).fill(0);
  let clippedHigh = 0;
  let clippedLow = 0;
  let sumL = 0;
  let sumR = 0, sumG = 0, sumB = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const rv = data[o], gv = data[o + 1], bv = data[o + 2];
    sumR += rv; sumG += gv; sumB += bv;
    r[Math.min(bins - 1, Math.floor(rv / step))] += 1;
    g[Math.min(bins - 1, Math.floor(gv / step))] += 1;
    b[Math.min(bins - 1, Math.floor(bv / step))] += 1;
    const lv = lumaOf(rv, gv, bv);
    sumL += lv;
    l[Math.min(bins - 1, Math.floor(lv / step))] += 1;
    if (rv >= 254 || gv >= 254 || bv >= 254) clippedHigh += 1;
    if (rv <= 1 && gv <= 1 && bv <= 1) clippedLow += 1;
  }
  const norm = (arr) => arr.map((v) => Math.round((v / n) * 1e6) / 1e6);
  return {
    bins,
    width,
    height,
    r: norm(r), g: norm(g), b: norm(b), luma: norm(l),
    clippedHigh: Math.round((clippedHigh / n) * 1e6) / 1e6,
    clippedLow: Math.round((clippedLow / n) * 1e6) / 1e6,
    meanRgb: [sumR / n, sumG / n, sumB / n].map((v) => Math.round(v * 100) / 100),
    meanLuma: Math.round((sumL / n) * 100) / 100,
  };
}

function classOf(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = lumaOf(r, g, b);
  const chroma = mx - mn;
  if (chroma <= 22 && l >= 40 && l <= 220) return 'neutral';
  if (chroma >= 110) return 'saturated';
  if (r > g && g >= b && r - b >= 25 && l >= 55 && l <= 225) return 'skin';
  return null;
}

/* Mean colour of neutral / saturated / skin-like pixels in an RGBA frame. */
export function classStats(data) {
  const n = Math.max(1, Math.floor(data.length / 4));
  const acc = { neutral: [0, 0, 0, 0], saturated: [0, 0, 0, 0], skin: [0, 0, 0, 0], all: [0, 0, 0, 0] };
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const r = data[o], g = data[o + 1], b = data[o + 2];
    acc.all[0] += r; acc.all[1] += g; acc.all[2] += b; acc.all[3] += 1;
    const k = classOf(r, g, b);
    if (!k) continue;
    acc[k][0] += r; acc[k][1] += g; acc[k][2] += b; acc[k][3] += 1;
  }
  const out = {};
  for (const k of Object.keys(acc)) {
    const [sr, sg, sb, cnt] = acc[k];
    out[k] = {
      count: cnt,
      share: Math.round((cnt / n) * 1e6) / 1e6,
      rgb: cnt ? [sr / cnt, sg / cnt, sb / cnt].map((v) => Math.round(v * 100) / 100) : null,
    };
  }
  return out;
}

export function colourDelta(a, b) {
  if (!a || !b) return null;
  const dr = b[0] - a[0], dg = b[1] - a[1], db = b[2] - a[2];
  return {
    dr: Math.round(dr * 100) / 100,
    dg: Math.round(dg * 100) / 100,
    db: Math.round(db * 100) / 100,
    dLuma: Math.round((lumaOf(b[0], b[1], b[2]) - lumaOf(a[0], a[1], a[2])) * 100) / 100,
    dE: Math.round(Math.sqrt(dr * dr + dg * dg + db * db) * 100) / 100,
  };
}

/* How the edit moved neutral, saturated and skin-like pixels. Pixels are
   classified on the before frame, then the same pixels are averaged before
   and after so the drift is not skewed by pixels changing class. */
export function patchDrift(beforeData, afterData) {
  const n = Math.min(Math.floor(beforeData.length / 4), Math.floor(afterData.length / 4));
  const acc = {};
  for (const k of ['neutral', 'saturated', 'skin', 'all']) acc[k] = { b: [0, 0, 0], a: [0, 0, 0], n: 0 };
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const r = beforeData[o], g = beforeData[o + 1], b = beforeData[o + 2];
    const k = classOf(r, g, b);
    for (const key of k ? ['all', k] : ['all']) {
      const t = acc[key];
      t.b[0] += r; t.b[1] += g; t.b[2] += b;
      t.a[0] += afterData[o]; t.a[1] += afterData[o + 1]; t.a[2] += afterData[o + 2];
      t.n += 1;
    }
  }
  const out = {};
  for (const k of Object.keys(acc)) {
    const t = acc[k];
    const mean = (arr) => (t.n ? arr.map((v) => Math.round((v / t.n) * 100) / 100) : null);
    const rgbB = mean(t.b);
    const rgbA = mean(t.a);
    out[k] = { pixels: Math.round((t.n / n) * 1e6) / 1e6, before: rgbB, after: rgbA, delta: colourDelta(rgbB, rgbA) };
  }
  return out;
}

/* Tone response of a monotonic ramp: reports whether output rises with input
   and the largest jump between adjacent samples (banding / posterisation). */
export function curveStats(points) {
  let monotonic = true;
  let maxJump = 0;
  let maxDelta = -Infinity;
  let minDelta = Infinity;
  let clipped = 0;
  for (let i = 0; i < points.length; i += 1) {
    const y = points[i].outLuma;
    if (y >= 254.5) clipped += 1;
    if (i === 0) continue;
    const dy = y - points[i - 1].outLuma;
    if (dy < -0.75) monotonic = false;
    if (dy > maxJump) maxJump = dy;
    if (dy > maxDelta) maxDelta = dy;
    if (dy < minDelta) minDelta = dy;
  }
  return {
    monotonic,
    maxJump: Math.round(maxJump * 100) / 100,
    minSlope: Math.round(minDelta * 100) / 100,
    clippedHighSamples: clipped,
    samples: points.length,
  };
}

/* Difference between two RGB renders of the same frame (e.g. GPU preview vs
   CPU export path). Values are 0..255 channel differences. */
export function previewExportDelta(dataA, dataB) {
  const n = Math.min(Math.floor(dataA.length / 4), Math.floor(dataB.length / 4));
  if (!n) return null;
  let sum = 0;
  let max = 0;
  let over2 = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    for (let c = 0; c < 3; c += 1) {
      const d = Math.abs(dataA[o + c] - dataB[o + c]);
      sum += d;
      if (d > max) max = d;
      if (d > 2) over2 += 1;
    }
  }
  const total = n * 3;
  return {
    pixels: n,
    meanAbs: Math.round((sum / total) * 1000) / 1000,
    maxAbs: max,
    over2Share: Math.round((over2 / total) * 1e6) / 1e6,
  };
}

export function buildReport(parts = {}) {
  return {
    app: 'JOY STUDIO',
    report: 'diagnostics',
    schema: DIAG_SCHEMA,
    appVersion: DIAG_APP_VERSION,
    generatedAt: new Date().toISOString(),
    ...parts,
  };
}

export function reportJSON(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function summaryLines(report) {
  const lines = [];
  const env = report.environment;
  if (env) {
    lines.push(`renderer: ${env.renderer} (webgl2 ${env.webgl2 ? 'available' : 'unavailable'})`);
    lines.push(`profile default: ${env.profileDefault} · edits legacy ${env.profileCounts?.legacy ?? 0} / studio ${env.profileCounts?.studio ?? 0}`);
  }
  const raw = report.raw;
  if (raw) {
    lines.push(`raw backend: ${raw.backend} · embedded preview only · demosaic ${raw.demosaic ? 'yes' : 'no'} · bundled decoder ${raw.bundledDecoder ? 'yes' : 'no'}`);
    lines.push(`raw files: ${raw.rawFiles} (embedded previews ${raw.embeddedPreviews}, failed ${raw.failedRaw})`);
  }
  const hist = report.histogram;
  if (hist) {
    lines.push(`before: mean ${hist.before.meanLuma} · clip hi ${(hist.before.clippedHigh * 100).toFixed(2)}% · lo ${(hist.before.clippedLow * 100).toFixed(2)}%`);
    lines.push(`after: mean ${hist.after.meanLuma} · clip hi ${(hist.after.clippedHigh * 100).toFixed(2)}% · lo ${(hist.after.clippedLow * 100).toFixed(2)}%`);
  }
  const dr = report.patches;
  if (dr) {
    for (const k of ['neutral', 'saturated', 'skin']) {
      const d = dr[k]?.delta;
      if (d) lines.push(`${k} drift: ΔR ${d.dr} ΔG ${d.dg} ΔB ${d.db} · ΔL ${d.dLuma} (${dr[k].pixels} px)`);
    }
  }
  if (report.tone) {
    lines.push(`tone response (${report.tone.profile}): ${report.tone.monotonic ? 'monotonic' : 'NON-MONOTONIC'} · max step ${report.tone.maxJump} · clipped samples ${report.tone.clippedHighSamples}/${report.tone.samples}`);
  }
  if (report.parity) {
    lines.push(`preview-vs-export (${report.parity.paths}): mean Δ ${report.parity.meanAbs} · max Δ ${report.parity.maxAbs} · >2 share ${(report.parity.over2Share * 100).toFixed(3)}%`);
  }
  if (report.note) lines.push(report.note);
  return lines;
}

/* Renders a PNG diagnostic sheet from a report (Canvas2D only). */
export function drawDiagSheet(ctx, report, W = 1280, H = 920) {
  const fg = '#e9e7e1';
  const dim = '#9a978f';
  const accent = '#e8b04a';
  const bg = '#101114';
  const panel = '#181a1f';
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;
  ctx.font = '700 30px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
  ctx.fillText('JOY STUDIO · Diagnostics', 40, 56);
  ctx.font = '400 16px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
  ctx.fillStyle = dim;
  ctx.fillText(`v${report.appVersion} · schema ${report.schema} · ${report.generatedAt || ''}`, 40, 84);

  const roundRect = (x, y, w, h, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x + 10, y);
    ctx.arcTo(x + w, y, x + w, y + h, 10);
    ctx.arcTo(x + w, y + h, x, y + h, 10);
    ctx.arcTo(x, y + h, x, y, 10);
    ctx.arcTo(x, y, x + w, y, 10);
    ctx.closePath();
    ctx.fill();
  };

  /* histograms */
  const hist = report.histogram;
  const hx = 40, hy = 110, hw = (W - 120) / 2, hh = 240;
  roundRect(hx, hy, hw, hh + 120, panel);
  roundRect(hx + hw + 40, hy, hw, hh + 120, panel);
  const drawHist = (x, y, w, h, hd, title) => {
    ctx.fillStyle = fg;
    ctx.font = '600 17px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText(title, x + 20, y + 30);
    ctx.fillStyle = dim;
    ctx.font = '400 13px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText(`mean ${hd.meanLuma} · clip hi ${(hd.clippedHigh * 100).toFixed(2)}% · lo ${(hd.clippedLow * 100).toFixed(2)}%`, x + 20, y + 52);
    const gx = x + 20, gy = y + 70, gw = w - 40, gh = h - 90;
    const peak = Math.max(1e-6, ...hd.r, ...hd.g, ...hd.b);
    const bars = (arr, color, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      const bw = gw / arr.length;
      for (let i = 0; i < arr.length; i += 1) {
        const bh = Math.pow(arr[i] / peak, 0.55) * gh;
        ctx.fillRect(gx + i * bw, gy + gh - bh, Math.max(1, bw - 1), bh);
      }
      ctx.globalAlpha = 1;
    };
    bars(hd.r, '#e5534b', 0.55);
    bars(hd.g, '#57ab5a', 0.55);
    bars(hd.b, '#539bf5', 0.55);
  };
  if (hist) {
    drawHist(hx, hy, hw, hh, hist.before, 'Histogram · Before');
    drawHist(hx + hw + 40, hy, hw, hh, hist.after, 'Histogram · After');
  } else {
    ctx.fillStyle = dim;
    ctx.font = '400 15px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText('No photo available for image diagnostics.', hx + 20, hy + 50);
  }

  /* tone curve */
  const ty = 500;
  roundRect(40, ty, 600, 380, panel);
  ctx.fillStyle = fg;
  ctx.font = '600 17px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
  ctx.fillText('Tone response', 60, ty + 30);
  if (report.tone && Array.isArray(report.tone.points)) {
    const gx = 70, gy = ty + 60, gw = 540, gh = 280;
    ctx.strokeStyle = '#2c2f36';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo(gx, gy + (gh * i) / 4);
      ctx.lineTo(gx + gw, gy + (gh * i) / 4);
      ctx.stroke();
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    report.tone.points.forEach((pt, i) => {
      const px = gx + (pt.in / 255) * gw;
      const py = gy + gh - (Math.min(255, pt.outLuma) / 255) * gh;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.fillStyle = dim;
    ctx.font = '400 13px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
    ctx.fillText(`${report.tone.profile} · ${report.tone.monotonic ? 'monotonic' : 'non-monotonic'} · max step ${report.tone.maxJump}`, 60, ty + 362);
  }

  /* drift + parity + capabilities */
  const rx = 680, rw = W - 720;
  roundRect(rx, ty, rw, 380, panel);
  ctx.fillStyle = fg;
  ctx.font = '600 17px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
  ctx.fillText('Colour & pipeline checks', rx + 20, ty + 30);
  ctx.font = '400 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  const rows = [];
  const dr = report.patches;
  if (dr) {
    for (const k of ['neutral', 'saturated', 'skin']) {
      const d = dr[k]?.delta;
      if (d) rows.push(`${k.padEnd(9)} ΔR ${String(d.dr).padStart(6)}  ΔG ${String(d.dg).padStart(6)}  ΔB ${String(d.db).padStart(6)}`);
    }
  }
  if (report.parity) rows.push(`gpu-vs-cpu  mean ${report.parity.meanAbs}  max ${report.parity.maxAbs}  >2 ${(report.parity.over2Share * 100).toFixed(2)}%`);
  if (report.environment) {
    rows.push(`renderer    ${report.environment.renderer} · webgl2 ${report.environment.webgl2 ? 'yes' : 'no'}`);
    rows.push(`profile     default ${report.environment.profileDefault} · legacy ${report.environment.profileCounts?.legacy ?? 0} / studio ${report.environment.profileCounts?.studio ?? 0}`);
  }
  if (report.raw) {
    rows.push(`raw backend ${report.raw.backend} · demosaic ${report.raw.demosaic ? 'yes' : 'no'} · wasm ${report.raw.bundledDecoder ? 'yes' : 'no'}`);
    rows.push(`raw files   ${report.raw.rawFiles} · embedded ${report.raw.embeddedPreviews} · failed ${report.raw.failedRaw}`);
  }
  let ly = ty + 64;
  for (const row of rows) {
    ctx.fillStyle = row.startsWith('raw backend') || row.startsWith('neutral') ? accent : '#d5d3cd';
    ctx.fillText(row, rx + 20, ly);
    ly += 30;
  }
  ctx.fillStyle = dim;
  ctx.font = '400 13px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
  ctx.fillText('Local-only diagnostics · no uploads · RAW shown from embedded preview', 40, H - 24);
  ctx.restore();
}
