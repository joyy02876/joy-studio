const VERT = `#version 300 es
precision highp float;
precision highp int;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_bypass;
uniform float u_profile;
uniform float u_ev, u_contrast, u_highlights, u_shadows, u_whites, u_blacks;
uniform float u_temp, u_tint, u_vibrance, u_saturation;
uniform float u_vignette, u_grain, u_bw;
uniform float u_hslHue[8], u_hslSat[8], u_hslLum[8];
uniform vec3 u_grade[4];
uniform float u_gradeBlend, u_gradeBalance;
uniform sampler2D u_curve;
uniform float u_curveOn;
uniform float u_glow, u_glowRadius, u_glowThreshold, u_glowSoft, u_glowProtect;
uniform float u_bloom, u_bloomRadius, u_bloomThreshold;
uniform float u_diffusion, u_diffusionRadius, u_diffusionSoft;
uniform float u_halation, u_halationRadius, u_halationThreshold, u_halationHue;
uniform float u_motion, u_motionAngle, u_motionLength;
uniform float u_streak, u_streakAngle, u_streakLength;
uniform float u_texture, u_clarity, u_dehaze;
uniform float u_sharp, u_sharpRadius, u_sharpDetail, u_sharpMask;
uniform float u_nrL, u_nrLDetail, u_nrLContrast, u_nrC, u_nrCDetail, u_nrCSmooth;
uniform float u_ca, u_vigCorr, u_distort;
uniform float u_rot, u_flipH, u_flipV, u_perspV, u_perspH;

/* Array constructors such as float[4](a,b,c,d) crash the GLSL compiler on a
   number of Android GPUs (ANGLE reports "s0032: no default precision defined
   for variable 'float(4)'" against the generated temporary). Keep every array
   written element-wise or, better, avoid arrays entirely. */
float hueCenter(int i) {
  if (i == 1) return 0.0833;
  if (i == 2) return 0.1667;
  if (i == 3) return 0.3333;
  if (i == 4) return 0.5;
  if (i == 5) return 0.6667;
  if (i == 6) return 0.75;
  if (i == 7) return 0.8333;
  return 0.0;
}

vec3 toLinear(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
vec3 toSrgb(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
vec3 srgb2lin59(vec3 c) {
  vec3 cc = max(c, 0.0);
  vec3 lo = cc / 12.92;
  vec3 hi = pow((cc + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, step(cc, vec3(0.04045)));
}
vec3 lin2srgb59(vec3 c) {
  vec3 cc = max(c, 0.0);
  vec3 lo = cc * 12.92;
  vec3 hi = 1.055 * pow(cc, vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, step(cc, vec3(0.0031308)));
}
vec3 shoulder59(vec3 l) {
  float sh = 0.72;
  vec3 over = max(l - vec3(sh), 0.0);
  return min(l, vec3(sh)) + (1.0 - sh) * (1.0 - exp(-over / (1.0 - sh)));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  float h = 0.0;
  float s = 0.0;
  if (d > 1e-5) {
    s = l > 0.5 ? d / max(2.0 - mx - mn, 1e-5) : d / max(mx + mn, 1e-5);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}

float hue2rgb(float p, float q, float t) {
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  float h = hsl.x, s = hsl.y, l = hsl.z;
  if (s < 1e-4) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(hue2rgb(p, q, h + 1.0 / 3.0), hue2rgb(p, q, h), hue2rgb(p, q, h - 1.0 / 3.0));
}

float softHueWeight(float h, float center) {
  float d = abs(h - center);
  d = min(d, 1.0 - d);
  return exp(-pow(d / 0.065, 2.0));
}

vec3 applyMixer(vec3 cin) {
  vec3 hsl = rgb2hsl(clamp(cin, 0.0, 1.0));
  if (hsl.y < 0.015) return cin;
  float hs = 0.0, sa = 0.0, lu = 0.0, ws = 0.0;
  for (int i = 0; i < 8; i++) {
    float w = softHueWeight(hsl.x, hueCenter(i));
    w *= smoothstep(0.01, 0.08, hsl.y);
    hs += w * u_hslHue[i];
    sa += w * u_hslSat[i];
    lu += w * u_hslLum[i];
    ws += w;
  }
  if (ws < 1e-4) return cin;
  hs /= ws; sa /= ws; lu /= ws;
  hsl.x = fract(hsl.x + hs * 0.12);
  hsl.y = clamp(hsl.y * (1.0 + sa * 0.9) + sa * 0.1, 0.0, 1.0);
  hsl.z = clamp(hsl.z + lu * 0.22, 0.0, 1.0);
  return hsl2rgb(hsl);
}

void gradeAccum(int i, float w, inout vec3 tint, inout float amt, inout float lumShift) {
  float s = u_grade[i].y * w;
  tint += hsl2rgb(vec3(u_grade[i].x, 1.0, 0.5)) * s;
  amt += s;
  lumShift += u_grade[i].z * w;
}

vec3 applyGrading(vec3 cin) {
  float l = clamp(luma(cin), 0.0, 1.0);
  float lb = clamp(l + u_gradeBalance * 0.25, 0.0, 1.0);
  float sh = 1.0 - smoothstep(0.0, 0.55, lb);
  float hi = smoothstep(0.45, 1.0, lb);
  float mid = exp(-pow((lb - 0.5) / 0.28, 2.0));
  vec3 tint = vec3(0.0);
  float amt = 0.0;
  float lumShift = 0.0;
  gradeAccum(0, sh, tint, amt, lumShift);
  gradeAccum(1, mid, tint, amt, lumShift);
  gradeAccum(2, hi, tint, amt, lumShift);
  gradeAccum(3, 1.0, tint, amt, lumShift);
  if (amt > 1e-4) {
    vec3 tc = tint / amt;
    float strength = clamp(amt, 0.0, 1.0) * 0.35 * (0.25 + 0.75 * u_gradeBlend);
    cin += (tc - vec3(luma(tc))) * strength;
  }
  cin += lumShift * 0.12;
  return cin;
}

vec3 applyCurve(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  float r = texture(u_curve, vec2((c.r * 255.0 + 0.5) / 256.0, 0.5)).r;
  float g = texture(u_curve, vec2((c.g * 255.0 + 0.5) / 256.0, 0.5)).g;
  float b = texture(u_curve, vec2((c.b * 255.0 + 0.5) / 256.0, 0.5)).b;
  return vec3(r, g, b);
}

/* ---- crop-free geometry (rotation / flips / perspective / distortion) ---- */
vec2 warpUV(vec2 uv) {
  vec2 p = uv - 0.5;
  if (u_flipH > 0.5) p.x = -p.x;
  if (u_flipV > 0.5) p.y = -p.y;
  float asp = u_res.x / max(u_res.y, 1.0);
  vec2 pa = p * vec2(asp, 1.0);
  float a = radians(u_rot);
  float cs = cos(a), sn = sin(a);
  pa = vec2(cs * pa.x - sn * pa.y, sn * pa.x + cs * pa.y);
  p = pa / vec2(asp, 1.0);
  p.x *= 1.0 + u_perspV * p.y * 1.6;
  p.y *= 1.0 + u_perspH * p.x * 1.6;
  float r2 = dot(p, p);
  p *= 1.0 + u_distort * 0.6 * r2;
  return p + 0.5;
}

vec3 tapUV(vec2 uv) { return texture(u_tex, clamp(uv, vec2(0.0005), vec2(0.9995))).rgb; }

/* 5x5 box blur at a pixel radius; every creative effect samples the source. */
vec3 blurBox(vec2 uv, float radPx) {
  if (radPx < 0.75) return tapUV(uv);
  vec3 acc = vec3(0.0);
  float stepPx = radPx * 0.5;
  for (int i = -2; i <= 2; i++) {
    for (int j = -2; j <= 2; j++) {
      acc += tapUV(uv + vec2(float(i), float(j)) * stepPx / u_res);
    }
  }
  return acc / 25.0;
}

vec3 blurHi(vec2 uv, float radPx, float thr) {
  vec3 acc = vec3(0.0);
  float stepPx = max(radPx, 1.0) * 0.5;
  for (int i = -2; i <= 2; i++) {
    for (int j = -2; j <= 2; j++) {
      vec3 t = tapUV(uv + vec2(float(i), float(j)) * stepPx / u_res);
      acc += max(t - thr, 0.0);
    }
  }
  return acc / 25.0;
}

vec3 dirBlur(vec2 uv, float angDeg, float lenPx, float thr) {
  float a = radians(angDeg);
  vec2 dir = vec2(cos(a), sin(a)) * max(lenPx, 0.5) / u_res;
  vec3 acc = vec3(0.0);
  float ws = 0.0;
  for (int i = -4; i <= 4; i++) {
    float w = 1.0 - abs(float(i)) / 5.0;
    vec3 t = tapUV(uv + dir * (float(i) * 0.25));
    if (thr > 0.0) t = max(t - thr, 0.0);
    acc += t * w;
    ws += w;
  }
  return acc / ws;
}

vec3 hueTint(float h) { return hsl2rgb(vec3(fract(h), 0.85, 0.55)); }

void main() {
  if (u_bypass > 0.5) { outColor = vec4(tapUV(v_uv), 1.0); return; }
  vec2 uv = warpUV(v_uv);
  bool inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
  vec3 c0 = inside ? tapUV(uv) : vec3(0.0);
  if (inside && u_ca > 0.001) {
    vec2 d = uv - 0.5;
    float k = u_ca * 0.0025;
    c0.r = tapUV(clamp(0.5 + d * (1.0 - k), vec2(0.0005), vec2(0.9995))).r;
    c0.b = tapUV(clamp(0.5 + d * (1.0 + k), vec2(0.0005), vec2(0.9995))).b;
  }
  vec3 c = c0;

  vec3 l;
  if (u_profile > 0.5) {
    l = srgb2lin59(c);
    l.r *= 1.0 + 0.35 * u_temp;
    l.b *= 1.0 - 0.35 * u_temp;
    l.g *= 1.0 - 0.12 * u_tint;
    l.r *= 1.0 + 0.06 * u_tint;
    l.b *= 1.0 + 0.06 * u_tint;
    l *= pow(2.0, u_ev);
    c = lin2srgb59(shoulder59(l));
  } else {
    l = toLinear(c);
    l.r *= 1.0 + 0.35 * u_temp;
    l.b *= 1.0 - 0.35 * u_temp;
    l.g *= 1.0 - 0.12 * u_tint;
    l.r *= 1.0 + 0.06 * u_tint;
    l.b *= 1.0 + 0.06 * u_tint;
    l *= pow(2.0, u_ev);
    c = toSrgb(l);
  }

  c += u_shadows * 0.45 * pow(1.0 - clamp(c, 0.0, 1.0), vec3(2.0));
  c += u_highlights * 0.45 * pow(clamp(c, 0.0, 1.0), vec3(2.0));
  c += u_whites * 0.35 * smoothstep(0.55, 1.0, clamp(c, 0.0, 1.0));
  c += u_blacks * 0.35 * (1.0 - smoothstep(0.0, 0.55, clamp(c, 0.0, 1.0)));
  c = (c - 0.5) * (1.0 + u_contrast * 1.2) + 0.5;

  float g = luma(c);
  vec3 chroma = c - g;
  float cmax = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float vib = 1.0 + u_vibrance * 1.2 * (1.0 - clamp(cmax, 0.0, 1.0));
  c = g + chroma * vib;
  c = g + (c - g) * (1.0 + u_saturation);

  if (u_bw > 0.5) c = vec3(luma(c));
  else c = applyMixer(c);
  c = applyGrading(c);
  if (u_curveOn > 0.5) c = applyCurve(c);

  /* ---- detail ---- */
  if (u_sharp > 0.001) {
    float rad = clamp(max(u_res.y * 0.0009 * (0.5 + u_sharpRadius * 0.35), 1.25), 1.25, 40.0);
    vec3 hp = c0 - blurBox(uv, rad);
    float edge = smoothstep(0.02, 0.18, abs(luma(hp)));
    float mask = mix(1.0, edge, u_sharpMask);
    c += hp * u_sharp * (0.6 + 0.9 * u_sharpDetail) * mask * 2.2;
  }
  if (u_nrL > 0.001) {
    float rad = clamp(u_res.y * 0.0012 * (0.5 + u_nrLDetail), 0.6, 40.0);
    vec3 bl = blurBox(uv, rad);
    float lc = luma(c);
    float lb = luma(bl);
    float edge = smoothstep(0.05, 0.25, abs(lc - lb)) * (1.0 - u_nrLContrast);
    c += (lb - lc) * u_nrL * 0.7 * (1.0 - edge);
  }
  if (u_nrC > 0.001) {
    float rad = clamp(u_res.y * 0.0016 * (0.5 + u_nrCDetail), 0.8, 60.0);
    vec3 bl = blurBox(uv, rad);
    vec3 chroma2 = (bl - luma(bl)) * (1.0 - u_nrCSmooth * 0.5);
    c = mix(c, vec3(luma(c)) + chroma2, u_nrC * 0.65);
  }

  /* ---- creative effects ---- */
  if (u_texture != 0.0) {
    vec3 hp = c0 - blurBox(uv, u_res.y * 0.0012);
    c += hp * u_texture * 1.2;
  }
  if (u_clarity != 0.0) {
    vec3 hp = c0 - blurBox(uv, u_res.y * 0.02);
    float w = 4.0 * clamp(luma(c), 0.0, 1.0) * (1.0 - clamp(luma(c), 0.0, 1.0));
    c += hp * u_clarity * 1.6 * w;
  }
  if (u_dehaze > 0.0) {
    float k = u_dehaze * 0.35;
    c = (c - vec3(k * 0.4)) / max(1.0 - k * 0.55, 0.2);
    c = luma(c) + (c - luma(c)) * (1.0 + u_dehaze * 0.35);
  } else if (u_dehaze < 0.0) {
    c = mix(c, vec3(0.55, 0.57, 0.60), -u_dehaze * 0.35);
  }
  if (u_glow > 0.001) {
    float rad = clamp(u_res.y * 0.0018 * (u_glowRadius * 0.5 + 8.0), 1.0, u_res.y * 0.3);
    vec3 gb = blurHi(uv, rad, u_glowThreshold);
    float prot = 1.0 - u_glowProtect * smoothstep(0.6, 1.0, luma(c));
    c += gb * u_glow * (0.5 + u_glowSoft) * 1.15 * prot;
  }
  if (u_bloom > 0.001) {
    float rad = clamp(u_res.y * 0.0012 * (u_bloomRadius * 0.5 + 6.0), 1.0, u_res.y * 0.2);
    vec3 gb = blurHi(uv, rad, u_bloomThreshold);
    c += gb * u_bloom * 1.7;
  }
  if (u_diffusion > 0.001) {
    float rad = clamp(u_res.y * 0.0016 * (u_diffusionRadius * 0.5 + 10.0), 1.0, u_res.y * 0.3);
    vec3 bl = blurBox(uv, rad);
    float d = u_diffusion * (0.5 + u_diffusionSoft * 0.5) * 0.6;
    c = c * (1.0 - d) + bl * d;
  }
  if (u_halation > 0.001) {
    float rad = clamp(u_res.y * 0.0014 * (u_halationRadius * 0.5 + 8.0), 1.0, u_res.y * 0.25);
    vec3 gb = blurHi(uv, rad, u_halationThreshold);
    c += gb * hueTint(u_halationHue) * u_halation * 1.5;
  }
  if (u_motion > 0.001) {
    vec3 mb = dirBlur(uv, u_motionAngle, u_res.y * 0.0009 * u_motionLength, 0.0);
    c = mix(c, mb, u_motion * 0.7);
  }
  if (u_streak > 0.001) {
    vec3 sb = dirBlur(uv, u_streakAngle, u_res.y * 0.0012 * u_streakLength, 0.75);
    c += sb * u_streak * 1.6;
  }

  vec2 d = v_uv - 0.5;
  d.x *= u_res.x / u_res.y;
  float dist = length(d) / 0.7071;
  c *= 1.0 - u_vignette * smoothstep(0.35, 1.0, dist) * 0.9;
  c *= 1.0 + u_vigCorr * smoothstep(0.25, 1.0, dist) * 0.6;

  if (u_grain > 0.001) {
    c += (hash(v_uv * u_res + 17.0) - 0.5) * u_grain * 0.18;
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const UNIFORMS = [
  'u_ev', 'u_contrast', 'u_highlights', 'u_shadows', 'u_whites', 'u_blacks',
  'u_temp', 'u_tint', 'u_vibrance', 'u_saturation', 'u_vignette', 'u_grain',
  'u_bw', 'u_bypass', 'u_profile', 'u_res', 'u_tex',
  'u_hslHue', 'u_hslSat', 'u_hslLum', 'u_grade', 'u_gradeBlend', 'u_gradeBalance',
  'u_curve', 'u_curveOn',
  'u_glow', 'u_glowRadius', 'u_glowThreshold', 'u_glowSoft', 'u_glowProtect',
  'u_bloom', 'u_bloomRadius', 'u_bloomThreshold',
  'u_diffusion', 'u_diffusionRadius', 'u_diffusionSoft',
  'u_halation', 'u_halationRadius', 'u_halationThreshold', 'u_halationHue',
  'u_motion', 'u_motionAngle', 'u_motionLength',
  'u_streak', 'u_streakAngle', 'u_streakLength',
  'u_texture', 'u_clarity', 'u_dehaze',
  'u_sharp', 'u_sharpRadius', 'u_sharpDetail', 'u_sharpMask',
  'u_nrL', 'u_nrLDetail', 'u_nrLContrast', 'u_nrC', 'u_nrCDetail', 'u_nrCSmooth',
  'u_ca', 'u_vigCorr', 'u_distort',
  'u_rot', 'u_flipH', 'u_flipV', 'u_perspV', 'u_perspH',
];

const ZERO8 = new Float32Array(8);
const ZERO12 = new Float32Array(12);
const DEFAULT_GRADE = new Float32Array([
  0, 0, 0,
  0, 0, 0,
  0, 0, 0,
  0, 0, 0,
]);

function compile(gl, type, src, stage) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = (gl.getShaderInfoLog(sh) || '').trim();
    gl.deleteShader(sh);
    const m = /(?:\bERROR:\s*)?0:(\d+):/i.exec(log);
    const err = new Error(`Shader compile failed (${stage}): ${log || 'unknown error'}`);
    err.kind = 'shader-compile';
    err.shader = { stage, log, line: m ? +m[1] : 0, source: src };
    throw err;
  }
  return sh;
}

export const SHADERS = { vert: VERT, frag: FRAG };

export function shaderExcerpt(src, line, radius = 6) {
  const lines = String(src || '').split('\n');
  if (!lines.length) return '';
  const l = Math.max(1, Math.min(line || 1, lines.length));
  const from = Math.max(1, l - radius);
  const to = Math.min(lines.length, l + radius);
  const out = [];
  for (let i = from; i <= to; i++) {
    out.push(`${i === l ? '>' : ' '} ${String(i).padStart(4)} | ${lines[i - 1]}`);
  }
  return out.join('\n');
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = 'gl';
    this.lost = false;
    this.onLost = null;
    this.onRestored = null;
    this.texture = null;
    this.params = null;
    this.bypass = false;
    this._img = null;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.onLost?.();
    }, false);
    canvas.addEventListener('webglcontextrestored', () => {
      try {
        this.initGL();
        this.lost = false;
        if (this._img) this.setImage(this._img);
        this.onRestored?.();
      } catch (err) {
        this.onRestored?.(err);
      }
    }, false);
    this.initGL();
  }

  initGL() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      const err = new Error('WebGL2 is not available in this browser.');
      err.kind = 'webgl2-missing';
      throw err;
    }
    this.gl = gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.info = {
      version: String(gl.getParameter(gl.VERSION) || ''),
      vendor: String((dbg && gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) || ''),
      renderer: String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || ''),
    };

    let prog;
    try {
      const vs = compile(gl, gl.VERTEX_SHADER, VERT, 'vertex');
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG, 'fragment');
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const err = new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`);
        err.kind = 'shader-link';
        throw err;
      }
    } catch (err) {
      err.glinfo = this.info;
      throw err;
    }
    this.program = prog;
    gl.useProgram(prog);

    this.u = {};
    for (const name of UNIFORMS) this.u[name] = gl.getUniformLocation(prog, name);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1, 1, 1,
    ]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.texture = null;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

    const identity = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      identity[i * 4] = i;
      identity[i * 4 + 1] = i;
      identity[i * 4 + 2] = i;
      identity[i * 4 + 3] = 255;
    }
    this.curveTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, identity);
  }

  setImage(img) {
    this._img = img;
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.texture = tex;
    this.imageWidth = img.width;
    this.imageHeight = img.height;
  }

  setParams(p) { this.params = p; }
  setBypass(v) { this.bypass = !!v; }

  resize(width, height) {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  render() {
    const gl = this.gl;
    if (this.lost || !this.texture || !this.params) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.u.u_tex, 0);

    const p = this.params;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    if (p.curveLut) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, p.curveLut);
    }
    gl.uniform1i(this.u.u_curve, 1);
    gl.uniform1f(this.u.u_curveOn, p.curveLut ? 1 : 0);
    gl.uniform2f(this.u.u_res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.u_bypass, this.bypass ? 1 : 0);
    gl.uniform1f(this.u.u_profile, p.profile59 ? 1 : 0);
    gl.uniform1f(this.u.u_ev, p.ev || 0);
    gl.uniform1f(this.u.u_contrast, p.contrast || 0);
    gl.uniform1f(this.u.u_highlights, p.highlights || 0);
    gl.uniform1f(this.u.u_shadows, p.shadows || 0);
    gl.uniform1f(this.u.u_whites, p.whites || 0);
    gl.uniform1f(this.u.u_blacks, p.blacks || 0);
    gl.uniform1f(this.u.u_temp, p.temp || 0);
    gl.uniform1f(this.u.u_tint, p.tint || 0);
    gl.uniform1f(this.u.u_vibrance, p.vibrance || 0);
    gl.uniform1f(this.u.u_saturation, p.saturation || 0);
    gl.uniform1f(this.u.u_vignette, p.vignette || 0);
    gl.uniform1f(this.u.u_grain, p.grain || 0);
    gl.uniform1f(this.u.u_bw, p.bw ? 1 : 0);
    gl.uniform1fv(this.u.u_hslHue, p.hslHue || ZERO8);
    gl.uniform1fv(this.u.u_hslSat, p.hslSat || ZERO8);
    gl.uniform1fv(this.u.u_hslLum, p.hslLum || ZERO8);
    gl.uniform3fv(this.u.u_grade, p.grade || DEFAULT_GRADE);
    gl.uniform1f(this.u.u_gradeBlend, p.gradeBlend ?? 0.5);
    gl.uniform1f(this.u.u_gradeBalance, p.gradeBalance || 0);
    gl.uniform1f(this.u.u_glow, p.glow || 0);
    gl.uniform1f(this.u.u_glowRadius, p.glowRadius ?? 30);
    gl.uniform1f(this.u.u_glowThreshold, p.glowThreshold ?? 0.6);
    gl.uniform1f(this.u.u_glowSoft, p.glowSoft ?? 0.5);
    gl.uniform1f(this.u.u_glowProtect, p.glowProtect ?? 0.3);
    gl.uniform1f(this.u.u_bloom, p.bloom || 0);
    gl.uniform1f(this.u.u_bloomRadius, p.bloomRadius ?? 25);
    gl.uniform1f(this.u.u_bloomThreshold, p.bloomThreshold ?? 0.72);
    gl.uniform1f(this.u.u_diffusion, p.diffusion || 0);
    gl.uniform1f(this.u.u_diffusionRadius, p.diffusionRadius ?? 40);
    gl.uniform1f(this.u.u_diffusionSoft, p.diffusionSoft ?? 0.5);
    gl.uniform1f(this.u.u_halation, p.halation || 0);
    gl.uniform1f(this.u.u_halationRadius, p.halationRadius ?? 30);
    gl.uniform1f(this.u.u_halationThreshold, p.halationThreshold ?? 0.65);
    gl.uniform1f(this.u.u_halationHue, p.halationHue ?? 0.06);
    gl.uniform1f(this.u.u_motion, p.motion || 0);
    gl.uniform1f(this.u.u_motionAngle, p.motionAngle || 0);
    gl.uniform1f(this.u.u_motionLength, p.motionLength ?? 20);
    gl.uniform1f(this.u.u_streak, p.streak || 0);
    gl.uniform1f(this.u.u_streakAngle, p.streakAngle || 0);
    gl.uniform1f(this.u.u_streakLength, p.streakLength ?? 40);
    gl.uniform1f(this.u.u_texture, p.texture || 0);
    gl.uniform1f(this.u.u_clarity, p.clarity || 0);
    gl.uniform1f(this.u.u_dehaze, p.dehaze || 0);
    gl.uniform1f(this.u.u_sharp, p.sharp || 0);
    gl.uniform1f(this.u.u_sharpRadius, p.sharpRadius ?? 1);
    gl.uniform1f(this.u.u_sharpDetail, p.sharpDetail ?? 0.25);
    gl.uniform1f(this.u.u_sharpMask, p.sharpMask || 0);
    gl.uniform1f(this.u.u_nrL, p.nrL || 0);
    gl.uniform1f(this.u.u_nrLDetail, p.nrLDetail ?? 0.5);
    gl.uniform1f(this.u.u_nrLContrast, p.nrLContrast || 0);
    gl.uniform1f(this.u.u_nrC, p.nrC || 0);
    gl.uniform1f(this.u.u_nrCDetail, p.nrCDetail ?? 0.5);
    gl.uniform1f(this.u.u_nrCSmooth, p.nrCSmooth ?? 0.5);
    gl.uniform1f(this.u.u_ca, p.ca || 0);
    gl.uniform1f(this.u.u_vigCorr, p.vigCorr || 0);
    gl.uniform1f(this.u.u_distort, p.distort || 0);
    gl.uniform1f(this.u.u_rot, p.rot || 0);
    gl.uniform1f(this.u.u_flipH, p.flipH || 0);
    gl.uniform1f(this.u.u_flipV, p.flipV || 0);
    gl.uniform1f(this.u.u_perspV, p.perspV || 0);
    gl.uniform1f(this.u.u_perspH, p.perspH || 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  static renderTo(img, params, width, height, bypass = false) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const r = new Renderer(canvas);
    r.setImage(img);
    r.setParams(params);
    r.setBypass(bypass);
    r.render();
    return canvas;
  }
}

/* ------------------------------------------------------- CPU fallback ---- */
/* Mirrors the fragment shader for devices where WebGL2 is missing or the
   GPU cannot compile it. Slower and capped at preview resolution; the app
   labels it "compatibility preview" so it is never mistaken for the GPU path. */
const HUE_CENTERS = [0, 0.0833, 0.1667, 0.3333, 0.5, 0.6667, 0.75, 0.8333];

function fract(x) { return x - Math.floor(x); }
function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function luminance(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

function hue2rgb(p, q, t) {
  t = fract(t);
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 0.5) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h, s, l, out) {
  if (s < 1e-4) { out[0] = out[1] = out[2] = l; return out; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  out[0] = hue2rgb(p, q, h + 1 / 3);
  out[1] = hue2rgb(p, q, h);
  out[2] = hue2rgb(p, q, h - 1 / 3);
  return out;
}

function softHueWeight(h, c) {
  let d = Math.abs(h - c);
  d = Math.min(d, 1 - d);
  return Math.exp(-Math.pow(d / 0.065, 2));
}

function shaderHash(x, y) {
  let px = fract(x * 123.34);
  let py = fract(y * 456.21);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  return fract(px * py);
}

function lutSample(lut, ch, v) {
  const x = clamp01(v) * 255;
  const i = Math.floor(x);
  const f = x - i;
  const i1 = Math.min(255, i + 1);
  const a = lut[i * 4 + ch];
  const b = lut[i1 * 4 + ch];
  return (a + (b - a) * f) / 255;
}

function makeBlur(src, w, h, radPx, thr) {
  const f = Math.max(1, Math.min(6, Math.round(Math.min(w, h) / 220)));
  const bw = Math.max(1, Math.ceil(w / f));
  const bh = Math.max(1, Math.ceil(h / f));
  const small = new Float32Array(bw * bh * 3);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let sr = 0, sg = 0, sb = 0, n = 0;
      const y1 = Math.min(h, by * f + f);
      const x1 = Math.min(w, bx * f + f);
      for (let y = by * f; y < y1; y++) {
        for (let x = bx * f; x < x1; x++) {
          const i = (y * w + x) * 4;
          sr += src[i]; sg += src[i + 1]; sb += src[i + 2]; n++;
        }
      }
      if (!n) n = 1;
      const o = (by * bw + bx) * 3;
      small[o] = Math.max(sr / n - (thr || 0) * 255, 0);
      small[o + 1] = Math.max(sg / n - (thr || 0) * 255, 0);
      small[o + 2] = Math.max(sb / n - (thr || 0) * 255, 0);
    }
  }
  const rad = Math.max(1, Math.round(radPx / f));
  const tmp = new Float32Array(bw * bh * 3);
  const out = new Float32Array(bw * bh * 3);
  const pre = new Float32Array(Math.max(bw, bh) + 1);
  for (let y = 0; y < bh; y++) {
    for (let c = 0; c < 3; c++) {
      for (let x = 0; x < bw; x++) pre[x + 1] = pre[x] + small[(y * bw + x) * 3 + c];
      for (let x = 0; x < bw; x++) {
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(bw, x + rad + 1);
        tmp[(y * bw + x) * 3 + c] = (pre[x1] - pre[x0]) / (x1 - x0);
      }
      pre.fill(0, 0, bw + 1);
    }
  }
  for (let x = 0; x < bw; x++) {
    for (let c = 0; c < 3; c++) {
      for (let y = 0; y < bh; y++) pre[y + 1] = pre[y] + tmp[(y * bw + x) * 3 + c];
      for (let y = 0; y < bh; y++) {
        const y0 = Math.max(0, y - rad);
        const y1 = Math.min(bh, y + rad + 1);
        out[(y * bw + x) * 3 + c] = (pre[y1] - pre[y0]) / (y1 - y0);
      }
      pre.fill(0, 0, bh + 1);
    }
  }
  return { buf: out, bw, bh };
}

function sampleBlur(b, u, v) {
  const x = clamp01(u) * (b.bw - 1);
  const y = clamp01(v) * (b.bh - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(b.bw - 1, x0 + 1), y1 = Math.min(b.bh - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const a = b.buf[(y0 * b.bw + x0) * 3 + c];
    const bb = b.buf[(y0 * b.bw + x1) * 3 + c];
    const cc = b.buf[(y1 * b.bw + x0) * 3 + c];
    const dd = b.buf[(y1 * b.bw + x1) * 3 + c];
    out[c] = (a + (bb - a) * fx) * (1 - fy) + (cc + (dd - cc) * fx) * fy;
  }
  return out;
}

function sampleSrc(src, w, h, u, v, out) {
  const x = clamp01(u) * (w - 1);
  const y = clamp01(v) * (h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  for (let c = 0; c < 3; c++) {
    const a = src[(y0 * w + x0) * 4 + c];
    const bb = src[(y0 * w + x1) * 4 + c];
    const cc = src[(y1 * w + x0) * 4 + c];
    const dd = src[(y1 * w + x1) * 4 + c];
    out[c] = ((a + (bb - a) * fx) * (1 - fy) + (cc + (dd - cc) * fx) * fy) / 255;
  }
  return out;
}

function warpPoint(u, v, p, aspect) {
  let px = u - 0.5;
  let py = v - 0.5;
  if (p.flipH) px = -px;
  if (p.flipV) py = -py;
  let ax = px * aspect;
  let ay = py;
  const a = (p.rot || 0) * Math.PI / 180;
  const cs = Math.cos(a), sn = Math.sin(a);
  const rx = cs * ax - sn * ay;
  const ry = sn * ax + cs * ay;
  px = rx / aspect;
  py = ry;
  px *= 1 + (p.perspV || 0) * py * 1.6;
  py *= 1 + (p.perspH || 0) * px * 1.6;
  const r2 = px * px + py * py;
  const k = 1 + (p.distort || 0) * 0.6 * r2;
  return [px * k + 0.5, py * k + 0.5];
}

function applyPipeline(data, width, height, p, bypass, lut, y0 = 0, y1 = height) {
  const ev = p.ev || 0;
  const temp = p.temp || 0;
  const tint = p.tint || 0;
  const contrast = p.contrast || 0;
  const highlights = p.highlights || 0;
  const shadows = p.shadows || 0;
  const whites = p.whites || 0;
  const blacks = p.blacks || 0;
  const vibrance = p.vibrance || 0;
  const saturation = p.saturation || 0;
  const vignette = p.vignette || 0;
  const grain = p.grain || 0;
  const bw = !!p.bw;
  const hslHue = p.hslHue || ZERO8;
  const hslSat = p.hslSat || ZERO8;
  const hslLum = p.hslLum || ZERO8;
  const grade = p.grade || DEFAULT_GRADE;
  const gradeBlend = p.gradeBlend ?? 0.5;
  const gradeBalance = p.gradeBalance || 0;
  const evGain = Math.pow(2, ev);
  const ca = p.ca || 0;
  const geometry = !bypass && !!(p.rot || p.flipH || p.flipV || p.perspV || p.perspH || p.distort);
  const fxOn = !!(p.glow || p.bloom || p.diffusion || p.halation || p.texture || p.clarity ||
    p.dehaze || p.motion || p.streak || p.sharp || p.nrL || p.nrC);
  const sampling = !bypass && (geometry || ca > 0 || fxOn);
  const src = sampling ? data.slice() : data;
  const out = sampling ? new Uint8ClampedArray(data.length) : data;
  const aspect = width / Math.max(height, 1);
  const blurCache = new Map();
  const blurAt = (radPx, thr = 0) => {
    const key = `${Math.round(radPx)}:${Math.round(thr * 255)}`;
    let b = blurCache.get(key);
    if (!b) { b = makeBlur(src, width, height, radPx, thr); blurCache.set(key, b); }
    return b;
  };
  const W = [0, 0, 0, 1];
  const rgb = [0, 0, 0];
  const base = [0, 0, 0];
  const vigCorr = p.vigCorr || 0;

  for (let y = y0; y < y1; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const u = (x + 0.5) / width;
      let su = u, sv = v;
      let br, bg, bb;
      if (geometry) {
        const wpt = warpPoint(u, v, p, aspect);
        su = wpt[0]; sv = wpt[1];
        if (su < 0 || su > 1 || sv < 0 || sv > 1) { br = bg = bb = 0; }
        else {
          sampleSrc(src, width, height, su, sv, base);
          br = base[0]; bg = base[1]; bb = base[2];
        }
      } else {
        br = src[i] / 255; bg = src[i + 1] / 255; bb = src[i + 2] / 255;
      }
      if (!bypass && ca > 0 && (su >= 0 && su <= 1 && sv >= 0 && sv <= 1)) {
        const kk = ca * 0.0025;
        const dx = su - 0.5, dy = sv - 0.5;
        sampleSrc(src, width, height, 0.5 + dx * (1 - kk), 0.5 + dy * (1 - kk), base);
        br = base[0];
        sampleSrc(src, width, height, 0.5 + dx * (1 + kk), 0.5 + dy * (1 + kk), base);
        bb = base[2];
      }
      let r = br, g = bg, b = bb;
      if (!bypass) {
        const studio = !!p.profile59;
        let lr, lg, lbB;
        if (studio) {
          lr = r <= 0.04045 ? r / 12.92 : Math.pow((r + 0.055) / 1.055, 2.4);
          lg = g <= 0.04045 ? g / 12.92 : Math.pow((g + 0.055) / 1.055, 2.4);
          lbB = b <= 0.04045 ? b / 12.92 : Math.pow((b + 0.055) / 1.055, 2.4);
        } else {
          lr = Math.pow(Math.max(r, 0), 2.2);
          lg = Math.pow(Math.max(g, 0), 2.2);
          lbB = Math.pow(Math.max(b, 0), 2.2);
        }
        lr *= 1 + 0.35 * temp;
        lbB *= 1 - 0.35 * temp;
        lg *= 1 - 0.12 * tint;
        lr *= 1 + 0.06 * tint;
        lbB *= 1 + 0.06 * tint;
        lr *= evGain;
        lg *= evGain;
        lbB *= evGain;
        if (studio) {
          const sh = 0.72, span = 1 - sh;
          lr = Math.min(lr, sh) + span * (1 - Math.exp(-Math.max(lr - sh, 0) / span));
          lg = Math.min(lg, sh) + span * (1 - Math.exp(-Math.max(lg - sh, 0) / span));
          lbB = Math.min(lbB, sh) + span * (1 - Math.exp(-Math.max(lbB - sh, 0) / span));
          lr = Math.max(lr, 0);
          lg = Math.max(lg, 0);
          lbB = Math.max(lbB, 0);
          r = lr <= 0.0031308 ? lr * 12.92 : 1.055 * Math.pow(lr, 1 / 2.4) - 0.055;
          g = lg <= 0.0031308 ? lg * 12.92 : 1.055 * Math.pow(lg, 1 / 2.4) - 0.055;
          b = lbB <= 0.0031308 ? lbB * 12.92 : 1.055 * Math.pow(lbB, 1 / 2.4) - 0.055;
        } else {
          r = Math.pow(Math.max(lr, 0), 1 / 2.2);
          g = Math.pow(Math.max(lg, 0), 1 / 2.2);
          b = Math.pow(Math.max(lbB, 0), 1 / 2.2);
        }

        r += shadows * 0.45 * Math.pow(1 - clamp01(r), 2);
        g += shadows * 0.45 * Math.pow(1 - clamp01(g), 2);
        b += shadows * 0.45 * Math.pow(1 - clamp01(b), 2);
        r += highlights * 0.45 * Math.pow(clamp01(r), 2);
        g += highlights * 0.45 * Math.pow(clamp01(g), 2);
        b += highlights * 0.45 * Math.pow(clamp01(b), 2);
        r += whites * 0.35 * smoothstep(0.55, 1, clamp01(r));
        g += whites * 0.35 * smoothstep(0.55, 1, clamp01(g));
        b += whites * 0.35 * smoothstep(0.55, 1, clamp01(b));
        r += blacks * 0.35 * (1 - smoothstep(0, 0.55, clamp01(r)));
        g += blacks * 0.35 * (1 - smoothstep(0, 0.55, clamp01(g)));
        b += blacks * 0.35 * (1 - smoothstep(0, 0.55, clamp01(b)));
        r = (r - 0.5) * (1 + contrast * 1.2) + 0.5;
        g = (g - 0.5) * (1 + contrast * 1.2) + 0.5;
        b = (b - 0.5) * (1 + contrast * 1.2) + 0.5;

        const gl0 = luminance(r, g, b);
        const cmax = Math.max(r, g, b) - Math.min(r, g, b);
        const vib = 1 + vibrance * 1.2 * (1 - clamp01(cmax));
        r = gl0 + (r - gl0) * vib;
        g = gl0 + (g - gl0) * vib;
        b = gl0 + (b - gl0) * vib;
        r = gl0 + (r - gl0) * (1 + saturation);
        g = gl0 + (g - gl0) * (1 + saturation);
        b = gl0 + (b - gl0) * (1 + saturation);

        if (bw) {
          const yl = luminance(r, g, b);
          r = yl; g = yl; b = yl;
        } else {
          const cr = clamp01(r);
          const cg = clamp01(g);
          const cb = clamp01(b);
          const mx = Math.max(cr, cg, cb);
          const mn = Math.min(cr, cg, cb);
          const l = (mx + mn) * 0.5;
          const d = mx - mn;
          let h = 0;
          let s = 0;
          if (d > 1e-5) {
            s = l > 0.5 ? d / Math.max(2 - mx - mn, 1e-5) : d / Math.max(mx + mn, 1e-5);
            if (mx === cr) h = (cg - cb) / d + (cg < cb ? 6 : 0);
            else if (mx === cg) h = (cb - cr) / d + 2;
            else h = (cr - cg) / d + 4;
            h /= 6;
          }
          if (s >= 0.015) {
            let hs = 0, sa = 0, lu = 0, ws = 0;
            for (let k = 0; k < 8; k++) {
              let w = softHueWeight(h, HUE_CENTERS[k]);
              w *= smoothstep(0.01, 0.08, s);
              hs += w * hslHue[k];
              sa += w * hslSat[k];
              lu += w * hslLum[k];
              ws += w;
            }
            if (ws >= 1e-4) {
              hs /= ws; sa /= ws; lu /= ws;
              hslToRgb(fract(h + hs * 0.12), clamp01(s * (1 + sa * 0.9) + sa * 0.1), clamp01(l + lu * 0.22), rgb);
              r = rgb[0]; g = rgb[1]; b = rgb[2];
            }
          }
        }

        const gl1 = clamp01(luminance(r, g, b));
        const lb = clamp01(gl1 + gradeBalance * 0.25);
        W[0] = 1 - smoothstep(0, 0.55, lb);
        W[1] = Math.exp(-Math.pow((lb - 0.5) / 0.28, 2));
        W[2] = smoothstep(0.45, 1, lb);
        let tr = 0, tg = 0, tb = 0, amt = 0, lumShift = 0;
        for (let k = 0; k < 4; k++) {
          const sAmt = grade[k * 3 + 1] * W[k];
          hslToRgb(grade[k * 3], 1, 0.5, rgb);
          tr += rgb[0] * sAmt;
          tg += rgb[1] * sAmt;
          tb += rgb[2] * sAmt;
          amt += sAmt;
          lumShift += grade[k * 3 + 2] * W[k];
        }
        if (amt > 1e-4) {
          tr /= amt; tg /= amt; tb /= amt;
          const tl = luminance(tr, tg, tb);
          const strength = clamp01(amt) * 0.35 * (0.25 + 0.75 * gradeBlend);
          r += (tr - tl) * strength;
          g += (tg - tl) * strength;
          b += (tb - tl) * strength;
        }
        r += lumShift * 0.12;
        g += lumShift * 0.12;
        b += lumShift * 0.12;

        if (lut) {
          r = lutSample(lut, 0, r);
          g = lutSample(lut, 1, g);
          b = lutSample(lut, 2, b);
        }

        if (fxOn) {
          const lumC = clamp01(luminance(r, g, b));
          if (p.sharp > 0.001) {
            const rad = Math.max(1.25, Math.min(40, height * 0.0009 * (0.5 + (p.sharpRadius ?? 1) * 0.35)));
            const bl = sampleBlur(blurAt(rad), su, sv);
            const hp = [br - bl[0] / 255, bg - bl[1] / 255, bb - bl[2] / 255];
            const edge = smoothstep(0.02, 0.18, Math.abs(luminance(hp[0], hp[1], hp[2])));
            const mask = (1 - (p.sharpMask || 0)) + (p.sharpMask || 0) * edge;
            const k = p.sharp * (0.6 + 0.9 * (p.sharpDetail ?? 0.25)) * mask * 2.2;
            r += hp[0] * k; g += hp[1] * k; b += hp[2] * k;
          }
          if (p.nrL > 0.001) {
            const rad = Math.max(0.6, Math.min(40, height * 0.0012 * (0.5 + (p.nrLDetail ?? 0.5))));
            const bl = sampleBlur(blurAt(rad), su, sv);
            const lbB = luminance(bl[0], bl[1], bl[2]) / 255;
            const lc = luminance(r, g, b);
            const edge = smoothstep(0.05, 0.25, Math.abs(lc - lbB)) * (1 - (p.nrLContrast || 0));
            const k = p.nrL * 0.7 * (1 - edge);
            r += (lbB - lc) * k; g += (lbB - lc) * k; b += (lbB - lc) * k;
          }
          if (p.nrC > 0.001) {
            const rad = Math.max(0.8, Math.min(60, height * 0.0016 * (0.5 + (p.nrCDetail ?? 0.5))));
            const bl = sampleBlur(blurAt(rad), su, sv);
            const blL = luminance(bl[0], bl[1], bl[2]) / 255;
            const sc = 1 - (p.nrCSmooth || 0.5) * 0.5;
            const k = p.nrC * 0.65;
            const lc = luminance(r, g, b);
            r = r + ((lc + (bl[0] / 255 - blL) * sc) - r) * k;
            g = g + ((lc + (bl[1] / 255 - blL) * sc) - g) * k;
            b = b + ((lc + (bl[2] / 255 - blL) * sc) - b) * k;
          }
          if (p.texture) {
            const bl = sampleBlur(blurAt(height * 0.0012), su, sv);
            const k = p.texture * 1.2;
            r += (br - bl[0] / 255) * k;
            g += (bg - bl[1] / 255) * k;
            b += (bb - bl[2] / 255) * k;
          }
          if (p.clarity) {
            const bl = sampleBlur(blurAt(height * 0.02), su, sv);
            const w = 4 * clamp01(luminance(r, g, b)) * (1 - clamp01(luminance(r, g, b)));
            const k = p.clarity * 1.6 * w;
            r += (br - bl[0] / 255) * k;
            g += (bg - bl[1] / 255) * k;
            b += (bb - bl[2] / 255) * k;
          }
          if (p.dehaze > 0) {
            const k = p.dehaze * 0.35;
            r = (r - k * 0.4) / Math.max(1 - k * 0.55, 0.2);
            g = (g - k * 0.4) / Math.max(1 - k * 0.55, 0.2);
            b = (b - k * 0.4) / Math.max(1 - k * 0.55, 0.2);
            const lc = luminance(r, g, b);
            r = lc + (r - lc) * (1 + p.dehaze * 0.35);
            g = lc + (g - lc) * (1 + p.dehaze * 0.35);
            b = lc + (b - lc) * (1 + p.dehaze * 0.35);
          } else if (p.dehaze < 0) {
            const k = -p.dehaze * 0.35;
            r = r + (0.55 - r) * k; g = g + (0.57 - g) * k; b = b + (0.6 - b) * k;
          }
          if (p.glow > 0.001) {
            const rad = Math.max(1, Math.min(height * 0.3, height * 0.0018 * ((p.glowRadius ?? 30) * 0.5 + 8)));
            const bl = sampleBlur(blurAt(rad, p.glowThreshold ?? 0.6), su, sv);
            const prot = 1 - (p.glowProtect || 0) * smoothstep(0.6, 1, lumC);
            const k = p.glow * (0.5 + (p.glowSoft ?? 0.5)) * 1.15 * prot / 255;
            r += bl[0] * k; g += bl[1] * k; b += bl[2] * k;
          }
          if (p.bloom > 0.001) {
            const rad = Math.max(1, Math.min(height * 0.2, height * 0.0012 * ((p.bloomRadius ?? 25) * 0.5 + 6)));
            const bl = sampleBlur(blurAt(rad, p.bloomThreshold ?? 0.72), su, sv);
            const k = p.bloom * 1.7 / 255;
            r += bl[0] * k; g += bl[1] * k; b += bl[2] * k;
          }
          if (p.diffusion > 0.001) {
            const rad = Math.max(1, Math.min(height * 0.3, height * 0.0016 * ((p.diffusionRadius ?? 40) * 0.5 + 10)));
            const bl = sampleBlur(blurAt(rad), su, sv);
            const k = p.diffusion * (0.5 + (p.diffusionSoft ?? 0.5) * 0.5) * 0.6;
            r = r * (1 - k) + (bl[0] / 255) * k;
            g = g * (1 - k) + (bl[1] / 255) * k;
            b = b * (1 - k) + (bl[2] / 255) * k;
          }
          if (p.halation > 0.001) {
            const rad = Math.max(1, Math.min(height * 0.25, height * 0.0014 * ((p.halationRadius ?? 30) * 0.5 + 8)));
            const bl = sampleBlur(blurAt(rad, p.halationThreshold ?? 0.65), su, sv);
            hslToRgb(fract(p.halationHue ?? 0.06), 0.85, 0.55, rgb);
            const k = p.halation * 1.5 / 255;
            r += bl[0] * rgb[0] * k; g += bl[1] * rgb[1] * k; b += bl[2] * rgb[2] * k;
          }
          if (p.motion > 0.001) {
            const a = (p.motionAngle || 0) * Math.PI / 180;
            const len = height * 0.0009 * (p.motionLength ?? 20);
            const dx = Math.cos(a) * len / width;
            const dy = Math.sin(a) * len / height;
            let mr = 0, mg = 0, mb = 0, ws = 0;
            for (let kk = -4; kk <= 4; kk++) {
              const w = 1 - Math.abs(kk) / 5;
              sampleSrc(src, width, height, su + dx * kk * 0.25, sv + dy * kk * 0.25, base);
              mr += base[0] * w; mg += base[1] * w; mb += base[2] * w; ws += w;
            }
            const k = p.motion * 0.7;
            r = r + (mr / ws - r) * k;
            g = g + (mg / ws - g) * k;
            b = b + (mb / ws - b) * k;
          }
          if (p.streak > 0.001) {
            const a = (p.streakAngle || 0) * Math.PI / 180;
            const len = height * 0.0012 * (p.streakLength ?? 40);
            const dx = Math.cos(a) * len / width;
            const dy = Math.sin(a) * len / height;
            let mr = 0, mg = 0, mb = 0, ws = 0;
            for (let kk = -4; kk <= 4; kk++) {
              const w = 1 - Math.abs(kk) / 5;
              sampleSrc(src, width, height, su + dx * kk * 0.25, sv + dy * kk * 0.25, base);
              mr += Math.max(base[0] - 0.75, 0) * w;
              mg += Math.max(base[1] - 0.75, 0) * w;
              mb += Math.max(base[2] - 0.75, 0) * w;
              ws += w;
            }
            const k = p.streak * 1.6;
            r += (mr / ws) * k; g += (mg / ws) * k; b += (mb / ws) * k;
          }
        }

        let dx = u - 0.5;
        const dy = v - 0.5;
        dx *= width / height;
        const dist = Math.sqrt(dx * dx + dy * dy) / 0.7071;
        const vig = 1 - vignette * smoothstep(0.35, 1, dist) * 0.9;
        r *= vig; g *= vig; b *= vig;
        const vc = 1 + vigCorr * smoothstep(0.25, 1, dist) * 0.6;
        r *= vc; g *= vc; b *= vc;

        if (grain > 0.001) {
          const n = shaderHash(x + 17.5, y + 17.5) - 0.5;
          r += n * grain * 0.18;
          g += n * grain * 0.18;
          b += n * grain * 0.18;
        }
      }
      out[i] = clamp01(r) * 255;
      out[i + 1] = clamp01(g) * 255;
      out[i + 2] = clamp01(b) * 255;
      out[i + 3] = 255;
    }
  }
  if (sampling && out !== data) data.set(out);
}

export class Renderer2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = '2d';
    this.lost = false;
    this.onLost = null;
    this.onRestored = null;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!this.ctx) {
      const err = new Error('2D canvas is not available in this browser.');
      err.kind = '2d-missing';
      throw err;
    }
    this.image = null;
    this.params = null;
    this.bypass = false;
  }

  setImage(img) { this.image = img; }
  setParams(p) { this.params = p; }
  setBypass(v) { this.bypass = !!v; }

  resize(width, height) {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  render() {
    if (!this.image || !this.params) return;
    const { canvas, ctx } = this;
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return;
    ctx.drawImage(this.image, 0, 0, w, h);
    if (this.bypass) return;
    const im = ctx.getImageData(0, 0, w, h);
    applyPipeline(im.data, w, h, this.params, false, this.params.curveLut);
    ctx.putImageData(im, 0, 0);
  }

  static renderTo(img, params, width, height, bypass = false) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const r = new Renderer2D(canvas);
    r.setImage(img);
    r.setParams(params);
    r.setBypass(bypass);
    r.render();
    return canvas;
  }

  static async renderToAsync(img, params, width, height, bypass = false, onProgress) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    const im = ctx.getImageData(0, 0, width, height);
    const rows = 96;
    for (let y0 = 0; y0 < height; y0 += rows) {
      const y1 = Math.min(height, y0 + rows);
      applyPipeline(im.data, width, height, params, bypass, params?.curveLut, y0, y1);
      onProgress?.(y1 / height);
      await new Promise((r) => setTimeout(r, 0));
    }
    ctx.putImageData(im, 0, 0);
    return canvas;
  }
}

export function webgl2Available() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}
