// underwaterLife.js — look 31: swaying kelp, submerged river rocks and schooling fish on the lakebed.
// look 33: tufts ~2.2x fuller in dense clusters, four root→tip palettes; bigger warm shallow boulders.
// look 32: kelp = curved multi-blade tufts placed only inside the shared weed-bed mask (weedMask.js, the same mask
// the lakebed shader paints its weed floor from); rocks = granite / river-stone cobble clusters sunk into the bed.
// Instanced, high quality tier only (terrain.js calls this from buildLakebed, which 'low' skips).
// Every mesh is named terrain.uw* so env.js puts it in the refraction pre-pass (it bends, absorbs and
// takes caustics like the bed). Nothing here reaches the surface: kelp tops stay ≤ LOOK.underwaterLife.topClear
// under y = 0, rocks the same, fish between -0.7 m and the bed + 0.35 m.
import * as THREE from 'three';
import { weedMask, weedCover } from './weedMask.js';   // look 32 / 33
import { WATER_OPT } from './waterOptics.js';
import { bearingToDir } from './world.js';

const RK_LACE = `
vec2 rkH(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float rkLace(vec2 p, float t, float w) {
  vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = 0.5 + 0.5 * sin(t + 6.2831 * rkH(i + g)); vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return 1.0 - smoothstep(0.0, w, sqrt(d2) - sqrt(d1));
}
`;
// --- small deterministic noise (no imports from terrain) -------------------------------------------------------
function hash(i, j) {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// --- geometry helpers --------------------------------------------------------------------------------------------
function merge(geos) {   // non-indexed merge of position / normal / aH (same attributes on every part)
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'aH']) {
    const size = parts[0].attributes[name].itemSize;
    const arr = new Float32Array(parts.reduce((s, g) => s + g.attributes[name].array.length, 0));
    let o = 0;
    for (const g of parts) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}
// look 32: one merged kelp tuft: `blades` arched ribbons fanning out from a shared root at varied yaw / lean, each
// 6 segments, widening off the root and tapering to a rounded point; aH = 0 at the root → 1 at each tip. Built for a
// tallest top of 1 m (instances scale y by the tuft height); widths in metres at xz scale 1.
function tuftGeometry(K, rnd) {
  const P = [], H = [], I = [], SEG = 6;
  let top = 0;
  for (let b = 0; b < K.blades; b++) {
    const yaw = (b / K.blades) * Math.PI * 2 + (rnd() - 0.5) * 0.7;
    const lean = 0.1 + 0.32 * rnd(), arch = 0.35 + 0.55 * rnd();     // base lean and extra outward bend toward the tip (rad)
    const len = (0.62 + 0.38 * rnd()) * 1.15, w = K.bladeWidth[0] + rnd() * (K.bladeWidth[1] - K.bladeWidth[0]);
    const twist = (rnd() - 0.5) * 1.2, cy = Math.cos(yaw), sy = Math.sin(yaw);
    let out = 0.015, up = 0;
    const base = P.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG;
      if (k > 0) { const ang = lean + arch * t * t, ds = len / SEG; out += ds * Math.sin(ang); up += ds * Math.cos(ang); }
      const wt = w * (0.5 + 0.5 * Math.sin(Math.min(1, t * 2.2) * Math.PI / 2)) * Math.pow(Math.max(0, 1 - Math.pow(t, 2.4)), 0.55);
      const sa = yaw + Math.PI / 2 + twist * t, sx = Math.cos(sa) * wt / 2, sz = Math.sin(sa) * wt / 2;
      const px = out * cy, pz = out * sy;
      P.push(px - sx, up, pz - sz, px + sx, up, pz + sz); H.push(t, t);
      if (k > 0) { const a = base + (k - 1) * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      top = Math.max(top, up);
    }
  }
  for (let i = 1; i < P.length; i += 3) P[i] /= top;               // tallest blade top = 1 (x, z stay in metres)
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('aH', new THREE.BufferAttribute(new Float32Array(H), 1));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}
// look 36: a low bushy / fan seaweed cluster: `fronds` leaf-shaped ribbons radiating from one root at mixed
// elevations (flat fans that hug the floor to near-upright crossed fronds), each widening to mid-leaf and drooping
// at the tip; aH = 0 at the root → 1 at the tips. Normalised to 1 m across and 1 m tall (instances scale x/z by the
// width, y by the height).
function bushGeometry(fronds, rnd) {
  const P = [], H = [], I = [], SEG = 4;
  for (let b = 0; b < fronds; b++) {
    const yaw = (b / fronds) * Math.PI * 2 + (rnd() - 0.5) * 0.8, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const elev = (b % 3 === 0 ? 1.0 + 0.3 * rnd() : 0.35 + 0.45 * rnd());   // every third frond stands up (crossed)
    const len = 0.55 + 0.45 * rnd(), w = 0.22 + 0.14 * rnd(), droop = 0.6 + 0.6 * rnd();
    let out = 0.02, up = 0; const base = P.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG;
      if (k > 0) { const ang = elev - droop * t * t, ds = len / SEG; out += ds * Math.cos(ang); up += ds * Math.sin(ang); }
      const wt = w * Math.pow(Math.sin(Math.min(1, t * 1.15) * Math.PI), 0.7) + 0.01;
      const sx = -sy * wt / 2, sz = cy * wt / 2, px = out * cy, pz = out * sy;
      P.push(px - sx, up, pz - sz, px + sx, up, pz + sz); H.push(t, t);
      if (k > 0) { const a = base + (k - 1) * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
  let rx = 0, ry = 0;
  for (let i = 0; i < P.length; i += 3) { rx = Math.max(rx, Math.hypot(P[i], P[i + 2])); ry = Math.max(ry, P[i + 1]); }
  for (let i = 0; i < P.length; i += 3) { P[i] *= 0.5 / rx; P[i + 2] *= 0.5 / rx; P[i + 1] = Math.max(0, P[i + 1]) / ry; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('aH', new THREE.BufferAttribute(new Float32Array(H), 1));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}
// look 36: a stylised coral / freshwater sponge cluster: `branches` tapered or flared 6-sided tubes fanning out of a
// shared base, some capped with a knobbed (low-poly icosahedron) tip. Normalised to 1 m tall at scale 1.
function coralGeometry(branches, rnd) {
  const parts = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), up = new THREE.Vector3(0, 1, 0);
  for (let b = 0; b < branches; b++) {
    const yaw = (b / branches) * Math.PI * 2 + (rnd() - 0.5) * 0.9, tilt = b === 0 ? 0.08 * rnd() : 0.25 + 0.45 * rnd();
    const len = (b === 0 ? 0.85 : 0.45 + 0.4 * rnd()), flare = rnd() < 0.45;
    const rb = 0.06 + 0.03 * rnd(), rt = flare ? rb * (1.5 + 0.6 * rnd()) : rb * (0.35 + 0.25 * rnd());
    const g = new THREE.CylinderGeometry(rt, rb, len, 6, 1, !flare);
    g.translate(0, len / 2, 0);
    e.set(Math.cos(yaw) * tilt, 0, Math.sin(yaw) * tilt); q.setFromEuler(e);
    g.applyMatrix4(m.compose(new THREE.Vector3(0, 0, 0), q, new THREE.Vector3(1, 1, 1)));
    parts.push(g);
    if (!flare) {   // knobbed tip
      const k = new THREE.IcosahedronGeometry(rt * 1.9 + 0.03, 0), tip = up.clone().multiplyScalar(len).applyQuaternion(q);
      k.translate(tip.x, tip.y, tip.z); parts.push(k);
    }
  }
  for (const g of parts) {
    const n = g.attributes.position.count, h = new Float32Array(n);
    for (let i = 0; i < n; i++) h[i] = Math.max(0, g.attributes.position.getY(i));
    g.setAttribute('aH', new THREE.BufferAttribute(h, 1));
    if (g.attributes.uv) g.deleteAttribute('uv');
  }
  const out = merge(parts);
  let top = 0; const p = out.attributes.position;
  for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
  p.array.forEach((_, i) => { p.array[i] /= top; });
  const a = out.attributes.aH; for (let i = 0; i < a.count; i++) a.array[i] /= top;
  out.computeVertexNormals();
  parts.forEach((g) => g.dispose());
  return out;
}
// ~11-triangle fish, nose +z, 0.3 m long: tapered fusiform body, forked tail, dorsal fin
function fishGeometry() {
  const N = [0, 0, 0.15], T = [0, 0.032, 0.0], B = [0, -0.028, 0.0], Lf = [-0.026, 0, 0.0], Rt = [0.026, 0, 0.0];
  const TB = [0, 0, -0.09], FT = [0, 0.05, -0.165], FB = [0, -0.045, -0.165], FK = [0, 0, -0.13];
  const DF = [0, 0.055, -0.02], DB = [0, 0.03, 0.03];
  const tris = [
    [N, T, Rt], [N, Rt, B], [N, B, Lf], [N, Lf, T],            // head to the widest ring
    [T, TB, Rt], [Rt, TB, B], [B, TB, Lf], [Lf, TB, T],        // ring to the tail root
    [TB, FT, FK], [TB, FK, FB],                                // forked tail
    [DB, DF, T],                                               // dorsal fin
  ];
  const pos = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => t.forEach((v, k) => pos.set(v, i * 9 + k * 3)));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * @param {object} o
 * @param {object} o.LOOK        look.js
 * @param {(x:number, z:number)=>number} o.depthAt  smooth bed depth (m, > 0 in water, 0 on land)
 * @param {THREE.Group} o.group  terrain group to add to
 * @param {object} o.stats       terrain stats (meshes, triangles)
 * @param {Array} o.disposables
 */
export function buildUnderwaterLife({ LOOK, depthAt, group, stats, disposables }) {
  const U = LOOK.underwaterLife;
  if (!U || U.on === false) return null;
  let seed = 1;
  const rnd = () => hash(seed++, 9173);
  const [rx0, rz0, rx1, rz1] = U.region;
  const clock = { value: 0 }, phaseClock = { last: -1 };
  const tick = () => { clock.value = performance.now() / 1000; };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  const out = { kelp: 0, kelpTris: 0, bush: 0, bushTris: 0, coral: 0, coralTris: 0, rocks: 0, rockTris: 0, fish: 0 };
  const WM = LOOK.lakebed?.weedMask;
  const wmAt = (x, z, d) => (WM ? weedMask(x, z, d, WM) : 0);
  const coverAt = (x, z, d) => (WM ? weedCover(x, z, d, WM) : 0);   // look 33: the floor's painted weed cover
  // look 40 (Grant: winding open sandy channels between the rock / weed clusters, so turquoise-over-sand reads from above):
  // bands where a domain-warped stripe field crosses zero, U.channels.width m wide, every ~U.channels.spacing m, running
  // along U.channels.angle. Kelp, bush and rock clusters (and so the coral beside the rocks) stay out of them.
  const CHN = U.channels;
  const vn = (x, z) => { const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, u = fx * fx * (3 - 2 * fx), w = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c2 = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return (a + (b - a) * u) * (1 - w) + (c2 + (d - c2) * u) * w; };
  const inChannel = (x, z) => {
    if (!CHN || !(CHN.width > 0)) return false;
    const ca = Math.cos(CHN.angle), sa = Math.sin(CHN.angle), S = CHN.warpScale;
    const wx = x + (vn(x / S + 4.1, z / S - 2.3) - 0.5) * 2 * CHN.warp, wz = z + (vn(x / S - 9.7, z / S + 6.1) - 0.5) * 2 * CHN.warp;
    const across = -sa * wx + ca * wz;                                  // distance across the channel direction
    const ph = across / CHN.spacing - Math.floor(across / CHN.spacing + 0.5);   // −0.5..0.5 within one spacing
    return Math.abs(ph) * CHN.spacing < 0.5 * CHN.width * (0.7 + 0.6 * vn(x / 17 + 1.3, z / 17 - 3.3));
  };

  // look 33 / 36: root → tip gradient (root colour aKBase, tip = instance colour) with a current sway pinned at the root
  // (aH = 0) growing as aH^pw; one program per key
  function swayMaterial(key, roughness, ax, az, pw) {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness: 0, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uKelpTime = clock;
      sh.vertexShader = 'uniform float uKelpTime;\nattribute float aH;\nattribute vec3 aKBase;\nvarying float vKH;\nvarying vec3 vKBase;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vKH = aH; vKBase = aKBase;
        {   // root pinned (aH = 0)
          vec4 kb = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float sway = pow(aH, ${pw.toFixed(2)});
          transformed.x += sin(uKelpTime * 1.4 + kb.x * 0.4 + kb.z * 0.3) * ${ax.toFixed(3)} * sway;
          transformed.z += cos(uKelpTime * 1.1 + kb.z * 0.5) * ${az.toFixed(3)} * sway;
        }`);
      sh.fragmentShader = 'varying float vKH;\nvarying vec3 vKBase;\n' + sh.fragmentShader.replace('#include <color_fragment>', `
        diffuseColor.rgb *= mix(vKBase * (0.75 + 0.25 * smoothstep(0.0, 0.2, vKH)), vColor, smoothstep(0.05, 0.95, vKH));`);
    };
    mat.customProgramCacheKey = () => key;
    disposables.push(mat);
    return mat;
  }

  const rockList = [];   // look 36: the coral / sponge and some bushy weed anchor on these
  // ---- granite / river-stone cobble clusters (look 32) -----------------------------------------------------------
  // 3–5 rocks of mixed sizes per cluster, in the 0.3–3.5 m shallows, most along the edges of the weed beds.
  // Flattened (y × 0.45–0.65) and sunk so `sink` of each rock's height is under the bed.
  {
    const R = U.rocks, rocks = [], RAD = 0.45 * 1.15;                 // geometry radius incl. the vertex jitter
    for (let t = 0; t < R.clusters * 400 && rocks.length < R.clusters * R.perCluster[1]; t++) {
      if (rocks.length >= R.clusters * (R.perCluster[0] + R.perCluster[1]) / 2) break;
      const cx = rx0 + rnd() * (rx1 - rx0), cz = rz0 + rnd() * (rz1 - rz0), cd = depthAt(cx, cz);
      if (cd < R.depth[0] || cd > R.depth[1]) continue;
      if (inChannel(cx, cz)) continue;   // look 40
      const m = wmAt(cx, cz, cd), edge = m > R.edge[0] && m < R.edge[1];
      if (!edge && rnd() < R.edgeShare) continue;                     // most clusters hug the weed-bed edges
      if (m >= R.edge[1]) continue;                                   // not inside the beds
      const nR = R.perCluster[0] + Math.floor(rnd() * (R.perCluster[1] - R.perCluster[0] + 1));
      for (let k = 0; k < nR; k++) {
        const a = rnd() * 6.283, rr = k === 0 ? 0 : R.spread * (0.35 + 0.65 * rnd());
        const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr, dep = depthAt(x, z);
        if (dep < R.depth[0] * 0.8 || dep > R.depth[1] + 0.5) continue;
        const dia = k === 0 || rnd() < 0.25 ? R.boulder[0] + rnd() * (R.boulder[1] - R.boulder[0]) : R.cobble[0] + rnd() * (R.cobble[1] - R.cobble[0]);   // look 33: boulders 0.5–1.2 m across, cobbles
        const s = dia / 0.9;   // the icosahedron is 0.9 m across at scale 1
        let sy = s * (R.scaleY[0] + rnd() * (R.scaleY[1] - R.scaleY[0]));
        // centre = bed − ry + (1 − sink)·2ry → top = bed + (1 − 2 sink + 1)… keep the top ≤ topClear under y = 0
        const ryOf = (yy) => RAD * yy;
        const topOf = (yy) => -dep + ryOf(yy) * (1 - 2 * R.sink) + ryOf(yy);
        if (topOf(sy) > -U.topClear) sy = (dep - U.topClear) / (RAD * (2 - 2 * R.sink));
        if (sy < 0.08) continue;
        rocks.push([x, -dep + ryOf(sy) * (1 - 2 * R.sink), z, s * (0.85 + 0.3 * rnd()), sy, s * (0.75 + 0.4 * rnd()), rnd()]);
      }
    }
    if (rocks.length) {
      const jit = (g, gi) => {
        const p = g.attributes.position;   // chiseled polygonal granite facets + flat base
        const planes = [];
        for (let k = 0; k < 7; k++) {
          const a = gi * 2.1 + k * 2.39996, b = (hash(k + 3, gi * 17 + 5) - 0.35) * 1.1;
          const nx = Math.cos(a) * Math.cos(b), ny = Math.sin(b), nz = Math.sin(a) * Math.cos(b);
          const d = 0.27 + 0.14 * hash(gi * 31 + k, k * 13 + 7);
          planes.push([nx, ny, nz, d]);
        }
        for (let i = 0; i < p.count; i++) {
          let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const k = 0.88 + 0.24 * hash(Math.round(x * 97 + y * 31) + gi * 7, Math.round(z * 53));
          x *= k; y *= k; z *= k;
          for (const [nx, ny, nz, d] of planes) {
            const dot = x * nx + y * ny + z * nz;
            if (dot > d) { const ex = dot - d; x -= nx * ex; y -= ny * ex; z -= nz * ex; }
          }
          p.setXYZ(i, x, Math.max(y, -0.30), z);
        }
        g.computeVertexNormals(); disposables.push(g); return g;
      };
      const geos = [jit(new THREE.IcosahedronGeometry(0.45, 1), 0), jit(new THREE.DodecahedronGeometry(0.45, 0), 1), jit(new THREE.OctahedronGeometry(0.45, 1), 2)];
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true });
      // look 43 (Grant's target: mossy boulders): slope-driven moss. Up-facing faces (world normal y above ramp[0], full by ramp[1])
      // take a two-tone moss green broken by a low-frequency world-space patch noise; flanks keep the granite / cobble colour.
      // Runs before env.js's underwater wrapper (it chains this onBeforeCompile), so the water absorption still applies on top.
      const MS = R.moss;
      if (MS && MS.cover > 0) {
        const cauInject = `
            {   // world-space Worley caustics (same cells/speed as the lakebed), triplanar, boosted in shallows, fading with depth
              vec3 cWp = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
              vec3 cWn = abs((vec4(normal, 0.0) * viewMatrix).xyz); cWn /= (cWn.x + cWn.y + cWn.z + 1e-4);
              float cD = max(-cWp.y, 0.0), cT = uCauClock * uCauT.z;
              float cA = 0.0;
              for (int k = 0; k < 3; k++) {
                vec2 cp = (k == 0 ? cWp.xz : (k == 1 ? cWp.xy : cWp.zy)) * uCauT.x;
                float cw = k == 0 ? cWn.y : (k == 1 ? cWn.z : cWn.x);
                if (cw < 0.02) continue;
                float c1 = rkLace(cp + vec2(0.31, -0.17) * cT, cT, uCauT.y);
                float c2 = rkLace(mat2(0.8, -0.6, 0.6, 0.8) * cp * 1.37 - vec2(0.31, -0.17) * cT * 1.1 + 5.3, cT * 1.21, uCauT.y);
                cA += cw * (${WATER_OPT === 2 ? 'pow(clamp(0.65 * c1 * c2 + 0.18 * (c1 + c2), 0.0, 1.5), 1.35)' : '0.6 * c1 * c2 + 0.2 * (c1 + c2)'});
              }
              float cF = (1.0 + 0.6 * (1.0 - smoothstep(0.0, uCauS.y, cD))) * exp(-cD * uCauS.z) * (1.0 - smoothstep(0.4 * uCauS.w, uCauS.w, cD));
              vec3 cauLight = diffuseColor.rgb * vec3(1.0, 0.97, 0.85) * cA * cF * uCauS.x * 0.9 * (0.4 + 0.6 * clamp(cWn.y + 0.3, 0.0, 1.0));
              ${WATER_OPT === 2 ? 'float sunGate = clamp(dot(reflectedLight.directDiffuse, vec3(0.3, 0.6, 0.1)) * 1.4, 0.0, 1.0);\n              reflectedLight.directDiffuse += cauLight * sunGate;' : 'totalEmissiveRadiance += cauLight;'}
            }`;
        mat.onBeforeCompile = (sh) => {
          sh.uniforms.uMossA = { value: new THREE.Color(MS.colors[0]) }; sh.uniforms.uMossB = { value: new THREE.Color(MS.colors[1]) };
          sh.uniforms.uMossCover = { value: MS.cover }; sh.uniforms.uMossRamp = { value: new THREE.Vector2(MS.ramp[0], MS.ramp[1]) };
          const CA = R.caustic || { strength: 1.1, shallow: 1.0, shallowDepth: 6, attenuation: 0.28, maxDepth: 14, scale: 0.68, speed: 0.5, width: 0.22 };
          sh.uniforms.uCauT = { value: new THREE.Vector3(CA.scale, CA.width, CA.speed) }; sh.uniforms.uCauS = { value: new THREE.Vector4(CA.strength, CA.shallowDepth, CA.attenuation, CA.maxDepth) }; sh.uniforms.uCauClock = clock;
          const baseFrag = RK_LACE + 'uniform vec3 uCauT;\nuniform vec4 uCauS;\nuniform float uCauClock;\nuniform vec3 uMossA;\nuniform vec3 uMossB;\nuniform float uMossCover;\nuniform vec2 uMossRamp;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
            {
              float mUp = (vec4(normal, 0.0) * viewMatrix).y;   // world-space up-facing (view-space normal rotated back)
              vec3 mWp = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
              float mN = 0.5 + 0.5 * sin(mWp.x * 3.1 + 1.7 * sin(mWp.z * 2.3)) * sin(mWp.z * 3.7 + 1.3 * sin(mWp.x * 1.9));
              float mM = smoothstep(uMossRamp.x, uMossRamp.y, mUp) * smoothstep(1.0 - uMossCover - 0.25, 1.0 - uMossCover + 0.2, mN + 0.4 * mUp);
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(uMossB, uMossA, mN), 0.92 * mM);
            }`);
          sh.fragmentShader = WATER_OPT === 2
            ? baseFrag.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${cauInject}`)
            : baseFrag.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${cauInject}`);
        };
        mat.customProgramCacheKey = () => `uwRockMossCau_v${WATER_OPT}`;
      }
      disposables.push(mat);
      for (let gi = 0; gi < geos.length; gi++) {
        const sel = rocks.filter((_, i) => i % geos.length === gi);
        if (!sel.length) continue;
        const im = new THREE.InstancedMesh(geos[gi], mat, sel.length);
        sel.forEach(([x, y, z, sx, sy, sz, t], i) => {
          e.set((t - 0.5) * 0.2, t * 41.3, (rnd() - 0.5) * 0.2); q.setFromEuler(e);
          m4.compose(v.set(x, y, z), q, sc.set(sx, sy, sz)); im.setMatrixAt(i, m4);
          c.setHex(R.palette[Math.floor(rnd() * R.palette.length)]).multiplyScalar(0.85 + 0.3 * rnd()); im.setColorAt(i, c);
        });
        im.name = 'terrain.uwRocks'; im.userData.nearOnly = true; im.userData.noReflect = true;
        im.castShadow = false; im.receiveShadow = WATER_OPT >= 1; im.frustumCulled = false;
        group.add(im); stats.meshes++;
      }
      if (WATER_OPT >= 1) {
        const sz = 32, data = new Uint8Array(sz * sz * 4);
        for (let py = 0; py < sz; py++) for (let px = 0; px < sz; px++) {
          const dx = (px + 0.5) / sz * 2 - 1, dy = (py + 0.5) / sz * 2 - 1, r = Math.hypot(dx, dy);
          const a = Math.max(0, 1 - Math.min(1, r));
          const k = (py * sz + px) * 4;
          data[k] = 12; data[k + 1] = 28; data[k + 2] = 32; data[k + 3] = Math.round(255 * a * a * 0.62);
        }
        const stex = new THREE.DataTexture(data, sz, sz, THREE.RGBAFormat);
        stex.needsUpdate = true; disposables.push(stex);
        const sgeo = new THREE.PlaneGeometry(1, 1); sgeo.rotateX(-Math.PI / 2); disposables.push(sgeo);
        const smat = new THREE.MeshBasicMaterial({ map: stex, transparent: true, depthWrite: false });
        disposables.push(smat);
        const sim = new THREE.InstancedMesh(sgeo, smat, rocks.length);
        const sun = bearingToDir(215);
        rocks.forEach(([x, , z, sx, sy, sz2], i) => {
          const bedY = -depthAt(x, z) + 0.04;
          const off = sy * 0.45;
          e.set(0, 0, 0); q.setFromEuler(e);
          m4.compose(v.set(x - sun.x * off, bedY, z - sun.z * off), q, sc.set(sx * 1.15, 1, sz2 * 1.15));
          sim.setMatrixAt(i, m4);
        });
        sim.name = 'terrain.uwRockShadows'; sim.userData.nearOnly = true; sim.userData.noReflect = true;
        sim.renderOrder = 1; sim.castShadow = false; sim.receiveShadow = false; sim.frustumCulled = false;
        group.add(sim); stats.meshes++;
      }
      stats.triangles += 80 * rocks.length; out.rocks = rocks.length; out.rockTris = 80 * rocks.length;
      rockList.push(...rocks);
    }
  }

  const kelpBases = [];   // look 42: kelp tuft roots [x, z], the bush clusters pack round them
  // ---- kelp: fuller curved multi-blade tufts in dense overlapping clusters (look 32 / 33) ------------------------
  // Cluster centres sit where the floor is painted as weed (cover > K.cover), most in the K.shallow band, some on the
  // feathered bed edges; each cluster packs perCluster tufts within clusterRadius, each tuft on the painted cover.
  {
    const K = U.kelp, tufts = [], types = K.types, wsum = types.reduce((a, b) => a + b.w, 0), bladeR = K.bladeRange || [K.blades, K.blades];
    const okTuft = (x, z, dep, edge) => dep >= K.depth[0] && dep <= K.depth[1] && coverAt(x, z, dep) > (edge ? K.cover * 0.6 : K.cover);
    for (let t = 0; t < K.count * 200 && tufts.length < K.count; t++) {
      const anc = rockList.length > 0 && rnd() < (K.rockShare ?? 0), rk = anc ? rockList[Math.floor(rnd() * rockList.length)] : null, a0 = rnd() * 6.283, r0 = anc ? 0.55 * rk[3] * (0.8 + 0.4 * rnd()) : 0;   // look 43: most clusters sit at a rock's base
      const cx = anc ? rk[0] + Math.cos(a0) * r0 : rx0 + rnd() * (rx1 - rx0), cz = anc ? rk[2] + Math.sin(a0) * r0 : rz0 + rnd() * (rz1 - rz0), cd = depthAt(cx, cz);
      if (cd < K.depth[0] || cd > K.depth[1]) continue;
      if (inChannel(cx, cz)) continue;   // look 40
      const inShallow = cd >= K.shallow[0] && cd <= K.shallow[1];
      if (!anc && !inShallow && rnd() > K.deepShare) continue;
      const m = wmAt(cx, cz, cd), edge = m > WM.edge[0] && m < WM.edge[0] + 0.5 * (WM.edge[1] - WM.edge[0]);
      if (!anc && !okTuft(cx, cz, cd, false) && !(edge && rnd() < K.edgeShare && okTuft(cx, cz, cd, true))) continue;
      let r = rnd() * wsum, ty = 0;
      while (ty < types.length - 1 && r > types[ty].w) { r -= types[ty].w; ty++; }   // one palette per cluster, a few strays
      const nT = K.perCluster[0] + Math.floor(rnd() * (K.perCluster[1] - K.perCluster[0] + 1));
      for (let k = 0; k < nT && tufts.length < K.count; k++) {
        const a = rnd() * 6.283, rr = k === 0 ? 0 : K.clusterRadius * (anc ? 0.6 : 1) * Math.sqrt(rnd());
        const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr, dep = depthAt(x, z);
        if (!(anc ? (dep >= K.depth[0] && dep <= K.depth[1]) : okTuft(x, z, dep, edge)) || inChannel(x, z)) continue;
        const h = Math.min(K.height[0] + rnd() * (K.height[1] - K.height[0]), (dep - U.topClear) / 1.08);   // tallest tip ≤ topClear under y = 0 (8 % for the tilt)
        if (h < 0.35) continue;
        tufts.push([x, -dep - 0.03, z, h, rnd(), rnd() < 0.85 ? ty : Math.floor(rnd() * types.length), bladeR[0] + Math.floor(rnd() * (bladeR[1] - bladeR[0] + 1))]);
      }
    }
    for (const tf of tufts) kelpBases.push([tf[0], tf[2]]);
    // look 36: 5–7 blades per tuft (one instanced mesh per blade count)
    const bR = K.bladeRange || [K.blades, K.blades];
    for (let bc = bR[0]; bc <= bR[1]; bc++) {
      const list = tufts.filter((tf) => tf[6] === bc);
      if (!list.length) continue;
      const geo = tuftGeometry({ ...K, blades: bc }, rnd); disposables.push(geo);
      const baseA = new Float32Array(list.length * 3);
      let gR = 0; { const P = geo.attributes.position; for (let k = 0; k < P.count; k++) gR = Math.max(gR, Math.hypot(P.getX(k), P.getZ(k))); }
      const mat = swayMaterial('uwKelp36', K.roughness ?? 0.75, 0.28, 0.20, 1.6);
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, y, z, h, t, ty], i) => {
        e.set((t - 0.5) * 0.16, t * 37.7, (rnd() - 0.5) * 0.16); q.setFromEuler(e);
        const sxz = K.scale * (0.85 + 0.2 * Math.min(1, h / 2) + 0.1 * rnd());
        let sx = sxz, hy = Math.min(h, (-y - 0.03 - U.topClear - sx * gR * 0.1) / 1.02);   // the wider tufts lift their outer blades when tilted
        if (hy < 0.3) { sx = Math.max(0.6, sxz * 0.5); hy = Math.min(h, (-y - 0.03 - U.topClear - sx * gR * 0.1) / 1.02); }   // look 34: very shallow: a smaller tuft
        if (hy < 0.15) { sx = 1e-4; hy = 1e-4; }   // no room under the surface: hidden
        m4.compose(v.set(x, y, z), q, sc.set(sx, hy, sx)); im.setMatrixAt(i, m4);
        const T = types[ty], j = 0.9 + 0.2 * rnd();
        c.setHex(T.base).multiplyScalar(j); baseA.set([c.r, c.g, c.b], i * 3);
        c.setHex(T.tip).multiplyScalar(j); im.setColorAt(i, c);
      });
      geo.setAttribute('aKBase', new THREE.InstancedBufferAttribute(baseA, 3));
      im.name = 'terrain.uwKelp'; im.userData.nearOnly = true; im.userData.noReflect = true;
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
      im.onBeforeRender = tick;
      const triPer = geo.index.count / 3;
      group.add(im); stats.meshes++; stats.triangles += triPer * list.length; out.kelp += list.length; out.kelpTris += triPer * list.length;
    }
  }

  // look 36: a spot on the bed next to rock `r` (just off its base), or null
  const besideRock = (r, gap) => {
    const [rx, , rz, sx, , sz] = r, a = rnd() * 6.283, rr = 0.45 * Math.max(sx, sz) * (0.7 + 0.3 * rnd()) + gap;
    const x = rx + Math.cos(a) * rr, z = rz + Math.sin(a) * rr;
    return [x, z, depthAt(x, z)];
  };

  // ---- look 36: bushy / fan seaweed: low leafy star clusters on the rock bases and the weed-bed transitions --------
  if (U.bush && U.bush.count > 0) {
    const B = U.bush, items = [];
    const okD = (d) => d >= B.depth[0] && d <= B.depth[1];
    for (let t = 0; t < B.count * 60 && items.length < B.count; t++) {
      let cx, cz, cd;
      if (kelpBases.length && rnd() < (B.kelpShare || 0)) {   // look 42: grounded garden round a kelp base
        const kb = kelpBases[Math.floor(rnd() * kelpBases.length)], a0 = rnd() * 6.283, r0 = 0.3 + 0.8 * rnd();
        cx = kb[0] + Math.cos(a0) * r0; cz = kb[1] + Math.sin(a0) * r0; cd = depthAt(cx, cz);
      } else if (rockList.length && rnd() < B.rockShare / Math.max(1e-3, 1 - (B.kelpShare || 0))) {
        const r = rockList[Math.floor(rnd() * rockList.length)]; [cx, cz, cd] = besideRock(r, 0.15);
      } else {
        cx = rx0 + rnd() * (rx1 - rx0); cz = rz0 + rnd() * (rz1 - rz0); cd = depthAt(cx, cz);
        if (!okD(cd)) continue;
        const cv = coverAt(cx, cz, cd);
        if (cv < B.transition[0] || cv > B.transition[1]) continue;   // the feathered bed edges, not open sand or the core
      }
      if (!okD(cd)) continue;
      const pal = Math.floor(rnd() * B.palette.length), nB = B.perCluster[0] + Math.floor(rnd() * (B.perCluster[1] - B.perCluster[0] + 1));
      for (let k = 0; k < nB && items.length < B.count; k++) {
        const a = rnd() * 6.283, rr = k === 0 ? 0 : B.clusterRadius * Math.sqrt(rnd());
        const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr, dep = depthAt(x, z);
        if (!okD(dep) || inChannel(x, z)) continue;   // look 40: not in the sandy channels
        const wd = B.width[0] + rnd() * (B.width[1] - B.width[0]);
        const h = Math.min(B.height[0] + rnd() * (B.height[1] - B.height[0]), dep - 0.03 - U.topClear);
        if (h < 0.15) continue;
        items.push([x, -dep - 0.02, z, wd, h, rnd(), rnd() < 0.85 ? pal : Math.floor(rnd() * B.palette.length)]);
      }
    }
    if (items.length) {
      const geo = bushGeometry(B.fronds, rnd); disposables.push(geo);
      const baseA = new Float32Array(items.length * 3);
      const mat = swayMaterial('uwBush36', B.roughness ?? 0.8, 0.07, 0.05, 1.3);
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach(([x, y, z, wd, h, t, p], i) => {
        e.set((t - 0.5) * 0.12, t * 29.3, (rnd() - 0.5) * 0.12); q.setFromEuler(e);
        m4.compose(v.set(x, y, z), q, sc.set(wd, h, wd * (0.85 + 0.3 * rnd()))); im.setMatrixAt(i, m4);
        const j = 0.88 + 0.24 * rnd();
        c.setHex(B.palette[p]).multiplyScalar(j * B.rootDark); baseA.set([c.r, c.g, c.b], i * 3);
        c.setHex(B.palette[p]).multiplyScalar(j); im.setColorAt(i, c);
      });
      geo.setAttribute('aKBase', new THREE.InstancedBufferAttribute(baseA, 3));
      im.name = 'terrain.uwBush'; im.userData.nearOnly = true; im.userData.noReflect = true;
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
      im.onBeforeRender = tick;
      const triPer = geo.index.count / 3;
      group.add(im); stats.meshes++; stats.triangles += triPer * items.length; out.bush = items.length; out.bushTris = triPer * items.length;
    }
  }

  // ---- look 36: stylised coral / freshwater sponge, strictly clustered around the submerged rocks -------------------
  if (U.coral && U.coral.count > 0 && rockList.length) {
    const C = U.coral, items = [], bR = C.branches;
    const anchors = rockList.filter((r) => { const d = depthAt(r[0], r[2]); return d >= C.depth[0] && d <= C.depth[1]; });
    for (let t = 0; t < C.count * 40 && items.length < C.count && anchors.length; t++) {
      const r = anchors[Math.floor(rnd() * anchors.length)], pal = Math.floor(rnd() * C.palette.length);
      const nC = C.perRock[0] + Math.floor(rnd() * (C.perRock[1] - C.perRock[0] + 1));
      for (let k = 0; k < nC && items.length < C.count; k++) {
        const [x, z, dep] = besideRock(r, 0.05 + 0.25 * rnd());
        if (dep < C.depth[0] || dep > C.depth[1]) continue;
        const s0 = C.scale[0] + rnd() * (C.scale[1] - C.scale[0]), s = Math.min(s0, (dep - 0.02 - U.topClear) / 1.05);
        if (s < 0.2) continue;
        items.push([x, -dep - 0.04, z, s, rnd(), rnd() < 0.8 ? pal : Math.floor(rnd() * C.palette.length), bR[0] + Math.floor(rnd() * (bR[1] - bR[0] + 1))]);
      }
    }
    for (let nb = bR[0]; nb <= bR[1]; nb++) {
      const list = items.filter((it) => it[6] === nb);
      if (!list.length) continue;
      const geo = coralGeometry(nb, rnd); disposables.push(geo);
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: C.roughness ?? 0.8, metalness: 0, flatShading: true });
      disposables.push(mat);
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, y, z, s, t, p], i) => {
        e.set((t - 0.5) * 0.25, t * 53.1, (rnd() - 0.5) * 0.25); q.setFromEuler(e);
        const w = s * (0.8 + 0.5 * rnd());
        m4.compose(v.set(x, y, z), q, sc.set(w, s, w * (0.8 + 0.4 * rnd()))); im.setMatrixAt(i, m4);
        c.setHex(C.palette[p]).multiplyScalar(0.85 + 0.3 * rnd()); im.setColorAt(i, c);
      });
      im.name = 'terrain.uwCoral'; im.userData.nearOnly = true; im.userData.noReflect = true;
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
      const triPer = geo.attributes.position.count / 3;
      group.add(im); stats.meshes++; stats.triangles += triPer * list.length; out.coral += list.length; out.coralTris += triPer * list.length;
    }
  }

  // ---- schooling fish (1–4.5 m shallows) ---------------------------------------------------------------------
  {
    const F = U.fish, schools = [];
    for (let t = 0; t < 4000 && schools.length < F.schools; t++) {
      const a = F.anchors[schools.length % F.anchors.length];
      const cx = a[0] + (rnd() - 0.5) * 2 * a[2], cz = a[1] + (rnd() - 0.5) * 2 * a[2];
      const ra = F.radius[0] + rnd() * (F.radius[1] - F.radius[0]), rb = ra * (0.45 + 0.3 * rnd()), rot = rnd() * 6.283;
      const path = (s) => {   // figure-8 (Lissajous 1:2) in the school's frame
        const px = ra * Math.sin(s), pz = rb * Math.sin(2 * s);
        return [cx + px * Math.cos(rot) - pz * Math.sin(rot), cz + px * Math.sin(rot) + pz * Math.cos(rot)];
      };
      let ok = true, minD = 99;
      for (let k = 0; k < 24 && ok; k++) { const [px, pz] = path(k / 24 * 6.283); const d = depthAt(px, pz); minD = Math.min(minD, d); ok = d >= F.depth[0] + 0.6 && d <= F.depth[1] + 1.5; }
      if (!ok) continue;
      const len = 2 * Math.PI * Math.sqrt((ra * ra + 4 * rb * rb) / 2);
      schools.push({ path, rate: F.speed / len * 2 * Math.PI, s0: rnd() * 6.283, y: -Math.min(3.2, Math.max(0.7, minD * 0.5)), n: F.perSchool });
    }
    const total = schools.reduce((s, sch) => s + sch.n, 0);
    if (total) {
      const geo = fishGeometry(); disposables.push(geo);
      const phase = new Float32Array(total);
      for (let i = 0; i < total; i++) phase[i] = rnd() * 6.283;
      geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.35, side: THREE.DoubleSide });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uFishTime = clock;
        sh.vertexShader = 'uniform float uFishTime;\nattribute float aPhase;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.x += sin(uFishTime * 11.0 + aPhase + position.z * 5.0) * 0.04 * smoothstep(0.0, -0.3, position.z);   // look 31: tail wag`);
      };
      mat.customProgramCacheKey = () => 'uwFish';
      disposables.push(mat);
      const im = new THREE.InstancedMesh(geo, mat, total);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const fish = [];
      let i = 0;
      for (const sch of schools) for (let k = 0; k < sch.n; k++, i++) {
        // offsets in the school frame: x across, y up, z along the heading (a loose ellipsoid)
        fish.push({ sch, ox: (rnd() - 0.5) * 2.4, oy: (rnd() - 0.5) * 0.7, oz: (rnd() - 0.5) * 3.2, s: 0.7 + 0.6 * rnd(), j: rnd() * 6.283 });
        const r = rnd(), col = r < F.weights[0] ? F.palette[0] : r < F.weights[0] + F.weights[1] ? F.palette[1] : F.palette[2];
        c.setHex(col).multiplyScalar(0.9 + 0.2 * rnd()); im.setColorAt(i, c);
      }
      const up = new THREE.Vector3(0, 1, 0), tgt = new THREE.Vector3(), pos = new THREE.Vector3();
      const update = () => {
        tick();
        const t = clock.value;
        if (Math.abs(t - phaseClock.last) < 1e-3) return;   // once per frame (several passes draw it)
        phaseClock.last = t;
        fish.forEach((f, n) => {
          const S = f.sch, s = S.s0 + t * S.rate;
          const [x0, z0] = S.path(s), [x1, z1] = S.path(s + 0.02);
          let hx = x1 - x0, hz = z1 - z0; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
          const wob = 0.25 * Math.sin(t * 0.9 + f.j);
          const px = x0 + f.ox * -hz + f.oz * hx + wob * hx, pz = z0 + f.ox * hx + f.oz * hz + wob * hz;
          const bed = -depthAt(px, pz);
          const y = Math.min(-0.7, Math.max(bed + 0.35, S.y + f.oy + 0.12 * Math.sin(t * 0.7 + f.j)));   // under the surface, over the bed
          pos.set(px, y, pz);
          tgt.set(px + hx, y + 0.05 * Math.cos(t * 0.7 + f.j), pz + hz);
          m4.lookAt(tgt, pos, up);   // +z toward the heading (Object3D convention)
          q.setFromRotationMatrix(m4);
          m4.compose(pos, q, sc.set(f.s, f.s, f.s));
          im.setMatrixAt(n, m4);
        });
        im.instanceMatrix.needsUpdate = true;
      };
      update();
      im.onBeforeRender = update;
      im.name = 'terrain.uwFish'; im.userData.nearOnly = true; im.userData.noReflect = true;
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false;
      group.add(im); stats.meshes++; stats.triangles += 11 * total; out.fish = total; out.fishTris = 11 * total;
    }
  }
  stats.underwaterLife = out;
  return out;
}
