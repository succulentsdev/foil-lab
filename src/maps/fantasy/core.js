// core.js — shared helpers for the fantasy maps: seeded random, 2D noise, toroidal wrap, GLSL chunks, the
// resource kit each map builds with (so disposal is complete), and a few organic geometry builders.
// The world of a fantasy map repeats every T metres in x and z (map.tile): one tile of content, wrapped round the boat.
import * as THREE from 'three';

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// nearest-image difference on a ring of length T (use for any distance inside a map tile)
export const wrapD = (d, T) => d - T * Math.round(d / T);
export const col = (c) => (c && c.isColor ? c.clone() : new THREE.Color(c));

// mulberry32: one seeded stream per map so the layout is the same on every load
export function rng(seed = 1) {
  let a = seed >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.pick = (arr) => arr[Math.floor(r() * arr.length) % arr.length];
  r.sign = () => (r() < 0.5 ? -1 : 1);
  return r;
}

// value noise 2D / fBm (JS side: wind fields, layouts)
function h2(x, z) { let n = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = h2(ix, iz), b = h2(ix + 1, iz), c = h2(ix, iz + 1), d = h2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
export function fbm2(x, z, oct = 4) { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < oct; i++) { s += a * noise2(x * f, z * f); n += a; a *= 0.5; f *= 2.03; } return s / n; }
// periodic noise on the tile: samples a circle in 4D-ish by blending wrapped copies (keeps wind fields seamless)
export function tileNoise(x, z, T, scale) {
  const u = ((x / T) % 1 + 1) % 1, v = ((z / T) % 1 + 1) % 1, n = Math.max(1, Math.round(T * scale));
  const fx = u * n, fz = v * n, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const g = (i, j) => h2(((i % n) + n) % n, ((j % n) + n) % n);
  const ux = tx * tx * (3 - 2 * tx), uz = tz * tz * (3 - 2 * tz);
  return lerp(lerp(g(ix, iz), g(ix + 1, iz), ux), lerp(g(ix, iz + 1), g(ix + 1, iz + 1), ux), uz);
}

// ---------------------------------------------------------------------------------------------------------------
// GLSL chunks
export const NOISE_GLSL = /* glsl */`
float fh1(float n){ return fract(sin(n) * 43758.5453123); }
float fh2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float fh3(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float vn2(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fh2(i), fh2(i + vec2(1.0, 0.0)), u.x), mix(fh2(i + vec2(0.0, 1.0)), fh2(i + vec2(1.0, 1.0)), u.x), u.y); }
float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(fh3(i), fh3(i + vec3(1,0,0)), u.x), mix(fh3(i + vec3(0,1,0)), fh3(i + vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(fh3(i + vec3(0,0,1)), fh3(i + vec3(1,0,1)), u.x), mix(fh3(i + vec3(0,1,1)), fh3(i + vec3(1,1,1)), u.x), u.y);
  return mix(a, b, u.z); }
float fbm2g(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn2(p); p = p * 2.03 + vec2(17.1, 9.7); a *= 0.5; } return s / 0.96875; }
float fbm3g(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn3(p); p = p * 2.07 + vec3(11.3, 5.1, 7.7); a *= 0.5; } return s / 0.9375; }
// cellular (F1, F2-F1) for cracks / facets
vec2 cell2(vec2 p){ vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y));
    vec2 o = vec2(fh2(i + g), fh2(i + g + 31.7)); float d = length(g + o - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
  return vec2(d1, d2 - d1); }
vec3 hue3(float h){ return clamp(abs(fract(h + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
// thin-film interference tint (cheap): film thickness t in ~[0,1], view cosine c
vec3 thinFilm(float t, float c){ float ph = t * 6.0 / max(c, 0.2); return 0.5 + 0.5 * cos(6.2831 * (ph + vec3(0.0, 0.33, 0.67))); }
// ultra: sharp animated Voronoi caustics, two layers at different scales / speeds; the bright lines are where
// both layers' cell edges meet (0 .. ~1.5)
float causLayer(vec2 p, float t){ vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y));
    vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * vec2(fh2(i + g), fh2(i + g + 31.7)));
    float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
  return 1.0 - smoothstep(0.0, 0.11, d2 - d1); }
float caustics(vec2 p, float t){
  float a = causLayer(p, t), b = causLayer(mat2(0.8, -0.6, 0.6, 0.8) * p * 1.37 + 3.1, -t * 1.13);
  return a * b * 1.3 + 0.18 * (a + b); }
`;

// the sky function: shared by the sky dome and the water's reflection (same uniforms objects)
export const SKY_GLSL = /* glsl */`
uniform vec3 uZenith; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uBelow;
uniform vec3 uSunDir; uniform vec3 uSunDisc; uniform vec4 uSun;          // x cos size, y glow amount, z glow power, w halo
uniform vec3 uNebA; uniform vec3 uNebB; uniform vec3 uNebC; uniform vec4 uNeb; uniform vec3 uNebAxis;   // amount, scale, spin, band
uniform vec3 uAurA; uniform vec3 uAurB; uniform vec4 uAur;               // amount, scale, speed, height
uniform vec3 uCloudLit; uniform vec3 uCloudDark; uniform vec4 uCloud;    // amount, scale, speed, band top
uniform float uStars; uniform float uSkyTime;
vec3 rotY(vec3 d, float a){ float c = cos(a), s = sin(a); return vec3(c * d.x + s * d.z, d.y, -s * d.x + c * d.z); }
vec3 skyColor(vec3 d, float detail){
  float y = d.y, t = clamp(y, 0.0, 1.0);
  vec3 c = mix(mix(uHorizon, uMid, smoothstep(0.0, 0.28, t)), uZenith, smoothstep(0.22, 1.0, t));
  if (y < 0.0) c = mix(uHorizon, uBelow, smoothstep(0.0, 0.35, -y));
  float s = dot(d, uSunDir);
  c += uSunDisc * (uSun.y * pow(max(s, 0.0), uSun.z) + uSun.w * pow(max(s, 0.0), 6.0));
  if (uNeb.x > 0.0) {
    vec3 r = rotY(d, uSkyTime * uNeb.z);
    float band = exp(-pow(dot(d, uNebAxis) * uNeb.w, 2.0));
    float n = fbm3g(r * uNeb.y + vec3(0.0, uSkyTime * 0.01, 0.0));
    float n2 = detail > 0.5 ? fbm3g(r * uNeb.y * 2.7 + n * 1.7) : n;
    vec3 nc = mix(uNebA, uNebB, smoothstep(0.3, 0.75, n)); nc = mix(nc, uNebC, smoothstep(0.55, 0.85, n2));
    // filaments and bright knots with dark dust lanes between them, not an even wash
    float fil = pow(smoothstep(0.12, 0.6, n * n2), 1.6), dust = smoothstep(0.3, 0.62, fbm3g(r * uNeb.y * 1.9 + 5.0));
    c *= 1.0 - 0.45 * dust * band * min(uNeb.x, 1.0);
    c += nc * band * uNeb.x * smoothstep(-0.25, 0.15, y) * (0.04 + 2.6 * fil) * (1.0 - 0.7 * dust);
  }
  if (uStars > 0.0 && y > 0.0) {
    vec3 g = floor(d * 260.0); float h = fh3(g);
    float st = step(0.9965, h) * (0.5 + 0.5 * sin(uSkyTime * (2.0 + 6.0 * fh3(g + 3.1)) + h * 40.0));
    c += vec3(0.8, 0.85, 1.0) * st * uStars * smoothstep(0.0, 0.25, y);
  }
  if (uAur.x > 0.0 && y > 0.02) {
    vec2 p = d.xz / (y + 0.05) * uAur.y;
    float a = 0.0;
    for (int i = 0; i < 3; i++) { float fi = float(i);
      float w = p.x * (0.6 + 0.25 * fi) + sin(p.y * (0.7 + 0.2 * fi) + uSkyTime * uAur.z * (1.0 + 0.3 * fi)) * 1.4 + fbm2g(p * 0.35 + fi * 7.0 + uSkyTime * 0.02) * 2.5;
      a += pow(1.0 - abs(sin(w)), 9.0) * (0.6 - 0.15 * fi); }
    float vert = smoothstep(0.02, 0.18, y) * (1.0 - smoothstep(uAur.w, uAur.w + 0.35, y));
    c += mix(uAurA, uAurB, smoothstep(0.1, uAur.w + 0.2, y)) * a * vert * uAur.x;
  }
  if (uCloud.x > 0.0 && y > -0.02) {
    vec2 p = d.xz / (y + 0.14) * uCloud.y + vec2(uSkyTime * uCloud.z, 0.0);
    float n = fbm2g(p);
    float cov = smoothstep(1.0 - uCloud.x, 1.05 - uCloud.x * 0.5, n) * (1.0 - smoothstep(uCloud.w * 0.6, uCloud.w, y));
    float lit = clamp(0.5 + 0.9 * (n - fbm2g(p + uSunDir.xz * 0.4)), 0.0, 1.0);
    c = mix(c, mix(uCloudDark, uCloudLit, lit) + uSunDisc * uSun.y * 0.4 * pow(max(s, 0.0), 8.0), cov);
  }
  c += uSunDisc * smoothstep(uSun.x, uSun.x + 0.0012, s) * 3.0;
  return c;
}
`;

// exp2 fog with a height falloff, plus toroidal wrap for instanced props.
// ULTRA (desktop 'ultra' tier): adds analytic height-exponential mist (aerial perspective) on top: dense, hugging
// the water, thinning with altitude, integrated along the view ray. uHFog: x density (/m at y = 0), y falloff (/m),
// z sun in-scatter power, w amount (0 off).
export const FOG_GLSL = /* glsl */`
uniform vec3 uFogCol; uniform vec3 uFogSun; uniform float uFogDen; uniform float uFogHeight;
#ifdef STYLIZED
// stylized (Firewatch) fog: a 4-stop colour ramp over normalised view distance (near → mid → far → horizon at
// 0 / 0.35 / 0.7 / 1), thinning with height so the mist hugs the water and silhouettes stack in bands, plus a warm
// in-scatter toward the sun. uFogRange: x start (m), y end (m), z height falloff (/m), w amount.
uniform vec3 uFogNear; uniform vec3 uFogMid; uniform vec3 uFogFar; uniform vec3 uFogHor; uniform vec4 uFogRange;
float fogT(vec3 w, vec3 cam){ return clamp((length(w - cam) - uFogRange.x) / max(uFogRange.y - uFogRange.x, 1.0), 0.0, 1.0); }
float fogFactor(vec3 w, vec3 cam){
  float t = fogT(w, cam), hf = exp(-max(w.y, 0.0) * uFogRange.z);
  float a = smoothstep(0.0, 1.0, t) * mix(0.3, 1.0, hf);
  a = max(a, smoothstep(0.82, 1.0, t));   // the horizon always melts into the sky
  return clamp(a * uFogRange.w, 0.0, 1.0);
}
vec3 fogTint(vec3 w, vec3 cam, vec3 sunDir){
  float t = fogT(w, cam);
  vec3 c = t < 0.35 ? mix(uFogNear, uFogMid, smoothstep(0.0, 0.35, t))
         : t < 0.7 ? mix(uFogMid, uFogFar, smoothstep(0.35, 0.7, t)) : mix(uFogFar, uFogHor, smoothstep(0.7, 1.0, t));
  vec3 v = normalize(w - cam + vec3(0.0, 1e-4, 0.0));
  return c + uFogSun * pow(max(dot(v, sunDir), 0.0), 5.0) * 0.8;
}
#else
#ifdef ULTRA
uniform vec4 uHFog;
float heightFog(vec3 w, vec3 cam){
  vec3 r = w - cam; float d = length(r), b = max(uHFog.y, 1e-4);
  float by = clamp(b * r.y, -20.0, 60.0);
  float k = abs(by) > 1e-3 ? (1.0 - exp(-by)) / by : 1.0;          // mean density along the ray, relative to the camera's
  float od = uHFog.x * d * exp(-b * clamp(cam.y, -50.0, 2000.0)) * k;
  return clamp((1.0 - exp(-od)) * uHFog.w, 0.0, 1.0);
}
#endif
float fogFactor(vec3 w, vec3 cam){
  float d = length(w - cam);
  float hf = uFogHeight > 0.0 ? exp(-max(w.y, 0.0) / uFogHeight) : 1.0;
  float f = clamp(1.0 - exp(-pow(uFogDen * d, 2.0) * mix(0.35, 1.0, hf)), 0.0, 1.0);
#ifdef ULTRA
  f = 1.0 - (1.0 - f) * (1.0 - heightFog(w, cam));
#endif
  return f;
}
vec3 fogTint(vec3 w, vec3 cam, vec3 sunDir){
  vec3 v = normalize(w - cam + vec3(0.0, 1e-4, 0.0));
#ifdef ULTRA
  return uFogCol + uFogSun * pow(max(dot(v, sunDir), 0.0), max(uHFog.z, 1.0)) * 1.25;   // softer, wider in-scatter lobe
#else
  return uFogCol + uFogSun * pow(max(dot(v, sunDir), 0.0), 8.0);
#endif
}
#endif
vec3 applyFog(vec3 c, vec3 w, vec3 cam, vec3 sunDir){ return mix(c, fogTint(w, cam, sunDir), fogFactor(w, cam)); }
`;

// ---------------------------------------------------------------------------------------------------------------
// shared per-map uniform objects (every fantasy material points at the same { value } objects)
export function createSharedUniforms() {
  const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
  const c3 = (h = 0x000000) => ({ value: new THREE.Color(h) });
  return {
    uTime: { value: 0 }, uSkyTime: { value: 0 }, uWaveT: { value: 0 },
    uSunDir: v3(0, 0.5, -0.86), uSunCol: c3(0xffffff), uAmbSky: c3(0x445566), uAmbGround: c3(0x221a14),
    uFogCol: c3(0x8899aa), uFogSun: c3(0x000000), uFogDen: { value: 0.0006 }, uFogHeight: { value: 0 },
    uWrapC: { value: new THREE.Vector2() }, uWrapT: { value: 2400 }, uBoat: v3(), uBoatVel: v3(), uBreath: { value: 0 }, uPsy: { value: new THREE.Vector4() }, uPsyO: v3(), uWind: v3(0, 0, -1),   // uBreath: Dreaming River (m); uWind: xz = wind at the boat (direction × speed multiplier), y = turbulence
    // sky
    uZenith: c3(), uMid: c3(), uHorizon: c3(), uBelow: c3(), uSunDisc: c3(), uSun: { value: new THREE.Vector4(0.9995, 0.3, 64, 0.05) },
    uNebA: c3(), uNebB: c3(), uNebC: c3(), uNeb: { value: new THREE.Vector4() }, uNebAxis: v3(0, 1, 0),
    uAurA: c3(), uAurB: c3(), uAur: { value: new THREE.Vector4() },
    uCloudLit: c3(0xffffff), uCloudDark: c3(0x888888), uCloud: { value: new THREE.Vector4() },
    uStars: { value: 0 },
    // ultra tier (see ULTRA_DEFAULTS / applyUltra): height mist, seabed caustics, emissive HDR overdrive
    uHFog: { value: new THREE.Vector4(0.0009, 0.04, 6, 0) }, uCaus: { value: new THREE.Vector4(0, 0.16, 0.6, 0.12) },   // caustics: amount, scale /m, speed, depth falloff /m
    uUltra: { value: new THREE.Vector4(0.7, 0, 0, 0) },   // x HDR emissive boost (lifts true emitters past the bloom threshold)
    // stylized visual mode (see STYLIZED_DEFAULTS / applyStylized)
    uFogNear: c3(), uFogMid: c3(), uFogFar: c3(), uFogHor: c3(), uFogRange: { value: new THREE.Vector4(30, 6000, 0.012, 1) },
    uShadowTint: c3(0x1c1438), uStyl: { value: new THREE.Vector4(0.35, 0.65, 0, 0) },   // x rim strength, y shadow-tint strength
    uWShallow: c3(), uWMid: c3(), uWDeep: c3(), uStylW: { value: new THREE.Vector4(1.2, 6, 1, 0) },   // water: x shallow band (m), y mid band (m), z ripple strength
  };
}

// fills the shared sky / light / fog uniforms from a map's atmosphere block (see index.js for the shape)
export function applyAtmosphere(U, A) {
  const S = A.sky || {}, set = (u, v) => { if (v !== undefined) u.value.set(v); };
  set(U.uZenith, S.zenith); set(U.uMid, S.mid); set(U.uHorizon, S.horizon); set(U.uBelow, S.below ?? S.horizon);
  set(U.uSunDisc, S.sunColor ?? (A.sun && A.sun.color) ?? 0xffffff);
  U.uSun.value.set(Math.cos((S.sunSize ?? 0.6) * Math.PI / 180), S.glow ?? 0.3, S.glowPower ?? 64, S.halo ?? 0.05);
  const N = S.nebula; if (N) { set(U.uNebA, N.a); set(U.uNebB, N.b); set(U.uNebC, N.c); U.uNeb.value.set(N.amount ?? 1, N.scale ?? 2, N.spin ?? 0.01, N.band ?? 0); U.uNebAxis.value.fromArray(N.axis || [0, 1, 0]).normalize(); } else U.uNeb.value.set(0, 1, 0, 0);
  const R = S.aurora; if (R) { set(U.uAurA, R.a); set(U.uAurB, R.b); U.uAur.value.set(R.amount ?? 1, R.scale ?? 0.6, R.speed ?? 0.15, R.height ?? 0.45); } else U.uAur.value.set(0, 1, 0, 0.4);
  const C = S.clouds; if (C) { set(U.uCloudLit, C.lit); set(U.uCloudDark, C.dark); U.uCloud.value.set(C.amount ?? 0.5, C.scale ?? 0.6, C.speed ?? 0.01, C.top ?? 0.35); } else U.uCloud.value.set(0, 1, 0, 0.3);
  U.uStars.value = S.stars ?? 0;
  const sun = A.sun || {};
  U.uSunDir.value.fromArray(sun.dir || [0.3, 0.4, -0.85]).normalize();
  set(U.uSunCol, sun.color ?? 0xffffff); U.uSunCol.value.multiplyScalar(sun.intensity ?? 1);
  const H = A.hemi || {};
  set(U.uAmbSky, H.sky ?? 0x445566); U.uAmbSky.value.multiplyScalar(H.intensity ?? 1);
  set(U.uAmbGround, H.ground ?? 0x221a14); U.uAmbGround.value.multiplyScalar(H.intensity ?? 1);
  const F = A.fog || {};
  set(U.uFogCol, F.color ?? S.horizon ?? 0x8899aa); set(U.uFogSun, F.sunGlow ?? 0x000000);
  U.uFogDen.value = F.density ?? 0.0006; U.uFogHeight.value = F.height ?? 0;
}

// ultra tier: per-map art direction lives in a map's optional `ultra` block; anything missing takes these
export const ULTRA_DEFAULTS = Object.freeze({
  exposure: null,                                                    // null: the map's atmosphere.exposure
  bloom: { threshold: 1.02, knee: 0.12, strength: 0.45, radius: 0.55 },   // display-referred: only the HDR overdrive (> 1) blooms
  hdr: 0.7,                                                          // emissive overdrive added after tone mapping
  fog: { density: 0.0009, falloff: 0.04, sunPower: 6, amount: 1 },
  caustics: { amount: 0, scale: 0.16, speed: 0.6, falloff: 0.12 },
  water: { micro: 1, distortion: 0.06, foamWidth: 1.4, foam: 0.85, absorb: [0.45, 0.12, 0.08], bed: null },
  particles: 1.5,                                                    // particle count multiplier (capped by the host)
  sailSSS: 1.35, bounce: null, wake: 'foam', shafts: null,
});
export function ultraOf(def) {
  const u = (def && def.ultra) || {}, D = ULTRA_DEFAULTS;
  return { ...D, ...u, bloom: { ...D.bloom, ...(u.bloom || {}) }, fog: { ...D.fog, ...(u.fog || {}) },
    caustics: { ...D.caustics, ...(u.caustics || {}) }, water: { ...D.water, ...(u.water || {}) } };
}
export function applyUltra(U, X) {
  U.uHFog.value.set(X.fog.density, X.fog.falloff, X.fog.sunPower, X.fog.amount);
  U.uCaus.value.set(X.caustics.amount, X.caustics.scale, X.caustics.speed, X.caustics.falloff);
  U.uUltra.value.x = X.hdr;
}

// stylized visual mode (Firewatch + Risk of Rain 2): per-map palette in a map's optional `stylized` block.
// fogNear / fogFar / water.mid default from the others when a map leaves them out.
export const STYLIZED_DEFAULTS = Object.freeze({
  shadow: 0x1c1438, fogMid: 0x6b3fa0, fogHorizon: 0xd9b8ff, fogNear: null, fogFar: null, key: null,
  fogStart: 40, fogEnd: 5200, fogHeightFalloff: 0.012, fogAmount: 1, skyHorizonMix: 0.5,
  rim: 0.35, shadowStrength: 0.65, exposure: 1.04, bloom: { threshold: 1.05, strength: 0.42, radius: 0.55 },
  grain: 0.025, split: 0.35, edge: 0.12, edgeOn: true,
  water: { shallow: null, mid: null, deep: null, bands: [1.2, 6], foamWidth: 1.3, ripple: 1 },
});
export function stylizedOf(def) {
  const u = (def && def.stylized) || {}, D = STYLIZED_DEFAULTS, W = (def && def.waterUniforms) || {}, A = (def && def.atmosphere) || {};
  const S = { ...D, ...u, bloom: { ...D.bloom, ...(u.bloom || {}) }, water: { ...D.water, ...(u.water || {}) } };
  const c = (x) => new THREE.Color(x), lerpC = (a, b, t) => c(a).lerp(c(b), t);
  S.fogNear = S.fogNear ?? lerpC(S.shadow, S.fogMid, 0.55); S.fogFar = S.fogFar ?? lerpC(S.fogMid, S.fogHorizon, 0.55);
  S.key = S.key ?? (A.sun && A.sun.color) ?? 0xfff0dc;
  S.water.shallow = S.water.shallow ?? W.shallow ?? 0x2a6a70; S.water.deep = S.water.deep ?? W.deep ?? 0x0a2030;
  S.water.mid = S.water.mid ?? lerpC(S.water.shallow, S.water.deep, 0.5);
  return S;
}
export function applyStylized(U, S) {
  U.uFogNear.value.set(S.fogNear); U.uFogMid.value.set(S.fogMid); U.uFogFar.value.set(S.fogFar); U.uFogHor.value.set(S.fogHorizon);
  U.uFogRange.value.set(S.fogStart, S.fogEnd, S.fogHeightFalloff, S.fogAmount);
  U.uShadowTint.value.set(S.shadow); U.uStyl.value.set(S.rim, S.shadowStrength, 0, 0);
  U.uWShallow.value.set(S.water.shallow); U.uWMid.value.set(S.water.mid); U.uWDeep.value.set(S.water.deep);
  U.uStylW.value.set(S.water.bands[0], S.water.bands[1], S.water.ripple, 0);
  if (S.skyHorizonMix > 0) U.uHorizon.value.lerp(new THREE.Color(S.fogHorizon), S.skyHorizonMix);   // the sky's horizon meets the fog
}

// ---------------------------------------------------------------------------------------------------------------
// The kit a map builds its scene with. Everything made through it is tracked and freed by dispose().
export function createKit({ U, T, quality = 'high', fxMaterial }) {
  const geos = new Set(), mats = new Set(), texs = new Set(), objs = new Set();
  const hi = quality !== 'low', ultra = quality === 'ultra';
  const kit = {
    THREE, U, T, quality, hi, ultra, wrapD: (d) => wrapD(d, T),
    geo(g) { geos.add(g); return g; },
    mat(m) { mats.add(m); return m; },
    tex(t) { texs.add(t); return t; },
    fx(opts) { return kit.mat(fxMaterial(U, ultra ? { ...opts, ultraOn: true } : opts)); },
    mesh(g, m, name) { const o = new THREE.Mesh(kit.geo(g), kit.mat(m)); o.name = name || 'fantasy'; o.castShadow = o.receiveShadow = false; return o; },
    // instanced props spread over the whole tile: wrapped round the boat in the vertex shader (fx materials only)
    instanced(g, m, count, name) {
      const o = new THREE.InstancedMesh(kit.geo(g), kit.mat(m), count);
      o.name = name || 'fantasy.inst'; o.frustumCulled = false; o.castShadow = o.receiveShadow = false;
      o.userData.noWrap = true; objs.add(o); return o;
    },
    // a count scaled for the quality tier
    n(count) { return Math.max(1, Math.round(ultra ? count * 1.35 : hi ? count : count * 0.5)); },
    dispose() {
      for (const o of objs) if (typeof o.dispose === 'function') o.dispose();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
      const n = { geometries: geos.size, materials: mats.size, textures: texs.size };
      geos.clear(); mats.clear(); texs.clear(); objs.clear();
      return n;
    },
    get counts() { return { geometries: geos.size, materials: mats.size, textures: texs.size }; },
  };
  return kit;
}

// dummy object for writing instance matrices
const _o = new THREE.Object3D();
export function setInst(inst, i, x, y, z, ry = 0, s = 1, rx = 0, rz = 0, sy = s) {
  _o.position.set(x, y, z); _o.rotation.set(rx, ry, rz); _o.scale.set(s, sy, s); _o.updateMatrix();
  inst.setMatrixAt(i, _o.matrix);
}

// ---------------------------------------------------------------------------------------------------------------
// geometry builders (organic; no sphere trees)

// a sweeping, twisted, tapered tube along a list of points; radius(t) callback, optional noise bulge
// fBm that repeats every whole turn round a tube: u in turns (0..1), z free (seam-free cross-sections)
function loopNoise(u, z, P) {
  const x = u * P, ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz), w = (i) => ((i % P) + P) % P;
  return lerp(lerp(h2(w(ix), iz), h2(w(ix + 1), iz), ux), lerp(h2(w(ix), iz + 1), h2(w(ix + 1), iz + 1), ux), uz);
}
export function loopFbm(u, z, P = 4, oct = 3) { let s = 0, a = 0.5, n = 0; for (let i = 0; i < oct; i++) { s += a * loopNoise(u, z, P); n += a; a *= 0.5; P *= 2; z *= 2; } return s / n; }

// organic tube: TubeGeometry along a Catmull-Rom curve with a radius profile, bark bulges and (optionally) fluted,
// gnarled wood: flutes = ridge count round the section, flute = groove depth (0..1, varies along the tube),
// fluteTwist = turns the ridges make along the tube, gnarl = slow lumps and knots (fraction of the radius).
// uv: x = metres along the tube, y = turns round it (0..1), so bark shaders get a seam-free, unstretched frame.
export function organicTube(points, { segments = 64, radial = 12, radius = (t) => 1, bulge = 0.15, seed = 1, closed = false,
  flutes = 0, flute = 0, fluteTwist = 0, gnarl = 0 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]))), closed, 'catmullrom', 0.5);
  const g = new THREE.TubeGeometry(curve, segments, 1, radial, closed);
  const pos = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv, P = new THREE.Vector3(), N = new THREE.Vector3();
  const len = curve.getLength(), sd = (seed % 997) * 1.37;
  // TubeGeometry puts ring j at curve(j / segments); move each vertex along its normal to radius(t) (+ bark bulges)
  for (let j = 0; j <= segments; j++) {
    const t = j / segments, c = curve.getPointAt(Math.min(t, 1)), m = t * len;
    for (let i = 0; i <= radial; i++) {
      const k = j * (radial + 1) + i, u = i / radial;
      P.fromBufferAttribute(pos, k); N.fromBufferAttribute(nrm, k);
      let b = 1 + bulge * (loopFbm(u, m / 7 + sd, 3) - 0.5) * 2 + 0.06 * Math.sin(u * TAU * 5 + t * 30);
      if (flutes > 0 && flute > 0) {
        const ph = u * TAU * flutes + fluteTwist * t * TAU + sd, ridge = 0.5 + 0.5 * Math.cos(ph);
        const depth = flute * (0.45 + 1.1 * loopFbm(u, m / 11 + sd * 2, flutes, 2));
        b *= 1 - Math.min(0.85, depth) * (1 - Math.pow(ridge, 0.45));
      }
      if (gnarl > 0) b *= 1 + gnarl * (loopFbm(u, m / 16 + sd * 3, 2, 3) - 0.5) * 2.4 + gnarl * 0.9 * Math.pow(Math.max(0, loopFbm(u, m / 5 + sd * 5, 3, 2) - 0.62) * 2.6, 2);
      const r = radius(t) * b;
      pos.setXYZ(k, c.x + N.x * r, c.y + N.y * r, c.z + N.z * r);
      uv.setXY(k, m, u);
    }
  }
  g.computeVertexNormals();
  for (let j = 0; j <= segments; j++) {   // the seam ring is two vertex columns: give both the same normal (no shading crease)
    const a = j * (radial + 1), b = a + radial;
    P.fromBufferAttribute(nrm, a).add(N.fromBufferAttribute(nrm, b)).normalize();
    nrm.setXYZ(a, P.x, P.y, P.z); nrm.setXYZ(b, P.x, P.y, P.z);
  }
  return g;
}

// jagged column (sea stack / basalt / spire): lathe of a profile with noisy facets
export function jaggedColumn({ height = 40, radius = 6, top = 0.3, sides = 9, rings = 14, jag = 0.25, seed = 1, lean = 0 } = {}) {
  const g = new THREE.CylinderGeometry(radius * top, radius, height, sides, rings, false);
  g.translate(0, height / 2, 0);
  const pos = g.attributes.position, r = rng(seed);
  const off = Array.from({ length: (rings + 1) * (sides + 1) }, () => 1 + (r() - 0.5) * 2 * jag);
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
    const ring = Math.round((y / height) * rings), a = Math.atan2(z, x), side = ((Math.round((a / TAU) * sides) % sides) + sides) % sides;
    const f = off[ring * (sides + 1) + side] * (1 + 0.15 * Math.sin(y * 0.35 + seed));
    pos.setXYZ(k, x * f + lean * y * y / height, y, z * f);
  }
  g.computeVertexNormals();
  return g;
}

// a crystal: hexagonal prism with a pointed tip (flat facets)
export function crystalGeometry({ height = 30, radius = 3, sides = 6, tip = 0.22, skew = 0 } = {}) {
  const pts = [new THREE.Vector2(0, -2), new THREE.Vector2(radius * 0.92, -2), new THREE.Vector2(radius, height * (1 - tip)), new THREE.Vector2(radius * 0.15, height * 0.985), new THREE.Vector2(0, height)];
  const g = new THREE.LatheGeometry(pts, sides);
  if (skew) g.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, skew, 0, 0, 0));
  const ng = g.toNonIndexed(); g.dispose(); ng.computeVertexNormals();
  return ng;
}

// an arch (half torus-like tube) between two feet, optional sag / noise
export function archGeometry({ span = 60, height = 35, thickness = 5, seed = 2, radial = 10, segments = 40, sag = 0, ...tube } = {}) {   // tube: flutes, gnarl…
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8, x = (t - 0.5) * span, y = Math.sin(t * Math.PI) * height - (sag ? Math.sin(t * Math.PI * 2) * sag : 0);
    pts.push(new THREE.Vector3(x, y - 3, (fbm2(t * 3, seed) - 0.5) * thickness));
  }
  return organicTube(pts, { ...tube, segments, radial, radius: (t) => thickness * (1.25 - 0.45 * Math.sin(t * Math.PI)), seed });
}

// a soft blob of leaf cards: n crossed quads around a dome (canopies, lichen, lily clusters)
export function cardCluster({ n = 12, radius = 20, size = 14, seed = 3, flat = 0.5 } = {}) {
  const r = rng(seed), geoms = [];
  for (let i = 0; i < n; i++) {
    const p = new THREE.PlaneGeometry(size * r.range(0.7, 1.3), size * r.range(0.6, 1.1));
    const th = r() * TAU, ph = r.range(0.1, 1.2), rr = radius * Math.sqrt(r());
    p.rotateX(-Math.PI / 2 + r.range(-0.6, 0.6)); p.rotateY(r() * TAU);
    p.translate(Math.cos(th) * rr, Math.sin(ph) * radius * flat * r(), Math.sin(th) * rr);
    geoms.push(p);
  }
  const g = mergeGeoms(geoms); for (const x of geoms) x.dispose();
  return g;
}

// merge non-indexed / indexed geometries with position, normal, uv (small local helper: no addons import)
export function mergeGeoms(list) {
  let vc = 0, ic = 0; const L = list.map((g) => (g.index ? g : g));
  for (const g of L) { vc += g.attributes.position.count; ic += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(vc * 3), nrm = new Float32Array(vc * 3), uv = new Float32Array(vc * 2), idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of L) {
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, c = p.count;
    pos.set(p.array.subarray(0, c * 3), vo * 3);
    if (n) nrm.set(n.array.subarray(0, c * 3), vo * 3);
    if (u) uv.set(u.array.subarray(0, c * 2), vo * 2);
    if (g.index) { for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.array[i] + vo; io += g.index.count; }
    else { for (let i = 0; i < c; i++) idx[io + i] = vo + i; io += c; }
    vo += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// displaced rock / island blob (icosahedron + fBm), y flattened below the waterline
export function rockGeometry({ radius = 20, detail = 3, rough = 0.35, seed = 4, squashY = 0.7, flatBottom = true } = {}) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.attributes.position, v = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k); const n = v.clone().normalize();
    const f = 1 + rough * (fbm2(n.x * 2.3 + seed, n.z * 2.3 + n.y * 1.7, 5) - 0.5) * 2;
    v.multiplyScalar(f); v.y *= squashY; if (flatBottom && v.y < -radius * 0.25) v.y = -radius * 0.25;
    pos.setXYZ(k, v.x, v.y, v.z);
  }
  g.computeVertexNormals();   // polyhedra are non-indexed: faceted normals
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// crisp, beveled solids (the fidelity pass): edges that catch the light instead of raw cubes and plain lathes

// a faceted prism with chamfered vertical edges: a pointed crystal (tip > 0: fraction of the height in the point) or a
// flat-topped column (tip = 0, topBevel = the cap's bevel in m). chamfer = how much of each corner is cut (0..0.5).
// Non-indexed (flat facets); uv: x = height in m, y = turns round. Base at y = -2 (sunk a little).
export function facetedPrism({ height = 30, radius = 3, sides = 6, chamfer = 0.16, tip = 0.2, topBevel = 0, skew = 0 } = {}) {
  const d = (Math.PI / sides) * chamfer, ring = (y, r) => {
    const out = []; for (let k = 0; k < sides; k++) { const a = (k / sides) * TAU; out.push([a - d, r, y], [a + d, r, y]); } return out;
  };
  const rings = [ring(-2, radius * 0.94)];
  if (tip > 0) rings.push(ring(height * (1 - tip), radius));
  else { rings.push(ring(height - topBevel, radius)); if (topBevel > 0) rings.push(ring(height, radius - topBevel)); }
  const pos = [], uv = [], P = (a, r, y) => [Math.cos(a) * r + skew * y, y, Math.sin(a) * r];
  const push = (v, a) => { pos.push(...P(v[0], v[1], v[2])); uv.push(v[2], ((v[0] / TAU) % 1 + 1) % 1); };
  const n = sides * 2;
  for (let j = 0; j < rings.length - 1; j++) {
    const A = rings[j], B = rings[j + 1];
    for (let i = 0; i < n; i++) { const i2 = (i + 1) % n; push(A[i]); push(B[i2]); push(B[i]); push(A[i]); push(A[i2]); push(B[i2]); }
  }
  const top = rings[rings.length - 1], apex = tip > 0 ? [0, 0, height] : [0, 0, height];
  for (let i = 0; i < n; i++) { const i2 = (i + 1) % n; push(top[i]); push(apex); push(top[i2]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// a box with beveled edges, w × h × d, base at y = 0 (centred in x and z). segs: bevel steps (1 = a chamfer)
export function bevelBox(w, h, d, bevel = 0.1, segs = 1) {
  const b = Math.min(bevel, w * 0.45, h * 0.45, d * 0.45), s = new THREE.Shape();
  s.moveTo(-w / 2 + b, -d / 2 + b); s.lineTo(w / 2 - b, -d / 2 + b); s.lineTo(w / 2 - b, d / 2 - b); s.lineTo(-w / 2 + b, d / 2 - b); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: segs, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, b, 0);
  return g;
}

// a square frame (a hopper step): outer side `size`, wall `wall`, height `h`, beveled; base at y = 0
export function bevelFrame(size, wall, h, bevel = 0.1, segs = 1) {
  const b = Math.min(bevel, wall * 0.3, h * 0.3), o = size / 2 - b, i = size / 2 - wall + b;
  const s = new THREE.Shape(); s.moveTo(-o, -o); s.lineTo(o, -o); s.lineTo(o, o); s.lineTo(-o, o); s.closePath();
  const hole = new THREE.Path(); hole.moveTo(-i, -i); hole.lineTo(-i, i); hole.lineTo(i, i); hole.lineTo(i, -i); hole.closePath(); s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: segs, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, b, 0);
  return g;
}

// a cluster of basalt columns on a hex grid: flat beveled caps stepping in height (outcrops, cliffs, stacks)
export function basaltCluster({ radius = 10, col = 1.6, hMin = 2, hMax = 12, seed = 5, sides = 6 } = {}) {
  const r = rng(seed), parts = [], dx = col * 1.78, dz = col * 1.54;
  for (let gz = -Math.ceil(radius / dz); gz <= Math.ceil(radius / dz); gz++) for (let gx = -Math.ceil(radius / dx); gx <= Math.ceil(radius / dx); gx++) {
    const x = gx * dx + (gz & 1) * dx / 2, z = gz * dz, d = Math.hypot(x, z) / radius;
    if (d > 1 || r() < 0.08) continue;
    const h = hMin + (hMax - hMin) * Math.pow(1 - d, 1.3) * r.range(0.6, 1.1) + fbm2(x * 0.2 + seed, z * 0.2) * 2;
    const g = facetedPrism({ height: Math.max(0.8, h), radius: col * r.range(0.86, 1.0), sides, chamfer: 0.12, tip: 0, topBevel: col * 0.14 });
    g.rotateY(r.range(-0.12, 0.12)); g.translate(x, -r.range(0, 0.6), z); parts.push(g);
  }
  const g = mergeGeoms(parts); for (const p of parts) p.dispose();
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// layout: scatter n things over a tile at least minGap apart from each other (and from whatever ok() rules out).
// L: an rng; T: tile size. Returns a function place(list, n, minGap, ok, make, tries).
export function scatter(L, T) {
  const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));
  return function place(list, n, minGap, ok, make, tries = 20000) {
    const start = list.length;
    for (let t = 0; list.length - start < n && t < tries; t++) {
      const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2);
      if (!ok(x, z)) continue;
      let clash = false; for (let i = start; i < list.length; i++) if (dist(x, z, list[i].x, list[i].z) < minGap) { clash = true; break; }
      if (!clash) list.push(make(x, z));
    }
    return list;
  };
}

// the far perimeter: a jagged wall all round the horizon (rows of offset ridges, centred on the origin, meant to ride
// with the boat), plus whatever spires(r) adds (a list of geometries, placed by the caller). hMin/hMax: ridge height.
// profile: 'jagged' (the original saw-edged ridge), or a calmer silhouette for the backdrop:
//   'smooth'  rolling layered ridges;  'mesa' flat-topped tablelands with sheer cliffs and talus;
//   'stepped' terraced cliffs;  'tabular' a level wall with sheer faces (ice shelf, tabular bergs)
// The calm profiles use periodic low-frequency harmonics (no per-vertex randomness), so the skyline reads as shapes.
export function ridgeRing({ R, seg = 360, rows = 3, hMin, hMax, seed, spires = null, base = -20, profile = 'jagged' }) {
  if (profile !== 'jagged') return calmRing({ R, seg: Math.max(seg, 720), rows, hMin, hMax, seed, spires, base, profile });
  const r = rng(seed), pos = [], parts = [];
  for (let k = 0; k < rows; k++) {
    const Rk = R * (1 + 0.07 * k), sc = 1 + 0.3 * k, h = new Float32Array(seg);
    for (let i = 0; i < seg; i++) h[i] = r();
    for (let pass = 0; pass < 6; pass++) { const c = h.slice(); for (let i = 0; i < seg; i++) h[i] = (c[(i + seg - 1) % seg] + 2 * c[i] + c[(i + 1) % seg]) / 4; }
    let lo = Infinity, hi = -Infinity; for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const top = [], mid = [], bot = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU + k * 0.37, base01 = (h[i] - lo) / (hi - lo || 1), spike = Math.pow(r(), 4) * 0.7 + (i % 2 ? 0 : 0.08);
      const hh = (hMin + (hMax - hMin) * (0.75 * base01 + spike)) * sc, rr = Rk * (1 + r.range(-0.012, 0.012));
      top.push([Math.cos(a) * rr, hh, Math.sin(a) * rr]);
      mid.push([Math.cos(a) * rr * 0.988, hh * r.range(0.35, 0.6), Math.sin(a) * rr * 0.988]);
      bot.push([Math.cos(a) * rr * 0.975, base, Math.sin(a) * rr * 0.975]);
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      for (const [A, B] of [[top, mid], [mid, bot]]) pos.push(...A[i], ...B[i], ...B[j], ...A[i], ...B[j], ...A[j]);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.computeVertexNormals(); parts.push(g);
  if (spires) parts.push(...spires(r));
  const out = mergeGeoms(parts); for (const p of parts) p.dispose();
  return out;
}

// periodic noise round the ring: a sum of harmonics with random phases, normalised to 0..1
function ringNoise(r, n, kMin, kMax, fall) {
  const amp = [], ph = [], kk = [];
  for (let k = kMin; k <= kMax; k++) { kk.push(k); amp.push(Math.pow(k, -fall) * r.range(0.6, 1.4)); ph.push(r() * TAU); }
  const h = new Float32Array(n); let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU; let v = 0; for (let j = 0; j < kk.length; j++) v += amp[j] * Math.sin(kk[j] * a + ph[j]); h[i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < n; i++) h[i] = Math.min(1, Math.max(0, (h[i] - lo) / (hi - lo || 1)));   // clamped: h is float32 but lo / hi are not (a hair below 0 → pow() NaN)
  return h;
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// terrace a 0..1 height into L flat levels joined by steep risers (riser = the fraction of each level that climbs)
const terrace = (t, L, riser) => { const f = t * L, i = Math.min(L - 1, Math.floor(f)); return (i + sstep(1 - riser, 1, f - i)) / L; };
function calmRing({ R, seg, rows, hMin, hMax, seed, spires, base, profile }) {
  const r = rng(seed), pos = [], parts = [];
  for (let k = 0; k < rows; k++) {
    const Rk = R * (1 + 0.09 * k), sc = 1 + 0.32 * k, n = ringNoise(r, seg, 2, profile === 'smooth' ? 22 : 30, profile === 'smooth' ? 1.5 : 1.1);
    const cols = [];   // each column: points from the skyline down to the base, outermost first
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU + k * 0.41, ca = Math.cos(a), sa = Math.sin(a), t = n[i];
      let q, prof;
      if (profile === 'smooth') { q = Math.pow(t, 1.3); prof = [[1, 1], [0.995, 0.72], [0.985, 0.38], [0.97, 0]]; }
      else if (profile === 'mesa') { q = terrace(t, 3, 0.16) * 0.85 + 0.15 * sstep(0.2, 0.9, t); prof = [[1, 1], [0.9995, 0.9], [0.997, 0.55], [0.988, 0.28], [0.975, 0]]; }
      else if (profile === 'stepped') { q = terrace(t, 6, 0.12); prof = [[1, 1], [0.9995, 0.93], [0.996, 0.7], [0.993, 0.62], [0.99, 0.35], [0.978, 0]]; }
      else { q = 0.82 + 0.18 * terrace(t, 2, 0.08); prof = [[1, 1], [0.9998, 0.97], [0.9995, 0.15], [0.993, 0]]; }   // tabular
      const hh = (hMin + (hMax - hMin) * q) * sc;
      cols.push(prof.map(([rf, yf]) => { const rr = Rk * rf, y = base + (hh - base) * yf; return [ca * rr, y, sa * rr]; }));
    }
    for (let i = 0; i < seg; i++) {
      const A = cols[i], B = cols[(i + 1) % seg];
      for (let j = 0; j < A.length - 1; j++) pos.push(...A[j], ...A[j + 1], ...B[j + 1], ...A[j], ...B[j + 1], ...B[j]);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.computeVertexNormals(); parts.push(g);
  if (spires) parts.push(...spires(r));
  const out = mergeGeoms(parts); for (const p of parts) p.dispose();
  return out;
}
// a butte, mesa block or karst tower for the far backdrop (base at y = 0, flat-shaded facets, irregular footprint):
// cap 'flat' = a tableland with sheer cliffs, a ledge and a talus apron; 'round' = a karst tower with a domed top;
// 'table' = a tabular ice block (sheer all the way down)
export function butteGeometry({ height, radius, seed = 1, sides = 22, cap = 'flat', stretch = 1 }) {
  const r = rng(seed), H = height, W = radius;
  const P = cap === 'round' ? [[1.25, 0], [1.02, 0.08], [1.0, 0.45], [0.92, 0.72], [0.74, 0.88], [0.44, 0.97], [0, 1]]
    : cap === 'table' ? [[1.04, 0], [1.0, 0.04], [0.995, 0.96], [0.97, 1], [0, 1]]
    : [[1.45, 0], [1.08, 0.2], [1.0, 0.24], [0.985, 0.58], [0.8, 0.61], [0.78, 0.97], [0.75, 1], [0, 1]];
  const g = new THREE.LatheGeometry(P.map(([x, y]) => new THREE.Vector2(x * W, y * H)), sides), p = g.attributes.position;
  const ph = [r() * TAU, r() * TAU, r() * TAU], am = [r.range(0.08, 0.16), r.range(0.05, 0.1), r.range(0.03, 0.06)];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x);
    const f = 1 + am[0] * Math.sin(2 * a + ph[0]) + am[1] * Math.sin(3 * a + ph[1]) + am[2] * Math.sin(5 * a + ph[2]);
    p.setX(i, x * f * stretch); p.setZ(i, z * f);
  }
  const out = g.toNonIndexed(); g.dispose(); out.computeVertexNormals();
  return out;
}

// a matrix from position, Euler angles and a uniform scale
export const M4 = (x, y, z, rx, ry, rz, s = 1, order = 'XYZ') => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order)), new THREE.Vector3(s, s, s));
// merge geometries and free the parts
export const mergeFree = (parts) => { const g = mergeGeoms(parts); for (const p of parts) p.dispose(); return g; };
