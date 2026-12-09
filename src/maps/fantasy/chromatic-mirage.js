// chromatic-mirage.js — Map 10: The Chromatic Mirage Canyon. A flooded slot canyon out of a surrealist painting:
// sculpted, banded walls of sandstone and opal whose colours slide from burnt orange through violet to electric teal as
// you pass, water like liquid gold in the low sun, waterfalls pouring upward into mist, and glowing crystal bridges
// strung from rim to rim. Three height layers:
//   near (30-150 m): the canyon walls themselves, 70-150 m high and undercut in flowing bands, with the upward falls
//                    climbing them; sandstone hoodoos in the pools;
//   mid (150-600 m): crystal bridges and natural stone arches spanning the canyon ahead, hoodoo towers 50-115 m
//                    standing in the wide pools;
//   far (600 m+):    buttes and mesas above the plateau all round.
import * as THREE from 'three';
import { TAU, rng, wrapD, smooth, tileNoise, fbm2, organicTube, jaggedColumn, crystalGeometry, archGeometry, setInst, ridgeRing, M4, mergeFree } from './core.js';

const T = 2600;
const K1 = TAU / T;
const zc = (x) => 300 * Math.sin(K1 * x) + 110 * Math.sin(2 * K1 * x + 0.7) + 40 * Math.sin(3 * K1 * x + 2);   // centre line (seamless)
const zcd = (x) => 300 * K1 * Math.cos(K1 * x) + 220 * K1 * Math.cos(2 * K1 * x + 0.7) + 120 * K1 * Math.cos(3 * K1 * x + 2);
const POOLS = [-650, 650];
// the start: on a straight reach (the canyon runs along +x here), widened into a broad corridor so you set off with both
// walls and the sky between them in view, the second pool opening ahead
const START_X = 380, START_W = 95;
// half-width of the water: squeezes to ~70 m in the slots, opens to ~300 m in the two pools
const HW = (x) => 72 + 60 * (0.5 + 0.5 * Math.sin(3 * K1 * x + 1.3)) + POOLS.reduce((s, p) => s + 170 * Math.exp(-Math.pow(wrapD(x - p, T) / 150, 2)), 0)
  + START_W * Math.exp(-Math.pow(wrapD(x - START_X, T) / 170, 2));
const HW_MIN = 72, HW_MAX = 72 + 60 + 170;
const off = (x, z) => wrapD(z - zc(x), T);
const rimH = (x) => 95 + 45 * tileNoise(x, 0, T, 1 / 260) + 18 * tileNoise(x, 50, T, 1 / 60);   // wall height
const SPAWN = { x: START_X, z: zc(START_X) };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(1010);
const HOODOOS = [];
for (const p of POOLS) {
  for (let k = 0; k < 7; k++) {
    const x = p + L.range(-170, 170), hw = HW(x), z = zc(x) + L.range(-0.55, 0.55) * hw;
    if (dist(x, z, SPAWN.x, SPAWN.z) < 150 || HOODOOS.some((o) => dist(x, z, o.x, o.z) < 70) || Math.abs(off(x, z)) > hw - 45) continue;
    HOODOOS.push({ x, z, h: L.range(50, 115), r: L.range(9, 16), seed: 1 + Math.floor(L() * 1e4) });
  }
}
const BRIDGES = [], ARCHES = [];
for (let k = 0; k < 6; k++) { const x = -T / 2 + (k + 0.3) * (T / 6) + L.range(-60, 60); BRIDGES.push({ x, y: rimH(x) * L.range(0.34, 0.62), seed: 10 + k }); }
for (let k = 0; k < 3; k++) { const x = -T / 2 + (k + 0.8) * (T / 3) + L.range(-40, 40); ARCHES.push({ x, seed: 30 + k }); }
const FALLS = [{ x: SPAWN.x + 90, side: 1, w: 18, ph: 0.4 }, { x: SPAWN.x + 150, side: -1, w: 16, ph: 2.1 }];   // two either side of the course just ahead of the start
for (let k = 0; FALLS.length < 40 && k < 400; k++) {
  const x = L.range(-T / 2, T / 2), side = L() < 0.5 ? -1 : 1;
  if (FALLS.some((f) => Math.abs(wrapD(x - f.x, T)) < 45 && f.side === side) || Math.abs(wrapD(x - SPAWN.x, T)) < 60) continue;
  FALLS.push({ x, side, w: L.range(9, 22), ph: L() * TAU });
}

// ---- geometry ----
// how far the wall face is set back from the water's edge at height y (flowing undercut bands; always >= 0)
const erode = (x, y) => 4.5 + 4.5 * Math.sin(y * 0.11 + 3 * fbm2(x * 0.004, 1.7, 3)) + 2.2 * Math.sin(y * 0.29 + x * 0.013) + 5 * Math.exp(-Math.max(0, y) / 7);
// carved vertical relief along the wall: deep alcoves between buttress ribs, finer flutes on them (>= 0, a setback)
const relief = (x, y, side) => {
  const q = x + side * 377, w = fbm2(q * 0.006, y * 0.004 + side, 2);
  const rib = Math.pow(0.5 + 0.5 * Math.sin(q * 0.052 + 4 * w), 2.2), flute = Math.pow(0.5 + 0.5 * Math.sin(q * 0.23 + y * 0.012 + 2 * w), 3);
  return 15 * rib + 3.2 * flute * (1 - 0.6 * rib);
};
// one stretch of wall (one side), in local coordinates round its centre; face, rim lip and the plateau behind it
function wallSegment(x0, x1, side, hi) {
  const nu = hi ? 64 : 34, nv = hi ? 44 : 26, back = hi ? 8 : 5;
  const cx = (x0 + x1) / 2, cz = zc(cx) + side * (HW(cx) + 30);
  const cols = nv + 1 + back, pos = new Float32Array((nu + 1) * cols * 3), uv = new Float32Array((nu + 1) * cols * 2), idx = [];
  for (let i = 0; i <= nu; i++) {
    const x = x0 + (x1 - x0) * (i / nu), bank = zc(x) + side * HW(x), top = rimH(x);
    for (let j = 0; j < cols; j++) {
      let y, o;
      if (j <= nv) { const v = j / nv; y = -6 + (top + 6) * v; o = erode(x, y) + relief(x, y, side) * smooth(-6, 10, y) + (v > 0.94 ? (v - 0.94) * 120 : 0); }
      else { const b = (j - nv) / back; o = erode(x, top) + relief(x, top, side) + 7 + Math.pow(b, 1.6) * (T / 2 - HW(x) - 40); y = top + 3 - 8 * b + 10 * (tileNoise(x, o, T, 1 / 90) - 0.5) * b; }
      const k = i * cols + j;
      pos[k * 3] = x - cx; pos[k * 3 + 1] = y; pos[k * 3 + 2] = bank + side * o - cz;
      uv[k * 2] = x; uv[k * 2 + 1] = y;
    }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < cols - 1; j++) {
    const a = i * cols + j, b = a + cols, c = a + 1, d = b + 1;
    if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return { g, cx, cz };
}
// a hoodoo: a stack of rounded, banded drums with a hard cap rock (base at y = -4)
function hoodooGeometry(o, hi) {
  const r = rng(o.seed), prof = [], n = hi ? 40 : 22;
  for (let i = 0; i <= n; i++) {
    const t = i / n, y = -4 + (o.h + 4) * t;
    const w = o.r * (1 - 0.45 * t) * (0.82 + 0.18 * Math.cos(t * 18 + r() * 0.4)) * (t > 0.88 ? 1.35 : 1);
    prof.push(new THREE.Vector2(Math.max(0.5, w), y));
  }
  prof.push(new THREE.Vector2(0, o.h + 1.5));
  const g = new THREE.LatheGeometry(prof, hi ? 28 : 16), p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k), y = p.getY(k), a = Math.atan2(z, x), f = 1 + 0.08 * (fbm2(Math.cos(a) * 1.5 + o.seed, y * 0.05 + Math.sin(a) * 1.5, 3) - 0.5) * 2; p.setX(k, x * f); p.setZ(k, z * f); }
  g.computeVertexNormals(); return g;
}
// a crystal bridge: a faceted span with crystal clusters hanging beneath (local x across the canyon)
function bridgeGeometry(span, hi, seed) {
  const r = rng(seed), pts = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(new THREE.Vector3((t - 0.5) * span, -Math.sin(t * Math.PI) * span * 0.06, Math.sin(t * 9 + seed) * 2)); }
  const parts = [organicTube(pts, { segments: hi ? 80 : 44, radial: 6, radius: (t) => 2.2 + 1.6 * Math.pow(Math.abs(t - 0.5) * 2, 3), bulge: 0.05, seed })];
  const curve = new THREE.CatmullRomCurve3(pts);
  for (let k = 0; k < (hi ? 26 : 16); k++) {
    const t = r.range(0.08, 0.92), p = curve.getPointAt(t), h = r.range(4, 13), c = crystalGeometry({ height: h, radius: h * 0.16, sides: 6, tip: 0.3 });
    c.applyMatrix4(M4(p.x, p.y, p.z, Math.PI + r.range(-0.4, 0.4), r() * TAU, r.range(-0.4, 0.4))); parts.push(c);
  }
  for (let k = 0; k < (hi ? 12 : 6); k++) {
    const t = r.range(0.1, 0.9), p = curve.getPointAt(t), h = r.range(3, 7), c = crystalGeometry({ height: h, radius: h * 0.18, sides: 6, tip: 0.3 });
    c.applyMatrix4(M4(p.x, p.y + 1.5, p.z, r.range(-0.5, 0.5), r() * TAU, r.range(-0.5, 0.5))); parts.push(c);
  }
  return mergeFree(parts);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'chromatic-mirage',
  name: 'The Chromatic Mirage Canyon',
  tagline: 'Foil flat out down a flooded slot canyon of shifting opal walls, under crystal bridges and waterfalls that pour into the sky.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x221a5a, mid: 0x8a4a8a, horizon: 0xffa25a, below: 0x6a3a40, sunColor: 0xffc070, sunSize: 1.6, glow: 0.6, glowPower: 9, halo: 0.25, stars: 0.2,
      clouds: { lit: 0xffb070, dark: 0x5a2e6a, amount: 0.35, scale: 0.7, speed: 0.01, top: 0.28 } },
    fog: { color: 0x9a5a7a, density: 0.0005, height: 90, sunGlow: 0xffa040 },
    sun: { dir: [0.35, 0.22, -0.91], color: 0xffc080, intensity: 1.2 },
    hemi: { sky: 0xa08ad8, ground: 0x8a4a2a, intensity: 0.95 },
    exposure: 1.0,
    bloom: { strength: 0.42, threshold: 0.84, radius: 0.55 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x3a1e10, shallow: 0xc8902e, foam: 0xfff0c8,
    reflectivity: 1.0, fresnelPower: 4, r0: 0.08, clarity: 0.1, chop: 0.12, mirror: 0.85, specPower: 300,
    waveHeight: 0.25, foamAmount: 0.15, iridescence: 0.05,
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x4a1c24, fogMid: 0xc95432, fogHorizon: 0xf7b267, fogStart: 30, fogEnd: 3500, fogHeightFalloff: 0.012, rim: 0.25, exposure: 1.02, key: 0xffc080,   // warm desert haze between the walls
    water: { shallow: 0xe8b060, mid: 0xa86a2a, deep: 0x3a1e10, bands: [1, 5], foamWidth: 1.2 },
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.75, bloom: { strength: 0.4, radius: 0.55 },
    fog: { density: 0.0011, falloff: 0.025, sunPower: 5 },   // warm desert haze between the bends
    shafts: { color: 0xffc080, gain: 0.45 },
    water: { micro: 0.6, distortion: 0.05, absorb: [0.2, 0.35, 0.6], foamWidth: 1.2, foam: 0.7 },
    particles: 1.6, bounce: 0x6a4a1a,
  },
  particles: { count: 800, color: 0xffd070, color2: 0x7affe8, size: 0.12, shape: 'dot', box: [90, 30, 90], y: [0.3, 40], rise: 0.35, brightness: 1.0, additive: true },
  trail: { mode: 'foam', width: 1.1, life: 14, brightness: 0.9 },

  // the canyon funnels the wind: the narrower the walls, the harder it blows, swinging with the bends
  windField(x, z, t) {
    const w = HW(x), squeeze = (HW_MAX - w) / (HW_MAX - HW_MIN);
    const bend = Math.atan(zcd(x));
    const o = Math.abs(off(x, z)), wallLee = smooth(w - 30, w, o);
    return { speed: 0.72 + 0.75 * squeeze * squeeze + 0.05 * Math.sin(K1 * 5 * x - 0.06 * t) - 0.2 * wallLee,
      direction: -Math.PI / 2 + 0.5 * bend + 0.06 * Math.sin(t * TAU / 50), turbulence: 0.03 + 0.1 * squeeze + 0.15 * wallLee, updraft: 0, drag: 0 };
  },

  // the walls at the water's edge, and the hoodoos
  distanceToShore(x, z) {
    let d = HW(x) - Math.abs(off(x, z)) - 1;
    for (const o of HOODOOS) d = Math.min(d, dist(x, z, o.x, o.z) - o.r * 1.05);
    return d;
  },

  buildScene(group, kit) {
    const r = rng(46), hi = kit.hi;
    const wallMat = kit.fx({ name: 'mirage.walls', ultra: { rough: [0.82, 0.95], roughMix: 1, wet: 1.5, scale: 1.4, bump: 0.02 }, features: ['STRATA', 'DETAIL', 'WET'], color: 0x9a4624, color2: 0x5a3070, params: [0.3, 0.4, 0, 0], params2: [0, 1, 1.6, 0], detail: [0.12, 0.45, 0.1, 0.9], rim: 0x8a4a3a, rimPow: 3, spec: 0.1, side: THREE.DoubleSide });
    const hoodooMat = kit.fx({ name: 'mirage.hoodoo', ultra: { rough: [0.82, 0.95], roughMix: 1, wet: 1.5, scale: 1.4, bump: 0.02 }, features: ['STRATA', 'DETAIL', 'WET'], color: 0xc0602a, color2: 0x7a3a5a, params: [0.35, 0.6, 0, 0], params2: [0, 1, 1.4, 0], detail: [0.2, 0.15, 0.1, 0.9], rim: 0xffb070, rimPow: 3, spec: 0.1 });
    const archMat = kit.fx({ name: 'mirage.arch', ultra: { rough: [0.82, 0.95], roughMix: 1, wet: 0, scale: 1.4, bump: 0.02 }, features: ['STRATA', 'DETAIL'], color: 0xa04a3a, color2: 0x3a6a8a, params: [0.3, 0.6, 0, 0], detail: [0.15, 0.15, 0.1, 0.9], rim: 0x6af0ff, rimPow: 3, spec: 0.1 });
    const crystalMat = kit.fx({ name: 'mirage.crystal', features: ['ICE', 'IRID'], color: 0x4a8af0, color2: 0xe0ffff, emissive: 0x1a8ab0, params: [0.8, 0.8, 1.6, 0], rim: 0xb0ffff, rimPow: 1.6, spec: 0.9 });
    const glowMat = kit.fx({ name: 'mirage.crystal.glow', features: ['GLOW', 'PULSE'], color: 0x7af8ff, emissive: 0x2aa8d0, params2: [0, 1, 0.8, 0.05], alpha: 0.75, additive: true, transparent: true, depthWrite: false });
    const fallMat = kit.fx({ name: 'mirage.upfall', features: ['BEAM'], color: 0xd8fff8, params: [3.6, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const swirlMat = kit.fx({ name: 'mirage.upfall.base', features: ['RIPPLE'], color: 0xfff0c0, params: [0.12, 6, 1.6, 1.4], additive: true, transparent: true, depthWrite: false });
    const farMat = kit.fx({ name: 'mirage.far', ultra: { rough: [0.85, 0.95], roughMix: 1, wet: 0 }, features: ['FAR', 'STRATA', 'DETAIL'], color: 0x8a3a2a, color2: 0x4a2a5a, params: [0.08, 0.4, 0, 0], detail: [0.03, 1.5, 0.1, 0.93], rim: 0xffa060, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });

    // the walls: 20 stretches a side, each meshed round its own centre so it wraps cleanly
    const NS = 20, SL = T / NS;
    for (let k = 0; k < NS; k++) for (const side of [-1, 1]) {
      const { g, cx, cz } = wallSegment(-T / 2 + k * SL, -T / 2 + (k + 1) * SL, side, hi);
      const m = kit.mesh(g, wallMat, 'mirage.walls'); m.position.set(cx, 0, cz); group.add(m);
    }
    for (const o of HOODOOS) { const m = kit.mesh(hoodooGeometry(o, hi), hoodooMat, 'mirage.hoodoo'); m.position.set(o.x, 0, o.z); group.add(m); }

    // natural arches and crystal bridges spanning rim to rim (each meshed at the canyon centre, turned across it)
    for (const a of ARCHES) {
      const hw = HW(a.x), span = 2 * hw + 70, top = rimH(a.x);
      const g = archGeometry({ span, height: top * 0.95, thickness: 11, seed: a.seed, radial: hi ? 18 : 11, segments: hi ? 70 : 40, bulge: 0.18, gnarl: 0.1, flutes: 4, flute: 0.2 });
      const m = kit.mesh(g, archMat, 'mirage.arch'); m.position.set(a.x, 0, zc(a.x)); m.rotation.y = Math.PI / 2 - Math.atan(zcd(a.x)) + Math.PI / 2; group.add(m);
    }
    for (const b of BRIDGES) {
      const hw = HW(b.x), span = 2 * hw + 50 + 2 * erode(b.x, b.y);
      const g = bridgeGeometry(span, hi, b.seed);
      const ry = Math.PI / 2 - Math.atan(zcd(b.x)) + Math.PI / 2;
      const m = kit.mesh(g, crystalMat, 'mirage.bridge'); m.position.set(b.x, b.y, zc(b.x)); m.rotation.y = ry; group.add(m);
      const halo = kit.mesh(g.clone().scale(1.04, 1.25, 1.25), glowMat, 'mirage.bridge.glow'); halo.position.copy(m.position); halo.rotation.y = ry; group.add(halo);
    }

    // waterfalls pouring upward off the water's edge, climbing the walls into mist
    const fg = new THREE.CylinderGeometry(1.7, 0.8, 1, hi ? 18 : 10, hi ? 12 : 6, true, -Math.PI / 2, Math.PI); fg.translate(0, 0.5, 0);
    const falls = kit.instanced(fg, fallMat, FALLS.length, 'mirage.upfalls');
    const sg = new THREE.PlaneGeometry(2, 2); sg.rotateX(-Math.PI / 2);
    const swirls = kit.instanced(sg, swirlMat, FALLS.length, 'mirage.upfalls.base');
    FALLS.forEach((f, i) => {
      const bank = zc(f.x) + f.side * (HW(f.x) + erode(f.x, 2) + relief(f.x, 2, f.side) * smooth(-6, 10, 2) - 2), h = rimH(f.x) * r.range(1.05, 1.3);
      const ry = -Math.atan(zcd(f.x)) + (f.side > 0 ? 0 : Math.PI);
      setInst(falls, i, f.x, -0.5, bank, ry, f.w, 0, 0, h);
      setInst(swirls, i, f.x, 0.12, bank - f.side * f.w * 0.6, r() * TAU, f.w * 1.6);
      Object.assign(f, { bank, h, ry });
    });
    falls.renderOrder = swirls.renderOrder = 6;
    group.add(falls, swirls);
    // mist: a soft plume fanning up and out where each fall tops the rim, and a low veil of spray along its foot
    const mistMat = kit.fx({ name: 'mirage.mist', features: ['BEAM'], color: 0xfff0e2, params: [1.2, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const mg = new THREE.CylinderGeometry(3.4, 1.0, 1, hi ? 18 : 10, hi ? 6 : 3, true); mg.translate(0, 0.5, 0);
    const mists = kit.instanced(mg, mistMat, FALLS.length * 2, 'mirage.upfalls.mist');
    FALLS.forEach((f, i) => {
      setInst(mists, 2 * i, f.x, f.h * 0.7, f.bank - f.side * f.w * 0.5, f.ry, f.w * 1.15, 0, 0, f.h * 0.5);
      setInst(mists, 2 * i + 1, f.x, -1, f.bank - f.side * f.w * 0.7, f.ry, f.w * 1.7, 0, 0, 16);
    });
    mists.renderOrder = 7;
    group.add(mists);

    // far: buttes and mesas above the plateau all round
    const horizon = new THREE.Group(); horizon.name = 'mirage.horizon'; horizon.userData.noWrap = true;
    const far = kit.mesh(ridgeRing({ R: 1750, rows: 2, hMin: 130, hMax: 210, seed: 77, base: 60, spires: (q) => {
      const out = [];
      for (let i = 0; i < 30; i++) {
        const a = q() * TAU, hh = q.range(230, 380), c = jaggedColumn({ height: hh, radius: hh * q.range(0.25, 0.55), top: q.range(0.75, 0.95), sides: 9, rings: 10, jag: 0.08, seed: 80 + i });
        c.applyMatrix4(M4(Math.cos(a) * 2050 * q.range(0.96, 1.1), 0, Math.sin(a) * 2050 * q.range(0.96, 1.1), 0, q() * TAU, 0)); out.push(c);
      }
      return out;
    } }), farMat, 'mirage.far'); far.frustumCulled = false;
    horizon.add(far);
    group.add(horizon);

    return {
      update(dt, time, boat) { if (boat) horizon.position.set(boat.x, 0, boat.z); },
      dispose() {},
    };
  },
};
