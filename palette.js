// palette.js — every Firewatch-pass colour lives here. Presets (display sRGB hex) are lerped by one timeOfDay
// value (0 morning · 1 midday · 2 golden · 3 dusk) into live THREE.Color / number uniforms shared by sky.js,
// fog.js, firewatchAtmosphere.js (lights, foliage, terrain, water) and post.js's grade pass.
import * as THREE from 'three';

export const PRESET_ORDER = ['morning', 'midday', 'golden', 'dusk'];

// c: colours (sRGB hex; uploaded linear via ColorManagement — the whole pass works in linear)  n: numbers
export const PRESETS = {
  morning: {
    c: {
      skyZenith: 0x5f93b3, skyMid: 0xa9c8d0, skyHorizon: 0xf6dcae, skyBelow: 0xc9c8b6, sunColor: 0xffe8c4, sunGlow: 0xfff0d2,
      cloudLit: 0xfdf4e0, cloudShade: 0xb5c8ce,
      fogNear: 0xa9bcc2, fogMid: 0xc6cbbd, fogFar: 0x86a8b4, fogHorizon: 0xe6d6b4,
      bounce: 0x4a4038, shadowTint: 0x5a6a9a, shadowFloor: 0x1a1921,
      treeBase: 0x18282e, treeMid: 0x45664a, treeTip: 0x7c8c52, treeRim: 0xe0c890,
      ground: 0x343f4a, grass: 0x3c5638, beach: 0xc9a679, cliff: 0x5b4030,
      waterNear: 0x3d8b85, waterFar: 0x27566b,
      gradeLift: 0x1c2232, gradeGain: 0xfff4e4, gradeShadow: 0x2a3150, gradeHighlight: 0xffcf96, shaftColor: 0xffd29a,
    },
    n: {
      sunElevation: 14, sunAzimuth: 110, sunIntensity: 2.4, hemiIntensity: 1.15, exposure: 1.05,
      fogStart: 60, fogEnd: 6500, fogHeight: 140, fogPeak: 0.55, fogBands: 0.35, fogFlatten: 0.6, fogSun: 0.55, fogDensity: 0.92,
      shadowTintAmt: 0.6, treeFlat: 0.9, groundFlat: 0.85, waterFlat: 0.55,
      bloomStrength: 0.28, bloomThreshold: 0.8, shaftStrength: 0.3, gradeAmount: 0.12, gamma: 1.0, saturation: 1.0,
      vignette: 0.18, grain: 0.012, lutAmount: 1.0,
    },
    lut: '',
  },
  // reference 1: teal sky, pale lime horizon, blue-teal layered ridges
  midday: {
    c: {
      skyZenith: 0x3c7a88, skyMid: 0x6fa6a6, skyHorizon: 0xdfeac0, skyBelow: 0x9dbdb2, sunColor: 0xfff4dc, sunGlow: 0xf8f4cc,
      cloudLit: 0xf6f6d6, cloudShade: 0xb4cdbf,
      fogNear: 0x6e96a4, fogMid: 0x86aeb4, fogFar: 0xa4c6c0, fogHorizon: 0xcfe0c2,
      bounce: 0x3c4c44, shadowTint: 0x3c6488, shadowFloor: 0x14222a,
      treeBase: 0x16323a, treeMid: 0x2f5a50, treeTip: 0x5e8460, treeRim: 0xd8e2b0,
      ground: 0x2e4a48, grass: 0x30524a, beach: 0xc8b48a, cliff: 0x55505a,
      waterNear: 0x3a8a88, waterFar: 0x2a5e74,
      gradeLift: 0x14283a, gradeGain: 0xf4fff4, gradeShadow: 0x203c58, gradeHighlight: 0xf6f4c8, shaftColor: 0xf4f0c8,
    },
    n: {
      sunElevation: 48, sunAzimuth: 200, sunIntensity: 2.8, hemiIntensity: 1.25, exposure: 1.0,
      fogStart: 40, fogEnd: 5500, fogHeight: 160, fogPeak: 0.5, fogBands: 0.5, fogFlatten: 0.75, fogSun: 0.25, fogDensity: 0.95,
      shadowTintAmt: 0.7, treeFlat: 0.9, groundFlat: 0.85, waterFlat: 0.55,
      bloomStrength: 0.18, bloomThreshold: 0.9, shaftStrength: 0.0, gradeAmount: 0.12, gamma: 1.0, saturation: 0.95,
      vignette: 0.15, grain: 0.012, lutAmount: 1.0,
    },
    lut: '',
  },
  // reference 2: low sun through trees, everything saturated amber/orange, plum shadows
  golden: {
    c: {
      skyZenith: 0x8c3a1e, skyMid: 0xd2601e, skyHorizon: 0xffb04a, skyBelow: 0xe27a2c, sunColor: 0xffbe72, sunGlow: 0xffd88a,
      cloudLit: 0xf2903a, cloudShade: 0x9c3a1c,
      fogNear: 0x8a3020, fogMid: 0xc0542a, fogFar: 0xe8862e, fogHorizon: 0xffa442,
      bounce: 0x5a2616, shadowTint: 0x6a2232, shadowFloor: 0x2a0e0e,
      treeBase: 0x3a120c, treeMid: 0x5e2212, treeTip: 0x963c18, treeRim: 0xffb45a,
      ground: 0x4a1e12, grass: 0x5a2a12, beach: 0xd8723a, cliff: 0x5a2416,
      waterNear: 0xd8843a, waterFar: 0x9a4418,
      gradeLift: 0x2a1010, gradeGain: 0xfff0d8, gradeShadow: 0x4a1c2a, gradeHighlight: 0xffc070, shaftColor: 0xffb46a,
    },
    n: {
      sunElevation: 4.5, sunAzimuth: 186, sunIntensity: 2.4, hemiIntensity: 1.1, exposure: 1.05,
      fogStart: 50, fogEnd: 5000, fogHeight: 120, fogPeak: 0.6, fogBands: 0.3, fogFlatten: 0.6, fogSun: 0.8, fogDensity: 0.6,   /* −33 % for the screen-space shafts (was 0.9) */
      shadowTintAmt: 0.75, treeFlat: 0.92, groundFlat: 0.9, waterFlat: 0.6,
      bloomStrength: 0.4, bloomThreshold: 0.7, shaftStrength: 0.9, gradeAmount: 0.18, gamma: 1.0, saturation: 1.1,
      vignette: 0.2, grain: 0.014, lutAmount: 1.0,
    },
    lut: '',
  },
  // reference 3: magenta/crimson horizon, violet zenith, cold blue-violet valley haze
  dusk: {
    c: {
      skyZenith: 0x1c1a4c, skyMid: 0x5e2a68, skyHorizon: 0xff6048, skyBelow: 0xc8486a, sunColor: 0xffc88a, sunGlow: 0xffe07a,
      cloudLit: 0xff5a5a, cloudShade: 0x3a2c4a,
      fogNear: 0x3e3e5e, fogMid: 0x5a4a6e, fogFar: 0x8e4a70, fogHorizon: 0xe0506a,
      bounce: 0x2a1a2e, shadowTint: 0x2e2e66, shadowFloor: 0x120e1e,
      treeBase: 0x1a1428, treeMid: 0x381c3a, treeTip: 0x86283e, treeRim: 0xff5a4a,
      ground: 0x2a2234, grass: 0x30223a, beach: 0x8a4a5a, cliff: 0x3a2234,
      waterNear: 0x4a3a62, waterFar: 0x221c3a,
      gradeLift: 0x1c1430, gradeGain: 0xffe4e8, gradeShadow: 0x24204a, gradeHighlight: 0xff9a7a, shaftColor: 0xff7a5a,
    },
    n: {
      sunElevation: 1.5, sunAzimuth: 190, sunIntensity: 1.6, hemiIntensity: 0.9, exposure: 1.1,
      fogStart: 30, fogEnd: 4500, fogHeight: 90, fogPeak: 0.55, fogBands: 0.4, fogFlatten: 0.7, fogSun: 0.7, fogDensity: 0.92,
      shadowTintAmt: 0.85, treeFlat: 0.95, groundFlat: 0.9, waterFlat: 0.6,
      bloomStrength: 0.32, bloomThreshold: 0.75, shaftStrength: 0.32, gradeAmount: 0.2, gamma: 0.95, saturation: 1.1,
      vignette: 0.25, grain: 0.016, lutAmount: 1.0,
    },
    lut: '',
  },
};

// ---- live state ----
const C_KEYS = Object.keys(PRESETS.morning.c), N_KEYS = Object.keys(PRESETS.morning.n);
export const P = { timeOfDay: 0, c: {}, n: {}, lut: '', sunDir: new THREE.Vector3(0, 0.1, 1) };
for (const k of C_KEYS) P.c[k] = new THREE.Color();
for (const k of N_KEYS) P.n[k] = 0;

// shared uniform objects: uP_<key>. Materials attach these by reference (Object.assign(sh.uniforms, PU)).
const RAMP_W = 64;
const rampData = new Uint8Array(RAMP_W * 4);
const ramp = new THREE.DataTexture(rampData, RAMP_W, 1, THREE.RGBAFormat);
ramp.magFilter = ramp.minFilter = THREE.LinearFilter; ramp.wrapS = THREE.ClampToEdgeWrapping; ramp.colorSpace = THREE.NoColorSpace;
export const PU = { uFwRamp: { value: ramp }, uFwSunDir: { value: P.sunDir } };
for (const k of C_KEYS) PU['uP_' + k] = { value: P.c[k] };
for (const k of N_KEYS) PU['uP_' + k] = { value: 0 };
// water toggle (firewatchAtmosphere.js): 1 = firewatch palette water, 0 = classic DW water. Not a preset
// key, so setTimeOfDay never resets it; the water shader reads it directly.
PU.uFwWater = { value: 1 };
export const PALETTE_GLSL = 'uniform sampler2D uFwRamp; uniform vec3 uFwSunDir;\n'
  + C_KEYS.map((k) => `uniform vec3 uP_${k};`).join(' ') + '\n'
  + N_KEYS.map((k) => `uniform float uP_${k};`).join(' ') + '\n';

// 1D fog ramp: rgb = fog colour (linear), a = fog amount, indexed by sqrt(normalised view distance)
const _a = new THREE.Color(), _b = new THREE.Color();
function buildRamp() {
  const { fogNear, fogMid, fogFar, fogHorizon, skyHorizon } = P.c;
  const stops = [[0, fogNear, 0], [0.2, fogNear, 0.08], [0.45, fogMid, 0.3], [0.72, fogFar, 0.62], [1, fogHorizon, 1]];
  const s0 = Math.sqrt(P.n.fogStart / Math.max(P.n.fogEnd, 1));
  for (let i = 0; i < RAMP_W; i++) {
    const u = i / (RAMP_W - 1);
    let j = 0; while (j < stops.length - 2 && u > stops[j + 1][0]) j++;
    const [u0, c0, a0] = stops[j], [u1, c1, a1] = stops[j + 1];
    const t = THREE.MathUtils.smoothstep(u, u0, u1);
    _a.copy(c0).lerp(c1, t).lerp(skyHorizon, Math.pow(u, 4) * 0.5);   // far end leans into the sky's horizon
    const amt = THREE.MathUtils.lerp(a0, a1, t) * P.n.fogDensity * THREE.MathUtils.smoothstep(u, s0, s0 + 0.08);
    const lin = (x) => Math.round(THREE.MathUtils.clamp(x, 0, 1) * 255);
    rampData.set([lin(_a.r), lin(_a.g), lin(_a.b), lin(amt)], i * 4);
  }
  ramp.needsUpdate = true;
}

// ---- perf audit: mobile has no composer, so no grade pass. setCpuGrade(true) runs the grade pass's colour maths
// (post.js createGradePass: lift/gain, gamma, saturation, split-tone) on the palette colours themselves, so every
// palette-driven surface (fog ramp, sky, water, lights, shadow tint) carries the grade at no GPU cost. Vignette is a
// CSS overlay (firewatchAtmosphere.js); grain is skipped on phones.
const GRADE_KEYS = new Set(['gradeLift', 'gradeGain', 'gradeShadow', 'gradeHighlight']);
let _cpuGrade = false, _lastApply = null;
const _gs = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function gradeColour(c) {
  const G = P.c.gradeGain, Lf = P.c.gradeLift, Sh = P.c.gradeShadow, Hi = P.c.gradeHighlight, n = P.n;
  const ig = 1 / Math.max(n.gamma || 1, 0.01), amt = n.gradeAmount || 0, sat = n.saturation ?? 1;
  let r = c.r * G.r + Lf.r * (1 - c.r), g = c.g * G.g + Lf.g * (1 - c.g), b = c.b * G.b + Lf.b * (1 - c.b);
  r = Math.pow(Math.max(r, 0), ig); g = Math.pow(Math.max(g, 0), ig); b = Math.pow(Math.max(b, 0), ig);
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
  const ks = (1 - _gs(0, 0.25, l)) * amt, kh = _gs(0.3, 0.9, l) * amt;
  r += (r * Sh.r * 3 - r) * ks; g += (g * Sh.g * 3 - g) * ks; b += (b * Sh.b * 3 - b) * ks;
  r += (r * Hi.r * 1.1 - r) * kh; g += (g * Hi.g * 1.1 - g) * kh; b += (b * Hi.b * 1.1 - b) * kh;
  c.setRGB(Math.max(r, 0), Math.max(g, 0), Math.max(b, 0));
}
function cpuGrade() { if (_cpuGrade) for (const k of C_KEYS) if (!GRADE_KEYS.has(k)) gradeColour(P.c[k]); }
export function setCpuGrade(on) {
  _cpuGrade = !!on;
  if (_lastApply) _lastApply();
}

export function setTimeOfDay(t) {
  _lastApply = () => setTimeOfDay(t);
  t = THREE.MathUtils.clamp(+t || 0, 0, PRESET_ORDER.length - 1);
  P.timeOfDay = t;
  const i = Math.min(Math.floor(t), PRESET_ORDER.length - 2), f = t - i;
  const A = PRESETS[PRESET_ORDER[i]], B = PRESETS[PRESET_ORDER[i + 1]];
  for (const k of C_KEYS) P.c[k].copy(_a.setHex(A.c[k])).lerp(_b.setHex(B.c[k]), f);
  for (const k of N_KEYS) { P.n[k] = THREE.MathUtils.lerp(A.n[k], B.n[k], f); PU['uP_' + k].value = P.n[k]; }
  P.lut = (f < 0.5 ? A : B).lut || '';
  const e = P.n.sunElevation * Math.PI / 180, az = P.n.sunAzimuth * Math.PI / 180, ce = Math.cos(e);
  P.sunDir.set(Math.sin(az) * ce, Math.sin(e), Math.cos(az) * ce).normalize();
  cpuGrade();
  buildRamp();
  return P;
}

// ---- extra colour / day looks (UI "Sky" picker). Each = a base preset + overrides; applyPreset() copies one in directly.
const LOOKS_X = {
  dawn: { base: 'morning', c: { skyZenith: 0x4a6a94, skyMid: 0xc8a8b8, skyHorizon: 0xffc8a0, sunColor: 0xffc890, sunGlow: 0xffd8b0, cloudLit: 0xffd0c0, fogMid: 0xc8b8c0, fogHorizon: 0xf8c8a8, waterNear: 0x5a8a94, waterFar: 0x3a5a7a, gradeHighlight: 0xffb890 }, n: { sunElevation: 5, sunAzimuth: 100, sunIntensity: 1.8, exposure: 1.1, fogDensity: 1.0, shaftStrength: 0.5 } },
  overcast: { base: 'midday', c: { skyZenith: 0x8a969e, skyMid: 0xa8b0b4, skyHorizon: 0xc8ccc8, skyBelow: 0xa0a8a8, sunColor: 0xe8ecec, sunGlow: 0xd8dcdc, cloudLit: 0xd0d4d4, cloudShade: 0x7a848c, fogNear: 0x8a969c, fogMid: 0x9ca4a8, fogFar: 0xb0b8b8, fogHorizon: 0xc4c8c4, waterNear: 0x4a6a6e, waterFar: 0x3a5058, gradeHighlight: 0xe8ece8 }, n: { sunIntensity: 1.2, hemiIntensity: 1.5, fogDensity: 1.1, saturation: 0.75, bloomStrength: 0.08, shaftStrength: 0 } },
  storm: { base: 'midday', c: { skyZenith: 0x2a323c, skyMid: 0x48525c, skyHorizon: 0x7a8288, skyBelow: 0x404850, sunColor: 0xb8c0c8, sunGlow: 0x8a949c, cloudLit: 0x8a929a, cloudShade: 0x2a3038, fogNear: 0x4a545c, fogMid: 0x58626a, fogFar: 0x6a747a, fogHorizon: 0x7a848a, waterNear: 0x2a3a40, waterFar: 0x1a262e, gradeLift: 0x101820, gradeHighlight: 0xc0c8d0 }, n: { sunIntensity: 0.9, hemiIntensity: 1.1, exposure: 1.05, fogDensity: 1.2, saturation: 0.65, vignette: 0.3, shaftStrength: 0, bloomStrength: 0.05 } },
  fog: { base: 'morning', c: { skyZenith: 0xb8c4c8, skyMid: 0xccd4d4, skyHorizon: 0xe0e2da, fogNear: 0xc8d0d0, fogMid: 0xd4d8d4, fogFar: 0xdcdedA, fogHorizon: 0xe4e4dc, waterNear: 0x6a8a8a, waterFar: 0x9aacac }, n: { fogStart: 10, fogEnd: 900, fogDensity: 1.0, fogPeak: 0.9, saturation: 0.8, shaftStrength: 0.6, sunIntensity: 1.6 } },
  pastel: { base: 'morning', c: { skyZenith: 0x8ab4d8, skyMid: 0xd0c4e0, skyHorizon: 0xffd8d0, cloudLit: 0xfff0f4, cloudShade: 0xc8b8d8, fogMid: 0xd8c8d8, fogFar: 0xb8c0e0, fogHorizon: 0xffe0d8, waterNear: 0x6ab0b8, waterFar: 0x6a88b8, treeMid: 0x5a7a68, treeTip: 0x98a878, gradeHighlight: 0xffd8e0 }, n: { sunElevation: 22, saturation: 0.9, exposure: 1.1 } },
  alpenglow: { base: 'dusk', c: { skyZenith: 0x3a4a7a, skyMid: 0xb87a9a, skyHorizon: 0xffa0a0, cloudLit: 0xffb0c0, fogFar: 0xc87a9a, fogHorizon: 0xffa8a8, treeTip: 0xc85a6a, treeRim: 0xffa0b0, waterNear: 0x6a5a8a, waterFar: 0x3a3a6a }, n: { sunElevation: 3, sunIntensity: 2.0, exposure: 1.1 } },
  arctic: { base: 'midday', c: { skyZenith: 0x2a5a9a, skyMid: 0x7aa8d8, skyHorizon: 0xd8ecf8, skyBelow: 0xb8d0e0, sunColor: 0xf4f8ff, cloudLit: 0xffffff, fogNear: 0x9ab8d0, fogMid: 0xb0c8e0, fogFar: 0xc8dcf0, fogHorizon: 0xe0f0fa, treeMid: 0x2a4a50, ground: 0x8a9aa8, grass: 0x7a8a90, beach: 0xd8dcdc, waterNear: 0x2a7aa0, waterFar: 0x1a4a7a, gradeHighlight: 0xe8f4ff, gradeShadow: 0x1a3060 }, n: { sunElevation: 18, saturation: 0.85, exposure: 1.05 } },
  autumn: { base: 'midday', c: { skyZenith: 0x4a7aa0, skyMid: 0x9ab8c0, skyHorizon: 0xf0d8a8, treeBase: 0x3a1a0c, treeMid: 0x8a3a14, treeTip: 0xd8822a, treeRim: 0xffc870, grass: 0x6a5a2a, ground: 0x4a3a2a, waterNear: 0x3a7a78, waterFar: 0x2a4a5a, gradeHighlight: 0xffd090 }, n: { sunElevation: 28, saturation: 1.1 } },
  tropical: { base: 'midday', c: { skyZenith: 0x1a6ac0, skyMid: 0x5ab0e0, skyHorizon: 0xd8f4f8, skyBelow: 0xa8e0e8, sunColor: 0xfff8e0, cloudLit: 0xffffff, fogNear: 0x6ab8d8, fogMid: 0x8ac8e0, fogFar: 0xa8d8e8, fogHorizon: 0xd0f0f4, treeMid: 0x2a7a3a, treeTip: 0x6ab84a, beach: 0xf0e0b0, waterNear: 0x20c8c0, waterFar: 0x1070b0, gradeHighlight: 0xfffae0 }, n: { sunElevation: 62, sunIntensity: 3.0, saturation: 1.15 } },
  noon: { base: 'midday', c: { skyZenith: 0x2a6aa8, skyMid: 0x6aa0c8, skyHorizon: 0xd0e4ec, waterNear: 0x2a8a98, waterFar: 0x1a5a80 }, n: { sunElevation: 70, sunIntensity: 3.2, shaftStrength: 0, saturation: 1.0 } },
};
export const SKY_PRESETS = [...PRESET_ORDER, ...Object.keys(LOOKS_X)];
// copy one named look into P / PU (no lerp). Water presets may then override waterNear/Far/Flat via setWaterLook().
const _waterOv = { c: {}, n: {} };
export function applyPreset(name) {
  _lastApply = () => applyPreset(name);
  const X = LOOKS_X[name], A = PRESETS[X ? X.base : name];
  if (!A) return P;
  const ci = PRESET_ORDER.indexOf(name); P.timeOfDay = ci >= 0 ? ci : PRESET_ORDER.indexOf(X.base);
  for (const k of C_KEYS) P.c[k].setHex((X && X.c[k] != null ? X.c[k] : A.c[k]));
  for (const k of N_KEYS) { P.n[k] = X && X.n[k] != null ? X.n[k] : A.n[k]; PU['uP_' + k].value = P.n[k]; }
  P.lut = A.lut || '';
  for (const k in _waterOv.c) P.c[k].setHex(_waterOv.c[k]);
  for (const k in _waterOv.n) { P.n[k] = _waterOv.n[k]; PU['uP_' + k].value = P.n[k]; }
  const e = P.n.sunElevation * Math.PI / 180, az = P.n.sunAzimuth * Math.PI / 180, ce = Math.cos(e);
  P.sunDir.set(Math.sin(az) * ce, Math.sin(e), Math.cos(az) * ce).normalize();
  cpuGrade();
  buildRamp();
  P.preset = name;
  return P;
}
// water look override on top of the sky preset: { waterNear, waterFar } hex, { waterFlat } number; null clears
export function setWaterLook(c, n) {
  _waterOv.c = c || {}; _waterOv.n = n || {};
  return applyPreset(P.preset || 'morning');
}

const q = typeof location !== 'undefined' ? /[?&]tod=([\d.]+)/.exec(location.search) : null;
if (q) setTimeOfDay(+q[1]); else applyPreset('morning');   // morning by default
