// _render_trace.mjs — deterministic render-state trace of the whole app, for before/after "pixel" equivalence
// without a GPU. Boots app.js's start() in node with a recording renderer (same layer/visibility/frustum walk
// three's projectObject does), sails F frames and records, for every render() call: target, camera (layers,
// rounded matrices), renderer state (pixel ratio, size, exposure, tone mapping, shadow-map gate) and the ordered
// draw list (object path + material signature incl. defines and uniform values). At checkpoints it also digests the
// whole scene (every object's transform/flags/material/geometry sample, lights, fog, environment, background).
// Two app dirs that produce the same trace draw the same pixels (same inputs to the same shaders).
//   node _render_trace.mjs DIR [--w 1600 --h 900 --dpr 2 --cores 8 --coarse 0] [--frames 900] [--out trace.json]
//                              [--night 300] (switch to night at that frame) [--planar-dump]
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const DIR = path.resolve(argv[0] && !argv[0].startsWith('--') ? argv[0] : fs.existsSync(path.join(HERE, 'app.js')) ? HERE : path.join(HERE, '..'));
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const W = +opt('w', 1600), H = +opt('h', 900), DPR = +opt('dpr', 2), CORES = +opt('cores', 8), COARSE = +opt('coarse', 0);
const FRAMES = +opt('frames', 900), NIGHT = +opt('night', -1), OUT = opt('out', null), PLANAR_DUMP = argv.includes('--planar-dump');
const STORE = opt('store', null);
const SERVE = argv.includes('--serve');   // serve DIR's own files to fetch (e.g. assets/manifest.json); otherwise every request 404s   // a stored quality choice ('auto'|'high'|'mobile') in the fake localStorage

// deterministic Math.random
let seed = 0x9e3779b9;
Math.random = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// deterministic clocks
let fakeNow = 0; const perf = { now: () => fakeNow };
Object.defineProperty(globalThis, 'performance', { value: perf, configurable: true, writable: true });
Date.now = () => 1.7e12 + fakeNow;

const store = new Map(); if (STORE) store.set('foillab.quality', STORE);
const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const win = { innerWidth: W, innerHeight: H, devicePixelRatio: DPR, location: { search: '', hash: '', reload() {} }, navigator: { hardwareConcurrency: CORES, maxTouchPoints: COARSE ? 5 : 0, userAgent: 'node' },
  addEventListener() {}, performance: perf, requestAnimationFrame() {}, localStorage,
  matchMedia: (q) => ({ matches: /pointer:\s*coarse/.test(q) ? !!COARSE : /hover:\s*none/.test(q) ? !!COARSE : false, addEventListener() {}, removeEventListener() {} }) };
globalThis.window = win;
Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
globalThis.__FOILLAB_NO_AUTOSTART = true;
const warns = []; console.warn = (...a) => warns.push(a.map((x) => (x && x.message) || String(x)).join(' ').slice(0, 160));
const logs = []; const _log = console.log; console.log = (...a) => logs.push(a.map(String).join(' ').slice(0, 160));
const errs = []; console.error = (...a) => errs.push(a.map(String).join(' ').slice(0, 160));
// fetch: nothing is served (no assets present); record every request
const fetches = [];
const miss = { ok: false, status: 404, json: async () => { throw new Error('404'); }, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
globalThis.fetch = async (u) => {
  u = String(u && u.href ? u.href : u); fetches.push(u.replace(/^file:\/\/.*?\/(assets\/)/, '$1'));
  if (!SERVE) return miss;
  let f = null; try { f = u.startsWith('file:') ? fileURLToPath(u) : path.join(DIR, u.replace(/^\.?\//, '')); } catch (e) { f = null; }
  if (!f || !fs.existsSync(f)) return miss;
  const buf = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(buf.toString('utf8')), text: async () => buf.toString('utf8'), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
};

const r6 = (v) => Math.round(v * 1e5) / 1e5;
const hasher = () => crypto.createHash('sha1');
const texId = (t) => (t ? `${t.name || t.constructor.name}:${t.image ? `${t.image.width}x${t.image.height}` : '?'}:${t.isRenderTargetTexture ? 'rt' : ''}` : null);
function valSig(v) {
  if (v == null) return String(v);
  if (typeof v === 'number') return String(r6(v));
  if (typeof v === 'boolean' || typeof v === 'string') return String(v);
  if (v.isTexture) return 'T(' + texId(v) + ')';
  if (v.isColor) return `C(${r6(v.r)},${r6(v.g)},${r6(v.b)})`;
  if (v.isVector2) return `V2(${r6(v.x)},${r6(v.y)})`;
  if (v.isVector3) return `V3(${r6(v.x)},${r6(v.y)},${r6(v.z)})`;
  if (v.isVector4) return `V4(${r6(v.x)},${r6(v.y)},${r6(v.z)},${r6(v.w)})`;
  if (v.isMatrix3 || v.isMatrix4) return 'M(' + Array.from(v.elements, r6).join(',') + ')';
  if (Array.isArray(v)) return '[' + v.map(valSig).join(';') + ']';
  if (ArrayBuffer.isView(v)) { let s = 0; for (let i = 0; i < v.length; i += Math.max(1, v.length >> 8)) s += v[i] * (i + 1); return `A${v.length}:${r6(s)}`; }
  if (typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => k + ':' + valSig(v[k])).join(',') + '}';
  return typeof v;
}
const MAT_KEYS = ['type', 'name', 'side', 'transparent', 'opacity', 'depthWrite', 'depthTest', 'blending', 'toneMapped', 'fog', 'vertexColors', 'alphaTest', 'visible', 'colorWrite', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits',
  'color', 'emissive', 'emissiveIntensity', 'roughness', 'metalness', 'envMapIntensity', 'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'envMap', 'aoMap', 'clearcoat', 'clearcoatRoughness', 'sheen', 'transmission', 'ior', 'thickness', 'specularIntensity', 'flatShading', 'wireframe', 'size', 'sizeAttenuation', 'shadowSide'];
const matCache = new WeakMap();
function matSig(m, frameTag) {
  if (!m) return 'null';
  const h = hasher();
  for (const k of MAT_KEYS) if (k in m) h.update(k + '=' + valSig(m[k]) + ';');
  h.update('defines=' + valSig(m.defines || {}));
  if (m.uniforms) h.update('u=' + valSig(Object.fromEntries(Object.entries(m.uniforms).map(([k, u]) => [k, u && u.value]))));
  if (m.isShaderMaterial || m.isRawShaderMaterial) h.update('src=' + (m.vertexShader || '') + '\n' + (m.fragmentShader || ''));
  if (m.onBeforeCompile && m.onBeforeCompile.toString) h.update('obc=' + m.onBeforeCompile.toString());
  if (m.customProgramCacheKey) h.update('ck=' + m.customProgramCacheKey());
  // patched uniforms that onBeforeCompile hands to the shader live on userData often
  if (m.userData) h.update('ud=' + valSig(Object.fromEntries(Object.entries(m.userData).filter(([, v]) => v && typeof v === 'object' && 'value' in v).map(([k, v]) => [k, v.value]))));
  return h.digest('hex').slice(0, 12);
}
function geoSig(g) {
  if (!g) return 'null';
  const h = hasher();
  for (const [k, a] of Object.entries(g.attributes || {})) h.update(k + valSig(a.array) + 'v' + a.version + ';');
  if (g.index) h.update('i' + valSig(g.index.array));
  h.update(`dr${g.drawRange.start},${g.drawRange.count};gr${g.groups.length}`);
  return h.digest('hex').slice(0, 10);
}
const pathOf = new WeakMap();
function objPath(o) {
  let p = pathOf.get(o); if (p) return p;
  const parts = []; let x = o;
  while (x && x.parent) { parts.push(x.parent.children.indexOf(x) + ':' + (x.name || x.type)); x = x.parent; }
  p = parts.reverse().join('/'); return p;
}
function objSig(o) {
  const h = hasher();
  h.update(objPath(o) + '|' + valSig(o.matrixWorld) + '|L' + o.layers.mask + '|cs' + o.castShadow + '|rs' + o.receiveShadow + '|fc' + o.frustumCulled + '|ro' + o.renderOrder);
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  h.update('|m' + mats.map((m) => matSig(m)).join(','));
  h.update('|g' + geoSig(o.geometry));
  if (o.isInstancedMesh) { h.update('|n' + o.count + valSig(o.instanceMatrix && o.instanceMatrix.array) + (o.instanceColor ? valSig(o.instanceColor.array) : '')); }
  if (o.customDepthMaterial) h.update('|cd' + matSig(o.customDepthMaterial));
  return h.digest('hex').slice(0, 12);
}

// ---- recording renderer (perf_audit's proxy, plus state capture) ----
const trace = { frames: [], digests: [], fetches, warns, errs };
let frame = null, scene = null;
let pr = 1, size = { w: W, h: H }, curRT = null;
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
const target = {
  isWebGLRenderer: true,
  shadowMap: { enabled: false, autoUpdate: true, needsUpdate: false, type: null },
  capabilities: { isWebGL2: true, maxVertexTextures: 16, maxTextures: 16, maxTextureSize: 16384, precision: 'highp', logarithmicDepthBuffer: false, getMaxAnisotropy: () => 16, getMaxPrecision: () => 'highp' },
  extensions: { has: () => true, get: () => ({}), init() {} },
  domElement: { style: {}, clientWidth: W, clientHeight: H, addEventListener() {}, removeEventListener() {}, getRootNode() { return this; }, ownerDocument: { addEventListener() {}, removeEventListener() {} }, setPointerCapture() {}, releasePointerCapture() {} },
  toneMappingExposure: 1, toneMapping: 0, autoClear: true, autoClearColor: true, autoClearDepth: true, xr: { enabled: false, isPresenting: false },
  info: { render: {}, memory: {}, programs: [], autoReset: true, reset() {} }, properties: { get: () => ({}) },
  outputColorSpace: 'srgb', localClippingEnabled: false, clippingPlanes: [],
  getContext() { return { getExtension: () => null, getParameter: () => 0, canvas: {} }; },
  setPixelRatio(v) { pr = v; if (frame) frame.ev.push('pr=' + v); }, getPixelRatio() { return pr; },
  setSize(w, h) { size = { w, h }; if (frame) frame.ev.push(`size=${w}x${h}`); }, getSize(v) { return v.set(size.w, size.h); },
  getDrawingBufferSize(v) { return v.set(Math.floor(size.w * pr), Math.floor(size.h * pr)); },
  setRenderTarget(rt) { curRT = rt; }, getRenderTarget() { return curRT; },
  getActiveCubeFace() { return 0; }, getActiveMipmapLevel() { return 0; },
  getClearColor(c) { return c && c.setRGB ? c.setRGB(0, 0, 0) : c; }, getClearAlpha() { return 1; },
  clear(c, d, s) { if (frame) frame.ev.push(`clear${+!!c}${+!!d}${+!!s}@${rtName(curRT)}`); },
  clearDepth() { if (frame) frame.ev.push('clearDepth@' + rtName(curRT)); },
  render(sc, cam) {
    const sm = target.shadowMap, shadow = !!(sm.enabled && (sm.autoUpdate || sm.needsUpdate));
    if (shadow) sm.needsUpdate = false;
    const st = `pr${pr}|${size.w}x${size.h}|exp${r6(target.toneMappingExposure)}|tm${target.toneMapping}|sm${+sm.enabled}${sm.type}${+shadow}|ac${+target.autoClear}`;
    if (sc !== scene) { if (frame) frame.ev.push(`aux:${auxName(sc)}@${rtName(curRT)}|${st}`); return; }
    if (sc.matrixWorldAutoUpdate !== false) sc.updateMatrixWorld();
    if (cam.parent === null && cam.matrixWorldAutoUpdate !== false) cam.updateMatrixWorld();
    pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
    const items = [];
    (function walk(o) {
      if (o.visible === false) return;
      if (o.layers.test(cam.layers) && (o.isMesh || o.isPoints || o.isLine || o.isSprite)) {
        if (!o.frustumCulled || (o.isSprite ? frustum.intersectsSprite(o) : frustum.intersectsObject(o))) items.push(o);
      }
      for (const c of o.children) walk(c);
    })(sc);
    const camSig = `${cam.name || cam.type}|L${cam.layers.mask}|P${valSig(cam.projectionMatrix)}|W${valSig(cam.matrixWorld)}`;
    const env = `env:${texId(sc.environment)}|bg:${sc.background ? (sc.background.isColor ? valSig(sc.background) : texId(sc.background)) : null}|fog:${sc.fog ? sc.fog.type + valSig(sc.fog.color) + r6(sc.fog.density ?? sc.fog.near) : null}|bgi${r6(sc.backgroundIntensity ?? 1)}`;
    const h = hasher(); for (const o of items) h.update(objSig(o));
    // lights
    const lh = hasher(); sc.traverse((o) => { if (o.isLight) lh.update(objPath(o) + o.visible + valSig(o.color) + r6(o.intensity) + o.castShadow + (o.shadow ? valSig(o.shadow.mapSize) + r6(o.shadow.bias) + r6(o.shadow.normalBias) + valSig(o.shadow.camera.projectionMatrix) : '') + valSig(o.matrixWorld) + (o.groundColor ? valSig(o.groundColor) : '') + (o.distance ?? '') + (o.decay ?? '')); });
    if (frame) {
      frame.ev.push(`R@${rtName(curRT)}|${st}|${camSig.length > 0 ? hasher().update(camSig).digest('hex').slice(0, 10) : ''}|${env}|n${items.length}|${h.digest('hex').slice(0, 12)}|lights${lh.digest('hex').slice(0, 8)}`);
      if (PLANAR_DUMP && cam.name === 'env.reflCam' && frame.i === FRAMES - 1) trace.planarItems = items.map((o) => planarInfo(o, cam));
      if (frame.detail) frame.detail.push({ rt: rtName(curRT), cam: cam.name || cam.type, layers: cam.layers.mask, items: items.map((o) => objPath(o) + '#' + objSig(o)) });
    }
  },
};
function rtName(rt) { return rt ? `${rt.texture && rt.texture.name || 'rt'}:${rt.width}x${rt.height}` : 'screen'; }
function auxName(sc) { const names = []; sc.traverse((o) => { if ((o.isMesh || o.isPoints) && names.length < 2) names.push(o.name || (o.material && (o.material.name || o.material.type))); }); return names.join('+') || 'scene'; }
const _b = new THREE.Box3(), _s = new THREE.Sphere();
function planarInfo(o, cam) {
  _b.setFromObject(o, false);
  const d = _b.distanceToPoint(cam.position);
  return { path: objPath(o), name: o.name, minY: r6(_b.min.y), maxY: r6(_b.max.y), dist: Math.round(d), fc: o.frustumCulled, inst: o.isInstancedMesh ? o.count : 0, L: o.layers.mask };
}
const noop = () => undefined;
const renderer = new Proxy(target, { get(t, k) { if (k in t) return t[k]; if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined; return noop; } });

// ---- terrain data ----
const { decodePNG } = await import(pathToFileURL(path.join(HERE, '_terr_png.mjs')).href);
const tdata = { far: decodePNG(path.join(DIR, 'assets/cda-far.png')), mid: decodePNG(path.join(DIR, 'assets/cda-mid.png')), near: decodePNG(path.join(DIR, 'assets/cda-near.png')) };
const appMod = await import(pathToFileURL(path.join(DIR, 'app.js')).href);
const wrapTerrain = async () => { const m = await import(pathToFileURL(path.join(DIR, 'terrain.js')).href); return { ...m, createTerrain: (s, o) => m.createTerrain(s, { ...o, data: tdata }) }; };
const stubUI = () => new Proxy({}, { get: (t, k) => (k === 'then' ? undefined : (t[k] ||= () => {})) });
const host = { clientWidth: W, clientHeight: H, appendChild() {} };
frame = { i: -1, ev: [] };
const app = appMod.start({ renderer, window: win, document: { getElementById: () => host, createElement: () => ({ style: {} }), body: { appendChild() {} } }, host, createUI: () => stubUI(), loop: false, modules: { terrain: wrapTerrain } });
scene = app.scene;
await app.ready;
for (let k = 0; k < 20; k++) await new Promise((r) => setTimeout(r, 0));   // let late loaders (buoys, assets) settle
trace.boot = frame.ev; frame = null;
function digest(label) {
  const h = hasher(); let n = 0;
  scene.traverse((o) => { h.update(objPath(o) + '|' + o.visible + '|' + (o.isMesh || o.isPoints || o.isLine || o.isSprite ? objSig(o) : valSig(o.matrixWorld) + o.layers.mask)); n++; });
  h.update(`env:${texId(scene.environment)}|bg:${scene.background ? texId(scene.background) || valSig(scene.background) : null}|fog:${scene.fog ? valSig({ c: scene.fog.color, d: scene.fog.density, n: scene.fog.near, f: scene.fog.far }) : null}`);
  trace.digests.push({ label, objects: n, sha: h.digest('hex') });
}
digest('ready');
for (let i = 0; i < FRAMES; i++) {
  if (i === NIGHT) app.applyLook('night');
  frame = { i, ev: [], detail: i === FRAMES - 1 || i === 0 ? [] : null };
  fakeNow += 1000 / 60;
  app.tick(1 / 60);
  trace.frames.push(frame);
  if (i % 300 === 299) digest('frame' + i);
}
frame = null;
trace.final = { pixelRatio: pr, size, exposure: r6(target.toneMappingExposure), shadowMapType: target.shadowMap.type, perf: app.perf && app.perf.dropped, lights: [] };
trace.meta = { quality: app.quality ?? null, tier: app.tier ?? null, assets: app.assets ? (app.assets.report || true) : null };
scene.traverse((o) => { if (o.isLight) trace.final.lights.push({ name: o.name, type: o.type, intensity: r6(o.intensity), castShadow: o.castShadow, map: o.shadow ? o.shadow.mapSize.x : null }); });
trace.final.post = app.post ? { enabled: app.post.enabled, quality: app.post.quality } : null;
trace.final.planarOn = app.env.planarOn;
const json = JSON.stringify(trace);
if (OUT) fs.writeFileSync(OUT, json);
const sha = crypto.createHash('sha1').update(JSON.stringify({ boot: trace.boot, frames: trace.frames.map((f) => f.ev), digests: trace.digests, final: trace.final })).digest('hex');
_log(JSON.stringify({ sha, frames: trace.frames.length, renders: trace.frames.reduce((a, f) => a + f.ev.filter((e) => e.startsWith('R@')).length, 0), final: trace.final, meta: trace.meta, fetches, warns: warns.length, errs: errs.length }));
process.exit(0);
