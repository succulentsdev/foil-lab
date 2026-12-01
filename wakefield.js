// wakefield.js — GPU wake simulation for the Hobie 14 Turbo foil sim.
//
// A world-anchored square window of water (W metres, N x N texels) that follows the boat in whole-texel
// steps. Each texel holds:  R = surface height h (m), G = per-step velocity v (m/step),
// B = surface foam (0..2), A = sub-surface bubbles / aerated water (0..2).
// Update (fixed substeps): damped 2D wave equation with a little viscosity, driven by moving
// pressure sources (strut piercings, hull contacts). A source that moves faster than the wave speed
// leaves a V-shaped wake; a small oscillation in each source's push leaves the trains of ripples
// inside the V. Foam and bubbles are deposited at the sources and on steep wake crests, then fade.
//
// export function createWakeField(renderer, opts?) ->
//   { supported, uniforms, step(dt, centreX, centreZ, sources), clear(), dispose(), N, W }
//   uniforms: { uWake (texture), uWakeOrigin (vec2, world xz of uv 0,0), uWakeSize (float, m),
//               uWakeTexel (float, 1/N), uWakeOn (float 0/1) } — share them with any material that samples.
//   sources: [{ id, x, z, r, push, foam, bub, osc }]   (world metres; push is a downward acceleration
//   in m/s^2 at the centre; foam and bub are deposit rates per second; id lets a source be stamped along
//   its path between frames)

import * as THREE from 'three';

export const WAKE_MAX_SRC = 24;

const SIM_VS = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const SIM_FS = /* glsl */`
#define MS ${WAKE_MAX_SRC}
uniform sampler2D uPrev;
uniform float uN;
uniform vec2 uShift;          // whole texels the window moved since the previous step
uniform float uC2;            // (c dt / dx)^2
uniform float uDamp;
uniform float uNu;
uniform float uSpring;
uniform float uDt;
uniform float uFoamK;         // exp(-dt / foam life)
uniform float uBubK;          // exp(-dt / bubble life)
uniform float uSteep;         // slope above which crests break into foam
uniform float uDx;
uniform float uSrcN;
uniform vec4 uSrcA[MS];       // texel x, texel y, radius (texels), push (m per step)
uniform vec4 uSrcB[MS];       // foam per s, bubbles per s, oscillation share, phase
uniform float uTime;

vec4 at(vec2 t) {
  // t in texels (centres at .5); outside the window = still water
  if (t.x < 0.0 || t.y < 0.0 || t.x > uN || t.y > uN) return vec4(0.0);
  return texture2D(uPrev, t / uN);
}
void main() {
  vec2 t = gl_FragCoord.xy + uShift;
  vec4 c = at(t);
  vec4 e = at(t + vec2(1.0, 0.0));
  vec4 w = at(t - vec2(1.0, 0.0));
  vec4 n = at(t + vec2(0.0, 1.0));
  vec4 s = at(t - vec2(0.0, 1.0));
  float h = c.r, v = c.g;
  float lapH = e.r + w.r + n.r + s.r - 4.0 * h;
  float lapV = e.g + w.g + n.g + s.g - 4.0 * v;
  float vn = v * (1.0 - uDamp) + uC2 * lapH + uNu * lapV - uSpring * h;

  float frate = 0.0, brate = 0.0;
  for (int i = 0; i < MS; i++) {
    if (float(i) >= uSrcN) break;
    vec4 A = uSrcA[i];
    vec4 B = uSrcB[i];
    vec2 d = gl_FragCoord.xy - A.xy;
    float r2 = dot(d, d) / (A.z * A.z);
    if (r2 > 9.0) continue;
    float g = exp(-r2);
    // phase wobble keeps the ripple trains from looking machine-made
    float ph = uTime * 22.0 + B.w + 1.3 * sin(uTime * 3.1 + B.w * 2.0);
    float osc = (1.0 - B.z) + B.z * 2.2 * sin(ph);
    vn -= A.w * g * osc;
    frate += B.x * g;
    brate += B.y * g;
  }
  float hn = clamp(h + vn, -0.35, 0.35);

  // absorbing border (no reflections off the window edge)
  vec2 ed = min(gl_FragCoord.xy, vec2(uN) - gl_FragCoord.xy);
  float edge = smoothstep(0.0, uN * 0.06, min(ed.x, ed.y));
  float sponge = mix(0.86, 1.0, edge);
  hn *= sponge; vn *= sponge;

  // foam: slight spread, fade, deposit at sources and on steep crests
  float slope = length(vec2(e.r - w.r, n.r - s.r)) / (2.0 * uDx);
  float favg = 0.25 * (e.b + w.b + n.b + s.b);
  float f = mix(c.b, favg, 0.05) * uFoamK + (frate + 2.5 * max(slope - uSteep, 0.0)) * uDt;
  float bavg = 0.25 * (e.a + w.a + n.a + s.a);
  float b = mix(c.a, bavg, 0.08) * uBubK + brate * uDt;
  f *= edge; b *= edge;
  gl_FragColor = vec4(hn, vn, min(f, 2.0), min(b, 2.0));
}
`;

export function createWakeField(renderer, opts = {}) {
  const uniforms = {
    uWake: { value: null },
    uWakeOrigin: { value: new THREE.Vector2(0, 0) },
    uWakeSize: { value: 64 },
    uWakeTexel: { value: 1 / 512 },
    uWakeOn: { value: 0 },
  };
  const off = { supported: false, uniforms, step() {}, clear() {}, dispose() {}, N: 0, W: 0 };
  if (opts.enabled === false || !renderer || typeof renderer.setRenderTarget !== 'function' || !renderer.capabilities) return off;
  const caps = renderer.capabilities;
  if (!caps.isWebGL2 || caps.maxVertexTextures < 1) return off;
  const ext = renderer.extensions;
  const canHalf = ext && (ext.has('EXT_color_buffer_half_float') || ext.has('EXT_color_buffer_float'));
  if (!canHalf) return off;

  const win = typeof window !== 'undefined' ? window : {};
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const small = Math.min(win.innerWidth || 1280, win.innerHeight || 800) < 700 || (nav.hardwareConcurrency || 8) <= 4;
  const N = opts.N || (small ? 512 : 1024);
  const W = opts.W || (small ? 48 : 64);
  const dx = W / N;
  const HZ = 90;
  const DT = 1 / HZ;
  const C = opts.waveSpeed ?? 2.0;            // m/s: wake half-angle = asin(C / boat speed)

  const mkRT = () => new THREE.WebGLRenderTarget(N, N, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  });
  let rtA, rtB;
  try { rtA = mkRT(); rtB = mkRT(); } catch (e) { console.warn('wakefield: no float targets', e); return off; }

  const srcA = Array.from({ length: WAKE_MAX_SRC }, () => new THREE.Vector4());
  const srcB = Array.from({ length: WAKE_MAX_SRC }, () => new THREE.Vector4());
  const simU = {
    uPrev: { value: null }, uN: { value: N }, uShift: { value: new THREE.Vector2() },
    uC2: { value: (C * DT / dx) ** 2 }, uDamp: { value: 0.0035 }, uNu: { value: 0.03 }, uSpring: { value: 0.0008 },
    uDt: { value: DT }, uFoamK: { value: Math.exp(-DT / (opts.foamLife ?? 3.2)) }, uBubK: { value: Math.exp(-DT / 3.5) },
    uSteep: { value: 0.3 }, uDx: { value: dx }, uSrcN: { value: 0 }, uSrcA: { value: srcA }, uSrcB: { value: srcB },
    uTime: { value: 0 },
  };
  const simMat = new THREE.ShaderMaterial({
    name: 'wake_sim', uniforms: simU, vertexShader: SIM_VS, fragmentShader: SIM_FS,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.Mesh(quadGeo, simMat);
  quad.frustumCulled = false;
  const simScene = new THREE.Scene();
  simScene.add(quad);
  const simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // window origin in whole texels (world = origin * dx)
  let ox = null, oz = null;
  let acc = 0, simT = 0;
  // last step's source positions by id: entries are reused, so a step allocates nothing once every
  // id has been seen (an entry counts only if it was written by the previous completed step)
  const prevSrc = new Map();
  let srcGen = 1;
  let cleared = false;
  const _clearCol = new THREE.Color();

  function clearRT(rt) {
    const old = renderer.getRenderTarget();
    const oc = renderer.getClearColor(_clearCol);
    const oa = renderer.getClearAlpha();
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.setClearColor(oc, oa);
    renderer.setRenderTarget(old);
  }
  function clear() { clearRT(rtA); clearRT(rtB); ox = null; acc = 0; prevSrc.clear(); cleared = true; }

  function step(dt, cx, cz, sources) {
    if (!cleared) clear();
    const tox = Math.round((cx - W / 2) / dx), toz = Math.round((cz - W / 2) / dx);
    if (ox === null) { ox = tox; oz = toz; }
    let shx = tox - ox, shz = toz - oz;
    if (Math.abs(shx) > N / 2 || Math.abs(shz) > N / 2) { clear(); ox = tox; oz = toz; shx = shz = 0; }
    ox = tox; oz = toz;
    acc = Math.min(acc + Math.max(dt, 0), 4 * DT);
    let nSteps = Math.floor(acc / DT);
    acc -= nSteps * DT;
    if (nSteps === 0 && (shx || shz)) nSteps = 1;     // the window must still move
    if (nSteps === 0) { publish(); return; }

    // match sources to last frame's (by index) so each substep stamps along the path
    const n = Math.min(sources.length, WAKE_MAX_SRC);
    simU.uSrcN.value = n;
    const oldTarget = renderer.getRenderTarget();
    const oldAuto = renderer.autoClear;
    renderer.autoClear = false;
    const xr = renderer.xr && renderer.xr.enabled; if (renderer.xr) renderer.xr.enabled = false;
    for (let k = 0; k < nSteps; k++) {
      const f = (k + 1) / nSteps;
      for (let i = 0; i < n; i++) {
        const s = sources[i], q = s.id != null ? prevSrc.get(s.id) : null, p = q && q.gen === srcGen ? q : null;
        const x = p ? p.x + (s.x - p.x) * f : s.x, z = p ? p.z + (s.z - p.z) * f : s.z;
        srcA[i].set((x / dx - ox), (z / dx - oz), Math.max(s.r / dx, 1.2), s.push * DT * DT);
        srcB[i].set(s.foam || 0, s.bub || 0, s.osc ?? 0.6, s.phase ?? phaseOf(s.id, i));
      }
      simT += DT;
      simU.uTime.value = simT;
      simU.uShift.value.set(k === 0 ? shx : 0, k === 0 ? shz : 0);
      simU.uPrev.value = rtA.texture;
      renderer.setRenderTarget(rtB);
      renderer.render(simScene, simCam);
      const t = rtA; rtA = rtB; rtB = t;
    }
    renderer.setRenderTarget(oldTarget);
    renderer.autoClear = oldAuto;
    if (renderer.xr) renderer.xr.enabled = xr;
    srcGen++;
    for (let i = 0; i < n; i++) {
      const s = sources[i];
      if (s.id == null) continue;
      let e = prevSrc.get(s.id);
      if (!e) { e = { x: 0, z: 0, gen: 0 }; prevSrc.set(s.id, e); }
      e.x = s.x; e.z = s.z; e.gen = srcGen;
    }
    if (prevSrc.size > 256) prevSrc.forEach(pruneSrc);    // drop ids not seen for a while
    publish();
  }
  function pruneSrc(e, id) { if (srcGen - e.gen > 600) prevSrc.delete(id); }
  function phaseOf(id, i) {
    if (id == null) return i * 1.7;
    let h = 7; const str = String(id);
    for (let k = 0; k < str.length; k++) h = (h * 31 + str.charCodeAt(k)) % 9973;
    return (h % 628) / 100;
  }
  function publish() {
    uniforms.uWake.value = rtA.texture;
    uniforms.uWakeOrigin.value.set(ox * dx, oz * dx);
    uniforms.uWakeSize.value = W;
    uniforms.uWakeTexel.value = 1 / N;
    uniforms.uWakeOn.value = 1;
  }
  function dispose() { rtA.dispose(); rtB.dispose(); simMat.dispose(); quadGeo.dispose(); uniforms.uWakeOn.value = 0; }

  return { supported: true, uniforms, step, clear, dispose, N, W, shaders: { SIM_VS, SIM_FS }, material: simMat };
}
