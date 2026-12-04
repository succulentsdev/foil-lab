// flooded-canopy.js — Map 6: The Flooded Canopy. A drowned rainforest: giant twisted trees (three strands wound
// round a core) on buttress-root arches you can sail under, branches that knit into a leaf ceiling, glowing lichen
// vines, Victoria-style lily pads with glowing blooms, sun shafts through the gaps and golden pollen on the air.
// Wind: sheltered and soft, swirling round the trunks and roots, puffing up under the sun shafts.
import * as THREE from 'three';
import { TAU, rng, wrapD, tileNoise, clamp, smooth, organicTube, archGeometry, cardCluster, mergeGeoms, setInst } from './core.js';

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
// sun shafts: open water between crowns
const BEAMS = [];
for (let tries = 0; BEAMS.length < 34 && tries < 8000; tries++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2), d = nearestTrunk(x, z);
  if (d < 70 || d > 190) continue;
  if (BEAMS.some((b) => Math.hypot(wrapD(x - b.x, T), wrapD(z - b.z, T)) < 70)) continue;
  BEAMS.push({ x, z, r: L.range(5, 11), ph: L() * TAU });
}
// free-standing aerial-root arches across the channels
const ARCHES = [];
for (let tries = 0; ARCHES.length < 7 && tries < 8000; tries++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2), d = nearestTrunk(x, z);
  if (d < 75 || d > 160) continue;
  if (ARCHES.some((a) => Math.hypot(wrapD(x - a.x, T), wrapD(z - a.z, T)) < 260)) continue;
  ARCHES.push({ x, z, ry: L() * TAU, span: L.range(70, 105), h: L.range(22, 30), seed: 1 + Math.floor(L() * 1e6) });
}

// ---- one tree: three strands wound round a core, buttress roots, branches → { geo, tips, vines } in local metres ----
function buildTree(t) {
  const r = rng(t.seed), parts = [], tips = [], vines = [];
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
    parts.push(organicTube(pts, { segments: 64, radial: 10, radius: (s) => R * (0.52 - 0.32 * s) * (1 + 0.6 * Math.exp(-s * 10)), bulge: 0.22, seed: t.seed + k }));
  }
  {
    const pts = []; for (let i = 0; i <= 8; i++) { const [cx, cy, cz] = axis(i / 8); pts.push(new THREE.Vector3(cx, cy, cz)); }
    parts.push(organicTube(pts, { segments: 32, radial: 10, radius: (s) => R * (0.62 - 0.4 * s), bulge: 0.12, seed: t.seed + 9 }));
  }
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
    parts.push(organicTube(pts, { segments: 40, radial: 8, radius: (s) => (R / 9) * (3.6 - 2.0 * s), bulge: 0.2, seed: t.seed + 20 + j }));
  }
  // branches sweep out and up into the canopy; sub-branches fork off the outer half
  const nBr = 4 + Math.floor(r() * 3), b0 = r() * TAU;
  const branch = (start, dir, len, rise, rad0, seed, depth) => {
    const pts = [], up = rise;
    for (let i = 0; i <= 8; i++) {
      const s = i / 8;
      pts.push(new THREE.Vector3(start.x + dir.x * len * s, start.y + up * Math.sin(s * Math.PI * 0.5) - 6 * s * s * (depth ? 0.3 : 1), start.z + dir.z * len * s));
    }
    parts.push(organicTube(pts, { segments: depth ? 18 : 40, radial: depth ? 6 : 8, radius: (s) => rad0 * (1 - 0.78 * s), bulge: 0.16, seed }));
    const curve = new THREE.CatmullRomCurve3(pts);
    for (let i = 0; i < (depth ? 3 : 4); i++) { const s = 0.55 + 0.45 * (i / (depth ? 2 : 3)), p = curve.getPointAt(s); tips.push({ x: p.x, y: p.y + 4, z: p.z, s: depth ? 0.85 : 1.15 }); }
    for (let i = 0; i < (depth ? 2 : 4); i++) { const s = r.range(0.25, 0.95), p = curve.getPointAt(s); vines.push({ x: p.x, y: p.y - rad0 * (1 - 0.78 * s), z: p.z }); }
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
  tips.push({ x: lean[0], y: H * 0.95, z: lean[1], s: 1.4 });
  return { parts, tips, vines };
}

// ---- small geometries ----
function lilyPadGeometry() {
  const notch = 0.22, g = new THREE.CircleGeometry(1, 32, notch / 2, TAU - notch);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k), rr = Math.hypot(x, z); p.setY(k, 0.02 * rr + 0.13 * smooth(0.86, 1, rr)); }
  g.computeVertexNormals();
  return g;
}
function bloomGeometry() {
  const pts = [[0, 0], [0.18, 0.05], [0.5, 0.25], [0.82, 0.62], [0.95, 1.0], [0.7, 1.3]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 40), p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k), a = Math.atan2(z, x), lobe = Math.pow(Math.abs(Math.cos(a * 4)), 0.6);
    const f = 0.62 + 0.38 * lobe;
    p.setXYZ(k, x * f, y * (0.75 + 0.35 * lobe), z * f);
  }
  g.computeVertexNormals();
  return g;
}
function vineGeometry(seed) {
  const r = rng(seed), pts = [];
  for (let i = 0; i <= 8; i++) { const s = i / 8; pts.push(new THREE.Vector3(Math.sin(s * 5 + seed) * 0.8 * s + r.range(-0.3, 0.3), -30 * s, Math.cos(s * 4 + seed) * 0.8 * s)); }
  return organicTube(pts, { segments: 20, radial: 5, radius: (s) => 0.5 - 0.25 * s + 0.15 * Math.sin(s * 40), bulge: 0.3, seed });
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'flooded-canopy',
  name: 'The Flooded Canopy',
  tagline: 'Sail under buttress roots through a drowned jungle, where sun shafts stir the pollen.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x3d6e58, mid: 0x7fa56a, horizon: 0xc9c27a, sunColor: 0xffd38a, sunSize: 1.2, glow: 0.6, glowPower: 18, halo: 0.25,
      clouds: { lit: 0xf4e6b0, dark: 0x6d8a5c, amount: 0.35, scale: 0.7, speed: 0.004, top: 0.45 } },
    fog: { color: 0x8fa86a, density: 0.0028, height: 80, sunGlow: 0x5a4a20 },
    sun: { dir: SUN.toArray(), color: 0xffd38a, intensity: 1.15 },
    hemi: { sky: 0x7fb38a, ground: 0x2a3a1a, intensity: 1.0 },
    exposure: 1.1,
    bloom: { strength: 0.45, threshold: 0.7, radius: 0.6 },
    shafts: { color: 0xffd890, gain: 0.8 },
  },
  waterUniforms: {
    deep: 0x0f3a2e, shallow: 0x2d8a72, foam: 0xd8f0c8,
    reflectivity: 1, fresnelPower: 4, r0: 0.04, clarity: 0.35, chop: 0.12, mirror: 0.55, specPower: 600,
    waveHeight: 0.15, foamAmount: 0.2, dapple: 0.7,
    glow: { a: 0x9dffb0, b: 0x3affc8, caustics: 0.5 },
  },
  particles: { count: 1400, color: 0xffe08a, color2: 0xb8ff9a, size: 0.14, shape: 'dot', box: [110, 26, 110], y: [0.5, 28], rise: 0.05, brightness: 1.5 },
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
    for (const b of BEAMS) {
      const dx = wrapD(x - b.x, T), dz = wrapD(z - b.z, T), d2 = dx * dx + dz * dz;
      if (d2 > 110 * 110) continue;
      const g = Math.exp(-d2 / (2 * 38 * 38)) * (0.55 + 0.45 * Math.sin(t * 0.6 + b.ph));
      speed += 0.6 * g; up += 1.3 * g; turb += 0.12 * g;
    }
    const len = Math.hypot(vx, vz) || 1;
    return { speed: Math.max(0.15, speed * clamp(len, 0.55, 1.4)), direction: Math.atan2(vz, vx), turbulence: Math.min(1, turb), updraft: up, drag: 0 };
  },
  distanceToShore: (x, z) => nearestTrunk(x, z) - 4,

  buildScene(group, kit) {
    const r = rng(7);
    const bark = kit.fx({ name: 'canopy.bark', features: ['BARK', 'MOSS'], color: 0x5c4a36, color2: 0x4f8a34, emissive2: 0x1fae6a, params2: [6, 42, 1, 0], rim: 0x1a3020, rimPow: 4, spec: 0.06 });
    const vineMat = kit.fx({ name: 'canopy.vines', features: ['GLOW', 'SWAY', 'PULSE'], color: 0x6dffb4, emissive: 0x1c8f5a, sway: [1.4, 0.55, -30], params2: [0, 1, 1.1, 0.05], additive: true, transparent: true, depthWrite: false, alpha: 0.85 });
    const leafMat = kit.fx({ name: 'canopy.leaves', features: ['LEAF', 'SWAY'], color: 0xffffff, color2: 0xf2d264, emissive: 0x000000, params: [5, 1, 0, 1], sway: [0.7, 0.45, 12], rim: 0x3a5a10, rimPow: 2, spec: 0.05, side: THREE.DoubleSide });
    const padMat = kit.fx({ name: 'canopy.pads', features: ['GRAD', 'RADIAL', 'SPECKLE'], color: 0x1f5a22, color2: 0x9cb83a, params: [1, 1, 0.0, 0.14], params2: [14, 0, 0, 0], rim: 0x6a8a20, rimPow: 3, spec: 0.35, side: THREE.DoubleSide });
    const bloomMat = kit.fx({ name: 'canopy.blooms', features: ['GRAD', 'PULSE'], color: 0xfff4f8, color2: 0xff7ab8, emissive: 0xff5aa0, params: [1, 1, 0.2, 1.3], params2: [0, 1, 1.4, 0.6], rim: 0xffd0e8, rimPow: 2, side: THREE.DoubleSide });
    const beamMat = kit.fx({ name: 'canopy.shafts', features: ['BEAM'], color: 0xffe2a0, params: [0.42, 1, 0, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });

    // trees: one merged mesh each (CPU-wrapped round the boat as a unit)
    const tips = [], vines = [];
    for (const t of TREES) {
      const { parts, tips: tp, vines: vn } = buildTree(t);
      const geo = mergeGeoms(parts); for (const g of parts) g.dispose();   // one draw call per tree
      const m = kit.mesh(geo, bark, 'canopy.tree'); m.position.set(t.x, 0, t.z); group.add(m);
      for (const p of tp) tips.push({ ...p, x: p.x + t.x, z: p.z + t.z });
      for (const v of vn) vines.push({ ...v, x: v.x + t.x, z: v.z + t.z });
    }
    for (const a of ARCHES) {
      const m = kit.mesh(archGeometry({ span: a.span, height: a.h, thickness: 3.6, seed: a.seed, radial: 9, segments: 44 }), bark, 'canopy.arch');
      m.position.set(a.x, 0, a.z); m.rotation.y = a.ry; group.add(m);
    }

    // leaf ceiling
    const leafGeo = cardCluster({ n: 16, radius: 24, size: 15, seed: 11, flat: 0.35 });
    const leaves = kit.instanced(leafGeo, leafMat, kit.n(tips.length), 'canopy.leaves');
    const leafCols = [0x2f8a3e, 0x3aa58a, 0x58a832, 0xc9b24a, 0x1f6e4a].map((c) => new THREE.Color(c));
    for (let i = 0; i < leaves.count; i++) {
      const p = tips[i];
      setInst(leaves, i, p.x, p.y, p.z, r() * TAU, p.s * r.range(0.8, 1.35), r.range(-0.15, 0.15), r.range(-0.15, 0.15), p.s * r.range(0.7, 1.1));
      leaves.setColorAt(i, r.pick(leafCols));
    }
    group.add(leaves);

    // glowing lichen vines hanging from the branches (anchored at the top, free end swaying)
    const vineGeo = vineGeometry(3), hang = vines.filter((_, i) => i % 2 === 0);
    const vineInst = kit.instanced(vineGeo, vineMat, kit.n(hang.length), 'canopy.vines');
    for (let i = 0; i < vineInst.count; i++) {
      const v = hang[i], len = Math.min(r.range(14, 46), v.y - 14);
      setInst(vineInst, i, v.x, v.y, v.z, r() * TAU, r.range(0.7, 1.2), 0, 0, Math.max(0.2, len / 30));
    }
    group.add(vineInst);

    // lily pads round the tree bases and in loose rafts on the open water, a glowing bloom on some
    const pads = [];
    for (const t of TREES) for (let i = 0; i < 26; i++) { const a = r() * TAU, d = r.range(t.R + 6, 75); pads.push([t.x + Math.cos(a) * d, t.z + Math.sin(a) * d]); }
    for (let c = 0; c < 14; c++) {
      const cx = r.range(-T / 2, T / 2), cz = r.range(-T / 2, T / 2);
      if (Math.hypot(wrapD(cx - SPAWN.x, T), wrapD(cz - SPAWN.z, T)) < 40) continue;
      for (let i = 0; i < 14; i++) pads.push([cx + r.range(-35, 35), cz + r.range(-35, 35)]);
    }
    const padInst = kit.instanced(lilyPadGeometry(), padMat, kit.n(pads.length), 'canopy.pads');
    const padCols = [0xffffff, 0xd8f0c0, 0xf0e0a0, 0xc0e8d0].map((c) => new THREE.Color(c));
    const blooms = [];
    for (let i = 0; i < padInst.count; i++) {
      const [x, z] = pads[i], s = r.range(1.2, 3.6);
      setInst(padInst, i, x, 0.1, z, r() * TAU, s);
      padInst.setColorAt(i, r.pick(padCols));
      if (r() < 0.16) blooms.push([x + r.range(-0.4, 0.4) * s, z + r.range(-0.4, 0.4) * s, r.range(0.7, 1.3)]);
    }
    group.add(padInst);
    const bloomInst = kit.instanced(bloomGeometry(), bloomMat, Math.max(1, blooms.length), 'canopy.blooms');
    const bloomCols = [0xffffff, 0xffe0f0, 0xfff0c0, 0xe8d0ff].map((c) => new THREE.Color(c));
    for (let i = 0; i < bloomInst.count; i++) { const b = blooms[i] || [0, -999, 0.01]; setInst(bloomInst, i, b[0], 0.12, b[1], r() * TAU, b[2]); bloomInst.setColorAt(i, r.pick(bloomCols)); }
    group.add(bloomInst);

    // sun shafts: open cones leaning toward the sun, from the water up into the leaves
    const beamGeo = new THREE.CylinderGeometry(1, 1.5, 1, 14, 1, true); beamGeo.translate(0, 0.5, 0);
    const beams = kit.instanced(beamGeo, beamMat, kit.n(BEAMS.length), 'canopy.shafts');
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
    for (let i = 0; i < beams.count; i++) {
      const b = BEAMS[i];
      dir.copy(SUN).add(new THREE.Vector3(r.range(-0.06, 0.06), 0, r.range(-0.06, 0.06))).normalize();
      q.setFromUnitVectors(Y, dir);
      m4.compose(new THREE.Vector3(b.x, -1, b.z), q, new THREE.Vector3(b.r, 150 / dir.y, b.r));
      beams.setMatrixAt(i, m4);
    }
    beams.renderOrder = 5;
    group.add(beams);

    return { update() {}, dispose() {} };
  },
};
