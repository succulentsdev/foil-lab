// atmosphere.js — daytime sky for the Lake Coeur d'Alene scene (owner: sky helper, passes 3–4).
//
// A three.js `Sky` (Preetham) dome for a clear North Idaho summer afternoon with a soft procedural
// fair-weather cumulus layer, a PMREM environment baked from the same sky (clouds included), and
// CPU-evaluated colours (horizon / zenith / fog) so the FogExp2 tint, the water and the hemisphere light
// all agree with what the dome actually shows.
//
// Colour conventions (all THREE.Color values here are LINEAR sRGB, as three stores them):
//  * horizonColor / zenithColor / fogColor are DISPLAY-REFERRED: the sky radiance run through three's
//    ACESFilmic at rig.exposure, then expressed in linear. That is what three's fog needs: in r160
//    <fog_fragment> runs AFTER <tonemapping_fragment> and <colorspace_fragment>, so FogExp2 mixes
//    fog.color straight into the displayed pixel — distant terrain then fades into exactly the colour of
//    the sky behind it. The same values suit un-tone-mapped (toneMapped: false) water shaders.
//    (post.js keeps this true: the scene is still tone-mapped by the materials, see there.)
//  * horizonRadiance / zenithRadiance are the raw (pre-tone-map) sky values, i.e. what the PMREM
//    envTexture holds and what tone-mapped materials see.
//
// Pass 4 look changes (see the report): sun 35°, exposure 1.0 with the sky gain / sun / hemi re-scaled
// to it; a much stronger sun relative to the sky fill (the pass-3 rig lit the ground about as much from
// the PMREM sky as from the sun, which is what read as "overcast"); a gradient "lift" so the deep blue
// starts ~10° above the skyline instead of near the zenith; clouds.
//
// Pass 5 (sky helper; `rig` values belong to the light helper): soft multi-octave fBM cumulus with no
// cut-out (Beer-law opacity), a domain warp on 'high', directional shading from the fbm's analytic
// gradient (warm-white sun-facing rims, blue-grey self-shadowed bases, lit tops on distant flanks), a
// deeper cobalt zenith and a warm, milky horizon-scattering band (atmHaze) that the fog colour follows.
// Per sky pixel: 'high' 10 value-noise lookups (2 warp + 5 + 3 sun sample), 'low' 3 — as in pass 4.
//
// Sunset pass (owner's spec): sun at 14° (start of sunset), a stylised gradient laid over the Preetham dome
// (atmStylize: warm apricot/peach horizon, apricot toward the sun → soft lavender mid-sky → deep twilight-blue
// zenith; the stop colours are given as displayed sRGB and inverted through ACES at the rig exposure, so the dome
// shows them), cloud tops tinted gold-peach and bases cool slate-blue, a warm apricot horizon haze that the FogExp2
// colour follows, and a #ffb870 amber sun (sunColor is now the colour AT the default elevation).
//
// Frames: world +y up; compass bearings go through world.js bearingToDir. sunDir points TOWARD the sun.
// The dome renders on layer 1 (the far pass) only; the env bake uses its own scene on layer 0.
// Works in node without WebGL: bakeEnvironment() then returns null.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { bearingToDir } from './world.js';
import { LOOK } from './look.js';
import { toneMap, invertToneMap, tmKind } from './tonemap.js';
// look 23: LOOK.daylight.sunsetSky = the look 15–17 calm sunset sky (sun, sky stops, clouds, haze) as the fallback until a
// skybox lands; only the HDRI hook (DL.hdr) is kept from the daylight block
const DL = LOOK.daylight?.sunsetSky ? { hdr: LOOK.daylight.hdr, elevation: LOOK.daylight.sunsetSun?.elevation, sun: LOOK.daylight.sunsetSun?.color } : (LOOK.daylight || {});   // look 25: + golden-hour sun
const FW = LOOK.firewatch || null;
const DAY_TM = tmKind(LOOK.toneMapping);   // look 18: the day tone mapper (AgX) for every display-referred colour here

const FAR_LAYER = 1;
const DEG = Math.PI / 180;

// ---- look (tuned numerically with _sky_test.mjs / _sky_tune4.mjs; see the report) ---------------
// look 15 (LOOK.dayCalm): take a share of the sunset orange out of the daytime tint, toward a warm-white sun,
// a pale warm-gold skyline and a pale-blue upper sky (sRGB mix)
const CALM = LOOK.dayCalm?.amount ?? 0;
const calmHex = (h, t, k = CALM) => { const c = (x, s) => (x >> s) & 255, m = (s) => Math.round(c(h, s) + (c(t, s) - c(h, s)) * k); return (m(16) << 16) | (m(8) << 8) | m(0); };
const calmVec = (v, t, k = CALM) => v.map((x, i) => x + (t[i] - x) * k);
export const SKY_DEFAULTS = {
  elevation: DL.elevation ?? 14,   /* look 18: PNW afternoon (was 14) */          // deg — sunset pass: the start of a July sunset (~7:45 pm PDT at 47.7° N); was 35
  bearing: DL.bearing ?? 215,      // deg — SW
  turbidity: DL.turbidity ?? 2.6,   /* look 18 */         // sunset pass: a little more evening haze (was 1.9) for a warmer sun glow
  rayleigh: DL.rayleigh ?? 0.38,   /* look 33: 2.2 */         // below 1: a darker, deeper zenith (pass 5: 0.5 → 0.38, deeper cobalt)
  mieCoefficient: DL.mie ?? 0.0055,   /* look 18 */ // sunset pass: a broader warm glow round the low sun (was 0.0038)
  mieDirectionalG: DL.mieG ?? 0.82,
  chroma: 3.3,            // shader patch: chroma re-expansion (1 = stock Sky; pass 5: 2.7 → 3.3)
  chromaRamp: 0.3,        // sin(elevation) where the boost reaches full: the horizon keeps the stock pale tone
  hazeTint: DL.sky ? [1.0, 1.0, 1.02] : calmVec([1.14, 0.94, 0.78], [1.04, 1.0, 0.95]),   // look 15: 40 % calmer   // pass 4: redder skyline (was [1.1, 0.98, 0.86]) // shader patch: warm haze multiplier at the horizon (1,1,1 = none)
  hazeColor: DL.sky ? [0.82, 0.9, 1.0] : calmVec([1.0, 0.6, 0.38], [1.0, 0.86, 0.66]),   // look 15: toward warm gold   // pass 6b: peach skyline
  //   // pass 4: red-amber (was apricot [1.0, 0.62, 0.38]) // sunset pass: apricot horizon scattering (linear; only its chroma is used)
  hazeAmount: DL.sky ? 0.12 : 0.55 * (1 - CALM),   /* look 18: a little blue-white skyline haze */   // look 15: 40 % less (was 0.55)       // strength of that luminance-preserving shift at the skyline (0 = none)
  hazeHeight: 0.07,       // pass 5: its e-folding height in sin(elevation) (~4°)
  lift: 1.4,              // shader patch: optical-depth lift, y' = y(1 + lift(1-y)²) (0 = stock gradient;
                          // pass 5: 1.6 → 1.4, a slightly wider pale band over the ridges)
  skyGain: 0.5,           // shader patch: radiance scale of the whole sky (dome AND bake) at exposure 1.0
  exposure: LOOK.exposureDay,   // renderer.toneMappingExposure in day mode (look pass 02: from LOOK; was 1.01)
  fogDensity: LOOK.haze.densityDay,   // look pass 08 (was 8.0e-5)
  fogDensityWas: 8.0e-5,     // FogExp2 per world metre: T = exp(-(k d)^2) → 85 % @5 km, 53 % @10 km (sunset pass, was 6.5e-5)
  sunColor: DL.sun ?? calmHex(0xffa458, LOOK.dayCalm?.sun ?? 0xffa458),   /* look 18: #fff7e8 */   // look 15: 40 % toward #fff3df (was 0xffa458)
    // pass 4: deeper amber (was #ffb870)     // sunset pass: warm amber sun, exactly this colour at the default elevation (was #fff1d6 at 35°)
  sunIntensity: DL.sunIntensity ?? 4.25,   /* look 18: 3.8 */     // pass 2: 4.6 → 4.25, a cloud wisp half covers the disc (sunset pass: was 5.0)
  // look pass 02: hemisphere fill = the sky's zenith (lilac) over a dark lake teal, low: LOOK.hemi.day
  hemiSky: LOOK.hemi.day.sky,          // was #6d7699
  hemiGround: LOOK.hemi.day.ground,    // was #1d3446
  hemiIntensity: LOOK.hemi.day.intensity,   // was 0.28
  // sunset pass: stylised sky gradient (displayed sRGB; atmStylize). 'amount' blends it over the Preetham dome.
  style: {
    amount: FW ? FW.styleAmt : 0.86,
    horizonSun: DL.sky?.horizonSun ?? calmHex(0xf98a48, 0xf7d39a),   /* look 18 */   // look 15: toward warm gold
      // pass 6b: soft golden-orange glow (was burnt coral #ff7a3e)
    //   // pass 4: burnt coral-orange (was apricot #ffb27a) // apricot, toward the sun
    horizon: DL.sky?.horizon ?? calmHex(0xf2915a, 0xeedcc2),   /* look 18 */   // look 15: toward pale warm cream
      // pass 6b: peach (was deep amber #f08f52)
    //   // pass 4: deep amber (was peach #f3b89c)    // warm peach, away from the sun
    mid: DL.sky?.mid ?? calmHex(0xeb9c94, 0xbcd2ea),   /* look 18 */   // look 15: toward pale blue
      // pass 6b: gentle salmon-pink (pass 6 #e06a78 read magenta)
    zenith: DL.sky?.zenith ?? calmHex(0x9a88b4, 0x7fa6d6),   /* look 18 */   // look 15: toward clear blue
      // pass 6b: soft lilac, like the reference photo (pass 6 #2a2c5e read purple)
    midAt: FW ? FW.midAt : 0.34,   // pass 6b: a taller orange band before the pink (was 0.26)
    //          // sin(elevation) of the lavender band (~15°)
    sunGlow: FW ? FW.sunGlow : 0.12,  // pass 6b: less bleaching round the sun (was 0.35)
    //        // warm apricot glow round the sun: broad lobe (cos^24) …
    sunCore: FW ? FW.sunCore : (DL.sky ? 0.35 : 0.8),   /* look 18: less golden core */         // … and a tight golden core (cos^300); the solar disc itself stays Preetham's
  },
  // pass 2: a thin, semi-translucent cloud wisp across the lower part of the sun disc (atmWisp / wisp()):
  // amount (optical depth scale), offset of the strand below the sun centre, gaussian half-thickness and length
  // along the horizon (all radians; the disc radius is ~0.0093)
  wisp: { amount: DL.sky ? 0.0 : 1.0,   /* look 18: no wisp over a high sun */ offset: -0.0045, thick: 0.0065, len: 0.085 },
  scale: 450000,
  // fair-weather cumulus (a single procedural layer; see cloudLayer / CLOUD_GLSL)
  cloudCoverage: DL.clouds ?? 0.3,   /* look 18: 0.18 */     // fraction of the layer covered (0 = clear); sunset pass 0.25 → 0.3
  cloudHeight: 2200,      // m above the lake
  cloudScale: 1200,       // m per noise lattice cell of the first octave (single clouds ~0.5–1.5 km)
  cloudSoftness: 0.09,    // pass 5: Beer-law edge scale in fbm units (opacity ½ at the threshold, 0.9 at +2.6·soft)
  cloudCurve: 30000,      // m: radius of the (fake) curvature of the layer; the farthest cloud is ~sqrt(2 Rc H) away
  cloudHazeDist: 14000,   // m: e-folding distance of the haze that greys distant clouds into the skyline
  cloudDrift: [2.2, -0.8],// m/s in world x, z (upper westerlies drift toward ENE)
  cloudPx: 0.0014,        // rad per pixel of the visible dome (LOD); the bake uses cloudBakePx
  cloudBakePx: 0.006,
  quality: 'high',        // 'low': 3 octaves, no domain warp, no self-shadow sample (gradient lighting stays)
};

// ---------------------------------------------------------------------------------------------
// CPU port of Sky.SkyShader (three r160, examples/jsm/objects/Sky.js) — same constants, same steps.
const E = Math.E, PI = Math.PI;
const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
const CUTOFF = 1.6110731556870734, STEEP = 1.5, EE = 1000.0;
const RAYLEIGH_ZENITH = 8.4e3, MIE_ZENITH = 1.25e3;
const SUN_COS = 0.999956676946448443553574619906976478926848692873900859324;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fract = (x) => x - Math.floor(x);
const lift = (y, L) => { const c = Math.max(y, 0); return clamp(c * (1 + L * (1 - c) * (1 - c)), 0, 1); };

function vertexTerms(sun, p) {
  // sun: unit vec {x,y,z}; up = +y
  const sunE = EE * Math.max(0, 1 - Math.pow(E, -((CUTOFF - Math.acos(clamp(sun.y, -1, 1))) / STEEP)));
  const sunfade = 1 - clamp(1 - Math.exp(sun.y / 450000), 0, 1);
  const rc = p.rayleigh - (1 - sunfade);
  const betaR = TOTAL_RAYLEIGH.map((v) => v * rc);
  const c = 0.2 * p.turbidity * 10e-18;
  const betaM = MIE_CONST.map((v) => 0.434 * c * v * p.mieCoefficient);
  return { sunE, sunfade, betaR, betaM };
}

/** Extinction Fex along a view direction (what the sun's own light keeps on the way down). */
function extinction(dirY, vt) {
  const za = Math.acos(clamp(dirY, 0, 1));
  const inv = 1 / (Math.cos(za) + 0.15 * Math.pow(93.885 - za * 180 / PI, -1.253));
  const sR = RAYLEIGH_ZENITH * inv, sM = MIE_ZENITH * inv;
  return [0, 1, 2].map((i) => Math.exp(-(vt.betaR[i] * sR + vt.betaM[i] * sM)));
}

// ---- cloud noise (the same steps as CLOUD_GLSL; the constants below are pasted into the GLSL) -----
// Pass 5: multi-octave value-noise fBM with ANALYTIC derivatives (the gradient comes free with the four
// hashes each octave already fetches), a low-frequency domain warp on 'high' for curling, feathery
// edges, and a Beer-law density instead of a smoothstep cut-out. The gradient drives the directional
// shading (sun-facing edges lit warm-white), so 'low' gets it with no extra noise lookups.
export const CLOUD_K = {
  persist: 0.5,       // fbm persistence: 0.5 keeps the fine octaves for wispy, feathery edges
  lightDecay: 0.6,    // extra per-octave weight of the lighting gradient (fine octaves barely steer it)
  warpFreq: 0.37,     // domain warp: noise frequency (cells⁻¹) …
  warp: 0.65,         // … and displacement (cells), 'high' only
  edgeGain: 2.4,      // sun-facing edge brightening per unit of -∇n·sun (median |∇n| ≈ 0.28 per cell)
  sunStep: 0.22,      // 'high': offset (cells) of the self-shadow sample toward the sun
  shadowK: 0.55,      // optical depth → sun transmittance through the cloud
  sunHole: 0.12,      // fbm threshold rise right round the sun (thin cloud over the disc)
  silver: 1.1,        // forward-scatter glow of thin cloud near the sun
  farAlpha: 0.85,     // far-field mean opacity per unit coverage
};
const LN2 = Math.LN2;
function hash2(x, y) {           // Dave Hoskins hash12, no sin(): stable on GPUs
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
/** value noise with its derivative: [v, dv/dx, dv/dy] */
function vnoiseD(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const dux = 6 * fx * (1 - fx), duy = 6 * fy * (1 - fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  const k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  return [a + k1 * ux + k2 * uy + k3 * ux * uy, dux * (k1 + k3 * uy), duy * (k2 + k3 * ux)];
}
const vnoise = (x, y) => vnoiseD(x, y)[0];
/**
 * fbm in [0,1] (mean 0.5) and a lighting gradient in the input coordinates: [n, gx, gy]. Octaves whose
 * cells are smaller than the pixel footprint `foot` fade to the mean (and out of the gradient).
 */
export function cloudFbmD(x, y, foot, octaves) {
  let s = 0, a = 0.5, f = foot, norm = 0, gx = 0, gy = 0, lw = 1;
  let j00 = 1, j01 = 0, j10 = 0, j11 = 1;              // d(octave coords)/d(input coords)
  for (let k = 0; k < octaves; k++) {
    const w = 1 - smooth(0.25, 0.6, f);
    const [v, dx, dy] = vnoiseD(x, y);
    s += a * (0.5 + (v - 0.5) * w);
    norm += a;
    const g = a * w * lw;
    gx += g * (j00 * dx + j10 * dy); gy += g * (j01 * dx + j11 * dy);
    const nx = 1.6 * x - 1.2 * y + 17.3, ny = 1.2 * x + 1.6 * y - 9.1;
    x = nx; y = ny;
    const m00 = 1.6 * j00 - 1.2 * j10, m01 = 1.6 * j01 - 1.2 * j11, m10 = 1.2 * j00 + 1.6 * j10, m11 = 1.2 * j01 + 1.6 * j11;
    j00 = m00; j01 = m01; j10 = m10; j11 = m11;
    a *= CLOUD_K.persist; f *= 2; lw *= CLOUD_K.lightDecay;
  }
  return [s / norm, gx / norm, gy / norm];
}
export function cloudFbm(x, y, foot, octaves) { return cloudFbmD(x, y, foot, octaves)[0]; }
// coverage → fbm threshold: quantiles of the fbm value distribution, sampled once per octave count
const quantiles = new Map();
function cloudThreshold(cov, octaves) {
  if (!quantiles.has(octaves)) {
    const N = 6000, v = new Float64Array(N);
    for (let i = 0; i < N; i++) v[i] = cloudFbm(37.3 + (i % 80) * 0.613, 11.9 + Math.floor(i / 80) * 0.587, 0, octaves);
    v.sort();
    quantiles.set(octaves, v);
  }
  const v = quantiles.get(octaves);
  if (cov <= 0) return 2;                      // nothing passes
  return v[clamp(Math.round((1 - cov) * (v.length - 1)), 0, v.length - 1)];
}

/**
 * The cumulus layer over a sky radiance `sky` (raw, after the sky gain) in view direction `dir`.
 * C = params.clouds (see createAtmosphere). mode: true = full noise, 'mean' = the far-field average
 * (deterministic; what the horizon band and the fog colour see). Returns a new [r,g,b].
 */
export function cloudLayer(sky, dir, sun, C, mode = true) {
  const y = dir.y;
  if (!C || !(C.cov > 0) || y <= 0) return sky;
  // a gently curved layer (shell of radius Rc + H round a point Rc below the eye): distant clouds stay
  // puffy instead of smearing into lines at the skyline, and the farthest is ~sqrt(2 Rc H) away
  const Rc = C.curve, H = C.height, s = y;
  const D = Math.sqrt((Rc + H) * (Rc + H) - Rc * Rc * (1 - s * s)) - Rc * s;
  const inc = Math.max((Rc * s + D) / (Rc + H), 0.03);      // sine of the incidence angle on the layer
  const px = (C.offset[0] + dir.x * D) / C.scale, pz = (C.offset[1] + dir.z * D) / C.scale;
  const foot = D * C.px / inc / C.scale;
  const far = mode === 'mean' ? 1 : smooth(0.12, 0.7, foot);
  const haze = 1 - Math.exp(-D / C.hazeDist);              // aerial perspective toward the skyline
  const cosT = Math.max(dir.x * sun.x + dir.y * sun.y + dir.z * sun.z, 0);
  const K = CLOUD_K;
  const sl = Math.hypot(sun.x, sun.z) || 1, sx = sun.x / sl, sz = sun.z / sl;
  // far-field / 'mean' defaults: a typical cloud (opacity = mean cover, mid optical depth, no edge bias)
  let alpha = C.cov * K.farAlpha, tau = 1.4, edge = 0.5, top = 0.5, tauSun = 0.9;
  if (mode !== 'mean') {
    let qx = px, qz = pz;
    if (!C.cheap) {                                        // low-frequency domain warp: curled, uneven heaps
      const wf = K.warpFreq;
      qx += K.warp * (vnoise(px * wf + 5.2, pz * wf + 1.3) - 0.5);
      qz += K.warp * (vnoise(px * wf - 3.7, pz * wf + 8.9) - 0.5);
    }
    const [n, gx, gz] = cloudFbmD(qx, qz, foot, C.octaves);
    const t = C.thresh + K.sunHole * smooth(0.975, 0.999, cosT), sf = C.soft + foot * 0.3;
    // Beer-law opacity: optical depth grows linearly past the threshold (α = ½ exactly at it, so the
    // coverage quantile still holds); edges fade out over ~2·soft in fbm units, never a hard cut
    tau = Math.max(n - t + sf * LN2, 0) / sf;
    alpha = 1 - Math.exp(-tau);
    edge = clamp(0.5 - K.edgeGain * (gx * sx + gz * sz), 0, 1);   // n falls toward the sun: lit edge
    const vl0 = Math.hypot(dir.x, dir.z) || 1;                     // n falls away from us: we see a top
    top = clamp(0.5 - K.edgeGain * (gx * dir.x + gz * dir.z) / vl0, 0, 1);
    if (C.cheap) tauSun = 0.5 * tau;
    else {
      const n2 = cloudFbmD(qx + sx * K.sunStep, qz + sz * K.sunStep, foot, Math.min(3, C.octaves))[0];
      tauSun = 0.35 * tau + 0.5 * Math.max(n2 - t + sf * LN2, 0) / sf;
    }
  }
  const Ts = Math.exp(-K.shadowK * tauSun);                // sunlight left after crossing the cloud
  const side = 1 - smooth(0.08, 0.45, y);                  // low: we see flanks; high: we see the base
  const vl = Math.hypot(dir.x, dir.z) || 1;
  const front = 0.5 - 0.5 * (dir.x * sx + dir.z * sz) / vl;      // 1 = looking away from the sun (front-lit)
  const bUnder = (0.08 + 0.92 * edge * edge) * (0.25 + 0.75 * Ts);  // bases: blue-grey, warm rims on the sun side
  const bSide = (0.3 + 0.7 * front) * (0.3 + 0.7 * (0.5 * edge + 0.5 * top)) * (0.4 + 0.6 * Ts);  // flanks: lit tops
  const b = bUnder + (bSide - bUnder) * side;
  const sil = K.silver * Math.pow(cosT, 10) * Math.exp(-1.2 * tau);   // thin cloud glows round the sun
  const a = (alpha + (C.cov * K.farAlpha - alpha) * far) * smooth(0, 0.02, y);
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    let c = C.shade[i] + (C.lit[i] - C.shade[i]) * b + C.lit[i] * sil;
    c += (sky[i] * 1.15 - c) * Math.max(far * 0.5, haze * 0.6);  // distant cloud fades into the horizon haze
    out[i] = sky[i] + (c - sky[i]) * a;
  }
  return out;
}

// Sunset pass: stylised gradient over the raw sky radiance c (after the gain, before the clouds). S = params.style
// with radiance stops (horSun, hor, mid, zen; raw, pre tone-map) built by createAtmosphere. Twin of atmStylize.
export function stylize(c, dir, sun, S) {
  if (!S || !(S.amount > 0) || !S.hor) return c;
  const y = Math.max(dir.y, 0);
  const vl = Math.hypot(dir.x, dir.z) || 1, sl = Math.hypot(sun.x, sun.z) || 1;
  const sw = Math.pow(0.5 + 0.5 * (dir.x * sun.x + dir.z * sun.z) / (vl * sl), 2);
  const t1 = smooth(0, S.midAt, y), t2 = Math.pow(smooth(S.midAt * 0.55, 1, y), 0.8);
  const cosT = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
  const disc = smooth(0.9999, 0.99996, cosT), w = S.amount * (1 - disc);
  const ct = Math.max(cosT, 0), glow = S.sunGlow * Math.pow(ct, 24) + S.sunCore * Math.pow(ct, 300);
  // the white Preetham glow round a low sun would bleach the gradient: cap its luminance outside the disc
  const Lc = Math.max(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], 1e-6), Lh = 0.2126 * S.horSun[0] + 0.7152 * S.horSun[1] + 0.0722 * S.horSun[2];
  const kc = 1 + (Math.min(1, 2 * Lh / Lc) - 1) * (1 - disc);
  c = c.map((v) => v * kc);
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const h = S.hor[i] + (S.horSun[i] - S.hor[i]) * sw;
    const md = S.mid[i] + (S.horSun[i] - S.mid[i]) * 0.6 * sw * sw;   // the sun side stays warm up to the lavender band
    let g = h + (md - h) * t1;
    g += (S.zen[i] - g) * t2;
    g += S.horSun[i] * glow;
    out[i] = c[i] + (g - c[i]) * w;
  }
  return out;
}

// Pass 2: the cloud wisp across the low sun (twin of atmWisp): Beer-law extinction of what lies behind it, plus
// the strand's own backlit warm light. W = params.wisp, S = params.style (radiance stops; may be null).
export function wisp(c, dir, sun, W, S) {
  if (!W || !(W.amount > 0)) return c;
  const ct = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
  if (ct < 0.95) return c;
  let rx = -sun.z, rz = sun.x; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;      // cross(sun, up)
  const ux = -rz * sun.y, uy = rz * sun.x - rx * sun.z, uz = rx * sun.y;                    // cross(rt, sun)
  const u = dir.x * rx + dir.z * rz, v = dir.x * ux + dir.y * uy + dir.z * uz;
  const n = vnoise(u * 90 + 3.1, v * 260) * 0.65 + vnoise(u * 260, v * 700 + 7.7) * 0.35;
  const lenF = Math.exp(-Math.pow(u / W.len, 2));
  const vv = v - W.offset - 0.004 * Math.sin(u * 55);
  const band = Math.exp(-Math.pow(vv / W.thick, 2)) + 0.45 * Math.exp(-Math.pow((vv - 2.6 * W.thick) / (0.5 * W.thick), 2));
  const tau = W.amount * 4 * band * lenF * smooth(0.25, 0.75, n), T = Math.exp(-tau);
  const hs = S && S.horSun ? S.horSun : c, k = (0.85 + 1.8 * Math.pow(Math.max(ct, 0), 60)) * 0.9;
  return c.map((x, i) => x * T + hs[i] * k * (1 - T));
}

/**
 * Raw sky radiance (pre tone-mapping) for a unit view direction `dir`, exactly what the patched dome
 * shows. opts.sunDisc (default 1) scales the solar disc; 0 leaves it out. opts.clouds: true (default,
 * full noise), 'mean' (horizon-band average) or false (clear sky). params.clouds is the cloud state.
 */
export function skyRadiance(dir, sun, params, opts = {}) {
  const p = { ...SKY_DEFAULTS, ...params };
  const vt = vertexTerms(sun, p);
  const Fex = extinction(lift(dir.y, p.lift ?? 0), vt);
  const cosT = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
  const rcos = cosT * 0.5 + 0.5;                          // (sic) as in the shader
  const rPhase = (3 / (16 * PI)) * (1 + rcos * rcos);
  const g = p.mieDirectionalG, g2 = g * g;
  const mPhase = (1 / (4 * PI)) * ((1 - g2) / Math.pow(1 - 2 * g * cosT + g2, 1.5));
  const blend = clamp(Math.pow(1 - sun.y, 5), 0, 1);
  const out = [0, 0, 0];
  const disc = opts.sunDisc ?? 1;
  const sundisk = smooth(SUN_COS, SUN_COS + 0.00002, cosT) * disc;
  for (let i = 0; i < 3; i++) {
    const ratio = (vt.betaR[i] * rPhase + vt.betaM[i] * mPhase) / (vt.betaR[i] + vt.betaM[i]);
    let Lin = Math.pow(vt.sunE * ratio * (1 - Fex[i]), 1.5);
    Lin *= 1 + (Math.pow(vt.sunE * ratio * Fex[i], 0.5) - 1) * blend;
    let L0 = 0.1 * Fex[i] + vt.sunE * 19000 * Fex[i] * sundisk;
    const tex = (Lin + L0) * 0.04 + [0, 0.0003, 0.00075][i];
    out[i] = Math.pow(tex, 1 / (1.2 + 1.2 * vt.sunfade));
  }
  const k = 1 + ((p.chroma ?? 1) - 1) * smooth(0, p.chromaRamp ?? 0.5, dir.y), ht = p.hazeTint || [1, 1, 1];
  const L = Math.max(0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2], 1e-6);
  const ch = out.map((v) => L * Math.pow(Math.max(v, 1e-6) / L, k));
  const L2 = Math.max(0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2], 1e-6);
  const gain = p.skyGain ?? 1;
  let c = ch.map((v) => v * (L / L2) * gain);
  if (p.style) c = stylize(c, dir, sun, p.style);
  if (opts.clouds !== false && p.clouds) c = cloudLayer(c, dir, sun, p.clouds, opts.clouds === 'mean' ? 'mean' : true);
  if (p.wisp && opts.wisp !== false) c = wisp(c, dir, sun, p.wisp, p.style);
  const w = Math.pow(1 - Math.max(dir.y, 0), 12);
  for (let i = 0; i < 3; i++) out[i] = c[i] * (1 + (ht[i] - 1) * w);
  // horizon scattering (pass 5): a luminance-preserving shift toward a warm, milky haze colour that
  // fades out with elevation, so the skyline is warmer/hazier and melts into the fogged ridges
  const hc = p.hazeColor, ha = p.hazeAmount ?? 0;
  if (hc && ha > 0) {
    const hz = ha * Math.exp(-Math.max(dir.y, 0) / (p.hazeHeight || 0.06));
    const lo = Math.max(0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2], 0);
    const lh = Math.max(0.2126 * hc[0] + 0.7152 * hc[1] + 0.0722 * hc[2], 1e-6);
    for (let i = 0; i < 3; i++) out[i] += (lo * hc[i] / lh - out[i]) * hz;
  }
  return out;
}

/** three r160 ACESFilmicToneMapping on the CPU (linear in, linear display-referred out). */
export function acesFilmic(rgb, exposure) {
  const s = exposure / 0.6;
  const r = rgb[0] * s, g = rgb[1] * s, b = rgb[2] * s;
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

// Sunset pass: the raw radiance whose ACESFilmic image (at `exposure`) is the displayed linear colour `t`
// (damped Newton with a numeric Jacobian; colours ACES can reach converge in a few steps).
export function invertAces(t, exposure) {
  let x = t.map((v) => Math.max(v, 1e-4) * 0.8);
  for (let it = 0; it < 40; it++) {
    const f = acesFilmic(x, exposure), r = [f[0] - t[0], f[1] - t[1], f[2] - t[2]];
    if (Math.abs(r[0]) + Math.abs(r[1]) + Math.abs(r[2]) < 1e-6) break;
    const J = [0, 1, 2].map((j) => { const xe = x.slice(), h = Math.max(1e-5, x[j] * 1e-3); xe[j] += h; const fe = acesFilmic(xe, exposure); return [0, 1, 2].map((i) => (fe[i] - f[i]) / h); });
    // J[j][i] = d f_i / d x_j ; solve (J^T) dx = r by Cramer's rule
    const a = [[J[0][0], J[1][0], J[2][0]], [J[0][1], J[1][1], J[2][1]], [J[0][2], J[1][2], J[2][2]]];
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(a);
    if (!(Math.abs(D) > 1e-12)) break;
    const dx = [0, 1, 2].map((k) => det(a.map((row, i) => row.map((v, j) => (j === k ? r[i] : v)))) / D);
    x = x.map((v, k) => Math.max(1e-5, v - dx[k]));
  }
  return x;
}

/** World unit vector toward the sun for an elevation and compass bearing (deg). */
export function sunDirection(elevDeg, bearingDeg, target = new THREE.Vector3()) {
  const h = bearingToDir(bearingDeg), ce = Math.cos(elevDeg * DEG);
  return target.set(h.x * ce, Math.sin(elevDeg * DEG), h.z * ce).normalize();
}

function dirAt(elevDeg, bearingDeg) {
  const h = bearingToDir(bearingDeg), ce = Math.cos(elevDeg * DEG);
  return { x: h.x * ce, y: Math.sin(elevDeg * DEG), z: h.z * ce };
}

// Mean radiance over the azimuths away from the sun (sun+90 … sun+270): the sky behind most of what
// the fog covers, without the forward Mie glow that only sits in one direction. Clouds as the band average.
function awayFromSunMean(elevDeg, sun, bearing, params) {
  const acc = [0, 0, 0], N = 9;
  for (let k = 0; k < N; k++) {
    const r = skyRadiance(dirAt(elevDeg, bearing + 90 + (180 * k) / (N - 1)), sun, params, { sunDisc: 0, clouds: 'mean' });
    for (let i = 0; i < 3; i++) acc[i] += r[i] / N;
  }
  return acc;
}

// ---- shader patch -------------------------------------------------------------------------------
// Stock Preetham-in-three ends in pow(c, 1/2.4), which squeezes the chroma of a clear zenith to a pale
// steel blue once ACES runs, and its optical depth makes the sky pale up to ~30° — what a chase camera
// mostly sees. The patch:
//  * uLift: the optical depth is taken at a lifted elevation y(1 + L(1-y)²), so the deep blue starts
//    ~10° above the skyline while the last few degrees keep their haze (the phase/sun glow is unchanged);
//  * uChroma: chroma re-expansion around luminance (c' = L·(c/L)^k, luminance kept) toward the zenith;
//  * uSkyGain: one radiance scale for dome and bake, set for exposure 1.0;
//  * a fair-weather cumulus layer (CLOUD_GLSL) at uCloudHeight, mixed over the clear sky;
//  * uHazeTint: a faint warm haze in the last few degrees above the horizon.
// The bake variant also drops the solar disc (the DirectionalLight carries the direct sun; a 0.5° disc
// worth ~10^5 in a PMREM only adds fireflies) and darkens the lower half to a lake teal, so hull bottoms
// and foils don't reflect a bright mirrored horizon.
const DISC_LINE = 'L0 += ( vSunE * 19000.0 * Fex ) * sundisk;';
const OUT_LINE = 'gl_FragColor = vec4( retColor, 1.0 );';
const UP_DECL = 'uniform vec3 up;';
const ZEN_LINE = 'float zenithAngle = acos( max( 0.0, dot( up, direction ) ) );';

const gf = (v) => { const s = String(+v); return /[.eE]/.test(s) ? s : s + '.0'; };   // JS number → GLSL float
// look 33: wispy cirrus (LOOK.daylight.cirrus), a thin anisotropic fBM layer far above the cumulus
const CIR = DL.cirrus && DL.cirrus.amount > 0 ? DL.cirrus : null;
const CLOUD_GLSL = /* glsl */`
		uniform float uChroma;
		uniform float uChromaRamp;
		uniform vec3 uHazeTint;
		uniform vec3 uHazeColor;
		uniform float uHazeAmount;
		uniform float uHazeHeight;
		uniform float uLift;
		uniform float uSkyGain;
		uniform float uCloudCov;
		uniform float uCloudThresh;
		uniform float uCloudSoft;
		uniform float uCloudScale;
		uniform float uCloudHeight;
		uniform float uCloudCurve;
		uniform float uCloudHazeDist;
		uniform float uCloudPx;
		uniform vec2 uCloudOffset;
		uniform vec3 uCloudLit;
		uniform vec3 uCloudShade;
		uniform float uStyle;
		uniform float uStyleMidAt;
		uniform float uStyleGlow;
		uniform float uStyleCore;
		uniform vec3 uStyleHorSun;
		uniform vec3 uStyleHor;
		uniform vec3 uStyleMid;
		uniform vec3 uStyleZen;
		uniform vec4 uWisp;        // pass 2: cloud wisp over the sun: amount, offset, thickness, length (rad)
		#ifndef ATM_CLOUD_OCT
		#define ATM_CLOUD_OCT 5
		#endif
		float atmLift( float y ) {
			float c = max( y, 0.0 );
			return clamp( c * ( 1.0 + uLift * ( 1.0 - c ) * ( 1.0 - c ) ), 0.0, 1.0 );
		}
		float atmHash( vec2 p ) {
			vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
			p3 += dot( p3, p3.yzx + 33.33 );
			return fract( ( p3.x + p3.y ) * p3.z );
		}
		// value noise and its analytic derivative: ( v, dv/dx, dv/dy )
		vec3 atmNoiseD( vec2 p ) {
			vec2 i = floor( p );
			vec2 f = p - i;
			vec2 u = f * f * ( 3.0 - 2.0 * f );
			vec2 du = 6.0 * f * ( 1.0 - f );
			float a = atmHash( i ), b = atmHash( i + vec2( 1.0, 0.0 ) ), c = atmHash( i + vec2( 0.0, 1.0 ) ), d = atmHash( i + vec2( 1.0, 1.0 ) );
			float k1 = b - a, k2 = c - a, k3 = a - b - c + d;
			return vec3( a + k1 * u.x + k2 * u.y + k3 * u.x * u.y, du * vec2( k1 + k3 * u.y, k2 + k3 * u.x ) );
		}
		// fbm in [0,1] + a lighting gradient in the input coordinates; octaves finer than the pixel
		// footprint fade to the mean (no shimmer), and out of the gradient
		vec3 atmFbmD( vec2 p, float foot, int oct ) {
			float s = 0.0, a = 0.5, f = foot, norm = 0.0, lw = 1.0;
			vec2 g = vec2( 0.0 );
			vec4 J = vec4( 1.0, 0.0, 0.0, 1.0 );   // j00, j01, j10, j11
			for ( int k = 0; k < ATM_CLOUD_OCT; k ++ ) {
				if ( k >= oct ) break;
				float w = 1.0 - smoothstep( 0.25, 0.6, f );
				vec3 n = atmNoiseD( p );
				s += a * ( 0.5 + ( n.x - 0.5 ) * w );
				norm += a;
				float gw = a * w * lw;
				g += gw * vec2( J.x * n.y + J.z * n.z, J.y * n.y + J.w * n.z );
				p = vec2( 1.6 * p.x - 1.2 * p.y + 17.3, 1.2 * p.x + 1.6 * p.y - 9.1 );
				J = vec4( 1.6 * J.x - 1.2 * J.z, 1.6 * J.y - 1.2 * J.w, 1.2 * J.x + 1.6 * J.z, 1.2 * J.y + 1.6 * J.w );
				a *= ${gf(CLOUD_K.persist)};
				f *= 2.0;
				lw *= ${gf(CLOUD_K.lightDecay)};
			}
			return vec3( s, g ) / norm;
		}
		// soft fBM cumulus: Beer-law opacity (no smoothstep cut-out), warm-white sun-facing edges from the
		// fbm gradient, blue-grey self-shadowed bases, a silver glow of thin cloud round the sun
		vec3 atmClouds( vec3 sky, vec3 dir, vec3 sun, float y ) {
			if ( uCloudCov <= 0.0 || y <= 0.0 ) return sky;
			float Rc = uCloudCurve, H = uCloudHeight;
			float D = sqrt( ( Rc + H ) * ( Rc + H ) - Rc * Rc * ( 1.0 - y * y ) ) - Rc * y;
			float inc = max( ( Rc * y + D ) / ( Rc + H ), 0.03 );
			vec2 P = ( uCloudOffset + dir.xz * D ) / uCloudScale;
			float foot = D * uCloudPx / inc / uCloudScale;
			float far = smoothstep( 0.12, 0.7, foot );
			float haze = 1.0 - exp( -D / uCloudHazeDist );
			float cosT = max( dot( dir, sun ), 0.0 );
			vec2 sxz = sun.xz / max( length( sun.xz ), 1e-4 );
			vec2 Q = P;
			#ifndef ATM_CLOUD_CHEAP
			Q += ${gf(CLOUD_K.warp)} * ( vec2( atmNoiseD( P * ${gf(CLOUD_K.warpFreq)} + vec2( 5.2, 1.3 ) ).x, atmNoiseD( P * ${gf(CLOUD_K.warpFreq)} + vec2( -3.7, 8.9 ) ).x ) - 0.5 );
			#endif
			vec3 n = atmFbmD( Q, foot, ATM_CLOUD_OCT );
			float t = uCloudThresh + ${gf(CLOUD_K.sunHole)} * smoothstep( 0.975, 0.999, cosT );
			float sf = uCloudSoft + foot * 0.3;
			float tau = max( n.x - t + sf * ${gf(LN2)}, 0.0 ) / sf;
			float alpha = 1.0 - exp( -tau );
			float edge = clamp( 0.5 - ${gf(CLOUD_K.edgeGain)} * dot( n.yz, sxz ), 0.0, 1.0 );
			vec2 vxz = dir.xz / max( length( dir.xz ), 1e-4 );
			float top = clamp( 0.5 - ${gf(CLOUD_K.edgeGain)} * dot( n.yz, vxz ), 0.0, 1.0 );
			#ifdef ATM_CLOUD_CHEAP
			float tauSun = 0.5 * tau;
			#else
			float n2 = atmFbmD( Q + sxz * ${gf(CLOUD_K.sunStep)}, foot, 3 ).x;
			float tauSun = 0.35 * tau + 0.5 * max( n2 - t + sf * ${gf(LN2)}, 0.0 ) / sf;
			#endif
			float Ts = exp( -${gf(CLOUD_K.shadowK)} * tauSun );
			float side = 1.0 - smoothstep( 0.08, 0.45, y );
			float front = 0.5 - 0.5 * dot( vxz, sxz );
			float bUnder = ( 0.08 + 0.92 * edge * edge ) * ( 0.25 + 0.75 * Ts );
			float bSide = ( 0.3 + 0.7 * front ) * ( 0.3 + 0.7 * ( 0.5 * edge + 0.5 * top ) ) * ( 0.4 + 0.6 * Ts );
			float b = mix( bUnder, bSide, side );
			float sil = ${gf(CLOUD_K.silver)} * pow( cosT, 10.0 ) * exp( -1.2 * tau );
			vec3 c = mix( uCloudShade, uCloudLit, b ) + uCloudLit * sil;
			c = mix( c, sky * 1.15, max( far * 0.5, haze * 0.6 ) );
			float a = mix( alpha, uCloudCov * ${gf(CLOUD_K.farAlpha)}, far ) * smoothstep( 0.0, 0.02, y );
			return mix( sky, c, a );
		}
		// sunset pass: stylised apricot/peach horizon -> lavender -> twilight-blue gradient (CPU twin: stylize)
		vec3 atmStylize( vec3 c, vec3 dir, vec3 sun, float y ) {
			if ( uStyle <= 0.0 ) return c;
			float yy = max( y, 0.0 );
			vec2 vxz = dir.xz / max( length( dir.xz ), 1e-4 );
			vec2 sxz = sun.xz / max( length( sun.xz ), 1e-4 );
			float sw = 0.5 + 0.5 * dot( vxz, sxz );
			sw *= sw;
			float t1 = smoothstep( 0.0, uStyleMidAt, yy );
			float t2 = pow( smoothstep( uStyleMidAt * 0.55, 1.0, yy ), 0.8 );
			vec3 g = mix( mix( uStyleHor, uStyleHorSun, sw ), mix( uStyleMid, uStyleHorSun, 0.6 * sw * sw ), t1 );
			g = mix( g, uStyleZen, t2 );
			float ct = max( dot( dir, sun ), 0.0 );
			g += uStyleHorSun * ( uStyleGlow * pow( ct, 24.0 ) + uStyleCore * pow( ct, 300.0 ) );
			float disc = smoothstep( 0.9999, 0.99996, ct );
			const vec3 LW = vec3( 0.2126, 0.7152, 0.0722 );
			c *= mix( min( 1.0, 2.0 * dot( uStyleHorSun, LW ) / max( dot( c, LW ), 1e-6 ) ), 1.0, disc );
			return mix( c, g, uStyle * ( 1.0 - disc ) );
		}
		// pass 2: a thin cloud wisp across the lower part of the low sun (CPU twin: wisp)
		vec3 atmWisp( vec3 c, vec3 dir, vec3 sun ) {
			if ( uWisp.x <= 0.0 ) return c;
			float ct = dot( dir, sun );
			if ( ct < 0.95 ) return c;
			vec3 rt = vec3( -sun.z, 0.0, sun.x ) / max( length( sun.xz ), 1e-4 );
			vec3 upT = cross( rt, sun );
			float u = dot( dir, rt ), v = dot( dir, upT );
			float n = atmNoiseD( vec2( u * 90.0 + 3.1, v * 260.0 ) ).x * 0.65 + atmNoiseD( vec2( u * 260.0, v * 700.0 + 7.7 ) ).x * 0.35;
			float lenF = exp( -pow( u / uWisp.w, 2.0 ) );
			float vv = v - uWisp.y - 0.004 * sin( u * 55.0 );
			float band = exp( -pow( vv / uWisp.z, 2.0 ) ) + 0.45 * exp( -pow( ( vv - 2.6 * uWisp.z ) / ( 0.5 * uWisp.z ), 2.0 ) );
			float T = exp( -uWisp.x * 4.0 * band * lenF * smoothstep( 0.25, 0.75, n ) );
			vec3 w = uStyleHorSun * ( 0.85 + 1.8 * pow( max( ct, 0.0 ), 60.0 ) ) * 0.9;
			return c * T + w * ( 1.0 - T );
		}
		// look 33: wispy white cirrus streaks, alpha-blended under the cumulus (also baked into the PMREM)
		vec3 atmCirrus( vec3 sky, vec3 dir, float y ) {
			${CIR ? `if ( y <= 0.0 ) return sky;
			float D = ${gf(CIR.height)} / max( y, 0.04 );
			vec2 P = ( uCloudOffset * ${gf(CIR.drift)} + dir.xz * D ) / ${gf(CIR.scale)};
			P = vec2( P.x * ${gf(Math.cos(CIR.angle))} + P.y * ${gf(Math.sin(CIR.angle))}, -P.x * ${gf(Math.sin(CIR.angle))} + P.y * ${gf(Math.cos(CIR.angle))} );
			P.y *= ${gf(CIR.stretch)};
			P.x += 0.35 * atmNoiseD( P * vec2( 0.5, 0.12 ) + vec2( 2.7, -1.9 ) ).x;
			float n = 0.0, a = 0.5, nrm = 0.0;
			for ( int k = 0; k < ATM_CLOUD_OCT; k ++ ) { n += a * atmNoiseD( P ).x; nrm += a; P = vec2( 2.03 * P.x + 7.1, 2.03 * P.y - 3.3 ); a *= 0.55; }
			n /= nrm;
			float far = smoothstep( 0.35, 0.05, y );
			float al = ${gf(CIR.amount)} * smoothstep( ${gf(CIR.cover)}, ${gf(CIR.cover + CIR.soft)}, n ) * smoothstep( 0.0, 0.08, y ) * ( 1.0 - 0.6 * far );
			vec3 c = mix( uCloudLit * 0.92, sky * 1.1, 0.5 * far );
			return mix( sky, c, al );` : 'return sky;'}
		}
		vec3 atmHaze( vec3 c, float y ) {
			float hz = uHazeAmount * exp( -max( y, 0.0 ) / max( uHazeHeight, 1e-3 ) );
			const vec3 LW = vec3( 0.2126, 0.7152, 0.0722 );
			return mix( c, max( dot( c, LW ), 0.0 ) * uHazeColor / max( dot( uHazeColor, LW ), 1e-6 ), hz );
		}`;

export function patchSkyFragment(fs, bake) {
  for (const k of [DISC_LINE, OUT_LINE, UP_DECL, ZEN_LINE]) if (!fs.includes(k)) return null;
  let out = fs.replace(UP_DECL, UP_DECL + CLOUD_GLSL
    + (bake ? '\n\t\tuniform float uSunDisc;\n\t\tuniform vec3 uGround;' : ''));
  out = out.replace(ZEN_LINE, 'float zenithAngle = acos( atmLift( dot( up, direction ) ) );');
  if (bake) out = out.replace(DISC_LINE, 'L0 += ( vSunE * 19000.0 * Fex ) * sundisk * uSunDisc;');
  out = out.replace(OUT_LINE, [
    'const vec3 LUMA = vec3( 0.2126, 0.7152, 0.0722 );',
    'float upY = dot( up, direction );',
    'float lumC = max( dot( retColor, LUMA ), 1e-6 );',
    'float kC = mix( 1.0, uChroma, smoothstep( 0.0, uChromaRamp, upY ) );',
    'vec3 chroma = lumC * pow( max( retColor, vec3( 1e-6 ) ) / lumC, vec3( kC ) );',
    'retColor = chroma * ( lumC / max( dot( chroma, LUMA ), 1e-6 ) ) * uSkyGain;',
    'retColor = atmStylize( retColor, direction, vSunDirection, upY );',
    'retColor = atmCirrus( retColor, direction, upY );',
    'retColor = atmClouds( retColor, direction, vSunDirection, upY );',
    'retColor = atmWisp( retColor, direction, vSunDirection );',
    'retColor *= mix( vec3( 1.0 ), uHazeTint, pow( 1.0 - max( upY, 0.0 ), 12.0 ) );',
    'retColor = atmHaze( retColor, upY );',
    ...(bake ? ['retColor = mix( retColor, uGround, smoothstep( 0.0, -0.06, upY ) );'] : []),
    OUT_LINE,
  ].join('\n\t\t\t'));
  if (bake) out = out.replace(/#include <tonemapping_fragment>\s*#include <colorspace_fragment>/, '');
  return out;
}

function makeBakeMaterial(sharedUniforms, defines) {
  const fs = patchSkyFragment(Sky.SkyShader.fragmentShader, true);
  if (!fs) return null;
  return new THREE.ShaderMaterial({
    name: 'atm_skyBake',
    // shared uniform objects (sun, look, clouds) + the bake's own disc, ground and LOD footprint
    uniforms: { ...sharedUniforms, uSunDisc: { value: 0 }, uGround: { value: new THREE.Vector3() }, uCloudPx: { value: SKY_DEFAULTS.cloudBakePx } },
    defines: { ...defines },
    vertexShader: Sky.SkyShader.vertexShader, fragmentShader: fs,
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false, fog: false,
  });
}

const nowMs = () => (globalThis.performance && typeof globalThis.performance.now === 'function' ? globalThis.performance.now() : Date.now());

// ---------------------------------------------------------------------------------------------
export function createAtmosphere(renderer, opts = {}) {
  const P = { ...SKY_DEFAULTS, ...opts };
  const LOW = P.quality === 'low';
  const octaves = LOW ? 3 : 5;
  const defines = LOW ? { ATM_CLOUD_OCT: 3, ATM_CLOUD_CHEAP: '' } : { ATM_CLOUD_OCT: 5 };

  // ---- visible dome (far pass only) ----
  const sky = new Sky();
  sky.name = 'atm.sky';
  sky.scale.setScalar(P.scale);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  sky.layers.set(FAR_LAYER);
  const U = sky.material.uniforms;
  U.turbidity.value = P.turbidity;
  U.rayleigh.value = P.rayleigh;
  U.mieCoefficient.value = P.mieCoefficient;
  U.mieDirectionalG.value = P.mieDirectionalG;
  sky.material.fog = false;
  // cloud state shared by the CPU port (params.clouds) and the shaders (uniforms below)
  const C = {
    cov: clamp(P.cloudCoverage, 0, 1), thresh: 2, soft: P.cloudSoftness, scale: P.cloudScale, height: P.cloudHeight,
    curve: P.cloudCurve, hazeDist: P.cloudHazeDist,
    px: P.cloudPx, offset: [0, 0], lit: [1, 1, 1], shade: [0.5, 0.5, 0.5], octaves, cheap: LOW,
  };
  C.thresh = cloudThreshold(C.cov, octaves);
  Object.assign(U, {
    uChroma: { value: P.chroma }, uChromaRamp: { value: P.chromaRamp }, uHazeTint: { value: new THREE.Vector3(...P.hazeTint) },
    uLift: { value: P.lift }, uSkyGain: { value: P.skyGain },
    uHazeColor: { value: new THREE.Vector3(...P.hazeColor) }, uHazeAmount: { value: P.hazeAmount }, uHazeHeight: { value: P.hazeHeight },
    uCloudCov: { value: C.cov }, uCloudThresh: { value: C.thresh }, uCloudSoft: { value: C.soft },
    uCloudScale: { value: C.scale }, uCloudHeight: { value: C.height }, uCloudPx: { value: C.px },
    uCloudCurve: { value: C.curve }, uCloudHazeDist: { value: C.hazeDist },
    uCloudOffset: { value: new THREE.Vector2() }, uCloudLit: { value: new THREE.Vector3() }, uCloudShade: { value: new THREE.Vector3() },
    uStyle: { value: P.style ? P.style.amount : 0 }, uStyleMidAt: { value: P.style ? P.style.midAt : 0.3 }, uStyleGlow: { value: P.style ? P.style.sunGlow : 0 }, uStyleCore: { value: P.style ? P.style.sunCore : 0 },
    uWisp: { value: new THREE.Vector4(...(P.wisp ? [P.wisp.amount, P.wisp.offset, P.wisp.thick, P.wisp.len] : [0, 0, 0.006, 0.08])) },
    uStyleHorSun: { value: new THREE.Vector3() }, uStyleHor: { value: new THREE.Vector3() }, uStyleMid: { value: new THREE.Vector3() }, uStyleZen: { value: new THREE.Vector3() },
  });
  const visFS = patchSkyFragment(sky.material.fragmentShader, false);
  const patched = !!visFS;
  if (patched) {
    sky.material.fragmentShader = visFS;
    sky.material.defines = { ...(sky.material.defines || {}), ...defines };
    sky.material.needsUpdate = true;
  }
  if (opts.scene) opts.scene.add(sky);

  // ---- bake scene (layer 0, shares the dome's uniforms) ----
  const bakeMat = (patched && makeBakeMaterial(U, defines)) || sky.material;
  if (bakeMat !== sky.material) bakeMat.uniforms.uCloudPx.value = P.cloudBakePx;
  const bakeScene = new THREE.Scene();
  const bakeMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), bakeMat);
  bakeMesh.scale.setScalar(100);  // centred on the PMREM cube camera at the origin; z = w in the VS
  bakeMesh.frustumCulled = false;
  bakeScene.add(bakeMesh);

  const canPMREM = opts.pmrem !== false && !!renderer && typeof renderer.getContext === 'function'
    && typeof renderer.setRenderTarget === 'function';
  let pmrem = null, envRT = null, dirty = true, baked = false, bakeFailed = false;

  const sunDir = new THREE.Vector3();
  const horizonColor = new THREE.Color(), zenithColor = new THREE.Color(), fogColor = new THREE.Color();
  const horizonRadiance = new THREE.Color(), zenithRadiance = new THREE.Color();
  const rig = {
    sunColor: new THREE.Color(P.sunColor),
    sunIntensity: P.sunIntensity,
    hemiSky: new THREE.Color(P.hemiSky),
    hemiGround: new THREE.Color(P.hemiGround),
    hemiIntensity: P.hemiIntensity,
    exposure: P.exposure,
  };
  // the CPU port's parameters (what the dome shows); an unknown Sky.js stays stock and so does this
  const params = patched
    ? { turbidity: P.turbidity, rayleigh: P.rayleigh, mieCoefficient: P.mieCoefficient, mieDirectionalG: P.mieDirectionalG,
      chroma: P.chroma, chromaRamp: P.chromaRamp, hazeTint: [...P.hazeTint], lift: P.lift, skyGain: P.skyGain,
      hazeColor: [...P.hazeColor], hazeAmount: P.hazeAmount, hazeHeight: P.hazeHeight, clouds: C,
      style: P.style ? { amount: P.style.amount, midAt: P.style.midAt, sunGlow: P.style.sunGlow, sunCore: P.style.sunCore, horSun: [0, 0, 0], hor: [0, 0, 0], mid: [0, 0, 0], zen: [0, 0, 0] } : null }
    : { turbidity: P.turbidity, rayleigh: P.rayleigh, mieCoefficient: P.mieCoefficient, mieDirectionalG: P.mieDirectionalG,
      chroma: 1, chromaRamp: P.chromaRamp, hazeTint: [1, 1, 1], lift: 0, skyGain: 1, hazeAmount: 0, clouds: null };
  const state = { elevation: P.elevation, bearing: P.bearing, t0: nowMs() };
  const baseSunColor = new THREE.Color(P.sunColor);
  // reference extinction at the default elevation (sunset pass: was a fixed 35°), so sunColor/sunIntensity are
  // exactly the rig values at the default sun
  const fexRef = (() => {
    const s = dirAt(P.elevation, 0);
    return extinction(s.y, vertexTerms(s, { ...SKY_DEFAULTS, ...params }));
  })();

  function setLin(c, rgb) { return c.setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace); }
  const lum = (a) => 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];

  function syncCloudUniforms() {
    U.uCloudCov.value = C.cov; U.uCloudThresh.value = C.thresh;
    U.uCloudLit.value.set(C.lit[0], C.lit[1], C.lit[2]);
    U.uCloudShade.value.set(C.shade[0], C.shade[1], C.shade[2]);
    U.uCloudOffset.value.set(C.offset[0], C.offset[1]);
  }

  // sunset pass: the gradient's displayed sRGB stops -> raw radiance at the current exposure (dome + bake + CPU port)
  function syncStyle(ex) {
    const S = params.style;
    if (!S || !P.style) return;
    const stop = (hex) => { const c = new THREE.Color(hex); return invertToneMap([c.r, c.g, c.b], ex, DAY_TM); };   // Color(hex) is linear
    S.horSun = stop(P.style.horizonSun); S.hor = stop(P.style.horizon); S.mid = stop(P.style.mid); S.zen = stop(P.style.zenith);
    U.uStyleHorSun.value.set(...S.horSun); U.uStyleHor.value.set(...S.hor); U.uStyleMid.value.set(...S.mid); U.uStyleZen.value.set(...S.zen);
  }

  function recomputeColors() {
    const sun = { x: sunDir.x, y: sunDir.y, z: sunDir.z };
    const ex = rig.exposure;
    syncStyle(ex);

    // sun light: the rig colour at 35°, reddened/dimmed by the extra air mass at lower sun
    const fex = extinction(Math.max(sun.y, 0.02), vertexTerms(sun, { ...SKY_DEFAULTS, ...params }));
    const rel = fex.map((v, i) => v / fexRef[i]);
    const m = Math.max(rel[0], rel[1], rel[2]);
    rig.sunColor.setRGB(baseSunColor.r * rel[0] / m, baseSunColor.g * rel[1] / m, baseSunColor.b * rel[2] / m, THREE.LinearSRGBColorSpace);
    rig.sunIntensity = P.sunIntensity * clamp(lum(rel), 0, 1.15) * smooth(-2, 4, state.elevation);

    // clouds: sunlit tops as bright as a white Lambert surface facing this sun (radiance I·ρ/π, ρ ≈ 0.95),
    // bases a blue-grey lit by the sky and the lake
    const sc = rig.sunColor, k = rig.sunIntensity * 0.95 / Math.PI;
    // sunset pass: sunlit edges warm gold-peach (the amber sun lifted a quarter of the way to white)
    const ct = FW ? FW.cloudLit : (DL.sky ? [1.0, 1.0, 1.0] : [1.12, 0.82, 0.66]);   // look 18: white tops (sunset: coral-peach)
    C.lit[0] = (sc.r * 0.75 + 0.25) * k * ct[0]; C.lit[1] = (sc.g * 0.75 + 0.25) * k * ct[1]; C.lit[2] = (sc.b * 0.75 + 0.25) * k * ct[2];   // pass 6b: coral-peach tops
    const zen = skyRadiance({ x: 0, y: 1, z: 0 }, sun, params, { sunDisc: 0, clouds: false });
    // sunset pass: cool slate-blue undersides (#4f5f80 chroma at the old base luminance, plus the twilight zenith)
    const ls = lum(C.lit) * (FW ? 0.28 : 0.20), sl = FW ? FW.cloudShade : (DL.sky ? [0.12, 0.14, 0.18] : [0.17, 0.11, 0.12]), sL = lum(sl);   // look 18: blue-grey bases   // pass 6b: soft rose-grey undersides (pass 6 mauve read purple)
    C.shade[0] = ls * sl[0] / sL * 0.9 + zen[0] * 0.12; C.shade[1] = ls * sl[1] / sL * 0.9 + zen[1] * 0.12; C.shade[2] = ls * sl[2] / sL * 0.9 + zen[2] * 0.12;
    syncCloudUniforms();

    const hor = awayFromSunMean(1.0, sun, state.bearing, params);       // just above the skyline
    const fog = awayFromSunMean(2.0, sun, state.bearing, params);       // what sits behind 10–25 km hills
    setLin(horizonRadiance, hor); setLin(zenithRadiance, zen);
    setLin(horizonColor, toneMap(hor, ex, DAY_TM));
    setLin(zenithColor, toneMap(zen, ex, DAY_TM));
    const fogD = toneMap(fog, ex, DAY_TM);
    if (DL.haze != null) {   // look 18: cool-blue aerial haze (#a6bfd4) over the distant ridges
      const hz = new THREE.Color(DL.haze), k = DL.hazeMix ?? 1;
      fogD[0] += (hz.r - fogD[0]) * k; fogD[1] += (hz.g - fogD[1]) * k; fogD[2] += (hz.b - fogD[2]) * k;
    }
    setLin(fogColor, fogD);

    // bake ground: the lake seen from above under this sky — a dark teal near the hemi bounce colour
    // (raw radiance, like the rest of the bake): the hemi ground colour scaled by the zenith luminance
    if (bakeMat.uniforms.uGround) {
      const gz = rig.hemiGround, kz = 1.2 * Math.max(lum(zen), 0.02);
      bakeMat.uniforms.uGround.value.set(gz.r * kz, gz.g * kz, gz.b * kz);
    }
  }

  function setSun(elevDeg = state.elevation, bearingDeg = state.bearing) {
    state.elevation = elevDeg; state.bearing = bearingDeg;
    sunDirection(elevDeg, bearingDeg, sunDir);
    U.sunPosition.value.copy(sunDir);
    recomputeColors();
    dirty = true;
    if (baked) bakeEnvironment();   // keep an already-used envTexture in step with the sun
    return api;
  }

  function bakeEnvironment() {
    if (!dirty && envRT) return envRT.texture;
    if (!canPMREM || bakeFailed) return null;
    try {
      if (!pmrem) pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromScene(bakeScene, 0, 0.1, 1000);
      if (!rt || !rt.texture) throw new Error('no render target');
      if (envRT) envRT.dispose();
      envRT = rt;
      envRT.texture.name = 'atm.env';
      dirty = false; baked = true;
      return envRT.texture;
    } catch (e) {
      bakeFailed = true;   // don't retry every frame (e.g. node / no WebGL)
      if (typeof console !== 'undefined') console.warn('atmosphere: PMREM bake failed', e && e.message);
      return null;
    }
  }

  function setExposure(e) { rig.exposure = e; recomputeColors(); return api; }

  // the cloud layer sits at a fixed height over the lake: it scrolls with the camera's xz (parallax) and
  // drifts with the upper wind. Absolute time, so a second update() in the same frame changes nothing.
  // look pass 01: tOverride (s) pins the cloud drift, so the dev screenshot views (?view=) repeat exactly
  function update(camera, tOverride) {
    if (!camera) return;
    sky.position.copy(camera.position);
    const t = Number.isFinite(tOverride) ? tOverride : (nowMs() - state.t0) / 1000;
    C.offset[0] = camera.position.x + P.cloudDrift[0] * t;
    C.offset[1] = camera.position.z + P.cloudDrift[1] * t;
    U.uCloudOffset.value.set(C.offset[0], C.offset[1]);
  }

  function setVisible(v) { sky.visible = !!v; }

  const clouds = {
    get coverage() { return C.cov; },
    /** 0 = clear … 1 = overcast; re-bakes an environment that is in use */
    setCoverage(v) {
      C.cov = clamp(Number(v) || 0, 0, 1);
      C.thresh = cloudThreshold(C.cov, octaves);
      recomputeColors();
      dirty = true;
      if (baked) bakeEnvironment();
      return api;
    },
    get height() { return C.height; },
    get drift() { return P.cloudDrift; },
  };

  function dispose() {
    if (sky.parent) sky.parent.remove(sky);
    sky.geometry.dispose(); sky.material.dispose();
    bakeMesh.geometry.dispose(); if (bakeMat !== sky.material) bakeMat.dispose();
    if (envRT) envRT.dispose();
    if (pmrem) pmrem.dispose();
    envRT = null; pmrem = null; baked = false; dirty = true;
  }

  const api = {
    sky, sunDir, setSun, bakeEnvironment,
    get envTexture() { return envRT ? envRT.texture : null; },
    horizonColor, zenithColor, fogColor, horizonRadiance, zenithRadiance,
    get fogDensity() { return P.fogDensity; },
    set fogDensity(v) { P.fogDensity = v; },
    rig, params, clouds, setExposure, update, setVisible, dispose,
    quality: LOW ? 'low' : 'high',
    get elevation() { return state.elevation; },
    get bearing() { return state.bearing; },
    /** displayed (tone-mapped, linear) sky colour in a world direction — for debugging/matching */
    colorAt(dir, target = new THREE.Color(), o = {}) {
      const d = dir.clone ? dir.clone().normalize() : dir;
      return setLin(target, toneMap(skyRadiance(d, sunDir, params, o), rig.exposure, DAY_TM));
    },
    /** FogExp2 transmittance at a world distance */
    transmittance(d) { return Math.exp(-Math.pow(P.fogDensity * d, 2)); },
  };

  setSun(P.elevation, P.bearing);
  return api;
}
