// bioluminescent-trench.js — Map 1: The Bioluminescent Night Trench. A winding channel of black water between towering
// basalt walls at night, under stars and a slow teal-violet aurora. Everything that lives here glows. Three height layers:
//   near (30-150 m): leviathan ribcages lying half sunk in the channel (sail through the tunnel of ribs), kelp spires
//                    strung with glowing floats, glowing anemone beds at every waterline, jellyfish drifting overhead;
//   mid (150-600 m): the trench walls, broken into buttresses 45-120 m tall with cold veins of light near the water, and a
//                    forest of lone sea stacks beyond them; a few giant jellyfish hang over the walls;
//   far (600 m+):    two rows of jagged trench rim with tall spires all round the horizon (rides with you).
// The water itself lights up where the hull and the wind touch it.
import * as THREE from 'three';
import { TAU, rng, wrapD, jaggedColumn, organicTube, setInst, scatter, ridgeRing, M4, mergeFree } from './core.js';

const T = 2400;
const K1 = TAU / T;
const W0 = 130;                                                             // half-width of the open channel
const zc = (x) => 240 * Math.sin(K1 * x) + 80 * Math.sin(2 * K1 * x + 1);   // the channel's centre line (seamless in T)
const zcd = (x) => 240 * K1 * Math.cos(K1 * x) + 160 * K1 * Math.cos(2 * K1 * x + 1);
const off = (x, z) => wrapD(z - zc(x), T);                                  // signed distance across the channel (≈)
const SPAWN = { x: 0, z: zc(0) };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(1301);
const place = scatter(L, T);
// trench walls: both sides, buttress columns marching along the channel, broken by gaps you can slip through
const WALLS = [];   // segments: { cx, cz, cols: [{ x, z, r, h }] }
for (const side of [-1, 1]) {
  let x = -T / 2 + L.range(0, 80);
  while (x < T / 2 - 60) {
    const len = L.range(160, 320), cols = [];
    for (let s = 0; s < len; s += L.range(13, 20)) {
      const xx = x + s, e = Math.sin((s / len) * Math.PI), o = W0 + L.range(55, 85) + (1 - e) * 25;
      cols.push({ x: xx, z: zc(xx) + side * o, r: L.range(9, 16) * (0.6 + 0.4 * e), h: (40 + 80 * Math.pow(e, 0.7)) * L.range(0.7, 1.05) + L.range(0, 12), lean: side * L.range(0.02, 0.12) });
    }
    if (cols.length > 2) {
      const cx = cols.reduce((a, c) => a + c.x, 0) / cols.length, cz = cols.reduce((a, c) => a + c.z, 0) / cols.length;
      WALLS.push({ cx, cz, cols, seed: 1 + Math.floor(L() * 1e6), side });
    }
    x += len + L.range(70, 140);   // a gap
  }
}
const COLS = WALLS.flatMap((w) => w.cols);
// leviathan ribcages lying along the channel (sail in one end, out the other)
const BONES = [];
for (let i = 0; i < 4; i++) {
  const x = -T / 2 + (i + 0.5) * T / 4 + L.range(-80, 80), side = i % 2 ? 1 : -1;
  BONES.push({ x, z: zc(x) + side * L.range(10, 40), ry: -Math.atan(zcd(x)), len: L.range(170, 220), w: L.range(70, 88), seed: 1 + Math.floor(L() * 1e6), flip: L() < 0.5 });
}
const clearOfBones = (x, z, pad) => BONES.every((b) => dist(x, z, b.x, b.z) > b.len * 0.5 + pad);
// lone sea stacks beyond the walls (mid layer)
const STACKS = place([], 46, 120, (x, z) => Math.abs(off(x, z)) > W0 + 190 && COLS.every((c) => dist(x, z, c.x, c.z) > c.r + 50),
  (x, z) => ({ x, z, r: L.range(10, 20), h: L.range(45, 115), seed: 1 + Math.floor(L() * 1e6), lean: L.range(-0.08, 0.08) }));
// near layer: obsidian sea stacks standing in the channel itself, to weave between (veins glow at their waterline)
const CHSTACKS = place([], 12, 150, (x, z) => { const o = Math.abs(off(x, z)); return o > 38 && o < W0 - 18 && clearOfBones(x, z, 35) && dist(x, z, SPAWN.x, SPAWN.z) > 110; },
  (x, z) => ({ x, z, r: L.range(7, 12), h: L.range(32, 68), seed: 1 + Math.floor(L() * 1e6), lean: L.range(-0.1, 0.1) }));
// submerged trench ridges: long spines of rock just under the surface along the channel, their veins glowing up through the water
const RIDGES = [];
for (let i = 0; i < 10; i++) { const x = -T / 2 + (i + 0.5) * T / 10 + L.range(-60, 60); RIDGES.push({ x, z: zc(x) + L.range(-60, 60), ry: -Math.atan(zcd(x)) + L.range(-0.3, 0.3), len: L.range(90, 170), seed: 1 + Math.floor(L() * 1e6) }); }
// lane boost: glowing corridors on the water every 160 m across the trench (the same pattern the water shader draws)
const LANE_S = 160, LANE_W = 0.07;
const laneAt = (x, z) => { const u = z / LANE_S + 0.12 * Math.sin(x * TAU / (LANE_S * 15)); return 1 - Math.min(1, Math.max(0, Math.abs(u - Math.floor(u) - 0.5) / LANE_W)); };
// kelp groves: along the channel edges under the walls, and round the stacks
const GROVES = place([], 70, 60, (x, z) => { const o = Math.abs(off(x, z)); return ((o > W0 - 35 && o < W0 + 40) || o > W0 + 170) && clearOfBones(x, z, 30) && COLS.every((c) => dist(x, z, c.x, c.z) > c.r + 14) && STACKS.every((s) => dist(x, z, s.x, s.z) > s.r + 10) && CHSTACKS.every((s) => dist(x, z, s.x, s.z) > s.r + 8) && dist(x, z, SPAWN.x, SPAWN.z) > 90; },
  (x, z) => ({ x, z, n: 3 + Math.floor(L() * 5) }));

// ---- geometry ----
// a buttress wall segment: overlapping jagged columns along a line, tall in the middle (local to cx, cz)
function wallGeometry(w, hi) {
  const r = rng(w.seed), parts = [];
  for (const c of w.cols) {
    const g = jaggedColumn({ height: c.h + 6, radius: c.r, top: r.range(0.18, 0.4), sides: hi ? 14 : 9, rings: hi ? 26 : 14, jag: 0.12, seed: 1 + Math.floor(r() * 1e5), lean: Math.abs(c.lean) * 0.5 });
    g.applyMatrix4(M4(wrapD(c.x - w.cx, T), -6, wrapD(c.z - w.cz, T), 0, -w.side * Math.PI / 2 + r.range(-0.4, 0.4), 0)); parts.push(g);   // leaning away from the channel
    if (r() < 0.35) {   // a lower shoulder at the foot
      const s = jaggedColumn({ height: c.h * r.range(0.2, 0.45), radius: c.r * r.range(0.7, 1.1), top: 0.5, sides: hi ? 11 : 8, rings: hi ? 10 : 6, jag: 0.16, seed: 1 + Math.floor(r() * 1e5) });
      s.applyMatrix4(M4(wrapD(c.x - w.cx, T) + r.range(-8, 8), -4, wrapD(c.z - w.cz, T) - w.side * c.r * 0.9, 0, r() * TAU, 0)); parts.push(s);
    }
  }
  return mergeFree(parts);
}
// a lone sea stack: a tall jagged column with a broken crown and a skirt of boulders
function stackGeometry(s, hi) {
  const r = rng(s.seed), parts = [];
  parts.push(jaggedColumn({ height: s.h, radius: s.r, top: r.range(0.2, 0.45), sides: hi ? 16 : 10, rings: hi ? 30 : 16, jag: 0.13, seed: s.seed % 9973, lean: s.lean }));
  for (let k = 0; k < 2 + Math.floor(r() * 3); k++) {   // crown spikes and a second, shorter column
    const a = r() * TAU, d = s.r * r.range(0.2, 0.6), h = s.h * r.range(0.25, 0.55), g = jaggedColumn({ height: h, radius: s.r * r.range(0.25, 0.5), top: 0.15, sides: hi ? 10 : 7, rings: hi ? 14 : 8, jag: 0.15, seed: 7 + k + (s.seed % 97) });
    g.applyMatrix4(M4(Math.cos(a) * d, k ? -4 : s.h * 0.72, Math.sin(a) * d, r.range(-0.12, 0.12), r() * TAU, r.range(-0.12, 0.12))); parts.push(g);
  }
  return mergeFree(parts);
}
// a leviathan ribcage lying belly-up: a spine along the top, ribs sweeping down into the water, a tail curling under
// (local frame: the spine runs along x, ribs span z, the open tunnel is about 0.8 w wide)
function ribcageGeometry(b, hi) {
  const r = rng(b.seed), parts = [], n = 12, seg = hi ? 52 : 28, rad = hi ? 10 : 7;
  const env = (t) => 0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.25 + 0.05));   // fuller toward the head end
  const apex = (t) => b.w * 0.62 * env(t);
  const spine = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10, x = (t - 0.5) * b.len;
    spine.push(new THREE.Vector3(x, apex(t) + 2 + Math.sin(t * 5 + b.seed) * 1.5, Math.sin(t * 3.1) * 2));
  }
  const tailEnd = spine[0].clone();
  const tail = [tailEnd, tailEnd.clone().add(new THREE.Vector3(-25, -14, 8)), tailEnd.clone().add(new THREE.Vector3(-48, -34, 22)), tailEnd.clone().add(new THREE.Vector3(-60, -46, 40))];
  parts.push(organicTube([...tail].reverse().concat(spine.slice(1)), { segments: hi ? 140 : 80, radial: rad + 2, radius: (t) => 1.2 + 2.4 * Math.sin(Math.PI * Math.min(1, t * 1.3)), bulge: 0.12, seed: b.seed % 997 }));
  for (let i = 0; i < 26; i++) {   // vertebra knobs along the spine
    const t = 0.08 + 0.9 * (i / 25), x = (t - 0.5) * b.len, y = apex(t) + 2 + Math.sin(t * 5 + b.seed) * 1.5;
    const k = new THREE.SphereGeometry(1, hi ? 12 : 7, hi ? 8 : 5); k.applyMatrix4(M4(x, y + 2.2, Math.sin(t * 3.1) * 2, 0, 0, 0)); k.scale(1, 1, 1);
    const sx = 1.5 + 1.6 * env(t); k.applyMatrix4(new THREE.Matrix4().makeTranslation(-x, -(y + 2.2), 0)); k.scale(sx * 0.7, sx, sx * 1.4); k.applyMatrix4(new THREE.Matrix4().makeTranslation(x, y + 2.2, 0));
    parts.push(k);
  }
  for (let i = 0; i < n; i++) {   // ribs: arcs from the spine down to each side, swept back, thinning toward the tips
    const t = 0.12 + 0.82 * (i / (n - 1)), x0 = (t - 0.5) * b.len, h = apex(t) + 2, half = b.w * 0.5 * env(t) + 6;
    for (const s of [-1, 1]) {
      const pts = [];
      for (let k = 0; k <= 6; k++) {
        const u = k / 6, ang = u * Math.PI * 0.5;
        pts.push(new THREE.Vector3(x0 - u * u * r.range(10, 16), h * Math.cos(ang) - u * 8 + (k === 6 ? -6 : 0), s * half * Math.sin(ang) * (1 + 0.12 * Math.sin(u * Math.PI))));
      }
      parts.push(organicTube(pts, { segments: seg, radial: rad, radius: (u) => (2.3 - 1.3 * u) * (0.7 + 0.3 * env(t)), bulge: 0.08, seed: (b.seed + i * 7 + (s > 0 ? 3 : 0)) % 997 }));
    }
  }
  const g = mergeFree(parts); if (b.flip) g.rotateY(Math.PI);   // which end the tail is at
  return g;
}
// a kelp spire: a thin twisting stalk with glowing gas floats on it (unit height ≈ 1; scaled per instance)
function kelpGeometry(seed, hi) {
  const r = rng(seed), pts = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector3(Math.sin(t * 5 + seed) * 0.05 * t, t - 0.03, Math.cos(t * 4 + seed) * 0.05 * t)); }
  const stalk = organicTube(pts, { segments: hi ? 28 : 16, radial: hi ? 7 : 5, radius: (t) => 0.014 * (1.3 - 0.7 * t), bulge: 0.1, seed });
  const floats = [], blades = [];
  const curve = new THREE.CatmullRomCurve3(pts);
  for (let k = 0; k < 6; k++) {
    const t = 0.3 + 0.68 * (k / 5) + r.range(-0.04, 0.04), p = curve.getPointAt(Math.min(1, t));
    const f = new THREE.IcosahedronGeometry(1, 1); const s = 0.018 + 0.016 * r();
    f.applyMatrix4(M4(p.x + r.range(-0.02, 0.02), p.y, p.z + r.range(-0.02, 0.02), 0, 0, 0, s)); f.scale(1, 1, 1); floats.push(f);
    const bl = new THREE.PlaneGeometry(0.05, 0.22, 1, 4); const pa = bl.attributes.position;
    for (let v = 0; v < pa.count; v++) { const y = pa.getY(v) + 0.11; pa.setX(v, pa.getX(v) * Math.sin(Math.PI * Math.min(1, y / 0.22 + 0.15))); pa.setZ(v, 0.06 * y * y * 20 * 0.05); }
    bl.translate(0, 0.11, 0); bl.applyMatrix4(M4(p.x, p.y - 0.02, p.z, r.range(-0.7, 0.7), r() * TAU, r.range(0.4, 1.0) * r.sign())); blades.push(bl);
  }
  return { stalk: mergeFree([stalk, ...blades]), floats: mergeFree(floats) };
}
// a jellyfish (unit bell radius): a frilled dome, a bright core, and trailing tentacles
function jellyGeometry(hi) {
  const prof = [];
  for (let i = 0; i <= 14; i++) { const t = i / 14, a = t * Math.PI * 0.52; prof.push(new THREE.Vector2(Math.sin(a) * (1 + 0.12 * t * t), 0.75 * Math.cos(a) - 0.12 * t * t * t)); }
  const bell = new THREE.LatheGeometry(prof, hi ? 32 : 20); const p = bell.attributes.position;
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k), y = p.getY(k), a = Math.atan2(z, x), rim = Math.max(0, 0.25 - y) * 4; p.setY(k, y + 0.06 * rim * Math.sin(a * 16)); }
  bell.computeVertexNormals();
  const core = new THREE.IcosahedronGeometry(0.34, hi ? 2 : 1); core.scale(1, 0.8, 1); core.translate(0, 0.28, 0);
  const tent = [], r = rng(77);
  for (let k = 0; k < (hi ? 10 : 6); k++) {
    const a = (k / (hi ? 10 : 6)) * TAU + r.range(-0.2, 0.2), rr = k % 2 ? 0.8 : 0.35, len = k % 2 ? r.range(3.5, 5.5) : r.range(1.8, 2.6), pts = [];
    for (let j = 0; j <= 6; j++) { const u = j / 6; pts.push(new THREE.Vector3(Math.cos(a) * rr * (1 - 0.3 * u) + Math.sin(u * 7 + k) * 0.18 * u, -0.05 - u * len, Math.sin(a) * rr * (1 - 0.3 * u) + Math.cos(u * 6 + k) * 0.18 * u)); }
    tent.push(organicTube(pts, { segments: hi ? 12 : 8, radial: 4, radius: (u) => (k % 2 ? 0.035 : 0.07) * (1 - 0.7 * u), bulge: 0, seed: k + 3 }));
  }
  return { bell, core, tent: mergeFree(tent) };
}
// an anemone: a tuft of curling tentacles round a short column (unit height ≈ 1)
function anemoneGeometry(seed, hi) {
  const r = rng(seed), parts = [new THREE.CylinderGeometry(0.22, 0.3, 0.35, hi ? 10 : 7).translate(0, 0.12, 0)];
  const n = hi ? 9 : 6;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + r.range(-0.15, 0.15), out = r.range(0.25, 0.75), len = r.range(0.6, 1.05), pts = [];
    for (let j = 0; j <= 4; j++) { const u = j / 4; pts.push(new THREE.Vector3(Math.cos(a) * (0.15 + out * u * 0.6), 0.25 + len * u - u * u * 0.25 * out, Math.sin(a) * (0.15 + out * u * 0.6))); }
    parts.push(organicTube(pts, { segments: hi ? 5 : 4, radial: 4, radius: (u) => 0.05 * (1 - 0.75 * u) + 0.01, bulge: 0, seed: k }));
  }
  return mergeFree(parts);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'bioluminescent-trench',
  name: 'Bioluminescent Night Trench',
  tagline: 'Thread a black channel between glowing basalt walls, through the ribs of a sunken leviathan, under drifting jellyfish.',
  category: 'fantasy',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x01030b, mid: 0x041427, horizon: 0x0a2836, below: 0x020a12, sunColor: 0xcfe6ff, sunSize: 1.5, glow: 0.12, glowPower: 40, halo: 0.08, stars: 1.0,
      aurora: { a: 0x18ffb4, b: 0x7a3cff, amount: 0.75, scale: 0.6, speed: 0.08, height: 0.42 } },
    fog: { color: 0x05202c, density: 0.00042, height: 70, sunGlow: 0x0a2232 },
    sun: { dir: [0.35, 0.32, -0.88], color: 0x9cc6ff, intensity: 0.5 },
    hemi: { sky: 0x2a5a7a, ground: 0x061018, intensity: 0.65 },
    exposure: 1.05,
    bloom: { strength: 0.7, threshold: 0.62, radius: 0.7 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x010409, shallow: 0x02121a, foam: 0x8affee,
    reflectivity: 0.8, fresnelPower: 5, r0: 0.04, clarity: 0.15, chop: 0.25, mirror: 0.55, specPower: 900,
    waveHeight: 0.6, foamAmount: 0.15,
    glow: { a: 0x00ffd0, b: 0x2a7aff, c: 0xff3ad0, bio: 1.0, lanes: 0.55 },
    lanes: { dir: 0, spacing: LANE_S, width: LANE_W, speed: 1.4 },   // boost corridors (windField adds the speed)
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x050b1c, fogMid: 0x0a4d68, fogHorizon: 0x48cae4, fogStart: 30, fogEnd: 3200, fogHeightFalloff: 0.015, rim: 0.6, shadowStrength: 0.8, exposure: 1.05, key: 0x9cc6ff, skyHorizonMix: 0.25,   // velvet dark, crisp cyan rims
    bloom: { strength: 0.5 },
    water: { shallow: 0x0a5a6a, mid: 0x04202e, deep: 0x010409, bands: [1.5, 8], foamWidth: 1.5 },
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 1.0, bloom: { strength: 0.55, radius: 0.7 },
    fog: { density: 0.0009, falloff: 0.04 },
    shafts: { color: 0x6ab8ff, gain: 0.3 },
    water: { micro: 0.8, distortion: 0.05, absorb: [0.6, 0.2, 0.15], foamWidth: 1.5, foam: 0.55 },   // contact foam glows (bio): brightest round the hulls
    wake: 'glow', wakeColor: 0x30ffd8, wakeGain: 1.2,
  },
  particles: { count: 900, color: 0x40ffd0, color2: 0xff60e0, size: 0.16, shape: 'dot', box: [90, 12, 90], y: [0.2, 14], rise: 0.04, brightness: 1.0, additive: true },
  trail: { mode: 'glow', color: 0x40ffe0, color2: 0xff40e0, width: 1.3, life: 18, brightness: 1.2 },

  // across the channel (a beam reach along it), steady in the open, gusty and lighter in the lee of the walls
  windField(x, z, t) {
    const o = Math.abs(off(x, z));
    const dir = -Math.PI / 2 + 0.28 * Math.sin(K1 * x * 2 + 0.03 * t) + 0.12 * Math.sin(t * TAU / 70);
    const lee = Math.max(0, Math.min(1, (o - W0 - 40) / 80));
    const speed = 1.08 - 0.22 * lee + 0.08 * Math.sin(K1 * 3 * x - 0.05 * t) + 0.3 * laneAt(x, z) * (1 - lee);   // a glowing lane is a boost corridor
    return { speed, direction: dir + lee * 0.25 * Math.sin(t * 0.3 + x * 0.01), turbulence: 0.04 + 0.12 * lee, updraft: 0, drag: 0 };
  },

  // the wall buttresses, the stacks and the rib feet are solid; the open channel and the gaps are clear
  distanceToShore(x, z) {
    let d = Infinity;
    for (const c of COLS) d = Math.min(d, dist(x, z, c.x, c.z) - c.r * 1.05);
    for (const s of STACKS) d = Math.min(d, dist(x, z, s.x, s.z) - s.r * 1.1);
    for (const s of CHSTACKS) d = Math.min(d, dist(x, z, s.x, s.z) - s.r * 1.1);
    for (const b of BONES) {
      const dx = wrapD(x - b.x, T), dz = wrapD(z - b.z, T), c = Math.cos(b.ry), s = Math.sin(b.ry);
      const lx = dx * c - dz * s, lz = dx * s + dz * c, half = b.w * 0.5 + 6;   // the feet run in two lines along the sides
      const ax = Math.max(0, Math.abs(lx) - b.len * 0.45);
      d = Math.min(d, Math.hypot(ax, Math.abs(Math.abs(lz) - half)) - 4);
    }
    return d;
  },

  buildScene(group, kit) {
    const r = rng(9), hi = kit.hi;
    // cold basalt with veins of light that fade up from the water; bone; living things that glow
    // ultra: thin recessed veins, not soft bands
    const rockMat = kit.fx({ name: 'trench.rock', ultra: { rough: [0.45, 0.75], roughMix: 1, wet: 2.0, bump: 0.03 }, features: kit.ultra ? ['DETAIL', 'VEINS'] : ['DETAIL', 'VEINS', 'SOFTBANDS'], color: 0x12151e, emissive: 0x0090b8, emissive2: 0x6a2ad0, params: [0.03, 0.055, 26, 0.7], detail: [0.35, 0.18, 0.1, 0.88], rim: 0x0a3a4a, rimPow: 3, spec: 0.1 });
    const boneMat = kit.fx({ name: 'trench.bone', features: ['DETAIL'], color: 0x9e988a, detail: [0.7, 0.03, 0.1, 0.88], rim: 0x26c4ff, rimPow: 2.6, spec: 0.1 });
    const kelpMat = kit.fx({ name: 'trench.kelp', features: ['GRAD', 'SWAY'], color: 0x06140f, color2: 0x1d5440, params: [1, 1, 0, 1], sway: [1.6, 0.45, 1], rim: 0x0f6a54, rimPow: 2.5, spec: 0.2, side: THREE.DoubleSide });
    const floatMat = kit.fx({ name: 'trench.floats', features: ['GLOW', 'PULSE', 'SWAY'], color: 0x0a3a3a, emissive: 0x40ffcc, params2: [0, 1, 1.3, 30], sway: [1.6, 0.45, 1] });
    const jellyMat = kit.fx({ name: 'trench.jelly', features: ['GLOW', 'PULSE'], color: 0xffffff, emissive: 0x000000, alpha: 0.55, additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, params2: [0, 1, 0.9, 0] });
    const tentMat = kit.fx({ name: 'trench.tentacles', features: ['GLOW'], color: 0xffffff, alpha: 0.4, additive: true, transparent: true, depthWrite: false });
    const coreMat = kit.fx({ name: 'trench.jelly.core', features: ['GLOW', 'PULSE'], color: 0x101010, emissive: 0xffffff, params2: [0, 1, 0.9, 0] });
    const anemoneMat = kit.fx({ name: 'trench.anemone', features: ['CORAL', 'SWAY'], color: 0x1a0828, color2: 0x5a1a6a, emissive: 0x00a0c0, emissive2: 0xff3ad0, params: [1, 1, 0, 1.2], sway: [0.22, 1.1, 1.2] });
    const farMat = kit.fx({ name: 'trench.far', ultra: { wet: 0 }, features: ['FAR', 'DETAIL', 'VEINS', 'SOFTBANDS'], color: 0x0a0e16, emissive: 0x00a8d0, emissive2: 0x6a30d0, params: [0.004, 0.04, 120, 0.4], detail: [0.03, 1.5, 0.1, 0.93], rim: 0x0a2a3a, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });

    // mid layer: the trench walls and the lone stacks
    for (const w of WALLS) { const m = kit.mesh(wallGeometry(w, hi), rockMat, 'trench.wall'); m.position.set(w.cx, 0, w.cz); group.add(m); }
    for (const s of STACKS) { const m = kit.mesh(stackGeometry(s, hi), rockMat, 'trench.stack'); m.position.set(s.x, -4, s.z); m.rotation.y = r() * TAU; group.add(m); }
    for (const s of CHSTACKS) { const m = kit.mesh(stackGeometry(s, hi), rockMat, 'trench.stack.near'); m.position.set(s.x, -4, s.z); m.rotation.y = r() * TAU; group.add(m); }
    for (const g of RIDGES) {   // submerged ridges: tops 2-5 m under the surface
      const q = rng(g.seed), parts = [];
      for (let k = 0, n = Math.round(g.len / 14); k < n; k++) {
        const u = k / (n - 1), c = jaggedColumn({ height: q.range(14, 22) * (0.5 + 0.5 * Math.sin(Math.PI * u)), radius: q.range(6, 10), top: 0.35, sides: hi ? 10 : 7, rings: hi ? 8 : 5, jag: 0.18, seed: 1 + Math.floor(q() * 1e5) });
        c.applyMatrix4(M4((u - 0.5) * g.len, -24, q.range(-5, 5), q.range(-0.2, 0.2), q() * TAU, q.range(-0.2, 0.2))); parts.push(c);
      }
      const m = kit.mesh(mergeFree(parts), rockMat, 'trench.ridge.submerged'); m.position.set(g.x, 0, g.z); m.rotation.y = g.ry; group.add(m);
    }
    // near layer: leviathan ribcages
    for (const b of BONES) { const m = kit.mesh(ribcageGeometry(b, hi), boneMat, 'trench.ribcage'); m.position.set(b.x, -3, b.z); m.rotation.y = b.ry; group.add(m); }

    // kelp spires with glowing floats (stalk and floats share instance matrices, so they sway together)
    const kelps = [0, 1, 2].map((v) => kelpGeometry(31 + v * 17, hi));
    const KELP = [];
    for (const g of GROVES) for (let k = 0; k < g.n; k++) KELP.push({ x: g.x + r.range(-16, 16), z: g.z + r.range(-16, 16), h: r.range(16, 38), v: Math.floor(r() * 3), ry: r() * TAU });
    const kept = KELP.slice(0, kit.n(KELP.length));
    for (let v = 0; v < 3; v++) {
      const list = kept.filter((k) => k.v === v), n = Math.max(1, list.length);
      const st = kit.instanced(kelps[v].stalk, kelpMat, n, `trench.kelp.${v}`), fl = kit.instanced(kelps[v].floats, floatMat, n, `trench.kelp.floats.${v}`);
      list.forEach((k, i) => { setInst(st, i, k.x, -1, k.z, k.ry, k.h); setInst(fl, i, k.x, -1, k.z, k.ry, k.h); });
      group.add(st, fl);
    }

    // anemone beds at every waterline: round the wall feet, the stacks, the rib feet
    const anemones = [0, 1].map((v) => anemoneGeometry(5 + v * 11, hi));
    const AN = [];
    for (const c of COLS) if (r() < 0.55) for (let k = 0; k < 3; k++) { const a = r() * TAU, d = c.r * r.range(0.95, 1.25); AN.push([c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, r.range(1.5, 4)]); }
    for (const s of [...STACKS, ...CHSTACKS]) for (let k = 0; k < 6; k++) { const a = r() * TAU, d = s.r * r.range(0.95, 1.3); AN.push([s.x + Math.cos(a) * d, s.z + Math.sin(a) * d, r.range(1.5, 4.5)]); }
    for (const b of BONES) for (let k = 0; k < 40; k++) {
      const lx = r.range(-0.42, 0.45) * b.len, lz = r.sign() * (b.w * 0.5 + r.range(2, 9)), c = Math.cos(b.ry), s = Math.sin(b.ry);
      AN.push([b.x + lx * c + lz * s, b.z - lx * s + lz * c, r.range(1.2, 3.5)]);
    }
    const anKept = AN.filter((_, i) => i % Math.max(1, Math.round(AN.length / kit.n(460))) === 0);
    for (let v = 0; v < 2; v++) {
      const list = anKept.filter((_, i) => i % 2 === v), inst = kit.instanced(anemones[v], anemoneMat, Math.max(1, list.length), `trench.anemone.${v}`);
      list.forEach(([x, z, s], i) => setInst(inst, i, x, -0.4, z, r() * TAU, s));
      group.add(inst);
    }

    // jellyfish: most drift over the channel, a few giants hang over the walls
    const jg = jellyGeometry(hi);
    const JN = kit.n(120), jelly = [];
    const hues = [0x30ffe0, 0x7a6aff, 0xff50d8, 0x40b0ff, 0xb070ff];
    for (let i = 0; i < JN; i++) {
      const giant = i < 10, x = r.range(-T / 2, T / 2), o = giant ? r.sign() * r.range(W0 + 60, W0 + 260) : r.range(-W0 - 60, W0 + 60);
      jelly.push({ x, z: zc(x) + o, y: giant ? r.range(45, 85) : r.range(8, 34), s: giant ? r.range(10, 17) : r.range(1.6, 5), ph: r() * TAU, sp: r.range(0.5, 1.1), drift: r.range(-0.6, 0.6), c: new THREE.Color(hues[i % hues.length]) });
    }
    const bells = kit.instanced(jg.bell, jellyMat, JN, 'trench.jelly'), cores = kit.instanced(jg.core, coreMat, JN, 'trench.jelly.core'), tents = kit.instanced(jg.tent, tentMat, JN, 'trench.jelly.tentacles');
    jelly.forEach((j, i) => { bells.setColorAt(i, j.c.clone().multiplyScalar(0.55)); cores.setColorAt(i, j.c.clone().multiplyScalar(0.6)); tents.setColorAt(i, j.c.clone().multiplyScalar(0.45)); });
    bells.renderOrder = tents.renderOrder = 6;
    let cones = null;   // ultra: soft light cones falling from the ten giants to the water
    if (kit.ultra) {
      const coneMat = kit.fx({ name: 'trench.jelly.cones', features: ['BEAM'], color: 0xffffff, params: [0.45, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      cones = kit.instanced(new THREE.CylinderGeometry(1.7, 0.45, 1, 28, 1, true).translate(0, 0.5, 0), coneMat, 10, 'trench.jelly.cones');
      for (let i = 0; i < 10; i++) cones.setColorAt(i, jelly[i].c.clone().multiplyScalar(0.5));
      cones.renderOrder = 5;
    }
    const placeJellies = (time) => {
      for (let i = 0; i < JN; i++) {
        const j = jelly[i], beat = Math.sin(time * j.sp * 1.6 + j.ph), y = j.y + 1.5 * Math.sin(time * 0.2 * j.sp + j.ph) + 0.4 * beat;
        const x = j.x + 18 * Math.sin(time * 0.02 * j.sp + j.ph) + 30 * j.drift * Math.sin(time * 0.006 + j.ph), z = j.z + 14 * Math.cos(time * 0.017 * j.sp + j.ph * 2);
        const sx = j.s * (1 + 0.07 * beat), sy = j.s * (1 - 0.1 * beat), ry = j.ph + time * 0.05;
        setInst(bells, i, x, y, z, ry, sx, 0.08 * Math.sin(time * 0.3 + j.ph), 0, sy);
        setInst(cores, i, x, y, z, ry, sx, 0, 0, sy);
        if (cones && i < 10) setInst(cones, i, x, y - j.s * 0.3, z, ry, j.s, Math.PI, 0, Math.max(1, y - j.s * 0.3));
        setInst(tents, i, x, y, z, ry, j.s, 0.12 * Math.sin(time * 0.25 + j.ph), 0.1 * Math.cos(time * 0.21 + j.ph), j.s * (1 + 0.05 * Math.sin(time * j.sp + j.ph + 1)));
      }
      bells.instanceMatrix.needsUpdate = cores.instanceMatrix.needsUpdate = tents.instanceMatrix.needsUpdate = true;
      if (cones) cones.instanceMatrix.needsUpdate = true;
    };
    placeJellies(0);
    group.add(bells, cores, tents);
    if (cones) group.add(cones);

    // far layer: the trench rim all round, riding with the boat
    const horizon = new THREE.Group(); horizon.name = 'trench.horizon'; horizon.userData.noWrap = true;
    for (const [R, hMin, hMax, seed] of [[1900, 110, 300, 3], [2600, 200, 520, 8]]) {
      const g = ridgeRing({ R, hMin, hMax, seed, spires: (q) => {
        const out = [];
        for (let i = 0; i < 40; i++) {
          const a = q() * TAU, hh = hMax * q.range(1.05, 1.8), c = jaggedColumn({ height: hh, radius: hh * q.range(0.06, 0.1), top: q.range(0.1, 0.3), sides: 9, rings: 16, jag: 0.14, seed: 3 + i });
          c.applyMatrix4(M4(Math.cos(a) * R * q.range(1.0, 1.08), -15, Math.sin(a) * R * q.range(1.0, 1.08), q.range(-0.08, 0.08), q() * TAU, q.range(-0.08, 0.08))); out.push(c);
        }
        if (R > 2000) for (let i = 0; i < 6; i++) {   // a few colossal broken pinnacles break the rim's even line
          const a = (i / 6) * TAU + q.range(-0.3, 0.3), hh = q.range(700, 1050), rr = hh * q.range(0.1, 0.15);
          const c = jaggedColumn({ height: hh, radius: rr, top: q.range(0.25, 0.5), sides: 12, rings: 22, jag: 0.16, seed: 40 + i, lean: q.range(-0.1, 0.1) });
          c.applyMatrix4(M4(Math.cos(a) * R * 1.12, -20, Math.sin(a) * R * 1.12, 0, q() * TAU, 0)); out.push(c);
          const t = jaggedColumn({ height: hh * q.range(0.45, 0.7), radius: rr * 0.7, top: 0.2, sides: 10, rings: 16, jag: 0.16, seed: 60 + i });
          t.applyMatrix4(M4(Math.cos(a + 0.03) * R * 1.13, -20, Math.sin(a + 0.03) * R * 1.13, 0.08, q() * TAU, 0)); out.push(t);
        }
        return out;
      } });
      const m = kit.mesh(g, farMat, 'trench.far.rim'); m.frustumCulled = false; horizon.add(m);
    }
    group.add(horizon);

    return {
      update(dt, time, boat) {
        if (boat) horizon.position.set(boat.x, 0, boat.z);
        placeJellies(time);
      },
      dispose() {},
    };
  },
};
