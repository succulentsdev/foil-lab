// env.js — sky, water, wakes, spray, foam collars, lights for the Hobie 14 Turbo foil sim.
// Night / moonlit look of Sim A (sims.js WATER_PAL.night, sky gradient, moon, glitter, foam).
//
// export function createEnvironment(renderer, scene, opts?) ->
//   { update(S, camera), waterHeightAt(x, z, t), lights, moonDir, setMoon(o), tintUnderwater(root),
//     isUnderwater(), objects, stats, dispose(),
//     setAtmosphere(atm)   — by day: atmosphere.js sky, sun, light rig, PMREM, FogExp2 (night unchanged),
//     setShoreField(field, { shift }) — deep -> shallow lake colour from terrain's distance-to-shore }
//
// Draw calls added to the scene: sky 1, stars 1, deep backdrop 1, water 1, dark patch 1, wakes 1
// (soft foam trails, wake.js), fine foil spray 1 (wake.js),
// foam collars 1, spray 1.  All env shaders are toneMapped:false so the Sim A palette is reproduced as
// drawn (ACES would crush the night blues to black); colour encoding goes through linearToOutputTexel.
import * as THREE from 'three';
import { COLORS, HULL, KT } from './constants.js';
import { createWakeField } from './wakefield.js';
import { createFoamTrails, createFoilSpray, setUpdateRange } from './wake.js';
import { createWaves, NW as WAVES_NW, WAVE_SPECTRUM, SHALLOW_FADE } from './waves.js';
import { DAY_WATER_OPTICS as WO, NIGHT_WATER_OPTICS as WO_N, WATER_DEBUG, WATER_OPT, glslVec3 as woVec } from './waterOptics.js';   // look 39: water optics presets + tuning
// look 36: terrain.js bathyCurve in GLSL, shared by the water VS (wave depth fade) and FS (baDepth)
const BATHY_GLSL = (() => { const B = LOOK.lakebed.bathy; return `
#define BC_3ZONE ${B.beach ? 1 : 0}
#define BC_B_AT ${(B.beach?.at || 25).toFixed(3)}
#define BC_B_D  ${(B.beach?.depth || 2.0).toFixed(3)}
#define BC_S_AT ${(B.shelf?.at || 120).toFixed(3)}
#define BC_S_D  ${(B.shelf?.depth || 4.6).toFixed(3)}
#define BC_C_AT ${(B.channelAt || 260).toFixed(3)}
#define BC_SHELF ${(B.shelfAt ?? 0) > 0 ? 1 : 0}
#define BC_AT ${(B.shelfAt || 85).toFixed(3)}
#define BC_TO ${(B.shelfTo ?? 4.2).toFixed(3)}
#define BC_L ${(B.deepReach || 120).toFixed(3)}
#define BC_CH ${B.channel.toFixed(3)}
#define BC_REACH ${(B.reach || 165).toFixed(3)}
#define BC_POW ${(B.powReach ?? 0) > 0 ? 1 : 0}
#define BC_PR ${(B.powReach || 180).toFixed(3)}
#define BC_PE ${(B.powExp || 1.85).toFixed(4)}
#define BC_LK ${(B.landK || 2.5).toFixed(3)}
float bathyCurve(float d) {
  d = max(d, 0.0);
  #if BC_3ZONE
  if (d <= BC_B_AT) { float u = d / BC_B_AT; return BC_B_D * u * u * (3.0 - 2.0 * u); }
  if (d <= BC_S_AT) { float u = (d - BC_B_AT) / (BC_S_AT - BC_B_AT); return BC_B_D + (BC_S_D - BC_B_D) * u * u * (3.0 - 2.0 * u); }
  float s = min((d - BC_S_AT) / (BC_C_AT - BC_S_AT), 1.0);
  return BC_S_D + (BC_CH - BC_S_D) * s * s * (3.0 - 2.0 * s);
  #elif BC_POW
  float t = min(d / BC_PR, 1.0);
  return BC_CH * t * t * t * (10.0 - 15.0 * t + 6.0 * t * t);
  #elif BC_SHELF
  if (d <= BC_AT) { float u = d / BC_AT; return BC_TO * (0.4 * u + 0.6 * u * u); }
  float s2 = min((d - BC_AT) / BC_L, 1.0), m0 = BC_TO * 1.6 / BC_AT * BC_L, q2 = s2 * s2, q3 = q2 * s2;
  return (2.0 * q3 - 3.0 * q2 + 1.0) * BC_TO + (q3 - 2.0 * q2 + s2) * m0 + (3.0 * q2 - 2.0 * q3) * BC_CH;
  #else
  float t = min(d / BC_REACH, 1.0);
  return BC_CH * (0.25 * (1.0 - (1.0 - t) * (1.0 - t)) + 0.75 * t * t * (3.0 - 2.0 * t));
  #endif
}
`; })();
import { LOOK } from './look.js';
import { invertToneMap as invertTM } from './tonemap.js';

const D2R = Math.PI / 180;
const G = 9.81;
const NW = WAVES_NW;     // Gerstner waves (shared with the physics, waves.js)
const NC = 10;           // contact points fed to the water shader (foam)
const NM = 12;           // short wind waves, fragment shader only
const MAX_SPRAY = 3000;
const MAX_COLLARS = 16;
const MOON_EL = 24 * D2R;
const MOON_R = 0.72 * D2R;   // a little larger than the real 0.26 deg so it reads on screen
const HALO_R = 5.0 * D2R;
const SUN_R = 0.55 * D2R;
const SUN_HALO_R = 14 * D2R;

// ---------------------------------------------------------------------------------------------
// Palette helpers. Sim A works in sRGB; shaders get sRGB triplets (Vector3) and linearise in GLSL.
const hex3 = (h) => new THREE.Vector3(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255);
const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const lerp = (a, b, f) => a + (b - a) * f;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Two looks. Night keeps Sim A's moonlit sky with turquoise-leaning water; day is a clear afternoon
// on Lake Coeur d'Alene. The PAL vectors are shared by reference with the shader uniforms, so a
// mode switch only copies new values into them.
const LOOKS = {
  night: {
    // pass 3: midnight navy/charcoal body (#040d18 → #071a29) that leans on the Fresnel sky/moon reflection,
    // cool-silver moonlight, a low deep-indigo hemisphere and a soft horizon fog (fogNear/fogFar)
    deep: 0x020917, mid: 0x05152e, hor: 0x081a30, glit: 0xa4b4c8,   // pass 6: midnight blue (was #040d18 / #071a29 / #0c1e2e)
    foam: LOOK.night.foamAlbedo,   // look 09 (pass 5 was #6f8296, before that #b9c6d0); lit dim by uDay below
    skyTop: 0x03060d, skyMid: 0x07111e, skyHor: 0x122639, hill: 0x04080b,
    under: [3, 12, 26], spray: [150, 164, 182], sss: [0.02, 0.06, 0.12], air: [0.05, 0.09, 0.16],   // pass 6: no pale see-through bleed
    light: LOOK.night.moonColor, lightI: LOOK.night.moonIntensity, hemiSky: 0x232a5c,   // look 09 (was #c6d1e6, 0.7)
    hemiGround: 0x05070e, hemiI: 0.5,
    glint: 0.05 * (1 + LOOK.night.moonGlitter), sparkle: 0.06,   // look 09: stronger moon path
    sssGain: 0.02, haloR: HALO_R, discR: MOON_R, bakeBoost: 8,
    haze: 0x10202d, fogNear: 140, fogFar: 2600, bodyLight: 0.07,
  },
  day: {
    deep: 0x0b4a5c, mid: 0x177f8c, hor: 0x5f9fb0, glit: 0xfff7e8, foam: 0xf3f7f8,
    skyTop: 0x2f6fbd, skyMid: 0x76a9da, skyHor: 0xbfd7ea, hill: 0x3e5a52,
    under: [24, 104, 112], spray: [244, 246, 246], sss: [0.10, 0.62, 0.56], air: [0.50, 0.80, 0.80],
    light: 0xfff2dd, lightI: 3.0, hemiSky: 0xb9d4ef, hemiGround: 0x2d5a5e, hemiI: 1.5,
    glint: 1.1, sparkle: 0.9, sssGain: 0.55, haloR: SUN_HALO_R, discR: SUN_R, bakeBoost: 22,
    haze: 0xa9c4d6, fogNear: 300, fogFar: 4000, bodyLight: 0.20,
  },
};
const PAL = {
  deep: hex3(LOOKS.night.deep), mid: hex3(LOOKS.night.mid), hor: hex3(LOOKS.night.hor),
  glit: hex3(LOOKS.night.glit), foam: hex3(LOOKS.night.foam),
  skyTop: hex3(LOOKS.night.skyTop), skyMid: hex3(LOOKS.night.skyMid), skyHor: hex3(LOOKS.night.skyHor),
  hill: hex3(LOOKS.night.hill),
  under: new THREE.Vector3(8 / 255, 52 / 255, 58 / 255),      // turquoise underwater
  spray: new THREE.Vector3(225 / 255, 228 / 255, 222 / 255),
  star: new THREE.Vector3(225 / 255, 235 / 255, 250 / 255),
  sss: new THREE.Vector3(0.08, 0.46, 0.43), air: new THREE.Vector3(0.26, 0.54, 0.55),
};
function setPal(look) {
  for (const k of ['deep', 'mid', 'hor', 'glit', 'foam', 'skyTop', 'skyMid', 'skyHor', 'hill']) PAL[k].copy(hex3(look[k]));
  PAL.under.set(look.under[0] / 255, look.under[1] / 255, look.under[2] / 255);
  PAL.spray.set(look.spray[0] / 255, look.spray[1] / 255, look.spray[2] / 255);
  PAL.sss.set(...look.sss); PAL.air.set(...look.air);
}
function rampSRGB(t) { // Sim A waterRamp, continuous
  const P = PAL; let a, b, f;
  if (t < 0.45) { a = P.deep; b = P.mid; f = t / 0.45; }
  else if (t < 0.8) { a = P.mid; b = P.hor; f = (t - 0.45) / 0.35; }
  else { a = P.hor; b = P.glit; f = (t - 0.8) / 0.2; }
  return new THREE.Vector3(lerp(a.x, b.x, f), lerp(a.y, b.y, f), lerp(a.z, b.z, f));
}

// ---------------------------------------------------------------------------------------------
// GLSL chunks
const GLSL_COMMON = /* glsl */`
vec3 srgb2lin(vec3 c) {
  vec3 cc = max(c, vec3(0.0));
  return mix(cc / 12.92, pow((cc + 0.055) / 1.055, vec3(2.4)), step(0.04045, cc));
}
float hash12(vec2 p) {
  p = mod(p, 4096.0);
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 x) {
  vec2 i = floor(x); vec2 f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// value noise + analytic gradient (x = value, yz = d/dx, d/dy)
vec3 vnoised(vec2 x) {
  vec2 i = floor(x); vec2 f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  float k = a - b - c + d;
  float v = a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y;
  vec2 g = du * (vec2(b - a, c - a) + k * u.yx);
  return vec3(v, g);
}
`;

// [water] Lake Coeur d'Alene by day, body colours (sRGB) against distance to shore d (world m, the depth
// proxy) and the shore field's beach mask (G). Pass 2 (owner's hexes + overhead reference): bright sandy-teal
// shallows #228a7b (~0..150 m, every shore) -> dark emerald forest-teal #0d4a44 (~130..380 m) -> #0b3d38
// (~400..900 m) -> deep glacial blue #092742 (1 km+). Long, overlapping ramps so the ~80..120 m sailing corridor
// sits on the shallow -> emerald transition; the shader adds an along-shore shoal undulation on top so the boat
// crosses depth zones as it sails. A narrow olive-tan edge off beaches only (0..~25 m).
// lakeBodyJS is the CPU twin of the GLSL lakeBody.
export const DAY_WATER = Object.freeze({
  wetSand: 0x766150, amber: 0x657a62, olive: 0x5b7c68,   // look 14: waterline #5b7c68 (was amber 0x5f6a50, olive 0x4a6e55)
           // beach shallows (G > 0) only: narrow olive-tan edge
  shallow: 0x0f5a5e, teal: 0x0b4c58, tealDeep: 0x08414f, navy: 0x063849, abyss: 0x053044,   /* look 20: dark Pacific teal (look 19: 2c6f86 2b6d83 296a80 28677d 276479); look 19: far lake = the Beer-Lambert deep body (look 18: 1f7d74 1b7a72 145f68 0f5262 0d4a5e) */   // look 17 (look 16: 2d8a7e 237470 185b63 10495a 0b3e54)
    // look 16 (look 15: 2e7a6d 27706a 1e6664 185a66 134b5c)
    // look 15: jade-teal only (look 14: 297a70 1f696b 195c6a 144e66 0f3d56)
  d: Object.freeze({ wet: [0, 3.5], amber: [2, 9], olive: [10, 26], shallow: [54, 450], teal: [450, 1200], tealDeep: [1260, 2850], navy: [3000, 5700] }),   // look 15: 3x wider (was shallow 18-150 … navy 1000-1900)
  wash: 0xf1efe4,                                                 // beach swash foam
});
// day sky reflectance: cap near the boat (the teal body reads through), cap far out, grazing lift
export const DAY_REFL = Object.freeze({ near: LOOK.waterChop?.reflNear ?? 0.45, far: 0.92, lift: 0.7 });
const dwLin = (h) => [s2l(((h >> 16) & 255) / 255), s2l(((h >> 8) & 255) / 255), s2l((h & 255) / 255)];
const dwVec = (h) => 'vec3(' + dwLin(h).map((v) => v.toFixed(6)).join(', ') + ')';
// look 39: lakeBodyJS / dwRange deleted with the GLSL lakeBody (DAY_WATER is kept for its exports only)
// [water] coarse distance to shore (world m) beyond a shore field's 255 m. The field (n x n texels over
// `size` m, values in metres, `stride` values per texel with R first) is reduced to block x block texel
// cells (cell minimum; 255 = unknown) and a 5x5 chamfer transform seeded with those minima gives
// d(p) ~ min_q (seed_q + |p - q|) (within ~2 %). Returns { data: Uint8Array m*m of metres / scale, m,
// scale } or null when no texel is below 255 m. 1024² field -> 256² (16 m cells), ~10 ms.
export function shoreFarField(src, n, stride, size, block = 4, scale = 8) {
  stride = Math.max(1, Math.round(stride));
  const m = Math.floor(n / block);
  if (m < 2 || !src || src.length < n * n * stride) return null;
  const cell = (size / n) * block, INF = 1e9, D = new Float32Array(m * m);
  let seeds = 0;
  for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) {
    let mn = 255;
    for (let j = 0; j < block; j++) {
      const row = (J * block + j) * n + I * block;
      for (let i = 0; i < block; i++) { const v = src[(row + i) * stride]; if (v < mn) mn = v; }
    }
    if (mn < 254.5) { D[J * m + I] = mn; seeds++; } else D[J * m + I] = INF;
  }
  if (!seeds) return null;
  const a = cell, b = cell * Math.SQRT2, c = cell * Math.sqrt(5);
  const K = [[-1, 0, a], [0, -1, a], [-1, -1, b], [1, -1, b], [-2, -1, c], [2, -1, c], [-1, -2, c], [1, -2, c]];
  const pass = (s) => {
    for (let jj = 0; jj < m; jj++) {
      const J = s > 0 ? jj : m - 1 - jj;
      for (let ii = 0; ii < m; ii++) {
        const I = s > 0 ? ii : m - 1 - ii;
        let d = D[J * m + I];
        for (const [di, dj, w] of K) {
          const x = I + s * di, y = J + s * dj;
          if (x < 0 || y < 0 || x >= m || y >= m) continue;
          const v = D[y * m + x] + w;
          if (v < d) d = v;
        }
        D[J * m + I] = d;
      }
    }
  };
  pass(1); pass(-1);
  const data = new Uint8Array(m * m);
  for (let k = 0; k < m * m; k++) data[k] = Math.min(255, Math.round(D[k] / scale));
  return { data, m, scale };
}

// [water] day look: gradient (Perlin) noise with analytic derivatives for the two micro-normal
// layers, the lake palette against distance to shore, and the atmosphere's PMREM sky reflection.
const GLSL_DAYWATER = /* glsl */`
uniform float uDetail;        // 1 by day: the two gradient-noise ripple layers
uniform vec2 uDetailAmp;      // slope amplitude of layer A (1.7 m) and B (0.42 m)
uniform float uAtmOn;         // 1 by day with an atmosphere set (createAtmosphere)
uniform float uTM;            // 1: ACES filmic for the reflected sky radiance, 2: AgX (look 18)
uniform float uAtmExposure;
uniform float uReflClamp;     // cap on reflected sky radiance (no fireflies)
uniform float uReflMax;       // day reflectance cap far out (>= 1.5 km) and near the boat (<= 150 m)
uniform float uReflNear;
uniform float uReflLift;      // grazing-angle lift of the reflected ray by the slope spread
uniform vec3 uAtmHor;         // display-referred linear horizon / zenith (fallback without a PMREM)
uniform vec3 uAtmZen;
uniform vec3 uHillLin;        // mountains seen in the reflection, display-referred linear
uniform float uFogWarm;       // look pass 08: fog warms looking toward the sun
uniform vec3 uFogLin;         // FogExp2 colour (display-referred linear) and density per metre
uniform float uFogDen;
uniform float uFwFogOn;
uniform vec3 uFwFogNear;
uniform vec3 uFwFogMid;
uniform vec3 uFwFogFar;
uniform vec2 uFwFogBands;
uniform float uDayHaze;       // terrain's day height haze (per m) on top of FogExp2, and its scale height (m)
uniform float uHazeH;
uniform float uSunGain;
uniform sampler2D uShore;     // R: distance to shore in world metres (x uShoreXf.w); G: beach mask (0 if absent)
uniform vec4 uShoreXf;        // world origin x, z, size (m), value scale
uniform float uShoreOn;
uniform sampler2D uShoreFar;  // coarse distance to shore beyond R's 255 m (x uShoreFarOn, metres), env-built
uniform float uShoreFarOn;    // 0: none
#ifdef WATER_SUNSHADOW
// [water] 'high' only: the sun's shadow map (three's packed-RGBA depth) on the near water, by day
uniform sampler2D uSunShadow;
uniform mat4 uSunShadowM;     // light.shadow.matrix (world -> shadow uv/depth)
uniform vec4 uSunShadowP;     // on, depth bias, texel (1 / map size), -
float wUnpackDepth(vec4 v) { return dot(v, (255.0 / 256.0) / vec4(16777216.0, 65536.0, 256.0, 1.0)); }
float sunShadowR(vec3 wp, float rad);
float sunShadow(vec3 wp) { return sunShadowR(wp, 1.5); }
// look 39: rad = tap spacing in shadow-map texels (1.5 at the surface, growing with depth under water)
float sunShadowR(vec3 wp, float rad) {
  vec4 sc = uSunShadowM * vec4(wp, 1.0);
  sc.xyz /= sc.w;
  sc.z += uSunShadowP.y;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0) return 1.0;
  sc.z = min(sc.z, 0.9999);   // long low-sun shadows land beyond the boat box's far plane: keep them (only boat casters are in the map)
  float s = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    s += step(sc.z, wUnpackDepth(texture2D(uSunShadow, sc.xy + vec2(float(i), float(j)) * rad * uSunShadowP.z)));
  }
  float edge = smoothstep(0.0, 0.06, min(min(sc.x, 1.0 - sc.x), min(sc.y, 1.0 - sc.y)));
  return mix(1.0, s / 9.0, edge);
}
// pass 5: the shoreline map (shadows.js cascade B: terrain, conifers, landmarks) on the near water
uniform sampler2D uWideShadow;
uniform mat4 uWideShadowM;
uniform vec4 uWideShadowP;    // on, depth bias, texel, edge fade
float wideShadowR(vec3 wp, float rad);
float wideShadow(vec3 wp) { return wideShadowR(wp, 1.25); }
float wideShadowR(vec3 wp, float rad) {   // look 39: radius in texels, as sunShadowR
  if (uWideShadowP.x < 0.5) return 1.0;
  vec4 sc = uWideShadowM * vec4(wp, 1.0);
  sc.xyz /= sc.w;
  sc.z += uWideShadowP.y;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float s = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    s += step(sc.z, wUnpackDepth(texture2D(uWideShadow, sc.xy + vec2(float(i), float(j)) * rad * uWideShadowP.z)));
  }
  float edge = smoothstep(0.0, max(uWideShadowP.w, 1e-3), min(min(sc.x, 1.0 - sc.x), min(sc.y, 1.0 - sc.y)));
  return mix(1.0, s / 9.0, edge);
}
#endif
#ifdef USE_ATM_ENV
uniform sampler2D uEnvMap;
uniform float uAtmEnvOn;   // perf 02: 0 until the env map exists (the defines are set once, up front)
#include <cube_uv_reflection_fragment>
#endif
vec2 ghash(vec2 p) {
  float h = hash12(p) * 6.2831853;
  return vec2(cos(h), sin(h));
}
// 2D gradient noise, quintic fade; x = value (about -0.7..0.7), yz = gradient
vec3 gnoised(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec2 ga = ghash(i);
  vec2 gb = ghash(i + vec2(1.0, 0.0));
  vec2 gc = ghash(i + vec2(0.0, 1.0));
  vec2 gd = ghash(i + vec2(1.0, 1.0));
  float va = dot(ga, f);
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));
  float k = va - vb - vc + vd;
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  vec2 g = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(vb, vc) - va);
  return vec3(v, g);
}
// one ripple layer: wavelength lam (m) along dir, drifting at speed (m/s); two skewed copies so the
// pattern evolves instead of sliding. Fades out (into the glint variance) below the pixel footprint.
vec2 detailLayer(vec2 p, vec2 dir, float lam, float speed, float amp, float foot, inout float var) {
  float f = 1.0 - smoothstep(0.2 * lam, 0.55 * lam, foot);
  var += (1.0 - f) * amp * amp;
  if (f <= 0.0) return vec2(0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 q = vec2(dot(p, dir), dot(p, perp)) / lam;
  float tt = uTime * speed / lam;
  vec3 a = gnoised(q - vec2(tt, 0.0));
  vec3 b = gnoised(q * 1.37 + vec2(-0.71 * tt, 0.23 * tt) + 19.7);
  vec2 g = 0.6 * (a.yz + 0.55 * b.yz);
  return f * amp * (g.x * dir + g.y * perp);
}
vec3 atmTone(vec3 e) {
  if (uTM < 0.5) return clamp(e * uAtmExposure, 0.0, 1.0);
  if (uTM > 1.5) {   // look 18: three r160 AgX (day)
    const mat3 S2R = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
    const mat3 R2S = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
    const mat3 AI = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const mat3 AO = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    vec3 a = AI * (S2R * e * uAtmExposure);
    a = clamp((log2(max(a, 1e-10)) + 12.47393) / 16.499999, 0.0, 1.0);
    vec3 a2 = a * a, a4 = a2 * a2;
    a = 15.5 * a4 * a2 - 40.14 * a4 * a + 31.96 * a4 - 6.868 * a2 * a + 0.4298 * a2 + 0.1191 * a - 0.00232;
    return clamp(R2S * pow(max(AO * a, 0.0), vec3(2.2)), 0.0, 1.0);
  }
  const mat3 ACESIn = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOut = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  vec3 v = ACESIn * (e * uAtmExposure / 0.6);
  v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  return clamp(ACESOut * v, 0.0, 1.0);
}
// reflected sky, display-referred linear
vec3 atmSky(vec3 r, float rough) {
  #ifdef USE_ATM_ENV
  if (uAtmEnvOn > 0.5) {
    vec3 e = textureCubeUV(uEnvMap, r, rough).rgb;
    return atmTone(min(e, vec3(uReflClamp)));
  }
  #endif
  return mix(uAtmHor, uAtmZen, smoothstep(0.0, 0.6, r.y));
}
// look 39: lakeBody (the painted shore-distance bands) deleted: the physical body (DW_GLSL woBody) colours the whole lake
`;

const GLSL_WAVES = /* glsl */`
#define NW ${NW}
uniform vec4 uWaveA[NW];   // dir.x, dir.z, k, omega
uniform vec4 uWaveB[NW];   // amp, horizontal amp, phase, wavelength
uniform float uTime;
// Gerstner displacement of the undisplaced point p; waves shorter than ~2x spacing fade out.
vec3 waveDisp(vec2 p, float spacing) {
  vec3 d = vec3(0.0);
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i];
    vec4 B = uWaveB[i];
    float f = 1.0 - smoothstep(0.22 * B.w, 0.45 * B.w, spacing);
    float th = A.z * dot(A.xy, p) - A.w * uTime + B.z;
    float s = sin(th);
    float c = cos(th);
    d.x -= f * B.y * A.x * s;
    d.z -= f * B.y * A.y * s;
    d.y += f * B.x * c;
  }
  return d;
}
// surface height at world xz (inverts the horizontal displacement; same as the CPU waterHeightAt)
float waveHeightAt(vec2 x) {
  vec2 p = x;
  vec3 d = waveDisp(p, 0.0);
  p = x - d.xz; d = waveDisp(p, 0.0);
  p = x - d.xz; d = waveDisp(p, 0.0);
  return d.y;
}
`;

const GLSL_WAVE_NORMAL = /* glsl */`
// per-pixel Gerstner normal; waves too small for the pixel footprint are dropped and their slope
// variance returned so the glitter lobe widens smoothly with distance instead of aliasing.
vec3 waveNormal(vec2 p, float foot, out float fadedVar) {
  vec3 n = vec3(0.0, 1.0, 0.0);
  fadedVar = 0.0;
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i];
    vec4 B = uWaveB[i];
    float f = 1.0 - smoothstep(0.3 * B.w, 0.7 * B.w, foot);
    float th = A.z * dot(A.xy, p) - A.w * uTime + B.z;
    float s = sin(th);
    float c = cos(th);
    float ka = A.z * B.x;
    // look 39 (fix 5): short-crested sea in the shading normal only (the displaced surface and the physics are
    // untouched): each wave's slope varies ±${Math.round(WO.crestNoise * 100)} % along its crest (noise cells ${WO.crestLen} wavelengths along,
    // 6 across, drifting), and the long components (${WO.longFrom}–${WO.longTo} m) lose up to ${Math.round(WO.longDamp * 100)} % of their share
    vec2 cq = vec2(dot(p, vec2(-A.y, A.x)) / (${WO.crestLen.toFixed(3)} * B.w), dot(p, A.xy) / (6.0 * B.w)) + vec2(float(i) * 7.13, uTime * 0.03);
    float wgt = f * (1.0 + ${WO.crestNoise.toFixed(3)} * (2.0 * vnoise(cq) - 1.0)) * (1.0 - ${WO.longDamp.toFixed(3)} * smoothstep(${WO.longFrom.toFixed(2)}, ${WO.longTo.toFixed(2)}, B.w));
    n.x += wgt * ka * A.x * s;
    n.z += wgt * ka * A.y * s;
    n.y -= wgt * A.z * B.y * c;
    fadedVar += (1.0 - f) * 0.5 * ka * ka;
  }
  return normalize(n);
}
`;

const GLSL_SKY = /* glsl */`
uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyHor;
uniform vec3 uFarWater;
uniform float uBodyLight;     // pass 3: slope-lit share of the body colour (night 0.07: the reflection carries it)
uniform vec3 uPalDeep;
uniform vec3 uMoonDir;
uniform float uHaloR;
uniform float uDay;          // 0 night (moon), 1 day (sun)
uniform vec3 uHill;          // far-shore colour (sRGB)
uniform float uRidge;        // 0 none, 1 procedural, 2 measured horizon profile
uniform sampler2D uHorizon;  // 720 azimuth bins: elevation of the skyline, deg / 12
float ridgeDeg(float az) {
  if (uRidge > 1.5) return texture2D(uHorizon, vec2(az / 6.2831853 + 0.5, 0.5)).r * 12.0;
  return 0.75 + 0.40 * sin(az * 3.0 + 0.8) + 0.25 * sin(az * 7.0 + 1.7) + 0.12 * sin(az * 17.0 + 0.3) + 0.05 * sin(az * 43.0 + 2.1);
}
// sky colour in sRGB for a world direction (no stars, no moon disc)
vec3 skyBase(vec3 d) {
  float el = degrees(asin(clamp(d.y, -1.0, 1.0)));
  if (el < 0.0) {
    return mix(uFarWater, uPalDeep, smoothstep(0.0, 14.0, -el));
  }
  float u = clamp(el / 32.0, 0.0, 1.0);
  vec3 c = u < 0.35 ? mix(uSkyHor, uSkyMid, smoothstep(0.0, 1.0, u / 0.35)) : mix(uSkyMid, uSkyTop, (u - 0.35) / 0.65);
  // horizon haze, Sim A rgba(140,170,205,0.14) at night, a paler band by day
  c = mix(c, mix(vec3(0.549, 0.667, 0.804), vec3(0.86, 0.91, 0.95), uDay), mix(0.14, 0.35, uDay) * (1.0 - smoothstep(0.0, 2.4 + 3.0 * uDay, el)));
  if (uRidge < 0.5) return c;
  // far shore silhouettes
  float az = atan(d.z, d.x);
  float h1 = ridgeDeg(az);
  vec3 hillA = mix(uHill, uSkyHor, mix(0.22, 0.30, uDay));
  float aa = max(fwidth(el), 0.03);
  c = mix(c, hillA, 1.0 - smoothstep(h1 - aa, h1 + aa, el));
  if (uRidge < 1.5) {
    float h2 = 0.55 * ridgeDeg(az * 1.0 + 2.0) - 0.05;
    vec3 hillB = mix(uHill * 1.6, uSkyHor, 0.12);
    c = mix(c, hillB, 1.0 - smoothstep(h2 - 0.04, h2 + 0.04, el));
  }
  return c;
}
float moonAng(vec3 d) {
  return atan(length(cross(d, uMoonDir)), dot(d, uMoonDir));
}
// Sim A halo: radial gradient 0.75 -> 0.20 (at 0.3) -> 0, plus a faint wide glow. rgb sRGB, a alpha.
vec4 haloCol(float ang) {
  float r = ang / uHaloR;
  float a = r < 0.3 ? mix(0.55, 0.14, smoothstep(0.0, 0.3, r)) : 0.14 * (1.0 - smoothstep(0.3, 1.0, r));
  vec3 c = mix(vec3(0.914, 0.933, 0.961), vec3(0.824, 0.871, 0.941), smoothstep(0.0, 0.3, r));
  a += 0.04 * exp(-ang / 0.35);
  // sun: a bright warm core and a wide soft glow
  c = mix(c, mix(vec3(1.0, 0.98, 0.93), vec3(1.0, 0.95, 0.85), smoothstep(0.0, 0.4, r)), uDay);
  a = mix(a, 0.85 * exp(-r * 5.0) + 0.25 * exp(-r * 1.4), uDay);
  return vec4(c, clamp(a, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------------------------
// Shaders
const SKY_VS = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
}
`;
const SKY_FS = /* glsl */`
${GLSL_COMMON}
${GLSL_SKY}
uniform float uMoonR;
uniform float uMoonBoost;
uniform float uUnder;
uniform vec3 uUnderCol;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float ang = moonAng(d);
  float aa = max(fwidth(ang), 1e-5);
  vec3 c = skyBase(d);
  vec4 h = haloCol(ang);
  c = mix(c, h.rgb, h.a * smoothstep(-0.01, 0.02, d.y));
  // moon disc with the two Sim A maria
  float disc = 1.0 - smoothstep(uMoonR - aa, uMoonR + aa, ang);
  vec3 ex = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
  vec3 ey = cross(ex, uMoonDir);
  vec2 q = vec2(dot(d, ex), dot(d, ey)) / uMoonR;
  float m1 = 1.0 - smoothstep(0.14, 0.30, length(q - vec2(-0.35, 0.35)));
  float m2 = 1.0 - smoothstep(0.10, 0.24, length(q - vec2(0.35, -0.35)));
  float limb = 1.0 - 0.12 * smoothstep(0.6, 1.0, length(q));
  vec3 mc = mix(vec3(0.86, 0.88, 0.91), vec3(0.70, 0.74, 0.80), 0.35 * max(m1, m2)) * limb;
  mc = mix(mc, vec3(1.0, 0.99, 0.96), uDay);
  c = mix(c, mc, disc * 0.98);
  vec3 lin = srgb2lin(c) + srgb2lin(mc) * disc * (uMoonBoost - 1.0);
  if (uUnder > 0.5) lin = srgb2lin(uUnderCol);
  gl_FragColor = linearToOutputTexel(vec4(lin, 1.0));
}
`;

const STAR_VS = /* glsl */`
attribute float aMag;
attribute float aPhase;
attribute float aRate;
uniform float uTime;
uniform float uPixelRatio;
uniform vec3 uMoonDir;
uniform float uHaloR;
varying float vB;
void main() {
  vec3 d = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
  float tw = 1.0 - 0.5 * (1.0 - 0.6 * aMag) * (0.5 + 0.5 * sin(uTime * aRate + aPhase));
  float el = degrees(asin(clamp(d.y, -1.0, 1.0)));
  float hz = smoothstep(${LOOK.night.starsHorizonFade[0].toFixed(3)}, ${LOOK.night.starsHorizonFade[1].toFixed(3)}, d.y);   // look 09: fade into the horizon haze (was 2.5°–10°)
  float ang = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
  float mf = smoothstep(uHaloR * 0.5, uHaloR * 2.0, ang);
  vB = (0.22 + 0.78 * aMag) * tw * hz * mf;
  gl_PointSize = (1.0 + 1.7 * aMag) * uPixelRatio;
}
`;
const STAR_FS = /* glsl */`
${GLSL_COMMON}
uniform vec3 uStarCol;
varying float vB;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c) * 4.0;
  if (r2 > 1.0) discard;
  float a = 1.0 - r2;
  a *= a;
  gl_FragColor = linearToOutputTexel(vec4(srgb2lin(uStarCol) * vB * a, 1.0));
}
`;

const GLSL_WAKE = /* glsl */`
uniform sampler2D uWake;
uniform vec2 uWakeOrigin;
uniform float uWakeSize;
uniform float uWakeTexel;
uniform float uWakeOn;
vec2 wakeUV(vec2 xz) { return (xz - uWakeOrigin) / uWakeSize; }
float wakeMask(vec2 uv) {
  vec2 e = min(uv, 1.0 - uv);
  return uWakeOn * smoothstep(0.0, 0.15, min(e.x, e.y));   // look 27: fades to 0 well before the wake field's edge (was 0.04)
}
`;

const WATER_VS = /* glsl */`
#define SW_FADE ${(LOOK.waves?.shoreFade ?? 8).toFixed(2)}
#define VS_DEPTHFADE ${WAVE_SPECTRUM !== 'classic' && (LOOK.lakebed.bathy.reach ?? 0) > 0 ? 1 : 0}
#define VB_REACH ${(LOOK.lakebed.bathy.reach || 165).toFixed(3)}
#define VB_CH ${LOOK.lakebed.bathy.channel.toFixed(3)}
${GLSL_WAVES}
${GLSL_WAKE}
attribute float aSpacing;
uniform vec2 uGridOffset;
varying vec3 vWorld;
varying vec2 vXZ;
varying float vViewZ;
varying float vWaveHeight;      // look 27: Gerstner (+ wake) height, m
varying float vWaveSteepness;   // look 27: 1 − Jacobian of the horizontal displacement (folding crests → 1)
uniform float uWindSpeed;       // look 27: true wind, knots (read-only from the sim)
uniform sampler2D uShore;       // look 30: shore distance field (also in the FS), for the beach fade below
uniform vec4 uShoreXf;
uniform float uShoreOn;
${BATHY_GLSL}
float vsShoreK(vec2 q) {        // look 30: 0 at the waterline → 1 by SW_FADE m offshore (drawn waves only; physics untouched)
  if (uShoreOn < 0.5) return 1.0;
  vec2 suv = (q - uShoreXf.xy) / uShoreXf.z + 0.5;
  vec2 se = min(suv, 1.0 - suv);
  float inF = smoothstep(0.0, 0.1, min(se.x, se.y));
  float dn = texture2D(uShore, clamp(suv, 0.0, 1.0)).r * uShoreXf.w;
  #if VS_DEPTHFADE
  // look 35: the swells fade to 0 where the water is under ${SHALLOW_FADE} m deep (waves.js depthFadeOf, the lakebed's own
  // bathymetry: the eased 0 → channel curve over the reach)
  float dep = bathyCurve(dn);   // look 36: the shelf profile
  return mix(1.0, smoothstep(0.0, ${SHALLOW_FADE.toFixed(2)}, dep), inF);
  #else
  return mix(1.0, smoothstep(0.3, SW_FADE, dn), inF);
  #endif
}
void main() {
  vec2 p = position.xz + uGridOffset;
  float shK = vsShoreK(p);
  vec3 d = waveDisp(p, aSpacing) * shK;
  vXZ = p;
  vWorld = vec3(p.x + d.x, d.y, p.y + d.z);
  { // look 27: Jacobian of the Gerstner horizontal displacement by finite differences (0.35 m)
    vec3 dx = waveDisp(p + vec2(0.35, 0.0), aSpacing) * shK, dz = waveDisp(p + vec2(0.0, 0.35), aSpacing) * shK;
    float jxx = 1.0 + (dx.x - d.x) / 0.35, jzz = 1.0 + (dz.z - d.z) / 0.35, jxz = (dz.x - d.x) / 0.35, jzx = (dx.z - d.z) / 0.35;
    vWaveSteepness = clamp(1.0 - (jxx * jzz - jxz * jzx), 0.0, 1.0);
  }
  #ifdef USE_WAKE
  {
    vec2 wuv = wakeUV(vWorld.xz);
    float wh = textureLod(uWake, clamp(wuv, 0.0, 1.0), 0.0).r;
    // only where the grid can carry it (the grid is finest near the camera)
    vWorld.y += wh * wakeMask(wuv) * (1.0 - smoothstep(0.25, 0.8, aSpacing));
  }
  #endif
  vWaveHeight = vWorld.y;
  // the far lake drops below the horizon with the earth's curvature (with refraction, k = 0.13)
  vec2 dc = vWorld.xz - cameraPosition.xz;
  vWorld.y -= dot(dc, dc) * 9.76e-8; // 0.87/(2·R·WORLD_SCALE): same scaled-earth drop as terrain.js
  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;
// look pass 11: depth-buffer water (LOOK.depthWater), inlined into the shader as constants
const DW = LOOK.depthWater, GH = LOOK.glintHDR;
const f3 = (a) => 'vec3(' + a.map((v) => (+v).toFixed(6)).join(', ') + ')';
const f2 = (a) => a.map((v) => (+v).toFixed(3)).join(', ');
const DW_GLSL = /* glsl */`
uniform vec3 uAbsorption;          // look 27: Beer-Lambert coefficients (1/m), LOOK.depthWater.absorption
uniform vec3 uShallowTint;         // look 31: 0–2.5 m clear aqua over sand (linear #2ec4b6)
uniform vec3 uMidTealColor;        // look 31: 2.5–7.5 m emerald-teal (linear #0c8c8e)
uniform vec3 uDeepEdgeColor;       // look 31: 7.5 m+ dark sapphire-navy (linear #03243b)
varying float vWaveHeight;
varying float vWaveSteepness;
uniform float uWindSpeed;          // look 27: true wind, knots (env.update reads S.wind.tws, m/s, ÷ KT)
uniform float uRippleTime;         // look 27: ripple clock, advanced at mix(0.45, 1.35, windFactor) × real time
uniform vec3 uSSSColor;            // look 27: crest SSS colour (linear #19e0c8)
uniform float uSSSIntensity;
float windFactor() { return clamp((uWindSpeed - 4.0) / 16.0, 0.0, 1.0); }
float crestMaskF() { return clamp(vWaveHeight * 1.4 + vWaveSteepness * 0.8, 0.0, 1.0); }   // look 30: sssMask = height·1.4 + (1 − J)·0.8 (SSS and crest foam)
#define DW_ABS uAbsorption
#define DW_VG1 ${(DW.volume?.midRate ?? 0.24).toFixed(4)}   // look 43: shallow -> mid tint rate (per m of path)
#define DW_VG2 ${(DW.volume?.deepRate ?? 0.085).toFixed(4)}   // look 43: mid -> deep rate (per m of path); lower = gentler
#define DW_VDIST ${(DW.volume?.distDarken ?? 0.45).toFixed(3)}   // look 43: extra deep share far from the camera (55-220 m)
#define DW_SCAT ${DW.scatter.toFixed(4)}
#define DW_SHELF ${DW.shelf.toFixed(4)}
#define DW_BED_DEEP ${dwVec(DW.bedDeep)}
#define DW_FADE0 ${DW.fadeStart.toFixed(1)}
#define DW_FADE1 ${DW.fadeEnd.toFixed(1)}
#define DW_REFR ${DW.refraction.toFixed(4)}
#define DW_RMARG ${(DW.refrMargin ?? 0.08).toFixed(3)}
#define DW_CSTR ${(DW.caustics.strength * (DW.caustics.shallowBoost ?? 1)).toFixed(3)}   // look 29: × 1.35 in the 0–6 m band (caustics end at maxDepth 6)
#define CAU_WEEDCUT ${(DW.caustics.weedCut ?? 0).toFixed(3)}
#define CAU_SANDLIT ${dwVec(LOOK.lakebed.floor?.shallow ?? LOOK.lakebed.paleSand)}
#define DW_CSCALE ${DW.caustics.scale.toFixed(3)}
#define DW_CSPEED ${DW.caustics.speed.toFixed(3)}
#define DW_CMAX ${DW.caustics.maxDepth.toFixed(2)}
#define DW_CNEAR ${DW.caustics.near.toFixed(1)}
#define DW_SSS ${dwVec(DW.sss.color)}
#define DW_SSSK ${DW.sss.strength.toFixed(3)}
#define DW_GLOW ${(DW.shallowGlow ?? 0).toFixed(3)}
#define DW_SCAT_SH ${DW.scatterShallow.toFixed(4)}
#define DW_CLEAR ${DW.clearTo.toFixed(2)}
#define DW_BNOISE ${DW.bedNoise.toFixed(3)}
#define DW_CW ${DW.caustics.width.toFixed(3)}
#define DW_DEEPB ${DW.deepTop != null ? dwVec(DW.deepTop) : f3(DW.deepBody ?? [0.025, 0.16, 0.24])}
#define DW_DEEPB2 ${DW.deepBottom != null ? dwVec(DW.deepBottom) : f3(DW.deepBody ?? [0.025, 0.16, 0.24])}
#define DW_DEEPZ ${f2(DW.deepRange ?? [4, 14])}
#define DW_PHYS ${DW.physical ? 1 : 0}
// look 26: caustic tint (luminance-normalised, so strength stays put) and depth attenuation
#define CAU_TINT ${DW.caustics.warmTint ? f3(DW.caustics.warmTint) : (() => { const c = dwLin(DW.caustics.tint ?? 0xffffff); const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return f3(c.map((v) => v / Math.max(l, 1e-4))); })()}
#define CAU_MEAN ${(DW.caustics.mean ?? 0.2).toFixed(3)}
#define CAU_CONTRAST ${(DW.caustics.contrast ?? 1).toFixed(3)}
#define CAU_OBJ ${(DW.caustics.bedOnly ?? 1).toFixed(3)}
#define CAU_ATT ${(DW.caustics.attenuation ?? 0.75).toFixed(3)}
// look 26: crest glow, lacy shore foam, crest whitecaps, grazing slate reflections
#define SSS_GLOW ${f3(LOOK.water.crestGlow?.color ?? [0, 0, 0])}
#define SSS_GLOWK ${(LOOK.water.crestGlow?.strength ?? 0).toFixed(3)}
#define SH_LACE ${(LOOK.foam.shoreLace?.strength ?? 0).toFixed(3)}
#define SH_LACE_D ${(LOOK.foam.shoreLace?.depth ?? 0.4).toFixed(3)}
#define SH_WET ${dwVec(LOOK.foam.shoreLace?.wetSand ?? 0x8f7a58)}
#define CAP_STEEP ${(LOOK.foam.crestCaps?.steepness ?? 0.35).toFixed(3)}
#define CAP_K ${(LOOK.foam.crestCaps?.strength ?? 0).toFixed(3)}
#define GZ_SLATE ${dwVec(LOOK.water.grazingSlate?.color ?? 0x7ba1b8)}
#define GZ_SLATEK ${(LOOK.water.grazingSlate?.mix ?? 0).toFixed(3)}
#define BA_SD ${LOOK.lakebed.bathy.shelfDepth.toFixed(3)}
#define BA_SW ${LOOK.lakebed.bathy.shelfWidth.toFixed(3)}
#define BA_CH ${LOOK.lakebed.bathy.channel.toFixed(3)}
#define BA_CA ${LOOK.lakebed.bathy.channelAt.toFixed(3)}
#define BA_K ${(() => { const B = LOOK.lakebed.bathy; return (B.smooth === false ? 0 : -B.shelfWidth / Math.log(1 - B.shelfDepth / B.channel)).toFixed(3); })()}
// look 23: the same smooth bathymetry as terrain.js bathyDepth (no bar / undulation): channel·(1 − e^(−d/K))
#define BA_REACH ${(LOOK.lakebed.bathy.reach ?? 0).toFixed(3)}
${BATHY_GLSL}
float baDepth(float d) {
  if (BA_REACH > 0.0) return bathyCurve(d);   // look 35/36: terrain.js bathyCurve
  return BA_K > 0.0 ? BA_CH * (1.0 - exp(-max(d, 0.0) / max(BA_K, 1e-3)))
                    : BA_SD * min(d / BA_SW, 1.0) + (BA_CH - BA_SD) * clamp((d - BA_SW) / (BA_CA - BA_SW), 0.0, 1.0);
}
// look 26: Beer-Lambert with a clear shallow band (absorption eased in over ~DW_SHZ m by an exponential, no threshold),
// and a deep in-scatter colour that settles exponentially past DW_DEEPZ.x (no smoothstep band edge)
#define DW_SHK ${(DW.shallowClear ?? 0).toFixed(3)}
#define DW_SHZ ${(DW.shallowClearDepth ?? 1.5).toFixed(3)}
vec3 dwTr(float d) { return exp(-d * DW_ABS); }   // look 27: strictly exp(-depth · absorption) (v37's clear-shallow easing removed)
// look 31: three-zone volume scatter (replaces look 29–30's two-colour exp blend): shallow aqua → mid teal over
// smoothstep(1.2, 5.5 m), → deep navy over smoothstep(5, 14 m), deepened toward the far lake (45–180 m from the camera),
// lit from within by (0.65 + 0.35·max(L.y, 0.15)). It is the in-scatter term only: body = bed·T + scatter·(1 − T)
// look 33: continuous exponential ramps, no smoothstep shelf: mid weight 1 − exp(−k_mid d), deep 1 − exp(−k_deep d), and the
// far-lake deepening 1 − exp(−(h − 30 m)/80 m) of the horizontal distance h
#define DW_KMID ${(DW.scatterRamp?.mid ?? 0.3).toFixed(4)}
#define DW_KDEEP ${(DW.scatterRamp?.deep ?? 0.1).toFixed(4)}
#define DW_SCATS ${(DW.scatterRamp?.strength ?? 0.22).toFixed(4)}
vec3 dwDeep(float d) {
  vec3 sc = mix(uShallowTint, uMidTealColor, 1.0 - exp(-d * DW_KMID));
  sc = mix(sc, uDeepEdgeColor, 1.0 - exp(-d * DW_KDEEP));
  sc = mix(sc, uDeepEdgeColor * 0.85, (1.0 - exp(-max(length(vWorld.xz - cameraPosition.xz) - 30.0, 0.0) / 80.0)) * 0.55);
  return sc * (0.65 + 0.35 * max(uMoonDir.y, 0.15));
}
// look 35: ONE water body, near and far (Grant's Lake CdA optics, refractiveWater.js's model): T = exp(−absorb·t) over the
// refracted-ray thickness t (Snell: the ray in water is never flatter than ~49°), volume = shallow olive-emerald → mid
// emerald-jade (1 − e^(−0.24 t)) → deep teal-navy (1 − e^(−0.085 t) + distance darkening), body = bed·T + volume·(1 − T).
// The near depth-buffer model and the far physical body used two different scatter terms (1 − e^(−0.22 d) vs 1 − T), so
// the bright near water met the dark far body as a hard curved line around the camera (DW fade, 150–300 m): gone.
float dwThick(float d, float vy) { float ct = sqrt(max(1.0 - (1.0 - vy * vy) / 1.7689, 0.3)); return min(max(d, 0.0) / ct, 60.0); }
// look 39 (brief 1.4): per-channel absorption and scattering, preset '${Object.keys(WO.presets).find((k) => WO.presets[k] === WO.preset)}' (waterOptics.js DAY_WATER_OPTICS, JS twin
// waterColorJS). Lv = the view ray's path in the water, Ls = depth / sunRefr.y the sun's path down to the bed:
// Tv = e^(−σ·Lv), Tb = e^(−σ·(Lv + Ls)), body = bed · Tb + scatter(d) · (1 − Tv). scatter(d): the preset colour × a bed-lit
// glow (shallow water over a sunlit floor scatters more light), settling to the deep colour over smoothstep(6, 30 m).
#define WO_SIG vec3(${WO.preset.sigma.map((v) => v.toFixed(4)).join(', ')})
#define WO_SCAT ${woVec(WO.preset.scatter)}
#define WO_DEEP ${woVec(WO.preset.deep)}
// night (moonlit) deep colour (NIGHT_WATER_OPTICS, same preset key as the day set): the far deep tint below mixes
// day/night by uDay. The DW body night values are switched in setTimeOfDay below.
#define WO_DEEP_N ${woVec(WO_N.preset.deep)}
#define WO_GLOW ${WO.preset.glow.toFixed(4)}
#define WO_GLOWTO ${WO.preset.glowTo.toFixed(3)}
#define WO_D0 ${WO.deepFrom.toFixed(2)}
#define WO_D1 ${WO.deepTo.toFixed(2)}
#define WO_IOR ${WO.ior.toFixed(4)}
vec3 woScatter(float d) {
  vec3 s = WO_SCAT * (1.0 + (WO_GLOW - 1.0) * (1.0 - smoothstep(0.0, WO_GLOWTO, d)));
  return mix(s, WO_DEEP, smoothstep(WO_D0, WO_D1, d));
}
float woSunY() { float c2 = 1.0 - uMoonDir.y * uMoonDir.y; return sqrt(max(1.0 - c2 / (WO_IOR * WO_IOR), 0.05)); }   // refracted sun, cos from vertical
float woLit() { return 0.65 + 0.35 * max(uMoonDir.y, 0.15); }   // the column's in-scatter follows the sun's height (as look 31–36)
vec3 woBody(vec3 bed, float d, float Lv) {
  d = max(d, 0.0); Lv = clamp(Lv, 0.0, 120.0);
  vec3 Tv = exp(-WO_SIG * Lv), Tb = exp(-WO_SIG * (Lv + d / woSunY()));
  return bed * Tb + woScatter(d) * woLit() * (1.0 - Tv);
}
// look 35's signature kept (the far body and every caller): view path = the refracted thickness
// look 43 (Grant: live build's gentle gradient back): the body is look 35/36's smooth Beer-Lambert + 3-zone volume again
// (shallow tint -> mid teal over 1 - e^(-0.24 t), -> deep edge over 1 - e^(-0.085 t) + distance darkening), no smoothstep
// drop to a saturated deep colour. dwBodyT takes the path length t directly (the near model passes the refracted ray's).
// Controls: uAbsorption (LOOK.depthWater.absorption), uShallowTint / uMidTealColor / uDeepEdgeColor (LOOK.depthWater, tintMul).
vec3 dwVolume(float t) {
  float hd = length(vWorld.xz - cameraPosition.xz);
  float g1 = 1.0 - exp(-t * DW_VG1), g2 = 1.0 - exp(-t * DW_VG2), dd = smoothstep(55.0, 220.0, hd) * DW_VDIST;
  vec3 v = mix(uShallowTint, uMidTealColor, g1);
  v = mix(v, uDeepEdgeColor, clamp(g2 + dd, 0.0, 1.0));
  return v * (0.65 + 0.35 * max(uMoonDir.y, 0.15));
}
vec3 dwBodyT(vec3 bed, float d, float t) { t = clamp(t, 0.0, 120.0); vec3 T = exp(-DW_ABS * t); return bed * T + dwVolume(t) * (1.0 - T); }
vec3 dwBody(vec3 bed, float d, float vy) { return dwBodyT(bed, d, dwThick(d, vy)); }
// look 35: the lakebed floor's own depth ramp (terrain.js LOOK.lakebed.floor): what the far body and the unmeasured
// bed show, so they match the drawn floor (wet golden-ochre sand → dark olive silt past ~5 m)
vec3 lbFloorCol(float dd) {
  vec3 c = mix(${dwVec(LOOK.lakebed.floor?.shore ?? 0x8f7b56)}, ${dwVec(LOOK.lakebed.floor?.shallow ?? 0x8f7b56)}, 1.0 - exp(-dd * ${(LOOK.lakebed.floor?.shoreK ?? 3).toFixed(3)}));
  c = mix(c, ${dwVec(LOOK.lakebed.floor?.deepSand ?? 0x5d5a3f)}, 1.0 - exp(-max(dd - ${(LOOK.lakebed.floor?.deepSandFrom ?? 2).toFixed(2)}, 0.0) * ${(LOOK.lakebed.floor?.deepSandK ?? 0.45).toFixed(3)}));
  return mix(c, ${dwVec(LOOK.lakebed.floor?.silt ?? 0x223023)}, 1.0 - exp(-max(dd - ${(LOOK.lakebed.floor?.siltFrom ?? 2.5).toFixed(2)}, 0.0) * ${(LOOK.lakebed.floor?.siltK ?? 0.5).toFixed(3)}));
}
#define DW_SCATK ${(DW.scatterBlend ?? 0.14).toFixed(4)}
float dwSee(float d) { return exp(-d * DW_SCATK); }   // look 27: weight of the transmitted bed vs. the deep scatter
// look 26: smooth 0..1 noise without value-noise grid squares (gradient noise, quintic), for every lakebed threshold
float gn01(vec2 p) { return clamp(0.5 + 0.72 * gnoised(p).x, 0.0, 1.0); }
#define W_FPOW ${LOOK.water.fresnelPow.toFixed(3)}
// look 27: world-space normal octaves (LOOK.water.normalOctaves) and the old single-direction layers' share
#define NO_L0 ${(LOOK.water.normalOctaves?.base ?? 6.1).toFixed(3)}
#define NO_K ${(LOOK.water.normalOctaves?.normalScale ?? 0.24).toFixed(3)}
#define NO_W3 ${(LOOK.water.normalOctaves?.finest ?? 0.15).toFixed(3)}
#define SWASH_K ${(LOOK.foam.swash?.strength ?? 0).toFixed(3)}
#define NO_KMIN ${(LOOK.water.normalOctaves?.scaleRange?.[0] ?? 0.06).toFixed(3)}
#define NO_KMAX ${(LOOK.water.normalOctaves?.scaleRange?.[1] ?? 0.16).toFixed(3)}
#define PL_DISTK ${(LOOK.reflection.distortionScale ?? 1).toFixed(3)}
#define PL_MIX ${(LOOK.reflection.planarMix ?? 1).toFixed(3)}
#define PL_LIFT ${(LOOK.reflection.shadowLift ?? 0).toFixed(3)}
#define PL_DESAT ${(LOOK.reflection.desat ?? 0).toFixed(3)}
#define SKY_DESAT ${(LOOK.reflection.skyDesat ?? 0).toFixed(3)}
#define FS_F0 ${(LOOK.water.fresnelSoft?.f0 ?? 0.02).toFixed(3)}
#define FS_K ${(LOOK.water.fresnelSoft?.k ?? 0.98).toFixed(3)}
#define FS_POW ${(LOOK.water.fresnelSoft?.pow ?? 5).toFixed(3)}
#define NO_FAR ${(LOOK.water.normalOctaves?.farShare ?? 0.35).toFixed(3)}
#define NO_D0 ${(LOOK.water.normalOctaves?.fade?.[0] ?? 40).toFixed(1)}
#define NO_D1 ${(LOOK.water.normalOctaves?.fade?.[1] ?? 600).toFixed(1)}
#define DL_K ${(LOOK.water.legacyNoise ?? 1).toFixed(3)}
#define FV_MAX ${(LOOK.water.fresnelMax ?? 1).toFixed(3)}
#define SPEC_SHEEN ${(LOOK.water.sunSpec?.sheen ?? 0).toFixed(3)}
#define CF_K ${(LOOK.foam.crestFoam?.strength ?? 0).toFixed(3)}
#define CF_BRIGHT ${(LOOK.foam.crestFoam?.brightness ?? 0.8).toFixed(3)}
#define WS_K ${(LOOK.foam.windStreaks?.strength ?? 0.22).toFixed(3)}   // look 36: wind-streak mist above 13 kt
#define FL_SCALE ${LOOK.foam.lace.scale.toFixed(3)}
#define FL_FINE ${LOOK.foam.lace.fine.toFixed(3)}
#define FL_W0 ${LOOK.foam.lace.freshWidth.toFixed(3)}
#define FL_W1 ${LOOK.foam.lace.oldWidth.toFixed(3)}
#define FL_WARP ${LOOK.foam.lace.warp.toFixed(3)}
#define FL_WFREQ ${LOOK.foam.lace.warpFreq.toFixed(3)}
#define FL_TURB vec2(${LOOK.foam.lace.turb[0].toFixed(2)}, ${LOOK.foam.lace.turb[1].toFixed(2)})
#define FOAM_SUNT ${LOOK.foam.sunTint.toFixed(3)}
#define GH_A ${(GH.roughness * GH.roughness).toFixed(5)}
#define GH_PEAK ${GH.peak.toFixed(3)}
#define GH_GAIN ${GH.gain.toFixed(3)}
#define GH_NEAR ${GH.near.toFixed(1)}
#define GH_CAP1 ${GH.capillary[0].toFixed(4)}
#define GH_CAP2 ${GH.capillary[1].toFixed(4)}
#define W_REFL_DARK ${LOOK.reflDark.toFixed(3)}
#define W_REFL_DESAT ${(LOOK.reflDesat ?? 0).toFixed(3)}
// look 15: a continuous ramp in u = pow(depth, rampPow) (no steep band); anchors placed at pow(d_i, rampPow)
vec3 dwAnchor(float d) {
  float u = pow(max(d, 0.0), ${(DW.rampPow ?? 1).toFixed(3)});
${DW.anchors.map(([d, h], i, A) => { const P = DW.rampPow ?? 1, u = Math.pow(d, P); return i === 0 ? `  if (u < ${u.toFixed(4)}) return ${dwVec(h)};`
    : `  if (u < ${u.toFixed(4)}) return mix(${dwVec(A[i - 1][1])}, ${dwVec(h)}, (u - ${Math.pow(A[i - 1][0], P).toFixed(4)}) / ${(u - Math.pow(A[i - 1][0], P)).toFixed(4)});`; }).join('\n')}
  return ${dwVec(DW.anchors[DW.anchors.length - 1][1])};
}
#define DW_WLFADE ${(DW.waterlineFade ?? 0).toFixed(3)}
#define SHORE_FOAM_K ${LOOK.dayCalm.shoreFoam.toFixed(3)}
#define SHORE_WET_W ${LOOK.dayCalm.wetBand.toFixed(3)}
#define GH_LAM1 ${(GH.capLambda ?? [0.9, 0.22])[0].toFixed(3)}
#define GH_LAM2 ${(GH.capLambda ?? [0.9, 0.22])[1].toFixed(3)}
#define GH_LAM3 ${(GH.capLambda?.[2] ?? 0.16).toFixed(3)}
#define GH_CAP3 ${(GH.capillary[2] ?? 0).toFixed(4)}
#define WC_FACET ${(LOOK.waterChop?.facet ?? 0).toFixed(3)}
#define WC_AO ${(LOOK.waterChop?.troughAO ?? 0).toFixed(3)}
#define LB_FADE ${(LOOK.lakebed.fadeOut ?? 99).toFixed(3)}
#define LB_PEB ${(LOOK.lakebed.pebbles ?? 0).toFixed(3)}
#define WL_ALONG ${LOOK.windLanes.along.toFixed(2)}
#define WL_ACROSS ${LOOK.windLanes.across.toFixed(2)}
#define WL_GLASS ${LOOK.windLanes.glassy.toFixed(3)}
#define WL_RUFF ${LOOK.windLanes.ruffled.toFixed(3)}
#define WL_DRIFT ${LOOK.windLanes.drift.toFixed(4)}
#define WL_DARK ${LOOK.windLanes.darken.toFixed(3)}
#define WC_SHADOW ${dwVec(LOOK.waterChop?.facetShadow ?? 0x0f4a5e)}
#define LB_RDEPTH ${LOOK.lakebed.rippleDepth.toFixed(3)}
#define LB_RLAM ${LOOK.lakebed.rippleLambda.toFixed(3)}
#define LB_RIP ${LOOK.lakebed.ripple.toFixed(3)}
#define LB_W0 ${LOOK.lakebed.weedFrom.toFixed(3)}
#define LB_ELONG ${(LOOK.lakebed.elong ?? 1).toFixed(3)}
#define LB_W1 ${LOOK.lakebed.weedTo.toFixed(3)}
#define LB_WEED ${LOOK.lakebed.weed.toFixed(3)}
#define LB_WEEDC ${dwVec(LOOK.lakebed.weedCol)}
#define LB_ROCKC ${dwVec(LOOK.lakebed.rockCol)}
#define LB_WEEDW ${dwVec(LOOK.lakebed.weedWater)}
#define LB_SAND ${dwVec(LOOK.lakebed.paleSand)}
#define LB_PATCH ${dwVec(LOOK.lakebed.patchCol ?? 0x3a422b)}
#define LB_PSCALE ${(LOOK.lakebed.patchScale ?? 14).toFixed(3)}
#define LB_P0 ${(LOOK.lakebed.patchBlend?.[0] ?? 0.35).toFixed(3)}
#define LB_P1 ${(LOOK.lakebed.patchBlend?.[1] ?? 0.75).toFixed(3)}
#define LB_HF0 ${(LOOK.lakebed.grainFade?.[0] ?? 12).toFixed(2)}
#define LB_HF1 ${(LOOK.lakebed.grainFade?.[1] ?? 40).toFixed(2)}
#define LB_BEDLEN ${(LOOK.lakebed.patchElong ?? 3.5).toFixed(3)}
#define LB_WARP ${(LOOK.lakebed.patchWarp ?? 7).toFixed(3)}
#define LB_EDGE ${(LOOK.lakebed.patchEdge ?? 0.22).toFixed(3)}
#define LB_PAINT ${LOOK.lakebed.floor?.on !== false && LOOK.lakebed.floor?.waterPaint === false ? 0 : 1}   /* look 32: the terrain's own lakebed floor replaces this painted bed */
#define LB_FLOOR ${(LOOK.lakebed.floor?.prepassFloor ?? 0.45).toFixed(3)}   /* look 32: min bed brightness × sunlit sand (was 0.45) */
#define LB_AMB 0.2   /* look 24: sky fill on the bed under the low sunset sun (was 0.12) */
#define LB_SUNK ${((LOOK.daylight?.sunsetSky ? 4.25 : (LOOK.daylight?.sunIntensity ?? 3.6)) / Math.PI).toFixed(4)}   /* look 23: the sunset sun is 4.25 */
#define DW_OBJCAP ${(LOOK.depthWater.objectClamp ?? 0.9).toFixed(3)}
#define W_SILVER ${dwVec(LOOK.depthWater.horizonSilver ?? 0xb8d0de)}
#define W_SILP ${(LOOK.depthWater.horizonPow ?? 4.5).toFixed(3)}
#define W_SILK ${(LOOK.depthWater.horizonMix ?? 0.55).toFixed(3)}
#define W_SIL0 ${(LOOK.depthWater.horizonFrom?.[0] ?? 250).toFixed(1)}
#define W_SIL1 ${(LOOK.depthWater.horizonFrom?.[1] ?? 1500).toFixed(1)}
// look 21: elongated weed beds in one fixed global frame (theta = along-shore angle), domain-warped
float lbBeds(vec2 q, float th) {
  vec2 d = vec2(cos(th), sin(th));
  vec2 r = vec2(dot(q, d), dot(q, vec2(-d.y, d.x))) / vec2(LB_PSCALE * LB_BEDLEN, LB_PSCALE);
  return gn01(r + 4.1) * 0.65 + gn01(r * vec2(2.3, 2.1) - 1.3) * 0.35;   // look 26: gradient noise (value noise drew diamond blocks)
}
`;
const WATER_FS = /* glsl */`
${GLSL_COMMON}
${GLSL_WAVES}
${GLSL_WAVE_NORMAL}
${GLSL_SKY}
${GLSL_WAKE}
${GLSL_DAYWATER}
uniform vec3 uNavP[2];        // look 09: boat nav lights (world) ...
uniform vec3 uNavC[2];        // ... colour × intensity (0 by day)
uniform float uNavR;          // ... range (m)
#define NC ${NC}
#define NM ${NM}
uniform vec3 uPalMid;
uniform vec3 uPalHor;
uniform vec3 uPalGlit;
uniform vec3 uPalFoam;
uniform vec3 uUnderCol;
uniform vec3 uSssCol;
uniform vec3 uAirCol;
uniform float uSssGain;
uniform float uBaseVar;
uniform float uNoiseAmp;
uniform float uNoiseVar;
uniform float uGlintGain;
uniform float uSparkle;
// ==== [look] uniforms from look.js (LOOK.water, passes 03–06) ====
uniform vec4 uLkWave;    // look 03: normalNear, normalFar (m), normalFloor (share), fineNear (m)
uniform vec4 uLkWave2;   // look 03: microScale, bigWaveScale, F0, skyTint
uniform vec4 uLkGlit;    // look 03: glitterNear, glitterFar (m), shoreBand, glowVar
uniform vec3 uLkShallow; // look 03: shoreline band colour (display-linear)
uniform vec4 uLkRefl;    // look 04: blurNear, blurFar (mip), blurDist (m), distortionShore
uniform vec4 uLkRefl2;   // look 04: fadeStart, fadeEnd (m), shadowSpecCut, contactDark
uniform vec2 uLkRefl3;   // look 04: streak (uv), shadowBody
uniform vec4 uLkFoam;    // look 06: noise scale, soft edge, age break, max brightness
uniform vec3 uLkFoamCol; // look 06: foam albedo (display-linear)
#define NL_MAX 24
uniform vec4 uNLA[NL_MAX];     // pass 3 night lights: x, z (world), half width, bottom y
uniform vec4 uNLB[NL_MAX];     //                      colour (display-linear), top y
uniform float uNLCount;
uniform float uWhitecap;
uniform float uCrest;
uniform vec2 uWindDir;
uniform vec2 uBoatPos;
uniform vec2 uBoatFwd;
uniform vec4 uClear;          // half length, half width, soft edge, min alpha
uniform vec4 uContacts[NC];   // x, z, radius, strength
uniform vec4 uMicroA[NM];     // dir.x, dir.z, k, omega
uniform vec4 uMicroB[NM];     // slope amplitude (ak), phase, wavelength, -
uniform float uCamUnder;
uniform float uWaterDebug;    // look 39: ?waterdebug: 1 = depth false colour, 2 = the bed with no water (key B)
#ifdef USE_REFR
uniform float uRefrOn;   // perf 02: runtime switch (the define stays, so turning it on never recompiles)
uniform sampler2D uSceneTex;
uniform sampler2D uSceneDepth;
uniform vec2 uBufSize;
uniform vec2 uCamNF;
uniform float uRefrStr;
uniform float uDwOn;          // look 11: depth-buffer water on/off (LOOK.depthWater)
uniform mat4 projectionMatrix;  // look 39: the near camera's (three sets it); projects the refracted bed hit
// look 11: view depth from a [0, 1] depth value of the NEAR camera (uCamNF)
float dwLinZ(float z) { return (uCamNF.x * uCamNF.y) / (uCamNF.y - (uCamNF.y - uCamNF.x) * z); }
#endif
varying vec3 vWorld;   // look 32 fix: declared before DW_GLSL, whose dwDeep (look 31) reads it (v42's water shader failed to compile)
${DW_GLSL}
#ifdef USE_PLANAR
// pass 4 ("RTX on"): half-res planar mirror of the scene across y = 0 (boat, shore trees, Resort), display-referred
uniform float uPlanarOn;   // perf 02: runtime switch (the frame-rate guard no longer recompiles the water)
uniform sampler2D uPlanarTex;
uniform mat4 uPlanarMat;
uniform float uPlanarStr;
#endif
varying vec2 vXZ;
varying float vViewZ;

#ifdef USE_PLANAR
// rgb = reflected scene, a = coverage (0 where only sky shows); ripples bend it, mostly along the view (long smear)
vec4 planarRefl(vec3 Nd, float dist) {
  vec4 pc = uPlanarMat * vec4(vWorld.x, 0.0, vWorld.z, 1.0);
  vec2 uv = pc.xy / max(pc.w, 1e-4);
  vec3 nv = (viewMatrix * vec4(Nd.x, 0.0, Nd.z, 0.0)).xyz;
  // look 04: the bend grows with distance (far shore reflections wobble even on the calmed far lake)
  float dk = smoothstep(0.0, uLkRefl.z, dist);
  float k = uPlanarStr * mix(1.0, uLkRefl.w, dk);
  uv += vec2(nv.x, nv.y * 2.2) * k * PL_DISTK;   // look 28: bend cut 65 % (no confetti)
  vec2 e = min(uv, 1.0 - uv);
  float edge = smoothstep(0.0, 0.03, min(e.x, e.y));
  // look 04: soft, never mirror-sharp: a mip level that grows with distance, three taps smeared along the
  // screen vertical (reflections stretch toward the viewer). The target clears to alpha 0, so the colour is
  // premultiplied: divide it back out after the blur, or the edges go dark.
  float lod = mix(uLkRefl.x, uLkRefl.y, dk);
  vec2 sv = vec2(0.0, uLkRefl3.x * (0.5 + dk));
  vec2 u0 = clamp(uv, vec2(0.002), vec2(0.998));   // look 28: 0.002–0.998 (no edge tearing)
  vec4 r = 0.5 * textureLod(uPlanarTex, u0, lod)
         + 0.25 * textureLod(uPlanarTex, clamp(uv + sv, vec2(0.002), vec2(0.998)), lod)
         + 0.25 * textureLod(uPlanarTex, clamp(uv - sv, vec2(0.002), vec2(0.998)), lod);
  vec3 rgb = r.rgb / max(r.a, 1e-3);
  { // look 28: sunlit buildings reflect at their real brightness: a slight desaturation and a shadow lift, no tint
    float ly = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = mix(rgb, vec3(ly), PL_DESAT);
    rgb += PL_LIFT * (1.0 - smoothstep(0.0, 0.35, ly));
  }
  // look 04: fade into the sky reflection with distance (no hard end anywhere on the lake)
  float fade = 1.0 - smoothstep(uLkRefl2.x, uLkRefl2.y, dist);
  return vec4(rgb, clamp(r.a, 0.0, 1.0) * edge * fade);
}
#endif
vec3 ramp(float t) {
  if (t < 0.45) return mix(uPalDeep, uPalMid, t / 0.45);
  if (t < 0.8) return mix(uPalMid, uPalHor, (t - 0.45) / 0.35);
  return mix(uPalHor, uPalGlit, (t - 0.8) / 0.2);
}
const mat2 ROT1 = mat2(0.8, 0.6, -0.6, 0.8);
const mat2 ROT2 = mat2(0.28, -0.96, 0.96, 0.28);
const mat2 ROT3 = mat2(-0.5, 0.866, -0.866, -0.5);
// look 39 (fix 1): one caustic layer: the zero-crossings of warped 2-octave gradient noise, a web of thin curved
// lines (1 on a line, 0 between). Two of them, drifting apart, are combined with min() in woCaustic.
float woCauRidge(vec2 q) {
  q += 0.45 * vec2(gnoised(q * 0.43 + 1.7).x, gnoised(ROT1 * q * 0.43 - 4.1).x);   // bend the lines
  float n = gnoised(q).x * 0.72 + gnoised(ROT2 * q * 1.93 + 3.3).x * 0.28;
  return 1.0 - min(abs(n) * 1.6, 1.0);
}
float woCaustic(vec2 xz, float t, float sharp) {
  vec2 p = xz * ${WO.cauScale.toFixed(3)};
  float a = woCauRidge(p + vec2(0.71, 0.29) * t * ${WO.cauScale.toFixed(3)});
  float b = woCauRidge(ROT3 * p * 1.13 - vec2(0.33, -0.82) * t * ${WO.cauScale.toFixed(3)} + 5.7);
  return pow(min(a, b), sharp);
}

vec2 hash22(vec2 p) {
  p = mod(p, 4096.0);
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
// cell edges of a drifting Worley pattern: 1 on the lace lines, 0 in the cell middles
float laceW(vec2 p, float t, float w);
float lace(vec2 p, float t) { return laceW(p, t, 0.32); }
// look 12: the same Worley cell edges with a chosen line width
float laceW(vec2 p, float t, float w) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = hash22(i + g);
    o = 0.5 + 0.42 * sin(t * 0.6 + 6.2831 * o);
    float d = length(g + o - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return 1.0 - smoothstep(0.0, w, d2 - d1);
}
// look 06: the Worley lace read as cracked glass. Now two octaves of smooth value noise, drifting: callers put it
// through a smoothstep with a soft edge, which gives rounded blobs that break into islands as the threshold rises.
float foamPattern(vec2 xz, float t) {
  vec2 p = xz * uLkFoam.x;
  float a = vnoise(ROT1 * (p * 1.3) + vec2(t * 0.05, -t * 0.03));
  float b = vnoise(ROT2 * (p * 3.1) + 17.0 - vec2(t * 0.04, t * 0.06));
  return clamp(0.68 * a + 0.32 * b + 0.06, 0.0, 1.0);
}

void main() {
  // derivatives first, in uniform control flow
  vec2 fw = fwidth(vXZ);
  float foot = max(max(fw.x, fw.y), 1e-4);

  // pass 3: a slow two-level domain warp (~±1.6 m) bends the straight sinusoid crests of the short wind waves and
  // the noise octaves, so they cross organically instead of reading as parallel horizontal stripes
  vec2 wq = vXZ * 0.085 + uWindDir * uTime * 0.012;
  vec2 warp0 = vec2(vnoise(ROT1 * wq + 4.1), vnoise(ROT3 * wq - 2.7)) - 0.5;
  vec2 warp = vec2(vnoise(ROT2 * (wq * 2.7 + 1.9 * warp0) + 9.3), vnoise(ROT1 * (wq * 2.7 + 1.9 * warp0) - 5.1)) - 0.5;
  warp = 3.2 * (0.6 * warp0 + 0.4 * warp);
  // look 25: slow large-scale warp (~29–41 m cells, ±3 m) so wavelets curve and vary across the lake
  warp += 6.0 * (vec2(vnoise(ROT3 * vXZ / 41.0 + uTime * 0.004), vnoise(ROT1 * vXZ / 29.0 - uTime * 0.003 + 6.7)) - 0.5);
  float fadedVar;
  vec3 Nm = waveNormal(vXZ + 0.3 * warp, foot, fadedVar);   // pass 3: shading only (the surface/physics stay unwarped)

  // ==== [water: waves] =============================================================================
  // look 03: distance calm. Ripple slope is full within LOOK.water.normalNear, fades to normalFloor by normalFar, so
  // the far lake is calm and glassy (no shimmer); the finest layers (short wind waves, the 0.43 m octave, n2) live
  // only near the camera (fineNear). The broad ~6 m / ~1.6 m layers carry the shape (bigWaveScale).
  float camD = length(cameraPosition - vWorld);
  float calmK = mix(uLkWave.z, 1.0, 1.0 - smoothstep(uLkWave.x, uLkWave.y, camD));
  float fineK = 1.0 - smoothstep(uLkWave.w, 3.0 * uLkWave.w, camD);

  // short wind waves (capillary-gravity range), filtered by the pixel footprint
  vec2 mslope = vec2(0.0);
  float microVar = 0.0;
  for (int i = 0; i < NM; i++) {
    vec4 A = uMicroA[i];
    vec4 B = uMicroB[i];
    float f = 1.0 - smoothstep(0.3 * B.z, 0.75 * B.z, foot);
    float th = A.z * dot(A.xy, vXZ + warp * (0.5 + 0.5 * float(i) / float(NM))) - A.w * uTime + B.y;
    mslope += ${(LOOK.water.microSines ?? 0.6).toFixed(3)} * f * B.x * sin(th) * A.xy;   // look 27: periodic sine facets off (LOOK.water.microSines 0; look 25: 0.6)
    microVar += (1.0 - f) * 0.5 * B.x * B.x;
  }
  { float mk = uLkWave2.x * mix(0.15, 1.0, fineK);   /* look 25: periodic facets fade further with distance (was 0.3) */ mslope *= mk; microVar *= mk * mk; }   // look 03: fewer, calmer facets

  // scrolling noise ripples break up what the waves repeat
  vec2 wd = uWindDir;
  vec2 slope = vec2(0.0);
  float f1 = 1.0 - smoothstep(0.25 / 0.9, 0.6 / 0.9, foot);
  float f2 = 1.0 - smoothstep(0.25 / 2.3, 0.6 / 2.3, foot);
  vec3 n1 = vnoised(ROT1 * (vXZ * 0.9) + wd * uTime * 0.32);
  vec3 n2 = vnoised(ROT2 * (vXZ * 2.3) - wd.yx * uTime * 0.45);
  slope += ${(LOOK.water.legacyNoise ?? 1).toFixed(3)} * f1 * 0.06 * (n1.yz * ROT1);   // look 27: single-direction layers off (legacyNoise 0)
  slope += ${(LOOK.water.legacyNoise ?? 1).toFixed(3)} * f2 * 0.05 * fineK * (n2.yz * ROT2);
  slope = slope * uNoiseAmp + mslope;
  { // look 27: four non-orthogonal gradient-noise normal octaves in world space (Grant): rotations 0, 0.65, 1.38, 2.21 rad,
    // irrational scale ratios 1, 2.13, 4.37, 8.91 (base NO_L0 m), each with its own drift, on the slow domain warp;
    // footprint-filtered (the lost slope goes to the glint variance). normalScale NO_K, fading with camera distance.
    const mat2 Q0 = mat2(1.0, 0.0, 0.0, 1.0), Q1 = mat2(0.7961, 0.6052, -0.6052, 0.7961);
    const mat2 Q2 = mat2(0.1898, 0.9818, -0.9818, 0.1898), Q3 = mat2(-0.5949, 0.8038, -0.8038, -0.5949);
    vec2 aq = vXZ + 0.5 * warp;
    float l0 = NO_L0, l1 = NO_L0 / 2.13, l2 = NO_L0 / 4.37, l3 = NO_L0 / 8.91;
    float rt = uRippleTime;   // look 27: wind-paced scroll (lazy drift when calm, never frozen)
    vec3 a0 = gnoised(Q0 * (aq / l0) + vec2(0.13, 0.05) * rt + 0.7);
    vec3 a1 = gnoised(Q1 * (aq / l1) - vec2(0.06, 0.19) * rt + 3.7);
    vec3 a2 = gnoised(Q2 * (aq / l2) + vec2(-0.27, 0.11) * rt - 8.1);
    vec3 a3 = gnoised(Q3 * (aq / l3) + vec2(0.21, -0.33) * rt + 12.9);
    float g0 = 1.0 - smoothstep(0.25 * l0, 0.6 * l0, foot), g1 = 1.0 - smoothstep(0.25 * l1, 0.6 * l1, foot);
    float g2 = 1.0 - smoothstep(0.25 * l2, 0.6 * l2, foot), g3 = 1.0 - smoothstep(0.25 * l3, 0.6 * l3, foot);
    // look 27: dynamicNormalScale = mix(0.07, 0.28, windFactor) (was a fixed NO_K), with the distance fade on top;
    // the finest octave 40 % weaker (0.25 → 0.15) so the facets read broad and sculptural
    // look 28: normal scale capped to 0.06–0.16 (wind maps inside the cap), × distance fade × overhead-view fade
    // viewAtten = mix(0.35, 1.0, 1 − |V.y|), so top-down views read as smooth glossy liquid, not stucco
    float viewAtten = mix(0.35, 1.0, 1.0 - abs(normalize(cameraPosition - vWorld).y));
    float nk = mix(NO_KMIN, NO_KMAX, windFactor()) * mix(1.0, NO_FAR, smoothstep(NO_D0, NO_D1, camD)) * viewAtten / (2.0 + NO_W3);
    slope += nk * (${WO.octave0Share.toFixed(3)} * g0 * (a0.yz * Q0) + 0.6 * g1 * (a1.yz * Q1) + 0.4 * g2 * (a2.yz * Q2) + NO_W3 * g3 * (a3.yz * Q3));   // look 30: 3 broad octaves (finest off)
    microVar += 0.25 * nk * nk * ((1.0 - g0) + 0.36 * (1.0 - g1) + 0.16 * (1.0 - g2) + 0.0225 * (1.0 - g3));
  }
  // [water] day: scrolling gradient-noise normal layers at distinct scales/angles: 1.7 m along wind+25 deg,
  // 0.42 m along wind-40 deg, and (sunset pass) a broad 6.5 m layer along wind+70 deg that survives far out,
  // so the Gerstner pattern stops reading as a repeating tile across the mid/far lake
  float gustF = 0.5;
  float slickF = 0.0;
  if (uDetail > 0.0) {
    // pass 3: three non-aligned, differently scaled octaves at wind +0°, +37° and +113° (6.1 m, 1.6 m, 0.43 m), each
    // on its own share of the domain warp, so no two layers' streaks line up
    vec2 dA = wd;
    vec2 dB = vec2(wd.x * 0.799 - wd.y * 0.602, wd.x * 0.602 + wd.y * 0.799);
    vec2 dC = vec2(wd.x * -0.391 - wd.y * 0.921, wd.x * 0.921 + wd.y * -0.391);
    slope += DL_K * uDetail * detailLayer(vXZ + 1.0 * warp, dA, 6.1, 0.9, 0.65 * uDetailAmp.x * uLkWave2.y, foot, microVar);   // look 27: single-direction layers off (DL_K 0)
    slope += DL_K * uDetail * detailLayer(vXZ + 0.6 * warp.yx, dB, 1.6, 0.6, uDetailAmp.x * uLkWave2.y, foot, microVar);
    #ifndef WATER_LOW
    slope += DL_K * uDetail * detailLayer(vXZ - 0.35 * warp, dC, 0.43, 0.31, uDetailAmp.y * fineK, foot, microVar);   // look 03: near only
    #endif
    // wind-gust roughness patches: large (~240 m) slow-moving gusts with cat's paws (~30..90 m) inside them,
    // drifting downwind. They scale the ripple slope AND its variance, so gusty patches are rough (darker,
    // broader glints) and the lulls between them go glassy (sharper sky mirror)
    gustF = smoothstep(0.2, 0.8, vnoise(ROT2 * vXZ / 240.0 - wd * uTime * 0.0045) * 0.45
      + vnoise(ROT3 * vXZ / 86.0 - wd * uTime * 0.011) * 0.35 + vnoise(ROT1 * vXZ / 29.0 - wd * uTime * 0.03) * 0.2);
    // pass 3: broad (~0.5–1 km) glassy slicks between the puffs: smoother, darker, more mirror-like
    slickF = smoothstep(0.58, 0.82, vnoise(ROT3 * vXZ / 520.0 + 7.3 - wd * uTime * 0.0021) * 0.7 + vnoise(ROT1 * vXZ / 170.0 - 3.1) * 0.3) * (1.0 - gustF);
    float gk = mix(0.55, 1.4, gustF) * mix(1.0, 0.42, slickF);
    slope *= gk;
    microVar *= gk * gk;
  }
  slope *= calmK; mslope *= calmK; microVar *= calmK * calmK;   // look 03: distance calm (see above)
  #ifndef WATER_LOW
  if (uAtmOn > 0.5) {
    // look 11: two more scrolling, non-aligned ripple layers near the camera (0.9 m chop at wind+61°, 0.22 m
    // capillaries at wind-77°), so the wavelets break into crisp facets that carry the HDR glints.
    // look 12: stronger, and outside the distance calm, so they hold from a high overhead camera too
    float ck = 1.0 - smoothstep(0.35 * GH_NEAR, GH_NEAR, length(cameraPosition - vWorld));
    if (ck > 0.0) {
      vec2 dE = vec2(wd.x * 0.485 - wd.y * 0.875, wd.x * 0.875 + wd.y * 0.485);
      vec2 dF = vec2(wd.x * 0.225 + wd.y * 0.974, -wd.x * 0.974 + wd.y * 0.225);
      slope += ck * detailLayer(vXZ + 0.45 * warp.yx, dE, GH_LAM1, 0.42, GH_CAP1, foot, microVar);   // look 15: GH_LAM1 (was 0.9 m)
      slope += ck * detailLayer(vXZ - 0.2 * warp, dF, GH_LAM2, 0.2, GH_CAP2, foot, microVar);   // look 15: GH_LAM2 (was 0.22 m)
      slope += ck * detailLayer(vXZ * 1.07 + 0.3 * warp, vec2(dE.y, -dE.x), GH_LAM3, 0.14, GH_CAP3, foot, microVar);   // look 16: third, finest capillary layer
      { // look 25: procedural micro-noise in the capillary band (0.19 m, rotated 137°), fading with distance, so the
        // finest detail never shows a repeating micro-pattern
        const mat2 RC = mat2(-0.7314, 0.6820, -0.6820, -0.7314);
        vec3 mn = gnoised(RC * ((vXZ + 0.25 * warp) / 0.19) + vec2(uRippleTime * 0.6, -uRippleTime * 0.45));
        slope += ck * ck * 0.03 * (1.0 - smoothstep(0.05, 0.11, foot)) * (mn.yz * RC);
      }
    }
  }
  #endif
  float calmVar = uLkGlit.w * (1.0 - calmK);                    // ... whose slope the sun path keeps as lobe width

  // wake field: ripples, foam, aerated water
  vec4 wk = vec4(0.0);
  vec2 wg = vec2(0.0);
  float wm = 0.0;
  #ifdef USE_WAKE
  {
    vec2 wuv = wakeUV(vWorld.xz);
    vec2 cuv = clamp(wuv, 0.0, 1.0);
    float tx = uWakeTexel;
    wk = texture2D(uWake, cuv);
    float hE = texture2D(uWake, cuv + vec2(tx, 0.0)).r;
    float hW = texture2D(uWake, cuv - vec2(tx, 0.0)).r;
    float hN = texture2D(uWake, cuv + vec2(0.0, tx)).r;
    float hS = texture2D(uWake, cuv - vec2(0.0, tx)).r;
    wm = wakeMask(wuv);
    float texM = tx * uWakeSize;
    // ripples finer than the pixel fade out (and widen the glitter instead of aliasing)
    float wf = 1.0 - smoothstep(1.5 * texM, 6.0 * texM, foot);
    wg = vec2(hE - hW, hN - hS) / (2.0 * texM) * wm;
    microVar += (1.0 - wf) * 0.5 * dot(wg, wg);
    wg *= wf;
    wk *= wm;
  }
  #endif
  Nm = normalize(Nm + vec3(-wg.x, 0.0, -wg.y));
  // look 17: macro wind lanes: glassy and ruffled bands (30–80 m, stretched along the wind, drifting) scale the ripples
  float laneK = 1.0, laneT = 0.5;
  if (uAtmOn > 0.5) {
    vec2 lq = vec2(dot(vXZ, wd), dot(vXZ, vec2(-wd.y, wd.x)));
    float ln = vnoise(vec2(lq.x / WL_ALONG, lq.y / WL_ACROSS) - vec2(uTime * WL_DRIFT, 0.0)) * 0.65
             + vnoise(ROT1 * vec2(lq.x / (0.55 * WL_ALONG), lq.y / (0.6 * WL_ACROSS)) + vec2(-uTime * 1.6 * WL_DRIFT, 3.1)) * 0.35;
    laneT = smoothstep(0.32, 0.68, ln);
    laneK = mix(WL_GLASS, WL_RUFF, laneT);
    slope *= laneK;
  }
  vec3 Nd = normalize(Nm + vec3(-slope.x, 0.0, -slope.y));

  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 L = uMoonDir;

  if (uCamUnder < 0.5) {
    // --- body colour: Sim A brightness ramp (ambient + moon slope light + noise texture)
    float fb = 1.0 - smoothstep(0.8, 3.0, foot);
    float nb = vnoise(vXZ / 9.0 + wd * uTime * 0.05) * 0.6 + vnoise(vXZ / 2.6 - wd * uTime * 0.09) * 0.4;
    nb = mix(0.5, nb, fb);
    float NdL = max(dot(Nd, L), 0.0);
    float crestH = clamp((vWorld.y + 0.4 * uCrest) / max(1.4 * uCrest, 0.01), 0.0, 1.0);
    vec3 col;
    float Fv;
    float fogD;
    float glint;
    float fogOut = 0.0;   // [water] day FogExp2, applied after the output conversion as three's fog is
    float shoreFoam = 0.0;   // [water] day beach swash foam
    float microCap = 0.0;    // [water] pass 2: sparse broken foam streaks on the steeper crests (day, any wind)
    float dwK = 0.0;         // look 11: share of the depth-buffer water model (day, near pass)
    float dwDepth = 99.0;    // look 15: depth (m) from the depth model, for the waterline fade
    if (uAtmOn < 0.5) {
      // (mostly reflection-driven now; a soft slope term and a faint low-frequency variation)
      float b = mix(0.26, 0.34, uDay) + uBodyLight * 0.5 +   /* look 28: no N·L on the water body (was uBodyLight × NdL) */ (nb - 0.5) * mix(0.05, 0.10, uDay);   // pass 3: uBodyLight 0.07 at night
      col = srgb2lin(ramp(clamp(b, 0.0, 1.0)));
      col *= mix(vec3(1.0), vec3(0.9, 0.94, 1.03), clamp((gustF - 0.3) * 1.4, 0.0, 1.0)) * (1.0 - 0.12 * slickF);   // pass 3: puffs cooler, slicks darker

      // --- moonlight through the wave crests (sub-surface scattering)
      vec3 Lt = normalize(L + Nd * 0.6);
      float sss = pow(clamp(dot(V, -Lt), 0.0, 1.0), 4.0) * (0.25 + 0.75 * crestH);
      sss *= smoothstep(-0.02, 0.08, L.y) * (1.0 - smoothstep(30.0, 160.0 + 200.0 * uDay, dist));
      col += srgb2lin(uSssCol) * sss * uSssGain;

      // --- Fresnel sky reflection
      float NdV = max(dot(Nd, V), 0.001);
      Fv = clamp(FS_F0 + FS_K * pow(1.0 - NdV, FS_POW), FS_F0, FV_MAX);   // look 28: softened curve 0.02 + 0.80(1 − N·V)^4, 0.02–0.78
      vec3 R = reflect(-V, Nd);
      R.y = max(R.y, 0.03);   // look 30: never sample the dark lower hemisphere
      vec3 sky = skyBase(R);
      vec4 hr = haloCol(moonAng(R));
      sky = mix(sky, hr.rgb, hr.a * mix(0.22, 0.5, uDay));
      vec3 skyL = srgb2lin(sky);
      #ifdef USE_PLANAR
      if (uPlanarOn > 0.5) { vec4 pr = planarRefl(Nd, dist); skyL = mix(skyL, pr.rgb, pr.a * PL_MIX); }   // pass 4: the boat and shore mirrored
      #endif
      // pass 6: night reflection (sky, moon halo and planar mirror) cut to ~30 % and peak-clamped; lower Fresnel lift
      float nightK = 1.0 - uDay;
      float rl = dot(skyL, vec3(0.2126, 0.7152, 0.0722));
      skyL *= mix(1.0, min(1.0, 0.05 / max(rl, 1e-5)), nightK);
      col = mix(col, skyL, Fv * mix(0.85, 0.3, nightK));

      // --- distance haze toward the far-water colour
      fogD = (1.0 - exp(-dist / 240.0)) * 0.85;
      col = mix(col, srgb2lin(uFarWater), fogD);

      // --- smooth moon glitter path: Beckmann lobe on the macro normal; unresolved ripples widen the
      //     lobe, so the path stays continuous at every distance (no tiles).
      vec3 H = normalize(V + L);
      float cosH = max(dot(Nm, H), 1e-3);
      float cos2 = cosH * cosH;
      float tan2 = (1.0 - cos2) / cos2;
      float sv = (uBaseVar + fadedVar + uNoiseVar + microVar) * mix(1.0, 0.65, 1.0 - uDay);   // pass 6: tighter lobe at night
      float D = exp(-tan2 / sv) / (3.14159265 * sv * cos2 * cos2);
      float VdH = clamp(dot(V, H), 0.0, 1.0);
      float Fh = 0.02 + 0.98 * pow(clamp(1.0 - VdH, 0.0, 1.0), 5.0);
      float raw = uGlintGain * Fh * D / (4.0 * max(dot(Nm, V), 0.12));
      raw *= smoothstep(-0.02, 0.06, L.y);
      glint = 1.5 * (1.0 - exp(-raw / 1.5));
      // fine sparkles inside the path, near the camera only
      vec3 Rd = reflect(-V, Nd);
      float sp = pow(max(dot(Rd, L), 0.0), mix(1600.0, 900.0, uDay));   // pass 6: sharper night sparkles
      float nearF = 1.0 - smoothstep(10.0, 50.0, dist);
      glint += uSparkle * sp * nearF * smoothstep(0.03, 0.35, raw);
      glint *= 1.0 - 0.35 * fogD;
      // pass 6: night glitter ~30 %, broken by micro-ripple noise, peak clamped lower
      float brkN = smoothstep(0.35, 0.75, vnoise(vXZ * 0.9 + vec2(uTime * 0.4, -uTime * 0.25)));
      glint *= mix(1.0, 0.3 * (0.35 + 0.9 * brkN), 1.0 - uDay);
      glint = min(glint, mix(0.1, 0.32, uDay));   // pass 4: peak clamp, never blows out to white

      // --- pass 3: lit windows and lamps on the shore as soft, vertically stretched, shimmering columns on the
      //     water: each source is a lit rectangle (half width hw, y0..y1) seen in the ripple-perturbed reflected ray;
      //     the ripples' slope spread lets the column run a long way toward the viewer and only a little sideways
      if (uNLCount > 0.5 && uDay < 0.5) {
        vec3 Rr = reflect(-V, Nd);
        float rh = max(length(Rr.xz), 1e-4);
        vec2 rd = Rr.xz / rh;
        float relev = atan(max(Rr.y, 0.0), rh);
        float rough = sqrt(max(uBaseVar + fadedVar + uNoiseVar + microVar, 1e-6));
        float sh = 0.0012 + 0.05 * rough, sv = min(0.008 + 0.32 * rough, 0.07);   // pass 6: narrow trails (was 0.0018 + 0.09r, ≤0.13)
        vec3 acc = vec3(0.0);
        for (int i = 0; i < NL_MAX; i++) {
          if (float(i) >= uNLCount) break;
          vec4 A = uNLA[i], B = uNLB[i];
          vec2 d = A.xy - vWorld.xz;
          float dh = length(d);
          if (dh < 2.0 || dh > 2400.0) continue;
          vec2 dn = d / dh;
          float az = abs(atan(rd.x * dn.y - rd.y * dn.x, dot(rd, dn)));
          float ex = max(az - A.z / dh, 0.0);
          float e0 = atan(A.w - vWorld.y, dh), e1 = atan(B.w - vWorld.y, dh);
          float ev = relev < e0 ? e0 - relev : max(relev - e1, 0.0);
          float w = exp(-ex * ex / (sh * sh)) * exp(-ev * ev / (sv * sv));
          // broken into drifting dashes along the column (the shimmer), fading with distance from the source
          float dash = vnoise(vec2(dh * 0.42 - uTime * 0.7, az * 55.0 + float(i) * 7.3));
          w *= 0.1 + 1.2 * smoothstep(0.45, 0.85, dash);   // pass 6: more broken shimmer
          acc += B.rgb * w * (1.0 - smoothstep(120.0, 480.0, dh));   // pass 6: only near the source (was 900..2400 m)
        }
        // pass 4: ~80 % dimmer, desaturated toward pale silver, and clamped so the columns never blow out
        acc *= 0.2 * 0.3;   // pass 6: a further ~70 % cut
        acc = mix(acc, vec3(dot(acc, vec3(0.3, 0.55, 0.15))) * vec3(0.86, 0.9, 1.0), 0.35);
        acc = min(acc, vec3(0.035));   // pass 6: was 0.09
        col += acc * (0.25 + 0.75 * Fv) * (1.0 - 0.5 * fogD);
      }
    } else {
      // [water] Lake Coeur d'Alene by day (display-referred linear; the sky comes from atmosphere.js)
      float shd = 1.0;   // the rig's shadow on the near water ('high' only)
      float shdW = 1.0;  // look 04: shoreline conifers and hills (kept apart: the sun is really gone there)
      #ifdef WATER_SUNSHADOW
      if (uSunShadowP.x > 0.5) shd = sunShadow(vWorld);
      shdW = wideShadow(vWorld);   // pass 5: shoreline conifers and hills
      #endif
      // look 04: water barely darkens in shadow, it loses its highlights. The boat's shadow cuts at most
      // shadowSpecCut of the glitter; hills and trees take all of it (no sun there); the body dims by shadowBody.
      float shdSpec = mix(1.0 - uLkRefl2.z, 1.0, shd) * shdW;
      float shdBody = mix(1.0 - uLkRefl3.y, 1.0, shd * shdW);
      shd *= shdW;
      // distance to shore (m) from the terrain's shore field (R, 0..255 m; beyond that env's coarse far
      // field) and its beach mask (G; 0 where the texture has no G); deep water where there is no field
      float dShore = 2000.0, beach = 0.0, beachShore = 1.0;
      vec2 shoreG = vec2(0.0, 1.0);   // look 18: unit gradient of the shore distance (offshore), for along-shore weed beds
      if (uShoreOn > 0.5) {
        vec2 suv = (vWorld.xz - uShoreXf.xy) / uShoreXf.z + 0.5;
        vec2 se = min(suv, 1.0 - suv);
        float inField = smoothstep(0.0, 0.1, min(se.x, se.y));   // look 26: wider (was 0.02: a straight seam at the field edge)
        vec4 sg = texture2D(uShore, clamp(suv, 0.0, 1.0));
        float dn = sg.r * uShoreXf.w;
        if (uShoreFarOn > 0.0) dn = mix(dn, max(dn, texture2D(uShoreFar, clamp(suv, 0.0, 1.0)).r * uShoreFarOn), smoothstep(228.0, 252.0, dn));
        dShore = mix(2000.0, dn, inField);
        beach = clamp(sg.g, 0.0, 1.0) * inField;
        beachShore = mix(1.0, clamp(sg.a, 0.0, 1.0), inField);
        float sk = 6.0 / uShoreXf.z;
        vec2 sgr = vec2(texture2D(uShore, clamp(suv + vec2(sk, 0.0), 0.0, 1.0)).r - texture2D(uShore, clamp(suv - vec2(sk, 0.0), 0.0, 1.0)).r,
                        texture2D(uShore, clamp(suv + vec2(0.0, sk), 0.0, 1.0)).r - texture2D(uShore, clamp(suv - vec2(0.0, sk), 0.0, 1.0)).r);
        if (dot(sgr, sgr) > 1e-8) shoreG = normalize(sgr);
      }
      float rockyMul = ${WATER_OPT >= 1 ? 'mix(2.6, 1.0, beachShore)' : '1.0'};
      // break the bands up (weed, rock, an uneven bottom), more so toward the beach
      float dj = max(dShore + (gn01(vWorld.xz / 38.0) - 0.5) * 22.0 * (1.0 - smoothstep(30.0, 140.0, dShore)), 0.0);
      // ==== [water: colour] ============================================================================
      // look 39: one physical body for the whole lake, everywhere (the painted lakeBody bands and the along-shore shoal
      // blotches are deleted): the bathymetry estimate from the shore distance, the floor's own colour, woBody optics.
      // Near the camera the depth-buffer model below replaces it with the measured bed.
      float physK = 1.0;
      float dE = max(baDepth(dj * rockyMul), 0.02);
      {
        vec3 bedF = lbFloorCol(dE) * (LB_AMB + LB_SUNK * max(L.y, 0.0) * shd);   // look 35: the floor's own depth ramp
        col = dwBody(bedF, dE, max(V.y, 0.0));
      }
      #ifdef USE_REFR
      // look 11: depth-buffer transmission. The opaque pre-pass (lake bed, foils, hulls, shoreline) gives the depth
      // behind this pixel; the water's own depth comes from gl_FragCoord.z, both linearised with the near camera.
      // Beer-Lambert absorption of what lies below (red first), mixed toward the CDA depth colours with depth.
      if (uRefrOn > 0.5) {
        vec2 suv0 = gl_FragCoord.xy / uBufSize;
        float wz = dwLinZ(gl_FragCoord.z);
        float okNear = 1.0 - step(0.02 * vViewZ + 0.5, abs(wz - vViewZ));   // the far pass has another projection
        dwK = uDwOn * okNear * (1.0 - smoothstep(DW_FADE0, DW_FADE1, dist));
        if (dwK > 0.001) {
          float rk = dist / max(vViewZ, 1e-3);   // view z -> length along the ray
          float zd0 = texture2D(uSceneDepth, suv0).r;
          float th0 = max((dwLinZ(zd0) - wz) * rk, 0.0);
          // look 39 (brief 1.3): true refraction. rd = refract(−V, N, 1/ior), N = the macro wave normal + ${Math.round(WO.detailShare * 100)} % of the ripple
          // detail. Low: rd hits a flat bed at this pixel's measured depth. High: a ${WO.marchSteps}-step march of rd through the
          // pre-pass depth plus one binary refine, so rocks and slopes show parallax. The hit then wobbles by
          // detail.xz × ${WO.warpK} × depth (≤ ${WO.warpMax} m, the cellophane look) and is projected back into the pre-pass.
          vec3 Nr = normalize(Nm + ${WO.detailShare.toFixed(3)} * (Nd - Nm));
          vec3 rdW = refract(-V, Nr, 1.0 / WO_IOR);
          float dP = min(th0 * max(V.y, 0.05), 60.0);   // vertical depth under this pixel, unbent
          float tP = dP / max(-rdW.y, 0.08);           // distance along rd to a flat bed at that depth
          vec3 hitW = vWorld + rdW * tP;
          // look 40: at grazing views the refracted ray runs nearly flat and its hit smeared the bed into horizontal streaks:
          // no bend below view y ${WO.refrGrazing[0]}, full from ${WO.refrGrazing[1]}, and the lookup's screen offset is capped at ${WO.refrMaxUV}
          float refrK = smoothstep(${WO.refrGrazing[0].toFixed(3)}, ${WO.refrGrazing[1].toFixed(3)}, V.y);
          #ifndef WATER_LOW
          if (dP > 0.05 && refrK > 0.0) {
            float tPrev = 0.0, tHit = -1.0;
            for (int i = 1; i <= ${WO.marchSteps}; i++) {
              float t = tP * ${WO.marchReach.toFixed(3)} * float(i) / ${WO.marchSteps.toFixed(1)};
              vec4 cp = projectionMatrix * (viewMatrix * vec4(vWorld + rdW * t, 1.0));
              vec2 q = cp.xy / max(cp.w, 1e-4) * 0.5 + 0.5;
              if (q.x < 0.001 || q.y < 0.001 || q.x > 0.999 || q.y > 0.999) break;
              if (cp.w >= dwLinZ(textureLod(uSceneDepth, q, 0.0).r)) { tHit = t; break; }   // cp.w = the point's view depth
              tPrev = t;
            }
            if (tHit > 0.0) {   // one binary refine between the last point in front and the first behind
              float tm = 0.5 * (tPrev + tHit);
              vec4 cm = projectionMatrix * (viewMatrix * vec4(vWorld + rdW * tm, 1.0));
              bool mHit = cm.w >= dwLinZ(textureLod(uSceneDepth, cm.xy / max(cm.w, 1e-4) * 0.5 + 0.5, 0.0).r);
              hitW = vWorld + rdW * (mHit ? 0.5 * (tPrev + tm) : 0.5 * (tm + tHit));
            }
          }
          #endif
          hitW.xz += clamp((Nd - Nm).xz * ${WO.warpK.toFixed(4)} * dP, vec2(-${WO.warpMax.toFixed(3)}), vec2(${WO.warpMax.toFixed(3)}));
          vec4 hc = projectionMatrix * (viewMatrix * vec4(hitW, 1.0));
          vec2 rOff = hc.xy / max(hc.w, 1e-4) * 0.5 + 0.5 - suv0;
          rOff *= min(1.0, ${WO.refrMaxUV.toFixed(4)} / max(length(rOff), 1e-5));
          vec2 ruv = suv0 + rOff * refrK * (1.0 - smoothstep(60.0, 200.0, dist));   // far: no bend (as before)
          ruv = clamp(ruv, vec2(0.001), vec2(0.999));
          float zd = texture2D(uSceneDepth, ruv).r;
          if (dwLinZ(zd) < wz + DW_RMARG + 0.002 * wz || zd0 >= 0.99999 && zd < 0.99999) { ruv = suv0; zd = zd0; }   // look 20: only true underwater geometry refracts (margin; sky never bends in)
          float hasBed = step(zd, 0.99999);
          float th = max((dwLinZ(zd) - wz) * rk, 0.0);
          float vy = max(V.y, 0.05);
          // the terrain's bed stops ~2 m down: past it, a shelf from the shore distance takes over smoothly
          float dMeas = mix(1e4, th * vy, hasBed);
          #if DW_PHYS
          // look 19: the sloping bed mesh is measured wherever it is drawn; elsewhere the same bathymetry profile
          float dEst = max(baDepth(dj * rockyMul), 0.02);
          float past = 1.0 - hasBed;
          #else
          float dEst = max(DW_SHELF * dj, 2.2);
          float past = smoothstep(1.4, 2.8, dMeas);
          #endif
          float dV = mix(dMeas, dEst, past);
          float ray = min(mix(th, dEst / vy, past), 120.0);
          // look 12: sandbars and hollows (two noise scales) so the shallow-to-deep edge is organic, not a stripe
          float bn = 1.0 + DW_BNOISE * ((gn01(ROT2 * vWorld.xz / 17.0 + 2.3) - 0.5) * 1.4 + (gn01(ROT1 * vWorld.xz / 5.5 - 7.1) - 0.5) * 0.6)
                   * smoothstep(0.3, 1.2, dV) * (1.0 - smoothstep(0.7 * LB_FADE, LB_FADE, dV));   // look 17: no bathymetry blotches past 5 m (was 6–12 m)
          #if DW_PHYS
          bn = mix(1.0, bn, past);   // look 19: the mesh has its own sandbars
          #endif
          dV *= bn; ray *= bn;
          dwDepth = dV;   // look 15: the waterline alpha fade (look 21: held opaque over objects, below)
          float shS = 1.0;   // look 39: the bed's own sun shadow (1 = lit), set below on 'high'
          #if DW_PHYS
          vec3 bedR = texture2D(uSceneTex, ruv).rgb;
          #ifndef WATER_LOW
          { // look 39 (brief 1.2): depth blur. 4 jittered taps on a randomly rotated cross, radius ${WO.blurPerM} m per metre of
            // water path (≤ ${WO.blurMaxPx} px); a tap that lands on something in front of the surface (hull, foil) is rejected
            float rW = ${WO.blurPerM.toFixed(4)} * ray;
            vec2 rUV = min(vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * rW / max(hc.w, 1e-3) * 0.5, vec2(${WO.blurMaxPx.toFixed(1)}) / uBufSize);
            if (rUV.y * uBufSize.y > 0.5) {
              float an = 6.2831853 * hash12(gl_FragCoord.xy);   // static per pixel (no frame-to-frame crawl)
              vec2 e1 = vec2(cos(an), sin(an)), e2 = vec2(-e1.y, e1.x);
              vec3 acc = bedR; float wsum = 1.0;
              for (int i = 0; i < 4; i++) {
                vec2 o = (i == 0 ? e1 : (i == 1 ? -e1 : (i == 2 ? e2 : -e2))) * (0.55 + 0.45 * hash12(gl_FragCoord.yx + float(i) * 3.7));
                vec2 tq = clamp(ruv + o * rUV, vec2(0.001), vec2(0.999));
                if (dwLinZ(textureLod(uSceneDepth, tq, 0.0).r) > wz + DW_RMARG) { acc += textureLod(uSceneTex, tq, 0.0).rgb; wsum += 1.0; }
              }
              bedR = acc / wsum;
            }
          }
          #endif
          vec3 bedT = mix(bedR, texture2D(uSceneTex, suv0).rgb, 0.15 * step(zd0, 0.99999));   // look 39: 15 % unbent (look 26: 30 %), so ripple edges stay soft
          vec3 bed = mix(bedT, lbFloorCol(dV) * (LB_AMB + LB_SUNK * max(L.y, 0.0) * shd), past);   // look 35: floor depth ramp   // look 21: unmeasured bed = the mesh's own sunlit sand (was 0.25 + 0.55 L.y)
          // look 21: is the pre-pass hit the lakebed, or an object above it (foil, hull, rudder)? Object hits get no
          // lakebed texture or caustics, a capped highlight and an opaque body (no raw see-through at the waterline).
          float dEs = baDepth(dShore * rockyMul);
          float onBed = max(past, smoothstep(0.5, 0.75, dMeas / max(dEs, 0.12)));
          { float lb = dot(bed, vec3(0.2126, 0.7152, 0.0722)), cap = DW_OBJCAP * 1.6 * dot(LB_SAND, vec3(0.2126, 0.7152, 0.0722)) * (LB_AMB + LB_SUNK * max(L.y, 0.0));
            bed = mix(bed * min(1.0, cap / max(lb, 1e-4)), bed, onBed); }
          dwDepth = mix(max(dV, DW_WLFADE + 0.01), dV, onBed);
          bed = max(bed, LB_FLOOR * LB_SAND * (LB_AMB + LB_SUNK * max(L.y, 0.0) * shd) * onBed);   // look 26: soft floor on the lakebed (no dark jagged rims)
          vec3 bedObj = bed;
          // look 39 (fix 9): the boat's and the shoreline's shadows at the BED, looked up where the refracted sun ray from
          // the bed point leaves the surface, with a filter radius that grows with depth (${WO.shadowSoftPerM} texel per m): soft
          // deep shadows. They darken the bed's sunlit share only, never the surface reflection.
          #ifdef WATER_SUNSHADOW
          {
            vec3 sR = refract(-L, vec3(0.0, 1.0, 0.0), 1.0 / WO_IOR);                 // sunlight's direction in the water
            vec3 bedP = vWorld + rdW * (dV / max(-rdW.y, 0.08));
            vec3 surfP = bedP - sR * (dV / max(-sR.y, 0.05));
            float rad = min(${WO.shadowSoftPerM.toFixed(3)} * dV, ${WO.shadowSoftMax.toFixed(1)});
            shS = (uSunShadowP.x > 0.5 ? sunShadowR(surfP, 1.5 + rad) : 1.0) * wideShadowR(surfP, 1.25 + rad);
            ${WATER_OPT >= 1 ? 'float shMask = max(onBed, smoothstep(0.18, 0.55, dMeas));' : 'float shMask = onBed;'}
            bed *= mix(1.0, 1.0 - ${WO.shadowSunShare.toFixed(3)} * (1.0 - shS), shMask);
          }
          #endif
          #else
          vec3 bed = mix(texture2D(uSceneTex, ruv).rgb, DW_BED_DEEP, past);
          float onBed = 1.0; vec3 bedObj = bed;
          #endif
          // look 16: procedural lakebed under the transmission: sand ripples (0–1.5 m), rock / weed patches (1–4 m)
          float lbW = 0.0;
          #if LB_PAINT
          {
            vec2 bq = (cameraPosition - V * (dist + ray)).xz;
            // look 20: no sin() ripples, no shore-gradient frame, no tight bands (they drew black contour rings).
            // Soft 2-octave fBM patches, very wide blend, muted olive-brown; fine grain fades out with distance.
            float hfK = 1.0 - smoothstep(LB_HF0, LB_HF1, dist + ray);
            // look 21: elongated, domain-warped beds stretched along the shore. The along-shore angle (shore field,
            // ±24 m) picks two of 8 fixed global frames and blends them, so no frame follows the contours (no rings).
            // look 26: no shore-angle bins (the angle jumps across the shore field's ridges and at its wrap drew straight
            // seams): two fixed global frames (23° and 118°) blended by a slow continuous world-space weight
            float wB = smoothstep(0.25, 0.75, gn01(bq / 140.0 + 2.9));
            vec2 qB = bq + LB_WARP * 2.0 * (vec2(gn01(bq / 23.0 + 1.3), gn01(ROT2 * bq / 23.0 - 4.7)) - 0.5);
            float fb = mix(lbBeds(qB, 0.4014), lbBeds(qB, 2.0595), wB);
            fb += LB_EDGE * (gn01(ROT1 * qB / 2.2 + 7.7) * 0.6 + gn01(ROT2 * qB / 0.8 - 2.9) * 0.4 * hfK - 0.5);   // rocky / pebbly edge breakup
            float sandK = 1.0 - smoothstep(0.6 * LB_RDEPTH, LB_RDEPTH, dV);
            float sv = gn01(ROT1 * bq / 3.1 + 2.7) * 0.6 + gn01(ROT2 * bq / 1.3 - 5.1) * 0.4 * hfK;
            bed = mix(bed, mix(bed, LB_SAND, 0.35) * (1.0 - 0.5 * LB_RIP + LB_RIP * mix(0.5, sv, 0.4 + 0.6 * hfK)), sandK);
            { // look 17: fine pebbles and weed tufts in 0–2.5 m; look 20: soft bands, gone with distance (no shoreline moiré)
              float pk2 = (1.0 - smoothstep(1.6, 2.5, dV)) * hfK;
              float pb = smoothstep(0.5, 0.85, gn01(bq * 5.3 + 1.7)) * 0.6 + smoothstep(0.55, 0.9, gn01(ROT2 * bq * 11.0 - 4.2)) * 0.4 * (1.0 - smoothstep(0.4 * LB_HF0, LB_HF0, dist + ray));
              float tuft = smoothstep(0.55, 0.9, gn01(ROT1 * bq * 2.6 + 9.4));
              bed *= 1.0 - 0.6 * LB_PEB * pk2 * clamp(pb, 0.0, 1.0);
              bed = mix(bed, LB_PATCH, 0.5 * LB_PEB * pk2 * tuft);
            }
            lbW = smoothstep(LB_P0, LB_P1, fb) * smoothstep(0.7 * LB_W0, LB_W0, dV) * (1.0 - smoothstep(LB_W1, 1.4 * LB_W1, dV)) * LB_WEED * (1.0 - smoothstep(0.75 * LB_FADE, LB_FADE, dV));
            bed = mix(bed, LB_PATCH * (0.85 + 0.3 * gn01(ROT2 * bq / 5.7 - 3.9)), lbW);   // never darker than 0.85 x patchCol
            bed = mix(bedObj, bed, onBed); lbW *= onBed;   // look 21: none of it on the foil / hulls
          }
          #endif
          // look 43 (Grant: live build's turtleshell caustics back): dual-layer drifting Worley cell-edge lace on the shallow bed
          // (look 26-36: laceW, counter-scrolling, domain-warped, +/-0.015 chromatic split), sunlit only, crisp in the shallows
          // and fading out smoothly with depth (smoothstep(0.05, 0.5) in, exp(-d * CAU_ATT) and a wide smoothstep tail out to
          // DW_CMAX). The lookup point is now the refracted bed hit (bpC), so the net sits on the bed under ripple refraction.
          // Controls: DW_CSTR (strength), DW_CSCALE (cells per m), DW_CW (edge width), CAU_ATT, DW_CMAX, DW_CNEAR, CAU_MEAN, CAU_CONTRAST.
          #ifndef WATER_LOW
          if (hasBed > 0.5 && dMeas < DW_CMAX && dist < DW_CNEAR) {
            vec3 bpC = vWorld + rdW * (dV / max(-rdW.y, 0.08));
            vec2 cp = bpC.xz * DW_CSCALE;
            float tc = uTime * DW_CSPEED;
            cp += 0.55 * (vec2(gn01(cp * 0.21 + vec2(tc * 0.07, 1.3)), gn01(ROT1 * cp * 0.21 - vec2(2.9, tc * 0.06))) - 0.5);   // look 26: domain warp
            vec2 dsp = 0.015 * normalize(Nd.xz + vec2(1e-4, 0.0));   // look 30: slight chromatic dispersion
            vec3 cau;
            for (int ch = 0; ch < 3; ch++) {
              vec2 cq = cp + dsp * float(ch - 1);
              float c1 = laceW(cq + vec2(0.31, -0.17) * tc, tc, DW_CW);
              float c2 = laceW(ROT2 * cq * 1.37 - vec2(0.31, -0.17) * tc * 1.1 + 5.3, tc * 1.21, DW_CW);   // look 26: counter-scrolling
              ${WATER_OPT === 2 ? 'float cv = 0.65 * c1 * c2 + 0.18 * (c1 + c2); cau[ch] = mix(CAU_MEAN, pow(clamp(cv, 0.0, 1.5), 1.35), CAU_CONTRAST);' : 'cau[ch] = mix(CAU_MEAN, 0.6 * c1 * c2 + 0.2 * (c1 + c2), CAU_CONTRAST);'}
            }
            float cf = smoothstep(0.05, 0.5, dMeas) * exp(-dMeas * CAU_ATT) * (1.0 - smoothstep(0.4 * DW_CMAX, DW_CMAX, dMeas))
                     * (1.0 - smoothstep(0.6 * DW_CNEAR, DW_CNEAR, dist)) * mix(1.0, onBed, CAU_OBJ);
            { // look 33: 65 % less on dark weed / kelp: bed brightness vs. sunlit golden sand at this depth's light
              float sl = dot(CAU_SANDLIT * (LB_AMB + LB_SUNK * max(L.y, 0.0) * shd), vec3(0.2126, 0.7152, 0.0722));
              float wr = dot(bed, vec3(0.2126, 0.7152, 0.0722)) / max(sl, 1e-4);
              cf *= 1.0 - CAU_WEEDCUT * (1.0 - smoothstep(0.2, 0.55, wr)); }
            bed *= 1.0 + DW_CSTR * mix(0.25, 1.0, uDay) * cau * cf * shd * shS * smoothstep(0.0, 0.25, L.y) * (1.0 - 0.6 * smoothstep(0.08, 0.3, 1.0 - Nd.y)) * mix(vec3(0.72, 0.82, 1.0), CAU_TINT, uDay);
          }
          #endif
          #if DW_PHYS
          // look 19: strictly physical body: Beer-Lambert transmission over the true water depth (red goes first,
          // so sand reads olive-jade at 1–3 m), tending to the deep in-scatter colour as T.g falls. No painted ramp.
          vec3 dw = dwBodyT(bed, dV, dV / max(-rdW.y, 0.2));   // look 39: view path = the refracted ray's path to the bed   // look 35: one body near and far (was bed·T + dwDeep·(1 − e^(−0.22 d)): the curved seam)   // look 33: refracted·T + scatter·(1 − exp(−0.22 d)): clear shallows (look 30: scatter·(1 − T))
          #else
          vec3 Tr = exp(-ray * DW_ABS);
          // look 12: almost no in-scatter in the first DW_CLEAR m, so the sand shows through to the shoreline
          float sw = 1.0 - exp(-ray * mix(DW_SCAT_SH, DW_SCAT, smoothstep(0.6 * DW_CLEAR, 1.6 * DW_CLEAR, dV)));
          vec3 dw = mix(bed * Tr, dwAnchor(dV), sw);
          // look 11b: sunlit shallows over sand glow (the reference's luminous teal), most at 0.5–2 m
          dw *= 1.0 + DW_GLOW * smoothstep(0.2, 0.8, dV) * (1.0 - smoothstep(2.0, 4.0, dV)) * shd * smoothstep(0.05, 0.4, L.y);
          dw = mix(dw, min(dw, LB_WEEDW), 0.55 * lbW);   // look 16: weed beds darken the water above them
          #endif
          col = mix(col, dw, dwK);
        }
      }
      #endif
      // look 39: look 03's painted shallow band and pass 2's far weed mottling deleted with lakeBody (the physical body and the
      // drawn bed carry both now)
      // pass 2: slow-drifting wind puffs read as a faint cool darkening of the body as well as rougher water
      col *= mix(vec3(1.0), vec3(0.88, 0.93, 1.0), (gustF - 0.3) * 0.9 * step(0.0, gustF - 0.3)) * (1.0 - 0.07 * slickF);   // pass 3: slicks a touch darker
      col *= mix(0.78, 1.0, smoothstep(0.0, 0.45, L.y)) * (1.0 + (nb - 0.5) * 0.12);   // look 28: the macro N·L body term removed (was × clamp(1 + 0.45(N·L − L.y), 0.6, 1.4))
      { // look 16: per-facet sun shading from the detailed normal: lit slopes brighten, back slopes drop to teal-blue
        float fsh = (dot(Nd, L) - dot(Nm, L)) * WC_FACET * 2.2 * smoothstep(0.02, 0.2, L.y) * (1.0 - smoothstep(250.0, 900.0, dist));
        col *= clamp(1.0 + max(fsh, 0.0), 1.0, ${WO.facetMax.toFixed(3)});   // look 39: ≤ ${WO.facetMax} (was 1.55: milky lit facets)
        col = mix(col, min(col, WC_SHADOW), clamp(-fsh, 0.0, 0.6) * (1.0 - (1.0 - ${(LOOK.waterChop?.troughOnBody ?? 0).toFixed(3)}) * float(DW_PHYS) * dwK));   // look 25: deep troughs over the physical body too   // look 19: no teal paint over the physical body
        col *= 1.0 - WC_AO * clamp(-fsh * 1.6, 0.0, 1.0);   // look 17: trough self-shadowing
        col *= mix(1.0 - WL_DARK, 1.0 + 0.4 * WL_DARK, laneT);   // look 17: glassy lanes a touch darker
      }
      col *= shdBody;   // look 04: was mix(vec3(0.46, 0.54, 0.7), 1, shd): the long, dark, hard shadow on the water
      // beach swash: a soft animated foam/wash line where the water meets the sand (beach mask only;
      // rocky shores, the marina and the resort frontage get none)
      if (beach > 0.01 && dShore < 12.0) {
        ${WATER_OPT === 2 ? 'float dSw = max(dShore + (gn01(vWorld.xz * 0.065) - 0.5) * 2.2 + (gn01(vWorld.xz * 0.22 + 4.1) - 0.5) * 0.7, 0.0);' : 'float dSw = dShore;'}
        float ph = vnoise(vWorld.xz / 23.0) * 6.2831853;
        float sw = 0.5 + 0.5 * sin(uTime * 0.75 + ph);                   // run-up and backwash, ~8 s
        float e = 0.7 + 3.0 * sw;                                         // swash edge, m from the waterline
        float lead = exp(-pow((dSw - e) / (0.5 + 0.35 * sw), 2.0));
        float film = (1.0 - smoothstep(0.0, e, dSw)) * (0.22 + 0.3 * (1.0 - sw));
        float e2 = 5.0 + 2.2 * (0.5 + 0.5 * sin(uTime * 0.75 + ph - 2.1));  // the next wavelet coming in
        float lead2 = 0.4 * exp(-pow((dSw - e2) / 0.8, 2.0));
        float amt = clamp(lead + film + lead2, 0.0, 1.0);
        float lacy = mix(foamPattern(vWorld.xz * 0.7, uTime * 0.6), 0.55, smoothstep(0.03, 0.25, foot));
        shoreFoam = beach * smoothstep(0.0, 0.3, amt) * smoothstep(0.85 - 0.6 * amt, 1.05 - 0.4 * amt, lacy + 0.35 * amt);
        shoreFoam *= (1.0 - smoothstep(400.0, 1100.0, dist)) * SHORE_FOAM_K;   // look 15: 90 % less surf ribbon
        { // look 26: lacy cellular foam where the water is under SH_LACE_D deep: two drifting Worley webs gated by fBM,
          // high contrast, breaking into bubbles and islands as it runs up the wet tan sand (averaged out far away)
          float shM = 1.0 - smoothstep(0.35 * SH_LACE_D, SH_LACE_D, mix(baDepth(dSw * rockyMul), dwDepth, step(0.001, dwK) * dwK));
          vec2 fp = vWorld.xz + 0.35 * warp;
          float w1 = laceW(fp * 1.25 + vec2(0.21, -0.13) * uTime, uTime * 0.45, 0.2);
          float w2 = laceW(ROT2 * fp * 2.9 - vec2(0.17, 0.11) * uTime, uTime * 0.7, 0.16);
          float fbm = gn01(fp * 0.55 + uTime * 0.03) * 0.6 + gn01(ROT1 * fp * 1.9 - uTime * 0.05) * 0.4;
          float web = max(w1, 0.75 * w2) * smoothstep(0.3, 0.65, fbm + 0.45 * amt);
          float lf = smoothstep(0.4, 0.62, web + 0.25 * lead) * shM * smoothstep(0.05, 0.45, amt + 0.4 * shM);
          lf = mix(lf, 0.35 * shM * amt, smoothstep(0.04, 0.25, foot));
          shoreFoam = max(shoreFoam, beach * lf * SH_LACE * (1.0 - smoothstep(300.0, 900.0, dist)));
          shoreFoam *= mix(0.75, 1.25, windFactor());   // look 27: shore lapping foam independent of the crest threshold
          { // look 30: animated swash under 1.2 m: rolling bands sin(depth·10 − t·2.2 + fbm·4) eroded by a lacy Worley web,
            // so white foam washes up the sand and draws back
            float wdS = mix(baDepth(dSw * rockyMul), dwDepth, step(0.001, dwK) * dwK);
            float swF = 1.0 - smoothstep(0.8, 1.2, wdS);
            if (swF > 0.001) {
              float sf = gn01(fp * 0.5) * 0.65 + gn01(ROT1 * fp * 1.1 + 3.3) * 0.35;
              float band = smoothstep(0.45, 0.95, 0.5 + 0.5 * sin(wdS * 10.0 - uTime * 2.2 + sf * 4.0));
              float sweb = laceW(fp * 1.6 - vec2(0.12, 0.09) * uTime, uTime * 0.6, 0.24);
              float sw = smoothstep(0.35, 0.6, sweb * band + 0.25 * band) * swF * SWASH_K * (1.0 - smoothstep(150.0, 500.0, dist));
              shoreFoam = max(shoreFoam, beach * sw);
            }
          }
        }
        col = mix(col, SH_WET * 0.8, 0.35 * beach * (1.0 - smoothstep(0.0, SHORE_WET_W, dSw)));   // look 26: wet tan sand #8f7a58  // look 15: narrow dark wet edge (was a 0.7–3.7 m pale sandy swash)
      }
      // pass 2: light, broken foam streaks / micro-whitecaps: only on the steeper crests, in cells stretched
      // along the wind, thinning in the lulls and fading with distance so they never tile far out
      {
        vec2 wp = vec2(dot(vXZ, wd), dot(vXZ, vec2(-wd.y, wd.x)));
        float cell = vnoise(vec2(wp.x / 2.2, wp.y / 0.55) + vec2(-uTime * 0.35, 0.0)) * 0.65 + vnoise(vec2(wp.x / 0.9, wp.y / 0.3) - vec2(uTime * 0.8, 3.7)) * 0.35;
        float sparse = smoothstep(0.55, 0.8, vnoise(ROT2 * vXZ / 17.0 - wd * uTime * 0.02));
        microCap = smoothstep(0.72, 0.95, crestH) * smoothstep(0.66, 0.82, cell) * sparse * mix(0.45, 1.0, gustF) * smoothstep(0.2, 0.45, windFactor());   // look 27: off below ~8 kt
        microCap *= 0.55 * (1.0 - smoothstep(60.0, 320.0, dist)) * (1.0 - smoothstep(0.08, 0.3, foot)) * smoothstep(13.0, 20.0, uWindSpeed);   // look 36: clean below 13 kt
        // look 26: foam breakup on the sharpest chop crests. This wave model has no Jacobian, so the fold measure is the
        // ripple slope over a reference steepness: smoothstep(0.55, 0.85, slope / CAP_STEEP), on the crests, in cells
        float jk = length(Nd.xz) / max(Nd.y, 0.2) / CAP_STEEP;
        microCap = max(microCap, CAP_K * smoothstep(0.55, 0.85, jk) * smoothstep(0.45, 0.8, crestH) * smoothstep(0.5, 0.75, cell)
                   * (1.0 - smoothstep(40.0, 220.0, dist)) * (1.0 - smoothstep(0.05, 0.2, foot)));
      }
      // sun through the crests
      vec3 Lt = normalize(L + Nd * 0.6);
      float sss = pow(clamp(dot(V, -Lt), 0.0, 1.0), 4.0) * (0.25 + 0.75 * crestH);
      sss *= smoothstep(-0.02, 0.08, L.y) * (1.0 - smoothstep(30.0, 360.0, dist));
      col += srgb2lin(uSssCol) * sss * uSssGain * 0.5 * shd;
      // look 11: thin backlit crests toward the sun take a little of the CDA scatter teal (LOOK.depthWater.sss)
      col = mix(col, DW_SSS, DW_SSSK * clamp(sss * (0.4 + 0.6 * crestH) * 2.5, 0.0, 1.0) * shd * (1.0 - 0.7 * float(DW_PHYS) * dwK));   // look 19: less painted teal on the body
      { // look 27: exaggerated crest SSS (replaces look 26's glow): backlit + crest-gated, wind-scaled, in the body
        // before the Fresnel sky mix, so crests glow from within and troughs stay dark
        float backLight = pow(clamp(dot(V, -L + Nd * 0.4), 0.0, 1.0), 3.0);   // look 30: N·0.4 (was 0.35)
        float dynamicSSS = uSSSIntensity * mix(0.15, 1.15, smoothstep(0.15, 0.85, windFactor()));
        col += uSSSColor * (backLight * 0.9 + ${WO.sssFloor.toFixed(3)}) * crestMaskF() * dynamicSSS   /* look 39: no unlit 0.2 floor (milky crests) */ * smoothstep(-0.02, 0.08, L.y) * (1.0 - smoothstep(400.0, 1500.0, dist));
      }
      // look 03: the body takes a little of the sky's hue toward the horizon (luminance kept), so lake and sky connect
      { float lb = dot(col, vec3(0.2126, 0.7152, 0.0722)), la = max(dot(uAtmHor, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
        col = mix(col, uAtmHor * (lb / la), uLkWave2.w * smoothstep(250.0, 1400.0, dist)); }   // look 12: was 60..900 m
      // ==== [water: reflection] ========================================================================
      // Fresnel (Schlick, look 03: F0 = LOOK.water.f0, stylised above water's 0.02): steep views show the body,
      // grazing views the sky
      // look 26: at grazing angles each ripple flipped between full sky and full body (horizontal bands): the
      // Fresnel term and reflection direction take a normal eased toward the macro wave normal there
      float gzK = 1.0 - smoothstep(0.04, 0.4, clamp(dot(Nm, V), 0.0, 1.0));
      vec3 Nf = normalize(mix(Nd, Nm, ${(LOOK.water.grazingSmooth ?? 0).toFixed(3)} * gzK));
      float NdV = max(dot(Nf, V), 0.001);
      Fv = FS_F0 + FS_K * pow(1.0 - NdV, FS_POW);   // look 28: softened 0.02 + 0.80(1 − N·V)^4 (look 27: Schlick 0.02/0.98/5 capped 0.85)
      Fv *= mix(1.12, 0.82, gustF) * (1.0 + 0.12 * slickF);   // rougher patches mirror less sky at grazing angles (masking): darker cat's paws
      Fv = clamp(Fv, FS_F0, FV_MAX);   // look 28: 0.02–0.78
      vec3 R = reflect(-V, Nf);
      R.y = max(R.y, 0.03);   // look 30: 0.03 (look 28: 0.02) before the sky/IBL lookup
      // the facets that face the camera dominate at grazing angles, so the mean reflection looks higher
      // up the (bluer) sky than the mirror direction of the mean normal
      float lift = uReflLift * sqrt(fadedVar + microVar + uNoiseVar + uBaseVar) * (1.0 - NdV) * (1.0 - NdV);
      R.y += lift;
      R = normalize(R);
      float rough = clamp(sqrt(sqrt(2.0 * (fadedVar + microVar) + 1e-6)), 0.0, 0.6);
      vec3 refl = atmSky(R, rough);
      if (uRidge > 0.5) {
        // the mountains round the lake, from the measured skyline, darken the reflection low down;
        // G of the skyline adds the shore forest's canopy (horizonFromHeights), a darker band above
        float el = degrees(asin(clamp(R.y, -1.0, 1.0)));
        float raz = atan(R.z, R.x);
        float hz = ridgeDeg(raz);
        float aa = max(fwidth(el), 0.03);
        float sa = max(aa, 0.9 * degrees(lift));   // the lifted mean still sees part of the shore below
        if (uRidge > 1.5) {
          float hzT = max(texture2D(uHorizon, vec2(raz / 6.2831853 + 0.5, 0.5)).g * 12.0, hz);
          refl = mix(refl, uHillLin * 0.72, 1.0 - smoothstep(hzT - aa, hzT + sa, el));
        }
        refl = mix(refl, uHillLin, 1.0 - smoothstep(hz - aa, hz + sa, el));
      }
      #ifdef USE_PLANAR
      if (uPlanarOn > 0.5) { vec4 pr = planarRefl(Nd, dist); refl = mix(refl, pr.rgb, pr.a * PL_MIX); }   // pass 4: the boat, shore trees and Resort mirrored; look 28: mix(ibl, planar, a × 0.85)
      #endif
      refl = mix(refl, vec3(dot(refl, vec3(0.299, 0.587, 0.114))), SKY_DESAT);   // look 29: sky + planar reflection 25 % desaturated (no pink mud on the teal)
      // reflectance: the owner's teal reads through near the boat; the far lake mirrors the sky fully
      refl *= mix(W_REFL_DARK, 1.0, smoothstep(400.0, 2500.0, dist));   // look 11: darker, richer near/mid reflections
      refl = mix(refl, vec3(dot(refl, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.9, 1.0, 1.04), W_REFL_DESAT * step(0.5, uAtmOn) * (1.0 - smoothstep(600.0, 3000.0, dist)));   // look 14: no purple crush
      refl = mix(refl, GZ_SLATE * (0.6 + 0.4 * dot(refl, vec3(0.2126, 0.7152, 0.0722)) / max(dot(GZ_SLATE, vec3(0.2126, 0.7152, 0.0722)), 1e-3)),
                 GZ_SLATEK * pow(1.0 - NdV, 3.0) * smoothstep(60.0, 500.0, dist));   // look 26: cool slate-blue sky in the grazing distant chop
      // look 39 (fix 6): over deep water the deep colour goes in under the reflection, so it tints at grazing angles too
      // (no grey deep water): body → deep × ${WO.deepUnder} × (1 − F), from ${WO.deepUnderFrom} to ${WO.deepUnderTo} m out, where the estimate is past 6 m deep
      col = mix(col, mix(WO_DEEP_N, WO_DEEP, uDay) * woLit(), ${WO.deepUnder.toFixed(3)} * (1.0 - Fv) * smoothstep(${WO.deepUnderFrom.toFixed(1)}, ${WO.deepUnderTo.toFixed(1)}, dist) * smoothstep(WO_D0, 12.0, dE));
      col = mix(col, refl, Fv * mix(uReflNear, uReflMax, smoothstep(150.0, 1500.0, dist)));
      // look 22: far grazing angles brighten to soft silvery sky-blue (the reference's upper right)
      col = mix(col, W_SILVER, ${WO.silverK.toFixed(3)} * W_SILK * pow(1.0 - clamp(dot(Nm, V), 0.0, 1.0), W_SILP) * smoothstep(W_SIL0, W_SIL1, dist) * step(0.5, uAtmOn));
      // atmospheric perspective: the same FogExp2 as the land (mixed in output space, below)
      fogD = 1.0 - exp(-uFogDen * uFogDen * vViewZ * vViewZ);
      if (uDayHaze > 0.0) {   // + terrain's height haze: the same optical depth, so the far shore fades as one
        float hc = max(cameraPosition.y, 0.0), hp = max(vWorld.y, 0.0), dh = hp - hc;
        float od = abs(dh) > 1.0 ? uHazeH * (exp(-hc / uHazeH) - exp(-hp / uHazeH)) / dh : exp(-hc / uHazeH);
        fogD = 1.0 - (1.0 - fogD) * exp(-od * dist * uDayHaze);
      }
      fogOut = fogD;
      // sun: a soft path on the macro normal plus crisp glints on the detailed crests
      vec3 H = normalize(V + L);
      float VdH = clamp(dot(V, H), 0.0, 1.0);
      float Fh = 0.02 + 0.98 * pow(clamp(1.0 - VdH, 0.0, 1.0), 5.0);
      float cosH = max(dot(Nm, H), 1e-3);
      float cos2 = cosH * cosH;
      // ==== [water: sun glitter] =========================================================================
      // look 03: the calmed far ripples hand their slope to the lobe (calmVar), so the far path is a soft glowing band
      float sv = uBaseVar + fadedVar + uNoiseVar + microVar + calmVar;
      float Db = exp(-(1.0 - cos2) / cos2 / sv) / (3.14159265 * sv * cos2 * cos2);
      float cosC = max(dot(Nd, H), 1e-3);
      float cc2 = cosC * cosC;
      float svc = 0.0008 + 0.15 * uNoiseVar + fadedVar + microVar + calmVar;   // sunset: a tighter crest lobe
      float Dc = exp(-(1.0 - cc2) / cc2 / svc) / (3.14159265 * svc * cc2 * cc2);
      float crestF = 0.35 + 0.65 * crestH * crestH + 0.25 * gustF;   // crisp low-sun glints ride the crests
      // pass 2: a softer, broken shimmer: the smooth path is torn into drifting patches and the whole lobe
      // is turned down (the champagne colour comes from syncAtm)
      float brk = smoothstep(0.28, 0.72, vnoise(ROT3 * vXZ / 6.0 + wd * uTime * 0.06) * 0.6 + vnoise(ROT1 * vXZ / 1.9 - wd * uTime * 0.13) * 0.4);
      float raw = 0.25 * uGlintGain * uSunGain * Fh * (0.35 * Db * mix(0.25, 1.2, brk) / max(dot(Nm, V), 0.12) + crestF * Dc * mix(0.55, 1.1, brk) / max(dot(Nd, V), 0.12));
      raw *= 0.72 * smoothstep(-0.02, 0.06, L.y);
      glint = 1.45 * (1.0 - exp(-raw / 1.45));
      vec3 Rd = reflect(-V, Nd);
      float sp = pow(max(dot(Rd, L), 0.0), 2400.0);
      glint += 0.72 * uSparkle * uSunGain * sp * crestF * (1.0 - smoothstep(uLkGlit.x, uLkGlit.y, dist));   // look 03: sparkles near only
      #ifndef WATER_LOW
      // look 11: a tight GGX lobe (roughness LOOK.glintHDR) on the detailed crest normal: HDR peaks above the bloom
      // threshold on the sharpest facets only, near the camera
      {
        float nh = max(dot(Nd, H), 0.0);
        float aL = GH_A * clamp(laneK, 0.5, 1.4);   // look 17: glassier lanes = tighter lobe
        float a2 = aL * aL;
        float dd = nh * nh * (a2 - 1.0) + 1.0;
        float Dg = a2 / (3.14159265 * dd * dd);
        float nl = max(dot(Nd, L), 0.0), nvv = max(dot(Nd, V), 0.05);
        float k = 0.5 * aL;
        float Gs = (nl / (nl * (1.0 - k) + k)) * (nvv / (nvv * (1.0 - k) + k));
        float hdr = GH_GAIN * uSunGain * Fh * Dg * Gs / (4.0 * nvv) * crestF;
        hdr = GH_PEAK * (1.0 - exp(-hdr / GH_PEAK));
        glint += hdr * smoothstep(0.0, 0.08, L.y) * (1.0 - smoothstep(0.4 * GH_NEAR, GH_NEAR, dist));
      }
      #endif
      { // look 27: dual-lobe sun specular: a broad low sheen (flat-normal GGX-style) and a razor sparkle
        // sheen uses H.y (macroscale flat normal) so it stays visible off-axis without fine-facet zero-out
        float nhS = max(dot(Nd, H), 0.0);
        float nhF = max(H.y, 0.0);   // flat world-up normal: broad atmospheric sheen visible at all view angles
        float sheen = SPEC_SHEEN * pow(nhF, 6.0);
        float spark = pow(nhS, 360.0) * 4.0 *   /* look 30 (look 27: 320 × 3.5) */ mix(0.35, 1.0, windFactor()) * (1.0 - smoothstep(0.08, 0.3, foot));
        glint += (sheen + spark) * smoothstep(0.0, 0.08, L.y) * (1.0 - smoothstep(250.0, 900.0, dist));
      }
      glint *= (1.0 - fogD) * shdSpec;   // look 04: was × shd (the full shadow)
    }

    // ==== [water: foam] ==============================================================================
    // --- foam: wake field, boat contacts, and whitecaps in a breeze
    float foam = 0.0, cdk = 0.0;
    for (int i = 0; i < NC; i++) {
      vec4 c = uContacts[i];
      if (c.w <= 0.0) continue;
      float dd = length(vWorld.xz - c.xy) / c.z;
      foam += c.w * (1.0 - smoothstep(0.25, 1.0, dd));
      cdk += min(c.w * 2.0, 1.0) * (1.0 - smoothstep(0.0, 1.8, dd));   // look 04: contact darkening ring
    }
    col *= 1.0 - uLkRefl2.w * 0.6 * clamp(cdk, 0.0, 1.0);   // look 04: where hulls and struts enter the water
    float fn = 0.5;
    if (foam > 0.001 || uWhitecap > 0.001) {
      fn = vnoise(vWorld.xz * 4.0 + vec2(uTime * 0.7, -uTime * 0.4)) * 0.6 + vnoise(vWorld.xz * 9.0) * 0.4;
    }
    foam = clamp(foam, 0.0, 1.0) * smoothstep(0.32, 0.62, fn + 0.35 * clamp(foam, 0.0, 1.0));
    float crest = smoothstep(0.62 * uCrest, uCrest, vWorld.y) * smoothstep(0.55, 0.8, nb + 0.25 * fn);
    foam = max(foam, uWhitecap * crest * (1.0 - fogD));
    foam = max(foam, shoreFoam);
    foam = max(foam, microCap * (1.0 - fogD));
    float air = 0.0;
    if (wk.b + wk.a > 0.004) {
      // lacy foam that thins out as it ages; solid white where it is fresh and thick
      float amt = clamp(wk.b, 0.0, 1.6);
      // look 12: a high-frequency cellular lace (two Worley octaves) in place of the soft blobs: thick and aerated
      // where it is fresh, thinning to translucent webbing as it ages, averaged out where the pixel is too coarse
      float fr = clamp(amt, 0.0, 1.0);
      float lw = mix(FL_W1, FL_W0, fr * fr);
      // look 13: domain-warped (2 scrolling octaves) so no edge is straight, broken by turbulence stretched along
      // the boat's travel into bubble clusters and wisps, with a softer falloff
      vec2 wq = vWorld.xz * FL_WFREQ - vec2(uTime * 0.35, -uTime * 0.22);
      vec2 wrp = 0.65 * (vec2(vnoise(wq), vnoise(wq + 7.7)) - 0.5) + 0.35 * (vec2(vnoise(wq * 2.13 + 3.3), vnoise(wq * 2.13 - 5.1)) - 0.5);
      vec2 lpw = vWorld.xz * FL_SCALE + wrp * FL_WARP * 2.0;
      float web = max(laceW(lpw, uTime * 0.5, lw), 0.7 * laceW(ROT1 * lpw * (FL_FINE / FL_SCALE) + 3.1 + wrp, uTime * 0.7, lw * 0.8));
      web = web * web * (3.0 - 2.0 * web);
      vec2 bq = vec2(dot(vWorld.xz, vec2(-uBoatFwd.y, uBoatFwd.x)), dot(vWorld.xz, uBoatFwd));   // across, along
      float turb = vnoise(bq * FL_TURB - vec2(0.0, uTime * 0.8)) * 0.55 + vnoise(bq * FL_TURB * 2.2 + vec2(uTime * 0.5, 3.1)) * 0.45;
      web *= mix(0.2, 1.15, smoothstep(0.28 + 0.25 * (1.0 - fr), 0.78 + 0.12 * (1.0 - fr), turb + 0.08 * wrp.x));
      web = max(web, ${WO.foamFroth.toFixed(3)} * smoothstep(0.7, 1.3, amt) * (0.5 + 0.5 * turb));   // soft aerated froth where it is thick (look 39: × ${WO.foamFroth})
      web = mix(web, 0.25 * fr, smoothstep(0.06, 0.25, foot));
      float cov = mix(web, 1.0, ${WO.foamSheet.toFixed(3)} * smoothstep(0.85, 1.4, amt));   // look 39 (fix 7): no solid sheet (was × 1)
      foam = max(foam, min(cov * smoothstep(0.0, 0.08, amt) * mix(0.5, 1.0, fr), ${WO.foamMax.toFixed(3)}));   // look 39: capped
      air = clamp(0.45 * wk.a + 0.2 * wk.b, 0.0, 0.7);
    }
    // aerated water reads paler and greener under the surface
    col = mix(col, srgb2lin(uAirCol), air * (1.0 - foam));

    // --- clear water around the boat so the foils read through the surface
    vec2 rel = vWorld.xz - uBoatPos;
    vec2 loc = vec2(dot(rel, uBoatFwd), dot(rel, vec2(-uBoatFwd.y, uBoatFwd.x)));
    vec2 qd = abs(loc) - uClear.xy;
    float sd = length(max(qd, 0.0)) + min(max(qd.x, qd.y), 0.0);
    float zone = 1.0 - smoothstep(0.0, uClear.z, sd);
    // (Fresnel capped at 0.86 so the foils still read from a low bow camera at grazing angles)
    float a = mix(1.0, mix(uClear.w, 0.86, clamp(Fv * 1.3 + fogD, 0.0, 1.0)), zone);
    a = mix(a, max(a, 0.9), 1.0 - uDay);   // pass 6: opaque navy at night (no see-through around the boat)
    a = max(a, air * 0.6);

    // foam is lit by the moon and the sky; shaded a touch by the wave slope
    vec3 foamCol = srgb2lin(uPalFoam) * (0.62 + 0.38 * clamp(dot(Nd, L) * 2.0, 0.0, 1.0)) * mix(${LOOK.night.foamLight.toFixed(3)}, 1.0, uDay);   // look 09: dim at night
    if (uAtmOn > 0.5) {
      // look 06: by day foam is a lit surface: albedo × (sky fill + sun on its slope), in the sunset's colour,
      // and never brighter than maxBright, so the glints stay the brightest thing on screen
      vec3 sunT = srgb2lin(uPalGlit); sunT /= max(max(sunT.r, max(sunT.g, sunT.b)), 1e-3);
      sunT = mix(vec3(0.95, 0.99, 1.0), sunT, FOAM_SUNT);   // look 12: little of the sunset peach
      vec3 skyT = mix(uAtmHor, uAtmZen, 0.35); skyT /= max(max(skyT.r, max(skyT.g, skyT.b)), 1e-3);
      float sunL = clamp(dot(Nd, L) * 1.4 + 0.25, 0.0, 1.0) * smoothstep(-0.02, 0.1, L.y);
      vec3 lit = uLkFoamCol * (0.42 * skyT + 0.62 * sunT * sunL);
      foamCol = min(lit, vec3(uLkFoam.w));
    }
    col = mix(col, foamCol, foam);
    a = max(a, foam);
    if (uAtmOn > 0.5 && uDay > 0.5) { // look 36: the cellular (Worley) crest-foam web is gone. At 10 kt on Lake CdA there are
      // almost no whitecaps, so above 13 kt only: a very faint soft fBM mist in long streaks along the wind, on the crests
      float wsK = smoothstep(13.0, 20.0, uWindSpeed) * WS_K;
      if (wsK > 0.001) {
        vec2 wsp = vec2(dot(vWorld.xz, uWindDir), dot(vWorld.xz, vec2(-uWindDir.y, uWindDir.x)));   // along, across
        vec2 wsq = vec2(wsp.x / 9.0, wsp.y / 1.1) - vec2(uRippleTime * 0.09, 0.0);
        float wsn = 0.5 * gn01(wsq) + 0.3 * gn01(wsq * 2.03 + 5.1) + 0.2 * gn01(wsq * 4.11 - 2.7);   // 3-octave fBM
        float streak = smoothstep(0.52, 0.78, wsn) * mix(0.35, 1.0, crestMaskF());
        streak *= wsK * (1.0 - smoothstep(0.05, 0.25, foot)) * (1.0 - fogD) * (1.0 - smoothstep(80.0, 400.0, dist));
        vec3 wsc = mix(vec3(0.70, 0.80, 0.86), vec3(1.0, 0.98, 0.94), clamp(dot(Nd, L), 0.0, 1.0)) * CF_BRIGHT;
        col = mix(col, wsc, streak);
        a = max(a, streak);
      }
    }

    // look 09: the red/green nav lights tint the water right around the bows
    for (int i = 0; i < 2; i++) {
      vec3 nd = uNavP[i] - vWorld; float nl = length(nd);
      col += uNavC[i] * (0.06 + 0.5 * pow(clamp(dot(Nd, nd / max(nl, 1e-3)), 0.0, 1.0), 6.0)) * pow(clamp(1.0 - nl / uNavR, 0.0, 1.0), 2.0) * (1.0 - foam * 0.5);
    }
    vec3 encBody = linearToOutputTexel(vec4(col, 1.0)).rgb;
    // three's <fog_fragment> mixes fogColor (in the output colour space) after the conversion
    { float sw = uFogWarm * pow(max(dot(-V, L), 0.0), 4.0);   // look pass 08 (same as the land)
      vec3 fogBase = uFogLin;
      if (uFwFogOn > 0.5) {
        float tMid = smoothstep(140.0, uFwFogBands.x, vViewZ);
        float tFar = smoothstep(uFwFogBands.x * 0.75, uFwFogBands.y, vViewZ);
        fogBase = mix(mix(uFwFogNear, uFwFogMid, tMid), uFwFogFar, tFar);
      }
      encBody = mix(encBody, linearToOutputTexel(vec4(fogBase * mix(vec3(1.0), vec3(1.13, 1.0, 0.83), sw), 1.0)).rgb, fogOut); }   // look 15: was (1.22, 1, 0.72)
    vec3 encGlit = linearToOutputTexel(vec4(srgb2lin(uPalGlit) * glint * (1.0 - foam), 1.0)).rgb;
    #ifdef USE_REFR
    if (uRefrOn > 0.5) {
    // what lies below, bent by the surface (from the opaque pre-pass)
    vec2 suv = gl_FragCoord.xy / uBufSize;
    vec2 roff = Nd.xz * uRefrStr * (1.0 - smoothstep(4.0, 40.0, dist));
    vec2 ruv = clamp(suv + roff, vec2(0.001), vec2(0.999));
    float zd = texture2D(uSceneDepth, ruv).r;
    float sceneDist = (uCamNF.x * uCamNF.y) / ((uCamNF.y - uCamNF.x) * zd - uCamNF.y);
    sceneDist = -sceneDist;
    if (sceneDist < vViewZ + DW_RMARG + 0.002 * vViewZ || zd >= 0.99999) ruv = suv;   // look 20: depth-validated, with a margin
    vec3 refr = texture2D(uSceneTex, ruv).rgb;
    vec3 encRefr = linearToOutputTexel(vec4(refr, 1.0)).rgb;
    a = mix(a, mix(1.0, smoothstep(0.0, DW_WLFADE, dwDepth), step(0.001, DW_WLFADE)), dwK);   // look 11: opaque body; look 15: soft fade to the bed in the first 0.35 m
    gl_FragColor = vec4(encBody * a + encRefr * (1.0 - a) + encGlit, 1.0);
    if (uWaterDebug > 0.5) {   // look 39: ?waterdebug. 1: bed depth, white (0 m) → dark blue (${WO.debugDeepest} m); grey = not measured. 2 (key B): the bed with no water
      vec3 dbg = dwDepth > 98.0 ? vec3(0.25) : mix(vec3(1.0), vec3(0.01, 0.03, 0.22), sqrt(clamp(dwDepth / ${WO.debugDeepest.toFixed(1)}, 0.0, 1.0)));
      if (uWaterDebug > 1.5) dbg = texture2D(uSceneTex, suv).rgb;
      gl_FragColor = vec4(linearToOutputTexel(vec4(dbg, 1.0)).rgb, 1.0);
    }
    } else
    #endif
    {
    // premultiplied output: body * alpha + additive glitter
    gl_FragColor = vec4(encBody * a + encGlit, a);
    }
  } else {
    // ==== [water: underwater] ========================================================================
    // --- seen from below: Snell's window, total internal reflection outside it
    vec3 Nb = -Nd;
    float cosI = clamp(dot(V, Nb), 0.0, 1.0);
    float k = 1.0 - 1.7769 * (1.0 - cosI * cosI);
    float win = smoothstep(0.0, 0.12, k);
    vec3 T = refract(-V, Nb, 1.333);
    vec3 Tn = k > 0.0 ? normalize(T + vec3(0.0, 1e-4, 0.0)) : vec3(0.0, 1.0, 0.0);
    vec3 sk = srgb2lin(skyBase(Tn));
    vec4 hh = haloCol(moonAng(Tn));
    sk = mix(sk, srgb2lin(hh.rgb), hh.a);
    vec3 uc = srgb2lin(uUnderCol);
    vec3 col = mix(uc * 0.75, sk * 1.5 + uc * 0.4, win);
    col += srgb2lin(uPalGlit) * pow(max(dot(Tn, L), 0.0), 300.0) * win * 1.5;
    // foam and bubbles from below: bright, soft patches
    float fu = clamp(0.7 * wk.b + 0.45 * wk.a, 0.0, 1.0);
    col = mix(col, srgb2lin(uAirCol) * 1.6 + sk * 0.3, fu);
    col = mix(col, uc, 1.0 - exp(-dist * 0.12));
    gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
  }
}
`;

// [water] phones: the short wind waves every other one (6 of 12; applyMicro makes them sqrt 2 steeper)
const MICRO_LOOP = 'for (int i = 0; i < NM; i++) {\n    vec4 A = uMicroA[i];';
if (WATER_FS.split(MICRO_LOOP).length !== 2) throw new Error('env.js: micro-wave loop not found');
const WATER_FS_LOW = WATER_FS.replace(MICRO_LOOP, 'for (int j = 0; j < ' + (NM / 2) + '; j++) {\n    int i = 2 * j;\n    vec4 A = uMicroA[i];')
  .replace('#define NL_MAX 24', '#define NL_MAX 8');   // perf audit: phones loop over the 8 nearest night lights (was 24, with atans, per water pixel)
// look 39: the water shader sources, for tests/_water_optics.mjs (GLSL parser check)

// ---- perf audit: Firewatch-lite water (phones with the Firewatch pass on). The same header (uniforms, waves, sky,
// wake, helpers: unused ones compile away) with a short main(): the Gerstner normal + one gradient-noise ripple layer
// (no micro-wave loop, detail layers, domain warp or wind lanes), a flat ramp body with a Fresnel sky reflection, a
// posterised sun path by day, a painted shore-foam line from the shore field (no Worley lace, no caustics, no
// bathymetry optics), flat-edged wake foam, and no refraction read (env skips the pre-pass). The firewatch patch
// (firewatchAtmosphere.js flattenWater) keys on 'varying vec3 vWorld;', 'col = mix(col, foamCol, foam);', shoreFoam and
// the closing brace, so those stay as they are. Night keeps the moon path, the 8 nearest light columns and nav lights.
const WATER_MAIN_LITE = /* glsl */`
void main() {
  vec2 fw = fwidth(vXZ);
  float foot = max(max(fw.x, fw.y), 1e-4);
  float fadedVar;
  vec3 Nm = waveNormal(vXZ, foot, fadedVar);
  float microVar = 0.0;
  vec2 wd = uWindDir;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 L = uMoonDir;
  // one drifting ripple layer, fading out where the pixel footprint can no longer resolve it
  float rk = (1.0 - smoothstep(0.15, 0.6, foot)) * (1.0 - smoothstep(uLkWave.x, uLkWave.y, dist));
  vec3 gq = gnoised(vXZ * 0.55 + wd * uTime * 0.35);
  vec2 slope = gq.yz * 0.06 * rk * mix(0.6, 1.2, windFactor());
  microVar += (1.0 - rk) * 0.004;

  vec4 wk = vec4(0.0);
  vec2 wg = vec2(0.0);
  #ifdef USE_WAKE
  {
    vec2 wuv = wakeUV(vWorld.xz);
    vec2 cuv = clamp(wuv, 0.0, 1.0);
    float tx = uWakeTexel;
    wk = texture2D(uWake, cuv);
    float hE = texture2D(uWake, cuv + vec2(tx, 0.0)).r;
    float hW = texture2D(uWake, cuv - vec2(tx, 0.0)).r;
    float hN = texture2D(uWake, cuv + vec2(0.0, tx)).r;
    float hS = texture2D(uWake, cuv - vec2(0.0, tx)).r;
    float wm = wakeMask(wuv);
    float texM = tx * uWakeSize;
    float wf = 1.0 - smoothstep(1.5 * texM, 6.0 * texM, foot);
    wg = vec2(hE - hW, hN - hS) / (2.0 * texM) * wm;
    microVar += (1.0 - wf) * 0.5 * dot(wg, wg);
    wg *= wf;
    wk *= wm;
  }
  #endif
  Nm = normalize(Nm + vec3(-wg.x, 0.0, -wg.y));
  vec3 Nd = normalize(Nm + vec3(-slope.x, 0.0, -slope.y));

  if (uCamUnder < 0.5) {
    float nightK = 1.0 - uDay;
    float NdV = max(dot(Nd, V), 0.001);
    float Fv = clamp(FS_F0 + FS_K * pow(1.0 - NdV, FS_POW), FS_F0, FV_MAX);
    // --- body: the palette ramp, a faint low-frequency variation
    float nb = vnoise(vXZ / 9.0 + wd * uTime * 0.05);
    nb = mix(0.5, nb, 1.0 - smoothstep(0.8, 3.0, foot));
    float b = mix(0.26, 0.34, uDay) + uBodyLight * 0.5 + (nb - 0.5) * mix(0.05, 0.10, uDay);
    vec3 col = srgb2lin(ramp(clamp(b, 0.0, 1.0)));
    // --- Fresnel sky: the atmosphere's horizon → zenith by day (display-referred linear), the night sky + halo at night
    vec3 R = reflect(-V, Nd);
    R.y = max(R.y, 0.03);
    vec3 skyL;
    if (uAtmOn > 0.5) skyL = mix(uAtmHor, uAtmZen, smoothstep(0.0, 0.6, R.y));
    else {
      vec3 sky = skyBase(R);
      vec4 hr = haloCol(moonAng(R));
      sky = mix(sky, hr.rgb, hr.a * mix(0.22, 0.5, uDay));
      skyL = srgb2lin(sky);
    }
    float rl = dot(skyL, vec3(0.2126, 0.7152, 0.0722));
    skyL *= mix(1.0, min(1.0, 0.05 / max(rl, 1e-5)), nightK);
    col = mix(col, skyL, Fv * mix(0.85, 0.3, nightK));
    // --- distance: far-water haze at night; by day the land's FogExp2, mixed in output space below
    float fogD = (1.0 - exp(-dist / 240.0)) * 0.85 * (1.0 - step(0.5, uAtmOn));
    col = mix(col, srgb2lin(uFarWater), fogD);
    float fogOut = uAtmOn > 0.5 ? 1.0 - exp(-uFogDen * uFogDen * vViewZ * vViewZ) : 0.0;
    if (uAtmOn > 0.5 && uDayHaze > 0.0) {   // + terrain's height haze, as the full shader: the far water fades with the land
      float hc = max(cameraPosition.y, 0.0), hp = max(vWorld.y, 0.0), dh = hp - hc;
      float od = abs(dh) > 1.0 ? uHazeH * (exp(-hc / uHazeH) - exp(-hp / uHazeH)) / dh : exp(-hc / uHazeH);
      fogOut = 1.0 - (1.0 - fogOut) * exp(-od * dist * uDayHaze);
    }
    float fogA = max(fogD, fogOut);
    // --- sun / moon path: Beckmann lobe on the macro normal, near sparkles; by day posterised into two flat steps
    vec3 H = normalize(V + L);
    float cosH = max(dot(Nm, H), 1e-3);
    float cos2 = cosH * cosH;
    float tan2 = (1.0 - cos2) / cos2;
    float sv = max(uBaseVar + fadedVar + uNoiseVar + microVar, 1e-4) * mix(1.0, 0.65, nightK);
    float D = exp(-tan2 / sv) / (3.14159265 * sv * cos2 * cos2);
    float VdH = clamp(dot(V, H), 0.0, 1.0);
    float Fh = 0.02 + 0.98 * pow(clamp(1.0 - VdH, 0.0, 1.0), 5.0);
    float raw = uGlintGain * Fh * D / (4.0 * max(dot(Nm, V), 0.12)) * smoothstep(-0.02, 0.06, L.y);
    float glint = 1.5 * (1.0 - exp(-raw / 1.5));
    float sp = pow(max(dot(reflect(-V, Nd), L), 0.0), mix(1600.0, 900.0, uDay));
    glint += uSparkle * sp * (1.0 - smoothstep(10.0, 50.0, dist)) * smoothstep(0.03, 0.35, raw);
    glint *= 1.0 - 0.35 * fogA;
    float brkN = smoothstep(0.35, 0.75, vnoise(vXZ * 0.9 + vec2(uTime * 0.4, -uTime * 0.25)));
    glint *= mix(1.0, 0.3 * (0.35 + 0.9 * brkN), nightK);
    glint = min(glint, mix(0.1, 0.32, uDay));
    glint = mix(glint, 0.12 * smoothstep(0.015, 0.035, glint) + 0.2 * smoothstep(0.1, 0.14, glint), uDay);
    // --- night: lit windows and lamps as broken columns (the 8 nearest, see setNightLights)
    if (uNLCount > 0.5 && uDay < 0.5) {
      vec3 Rr = reflect(-V, Nd);
      float rh = max(length(Rr.xz), 1e-4);
      vec2 rd = Rr.xz / rh;
      float relev = atan(max(Rr.y, 0.0), rh);
      float rough = sqrt(max(uBaseVar + fadedVar + uNoiseVar + microVar, 1e-6));
      float sh = 0.0012 + 0.05 * rough, svl = min(0.008 + 0.32 * rough, 0.07);
      vec3 acc = vec3(0.0);
      for (int i = 0; i < NL_MAX; i++) {
        if (float(i) >= uNLCount) break;
        vec4 A = uNLA[i], B = uNLB[i];
        vec2 d = A.xy - vWorld.xz;
        float dh = length(d);
        if (dh < 2.0 || dh > 480.0) continue;
        vec2 dn = d / dh;
        float az = abs(atan(rd.x * dn.y - rd.y * dn.x, dot(rd, dn)));
        float ex = max(az - A.z / dh, 0.0);
        float e0 = atan(A.w - vWorld.y, dh), e1 = atan(B.w - vWorld.y, dh);
        float ev = relev < e0 ? e0 - relev : max(relev - e1, 0.0);
        float w = exp(-ex * ex / (sh * sh)) * exp(-ev * ev / (svl * svl));
        float dash = vnoise(vec2(dh * 0.42 - uTime * 0.7, az * 55.0 + float(i) * 7.3));
        w *= 0.1 + 1.2 * smoothstep(0.45, 0.85, dash);
        acc += B.rgb * w * (1.0 - smoothstep(120.0, 480.0, dh));
      }
      acc *= 0.2 * 0.3;
      acc = mix(acc, vec3(dot(acc, vec3(0.3, 0.55, 0.15))) * vec3(0.86, 0.9, 1.0), 0.35);
      acc = min(acc, vec3(0.035));
      col += acc * (0.25 + 0.75 * Fv) * (1.0 - 0.5 * fogD);
    }
    // --- shore: a painted, hard-edged swash line that runs up and back (day; beaches fuller than rocky shores)
    float shoreFoam = 0.0;
    if (uShoreOn > 0.5 && uAtmOn > 0.5) {
      vec2 suv = (vWorld.xz - uShoreXf.xy) / uShoreXf.z + 0.5;
      vec2 se = min(suv, 1.0 - suv);
      float inField = smoothstep(0.0, 0.1, min(se.x, se.y));
      vec4 sg = texture2D(uShore, clamp(suv, 0.0, 1.0));
      float dShore = mix(2000.0, sg.r * uShoreXf.w, inField);
      float beach = clamp(sg.g, 0.0, 1.0) * inField;
      if (dShore < 8.0) {
        float ph = vnoise(vWorld.xz / 23.0) * 6.2831853;
        float sw = 0.5 + 0.5 * sin(uTime * 0.75 + ph);
        float e = 0.6 + 2.2 * sw;
        float lead = 1.0 - smoothstep(0.25, 0.55, abs(dShore - e));
        float rim = 1.0 - smoothstep(0.15, 0.45, dShore);
        float brk = smoothstep(0.35, 0.6, vnoise(vWorld.xz * 0.45 + vec2(uTime * 0.05, 0.0)));
        shoreFoam = max(lead * brk, rim) * mix(0.45, 1.0, beach) * (1.0 - smoothstep(200.0, 700.0, dist));
      }
    }

    // ==== [water: foam] ==============================================================================
    float foam = 0.0, cdk = 0.0;
    for (int i = 0; i < NC; i++) {
      vec4 c = uContacts[i];
      if (c.w <= 0.0) continue;
      float dd = length(vWorld.xz - c.xy) / c.z;
      foam += c.w * (1.0 - smoothstep(0.25, 1.0, dd));
      cdk += min(c.w * 2.0, 1.0) * (1.0 - smoothstep(0.0, 1.8, dd));
    }
    col *= 1.0 - uLkRefl2.w * 0.6 * clamp(cdk, 0.0, 1.0);
    float fn = 0.5;
    if (foam > 0.001 || uWhitecap > 0.001) fn = vnoise(vWorld.xz * 4.0 + vec2(uTime * 0.7, -uTime * 0.4));
    foam = clamp(foam, 0.0, 1.0) * smoothstep(0.32, 0.62, fn + 0.35 * clamp(foam, 0.0, 1.0));
    float crest = smoothstep(0.62 * uCrest, uCrest, vWorld.y) * smoothstep(0.55, 0.8, nb + 0.25 * fn);
    foam = max(foam, uWhitecap * crest * (1.0 - fogA));
    foam = max(foam, shoreFoam);
    float air = 0.0;
    if (wk.b + wk.a > 0.004) {
      // flat-edged foam patches from one drifting value noise (the desktop's two Worley lace octaves are gone)
      float amt = clamp(wk.b, 0.0, 1.6);
      float fr = clamp(amt, 0.0, 1.0);
      float bl = vnoise(vWorld.xz * 1.3 - vec2(uTime * 0.35, -uTime * 0.22)) * 0.65 + vnoise(vWorld.xz * 3.1 + 2.7) * 0.35;
      float web = smoothstep(0.62 - 0.4 * fr, 0.7 - 0.4 * fr, bl);
      web = mix(web, 0.25 * fr, smoothstep(0.06, 0.25, foot));
      foam = max(foam, min(web * smoothstep(0.0, 0.08, amt) * mix(0.5, 1.0, fr), ${WO.foamMax.toFixed(3)}));
      air = clamp(0.45 * wk.a + 0.2 * wk.b, 0.0, 0.7);
    }
    col = mix(col, srgb2lin(uAirCol), air * (1.0 - foam));

    // --- clear water around the boat so the foils read through the surface
    vec2 rel = vWorld.xz - uBoatPos;
    vec2 loc = vec2(dot(rel, uBoatFwd), dot(rel, vec2(-uBoatFwd.y, uBoatFwd.x)));
    vec2 qd = abs(loc) - uClear.xy;
    float sd = length(max(qd, 0.0)) + min(max(qd.x, qd.y), 0.0);
    float zone = 1.0 - smoothstep(0.0, uClear.z, sd);
    float a = mix(1.0, mix(uClear.w, 0.86, clamp(Fv * 1.3 + fogA, 0.0, 1.0)), zone);
    a = mix(a, max(a, 0.9), 1.0 - uDay);
    a = max(a, air * 0.6);

    vec3 foamCol = srgb2lin(uPalFoam) * (0.62 + 0.38 * clamp(dot(Nd, L) * 2.0, 0.0, 1.0)) * mix(${LOOK.night.foamLight.toFixed(3)}, 1.0, uDay);
    if (uAtmOn > 0.5) {
      vec3 sunT = srgb2lin(uPalGlit); sunT /= max(max(sunT.r, max(sunT.g, sunT.b)), 1e-3);
      sunT = mix(vec3(0.95, 0.99, 1.0), sunT, FOAM_SUNT);
      vec3 skyT = mix(uAtmHor, uAtmZen, 0.35); skyT /= max(max(skyT.r, max(skyT.g, skyT.b)), 1e-3);
      float sunL = clamp(dot(Nd, L) * 1.4 + 0.25, 0.0, 1.0) * smoothstep(-0.02, 0.1, L.y);
      vec3 lit = uLkFoamCol * (0.42 * skyT + 0.62 * sunT * sunL);
      foamCol = min(lit, vec3(uLkFoam.w));
    }
    col = mix(col, foamCol, foam);
    a = max(a, foam);

    for (int i = 0; i < 2; i++) {
      vec3 nd = uNavP[i] - vWorld; float nl = length(nd);
      col += uNavC[i] * (0.06 + 0.5 * pow(clamp(dot(Nd, nd / max(nl, 1e-3)), 0.0, 1.0), 6.0)) * pow(clamp(1.0 - nl / uNavR, 0.0, 1.0), 2.0) * (1.0 - foam * 0.5);
    }
    vec3 encBody = linearToOutputTexel(vec4(col, 1.0)).rgb;
    { float swm = uFogWarm * pow(max(dot(-V, L), 0.0), 4.0);
      vec3 fogBase = uFogLin;
      if (uFwFogOn > 0.5) {
        float tMid = smoothstep(140.0, uFwFogBands.x, vViewZ);
        float tFar = smoothstep(uFwFogBands.x * 0.75, uFwFogBands.y, vViewZ);
        fogBase = mix(mix(uFwFogNear, uFwFogMid, tMid), uFwFogFar, tFar);
      }
      encBody = mix(encBody, linearToOutputTexel(vec4(fogBase * mix(vec3(1.0), vec3(1.13, 1.0, 0.83), swm), 1.0)).rgb, fogOut); }
    vec3 encGlit = linearToOutputTexel(vec4(srgb2lin(uPalGlit) * glint * (1.0 - foam), 1.0)).rgb;
    gl_FragColor = vec4(encBody * a + encGlit, a);
  } else {
    // ==== [water: underwater] (as the full shader) ====================================================
    vec3 Nb = -Nd;
    float cosI = clamp(dot(V, Nb), 0.0, 1.0);
    float k = 1.0 - 1.7769 * (1.0 - cosI * cosI);
    float win = smoothstep(0.0, 0.12, k);
    vec3 T = refract(-V, Nb, 1.333);
    vec3 Tn = k > 0.0 ? normalize(T + vec3(0.0, 1e-4, 0.0)) : vec3(0.0, 1.0, 0.0);
    vec3 sk = srgb2lin(skyBase(Tn));
    vec4 hh = haloCol(moonAng(Tn));
    sk = mix(sk, srgb2lin(hh.rgb), hh.a);
    vec3 uc = srgb2lin(uUnderCol);
    vec3 col = mix(uc * 0.75, sk * 1.5 + uc * 0.4, win);
    col += srgb2lin(uPalGlit) * pow(max(dot(Tn, L), 0.0), 300.0) * win * 1.5;
    float fu = clamp(0.7 * wk.b + 0.45 * wk.a, 0.0, 1.0);
    col = mix(col, srgb2lin(uAirCol) * 1.6 + sk * 0.3, fu);
    col = mix(col, uc, 1.0 - exp(-dist * 0.12));
    gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
  }
}
`;
const _mainAt = WATER_FS_LOW.indexOf('void main() {');
if (_mainAt < 0) throw new Error('env.js: water main() not found');
const WATER_FS_LITE = WATER_FS_LOW.slice(0, _mainAt) + WATER_MAIN_LITE;
export const WATER_SHADERS = Object.freeze({ vs: WATER_VS, fs: WATER_FS, fsLow: WATER_FS_LOW, fsLite: WATER_FS_LITE });

const PATCH_VS = /* glsl */`
${GLSL_WAVES}
uniform vec2 uPPos;
uniform vec2 uPFwd;
varying vec2 vLoc;
void main() {
  vec2 loc = position.xy;
  vec2 stb = vec2(-uPFwd.y, uPFwd.x);
  vec2 p = uPPos + uPFwd * loc.x + stb * loc.y;
  float h = waveHeightAt(p);
  vLoc = loc;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, h + 0.012, p.y, 1.0);
}
`;
const PATCH_FS = /* glsl */`
uniform float uPAlpha;
uniform float uPBlur;
uniform vec3 uHull;     // half length, hull centre z, crossbar span (x from .. to packed below)
uniform vec2 uTramp;    // tramp x min, x max
varying vec2 vLoc;
float boxSD(vec2 p, vec2 c, vec2 h) {
  vec2 q = abs(p - c) - h;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}
void main() {
  float bl = uPBlur;
  float e1 = length(vec2(vLoc.x / (uHull.x + bl), (vLoc.y - uHull.y) / (0.26 + bl)));
  float e2 = length(vec2(vLoc.x / (uHull.x + bl), (vLoc.y + uHull.y) / (0.26 + bl)));
  float hulls = 1.0 - smoothstep(0.45, 1.0, min(e1, e2));
  vec2 tc = vec2(0.5 * (uTramp.x + uTramp.y), 0.0);
  vec2 th = vec2(0.5 * (uTramp.y - uTramp.x), uHull.y);
  float tramp = 1.0 - smoothstep(-bl, bl + 0.15, boxSD(vLoc, tc, th));
  float shape = max(hulls, 0.0 * tramp);   // look 04: hulls only (the tramp part read as a shadow)
  float a = uPAlpha * shape;
  if (a < 0.002) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

// (the foam-trail shaders live in wake.js)

const COLLAR_VS = /* glsl */`
attribute vec2 aUV;
attribute vec4 aP;
varying vec2 vUV;
varying vec4 vP;
varying vec2 vW;
void main() {
  vUV = aUV;
  vP = aP;
  vW = position.xz;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;
const COLLAR_FS = /* glsl */`
${GLSL_COMMON}
uniform float uTime;
uniform vec3 uFoamCol;
varying vec2 vUV;
varying vec4 vP;
varying vec2 vW;
// The water a surface-piercing strut throws aside: a bright collar on its leading edge, the two thin
// sheets that peel off either side, and the white seam directly behind it.
void main() {
  if (vP.x <= 0.0) discard;
  vec2 q = vUV;                 // x across, y along (+ = aft)
  float seed = vP.y;
  float vv = q.y + 0.55;        // 0 at the strut
  float n = vnoise(vW * 11.0 + vec2(seed * 13.0, -uTime * 4.0)) * 0.65 + vnoise(vW * 27.0 - vec2(uTime * 6.0, 0.0)) * 0.35;
  vec2 cq = vec2(q.x * 3.0, vv * 2.4);
  float core = exp(-dot(cq, cq) * 2.2);
  float aft = step(0.0, vv);
  float spread = 0.05 + 0.3 * vv;
  float sw = 0.035 + 0.05 * vv;
  float sheet = exp(-pow((abs(q.x) - spread) / sw, 2.0)) * aft * (1.0 - smoothstep(0.35, 1.45, vv));
  float seam = exp(-pow(q.x / (0.03 + 0.08 * vv), 2.0)) * aft * (1.0 - smoothstep(0.15, 1.45, vv));
  float v = core * 1.1 + sheet * 0.85 + seam * 0.7;
  float a = vP.x * clamp(v * (0.45 + 0.8 * n), 0.0, 1.0);
  // softened: feathered round edge, lacier where thin (merges into the wake.js foam trail)
  a *= 1.0 - smoothstep(0.55, 1.0, length(q * vec2(1.0, 0.85)));
  a *= mix(0.55 + 0.45 * smoothstep(0.25, 0.7, n), 1.0, core);
  if (a < 0.003) discard;
  gl_FragColor = linearToOutputTexel(vec4(srgb2lin(uFoamCol) * 0.86, a * 0.66));
}
`;

const SPRAY_VS = /* glsl */`
attribute vec3 aVel;
attribute float aBirth;
attribute float aLife;
attribute float aSize;
uniform float uTime;
uniform float uScale;
uniform float uDrag;
uniform float uGrav;
uniform vec2 uBuf;
uniform vec3 uMoonDir;
uniform float uStreak;
varying float vAlpha;
varying float vScatter;
varying vec2 vAxis;
varying vec2 vShape;           // major, minor axis as a share of the point square
void main() {
  float age = uTime - aBirth;
  if (age < 0.0 || age > aLife) {
    vAlpha = 0.0; vScatter = 0.0; vAxis = vec2(1.0, 0.0); vShape = vec2(1.0);
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float e = exp(-uDrag * age);
  float k = (1.0 - e) / uDrag;
  vec3 p = position + aVel * k;
  p.y += (uGrav / uDrag) * (k - age);
  vec3 vel = aVel * e + vec3(0.0, (uGrav / uDrag) * (e - 1.0), 0.0);
  vec4 c0 = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vec4 c1 = projectionMatrix * viewMatrix * vec4(p + vel * uStreak, 1.0);   // look 06: LOOK.spray.streak (was 30 ms: streaks)
  gl_Position = c0;
  float life = age / aLife;
  float sz = aSize * (1.0 + 1.2 * life);
  float px = sz * uScale * projectionMatrix[1][1] / max(c0.w, 0.05);
  px = clamp(px, 1.0, 40.0);
  vec2 s0 = c0.xy / max(c0.w, 1e-3), s1 = c1.xy / max(c1.w, 1e-3);
  vec2 dpx = (s1 - s0) * 0.5 * uBuf;
  float len = min(length(dpx), 48.0);
  vAxis = len > 0.01 ? dpx / max(length(dpx), 1e-4) : vec2(1.0, 0.0);
  float tot = px + len;
  gl_PointSize = tot;
  vShape = vec2(tot, px) / tot;
  float under = smoothstep(-0.06, 0.03, p.y);
  float mist = smoothstep(0.05, 0.12, aSize);
  vAlpha = 0.75 * pow(clamp(1.0 - life, 0.0, 1.0), 1.2) * smoothstep(0.0, 0.03, age) * under
         * clamp(px / 2.0, 0.25, 1.0) * sqrt(px / tot) * mix(1.0, 0.22, mist);
  vec3 vd = normalize(p - cameraPosition);
  vScatter = pow(max(dot(vd, uMoonDir), 0.0), 6.0);
}
`;
const SPRAY_FS = /* glsl */`
${GLSL_COMMON}
uniform vec3 uSprayCol;
varying float vAlpha;
varying float vScatter;
varying vec2 vAxis;
varying vec2 vShape;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  c.y = -c.y;                                   // point coords run down the screen
  float al = dot(c, vAxis) / (0.5 * vShape.x);
  float ac = dot(c, vec2(-vAxis.y, vAxis.x)) / (0.5 * vShape.y);
  float d = al * al + ac * ac;
  if (d > 1.0) discard;
  float soft = 1.0 - d;
  soft *= soft;
  vec3 col = srgb2lin(uSprayCol) * (0.75 + 1.3 * vScatter);
  gl_FragColor = linearToOutputTexel(vec4(col, vAlpha * soft));
}
`;

// ---------------------------------------------------------------------------------------------
// three r160's ACES filmic, for lit materials drawn into the refraction pre-pass (no tone mapping
// is applied to render targets, so the pre-pass applies it itself).
const ENV_ACES = /* glsl */`
uniform float uEnvPrepass;
uniform float uEnvExposure;
vec3 envRRT(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 envACES(vec3 color) {
  const mat3 ACESIn = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOut = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= uEnvExposure / 0.6;
  color = ACESOut * envRRT(ACESIn * color);
  return clamp(color, 0.0, 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
// CPU mirror of three's ACES filmic so the underwater tint on lit (tone-mapped) materials lands on
// the same displayed colour as the (un-tone-mapped) water around it.
function acesFilmic(rgb, exposure) {
  const s = exposure / 0.6;
  let r = rgb[0] * s, g = rgb[1] * s, b = rgb[2] * s;
  const ir = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const ig = 0.07600 * r + 0.90834 * g + 0.01566 * b;
  const ib = 0.02840 * r + 0.13383 * g + 0.83777 * b;
  const fit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  const fr = fit(ir), fg = fit(ig), fb = fit(ib);
  return [
    clamp(1.60475 * fr - 0.53108 * fg - 0.07367 * fb, 0, 1),
    clamp(-0.10208 * fr + 1.10813 * fg - 0.00605 * fb, 0, 1),
    clamp(-0.00327 * fr - 0.07276 * fg + 1.07602 * fb, 0, 1),
  ];
}
function invertToneMap(target, renderer) {
  const tm = renderer && renderer.toneMapping;
  const exp = (renderer && renderer.toneMappingExposure) || 1;
  if (THREE.AgXToneMapping != null && tm === THREE.AgXToneMapping) return invertTM(target, exp, 'agx');   // look 18
  if (tm !== THREE.ACESFilmicToneMapping) return target.map((v) => v / exp);
  const x = target.map((v) => v * 4 + 0.02);
  for (let it = 0; it < 40; it++) {
    const f = acesFilmic(x, exp);
    for (let c = 0; c < 3; c++) {
      const h = 1e-4;
      const xp = x.slice(); xp[c] += h;
      const d = (acesFilmic(xp, exp)[c] - f[c]) / h;
      if (d > 1e-6) x[c] = Math.max(0, x[c] + (target[c] - f[c]) / d * 0.8);
    }
  }
  return x;
}

// ---------------------------------------------------------------------------------------------
export function createEnvironment(renderer, scene, opts = {}) {
  const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const linColor = (v) => new THREE.Color().setRGB(v.x, v.y, v.z, THREE.SRGBColorSpace);
  // [water] quality: opts.quality 'low' | 'high'; without it, the same phone test app.js uses
  const LOW = (opts.quality ?? (() => {
    const w = globalThis.window, nav = globalThis.navigator || (w && w.navigator);
    return ((w && w.innerWidth) || 1200) < 820 || ((nav && nav.hardwareConcurrency) || 8) <= 4 ? 'low' : 'high';
  })()) === 'low';
  // perf audit: phones with the Firewatch pass take the lite water (app.js: envOptions.waterLite). It never reads the
  // refraction pre-pass, so that pass is skipped too (prepass() still does its shadow-map bookkeeping first).
  const LITE = LOW && !!opts.waterLite;
  if (LITE) opts = { ...opts, refraction: false };
  const REFR_LAYER = 2;   // the refraction pre-pass renders only this layer (boat hulls, foils, rudders, backdrop)
  // drawn by the main camera, skipped by the planar reflection camera (setNoReflect); nothing is on it by default
  const NO_REFLECT_LAYER = 5;

  // ---- state ---------------------------------------------------------------------------------
  const st = {
    t: 0, lastT: null, moonAz: opts.moonAzimuth ?? 0.5, moonEl: opts.moonElevation ?? MOON_EL,
    // the moon (or sun) stays put in the world; 'camera' (follow the view) is kept as an option
    moonMode: opts.moonMode || 'world', moonOffset: (opts.moonOffsetDeg ?? 24) * D2R,
    nightAz: opts.moonAzimuth ?? 0.5, nightEl: opts.moonElevation ?? MOON_EL,
    dayAz: opts.sunAzimuth ?? 0.9, dayEl: opts.sunElevation ?? 38 * D2R, day: 0,
    moonTracking: false, moonInit: false, bakedAz: null, lastBake: -1e9,
    waveScale: 1, waveScaleInit: false, waveBase: 0, waveBaseInit: false, windU: 14 * KT,
    under: false, hullDry: [0, 0], ventPrev: [false, false], ventFlash: [0, 0], sprayHead: 0, accum: new Map(),
    camPos: v3(0, 3, 10), camFwd: v3(0, 0, -1),
    // optional HDRI image-based lighting (setIBL): PMREM textures that stand in for the procedural environment,
    // and optional { texture, intensity } backgrounds for the far pass. All null = the procedural look, untouched.
    ibl: { day: null, night: null, dayBg: null, nightBg: null },
  };
  const moonDir = v3();
  function computeMoonDir() {
    const ce = Math.cos(st.moonEl);
    moonDir.set(ce * Math.cos(st.moonAz), Math.sin(st.moonEl), ce * Math.sin(st.moonAz)).normalize();
  }
  computeMoonDir();

  // ---- waves ----------------------------------------------------------------------------------
  // One shared wave model (waves.js) so the boat rides the waves you see. app.js passes the instance
  // the physics uses; without one, env makes and drives its own.
  const ownWaves = !opts.waves;
  const waves = opts.waves || createWaves({ mode: opts.waveMode || 'calm' });
  const uWaveA = { value: Array.from({ length: NW }, () => new THREE.Vector4()) };
  const uWaveB = { value: Array.from({ length: NW }, () => new THREE.Vector4()) };
  function applyWaves() {
    waves.fillUniforms(uWaveA.value, uWaveB.value);
    return waves.crest();
  }
  applyWaves();
  function waterHeightAt(x, z, t = st.t) { return waves.heightAt(x, z, t); }

  // ---- shared uniforms ------------------------------------------------------------------------
  const U = {
    uTime: { value: 0 }, uWaveA, uWaveB,
    uMoonDir: { value: moonDir }, uHaloR: { value: HALO_R },
    uSkyTop: { value: PAL.skyTop }, uSkyMid: { value: PAL.skyMid }, uSkyHor: { value: PAL.skyHor },
    uFarWater: { value: PAL.hor }, uPalDeep: { value: PAL.deep },
    uUnderCol: { value: PAL.under }, uFoamCol: { value: PAL.foam },
    uDay: { value: 0 }, uHill: { value: PAL.hill }, uHorizon: { value: null },
  };
  // skyline profile texture (filled by setHorizon; a flat one until then)
  const horizonData = new Uint8Array(720 * 4);
  const horizonTex = new THREE.DataTexture(horizonData, 720, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  horizonTex.wrapS = THREE.RepeatWrapping; horizonTex.magFilter = horizonTex.minFilter = THREE.LinearFilter;
  horizonTex.needsUpdate = true;
  U.uHorizon.value = horizonTex;
  let ridgeSky = 1, ridgeRefl = 1;   // 1 procedural hills until a measured skyline arrives
  const skyUniforms = (boost) => ({
    uSkyTop: U.uSkyTop, uSkyMid: U.uSkyMid, uSkyHor: U.uSkyHor, uFarWater: U.uFarWater, uPalDeep: U.uPalDeep,
    uMoonDir: U.uMoonDir, uHaloR: U.uHaloR, uUnderCol: U.uUnderCol,
    uDay: U.uDay, uHill: U.uHill, uHorizon: U.uHorizon, uRidge: { value: 1 },
    uMoonR: { value: MOON_R }, uMoonBoost: { value: boost }, uUnder: { value: 0 },
  });

  const objects = {};
  const disposables = [];
  const track = (o) => { disposables.push(o); return o; };

  // ---- sky dome -------------------------------------------------------------------------------
  const skyGeo = track(new THREE.SphereGeometry(100, 64, 32));
  const skyMat = track(new THREE.ShaderMaterial({
    name: 'env_sky', uniforms: skyUniforms(1), vertexShader: SKY_VS, fragmentShader: SKY_FS,
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false, fog: false,
  }));
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.name = 'env.sky'; sky.renderOrder = -1000; sky.frustumCulled = false;
  scene.add(sky); objects.sky = sky;

  // ---- stars ----------------------------------------------------------------------------------
  {
    const N = 1300;
    let seed = 987654321;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pos = new Float32Array(N * 3), mag = new Float32Array(N), ph = new Float32Array(N), rate = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const az = rnd() * Math.PI * 2;
      const sy = 0.03 + rnd() * 0.97;           // uniform in sin(elevation) -> uniform on the cap
      const r = Math.sqrt(1 - sy * sy);
      pos[i * 3] = 95 * r * Math.cos(az); pos[i * 3 + 1] = 95 * sy; pos[i * 3 + 2] = 95 * r * Math.sin(az);
      mag[i] = Math.pow(rnd(), 3.2);
      ph[i] = rnd() * 6.283; rate[i] = 0.8 + rnd() * 2.4;
    }
    const g = track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aMag', new THREE.BufferAttribute(mag, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.setAttribute('aRate', new THREE.BufferAttribute(rate, 1));
    const m = track(new THREE.ShaderMaterial({
      name: 'env_stars',
      uniforms: { uTime: U.uTime, uPixelRatio: { value: 1 }, uMoonDir: U.uMoonDir, uHaloR: U.uHaloR, uStarCol: { value: PAL.star } },
      vertexShader: STAR_VS, fragmentShader: STAR_FS,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false, fog: false,
    }));
    const stars = new THREE.Points(g, m);
    stars.name = 'env.stars'; stars.renderOrder = -999; stars.frustumCulled = false;
    scene.add(stars); objects.stars = stars;
  }

  // ---- deep backdrop: what you see through the clear water near the boat -----------------------
  const deepLin = linColor(rampSRGB(0.26));
  const backdropMat = track(new THREE.MeshBasicMaterial({ color: deepLin.clone(), toneMapped: false, fog: false, side: THREE.DoubleSide }));
  const backdropGeo = track(new THREE.CircleGeometry(500, 48).rotateX(-Math.PI / 2));
  const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
  backdrop.name = 'env.deep'; backdrop.renderOrder = -998; backdrop.frustumCulled = false;
  scene.add(backdrop); objects.backdrop = backdrop;
  backdrop.layers.enable(REFR_LAYER);

  // ---- water ----------------------------------------------------------------------------------
  const GRID_H0 = LOW ? 0.18 : 0.25, GRID_I0 = LOW ? 24 : 48, GRID_HALF = LOW ? 90 : 191,   // look 30: high: 383² vertices, ~2.3 m spacing at the boat (was 255², ~5 m)
    GRID_EXT = opts.waterExtent ?? 20000;
  const gridX = (() => {
    const A = (GRID_EXT - GRID_H0 * GRID_HALF) / Math.pow(GRID_HALF - GRID_I0, 4);
    const X = [];
    for (let i = 0; i <= GRID_HALF; i++) X.push(GRID_H0 * i + (i > GRID_I0 ? A * Math.pow(i - GRID_I0, 4) : 0));
    return X;
  })();
  const waterGeo = (() => {
    const n = GRID_HALF * 2 + 1;              // vertices per axis (255 -> 65025, fits Uint16)
    const coord = [], spacing = [];
    for (let i = -GRID_HALF; i <= GRID_HALF; i++) {
      const a = Math.abs(i);
      coord.push(Math.sign(i) * gridX[a]);
      const s1 = a < GRID_HALF ? gridX[a + 1] - gridX[a] : gridX[a] - gridX[a - 1];
      const s0 = a > 0 ? gridX[a] - gridX[a - 1] : s1;
      spacing.push(Math.max(s0, s1));
    }
    const pos = new Float32Array(n * n * 3), sp = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      pos[k * 3] = coord[i]; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = coord[j];
      sp[k] = Math.max(spacing[i], spacing[j]);
    }
    const idx = n * n > 65535 ? new Uint32Array((n - 1) * (n - 1) * 6) : new Uint16Array((n - 1) * (n - 1) * 6);
    let q = 0;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = (j + 1) * n + i, c = j * n + i + 1, d = (j + 1) * n + i + 1;
      idx[q++] = a; idx[q++] = b; idx[q++] = c;      // CCW seen from +y
      idx[q++] = b; idx[q++] = d; idx[q++] = c;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSpacing', new THREE.BufferAttribute(sp, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));   // look 30: Uint32 when the grid passes 65 535 vertices
    g.boundingSphere = new THREE.Sphere(v3(), GRID_EXT * 1.5);
    return track(g);
  })();
  const contacts = Array.from({ length: NC }, () => new THREE.Vector4(0, 0, 1, 0));
  // [water] placeholder shore field (all deep) until setShoreField
  const shoreDummy = track(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType));
  shoreDummy.needsUpdate = true;

  // short wind waves for the fragment shader: 9 cm .. 1.6 m, spread around the wind, capillary-gravity
  // dispersion. Slope amplitude (ak) is set each frame from the wind.
  const MICRO = Array.from({ length: NM }, (_, i) => {
    const lam = 1.6 * Math.pow(0.09 / 1.6, i / (NM - 1));
    const k = 2 * Math.PI / lam;
    const spread = [0, 38, -31, 64, -57, 14, -22, 49, -71, 27, -44, 8][i] * D2R;
    return { lam, k, om: Math.sqrt(G * k + 0.074 / 1000 * k * k * k), spread, ph: (i * 2.399) % 6.283, ak: 0 };
  });
  const uMicroA = { value: MICRO.map(() => new THREE.Vector4()) };
  const uMicroB = { value: MICRO.map(() => new THREE.Vector4()) };
  function applyMicro(windScale) {
    MICRO.forEach((m, i) => {
      const ang = st.waveBase + m.spread;
      // steeper for the short ones; all scale gently with the wind
      m.ak = (0.035 + 0.05 * Math.pow(i / (NM - 1), 0.7)) * clamp(Math.sqrt(windScale), 0.35, 1.5);
      uMicroA.value[i].set(Math.cos(ang), Math.sin(ang), m.k, m.om);
      uMicroB.value[i].set(LOW ? (i % 2 ? 0 : m.ak * Math.SQRT2) : m.ak, m.ph, m.lam, 0);   // [water] low: 6 of 12
    });
  }
  applyMicro(1);

  // GPU wake field (ripples, foam and aerated water behind the foils and hulls)
  const wake = createWakeField(renderer, { enabled: opts.wakeField !== false && opts.pmrem !== false });
  const WU = wake.uniforms;

  const waterU = {
    uTime: U.uTime, uWaveA, uWaveB, uMoonDir: U.uMoonDir, uHaloR: U.uHaloR,
    uSkyTop: U.uSkyTop, uSkyMid: U.uSkyMid, uSkyHor: U.uSkyHor, uFarWater: U.uFarWater, uPalDeep: U.uPalDeep,
    uDay: U.uDay, uHill: U.uHill, uHorizon: U.uHorizon, uRidge: { value: 1 },
    uPalMid: { value: PAL.mid }, uPalHor: { value: PAL.hor }, uPalGlit: { value: PAL.glit }, uPalFoam: { value: PAL.foam },
    uUnderCol: U.uUnderCol,
    uBaseVar: { value: 0.0126 }, uNoiseAmp: { value: 1 }, uNoiseVar: { value: 0.011 },
    uGlintGain: { value: opts.glintGain ?? LOOKS.night.glint }, uSparkle: { value: LOOKS.night.sparkle },
    uNLA: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) }, uNLB: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) }, uNLCount: { value: 0 },
    uWhitecap: { value: 0 }, uCrest: { value: 0.12 },
    uWindDir: { value: new THREE.Vector2(1, 0) },
    uGridOffset: { value: new THREE.Vector2() },
    uBoatPos: { value: new THREE.Vector2() }, uBoatFwd: { value: new THREE.Vector2(1, 0) },
    uClear: { value: new THREE.Vector4(3.3, 2.3, 2.6, 0.32) },
    uContacts: { value: contacts },
    uCamUnder: { value: 0 },
    uWaterDebug: { value: WATER_DEBUG ? 1 : 0 },   // look 39: ?waterdebug (B toggles depth ↔ bed with no water)
    uMicroA, uMicroB,
    uSssCol: { value: PAL.sss }, uSssGain: { value: opts.sssGain ?? LOOKS.night.sssGain }, uBodyLight: { value: LOOKS.night.bodyLight },
    uAirCol: { value: PAL.air },
    uWake: WU.uWake, uWakeOrigin: WU.uWakeOrigin, uWakeSize: WU.uWakeSize, uWakeTexel: WU.uWakeTexel, uWakeOn: WU.uWakeOn,
    uPlanarOn: { value: 0 }, uRefrOn: { value: 0 }, uAtmEnvOn: { value: 0 },   // perf 02
    uPlanarTex: { value: null }, uPlanarMat: { value: new THREE.Matrix4() }, uPlanarStr: { value: LOOK.reflection.distortion },
    uSceneTex: { value: null }, uSceneDepth: { value: null }, uBufSize: { value: new THREE.Vector2(1, 1) },
    uCamNF: { value: new THREE.Vector2(0.05, 6000) }, uRefrStr: { value: typeof opts.refraction === 'number' ? opts.refraction : LOOK.underwater.refraction },   // look 05
    uDwOn: { value: LOOK.depthWater.on ? 1 : 0 },   // look 11
    uAbsorption: { value: new THREE.Vector3(...LOOK.depthWater.absorption) },   // look 27
    uShallowTint: { value: (() => { const c = new THREE.Color(LOOK.depthWater.shallowTint ?? 0x2ec4b6), m = LOOK.depthWater.tintMul ?? [1, 1, 1]; return c.set(c.r * m[0], c.g * m[1], c.b * m[2]); })() }, uMidTealColor: { value: (() => { const c = new THREE.Color(LOOK.depthWater.midTeal ?? 0x0c8c8e), m = LOOK.depthWater.tintMul ?? [1, 1, 1]; return c.set(c.r * m[0], c.g * m[1], c.b * m[2]); })() },   // look 43: tintMul = linear R,G,B gain on the shallow and mid tints   // look 31
    uDeepEdgeColor: { value: new THREE.Color(LOOK.depthWater.deepEdge ?? 0x03243b) },
    uWindSpeed: { value: 14 }, uRippleTime: { value: 0 },   // look 27: knots; wind-paced ripple clock (env.update)
    uSSSColor: { value: new THREE.Color(LOOK.water.crestSSS?.color ?? 0x19e0c8) }, uSSSIntensity: { value: LOOK.water.crestSSS?.intensity ?? 0.6 },   // look 27   // look 27: linear (ColorManagement converts the sRGB hex)
    // [water] day look (see setAtmosphere / setShoreField)
    uDetail: { value: 0 }, uDetailAmp: { value: new THREE.Vector2(0.045, 0.04) },
    // look 03: LOOK.water (read once at build; edit look.js and reload)
    uLkWave: { value: new THREE.Vector4(LOOK.water.normalNear, LOOK.water.normalFar, LOOK.water.normalFloor, LOOK.water.fineNear) },
    uLkWave2: { value: new THREE.Vector4(LOOK.water.microScale, LOOK.water.bigWaveScale, LOOK.water.f0, LOOK.water.skyTint) },
    uLkGlit: { value: new THREE.Vector4(LOOK.water.glitterNear, LOOK.water.glitterFar, LOOK.water.shoreBand, LOOK.water.glowVar) },
    uLkShallow: { value: new THREE.Color(LOOK.water.shallow) },   // hex is sRGB: three converts it to linear
    // look 04: LOOK.reflection
    uLkRefl: { value: new THREE.Vector4(LOOK.reflection.blurNear, LOOK.reflection.blurFar, LOOK.reflection.blurDist, LOOK.reflection.distortionShore) },
    uLkRefl2: { value: new THREE.Vector4(LOOK.reflection.fadeStart, LOOK.reflection.fadeEnd, LOOK.reflection.shadowSpecCut, LOOK.reflection.contactDark) },
    uLkRefl3: { value: new THREE.Vector2(LOOK.reflection.streak, LOOK.reflection.shadowBody) },
    // look 06: LOOK.foam
    uLkFoam: { value: new THREE.Vector4(LOOK.foam.scale, LOOK.foam.soft, LOOK.foam.ageBreak, LOOK.foam.maxBright) },
    uLkFoamCol: { value: new THREE.Color(LOOK.foam.albedo) },
    uAtmOn: { value: 0 }, uTM: { value: 1 }, uAtmExposure: { value: 1 }, uReflClamp: { value: 8 }, uReflMax: { value: DAY_REFL.far },
    uReflNear: { value: DAY_REFL.near }, uReflLift: { value: DAY_REFL.lift },
    uAtmHor: { value: new THREE.Color(0.62, 0.72, 0.84) }, uAtmZen: { value: new THREE.Color(0.18, 0.36, 0.72) },
    uHillLin: { value: new THREE.Color(0.03, 0.06, 0.05) },
    uFogWarm: { value: LOOK.haze.sunWarm },
    uNavP: { value: [new THREE.Vector3(0, -100, 0), new THREE.Vector3(0, -100, 0)] }, uNavC: { value: [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)] }, uNavR: { value: LOOK.night.navRange },
    uFogLin: { value: new THREE.Color(0.6, 0.7, 0.8) }, uFogDen: { value: 0 }, uSunGain: { value: 1 },
    uFwFogOn: { value: LOOK.firewatch ? 1 : 0 },
    uFwFogNear: { value: new THREE.Color(LOOK.firewatch ? LOOK.firewatch.fogNear : 0x99b3cc) },
    uFwFogMid: { value: new THREE.Color(LOOK.firewatch ? LOOK.firewatch.fogMid : 0x8099bf) },
    uFwFogFar: { value: new THREE.Color(LOOK.firewatch ? LOOK.firewatch.fogFar : 0xb3c7e0) },
    uFwFogBands: { value: new THREE.Vector2(LOOK.firewatch ? LOOK.firewatch.fogMidDist : 950, LOOK.firewatch ? LOOK.firewatch.fogFarDist : 4200) },
    uDayHaze: { value: 0 }, uHazeH: { value: 910 },
    uEnvMap: { value: null },
    uShore: { value: shoreDummy }, uShoreXf: { value: new THREE.Vector4(0, 0, 1, 255) }, uShoreOn: { value: 0 },
    uShoreFar: { value: shoreDummy }, uShoreFarOn: { value: 0 },
    uSunShadow: { value: shoreDummy }, uSunShadowM: { value: new THREE.Matrix4() }, uSunShadowP: { value: new THREE.Vector4() },
    uWideShadow: { value: shoreDummy }, uWideShadowM: { value: new THREE.Matrix4() }, uWideShadowP: { value: new THREE.Vector4() },
  };
  let envKey = '';   // perf 02: declared before the material (the env defines are set at creation)
  const waterMat = track(new THREE.ShaderMaterial({
    name: 'env_water', uniforms: waterU, vertexShader: WATER_VS, fragmentShader: LITE ? WATER_FS_LITE : LOW ? WATER_FS_LOW : WATER_FS,
    transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide,
    toneMapped: false, fog: false,
  }));
  if (wake.supported) waterMat.defines.USE_WAKE = '';
  if (LOW) waterMat.defines.WATER_LOW = '';   // [water] one detail layer
  if (LITE) waterMat.defines.WATER_LITE = '';   // perf audit: Firewatch-lite main() (app.js hot reload keys on it)
  else waterMat.defines.WATER_SUNSHADOW = '';  // [water] the sun's shadow map on the near water (day, 'high')
  // perf 02: the env-map path is compiled in from the start for the size the atmosphere bakes (PMREM height 1024);
  // uAtmEnvOn switches it, so the first frame and the env map's arrival share one ~9 s compile instead of two.
  { const h = 1024, maxMip = Math.log2(h) - 2, D = waterMat.defines;
    D.USE_ATM_ENV = ''; D.ENVMAP_TYPE_CUBE_UV = '';
    D.CUBEUV_TEXEL_WIDTH = (1 / (3 * Math.max(Math.pow(2, maxMip), 7 * 16))).toFixed(12);
    D.CUBEUV_TEXEL_HEIGHT = (1 / h).toFixed(12);
    D.CUBEUV_MAX_MIP = maxMip.toFixed(12);
    envKey = 'h' + h; }
  waterMat.forceSinglePass = true;   // one draw call even though DoubleSide + transparent
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.name = 'env.water'; water.renderOrder = -10; water.frustumCulled = false;
  water.castShadow = false; water.receiveShadow = false;   // look 27: the water plane never casts (no shadow-map seam lines)
  scene.add(water); objects.water = water;

  // ---- dark patch under the boat ----------------------------------------------------------------
  const patchGeo = track(new THREE.PlaneGeometry(HULL.length + 2.4, HULL.beamOverall + 2.4, 28, 14));
  const patchU = {
    uTime: U.uTime, uWaveA, uWaveB,
    uPPos: { value: new THREE.Vector2() }, uPFwd: { value: new THREE.Vector2(1, 0) },
    uPAlpha: { value: 0.3 }, uPBlur: { value: 0.25 },
    uHull: { value: new THREE.Vector3(HULL.halfLength, HULL.centreZ, 0) },
    uTramp: { value: new THREE.Vector2(HULL.crossbarX[1], HULL.crossbarX[0]) },
  };
  const patchMat = track(new THREE.ShaderMaterial({
    name: 'env_patch', uniforms: patchU, vertexShader: PATCH_VS, fragmentShader: PATCH_FS,
    transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide,
  }));
  const patch = new THREE.Mesh(patchGeo, patchMat);
  patch.name = 'env.patch'; patch.renderOrder = -9; patch.frustumCulled = false;
  scene.add(patch); objects.patch = patch;

  // ---- wakes: soft foam trails per hull stern and strut (wake.js) --------------------------------
  const smallDev = (() => {
    const w = typeof window !== 'undefined' ? window : {}, n = typeof navigator !== 'undefined' ? navigator : {};
    return Math.min(w.innerWidth || 1280, w.innerHeight || 800) < 700 || (n.hardwareConcurrency || 8) <= 4;
  })();
  const foam = createFoamTrails({
    glslWaves: GLSL_WAVES, glslCommon: GLSL_COMMON, small: smallDev,
    uniforms: { uTime: U.uTime, uWaveA, uWaveB, uFoamCol: U.uFoamCol, uDay: U.uDay, uLightDir: U.uMoonDir },
  });
  track(foam);
  const wakes = foam.mesh;
  scene.add(wakes); objects.wakes = wakes;
  // fine droplets off the surface-piercing foils at speed (wake.js)
  const fine = createFoilSpray({ glslCommon: GLSL_COMMON, small: smallDev, uniforms: { uTime: U.uTime, uDay: U.uDay, uLightDir: U.uMoonDir } });
  track(fine);
  scene.add(fine.points); objects.fineSpray = fine.points;
  // per-frame wake state, allocated once (the wake update allocates nothing per frame)
  const WAKE_SIDES = ['P', 'S'], WAKE_HULL_KEY = { P: 'hP', S: 'hS' }, WAKE_VENT_ID = ['v0', 'v1'];
  const wakeHullIds = Array.from({ length: 16 }, (_, i) => 'h' + (i + 1));
  const wakeSrcPool = Array.from({ length: 32 }, () => ({ id: null, x: 0, z: 0, r: 0, push: 0, foam: 0, bub: 0, osc: 0 }));
  const wakeSrcs = [];
  const wakeStats = { field: false, sources: 0, N: wake.N, W: wake.W, trails: 0, vertices: 0, indices: 0, points: 0, maxVertices: 0, bytes: 0 };
  const fineCtx = { pierce: null, speed: 0, flight: 0, fwd: null, stb: null, vel: null, vent: null, under: false, lightCol: null, bufH: 1080 };
  function wakeSrc(id, x, z, r, push, foamRate, bub, osc) {
    if (wakeSrcs.length >= wakeSrcPool.length) return;
    const o = wakeSrcPool[wakeSrcs.length];
    o.id = id; o.x = x; o.z = z; o.r = r; o.push = push; o.foam = foamRate; o.bub = bub; o.osc = osc;
    wakeSrcs.push(o);
  }

  // ---- foam collars (one geometry of quads) -----------------------------------------------------
  const collarPos = new Float32Array(MAX_COLLARS * 4 * 3), collarUV = new Float32Array(MAX_COLLARS * 4 * 2);
  const collarP = new Float32Array(MAX_COLLARS * 4 * 4);
  const collarIdx = new Uint16Array(MAX_COLLARS * 6);
  for (let i = 0; i < MAX_COLLARS; i++) {
    const b = i * 4;
    collarIdx.set([b, b + 2, b + 1, b, b + 3, b + 2], i * 6);
    collarUV.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
  }
  const collarGeo = track(new THREE.BufferGeometry());
  const collarPosAttr = new THREE.BufferAttribute(collarPos, 3).setUsage(THREE.DynamicDrawUsage);
  const collarPAttr = new THREE.BufferAttribute(collarP, 4).setUsage(THREE.DynamicDrawUsage);
  collarGeo.setAttribute('position', collarPosAttr);
  collarGeo.setAttribute('aUV', new THREE.BufferAttribute(collarUV, 2));
  collarGeo.setAttribute('aP', collarPAttr);
  collarGeo.setIndex(new THREE.BufferAttribute(collarIdx, 1));
  collarGeo.setDrawRange(0, 0);
  const collarMat = track(new THREE.ShaderMaterial({
    name: 'env_collars', uniforms: { uTime: U.uTime, uFoamCol: U.uFoamCol },
    vertexShader: COLLAR_VS, fragmentShader: COLLAR_FS,
    transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  }));
  const collars = new THREE.Mesh(collarGeo, collarMat);
  collars.name = 'env.collars'; collars.renderOrder = -7; collars.frustumCulled = false;
  scene.add(collars); objects.collars = collars;

  // ---- spray (GPU ballistic points, ring buffer) ------------------------------------------------
  const spPos = new Float32Array(MAX_SPRAY * 3), spVel = new Float32Array(MAX_SPRAY * 3);
  const spBirth = new Float32Array(MAX_SPRAY).fill(-1e6), spLife = new Float32Array(MAX_SPRAY).fill(1);
  const spSize = new Float32Array(MAX_SPRAY).fill(0.05);
  const sprayGeo = track(new THREE.BufferGeometry());
  const spAttrs = {
    position: new THREE.BufferAttribute(spPos, 3), aVel: new THREE.BufferAttribute(spVel, 3),
    aBirth: new THREE.BufferAttribute(spBirth, 1), aLife: new THREE.BufferAttribute(spLife, 1),
    aSize: new THREE.BufferAttribute(spSize, 1),
  };
  for (const [k, a] of Object.entries(spAttrs)) { a.setUsage(THREE.DynamicDrawUsage); sprayGeo.setAttribute(k, a); }
  sprayGeo.boundingSphere = new THREE.Sphere(v3(), 1e5);
  const sprayU = {
    uTime: U.uTime, uScale: { value: 540 }, uDrag: { value: 0.9 }, uGrav: { value: G },
    uMoonDir: U.uMoonDir, uSprayCol: { value: PAL.spray }, uBuf: { value: new THREE.Vector2(1920, 1080) }, uStreak: { value: LOOK.spray.streak },
  };
  const sprayMat = track(new THREE.ShaderMaterial({
    name: 'env_spray', uniforms: sprayU, vertexShader: SPRAY_VS, fragmentShader: SPRAY_FS,
    transparent: true, depthWrite: false, toneMapped: false, fog: false,
  }));
  const spray = new THREE.Points(sprayGeo, sprayMat);
  spray.name = 'env.spray'; spray.renderOrder = 10; spray.frustumCulled = false;
  scene.add(spray); objects.spray = spray;
  const sprayDirty = { lo: Infinity, hi: -1 };
  const spAttrList = Object.values(spAttrs);

  function emitSpray(px, py, pz, vx, vy, vz, life, size) {
    // look 06: fewer, rounder drops (LOOK.spray): every caller's rate is thinned, life and size clamped
    if (Math.random() > LOOK.spray.rate) return;
    life = Math.min(Math.max(life, LOOK.spray.life[0]), LOOK.spray.life[1]);
    size = Math.min(Math.max(size, LOOK.spray.size[0]), LOOK.spray.size[1]);
    const i = st.sprayHead;
    st.sprayHead = (i + 1) % MAX_SPRAY;
    spPos[i * 3] = px; spPos[i * 3 + 1] = py; spPos[i * 3 + 2] = pz;
    spVel[i * 3] = vx; spVel[i * 3 + 1] = vy; spVel[i * 3 + 2] = vz;
    spBirth[i] = st.t; spLife[i] = life; spSize[i] = size;
    if (i < sprayDirty.lo) sprayDirty.lo = i;
    if (i > sprayDirty.hi) sprayDirty.hi = i;
  }
  function flushSpray() {
    if (sprayDirty.hi < 0) return;
    const lo = sprayDirty.lo, cnt = sprayDirty.hi - lo + 1;
    for (let k = 0; k < spAttrList.length; k++) {
      const a = spAttrList[k];
      setUpdateRange(a, lo * a.itemSize, cnt * a.itemSize);
    }
    sprayDirty.lo = Infinity; sprayDirty.hi = -1;
  }
  function clearSpray() {
    spBirth.fill(-1e6);
    sprayDirty.lo = 0; sprayDirty.hi = MAX_SPRAY - 1;
  }

  // ---- lights ---------------------------------------------------------------------------------
  const moon = new THREE.DirectionalLight(LOOKS.night.light, opts.moonIntensity ?? LOOKS.night.lightI);
  moon.name = 'env.moonLight';
  moon.castShadow = true;
  moon.shadow.mapSize.set(LOW ? 1024 : 2048, LOW ? 1024 : 2048);   // [water] 1024² on phones
  const sc = moon.shadow.camera;
  sc.left = -8; sc.right = 8; sc.top = 8; sc.bottom = -8; sc.near = 1; sc.far = 90;
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.03;
  scene.add(moon); scene.add(moon.target);
  const hemi = new THREE.HemisphereLight(LOOKS.night.hemiSky, LOOKS.night.hemiGround, opts.hemiIntensity ?? LOOKS.night.hemiI);
  hemi.name = 'env.hemi';
  scene.add(hemi);
  const lights = { moon, hemi };
  moon.layers.enable(REFR_LAYER); hemi.layers.enable(REFR_LAYER);   // lights for the refraction pre-pass

  // ---- fog ------------------------------------------------------------------------------------
  const fogAbove = new THREE.Fog(linColor(PAL.skyHor), 300, 4000);
  const fogUnder = new THREE.Fog(linColor(PAL.under), 0.4, 14);
  scene.fog = fogAbove;

  // ---- PMREM environment from the sky ---------------------------------------------------------
  let pmrem = null, envRT = null;
  const envScene = new THREE.Scene();
  const envSkyMat = track(new THREE.ShaderMaterial({
    name: 'env_skyBake', uniforms: skyUniforms(opts.envMoonBoost ?? LOOKS.night.bakeBoost), vertexShader: SKY_VS, fragmentShader: SKY_FS,
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false, fog: false,
  }));
  envScene.add(new THREE.Mesh(skyGeo, envSkyMat));
  const canPMREM = opts.pmrem !== false && renderer && typeof renderer.getContext === 'function'
    && typeof renderer.setRenderTarget === 'function';
  function bakeEnv() {
    if (!canPMREM) return;
    try {
      if (!pmrem) pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromScene(envScene, 0.02, 0.1, 1000);
      pmrem.dispose(); pmrem = null;   // [water] the generator's targets/shaders are not kept between bakes
      if (envRT) envRT.dispose();
      envRT = rt;
      scene.environment = iblFor() || envRT.texture;
      st.bakedAz = st.moonAz;
      st.lastBake = st.t;
    } catch (e) {
      console.warn('env: PMREM bake failed', e);
      st.bakedAz = st.moonAz; st.lastBake = st.t;   // don't retry every frame
    }
  }

  // ---- [water] daytime atmosphere (atmosphere.js) and the shore distance field ------------------
  // By day with an atmosphere set, env hides its own sky dome and stars, takes the sun direction, the
  // light rig, the PMREM environment and a FogExp2 from it, and the water reflects that sky. Night,
  // and day without an atmosphere, keep env's own look.
  const fogDay = new THREE.FogExp2(new THREE.Color(0.62, 0.72, 0.84), 6.5e-5);   // placeholder; atm.fogDensity each frame
  const DAY_DEEP_LIN = linColor(hex3(0x0d3840));      // seen through the clear water near the boat
  const HILL_LIN = linColor(hex3(0x2c443b));          // forested mountains in the reflection, before haze
  const _c = new THREE.Color(), _rgb = { r: 0, g: 0, b: 0 }, WHITE = new THREE.Color(1, 1, 1), CHAMPAGNE = new THREE.Color(0xf3dcc4);
  const glslFloat = (v) => Number(v).toFixed(12);
  const atmDay = () => !!(st.atm && st.day);
  const aboveFog = () => (atmDay() ? fogDay : fogAbove);
  function bindAtmEnv(tex) {
    const h = tex && tex.image && tex.image.height;
    const key = h ? 'h' + h : '';
    waterU.uEnvMap.value = key ? tex : null;
    waterU.uAtmEnvOn.value = key ? 1 : 0;   // perf 02: a uniform, not a recompile
    if (!key || key === envKey) return;     // keep the compiled env path while there is no map
    envKey = key;
    const D = waterMat.defines;
    for (const k of ['USE_ATM_ENV', 'ENVMAP_TYPE_CUBE_UV', 'CUBEUV_TEXEL_WIDTH', 'CUBEUV_TEXEL_HEIGHT', 'CUBEUV_MAX_MIP']) delete D[k];
    if (key) {   // the same constants three derives for a PMREM (WebGLProgram generateCubeUVSize)
      const maxMip = Math.log2(h) - 2;
      D.USE_ATM_ENV = ''; D.ENVMAP_TYPE_CUBE_UV = '';
      D.CUBEUV_TEXEL_WIDTH = glslFloat(1 / (3 * Math.max(Math.pow(2, maxMip), 7 * 16)));
      D.CUBEUV_TEXEL_HEIGHT = glslFloat(1 / h);
      D.CUBEUV_MAX_MIP = glslFloat(maxMip);
    }
    waterMat.needsUpdate = true;
  }
  const lumOf = (c) => (c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 0);
  // pull the sun, lights, environment and fog from the atmosphere (cheap; runs every day frame)
  function syncAtm() {
    const a = st.atm;
    const s = a.sunDir;
    if (s && s.lengthSq() > 1e-8) {
      const l = Math.sqrt(s.lengthSq());
      st.moonEl = Math.asin(clamp(s.y / l, -1, 1)); st.moonAz = Math.atan2(s.z, s.x);
    }
    computeMoonDir();
    let tex = a.envTexture || null;
    if (!tex && !st.atmBakeTried && typeof a.bakeEnvironment === 'function') {
      st.atmBakeTried = true;
      try { tex = a.bakeEnvironment() || a.envTexture || null; } catch (e) { tex = null; }
    }
    if (st.ibl.day) scene.environment = st.ibl.day;
    else if (tex) scene.environment = tex;
    // the water mirrors the HDRI only when it is also the visible sky; otherwise it keeps the procedural sky's map
    bindAtmEnv(st.ibl.day && st.ibl.dayBg ? st.ibl.day : tex);
    const r = a.rig || {};
    if (r.sunColor != null) moon.color.set(r.sunColor);
    if (Number.isFinite(r.sunIntensity)) moon.intensity = r.sunIntensity;
    if (r.hemiSky != null) hemi.color.set(r.hemiSky);
    if (r.hemiGround != null) hemi.groundColor.set(r.hemiGround);
    if (Number.isFinite(r.hemiIntensity)) hemi.intensity = r.hemiIntensity;
    // exposure is app.js's (rig.exposure by day); env only sets it with opts.manageExposure: true
    if (renderer && opts.manageExposure === true && Number.isFinite(r.exposure)) renderer.toneMappingExposure = r.exposure;
    if (a.fogColor != null) fogDay.color.set(a.fogColor);
    if (Number.isFinite(a.fogDensity)) fogDay.density = a.fogDensity;
    const W = waterU;
    W.uFogLin.value.copy(fogDay.color); W.uFogDen.value = fogDay.density;
    const hz = st.dayHaze, hh = st.hazeH;   // numbers, or uniform-like { value } read every frame
    W.uDayHaze.value = Math.max(0, (hz && typeof hz === 'object' ? hz.value : hz) || 0);
    W.uHazeH.value = Math.max(1, (hh && typeof hh === 'object' ? hh.value : hh) || 910);
    if (a.horizonColor != null) W.uAtmHor.value.set(a.horizonColor);
    if (a.zenithColor != null) W.uAtmZen.value.set(a.zenithColor);
    W.uHillLin.value.copy(HILL_LIN).lerp(fogDay.color, 0.35);
    W.uSunGain.value = clamp(moon.intensity / 3.8, 0, 1.5);   // [water] pass 4 sun 4.6 -> ~1.2x pass 3; bloom sits on top
    W.uAtmExposure.value = renderer?.toneMappingExposure ?? 1;
    W.uTM.value = !renderer || renderer.toneMapping === undefined || renderer.toneMapping === THREE.ACESFilmicToneMapping ? 1 : (THREE.AgXToneMapping != null && renderer.toneMapping === THREE.AgXToneMapping ? 2 : 0);
    // brightest sky radiance worth reflecting: a few times the horizon (the sun itself is the glint)
    const hl = Math.max(lumOf(a.horizonRadiance), lumOf(a.zenithRadiance));
    W.uReflClamp.value = hl > 0 ? 3 * hl : 8;
    // glints take the sun's colour
    _c.copy(moon.color); const m = Math.max(_c.r, _c.g, _c.b, 1e-6); _c.multiplyScalar(1 / m).lerp(CHAMPAGNE, 0.5).multiplyScalar(0.94);   // pass 2: softer warm-peach/champagne path (was golden, lerp WHITE 0.12)
    _c.getRGB(_rgb, THREE.SRGBColorSpace); PAL.glit.set(_rgb.r, _rgb.g, _rgb.b);
  }
  // switch the water, fog, sky dome and lights between env's own look and the atmosphere's
  function applyAtmMode() {
    const on = atmDay();
    waterU.uAtmOn.value = on ? 1 : 0;
    waterU.uDetail.value = st.day ? 1 : 0.7;   // pass 3: the irregular octaves and puff/slick mask at night too
    if (on) {
      if (st.prevExposure == null) st.prevExposure = renderer?.toneMappingExposure ?? 1;
      deepLin.copy(DAY_DEEP_LIN);
      syncAtm();
    } else {
      if (st.prevExposure != null && renderer && opts.manageExposure === true) renderer.toneMappingExposure = st.prevExposure;
      st.prevExposure = null;
      if (st.atm && scene.environment && (scene.environment === st.atm.envTexture || (st.ibl.day && scene.environment === st.ibl.day))) scene.environment = st.ibl.night || (envRT ? envRT.texture : null);
    }
    backdropMat.color.copy(st.under ? linColor(PAL.under) : deepLin);
    sky.visible = !on || st.under;
    if (st.atm && typeof st.atm.setVisible === 'function') st.atm.setVisible(on && !st.under);
    scene.fog = st.under ? fogUnder : aboveFog();
    uwExposure = null; refreshUwColor();
  }
  // terrain's day height haze (terrain.js FS_FOG): density per world metre and scale height in metres;
  // either numbers or terrain's own uniforms ({ value }), which are then followed every frame. Day only.
  function setDayHaze(haze = 0, scaleHeight = 910) {
    st.dayHaze = haze; st.hazeH = scaleHeight;
    if (atmDay()) syncAtm();
  }
  // ---- optional HDRI environments (assetLoader.js) ----------------------------------------------
  function iblFor() { return (st.day ? st.ibl.day : st.ibl.night) || null; }
  // o: { day, night } PMREM textures (null = procedural) and { dayBackground, nightBackground } { texture, intensity }
  function setIBL(o = {}) {
    const prev = { day: st.ibl.day, night: st.ibl.night };
    if ('day' in o) st.ibl.day = o.day || null;
    if ('night' in o) st.ibl.night = o.night || null;
    if ('dayBackground' in o) st.ibl.dayBg = o.dayBackground && o.dayBackground.texture ? o.dayBackground : null;
    if ('nightBackground' in o) st.ibl.nightBg = o.nightBackground && o.nightBackground.texture ? o.nightBackground : null;
    if (atmDay()) { syncAtm(); return; }
    const cur = scene.environment, proc = envRT ? envRT.texture : null;
    if (!cur || cur === proc || cur === prev.day || cur === prev.night) { const t = iblFor() || proc; if (t) scene.environment = t; }
  }
  function iblBackground() { const b = st.day ? st.ibl.dayBg : st.ibl.nightBg; return b && !st.under ? b : null; }
  // move a subtree off the planar reflection (main camera still draws it): layer 0 -> NO_REFLECT_LAYER
  function setNoReflect(root, camera) {
    if (!root || !camera || !root.traverse) return 0;
    let n = 0;
    root.traverse((o) => { if (o.layers.isEnabled(0)) { o.layers.disable(0); o.layers.enable(NO_REFLECT_LAYER); n++; } });
    if (n) camera.layers.enable(NO_REFLECT_LAYER);
    return n;
  }
  function setAtmosphere(atm) {
    if (st.atm && st.atm !== atm && typeof st.atm.setVisible === 'function') st.atm.setVisible(false);
    st.atm = atm || null; st.atmBakeTried = false;
    if (!st.atm) bindAtmEnv(null);
    setTimeOfDay(st.day ? 'day' : 'night');   // re-applies the look (ends in applyAtmMode)
    return st.atm;
  }
  // Shore field (terrain.js): field.texture R = distance to shore in world metres (0..255; an
  // UnsignedByte texture is scaled back by 255), texel (i, j) at x = originX - size/2 + (i + .5) size/N,
  // z = originZ - size/2 + (j + .5) size/N. o.shift (e.g. terrain.shift) is added to the origin every
  // frame, for a field kept in the terrain's own (unshifted) frame.
  // G (optional) = beach mask: 255 where the nearest shore is a sandy beach; the water's olive/amber
  // shallows and swash foam appear only there (a red-only texture reads G = 0: no beach tint).
  // R saturates at 255 m, so env derives a coarse far field from it (see shoreFarField) for the
  // teal -> navy fall-off further out; rebuilt whenever the texture's data changes.
  function bindShoreTex(field) {
    const t = field.texture;
    st.shoreTex = t;
    st.shoreScale = Number.isFinite(field.scale) ? field.scale
      : (t.type === undefined || t.type === THREE.UnsignedByteType) ? 255 : 1;
    if (t.magFilter !== THREE.LinearFilter && t.isDataTexture) { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
    waterU.uShore.value = t;
    st.farVer = -1; dropShoreFar();   // the far field belongs to the old texture
  }
  function setShoreField(field, o = {}) {
    st.shore = field && field.texture ? field : null;
    st.shoreShift = o.shift || null;
    if (st.shore) bindShoreTex(field);
    else { waterU.uShore.value = shoreDummy; st.shoreTex = null; dropShoreFar(); }
    updateShore();
    return !!st.shore;
  }
  function dropShoreFar() {
    if (st.farTex) st.farTex.dispose();
    st.farTex = null; waterU.uShoreFar.value = shoreDummy; waterU.uShoreFarOn.value = 0;
  }
  function refreshShoreFar(f) {
    const t = f.texture, img = t && t.image;
    st.farVer = t.version;
    dropShoreFar();
    if (!img || !img.data || !img.width || img.width !== img.height) return;
    const r = shoreFarField(img.data, img.width, img.data.length / (img.width * img.height), Math.max(f.size || 1, 1));
    if (!r) return;
    const ft = new THREE.DataTexture(r.data, r.m, r.m, THREE.RedFormat, THREE.UnsignedByteType);
    ft.magFilter = ft.minFilter = THREE.LinearFilter; ft.generateMipmaps = false; ft.flipY = false;
    ft.wrapS = ft.wrapT = THREE.ClampToEdgeWrapping; ft.colorSpace = THREE.NoColorSpace; ft.needsUpdate = true;
    ft.name = 'env.shoreFar';
    st.farTex = ft; waterU.uShoreFar.value = ft; waterU.uShoreFarOn.value = 255 * r.scale;
  }
  function updateShore() {
    const f = st.shore;
    if (!f) { waterU.uShoreOn.value = 0; return; }
    if (f.texture && f.texture !== st.shoreTex) bindShoreTex(f);        // terrain swapped its texture
    if (f.texture && f.texture.version !== st.farVer && f.ready !== false) refreshShoreFar(f);
    const sh = st.shoreShift;
    waterU.uShoreXf.value.set((f.originX || 0) + (sh ? sh.x || 0 : 0), (f.originZ || 0) + (sh ? sh.z || 0 : 0), Math.max(f.size || 1, 1), st.shoreScale);
    waterU.uShoreOn.value = 1;
  }

  // ---- opaque pre-pass: what lies under the surface, for refraction ---------------------------
  // Rendered into an sRGB target, so every pixel holds the displayed colour (lit materials apply the
  // same ACES curve here that the screen pass applies), and the water can bend it by its normals.
  const canRefr = opts.refraction !== false && canPMREM && !!renderer.capabilities?.isWebGL2;
  if (canRefr) waterMat.defines.USE_REFR = '';   // perf 02: compiled in once; uRefrOn switches it
  const preU = { uEnvPrepass: { value: 0 }, uEnvExposure: { value: 1 } };
  let preRT = null;
  const hideInPre = [];
  function ensurePreRT(w, h) {
    if (preRT && preRT.width === w && preRT.height === h) return preRT;
    if (preRT) { preRT.dispose(); preRT.depthTexture?.dispose(); }
    const dtex = new THREE.DepthTexture(w, h);
    dtex.type = THREE.UnsignedIntType;
    preRT = new THREE.WebGLRenderTarget(w, h, {
      // look 30: HalfFloat, linear (was UnsignedByte sRGB): the same linear values on read, no 8-bit banding in the dark body
      type: LOW ? THREE.UnsignedByteType : THREE.HalfFloatType, colorSpace: LOW ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
      depthBuffer: true, stencilBuffer: false, depthTexture: dtex,
    });
    return preRT;
  }
  function prepass(camera) {
    if (!renderer?.shadowMap) return;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;     // shadows update once a frame, in the next full (layer 0) pass
    if (!canRefr || st.under || !camera) return;
    // [water] only the refraction layer (boat hulls, foils, rudders, the deep backdrop, anything passed to
    // markRefractive), at half resolution; the shadow map is not touched here.
    renderer.shadowMap.needsUpdate = false;
    const mask = camera.layers.mask;
    try {
      renderer.getDrawingBufferSize(buf2);
      const bw = Math.max(1, Math.floor(buf2.x)), bh = Math.max(1, Math.floor(buf2.y));
      const div = 2;   // perf audit: half res on 'high' too (was full): the bed is blurred and tinted under the water anyway
      const w = Math.max(1, Math.floor(bw / div)), h = Math.max(1, Math.floor(bh / div));
      const rt = ensurePreRT(w, h);
      const vis = hideInPre.map((o) => o.visible);
      hideInPre.forEach((o) => { o.visible = false; });
      preU.uEnvPrepass.value = 1;
      const dwPre = LOOK.depthWater.on && waterU.uDwOn.value > 0.5 && waterU.uAtmOn.value > 0.5;   // day look only
      if (dwPre) uwU.uUwTint.value = 0;   // look 11
      preU.uEnvExposure.value = renderer.toneMappingExposure ?? 1;
      const old = renderer.getRenderTarget();
      renderer.setRenderTarget(rt);
      renderer.clear(true, true, false);
      camera.layers.set(REFR_LAYER);
      renderer.render(scene, camera);
      camera.layers.mask = mask;
      renderer.setRenderTarget(old);
      preU.uEnvPrepass.value = 0;
      uwU.uUwTint.value = uwTintBase;   // look 34: 0 while refractiveWater.js draws the water (dry bed colours)
      hideInPre.forEach((o, i) => { o.visible = vis[i]; });
      waterU.uSceneTex.value = rt.texture;
      waterU.uSceneDepth.value = rt.depthTexture;
      waterU.uBufSize.value.set(bw, bh);   // gl_FragCoord / screen size -> uv, whatever the target's size
      waterU.uCamNF.value.set(camera.near, camera.far);
      if (waterMat.defines.USE_REFR === undefined) { waterMat.defines.USE_REFR = ''; waterMat.needsUpdate = true; }
      waterU.uRefrOn.value = 1;
    } catch (e) {
      console.warn('env: refraction pre-pass failed, using plain transparency', e);
      camera.layers.mask = mask;
      opts.refraction = false;
      preU.uEnvPrepass.value = 0;
      waterU.uRefrOn.value = 0;   // perf 02: plain transparency through the uniform, no recompile
    }
    renderer.shadowMap.needsUpdate = true;
  }

  // ---- pass 4 ("RTX on"): planar water reflection -------------------------------------------------
  // A half-resolution mirror of the scene across y = 0 (Reflector.js maths: reflected camera + oblique near plane
  // on the water plane), drawn into a linear HalfFloat target flagged as an XR target so every tone-mapped
  // material writes display-referred colour, like the screen (see post.js). Sky, water and wake are hidden and
  // the target clears to alpha 0, so the water keeps its own sky reflection and only mixes in what covers it.
  // 'high' quality + WebGL2 only; setPlanar(false) turns it off (app.js does that if the frame rate sags).
  let wideRef = null;   // pass 5: shadows.js shoreline cascade (rig.wide), for the water
  let planarOn = opts.planar !== false && !LOW && canPMREM && !!renderer?.capabilities?.isWebGL2;
  let planarRT = null;
  if (planarOn) waterMat.defines.USE_PLANAR = '';   // perf 02: compiled in once; uPlanarOn switches it
  const reflCam = new THREE.PerspectiveCamera(50, 1, LOOK.reflection.near, LOOK.reflection.far);
  reflCam.name = 'env.reflCam';
  const _rp = v3(), _rv = v3(), _rt = v3(), _rl = v3(), _rm = new THREE.Matrix4(), _rq = new THREE.Vector4(), _rc = new THREE.Vector4();
  const _rplane = new THREE.Plane(), _rbias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const _rclear = new THREE.Color();
  const PLANAR_HIDE = new Set(['env.water', 'env.farWater', 'env.patch', 'env.collars', 'env.wakes', 'env.sky', 'env.stars', 'env.deep', 'env.spray', 'env.fineSpray', 'atm.sky', 'fw.sky']);
  let _planarHideCache = null;
  function invalidatePlanarCache() { _planarHideCache = null; }
  function collectPlanarHide() {
    if (_planarHideCache) return _planarHideCache;
    const out = [];
    const walk = (o) => {
      if (PLANAR_HIDE.has(o.name) || (o.userData && o.userData.noReflect)) { out.push(o); return; }
      for (const ch of o.children) walk(ch);
    };
    walk(scene);
    _planarHideCache = out;
    return out;
  }
  function setPlanarDefine(on) {   // perf 02: a uniform switch; the define is set once at creation
    if (on && waterMat.defines.USE_PLANAR === undefined) { waterMat.defines.USE_PLANAR = ''; waterMat.needsUpdate = true; }
    waterU.uPlanarOn.value = on && waterMat.defines.USE_PLANAR !== undefined ? 1 : 0;
  }
  function setPlanar(on) {
    planarOn = !!on && !LOW && canPMREM && !!renderer?.capabilities?.isWebGL2;
    if (!planarOn) { setPlanarDefine(false); if (planarRT) { planarRT.dispose(); planarRT = null; } }
    stats.planar = planarOn;
  }
  function planarPass(camera) {
    if (!planarOn || !camera || st.under || !renderer) { setPlanarDefine(false); return; }
    camera.updateMatrixWorld();
    camera.getWorldPosition(_rp);
    if (_rp.y <= 0.02) { setPlanarDefine(false); return; }
    try {
      renderer.getDrawingBufferSize(buf2);
      const w = Math.max(1, Math.floor(buf2.x / 2)), h = Math.max(1, Math.floor(buf2.y / 2));
      if (!planarRT || planarRT.width !== w || planarRT.height !== h) {
        if (planarRT) planarRT.dispose();
        planarRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: true, stencilBuffer: false });   // look 04: mips for the distance blur
        planarRT.texture.colorSpace = THREE.LinearSRGBColorSpace;
        planarRT.texture.name = 'env.planar';
      }
      const hideList = collectPlanarHide();
      // reflected camera (position, look target and up mirrored in the plane y = 0)
      _rm.extractRotation(camera.matrixWorld);
      _rl.set(0, 0, -1).applyMatrix4(_rm).add(_rp);
      reflCam.position.set(_rp.x, -_rp.y, _rp.z);
      _rt.set(_rl.x, -_rl.y, _rl.z);
      reflCam.up.set(0, 1, 0).applyMatrix4(_rm); reflCam.up.y = -reflCam.up.y;
      reflCam.lookAt(_rt);
      reflCam.fov = camera.fov; reflCam.aspect = camera.aspect; reflCam.near = LOOK.reflection.near; reflCam.far = LOOK.reflection.far;   // look 04: was 0.2 / 6000
      reflCam.updateProjectionMatrix();
      reflCam.updateMatrixWorld();
      reflCam.layers.mask = (camera.layers.mask | (LOOK.reflection.farLayer ? 1 << 1 : 0)) & ~(1 << NO_REFLECT_LAYER);   // look 04: + the far pass's layer 1
      waterU.uPlanarMat.value.copy(_rbias).multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
      // oblique near plane = the water plane (nothing under the surface is mirrored up)
      _rplane.setFromNormalAndCoplanarPoint(_rv.set(0, 1, 0), _rt.set(0, -0.02, 0)).applyMatrix4(reflCam.matrixWorldInverse);
      _rc.set(_rplane.normal.x, _rplane.normal.y, _rplane.normal.z, _rplane.constant);
      const e = reflCam.projectionMatrix.elements;
      _rq.set((Math.sign(_rc.x) + e[8]) / e[0], (Math.sign(_rc.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      _rc.multiplyScalar(2 / _rc.dot(_rq));
      e[2] = _rc.x; e[6] = _rc.y; e[10] = _rc.z + 1 - 0.003; e[14] = _rc.w;
      reflCam.projectionMatrixInverse.copy(reflCam.projectionMatrix).invert();
      // draw
      const vis = hideList.map((o) => o.visible);
      hideList.forEach((o) => { o.visible = false; });
      const bg = scene.background, smU = renderer.shadowMap.needsUpdate, smA = renderer.shadowMap.autoUpdate;
      renderer.getClearColor(_rclear); const ca = renderer.getClearAlpha();
      const old = renderer.getRenderTarget();
      scene.background = null;
      renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false;
      renderer.setClearColor(0x000000, 0);
      planarRT.isXRRenderTarget = true;            // r160: materials tone-map and encode like the screen
      try {
        renderer.setRenderTarget(planarRT);
        renderer.clear(true, true, false);
        renderer.render(scene, reflCam);
      } finally {
        planarRT.isXRRenderTarget = false;
        renderer.setRenderTarget(old);
        renderer.setClearColor(_rclear, ca);
        scene.background = bg;
        renderer.shadowMap.autoUpdate = smA; renderer.shadowMap.needsUpdate = smU;
        hideList.forEach((o, i) => { o.visible = vis[i]; });
      }
      waterU.uPlanarTex.value = planarRT.texture;
      setPlanarDefine(true);
    } catch (e) {
      console.warn('env: planar reflection failed, turned off', e);
      setPlanar(false);
    }
  }

  // ---- underwater tint for lit (tone-mapped) materials -----------------------------------------
  const uwU = {
    uUwColor: { value: new THREE.Color(0, 0, 0) },
    // look 05: depth fog of what lies under the surface (LOOK.underwater), seen from above; gentler from below
    uUwAbsorb: { value: new THREE.Vector3(...LOOK.underwater.absorption) },
    uUwScatter: { value: LOOK.underwater.scatter },
    uUwAbsorbB: { value: new THREE.Vector3(...LOOK.underwater.absorptionFromBelow) },
    uUwScatterB: { value: LOOK.underwater.scatterFromBelow },
    uUwShadowD: { value: LOOK.underwater.shadowDepth },
    uUwOn: { value: 1 },
    uUwTint: { value: 1 },   // look 11: 0 during the pre-pass when the water's depth model absorbs instead
  };
  let uwExposure = null, uwToneMap = null;
  function refreshUwColor() {
    const exp = renderer?.toneMappingExposure ?? 1, tm = renderer?.toneMapping;
    if (exp === uwExposure && tm === uwToneMap) return;
    uwExposure = exp; uwToneMap = tm;
    const target = st.under ? linColor(PAL.under) : deepLin;
    const inv = invertToneMap([target.r, target.g, target.b], renderer);
    uwU.uUwColor.value.setRGB(inv[0], inv[1], inv[2]);
  }
  // [water] put objects on the refraction pre-pass layer (meshes only; children included).
  // filter(o) picks meshes; default: all of them.
  function markRefractive(root, filter = null) {
    let n = 0;
    if (!root || !root.traverse) return 0;
    root.traverse((o) => { if (o.isMesh && (!filter || filter(o))) { o.layers.enable(REFR_LAYER); n++; } });
    return n;
  }
  // the parts of the boat that go under water: hulls, foils/struts, rudders (boat.js names / userData)
  function boatUnderwaterPart(o, root) {
    for (let p = o; p && p !== root.parent; p = p.parent) {
      if (/^(hull|foil|rudder)/i.test(p.name || '') || (p.userData && p.userData.isFoil)) return true;
    }
    return false;
  }
  let uwTintBase = 1;
  /** look 34: 0 = lake bed, rocks and kelp keep their natural dry colours (the water shader does the absorption) */
  function setUnderwaterTint(k) { uwTintBase = Math.min(1, Math.max(0, +k || 0)); uwU.uUwTint.value = uwTintBase; }
  function tintUnderwater(root) {
    if (opts.autoRefractive !== false && root) markRefractive(root, (o) => boatUnderwaterPart(o, root));
    // look 11: the lake bed (terrain near/mid grids) joins the opaque pre-pass, for the depth-buffer water
    if (root && root.name === 'terrain' && LOOK.depthWater.on && (LOW ? LOOK.depthWater.terrainInPrepassLow : LOOK.depthWater.terrainInPrepass)) {
      markRefractive(root, (o) => /^terrain\.(near|mid|bed|bedRocks|bedWeed|uwKelp|uwRocks|uwRockShadows|uwFish|uwBush|uwCoral)$/.test(o.name || ''));   // look 19: + the sloping bed; look 26: + rocks and weed
    }
    let n = 0;
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || m.isShaderMaterial || m.userData.__envUw) continue;
        m.userData.__envUw = true;
        const prev = m.onBeforeCompile;
        const prevKey = m.customProgramCacheKey;
        m.onBeforeCompile = (shader, r) => {
          if (prev) prev.call(m, shader, r);
          if (!shader.fragmentShader.includes('#include <tonemapping_fragment>')) return;
          Object.assign(shader.uniforms, uwU, preU);
          shader.vertexShader = 'varying vec3 vUwWorld;\n' + shader.vertexShader.replace('#include <project_vertex>',
            `#include <project_vertex>
            {
              vec4 uwP = vec4(transformed, 1.0);
              #ifdef USE_INSTANCING
              uwP = instanceMatrix * uwP;
              #endif
              vUwWorld = (modelMatrix * uwP).xyz;
            }`);
          // look 05: nothing under the surface receives shadows (the foil shadows on the lake bed). The lights chunk
          // (shadows.js has already patched it) is inlined with receiveShadow gated by depth.
          if (shader.fragmentShader.includes('#include <lights_fragment_begin>')) {
            shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>',
              'bool uwRecv = receiveShadow && (uUwOn < 0.5 || vUwWorld.y > -uUwShadowD);\n'
              + THREE.ShaderChunk.lights_fragment_begin.replace(/\breceiveShadow\b/g, 'uwRecv'));
          }
          shader.fragmentShader = 'varying vec3 vUwWorld;\nuniform vec3 uUwColor;\nuniform vec3 uUwAbsorb;\nuniform float uUwScatter;\nuniform vec3 uUwAbsorbB;\nuniform float uUwScatterB;\nuniform float uUwShadowD;\nuniform float uUwOn;\nuniform float uUwTint;\n' + ENV_ACES
            + shader.fragmentShader.replace('#include <tonemapping_fragment>',
              `{
                vec3 uwTo = cameraPosition - vUwWorld;
                float uwLen = 0.0;
                if (cameraPosition.y >= 0.0) {
                  float dep = -vUwWorld.y;
                  if (dep > 0.0) uwLen = dep / max(uwTo.y / max(length(uwTo), 1e-4), 0.25);
                } else {
                  uwLen = length(uwTo);
                }
                uwLen *= uUwOn * uUwTint;   // look 11: off in the pre-pass when the water does the absorption
                bool uwAbove = cameraPosition.y >= 0.0;
                vec3 tr = exp(-uwLen * (uwAbove ? uUwAbsorb : uUwAbsorbB));
                float sc = 1.0 - exp(-uwLen * (uwAbove ? uUwScatter : uUwScatterB));
                gl_FragColor.rgb = gl_FragColor.rgb * tr + uUwColor * sc;
              }
              #ifndef TONE_MAPPING
              if (uEnvPrepass > 0.5) gl_FragColor.rgb = envACES(gl_FragColor.rgb);
              #endif
              #include <tonemapping_fragment>`);
        };
        m.customProgramCacheKey = () => (prevKey ? prevKey.call(m) : '') + '|envUw';
        m.needsUpdate = true;
        n++;
      }
    });
    return n;
  }

  // ---- helpers for per-frame boat geometry ----------------------------------------------------
  const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _e = new THREE.Euler();
  const fwd = v3(), stb = v3(), loc = v3(), tmp = v3(), boatPos = v3(), boatVel = v3(), buf2 = new THREE.Vector2();
  const rand = Math.random;
  function emitN(key, rate, dt) {
    const acc = (st.accum.get(key) || 0) + rate * dt;
    const n = Math.floor(acc);
    st.accum.set(key, acc - n);
    return Math.min(n, 200);
  }

  const stats = { spraySlots: MAX_SPRAY, collars: 0, wake: null, contacts: 0, underwater: false, bakes: 0 };

  // ---- update ---------------------------------------------------------------------------------
  function update(S, camera) {
    S = S || {};
    copyNav();
    const t = Number.isFinite(S.t) ? S.t : st.t + (Number.isFinite(S.dt) ? S.dt : 1 / 60);
    const dt = clamp(Number.isFinite(S.dt) ? S.dt : (st.lastT == null ? 1 / 60 : t - st.lastT), 0, 0.1);
    if (st.lastT != null && t < st.lastT - 1e-6) {        // sim time reset: drop transient effects
      clearSpray(); foam.clear(); fine.clear(); st.accum.clear(); wake.clear(); st.hullDry[0] = st.hullDry[1] = 0;
    }
    st.lastT = t; st.t = t;
    U.uTime.value = t;

    // camera
    if (camera) {
      camera.updateMatrixWorld?.();
      camera.getWorldPosition ? camera.getWorldPosition(st.camPos) : st.camPos.copy(camera.position);
      if (camera.getWorldDirection) camera.getWorldDirection(st.camFwd);
    }
    const cam = st.camPos;

    // wind -> waves, glitter roughness, noise
    const tws = Number.isFinite(S.wind?.tws) ? S.wind.tws : 14 * KT;
    { // look 27: the water reads the sim's true wind (m/s → knots), read-only; ripples scroll at mix(0.45, 1.35, windFactor)
      const kt = tws / KT, wf = clamp((kt - 4) / 16, 0, 1);
      waterU.uWindSpeed.value = kt;
      st.rippleT = (st.rippleT || 0) + dt * (0.45 + 0.9 * wf);
      waterU.uRippleTime.value = st.rippleT;
    }
    st.windU = tws;
    const td = S.wind?.trueDir;
    const travel = td && (td.x || td.z) ? Math.atan2(td.z, td.x) : waves.base;
    if (ownWaves) waves.update(dt, tws, travel);
    st.waveBase = waves.base;
    waterU.uWindDir.value.set(Math.cos(st.waveBase), Math.sin(st.waveBase));
    const target = clamp(Math.pow(tws / (14 * KT), 1.5), 0.15, 2.0);
    if (!st.waveScaleInit) { st.waveScale = target; st.waveScaleInit = true; }
    st.waveScale += (target - st.waveScale) * (1 - Math.exp(-dt / 2.5));
    const chop = waves.mix;
    const crest = applyWaves();
    applyMicro(st.waveScale * (1 + 0.8 * chop));
    waterU.uCrest.value = Math.max(0.02, crest * 0.95);
    waterU.uBaseVar.value = (0.004 + 0.0012 * tws) * (1 + 0.6 * chop);
    const na = clamp(Math.sqrt(tws / (14 * KT)), 0.35, 1.5);
    waterU.uNoiseAmp.value = na;
    waterU.uNoiseVar.value = 0.011 * na * na;
    { const dg = LOOK.waterChop?.detailGain ?? 1; waterU.uDetailAmp.value.set(0.045 * dg * na * (1 + 0.4 * chop), 0.04 * dg * na * (1 + 0.6 * chop)); }   // look 16: x detailGain   // [water] day ripples
    if (LOW) waterU.uDetailAmp.value.x = Math.hypot(waterU.uDetailAmp.value.x, waterU.uDetailAmp.value.y);   // one layer on low
    // whitecaps: a strong breeze, or the odd breaking crest in the 10-15 kt chop
    waterU.uWhitecap.value = Math.max(0.55 * smooth(15 * KT, 21 * KT, tws), 0.4 * chop * smooth(8 * KT, 14 * KT, tws));

    // underwater?
    const under = cam.y < waterHeightAt(cam.x, cam.z, t) - 0.01;
    if (under !== st.under) {
      st.under = under;
      scene.fog = under ? fogUnder : aboveFog();
      uwExposure = null;
      if (st.atm) {   // [water] from below, env's dome paints the underwater colour; above, the atmosphere's sky
        sky.visible = !atmDay() || under;
        if (typeof st.atm.setVisible === 'function') st.atm.setVisible(atmDay() && !under);
      }
    }
    stats.underwater = under;
    waterU.uCamUnder.value = under ? 1 : 0;
    skyMat.uniforms.uUnder.value = under ? 1 : 0;
    objects.stars.visible = !under && st.day < 0.5;
    spray.visible = wakes.visible = collars.visible = patch.visible = !under;
    backdropMat.color.copy(under ? linColor(PAL.under) : deepLin);
    refreshUwColor();

    // moon (by day with an atmosphere: its sun, lights, PMREM and fog)
    if (atmDay()) {
      syncAtm();
      if (camera && typeof st.atm.update === 'function') st.atm.update(camera);
    } else {
      if (st.moonMode === 'camera') {
        const fAz = Math.atan2(st.camFwd.z, st.camFwd.x);
        const tgt = fAz + st.moonOffset;
        if (!st.moonInit) { st.moonAz = tgt; st.moonInit = true; st.bakedAz = null; }
        let d = tgt - st.moonAz; d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) > 50 * D2R) st.moonTracking = true;
        if (st.moonTracking) {
          st.moonAz += d * (1 - Math.exp(-dt / 2.5));
          if (Math.abs(d) < 6 * D2R) st.moonTracking = false;
        }
      }
      computeMoonDir();
      // [water] env's own PMREM only once it is used: at night, or by day if no atmosphere arrives
      const wantBake = !st.day || (st.dayNoAtm = (st.dayNoAtm || 0) + 1) > 240;
      if (wantBake && (st.bakedAz == null || (Math.abs(Math.atan2(Math.sin(st.moonAz - st.bakedAz), Math.cos(st.moonAz - st.bakedAz))) > 12 * D2R
        && st.t - st.lastBake > 1.5) || st.t < st.lastBake)) {
        bakeEnv();
        if (st.bakedAz != null) stats.bakes++;
        if (!canPMREM) st.bakedAz = st.moonAz;
      }
    }
    updateShore();

    // sky / stars / backdrop / water follow the camera
    sky.position.copy(cam);
    objects.stars.position.copy(cam);
    backdrop.position.set(cam.x, Math.min(-6, cam.y - 6), cam.z);
    waterU.uGridOffset.value.set(Math.round(cam.x / GRID_H0) * GRID_H0, Math.round(cam.z / GRID_H0) * GRID_H0);
    const pr = renderer?.getPixelRatio ? renderer.getPixelRatio() : 1;
    objects.stars.material.uniforms.uPixelRatio.value = pr;
    let bufH = 1080;
    if (renderer?.getDrawingBufferSize) { renderer.getDrawingBufferSize(buf2); if (buf2.y > 0) bufH = buf2.y; }
    else if (renderer?.domElement?.height) bufH = renderer.domElement.height;
    sprayU.uScale.value = bufH * 0.5;
    sprayU.uBuf.value.set(renderer?.getDrawingBufferSize ? buf2.x || 1920 : 1920, bufH);

    // boat frame
    if (S.position) boatPos.copy(S.position);
    if (S.quaternion) _q.copy(S.quaternion);
    else _q.setFromEuler(_e.set(S.roll || 0, S.heading || 0, S.pitch || 0, 'YZX'));
    _qi.copy(_q).invert();
    fwd.set(1, 0, 0).applyQuaternion(_q); fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(1, 0, 0);
    fwd.normalize();
    stb.set(-fwd.z, 0, fwd.x);
    if (S.velocity) boatVel.copy(S.velocity); else boatVel.copy(fwd).multiplyScalar(S.speed || 0);
    const speed = Number.isFinite(S.speed) ? Math.abs(S.speed) : Math.hypot(boatVel.x, boatVel.z);
    const flight = clamp(Number.isFinite(S.flight) ? S.flight : 0, 0, 1);
    const ride = Number.isFinite(S.ride) ? S.ride : -0.1;

    // light follows the boat
    moon.target.position.copy(boatPos);
    moon.position.copy(boatPos).addScaledVector(moonDir, 40);
    moon.target.updateMatrixWorld();

    // [water] the sun's shadow map on the near water (day, 'high'): live once three has rendered it
    {
      const map = moon.castShadow && st.day && !LOW && renderer?.shadowMap?.enabled !== false ? moon.shadow.map : null;
      if (map && map.texture) {
        waterU.uSunShadow.value = map.texture; waterU.uSunShadowM.value = moon.shadow.matrix;
        waterU.uSunShadowP.value.set(1, moon.shadow.bias, 1 / Math.max(map.width || moon.shadow.mapSize.x, 1), 0);
      } else { waterU.uSunShadowP.value.x = 0; waterU.uSunShadow.value = shoreDummy; }
    }
    // pass 5: the shoreline map (shadows.js, set by app.js via setWideShadow) on the near water, by day
    {
      const w = wideRef, map = w && st.day && !LOW ? w.map : null, m = map ? w.matrix : null;
      if (map && m) {
        waterU.uWideShadow.value = map; waterU.uWideShadowM.value = m;
        waterU.uWideShadowP.value.set(1, -Math.abs(w.bias || 0) * 2.0, 1 / Math.max(w.mapSize || 2048, 1), w.fade ?? 0.06);
      } else { waterU.uWideShadowP.value.x = 0; waterU.uWideShadow.value = shoreDummy; }
    }
    // clear zone, patch
    waterU.uBoatPos.value.set(boatPos.x, boatPos.z);
    waterU.uBoatFwd.value.set(fwd.x, fwd.z);
    const hor = Math.hypot(moonDir.x, moonDir.z) || 1;
    const shift = 0;   // look 04: contact patch sits right under the hulls (was pushed away from the light: a fake shadow)
    patchU.uPPos.value.set(boatPos.x - moonDir.x / hor * shift, boatPos.z - moonDir.z / hor * shift);
    patchU.uPFwd.value.set(fwd.x, fwd.z);
    // look 04: contact darkening, only while the hulls touch the water (gone once they lift clear)
    patchU.uPAlpha.value = LOOK.reflection.contactDark * (1 - 0.8 * flight) * Math.exp(-Math.max(ride, 0) * 3.0) * (S.capsized ? 0.5 : 1);
    patchU.uPBlur.value = 0.12 + 0.5 * Math.max(ride, 0);

    // classify piercings and hull contacts in the boat frame
    const pierce = [];
    for (const p of (S.piercings || [])) {
      if (!p || !p.pos) continue;
      loc.copy(p.pos).sub(boatPos).applyQuaternion(_qi);
      const side = loc.z >= 0 ? 'S' : 'P';
      const station = loc.x < -1.0 ? 'R' : 'M';
      pierce.push({ pos: p.pos, s: clamp(p.strength ?? 0.5, 0, 1), side, station, lz: Math.abs(loc.z) });
    }
    pierce.sort((a, b) => a.lz - b.lz);
    // keys follow where on the boat a piercing is, so they stay put when others come and go
    const used = new Set();
    for (const p of pierce) {
      let key = 'p' + p.side + p.station + Math.round(p.lz / 0.3);
      while (used.has(key)) key += '+';
      used.add(key); p.key = key;
    }

    const hulls = { P: { bow: null, stern: null }, S: { bow: null, stern: null } };
    for (const c of (S.hullContacts || [])) {
      if (!c || !c.pos || !(c.depth > 0.003)) continue;
      loc.copy(c.pos).sub(boatPos).applyQuaternion(_qi);
      const h = hulls[loc.z >= 0 ? 'S' : 'P'];
      const e = { pos: c.pos, depth: c.depth, lx: loc.x };
      if (!h.bow || e.lx > h.bow.lx) h.bow = e;
      if (!h.stern || e.lx < h.stern.lx) h.stern = e;
    }

    // contacts for the water-shader foam + collars
    const contactList = [];
    for (const p of pierce) contactList.push({ x: p.pos.x, z: p.pos.z, r: 0.35 + 0.45 * p.s, k: 0.55 * p.s, kind: 0, s: p.s });
    for (const sd of ['P', 'S']) {
      for (const e of [hulls[sd].bow, hulls[sd].stern]) {
        if (!e) continue;
        const k = clamp(e.depth * 5, 0, 1) * clamp(speed / 3, 0.15, 1);
        contactList.push({ x: e.pos.x, z: e.pos.z, r: 0.55 + e.depth * 2, k: 0.6 * k, kind: 1, s: k });
      }
      if (hulls[sd].bow === hulls[sd].stern && hulls[sd].bow) contactList.pop();
    }
    // ventilation flashes
    const vent = S.ventilating || [false, false];
    for (let i = 0; i < 2; i++) {
      const on = !!vent[i];
      const sideKey = i === 0 ? 'P' : 'S';
      if (on && !st.ventPrev[i]) {
        st.ventFlash[i] = 1;
        burst(sideKey, pierce, speed);
      }
      st.ventPrev[i] = on;
      st.ventFlash[i] = Math.max(0, st.ventFlash[i] - dt / 1.5);
      if (st.ventFlash[i] > 0) {
        const p = pierce.find((q) => q.side === sideKey && q.station === 'M');
        const pos = p ? p.pos : tmp.set(0.55, 0, sideKey === 'S' ? 0.8 : -0.8).applyQuaternion(_q).add(boatPos);
        contactList.push({ x: pos.x, z: pos.z, r: 0.6 + 1.2 * (1 - st.ventFlash[i]), k: st.ventFlash[i], kind: 0, s: st.ventFlash[i], vent: true });
      }
    }
    const useField = wake.supported;
    const shaderContacts = useField ? [] : contactList;
    for (let i = 0; i < NC; i++) {
      const c = shaderContacts[i];
      if (c) contacts[i].set(c.x, c.z, c.r, c.k); else contacts[i].set(0, 0, 1, 0);
    }
    stats.contacts = Math.min(NC, shaderContacts.length);

    // collars
    let nCol = 0;
    const vlen = Math.hypot(boatVel.x, boatVel.z);
    const vdx = vlen > 0.2 ? boatVel.x / vlen : fwd.x, vdz = vlen > 0.2 ? boatVel.z / vlen : fwd.z;
    for (const c of contactList) {
      if (nCol >= MAX_COLLARS) break;
      if (c.s <= 0.01) continue;
      if (useField && (c.kind !== 0 || c.vent)) continue;      // the field draws hull foam and vent bursts
      const R = c.kind === 0 ? 0.28 + 0.42 * c.s : 0.45 + 0.4 * c.s;
      const stretch = 1 + 1.4 * clamp(speed / 8, 0, 1);
      const ax = -vdx * R * stretch, az = -vdz * R * stretch;   // along (aft)
      const bx = -vdz * R, bz = vdx * R;                       // across
      // the strut sits 55% of the way from the quad's centre to its leading edge
      const back = useField ? 0.55 * R * stretch : R * 0.35 * (stretch - 1);
      const cx = c.x - vdx * back, cz = c.z - vdz * back;
      const y = waterHeightAt(cx, cz, t) + 0.03;
      const b = nCol * 12;
      // uv corners: (-1,-1) (1,-1) (1,1) (-1,1): u across, v along
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let k = 0; k < 4; k++) {
        const [u, v] = corners[k];
        collarPos[b + k * 3] = cx + bx * u + ax * v;
        collarPos[b + k * 3 + 1] = y;
        collarPos[b + k * 3 + 2] = cz + bz * u + az * v;
        const pp = nCol * 16 + k * 4;
        collarP[pp] = clamp(c.kind === 0 ? 0.35 + 0.65 * c.s : 0.6 * c.s, 0, 1);
        collarP[pp + 1] = (nCol * 0.37) % 1; collarP[pp + 2] = c.kind; collarP[pp + 3] = stretch;
      }
      nCol++;
    }
    collarGeo.setDrawRange(0, nCol * 6);
    collarPosAttr.needsUpdate = true; collarPAttr.needsUpdate = true;
    stats.collars = nCol;

    // wakes
    const FIELD_FOAM = 0.6;   // the field keeps the churn by the boat; wake.js draws the long foam trail
    wakeStats.field = useField;
    if (useField) {
      wakeSrcs.length = 0;
      const sp = clamp(speed / 4, 0, 1.2);
      for (let i = 0; i < pierce.length; i++) {
        const p = pierce[i];
        const rud = p.station === 'R';
        // foam and bubbles per metre travelled stay about the same at any speed
        wakeSrc(p.key, p.pos.x, p.pos.z, rud ? 0.13 : 0.17, (rud ? 15 : 24) * p.s * sp,
          FIELD_FOAM * (rud ? 9 : 22) * p.s * clamp(speed / 8.5, 0, 1.2), (rud ? 5 : 12) * p.s * clamp(speed / 8.5, 0, 1.2), 0.65);
      }
      const hc = S.hullContacts, nhc = hc ? hc.length : 0;
      for (let i = 0; i < nhc; i++) {
        const c = hc[i];
        if (!c || !c.pos || !(c.depth > 0.004)) continue;
        loc.copy(c.pos).sub(boatPos).applyQuaternion(_qi);
        const dep = clamp(c.depth * 4, 0, 1);
        const stern = loc.x < -1.0, bow = loc.x > 1.0;
        wakeSrc(wakeHullIds[i] || 'h' + (i + 1), c.pos.x, c.pos.z, 0.34, 16 * dep * clamp(speed / 3, 0.15, 1.2),
          FIELD_FOAM * (stern ? 14 : bow ? 7 : 2) * dep * clamp((speed - 0.6) / 6, 0, 1.2), (stern ? 8 : 2) * dep * clamp(speed / 6, 0, 1.2), 0.25);
      }
      for (let i = 0; i < 2; i++) {
        if (st.ventFlash[i] <= 0) continue;
        const sideKey = WAKE_SIDES[i];
        let p = null;
        for (let j = 0; j < pierce.length; j++) if (pierce[j].side === sideKey && pierce[j].station === 'M') { p = pierce[j]; break; }
        const pos = p ? p.pos : tmp.set(0.55, 0, sideKey === 'S' ? 0.8 : -0.8).applyQuaternion(_q).add(boatPos);
        const fl = st.ventFlash[i];
        wakeSrc(WAKE_VENT_ID[i], pos.x, pos.z, 0.35 + 0.5 * (1 - fl), 30 * fl, 30 * fl, 22 * fl, 0.2);
      }
      const back = wake.W * 0.25;
      wake.step(dt, boatPos.x - fwd.x * back, boatPos.z - fwd.z * back, wakeSrcs);
      wakeStats.sources = wakeSrcs.length;
    } else wakeStats.sources = 0;
    // long, soft foam trails (with or without the field): wet hull sterns and piercing struts
    const wetFade = 1 - flight;
    for (let i = 0; i < 2; i++) {
      const sd = WAKE_SIDES[i], h = hulls[sd];
      // a hull that has left the water (no contact deeper than 3 mm for 0.2 s) fades its trail out
      // over ~1 s, so the wide foam laid while skimming doesn't stay behind as a carpet after liftoff
      if (!h.stern) {
        st.hullDry[i] += dt;
        if (st.hullDry[i] >= 0.2 && st.hullDry[i] - dt < 0.2) foam.release(WAKE_HULL_KEY[sd], t, 0.8);
        continue;
      }
      st.hullDry[i] = 0;
      if (speed < 0.4) continue;
      const a = 0.8 * clamp(h.stern.depth * 5, 0, 1) * smooth(0.4, 4, speed) * (0.25 + 0.75 * wetFade);
      tmp.copy(h.stern.pos).addScaledVector(fwd, -0.12);
      foam.feed(WAKE_HULL_KEY[sd], 'hull', tmp.x, tmp.z, vdx, vdz, a, speed, t);
    }
    if (speed > 0.8) {
      for (let i = 0; i < pierce.length; i++) {
        const p = pierce[i];
        // look 06: flying, the strut lines are all the foam there is, thin and lighter (LOOK.foam.flyingScale)
        const a = (p.station === 'R' ? 0.4 : 0.65) * p.s * smooth(0.8, 5, speed) * (1 - (1 - LOOK.foam.flyingScale) * flight);
        foam.feed(p.key, 'strut', p.pos.x - vdx * 0.05, p.pos.z - vdz * 0.05, vdx, vdz, a, speed, t);
      }
    }
    foam.uniforms.uLightCol.value.copy(moon.color);
    if (td) foam.uniforms.uDrift.value.set(td.x * 0.015 * tws, td.z * 0.015 * tws);
    const fst = foam.build(t);
    wakeStats.trails = fst.trails; wakeStats.vertices = fst.vertices; wakeStats.indices = fst.indices;
    wakeStats.points = fst.points; wakeStats.maxVertices = fst.maxVertices; wakeStats.bytes = fst.bytes;
    stats.wake = wakeStats;

    // spray
    if (!under) {
      for (const p of pierce) {
        const rud = p.station === 'R';
        const n = emitN(p.key, (rud ? 60 : 150) * p.s * clamp((speed - 1.5) / 5, 0, 1.3), dt);
        for (let k = 0; k < n; k++) {
          const sgn = rand() < 0.5 ? -1 : 1;
          const mist = rand() < 0.12;
          // two thin sheets peel off the strut and fall back within a metre or two
          const lat = sgn * (0.35 + 1.5 * p.s * rand());
          const up = (mist ? 0.4 : 0.6) + (mist ? 1.0 : 2.0) * p.s * rand();
          const fw = 0.45 + 0.3 * rand();
          emitSpray(
            p.pos.x - fwd.x * 0.04 + (rand() - 0.5) * 0.04, Math.max(p.pos.y, 0) + 0.02, p.pos.z - fwd.z * 0.04 + (rand() - 0.5) * 0.04,
            stb.x * lat + boatVel.x * fw + (rand() - 0.5) * 0.15, up, stb.z * lat + boatVel.z * fw + (rand() - 0.5) * 0.15,
            mist ? 0.9 + 0.8 * rand() : 0.35 + 0.6 * rand(), mist ? 0.07 + 0.09 * rand() : 0.010 + 0.022 * rand());
        }
      }
      // pass 5: above ~12 kt, a fine backlit mist burst peels off each surface-piercing main foil
      const fast = smooth(6.17, 8.5, speed);
      if (fast > 0) for (const p of pierce) {
        if (p.station !== 'M') continue;
        const n = emitN(p.key + 'm', 70 * fast * (0.4 + 0.6 * p.s), dt);
        for (let k = 0; k < n; k++) {
          const sgn = rand() < 0.5 ? -1 : 1, lat = sgn * (0.5 + 1.0 * rand()), fw = 0.35 + 0.3 * rand();
          emitSpray(
            p.pos.x + (rand() - 0.5) * 0.06, Math.max(p.pos.y, 0) + 0.04, p.pos.z + (rand() - 0.5) * 0.06,
            stb.x * lat + boatVel.x * fw, 0.6 + 0.9 * rand(), stb.z * lat + boatVel.z * fw,
            0.8 + 0.6 * rand(), 0.06 + 0.1 * rand());
        }
      }
      if (speed > 2.5 && flight < 0.95) {
        for (const sd of ['P', 'S']) {
          const b = hulls[sd].bow;
          if (!b) continue;
          const rate = 90 * clamp((speed - 2.5) / 6, 0, 1) * clamp(b.depth * 8, 0, 1) * (1 - flight);
          const n = emitN('bow' + sd, rate, dt);
          const out = sd === 'S' ? 1 : -1;
          for (let k = 0; k < n; k++) {
            const sgn = rand() < 0.7 ? out : -out;
            const lat = sgn * (0.8 + 2.0 * rand());
            const fw = 0.45 + 0.35 * rand();
            emitSpray(
              b.pos.x + (rand() - 0.5) * 0.1, 0.03, b.pos.z + (rand() - 0.5) * 0.1,
              stb.x * lat + boatVel.x * fw, 1.0 + 2.5 * rand(), stb.z * lat + boatVel.z * fw,
              0.5 + 0.7 * rand(), 0.015 + 0.035 * rand());
          }
        }
      }
    }
    flushSpray();
    fineCtx.pierce = pierce; fineCtx.speed = speed; fineCtx.flight = flight; fineCtx.fwd = fwd; fineCtx.stb = stb;
    fineCtx.vel = boatVel; fineCtx.vent = st.ventFlash; fineCtx.under = under; fineCtx.lightCol = moon.color; fineCtx.bufH = bufH;
    fine.update(dt, t, fineCtx);
    stats.fineSpray = fine.stats();
  }

  function burst(sideKey, pierce, speed) {
    const p = pierce.find((q) => q.side === sideKey && q.station === 'M');
    const pos = p ? p.pos : tmp.set(0.55, 0, sideKey === 'S' ? 0.8 : -0.8).applyQuaternion(_q).add(boatPos);
    const px = pos.x, pz = pos.z;
    const out = sideKey === 'S' ? 1 : -1;
    const n = 300;
    for (let k = 0; k < n; k++) {
      const sgn = rand() < 0.7 ? out : -out;
      const lat = sgn * (1.0 + 5.0 * rand());
      const fw = 0.3 + 0.4 * rand();
      emitSpray(
        px + (rand() - 0.5) * 0.2, 0.03, pz + (rand() - 0.5) * 0.2,
        stb.x * lat + boatVel.x * fw, 2.0 + 5.0 * rand() * (0.6 + 0.4 * clamp(speed / 8, 0, 1)), stb.z * lat + boatVel.z * fw,
        0.9 + 1.0 * rand(), rand() < 0.15 ? 0.08 + 0.1 * rand() : 0.015 + 0.04 * rand());
    }
  }

  // ---- day / night ----------------------------------------------------------------------------
  function setTimeOfDay(mode) {
    const day = mode === 'day' ? 1 : 0;
    st.day = day;
    const L = day ? LOOKS.day : LOOKS.night;
    setPal(L);
    // night water: the near-body (depthWater) optics switch to the moonlit values (LOOK.depthWater.night), so the
    // near and far bodies agree at night. The far-body optics mix by uDay in the shader (woScatter / woBody).
    {
      const D = LOOK.depthWater, DN = day ? D : (D.night || D), tm = DN.tintMul ?? D.tintMul ?? [1, 1, 1];
      const tintN = (u, hex) => { const c = new THREE.Color(hex); u.value.set(c.r * tm[0], c.g * tm[1], c.b * tm[2]); };
      waterU.uAbsorption.value.set(...(DN.absorption ?? D.absorption));
      tintN(waterU.uShallowTint, DN.shallowTint ?? D.shallowTint ?? 0x2ec4b6);
      tintN(waterU.uMidTealColor, DN.midTeal ?? D.midTeal ?? 0x0c8c8e);
      waterU.uDeepEdgeColor.value.set(DN.deepEdge ?? D.deepEdge ?? 0x03243b);
    }
    U.uDay.value = day;
    U.uHaloR.value = L.haloR;
    skyMat.uniforms.uMoonR.value = envSkyMat.uniforms.uMoonR.value = L.discR;
    envSkyMat.uniforms.uMoonBoost.value = opts.envMoonBoost ?? L.bakeBoost;
    waterU.uGlintGain.value = opts.glintGain ?? L.glint;
    waterU.uSparkle.value = L.sparkle;
    waterU.uSssGain.value = opts.sssGain ?? L.sssGain;
    waterU.uBodyLight.value = L.bodyLight;
    moon.color.setHex(L.light); moon.intensity = opts.moonIntensity ?? L.lightI;
    moon.name = day ? 'env.sunLight' : 'env.moonLight';
    hemi.color.setHex(L.hemiSky); hemi.groundColor.setHex(L.hemiGround); hemi.intensity = opts.hemiIntensity ?? L.hemiI;
    st.moonAz = day ? st.dayAz : st.nightAz; st.moonEl = day ? st.dayEl : st.nightEl; st.moonInit = true;
    computeMoonDir();
    deepLin.copy(linColor(rampSRGB(0.26)));
    fogAbove.color.copy(linColor(PAL.skyHor));
    fogAbove.near = L.fogNear; fogAbove.far = L.fogFar;   // pass 3: a softer, nearer night horizon fog
    fogUnder.color.copy(linColor(PAL.under));
    backdropMat.color.copy(st.under ? linColor(PAL.under) : deepLin);
    objects.stars.visible = !st.under && !day;
    uwExposure = null; refreshUwColor();
    st.bakedAz = null;               // re-bake the environment map on the next update
    applyAtmMode();                  // [water] the atmosphere's sky, light rig and fog by day, if set
    return day ? 'day' : 'night';
  }
  // Skyline: elevation (deg) of the far shore for 720 azimuth bins, az = atan2(z, x) from -pi.
  // The sky dome hides its own hills when real terrain is drawn (skyHasTerrain), but the water
  // keeps reflecting the measured skyline.
  function setHorizon(deg, o = {}) {
    if (deg && deg.length === 720) {
      for (let i = 0; i < 720; i++) {
        const v = Math.round(clamp(deg[i] / 12, 0, 1) * 255);
        horizonData[i * 4] = horizonData[i * 4 + 1] = horizonData[i * 4 + 2] = v; horizonData[i * 4 + 3] = 255;
        // [water] G: skyline with the shore forest's canopy (day water reflection only; night reads R)
        if (deg.canopy && deg.canopy.length === 720) horizonData[i * 4 + 1] = Math.max(v, Math.round(clamp(deg.canopy[i] / 12, 0, 1) * 255));
      }
      horizonTex.needsUpdate = true;
      ridgeRefl = 2; ridgeSky = o.skyHasTerrain ? 0 : 2;
    } else { ridgeRefl = ridgeSky = 1; }
    skyMat.uniforms.uRidge.value = ridgeSky;
    envSkyMat.uniforms.uRidge.value = ridgeRefl;
    waterU.uRidge.value = ridgeRefl;
    st.bakedAz = null;
  }
  // build a skyline from a height function h(x, z) (metres above the lake, or <= 0 / null on water).
  // [water] The result also carries .canopy: the same skyline with o.canopy metres of forest on land
  // higher than o.canopyMinH within o.canopyRange (default 16 m, 1.5 m, 4 km), for the day reflections.
  function horizonFromHeights(heightAt, cx = 0, cz = 0, eye = 1.6, o = {}) {
    const out = new Float32Array(720), can = new Float32Array(720);
    const CAN = o.canopy ?? 16, CAN_H = o.canopyMinH ?? 1.5, CAN_R = o.canopyRange ?? 4000;
    const NS = 360, D0 = 60, D1 = 28000, R = 6371000 * 0.7 /* world.js WORLD_SCALE: terrain curvature uses R·0.7 */, K = 0.87;
    for (let i = 0; i < 720; i++) {
      const az = -Math.PI + (i + 0.5) * (2 * Math.PI / 720);
      const ca = Math.cos(az), sa = Math.sin(az);
      let best = -1, bestC = -1;
      for (let j = 0; j < NS; j++) {
        const d = D0 * Math.pow(D1 / D0, j / (NS - 1));
        const h = heightAt(cx + ca * d, cz + sa * d);
        if (!(h > 0)) continue;
        const drop = eye + d * d * K / (2 * R);
        const e = Math.atan2(h - drop, d) / D2R;
        if (e > best) best = e;
        const ec = h > CAN_H && d < CAN_R ? Math.atan2(h + CAN - drop, d) / D2R : e;
        if (ec > bestC) bestC = ec;
      }
      out[i] = Math.max(0, best);
      can[i] = Math.max(out[i], bestC);
    }
    out.canopy = can;
    return out;
  }

  function setMoon(o = {}) {
    if (o.mode) st.moonMode = o.mode;
    if (Number.isFinite(o.azimuth)) { st.moonAz = o.azimuth; st.moonInit = true; if (st.day) st.dayAz = o.azimuth; else st.nightAz = o.azimuth; }
    if (Number.isFinite(o.elevation)) { st.moonEl = o.elevation; if (st.day) st.dayEl = o.elevation; else st.nightEl = o.elevation; }
    if (Number.isFinite(o.offset)) st.moonOffset = o.offset;
    computeMoonDir();
    st.bakedAz = null;
  }

  // look 39: ?waterdebug: B toggles the false-colour bed depth ↔ the bed with no water (ignored while typing in a field)
  const onDebugKey = (e) => {
    if (e.code !== 'KeyB' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
    waterU.uWaterDebug.value = waterU.uWaterDebug.value > 1.5 ? 1 : 2;
  };
  if (WATER_DEBUG && typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', onDebugKey);
  function dispose() {
    if (WATER_DEBUG && typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('keydown', onDebugKey);
    for (const o of Object.values(objects)) scene.remove(o);
    scene.remove(moon); scene.remove(moon.target); scene.remove(hemi);
    for (const d of disposables) d.dispose?.();
    wake.dispose();
    if (preRT) { preRT.dispose(); preRT.depthTexture?.dispose(); }
    if (envRT) envRT.dispose();
    if (pmrem) pmrem.dispose();
    if (st.farTex) st.farTex.dispose();   // [water] coarse shore far field
    if (scene.environment && envRT && scene.environment === envRT.texture) scene.environment = null;
    if (scene.fog === fogAbove || scene.fog === fogUnder || scene.fog === fogDay) scene.fog = null;
    if (st.atm && scene.environment && scene.environment === st.atm.envTexture) scene.environment = null;
  }

  // (no bake here: env's own sky is baked on first use, see update)

  hideInPre.push(water, patch, wakes, collars, spray);
  stats.wakeField = wake.supported ? { N: wake.N, W: wake.W } : false;
  stats.refraction = canRefr;
  stats.quality = LOW ? 'low' : 'high';

  // pass 3: shore light sources for the night water's stretched reflections, [{ x, z, y0, y1, hw, r, g, b }] in the
  // landmarks' local frame plus `shift` (the scenery slide); ≤ 24 are used
  // look 09: the boat's nav lights (boat.navU: { uNavP, uNavC }), copied into the water each frame
  let navSrc = null;
  function setNavLights(u) { navSrc = u && u.uNavP && u.uNavC ? u : null; }
  function copyNav() {
    if (!navSrc) return;
    for (let i = 0; i < 2; i++) { waterU.uNavP.value[i].copy(navSrc.uNavP.value[i]); waterU.uNavC.value[i].copy(navSrc.uNavC.value[i]); }
  }
  function setNightLights(list, shift = { x: 0, z: 0 }) {
    // perf audit: 'low' compiles NL_MAX 8, so it keeps the 8 nearest the boat (re-sorted on every scenery slide)
    const cap = LOW ? 8 : 24, sx = shift.x || 0, sz = shift.z || 0, bp = waterU.uBoatPos.value;
    let src = Array.isArray(list) ? list : [];
    if (src.length > cap) src = src.map((l) => [l, (l.x + sx - bp.x) ** 2 + (l.z + sz - bp.y) ** 2]).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
    const n = Math.min(src.length, cap);
    for (let i = 0; i < n; i++) {
      const l = src[i];
      waterU.uNLA.value[i].set(l.x + (shift.x || 0), l.z + (shift.z || 0), Math.max(l.hw || 1, 0.5), l.y0 ?? 0);
      waterU.uNLB.value[i].set(l.r ?? 1, l.g ?? 0.7, l.b ?? 0.4, l.y1 ?? (l.y0 ?? 0) + 3);
    }
    waterU.uNLCount.value = n;
    stats.nightLights = n;
    return n;
  }

  // ?lab=1 hot reload: re-read the LOOK-driven water uniforms after look.js was merged into the live LOOK
  function refreshLook() {
    const D = LOOK.depthWater, tm = D.tintMul ?? [1, 1, 1], tint = (u, hex) => { const c = new THREE.Color(hex); u.value.set(c.r * tm[0], c.g * tm[1], c.b * tm[2]); };
    waterU.uAbsorption.value.set(...D.absorption);
    tint(waterU.uShallowTint, D.shallowTint ?? 0x2ec4b6); tint(waterU.uMidTealColor, D.midTeal ?? 0x0c8c8e);
    waterU.uDeepEdgeColor.value.set(D.deepEdge ?? 0x03243b);
    waterU.uSSSColor.value.set(LOOK.water.crestSSS?.color ?? 0x19e0c8); waterU.uSSSIntensity.value = LOOK.water.crestSSS?.intensity ?? 0.6;
    const W = LOOK.water, R = LOOK.reflection, F = LOOK.foam;
    waterU.uLkWave.value.set(W.normalNear, W.normalFar, W.normalFloor, W.fineNear);
    waterU.uLkWave2.value.set(W.microScale, W.bigWaveScale, W.f0, W.skyTint);
    waterU.uLkGlit.value.set(W.glitterNear, W.glitterFar, W.shoreBand, W.glowVar);
    waterU.uLkShallow.value.set(W.shallow);
    waterU.uLkRefl.value.set(R.blurNear, R.blurFar, R.blurDist, R.distortionShore);
    waterU.uLkRefl2.value.set(R.fadeStart, R.fadeEnd, R.shadowSpecCut, R.contactDark);
    waterU.uLkRefl3.value.set(R.streak, R.shadowBody);
    waterU.uLkFoam.value.set(F.scale, F.soft, F.ageBreak, F.maxBright);
    waterU.uLkFoamCol.value.set(F.albedo);
  }

  return {
    refreshLook, waterMat,
    update, prepass, planarPass, setPlanar, setIBL, iblBackground, setNoReflect, NO_REFLECT_LAYER, get ibl() { return st.ibl; }, setWideShadow(w) { wideRef = w || null; }, get planarOn() { return planarOn; }, invalidatePlanarCache, waterHeightAt, lights, moonDir, setMoon, tintUnderwater, setUnderwaterTint, markRefractive, REFR_LAYER,
    setTimeOfDay, setHorizon, horizonFromHeights, waves, setAtmosphere, setShoreField, setDayHaze, setNightLights, setNavLights,
    get timeOfDay() { return st.day ? 'day' : 'night'; },
    isUnderwater: () => st.under, objects, stats, dispose,
  };
}
