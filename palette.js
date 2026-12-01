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
      bounce: 0x4a4038, shadowTint: 0x5a6a9a, shadowFloor: 0x262c40,
      treeBase: 0x18282e, treeMid: 0x45664a, treeTip: 0x7c8c52, treeRim: 0xe0c890,
      ground: 0x343f4a, grass: 0x3c5638, beach: 0xc9a679, cliff: 0x5b4030,
      waterNear: 0x3d8b85, waterFar: 0x27566b,
      gradeLift: 0x1c2232, gradeGain: 0xfff4e4, gradeShadow: 0x2a3150, gradeHighlight: 0xffcf96, shaftColor: 0xffd29a,
    },
    n: {
      sunElevation: 10, sunAzimuth: 110, sunIntensity: 2.4, hemiIntensity: 0.8, exposure: 1.05,
      fogStart: 60, fogEnd: 6500, fogHeight: 140, fogPeak: 0.55, fogBands: 0.35, fogFlatten: 0.6, fogSun: 0.55, fogDensity: 0.92,
      shadowTintAmt: 0.6, treeFlat: 0.9, groundFlat: 0.85, waterFlat: 0.55,
      bloomStrength: 0.25, bloomThreshold: 0.85, shaftStrength: 0.15, gradeAmount: 0.12, gamma: 1.0, saturation: 1.0,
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
      bounce: 0x3c4c44, shadowTint: 0x4a5a94, shadowFloor: 0x1e2840,
      treeBase: 0x16323a, treeMid: 0x2f5a50, treeTip: 0x5e8460, treeRim: 0xd8e2b0,
      ground: 0x2e4a48, grass: 0x30524a, beach: 0xc8b48a, cliff: 0x55505a,
      waterNear: 0x3a8a88, waterFar: 0x2a5e74,
      gradeLift: 0x14283a, gradeGain: 0xf4fff4, gradeShadow: 0x203c58, gradeHighlight: 0xf6f4c8, shaftColor: 0xf4f0c8,
    },
    n: {
      sunElevation: 32, sunAzimuth: 200, sunIntensity: 2.8, hemiIntensity: 0.93, exposure: 1.0,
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
      skyZenith: 0x4a2a5c, skyMid: 0xd8603a, skyHorizon: 0xffb04a, skyBelow: 0xe27a2c, sunColor: 0xffbe72, sunGlow: 0xffd88a,
      cloudLit: 0xf2903a, cloudShade: 0x9c3a1c,
      fogNear: 0x8a3020, fogMid: 0xc0542a, fogFar: 0xe8862e, fogHorizon: 0xffa442,
      bounce: 0x5a2616, shadowTint: 0x3a4a8a, shadowFloor: 0x1e2440,
      treeBase: 0x3a120c, treeMid: 0x5e2212, treeTip: 0x963c18, treeRim: 0xffb45a,
      ground: 0x4a1e12, grass: 0x5a2a12, beach: 0xd8723a, cliff: 0x5a2416,
      waterNear: 0xd8843a, waterFar: 0x9a4418,
      gradeLift: 0x2a1010, gradeGain: 0xfff0d8, gradeShadow: 0x4a1c2a, gradeHighlight: 0xffc070, shaftColor: 0xffb46a,
    },
    n: {
      sunElevation: 5, sunAzimuth: 250, sunIntensity: 2.4, hemiIntensity: 0.8, exposure: 1.05,
      fogStart: 50, fogEnd: 5000, fogHeight: 120, fogPeak: 0.6, fogBands: 0.3, fogFlatten: 0.6, fogSun: 0.8, fogDensity: 0.9,
      shadowTintAmt: 0.75, treeFlat: 0.92, groundFlat: 0.9, waterFlat: 0.6,
      bloomStrength: 0.32, bloomThreshold: 0.8, shaftStrength: 0.35, gradeAmount: 0.18, gamma: 1.0, saturation: 1.1,
      vignette: 0.2, grain: 0.014, lutAmount: 1.0,
    },
    lut: '',
  },
  // reference 3: magenta/crimson horizon, violet zenith, cold blue-violet valley haze
  dusk: {
    c: {
      skyZenith: 0x3a1438, skyMid: 0xb8243a, skyHorizon: 0xe0582e, skyBelow: 0xc04a40, sunColor: 0xffc88a, sunGlow: 0xffe07a,
      cloudLit: 0xffa070, cloudShade: 0x3a2c4a,
      fogNear: 0x4a2a4a, fogMid: 0x6a2440, fogFar: 0xc0403e, fogHorizon: 0xd8503a,
      bounce: 0x2a1a2e, shadowTint: 0x3a2458, shadowFloor: 0x2a1830,
      treeBase: 0x1a1428, treeMid: 0x381c3a, treeTip: 0x86283e, treeRim: 0xff5a4a,
      ground: 0x2a2234, grass: 0x30223a, beach: 0x8a4a5a, cliff: 0x3a2234,
      waterNear: 0x4a3a62, waterFar: 0x221c3a,
      gradeLift: 0x1c1430, gradeGain: 0xffe4e8, gradeShadow: 0x24204a, gradeHighlight: 0xff9a7a, shaftColor: 0xff7a5a,
    },
    n: {
      sunElevation: 1.5, sunAzimuth: 255, sunIntensity: 1.8, hemiIntensity: 0.6, exposure: 1.1,
      fogStart: 30, fogEnd: 4500, fogHeight: 90, fogPeak: 0.55, fogBands: 0.4, fogFlatten: 0.7, fogSun: 0.7, fogDensity: 0.92,
      shadowTintAmt: 0.85, treeFlat: 0.95, groundFlat: 0.9, waterFlat: 0.6,
      bloomStrength: 0.35, bloomThreshold: 0.78, shaftStrength: 0.2, gradeAmount: 0.2, gamma: 0.95, saturation: 1.1,
      vignette: 0.25, grain: 0.016, lutAmount: 1.0,
    },
    lut: '',
  },
};

// ---- live state ----
const C_KEYS = Object.keys(PRESETS.morning.c), N_KEYS = Object.keys(PRESETS.morning.n);
export const P = { timeOfDay: 2, c: {}, n: {}, lut: '', sunDir: new THREE.Vector3(0, 0.1, 1) };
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

export function setTimeOfDay(t) {
  t = THREE.MathUtils.clamp(+t || 0, 0, PRESET_ORDER.length - 1);
  P.timeOfDay = t;
  const i = Math.min(Math.floor(t), PRESET_ORDER.length - 2), f = t - i;
  const A = PRESETS[PRESET_ORDER[i]], B = PRESETS[PRESET_ORDER[i + 1]];
  for (const k of C_KEYS) P.c[k].copy(_a.setHex(A.c[k])).lerp(_b.setHex(B.c[k]), f);
  for (const k of N_KEYS) { P.n[k] = THREE.MathUtils.lerp(A.n[k], B.n[k], f); PU['uP_' + k].value = P.n[k]; }
  P.lut = (f < 0.5 ? A : B).lut || '';
  const e = P.n.sunElevation * Math.PI / 180, az = P.n.sunAzimuth * Math.PI / 180, ce = Math.cos(e);
  P.sunDir.set(Math.sin(az) * ce, Math.sin(e), Math.cos(az) * ce).normalize();
  buildRamp();
  return P;
}

const q = typeof location !== 'undefined' ? /[?&]tod=([\d.]+)/.exec(location.search) : null;
setTimeOfDay(q ? +q[1] : 2);
