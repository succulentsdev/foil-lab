// setpieces.js — what the Dreaming River's raft weaves through, per reach: obstacles close on the outside of the bends
// (sea stacks, hoodoos, crystal spires, drowned towers, root trunks, ice pillars, basalt columns, floating islands),
// arches spanning the river, one colossal landmark that the path bends toward (a visual magnet), and the portal that
// frames the way in (two sea stacks, a crystal arch, a broken overpass, a root arch, a torii gate, an ice arch, a basalt
// gate, a lava arch, a ring of gold, a ring of light). Built in absolute coordinates along the reach's own path (it bends
// differently every loop), at the reach's water level; runtime.js moves the group by −(the raft's height).
import * as THREE from 'three';
import * as V from './voyage.js';
import { rng, jaggedColumn, facetedPrism, TAU, NOISE_GLSL, FOG_GLSL, mergeGeoms } from './core.js';
import { buildWaterworks } from './waterworks.js';
import { createCraggySpireGeometry, createNaturalArchGeometry, createFloatingIslandGeometry, createTabularIcebergGeometry, createFissureRingGeometry, CORRIDOR_CLEARANCE } from './organicGeometry.js';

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
  // surface character per biome: thin-film iridescence on the salt crystals and coral, ice on the bergs (rim = backlit
  // edge glow), glowing veins / magma cracks through the trench and caldera basalt; rock stays matte (0.82–0.95)
  const feats = S.kind === 'crystal' ? ['ICE', 'IRID'] : S.kind === 'ice' ? ['ICE'] : S.kind === 'coral' ? ['IRID'] : S.kind === 'basalt' ? ['VEINS'] : [];
  const rock = fxMaterial(Uk, { name: `sp.rock.${id}`, color: S.rock, color2: S.rock2, rim: S.glow, rimPow: 4, features: feats, emissive: S.kind === 'basalt' ? S.glow : undefined, ultra: { rough: [0.82, 0.95] } });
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
      case 'ice': return createTabularIcebergGeometry(r * 5, Math.min(h * 0.28, 26), r * 3.4, seed | 0);   // broad, flat-topped glacial slabs
      case 'basalt': return createCraggySpireGeometry(r * 1.3, h, seed | 0, { tiers: 3 + ((seed | 0) % 2) });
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
    const reach = S.kind === 'ice' ? r * 3.1 : r;   // (an iceberg's footprint is wide, and it turns)
    const d = side * (reach + Math.max(CORRIDOR_CLEARANCE, R.range(S.clear[0], S.clear[1])));   // the raft is ~5 m wide: close enough to feel, never in your face
    const [px, pz] = sideways(F, d);
    if (S.kind === 'island') {   // floating islands: an inverted cone with a cap, hanging over the water beside the path
      add(createFloatingIslandGeometry(r * 2.4, r * 3.4, (k * 100 + x) | 0), rock, px, F.y + R.range(16, 42), pz, R() * TAU);
      continue;
    }
    add(column(h, r, k * 100 + x, R.range(-0.12, 0.12)), rock, px, F.y - 2, pz, R() * TAU);
    if (S.kind === 'basalt' && id === 'volcanic-caldera') add(createFissureRingGeometry(r * 1.45, (x * 7) | 0), glow, px, F.y + 0.3, pz);   // magma at the foot
    if (R() < 0.35 && S.kind !== 'ice' && S.kind !== 'basalt') {   // a glowing accent: ring or crown
      const ring = new THREE.TorusGeometry(r * 1.25, 0.5, 6, 20); ring.rotateX(Math.PI / 2);
      add(ring, glow, px, F.y + h * R.range(0.3, 0.8), pz);
    }
    if (hi && R() < 0.3) {   // a smaller partner on the other side: a gate to thread
      const [qx, qz] = sideways(F, -side * (reach * 0.7 + Math.max(CORRIDOR_CLEARANCE + 4, R.range(22, 34))));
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
    const wide = id === 'bioluminescent-trench' ? 1.6 : 1;   // the trench's arches stand well back from the raft
    add(createNaturalArchGeometry(rad * 2.2 * wide, rad * 1.05 * wide, tube * 1.1, (k * 31 + i) | 0), rock, F.x, F.y - 2, F.z, ry);
  }

  // ---- the landmark the path bends toward (one per biome, its own shape) ----
  {
    const far = S.landmark === 'lotus' || S.landmark === 'island' ? 1.6 : 1;
    const EXT = { spire: 110, cluster: 40, megatower: 30, tree: 70, knot: 50, arch2: 80, lotus: 60, island: 100 };   // each landmark's half-footprint (m)
    const F = frame(x0 + V.REACH * R.range(0.55, 0.72)), d = F.bend * (R.range(85, 125) * far + (EXT[S.landmark] || 0) * 0.6 + CORRIDOR_CLEARANCE), [px, pz] = sideways(F, d), y = F.y;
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
      case 'spire': { add(createTabularIcebergGeometry(170, 62, 110, k | 0), rock, px, y, pz, R() * TAU); add(createTabularIcebergGeometry(90, 38, 70, (k + 5) | 0), rock, px + F.nx * 90, y, pz + F.nz * 90, R() * TAU); break; }   // an ice shelf
      case 'ribs': {   // dark basalt sea-arches, wide and high, standing well back from the raft (no tunnel in your face)
        for (let a = 0; a < 3; a++) { const Fi = frame(x0 + V.REACH * (0.38 + a * 0.12)); add(createNaturalArchGeometry(96 + a * 10, 58 + a * 6, 7, (k * 9 + a) | 0), rock, Fi.x, Fi.y - 3, Fi.z, Math.atan2(-Fi.nz, Fi.nx)); }
        break; }
      case 'volcano': {   // a jagged caldera rim: craggy multi-tier peaks round a glowing crater
        const vx = px + F.nx * F.bend * 120, vz = pz + F.nz * F.bend * 120;
        add(createCraggySpireGeometry(150, 210, k | 0, { tiers: 4, sides: 12 }), rock, vx, y - 6, vz);
        for (let a = 0; a < 5; a++) { const an = a / 5 * TAU; add(createCraggySpireGeometry(34, R.range(60, 120), (k * 7 + a) | 0), rock, vx + Math.cos(an) * 150, y - 4, vz + Math.sin(an) * 150); }
        add(createFissureRingGeometry(64, k | 0), glow, vx, y + 208, vz); break; }
      case 'island': { add(createFloatingIslandGeometry(95, 160, k | 0), rock, px, y + 236, pz);
        const fall = new THREE.PlaneGeometry(14, 230, 1, 6); fall.translate(0, -115 + 236, 0); add(fall, glow, px + 60, y, pz, R() * TAU); break; }
      default: add(column(240, 22, k * 7 + 3), rock, px, y - 4, pz, R() * TAU); halo(50, y + 200);
    }
  }

  // ---- the portal at the way in ----
  {
    const F = frame(x0 + 6), ry = Math.atan2(-F.nz, F.nx), y = F.y;
    const pair = (h, r, d, mat = pRock) => { for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * d); add(column(h, r, k * 13 + s), mat, px, y - 3, pz, R() * TAU); } };
    const arch = (rad, tube, mat, sink = 3) => add(createNaturalArchGeometry(rad * 2, rad, tube, (k * 17 + rad) | 0), mat, F.x, y - sink, F.z, ry);
    switch (S.portal) {
      case 'stacks': pair(170, 14, 34); break;
      case 'crystalarch': arch(32, 3.4, pRock); break;
      case 'overpass': for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * 26); add(new THREE.BoxGeometry(6, 30, 6), pRock, px, y + 13, pz, ry); }
        { const [dx, dz] = sideways(F, -14); add(new THREE.BoxGeometry(30, 3.5, 12), pRock, dx, y + 28, dz, ry + 0.06); } break;
      case 'rootarch': arch(28, 5, pRock); break;
      case 'torii': {
        for (const s of [-1, 1]) { const [px, pz] = sideways(F, s * 17); add(new THREE.CylinderGeometry(1.6, 1.9, 32, 14), pRock, px, y + 14, pz); }
        const across = Math.atan2(F.nx, F.nz);   // a z-long beam laid across the river
        add(new THREE.BoxGeometry(5, 2.6, 50), pRock, F.x, y + 31, F.z, across);
        add(new THREE.BoxGeometry(3.6, 1.6, 42), pRock, F.x, y + 25.5, F.z, across);
        break;
      }
      case 'icearch': arch(28, 6, pRock); break;
      case 'basaltgate': pair(120, 9, 30); break;
      case 'lavaarch': arch(32, 6, pRock); add(createFissureRingGeometry(10, k | 0), pGlow, F.x + F.nx * 34, y + 0.3, F.z + F.nz * 34); add(createFissureRingGeometry(10, (k + 1) | 0), pGlow, F.x - F.nx * 34, y + 0.3, F.z - F.nz * 34); break;
      case 'goldring': { const r = add(new THREE.TorusGeometry(26, 1.8, 10, 64), pGlow, F.x, y + 22, F.z, ry); r.rotation.z = 0; } break;
      default: arch(30, 4, pRock);   // (Coral) a sculpted coral arch
    }
  }

  // ---- Cloud Sea: two layered, scrolling billow planes over the cloud surface (it reads as a deep sea of cloud) ----
  if (id === 'cloud-sea') {
    const mid = frame(x0 + V.REACH / 2);
    for (const [dy, sc, sp, al] of [[1.6, 0.012, 0.6, 0.55], [4.2, 0.007, 0.35, 0.4]]) {
      const pg = new THREE.PlaneGeometry(V.REACH + 120, 560, 1, 1); pg.rotateX(-Math.PI / 2); res.push(pg);
      const pm = new THREE.ShaderMaterial({ name: 'sp.billow', transparent: true, depthWrite: false,
        uniforms: { uTime: U.uTime, uCol: { value: new THREE.Color(water.foam ?? 0xfff4e6) }, uSc: { value: sc }, uSp: { value: sp }, uAl: { value: al },
          uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight, uSunDir: U.uSunDir },
        vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
        fragmentShader: `uniform float uTime; uniform vec3 uCol; uniform float uSc; uniform float uSp; uniform float uAl; uniform vec3 uSunDir;
${FOG_GLSL}
${NOISE_GLSL}
varying vec3 vW;
void main(){ vec2 q = vW.xz * uSc + vec2(-uTime * uSp * 0.05, uTime * 0.01);
  float b = fbm2g(q) * 0.65 + fbm2g(q * 2.3 + 4.1) * 0.35, a = smoothstep(0.42, 0.78, b) * uAl * (1.0 - smoothstep(180.0, 280.0, length(vW.xz - cameraPosition.xz)) * 0.3);
  if (a < 0.01) discard; gl_FragColor = vec4(applyFog(uCol * (0.85 + 0.3 * b), vW, cameraPosition, uSunDir), a);
  #include <colorspace_fragment>
}` });
      res.push(pm); const m = new THREE.Mesh(pg, pm); m.position.set(mid.x, mid.y + dy, mid.z); m.frustumCulled = false; m.renderOrder = 1; g.add(m);
    }
  }

  // ---- the elevation feature on the way in: sheets, walls and spray ----
  const ww = buildWaterworks(k, { U, quality, FAR_LAYER, tint: water.shallow ?? 0x9fd8e8, foam: water.foam ?? 0xf4fbff });
  if (ww) { g.add(ww.group); res.push(ww); }
  // merge every fx prop that shares a material into one mesh (a reach: ~40 meshes → ~5 draw calls). The merged mesh
  // sits at the reach's water level so the seam taper sinks props toward their own water line.
  {
    const L = V.level(k), byMat = new Map();
    for (const m of [...g.children]) if (m.isMesh && m.material && m.material.uniforms && m.material.uniforms.uSeam) { if (!byMat.has(m.material)) byMat.set(m.material, []); byMat.get(m.material).push(m); }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      const parts = list.map((m) => { m.updateMatrix(); const gg = m.geometry.clone(); gg.applyMatrix4(m.matrix); gg.translate(0, -L, 0); if (!gg.attributes.normal) gg.computeVertexNormals(); return gg; });
      const merged = mergeGeoms(parts); merged.name = `sp.merged.${mat.name}`; res.push(merged);
      for (const pp of parts) pp.dispose();
      for (const m of list) g.remove(m);
      const mm = new THREE.Mesh(merged, mat); mm.position.y = L; mm.frustumCulled = false; g.add(mm);
    }
  }
  g.traverse((o) => { o.layers.enable(FAR_LAYER); if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  return { group: g, dispose() { for (const r of res) r.dispose(); } };
}
