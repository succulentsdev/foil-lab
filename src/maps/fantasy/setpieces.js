// setpieces.js — what the Dreaming River's raft weaves through, per reach: obstacles close on the outside of the bends
// (sea stacks, hoodoos, crystal spires, drowned towers, root trunks, ice pillars, basalt columns, floating islands),
// arches spanning the river, one colossal landmark that the path bends toward (a visual magnet), and the portal that
// frames the way in (two sea stacks, a crystal arch, a broken overpass, a root arch, a torii gate, an ice arch, a basalt
// gate, a lava arch, a ring of gold, a ring of light). Built in absolute coordinates along the reach's own path (it bends
// differently every loop), at the reach's water level; runtime.js moves the group by −(the raft's height).
import * as THREE from 'three';
import * as V from './voyage.js';
import { rng, jaggedColumn, facetedPrism, TAU } from './core.js';
import { buildWaterworks } from './waterworks.js';

// per biome: rock colours, glow accent, obstacle kind, portal kind, how big things get
const STYLE = {
  'astral-coral-reverie': { rock: 0x6a2f5e, rock2: 0xff8fcf, glow: 0xff6fd8, kind: 'coral', portal: 'lightring' , h: [18, 50], rs: 0.8, clear: [18, 34], landmark: 'knot' },
  'chromatic-mirage': { rock: 0xb8562e, rock2: 0xf4b070, glow: 0x8af0ff, kind: 'hoodoo', portal: 'stacks' , h: [40, 120], rs: 1, clear: [14, 28], landmark: 'arch2' },
  'prismatic-salt-flats': { rock: 0xdfe8ff, rock2: 0xa8c0ff, glow: 0xe8f4ff, kind: 'crystal', portal: 'crystalarch' , h: [25, 90], rs: 1, clear: [16, 32], landmark: 'cluster' },
  'sunken-megacity': { rock: 0x27313c, rock2: 0x6a7a8a, glow: 0xffc070, kind: 'tower', portal: 'overpass' , h: [60, 160], rs: 1, clear: [12, 24], landmark: 'megatower' },
  'flooded-canopy': { rock: 0x3a281a, rock2: 0x587a36, glow: 0xc8ff90, kind: 'trunk', portal: 'rootarch' , h: [40, 110], rs: 1, clear: [12, 24], landmark: 'tree' },
  'clockwork-lotus': { rock: 0x3e3238, rock2: 0xd8a060, glow: 0xffd080, kind: 'stone', portal: 'torii' , h: [20, 60], rs: 1, clear: [18, 34], landmark: 'lotus' },
  'antarctic-labyrinth': { rock: 0xcfe6f5, rock2: 0x7fb0d0, glow: 0x9fe0ff, kind: 'ice', portal: 'icearch' , h: [30, 100], rs: 1, clear: [12, 24], landmark: 'spire' },
  'bioluminescent-trench': { rock: 0x0f1317, rock2: 0x1e2e36, glow: 0x37e6ff, kind: 'basalt', portal: 'basaltgate' , h: [40, 130], rs: 1, clear: [12, 24], landmark: 'ribs' },
  'volcanic-caldera': { rock: 0x1a1210, rock2: 0x3a2018, glow: 0xff6020, kind: 'basalt', portal: 'lavaarch' , h: [30, 110], rs: 1, clear: [14, 28], landmark: 'volcano' },
  'cloud-sea': { rock: 0xd8c8b0, rock2: 0x86a06a, glow: 0xffe0a0, kind: 'island', portal: 'goldring' , h: [20, 60], rs: 1, clear: [16, 32], landmark: 'island' },
};

// path frame at x: centre (x, z), unit flow direction (tx, tz), unit left normal (nx, nz), water height y, bend sign
function frame(x) {
  const z = V.riverZ(x), m = V.riverSlope(x), l = Math.hypot(1, m), tx = 1 / l, tz = m / l;
  return { x, z, tx, tz, nx: -tz, nz: tx, y: V.pathY(x), bend: Math.sign(V.riverCurv(x)) || 1 };
}

export function buildSetpieces(k, { U, fxMaterial, quality = 'high', FAR_LAYER = 1, water = {} }) {
  const id = V.idOf(k), S = STYLE[id], R = rng(4242 + k * 977), hi = quality !== 'low';
  const g = new THREE.Group(); g.name = `voyage.setpieces.${k}.${id}`;
  const res = [];
  // fx materials: no wrap, no parting; the reach's seam (props sink at the reach's ends) except for the portal
  const Uk = { ...U, uWrapT: { value: 0 }, uRivO: { value: new THREE.Vector2(0, 0) } };
  const Up = { ...Uk, uSeam: { value: new THREE.Vector4(0, 0, 1, 0) } };
  const ice = S.kind === 'ice' || S.kind === 'crystal';
  const rock = fxMaterial(Uk, { name: `sp.rock.${id}`, color: S.rock, color2: S.rock2, rim: S.glow, rimPow: 4, features: ice ? ['ICE'] : [], ultra: { rough: [0.8, 0.95] } });
  const glow = fxMaterial(Uk, { name: `sp.glow.${id}`, color: S.glow, emissive: S.glow, emissive2: S.glow, rim: S.glow });
  const pRock = fxMaterial(Up, { name: `sp.portal.${id}`, color: S.rock, color2: S.rock2, rim: S.glow, rimPow: 3, features: ice ? ['ICE'] : [] });
  const pGlow = fxMaterial(Up, { name: `sp.portalglow.${id}`, color: S.glow, emissive: S.glow, emissive2: S.glow, rim: S.glow });
  if (id === 'clockwork-lotus') { pRock.uniforms.uColor.value.set(0xc8331f); pRock.uniforms.uColor2.value.set(0xe8502a); }
  res.push(rock, glow, pRock, pGlow);
  const add = (geo, mat, x, y, z, ry = 0) => { res.push(geo); const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m; };
  const column = (h, r, seed, lean = 0) => {
    switch (S.kind) {
      case 'crystal': return facetedPrism({ height: h, radius: r, sides: 6, tip: 0.05, skew: lean });
      case 'tower': { const b = new THREE.BoxGeometry(r * 1.6, h, r * 1.6, 1, 6, 1); b.translate(0, h / 2, 0); return b; }   // slim, flat-topped
      case 'ice': return facetedPrism({ height: h, radius: r, sides: 7, chamfer: 0.3, tip: 0.6, topBevel: 0.2 });
      case 'basalt': return facetedPrism({ height: h, radius: r, sides: 6, chamfer: 0.08, tip: 0.92 });
      case 'trunk': return jaggedColumn({ height: h, radius: r, top: 0.55, sides: 10, rings: 12, jag: 0.12, seed, lean });
      case 'coral': return jaggedColumn({ height: h, radius: r * 0.65, top: 1.15, sides: 9, rings: 10, jag: 0.35, seed, lean });
      default: return jaggedColumn({ height: h, radius: r, top: 0.45, sides: 9, rings: 14, jag: 0.28, seed, lean });
    }
  };
  const x0 = k * V.REACH, x1 = (k + 1) * V.REACH;
  const sideways = (F, d) => [F.x + F.nx * d, F.z + F.nz * d];

  // ---- obstacles: close on the outside of each bend, so the path visibly weaves between them ----
  let side = 1;
  for (let x = x0 + 70 + R() * 20; x < x1 - 60; x += hi ? R.range(22, 36) : R.range(34, 50)) {   // (the first 70 m stay open: room to arrive)
    const F = frame(x); side = R() < 0.75 ? -F.bend : -side;
    const h = R.range(S.h[0], S.h[1]) * (R() < 0.15 ? 1.8 : 1), r = R.range(3.5, 8) * S.rs * (S.kind === 'tower' ? 1.6 : 1);
    const d = side * (r + R.range(S.clear[0], S.clear[1]));   // the raft is ~5 m wide: close enough to feel, never in your face
    const [px, pz] = sideways(F, d);
    if (S.kind === 'island') {   // floating islands: an inverted cone with a cap, hanging over the water beside the path
      const geo = new THREE.ConeGeometry(r * 2.2, r * 3.2, 9, 3); geo.rotateX(Math.PI);
      add(geo, rock, px, F.y + R.range(14, 40), pz, R() * TAU);
      const cap = new THREE.CylinderGeometry(r * 2.3, r * 2.2, 2.2, 9); add(cap, glow, px, F.y + 0 + (g.children[g.children.length - 1].position.y - F.y) + r * 1.6 + 1, pz);
      continue;
    }
    add(column(h, r, k * 100 + x, R.range(-0.12, 0.12)), rock, px, F.y - 2, pz, R() * TAU);
    if (R() < 0.35) {   // a glowing accent: ring or crown
      const ring = new THREE.TorusGeometry(r * 1.25, 0.5, 6, 20); ring.rotateX(Math.PI / 2);
      add(ring, glow, px, F.y + h * R.range(0.3, 0.8), pz);
    }
    if (hi && R() < 0.3) {   // a smaller partner on the other side: a gate to thread
      const [qx, qz] = sideways(F, -side * R.range(22, 34));
      add(column(h * 0.6, r * 0.7, k * 100 + x + 1), rock, qx, F.y - 2, qz, R() * TAU);
    }
  }

  // ---- arches spanning the river ----
  const nArch = hi ? 2 : 1;
  for (let i = 0; i < nArch; i++) {
    const F = frame(x0 + V.REACH * (0.3 + 0.4 * i) + R.range(-30, 30)), rad = R.range(24, 34), tube = R.range(3.5, 6);
    const ry = Math.atan2(-F.nz, F.nx);
    if (S.kind === 'tower') {   // a broken overpass: a deck on two piers, with a gap
      for (const s of [-1, 1]) {
        const [px, pz] = sideways(F, s * 30); add(new THREE.BoxGeometry(5, 26, 5), rock, px, F.y + 11, pz, ry);
        const deck = new THREE.BoxGeometry(26, 3.2, 10); const [dx, dz] = sideways(F, s * 21); add(deck, rock, dx, F.y + 24, dz, ry);
      }
      continue;
    }
    const geo = new THREE.TorusGeometry(rad, tube, 10, 40, Math.PI);
    add(geo, rock, F.x, F.y - 3, F.z, ry);
    if (R() < 0.6) { const gl = new THREE.TorusGeometry(rad - tube * 0.9, 0.45, 6, 40, Math.PI); add(gl, glow, F.x, F.y - 3, F.z, ry); }
  }

  // ---- the landmark the path bends toward (one per biome, its own shape) ----
  {
    const far = S.landmark === 'lotus' || S.landmark === 'island' ? 1.6 : 1;
    const F = frame(x0 + V.REACH * R.range(0.55, 0.72)), d = F.bend * R.range(85, 125) * far, [px, pz] = sideways(F, d), y = F.y;
    const halo = (r, hy, tilt = 0.25) => { const h = new THREE.TorusGeometry(r, 1.6, 8, 48); h.rotateX(Math.PI / 2 - tilt); add(h, glow, px, hy, pz); };
    switch (S.landmark) {
      case 'knot': { const kn = new THREE.TorusKnotGeometry(34, 7, 160, 14, 2, 5); kn.scale(1, 2.2, 1); add(kn, rock, px, y + 90, pz); halo(60, y + 175); break; }   // a spiralling coral knot
      case 'arch2': { const a1 = new THREE.TorusGeometry(70, 12, 12, 48, Math.PI); add(a1, rock, px, y - 6, pz, R() * TAU); const a2 = new THREE.TorusGeometry(48, 8, 12, 48, Math.PI); add(a2, rock, px, y - 6, pz, R() * TAU); halo(30, y + 90); break; }
      case 'cluster': for (let i = 0; i < 6; i++) { const c = facetedPrism({ height: R.range(90, 240), radius: R.range(9, 18), sides: 6, tip: 0.05 }); const m = add(c, i % 2 ? rock : glow, px + R.range(-28, 28), y - 4, pz + R.range(-28, 28)); m.rotation.set(R.range(-0.25, 0.25), R() * TAU, R.range(-0.25, 0.25)); } break;
      case 'megatower': { const b = new THREE.BoxGeometry(36, 320, 36, 1, 12, 1); b.translate(0, 160, 0); add(b, rock, px, y - 4, pz, R() * TAU);
        const sp = new THREE.CylinderGeometry(0.8, 2.4, 70, 6); add(sp, glow, px, y + 350, pz); halo(46, y + 250, 0); halo(38, y + 200, 0); break; }
      case 'tree': { add(jaggedColumn({ height: 220, radius: 22, top: 0.45, sides: 12, rings: 16, jag: 0.15, seed: k }), rock, px, y - 4, pz);
        for (let i = 0; i < 5; i++) { const b = new THREE.IcosahedronGeometry(R.range(45, 70), 1); add(b, glow, px + R.range(-50, 50), y + R.range(190, 250), pz + R.range(-50, 50)); } break; }
      case 'lotus': { const ly = y + 120;   // a colossal lotus floating over the basin
        for (let i = 0; i < 14; i++) { const pg = new THREE.SphereGeometry(1, 16, 10); pg.scale(10, 3, 36); pg.translate(0, 0, 34); const m = add(pg, i % 2 ? rock : glow, px, ly, pz, (i / 14) * TAU); m.rotation.x = -0.95 - (i % 2) * 0.3; m.rotation.order = 'YXZ'; }
        add(new THREE.SphereGeometry(16, 20, 14), glow, px, ly + 6, pz); halo(80, ly - 6, 0); break; }
      case 'spire': { add(facetedPrism({ height: 300, radius: 26, sides: 7, chamfer: 0.3, tip: 0.05 }), rock, px, y - 4, pz); halo(40, y + 220); break; }
      case 'ribs': {   // a leviathan's ribcage the river runs through
        const Fr = frame(x0 + V.REACH * 0.45), ry = Math.atan2(-Fr.nz, Fr.nx);
        for (let i = 0; i < 7; i++) { const Fi = frame(Fr.x + i * 16), rg = new THREE.TorusGeometry(34 - Math.abs(i - 3) * 2.5, 2.6, 8, 40, Math.PI); add(rg, i % 3 === 1 ? glow : rock, Fi.x, Fi.y - 4, Fi.z, Math.atan2(-Fi.nz, Fi.nx)); }
        const sp = new THREE.CylinderGeometry(3, 3, 7 * 16, 10); sp.rotateZ(Math.PI / 2); add(sp, rock, Fr.x + 48, Fr.y + 30, Fr.z, ry); break; }
      case 'volcano': { const c = new THREE.CylinderGeometry(40, 170, 230, 24, 6, false); c.translate(0, 115, 0); add(c, rock, px * 1 + F.nx * F.bend * 120, y - 6, pz + F.nz * F.bend * 120);
        const rim = new THREE.TorusGeometry(42, 4, 8, 40); rim.rotateX(Math.PI / 2); add(rim, glow, px + F.nx * F.bend * 120, y + 226, pz + F.nz * F.bend * 120); break; }
      case 'island': { const ig = new THREE.ConeGeometry(90, 150, 14, 5); ig.rotateX(Math.PI); add(ig, rock, px, y + 160, pz); add(new THREE.CylinderGeometry(92, 90, 8, 14), glow, px, y + 238, pz);
        const fall = new THREE.PlaneGeometry(14, 230, 1, 6); fall.translate(0, -115 + 236, 0); add(fall, glow, px + 60, y, pz, R() * TAU); break; }
      default: add(column(240, 22, k * 7 + 3), rock, px, y - 4, pz, R() * TAU); halo(50, y + 200);
    }
  }

  // ---- the portal at the way in ----
  {
    const F = frame(x0 + 6), ry = Math.atan2(-F.nz, F.nx), y = F.y;
    const pair = (h, r, d, mat = pRock) => { for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * d); add(column(h, r, k * 13 + s), mat, px, y - 3, pz, R() * TAU); } };
    const arch = (rad, tube, mat, sink = 3) => add(new THREE.TorusGeometry(rad, tube, 12, 48, Math.PI), mat, F.x, y - sink, F.z, ry);
    switch (S.portal) {
      case 'stacks': pair(170, 14, 34); break;
      case 'crystalarch': arch(30, 3.2, pRock); arch(27, 0.8, pGlow); break;
      case 'overpass': for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * 26); add(new THREE.BoxGeometry(6, 30, 6), pRock, px, y + 13, pz, ry); }
        { const [dx, dz] = sideways(F, -14); add(new THREE.BoxGeometry(30, 3.5, 12), pRock, dx, y + 28, dz, ry + 0.06); } break;
      case 'rootarch': arch(26, 5, pRock); arch(22, 0.6, pGlow, 2); break;
      case 'torii': {
        for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * 17); add(new THREE.CylinderGeometry(1.6, 1.9, 32, 14), pRock, px, y + 14, pz); }
        const across = Math.atan2(F.nx, F.nz);   // a z-long beam laid across the river
        add(new THREE.BoxGeometry(5, 2.6, 50), pRock, F.x, y + 31, F.z, across);
        add(new THREE.BoxGeometry(3.6, 1.6, 42), pRock, F.x, y + 25.5, F.z, across);
        break;
      }
      case 'icearch': arch(28, 6, pRock); break;
      case 'basaltgate': pair(120, 9, 22); for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * 22); for (let i = 1; i <= 3; i++) { const rg = new THREE.TorusGeometry(11, 0.6, 6, 24); rg.rotateX(Math.PI / 2); add(rg, pGlow, px, y + i * 26, pz); } } break;
      case 'lavaarch': arch(30, 5.5, pRock); arch(26, 0.9, pGlow, 2); break;
      case 'goldring': { const r = add(new THREE.TorusGeometry(26, 1.8, 10, 64), pGlow, F.x, y + 22, F.z, ry); r.rotation.z = 0; } break;
      default: add(new THREE.TorusGeometry(24, 1.2, 10, 64), pGlow, F.x, y + 20, F.z, ry);   // lightring
    }
  }

  // ---- the elevation feature on the way in: sheets, walls and spray ----
  const ww = buildWaterworks(k, { U, quality, FAR_LAYER, tint: water.shallow ?? 0x9fd8e8, foam: water.foam ?? 0xf4fbff });
  if (ww) { g.add(ww.group); res.push(ww); }
  g.traverse((o) => { o.layers.enable(FAR_LAYER); if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  return { group: g, dispose() { for (const r of res) r.dispose(); } };
}
