// terrain.js — Lake Coeur d'Alene scenery around the NIC beach: elevation-correct hills and far mountains
// (three nested height grids), Ponderosa pine + Douglas fir forest (instanced, real size), a signed
// distance-to-shore field for the water shader and the course, and night town lights.
//
// World frame (see world.js): metres, +y up, calm lake y = 0, +x = bearing 100° (ESE), +z = bearing 190°.
// The DEM (assets/cda-*.png) is in GEO metres; the scene is geo × WORLD_SCALE, uniformly in x, y and z,
// so every skyline angle seen from a scaled position is the real one. Trees and lights keep REAL size.
// All public queries (heightAt, isWater, distanceToShore, ...) take and return WORLD metres.
// The whole scenery lives in `group`, which slides with the boat only once it leaves the bounds capsule
// (setBounds), so the shore never gets closer than its view from the capsule edge (see update()).
// Shaders: MeshStandardMaterial patched with onBeforeCompile for earth curvature + aerial perspective:
// night = height-dependent haze in display-linear; day (after setFog) = exactly three's FogExp2
// (same depth, same mix space, same colour), so the terrain fades like the fogged water next to it.
// material.fog = false so scene.fog is never applied twice.
import * as THREE from 'three';
import { WORLD_SCALE, latLonToWorld } from './world.js';
import { AREA, IS_CDA } from './areas.js';   // ?lake=: DEM files, default capsule; CdA-only masks/bakes are off elsewhere
import { LOOK } from './look.js';
import { buildUnderwaterLife } from './underwaterLife.js';   // look 31
import { weedMaskGLSL } from './weedMask.js';   // look 32
import { bathyCurve, bathyDepth, DAY_WATER_OPTICS as WO, WATER_PRESET, WATER_OPT } from './waterOptics.js';   // look 39
export { bathyCurve, bathyDepth };

const S = WORLD_SCALE;

// ---------------------------------------------------------------------------------------------
// Shared GLSL: curvature drop with standard refraction (k = 0.13 → effective radius R / 0.87). The world is
// geo × S in all three axes, so the drop that keeps real skyline angles uses an earth radius of R · S.
export const EARTH_RADIUS_WORLD = 6371000 * S;
export const GLSL_CURVATURE = /* glsl */ `
float curvatureDrop(vec3 worldPos, vec3 camPos) {
  vec2 d = worldPos.xz - camPos.xz;
  return dot(d, d) * (0.87 / (2.0 * ${EARTH_RADIUS_WORLD.toFixed(1)}));
}
`;
export const curvatureDropCPU = (d) => (d * d * 0.87) / (2 * EARTH_RADIUS_WORLD);

// Default bounds capsule (world m): the shoreline corridor from off the NIC beach to off the resort.
// The course owner replaces it with setBounds(course.bounds). TERRAIN_DISC is kept for old callers
// (app.js uses its centre as the skyline eye) and is the capsule's enclosing disc.
export const DEFAULT_BOUNDS = Object.freeze(AREA.bounds || { ax: -250, az: -40, bx: 1000, bz: -70, r: 230 });
function discOf(b) {
  const L = Math.hypot(b.bx - b.ax, b.bz - b.az);
  return { center: new THREE.Vector3((b.ax + b.bx) / 2, 0, (b.az + b.bz) / 2), radius: L / 2 + b.r };
}
export const TERRAIN_DISC = discOf(DEFAULT_BOUNDS);

const LEVELS = [ // finest first; half = geo metres, waterY = world metres
  { name: 'near', half: 1600, file: `${AREA.dem}-near.png`, waterY: -2.1 },
  { name: 'mid', half: 8000, file: `${AREA.dem}-mid.png`, waterY: -2.1 },
  { name: 'far', half: 40000, file: `${AREA.dem}-far.png`, waterY: -5.6 }, // a bit deeper far out (depth precision)
];
// Segment counts chosen so each inner grid's edge falls exactly on the outer grid's vertex lines.
const QUALITY = {
  // trees: budget; treeNear: detailed variants this close to the course line; treeFall: density falloff exponent
  // beyond TREE_NEAR; treeLeaf: max instances per culling tile (tiles split down to TREE_TILE while fuller)
  // groundFar: the procedural ground layers (FS_GROUND) fade back to the vertex colours by this distance (world m)
  // treeHero: hero trees (~150–190 triangles) this close to the course; treeCast: trees within treeShadow of it
  // (hero + near variants) cast + receive sun shadows (shadows.js policy: 'high' only); ridgeTrees: instance budget of the far tree-line clumps on the distant ridges (0 = none)
  high: { near: 256, mid: 380, far: 320, trees: 60000, lights: 2600, treeNear: 1100, treeFall: 1.15, treeLeaf: 1200, treeWide: 1, groundFar: 900,
    treeHero: 150, treeCast: true, treeShadow: 400, ridgeTrees: 40000, lidarTrees: 24000 },   // sunset pass: 9000 → 14000 (crest + hillside fill); pass 2: → 22000 (+ dense fill across the lake)
    // pass 3: trees 21000 → 34000 and a gentler falloff (1.6 → 1.15) for denser shore and hills; ridgeTrees → 40000 (packed far shore)
  low: { near: 160, mid: 190, far: 160, trees: 3500, lights: 1200, treeNear: 400, treeFall: 7.0, treeLeaf: 400, treeWide: 1.2, groundFar: 450, groundLite: true,
    treeHero: 0, treeCast: false, treeShadow: 0, ridgeTrees: 0, treeLite: true, lidarTrees: 4000 },
};
const SKIRT = { near: 6, mid: 28, far: 210 };     // world m
const TREE_RADIUS = 4200;                        // world m around TREE_C
const TREE_C = IS_CDA ? { x: 500, z: 0 } : { x: 0, z: 0 };
const TREE_K = AREA.trees != null ? AREA.trees : 1;   // areas.js trees: share of the conifer forest (San Diego's dry urban shore: few)
const TREE_NEAR = 1100;                          // full tree density this close to the course (detail: Q.treeNear)
const TREE_SHORE_RADIUS = 2400;                  // world m from course: beyond this, no full 3D trees
const TREE_SHORE_TAPER  = 150;                   // m: smooth scale-out zone at the outer edge
const TREE_TILE = 320;                           // smallest culling tile (world m) for tighter near/far frustum culling
const TREE_TILE_MIN = 120;                       // a tile with fewer trees merges back into its parent tile
const TREE_PAD = 12;                             // bounding-sphere pad: curvature drop + sway
const COURSE_SEG = IS_CDA ? { ax: -500, az: -60, bx: 1500, bz: -90 } : { ax: -700, az: 0, bx: 700, bz: 0 };   // NIC spit … resort … Tubbs (world m)
function courseDist(x, z) {
  const c = COURSE_SEG, abx = c.bx - c.ax, abz = c.bz - c.az;
  const t = clamp(((x - c.ax) * abx + (z - c.az) * abz) / (abx * abx + abz * abz), 0, 1);
  return Math.hypot(x - c.ax - abx * t, z - c.az - abz * t);
}
export const TREE_SINK = 1.2;                    // trunk base below the drawn surface (m)
const RESORT_GEO = { x: 1462, z: -232 };         // old optional tower (geo), only with opts.resort
// Shore field (world m): square, centred on the course area (NIC beach … resort … Tubbs Hill), 4 m texels.
export const SHORE_FIELD = Object.freeze({ cx: IS_CDA ? 700 : 0, cz: IS_CDA ? -100 : 0, size: 4096, res: 1024 });

// Places (world m) from lat/lon
const P_TUBBS = latLonToWorld(47.6657, -116.7763);       // Tubbs Hill summit (GNIS, 772 m)
const P_TUBBS_FOOT = latLonToWorld(47.6705, -116.7770);  // its north foot (town side)
const P_RESORT = latLonToWorld(47.67248, -116.78437);    // Coeur d'Alene Resort, Lake Tower
const P_CITYPARK_LAWN = latLonToWorld(47.67456, -116.78960);  // City Park lawn centre (landmarks.js)
// named points aligned with landmarks.points (world m, on the shore / tower footprint)
const ACROSS_C = IS_CDA ? { x: 600, z: -120 } : { x: 0, z: 0 };   // pass 3: centre of the across-lake view (= RIDGE_C)
const POINTS = { nicBeach: { x: 286, z: -253 }, cityPark: { x: 725, z: -245 }, resortTower: { x: 1023, z: -178 } };

// ---------------------------------------------------------------------------------------------
// small math helpers
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const box = (v, a, b, f) => smooth(a - f, a + f, v) * (1 - smooth(b - f, b + f, v));
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const lin = (hex) => [s2l(((hex >> 16) & 255) / 255), s2l(((hex >> 8) & 255) / 255), s2l((hex & 255) / 255)];
const g3 = (hex) => `vec3(${lin(hex).map((v) => v.toFixed(4)).join(', ')})`;   // sRGB hex → linear GLSL vec3
const LBF = LOOK.lakebed.floor || { on: false };   // look 32
const f2s = (a) => a.map((v) => (+v).toFixed(3)).join(', ');

// look 19: lake depth (m, positive down) at `d` m from shore (LOOK.lakebed.bathy); x, z add sandbar / ripple variation.
// env.js mirrors the smooth profile (no x, z terms) in GLSL where it has to estimate the depth.
// look 36: the shelf profile (Grant: 0 → −4.2 m at 80–90 m, then smoothly to −22 m, no seam). Shelf: shelfTo·(0.4u + 0.6u²),
// u = d / shelfAt (gentle at the beach, 0.53 m deep at 20 m, 2.4 m at 60 m); beyond it a cubic Hermite from shelfTo to the
// channel over deepReach m that starts with the shelf's own slope and flattens out (monotone, C¹ at the join).
// Without shelfAt: look 35's eased curve over `reach`. env.js BATHY_GLSL is the same curve.
// look 39: bathyCurve / bathyDepth live in waterOptics.js (three-free, so the node tests can load them); re-exported
// here unchanged for every existing importer (app.js, tests).
function hash2(ix, iz) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, z) { // value noise 0..1
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
function fbm(x, z, oct = 3) { // ≈ −1..1
  let s = 0, a = 0.5, n = 0;
  for (let o = 0; o < oct; o++) { s += a * (vnoise(x, z) * 2 - 1); n += a; x = x * 2.03 + 17.1; z = z * 2.03 - 9.7; a *= 0.5; }
  return s / n;
}
function mulberry32(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------------------------------------
// Height data. Each level (sampled in WORLD metres): raw height H (water → ≤ 0), effective height E
// (water → waterY, land ≥ 0.25, so the bilinear surface crosses y = 0 at the shoreline), water flag W
// (also as float Wf for smooth sub-pixel shore lines), distance-to-water D and distance-to-land L (m).
function chamfer(seed, w, h) { // two-pass chamfer distance (pixels) to the nearest seed pixel
  const n = w * h, D = new Float32Array(n), INF = 1e9, R2 = Math.SQRT2;
  for (let i = 0; i < n; i++) D[i] = seed[i] ? 0 : INF;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; let d = D[i];
    if (x > 0) d = Math.min(d, D[i - 1] + 1);
    if (y > 0) { d = Math.min(d, D[i - w] + 1); if (x > 0) d = Math.min(d, D[i - w - 1] + R2); if (x < w - 1) d = Math.min(d, D[i - w + 1] + R2); }
    D[i] = d;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; let d = D[i];
    if (x < w - 1) d = Math.min(d, D[i + 1] + 1);
    if (y < h - 1) { d = Math.min(d, D[i + w] + 1); if (x < w - 1) d = Math.min(d, D[i + w + 1] + R2); if (x > 0) d = Math.min(d, D[i + w - 1] + R2); }
    D[i] = d;
  }
  return D;
}
function decodeLevel(img, lv) {
  const { w, h } = img, src = img.rgba || img.data, n = w * h;
  const H = new Float32Array(n), E = new Float32Array(n), W = new Uint8Array(n), Wf = new Float32Array(n), Ld = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = src[i * 4] * 256 + src[i * 4 + 1], hh = (v / 10 - 200) * S, water = src[i * 4 + 2] > 127;
    W[i] = water ? 1 : 0; Wf[i] = W[i]; Ld[i] = 1 - W[i];
    H[i] = water ? Math.min(hh, 0) : Math.max(hh, 0);
    E[i] = water ? lv.waterY : Math.max(hh, 0.25);
  }
  const half = lv.half * S, px = (2 * half) / w;    // world metres per pixel
  const D = chamfer(W, w, h), L = chamfer(Ld, w, h);
  for (let i = 0; i < n; i++) { D[i] = Math.min(D[i] * px, 1e6); L[i] = Math.min(L[i] * px, 1e6); }
  return { ...lv, geoHalf: lv.half, half, w, h, px, H, E, W, Wf, D, L };
}

// Exact RGBA from an 8-bit RGBA, non-interlaced PNG (the shore-field bake). A 2D canvas premultiplies alpha, so
// getImageData returns R = G = B = 0 wherever A = 0 (93 % of shore-field.png); inflate and unfilter it instead.
export async function decodePngRGBA(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), idat = [];
  let p = 8, w = 0, h = 0, n = 0;
  while (p + 8 <= u8.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
    if (type === 'IHDR') {
      w = dv.getUint32(p + 8); h = dv.getUint32(p + 12);
      if (u8[p + 16] !== 8 || u8[p + 17] !== 6 || u8[p + 20] !== 0) throw new Error('decodePngRGBA: not 8-bit RGBA non-interlaced');
    } else if (type === 'IDAT') { idat.push(u8.subarray(p + 8, p + 8 + len)); n += len; }
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const z = new Uint8Array(n);
  for (let o = 0, k = 0; k < idat.length; o += idat[k].length, k++) z.set(idat[k], o);
  const raw = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const stride = w * 4, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[row + x - 4] : 0, b = y > 0 ? out[row - stride + x] : 0, c = x >= 4 && y > 0 ? out[row - stride + x - 4] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[row + x] = v & 255;
    }
  }
  return { w, h, rgba: out };
}

function bilin(g, arr, x, z) {
  const fx = clamp((x + g.half) / g.px - 0.5, 0, g.w - 1.0001), fz = clamp((z + g.half) / g.px - 0.5, 0, g.h - 1.0001);
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * g.w + ix;
  return (arr[i] * (1 - tx) + arr[i + 1] * tx) * (1 - tz) + (arr[i + g.w] * (1 - tx) + arr[i + g.w + 1] * tx) * tz;
}

// Exact squared Euclidean distance transform (Felzenszwalb & Huttenlocher), in place on a w×h grid.
function edt1d(f, n, d, v, zz) {
  let k = 0; v[0] = 0; zz[0] = -1e20; zz[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= zz[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; zz[k] = s; zz[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (zz[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
}
function edt2d(grid, w, h) {
  const n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), zz = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, h, d, v, zz);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, w, d, v, zz);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
}

// ---------------------------------------------------------------------------------------------
// Palette (sRGB hex → linear), from the reference photos: summer North Idaho — dark green conifers,
// gold-green dry grass on open slopes, irrigated lawns in town and at the parks, grey granite/basalt.
const PAL = {
  sand: lin(LOOK.nicBeach.sand), wetSand: lin(LOOK.lakebed.paleSand), gravel: lin(LOOK.nicBeach.gravel ?? 0x917b5c), bed: lin(0x4a3f2e), bedSand: lin(LOOK.lakebed.paleSand),   /* look 22: wet/submerged #8a7656 (was wet a08c68, gravel 857c6b, bed 3f3b30, bedSand 8f7f60) */   /* look 16: paler sunlit bed sand (was 0x7a6c50) */
  stone: lin(0x575247),
  dryGrass: lin(0x8f8852), dryGrass2: lin(0xa69862), grass: lin(0x6b7a40), lawn: lin(0x5f8a3a),
  city: lin(0x5d6a50), roof: lin(0x7d7a72),
  forest: lin(0x2b3a30), forest2: lin(0x3a4a39), forestBlue: lin(0x2c3c3a), ridge: lin(0x4a5346), forestFloor: lin(0x34452e),
  rock: lin(0x807c74), rock2: lin(0x6a655d),
};
// masks in GEO metres (the DEM frame)
function cityMask(x, z, h) { if (!IS_CDA) return 0; return box(x, -500, 3500, 250) * box(z, -4500, -150, 120) * (1 - smooth(32, 50, h)); }
// Sandy beaches, as a function of a SHORE point (WORLD m): the NIC spit tip and Yap-Keehn-Um beach, City Park
// and City Beach west of the resort (x ≈ 70…960, as landmarks.js's sand strip), and the river face of the spit
// near its tip. Everything else (the river bank above the spit, the resort frontage, the marina, Tubbs Hill's
// rocky shore, the far shores) is not a beach. ~30 m feathered ends.
function beachShore(x, z) { if (!IS_CDA) return 0; return box(x, 70, 962, 16) * smooth(-452, -402, z) * (1 - smooth(-140, -110, z)); }
// sand width (world m) at a beach shore point (cf. landmarks.js sandW)
function sandWidth(x, z) {
  const lerp = (a, b, t) => a + (b - a) * t;
  let w;
  if (z < -300) w = lerp(6, 18, smooth(-360, -290, z));
  else if (x < 200) w = 24;
  else if (x < 600) w = lerp(24, 14, smooth(200, 340, x));
  else if (x < 870) w = lerp(14, 17, smooth(600, 680, x));
  else w = lerp(17, 9, smooth(870, 950, x));
  if (z >= -300 && x < 870) w *= LOOK.nicBeach.widen;   // look 14: wider NIC / City Park strip
  return w * (0.85 + 0.3 * vnoise(x / 55 + 3.1, z / 55));
}
// sand on land (geo-metre arguments like the other masks): beach shores only, low and near the water
function beachMask(x, z, h, dW) { return beachShore(x * S, z * S) * (1 - smooth(2.0, 3.0, h)) * (1 - smooth(34, 48, dW)); }   // look 14: was 26..38 (wider beach)
// town street/yard canopy (0 = open lawn / field, 1 = closed canopy), geo metres; shared by colour and trees
function townCanopy(x, z) {
  const yard = 0.3 + 0.7 * smooth(-0.45, 0.1, fbm(x / 95 + 9, z / 95 - 4, 2));
  const lawn = smooth(0.18, 0.36, fbm(x / 210 - 3, z / 210 + 8, 2));
  return yard * (1 - lawn);
}
function nicMask(x, z) { if (!IS_CDA) return 0; return box(x, -720, 520, 80) * box(z, -620, -150, 60); }                // NIC campus point
// Tubbs Hill: the forest starts at the hill's north base (≈ lat 47.6705), a feathered line in WORLD metres
// through (1200, −52), (1480, −102), (1700, −62); the town strip north of it (3rd St lot, E Lakeside Ave)
// stays open. Arguments are geo metres like the other masks.
const TUBBS_BASE = [[1200, -52], [1480, -102], [1700, -62]];
function tubbsBaseZ(xw) {
  const B = TUBBS_BASE;
  if (xw <= B[0][0]) return B[0][1];
  for (let i = 1; i < B.length; i++) if (xw <= B[i][0]) { const t = (xw - B[i - 1][0]) / (B[i][0] - B[i - 1][0]); return B[i - 1][1] + (B[i][1] - B[i - 1][1]) * t; }
  return B[B.length - 1][1];
}
const tubbsX = (xw) => box(xw, 1160, 1860, 50);
function tubbsMask(x, z) { if (!IS_CDA) return 0; const xw = x * S, zw = z * S, zb = tubbsBaseZ(xw); return tubbsX(xw) * smooth(zb - 12, zb + 28, zw) * (1 - smooth(560, 640, zw)); }
// the town strip between the base line and ~350 m north of it
function tubbsTownMask(x, z) { if (!IS_CDA) return 0; const xw = x * S, zw = z * S, zb = tubbsBaseZ(xw); return tubbsX(xw) * (1 - smooth(zb - 12, zb + 28, zw)) * smooth(zb - 400, zb - 320, zw); }

// colour + detail amount for a land/shore point (all arguments geo metres except y = world drawn height)
function surfaceColor(x, z, h, slopeDeg, dW, y) {
  if (y < -0.3) return [mix3(PAL.bed, PAL.bedSand, 0.7 * beachShore(x * S, z * S)), 0];   // sandy bottom off beaches
  const n1 = fbm(x / 420, z / 420, 3), n2 = fbm(x / 70 + 31, z / 70 - 7, 2), n3 = fbm(x / 160 - 5, z / 160 + 11, 2);
  const city = cityMask(x, z, h), tub = tubbsMask(x, z);
  // forest cover: slopes and hills dense, flats patchy, city sparse; Tubbs Hill fully forested
  const slopeF = smooth(4, 16, slopeDeg), hillF = smooth(15, 70, h);
  let ff = clamp(0.25 + 0.75 * Math.max(slopeF, hillF) + 0.4 * n1, 0, 1) * (1 - 0.8 * city) * TREE_K;
  ff = Math.max(ff, tub * smooth(2, 8, h) * (0.82 + 0.18 * n2));
  // pass 3: the hills across the lake are near-continuous conifer forest (little bare ground between the trees)
  { const wx = x * S - ACROSS_C.x, wz = z * S - ACROSS_C.z, az = Math.atan2(wz, wx), d = Math.hypot(wx, wz);
    const acr = smooth(-0.5, -0.2, az) * (1 - smooth(2.0, 2.3, az)) * smooth(1100, 1700, d) * smooth(4, 14, h) * (1 - city);
    ff = Math.max(ff, acr * (0.9 + 0.1 * n2) * TREE_K); }
  const fc = smooth(0.3, 0.85, ff);   // linear-light mixing is dominated by the brighter grass: sharpen cover
  // open ground: dry gold-green grass on the open slopes, greener on the flats
  let col = mix3(PAL.dryGrass, PAL.dryGrass2, clamp(0.5 + n2 * 0.9, 0, 1));
  col = mix3(PAL.grass, col, smooth(2, 14, slopeDeg) * 0.7 + 0.3 * clamp(0.5 + n3, 0, 1));
  let fcol = mix3(PAL.forest, PAL.forest2, clamp(0.5 + n2 * 0.9, 0, 1));
  fcol = mix3(fcol, PAL.forestBlue, clamp(n1 * 1.5, 0, 0.6));
  fcol = mix3(fcol, PAL.ridge, smooth(800, 1250, h) * 0.2);  // slightly thinner forest on the highest ridges (pass 5: was 0.45, read as bald)
  col = mix3(col, fcol, fc);
  // town: lawns, roofs and street trees
  const tc = Math.max(townCanopy(x, z), nicMask(x, z) * 0.8);
  let town = mix3(mix3(PAL.lawn, PAL.grass, clamp(0.5 + n3, 0, 1)), PAL.city, clamp(0.25 + 0.3 * n2, 0.08, 0.45));
  town = mix3(town, mix3(PAL.forestFloor, PAL.forest, 0.5), smooth(0.25, 0.8, tc) * 0.8);   // shade under the canopy
  col = mix3(col, town, city * 0.85);
  // grey rock on the steepest ground, and on Tubbs Hill's lake bluffs
  const rock = Math.max(smooth(30, 44, slopeDeg) * smooth(40, 300, h) * (1 - tub), tub * smooth(26, 38, slopeDeg) * (1 - smooth(4, 9, dW))) * clamp(0.6 + n2, 0, 1);
  col = mix3(col, mix3(PAL.rock, PAL.rock2, clamp(0.5 + n3, 0, 1)), rock * 0.85);
  // rocky/gravel lake margin, then the NIC/City Park beach sand on top
  // non-beach shores (resort frontage, marina, Tubbs, river bank): a thin DARK wet-stone edge, never a pale
  // gravel band (it read as a grey/beige strip along the resort in the owner's GPU view)
  const beach = beachMask(x, z, h, dW), bs = beachShore(x * S, z * S);
  const shore = (1 - smooth(1.2, 2.2, h)) * (1 - smooth(2, 5, dW)) * (1 - bs);
  col = mix3(col, PAL.stone, shore * 0.6);
  col = mix3(col, mix3(PAL.wetSand, PAL.sand, smooth(3, 12, dW)), beach);
  if (y < 0.05) col = mix3(col, bs > 0.5 ? PAL.wetSand : PAL.stone, 0.5);
  return [col, clamp(Math.max(ff, city * tc) * (1 - beach) * (1 - rock * 0.5), 0, 1)];
}

// ---------------------------------------------------------------------------------------------
// Shader patch (curvature + haze/fog + night light scale + forest detail) shared by terrain, trees, resort.
const VS_DECL = /* glsl */ `
varying vec3 vTerWorld;
varying vec2 vTerLocal;
varying float vTerFogDepth;
#ifdef TERRAIN_DETAIL
attribute float aDetail;
varying float vTerDetail;
#endif
#ifdef TERRAIN_GROUND
varying float vTerH;
varying float vTerSlope;
#endif
${GLSL_CURVATURE}
`;
const VS_PROJECT = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vTerLocal = mvPosition.xz;
vec4 terWorld = modelMatrix * mvPosition;
#ifdef TERRAIN_GROUND
  vTerH = terWorld.y;   // height above the lake (before the curvature drop)
  vTerSlope = 1.0 - clamp( normalize( mat3( modelMatrix ) * objectNormal ).y, 0.0, 1.0 );
#endif
terWorld.y -= curvatureDrop( terWorld.xyz, cameraPosition );
vTerWorld = terWorld.xyz;
#ifdef TERRAIN_DETAIL
  vTerDetail = aDetail;
#endif
mvPosition = viewMatrix * terWorld;
vTerFogDepth = - mvPosition.z;
gl_Position = projectionMatrix * mvPosition;
`;
const FS_DECL = /* glsl */ `
uniform vec3 uHazeColor;
uniform vec3 uSkyColor;
uniform float uHazeDensity;
uniform vec3 uHazeTint;
uniform float uHazeH;
uniform float uHazeAmt;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uDayHaze;
uniform float uLightScale;
uniform vec3 uFogSunDir;   // look pass 08: toward the sun
uniform float uFogWarm;    // ... and how much the fog warms looking that way
uniform float uFwFogOn;
uniform vec3 uFwFogNear;
uniform vec3 uFwFogMid;
uniform vec3 uFwFogFar;
uniform vec2 uFwFogBands;
varying vec3 vTerWorld;
varying vec2 vTerLocal;
varying float vTerFogDepth;
#ifdef TERRAIN_DETAIL
varying float vTerDetail;
#define TER_FOREST vTerDetail
#endif
${'' /* the noise + ground declarations are also used alone by patchGround (landmarks) */}
#if defined( TERRAIN_DETAIL ) || defined( TERRAIN_GROUND )
float terHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float terNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(terHash(i), terHash(i + vec2(1.0, 0.0)), u.x), mix(terHash(i + vec2(0.0, 1.0)), terHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
#endif
#ifdef TERRAIN_GROUND
#ifndef TER_FOREST
#define TER_FOREST 0.0
#endif
uniform sampler2D uShoreField;
uniform vec2 uShoreOrigin;
uniform float uShoreSize;
uniform float uGroundFar;
#if defined( TERRAIN_DETAIL ) && defined( TERRAIN_GROUND )
uniform sampler2D uOrthoNear;
uniform sampler2D uOrthoMid;
uniform float uOrthoOn;
uniform float uOrthoNearHalf;
uniform float uOrthoMidHalf;
uniform float uFwOrthoAmt;
uniform vec3 uFwOrthoWarm;
#endif
varying float vTerH;
varying float vTerSlope;
${weedMaskGLSL(LOOK.lakebed.weedMask)}
${'' /* value noise + its analytic gradient (x: value, yz: d/dp), same lattice as terNoise: relief for free */}
vec3 terNoiseD(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
  float a = terHash(i), b = terHash(i + vec2(1.0, 0.0)), c = terHash(i + vec2(0.0, 1.0)), d = terHash(i + vec2(1.0, 1.0)), k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * vec2(b - a + k * u.y, c - a + k * u.x));
}
${'' /* pebble: one per ~0.4 m cell with probability dens; out = its colour and the slope of its rounded dome */}
float terPebble(vec2 p, float dens, out vec3 pc, out vec2 pg) {
  vec2 q = p * 2.5, c = floor(q), f = fract(q);
  pc = mix(${g3(0xa89272)}, ${g3(0x8c8880)}, terHash(c + 17.3)) * (0.7 + 0.6 * terHash(c + 31.7));
  pg = vec2(0.0);
  if (terHash(c) > dens) return 0.0;
  vec2 o = vec2(terHash(c + 5.1), terHash(c + 9.7)) * 0.44 + 0.28;
  float r = 0.14 + 0.16 * terHash(c + 13.3);
  vec2 e = (f - o) * vec2(1.0, 1.0 + 0.7 * terHash(c + 3.9));
  float m = 1.0 - smoothstep(r * 0.7, r, length(e));
  pg = e / r * 0.9 * m;   // a flattened dome: steepest at the rim, where it meets the sand
  return m;
}
#endif
`;
// Ground layers near the camera (terrain grids; landmarks can share them via patchGround): from the shore field
// (B = metres inland, A = beach-ness of the nearest shore, G = sand cover on land / beach shore on water) and the
// height above the lake: glossy wet sand in the swash zone, grainy dry sand with scattered tan/grey pebbles,
// drier then greener grass on the berm behind, mottled grass and pine duff inland, dark wet stone at non-beach
// shores, a sandy or silty lake bed darkening with depth. Blends back to the vertex colour by uGroundFar, so the
// far look (and the CPU previews) is unchanged; sets terWet for the roughness (wet = glossy).
// Pass 5: world-space noise also drives the shading: terBump (micro-relief slope from the noises' analytic
// gradients + pebble domes, anti-aliased by the pixel footprint) perturbs the normal (FS_GROUND_NORMAL, high
// only: GROUND_LITE keeps the pass-4 cost), roughness goes dry sand 0.9 → wet band 0.12 (FS_GROUND_ROUGH) and the
// wet band's sky reflection is restored to full strength (FS_GROUND_SPEC); a dark seam at the grass-to-sand edge.
const FS_GROUND = /* glsl */ `
#ifdef TERRAIN_GROUND
float terWet = 0.0, terRW = 0.0, terRT = 0.9;   // wet mask; dry-ground roughness target and its weight
vec2 terBump = vec2(0.0);                         // micro-relief slope (dh/dx, dh/dz), world (FS_GROUND_NORMAL)
#ifndef GROUND_LITE
// metres per pixel: geometric mean of the two screen axes' footprints (grazing views keep some relief without
// sparkle); taken outside any branch so the derivatives stay defined
float terPx = sqrt(length(dFdx(vTerWorld.xz)) * length(dFdy(vTerWorld.xz)));
#endif
{
  float gDist = length(vTerWorld - cameraPosition);
  float gNear = 1.0 - smoothstep(uGroundFar * 0.45, uGroundFar, gDist);
  if (gNear > 0.001) {
    vec2 gp = vTerWorld.xz;
    vec2 guv = (gp - uShoreOrigin) / uShoreSize + 0.5;
    vec4 sf = vec4(0.0, 0.0, 1.0, 0.0);   // outside the field: far inland, no beach
    if (guv.x > 0.0 && guv.y > 0.0 && guv.x < 1.0 && guv.y < 1.0) sf = texture2D(uShoreField, guv);
    float gL = sf.b * 255.0, gZone = sf.a, gH = vTerH;
    float nB = terNoise(gp * 0.09), nM, nF = 0.5, pk = 0.0;
    float gFine = 1.0 - smoothstep(30.0, 140.0, gDist);
#ifdef GROUND_LITE
    nM = terNoise(gp * 0.71 + 3.1);
#else
    // the colour noises double as the relief (their analytic gradients), plus a sand-grain octave at ~7 cm;
    // each octave fades out before it is finer than ~2 pixels (no sparkle at grazing angles)
    vec3 dM = terNoiseD(gp * 0.71 + 3.1), dF = vec3(0.5, 0.0, 0.0), dG = vec3(0.5, 0.0, 0.0);
    nM = dM.x;
    float aF = 1.0 - smoothstep(0.2, 0.45, 4.7 * terPx), aG = 1.0 - smoothstep(0.2, 0.45, 14.0 * terPx);
    if (gFine > 0.0) { dF = terNoiseD(gp * 4.7 - 7.7); nF = dF.x; }
    if (gFine * aG > 0.0) dG = terNoiseD(gp * 14.0 + 11.3);
    vec2 gM = dM.yz * 0.71 * (1.0 - smoothstep(0.2, 0.45, 0.71 * terPx)), gF = dF.yz * 4.7 * aF * gFine, gG = dG.yz * 14.0 * aG * gFine;   // d(noise)/d(metre)
#endif
    vec3 base = diffuseColor.rgb, tint = diffuse;
    // inland: mottled grass / field, pine duff under the forest
    vec3 g = base * (0.86 + 0.28 * nM) * (1.0 + 0.18 * (nF - 0.5) * gFine);
    g = mix(g, mix(${g3(0x3d3326)}, ${g3(0x2c3a25)}, nM) * tint, 0.32 * TER_FOREST * (1.0 - smoothstep(60.0, 220.0, gDist)));   // duff close by; canopy colour beyond
    // berm grass behind a beach, drier toward the sand
    float berm = gZone * (1.0 - smoothstep(26.0, 46.0, gL + 12.0 * nB));
    vec3 grass = mix(${g3(LOOK.nicBeach.lawnPad)}, ${g3(0x9d9561)},   /* look 22: berm grass #6d8c32 (was 5f7d36) */ clamp(smoothstep(0.55, 0.85, nB) * 0.5 + smoothstep(0.03, 0.3, sf.g) * 0.7, 0.0, 1.0));
    g = mix(g, grass * (0.8 + 0.35 * nM) * (1.0 + 0.25 * (nF - 0.5) * gFine) * tint, berm);
    // beach sand: colour drift, grain, pebbles thickest in the swash zone
    float sandA = smoothstep(0.3, 0.7, sf.g + (nM - 0.5) * 0.3 + (nB - 0.5) * 0.2);
    vec3 sand = mix(${g3(LOOK.nicBeach.sand)}, ${g3(0xbea988)}, nB)   /* look 22: #cbb796 golden-tan (look 18: d5c8ae / c7baa0) */   /* look 14: #c9ba9f (was d6c49e / c8b289) */ * (0.92 + 0.16 * nM) * (1.0 + 0.2 * (nF - 0.5) * gFine);
    sand = mix(sand, ${g3(LOOK.nicBeach.gravel ?? 0x917b5c)}, 0.32 * smoothstep(0.58, 0.9, nM * 0.45 + nF * 0.55));   // look 21: darker pebble / gravel noise
    vec2 pg = vec2(0.0);
#ifndef GROUND_LITE
    sand *= 1.0 + 0.14 * (dG.x - 0.5) * aG * gFine;   // grain clumps (~7 cm)
    sand *= 1.0 + 0.16 * (terHash(floor(gp * 45.0)) - 0.5) * (1.0 - smoothstep(0.2, 0.45, 45.0 * terPx));   // grains (~2 cm), metres away only
    if (gFine > 0.0 && sandA > 0.0) {
      vec3 pc;
      pk = terPebble(gp, mix(0.05, 0.24, 1.0 - smoothstep(2.0, 9.0, gL)) * (0.5 + nB), pc, pg) * gFine;
      sand = mix(sand, pc, pk);
    }
#endif
    g = mix(g, sand * tint, sandA);
    // grass-to-sand edge: a soft dark seam where the turf lip and grass tufts shade the sand (fake contact AO)
    float gEdge = sandA * (1.0 - sandA) * 4.0 * smoothstep(0.5, 2.0, gL);
    g *= 1.0 - 0.26 * gEdge * (0.75 + 0.5 * nF);
    // non-beach shores: dark mottled wet stone / riprap at the water's edge (no pale band)
    float rock = (1.0 - gZone) * (1.0 - smoothstep(1.0, 3.0 + 2.0 * nB, gL));
    g = mix(g, ${g3(0x56514a)} * (0.65 + 0.7 * nM) * (0.85 + 0.3 * nF) * tint, 0.9 * rock);
    // look 38: the wet bands read a smoothed, signed shore distance. gL is whole metres on 4 m texels and clamped to 0
    // on the water side, so its 1–2 m contours stair-stepped along the texel grid (the sawtooth dark band on the sand).
    // 4 taps ±0.75 texel of (inland − offshore) interpolate smoothly through the waterline; two noise scales
    // (~11 m, ~3 m) feather what is left of the grid.
    float gLs = gL;
    {
      float o = 0.75 / ${SHORE_FIELD.res.toFixed(1)};
      if (guv.x > o && guv.y > o && guv.x < 1.0 - o && guv.y < 1.0 - o) {
        vec4 sm = 0.25 * (texture2D(uShoreField, guv + vec2(o, o)) + texture2D(uShoreField, guv + vec2(-o, o))
                        + texture2D(uShoreField, guv + vec2(o, -o)) + texture2D(uShoreField, guv + vec2(-o, -o)));
        gLs = (sm.b - sm.r) * 255.0 + (nB - 0.5) * 0.9 + (terNoise(gp * 0.31 + 7.7) - 0.5) * 0.7;
      }
    }
    // wet: the swash zone on beaches (1.6–3.6 m), a narrow damp line elsewhere, anything at lake level
    float wW = mix(0.9, 1.6 + 2.0 * nB, gZone);
    float wet = max(1.0 - smoothstep(wW * 0.5, wW * 1.4, gLs + (nM - 0.5) * 1.2), 1.0 - smoothstep(0.1, 0.45, gH));
    g *= mix(vec3(1.0), ${g3(0xbbb4ab)}, wet);
    // look pass 08: a darker wet-sand strip just above the waterline on beaches (LOOK.shore)
    float wsb = gZone * (1.0 - smoothstep(${(LOOK.shore.wetSandWidth * 0.55).toFixed(3)}, ${LOOK.shore.wetSandWidth.toFixed(3)}, gLs + (nM - 0.5) * 0.6));   // look 38: gLs
    g *= mix(1.0, ${LOOK.shore.wetSandDark.toFixed(3)}, wsb);
    wet = max(wet, 0.8 * wsb);
    // dry-ground roughness: matte sand (0.9, pebbles a little smoother), damp stone 0.7 (FS_GROUND_ROUGH)
    terRW = max(sandA, 0.9 * rock); terRT = mix(0.9 - 0.25 * pk, 0.7, rock);
#ifndef GROUND_LITE
    // micro-relief (world slope): sand = 5 cm undulation + 2 cm ripples + 9 mm grain clumps + pebble domes, the water
    // film smoothing the grain in the swash zone; grass = soft tussocks; rock/riprap = 25 cm lumps
    vec2 rSand = gM * 0.05 + gF * 0.018 + gG * 0.009 * (1.0 - 0.7 * wet) + pg * pk;
    vec2 rRock = gM * 0.22 + gF * 0.05;
    vec2 rGrass = gM * 0.02 + gF * 0.012;
    terBump = mix(mix(rGrass * (berm + (1.0 - berm) * 0.6), rSand, sandA), rRock, 0.9 * rock);
#endif
    // exposed Idaho basalt / granite rock faces on steep dry slopes (> ~27 deg, e.g. Tubbs Hill bluffs)
    float cliffM = smoothstep(0.11, 0.28, vTerSlope) * smoothstep(1.2, 4.5, gH) * (1.0 - sandA);
    if (cliffM > 0.001) {
      float strata = 0.5 + 0.5 * sin(gH * 0.85 + nB * 5.0 + nM * 1.4);
      vec3 cliffBase = mix(${g3(0x524f49)}, ${g3(0x767064)}, strata * 0.65 + nM * 0.35);
      cliffBase = mix(cliffBase, ${g3(0x635d4b)}, 0.25 * smoothstep(0.55, 0.85, nB));
      cliffBase *= (0.85 + 0.3 * nF * gFine) * tint;
      g = mix(g, cliffBase, 0.88 * cliffM);
      terRW = max(terRW, 0.88 * cliffM);
      terRT = mix(terRT, 0.84, cliffM);
#ifndef GROUND_LITE
      terBump = mix(terBump, gM * 0.30 + gF * 0.08, 0.88 * cliffM);
#endif
    }
    // lake bed: sandy off beaches, dark silt / rock elsewhere, darker with depth
    float under = 1.0 - smoothstep(-0.3, -0.02, gH);
    // look 19: the whole bed is the beach's pale sand; the water's Beer-Lambert transmission darkens it with depth
    vec3 bed = ${g3(LOOK.lakebed.paleSand)} * (0.86 + 0.28 * nM) * (1.0 + 0.12 * (nB - 0.5));
    vec2 bedBump = vec2(0.0);
${LBF.on === false ? '' : `    // look 32/33: procedural lakebed (LOOK.lakebed.floor), every depth transition a continuous exponential (no seam):
    // shore sand → warm golden shallows (0–3.5 m) → submerged sand past ${LBF.deepSandFrom} m → cool olive silt past ${LBF.siltFrom} m. Weed
    // beds: cover = smoothstep(${LOOK.lakebed.weedMask.edge[0]}, ${LOOK.lakebed.weedMask.edge[1]}, weedMask) × (0.4 + 0.6 dapple) (weedMask.js; the kelp uses the same cover),
    // mottled olive-brown / mossy amber with sand showing through. Domain-warped current ripples on the sand (colour ±${Math.round(LBF.ripple.contrast * 100)} %, normal)
    if (under > 0.0) {
      float bD = max(-gH, 0.0);
      vec2 bq = gp - uShoreOrigin + vec2(${SHORE_FIELD.cx.toFixed(1)}, ${SHORE_FIELD.cz.toFixed(1)});   // the terrain group's own frame (kelp placement)
      float wm = weedMask(bq, bD);
      vec3 sandC = mix(${g3(LBF.shore)}, ${g3(LBF.shallow)}, 1.0 - exp(-bD * ${LBF.shoreK.toFixed(3)}));
      sandC = mix(sandC, ${g3(LBF.deepSand)}, 1.0 - exp(-max(bD - ${LBF.deepSandFrom.toFixed(2)}, 0.0) * ${LBF.deepSandK.toFixed(3)}));
      float gr = (nM - 0.5) * 0.6 + (nF - 0.5) * 0.4 * gFine;
#ifndef GROUND_LITE
      gr += (terHash(floor(gp * 30.0)) - 0.5) * 0.8 * gFine * (1.0 - smoothstep(0.2, 0.45, 30.0 * terPx));   // ~3 cm grains
      { vec3 pc2; vec2 pg2;
        float pk2 = terPebble(gp * 1.3 + 7.1, 0.16 * (0.5 + nB), pc2, pg2) * gFine * smoothstep(0.2, 0.5, bD) * exp(-max(bD - 2.5, 0.0) * 0.8);
        sandC = mix(sandC, pc2 * 0.8, 0.7 * pk2); bedBump += pg2 * pk2 * 0.6; }
#endif
      sandC *= 1.0 + ${(2 * LBF.grain).toFixed(3)} * gr;
      sandC = mix(sandC, ${g3(LBF.silt)} * (0.85 + 0.3 * nM), 1.0 - exp(-max(bD - ${LBF.siltFrom.toFixed(2)}, 0.0) * ${LBF.siltK.toFixed(3)}));
      // painted weed cover (feathered, dappled) × its depth range (soft near the shore, exponential tail at depth)
      float wk = weedCover(wm, bq) * smoothstep(${(LBF.weedDepth[0] - 0.1).toFixed(2)}, ${(LBF.weedDepth[0] + 0.4).toFixed(2)}, bD) * exp(-max(bD - ${LBF.weedDepth[1].toFixed(2)}, 0.0) * ${LBF.weedFadeK.toFixed(3)});
      // current ripples: sin(x·${LBF.ripple.kx} + z·${LBF.ripple.kz} + fbm(xz·${LBF.ripple.warpFreq})·${LBF.ripple.warp}), on the sand between and inside the beds
      float rK = (1.0 - 0.85 * wk) * exp(-max(bD - ${LBF.ripple.fadeFrom.toFixed(2)}, 0.0) * ${LBF.ripple.fadeK.toFixed(3)});
#ifdef GROUND_LITE
      rK *= 1.0 - smoothstep(25.0, 60.0, gDist);
      float rph = dot(bq, vec2(${LBF.ripple.kx.toFixed(3)}, ${LBF.ripple.kz.toFixed(3)})) + (terNoise(bq * ${LBF.ripple.warpFreq.toFixed(3)}) * 0.65 + terNoise(bq * ${(LBF.ripple.warpFreq * 2.07).toFixed(4)} + 3.3) * 0.35) * ${LBF.ripple.warp.toFixed(3)};
#else
      rK *= 1.0 - smoothstep(0.12, 0.3, terPx * ${(Math.hypot(LBF.ripple.kx, LBF.ripple.kz) / (2 * Math.PI)).toFixed(4)});   // gone before a ripple is ~3 px
      vec3 r1 = terNoiseD(bq * ${LBF.ripple.warpFreq.toFixed(3)}), r2 = terNoiseD(bq * ${(LBF.ripple.warpFreq * 2.07).toFixed(4)} + 3.3);
      float rph = dot(bq, vec2(${LBF.ripple.kx.toFixed(3)}, ${LBF.ripple.kz.toFixed(3)})) + (r1.x * 0.65 + r2.x * 0.35) * ${LBF.ripple.warp.toFixed(3)};
      vec2 rG = vec2(${LBF.ripple.kx.toFixed(3)}, ${LBF.ripple.kz.toFixed(3)}) + ${LBF.ripple.warp.toFixed(3)} * ${LBF.ripple.warpFreq.toFixed(3)} * (r1.yz * 0.65 + r2.yz * 0.35 * 2.07);
      bedBump += ${LBF.ripple.height.toFixed(4)} * cos(rph) * rG * rK;   // ripple slope (height ${LBF.ripple.height} m)
#endif
      sandC *= 1.0 + ${LBF.ripple.contrast.toFixed(3)} * sin(rph) * rK;
      // weed colour: mottled dark olive-brown ↔ warm mossy amber, with patches of submerged sand inside the bed
      float mot = terNoise(bq * 0.9 + 4.4) * 0.6 + nF * 0.4;
      vec3 weedC = mix(${g3(LBF.weed)}, ${g3(LBF.weedLight)}, smoothstep(0.3, 0.75, mot));
      weedC *= 0.85 + 0.3 * terNoise(bq * 3.1 - 2.2);   // tuft-scale mottling
      float inSand = smoothstep(0.55, 0.92, terNoise(bq * 0.45 + 9.7) * 0.7 + nB * 0.3);   // look 36: wider (was 0.62–0.8)
      weedC = mix(weedC, ${g3(LBF.gravel ?? LBF.weedSand)} * (0.9 + 0.2 * nM), 0.6 * inSand);   // look 36: soft gravel glades, not sand blobs
      // look 36: three-step floor, sand (0) → mottled sandy-olive gravel (0.5) → core weed (1), the blend broken by fine
      // grain (±${LBF.grainMix ?? 0.12}) only where it is already turning, so edges dissolve into the sand with no blob outline
      float wb = clamp(wk * ${(LBF.weedPaint ?? 1).toFixed(3)} + (terHash(floor(bq * 9.0)) - 0.5) * ${(2 * (LBF.grainMix ?? 0.12)).toFixed(3)} * smoothstep(0.0, 0.2, wk) * gFine, 0.0, 1.0);
      vec3 gravC = ${g3(LBF.gravel ?? LBF.weedSand)} * (0.82 + 0.36 * (terNoise(bq * 1.7 + 1.3) * 0.6 + nF * 0.4));
      bed = mix(mix(sandC, gravC, smoothstep(0.0, 0.5, wb)), weedC, smoothstep(0.5, 1.0, wb));
      bedBump *= 1.0 - wb * (1.0 - inSand);
      // look 43 (Grant): the flat painted rock / clump / silt patches (look 39) are gone: a clean sandy / silty base, with the colour
      // and depth now coming from the instanced 3D rocks and plants (underwaterLife.js)
    }
`}    g = mix(g, bed * tint, under);
    diffuseColor.rgb = mix(base, g, gNear);
    terWet = wet * (1.0 - under) * gNear;
    terRW *= (1.0 - under) * gNear;
    terBump *= (1.0 - under) * gNear;
#ifndef GROUND_LITE
    terBump += bedBump * under * gNear;   // look 32: sand ripples and pebbles on the bed
#endif
  }
}
#endif
`;
const FS_GROUND_ROUGH = /* glsl */ `
#ifdef TERRAIN_GROUND
roughnessFactor = mix(roughnessFactor, terRT, terRW);   // dry sand 0.9
roughnessFactor = mix(roughnessFactor, 0.12, terWet);   // glossy wet band at the waterline
#endif
`;
// micro-relief → the shading normal (view space), after the material's own normal maps; high quality only
const FS_GROUND_NORMAL = /* glsl */ `
#if defined( TERRAIN_GROUND ) && ! defined( GROUND_LITE )
{
  vec3 terG = mat3( viewMatrix ) * vec3( terBump.x, 0.0, terBump.y );
  normal = normalize( normal - ( terG - normal * dot( normal, terG ) ) );
}
#endif
`;
// the swash zone's water film reflects the sky at full strength (ground materials use envMapIntensity ≈ 0.5)
const FS_GROUND_SPEC = /* glsl */ `
#if defined( TERRAIN_GROUND ) && defined( RE_IndirectSpecular )
radiance *= 1.0 + terWet;
#endif
`;
// Forest canopy on the terrain grids (pass 5): every forested pixel (vTerDetail = forest cover) gets a canopy
// relief of four value-noise octaves: crowns ~7 m, crown clusters ~25 m, stands ~110 m, clearings ~420 m. Each
// octave fades out before it gets finer than ~2 pixels (fwidth of the world position), so the far ridges keep the
// stand/clearing mottling instead of going bald, and nothing shimmers. The relief darkens the gaps (colour) and,
// on 'high' (no GROUND_LITE), bends the normal (FS_CANOPY_NORMAL, analytic noise gradients) so the sun models
// lumpy crowns and stands; the forest also turns a little bluer with distance before the haze takes it.
// 'low' (GROUND_LITE): colour only, crown + cluster octaves near (as before) and one stand octave far.
const FS_CANOPY_DECL = /* glsl */ `
#ifdef TERRAIN_DETAIL
${'' /* value noise + analytic gradient (x: value 0..1, yz: d/dp), terNoise's lattice */}
vec3 terCanN(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
  float a = terHash(i), b = terHash(i + vec2(1.0, 0.0)), c = terHash(i + vec2(0.0, 1.0)), d = terHash(i + vec2(1.0, 1.0)), k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * vec2(b - a + k * u.y, c - a + k * u.x));
}
#endif
`;
const FS_DETAIL = /* glsl */ `
#ifdef TERRAIN_DETAIL
vec2 terCanopyG = vec2(0.0);   // canopy relief slope (dh/dx, dh/dz), world (FS_CANOPY_NORMAL)
{
  float terDist = length(vTerWorld - cameraPosition), cov = vTerDetail;
  float px = length(fwidth(vTerWorld.xz)) + 1e-3;   // metres per pixel (outside any branch: derivatives stay defined)
  if (cov > 0.001) {
    vec2 cp = vTerLocal;
    float aC = 1.0 - smoothstep(0.25, 0.5, px / 7.0), aK = 1.0 - smoothstep(0.25, 0.5, px / 25.0), aS = 1.0 - smoothstep(0.3, 0.6, px / 110.0);
    float k = 0.0;
#ifdef GROUND_LITE
    float nearF = 1.0 - smoothstep(400.0, 3200.0, terDist);
    if (nearF > 0.001) k += (terNoise(cp * 0.12) * 0.55 + terNoise(cp * 0.42 + 7.0) * 0.45 - 0.5) * 0.85 * nearF;
    if (aS > 0.001 && nearF < 0.999) k += (terNoise(cp / 110.0 + 1.7) - 0.5) * 0.7 * aS * (1.0 - nearF);
#else
    vec3 nC = vec3(0.5, 0.0, 0.0), nK = nC;
    if (aC > 0.001) nC = terCanN(cp / 7.0 + 3.1);
    if (aK > 0.001) nK = terCanN(cp / 25.0 - 7.3);
    vec3 nS = terCanN(cp / 110.0 + 1.7), nL = terCanN(cp / 420.0 - 4.4);
    k = (nC.x - 0.5) * 0.8 * aC + (nK.x - 0.5) * 0.55 * aK + (nS.x - 0.5) * 0.45 * aS + (nL.x - 0.5) * 0.3;
    terCanopyG = cov * (nC.yz * (2.4 / 7.0) * aC + nK.yz * (4.5 / 25.0) * aK + nS.yz * (11.0 / 110.0) * aS + nL.yz * (14.0 / 420.0));
#endif
    {
      float kn = clamp(k * 1.4 + 0.52, 0.0, 1.0);
      vec3 cSh = ${g3(0x101f14)};
      vec3 cCo = ${g3(0x213e28)};
      vec3 cHi = ${g3(0x3a592f)};
      vec3 cRk = ${g3(0x575a52)};
      vec3 cTgt = kn < 0.5 ? mix(cSh, cCo, kn * 2.0) : mix(cCo, cHi, (kn - 0.5) * 2.0);
      cTgt = mix(cTgt, cRk, smoothstep(500.0, 1300.0, vTerWorld.y) * 0.22 * (1.0 - kn * 0.8));
      float aerF = smoothstep(600.0, 7000.0, terDist);
      cTgt *= mix(vec3(1.0), vec3(0.76, 0.91, 1.14), aerF * 0.60);
      diffuseColor.rgb = mix(diffuseColor.rgb, cTgt, cov * mix(0.78, 0.46, aerF));
    }
  }
}
#endif
`;
// the canopy relief's normal (after normal_fragment_begin; the ground layers' own relief follows in FS_GROUND_NORMAL)
const FS_CANOPY_NORMAL = /* glsl */ `
#if defined( TERRAIN_DETAIL ) && ! defined( GROUND_LITE )
{
  vec3 terCG = mat3( viewMatrix ) * vec3( terCanopyG.x, 0.0, terCanopyG.y );
  normal = normalize( normal - ( terCG - normal * dot( normal, terCG ) ) );
}
#endif
`;
const FS_LIGHTSCALE = /* glsl */ `
outgoingLight = (outgoingLight - totalEmissiveRadiance) * uLightScale + totalEmissiveRadiance;
`;
// Night haze is applied after tone mapping (display-linear), the same space the env's toneMapped:false sky
// uses, so a fully hazed ridge matches the horizon colour. Height-dependent density (scale height uHazeH)
// keeps peaks crisper than valleys; red extinguishes faster than blue so distance reads bluer.
const FS_HAZE = /* glsl */ `
if (uHazeAmt > 0.0) {
  vec3 terTo = vTerWorld - cameraPosition;
  float terD = length(terTo);
  float hc = max(cameraPosition.y, 0.0), hp = max(vTerWorld.y, 0.0), dh = hp - hc;
  float od = abs(dh) > 1.0 ? uHazeH * (exp(-hc / uHazeH) - exp(-hp / uHazeH)) / dh : exp(-hc / uHazeH);
  od *= terD * uHazeDensity;
  vec3 ext = exp(-od * vec3(1.2, 1.0, 0.78));
  float up = clamp(terTo.y / max(terD, 1.0) * 6.0, 0.0, 1.0);
  vec3 ins = mix(uHazeColor, uSkyColor, up * 0.35) * uHazeTint;
  vec3 terHz = gl_FragColor.rgb * ext + ins * (1.0 - ext);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, terHz, uHazeAmt);
}
`;
// Day: exactly three's FogExp2 (fog_fragment): same view depth, mixed after the output colour-space
// conversion with the fog colour converted the same way, so terrain and fogged water fade identically.
const FS_FOG = /* glsl */ `
if (uFogDensity > 0.0) {
  float terFogF = 1.0 - exp( - uFogDensity * uFogDensity * vTerFogDepth * vTerFogDepth );
  if (uDayHaze > 0.0) { // + height-dependent aerial haze (valleys hazier than peaks), same colour, same mix
    float hc = max(cameraPosition.y, 0.0), hp = max(vTerWorld.y, 0.0), dh = hp - hc;
    float od = abs(dh) > 1.0 ? uHazeH * (exp(-hc / uHazeH) - exp(-hp / uHazeH)) / dh : exp(-hc / uHazeH);
    terFogF = 1.0 - (1.0 - terFogF) * exp( - od * length(vTerWorld - cameraPosition) * uDayHaze );
  }
  // look pass 08: the haze warms looking toward the sun
  float terSw = uFogWarm * pow( max( dot( normalize( vTerWorld - cameraPosition ), uFogSunDir ), 0.0 ), 4.0 );
  vec3 terFogC = uFogColor;
  if (uFwFogOn > 0.5) {
    float dFw = length(vTerWorld - cameraPosition);
    float tMid = smoothstep(140.0, uFwFogBands.x, dFw);
    float tFar = smoothstep(uFwFogBands.x * 0.75, uFwFogBands.y, dFw);
    terFogC = mix(mix(uFwFogNear, uFwFogMid, tMid), uFwFogFar, tFar);
  }
  terFogC *= mix( vec3( 1.0 ), vec3( 1.22, 1.0, 0.72 ), terSw );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, linearToOutputTexel( vec4( terFogC, 1.0 ) ).rgb, terFogF );
}
`;
const UNIFORM_NAMES = ['uHazeColor', 'uSkyColor', 'uHazeDensity', 'uHazeTint', 'uHazeH', 'uHazeAmt', 'uFogColor', 'uFogDensity', 'uDayHaze', 'uLightScale', 'uFogSunDir', 'uFogWarm', 'uFwFogOn', 'uFwFogNear', 'uFwFogMid', 'uFwFogFar', 'uFwFogBands'];
const GROUND_UNIFORMS = ['uShoreField', 'uShoreOrigin', 'uShoreSize', 'uGroundFar', 'uOrthoNear', 'uOrthoMid', 'uOrthoOn', 'uOrthoNearHalf', 'uOrthoMidHalf', 'uFwOrthoAmt', 'uFwOrthoWarm'];
export const DAY_HAZE = 1e-4;   // per world m, scale height 910 m (see FS_FOG)

const FS_ORTHO = /* glsl */ `
#if defined( TERRAIN_DETAIL ) && defined( TERRAIN_GROUND )
if (uOrthoOn > 0.5) {
  float dryMask = smoothstep(0.25, 0.85, vTerH);
  if (dryMask > 0.001) {
    vec2 midUV = vTerLocal / (2.0 * uOrthoMidHalf) + 0.5;
    vec2 midE = min(midUV, 1.0 - midUV);
    float inMid = smoothstep(0.0, 0.02, min(midE.x, midE.y));
    if (inMid > 0.001) {
      vec3 orthoCol = texture2D(uOrthoMid, clamp(midUV, 0.0, 1.0)).rgb;
      vec2 nearUV = vTerLocal / (2.0 * uOrthoNearHalf) + 0.5;
      vec2 nearE = min(nearUV, 1.0 - nearUV);
      float inNear = smoothstep(0.0, 0.03, min(nearE.x, nearE.y));
      if (inNear > 0.001) {
        orthoCol = mix(orthoCol, texture2D(uOrthoNear, clamp(nearUV, 0.0, 1.0)).rgb, inNear);
      }
      if (uFwFogOn > 0.5) {
        float ol = dot(orthoCol, vec3(0.299, 0.587, 0.114));
        orthoCol = mix(vec3(ol), orthoCol, 0.86) * uFwOrthoWarm;
      }
      // Subtle micro-variation so close-up views stay crisp over the aerial base
      float oNoise = 0.90 + 0.20 * terNoise(vTerWorld.xz * 0.35);
      diffuseColor.rgb = mix(diffuseColor.rgb, orthoCol * oNoise, uFwOrthoAmt * dryMask * inMid);
    }
  }
}
#endif
`;

function patchMaterial(mat, U, kind) {
  mat.onBeforeCompile = (sh) => {
    for (const k of UNIFORM_NAMES.concat(GROUND_UNIFORMS)) if (U[k]) sh.uniforms[k] = U[k];
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VS_DECL)
      .replace('#include <project_vertex>', VS_PROJECT);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FS_DECL + FS_CANOPY_DECL)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FS_DETAIL + FS_ORTHO + FS_GROUND)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n' + FS_CANOPY_NORMAL)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FS_GROUND_ROUGH)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FS_GROUND_NORMAL)
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + FS_GROUND_SPEC)
      .replace('#include <opaque_fragment>', FS_LIGHTSCALE + '#include <opaque_fragment>')
      .replace('#include <tonemapping_fragment>', '#include <tonemapping_fragment>\n' + FS_HAZE)
      .replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\n' + FS_FOG);
  };
  mat.customProgramCacheKey = () => 'cda-terrain-' + kind;
  mat.fog = false;
  return mat;
}

// ---------------------------------------------------------------------------------------------
// Night lights: Points with size attenuation, warm colours, haze extinction, faint scintillation far out.
const LIGHT_VS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;
uniform float uPxScale;
uniform float uTime;
uniform float uHazeDensity;
uniform float uIntensity;
varying vec3 vCol;
${GLSL_CURVATURE}
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float dist = length(wp.xyz - cameraPosition);
  wp.y -= curvatureDrop(wp.xyz, cameraPosition);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  float px = aSize * uPxScale / max(-mvPosition.z, 1.0);
  float sz = clamp(px, 2.0, 22.0);
  float cover = min(1.0, px * px / (sz * sz) * 2.5 + 0.12);        // sub-pixel lights dim instead of shrinking
  float tw = 1.0 + 0.22 * sin(uTime * (2.3 + 3.1 * aPhase) + aPhase * 40.0) * smoothstep(700.0, 4000.0, dist);
  vCol = aColor * uIntensity * cover * tw * exp(-dist * uHazeDensity * 0.85);
  gl_PointSize = sz;
  #include <logdepthbuf_vertex>
}
`;
const LIGHT_FS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vCol;
void main() {
  #include <logdepthbuf_fragment>
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float a = exp(-r2 * 6.0) + 0.25 * exp(-r2 * 2.0) * (1.0 - r2);
  gl_FragColor = linearToOutputTexel(vec4(vCol * a, 1.0));
}
`;
// ---------------------------------------------------------------------------------------------
// Low-poly conifers, unit height, vertex colours (instance colour multiplies them). Sharp, layered silhouettes:
// every crown is a stack of tiers, each a cone with a ragged (star) rim, flat-shaded facets (crisp, never
// blobby), lighter sunlit tips at the rim and a dark band at its top where the tier above shades it; the top
// tier is a pointed leader. Trunks are pyramids (one triangle a side) that end inside the crown.
// Douglas fir: dense narrow cone of overlapping, drooping tiers from near the ground; dark blue-green.
// Ponderosa pine: tall clear cinnamon trunk, an open crown in the top ~half of sparser, tufted, star-rimmed
// tiers closed underneath (bipyramids); olive / yellow-green. Variant 0 of each species is the cheap one used
// beyond TREE_NEAR (fir 20 / ponderosa 19 triangles; near: fir 33, 39, ponderosa 45, 55).
function geoBuilder() {
  const P = [], N = [], C = [];
  const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const tmp1 = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  function tri(a, b, c, na, nb, nc, ca, cb, cc, out) {
    const n = tmp1.subVectors(b, a).cross(tmp2.subVectors(c, a));
    if (n.dot(out) < 0) { [b, c] = [c, b]; [nb, nc] = [nc, nb]; [cb, cc] = [cc, cb]; }
    for (const [p, nn, cl] of [[a, na, ca], [b, nb, cb], [c, nc, cc]]) { P.push(p.x, p.y, p.z); N.push(nn.x, nn.y, nn.z); C.push(...cl); }
  }
  // trunk: a `sides`-sided pyramid from the ground (radius r0) to a point at height h
  function spike(sides, h, r0, c0, c1, rot = 0) {
    const top = v3(0, h, 0);
    for (let k = 0; k < sides; k++) {
      const a0 = rot + (k / sides) * Math.PI * 2, a1 = rot + ((k + 1) / sides) * Math.PI * 2, am = (a0 + a1) / 2;
      const n0 = v3(Math.cos(a0), 0.03, Math.sin(a0)).normalize(), n1 = v3(Math.cos(a1), 0.03, Math.sin(a1)).normalize(), nm = v3(Math.cos(am), 0.03, Math.sin(am)).normalize();
      tri(v3(Math.cos(a0) * r0, -0.02, Math.sin(a0) * r0), v3(Math.cos(a1) * r0, -0.02, Math.sin(a1) * r0), top, n0, n1, nm, c0, c0, c1, nm);
    }
  }
  // crown tier: rim of o.n points (alternate points pulled in by o.jag, drooping by o.droop) round (o.cx, o.cz)
  // at height o.y0, apex o.y1; o.yu (optional): closed underneath by a shallow cone to (o.cx, o.yu, o.cz)
  function tier(rand, o) {
    const ring = [];
    for (let k = 0; k < o.n; k++) {
      const a = o.rot + ((k + (rand() - 0.5) * 0.4) / o.n) * Math.PI * 2;
      const rr = o.r * (k % 2 ? 1 - o.jag : 1) * (0.86 + 0.28 * rand());
      const tilt = o.tilt ? o.tilt * rr * Math.cos(a - o.tiltA) : 0;   // sunset pass: tilted tiers, varied branch angles
      ring.push(v3(o.cx + Math.cos(a) * rr, o.y0 - o.droop * (0.5 + rand()) + tilt, o.cz + Math.sin(a) * rr));
    }
    const apex = v3(o.cx + (rand() - 0.5) * 0.008, o.y1, o.cz + (rand() - 0.5) * 0.008);
    const under = o.yu != null ? v3(o.cx, o.yu, o.cz) : null;
    // facet normal nudged 25 % toward the radial direction at the rim corners: crisp facets, soft terminator
    const corner = (fn, p, up) => v3(p.x - o.cx, 0, p.z - o.cz).normalize().setY(up).normalize().multiplyScalar(0.25).add(fn.clone().multiplyScalar(0.75)).normalize();
    for (let k = 0; k < o.n; k++) {
      const A = ring[k], Cc = ring[(k + 1) % o.n], out = v3((A.x + Cc.x) / 2 - o.cx, 0, (A.z + Cc.z) / 2 - o.cz);
      const fn = tmp1.subVectors(Cc, A).cross(tmp2.subVectors(apex, A)).normalize().clone();
      if (fn.dot(out) < 0) fn.negate();
      tri(A, Cc, apex, corner(fn, A, 0.35), corner(fn, Cc, 0.35), fn.clone().setY(fn.y + 0.3).normalize(), o.cRim, o.cRim, o.cApex, out.clone().setY(0.2));
      if (under) {
        const fu = tmp1.subVectors(Cc, A).cross(tmp2.subVectors(under, A)).normalize().clone(), down = out.clone().setY(-1.5);
        if (fu.dot(down) < 0) fu.negate();
        tri(A, Cc, under, corner(fu, A, -0.6), corner(fu, Cc, -0.6), fu, o.cUnderRim, o.cUnderRim, o.cUnder, down);
      }
    }
  }
  function done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.computeBoundingSphere();
    return g;
  }
  // ---- hero trees (pass 5, 'high' near the course): organic crowns from many small drooping sprays ----------
  // Foliage normals are bent toward the crown's own surface (an ellipsoid round the axis), the usual trick that
  // lights a crown as one soft volume instead of facet by facet; colours carry the fake AO: dark inside and low,
  // lighter toward the tips and the top (see shadeFn).
  const crownN = (p, cy, ky) => v3(p.x, (p.y - cy) * ky, p.z).normalize();
  const bend = (fn, p, cy, ky, k) => fn.clone().multiplyScalar(1 - k).add(crownN(p, cy, ky).multiplyScalar(k)).normalize();
  // spray: a flat drooping wedge root → tip whose side edges hang `sag` below the ridge: two lit top faces and an
  // underside (the face toward the trunk stays hidden inside the crown). 3 triangles.
  function bough(o) {
    const d = tmp1.subVectors(o.tip, o.root), side = v3(-d.z, 0, d.x).normalize();
    const mid = o.root.clone().addScaledVector(d, o.at ?? 0.5);
    const L = mid.clone().addScaledVector(side, o.w), R = mid.clone().addScaledVector(side, -o.w);
    L.y -= o.sag; R.y -= o.sag;
    const up = v3(0, 1, 0), sh = o.shade;
    const fTop = (a, b, c, s) => { const n = tmp2.subVectors(b, a).cross(v3().subVectors(c, a)).normalize().clone(); if (n.y < 0) n.negate(); return n; };
    const nL = fTop(o.root, L, o.tip), nR = fTop(o.root, o.tip, R);
    const B = (fn, p) => bend(fn, p, o.cy, o.ky, 0.6);
    tri(o.root, L, o.tip, B(nL, o.root), B(nL, L), B(nL, o.tip), sh(o.root, 0), sh(L, 0.5), sh(o.tip, 1), side.clone().add(up));
    tri(o.root, o.tip, R, B(nR, o.root), B(nR, o.tip), B(nR, R), sh(o.root, 0), sh(o.tip, 1), sh(R, 0.5), side.clone().negate().add(up));
    const nU = tmp2.subVectors(R, L).cross(v3().subVectors(o.tip, L)).normalize().clone(); if (nU.y > 0) nU.negate();
    const bu = (p) => bend(nU, p, o.cy, o.ky, 0.35);
    tri(L, R, o.tip, bu(L), bu(R), bu(o.tip), sh(L, -0.4), sh(R, -0.4), sh(o.tip, -0.1), v3(0, -1, 0));
  }
  // needle tuft: a ragged bipyramid round `c` (rim of o.n points, the first one reaching back toward the trunk
  // along o.back so the tuft reads as the end of a limb), apex above, a shallower point below. 2n triangles.
  function tuft(rand, o) {
    const ring = [];
    for (let k = 0; k < o.n; k++) {
      const a = o.rot + ((k + (rand() - 0.5) * 0.5) / o.n) * Math.PI * 2;
      const rr = o.r * (0.75 + 0.5 * rand());
      ring.push(v3(o.c.x + Math.cos(a) * rr, o.c.y + (rand() - 0.6) * o.r * 0.5, o.c.z + Math.sin(a) * rr));
    }
    if (o.back) ring[0].copy(o.back);
    const apex = v3(o.c.x + (rand() - 0.5) * o.r * 0.4, o.c.y + o.r * o.up, o.c.z + (rand() - 0.5) * o.r * 0.4);
    const under = v3(o.c.x, o.c.y - o.r * o.down, o.c.z), sh = o.shade;
    for (let k = 0; k < o.n; k++) {
      const A = ring[k], C = ring[(k + 1) % o.n], out = v3((A.x + C.x) / 2 - o.c.x, 0, (A.z + C.z) / 2 - o.c.z);
      const ft = tmp1.subVectors(C, A).cross(tmp2.subVectors(apex, A)).normalize().clone(); if (ft.dot(out) + ft.y < 0) ft.negate();
      tri(A, C, apex, bend(ft, A, o.cy, o.ky, 0.6), bend(ft, C, o.cy, o.ky, 0.6), bend(ft, apex, o.cy, o.ky, 0.6), sh(A, 0.7), sh(C, 0.7), sh(apex, 1), out.clone().setY(0.4));
      const fu = tmp1.subVectors(C, A).cross(tmp2.subVectors(under, A)).normalize().clone(); if (fu.dot(out) - fu.y < 0) fu.negate();
      tri(A, C, under, bend(fu, A, o.cy, o.ky, 0.4), bend(fu, C, o.cy, o.ky, 0.4), fu, sh(A, 0.2), sh(C, 0.2), sh(under, -0.4), out.clone().setY(-1.2));
    }
  }
  // pass 3: cohesive bough ring. A whorl attached to the trunk at (0, o.yTop, 0) that arches out through a mid ring
  // (radius o.mid·r, higher than the straight line: the bough is convex) and droops to a ragged rim at o.y0, closed
  // underneath back to the trunk at o.yu: one connected skirt, no floating chunks. Rim/mid points get vertex noise
  // (radius, height, angle). Colours: o.shade(p, e), e = −0.4 underside … 0 inner … 1 sunlit tip. Normals: the facet
  // normal bent o.soft toward the crown's own surface round (0, o.cy) (soft terminator, still faceted).
  // Triangles: n (inner cone) + 2n (mid → rim) + n (underside, when o.yu != null).
  function skirt(rand, o) {
    const n = o.n, rim = [], mid = [];
    for (let k = 0; k < n; k++) {
      const a = o.rot + ((k + (rand() - 0.5) * 0.45) / n) * Math.PI * 2;
      const rr = o.r * (k % 2 ? 1 - o.jag : 1) * (0.86 + 0.28 * rand());
      const dr = o.droop * (0.6 + 0.8 * rand()) * (k % 2 ? 0.7 : 1);
      rim.push(v3(Math.cos(a) * rr, o.y0 - dr + (rand() - 0.5) * o.noise, Math.sin(a) * rr));
      const am = a + (rand() - 0.5) * 0.12, rm = rr * (o.mid || 0.52) * (0.92 + 0.16 * rand());
      const ym = o.yTop - (o.yTop - (o.y0 - dr)) * (o.arch ?? 0.36) + (rand() - 0.5) * o.noise * 0.5;
      mid.push(v3(Math.cos(am) * rm, ym, Math.sin(am) * rm));
    }
    const apex = v3(0, o.yTop, 0), cy = o.cy ?? o.y0, soft = o.soft ?? 0.35, sh = o.shade;
    const nb = (fn, p) => fn.clone().multiplyScalar(1 - soft).add(v3(p.x, (p.y - cy) * 0.5, p.z).normalize().multiplyScalar(soft)).normalize();
    const face = (a, b, c, up) => { const f = tmp1.subVectors(b, a).cross(tmp2.subVectors(c, a)).normalize().clone(); if (f.dot(up) < 0) f.negate(); return f; };
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n, A = rim[k], Bq = rim[k1], Ma = mid[k], Mb = mid[k1];
      const out = v3((A.x + Bq.x) / 2, 0, (A.z + Bq.z) / 2).normalize(), up = out.clone().setY(0.6);
      let f;
      if (o.mid === 0) {   // near variants: one facet apex → rim (still drooping, attached and closed underneath)
        f = face(apex, A, Bq, up);
        tri(apex, A, Bq, nb(f, apex), nb(f, A), nb(f, Bq), sh(apex, 0), sh(A, 1), sh(Bq, 1), up);
      } else {
      f = face(apex, Ma, Mb, up);
      tri(apex, Ma, Mb, nb(f, apex), nb(f, Ma), nb(f, Mb), sh(apex, 0), sh(Ma, 0.45), sh(Mb, 0.45), up);
      f = face(Ma, A, Bq, up);
      tri(Ma, A, Bq, nb(f, Ma), nb(f, A), nb(f, Bq), sh(Ma, 0.45), sh(A, 1), sh(Bq, 1), up);
      f = face(Ma, Bq, Mb, up);
      tri(Ma, Bq, Mb, nb(f, Ma), nb(f, Bq), nb(f, Mb), sh(Ma, 0.45), sh(Bq, 1), sh(Mb, 0.45), up);
      }
      if (o.yu != null) {
        const U = v3(0, o.yu, 0), down = out.clone().setY(-1.4);
        f = face(A, Bq, U, down);
        tri(A, Bq, U, nb(f, A), nb(f, Bq), f, sh(A, -0.15), sh(Bq, -0.15), sh(U, -0.4), down);
      }
    }
  }
  return { v3, tri, spike, tier, done, bough, tuft, skirt };
}
// pass 3 foliage shade for the skirt crowns: vertical gradient (darker inner/lower boughs, lighter sunlit tips and
// top), undersides a dark green (never black), small per-vertex jitter
function skirtShade(pal, rand, yLo, yHi) {
  return (p, e) => {
    const hf = clamp((p.y - yLo) / (yHi - yLo), 0, 1);
    const t = clamp(0.12 + 0.5 * e + 0.32 * hf + (rand() - 0.5) * 0.1, 0, 1);
    const c = t < 0.55 ? mix3(pal.dark, pal.mid, t / 0.55) : mix3(pal.mid, pal.tip, (t - 0.55) / 0.45);
    const ao = 0.74 + 0.26 * hf;
    return c.map((v) => v * ao);
  };
}

// sunset pass: near variants 1–2 get more, finer tiers ('high'; lite = the old counts, 'low' budget), every tier a
// random tilt and droop (varied branch angles) and a stronger vertical AO ramp (dark inner/lower, sunlit tips)
function makeFirGeometry(variant, lite = false) {
  if (variant > 0 && !lite) return makeFirSkirt(variant);   // pass 3: cohesive skirt crowns near the course ('high')
  const rand = mulberry32(0xf1a0 + variant * 77), B = geoBuilder();
  const cfg = (lite ? [{ tiers: 3, n: 5, trunk: 0 }, { tiers: 4, n: 6, trunk: 3 }, { tiers: 5, n: 6, trunk: 3 }]
    : [{ tiers: 3, n: 5, trunk: 0 }, { tiers: 5, n: 7, trunk: 3 }, { tiers: 6, n: 8, trunk: 3 }])[variant];
  if (cfg.trunk) B.spike(cfg.trunk, 0.5, 0.017, lin(0x3a291e), lin(0x4d3727), rand() * 6.28);
  const cRim = lin(0x2c4637), cTop = lin(0x47624f), cIn = lin(0x1b2b21), cUnder = lin(0x1a2a20), cUnderRim = lin(0x2a4030);   // pass 3: undersides dark green, not black
  const base = 0.07, top = 0.76, R0 = 0.155;
  for (let t = 0; t < cfg.tiers; t++) {
    const f = t / (cfg.tiers - 1), last = t === cfg.tiers - 1;
    const y0 = base + (top - base) * Math.pow(f, 1.08), y1 = last ? 1 : Math.min(y0 + 0.4 - 0.1 * f, 0.98);
    const lift = (0.6 + 0.58 * f * f) * (0.92 + 0.16 * rand());   // lower tiers much darker (fake AO), sunlit top; jitter
    B.tier(rand, {
      n: cfg.n, y0, y1, yu: t === 0 ? y0 + 0.05 : null, r: R0 * (0.3 + 0.7 * (1 - f)) * (0.92 + 0.16 * rand()), jag: 0.22, droop: 0.025 + 0.025 * rand() * (1 - f),
      tilt: last ? 0 : (rand() - 0.5) * 0.5, tiltA: rand() * 6.28,
      cx: 0, cz: 0, rot: rand() * 6.28, cRim: cRim.map((c) => c * lift), cApex: last ? cTop : cIn, cUnder, cUnderRim,
    });
  }
  return B.done();
}

function makePonderosaGeometry(variant, lite = false) {
  if (variant > 0 && !lite) return makePonderosaSkirt(variant);   // pass 3
  const rand = mulberry32(0x9e11 + variant * 131), B = geoBuilder();
  const cfg = (lite ? [{ tiers: 2, n: 4, trunkSides: 3 }, { tiers: 4, n: 5, trunkSides: 5 }, { tiers: 5, n: 5, trunkSides: 5 }]
    : [{ tiers: 2, n: 4, trunkSides: 3 }, { tiers: 4, n: 6, trunkSides: 5 }, { tiers: 5, n: 6, trunkSides: 4 }])[variant];   // ≤ 64 triangles
  B.spike(cfg.trunkSides, 0.6, 0.017, lin(0x45301f), lin(0x87593a), rand() * 6.28);   // cinnamon bark, clear to ~0.5
  const cRim = lin(0x485b36), cTop = lin(0x5b6c3f), cIn = lin(0x2c3a20), cUnder = lin(0x2e3b22), cUnderRim = lin(0x40512f);   // olive (pass 5: less lime; pass 3: lighter undersides)
  const lo = cfg.tiers === 2 ? 0.2 : 0.12, hi = cfg.tiers === 2 ? 0.6 : 0.78;   // pass 4: pointed from low on the trunk
  for (let t = 0; t < cfg.tiers; t++) {
    const f = t / (cfg.tiers - 1), last = t === cfg.tiers - 1;
    const y0 = lo + (hi - lo) * f + (last ? 0 : (rand() - 0.5) * 0.03), y1 = last ? 1 : y0 + 0.3 - 0.08 * f;   // steep cones
    const lift = (0.64 + 0.52 * f * f) * (0.9 + 0.18 * rand());   // stronger fake AO low in the crown, sunlit top
    B.tier(rand, {
      n: cfg.n, y0, y1, yu: y0 - 0.045, r: 0.2 * (1 - 0.78 * f) * (0.9 + 0.2 * rand()), jag: 0.3, droop: 0.015 + 0.02 * rand(),
      tilt: last ? 0 : (rand() - 0.5) * 0.6, tiltA: rand() * 6.28,
      cx: 0, cz: 0, rot: t * 2.4 + rand(),   // pass 3: every tier on the trunk (no floating chunks)
      cRim: cRim.map((c) => c * lift), cApex: last ? cTop : cIn, cUnder, cUnderRim,
    });
  }
  return B.done();
}

// Hero trees ('high', within Q.treeHero of the course): ~140 (fir) / ~185 (ponderosa) triangles of small
// drooping sprays and needle tufts in irregular whorls instead of a few stacked cones. Built once, unit height.
// foliage vertex colour: exposure e (−0.4 underside … 0 inner … 1 sunlit tip) plus the vertex's place in the
// crown (dark core and lower crown = fake AO, light outer top), small per-vertex jitter
function foliageShade(pal, rand, yLo, yHi, rMax) {
  return (p, e) => {
    const hf = clamp((p.y - yLo) / (yHi - yLo), 0, 1), rf = clamp(Math.hypot(p.x, p.z) / rMax, 0, 1);
    const t = clamp(0.08 + 0.42 * e + 0.28 * rf + 0.3 * hf + (rand() - 0.5) * 0.14, 0, 1);
    const c = t < 0.6 ? mix3(pal.dark, pal.mid, t / 0.6) : mix3(pal.mid, pal.tip, (t - 0.6) / 0.4);
    const ao = 0.7 + 0.3 * hf;
    return c.map((v) => v * ao);
  };
}
// pass 3: higher-poly, cohesive stylized conifers. Every crown is a stack of overlapping, drooping, faceted bough
// skirts (geoBuilder.skirt) that each attach to the trunk, with vertex noise for an organic silhouette and a vertical
// colour gradient (darker inner/lower boughs, lighter sunlit tips, dark-green undersides).
// Douglas fir: a dense narrow spire from near the ground, boughs down-swept low in the crown, a thin leader.
// level: 1, 2 = near variants (5 × 6, 6 × 7 rings), 3, 4 = hero (10 × 9, 11 × 10 rings)
// pass 4: every conifer is a classic pointed "Christmas tree": 5–7 overlapping, fluted bough skirts tapering
// linearly from a wide base low on the trunk to a sharp leader. [tiers, ring points] per level.
const FIR_RINGS = { 1: [5, 6], 2: [6, 6], 3: [7, 11], 4: [7, 12] };
const POND_RINGS = { 1: [5, 7], 2: [6, 7], 3: [7, 12], 4: [7, 13] };
function xmasCrown(B, rand, level, o) {
  const [N, n] = o.rings[level];
  const sh = skirtShade(o.pal, rand, o.base, 1);
  const top = 0.84, gap = (top - o.base) / (N - 1);
  for (let k = 0; k < N; k++) {
    const f = k / (N - 1);
    const y0 = o.base + (top - o.base) * f + (k && k < N - 1 ? (rand() - 0.5) * gap * 0.16 : 0);
    // linear taper (wide base → point), outer tiers slightly flared so the silhouette steps like fluted boughs
    const r = (o.R0 * (1 - 0.86 * f) + 0.01) * (0.93 + 0.14 * rand());
    B.skirt(rand, {
      n, y0, yTop: Math.min(y0 + gap * 1.12, 0.97), yu: y0 + 0.012, r, mid: 0, arch: 0.28, jag: o.jag,
      droop: (0.018 + 0.045 * (1 - f)) * (0.8 + 0.4 * rand()), noise: 0.016, rot: k * 2.4 + rand(), cy: 0.45, soft: 0.38, shade: sh,
    });
  }
  // sharp leader
  B.skirt(rand, { n: 5, y0: 0.88, yTop: 1, yu: null, r: 0.032, mid: 0.5, arch: 0.25, jag: 0.22, droop: 0.006, noise: 0.003, rot: rand() * 6.28, cy: 0.9, soft: 0.3, shade: sh });
}
// Douglas fir: tiered horizontal bough silhouette with sky gaps
function makeFirSkirt(level) {
  const rand = mulberry32(0xd0f1 + level * 53), B = geoBuilder();
  B.spike(level >= 3 ? 5 : 3, 0.84, 0.026, lin(0x281a12), lin(0x473020), rand() * 6.28);
  xmasCrown(B, rand, level, { rings: FIR_RINGS, base: 0.18, R0: 0.175, jag: 0.34, pal: { dark: lin(0x0d2115), mid: lin(0x204a26), tip: lin(0x4f7d36) } });
  return B.done();
}
// Ponderosa pine: taller clear warm-brown (cinnamon in Firewatch) trunk and broader jagged bough tiers
function makePonderosaSkirt(level) {
  const rand = mulberry32(0x7a3e + level * 97), B = geoBuilder();
  const fw = !!LOOK.firewatch;
  B.spike(level >= 3 ? 5 : 4, 0.84, 0.030, lin(fw ? 0x472617 : 0x362116), lin(fw ? 0x784426 : 0x5c3a24), rand() * 6.28);
  xmasCrown(B, rand, level, { rings: POND_RINGS, base: 0.28, R0: 0.215, jag: 0.40, pal: { dark: lin(0x0f2516), mid: lin(0x245128), tip: lin(0x5a8538) } });
  return B.done();
}
const makeFirHero = (variant) => makeFirSkirt(3 + variant);
const makePonderosaHero = (variant) => makePonderosaSkirt(3 + variant);
// Far tree-line clump (distant ridges, 'high'): a row of 6 ragged three-sided spires across local x ∈ [−0.5, 0.5]
// (laid along the ridge crest, across the line of sight), staggered in depth (z ±0.25), unit height; the instance
// scales x/z to the crest spacing and y to a real tree height. 18 triangles.
function makeRidgeClumpGeometry() {
  const rand = mulberry32(0x41d6e), B = geoBuilder(), v3 = B.v3;
  const lo = lin(0x18261e), hi = lin(0x3a5142);
  for (let k = 0; k < 6; k++) {
    const cx = -0.5 + (k + 0.2 + 0.6 * rand()) / 6, cz = (rand() - 0.5) * 0.5, h = 0.6 + 0.4 * rand(), r = 0.11 + 0.06 * rand();
    const top = v3(cx + (rand() - 0.5) * 0.02, h, cz), rot = rand() * 6.28;
    for (let s = 0; s < 3; s++) {
      const a0 = rot + (s / 3) * Math.PI * 2, a1 = rot + ((s + 1) / 3) * Math.PI * 2, am = (a0 + a1) / 2;
      const p0 = v3(cx + Math.cos(a0) * r, -0.05, cz + Math.sin(a0) * r), p1 = v3(cx + Math.cos(a1) * r, -0.05, cz + Math.sin(a1) * r);
      const n = v3(Math.cos(am), 0.35, Math.sin(am)).normalize();
      B.tri(p0, p1, top, n, n, n, lo, lo, hi, n);
    }
  }
  return B.done();
}
// pass 3: per-instance conifer tint (multiplies the vertex colours): deep spruce, pine green, muted sage, warm
// cedar-olive, at brightness v
export function conferTint(rand, v) {
  const o = rand(), c = new THREE.Color();
  if (o < 0.3) c.setRGB(0.84 * v, 0.9 * v, 0.76 * v);          // look 22: deep warm pine (was blue-green 0.76/0.9/0.98)
  else if (o < 0.62) c.setRGB(0.94 * v, 1.04 * v, 0.88 * v);   // pine green
  else if (o < 0.8) c.setRGB(1.04 * v, 1.12 * v, 0.96 * v);    // look 14: sunlit sage (was 1.1/1.1/1.0)
  else c.setRGB(1.06 * v, 1.12 * v, 0.84 * v);                 // look 14: bright pine (was warm cedar-olive 1.16/1.04/0.72)
  return c;
}
// ---------------------------------------------------------------------------------------------
// pass 4 ("RTX on"): conifer light. Shared uniforms (app.js sets the sun direction and the colours per look):
//  * wrap lighting: the sun bleeds a little past each bough's terminator instead of cutting to flat shadow
//  * warm rim: silhouette edges glow when the tree stands against the low sun (unshadowed, so it reads at the
//    tier edges on the shaded side too)
//  * baked AO from the unit-tree coordinates: darker inner (near the trunk) and lower boughs and the trunk base
export const TREE_LIGHT = {
  uTreeSun: { value: new THREE.Vector3(-0.47, 0.24, -0.85).normalize() },
  uTreeRimCol: { value: LOOK.firewatch ? new THREE.Color(...LOOK.firewatch.rimCol) : new THREE.Color(0.62, 0.34, 0.14) },
  uTreeWrap: { value: LOOK.firewatch ? LOOK.firewatch.treeWrap : 0.4 },
  // look pass 08: base→tip colour gradient and ground AO (LOOK.forest)
  uTreeGrad: { value: new THREE.Vector3(LOOK.forest.baseDark, LOOK.forest.aoHeight, LOOK.forest.aoStrength) },
  uTreeTip: { value: new THREE.Vector3(...LOOK.forest.tipWarm) },
};
const TREE_VS = /* glsl */ `vTreeLoc = position;
`;
const TREE_FS_PARS = /* glsl */ `
varying vec3 vTreeLoc;
uniform vec3 uTreeSun;
uniform vec3 uTreeRimCol;
uniform float uTreeWrap;
uniform vec3 uTreeGrad;   // baseDark, aoHeight, aoStrength
uniform vec3 uTreeTip;    // tip colour factor
`;
const TREE_FS_AO = /* glsl */ `
{
  float tH = clamp( vTreeLoc.y, 0.0, 1.0 );
  float tR = length( vTreeLoc.xz );
  float rMax = max( 0.2 * ( 1.0 - 0.85 * tH ), 0.03 );
  // look pass 08: darker toward the trunk end, lighter and warmer at the tips, ground AO over the bottom share
  float ao = mix( 1.0 - uTreeGrad.z, 1.0, smoothstep( 0.0, uTreeGrad.y, tH ) ) * mix( 0.8, 1.0, smoothstep( 0.15, 0.85, tR / rMax ) );
  vec3 grad = mix( vec3( uTreeGrad.x ), vec3( 1.0 ), smoothstep( 0.0, 0.55, tH ) ) * mix( vec3( 1.0 ), uTreeTip, smoothstep( 0.55, 1.0, tH ) );
  diffuseColor.rgb *= ao * grad;
}
`;
const TREE_FS_RE = /* glsl */ `
void RE_Direct_Tree( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float ndl = dot( geometryNormal, directLight.direction );
  float wrap = max( clamp( ( ndl + 0.55 ) / 1.55, 0.0, 1.0 ) - clamp( ndl, 0.0, 1.0 ), 0.0 );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( material.diffuseColor ) * wrap * uTreeWrap;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Tree
`;
const TREE_FS_RIM = /* glsl */ `
{
  vec3 sunV = normalize( ( viewMatrix * vec4( uTreeSun, 0.0 ) ).xyz );
  vec3 vd = normalize( vViewPosition );
  float edge = pow( 1.0 - clamp( abs( dot( normal, -vd ) ), 0.0, 1.0 ), 3.0 );
  float back = smoothstep( -0.1, 0.75, dot( vd, sunV ) );
  reflectedLight.indirectDiffuse += uTreeRimCol * material.diffuseColor * edge * back * 2.2;
}
`;
export function patchConiferLight(mat) {
  if (!mat || mat.userData.__treeLight) return mat;
  mat.userData.__treeLight = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    if (!sh.fragmentShader.includes('#include <lights_physical_pars_fragment>')) return;
    Object.assign(sh.uniforms, TREE_LIGHT);
    sh.vertexShader = 'varying vec3 vTreeLoc;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + TREE_VS);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + TREE_FS_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + TREE_FS_AO)
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + TREE_FS_RE)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + TREE_FS_RIM);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|treeLight1';
  mat.needsUpdate = true;
  return mat;
}
// for tests / previews: the unit tree geometries (species 'fir' | 'ponderosa', variant 0..2 = cheap, 3..4 = hero)
export function treeGeometry(species, variant, lite = false) {
  const fir = species === 'fir';
  return warmPines(variant >= 3 ? (fir ? makeFirHero(variant - 3) : makePonderosaHero(variant - 3)) : (fir ? makeFirGeometry(variant, lite) : makePonderosaGeometry(variant, lite)));
}
// look 22: re-hue foliage vertices (green ≥ red; trunks stay) to warm forest green, base → sunlit tips by each vertex's
// relative brightness; the vertex's own luminance is kept, so baked shading and AO survive
function warmPines(geo) {
  const F = LOOK.forest, col = geo && geo.getAttribute && geo.getAttribute('color');
  if (!col || F.base == null) return geo;
  const b = lin(F.base), t = lin(F.tip), lum = (r, g, bl) => 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  const a = col.array, n = col.count, L = new Float32Array(n);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const r = a[i * 3], g = a[i * 3 + 1]; if (g < r) { L[i] = -1; continue; } L[i] = lum(r, g, a[i * 3 + 2]); lo = Math.min(lo, L[i]); hi = Math.max(hi, L[i]); }
  if (!(hi > lo)) return geo;
  for (let i = 0; i < n; i++) {
    if (L[i] < 0) continue;
    const k = Math.min(1, Math.max(0, (L[i] - lo) / (hi - lo))), s = k * k * (3 - 2 * k);
    const h = [b[0] + (t[0] - b[0]) * s, b[1] + (t[1] - b[1]) * s, b[2] + (t[2] - b[2]) * s], f = L[i] / Math.max(lum(h[0], h[1], h[2]), 1e-5);
    a[i * 3] = h[0] * f; a[i * 3 + 1] = h[1] * f; a[i * 3 + 2] = h[2] * f;
  }
  col.needsUpdate = true;
  return geo;
}

// ---------------------------------------------------------------------------------------------
// Resort facade texture: 32 bays × 20 floors, 4×4 texels per window cell (day map + night emissive map).
const BAY = 3.2, FLOOR = 3.05, TEX_BAYS = 32, TEX_FLOORS = 20;
function makeFacadeTextures(rand) {
  const W = TEX_BAYS * 4, H = TEX_FLOORS * 4;
  const day = new Uint8Array(W * H * 4), night = new Uint8Array(W * H * 4);
  const wall = [234, 223, 199], glass = [64, 80, 94];
  for (let f = 0; f < TEX_FLOORS; f++) for (let b = 0; b < TEX_BAYS; b++) {
    const r = rand(), lit = f === 0 ? r < 0.85 : r < 0.5, cool = rand() < 0.15, k = 0.55 + 0.45 * rand();
    const lc = cool ? [170, 190, 230] : [255, 196, 120 + 30 * rand()];
    for (let ty = 0; ty < 4; ty++) for (let tx = 0; tx < 4; tx++) {
      const isGlass = tx >= 1 && ty >= 1 && ty <= 2, i = ((f * 4 + ty) * W + b * 4 + tx) * 4;
      const c = isGlass ? glass : wall;
      day[i] = c[0]; day[i + 1] = c[1]; day[i + 2] = c[2]; day[i + 3] = 255;
      const e = isGlass && lit ? k : 0;
      night[i] = lc[0] * e; night[i + 1] = lc[1] * e; night[i + 2] = lc[2] * e; night[i + 3] = 255;
    }
  }
  const mk = (data) => {
    const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.anisotropy = 4; t.needsUpdate = true; return t;
  };
  return { map: mk(day), emissiveMap: mk(night) };
}
// box with facade UVs scaled to real bays/floors (u offset varies the window pattern per face)
function facadeBox(wx, hy, dz, uOff) {
  const g = new THREE.BoxGeometry(wx, hy, dz);
  g.translate(0, hy / 2, 0);
  const uv = g.attributes.uv, faceW = [dz, dz, wx, wx, wx, wx];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    if (f === 2 || f === 3) { uv.setXY(i, 0.002, 0.002); continue; } // top/bottom: plain wall texel
    uv.setXY(i, uv.getX(i) * faceW[f] / (BAY * TEX_BAYS) + uOff + f * 0.37, uv.getY(i) * hy / (FLOOR * TEX_FLOORS) + 0.0005);
  }
  return g;
}
// hipped roof over a wx × dz footprint, ridge along z
function hipRoof(wx, dz, rh, overhang) {
  const a = wx / 2 + overhang, b = dz / 2 + overhang, r = Math.max(b - a, 0.5);
  const A = [-a, 0, -b], B = [a, 0, -b], Cc = [a, 0, b], D = [-a, 0, b], R1 = [0, rh, -r], R2 = [0, rh, r];
  const tris = [[A, D, R2], [A, R2, R1], [B, R1, R2], [B, R2, Cc], [A, R1, B], [D, Cc, R2], [A, B, Cc], [A, Cc, D]];
  const P = [];
  for (const t of tris) {
    const [p, q, s] = t.map((v) => new THREE.Vector3(...v));
    const n = new THREE.Vector3().subVectors(q, p).cross(new THREE.Vector3().subVectors(s, p));
    const cen = new THREE.Vector3().add(p).add(q).add(s).divideScalar(3).sub(new THREE.Vector3(0, rh * 0.3, 0));
    const ordered = n.dot(cen) < 0 ? [p, s, q] : [p, q, s];
    for (const v of ordered) P.push(v.x, v.y, v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  return g;
}
// ---------------------------------------------------------------------------------------------
export function createTerrain(scene, opts = {}) {
  const Q = QUALITY[opts.quality === 'low' ? 'low' : 'high'];
  const group = new THREE.Group();
  group.name = 'terrain';
  group.matrixAutoUpdate = false;
  if (scene) scene.add(group);

  const shift = new THREE.Vector3();
  const stats = { meshes: 0, triangles: 0, trees: 0, lights: 0, treeSpecies: { ponderosa: 0, fir: 0 } };
  const FW = LOOK.firewatch || null;
  const fwC = (hex) => { const c = new THREE.Color(hex); return new THREE.Vector3(...lin(hex)); };
  const U = {
    uHazeColor: { value: new THREE.Color() }, uSkyColor: { value: new THREE.Color() },
    uHazeDensity: { value: 1 / (14000 * S) }, uHazeTint: { value: new THREE.Vector3(0.45, 0.5, 0.6) }, uHazeH: { value: 1300 * S },
    uHazeAmt: { value: 1 }, uFogColor: { value: new THREE.Color(0.6, 0.7, 0.8) }, uFogDensity: { value: 0 }, uDayHaze: { value: 0 },
    uLightScale: { value: 0.12 },
    uFogSunDir: TREE_LIGHT.uTreeSun, uFogWarm: { value: LOOK.haze.sunWarm },   // look pass 08 (app.js sets the sun)
    uFwFogOn: { value: FW ? 1 : 0 },
    uFwFogNear: { value: FW ? fwC(FW.fogNear) : new THREE.Vector3(0.6, 0.7, 0.8) },
    uFwFogMid: { value: FW ? fwC(FW.fogMid) : new THREE.Vector3(0.5, 0.6, 0.75) },
    uFwFogFar: { value: FW ? fwC(FW.fogFar) : new THREE.Vector3(0.7, 0.78, 0.88) },
    uFwFogBands: { value: new THREE.Vector2(FW ? FW.fogMidDist : 950, FW ? FW.fogFarDist : 4200) },
    uFwOrthoAmt: { value: FW ? FW.orthoAmt : 0.82 },
    uFwOrthoWarm: { value: new THREE.Vector3(...(FW ? FW.orthoWarm : [1, 1, 1])) },
  };
  const fog = { color: new THREE.Color(0.6, 0.7, 0.8), density: 0, haze: opts.dayHaze ?? DAY_HAZE };
  const disposables = [];
  let bounds = { ...DEFAULT_BOUNDS };
  const disc = discOf(bounds);
  const lastShift = new THREE.Vector2(NaN, NaN);
  let levels = null;          // decoded data, finest first
  const meshY = {};           // per-level mesh vertex heights (for planting trees on the drawn surface)
  let bedMesh = null;   // look 19
  let terrainMat = null, treeMat = null, resortMats = [], lightsPoints = null, lightsMat = null;
  let midMesh = null;
  const NEAR_PASS_FAR = opts.nearPassFar ?? 320;   // app.js's near camera far plane (world m)
  const treeSets = [];        // { mesh, items: [{ m, c, x, z }] }
  const ridgeMeshes = [];     // far tree-line clumps (buildRidgeForest)
  let mode = opts.mode === 'day' ? 'day' : 'night';
  let atmoSet = false;
  let time = 0;
  let built = false, disposed = false;
  let lidarTrees = null;      // assets/cda-trees.json (export_sim_dem.py): real tree positions + heights where we have lidar

  // ---- shore field (signed distance to shore, world m; filled at build) -------------------------
  const SF = SHORE_FIELD, sfTexel = SF.size / SF.res;
  const sfSDF = new Float32Array(SF.res * SF.res).fill(1e4);
  // RGBA8: R = metres offshore (water, 0 on land), G = beach mask (water: 1 where the nearest shore is a sandy
  // beach; land: sand cover), B = metres inland (land, 0 on water), A = beach-ness of the nearest shore (both).
  // Until built: all deep water, no beach.
  const sfData = new Uint8Array(SF.res * SF.res * 4);
  for (let i = 0; i < sfData.length; i += 4) sfData[i] = 255;
  const sfBeach = new Float32Array(SF.res * SF.res);   // G as 0..1 floats (beachAt)
  const sfTex = new THREE.DataTexture(sfData, SF.res, SF.res, THREE.RGBAFormat, THREE.UnsignedByteType);
  sfTex.magFilter = THREE.LinearFilter; sfTex.minFilter = THREE.LinearFilter; sfTex.generateMipmaps = false;
  sfTex.wrapS = sfTex.wrapT = THREE.ClampToEdgeWrapping; sfTex.colorSpace = THREE.NoColorSpace; sfTex.flipY = false;
  sfTex.name = 'terrain.shoreField'; sfTex.needsUpdate = true;
  disposables.push(sfTex);
  const shoreField = {
    texture: sfTex, originX: SF.cx, originZ: SF.cz, size: SF.size, texel: sfTexel, maxDistance: 255,
    // texel (u, v) = (x − originX, z − originZ) / size + 0.5; row v runs along +z. R = metres / 255 (normalised).
    // G = beach mask (0..1), B = metres inland / 255, A = beach-ness of the nearest shore (see sfData).
    uniforms: { uShoreField: { value: sfTex }, uShoreOrigin: { value: new THREE.Vector2(SF.cx, SF.cz) }, uShoreSize: { value: SF.size } },
    channels: { distance: 'r', beach: 'g', inland: 'b', beachShore: 'a' },
    ready: false,
  };
  // ground-layer uniforms (FS_GROUND) share the field's, so they follow the slide
  const orthoStub = new THREE.DataTexture(new Uint8Array([90, 105, 80, 255]), 1, 1, THREE.RGBAFormat);
  orthoStub.needsUpdate = true; disposables.push(orthoStub);
  Object.assign(U, shoreField.uniforms, {
    uGroundFar: { value: Q.groundFar },
    uOrthoNear: { value: orthoStub }, uOrthoMid: { value: orthoStub },
    uOrthoOn: { value: 0 }, uOrthoNearHalf: { value: LEVELS[0].half * S }, uOrthoMidHalf: { value: LEVELS[1].half * S },
  });

  // ---- sampling (local = group frame, world metres) ---------------------------------------------
  const levelAt = (x, z) => {
    for (const g of levels) if (Math.abs(x) <= g.half && Math.abs(z) <= g.half) return g;
    return null;
  };
  const lvl = (x, z) => levelAt(x, z) || levels[levels.length - 1];
  const sampleH = (x, z) => { const g = lvl(x, z); return bilin(g, g.H, x, z); };
  const sampleE = (x, z) => { const g = lvl(x, z); return bilin(g, g.E, x, z); };
  const sampleD = (x, z) => { const g = lvl(x, z); return bilin(g, g.D, x, z); };
  const sampleL = (x, z) => { const g = lvl(x, z); return bilin(g, g.L, x, z); };
  const waterLocal = (x, z) => {
    const g = levelAt(x, z); if (!g) return false;
    const ix = clamp(Math.floor((x + g.half) / g.px), 0, g.w - 1), iz = clamp(Math.floor((z + g.half) / g.px), 0, g.h - 1);
    return g.W[iz * g.w + ix] === 1;
  };
  function meshHeightAt(x, z) { // height of the drawn terrain surface
    for (const g of levels) {
      if (Math.abs(x) > g.half || Math.abs(z) > g.half) continue;
      const m = meshY[g.name], sp = (2 * g.half) / m.segs, n = m.segs + 1;
      const fx = clamp((x + g.half) / sp, 0, m.segs - 1e-4), fz = clamp((z + g.half) / sp, 0, m.segs - 1e-4);
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * n + ix, Y = m.Y;
      return (Y[i] * (1 - tx) + Y[i + 1] * tx) * (1 - tz) + (Y[i + n] * (1 - tx) + Y[i + n + 1] * tx) * tz;
    }
    return 0;
  }
  function sdfLocal(x, z) { // signed distance to shore, + on water (world m)
    const fx = (x - SF.cx) / sfTexel + SF.res / 2 - 0.5, fz = (z - SF.cz) / sfTexel + SF.res / 2 - 0.5;
    if (fx >= 0 && fz >= 0 && fx < SF.res - 1 && fz < SF.res - 1) {
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * SF.res + ix, A = sfSDF;
      return (A[i] * (1 - tx) + A[i + 1] * tx) * (1 - tz) + (A[i + SF.res] * (1 - tx) + A[i + SF.res + 1] * tx) * tz;
    }
    if (!levelAt(x, z)) return 1e4;
    return waterLocal(x, z) ? sampleL(x, z) : -sampleD(x, z);
  }

  // ---- terrain grids --------------------------------------------------------------------------
  function buildGrid(li) {
    const g = levels[li], segs = Q[g.name], n = segs + 1, sp = (2 * g.half) / segs, inner = levels[li - 1];
    let k0 = -1, k1 = -1;
    if (inner) { // index range of the inner grid's extent (exactly on our vertex lines; checked in geo units)
      const spG = (2 * g.geoHalf) / segs;
      k0 = Math.round((g.geoHalf - inner.geoHalf) / spG); k1 = segs - k0;
      if (Math.abs(k0 * spG - (g.geoHalf - inner.geoHalf)) > 1e-3) console.warn('terrain: grid misaligned', g.name);
    }
    const nv = n * n;
    // look 26: with the sloping bed mesh on, the DEM's shoreline quads drop their lake corners to below the channel, so
    // they slide under the bed instead of cutting through it at −2.1 m (the straight diagonal seams / blocks seen
    // through the clearer water). Positions only: the stored heights, normals and shore mask are unchanged.
    const BB = LOOK.lakebed && LOOK.lakebed.bathy, sinkY = -((BB && BB.channel) || 12) - 2;
    const sinkOn = !!(BB && BB.on !== false && opts.quality !== 'low' && g.name !== 'far' && LOOK.lakebed.sinkFloor !== false);
    const Y = new Float32Array(nv), Hv = new Float32Array(nv);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = -g.half + i * sp, z = -g.half + j * sp, k = j * n + i;
      Y[k] = sampleE(x, z); Hv[k] = sampleH(x, z);
    }
    meshY[g.name] = { Y, segs };
    // per-vertex normal (from raw land heights: no artificial drop at the shore), colour, detail
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), det = new Float32Array(nv);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, x = -g.half + i * sp, z = -g.half + j * sp;
      const hl = Hv[j * n + Math.max(i - 1, 0)], hr = Hv[j * n + Math.min(i + 1, segs)];
      const hd = Hv[Math.max(j - 1, 0) * n + i], hu = Hv[Math.min(j + 1, segs) * n + i];
      const dx = (hr - hl) / (sp * (i > 0 && i < segs ? 2 : 1)), dz = (hu - hd) / (sp * (j > 0 && j < segs ? 2 : 1));
      const il = 1 / Math.hypot(dx, 1, dz);
      nor[k * 3] = -dx * il; nor[k * 3 + 1] = il; nor[k * 3 + 2] = -dz * il;
      const inSF = Math.abs(x - SF.cx) < SF.size / 2 - 8 && Math.abs(z - SF.cz) < SF.size / 2 - 8;
      pos[k * 3] = x; pos[k * 3 + 1] = sinkOn && inSF && Y[k] <= g.waterY + 0.1 ? sinkY : Y[k]; pos[k * 3 + 2] = z;
      const slopeDeg = Math.atan(Math.hypot(dx, dz)) * 57.2958;
      const [c, d] = surfaceColor(x / S, z / S, Math.max(Hv[k], 0) / S, slopeDeg, sampleD(x, z) / S, Y[k]);
      col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2]; det[k] = d;
    }
    // triangles: skip the inner grid's area and quads that are entirely lake bottom
    const idx = [], wet = g.waterY + 0.1;
    for (let j = 0; j < segs; j++) for (let i = 0; i < segs; i++) {
      if (inner && i >= k0 && i + 1 <= k1 && j >= k0 && j + 1 <= k1) continue;
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      if (Y[a] <= wet && Y[b] <= wet && Y[c] <= wet && Y[d] <= wet) continue;
      if (Math.abs(Y[a] - Y[d]) < Math.abs(Y[b] - Y[c])) idx.push(a, c, d, a, d, b);
      else idx.push(a, c, b, b, c, d);
    }
    // skirts hanging down from the outer edge (hide cracks against the coarser grid around us)
    const per = [];
    for (let i = 0; i < segs; i++) per.push(i);                     // z = −half edge
    for (let j = 0; j < segs; j++) per.push(j * n + segs);          // x = +half
    for (let i = segs; i > 0; i--) per.push(segs * n + i);          // z = +half
    for (let j = segs; j > 0; j--) per.push(j * n);                 // x = −half
    const ns = per.length, total = nv + ns, drop = SKIRT[g.name];
    const P = new Float32Array(total * 3), Nn = new Float32Array(total * 3), Cc = new Float32Array(total * 3), Dd = new Float32Array(total);
    P.set(pos); Nn.set(nor); Cc.set(col); Dd.set(det);
    per.forEach((k, s) => {
      const o = nv + s;
      P[o * 3] = pos[k * 3]; P[o * 3 + 1] = pos[k * 3 + 1] - drop; P[o * 3 + 2] = pos[k * 3 + 2];
      for (let c = 0; c < 3; c++) { Nn[o * 3 + c] = nor[k * 3 + c]; Cc[o * 3 + c] = col[k * 3 + c] * 0.8; }
      Dd[o] = det[k];
    });
    for (let s = 0; s < ns; s++) {
      const p0 = per[s], p1 = per[(s + 1) % ns], s0 = nv + s, s1 = nv + (s + 1) % ns;
      if (Y[p0] <= wet && Y[p1] <= wet) continue;
      idx.push(p0, s0, p1, p1, s0, s1, p0, p1, s0, p1, s1, s0); // both windings
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
    geo.setAttribute('aDetail', new THREE.BufferAttribute(Dd, 1));
    geo.setIndex(total > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.name = 'terrain.' + g.name;
    mesh.frustumCulled = false;
    // shadows.js policy ('high' only; 'low' has no world shadow map): near grid casts + receives (trees and hills
    // shade the beach and grass), mid receives only (noCull and big: never a caster), far neither
    const worldShadow = opts.quality !== 'low';
    mesh.castShadow = worldShadow && g.name === 'near'; mesh.receiveShadow = worldShadow && g.name === 'near';   // mid: the shoreline box never reaches the far pass
    // the far ring starts ≥ 5.6 km out, beyond the near pass's 320 m: far pass (layer 1) only. app.js's
    // layers.enable(1) on the group keeps it so.
    if (g.name === 'far') { mesh.layers.set(1); mesh.userData.farOnly = true; }
    if (g.name === 'mid') midMesh = mesh;   // near pass only while the camera is near the inner grid's edge (update)
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    group.add(mesh);
    stats.meshes++; stats.triangles += idx.length / 3;
  }

  // ---- look 19: sloping lake bed (LOOK.lakebed.bathy) -------------------------------------------
  // A separate mesh over the water within bandMax m of shore, 0 m at the waterline → shelfDepth at shelfWidth (with a
  // sandbar) → channel depth at channelAt. It sits under the DEM's flat −2.1 m floor quads, joins the refraction
  // pre-pass (env.tintUnderwater: terrain.bed) and casts / receives no shadow. 'high' only (phones estimate depth).
  function beachShoreAt(x, z) {
    if (WATER_OPT < 1) return 1;
    const fx = (x - SF.cx) / sfTexel + SF.res / 2 - 0.5, fz = (z - SF.cz) / sfTexel + SF.res / 2 - 0.5;
    if (fx < 0 || fz < 0 || fx >= SF.res - 1 || fz >= SF.res - 1) return 1;
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * SF.res + ix;
    const a00 = sfData[i * 4 + 3], a10 = sfData[(i + 1) * 4 + 3], a01 = sfData[(i + SF.res) * 4 + 3], a11 = sfData[(i + SF.res + 1) * 4 + 3];
    return ((a00 * (1 - tx) + a10 * tx) * (1 - tz) + (a01 * (1 - tx) + a11 * tx) * tz) / 255;
  }
  function buildFarBed() {
    const B = LOOK.lakebed && LOOK.lakebed.bathy;
    if (!B || B.on === false || opts.quality === 'low') return;
    const farSize = B.farSize || 16384, sp = B.farSpacing || 64;
    const N = Math.floor(farSize / sp), n = N + 1;
    const x0 = SF.cx - farSize / 2, z0 = SF.cz - farSize / 2;
    const bedMin = LOOK.lakebed.bedMinDepth ?? 0.15;
    const sand = lin(LOOK.lakebed.paleSand);
    const fc = LBF.on !== false ? { sh: lin(LBF.shore), sm: lin(LBF.shallow), sd: lin(LBF.deepSand), si: lin(LBF.silt) } : null;
    const inField = (x, z) => Math.abs(x - SF.cx) < SF.size / 2 - 1 && Math.abs(z - SF.cz) < SF.size / 2 - 1;
    const sdfV = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sdfV[j * n + i] = sdfLocal(x0 + i * sp, z0 + j * sp);
    const remap = new Int32Array(n * n).fill(-1), P = [], C = [], idx = [];
    const vid = (k) => {
      if (remap[k] >= 0) return remap[k];
      const i = k % n, j = (k / n) | 0, x = x0 + i * sp, z = z0 + j * sp, d = sdfV[k];
      remap[k] = P.length / 3;
      // same depth function as the inner bed (bathyDepth), so the two meshes meet exactly at the boundary
      const y = d > 0 ? -Math.max(bathyDepth(d, x, z), bedMin) : Math.max(d * 0.08 - bedMin, -1.5);
      let yy = y;
      if (inField(x, z)) yy -= 0.3;   // the overlapping row inside the field sits under the inner mesh
      P.push(x, yy, z);
      if (fc) {   // the floor's depth ramp in the vertex colour, same as the inner bed
        const dd = Math.max(-yy, 0), k0 = 1 - Math.exp(-dd * LBF.shoreK), k1 = 1 - Math.exp(-Math.max(dd - LBF.deepSandFrom, 0) * LBF.deepSandK), k2 = 1 - Math.exp(-Math.max(dd - LBF.siltFrom, 0) * LBF.siltK);
        for (let ch = 0; ch < 3; ch++) { const c0 = fc.sh[ch] + (fc.sm[ch] - fc.sh[ch]) * k0, c1 = c0 + (fc.sd[ch] - c0) * k1; C.push(c1 + (fc.si[ch] - c1) * k2); }
      } else C.push(sand[0], sand[1], sand[2]);
      return remap[k];
    };
    const cornerIn = (k) => inField(x0 + (k % n) * sp, z0 + ((k / n) | 0) * sp);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      const s0 = sdfV[a], s1 = sdfV[b], s2 = sdfV[c], s3 = sdfV[d];
      if (Math.max(s0, s1, s2, s3) <= 0) continue;   // all land
      if (cornerIn(a) && cornerIn(b) && cornerIn(c) && cornerIn(d)) continue;   // the inner mesh covers this cell
      const A = vid(a), Bv = vid(b), Cv = vid(c), D = vid(d);
      idx.push(A, Cv, D, A, D, Bv);
    }
    if (!idx.length) return;
    const nv = P.length / 3, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    geo.setAttribute('aDetail', new THREE.BufferAttribute(new Float32Array(nv), 1));
    geo.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeVertexNormals(); geo.computeBoundingSphere();
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.name = 'terrain.bedFar'; mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    group.add(mesh);
    stats.meshes++; stats.triangles += idx.length / 3; stats.bedFarTriangles = idx.length / 3;
  }

  function buildLakebed() {
    const B = LOOK.lakebed && LOOK.lakebed.bathy;
    if (!B || B.on === false || opts.quality === 'low') return;
    const sp = B.spacingHigh || 8, N = Math.floor(SF.size / sp), n = N + 1;
    const x0 = SF.cx - SF.size / 2, z0 = SF.cz - SF.size / 2, band = B.bandMax;
    const sdfV = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sdfV[j * n + i] = sdfLocal(x0 + i * sp, z0 + j * sp);
    const remap = new Int32Array(n * n).fill(-1), P = [], C = [], idx = [];
    const sand = lin(LOOK.lakebed.paleSand), bedMin = LOOK.lakebed.bedMinDepth ?? 0.15;
    const fc = LBF.on !== false ? { sh: lin(LBF.shore), sm: lin(LBF.shallow), sd: lin(LBF.deepSand), si: lin(LBF.silt) } : null;
    const Yv = new Float32Array(n * n).fill(NaN);   // look 32: vertex heights, for meshDepthAt (kelp / rocks sit on the drawn bed)
    const vid = (k) => {
      if (remap[k] >= 0) return remap[k];
      const i = k % n, j = (k / n) | 0, x = x0 + i * sp, z = z0 + j * sp, d = sdfV[k];
      remap[k] = P.length / 3;
      // look 20: the whole bed sits ≥ bedMin below the water plane (y = 0), so the two never z-fight at the shoreline
      const rockyMul = WATER_OPT >= 1 ? 1 + 1.6 * (1 - beachShoreAt(x, z)) : 1;
      const y = d > 0 ? -Math.max(bathyDepth(d * rockyMul, x, z), bedMin) : Math.max(d * 0.08 - bedMin, -1.5);
      P.push(x, y, z);
      if (fc) {   // look 32/33: the floor's depth ramps in the vertex colour too (what the far bed shows past groundFar)
        const dd = Math.max(-y, 0), k0 = 1 - Math.exp(-dd * LBF.shoreK), k1 = 1 - Math.exp(-Math.max(dd - LBF.deepSandFrom, 0) * LBF.deepSandK), k2 = 1 - Math.exp(-Math.max(dd - LBF.siltFrom, 0) * LBF.siltK);
        for (let ch = 0; ch < 3; ch++) { const c0 = fc.sh[ch] + (fc.sm[ch] - fc.sh[ch]) * k0, c1 = c0 + (fc.sd[ch] - c0) * k1; C.push(c1 + (fc.si[ch] - c1) * k2); }
      } else C.push(sand[0], sand[1], sand[2]);
      Yv[k] = y;
      return remap[k];
    };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      const s0 = sdfV[a], s1 = sdfV[b], s2 = sdfV[c], s3 = sdfV[d];
      if (Math.max(s0, s1, s2, s3) <= 0 || Math.min(s0, s1, s2, s3) > band) continue;
      const A = vid(a), Bv = vid(b), Cv = vid(c), D = vid(d);
      idx.push(A, Cv, D, A, D, Bv);
    }
    if (!idx.length) return;
    const nv = P.length / 3, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    geo.setAttribute('aDetail', new THREE.BufferAttribute(new Float32Array(nv), 1));
    geo.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeVertexNormals(); geo.computeBoundingSphere();
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.name = 'terrain.bed'; mesh.userData.nearOnly = true; mesh.userData.noReflect = true;
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    group.add(mesh); bedMesh = mesh;
    stats.meshes++; stats.triangles += idx.length / 3; stats.bedTriangles = idx.length / 3;
    buildFarBed();   // lakebed (merged from the live site): the same bathy under the whole visible lake, no mesh-edge seam
    buildBedRocks();
    // look 32: depth of the DRAWN bed (the mesh's own triangles, A-C-D / A-D-B per cell), so kelp roots and rocks sit
    // exactly on it and the shader's weedMask (fed the interpolated vertex height) sees the same depth as the placement
    const vy = (k) => {
      if (Number.isNaN(Yv[k])) { const i = k % n, j = (k / n) | 0, x = x0 + i * sp, z = z0 + j * sp, d = sdfV[k];
        const rockyMul = WATER_OPT >= 1 ? 1 + 1.6 * (1 - beachShoreAt(x, z)) : 1;
        Yv[k] = d > 0 ? -Math.max(bathyDepth(d * rockyMul, x, z), bedMin) : Math.max(d * 0.08 - bedMin, -1.5); }
      return Yv[k];
    };
    const meshDepthAt = (x, z) => {
      const gx = (x - x0) / sp, gz = (z - z0) / sp, i = Math.floor(gx), j = Math.floor(gz);
      if (i < 0 || j < 0 || i >= N || j >= N) return 0;
      const fx = gx - i, fz = gz - j, a = j * n + i;
      const yA = vy(a), yB = vy(a + 1), yC = vy(a + n), yD = vy(a + n + 1);
      const y = fz > fx ? yA + fx * (yD - yC) + fz * (yC - yA) : yA + fx * (yB - yA) + fz * (yD - yB);
      return y < 0 && sdfLocal(x, z) > 0 ? -y : 0;   // the grid sinks to −1.5 m under land too: that is not lake
    };
    // look 31: kelp, river rocks and fish (replaces look 26's rock clusters and cone weed when on)
    buildUnderwaterLife({ LOOK, group, stats, disposables, depthAt: meshDepthAt });
  }

  // ---- look 26: low-profile rock clusters and dark olive weed beds on the 0.5–5 m shelf ------------------------
  // Real (instanced, low-poly) geometry in the refraction pre-pass, so the bed's relief bends under the ripples.
  // Seeded, no per-frame cost beyond two draw calls; 'high' only (with the bed mesh).
  function buildBedRocks() {
    const R = LOOK.lakebed.rocks;
    if (!R || R.on === false || LOOK.underwaterLife?.on) return;   // look 31: replaced by underwaterLife.js
    const B = LOOK.lakebed.bathy, x0 = SF.cx - SF.size / 2, z0 = SF.cz - SF.size / 2;
    let seed = 0;
    const rnd = () => hash2(seed++, 7919);
    const pick = (want) => {   // points on the shelf where the smooth bed is minD..maxD deep
      const out = [];
      for (let t = 0; t < want * 400 && out.length < want; t++) {
        const x = x0 + rnd() * SF.size, z = z0 + rnd() * SF.size, d = sdfLocal(x, z);
        if (!(d > 0) || d > 400) continue;
        const dep = bathyDepth(d, x, z);
        if (dep >= R.minDepth && dep <= R.maxDepth) out.push([x, z]);
      }
      return out;
    };
    const depthAt = (x, z) => { const d = sdfLocal(x, z); return d > 0 ? Math.max(bathyDepth(d, x, z), LOOK.lakebed.bedMinDepth ?? 0.15) : 0; };
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
    // rocks: a jittered icosahedron (20 faces), flat shaded, flattened and part buried
    const rg = new THREE.IcosahedronGeometry(1, 0), rp = rg.attributes.position;
    for (let i = 0; i < rp.count; i++) {
      const k = 0.78 + 0.44 * hash2(Math.round(rp.getX(i) * 97 + rp.getY(i) * 31), Math.round(rp.getZ(i) * 53));
      rp.setXYZ(i, rp.getX(i) * k, rp.getY(i) * k, rp.getZ(i) * k);
    }
    rg.computeVertexNormals(); disposables.push(rg);
    const rocks = [];
    for (const [cx, cz] of pick(R.clusters)) {
      const nR = R.perCluster[0] + Math.floor(rnd() * (R.perCluster[1] - R.perCluster[0] + 1));
      for (let r = 0; r < nR; r++) {
        const x = cx + (rnd() - 0.5) * 2 * R.spread, z = cz + (rnd() - 0.5) * 2 * R.spread, dep = depthAt(x, z);
        if (dep < R.minDepth) continue;
        const w = R.size[0] + rnd() * (R.size[1] - R.size[0]);
        const h = Math.min(w * (0.28 + 0.22 * rnd()), (dep - R.clearance) / 1.5);   // tops stay ≥ clearance under the surface
        if (h < 0.08) continue;
        rocks.push([x, -dep + 0.25 * h, z, w, h, w * (0.7 + 0.5 * rnd()), rnd() * 6.283, rnd()]);
      }
    }
    if (rocks.length) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, flatShading: true });
      disposables.push(mat);
      const im = new THREE.InstancedMesh(rg, mat, rocks.length);
      rocks.forEach(([x, y, z, sx, sy, sz, yaw, t], i) => {
        e.set((t - 0.5) * 0.3, yaw, (rnd() - 0.5) * 0.3); q.setFromEuler(e);
        m4.compose(v.set(x, y, z), q, sc.set(sx, sy, sz)); im.setMatrixAt(i, m4);
        c.setHex(R.color).lerp(c.clone().setHex(R.colorAlt), t); im.setColorAt(i, c);
      });
      im.name = 'terrain.bedRocks'; im.userData.nearOnly = true; im.userData.noReflect = true;
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
      group.add(im); stats.meshes++; stats.triangles += 20 * rocks.length; stats.bedRocks = rocks.length;
    }
    // weed beds: clumps of slim 5-sided cones, dark olive, swaying nothing (they sit 0.3 m+ under the surface)
    const W = LOOK.lakebed.weedBeds;
    if (W && W.on !== false) {
      const wg = new THREE.ConeGeometry(0.16, 1, 5, 1, true); wg.translate(0, 0.5, 0); disposables.push(wg);
      const tufts = [];
      for (const [cx, cz] of pick(W.beds)) {
        const nT = W.perBed[0] + Math.floor(rnd() * (W.perBed[1] - W.perBed[0] + 1)), ang = rnd() * 6.283;
        for (let t = 0; t < nT; t++) {
          const a = (rnd() - 0.5) * W.spread * 2, b = (rnd() - 0.5) * W.spread * 0.8;   // elongated bed
          const x = cx + a * Math.cos(ang) - b * Math.sin(ang), z = cz + a * Math.sin(ang) + b * Math.cos(ang), dep = depthAt(x, z);
          const h = Math.min(W.height[0] + rnd() * (W.height[1] - W.height[0]), dep - W.clearance);
          if (dep < R.minDepth || h < 0.12) continue;
          tufts.push([x, -dep - 0.03, z, h, rnd() * 6.283, rnd()]);
        }
      }
      if (tufts.length) {
        const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
        disposables.push(mat);
        const im = new THREE.InstancedMesh(wg, mat, tufts.length);
        tufts.forEach(([x, y, z, h, yaw, t], i) => {
          e.set((t - 0.5) * 0.5, yaw, (rnd() - 0.5) * 0.5); q.setFromEuler(e);
          const wd = 0.8 + 0.8 * t;
          m4.compose(v.set(x, y, z), q, sc.set(wd, h, wd)); im.setMatrixAt(i, m4);
          c.setHex(W.color).multiplyScalar(0.8 + 0.4 * t); im.setColorAt(i, c);
        });
        im.name = 'terrain.bedWeed'; im.userData.nearOnly = true; im.userData.noReflect = true;
        im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
        group.add(im); stats.meshes++; stats.triangles += 10 * tufts.length; stats.bedWeed = tufts.length;
      }
    }
  }

  // ---- shore field: exact EDT of the DEM water mask at 4 m texels --------------------------------
  function buildShoreField() {
    const N = SF.res, n = N * N, x0 = SF.cx - SF.size / 2, z0 = SF.cz - SF.size / 2;
    const wet = new Uint8Array(n);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = x0 + (i + 0.5) * sfTexel, z = z0 + (j + 0.5) * sfTexel, g = levelAt(x, z);
      wet[j * N + i] = g && bilin(g, g.Wf, x, z) >= 0.5 ? 1 : 0;   // smooth (bilinear) shoreline
    }
    const BIG = 1e12, toLand = new Float64Array(n), toWater = new Float64Array(n);
    for (let i = 0; i < n; i++) { toLand[i] = wet[i] ? BIG : 0; toWater[i] = wet[i] ? 0 : BIG; }
    edt2d(toLand, N, N); edt2d(toWater, N, N);
    for (let i = 0; i < n; i++) {
      const d = wet[i] ? (Math.sqrt(toLand[i]) - 0.5) * sfTexel : -(Math.sqrt(toWater[i]) - 0.5) * sfTexel;
      sfSDF[i] = Math.min(d, 1e5);
      sfData[i * 4] = d > 0 ? clamp(Math.round(d), 0, 255) : 0;
      sfData[i * 4 + 2] = d > 0 ? 0 : clamp(Math.round(-d), 0, 255);
    }
    sfTex.needsUpdate = true;
    shoreField.ready = true;
  }
  // beach mask: step back along the distance gradient to the nearest shore point and ask beachShore() there;
  // blurred (2 × 13-texel box ≈ 30 m) so the sand → rock changes along the shore are smooth on both sides
  function buildBeachField() {
    const N = SF.res, n = N * N, x0 = SF.cx - SF.size / 2, z0 = SF.cz - SF.size / 2;
    const bShore = new Float32Array(n), sandW = new Float32Array(n);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, d = sfSDF[k];
      if (Math.abs(d) > 700) continue;
      const gx = sfSDF[j * N + Math.min(i + 1, N - 1)] - sfSDF[j * N + Math.max(i - 1, 0)];
      const gz = sfSDF[Math.min(j + 1, N - 1) * N + i] - sfSDF[Math.max(j - 1, 0) * N + i], gl = Math.hypot(gx, gz) || 1;
      const sx = x0 + (i + 0.5) * sfTexel - (gx / gl) * d, sz = z0 + (j + 0.5) * sfTexel - (gz / gl) * d;
      bShore[k] = beachShore(sx, sz);
      if (bShore[k] > 0) sandW[k] = sandWidth(sx, sz);
    }
    const tmp = new Float32Array(n), R = 6;
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < N; j++) { let s = 0; const o = j * N; // rows
        for (let i = -R; i <= R; i++) s += bShore[o + clamp(i, 0, N - 1)];
        for (let i = 0; i < N; i++) { tmp[o + i] = s / (2 * R + 1); s += bShore[o + Math.min(i + R + 1, N - 1)] - bShore[o + Math.max(i - R, 0)]; } }
      for (let i = 0; i < N; i++) { let s = 0; // columns
        for (let j = -R; j <= R; j++) s += tmp[clamp(j, 0, N - 1) * N + i];
        for (let j = 0; j < N; j++) { bShore[j * N + i] = s / (2 * R + 1); s += tmp[Math.min(j + R + 1, N - 1) * N + i] - tmp[Math.max(j - R, 0) * N + i]; } }
    }
    for (let i = 0; i < n; i++) {
      const d = sfSDF[i], b = clamp(bShore[i], 0, 1);
      // on land G = sand cover: beach-ness × the sand strip (width at the nearest shore point, feathered 5 m)
      const g = d > 0 ? b : b * (1 - smooth(sandW[i] - 2.5, sandW[i] + 2.5, -d));
      sfBeach[i] = g;
      sfData[i * 4 + 1] = Math.round(g * 255);
      sfData[i * 4 + 3] = Math.round(b * 255);
    }
    sfTex.needsUpdate = true;
  }

  // ---- trees ----------------------------------------------------------------------------------
  const exclusions = [];      // [{ x, z, r }] world, unshifted (from landmarks), no trees inside
  const defaultClear = [
    { x: P_RESORT.x, z: P_RESORT.z, r: 150 },       // resort tower, wings, plaza (landmarks.js)
    { x: P_CITYPARK_LAWN.x, z: P_CITYPARK_LAWN.z, r: 70 },     // City Park lawns
  ];
  const excluded = (x, z) => { for (const e of defaultClear) if ((x - e.x) ** 2 + (z - e.z) ** 2 < e.r * e.r) return true; for (const e of exclusions) if ((x - e.x) ** 2 + (z - e.z) ** 2 < e.r * e.r) return true; return false; };
  function treeWeight(x, z) { // world coords → relative density (0 = no tree)
    if (waterLocal(x, z)) return 0;
    const h = sampleH(x, z), dW = Math.min(sampleD(x, z), -sdfLocal(x, z));
    if (h < 0.5 || dW < 4) return 0;
    const gx = x / S, gz = z / S, gh = h / S, gdW = dW / S;
    const e = 7;
    const sx = (sampleH(x + e, z) - sampleH(x - e, z)) / (2 * e), sz = (sampleH(x, z + e) - sampleH(x, z - e)) / (2 * e);
    const slopeDeg = Math.atan(Math.hypot(sx, sz)) * 57.2958;
    const tub0 = tubbsMask(x / S, z / S);
    if (slopeDeg > 40 + 6 * tub0) return 0;                                             // no trees on cliffs (Tubbs bluffs keep a few)
    let s = 0.3 + 0.7 * Math.max(smooth(3, 18, slopeDeg), smooth(12, 60, gh));        // dense on hills and slopes
    const city = cityMask(gx, gz, gh), nic = nicMask(gx, gz), tub = tubbsMask(gx, gz);
    s *= 0.42 + 0.58 * smooth(-0.35, 0.2, fbm(gx / 260, gz / 260, 3));                  // clumps and clearings (pass 3: fewer, 0.2 → 0.42 floor)
    // town flats (Coeur d'Alene's pine-and-yard canopy, cf. the aerial photo): moderate street/yard trees in
    // blocks and rows, with open lawns, playing fields and parking left clear (buildings via clearTrees)
    const townS = 2.4 * townCanopy(gx, gz);
    s = s * (1 - city) + townS * city;
    s *= 1 - 0.995 * tubbsTownMask(gx, gz);                                               // 3rd St lot / Lakeside strip: a few street trees
    s *= 1 - beachMask(gx, gz, gh, gdW);                                                // none on the beach sand
    s *= smooth(6, 16, dW + 8 * (1 - beachMask(gx, gz, gh, 0)) + 6 * tub);               // a strip clear of the waterline (thin on Tubbs)
    if (nic > 0) s = Math.max(s, 2.2 * nic * (0.55 + 0.45 * smooth(-0.4, 0.2, fbm(gx / 120 + 5, gz / 120, 2))) * (1 - beachMask(gx, gz, gh, gdW)) * smooth(10, 22, dW)); // NIC point pine stand
    s *= 1 - 0.6 * smooth(32, 40, slopeDeg);
    if (tub > 0) s = Math.max(s, tub * (0.9 + 0.5 * smooth(-0.6, 0.3, fbm(gx / 90, gz / 90, 2))) * smooth(0.5, 2, h) * (1 - smooth(38, 46, slopeDeg)) * smooth(4, 9, dW));
    if (excluded(x, z)) return 0;
    return s * (1 + 2.2 * tub);   // Tubbs Hill: dense conifer forest
  }
  function buildTrees() {
    const rand = mulberry32(0xcda1);
    const CELL = 18, NC = Math.round((2 * TREE_RADIUS) / CELL);
    const wts = new Float32Array(NC * NC);
    let W = 0;
    for (let j = 0; j < NC; j++) for (let i = 0; i < NC; i++) {
      const x = TREE_C.x - TREE_RADIUS + (i + 0.5) * CELL, z = TREE_C.z - TREE_RADIUS + (j + 0.5) * CELL;
      if (Math.hypot(x - TREE_C.x, z - TREE_C.z) > TREE_RADIUS) continue;
      const s = treeWeight(x, z); if (s <= 0) continue;
      const r = courseDist(x, z);
      if (r > TREE_SHORE_RADIUS) continue;                                                    // place() rejects beyond this anyway
      const distW = r < TREE_NEAR ? 1 : Math.pow(TREE_NEAR / r, Q.treeFall);                 // individual trees matter up close
      wts[j * NC + i] = s * distW; W += s * distW;
    }
    const target = Math.round(Q.trees * TREE_K), cap = 5;   // pass 3: 4 → 5 per 18 m cell
    const sets = [0, 1, 2, 3, 4].map(() => []).concat([0, 1, 2, 3, 4].map(() => []));   // fir v0..4, ponderosa v0..4 (3, 4: hero)
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    // place(): one tree at world (x, z); hFix > 0 = measured lidar height (m), else the random height range.
    const place = (x, z, hFix) => {
      if (waterLocal(x, z) || sampleD(x, z) < 5 || sdfLocal(x, z) > -5 || excluded(x, z)) return;
      const cd = courseDist(x, z);
      if (cd > TREE_SHORE_RADIUS) return;
      const shoreScale = cd > TREE_SHORE_RADIUS - TREE_SHORE_TAPER ? 1 - (cd - (TREE_SHORE_RADIUS - TREE_SHORE_TAPER)) / TREE_SHORE_TAPER : 1;
      const y = meshHeightAt(x, z);
      if (y < 0.4) return;
      // ~55 % ponderosa overall, more on the open sunny slopes, firs in the dense/shaded stands; Tubbs Hill's
      // north-facing forest is mostly Douglas fir (dark, dense)
      const gx = x / S, gz = z / S, tubT = tubbsMask(gx, gz);
      const pond = rand() < clamp(0.57 + 0.3 * fbm(x / 300 + 3, z / 300 - 2, 2) - 0.35 * tubT, 0.15, 0.9);
      const near = cd < Q.treeNear;
      const inTown = Math.max(cityMask(gx, gz, sampleH(x, z) / S), nicMask(gx, gz)) > 0.5;
      let variant = near ? (inTown && rand() < 0.7 ? 2 : 1 + (rand() < 0.5 ? 0 : 1)) : 0;
      if (cd < Q.treeHero) variant = 3 + (hash2(Math.floor(x * 7.1), Math.floor(z * 6.3)) < 0.5 ? 0 : 1);   // no rand(): the layout stays
      // varied heights (real size): young trees to old emergents
      const hT = hFix > 0 ? hFix * LOOK.forest.tall : (pond ? 16 + 26 * Math.pow(rand(), 0.8) : 13 + 25 * Math.pow(rand(), 0.85)) * LOOK.forest.tall;   // look 14: taller
      const wid = (pond ? 1.0 : 1.05) * LOOK.forest.slim * (0.85 + 0.3 * rand()) * (inTown ? 1.3 : 1) * (1 + 0.25 * tubT) * Q.treeWide;   // open-grown town trees: wider crowns
      e.set((rand() - 0.5) * 2 * LOOK.forest.leanJitter, rand() * Math.PI * 2, (rand() - 0.5) * 2 * LOOK.forest.leanJitter, 'YXZ');   // look pass 08: ±leanJitter
      q.setFromEuler(e);
      // ±scaleJitter from position hash; wider range (0.75x–1.35x) for near shoreline trees
      const jitterCo = cd < Q.treeNear ? 0.35 : LOOK.forest.scaleJitter;
      const jS0 = 1 + jitterCo * (2 * hash2(Math.floor(x * 3.7) + 11, Math.floor(z * 2.9) - 7) - 1);
      const jS = hFix > 0 ? 1 : clamp(jS0, 13 / hT, 42 / hT);   // lidar trees keep their measured height
      p.set(x, y - TREE_SINK, z); sc.set(hT * jS * wid * (0.9 + 0.2 * rand()) * shoreScale, hT * jS * shoreScale, hT * jS * wid * (0.9 + 0.2 * rand()) * shoreScale);
      m4.compose(p, q, sc);
      // colour jitter: brightness, olive vs blue-green (subtle); darker on Tubbs Hill
      const c = conferTint(rand, (0.82 + 0.3 * rand()) * (1 - 0.12 * tubT));   // pass 3: richer range of greens
      { const hu = LOOK.forest.hues, h = hu[Math.floor(hash2(Math.floor(x * 5.3) - 3, Math.floor(z * 4.1) + 9) * hu.length) % hu.length]; c.r *= h[0]; c.g *= h[1]; c.b *= h[2]; }   // look pass 08
      const cast = !!Q.treeCast && (variant >= 3 || (variant > 0 && cd < Q.treeShadow));
      sets[(pond ? 5 : 0) + variant].push({ m: m4.clone(), c, x, z, cast });
    };
    const lt = lidarTrees, la = lt && lt.affine, lb = lt && lt.bounds;
    const lcover = (x, z) => { if (!lt) return false; const gx = x / S, gz = z / S;
      const E = la.a * gx + la.b * gz + la.tx, N = la.c * gx + la.d * gz + la.ty;
      return E > lb[0] + 25 && E < lb[2] - 25 && N > lb[1] + 25 && N < lb[3] - 25; };   // inside the lidar tile (shrunk 25 m)
    for (let k = 0; k < NC * NC && W > 0; k++) {
      if (wts[k] <= 0) continue;
      const ex = (target * wts[k]) / W;
      let cnt = Math.floor(ex) + (rand() < ex - Math.floor(ex) ? 1 : 0);
      cnt = Math.min(cnt, cap);
      const ci = k % NC, cj = (k / NC) | 0;
      if (lt && lcover(TREE_C.x - TREE_RADIUS + (ci + 0.5) * CELL, TREE_C.z - TREE_RADIUS + (cj + 0.5) * CELL)) continue;   // planted from lidar below
      for (let t = 0; t < cnt; t++) place(TREE_C.x - TREE_RADIUS + (ci + rand()) * CELL, TREE_C.z - TREE_RADIUS + (cj + rand()) * CELL, 0);
    }
    if (lt) {   // lidar forest: one tree per measured canopy peak, real height
      const T = lt.trees, nT = T.length / 3, minH = Q.treeLite ? 9 : 4, step = nT > Q.lidarTrees ? nT / Q.lidarTrees : 1;
      let placed = 0;
      for (let f = 0; f < nT; f += step) {
        const i = Math.floor(f) * 3, x = T[i] * S, z = T[i + 1] * S, h = T[i + 2];
        if (h < minH || Math.hypot(x - TREE_C.x, z - TREE_C.z) > TREE_RADIUS || courseDist(x, z) > TREE_SHORE_RADIUS) continue;
        place(x, z, h); placed++;
      }
      stats.lidarTrees = placed;
    }
    // split each variant into culling tiles: a quadtree over the tree square, splitting while a node holds more
    // than Q.treeLeaf trees and is larger than TREE_TILE; children under TREE_TILE_MIN trees stay pooled in the parent
    const tiles = (items, x0, z0, size, out, cast) => {
      if (items.length <= Q.treeLeaf || size <= TREE_TILE * 1.01) { out.push({ items, cast }); return; }
      const h = size / 2, q4 = [[], [], [], []], rest = [];
      for (const it of items) q4[(it.x >= x0 + h ? 1 : 0) + (it.z >= z0 + h ? 2 : 0)].push(it);
      q4.forEach((q, k) => { if (q.length < Math.max(TREE_TILE_MIN, Q.treeLeaf / 6)) rest.push(...q); else tiles(q, x0 + (k & 1) * h, z0 + (k >> 1) * h, h, out, cast); });
      if (rest.length) out.push({ items: rest, cast });
    };
    for (let s = 0; s < 10; s++) {
      if (!sets[s].length) continue;
      const pond = s >= 5, variant = s % 5, hero = variant >= 3;
      const geo = treeGeometry(pond ? 'ponderosa' : 'fir', variant, !!Q.treeLite);   // 'low': the old near counts
      disposables.push(geo);
      // shadow policy (shadows.js): on 'high' the trees within Q.treeShadow of the corridor (all hero trees) get tiles of
      // their own that cast + receive the shoreline cascade (named .s<k>); the rest (.t<k>) and everything on 'low' neither
      const parts = [];
      for (const cast of [false, true]) {
        const its = sets[s].filter((it) => it.cast === cast);
        if (its.length) tiles(its, TREE_C.x - TREE_RADIUS, TREE_C.z - TREE_RADIUS, 2 * TREE_RADIUS, parts, cast);
      }
      parts.forEach(({ items, cast }, k) => {
        const im = new THREE.InstancedMesh(geo, treeMat, items.length);
        im.name = `terrain.trees.${pond ? 'ponderosa' : 'fir'}${variant}.${cast ? 's' : 't'}${k}`;
        im.userData.trees = true;
        if (!cast) im.userData.noReflect = true;
        if (variant === 0) { im.userData.farOnly = true; im.userData.noReflect = true; }
        im.frustumCulled = true;   // tiles off screen drop out
        im.castShadow = im.receiveShadow = cast;
        im.matrixAutoUpdate = false; im.updateMatrix();
        treeSets.push({ mesh: im, items, pond });
        group.add(im);
        stats.meshes++;
      });
    }
    stats.treeTiles = treeSets.length;
    writeTrees();
  }
  // ---- far tree line ('high'): the distant ridges are too far for single trees (and the canopy shading in FS_DETAIL
  // cannot change a silhouette), so a sparse row of tree clumps is planted along every ridge crest that forms a
  // skyline or a ridge-over-ridge edge seen from the course corridor: rays from two eye points, 0.2° apart, record
  // each local maximum of the elevation angle that rises above everything nearer (curvature drop included).
  // Forested crests only (surfaceColor's forest cover), ≥ 2.2 km out; the clumps sit on the drawn (triangulated)
  // surface and fade into the day haze with the terrain (same patched material as the trees). Far pass only.
  function drawnHeight(x, z) { // exactly the triangulated grid surface (buildGrid's diagonal choice)
    for (const g of levels) {
      if (Math.abs(x) > g.half || Math.abs(z) > g.half) continue;
      const m = meshY[g.name], sp = (2 * g.half) / m.segs, n = m.segs + 1;
      const fx = clamp((x + g.half) / sp, 0, m.segs - 1e-4), fz = clamp((z + g.half) / sp, 0, m.segs - 1e-4);
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, Y = m.Y, a = iz * n + ix;
      const Ya = Y[a], Yb = Y[a + 1], Yc = Y[a + n], Yd = Y[a + n + 1];
      if (Math.abs(Ya - Yd) < Math.abs(Yb - Yc)) return tz >= tx ? Ya + (Yd - Yc) * tx + (Yc - Ya) * tz : Ya + (Yb - Ya) * tx + (Yd - Yb) * tz;
      return tx + tz <= 1 ? Ya + (Yb - Ya) * tx + (Yc - Ya) * tz : Yd + (Yc - Yd) * (1 - tx) + (Yb - Yd) * (1 - tz);
    }
    return 0;
  }
  const RIDGE_EYES = IS_CDA ? [{ x: 150, z: -110 }, { x: 1000, z: -130 }] : [{ x: -400, z: 0 }, { x: 400, z: 0 }], RIDGE_C = ACROSS_C, RIDGE_SECTORS = 6;
  function buildRidgeForest() {
    if (!(Q.ridgeTrees > 0)) return;
    const rand = mulberry32(0x7e11), pts = new Map(), eyeY = 3, R0 = 2200, Rmax = levels[levels.length - 1].half * 0.97;
    const forest = (x, z, h, sp) => {
      const sx = (sampleH(x + sp, z) - sampleH(x - sp, z)) / (2 * sp), sz = (sampleH(x, z + sp) - sampleH(x, z - sp)) / (2 * sp);
      return surfaceColor(x / S, z / S, h / S, Math.atan(Math.hypot(sx, sz)) * 57.2958, sampleD(x, z) / S, h)[1];
    };
    for (const E of RIDGE_EYES) for (let k = 0, NR = 1800; k < NR; k++) {
      const a = (k / NR) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      // a crest counts only if it hides the ground behind it for a while (a real ridge-over-ridge or skyline edge,
      // not a bump on a slope that faces the course)
      let r = 30, maxT = -1e9, prevT = -1e9, prevR = 0, rising = false, crest = 0;
      const accept = (cr, until) => {
        if (until - cr < Math.max(150, 0.06 * cr)) return;
        const px = E.x + ca * cr, pz = E.z + sa * cr, spc = cr * 0.0035 * 1.1;   // ≈ the ray spacing there
        const c = Math.max(12, spc * 0.7), key = Math.round(px / c) + ',' + Math.round(pz / c) + ',' + Math.round(Math.log2(c));
        if (pts.has(key)) return;
        const ph = Math.max(sampleH(px, pz), 0);
        if (ph > 25 && !waterLocal(px, pz) && forest(px, pz, ph, Math.max(20, spc)) > 0.45) pts.set(key, { x: px, z: pz, a, spc });
      };
      while (r < Rmax) {
        const x = E.x + ca * r, z = E.z + sa * r, h = Math.max(sampleH(x, z), 0);
        const t = (h - curvatureDropCPU(r) - eyeY) / r;
        if (t > maxT) { if (crest) accept(crest, r); crest = 0; }
        else if (rising && t < prevT && prevR > R0) crest = prevR;   // the previous sample was a visible crest
        rising = t > maxT;
        if (t > maxT) maxT = t;
        prevT = t; prevR = r;
        r += Math.max(4, r * 0.004);
      }
      if (crest) accept(crest, 1e9);   // the skyline itself
    }
    let list = [...pts.values()];
    // sunset pass: hillside fill — dense pine silhouettes on the forested far slopes the eyes actually see (the
    // far shore across the lake), behind the crest lines; they fade into the fog. Crests keep priority.
    const fill = new Map();
    for (const E of RIDGE_EYES) for (let k = 0, NR = 1800; k < NR; k++) {
      const a = ((k + 0.5) / NR) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      let r = R0, maxT = -1e9;
      for (let rr = 30; rr < R0; rr += Math.max(4, rr * 0.004)) {   // horizon so far, up to R0
        const t = (Math.max(sampleH(E.x + ca * rr, E.z + sa * rr), 0) - curvatureDropCPU(rr) - eyeY) / rr; if (t > maxT) maxT = t;
      }
      while (r < Rmax) {
        const px = E.x + ca * r, pz = E.z + sa * r, h = Math.max(sampleH(px, pz), 0);
        const t = (h - curvatureDropCPU(r) - eyeY) / r;
        if (t > maxT) {   // visible ground
          maxT = t;
          const spc = r * 0.0035 * 1.1, c = Math.max(16, spc * 0.9);
          const key = Math.round(px / c) + ',' + Math.round(pz / c) + ',' + Math.round(Math.log2(c));
          if (!fill.has(key) && h > 25 && Math.hypot(px - RIDGE_C.x, pz - RIDGE_C.z) > 1900 && !waterLocal(px, pz) && forest(px, pz, h, Math.max(20, spc)) > 0.5) fill.set(key, { x: px, z: pz, a, spc, fill: true });
        }
        r += Math.max(4, r * 0.004);
      }
    }
    // pass 2: the undeveloped hills and ridgelines across the lake (east round to south of the course: the centre-right
    // background from the chase camera) get a denser fill: finer cells, a lower forest threshold, from 1.9 km out (the far pass)
    const dense = new Map(), ACROSS = [-20 * Math.PI / 180, 115 * Math.PI / 180];
    for (const E of RIDGE_EYES) for (let k = 0, NR = 3800; k < NR; k++) {   // pass 3: 2600 → 3800 rays
      const a = ((k + 0.25) / NR) * Math.PI * 2 - Math.PI, ca = Math.cos(a), sa = Math.sin(a);
      let r = 900, maxT = -1e9;
      for (let rr = 30; rr < r; rr += Math.max(4, rr * 0.004)) {
        const t = (Math.max(sampleH(E.x + ca * rr, E.z + sa * rr), 0) - curvatureDropCPU(rr) - eyeY) / rr; if (t > maxT) maxT = t;
      }
      while (r < Rmax) {
        const px = E.x + ca * r, pz = E.z + sa * r, h = Math.max(sampleH(px, pz), 0);
        const t = (h - curvatureDropCPU(r) - eyeY) / r;
        r += Math.max(4, r * 0.003);
        if (t <= maxT) continue;
        maxT = t;
        const az = Math.atan2(pz - RIDGE_C.z, px - RIDGE_C.x);
        if (az < ACROSS[0] || az > ACROSS[1] || Math.hypot(px - RIDGE_C.x, pz - RIDGE_C.z) < 1900) continue;
        const spc = r * 0.0026, c = Math.max(8, spc * 0.42);   // pass 3: finer cells (0.6 → 0.42), forest threshold 0.38 → 0.22
        const key = Math.round(px / c) + ',' + Math.round(pz / c) + ',' + Math.round(Math.log2(c));
        if (!dense.has(key) && !fill.has(key) && h > 12 && !waterLocal(px, pz) && forest(px, pz, h, Math.max(20, spc)) > 0.22) dense.set(key, { x: px, z: pz, a, spc: Math.max(spc, 9), fill: true });
      }
    }
    if (list.length > Q.ridgeTrees) { // thin evenly (deterministic) to the budget
      const keep = Q.ridgeTrees / list.length; list = list.filter(() => rand() < keep);
    }
    let fl = [...fill.values()].concat([...dense.values()]);
    const room = Q.ridgeTrees - list.length;
    if (fl.length > room) { const keep = room / fl.length; fl = fl.filter(() => rand() < keep).slice(0, Math.max(0, room)); }
    list = list.concat(fl);
    if (TREE_K < 1) list = list.filter(() => rand() < TREE_K);   // areas.js trees
    const geo = makeRidgeClumpGeometry(); disposables.push(geo);
    const secs = Array.from({ length: RIDGE_SECTORS }, () => []);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), Yax = new THREE.Vector3(0, 1, 0);
    for (const it of list) {
      const y = drawnHeight(it.x, it.z);
      q.setFromAxisAngle(Yax, Math.atan2(-Math.cos(it.a), -Math.sin(it.a)) + (rand() - 0.5) * 0.3);   // local x across the line of sight
      p.set(it.x, y - 1.5, it.z); sc.set(it.spc * (1.1 + 0.3 * rand()), (it.fill ? 12 : 15) + 12 * rand(), it.spc * (0.5 + 0.3 * rand()));
      m4.compose(p, q, sc);
      const c = conferTint(rand, 0.8 + 0.35 * rand());   // pass 3: spruce / pine / sage / cedar-olive
      let s = Math.floor(((Math.atan2(it.z - RIDGE_C.z, it.x - RIDGE_C.x) / (Math.PI * 2)) + 1) * RIDGE_SECTORS) % RIDGE_SECTORS;
      secs[s].push({ m: m4.clone(), c });
    }
    secs.forEach((items, k) => {
      if (!items.length) return;
      const im = new THREE.InstancedMesh(geo, treeMat, items.length);
      im.name = `terrain.ridgeTrees.s${k}`; im.userData.ridgeTrees = true;
      im.userData.farOnly = true; im.userData.noReflect = true;
      items.forEach((it, i) => { im.setMatrixAt(i, it.m); im.setColorAt(i, it.c); });
      im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere(); im.boundingSphere.radius += 60;   // + the curvature drop / clump size
      im.frustumCulled = true; im.castShadow = im.receiveShadow = false;
      im.layers.set(1);                                  // ≥ 2.2 km out: far pass only
      im.matrixAutoUpdate = false; im.updateMatrix();
      ridgeMeshes.push(im); group.add(im);
      stats.meshes++; stats.triangles += (geo.attributes.position.count / 3) * items.length;
    });
    stats.ridgeTrees = list.length;
  }
  function writeTrees() { // (re)write instance buffers, skipping excluded trees; keeps stats exact
    let nT = 0, tris = 0; stats.treeSpecies.ponderosa = 0; stats.treeSpecies.fir = 0;
    for (const ts of treeSets) {
      const im = ts.mesh; let n = 0;
      for (const it of ts.items) {
        if (exclusions.length && excluded(it.x, it.z)) continue;
        im.setMatrixAt(n, it.m); im.setColorAt(n, it.c); n++;
      }
      im.count = n; im.visible = n > 0;
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      if (n) { im.computeBoundingSphere(); im.boundingSphere.radius += TREE_PAD; }
      nT += n; tris += (im.geometry.attributes.position.count / 3) * n;
      stats.treeSpecies[ts.pond ? 'ponderosa' : 'fir'] += n;
    }
    stats.triangles += tris - (stats.treeTriangles || 0);
    stats.treeTriangles = tris; stats.trees = nT;
  }

  // ---- optional old resort tower (landmarks.js draws the resort now) -----------------------------
  function buildResort() {
    const RESORT = { x: RESORT_GEO.x * S, z: RESORT_GEO.z * S };
    const rand = mulberry32(0x7e50);
    const tex = makeFacadeTextures(rand);
    disposables.push(tex.map, tex.emissiveMap);
    const facade = patchMaterial(new THREE.MeshStandardMaterial({
      map: tex.map, emissiveMap: tex.emissiveMap, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 1.4,
      roughness: 0.75, metalness: 0.0,
    }), U, 'resort');
    const roofMat = patchMaterial(new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...lin(0xc98a55)), roughness: 0.7, metalness: 0 }), U, 'resort');
    resortMats = [facade, roofMat];
    const res = new THREE.Group();
    res.name = 'terrain.resort';
    const base = Math.min(meshHeightAt(RESORT.x, RESORT.z), 1.2) - 0.8;
    const parts = [
      { g: facadeBox(17, 55, 40, 0.0), x: 0, z: 0 },
      { g: facadeBox(30, 21, 26, 0.21), x: 8, z: -52 },
      { g: facadeBox(34, 14, 22, 0.53), x: 46, z: -40 },
    ];
    for (const pt of parts) {
      const m = new THREE.Mesh(pt.g, facade); m.position.set(RESORT.x + pt.x, base, RESORT.z + pt.z);
      res.add(m); disposables.push(pt.g);
    }
    const roofs = [
      { g: hipRoof(17, 40, 9, 0.8), x: 0, z: 0, y: 55 },
      { g: hipRoof(30, 26, 5, 0.6), x: 8, z: -52, y: 21 },
      { g: hipRoof(34, 22, 4, 0.6), x: 46, z: -40, y: 14 },
    ];
    for (const r of roofs) {
      const m = new THREE.Mesh(r.g, roofMat); m.position.set(RESORT.x + r.x, base + r.y, RESORT.z + r.z);
      res.add(m); disposables.push(r.g);
    }
    res.traverse((o) => {
      o.matrixAutoUpdate = false; o.updateMatrix(); o.frustumCulled = false;
      if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; stats.meshes++; stats.triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; }
    });
    group.add(res);
    return { x: RESORT.x, z: RESORT.z, top: base + 64.5 };
  }

  // ---- night lights (positions generated in geo metres, placed at world = geo × S; real size) ----
  function buildLights(resort) {
    const rand = mulberry32(0x11647);
    const P = [], Cl = [], Sz = [], Ph = [];
    const add = (x, y, z, c, s) => { P.push(x, y, z); Cl.push(...c); Sz.push(s); Ph.push(rand()); };
    const sodium = [1.0, 0.55, 0.2], led = [1.0, 0.86, 0.68], warm = [1.0, 0.62, 0.3], cool = [0.75, 0.85, 1.0];
    // city street grid (Coeur d'Alene's grid is N–S/E–W: rotate by the frame's 10°), geo metres
    const ex = [0.985, -0.174], ez = [-0.174, -0.985]; // east, north in frame coordinates
    const street = [];
    const toXZ = (u, v) => [u * ex[0] + v * ez[0], u * ex[1] + v * ez[1]];
    for (let v = -800; v <= 5200; v += 90) for (let u = -2000; u <= 5000; u += 45) street.push(toXZ(u + (rand() - 0.5) * 8, v)); // E–W streets
    for (let u = -2000; u <= 5000; u += 100) for (let v = -800; v <= 5200; v += 45) street.push(toXZ(u, v + (rand() - 0.5) * 8)); // N–S streets
    const pick = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const j = (rand() * (i + 1)) | 0; [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
    const budget = Q.lights;
    let nStreet = 0, nHome = 0;
    for (const [gx, gz] of pick(street)) {
      if (nStreet >= budget * 0.45) break;
      const x = gx * S, z = gz * S;
      if (waterLocal(x, z)) continue;
      const gh = sampleH(x, z) / S, gdW = sampleD(x, z) / S, cm = cityMask(gx, gz, gh);
      if (cm < 0.6 || gdW < 15 || beachMask(gx, gz, gh, gdW) > 0.2) continue;
      add(x, meshHeightAt(x, z) + 7 + rand() * 2, z, rand() < 0.55 ? sodium : led, 2.4 + rand());
      nStreet++;
    }
    // house/window lights: city and the hillside homes around it, dim and warm
    for (let tries = 0; tries < budget * 30 && nHome < budget * 0.45; tries++) {
      const gx = -3000 + rand() * 9000, gz = -5500 + rand() * 7000, x = gx * S, z = gz * S;
      if (waterLocal(x, z)) continue;
      const gh = sampleH(x, z) / S, gdW = sampleD(x, z) / S, cm = cityMask(gx, gz, gh);
      const hill = (1 - cm) * smooth(30, 60, gh) * (1 - smooth(260, 420, gh)) * box(gx, -2500, 5500, 600) * box(gz, -5500, 600, 400);
      const pr = cm * 0.9 + hill * 0.12;
      if (gdW < 12 || rand() > pr) continue;
      if (beachMask(gx, gz, gh, gdW) > 0.2) continue;
      add(x, meshHeightAt(x, z) + 3 + rand() * 3, z, rand() < 0.85 ? warm : cool, 1.2 + rand() * 0.8);
      nHome++;
    }
    // (the marina boardwalk and resort lights are drawn by landmarks.js)
    if (resort) add(resort.x, resort.top, resort.z, [1.0, 0.08, 0.05], 3.0); // red aviation light on the old tower
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(Cl, 3));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(Sz, 1));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(Ph, 1));
    disposables.push(geo);
    lightsMat = new THREE.ShaderMaterial({
      name: 'terrain_lights',
      uniforms: { uPxScale: { value: 900 }, uTime: { value: 0 }, uHazeDensity: U.uHazeDensity, uIntensity: { value: 1.6 } },
      vertexShader: LIGHT_VS, fragmentShader: LIGHT_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    lightsPoints = new THREE.Points(geo, lightsMat);
    lightsPoints.name = 'terrain.lights';
    lightsPoints.frustumCulled = false;
    lightsPoints.renderOrder = 5;
    lightsPoints.matrixAutoUpdate = false; lightsPoints.updateMatrix();
    const dbs = new THREE.Vector2();
    lightsPoints.onBeforeRender = (renderer, _s, cam) => { // pixels per metre at 1 m distance
      if (renderer && renderer.getDrawingBufferSize) renderer.getDrawingBufferSize(dbs);
      const hgt = dbs.y || 900;
      lightsMat.uniforms.uPxScale.value = hgt * 0.5 * (cam && cam.projectionMatrix ? cam.projectionMatrix.elements[5] : 2);
    };
    group.add(lightsPoints);
    stats.meshes++; stats.lights = P.length / 3;
    stats.lightBreakdown = { street: nStreet, homes: nHome, marina: 0, aviation: resort ? 1 : 0 };
  }

  // ---- materials, modes, atmosphere ------------------------------------------------------------
  function makeMaterials() {
    terrainMat = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, envMapIntensity: 0.5 }), U, 'ground');
    terrainMat.defines = { TERRAIN_DETAIL: '', TERRAIN_GROUND: '', ...(Q.groundLite ? { GROUND_LITE: '' } : {}) };
    treeMat = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 0.45 }), U, 'tree');
    patchConiferLight(treeMat);   // pass 4
    treeMat.shadowSide = THREE.DoubleSide;   // crowns are open shells: draw both faces into the shadow map
    disposables.push(terrainMat, treeMat);
  }
  // legacy haze defaults; densities here are per GEO (real) metre and converted (÷ S) to world metres
  const ATMO = {
    day: { haze: [0.5, 0.62, 0.78], sky: [0.3, 0.48, 0.82], density: 1 / 9000 },
    night: { haze: [0.012, 0.02, 0.042], sky: [0.004, 0.008, 0.02], density: 1 / 14000 },
  };
  function applyMode() {
    const night = mode === 'night';
    U.uLightScale.value = night ? (opts.nightLightScale ?? 0.07) : 1;   // ≈3–5 % of day on moonlit slopes
    // inscatter tint: day ridges a little darker and bluer than the horizon sky so the layers separate;
    // night ridges stay well below the sky (silhouettes)
    if (night) U.uHazeTint.value.set(0.45, 0.5, 0.6); else U.uHazeTint.value.set(0.74, 0.83, 0.97);
    const tintC = night ? new THREE.Color(0.8, 0.9, 1.05) : new THREE.Color(1, 1, 1);
    if (terrainMat) terrainMat.color.copy(tintC);
    if (treeMat) treeMat.color.copy(tintC);
    if (resortMats[0]) resortMats[0].emissiveIntensity = night ? 1.4 : 0;
    if (lightsPoints) lightsPoints.visible = night;
    if (!atmoSet) {
      const a = ATMO[mode];
      U.uHazeColor.value.setRGB(...a.haze); U.uSkyColor.value.setRGB(...a.sky); U.uHazeDensity.value = a.density / S;
    }
    // day + setFog → FogExp2 only (matches the water); otherwise the legacy height haze
    const useFog = !night && fog.density > 0;
    U.uFogDensity.value = useFog ? fog.density : 0;
    U.uDayHaze.value = useFog ? fog.haze * LOOK.haze.heightBoost : 0;   // look pass 08: denser at the waterline ...
    U.uHazeH.value = useFog ? LOOK.haze.heightFalloff : 1300 * S;        // ... thinning fast up the hills (night: legacy)
    U.uFogColor.value.copy(fog.color);
    U.uHazeAmt.value = useFog ? 0 : 1;
  }

  // ---- build -----------------------------------------------------------------------------------
  const tick = () => new Promise((r) => setTimeout(r, 0));
  let bakedShore = null;
  function applyBakedShore() {
    if (!bakedShore) return false;
    const { png, sdf } = bakedShore;
    if (png.w !== SF.res || png.h !== SF.res || sdf.length !== SF.res * SF.res) return false;
    sfData.set(png.rgba);
    for (let i = 0; i < sdf.length; i++) {
      sfSDF[i] = sdf[i] / 16.0;
      sfBeach[i] = sfData[i * 4 + 1] / 255;
    }
    sfTex.needsUpdate = true;
    shoreField.ready = true;
    return true;
  }
  function buildAll(images, yieldFn) {
    levels = LEVELS.map((lv) => decodeLevel(images[lv.name], lv));
    makeMaterials();
    const useBaked = applyBakedShore();
    const steps = [() => buildGrid(2), () => buildGrid(1), () => buildGrid(0),
      ...(useBaked ? [] : [() => buildShoreField()]),
      () => buildLakebed(),
      ...(useBaked ? [] : [() => buildBeachField()]),
      () => buildTrees(), () => buildRidgeForest(),
      () => buildLights(opts.resort ? buildResort() : null)];
    if (!yieldFn) { steps.forEach((f) => f()); return true; }
    return (async () => { for (const f of steps) { if (disposed) return false; await yieldFn(); f(); } return true; })();
  }
  function finish(ok) { built = ok && !disposed; applyMode(); updateMatrices(); return built; }

  async function loadImage(file) {
    const url = new URL('./assets/' + file, import.meta.url);
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height)
      : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const id = ctx.getImageData(0, 0, bmp.width, bmp.height);
    if (bmp.close) bmp.close();
    return { w: id.width, h: id.height, rgba: id.data };
  }

  async function loadBakedShore() {
    if (!IS_CDA) return null;   // baked for the CdA frame only
    try {
      const [png, binResp] = await Promise.all([
        fetch(new URL('./assets/baked/shore-field.png', import.meta.url)).then((r) => r.arrayBuffer()).then(decodePngRGBA),
        fetch(new URL('./assets/baked/shore-sdf.bin', import.meta.url)),
      ]);
      if (!binResp.ok) return null;
      const buf = await binResp.arrayBuffer();
      return { png, sdf: new Int16Array(buf) };
    } catch (e) { return null; }
  }

  function loadBakedOrtho() {
    if (!IS_CDA || typeof THREE.TextureLoader !== 'function') return;
    const loader = new THREE.TextureLoader();
    const maxAniso = Math.min(8, opts.renderer?.capabilities?.getMaxAnisotropy?.() || 4);
    const loadOne = (file) => new Promise((res) => {
      loader.load(new URL('./assets/' + file, import.meta.url).href, (tex) => {
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        disposables.push(tex);
        res(tex);
      }, undefined, () => res(null));
    });
    Promise.all([loadOne('baked/cda-near-albedo.jpg'), loadOne('baked/cda-mid-albedo.jpg')]).then(([nearT, midT]) => {
      if (disposed) return;
      if (nearT) U.uOrthoNear.value = nearT;
      if (midT) U.uOrthoMid.value = midT;
      if (nearT || midT) U.uOrthoOn.value = 1;
    });
  }

  // Lidar trees (optional): geo-metre positions + real heights from the CDA lidar. Missing file = procedural forest only.
  async function loadLidarTrees() {
    if (opts.lidarTrees === false || !IS_CDA) return null;
    try {
      const r = await fetch(new URL('./assets/cda-trees.json', import.meta.url));
      if (!r.ok) return null;
      const j = await r.json();
      return j && j.trees && j.trees.length >= 3 && j.affine && j.bounds ? j : null;
    } catch (e) { return null; }
  }

  let ready;
  applyMode();
  if (opts.data) {
    let ok = false;
    lidarTrees = opts.lidarTrees && opts.lidarTrees.trees ? opts.lidarTrees : null;
    try { ok = buildAll(opts.data, null); } catch (e) { console.warn('terrain: build failed', e); }
    ready = Promise.resolve(finish(ok));
  } else {
    const canLoad = typeof fetch === 'function' && typeof createImageBitmap === 'function'
      && (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined');
    ready = !canLoad ? Promise.resolve(false) : (async () => {
      try {
        const imgs = {};
        loadBakedOrtho();
        const [_, bs, lt] = await Promise.all([
          Promise.all(LEVELS.map(async (lv) => { imgs[lv.name] = await loadImage(lv.file); })),
          loadBakedShore(),
          loadLidarTrees(),
        ]);
        if (disposed) return false;
        bakedShore = bs;
        lidarTrees = lt;
        return finish(await buildAll(imgs, tick));
      } catch (e) { console.warn('terrain: could not load height data', e); return false; }
    })();
  }

  // ---- per frame ---------------------------------------------------------------------------------
  function updateMatrices() {
    group.position.set(shift.x, 0, shift.z);
    group.updateMatrix();
    lastShift.set(shift.x, shift.z);
    shoreField.originX = SF.cx + shift.x; shoreField.originZ = SF.cz + shift.z;
    shoreField.uniforms.uShoreOrigin.value.set(shoreField.originX, shoreField.originZ);
  }
  // boat − closest point of the shore-field square less a margin (zero inside): 'coverage' slide mode
  function coverageExcess(px, pz, out) {
    const h = SF.size / 2 - 200;
    return out.set(px - clamp(px, SF.cx - h, SF.cx + h), 0, pz - clamp(pz, SF.cz - h, SF.cz + h));
  }
  // boat − closest point of the capsule (zero inside)
  function capsuleExcess(px, pz, out) {
    const b = bounds, abx = b.bx - b.ax, abz = b.bz - b.az, L2 = abx * abx + abz * abz;
    const t = L2 > 0 ? clamp(((px - b.ax) * abx + (pz - b.az) * abz) / L2, 0, 1) : 0;
    const dx = px - (b.ax + abx * t), dz = pz - (b.az + abz * t), d = Math.hypot(dx, dz);
    const k = d > b.r ? (d - b.r) / d : 0;
    return out.set(dx * k, 0, dz * k);
  }
  // Shore guard: the capsule may reach inland (the course corridor hugs the shore), so independently of it the
  // scenery is slid just enough that the boat never comes closer than GUARD m to the shore. Stateful offset
  // `guard` (world m): pushed along the distance-field gradient when the boat would be inside GUARD (a few
  // projection steps, exact to ~0.05 m), and relaxed back toward 0 at RELAX m/s only while that keeps the
  // boat ≥ GUARD + HYST off — so the boat slides along the shore at exactly GUARD m with no jitter, sails
  // away freely, and can never be trapped (only motion toward land is ever cancelled).
  const shoreGuard = { distance: opts.shoreGuard ?? 15, relax: 1.0, hysteresis: 1.5, offset: new THREE.Vector2(), active: false };
  const capS = new THREE.Vector3(), lastBoat = new THREE.Vector2(NaN, NaN);
  // setSlide(false): the scenery never slides (shift 0) — the Auto loop sails the real, fixed shoreline and
  // steers clear of it itself. setSlide(true) (Manual, the default) brings the capsule + shore guard back,
  // starting afresh from the boat's current position.
  // o (optional, sticky): { guard: m (shore-guard distance; Manual uses 8 = last resort only),
  //   coverage: true → no capsule; slide only if the boat would leave the terrain's shore-field coverage }
  let slideOn = opts.slide !== false, slideCoverage = false;
  function setSlide(enabled, o = {}) {
    if (Number.isFinite(o.guard) && o.guard >= 0) shoreGuard.distance = o.guard;
    if (o.coverage !== undefined) slideCoverage = !!o.coverage;
    if ((enabled !== false) === slideOn) return slideOn;
    slideOn = enabled !== false;
    shoreGuard.offset.set(0, 0); shoreGuard.active = false; capS.set(0, 0, 0); lastBoat.set(NaN, NaN);
    if (!slideOn) shift.set(0, 0, 0);
    return slideOn;
  }
  function sdfGrad(x, z, out) { // unit gradient of the signed distance (points toward open water)
    const h = 3;
    let gx = sdfLocal(x + h, z) - sdfLocal(x - h, z), gz = sdfLocal(x, z + h) - sdfLocal(x, z - h);
    let l = Math.hypot(gx, gz);
    if (l < 1e-6) { const h2 = 12; gx = sdfLocal(x + h2, z) - sdfLocal(x - h2, z); gz = sdfLocal(x, z + h2) - sdfLocal(x, z - h2); l = Math.hypot(gx, gz); }
    return l < 1e-6 ? out.set(0, 1) : out.set(gx / l, gz / l);   // degenerate: push toward +z (the lake)
  }
  const gN = new THREE.Vector2();
  function guardShore(bx, bz, dt) {
    const G = shoreGuard.distance, g = shoreGuard.offset;
    shoreGuard.active = false;
    if (!(G > 0) || !built) { g.set(0, 0); return; }
    // a teleport (course reset, preset) starts afresh
    if (Number.isFinite(lastBoat.x) && Math.hypot(bx - lastBoat.x, bz - lastBoat.y) > 60) g.set(0, 0);
    lastBoat.set(bx, bz);
    const lx = () => bx - capS.x - g.x, lz = () => bz - capS.z - g.y;
    let d = sdfLocal(lx(), lz());
    if (d < G) {
      for (let it = 0; it < 8 && d < G - 0.02; it++) {
        sdfGrad(lx(), lz(), gN);
        const step = Math.min(G - d + 0.01, 400);
        g.x -= gN.x * step; g.y -= gN.y * step;        // local point moves +gradient (toward water)
        d = sdfLocal(lx(), lz());
      }
      shoreGuard.active = true;
    } else if (g.x !== 0 || g.y !== 0) {
      const L = Math.hypot(g.x, g.y), k = Math.max(0, L - shoreGuard.relax * Math.max(dt || 0, 0)) / L;
      const ox = g.x, oz = g.y;
      g.set(g.x * k, g.y * k);
      if (sdfLocal(lx(), lz()) < G + shoreGuard.hysteresis) g.set(ox, oz);   // relaxing would bring the shore back in: hold
    }
  }
  function update(camera, boatPos, dt = 0) {
    time += dt || 0;
    if (lightsMat) lightsMat.uniforms.uTime.value = time;
    if (boatPos && slideOn) {
      if (slideCoverage) coverageExcess(boatPos.x, boatPos.z, capS); else capsuleExcess(boatPos.x, boatPos.z, capS);
      guardShore(boatPos.x, boatPos.z, dt);
      shift.set(capS.x + shoreGuard.offset.x, 0, capS.z + shoreGuard.offset.y);
    } else if (!slideOn && (shift.x !== 0 || shift.z !== 0)) shift.set(0, 0, 0);
    if (shift.x !== lastShift.x || shift.z !== lastShift.y) updateMatrices();
    // the mid ring starts at the near grid's edge: leave it out of the near pass (layer 0) unless the camera is
    // within the near pass's reach of that edge. app.js enables layer 1 on the group once, at load.
    if (midMesh && camera && camera.position) {
      const lx = camera.position.x - shift.x, lz = camera.position.z - shift.z;
      const edge = levels[0].half - Math.max(Math.abs(lx), Math.abs(lz));
      const want = edge > NEAR_PASS_FAR + 60 ? 2 : 3;
      if (midMesh.layers.mask !== want) midMesh.layers.mask = want;
    }
  }
  function setBounds(b) {
    if (!b) b = DEFAULT_BOUNDS;
    const nb = { ax: +b.ax, az: +b.az, bx: Number.isFinite(+b.bx) ? +b.bx : +b.ax, bz: Number.isFinite(+b.bz) ? +b.bz : +b.az, r: Math.max(+b.r || 0, 0) };
    if (![nb.ax, nb.az, nb.bx, nb.bz, nb.r].every(Number.isFinite)) return;
    bounds = nb;
    const d = discOf(bounds); disc.center.copy(d.center); disc.radius = d.radius;
  }
  // day aerial perspective: three's FogExp2 (color, density per world m) × a height-dependent haze
  // (o.haze per world m, default DAY_HAZE; 0 = pure FogExp2), mixed toward the same fog colour
  function setFog(color, density, o = {}) {
    if (Number.isFinite(o.haze)) fog.haze = Math.max(o.haze, 0);
    if (color && color.isColor) fog.color.copy(color);
    else if (Array.isArray(color)) fog.color.setRGB(color[0], color[1], color[2]);
    fog.density = Number.isFinite(density) && density > 0 ? density : 0;
    applyMode();
  }

  // ---- public queries (world coordinates) ------------------------------------------------------
  function heightAt(x, z) { return built ? sampleH(x - shift.x, z - shift.z) : 0; }
  function isWater(x, z) { return built ? waterLocal(x - shift.x, z - shift.z) : true; }
  function distanceToShore(x, z) { return built ? sdfLocal(x - shift.x, z - shift.z) : 1e4; }
  // beach mask 0..1 (= shore field G, bilinear): on water 1 where the nearest shore is a sandy beach (NIC,
  // City Park, City Beach), 0 off rocky / built shores; on land the sand cover. 0 outside the field.
  function beachAt(x, z) {
    if (!built) return 0;
    const fx = (x - shift.x - SF.cx) / sfTexel + SF.res / 2 - 0.5, fz = (z - shift.z - SF.cz) / sfTexel + SF.res / 2 - 0.5;
    if (!(fx >= 0 && fz >= 0 && fx < SF.res - 1 && fz < SF.res - 1)) return 0;
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * SF.res + ix, A = sfBeach;
    return (A[i] * (1 - tx) + A[i + 1] * tx) * (1 - tz) + (A[i + SF.res] * (1 - tx) + A[i + SF.res + 1] * tx) * tz;
  }
  // give another MeshStandardMaterial (e.g. landmarks.js's beach/berm overlay) the same ground layers as the
  // terrain (wet/dry sand, pebbles, berm grass, wet stone), driven by its world position and the shore field;
  // composes with an existing onBeforeCompile. Its vertex colour is the base inland / far away.
  function patchGround(mat) {
    if (!mat || !mat.isMeshStandardMaterial) return mat;
    const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
    mat.onBeforeCompile = (sh, r) => {
      if (typeof prev === 'function') prev.call(mat, sh, r);
      for (const k of GROUND_UNIFORMS) sh.uniforms[k] = U[k];
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTerWorld;\nvarying float vTerH;\nvarying float vTerSlope;\n')
        .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 terGW = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\n terGW = instanceMatrix * terGW;\n#endif\n terGW = modelMatrix * terGW; vTerWorld = terGW.xyz; vTerH = terGW.y; vTerSlope = 1.0 - clamp( normalize( mat3( modelMatrix ) * objectNormal ).y, 0.0, 1.0 ); }\n');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + FS_DECL)
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + FS_GROUND)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FS_GROUND_ROUGH)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FS_GROUND_NORMAL)
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + FS_GROUND_SPEC);
    };
    mat.customProgramCacheKey = () => prevKey() + '|cda-ground';
    mat.defines = { ...(mat.defines || {}), TERRAIN_GROUND: '', ...(Q.groundLite ? { GROUND_LITE: '' } : {}) };
    mat.needsUpdate = true;
    return mat;
  }
  function setMode(m) { mode = m === 'day' ? 'day' : 'night'; applyMode(); }
  // legacy aerial haze (night, or day without setFog); hazeDensity is per GEO (real) metre, as before
  function setAtmosphere(a = {}) {
    atmoSet = true;
    if (a.hazeColor) U.uHazeColor.value.copy(a.hazeColor);
    if (a.skyColor) U.uSkyColor.value.copy(a.skyColor);
    if (Number.isFinite(a.hazeDensity)) U.uHazeDensity.value = a.hazeDensity / S;
  }
  // landmarks: keep trees out of footprints, [{ x, z, r }] in world metres (unshifted / at shift 0)
  function clearTrees(zones = []) {
    for (const z of zones) if (z && [z.x, z.z, z.r].every(Number.isFinite)) exclusions.push({ x: z.x, z: z.z, r: z.r });
    if (treeSets.length) writeTrees();
  }
  function dispose() {
    disposed = true;
    if (group.parent) group.parent.remove(group);
    for (const d of disposables) d.dispose && d.dispose();
    for (const m of resortMats) m.dispose();
    if (lightsMat) lightsMat.dispose();
    group.clear();
  }

  return {
    group, ready, heightAt, isWater, distanceToShore, beachAt, patchGround, shoreField, setBounds, setFog, setMode, setAtmosphere,
    clearTrees, update, shift, stats, dispose, disc, shoreGuard, setSlide, get slide() { return slideOn; },
    get bounds() { return { ...bounds }; },
    points: { nicBeach: { ...POINTS.nicBeach }, cityPark: { ...POINTS.cityPark }, cityParkLawn: { ...P_CITYPARK_LAWN }, resortTower: { ...POINTS.resortTower },
      resort: { ...P_RESORT }, tubbs: { ...P_TUBBS }, tubbsFoot: { ...P_TUBBS_FOOT } },
    // test/debug helpers (local, unshifted frame)
    _debug: {
      meshHeightAt: (x, z) => (built ? meshHeightAt(x, z) : 0), materials: () => [terrainMat, treeMat, ...resortMats, lightsMat].filter(Boolean), uniforms: U, treeLight: TREE_LIGHT,
      treeMeshes: () => treeSets.map((t) => t.mesh), ridgeMeshes: () => ridgeMeshes.slice(), treeGeometry, drawnHeight: (x, z) => (built ? drawnHeight(x, z) : 0), sdf: sfSDF, treeWeight: (x, z) => (built ? treeWeight(x, z) : 0),
      surface: (x, z, e = 20) => { // colour/detail as the grids compute it (local frame)
        const h = sampleH(x, z), sx = (sampleH(x + e, z) - sampleH(x - e, z)) / (2 * e), sz = (sampleH(x, z + e) - sampleH(x, z - e)) / (2 * e);
        const slope = Math.atan(Math.hypot(sx, sz)) * 57.2958;
        return { h, slope, out: surfaceColor(x / S, z / S, Math.max(h, 0) / S, slope, sampleD(x, z) / S, sampleE(x, z)) };
      },
    },
  };
}
