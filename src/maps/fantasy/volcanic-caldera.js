// volcanic-caldera.js — Map 4: The Volcanic Caldera. Black water over a lake of cooling magma inside a vast caldera, under
// an ash sky lit red from below; cracks of fire glow through the water. Three height layers:
//   near (30-150 m): organ-pipe basalt clusters, lava-crusted stacks glowing at the waterline, steam vents rising in
//                    pillars from rings of fire on the water, rafts of pumice;
//   mid (150-600 m): groves of obsidian spires 50-110 m (black glass, veined with fire), and horseshoe cliff
//                    amphitheatres 55-100 m tall with lava falls pouring down their inner face into clouds of steam;
//   far (600 m+):    the caldera rim all round, lava rivers in its gullies, and the volcano itself to the north with a
//                    glowing crater and a column of smoke (rides with you).
import * as THREE from 'three';
import { TAU, rng, wrapD, jaggedColumn, rockGeometry, facetedPrism, basaltCluster, setInst, scatter, ridgeRing, M4, mergeFree } from './core.js';

const T = 2600;
const K1 = TAU / T;
const SPAWN = { x: 0, z: 0 };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(4409);
const place = scatter(L, T);
const clearOf = (lists, pad) => (x, z) => lists.every((list) => list.every((o) => dist(x, z, o.x, o.z) > (o.rad || 0) + pad));
const start = [{ x: SPAWN.x, z: SPAWN.z, rad: 130 }];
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

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'volcanic-caldera',
  name: 'Volcanic Caldera',
  tagline: 'Sail black water over fire inside a vast caldera, past obsidian spires and cliffs pouring lava into steam.',
  category: 'fantasy',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x0c090b, mid: 0x2a1412, horizon: 0x6a2812, below: 0x1a0a06, sunColor: 0xff8a40, sunSize: 2.2, glow: 0.4, glowPower: 8, halo: 0.2, stars: 0.15,
      clouds: { lit: 0xff6a2a, dark: 0x1a1214, amount: 0.75, scale: 0.55, speed: 0.01, top: 0.4 } },
    fog: { color: 0x34170f, density: 0.00042, height: 85, sunGlow: 0xff5a1a },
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
    return d;
  },

  buildScene(group, kit) {
    const r = rng(15), hi = kit.hi;
    // black basalt veined with fire near the water; obsidian glass that mirrors the red sky; lava and steam
    const basaltMat = kit.fx({ name: 'lava.basalt', features: ['DETAIL', 'VEINS'], color: 0x1a1618, emissive: 0xff4a08, emissive2: 0xffb030, params: [0.05, 0.05, 9, 1.1], detail: [0.5, 0.06, 0.5, 0.6], rim: 0x5a1a08, rimPow: 3, spec: 0.3 });
    const crustMat = kit.fx({ name: 'lava.crust', features: ['DETAIL', 'VEINS'], color: 0x221a18, emissive: 0xff5a10, emissive2: 0xffc040, params: [0.09, 0.08, 14, 1.4], detail: [0.9, 0.05, 0.6, 0.7], rim: 0x6a2008, rimPow: 3, spec: 0.25 });
    const obsidianMat = kit.fx({ name: 'lava.obsidian', features: ['METAL', 'VEINS'], color: 0x0c0a10, emissive: 0xff3a08, emissive2: 0xff9a20, params: [0.03, 0.03, 22, 0.6], detail: [0.5, 0, 0, 0.1], rim: 0x3a0a02, rimPow: 4, spec: 1.0 });
    const fallMat = kit.fx({ name: 'lava.falls', features: ['BEAM'], color: 0xff7a1a, params: [3.0, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const steamMat = kit.fx({ name: 'lava.steam', features: ['BEAM'], color: 0xe8b8a0, params: [0.55, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const ringMat = kit.fx({ name: 'lava.vent.rings', features: ['RIPPLE'], color: 0xff7a20, params: [0.14, 5, 0.9, 1.4], additive: true, transparent: true, depthWrite: false });
    const pumiceMat = kit.fx({ name: 'lava.pumice', features: ['DETAIL', 'SPECKLE'], color: 0x5a524e, color2: 0x8a7a70, detail: [2, 0.02, 0.5, 0.9], rim: 0x6a2a10, rimPow: 3, spec: 0.1 });
    const farMat = kit.fx({ name: 'lava.far', features: ['FAR', 'DETAIL', 'VEINS'], color: 0x161214, emissive: 0xff4a08, emissive2: 0xffa020, params: [0.006, 0.05, 90, 0.5], detail: [0.03, 1.5, 0.3, 0.8], rim: 0x5a1a08, rimPow: 2.5, spec: 0.15, side: THREE.DoubleSide });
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
      const g = ridgeRing({ R, hMin, hMax, seed, spires: (q) => {
        const out = [];
        for (let i = 0; i < 28; i++) {
          const a = q() * TAU, hh = hMax * q.range(1.0, 1.5), c = jaggedColumn({ height: hh, radius: hh * q.range(0.12, 0.2), top: 0.2, sides: 9, rings: 12, jag: 0.15, seed: 8 + i });
          c.applyMatrix4(M4(Math.cos(a) * R * q.range(1.0, 1.08), -20, Math.sin(a) * R * q.range(1.0, 1.08), 0, q() * TAU, 0)); out.push(c);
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
        plume.rotation.y = time * 0.01;
      },
      dispose() {},
    };
  },
};
