// bake_terrain.mjs — runs the real terrain.js createTerrain() in Node (three.js stub, the browser's image path backed
// by an exact PNG decoder) and exports the ground meshes it builds for the Unity port: the three DEM grid levels
// (terrain.near / mid / far, with skirts), the sloping lake bed (terrain.bed) and the far bed (terrain.bedFar).
// Exact by construction: these are terrain.js's own vertex positions, normals, colours, detail weights and indices.
//
//   node --import ./unity/tools/stub/register.mjs unity/tools/bake_terrain.mjs <out.bytes>
//
// Format (gzip of): "FLTG" u32 version=1 u32 meshCount, then per mesh:
//   u16 nameLen, utf8 name, u8 flags (1 castShadow, 2 receiveShadow, 4 farOnly layer, 8 nearOnly),
//   u32 vertexCount, u32 indexCount, f32 position[3v], f32 normal[3v], f32 color[3v], f32 aDetail[v], u32 index[i]
// Web frame (three's right-handed world, metres); the Unity loader mirrors z and flips the winding.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, inflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// optional 2nd argument: a lake id (areas.js ?lake=), default cda; the default output is then terrain-ground-<lake>.bytes
const lake = process.argv[3] && process.argv[3] !== 'cda' ? process.argv[3] : null;
if (lake) globalThis.location = { search: '?lake=' + lake, hash: '' };
const out = process.argv[2] || path.join(repo, `unity/FoilLab/Assets/FoilLab/Data/Baked/terrain-ground${lake ? '-' + lake : ''}.bytes`);

// ---- the browser image path terrain.js uses (fetch -> createImageBitmap -> OffscreenCanvas.getImageData) ----
function decodePng(buf) {   // 8-bit RGB / RGBA, non-interlaced; returns RGBA (A = 255 for RGB), never premultiplied
  let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || (ct !== 2 && ct !== 6) || d[12] !== 0) throw new Error('unsupported PNG'); }
    else if (type === 'IDAT') idat.push(d); else if (type === 'IEND') break;
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat)), px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[row + x - bpp] : 0, b = y > 0 ? px[row - stride + x] : 0, c = x >= bpp && y > 0 ? px[row - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[row + x] = v & 255;
    }
  }
  if (bpp === 4) return { w, h, rgba: px };
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = px[i * 3]; rgba[i * 4 + 1] = px[i * 3 + 1]; rgba[i * 4 + 2] = px[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
  return { w, h, rgba };
}
const nodeFetch = globalThis.fetch;
globalThis.fetch = async (u) => {
  const s = String(u);
  if (!s.startsWith('file:')) return nodeFetch(u);
  try { return new Response(readFileSync(fileURLToPath(s))); } catch { return new Response(null, { status: 404 }); }
};
globalThis.createImageBitmap = async (blob) => { const im = decodePng(Buffer.from(await blob.arrayBuffer())); return { width: im.w, height: im.h, _rgba: im.rgba, close() {} }; };
globalThis.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; }
  getContext() { const cv = this; return { drawImage(b) { cv._b = b; }, getImageData() { return { width: cv._b.width, height: cv._b.height, data: cv._b._rgba }; } }; } };

// ---- build ----
const T = await import(pathToFileURL(path.join(repo, 'terrain.js')).href);
const terrain = T.createTerrain(null, { quality: 'high' });
const ok = await terrain.ready;
if (!ok) { console.error('bake_terrain: createTerrain did not build'); process.exit(1); }

const want = /^terrain\.(near|mid|far|bed|bedFar)$/;
const meshes = [];
terrain.group.traverse((o) => { if (o.isMesh && want.test(o.name) && o.geometry && o.geometry.attributes && o.geometry.attributes.position) meshes.push(o); });
const parts = [];
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
parts.push(Buffer.from('FLTG'), u32(1), u32(meshes.length));
const report = [];
for (const m of meshes) {
  const g = m.geometry, A = g.attributes, nv = A.position.array.length / 3, idx = g.index.array;
  const name = Buffer.from(m.name, 'utf8'), hdr = Buffer.alloc(2); hdr.writeUInt16LE(name.length);
  const flags = (m.castShadow ? 1 : 0) | (m.receiveShadow ? 2 : 0) | (m.userData.farOnly ? 4 : 0) | (m.userData.nearOnly ? 8 : 0);
  const f32 = (a, k) => { if (!a) return Buffer.alloc(nv * k * 4); const t = Float32Array.from(a.array); if (t.length !== nv * k) throw new Error(m.name + ': attribute size'); return Buffer.from(t.buffer); };
  parts.push(hdr, name, Buffer.from([flags]), u32(nv), u32(idx.length),
    f32(A.position, 3), f32(A.normal, 3), f32(A.color, 3), f32(A.aDetail, 1), Buffer.from(Uint32Array.from(idx).buffer));
  report.push(`${m.name}: ${nv} vertices, ${idx.length / 3} triangles, flags ${flags}`);
}
const raw = Buffer.concat(parts), gz = gzipSync(raw, { level: 9 });
writeFileSync(out, gz);
console.log(report.join('\n'));
console.log(`bake_terrain: ${(raw.length / 1e6).toFixed(1)} MB raw, ${(gz.length / 1e6).toFixed(1)} MB gzip -> ${path.relative(repo, out)}`);
