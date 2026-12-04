// clouds.js — 3D stylized "Firewatch" cumulus: rounded cauliflower lobe stacks (base → body → towers → bumps),
// flat-bottomed, smooth-normal soft-banded palette tones + warm backlit rim. Clouds are grouped in clusters (one big
// parent + smaller satellites) scattered over a jittered grid so the sky reads as a cumulus field with gaps, plus a
// flat high stratus band. Everything drifts on one wind. Low clouds on the sun's line and the mid clusters export a
// bounding ellipsoid (CLOUD_U) that godrays.js tests along the sun ray, so clouds crossing the sun break the shafts.
import * as THREE from 'three';
import { PU, PALETTE_GLSL } from './palette.js';

export const CLOUD_MAX = 32;
// uCloudC[i] = centre xyz + opacity, uCloudR[i] = radii xyz (world m); shared by reference with godrays.js
export const CLOUD_U = {
  uCloudC: { value: Array.from({ length: CLOUD_MAX }, () => new THREE.Vector4()) },
  uCloudR: { value: Array.from({ length: CLOUD_MAX }, () => new THREE.Vector3(1, 1, 1)) },
  uCloudN: { value: 0 },
};

// world frame (world.js): +x ≈ bearing 100°, +z = bearing 190° → north ≈ (-0.174, 0, -0.985), east ≈ (0.985, 0, -0.174)
const NORTH = new THREE.Vector3(-0.174, 0, -0.985), EAST = new THREE.Vector3(0.985, 0, -0.174);
const ANCHOR = new THREE.Vector3(450, 0, -150);   // course centre-ish
const WIND = 2.4;                                  // m/s toward east (layers scale it)
// layers: grid cells (east × north), east half-range, north min/max, base min/max, parent width min/max,
//         height/width, satellites min/max, kind, wind scale, occludes the godrays, cell fill
const LAYERS = [
  { ge: 5, gn: 2, er: 3000, n0: 1000, n1: 3200, b0: 150, b1: 240, w0: 280, w1: 520, hw: 0.42, s0: 0, s1: 2, kind: 'cu', wind: 1.2, occ: true, fill: 0.80 },   // low: horizon cumulus band
  { ge: 7, gn: 5, er: 14000, n0: -12000, n1: 13000, b0: 850, b1: 1300, w0: 480, w1: 1000, hw: 0.4, s0: 1, s1: 4, kind: 'cu', wind: 1.0, occ: true, fill: 0.60 },   // mid: wide-sky cumulus field
  { ge: 5, gn: 3, er: 20000, n0: -15000, n1: 18000, b0: 1900, b1: 2500, w0: 1200, w1: 2800, hw: 0.09, s0: 1, s1: 3, kind: 'st', wind: 0.6, occ: false, fill: 0.72 }, // high stratocumulus
  { ge: 7, gn: 4, er: 26000, n0: -22000, n1: 24000, b0: 4000, b1: 6000, w0: 2500, w1: 5000, hw: 0.025, s0: 0, s1: 1, kind: 'ci', wind: 0.35, occ: false, fill: 0.50 }, // cirrus wisps
];
const DETAIL = 2;   // icosphere subdivision per lobe (320 tris)

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const unitLobe = (d) => { const g = new THREE.IcosahedronGeometry(1, d), a = g.attributes.position.array.slice(); g.dispose(); return a; };
let UNIT = unitLobe(DETAIL);   // perf audit: makeClouds({ lite }) rebuilds it at DETAIL − 1 on phones (80 tris a lobe, ¼ the vertices)
const lumps = (x, y, z, k) => Math.sin(x * 3.1 + k) * Math.sin(y * 2.7 + k * 1.7) * Math.sin(z * 3.3 + k * 0.6);
const fbm = (x, y, z, k) => lumps(x, y, z, k) * 0.5 + lumps(x * 2.1, y * 2.1, z * 2.1, k + 3.7) * 0.25 + lumps(x * 4.3, y * 4.3, z * 4.3, k + 7.3) * 0.125;

// lobes for one cloud (cloud-local, base at y = 0): [x, y, z, rx, ry, rz]
function cloudLobes(W, H, D, kind, r) {
  const L = [];
  if (kind === 'st') {   // high altocumulus: two broken rows of small soft puffs with gaps
    const n = 10 + Math.floor(r() * 8);
    for (let i = 0; i < n; i++) {
      const u = r() * 2 - 1, row = r() < 0.5 ? -0.2 : 0.2;
      if (r() < 0.15) continue;
      const rad = W * (0.05 + 0.05 * r()) * (1 - 0.5 * Math.abs(u));
      L.push([u * W * 0.48, H * (0.35 + 0.3 * r()), (row + (r() - 0.5) * 0.2) * D, rad * 1.25, rad * 0.55, rad]);
    }
    return L;
  }
  if (kind === 'ci') {   // cirrus: thin elongated streaks at high altitude
    const n = 7 + Math.floor(r() * 7);
    for (let i = 0; i < n; i++) {
      const u = r() * 2 - 1;
      if (r() < 0.25) continue;
      const rad = W * (0.025 + 0.02 * r()) * Math.max(1 - 0.65 * Math.abs(u), 0.08);
      L.push([u * W * 0.46, H * (0.3 + 0.5 * r()), (r() - 0.5) * D * 0.9, rad * 3.0, rad * 0.25, rad * 1.2]);
    }
    const dkC = r() * 20;
    for (let i = 0; i < L.length; i++) { const nx = L[i][0] / (W + 1), nz = L[i][2] / (D + 1); L[i][0] += fbm(nx, 0.0, nz, dkC) * W * 0.1; L[i][2] += fbm(nx + 2.3, 0.1, nz + 1.7, dkC) * D * 0.05; }
    return L;
  }
  // base tier: wide, flattened lobes along the width
  const nb = 4 + Math.floor(r() * 3);
  for (let i = 0; i < nb; i++) {
    const u = (i / (nb - 1)) * 2 - 1, rad = W * (0.17 + 0.06 * r()) * (1 - 0.3 * Math.abs(u));
    L.push([u * W * 0.36, H * 0.22, (r() - 0.5) * D * 0.4, rad, rad * 0.62, rad * (0.85 + 0.3 * r())]);
  }
  // body tier: rounder, inside ~70 % of the width
  const nm = 3 + Math.floor(r() * 3);
  for (let i = 0; i < nm; i++) {
    const u = (i / Math.max(nm - 1, 1)) * 2 - 1, rad = W * (0.15 + 0.07 * r()) * (1 - 0.25 * Math.abs(u));
    L.push([u * W * 0.24 + (r() - 0.5) * W * 0.08, H * 0.45 + rad * 0.15, (r() - 0.5) * D * 0.3, rad, rad * 0.88, rad]);
  }
  // towers: 1–3 rising heads, off-centre
  const nt = 1 + Math.floor(r() * 3);
  for (let i = 0; i < nt; i++) {
    const rad = W * (0.1 + 0.07 * r());
    L.push([(r() - 0.5) * W * 0.4, H * (0.68 + 0.2 * r()), (r() - 0.5) * D * 0.2, rad, rad * 0.95, rad]);
  }
  // cauliflower bumps on the upper surface of existing lobes
  const nl = L.length;
  for (let i = 0, n = 5 + Math.floor(r() * 5); i < n; i++) {
    const p = L[Math.floor(r() * nl)], a = r() * Math.PI * 2, e = 0.35 + 0.9 * r();
    const rad = p[3] * (0.35 + 0.2 * r());
    L.push([p[0] + Math.cos(a) * Math.cos(e) * p[3] * 0.85, p[1] + Math.sin(e) * p[4] * 0.85, p[2] + Math.sin(a) * Math.cos(e) * p[5] * 0.85, rad, rad * 0.9, rad]);
  }
  // fBm domain-warp: shift cumulus lobe centres for organic wind-sculpted silhouettes
  const dk = r() * 20;
  for (let i = 0; i < L.length; i++) { const nx = L[i][0] / (W + 1), nz = L[i][2] / (D + 1); L[i][0] += fbm(nx, 0.0, nz, dk) * W * 0.22; L[i][2] += fbm(nx + 2.3, 0.1, nz + 1.7, dk) * D * 0.11; }
  return L;
}

// append one cloud (offset ox, oy, oz in cluster space) to pos / nrm / hh; returns its top height
function addCloud(out, lobes, ox, oy, oz, seed) {
  let top = 1;
  const start = out.pos.length;
  for (let li = 0; li < lobes.length; li++) {
    const [cx, cy, cz, rx, ry, rz] = lobes[li], k = seed + li * 1.37;
    for (let v = 0; v < UNIT.length; v += 3) {
      const ux = UNIT[v], uy = UNIT[v + 1], uz = UNIT[v + 2];
      const s = 1 + 0.12 * lumps(ux, uy, uz, k);           // lumps sculpt organic silhouette
      let x = cx + ux * rx * s, y = cy + uy * ry * s, z = cz + uz * rz * s;
      let nx = ux / rx, ny = uy / ry, nz = uz / rz;
      if (y < 0) { y = 0; nx *= 0.15; nz *= 0.15; ny = -Math.abs(ny) - 1 / ry; }   // flat bottom
      const nl = Math.hypot(nx, ny, nz) || 1;
      out.pos.push(ox + x, oy + y, oz + z); out.nrm.push(nx / nl, ny / nl, nz / nl);
      top = Math.max(top, y);
    }
  }
  for (let i = start + 1; i < out.pos.length; i += 3) out.hh.push((out.pos[i] - oy) / top);
  return top;
}

export function makeClouds({ lite = false } = {}) {
  UNIT = unitLobe(lite ? DETAIL - 1 : DETAIL);
  const mat = new THREE.ShaderMaterial({
    name: 'fw_clouds', fog: false, toneMapped: false,
    uniforms: Object.assign({ uRim: { value: 1.0 } }, PU),
    vertexShader: /* glsl */`attribute float aH; varying vec3 vW; varying vec3 vN; varying float vH;
void main(){ vH = aH; vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: PALETTE_GLSL + /* glsl */`
uniform float uRim; varying vec3 vW; varying vec3 vN; varying float vH;
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(vW - cameraPosition);
  vec3 L = normalize(uFwSunDir);
  // soft toon: wrapped lambert eased toward 3 tones (painterly steps without hard cel lines)
  float lam = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  float band = floor(lam * 3.0) / 3.0;
  float soft = mix(lam, band + smoothstep(0.0, 1.0, fract(lam * 3.0)) / 3.0, 0.55);
  float t = clamp(mix(soft, N.y * 0.5 + 0.5, 0.4), 0.0, 1.0);
  vec3 col = mix(uP_cloudShade, uP_cloudLit, t);
  // cool-violet shadow on flat underside; warm lit tops
  float underH = smoothstep(0.0, 0.45, vH);
  vec3 shadowTint = mix(vec3(0.58, 0.46, 0.80), vec3(1.0), underH);
  col *= mix(0.72, 1.0, underH) * shadowTint;
  // warm backlight rim
  float fwd = pow(max(dot(V, L), 0.0), 3.0);
  float edge = pow(1.0 - abs(dot(N, -V)), 3.0);
  col += uP_sunGlow * edge * fwd * 1.1 * uRim;
  col += uP_sunColor * pow(max(dot(V, L), 0.0), 24.0) * 0.4 * (1.0 - lam);   // silver lining near the disc
  // forward-scatter interior glow when looking toward sunset sun through cloud
  float scatter = pow(max(dot(V, L), 0.0), 1.8) * (1.0 - t) * 0.42;
  col += uP_sunGlow * scatter * mix(0.3, 1.0, underH);
  // aerial perspective toward the sky's horizon haze
  float dist = length(vW - cameraPosition);
  col = mix(col, uP_fogHorizon, smoothstep(2000.0, 20000.0, dist) * 0.45);
  gl_FragColor = vec4(col, 1.0);
}`,
  });

  const group = new THREE.Group(); group.name = 'fw.clouds';
  const clusters = [];
  const r = rng(1913);
  for (const Ly of LAYERS) {
    const ce = (2 * Ly.er) / Ly.ge, cn = (Ly.n1 - Ly.n0) / Ly.gn;
    for (let gi = 0; gi < Ly.ge; gi++) for (let gj = 0; gj < Ly.gn; gj++) {
      if (r() > Ly.fill) continue;
      const e = -Ly.er + ce * (gi + 0.15 + 0.7 * r()), n = Ly.n0 + cn * (gj + 0.15 + 0.7 * r());
      const base = Ly.b0 + (Ly.b1 - Ly.b0) * r();
      const out = { pos: [], nrm: [], hh: [] };
      // parent + satellites trailing to either side, smaller and a little lower
      const W = Ly.w0 + (Ly.w1 - Ly.w0) * r();
      const members = [[0, 0, 0, W]];
      const ns = Ly.s0 + Math.floor(r() * (Ly.s1 - Ly.s0 + 1));
      for (let k = 0; k < ns; k++) {
        const w = W * (0.3 + 0.4 * r()), side = r() < 0.5 ? -1 : 1;
        members.push([side * (W * 0.45 + w * 0.5) * (0.8 + 0.6 * r()), -(0.1 * r()) * W * Ly.hw, (r() - 0.5) * W * 0.8, w]);
      }
      let top = 1, minX = 0, maxX = 0, depth = 1;
      for (const [ox, oy, oz, w] of members) {
        const H = w * Ly.hw * (0.85 + 0.3 * r()), D = w * (0.55 + 0.3 * r());
        const tp = addCloud(out, cloudLobes(w, H, D, Ly.kind, r), ox, Math.max(oy, -base * 0.5), oz, r() * 100);
        top = Math.max(top, oy + tp); minX = Math.min(minX, ox - w * 0.5); maxX = Math.max(maxX, ox + w * 0.5);
        depth = Math.max(depth, Math.abs(oz) + D * 0.5);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
      geo.setAttribute('aH', new THREE.Float32BufferAttribute(out.hh, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'fw.cloud'; mesh.renderOrder = -5;
      group.add(mesh);
      clusters.push({ mesh, e, n, base, er: Ly.er, speed: WIND * Ly.wind, occ: Ly.occ, cx: (minX + maxX) * 0.5, hx: (maxX - minX) * 0.5, top, depth });
    }
  }
  const occ = clusters.filter((c) => c.occ).slice(0, CLOUD_MAX);

  const p = new THREE.Vector3();
  function update(timeSec, visible = true) {
    group.visible = visible;
    CLOUD_U.uCloudN.value = visible ? occ.length : 0;
    for (const c of clusters) {
      const span = 2 * c.er;
      const s = (((c.e + c.er + c.speed * timeSec) % span) + span) % span - c.er;
      p.copy(ANCHOR).addScaledVector(NORTH, c.n).addScaledVector(EAST, s); p.y = c.base;
      c.mesh.position.copy(p);
    }
    occ.forEach((c, i) => {
      const m = c.mesh.position;
      CLOUD_U.uCloudC.value[i].set(m.x + c.cx, m.y + c.top * 0.42, m.z, 0.9);
      CLOUD_U.uCloudR.value[i].set(c.hx * 0.9, c.top * 0.5, c.depth * 0.9);
    });
  }
  update(0);
  return { group, update, material: mat };
}
