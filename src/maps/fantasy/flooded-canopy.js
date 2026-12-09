// flooded-canopy.js — Map 6: The Flooded Canopy. A drowned rainforest: giant twisted trees (three fluted strands wound
// round a core) on gnarled buttress-root arches you can sail under, a layered roof of fronds overhead with gaps the sun
// shafts fall through, moss and vine strands hanging from every root and branch and swaying in the wind, painterly moss,
// wet dark wood at the waterline with lily pads and ripple rings where the roots go in, and golden pollen in the light.
// Low limbs hang frond clusters into the upper frame; cypress knees, half-sunk mossy logs and lily rafts fill the water.
// Wind: sheltered and soft, swirling round the trunks and roots, puffing up under the sun shafts.
import * as THREE from 'three';
import { TAU, rng, wrapD, tileNoise, clamp, smooth, organicTube, archGeometry, cardCluster, mergeGeoms, setInst, loopFbm, FOG_GLSL } from './core.js';

const T = 1600;
const SPAWN = { x: 0, z: 140 };
const SUN = new THREE.Vector3(0.35, 0.75, -0.55).normalize();

// ---- layout (module level: the wind field and the scene share it) ----
const L = rng(606);
const TREES = [];
for (let tries = 0; TREES.length < 20 && tries < 8000; tries++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2);
  if (Math.hypot(wrapD(x - SPAWN.x, T), wrapD(z - SPAWN.z, T)) < 110) continue;
  if (TREES.some((t) => Math.hypot(wrapD(x - t.x, T), wrapD(z - t.z, T)) < 235)) continue;
  TREES.push({ x, z, R: L.range(7, 11), H: L.range(120, 175), spin: L.sign(), seed: 1 + Math.floor(L() * 1e6) });
}
const nearestTrunk = (x, z) => { let best = Infinity; for (const t of TREES) best = Math.min(best, Math.hypot(wrapD(x - t.x, T), wrapD(z - t.z, T)) - t.R); return best; };
// sun shafts: groups of 3-5 parallel shafts through one opening in the crowns, over open water
const SHAFT_GROUPS = [], BEAMS = [];
{
  const px = -SUN.z, pz = SUN.x, pl = Math.hypot(px, pz), bx = SUN.x / Math.hypot(SUN.x, SUN.z), bz = SUN.z / Math.hypot(SUN.x, SUN.z);
  for (let tries = 0; SHAFT_GROUPS.length < 13 && tries < 8000; tries++) {
    const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2), d = nearestTrunk(x, z);
    if (d < 70 || d > 200) continue;
    if (SHAFT_GROUPS.some((b) => Math.hypot(wrapD(x - b.x, T), wrapD(z - b.z, T)) < 220)) continue;
    const g = { x, z, ph: L() * TAU }; SHAFT_GROUPS.push(g);
    const n = 3 + Math.floor(L() * 3);
    for (let k = 0; k < n; k++) {
      const o = (k - (n - 1) / 2) * L.range(10, 17), j = L.range(-7, 7);
      BEAMS.push({ x: x + (px / pl) * o + bx * j, z: z + (pz / pl) * o + bz * j, r: L.range(2.6, 6.5), ph: L() * TAU });
    }
  }
}
// gaps in the frond roof where each shaft comes through (the shaft leans toward the sun)
const ROOF_Y = 140;
const GAPS = BEAMS.map((b) => ({ x: b.x + SUN.x / SUN.y * ROOF_Y, z: b.z + SUN.z / SUN.y * ROOF_Y, r: b.r * 2.2 + 16 }));
const inGap = (x, z, pad = 0) => GAPS.some((g) => Math.hypot(wrapD(x - g.x, T), wrapD(z - g.z, T)) < g.r + pad);
// the vault: an interlocking ceiling of crowns, low where it springs from the trunks and high between them (a nave)
const vaultY = (x, z) => {
  const d = nearestTrunk(x, z);
  return 112 + 46 * smooth(10, 150, d) + 16 * (tileNoise(x, z, T, 1 / 160) - 0.5) + 7 * (tileNoise(x + 300, z, T, 1 / 45) - 0.5);
};
// the opening a shaft passes through, at the height of the ceiling there
const inVaultGap = (x, z, y, pad = 0) => BEAMS.some((b) => Math.hypot(wrapD(x - b.x - SUN.x / SUN.y * y, T), wrapD(z - b.z - SUN.z / SUN.y * y, T)) < b.r * 2.0 + 13 + pad)
  || tileNoise(x, z, T, 1 / 70) > 0.83 - pad * 0.01;                                                   // a few small skylights
// vault ribs: a limb from each tree to each near neighbour, meeting under the ceiling (built with the nearer tree)
const RIBS = [];
for (let i = 0; i < TREES.length; i++) for (let j = i + 1; j < TREES.length; j++) {
  const a = TREES[i], b = TREES[j], dx = wrapD(b.x - a.x, T), dz = wrapD(b.z - a.z, T), d = Math.hypot(dx, dz);
  if (d < 360) RIBS.push({ i, j, dx, dz, d });
}
// free-standing aerial-root arches across the channels
const ARCHES = [];
for (let tries = 0; ARCHES.length < 7 && tries < 8000; tries++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2), d = nearestTrunk(x, z);
  if (d < 75 || d > 160) continue;
  if (ARCHES.some((a) => Math.hypot(wrapD(x - a.x, T), wrapD(z - a.z, T)) < 260)) continue;
  ARCHES.push({ x, z, ry: L() * TAU, span: L.range(70, 105), h: L.range(22, 30), seed: 1 + Math.floor(L() * 1e6) });
}

// half-sunk mossy logs drifting in the channels (a 20 m log at scale 1, lying along its ry)
const LOGS = [];
for (let tries = 0; LOGS.length < 46 && tries < 8000; tries++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2), d = nearestTrunk(x, z);
  if (d < 35 || d > 230 || Math.hypot(wrapD(x - SPAWN.x, T), wrapD(z - SPAWN.z, T)) < 70) continue;
  if (LOGS.some((l) => Math.hypot(wrapD(x - l.x, T), wrapD(z - l.z, T)) < 70)) continue;
  if (ARCHES.some((a) => Math.hypot(wrapD(x - a.x, T), wrapD(z - a.z, T)) < 60)) continue;
  const s = L.range(0.7, 1.35);
  LOGS.push({ x, z, ry: L() * TAU, s, len: 20 * s, rad: 1.25 * s, v: Math.floor(L() * 3), roll: L.range(-0.06, 0.06) });
}
const nearestLog = (x, z) => {
  let best = Infinity;
  for (const l of LOGS) {
    const dx = wrapD(x - l.x, T), dz = wrapD(z - l.z, T), c = Math.cos(l.ry), sn = Math.sin(l.ry);
    const along = Math.max(-l.len / 2, Math.min(l.len / 2, dx * c - dz * sn)), ex = dx - along * c, ez = dz + along * sn;
    best = Math.min(best, Math.hypot(ex, ez) - l.rad);
  }
  return best;
};

// ---- one tree: three fluted strands wound round a core, gnarled buttress roots, branches → in local metres:
// { parts, tips (leaf clusters), hangs (moss strand anchors: x, y, z, len), feet (where wood meets water: x, z, r),
//   low (frond clusters on the low limbs and fern tufts on the roots: x, y, z, s, droop) }
function buildTree(t, hi = true, ribs = []) {
  const r = rng(t.seed), parts = [], tips = [], hangs = [], feet = [], low = [];
  const { R, H } = t, turns = r.range(0.5, 1.0) * t.spin;
  const lean = [r.range(-0.08, 0.08) * H, r.range(-0.08, 0.08) * H];
  const axis = (s) => [lean[0] * s * s, -6 + s * (H * 0.92 + 6), lean[1] * s * s];   // trunk centre line, s 0..1
  for (let k = 0; k < 3; k++) {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const s = i / 12, a = k * TAU / 3 + s * turns * TAU, [cx, cy, cz] = axis(s);
      const rad = R * (0.5 * (1 - 0.45 * s) + 0.9 * Math.exp(-s * 9));
      pts.push(new THREE.Vector3(cx + Math.cos(a) * rad, cy, cz + Math.sin(a) * rad));
    }
    parts.push(organicTube(pts, { segments: hi ? 40 : 28, radial: hi ? 16 : 12, radius: (s) => R * (0.52 - 0.32 * s) * (1 + 0.6 * Math.exp(-s * 10)), bulge: 0.18, seed: t.seed + k,
      flutes: 7, flute: 0.3, fluteTwist: turns * 0.8, gnarl: 0.12 }));
  }
  {
    const pts = []; for (let i = 0; i <= 8; i++) { const [cx, cy, cz] = axis(i / 8); pts.push(new THREE.Vector3(cx, cy, cz)); }
    parts.push(organicTube(pts, { segments: hi ? 32 : 20, radial: hi ? 14 : 10, radius: (s) => R * (0.62 - 0.4 * s), bulge: 0.12, seed: t.seed + 9, flutes: 6, flute: 0.25, gnarl: 0.1 }));
  }
  feet.push({ x: 0, z: 0, r: R * 1.5, trunk: true });
  // buttress roots: leave the trunk high, stay high across the span, dive into the water at the far foot
  const nRoots = 5 + Math.floor(r() * 3), a0 = r() * TAU;
  for (let j = 0; j < nRoots; j++) {
    const a = a0 + (j / nRoots) * TAU + r.range(-0.25, 0.25), h0 = r.range(17, 28), D = r.range(40, 64), wig = r.range(-0.18, 0.18);
    const pts = [];
    for (let i = 0; i <= 9; i++) {
      const s = i / 9, rad = R * 0.7 + s * (D - R * 0.7), aa = a + wig * Math.sin(s * Math.PI);
      const y = s < 1 ? h0 * (1 - Math.pow(s, 2.8)) + 2.5 * Math.sin(s * Math.PI) : -7;
      pts.push(new THREE.Vector3(Math.cos(aa) * rad, y, Math.sin(aa) * rad));
    }
    const last = pts[pts.length - 1]; pts.push(new THREE.Vector3(last.x * 1.06, -12, last.z * 1.06));
    const rootR = (s) => (R / 9) * (3.6 - 2.0 * s);
    parts.push(organicTube(pts, { segments: hi ? 52 : 34, radial: hi ? 12 : 9, radius: rootR, bulge: 0.18, seed: t.seed + 20 + j,
      flutes: 5, flute: 0.34, fluteTwist: r.range(-0.6, 0.6), gnarl: 0.16 }));
    // moss strands from the underside of the root's arch, and the point where it enters the water
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    let wet = null;
    for (let i = 0; i <= 80; i++) {
      const s = i / 80, p = curve.getPointAt(s), rr = rootR(s);
      if (!wet && p.y < 0) wet = { x: p.x, z: p.z, r: rr * 1.15 };
      if (i % 13 === 6 && s > 0.12 && s < 0.6 && r() < 0.7) low.push({ x: p.x, y: p.y + rr * 0.8, z: p.z, s: r.range(0.32, 0.55), droop: 0.1 });   // fern tuft on the root
      if (i % 7 === 3 && s > 0.1 && s < 0.85 && p.y - rr > 5 && r() < 0.8) {
        const top = p.y - rr * 0.8;
        hangs.push({ x: p.x + r.range(-0.4, 0.4) * rr, y: top, z: p.z + r.range(-0.4, 0.4) * rr, len: Math.min(r.range(4, 17), top - 0.8) });
      }
    }
    if (wet) feet.push(wet);
  }
  // branches sweep out and up into the canopy; sub-branches fork off the outer half
  const nBr = 4 + Math.floor(r() * 3), b0 = r() * TAU;
  const branch = (start, dir, len, rise, rad0, seed, depth) => {
    const pts = [], up = rise;
    for (let i = 0; i <= 8; i++) {
      const s = i / 8;
      pts.push(new THREE.Vector3(start.x + dir.x * len * s, start.y + up * Math.sin(s * Math.PI * 0.5) - 6 * s * s * (depth ? 0.3 : 1), start.z + dir.z * len * s));
    }
    parts.push(organicTube(pts, depth ? { segments: 18, radial: 7, radius: (s) => rad0 * (1 - 0.78 * s), bulge: 0.16, seed }
      : { segments: hi ? 48 : 30, radial: hi ? 12 : 9, radius: (s) => rad0 * (1 - 0.78 * s), bulge: 0.16, seed, flutes: 4, flute: 0.22, gnarl: 0.12 }));
    const curve = new THREE.CatmullRomCurve3(pts);
    for (let i = 0; i < (depth ? 3 : 4); i++) { const s = 0.55 + 0.45 * (i / (depth ? 2 : 3)), p = curve.getPointAt(s); tips.push({ x: p.x, y: p.y + 4, z: p.z, s: depth ? 0.85 : 1.15 }); }
    for (let i = 0; i < (depth ? 2 : 4); i++) {
      const s = r.range(0.25, 0.95), p = curve.getPointAt(s), top = p.y - rad0 * (1 - 0.78 * s) * 0.8;
      if (r() < 0.55) hangs.push({ x: p.x, y: top, z: p.z, len: Math.min(r.range(14, 42), top - 12) });
    }
    return curve;
  };
  for (let j = 0; j < nBr; j++) {
    const s0 = r.range(0.5, 0.82), [cx, cy, cz] = axis(s0), a = b0 + (j / nBr) * TAU + r.range(-0.3, 0.3);
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), len = r.range(60, 115);
    const top = r.range(H * 0.95, H * 1.08) - cy;
    const c = branch(new THREE.Vector3(cx, cy, cz), dir, len, top, R * 0.42, t.seed + 40 + j, 0);
    for (let k = 0; k < 2; k++) {
      const p = c.getPointAt(r.range(0.45, 0.7)), aa = a + r.sign() * r.range(0.6, 1.1);
      branch(p, new THREE.Vector3(Math.cos(aa), 0, Math.sin(aa)), r.range(28, 48), r.range(8, 22), R * 0.16, t.seed + 60 + j * 3 + k, 1);
    }
  }
  // low limbs: leave the trunk at 25-55 m, reach out and droop, frond clusters along their outer half (the upper frame)
  const nLow = 3 + Math.floor(r() * 3), l0 = r() * TAU;
  for (let j = 0; j < nLow; j++) {
    const s0 = r.range(0.2, 0.4), [cx, cy, cz] = axis(s0), a = l0 + (j / nLow) * TAU + r.range(-0.4, 0.4), len = r.range(34, 62), rad0 = R * 0.2;
    const pts = [];
    for (let i = 0; i <= 8; i++) { const s = i / 8, rr = R * 0.45 + len * s; pts.push(new THREE.Vector3(cx + Math.cos(a) * rr, cy + 9 * Math.sin(s * Math.PI * 0.55) - 17 * s * s, cz + Math.sin(a) * rr)); }
    parts.push(organicTube(pts, { segments: hi ? 30 : 18, radial: hi ? 10 : 7, radius: (s) => rad0 * (1 - 0.75 * s), bulge: 0.16, seed: t.seed + 80 + j, flutes: hi ? 4 : 0, flute: 0.2, gnarl: 0.1 }));
    const c = new THREE.CatmullRomCurve3(pts);
    for (let k = 0; k < 4; k++) {
      const p = c.getPointAt(0.42 + 0.58 * (k / 3));
      low.push({ x: p.x + r.range(-2, 2), y: p.y + r.range(-1, 1.5), z: p.z + r.range(-2, 2), s: r.range(0.8, 1.35), droop: r.range(0.2, 0.42) });
      if (r() < 0.7) hangs.push({ x: p.x, y: p.y - rad0 * 0.4, z: p.z, len: Math.min(r.range(8, 24), p.y - 6) });
    }
  }
  // vault ribs: spring from the trunk at 55% height, sweep up to meet the neighbour's rib under the ceiling
  for (const rb of ribs) {
    const [sx, sy, sz] = axis(0.55), o = TREES[rb.j], ey = -6 + 0.55 * (o.H * 0.92 + 6);
    const my = vaultY(t.x + rb.dx / 2, t.z + rb.dz / 2) - 6, pts = [];
    for (let i = 0; i <= 12; i++) {
      const s = i / 12, arch = 1 - Math.pow(Math.abs(2 * s - 1), 1.7);          // a pointed (gothic) arch
      pts.push(new THREE.Vector3(sx + (rb.dx - sx) * s, sy + (ey - sy) * s + (my - (sy + ey) / 2) * arch, sz + (rb.dz - sz) * s));
    }
    parts.push(organicTube(pts, { segments: hi ? 44 : 28, radial: hi ? 9 : 7, radius: (s) => R * (0.36 - 0.22 * Math.sin(s * Math.PI)), bulge: 0.14,
      seed: t.seed + 300 + rb.j, flutes: 3, flute: 0.2, gnarl: 0.1 }));
    const c = new THREE.CatmullRomCurve3(pts);
    for (let k = 0; k < 7; k++) {
      const p = c.getPointAt(0.12 + 0.76 * (k / 6));
      hangs.push({ x: p.x, y: p.y - R * 0.15, z: p.z, len: Math.min(r.range(10, 36), p.y - 10) });
      if (k % 2 === 1) low.push({ x: p.x, y: p.y, z: p.z, s: r.range(0.9, 1.4), droop: r.range(0.2, 0.4) });
    }
  }
  tips.push({ x: lean[0], y: H * 0.95, z: lean[1], s: 1.4 });
  return { parts, tips, hangs, feet, low };
}

// ---- small geometries ----
// a cypress knee: a knobbly woody cone 1 m tall, 1 m across at the base (uv like a tube: x metres up, y turns round)
function kneeGeometry(seed, hi) {
  const pts = [[1, -0.3], [0.85, 0], [0.55, 0.3], [0.36, 0.62], [0.3, 0.85], [0.22, 1.0], [0, 1.06]].map(([x, y]) => new THREE.Vector2(x * 0.5, y));
  const g = new THREE.LatheGeometry(pts, hi ? 10 : 7), p = g.attributes.position, uv = g.attributes.uv;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), u = uv.getX(k), f = 1 + 0.32 * (loopFbm(u, y * 2.5 + seed, 3) - 0.5) * 2;
    p.setXYZ(k, x * f + 0.06 * y * y, y, z * f); uv.setXY(k, y * 1.6, u);
  }
  g.computeVertexNormals();
  return g;
}
// a fallen log, 20 m long along x, radius about 1.25 m, gnarled, with two broken branch stubs
function logGeometry(seed, hi) {
  const r = rng(seed), parts = [], pts = [];
  for (let i = 0; i <= 6; i++) { const s = i / 6; pts.push(new THREE.Vector3((s - 0.5) * 20, r.range(-0.15, 0.15), Math.sin(s * Math.PI) * r.range(-1.2, 1.2))); }
  parts.push(organicTube(pts, { segments: hi ? 40 : 24, radial: hi ? 14 : 9, radius: (s) => 1.25 * (1.12 - 0.3 * s) * (1 + 0.25 * Math.exp(-s * 12)), bulge: 0.14, seed, flutes: hi ? 6 : 0, flute: 0.18, gnarl: 0.18 }));
  for (let k = 0; k < 2; k++) {
    const x = r.range(-6, 7), a = r.range(0.4, 1.2) * r.sign(), len = r.range(2.5, 5);
    parts.push(organicTube([new THREE.Vector3(x, 0.4, 0), new THREE.Vector3(x + Math.cos(a) * len * 0.5, 0.4 + len * 0.6, Math.sin(a) * len * 0.3), new THREE.Vector3(x + Math.cos(a) * len, 0.6 + len, Math.sin(a) * len * 0.5)],
      { segments: 6, radial: hi ? 8 : 6, radius: (s) => 0.45 * (1 - 0.6 * s), bulge: 0.1, seed: seed + k }));
  }
  const g = mergeGeoms(parts); for (const q of parts) q.dispose();
  return g;
}
function lilyPadGeometry() {
  const notch = 0.22, g = new THREE.CircleGeometry(1, 22, notch / 2, TAU - notch);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k), rr = Math.hypot(x, z); p.setY(k, 0.02 * rr + 0.13 * smooth(0.86, 1, rr)); }
  g.computeVertexNormals();
  return g;
}
function bloomGeometry() {
  const pts = [[0, 0], [0.18, 0.05], [0.5, 0.25], [0.82, 0.62], [0.95, 1.0], [0.7, 1.3]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 16), p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), a = Math.atan2(z, x), lobe = Math.pow(Math.abs(Math.cos(a * 4)), 0.6);
    const f = 0.62 + 0.38 * lobe;
    p.setXYZ(k, x * f, y * (0.75 + 0.35 * lobe), z * f);
  }
  g.computeVertexNormals();
  return g;
}
// a hanging moss strand: two crossed cards, 1 m wide, hanging from y = 0 to y = -1 (uv.y 0 at the top)
function strandGeometry() {
  const parts = [0, Math.PI / 2].map((ry) => {
    const g = new THREE.PlaneGeometry(1, 1, 1, 6); g.translate(0, -0.5, 0); g.rotateY(ry);
    const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - uv.getY(k));
    return g;
  });
  const g = mergeGeoms(parts); for (const p of parts) p.dispose();
  return g;
}
// a rosette of drooping fronds round a hub (canopy roof); each frond rises, then droops, with a slight V along its rib
function frondRosette(seed, n) {
  const r = rng(seed), parts = [];
  for (let f = 0; f < n; f++) {
    const len = r.range(9, 16), wid = len * r.range(0.32, 0.42), rise = r.range(0.2, 0.45), droop = r.range(0.45, 0.8), segs = 8;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const s = i / segs, w = wid * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(s * 1.1, 1)));
      for (let j = 0; j <= 1; j++) {
        const c = (j - 0.5) * w;
        pos.push(len * s, len * (rise * s - droop * s * s) - Math.abs(c) * 0.22, c); uv.push(j, s);
      }
      if (i < segs) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    g.rotateZ(r.range(-0.12, 0.12)); g.rotateY((f / n) * TAU + r.range(-0.3, 0.3)); g.translate(0, r.range(-1.5, 1.5), 0);
    g.computeVertexNormals();
    parts.push(g);
  }
  const g = mergeGeoms(parts); for (const p of parts) p.dispose();
  return g;
}
// a flat square on the water, 1 m across (uv 0..1)
function flatQuad() { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; }
// instance matrix with separate x / z scale (shapes stretched along the sun's bearing)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
function setInstXZ(inst, i, x, y, z, ry, sx, sz) { _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, 1, sz)); inst.setMatrixAt(i, _m); }

// golden pollen motes drifting inside the sun shafts (points; each shaft's motes wrap round the boat with the shaft)
function pollenMaterial(U, dir) {
  return new THREE.ShaderMaterial({
    name: 'canopy.pollen',
    uniforms: { uTime: U.uTime, uWrapC: U.uWrapC, uWrapT: U.uWrapT, uWind: U.uWind, uSunCol: U.uSunCol,
      uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight,
      uDir: { value: dir.clone() }, uColor: { value: new THREE.Color(0xffd98a) }, uSize: { value: 0.11 } },
    vertexShader: /* glsl */`
uniform float uTime; uniform vec2 uWrapC; uniform float uWrapT; uniform vec3 uWind; uniform vec3 uDir; uniform float uSize;
attribute vec4 aBeam; attribute float aSeed;     // aBeam: shaft base x, z, length, radius
varying float vA; varying vec3 vW;
void main(){
  float dirn = aSeed > 0.5 ? 1.0 : -0.6;
  float t = fract(position.x + uTime * (0.0006 + 0.0012 * aSeed) * dirn) * 0.42;           // drift slowly up or down the low part
  float sw = uTime * (0.12 + 0.2 * aSeed) + aSeed * 40.0;
  vec2 o = (position.yz + vec2(sin(sw), cos(sw * 0.8)) * 0.22) * aBeam.w * mix(1.5, 1.0, t);
  o += uWind.xz * 0.12 * aBeam.w * sin(uTime * 0.27 + aSeed * 9.0);
  vec3 side = normalize(cross(uDir, vec3(0.0, 1.0, 0.0))); vec3 up2 = normalize(cross(side, uDir));
  vec3 w = vec3(aBeam.x, -1.0, aBeam.y) + uDir * (t * aBeam.z) + side * o.x + up2 * o.y;
  if (uWrapT > 0.0) w.xz -= uWrapT * floor((aBeam.xy - uWrapC) / uWrapT + 0.5);
  vW = w;
  float r = length(position.yz);
  vA = smoothstep(0.0, 0.03, t) * (1.0 - smoothstep(0.25, 0.42, t)) * (1.0 - smoothstep(0.6, 1.0, r)) * (0.45 + 0.55 * sin(uTime * (1.3 + 3.0 * aSeed) + aSeed * 30.0));
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_PointSize = clamp(uSize * 900.0 / max(-mv.z, 0.5), 1.0, 5.0);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */`
uniform vec3 uColor; uniform vec3 uSunCol;
${FOG_GLSL}
varying float vA; varying vec3 vW;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
  float k = (1.0 - d * d) * max(vA, 0.0);
  vec3 c = uColor * (0.6 + 0.6 * uSunCol) * k * 1.6 * (1.0 - fogFactor(vW, cameraPosition));
  gl_FragColor = vec4(c, k);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'flooded-canopy',
  name: 'The Flooded Canopy',
  tagline: 'Sail under gnarled buttress roots and a roof of fronds, where sun shafts stir the pollen.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x14261c, mid: 0x22382a, horizon: 0x34503a, sunColor: 0xffd38a, sunSize: 1.2, glow: 0.6, glowPower: 18, halo: 0.25,
      clouds: { lit: 0xf4e6b0, dark: 0x6d8a5c, amount: 0.0, scale: 0.7, speed: 0.004, top: 0.45 } },
    fog: { color: 0x2e4a36, density: 0.0024, height: 80, sunGlow: 0x7a6a28 },
    sun: { dir: SUN.toArray(), color: 0xffd38a, intensity: 1.15 },
    hemi: { sky: 0x6a9a6a, ground: 0x1e2a14, intensity: 0.75 },
    exposure: 1.05,
    bloom: { strength: 0.4, threshold: 0.78, radius: 0.6 },
    shafts: { color: 0xffd890, gain: 1.3 },
  },
  waterUniforms: {
    deep: 0x10240e, shallow: 0x4a6224, foam: 0xd8f0c8,
    reflectivity: 1, fresnelPower: 4, r0: 0.04, clarity: 0.35, chop: 0.12, mirror: 0.55, specPower: 600,
    waveHeight: 0.15, foamAmount: 0, dapple: 0.8,
    glow: { a: 0x9dffb0, b: 0x3affc8, caustics: 0.07 },
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x0f291e, fogMid: 0x2d6a4f, fogHorizon: 0xb7e4c7, fogStart: 15, fogEnd: 900, fogHeightFalloff: 0.02, rim: 0.3, exposure: 1.06, skyHorizonMix: 0.3,
    water: { shallow: 0x7a9a3a, mid: 0x2a5a2e, deep: 0x10240e, bands: [1, 5], foamWidth: 1.2, ripple: 0.7 },   // calm banded emerald
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.8, bloom: { strength: 0.45, radius: 0.6 },
    fog: { density: 0.0016, falloff: 0.05, sunPower: 4 },   // humid mist under the roof, lit where the shafts come down
    shafts: { color: 0xffd890, gain: 1.4 },
    water: { micro: 0.6, distortion: 0.05, absorb: [0.55, 0.35, 0.6], bed: 0x3a4a18, foamWidth: 1.2, foam: 0.7 },   // murky: foam round the roots
    particles: 1.5, bounce: 0x3a5a1a,
  },
  particles: { count: 1400, color: 0xffe08a, color2: 0xd8f0a0, size: 0.12, shape: 'dot', box: [110, 26, 110], y: [0.5, 28], rise: 0.05, brightness: 1.5 },
  trail: { mode: 'gold', color: 0x8fd8a8, color2: 0xffe6a0, width: 1.1, life: 10, brightness: 0.9 },

  // sheltered water: soft and patchy, swirling round trunks and roots, puffing up under the sun shafts
  windField(x, z, t) {
    let vx = 0, vz = -1, turb = 0.12, up = 0;
    let speed = 0.55 + 0.35 * (tileNoise(x + 9 * t, z - 6 * t, T, 1 / 200) - 0.5);
    for (const tr of TREES) {
      const dx = wrapD(x - tr.x, T), dz = wrapD(z - tr.z, T), d2 = dx * dx + dz * dz;
      if (d2 > 280 * 280) continue;
      const d = Math.sqrt(d2) || 1, f = Math.exp(-Math.max(0, d - tr.R) / 75);
      vx += (-dz / d) * tr.spin * 0.85 * f; vz += (dx / d) * tr.spin * 0.85 * f;          // swirl round the trunk
      if (d < 70) turb += 0.25 * (1 - d / 70);                                          // root channels
      const shelter = Math.exp(-Math.pow(dx / (tr.R * 3.2), 2)) * smooth(0, 40, -dz) * Math.exp(dz / 240);
      speed *= 1 - 0.45 * shelter;                                                       // lee of the trunk (wind blows toward −z)
    }
    for (const b of SHAFT_GROUPS) {
      const dx = wrapD(x - b.x, T), dz = wrapD(z - b.z, T), d2 = dx * dx + dz * dz;
      if (d2 > 110 * 110) continue;
      const g = Math.exp(-d2 / (2 * 38 * 38)) * (0.55 + 0.45 * Math.sin(t * 0.6 + b.ph));
      speed += 0.6 * g; up += 1.3 * g; turb += 0.12 * g;
    }
    const len = Math.hypot(vx, vz) || 1;
    return { speed: Math.max(0.15, speed * clamp(len, 0.55, 1.4)), direction: Math.atan2(vz, vx), turbulence: Math.min(1, turb), updraft: up, drag: 0 };
  },
  distanceToShore: (x, z) => Math.min(nearestTrunk(x, z) - 4, nearestLog(x, z) - 1.5),

  buildScene(group, kit) {
    const r = rng(7), U = kit.U;
    // wood: fluted bark plates with a bump, painterly moss on the up-facing wood, dark wet rim at the waterline
    const bark = kit.fx({ name: 'canopy.bark', ultra: { rough: [0.78, 0.92], roughMix: 1, wet: 1.6 }, features: ['BARK', 'MOSS', 'WET'], color: 0x5e4a35, color2: 0x2e6a2a, emissive2: 0x30c878,
      params: [22, 0.18, 0, 1], params2: [10, 48, 2.4, 0.7], detail: [0.5, 0, 0.0, 0.92], rim: 0x16241a, rimPow: 4, spec: 0.1 });
    // fallen logs and knees: the same wood, moss right down to the water, a lower wet rim
    const logMat = kit.fx({ name: 'canopy.logs', ultra: { rough: [0.8, 0.92], roughMix: 1, wet: 1.2 }, features: ['BARK', 'MOSS', 'WET'], color: 0x54432f, color2: 0x2e6a2a, emissive2: 0x0a2410,
      params: [16, 0.12, 0, 1], params2: [-1, 3.5, 0.5, 0.05], detail: [0.5, 0, 0.0, 0.92], rim: 0x16241a, rimPow: 4, spec: 0.1 });
    const strandMat = kit.fx({ name: 'canopy.strands', features: ['STRAND', 'SWAY'], color: 0x4b5a2a, color2: 0xa3a777, emissive: 0x0c3a20,
      params: [7, 1, 0, 1], sway: [1.1, 0.5, -1], rim: 0x2a3418, rimPow: 3, spec: 0.02, side: THREE.DoubleSide });
    const frondMat = kit.fx({ name: 'canopy.fronds', features: ['FROND', 'SWAY'], color: 0x1f4a26, color2: 0xc4c058, params: [16, 1, 0, 1],
      sway: [0.6, 0.35, 10], rim: 0x2a4a10, rimPow: 2.5, spec: 0.04, side: THREE.DoubleSide });
    const leafMat = kit.fx({ name: 'canopy.leaves', features: ['LEAF', 'SWAY'], color: 0xffffff, color2: 0xd8c460, emissive: 0x000000, params: [5, 1, 0, 1], sway: [0.7, 0.45, 12], rim: 0x3a5a10, rimPow: 2, spec: 0.05, side: THREE.DoubleSide });
    const padMat = kit.fx({ name: 'canopy.pads', features: ['GRAD', 'RADIAL', 'SPECKLE'], color: 0x1f5a22, color2: 0x9cb83a, params: [1, 1, 0.0, 0.14], params2: [14, 0, 0, 0], detail: [0.5, 0, 0, 0.3], rim: 0x6a8a20, rimPow: 3, spec: 0.45, side: THREE.DoubleSide });
    const bloomMat = kit.fx({ name: 'canopy.blooms', features: ['GRAD', 'PULSE'], color: 0xfff4f8, color2: 0xff9ac4, emissive: 0xc8508a, params: [1, 1, 0.2, 1.3], params2: [0, 1, 1.4, 0.6], rim: 0xffd0e8, rimPow: 2, side: THREE.DoubleSide });
    const beamMat = kit.fx({ name: 'canopy.shafts', features: ['BEAM'], color: 0xffe2a0, params: [0.5, 1, 0, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const poolMat = kit.fx({ name: 'canopy.sunpools', features: ['POOL'], color: 0xffe0a0, params: [0.55, 1, 0, 1], additive: true, transparent: true, depthWrite: false });
    const rippleMat = kit.fx({ name: 'canopy.ripples', features: ['RIPPLE'], color: 0xd6ecd0, params: [0.25, 4, 0.22, 0.15], additive: true, transparent: true, depthWrite: false });

    // trees: one merged mesh each (CPU-wrapped round the boat as a unit)
    const hi = kit.hi, tips = [], hangs = [], feet = [], low = [];
    for (const t of TREES) {
      const tr = buildTree(t, hi, RIBS.filter((rb) => TREES[rb.i] === t));
      const geo = mergeGeoms(tr.parts); for (const g of tr.parts) g.dispose();   // one draw call per tree
      const m = kit.mesh(geo, bark, 'canopy.tree'); m.position.set(t.x, 0, t.z); group.add(m);
      for (const p of tr.tips) tips.push({ ...p, x: p.x + t.x, z: p.z + t.z });
      for (const h of tr.hangs) if (h.len > 2) hangs.push({ ...h, x: h.x + t.x, z: h.z + t.z });
      for (const f of tr.feet) feet.push({ ...f, x: f.x + t.x, z: f.z + t.z });
      for (const l of tr.low) low.push({ ...l, x: l.x + t.x, z: l.z + t.z });
    }
    // free-standing aerial-root arches across the channels (same fluted wood), moss strands under the span
    for (const a of ARCHES) {
      const thick = 3.6;
      const m = kit.mesh(archGeometry({ span: a.span, height: a.h, thickness: thick, seed: a.seed, radial: hi ? 24 : 14, segments: hi ? 96 : 48, flutes: 5, flute: 0.32, gnarl: 0.14 }), bark, 'canopy.arch');
      m.position.set(a.x, 0, a.z); m.rotation.y = a.ry; group.add(m);
      const c = Math.cos(a.ry), sn = Math.sin(a.ry);
      for (let i = 0; i < 16; i++) {
        const tt = r.range(0.14, 0.86), lx = (tt - 0.5) * a.span, y = Math.sin(tt * Math.PI) * a.h - 3 - thick * (1.25 - 0.45 * Math.sin(tt * Math.PI)) * 0.8;
        if (y < 6) continue;
        const lz = r.range(-0.8, 0.8);
        hangs.push({ x: a.x + lx * c + lz * sn, y, z: a.z - lx * sn + lz * c, len: Math.min(r.range(5, 18), y - 0.8) });
      }
      for (const side of [-0.5, 0.5]) feet.push({ x: a.x + side * a.span * c, z: a.z - side * a.span * sn, r: thick * 1.35 });
    }

    // the roof: layered rosettes of drooping fronds from 95 m to 180 m, thickest over the crowns, open where shafts fall
    const roofGeos = [frondRosette(31, 10), frondRosette(32, 8)];
    const roofSpots = [];
    for (let tries = 0; roofSpots.length < 1100 && tries < 30000; tries++) {
      let x, z;
      if (r() < 0.7) { const t = r.pick(TREES), a = r() * TAU, d = Math.sqrt(r()) * 230; x = t.x + Math.cos(a) * d; z = t.z + Math.sin(a) * d; }
      else { x = r.range(-T / 2, T / 2); z = r.range(-T / 2, T / 2); }
      if (inGap(x, z) || inVaultGap(x, z, vaultY(x, z), 6)) continue;
      roofSpots.push([x, z]);
    }
    const roofCols = [0xffffff, 0xd8f0d0, 0xf2e8bc, 0xc8e4e0, 0xe6ffcc, 0xb8d0a8].map((c) => new THREE.Color(c));
    roofGeos.forEach((geo, gi) => {
      const spots = roofSpots.filter((_, i) => i % 2 === gi);
      const roof = kit.instanced(geo, frondMat, Math.min(spots.length, kit.n(spots.length)), `canopy.roof.${gi}`);
      for (let i = 0; i < roof.count; i++) {
        const [x, z] = spots[i], y = vaultY(x, z) - r.range(3, 16);   // a fringe of fronds hanging under the vault
        setInst(roof, i, x, y, z, r() * TAU, r.range(1.0, 1.9), r.range(-0.16, 0.16), r.range(-0.16, 0.16), r.range(0.8, 1.3));
        roof.setColorAt(i, r.pick(roofCols));
      }
      group.add(roof);
    });

    // the vault itself: a lumpy leaf ceiling in 200 m pieces (each wraps round the boat on its own), with holes where
    // the shafts come through; dark underneath, gold-green where the sun reaches over the top
    {
      const vaultMat = kit.fx({ name: 'canopy.vault', features: ['GRAD', 'DETAIL', 'SPECKLE'], color: 0x14301a, color2: 0x4a6a24, emissive: 0x050c04,
        params: [1, 1, 112, 175], detail: [0.09, 3.2, 0.3, 0.85], rim: 0x6a7a20, rimPow: 3.5, spec: 0.02, side: THREE.DoubleSide });
      const CH = 8, W = T / CH, SEG = hi ? 24 : 16;
      for (let cx = 0; cx < CH; cx++) for (let cz = 0; cz < CH; cz++) {
        const ox = -T / 2 + (cx + 0.5) * W, oz = -T / 2 + (cz + 0.5) * W;
        const g = new THREE.PlaneGeometry(W, W, SEG, SEG); g.rotateX(-Math.PI / 2);
        const pos = g.attributes.position;
        for (let k = 0; k < pos.count; k++) {
          const x = pos.getX(k) + ox, z = pos.getZ(k) + oz;
          pos.setXYZ(k, pos.getX(k) + (tileNoise(x, z, T, 1 / 23) - 0.5) * 4, vaultY(x, z), pos.getZ(k) + (tileNoise(x + 70, z, T, 1 / 23) - 0.5) * 4);
        }
        const idx = g.index.array, keep = [];
        for (let k = 0; k < idx.length; k += 3) {
          let x = 0, y = 0, z = 0;
          for (let q = 0; q < 3; q++) { x += pos.getX(idx[k + q]) / 3; y += pos.getY(idx[k + q]) / 3; z += pos.getZ(idx[k + q]) / 3; }
          if (!inVaultGap(x + ox, z + oz, y)) keep.push(idx[k], idx[k + 1], idx[k + 2]);
        }
        g.setIndex(keep); g.deleteAttribute('uv'); g.computeVertexNormals();
        const m = kit.mesh(g, vaultMat, 'canopy.vault'); m.position.set(ox, 0, oz); group.add(m);
      }
    }

    // lower layer: frond clusters drooping from the low limbs into the upper frame, fern tufts on the roots
    const lowGeos = [frondRosette(41, 9), frondRosette(42, 7)];
    lowGeos.forEach((geo, gi) => {
      const spots = low.filter((_, i) => i % 2 === gi);
      const inst = kit.instanced(geo, frondMat, kit.n(Math.max(1, spots.length)), `canopy.lowfronds.${gi}`);
      for (let i = 0; i < inst.count; i++) {
        const p = spots[i] || { x: 0, y: -999, z: 0, s: 0.01, droop: 0 };
        setInst(inst, i, p.x, p.y, p.z, r() * TAU, p.s * r.range(0.85, 1.2), r.range(-p.droop, p.droop), r.range(-p.droop, p.droop), p.s * r.range(0.9, 1.25));
        inst.setColorAt(i, r.pick(roofCols));
      }
      group.add(inst);
    });

    // midground: cypress knees in clusters round the roots and in the shallows, half-sunk mossy logs
    const knees = [];
    for (const f of feet) {
      if (f.trunk || r() < 0.45) continue;
      const n = 3 + Math.floor(r() * 7), a0 = r() * TAU;
      for (let i = 0; i < n; i++) { const a = a0 + r.range(-1.1, 1.1), d = f.r + r.range(1.5, 11); knees.push([f.x + Math.cos(a) * d, f.z + Math.sin(a) * d, r.range(0.35, 0.95), r.range(0.6, 2.8)]); }
    }
    for (const t of TREES) {
      const a = r() * TAU, d = t.R * 1.6 + r.range(4, 18);
      for (let i = 0; i < 6; i++) knees.push([t.x + Math.cos(a) * d + r.range(-6, 6), t.z + Math.sin(a) * d + r.range(-6, 6), r.range(0.4, 1.1), r.range(0.8, 3.2)]);
    }
    const kneeGeos = [kneeGeometry(1, hi), kneeGeometry(7, hi)];
    kneeGeos.forEach((geo, gi) => {
      const ks = knees.filter((_, i) => i % 2 === gi), inst = kit.instanced(geo, logMat, kit.n(Math.max(1, ks.length)), `canopy.knees.${gi}`);
      for (let i = 0; i < inst.count; i++) { const k = ks[i] || [0, 0, 0.01, 0.01]; setInst(inst, i, k[0], -0.35, k[1], r() * TAU, k[2], r.range(-0.08, 0.08), r.range(-0.08, 0.08), k[3]); }
      group.add(inst);
    });
    for (let i = 0; i < knees.length; i += 4) feet.push({ x: knees[i][0], z: knees[i][1], r: knees[i][2] * 0.6, small: true });
    const logGeos = [0, 1, 2].map((v) => logGeometry(90 + v * 17, hi));
    const logs = logGeos.map((g, v) => kit.instanced(g, logMat, Math.max(1, LOGS.filter((l) => l.v === v).length), `canopy.logs.${v}`));
    const li = [0, 0, 0];
    for (const l of LOGS) {
      setInst(logs[l.v], li[l.v]++, l.x, -l.rad * 0.38, l.z, l.ry, l.s, 0, l.roll);
      const c = Math.cos(l.ry), sn = Math.sin(l.ry);
      for (const e of [-0.42, 0.42]) feet.push({ x: l.x + c * e * l.len, z: l.z - sn * e * l.len, r: l.rad * 0.9, small: true });
    }
    group.add(...logs);

    // leaf clusters at the branch tips (the crowns themselves)
    const leafGeo = cardCluster({ n: 16, radius: 24, size: 15, seed: 11, flat: 0.35 });
    const leaves = kit.instanced(leafGeo, leafMat, Math.min(tips.length, kit.n(tips.length)), 'canopy.leaves');
    const leafCols = [0x2f7a3a, 0x3f8a6a, 0x5a9a34, 0xb8a446, 0x24603e].map((c) => new THREE.Color(c));
    for (let i = 0; i < leaves.count; i++) {
      const p = tips[i];
      setInst(leaves, i, p.x, p.y, p.z, r() * TAU, p.s * r.range(0.8, 1.35), r.range(-0.15, 0.15), r.range(-0.15, 0.15), p.s * r.range(0.7, 1.1));
      leaves.setColorAt(i, r.pick(leafCols));
    }
    group.add(leaves);

    // moss and vine strands hanging under roots, arches and branches, swaying with the wind
    const strands = kit.instanced(strandGeometry(), strandMat, Math.min(hangs.length, kit.n(hangs.length)), 'canopy.strands');
    const strandCols = [0xffffff, 0xe0e8c8, 0xc8d8b0, 0xf0e4c0].map((c) => new THREE.Color(c));
    for (let i = 0; i < strands.count; i++) {
      const h = hangs[i];
      setInst(strands, i, h.x, h.y, h.z, r() * TAU, r.range(0.7, 1.5), 0, 0, Math.max(1, h.len));
      strands.setColorAt(i, r.pick(strandCols));
    }
    group.add(strands);

    // lily pads: rafts round every root foot and trunk, loose rafts on the open water, a bloom on some
    const pads = [];
    for (const f of feet) {
      const n = f.trunk ? 40 : f.small ? 2 + Math.floor(r() * 4) : 8 + Math.floor(r() * 7);
      for (let i = 0; i < n; i++) { const a = r() * TAU, d = f.r + 0.6 + Math.pow(r(), 1.6) * (f.trunk ? 36 : 10); pads.push([f.x + Math.cos(a) * d, f.z + Math.sin(a) * d, f.trunk ? 1 : 0.7]); }
    }
    for (let c = 0; c < 24; c++) {
      const cx = r.range(-T / 2, T / 2), cz = r.range(-T / 2, T / 2);
      if (Math.hypot(wrapD(cx - SPAWN.x, T), wrapD(cz - SPAWN.z, T)) < 40) continue;
      for (let i = 0; i < 20; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 34; pads.push([cx + Math.cos(a) * d, cz + Math.sin(a) * d, 1]); }
    }
    const padInst = kit.instanced(lilyPadGeometry(), padMat, Math.min(pads.length, kit.n(pads.length)), 'canopy.pads');
    const padCols = [0xffffff, 0xd8f0c0, 0xf0e0a0, 0xc0e8d0].map((c) => new THREE.Color(c));
    const blooms = [];
    for (let i = 0; i < padInst.count; i++) {
      const [x, z, k] = pads[i], s = r.range(1.2, 3.6) * k;
      setInst(padInst, i, x, 0.1, z, r() * TAU, s);
      padInst.setColorAt(i, r.pick(padCols));
      if (r() < 0.09) blooms.push([x + r.range(-0.4, 0.4) * s, z + r.range(-0.4, 0.4) * s, r.range(0.7, 1.3)]);
    }
    group.add(padInst);
    const bloomInst = kit.instanced(bloomGeometry(), bloomMat, Math.max(1, blooms.length), 'canopy.blooms');
    const bloomCols = [0xffffff, 0xffe0f0, 0xfff0c0, 0xe8d0ff].map((c) => new THREE.Color(c));
    for (let i = 0; i < bloomInst.count; i++) { const b = blooms[i] || [0, -999, 0.01]; setInst(bloomInst, i, b[0], 0.12, b[1], r() * TAU, b[2]); bloomInst.setColorAt(i, r.pick(bloomCols)); }
    group.add(bloomInst);

    // ripple rings and a wet lip where wood meets water (quad 8 × the contact radius, so the lip sits at 0.25)
    const quad = flatQuad();
    const ripples = kit.instanced(quad, rippleMat, Math.min(feet.length, kit.n(feet.length)), 'canopy.ripples');
    for (let i = 0; i < ripples.count; i++) { const f = feet[i]; setInst(ripples, i, f.x, 0.2, f.z, r() * TAU, f.r * 8); }
    ripples.renderOrder = 4;
    group.add(ripples);

    // sun shafts: open cones leaning toward the sun, from the water up through the roof gaps
    const beamGeo = new THREE.CylinderGeometry(1, 1.5, 1, 18, 1, true); beamGeo.translate(0, 0.5, 0);
    const beams = kit.instanced(beamGeo, beamMat, Math.min(BEAMS.length, kit.n(BEAMS.length)), 'canopy.shafts');
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
    const lens = [];
    for (let i = 0; i < beams.count; i++) {
      const b = BEAMS[i];
      dir.copy(SUN).add(new THREE.Vector3(r.range(-0.04, 0.04), 0, r.range(-0.04, 0.04))).normalize();
      q.setFromUnitVectors(Y, dir);
      lens[i] = (ROOF_Y + 40) / dir.y;
      m4.compose(new THREE.Vector3(b.x, -1, b.z), q, new THREE.Vector3(b.r, lens[i], b.r));
      beams.setMatrixAt(i, m4);
    }
    beams.renderOrder = 5;
    group.add(beams);
    // a soft sun spot on the water under each shaft, stretched along the sun's bearing
    const pools = kit.instanced(quad, poolMat, Math.min(BEAMS.length, kit.n(BEAMS.length)), 'canopy.sunpools');
    const bearing = Math.atan2(-SUN.z, SUN.x);
    for (let i = 0; i < pools.count; i++) { const b = BEAMS[i]; setInstXZ(pools, i, b.x, 0.25, b.z, bearing, b.r * 3.4 / SUN.y, b.r * 3.4); }
    pools.renderOrder = 4;
    group.add(pools);

    // golden pollen motes in the lower part of every shaft
    const per = kit.hi ? 44 : 22, nP = beams.count * per;
    const pPos = new Float32Array(nP * 3), pBeam = new Float32Array(nP * 4), pSeed = new Float32Array(nP);
    for (let i = 0; i < nP; i++) {
      const b = BEAMS[Math.floor(i / per)], a = r() * TAU, d = Math.sqrt(r());
      pPos.set([r(), Math.cos(a) * d, Math.sin(a) * d], i * 3); pBeam.set([b.x, b.z, lens[Math.floor(i / per)], b.r], i * 4); pSeed[i] = r();
    }
    const pGeo = kit.geo(new THREE.BufferGeometry());
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute('aBeam', new THREE.BufferAttribute(pBeam, 4)); pGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeed, 1));
    const pollen = new THREE.Points(pGeo, kit.mat(pollenMaterial(U, SUN)));
    pollen.name = 'canopy.pollen'; pollen.frustumCulled = false; pollen.userData.noWrap = true; pollen.renderOrder = 6;
    group.add(pollen);

    return { update() {}, dispose() {} };
  },
};
