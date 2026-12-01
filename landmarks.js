// landmarks.js — shoreline landmarks for the Lake Coeur d'Alene scene (NIC / Yap-Keehn-Um Beach, City Park,
// downtown, the Coeur d'Alene Resort with its Lake Tower, Park Tower, marina and floating boardwalk).
//
// createLandmarks(scene, { heightAt, isWater, distanceToShore, surfaceAt?, quality?, mode?, ready?, patchGround? })
//   → { group, update(camera, dt, mode), setMode('day'|'night'), setShift(x, z), points, refresh(), stats, dispose,
//       setContactShadow(direct 0..1),
//       obstacles, footprints, boardwalkPath, marinaPolygon, bridge {x,z,span,clearance,top}, hagadone {x,z,hx,hz,ang,top} }
// Pass 4: the Resort (stepped Lake Tower, Park Tower, plaza and lobby wings), the arched marina-entrance bridge
// and the Hagadone HQ are REAL size; roofs are metallic copper (own material), window/curtain glass is a
// low-roughness, high-metalness mirror via roughness/metalness maps, lit at night through emissive maps.
//
// Frames: world metres (see world.js). Anchors are given as lat/lon and converted with latLonToWorld, so they
// follow WORLD_SCALE with the terrain; buildings, docks, boats and trees keep their REAL size. The lat/lon
// anchors are where the DEM (assets/cda-*.png) has each feature: e.g. the resort sits on the DEM's resort
// spit, the marina in the bay between that spit and Tubbs Hill.
// Terrain-dependent placement uses only the functions passed in (heightAt / isWater / distanceToShore,
// + on water, − on land). If they are missing or the terrain is not loaded yet the module still builds
// (flat ground, shoreline from a built-in DEM trace); pass `ready` (a promise, e.g. terrain.ready) or call
// refresh() once the terrain is ready to re-drape everything.
// No document/canvas is needed: every texture is a procedural DataTexture (works in node and on phones).
// Every mesh is on layers 0 and 1 (near and far render passes).
// Pass 5 (beach): opts.patchGround (= terrain.patchGround) gives the shore drape the terrain's procedural sand /
// pebble / wet-band / berm layers; soft contact shadows/AO under the beached cats, kayaks, Sunspot shack and pavilion
// come from a baked R8 texture sampled by the drape; shadow flags follow shadows.js's policy (cast + receive on
// 'high', ground overlays receive only, nothing on 'low').
import * as THREE from 'three';
import { latLonToWorld, WORLD_SCALE } from './world.js';
import { treeGeometry, conferTint, patchConiferLight } from './terrain.js';   // pass 3: the same cohesive cel-shaded conifers as the forest
import { LOOK } from './look.js';

// ---------------------------------------------------------------------------------------------------
// anchors (lat/lon, DEM-consistent) → world metres
const LL = {
  spitTip: [47.67551, -116.80111],     // Yap-Keehn-Um Beach: SW tip of the NIC spit at the Spokane River mouth
  nicBeach: [47.67515, -116.79800],    // middle of the NIC beach (water's edge)
  sunspot: [47.67435, -116.79463],     // Sunspot beach rentals shack, back of the sand east of the beach centre
  nicDock: [47.67400, -116.79330],     // NIC swim/sail dock
  cityPark: [47.67456, -116.78960],    // City Park lawn centre
  resortTower: [47.67248, -116.78437], // Lake Tower footprint centre (on the resort spit)
  parkTower: [47.67331, -116.78495],
  garage: [47.67384, -116.78547],
  plaza: [47.67295, -116.78459],
  marina: [47.67031, -116.78345],     // marina centre, inside the boardwalk loop
  lookout: [47.6674, -116.7798],      // Tubbs Hill west overlook crest — Idaho Fire Lookout Tower
};
// floating boardwalk: from the resort spit south, round the south side of the marina and north to the foot
// of Tubbs Hill (GNIS / marina-listing check, moderate confidence); the entrance gap stays open by the 3rd St docks
const BOARDWALK_LL = [
  [47.67179, -116.78438], [47.67096, -116.78452], [47.66999, -116.78459], [47.66965, -116.78430],
  [47.66946, -116.78289], [47.66964, -116.78242], [47.67048, -116.78216],
];
// closes the loop along the shore (3rd St docks → resort spit), for the inside-the-marina test only
const MARINA_SHORE_LL = [[47.67101, -116.78242], [47.67134, -116.78260], [47.67163, -116.78316], [47.67176, -116.78373], [47.67186, -116.78420]];
const W2 = (ll) => latLonToWorld(ll[0], ll[1]);
const K = WORLD_SCALE / 0.7; // geography offsets below were tuned at WORLD_SCALE 0.7

// Real building footprints (real lidar heights + OSM/Overture outlines, baked by the Blender pipeline's
// export_sim_buildings.py into assets/cda-buildings.json), to replace the NIC-campus / downtown / houses random
// box scatter below with actually-recognisable city blocks. Same "optional, silently falls back" pattern as
// terrain.js's cda-trees.json: x/z are in this file's own old-WORLD_SCALE-0.7 units (so `* K` below matches the
// LL/box constants exactly), hx/hz/eave/ridge are real, unscaled metres. Missing file -> null -> old behaviour.
let realBuildings = null;
const realBuildingsReady = fetch('./assets/cda-buildings.json').then((r) => (r.ok ? r.json() : null))
  .then((j) => { realBuildings = j; return j; }).catch(() => null);
const BIG_SCALE = WORLD_SCALE; // downtown skyline buildings (> ~15 m) scale with the terrain
// The Coeur d'Alene Resort, its arched marina bridge and the Hagadone HQ are built at REAL size (pass 4: the
// owner wants them recognisable and properly scaled next to each other and to the boat), placed at the DEM's
// (scaled) positions of the real features.
const RESORT_SCALE = 1;
const CITY_ANG = Math.atan2(-0.174, 0.985); // Coeur d'Alene street grid (E-W streets) in this frame

const QUALITY = {
  // rm: roughness/metalness maps (mirror glass); detail: balcony stacks, rail posts, stepped stairs; slipSailP:
  // share of slip boats that are sailboats (a mast each); mergeProps: phones merge the beached cats/kayaks into the
  // static structures mesh (2 draw calls saved, paying for the new copper + glass materials)
  high: { cell: 2.5, tex: 512, cats: 5, kayaks: 9, campus: 9, downtown: 46, houses: 22, pines: 170, decid: 40, slipBoatP: 0.7, sailboats: 7, rm: true, detail: true, slipSailP: 0.2, mergeProps: false },
  low: { cell: 3.5, tex: 128, cats: 3, kayaks: 5, campus: 6, downtown: 28, houses: 12, pines: 70, decid: 18, slipBoatP: 0.42, sailboats: 4, rm: false, detail: false, slipSailP: 0.12, mergeProps: true },
};

// ---------------------------------------------------------------------------------------------------
// helpers
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
function mulberry32(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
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
const col = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; }; // sRGB hex → linear rgb
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scalec = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// geometry builder: flat-shaded faces (own vertices) or an indexed grid; positions, normals, uvs, colours
class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = []; }
  get count() { return this.p.length / 3; }
  vert(x, y, z, nx, ny, nz, u, v, c) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v); this.c.push(c[0], c[1], c[2]); return this.count - 1; }
  // polygon (convex, ≥3 points [x,y,z]), flipped if its normal points away from `hint`
  face(pts, c, hint, uvs) {
    const [a, b, d] = pts;
    let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    let order = pts.map((_, i) => i);
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { order = order.reverse(); nx = -nx; ny = -ny; nz = -nz; }
    const base = this.count;
    for (const i of order) { const p = pts[i], uv = uvs ? uvs[i] : [0, 0]; this.vert(p[0], p[1], p[2], nx, ny, nz, uv[0], uv[1], c); }
    for (let i = 1; i < pts.length - 1; i++) this.idx.push(base, base + i, base + i + 1);
  }
  // add another BufferGeometry (non-indexed or indexed) transformed by matrix m, single colour
  // (a source `color` attribute, if any, is multiplied by c: merges instanced props into a static mesh)
  addGeometry(g, m, c) {
    const pos = g.attributes.position, nor = g.attributes.normal, ca = g.attributes.color, n3 = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3(), nv = new THREE.Vector3(), base = this.count, cc = [0, 0, 0];
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m); nv.fromBufferAttribute(nor, i).applyMatrix3(n3).normalize();
      if (ca) { cc[0] = ca.getX(i) * c[0]; cc[1] = ca.getY(i) * c[1]; cc[2] = ca.getZ(i) * c[2]; }
      this.vert(v.x, v.y, v.z, nv.x, nv.y, nv.z, 0, 0, ca ? cc : c);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.array[i]);
    else for (let i = 0; i < pos.count; i++) this.idx.push(base + i);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.idx.length) g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// oriented frame: local (lx, lz) → world, local +x along angle `ang` (radians, in the x–z plane)
function frame(cx, cz, ang) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  return (lx, lz) => [cx + lx * ca - lz * sa, cz + lx * sa + lz * ca];
}
// box walls (+ optional flat top) on an oriented footprint; uv in texture tiles (tileW × tileH metres)
function boxWalls(g, F, hx, hz, y0, y1, c, tile, opts = {}) {
  const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([a, b]) => F(a, b));
  const [cx, cz] = F(0, 0);
  let u = opts.u0 || 0;
  const vb = opts.vBase ?? y0;
  for (let i = 0; i < 4; i++) {
    const A = corners[i], B = corners[(i + 1) % 4], len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const mx = (A[0] + B[0]) / 2 - cx, mz = (A[1] + B[1]) / 2 - cz, ml = Math.hypot(mx, mz) || 1;
    const u1 = u + len / tile[0], v0 = (y0 - vb) / tile[1], v1 = (y1 - vb) / tile[1];
    g.face([[A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]]], c, [mx / ml, 0, mz / ml],
      [[u, v0], [u1, v0], [u1, v1], [u, v1]]);
    u = Math.round(u1 * 8) / 8; // keep window columns aligned at the corners
  }
  if (opts.top) g.face(corners.map(([x, z]) => [x, y1, z]), opts.topColor || c, [0, 1, 0]);
}
// hipped roof (ridge along the longer local axis); pyramid when square; overhang o
function hipRoof(g, F, hx, hz, y0, H, c, o = 0.5, ridgeScale = 1) {
  hx += o; hz += o;
  const along = hx >= hz, r = (along ? hx - hz : hz - hx) * ridgeScale;
  const P = (lx, ly, lz) => { const [x, z] = F(lx, lz); return [x, y0 + ly, z]; };
  const c0 = P(-hx, 0, -hz), c1 = P(hx, 0, -hz), c2 = P(hx, 0, hz), c3 = P(-hx, 0, hz);
  const r0 = along ? P(-r, H, 0) : P(0, H, -r), r1 = along ? P(r, H, 0) : P(0, H, r);
  const [cx, cz] = F(0, 0);
  const hint = (pts) => { let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[2]; } x = x / pts.length - cx; z = z / pts.length - cz; const l = Math.hypot(x, z) || 1; return [x / l, 0.8, z / l]; };
  const faces = along
    ? [[c0, c1, r1, r0], [c2, c3, r0, r1], [c1, c2, r1], [c3, c0, r0]]
    : [[c1, c2, r1, r0], [c3, c0, r0, r1], [c0, c1, r0], [c2, c3, r1]];
  for (const f of faces) {
    const uniq = f.filter((p, i) => f.findIndex((q) => q[0] === p[0] && q[1] === p[1] && q[2] === p[2]) === i);
    if (uniq.length >= 3) g.face(uniq, c, hint(uniq));
  }
  // soffit (underside of the overhang) so the roof is closed from below
  g.face([c0, c1, c2, c3], scalec(c, 0.55), [0, -1, 0]);
}
// gabled roof, ridge along local x; gable ends coloured `wallC` (written to gWall, e.g. a non-metal mesh)
function gableRoof(g, F, hx, hz, y0, H, c, wallC, o = 0.4, gWall = g) {
  const P = (lx, ly, lz) => { const [x, z] = F(lx, lz); return [x, y0 + ly, z]; };
  const a = hx + o, b = hz + o;
  const e0 = P(-a, 0, -b), e1 = P(a, 0, -b), e2 = P(a, 0, b), e3 = P(-a, 0, b), r0 = P(-a, H, 0), r1 = P(a, H, 0);
  const [cx, cz] = F(0, 0), n1 = F(0, -1), n2 = F(0, 1);
  g.face([e0, e1, r1, r0], c, [n1[0] - cx, 1, n1[1] - cz]);
  g.face([e2, e3, r0, r1], c, [n2[0] - cx, 1, n2[1] - cz]);
  const g0 = P(-hx, 0, -hz), g1 = P(-hx, 0, hz), gt0 = P(-hx, H, 0), g2 = P(hx, 0, -hz), g3 = P(hx, 0, hz), gt1 = P(hx, H, 0);
  const m0 = F(-1, 0), m1 = F(1, 0);
  gWall.face([g0, g1, gt0], wallC, [m0[0] - cx, 0, m0[1] - cz]);
  gWall.face([g2, g3, gt1], wallC, [m1[0] - cx, 0, m1[1] - cz]);
  g.face([e0, e1, e2, e3], scalec(c, 0.5), [0, -1, 0]);
}
// axis-aligned-in-frame solid box with all six faces (props, posts, rails)
function solidBox(g, F, lx, lz, hx, hz, y0, y1, c, cSide = c) {
  const FF = (a, b) => F(lx + a, lz + b);
  boxWalls(g, FF, hx, hz, y0, y1, cSide, [1, 1], { top: true, topColor: c });
  const cs = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([a, b]) => FF(a, b));
  g.face(cs.map(([x, z]) => [x, y0, z]), c, [0, -1, 0]);
}

// two-deck lake excursion boat, real size (L × B m), local +x = bow: white hull with a navy boot stripe,
// dark window bands on both decks, overhanging sun deck with dark fascia, navy wheelhouse roof
function cruiseBoat(g, F, L = 24, B = 7) {
  const white = col(0xf2f2ee), navy = col(0x22304a), glass = col(0x20262c), fascia = col(0x3a4048), deckC = col(0xb9b6ae), red = col(0xb2392f);
  const out = [[-L / 2, -B / 2], [L * 0.28, -B / 2], [L / 2, 0], [L * 0.28, B / 2], [-L / 2, B / 2]].map(([a, b]) => F(a, b));
  const [cx, cz] = F(0, 0);
  for (let i = 0; i < out.length; i++) {
    const A = out[i], Bp = out[(i + 1) % out.length], mx = (A[0] + Bp[0]) / 2 - cx, mz = (A[1] + Bp[1]) / 2 - cz;
    for (const [y0, y1, c] of [[-0.3, 0.45, navy], [0.45, 0.6, red], [0.6, 1.7, white]]) g.face([[A[0], y0, A[1]], [Bp[0], y0, Bp[1]], [Bp[0], y1, Bp[1]], [A[0], y1, A[1]]], c, [mx, 0, mz]);
  }
  g.face(out.map(([x, z]) => [x, 1.7, z]), deckC, [0, 1, 0]);
  const band = (lx, hx, hz, levels) => { const FF = (a, b) => F(lx + a, b); for (const [y0, y1, c] of levels) boxWalls(g, FF, hx, hz, y0, y1, c, [1, 1]); };
  // main deck cabin
  band(-L * 0.08, L * 0.34, B / 2 - 0.5, [[1.7, 2.2, white], [2.2, 3.4, glass], [3.4, 4.0, white]]);
  // sun deck slab with dark fascia, rail
  solidBox(g, F, -L * 0.08, 0, L * 0.38, B / 2 - 0.2, 4.0, 4.3, deckC, fascia);
  boxWalls(g, (a, b) => F(-L * 0.08 + a, b), L * 0.37, B / 2 - 0.3, 4.3, 5.2, white, [1, 1]);
  // upper saloon + wheelhouse
  band(-L * 0.12, L * 0.16, B / 2 - 1.2, [[4.3, 4.8, white], [4.8, 5.7, glass], [5.7, 6.2, white]]);
  solidBox(g, F, -L * 0.12, 0, L * 0.17 + 0.4, B / 2 - 0.9, 6.2, 6.45, navy, fascia);
  solidBox(g, F, -L * 0.02, 0, 0.12, 0.12, 6.45, 8.2, white); // light mast
}

// ---------------------------------------------------------------------------------------------------
// procedural textures (DataTexture: no canvas needed)
function makeTex(w, h, fn, srgb = true) {
  const data = new Uint8Array(w * h * 4), out = [0, 0, 0, 255];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    out[3] = 255; fn(x, y, out);
    const i = (y * w + x) * 4;
    data[i] = clamp(out[0], 0, 255); data[i + 1] = clamp(out[1], 0, 255); data[i + 2] = clamp(out[2], 0, 255); data[i + 3] = clamp(out[3], 0, 255);
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
// window-grid facades: 8 bays × 8 storeys per texture; returns { map, lit, rm? }
// rm (only when `withRM`): roughness in G, metalness in B (three.js roughnessMap/metalnessMap channels), so the
// window glass is a low-roughness, high-metalness mirror of the sky/PMREM while the stucco stays matte; the map's
// window colour is then the glass's reflectance tint (a light blue-grey) instead of a painted dark pane.
function facadeTextures(size, kind, seed, withRM = false) {
  const cell = size / 8, rand = mulberry32(seed);
  // pass 3: lit windows vary a lot more (dim lamp-lit rooms … bright ones), each with its own warmth (amber ↔
  // soft white) and a soft falloff toward its frame, so no two panes read as the same flat yellow block
  const litK = []; for (let i = 0; i < 64; i++) litK.push(rand() < (kind === 'tower' ? 0.55 : 0.4) ? (LOOK.windows.minGlow + (LOOK.windows.maxGlow - LOOK.windows.minGlow) * Math.pow(rand(), 1.6)) / LOOK.windows.maxGlow : 0);   // look pass 08
  const tint = []; for (let i = 0; i < 64; i++) tint.push(rand());
  const warmK = []; for (let i = 0; i < 64; i++) warmK.push(0.5 + (rand() - 0.5) * LOOK.windows.warmJitter / 0.2);   // look pass 08: warmth spread
  const f = (v) => v * cell / 32; // design in 32-px cells
  const winFall = (x, y, x0, y0, x1, y1) => { // 1 in the pane's middle, ~0.55 at its frame (a lamp in the room, not a light box)
    const u = clamp((x - f(x0)) / (f(x1) - f(x0)), 0, 1), v = clamp((y - f(y0)) / (f(y1) - f(y0)), 0, 1);
    return 0.55 + 0.45 * Math.sin(Math.PI * u) * Math.pow(Math.sin(Math.PI * Math.min(1, v * 0.9 + 0.1)), 0.6);
  };
  const inR = (x, y, x0, y0, x1, y1) => x >= f(x0) && x < f(x1) && y >= f(y0) && y < f(y1);
  // rm texel: [roughness, metalness] 0..1 (written as G, B)
  const RM_STUCCO = [0.8, 0], RM_GLASS = [0.07, 0.88], RM_FRAME = [0.35, 0.55], RM_RAIL = [0.25, 0.35];
  const sample = (px, py, out, lit, rmOut) => {
    const bx = Math.floor(px / cell), by = Math.floor(py / cell), x = px - bx * cell, y = py - by * cell, k = by * 8 + bx;
    const n = (hash2(px, py) - 0.5) * 8;
    let rm = RM_STUCCO;
    if (kind === 'tower') { // warm travertine stucco, recessed windows with balconies (Lake Tower)
      let c = [228 + n, 219 + n, 200 + n];
      if (y < f(2.2)) c = [206 + n, 196 + n, 176 + n];
      else if (x < f(2) || x >= f(30)) c = [214 + n, 204 + n, 184 + n];
      let win = false;
      if (inR(x, y, 6, 10, 26, 28)) {
        win = true; const t = (y - f(10)) / f(18);
        c = withRM ? [118 + 26 * t + tint[k] * 14, 136 + 22 * t + tint[k] * 10, 156 + 18 * t] : [76 + 34 * t + tint[k] * 10, 90 + 34 * t + tint[k] * 8, 104 + 32 * t];
        rm = RM_GLASS;
        if (y >= f(26)) c = [c[0] * 0.65, c[1] * 0.65, c[2] * 0.65]; // upper header shadow
        if (Math.abs(x - f(16)) < f(0.8) || Math.abs(y - f(21)) < f(0.7)) { c = [196, 192, 180]; rm = RM_FRAME; }
      }
      if (inR(x, y, 3, 6.5, 29, 10)) { c = [238 + n, 233 + n, 222 + n]; rm = RM_STUCCO; }   // balcony slab
      if (inR(x, y, 3, 3.5, 29, 6.5)) { c = [158 + n, 148 + n, 130 + n]; rm = RM_STUCCO; }  // soffit shadow
      if (inR(x, y, 4, 10, 28, 15) && (Math.floor(x / f(2)) % 2 === 0 || y < f(11))) { c = [206, 204, 196]; rm = RM_RAIL; }
      if (rmOut) { rmOut[0] = 255; rmOut[1] = rm[0] * 255; rmOut[2] = rm[1] * 255; return; }
      if (lit) { out[0] = out[1] = out[2] = 0; if (win && y >= f(15) && litK[k]) { const L = litK[k] * 255 * winFall(x, y, 6, 15, 26, 28), w = warmK[k]; out[0] = L; out[1] = L * (0.68 + 0.14 * w); out[2] = L * (0.36 + 0.2 * w); } return; }
      out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return;
    }
    if (kind === 'low') { // textured masonry / stucco (tinted by vertex colour), subtle belt courses & reflective windows; row 0 = storefronts
      let c = [218 + n, 216 + n, 212 + n], win = false;
      if (x < f(1.8) || x >= f(30.2)) c = [204 + n, 202 + n, 198 + n];
      if (y < f(2.5)) c = [184 + n, 181 + n, 176 + n];
      else if (y >= f(29.5)) c = [198 + n, 195 + n, 190 + n];
      if (by === 0) {
        if (inR(x, y, 3, 2, 29, 24)) {
          win = true; rm = RM_GLASS; const t = (y - f(2)) / f(22);
          c = [72 + 24 * t + tint[k] * 14, 82 + 22 * t + tint[k] * 12, 92 + 20 * t + tint[k] * 10];
          if (x < f(4) || x >= f(28) || Math.abs(x - f(16)) < f(0.8)) { c = [126, 124, 120]; rm = RM_FRAME; }
        }
        if (inR(x, y, 0, 24, 32, 29)) { c = [108 + n * 0.5, 102 + n * 0.5, 96 + n * 0.5]; rm = RM_STUCCO; }
      } else if (inR(x, y, 7, 9, 25, 25)) {
        win = true; rm = RM_GLASS; const t = (y - f(9)) / f(16);
        c = withRM ? [96 + 30 * t + tint[k] * 14, 110 + 28 * t + tint[k] * 12, 124 + 26 * t] : [66 + 30 * t, 76 + 30 * t, 86 + 28 * t];
        if (y >= f(23.5)) c = [c[0] * 0.65, c[1] * 0.65, c[2] * 0.65]; // header recess shadow
        if (Math.abs(x - f(16)) < f(0.8)) { c = [182, 180, 174]; rm = RM_FRAME; }
      }
      if (by > 0 && inR(x, y, 6, 7, 26, 9)) { c = [202 + n * 0.5, 199 + n * 0.5, 193 + n * 0.5]; rm = RM_STUCCO; }
      if (rmOut) { rmOut[0] = 255; rmOut[1] = (win ? 0.14 : rm[0]) * 255; rmOut[2] = (win ? 0.62 : rm[1]) * 255; return; }
      if (lit) { out[0] = out[1] = out[2] = 0; if (win && litK[k]) { const L = litK[k] * 235 * (by === 0 ? winFall(x, y, 3, 2, 29, 24) : winFall(x, y, 7, 9, 25, 25)), w = warmK[k]; out[0] = L; out[1] = L * (0.66 + 0.14 * w); out[2] = L * (0.34 + 0.2 * w); } return; }
      out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return;
    }
    // garage: one level (3.2 m) per cell row, open decks between concrete spandrels and columns
    let c = [182 + n, 180 + n, 173 + n], open = false;
    if (y >= f(12) && y < f(30) && !(x < f(3) || (x >= f(16) && x < f(18)))) {
      open = true; c = [54 + n, 58 + n, 64 + n];
      if (y < f(14) || y >= f(28.5)) c = [120 + n, 120 + n, 118 + n];
    }
    if (rmOut) { rmOut[0] = 255; rmOut[1] = 230; rmOut[2] = 0; return; }
    if (lit) { out[0] = out[1] = out[2] = 0; if (open) { out[0] = 70; out[1] = 76; out[2] = 66; } return; }
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
  };
  const r = { map: makeTex(size, size, (x, y, o) => sample(x, y, o, false)), lit: makeTex(size, size, (x, y, o) => sample(x, y, o, true)) };
  if (withRM) r.rm = makeTex(size, size, (x, y, o) => sample(x, y, null, false, o), false);
  return r;
}
// curtain-wall glazing: 8 panes (1.6 m) × 8 storeys (3.6 m) per tile (12.8 × 28.8 m), aluminium mullions and a
// spandrel band at each floor line; the map is a light reflectance tint (vertex colour tints it blue or bronze),
// rm makes the panes a near-mirror (roughness 0.05, metalness 0.92) so they show the sky; lit = night panes.
function curtainTextures(size, seed) {
  const cell = size / 8, rand = mulberry32(seed), litK = [];
  for (let i = 0; i < 64; i++) litK.push(rand() < 0.5 ? 0.2 + 0.8 * Math.pow(rand(), 1.5) : 0);
  const fn = (mode) => (px, py, o) => {
    const bx = Math.floor(px / cell), by = Math.floor(py / cell), x = (px - bx * cell) / cell, y = (py - by * cell) / cell, k = by * 8 + bx;
    const mull = x < 0.07 || x > 0.93, spand = y < 0.16, t = hash2(bx, by) * 10;
    if (mode === 'rm') { o[0] = 255; o[1] = 255 * (mull ? 0.35 : spand ? 0.45 : 0.05); o[2] = 255 * (mull ? 0.8 : spand ? 0.6 : 0.92); return; }
    if (mode === 'lit') { o[0] = o[1] = o[2] = 0; if (!mull && !spand && litK[k]) { const L = litK[k] * 240 * (0.7 + 0.3 * y) * (0.75 + 0.25 * Math.sin(Math.PI * x)), w = hash2(bx * 3 + 1, by * 5 + 2); o[0] = L; o[1] = L * (0.7 + 0.14 * w); o[2] = L * (0.4 + 0.18 * w); } return; }
    if (mull) { o[0] = 176; o[1] = 178; o[2] = 182; return; }
    if (spand) { o[0] = 92; o[1] = 98; o[2] = 106; return; }
    o[0] = 214 + t - 20 * y; o[1] = 222 + t - 14 * y; o[2] = 230 + t - 8 * y; // faint vertical gradient per pane
  };
  return { map: makeTex(size, size, fn('map')), lit: makeTex(size, size, fn('lit')), rm: makeTex(size, size, fn('rm'), false) };
}

// ---------------------------------------------------------------------------------------------------
// palette (linear)
const PAL = {
  under: col(0x5d5a48), wet: col(0x958a70), dry: col(0xcdbea3), dry2: col(0xc2b398), pebble: col(0xa49a88),   // look 14: #c9ba9f sand (was wet 9a8865, dry d8c7a0, dry2 cbb78e)
  dryGrass: col(0xa59c63), lawn: col(0x5f8a35), lawn2: col(0x6f9a3e), olive: col(0x6c7343),
  cream: col(0xebe2d0), cream2: col(0xddd2bc), roofTan: col(0xa86b44), roofTan2: col(0x945c39), trimDark: col(0x6c5a48),
  // burnished architectural metallic copper roofs (never green patina)
  copper: col(0xc06d38), copper2: col(0x9e5227), copperDark: col(0x58311d),
  concrete: col(0xd8d5cd), bridgeWhite: col(0xf4f2ec), stairGrey: col(0xbab6ad),
  hagWood: col(0x5b3a22), hagWood2: col(0x7a5234), hagDark: col(0x2c2622),
  glassBlue: col(0x9db4c8), glassBronze: col(0x9a8064),
  roofGrey: col(0x5a5a58), roofDark: col(0x3d3b38), roofBrown: col(0x5e4636),
  deckWood: col(0x8c7356), deckWhite: col(0xd0ccc2), railWhite: col(0xeeeee8), postDark: col(0x3a3430),
  trunk: col(0x7a5236), pine: col(0x2e3f22), pine2: col(0x3a4c28), decid: col(0x4d7a2e), decidTrunk: col(0x5a4632),
};

// ---------------------------------------------------------------------------------------------------
// shore drape: contact AO lookup (after three's own aoMap step; see AO in createLandmarks)
const FS_CONTACT_AO = /* glsl */ `
{
  vec2 lmUv = ( vLmXZ - uLmAOBox.xy ) * uLmAOBox.zw;
  if ( lmUv.x > 0.0 && lmUv.y > 0.0 && lmUv.x < 1.0 && lmUv.y < 1.0 ) {
    float lmAO = texture2D( uLmAO, lmUv ).r, lmD = mix( 1.0, lmAO, uLmAODirect );
    reflectedLight.indirectDiffuse *= lmAO;
    reflectedLight.indirectSpecular *= lmAO;
    reflectedLight.directDiffuse *= lmD;
    reflectedLight.directSpecular *= lmD;
  }
}
`;

export function createLandmarks(scene, opts = {}) {
  const Q = QUALITY[opts.quality === 'low' ? 'low' : 'high'];
  const group = new THREE.Group();
  group.name = 'landmarks';
  if (scene) scene.add(group);

  // terrain queries in the group's (unshifted) frame
  const shift = new THREE.Vector2(0, 0);
  let buildShift = new THREE.Vector2(0, 0);
  const fnH = typeof opts.heightAt === 'function' ? opts.heightAt : null;
  const fnS = typeof opts.surfaceAt === 'function' ? opts.surfaceAt : fnH;
  const fnW = typeof opts.isWater === 'function' ? opts.isWater : null;
  const fnD = typeof opts.distanceToShore === 'function' ? opts.distanceToShore : null;
  let terrainOK = false; // set per build: distance field looks real
  const H = (x, z) => { const v = fnH ? fnH(x + buildShift.x, z + buildShift.y) : 0; return Number.isFinite(v) ? v : 0; };
  const S = (x, z) => { const v = fnS ? fnS(x + buildShift.x, z + buildShift.y) : 0; return Number.isFinite(v) ? v : 0; };
  const D = (x, z) => {
    if (terrainOK) { const v = fnD(x + buildShift.x, z + buildShift.y); if (Number.isFinite(v)) return v; }
    return fallbackD(x, z);
  };
  const isW = (x, z) => (terrainOK && fnW ? fnW(x + buildShift.x, z + buildShift.y) : D(x, z) > 0);
  const ground = (x, z) => Math.max(S(x, z), H(x, z), 0);

  const P = {};
  for (const k of Object.keys(LL)) { const w = W2(LL[k]); P[k] = new THREE.Vector3(w.x, 0, w.z); }
  const boardwalkPts = BOARDWALK_LL.map((ll) => { const w = W2(ll); return new THREE.Vector3(w.x, 0, w.z); });

  // materials and textures (built once)
  const disposables = [];
  const T = {
    tower: facadeTextures(Q.tex, 'tower', 0x5eed1, Q.rm),
    low: facadeTextures(Q.tex, 'low', 0x5eed2, Q.rm),
    garage: facadeTextures(Q.tex / 2, 'garage', 0x5eed3),
    curtain: curtainTextures(Q.tex / 2, 0x5eed4),
    speck: makeTex(128, 128, (x, y, o) => {
      const n = vnoise(x / 3, y / 3) * 0.5 + vnoise(x / 1.3 + 7, y / 1.3) * 0.5, p = hash2(x * 7 + 1, y * 13 + 5);
      let v = 0.82 + 0.16 * n; if (p > 0.93) v *= 0.78; if (p < 0.04) v = Math.min(1, v * 1.12);
      o[0] = o[1] = o[2] = v * 255;
    }, false),
    glow: makeTex(32, 32, (x, y, o) => { const r = Math.hypot(x - 15.5, y - 15.5) / 15.5; const a = clamp(1 - r, 0, 1); o[0] = o[1] = o[2] = 255; o[3] = 255 * a * a; }, false),
  };
  T.glow.wrapS = T.glow.wrapT = THREE.ClampToEdgeWrapping;
  for (const t of [T.tower.map, T.tower.lit, T.tower.rm, T.low.map, T.low.lit, T.low.rm, T.garage.map, T.garage.lit, T.curtain.map, T.curtain.lit, T.curtain.rm, T.speck, T.glow]) if (t) disposables.push(t);
  const rmMaps = (t) => (t.rm ? { roughnessMap: t.rm, metalnessMap: t.rm, roughness: 1, metalness: 1 } : {});
  const warm = new THREE.Color(1.0, 0.74, 0.46);   // pass 3: slightly warmer window light
  const std = (o) => { const m = new THREE.MeshStandardMaterial(o); disposables.push(m); return m; };
  const M = {
    shore: std({ vertexColors: true, map: T.speck, roughness: 0.96, metalness: 0, envMapIntensity: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    tower: std({ vertexColors: true, map: T.tower.map, emissiveMap: T.tower.lit, emissive: warm, emissiveIntensity: 0, roughness: 0.72, metalness: 0, envMapIntensity: 1.15, ...rmMaps(T.tower) }),
    low: std({ vertexColors: true, map: T.low.map, emissiveMap: T.low.lit, emissive: warm, emissiveIntensity: 0, roughness: 0.8, metalness: 0, envMapIntensity: 0.95, ...rmMaps(T.low) }),
    // resort/bridge roofs: burnished metallic copper with crisp sky specular glints
    copper: std({ vertexColors: true, roughness: 0.26, metalness: 0.74, envMapIntensity: 1.3 }),
    // curtain-wall glass (resort lobby wing, Hagadone HQ): mirror-like panes reflecting the sky; lit at night
    glass: std({ vertexColors: true, map: T.curtain.map, emissiveMap: T.curtain.lit, emissive: warm, emissiveIntensity: 0, envMapIntensity: 1.25, roughnessMap: T.curtain.rm, metalnessMap: T.curtain.rm, roughness: 1, metalness: 1 }),
    garage: std({ vertexColors: true, map: T.garage.map, emissiveMap: T.garage.lit, emissive: new THREE.Color(0.9, 1.0, 0.85), emissiveIntensity: 0, roughness: 0.9, metalness: 0 }),
    struct: std({ vertexColors: true, roughness: 0.82, metalness: 0, envMapIntensity: 0.68 }),
    riprap: std({ vertexColors: true, roughness: 0.88, metalness: 0.04, envMapIntensity: 0.55 }),
    canopy: std({ vertexColors: true, roughness: 0.45, metalness: 0.15, side: THREE.DoubleSide, envMapIntensity: 1.0 }),
    hull: std({ vertexColors: true, roughness: 0.32, metalness: 0, envMapIntensity: 1.0 }),
    mast: std({ color: 0xd8dade, roughness: 0.35, metalness: 0.6 }),
    piling: std({ color: 0x4a4038, roughness: 0.92, metalness: 0 }),
    sail: std({ vertexColors: true, roughness: 0.75, metalness: 0, side: THREE.DoubleSide }),
    small: std({ vertexColors: true, roughness: 0.45, metalness: 0, envMapIntensity: 0.9 }),
    tree: std({ vertexColors: true, roughness: 0.9, metalness: 0, envMapIntensity: 0.45 }),
    lamp: std({ color: 0xfff4e0, emissive: new THREE.Color(1.0, 0.78, 0.48), emissiveIntensity: 0, roughness: 0.3 }),
  };
  const glowMat = new THREE.PointsMaterial({ size: 2.6, sizeAttenuation: true, map: T.glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
  disposables.push(glowMat);

  // Contact shadows / AO under the beach props (beached cats, kayaks, the Sunspot shack, its awning and the picnic
  // pavilion): a small R8 texture over the props' patch of beach (0.2 m texels, rebuilt with every build), sampled by
  // the shore drape at its local (group-frame) x/z, so it costs one texture fetch and no draw call, also on phones.
  // It scales the indirect light fully and the direct light by uLmAODirect, a stand-in for the props' own sun
  // shadows: none exist on 'low' (no world shadow map); on 'high' the props also cast into the shoreline cascade.
  const aoBlank = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  aoBlank.unpackAlignment = 1; aoBlank.needsUpdate = true; disposables.push(aoBlank);
  const AO = { uLmAO: { value: aoBlank }, uLmAOBox: { value: new THREE.Vector4(0, 0, 0, 0) }, uLmAODirect: { value: Q === QUALITY.low ? 0.8 : 0.55 } };
  let aoInfo = null;
  M.shore.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, AO);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLmXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLmXZ = transformed.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLmXZ;\nuniform sampler2D uLmAO;\nuniform vec4 uLmAOBox;\nuniform float uLmAODirect;')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + FS_CONTACT_AO);
  };
  M.shore.customProgramCacheKey = () => 'lm-shore-ao';
  // the terrain's procedural ground layers (sand grain, pebbles, wet band, berm grass: terrain.patchGround) on the
  // drape too, so it is seamless with the terrain under it near the camera (app.js passes terrain.patchGround)
  if (typeof opts.patchGround === 'function') { try { opts.patchGround(M.shore); } catch (e) { /* keep the plain drape */ } }

  let mode = opts.mode === 'night' ? 'night' : 'day', disposed = false;
  const accentPts = [];   // pass 5: shoreline accent PointLights
  let bridgeInfo = null, hagadoneInfo = null; // set by build(); exposed for tests/the course
  let parts = {}, built = [], stats = {}, footprints = [], shoreline = [], obstacles = [];
  // drop-in .glb sites (assetLoader.js): index ranges of each site inside the merged meshes, recorded by build()
  // (numbers only; the meshes are unchanged until hideSite is called)
  let sites = {};
  const hiddenSites = new Set();
  let lastCam = new THREE.Vector3(1e9, 0, 0);
  const _camPos = new THREE.Vector3(); // reused every frame

  // ------------------------------------------------------------------------------------------------
  // built-in fallback distance field (DEM shoreline trace, world metres) when no terrain is available
  const FALLBACK_SHORE = [
    [131, -430], [123, -380], [115, -353], [109, -320], [114, -293], [114, -275], [118, -258], [160, -256], [220, -253],
    [300, -252], [380, -246], [430, -222], [470, -212], [505, -196], [540, -205], [600, -223], [660, -236], [720, -240],
    [780, -236], [840, -232], [900, -226], [960, -222], [992, -205], [998, -170], [1007, -133], [1025, -122], [1042, -130],
    [1060, -157], [1096, -157], [1111, -130], [1135, -117], [1148, -99], [1148, -75], [1162, -46], [1188, -21], [1192, 1],
    [1170, 39], [1170, 63], [1160, 140],
  ].map(([x, z]) => [x * K, z * K]);
  function fallbackD(x, z) { // signed: + water (south/west of the polyline, away from the land side), − land
    let best = Infinity, sgn = 1;
    for (let i = 0; i < FALLBACK_SHORE.length - 1; i++) {
      const [ax, az] = FALLBACK_SHORE[i], [bx, bz] = FALLBACK_SHORE[i + 1];
      const ex = bx - ax, ez = bz - az, t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez), 0, 1);
      const px = ax + ex * t, pz = az + ez * t, d = Math.hypot(x - px, z - pz);
      if (d < best) { best = d; sgn = (ez * (x - ax) - ex * (z - az)) < 0 ? 1 : -1; }
    }
    return best * sgn;
  }

  // ------------------------------------------------------------------------------------------------
  // shoreline geometry: sand widths and the beach profile
  const Dblur = (x, z) => { const c = D(x, z); if (c > 14 || c < -50) return c; return 0.4 * c + 0.15 * (D(x + 3, z) + D(x - 3, z) + D(x, z + 3) + D(x, z - 3)); };
  function sandW(x, z) {
    const X = x / K, Z = z / K;
    let w;
    if (X > 990) return 0;
    if (Z < -300) w = lerp(6, 18, smooth(-360, -290, Z)) * smooth(-445, -405, Z);       // river side of the spit
    else if (X < 200) w = 24;                                                           // the rounded spit tip
    else if (X < 600) w = lerp(24, 14, smooth(200, 340, X));                            // NIC beach
    else if (X < 870) w = lerp(14, 17, smooth(600, 680, X));                            // City Park beach
    else w = lerp(17, 9, smooth(870, 950, X)) * (1 - smooth(960, 990, X));              // City Beach / Independence Pt
    if (Z >= -300 && X < 870) w *= LOOK.nicBeach.widen;                                  // look 14: wider strip (cf. terrain sandWidth)
    return w * (0.85 + 0.3 * vnoise(X / 55 + 3.1, Z / 55));
  }
  // pass 2: the NIC beach dyke: a raised grassy earth bank behind the sand from the spit's beach east to the NIC
  // dock / Sunspot shack, tall enough (~3.5..4 m) to hide the lower storeys of the campus from the water
  const DYKE = { x0: 150, x1: 560, ramp: 45, h: 3.6, w: 20 };
  const nicDyke = (x, z) => { const X = x / K, Z = z / K; if (Z < -300) return 0; return smooth(DYKE.x0, DYKE.x0 + DYKE.ramp, X) * (1 - smooth(DYKE.x1 - DYKE.ramp, DYKE.x1, X)); };
  const bermW = (x, z) => (z / K < -300 ? 5 : lerp(9 + 4 * vnoise(x / K / 40, 1.7), DYKE.w + 2 * vnoise(x / K / 30, 4.2), nicDyke(x, z)));
  function profile(x, z) {
    const s = Dblur(x, z), W = sandW(x, z), Wb = W > 0.5 ? bermW(x, z) : 0, h = ground(x, z);
    const sandTop = (d) => Math.max(0.06 + 0.055 * Math.min(d, 22), h + 0.09);
    let y, c;
    if (s >= 0) { y = 0.06 - 0.12 * s; c = mixc(PAL.wet, PAL.under, smooth(0, 4, s)); }
    else if (-s <= W) {
      y = sandTop(-s);
      const pebbles = smooth(0.5, 0.75, vnoise(x / 8, z / 8)) * (1 - smooth(4, 12, -s)) + 0.35 * smooth(0.62, 0.8, vnoise(x / 19 + 5, z / 19));
      c = mixc(mixc(PAL.dry, PAL.dry2, vnoise(x / 23, z / 23)), PAL.pebble, clamp(pebbles, 0, 0.8));
      c = mixc(PAL.wet, c, smooth(0, 2.5, -s));
      c = scalec(c, 1 - 0.12 * smooth(W - 3, W, -s));   // turf lip shading the last metres of sand (grass-to-sand seam)
    } else {
      const t = clamp((-s - W) / Math.max(Wb, 1), 0, 1);
      const base = lerp(sandTop(W), h + 0.05, smooth(0, 1, t));
      const dk = nicDyke(x, z);
      // dyke: a steep-ish grassy face from ~3 m behind the sand, a rounded crest, a gentler landward slope
      const hump = smooth(0.12, 0.42, t) * (1 - smooth(0.62, 1, t)), crestN = 0.85 + 0.3 * vnoise(x / 26, z / 26 + 2.3);
      y = Math.max(base + lerp(0.55 * Math.sin(Math.PI * t), DYKE.h * crestN * hump, dk), h + 0.05);
      c = t < 0.22 ? mixc(PAL.dry2, PAL.dryGrass, t / 0.22) : t < 0.55 ? mixc(PAL.dryGrass, PAL.lawn, (t - 0.22) / 0.33) : mixc(PAL.lawn, PAL.olive, (t - 0.55) / 0.45);
      if (dk > 0) {   // earthy toe and worn patches on the water face, then thick grass over the crest
        const grass = mixc(PAL.lawn, PAL.olive, 0.3 + 0.4 * vnoise(x / 17 + 9.1, z / 17));
        const toe = smooth(0.06, 0.12, t) * (1 - smooth(0.16, 0.26, t)), worn = smooth(0.62, 0.82, vnoise(x / 9 + 1.3, z / 9)) * (1 - smooth(0.3, 0.5, t));
        c = mixc(c, grass, dk * smooth(0.1, 0.22, t));
        c = mixc(c, scalec(PAL.dryGrass, 0.78), dk * clamp(0.6 * toe + 0.45 * worn, 0, 0.7));
      }
      c = scalec(c, 1 - 0.12 * (1 - smooth(0, 0.15, t)));
    }
    return { s, W, Wb, y, c, h };
  }
  // shoreline point nearest to (x, z) and the unit normal toward the water
  function shorePoint(x, z) {
    const p = [x, z];
    for (let k = 0; k < 8; k++) {
      const e = 1.0, d = D(p[0], p[1]), gx = (D(p[0] + e, p[1]) - D(p[0] - e, p[1])) / (2 * e), gz = (D(p[0], p[1] + e) - D(p[0], p[1] - e)) / (2 * e), g2 = gx * gx + gz * gz || 1;
      p[0] -= d * gx / g2; p[1] -= d * gz / g2;
    }
    const e = 4, gx = D(p[0] + e, p[1]) - D(p[0] - e, p[1]), gz = D(p[0], p[1] + e) - D(p[0], p[1] - e), gl = Math.hypot(gx, gz) || 1;
    return { x: p[0], z: p[1], nx: gx / gl, nz: gz / gl };
  }
  const yawTo = (dx, dz) => Math.atan2(-dz, dx); // rotation.y that points local +x along (dx, dz)

  // ------------------------------------------------------------------------------------------------
  // shadows (shadows.js policy): on 'high' structures, boats and props cast into the shoreline cascade and receive
  // it, flat ground overlays only receive; on 'low' (phones) there is no world shadow map: nothing casts or receives
  // (grounding there comes from the baked contact AO under the beach props, see contactAO below)
  const lowQ = opts.quality === 'low';
  function addMesh(name, geo, mat, { cast = true, receive = true } = {}) {
    const m = new THREE.Mesh(geo, mat); m.name = name; m.castShadow = cast && !lowQ; m.receiveShadow = receive && !lowQ;
    m.layers.enable(1); m.matrixAutoUpdate = false; m.updateMatrix();
    group.add(m); built.push(geo); parts[name] = m; return m;
  }
  function addInstanced(name, geo, mat, list, { cast = true, receive = true, colors = true } = {}) {
    if (!list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, list.length); m.name = name; m.castShadow = cast && !lowQ; m.receiveShadow = receive && !lowQ;
    const o = new THREE.Object3D();
    list.forEach((it, i) => {
      o.position.set(it.x, it.y, it.z); o.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0, 'YXZ');
      o.scale.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
      if (colors) m.setColorAt(i, it.c instanceof THREE.Color ? it.c : new THREE.Color(it.c ?? 0xffffff));
    });
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere(); m.layers.enable(1); m.matrixAutoUpdate = false; m.updateMatrix();
    group.add(m); built.push(geo); parts[name] = m; return m;
  }
  // footprint registry (oriented rects as circles + exact test)
  const fpFree = (x, z, r) => footprints.every((f) => Math.hypot(f.x - x, f.z - z) > f.r + r);
  const inFootprint = (x, z, pad = 0, drapeOnly = false) => footprints.some((f) => {
    if (drapeOnly && f.drape) return false; // the sand drape runs on under open/small beach structures
    const dx = x - f.x, dz = z - f.z, ca = Math.cos(f.ang), sa = Math.sin(f.ang), lx = dx * ca + dz * sa, lz = -dx * sa + dz * ca;
    return Math.abs(lx) <= f.hx + pad && Math.abs(lz) <= f.hz + pad;
  });
  const reg = (x, z, hx, hz, ang) => footprints.push({ x, z, hx, hz, ang, r: Math.hypot(hx, hz) });
  // footprint corners all on dry land at least `m` metres from the water
  const onLand = (F, hx, hz, m) => [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz], [0, 0]].every(([a, b]) => { const [x, z] = F(a, b); return D(x, z) < -m && !isW(x, z); });
  const baseY = (F, hx, hz) => Math.min(...[[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz], [0, 0]].map(([a, b]) => { const [x, z] = F(a, b); return ground(x, z); })) - 0.4;

  // ================================================================================================
  function build() {
    buildShift = new THREE.Vector2(shift.x, shift.y);
    // does the terrain distance field look real? (no-data terrain: D missing / constant)
    terrainOK = !!fnD && (() => { const a = fnD(P.cityPark.x, P.cityPark.z), b = fnD(P.marina.x, P.marina.z); return Number.isFinite(a) && Number.isFinite(b) && a < -5 && b > 5; })();
    parts = {}; built = []; footprints = []; obstacles = []; sites = {};
    const contact = []; // contact-AO rects { cx, cz, ang, hx, hz, k, rIn, rOut } (world m, frame() convention)
    const rand = mulberry32(0xc0ffee);
    const R = (a, b) => a + (b - a) * rand();
    const pick = (arr) => arr[(rand() * arr.length) | 0];

    const gTower = new Geo(), gLow = new Geo(), gGarage = new Geo(), gStruct = new Geo();
    const lamps = [], glows = [], glowCols = [];
    const addLamp = (x, z, yBase, h = 3.6) => { solidBox(gStruct, frame(x, z, 0), 0, 0, 0.07, 0.07, yBase, yBase + h, PAL.postDark); lamps.push({ x, y: yBase + h + 0.15, z, s: 0.32 }); glows.push(x, yBase + h + 0.15, z); glowCols.push(1.0, 0.72, 0.4); };
    // pass 5: warm low accent lights (dock piling tops, shack lanterns): glow sprite + a reflection-pool source;
    // accentLights: the few real PointLights (high quality only), lit at night
    const accentLights = [];
    const addAccent = (x, y, z, light = false) => { glows.push(x, y, z); glowCols.push(1.0, 0.56, 0.24); if (light) accentLights.push({ x, y, z }); };

    // ---------------- Coeur d'Alene Resort (REAL size) ---------------------------------------------------
    // From the owner's photos (_refs4): a cream, stepped Lake Tower (18 storeys over a tall lobby storey) whose
    // wings step down to 16/15/13/11 storeys, steep SHINY METALLIC COPPER pitched roofs with cream gable
    // pediments and a slim turret, vertical stacks of balconies framed by piers on the lake faces, window grids
    // of mirror glass (rm maps); a glazed lower lobby wing at the spit tip; the lower Park Tower and the plaza
    // wing north-west of it. Long axis along world z (the DEM's resort spit runs roughly N-S).
    const gCopper = new Geo(), gGlass = new Geo();
    const SITE_GEOS = { 'landmarks.resortFacade': gTower, 'landmarks.buildings': gLow, 'landmarks.garage': gGarage, 'landmarks.structures': gStruct, 'landmarks.copperRoofs': gCopper, 'landmarks.glass': gGlass };
    const siteMark = () => Object.fromEntries(Object.entries(SITE_GEOS).map(([k, g]) => [k, g.idx.length]));
    const siteEnd = (name, m0, pil) => { const m1 = siteMark(); sites[name] = { ranges: Object.fromEntries(Object.keys(m0).filter((k) => m1[k] > m0[k]).map((k) => [k, [m0[k], m1[k]]])), pil: pil || null, saved: {} }; };
    const resortMark = siteMark();
    const RS = RESORT_SCALE, sc = (v) => v * RS;
    const ST = 3.1 * RS, TT = [3.6 * 8 * RS, ST * 8]; // facade texture = 8 bays × 8 storeys
    const CT = [12.8, 28.8];                          // curtain texture tile (m)
    const tw = P.resortTower, Ft = frame(tw.x, tw.z, 0.0);
    const tBase = baseY(Ft, sc(14), sc(30)), b15 = sc(4.5);
    const cu = (k) => mixc(PAL.copper, PAL.copper2, k);
    // rotate a frame by `ang` about its own origin (local (a, b) → F(rotated))
    const rot = (F, ang) => { const ca = Math.cos(ang), sa = Math.sin(ang); return (a, b) => F(a * ca - b * sa, a * sa + b * ca); };
    const towerSegs = [ // [lx, lz, hx, hz, floors, roof, roofH] (real metres): roof gx/gz = gable, ridge along local x/z
      [0, 0, 9, 12.5, 18, 'gz', 10.5],      // core slab
      [1, 18, 7.5, 6, 16, 'gz', 8.5],       // south steps (gable pediments face the marina/lake)
      [2, 27, 6, 3.5, 13, 'hip', 5.5],
      [-1, -18, 7.5, 6, 15, 'hip', 7.5],    // north steps
      [-2, -27, 6, 3.5, 11, 'hip', 5.5],
      [-11, 4, 3, 5, 17, 'gx', 7],          // west (lake-facing) balcony wings with gable pediments
      [-10.5, -9, 2.5, 3.5, 14, 'gx', 5.5],
      [10.5, -5, 2.5, 4.5, 16, 'gx', 6.5],  // east wing
      [5.5, 9, 1.8, 1.8, 20, 'spire', 7],   // slim turret
    ];
    let uOff = 0;
    for (const [lx0, lz0, hx0, hz0, fl, roof, rh0] of towerSegs) {
      const lx = sc(lx0), lz = sc(lz0), hx = sc(hx0), hz = sc(hz0), rh = sc(rh0);
      const F = (a, b) => Ft(lx + a, lz + b), top = tBase + b15 + fl * ST, k = hash2(lx0 * 3, lz0 * 5);
      boxWalls(gTower, F, hx, hz, tBase, top, PAL.cream, [TT[0], TT[1]], { u0: uOff, vBase: tBase + b15 });
      uOff += 0.375;
      boxWalls(gStruct, F, hx + sc(0.3), hz + sc(0.3), top - sc(0.6), top, PAL.cream2, [1, 1]);            // cornice band
      if (roof === 'gx') gableRoof(gCopper, F, hx, hz, top, rh, cu(k), PAL.cream, sc(0.6), gStruct);
      else if (roof === 'gz') gableRoof(gCopper, rot(F, Math.PI / 2), hz, hx, top, rh, cu(k), PAL.cream, sc(0.6), gStruct);
      else if (roof === 'spire') { hipRoof(gCopper, F, hx, hz, top, rh, cu(k), sc(0.35)); solidBox(gStruct, F, 0, 0, 0.12, 0.12, top + rh - 0.3, top + rh + 2.2, PAL.copperDark); }
      else hipRoof(gCopper, F, hx, hz, top, rh, cu(k), sc(0.6), 1);
    }
    const tTop = tBase + b15 + 18 * ST;
    // copper dormers on the core's long roof slopes (the château look)
    for (const [lz, sgn] of [[-7, -1], [0, -1], [7, -1], [-5, 1], [5, 1]]) {
      const F = rot((a, b) => Ft(sc(sgn * 5.2) + a, sc(lz) + b), sgn > 0 ? 0 : Math.PI);
      boxWalls(gStruct, F, sc(1.2), sc(1.4), tTop, tTop + sc(2.6), PAL.cream, [1, 1]);
      gableRoof(gCopper, F, sc(1.2), sc(1.4), tTop + sc(2.6), sc(1.8), cu(0.6), PAL.cream, sc(0.2), gStruct);
    }
    // balcony stacks on the lake faces: per-floor slabs with rails, framed by full-height piers ("balcony columns")
    let nBalc = 0;
    const balconyStack = (F, w, fl0, fl1) => { // F: local +x = outward from the wall, origin on the wall face
      const O = F(0, 0), X1 = F(1, 0), ox = X1[0] - O[0], oz = X1[1] - O[1], A = F(1.58, -w / 2), B = F(1.58, w / 2);
      for (let f = fl0; f <= fl1; f++) {
        const y = tBase + b15 + f * ST - 0.25;
        solidBox(gStruct, F, 0.8, 0, 0.8, w / 2, y, y + 0.22, PAL.cream2, PAL.cream);
        for (const sg of [1, -1]) // rail front (both sides), a pale glass-grey band
          gStruct.face([[A[0], y + 0.22, A[1]], [B[0], y + 0.22, B[1]], [B[0], y + 1.15, B[1]], [A[0], y + 1.15, A[1]]], [0.78, 0.8, 0.8], [ox * sg, 0, oz * sg]);
        nBalc++;
      }
      for (const sg of [-1, 1]) solidBox(gStruct, F, 0.9, sg * (w / 2 + 0.2), 0.9, 0.2, tBase + b15 - 0.3, tBase + b15 + (fl1 + 1) * ST - 0.6, PAL.cream); // piers
    };
    if (Q.detail) {
      const face = (lx, lz, outAng) => rot((a, b) => Ft(sc(lx) + a, sc(lz) + b), outAng);
      balconyStack(face(-14, 1.5, Math.PI), 3.0, 1, 15);   // west wing, lake face
      balconyStack(face(-14, 6.5, Math.PI), 3.0, 1, 15);
      balconyStack(face(-13, -9, Math.PI), 3.0, 1, 12);
      balconyStack(face(-9, -3.3, Math.PI), 2.6, 1, 16);   // core, between the west wings
      balconyStack(face(-2.5, 24, Math.PI / 2), 3.0, 1, 14); // south steps, facing the marina
      balconyStack(face(4.5, 24, Math.PI / 2), 3.0, 1, 14);
      balconyStack(face(2, 30.5, Math.PI / 2), 3.4, 1, 11);
    }
    // glazed lobby / ballroom wing at the spit tip: cream base storey, two storeys of curtain glass, copper gable
    {
      const F = (a, b) => Ft(a, sc(37) + b), hx = sc(12), hz = sc(7), y0 = baseY(F, hx, hz);
      boxWalls(gTower, F, hx, hz, y0, y0 + sc(4.2), PAL.cream, [TT[0], TT[1]], { vBase: y0, u0: 0.125 });
      boxWalls(gGlass, F, hx - sc(0.4), hz - sc(0.4), y0 + sc(4.2), y0 + sc(11.4), PAL.glassBlue, CT, { vBase: y0 + sc(4.2) });
      solidBox(gStruct, F, 0, 0, hx + sc(0.5), hz + sc(0.5), y0 + sc(11.4), y0 + sc(12.2), PAL.cream2);
      gableRoof(gCopper, rot(F, Math.PI / 2), hz, hx, y0 + sc(12.2), sc(6), cu(0.3), PAL.cream, sc(0.7), gStruct);
      reg(...F(0, 0), hx, hz, 0);
    }
    // podium (lobby/convention wing) round the tower base, its west and east eaves in copper
    boxWalls(gTower, (a, b) => Ft(a, b + sc(1)), sc(14), sc(29), tBase, tBase + sc(9.5), PAL.cream, [TT[0], TT[1]], { vBase: tBase + b15 });
    hipRoof(gCopper, (a, b) => Ft(a - sc(10.5), b + sc(1)), sc(3.5), sc(27), tBase + sc(9.5), sc(4), cu(0.2), sc(0.5));
    hipRoof(gCopper, (a, b) => Ft(a + sc(10.5), b + sc(1)), sc(3.5), sc(27), tBase + sc(9.5), sc(4), cu(0.4), sc(0.5));
    reg(tw.x, tw.z + sc(1), sc(14), sc(30), 0);
    glows.push(tw.x, tTop + sc(10.8), tw.z); glowCols.push(1.0, 0.1, 0.06); // aviation light on the ridge
    // Park Tower (older, lower, along the shore road) and the plaza wing
    const pt = P.parkTower, Fp = frame(pt.x, pt.z, -0.17), pBase = baseY(Fp, sc(24), sc(8));
    boxWalls(gTower, Fp, sc(24), sc(8), pBase, pBase + b15 + 7 * ST, PAL.cream, [TT[0], TT[1]], { vBase: pBase + b15, u0: 0.25 });
    boxWalls(gStruct, Fp, sc(24.3), sc(8.3), pBase + b15 + 7 * ST - 0.6, pBase + b15 + 7 * ST, PAL.cream2, [1, 1]);
    hipRoof(gCopper, Fp, sc(24), sc(8), pBase + b15 + 7 * ST, sc(6.5), cu(0.5), sc(0.7));
    for (const lx of [-12, 12]) gableRoof(gCopper, rot((a, b) => Fp(sc(lx) + a, sc(8.6) + b), Math.PI / 2), sc(1.6), sc(4), pBase + b15 + 7 * ST - sc(1), sc(5.5), cu(0.8), PAL.cream, sc(0.3), gStruct); // street-side gables
    reg(pt.x, pt.z, sc(24), sc(8), -0.17);
    const pl = P.plaza, Fq = frame(pl.x, pl.z, -0.17), qBase = baseY(Fq, sc(12), sc(7));
    boxWalls(gTower, Fq, sc(12), sc(7), qBase, qBase + b15 + 3 * ST, PAL.cream, [TT[0], TT[1]], { vBase: qBase + b15 });
    gableRoof(gCopper, Fq, sc(12), sc(7), qBase + b15 + 3 * ST, sc(5.5), cu(0.1), PAL.cream, sc(0.5), gStruct);
    reg(pl.x, pl.z, sc(12), sc(7), -0.17);
    // parking garage (5 open decks)
    const ga = P.garage, Fg = frame(ga.x, ga.z, -0.17), gB = baseY(Fg, sc(24), sc(16));
    boxWalls(gGarage, Fg, sc(24), sc(16), gB, gB + sc(0.4 + 5 * 3.2), [1, 1, 1], [sc(64), sc(25.6)], { top: true, topColor: col(0x8c8a84), vBase: gB + sc(0.4) });
    reg(ga.x, ga.z, sc(24), sc(16), -0.17);

    siteEnd('resort', resortMark);
    // ---------------- floating boardwalk, marina, slips, boats ----------------------------------------
    const curve = new THREE.CatmullRomCurve3(boardwalkPts.map((p) => new THREE.Vector3(p.x, 0, p.z)), false, 'centripetal');
    const bwLen = curve.getLength(), nSeg = Math.max(8, Math.round(bwLen / 2));
    const bw = curve.getSpacedPoints(nSeg);
    const deckY = 0.55, halfW = 1.9;
    const marinaC = P.marina;
    const bwN = bw.map((p, i) => { // unit normal pointing INTO the marina
      const a = bw[Math.max(i - 1, 0)], b = bw[Math.min(i + 1, bw.length - 1)], tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
      let nx = -tz / l, nz = tx / l; if ((marinaC.x - p.x) * nx + (marinaC.z - p.z) * nz < 0) { nx = -nx; nz = -nz; } return [nx, nz, tx / l, tz / l];
    });
    // the marina entrance: a gap in the loop, spanned by the white arched pedestrian bridge with its two small
    // copper-roofed towers (photo _refs4/resort_archbridge.png). The boardwalk climbs stair flights on to each
    // tower and the arch crosses ~32 m of open water, clear for boats underneath. Pass 2: moved from the south
    // (open-lake) side to the loop's west run, the side that faces the sailing course, so the arch is seen
    // broadside from the route (BR.at = fraction along the boardwalk; was 0.62).
    const BR = { span: 32, tw: 2.2, stair: 9, yD: 6.4, rise: 1.7, at: 0.24 };
    const segLen = bwLen / nSeg, brHalf = BR.span / 2 + 2 * BR.tw + BR.stair;
    const brK = Math.max(4, Math.round(brHalf / segLen));
    let brC = Math.round(BR.at * (bw.length - 1));
    brC = Math.min(bw.length - 2 - brK, Math.max(brK + 1, brC));
    const inGap = (i) => i >= brC - brK && i < brC + brK;
    for (let i = 0; i < bw.length - 1; i++) {
      if (inGap(i)) continue;
      const a = bw[i], b = bw[i + 1], [nax, naz] = bwN[i], [nbx, nbz] = bwN[i + 1];
      const L = (p, n, k) => [p.x + n[0] * k, p.z + n[1] * k];
      const a0 = L(a, [nax, naz], -halfW), a1 = L(a, [nax, naz], halfW), b0 = L(b, [nbx, nbz], -halfW), b1 = L(b, [nbx, nbz], halfW);
      const plank = scalec(PAL.deckWood, 0.92 + 0.12 * hash2(i, 3));
      gStruct.face([[a0[0], deckY, a0[1]], [b0[0], deckY, b0[1]], [b1[0], deckY, b1[1]], [a1[0], deckY, a1[1]]], plank, [0, 1, 0]);
      for (const [p, q, n] of [[a0, b0, [-nax, -naz]], [a1, b1, [nax, naz]]]) {
        gStruct.face([[p[0], 0.05, p[1]], [q[0], 0.05, q[1]], [q[0], deckY, q[1]], [p[0], deckY, p[1]]], scalec(PAL.deckWood, 0.55), [n[0], 0, n[1]]);
        // white rail (two-sided thin ribbon)
        for (const sgn of [1, -1]) gStruct.face([[p[0], deckY + 0.9, p[1]], [q[0], deckY + 0.9, q[1]], [q[0], deckY + 1.05, q[1]], [p[0], deckY + 1.05, p[1]]], PAL.railWhite, [n[0] * sgn, 0.2, n[1] * sgn]);
      }
    }
    const pilings = [];
    for (let i = 0; i < bw.length; i += 5) {
      if (inGap(i) || inGap(i - 1)) continue;
      const p = bw[i], [nx, nz] = bwN[i];
      for (const sg of [-1, 1]) { const x = p.x + nx * sg * (halfW + 0.3), z = p.z + nz * sg * (halfW + 0.3); if (isW(x, z)) pilings.push({ x, y: -2.4, z, sx: 0.2, sy: 4.1, sz: 0.2 }); }
      if (i % 10 === 0) addLamp(p.x - nx * (halfW - 0.2), p.z - nz * (halfW - 0.2), deckY);
      if (i % 10 === 5) { const x = p.x - nx * (halfW + 0.3), z = p.z - nz * (halfW + 0.3); if (isW(x, z)) addAccent(x, 1.75, z, Math.abs(i - bw.length / 2) < 5); }   // pass 5: outer piling-top accents
    }
    // rail posts every ~2 m along both rails (crossed thin quads, merged; high quality only)
    if (Q.detail) for (let i = 0; i < bw.length; i++) {
      if (inGap(i) || inGap(i - 1)) continue;
      const p = bw[i], [nx, nz, tx, tz] = bwN[i];
      for (const sg of [-1, 1]) {
        const x = p.x + nx * sg * halfW, z = p.z + nz * sg * halfW;
        for (const [ux, uz] of [[tx, tz], [nx, nz]]) gStruct.face([[x - ux * 0.06, deckY, z - uz * 0.06], [x + ux * 0.06, deckY, z + uz * 0.06], [x + ux * 0.06, deckY + 1.05, z + uz * 0.06], [x - ux * 0.06, deckY + 1.05, z - uz * 0.06]], PAL.railWhite, [-uz, 0, ux]);
      }
    }
    // ---- the arched bridge and its towers
    {
      const A = bw[brC - brK], B = bw[brC + brK], cx = (A.x + B.x) / 2, cz = (A.z + B.z) / 2;
      const Lc = Math.hypot(B.x - A.x, B.z - A.z), Fb = frame(cx, cz, Math.atan2(B.z - A.z, B.x - A.x));
      const span = Math.max(20, Lc - 2 * (2 * BR.tw + BR.stair)), hs = span / 2, { yD, rise, tw: t2 } = BR;
      const white = PAL.bridgeWhite, deckC = PAL.stairGrey, hzD = 1.5;
      const yArch = (x) => yD + rise * (1 - (x / hs) ** 2);
      // arch: deck, white fascia beams both sides, soffit, two rails
      const nA = Q.detail ? 16 : 8;
      for (let k = 0; k < nA; k++) {
        const x0 = -hs + (k / nA) * span, x1 = -hs + ((k + 1) / nA) * span, y0 = yArch(x0), y1 = yArch(x1);
        const P2 = (x, y, z) => { const [wx, wz] = Fb(x, z); return [wx, y, wz]; };
        gStruct.face([P2(x0, y0 + 0.15, -hzD), P2(x1, y1 + 0.15, -hzD), P2(x1, y1 + 0.15, hzD), P2(x0, y0 + 0.15, hzD)], deckC, [0, 1, 0]);
        gStruct.face([P2(x0, y0 - 1.0, -hzD), P2(x1, y1 - 1.0, -hzD), P2(x1, y1 - 1.0, hzD), P2(x0, y0 - 1.0, hzD)], scalec(white, 0.8), [0, -1, 0]);
        for (const sg of [-1, 1]) {
          const out = (() => { const O = Fb(0, 0), Q1 = Fb(0, sg); return [Q1[0] - O[0], 0, Q1[1] - O[1]]; })();
          gStruct.face([P2(x0, y0 - 1.0, sg * hzD), P2(x1, y1 - 1.0, sg * hzD), P2(x1, y1 + 0.35, sg * hzD), P2(x0, y0 + 0.35, sg * hzD)], white, out);
          for (const [r0, r1] of [[1.0, 1.15], [0.55, 0.62]]) for (const s2 of [1, -1]) gStruct.face([P2(x0, y0 + r0, sg * (hzD - 0.05)), P2(x1, y1 + r0, sg * (hzD - 0.05)), P2(x1, y1 + r1, sg * (hzD - 0.05)), P2(x0, y0 + r1, sg * (hzD - 0.05))], white, out.map((v) => v * s2));
        }
      }
      for (const side of [-1, 1]) {
        const tx = side * (hs + t2), TF = (a, b) => Fb(tx + a, b);
        solidBox(gStruct, TF, 0, 0, t2 + 0.9, t2 + 0.9, -0.6, 1.4, PAL.concrete, scalec(PAL.concrete, 0.8));        // pier on the water
        boxWalls(gStruct, TF, t2, t2, 1.4, yD + 1.3, white, [1, 1]);                                                 // shaft
        solidBox(gStruct, TF, 0, 0, t2 + 0.25, t2 + 0.25, yD + 1.3, yD + 1.6, white);                               // lantern floor / cornice
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solidBox(gStruct, TF, a * (t2 - 0.2), b * (t2 - 0.2), 0.2, 0.2, yD + 1.6, yD + 4.4, white); // open lantern
        solidBox(gStruct, TF, 0, 0, t2 + 0.15, t2 + 0.15, yD + 4.4, yD + 4.7, white);
        gableRoof(gCopper, rot(TF, Math.PI / 2), t2 + 0.1, t2 + 0.1, yD + 4.7, 2.3, cu(0.5), white, 0.35, gStruct);   // gables face lake and marina
        solidBox(gStruct, TF, 0, 0, 0.06, 0.06, yD + 6.9, yD + 7.8, PAL.copperDark);                                 // finial
        glows.push(...(() => { const [gx, gz] = TF(0, 0); return [gx, yD + 3.2, gz]; })()); glowCols.push(1.0, 0.82, 0.55); // lantern lamp
        // stair flight from the boardwalk deck up to the tower landing (the boardwalk climbs over the entrance)
        const xs0 = side * (hs + 2 * t2 + BR.stair), xs1 = side * (hs + 2 * t2), nSt = Q.detail ? 14 : 1;
        if (nSt > 1) for (let k = 0; k < nSt; k++) {
          const xa = xs0 + (xs1 - xs0) * (k / nSt), xb = xs0 + (xs1 - xs0) * ((k + 1) / nSt), y = deckY + (yD + 0.15 - deckY) * ((k + 1) / nSt);
          solidBox(gStruct, (a, b) => Fb((xa + xb) / 2 + a, b), 0, 0, Math.abs(xb - xa) / 2, 1.1, y - 0.5, y, deckC, white);
        } else {
          const P2 = (x, y, z) => { const [wx, wz] = Fb(x, z); return [wx, y, wz]; };
          gStruct.face([P2(xs0, deckY, -1.1), P2(xs1, yD + 0.15, -1.1), P2(xs1, yD + 0.15, 1.1), P2(xs0, deckY, 1.1)], deckC, [0, 1, 0]);
          for (const sg of [-1, 1]) gStruct.face([P2(xs0, deckY - 0.4, sg * 1.1), P2(xs1, yD - 0.5, sg * 1.1), P2(xs1, yD + 0.15, sg * 1.1), P2(xs0, deckY, sg * 1.1)], white, (() => { const O = Fb(0, 0), Q1 = Fb(0, sg); return [Q1[0] - O[0], 0, Q1[1] - O[1]]; })());
        }
        for (const sg of [-1, 1]) { // stair stringer + rail, white
          const P2 = (x, y, z) => { const [wx, wz] = Fb(x, z); return [wx, y, wz]; };
          const out = (() => { const O = Fb(0, 0), Q1 = Fb(0, sg); return [Q1[0] - O[0], 0, Q1[1] - O[1]]; })();
          for (const s2 of [1, -1]) gStruct.face([P2(xs0, deckY + 0.95, sg * 1.15), P2(xs1, yD + 1.1, sg * 1.15), P2(xs1, yD + 1.25, sg * 1.15), P2(xs0, deckY + 1.1, sg * 1.15)], white, out.map((v) => v * s2));
        }
        for (const sg of [-1, 1]) pilings.push(...[0.35, 0.7].map((f) => { const [x, z] = Fb(xs0 + (xs1 - xs0) * f, sg * 1.0); return { x, y: -2.4, z, sx: 0.2, sy: 2.4 + deckY + (yD - deckY) * f, sz: 0.2 }; }));
        reg(...TF(0, 0), t2 + 1, t2 + 1, 0);
      }
      obstacles.push({ x: cx, z: cz, r: Lc / 2, what: 'marinaBridge' });
      bridgeInfo = { x: cx, z: cz, span, clearance: yD - 1.0, top: yD + 7.8 };
    }
    // obstacles for the course: circles along the boardwalk
    for (let i = 0; i < bw.length; i += 6) obstacles.push({ x: bw[i].x, z: bw[i].z, r: 6, what: 'boardwalk' });
    // slip rows inside the loop: walkways along x, covered double-slip canopies (blue) both sides
    const distToBW = (x, z) => { let m = Infinity; for (const p of bw) m = Math.min(m, Math.hypot(p.x - x, p.z - z)); return m; };
    const canopies = [], boats = [], masts = [];
    // marina polygon: the boardwalk plus the shore back to the resort spit
    const poly = bw.map((p) => [p.x, p.z]).concat(MARINA_SHORE_LL.map((ll) => { const w = W2(ll); return [w.x, w.z]; }));
    const inMarina = (x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
    let pzMin = Infinity, pzMax = -Infinity, pxMin = Infinity, pxMax = -Infinity;
    for (const [x, z] of poly) { pzMin = Math.min(pzMin, z); pzMax = Math.max(pzMax, z); pxMin = Math.min(pxMin, x); pxMax = Math.max(pxMax, x); }
    const slipRows = []; for (let z = pzMin + 16; z < pzMax - 12; z += 24.5) slipRows.push(z);
    const xA = pxMin + 4, xB = pxMax - 4;
    const office = (() => { const i = Math.round(0.3 * (bw.length - 1)), p = bw[i], [nx, nz, tx, tz] = bwN[i], d = halfW + 8, x = p.x + nx * d, z = p.z + nz * d; return { x, z, F: frame(x, z, Math.atan2(tz, tx)) }; })();
    const okWater = (x, z, m = 1.5) => isW(x, z) && D(x, z) > m && distToBW(x, z) > halfW + 2.5 && inMarina(x, z) && Math.hypot(x - office.x, z - office.z) > 12;
    const boatCols = [0xffffff, 0xf4f4f0, 0xffffff, 0xe8eef4, 0xdfe3e8, 0x2b3a55, 0x8d969e, 0xe6dcc4, 0x7a2f2a];
    const dockTop = col(0xc4c0b6), dockSide = col(0x464b52);
    for (const rz of slipRows) {
      let rowMin = Infinity, rowMax = -Infinity;
      // each row (and side) gets its own canopy height, shade and start offset, so rows don't read as one wall
      for (const side of [-1, 1]) {
        const rowH = R(3.8, 5.2), hue = 0.612 + R(-0.012, 0.012), lit = rand() < 0.2 ? R(0.24, 0.30) : R(0.32, 0.42), off = ((rand() * 3) | 0) * 9.2;
        for (let x = xA + (side > 0 ? 0 : off % 18.4); x + 9 <= xB; x += 9.2) {
        const z0 = rz + side * 1.5, z1 = rz + side * 12.5, cx = x + 4.6, cz = (z0 + z1) / 2;
        if (![[x, z0], [x + 9, z0], [x, z1], [x + 9, z1]].every(([a, b]) => okWater(a, b))) continue;
        if (rand() > 0.1) canopies.push({ x: cx, y: 0.15, z: z0, ry: side > 0 ? 0 : Math.PI, sx: 9.0, sy: rowH + R(-0.12, 0.12), sz: R(10.4, 11), c: new THREE.Color().setHSL(hue + R(-0.004, 0.004), R(0.42, 0.56), lit + R(-0.02, 0.02), THREE.SRGBColorSpace) });
        rowMin = Math.min(rowMin, x); rowMax = Math.max(rowMax, x + 9);
        // fingers between the two slips and at the sides (light deck, dark shadowed fascia)
        for (const fx of [x + 0.2, x + 4.6, x + 8.8]) solidBox(gStruct, frame(fx, (z0 + z1) / 2, 0), 0, 0, 0.45, 5.5, 0.15, 0.45, dockTop, dockSide);
        for (const bx of [x + 2.4, x + 6.8]) if (rand() < Q.slipBoatP) {
          const L = R(6, 9.5), bz = cz + side * R(-0.5, 0.8), sail = rand() < Q.slipSailP;
          boats.push({ x: bx, y: 0.05, z: bz, ry: yawTo(0, side), s: L, sy: L * (sail ? 0.85 : R(0.8, 1.0)), sz: L * 0.95, c: sail ? 0xfafafa : pick(boatCols) });
          if (sail) masts.push({ x: bx, y: 0.6, z: bz + side * L * 0.06, sx: 1, sy: L * R(1.2, 1.45), sz: 1 }); // sailboat in its slip
        }
        }
      }
      if (rowMax > rowMin) {
        // main walkway of the row, joined west to the boardwalk
        const x0 = Math.min(rowMin, bw.reduce((m, p) => (Math.abs(p.z - rz) < 8 ? Math.min(m, p.x + halfW) : m), rowMin));
        const F = frame((x0 + rowMax) / 2, rz, 0), hx = (rowMax - x0) / 2;
        solidBox(gStruct, F, 0, 0, hx, 1.4, 0.12, 0.48, dockTop, dockSide);
        for (let x = x0 + 2; x < rowMax; x += 9.2) { pilings.push({ x, y: -2.4, z: rz - 1.6, sx: 0.18, sy: 3.6, sz: 0.18 }); pilings.push({ x, y: -2.4, z: rz + 1.6, sx: 0.18, sy: 3.6, sz: 0.18 }); }
        addLamp(rowMax - 1, rz, 0.48, 3.0);
      }
    }
    // sailboats (masts) and two cruise boats along the inside of the boardwalk
    let nSail = 0;
    for (let i = Math.round(bw.length * 0.42); i < bw.length - 4 && nSail < Q.sailboats; i += 4) {
      if (inGap(i) || inGap(i + 3) || inGap(i - 3)) continue;
      const p = bw[i], [nx, nz, tx, tz] = bwN[i], x = p.x + nx * (halfW + 2.6), z = p.z + nz * (halfW + 2.6);
      if (!okWater(x, z, 1) && !(isW(x, z) && D(x, z) > 1)) continue;
      const L = R(7.5, 10.5); boats.push({ x, y: 0.05, z, ry: yawTo(tx, tz), s: L, sy: L * 0.85, sz: L * 0.9, c: 0xfafafa });
      masts.push({ x: x + tx * L * 0.08, y: 0.6, z: z + tz * L * 0.08, sx: 1, sy: L * 1.35, sz: 1 });
      nSail++;
    }
    for (const t of [0.12, 0.24]) {
      const i = Math.round(t * (bw.length - 1)), p = bw[i], [nx, nz, tx, tz] = bwN[i], x = p.x + nx * (halfW + 4.2), z = p.z + nz * (halfW + 4.2);
      if (isW(x, z)) cruiseBoat(gStruct, frame(x, z, Math.atan2(tz, tx)), t < 0.2 ? 24 : 19, t < 0.2 ? 7 : 6);
    }
    // marina office / boat-lift house on its float by the west arm (dark timber, windows, flat dark roof)
    {
      const { x, z, F } = office;
      if (isW(x, z)) {
        const timber = col(0x6e4b33), trim = col(0x2f2a26), roofC = col(0x3b3f45);
        solidBox(gStruct, F, 0, 0, 8, 6, 0.1, 0.55, dockTop, dockSide);                         // float
        boxWalls(gLow, F, 7, 5, 0.55, 4.0, timber, [28, 27.2], { vBase: 0.55 });                // boat-lift bay
        solidBox(gStruct, F, 0, 0, 7.6, 5.6, 4.0, 4.4, roofC, trim);                           // floor slab / fascia
        boxWalls(gLow, (a, b) => F(a + 1, b), 5, 4, 4.4, 7.6, col(0xe9e3d6), [28, 27.2], { vBase: 4.4, u0: 0.25 }); // office storey
        solidBox(gStruct, (a, b) => F(a + 1, b), 0, 0, 5.8, 4.8, 7.6, 7.95, roofC, trim);      // flat roof, dark trim
        for (const [a, b] of [[-7, -5], [7, -5], [7, 5], [-7, 5]]) solidBox(gStruct, F, a, b, 0.25, 0.25, 0.55, 4.0, trim); // timber posts
        obstacles.push({ x, z, r: 11, what: 'marinaOffice' });
      }
    }
    // ---------------- Hagadone HQ (REAL size): brown wood-and-glass, on pilings over the water --------------
    // Photos (_refs4/resort_lawn_marina.png, marina_hagadone.png, resort_archbridge.png left edge): three storeys
    // of dark bronze glass between deep, overhanging brown timber floor plates, the top storey set back under a
    // flat roof with plant and solar panels, standing on a forest of pilings off the resort spit, beside the
    // boardwalk's start. Placed just south-west of the spit tip, between the resort and the open lake.
    {
      const hagMark = siteMark(), hagPil0 = pilings.length;
      const tip = bw[0], hx = 17, hz = 12.5, ang = CITY_ANG;
      // slide out along the spit's water normal until the whole footprint is over water (>= 3 m from shore)
      let hcx = tip.x - 31, hcz = tip.z + 18;
      for (let k = 0; k < 12; k++) {
        const Fh0 = frame(hcx, hcz, ang);
        if ([[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz], [0, 0]].every(([a, b]) => { const [x, z] = Fh0(a, b); return isW(x, z) && D(x, z) > 3; })) break;
        hcx -= 3; hcz += 2;
      }
      const Fh = frame(hcx, hcz, ang), wood = PAL.hagWood, wood2 = PAL.hagWood2, dark = PAL.hagDark;
      if (isW(hcx, hcz)) {
        const plate = (y, ex, ez, th) => solidBox(gStruct, Fh, 0, 0, ex, ez, y, y + th, wood2, wood); // timber floor plate (lighter top, dark fascia)
        plate(1.3, hx, hz, 0.7);                                                                   // deck on the pilings
        const levels = [[2.0, 5.6, hx - 1.6, hz - 1.6, hx + 0.6, hz + 0.6], [6.7, 10.2, hx - 1.0, hz - 1.0, hx + 1.4, hz + 1.4], [11.4, 14.6, hx - 5.5, hz - 3.5, hx - 4.0, hz - 2.0]];
        for (const [g0, g1, ghx, ghz, phx, phz] of levels) {
          boxWalls(gGlass, Fh, ghx, ghz, g0, g1, PAL.glassBronze, CT, { vBase: g0 });                // bronze curtain glass
          plate(g1, phx, phz, 1.1);                                                                    // deep overhanging fascia
          for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solidBox(gStruct, Fh, a * (ghx + 0.25), b * (ghz + 0.25), 0.35, 0.35, g0, g1, dark); // corner timbers
          if (Q.detail) for (let a = -ghx + 4; a < ghx - 2; a += 4) for (const b of [-1, 1]) solidBox(gStruct, Fh, a, b * (ghz + 0.12), 0.12, 0.12, g0, g1, wood); // vertical mullion fins
        }
        solidBox(gStruct, Fh, -4, 0, 4.5, 3.5, 15.7, 17.6, scalec(dark, 1.4), dark);                // rooftop plant room
        for (let a = 2; a < 10; a += 2.4) { const P2 = (x, y, z) => { const [wx, wz] = Fh(x, z); return [wx, y, wz]; }; gStruct.face([P2(a, 15.8, -6), P2(a + 2, 15.8, -6), P2(a + 2, 16.7, 6), P2(a, 16.7, 6)], col(0x1f2c44), [0, 1, 0.3]); } // solar panels
        // diagonal timber stair from the boardwalk float up to the first floor (the photo's brown diagonal)
        { const P2 = (x, y, z) => { const [wx, wz] = Fh(x, z); return [wx, y, wz]; };
          gStruct.face([P2(hx + 1, 2.0, -hz + 2), P2(hx + 1, 0.6, -hz + 14), P2(hx + 3.2, 0.6, -hz + 14), P2(hx + 3.2, 2.0, -hz + 2)], wood2, [0, 1, 0]);
          const O = Fh(0, 0), X1 = Fh(1, 0), ux = X1[0] - O[0], uz = X1[1] - O[1];
          for (const o of [hx + 1, hx + 3.2]) { const sg = o > hx + 2 ? 1 : -1; gStruct.face([P2(o, 2.0, -hz + 2), P2(o, 0.6, -hz + 14), P2(o, 1.6, -hz + 14), P2(o, 3.0, -hz + 2)], wood, [ux * sg, 0, uz * sg]); } }
        // pilings under the deck
        const step = Q.detail ? 4.2 : 6.5;
        for (let a = -hx + 1.5; a <= hx - 1.4; a += step) for (let b = -hz + 1.5; b <= hz - 1.4; b += step) { const [x, z] = Fh(a, b); pilings.push({ x, y: -2.4, z, sx: 0.3, sy: 3.8, sz: 0.3 }); }
        const [ex, ez] = Fh(hx + 2, -hz + 2); glows.push(ex, 3.4, ez); glowCols.push(1.0, 0.78, 0.5);
        reg(hcx, hcz, hx + 1.4, hz + 1.4, ang);
        obstacles.push({ x: hcx, z: hcz, r: Math.hypot(hx, hz) + 3, what: 'hagadone' });
        hagadoneInfo = { x: hcx, z: hcz, hx, hz, ang, top: 17.6 };
      }
      siteEnd('hagadone', hagMark, pilings.length > hagPil0 ? [hagPil0, pilings.length] : null);
    }
    // marina obstacle (its slips) for the course
    { // bounding circle of the boardwalk loop (centre of its box), and the loop polygon for exact tests
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const p of bw) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2; let r = 0; for (const p of bw) r = Math.max(r, Math.hypot(p.x - cx, p.z - cz));
      obstacles.push({ x: cx, z: cz, r: r + 4, what: 'marina' });
      marinaPolygon.length = 0; for (const [x, z] of poly) marinaPolygon.push({ x, z });
    }
    // ---------------- Tubbs Hill Fire Lookout Tower (Idaho Forest Service timber cab) -------------------
    {
      const lo = P.lookout, Fl = frame(lo.x, lo.z, CITY_ANG + 0.35);
      const y0 = baseY(Fl, 3.6, 3.6);
      if (terrainOK && H(lo.x, lo.z) > 1.5) {
        const yDeck = y0 + 13.5, cedar = PAL.hagWood2, darkWood = PAL.hagWood, trim = PAL.railWhite;
        // tapered 4-leg timber bents + cross-girts
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          solidBox(gStruct, Fl, a * 2.1, b * 2.1, 0.24, 0.24, y0, y0 + 6.8, darkWood);
          solidBox(gStruct, Fl, a * 1.65, b * 1.65, 0.20, 0.20, y0 + 6.5, yDeck, cedar);
        }
        for (const yg of [y0 + 3.4, y0 + 6.8, y0 + 10.2]) {
          const sp = yg < y0 + 6.9 ? 2.1 : 1.65;
          for (const sg of [-1, 1]) {
            solidBox(gStruct, Fl, 0, sg * sp, sp, 0.14, yg, yg + 0.28, darkWood);
            solidBox(gStruct, Fl, sg * sp, 0, 0.14, sp, yg, yg + 0.28, darkWood);
          }
        }
        // interior stair spine up to catwalk
        for (let k = 0; k < 5; k++) solidBox(gStruct, Fl, 0.6, -1.2 + k * 0.5, 0.7, 0.24, y0 + k * 2.7, y0 + k * 2.7 + 0.22, PAL.deckWood);
        // cantilevered timber catwalk deck & crisp white safety railings
        solidBox(gStruct, Fl, 0, 0, 2.9, 2.9, yDeck - 0.35, yDeck, PAL.deckWood, darkWood);
        for (const sg of [-1, 1]) {
          solidBox(gStruct, Fl, 0, sg * 2.78, 2.84, 0.08, yDeck + 0.95, yDeck + 1.12, trim);
          solidBox(gStruct, Fl, sg * 2.78, 0, 0.08, 2.84, yDeck + 0.95, yDeck + 1.12, trim);
          for (let k = -2; k <= 2; k++) {
            solidBox(gStruct, Fl, k * 1.25, sg * 2.78, 0.06, 0.06, yDeck, yDeck + 1.0, trim);
            solidBox(gStruct, Fl, sg * 2.78, k * 1.25, 0.06, 0.06, yDeck, yDeck + 1.0, trim);
          }
        }
        // lookout cab: cedar wainscot + 360-degree reflective panoramic windows + pyramidal copper roof + radio mast
        boxWalls(gStruct, Fl, 1.85, 1.85, yDeck, yDeck + 1.1, cedar, [1, 1]);
        boxWalls(gGlass, Fl, 1.80, 1.80, yDeck + 1.1, yDeck + 2.9, PAL.glassBlue, CT, { vBase: yDeck + 1.1 });
        solidBox(gStruct, Fl, 0, 0, 1.98, 1.98, yDeck + 2.9, yDeck + 3.15, trim);
        hipRoof(gCopper, Fl, 2.1, 2.1, yDeck + 3.15, 1.95, cu(0.35), 0.75);
        solidBox(gStruct, Fl, 0.4, -0.4, 0.05, 0.05, yDeck + 5.0, yDeck + 7.6, PAL.postDark);
        addAccent(lo.x, yDeck + 2.1, lo.z, true);
        reg(lo.x, lo.z, 12, 12, CITY_ANG);
      }
    }

    // ---------------- NIC beach: Sunspot shack, dock, beached cats and kayaks --------------------------
    // look 14 (NIC aerials): dock straight out from a mown lawn pad (riprap edge), the beached cats and kayaks in a
    // neat row on the sand just east of it, the rental shack right behind them
    const NB = LOOK.nicBeach, dk = shorePoint(P.nicDock.x, P.nicDock.z), angD = Math.atan2(dk.nz, dk.nx);
    const wS = -dk.nz < 0 ? 1 : -1, Ex = wS * dk.nz, Ez = -wS * dk.nx;   // frame +b is west when wS = 1; (Ex, Ez) = east along the shore
    const catSpan = NB.boatsFrom + (Q.cats - 1) * NB.catGap;
    const ss = shorePoint(dk.x + Ex * (NB.boatsFrom + catSpan) * 0.5, dk.z + Ez * (NB.boatsFrom + catSpan) * 0.5);   // was P.sunspot (west of the dock)
    const Wsun = sandW(ss.x - ss.nx * 5, ss.z - ss.nz * 5) || 14;
    const sunX = ss.x - ss.nx * (Wsun + 2), sunZ = ss.z - ss.nz * (Wsun + 2), Fs = frame(sunX, sunZ, Math.atan2(ss.nz, ss.nx));
    {
      const yb = Math.max(profile(sunX, sunZ).y, ground(sunX, sunZ)) - 0.15;
      const yellow = col(0xb3322a), teal = col(0x4a4644), white = col(0xf6f4ee);   // look 14b: barn-red walls, dark roof (photo; was yellow 0xf2c84b, teal 0x2f8f9d)
      boxWalls(gStruct, Fs, 2.6, 4.2, yb, yb + 3.0, yellow, [1, 1]);
      solidBox(gStruct, Fs, 2.7, 0, 0.05, 3.2, yb + 1.0, yb + 2.1, col(0x2a2c30)); // rental window, facing the water
      hipRoof(gStruct, Fs, 2.6, 4.2, yb + 3.0, 1.6, teal, 0.5);
      // striped awning sloping toward the water
      for (let k = 0; k < 8; k++) {
        const z0 = -4 + k, F = (a, b) => Fs(a, b);
        const c = k % 2 ? white : col(0xb3322a),   /* look 14b: red/white awning (was blue 0x2a6fd6) */ A = F(2.6, z0), B = F(2.6, z0 + 1), C2 = F(4.6, z0 + 1), D2 = F(4.6, z0);
        gStruct.face([[A[0], yb + 2.8, A[1]], [B[0], yb + 2.8, B[1]], [C2[0], yb + 2.2, C2[1]], [D2[0], yb + 2.2, D2[1]]], c, [0.3, 1, 0]);
        gStruct.face([[A[0], yb + 2.8, A[1]], [B[0], yb + 2.8, B[1]], [C2[0], yb + 2.2, C2[1]], [D2[0], yb + 2.2, D2[1]]], scalec(c, 0.6), [-0.3, -1, 0]);
      }
      // open pavilion next to it (picnic shelter)
      const Fv = (a, b) => Fs(a - 1, b - wS * 12);   // look 14: east of the shack (was b + 11)
      for (const [a, b] of [[-3, -4], [3, -4], [3, 4], [-3, 4]]) solidBox(gStruct, Fv, a, b, 0.15, 0.15, yb, yb + 3.0, white);
      hipRoof(gStruct, Fv, 3.2, 4.2, yb + 3.0, 1.8, col(0x4e6b3c), 0.4);
      solidBox(gStruct, Fs, 4.8, -5.5, 0.06, 0.6, yb + 1.6, yb + 2.6, white); // sign board
      reg(sunX, sunZ, 5, 6, 0); footprints[footprints.length - 1].drape = true;          // shack: the drape carries its contact AO
      reg(...Fv(0, 0), 3.5, 4.5, 0); footprints[footprints.length - 1].drape = true;     // open pavilion: sand under the roof
      // contact AO: a dark skirt round the walls, the shade under the awning and the pavilion roof, the four posts
      const angS = Math.atan2(ss.nz, ss.nx), rect = (F, a, b, hx, hz, k, rIn, rOut) => { const [cx, cz] = F(a, b); contact.push({ cx, cz, ang: angS, hx, hz, k, rIn, rOut }); };
      rect(Fs, 0, 0, 2.6, 4.2, 0.55, 0.2, 1.3);
      rect(Fs, 3.6, 0, 1.0, 4.0, 0.3, 0.4, 0.8);
      rect(Fv, 0, 0, 3.0, 4.0, 0.28, 1.4, 1.6);
      for (const [a, b] of [[-3, -4], [3, -4], [3, 4], [-3, 4]]) rect(Fv, a, b, 0.15, 0.15, 0.45, 0.05, 0.4);
      // pass 5: two warm lanterns under the awning, toward the water
      { const [x, z] = Fs(3.4, -2.5); addAccent(x, yb + 2.35, z, true); const [x2, z2] = Fs(3.4, 2.5); addAccent(x2, yb + 2.35, z2); }
    }
    // NIC dock: out from the shore with an L at the end
    let padDef = null;
    {
      const F = frame(dk.x, dk.z, angD), len = 46;
      { // look 14: lawn pad (a: seaward, b: west via wS) and its low riprap edge
        const Wd = sandW(dk.x - dk.nx * 4, dk.z - dk.nz * 4) || 18, a0 = -(Wd + 1), a1 = -1.6, b0 = -3, b1 = NB.padW;
        const ca = (a0 + a1) / 2, cb = wS * (b0 + b1) / 2, ha = (a1 - a0) / 2, hb = (b1 - b0) / 2, [pcx, pcz] = F(ca, cb);
        padDef = { cx: pcx, cz: pcz, ang: angD, ha, hb };
        reg(pcx, pcz, ha, hb, angD);
        let sd = 0x5eed14; const rr = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);   // own stream: the scene's rand() draws stay
        const rock = col(NB.riprap), edge = [];
        for (let b = b0 - 0.4; b <= b1 + 0.4; b += 0.85) edge.push([a1 + 0.35 + 0.25 * rr(), b]);           // seaward edge
        for (let a = a0 + 1; a < a1; a += 0.9) edge.push([a, b1 + 0.45 + 0.2 * rr()]);                      // west end
        for (const [a, b] of edge) {
          const [x, z] = F(a, wS * b), pr = profile(x, z), y = Math.max(pr.y, ground(x, z)), Fr = frame(x, z, angD + (rr() - 0.5) * 1.2);
          const r = 0.3 + 0.28 * rr();
          solidBox(gStruct, Fr, 0, 0, r, r * (0.75 + 0.5 * rr()), y - 0.35, y + 0.18 + 0.32 * rr(), scalec(rock, 0.7 + 0.45 * rr()), scalec(rock, 0.55 + 0.3 * rr()));
        }
      }
      solidBox(gStruct, F, len / 2 - 2, 0, len / 2, 1.3, 0.1, 0.62, PAL.deckWood);
      solidBox(gStruct, F, len - 1.2, 9, 1.3, 10, 0.1, 0.62, PAL.deckWood);
      for (let k = 2; k <= len; k += 6) for (const sg of [-1, 1]) { const [x, z] = F(k, sg * 1.5); if (isW(x, z)) pilings.push({ x, y: -2.4, z, sx: 0.18, sy: 3.4, sz: 0.18 }); }
      for (let k = 0; k <= 18; k += 6) { const [x, z] = F(len + 0.3, k); pilings.push({ x, y: -2.4, z, sx: 0.18, sy: 3.4, sz: 0.18 }); }
      for (let k = 8; k <= len; k += 12) { const [x, z] = F(k, -1.5); if (isW(x, z)) addAccent(x, 1.1, z); }   // pass 5: piling-top accents
      { const [x, z] = F(len + 0.3, 6); addAccent(x, 1.1, z, true); const [x2, z2] = F(len + 0.3, 18); addAccent(x2, 1.1, z2); }
      const [lx, lz] = F(len - 1, 18); addLamp(lx, lz, 0.62, 3.0);
      const [mx, mz] = F(len * 0.5, 1.1); addLamp(mx, mz, 0.62, 3.0);
      obstacles.push({ x: F(len - 1, 9)[0], z: F(len - 1, 9)[1], r: 14, what: 'nicDock' });
      // a couple of small boats tied up
      for (const [a, b, along] of [[len - 6, 3.4, true], [len + 3.6, 13, false]]) { const [x, z] = F(a, b); if (isW(x, z)) boats.push({ x, y: 0.03, z, ry: along ? yawTo(dk.nx, dk.nz) : yawTo(-dk.nz, dk.nx), s: 5.5, c: 0xffffff }); }
    }
    // beached catamarans (bows to the water = into the onshore wind, sails up and luffing) and kayaks
    const cats = [], kayaks = [];
    const catCols = [0xff3a2a, 0x1e7bff, 0xffc21a, 0x16b34a, 0xff7a1a, 0xc0309a];
    for (let k = 0; k < Q.cats; k++) {
      const at = (off) => { const sp = shorePoint(dk.x + Ex * off, dk.z + Ez * off), Wl = sandW(sp.x - sp.nx * 4, sp.z - sp.nz * 4) || 14; return { sp, Wl }; };   // look 14: east of the dock
      let { sp, Wl } = at(NB.boatsFrom + k * NB.catGap);
      R(0.35, 0.6); const fd = 0.42;   // look 14: one row (draw kept)
      let d = Wl * fd, x = sp.x - sp.nx * d, z = sp.z - sp.nz * d;
      if (D(x, z) > -1.5) continue;
      const ry0 = 0.1 * R(-0.12, 0.12); // look 14: near-square to the shore (random draws as before)
      // keep ≥ 6 m between beached cats (hulls 2.3 m apart; the curving shore bunched some): slide west along the beach
      for (let t = 1; t <= 4 && cats.some((c) => Math.hypot(c.x - x, c.z - z) < 6); t++) {
        ({ sp, Wl } = at(NB.boatsFrom + k * NB.catGap + t * 2)); d = Wl * fd; x = sp.x - sp.nx * d; z = sp.z - sp.nz * d;
      }
      if (D(x, z) > -1.5 || cats.some((c) => Math.hypot(c.x - x, c.z - z) < 6)) continue;
      cats.push({ x, y: profile(x, z).y + 0.02, z, ry: yawTo(sp.nx, sp.nz) + ry0, s: 1, c: catCols[k % catCols.length] });
    }
    const kayCols = [0xff3b2f, 0xffd21a, 0xff8a00, 0x1d8cff, 0x2fc24a, 0xff4f9a, 0x00b8c8];
    for (let k = 0; k < Q.kayaks; k++) {
      const kOff = (k2) => catSpan + 5 + k2 * NB.kayakGap;   // look 14: right after the cats
      const at = (off) => { const sp = shorePoint(dk.x + Ex * off, dk.z + Ez * off), Wl = sandW(sp.x - sp.nx * 4, sp.z - sp.nz * 4) || 14; return { sp, Wl }; };
      let { sp, Wl } = at(kOff(k));
      R(0.25, 0.45); const fd = 0.24;   // look 14: one row (draw kept)
      let d = Wl * fd, x = sp.x - sp.nx * d, z = sp.z - sp.nz * d;
      if (D(x, z) > -1) continue;
      const L = R(3.4, 4.4), ry0 = 0.1 * R(-0.25, 0.25), szK = R(0.95, 1.1); // look 14: square to the shore (random draws as before)
      // ≥ 2 m between kayak centres (the curving shore bunched some into each other): slide east along the beach
      for (let t = 1; t <= 6 && kayaks.some((c) => Math.hypot(c.x - x, c.z - z) < 2); t++) {
        ({ sp, Wl } = at(kOff(k) + t * 0.8)); d = Wl * fd; x = sp.x - sp.nx * d; z = sp.z - sp.nz * d;
      }
      if (D(x, z) > -1 || kayaks.some((c) => Math.hypot(c.x - x, c.z - z) < 2)) continue;
      kayaks.push({ x, y: profile(x, z).y + 0.02, z, ry: yawTo(sp.nx, sp.nz) + ry0, sx: L, sy: L, sz: L * szK, c: kayCols[k % kayCols.length] });
    }
    // contact AO under the props (instance rotation.y = θ ⇔ frame angle −θ): each cat's two hull keels (dark, narrow)
    // inside the softer shade of its trampoline; each kayak's hull outline
    for (const c of cats) {
      const F = frame(c.x, c.z, -c.ry), at = (a, b, hx, hz, k, rIn, rOut) => { const [cx, cz] = F(a, b); contact.push({ cx, cz, ang: -c.ry, hx, hz, k, rIn, rOut }); };
      at(0.05, -1.1, 2.45, 0.17, 0.6, 0.1, 0.5); at(0.05, 1.1, 2.45, 0.17, 0.6, 0.1, 0.5);
      at(-0.6, 0, 1.2, 1.0, 0.3, 0.5, 0.9);
    }
    for (const kq of kayaks) contact.push({ cx: kq.x, cz: kq.z, ang: -kq.ry, hx: kq.sx * 0.47, hz: kq.sz * 0.09, k: 0.55, rIn: 0.08, rOut: 0.35 });
    aoInfo = buildContactAO(contact);

    // ---------------- NIC campus, downtown, houses -----------------------------------------------------
    const CITY = CITY_ANG;
    const wallCols = {
      campus: [0xc4b196, 0xaa8166, 0x945744, 0xccc2ab, 0x8e644f],
      down: [0xd3c9b7, 0x9e634e, 0xc6b89d, 0xb8b2a7, 0x8c5646, 0xded7c8, 0x84817b, 0xb49474],
      house: [0xded8cc, 0xc8c0aa, 0x96a6b2, 0xb8a080, 0xd4ccb8, 0x8d9b7e, 0xc2b192],
    };
    const roofCols = [PAL.roofGrey, PAL.roofDark, PAL.roofBrown, col(0x6b6e70)];
    function building(x, z, hx, hz, ang, floors, wall, roofKind, roofC, storey = 3.4) {
      const k = floors * storey > 15 ? BIG_SCALE : 1; // skyline buildings scale with the terrain
      hx *= k; hz *= k; storey *= k;
      const F = frame(x, z, ang), y0 = baseY(F, hx, hz), y1 = y0 + 0.4 * k + floors * storey;
      boxWalls(gLow, F, hx, hz, y0, y1, col(wall), [28 * k, 27.2 * k], { u0: ((rand() * 8) | 0) / 8, vBase: y0 + 0.4 * k });
      if (roofKind === 'flat') {
        gStruct.face([[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([a, b]) => { const [px, pz] = F(a, b); return [px, y1, pz]; }), roofC, [0, 1, 0]);
        boxWalls(gStruct, F, hx, hz, y1, y1 + 0.7, scalec(col(wall), 0.85), [1, 1]); // parapet
        if (hx * hz > 150) solidBox(gStruct, F, R(-hx / 2, hx / 2), R(-hz / 2, hz / 2), 1.6, 1.2, y1, y1 + 1.6, col(0x9a9a98)); // HVAC
      } else if (roofKind === 'gable') gableRoof(gStruct, F, hx, hz, y1, Math.min(hx, hz) * 0.8, roofC, col(wall));
      else hipRoof(gStruct, F, hx, hz, y1, Math.min(hx, hz) * 0.6, roofC, 0.5);
      reg(x, z, hx, hz, ang);
      if (floors >= 2 && rand() < 0.3) { const [gx, gz] = F(hx * 0.6, hz + 0.4); glows.push(gx, y0 + 3.5, gz); glowCols.push(1.0, 0.75, 0.45); } // entrance light
    }
    const lawnRects = [ // [x0, x1, z0, z1] (world, scaled)
      [600, 850, -345, -228], [495, 590, -300, -210], [868, 955, -262, -205],
    ].map((r) => r.map((v) => v * K));
    const inLawn = (x, z, pad = 0) => lawnRects.some(([a, b, c, d]) => x > a - pad && x < b + pad && z > c - pad && z < d + pad);
    // softer lawn outline: trim a noisy margin inside each rect
    const inLawnSoft = (x, z) => lawnRects.some(([a, b, c, d]) => { const m = Math.min(x - a, b - x, z - c, d - z); return m > 9 * vnoise(x / 17 + 2, z / 17); });
    function scatter(n, box, minShore, sizeFn, place, tries = 40) {
      let made = 0;
      for (let t = 0; t < n * tries && made < n; t++) {
        const x = R(box[0], box[1]) * K, z = R(box[2], box[3]) * K, s = sizeFn(), F = frame(x, z, s.ang);
        if (H(x, z) > 26) continue;
        if (inLawn(x, z, Math.max(s.hx, s.hz)) || !fpFree(x, z, Math.hypot(s.hx, s.hz) + 3)) continue;
        if (!onLand(F, s.hx, s.hz, minShore)) continue;
        place(x, z, s); made++;
      }
      return made;
    }
    // real footprints (lidar height + OSM/Overture outline), when assets/cda-buildings.json has loaded; falls
    // back to the random box scatter below (and used to be the only path) when it hasn't, or has no entries
    // for this region. Caps at a per-quality budget since real coverage runs far denser than the old scatter
    // counts (NIC campus alone has dozens of real buildings vs. the old Q.campus of 6-9).
    const REAL_CAP = { campus: { high: 90, low: 30 }, downtown: { high: 180, low: 60 }, houses: { high: 110, low: 36 } };
    function placeReal(name) {
      const list = realBuildings && realBuildings.regions && realBuildings.regions[name];
      if (!list || !list.length) return null;
      const cap = REAL_CAP[name][Q === QUALITY.low ? 'low' : 'high'];
      let made = 0;
      for (const b of list) {
        if (made >= cap) break;
        const x = b.x * K, z = b.z * K, F = frame(x, z, b.ang);
        if (H(x, z) > 26) continue;
        if (inLawn(x, z, Math.max(b.hx, b.hz)) || !fpFree(x, z, Math.hypot(b.hx, b.hz) + 2)) continue;
        if (!onLand(F, b.hx, b.hz, 4)) continue; // real footprint: trust the data, just a small margin
        const wall = pick(b.cat === 'residential' ? wallCols.house : b.cat === 'civic' ? wallCols.campus : wallCols.down);
        const storey = Math.max(2.2, (b.eave - 0.4) / Math.max(1, b.floors)); // reproduces the real eave height
        building(x, z, b.hx, b.hz, b.ang, b.floors, wall, b.roof, pick(roofCols), storey);
        made++;
      }
      return made;
    }
    const nCampus = placeReal('campus') ?? scatter(Q.campus, [170, 600, -480, -290], 45, () => ({ hx: R(12, 28), hz: R(8, 15), ang: CITY + (rand() < 0.5 ? 0 : Math.PI / 2) }),
      (x, z, s) => building(x, z, s.hx, s.hz, s.ang, rand() < 0.6 ? 2 : 3, pick(wallCols.campus), rand() < 0.75 ? 'flat' : 'hip', pick(roofCols)));
    // a modern residential high-rise west of the resort (reflective curtain glass), then the low-rise downtown grid
    {
      const x = 903 * K, z = -300 * K, F = frame(x, z, CITY);
      const k = BIG_SCALE, hx = 11 * k, hz = 9 * k;
      if (onLand(F, hx, hz, 20) && fpFree(x, z, 16 * k)) {
        const y0 = baseY(F, hx, hz), y1 = y0 + (0.4 + 13 * 3.4) * k;
        boxWalls(gGlass, F, hx, hz, y0, y1, PAL.glassBlue, CT, { vBase: y0 + 0.4 * k });
        solidBox(gStruct, F, 0, 0, hx + 0.35 * k, hz + 0.35 * k, y1, y1 + 1.1 * k, PAL.cream2, PAL.roofGrey);
        reg(x, z, hx, hz, CITY);
      }
    }
    const nDown = placeReal('downtown') ?? scatter(Q.downtown, [790, 1180, -560, -245], 30, () => ({ hx: R(7, 16), hz: R(7, 13), ang: CITY }),
      (x, z, s) => {
        const near = smooth(-420, -300, z / K), f = 1 + ((rand() * (1.5 + 3 * near)) | 0) + (rand() < 0.08 ? 3 : 0);
        building(x, z, s.hx, s.hz, s.ang, f, pick(wallCols.down), rand() < 0.8 ? 'flat' : 'gable', pick(roofCols));
      });
    const nHouse = placeReal('houses') ?? scatter(Q.houses, [430, 880, -540, -335], 80, () => ({ hx: R(5, 7.5), hz: R(4, 6), ang: CITY + (rand() < 0.5 ? 0 : Math.PI / 2) }),
      (x, z, s) => building(x, z, s.hx, s.hz, s.ang, rand() < 0.5 ? 1 : 2, pick(wallCols.house), 'gable', pick(roofCols), 3.0));
    // City Park: band shell and restrooms
    {
      const cp = P.cityPark, F = frame(cp.x + 18, cp.z - 25 * K, CITY);
      if (onLand(F, 6, 4, 25)) { const y = baseY(F, 6, 4); boxWalls(gStruct, F, 6, 4, y, y + 4.5, col(0xe9e4d8), [1, 1]); hipRoof(gStruct, F, 6, 4, y + 4.5, 2.4, col(0x4d6a43), 0.8); reg(...F(0, 0), 6, 4, CITY); }
      const F2 = frame(cp.x - 70 * K, cp.z + 10 * K, CITY);
      if (onLand(F2, 4, 3, 20)) { const y = baseY(F2, 4, 3); boxWalls(gStruct, F2, 4, 3, y, y + 3.2, col(0xb9a68a), [1, 1]); gableRoof(gStruct, F2, 4, 3, y + 3.2, 1.6, PAL.roofBrown, col(0xb9a68a)); reg(...F2(0, 0), 4, 3, CITY); }
    }

    // ---------------- shore drape: sand, berm and lawns (one indexed mesh) ----------------------------
    const gShore = new Geo();
    let shoreCells = 0;
    function grid(x0, x1, z0, z1, cell, vertFn) {
      const nx = Math.ceil((x1 - x0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1, id = new Int32Array(nx * nz).fill(-1);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const x = x0 + i * cell, z = z0 + j * cell, v = vertFn(x, z);
        if (v) id[j * nx + i] = gShore.vert(x, v.y, z, 0, 1, 0, x / 4, z / 4, v.c);
      }
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const a = id[j * nx + i], b = id[j * nx + i + 1], c = id[(j + 1) * nx + i], d = id[(j + 1) * nx + i + 1];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        gShore.idx.push(a, c, b, b, c, d); shoreCells++;
      }
    }
    const bandV = (x, z) => {
      const c0 = D(x, z); if (c0 > 12 || c0 < -48) return null;
      const W = sandW(x, z); if (W < 0.5) return null;
      const pr = profile(x, z); if (pr.s > 7 || pr.s < -(pr.W + pr.Wb)) return null;
      if (inFootprint(x, z, 0.5, true)) return null;
      return pr;
    };
    grid(85 * K, 1000 * K, -455 * K, -150 * K, Q.cell, bandV);
    const lawnV = (x, z) => {
      if (!inLawnSoft(x, z) || isW(x, z) || inFootprint(x, z, 1.5)) return null;
      const s = Dblur(x, z), W = sandW(x, z), lim = W > 0.5 ? -(W + bermW(x, z)) + 1.5 : -6;
      if (s > lim) return null;
      const n = vnoise(x / 14, z / 14), stripe = (Math.floor((x * 0.985 - z * 0.174) / 6) & 1) ? 1 : 0.93;
      return { y: ground(x, z) + 0.12, c: scalec(mixc(PAL.lawn, PAL.olive, 0.25 * n + 0.1), stripe) };
    };
    for (const [a, b, c, d] of lawnRects) grid(a, b, c, d, Q.cell * 1.6, lawnV);
    if (padDef) { // look 14: the dock's lawn pad: bright mown grass in stripes along the dock, just over the sand
      const { cx, cz, ang, ha, hb } = padDef, ca = Math.cos(ang), sa = Math.sin(ang), R0 = Math.hypot(ha, hb) + 2, green = col(NB.lawnPad);
      grid(cx - R0, cx + R0, cz - R0, cz + R0, 1.0, (x, z) => {
        const dx = x - cx, dz = z - cz, a = dx * ca + dz * sa, b = -dx * sa + dz * ca;
        if (Math.abs(a) > ha + 0.7 || Math.abs(b) > hb + 0.7) return null;
        const pr = profile(x, z), st = (Math.floor(b / 3) & 1) ? 1 : 0.9, n = vnoise(x / 9, z / 9);
        return { y: Math.max(pr.y, ground(x, z)) + 0.1, c: scalec(mixc(green, PAL.lawn, 0.25 * n), st) };
      });
    }
    const shoreGeo = gShore.build(); shoreGeo.computeVertexNormals();
    if (shoreGeo.index) addMesh('landmarks.shore', shoreGeo, M.shore, { cast: false, receive: true });

    // ---------------- trees & shoreline props: pines, park firs + deciduous, shoreline shrubs, riprap ----
    const pines = [], firs = [], decid = [], shrubs = [], riprap = [];
    for (let t = 0; t < 3000 && pines.length < Q.pines; t++) {
      const onSpit = t % 3 !== 2, x = (onSpit ? R(120, 330) : R(330, 600)) * K, z = (onSpit ? R(-430, -262) : R(-300, -232)) * K;
      const s = Dblur(x, z), W = sandW(x, z);
      if (s > -(W + 3) || s < -95 || isW(x, z) || inFootprint(x, z, 4) || inLawn(x, z, 2)) continue;
      if (!onSpit && rand() < 1 - LOOK.nicBeach.behindKeep) continue;   // look 14: thin behind the beach/dock (was keep 0.5)
      if (pines.some((p) => Math.hypot(p.x - x, p.z - z) < 5)) continue;
      const h = R(17, 33) * NB.pineTall, c = conferTint(rand, R(0.84, 1.16)), sl = NB.pineSlim;   // look 14: taller, slender
      pines.push({ x, y: ground(x, z) - 0.3, z, ry: R(0, 6.28), sx: h * R(0.8, 1.1) * sl, sy: h, sz: h * R(0.8, 1.1) * sl, c });
    }
    const maxPark = Math.round(Q.decid * 0.65);
    for (let t = 0; t < 2200 && (firs.length + decid.length) < maxPark; t++) {
      const r = t % 4 === 3 ? lawnRects[2] : lawnRects[0], x = R(r[0], r[1]), z = R(r[2], r[3]);
      if (isW(x, z) || inFootprint(x, z, 3) || Dblur(x, z) > -(sandW(x, z) + 6)) continue;
      if (firs.some((p) => Math.hypot(p.x - x, p.z - z) < 6.5) || decid.some((p) => Math.hypot(p.x - x, p.z - z) < 6.5)) continue;
      if (rand() < 0.48) {
        const h = R(12, 23) * 1.12, c = conferTint(rand, R(0.84, 1.16)), sl = 0.72;
        firs.push({ x, y: ground(x, z) - 0.3, z, ry: R(0, 6.28), sx: h * R(0.9, 1.15) * sl, sy: h, sz: h * R(0.9, 1.15) * sl, c });
      } else {
        const h = R(10, 18.5), sp = R(0.88, 1.22);
        const c = new THREE.Color().setRGB(R(0.84, 1.04), R(0.92, 1.08), R(0.78, 0.94));
        decid.push({ x, y: ground(x, z) - 0.25, z, ry: R(0, 6.28), sx: h * sp, sy: h, sz: h * sp, c });
      }
    }
    // scatter a few rounded broadleaf trees along the back berm behind NIC Beach for natural canopy variety
    for (let t = 0; t < 400 && decid.length < maxPark; t++) {
      const x = R(180, 595) * K, z = R(-340, -236) * K, s = Dblur(x, z), W = sandW(x, z);
      if (isW(x, z) || s > -(W + 7) || s < -(W + 42) || inFootprint(x, z, 3.5) || inLawn(x, z, 1)) continue;
      if (pines.some((p) => Math.hypot(p.x - x, p.z - z) < 5.5) || decid.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) continue;
      const h = R(9.5, 16.5), sp = R(0.9, 1.2);
      const c = new THREE.Color().setRGB(R(0.82, 1.02), R(0.90, 1.06), R(0.76, 0.92));
      decid.push({ x, y: ground(x, z) - 0.25, z, ry: R(0, 6.28), sx: h * sp, sy: h, sz: h * sp, c });
    }
    // rounded shoreline shrubs along beach berm, pavilion/shack edges, and park margins (never on clean beach sand)
    const maxShrubs = Q === QUALITY.low ? 80 : 220;
    for (let t = 0; t < 3200 && shrubs.length < maxShrubs; t++) {
      const onPark = t % 3 === 0;
      const x = onPark ? R(560, 960) * K : R(135, 590) * K;
      const z = onPark ? R(-330, -205) * K : R(-420, -225) * K;
      const s = Dblur(x, z), W = sandW(x, z);
      if (isW(x, z) || inFootprint(x, z, 2.5)) continue;
      if (onPark) {
        if (s > -(W + 2.5) || s < -(W + 32)) continue;
      } else {
        if (s > -(W + 1.5) || s < -(W + 16)) continue;
      }
      if (shrubs.some((p) => Math.hypot(p.x - x, p.z - z) < 2.4)) continue;
      const h = R(1.2, 2.8), sp = R(1.1, 1.65);
      const c = new THREE.Color().setRGB(R(0.78, 1.02), R(0.88, 1.06), R(0.74, 0.92));
      shrubs.push({ x, y: Math.max(profile(x, z).y, ground(x, z)) - 0.15, z, ry: R(0, 6.28), sx: h * sp, sy: h, sz: h * sp, c });
    }
    // sculpted granite riprap boulders along non-beach shorelines (Resort spit, City Park seawall, Tubbs coves)
    const maxRiprap = Q === QUALITY.low ? 140 : 420;
    if (terrainOK) {
      const ripSeeds = [];
      for (let gx = 680 * K; gx <= 1250 * K; gx += 7) {
        for (let gz = -310 * K; gz <= 130 * K; gz += 7) {
          if (Math.abs(D(gx, gz)) > 4.2) continue;
          const sp = shorePoint(gx, gz);
          if (sandW(sp.x, sp.z) > 0.75 || inFootprint(sp.x, sp.z, 1.6)) continue;
          if (ripSeeds.some((p) => Math.hypot(p.x - sp.x, p.z - sp.z) < 3.4)) continue;
          ripSeeds.push(sp);
        }
      }
      for (const sp of ripSeeds) {
        const clusterN = 1 + ((rand() * 2.4) | 0);
        for (let k = 0; k < clusterN && riprap.length < maxRiprap; k++) {
          const along = R(-2.2, 2.2), inOut = R(-1.3, 0.7);
          const x = sp.x + sp.nz * along - sp.nx * inOut, z = sp.z - sp.nx * along - sp.nz * inOut;
          if (sandW(x, z) > 0.9 || inFootprint(x, z, 1.2)) continue;
          const y = ground(x, z);
          if (y < -0.55 || y > 1.35) continue;
          const v = R(0.78, 1.06);
          const c = new THREE.Color().setRGB(v, v * R(0.97, 1.02), v * R(0.92, 0.98));
          riprap.push({ x, y: y - R(0.08, 0.25), z, rx: R(-0.18, 0.18), ry: R(0, 6.28), rz: R(-0.18, 0.18), sx: R(1.1, 2.7), sy: R(0.65, 1.45), sz: R(1.0, 2.3), c });
        }
      }
    }

    // ---------------- merged static meshes ------------------------------------------------------------
    addMesh('landmarks.resortFacade', gTower.build(), M.tower, { receive: true });
    addMesh('landmarks.buildings', gLow.build(), M.low, { receive: true });
    addMesh('landmarks.garage', gGarage.build(), M.garage, { receive: true });
    addMesh('landmarks.copperRoofs', gCopper.build(), M.copper, { receive: true });
    addMesh('landmarks.glass', gGlass.build(), M.glass); // opaque mirror panes (Hagadone HQ, lobby): cast + receive
    if (Q.mergeProps) { // phones: beached cats and kayaks become part of the static structures mesh (no extra draws)
      const o = new THREE.Object3D(), merge = (geo, list) => { for (const it of list) {
        o.position.set(it.x, it.y, it.z); o.rotation.set(0, it.ry || 0, 0); o.scale.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1); o.updateMatrix();
        const c = new THREE.Color(it.c ?? 0xffffff); gStruct.addGeometry(geo, o.matrix, [c.r, c.g, c.b]);
      } geo.dispose(); };
      merge(catBodyGeo(), cats.map((c) => ({ ...c, c: 0xffffff }))); merge(kayakGeo(), kayaks);
      const sailG = catSailGeo(), back = sailG.clone(); // single-sided struct material: add the back faces too
      { const ix = back.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } const nn = back.attributes.normal.array; for (let i = 0; i < nn.length; i++) nn[i] = -nn[i]; }
      merge(sailG, cats); merge(back, cats);
    }
    addMesh('landmarks.structures', gStruct.build(), M.struct); // shack, pavilion, docks, boardwalk, bridge (+ beached props on 'low')

    // ---------------- instanced parts -----------------------------------------------------------------
    addInstanced('landmarks.canopies', canopyGeo(), M.canopy, canopies);
    addInstanced('landmarks.boats', boatGeo(), M.hull, boats);
    addInstanced('landmarks.masts', (() => { const g = new THREE.BoxGeometry(0.13, 1, 0.13); g.translate(0, 0.5, 0); return g; })(), M.mast, masts, { colors: false });
    addInstanced('landmarks.pilings', (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); g.translate(0, 0.5, 0); return g; })(), M.piling, pilings, { colors: false });
    if (!Q.mergeProps) {
      addInstanced('landmarks.catBodies', catBodyGeo(), M.small, cats.map((c) => ({ ...c, c: 0xffffff })), {});
      addInstanced('landmarks.catSails', catSailGeo(), M.sail, cats);
      addInstanced('landmarks.kayaks', kayakGeo(), M.small, kayaks);
    }
    patchConiferLight(M.tree);   // pass 4: wrap/rim light + baked AO
    addInstanced('landmarks.pines', treeGeometry('ponderosa', Q.detail ? 3 : 2), M.tree, pines);   // pass 3 (was pineGeo: stacked cones)
    addInstanced('landmarks.firs', treeGeometry('fir', Q.detail ? 3 : 2), M.tree, firs);
    addInstanced('landmarks.decid', parkDecidGeo(), M.tree, decid);
    { const m = addInstanced('landmarks.shrubs', shrubGeo(), M.tree, shrubs); if (m) m.userData.noReflect = true; }
    { const m = addInstanced('landmarks.riprap', riprapGeo(), M.riprap, riprap, { cast: false, receive: true }); if (m) m.userData.noReflect = true; }
    addInstanced('landmarks.lamps', new THREE.BoxGeometry(1, 1, 1), M.lamp, lamps, { colors: false, cast: false, receive: false });
    if (glows.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(glows, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(glowCols, 3));
      g.computeBoundingSphere();
      const pts = new THREE.Points(g, glowMat); pts.name = 'landmarks.glows'; pts.layers.enable(1); pts.renderOrder = 6;
      pts.matrixAutoUpdate = false; pts.updateMatrix(); group.add(pts); built.push(g); parts['landmarks.glows'] = pts;
    }
    // pass 5: a few soft warm PointLights at the accents (high quality only); intensity 0 by day, so the light count
    // and the programs stay the same across Day/Night
    accentPts.length = 0;
    if (!lowQ) for (const a of accentLights.slice(0, 3)) {
      const L = new THREE.PointLight(0xffa058, 0, 7, 2.6); L.position.set(a.x, a.y + 0.3, a.z); L.layers.enable(1); L.castShadow = false;
      L.name = 'landmarks.accentLight'; group.add(L); accentPts.push(L);
    }

    // ---------------- named points ---------------------------------------------------------------------
    const nb = shorePoint(P.nicBeach.x, P.nicBeach.z), cpS = shorePoint(P.cityPark.x, P.cityPark.z);
    let outer = bw[0], outerD = -Infinity; for (const p of bw) { const d = D(p.x, p.z); if (d > outerD) { outerD = d; outer = p; } }
    const st = shorePoint(P.spitTip.x, P.spitTip.z);
    points.nicBeach.set(nb.x, 0, nb.z);
    points.sunspot.set(sunX, ground(sunX, sunZ), sunZ);
    points.cityPark.set(cpS.x, 0, cpS.z);
    points.cityParkLawn.set(P.cityPark.x, ground(P.cityPark.x, P.cityPark.z), P.cityPark.z);
    points.resortTower.set(tw.x, tBase + 0.4, tw.z);
    points.resortTowerTop.set(tw.x, tTop + 9 * BIG_SCALE, tw.z);
    points.boardwalk.set(outer.x, deckY, outer.z);
    points.boardwalkStart.set(bw[0].x, deckY, bw[0].z);
    points.boardwalkEnd.set(bw[bw.length - 1].x, deckY, bw[bw.length - 1].z);
    points.marina.set(marinaC.x, 0, marinaC.z);
    points.spitTip.set(st.x, 0, st.z);
    points.nicDock.set(dk.x, 0, dk.z);
    boardwalkPath.length = 0; for (const p of bw) boardwalkPath.push({ x: p.x, z: p.z });
    obstaclesOut.length = 0; obstaclesOut.push(...obstacles);
    footprintsOut.length = 0; for (const f of footprints) footprintsOut.push({ x: f.x, z: f.z, r: f.r + 4 });

    // ---------------- pass 3: night light sources for the water's stretched reflections ------------------
    // lit buildings near the shore (merged into ≤ 14 clusters, the Lake Tower and Hagadone HQ always in) and the dock
    // and boardwalk lamps (≤ 10 clusters): { x, z (local frame), y0, y1 (m), hw (half width, m), r, g, b (linear) }
    nightLightsOut.length = 0;
    {
      const bl = [];
      const addB = (x, z, hw, y0, y1, k) => {
        for (const c of bl) if (Math.hypot(c.x - x, c.z - z) < 34) {
          const w = c.k + k; c.x = (c.x * c.k + x * k) / w; c.z = (c.z * c.k + z * k) / w; c.k = w;
          c.hw = Math.min(40, Math.max(c.hw, hw) + 4); c.y1 = Math.max(c.y1, y1); return;
        }
        bl.push({ x, z, hw, y0, y1, k });
      };
      addB(tw.x, tw.z, 22, tBase + 4, tTop, 3.2);
      const cand = footprints.filter((f) => f.r > 6 && !f.drape).map((f) => ({ f, d: -D(f.x, f.z) })).filter((c) => c.d > 0 && c.d < 240).sort((a, b) => a.d - b.d);
      for (const { f, d } of cand) {
        if (bl.length >= 14 && !bl.some((c) => Math.hypot(c.x - f.x, c.z - f.z) < 34)) continue;
        const g0 = ground(f.x, f.z), tall = f.r > 22 ? 16 : f.r > 12 ? 11 : 7;
        addB(f.x, f.z, Math.min(f.r, 26), g0 + 1.5, g0 + tall, (0.35 + 0.02 * f.r) * (1 - smooth(80, 240, d)));
      }
      for (const c of bl.slice(0, 14)) {
        const k = Math.min(1.6, 0.18 + 0.32 * c.k);
        nightLightsOut.push({ x: c.x, z: c.z, y0: c.y0, y1: c.y1, hw: c.hw, r: 1.0 * k, g: 0.64 * k, b: 0.33 * k });
      }
      const lc = [];
      for (let i = 0; i < glows.length; i += 3) {
        const x = glows[i], y = glows[i + 1], z = glows[i + 2];
        const c = lc.find((q) => Math.hypot(q.x - x, q.z - z) < 30);
        if (c) { c.x = (c.x * c.n + x) / (c.n + 1); c.z = (c.z * c.n + z) / (c.n + 1); c.n++; c.hw = Math.min(16, c.hw + 2); }
        else lc.push({ x, y, z, n: 1, hw: 1.2 });
      }
      lc.sort((a, b) => b.n - a.n);
      for (const c of lc.slice(0, 10)) { const k = Math.min(1.2, 0.35 + 0.12 * c.n); nightLightsOut.push({ x: c.x, z: c.z, y0: c.y - 0.4, y1: c.y + 0.4, hw: c.hw, r: 1.0 * k, g: 0.72 * k, b: 0.42 * k }); }
    }

    // ---------------- stats ----------------------------------------------------------------------------
    let draws = 0, tris = 0, inst = 0;
    group.traverse((o) => {
      if (!(o.isMesh || o.isPoints)) return;
      draws++;
      const g = o.geometry, n = o.isPoints ? 0 : (g.index ? g.index.count : g.attributes.position.count) / 3;
      tris += n * (o.isInstancedMesh ? o.count : 1); if (o.isInstancedMesh) inst += o.count;
    });
    stats = { drawCalls: draws, triangles: Math.round(tris), instances: inst, shoreCells, buildings: footprints.length, campus: nCampus, downtown: nDown, houses: nHouse, canopies: canopies.length, boats: boats.length, cats: cats.length, kayaks: kayaks.length, pines: pines.length, firs: firs.length, decid: decid.length, shrubs: shrubs.length, riprap: riprap.length, pilings: pilings.length, lamps: lamps.length, masts: masts.length, balconies: nBalc, terrainOK, contactAO: aoInfo ? { rects: aoInfo.rects, w: aoInfo.w, h: aoInfo.h, cell: aoInfo.cell } : null };
    api.stats = stats;
    applyMode();
  }

  // ------------------------------------------------------------------------------------------------
  // unit geometries for instancing (local +x = bow / length, +y up)
  function canopyGeo() { // footprint x∈[−0.5, 0.5], z∈[0, 1]; gable roof at y≈1, four posts (scaled by instance)
    const g = new Geo(), F = frame(0, 0, 0), roof = [1, 1, 1], post = [0.62, 0.66, 0.72];
    const r0 = [-0.52, 0.93, -0.02], r1 = [0.52, 0.93, -0.02], r2 = [0.52, 0.93, 1.02], r3 = [-0.52, 0.93, 1.02], k0 = [0, 1.06, -0.02], k1 = [0, 1.06, 1.02];
    g.face([r0, k0, k1, r3], roof, [-0.4, 1, 0]); g.face([k0, r1, r2, k1], roof, [0.4, 1, 0]);
    g.face([r0, k0, r1], scalec(roof, 0.85), [0, 0, -1]); g.face([r3, r2, k1], scalec(roof, 0.85), [0, 0, 1]);
    // dark valance/fascia under the eaves (reads as a shadowed edge from the water)
    const val = [0.38, 0.38, 0.4];
    for (const [A, Bv, h] of [[r0, r3, [-1, 0, 0]], [r1, r2, [1, 0, 0]], [r0, r1, [0, 0, -1]], [r3, r2, [0, 0, 1]]]) {
      g.face([[A[0], 0.84, A[2]], [Bv[0], 0.84, Bv[2]], [Bv[0], 0.93, Bv[2]], [A[0], 0.93, A[2]]], val, h);
      g.face([[A[0], 0.84, A[2]], [Bv[0], 0.84, Bv[2]], [Bv[0], 0.93, Bv[2]], [A[0], 0.93, A[2]]], scalec(val, 0.7), [-h[0], 0, -h[2]]);
    }
    for (const [a, b] of [[-0.48, 0.02], [0.48, 0.02], [0.48, 0.98], [-0.48, 0.98]]) solidBox(g, F, a, b, 0.008, 0.012, 0, 0.93, post);
    return g.build();
  }
  function boatGeo() { // motor/sail boat, length 1; deck at y≈0.1, beam 0.34
    const g = new Geo(), white = [1, 1, 1], navy = col(0x203048), glass = col(0x2a3440), deck = col(0xd9d2c4);
    const out = [[-0.5, -0.15], [0.18, -0.17], [0.4, -0.1], [0.5, 0], [0.4, 0.1], [0.18, 0.17], [-0.5, 0.15]];
    const keel = out.map(([x, z]) => [x * 0.92, z * 0.35]);
    for (let i = 0; i < out.length; i++) {
      const [ax, az] = out[i], [bx, bz] = out[(i + 1) % out.length], [kx, kz] = keel[i], [lx, lz] = keel[(i + 1) % out.length];
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      g.face([[ax, 0.1, az], [bx, 0.1, bz], [bx, 0.03, bz], [ax, 0.03, az]], white, [mx, 0, mz]);
      g.face([[ax, 0.03, az], [bx, 0.03, bz], [lx, -0.05, lz], [kx, -0.05, kz]], navy, [mx, -0.6, mz]);
    }
    g.face(out.map(([x, z]) => [x, 0.1, z]), deck, [0, 1, 0]);
    const F = frame(0, 0, 0);
    boxWalls(g, (a, b) => F(a - 0.08, b), 0.16, 0.11, 0.1, 0.18, white, [1, 1], { top: true });
    g.face([[0.08, 0.18, -0.1], [0.08, 0.18, 0.1], [0.13, 0.13, 0.1], [0.13, 0.13, -0.1]], glass, [1, 1, 0]);
    return g.build();
  }
  function catBodyGeo() { // ~5 m beach cat, real size: hulls, trampoline, beams, mast
    const g = new Geo(), F = frame(0, 0, 0), hullC = [1, 1, 1], tramp = col(0x22262c), alu = col(0xc8ccd2);
    for (const z of [-1.1, 1.1]) {
      const pts = [[-2.4, -0.2], [1.6, -0.2], [2.5, 0], [1.6, 0.2], [-2.4, 0.2]];
      for (let i = 0; i < pts.length; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
        g.face([[ax, 0.05, z + az * 0.7], [bx, 0.05, z + bz * 0.7], [bx, 0.55, z + bz], [ax, 0.55, z + az]], hullC, [(ax + bx) / 2, 0, (az + bz) / 2]);
      }
      g.face(pts.map(([x, zz]) => [x, 0.55, z + zz]), hullC, [0, 1, 0]);
    }
    g.face([[-1.8, 0.6, -1.0], [0.6, 0.6, -1.0], [0.6, 0.6, 1.0], [-1.8, 0.6, 1.0]], tramp, [0, 1, 0]);
    g.face([[-1.8, 0.58, -1.0], [0.6, 0.58, -1.0], [0.6, 0.58, 1.0], [-1.8, 0.58, 1.0]], tramp, [0, -1, 0]);
    solidBox(g, F, 0.6, 0, 0.06, 1.15, 0.5, 0.66, alu); solidBox(g, F, -1.9, 0, 0.06, 1.15, 0.5, 0.66, alu);
    solidBox(g, F, 0.6, 0, 0.05, 0.05, 0.66, 8.4, alu);
    return g.build();
  }
  function catSailGeo() { // main + jib, white with tinted panels (instance colour multiplies)
    const g = new Geo(), main = [[0.6, 1.1], [0.6, 8.3], [-1.3, 5.0], [-1.95, 1.15]], bands = 4;
    for (let b = 0; b < bands; b++) {
      const t0 = b / bands, t1 = (b + 1) / bands, c = b % 2 ? [1, 1, 1] : [0.55, 0.55, 0.55];
      // vertical bands along the luff → leech blend: panels as horizontal slices of the quad
      const lerpP = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const a0 = lerpP(main[0], main[1], t0), a1 = lerpP(main[0], main[1], t1), l0 = lerpP(main[3], main[2], t0), l1 = lerpP(main[3], main[2], t1);
      g.face([[a0[0], a0[1], 0], [l0[0], l0[1], 0], [l1[0], l1[1], 0], [a1[0], a1[1], 0]], c, [0, 0, 1]);
    }
    g.face([[2.4, 0.65, 0], [0.75, 6.3, 0], [0.45, 1.0, 0]], [0.8, 0.8, 0.8], [0, 0, 1]);
    return g.build();
  }
  function kayakGeo() { // length 1 sit-on-top kayak
    const g = new Geo(), F = frame(0, 0, 0), top = [1, 1, 1], bot = [0.55, 0.55, 0.55], seat = col(0x2a2a2e);
    const pts = [[-0.5, 0], [-0.3, -0.09], [0.2, -0.09], [0.5, 0], [0.2, 0.09], [-0.3, 0.09]];
    for (let i = 0; i < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
      g.face([[ax, 0.08, az], [bx, 0.08, bz], [bx * 0.95, 0, bz * 0.6], [ax * 0.95, 0, az * 0.6]], bot, [(ax + bx) / 2, -0.2, (az + bz) / 2]);
    }
    g.face(pts.map(([x, z]) => [x, 0.08, z]), top, [0, 1, 0]);
    solidBox(g, F, -0.05, 0, 0.09, 0.05, 0.08, 0.1, seat);
    return g.build();
  }
  function pineGeo() { // Ponderosa pine, height 1: bare orange-brown trunk, open crown in the top half
    const g = new Geo(), trunk = PAL.trunk;
    const m = new THREE.Matrix4();
    const cyl = new THREE.CylinderGeometry(0.012, 0.022, 0.72, 6, 1, true); m.makeTranslation(0, 0.36, 0); g.addGeometry(cyl, m, trunk); cyl.dispose();
    // clumpy, slightly lopsided crown (instances get random yaw, so silhouettes differ)
    for (const [y0, y1, r, ox, oz, k] of [[0.4, 0.66, 0.16, 0.035, 0, 0.9], [0.5, 0.78, 0.15, -0.03, 0.025, 1], [0.62, 0.9, 0.12, 0.02, -0.03, 1.08], [0.76, 1.0, 0.08, 0, 0, 1.15]]) {
      const cone = new THREE.ConeGeometry(r, y1 - y0, 7, 1, false); m.makeTranslation(ox, (y0 + y1) / 2, oz); g.addGeometry(cone, m, scalec(PAL.pine, k)); cone.dispose();
    }
    return g.build();
  }
  function parkDecidGeo() { // sculpted stylized PNW park deciduous tree (maple/alder), height 1
    const g = new Geo(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const trunk = col(0x4c3726);
    const cyl = new THREE.CylinderGeometry(0.022, 0.042, 0.48, 6, 1, true); m.makeTranslation(0, 0.24, 0); g.addGeometry(cyl, m, trunk); cyl.dispose();
    for (const [bx, by, bz, rx, rz] of [[0.05, 0.44, 0.02, 0.35, -0.45], [-0.04, 0.46, -0.03, -0.4, 0.38]]) {
      const br = new THREE.CylinderGeometry(0.01, 0.018, 0.18, 5, 1, true);
      q.setFromEuler(new THREE.Euler(rx, 0, rz)); m.compose(p.set(bx, by, bz), q, s.set(1, 1, 1)); g.addGeometry(br, m, trunk); br.dispose();
    }
    const base = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
    const pos = base.attributes.position, cols = new Float32Array(pos.count * 3);
    const loC = col(0x1f3a1c), midC = col(0x375f28), hiC = col(0x557e36);
    const lobes = [[0, 0.68, 0, 0.27, 0.23, 0.27], [0.14, 0.62, 0.08, 0.21, 0.18, 0.20], [-0.14, 0.64, -0.06, 0.21, 0.18, 0.21], [0.04, 0.80, -0.09, 0.20, 0.18, 0.20], [-0.08, 0.56, 0.13, 0.19, 0.16, 0.19]];
    for (let k = 0; k < lobes.length; k++) {
      const [ox, oy, oz, sx, sy, sz] = lobes[k];
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i), t = clamp((y + 1) * 0.5, 0, 1);
        const c = t < 0.55 ? mixc(loC, midC, t / 0.55) : mixc(midC, hiC, (t - 0.55) / 0.45);
        cols[i * 3] = c[0]; cols[i * 3 + 1] = c[1]; cols[i * 3 + 2] = c[2];
      }
      base.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      q.setFromEuler(new THREE.Euler(k * 0.6, k * 1.3, 0)); m.compose(p.set(ox, oy, oz), q, s.set(sx, sy, sz));
      g.addGeometry(base, m, [1, 1, 1]);
    }
    base.dispose();
    const out = g.build(); out.computeVertexNormals(); return out;
  }
  function shrubGeo() { // low rounded faceted coastal shrub mound, height 1
    const g = new Geo(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const base = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
    const pos = base.attributes.position, cols = new Float32Array(pos.count * 3);
    const loC = col(0x1f361b), midC = col(0x3a5c28), hiC = col(0x577b34);
    const lobes = [[0, 0.42, 0, 0.36, 0.36, 0.36], [0.22, 0.32, 0.10, 0.27, 0.26, 0.26], [-0.21, 0.34, -0.09, 0.26, 0.27, 0.27], [0.03, 0.30, 0.20, 0.25, 0.24, 0.25]];
    for (let k = 0; k < lobes.length; k++) {
      const [ox, oy, oz, sx, sy, sz] = lobes[k];
      for (let i = 0; i < pos.count; i++) {
        const t = clamp((pos.getY(i) + 1) * 0.5, 0, 1);
        const c = t < 0.5 ? mixc(loC, midC, t * 2) : mixc(midC, hiC, (t - 0.5) * 2);
        cols[i * 3] = c[0]; cols[i * 3 + 1] = c[1]; cols[i * 3 + 2] = c[2];
      }
      base.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      q.setFromEuler(new THREE.Euler(k * 0.5, k * 1.7, 0)); m.compose(p.set(ox, oy, oz), q, s.set(sx, sy, sz));
      g.addGeometry(base, m, [1, 1, 1]);
    }
    base.dispose();
    const out = g.build(); out.computeVertexNormals(); return out;
  }
  function riprapGeo() { // chiseled faceted granite boulder with mossy lower collar, ~1 m unit scale
    const g = new THREE.IcosahedronGeometry(0.56, 1).toNonIndexed();
    const pos = g.attributes.position, cols = new Float32Array(pos.count * 3);
    const planes = [[0.7, 0.6, 0.3, 0.44], [-0.7, 0.5, 0.4, 0.45], [0.1, -0.8, 0.4, 0.42], [0.2, 0.5, -0.8, 0.46], [-0.4, 0.2, -0.8, 0.47]];
    const topC = col(0x88847a), midC = col(0x6e6a62), mossC = col(0x3a402c);
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i) * 0.72, z = pos.getZ(i);
      const n = 0.88 + 0.24 * Math.sin(x * 7.1 + z * 5.3) * Math.cos(y * 6.4 - x * 3.1);
      x *= n; z *= n;
      for (const [px, py, pz, d] of planes) {
        const dot = x * px + y * py + z * pz;
        if (dot > d) { const ex = dot - d; x -= px * ex * 0.72; y -= py * ex * 0.72; z -= pz * ex * 0.72; }
      }
      pos.setXYZ(i, x, y, z);
      const moss = clamp((-y - 0.02) / 0.28, 0, 1);
      const base = y > 0.08 ? mixc(midC, topC, clamp((y - 0.08) / 0.32, 0, 1)) : midC;
      const c = mixc(base, mossC, moss * 0.78);
      cols[i * 3] = c[0]; cols[i * 3 + 1] = c[1]; cols[i * 3 + 2] = c[2];
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    return g;
  }

  // ------------------------------------------------------------------------------------------------
  function applyMode() {
    const night = mode === 'night';
    // pass 3: softer windows (bloom adds the halo), varied per pane by the lit maps
    M.tower.emissiveIntensity = night ? 0.78 * LOOK.windows.maxGlow : 0;
    M.glass.emissiveIntensity = night ? 0.6 * LOOK.windows.maxGlow : 0;
    M.low.emissiveIntensity = night ? 0.66 * LOOK.windows.maxGlow : 0;
    M.garage.emissiveIntensity = night ? 0.45 : 0;
    M.lamp.emissiveIntensity = night ? 2.4 : 0;
    if (parts['landmarks.glows']) parts['landmarks.glows'].visible = night;
    for (const L of accentPts) L.intensity = night ? 7 : 0;   // pass 5: warm shoreline accents
  }
  function setMode(m) { mode = m === 'night' ? 'night' : 'day'; applyMode(); }
  function setShift(x, z) { shift.set(x || 0, z || 0); group.position.set(shift.x, 0, shift.y); group.updateMatrix(); group.updateMatrixWorld(true); }
  const SMALL = ['landmarks.catBodies', 'landmarks.catSails', 'landmarks.kayaks', 'landmarks.boats', 'landmarks.masts', 'landmarks.pilings', 'landmarks.lamps', 'landmarks.shrubs', 'landmarks.riprap'];
  function update(camera, dt = 0, m) {
    if (m && m !== mode) setMode(m);
    if (!camera) return;
    const cp = camera.getWorldPosition ? camera.getWorldPosition(_camPos) : camera.position;
    if (cp.distanceToSquared(lastCam) < 400) return;
    lastCam.copy(cp);
    // hide sub-pixel props far away (they cost draw calls and shadow-map time)
    const lx = cp.x - group.position.x, lz = cp.z - group.position.z;
    for (const n of SMALL) {
      const o = parts[n]; if (!o || !o.boundingSphere) continue;
      const c = o.boundingSphere.center, d = Math.hypot(lx - c.x, lz - c.z) - o.boundingSphere.radius;
      o.visible = d < (n === 'landmarks.boats' || n === 'landmarks.masts' ? 3500 : 2200);
    }
  }
  // bake the contact-AO rects into the R8 texture (multiplicative, smooth falloff from rIn inside to rOut outside)
  function buildContactAO(rects) {
    if (AO.uLmAO.value !== aoBlank) AO.uLmAO.value.dispose();
    AO.uLmAO.value = aoBlank; AO.uLmAOBox.value.set(0, 0, 0, 0);
    if (!rects.length) return null;
    const ext = (r) => Math.hypot(r.hx, r.hz) + r.rOut + 0.4;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const r of rects) { const e = ext(r); x0 = Math.min(x0, r.cx - e); x1 = Math.max(x1, r.cx + e); z0 = Math.min(z0, r.cz - e); z1 = Math.max(z1, r.cz + e); }
    const cell = Math.max(0.2, Math.max(x1 - x0, z1 - z0) / 1024), w = Math.ceil((x1 - x0) / cell), h = Math.ceil((z1 - z0) / cell);
    const ao = new Float32Array(w * h).fill(1);
    for (const r of rects) {
      const ca = Math.cos(r.ang), sa = Math.sin(r.ang), e = ext(r);
      const i0 = Math.max(0, Math.floor((r.cx - e - x0) / cell)), i1 = Math.min(w - 1, Math.ceil((r.cx + e - x0) / cell));
      const j0 = Math.max(0, Math.floor((r.cz - e - z0) / cell)), j1 = Math.min(h - 1, Math.ceil((r.cz + e - z0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = x0 + (i + 0.5) * cell - r.cx, dz = z0 + (j + 0.5) * cell - r.cz, lx = dx * ca + dz * sa, lz = -dx * sa + dz * ca;
        const qx = Math.abs(lx) - r.hx, qz = Math.abs(lz) - r.hz, d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
        ao[j * w + i] *= 1 - r.k * (1 - smooth(-r.rIn, r.rOut, d));
      }
    }
    const data = new Uint8Array(w * h); for (let i = 0; i < data.length; i++) data[i] = Math.round(clamp(ao[i], 0, 1) * 255);
    const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.name = 'landmarks.contactAO';
    tex.unpackAlignment = 1; tex.needsUpdate = true; // R8 rows of any width: no 4-byte row padding
    AO.uLmAO.value = tex; AO.uLmAOBox.value.set(x0, z0, 1 / (w * cell), 1 / (h * cell));
    let min = 1; for (const v of ao) min = Math.min(min, v);
    return { rects: rects.length, w, h, cell, x0, z0, min, sample: (x, z) => { const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell); return i >= 0 && j >= 0 && i < w && j < h ? data[j * w + i] / 255 : 1; } };
  }
  // how much the contact AO also darkens direct sunlight (0..1); lower it if the props' real shadows look doubled
  function setContactShadow(direct) { if (Number.isFinite(direct)) AO.uLmAODirect.value = clamp(direct, 0, 1); }
  function clearBuilt() {
    for (const o of [...group.children]) group.remove(o);
    for (const g of built) g.dispose();
    built = []; parts = {};
  }
  function refresh() { clearBuilt(); build(); for (const n of hiddenSites) setSiteHidden(n, true); setShift(shift.x, shift.y); lastCam.set(1e9, 0, 0); return api.stats; }
  // ---- drop-in sites ('resort', 'hagadone'): hide the procedural part (degenerate its triangles, zero-scale its
  // pilings) so a .glb can stand in; show it again with hide = false. Returns false for an unknown site.
  const _zm = new THREE.Matrix4().makeScale(0, 0, 0);
  function setSiteHidden(name, hide = true, { pilings: withPilings = true } = {}) {
    const sd = sites[name];
    if (!sd) return false;
    for (const [mesh, [a, b]] of Object.entries(sd.ranges)) {
      const ix = parts[mesh] && parts[mesh].geometry && parts[mesh].geometry.index;
      if (!ix) continue;
      if (hide && !sd.saved[mesh]) { sd.saved[mesh] = ix.array.slice(a, b); ix.array.fill(0, a, b); ix.needsUpdate = true; }
      else if (!hide && sd.saved[mesh]) { ix.array.set(sd.saved[mesh], a); delete sd.saved[mesh]; ix.needsUpdate = true; }
    }
    const pm = parts['landmarks.pilings'];
    if (sd.pil && pm && (withPilings || !hide)) {
      const [a, b] = sd.pil, arr = pm.instanceMatrix.array;
      if (hide && !sd.saved.pilings) { sd.saved.pilings = arr.slice(a * 16, b * 16); for (let i = a; i < b; i++) pm.setMatrixAt(i, _zm); pm.instanceMatrix.needsUpdate = true; }
      else if (!hide && sd.saved.pilings) { arr.set(sd.saved.pilings, a * 16); delete sd.saved.pilings; pm.instanceMatrix.needsUpdate = true; }
    }
    if (hide) hiddenSites.add(name); else hiddenSites.delete(name);
    return true;
  }
  // the site's extent in the landmarks group's own frame (pilings optional), or null
  function siteBox(name, { pilings: withPilings = false } = {}) {
    const sd = sites[name];
    if (!sd) return null;
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const [mesh, [a, b]] of Object.entries(sd.ranges)) {
      const g = parts[mesh] && parts[mesh].geometry;
      if (!g || !g.index) continue;
      const ix = sd.saved[mesh] || g.index.array.subarray(a, b), pos = g.attributes.position;
      for (let i = 0; i < ix.length; i++) box.expandByPoint(v.fromBufferAttribute(pos, ix[i]));
    }
    const pm = parts['landmarks.pilings'];
    if (withPilings && sd.pil && pm) {
      const m = new THREE.Matrix4(), pb = new THREE.Box3();
      if (!pm.geometry.boundingBox) pm.geometry.computeBoundingBox();
      for (let i = sd.pil[0]; i < sd.pil[1]; i++) { if (sd.saved.pilings) m.fromArray(sd.saved.pilings, (i - sd.pil[0]) * 16); else pm.getMatrixAt(i, m); box.union(pb.copy(pm.geometry.boundingBox).applyMatrix4(m)); }
    }
    return box.isEmpty() ? null : box;
  }
  function dispose() {
    disposed = true;
    clearBuilt();
    if (AO.uLmAO.value !== aoBlank) AO.uLmAO.value.dispose();
    for (const d of disposables) d.dispose && d.dispose();
    if (group.parent) group.parent.remove(group);
  }

  const V = () => new THREE.Vector3();
  const points = { nicBeach: V(), sunspot: V(), cityPark: V(), cityParkLawn: V(), resortTower: V(), resortTowerTop: V(), boardwalk: V(), boardwalkStart: V(), boardwalkEnd: V(), marina: V(), spitTip: V(), nicDock: V() };
  const boardwalkPath = [], obstaclesOut = [], footprintsOut = [], marinaPolygon = [], nightLightsOut = [];
  const api = {
    group, update, setMode, setShift, points, boardwalkPath, obstacles: obstaclesOut, footprints: footprintsOut, marinaPolygon, refresh, dispose, stats, setContactShadow,
    hideSite: (name, o) => setSiteHidden(name, true, o), showSite: (name) => setSiteHidden(name, false), siteBox, get sites() { return Object.keys(sites); },
    nightLights: nightLightsOut,   // pass 3: light sources (local frame) for env.setNightLights
    // world position of a named point including the current terrain slide
    worldPoint: (name, out = new THREE.Vector3()) => { out.copy(points[name]); out.x += shift.x; out.z += shift.y; return out; }, // pass `out` to avoid allocating
    get bridge() { return bridgeInfo; }, get hagadone() { return hagadoneInfo; },
    _debug: { profile: (x, z) => profile(x, z), sandW, materials: M, parts: () => parts, quality: Q, contactAO: () => aoInfo, aoUniforms: AO },
  };
  build();
  group.matrixAutoUpdate = false; group.updateMatrix();
  if (opts.ready && typeof opts.ready.then === 'function') opts.ready.then((ok) => { if (ok !== false && !disposed) refresh(); }).catch(() => {});
  // real building data usually arrives (it's a local fetch) well before terrain/opts.ready resolves, so the
  // first build() above already sees it; this only matters if it's somehow still pending, or there's no opts.ready
  realBuildingsReady.then(() => { if (!disposed) refresh(); }).catch(() => {});
  return api;
}
