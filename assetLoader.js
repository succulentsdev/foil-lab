// assetLoader.js — optional drop-in assets for the Foil Lab: HDRI environments (.hdr) and Draco / KTX2 .glb models.
// Nothing here runs unless assets/manifest.json lists a file; a missing, unreadable or broken file keeps the procedural
// sky, lighting and meshes exactly as they are, without a console message.
//
//   assets/manifest.json (every entry optional; null / false / missing = procedural):
//   {
//     "env": {
//       "day":   { "src": "env/sunset.hdr", "intensity": "auto", "background": false },   // or true = defaults
//       "night": { "src": "env/night.hdr",  "intensity": 1,      "background": false }
//     },
//     "models": {
//       "hobie14":  { "src": "models/hobie14.glb", "fit": "bbox", "rotationY": 0 },   // replaces the hulls + trampoline
//       "pine_a":   { "src": "models/pine_a.glb" },     // ponderosa pines (terrain forest + landmark pines)
//       "pine_b":   { "src": "models/pine_b.glb" },     // Douglas firs   (terrain forest + landmark firs)
//       "resort":   { "src": "models/resort.glb" },     // Coeur d'Alene Resort towers, plaza and garage
//       "hagadone": { "src": "models/hagadone.glb" }    // Hagadone HQ (procedural pilings kept unless "hidePilings")
//     },
//     "probe": false   // true: also try the default paths of entries left null (the browser logs a 404 for each missing one)
//   }
//   src paths are relative to assets/. Model options: fit 'bbox' (default: scale and place the model into the procedural
//   part's box) | 'none' (use "scale" and "position" as given), scale, rotationY (degrees), position [x, y, z] (offset, m),
//   mobile (load on the Mobile tier; default true, trees false), replace (boat parts to hide, by name),
//   variants ('near' = terrain tree variants 1-4, default | 'all' = 0-4), hidePilings (hagadone).
//   HDRI options: intensity (number, or 'auto' = match the procedural day sky's mean radiance; night 'auto' = 1),
//   background (true = also show the HDRI as the visible sky; the water then mirrors it too), backgroundIntensity.
import * as THREE from 'three';
import { LOOK } from './look.js';

const CDN = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/';
export const DECODERS = { draco: CDN + 'draco/gltf/', basis: CDN + 'basis/' };
export const DEFAULT_PATHS = {
  env: { day: 'env/daylight.hdr', night: 'env/night.hdr' },   // look 18: day HDRI is env/daylight.hdr (was env/sunset.hdr)
  models: { hobie14: 'models/hobie14.glb', pine_a: 'models/pine_a.glb', pine_b: 'models/pine_b.glb', resort: 'models/resort.glb', hagadone: 'models/hagadone.glb' },
};
const ASSET_BASE = new URL('./assets/', import.meta.url);
export const assetURL = (p) => new URL(String(p).replace(/^\.?\/+/, '').replace(/^assets\//, ''), ASSET_BASE).href;
const quiet = async (f) => { try { return await f(); } catch (e) { return null; } };

// ---- fetching (silent: a 404 or a network error is just "not there") -----------------------------------------------
async function fetchBytes(fetchFn, url) {
  return quiet(async () => {
    const r = await fetchFn(url);
    if (!r || !r.ok) return null;
    const b = await r.arrayBuffer();
    return b && b.byteLength ? b : null;
  });
}
export async function loadManifest(fetchFn = globalThis.fetch) {
  if (typeof fetchFn !== 'function') return null;
  return quiet(async () => {
    const r = await fetchFn(assetURL('manifest.json'), { cache: 'no-cache' });
    if (!r || !r.ok) return null;
    const m = await r.json();
    return m && typeof m === 'object' ? m : null;
  });
}
// manifest value → { src, ...options } or null
function entry(v, defPath, probe) {
  if (v === true) return { src: defPath };
  if (typeof v === 'string' && v) return { src: v };
  if (v && typeof v === 'object') return { ...v, src: v.src || defPath };
  return probe && v !== false ? { src: defPath, probed: true } : null;
}
export function plan(manifest, tier = 'high', fastDev = false) {
  const m = manifest || {}, probe = m.probe === true, env = m.env || {}, models = m.models || {};
  const out = { env: {}, models: {} };
  for (const k of Object.keys(DEFAULT_PATHS.env)) { const e = entry(env[k], DEFAULT_PATHS.env[k], probe); if (e) out.env[k] = e; }
  for (const k of Object.keys(DEFAULT_PATHS.models)) {
    const e = entry(models[k], DEFAULT_PATHS.models[k], probe);
    if (!e) continue;
    const tree = k === 'pine_a' || k === 'pine_b';
    if (tier === 'mobile' && (e.mobile === false || (tree && e.mobile !== true))) continue;
    if (fastDev && (tree || k === 'resort' || k === 'hagadone')) continue;   // fast dev: skip background GLBs
    out.models[k] = e;
  }
  return out;
}

// ---- lazy loader modules (imported only when a file is listed) -------------------------------------------------------
let gltfLoaderP = null;
export function gltfLoader(renderer) {
  return gltfLoaderP || (gltfLoaderP = Promise.all([
    import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/DRACOLoader.js'), import('three/addons/loaders/KTX2Loader.js'),
  ]).then(([{ GLTFLoader }, { DRACOLoader }, { KTX2Loader }]) => {
    const l = new GLTFLoader();
    const draco = new DRACOLoader(); draco.setDecoderPath(DECODERS.draco); l.setDRACOLoader(draco);
    const ktx2 = new KTX2Loader(); ktx2.setTranscoderPath(DECODERS.basis);
    try { if (renderer) ktx2.detectSupport(renderer); } catch (e) { /* no compressed-texture support check: KTX2 falls back */ }
    l.setKTX2Loader(ktx2);
    return l;
  }));
}
async function parseGLB(buf, url, renderer, o) {
  if (o.parseGLB) return o.parseGLB(buf, url);
  const l = await gltfLoader(renderer);
  return new Promise((res, rej) => l.parse(buf, url.replace(/[^/]*$/, ''), (g) => res(g), rej));
}
async function parseHDR(buf, o) {
  if (o.parseHDR) return o.parseHDR(buf);
  const { RGBELoader } = await import('three/addons/loaders/RGBELoader.js');
  const l = new RGBELoader(); l.setDataType(THREE.FloatType);
  return l.parse(buf);   // { width, height, data: Float32Array RGBA }
}

// ---- HDRI ---------------------------------------------------------------------------------------------------------
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
// robust mean luminance of the upper hemisphere of an equirect (solid-angle weighted, brightest 0.5% left out: the sun)
export function upperMeanLum(data, w, h) {
  const rows = Math.floor(h / 2), vals = [], wts = [];
  const step = Math.max(1, Math.floor(Math.sqrt((w * rows) / 65536)));   // ≤ ~64k samples
  for (let y = 0; y < rows; y += step) {
    const wt = Math.cos(((y + 0.5) / h - 0.5) * Math.PI) || 0;
    for (let x = 0; x < w; x += step) { const i = (y * w + x) * 4; vals.push(lum(data[i], data[i + 1], data[i + 2])); wts.push(wt); }
  }
  if (!vals.length) return 0;
  const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
  const keep = order.slice(0, Math.max(1, Math.floor(order.length * 0.995)));
  let s = 0, ws = 0; for (const i of keep) { s += vals[i] * wts[i]; ws += wts[i]; }
  return ws > 0 ? s / ws : 0;
}
function dayTarget(atm) {
  if (!atm || !atm.horizonRadiance || !atm.zenithRadiance) return 0;
  const H = atm.horizonRadiance, Z = atm.zenithRadiance;
  return (2 * lum(H.r, H.g, H.b) + lum(Z.r, Z.g, Z.b)) / 3;   // upper hemisphere: mostly horizon band
}
async function loadHDRI(kind, e, ctx) {
  const url = assetURL(e.src), buf = await fetchBytes(ctx.fetch, url);
  if (!buf) return { status: 'missing', src: e.src };
  const img = await quiet(() => parseHDR(buf, ctx.opts));
  if (!img || !img.data || !(img.width > 0) || !(img.height > 0)) return { status: 'unreadable', src: e.src };
  const { width: w, height: h } = img, f32 = img.data instanceof Float32Array ? img.data : Float32Array.from(img.data);
  let k = Number(e.intensity);
  if (e.intensity === 'auto' || e.intensity == null) {
    const t = kind === 'day' ? dayTarget(ctx.atm) : 0, m = upperMeanLum(f32, w, h);
    k = t > 0 && m > 0 ? t / m : 1;
  }
  if (!Number.isFinite(k) || k <= 0) k = 1;
  if (kind === 'day' && Number.isFinite(LOOK.daylight?.hdrIntensity)) k *= LOOK.daylight.hdrIntensity;   // look 33: environmentIntensity 0.85
  k = Math.min(1e3, Math.max(1e-3, k));
  // r160 has no scene.environmentIntensity: calibrate by scaling the radiance before the PMREM bake
  if (k !== 1) for (let i = 0; i < f32.length; i++) if ((i & 3) !== 3) f32[i] *= k;
  const half = new Uint16Array(f32.length);
  for (let i = 0; i < f32.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(f32[i], 65000));
  const tex = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.colorSpace = THREE.LinearSRGBColorSpace; tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.flipY = true;
  tex.name = `assets.hdri.${kind}`; tex.needsUpdate = true;
  const pm = ctx.opts.pmrem ? ctx.opts.pmrem : quiet(() => {
    const g = new THREE.PMREMGenerator(ctx.renderer);
    try { return g.fromEquirectangular(tex).texture; } finally { g.dispose(); }
  });
  const env = await pm;
  const envTex = typeof env === 'function' ? env(tex) : env;
  if (!envTex) { tex.dispose(); return { status: 'unreadable', src: e.src }; }
  envTex.name = `assets.ibl.${kind}`;
  const bg = e.background === true ? { texture: tex, intensity: Number.isFinite(+e.backgroundIntensity) ? +e.backgroundIntensity : 1 } : null;
  if (!bg) tex.dispose();   // only the PMREM is kept
  return { status: 'loaded', src: e.src, intensity: +k.toFixed(4), env: envTex, background: bg };
}

// ---- models: shared helpers ----------------------------------------------------------------------------------------
const D2R = Math.PI / 180;
function prepModel(root, e) {
  const model = new THREE.Group();
  model.add(root);
  if (Number.isFinite(+e.rotationY)) root.rotation.y = +e.rotationY * D2R;
  model.updateMatrixWorld(true);
  return model;
}
function boxOf(obj) { obj.updateMatrixWorld(true); return new THREE.Box3().setFromObject(obj, true); }
// scale + place `model` (a Group) so its box bottom-centre sits on `target`'s bottom-centre ('bbox'), or as given ('none')
function fitInto(model, target, e, sizeOf) {
  const off = Array.isArray(e.position) ? new THREE.Vector3().fromArray(e.position.map(Number)) : new THREE.Vector3();
  if (e.fit === 'none') {
    const s = Number.isFinite(+e.scale) ? +e.scale : 1;
    model.scale.setScalar(s);
    model.position.set((target.min.x + target.max.x) / 2, target.min.y, (target.min.z + target.max.z) / 2).add(off);
    return s;
  }
  const mb = boxOf(model), ms = mb.getSize(new THREE.Vector3()), ts = target.getSize(new THREE.Vector3());
  let s = Number.isFinite(+e.scale) ? +e.scale : sizeOf(ms, ts);
  if (!Number.isFinite(s) || s <= 0) s = 1;
  model.scale.setScalar(s);
  const c = mb.getCenter(new THREE.Vector3());
  model.position.set((target.min.x + target.max.x) / 2 - c.x * s, target.min.y - mb.min.y * s, (target.min.z + target.max.z) / 2 - c.z * s).add(off);
  return s;
}
function setShadows(root, cast, receive) { root.traverse((o) => { if (o.isMesh) { o.castShadow = !!cast; o.receiveShadow = !!receive; } }); }

// Hobie 14: the glb stands in for the static hull parts; sails, foils, rudders and crew stay procedural (they animate)
function swapBoat(gltf, e, ctx) {
  const boat = ctx.boat; if (!boat || !boat.group) return { status: 'no-slot' };
  const names = Array.isArray(e.replace) && e.replace.length ? e.replace : ['hullStbd', 'hullPort', 'tramp'];
  const parts = boat.group.children.filter((c) => names.includes(c.name));
  if (!parts.length) return { status: 'no-slot' };
  const target = new THREE.Box3(), b = new THREE.Box3();
  for (const p of parts) { if (!p.geometry.boundingBox) p.geometry.computeBoundingBox(); p.updateMatrix(); target.union(b.copy(p.geometry.boundingBox).applyMatrix4(p.matrix)); }
  const model = prepModel(gltf.scene, e);
  // by length (the boat's x extent), so a model with its own sails or mast still gets the hull length right
  const s = fitInto(model, target, e, (ms, ts) => ts.x / ms.x);
  const wrap = new THREE.Group(); wrap.name = 'hullGLB'; wrap.add(model);
  const ref = parts.find((p) => p.name === 'hullStbd') || parts[0];
  setShadows(wrap, ref.castShadow, ref.receiveShadow);
  boat.group.add(wrap);
  if (ctx.env && typeof ctx.env.tintUnderwater === 'function') quiet(() => ctx.env.tintUnderwater(wrap));   // refraction + underwater tint, like the hulls
  for (const p of parts) p.visible = false;
  return { status: 'loaded', src: e.src, scale: +s.toFixed(4), hidden: parts.map((p) => p.name), undo: () => { boat.group.remove(wrap); for (const p of parts) p.visible = true; } };
}

// Resort / Hagadone: hide the site inside landmarks' merged meshes and put the glb in its box
function swapSite(name, gltf, e, ctx) {
  const lm = ctx.landmarks; if (!lm || typeof lm.siteBox !== 'function' || typeof lm.hideSite !== 'function') return { status: 'no-slot' };
  const withPil = name === 'hagadone' && e.hidePilings === true;
  const target = lm.siteBox(name, { pilings: withPil });
  if (!target) return { status: 'no-slot' };
  const model = prepModel(gltf.scene, e);
  const s = fitInto(model, target, e, (ms, ts) => Math.min(ts.x / ms.x, ts.z / ms.z));
  const wrap = new THREE.Group(); wrap.name = `landmarks.glb.${name}`; wrap.add(model);
  const parts = lm._debug && lm._debug.parts ? lm._debug.parts() : {}, ref = parts['landmarks.resortFacade'];
  setShadows(wrap, ref ? ref.castShadow : true, ref ? ref.receiveShadow : true);
  wrap.traverse((o) => o.layers.enable(1));   // far pass too, like every landmark
  lm.group.add(wrap);
  if (ctx.env && typeof ctx.env.tintUnderwater === 'function') quiet(() => ctx.env.tintUnderwater(wrap));
  lm.hideSite(name, { pilings: withPil });
  return { status: 'loaded', src: e.src, scale: +s.toFixed(4), undo: () => { lm.group.remove(wrap); lm.showSite(name); } };
}

// Trees: one sibling InstancedMesh per glb part next to each procedural tree mesh, sharing its instance matrices
// (the forest's placement, scale and rotation, the excluded trees and the tiles' culling spheres stay the terrain's)
function swapTrees(key, gltf, e, ctx) {
  const species = key === 'pine_a' ? 'ponderosa' : 'fir', lmName = key === 'pine_a' ? 'landmarks.pines' : 'landmarks.firs';
  const variants = e.variants === 'all' ? [0, 1, 2, 3, 4] : Array.isArray(e.variants) ? e.variants.map(Number) : [1, 2, 3, 4];
  const re = new RegExp(`^terrain\\.trees\\.${species}(\\d)\\.`);
  const targets = [];
  const tm = ctx.terrain && ctx.terrain._debug && typeof ctx.terrain._debug.treeMeshes === 'function' ? ctx.terrain._debug.treeMeshes() : [];
  for (const im of tm) { const m = re.exec(im.name || ''); if (m && variants.includes(+m[1])) targets.push(im); }
  const lp = ctx.landmarks && ctx.landmarks._debug && ctx.landmarks._debug.parts ? ctx.landmarks._debug.parts()[lmName] : null;
  if (lp && lp.isInstancedMesh) targets.push(lp);
  if (!targets.length) return { status: 'no-slot' };
  // the glb's meshes, baked into one frame
  const root = prepModel(gltf.scene, { rotationY: e.rotationY }); root.updateMatrixWorld(true);
  const src = [];
  root.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.attributes.position) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); src.push({ g, mat: o.material }); } });
  if (!src.length) return { status: 'unreadable', src: e.src };
  const mb = new THREE.Box3(); for (const p of src) { p.g.computeBoundingBox(); mb.union(p.g.boundingBox); }
  const mSize = mb.getSize(new THREE.Vector3()), mC = mb.getCenter(new THREE.Vector3());
  if (!(mSize.y > 0)) return { status: 'unreadable', src: e.src };
  const norm = new Map();   // procedural unit-tree geometry → glb parts normalised to it (height, base, centre)
  const pairs = [];
  for (const orig of targets) {
    const og = orig.geometry;
    if (!norm.has(og)) {
      if (!og.boundingBox) og.computeBoundingBox();
      const ob = og.boundingBox, s = (ob.max.y - ob.min.y) / mSize.y * (Number.isFinite(+e.scale) ? +e.scale : 1);
      const M = new THREE.Matrix4().makeTranslation((ob.min.x + ob.max.x) / 2, ob.min.y, (ob.min.z + ob.max.z) / 2)
        .multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(new THREE.Matrix4().makeTranslation(-mC.x, -mb.min.y, -mC.z));
      norm.set(og, src.map((p) => { const g = p.g.clone(); g.applyMatrix4(M); g.computeBoundingBox(); g.computeBoundingSphere(); return { g, mat: p.mat }; }));
    }
    const sibs = norm.get(og).map((p, i) => {
      const sib = new THREE.InstancedMesh(p.g, p.mat, 1);
      sib.instanceMatrix = orig.instanceMatrix;   // shared: placement stays the procedural forest's
      sib.count = orig.count; sib.name = `${orig.name}.glb${i}`;
      sib.matrixAutoUpdate = false; sib.matrix.copy(orig.matrix); sib.matrixWorldNeedsUpdate = true;
      sib.layers.mask = orig.layers.mask; sib.castShadow = orig.castShadow; sib.receiveShadow = orig.receiveShadow;
      sib.frustumCulled = orig.frustumCulled; sib.boundingSphere = orig.boundingSphere; sib.renderOrder = orig.renderOrder;
      orig.parent.add(sib);
      return sib;
    });
    pairs.push({ orig, sibs });
  }
  const sync = () => {
    for (const { orig, sibs } of pairs) {
      const on = orig.count > 0;
      for (const s of sibs) { s.count = orig.count; s.visible = on; s.boundingSphere = orig.boundingSphere; s.layers.mask = orig.layers.mask; }
      orig.visible = false;
    }
  };
  sync();
  return { status: 'loaded', src: e.src, meshes: pairs.length, sync, undo: () => { for (const { orig, sibs } of pairs) { for (const s of sibs) orig.parent && orig.parent.remove(s); orig.visible = orig.count > 0; } } };
}

// ---- entry point (app.js) ------------------------------------------------------------------------------------------
// ctx: { renderer, scene, env, boat, terrain, landmarks, atmosphere, tier, manifest?, fetch?, parseGLB?, parseHDR?, pmrem? }
// → null when nothing is listed, else { report, sync() }
export async function applyAssets(ctx = {}) {
  const _t0 = performance.now();
  const fetchFn = typeof ctx.fetch === 'function' ? ctx.fetch : typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
  if (!fetchFn && !ctx.manifest) return null;
  const manifest = ctx.manifest || await loadManifest(fetchFn);
  if (!manifest) return null;
  const P = plan(manifest, ctx.tier, ctx.fastDev === true);
  if (!Object.keys(P.env).length && !Object.keys(P.models).length) return null;
  const c = { ...ctx, fetch: fetchFn, atm: ctx.atmosphere, opts: ctx };
  const report = { env: {}, models: {} }, syncs = [];
  // HDRI first (one swap of scene.environment per mode, through env.setIBL)
  const ibl = {};
  for (const [k, e] of Object.entries(P.env)) {
    const r = await quiet(() => loadHDRI(k, e, c)) || { status: 'unreadable', src: e.src };
    report.env[k] = { status: r.status, src: r.src, intensity: r.intensity, background: !!r.background };
    if (r.status === 'loaded') { ibl[k] = r.env; if (r.background) ibl[k + 'Background'] = r.background; }
  }
  if ((ibl.day || ibl.night) && ctx.env && typeof ctx.env.setIBL === 'function') {
    const o = {};
    if (ibl.day) { o.day = ibl.day; o.dayBackground = ibl.dayBackground || null; }
    if (ibl.night) { o.night = ibl.night; o.nightBackground = ibl.nightBackground || null; }
    quiet(() => ctx.env.setIBL(o));
  }
  // wait for terrain+landmarks before swapping models (HDRI above already ran in parallel)
  if (ctx.modelsAfter) await Promise.resolve(ctx.modelsAfter);
  c.terrain = ctx.terrain; c.landmarks = ctx.landmarks;   // re-snapshot live getters now that modelsAfter resolved
  // models — all fetches run in parallel; each swap executes as its GLB resolves
  await Promise.all(Object.entries(P.models).map(async ([k, e]) => {
    const url = assetURL(e.src), buf = await fetchBytes(fetchFn, url);
    if (!buf) { report.models[k] = { status: 'missing', src: e.src }; return; }
    const gltf = await quiet(() => parseGLB(buf, url, ctx.renderer, ctx));
    if (!gltf || !gltf.scene) { report.models[k] = { status: 'unreadable', src: e.src }; return; }
    let r = null;
    try {
      r = k === 'hobie14' ? swapBoat(gltf, e, c) : k === 'resort' || k === 'hagadone' ? swapSite(k, gltf, e, c) : swapTrees(k, gltf, e, c);
    } catch (err) { r = { status: 'unreadable', src: e.src }; }
    if (r && r.sync) syncs.push(r.sync);
    report.models[k] = { status: r ? r.status : 'unreadable', src: e.src, ...(r && r.scale ? { scale: r.scale } : {}), ...(r && r.meshes ? { meshes: r.meshes } : {}) };
  }));
  const _elapsed = performance.now() - _t0;
  if (_elapsed > 300) console.log(`[foil load] assets total: ${_elapsed.toFixed(0)} ms`);
  return { report, sync() { for (const f of syncs) f(); } };
}
