// models/index.js — clustered underwater plant placement
//
// Amber grass only. The teal seagrass and red kelp variants were removed because their tips showed above
// the waterline. Remaining plants are also skipped unless the whole plant stays below the surface.

import * as THREE from 'three';
import { createAmberGrassModel } from './seagrass.js';

function mkRng(seed) {
  let s = (seed | 0) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

// Cluster definitions: [centerX, centerZ, radius, amber count]
// Shore ≈ z −65; shelf z −80 to −130.
const CLUSTERS = [
  [285, -88, 12, 5],
  [340, -95, 16, 3],
  [390, -83, 10, 3],
  [430, -108, 18, 2],
  [480, -90, 12, 5],
  [520, -112, 14, 1],
  [565, -86, 10, 4],
  [455, -125, 10, 0],
];

export function createModels(scene, opts = {}) {
  const { heightAt = () => 0 } = opts;
  const group = new THREE.Group();
  group.name = 'custom-models';

  const rng = mkRng(42);
  let plantIdx = 0;

  for (const [cx, cz, radius, count] of CLUSTERS) {
    for (let n = 0; n < count; n++) {
      const r = radius * Math.sqrt(rng());
      const ang = rng() * Math.PI * 2;
      const x = cx + r * Math.cos(ang);
      const z = cz + r * Math.sin(ang);
      const height = 0.30 + (plantIdx % 5) * 0.018;
      const scale = 3.0 + rng() * 2.0;
      const y = heightAt(x, z);

      // Leaf tips can reach 1.08× the nominal height. Keep a margin below the surface.
      if (y + height * 1.08 * scale > -0.15) { plantIdx++; continue; }

      const plant = createAmberGrassModel({
        seed: 200 + plantIdx * 7,
        leafCount: 7 + (plantIdx % 3),
        height,
      });
      plant.scale.setScalar(scale);
      plant.rotation.y = rng() * Math.PI * 2;
      plant.position.set(x, y, z);
      group.add(plant);
      plantIdx++;
    }
  }

  if (group.children.length === 0) return null;
  group.traverse((ob) => { ob.userData.nearOnly = true; ob.userData.noReflect = true; });
  scene.add(group);
  return { group };
}
