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
uniform float u_ev, u_contrast, u_highlights, u_shadows, u_whites, u_blacks;
uniform float u_temp, u_tint, u_vibrance, u_saturation;
uniform float u_vignette, u_grain, u_bw;
uniform float u_hslHue[8], u_hslSat[8], u_hslLum[8];
uniform vec3 u_grade[4];
uniform float u_gradeBlend, u_gradeBalance;
uniform sampler2D u_curve;
uniform float u_curveOn;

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

void main() {
  vec3 c = texture(u_tex, v_uv).rgb;
  if (u_bypass > 0.5) { outColor = vec4(c, 1.0); return; }

  vec3 l = toLinear(c);
  l.r *= 1.0 + 0.35 * u_temp;
  l.b *= 1.0 - 0.35 * u_temp;
  l.g *= 1.0 - 0.12 * u_tint;
  l.r *= 1.0 + 0.06 * u_tint;
  l.b *= 1.0 + 0.06 * u_tint;
  l *= pow(2.0, u_ev);
  c = toSrgb(l);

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

  vec2 d = v_uv - 0.5;
  d.x *= u_res.x / u_res.y;
  float dist = length(d) / 0.7071;
  c *= 1.0 - u_vignette * smoothstep(0.35, 1.0, dist) * 0.9;

  if (u_grain > 0.001) {
    c += (hash(v_uv * u_res + 17.0) - 0.5) * u_grain * 0.18;
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const UNIFORMS = [
  'u_ev', 'u_contrast', 'u_highlights', 'u_shadows', 'u_whites', 'u_blacks',
  'u_temp', 'u_tint', 'u_vibrance', 'u_saturation', 'u_vignette', 'u_grain',
  'u_bw', 'u_bypass', 'u_res', 'u_tex',
  'u_hslHue', 'u_hslSat', 'u_hslLum', 'u_grade', 'u_gradeBlend', 'u_gradeBalance',
  'u_curve', 'u_curveOn',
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
  const W = [0, 0, 0, 1];
  const rgb = [0, 0, 0];

  for (let y = y0; y < y1; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let r = data[i] / 255;
      let g = data[i + 1] / 255;
      let b = data[i + 2] / 255;
      if (!bypass) {
        let lr = Math.pow(Math.max(r, 0), 2.2);
        let lg = Math.pow(Math.max(g, 0), 2.2);
        let lbB = Math.pow(Math.max(b, 0), 2.2);
        lr *= 1 + 0.35 * temp;
        lbB *= 1 - 0.35 * temp;
        lg *= 1 - 0.12 * tint;
        lr *= 1 + 0.06 * tint;
        lbB *= 1 + 0.06 * tint;
        r = Math.pow(Math.max(lr * evGain, 0), 1 / 2.2);
        g = Math.pow(Math.max(lg * evGain, 0), 1 / 2.2);
        b = Math.pow(Math.max(lbB * evGain, 0), 1 / 2.2);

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

        let dx = (x + 0.5) / width - 0.5;
        const dy = v - 0.5;
        dx *= width / height;
        const dist = Math.sqrt(dx * dx + dy * dy) / 0.7071;
        const vig = 1 - vignette * smoothstep(0.35, 1, dist) * 0.9;
        r *= vig; g *= vig; b *= vig;

        if (grain > 0.001) {
          const n = shaderHash(x + 17.5, y + 17.5) - 0.5;
          r += n * grain * 0.18;
          g += n * grain * 0.18;
          b += n * grain * 0.18;
        }
      }
      data[i] = clamp01(r) * 255;
      data[i + 1] = clamp01(g) * 255;
      data[i + 2] = clamp01(b) * 255;
      data[i + 3] = 255;
    }
  }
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
