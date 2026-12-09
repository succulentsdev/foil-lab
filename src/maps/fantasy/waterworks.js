// waterworks.js — dresses the Dreaming River's elevation features so they read as water doing something, not as smooth
// slopes: sheets of water pouring off the sides of a raised band (sky ramp, vent lift, cloud glide), glassy walls of
// water with a foam crest beside a sunken band (the parted sea), and spray rising wherever water falls (the foot of every
// curtain, the bottom of every cascade step). Built for the feature on the boundary into reach s, in absolute
// coordinates (the setpieces group of reach s carries it and rides up and down with the world).
import * as THREE from 'three';
import * as V from './voyage.js';
import { NOISE_GLSL, FOG_GLSL, rng } from './core.js';

const SHEET_VS = /* glsl */`
attribute float aV; varying vec2 vUv; varying vec3 vW; varying vec3 vN;
void main(){ vUv = vec2(uv.x, aV); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w; }`;
const SHEET_FS = /* glsl */`
uniform float uTime; uniform float uFlow; uniform vec3 uTint; uniform vec3 uFoam; uniform vec3 uSunDir;
${FOG_GLSL}
${NOISE_GLSL}
varying vec2 vUv; varying vec3 vW; varying vec3 vN;
void main(){
  // vUv.x runs along the river (m), vUv.y 0 at the band's water, 1 at the open water's level
  float n = fbm2g(vec2(vUv.x * 0.22, vUv.y * 5.0 + uTime * uFlow * 1.4)), streak = smoothstep(0.5, 0.85, n);
  vec3 V = normalize(cameraPosition - vW); float fr = pow(1.0 - abs(dot(normalize(vN), V)), 2.0);
  vec3 c = mix(uTint, uFoam, 0.08 + 0.6 * streak * streak);
  float crest = smoothstep(0.82, 1.0, vUv.y) * (uFlow < 0.0 ? 1.0 : 0.0) + smoothstep(0.18, 0.0, vUv.y) * (uFlow > 0.0 ? 1.0 : 0.0);   // foam where it meets the open water / the foot
  c = mix(c, uFoam * 1.15, crest);
  float a = (0.12 + 0.42 * streak * streak + 0.3 * fr) * smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.9, vUv.y) + crest * 0.45;   // glassy: mostly see-through, streaks and edges catch the light
  c = applyFog(c, vW, cameraPosition, uSunDir);
  gl_FragColor = vec4(c, clamp(a, 0.0, 0.92));
  #include <colorspace_fragment>
}`;
const SPRAY_VS = /* glsl */`
uniform float uTime; uniform float uPx; attribute vec4 aSeed; varying float vA;
void main(){
  float life = fract(uTime * aSeed.w + aSeed.x);
  vec3 p = position + vec3((aSeed.y - 0.5) * 6.0 * life, (2.0 + 9.0 * aSeed.z) * life - 4.0 * life * life, (aSeed.z - 0.5) * 6.0 * life);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vA = sin(3.14159 * life) * (0.5 + 0.5 * aSeed.y);
  gl_PointSize = uPx * (1.2 + 2.2 * life) / max(1.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const SPRAY_FS = /* glsl */`
uniform vec3 uFoam; varying float vA;
void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d); if (r > 0.25) discard; gl_FragColor = vec4(uFoam, vA * (1.0 - r * 4.0) * 0.55);
  #include <colorspace_fragment>
}`;

// the path frame (centre, unit left normal) at x
function edge(x, d) {
  const z = V.riverZ(x), m = V.riverSlope(x), l = Math.hypot(1, m);
  return [x + (-m / l) * d, z + (1 / l) * d];
}

export function buildWaterworks(s, { U, quality = 'high', FAR_LAYER = 1, tint = 0x9fd8e8, foam = 0xf4fbff }) {
  const f = V.featureOf(s), xs = s * V.REACH, x0 = xs - f.before, x1 = xs + f.after;
  if (!(f.before + f.after > 0) || V.level(s) === V.level(s - 1)) return null;
  const hi = quality !== 'low', R = rng(777 + s * 131), up = V.level(s) > V.level(s - 1);
  const g = new THREE.Group(); g.name = `voyage.waterworks.${s}.${f.name}`;
  const res = [];
  const fog = { uFogCol: U.uFogCol, uFogSun: U.uFogSun, uFogDen: U.uFogDen, uFogHeight: U.uFogHeight, uSunDir: U.uSunDir };
  const foamC = new THREE.Color(foam), tintC = new THREE.Color(tint);
  const sprayPts = [];
  const wide = f.band > 60;   // the cascades: the whole gorge floor steps down; spray at each step, no side sheets
  if (!wide) {
    // a sheet along each side: from the band's water to the open water's level, at the band's edge
    const sheetMat = new THREE.ShaderMaterial({
      name: 'voyage.sheet', vertexShader: SHEET_VS, fragmentShader: SHEET_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: U.uTime, uFlow: { value: 0 }, uTint: { value: tintC }, uFoam: { value: foamC }, ...fog },
    });
    res.push(sheetMat);
    for (const side of [-1, 1]) {
      const pos = [], uv = [], aV = [], idx = []; let n = 0, run = 0, px = null;
      for (let x = x0 - 10; x <= x1 + 10; x += hi ? 3 : 6) {
        const yb = V.pathY(x), yo = V.baseY(x), d = f.band + (up ? 3 : 8);
        const [ex, ez] = edge(x, side * d);
        if (px) run += Math.hypot(ex - px[0], ez - px[1]); px = [ex, ez];
        pos.push(ex, yb, ez, ex, yo, ez); uv.push(run, 0, run, 1); aV.push(0, 1);
        if (Math.abs(yb - yo) > 1.5 && R() < (hi ? 0.5 : 0.25)) for (let i = 0; i < 3; i++) sprayPts.push([ex + R.range(-2, 2), Math.min(yb, yo), ez + R.range(-2, 2)]);
        if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        n++;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('aV', new THREE.Float32BufferAttribute(aV, 1)); geo.setIndex(idx); geo.computeVertexNormals(); res.push(geo);
      const m = new THREE.Mesh(geo, sheetMat); m.frustumCulled = false; m.renderOrder = 3; g.add(m);
    }
    // water pours DOWN off a raised band (sky ramp, vent lift, glide); a sunken band's walls shimmer UP (parted sea)
    sheetMat.uniforms.uFlow.value = up || V.pathY(xs) > V.baseY(xs + 1) ? 1.0 : -1.0;
    if (f.name === 'parted sea') sheetMat.uniforms.uFlow.value = -0.6;
  } else {
    // cascades: spray across the river at the foot of each step
    for (let i = 0; i < f.n; i++) {
      const t = (i + 0.5 + f.pool * 0.25) / f.n, x = x0 + t * (x1 - x0) + 12;
      for (let j = 0; j < (hi ? 90 : 40); j++) { const [ex, ez] = edge(x + R.range(-4, 6), R.range(-40, 40)); sprayPts.push([ex, V.pathY(x + 6), ez]); }
    }
  }
  // the open water steps between the two seas at the boundary: make that step a vast waterfall curtain, across the whole
  // width, with a gap where the river's band runs through it (a wall of falling water you are carried up or over)
  {
    const lo = Math.min(V.level(s - 1), V.level(s)), hiY = Math.max(V.level(s - 1), V.level(s)), zc = V.riverZ(xs), gap = f.band + 10;
    const curtainMat = new THREE.ShaderMaterial({
      name: 'voyage.curtain', vertexShader: SHEET_VS, fragmentShader: SHEET_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: U.uTime, uFlow: { value: 1.3 }, uTint: { value: tintC }, uFoam: { value: foamC }, ...fog },
    });
    res.push(curtainMat);
    for (const side of [-1, 1]) {
      const pos = [], uv = [], aV = [], idx = []; let n = 0;
      for (let d = gap; d <= 520; d += hi ? 12 : 24) {
        const z = zc + side * d, xw = xs + 6 * Math.sin(d * 0.05);   // a little ragged
        pos.push(xw, lo - 1, z, xw, hiY + 0.5, z); uv.push(d, 0, d, 1); aV.push(0, 1);
        if (R() < (hi ? 0.6 : 0.3)) for (let i = 0; i < 2; i++) sprayPts.push([xw + R.range(-3, 6), lo, z + R.range(-5, 5)]);
        if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        n++;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('aV', new THREE.Float32BufferAttribute(aV, 1)); geo.setIndex(idx); geo.computeVertexNormals(); res.push(geo);
      const m = new THREE.Mesh(geo, curtainMat); m.frustumCulled = false; m.renderOrder = 3; g.add(m);
    }
  }
  if (sprayPts.length) {
    const pos = new Float32Array(sprayPts.length * 3), seed = new Float32Array(sprayPts.length * 4);
    sprayPts.forEach((p, i) => { pos.set(p, i * 3); seed.set([R(), R(), R(), R.range(0.25, 0.6)], i * 4); });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({ name: 'voyage.spray', vertexShader: SPRAY_VS, fragmentShader: SPRAY_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: U.uTime, uPx: { value: hi ? 260 : 180 }, uFoam: { value: foamC } } });
    res.push(geo, mat);
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 4; g.add(pts);
  }
  g.traverse((o) => o.layers.enable(FAR_LAYER));
  return { group: g, dispose() { for (const r of res) r.dispose(); } };
}
