// volcanic-caldera.js — Map 4: The Volcanic Caldera. Black water over a lake of cooling magma inside a vast caldera, under
// an ash sky lit red from below; cracks of fire glow through the water. Three height layers:
//   near (30-150 m): organ-pipe basalt clusters, lava-crusted stacks glowing at the waterline, steam vents rising in
//                    pillars from rings of fire on the water, rafts of pumice;
//   mid (150-600 m): groves of obsidian spires 50-110 m (black glass, veined with fire), and horseshoe cliff
//                    amphitheatres 55-100 m tall with lava falls pouring down their inner face into clouds of steam;
//   far (600 m+):    the caldera rim all round, lava rivers in its gullies, and the volcano itself to the north with a
//                    glowing crater and a column of smoke (rides with you).
import * as THREE from 'three';
import { TAU, rng, wrapD, jaggedColumn, rockGeometry, facetedPrism, basaltCluster, organicTube, setInst, scatter, ridgeRing, butteGeometry, M4, mergeFree } from './core.js';

const T = 2600;
const K1 = TAU / T;
const SPAWN = { x: 0, z: 0 };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(4409);
const place = scatter(L, T);
const clearOf = (lists, pad) => (x, z) => lists.every((list) => list.every((o) => dist(x, z, o.x, o.z) > (o.rad || 0) + pad));
// the caldera's own cone, smoking, 650 m from the start (in the tile, so you can sail round its foot)
const PEAK = { x: SPAWN.x + 380, z: SPAWN.z - 530, R: 230, H: 250 };
// basalt sea arches to thread through, near the start
const ARCHES = [
  { x: SPAWN.x - 70, z: SPAWN.z - 150, ry: 0.35, S: 46, H: 40, th: 7.5, seed: 3 },
  { x: SPAWN.x + 175, z: SPAWN.z + 60, ry: 1.9, S: 56, H: 52, th: 9, seed: 7 },
  { x: SPAWN.x - 120, z: SPAWN.z + 200, ry: -0.6, S: 40, H: 34, th: 6.5, seed: 11 },
  // and three great dark ones in the midground, framing the view out from the start
  { x: SPAWN.x + 340, z: SPAWN.z + 120, ry: 1.45, S: 130, H: 95, th: 15, seed: 21 },
  { x: SPAWN.x - 270, z: SPAWN.z - 330, ry: 0.6, S: 115, H: 85, th: 14, seed: 23 },
  { x: SPAWN.x + 110, z: SPAWN.z + 430, ry: 0.1, S: 140, H: 105, th: 16, seed: 29 },
];
ARCHES.forEach((a) => { a.feet = [-1, 1].map((s) => ({ x: a.x + Math.cos(a.ry) * s * a.S / 2, z: a.z - Math.sin(a.ry) * s * a.S / 2, r: a.th * 1.7 })); a.rad = a.S / 2 + a.th * 2; });
const start = [{ x: SPAWN.x, z: SPAWN.z, rad: 130 }, { x: PEAK.x, z: PEAK.z, rad: PEAK.R + 20 }, ...ARCHES];
// horseshoe amphitheatres: an arc of cliff opening toward ry (sail in through the mouth)
const AMPHI = place([], 5, 760, clearOf([start], 150), (x, z) => {
  const R = L.range(95, 135), arc = L.range(3.4, 3.9), ry = L() * TAU, cols = [];
  for (let a = -arc / 2; a <= arc / 2; a += 0.085) {   // column centres round the arc (the mouth faces +ry)
    const th = ry + Math.PI + a, e = Math.cos(a / arc * Math.PI * 0.9);
    cols.push({ x: x + Math.cos(th) * R, z: z + Math.sin(th) * R, r: L.range(9, 14), h: (55 + 45 * e) * L.range(0.85, 1.05) });
  }
  return { x, z, R, arc, ry, cols, rad: R + 20, seed: 1 + Math.floor(L() * 1e6) };
});
const ACOLS = AMPHI.flatMap((a) => a.cols);
const SPIRES = place([], 12, 380, clearOf([start, AMPHI], 90), (x, z) => ({ x, z, rad: 32, seed: 1 + Math.floor(L() * 1e6) }));
const ORGANS = place([], 30, 170, clearOf([start, AMPHI, SPIRES], 50), (x, z) => ({ x, z, r: L.range(16, 36), hMax: L.range(22, 55), seed: 1 + Math.floor(L() * 1e6), rad: 0 }));
ORGANS.forEach((o) => { o.rad = o.r; });
const STACKS = place([], 54, 90, clearOf([start, AMPHI, SPIRES, ORGANS], 30), (x, z) => ({ x, z, r: L.range(5, 12), h: L.range(14, 44), seed: 1 + Math.floor(L() * 1e6), rad: 0 }));
STACKS.forEach((s) => { s.rad = s.r; });
const VENTS = place([], 44, 110, clearOf([start, AMPHI, SPIRES, ORGANS, STACKS], 25), (x, z) => ({ x, z, h: L.range(45, 95), w: L.range(4, 9), ph: L() * TAU }));

// ---- geometry ----
// an amphitheatre: the arc of overlapping cliff columns plus fallen blocks at its foot (local to its centre)
function amphiGeometry(a, hi) {
  const r = rng(a.seed), parts = [];
  for (const c of a.cols) {
    const g = jaggedColumn({ height: c.h + 8, radius: c.r, top: r.range(0.35, 0.6), sides: hi ? 14 : 9, rings: hi ? 22 : 12, jag: 0.1, seed: 1 + Math.floor(r() * 1e5) });
    g.translate(wrapD(c.x - a.x, T), -8, wrapD(c.z - a.z, T)); parts.push(g);
  }
  for (let k = 0; k < 10; k++) {
    const th = a.ry + Math.PI + r.range(-a.arc / 2, a.arc / 2), d = a.R - r.range(16, 26), b = rockGeometry({ radius: r.range(4, 9), detail: hi ? 3 : 2, rough: 0.3, seed: 7 + k, squashY: 0.7 });
    b.translate(Math.cos(th) * d, -1, Math.sin(th) * d); parts.push(b);
  }
  return mergeFree(parts);
}
// an obsidian grove: razor glass spires splaying from one root, the tallest 60-110 m
function spireGeometry(s, hi) {
  const r = rng(s.seed), parts = [], n = 4 + Math.floor(r() * 4), top = r.range(60, 110);
  for (let i = 0; i < n; i++) {
    const h = i ? top * r.range(0.3, 0.75) : top, a = r() * TAU, d = i ? r.range(6, 24) : 0, tilt = i ? r.range(0.1, 0.4) : r.range(0, 0.08);
    const g = facetedPrism({ height: h, radius: h * r.range(0.07, 0.11), sides: 5 + Math.floor(r() * 3), chamfer: 0.14, tip: r.range(0.22, 0.4), skew: r.range(-0.05, 0.05) });
    g.applyMatrix4(M4(Math.cos(a) * d, -3, Math.sin(a) * d, Math.sin(a) * tilt, r() * TAU, -Math.cos(a) * tilt, 1, 'YXZ')); parts.push(g);
  }
  for (let k = 0; k < 8; k++) {   // shards at the foot
    const a = r() * TAU, d = r.range(8, 30), g = facetedPrism({ height: r.range(3, 10), radius: r.range(0.6, 1.4), sides: 5, chamfer: 0.12, tip: 0.35 });
    g.applyMatrix4(M4(Math.cos(a) * d, -1, Math.sin(a) * d, r.range(-0.6, 0.6), r() * TAU, r.range(-0.6, 0.6))); parts.push(g);
  }
  return mergeFree(parts);
}
// a lava-crusted stack: a squat jagged column with a crown of crust
function stackGeometry(s, hi) {
  const r = rng(s.seed), parts = [jaggedColumn({ height: s.h + 5, radius: s.r, top: r.range(0.3, 0.55), sides: hi ? 13 : 9, rings: hi ? 16 : 9, jag: 0.16, seed: s.seed % 9973, lean: r.range(-0.05, 0.05) })];
  const crust = rockGeometry({ radius: s.r * 1.25, detail: hi ? 3 : 2, rough: 0.4, seed: s.seed % 97, squashY: 0.25, flatBottom: true });
  crust.translate(0, 0.4, 0); parts.push(crust);
  const g = mergeFree(parts); g.translate(0, -4, 0);
  return g;
}
// a steam pillar: an open, slightly flared tube from the water up (BEAM fades it at the top)
function steamGeometry(hi) {
  const g = new THREE.CylinderGeometry(1.6, 0.8, 1, hi ? 20 : 12, hi ? 10 : 5, true);
  g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const y = p.getY(k), a = Math.atan2(p.getZ(k), p.getX(k)), w = 1 + 0.18 * Math.sin(a * 3 + y * 9); p.setX(k, p.getX(k) * w); p.setZ(k, p.getZ(k) * w); }
  g.computeVertexNormals();
  return g;
}
// a lava fall: a curved sheet from the lip (y = 0) down to y = 1 after the instance flip
function lavaFallGeometry(hi) {
  const g = new THREE.CylinderGeometry(1.0, 1.5, 1, hi ? 16 : 10, hi ? 12 : 6, true, -Math.PI / 2, Math.PI);
  g.translate(0, 0.5, 0);
  return g;
}

// a sea arch: a thick, knobbly basalt bow over the water (span along local x), thicker at its feet
function archGeometry(a, hi) {
  const pts = [];
  for (let k = 0; k <= 16; k++) { const u = k / 16, th = Math.PI * u; pts.push(new THREE.Vector3(-Math.cos(th) * a.S / 2, Math.sin(th) * (a.H + 8) - 8, Math.sin(th * 2) * 2)); }
  const g = organicTube(pts, { segments: hi ? 48 : 26, radial: hi ? 14 : 9, radius: (u) => a.th * (1 + 0.8 * Math.pow(Math.abs(u - 0.5) * 2, 3)), bulge: 0.28, seed: a.seed });
  const parts = [g];
  for (const s of [-1, 1]) {   // a skirt of fallen columns round each foot
    const c = basaltCluster({ radius: a.th * 1.9, col: hi ? 2.2 : 3, hMin: 2, hMax: a.th * 1.6, seed: a.seed + (s > 0 ? 5 : 9) });
    c.translate(s * a.S / 2, -1, 0); parts.push(c);
  }
  return mergeFree(parts);
}
// the caldera cone: a broad jagged cone with a broken crater rim and ash ribs down its flanks
function peakGeometry(hi) {
  // a concave cone (lathe), then carved: radial gullies down the flanks, a broken lip, flat-shaded so the ridges read
  const prof = [];
  for (let k = 0; k <= 20; k++) { const u = k / 20; prof.push(new THREE.Vector2(PEAK.R * (0.22 + 0.78 * Math.pow(1 - u, 1.6)), -30 + u * (PEAK.H + 30))); }
  prof.push(new THREE.Vector2(PEAK.R * 0.17, PEAK.H - 6), new THREE.Vector2(PEAK.R * 0.12, PEAK.H - 30));
  let g = new THREE.LatheGeometry(prof, hi ? 72 : 40);
  const p = g.attributes.position, r = rng(4411), ph = [r() * TAU, r() * TAU, r() * TAU];
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), a = Math.atan2(z, x), rr = Math.hypot(x, z), h = Math.max(0, y) / PEAK.H;
    const gully = 0.07 * Math.pow(Math.abs(Math.sin(a * 9 + ph[0] + 2 * h)), 0.6) + 0.05 * Math.sin(a * 23 + ph[1] + 5 * h) + 0.04 * Math.sin(a * 4 + ph[2]);
    const lip = y > PEAK.H * 0.9 ? 0.12 * Math.sin(a * 5 + ph[1]) : 0;
    const f = 1 - gully * (0.4 + 0.6 * (1 - h)) + lip * 0.3;
    p.setX(k, x * f); p.setZ(k, z * f); if (y > PEAK.H * 0.9) p.setY(k, y + lip * 40);
    void rr;
  }
  g = g.toNonIndexed(); g.computeVertexNormals();
  const rim = new THREE.TorusGeometry(PEAK.R * 0.24, PEAK.R * 0.045, hi ? 8 : 5, hi ? 40 : 22); rim.rotateX(Math.PI / 2); rim.translate(0, PEAK.H - 4, 0);
  rim.deleteAttribute('uv'); g.deleteAttribute('uv');
  return mergeFree([g, rim]);
}
// a column of ash: puffs stacked and drifting downwind (+x), wider as they rise (local y 0..~700)
function plumeGeometry(hi) {
  const r = rng(52), parts = [];
  for (let k = 0; k < 14; k++) {
    const u = k / 13, s = 40 + 150 * u;
    const p = new THREE.IcosahedronGeometry(1, hi ? 3 : 2); p.scale(s * r.range(0.8, 1.1), s * 0.7, s * r.range(0.8, 1.1));
    p.translate(u * u * 380 + r.range(-15, 15), 20 + u * 640, r.range(-25, 25)); parts.push(p);
  }
  return mergeFree(parts);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'volcanic-caldera',
  name: 'Volcanic Caldera',
  tagline: 'Sail black water over fire inside a vast caldera, past obsidian spires and cliffs pouring lava into steam.',
  category: 'fantasy',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x0c090b, mid: 0x2e1512, horizon: 0x9a3a16, below: 0x1a0a06, sunColor: 0xff8a40, sunSize: 2.2, glow: 0.4, glowPower: 8, halo: 0.2, stars: 0.15,
      clouds: { lit: 0xff6a2a, dark: 0x1a1214, amount: 0.75, scale: 0.55, speed: 0.01, top: 0.4 } },
    fog: { color: 0x4e1e10, density: 0.00048, height: 110, sunGlow: 0xff6a20 },
    sun: { dir: [0.15, 0.12, -0.98], color: 0xff8a50, intensity: 0.7 },
    hemi: { sky: 0x6a3020, ground: 0x3a0e04, intensity: 0.75 },
    exposure: 1.0,
    bloom: { strength: 0.65, threshold: 0.66, radius: 0.65 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x07060a, shallow: 0x1a1214, foam: 0xd8c8c0,
    reflectivity: 0.75, fresnelPower: 5, r0: 0.04, clarity: 0, chop: 0.3, mirror: 0.55, specPower: 600,
    waveHeight: 0.5, foamAmount: 0.1,
    glow: { a: 0xff5a10, b: 0xffc040, magma: 0.85 },
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x1f0c12, fogMid: 0x8f250c, fogHorizon: 0xf4a261, fogStart: 30, fogEnd: 3500, fogHeightFalloff: 0.012, rim: 0.3, exposure: 1.02,   // the HDR magma cracks come from the ultra block's hdr overdrive
    bloom: { strength: 0.5 },
    water: { shallow: 0x3a2420, mid: 0x1a1214, deep: 0x07060a, bands: [1, 4], foamWidth: 1.0 },
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 1.1, bloom: { strength: 0.55, radius: 0.65 },   // the fissures are the only thing past 1.0: they bloom, the crust stays dark
    fog: { density: 0.0012, falloff: 0.03, sunPower: 5 },
    water: { micro: 0.8, distortion: 0.06, absorb: [0.6, 0.6, 0.6], foamWidth: 1.0, foam: 0.35 },
    particles: 1.8, bounce: 0x5a1a06,
  },
  particles: { count: 800, color: 0xff7a20, color2: 0xffd060, size: 0.14, shape: 'spark', box: [80, 25, 80], y: [0.5, 30], rise: 0.7, brightness: 1.2, additive: true },
  trail: { mode: 'glow', color: 0xff8a30, color2: 0xffd070, width: 1.2, life: 14, brightness: 1.1 },

  // a hot wind that swirls round the caldera; thermals lift over every vent, the cliffs make it gusty
  windField(x, z, t) {
    let up = 0;
    for (const v of VENTS) { const dx = wrapD(x - v.x, T), dz = wrapD(z - v.z, T), d2 = dx * dx + dz * dz; if (d2 < 6400) up += 1.0 * Math.exp(-d2 / 900); }
    let shelter = 0;
    for (const a of AMPHI) shelter = Math.max(shelter, 1 - Math.max(0, dist(x, z, a.x, a.z) - a.R * 0.6) / 120);
    const dir = -Math.PI / 2 + 0.45 * Math.sin(K1 * x + 0.025 * t) + 0.25 * Math.sin(K1 * 2 * z - 0.02 * t) + 0.15 * Math.sin(t * TAU / 55);
    return { speed: 1.0 + 0.12 * Math.sin(K1 * 3 * (x - z) + 0.05 * t) - 0.3 * shelter, direction: dir + 0.5 * shelter * Math.sin(t * 0.35), turbulence: 0.06 + 0.2 * shelter, updraft: Math.min(1.5, up), drag: 0 };
  },

  // cliffs, spires, basalt, stacks and vent cones are solid; pumice rafts and steam are not
  distanceToShore(x, z) {
    let d = Infinity;
    for (const c of ACOLS) d = Math.min(d, dist(x, z, c.x, c.z) - c.r * 1.05);
    for (const s of SPIRES) d = Math.min(d, dist(x, z, s.x, s.z) - 26);
    for (const o of ORGANS) d = Math.min(d, dist(x, z, o.x, o.z) - o.r);
    for (const s of STACKS) d = Math.min(d, dist(x, z, s.x, s.z) - s.r * 1.25);
    for (const v of VENTS) d = Math.min(d, dist(x, z, v.x, v.z) - 5);
    for (const a of ARCHES) for (const f of a.feet) d = Math.min(d, dist(x, z, f.x, f.z) - f.r);
    d = Math.min(d, dist(x, z, PEAK.x, PEAK.z) - PEAK.R * 0.97);
    return d;
  },

  buildScene(group, kit) {
    const r = rng(15), hi = kit.hi;
    // black basalt veined with fire near the water; obsidian glass that mirrors the red sky; lava and steam
    const basaltMat = kit.fx({ name: 'lava.basalt', ultra: { rough: [0.8, 0.92], roughMix: 1, wet: 1.0 }, features: ['DETAIL', 'VEINS', 'SOFTBANDS'], color: 0x1a1618, emissive: 0xff4a08, emissive2: 0xffb030, params: [0.05, 0.05, 9, 1.1], detail: [0.5, 0.06, 0.1, 0.9], rim: 0x5a1a08, rimPow: 3, spec: 0.1 });
    const crustMat = kit.fx({ name: 'lava.crust', ultra: { rough: [0.82, 0.94], roughMix: 1, wet: 0.8 }, features: ['DETAIL', 'VEINS'], color: 0x1c1618, emissive: 0xff6a14, emissive2: 0xffe070, params: [0.09, 0.05, 16, 1.4], detail: [0.9, 0.05, 0.1, 0.92], rim: 0x6a2008, rimPow: 3, spec: 0.1 });
    const obsidianMat = kit.fx({ name: 'lava.obsidian', features: ['METAL', 'VEINS'], color: 0x0c0a10, emissive: 0xff3a08, emissive2: 0xff9a20, params: [0.03, 0.03, 22, 0.6], detail: [0.5, 0, 0, 0.1], rim: 0x3a0a02, rimPow: 4, spec: 1.0 });
    const fallMat = kit.fx({ name: 'lava.falls', features: ['BEAM'], color: 0xff7a1a, params: [3.0, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const steamMat = kit.fx({ name: 'lava.steam', features: ['BEAM'], color: 0xe8b8a0, params: [0.55, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const ringMat = kit.fx({ name: 'lava.vent.rings', features: ['RIPPLE'], color: 0xff7a20, params: [0.14, 5, 0.9, 1.4], additive: true, transparent: true, depthWrite: false });
    const pumiceMat = kit.fx({ name: 'lava.pumice', ultra: { rough: [0.85, 0.95], roughMix: 1 }, features: ['DETAIL', 'SPECKLE'], color: 0x5a524e, color2: 0x8a7a70, detail: [2, 0.02, 0.5, 0.9], rim: 0x6a2a10, rimPow: 3, spec: 0.1 });
    const farMat = kit.fx({ name: 'lava.far', features: ['FAR', 'DETAIL', 'VEINS', 'SOFTBANDS'], color: 0x161214, emissive: 0xff4a08, emissive2: 0xffa020, params: [0.006, 0.05, 90, 0.5], detail: [0.03, 1.5, 0.1, 0.93], rim: 0x5a1a08, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });
    const smokeMat = kit.fx({ name: 'lava.far.smoke', features: ['FAR', 'DETAIL'], color: 0x2a201e, emissive: 0x3a1206, detail: [0.01, 6, 0.3, 0.95], alpha: 0.8, transparent: true, depthWrite: false, rim: 0x6a2a10, rimPow: 2 });
    const craterMat = kit.fx({ name: 'lava.far.crater', features: ['FAR', 'GLOW', 'PULSE'], color: 0xff5a10, emissive: 0xff8a20, params2: [0, 1, 0.5, 0], additive: true, transparent: true, depthWrite: false });

    // mid layer: amphitheatres with lava falls on their inner face, and obsidian groves
    const FALLS = [];
    for (const a of AMPHI) {
      const m = kit.mesh(amphiGeometry(a, hi), basaltMat, 'lava.amphitheatre'); m.position.set(a.x, 0, a.z); group.add(m);
      for (let k = 0; k < 4; k++) {   // falls from notches along the back of the horseshoe
        const c = a.cols[Math.floor((0.2 + 0.6 * (k / 3)) * (a.cols.length - 1))], th = Math.atan2(wrapD(c.z - a.z, T), wrapD(c.x - a.x, T));
        FALLS.push({ x: c.x - Math.cos(th) * c.r * 1.0, z: c.z - Math.sin(th) * c.r * 1.0, y: c.h * 0.92, ry: -th + Math.PI / 2, w: r.range(3, 6) });
      }
    }
    for (const s of SPIRES) { const m = kit.mesh(spireGeometry(s, hi), obsidianMat, 'lava.obsidian'); m.position.set(s.x, 0, s.z); group.add(m); }
    // near layer: organ-pipe basalt, crusted stacks
    for (const o of ORGANS) { const m = kit.mesh(basaltCluster({ radius: o.r, col: hi ? 2.9 : 3.6, hMin: 3, hMax: o.hMax, seed: o.seed % 9973 }), basaltMat, 'lava.organ'); m.position.set(o.x, -1, o.z); group.add(m); }
    for (const s of STACKS) { const m = kit.mesh(stackGeometry(s, hi), crustMat, 'lava.stack'); m.position.set(s.x, 0, s.z); m.rotation.y = r() * TAU; group.add(m); }

    // sea arches near the start
    for (const a of ARCHES) { const m = kit.mesh(archGeometry(a, hi), basaltMat, 'lava.arch'); m.position.set(a.x, 0, a.z); m.rotation.y = a.ry; group.add(m); }
    // the caldera cone, its crater glow, lava rivers on its flank, and the ash plume
    const peakMat = kit.fx({ name: 'lava.peak', features: ['DETAIL', 'VEINS', 'SOFTBANDS'], color: 0x1a1416, emissive: 0xff4a08, emissive2: 0xffb030, params: [0.012, 0.06, 120, 0.7], detail: [0.08, 0.6, 0.1, 0.9], rim: 0x6a1a06, rimPow: 3, spec: 0.1 });
    const peak = kit.mesh(peakGeometry(hi), peakMat, 'lava.peak'); peak.position.set(PEAK.x, 0, PEAK.z); group.add(peak);
    const glowMat = kit.fx({ name: 'lava.peak.crater', features: ['GLOW', 'PULSE'], color: 0xff6a18, emissive: 0xff9a30, params2: [0, 1, 0.6, 0], alpha: 0.9, additive: true, transparent: true, depthWrite: false });
    const craterGlow = kit.mesh(new THREE.CylinderGeometry(PEAK.R * 0.2, PEAK.R * 0.26, 40, hi ? 40 : 20, 1, true), glowMat, 'lava.peak.glow');
    craterGlow.position.set(PEAK.x, PEAK.H + 6, PEAK.z); craterGlow.renderOrder = 6; group.add(craterGlow);
    const ashMat = kit.fx({ name: 'lava.ash', features: ['GRAD', 'DETAIL'], color: 0xa84a1c, color2: 0x3a3230, emissive: 0x2a0c04, params: [1, 1, 0, 420], detail: [0.012, 10, 0.3, 0.95], alpha: 0.88, transparent: true, depthWrite: false, rim: 0x6a3020, rimPow: 2 });
    const ash = kit.mesh(plumeGeometry(hi), ashMat, 'lava.ash.plume'); ash.position.set(PEAK.x, PEAK.H - 10, PEAK.z); ash.renderOrder = 4; group.add(ash);
    // embers streaming sideways across the sky in long bands, round the boat
    const emberMat = kit.fx({ name: 'lava.embers', features: ['GLOW'], color: 0xff8a2a, emissive: 0xffa040, alpha: 0.9, additive: true, transparent: true, depthWrite: false });
    const emberGeo = new THREE.CylinderGeometry(0.09, 0.03, 1, 4, 1); emberGeo.rotateZ(Math.PI / 2);
    const EMB = [];
    for (let b = 0; b < 5; b++) { const y0 = 70 + b * 60 + r.range(-15, 15), z0 = r.range(-500, 500), tilt = r.range(-0.15, 0.15);
      for (let k = 0; k < (hi ? 130 : 70); k++) EMB.push({ x0: r.range(0, 1400), y: y0 + r.range(-10, 10), z: z0 + r.range(-40, 40), tilt, v: r.range(18, 30), len: r.range(2.5, 7), ph: r() * TAU }); }
    const embers = kit.instanced(emberGeo, emberMat, EMB.length, 'lava.embers'); embers.renderOrder = 6; group.add(embers);
    const placeEmbers = (time, bx, bz) => {
      EMB.forEach((e, i) => {
        const lx = ((e.x0 + time * e.v) % 1400) - 700;
        setInst(embers, i, bx + lx, e.y + lx * e.tilt + 3 * Math.sin(time * 0.7 + e.ph), bz + e.z, 0.05 * Math.sin(e.ph), e.len, 0, 0, 1);
      });
      embers.instanceMatrix.needsUpdate = true;
    };
    placeEmbers(0, SPAWN.x, SPAWN.z);

    // lava falls (with steam where they hit), steam vents with rings of fire on the water
    const falls = kit.instanced(lavaFallGeometry(hi), fallMat, Math.max(1, FALLS.length), 'lava.falls');
    FALLS.forEach((f, i) => setInst(falls, i, f.x, f.y, f.z, f.ry, f.w, 0, Math.PI, f.y + 2));
    const PLUMES = [...VENTS.map((v) => ({ x: v.x, z: v.z, h: v.h, w: v.w })), ...FALLS.map((f) => ({ x: f.x, z: f.z, h: r.range(30, 50), w: f.w * 1.6 }))];
    const steam = kit.instanced(steamGeometry(hi), steamMat, PLUMES.length, 'lava.steam');
    PLUMES.forEach((p, i) => setInst(steam, i, p.x, -1, p.z, r() * TAU, p.w, 0, 0, p.h));
    const ringGeo = new THREE.PlaneGeometry(1, 1); ringGeo.rotateX(-Math.PI / 2);
    const rings = kit.instanced(ringGeo, ringMat, PLUMES.length, 'lava.vent.rings');
    PLUMES.forEach((p, i) => setInst(rings, i, p.x, 0.15, p.z, r() * TAU, p.w * 7));
    const coneGeo = jaggedColumn({ height: 5, radius: 4.5, top: 0.45, sides: hi ? 12 : 8, rings: 4, jag: 0.2, seed: 9 }); coneGeo.translate(0, -1.5, 0);
    const cones = kit.instanced(coneGeo, crustMat, VENTS.length, 'lava.vent.cones');
    VENTS.forEach((v, i) => setInst(cones, i, v.x, 0, v.z, r() * TAU, 1));
    falls.renderOrder = steam.renderOrder = rings.renderOrder = 6;
    group.add(falls, steam, rings, cones);

    // pumice rafts, awash
    const pGeos = [0, 1, 2].map((v) => rockGeometry({ radius: 1, detail: 2, rough: 0.5, seed: 60 + v * 5, squashY: 0.2, flatBottom: true }));
    const RAFTS = place([], kit.n(240), 40, clearOf([start, AMPHI, SPIRES, ORGANS, STACKS], 12), (x, z) => ({ x, z, s: r.range(2, 9), v: Math.floor(r() * 3) }));
    const rafts = pGeos.map((g, v) => kit.instanced(g, pumiceMat, Math.max(1, RAFTS.filter((o) => o.v === v).length), `lava.pumice.${v}`));
    const ri = [0, 0, 0]; for (const o of RAFTS) setInst(rafts[o.v], ri[o.v]++, o.x, -0.15, o.z, r() * TAU, o.s, 0, 0, o.s * 0.5);
    group.add(...rafts);

    // far layer: the caldera rim, and the volcano to the north with its crater glow and smoke
    const horizon = new THREE.Group(); horizon.name = 'lava.horizon'; horizon.userData.noWrap = true;
    for (const [R, hMin, hMax, seed] of [[1800, 140, 320, 4], [2500, 260, 520, 11]]) {
      const g = ridgeRing({ R, hMin, hMax, seed, rows: 2, profile: 'stepped', spires: (q) => {
        const out = [];
        for (let i = 0; i < 16; i++) {   // terraced basalt buttes and a few broad, low cones standing off the rim
          const a = q() * TAU, d = R * q.range(0.93, 1.0), hh = hMax * q.range(0.5, 0.95);
          const c = i % 4 === 3 ? butteGeometry({ height: hh, radius: hh * q.range(0.9, 1.3), seed: 8 + i, cap: 'round', sides: 20 })
            : butteGeometry({ height: hh, radius: hh * q.range(0.4, 0.75), seed: 8 + i, cap: 'flat', stretch: q.range(1, 1.6) });
          c.applyMatrix4(M4(Math.cos(a) * d, -20, Math.sin(a) * d, 0, q() * TAU, 0)); out.push(c);
        }
        return out;
      } });
      const m = kit.mesh(g, farMat, 'lava.far.rim'); m.frustumCulled = false; horizon.add(m);
    }
    const VX = 0, VZ = -3000;
    const volcano = kit.mesh(jaggedColumn({ height: 900, radius: 950, top: 0.17, sides: 96, rings: 30, jag: 0.05, seed: 21 }), farMat, 'lava.far.volcano');
    volcano.position.set(VX, -40, VZ); volcano.frustumCulled = false;
    const crater = kit.mesh(new THREE.TorusGeometry(150, 26, 10, 48), craterMat, 'lava.far.crater'); crater.rotation.x = Math.PI / 2; crater.position.set(VX, 862, VZ); crater.frustumCulled = false;
    const puffs = [];
    for (let k = 0; k < 9; k++) puffs.push(new THREE.IcosahedronGeometry(1, 3).scale(1, 0.8, 1).translate(r.range(-0.4, 0.4) + k * 0.25, k * 1.1, r.range(-0.4, 0.4)).scale(1 + k * 0.12, 1, 1 + k * 0.12));
    const plume = kit.mesh(mergeFree(puffs), smokeMat, 'lava.far.smoke'); plume.scale.setScalar(150); plume.position.set(VX, 900, VZ); plume.frustumCulled = false; plume.renderOrder = 4;
    horizon.add(volcano, crater, plume);
    group.add(horizon);

    return {
      update(dt, time, boat) {
        if (boat) horizon.position.set(boat.x, 0, boat.z);
        plume.rotation.y = time * 0.01; ash.rotation.y = 0.02 * Math.sin(time * 0.05);
        if (boat) placeEmbers(time, boat.x, boat.z);
      },
      dispose() {},
    };
  },
};
