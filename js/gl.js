const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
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

const float HC[8] = float[8](0.0, 0.0833, 0.1667, 0.3333, 0.5, 0.6667, 0.75, 0.8333);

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
    float w = softHueWeight(hsl.x, HC[i]);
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

vec3 applyGrading(vec3 cin) {
  float l = clamp(luma(cin), 0.0, 1.0);
  float lb = clamp(l + u_gradeBalance * 0.25, 0.0, 1.0);
  float sh = 1.0 - smoothstep(0.0, 0.55, lb);
  float hi = smoothstep(0.45, 1.0, lb);
  float mid = exp(-pow((lb - 0.5) / 0.28, 2.0));
  float w[4] = float[4](sh, mid, hi, 1.0);
  vec3 tint = vec3(0.0);
  float amt = 0.0;
  float lumShift = 0.0;
  for (int i = 0; i < 4; i++) {
    float s = u_grade[i].y * w[i];
    tint += hsl2rgb(vec3(u_grade[i].x, 1.0, 0.5)) * s;
    amt += s;
    lumShift += u_grade[i].z * w[i];
  }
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

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return sh;
}

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.canvas = canvas;

    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`);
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
    this.params = null;
    this.bypass = false;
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
    if (!this.texture || !this.params) return;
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
