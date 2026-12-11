// harbors.js — landmarks for the harbour / ocean areas (?lake=sydney, goldengate, ocean, ...), from assets/harbors.json.
//
// createLandmarks(scene, { area, heightAt, isWater }) → { group, setShift(x, z), setMode('day'|'night'), update(), points,
//   obstacles, footprints, nightLights, dispose }   (same shape app.js uses for the CdA landmarks.js)
// Kinds (all positions lat/lon via latLonToWorld; `k`):
//   suspension {at, bearing, main, side, towerH, deckH, width, color}   arch {at, bearing, span, archH, deckH, width}
//   opera {at, bearing}   tower {shape: needle|cyl|box|pyramid, at, h, r, color}   lighthouse {at, h, r, bands}
//   fort {at, w, d, h, color, towerH}   cluster {at, r, n, hMin, hMax, seed}  (a skyline of boxes)
// Ported from the Unity port's VenueProps / VenueBridges / VenueSkyline (venues baked from real DEM + OSM, world m = real x 0.7):
//   skyline {src}  (OSM footprints extruded, assets/skylines/<id>.bin)   girder {at, axis, curve, navSpan, clearance, width, maxSpan}
//   carrier {at, heading}  (USS Midway)   lighthouse {..., house: [w, d, h], scaled}   skeleton {at, h}  (iron skeleton light)
//   marina {at, heading, len}  (docks + moored boats in sheltered water, clear of every race leg in areas.js)
// Bridges are built at WORLD_SCALE (so they meet the scaled shores); buildings keep real size at scaled positions.
// Terrain-dependent placement uses heightAt (+ on land). Visual only: no physics, no collision.
import * as THREE from 'three';
import { latLonToWorld, bearingToDir, WORLD_SCALE } from './world.js';
import { AREA } from './areas.js';

const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.78, metalness: 0.05, ...o });
const rng = (seed) => { let s = (seed * 9301 + 49297) % 233280; return () => ((s = (s * 9301 + 49297) % 233280) / 233280); };
const yawOf = (deg) => { const d = bearingToDir(deg); return Math.atan2(-d.z, d.x); };   // local +x → compass bearing

let DATA = {};
try { DATA = await (await fetch(new URL('./assets/harbors.json', import.meta.url))).json(); } catch (e) { /* no data: empty scene */ }
// skyline bakes (FLSK, from the Unity port's Tools/VenueBake/bake_venue_buildings.py): fetched with the module so createLandmarks stays sync
const SKY = {}, DETAIL_COVERED = {};   // DETAIL_COVERED[detail src] = { skyBytes, covered } (the small sidecar json)
for (const L of (DATA[AREA.harbor] && DATA[AREA.harbor].landmarks) || []) {
  if (L.k === 'skyline' && L.src) try { SKY[L.src] = await (await fetch(new URL(`./assets/${L.src}`, import.meta.url))).arrayBuffer(); } catch (e) { /* no bake: no skyline */ }
  if (L.k === 'skyline' && L.detail) try { DETAIL_COVERED[L.detail] = await (await fetch(new URL(`./assets/${L.detail.replace(/\.bin\.gz$/, '.json')}`, import.meta.url))).json(); } catch (e) { /* no detail */ }
}

// FLSK v1: "FLSK", u32 version, u32 count, then per building u16 n, f32 height, f32 minHeight (real m), u8 r g b (0 = none),
// n x (f32 x, f32 z) footprint in world m (this site's world frame, = the Unity port's web frame).
function readSkyline(buf) {
  const v = new DataView(buf), out = [];
  if (buf.byteLength < 12 || String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'FLSK' || v.getUint32(4, true) !== 1) return out;
  let o = 12;
  for (let i = 0, n = v.getUint32(8, true); i < n; i++) {
    const k = v.getUint16(o, true), b = { h: v.getFloat32(o + 2, true), minH: v.getFloat32(o + 6, true), rgb: [v.getUint8(o + 10), v.getUint8(o + 11), v.getUint8(o + 12)], foot: [] };
    o += 13;
    for (let j = 0; j < k; j++, o += 8) b.foot.push(new THREE.Vector2(v.getFloat32(o, true), v.getFloat32(o + 4, true)));
    out.push(b);
  }
  return out;
}

// FLDT v1 (the Unity port's Tools/VenueBake/bake_venue_detail.py, OSM2World downtown meshes; read as VenueDetail.cs): "FLDT", u32 1,
// u32 FLSK byte length, u32 n + n x u32 covered FLSK indices, u32 textures (u16 + UTF-8 name, u8 overlay), u32 parts, per part:
// u16 texture, f32 origin xyz, u32 nv, nv x i16 xyz (1/64 m), nv x i8 normal + pad, nv x f32 uv, nv x u8 rgba (linear tint x 63.75), u32 ni, ni x u32.
// Shipped gzipped (assets/skylines/<id>-detail.bin.gz) and loaded after the scene is up, so it never delays the start.
async function fetchDetail(src) {
  const r = await fetch(new URL(`./assets/${src}`, import.meta.url)); if (!r.ok) throw new Error(`${src}: ${r.status}`);
  let buf = await r.arrayBuffer(); const h = new Uint8Array(buf, 0, 2);
  if (h[0] === 0x1f && h[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return buf;
}
function readDetail(buf) {
  const v = new DataView(buf), dec = new TextDecoder();
  if (String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'FLDT' || v.getUint32(4, true) !== 1) throw new Error('not a detail bake');
  const d = { skyBytes: v.getUint32(8, true), covered: new Set(), tex: [], parts: [] };
  let o = 16; for (let i = 0, n = v.getUint32(12, true); i < n; i++, o += 4) d.covered.add(v.getUint32(o, true));
  for (let i = 0, n = v.getUint32((o += 4) - 4, true); i < n; i++) { const l = v.getUint16(o, true); d.tex.push({ name: dec.decode(new Uint8Array(buf, o + 2, l)), overlay: v.getUint8(o + 2 + l) !== 0 }); o += 3 + l; }
  for (let p = 0, np = v.getUint32((o += 4) - 4, true); p < np; p++) {
    const t = v.getUint16(o, true), ox = v.getFloat32(o + 2, true), oy = v.getFloat32(o + 6, true), oz = v.getFloat32(o + 10, true), nv = v.getUint32(o + 14, true);
    o += 18;
    const pos = new Float32Array(nv * 3), nrm = new Int8Array(nv * 3), uv = new Float32Array(nv * 2), col = new Uint8Array(nv * 3);
    for (let i = 0; i < nv; i++, o += 6) { pos[i * 3] = ox + v.getInt16(o, true) / 64; pos[i * 3 + 1] = oy + v.getInt16(o + 2, true) / 64; pos[i * 3 + 2] = oz + v.getInt16(o + 4, true) / 64; }
    for (let i = 0; i < nv; i++, o += 4) { nrm[i * 3] = v.getInt8(o); nrm[i * 3 + 1] = v.getInt8(o + 1); nrm[i * 3 + 2] = v.getInt8(o + 2); }
    for (let i = 0; i < nv * 2; i++, o += 4) uv[i] = v.getFloat32(o, true);
    for (let i = 0; i < nv; i++, o += 4) { col[i * 3] = v.getUint8(o); col[i * 3 + 1] = v.getUint8(o + 1); col[i * 3 + 2] = v.getUint8(o + 2); }
    const ni = v.getUint32(o, true), idx = new Uint32Array(ni); o += 4;
    for (let i = 0; i < ni; i++, o += 4) idx[i] = v.getUint32(o, true);
    d.parts.push({ t, nv, pos, nrm, uv, col, idx });
  }
  if (o !== buf.byteLength) throw new Error('detail bake: trailing bytes');
  return d;
}

// box-skyline facade: a 4 bays x 4 floors tile of windows (FACADE_W x FACADE_H world m), glass shade varied per window;
// the emissive map lights about half the windows, so Night mode glows windows and not whole walls. Tinted by the vertex colour.
const FACADE_W = 12, FACADE_H = 10;
let FACADE = null;
function facadeTextures() {
  if (FACADE) return FACADE;
  const N = 128, B = N / 4, col = new Uint8Array(N * N * 4), emi = new Uint8Array(N * N * 4), R = rng(5);
  for (let fy = 0; fy < 4; fy++) for (let bx = 0; bx < 4; bx++) {
    const lit = R() < 0.45, shade = 0.7 + R() * 0.6, warm = R();
    for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) {
      const u = x / B, v = y / B, i = ((fy * B + y) * N + bx * B + x) * 4;
      if (u > 0.14 && u < 0.86 && v > 0.22 && v < 0.84) {   // pane, a little lighter toward the top (sky reflection)
        const g = (52 + 60 * (v - 0.22)) * shade;
        col[i] = Math.min(255, g * 0.82); col[i + 1] = Math.min(255, g * 0.94); col[i + 2] = Math.min(255, g * 1.12);
        if (lit) { emi[i] = 255; emi[i + 1] = 200 + 40 * warm; emi[i + 2] = 140 + 60 * warm; }
      } else { const e = (u < 0.03 || v < 0.03) ? 196 : 226; col[i] = e; col[i + 1] = e - 3; col[i + 2] = e - 9; }   // wall, darker joints
      col[i + 3] = 255; emi[i + 3] = 255;
    }
  }
  const tex = (a) => { const t = new THREE.DataTexture(a, N, N, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
  return (FACADE = { map: tex(col), emissiveMap: tex(emi) });
}

// box kit (as the Unity port's MeshKit): oriented boxes in world m, one InstancedMesh, linear colours
function boxKit() {
  const items = [], up = new THREE.Vector3(0, 1, 0);
  const box = (c, ex, ey, ez, hx, hy, hz, col) => items.push({ m: new THREE.Matrix4().makeBasis(ex.clone().multiplyScalar(2 * hx), ey.clone().multiplyScalar(2 * hy), ez.clone().multiplyScalar(2 * hz)).setPosition(c), col });
  const boxYaw = (x, y, z, yaw, hx, hy, hz, col) => box(new THREE.Vector3(x, y, z), new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)), up, new THREE.Vector3(-Math.sin(yaw), 0, Math.cos(yaw)), hx, hy, hz, col);
  const beam = (a, b, r, col) => {   // a square bar from a to b
    const d = b.clone().sub(a), len = d.length(); if (len < 1e-3) return;
    const ey = d.divideScalar(len), ex = Math.abs(ey.y) < 0.99 ? new THREE.Vector3().crossVectors(ey, up).normalize() : new THREE.Vector3(1, 0, 0), ez = new THREE.Vector3().crossVectors(ex, ey);
    box(a.clone().add(b).multiplyScalar(0.5), ex, ey, ez, r, len / 2, r, col);
  };
  const seg = (a, b, hy, hz, col) => {   // a deck slab from a to b (pitch follows the deck)
    const d = b.clone().sub(a), len = d.length(); if (len < 1e-3) return;
    const ex = d.divideScalar(len), ez = new THREE.Vector3().crossVectors(ex, up).normalize(), ey = new THREE.Vector3().crossVectors(ez, ex);
    box(a.clone().add(b).multiplyScalar(0.5), ex, ey, ez, len / 2 + 0.3, hy, hz, col);
  };
  const oct = (x, z, y0, y1, r, col) => { const hh = (y1 - y0) / 2, a = r * 0.92; boxYaw(x, y0 + hh, z, 0, a, hh, a, col); boxYaw(x, y0 + hh, z, Math.PI / 4, a, hh, a, col); };
  const mesh = (name) => {
    if (!items.length) return null;
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.05 }), items.length), c = new THREE.Color();
    items.forEach((it, i) => { im.setMatrixAt(i, it.m); im.setColorAt(i, c.setRGB(it.col[0], it.col[1], it.col[2])); });
    im.name = name; im.frustumCulled = false; return im;
  };
  return { box, boxYaw, beam, seg, oct, mesh };
}
// linear albedos (Unity port VenueProps / VenueBridges / VenueSkyline)
const C = { white: [0.62, 0.62, 0.60], sandstone: [0.42, 0.34, 0.24], red: [0.45, 0.04, 0.03], lantern: [0.05, 0.06, 0.07], navy: [0.22, 0.24, 0.26],
  deckGrey: [0.12, 0.12, 0.13], concrete: [0.46, 0.45, 0.43], timber: [0.22, 0.16, 0.10], hull: [0.60, 0.60, 0.58], roof: [0.18, 0.10, 0.08],
  bridge: [0.40, 0.39, 0.37], deck: [0.30, 0.30, 0.31], rail: [0.55, 0.55, 0.53] };
const LOWRISE = [[0.52, 0.46, 0.36], [0.45, 0.42, 0.38], [0.58, 0.55, 0.50], [0.40, 0.30, 0.22]];   // San Diego stucco, adobe tile
const GLASS = [0.11, 0.14, 0.18], GLASS_LIGHT = [0.20, 0.25, 0.30], CONCRETE = [0.34, 0.33, 0.31];
const S = WORLD_SCALE;

export function createLandmarks(scene, opts = {}) {
  const id = opts.area && opts.area.harbor;
  const group = new THREE.Group(); group.name = `harbor-${id || 'none'}`;
  const api = { group, points: [], obstacles: [], footprints: [], nightLights: [], setShift() {}, setMode() {}, update() {}, dispose() {} };
  const data = DATA[id];
  if (!data) return api;
  const hAt = typeof opts.heightAt === 'function' ? opts.heightAt : () => 0;
  const ground = (x, z) => Math.max(0, hAt(x, z) || 0);
  const isW = typeof opts.isWater === 'function' ? opts.isWater : () => false;
  const dts = typeof opts.distanceToShore === 'function' ? opts.distanceToShore : () => NaN;
  const owned = [], night = [];   // night: materials lit in Night mode
  const own = (o) => { owned.push(o); return o; };
  const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const g = own(new THREE.BoxGeometry(w, h, d)); const o = new THREE.Mesh(g, m); o.position.set(x, y + h / 2, z); return o; };
  const cyl = (r0, r1, h, m, x = 0, y = 0, z = 0, seg = 16) => { const g = own(new THREE.CylinderGeometry(r1, r0, h, seg)); const o = new THREE.Mesh(g, m); o.position.set(x, y + h / 2, z); return o; };
  const place = (L, yaw = 0, sc = 1) => {   // a group at the landmark's lat/lon, on the ground
    const g = new THREE.Group(), p = latLonToWorld(L.at[0], L.at[1]);
    g.position.set(p.x, 0, p.z); g.rotation.y = yaw; g.scale.setScalar(sc); g.name = L.name || L.k; g.userData.p = p;
    group.add(g); return g;
  };
  const beaconLight = (g, y, color) => { const m = own(new THREE.MeshBasicMaterial({ color, fog: false })); const o = new THREE.Mesh(own(new THREE.SphereGeometry(0.9, 8, 6)), m); o.position.y = y; g.add(o); night.push(m); return o; };
  const cable = (pts, r, m) => new THREE.Mesh(own(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, r, 6)), m);

  let disposed = false;
  const detailDowntown = (L, skyBytes, coveredBoxes) => {   // OSM2World downtown (VenueDetail.cs): one mesh per texture, swapped in for the covered boxes
    fetchDetail(L.detail).then((buf) => {
      if (disposed) return;
      const d = readDetail(buf); if (d.skyBytes !== skyBytes) throw new Error('detail bake is stale against its skyline bake');
      const tl = new THREE.TextureLoader(), mats = [], dg = new THREE.Group(); dg.name = `${L.name || 'skyline'} detail`;
      d.tex.forEach((t, ti) => {
        const ps = d.parts.filter((p) => p.t === ti); if (!ps.length) return;
        const nv = ps.reduce((a, p) => a + p.nv, 0), ni = ps.reduce((a, p) => a + p.idx.length, 0);
        const pos = new Float32Array(nv * 3), nrm = new Int8Array(nv * 3), uv = new Float32Array(nv * 2), col = new Uint8Array(nv * 3), idx = new Uint32Array(ni);
        let v0 = 0, i0 = 0;
        for (const p of ps) { pos.set(p.pos, v0 * 3); nrm.set(p.nrm, v0 * 3); uv.set(p.uv, v0 * 2); col.set(p.col, v0 * 3); for (let i = 0; i < p.idx.length; i++) idx[i0 + i] = p.idx[i] + v0; v0 += p.nv; i0 += p.idx.length; }
        const g = own(new THREE.BufferGeometry());
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3, true)); g.setIndex(new THREE.BufferAttribute(idx, 1));
        g.computeBoundingSphere();
        // tint x texture: colours are linear albedo x 63.75 (0..4), so x4 on the normalized byte; OSM2World faces are single sided
        const m = own(new THREE.MeshStandardMaterial({ vertexColors: true, color: new THREE.Color(4, 4, 4), roughness: 0.8, metalness: 0.05, side: THREE.DoubleSide, emissive: 0x000000 }));
        if (t.name) {
          const map = own(tl.load(new URL(`./assets/skylines/detail/${t.name}.${t.overlay ? 'png' : 'jpg'}`, import.meta.url).href));
          map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4; m.map = map;
        }
        if (t.overlay) Object.assign(m, { alphaTest: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });   // window decals 4 cm proud of their wall
        night.push(m); mats.push(m);
        const o = new THREE.Mesh(g, m); o.name = `${L.name || 'skyline'} detail ${t.name || 'plain'}`;
        o.castShadow = !t.overlay; o.receiveShadow = true; o.userData.nearOnly = false;
        if (coveredBoxes[0]) o.layers.mask = coveredBoxes[0].layers.mask;   // the app draws far scenery in a second (far layer) pass
        dg.add(o);
      });
      group.add(dg);
      if (typeof api.onAdd === 'function') api.onAdd(dg);   // app.js: far layer, underwater tint, reflections, Firewatch look
      for (const o of coveredBoxes) o.visible = false;
      if (api.mode) api.setMode(api.mode);
      group.updateMatrixWorld(true);
    }).catch((e) => console.warn('harbor detail', L.name, e));   // the boxes stay
  };
  const kinds = {
    suspension(L) {   // towers at ±main/2 along local x; deck runs through with side spans; catenary cables + suspenders
      const g = place(L, yawOf(L.bearing + 90), WORLD_SCALE), m = mat(L.color || '#c0361f', { roughness: 0.6 }), M = L.main, S = L.side, T = L.towerH, D = L.deckH, W = L.width;
      g.add(box(M + 2 * S, 4.5, W, m, 0, D - 4.5, 0));
      for (const sx of [-M / 2, M / 2]) {
        for (const sz of [-W / 2 + 1, W / 2 - 1]) g.add(box(5, T + 20, 5, m, sx, -20, sz));
        for (const y of [D + 8, (D + T) / 2 + 20, T - 9]) g.add(box(4, 5, W, m, sx, y, 0));
      }
      const sag = (x0, x1, y0, y1, ym, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t - 4 * (ym) * t * (1 - t); return new THREE.Vector3(x, y, 0); });
      const top = T - 5, low = D + 3, mid = (top - low) * 0.95;
      for (const sz of [-W / 2 - 0.6, W / 2 + 0.6]) {
        const spans = [[-M / 2 - S, -M / 2, D + 1, top, 0], [-M / 2, M / 2, top, top, mid], [M / 2, M / 2 + S, top, D + 1, 0]];
        for (const [x0, x1, y0, y1, ym] of spans) {
          const pts = sag(x0, x1, y0, y1, ym).map((v) => (v.z = sz, v)); g.add(cable(pts, 1.2, m));
          if (ym > 0) { const pos = []; for (let i = 3; i < pts.length - 2; i++) pos.push(pts[i].x, pts[i].y, sz, pts[i].x, D - 1, sz); const lg = own(new THREE.BufferGeometry()); lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.add(new THREE.LineSegments(lg, own(new THREE.LineBasicMaterial({ color: new THREE.Color(L.color || '#c0361f') })))); }
        }
      }
      for (const sx of [-M / 2, M / 2]) beaconLight(g, T + 3, 0xff3030).position.x = sx;
    },
    arch(L) {   // steel through-arch: two parabolic chords, hangers, deck, four granite pylons
      const g = place(L, yawOf(L.bearing), WORLD_SCALE), m = mat('#7c8186', { roughness: 0.7 }), s = L.span, H = L.archH, D = L.deckH, W = L.width, ch = (a, dy) => Array.from({ length: 33 }, (_, i) => { const t = i / 32 * 2 - 1; return new THREE.Vector3(t * s / 2, D + (H - D) * (1 - t * t) + dy, a); });
      g.add(box(s + 360, 6, W, m, 0, D - 6, 0));
      const pos = [];
      for (const z of [-W / 2 + 4, W / 2 - 4]) {
        g.add(cable(ch(z, 0), 3.2, m)); g.add(cable(ch(z, -14 * 0.6), 3.2, m).translateY(-8));
        for (let i = 2; i < 31; i++) { const v = ch(z, 0)[i]; pos.push(v.x, v.y, z, v.x, D, z); }
      }
      const lg = own(new THREE.BufferGeometry()); lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.add(new THREE.LineSegments(lg, own(new THREE.LineBasicMaterial({ color: 0x6d7378 }))));
      for (const sx of [-s / 2, s / 2]) for (const sz of [-W / 2 - 4, W / 2 + 4]) g.add(box(16, 89, 14, mat('#a9a08f'), sx, -10, sz));
    },
    opera(L) {   // podium + paired shell sails stepping down toward the harbour (quarter-spheres)
      const g = place(L, yawOf(L.bearing + 90)), white = mat('#f0ece2', { roughness: 0.35, emissive: 0x000000 }), pod = mat('#c9b99a');
      g.add(box(120, 8, 185, pod, 0, -6, 0));
      const sailGeo = own(new THREE.SphereGeometry(1, 20, 14, 0, Math.PI, 0, Math.PI / 2));
      [[-26, 67, 38, 30], [-2, 52, 36, 36], [24, 40, 34, 30], [48, 28, 26, 26]].forEach(([z, h, w, len], i) => {
        for (const side of [-1, 1]) {
          const sail = new THREE.Mesh(sailGeo, white); sail.scale.set(w * 0.8, h, len * 1.25); sail.position.set(side * (14 + i * 2), 2, z * 1.1);
          sail.rotation.set(side * 0.30, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0); sail.rotation.order = 'YXZ'; g.add(sail);
        }
      });
      night.push(white);
    },
    tower(L) {
      const g = place(L), m = mat(L.color || '#d8d8d0'), h = L.h, r = L.r, y = ground(g.userData.p.x, g.userData.p.z); g.position.y = y - 2;
      if (L.shape === 'pyramid') { const o = new THREE.Mesh(own(new THREE.ConeGeometry(r * 1.45, h, 4)), m); o.position.y = h / 2; o.rotation.y = Math.PI / 4; g.add(o); g.add(box(5, 40, r * 2.4, m, -r * 0.9, h * 0.5, 0)); g.add(box(5, 40, r * 2.4, m, r * 0.9, h * 0.5, 0)); }
      else if (L.shape === 'box') { g.add(box(r * 2.2, h * 0.8, r * 2.2, m)); g.add(cyl(r * 0.5, r * 0.7, h * 0.2, mat('#6e6a5e'), 0, h * 0.8, 0, 4)); }
      else if (L.shape === 'needle') { g.add(cyl(r * 1.5, r, h * 0.9, m)); g.add(cyl(L.podR || 12, L.podR || 12, 14, mat('#c9a24a', { emissive: 0x000000 }), 0, h * (L.podAt || 0.8), 0, 20)); g.add(cyl(0.6, 1.2, h * 0.28, m, 0, h * 0.78, 0, 8)); beaconLight(g, h * 1.04, 0xff3030); }
      else { g.add(cyl(r * 1.15, r, h, m)); g.add(cyl(r * 1.3, r * 1.3, 4, mat('#b8ad98'), 0, h - 2, 0, 16)); }
    },
    lighthouse(L) {
      const g = place(L), r = L.r, h = L.h, y = ground(g.userData.p.x, g.userData.p.z); g.position.y = y - 1;
      const white = mat('#f4f1ea', { roughness: 0.5 }), red = mat('#c23a2c');
      if (L.house) {   // keeper's cottage with the lantern through its roof (Old Point Loma), real m
        const [w, d, hh] = L.house; g.position.y += hh - 0.5; g.add(box(w, hh, d, mat('#b9a27f'), 0, 0.5 - hh, 0)); g.add(box(w * 1.08, 1.6, d * 0.8, mat('#5a3a2c'), 0, 0.5, 0));
      }
      const n = L.bands || 0; if (n) { const bh = h / (n * 2); for (let i = 0; i < n * 2; i++) g.add(cyl(r * (1.2 - 0.3 * (i / (n * 2))), r * (1.2 - 0.3 * ((i + 1) / (n * 2))), bh, i % 2 ? red : white, 0, i * bh, 0, 14)); } else g.add(cyl(r * 1.25, r * 0.85, h, white, 0, 0, 0, 14));
      g.add(cyl(r * 1.3, r * 1.3, 0.8, mat('#2b2b2b'), 0, h, 0, 14)); g.add(cyl(r * 0.7, r * 0.7, r * 1.4, mat('#cfe8f0', { transparent: true, opacity: 0.55 }), 0, h + 0.8, 0, 12));
      const cap = new THREE.Mesh(own(new THREE.ConeGeometry(r * 0.95, r * 1.2, 12)), red); cap.position.y = h + 0.8 + r * 2; g.add(cap);
      beaconLight(g, h + 0.8 + r * 0.7, 0xfff0b0);
    },
    fort(L) {
      const g = place(L), y = ground(g.userData.p.x, g.userData.p.z); g.position.y = y; g.rotation.y = L.bearing != null ? yawOf(L.bearing) : 0;
      const m = mat(L.color || '#a99a7c'), w = L.w, d = L.d, h = L.h, t = 3.5;
      g.add(box(w, h, d, m)); g.add(box(w * 0.7, h * 0.55, d * 0.6, mat('#8f8268'), 0, h, 0));
      for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) g.add(cyl(t * 1.2, t * 1.2, h * 1.25, m, x, 0, z, 10));
      if (L.towerH) { g.add(cyl(3.2, 2.6, L.towerH, mat('#e4dfd2'), w * 0.2, h, 0, 12)); beaconLight(g, h + L.towerH + 2, 0xfff0b0).position.x = w * 0.2; }
    },
    cluster(L) {   // a skyline: n boxes, tallest toward the centre
      const p = latLonToWorld(L.at[0], L.at[1]), R = rng(L.seed || 1), n = L.n, geo = own(new THREE.BoxGeometry(1, 1, 1));
      const m = own(mat('#9fa6ad', { roughness: 0.55, metalness: 0.2, emissive: 0x000000 })); night.push(m);
      const im = new THREE.InstancedMesh(geo, m, n), M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < n; i++) {
        const a = R() * Math.PI * 2, rr = L.r * Math.sqrt(R()) * WORLD_SCALE, x = p.x + Math.cos(a) * rr, z = p.z + Math.sin(a) * rr, k = 1 - rr / (L.r * WORLD_SCALE);
        const h = L.hMin + (L.hMax - L.hMin) * Math.pow(R(), 1.6) * (0.35 + 0.65 * k), w = 18 + R() * 26, d = 18 + R() * 26, y = ground(x, z);
        if (y <= 0.3) { M4.makeScale(0, 0, 0); } else M4.compose(new THREE.Vector3(x, y - 3 + h / 2, z), q.setFromAxisAngle(up, R() * Math.PI), new THREE.Vector3(w, h + 3, d));
        im.setMatrixAt(i, M4); im.setColorAt(i, c.setHSL(0.58 + R() * 0.08, 0.06 + R() * 0.1, 0.55 + R() * 0.3));
      }
      im.name = L.name || 'cluster'; im.frustumCulled = false; group.add(im);
    },

    // ---- ported from the Unity port (VenueSkyline / VenueBridges / VenueProps) ----
    skyline(L) {   // OSM footprints, grounded on the DEM: walls from SKIRT below the lowest ground sample, roof at mean ground + h x 0.7
      const buf = SKY[L.src]; if (!buf) return;
      const bs = readSkyline(buf), CHUNK = 500, SKIRT = 1.5, minH = opts.quality === 'low' ? 12 : 0, chunks = new Map();
      const DC = DETAIL_COVERED[L.detail], covered = new Set(DC && DC.skyBytes === buf.byteLength ? DC.covered : []);   // boxes the detailed downtown replaces: own chunks, hidden once it loads
      const lin = (u) => { u /= 255; return u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4); };
      const hh0 = (bi) => (Math.imul(bi + 1, 2654435761) >>> 0) >>> 7;
      bs.forEach((b, bi) => {
        let f = b.foot; if (f.length < 3 || b.h < minH) return;
        let area = 0; for (let i = 0; i < f.length; i++) { const a = f[i], c = f[(i + 1) % f.length]; area += a.x * c.y - c.x * a.y; }
        if (Math.abs(area) < 1e-2) return;
        if (area > 0) f = f.slice().reverse();   // (x, z) area < 0: walls face (-dz, dx), outward
        let gMin = Infinity, gSum = 0, wet = 0, cx = 0, cz = 0;
        for (const p of f) { let h = hAt(p.x, p.y) || 0; if (isW(p.x, p.y)) { wet++; h = 0.8; } gMin = Math.min(gMin, h); gSum += h; cx += p.x; cz += p.y; }
        cx /= f.length; cz /= f.length;
        const gMean = gSum / f.length, top = gMean + b.h * S;
        let bot = b.minH > 0 ? gMean + b.minH * S : gMin - SKIRT;
        if (wet === f.length) bot = Math.min(bot, -1.5);   // pier pilings reach into the water
        if (!(top > bot + 0.5)) return;
        const key = `${Math.floor(cx / CHUNK)},${Math.floor(cz / CHUNK)}${covered.has(bi) ? 'd' : ''}`;
        let B = chunks.get(key); if (!B) chunks.set(key, (B = { p: [], n: [], c: [], uv: [], rp: [], rn: [], rc: [], d: covered.has(bi) }));
        let col;
        if (b.rgb[0] + b.rgb[1] + b.rgb[2] > 0) col = b.rgb.map(lin);
        else {
          const hh = (Math.imul(bi, 2654435761) ^ ((f[0].x * 31 + f[0].y * 17) | 0)) >>> 0;
          col = b.h > 60 ? ((hh & 1) ? GLASS_LIGHT : GLASS) : b.h > 25 ? ((hh & 3) ? CONCRETE : GLASS) : LOWRISE[(hh >>> 3) % LOWRISE.length];
        }
        const foot = col.map((u) => u * 0.55), roof = col.map((u) => u * 0.72);
        const tri = (a, b2, c, n, ca, cb, cc) => { B.rp.push(...a, ...b2, ...c); B.rn.push(...n, ...n, ...n); B.rc.push(...ca, ...cb, ...cc); };   // roofs (no facade)
        const wall = (a, b2, c, n, ca, cb, cc, ua, ub, uc) => { B.p.push(...a, ...b2, ...c); B.n.push(...n, ...n, ...n); B.c.push(...ca, ...cb, ...cc); B.uv.push(...ua, ...ub, ...uc); };
        const vb = (bot - gMean) / FACADE_H, vt = (top - gMean) / FACADE_H;   // floors count up from the ground
        let s0 = (hh0(bi) % 4) * 3;   // stagger the window grid per building
        for (let i = 0; i < f.length; i++) {   // walls, darker at the foot, with the facade tile in world m
          const a = f[i], c = f[(i + 1) % f.length], dx = c.x - a.x, dz = c.y - a.y, l = Math.hypot(dx, dz); if (l < 1e-2) continue;
          const n = [-dz / l, 0, dx / l], A0 = [a.x, bot, a.y], C0 = [c.x, bot, c.y], C1 = [c.x, top, c.y], A1 = [a.x, top, a.y], ua = s0 / FACADE_W, uc = (s0 += l) / FACADE_W;
          wall(A0, C0, C1, n, foot, foot, col, [ua, vb], [uc, vb], [uc, vt]); wall(A0, C1, A1, n, foot, col, col, [ua, vb], [uc, vt], [ua, vt]);
        }
        const T = THREE.ShapeUtils.triangulateShape(f, []);
        for (const [i0, i1, i2] of T) {   // roof, facing up
          const a = f[i0], b2 = f[i1], c = f[i2], up = (b2.y - a.y) * (c.x - a.x) - (b2.x - a.x) * (c.y - a.y) > 0;
          const P = (p) => [p.x, top, p.y];
          if (up) tri(P(a), P(b2), P(c), [0, 1, 0], roof, roof, roof); else tri(P(a), P(c), P(b2), [0, 1, 0], roof, roof, roof);
        }
      });
      const F = facadeTextures();
      const m = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05, emissive: 0x000000, map: F.map, emissiveMap: F.emissiveMap })); night.push(m);
      const mRoof = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.05 }));
      let i = 0; const coveredBoxes = [];
      for (const B of chunks.values()) {
        if (!B.p.length) continue;
        const g = own(new THREE.BufferGeometry()), nw = B.p.length / 3, nr = B.rp.length / 3;
        g.setAttribute('position', new THREE.Float32BufferAttribute(B.p.concat(B.rp), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n.concat(B.rn), 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(B.c.concat(B.rc), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv.concat(new Array(nr * 2).fill(0)), 2));
        g.addGroup(0, nw, 0); g.addGroup(nw, nr, 1);
        g.computeBoundingSphere();
        const o = new THREE.Mesh(g, [m, mRoof]); o.name = `${L.name || 'skyline'} ${i++}`; group.add(o);
        if (B.d) coveredBoxes.push(o);
      }
      if (L.detail && covered.size && opts.detail !== false) detailDowntown(L, buf.byteLength, coveredBoxes);
    },
    girder(L) {   // curved concrete box girder on column pairs, rising to the navigation span (VenueBridges Girder)
      const STEP = 5 * S, OVERRUN = 150 * S, MAXHALF = 2600 * S, THICK = 3.2 * S, hw = L.width * S * 0.5;
      const c0 = latLonToWorld(L.at[0], L.at[1]), dirOf = (deg) => bearingToDir(deg);
      const march = (sgn) => {
        const pts = []; let x = c0.x, z = c0.z, s = 0, over = -1, land = 0;
        while (s < MAXHALF) {
          s += STEP;
          const d = dirOf(L.axis + (L.curve || 0) * (sgn * s) / (2 * MAXHALF * 0.6)); x += d.x * STEP * sgn; z += d.z * STEP * sgn; pts.push([x, z]);
          land = isW(x, z) ? 0 : land + STEP;
          if (over < 0 && land >= 20 * S) over = s;
          if (over >= 0 && s - over >= OVERRUN) break;
        }
        return pts;
      };
      const fwd = march(1), back = march(-1).reverse(), P = [...back, [c0.x, c0.z], ...fwd], ci = back.length;
      const sBack = back.length * STEP, sFwd = fwd.length * STEP, nav = L.navSpan * S * 0.5, topY = L.clearance * S + THICK, low = 8 * S;
      const Y = P.map((_, i) => { const s = (i - ci) * STEP, end = s < 0 ? sBack : sFwd, u = Math.min(1, Math.max(0, (Math.abs(s) - nav) / Math.max(1, end - nav))); return topY + (low - topY) * u * u * (3 - 2 * u); });
      const at = (s) => { const f = Math.min(Math.max(ci + s / STEP, 0), P.length - 1.001), i = f | 0, t = f - i; return [P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t, Y[i] + (Y[i + 1] - Y[i]) * t]; };
      const k = boxKit(), V = (x, y, z) => new THREE.Vector3(x, y, z);
      for (let i = 0; i + 1 < P.length; i += 4) {
        const j = Math.min(i + 4, P.length - 1), a = V(P[i][0], Y[i] - THICK / 2, P[i][1]), b = V(P[j][0], Y[j] - THICK / 2, P[j][1]);
        k.seg(a, b, THICK / 2, hw, C.deck);
        const side = new THREE.Vector3().subVectors(b, a).normalize().cross(V(0, 1, 0)).normalize().multiplyScalar(hw - 0.2), upv = V(0, THICK / 2 + 0.5, 0);
        k.beam(a.clone().add(upv).add(side), b.clone().add(upv).add(side), 0.25, C.rail); k.beam(a.clone().add(upv).sub(side), b.clone().add(upv).sub(side), 0.25, C.rail);
      }
      const span = L.maxSpan * S;
      for (const sgn of [-1, 1]) for (let s = nav; s < (sgn < 0 ? sBack : sFwd) - 1; s += span) {   // column pairs + pier cap
        const [px, pz, py] = at(sgn * s), deckBot = py - THICK, gh = hAt(px, pz) || 0, bot = gh > 0 ? gh - 1 : Math.min(-2, gh - 0.5);
        const a = at(sgn * s + STEP), b = at(sgn * s - STEP), tl = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, tx = (a[0] - b[0]) / tl, tz = (a[1] - b[1]) / tl, hh = (deckBot - bot) / 2;
        for (const sd of [-1, 1]) k.boxYaw(px - tz * sd * hw * 0.55, bot + hh, pz + tx * sd * hw * 0.55, Math.atan2(tz, tx), 1.4, hh, 1.4, C.bridge);
        k.boxYaw(px, deckBot - 1, pz, Math.atan2(tx, -tz), hw * 0.75, 1, 1.2, C.bridge);
        api.obstacles.push({ x: px, z: pz, r: hw, what: L.name || 'bridge pier' });
      }
      const im = k.mesh(L.name || 'girder'); if (im) group.add(im);
    },
    carrier(L) {   // USS Midway (CV-41) at Navy Pier: hull, hangar, angled flight deck, island, parked aircraft, the pier along her side
      const p = latLonToWorld(L.at[0], L.at[1]), d = bearingToDir(L.heading), ax = [d.x, d.z], ac = [-d.z, d.x], yaw = Math.atan2(d.z, d.x), k = boxKit();
      const P = (fa, fc) => [p.x + ax[0] * fa + ac[0] * fc, p.z + ax[1] * fa + ac[1] * fc];
      k.boxYaw(p.x, 1.8, p.z, yaw, 96, 5.8, 12, C.navy);
      let q = P(98, 0); k.boxYaw(q[0], 2.5, q[1], yaw, 8, 5, 7, C.navy);
      k.boxYaw(p.x, 9.6, p.z, yaw, 100, 2.2, 15, C.navy);
      q = P(-4, 3); k.boxYaw(q[0], 12.3, q[1], yaw + 0.06, 104, 0.5, 25, C.deckGrey);
      const isl = P(10, 21); k.boxYaw(isl[0], 19, isl[1], yaw, 14, 6.5, 3.2, C.navy); k.beam(new THREE.Vector3(isl[0], 25, isl[1]), new THREE.Vector3(isl[0], 38, isl[1]), 0.5, C.navy);
      for (let i = 0; i < 7; i++) { q = P(-(70 - i * 18), -9); k.boxYaw(q[0], 13.4, q[1], yaw, 5, 0.6, 0.8, C.navy); k.boxYaw(q[0], 13.4, q[1], yaw, 1.2, 0.25, 4.5, C.navy); }
      q = P(0, 34); k.boxYaw(q[0], 1.2, q[1], yaw, 120, 1.6, 12, C.concrete);
      const im = k.mesh(L.name || 'carrier'); if (im) group.add(im);
      api.obstacles.push({ x: p.x, z: p.z, r: 160 * S, what: L.name || 'carrier' });
    },
    skeleton(L) {   // New Point Loma Light (1891): four iron legs to a watch room and lantern at the waterline
      const p = latLonToWorld(L.at[0], L.at[1]), y = hAt(p.x, p.z) || 0, h = L.h * S * 0.92, k = boxKit();
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; k.beam(new THREE.Vector3(p.x + Math.cos(a) * 3.2, y - 1, p.z + Math.sin(a) * 3.2), new THREE.Vector3(p.x, y + h, p.z), 0.22, C.white); }
      k.oct(p.x, p.z, y + h * 0.52, y + h * 0.78, 1.1, C.white);
      k.oct(p.x, p.z, y + h, y + h + 0.4, 1.4 * S * 0.95, C.deckGrey); k.oct(p.x, p.z, y + h + 0.4, y + h + 2.6, 1.4 * S * 0.55, C.lantern); k.oct(p.x, p.z, y + h + 3.1, y + h + 4.1, 1.4 * S * 0.62, C.red);
      const im = k.mesh(L.name || 'skeleton'); if (im) group.add(im);
      const g = new THREE.Group(); g.position.set(p.x, 0, p.z); group.add(g); beaconLight(g, y + h + 1.6, 0xfff0b0);
    },
    marina(L) {   // a main dock with finger piers and boats in the slips, only in sheltered water (4-180 m off the shore) clear of the race legs
      const c = latLonToWorld(L.at[0], L.at[1]), d = bearingToDir(L.heading), ac = [-d.z, d.x], yaw = Math.atan2(d.z, d.x), len = L.len * S, R = rng(L.seed || 7), k = boxKit();
      const lanes = [], gs = ((opts.area && opts.area.race && opts.area.race.gates) || []).map((g) => ({ x: g.x * S, z: g.z * S }));
      for (let i = 0; i + 1 < gs.length; i++) lanes.push([gs[i], gs[i + 1]]);
      const segD = (x, z, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - a.x - dx * t, z - a.z - dz * t); };
      const ok = (x, z) => { if (!isW(x, z)) return false; const s = dts(x, z); if (Number.isFinite(s) && s < 1e4 && !(s > 4 && s < 180)) return false; return lanes.every(([a, b]) => segD(x, z, a, b) >= 90); };
      for (let s = -len / 2; s <= len / 2; s += 9) {
        const mx = c.x + d.x * s, mz = c.z + d.z * s; if (!ok(mx, mz)) continue;
        k.boxYaw(mx, 0.35, mz, yaw, 4.6, 0.25, 1.2, C.timber);
        for (const sd of [-1, 1]) {
          if ((Math.trunc(s / 9) & 1) === 0 && ok(mx + ac[0] * sd * 6, mz + ac[1] * sd * 6) && ok(mx + ac[0] * sd * 11, mz + ac[1] * sd * 11)) k.boxYaw(mx + ac[0] * sd * 6, 0.3, mz + ac[1] * sd * 6, yaw + Math.PI / 2, 5.5, 0.2, 0.5, C.timber);
          if (R() < 0.18) continue;   // an empty slip
          const o = 6 + R() * 1.5, bx = mx + ac[0] * sd * o + d.x * 4.5, bz = mz + ac[1] * sd * o + d.z * 4.5; if (!ok(bx, bz)) continue;
          const bl = 5.5 + R() * 4, by = Math.atan2(ac[1] * sd, ac[0] * sd);
          k.boxYaw(bx, 0.55, bz, by, bl * 0.5, 0.65, bl * 0.17, C.hull); k.boxYaw(bx, 1.35, bz, by, bl * 0.18, 0.35, bl * 0.12, C.white);
          if (R() < 0.7) k.beam(new THREE.Vector3(bx, 1.1, bz), new THREE.Vector3(bx, 1.1 + bl * 1.3, bz), 0.07, C.white);
        }
      }
      const im = k.mesh(L.name || 'marina'); if (im) group.add(im);
    },
  };
  for (const L of data.landmarks || []) { const f = kinds[L.k]; if (f) try { f(L); } catch (e) { console.warn('harbor landmark', L.name, e); } }
  group.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.userData.nearOnly = false; } });
  for (const L of data.landmarks || []) if (L.name) api.points.push({ name: L.name, ...latLonToWorld(L.at[0], L.at[1]) });

  api.setShift = (x, z) => { group.position.set(x || 0, 0, z || 0); group.updateMatrixWorld(true); };
  api.setMode = (m) => { api.mode = m; for (const x of night) { if (x.emissive) { x.emissive.set(0xffc880); x.emissiveIntensity = m === 'night' ? 0.55 : 0; } else x.visible = true; } };
  api.dispose = () => { disposed = true; scene.remove(group); owned.forEach((o) => o.dispose && o.dispose()); };
  return api;
}
