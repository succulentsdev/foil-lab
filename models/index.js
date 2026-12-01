// models/index.js — clustered underwater plant placement
//
// Plants are grouped into mixed-species colonies with open sandy gaps between —
// matching natural reef / aquatic plant community structure.

import * as THREE from 'three';
import { createSeagrassModel, createRedKelpModel, createAmberGrassModel } from './seagrass.js';

function mkRng(seed) {
  let s = (seed | 0) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

// Cluster definitions: [centerX, centerZ, radius, counts: [green, red, amber]]
// Shore ≈ z −65; shelf z −80 to −130. Clusters are mixed-species colonies.
const CLUSTERS = [
  // West end — shallow rocky patch, mostly amber + some green
  [285, -88,  12, [3, 0, 5]],
  // NIC Beach centre-west — dominant green meadow with amber fringe
  [340, -95,  16, [6, 1, 3]],
  // Centre shallow — mixed colony, all three species
  [390, -83,  10, [3, 2, 3]],
  // Centre mid-shelf — large green meadow, isolated red kelp stand
  [430, -108, 18, [7, 3, 2]],
  // Centre-east — amber-dominant patch, some green
  [480, -90,  12, [3, 0, 5]],
  // East mid — red kelp grove with green understorey
  [520, -112, 14, [4, 5, 1]],
  // East end — shallow mixed, tight cluster
  [565, -86,  10, [2, 1, 4]],
  // Deep mid strip — sparse red kelp outpost
  [455, -125, 10, [1, 4, 0]],
];

export function createModels(scene, opts = {}) {
  const { heightAt = () => 0 } = opts;
  const group = new THREE.Group();
  group.name = 'custom-models';

  const rng = mkRng(42);

  const factories = [createSeagrassModel, createRedKelpModel, createAmberGrassModel];
  const scales    = [
    () => 3.5 + rng() * 2.0,  // green: 3.5–5.5
    () => 4.0 + rng() * 2.5,  // red:   4.0–6.5
    () => 3.0 + rng() * 2.0,  // amber: 3.0–5.0
  ];
  const seeds = [1, 100, 200];

  let plantIdx = 0;
  for (const [cx, cz, radius, counts] of CLUSTERS) {
    for (let type = 0; type < 3; type++) {
      for (let n = 0; n < counts[type]; n++) {
        // Cluster-local polar scatter — denser toward centre
        const r   = radius * Math.sqrt(rng());  // sqrt = uniform disk density
        const ang = rng() * Math.PI * 2;
        const x = cx + r * Math.cos(ang);
        const z = cz + r * Math.sin(ang);

        const plant = factories[type]({
          seed:      seeds[type] + plantIdx * 7,
          leafCount: 7 + (plantIdx % 3),
          height:    type === 1 ? 0.52 + (plantIdx % 5)*0.018
                   : type === 2 ? 0.30 + (plantIdx % 5)*0.018
                                : 0.40 + (plantIdx % 7)*0.016,
        });
        plant.scale.setScalar(scales[type]());
        plant.rotation.y = rng() * Math.PI * 2;  // random facing
        plant.position.set(x, heightAt(x, z), z);
        group.add(plant);
        plantIdx++;
      }
    }
  }

  if (group.children.length === 0) return null;
  group.traverse((ob) => { ob.userData.nearOnly = true; ob.userData.noReflect = true; });
  scene.add(group);
  return { group };
}
