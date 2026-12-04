// antarctic-labyrinth.js — Map 5: The Antarctic Iceberg Labyrinth. A maze of ice in still, dark water under a long polar
// dusk: a low rose-gold sun that never sets, a faint aurora, snow drifting. Three height layers:
//   near (30-150 m): tabular icebergs 20-48 m tall with fluted cliffs, set on a grid so their gaps make the corridors of
//                    the maze; frozen waves curling over (sail through the barrel), ice arches, pancake floes and brash;
//   mid (150-600 m): clusters of pinnacle bergs 60-120 m, translucent blue where the sun comes through them;
//   far (600 m+):    the cliff of an ice shelf all round and dark snow-streaked mountains behind it (rides with you).
import * as THREE from 'three';
import { TAU, rng, wrapD, fbm2, jaggedColumn, archGeometry, rockGeometry, facetedPrism, setInst, ridgeRing, butteGeometry, M4, mergeFree } from './core.js';

const C = 240;              // maze cell
const N = 12;
const T = C * N;            // 2880
const K1 = TAU / T;
const cellC = (i) => -T / 2 + (i + 0.5) * C;
const SPAWN = { x: cellC(6), z: cellC(6) };    // (120, 120): an open pool
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(5519);
const BERGS = [];   // tabular: { x, z, R, h, pts: [[x, z]...] (world outline), seed }
const PINN = [], WAVES = [], ARCHES = [];
function outline(x, z, R, asp, rot, seed) {
  const pts = [], n = 72;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU, ca = Math.cos(a), sa = Math.sin(a);
    const rr = R * (1 + 0.32 * (fbm2(ca * 1.3 + seed, sa * 1.3 - seed, 4) - 0.5) + 0.03 * Math.sin(a * 23 + seed) + 0.018 * Math.sin(a * 41));
    const lx = ca * rr, lz = sa * rr * asp;
    pts.push([lx * Math.cos(rot) - lz * Math.sin(rot), lx * Math.sin(rot) + lz * Math.cos(rot)]);
  }
  return pts;
}
for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
  const cx = cellC(i), cz = cellC(j);
  if (i === 6 && j === 6) continue;   // the start
  const u = L();
  if (u < 0.6) {
    const n = L() < 0.35 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const R = n === 1 ? L.range(55, 82) : L.range(38, 52), x = cx + L.range(-30, 30) + (n === 2 ? (k ? 34 : -34) : 0), z = cz + L.range(-30, 30);
      const seed = L.range(0, 100), asp = L.range(0.6, 1), rot = L() * TAU;
      BERGS.push({ x, z, R, h: L.range(20, 48), rel: outline(0, 0, R, asp, rot, seed), seed: 1 + Math.floor(L() * 1e6) });
    }
  } else if (u < 0.68) PINN.push({ x: cx + L.range(-25, 25), z: cz + L.range(-25, 25), seed: 1 + Math.floor(L() * 1e6) });
  else if (u < 0.8) WAVES.push({ x: cx + L.range(-20, 20), z: cz + L.range(-20, 20), len: L.range(70, 115), ry: L() * TAU, seed: 1 + Math.floor(L() * 1e6) });
  else if (u < 0.88) ARCHES.push({ x: cx + L.range(-20, 20), z: cz + L.range(-20, 20), span: L.range(46, 64), h: L.range(26, 36), ry: L() * TAU, seed: 1 + Math.floor(L() * 1e6) });
}
for (const b of BERGS) b.rmax = Math.max(...b.rel.map(([x, z]) => Math.hypot(x, z)));
// signed distance to a berg's outline (negative inside)
function bergDist(b, x, z) {
  const px = wrapD(x - b.x, T), pz = wrapD(z - b.z, T);
  if (Math.hypot(px, pz) > b.rmax + 80) return Math.hypot(px, pz) - b.rmax;
  let d = Infinity, inside = false; const P = b.rel, n = P.length;
  for (let k = 0, m = n - 1; k < n; m = k++) {
    const [ax, az] = P[m], [bx, bz] = P[k], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez)));
    d = Math.min(d, Math.hypot(px - ax - ex * t, pz - az - ez * t));
    if ((az > pz) !== (bz > pz) && px < ax + (pz - az) * ex / ez) inside = !inside;
  }
  return inside ? -d : d;
}

// the glacier: a wall of ice 70-110 m tall right across the map, 600 m upwind of the start (its face looks toward -z),
// 140 m thick; the maze stops short of it. Katabatic gusts pour off it (windField).
const ZW = SPAWN.z + 600, WALL_D = 140, WALL_SEG = 360;
const inWallBand = (z, pad) => { const d = wrapD(z - ZW - WALL_D / 2, T); return Math.abs(d) < WALL_D / 2 + pad; };
for (const list of [BERGS, PINN, WAVES, ARCHES]) for (let k = list.length - 1; k >= 0; k--) {
  const o = list[k]; if (inWallBand(o.z, (o.rmax || o.span || o.len || 50) * 0.6 + 40)) list.splice(k, 1);
}
// slush: patches of brash and grease ice that drag at the hulls (two close to the start)
const SLUSH = [];
{ const LS = rng(661);
  const openAt = (x, z, R) => !inWallBand(z, R + 20) && BERGS.every((b) => dist(x, z, b.x, b.z) > b.rmax + R * 0.6) && PINN.every((p) => dist(x, z, p.x, p.z) > 50 + R);
  for (let t = 0; SLUSH.length < 14 && t < 8000; t++) {
    const near = SLUSH.length < 2, a = LS() * TAU, d = near ? LS.range(70, 150) : LS.range(200, T / 2);
    const x = SPAWN.x + Math.cos(a) * d, z = SPAWN.z + Math.sin(a) * d, R = LS.range(22, 42);
    if (!openAt(x, z, R) || dist(x, z, SPAWN.x, SPAWN.z) < R + 30 || SLUSH.some((o) => dist(o.x, o.z, x, z) < o.R + R + 60)) continue;
    SLUSH.push({ x, z, R, seed: 1 + Math.floor(LS() * 1e6) });
  }
}
const slushAt = (x, z) => { let m = 0; for (const o of SLUSH) { const d = dist(x, z, o.x, o.z); if (d < o.R * 1.2) m = Math.max(m, 1 - Math.max(0, d - o.R * 0.6) / (o.R * 0.6)); } return m; };
// ice bridges: thin translucent spans joining neighbouring bergs high over a lead
const BRIDGES = [];
for (let a = 0; a < BERGS.length && BRIDGES.length < 18; a++) for (let b = a + 1; b < BERGS.length; b++) {
  const A = BERGS[a], Bb = BERGS[b], d = dist(A.x, A.z, Bb.x, Bb.z), gap = d - A.rmax * 0.8 - Bb.rmax * 0.8;
  if (gap < 25 || gap > 90 || d - 0.7 * (A.rmax + Bb.rmax) < 30 || BRIDGES.some((o) => o.a === A || o.a === Bb || o.b === A || o.b === Bb)) continue;
  const ux = wrapD(Bb.x - A.x, T) / d, uz = wrapD(Bb.z - A.z, T) / d, span = d - 0.7 * (A.rmax + Bb.rmax), c = 0.7 * A.rmax + span / 2;   // feet well inside each top
  BRIDGES.push({ a: A, b: Bb, x: A.x + ux * c, z: A.z + uz * c, ry: Math.atan2(-uz, ux), span, h: Math.min(A.h, Bb.h) - 3, seed: a * 31 + b });
}

// ---- geometry ----
// cathedral spires on a tabular berg's top: faceted blue-ice towers, the tallest near the middle
function spireCluster(b, hi) {
  const r = rng(b.seed + 7), parts = [], n = b.R > 60 ? 3 + Math.floor(r() * 3) : 1 + Math.floor(r() * 2);
  for (let k = 0; k < n; k++) {
    const a = r() * TAU, d = k ? b.R * r.range(0.2, 0.5) : b.R * r.range(0, 0.15), h = (k ? r.range(14, 32) : r.range(28, 58)) * (b.R / 70);
    const g = facetedPrism({ height: h + 4, radius: h * r.range(0.22, 0.32), sides: 5 + Math.floor(r() * 3), chamfer: 0.1, tip: r.range(0.35, 0.6), skew: r.range(-0.06, 0.06) });
    g.applyMatrix4(M4(Math.cos(a) * d, b.h - 2, Math.sin(a) * d, r.range(-0.1, 0.1), r() * TAU, r.range(-0.1, 0.1))); parts.push(g);
  }
  return mergeFree(parts);
}
// one stretch of the glacier wall, WALL_SEG long (x local, centred), face at z = 0 looking toward -z, top sloping
// back; every displacement uses the world x so the stretches join, and repeats with the tile
function wallGeometry(x0, hi) {
  const nx = hi ? 72 : 40, ny = hi ? 16 : 9, pos = [], idx = [];
  const H = (wx) => 90 + 14 * Math.sin(wx * K1 * 3 + 1) + 8 * Math.sin(wx * K1 * 11 + 2) + 5 * Math.sin(wx * K1 * 29);
  const face = (wx, y) => 6 * Math.sin(wx * K1 * 37 + y * 0.03) + 4 * Math.abs(Math.sin(wx * K1 * 91)) + 2.5 * Math.sin(wx * K1 * 173 + y * 0.12) - y * 0.06;
  const rows = [];
  for (let j = 0; j <= ny + 6; j++) {   // face rows up to the lip, then the top running back
    const row = [];
    for (let i = 0; i <= nx; i++) {
      const lx = -WALL_SEG / 2 + (i / nx) * WALL_SEG, wx = x0 + lx, h = H(wx);
      if (j <= ny) { const y = -10 + (j / ny) * (h + 10); row.push([lx, y, face(wx, y)]); }
      else { const u = (j - ny) / 6; row.push([lx, h + u * 22 + 4 * Math.sin(wx * K1 * 53 + u * 3), face(wx, h) + u * WALL_D]); }
    }
    rows.push(row);
  }
  for (const row of rows) for (const p of row) pos.push(...p);
  const W = nx + 1;
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < nx; i++) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; idx.push(a, b, c, b, d, c); }
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g = g.toNonIndexed(); g.computeVertexNormals();
  const parts = [g];
  const r = rng(Math.round(x0) + 9000);
  for (let k = 0; k < (hi ? 9 : 5); k++) {   // seracs leaning off the lip
    const lx = r.range(-WALL_SEG / 2 + 10, WALL_SEG / 2 - 10), h = H(x0 + lx), sh = r.range(14, 30);
    const s2 = facetedPrism({ height: sh, radius: sh * r.range(0.3, 0.45), sides: 5, chamfer: 0.1, tip: r.range(0.2, 0.5) }); s2.deleteAttribute('uv');
    s2.applyMatrix4(M4(lx, h - 3, face(x0 + lx, h) + r.range(4, 14), r.range(-0.25, -0.05), r() * TAU, r.range(-0.15, 0.15))); parts.push(s2.toNonIndexed());
    s2.dispose();
  }
  return mergeFree(parts);
}
// an ice bridge: a thin bowed span between two berg tops (span along local x)
function bridgeGeometry(o, hi) {
  return archGeometry({ span: o.span, height: 8, thickness: 2.2, seed: o.seed % 97, radial: hi ? 12 : 8, segments: hi ? 40 : 24, bulge: 0.15, gnarl: 0.05 });
}
// a slush patch: a flat ragged disc of grease ice
function slushGeometry(o, hi) {
  const n = hi ? 48 : 28, pos = [0, 0, 0], idx = [];
  for (let k = 0; k <= n; k++) { const a = k / n * TAU, rr = o.R * (0.8 + 0.35 * fbm2(Math.cos(a) * 1.5 + o.seed % 50, Math.sin(a) * 1.5, 3)); pos.push(Math.cos(a) * rr, 0, Math.sin(a) * rr); }
  for (let k = 1; k <= n; k++) idx.push(0, k + 1, k);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// a tabular berg: the outline extruded into a fluted cliff with a rounded snow edge and an uneven top
function bergGeometry(b, hi) {
  const s = new THREE.Shape(); b.rel.forEach(([x, z], k) => (k ? s.lineTo(x, -z) : s.moveTo(x, -z))); s.closePath();
  const H = b.h + 12, g = new THREE.ExtrudeGeometry(s, { depth: H - 4, bevelEnabled: true, bevelThickness: 2.2, bevelSize: 2.2, bevelSegments: hi ? 3 : 2, curveSegments: 1, steps: hi ? 4 : 2 });
  g.rotateX(-Math.PI / 2); g.translate(0, -12 + 2.2, 0);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
    if (y > b.h - 1) p.setY(k, y + 2.2 * (fbm2(x * 0.03 + b.seed % 50, z * 0.03, 3) - 0.5) + 1.2 * Math.max(0, 1 - Math.hypot(x, z) / b.R));
    else if (y > 0) { const f = 1 + 0.025 * Math.sin(y * 0.4 + Math.atan2(z, x) * 9); p.setX(k, x * f); p.setZ(k, z * f); }   // banding down the cliff
  }
  g.computeVertexNormals();
  return g;
}
// a frozen wave: a curling breaker frozen mid-fall, tapering at both ends (crest along local z, curl toward +x)
const WAVE_PROFILE = [[-26, -3], [-20, 6], [-12, 15], [-4, 22], [4, 25], [10, 23.5], [14, 20], [15.5, 15], [13.5, 11.5], [11.5, 14.5], [8, 17], [3, 17.5], [-1, 15], [-4, 10], [-5, 4], [-4, -3]];
function waveGeometry(w, hi) {
  const s = new THREE.Shape(); s.moveTo(...WAVE_PROFILE[0]); s.splineThru(WAVE_PROFILE.slice(1).map(([x, y]) => new THREE.Vector2(x, y))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w.len, bevelEnabled: true, bevelThickness: 1, bevelSize: 0.8, bevelSegments: 2, curveSegments: hi ? 7 : 4, steps: hi ? 28 : 14 });
  const p = g.attributes.position, r = rng(w.seed);
  const ph = r() * TAU;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), t = Math.max(0, Math.min(1, z / w.len));
    const e = Math.pow(Math.sin(Math.PI * t), 0.55) * (0.85 + 0.15 * Math.sin(t * 7 + ph));
    p.setXYZ(k, -6 + (x + 6) * (0.35 + 0.65 * e), -3 + (y + 3) * e, z - w.len / 2);
  }
  g.computeVertexNormals();
  return g;
}
// a pinnacle cluster: tall jagged spires of ice, the tallest 60-120 m, with lower shoulders
function pinnacleGeometry(pn, hi) {
  const r = rng(pn.seed), parts = [], top = r.range(60, 120);
  for (let k = 0; k < 4 + Math.floor(r() * 3); k++) {
    const h = k ? top * r.range(0.3, 0.7) : top, a = r() * TAU, d = k ? r.range(10, 30) : 0;
    const g = jaggedColumn({ height: h + 12, radius: h * r.range(0.16, 0.24), top: r.range(0.04, 0.15), sides: hi ? 16 : 10, rings: hi ? 26 : 14, jag: 0.12, seed: 1 + Math.floor(r() * 1e5), lean: r.range(-0.12, 0.12) });
    g.translate(Math.cos(a) * d, -12, Math.sin(a) * d); parts.push(g);
  }
  return mergeFree(parts);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'antarctic-labyrinth',
  name: 'Antarctic Iceberg Labyrinth',
  tagline: 'Find your way through a maze of icebergs in an endless polar dusk, through the barrels of frozen waves.',
  category: 'fantasy',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x0e2246, mid: 0x3a5a8a, horizon: 0xe09a86, below: 0x5a6a80, sunColor: 0xffd0a8, sunSize: 1.4, glow: 0.55, glowPower: 12, halo: 0.2, stars: 0.3,
      aurora: { a: 0x3affa8, b: 0x5a8aff, amount: 0.35, scale: 0.7, speed: 0.06, height: 0.5 },
      clouds: { lit: 0xffc8b0, dark: 0x5a6a8a, amount: 0.25, scale: 0.8, speed: 0.006, top: 0.25 } },
    fog: { color: 0x8a98b4, density: 0.0003, height: 90, sunGlow: 0xffa88a },
    sun: { dir: [0.72, 0.07, -0.69], color: 0xffc8a0, intensity: 1.05 },
    hemi: { sky: 0x8aa8d8, ground: 0x4a5a70, intensity: 0.95 },
    exposure: 0.95,
    bloom: { strength: 0.4, threshold: 0.85, radius: 0.55 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x05161f, shallow: 0x0e3644, foam: 0xf2f8ff,
    reflectivity: 0.95, fresnelPower: 5, r0: 0.03, clarity: 0.25, chop: 0.12, mirror: 0.85, specPower: 1400,
    waveHeight: 0.25, foamAmount: 0.1,
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x162d59, fogMid: 0x4e89ae, fogHorizon: 0xe0f4ff, fogStart: 40, fogEnd: 5500, fogHeightFalloff: 0.012, rim: 0.5, exposure: 1.0,   // cyan Fresnel rims; snow caps from the ICE shading
    water: { shallow: 0x4ac0d8, mid: 0x0e5a74, deep: 0x05161f, bands: [2, 9], foamWidth: 1.4 },
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.7, bloom: { strength: 0.42, radius: 0.55 },
    fog: { density: 0.0009, falloff: 0.035, sunPower: 6 },
    shafts: { color: 0xffc8a0, gain: 0.35 },
    water: { micro: 1.1, distortion: 0.07, absorb: [0.5, 0.12, 0.08], foamWidth: 1.4, foam: 0.85 },   // cold wind ripples on the mirror; foam round bergs and brash
    particles: 1.6, bounce: 0x2a5a7a,
  },
  particles: { count: 700, color: 0xffffff, color2: 0xdde8ff, size: 0.11, shape: 'flake', box: [70, 20, 70], y: [0.2, 30], rise: -0.6, brightness: 0.7 },
  trail: { mode: 'foam', width: 1.1, life: 16, brightness: 0.9 },

  // a cold, steady breeze; the bergs block it, so it is lighter and shiftier tight against a cliff
  windField(x, z, t) {
    const i = Math.round((x + T / 2) / C - 0.5), j = Math.round((z + T / 2) / C - 0.5);
    let near = Infinity;
    for (const b of BERGS) { const d = dist(x, z, b.x, b.z) - b.R; if (d < near) near = d; }
    const lee = Math.max(0, 1 - Math.max(0, near) / 70);
    const dir = -Math.PI / 2 + 0.4 * Math.sin(K1 * x + 0.015 * t) + 0.2 * Math.sin(K1 * 2 * z - 0.02 * t) + 0.1 * Math.sin(t * TAU / 70);
    void i; void j;
    // katabatic: cold air pouring off the glacier face (toward -z), in pulses, strongest close under it
    const front = -wrapD(z - ZW, T), kat = front > 0 && front < 700 ? Math.exp(-front / 260) : 0;
    const pulse = Math.pow(Math.max(0, Math.sin(0.19 * t + K1 * 5 * x)), 2);
    const dk = dir + 0.35 * lee * Math.sin(t * 0.4 + x * K1 * 7);
    return { speed: 1.05 - 0.3 * lee + 0.06 * Math.sin(K1 * 3 * (x + z) + 0.03 * t) + kat * (0.25 + 0.55 * pulse), direction: dk + (-Math.PI / 2 - dk) * kat * 0.7,
      turbulence: 0.02 + 0.12 * lee + 0.18 * kat * pulse, updraft: 0, drag: 0.55 * slushAt(x, z) };
  },

  // bergs (to their outline), pinnacles, the back of each frozen wave and the arch feet are solid
  distanceToShore(x, z) {
    let d = Infinity;
    for (const b of BERGS) { const c = dist(x, z, b.x, b.z) - b.rmax; if (c < d + 0.5) d = Math.min(d, bergDist(b, x, z) - 1); }
    for (const p of PINN) d = Math.min(d, dist(x, z, p.x, p.z) - 42);
    for (const w of WAVES) {   // the solid back of the wave: a capsule along its crest line, set back from the barrel
      const dx = wrapD(x - w.x, T), dz = wrapD(z - w.z, T), c = Math.cos(w.ry), s = Math.sin(w.ry);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      d = Math.min(d, Math.hypot(lx + 14, Math.max(0, Math.abs(lz) - w.len * 0.42)) - 11);
    }
    for (const a of ARCHES) for (const sd of [-1, 1]) d = Math.min(d, dist(x, z, a.x + Math.cos(a.ry) * sd * a.span / 2, a.z - Math.sin(a.ry) * sd * a.span / 2) - 9);
    { const w = wrapD(z - ZW - WALL_D / 2, T); d = Math.min(d, Math.abs(w) - WALL_D / 2 - 8); }   // the glacier (its face wanders ±12 m)
    return d;
  },

  buildScene(group, kit) {
    const r = rng(16), hi = kit.hi;
    // berg cliffs aqua at the waterline to snow above; pinnacles, waves and arches as translucent glacial ice
    // ultra: fake SSS + snow caps
    const bergMat = kit.fx({ name: 'ice.berg', ultra: { sss: 0.8, snow: 1, wet: 0.8 }, features: kit.ultra ? ['ICE', 'DETAIL', 'WET'] : ['GRAD', 'DETAIL', 'WET'], color: 0x1e7ad8, color2: 0xeef6ff, params: [1, 1, -2, 16], params2: [0, 1, 1.6, 0], detail: [0.12, 0.35, 0.4, 0.45], rim: 0x7ab8ff, rimPow: 2.5, spec: 0.55 });
    const glacialMat = kit.fx({ name: 'ice.glacial', ultra: { sss: 1, snow: 0.8 }, features: ['ICE', 'DETAIL'], color: 0x1462d8, color2: 0xb8f0ff, detail: [0.2, 0.25, 0.3, 0.2], rim: 0x9ad8ff, rimPow: 2 });
    const floeMat = kit.fx({ name: 'ice.floes', ultra: { wet: 0 }, features: ['GRAD', 'DETAIL'], color: 0x9ac4dc, color2: 0xf4f8ff, params: [1, 1, -0.1, 0.25], detail: [1.5, 0.03, 0.4, 0.6], rim: 0x8ab8f0, rimPow: 3, spec: 0.3 });
    const farMat = kit.fx({ name: 'ice.far', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x2c3444, color2: 0xe8eef8, params: [1, 1, 90, 260], detail: [0.025, 2, 0.1, 0.9], rim: 0x9ab0d8, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });
    const shelfMat = kit.fx({ name: 'ice.far.shelf', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x4a8ab8, color2: 0xf0f6ff, params: [1, 1, -10, 25], detail: [0.03, 1.5, 0.3, 0.6], rim: 0x9ad0ff, rimPow: 2.5, spec: 0.3, side: THREE.DoubleSide });

    for (const b of BERGS) { const m = kit.mesh(bergGeometry(b, hi), bergMat, 'ice.berg'); m.position.set(b.x, 0, b.z); group.add(m); }
    for (const b of BERGS) if (b.R > 44) { const m = kit.mesh(spireCluster(b, hi), glacialMat, 'ice.cathedral'); m.position.set(b.x, 0, b.z); group.add(m); }
    // the glacier wall, in stretches that each wrap on their own; a blue-white face with seracs on the lip
    const wallMat = kit.fx({ name: 'ice.glacier', ultra: { sss: 1, snow: 1 }, features: ['ICE', 'DETAIL'], color: 0x1856c0, color2: 0xd8f6ff, detail: [0.05, 1.2, 0.3, 0.3], rim: 0xa8e0ff, rimPow: 2 });
    for (let x0 = -T / 2 + WALL_SEG / 2; x0 < T / 2; x0 += WALL_SEG) { const m = kit.mesh(wallGeometry(x0, hi), wallMat, 'ice.glacier'); m.position.set(x0, 0, ZW); group.add(m); }
    // ice bridges between berg tops
    for (const o of BRIDGES) { const m = kit.mesh(bridgeGeometry(o, hi), glacialMat, 'ice.bridge'); m.position.set(o.x, o.h, o.z); m.rotation.y = o.ry; group.add(m); }
    // slush patches: a grease-ice disc and a crowd of brash
    const slushMat = kit.fx({ name: 'ice.slush', features: ['DETAIL', 'SPECKLE'], color: 0x8aa8bc, color2: 0xe8f4ff, detail: [0.6, 0.05, 0.4, 0.5], rim: 0x9ac8f0, rimPow: 3, spec: 0.5 });
    for (const o of SLUSH) { const m = kit.mesh(slushGeometry(o, hi), slushMat, 'ice.slush'); m.position.set(o.x, 0.06, o.z); group.add(m); }
    for (const p of PINN) { const m = kit.mesh(pinnacleGeometry(p, hi), glacialMat, 'ice.pinnacle'); m.position.set(p.x, 0, p.z); m.rotation.y = r() * TAU; group.add(m); }
    for (const w of WAVES) { const m = kit.mesh(waveGeometry(w, hi), glacialMat, 'ice.frozen-wave'); m.position.set(w.x, 0, w.z); m.rotation.y = w.ry; group.add(m); }
    for (const a of ARCHES) {
      const m = kit.mesh(archGeometry({ span: a.span, height: a.h, thickness: 6.5, seed: a.seed % 97, radial: hi ? 18 : 11, segments: hi ? 72 : 40, bulge: 0.18, gnarl: 0.08 }), glacialMat, 'ice.arch');
      m.position.set(a.x, 0, a.z); m.rotation.y = a.ry; group.add(m);
    }

    // pancake floes and brash ice in the corridors (awash)
    const open = (x, z, pad) => BERGS.every((b) => dist(x, z, b.x, b.z) > b.rmax + pad) && PINN.every((p) => dist(x, z, p.x, p.z) > 50 + pad);
    const fGeos = [0, 1, 2].map((v) => rockGeometry({ radius: 1, detail: hi ? 2 : 1, rough: 0.2, seed: 80 + v * 3, squashY: 0.12, flatBottom: true }));
    const FLOES = [];
    for (const o of SLUSH) for (let k = 0; k < (hi ? 90 : 45); k++) {   // the brash crowding each slush patch
      const a = r() * TAU, d = Math.sqrt(r()) * o.R * 1.05;
      FLOES.push({ x: o.x + Math.cos(a) * d, z: o.z + Math.sin(a) * d, s: r.range(0.5, 1.8), v: Math.floor(r() * 3), brash: true });
    }
    for (let t = 0; FLOES.length < kit.n(900) + SLUSH.length * (hi ? 90 : 45) && t < 20000; t++) {
      const x = r.range(-T / 2, T / 2), z = r.range(-T / 2, T / 2);
      if (!open(x, z, 2) || dist(x, z, SPAWN.x, SPAWN.z) < 25 || inWallBand(z, 10)) continue;
      const brash = r() < 0.45;
      FLOES.push({ x, z, s: brash ? r.range(0.6, 1.6) : r.range(2, 7), v: Math.floor(r() * 3), brash });
    }
    const floes = fGeos.map((g, v) => kit.instanced(g, floeMat, Math.max(1, FLOES.filter((f) => f.v === v).length), `ice.floes.${v}`));
    const fi = [0, 0, 0];
    for (const f of FLOES) setInst(floes[f.v], fi[f.v]++, f.x, -0.08, f.z, r() * TAU, f.s, r.range(-0.05, 0.05), r.range(-0.05, 0.05), f.s * (f.brash ? 2.5 : 1));
    group.add(...floes);

    // far layer: the ice shelf cliff and the mountains behind it
    const horizon = new THREE.Group(); horizon.name = 'ice.horizon'; horizon.userData.noWrap = true;
    const shelf = kit.mesh(ridgeRing({ R: 1700, rows: 2, hMin: 40, hMax: 62, seed: 13, profile: 'tabular', spires: (q) => {
      const out = [];
      for (let i = 0; i < 18; i++) {   // tabular bergs calved off the shelf, standing in front of it
        const a = q() * TAU, d = 1700 * q.range(0.82, 0.95), hh = q.range(28, 56);
        const c = butteGeometry({ height: hh + 6, radius: q.range(40, 110), seed: 90 + i, cap: 'table', sides: 9, stretch: q.range(1.2, 2.4) });
        c.applyMatrix4(M4(Math.cos(a) * d, -6, Math.sin(a) * d, 0, q() * TAU, 0)); out.push(c);
      }
      return out;
    } }), shelfMat, 'ice.far.shelf'); shelf.frustumCulled = false;
    const peaks = kit.mesh(ridgeRing({ R: 2500, hMin: 140, hMax: 420, seed: 3, rows: 2, profile: 'smooth' }), farMat, 'ice.far.peaks'); peaks.frustumCulled = false;
    horizon.add(shelf, peaks);
    group.add(horizon);

    return {
      update(dt, time, boat) { if (boat) horizon.position.set(boat.x, 0, boat.z); },
      dispose() {},
    };
  },
};
