/* Versioned colour pipeline. Two profiles exist side by side:
   - 'v58' (legacy, default): gamma 2.2 encode/decode, no highlight shoulder.
     Keeps every existing edit rendering pixel-identical.
   - 'v59' (studio): piecewise sRGB transfer (IEC 61966-2-1) for the working
     space and a soft highlight shoulder that rolls values above 0.72 toward
     1.0 instead of hard-clipping.
   Every edit stores its own profile id; switching is explicit, never implicit. */
export const PROFILE_LEGACY = 'v58';
export const PROFILE_STUDIO = 'v59';
export const PROFILE_IDS = [PROFILE_LEGACY, PROFILE_STUDIO];
export const PROFILE_SHOULDER = 0.72;
export const PROFILE_PREF_KEY = 'joy.profile.v1';

export function normalizeProfile(v) {
  return v === PROFILE_STUDIO ? PROFILE_STUDIO : PROFILE_LEGACY;
}

export function profileFor(edit) {
  return normalizeProfile(edit?.profile);
}

/* sRGB EOTF (encoded -> linear light) */
export function srgbToLinear(c) {
  c = Math.max(0, c);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/* sRGB OETF (linear light -> encoded) */
export function linearToSrgb(c) {
  c = Math.max(0, c);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/* Soft highlight shoulder: identity below sh, approaches 1 asymptotically above. */
export function shoulder(c, sh = PROFILE_SHOULDER) {
  const over = Math.max(c - sh, 0);
  return Math.min(c, sh) + (1 - sh) * (1 - Math.exp(-over / (1 - sh)));
}

export function legacyToLinear(c) {
  return Math.pow(Math.max(0, c), 2.2);
}

export function legacyToSrgb(c) {
  return Math.pow(Math.max(0, c), 1 / 2.2);
}

function wbEv(l, temp, tint, evGain) {
  let r = l[0] * (1 + 0.35 * temp) * (1 + 0.06 * tint);
  let g = l[1] * (1 - 0.12 * tint);
  let b = l[2] * (1 - 0.35 * temp) * (1 + 0.06 * tint);
  r *= evGain;
  g *= evGain;
  b *= evGain;
  return [r, g, b];
}

/* White balance + exposure + transfer for one encoded RGB triple.
   opts: { ev, temp, tint, profile } with ev in stops and temp/tint in -1..1. */
export function applyGrade(rgb, opts = {}) {
  const evGain = Math.pow(2, opts.ev || 0);
  const temp = opts.temp || 0;
  const tint = opts.tint || 0;
  const studio = opts.profile ? opts.profile === PROFILE_STUDIO : !!opts.profile59;
  if (studio) {
    const lin = wbEv([srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])], temp, tint, evGain);
    return lin.map((v) => linearToSrgb(shoulder(v)));
  }
  const lin = wbEv([legacyToLinear(rgb[0]), legacyToLinear(rgb[1]), legacyToLinear(rgb[2])], temp, tint, evGain);
  return lin.map(legacyToSrgb);
}

/* Neutral-axis check helper: encoded value that remains after a neutral pass. */
export function neutralAfter(v, opts = {}) {
  return applyGrade([v, v, v], opts)[1];
}
