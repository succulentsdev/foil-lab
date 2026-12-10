// boatAssetLoader.js — runtime side of the add-boat pipeline (scripts/boat-pipeline): reads
// assets/models/boats/manifest.json and loads Draco .glb boats with their Pivot_* empties.
//
//   loadBoat(slug, { renderer, placeholders }) → { root, hull, pivots: { mast, rudder | rudderPort + rudderStbd,
//     foilPort, foilStbd, centerboard }, spec, entry, update({ boom, rudder, cant }) }
//   root frame: +X bow, +Y up, +Z starboard, waterline at Y 0. placeholders (default true): NACA foils, rudder
//   blades and a sail hung on the pivots, so they swing instead of being baked into the hull mesh.
//
//   attachClassHulls({ boat, env, renderer, classId? }): for manifest entries with a classId (any BOAT_CLASSES id), optionally only ctx.classId, the glb
//   replaces that class's procedural hull meshes (classBoats.js). The class's own sails, foils, rudders, crew and
//   physics stay as they are, so no placeholders there. No manifest = nothing changes.
import * as THREE from 'three';
import { gltfLoader, assetURL } from './assetLoader.js';
import { BOAT_CLASSES } from './constants.js';

const MANIFEST = 'models/boats/manifest.json';
let manifestP = null;

export function loadBoatManifest(fetchFn = globalThis.fetch) {
  return manifestP || (manifestP = Promise.resolve()
    .then(() => fetchFn(assetURL(MANIFEST), { cache: 'no-cache' }))
    .then((r) => (r && r.ok ? r.json() : null))
    .catch(() => null));
}

// ---- placeholder appendages ----------------------------------------------------------------------------------------
// NACA 00tt section: chord along X (leading edge toward the bow, +X), extruded from y 0 down to -span
function nacaFoilGeo(chord, span, t = 0.12, N = 20) {
  const yt = (x) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const shape = new THREE.Shape();
  for (let i = 0; i <= N; i++) { const x = 1 - (1 - Math.cos(Math.PI * i / N)) / 2; const p = [(x - 0.25) * -chord, yt(x) * chord]; i ? shape.lineTo(...p) : shape.moveTo(...p); }
  for (let i = 1; i < N; i++) { const x = (1 - Math.cos(Math.PI * i / N)) / 2; shape.lineTo((x - 0.25) * -chord, -yt(x) * chord); }
  const g = new THREE.ExtrudeGeometry(shape, { depth: span, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(Math.PI / 2);   // extrusion +Z → -Y (downward); section thickness ends up along Z
  return g;
}
// soft sail: luff up the mast (+Y), foot aft (-X), cambered to leeward (+Z) along each chord
function sailGeo(luff, foot, camber = 0.08, NV = 12, NF = 8) {
  const g = new THREE.PlaneGeometry(1, 1, NF, NV), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, v = p.getY(i) + 0.5, c = foot * (1 - v * 0.92);
    p.setXYZ(i, -u * c, v * luff, camber * c * 4 * u * (1 - u));
  }
  g.computeVertexNormals();
  return g;
}
const MAT = {
  foil: new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.35, metalness: 0.2 }),
  sail: new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.8, side: THREE.DoubleSide }),
};
function placeholders(spec, pivots) {
  const L = spec.loa, wl = spec.waterlineOffsetY || 0, parts = { sail: null, rudders: [], foils: [] };
  const mesh = (g, m, name) => { const o = new THREE.Mesh(g, m); o.name = name; o.castShadow = o.receiveShadow = true; o.userData.isFoil = m === MAT.foil; return o; };
  for (const [k, piv] of Object.entries(pivots)) {
    if (!piv) continue;
    if (k.startsWith('rudder')) {
      const span = Math.max(0.6, (spec.draft || L * 0.15) * 0.8) + piv.position.y, g = new THREE.Group();
      g.add(mesh(nacaFoilGeo(L * 0.05, span), MAT.foil, 'placeholder_rudder')); piv.add(g); parts.rudders.push(g);
    } else if (k.startsWith('foil') || k === 'centerboard') {
      const span = Math.max(0.5, (spec.draft || L * 0.2) - wl) + piv.position.y, g = new THREE.Group();
      g.add(mesh(nacaFoilGeo(L * (k === 'centerboard' ? 0.07 : 0.035), span), MAT.foil, 'placeholder_' + k)); piv.add(g); parts.foils.push(g);
    }
  }
  if (pivots.mast) {
    const luff = Math.max(1, (spec.mastHeight || L * 1.4) - pivots.mast.position.y - wl), g = new THREE.Group();
    if (spec.sailType === 'rigid_wingsail') {
      const w = mesh(nacaFoilGeo(L * 0.17, luff, 0.14), MAT.sail, 'placeholder_wing'); w.rotation.x = Math.PI; g.add(w);
    } else {
      g.add(mesh(sailGeo(luff * 0.92, L * (spec.sailType === 'twin_skin' ? 0.3 : 0.65)), MAT.sail, 'placeholder_main'));
    }
    pivots.mast.add(g); parts.sail = g;
  }
  return parts;
}

// ---- load ----------------------------------------------------------------------------------------------------------
// livery: { map, roughnessMap } 2048 PNGs from scripts/boat-pipeline/livery.py, laid on the glb's Hull_Livery
// material (loft UVs). A missing or broken texture leaves the plain hull colour.
async function applyLivery(root, lv, renderer) {
  const tl = new THREE.TextureLoader(), aniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  const load = (p, srgb) => (p ? tl.loadAsync(assetURL(p)).then((t) => {
    t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso; return t;
  }).catch(() => null) : null);
  const [map, rough] = await Promise.all([load(lv.map, true), load(lv.roughnessMap, false)]);
  root.traverse((m) => {
    if (!m.isMesh || !m.material || m.material.name !== 'Hull_Livery') return;
    if (map) { m.material.map = map; m.material.color.set(0xffffff); }
    if (rough) { m.material.roughnessMap = rough; m.material.roughness = 1; }
    m.material.needsUpdate = true;
  });
}
export async function loadBoat(slug, o = {}) {
  const manifest = o.manifest || await loadBoatManifest(o.fetch);
  const entry = manifest && manifest.boats && manifest.boats[slug];
  if (!entry) throw new Error(`boatAssetLoader: no boat '${slug}' in ${MANIFEST}`);
  const loader = await gltfLoader(o.renderer);
  const gltf = await loader.loadAsync(assetURL(entry.modelPath));
  const root = new THREE.Group(); root.name = `boatGLB.${slug}`; root.add(gltf.scene);
  const find = (n) => gltf.scene.getObjectByName(n) || null;
  const hull = find('Hull');
  const pivots = {
    mast: find('Pivot_Mast'), rudder: find('Pivot_Rudder'), rudderPort: find('Pivot_Rudder_Port'), rudderStbd: find('Pivot_Rudder_Stbd'),
    foilPort: find('Pivot_Foil_Port'), foilStbd: find('Pivot_Foil_Stbd'), centerboard: find('Pivot_Centerboard'),
  };
  for (const k of Object.keys(pivots)) if (!pivots[k]) delete pivots[k];
  // embedded textures (wing / sail / net liveries) at full anisotropy: tall surfaces seen edge-on stay sharp
  const aniso = o.renderer && o.renderer.capabilities ? o.renderer.capabilities.getMaxAnisotropy() : 1;
  root.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = m.receiveShadow = true;
    for (const mt of Array.isArray(m.material) ? m.material : [m.material]) {
      if (mt) for (const k of ['map', 'roughnessMap', 'normalMap', 'alphaMap']) if (mt[k] && mt[k].anisotropy < aniso) { mt[k].anisotropy = aniso; mt[k].needsUpdate = true; }
    }
  });
  const lv = entry.livery || (entry.spec && entry.spec.livery);   // manifest copies it from the spec
  if (lv && lv.map) await applyLivery(root, lv, o.renderer);
  // materials: { <glb material name>: { color, roughness, metalness, clearcoat, clearcoatRoughness } } tuned in-game
  const mo = entry.materials;
  if (mo) root.traverse((m) => {
    const t = m.isMesh && m.material && mo[m.material.name];
    if (!t) return;
    if (t.color) m.material.color.set(t.color);
    for (const k of ['roughness', 'metalness', 'clearcoat', 'clearcoatRoughness']) if (k in t && k in m.material) m.material[k] = t[k];
    m.material.needsUpdate = true;
  });
  const spec = entry.spec || {};
  const parts = o.placeholders === false ? null : placeholders(spec, pivots);
  // boom: sail angle (rad, + to starboard); rudder: helm (rad); cant: foil cant (rad, + = tip outboard / up)
  function update({ boom = 0, rudder = 0, cant = 0 } = {}) {
    if (!parts) return;
    if (parts.sail) parts.sail.rotation.y = -boom;
    for (const r of parts.rudders) r.rotation.y = rudder;
    for (const f of parts.foils) f.rotation.x = f.parent === pivots.foilPort ? -cant : f.parent === pivots.foilStbd ? cant : 0;
  }
  return { root, hull, pivots, spec, entry, update };
}

// ---- class hull swap (ILCA / AC75 / AC50) --------------------------------------------------------------------------
export async function attachClassHulls(ctx = {}) {
  const boatRoot = ctx.boat && ctx.boat.group;
  if (!boatRoot) return null;
  const manifest = await loadBoatManifest(ctx.fetch);
  if (!manifest || !manifest.boats) return null;
  const report = {};
  await Promise.all(Object.values(manifest.boats)
    .filter((e) => e && e.classId && (!ctx.classId || e.classId === ctx.classId))
    .map(async (e) => {
    const cls = boatRoot.getObjectByName(`class_${e.classId}`);
    if (!cls) { report[e.slug] = 'no-class'; return; }
    const attachKey = `glbHull:${e.slug}`;
    if (cls.userData[attachKey] || cls.getObjectByName(`boatGLB.${e.slug}`)) {
      report[e.slug] = { status: 'already-loaded', classId: e.classId };
      return;
    }
    cls.userData[attachKey] = true;
    try {
      const b = await loadBoat(e.slug, { manifest, renderer: ctx.renderer, placeholders: false });
      const names = Array.isArray(e.replace) && e.replace.length ? e.replace : null;
      const hide = cls.children.filter((c) => c.isMesh && (names ? names.includes(c.name) : /^hull/.test(c.name)));
      // class frame: keel line at y 0, so the glb (waterline at its y 0) sits with its waterline that far up. A class whose
      // physics origin is not the glb's lowest point (the J-class: canoe-body bottom, not the keel tip) says where its
      // waterline is (hull.glbWaterlineY)
      const cw = BOAT_CLASSES[e.classId] && BOAT_CLASSES[e.classId].hull && BOAT_CLASSES[e.classId].hull.glbWaterlineY;
      b.root.position.y = Number.isFinite(cw) ? cw : b.spec.waterlineOffsetY || 0;
      cls.add(b.root);
      for (const h of hide) h.visible = false;
      // glb foil arms / boards / rudders (extras.appendage): handed to the class model, whose update() drives them with
      // its cant / board lift and the helm and hides its own drawn foils (classBoats.js glbFoils)
      const part = (n) => b.root.getObjectByName(n), rudders = [];
      // boards: Daggerboard_*, or for a class whose build names its appendages by their pivots (foil.glbPivots: the F50 and
      // AC72 builds) the Pivot_Foil_* / Pivot_Rudder_* appendage objects themselves
      const pv = !!(BOAT_CLASSES[e.classId] && BOAT_CLASSES[e.classId].foil && BOAT_CLASSES[e.classId].foil.glbPivots);
      const app = (n) => { const o = part(n); return o && o.userData && o.userData.appendage ? o : null; };
      const arms = ['FoilArm_Stbd', 'FoilArm_Port'].map(part);
      const boards = pv ? ['Pivot_Foil_Stbd', 'Pivot_Foil_Port'].map(app) : ['Daggerboard_Stbd', 'Daggerboard_Port'].map(part);
      const rx = pv ? /^Pivot_Rudder_/ : /^Rudder_/;
      b.root.traverse((m) => { if (m.userData && m.userData.appendage && rx.test(m.name)) rudders.push(m); });
      const main = arms[0] && arms[1] ? arms : boards[0] && boards[1] ? boards : [];
      if (main.length || rudders.length) cls.userData.glbFoils = { main, rudders, kind: main === arms ? 'arm' : 'board' };
      if (ctx.env && typeof ctx.env.tintUnderwater === 'function') { try { ctx.env.tintUnderwater(b.root); } catch (err) { /* keep untinted */ } }
      if (ctx.boat && Array.isArray(ctx.boat.refractive)) b.root.traverse((m) => { if (m.isMesh) ctx.boat.refractive.push(m); });
      report[e.slug] = { status: 'loaded', classId: e.classId, hidden: hide.map((h) => h.name) };
    } catch (err) {
      delete cls.userData[attachKey];
      report[e.slug] = { status: 'failed', error: String(err && err.message || err) };
    }
  }));
  return report;
}
