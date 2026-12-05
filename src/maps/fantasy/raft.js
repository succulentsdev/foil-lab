// raft.js — the Dreaming River's raft: a catamaran raft (two pontoon hulls, a plank deck, a low rail, a short mast with a
// lantern and a pennant) that the river carries; you stand on it in first person and can walk around the deck. Local
// frame: +x = bow, +y = up, z = across the deck. Deck top at DECK.y above the waterline.
import * as THREE from 'three';

export const DECK = { len: 6.6, beam: 4.8, y: 0.95 };   // deck size (m) and its top above the water
export const WALK = { x: 2.9, z: 2.0, speed: 2.2, eye: 1.62 };   // walkable half-extents (m), walk speed (m/s), eye height

export function createRaft() {
  const g = new THREE.Group(); g.name = 'voyage.raft';
  const res = [];
  // a faint self-glow (12% of the base colour) keeps the raft readable on night worlds and in the stylized grade
  const mat = (c, o = {}) => { const m = new THREE.MeshStandardMaterial({ color: c, roughness: o.r ?? 0.85, metalness: 0, emissive: o.e ?? new THREE.Color(c).multiplyScalar(0.12), emissiveIntensity: o.ei ?? 1 }); res.push(m); return m; };
  const wood = mat(0x8a5a34), wood2 = mat(0x6b4426), hull = mat(0x2c3a44, { r: 0.6 }), rope = mat(0xc8b08a), lamp = mat(0xffd08a, { e: 0xffb050, ei: 2.2 }), cloth = mat(0xd84a6a, { r: 0.9 });
  cloth.side = THREE.DoubleSide;
  const add = (geo, m, x, y, z) => { res.push(geo); const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o; };
  // pontoons: capsules along x, either side
  for (const s of [-1, 1]) {
    const p = add(new THREE.CapsuleGeometry(0.55, DECK.len + 0.6, 6, 14), hull, 0, 0.18, s * (DECK.beam / 2 - 0.45));
    p.rotation.z = Math.PI / 2;
  }
  // cross beams and planks
  for (const x of [-2.6, 0, 2.6]) add(new THREE.BoxGeometry(0.22, 0.22, DECK.beam + 0.2), wood2, x, DECK.y - 0.32, 0);
  const n = 11, pw = DECK.len / n;
  for (let i = 0; i < n; i++) add(new THREE.BoxGeometry(pw * 0.92, 0.12, DECK.beam), i % 2 ? wood : wood2, -DECK.len / 2 + pw * (i + 0.5), DECK.y - 0.06, 0);
  // rail posts + rope rail round the deck
  const posts = [];
  for (const x of [-DECK.len / 2 + 0.15, -1.1, 1.1, DECK.len / 2 - 0.15]) for (const s of [-1, 1]) posts.push([x, s * (DECK.beam / 2 - 0.1)]);
  for (const [x, z] of posts) add(new THREE.CylinderGeometry(0.06, 0.07, 0.8, 6), wood2, x, DECK.y + 0.4, z);
  for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.025, 0.025, DECK.len - 0.3, 5), rope, 0, DECK.y + 0.74, s * (DECK.beam / 2 - 0.1)).rotation.z = Math.PI / 2;
  for (const x of [-1, 1]) add(new THREE.CylinderGeometry(0.025, 0.025, DECK.beam - 0.2, 5), rope, x * (DECK.len / 2 - 0.15), DECK.y + 0.74, 0).rotation.x = Math.PI / 2;
  // mast, lantern, pennant (aft of centre so the view forward stays open)
  add(new THREE.CylinderGeometry(0.08, 0.1, 3.6, 8), wood2, -2.2, DECK.y + 1.8, 0);
  add(new THREE.SphereGeometry(0.18, 12, 10), lamp, -2.2, DECK.y + 2.55, 0.0);
  const flagGeo = new THREE.PlaneGeometry(1.1, 0.45, 8, 1); flagGeo.translate(0.55, 0, 0);
  const flag = add(flagGeo, cloth, -2.2, DECK.y + 3.35, 0);
  const fp = flagGeo.attributes.position, base = Float32Array.from(fp.array);
  return {
    group: g,
    // the pennant ripples, pointing downwind (yaw in the raft's frame)
    update(time, windYaw = 0) {
      flag.rotation.y = windYaw;
      for (let i = 0; i < fp.count; i++) { const x = base[i * 3]; fp.setZ(i, Math.sin(x * 5 - time * 7) * 0.12 * x); }
      fp.needsUpdate = true;
    },
    dispose() { for (const r of res) r.dispose(); },
  };
}
