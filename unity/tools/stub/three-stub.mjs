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
  set(...a) { const e = this.elements; e[0]=a[0]; e[4]=a[1]; e[8]=a[2]; e[12]=a[3]; e[1]=a[4]; e[5]=a[5]; e[9]=a[6]; e[13]=a[7]; e[2]=a[8]; e[6]=a[9]; e[10]=a[10]; e[14]=a[11]; e[3]=a[12]; e[7]=a[13]; e[11]=a[14]; e[15]=a[15]; return this; }
  copy(m) { this.elements = m.elements.slice(); return this; } identity() { return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1); } multiply() { return this; } multiplyMatrices() { return this; } invert() { return this; } clone() { return new Matrix4().copy(this); } }
export const __materials = [];
export class ShaderMaterial { constructor(p = {}) { Object.assign(this, p); this.uniforms = p.uniforms || {}; this.defines = p.defines || {}; __materials.push(this); return new Proxy(this, { get: (t, k) => (k in t ? t[k] : chain()), set: (t, k, v) => { t[k] = v; return true; } }); } }
const names = ['BufferGeometry','Float32BufferAttribute','PlaneGeometry','DataTexture','Texture','WebGLRenderTarget','Points','Group','Object3D','Scene','OrthographicCamera','PerspectiveCamera','AmbientLight','PointLight','SphereGeometry','InstancedMesh','InstancedBufferAttribute','MeshBasicMaterial','MeshStandardMaterial','Quaternion','Euler','Raycaster','Box3','Sphere','Clock','PMREMGenerator','CanvasTexture','LineSegments','LineBasicMaterial','RawShaderMaterial','InstancedBufferGeometry','Matrix3','Plane'];
const names2 = ['BasicShadowMap', 'BoxGeometry', 'CapsuleGeometry', 'CatmullRomCurve3', 'CircleGeometry', 'ConeGeometry', 'CylinderGeometry', 'DataUtils', 'DepthTexture', 'DodecahedronGeometry', 'ExtrudeGeometry', 'Frustum', 'IcosahedronGeometry', 'LatheGeometry', 'Material', 'MeshPhysicalMaterial', 'OctahedronGeometry', 'PCFShadowMap', 'PCFSoftShadowMap', 'PointsMaterial', 'ShaderChunk', 'Shape', 'TextureLoader', 'TorusGeometry', 'Uint16BufferAttribute', 'Uint32BufferAttribute', 'WebGLRenderer'];
const out = {}; for (const n of names.concat(names2)) out[n] = chain();
export const { BasicShadowMap, BoxGeometry, CapsuleGeometry, CatmullRomCurve3, CircleGeometry, ConeGeometry, CylinderGeometry, DataUtils, DepthTexture, DodecahedronGeometry, ExtrudeGeometry, Frustum, IcosahedronGeometry, LatheGeometry, Material, MeshPhysicalMaterial, OctahedronGeometry, PCFShadowMap, PCFSoftShadowMap, PointsMaterial, ShaderChunk, Shape, TextureLoader, TorusGeometry, Uint16BufferAttribute, Uint32BufferAttribute, WebGLRenderer, BufferGeometry, Float32BufferAttribute, PlaneGeometry, DataTexture, Texture, WebGLRenderTarget, Points, Group, Object3D, Scene, OrthographicCamera, PerspectiveCamera, AmbientLight, PointLight, SphereGeometry, InstancedMesh, InstancedBufferAttribute, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Euler, Raycaster, Box3, Sphere, Clock, PMREMGenerator, CanvasTexture, LineSegments, LineBasicMaterial, RawShaderMaterial, InstancedBufferGeometry, Matrix3, Plane } = out;
export const DoubleSide = 2, FrontSide = 0, BackSide = 1, AdditiveBlending = 2, NormalBlending = 1, LinearFilter = 1006, NearestFilter = 1003, RGBAFormat = 1023, RedFormat = 1028, RGFormat = 1030, FloatType = 1015, HalfFloatType = 1016, UnsignedByteType = 1009, ClampToEdgeWrapping = 1001, RepeatWrapping = 1000, LinearMipmapLinearFilter = 1008, SRGBColorSpace = 'srgb', LinearSRGBColorSpace = 'srgb-linear', NoColorSpace = '', ACESFilmicToneMapping = 4, AgXToneMapping = 6, NoToneMapping = 0, MathUtils = { clamp: (x, a, b) => Math.max(a, Math.min(b, x)), lerp: (a, b, t) => a + (b - a) * t, degToRad: (d) => d * Math.PI / 180 };
export const ColorManagement = { enabled: true };

export const DepthFormat = 1100, DynamicDrawUsage = 1101, EquirectangularReflectionMapping = 1102, NoBlending = 1103, UnsignedIntType = 1104;

// real enough for atmosphere.js / Sky.js: a Mesh keeps its geometry and material (Sky.js subclasses it)
export class Mesh { constructor(geometry, material) { this.isMesh = true; this.geometry = geometry || chain(); this.material = material || chain(); this.position = new Vector3(); this.scale = new Vector3(1, 1, 1); return new Proxy(this, { get: (t, k) => (k in t ? t[k] : chain()), set: (t, k, v) => { t[k] = v; return true; } }); }
  traverse(f) { f(this); } }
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
