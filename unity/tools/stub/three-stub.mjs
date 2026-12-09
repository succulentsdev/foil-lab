// minimal three.js stand-in: enough for env.js's module scope (GLSL template strings), nothing renders
const chain = () => { const st = new Map(); return new Proxy(function () {}, { get: (t, k) => (st.has(k) ? st.get(k) : k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator || k === 'then' ? undefined : chain()), set: (t, k, v) => { st.set(k, v); return true; }, defineProperty: (t, k, d) => { st.set(k, d.value); return true; }, apply: () => chain(), construct: () => chain() }); };
export class Vector2 { constructor(x = 0, y = 0) { this.isVector2 = true; this.x = x; this.y = y; } multiplyScalar(s) { this.x *= s; this.y *= s; return this; } set(x, y) { this.x = x; this.y = y; return this; } copy(v) { this.x = v.x; this.y = v.y; return this; } clone() { return new Vector2(this.x, this.y); } }
export class Vector3 { constructor(x = 0, y = 0, z = 0) { this.isVector3 = true; this.x = x; this.y = y; this.z = z; }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; } sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; } addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; } length() { return Math.sqrt(this.lengthSq()); }
  lerp(v, a) { this.x += (v.x - this.x) * a; this.y += (v.y - this.y) * a; this.z += (v.z - this.z) * a; return this; }
  setScalar(s) { this.x = this.y = this.z = s; return this; } applyQuaternion() { return this; } dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } clone() { return new Vector3(this.x, this.y, this.z); } normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; } }
export class Vector4 { constructor(x = 0, y = 0, z = 0, w = 0) { this.isVector4 = true; Object.assign(this, { x, y, z, w }); } copy(v) { Object.assign(this, { x: v.x, y: v.y, z: v.z, w: v.w }); return this; } set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; } }
const _s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const _l2s = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
export class Color { constructor(r = 1, g, b) { this.isColor = true; if (g === undefined) { if (typeof r === 'object' && r) this.copy(r); else this.setHex(r); } else { this.r = r; this.g = g; this.b = b; } }
  setRGB(r, g, b, cs) { if (cs === 'srgb') { r = _s2l(r); g = _s2l(g); b = _s2l(b); } this.r = r; this.g = g; this.b = b; return this; }
  getRGB(t, cs) { t.r = this.r; t.g = this.g; t.b = this.b; if (cs === 'srgb') { t.r = _l2s(t.r); t.g = _l2s(t.g); t.b = _l2s(t.b); } return t; }
  lerp(c, a) { this.r += (c.r - this.r) * a; this.g += (c.g - this.g) * a; this.b += (c.b - this.b) * a; return this; }
  multiplyScalar(s) { this.r *= s; this.g *= s; this.b *= s; return this; } setScalar(s) { this.r = this.g = this.b = s; return this; }
  getHex() { const q = (v) => Math.max(0, Math.min(255, Math.round(_l2s(v) * 255))); return (q(this.r) << 16) | (q(this.g) << 8) | q(this.b); }
  convertSRGBToLinear() { this.r = _s2l(this.r); this.g = _s2l(this.g); this.b = _s2l(this.b); return this; }
  convertLinearToSRGB() { this.r = _l2s(this.r); this.g = _l2s(this.g); this.b = _l2s(this.b); return this; }
  setStyle() { return this; }
  setHex(h) { const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); this.r = s2l(((h >> 16) & 255) / 255); this.g = s2l(((h >> 8) & 255) / 255); this.b = s2l((h & 255) / 255); return this; }
  set(r, g, b) { if (g === undefined) { if (typeof r === 'object' && r) return this.copy(r); return this.setHex(r); } this.r = r; this.g = g; this.b = b; return this; } copy(c) { this.r = c.r; this.g = c.g; this.b = c.b; return this; } clone() { return new Color(this.r, this.g, this.b); } }
export class Matrix4 { constructor() { this.isMatrix4 = true; this.elements = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
  lookAt() { return this; }   // fish instancing only (underwaterLife.js); not part of any bake
  set(...a) { const e = this.elements; e[0]=a[0]; e[4]=a[1]; e[8]=a[2]; e[12]=a[3]; e[1]=a[4]; e[5]=a[5]; e[9]=a[6]; e[13]=a[7]; e[2]=a[8]; e[6]=a[9]; e[10]=a[10]; e[14]=a[11]; e[3]=a[12]; e[7]=a[13]; e[11]=a[14]; e[15]=a[15]; return this; }
  copy(m) { this.elements = m.elements.slice(); return this; } identity() { return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1); } clone() { return new Matrix4().copy(this); }
  fromArray(a, o = 0) { for (let i = 0; i < 16; i++) this.elements[i] = a[i + o]; return this; }
  toArray(a = [], o = 0) { for (let i = 0; i < 16; i++) a[i + o] = this.elements[i]; return a; }
  // three r160 compose / multiplyMatrices / make* (same operation order)
  compose(p, q, s) { const e = this.elements, x = q.x, y = q.y, z = q.z, w = q.w, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2, sx = s.x, sy = s.y, sz = s.z;
    e[0] = (1 - (yy + zz)) * sx; e[1] = (xy + wz) * sx; e[2] = (xz - wy) * sx; e[3] = 0; e[4] = (xy - wz) * sy; e[5] = (1 - (xx + zz)) * sy; e[6] = (yz + wx) * sy; e[7] = 0;
    e[8] = (xz + wy) * sz; e[9] = (yz - wx) * sz; e[10] = (1 - (xx + yy)) * sz; e[11] = 0; e[12] = p.x; e[13] = p.y; e[14] = p.z; e[15] = 1; return this; }
  multiply(m) { return this.multiplyMatrices(this, m); } premultiply(m) { return this.multiplyMatrices(m, this); }
  multiplyMatrices(a, b) { const ae = a.elements.slice(), be = b.elements.slice(), te = this.elements;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let v = 0; for (let k = 0; k < 4; k++) v += ae[k * 4 + r] * be[c * 4 + k]; te[c * 4 + r] = v; } return this; }
  makeTranslation(x, y, z) { if (x && x.isVector3) { z = x.z; y = x.y; x = x.x; } return this.set(1,0,0,x, 0,1,0,y, 0,0,1,z, 0,0,0,1); }
  makeScale(x, y, z) { return this.set(x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1); }
  makeRotationX(t) { const c = Math.cos(t), s = Math.sin(t); return this.set(1,0,0,0, 0,c,-s,0, 0,s,c,0, 0,0,0,1); }
  makeRotationY(t) { const c = Math.cos(t), s = Math.sin(t); return this.set(c,0,s,0, 0,1,0,0, -s,0,c,0, 0,0,0,1); }
  makeRotationZ(t) { const c = Math.cos(t), s = Math.sin(t); return this.set(c,-s,0,0, s,c,0,0, 0,0,1,0, 0,0,0,1); }
  makeRotationFromQuaternion(q) { return this.compose({ x: 0, y: 0, z: 0 }, q, { x: 1, y: 1, z: 1 }); }
  setPosition(x, y, z) { const e = this.elements; if (x && x.isVector3) { z = x.z; y = x.y; x = x.x; } e[12] = x; e[13] = y; e[14] = z; return this; }
  scale(v) { const e = this.elements; for (let i = 0; i < 3; i++) { e[i] *= v.x; e[4 + i] *= v.y; e[8 + i] *= v.z; } return this; }
  invert() { return this; } }
export class Quaternion { constructor(x = 0, y = 0, z = 0, w = 1) { this.isQuaternion = true; this.x = x; this.y = y; this.z = z; this.w = w; }
  setFromRotationMatrix() { return this; }   // no-op: fish instancing only (underwaterLife.js)
  set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } copy(q) { return this.set(q.x, q.y, q.z, q.w); } clone() { return new Quaternion(this.x, this.y, this.z, this.w); } identity() { return this.set(0, 0, 0, 1); }
  setFromAxisAngle(a, t) { const h = t / 2, s = Math.sin(h); return this.set(a.x * s, a.y * s, a.z * s, Math.cos(h)); }
  setFromEuler(e) { const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2), s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2), o = e.order || 'XYZ';
    if (o === 'XYZ') return this.set(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3);
    if (o === 'YXZ') return this.set(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3);
    if (o === 'ZXY') return this.set(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3);
    if (o === 'ZYX') return this.set(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3);
    if (o === 'YZX') return this.set(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 + s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3);
    return this.set(s1 * c2 * c3 - c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3); }   // XZY
  multiply(q) { return this.multiplyQuaternions(this, q); } premultiply(q) { return this.multiplyQuaternions(q, this); }
  multiplyQuaternions(a, b) { const ax = a.x, ay = a.y, az = a.z, aw = a.w, bx = b.x, by = b.y, bz = b.z, bw = b.w;
    return this.set(ax * bw + aw * bx + ay * bz - az * by, ay * bw + aw * by + az * bx - ax * bz, az * bw + aw * bz + ax * by - ay * bx, aw * bw - ax * bx - ay * by - az * bz); } }
export class Euler { constructor(x = 0, y = 0, z = 0, order = 'XYZ') { this.isEuler = true; this.x = x; this.y = y; this.z = z; this.order = order; }
  set(x, y, z, o) { this.x = x; this.y = y; this.z = z; if (o) this.order = o; return this; } }
export const __materials = [];
export class ShaderMaterial { constructor(p = {}) { Object.assign(this, p); this.uniforms = p.uniforms || {}; this.defines = p.defines || {}; __materials.push(this); return new Proxy(this, { get: (t, k) => (k in t ? t[k] : chain()), set: (t, k, v) => { t[k] = v; return true; } }); } }
const names = ['PlaneGeometry','DataTexture','Texture','WebGLRenderTarget','Points','Scene','OrthographicCamera','PerspectiveCamera','AmbientLight','PointLight','SphereGeometry','InstancedBufferAttribute','MeshBasicMaterial','MeshStandardMaterial','Raycaster','Box3','Sphere','Clock','PMREMGenerator','CanvasTexture','LineSegments','LineBasicMaterial','RawShaderMaterial','InstancedBufferGeometry','Matrix3','Plane'];
const names2 = ['BasicShadowMap', 'BoxGeometry', 'CapsuleGeometry', 'CatmullRomCurve3', 'CircleGeometry', 'ConeGeometry', 'CylinderGeometry', 'DataUtils', 'DepthTexture', 'DodecahedronGeometry', 'ExtrudeGeometry', 'Frustum', 'IcosahedronGeometry', 'LatheGeometry', 'Material', 'MeshPhysicalMaterial', 'OctahedronGeometry', 'PCFShadowMap', 'PCFSoftShadowMap', 'PointsMaterial', 'ShaderChunk', 'Shape', 'TextureLoader', 'TorusGeometry', 'WebGLRenderer'];
const out = {}; for (const n of names.concat(names2)) out[n] = chain();
export const { BasicShadowMap, BoxGeometry, CapsuleGeometry, CatmullRomCurve3, CircleGeometry, ConeGeometry, CylinderGeometry, DataUtils, DepthTexture, DodecahedronGeometry, ExtrudeGeometry, Frustum, IcosahedronGeometry, LatheGeometry, Material, MeshPhysicalMaterial, OctahedronGeometry, PCFShadowMap, PCFSoftShadowMap, PointsMaterial, ShaderChunk, Shape, TextureLoader, TorusGeometry, WebGLRenderer, PlaneGeometry, DataTexture, Texture, WebGLRenderTarget, Points, Scene, OrthographicCamera, PerspectiveCamera, AmbientLight, PointLight, SphereGeometry, InstancedBufferAttribute, MeshBasicMaterial, MeshStandardMaterial, Raycaster, Box3, Sphere, Clock, PMREMGenerator, CanvasTexture, LineSegments, LineBasicMaterial, RawShaderMaterial, InstancedBufferGeometry, Matrix3, Plane } = out;
export const DoubleSide = 2, FrontSide = 0, BackSide = 1, AdditiveBlending = 2, NormalBlending = 1, LinearFilter = 1006, NearestFilter = 1003, RGBAFormat = 1023, RedFormat = 1028, RGFormat = 1030, FloatType = 1015, HalfFloatType = 1016, UnsignedByteType = 1009, ClampToEdgeWrapping = 1001, RepeatWrapping = 1000, LinearMipmapLinearFilter = 1008, SRGBColorSpace = 'srgb', LinearSRGBColorSpace = 'srgb-linear', NoColorSpace = '', ACESFilmicToneMapping = 4, AgXToneMapping = 6, NoToneMapping = 0, MathUtils = { clamp: (x, a, b) => Math.max(a, Math.min(b, x)), lerp: (a, b, t) => a + (b - a) * t, degToRad: (d) => d * Math.PI / 180 };
export const ColorManagement = { enabled: true };

export const DepthFormat = 1100, DynamicDrawUsage = 1101, EquirectangularReflectionMapping = 1102, NoBlending = 1103, UnsignedIntType = 1104;

// real enough for atmosphere.js / Sky.js: a Mesh keeps its geometry and material (Sky.js subclasses it)
export class Mesh { constructor(geometry, material) { this.isMesh = true; this.children = []; this.parent = null; this.userData = {}; this.visible = true; this.name = ''; this.geometry = geometry || chain(); this.material = material || chain(); this.position = new Vector3(); this.scale = new Vector3(1, 1, 1); return new Proxy(this, { get: (t, k) => (k in t ? t[k] : chain()), set: (t, k, v) => { t[k] = v; return true; } }); }
  traverse(f) { f(this); for (const c of this.children) c.traverse(f); }
  add(...o) { for (const c of o) { c.parent = this; this.children.push(c); } return this; } updateMatrix() {} }
const _cl = (v) => (v && typeof v.clone === 'function' ? v.clone() : Array.isArray(v) ? v.slice() : v);
export const UniformsUtils = { clone: (u) => Object.fromEntries(Object.entries(u).map(([k, x]) => [k, Object.fromEntries(Object.entries(x).map(([p, v]) => [p, _cl(v)]))])), merge: (a) => Object.assign({}, ...a.map((u) => UniformsUtils.clone(u))) };

// lights and fog keep real colours: env.syncAtm copies them into the water's uniforms
const _real = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : chain()), set: (t, k, v) => { t[k] = v; return true; } });
export const __lights = [];
export class DirectionalLight { constructor(c, i = 1) { this.isDirectionalLight = true; __lights.push(this); this.color = new Color(c); this.intensity = i; this.position = new Vector3(); return _real(this); } }
export class HemisphereLight { constructor(s, g, i = 1) { this.isHemisphereLight = true; this.color = new Color(s); this.groundColor = new Color(g); this.intensity = i; this.position = new Vector3(); return _real(this); } }
export class Fog { constructor(c, near = 1, far = 1000) { this.isFog = true; this.color = new Color(c); this.near = near; this.far = far; return _real(this); } }
export class FogExp2 { constructor(c, d = 0.00025) { this.isFogExp2 = true; this.color = new Color(c); this.density = d; return _real(this); } }

// a BufferAttribute keeps its array (the parity traces read wake.js's ribbon / droplet buffers), in creation order
export const __attrs = [];
export class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.updateRanges = []; __attrs.push(this); return _real(this); }
  setUsage() { return this; } }

// ---- real geometry and hierarchy (unity/tools/bake_terrain.mjs exports what terrain.js builds) ----
export class Float32BufferAttribute extends BufferAttribute { constructor(a, n, norm) { super(new Float32Array(a), n); } }
export class Uint16BufferAttribute extends BufferAttribute { constructor(a, n) { super(new Uint16Array(a), n); } }
export class Uint32BufferAttribute extends BufferAttribute { constructor(a, n) { super(new Uint32Array(a), n); } }
export class BufferGeometry {
  constructor() { this.isBufferGeometry = true; this.attributes = {}; this.index = null; this.groups = []; this.userData = {}; this.drawRange = { start: 0, count: Infinity }; this.boundingSphere = null; this.boundingBox = null; return _real(this); }
  setAttribute(n, a) { this.attributes[n] = a; return this; }
  getAttribute(n) { return this.attributes[n]; }
  deleteAttribute(n) { delete this.attributes[n]; return this; }
  hasAttribute(n) { return n in this.attributes; }
  setIndex(i) { this.index = Array.isArray(i) ? (i.length > 65535 ? new Uint32BufferAttribute(i, 1) : new Uint16BufferAttribute(i, 1)) : i; return this; }
  getIndex() { return this.index; }
  setDrawRange(s, c) { this.drawRange.start = s; this.drawRange.count = c; }
  addGroup(start, count, materialIndex = 0) { this.groups.push({ start, count, materialIndex }); }
  computeBoundingSphere() {} computeBoundingBox() {} dispose() {}
  // three r160 computeVertexNormals: per face (C - B) x (A - B) added to each corner (stored float32), then normalised
  computeVertexNormals() {
    const pos = this.attributes.position, P = pos.array, nv = P.length / 3;
    let na = this.attributes.normal;
    if (!na) { na = new BufferAttribute(new Float32Array(nv * 3), 3); this.attributes.normal = na; } else na.array.fill(0);
    const N = na.array, I = this.index ? this.index.array : null, nf = (I ? I.length : nv) / 3;
    for (let f = 0; f < nf; f++) {
      const a = I ? I[f * 3] : f * 3, b = I ? I[f * 3 + 1] : f * 3 + 1, c = I ? I[f * 3 + 2] : f * 3 + 2;
      const cbx = P[c * 3] - P[b * 3], cby = P[c * 3 + 1] - P[b * 3 + 1], cbz = P[c * 3 + 2] - P[b * 3 + 2];
      const abx = P[a * 3] - P[b * 3], aby = P[a * 3 + 1] - P[b * 3 + 1], abz = P[a * 3 + 2] - P[b * 3 + 2];
      const x = cby * abz - cbz * aby, y = cbz * abx - cbx * abz, z = cbx * aby - cby * abx;
      if (I) { for (const k of [a, b, c]) { N[k * 3] += x; N[k * 3 + 1] += y; N[k * 3 + 2] += z; } }
      else { for (const k of [a, b, c]) { N[k * 3] = x; N[k * 3 + 1] = y; N[k * 3 + 2] = z; } }
    }
    for (let k = 0; k < nv; k++) { const x = N[k * 3], y = N[k * 3 + 1], z = N[k * 3 + 2], l = Math.sqrt(x * x + y * y + z * z) || 1; N[k * 3] = x / l; N[k * 3 + 1] = y / l; N[k * 3 + 2] = z / l; }
  }
}
export class Object3D {
  constructor() { this.isObject3D = true; this.children = []; this.parent = null; this.name = ''; this.userData = {}; this.visible = true; this.position = new Vector3(); this.scale = new Vector3(1, 1, 1); this.matrixAutoUpdate = true; return _real(this); }
  add(...o) { for (const c of o) { if (c && c.parent && c.parent.children) c.parent.children.splice(c.parent.children.indexOf(c), 1); if (c) { c.parent = this; this.children.push(c); } } return this; }
  remove(...o) { for (const c of o) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); c.parent = null; } } return this; }
  traverse(f) { f(this); for (const c of this.children) c.traverse(f); }
  updateMatrix() {} updateMatrixWorld() {}
}
export class Group extends Object3D { constructor() { super(); this.isGroup = true; } }

export class InstancedMesh extends Mesh { constructor(g, m, count) { super(g, m); this.isInstancedMesh = true; this.count = count; this.instanceMatrix = new BufferAttribute(new Float32Array(count * 16), 16); this.instanceColor = null; }
  setMatrixAt(i, m) { for (let k = 0; k < 16; k++) this.instanceMatrix.array[i * 16 + k] = m.elements[k]; }
  getMatrixAt(i, m) { return m.fromArray(this.instanceMatrix.array, i * 16); }
  setColorAt(i, c) { if (!this.instanceColor) this.instanceColor = new BufferAttribute(new Float32Array(this.count * 3), 3); this.instanceColor.array[i * 3] = c.r; this.instanceColor.array[i * 3 + 1] = c.g; this.instanceColor.array[i * 3 + 2] = c.b; } }

// ---- Vector3 / Color: the rest of the three r160 maths terrain.js's geometry builders use ----
Object.assign(Vector3.prototype, {
  applyQuaternion(q) { const vx = this.x, vy = this.y, vz = this.z, qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
    this.x = vx + qw * tx + qy * tz - qz * ty; this.y = vy + qw * ty + qz * tx - qx * tz; this.z = vz + qw * tz + qx * ty - qy * tx; return this; },
  applyAxisAngle(a, t) { return this.applyQuaternion(new Quaternion().setFromAxisAngle(a, t)); },
  applyEuler(e) { return this.applyQuaternion(new Quaternion().setFromEuler(e)); },
  applyMatrix4(m) { const x = this.x, y = this.y, z = this.z, e = m.elements, w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w; this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w; this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w; return this; },
  transformDirection(m) { const x = this.x, y = this.y, z = this.z, e = m.elements;
    this.x = e[0] * x + e[4] * y + e[8] * z; this.y = e[1] * x + e[5] * y + e[9] * z; this.z = e[2] * x + e[6] * y + e[10] * z; return this.normalize(); },
  subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; },
  addVectors(a, b) { this.x = a.x + b.x; this.y = a.y + b.y; this.z = a.z + b.z; return this; },
  cross(v) { return this.crossVectors(this, v); },
  crossVectors(a, b) { const ax = a.x, ay = a.y, az = a.z, bx = b.x, by = b.y, bz = b.z; this.x = ay * bz - az * by; this.y = az * bx - ax * bz; this.z = ax * by - ay * bx; return this; },
  normalize() { return this.divideScalar(this.length() || 1); },
  divideScalar(s) { return this.multiplyScalar(1 / s); },
  multiply(v) { this.x *= v.x; this.y *= v.y; this.z *= v.z; return this; },
  negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; },
  distanceTo(v) { return Math.sqrt(this.distanceToSquared(v)); },
  distanceToSquared(v) { const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return dx * dx + dy * dy + dz * dz; },
  setLength(l) { return this.normalize().multiplyScalar(l); },
  fromBufferAttribute(a, i) { this.x = a.array[i * a.itemSize]; this.y = a.array[i * a.itemSize + 1]; this.z = a.array[i * a.itemSize + 2]; return this; },
  fromArray(a, o = 0) { this.x = a[o]; this.y = a[o + 1]; this.z = a[o + 2]; return this; },
  toArray(a = [], o = 0) { a[o] = this.x; a[o + 1] = this.y; a[o + 2] = this.z; return a; },
  setFromMatrixPosition(m) { const e = m.elements; this.x = e[12]; this.y = e[13]; this.z = e[14]; return this; },
  min(v) { this.x = Math.min(this.x, v.x); this.y = Math.min(this.y, v.y); this.z = Math.min(this.z, v.z); return this; },
  max(v) { this.x = Math.max(this.x, v.x); this.y = Math.max(this.y, v.y); this.z = Math.max(this.z, v.z); return this; },
  equals(v) { return v.x === this.x && v.y === this.y && v.z === this.z; },
  addScalar(s) { this.x += s; this.y += s; this.z += s; return this; },
});
if (!Vector3.prototype.clone) Vector3.prototype.clone = function () { return new Vector3(this.x, this.y, this.z); };
Object.assign(Color.prototype, {
  multiply(c) { this.r *= c.r; this.g *= c.g; this.b *= c.b; return this; },
  add(c) { this.r += c.r; this.g += c.g; this.b += c.b; return this; },
  lerpColors(a, b, t) { this.r = a.r + (b.r - a.r) * t; this.g = a.g + (b.g - a.g) * t; this.b = a.b + (b.b - a.b) * t; return this; },
  toArray(a = [], o = 0) { a[o] = this.r; a[o + 1] = this.g; a[o + 2] = this.b; return a; },
});
Object.assign(Vector3.prototype, {
  setX(v) { this.x = v; return this; }, setY(v) { this.y = v; return this; }, setZ(v) { this.z = v; return this; },
  setComponent(i, v) { if (i === 0) this.x = v; else if (i === 1) this.y = v; else this.z = v; return this; },
  getComponent(i) { return i === 0 ? this.x : i === 1 ? this.y : this.z; },
  angleTo(v) { const d = Math.sqrt(this.lengthSq() * v.lengthSq()); if (d === 0) return Math.PI / 2; return Math.acos(Math.min(1, Math.max(-1, this.dot(v) / d))); },
  projectOnPlane(n) { const d = this.dot(n) / (n.lengthSq() || 1); return this.sub(n.clone().multiplyScalar(d)); },
});
