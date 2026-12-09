// extract_class_boats.mjs — bakes classBoats.js's nine models for Unity (phase 7a): per model one FLTB (fltb.mjs v2)
//   <assets>/Data/Baked/boat/class-<id>.bytes     meshes with extra {node} (their matrix is relative to that node), root JSON { nodes, tracks, tau }
//   <assets>/Tests/EditMode/Golden/ClassBake-<id>.txt     per-mesh hashes, plus the track table the Unity test replays
// Animated nodes are found by running the model's real update(S) over each driver (mainAngle, jibAngle, rudder, crew mode, crew side) and
// diffing every node's matrix; each mover gets a track: the node's matrix relative to its nearest animated ancestor at the driver's samples
// (A mainAngle, J jibAngle, R rudder: dense samples, nearest wins so the sail's z-scale flip stays a step; M crew mode 0/1/2; D crew side +1 / -1,
// blended by ClassBoatView with the model's smoothing time constant `tau`, measured from update). Meshes that never move hang off the nearest
// animated ancestor (or the root, node 0). Frame: +x bow, +y up, +z starboard (the web boat frame, as boat.js).
// Run from the repo root:  node --import ./unity/tools/stub/register-boat.mjs unity/tools/extract_class_boats.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import { writeFLTB } from './fltb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab');
const outDir = path.join(assets, 'Data', 'Baked', 'boat'), goldDir = path.join(assets, 'Tests', 'EditMode', 'Golden');
mkdirSync(outDir, { recursive: true }); mkdirSync(goldDir, { recursive: true });

const { createClassBoats } = await import(pathToFileURL(path.join(repo, 'classBoats.js')).href);
const cb = createClassBoats(new THREE.Group());

const range = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
const MODES = ['tramp', 'hike', 'trapeze'];
const DRIVERS = {   // name -> samples, setter
  A: { xs: range(-1.6, 1.6, 64), set: (S, v) => { S.sail.mainAngle = v; } },
  J: { xs: range(-1.6, 1.6, 64), set: (S, v) => { S.sail.jibAngle = v; } },
  R: { xs: range(-0.6, 0.6, 25), set: (S, v) => { S.rudder = v; } },
  M: { xs: [0, 1, 2], set: (S, v) => { S.crew.mode = MODES[v]; } },
  D: { xs: [1, -1], set: (S, v) => { S.crew.side = v; } },
};
const baseS = () => ({
  t: 1, dt: 10, rudder: 0, foil: 'J', ac: { flap: 0 },
  sail: { mainAngle: 0.3, jibAngle: 0.2, jibFurl: 1, mainLuff: 0, jibLuff: 0, mainLoad: 0.5, jibLoad: 0.5 },
  crew: { x: -0.4, side: 1, mode: 'tramp', lever: 0.6 }, wind: { awaLocal: 0.6, tws: 7, aws: 8 },
});
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const inv = (m) => new THREE.Matrix4().copy(m).invert();

const summary = [];
for (const [id, model] of Object.entries(cb.models)) {
  const group = model.group; group.visible = true;
  const nodes = []; group.traverse((o) => nodes.push(o));
  const settle = (S) => { for (let i = 0; i < 5; i++) model.update(S); group.updateMatrixWorld(true); };
  const snap = () => nodes.map((o) => o.matrixWorld.clone());
  const S0 = baseS(); settle(S0); const rest = snap(); const restLocal = nodes.map((o) => o.matrix.clone());

  // 1. which nodes move, and under which drivers
  const drivers = nodes.map(() => new Set());
  const samples = {};   // driver -> [snap per sample]
  for (const [dn, d] of Object.entries(DRIVERS)) {
    samples[dn] = d.xs.map((x) => { const S = baseS(); d.set(S, x); settle(S); const s = snap(); const loc = nodes.map((o) => o.matrix.clone()); settle(baseS()); s.loc = loc; return s; });
    samples[dn].forEach((s) => s.loc.forEach((m, i) => { if (!m.equals(restLocal[i]) && m.elements.some((v, k) => Math.abs(v - restLocal[i].elements[k]) > 1e-6)) drivers[i].add(dn); }));
  }
  const movers = nodes.map((o, i) => (drivers[i].size ? i : -1)).filter((i) => i >= 0);
  const multi = movers.filter((i) => drivers[i].size > 1);
  const isMover = new Set(movers);
  settle(baseS());

  // 2. anim tree: node 0 = the model group; movers; parent = nearest animated ancestor
  const animIndex = new Map([[group, 0]]); const anim = [group];
  for (const i of movers) if (nodes[i] !== group) { animIndex.set(nodes[i], anim.length); anim.push(nodes[i]); }
  const animAnc = (o) => { for (let p = o.parent; p; p = p.parent) if (animIndex.has(p)) return p; return group; };
  const restOf = (o) => rest[nodes.indexOf(o)];
  const treeNodes = anim.map((o, k) => {
    if (k === 0) return { name: o.name, parent: -1, rest: new THREE.Matrix4().identity().elements.map(r6) };
    const p = animAnc(o);
    return { name: o.name || o.type, parent: animIndex.get(p), rest: new THREE.Matrix4().multiplyMatrices(inv(restOf(p)), restOf(o)).elements.map(r6) };
  });

  // 3. tracks: relative matrices of the movers at each driver sample
  const tracks = [];
  for (const i of movers) {
    const o = nodes[i], k = animIndex.get(o), p = animAnc(o), pi = nodes.indexOf(p);
    for (const dn of drivers[i]) {
      const d = DRIVERS[dn];
      tracks.push({ node: k, driver: dn, xs: d.xs.map(r6), ms: samples[dn].map((s) => new THREE.Matrix4().multiplyMatrices(inv(s[pi]), s[i]).elements.map(r6)) });
    }
  }

  // 4. the crew side's smoothing constant (a node driven by D, one update of dt 0.4 from side +1 towards -1)
  let tau = 0;
  const dnode = movers.find((i) => drivers[i].has('D'));
  if (dnode !== undefined) {
    const e0 = samples.D[0].loc[dnode].elements, e1 = samples.D[1].loc[dnode].elements;
    let ke = 0; for (let q = 1; q < 16; q++) if (Math.abs(e1[q] - e0[q]) > Math.abs(e1[ke] - e0[ke])) ke = q;
    const S = baseS(); settle(S); const S2 = baseS(); S2.crew.side = -1; S2.dt = 0.4; model.update(S2); group.updateMatrixWorld(true);
    const k = (nodes[dnode].matrix.elements[ke] - e0[ke]) / (e1[ke] - e0[ke]);
    if (k > 1e-4 && k < 0.9999) tau = r6(-0.4 / Math.log(1 - k)); else throw new Error(id + ': cannot measure the side smoothing (k=' + k + ')');
    settle(baseS());
  }

  // 5. meshes: visible, matrix relative to their animated node (a moving mesh is its own node: identity)
  const out = new THREE.Group(); out.name = 'class-' + id;
  let kept = 0;
  group.traverse((o) => {
    if (!o.isMesh) return;
    let vis = true; for (let p = o; p && p !== group.parent; p = p.parent) if (!p.visible) vis = false;
    if (!vis) return;
    if (Array.isArray(o.material)) throw new Error('multi-material mesh ' + o.name);
    const node = animIndex.has(o) ? o : animAnc(o);
    const p = new THREE.Mesh(o.geometry, o.material);
    p.name = o.name; p.castShadow = o.castShadow; p.receiveShadow = o.receiveShadow; p.renderOrder = o.renderOrder; p.frustumCulled = o.frustumCulled;
    p.userData = { bakeExtra: { node: animIndex.get(node) } };
    p.matrixAutoUpdate = false;
    p.matrix.copy(node === o ? new THREE.Matrix4().identity() : new THREE.Matrix4().multiplyMatrices(inv(restOf(node)), restOf(o)));
    out.add(p); kept++;
  });
  out.updateMatrixWorld(true);
  const { body, golden, meshes, mats } = writeFLTB(out, {
    tag: id, title: `class-${id}: classBoats.js model bake`,
    v2: { meshExtra: (o) => ({ hull: /^hull/.test(o.name), isFoil: !!o.userData.isFoil, ...(o.userData.bakeExtra || {}) }), matExtra: () => ({}),
          rootExtra: { source: 'classBoats.js ' + id, nodes: treeNodes, tracks, tau } },
  });
  const gz = gzipSync(body, { level: 9 });
  writeFileSync(path.join(outDir, `class-${id}.bytes`), gz);
  writeFileSync(path.join(goldDir, `ClassBake-${id}.txt`), golden.join('\n') + '\n');
  summary.push(`${id}: ${meshes.length} meshes, ${mats.length} mats, ${treeNodes.length} nodes, ${tracks.length} tracks, tau ${tau}, ${(gz.length / 1024).toFixed(0)} KiB gz` + (multi.length ? `, MULTI-DRIVER ${multi.map((i) => (nodes[i].name || nodes[i].type) + ':' + [...drivers[i]]).join(' ')}` : ''));
  group.visible = false;
}
console.log(summary.join('\n'));
