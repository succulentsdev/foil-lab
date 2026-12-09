// extract_boat.mjs — runs boat.js createBoat() in Node and bakes the Hobie 14 Turbo's static, boat-frame geometry for Unity
// (phase 6a), in fltb.mjs's version-2 layout:
//   <assets>/Data/Baked/boat/boat-hobie.bytes             (gzip) read by TerrainBake.Read
//   <assets>/Tests/EditMode/Golden/BoatBake-hobie.txt     per-mesh counts and FNV-1a hashes of every array
// Baked: the windex (extra.windex, pivot-local), the meshes of the four foil sets (extra.foil = J/Z/T/N, world matrices) and of the two rudder pivots (extra.rudder = +-1,
// pivot-local matrices; root.pivots gives each pivot's position and the tiller arm tip); and the meshes that are direct children of the Hobie root group, visible, not in createBoat's own `dynamic` set (mast,
// sails, battens, sheets, rods the update loop moves) and not the crew: hulls (vertex-coloured), crossbars, castings, tramp,
// merged fittings. Not baked yet (still BoatDebugView's, drawn from the sim's geometry): mast, sails, rigging, foil sets, rudders,
// crew, nav lights. Each mesh's matrix is its world matrix at the boat's rest pose (boat frame: +x bow, +y up, +z starboard).
// Not byte-identical to the browser for three's Capsule / Lathe / Torus (no network to vendor them: stub/three-boat.mjs), but
// none of those is in the baked set (crew, trapeze rings, pod nacelle).
// Run from the repo root:  node --import ./unity/tools/stub/register-boat.mjs unity/tools/extract_boat.mjs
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

const B = await import(pathToFileURL(path.join(repo, 'boat.js')).href);
const boat = B.createBoat({ merge: true });
const root = boat.group.children.find((c) => c.name === 'Hobie14Turbo');
if (!root) throw new Error('Hobie14Turbo root group not found');
boat.group.updateMatrixWorld(true);

const out = new THREE.Group(); out.name = 'boat-hobie';
const kept = [], skipped = { dynamic: 0, hidden: 0, nested: 0, nonMesh: 0 };
for (const o of root.children) {
  if (!o.isMesh) { skipped.nonMesh++; continue; }
  if (!o.visible) { skipped.hidden++; continue; }
  if (boat._dynamic.has(o)) { skipped.dynamic++; continue; }
  if (Array.isArray(o.material)) throw new Error('multi-material mesh ' + o.name);
  const p = new THREE.Mesh(o.geometry, o.material);
  p.name = o.name; p.castShadow = o.castShadow; p.receiveShadow = o.receiveShadow; p.renderOrder = o.renderOrder; p.frustumCulled = o.frustumCulled;
  p.userData = { ...o.userData }; delete p.userData.rod;
  p.matrixAutoUpdate = false; p.matrix.copy(o.matrixWorld);
  out.add(p); kept.push(p);
}
// foil sets (foilJ / foilZ / foilT / foilN groups: static in the boat frame, world matrices) and rudder pivots (their meshes keep the
// pivot-local matrix: BoatRigView turns each pivot by S.rudder about y at the pivot's position)
const pivots = []; let windex = 0;
const addProxy = (o, matrix, extra) => {
  const p = new THREE.Mesh(o.geometry, o.material);
  p.name = o.name; p.castShadow = o.castShadow; p.receiveShadow = o.receiveShadow; p.renderOrder = o.renderOrder; p.frustumCulled = o.frustumCulled;
  p.userData = { bakeExtra: extra }; p.matrixAutoUpdate = false; p.matrix.copy(matrix); out.add(p); kept.push(p);
};
for (const g of root.children) {
  if (!g.isGroup) continue;
  if (/^foil[JZTN]$/.test(g.name)) { for (const o of g.children) if (o.isMesh) addProxy(o, o.matrixWorld, { foil: g.name.slice(4) }); }
  else if (!g.name && g.children.length === 4 && g.children[0].userData.rod) {   // the windex (arm, vane, cone and stalk), pivot-local
    for (const o of g.children) { o.updateMatrix(); addProxy(o, o.matrix, { windex: 1 }); }
    windex++;
  }
  else if (g.name === 'rudderStbd' || g.name === 'rudderPort') {
    const side = g.name === 'rudderStbd' ? 1 : -1;
    const head = g.children.find((o) => o.isMesh && o.geometry.parameters && o.geometry.parameters.width === 0.16);
    if (!head) throw new Error('rudder head casting not found');
    const headY = head.position.y;
    pivots.push({ side, pos: g.position.toArray(), armTip: [0.29, headY + 0.03, -0.21 * side] });
    for (const o of g.children) if (o.isMesh) { o.updateMatrix(); addProxy(o, o.matrix, { rudder: side }); }
  }
}
if (windex !== 1) throw new Error('windex group not found');
for (const o of root.children) if (o.children.length && o.isGroup) skipped.nested++;
out.updateMatrixWorld(true);
const { body, golden, meshes, mats } = writeFLTB(out, {
  tag: 'hobie', title: 'boat-hobie: createBoat() static boat-frame bake',
  v2: {
    meshExtra: (o) => ({ hull: /^hull/.test(o.name), isFoil: !!o.userData.isFoil, ...(o.userData.bakeExtra || {}) }),
    matExtra: () => ({}),
    rootExtra: { source: 'boat.js createBoat({merge:true}) Hobie14Turbo direct children, foil sets, rudder pivots', skipped, pivots },
  },
});
const gz = gzipSync(body, { level: 9 });
writeFileSync(path.join(outDir, 'boat-hobie.bytes'), gz);
writeFileSync(path.join(goldDir, 'BoatBake-hobie.txt'), golden.join('\n') + '\n');
console.log(`boat-hobie: ${meshes.length} meshes, ${mats.length} materials, ${(body.length / 1048576).toFixed(2)} MiB raw, ${(gz.length / 1048576).toFixed(2)} MiB gz; skipped`, skipped);
