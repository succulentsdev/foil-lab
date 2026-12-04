// gorge.js — the Dreaming River's gorges. Only some biomes are gorges (ENVELOPES: the Mirage hero gorge, the Trench abyss,
// the Antarctic ice walls); the rest stay open. Originally one continuous gorge (think the forested Columbia River Gorge) every world
// sits inside. Basalt walls 120–400 m tall follow the river on both sides, stepping down with its rapids and falls; mossy
// benches and conifer forest on the ledges and rims; ribbon waterfalls pouring off the rim; and side-canyon notches where
// the wall drops low and the world beyond shows through. Built per reach (cheap: a few thousand vertices and a few hundred
// trees), in absolute coordinates; runtime.js moves the whole group by −(the boat's height) each frame and tints it with
// the blended world's palette, so the gorge takes each world's colours as you cross.
import * as THREE from 'three';
import * as V from './voyage.js';
import { NOISE_GLSL, FOG_GLSL, fbm2, rng, TAU } from './core.js';

const STEP = 6;                    // m between wall cross-sections
// cross-section (outward offset from the wall foot in m, fraction of the wall height): talus, cliff, bench, upper cliff, rim, back slope
const PROFILE = [[-6, -0.04], [0, 0.0], [5, 0.34], [9, 0.42], [26, 0.47], [33, 0.96], [42, 1.0], [140, 1.06]];
const BENCH = [2, 3, 4], RIM = [6, 7];   // profile rows with trees on them

// half-width of the gorge floor and the wall height at x on one side (seeded, smooth, with side-canyon notches)
// which biomes are gorges, and their walls: half-width w and height h ranges (m), style, forest, waterfalls a side
export const ENVELOPES = {
  'chromatic-mirage': { w: [95, 140], h: [260, 420], style: 'hero', trees: true, falls: 2 },
  'bioluminescent-trench': { w: [100, 140], h: [200, 330], style: 'abyss', trees: false, falls: 0 },
  'antarctic-labyrinth': { w: [115, 165], h: [90, 170], style: 'ice', trees: false, falls: 0 },
};
let ENV = ENVELOPES['chromatic-mirage'];
export const gorgeW = (x, side) => ENV.w[0] + (ENV.w[1] - ENV.w[0]) * fbm2(x * 0.004 + (side > 0 ? 3.1 : 8.7), side * 1.7, 3);
export function gorgeH(x, side) {
  const s = side > 0 ? 0 : 50, base = ENV.h[0] + (ENV.h[1] - ENV.h[0]) * Math.pow(fbm2(x * 0.0035 + s, 2.3 + s, 4), 1.4);
  const notch = Math.max(0, Math.sin(x * TAU / 1270 + s * 0.37 + side)) ** 24;   // side canyons
  return Math.max(18, base * (1 - 0.8 * notch));
}
// walls rise out of the water at a gorge's mouth and sink back into it at its exit (no hard ends)
const ends = (x, k) => { const a = x - k * V.REACH, b = (k + 1) * V.REACH - x; return Math.min(1, Math.max(0, a / 70)) ** 1.5 * Math.min(1, Math.max(0, (b - 10) / 80)) ** 1.5; };
// the gorge floor: the path's water height (walls step down with the cascades)
const floorY = (x) => V.pathY(x);

const WALL_VS = /* glsl */`
varying vec3 vW; varying vec3 vN; varying float vH;
attribute float aH;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vH = aH;
  gl_Position = projectionMatrix * viewMatrix * w; }`;
const WALL_FS = /* glsl */`
uniform vec3 uRock; uniform vec3 uRock2; uniform vec3 uMoss; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uAmbSky; uniform vec3 uAmbGround;
uniform float uTime; uniform float uLift; uniform vec3 uVein; uniform float uVeinAmt;
${FOG_GLSL}
${NOISE_GLSL}
varying vec3 vW; varying vec3 vN; varying float vH;
void main(){
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 p = vW; p.y -= uLift;                                     // pattern in the gorge's own frame (it rides up and down)
  // basalt: tall columns (cells stretched up), horizontal flows, and dark wet streaks
  vec2 cc = cell2(vec2(p.x * 0.11 + p.z * 0.07, p.y * 0.018));
  float cols = smoothstep(0.0, 0.12, cc.y), flows = 0.5 + 0.5 * sin(p.y * 0.21 + fbm2g(p.xz * 0.01) * 6.0);
  float streak = smoothstep(0.55, 0.85, fbm2g(vec2(p.x * 0.05 + p.z * 0.03, p.y * 0.004)));
  vec3 base = mix(uRock2, uRock, 0.55 + 0.45 * flows) * (0.72 + 0.28 * cols) * (1.0 - 0.35 * streak);
  float lev = smoothstep(0.55, 0.85, N.y), moss = clamp(lev + 0.35 * smoothstep(0.62, 0.78, fbm2g(p.xz * 0.03 + p.y * 0.02)) * (1.0 - lev), 0.0, 1.0);
  base = mix(base, uMoss * (0.8 + 0.4 * fbm2g(p.xz * 0.08)), moss * smoothstep(0.02, 0.1, vH));
  float dif = max(dot(N, uSunDir), 0.0);
  vec3 amb = mix(uAmbGround, uAmbSky, 0.5 + 0.5 * N.y);
  vec3 col = base * (amb * 1.15 + uSunCol * dif * 0.9);
  if (uVeinAmt > 0.0) col += uVein * uVeinAmt * smoothstep(0.9, 1.0, sin(p.y * 0.3 + fbm2g(p.xz * 0.02 + p.y * 0.01) * 9.0)) * (0.6 + 0.4 * sin(uTime * 0.7 + p.x * 0.01));   // glowing veins
  col = applyFog(col, vW, cameraPosition, uSunDir);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const FALL_VS = /* glsl */`varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FALL_FS = /* glsl */`
uniform float uTime; uniform vec3 uTint; uniform vec3 uSunDir;
${FOG_GLSL}
${NOISE_GLSL}
varying vec2 vUv; varying vec3 vW;
void main(){
  float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
  float n = fbm2g(vec2(vUv.x * 7.0, vUv.y * 3.0 + uTime * 1.6)), m = smoothstep(0.35, 0.75, n);
  float a = edge * (0.25 + 0.6 * m) * smoothstep(0.0, 0.04, vUv.y) * (0.6 + 0.4 * smoothstep(0.0, 0.2, 1.0 - vUv.y));
  vec3 c = uTint * (0.8 + 0.5 * m);
  c = applyFog(c, vW, cameraPosition, uSunDir);
  gl_FragColor = vec4(c, a * (1.0 - fogFactor(vW, cameraPosition) * 0.6));
  #include <colorspace_fragment>
}`;

export function createGorge({ U, quality = 'high', FAR_LAYER = 1 }) {
  const hi = quality !== 'low';
  const group = new THREE.Group(); group.name = 'fantasy.voyage.gorge';
  const pick = (k) => U[k];
  const LIFT = { value: 0 };
  // one wall material per style (several styles can be in view at once)
  const STY = { hero: [0x3a3634, 0x1c1a1c, 0x3f6a2c, 0x000000, 0], abyss: [0x15161c, 0x07080b, 0x1b2a2a, 0x37e6ff, 1.2], ice: [0xb9d4e6, 0x6f93ad, 0xf2f8ff, 0x9fd8ff, 0.15] };
  const mats = {};
  for (const [k, [r1, r2, m, v, va]] of Object.entries(STY)) mats[k] = new THREE.ShaderMaterial({
    name: `gorge.wall.${k}`, vertexShader: WALL_VS, fragmentShader: WALL_FS, side: THREE.DoubleSide,
    uniforms: { uRock: { value: new THREE.Color(r1) }, uRock2: { value: new THREE.Color(r2) }, uMoss: { value: new THREE.Color(m) }, uVein: { value: new THREE.Color(v) }, uVeinAmt: { value: va },
      uLift: LIFT, uTime: pick('uTime'), uSunDir: pick('uSunDir'), uSunCol: pick('uSunCol'), uAmbSky: pick('uAmbSky'), uAmbGround: pick('uAmbGround'),
      uFogCol: pick('uFogCol'), uFogSun: pick('uFogSun'), uFogDen: pick('uFogDen'), uFogHeight: pick('uFogHeight') },
  });
  const W = mats.hero.uniforms;
  const treeMat = new THREE.MeshLambertMaterial({ color: 0x1f3a22 });
  treeMat.name = 'gorge.trees';
  const fallMat = new THREE.ShaderMaterial({
    name: 'gorge.falls', vertexShader: FALL_VS, fragmentShader: FALL_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: pick('uTime'), uTint: { value: new THREE.Color(0xeef6ff) }, uSunDir: pick('uSunDir'),
      uFogCol: pick('uFogCol'), uFogSun: pick('uFogSun'), uFogDen: pick('uFogDen'), uFogHeight: pick('uFogHeight') },
  });
  // a conifer: three stacked cones (low poly), base at y = 0, 1 m tall (scaled per instance)
  const treeGeo = (() => {
    const parts = [[0.42, 0.55, 0.0], [0.32, 0.45, 0.28], [0.2, 0.38, 0.55]].map(([r, h, y]) => { const g = new THREE.ConeGeometry(r, h, 7); g.translate(0, y + h / 2, 0); return g; });
    const pos = [], nrm = [];
    for (const g of parts) { const ng = g.toNonIndexed(); pos.push(...ng.attributes.position.array); nrm.push(...ng.attributes.normal.array); ng.dispose(); g.dispose(); }
    const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    return out;
  })();
  const segs = new Map();   // reach k → { group, res }
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

  function build(k) {
    if (segs.has(k)) return;
    ENV = ENVELOPES[V.idOf(k)];
    if (!ENV) { segs.set(k, { group: null, res: [] }); return; }   // an open biome: no walls
    const wallMat = mats[ENV.style];
    const x0 = k * V.REACH, x1 = (k + 1) * V.REACH, n = Math.round((x1 - x0) / STEP) + 1, R = rng(9000 + k * 7919);
    const g = new THREE.Group(); g.name = `gorge.${k}`; const res = [];
    const trees = [];
    for (const side of [-1, 1]) {
      const pos = [], aH = [], idx = [], P = PROFILE.length;
      for (let i = 0; i < n; i++) {
        const x = x0 + (x1 - x0) * i / (n - 1), zc = V.riverZ(x), m = V.riverSlope(x), nz = 1 / Math.hypot(1, m);
        const ox = -m * nz * side, oz = nz * side;   // outward normal of the river line on this side
        const w = gorgeW(x, side), h = gorgeH(x, side) * ends(x, k), y0 = floorY(x);
        for (let j = 0; j < P; j++) {
          const [d, f] = PROFILE[j], jag = j > 1 && j < P - 1 ? (fbm2(x * 0.06 + j * 3.1, side * 5 + j) - 0.5) * 6 : 0;
          const r = w + d + jag, y = y0 + h * f;
          pos.push(x + ox * r, y, zc + oz * r); aH.push(f);
          if (ENV.trees && (hi || i % 2 === 0) && h > 40) {
            if (BENCH.includes(j) && j === 3 && R() < 0.5) trees.push([x + ox * (r + R.range(2, 16)), y0 + h * PROFILE[4][1] - 1, zc + oz * (r + R.range(2, 16)), R.range(14, 30)]);
            if (RIM.includes(j) && j === 7 && R() < 0.9) for (let t = 0; t < 2; t++) { const rr = w + 42 + R.range(0, 90); trees.push([x + ox * rr + R.range(-3, 3), y0 + h * (1.0 + 0.06 * (rr - w - 42) / 98) - 1, zc + oz * rr, R.range(18, 36)]); }
          }
        }
      }
      for (let i = 0; i < n - 1; i++) for (let j = 0; j < P - 1; j++) {
        const a = i * P + j, b = a + P;
        if (side > 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aH', new THREE.Float32BufferAttribute(aH, 1));
      geo.setIndex(idx); geo.computeVertexNormals(); res.push(geo);
      const mesh = new THREE.Mesh(geo, wallMat); mesh.frustumCulled = false; mesh.name = 'gorge.wall'; g.add(mesh);
      // ribbon waterfalls off the rim (one or two a side per reach, where the wall is tall)
      const nf = hi ? ENV.falls : Math.min(1, ENV.falls);
      for (let f = 0; f < nf; f++) {
        const x = x0 + (f + 0.3 + 0.4 * R()) * (x1 - x0) / nf, h = gorgeH(x, side) * ends(x, k);
        if (h < 160) continue;
        const zc = V.riverZ(x), m = V.riverSlope(x), nz = 1 / Math.hypot(1, m), ox = -m * nz * side, oz = nz * side, w = gorgeW(x, side), y0 = floorY(x);
        const top = y0 + h * 0.97, wd = R.range(6, 14), fg = new THREE.PlaneGeometry(wd, top - y0 + 4, 1, 8);
        fg.translate(0, (top - y0 + 4) / 2 - 4, 0); res.push(fg);
        const fm = new THREE.Mesh(fg, fallMat); fm.position.set(x + ox * (w + 2), y0, zc + oz * (w + 2)); fm.rotation.y = Math.atan2(ox, oz); fm.frustumCulled = false; fm.renderOrder = 2; g.add(fm);
      }
    }
    if (trees.length) {
      const inst = new THREE.InstancedMesh(treeGeo, treeMat, trees.length); inst.name = 'gorge.trees'; inst.frustumCulled = false;
      trees.forEach(([x, y, z, s], i) => { _q.setFromAxisAngle(_up, R() * TAU); _m.compose(_p.set(x, y, z), _q, _s.set(s * 0.55, s, s * 0.55)); inst.setMatrixAt(i, _m); });
      res.push({ dispose: () => inst.dispose() }); g.add(inst);
    }
    g.traverse((o) => o.layers.enable(FAR_LAYER));
    group.add(g); segs.set(k, { group: g, res });
  }
  function free(k) { const s = segs.get(k); if (!s) return; if (s.group) group.remove(s.group); for (const r of s.res) r.dispose(); segs.delete(k); }
  return {
    group,
    // keep exactly these reaches built
    keep(ks) { for (const k of ks) build(k); for (const k of [...segs.keys()]) if (!ks.includes(k)) free(k); },
    // per frame: ride with the boat's height; take the blended world's palette
    update(Y, A) {
      group.position.y = -Y; LIFT.value = -Y;
      if (A) {
        const H = A.hemi || {}, S = A.sky || {}, F = A.fog || {}, c = (v, d) => new THREE.Color(v ?? d);
        const g0 = c(H.ground, 0x221a14), hz = c(S.horizon, 0x888888), sk = c(H.sky, 0x445566);
        W.uRock.value.copy(g0).multiplyScalar(1.6).lerp(hz, 0.22);
        W.uRock2.value.copy(g0).multiplyScalar(0.7).lerp(c(S.zenith, 0x112233), 0.25);
        W.uMoss.value.set(0x3a6a2a).lerp(sk, 0.35).multiplyScalar(0.9);
        treeMat.color.set(0x1c3a20).lerp(sk, 0.25);
        fallMat.uniforms.uTint.value.set(0xeaf4ff).lerp(c(F.color, 0xffffff), 0.3);
      }
    },
    get count() { return segs.size; },
    dispose() { for (const k of [...segs.keys()]) free(k); for (const m of Object.values(mats)) m.dispose(); treeMat.dispose(); fallMat.dispose(); treeGeo.dispose(); },
  };
}
