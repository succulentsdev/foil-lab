// fltb.mjs — the FLTB bake writer (TerrainBake.cs reads it), shared by extract_terrain.mjs (version 1) and
// extract_landmarks.mjs (version 2). Layout (little-endian). str = u16 byte length + UTF-8.
//   "FLTB" u32 version (1 | 2) str tag u32 meshCount
//   mesh: str name, u8 kind (0 Mesh, 1 InstancedMesh, 2 Points), u32 flags (1 frustumCulled, 2 castShadow,
//         4 receiveShadow, 8 nearOnly, 16 noReflect, 32 ridgeTrees), i32 renderOrder, f32[16] matrix (column-major,
//         relative to the root group, web frame), u16 materialIndex,
//         u8 attrCount × { str name, u8 type (0 f32, 1 u8, 2 u16, 3 u32, 4 i8, 5 i16, 6 i32), u8 itemSize,
//                          u8 normalized, u8 instanced (meshPerAttribute, 0 = per vertex), u32 count, data },
//         u8 indexType (0 none, 2 u16, 3 u32), u32 indexCount, data,
//         u32 groupCount × { u32 start, u32 count, u32 materialIndex },
//         kind 1: u32 instanceCount, f32[16 × n] instanceMatrix, u8 hasColor, f32[3 × n] instanceColor
//         v2: str extra (JSON, meshExtra(o))
//   u16 materialCount × str json (type, key, color, roughness, metalness, envMapIntensity, side, vertexColors,
//         flatShading, transparent, opacity, depthWrite, blending, name; ShaderMaterial: its numeric uniforms;
//         v2: + matExtra(m, texIndex))
//   v2: u16 textureCount × { str name, u16 w, u16 h, u8 channels (1 | 4), u8 sRGB, u8 repeat, u8 mipmaps, u8[w×h×ch] (row 0 = v 0) },
//       str root JSON (rootExtra)
import * as THREE from 'three';

export const fnvOf = (ta) => { const b = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619); } return h >>> 0; };

/** group (matrixWorld up to date, at the root's frame) -> { body: Buffer, golden: string[] (header line first), meshes, mats } */
export function writeFLTB(group, { tag, title, v2 = null }) {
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
  const texs = []; const texIndex = (t) => { if (!t) return -1; let i = texs.indexOf(t); if (i < 0) { i = texs.length; texs.push(t); } return i; };
  const mats = []; const matIndex = (m) => { let i = mats.indexOf(m); if (i < 0) { i = mats.length; mats.push(m); } return i; };
  const golden = [`# ${title}, ${meshes.length} meshes. name kind | attr:type:itemSize:count:fnv ... | index:count:fnv | inst:count:fnvM:fnvC`];

  put(Buffer.from('FLTB', 'latin1')); u32(v2 ? 2 : 1); str(tag); u32(meshes.length);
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
    if (v2) { const x = JSON.stringify(v2.meshExtra ? v2.meshExtra(o) || {} : {}); str(x); line.push('|', x); }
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
    if (v2 && v2.matExtra) Object.assign(j, v2.matExtra(m, texIndex));
    str(JSON.stringify(j));
    golden.push(`material ${JSON.stringify(j)}`);
  }
  if (v2) {
    // v2: textures (DataTextures the materials name by index), then one JSON for the whole bake
    u16(texs.length);
    for (const t of texs) {
      const im = t.image, ch = t.format === THREE.RedFormat ? 1 : 4, d = im.data;
      if (!(d instanceof Uint8Array) || d.length !== im.width * im.height * ch) throw new Error('texture ' + t.name + ': not an 8-bit DataTexture');
      str(t.name || ''); u16(im.width); u16(im.height); u8(ch); u8(t.colorSpace === THREE.SRGBColorSpace ? 1 : 0);
      u8(t.wrapS === THREE.RepeatWrapping ? 1 : 0); u8(t.generateMipmaps && t.minFilter !== THREE.LinearFilter && t.minFilter !== THREE.NearestFilter ? 1 : 0);
      raw(d);
      golden.push(`texture ${t.name || ''} ${im.width}x${im.height}x${ch} ${fnv(d)}`);
    }
    const rj = JSON.stringify(v2.rootExtra || {});
    str(rj); golden.push(`root ${rj}`);
  }

  const body = Buffer.concat(chunks, size);
  golden.splice(1, 0, `# total bytes ${body.length} fnv ${fnv(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))}`);
  return { body, golden, meshes, mats, texs };
}
