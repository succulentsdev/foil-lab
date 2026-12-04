// prismatic-salt-flats.js — Map 7: The Prismatic Salt Flats. A skin of water over a salt crust, flat as glass, mirroring
// a dark, slowly turning nebula (indigo, magenta, gold, teal). Three height layers:
//   near (30-150 m): crusty crystal shoals, salt-capped basalt outcrops, jagged salt-shelf ridges, slanted obsidian arches
//                    straddling the gate course, the floating prism gates;
//   mid (150-600 m): clusters of beveled bismuth hopper towers and razor quartz fans (the tallest 60-110 m), and three
//                    sleek dark rings with glowing inner rims standing in the mirror, big enough to sail through;
//   far (600 m+):    two jagged crystal canyon ridges with spires all round the horizon (a backdrop that rides with you).
// Mostly dark (obsidian water, charcoal-violet basalt, gunmetal bismuth); colour flashes only at grazing angles and on
// bevels. No chop; the wind swings in long, slow waves.
import * as THREE from 'three';
import { TAU, rng, wrapD, mergeGeoms, archGeometry, rockGeometry, setInst, facetedPrism, bevelBox, bevelFrame, basaltCluster, ridgeRing, butteGeometry } from './core.js';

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
// three sleek dark rings standing in the mirror (the bottom of each is under water: sail through the middle)
const RINGS = place([], 3, 700, (x, z) => offCourse(x, z, 150) && near(SITES, 95)(x, z) && near(ARCHES, 110)(x, z),
  (x, z) => ({ x, z, R: L.range(48, 62), ry: L() * TAU, ph: L() * TAU, hue: 0 }));
RINGS.forEach((g, i) => { g.hue = i % 3; g.sink = 5; g.foot = Math.sqrt(g.R * g.R - (g.R - g.sink) * (g.R - g.sink)); });
const solid = [...SITES, ...ARCHES, ...RINGS.map((g) => ({ x: g.x, z: g.z, rad: g.R }))];
// faceted salt-capped rock outcrops, jagged salt shelves, low crusty shoals (near layer)
const OUTCROPS = place([], 90, 70, (x, z) => offCourse(x, z, 45) && near(solid, 25)(x, z),
  (x, z) => ({ x, z, r: L.range(5, 15), ry: L() * TAU, v: Math.floor(L() * 3), rad: 0 }));
OUTCROPS.forEach((o) => { o.rad = o.r; });
const SHELVES = place([], 90, 90, (x, z) => offCourse(x, z, 50) && near(solid, 30)(x, z) && near(OUTCROPS, 20)(x, z) && near(RINGS, 70)(x, z),
  (x, z) => ({ x, z, len: L.range(0.6, 1.6), w: L.range(0.8, 1.4), ry: L() * TAU, v: Math.floor(L() * 3) }));
const SHOALS = place([], 320, 34, (x, z) => offCourse(x, z, 30) && near(solid, 15)(x, z) && near(OUTCROPS, 8)(x, z),
  (x, z) => ({ x, z, s: L.range(6, 26), ry: L() * TAU, v: Math.floor(L() * 3) }));

// ---- geometry ----
const M4 = (x, y, z, rx, ry, rz, s = 1, order = 'XYZ') => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order)), new THREE.Vector3(s, s, s));
const mergeFree = (parts) => { const g = mergeGeoms(parts); for (const p of parts) p.dispose(); return g; };
const flat = (g) => { const n = g.index ? g.toNonIndexed() : g; if (n !== g) g.dispose(); n.computeVertexNormals(); return n; };

// bismuth hopper crystal: beveled square frames stepping up and in, each turned a little (the stair-step spiral)
function hopper(size, levels, twist, segs) {
  const parts = [], h = size * 0.11;
  for (let j = 0; j < levels; j++) {
    const sz = size * (1 - (j / levels) * 0.88), g = bevelFrame(sz, Math.max(sz * 0.16, size * 0.075), h, h * 0.22, segs);
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(j * twist).setPosition(0, j * h * 0.92, 0)); parts.push(g);
  }
  return mergeFree(parts);
}
// a stepped bismuth tower: hoppers stacked on beveled cores, shrinking and turning as they go up, stretched to height
function bismuthTower(height, base, r, tiers, segs) {
  const parts = [], twist = r.range(0.05, 0.12) * r.sign();
  let y = 0, a = 0;
  for (let k = 0; k < tiers; k++) {
    const sz = base * (1 - 0.16 * k), lv = 5, th = sz * 0.11 * 0.92 * lv;
    const hp = hopper(sz, lv, twist, segs); hp.applyMatrix4(new THREE.Matrix4().makeRotationY(a).setPosition(0, y, 0)); parts.push(hp);
    const core = bevelBox(sz * 0.42, th * 1.05, sz * 0.42, sz * 0.05, segs); core.applyMatrix4(new THREE.Matrix4().makeRotationY(a + 0.4).setPosition(0, y, 0)); parts.push(core);
    y += th * 0.86; a += r.range(0.2, 0.5) * r.sign();
  }
  const g = mergeFree(parts); g.scale(1, height / y, 1); g.translate(0, -2, 0);
  return g;
}
// quartz fan: razor-edged pointed crystals (chamfered hexagonal prisms) splaying from one root
const quartz = (hgt, r) => facetedPrism({ height: hgt, radius: hgt * r.range(0.055, 0.09), sides: 6, chamfer: 0.18, tip: r.range(0.14, 0.26) });
function quartzFan(height, r) {
  const parts = [], n = 4 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const g = quartz(height * (i ? r.range(0.35, 0.8) : 1), r);
    const tilt = i ? r.range(0.15, 0.55) : r.range(0, 0.1), a = r() * TAU;
    g.applyMatrix4(M4(Math.cos(a) * 3, -1, Math.sin(a) * 3, Math.sin(a) * tilt, r() * TAU, -Math.cos(a) * tilt, 1, 'YXZ'));
    parts.push(g);
  }
  return mergeFree(parts);
}
// a hero cluster: the tallest piece 60-110 m, a ring of lower towers and fans round it (jagged silhouette)
function heroCluster(site, segs) {
  const r = rng(site.seed), bis = [], qtz = [], S = site.size;
  const tallest = Math.min(120, r.range(60, 100) * S), bismuthLead = r() < 0.5;
  if (bismuthLead) bis.push(bismuthTower(tallest, r.range(18, 26) * S, r, 4, segs)); else qtz.push(quartzFan(tallest, r));
  const n = 4 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r.range(-0.3, 0.3), d = r.range(14, 40) * S, h = tallest * r.range(0.25, 0.75), isB = r() < 0.5;
    const g = isB ? bismuthTower(h, r.range(8, 16) * S, r, 2 + Math.floor(r() * 2), segs) : quartzFan(h, r);
    g.applyMatrix4(M4(Math.cos(a) * d, -r.range(0, 3), Math.sin(a) * d, r.range(-0.18, 0.18), r() * TAU, r.range(-0.18, 0.18)));
    (isB ? bis : qtz).push(g);
  }
  for (let i = 0; i < 2; i++) {   // loose hoppers lying at the foot
    const a = r() * TAU, d = r.range(20, 46) * S, g = hopper(r.range(5, 12) * S, 5, r.range(0.05, 0.12), segs);
    g.applyMatrix4(M4(Math.cos(a) * d, -1.5, Math.sin(a) * d, r.range(-0.5, 0.5), r() * TAU, r.range(-0.5, 0.5))); bis.push(g);
  }
  return { bismuth: mergeFree(bis), quartz: mergeFree(qtz) };
}
// a slanted obsidian arch: a smooth, high-res span crusted with razor crystal growths, crystal fans at its feet
function crystalArch(a, hi) {
  const r = rng(a.seed), parts = [];
  parts.push(archGeometry({ span: a.span, height: a.h, thickness: r.range(4, 6), seed: a.seed % 97, radial: hi ? 20 : 12, segments: hi ? 96 : 56, bulge: 0.06, flutes: 6, flute: 0.12 }));
  for (let i = 0; i < 26; i++) {   // growths along the span, pointing outward
    const t = r.range(0.06, 0.94), x = (t - 0.5) * a.span, y = Math.sin(t * Math.PI) * a.h - 3;
    const out = Math.atan2(Math.cos(t * Math.PI) * a.h * Math.PI / a.span, 1);   // lean along the curve
    const g = quartz(r.range(4, 14), r);
    g.applyMatrix4(M4(x, y + 2, r.range(-2, 2), r.range(-0.9, 0.9), r() * TAU, -out * 0.6 + r.range(-0.5, 0.5))); parts.push(g);
  }
  for (const side of [-1, 1]) { const f = quartzFan(r.range(18, 30), r); f.translate(side * a.span * 0.5, 0, 0); parts.push(f); }
  return mergeFree(parts);
}
// a sleek ring: a smooth dark torus with beveled monolith keystones round it (in the XY plane, centre at the origin)
function sleekRing(R, hi, seed) {
  const r = rng(seed), parts = [], t = new THREE.TorusGeometry(R, 2.6, hi ? 14 : 8, hi ? 160 : 96); parts.push(t);
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 2 + (k / 6) * TAU, b = bevelBox(4.6, 13, 8.5, 0.5, hi ? 2 : 1);
    b.translate(0, -6.5, 0); b.applyMatrix4(M4(Math.cos(a) * R, Math.sin(a) * R, 0, 0, 0, a - Math.PI / 2 + r.range(-0.05, 0.05)));
    if (Math.sin(a) * R > -R + 14) parts.push(b); else b.dispose();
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
// the far perimeter: salt tablelands all round (flat-topped mesas with sheer cliffs and talus, softened by the haze),
// lone buttes standing off them, and a few clusters of leaning crystal massifs catching the nebula light
const crystalRidge = ({ R, hMin, hMax, seed }) => ridgeRing({ R, hMin, hMax, seed, rows: 2, profile: 'mesa', spires: (r) => {
  const out = [];
  for (let i = 0; i < 14; i++) {
    const a = r() * TAU, d = R * r.range(0.9, 0.98), h = hMax * r.range(0.45, 0.9);
    const b = butteGeometry({ height: h + 30, radius: h * r.range(0.35, 0.8), seed: seed * 31 + i, cap: 'flat', stretch: r.range(1, 1.8) });
    b.applyMatrix4(M4(Math.cos(a) * d, -30, Math.sin(a) * d, 0, r() * TAU, 0)); out.push(b);
  }
  for (let i = 0; i < 5; i++) {
    const a = r() * TAU, d = R * r.range(1.0, 1.06), n = 3 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const hh = hMax * r.range(1.1, 1.9) * (k ? r.range(0.5, 0.8) : 1), lean = r.range(-0.35, 0.35);
      const c = facetedPrism({ height: hh, radius: hh * r.range(0.09, 0.14), sides: 6, chamfer: 0.12, tip: r.range(0.2, 0.32) });
      const o = (k - n / 2) * R * 0.012;
      c.applyMatrix4(M4(Math.cos(a) * d - Math.sin(a) * o, -20, Math.sin(a) * d + Math.cos(a) * o, lean * Math.sin(a), r() * TAU, lean * Math.cos(a)));
      out.push(c);
    }
  }
  return out;
} });

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'prismatic-salt-flats',
  name: 'The Prismatic Salt Flats',
  tagline: 'Glide an obsidian mirror under a turning nebula, between gunmetal bismuth towers and through rings of light.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x04021a, mid: 0x1a1050, horizon: 0x7a2a8a, below: 0x2a1440, sunColor: 0xffe0f2, sunSize: 1.5, glow: 0.45, glowPower: 12, halo: 0.25, stars: 0.6,
      nebula: { a: 0xff2ab8, b: 0x2a8aff, c: 0xffb04a, amount: 1.25, scale: 2.4, spin: 0.02, band: 0.85, axis: [0.3, 0.9, 0.2] } },
    fog: { color: 0x3e2266, density: 0.00022, height: 110, sunGlow: 0x6a2a5a },
    sun: { dir: [-0.4, 0.18, -0.9], color: 0xffe4f4, intensity: 1.0 },
    hemi: { sky: 0x6a5ac0, ground: 0x2a1a48, intensity: 0.8 },
    exposure: 1.0,
    bloom: { strength: 0.35, threshold: 0.9, radius: 0.55 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x120c3a, shallow: 0x4a2a7a, foam: 0xffffff,
    reflectivity: 1, fresnelPower: 4, r0: 0.3, clarity: 0, chop: 0.02, mirror: 0.8, specPower: 2400,
    waveHeight: 0, foamAmount: 0, iridescence: 0.06, salt: 0.09,
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x1c1438, fogMid: 0x6b3fa0, fogHorizon: 0xd9b8ff, fogStart: 40, fogEnd: 7000, fogHeightFalloff: 0.012, rim: 0.45, exposure: 1.04,
    water: { shallow: 0x8a6ac8, mid: 0x4a2a7a, deep: 0x120c3a, bands: [0.8, 4], foamWidth: 0.9 },
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.85, bloom: { strength: 0.5, radius: 0.6 },
    fog: { density: 0.0006, falloff: 0.03, sunPower: 5 },
    water: { micro: 0.55, distortion: 0.045, absorb: [0.3, 0.4, 0.2], foamWidth: 0.9, foam: 0.5 },
    waterUniforms: { salt: 0.32 },   // recessed crust relief under the brine (painted at 0.3 in ultra)
    bounce: 0x4a2a7a, wake: 'foam',
  },
  particles: { count: 600, color: 0xff7ae0, color2: 0x7af0ff, size: 0.25, shape: 'streak', box: [120, 6, 120], y: [0.3, 6], brightness: 0.7 },
  trail: { mode: 'rainbow', width: 1.2, life: 14, brightness: 0.9 },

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

  // crystal clusters, outcrops, gate hoppers, the feet of the arches and where each ring meets the water are solid; shoals are awash
  distanceToShore(x, z) {
    let d = Infinity;
    for (const s of SITES) d = Math.min(d, dist(x, z, s.x, s.z) - s.rad);
    for (const o of OUTCROPS) d = Math.min(d, dist(x, z, o.x, o.z) - o.r * 0.9);
    for (const g of RINGS) for (const side of [-1, 1]) d = Math.min(d, dist(x, z, g.x + Math.cos(g.ry) * side * g.foot, g.z - Math.sin(g.ry) * side * g.foot) - 4);
    for (const a of ARCHES) for (const side of [-1, 1]) {
      const fx = a.x + Math.cos(a.ry) * side * a.span * 0.5, fz = a.z - Math.sin(a.ry) * side * a.span * 0.5;
      d = Math.min(d, dist(x, z, fx, fz) - 9);
    }
    for (const g of GATES) for (const side of [-1, 1]) d = Math.min(d, dist(x, z, g.x + Math.cos(g.ry) * side * 50, g.z - Math.sin(g.ry) * side * 50) - 10);   // the hoppers under the gate monoliths
    return d;
  },

  buildScene(group, kit) {
    const r = rng(8);
    const hi = kit.hi, segs = hi ? 2 : 1;
    // dark negative space: gunmetal, obsidian and charcoal-violet basalt; the thin-film colour shows only at grazing
    // angles and on the bevels (params.w = 1), so the highlights and the boat pop against it
    const bismuthMat = kit.fx({ name: 'salt.bismuth', ultra: { rough: [0.08, 0.4], roughMix: 1, wet: 0 }, features: ['METAL', 'IRID', 'DETAIL'], color: 0x9a8ac0, params: [0.95, 0.95, 1.6, 1], detail: [0.9, 0.006, 0.5, 0.28], rim: 0xff8ae0, rimPow: 4, spec: 0.8 });
    const quartzMat = kit.fx({ name: 'salt.quartz', features: ['ICE', 'IRID'], color: 0x5a3ad0, color2: 0xc8b0ff, rim: 0xff7ad8, rimPow: 3, params: [0.55, 0.7, 1.3, 1] });
    const archMat = kit.fx({ name: 'salt.arch', ultra: { rough: [0.12, 0.5], roughMix: 1, wet: 0 }, features: ['METAL', 'IRID', 'DETAIL'], color: 0x6a5aa8, params: [0.8, 0.9, 1.4, 1], detail: [0.12, 0.08, 0.5, 0.22], rim: 0xc08aff, rimPow: 4, spec: 0.9 });
    const ringMat = kit.fx({ name: 'salt.ring', ultra: { rough: [0.08, 0.4], roughMix: 1, wet: 0 }, features: ['METAL', 'IRID'], color: 0xc0b0ec, params: [1.2, 0.9, 1.5, 1], detail: [0.5, 0, 0, 0.12], rim: 0xffb0f0, rimPow: 4, spec: 1.0 });
    const glow = (name, color, alpha) => kit.fx({ name, features: ['GLOW'], color, alpha, additive: true, transparent: true, depthWrite: false });
    const haloMats = [glow('salt.halo.a', 0xff6ad8, 0.3), glow('salt.halo.b', 0x5af0ff, 0.3)];
    const rimMats = [glow('salt.rim.a', 0x4af0e8, 0.95), glow('salt.rim.b', 0xff5ad0, 0.95), glow('salt.rim.c', 0xffc44a, 0.95)];
    const monoMat = kit.fx({ name: 'salt.monolith', ultra: { rough: [0.08, 0.4], roughMix: 1, wet: 0 }, features: ['METAL', 'IRID'], color: 0x3a2a7a, params: [1.1, 0.9, 1.6, 1], detail: [0.5, 0, 0, 0.2], rim: 0x8ab0ff, rimPow: 3, spec: 0.9 });
    const shardMat = kit.fx({ name: 'salt.shards', features: ['ICE', 'IRID'], color: 0x6a4ae0, color2: 0xe0c8ff, params: [1.2, 0.8, 1.4, 1], rim: 0xff8ae0, rimPow: 3 });
    const crustMat = kit.fx({ name: 'salt.crust', ultra: { wet: 0.6 }, features: ['SALT', 'SPECKLE', 'DETAIL'], color: 0x8a6aa8, color2: 0xfff4ff, params2: [0.18, 0, 0, 0], detail: [1.2, 0.02, 0.1, 0.88], rim: 0xff9ae6, rimPow: 3, spec: 0.1 });
    const rockMat = kit.fx({ name: 'salt.basalt', ultra: { wet: 0.6 }, features: ['SALT', 'DETAIL'], color: 0x3e3268, color2: 0xf4e8ff, params2: [0.3, 0, 0, 0], detail: [1.4, 0.025, 0.1, 0.9], rim: 0xd890ff, rimPow: 3, spec: 0.1 });
    const farMat = kit.fx({ name: 'salt.far', features: ['FAR', 'DETAIL'], color: 0x22184e, detail: [0.03, 1.5, 0.1, 0.93], rim: 0xff6ad8, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });

    // mid layer: hero clusters
    for (const s of SITES) {
      const { bismuth, quartz } = heroCluster(s, segs);
      const b = kit.mesh(bismuth, bismuthMat, 'salt.bismuth'), q = kit.mesh(quartz, quartzMat, 'salt.quartz');
      b.position.set(s.x, 0, s.z); q.position.set(s.x, 0, s.z); group.add(b, q);
    }
    // near/mid: slanted crystal arches
    for (const a of ARCHES) {
      const m = kit.mesh(crystalArch(a, hi), archMat, 'salt.arch');
      m.position.set(a.x, 0, a.z); m.rotation.set(a.tilt, a.ry, 0, 'YXZ'); group.add(m);
    }
    // mid: three sleek dark rings standing in the mirror, a thin glowing rim inside each (sail through the middle)
    const bigRings = [];
    for (const g of RINGS) {
      const ring = new THREE.Group(); ring.name = 'salt.ring'; ring.position.set(g.x, g.R - g.sink, g.z); ring.rotation.y = g.ry;
      const body = kit.mesh(sleekRing(g.R, hi, 31 + g.hue), ringMat, 'salt.ring.body');
      const rim = kit.mesh(new THREE.TorusGeometry(g.R - 2.9, 0.32, 8, hi ? 160 : 96), rimMats[g.hue], 'salt.ring.rim'); rim.renderOrder = 5;
      ring.add(body, rim); group.add(ring); bigRings.push({ g, ring });
    }

    // gates: a sleek ring on its edge, a glow halo, a floating monolith each side over a bismuth hopper
    const ringGeo = kit.geo(new THREE.TorusGeometry(28, 2.0, hi ? 14 : 8, hi ? 128 : 72));
    const haloGeo = kit.geo(new THREE.TorusGeometry(28, 4.2, 10, hi ? 96 : 48));
    const monoGeo = kit.geo(facetedPrism({ height: 26, radius: 3.4, sides: 4, chamfer: 0.2, tip: 0.12 }));
    const blockGeo = kit.geo(hopper(16, 6, 0.09, segs));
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

    // near layer: salt-capped basalt outcrops (hexagonal columns, beveled caps) with quartz sprouts
    const rockGeos = [0, 1, 2].map((v) => basaltCluster({ radius: 1, col: 0.27, hMin: 0.12, hMax: 0.75 + 0.25 * v, seed: 11 + v * 7 }));
    const rocks = rockGeos.map((g, v) => kit.instanced(g, rockMat, Math.max(1, OUTCROPS.filter((o) => o.v === v).length), `salt.outcrop.${v}`));
    const ri = [0, 0, 0];
    for (const o of OUTCROPS) setInst(rocks[o.v], ri[o.v]++, o.x, -0.3, o.z, o.ry, o.r, r.range(-0.06, 0.06), r.range(-0.06, 0.06), o.r * r.range(0.7, 1.2));
    const sproutGeo = facetedPrism({ height: 1, radius: 0.08, sides: 6, chamfer: 0.18, tip: 0.22 });
    const sprouts = kit.instanced(sproutGeo, quartzMat, OUTCROPS.length * 3, 'salt.outcrop.sprouts');
    let si = 0;
    for (const o of OUTCROPS) for (let k = 0; k < 3; k++) {
      const a = r() * TAU, d = o.r * r.range(0.1, 0.5), h = o.r * r.range(0.6, 1.6);
      setInst(sprouts, si++, o.x + Math.cos(a) * d, o.r * 0.2, o.z + Math.sin(a) * d, r() * TAU, h, r.range(-0.4, 0.4), r.range(-0.4, 0.4));
    }
    // jagged salt shelves and crusty crystal shoals
    const shelfGeos = [0, 1, 2].map((v) => shelfGeometry(40 + v * 13));
    const shelves = shelfGeos.map((g, v) => kit.instanced(g, crustMat, Math.max(1, SHELVES.filter((o) => o.v === v).length), `salt.shelf.${v}`));
    const sI = [0, 0, 0];
    for (const s of SHELVES) setInst(shelves[s.v], sI[s.v]++, s.x, 0, s.z, s.ry, s.len, 0, 0, s.w);
    const shoalGeos = [0, 1, 2].map((v) => rockGeometry({ radius: 1, detail: 2, rough: 0.55, seed: 70 + v * 9, squashY: 0.18, flatBottom: true }));
    const shoals = shoalGeos.map((g, v) => kit.instanced(g, crustMat, Math.max(1, SHOALS.filter((o) => o.v === v).length), `salt.shoal.${v}`));
    const oi = [0, 0, 0];
    for (const s of SHOALS) setInst(shoals[s.v], oi[s.v]++, s.x, -0.2, s.z, s.ry, s.s, 0, 0, s.s * r.range(0.35, 0.8));
    group.add(...rocks, sprouts, ...shelves, ...shoals);

    // prism shards hovering over the flats, turning slowly
    const shardGeo = facetedPrism({ height: 3, radius: 0.5, sides: 5, chamfer: 0.2, tip: 0.35 });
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
      const m = kit.mesh(crystalRidge({ R, hMin, hMax, seed }), farMat, 'salt.far.ridge'); m.frustumCulled = false; horizon.add(m);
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
        for (const { g, ring } of bigRings) ring.position.y = g.R - g.sink + 0.35 * Math.sin(time * 0.3 + g.ph);
        placeShards(time);
      },
      dispose() {},
    };
  },
};
