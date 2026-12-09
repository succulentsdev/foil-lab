// organicGeometry.js — sculpted, noise-displaced replacements for raw primitives (cones, tori, smooth cylinders).
// Pure functions returning flat-shaded (creased, faceted) non-indexed BufferGeometries with position / normal / uv,
// so they merge with each other and take the fantasy fx materials. All are seeded and deterministic.
//   createCraggySpireGeometry(radius, height, seed, opts)        stepped, faceted basalt / rock spires (base at y = 0)
//   createNaturalArchGeometry(span, height, thickness, seed)     an irregular sea-arch in the XY plane, feet at x = ±span/2
//   createFloatingIslandGeometry(radius, depth, seed)            terraced rocky underside, uneven plateau top at y ≈ 0
//   createTabularIcebergGeometry(width, height, depth, seed)     a broad fractured slab, flat / sloped top at y = height
//   CORRIDOR_CLEARANCE                                          the half-width nothing may intrude on round the path
import * as THREE from 'three';

export const CORRIDOR_CLEARANCE = 14;   // m either side of the river's centre line kept clear (the raft is ~5 m wide)

// ---- seeded 3D value noise ----
function hash3(x, y, z, s) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
function vnoise(x, y, z, s) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const L = (a, b, t) => a + (b - a) * t, H = (i, j, k) => hash3(xi + i, yi + j, zi + k, s);
  return L(L(L(H(0, 0, 0), H(1, 0, 0), u), L(H(0, 1, 0), H(1, 1, 0), u), v), L(L(H(0, 0, 1), H(1, 0, 1), u), L(H(0, 1, 1), H(1, 1, 1), u), v), w);
}
export function fbm3(x, y, z, s = 0, oct = 4) {
  let a = 0.5, f = 1, t = 0, n = 0;
  for (let i = 0; i < oct; i++) { t += a * vnoise(x * f, y * f, z * f, s + i * 17); n += a; a *= 0.5; f *= 2.03; }
  return t / n;
}

// push vertices along their (smooth) normals by fbm noise, then crease: non-indexed + flat normals
function sculpt(geo, amp, freq, seed, { keepBase = null } = {}) {
  geo.computeVertexNormals();
  const p = geo.attributes.position, nr = geo.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let k = (fbm3(x * freq, y * freq, z * freq, seed) - 0.5) * 2 * amp;
    if (keepBase != null && y <= keepBase) k *= 0.3;
    p.setXYZ(i, x + nr.getX(i) * k, y + nr.getY(i) * k, z + nr.getZ(i) * k);
  }
  const out = geo.index ? geo.toNonIndexed() : geo;
  if (out !== geo) geo.dispose();
  out.computeVertexNormals();
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  return out;
}

// stepped, faceted spire: tiers that narrow with ledges between, silhouette broken up by noise
export function createCraggySpireGeometry(radius, height, seed = 1, { tiers = 3, sides = 8, sink = 0.08 } = {}) {
  const rows = tiers * 4 + 1, pts = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, tier = Math.min(tiers - 1, Math.floor(t * tiers)), f = t * tiers - tier;
    const taper = 1 - 0.62 * t, ledge = f < 0.18 ? 1 : 0.86;   // each tier starts wide (a ledge) and steps in
    pts.push(new THREE.Vector2(Math.max(0.06, radius * taper * ledge * (1 - 0.07 * tier)), -height * sink + t * height * (1 + sink)));
  }
  pts.push(new THREE.Vector2(0.001, height * (1.02 + 0.04 * (seed % 3))));
  const g = new THREE.LatheGeometry(pts, sides);
  return sculpt(g, radius * 0.2, 1.6 / radius, seed, { keepBase: 0 });
}

// irregular sea-arch along a semi-ellipse in the XY plane (feet at x = ±span/2, crown at y = height), thick at the feet
export function createNaturalArchGeometry(span, height, thickness, seed = 1) {
  const half = Math.max(span / 2, CORRIDOR_CLEARANCE + thickness * 1.3);   // never narrower than the corridor
  const pts = [];
  for (let i = 0; i <= 24; i++) { const a = Math.PI * (i / 24); pts.push(new THREE.Vector3(-Math.cos(a) * half, Math.sin(a) * height - thickness * 0.6, 0)); }
  const curve = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(curve, 48, thickness, 9, false);
  // thicker at the feet, thinner at the crown
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = Math.floor(i / 10) / 48, c = curve.getPoint(Math.min(1, t)), k = 1.35 - 0.55 * Math.sin(Math.PI * t);
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
  }
  return sculpt(g, thickness * 0.42, 1.2 / thickness, seed);
}

// floating island: an uneven plateau on top, a terraced, stepped rock underside tapering to a craggy keel
export function createFloatingIslandGeometry(radius, depth, seed = 1) {
  const prof = [[0.001, 0.04], [0.55, 0.06], [1, 0], [0.97, -0.1], [0.84, -0.16], [0.8, -0.3], [0.62, -0.38], [0.56, -0.54], [0.36, -0.64], [0.3, -0.8], [0.12, -0.92], [0.001, -1]];
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r * radius, y * depth)), 14);
  return sculpt(g, radius * 0.12, 2.2 / radius, seed);
}

// tabular iceberg: a jittered polygon footprint, sheer fractured walls (vertical striations), a flat or gently sloped top
export function createTabularIcebergGeometry(width, height, depth, seed = 1) {
  const n = 10, below = height * 0.35, pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, j = 0.82 + 0.3 * hash3(i, 3, 7, seed);
    pts.push(new THREE.Vector2(Math.cos(a) * width / 2 * j, Math.sin(a) * depth / 2 * j));
  }
  const shape = new THREE.Shape(pts);
  const g = new THREE.ExtrudeGeometry(shape, { depth: height + below, bevelEnabled: true, bevelSize: Math.min(width, depth) * 0.04, bevelThickness: height * 0.06, bevelSegments: 1, steps: 3 });
  g.rotateX(-Math.PI / 2); g.translate(0, -below, 0);   // extruded up (+y); its base below the waterline
  const p = g.attributes.position, slope = (hash3(1, 2, 3, seed) - 0.5) * 0.16;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const top = y > height * 0.98;
    // vertical striations on the walls; a slope on the top
    const s = (fbm3(Math.atan2(z, x) * 3.2, y * 0.04, 0, seed) - 0.5) * Math.min(width, depth) * 0.12;
    const r = Math.hypot(x, z) || 1;
    if (!top) p.setXYZ(i, x + (x / r) * s, y, z + (z / r) * s); else p.setY(i, y + x * slope + (fbm3(x * 0.05, 0, z * 0.05, seed) - 0.5) * height * 0.08);
  }
  return sculpt(g, Math.min(width, depth) * 0.025, 0.08, seed);
}

// a jagged, glowing fissure ring (a flattened, noise-broken torus) for magma at the foot of a rock
export function createFissureRingGeometry(radius, seed = 1) {
  const g = new THREE.TorusGeometry(radius, Math.max(0.3, radius * 0.06), 4, 28);
  g.rotateX(Math.PI / 2); g.scale(1, 0.25, 1);
  return sculpt(g, radius * 0.16, 1.4 / radius, seed);
}
