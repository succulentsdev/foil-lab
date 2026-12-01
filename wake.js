// wake.js — soft foam trails and fine foil spray for the Hobie 14 Turbo foil sim (owned by "wake").
//
// export function createFoamTrails(opts) -> { mesh, feed(...), build(t), clear(), stats(), dispose() }
//   A long, world-anchored foam trail per hull stern and per surface-piercing strut. Bright, frothy
//   foam right at the source breaks into streaky, lacy foam (procedural noise, no texture) that widens
//   and thins out until it is gone after 10-25 s (longer the faster the boat). The ribbon follows the
//   shared Gerstner surface in the vertex shader and is feathered at its edges in the fragment shader.
//   opts: { glslWaves, glslCommon, uniforms: { uTime, uWaveA, uWaveB, uFoamCol, uDay, uLightDir },
//           small (phone budget), maxTrails, maxPoints }
//   feed(key, kind, x, z, dirX, dirZ, strength 0..1, speed m/s, t) — call every frame for each live
//     source ('hull' or 'strut'); a source that stops being fed fades out on its own.
//   build(t) — rebuild the ribbon geometry (once per frame, after all feeds).
//   release(key, t, dur) — fade a trail that is no longer fed out over dur seconds (e.g. a hull that
//     just left the water), instead of letting it age out over its full 10-25 s life.
//
// export function createFoilSpray(opts) -> { points, update(dt, t, ctx), clear(), stats(), dispose() }
//   Fine droplets thrown off the surface-piercing foils (J/Z vents, T struts) when the boat is fast
//   (above ~10 kt) and in ventilation bursts: a GPU-ballistic THREE.Points ring buffer, small soft round
//   sprites, lit by the sun (or moon) colour with forward scattering toward the light.
//   opts: { glslCommon, uniforms: { uTime, uDay, uLightDir }, small, max }
//   ctx: { pierce: [{ pos, s, side 'P'|'S', station 'M'|'R' }], speed, flight, fwd, stb, vel (Vector3s),
//          vent: [flashPort 0..1, flashStbd 0..1], under, lightCol (THREE.Color), bufW, bufH }

import * as THREE from 'three';
import { LOOK } from './look.js';

const KT = 0.514444;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const NO_VENT = [0, 0];

// Upload only [start, start+count) of a dynamic attribute, reusing one range object per attribute
// (three's addUpdateRange allocates a new { start, count } on every call).
export function setUpdateRange(attr, start, count) {
  const ranges = attr.updateRanges;
  if (Array.isArray(ranges)) {
    const r = attr.userData_wakeRange || (attr.userData_wakeRange = { start: 0, count: 0 });
    r.start = start; r.count = count;
    ranges.length = 0;
    ranges.push(r);
  }
  attr.needsUpdate = true;
}
const ACROSS = 5;                          // vertices across a ribbon (so a wide trail follows the waves)

// per kind: start half-width (m), spread (m per s^0.7), life scale, max half-width
// look 06: each trail spreads into a V at the Kelvin half-angle (LOOK.foam.kelvin = tan 19.5°): half width =
// w0 + kelvin × speed at the drop × age (+ a little turbulent spread), up to wMax. Hulls: wide and soft; struts: thin.
const KINDS = {
  hull: { id: 0, w0: 0.30, spread: 0.12, life: 1.0, wMax: LOOK.foam.hullWMax },
  strut: { id: 1, w0: 0.05, spread: 0.06, life: 0.85, wMax: LOOK.foam.strutWMax },
};
const KELVIN = LOOK.foam.kelvin;
const halfWidth = (K, age, v) => Math.min(K.w0 + KELVIN * Math.min(v, 9) * age + K.spread * Math.pow(age, 0.7), K.wMax);

// ---------------------------------------------------------------------------------------------
const TRAIL_VS = (glslWaves) => /* glsl */`
${glslWaves}
attribute vec4 aA;          // across u (-1..1), along distance (m), half width (m), seed
attribute vec4 aB;          // age (s), life (s), strength, kind
uniform vec2 uDrift;        // slow wind drift of the foam (m/s)
varying vec2 vW;
varying vec4 vA;
varying vec4 vB;
void main() {
  vec2 p = position.xz + uDrift * aB.x;
  float h = waveHeightAt(p);
  vW = p;
  vA = aA;
  vB = aB;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, h + 0.02, p.y, 1.0);
}
`;

const TRAIL_FS = (glslCommon) => /* glsl */`
${glslCommon}
uniform float uTime;
uniform vec3 uFoamCol;      // sRGB foam colour of the current look
uniform float uDay;
uniform vec3 uLightDir;     // toward the sun (day) or moon (night)
uniform vec3 uLightCol;     // linear light colour
uniform vec4 uFoamLk;       // look 06: noise scale, soft edge, age break, max brightness
uniform vec3 uFoamAlb;      // look 06: sRGB foam albedo by day
varying vec2 vW;
varying vec4 vA;
varying vec4 vB;
// look 12: Worley cell edges (foam lace), line width w
vec2 wkHash(vec2 p) {
  p = mod(p, 4096.0);
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float wkLace(vec2 p, float t, float w) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = 0.5 + 0.42 * sin(t * 0.6 + 6.2831 * wkHash(i + g));
    float d = length(g + o - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return 1.0 - smoothstep(0.0, w, d2 - d1);
}
void main() {
  vec2 wfw = fwidth(vW);
  float wfoot = max(max(wfw.x, wfw.y), 1e-4);
  float u = vA.x, s = vA.y, hw = vA.z, seed = vA.w;
  float age = vB.x, life = max(vB.y, 0.1), k = vB.z;
  float t = clamp(age / life, 0.0, 1.0);
  if (k * (1.0 - t) < 0.004) discard;

  // trail frame in metres (across, along): streaks run along the trail
  vec2 q = vec2(u * hw, s);
  float streak = vnoise(vec2(q.x * 2.6, q.y * 0.22) + seed * 17.0) * 0.6
               + vnoise(vec2(q.x * 6.1, q.y * 0.5) - seed * 5.0) * 0.4;
  // look 06: soft blobs (smooth noise through a soft-edged smoothstep) anchored in the world; the edge rises with
  // age, so fresh foam is dense and old foam breaks into islands and dissolves
  float sc = mix(3.0, 1.4, sqrt(t)) * uFoamLk.x;
  vec2 wp = vW * sc + vec2(seed * 31.0, -seed * 13.0);
  float n1 = vnoise(wp + vec2(0.0, uTime * 0.04));
  float n2 = vnoise(wp * 2.37 + 5.3 - vec2(uTime * 0.03, 0.0));
  float fb = 0.68 * n1 + 0.32 * n2;
  float edgeT = 0.32 + uFoamLk.z * t;
  float blobs = smoothstep(edgeT - uFoamLk.y, edgeT + uFoamLk.y, fb + 0.10 * (streak - 0.5));
  // froth right behind the source: dense and bright
  float head = exp(-age / 1.3);
  float froth = smoothstep(0.25 - uFoamLk.y, 0.25 + uFoamLk.y, fb + 0.45 * head);
  // look 12: cellular lace in place of the cloud-like blobs: bright and aerated right off the foils, breaking fast
  // into thin, translucent webbing (lines narrow with age), averaged where the pixel is too coarse for it
  float lw = mix(${LOOK.foam.lace.freshWidth.toFixed(3)}, ${LOOK.foam.lace.oldWidth.toFixed(3)}, sqrt(t));
  vec2 lp = vW * ${LOOK.foam.lace.scale.toFixed(3)} + vec2(seed * 31.0, -seed * 13.0);
  // look 13: domain-warp the lace with 2 octaves of scrolling noise first, so no cell edge stays straight
  vec2 wq = vW * ${LOOK.foam.lace.warpFreq.toFixed(3)} - vec2(uTime * 0.35, -uTime * 0.22) + seed * 3.7;
  vec2 wrp = 0.65 * (vec2(vnoise(wq), vnoise(wq + 7.7)) - 0.5) + 0.35 * (vec2(vnoise(wq * 2.13 + 3.3), vnoise(wq * 2.13 - 5.1)) - 0.5);
  lp += wrp * ${LOOK.foam.lace.warp.toFixed(3)} * 2.0;
  float web = max(wkLace(lp, uTime * 0.5 + seed, lw), 0.7 * wkLace(lp * 2.35 + 5.3 + wrp, uTime * 0.7, lw * 0.8));
  web = web * web * (3.0 - 2.0 * web);   // softer falloff
  // look 13: high-frequency turbulence, stretched along the trail (q.y), breaks the net into bubble clusters and
  // wispy streaks; its threshold rises with age, so old foam is sparse, feathery patches
  float turb = vnoise(vec2(q.x * ${LOOK.foam.lace.turb[0].toFixed(2)}, q.y * ${LOOK.foam.lace.turb[1].toFixed(2)}) + seed * 9.0 - vec2(0.0, uTime * 0.8)) * 0.55
             + vnoise(vec2(q.x * ${(LOOK.foam.lace.turb[0] * 2.2).toFixed(2)}, q.y * ${(LOOK.foam.lace.turb[1] * 2.2).toFixed(2)}) - seed * 4.0 + vec2(uTime * 0.5, 0.0)) * 0.45;
  float brk = smoothstep(0.28 + 0.25 * t, 0.78 + 0.12 * t, turb + 0.08 * wrp.x);
  web *= mix(0.2, 1.15, brk);
  web = mix(web, 0.25 * (1.0 - t), smoothstep(0.06, 0.25, wfoot));
  float fresh = exp(-age / 0.7);
  // soft aerated glow right behind the foils (turbulent, no cell structure), handing over to the patchy lace
  float aer = smoothstep(0.3, 0.75, turb + 0.15 * streak) * (0.55 + 0.45 * streak);   // look 40: turbulent, broken froth (was a smooth glow: the flat white smear)
  float body = mix(web * (0.65 + 0.35 * streak), max(aer, web), fresh) * mix(0.55, 1.0, fresh) + 0.0 * blobs;

  // look 06: across the trail the foam moves out to the two arms of the V as it ages (Kelvin wake): a bright line
  // at the source that splits into two lines spreading at 19.5°, the middle clearing
  float au = abs(u) + (n2 - 0.5) * (0.18 + 0.25 * t);
  float centre = 1.0 - smoothstep(0.25, 0.95, au);
  float arms = exp(-pow((au - 0.82) / (0.16 + 0.12 * t), 2.0));
  float split = smoothstep(0.6, 3.5, age);
  float across = mix(centre, max(arms, 0.25 * centre), split) * (1.0 - smoothstep(0.92, 1.05, au));

  float a = k * body * across * pow(1.0 - t, 1.35);
  a = min(a, mix(0.55, 0.85, fresh));   // look 12: translucent once it is a web (look 40: 0.55–0.85, was 0.6–0.92)
  if (a < 0.004) discard;

  // look 06: lit, never emissive: albedo × (sky fill + sun); dim blue-grey under the moon; capped below the glints
  float up = clamp(uLightDir.y * 1.6, 0.0, 1.0);
  vec3 lt = uLightCol / max(max(uLightCol.r, max(uLightCol.g, uLightCol.b)), 1e-3);
  vec3 ltD = mix(vec3(0.95, 0.99, 1.0), lt, ${LOOK.foam.sunTint.toFixed(3)});   // look 12: little sunset peach by day
  vec3 dayC = srgb2lin(uFoamAlb) * (0.45 + 0.5 * up * ltD) * (0.88 + 0.22 * web);   // look 40: the lace lines catch the sun
  vec3 nightC = srgb2lin(uFoamCol * vec3(0.80, 0.88, 0.97)) * ${LOOK.night.foamLight.toFixed(3)} * (0.55 + 0.45 * up * lt);   // look 09: moonlit, dim (was a flat 0.55)
  vec3 col = mix(nightC, min(dayC, vec3(uFoamLk.w)), uDay);
  col *= mix(1.0, 0.88, t) * (0.94 + 0.1 * froth * head);  // old thin foam reads a little greyer
  gl_FragColor = linearToOutputTexel(vec4(col, a));
}
`;

export function createFoamTrails(opts = {}) {
  const small = !!opts.small;
  const MAXT = opts.maxTrails || (small ? 6 : 10);
  const P = opts.maxPoints || (small ? 112 : 224);        // points per trail (ring)
  const LIFE_MAX = small ? 16 : 25;
  const NV = MAXT * (P + 1) * ACROSS;
  const NI = MAXT * P * (ACROSS - 1) * 6;

  const pos = new Float32Array(NV * 3), aA = new Float32Array(NV * 4), aB = new Float32Array(NV * 4);
  const idx = NV < 65536 ? new Uint16Array(NI) : new Uint32Array(NI);
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aAAttr = new THREE.BufferAttribute(aA, 4).setUsage(THREE.DynamicDrawUsage);
  const aBAttr = new THREE.BufferAttribute(aB, 4).setUsage(THREE.DynamicDrawUsage);
  const idxAttr = new THREE.BufferAttribute(idx, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aA', aAAttr);
  geo.setAttribute('aB', aBAttr);
  geo.setIndex(idxAttr);
  geo.setDrawRange(0, 0);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

  const u = opts.uniforms || {};
  const uniforms = {
    uTime: u.uTime || { value: 0 }, uWaveA: u.uWaveA, uWaveB: u.uWaveB,
    uFoamCol: u.uFoamCol || { value: new THREE.Vector3(0.95, 0.97, 0.97) },
    uDay: u.uDay || { value: 1 }, uLightDir: u.uLightDir || { value: new THREE.Vector3(0, 1, 0) },
    uLightCol: { value: new THREE.Color(1, 1, 1) }, uDrift: { value: new THREE.Vector2(0, 0) },
    uFoamLk: { value: new THREE.Vector4(LOOK.foam.scale, LOOK.foam.soft, LOOK.foam.ageBreak, LOOK.foam.maxBright) },
    uFoamAlb: { value: new THREE.Vector3(((LOOK.foam.albedo >> 16) & 255) / 255, ((LOOK.foam.albedo >> 8) & 255) / 255, (LOOK.foam.albedo & 255) / 255) },
  };
  const mat = new THREE.ShaderMaterial({
    name: 'wake_foam', uniforms,
    vertexShader: TRAIL_VS(opts.glslWaves || ''), fragmentShader: TRAIL_FS(opts.glslCommon || ''),
    transparent: true, depthWrite: false, depthTest: true, toneMapped: false, fog: false,
    side: THREE.DoubleSide, blending: THREE.NormalBlending,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'env.wakes'; mesh.renderOrder = -8; mesh.frustumCulled = false;

  const trails = new Map();
  const pool = [];
  function newTrail(kind) {
    const tr = pool.pop() || {
      x: new Float32Array(P), z: new Float32Array(P), dx: new Float32Array(P), dz: new Float32Array(P),
      t: new Float32Array(P), life: new Float32Array(P), a: new Float32Array(P), s: new Float32Array(P), v: new Float32Array(P),
      brk: new Uint8Array(P), cur: { x: 0, z: 0, dx: 1, dz: 0, a: 0, life: 10, s: 0, v: 0 },
    };
    tr.kind = kind; tr.K = KINDS[kind] || KINDS.strut; tr.head = 0; tr.count = 0; tr.lastDrop = -1e9; tr.lastSeen = -1e9;
    tr.lastX = 0; tr.lastZ = 0; tr.lastS = 0; tr.has = false; tr.active = false; tr.pendingBreak = false; tr.seed = Math.random();
    tr.fadeT0 = -1; tr.fadeDur = 1;
    tr.cur.s = 0;
    return tr;
  }

  function feed(key, kind, x, z, dirX, dirZ, a, speed, t) {
    let tr = trails.get(key);
    if (!tr) {
      if (trails.size >= MAXT) return;
      tr = newTrail(kind); trails.set(key, tr);
    }
    if (tr.fadeT0 >= 0) bakeFade(tr, t);       // fed again while fading: keep the faded points faded
    const dl = Math.hypot(dirX, dirZ) || 1;
    dirX /= dl; dirZ /= dl;
    const life = clamp((10 + 15 * smooth(1.5, 9, speed)) * tr.K.life, 4, LIFE_MAX);
    // a jump (key moved to another strut, the boat was reset, or a long gap) starts a new segment
    let brk = false;
    if (tr.has) {
      const d = Math.hypot(x - tr.cur.x, z - tr.cur.z);
      const dtl = Math.max(t - tr.lastSeen, 1 / 120);
      if (dtl > 0.5 || d > speed * dtl * 2.5 + 0.8) brk = true;
    }
    const sNow = tr.has && !brk ? tr.cur.s + Math.hypot(x - tr.cur.x, z - tr.cur.z) : tr.cur.s + 5;
    tr.lastSeen = t; tr.active = true; tr.has = true;
    const c = tr.cur;
    c.x = x; c.z = z; c.dx = dirX; c.dz = dirZ; c.a = clamp(a, 0, 1); c.life = life; c.s = sNow; c.v = speed || 0;
    if (brk) tr.pendingBreak = true;
    const dropDist = Math.max(0.5, speed * life / (P - 8));
    const moved = tr.count ? Math.hypot(x - tr.lastX, z - tr.lastZ) : 1e9;
    if (brk || moved >= dropDist || t - tr.lastDrop >= 0.35) {
      const i = tr.head;
      tr.x[i] = x; tr.z[i] = z; tr.dx[i] = dirX; tr.dz[i] = dirZ; tr.t[i] = t; tr.life[i] = life;
      tr.a[i] = tr.cur.a; tr.s[i] = sNow; tr.v[i] = tr.cur.v; tr.brk[i] = tr.pendingBreak || tr.count === 0 ? 1 : 0;
      tr.pendingBreak = false;
      tr.head = (i + 1) % P;
      tr.count = Math.min(P, tr.count + 1);
      tr.lastDrop = t; tr.lastX = x; tr.lastZ = z;
    }
  }

  const fadeOf = (tr, t) => (tr.fadeT0 >= 0 ? clamp(1 - (t - tr.fadeT0) / tr.fadeDur, 0, 1) : 1);
  function bakeFade(tr, t) {
    const k = fadeOf(tr, t);
    for (let j = 0; j < tr.count; j++) tr.a[(tr.head - tr.count + j + P) % P] *= k;
    tr.fadeT0 = -1;
  }
  function release(key, t, dur = 1) {
    const tr = trails.get(key);
    if (!tr || tr.fadeT0 >= 0) return;
    tr.fadeT0 = t; tr.fadeDur = Math.max(dur, 0.05);
  }

  const st = { trails: 0, vertices: 0, indices: 0, points: 0 };
  // scratch for one trail's ordered points
  const ox = new Float32Array(P + 1), oz = new Float32Array(P + 1), odx = new Float32Array(P + 1), odz = new Float32Array(P + 1);
  const oage = new Float32Array(P + 1), olife = new Float32Array(P + 1), oa = new Float32Array(P + 1), os = new Float32Array(P + 1), ov = new Float32Array(P + 1);
  const obrk = new Uint8Array(P + 1);

  const dynAttrs = [posAttr, aAAttr, aBAttr];
  let bT = 0, vtx = 0, ix = 0, nTr = 0, nPts = 0, full = false;
  function buildTrail(tr, key) {
    const t = bT;
    {
      while (tr.count > 0) {
        const o = (tr.head - tr.count + P) % P;
        if (t - tr.t[o] > tr.life[o] || t < tr.t[o] - 1e-3) tr.count--; else break;
      }
      const live = tr.active || t - tr.lastSeen < 0.05;
      const fk = fadeOf(tr, t);
      if (!live && (tr.count === 0 || fk <= 0)) { trails.delete(key); pool.push(tr); return; }
      // ordered points, oldest first, plus the live head
      let n = 0;
      for (let j = 0; j < tr.count; j++) {
        const i = (tr.head - tr.count + j + P) % P;
        ox[n] = tr.x[i]; oz[n] = tr.z[i]; odx[n] = tr.dx[i]; odz[n] = tr.dz[i]; oage[n] = Math.max(t - tr.t[i], 0);
        olife[n] = tr.life[i]; oa[n] = tr.a[i] * fk; os[n] = tr.s[i]; ov[n] = tr.v[i]; obrk[n] = j === 0 ? 1 : tr.brk[i];
        n++;
      }
      if (live) {
        const c = tr.cur;
        const lastI = n - 1;
        if (n === 0 || Math.hypot(c.x - ox[lastI], c.z - oz[lastI]) > 0.02) {
          ox[n] = c.x; oz[n] = c.z; odx[n] = c.dx; odz[n] = c.dz; oage[n] = 0; olife[n] = c.life; oa[n] = c.a; os[n] = c.s; ov[n] = c.v;
          obrk[n] = n === 0 || tr.pendingBreak ? 1 : 0;
          n++;
        }
      }
      tr.active = false;
      if (n < 2 || full) return;
      if (vtx + n * ACROSS > NV) { full = true; return; }
      nTr++; nPts += n;
      const K = tr.K;
      for (let j = 0; j < n; j++) {
        // tangent from neighbours within the same segment (smooth through turns)
        let tx = odx[j], tz = odz[j];
        const pj = j > 0 && !obrk[j] ? j - 1 : j, nj = j + 1 < n && !obrk[j + 1] ? j + 1 : j;
        if (nj !== pj) {
          const ddx = ox[nj] - ox[pj], ddz = oz[nj] - oz[pj];
          const L = Math.hypot(ddx, ddz);
          if (L > 1e-3) { tx = ddx / L; tz = ddz / L; }
        }
        const cxs = -tz, czs = tx;                           // across (starboard of travel)
        const age = oage[j];
        const hw = halfWidth(K, age, ov[j]);
        for (let q = 0; q < ACROSS; q++) {
          const uu = -1 + (2 * q) / (ACROSS - 1);
          const v = vtx + q;
          pos[v * 3] = ox[j] + cxs * uu * hw; pos[v * 3 + 1] = 0; pos[v * 3 + 2] = oz[j] + czs * uu * hw;
          aA[v * 4] = uu; aA[v * 4 + 1] = os[j]; aA[v * 4 + 2] = hw; aA[v * 4 + 3] = tr.seed;
          aB[v * 4] = age; aB[v * 4 + 1] = olife[j]; aB[v * 4 + 2] = oa[j]; aB[v * 4 + 3] = K.id;
        }
        if (j > 0 && !obrk[j] && (oa[j] > 0.002 || oa[j - 1] > 0.002)) {
          const b0 = vtx - ACROSS, b1 = vtx;
          for (let q = 0; q < ACROSS - 1; q++) {
            idx[ix++] = b0 + q; idx[ix++] = b1 + q; idx[ix++] = b0 + q + 1;
            idx[ix++] = b0 + q + 1; idx[ix++] = b1 + q; idx[ix++] = b1 + q + 1;
          }
        }
        vtx += ACROSS;
      }
    }
  }
  function build(t) {
    bT = t; vtx = 0; ix = 0; nTr = 0; nPts = 0; full = false;
    trails.forEach(buildTrail);
    geo.setDrawRange(0, ix);
    for (let k = 0; k < dynAttrs.length; k++) {
      const at = dynAttrs[k];
      setUpdateRange(at, 0, Math.max(vtx, 1) * at.itemSize);
      at.needsUpdate = true;
    }
    setUpdateRange(idxAttr, 0, Math.max(ix, 1));
    idxAttr.needsUpdate = true;
    st.trails = nTr; st.vertices = vtx; st.indices = ix; st.points = nPts;
    return stats();
  }
  function clear() { for (const tr of trails.values()) pool.push(tr); trails.clear(); geo.setDrawRange(0, 0); }
  const statsOut = { trails: 0, vertices: 0, indices: 0, points: 0, maxVertices: NV,
    bytes: pos.byteLength + aA.byteLength + aB.byteLength + idx.byteLength };
  // one object, refreshed in place (copy it if you keep it across frames)
  function stats() {
    statsOut.trails = st.trails; statsOut.vertices = st.vertices; statsOut.indices = st.indices; statsOut.points = st.points;
    return statsOut;
  }
  // ages and alphas of one trail's points (for tests)
  function sample(key, t) {
    const tr = trails.get(key); if (!tr) return [];
    const out = [];
    for (let j = 0; j < tr.count; j++) {
      const i = (tr.head - tr.count + j + P) % P;
      const age = t - tr.t[i], L = tr.life[i];
      out.push({ age, life: L, alpha: tr.a[i] * fadeOf(tr, t) * Math.pow(clamp(1 - age / L, 0, 1), 1.35), hw: halfWidth(tr.K, Math.max(age, 0), tr.v[i]) });
    }
    return out;
  }
  function dispose() { geo.dispose(); mat.dispose(); }
  return { mesh, material: mat, uniforms, feed, release, build, clear, stats, sample, keys: () => [...trails.keys()], dispose };
}

// ---------------------------------------------------------------------------------------------
const FINE_VS = /* glsl */`
attribute vec3 aVel;
attribute vec4 aP;          // birth time, life, size (m), brightness
uniform float uTime;
uniform float uScale;       // drawing-buffer height / 2
uniform float uDrag;
uniform float uGrav;
uniform vec3 uLightDir;
varying float vAlpha;
varying float vScatter;
varying float vBright;
void main() {
  float age = uTime - aP.x;
  if (age < 0.0 || age > aP.y) {
    vAlpha = 0.0; vScatter = 0.0; vBright = 0.0;
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float e = exp(-uDrag * age);
  float k = (1.0 - e) / uDrag;
  vec3 p = position + aVel * k;
  p.y += (uGrav / uDrag) * (k - age);
  vec4 c = projectionMatrix * viewMatrix * vec4(p, 1.0);
  gl_Position = c;
  float life = age / aP.y;
  float px = aP.z * (1.0 + 0.8 * life) * uScale * projectionMatrix[1][1] / max(c.w, 0.05);
  float ps = clamp(px, 1.5, 22.0);
  gl_PointSize = ps;
  // sub-pixel droplets: keep the energy, lose the size
  float cov = clamp((px * px) / (ps * ps), 0.08, 1.0);
  vAlpha = 0.85 * pow(1.0 - life, 1.3) * smoothstep(0.0, 0.04, age) * smoothstep(-0.05, 0.02, p.y) * cov;
  vec3 vd = normalize(p - cameraPosition);
  vScatter = pow(max(dot(vd, uLightDir), 0.0), 8.0);
  vBright = aP.w;
}
`;
const FINE_FS = (glslCommon) => /* glsl */`
${glslCommon}
uniform vec3 uLightCol;
uniform float uDay;
varying float vAlpha;
varying float vScatter;
varying float vBright;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c) * 4.0;
  if (r2 > 1.0) discard;
  float soft = 1.0 - r2;
  soft *= soft;
  float a = vAlpha * soft;
  if (a < 0.003) discard;
  vec3 amb = mix(vec3(0.05, 0.08, 0.11), vec3(0.30, 0.36, 0.42), uDay);
  vec3 col = amb + uLightCol * (mix(0.30, 0.62, uDay) + mix(1.2, 2.2, uDay) * vScatter);
  col *= vBright;
  gl_FragColor = linearToOutputTexel(vec4(col, a));
}
`;

export function createFoilSpray(opts = {}) {
  const small = !!opts.small;
  const MAX = opts.max || (small ? 900 : 2400);
  const pos = new Float32Array(MAX * 3), vel = new Float32Array(MAX * 3), prm = new Float32Array(MAX * 4);
  for (let i = 0; i < MAX; i++) { prm[i * 4] = -1e6; prm[i * 4 + 1] = 1; }
  const geo = new THREE.BufferGeometry();
  const attrs = {
    position: new THREE.BufferAttribute(pos, 3), aVel: new THREE.BufferAttribute(vel, 3), aP: new THREE.BufferAttribute(prm, 4),
  };
  for (const [k, a] of Object.entries(attrs)) { a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(k, a); }
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const u = opts.uniforms || {};
  const uniforms = {
    uTime: u.uTime || { value: 0 }, uDay: u.uDay || { value: 1 },
    uLightDir: u.uLightDir || { value: new THREE.Vector3(0, 1, 0) },
    uLightCol: { value: new THREE.Color(1, 1, 1) },
    uScale: { value: 450 }, uDrag: { value: 1.6 }, uGrav: { value: 9.81 },
  };
  const mat = new THREE.ShaderMaterial({
    name: 'wake_fine_spray', uniforms, vertexShader: FINE_VS, fragmentShader: FINE_FS(opts.glslCommon || ''),
    transparent: true, depthWrite: false, depthTest: true, toneMapped: false, fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'env.fineSpray'; points.renderOrder = 11; points.frustumCulled = false;

  let head = 0, lo = Infinity, hi = -1, emitted = 0, live = 0;
  const acc = new Map();                 // key -> { v } (boxed once per key; no per-frame numbers)
  const dynAttrs = Object.values(attrs);
  const statsOut = { max: MAX, live: 0, emitted: 0, bytes: pos.byteLength + vel.byteLength + prm.byteLength };
  const rand = Math.random;
  function emit(px, py, pz, vx, vy, vz, t, life, size, bright) {
    const i = head; head = (i + 1) % MAX;
    pos[i * 3] = px; pos[i * 3 + 1] = py; pos[i * 3 + 2] = pz;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    prm[i * 4] = t; prm[i * 4 + 1] = life; prm[i * 4 + 2] = size; prm[i * 4 + 3] = bright;
    if (i < lo) lo = i; if (i > hi) hi = i;
    emitted++;
  }
  function count(key, rate, dt, cap) {
    let e = acc.get(key);
    if (!e) { e = { v: 0 }; acc.set(key, e); }
    const a = e.v + rate * dt;
    const n = Math.floor(a);
    e.v = a - n;
    return Math.min(n, cap);
  }

  function update(dt, t, ctx = {}) {
    uniforms.uTime.value = t;
    if (ctx.lightCol) uniforms.uLightCol.value.copy(ctx.lightCol);
    if (ctx.bufH) uniforms.uScale.value = ctx.bufH * 0.5;
    const speed = ctx.speed || 0;
    const fast = smooth(10 * KT, 24 * KT, speed);           // nothing below ~10 kt
    const flight = clamp(ctx.flight || 0, 0, 1);
    const vent = ctx.vent || NO_VENT;
    const cap = Math.max(4, Math.floor(MAX / 6));             // per source per frame
    const rateMax = (small ? 150 : 400) * LOOK.spray.rate;   // look 06: tens of drops, not hundreds
    if (!ctx.under && ctx.fwd && ctx.stb && ctx.vel) {
      const { fwd, stb, vel: bv } = ctx;
      const pl = ctx.pierce, np = pl ? pl.length : 0;
      for (let pi = 0; pi < np; pi++) {
        const p = pl[pi];
        const rud = p.station === 'R';
        const vf = p.station === 'M' ? (vent[p.side === 'S' ? 1 : 0] || 0) : 0;
        const rate = rateMax * p.s * (fast * (rud ? 0.35 : 1) * (0.35 + 0.65 * flight) + vf * 1.6);
        const n = count(p.key, rate, dt, cap);
        for (let k = 0; k < n; k++) {
          // thin sheets peel off both sides of the strut's leading edge, rise and arc back down
          const sgn = rand() < 0.5 ? -1 : 1;
          const kick = fast + vf;
          const lat = sgn * (0.3 + (1.2 + 1.8 * vf) * kick * rand());
          const up = 0.8 + (1.6 + 2.6 * vf) * kick * (0.35 + 0.65 * rand());
          const keep = 0.62 + 0.3 * rand();                   // share of boat velocity the drop keeps
          const mist = rand() < 0.12;
          emit(
            p.pos.x - fwd.x * 0.03 + (rand() - 0.5) * 0.05, Math.max(p.pos.y, -0.02) + 0.02, p.pos.z - fwd.z * 0.03 + (rand() - 0.5) * 0.05,
            stb.x * lat + bv.x * keep + (rand() - 0.5) * 0.25, up, stb.z * lat + bv.z * keep + (rand() - 0.5) * 0.25,
            t, mist ? 0.8 + 0.7 * rand() : 0.35 + 0.7 * rand(),
            mist ? 0.02 + 0.03 * rand() : 0.004 + 0.008 * rand(), mist ? 0.55 : 0.9 + 0.2 * rand());
        }
      }
    }
    // upload only what changed
    if (hi >= 0) {
      const cnt = hi - lo + 1;
      for (let j = 0; j < dynAttrs.length; j++) {
        const a = dynAttrs[j];
        setUpdateRange(a, lo * a.itemSize, cnt * a.itemSize);
        a.needsUpdate = true;
      }
      lo = Infinity; hi = -1;
    }
    live = 0;
    for (let i = 0; i < MAX; i++) { const age = t - prm[i * 4]; if (age >= 0 && age <= prm[i * 4 + 1]) live++; }
    points.visible = !ctx.under;
  }
  function clear() {
    for (let i = 0; i < MAX; i++) prm[i * 4] = -1e6;
    lo = 0; hi = MAX - 1; acc.clear();
  }
  function stats() { statsOut.live = live; statsOut.emitted = emitted; return statsOut; }
  function dispose() { geo.dispose(); mat.dispose(); }
  return { points, material: mat, uniforms, update, clear, stats, dispose };
}
