// runtime.js — the fantasy map host. Switches a fantasy map in and out of the running sim without a reload:
// hides the lake world (terrain, landmarks, lake water and sky), puts up the map's sky, water, trail, wind particles
// and landmarks, drives the lights / fog / exposure / bloom from the map, turns the map's wind field into the wind the
// boat sails in, and frees every geometry, material and render target when the map goes.
//
// app.js calls: setMap(id) / clear(), update(S, camera, dt, { post }) once per frame after the firewatch update,
// prepass(camera) before drawing, windBegin(sim, dt) round sim.advance, and distanceToShore(x, z) for the shore keeper.
import * as THREE from 'three';
import { fantasyEntry, FANTASY_IDS } from './index.js';
import { createSharedUniforms, applyAtmosphere, createKit, wrapD, clamp, ultraOf, applyUltra, stylizedOf, applyStylized } from './core.js';
import { fxMaterial, skyMaterial, waterMaterial, applyWater, applyWaterUltra, polarGrid, particleMaterial, trailMaterial } from './materials.js';

const KT = 0.514444;
const BASE_DIR = -Math.PI / 2;            // the slider's wind blows toward world −z
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createFantasyHost(o) {
  const { renderer, scene, env, waves, boat, FAR_LAYER = 1 } = o;
  const quality = o.quality || 'high';
  const ultra = quality === 'ultra';   // desktop ultra tier (ultra.js, loaded on demand)
  const stylized = o.style === 'stylized' && quality !== 'low';   // stylized visual mode (stylized.js; never on mobile)
  const enhanced = ultra || stylized;   // both use ultra.js: depth pre-pass, sky lighting, hull foam
  const doc = o.document || (typeof document !== 'undefined' ? document : null);
  const U = createSharedUniforms();
  if (stylized) U.stylized = true;   // material builders add the STYLIZED (and enhanced ULTRA) shader path
  const root = new THREE.Group(); root.name = 'fantasy.root'; root.visible = false;
  scene.add(root);

  // ---- permanent pieces (made once, reused by every map) ----
  const skyGeo = new THREE.SphereGeometry(50000, 48, 24), skyMat = skyMaterial(U);
  const sky = new THREE.Mesh(skyGeo, skyMat); sky.name = 'fantasy.sky'; sky.frustumCulled = false; sky.renderOrder = -10;
  sky.layers.set(FAR_LAYER); root.add(sky);

  const reflRT = quality === 'low' ? null : new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, depthBuffer: true });
  const waterGeo = polarGrid(), waterMat = waterMaterial(U, reflRT ? reflRT.texture : null, ultra);
  const water = new THREE.Mesh(waterGeo, waterMat); water.name = 'fantasy.water'; water.frustumCulled = false; water.renderOrder = 1;
  root.add(water);

  // trail ribbon
  const TR_N = 220, trPos = new Float32Array(TR_N * 2 * 3), trAge = new Float32Array(TR_N * 2), trSide = new Float32Array(TR_N * 2);
  const trHalf = new Float32Array(TR_N * 2), trDist = new Float32Array(TR_N * 2);   // V wake: half-width (m) and distance behind the boat (m)
  for (let i = 0; i < TR_N; i++) { trSide[i * 2] = -1; trSide[i * 2 + 1] = 1; }
  const trIdx = []; for (let i = 0; i < TR_N - 1; i++) { const a = i * 2; trIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trPos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('aAge', new THREE.BufferAttribute(trAge, 1).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('aSide', new THREE.BufferAttribute(trSide, 1));
  trailGeo.setAttribute('aHalf', new THREE.BufferAttribute(trHalf, 1).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('aDist', new THREE.BufferAttribute(trDist, 1).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setIndex(trIdx); trailGeo.setDrawRange(0, 0);
  let trailMat = trailMaterial(U, {});
  const trail = new THREE.Mesh(trailGeo, trailMat); trail.name = 'fantasy.trail'; trail.frustumCulled = false; trail.renderOrder = 3;
  root.add(trail);
  const trailPts = [];   // { x, z, t, s }  s: path length travelled when the point was laid
  let trailS = 0;

  // particles
  const PT_MAX = ultra ? 3600 : 2400, ptPos = new Float32Array(PT_MAX * 3), ptSeed = new Float32Array(PT_MAX), ptLife = new Float32Array(PT_MAX), ptRate = new Float32Array(PT_MAX);
  for (let i = 0; i < PT_MAX; i++) { ptSeed[i] = Math.random(); ptLife[i] = Math.random(); ptRate[i] = 0.05 + 0.1 * Math.random(); }
  const ptGeo = new THREE.BufferGeometry();
  ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPos, 3).setUsage(THREE.DynamicDrawUsage));
  ptGeo.setAttribute('aSeed', new THREE.BufferAttribute(ptSeed, 1));
  ptGeo.setAttribute('aLife', new THREE.BufferAttribute(ptLife, 1).setUsage(THREE.DynamicDrawUsage));
  let ptMat = particleMaterial(U, {});
  const points = new THREE.Points(ptGeo, ptMat); points.name = 'fantasy.particles'; points.frustumCulled = false; points.renderOrder = 4;
  root.add(points);
  let ptCount = 0, ptReady = false;
  const G = 9, grid = new Float32Array(G * G * 4);   // wind field samples for the particles

  // HUD line (map name + wind)
  let hud = null;
  if (doc && doc.body && typeof doc.createElement === 'function') {
    hud = doc.createElement('div'); hud.id = 'fl-fantasy-hud'; hud.hidden = true;
    hud.style.cssText = 'position:fixed;left:8px;top:34px;z-index:40;pointer-events:none;font:11px/1.35 ui-monospace,monospace;color:#f3ecff;background:rgba(10,4,24,.55);padding:3px 8px;border-radius:5px;letter-spacing:.02em';
    doc.body.appendChild(hud);
  }

  const reflCam = new THREE.PerspectiveCamera(50, 1, 0.5, 60000);
  reflCam.layers.enable(0); reflCam.layers.enable(FAR_LAYER);
  const fog = new THREE.FogExp2(0x000000, 0.001);
  const _v = new THREE.Vector3(), _t = new THREE.Vector3(), _q = new THREE.Vector4(), _rot = new THREE.Matrix4(), _plane = new THREE.Plane(), _clip = new THREE.Vector4();

  // ---- ultra tier (null on high / mobile) ----
  let ux = null, X = null, pdef = null, sty = null, SX = null;
  const uxReady = enhanced ? import('./ultra.js').then((m) => { ux = m.createUltra({ renderer, scene, root, boat, U, waterMat, FAR_LAYER, skyGeo }); return ux; })
    .then((u) => (stylized ? Promise.all([import('./stylized.js'), import('../../../post.js')]).then(([m, pm]) => {
      sty = m.createStylized({ renderer, U, ux: u, root, waterMat, FAR_LAYER, createArtPass: pm.createArtPass }); return u; }) : u))
    .catch((e) => { console.warn('[fantasy] ultra / stylized unavailable', e); return null; }) : Promise.resolve(null);

  // ---- state ----
  let def = null, entry = null, kit = null, tile = null, built = null, time = 0, loading = 0;
  const hidden = new Map();                  // lake-world objects we hid → their visibility before
  const saved = {};                          // renderer / scene / post state to give back
  const wind = { mult: 1, dir: BASE_DIR, turb: 0, up: 0, drag: 0, gust: 0, init: false, effTws: 0, effTwa: 0 };
  const listeners = new Set();
  const lastBoat = new THREE.Vector3(), boatVel = new THREE.Vector3();

  const T = () => (def && def.tile) || 2400;
  const tileXZ = (x, z) => [wrapD(x, T()), wrapD(z, T())];

  function field(x, z) {
    if (!def || typeof def.windField !== 'function') return { speed: 1, direction: BASE_DIR, turbulence: 0, updraft: 0, drag: 0 };
    const [a, b] = tileXZ(x, z);
    const f = def.windField(a, b, time) || {};
    return { speed: Number.isFinite(f.speed) ? Math.max(0, f.speed) : 1, direction: Number.isFinite(f.direction) ? f.direction : BASE_DIR,
      turbulence: clamp(f.turbulence || 0, 0, 1), updraft: f.updraft || 0, drag: clamp(f.drag || 0, 0, 1) };
  }

  // ---------------------------------------------------------------------------------------------------------
  async function setMap(id) {
    const e = fantasyEntry(id);
    if (!e) { clear(); return false; }
    if (entry && entry.id === id && def) return true;
    const ticket = ++loading;
    const mod = await e.load();
    if (enhanced) await uxReady;
    if (ticket !== loading) return false;    // a newer pick won
    const d = mod && (mod.default || mod.map);
    if (!d || typeof d.buildScene !== 'function') throw new Error(`fantasy map ${id}: no MapDefinition`);
    teardownMap();
    def = d; entry = e; time = 0;
    kit = createKit({ U, T: T(), quality, fxMaterial });
    tile = new THREE.Group(); tile.name = `fantasy.tile.${id}`; root.add(tile);
    applyAtmosphere(U, d.atmosphere || {});
    U.uWrapT.value = T();
    // ultra: a map's ultra.waterUniforms overrides its water block (glow merged key by key)
    const UW = ultra && d.ultra && d.ultra.waterUniforms, W0 = d.waterUniforms || {};
    applyWater(waterMat, UW ? { ...W0, ...UW, glow: { ...(W0.glow || {}), ...(UW.glow || {}) } } : W0);
    trailMat.dispose(); trailMat = trailMaterial(U, d.trail || {}); trail.material = trailMat; trailPts.length = 0; trailGeo.setDrawRange(0, 0);
    X = enhanced ? ultraOf(d) : null; SX = stylized ? stylizedOf(d) : null;
    pdef = X && d.ultra && d.ultra.particlesDef ? { ...(d.particles || {}), ...d.ultra.particlesDef } : (d.particles || {});
    ptMat.dispose(); ptMat = particleMaterial(U, pdef); points.material = ptMat;
    ptCount = Math.min(PT_MAX, Math.round((pdef.count || 900) * (quality === 'low' ? 0.5 : ultra ? X.particles : 1))); ptGeo.setDrawRange(0, ptCount); ptReady = false;
    if (X) { applyUltra(U, X); applyWaterUltra(waterMat, X, d.waterUniforms || {}); }
    if (SX) { applyStylized(U, SX); waterMat.uniforms.uUltraW.value.z = SX.water.foamWidth; }
    built = d.buildScene(tile, kit) || {};
    tile.traverse((ob) => { ob.layers.enable(FAR_LAYER); if (ob.isMesh || ob.isPoints) { ob.castShadow = false; ob.receiveShadow = false; } });
    for (const ob of [water, trail, points]) ob.layers.enable(FAR_LAYER);
    const A = d.atmosphere || {};
    fog.color.set((A.fog && A.fog.color) ?? (A.sky && A.sky.horizon) ?? 0x888888); fog.density = (A.fog && A.fog.density) ?? 0.0006;
    if (!root.visible) enterWorld();
    if (ux && X) ux.setMap(d, X);
    if (sty && SX) sty.setPalette(d, SX);
    if (waves && typeof waves.setAmpScale === 'function') waves.setAmpScale((d.waterUniforms && d.waterUniforms.waveHeight) ?? 1);
    wind.init = false;
    if (hud) hud.hidden = false;
    for (const f of listeners) try { f(id); } catch (err) { console.warn('[fantasy] listener', err); }
    return true;
  }

  function teardownMap() {
    if (built && typeof built.dispose === 'function') try { built.dispose(); } catch (e) { console.warn('[fantasy] map dispose', e); }
    built = null;
    if (tile) { root.remove(tile); tile = null; }
    let freed = null;
    if (kit) { freed = kit.dispose(); kit = null; }
    def = null; entry = null;
    return freed;
  }

  function enterWorld() {
    root.visible = true;
    saved.fog = scene.fog; saved.background = scene.background;
    saved.toneMapping = renderer.toneMapping; saved.exposure = renderer.toneMappingExposure;
    saved.planar = !!env.planarOn;
    if (typeof env.setPlanar === 'function' && env.planarOn) env.setPlanar(false);
    saved.passes = new Map();
  }

  function clear() {
    loading++;
    const freed = teardownMap();
    if (!root.visible) return freed;
    root.visible = false;
    for (const [ob, vis] of hidden) ob.visible = vis;
    hidden.clear();
    scene.fog = saved.fog; scene.background = saved.background;
    renderer.toneMapping = saved.toneMapping; renderer.toneMappingExposure = saved.exposure;
    if (saved.planar && typeof env.setPlanar === 'function') env.setPlanar(true);
    if (saved.passes) for (const [p, en] of saved.passes) p.enabled = en;
    if (saved.post && saved.post.godrays && saved.godraysOn != null) saved.post.setGodraysEnabled(saved.godraysOn);
    if (sty) sty.clear();   // before ux: each gives back what it found (bloom), so the order unwinds them
    if (ux) ux.clear();
    if (waves && typeof waves.setAmpScale === 'function') waves.setAmpScale(typeof o.getWaterAmp === 'function' ? o.getWaterAmp() : 1);
    if (hud) hud.hidden = true;
    for (const f of listeners) try { f(null); } catch (err) { console.warn('[fantasy] listener', err); }
    return freed;
  }

  // keep the lake world hidden (modules re-assert their own visibility every frame)
  function hideLakeWorld() {
    for (const ch of scene.children) {
      if (ch === root || ch === boat.group || ch.isLight || ch.isCamera) continue;
      if (!hidden.has(ch)) hidden.set(ch, ch.visible);
      ch.visible = false;
    }
  }

  // ---------------------------------------------------------------------------------------------------------
  function update(S, camera, dt, ctx = {}) {
    if (!root.visible || !def) return;
    dt = Math.max(0, Math.min(dt || 0, 0.1));
    time += dt;
    hideLakeWorld();
    const A = def.atmosphere || {};
    const bx = S.position.x, bz = S.position.z;
    if (dt > 0) { boatVel.set((bx - lastBoat.x) / dt, 0, (bz - lastBoat.z) / dt); if (boatVel.lengthSq() > 2500) boatVel.set(0, 0, 0); }
    lastBoat.set(bx, S.position.y, bz);
    U.uTime.value = time; U.uSkyTime.value = time; U.uWaveT.value = Number.isFinite(S.t) ? S.t : time;
    U.uBoat.value.set(bx, S.position.y, bz); U.uBoatVel.value.copy(boatVel);
    U.uWrapC.value.set(bx, bz);
    { const wf = field(bx, bz); U.uWind.value.set(Math.cos(wf.direction) * wf.speed, wf.turbulence || 0, Math.sin(wf.direction) * wf.speed); }   // swaying props lean with it

    // world: sky on the camera, water round the camera, tile children wrapped round the boat
    sky.position.copy(camera.position);
    waterMat.uniforms.uCenter.value.set(camera.position.x, camera.position.z);
    water.position.set(0, 0, 0);
    if (waves && typeof waves.fillUniforms === 'function') waves.fillUniforms(waterMat.uniforms.uWaveA.value, waterMat.uniforms.uWaveB.value);
    const Tt = T();
    for (const ch of tile.children) {
      if (ch.userData.noWrap) continue;
      const h = ch.userData.home || (ch.userData.home = ch.position.clone());
      ch.position.x = h.x - Tt * Math.round((h.x - bx) / Tt);
      ch.position.z = h.z - Tt * Math.round((h.z - bz) / Tt);
    }
    { const W = def.waterUniforms || {};   // keep a ring-ripple centre on the copy of the tile nearest the boat
      if (W.ring) { const cx = W.ring.x ?? 0, cz = W.ring.z ?? 0; waterMat.uniforms.uRing.value.x = cx + Tt * Math.round((bx - cx) / Tt); waterMat.uniforms.uRing.value.y = cz + Tt * Math.round((bz - cz) / Tt); } }
    if (built.update) built.update(dt, time, S.position);
    updateTrail(S, dt);
    updateParticles(S, camera, dt);

    // lights, fog, exposure (after env / firewatch wrote theirs this frame)
    const L = env.lights || {}, sun = L.moon || L.sun;
    const sd = U.uSunDir.value, sunC = (A.sun && A.sun.color) ?? 0xffffff;
    if (sun) {
      sun.color.set(sunC); sun.intensity = (A.sun && A.sun.lightIntensity) ?? ((A.sun && A.sun.intensity) ?? 1) * 2.2;
      if (sun.target) sun.position.copy(sun.target.position).addScaledVector(sd, 40);
    }
    if (env.moonDir && env.moonDir.isVector3) env.moonDir.copy(sd);
    if (L.hemi) { L.hemi.color.set((A.hemi && A.hemi.sky) ?? 0x445566); L.hemi.groundColor.set((A.hemi && A.hemi.ground) ?? 0x221a14); L.hemi.intensity = ((A.hemi && A.hemi.intensity) ?? 1) * 1.4; }
    // no scene.background: a Color background makes three.js clear the colour buffer at the start of every render,
    // so the app's near pass would wipe the far pass (sky, horizon, everything past ~300 m). The sky dome covers it.
    scene.fog = fog; scene.background = null;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = A.exposure ?? 1;

    const post = ctx.post;
    if (post) {
      saved.post = post;
      if (post.bloom && A.bloom) {
        const b = post.bloom; b.strength = A.bloom.strength ?? b.strength; b.radius = A.bloom.radius ?? b.radius;
        const thr = A.bloom.threshold;
        if (thr != null) { if (b.highPassUniforms && b.highPassUniforms.luminosityThreshold) b.highPassUniforms.luminosityThreshold.value = thr; else b.threshold = thr; }
      }
      if (post.godrays) {
        if (saved.godraysOn == null) saved.godraysOn = !!post.godrays.enabled;
        const sh = (X && X.shafts) || A.shafts;
        post.setGodraysEnabled(!!sh && saved.godraysOn);
        if (sh && post.godraysOn) { post.setGodraysSun(sd); if (typeof post.updateGodraysTint === 'function') post.updateGodraysTint(new THREE.Color(sh.color ?? sunC), sh.gain ?? 0.4); }
      }
      // the firewatch grade / shafts / LUT passes carry the lake's palette: off while a fantasy map is up
      const comp = post.composer;
      if (comp && comp.passes) for (const p of comp.passes) {
        const fwPass = (p.uniforms && p.uniforms.uLegacyShafts) || (p.constructor && /Shafts|LUT/i.test(p.constructor.name || ''));
        if (!fwPass) continue;
        if (!saved.passes.has(p)) saved.passes.set(p, p.enabled);
        p.enabled = false;
      }
    }
    if (ux && X) ux.update(S, camera, dt, { post, env, time, waterHeightAt: env.waterHeightAt });   // after the lights: IBL, bloom, exposure, boat, hull froth
    if (sty && SX) sty.update(S, camera, dt, { post, time, waterHeightAt: env.waterHeightAt });   // stylized: art pass, bloom, tuned values, bow spray
    if (hud) {
      const s = wind;
      hud.textContent = `${def.name} · wind ×${s.mult.toFixed(2)} · shift ${s.shiftDeg >= 0 ? '+' : ''}${(s.shiftDeg || 0).toFixed(0)}°${s.turb > 0.25 ? ' · gusty' : ''}${s.up > 0.5 ? ' · updraft' : ''}${s.drag > 0.2 ? ' · slush' : ''}`;
    }
  }

  function updateTrail(S, dt) {
    const tr = def.trail || {}, life = tr.life ?? 9, w0 = tr.width ?? 1.2;
    const x = S.position.x, z = S.position.z, last = trailPts[trailPts.length - 1];
    const step = last ? Math.hypot(x - last.x, z - last.z) : 0;
    if (last && step > 60) trailPts.length = 0;   // a jump (respawn / map switch): start a fresh wake
    if (!trailPts.length || step > 0.9) { trailS += trailPts.length ? step : 0; trailPts.push({ x, z, t: time, s: trailS }); }
    const sNow = trailS + (trailPts.length ? Math.hypot(x - trailPts[trailPts.length - 1].x, z - trailPts[trailPts.length - 1].z) : 0);
    while (trailPts.length && (time - trailPts[0].t > life || trailPts.length > TR_N)) trailPts.shift();
    const n = trailPts.length;
    for (let i = 0; i < n; i++) {
      const p = trailPts[i], a = trailPts[Math.max(0, i - 1)], b = trailPts[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      // a Kelvin V: each arm spreads at about 19.5° from the track, so the half-width grows with distance behind the boat
      const age = clamp((time - p.t) / life, 0, 1), dist = Math.max(0, sNow - p.s), w = Math.min(w0 * 0.5 + 0.354 * dist, 40);
      const y = (typeof env.waterHeightAt === 'function' ? env.waterHeightAt(p.x, p.z) : 0) + 0.04;
      const k = i * 6;
      trPos[k] = p.x - dz * w; trPos[k + 1] = y; trPos[k + 2] = p.z + dx * w;
      trPos[k + 3] = p.x + dz * w; trPos[k + 4] = y; trPos[k + 5] = p.z - dx * w;
      trAge[i * 2] = trAge[i * 2 + 1] = age; trHalf[i * 2] = trHalf[i * 2 + 1] = w; trDist[i * 2] = trDist[i * 2 + 1] = dist;
    }
    trailGeo.attributes.position.needsUpdate = true; trailGeo.attributes.aAge.needsUpdate = true;
    trailGeo.attributes.aHalf.needsUpdate = true; trailGeo.attributes.aDist.needsUpdate = true;
    trailGeo.setDrawRange(0, Math.max(0, (n - 1) * 6));
  }

  function updateParticles(S, camera, dt) {
    const P = pdef || {}, box = P.box || [90, 25, 90], yr = P.y || [0.5, 30];
    const bx = S.position.x, bz = S.position.z, cx = camera.position.x, cz = camera.position.z;
    const ox = (bx + cx) * 0.5, oz = (bz + cz) * 0.5;
    const base = Math.max(2, (o.windKt ? o.windKt() : 12) * KT);
    if (!ptReady) {
      for (let i = 0; i < ptCount; i++) { ptPos[i * 3] = ox + (Math.random() * 2 - 1) * box[0]; ptPos[i * 3 + 1] = yr[0] + Math.random() * (yr[1] - yr[0]); ptPos[i * 3 + 2] = oz + (Math.random() * 2 - 1) * box[2]; }
      ptReady = true;
    }
    const rise = P.rise ?? 0, vis = P.speedScale ?? 1;
    // the field on a coarse grid round the particle box (G×G calls a frame), bilinear per particle
    const gx0 = ox - box[0], gz0 = oz - box[2], cw = (2 * box[0]) / (G - 1), ch = (2 * box[2]) / (G - 1);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const f = field(gx0 + i * cw, gz0 + j * ch), q = (j * G + i) * 4;
      grid[q] = Math.cos(f.direction) * f.speed; grid[q + 1] = Math.sin(f.direction) * f.speed; grid[q + 2] = f.turbulence; grid[q + 3] = f.updraft;
    }
    for (let i = 0; i < ptCount; i++) {
      const k = i * 3; let x = ptPos[k], y = ptPos[k + 1], z = ptPos[k + 2];
      const u = clamp((x - gx0) / cw, 0, G - 1.001), v = clamp((z - gz0) / ch, 0, G - 1.001), iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv;
      const a = (iv * G + iu) * 4, b = a + 4, c = a + G * 4, d = c + 4, w0 = (1 - fu) * (1 - fv), w1 = fu * (1 - fv), w2 = (1 - fu) * fv, w3 = fu * fv;
      const wx = grid[a] * w0 + grid[b] * w1 + grid[c] * w2 + grid[d] * w3, wz = grid[a + 1] * w0 + grid[b + 1] * w1 + grid[c + 1] * w2 + grid[d + 1] * w3;
      const turb = grid[a + 2] * w0 + grid[b + 2] * w1 + grid[c + 2] * w2 + grid[d + 2] * w3, upd = grid[a + 3] * w0 + grid[b + 3] * w1 + grid[c + 3] * w2 + grid[d + 3] * w3;
      const s = base * vis * (1 + turb * 0.6 * Math.sin(time * 3 + ptSeed[i] * 20));
      const wob = 0.6 + turb * 2.5;
      x += (wx * s + Math.sin(time * 1.3 + ptSeed[i] * 31) * wob) * dt;
      z += (wz * s + Math.cos(time * 1.1 + ptSeed[i] * 17) * wob) * dt;
      y += (rise + upd * 0.8 + Math.sin(time * 0.9 + ptSeed[i] * 11) * 0.3) * dt;
      ptLife[i] += ptRate[i] * dt;
      let respawn = ptLife[i] >= 1;
      if (x - ox > box[0]) x -= 2 * box[0]; else if (ox - x > box[0]) x += 2 * box[0];
      if (z - oz > box[2]) z -= 2 * box[2]; else if (oz - z > box[2]) z += 2 * box[2];
      if (y > yr[1] || y < yr[0]) respawn = true;
      if (respawn) { ptLife[i] = 0; x = ox + (Math.random() * 2 - 1) * box[0]; z = oz + (Math.random() * 2 - 1) * box[2]; y = yr[0] + Math.random() * (yr[1] - yr[0]) * (rise > 0 ? 0.3 : 1); }
      ptPos[k] = x; ptPos[k + 1] = y; ptPos[k + 2] = z;
    }
    ptGeo.attributes.position.needsUpdate = true; ptGeo.attributes.aLife.needsUpdate = true;
    const h = renderer.getDrawingBufferSize ? renderer.getDrawingBufferSize(_v).y : 800;
    ptMat.uniforms.uPixel.value = (h || 800) * 0.5 / Math.tan((camera.fov || 50) * Math.PI / 360);
  }

  // ---------------------------------------------------------------------------------------------------------
  // planar mirror for maps with waterUniforms.mirror > 0 (half-res, oblique near plane at the water)
  function prepass(camera) {
    if (ux && X && root.visible && def) ux.prepass(camera, [water, trail, points, sky]);   // ultra: opaque depth for contact foam
    if (!root.visible || !def || !reflRT || !(waterMat.uniforms.uMirror.value > 0)) return;
    const size = renderer.getDrawingBufferSize ? renderer.getDrawingBufferSize(_v) : _v.set(1024, 768);
    const w = Math.max(64, Math.round(size.x * 0.5)), h = Math.max(64, Math.round(size.y * 0.5));
    if (reflRT.width !== w || reflRT.height !== h) reflRT.setSize(w, h);
    camera.updateMatrixWorld();
    const camPos = _t.setFromMatrixPosition(camera.matrixWorld);
    if (camPos.y < 0.02) return;
    _rot.extractRotation(camera.matrixWorld);
    const look = _v.set(0, 0, -1).applyMatrix4(_rot).add(camPos);
    reflCam.position.set(camPos.x, -camPos.y, camPos.z);
    reflCam.up.set(0, 1, 0).applyMatrix4(_rot); reflCam.up.y *= -1;
    reflCam.lookAt(look.x, -look.y, look.z);
    reflCam.fov = camera.fov; reflCam.aspect = camera.aspect; reflCam.near = 0.5; reflCam.far = 60000;
    reflCam.updateProjectionMatrix(); reflCam.updateMatrixWorld();
    // oblique clip at y = 0 (three's Reflector)
    _plane.set(new THREE.Vector3(0, 1, 0), 0).applyMatrix4(reflCam.matrixWorldInverse);
    _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
    const pm = reflCam.projectionMatrix, e = pm.elements;
    _q.set((Math.sign(_clip.x) + e[8]) / e[0], (Math.sign(_clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    _clip.multiplyScalar(2 / _clip.dot(_q));
    e[2] = _clip.x; e[6] = _clip.y; e[10] = _clip.z + 1 - 0.003; e[14] = _clip.w;
    const tm = waterMat.uniforms.uReflMatrix.value;
    tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(pm).multiply(reflCam.matrixWorldInverse);
    // draw everything visible except the water and the trail
    const prev = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate;
    water.visible = false; trail.visible = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(reflRT); renderer.clear(true, true, true);
    renderer.render(scene, reflCam);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = auto;
    water.visible = true; trail.visible = true;
  }

  // ---------------------------------------------------------------------------------------------------------
  // wind: the map's field at the boat → this step's TWS / TWA. A direction shift is a lift / header: the helm
  // keeps its heading and the sails see the shifted wind. Returns a restore() for after sim.advance.
  function windBegin(sim, dt) {
    if (!root.visible || !def || !sim) return null;
    const st = sim.st, ctl = sim.ctl;
    const f = field(st.px, st.pz);
    const k = wind.init ? 1 - Math.exp(-(dt || 0) / 0.6) : 1; wind.init = true;
    wind.mult += (f.speed - wind.mult) * k; wind.dir += wrapA(f.direction - wind.dir) * k;
    wind.turb += (f.turbulence - wind.turb) * k; wind.up += (f.updraft - wind.up) * k; wind.drag += (f.drag - wind.drag) * k;
    const g = Math.sin(time * 1.7) * 0.5 + Math.sin(time * 4.3 + 1.1) * 0.3 + Math.sin(time * 0.53 + 2.0) * 0.2;
    wind.gust = g * wind.turb;
    const flying = sim.out && sim.out.flight > 0.9;
    let mult = wind.mult * (1 + 0.35 * wind.gust) * (1 + 0.05 * Math.max(0, wind.up));
    if (!flying && wind.drag > 0) mult *= 1 - 0.55 * wind.drag;
    const shift = wrapA(wind.dir - BASE_DIR) + wind.gust * 0.12;
    wind.shiftDeg = shift * 180 / Math.PI;
    // TWA change from the shift, measured on the boat's actual heading (sign follows the tack)
    const psi = st.psi || 0, fx = Math.cos(psi), fz = -Math.sin(psi), sx = Math.sin(psi), sz = Math.cos(psi), side = st.tackSide || 1;
    const twaOf = (d) => { const wx = -Math.cos(d), wz = -Math.sin(d); return Math.atan2((wx * sx + wz * sz) * side, wx * fx + wz * fz); };
    const dTwa = wrapA(twaOf(BASE_DIR + shift) - twaOf(BASE_DIR)) * 180 / Math.PI;
    const baseTws = ctl.tws, baseTwa = ctl.twa;
    wind.effTws = baseTws * mult; wind.effTwa = clamp(baseTwa + dTwa, -30, 180);
    ctl.tws = wind.effTws; ctl.twa = wind.effTwa;
    return function restore() {
      if (ctl.tws === wind.effTws) ctl.tws = baseTws;   // a course / demo step that set its own value keeps it
      if (ctl.twa === wind.effTwa) ctl.twa = baseTwa;
    };
  }

  function distanceToShore(x, z) {
    if (!def || typeof def.distanceToShore !== 'function') return Infinity;
    const [a, b] = tileXZ(x, z), d = def.distanceToShore(a, b);
    return Number.isFinite(d) ? d : Infinity;
  }

  function cycle(step = 1) {
    const i = entry ? FANTASY_IDS.indexOf(entry.id) : (step > 0 ? -1 : 0);
    const n = FANTASY_IDS.length, j = ((i + step) % n + n) % n;
    return setMap(FANTASY_IDS[j]).then(() => FANTASY_IDS[j]);
  }

  function dispose() {
    clear();
    scene.remove(root);
    for (const x of [skyGeo, skyMat, waterGeo, waterMat, trailGeo, trailMat, ptGeo, ptMat]) x.dispose();
    if (reflRT) reflRT.dispose();
    if (sty) sty.dispose();
    if (ux) ux.dispose();
    if (hud && hud.parentNode) hud.parentNode.removeChild(hud);
  }

  return {
    setMap, clear, cycle, update, prepass, windBegin, distanceToShore, field, dispose,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    get active() { return !!(root.visible && def); }, get id() { return entry ? entry.id : null; }, get map() { return def; },
    get wind() { return wind; }, get counts() { return kit ? kit.counts : null; }, get sunDir() { return U.uSunDir.value; },
    root, uniforms: U, get ultra() { return ux; }, get stylized() { return sty; },
  };
}
