// astral-coral-reverie.js — Map 8: The Astral Coral Reverie. Glass-clear tropical water in a dreamlike twilight (deep
// indigo overhead, a pastel pink-and-teal horizon), over a glowing reef canyon you can see straight down into. Three
// height layers:
//   near (30-150 m): coral arches breaking the surface, brain-coral domes, thickets of branching coral and sea fans to
//                    weave through; under the hull, a reef canyon with swaying anemone fields, glowing coral heads,
//                    rising light bubbles and translucent mantas gliding beneath you;
//   mid (150-600 m): coral cathedrals, branching towers 60-110 m, and glowing water orbs hovering over the reef;
//   far (600 m+):    an atoll rim of reef cliffs all round, with giant coral silhouettes standing behind it.
import * as THREE from 'three';
import { TAU, rng, wrapD, smooth, tileNoise, organicTube, archGeometry, rockGeometry, setInst, ridgeRing, M4, mergeFree, scatter } from './core.js';

const T = 2600;
const K1 = TAU / T;
const SPAWN = { x: 0, z: 0 };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// the reef floor: a winding canyon cut into a shallow plateau (periodic in T)
function floorY(x, z) {
  const n1 = tileNoise(x, z, T, 1 / 420), n2 = tileNoise(x + 77, z - 31, T, 1 / 140), n3 = tileNoise(x, z, T, 1 / 40);
  const ridge = 1 - Math.abs(2 * n1 - 1);   // 1 along the valley lines
  return -6.5 - 24 * smooth(0.62, 0.92, ridge) - 4 * n2 - 0.8 * n3;
}

// ---- layout ----
const L = rng(8808), place = scatter(L, T);
const clearOf = (x, z, lists, pad) => lists.every(([list, rr]) => list.every((o) => dist(x, z, o.x, o.z) > rr(o) + pad));
const HEROES = [], ARCHES = [], FANS = [], DOMES = [], THICKETS = [], ORBS = [];
const nearSpawn = (x, z, r) => dist(x, z, SPAWN.x, SPAWN.z) < r;
place(HEROES, 14, 420, (x, z) => !nearSpawn(x, z, 260), (x, z) => ({ x, z, h: L.range(62, 110), seed: 1 + Math.floor(L() * 1e5), ry: L() * TAU }));
const heroR = (o) => o.h * 0.15 + 6;
place(ARCHES, 16, 200, (x, z) => !nearSpawn(x, z, 120) && clearOf(x, z, [[HEROES, (o) => heroR(o) + 70]], 0),
  (x, z) => ({ x, z, span: L.range(52, 88), h: L.range(24, 44), ry: L() * TAU, seed: 1 + Math.floor(L() * 1e4) }));
place(FANS, 22, 150, (x, z) => !nearSpawn(x, z, 100) && clearOf(x, z, [[HEROES, (o) => heroR(o) + 40], [ARCHES, (o) => o.span / 2 + 30]], 0),
  (x, z) => ({ x, z, h: L.range(26, 52), w: L.range(40, 70), ry: L() * TAU, seed: 1 + Math.floor(L() * 1e4) }));
place(DOMES, 34, 90, (x, z) => !nearSpawn(x, z, 70) && clearOf(x, z, [[HEROES, (o) => heroR(o) + 20], [ARCHES, (o) => o.span / 2 + 15], [FANS, (o) => o.w / 2 + 12]], 0),
  (x, z) => ({ x, z, R: L.range(9, 22), v: Math.floor(L() * 3), ry: L() * TAU }));
place(THICKETS, 56, 80, (x, z) => !nearSpawn(x, z, 60) && clearOf(x, z, [[HEROES, (o) => heroR(o) + 15], [ARCHES, (o) => o.span / 2 + 10], [FANS, (o) => o.w / 2 + 10], [DOMES, (o) => o.R + 10]], 0),
  (x, z) => ({ x, z, s: L.range(0.8, 1.5), v: Math.floor(L() * 4), ry: L() * TAU }));
place(ORBS, 11, 300, () => true, (x, z) => ({ x, z, y: L.range(48, 92), R: L.range(9, 18), ph: L() * TAU }));
const THICKET_H = 22;   // unit thicket coral height before scale

// ---- geometry ----
// branching coral: a curving trunk that forks twice, every tip capped with a rounded polyp
function branchCoral({ h, seed, hi, lod = 1, depth = 2 }) {
  const r = rng(seed), parts = [], r0 = h * 0.075, cap = new THREE.IcosahedronGeometry(1, lod > 0.9 ? (hi ? 2 : 1) : lod > 0.6 ? 1 : 0);
  const tube = (pts, rad, segs, radial) => organicTube(pts, { segments: Math.max(4, Math.round(segs * lod)), radial: Math.max(5, Math.round(radial * lod)), radius: rad, bulge: 0.12, seed: 1 + Math.floor(r() * 999), gnarl: 0.08 });
  const capAt = (p, s) => { const c = cap.clone(); c.scale(s, s * 1.1, s); c.translate(p.x, p.y, p.z); parts.push(c); };
  const lean = r.range(-0.15, 0.15), la = r() * TAU, trunk = [];
  for (let i = 0; i <= 6; i++) { const t = i / 6; trunk.push(new THREE.Vector3(Math.cos(la) * lean * h * t * t + Math.sin(t * 5 + seed) * h * 0.02, -6 + (h + 6) * t, Math.sin(la) * lean * h * t * t + Math.cos(t * 4 + seed) * h * 0.02)); }
  const trunkC = new THREE.CatmullRomCurve3(trunk), tr = (t) => r0 * (1.25 - 0.85 * t);
  parts.push(tube(trunk, tr, hi ? 36 : 22, hi ? 14 : 9));
  capAt(trunk[6], tr(1) * 1.5);
  const grow = (p0, dir, len, rad, level) => {
    const pts = [p0.clone()], d = dir.clone().normalize();
    for (let i = 1; i <= 4; i++) { d.y += 0.18; d.x += r.range(-0.12, 0.12); d.z += r.range(-0.12, 0.12); d.normalize(); pts.push(pts[i - 1].clone().addScaledVector(d, len / 4)); }
    parts.push(tube(pts, (t) => rad * (1 - 0.6 * t), level ? 10 : 18, level ? 7 : 10));
    const tip = pts[4];
    if (level < depth) {
      const curve = new THREE.CatmullRomCurve3(pts), kids = level ? 2 : 3;
      for (let k = 0; k < kids; k++) {
        const t = r.range(0.45, 0.85), at = curve.getPointAt(t), a = r() * TAU;
        grow(at, new THREE.Vector3(Math.cos(a) * 0.8, 0.6, Math.sin(a) * 0.8), len * r.range(0.4, 0.55), rad * (1 - 0.6 * t) * 0.75, level + 1);
      }
    }
    capAt(tip, rad * 0.4 * 1.6 + 0.15);
  };
  const nb = 5 + Math.floor(r() * 3);
  for (let k = 0; k < nb; k++) {
    const t = r.range(0.28, 0.86), at = trunkC.getPointAt(t), a = (k / nb) * TAU + r.range(-0.3, 0.3);
    grow(at, new THREE.Vector3(Math.cos(a), r.range(0.5, 1.1), Math.sin(a)), h * r.range(0.3, 0.5) * (1.1 - 0.5 * t), tr(t) * 0.62, 0);
  }
  cap.dispose();
  return mergeFree(parts);
}
// a table coral: a broad lobed plate on a stout neck, its rim drooping over the edge (plate top at y = 0, local)
function plateGeometry({ R, seed, hi, lod = 1 }) {
  const r = rng(seed), ph = [r() * TAU, r() * TAU, r() * TAU];
  const prof = [[0, -0.3], [0.16, -0.24], [0.42, -0.13], [0.72, -0.1], [0.94, -0.13], [1, -0.06], [0.93, 0.03], [0.7, 0.08], [0.35, 0.11], [0, 0.12]];
  const g = new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a * R, b * R)), Math.max(12, Math.round((hi ? 44 : 28) * lod)));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), u = Math.hypot(x, z) / R;
    const f = 1 + 0.14 * Math.sin(5 * a + ph[0]) + 0.07 * Math.sin(8 * a + ph[1]) + 0.04 * Math.sin(13 * a + ph[2]);
    p.setXYZ(i, x * f, y - R * 0.14 * u * u * (0.6 + 0.4 * Math.sin(3 * a + ph[1])), z * f);
  }
  g.computeVertexNormals(); return g;
}
// a coral cathedral: a stout, slightly leaning trunk carrying tiers of overhanging table plates, with side limbs that
// hold smaller plates out over the water (chunky shapes that read as reef at any distance)
function plateTower({ h, seed, hi, lod = 1 }) {
  const r = rng(seed), parts = [], r0 = h * 0.11, lean = r.range(-0.08, 0.08), la = r() * TAU, trunk = [];
  for (let i = 0; i <= 6; i++) { const t = i / 6; trunk.push(new THREE.Vector3(Math.cos(la) * lean * h * t * t, -6 + (h * 0.93 + 6) * t, Math.sin(la) * lean * h * t * t)); }
  const C = new THREE.CatmullRomCurve3(trunk), tr = (t) => r0 * (1.35 - 0.6 * t);
  const tube = (pts, rad, segs, radial) => organicTube(pts, { segments: Math.max(5, Math.round(segs * lod)), radial: Math.max(6, Math.round(radial * lod)), radius: rad, bulge: 0.25, seed: 1 + Math.floor(r() * 999), gnarl: 0.06 });
  parts.push(tube(trunk, tr, hi ? 28 : 18, hi ? 16 : 10));
  const tiers = 3 + Math.floor(r() * 2);
  for (let k = 0; k < tiers; k++) {
    const u = k / (tiers - 1), at = C.getPointAt(0.42 + 0.58 * u), R = h * (0.44 - 0.2 * u) * r.range(0.85, 1.1), a = r() * TAU;
    const pl = plateGeometry({ R, seed: seed * 13 + k, hi, lod }); pl.rotateX(r.range(-0.08, 0.08)); pl.rotateY(r() * TAU);
    pl.translate(at.x + Math.cos(a) * R * 0.18, at.y + R * 0.1, at.z + Math.sin(a) * R * 0.18); parts.push(pl);
  }
  for (let k = 0; k < 2; k++) {   // side limbs, each ending in a plate
    const t = r.range(0.22, 0.5), at = C.getPointAt(t), a = la + Math.PI * (k + r.range(0.3, 0.7)), len = h * r.range(0.22, 0.32), pts = [at.clone()];
    for (let j = 1; j <= 3; j++) pts.push(at.clone().add(new THREE.Vector3(Math.cos(a) * len * j / 3, len * 0.55 * (j / 3) ** 0.7, Math.sin(a) * len * j / 3)));
    parts.push(tube(pts, (u) => tr(t) * 0.55 * (1 - 0.35 * u), 10, hi ? 12 : 8));
    const R = h * r.range(0.16, 0.22), pl = plateGeometry({ R, seed: seed * 17 + k, hi, lod }); pl.rotateY(r() * TAU); pl.translate(pts[3].x, pts[3].y + R * 0.15, pts[3].z); parts.push(pl);
  }
  return mergeFree(parts);
}
// a sea fan: a flat lattice of forking stems in a gently cupped plane (local x across, y up)
function fanGeometry({ h, w, seed, hi }) {
  const r = rng(seed), parts = [];
  const stem = (p0, ang, len, rad, level) => {
    const pts = [p0]; let a = ang;
    for (let i = 1; i <= 3; i++) { a += r.range(-0.12, 0.12); const q = pts[i - 1]; const nx = q.x + Math.sin(a) * len / 3, ny = q.y + Math.cos(a) * len / 3; pts.push(new THREE.Vector3(nx, ny, 0.004 * nx * nx * (w > 0 ? 60 / w : 1) * 0.6)); }
    parts.push(organicTube(pts, { segments: hi ? 6 : 4, radial: hi ? 5 : 4, radius: (t) => rad * (1 - 0.45 * t), bulge: 0.1, seed: level * 31 + Math.floor(r() * 99) }));
    if (level < 3) for (const s of [-1, 1]) stem(pts[3].clone(), a + s * r.range(0.25, 0.45), len * 0.7, rad * 0.62, level + 1);
  };
  const n = 5;
  for (let k = 0; k < n; k++) stem(new THREE.Vector3(0, -4, 0), ((k / (n - 1)) - 0.5) * 1.5 * (w / h), h * 0.42, 1.3, 0);
  return mergeFree(parts);
}
// a manta (wingspan 1, nose toward +x): a cambered diamond with soft wingtips and a whip tail
function mantaGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0.42, 0); s.bezierCurveTo(0.38, 0.12, 0.12, 0.2, -0.05, 0.5); s.bezierCurveTo(-0.1, 0.38, -0.2, 0.12, -0.3, 0.05);
  s.lineTo(-0.3, -0.05); s.bezierCurveTo(-0.2, -0.12, -0.1, -0.38, -0.05, -0.5); s.bezierCurveTo(0.12, -0.2, 0.38, -0.12, 0.42, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 2, curveSegments: 10, steps: 1 });
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k); p.setY(k, p.getY(k) - 0.22 * Math.pow(Math.abs(z), 1.6) + 0.04 * Math.max(0, 0.2 - Math.abs(z)) * 5); }
  const tail = new THREE.ConeGeometry(0.012, 0.6, 5); tail.rotateZ(Math.PI / 2); tail.translate(-0.58, 0, 0);
  const out = mergeFree([g, tail]); out.computeVertexNormals(); return out;
}
// one cell of reef floor, in local coordinates round its centre (cx, cz)
function floorCell(cx, cz, size, n) {
  const g = new THREE.PlaneGeometry(size, size, n, n); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) p.setY(k, floorY(cx + p.getX(k), cz + p.getZ(k)));
  g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'astral-coral-reverie',
  name: 'The Astral Coral Reverie',
  tagline: 'Carve long, slow swells over glass-clear water, above a glowing reef canyon where mantas glide beneath you.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x0a0a3c, mid: 0x3a3090, horizon: 0xffa8cc, below: 0x2a8a9a, sunColor: 0xffc4dc, sunSize: 1.6, glow: 0.5, glowPower: 10, halo: 0.25, stars: 0.75,
      nebula: { a: 0x7a5aff, b: 0x3ae0d0, c: 0xff7ac0, amount: 0.45, scale: 1.4, spin: 0.01, band: 0.7, axis: [0.2, 0.95, 0.3] },
      clouds: { lit: 0xffb8d8, dark: 0x4a3a8a, amount: 0.3, scale: 0.9, speed: 0.008, top: 0.22 } },
    fog: { color: 0x7a6ab8, density: 0.00032, height: 80, sunGlow: 0xff8ab8 },
    sun: { dir: [0.55, 0.1, -0.83], color: 0xffc8e0, intensity: 0.95 },
    hemi: { sky: 0x8a8ae8, ground: 0x2a6a7a, intensity: 1.0 },
    exposure: 1.0,
    bloom: { strength: 0.45, threshold: 0.82, radius: 0.6 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x021c30, shallow: 0x0c5e70, foam: 0xf0fcff,
    reflectivity: 0.24, fresnelPower: 6, r0: 0.02, clarity: 1.6, chop: 0.06, mirror: 0.16, specPower: 900,
    waveHeight: 1.2, foamAmount: 0,
    glow: { a: 0x6affe8, b: 0xff6ad0, caustics: 0.04 },
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x0b3347, fogMid: 0xb85d8e, fogHorizon: 0xf5c6e0, fogStart: 40, fogEnd: 5500, fogHeightFalloff: 0.014, rim: 0.35, exposure: 1.04,
    water: { shallow: 0x5fe0d0, mid: 0x1a9aa8, deep: 0x05385a, bands: [3, 14], foamWidth: 1.4 },   // clear turquoise over the reef
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.8, bloom: { strength: 0.5, radius: 0.6 },
    fog: { density: 0.0006, falloff: 0.035 },
    caustics: { amount: 0.9, scale: 0.14, speed: 0.55, falloff: 0.09 },   // sharp Voronoi light on the reef under the boat
    water: { micro: 0.7, distortion: 0.05, absorb: [0.35, 0.07, 0.06], bed: 0x3ab8b0, foamWidth: 1.6, foam: 0.8 },
    waterUniforms: { clarity: 1.8, glow: { caustics: 0 } },   // crystal-clear turquoise: no painted bands on the surface
    particles: 1.8, bounce: 0x1e7a78,
  },
  particles: { count: 700, color: 0x9afff0, color2: 0xffa8e8, size: 0.14, shape: 'dot', box: [90, 22, 90], y: [0.0, 24], rise: 0.45, brightness: 1.1, additive: true },
  trail: { mode: 'foam', width: 1.1, life: 14, brightness: 0.85 },

  // gentle, steady trades with a slow swing; a little lighter in the lee of the coral cathedrals
  windField(x, z, t) {
    let lee = 0;
    for (const o of HEROES) { const d = dist(x, z, o.x, o.z) - heroR(o); if (d < 90) lee = Math.max(lee, 1 - Math.max(0, d) / 90); }
    const dir = -Math.PI / 2 + 0.14 * Math.sin(K1 * x + 0.01 * t) + 0.08 * Math.sin(K1 * 2 * z - 0.013 * t) + 0.05 * Math.sin(t * TAU / 90);
    return { speed: 1.0 + 0.07 * Math.sin(K1 * 2 * (x - z) + 0.02 * t) - 0.18 * lee, direction: dir, turbulence: 0.03 + 0.08 * lee, updraft: 0, drag: 0 };
  },

  // tower bases, thickets, the arch feet, the fans (thin walls) and the domes at the waterline are solid
  distanceToShore(x, z) {
    let d = Infinity;
    for (const o of HEROES) d = Math.min(d, dist(x, z, o.x, o.z) - heroR(o));
    for (const o of THICKETS) d = Math.min(d, dist(x, z, o.x, o.z) - 5.5 * o.s);
    for (const o of DOMES) d = Math.min(d, dist(x, z, o.x, o.z) - o.R * 0.92);
    for (const a of ARCHES) for (const sd of [-1, 1]) d = Math.min(d, dist(x, z, a.x + Math.cos(a.ry) * sd * a.span / 2, a.z - Math.sin(a.ry) * sd * a.span / 2) - 10.5);
    for (const f of FANS) {
      const dx = wrapD(x - f.x, T), dz = wrapD(z - f.z, T), c = Math.cos(f.ry), s = Math.sin(f.ry);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      d = Math.min(d, Math.hypot(Math.max(0, Math.abs(lx) - f.w * 0.42), lz) - 2.5);
    }
    return d;
  },

  buildScene(group, kit) {
    const r = rng(28), hi = kit.hi;
    const coralMat = kit.fx({ name: 'coral.tower', ultra: { roughMix: 0, wet: 0 }, features: ['CORAL', 'DETAIL'], color: 0x2a1a6a, color2: 0xff8ad0, emissive: 0x20c8d8, emissive2: 0xff5ac8, params: [1, 1, 0, 100], detail: [0.4, 0.12, 0.1, 0.85], rim: 0xffa8e0, rimPow: 2.5, spec: 0.1 });
    const thicketMat = kit.fx({ name: 'coral.thicket', ultra: { wet: 0 }, features: ['CORAL', 'DETAIL'], color: 0x3a1a5a, color2: 0xffb07a, emissive: 0x30e0c0, emissive2: 0xff7a9a, params: [1, 1, -4, THICKET_H], detail: [0.6, 0.08, 0.1, 0.85], rim: 0xffc8a0, rimPow: 2.5, spec: 0.1 });
    const archMat = kit.fx({ name: 'coral.arch', ultra: { wet: 0 }, features: ['CORAL', 'DETAIL'], color: 0x1a2a6a, color2: 0x6af0d8, emissive: 0x6a5aff, emissive2: 0x30ffd0, params: [1, 1, -3, 40], detail: [0.35, 0.12, 0.1, 0.85], rim: 0x9af8ff, rimPow: 2.5, spec: 0.1 });
    const fanMat = kit.fx({ name: 'coral.fan', features: ['CORAL', 'SWAY'], color: 0x4a1040, color2: 0xff6a8a, emissive: 0xff8a3a, emissive2: 0xff3ab0, params: [1, 1, -4, 50], sway: [0.5, 0.45, 50], rim: 0xffa0c0, rimPow: 2.2, spec: 0.3 });
    const domeMat = kit.fx({ name: 'coral.dome', ultra: { wet: 0 }, features: ['GRAD', 'DETAIL'], color: 0x2a3a6a, color2: 0xffc0d8, params: [1, 1, -0.4, 0.5], detail: [1.6, 0.06, 0.1, 0.85], rim: 0xa8f0ff, rimPow: 2.5, spec: 0.1 });
    const floorMat = kit.fx({ name: 'reef.floor', ultra: { wet: 0, rough: [0.7, 0.9], roughMix: 1 }, features: ['GRAD', 'DETAIL', 'VEINS', 'SOFTBANDS'], color: 0x10083a, color2: 0x1a7a7a, emissive: 0x0a9a8a, emissive2: 0x8a1aa0, params: [0.03, 0.05, 40, 0.6], detail: [0.25, 0.3, 0.1, 0.88], rim: 0x2a8aa0, rimPow: 3, spec: 0.1 });
    const anemoneMat = kit.fx({ name: 'reef.anemone', features: ['CORAL', 'SWAY'], color: 0x1a0a3a, color2: 0xff9ad8, emissive: 0x30f0d8, emissive2: 0xff5ae0, params: [1, 1, 0, 1.2], sway: [0.3, 0.9, 1.2] });
    const headMat = kit.fx({ name: 'reef.heads', features: ['CORAL', 'PULSE'], color: 0x2a0a4a, color2: 0xffd07a, emissive: 0x6affc8, emissive2: 0xffa040, params: [1, 1, -4, THICKET_H], params2: [0, 1, 0.8, 0.2] });
    const mantaMat = kit.fx({ name: 'reef.manta', features: ['GLOW'], color: 0x5ad8e0, emissive: 0x0a2a3a, alpha: 0.8, transparent: true, depthWrite: false, side: THREE.DoubleSide });   // dark backs with glowing rims read as animals, not sheets
    const bubbleMat = kit.fx({ name: 'reef.bubbles', features: ['GLOW'], color: 0xd8fff8, emissive: 0x4ab8c8, alpha: 0.6, additive: true, transparent: true, depthWrite: false });
    const orbMat = kit.fx({ name: 'reef.orb', features: ['GLOW', 'IRID'], color: 0x8af0ff, emissive: 0x0a2a4a, params: [1.0, 0.6, 1.4, 1], alpha: 0.6, additive: true, transparent: true, depthWrite: false });
    const orbCoreMat = kit.fx({ name: 'reef.orb.core', features: ['GLOW', 'PULSE'], color: 0x101010, emissive: 0xffa8e8, params2: [0, 1, 0.7, 0] });
    const farMat = kit.fx({ name: 'reef.far', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x1a1a5a, color2: 0xd87ac8, params: [1, 1, -10, 90], detail: [0.03, 1.5, 0.1, 0.93], rim: 0xff9ad8, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });
    const farCoralMat = kit.fx({ name: 'reef.far.coral', features: ['FAR', 'GRAD'], color: 0x14144a, color2: 0x8a5ac8, params: [1, 1, 0, 400], rim: 0xff9ad8, rimPow: 2.5, spec: 0.2 });

    // near + mid: coral cathedrals (unique), arches with coral crowns, fans, domes and thickets (instanced)
    for (const o of HEROES) { const m = kit.mesh(plateTower({ h: o.h, seed: o.seed, hi }), coralMat, 'coral.tower'); m.position.set(o.x, 0, o.z); m.rotation.y = o.ry; group.add(m); }
    for (const a of ARCHES) {
      const parts = [archGeometry({ span: a.span, height: a.h, thickness: 8.5, seed: a.seed % 97, radial: hi ? 16 : 10, segments: hi ? 64 : 36, bulge: 0.3, gnarl: 0.12, flutes: 5, flute: 0.18 })];
      for (let k = 0; k < 3; k++) {   // table plates riding the crown, overhanging the water either side
        const R = a.span * (k === 1 ? 0.3 : 0.17) * r.range(0.9, 1.1), pl = plateGeometry({ R, seed: a.seed * 7 + k, hi });
        pl.rotateY(r() * TAU); pl.translate((k - 1) * a.span * 0.24, (k === 1 ? a.h + 2 : a.h * 0.82), 0); parts.push(pl);
      }
      const m = kit.mesh(mergeFree(parts), archMat, 'coral.arch'); m.position.set(a.x, 0, a.z); m.rotation.y = a.ry; group.add(m);
    }
    for (const f of FANS) { const m = kit.mesh(fanGeometry({ h: f.h, w: f.w, seed: f.seed, hi }), fanMat, 'coral.fan'); m.position.set(f.x, 0, f.z); m.rotation.y = f.ry; group.add(m); }
    const domeGeos = [0, 1, 2].map((v) => rockGeometry({ radius: 1, detail: hi ? 4 : 3, rough: 0.12, seed: 40 + v * 5, squashY: 0.62, flatBottom: false }));
    const domes = domeGeos.map((g, v) => kit.instanced(g, domeMat, Math.max(1, DOMES.filter((o) => o.v === v).length), `coral.dome.${v}`));
    const tint = (c) => new THREE.Color(c);
    const domeCols = [0xffd0e8, 0xb8f8f0, 0xd8c8ff, 0xffe0c0].map(tint), di = [0, 0, 0];
    for (const o of DOMES) { const k = di[o.v]++; setInst(domes[o.v], k, o.x, -o.R * 0.22, o.z, o.ry, o.R); domes[o.v].setColorAt(k, domeCols[Math.floor(r() * 4)]); }
    group.add(...domes);
    const thGeos = [0, 1, 2, 3].map((v) => branchCoral({ h: THICKET_H * (0.8 + 0.12 * v), seed: 500 + v * 17, hi, lod: 0.62, depth: 1 }));
    const thickets = thGeos.map((g, v) => kit.instanced(g, thicketMat, Math.max(1, THICKETS.filter((o) => o.v === v).length), `coral.thicket.${v}`));
    const thCols = [0xffffff, 0xffc8f0, 0xc8fff0, 0xffe8b0].map(tint), ti = [0, 0, 0, 0];
    for (const o of THICKETS) { const k = ti[o.v]++; setInst(thickets[o.v], k, o.x, 0, o.z, o.ry, o.s); thickets[o.v].setColorAt(k, thCols[Math.floor(r() * 4)]); }
    group.add(...thickets);

    // the reef floor: 8 x 8 cells, each meshed round its centre so it wraps cleanly
    const NC = 8, CS = T / NC, fn = hi ? 32 : 20;
    for (let i = 0; i < NC; i++) for (let j = 0; j < NC; j++) {
      const cx = -T / 2 + (i + 0.5) * CS, cz = -T / 2 + (j + 0.5) * CS;
      const m = kit.mesh(floorCell(cx, cz, CS, fn), floorMat, 'reef.floor'); m.position.set(cx, 0, cz); group.add(m);
    }
    // anemone meadows and glowing coral heads on the floor
    const anGeo = (() => {
      const q = rng(91), parts = [new THREE.CylinderGeometry(0.22, 0.32, 0.4, hi ? 9 : 6).translate(0, 0.15, 0)], n = hi ? 7 : 6;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU + q.range(-0.15, 0.15), out = q.range(0.25, 0.8), len = q.range(0.7, 1.15), pts = [];
        for (let j = 0; j <= 4; j++) { const u = j / 4; pts.push(new THREE.Vector3(Math.cos(a) * (0.15 + out * u * 0.6), 0.3 + len * u - u * u * 0.3 * out, Math.sin(a) * (0.15 + out * u * 0.6))); }
        parts.push(organicTube(pts, { segments: 4, radial: 4, radius: (u) => 0.06 * (1 - 0.75 * u) + 0.012, bulge: 0, seed: k }));
      }
      return mergeFree(parts);
    })();
    const AN = [];
    for (let c = 0; c < kit.n(24); c++) {
      const cx = r.range(-T / 2, T / 2), cz = r.range(-T / 2, T / 2), n = 8 + Math.floor(r() * 10), sp = r.range(8, 22);
      for (let k = 0; k < n; k++) { const x = cx + r.range(-sp, sp), z = cz + r.range(-sp, sp); const y = floorY(x, z); AN.push({ x, z, y, s: Math.min(r.range(1.6, 4.2), (-y - 2.5) / 1.5), c: r() }); }
    }
    // the canyon under the start line: dense meadows so the first thing you see over the side is the glowing reef
    for (let c = 0; c < kit.n(16); c++) {
      const a = r() * TAU, d = r.range(25, 280), cx = SPAWN.x + Math.cos(a) * d, cz = SPAWN.z + Math.sin(a) * d, n = 10 + Math.floor(r() * 10), sp = r.range(8, 18);
      for (let k = 0; k < n; k++) { const x = cx + r.range(-sp, sp), z = cz + r.range(-sp, sp); const y = floorY(x, z); AN.push({ x, z, y, s: Math.min(r.range(2.2, 4.6), (-y - 2.5) / 1.5), c: r() }); }
    }
    const anem = kit.instanced(anGeo, anemoneMat, AN.length, 'reef.anemone');
    const anCols = [0xffffff, 0xc0fff0, 0xffc0f0, 0xe0d0ff].map(tint);
    AN.forEach((o, i) => { setInst(anem, i, o.x, o.y - 0.2, o.z, r() * TAU, o.s); anem.setColorAt(i, anCols[Math.floor(o.c * 4)]); });
    const headGeo = branchCoral({ h: THICKET_H, seed: 777, hi: false, lod: 0.35, depth: 0 });
    const HEADS = [];
    for (let k = 0; k < kit.n(260); k++) { const x = r.range(-T / 2, T / 2), z = r.range(-T / 2, T / 2), y = floorY(x, z); if (y < -9) HEADS.push({ x, z, y, s: Math.min(r.range(0.18, 0.4), (-y - 4) / THICKET_H) }); }
    for (let k = 0; k < kit.n(60); k++) { const a = r() * TAU, d = r.range(15, 320), x = SPAWN.x + Math.cos(a) * d, z = SPAWN.z + Math.sin(a) * d, y = floorY(x, z); if (y < -7) HEADS.push({ x, z, y, s: Math.min(r.range(0.25, 0.5), (-y - 4) / THICKET_H) }); }
    const heads = kit.instanced(headGeo, headMat, Math.max(1, HEADS.length), 'reef.heads');
    HEADS.forEach((o, i) => setInst(heads, i, o.x, o.y + 1, o.z, r() * TAU, o.s));
    group.add(anem, heads);

    // mantas: most cruise the reef on slow figure-eights; three keep company with the boat
    const MN = kit.n(18), mantas = kit.instanced(mantaGeometry(), mantaMat, MN, 'reef.manta');
    const MR = [];
    for (let i = 0; i < MN; i++) {
      const escort = i < 3;
      MR.push({ escort, cx: r.range(-T / 2, T / 2), cz: r.range(-T / 2, T / 2), rx: escort ? r.range(14, 26) : r.range(60, 160), rz: escort ? r.range(10, 20) : r.range(40, 120),
        w: r.range(0.03, 0.06) * (escort ? 2.2 : 1), ph: r() * TAU, y: escort ? r.range(-3.2, -2.2) : r.range(-7, -3), s: r.range(5.5, 9) });
      mantas.setColorAt(i, tint([0x1a3a58, 0x3a2050, 0x22304a][i % 3]));
    }
    group.add(mantas);
    const bx = { x: SPAWN.x, z: SPAWN.z };
    function placeMantas(t) {
      MR.forEach((m, i) => {
        const a = t * m.w + m.ph, cx = m.escort ? bx.x : m.cx, cz = m.escort ? bx.z : m.cz;
        const x = cx + Math.sin(a) * m.rx, z = cz + Math.sin(2 * a) * m.rz;
        const vx = Math.cos(a) * m.rx, vz = 2 * Math.cos(2 * a) * m.rz;
        setInst(mantas, i, x, m.y + 0.4 * Math.sin(t * 0.7 + m.ph), z, Math.atan2(-vz, vx), m.s, 0.18 * Math.sin(t * 1.6 + m.ph), 0.25 * Math.sin(a * 2), m.s * (1 + 0.25 * Math.sin(t * 1.6 + m.ph)));
      });
      mantas.instanceMatrix.needsUpdate = true;
    }

    // light bubbles rising from the reef round the boat, popping at the surface
    const BN = kit.n(160), bubbles = kit.instanced(new THREE.IcosahedronGeometry(1, 2), bubbleMat, BN, 'reef.bubbles');
    const BB = [];
    for (let i = 0; i < BN; i++) BB.push({ ox: r.range(-70, 70), oz: r.range(-70, 70), sp: r.range(0.8, 2.2), ph: r(), s: r.range(0.12, 0.45) });
    group.add(bubbles);
    function placeBubbles(t) {
      BB.forEach((b, i) => {
        const x = Math.floor(bx.x / 140) * 140 + b.ox, z = Math.floor(bx.z / 140) * 140 + b.oz, y0 = floorY(x, z);
        const f = (t * b.sp / Math.max(4, -y0) + b.ph) % 1, y = y0 + (-y0) * f;
        setInst(bubbles, i, x + Math.sin(t * 2 + i) * 0.3, y, z + Math.cos(t * 1.7 + i) * 0.3, 0, b.s * (0.6 + 0.6 * f));
      });
      bubbles.instanceMatrix.needsUpdate = true;
    }

    // glowing water orbs hovering over the reef (mid layer)
    const orbs = kit.instanced(new THREE.SphereGeometry(1, hi ? 48 : 28, hi ? 32 : 18), orbMat, ORBS.length, 'reef.orbs');
    const cores = kit.instanced(new THREE.IcosahedronGeometry(1, 3), orbCoreMat, ORBS.length, 'reef.orbs.core');
    ORBS.forEach((o, i) => cores.setColorAt(i, tint([0xffa8e8, 0x8affe8, 0xc8a8ff][i % 3])));
    group.add(orbs, cores);
    function placeOrbs(t) {
      ORBS.forEach((o, i) => {
        const y = o.y + 3 * Math.sin(t * 0.2 + o.ph);
        setInst(orbs, i, o.x, y, o.z, t * 0.05 + o.ph, o.R);
        setInst(cores, i, o.x, y, o.z, -t * 0.3, o.R * 0.22);
      });
      orbs.instanceMatrix.needsUpdate = cores.instanceMatrix.needsUpdate = true;
    }

    // far: the atoll rim and giant coral silhouettes behind it (ride with the boat)
    const horizon = new THREE.Group(); horizon.name = 'reef.horizon'; horizon.userData.noWrap = true;
    // reef cliffs in broad steps round the atoll, then massive coral arches and table-coral cathedrals behind them
    const rim = kit.mesh(ridgeRing({ R: 1750, rows: 2, hMin: 30, hMax: 85, seed: 21, profile: 'stepped' }), farMat, 'reef.far.rim'); rim.frustumCulled = false;
    const farParts = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU + r.range(-0.12, 0.12), rr = r.range(2050, 2400), h = r.range(180, 330);
      const g = plateTower({ h, seed: 900 + i, hi: false, lod: 0.45 }); g.applyMatrix4(M4(Math.cos(a) * rr, -10, Math.sin(a) * rr, 0, r() * TAU, 0)); farParts.push(g);
    }
    for (let i = 0; i < 6; i++) {
      const a = ((i + 0.5) / 6) * TAU + r.range(-0.15, 0.15), rr = r.range(1950, 2250), span = r.range(320, 520);
      const g = archGeometry({ span, height: span * r.range(0.42, 0.6), thickness: span * 0.07, seed: 40 + i, radial: 10, segments: 28, bulge: 0.3, gnarl: 0.1 });
      g.applyMatrix4(M4(Math.cos(a) * rr, -10, Math.sin(a) * rr, 0, -a - Math.PI / 2, 0)); farParts.push(g);
    }
    const farCoral = kit.mesh(mergeFree(farParts), farCoralMat, 'reef.far.coral'); farCoral.frustumCulled = false;
    horizon.add(rim, farCoral);
    group.add(horizon);

    placeMantas(0); placeBubbles(0); placeOrbs(0);
    return {
      update(dt, time, boat) {
        if (boat) { horizon.position.set(boat.x, 0, boat.z); bx.x = boat.x; bx.z = boat.z; }
        placeMantas(time); placeBubbles(time); placeOrbs(time);
      },
      dispose() {},
    };
  },
};
