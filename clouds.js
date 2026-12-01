// clouds.js — 3D stylized "Firewatch" cumulus: flat-shaded, flat-bottomed lobe clusters in three layers (low / mid /
// high band), banded palette tones + warm sun rim. Drifts slowly along the shore. Each cloud also exports a bounding
// ellipsoid (CLOUD_U) that godrays.js tests along the sun ray, so clouds crossing the sun break the volumetric shafts.
import * as THREE from 'three';
import { PU, PALETTE_GLSL } from './palette.js';

export const CLOUD_MAX = 24;
// uCloudC[i] = centre xyz + opacity, uCloudR[i] = radii xyz (world m); shared by reference with godrays.js
export const CLOUD_U = {
  uCloudC: { value: Array.from({ length: CLOUD_MAX }, () => new THREE.Vector4()) },
  uCloudR: { value: Array.from({ length: CLOUD_MAX }, () => new THREE.Vector3(1, 1, 1)) },
  uCloudN: { value: 0 },
};

// world frame (world.js): +x ≈ bearing 100°, +z = bearing 190° → north ≈ (-0.174, 0, -0.985), east ≈ (0.985, 0, -0.174)
const NORTH = new THREE.Vector3(-0.174, 0, -0.985), EAST = new THREE.Vector3(0.985, 0, -0.174);
const ANCHOR = new THREE.Vector3(450, 0, -150);   // course centre-ish
// layers: [count, dist min/max (m north), lateral half-range, base min/max, width min/max, height/width, drift m/s]
const LAYERS = [
  [6, 1700, 2600, 2600, 150, 230, 320, 560, 0.38, 3.0],      // low: on the sun line (occludes the shafts)
  [6, 2400, 3800, 3600, 800, 1150, 650, 1050, 0.34, 2.2],    // mid: 13–25° up, clears the tree wall
  [4, 5000, 8000, 8000, 1900, 2300, 1600, 2600, 0.14, 1.4],  // high flat band
];

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// one cloud: flattened base ellipsoid + 5..8 icosphere lobes, everything clipped at y = 0 (flat bottom)
function cloudGeometry(W, H, D, r) {
  const parts = [[0, H * 0.3, 0, W * 0.5, H * 0.42, D * 0.5]];
  const n = 5 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1, x = u * W * 0.36 + (r() - 0.5) * W * 0.08;
    const rad = W * (0.17 + 0.13 * r()) * (1 - 0.45 * Math.abs(u));
    parts.push([x, H * 0.35 + rad * 0.55 * (1 - 0.5 * Math.abs(u)), (r() - 0.5) * D * 0.35, rad, rad * 0.82, rad * 0.9]);
  }
  const pos = [], hh = [];
  let top = 1;
  for (const [cx, cy, cz, rx, ry, rz] of parts) {
    const g = new THREE.IcosahedronGeometry(1, 1), a = g.attributes.position;
    for (let k = 0; k < a.count; k++) {
      const y = Math.max(cy + a.getY(k) * ry, 0);
      pos.push(cx + a.getX(k) * rx, y, cz + a.getZ(k) * rz); top = Math.max(top, y);
    }
    g.dispose();
  }
  for (let k = 1; k < pos.length; k += 3) hh.push(pos[k] / top);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aH', new THREE.Float32BufferAttribute(hh, 1));
  geo.computeBoundingSphere();
  return { geo, top };
}

export function makeClouds() {
  const mat = new THREE.ShaderMaterial({
    name: 'fw_clouds', fog: false, toneMapped: false,
    uniforms: Object.assign({ uRim: { value: 1.0 } }, PU),
    vertexShader: /* glsl */`attribute float aH; varying vec3 vW; varying float vH;
void main(){ vH = aH; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: PALETTE_GLSL + /* glsl */`
uniform float uRim; varying vec3 vW; varying float vH;
void main(){
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 V = normalize(vW - cameraPosition);
  if (dot(N, V) > 0.0) N = -N;
  vec3 L = normalize(uFwSunDir);
  // flat Firewatch tones: 4 bands of sun-facing, lifted by up-facing, darker flat underside
  float lam = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  float band = floor(lam * 3.0 + 0.5) / 3.0;
  float t = clamp(mix(band, N.y * 0.5 + 0.5, 0.35), 0.0, 1.0);
  vec3 col = mix(uP_cloudShade, uP_cloudLit, t);
  col *= mix(0.78, 1.0, smoothstep(0.0, 0.3, vH));
  // warm rim: silhouette edges glow, much stronger when the cloud is backlit (between camera and sun)
  float fwd = pow(max(dot(V, L), 0.0), 4.0);
  float edge = pow(1.0 - abs(dot(N, V)), 2.0);
  col += uP_sunGlow * edge * (0.18 + 1.8 * fwd) * uRim;
  col += uP_sunColor * pow(max(dot(V, L), 0.0), 30.0) * 0.5 * (1.0 - band);
  // aerial perspective toward the sky's horizon haze
  float dist = length(vW - cameraPosition);
  col = mix(col, uP_fogHorizon, smoothstep(1500.0, 14000.0, dist) * 0.55);
  gl_FragColor = vec4(col, 1.0);
}`,
  });
  mat.extensions = { derivatives: true };

  const group = new THREE.Group(); group.name = 'fw.clouds';
  const clouds = [];
  const r = rng(1913);
  for (const [count, d0, d1, lat, b0, b1, w0, w1, hw, speed] of LAYERS) {
    for (let i = 0; i < count; i++) {
      const W = w0 + (w1 - w0) * r(), H = W * hw * (0.8 + 0.4 * r()), D = W * (0.5 + 0.3 * r());
      const { geo, top } = cloudGeometry(W, H, D, r);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'fw.cloud'; mesh.frustumCulled = true; mesh.renderOrder = -5;
      const dist = d0 + (d1 - d0) * r(), base = b0 + (b1 - b0) * r();
      const lane = -lat + (2 * lat) * ((i + 0.3 + 0.4 * r()) / count);
      group.add(mesh);
      clouds.push({ mesh, dist, base, lane, lat, speed, W, top, D });
    }
  }
  CLOUD_U.uCloudN.value = Math.min(clouds.length, CLOUD_MAX);

  const p = new THREE.Vector3();
  function update(timeSec, visible = true) {
    group.visible = visible;
    CLOUD_U.uCloudN.value = visible ? Math.min(clouds.length, CLOUD_MAX) : 0;
    clouds.forEach((c, i) => {
      const span = 2 * c.lat + c.W;
      const s = (((c.lane + c.lat + c.speed * timeSec) % span) + span) % span - c.lat - c.W * 0.5;
      p.copy(ANCHOR).addScaledVector(NORTH, c.dist).addScaledVector(EAST, s); p.y = c.base;
      c.mesh.position.copy(p);
      if (i < CLOUD_MAX) {
        CLOUD_U.uCloudC.value[i].set(p.x, p.y + c.top * 0.42, p.z, 0.9);
        CLOUD_U.uCloudR.value[i].set(c.W * 0.46, c.top * 0.5, c.D * 0.45);
      }
    });
  }
  update(0);
  return { group, update, material: mat };
}
