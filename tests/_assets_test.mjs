// _assets_test.mjs — the drop-in asset pipeline (assetLoader.js) and the quality tiers (quality.js), in node.
// Boots the real app with a recording renderer and serves in-memory files: a real Radiance .hdr (parsed by three's
// RGBELoader) and a real binary .glb (parsed by three's GLTFLoader; no Draco/KTX2 in it, since their decoders need
// a browser). The PMREM bake is stubbed (no GPU). Checks every swap, the fallbacks and the far-pass background.
//   node _assets_test.mjs [DIR]
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.argv[2] || (fs.existsSync(path.join(HERE, 'app.js')) ? HERE : path.join(HERE, '..')));
let failures = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) failures++; };

// ---- quality.js -----------------------------------------------------------------------------------------------
const Q = await import(pathToFileURL(path.join(DIR, 'quality.js')).href);
const W = (o = {}) => ({ innerWidth: 1600, devicePixelRatio: 2, navigator: { hardwareConcurrency: 8 }, location: { search: '', hash: '' }, matchMedia: (q) => ({ matches: /coarse/.test(q) && !!o.coarse }), localStorage: o.ls, ...o });
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
ok(Q.resolveQuality(W()).tier === 'high' && Q.resolveQuality(W()).pixelRatio === 1.5, 'desktop (fine pointer, 1600 px, 8 cores) → High, pixel ratio 1.5 (perf audit cap)');
ok(Q.resolveQuality(W({ coarse: true })).tier === 'mobile', 'coarse pointer → Mobile');
ok(Q.resolveQuality(W({ innerWidth: 700 })).tier === 'mobile', 'viewport < 820 px → Mobile');
ok(Q.resolveQuality(W({ navigator: { hardwareConcurrency: 4 } })).tier === 'mobile', '≤ 4 cores → Mobile');
ok(Q.resolveQuality(W({ coarse: true, devicePixelRatio: 3 })).pixelRatio === 1.25 && Q.resolveQuality(W({ coarse: true, devicePixelRatio: 3 })).maxPixelRatio === 1.5, 'Mobile starts at 1.25, capped at 1.5');
ok(Q.resolveQuality(W({ coarse: true, devicePixelRatio: 3 })).quality === 'low', "Mobile runs the modules' existing 'low' path");
{ const ls = mem(); const w = W({ ls, coarse: true }); Q.saveChoice(w, 'high'); ok(Q.resolveQuality(w).tier === 'high' && ls.m.get(Q.QUALITY_KEY) === 'high', 'a stored High wins over Auto'); Q.saveChoice(w, 'auto'); ok(!ls.m.has(Q.QUALITY_KEY) && Q.resolveQuality(w).tier === 'mobile', 'Auto clears the stored choice'); }
ok(Q.resolveQuality(W({ location: { search: '', hash: '#quality=mobile' } })).tier === 'mobile', '#quality=mobile in the URL');
{ const w = W(); w.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } }; ok(Q.resolveQuality(w).choice === 'auto' && Q.saveChoice(w, 'high') === false, 'blocked storage: Auto, save reports false (app falls back to #quality=)'); }

// ---- fake files ---------------------------------------------------------------------------------------------------
function hdrFile(w, h, fn) {   // flat (non-RLE) Radiance RGBE
  const head = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`, 'latin1');
  const px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y), m = Math.max(r, g, b, 1e-9), e = Math.ceil(Math.log2(m)), sc = 256 / Math.pow(2, e), i = (y * w + x) * 4;
    px[i] = Math.min(255, r * sc); px[i + 1] = Math.min(255, g * sc); px[i + 2] = Math.min(255, b * sc); px[i + 3] = e + 128;
  }
  return Buffer.concat([head, px]);
}
function glbBox(sx, sy, sz, y0 = 0) {   // one indexed box mesh, base at y0
  const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(0, y0 + sy / 2, 0);
  const pos = Buffer.from(new Float32Array(g.attributes.position.array).buffer), idx = Buffer.from(new Uint16Array(g.index.array).buffer);
  const pad = (b, v = 0) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, v)]);
  const bin = pad(Buffer.concat([pad(pos), idx]));
  g.computeBoundingBox(); const bb = g.boundingBox;
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'part' }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.5, 0.4, 1] } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.length }, { buffer: 0, byteOffset: pad(pos).length, byteLength: idx.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: g.attributes.position.count, type: 'VEC3', min: bb.min.toArray(), max: bb.max.toArray() }, { bufferView: 1, componentType: 5123, count: g.index.count, type: 'SCALAR' }] };
  const js = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const hdr = Buffer.alloc(12); hdr.writeUInt32LE(0x46546c67, 0); hdr.writeUInt32LE(2, 4); hdr.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (b, t) => { const h = Buffer.alloc(8); h.writeUInt32LE(b.length, 0); h.writeUInt32LE(t, 4); return Buffer.concat([h, b]); };
  return Buffer.concat([hdr, ch(js, 0x4e4f534a), ch(bin, 0x004e4942)]);
}
const FILES = {
  'env/sunset.hdr': hdrFile(64, 32, (x, y) => (y < 16 ? [2.0, 1.6, 1.2] : [0.3, 0.25, 0.2])),
  'env/night.hdr': hdrFile(32, 16, () => [0.02, 0.03, 0.05]),
  'models/hobie14.glb': glbBox(8, 1.2, 4),          // 8 m long: must be scaled to the 4.28 m hulls
  'models/pine_a.glb': glbBox(3, 20, 3),            // 20 m tall: normalised to the unit tree
  'models/resort.glb': glbBox(40, 80, 90),
};

// ---- boot the app (recording renderer, as in _render_trace) ----------------------------------------------------------
const perf = { now: () => fakeNow }; let fakeNow = 0;
const win = { innerWidth: 1600, innerHeight: 900, devicePixelRatio: 2, location: { search: '', hash: '', reload() {} }, navigator: { hardwareConcurrency: 8 }, addEventListener() {}, performance: perf, requestAnimationFrame() {}, matchMedia: () => ({ matches: false }) };
globalThis.window = win; globalThis.__FOILLAB_NO_AUTOSTART = true;
const warns = []; console.warn = (...a) => warns.push(a.map(String).join(' ').slice(0, 160));
const errs = []; console.error = (...a) => errs.push(a.map(String).join(' ').slice(0, 160));
const fetched = [];
const fetchFn = async (u) => {
  u = String(u); const k = u.replace(/^.*?\/assets\//, ''); fetched.push(k);
  const b = FILES[k];
  return b ? { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), json: async () => JSON.parse(b.toString()) } : { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0), json: async () => { throw new Error('404'); } };
};
const renders = [];
// a subtree's box in `frame`'s own frame (mesh boxes carried through the relative transform: exact for boxes)
const localBox = (root, frame) => { frame.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(frame.matrixWorld).invert(), b = new THREE.Box3(), t = new THREE.Box3(), m = new THREE.Matrix4();
  root.traverse((o) => { if (o.isMesh) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.union(t.copy(o.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld))); } }); return b; };
let pr = 1, size = { w: 1600, h: 900 }, curRT = null;
const target = {
  isWebGLRenderer: true, shadowMap: { enabled: false, autoUpdate: true, needsUpdate: false, type: null },
  capabilities: { isWebGL2: true, maxVertexTextures: 16, maxTextures: 16, maxTextureSize: 16384, precision: 'highp', getMaxAnisotropy: () => 16, getMaxPrecision: () => 'highp' },
  extensions: { has: () => true, get: () => ({}), init() {} },
  domElement: { style: {}, clientWidth: 1600, clientHeight: 900, addEventListener() {}, removeEventListener() {}, getRootNode() { return this; }, ownerDocument: { addEventListener() {}, removeEventListener() {} }, setPointerCapture() {}, releasePointerCapture() {} },
  toneMappingExposure: 1, toneMapping: 0, autoClear: true, xr: { enabled: false, isPresenting: false }, info: { render: {}, memory: {}, programs: [], autoReset: true, reset() {} }, properties: { get: () => ({}) },
  outputColorSpace: 'srgb', getContext() { return { getExtension: () => null, getParameter: () => 0, canvas: {} }; },
  setPixelRatio(v) { pr = v; }, getPixelRatio() { return pr; }, setSize(w, h) { size = { w, h }; }, getSize(v) { return v.set(size.w, size.h); },
  getDrawingBufferSize(v) { return v.set(size.w * pr, size.h * pr); }, setRenderTarget(rt) { curRT = rt; }, getRenderTarget() { return curRT; },
  getClearColor(c) { return c && c.setRGB ? c.setRGB(0, 0, 0) : c; }, getClearAlpha() { return 1; }, clear() {}, clearDepth() {},
  render(sc, cam) { if (sc !== globalThis.__appScene) return; renders.push({ cam: cam.name || (cam.layers.mask === 2 ? 'far' : 'cam' + cam.layers.mask), bg: sc.background, rt: curRT, domes: ['env.sky', 'atm.sky'].map((n) => { const o = sc.getObjectByName(n); return o ? o.visible : null; }) }); },
};
const renderer = new Proxy(target, { get(t, k) { if (k in t) return t[k]; if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined; return () => undefined; } });
const { decodePNG } = await import(pathToFileURL(path.join(HERE, '_terr_png.mjs')).href);
const tdata = { far: decodePNG(path.join(DIR, 'assets/cda-far.png')), mid: decodePNG(path.join(DIR, 'assets/cda-mid.png')), near: decodePNG(path.join(DIR, 'assets/cda-near.png')) };
const appMod = await import(pathToFileURL(path.join(DIR, 'app.js')).href);
const wrapTerrain = async () => { const m = await import(pathToFileURL(path.join(DIR, 'terrain.js')).href); return { ...m, createTerrain: (s, o) => m.createTerrain(s, { ...o, data: tdata }) }; };
const stubUI = () => new Proxy({}, { get: (t, k) => (k === 'then' ? undefined : (t[k] ||= () => {})) });
const host = { clientWidth: 1600, clientHeight: 900, appendChild() {} };
const pmremMade = [];
const pmrem = (tex) => { const t = new THREE.Texture(); t.image = { width: 3 * 256, height: 4 * 256 }; t.name = 'stub-pmrem'; t.userData.from = tex.name; pmremMade.push(t); return t; };
const manifest = { env: { day: { src: 'env/sunset.hdr', intensity: 'auto', background: true }, night: true },
  models: { hobie14: true, pine_a: { src: 'models/pine_a.glb', mobile: true }, pine_b: true /* no file: must stay procedural */, resort: true, hagadone: null } };
const app = appMod.start({ renderer, window: win, document: { getElementById: () => host, createElement: () => ({ style: {} }), body: { appendChild() {} } }, host, createUI: () => stubUI(), loop: false,
  modules: { terrain: wrapTerrain }, assetManifest: manifest, fetch: fetchFn, assetOptions: { pmrem } });
globalThis.__appScene = app.scene;
await app.ready;
// snapshot the procedural state the swaps must leave alone or restore
const lm = app.landmarks, terr = app.terrain;
const firsBefore = terr._debug.treeMeshes().filter((m) => /\.fir\d\./.test(m.name)).map((m) => [m.visible, m.count]);
const resortRanges = (() => { lm.hideSite('resort'); const b = lm.siteBox('resort'); lm.showSite('resort'); return b; })();
const facadeIdx = lm._debug.parts()['landmarks.resortFacade'].geometry.index.array.slice();
await app.assetsReady;
for (let i = 0; i < 4; i++) { fakeNow += 16; app.tick(1 / 60); }
const rep = app.assets && app.assets.report;
console.log(JSON.stringify(rep));
ok(!!rep, 'assets applied');
ok(rep.env.day.status === 'loaded' && rep.env.night.status === 'loaded', 'day + night HDRI loaded (RGBELoader)');
ok(rep.models.hobie14.status === 'loaded' && rep.models.pine_a.status === 'loaded' && rep.models.resort.status === 'loaded', 'boat, pine and resort glb loaded (GLTFLoader)');
ok(rep.models.pine_b.status === 'missing' && !('hagadone' in rep.models), 'missing pine_b reported as missing; null hagadone never requested');
ok(!fetched.includes('models/hagadone.glb'), 'no request for an entry left null');
// HDRI
const dayIBL = pmremMade.find((t) => t.userData.from === 'assets.hdri.day'), nightIBL = pmremMade.find((t) => t.userData.from === 'assets.hdri.night');
ok(app.scene.environment === dayIBL, 'day: scene.environment = the day HDRI');
ok(rep.env.day.intensity > 0 && rep.env.day.intensity !== 1, `day intensity calibrated to the procedural sky (×${rep.env.day.intensity})`);
const lastFrame = renders.slice(-4);
const fi = renders.map((r) => r.cam).lastIndexOf('far'), far = renders[fi], near = renders[fi + 1];
ok(far && far.bg && far.bg.isTexture && far.domes.every((d) => d !== true), 'far pass: HDRI background, sky domes hidden'); if (!(far && far.bg && far.domes.every((d) => d !== true))) console.log('   far:', far && { bg: !!far.bg, domes: far.domes }, renders.slice(-8).map((r) => r.cam));
ok(near && near.bg == null, 'near pass: no background (the far pass shows through)');
ok(app.scene.background == null && (app.scene.getObjectByName('atm.sky') || {}).visible !== false, 'background and sky domes restored after the frame');
app.applyLook('night'); for (let i = 0; i < 3; i++) { fakeNow += 16; app.tick(1 / 60); }
ok(app.scene.environment === nightIBL, 'night: scene.environment = the night HDRI');
app.applyLook('day'); for (let i = 0; i < 2; i++) { fakeNow += 16; app.tick(1 / 60); }
ok(app.scene.environment === dayIBL, 'back to day: the day HDRI again');
// boat
const hull = app.boat.group.getObjectByName('hullGLB'), hs = app.boat.group.getObjectByName('hullStbd');
ok(hull && !hs.visible && !app.boat.group.getObjectByName('tramp').visible, 'boat: glb in, hulls + trampoline hidden');
{ const b = localBox(hull, app.boat.group); const s = b.getSize(new THREE.Vector3());
  ok(Math.abs(s.x - 4.28) < 0.02 && Math.abs(b.min.y) < 0.02 && Math.abs(b.max.x + b.min.x) < 0.02, `boat glb fitted to the hull length (${s.x.toFixed(3)} m, base y ${b.min.y.toFixed(3)})`);
  let sh = true; hull.traverse((o) => { if (o.isMesh && !(o.castShadow && o.receiveShadow)) sh = false; }); ok(sh, 'boat glb casts + receives shadows like the hulls');
  let refr = false; hull.traverse((o) => { if (o.isMesh && o.layers.isEnabled(app.env.REFR_LAYER)) refr = true; }); ok(refr, 'boat glb in the refraction pre-pass (underwater look)'); }
ok(app.boat.group.getObjectByName('mainsail').visible && app.boat.group.getObjectByName('mast').visible, 'sails and mast stay procedural');
// trees
const pond = terr._debug.treeMeshes().filter((m) => /\.ponderosa[1-4]\./.test(m.name));
const sibs = pond.map((m) => m.parent.children.filter((c) => c.name.startsWith(m.name + '.glb')));
ok(pond.length > 0 && pond.every((m, i) => !m.visible && sibs[i].length === 1), `ponderosa tiles (variants 1-4): ${pond.length} hidden, one glb sibling each`);
ok(pond.every((m, i) => sibs[i][0].instanceMatrix === m.instanceMatrix && sibs[i][0].count === m.count && sibs[i][0].boundingSphere === m.boundingSphere), 'siblings share the instance matrices, count and culling sphere');
ok(pond.every((m, i) => sibs[i][0].layers.mask === m.layers.mask && sibs[i][0].castShadow === m.castShadow), 'siblings keep layers and shadow flags');
{ const sg = sibs[0][0].geometry, og = pond[0].geometry; sg.computeBoundingBox(); og.computeBoundingBox(); ok(Math.abs((sg.boundingBox.max.y - sg.boundingBox.min.y) - (og.boundingBox.max.y - og.boundingBox.min.y)) < 1e-4 && Math.abs(sg.boundingBox.min.y - og.boundingBox.min.y) < 1e-4, 'glb tree normalised to the unit tree (height, base)'); }
ok(terr._debug.treeMeshes().filter((m) => /\.ponderosa0\./.test(m.name)).every((m) => m.visible === (m.count > 0)), 'variant 0 (distant) ponderosas stay procedural');
const firsAfter = terr._debug.treeMeshes().filter((m) => /\.fir\d\./.test(m.name)).map((m) => [m.visible, m.count]);
ok(JSON.stringify(firsAfter) === JSON.stringify(firsBefore), 'firs (pine_b missing) untouched');
const lp = lm._debug.parts()['landmarks.pines'];
ok(lp && !lp.visible && lp.parent.children.some((c) => c.name === 'landmarks.pines.glb0'), 'landmark pines swapped too');
// a terrain rewrite of the instance buffers (clearTrees) must carry over to the glb siblings
terr.clearTrees([{ x: 0, z: 0, hx: 1, hz: 1, ang: 0, r: 1 }]); fakeNow += 16; app.tick(1 / 60);
ok(pond.every((m, i) => !m.visible && sibs[i][0].count === m.count), 'after a tree rewrite: siblings follow, procedural tiles stay hidden');
// resort
const facade = lm._debug.parts()['landmarks.resortFacade'].geometry.index.array;
let zeroed = 0, changedOutside = 0; for (let i = 0; i < facade.length; i++) { if (facade[i] !== facadeIdx[i]) { if (facade[i] === 0) zeroed++; else changedOutside++; } }
ok(zeroed > 0 && changedOutside === 0, `resort: ${zeroed} facade indices degenerated, nothing else touched`);
const rw = lm.group.getObjectByName('landmarks.glb.resort');
{ const b = localBox(rw, lm.group);
  ok(rw && b.min.y > resortRanges.min.y - 0.01 && b.max.x <= resortRanges.max.x + 0.01 && b.min.x >= resortRanges.min.x - 0.01 && b.max.z <= resortRanges.max.z + 0.01 && b.min.z >= resortRanges.min.z - 0.01, 'resort glb sits inside the procedural resort footprint');
  let l1 = true; rw.traverse((o) => { if (o.isMesh && !o.layers.isEnabled(1)) l1 = false; }); ok(l1, 'resort glb on the far-pass layer too'); }
lm.showSite('resort');
ok(lm._debug.parts()['landmarks.resortFacade'].geometry.index.array.every((v, i) => v === facadeIdx[i]), 'showSite restores the procedural resort exactly');
ok(!!lm.siteBox('hagadone') && lm.sites.includes('hagadone'), 'hagadone slot found (for a later glb)');
// NO_REFLECT layer: off by default, and the main camera keeps its mask
ok(app.camera.layers.mask === 1, 'main camera layers unchanged (nothing on the no-reflect layer)');
ok(errs.length === 0, `no console errors (${errs.length})`);
ok(warns.length === 0, `no console warnings (${warns.length}${warns.length ? ': ' + warns[0] : ''})`);

// ---- Mobile tier: trees skipped unless asked, and a manifest of nulls loads nothing ---------------------------------
const AL = await import(pathToFileURL(path.join(DIR, 'assetLoader.js')).href);
const pm = AL.plan({ models: { pine_a: true, pine_b: { mobile: true }, hobie14: true, resort: { mobile: false } } }, 'mobile');
ok(!pm.models.pine_a && !!pm.models.pine_b && !!pm.models.hobie14 && !pm.models.resort, 'Mobile: trees off by default, "mobile" flags honoured');
ok(Object.keys(AL.plan({ env: { day: null, night: null }, models: { hobie14: null } }, 'high').models).length === 0 && (await AL.applyAssets({ manifest: { env: { day: null } }, fetch: fetchFn })) === null, 'all-null manifest: nothing planned, nothing applied');
ok((await AL.applyAssets({ fetch: async () => ({ ok: false, status: 404 }) })) === null, 'no manifest (404): nothing applied');
console.log(failures ? `\n${failures} FAILED` : '\nall assets/quality checks passed');
process.exit(failures ? 1 : 0);
