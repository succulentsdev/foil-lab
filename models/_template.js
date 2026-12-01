// _template.js — img2threejs factory template
//
// Copy this file to <name>.js, rename the export function, then build the geometry.
// Import THREE from 'three' (same CDN module the sim uses).
// Return a THREE.Group — the caller in index.js sets position/rotation/scale.
//
// Hard rules (match foil-lab-sunset constraints):
//   - WebGL2 only: MeshStandardMaterial / MeshPhysicalMaterial / MeshBasicMaterial only
//   - No .glb / .hdr / external file loads
//   - Procedural geometry only: BoxGeometry, CylinderGeometry, SphereGeometry,
//     LatheGeometry, TubeGeometry, ExtrudeGeometry, ShapeGeometry, InstancedMesh, etc.
//   - Units: metres (real-world scale)

import * as THREE from 'three';

export function createTemplateModel(options = {}) {
  const group = new THREE.Group();
  group.name = 'Template';

  // ── geometry ──────────────────────────────────────────────────────────────
  const bodyGeo = new THREE.BoxGeometry(1, 1, 1);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xaaaaaa,
    roughness: 0.7,
    metalness: 0.0,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // ── scale ─────────────────────────────────────────────────────────────────
  // group.scale.setScalar(1); // adjust if reference image is not to-scale

  return group;
}
