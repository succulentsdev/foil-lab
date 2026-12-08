// extract_terrain.mjs — runs the web build's createTerrain() in Node and bakes everything it builds for Unity:
//   <assets>/Data/Baked/terrain/terrain-<quality>.bytes   gzip of the binary layout below (TerrainBake.cs reads it)
//   <assets>/Tests/EditMode/Golden/TerrainBake.txt         per-mesh counts and FNV-1a hashes of every array
//   <assets>/Tests/EditMode/Golden/TerrainQueries.txt      heightAt / isWater / distanceToShore / beachAt samples
// three.js is three r160's real source (stub/three-terrain.mjs), so the geometry, instance matrices and colours are the
// browser's own arrays. terrain.js goes down its browser path (fetch + createImageBitmap + OffscreenCanvas for the DEMs,
// the baked shore field, the lidar trees), emulated here on file: URLs; the DEM PNGs are decoded byte-exact, which is
// what a canvas returns for these opaque 8-bit RGB images with colorSpaceConversion 'none'.
// Run from the repo root:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_terrain.mjs [high|low]
//
// Layout (little-endian). str = u16 byte length + UTF-8.
//   "FLTB" u32 version(1) str quality u32 meshCount
//   mesh: str name, u8 kind (0 Mesh, 1 InstancedMesh, 2 Points), u32 flags (1 frustumCulled, 2 castShadow,
//         4 receiveShadow, 8 nearOnly, 16 noReflect, 32 ridgeTrees), i32 renderOrder, f32[16] matrix (column-major,
//         relative to the terrain group, web frame), u16 materialIndex,
//         u8 attrCount × { str name, u8 type (0 f32, 1 u8, 2 u16, 3 u32, 4 i8, 5 i16, 6 i32), u8 itemSize,
//                          u8 normalized, u8 instanced (meshPerAttribute, 0 = per vertex), u32 count, data },
//         u8 indexType (0 none, 2 u16, 3 u32), u32 indexCount, data,
//         u32 groupCount × { u32 start, u32 count, u32 materialIndex },
//         kind 1: u32 instanceCount, f32[16 × n] instanceMatrix, u8 hasColor, f32[3 × n] instanceColor
//   u16 materialCount × str json (type, key, color, roughness, metalness, envMapIntensity, side, vertexColors,
//         flatShading, transparent, opacity, depthWrite, blending, name; ShaderMaterial: its numeric uniforms)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync, inflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab');
const quality = process.argv[2] === 'low' ? 'low' : 'high';

// ---- browser loaders on file: URLs ----------------------------------------------------------------
function decodePng(buf) { // 8-bit RGB / RGBA, non-interlaced -> RGBA (A = 255 for RGB)
  let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) {
    const n = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12] !== 0 || (ct !== 2 && ct !== 6)) throw new Error('decodePng: need 8-bit RGB(A), non-interlaced'); }
    else if (t === 'IDAT') idat.push(d);
    else if (t === 'IEND') break;
    p += 12 + n;
  }
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8ClampedArray(w * h * 4), cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = raw[s + i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2]; out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255; }
    prev.set(cur);
  }
  return { w, h, rgba: out };
}
const netFetch = globalThis.fetch;
globalThis.fetch = async (u) => {
  const url = new URL(String(u));
  if (url.protocol !== 'file:') return netFetch(u);
  try { return new Response(readFileSync(url)); } catch (e) { return new Response(null, { status: 404 }); }
};
globalThis.createImageBitmap = async (blob) => { const im = decodePng(Buffer.from(await blob.arrayBuffer())); return { width: im.w, height: im.h, _im: im, close() {} }; };
globalThis.OffscreenCanvas = class {
  constructor(w, h) { this.width = w; this.height = h; }
  getContext() { const cv = this; return { drawImage(b) { cv._im = b._im; }, getImageData(x, y, w, h) { return { width: w, height: h, data: cv._im.rgba }; } }; }
};

// ---- build ---------------------------------------------------------------------------------------------
const T = await import(pathToFileURL(path.join(repo, 'terrain.js')).href);
const terrain = T.createTerrain(null, { quality, resort: false });
if (!(await terrain.ready)) throw new Error('createTerrain did not build');
if (!terrain.shoreField.ready) throw new Error('baked shore field not applied');
const group = terrain.group;
group.updateMatrixWorld(true);

// ---- write -----------------------------------------------------------------------------------------------
const chunks = []; let size = 0;
const put = (b) => { chunks.push(b); size += b.length; };
const u8 = (v) => put(Buffer.from([v & 255]));
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); put(b); };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); put(b); };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); put(b); };
const str = (s) => { const b = Buffer.from(s, 'utf8'); u16(b.length); put(b); };
const raw = (ta) => put(Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength));
const TYPES = [Float32Array, Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array];
const typeOf = (a) => { const i = TYPES.findIndex((C) => a instanceof C); if (i < 0) throw new Error('array type ' + a.constructor.name); return i; };
const fnv = (ta) => { const b = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619); } return h >>> 0; };

const meshes = []; group.traverse((o) => { if (o !== group && (o.isMesh || o.isPoints)) meshes.push(o); });
const mats = []; const matIndex = (m) => { let i = mats.indexOf(m); if (i < 0) { i = mats.length; mats.push(m); } return i; };
const golden = [`# terrain-${quality}: createTerrain() bake, ${meshes.length} meshes. name kind | attr:type:itemSize:count:fnv ... | index:count:fnv | inst:count:fnvM:fnvC`];

put(Buffer.from('FLTB', 'latin1')); u32(1); str(quality); u32(meshes.length);
for (const o of meshes) {
  const g = o.geometry, kind = o.isInstancedMesh ? 1 : o.isPoints ? 2 : 0, ud = o.userData || {};
  const flags = (o.frustumCulled ? 1 : 0) | (o.castShadow ? 2 : 0) | (o.receiveShadow ? 4 : 0) | (ud.nearOnly ? 8 : 0) | (ud.noReflect ? 16 : 0) | (ud.ridgeTrees ? 32 : 0);
  str(o.name); u8(kind); u32(flags); i32(o.renderOrder || 0);
  raw(new Float32Array(o.matrixWorld.elements));
  const m = Array.isArray(o.material) ? o.material : [o.material];
  u16(matIndex(m[0]));
  const line = [o.name, kind, '|'];
  const names = Object.keys(g.attributes);
  u8(names.length);
  for (const n of names) {
    const a = g.attributes[n];
    if (a.isInterleavedBufferAttribute) throw new Error('interleaved attribute ' + n);
    const arr = a.array;
    str(n); u8(typeOf(arr)); u8(a.itemSize); u8(a.normalized ? 1 : 0); u8(a.isInstancedBufferAttribute ? (a.meshPerAttribute || 1) : 0); u32(a.count);
    raw(arr.subarray(0, a.count * a.itemSize));
    line.push(`${n}:${typeOf(arr)}:${a.itemSize}:${a.count}:${fnv(arr.subarray(0, a.count * a.itemSize))}`);
  }
  if (g.index) { const ia = g.index.array; const t = typeOf(ia); if (t !== 2 && t !== 3) throw new Error('index type'); u8(t); u32(g.index.count); raw(ia.subarray(0, g.index.count)); line.push('|', `index:${g.index.count}:${fnv(ia.subarray(0, g.index.count))}`); }
  else { u8(0); u32(0); line.push('|', 'index:0:0'); }
  u32(g.groups.length);
  for (const gr of g.groups) { u32(gr.start); u32(gr.count); u32(matIndex(m[gr.materialIndex || 0] || m[0])); }
  if (kind === 1) {
    const n = o.count, M = o.instanceMatrix.array.subarray(0, n * 16);
    u32(n); raw(M);
    const C = o.instanceColor ? o.instanceColor.array.subarray(0, n * 3) : null;
    u8(C ? 1 : 0); if (C) raw(C);
    line.push('|', `inst:${n}:${fnv(M)}:${C ? fnv(C) : 0}`);
  }
  golden.push(line.join(' '));
}
const num = (v) => (typeof v === 'number' ? v : v && v.isColor ? [v.r, v.g, v.b] : v && (v.isVector2 || v.isVector3 || v.isVector4) ? v.toArray() : undefined);
u16(mats.length);
for (const m of mats) {
  const j = { type: m.type, name: m.name || '', key: Object.hasOwn(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : '',
    color: m.color ? [m.color.r, m.color.g, m.color.b] : [1, 1, 1], roughness: m.roughness ?? 1, metalness: m.metalness ?? 0,
    envMapIntensity: m.envMapIntensity ?? 1, side: m.side, vertexColors: !!m.vertexColors, flatShading: !!m.flatShading,
    transparent: !!m.transparent, opacity: m.opacity, depthWrite: m.depthWrite !== false, blending: m.blending };
  // the onBeforeCompile patch's own parameters: run it on a stand-in shader with three's chunk markers and keep the
  // numeric uniforms it binds, plus the numbers it bakes into the text (kelp sway amplitudes, caustic variant)
  if (!m.isShaderMaterial && typeof m.onBeforeCompile === 'function' && Object.hasOwn(m, 'onBeforeCompile')) {
    const marks = ['common', 'begin_vertex', 'project_vertex', 'color_fragment', 'normal_fragment_begin', 'normal_fragment_maps', 'roughnessmap_fragment',
      'lights_physical_pars_fragment', 'lights_fragment_maps', 'lights_fragment_end', 'emissivemap_fragment', 'opaque_fragment', 'tonemapping_fragment', 'colorspace_fragment'];
    const sh = { uniforms: {}, vertexShader: marks.map((k) => `#include <${k}>`).join('\n'), fragmentShader: marks.map((k) => `#include <${k}>`).join('\n') };
    m.onBeforeCompile(sh, {});
    const pu = Object.fromEntries(Object.entries(sh.uniforms).map(([k, u]) => [k, num(u && u.value)]).filter(([, v]) => v !== undefined));
    const patch = { uniforms: pu };
    const sx = sh.vertexShader.match(/transformed\.x \+= sin\([^;]*\) \* ([\d.]+) \* sway/), sz = sh.vertexShader.match(/transformed\.z \+= cos\([^;]*\) \* ([\d.]+) \* sway/), sp = sh.vertexShader.match(/pow\(aH, ([\d.]+)\)/);
    if (sx && sz && sp) patch.sway = [Number(sx[1]), Number(sz[1]), Number(sp[1])];
    if (sh.fragmentShader.includes('rkLace')) patch.caustics = sh.fragmentShader.includes('sunGate') ? 'sunGate' : 'emissive';
    if (sh.fragmentShader.includes('RE_Direct_Tree')) patch.treeLight = true;
    j.patch = patch;
  }
  if (m.isShaderMaterial) j.uniforms = Object.fromEntries(Object.entries(m.uniforms).map(([k, u]) => [k, num(u.value)]).filter(([, v]) => v !== undefined));
  str(JSON.stringify(j));
  golden.push(`material ${JSON.stringify(j)}`);
}

const body = Buffer.concat(chunks, size);
const outDir = path.join(assets, 'Data', 'Baked', 'terrain');
mkdirSync(outDir, { recursive: true });
const gz = gzipSync(body, { level: 9 });
writeFileSync(path.join(outDir, `terrain-${quality}.bytes`), gz);
golden.splice(1, 0, `# total bytes ${body.length} fnv ${fnv(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))}`);
mkdirSync(path.join(assets, 'Tests', 'EditMode', 'Golden'), { recursive: true });
writeFileSync(path.join(assets, 'Tests', 'EditMode', 'Golden', `TerrainBake-${quality}.txt`), golden.join('\n') + '\n');

// ---- query samples (the terrain's own heightAt / isWater / distanceToShore / beachAt, world m, shift 0) -------------
if (quality === 'high') {
  let s = 0x2545f491; const rnd = () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d); s = Math.imul(s ^ (s >>> 12), 0x297a2d39); return ((s ^= s >>> 15) >>> 0) / 4294967296; };
  const q = ['# x z heightAt isWater distanceToShore beachAt (terrain.js, world m, shift 0); rings round the course, then wide'];
  const pts = [];
  for (let i = 0; i < 400; i++) pts.push([-600 + rnd() * 2600, -1400 + rnd() * 2600]);   // shore field and course
  for (let i = 0; i < 200; i++) pts.push([-15000 + rnd() * 30000, -15000 + rnd() * 30000]);   // mid level
  for (let i = 0; i < 100; i++) pts.push([-45000 + rnd() * 90000, -45000 + rnd() * 90000]);   // far level and beyond
  for (const [x, z] of pts) q.push([x, z, terrain.heightAt(x, z), terrain.isWater(x, z) ? 1 : 0, terrain.distanceToShore(x, z), terrain.beachAt(x, z)].map((v) => String(v)).join(' '));   // shortest round-trip doubles
  writeFileSync(path.join(assets, 'Tests', 'EditMode', 'Golden', 'TerrainQueries.txt'), q.join('\n') + '\n');
}
console.log(`terrain-${quality}: ${meshes.length} meshes, ${mats.length} materials, ${(body.length / 1048576).toFixed(1)} MiB raw, ${(gz.length / 1048576).toFixed(1)} MiB gz`);
