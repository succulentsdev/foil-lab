// prismatic-salt-flats.js — Map 7: The Prismatic Salt Flats. A skin of water over a salt crust, flat as glass, mirroring
// a dark, slowly turning nebula (indigo, magenta, gold, teal). Three height layers:
//   near (30-150 m): crusty crystal shoals, faceted salt-capped outcrops, jagged salt-shelf ridges, slanted crystal arches
//                    straddling the gate course, the floating prism gates;
//   mid (150-600 m): clusters of stepped bismuth towers and quartz fans (the tallest 60-110 m), hovering monolith rings
//                    and shattered rings big enough to sail through;
//   far (600 m+):    two jagged crystal canyon ridges with spires all round the horizon (a backdrop that rides with you).
// No chop; the wind swings in long, slow waves.
import * as THREE from 'three';
import { TAU, rng, wrapD, mergeGeoms, crystalGeometry, archGeometry, rockGeometry, setInst } from './core.js';

const T = 3000;
const SPAWN = { x: 150, z: 0 };    // on the course line, a short run before the first gate
const LOOP = { x: 0, z: -650, r: 650 };   // the gate course
const K1 = TAU / T;
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(707);
const GATES = [];
for (let i = 0; i < 10; i++) {
  const th = Math.PI / 2 + (i / 10) * TAU;
  GATES.push({ x: LOOP.x + Math.cos(th) * LOOP.r, z: LOOP.z + Math.sin(th) * LOOP.r, ry: -th, hue: i % 2, ph: L() * TAU, roll: (i % 2 ? 1 : -1) * L.range(0.06, 0.12) });
}
const offCourse = (x, z, pad) => Math.abs(dist(x, z, LOOP.x, LOOP.z) - LOOP.r) > pad && dist(x, z, SPAWN.x, SPAWN.z) > 120 + pad;
// scatter n things at least minGap apart from each other (and from what ok() rules out)
function place(list, n, minGap, ok, make, tries = 20000) {
  const start = list.length;
  for (let t = 0; list.length - start < n && t < tries; t++) {
    const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2);
    if (!ok(x, z)) continue;
    let clash = false; for (let i = start; i < list.length; i++) if (dist(x, z, list[i].x, list[i].z) < minGap) { clash = true; break; }
    if (!clash) list.push(make(x, z));
  }
  return list;
}
const near = (list, pad) => (x, z) => list.every((s) => dist(x, z, s.x, s.z) > (s.rad || 0) + pad);

// slanted crystal arches: five straddle the course between gates (you sail under them), ten more stand out on the flats
const ARCHES = [];
for (let i = 0; i < 5; i++) {
  const th = Math.PI / 2 + ((2 * i + 0.5) / 10) * TAU;
  ARCHES.push({ x: LOOP.x + Math.cos(th) * LOOP.r, z: LOOP.z + Math.sin(th) * LOOP.r, ry: -th, span: L.range(78, 95), h: L.range(45, 70),
    tilt: L.sign() * L.range(0.18, 0.4), seed: 1 + Math.floor(L() * 1e6), rad: 50 });
}
place(ARCHES, 10, 420, (x, z) => offCourse(x, z, 90), (x, z) => ({ x, z, ry: L() * TAU, span: L.range(70, 95), h: L.range(45, 70),
  tilt: L.sign() * L.range(0.18, 0.4), seed: 1 + Math.floor(L() * 1e6), rad: 50 }));
// hero clusters of bismuth and quartz (mid layer)
const SITES = place([], 40, 300, (x, z) => offCourse(x, z, 110) && near(ARCHES, 80)(x, z),
  (x, z) => { const size = L.range(0.75, 1.25); return { x, z, size, seed: 1 + Math.floor(L() * 1e6), rad: 42 * size }; });
// hovering rings to sail through (monolith rings and shattered rings)
const BIGRINGS = place([], 5, 600, (x, z) => offCourse(x, z, 140) && near(SITES, 110)(x, z) && near(ARCHES, 110)(x, z),
  (x, z) => ({ x, z, R: L.range(65, 95), ry: L() * TAU, kind: 0, ph: L() * TAU, rad: 0 }));
BIGRINGS.forEach((b, i) => { b.kind = i % 2; });
const solid = [...SITES, ...ARCHES];
// faceted salt-capped rock outcrops, jagged salt shelves, low crusty shoals (near layer)
const OUTCROPS = place([], 150, 55, (x, z) => offCourse(x, z, 45) && near(solid, 25)(x, z),
  (x, z) => ({ x, z, r: L.range(5, 15), ry: L() * TAU, v: Math.floor(L() * 3), rad: 0 }));
OUTCROPS.forEach((o) => { o.rad = o.r; });
const SHELVES = place([], 90, 90, (x, z) => offCourse(x, z, 50) && near(solid, 30)(x, z) && near(OUTCROPS, 20)(x, z),
  (x, z) => ({ x, z, len: L.range(0.6, 1.6), w: L.range(0.8, 1.4), ry: L() * TAU, v: Math.floor(L() * 3) }));
const SHOALS = place([], 320, 34, (x, z) => offCourse(x, z, 30) && near(solid, 15)(x, z) && near(OUTCROPS, 8)(x, z),
  (x, z) => ({ x, z, s: L.range(6, 26), ry: L() * TAU, v: Math.floor(L() * 3) }));

// ---- geometry ----
const M4 = (x, y, z, rx, ry, rz, s = 1, order = 'XYZ') => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order)), new THREE.Vector3(s, s, s));
const mergeFree = (parts) => { const g = mergeGeoms(parts); for (const p of parts) p.dispose(); return g; };
const flat = (g) => { const n = g.index ? g.toNonIndexed() : g; if (n !== g) g.dispose(); n.computeVertexNormals(); return n; };

// bismuth hopper crystal: square frames stepping up and in, each turned a little (the stair-step spiral)
function hopper(size, levels, twist) {
  const parts = [], h = size * 0.11, w = size * 0.075;
  for (let j = 0; j < levels; j++) {
    const s = size * (1 - (j / levels) * 0.88), y = j * h * 0.92, m = new THREE.Matrix4().makeRotationY(j * twist).setPosition(0, y, 0);
    for (const [bx, bz, sx, sz] of [[0, s / 2 - w / 2, s, w], [0, -s / 2 + w / 2, s, w], [s / 2 - w / 2, 0, w, s - 2 * w], [-s / 2 + w / 2, 0, w, s - 2 * w]]) {
      const g = new THREE.BoxGeometry(sx, h, sz); g.translate(bx, h / 2, bz); g.applyMatrix4(m); parts.push(g);
    }
  }
  return mergeFree(parts);
}
// a stepped bismuth tower: hoppers stacked on a stepped core, shrinking and turning as they go up, stretched to height
function bismuthTower(height, base, r) {
  const parts = [], tiers = 4 + Math.floor(r() * 3), twist = r.range(0.05, 0.12) * r.sign();
  let y = 0, a = 0;
  for (let k = 0; k < tiers; k++) {
    const s = base * (1 - 0.14 * k), lv = 6, th = s * 0.11 * 0.92 * lv;
    const hp = hopper(s, lv, twist); hp.applyMatrix4(new THREE.Matrix4().makeRotationY(a).setPosition(0, y, 0)); parts.push(hp);
    const core = new THREE.BoxGeometry(s * 0.42, th * 1.05, s * 0.42); core.translate(0, y + th * 0.5, 0); core.applyMatrix4(new THREE.Matrix4().makeRotationY(a + 0.4)); parts.push(core);
    y += th * 0.86; a += r.range(0.2, 0.5) * r.sign();
  }
  const g = mergeFree(parts); g.scale(1, height / y, 1); g.translate(0, -2, 0);
  return g;
}
// quartz fan: tall pointed crystals splaying from one root
function quartzFan(height, r) {
  const parts = [], n = 4 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const hgt = height * (i ? r.range(0.35, 0.8) : 1);
    const g = crystalGeometry({ height: hgt, radius: hgt * r.range(0.06, 0.1), sides: 6, tip: r.range(0.12, 0.25) });
    const tilt = i ? r.range(0.15, 0.55) : r.range(0, 0.1), a = r() * TAU;
    g.applyMatrix4(M4(Math.cos(a) * 3, -3, Math.sin(a) * 3, Math.sin(a) * tilt, r() * TAU, -Math.cos(a) * tilt, 1, 'YXZ'));
    parts.push(g);
  }
  return mergeFree(parts);
}
// a hero cluster: the tallest piece 60-110 m, a ring of lower towers and fans round it (jagged silhouette)
function heroCluster(site) {
  const r = rng(site.seed), bis = [], qtz = [], S = site.size;
  const tallest = Math.min(120, r.range(60, 100) * S), bismuthLead = r() < 0.5;
  const lead = bismuthLead ? bismuthTower(tallest, r.range(18, 26) * S, r) : quartzFan(tallest, r);
  (bismuthLead ? bis : qtz).push(lead);
  const n = 5 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r.range(-0.3, 0.3), d = r.range(14, 40) * S, h = tallest * r.range(0.25, 0.75);
    const g = r() < 0.55 ? bismuthTower(h, r.range(8, 16) * S, r) : quartzFan(h, r);
    g.applyMatrix4(M4(Math.cos(a) * d, -r.range(0, 3), Math.sin(a) * d, r.range(-0.18, 0.18), r() * TAU, r.range(-0.18, 0.18)));
    (g.attributes.position.count > 600 ? bis : qtz).push(g);
  }
  for (let i = 0; i < 4; i++) {   // loose hoppers lying at the foot
    const a = r() * TAU, d = r.range(20, 46) * S, g = hopper(r.range(5, 12) * S, 6, r.range(0.05, 0.12));
    g.applyMatrix4(M4(Math.cos(a) * d, -1.5, Math.sin(a) * d, r.range(-0.5, 0.5), r() * TAU, r.range(-0.5, 0.5))); bis.push(g);
  }
  return { bismuth: mergeFree(bis), quartz: mergeFree(qtz) };
}
// a slanted crystal arch: a hexagonal, flat-shaded span crusted with crystal growths, crystal fans at its feet
function crystalArch(a) {
  const r = rng(a.seed), parts = [];
  parts.push(flat(archGeometry({ span: a.span, height: a.h, thickness: r.range(4, 6), seed: a.seed % 97, radial: 6, segments: 36, bulge: 0.08 })));
  for (let i = 0; i < 26; i++) {   // growths along the span, pointing outward
    const t = r.range(0.06, 0.94), x = (t - 0.5) * a.span, y = Math.sin(t * Math.PI) * a.h - 3;
    const out = Math.atan2(Math.cos(t * Math.PI) * a.h * Math.PI / a.span, 1);   // lean along the curve
    const g = crystalGeometry({ height: r.range(4, 14), radius: r.range(0.6, 1.6), sides: 5, tip: 0.3 });
    g.applyMatrix4(M4(x, y + 2, r.range(-2, 2), r.range(-0.9, 0.9), r() * TAU, -out * 0.6 + r.range(-0.5, 0.5))); parts.push(g);
  }
  for (const side of [-1, 1]) { const f = quartzFan(r.range(18, 30), r); f.translate(side * a.span * 0.5, 0, 0); parts.push(f); }
  return mergeFree(parts);
}
// a hovering ring of monoliths in a vertical circle, open at the bottom so a boat passes under the lowest slabs
function monolithRing(R, n, seed) {
  const r = rng(seed), parts = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + Math.PI / 6 + (i / (n - 1)) * (TAU - Math.PI / 3);   // gap of 120° centred straight down
    const len = R * r.range(0.16, 0.24), g = new THREE.BoxGeometry(len * 0.32, len, len * 0.22);
    g.applyMatrix4(M4(Math.cos(a) * R, Math.sin(a) * R, r.range(-1, 1), 0, r.range(-0.3, 0.3), a + Math.PI / 2 + r.range(-0.15, 0.15)));
    parts.push(g);
  }
  return mergeFree(parts);
}
// a shattered prism ring: a faceted torus arc broken at the bottom, its pieces hanging below the break
function shatteredRing(R, seed) {
  const r = rng(seed), parts = [], arc = TAU * 0.68;
  const t = new THREE.TorusGeometry(R, R * 0.06, 5, 36, arc); t.rotateZ(-Math.PI / 2 + (TAU - arc) / 2); parts.push(flat(t));
  for (let i = 0; i < 18; i++) {
    const side = i % 2 ? 1 : -1, a = -Math.PI / 2 + side * ((TAU - arc) / 2 - r.range(0.05, 0.4));
    const g = crystalGeometry({ height: r.range(4, 11), radius: r.range(1.2, 2.8), sides: 5, tip: 0.35 });
    g.applyMatrix4(M4(Math.cos(a) * R * r.range(0.9, 1.1), Math.sin(a) * R + r.range(-6, 6), r.range(-4, 4), r() * TAU, r() * TAU, r() * TAU)); parts.push(g);
  }
  return mergeFree(parts);
}
// a jagged salt shelf: a long low ridge with a broken crest, 60 m long at scale 1
function shelfGeometry(seed) {
  const r = rng(seed), N = 22, pos = [];
  const pts = []; for (let i = 0; i <= N; i++) { const t = i / N, end = Math.sin(t * Math.PI); pts.push({ x: (t - 0.5) * 60, h: (1.5 + r.range(0, 1) * 5 + (r() < 0.25 ? 3 : 0)) * Math.pow(end, 0.6), w: (3 + r.range(0, 3)) * (0.3 + 0.7 * end), o: r.range(-1, 1) }); }
  const V = (p, s) => (s === 0 ? [p.x, p.h, p.o] : [p.x + r.range(-0.4, 0.4), -1, p.o + s * p.w]);
  for (let i = 0; i < N; i++) {
    const a = pts[i], b = pts[i + 1];
    for (const s of [-1, 1]) {
      const a0 = V(a, 0), b0 = V(b, 0), a1 = V(a, s), b1 = V(b, s);
      if (s > 0) pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1); else pos.push(...a0, ...b1, ...b0, ...a0, ...a1, ...b1);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.computeVertexNormals();
  return g;
}
// the far perimeter: a jagged canyon wall all round (rows of offset ridges) plus tall crystal spires on it
function ridgeRing({ R, seg = 360, rows = 3, hMin, hMax, seed }) {
  const r = rng(seed), pos = [], parts = [];
  for (let k = 0; k < rows; k++) {
    const Rk = R * (1 + 0.07 * k), sc = 1 + 0.3 * k, h = new Float32Array(seg);
    for (let i = 0; i < seg; i++) h[i] = r();
    for (let pass = 0; pass < 6; pass++) { const c = h.slice(); for (let i = 0; i < seg; i++) h[i] = (c[(i + seg - 1) % seg] + 2 * c[i] + c[(i + 1) % seg]) / 4; }
    let lo = Infinity, hi = -Infinity; for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const top = [], mid = [], base = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU + k * 0.37, base01 = (h[i] - lo) / (hi - lo || 1), spike = Math.pow(r(), 4) * 0.7 + (i % 2 ? 0 : 0.08);
      const hh = (hMin + (hMax - hMin) * (0.75 * base01 + spike)) * sc, rr = Rk * (1 + r.range(-0.012, 0.012));
      top.push([Math.cos(a) * rr, hh, Math.sin(a) * rr]);
      mid.push([Math.cos(a) * rr * 0.988, hh * r.range(0.35, 0.6), Math.sin(a) * rr * 0.988]);
      base.push([Math.cos(a) * rr * 0.975, -20, Math.sin(a) * rr * 0.975]);
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      for (const [A, B] of [[top, mid], [mid, base]]) pos.push(...A[i], ...B[i], ...B[j], ...A[i], ...B[j], ...A[j]);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.computeVertexNormals(); parts.push(g);
  for (let i = 0; i < 46; i++) {
    const a = r() * TAU, hh = hMax * r.range(1.1, 2.0), c = crystalGeometry({ height: hh, radius: hh * r.range(0.05, 0.09), sides: r() < 0.5 ? 4 : 6, tip: r.range(0.15, 0.3) });
    c.applyMatrix4(M4(Math.cos(a) * R * r.range(1.0, 1.1), -10, Math.sin(a) * R * r.range(1.0, 1.1), r.range(-0.15, 0.15), r() * TAU, r.range(-0.15, 0.15))); parts.push(c);
  }
  return mergeFree(parts);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'prismatic-salt-flats',
  name: 'The Prismatic Salt Flats',
  tagline: 'Glide a black mirror under a turning nebula, between bismuth towers and through floating prism rings.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x05021a, mid: 0x1c0a44, horizon: 0x3c1a5e, below: 0x1a0c34, sunColor: 0xffd9a0, sunSize: 1.2, glow: 0.22, glowPower: 26, halo: 0.12, stars: 0.9,
      nebula: { a: 0xff2fb4, b: 0x20d8d0, c: 0xffc23a, amount: 0.95, scale: 1.6, spin: 0.02, band: 0.85, axis: [0.3, 0.9, 0.2] } },
    fog: { color: 0x2c1854, density: 0.00028, height: 90, sunGlow: 0x3a2410 },
    sun: { dir: [-0.4, 0.18, -0.9], color: 0xffe0b0, intensity: 0.9 },
    hemi: { sky: 0x8a5ad0, ground: 0x3a2a56, intensity: 0.95 },
    exposure: 0.95,
    bloom: { strength: 0.45, threshold: 0.84, radius: 0.6 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x1a1036, shallow: 0x4c3c74, foam: 0xffffff,
    reflectivity: 1, fresnelPower: 1.2, r0: 0.55, clarity: 0, chop: 0.02, mirror: 0.94, specPower: 2000,
    waveHeight: 0, foamAmount: 0, iridescence: 0.3, salt: 0.5,
  },
  particles: { count: 900, color: 0xff7ae0, color2: 0x7af0ff, size: 0.3, shape: 'streak', box: [120, 6, 120], y: [0.3, 6], brightness: 1.0 },
  trail: { mode: 'rainbow', width: 1.4, life: 14, brightness: 1.0 },

  // steady and smooth: the direction swings in long waves across the flats and in time; a lift through each gate
  windField(x, z, t) {
    const dir = -Math.PI / 2 + 0.38 * Math.sin(K1 * x + 0.05 * t) + 0.22 * Math.sin(2 * K1 * z - 0.031 * t + 1.3) + 0.12 * Math.sin(t * TAU / 90);
    let speed = 1.15 + 0.15 * Math.sin(K1 * (x + z) + 0.04 * t);
    for (const g of GATES) {
      const dx = wrapD(x - g.x, T), dz = wrapD(z - g.z, T), d2 = dx * dx + dz * dz;
      if (d2 < 90 * 90) speed += 0.25 * Math.exp(-d2 / (2 * 35 * 35));
    }
    return { speed, direction: dir, turbulence: 0.02, updraft: 0, drag: 0 };
  },

  // crystal clusters, outcrops, gate hoppers and the feet of the arches are solid; shoals are awash and the rings hover
  distanceToShore(x, z) {
    let d = Infinity;
    for (const s of SITES) d = Math.min(d, dist(x, z, s.x, s.z) - s.rad);
    for (const o of OUTCROPS) d = Math.min(d, dist(x, z, o.x, o.z) - o.r * 0.9);
    for (const a of ARCHES) for (const side of [-1, 1]) {
      const fx = a.x + Math.cos(a.ry) * side * a.span * 0.5, fz = a.z - Math.sin(a.ry) * side * a.span * 0.5;
      d = Math.min(d, dist(x, z, fx, fz) - 9);
    }
    for (const g of GATES) for (const side of [-1, 1]) d = Math.min(d, dist(x, z, g.x + Math.cos(g.ry) * side * 50, g.z - Math.sin(g.ry) * side * 50) - 10);   // the hoppers under the gate monoliths
    return d;
  },

  buildScene(group, kit) {
    const r = rng(8);
    const bismuthMat = kit.fx({ name: 'salt.bismuth', features: ['IRID'], color: 0x9a88b0, params: [0.9, 0.9, 1.1, 0], rim: 0x40205a, rimPow: 3, spec: 0.6 });
    const quartzMat = kit.fx({ name: 'salt.quartz', features: ['ICE', 'IRID'], color: 0xa894e8, color2: 0xe8dcff, rim: 0xd05ab8, rimPow: 2.5, params: [0.55, 0.38, 1.1, 0] });
    const archMat = kit.fx({ name: 'salt.arch', features: ['ICE', 'IRID'], color: 0x7a6ad0, color2: 0xd8ccff, rim: 0x3ac8d0, rimPow: 3, params: [0.7, 0.42, 1.2, 0] });
    const ringMat = kit.fx({ name: 'salt.ring', features: ['IRID'], color: 0xd8d0f0, params: [1.4, 0.9, 1.4, 0], rim: 0xffffff, rimPow: 4, spec: 0.8 });
    const haloMats = [kit.fx({ name: 'salt.halo.a', features: ['GLOW'], color: 0xff6ad8, alpha: 0.45, additive: true, transparent: true, depthWrite: false }),
      kit.fx({ name: 'salt.halo.b', features: ['GLOW'], color: 0x5af0ff, alpha: 0.45, additive: true, transparent: true, depthWrite: false })];
    const monoMat = kit.fx({ name: 'salt.monolith', features: ['IRID'], color: 0x1a1028, params: [1.1, 0.55, 1.8, 0], rim: 0x9a5aff, rimPow: 3, spec: 0.9 });
    const shardMat = kit.fx({ name: 'salt.shards', features: ['IRID'], color: 0xe0d8f8, params: [1.2, 0.85, 1.5, 0], rim: 0xffd0ff, rimPow: 2, spec: 1.0 });
    const crustMat = kit.fx({ name: 'salt.crust', features: ['SALT', 'SPECKLE'], color: 0x6c5a88, color2: 0xe8dcf0, params2: [0.18, 0, 0, 0], rim: 0x5a3a8a, rimPow: 3, spec: 0.2 });
    const rockMat = kit.fx({ name: 'salt.rock', features: ['SALT', 'IRID'], color: 0x2a2038, color2: 0xd8cce8, params: [0.8, 0.3, 0.6, 0], params2: [0.22, 0, 0, 0], rim: 0x6a3aa0, rimPow: 3, spec: 0.3 });
    const farMat = kit.fx({ name: 'salt.far', features: ['FAR', 'IRID'], color: 0x24183e, params: [0.9, 0.35, 0.8, 0], rim: 0x6a3ab0, rimPow: 2.5, spec: 0.3, side: THREE.DoubleSide });

    // mid layer: hero clusters
    for (const s of SITES) {
      const { bismuth, quartz } = heroCluster(s);
      const b = kit.mesh(bismuth, bismuthMat, 'salt.bismuth'), q = kit.mesh(quartz, quartzMat, 'salt.quartz');
      b.position.set(s.x, 0, s.z); q.position.set(s.x, 0, s.z); group.add(b, q);
    }
    // near/mid: slanted crystal arches
    for (const a of ARCHES) {
      const m = kit.mesh(crystalArch(a), archMat, 'salt.arch');
      m.position.set(a.x, 0, a.z); m.rotation.set(a.tilt, a.ry, 0, 'YXZ'); group.add(m);
    }
    // mid: hovering rings (the bottom of each is open: sail under the lowest slabs)
    const bigRings = [];
    for (const b of BIGRINGS) {
      const m = kit.mesh(b.kind ? shatteredRing(b.R, 31 + b.R | 0) : monolithRing(b.R, 14, 31 + b.R | 0), b.kind ? ringMat : monoMat, b.kind ? 'salt.ring.shattered' : 'salt.ring.monoliths');
      m.position.set(b.x, b.R * 0.62, b.z); m.rotation.y = b.ry; group.add(m); bigRings.push({ b, m });
    }

    // gates: a faceted ring on its edge, a glow halo, a floating monolith each side over a bismuth hopper
    const ringGeo = kit.geo(new THREE.TorusGeometry(28, 2.2, 4, 10));
    const haloGeo = kit.geo(new THREE.TorusGeometry(28, 4.2, 8, 40));
    const monoGeo = kit.geo(crystalGeometry({ height: 26, radius: 3.4, sides: 4, tip: 0.12 }));
    const blockGeo = kit.geo(hopper(16, 7, 0.09));
    const gates = [];
    for (const g of GATES) {
      const gg = new THREE.Group(); gg.name = 'salt.gate'; gg.position.set(g.x, 0, g.z); gg.rotation.y = g.ry;
      const ring = kit.mesh(ringGeo, ringMat, 'salt.gate.ring'); ring.position.y = 24;
      const halo = kit.mesh(haloGeo, haloMats[g.hue], 'salt.gate.halo'); halo.position.y = 24; halo.renderOrder = 5;
      const monos = [-1, 1].map((side) => {
        const blk = kit.mesh(blockGeo, bismuthMat, 'salt.gate.block'); blk.position.set(side * 50, -2, 0); blk.rotation.y = side * 0.4; gg.add(blk);
        const m = kit.mesh(monoGeo, monoMat, 'salt.gate.monolith'); m.position.set(side * 50, 12, 0); m.rotation.z = side * 0.12; gg.add(m); return m;
      });
      gg.add(ring, halo); group.add(gg);
      gates.push({ g, ring, halo, monos });
    }

    // near layer: faceted salt-capped outcrops with quartz sprouts
    const rockGeos = [0, 1, 2].map((v) => rockGeometry({ radius: 1, detail: 1, rough: 0.45, seed: 11 + v * 7, squashY: 0.75 + 0.15 * v, flatBottom: true }));
    const rocks = rockGeos.map((g, v) => kit.instanced(g, rockMat, Math.max(1, OUTCROPS.filter((o) => o.v === v).length), `salt.outcrop.${v}`));
    const ri = [0, 0, 0];
    for (const o of OUTCROPS) setInst(rocks[o.v], ri[o.v]++, o.x, -o.r * 0.15, o.z, o.ry, o.r, r.range(-0.15, 0.15), r.range(-0.15, 0.15), o.r * r.range(0.6, 1.1));
    const sproutGeo = crystalGeometry({ height: 1, radius: 0.09, sides: 6, tip: 0.2 });
    const sprouts = kit.instanced(sproutGeo, quartzMat, OUTCROPS.length * 3, 'salt.outcrop.sprouts');
    let si = 0;
    for (const o of OUTCROPS) for (let k = 0; k < 3; k++) {
      const a = r() * TAU, d = o.r * r.range(0.1, 0.5), h = o.r * r.range(0.6, 1.6);
      setInst(sprouts, si++, o.x + Math.cos(a) * d, o.r * 0.2, o.z + Math.sin(a) * d, r() * TAU, h, r.range(-0.4, 0.4), r.range(-0.4, 0.4));
    }
    // jagged salt shelves and crusty crystal shoals
    const shelfGeos = [0, 1, 2].map((v) => shelfGeometry(40 + v * 13));
    const shelves = shelfGeos.map((g, v) => kit.instanced(g, crustMat, Math.max(1, SHELVES.filter((o) => o.v === v).length), `salt.shelf.${v}`));
    const hi = [0, 0, 0];
    for (const s of SHELVES) setInst(shelves[s.v], hi[s.v]++, s.x, 0, s.z, s.ry, s.len, 0, 0, s.w);
    const shoalGeos = [0, 1, 2].map((v) => rockGeometry({ radius: 1, detail: 2, rough: 0.55, seed: 70 + v * 9, squashY: 0.18, flatBottom: true }));
    const shoals = shoalGeos.map((g, v) => kit.instanced(g, crustMat, Math.max(1, SHOALS.filter((o) => o.v === v).length), `salt.shoal.${v}`));
    const oi = [0, 0, 0];
    for (const s of SHOALS) setInst(shoals[s.v], oi[s.v]++, s.x, -0.2, s.z, s.ry, s.s, 0, 0, s.s * r.range(0.35, 0.8));
    group.add(...rocks, sprouts, ...shelves, ...shoals);

    // prism shards hovering over the flats, turning slowly
    const shardGeo = crystalGeometry({ height: 3, radius: 0.55, sides: 5, tip: 0.35 });
    const shards = kit.instanced(shardGeo, shardMat, kit.n(260), 'salt.shards');
    const sh = [];
    for (let i = 0; i < shards.count; i++) {
      const gte = GATES[i % GATES.length], a = r() * TAU, d = i % 3 ? r.range(30, 160) : r.range(160, 900);
      sh.push({ x: gte.x + Math.cos(a) * d, z: gte.z + Math.sin(a) * d, y: r.range(2, 16), s: r.range(0.6, 2.4), rx: r.range(-0.8, 0.8), rz: r.range(-0.8, 0.8), spin: r.range(-0.5, 0.5), ph: r() * TAU });
    }
    const placeShards = (time) => {
      for (let i = 0; i < shards.count; i++) { const p = sh[i]; setInst(shards, i, p.x, p.y + 0.8 * Math.sin(time * 0.5 + p.ph), p.z, p.ph + time * p.spin, p.s, p.rx, p.rz); }
      shards.instanceMatrix.needsUpdate = true;
    };
    placeShards(0);
    group.add(shards);

    // far layer: two canyon ridges round the horizon, riding with the boat (a tiled world has no real edge)
    const horizon = new THREE.Group(); horizon.name = 'salt.horizon'; horizon.userData.noWrap = true;
    for (const [R, hMin, hMax, seed] of [[2300, 90, 260, 5], [3100, 180, 460, 9]]) {
      const m = kit.mesh(ridgeRing({ R, hMin, hMax, seed }), farMat, 'salt.far.ridge'); m.frustumCulled = false; horizon.add(m);
    }
    group.add(horizon);

    return {
      update(dt, time, boat) {
        if (boat) horizon.position.set(boat.x, 0, boat.z);
        for (const { g, ring, halo, monos } of gates) {
          ring.rotation.z += g.roll * dt; halo.rotation.z = -ring.rotation.z * 0.5;
          ring.position.y = halo.position.y = 24 + 0.6 * Math.sin(time * 0.4 + g.ph);
          monos.forEach((m, k) => { m.rotation.y += (k ? 0.2 : -0.2) * dt; m.position.y = 12 + 1.2 * Math.sin(time * 0.5 + g.ph + k * 2); });
        }
        for (const { b, m } of bigRings) { m.position.y = b.R * 0.62 + 1.5 * Math.sin(time * 0.25 + b.ph); m.rotation.z = 0.05 * Math.sin(time * 0.12 + b.ph); }
        placeShards(time);
      },
      dispose() {},
    };
  },
};
