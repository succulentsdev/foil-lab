// waterOptics.js — look 39 (Grant's water brief, Phase 1). No three.js import, so node tests can load it.
// One home for: the water colour presets (?water=reef | ?water=cda), every new water/bed tuning constant, the lake
// bathymetry (moved here from terrain.js, which re-exports it), and JS twins of the shader maths for the tests.
import { LOOK } from './look.js';

// look 40: ?water=lake (the default: Grant's art direction and the real Lake CdA aerials), ?water=reef (look 39's
// tropical-clear calibration) or ?water=cda (look 39's green-blue lake calibration). Any other ?water= value keeps the default.
const QS = (() => { try { const l = globalThis.location; return l ? `${l.search || ''}${l.hash || ''}` : ''; } catch (e) { return ''; } })();
export const WATER_PRESET = (/[?&#]water=(lake|reef|cda)\b/.exec(QS) || [0, 'lake'])[1];
export const WATER_DEBUG = /[?&#]waterdebug\b/.test(QS);
export const WATER_OPT = (() => { const m = /[?&#]waterOpt=([012])\b/.exec(QS); return m ? Number(m[1]) : 2; })();

// Per-channel optics, display-linear. Fitted (look 39) so the JS twin below meets the brief's calibration table within
// 10 % per channel (looking straight down, sun at 50°, over the mid-tan bed in CAL). The brief's starting values
// (reef σ 0.42/0.06/0.07, #1fb8ad, #0c5a60) could not reach its own 2 m colours over a tan bed: the shallows need the
// bed-lit glow term (in-scatter brighter over a sunlit floor, fading out by glowTo m).
const _FW_OPT = LOOK.firewatch;
const PRESETS = {
  // look 40 (default): clear golden sand in the first metre, saturated emerald-turquoise on the mid-shelf, rich sapphire-teal
  // offshore. Fitted the same way to its own table (tests/_water_optics.mjs, LAKE_TABLE), shallow glow held ≤ ×2 so the
  // shelf never goes pale cyan.
  lake: Object.freeze({
    sigma: _FW_OPT ? _FW_OPT.waterSigma : [0.35, 0.082, 0.35],
    scatter: _FW_OPT ? LOOK.depthWater.midTeal : 0x16948d,
    deep: _FW_OPT ? LOOK.depthWater.deepEdge : 0x0b4a7c,
    glow: 2.0,                      // in-scatter gain over a sunlit floor at 0 m
    glowTo: 8.9,                    // m: depth by which that gain has eased back to 1
    // bed clumps: olive, golden-amber, moss, russet-copper, and a rare muted rose (the references' warm reef accents)
    clumps: [0x5f6a2c, 0xb2862e, 0x4d6a33, 0x96532a, 0x9a5a6e],
    clumpRare: 0.08,                // share of clumps in the last two colours
  }),
  reef: Object.freeze({
    sigma: [0.47, 0.169, 0.252],    // Beer-Lambert extinction per metre, R G B
    scatter: 0x16948d,              // in-scatter colour of the water column (sRGB hex)
    deep: 0x0d5e64,                 // colour the column settles to in deep water (sRGB hex)
    glow: 4.08,                     // in-scatter gain over a sunlit floor at 0 m (bed-lit shallows)
    glowTo: 7.8,                    // m: depth by which that gain has eased back to 1
    // bed clump palette (sRGB hex): olive, mustard, moss, a little rust and magenta
    clumps: [0x6b6a2e, 0xb08c34, 0x55703a, 0x8c4a2c, 0x8a3c6e],
    clumpRare: 0.12,                // share of clumps in the last two (rare) colours
  }),
  cda: Object.freeze({
    sigma: [0.598, 0.164, 0.244],   // Beer-Lambert extinction per metre, R G B (dissolved organics take blue too)
    scatter: 0x167078,              // in-scatter colour (sRGB hex)
    deep: 0x0f526b,                 // deep colour (sRGB hex)
    glow: 5.33,                     // in-scatter gain over a sunlit floor at 0 m
    glowTo: 7.2,                    // m: depth by which that gain has eased back to 1
    clumps: [0x5f6130, 0x5c4630, 0x4b6436, 0x6a5a34, 0x46502c],   // olive, brown, moss only
    clumpRare: 0.0,                 // no rare colours in the lake preset
  }),
};

export const DAY_WATER_OPTICS = Object.freeze({
  presets: Object.freeze(PRESETS),
  preset: PRESETS[WATER_PRESET],     // the active one
  ior: 1.333,                        // water's refractive index (view and sun rays bend into the water)
  deepFrom: 6, deepTo: 30,           // m: in-scatter → deep colour over smoothstep(deepFrom, deepTo, depth)
  deepUnder: 0.25,                    // share of the deep colour mixed under the reflection far out (no grey deep water)
  deepUnderFrom: 80, deepUnderTo: 600, // m from the camera over which that deep tint comes in
  silverK: 0.35,                     // look 22's far grazing silver kept at this fraction (it greyed the deep water)
  // refraction (1.3)
  detailShare: 0.6,                  // refraction normal = macro wave normal + this share of the detail ripples
  warpK: 0.06,                       // bed hit shifted by detailNormal.xz × warpK × depth (cellophane wobble)
  warpMax: 0.35,                     // m: cap on that shift
  marchSteps: 5,                     // high tier: linear steps of the screen-space march along the refracted ray
  marchReach: 2.5,                   // the march covers this many × the flat-plane hit distance
  // depth blur of the bed (1.2, high tier: 4 rotated jittered taps)
  blurPerM: 0.02,                    // m of blur radius per metre of water path
  blurMaxPx: 6,                      // cap on the tap radius in screen pixels
  // caustics (fix list 1): thin curved filaments, two counter-drifting layers combined with min()
  cauScale: 2.6,                     // filaments per metre (≈ 0.25–0.5 m between lines)
  cauSpeed: 0.35,                    // m/s drift of each layer
  cauSharpNear: 9.0,                 // power on the line profile at the surface (thin, bright; look 40: 9, was 7)
  cauSharpDeep: 2.0,                 // ... and at fadeTo (wide, blurred)
  cauBright: 1.5,                    // light on a filament (× bed lighting)
  cauBase: 0.85,                     // light between filaments (keeps the mean ≈ 1: energy roughly conserved)
  cauFadeFrom: 0.8,                  // m: blur and dimming start
  cauFadeTo: 8.0,                    // m: caustics gone by this depth (look 46: was 6.5; soft/ghostly at 4m, gone by 8m)
  cauChroma: 0.015,                  // high tier: per-channel scale split (R −, B +)
  cauWarm: [1.0, 0.93, 0.78],        // look 40: warm sunlit tint on the filament light only (the base stays neutral)
  refrGrazing: [0.12, 0.35],         // look 40: refraction bends nothing below view y 0.12, fully from 0.35 (no horizontal bed streaks)
  refrMaxUV: 0.045,                  // look 40: cap on the refracted lookup's screen offset (uv)
  cauNear: 140,                      // m from the camera: caustics fade out by this distance
  // bed shadows (fix list 9): shadow filter radius grows with depth
  shadowSoftPerM: WATER_OPT >= 1 ? 0.45 : 0.9,               // extra shadow-map texels of filter radius per metre of depth
  shadowSoftMax: 8,                  // cap on that extra radius (texels): wider taps would ghost
  shadowSunShare: WATER_OPT >= 1 ? 0.90 : 0.85,              // the most of the bed's light a shadow can take (sky fill stays)
  // surface stripes (fix list 5): shading normals only, the physics' waves are untouched
  crestNoise: 0.45,                  // short-crested: each wave's slope varies ±this much along its crest
  crestLen: 2.2,                     // crest noise cell, in wavelengths along the crest
  longDamp: 0.3,                     // look 40 (0.55 in look 39): long components' share of the shading normal cut by up to this much
  longFrom: 5.0, longTo: 9.0,        // m: wavelengths over which that cut ramps in (the 6.5 m and 9 m waves)
  octave0Share: 0.6,                 // the 6.1 m gradient-noise normal octave kept at this weight
  // milkiness (fix list 4)
  sssFloor: 0.0,                     // crest SSS added without backlight (was 0.2 everywhere on the crests: milky)
  facetMax: 1.25,                    // cap on per-facet sun brightening (was 1.55)
  // foam sheet (fix list 7)
  foamSheet: 0.0,                    // solid fill where the wake foam is thick (was 1: a flat white sheet)
  foamFroth: 0.35,                   // soft aerated froth under the lace, × (was 1)
  foamMax: 0.75,                     // cap on wake-foam coverage
  // bed material (1.2), terrain.js lakebed shader
  rockShore: 0.55,                   // rock cover on rocky shores (beach mask 0)
  rockBeach: 0.22,                   // rock cover off sandy beaches
  rockBig: 4.5,                      // m: boulder / slab cell size (3–6 m)
  rockSmall: 1.05,                   // m: cobble cell size (0.6–1.5 m)
  rockHeight: 0.5,                   // m: dome height of a rock cell
  rockColours: [0x8d877b, 0x77736a, 0x9a9384, 0x6a665e, 0x857d70],   /* look 42: neutral grey-brown granite (was tan / ochre / slate / blue-grey / rust) */
  crack: 0.55,                       // darkening along the cell borders (cracks)
  clumpCover: 0.32,                  // share of the shelf under weed / algae clumps (25–40 %)
  clumpSize: 1.3,                    // m: clump noise cell (0.5–2 m patches)
  flecks: 0.22,                      // share of bright flecks in a clump
  siltPatch: 0.45,                   // darkening of the large dark patches on the deep (> 10 m) floor
  lodFine: [0.8, 4.0],               // m of water path: flecks, cracks and grain fade out over this range
  lodSmall: [3.0, 8.0],              // ... cobbles average out over this range
  lodBig: [10.0, 18.0],              // ... boulders flatten toward soft blobs over this range
  // bathymetry variation (1.1; the profile itself is look 37's shelf, kept at Grant's request)
  wander: 0.25,                      // ±share of depth, low-frequency (30–80 m cells): the drop-off edge wanders
  wanderCells: [80, 33],             // m: its two noise cells
  humps: 0.4,                        // m: shelf humps
  humpCells: [11, 5],                // m: their two noise cells
  // calibration (tests/_water_optics.mjs): the brief's mid-tan bed, lit by a 50° sun
  cal: Object.freeze({ bedAlbedo: 0xa89268, bedLight: 1.8, sunElevation: 50, tol: 0.10, tolAbs: 5 / 255 }),
  // debug
  debugDeepest: 30,                  // m: ?waterdebug false colour runs white (0 m) → dark blue (this depth)
});

// ---- night (moonlit) water optics: the same 3-zone Beer-Lambert structure as the day presets, lit by the moon ----
// Dimmer, cooler, bluer: red dies fastest under moonlight, green carries, blue runs deep. The bed-lit glow is small
// (the moon barely lights the floor) and the deep colour is dark navy. Same preset keys as the day set, selected
// by WATER_PRESET, so the night water matches whichever day preset is active. Only the light-dependent values are
// here; the structural constants (ior, deepFrom/To, detailShare, marchSteps, caustics, bed, bathymetry) are shared
// with DAY_WATER_OPTICS. env.js bakes both sets and mixes by uDay, so the day/night switch needs no recompile.
const NIGHT_PRESETS = {
  lake: Object.freeze({
    sigma: [0.50, 0.13, 0.28],      // Beer-Lambert extinction per metre, R G B (moonlit: red dies fast, blue deep)
    scatter: 0x0e3a44,               // dim steel-teal in-scatter of the water column (sRGB hex)
    deep: 0x04101f,                  // dark navy the column settles to offshore (sRGB hex)
    glow: 0.5,                       // in-scatter gain over a moonlit floor at 0 m (day: 2.0)
    glowTo: 8.9,                     // m: depth by which that gain has eased back to 1
    clumps: [0x2a2f1a, 0x3a2f1a, 0x25301e, 0x33281c, 0x2e2430],   // dark olive / brown bed clumps, barely lit
    clumpRare: 0.08,
  }),
  reef: Object.freeze({
    sigma: [0.58, 0.20, 0.32],
    scatter: 0x0e3a44,
    deep: 0x051820,
    glow: 0.6,
    glowTo: 7.8,
    clumps: [0x2a2f1a, 0x3a2f1a, 0x25301e, 0x33281c, 0x2e2430],
    clumpRare: 0.12,
  }),
  cda: Object.freeze({
    sigma: [0.65, 0.20, 0.32],
    scatter: 0x0e3238,
    deep: 0x051420,
    glow: 0.6,
    glowTo: 7.2,
    clumps: [0x2a2f1a, 0x3a2f1a, 0x25301e, 0x33281c, 0x2e2430],
    clumpRare: 0.0,
  }),
};

export const NIGHT_WATER_OPTICS = Object.freeze({
  presets: Object.freeze(NIGHT_PRESETS),
  preset: NIGHT_PRESETS[WATER_PRESET],   // the active one, matching the day preset key
});

// ---- small helpers -----------------------------------------------------------------------------------------------
export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const linearToSrgb = (c) => { c = Math.min(Math.max(c, 0), 1); return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; };
export const hexToLinear = (h) => [srgbToLinear(((h >> 16) & 255) / 255), srgbToLinear(((h >> 8) & 255) / 255), srgbToLinear((h & 255) / 255)];
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

// ---- water colour (JS twin of env.js woBody) ------------------------------------------------------------------------
// col = bed · Tb + scatter(d) · lit · (1 − Tv), Tv = e^(−σ·Lv), Tb = e^(−σ·(Lv + Ls)), Ls = depth / sunRefr.y.
// scatter(d): the preset's colour × the bed-lit glow (glow at 0 m → 1 by glowTo), settling to the deep colour over
// smoothstep(deepFrom, deepTo, d). bed = lit bed radiance (display-linear); Lv = the view ray's path in the water.
export function sunRefractedY(sunElevationDeg, ior = DAY_WATER_OPTICS.ior) {
  const c = Math.cos(sunElevationDeg * Math.PI / 180);
  return Math.sqrt(Math.max(1 - (c * c) / (ior * ior), 0.05));
}
export function scatterAt(d, P = DAY_WATER_OPTICS.preset, O = DAY_WATER_OPTICS) {
  const S = hexToLinear(P.scatter), D = hexToLinear(P.deep);
  const k = 1 + (P.glow - 1) * (1 - smooth(0, P.glowTo, d)), w = smooth(O.deepFrom, O.deepTo, d);
  return S.map((s, i) => s * k + (D[i] - s * k) * w);
}
// lit: the shader's woLit(), 0.65 + 0.35·max(sun y, 0.15): the column's in-scatter follows the sun's height
export const scatterLight = (sunElevationDeg) => 0.65 + 0.35 * Math.max(Math.sin(sunElevationDeg * Math.PI / 180), 0.15);
export function waterColorJS(depth, { preset = WATER_PRESET, bed = null, Lv = depth, sunElevation = DAY_WATER_OPTICS.cal.sunElevation } = {}) {
  const O = DAY_WATER_OPTICS, P = O.presets[preset], C = O.cal;
  const B = bed || hexToLinear(C.bedAlbedo).map((v) => v * C.bedLight);
  const sy = sunRefractedY(sunElevation), sc = scatterAt(depth, P, O), lit = scatterLight(sunElevation);
  return P.sigma.map((s, i) => B[i] * Math.exp(-s * (Lv + depth / sy)) + sc[i] * lit * (1 - Math.exp(-s * Lv)));
}

// ---- bathymetry (moved from terrain.js in look 39; terrain.js re-exports both) --------------------------------------------
// look 37 (Grant: no curved shelf seam): one curve p = channel·(d / powReach)^powExp (0.38 m at 20 m, 1.4 m at 40 m,
// 2.9 m at 60 m, 5.5 m at 85 m, 10.4 m at 120 m), landed on the channel by a soft minimum
// min_k(p, channel) = m − k·ln(1 + e^(−|p − channel|/k)). Smooth everywhere past the waterline. env.js BATHY_GLSL is the
// same curve (shore distance only: the water's far estimate; near the camera the water measures the drawn bed).
export function bathyCurve(d, B = LOOK.lakebed.bathy) {
  // look 46: 3-zone shelf — beach(0→beach.at), flat-ish corridor(beach.at→shelf.at), deep(shelf.at→channelAt)
  if (B.beach && B.shelf) {
    d = Math.max(d, 0);
    if (d <= B.beach.at) { const u = d / B.beach.at; return B.beach.depth * u * u * (3 - 2 * u); }
    if (d <= B.shelf.at) { const u = (d - B.beach.at) / (B.shelf.at - B.beach.at); return B.beach.depth + (B.shelf.depth - B.beach.depth) * u * u * (3 - 2 * u); }
    const L = (B.channelAt || 260) - B.shelf.at, s = Math.min((d - B.shelf.at) / L, 1);
    return B.shelf.depth + (B.channel - B.shelf.depth) * s * s * (3 - 2 * s);
  }
  if (B.powReach > 0) {
    // C2 quintic: 0 m at shore, exactly channel at powReach m, zero slope and zero curvature at both ends
    const t = Math.min(Math.max(d, 0) / B.powReach, 1);
    return B.channel * t * t * t * (10 - 15 * t + 6 * t * t);
  }
  if (B.shelfAt > 0) {
    if (d <= B.shelfAt) { const u = Math.max(d, 0) / B.shelfAt; return B.shelfTo * (0.4 * u + 0.6 * u * u); }
    const L = B.deepReach || 120, s = Math.min((d - B.shelfAt) / L, 1), m0 = B.shelfTo * 1.6 / B.shelfAt * L;
    const s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * B.shelfTo + (s3 - 2 * s2 + s) * m0 + (3 * s2 - 2 * s3) * B.channel;
  }
  const t = Math.min(Math.max(d, 0) / B.reach, 1);
  return B.channel * (0.25 * (1 - (1 - t) * (1 - t)) + 0.75 * t * t * (3 - 2 * t));
}
// Depth (m, positive down) at d m from shore, world x, z. On top of the curve: look 35's fine undulation, look 37's broad
// ±lowNoise relief, and (look 39) the brief's ±wander share of depth on 30–80 m cells (the drop-off edge wanders) and
// ±humps m on 4–12 m cells over the shelf. All eased in from the waterline so the shoreline itself does not move.
export function bathyDepth(d, x = 0, z = 0) {
  const B = LOOK.lakebed.bathy, O = DAY_WATER_OPTICS;
  if (!(d > 0)) return 0;
  if (B.reach > 0) {
    const base = bathyCurve(d, B);
    const und = B.undulate * (vnoise(x / 18 - 7.1, z / 18 + 2.9) - 0.5) * 2 * Math.min(d / 12, 1) * (1 - Math.min(Math.max((d - 60) / 120, 0), 1));
    let low = 0;
    if (B.lowNoise > 0) {
      const S = B.lowNoiseScale || 90, e = Math.min(d / 30, 1);
      const n = 0.65 * vnoise(x / S + 11.3, z / S - 4.7) + 0.35 * vnoise(x / (S * 0.43) - 2.6, z / (S * 0.43) + 8.1);
      low = B.lowNoise * (n - 0.5) * 2 * e * e * (3 - 2 * e);
    }
    let var39 = 0;
    if (O.wander > 0 || O.humps > 0) {   // look 39
      const [w0, w1] = O.wanderCells, [h0, h1] = O.humpCells;
      const nw = 0.6 * vnoise(x / w0 + 21.7, z / w0 - 13.1) + 0.4 * vnoise(x / w1 - 5.3, z / w1 + 17.9);
      const nh = 0.6 * vnoise(x / h0 + 3.9, z / h0 + 30.2) + 0.4 * vnoise(x / h1 - 19.4, z / h1 - 2.2);
      var39 = O.wander * (nw - 0.5) * 2 * base * smooth(5, 25, d)
            + O.humps * (nh - 0.5) * 2 * smooth(0.3, 1.5, base) * (1 - smooth(60, 120, d));
    }
    return Math.max(0.02, base + und + low + var39);
  }
  const K = B.smooth === false ? 0 : -B.shelfWidth / Math.log(1 - B.shelfDepth / B.channel);
  const shelf = K > 0 ? B.channel * (1 - Math.exp(-d / K)) : B.shelfDepth * Math.min(d / B.shelfWidth, 1);
  const slope = K > 0 ? 0 : (B.channel - B.shelfDepth) * Math.min(Math.max((d - B.shelfWidth) / (B.channelAt - B.shelfWidth), 0), 1);
  const bar = B.bar * Math.exp(-(((d - B.barAt) / B.barWidth) ** 2)) * (0.6 + 0.8 * vnoise(x / 60 + 3.3, z / 60 - 1.1));
  const und = B.undulate * (vnoise(x / 18 - 7.1, z / 18 + 2.9) - 0.5) * 2 * Math.min(d / 12, 1) * (1 - Math.min(Math.max((d - 60) / 120, 0), 1));
  return Math.max(0.02, shelf + slope - bar + und);
}
// brief name for the same thing (exported for tests and the debug view)
export const bedDepth = bathyDepth;
// value noise 0..1 (bit-identical to terrain.js's, which the bed mesh and kelp placement have always used)
function hash2(ix, iz) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

// GLSL helpers for the shaders that inline these constants
export const glslVec3 = (hex) => 'vec3(' + hexToLinear(hex).map((v) => v.toFixed(6)).join(', ') + ')';
export const glslF = (x, n = 4) => (+x).toFixed(n);
