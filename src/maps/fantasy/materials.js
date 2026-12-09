// materials.js — the fantasy maps' shaders. One flexible lit prop shader (fxMaterial, features picked by defines),
// the sky dome, the water, the wind particles and the boat's trail. All share the map's uniform objects (core.js),
// do their own exp2 height fog, tone-map through three's chunks, and wrap instanced props round the boat.
import * as THREE from 'three';
import { NOISE_GLSL, SKY_GLSL, FOG_GLSL } from './core.js';

const TAIL = /* glsl */`
  if (any(isnan(gl_FragColor)) || any(isinf(gl_FragColor))) gl_FragColor = vec4(0.0);   // one bad pixel must not blank the bloom
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;
// ultra: the same, plus an HDR overdrive (hdrAdd, linear) added after tone mapping. ACES tops out at 1.0, so only
// what is added here passes the ultra bloom threshold (~1.02): true emitters bloom, the sky and lit surfaces never do.
const TAIL_HDR = /* glsl */`
  if (any(isnan(gl_FragColor)) || any(isinf(gl_FragColor))) gl_FragColor = vec4(0.0);
  #include <tonemapping_fragment>
#ifdef ULTRA
  gl_FragColor.rgb += clamp(hdrAdd, 0.0, 8.0);
#endif
  #include <colorspace_fragment>`;

// ---------------------------------------------------------------------------------------------------------------
// fxMaterial: stylised lit props. features (defines): BARK, MOSS, VEINS, PULSE, IRID, ICE, WINDOWS, LEAF, GRAD, GLOW,
// BEAM (light shaft), RADIAL (ribs), METAL, SWAY, STRATA, CORAL, SPECKLE, WET (dark wet rim at the waterline),
// FROND (palm/fern frond cards), STRAND (hanging moss fibres), RIPPLE (rings on the water round a root), POOL (sun spot
// on the water), SALT (salt crust with hex cracks on up-facing faces), FAR (horizon backdrop: no wrap-seam fade),
// DETAIL (multi-octave bump and patchy roughness, from o.detail). o.detail[3] (roughness) also sets the sun highlight.
// params / params2: per-feature numbers (see each block). SWAY leans with the shared wind (uWind).
const FX_VS = /* glsl */`
uniform float uTime; uniform vec2 uWrapC; uniform float uWrapT; uniform vec3 uSway; uniform vec3 uWind;
// Dreaming River (voyage.js): the slot's river line (z = o.x + Σ a sin(k x + p)), half-width o.y (0: no parting), breath (m)
uniform vec3 uRivA; uniform vec3 uRivK; uniform vec3 uRivP; uniform vec2 uRivO; uniform float uBreath;
uniform vec4 uSeam;   // the reach's x range: props sink into the water over the last 55 m at either end (no hard cut)
varying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec2 vUv; varying vec3 vIC; varying float vSeed;
void main(){
  vec3 p = position; vec3 n = normal; float seed = 0.0; vec3 swayOff = vec3(0.0);
#ifdef USE_INSTANCING
  seed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
#endif
#ifdef SWAY
  float h = clamp(p.y / (abs(uSway.z) < 0.001 ? 0.001 : uSway.z), 0.0, 1.0);   // z < 0: hangs down from y = 0
  float ph = uTime * uSway.y + seed * 6.2831;
  vec2 sw = vec2(sin(ph), cos(ph * 0.83 + 1.3) * 0.7) * uSway.x;
  sw += uWind.xz * uSway.x * (0.45 + 0.25 * sin(uTime * 0.7 + seed * 11.0)) * (1.0 + uWind.y);   // lean downwind, gusting
  swayOff = vec3(sw.x, 0.08 * dot(sw, sw), sw.y) * h * h;      // world space, so it follows the wind whatever the instance turn
#endif
  vec4 w = vec4(p, 1.0);
#ifdef USE_INSTANCING
  w = instanceMatrix * w; n = mat3(instanceMatrix) * n;
#endif
  w = modelMatrix * w; n = mat3(modelMatrix) * n; w.xyz += swayOff;
#ifdef USE_INSTANCING
  { vec3 o = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
    if (uWrapT > 0.0) { vec2 sh = uWrapT * floor((o.xz - uWrapC) / uWrapT + 0.5); w.xz -= sh; o.xz -= sh; }
    if (uRivO.y > 0.0) {   // part the river: props whose root lands in the channel slide out to its banks (order kept)
      float d = o.z - (uRivO.x + dot(uRivA, sin(uRivK * o.x + uRivP))), ad = abs(d);
      w.z += sign(d) * (ad < 2.0 * uRivO.y ? uRivO.y - 0.5 * ad : 0.0);
    } }
#endif
#ifndef FAR
  if (uBreath > 0.0) w.xyz += normalize(n) * uBreath * sin(uTime * 0.85 + dot(w.xz, vec2(0.013, 0.017)) + w.y * 0.045);
  if (uSeam.w > 0.5) {
    float baseY = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
#ifdef USE_INSTANCING
    baseY = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).y;
#endif
    float din = min(w.x - uSeam.x, uSeam.y - w.x);
    float tp = smoothstep(0.0, 55.0, din);
    w.y = baseY - 6.0 * (1.0 - tp) + (w.y - baseY) * mix(0.0, 1.0, tp);   // sinks below its water line at the reach's ends
  }
#endif
#ifdef USE_INSTANCING_COLOR
  vIC = instanceColor;
#else
  vIC = vec3(1.0);
#endif
  vW = w.xyz; vN = normalize(n); vL = position; vUv = uv; vSeed = seed;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FX_FS = /* glsl */`
uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uAmbSky; uniform vec3 uAmbGround;
uniform vec3 uColor; uniform vec3 uColor2; uniform vec3 uEmissive; uniform vec3 uEmissive2; uniform vec3 uRim;
uniform vec4 uParams; uniform vec4 uParams2; uniform vec4 uDetail; uniform float uRimPow; uniform float uAlpha; uniform float uSpec;
uniform vec2 uWrapC; uniform float uWrapT;
uniform vec4 uSeam;   // Dreaming River: x, y = the slot's reach (world x), z = its weight (FAR backdrops), w = 1 on
uniform float uWaterY;   // the water's height under these props (0 for a lone map): rock darkens just above it
uniform vec4 uPsy; uniform vec3 uPsyO;   // Dreaming River psychedelia: x strength (0 off), y pulse radius (m), z hue shift, w pulse fade; O pulse origin
#ifdef ULTRA
uniform vec4 uUltra; uniform vec4 uCaus; uniform vec3 uZenith; uniform vec3 uHorizon;
uniform vec4 uUltraD;   // surface detail: x scale /m, y bump depth (m), z..w dry roughness range
uniform vec4 uUltraR;   // x roughness override (0 keep the material's, 1 use the dry range), y wet-band height (m), z fake SSS, w snow caps
#endif
#ifdef STYLIZED
uniform vec3 uShadowTint; uniform vec4 uStyl;   // x rim strength, y shadow-tint strength
#endif
${FOG_GLSL}
${NOISE_GLSL}
varying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec2 vUv; varying vec3 vIC; varying float vSeed;
// the seam between two worlds: noisy edge (discard past it) and how near this pixel is to it (0..1) for a thin-film glow
float seamEdge(){
  if (uSeam.w < 0.5) return 0.0;
#ifdef FAR
  vec3 v = normalize(vW - cameraPosition);
  float h = fbm2g(v.xz * 5.0 + vec2(v.y * 9.0, uTime * 0.02));
  if (h > uSeam.z) discard;
  return 1.0 - smoothstep(0.0, 0.05, uSeam.z - h);
#else
  float nz = (fbm2g(vW.zy * 0.05) - 0.5) * 6.0;
  float s = min(vW.x - uSeam.x, uSeam.y - vW.x) + nz;
  if (s < 0.0) discard;
  if (fbm2g(vW.xz * 0.06 + vW.y * 0.04) > smoothstep(0.0, 55.0, s) * 1.15) discard;   // and dissolves organically as it goes
  return 1.0 - smoothstep(0.0, 9.0, s);
#endif
}
// bump from a scalar height (metres) without tangents: screen-space derivatives (Mikkelsen)
vec3 bumpN(vec3 N, vec3 p, float h){ vec3 dx = dFdx(p), dy = dFdy(p); float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1); vec3 g = sign(det) * (hx * r1 + hy * r2);
  return normalize(abs(det) * N - g); }
void main(){
  float seam = seamEdge();
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW); float ndv = clamp(dot(N, V), 0.0, 1.0);
  vec3 base = uColor * vIC; vec3 emi = uEmissive; float alpha = uAlpha; float spec = uSpec; float rough = uDetail.w;
  vec3 hdrAdd = vec3(0.0), glint = vec3(0.0);
#ifdef GRAD
  base = mix(uColor, uColor2, smoothstep(uParams.z, uParams.w, vL.y)) * vIC;   // z..w: local height range
#endif
#ifdef BARK
  // organicTube uv: x metres along the wood, y turns round it. params.x fissures per turn, .y bump depth (m)
  { float a = vUv.y * 6.2831853, rr = uParams.x / 6.2831853;
    vec3 bp = vec3(cos(a) * rr, sin(a) * rr, vUv.x * 0.09 + vSeed * 7.0);
    float plate = 1.0 - abs(2.0 * fbm3g(bp) - 1.0);                                   // ridged bark plates, long along the grain
    float grain = vn3(vec3(cos(a) * rr * 3.3, sin(a) * rr * 3.3, vUv.x * 0.8));      // fine fibre streaks
    float knot = smoothstep(0.72, 0.9, vn3(bp * vec3(0.35, 0.35, 2.5) + 4.0));
    float bh = plate * 0.72 + grain * 0.28 - knot * 0.35;
    float fiss = 1.0 - smoothstep(0.06, 0.34, plate);
    base *= (0.5 + 0.62 * bh) * (1.0 - 0.55 * fiss);
    base *= mix(vec3(1.0), vec3(1.12, 1.03, 0.84), vn3(bp * 0.3 + 9.0));                // warm and grey patches
    N = bumpN(N, vW, bh * uParams.y); }
#endif
#ifdef MOSS
  // painterly moss: patches on up-facing wood, broken by a two-scale dapple, emerald to gold, a faint glint at most
  { float up = smoothstep(-0.3, 0.75, N.y);
    float patchy = fbm2g(vW.xz * 0.09 + vW.y * 0.07);
    float dap = vn2(vW.xz * 1.3 + vW.y * 1.7) * 0.6 + vn2(vW.xz * 4.3 - vW.y * 3.1) * 0.4;
    float m = smoothstep(0.5, 0.68, patchy + 0.22 * up - 0.08) * smoothstep(0.28, 0.62, dap)
            * (1.0 - smoothstep(uParams2.x, uParams2.y, vW.y)) * smoothstep(uParams2.w, uParams2.w + 1.9, vW.y);   // params2.w: lowest moss (m)
    vec3 mc = mix(uColor2, uColor2 * vec3(1.85, 1.5, 0.55), smoothstep(0.55, 0.88, dap));
    base = mix(base, mc * (0.7 + 0.5 * dap), m * 0.9);
    emi += uEmissive2 * m * smoothstep(0.78, 0.97, dap); }
#endif
#ifdef WET
  // wet wood at the waterline: dark, a little green, glossy; params2.z rim height (m)
  { float edge = uParams2.z * (0.75 + 0.5 * vn2(vW.xz * 0.35 + vW.y * 0.2));
    float wet = 1.0 - smoothstep(-0.2, edge, vW.y);
    float algae = smoothstep(0.0, 0.25, vW.y) * (1.0 - smoothstep(0.25, 0.7, vW.y));
    base *= mix(1.0, 0.36, wet); base = mix(base, base * vec3(0.8, 1.05, 0.75), wet * 0.5 + algae * 0.4);
    if (vW.y < 0.0) base *= 0.55;
    spec += wet * 0.55; rough = mix(rough, 0.14, wet); }
#endif
#ifdef DETAIL
  // multi-octave surface detail: a world-space bump (uDetail.x per metre, .y depth in m) and patchy roughness
  // (.w base 0 glossy .. 1 matte, .z how much it varies), so faces catch the sun crisply instead of looking flat
  { vec3 q = vW * uDetail.x; float h = fbm3g(q) * 0.58 + vn3(q * 4.1 + 3.0) * 0.28 + vn3(q * 13.7 + 7.0) * 0.14;
    N = bumpN(N, vW, h * uDetail.y);
    rough = clamp(uDetail.w + (vn3(q * 0.31 + 5.0) - 0.5) * uDetail.z * 2.0, 0.03, 1.0);
    base *= 0.88 + 0.24 * h; }
#endif
#ifdef STRATA
  { // sandstone strata: crisp layers of orange, violet and teal stone, each layer its own shade, with thin opal seams
    float b = vW.y * uParams.x + fbm2g(vW.xz * 0.008) * 2.5 + sin(vW.x * 0.006) * 1.2;
    float id = floor(b), f = fract(b), h = fh2(vec2(id, 3.7));
    vec3 teal = mix(uColor2, vec3(0.16, 0.5, 0.52), 0.75);
    vec3 band = h < 0.45 ? uColor : (h < 0.8 ? uColor2 : teal);
    band *= 0.75 + 0.45 * fh2(vec2(id, 9.1)) + 0.12 * smoothstep(0.0, 1.0, f);
    float seam = 1.0 - smoothstep(0.0, 0.07, min(f, 1.0 - f));
    vec3 opal = hue3(fract(id * 0.13 + dot(vW.xz, vec2(0.0005)) + uTime * 0.01)) * 0.9;
    base = mix(band, opal, seam * uParams.y) * (0.85 + 0.25 * vn2(vW.xz * 0.2 + vW.y * 0.6));
#ifdef ULTRA
    // sedimentary grain and vertical erosion streaks (stretched noise down the faces)
    float hz = dot(vW.xz, vec2(0.37, 0.93)) + dot(vW.xz, vec2(-0.93, 0.37)) * 0.35;
    float streak = vn2(vec2(hz * 0.85, vW.y * 0.035)) * 0.65 + vn2(vec2(hz * 3.1, vW.y * 0.09 + 4.0)) * 0.35;
    base *= 1.0 - 0.28 * smoothstep(0.45, 0.85, streak) * (1.0 - smoothstep(0.6, 0.95, abs(normalize(vN).y)));
    base *= 0.9 + 0.2 * vn3(vW * 3.7);
#endif
  }
#endif
#ifdef SPECKLE
  base *= 0.85 + 0.3 * vn2(vW.xz * 1.7 + vW.y);
#endif
#ifdef SALT
  // salt crust: color2 on up-facing faces, broken by hex-ish cracks (params2.x cells per metre) and a crusty grain
  { float top = smoothstep(0.25, 0.85, N.y);
    vec2 c = cell2(vW.xz * uParams2.x + 7.0); float crack = 1.0 - smoothstep(0.0, 0.07, c.y);
    float grain = vn2(vW.xz * 2.7 + vW.y * 3.1) * 0.6 + vn2(vW.xz * 9.0) * 0.4;
    base = mix(base, uColor2 * (0.8 + 0.3 * grain), top * smoothstep(0.25, 0.55, grain + 0.3 * top));
    base *= 1.0 - 0.5 * crack * top;
    spec += top * 0.25 * grain; }
#endif
#ifdef RADIAL
  { float a = atan(vL.z, vL.x); float rr = length(vL.xz);   // ribs from the centre (lily pads, flowers): params2.x rib count
    base *= 0.82 + 0.3 * smoothstep(0.85, 1.0, abs(sin(a * uParams2.x * 0.5))) * smoothstep(0.1, 0.5, rr) + 0.12 * vn2(vL.xz * 2.0); }
#endif
#ifdef LEAF
  { vec2 q = vUv * uParams.x; vec2 c = cell2(q + vSeed * 3.0);
    float leaf = smoothstep(0.62, 0.35, c.x) * smoothstep(0.0, 0.08, c.y);
    float edge = 1.0 - length(vUv - 0.5) * 1.7;
    if (leaf * edge < 0.12) discard;
    base *= mix(0.65, 1.2, fh2(floor(q + vSeed * 3.0))); base = mix(base, uColor2, fh2(floor(q) + 9.0) * 0.55); }
#endif
#ifdef FROND
  // a frond card: uv.x across (rib at 0.5), uv.y from the hub to the tip. params.x leaflets along it
  { float y = vUv.y, x = abs(vUv.x - 0.5) * 2.0;
    float env = pow(sin(3.14159 * min(y * 1.08, 1.0)), 0.6) * (0.85 + 0.15 * vn2(vec2(y * 9.0, vSeed * 7.0)));
    float f = y * uParams.x - x * 1.1 + vSeed * 3.0, q = fract(f), id = floor(f);
    float leaflet = step(q, 0.74 - 0.25 * x * x) * step(x, env);
    if (leaflet < 0.5 && x > 0.05) discard;
    float tone = fh2(vec2(id, vSeed * 9.0));
    base = mix(uColor, uColor2, clamp(y * 0.75 + x * 0.35 + (tone - 0.5) * 0.5, 0.0, 1.0)) * vIC;
    base *= 0.72 + 0.4 * tone + 0.18 * vn2(vec2(id * 1.7, x * 6.0));
    base *= 0.8 + 0.2 * smoothstep(0.0, 0.25, x); }
#endif
#ifdef STRAND
  // hanging moss: fibres across uv.x, each its own length down uv.y (0 at the top). params.x fibres per strand
  { float x = vUv.x, y = vUv.y;
    float f = x * uParams.x + 1.4 * vn2(vec2(x * 2.5, y * 3.0 + vSeed * 5.0)), id = floor(f), fx = fract(f);
    float len = 0.3 + 0.7 * fh2(vec2(id, vSeed * 13.0)), k = y / len;
    if (k > 1.0 || abs(fx - 0.5) > mix(0.36, 0.08, k)) discard;
    base *= 0.65 + 0.55 * fh2(vec2(id, 3.0));
    base = mix(base, uColor2, smoothstep(0.25, 1.0, k) * 0.75);
    emi = uEmissive * smoothstep(0.6, 1.0, k); }
#endif
#if defined(ULTRA) && !defined(GLOW) && !defined(BEAM) && !defined(RIPPLE) && !defined(POOL) && !defined(ADDITIVE)
  // ultra surface pass: crisp world-space micro grain (solid 3D noise: seamless on any face, no triplanar blend needed),
  // dry roughness broken up by world noise, and a dark glossy wet band at the waterline
  { vec3 q = vW * uUltraD.x;
#if !defined(DETAIL) && !defined(LEAF) && !defined(FROND) && !defined(STRAND) && !defined(STYLIZED)
    float h = vn3(q) * 0.5 + vn3(q * 2.71 + 1.3) * 0.3 + vn3(q * 7.93 + 4.1) * 0.2;
    N = bumpN(N, vW, h * uUltraD.y * (1.0 - smoothstep(25.0, 140.0, length(cameraPosition - vW))));   // fades before it can alias
    base *= 0.92 + 0.16 * h;
#endif
    rough = clamp(mix(rough, mix(uUltraD.z, uUltraD.w, vn3(vW * 0.23 + 9.0)), uUltraR.x), 0.03, 1.0);
    float wet = (1.0 - smoothstep(0.0, uUltraR.y, vW.y - 0.25 * (vn2(vW.xz * 0.45) - 0.5) * uUltraR.y)) * step(0.01, uUltraR.y) * smoothstep(-2.0, -0.3, vW.y);   // below that the water itself shades it
#ifdef STYLIZED
    base *= mix(1.0, 0.7, wet);   // stylized: a darker waterline band only, never glossy
#if !defined(METAL) && !defined(IRID) && !defined(ICE)
    rough = max(rough, 0.85 + 0.15 * vn3(vW * 0.11)); spec *= 0.6;   // matte everything but crystal, glass and metal
#endif
#else
    base *= mix(1.0, 0.6, wet); rough = mix(rough, 0.22, wet); spec = mix(spec, max(spec, 0.45), wet);
#endif
    ndv = clamp(dot(N, V), 0.0, 1.0); }
#endif
  vec3 L = normalize(uSunDir);
  float dif = max(dot(N, L), 0.0);
#if defined(LEAF) || defined(FROND) || defined(STRAND)
  dif = max(dif, max(dot(-N, L), 0.0) * 0.8);           // light through the leaves
#endif
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5);
#ifdef ULTRA
  // image-based ambient (cheap): the map's own sky gradient tints the fill, at the fill's brightness, so faces pick up
  // coloured sky / horizon bounce instead of a flat hemisphere
  { vec3 sk = N.y > 0.0 ? mix(uHorizon, uZenith, smoothstep(0.0, 0.9, N.y)) : mix(uHorizon, uAmbGround, smoothstep(0.0, 0.6, -N.y));
    float la = dot(amb, vec3(0.3333)), ls = max(dot(sk, vec3(0.3333)), 1e-3);
    amb = mix(amb, sk * (la / ls), 0.4); }
#endif
#ifdef STYLIZED
  // painterly key light: N·L through a tight soft step (clean lit / shadow planes, not cel bands, not mud), and the
  // shadow side tinted toward the map's shadow hue at the fill's brightness, so shadows stay coloured, never grey
  float ndlS = dot(N, L);
#if defined(LEAF) || defined(FROND) || defined(STRAND)
  ndlS = max(ndlS, -ndlS * 0.8);
#endif
  float litS = smoothstep(-0.08, 0.22, ndlS);
  float la = dot(amb, vec3(0.3333)), lt = max(dot(uShadowTint, vec3(0.3333)), 1e-3);
  vec3 shadowAmb = mix(amb, uShadowTint * (la / lt) * 1.1, uStyl.y);
  vec3 col = base * (shadowAmb + (uSunCol * 0.95 + amb * 0.12) * litS);
#else
  vec3 col = base * (amb + uSunCol * (dif * 0.85 + 0.15 * smoothstep(-0.3, 0.6, dot(N, L))));
#endif
  vec3 H = normalize(L + V);
  { float sp = mix(420.0, 14.0, rough);                                  // roughness sets the highlight's size, (sp + 8) / 56 keeps its energy
    col += uSunCol * spec * pow(max(dot(N, H), 0.0), sp) * (sp + 8.0) / 56.0;
#ifdef ULTRA
    glint = uSunCol * spec * pow(max(dot(N, H), 0.0), 1400.0) * (1.0 - smoothstep(0.15, 0.55, rough)) * 2.5;   // sharp HDR sun glints on glossy facets
#endif
    vec3 Rv = reflect(-V, N); float fr = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
#ifdef ULTRA
    vec3 envR = Rv.y > 0.0 ? mix(uHorizon, uZenith, smoothstep(0.0, 0.8, Rv.y)) : mix(uHorizon, uAmbGround, smoothstep(0.0, 0.3, -Rv.y));
    col += envR * spec * (1.0 - rough) * fr * 0.9; }   // glossy reflection of the map's real sky
#else
    col += mix(uAmbGround, uAmbSky * 1.6, smoothstep(-0.25, 0.6, Rv.y)) * spec * (1.0 - rough) * fr * 0.7; }   // glossy sky sheen
#endif
#ifdef ICE
  { float back = pow(max(dot(V, -L), 0.0), 3.0); float th = pow(1.0 - ndv, 2.0);
    vec3 deep = uColor * 0.35, bright = uColor2;
    col = mix(deep, bright, th) * (amb * 1.6 + uSunCol * 0.4) + bright * back * 0.9 * uSunCol;
    vec2 f = cell2(vW.xz * 0.08 + vW.y * 0.05); col += uRim * pow(f.y, 0.3) * 0.08;
    col += uSunCol * pow(max(dot(N, H), 0.0), 220.0) * 2.0;
#ifdef ULTRA
    glint += uSunCol * pow(max(dot(N, H), 0.0), 1800.0) * 2.0;
    // fake subsurface scattering: cyan light leaking through thin edges and back-lit faces, then matte snow on top
    col += uColor2 * (pow(1.0 - ndv, 3.0) * 0.5 + back * 0.8) * (amb + uSunCol * 0.5) * uUltraR.z;
    { vec3 G = normalize(vN); float snow = smoothstep(0.55, 0.8, G.y) * uUltraR.w;
      col = mix(col, vec3(0.93, 0.96, 1.0) * (amb * 1.1 + uSunCol * (0.25 + 0.75 * dif)), snow); }
#endif
  }
#endif
#ifdef METAL
  { vec3 R = reflect(-V, N); float sky = smoothstep(-0.2, 0.8, R.y);
    float sp = mix(500.0, 20.0, rough);
    col = base * (amb * 0.6 + mix(uAmbGround, uAmbSky * 2.0, sky) * (1.0 - 0.6 * rough)) + uSunCol * mix(base, vec3(1.0), 0.3) * 2.5 * pow(max(dot(R, L), 0.0), sp) * (sp + 8.0) / 68.0; }
#endif
#ifdef IRID
  { vec3 tf = thinFilm(uParams.x * (0.6 + 0.4 * fbm2g(vW.xz * 0.05 + vW.y * 0.03)) + uTime * 0.03, ndv);
    col = mix(col, tf * (amb * 1.5 + uSunCol * (0.4 + dif)), uParams.y * mix(1.0, pow(1.0 - ndv, 2.5), uParams.w));   // .w = 1: film only at grazing angles
    col += tf * pow(1.0 - ndv, 3.0) * uParams.z + uSunCol * pow(max(dot(N, H), 0.0), 90.0) * 1.5;
#ifdef ULTRA
    glint += tf * uSunCol * pow(max(dot(N, H), 0.0), 900.0) * 1.5;   // rainbow-edged glints off the film
#endif
  }
#endif
#if defined(VEINS) && defined(SOFTBANDS)
  // painterly glow: broad soft bands of light along the noise's mid contour (no thin lines), the hue sliding across
  // each band; params.x noise scale /m, .y band width, .z waterline falloff (m), .w pulse speed
  { vec3 q = vW * uParams.x * 0.5 + vec3(0.0, uTime * 0.03, 0.0);
    float n = fbm3g(q), n2 = fbm3g(q * 0.37 + 7.3), w = 0.03 + uParams.y * 0.8;
    float band = smoothstep(0.5 - w, 0.5, n) * (1.0 - smoothstep(0.5, 0.5 + w * 1.8, n));
    band = pow(band, 1.6) * (0.55 + 0.45 * smoothstep(0.3, 0.7, n2));
    float wl = exp(-max(vW.y, 0.0) / max(uParams.z, 0.1));
    float pulse = 0.75 + 0.25 * sin(uTime * uParams.w - vW.y * 0.1 + vSeed * 6.0);
    emi += mix(uEmissive, uEmissive2, smoothstep(0.25, 0.75, n2)) * band * wl * pulse * 1.25; emi -= uEmissive; }
#elif defined(VEINS)
  { float n = fbm3g(vW * uParams.x + vec3(0.0, uTime * 0.05, 0.0));
    // thin crack lines of steady world width: distance to the n=0.5 contour in metres, not in noise units,
    // so flat stretches of noise don't fill in as glowing blobs
    float pw = length(fwidth(vW)) + 1e-5; float dm = abs(n - 0.5) * pw / (fwidth(n) + 1e-5);
    float th = uParams.y * 20.0;
    float v = 1.0 - smoothstep(th * 0.4, th + pw * 0.7, dm) + exp(-dm / (th * 3.0)) * 0.3;
    float wl = exp(-max(vW.y, 0.0) / max(uParams.z, 0.1));
    float pulse = 0.6 + 0.4 * sin(uTime * uParams.w - vW.y * 0.15 + vSeed * 6.0);
#ifdef ULTRA
    // recessed: the rock darkens into a groove round each vein, the glow sits only in its narrow core
    col *= 1.0 - 0.55 * exp(-dm / (th * 4.0)) * wl;
    v = pow(1.0 - smoothstep(th * 0.25, th * 0.8 + pw * 0.5, dm), 1.5) * 1.3 + exp(-dm / (th * 2.0)) * 0.12;
#endif
    emi += mix(uEmissive, uEmissive2, n) * v * wl * pulse * 3.0; emi -= uEmissive; }
#endif
#ifdef WINDOWS
  { emi -= uEmissive;   // the emissive colours light the windows only, not the whole facade
    vec2 g = vUv * uParams.xy; vec2 id = floor(g); vec2 f = fract(g);
    float win = step(0.18, f.x) * step(f.x, 0.82) * step(0.25, f.y) * step(f.y, 0.78);
    float side = 1.0 - smoothstep(0.6, 0.9, abs(N.y));
    float lit = step(uParams.z, fh2(id + vSeed * 17.0)) * (0.7 + 0.3 * sin(uTime * 0.7 + fh2(id) * 40.0));
    col = mix(col, col * 0.6 + uAmbSky * 0.2, win * side);
#ifdef ULTRA
    { // fake interior depth: look through the pane into a room (back wall shifted by the view, side walls and
      // ceiling darker), warm tungsten or cool cyan rooms, blinds and a floor slab occluding part of each pane
      vec3 Gn = normalize(vN); vec3 Tn = normalize(cross(vec3(0.0, 1.0, 0.0), Gn) + vec3(1e-4, 0.0, 0.0)), Bn = vec3(0.0, 1.0, 0.0);
      vec3 vd = -V; float into = max(-dot(vd, Gn), 0.25);
      vec2 pane = (f - vec2(0.5, 0.515)) / vec2(0.64, 0.53);
      vec2 back = pane + vec2(dot(vd, Tn), dot(vd, Bn)) / into * 0.45;
      float walls = 1.0 - smoothstep(0.3, 0.75, max(abs(back.x), abs(back.y)));
      float h1 = fh2(id + 5.1), h2 = fh2(id + 8.7);
      vec3 tone = h1 < 0.55 ? vec3(1.0, 0.66, 0.36) : vec3(0.42, 0.85, 1.0);
      tone = mix(tone, mix(uEmissive, uEmissive2, fh2(id + 3.0)) * 1.6, 0.35);
      float blind = step(pane.y, 0.5) * step(0.5 - h2 * 0.55, pane.y) * (0.6 + 0.4 * step(0.5, fract(pane.y * 22.0)));
      float slab = smoothstep(-0.42, -0.5, back.y);
      float room = (0.35 + 0.65 * walls) * (1.0 - 0.75 * blind) * (1.0 - 0.8 * slab) * (0.8 + 0.4 * fh2(floor(back * 3.0) + id));
      emi += tone * room * win * side * lit * 1.15;
      col += tone * 0.04 * win * side * (1.0 - lit);
    }
#else
    emi += mix(uEmissive, uEmissive2, fh2(id + 3.0)) * win * side * lit;
#endif
    emi *= 1.0 - smoothstep(-0.5, 0.5, -vW.y) * 0.9; }
#endif
#ifdef CORAL
  { float t = smoothstep(uParams.z, uParams.w, vL.y); base = mix(uColor, uColor2, t) * vIC;
    col = base * (amb + uSunCol * dif * 0.6); emi += mix(uEmissive, uEmissive2, t) * (0.6 + 0.4 * sin(uTime * 1.7 + vSeed * 9.0 + vL.y));
    emi *= 0.4 + 0.6 * pow(1.0 - ndv, 1.5); }
#endif
#ifdef PULSE
  emi *= 0.55 + 0.45 * sin(uTime * uParams2.z + vSeed * 6.2831 + vW.y * uParams2.w);
#endif
#if defined(ULTRA) && !defined(ADDITIVE) && !defined(BEAM) && !defined(RIPPLE) && !defined(POOL)
  if (uCaus.x > 0.0 && vW.y < 0.0) {   // sunlight caustics on anything under the surface, fading with depth
    float k = caustics(vW.xz * uCaus.y + N.xz * 0.3, uTime * uCaus.z) * exp(vW.y * uCaus.w) * (0.35 + 0.65 * max(N.y, 0.0));
    col += uSunCol * base * k * uCaus.x * 1.6; }
#endif
  col += uRim * pow(1.0 - ndv, uRimPow);
#ifdef STYLIZED
  col += uFogHor * pow(1.0 - ndv, 3.2) * uStyl.x * smoothstep(-0.2, 0.6, dot(N, L)) * 0.6;   // sky-tinted silhouette rim
#endif
#ifdef GLOW
  col = base * (0.35 + 0.65 * pow(1.0 - ndv, 1.2)) + emi;
  alpha *= 0.35 + 0.65 * pow(1.0 - ndv, 0.8);
#elif defined(BEAM)
  { float h = clamp(vL.y / max(uParams.w, 1.0), 0.0, 1.0);   // light shaft: soft core, fades at both ends; params.x gain, .w length
    float ang = atan(vL.z, vL.x);
    float rays = 0.45 + 0.55 * vn2(vec2(ang * 2.2 + vSeed * 17.0, h * 1.5 - uTime * 0.03));   // finer rays inside the shaft
    float n = 0.55 + 0.45 * vn2(vec2(vW.x * 0.04 + vW.z * 0.03 + uTime * 0.12, vW.y * 0.015 - uTime * 0.05));
    float near = smoothstep(6.0, 40.0, length(cameraPosition - vW));                    // thin out when you sail into one
    col = base * n * rays * uParams.x * (0.75 + 0.25 * sin(uTime * 0.4 + vSeed * 6.2831)) * (0.65 + 0.7 * (1.0 - h)) * near;
    alpha *= pow(ndv, 1.6) * smoothstep(0.0, 0.04, h) * (1.0 - smoothstep(0.5, 1.0, h)) * near; }
#elif defined(RIPPLE)
  // rings spreading on the water round a root: uv on a flat quad. params.x contact radius (0..1 of the half-size),
  // .y rings across, .z speed, .w gain
  { float r = length(vUv - 0.5) * 2.0, ph = (r - uParams.x) * uParams.y - uTime * uParams.z + vSeed * 6.2831;
    float ring = pow(0.5 + 0.5 * cos(ph * 6.2831), 10.0) * smoothstep(uParams.x, uParams.x + 0.05, r) * (1.0 - smoothstep(0.45, 1.0, r));
    float lip = exp(-pow((r - uParams.x) / 0.035, 2.0)) * (0.7 + 0.3 * vn2(vec2(atan(vUv.y - 0.5, vUv.x - 0.5) * 3.0, uTime * 0.6)));
    float k = (ring * (1.0 - r) + lip * 0.8) * uParams.w;
    col = base * k; alpha *= k; }
#elif defined(POOL)
  // a soft sun spot on the water under a shaft. params.x gain
  { float r = length(vUv - 0.5) * 2.0, dap = 0.55 + 0.45 * vn2(vW.xz * 0.35 + vec2(uTime * 0.2, -uTime * 0.13));
    float k = (1.0 - smoothstep(0.15, 1.0, r)) * dap * uParams.x * (0.8 + 0.2 * sin(uTime * 0.4 + vSeed * 6.2831));
    col = base * k; alpha *= k; }
#else
  col += emi;
#endif
#if !defined(FAR) && !defined(ADDITIVE) && !defined(GLOW) && !defined(BEAM) && !defined(RIPPLE) && !defined(POOL)
  { float wet = 1.0 - smoothstep(0.0, 1.5, vW.y - uWaterY); col *= mix(1.0, 0.62, wet * 0.85); }   // wet at the waterline
#endif
  float ff = fogFactor(vW, cameraPosition);
#ifdef ULTRA
  hdrAdd = emi * uUltra.x + glint * min(uUltra.x * 1.4, 1.5);   // true emitters and sun glints only
#endif
#if !defined(ADDITIVE) && !defined(BEAM) && !defined(RIPPLE) && !defined(POOL) && !defined(GLOW)
  if (uPsy.x > 0.0) {   // living contour light: domain-warped bands crawl up every surface, hue-cycling; a light pulse from the raft sweeps them
    float wp = fbm2g(vW.xz * 0.018 + vec2(uTime * 0.011, -uTime * 0.009)) * 16.0 + fbm2g(vW.zy * 0.05 + 3.1) * 4.0;
    // rare and scattered: only a few large patches of the world carry them (soft-edged), each with its own spacing, and
    // only one band in three lights; none on or right round the raft
    float pd = length(vW.xz - uPsyO.xz), ring = exp(-pow((pd - uPsy.y) / 7.0, 2.0)) * uPsy.w;
    float patchM = smoothstep(0.66, 0.74, fbm2g(vW.xz * 0.005 + 17.3)) * smoothstep(8.0, 16.0, pd);
    float h1 = vW.y * mix(0.12, 0.45, fbm2g(vW.xz * 0.003 + 5.0)) + wp - uTime * 0.55;
    float l1 = 1.0 - smoothstep(0.03, 0.03 + fwidth(h1) * 1.5 + 0.02, abs(fract(h1) - 0.5));
    l1 *= 1.0 - smoothstep(0.2, 0.55, fwidth(h1));   // no moire: lines finer than a pixel fade out
    l1 *= step(0.66, fract(sin(floor(h1 + 0.5) * 12.9898) * 43758.5453)) * patchM;
    float beat = 0.75 + 0.25 * sin(uTime * 1.7 + pd * 0.05);
    vec3 hc = hue3(fract(vW.y * 0.011 + wp * 0.03 + uTime * 0.035 + uPsy.z));
    vec3 hc2 = hue3(fract(uPsy.z + 0.5 + ndv * 0.8 + uTime * 0.02));
    float fr = pow(1.0 - ndv, 3.0);
    vec3 psy = hc * (l1 * 0.3 * beat + ring * (0.5 + 1.6 * l1)) + hc2 * fr * 0.1;
    col = col * (1.0 - 0.12 * uPsy.x * l1) + psy * uPsy.x;
#ifdef ULTRA
    hdrAdd += hc * (l1 * 0.25 * beat + ring * (0.6 + 1.8 * l1)) * uPsy.x;
#endif
  }
#endif
#ifndef FAR
  if (uWrapT > 0.0) { vec2 e = abs(vW.xz - uWrapC); ff = max(ff, smoothstep(0.36 * uWrapT, 0.49 * uWrapT, max(e.x, e.y))); }   // hide the wrap seam
#endif
#ifdef ADDITIVE
  col *= 1.0 - ff; alpha *= 1.0 - ff;
#else
  col = mix(col, fogTint(vW, cameraPosition, uSunDir), ff);
#endif
  hdrAdd *= 1.0 - ff;
#if defined(BEAM) || defined(RIPPLE) || defined(POOL)
  hdrAdd = vec3(0.0);
#endif
  gl_FragColor = vec4(col, alpha);
  ${TAIL_HDR}
}`;

// Dreaming River uniforms when a map runs on its own: no seam, no parting, no breath (read-only, shared)
const VOY_OFF = { uSeam: { value: new THREE.Vector4(0, 0, 1, 0) }, uRivA: { value: new THREE.Vector3() }, uRivK: { value: new THREE.Vector3() },
  uRivP: { value: new THREE.Vector3() }, uRivO: { value: new THREE.Vector2() }, uBreath: { value: 0 }, uWaterY: { value: 0 }, uPsy: { value: new THREE.Vector4() }, uPsyO: { value: new THREE.Vector3() } };
export function fxMaterial(U, o = {}) {
  const c = (v, d) => new THREE.Color(v ?? d);
  const defines = {}; for (const f of o.features || []) defines[f] = ''; if (o.additive) defines.ADDITIVE = '';
  if (o.ultraOn || U.stylized) defines.ULTRA = '';
  if (U.stylized) defines.STYLIZED = '';   // stylized visual mode rides on the enhanced (ULTRA) shading path
  const X = o.ultra || {};   // per-material ultra look: { scale, bump, rough: [dry min, max], roughMix, wet, sss, snow }
  const ice = (o.features || []).includes('ICE');
  const m = new THREE.ShaderMaterial({
    name: o.name || 'fantasy.fx',
    defines,
    uniforms: {
      uTime: U.uTime, uSunDir: U.uSunDir, uSunCol: U.uSunCol, uAmbSky: U.uAmbSky, uAmbGround: U.uAmbGround,
      uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight, uWrapC: U.uWrapC, uWrapT: U.uWrapT,
      uWind: U.uWind || { value: new THREE.Vector3() },
      uSeam: U.uSeam || VOY_OFF.uSeam, uRivA: U.uRivA || VOY_OFF.uRivA, uRivK: U.uRivK || VOY_OFF.uRivK, uRivP: U.uRivP || VOY_OFF.uRivP,
      uRivO: U.uRivO || VOY_OFF.uRivO, uBreath: U.uBreath || VOY_OFF.uBreath, uWaterY: U.uWaterY || VOY_OFF.uWaterY, uPsy: U.uPsy || VOY_OFF.uPsy, uPsyO: U.uPsyO || VOY_OFF.uPsyO,
      uColor: { value: c(o.color, 0x888888) }, uColor2: { value: c(o.color2, o.color ?? 0x888888) },
      uEmissive: { value: c(o.emissive, 0x000000) }, uEmissive2: { value: c(o.emissive2, o.emissive ?? 0x000000) },
      uRim: { value: c(o.rim, 0x000000) }, uRimPow: { value: o.rimPow ?? 3 },
      uParams: { value: new THREE.Vector4(...(o.params || [1, 1, 0, 1])) }, uParams2: { value: new THREE.Vector4(...(o.params2 || [0, 1, 1, 0])) },
      uDetail: { value: new THREE.Vector4(...(o.detail || [0.5, 0, 0, 0.9167])) },   // DETAIL: scale /m, bump m, rough variation, rough (0.9167 = the old fixed highlight)
      uAlpha: { value: o.alpha ?? 1 }, uSpec: { value: o.spec ?? 0.15 }, uSway: { value: new THREE.Vector3(...(o.sway || [0, 1, 1])) },
      uUltra: U.uUltra, uCaus: U.uCaus, uHFog: U.uHFog, uZenith: U.uZenith, uHorizon: U.uHorizon,
      uFogNear: U.uFogNear, uFogMid: U.uFogMid, uFogFar: U.uFogFar, uFogHor: U.uFogHor, uFogRange: U.uFogRange, uShadowTint: U.uShadowTint, uStyl: U.uStyl,
      uUltraD: { value: new THREE.Vector4(X.scale ?? 0.9, X.bump ?? 0.025, (X.rough || [0.78, 0.92])[0], (X.rough || [0.78, 0.92])[1]) },
      uUltraR: { value: new THREE.Vector4(X.roughMix ?? 0, X.wet ?? 1.5, X.sss ?? (ice ? 1 : 0), X.snow ?? (ice ? 1 : 0)) },
    },
    vertexShader: FX_VS, fragmentShader: FX_FS,
    side: o.side ?? THREE.FrontSide,
    transparent: !!o.transparent || (o.alpha ?? 1) < 1,
    depthWrite: o.depthWrite ?? !(o.transparent || (o.alpha ?? 1) < 1),
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// sky dome
const SKY_VS = /* glsl */`
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 w = modelMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z = gl_Position.w * 0.99999; }`;
const SKY_FS = /* glsl */`
${NOISE_GLSL}
${SKY_GLSL}
varying vec3 vDir;
void main(){ vec3 c = skyColor(normalize(vDir), 1.0); gl_FragColor = vec4(c, 1.0); ${TAIL} }`;
export function skyMaterial(U) {
  const u = {}; for (const k of ['uZenith', 'uMid', 'uHorizon', 'uBelow', 'uSunDir', 'uSunDisc', 'uSun', 'uNebA', 'uNebB', 'uNebC', 'uNeb', 'uNebAxis', 'uAurA', 'uAurB', 'uAur', 'uCloudLit', 'uCloudDark', 'uCloud', 'uStars', 'uSkyTime']) u[k] = U[k];
  return new THREE.ShaderMaterial({ name: 'fantasy.sky', uniforms: u, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false });
}

// ---------------------------------------------------------------------------------------------------------------
// water: a polar grid round the camera, displaced by the same 14 Gerstner components the boat floats on (waves.js),
// shaded per map: sky reflection (+ optional planar mirror), body colours, foam, and glow effects by weight.
export const NWAVES = 14;
const WATER_VS = /* glsl */`
uniform vec4 uWaveA[${NWAVES}]; uniform vec4 uWaveB[${NWAVES}]; uniform float uWaveT; uniform vec2 uCenter; uniform float uDispFade;
uniform mat4 uReflMatrix;
varying vec3 vW; varying float vR; varying vec4 vRefl; varying float vSlope;
// Dreaming River elevation (voyage.js waterY, mirrored exactly) for the three visible reaches k−1, k, k+1:
// uLiftOn (0 off / 1 on), uLiftX = (x of reach k−1's start, REACH, transition length, the boat's height — subtracted),
// uChA/K/P[i] = reach i's channel (3 sines), uChZ = their z offsets, uBnd[j] = (x, level before, level after, band) of the
// boundaries j = 0..3 (into reaches k−1 .. k+2), uBndF[j] = (before, after, steps, pool)
uniform float uLiftOn; uniform vec4 uLiftX; uniform vec3 uChA[3]; uniform vec3 uChK[3]; uniform vec3 uChP[3]; uniform vec3 uChZ;
uniform vec4 uBnd[4]; uniform vec4 uBndF[4];
float lSmoother(float t){ return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float lStairs(float t, float n, float pool){
  t = clamp(t, 0.0, 1.0) * n; float i = min(floor(t), n - 1.0), f = t - i;
  float u = pool > 0.0 ? clamp((f - pool * 0.5) / (1.0 - pool), 0.0, 1.0) : f;
  return (i + lSmoother(u)) / n;
}
float liftE(vec2 p){
  if (uLiftOn < 0.5) return 0.0;
  float R = uLiftX.y, fi = clamp(floor((p.x - uLiftX.x) / R), 0.0, 2.0); int i = int(fi);
  vec4 b0 = uBnd[0], b1 = uBnd[1], f0 = uBndF[0], f1 = uBndF[1];
  if (i == 1) { b0 = uBnd[1]; b1 = uBnd[2]; f0 = uBndF[1]; f1 = uBndF[2]; }
  else if (i == 2) { b0 = uBnd[2]; b1 = uBnd[3]; f0 = uBndF[2]; f1 = uBndF[3]; }
  // the path's height
  float py = b1.y, band = 30.0;
  if (f1.x > 0.0 && p.x >= b1.x - f1.x) py = b1.y + (b1.z - b1.y) * lStairs((p.x - (b1.x - f1.x)) / (f1.x + f1.y), f1.z, f1.w);
  else if (f0.y > 0.0 && p.x <= b0.x + f0.y) py = b0.y + (b0.z - b0.y) * lStairs((p.x - (b0.x - f0.x)) / (f0.x + f0.y), f0.z, f0.w);
  if (p.x >= b1.x - f1.x - 30.0) band = b1.w; else if (p.x <= b0.x + f0.y + 30.0) band = b0.w;
  // the open water's level: steps inside the transition, at the nearest boundary
  vec4 bn = (p.x - b0.x) < (b1.x - p.x) ? b0 : b1;
  float base = bn.y + (bn.z - bn.y) * lSmoother(clamp((p.x - bn.x) / uLiftX.z + 0.5, 0.0, 1.0));
  // the band of water along the path
  vec3 A = uChA[0], K = uChK[0], P = uChP[0]; float zo = uChZ.x;
  if (i == 1) { A = uChA[1]; K = uChK[1]; P = uChP[1]; zo = uChZ.y; } else if (i == 2) { A = uChA[2]; K = uChK[2]; P = uChP[2]; zo = uChZ.z; }
  float zc = zo + dot(A, sin(K * p.x + P)), m = dot(A * K, cos(K * p.x + P));
  float d = abs(p.y - zc) / sqrt(1.0 + m * m);
  return base + (py - base) * (1.0 - smoothstep(band, band + 26.0, d)) - uLiftX.w;
}
void main(){
  vec2 xz = position.xz + uCenter; float r = length(position.xz);
  float fade = 1.0 - smoothstep(uDispFade * 0.4, uDispFade, r);
  vec3 d = vec3(0.0);
  for (int i = 0; i < ${NWAVES}; i++) { vec4 A = uWaveA[i], B = uWaveB[i]; if (B.x <= 0.0) continue;
    float th = A.z * dot(A.xy, xz) - A.w * uWaveT + B.z; float s = sin(th), c = cos(th);
    d.x -= B.y * A.x * s; d.z -= B.y * A.y * s; d.y += B.x * c; }
  vec3 w = vec3(xz.x, 0.0, xz.y) + d * fade;
  float e0 = liftE(w.xz); w.y += e0;
  vSlope = abs(liftE(w.xz + vec2(1.5, 0.0)) - e0) / 1.5 + abs(liftE(w.xz + vec2(0.0, 1.5)) - e0) / 1.5;   // steep water = white water
  vW = w; vR = r; vRefl = uReflMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const WATER_FS = /* glsl */`
uniform vec4 uWaveA[${NWAVES}]; uniform vec4 uWaveB[${NWAVES}]; uniform float uWaveT; uniform float uTime;
uniform vec3 uSunCol; uniform vec3 uBoat; uniform vec3 uBoatVel;
uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFoam; uniform vec3 uGlowA; uniform vec3 uGlowB; uniform vec3 uGlowC;
uniform vec4 uLook;      // x reflectivity, y fresnel power, z clarity (0 opaque .. 1 glass .. 2 clearer), w chop (detail normal)
uniform vec4 uFx;        // x bio glow, y magma cracks, z caustics/moss, w rings
uniform vec4 uFx2;       // x cloud sea, y wind lanes, z dapple (leaf shadow), w iridescence
uniform vec4 uLanes;     // x dir (rad), y spacing, z width, w drift speed
uniform vec4 uRing;      // xy centre (world, wrapped), z wavelength, w speed
uniform float uMirror; uniform float uSpecPow; uniform float uFoamAmt; uniform float uR0; uniform float uSalt;
uniform vec4 uPsy; uniform vec3 uPsyO;
uniform sampler2D uReflTex;
#ifdef ULTRA
uniform vec4 uUltra; uniform vec4 uCaus;
uniform vec4 uUltraW;      // x micro-normal strength, y reflection distortion, z contact-foam width (m), w contact-foam amount
uniform vec3 uAbsorb;      // Beer-Lambert absorption per metre (rgb)
uniform vec3 uBed;         // lit colour of the shallow bed / submerged geometry seen through the water
uniform sampler2D uDepthTex; uniform vec4 uDepthP;   // opaque-scene depth pre-pass: x on, y near, z far
uniform vec2 uRes; uniform vec3 uCamFwd;
#endif
#ifdef STYLIZED
uniform vec3 uWShallow; uniform vec3 uWMid; uniform vec3 uWDeep; uniform vec4 uStylW;   // 3 bands; x / y band depths (m), z ripple strength
#endif
${FOG_GLSL}
${NOISE_GLSL}
${SKY_GLSL}
varying float vSlope; varying vec3 vW; varying float vR; varying vec4 vRefl;
void main(){
  vec2 xz = vW.xz;
  // analytic Gerstner normal (approximation at the displaced point)
  vec3 g = vec3(0.0); float crest = 0.0;
  for (int i = 0; i < ${NWAVES}; i++) { vec4 A = uWaveA[i], B = uWaveB[i]; if (B.x <= 0.0) continue;
    float th = A.z * dot(A.xy, xz) - A.w * uWaveT + B.z; float s = sin(th), c = cos(th);
    g.x += A.x * A.z * B.x * s; g.z += A.y * A.z * B.x * s; crest += B.x * c * A.z; }
  vec3 N = normalize(vec3(g.x, 1.0, g.z));
  float df = 1.0 - smoothstep(60.0, 900.0, vR);
  if (uLook.w > 0.0) {
    vec2 q = xz * 0.35 + vec2(uTime * 0.3, uTime * 0.17);
    float e = 0.15; float h0 = fbm2g(q), hx = fbm2g(q + vec2(e, 0.0)), hz = fbm2g(q + vec2(0.0, e));
    N = normalize(N + vec3(h0 - hx, 0.0, h0 - hz) * (uLook.w * 6.0 * df));
  }
#ifdef ULTRA
  vec3 hdrAdd = vec3(0.0); float contact = 0.0;
  float wd = 1e4;   // water thickness along the view to the opaque geometry behind it (m); 1e4 = open water
  if (uDepthP.x > 0.5) {
    float d = texture2D(uDepthTex, gl_FragCoord.xy / uRes).x;
    if (d < 0.99999) {
      float zs = (uDepthP.y * uDepthP.z) / ((uDepthP.z - uDepthP.y) * d - uDepthP.z);   // perspective depth → view z (< 0)
      wd = max(-zs - dot(vW - cameraPosition, uCamFwd), 0.0);
    }
  }
#ifdef STYLIZED
  { // stylized: gentle, low-frequency ripples (two broad octaves), not realistic micro-chop
    float dfm = 1.0 - smoothstep(40.0, 1600.0, vR), t = uTime, e = 0.15, h;
    vec2 g = vec2(0.0);
    vec2 q1 = xz * 0.14 + vec2(t * 0.12, t * 0.08), q2 = mat2(0.8, -0.6, 0.6, 0.8) * xz * 0.33 + vec2(-t * 0.18, t * 0.11);
    h = vn2(q1); g += vec2(vn2(q1 + vec2(e, 0.0)) - h, vn2(q1 + vec2(0.0, e)) - h) * 0.7;
    h = vn2(q2); g += vec2(vn2(q2 + vec2(e, 0.0)) - h, vn2(q2 + vec2(0.0, e)) - h) * 0.3;
    N = normalize(N - vec3(g.x, 0.0, g.y) / e * 0.05 * uStylW.z * dfm);
  }
#else
  { // multi-octave micro-normals: three rotated, scrolling octaves at different scales and speeds
    float dfm = 1.0 - smoothstep(40.0, 2200.0, vR), e = 0.08, t = uTime, h;
    vec2 g = vec2(0.0);
    vec2 q1 = xz * 0.55 + vec2(t * 0.31, t * 0.19);
    vec2 q2 = mat2(0.8, -0.6, 0.6, 0.8) * xz * 1.7 + vec2(-t * 0.52, t * 0.37);
    vec2 q3 = mat2(0.28, -0.96, 0.96, 0.28) * xz * 4.6 + vec2(t * 0.83, -t * 0.66);
    h = vn2(q1); g += vec2(vn2(q1 + vec2(e, 0.0)) - h, vn2(q1 + vec2(0.0, e)) - h) * 0.55;
    h = vn2(q2); g += vec2(vn2(q2 + vec2(e, 0.0)) - h, vn2(q2 + vec2(0.0, e)) - h) * 0.3;
    h = vn2(q3); g += vec2(vn2(q3 + vec2(e, 0.0)) - h, vn2(q3 + vec2(0.0, e)) - h) * 0.15;
    N = normalize(N - vec3(g.x, 0.0, g.y) / e * 0.12 * uUltraW.x * dfm);
  }
#endif
  if (uFx.w > 0.0) {   // ripple rings as surface relief (normal only), not painted light
    vec2 dv = xz - uRing.xy; float rd = length(dv) + 1e-3;
    float ph = rd / uRing.z * 6.2831 - uTime * uRing.w;
    N = normalize(N + vec3(dv.x, 0.0, dv.y) / rd * cos(ph) * 0.09 * exp(-rd * 0.0012) * uFx.w);
  }
  if (uSalt > 0.0) {   // salt crust: recessed polygon ridges under the brine, as relief
    vec2 p = xz * 0.22 + 3.0; float ee = 0.02;
    float r0 = smoothstep(0.0, 0.09, cell2(p).y), rx = smoothstep(0.0, 0.09, cell2(p + vec2(ee, 0.0)).y), rz = smoothstep(0.0, 0.09, cell2(p + vec2(0.0, ee)).y);
    N = normalize(N + vec3(rx - r0, 0.0, rz - r0) / ee * 0.05 * uSalt * df);
  }
  { // a subtle Kelvin V behind the boat in the surface normals (the foam trail is drawn separately)
    float spd = length(uBoatVel.xz);
    if (spd > 0.5) {
      vec2 fw = uBoatVel.xz / spd, sd = vec2(-fw.y, fw.x), dv = xz - uBoat.xz;
      float al = -dot(dv, fw), ac = dot(dv, sd);
      if (al > 0.0 && al < 90.0) {
        float arm = abs(ac) - 0.354 * al, wdt = 0.6 + 0.04 * al;
        float k = exp(-arm * arm / (wdt * wdt)) * (1.0 - al / 90.0) * min(spd * 0.08, 0.6);
        N = normalize(N + vec3(sd.x, 0.0, sd.y) * sign(ac) * sin(arm * 3.0 - uTime * 2.0) * k * 0.5);
      }
    }
  }
#endif
  vec3 V = normalize(cameraPosition - vW); float ndv = clamp(dot(N, V), 0.0, 1.0);
  vec3 L = normalize(uSunDir);
  float F = uLook.x * (uR0 + (1.0 - uR0) * pow(1.0 - ndv, uLook.y));
#ifdef ULTRA
  F = uLook.x * (uR0 + (1.0 - uR0) * pow(1.0 - ndv, 5.0));   // Schlick (F0 = uR0, 0.02 for water)
#endif
  vec3 R = reflect(-V, N); R.y = abs(R.y);
#ifdef ULTRA
  float shimmer = 0.0;
  if (uFx.y > 0.0) {   // heat shimmer over lava water: the reflected horizon wavers vertically
    shimmer = sin(xz.x * 0.9 + uTime * 7.0) * sin(xz.y * 0.7 - uTime * 5.3) * uFx.y * (1.0 - ndv);
    R = normalize(R + vec3(0.0, shimmer * 0.012, 0.0));
  }
#endif
  vec3 refl = skyColor(R, 0.0);
  if (uMirror > 0.0) {
    // guard the mirror: behind-camera texels, edge smear and NaN / Inf from the half-float target would
    // otherwise reach the bloom chain and blank the whole frame
    if (vRefl.w > 1e-4) {
      float rdist = 0.03 * df;
#ifdef ULTRA
      rdist = uUltraW.y * (0.35 + 0.65 * df);   // the micro-normals break the mirror up, far ones shimmer
#endif
      vec2 uv = vRefl.xy / vRefl.w + N.xz * rdist;
#ifdef ULTRA
      uv.y += shimmer * 0.006;
#endif
      uv = clamp(uv, vec2(0.001), vec2(0.999));
      vec3 pl = texture2D(uReflTex, uv).rgb;
      if (!(any(isnan(pl)) || any(isinf(pl)))) refl = mix(refl, clamp(pl, 0.0, 16.0), uMirror);
    }
  }
  // body: shallow tint looking down, deep at grazing; a little depth-ish noise
  float body = smoothstep(0.0, 0.9, ndv);
  vec3 col = mix(uDeep, uShallow, body * (0.6 + 0.4 * fbm2g(xz * 0.01)));
  col *= 0.55 + 0.45 * max(dot(N, L), 0.0);
  if (uSalt > 0.0) {    // salt-flat crust under a skin of water: polygon ridges (seen near the boat, looking down)
    vec2 cc = cell2(xz * 0.22 + 3.0); vec2 c2 = cell2(xz * 0.9);
    float ridge = (1.0 - smoothstep(0.0, 0.07, cc.y)) + 0.35 * (1.0 - smoothstep(0.0, 0.05, c2.y));
    float paint = 1.0;
#ifdef ULTRA
    paint = 0.3;   // the relief carries it; only a faint tint is left
#endif
    col = mix(col, uFoam, clamp(ridge, 0.0, 1.0) * uSalt * df * paint);
  }
  float dap = 1.0;
  if (uFx2.z > 0.0) {   // dappled leaf shadow from a canopy overhead
    vec2 q = xz * 0.045 + vec2(uTime * 0.02, -uTime * 0.015);
    dap = mix(1.0, smoothstep(0.38, 0.62, fbm2g(q) + 0.25 * vn2(q * 4.0 + uTime * 0.3)), uFx2.z);
    col *= mix(0.5, 1.15, dap);
  }
#if defined(STYLIZED)
  { // stylized: a clean 3-band depth gradient (shallow / mid / deep) from the depth pre-pass; open water runs mid
    // (looking down) to deep (grazing); thin Voronoi caustic lines in the shallow and mid bands only
    vec3 open = mix(uWMid, uWDeep, smoothstep(0.25, 0.85, 1.0 - ndv));
    float sh = 1.0 - smoothstep(uStylW.x * 0.6, uStylW.x, wd), md = 1.0 - smoothstep(uStylW.y * 0.7, uStylW.y, wd);
    vec3 band = mix(mix(open, uWMid, md), uWShallow, sh);
    if (uCaus.x > 0.0) band += uSunCol * uWShallow * causLayer(xz * uCaus.y * 1.4, uTime * uCaus.z) * uCaus.x * md * 0.7;
    col = band * (0.78 + 0.22 * max(dot(N, L), 0.0)) * dap;
  }
#elif defined(ULTRA)
  { // Beer-Lambert: shallow water over submerged geometry shows the bed (with caustics), deep water keeps its body colour
    vec3 tr = clamp(exp(-wd * uAbsorb), 0.0, 1.0);
    vec3 bed = uBed * (0.55 + 0.45 * max(dot(N, L), 0.0)) * dap;
    if (uCaus.x > 0.0) bed += uSunCol * uBed * caustics(xz * uCaus.y * 1.2 + N.xz * 0.6, uTime * uCaus.z) * uCaus.x * dap;
    col = mix(col, bed, tr * 0.85);
  }
#endif
  vec3 c = mix(col, refl, F);
  c += uSunCol * pow(max(dot(R, L), 0.0), uSpecPow) * (0.6 + 2.5 * F) * dap;
  // foam on steep crests
  float foam = smoothstep(0.55, 1.0, crest * uFoamAmt) * (0.6 + 0.4 * vn2(xz * 1.3 + uTime));
  c = mix(c, uFoam, foam * 0.8);
#if defined(STYLIZED)
  { // stylized contact foam: a crisp, softly thresholded edge, broken by a scrolling Voronoi mask
    float near = clamp(1.0 - wd / max(uUltraW.z, 0.05), 0.0, 1.0);
    float vor = cell2(xz * 1.1 + vec2(uTime * 0.25, -uTime * 0.18)).x;
    contact = smoothstep(0.47, 0.53, near + (0.5 - vor) * 0.55 - 0.05) * uUltraW.w;
    c = mix(c, uFoam, contact);
  }
#elif defined(ULTRA)
  { // contact foam where the water meets anything solid (hulls, pillars, roots, ice): from the depth pre-pass
    float near = 1.0 - smoothstep(0.0, uUltraW.z, wd);
    float n = fbm2g(xz * 1.3 + vec2(uTime * 0.21, -uTime * 0.17)) * 0.65 + vn2(xz * 4.7 - uTime * 0.6) * 0.35;
    contact = smoothstep(0.42, 0.78, n * 0.9 + near * 0.75 - 0.25) * near * uUltraW.w;
    c = mix(c, uFoam * (0.75 + 0.35 * max(dot(N, L), 0.0)), contact);
  }
#endif
  vec3 glow = vec3(0.0);
  float bd = length(xz - uBoat.xz); float spd = length(uBoatVel);
  if (uFx.x > 0.0) {   // bioluminescence: boat disturbance + wind puffs
    float puff = smoothstep(0.66, 0.95, fbm2g(xz * 0.03 + vec2(uTime * 0.05, uTime * 0.09)));
    float spark = smoothstep(0.82, 1.0, vn2(xz * 2.2 + uTime * 0.8)) * (puff + 0.15);
    float hull = exp(-bd * 0.18) * clamp(spd * 0.15, 0.0, 1.5);
    vec3 bc = mix(uGlowA, uGlowB, vn2(xz * 0.07 + uTime * 0.1));
    vec3 sc = mix(bc, uGlowC, step(0.72, vn2(xz * 3.1 + 7.0)));   // the third colour only in single sparks, never as patches
    glow += (bc * (puff * 0.06 + hull * 1.6 + abs(crest) * 0.2) + sc * spark * (0.9 + 0.5 * puff)) * uFx.x;   // puffs show as sparkle, not flat paint
#ifdef ULTRA
    glow += mix(uGlowA, uGlowB, 0.3) * contact * 1.8 * uFx.x;   // disturbed water glows: contact foam round hulls and walls
#endif
  }
  if (uFx2.y > 0.0) {   // wind lanes (glowing boost corridors)
    vec2 dir = vec2(cos(uLanes.x), sin(uLanes.x)); vec2 per = vec2(-dir.y, dir.x);
    float u = dot(xz, per) / uLanes.y + 0.12 * sin(dot(xz, dir) * 6.2831853 / (uLanes.y * 15.0));   // wiggle repeats every 15 lane spacings (= the map tile)
    float lane = 1.0 - smoothstep(0.0, uLanes.z, abs(fract(u) - 0.5));
    float flow = 0.6 + 0.4 * sin(dot(xz, dir) * 0.08 - uTime * uLanes.w);
    glow += mix(uGlowA, uGlowB, flow) * lane * flow * uFx2.y * (0.5 + 0.5 * vn2(xz * 0.5 + uTime));
  }
  if (uFx.y > 0.0) {   // magma cracks under dark basalt water
    // the cell edges are domain-warped so the cracks wander, swell and pinch, and some cool off and go dark,
    // instead of reading as a hex grid; ridged noise adds stray veins between them
    vec2 wq = xz * 0.022 + vec2(0.0, uTime * 0.004) + (vec2(fbm2g(xz * 0.009), fbm2g(xz * 0.009 + 17.3)) - 0.5) * 1.6;
    vec2 cc = cell2(wq); vec2 c2 = cell2(xz * 0.07 + 5.0 + (vec2(vn2(xz * 0.04), vn2(xz * 0.04 + 9.0)) - 0.5) * 0.9);
    float wid = 0.025 + 0.06 * vn2(xz * 0.012 + 3.0);
    float hot = 0.3 + 0.7 * smoothstep(0.25, 0.65, vn2(xz * 0.015 + 7.0));
    float rv = 1.0 - abs(2.0 * fbm2g(xz * 0.016 + 4.0) - 1.0);
    float crack = (1.0 - smoothstep(0.0, wid, cc.y)) * 0.9 * hot + (1.0 - smoothstep(0.0, 0.035, c2.y)) * 0.35 * smoothstep(0.45, 0.8, vn2(xz * 0.03 + 2.0))
                + smoothstep(0.94, 0.99, rv) * 0.45 + (1.0 - smoothstep(0.0, 0.3, cc.y)) * 0.07 * hot;
    float heat = 0.6 + 0.4 * sin(uTime * 0.8 + cc.x * 9.0);
#ifdef ULTRA
    { // dark, rough cooling basalt plates between the fissures; the fissures themselves narrower and hotter
      float plate = vn2(xz * 0.3 + cc.x * 5.0) * 0.6 + vn2(xz * 2.1) * 0.4;
      vec3 bas = vec3(0.045, 0.038, 0.036) * (0.55 + 0.9 * plate) * (0.35 + uSunCol * 0.45 * max(dot(N, L), 0.0));
      c = mix(c, bas + refl * 0.03 * F, uFx.y * 0.92 * (1.0 - smoothstep(0.0, 0.5, crack)));
      crack = pow(clamp(crack, 0.0, 1.0), 1.6) * 1.5;
    }
#endif
    glow += mix(uGlowA, uGlowB, heat) * crack * heat * uFx.y * (1.0 - 0.6 * F);
  }
  if (uFx.z > 0.0) {   // underwater moss / caustic light
    vec2 q = xz * 0.11; float k = 0.0;
    k += smoothstep(0.45, 1.0, 1.0 - abs(vn2(q + uTime * 0.12) - vn2(q * 1.3 - uTime * 0.1)) * 2.0) * 0.6;   // broad soft caustic bands, not thin lines
    float moss = smoothstep(0.5, 0.8, fbm2g(xz * 0.02));
#ifdef ULTRA
    k = caustics(xz * 0.17, uTime * 0.55) * 0.45 * (0.2 + 0.8 * exp(-wd * 0.08));   // sharp Voronoi light, strongest over the shallows
    moss *= 0.45;
#endif
    glow += (uGlowA * k * 0.5 + uGlowB * moss * 0.6) * uFx.z * (1.0 - F);
  }
  if (uFx.w > 0.0) {   // concentric rings from a centre (lotus sanctuary)
    float rd = length(xz - uRing.xy);
    float ring = pow(0.5 + 0.5 * sin(rd / uRing.z * 6.2831 - uTime * uRing.w), 6.0) * exp(-rd * 0.0012);
    float lot = pow(0.5 + 0.5 * sin(length(fract(xz / 70.0) - 0.5) * 70.0 * 0.5 - uTime * 2.0), 10.0) * 0.25;
    float ringPaint = 1.0;
#ifdef ULTRA
    ringPaint = 0.12;   // the rings live in the normals now: only a soft emissive shimmer under them
#endif
    glow += mix(uGlowA, uGlowB, 0.5 + 0.5 * sin(rd * 0.01 - uTime * 0.2)) * (ring + lot) * uFx.w * ringPaint;
  }
  if (uFx2.w > 0.0) {   // thin-film shimmer on the mirror
    c += thinFilm(fbm2g(xz * 0.02 + uTime * 0.02), ndv) * uFx2.w * (0.3 + F) * 0.5;
  }
  if (uFx2.x > 0.0) {   // cloud sea: soft lit billows instead of water
#ifdef ULTRA
    { // three stacked cloud layers, parallax along the view ray, composited front to back; rim-lit billow edges
      vec3 acc = vec3(0.0); float trn = 1.0; vec2 pv = -V.xz / max(V.y, 0.06);
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        vec2 p = xz + pv * fi * 7.0;
        vec2 q = p * (0.012 + fi * 0.004) + vec2(uTime * (0.012 - fi * 0.003), fi * 7.3);
        float n = fbm2g(q), n2 = fbm2g(q * 3.1 + n);
        float dens = smoothstep(0.32 - fi * 0.08, 0.72, n * 0.65 + n2 * 0.5);
        float lit = clamp(0.45 + 2.0 * (n - fbm2g(q - L.xz * 0.06)), 0.0, 1.0);
        vec3 lc = mix(uDeep, uShallow, lit * (0.55 + 0.45 * dens)) * (1.0 - fi * 0.18) + uFoam * pow(n2, 3.0) * 0.5 * (1.0 - fi * 0.3);
        lc += uSunCol * 0.35 * pow(1.0 - dens, 2.0) * lit * (1.0 - fi * 0.3);
        float a2 = dens * (i == 2 ? 1.0 : 0.85);
        acc += trn * a2 * lc; trn *= 1.0 - a2;
      }
      vec3 cl = acc + trn * uDeep * 0.7;
      cl += uSunCol * 0.25 * pow(max(dot(V, -L) * 0.5 + 0.5, 0.0), 6.0);
      c = mix(c, cl, uFx2.x);
    }
#else
    vec2 q = xz * 0.012 + vec2(uTime * 0.01, 0.0);
    float n = fbm2g(q), n2 = fbm2g(q * 3.1 + n);
    vec2 q0 = xz * 0.0028 + vec2(0.0, uTime * 0.004);
    float n0 = fbm2g(q0), sw = n0 - fbm2g(q0 - L.xz * 0.05);   // broad swells, lit on the sun side
    float lit = clamp(0.4 + 1.9 * (n - fbm2g(q - L.xz * 0.06)) + 2.2 * sw + 0.4 * max(dot(N, L), 0.0), 0.0, 1.0);
    float puff = smoothstep(0.3, 0.72, n2 * 0.6 + n * 0.6);   // cauliflower tops, shaded valleys between them
    vec3 cl = mix(uDeep, uShallow, lit * (0.5 + 0.5 * puff)) + uFoam * pow(n2, 3.0) * 0.6;
    cl *= (0.66 + 0.42 * puff) * (0.72 + 0.4 * smoothstep(0.3, 0.7, n0));
    cl += uSunCol * 0.25 * pow(max(dot(V, -L) * 0.5 + 0.5, 0.0), 6.0);
    c = mix(c, cl, uFx2.x);
#endif
  }
  if (uPsy.x > 0.0) {   // marbled oil-slick flow, hue-cycling; bioluminescent ripples round the raft and its light pulse
    vec2 q = xz * 0.014;
    float n1 = fbm2g(q + vec2(uTime * 0.02, -uTime * 0.015)), n2 = fbm2g(q * 2.3 + n1 * 2.2 - vec2(uTime * 0.03, 0.0));
    float fl = n1 * 0.6 + n2 * 0.8, fq = fl * 7.0 - uTime * 0.18;
    float streak = 1.0 - smoothstep(0.04, 0.04 + fwidth(fq) * 1.5 + 0.06, abs(fract(fq) - 0.5));
    streak *= 1.0 - smoothstep(0.2, 0.55, fwidth(fq));
    vec3 oil = hue3(fract(fl * 1.7 + uTime * 0.025 + uPsy.z));
    float dB = length(xz - uPsyO.xz), ring = exp(-pow((dB - uPsy.y) / 4.5, 2.0)) * uPsy.w;
    float rip = pow(0.5 + 0.5 * sin(dB * 0.8 - uTime * 2.6), 14.0) * exp(-dB * 0.035);
    float near = 1.0 - smoothstep(60.0, 420.0, dB);
    streak *= smoothstep(0.66, 0.74, fbm2g(xz * 0.005 + 17.3)) * smoothstep(10.0, 25.0, dB);   // rare patches, none round the raft
    glow += oil * ((0.05 + 0.2 * streak * near) * (0.5 + F) + ring * 1.1 + rip * 0.4) * uPsy.x * (1.0 - 0.6 * uFx2.x);
  }
  c += glow;
#ifdef ULTRA
  hdrAdd = glow * uUltra.x * (1.0 - fogFactor(vW, cameraPosition));
#endif
  c = applyFog(c, vW, cameraPosition, uSunDir);
  float amin = 0.25 * clamp(2.0 - uLook.z, 0.0, 1.0);   // clarity above 1 thins the water further (glass-clear shallows)
  float a = mix(1.0, mix(1.0, amin + (1.0 - amin) * F, min(uLook.z, 1.0)), smoothstep(0.0, 1.0, df));
  a = max(a, length(glow) * 0.5);
#ifdef ULTRA
  a = max(a, contact);
#endif
  if (vSlope > 0.12) { float wf = smoothstep(0.12, 0.7, vSlope) * (0.55 + 0.45 * fbm2g(vW.xz * vec2(0.35, 0.12) + vec2(-uTime * 2.2, 0.0)));   // rapids / falls
    c = mix(c, uFoam * (0.8 + 0.5 * uSunCol), wf); a = max(a, wf); }
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
  ${TAIL_HDR}
}`;

export function waterMaterial(U, reflTex, ultra = false) {
  const A = Array.from({ length: NWAVES }, () => new THREE.Vector4()), B = Array.from({ length: NWAVES }, () => new THREE.Vector4());
  const u = {
    uWaveA: { value: A }, uWaveB: { value: B }, uCenter: { value: new THREE.Vector2() }, uDispFade: { value: 650 },
    uReflMatrix: { value: new THREE.Matrix4() }, uReflTex: { value: reflTex },
    uDeep: { value: new THREE.Color(0x0a2030) }, uShallow: { value: new THREE.Color(0x2a6a70) }, uFoam: { value: new THREE.Color(0xe8f2f0) },
    uGlowA: { value: new THREE.Color(0x00ffff) }, uGlowB: { value: new THREE.Color(0xff00ff) }, uGlowC: { value: new THREE.Color(0x7a3cff) },
    uLook: { value: new THREE.Vector4(1, 5, 0, 0.3) }, uFx: { value: new THREE.Vector4() }, uFx2: { value: new THREE.Vector4() },
    uLanes: { value: new THREE.Vector4(0, 200, 0.08, 1) }, uRing: { value: new THREE.Vector4(0, 0, 40, 1) },
    uLiftOn: { value: 0 }, uLiftX: { value: new THREE.Vector4(0, 392, 32, 0) }, uChZ: { value: new THREE.Vector3() },
    uChA: { value: [0, 1, 2].map(() => new THREE.Vector3()) }, uChK: { value: [0, 1, 2].map(() => new THREE.Vector3()) }, uChP: { value: [0, 1, 2].map(() => new THREE.Vector3()) },
    uBnd: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uBndF: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 1, 0)) },
    uMirror: { value: 0 }, uSpecPow: { value: 400 }, uFoamAmt: { value: 1 }, uR0: { value: 0.02 }, uSalt: { value: 0 },
    // ultra
    uUltraW: { value: new THREE.Vector4(1, 0.06, 1.4, 0.85) }, uAbsorb: { value: new THREE.Vector3(0.45, 0.12, 0.08) }, uBed: { value: new THREE.Color(0x6a9a90) },
    uDepthTex: { value: null }, uDepthP: { value: new THREE.Vector4(0, 0.3, 3000, 0) }, uRes: { value: new THREE.Vector2(1, 1) }, uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
  };
  for (const k of ['uUltra', 'uCaus', 'uHFog']) u[k] = U[k];
  for (const k of ['uWaveT', 'uTime', 'uSunCol', 'uBoat', 'uBoatVel', 'uFogCol', 'uFogSun', 'uFogDen', 'uFogHeight',
    'uZenith', 'uMid', 'uHorizon', 'uBelow', 'uSunDir', 'uSunDisc', 'uSun', 'uNebA', 'uNebB', 'uNebC', 'uNeb', 'uNebAxis', 'uAurA', 'uAurB', 'uAur', 'uCloudLit', 'uCloudDark', 'uCloud', 'uStars', 'uSkyTime']) u[k] = U[k];
  u.uPsy = U.uPsy || VOY_OFF.uPsy; u.uPsyO = U.uPsyO || VOY_OFF.uPsyO;
  if (U.stylized) for (const k of ['uWShallow', 'uWMid', 'uWDeep', 'uStylW', 'uFogNear', 'uFogMid', 'uFogFar', 'uFogHor', 'uFogRange']) u[k] = U[k];
  const defines = ultra || U.stylized ? { ULTRA: '' } : {}; if (U.stylized) defines.STYLIZED = '';
  return new THREE.ShaderMaterial({ name: 'fantasy.water', uniforms: u, defines, vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: true });
}

// ultra: fills the water's ultra uniforms from ultraOf(def).water (bed colour defaults to a lit version of the shallows)
export function applyWaterUltra(mat, X, W = {}) {
  const u = mat.uniforms, w = X.water;
  u.uUltraW.value.set(w.micro, w.distortion, w.foamWidth, w.foam);
  u.uAbsorb.value.fromArray(w.absorb);
  if (w.bed != null) u.uBed.value.set(w.bed); else u.uBed.value.set(W.shallow ?? 0x2a6a70).multiplyScalar(1.3);
}

// fills the water material from a map's waterUniforms block (see index.js for the shape)
export function applyWater(mat, W = {}) {
  const u = mat.uniforms, set = (k, v) => { if (v !== undefined) u[k].value.set(v); };
  set('uDeep', W.deep); set('uShallow', W.shallow); set('uFoam', W.foam);
  const g = W.glow || {}; set('uGlowA', g.a); set('uGlowB', g.b); set('uGlowC', g.c ?? g.b);
  u.uLook.value.set(W.reflectivity ?? 1, W.fresnelPower ?? 5, W.clarity ?? 0, W.chop ?? 0.3);
  u.uFx.value.set(g.bio ?? 0, g.magma ?? 0, g.caustics ?? 0, g.rings ?? 0);
  u.uFx2.value.set(W.cloud ?? 0, g.lanes ?? 0, W.dapple ?? 0, W.iridescence ?? 0);
  if (W.lanes) u.uLanes.value.set(W.lanes.dir ?? 0, W.lanes.spacing ?? 200, W.lanes.width ?? 0.08, W.lanes.speed ?? 1);
  if (W.ring) u.uRing.value.set(W.ring.x ?? 0, W.ring.z ?? 0, W.ring.wavelength ?? 40, W.ring.speed ?? 1);
  u.uMirror.value = W.mirror ?? 0; u.uR0.value = W.r0 ?? 0.02; u.uSalt.value = W.salt ?? 0; u.uSpecPow.value = W.specPower ?? 400; u.uFoamAmt.value = W.foamAmount ?? 1;
}

// polar grid: dense under the boat, sparse to the horizon (rings × segments)
export function polarGrid(rMin = 0.6, rMax = 30000, rings = 150, segs = 192) {
  const n = (rings + 1) * segs + 1, pos = new Float32Array(n * 3), idx = [];
  pos[0] = pos[1] = pos[2] = 0;
  for (let j = 0; j <= rings; j++) {
    const r = rMin * Math.pow(rMax / rMin, j / rings);
    for (let i = 0; i < segs; i++) { const a = (i / segs) * Math.PI * 2, k = 1 + j * segs + i; pos[k * 3] = Math.cos(a) * r; pos[k * 3 + 2] = Math.sin(a) * r; }
  }
  for (let i = 0; i < segs; i++) idx.push(0, 1 + ((i + 1) % segs), 1 + i);
  for (let j = 0; j < rings; j++) for (let i = 0; i < segs; i++) {
    const a = 1 + j * segs + i, b = 1 + j * segs + ((i + 1) % segs), c = a + segs, d = b + segs;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rMax);
  return g;
}

// stylized mode: the fog ramp uniforms and the STYLIZED define for the unlit effect shaders, so they sit in the same fog
const STYLE_FOG = ['uFogNear', 'uFogMid', 'uFogFar', 'uFogHor', 'uFogRange'];
function styleFog(U) { const o = {}; if (U.stylized) for (const k of STYLE_FOG) o[k] = U[k]; return o; }
function styleDefs(U, d) { if (U.stylized) d.STYLIZED = ''; return d; }

// ---------------------------------------------------------------------------------------------------------------
// wind particles (Points): shapes 0 dot, 1 spark (flicker), 2 flake, 3 petal, 4 streak
const PT_VS = /* glsl */`
uniform float uSize; uniform float uTime; uniform float uPixel;
attribute float aSeed; attribute float aLife;
varying float vSeed; varying float vLife; varying vec3 vW;
void main(){
  vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
  vSeed = aSeed; vLife = aLife; vW = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_PointSize = clamp(uSize * uPixel * (0.6 + 0.8 * aSeed) / max(-mv.z, 0.5), 1.0, 64.0);
  gl_Position = projectionMatrix * mv;
}`;
const PT_FS = /* glsl */`
uniform vec3 uColA; uniform vec3 uColB; uniform float uTime; uniform float uShape; uniform float uBright;
${FOG_GLSL}
uniform vec3 uSunDir;
varying float vSeed; varying float vLife; varying vec3 vW;
void main(){
  vec2 p = gl_PointCoord - 0.5; float a = 0.0;
  if (uShape < 0.5) a = smoothstep(0.5, 0.0, length(p));
  else if (uShape < 1.5) { a = smoothstep(0.5, 0.05, length(p)); a = a * a * (0.5 + 0.5 * sin(uTime * (6.0 + 8.0 * vSeed) + vSeed * 50.0)); }
  else if (uShape < 2.5) { float r = length(p); float ang = atan(p.y, p.x); a = smoothstep(0.5, 0.2, r * (0.8 + 0.25 * cos(ang * 6.0))); }
  else if (uShape < 3.5) { float ang = uTime * (1.0 + vSeed * 2.0) + vSeed * 9.0; vec2 q = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * p; a = smoothstep(0.5, 0.35, length(q * vec2(1.0, 2.4))); }
  else { a = smoothstep(0.5, 0.0, abs(p.y) * 3.0 + abs(p.x) * 0.6); }
  a *= smoothstep(0.0, 0.15, vLife) * smoothstep(1.0, 0.8, vLife);
  if (a < 0.01) discard;
  vec3 c = mix(uColA, uColB, vSeed) * uBright;
#ifdef ADDITIVE
  c *= 1.0 - fogFactor(vW, cameraPosition);
#else
  c = applyFog(c, vW, cameraPosition, uSunDir);
#endif
  gl_FragColor = vec4(c, a);
  ${TAIL}
}`;
export function particleMaterial(U, P = {}) {
  return new THREE.ShaderMaterial({
    name: 'fantasy.particles',
    uniforms: { uSize: { value: P.size ?? 1 }, uTime: U.uTime, uPixel: { value: 600 }, uColA: { value: new THREE.Color(P.color ?? 0xffffff) }, uColB: { value: new THREE.Color(P.color2 ?? P.color ?? 0xffffff) },
      uShape: { value: ({ dot: 0, spark: 1, flake: 2, petal: 3, streak: 4 })[P.shape || 'dot'] ?? 0 }, uBright: { value: P.brightness ?? 1 },
      uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight, uSunDir: U.uSunDir, ...styleFog(U) },
    defines: styleDefs(U, P.additive === false ? {} : { ADDITIVE: '' }),
    vertexShader: PT_VS, fragmentShader: PT_FS, transparent: true, depthWrite: false,
    blending: P.additive === false ? THREE.NormalBlending : THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// boat trail ribbon: modes 0 foam, 1 bioluminescent, 2 chromatic rainbow, 3 gold ripples
const TR_VS = /* glsl */`
attribute float aAge; attribute float aSide; attribute float aHalf; attribute float aDist;
varying float vAge; varying float vSide; varying vec3 vW; varying float vHalf; varying float vDist;
void main(){ vAge = aAge; vSide = aSide; vHalf = aHalf; vDist = aDist; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const TR_FS = /* glsl */`
uniform vec3 uColA; uniform vec3 uColB; uniform float uMode; uniform float uTime; uniform float uBright;
${FOG_GLSL}
${NOISE_GLSL}
uniform vec3 uSunDir;
varying float vAge; varying float vSide; varying vec3 vW; varying float vHalf; varying float vDist;
void main(){
  // a crisp Kelvin V: two thin foam arms along the ribbon's edges, a short turbulent wash right behind the stern,
  // faint transverse ripples between the arms. Widths are in metres (vHalf = half-width, vDist = metres behind the boat).
  float life = 1.0 - vAge, fromArm = (1.0 - abs(vSide)) * vHalf, fromTrack = abs(vSide) * vHalf;
  float lw = 0.18 + 0.05 * vDist * 0.1 + 0.5 * vAge;                                                 // arms widen and soften with age
  float brk = 0.55 + 0.45 * vn2(vW.xz * 2.2 + vec2(uTime * 0.4, -uTime * 0.3));                      // foam breakup
  float arm = exp(-pow((fromArm - 0.25) / lw, 2.0)) * brk * smoothstep(0.0, 2.5, vDist);
  float wash = exp(-pow(fromTrack / (0.5 + 0.08 * vDist), 2.0)) * (1.0 - smoothstep(4.0, 28.0, vDist)) * (0.5 + 0.5 * vn2(vW.xz * 3.5 - uTime));
  float rip = 0.16 * pow(0.5 + 0.5 * cos(vDist * 1.9 - uTime * 2.0), 8.0) * smoothstep(0.6, 2.0, fromArm) * (1.0 - smoothstep(0.2, 0.7, abs(vSide) - 0.3)) * (1.0 - vAge);
  float shape = max(arm, wash * 0.8) + rip;
  float a = shape * pow(life, 1.4); vec3 c;
  if (uMode < 0.5) { c = uColA; }
  else if (uMode < 1.5) { float s = smoothstep(0.75, 1.0, vn2(vW.xz * 3.0 + uTime * 2.0)); c = mix(uColA, uColB, vAge) * (1.0 + 1.2 * s); a *= 0.85; }
  else if (uMode < 2.5) { c = hue3(fract(vDist * 0.02 + vSide * 0.15 - uTime * 0.15)) * (1.1 + 0.4 * arm); a *= 0.9; }
  else { float r = pow(0.5 + 0.5 * sin(vDist * 0.9 - uTime * 4.0), 4.0); c = mix(uColA, uColB, r); a *= 0.5 + 0.5 * r; }
#ifdef ADDITIVE
  c *= uBright * (1.0 - fogFactor(vW, cameraPosition));
#else
  c = applyFog(c * uBright, vW, cameraPosition, uSunDir);
#endif
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
  ${TAIL}
}`;
export function trailMaterial(U, T = {}) {
  const mode = ({ foam: 0, glow: 1, rainbow: 2, gold: 3 })[T.mode || 'foam'] ?? 0;
  return new THREE.ShaderMaterial({
    name: 'fantasy.trail',
    uniforms: { uColA: { value: new THREE.Color(T.color ?? 0xffffff) }, uColB: { value: new THREE.Color(T.color2 ?? T.color ?? 0xffffff) }, uMode: { value: mode }, uTime: U.uTime, uBright: { value: T.brightness ?? 1 },
      uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight, uSunDir: U.uSunDir, ...styleFog(U) },
    defines: styleDefs(U, mode === 0 ? {} : { ADDITIVE: '' }),
    vertexShader: TR_VS, fragmentShader: TR_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: mode === 0 ? THREE.NormalBlending : THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// ultra: froth ribbons trailing each hull (ultra.js lays them). modes 0 foam, 1 glow (additive, bioluminescent),
// 2 mist (cloud sea: a soft lifted vapour trail instead of foam). Alpha scales with boat speed.
const HF_VS = /* glsl */`
attribute float aAge; attribute float aSide; attribute float aDist; attribute float aSpd;
varying float vAge; varying float vSide; varying float vDist; varying float vSpd; varying vec3 vW;
void main(){ vAge = aAge; vSide = aSide; vDist = aDist; vSpd = aSpd; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const HF_FS = /* glsl */`
uniform vec3 uCol; uniform float uTime; uniform float uMode; uniform float uSeed; uniform float uGain;
${FOG_GLSL}
${NOISE_GLSL}
uniform vec3 uSunDir;
varying float vAge; varying float vSide; varying float vDist; varying float vSpd; varying vec3 vW;
void main(){
  float across = abs(vSide), life = 1.0 - vAge;
  vec2 q = vec2(vDist * 0.9 - uTime * 0.6, vSide * 1.7 + uSeed);
  float n = fbm2g(q) * 0.7 + vn2(q * 3.3 + uTime * 0.4) * 0.3;
  float a; vec3 c;
  if (uMode > 1.5) {   // mist
    float edge = 1.0 - smoothstep(0.2, 1.0, across);
    a = edge * smoothstep(0.15, 0.8, n) * pow(life, 1.2) * 0.55;
    c = uCol * (0.85 + 0.25 * n);
  } else {
    float edge = 1.0 - smoothstep(0.5, 1.0, across);
    float froth = smoothstep(0.38, 0.72, n + 0.3 * life - 0.1 * across);
    a = edge * froth * pow(life, 1.5) * smoothstep(0.0, 0.6, vDist);
    c = uCol * (0.78 + 0.35 * n);
  }
  a *= vSpd * uGain;
#ifdef ADDITIVE
  c *= a * 1.6 * (1.0 - fogFactor(vW, cameraPosition));
  gl_FragColor = vec4(c, 1.0);
#else
  c = applyFog(c, vW, cameraPosition, uSunDir);
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
#endif
  ${TAIL}
}`;
export function hullFoamMaterial(U, o = {}) {
  const mode = ({ foam: 0, glow: 1, mist: 2 })[o.mode || 'foam'] ?? 0;
  return new THREE.ShaderMaterial({
    name: 'fantasy.hullFoam',
    uniforms: { uCol: { value: new THREE.Color(o.color ?? 0xf2f6f4) }, uTime: U.uTime, uMode: { value: mode }, uSeed: { value: o.seed ?? 0 }, uGain: { value: o.gain ?? 1 },
      uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight, uSunDir: U.uSunDir, ...styleFog(U) },
    defines: styleDefs(U, mode === 1 ? { ADDITIVE: '' } : {}),
    vertexShader: HF_VS, fragmentShader: HF_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: mode === 1 ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}
