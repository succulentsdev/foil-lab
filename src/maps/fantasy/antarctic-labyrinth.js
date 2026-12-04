// antarctic-labyrinth.js — Map 5: The Antarctic Iceberg Labyrinth. A maze of ice in still, dark water under a long polar
// dusk: a low rose-gold sun that never sets, a faint aurora, snow drifting. Three height layers:
//   near (30-150 m): tabular icebergs 20-48 m tall with fluted cliffs, set on a grid so their gaps make the corridors of
//                    the maze; frozen waves curling over (sail through the barrel), ice arches, pancake floes and brash;
//   mid (150-600 m): clusters of pinnacle bergs 60-120 m, translucent blue where the sun comes through them;
//   far (600 m+):    the cliff of an ice shelf all round and dark snow-streaked mountains behind it (rides with you).
import * as THREE from 'three';
import { TAU, rng, wrapD, fbm2, jaggedColumn, archGeometry, rockGeometry, setInst, ridgeRing, M4, mergeFree } from './core.js';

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

// ---- geometry ----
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
    return { speed: 1.05 - 0.3 * lee + 0.06 * Math.sin(K1 * 3 * (x + z) + 0.03 * t), direction: dir + 0.35 * lee * Math.sin(t * 0.4 + x * K1 * 7), turbulence: 0.02 + 0.12 * lee, updraft: 0, drag: 0 };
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
    return d;
  },

  buildScene(group, kit) {
    const r = rng(16), hi = kit.hi;
    // berg cliffs aqua at the waterline to snow above; pinnacles, waves and arches as translucent glacial ice
    const bergMat = kit.fx({ name: 'ice.berg', features: ['GRAD', 'DETAIL', 'WET'], color: 0x3a8ab4, color2: 0xeef6ff, params: [1, 1, -2, 14], params2: [0, 1, 1.6, 0], detail: [0.12, 0.35, 0.4, 0.45], rim: 0x7ab8ff, rimPow: 2.5, spec: 0.55 });
    const glacialMat = kit.fx({ name: 'ice.glacial', features: ['ICE', 'DETAIL'], color: 0x2a74b0, color2: 0xd8f4ff, detail: [0.2, 0.25, 0.3, 0.2], rim: 0x9ad8ff, rimPow: 2 });
    const floeMat = kit.fx({ name: 'ice.floes', features: ['GRAD', 'DETAIL'], color: 0x9ac4dc, color2: 0xf4f8ff, params: [1, 1, -0.1, 0.25], detail: [1.5, 0.03, 0.4, 0.6], rim: 0x8ab8f0, rimPow: 3, spec: 0.3 });
    const farMat = kit.fx({ name: 'ice.far', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x2c3444, color2: 0xe8eef8, params: [1, 1, 90, 260], detail: [0.025, 2, 0.3, 0.8], rim: 0x9ab0d8, rimPow: 2.5, spec: 0.15, side: THREE.DoubleSide });
    const shelfMat = kit.fx({ name: 'ice.far.shelf', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x4a8ab8, color2: 0xf0f6ff, params: [1, 1, -10, 25], detail: [0.03, 1.5, 0.3, 0.6], rim: 0x9ad0ff, rimPow: 2.5, spec: 0.3, side: THREE.DoubleSide });

    for (const b of BERGS) { const m = kit.mesh(bergGeometry(b, hi), bergMat, 'ice.berg'); m.position.set(b.x, 0, b.z); group.add(m); }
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
    for (let t = 0; FLOES.length < kit.n(900) && t < 20000; t++) {
      const x = r.range(-T / 2, T / 2), z = r.range(-T / 2, T / 2);
      if (!open(x, z, 2) || dist(x, z, SPAWN.x, SPAWN.z) < 25) continue;
      const brash = r() < 0.45;
      FLOES.push({ x, z, s: brash ? r.range(0.6, 1.6) : r.range(2, 7), v: Math.floor(r() * 3), brash });
    }
    const floes = fGeos.map((g, v) => kit.instanced(g, floeMat, Math.max(1, FLOES.filter((f) => f.v === v).length), `ice.floes.${v}`));
    const fi = [0, 0, 0];
    for (const f of FLOES) setInst(floes[f.v], fi[f.v]++, f.x, -0.08, f.z, r() * TAU, f.s, r.range(-0.05, 0.05), r.range(-0.05, 0.05), f.s * (f.brash ? 2.5 : 1));
    group.add(...floes);

    // far layer: the ice shelf cliff and the mountains behind it
    const horizon = new THREE.Group(); horizon.name = 'ice.horizon'; horizon.userData.noWrap = true;
    const shelf = kit.mesh(ridgeRing({ R: 1700, seg: 420, rows: 2, hMin: 40, hMax: 58, seed: 13 }), shelfMat, 'ice.far.shelf'); shelf.frustumCulled = false;
    const peaks = kit.mesh(ridgeRing({ R: 2500, hMin: 160, hMax: 520, seed: 3, spires: (q) => {
      const out = [];
      for (let i = 0; i < 26; i++) {
        const a = q() * TAU, hh = q.range(500, 820), c = jaggedColumn({ height: hh, radius: hh * q.range(0.22, 0.32), top: 0.03, sides: 10, rings: 14, jag: 0.1, seed: 30 + i });
        c.applyMatrix4(M4(Math.cos(a) * 2550 * q.range(1.0, 1.1), -40, Math.sin(a) * 2550 * q.range(1.0, 1.1), 0, q() * TAU, 0)); out.push(c);
      }
      return out;
    } }), farMat, 'ice.far.peaks'); peaks.frustumCulled = false;
    horizon.add(shelf, peaks);
    group.add(horizon);

    return {
      update(dt, time, boat) { if (boat) horizon.position.set(boat.x, 0, boat.z); },
      dispose() {},
    };
  },
};
