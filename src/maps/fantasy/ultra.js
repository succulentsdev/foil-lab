// ultra.js — the desktop 'ultra' tier for the fantasy maps (quality.js 'ultra'; never built on high / mobile).
// Owned by runtime.js, which calls setMap(def, X) / update(S, camera, dt, ctx) / prepass(camera) / clear() / dispose().
//  * IBL: the map's procedural sky dome is baked into a PMREM environment on every map switch (the old one freed)
//    and set as scene.environment, so the boat's PBR materials pick up the map's coloured sky and horizon bounce;
//    the flat hemisphere fill is turned down to match.
//  * depth pre-pass: the opaque scene (water, trail, particles, sky and these ribbons hidden) into a half-res
//    DepthTexture, for the water's contact foam and Beer-Lambert shallows (materials.js WATER_FS ULTRA).
//  * hull froth: a ribbon trailing each hull (foam / bioluminescent glow / cloud-sea mist), scaled by boat speed.
//    It only reads the hull meshes' world positions: boat.js, the physics and wake.js are untouched.
//  * the boat in the map's light: sail back-light (boat.js's transmission uniform, × X.sailSSS) follows the map's
//    sun, and boat.js's water-bounce colour under the hulls / trampoline takes the map's water or glow colour.
//  * bloom (threshold just above 1.0: only the HDR emissive overdrive blooms) and exposure from X.
// `tune` holds the live values (window.foilLab console or a dev panel can write them).
import * as THREE from 'three';
import { skyMaterial, hullFoamMaterial } from './materials.js';

const RB_N = 90;   // points per hull ribbon

export function createUltra({ renderer, scene, root, boat, U, waterMat, FAR_LAYER = 1, skyGeo }) {
  const tune = { exposure: null, bloomIntensity: null, bloomThreshold: null, heightFogDensity: null, heightFogFalloff: null,
    waterFoamWidth: null, reflectionDistortion: null, sailSSS: null, depthScale: 0.5 };
  let X = null, def = null;
  const _v = new THREE.Vector2(), _p = new THREE.Vector3(), _f = new THREE.Vector3(), _c = new THREE.Color();

  // ---- IBL from the map's sky ----
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(), envSkyMat = skyMaterial(U), envSky = new THREE.Mesh(skyGeo, envSkyMat);
  envSky.frustumCulled = false; envScene.add(envSky);
  let envRT = null, savedEnv;
  function bakeEnv() {
    try {
      const old = envRT;
      envRT = pmrem.fromScene(envScene, 0, 1, 60000);
      envRT.texture.name = 'fantasy.ultra.env';
      if (old) old.dispose();
    } catch (e) { console.warn('[fantasy ultra] PMREM bake failed', e); }
  }

  // ---- depth pre-pass ----
  const depthTex = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  depthTex.format = THREE.DepthFormat; depthTex.minFilter = depthTex.magFilter = THREE.NearestFilter;
  const depthRT = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true, stencilBuffer: false, depthTexture: depthTex });
  depthRT.texture.name = 'fantasy.ultra.depth';
  const depthCam = new THREE.PerspectiveCamera(50, 1, 0.3, 3000);
  depthCam.layers.enable(0); depthCam.layers.enable(FAR_LAYER);
  const wu = waterMat.uniforms;
  wu.uDepthTex.value = depthTex; wu.uDepthP.value.set(0, depthCam.near, depthCam.far, 0);

  // ---- hull froth ribbons ----
  const ribbons = [0, 1].map((side) => {
    const pos = new Float32Array(RB_N * 6), age = new Float32Array(RB_N * 2), sd = new Float32Array(RB_N * 2), dist = new Float32Array(RB_N * 2), spd = new Float32Array(RB_N * 2);
    for (let i = 0; i < RB_N; i++) { sd[i * 2] = -1; sd[i * 2 + 1] = 1; }
    const idx = []; for (let i = 0; i < RB_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAge', new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(sd, 1));
    g.setAttribute('aDist', new THREE.BufferAttribute(dist, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSpd', new THREE.BufferAttribute(spd, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx); g.setDrawRange(0, 0);
    const m = new THREE.Mesh(g, hullFoamMaterial(U, { seed: side * 13.1 }));
    m.name = `fantasy.ultra.hullFoam${side}`; m.frustumCulled = false; m.renderOrder = 3; m.visible = false;
    m.layers.enable(FAR_LAYER);
    root.add(m);   // under the fantasy root: hidden with it, never touched by the lake-world hider
    return { side, g, m, pos, age, dist, spd, pts: [], s: 0, hull: null, center: new THREE.Vector3() };
  });
  let hullCheck = 0;
  function findHulls() {
    for (const r of ribbons) {
      const h = boat && boat.group ? boat.group.getObjectByName(r.side ? 'hullStbd' : 'hullPort') : null;
      r.hull = h || null;
      if (h && h.geometry) { if (!h.geometry.boundingBox) h.geometry.computeBoundingBox(); h.geometry.boundingBox.getCenter(r.center); }
    }
  }

  // ---- boat state we change (given back on clear) ----
  let saved = null;
  const sailU = () => { const m = boat && boat.sailMaterials && boat.sailMaterials[0]; return m && m.userData && m.userData.sailU; };
  function saveBoat() {
    if (saved) return;
    const su = sailU(), nu = boat && boat.navU;
    saved = { sun: su && su.uSailSun ? su.uSailSun.value.clone() : null, trans: su && su.uSailTrans ? su.uSailTrans.value : null,
      bnc: nu && nu.uBncCol ? nu.uBncCol.value.clone() : null, caus: nu && nu.uCausCol ? nu.uCausCol.value.clone() : null };
  }

  let savedBloom = null;
  function setMap(d, x) {
    def = d; X = x;
    for (const r of ribbons) {
      r.pts.length = 0; r.g.setDrawRange(0, 0);
      const W = (d && d.waterUniforms) || {}, glow = W.glow || {};
      const mode = X.wake === 'mist' || X.wake === 'glow' ? X.wake : 'foam';
      const old = r.m.material;
      r.m.material = hullFoamMaterial(U, { mode, seed: r.side * 13.1, color: X.wakeColor ?? (mode === 'glow' ? (glow.a ?? 0x40ffd0) : mode === 'mist' ? 0xf4f2ff : (W.foam ?? 0xf2f6f4)), gain: X.wakeGain ?? 1 });
      old.dispose();
    }
    bakeEnv();
    hullCheck = 0;
  }

  function update(S, camera, dt, ctx = {}) {
    if (!def || !X) return;
    const post = ctx.post, env = ctx.env || {}, L = env.lights || {};
    // IBL
    if (savedEnv === undefined) savedEnv = scene.environment;
    if (envRT) scene.environment = envRT.texture;
    if (L.hemi) L.hemi.intensity *= 0.6;   // runtime set it this frame; the sky environment now carries most of the fill
    // exposure / bloom
    renderer.toneMappingExposure = tune.exposure ?? X.exposure ?? (def.atmosphere && def.atmosphere.exposure) ?? 1;
    if (post && post.bloom) {
      const b = post.bloom, hp = b.highPassUniforms;
      if (!savedBloom) savedBloom = { b, strength: b.strength, radius: b.radius, thr: hp && hp.luminosityThreshold ? hp.luminosityThreshold.value : b.threshold, knee: hp && hp.smoothWidth ? hp.smoothWidth.value : null };
      b.strength = tune.bloomIntensity ?? X.bloom.strength; b.radius = X.bloom.radius;
      const thr = tune.bloomThreshold ?? X.bloom.threshold;
      if (hp && hp.luminosityThreshold) { hp.luminosityThreshold.value = thr; if (hp.smoothWidth) hp.smoothWidth.value = X.bloom.knee; } else b.threshold = thr;
    }
    // live tuning of the shared uniforms
    if (tune.heightFogDensity != null) U.uHFog.value.x = tune.heightFogDensity;
    if (tune.heightFogFalloff != null) U.uHFog.value.y = tune.heightFogFalloff;
    if (tune.waterFoamWidth != null) wu.uUltraW.value.z = tune.waterFoamWidth;
    if (tune.reflectionDistortion != null) wu.uUltraW.value.y = tune.reflectionDistortion;
    // boat in the map's light
    saveBoat();
    if (boat && typeof boat.setSunDir === 'function') boat.setSunDir(U.uSunDir.value);
    const su = sailU();
    if (su && su.uSailTrans && saved && saved.trans != null) su.uSailTrans.value = saved.trans * (tune.sailSSS ?? X.sailSSS);
    const nu = boat && boat.navU;
    if (nu && nu.uBncCol) {
      const W = def.waterUniforms || {}, g = W.glow || {};
      if (X.bounce != null) _c.set(X.bounce);
      else if ((g.bio || g.magma || g.rings) && g.a != null) _c.set(g.a).multiplyScalar(0.35);
      else _c.set(W.shallow ?? 0x2a6a70).multiplyScalar(0.4);
      nu.uBncCol.value.copy(_c);
      if (nu.uCausCol) nu.uCausCol.value.copy(_c).multiplyScalar(X.caustics.amount > 0 ? 0.9 : 0.4);
    }
    // depth uniforms (resolution follows the adaptive pixel ratio)
    renderer.getDrawingBufferSize(_v); wu.uRes.value.copy(_v);
    updateRibbons(S, dt, ctx.time || 0, ctx.waterHeightAt);
  }

  function updateRibbons(S, dt, time, wh) {
    if ((hullCheck -= dt) <= 0 || ribbons.some((r) => r.hull && !r.hull.parent)) { findHulls(); hullCheck = 2; }
    const v = U.uBoatVel.value.length();   // m/s, from the host's boat tracking
    const spdK = Math.min(1, v / 6), mist = X.wake === 'mist';
    for (const r of ribbons) {
      if (!r.hull || !r.hull.visible) { r.m.visible = false; continue; }
      r.m.visible = true;
      r.hull.updateWorldMatrix(true, false);
      _p.copy(r.center).applyMatrix4(r.hull.matrixWorld);
      const last = r.pts[r.pts.length - 1], step = last ? Math.hypot(_p.x - last.x, _p.z - last.z) : 0;
      if (last && step > 30) r.pts.length = 0;
      if (!r.pts.length || step > 0.35) { r.s += r.pts.length ? step : 0; r.pts.push({ x: _p.x, z: _p.z, t: time, s: r.s, k: spdK }); }
      const life = mist ? 7 : 5;
      while (r.pts.length && (time - r.pts[0].t > life || r.pts.length > RB_N)) r.pts.shift();
      const n = r.pts.length, sNow = r.s + (n ? Math.hypot(_p.x - r.pts[n - 1].x, _p.z - r.pts[n - 1].z) : 0);
      for (let i = 0; i < n; i++) {
        const p = r.pts[i], a = r.pts[Math.max(0, i - 1)], b = r.pts[Math.min(n - 1, i + 1)];
        let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        const ageK = Math.min(1, Math.max(0, (time - p.t) / life)), d = Math.max(0, sNow - p.s);
        const w = mist ? Math.min(0.7 + 0.12 * d, 8) : Math.min(0.28 + 0.05 * d, 3);
        const y = (typeof wh === 'function' ? wh(p.x, p.z) : 0) + (mist ? 0.35 + 0.03 * d : 0.05);
        const k = i * 6;
        r.pos[k] = p.x - dz * w; r.pos[k + 1] = y; r.pos[k + 2] = p.z + dx * w;
        r.pos[k + 3] = p.x + dz * w; r.pos[k + 4] = y; r.pos[k + 5] = p.z - dx * w;
        r.age[i * 2] = r.age[i * 2 + 1] = ageK; r.dist[i * 2] = r.dist[i * 2 + 1] = d; r.spd[i * 2] = r.spd[i * 2 + 1] = p.k;
      }
      for (const a of ['position', 'aAge', 'aDist', 'aSpd']) r.g.attributes[a].needsUpdate = true;
      r.g.setDrawRange(0, Math.max(0, (n - 1) * 6));
    }
  }

  // opaque depth from the main camera's pose (own near / far, half-res); `hide` are the host's transparent pieces
  function prepass(camera, hide) {
    if (!def) return;
    const size = renderer.getDrawingBufferSize(_v);
    const s = Math.min(1, Math.max(0.25, tune.depthScale || 0.5));
    const w = Math.max(64, Math.round(size.x * s)), h = Math.max(64, Math.round(size.y * s));
    if (depthRT.width !== w || depthRT.height !== h) depthRT.setSize(w, h);
    camera.updateMatrixWorld();
    depthCam.position.setFromMatrixPosition(camera.matrixWorld); depthCam.quaternion.setFromRotationMatrix(camera.matrixWorld);
    if (depthCam.fov !== camera.fov || depthCam.aspect !== camera.aspect) { depthCam.fov = camera.fov; depthCam.aspect = camera.aspect; depthCam.updateProjectionMatrix(); }
    depthCam.updateMatrixWorld();
    wu.uCamFwd.value.copy(_f.set(0, 0, -1).transformDirection(camera.matrixWorld));
    const vis = [];
    for (const o of [...hide, ...ribbons.map((r) => r.m)]) { vis.push(o.visible); o.visible = false; }
    const prev = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    try {
      renderer.setRenderTarget(depthRT); renderer.clear(true, true, false);
      renderer.render(scene, depthCam);
      wu.uDepthP.value.x = 1;
    } catch (e) { wu.uDepthP.value.x = 0; console.warn('[fantasy ultra] depth pre-pass', e); }
    finally {
      renderer.setRenderTarget(prev); renderer.shadowMap.autoUpdate = auto;
      [...hide, ...ribbons.map((r) => r.m)].forEach((o, i) => { o.visible = vis[i]; });
    }
  }

  // map out (switch or back to the lake): give the boat, environment and bloom back
  function clear() {
    def = null; X = null;
    for (const r of ribbons) { r.m.visible = false; r.pts.length = 0; r.g.setDrawRange(0, 0); }
    wu.uDepthP.value.x = 0;
    if (savedEnv !== undefined) { scene.environment = savedEnv; savedEnv = undefined; }
    if (envRT) { envRT.dispose(); envRT = null; }
    if (savedBloom) { const { b } = savedBloom, hp = b.highPassUniforms; b.strength = savedBloom.strength; b.radius = savedBloom.radius;
      if (hp && hp.luminosityThreshold) { hp.luminosityThreshold.value = savedBloom.thr; if (hp.smoothWidth && savedBloom.knee != null) hp.smoothWidth.value = savedBloom.knee; } else b.threshold = savedBloom.thr;
      savedBloom = null; }
    if (saved) {
      const su = sailU(), nu = boat && boat.navU;
      if (saved.sun && boat && typeof boat.setSunDir === 'function') boat.setSunDir(saved.sun);
      if (su && su.uSailTrans && saved.trans != null) su.uSailTrans.value = saved.trans;
      if (nu && nu.uBncCol && saved.bnc) nu.uBncCol.value.copy(saved.bnc);
      if (nu && nu.uCausCol && saved.caus) nu.uCausCol.value.copy(saved.caus);
      saved = null;
    }
  }

  function dispose() {
    clear();
    for (const r of ribbons) { root.remove(r.m); r.g.dispose(); r.m.material.dispose(); }
    depthRT.dispose(); depthTex.dispose(); envSkyMat.dispose(); pmrem.dispose();
  }

  return { setMap, update, prepass, clear, dispose, tune, bake: bakeEnv,
    get depthSize() { return { w: depthRT.width, h: depthRT.height }; },
    get hulls() { return ribbons.map((r) => ({ hull: r.hull, center: r.center })); },
    get envTexture() { return envRT ? envRT.texture : null; }, depthTexture: depthTex };
}
