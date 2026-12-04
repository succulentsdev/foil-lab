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
import * as V from './voyage.js';
import { mixAtmosphere, mixObj } from './blend.js';
import { createGorge } from './gorge.js';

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
  let voy = null;                            // the Dreaming River (voyage.js): its map slots and blend state, when it is up
  let tripPass = null, tripP = null, veil = null;

  const T = () => (def && def.tile) || 2400;
  const tileXZ = (x, z) => [wrapD(x, T()), wrapD(z, T())];

  function field(x, z) {
    if (!def || typeof def.windField !== 'function') return { speed: 1, direction: BASE_DIR, turbulence: 0, updraft: 0, drag: 0 };
    const [a, b] = voy ? [x, z] : tileXZ(x, z);   // the voyage's field takes world x, z (each slot wraps its own)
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
    if (e.voyage) return startVoyage(e, ticket);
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
    if (voy) { disposeWorlds(); loadingVeil(null); clearFeature(); chrome(false); if (voy.gorge) { root.remove(voy.gorge.group); voy.gorge.dispose(); } boat.group.visible = true; voy = null; if (tripPass) tripPass.enabled = false; if (veil) veil.style.opacity = '0'; U.uBreath.value = 0; }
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
    if (voy) voyFrame(S, camera, dt, ctx);
    else for (const ch of tile.children) {
      if (ch.userData.noWrap) continue;
      const h = ch.userData.home || (ch.userData.home = ch.position.clone());
      ch.position.x = h.x - Tt * Math.round((h.x - bx) / Tt);
      ch.position.z = h.z - Tt * Math.round((h.z - bz) / Tt);
    }
    if (!voy) { const W = def.waterUniforms || {};   // keep a ring-ripple centre on the copy of the tile nearest the boat
      if (W.ring) { const cx = W.ring.x ?? 0, cz = W.ring.z ?? 0; waterMat.uniforms.uRing.value.x = cx + Tt * Math.round((bx - cx) / Tt); waterMat.uniforms.uRing.value.y = cz + Tt * Math.round((bz - cz) / Tt); } }
    if (built && built.update) built.update(dt, time, S.position);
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
    if (hud && voy) hud.textContent = voyHud();
    else if (hud) {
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
      const y = (typeof env.waterHeightAt === 'function' ? env.waterHeightAt(p.x, p.z) : 0) + 0.04 + (voy ? V.elevation(p.x, p.z) - voy.Y : 0);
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
    const [a, b] = voy ? [x, z] : tileXZ(x, z), d = def.distanceToShore(a, b);
    return Number.isFinite(d) ? d : Infinity;
  }

  // ---------------------------------------------------------------------------------------------------------
  // The Dreaming River (voyage.js): up to three maps alive at once (usually two), each in a slot = one reach of the river.
  // A slot's tile is shifted by zOff(k) in z and wraps round the boat like a lone map; its props are clipped to its
  // reach by a glowing seam (fx shaders, uSeam), parted out of the river channel (uRiv*), and its far backdrop fades by
  // weight. Sky, light, fog, water, particles and trail blend between the two reaches either side of a crossing.
  const VOY_NAME = 'The Dreaming River';
  const AHEAD = quality === 'low' ? 1 : 2;   // reaches built ahead of the boat's
  const _lb = new THREE.Vector3(), _box = new THREE.Box3(), _sph = new THREE.Sphere();
  const mapName = (id) => { const e = fantasyEntry(id); return e ? e.name.replace(/^The /, '') : id; };

  function loadDef(id) {
    if (!voy) return Promise.resolve(null);
    if (voy.defs.has(id)) return Promise.resolve(voy.defs.get(id));
    if (voy.loads.has(id)) return voy.loads.get(id);
    const e = fantasyEntry(id);
    const p = (e ? e.load() : Promise.reject(new Error(`no map ${id}`))).then((mod) => {
      const d = mod && (mod.default || mod.map);
      if (!d || typeof d.buildScene !== 'function') throw new Error(`fantasy map ${id}: no MapDefinition`);
      if (voy) voy.defs.set(id, d);
      return d;
    });
    voy.loads.set(id, p);
    p.catch((err) => { console.warn('[voyage] load', id, err); if (voy) voy.loads.delete(id); });
    return p;
  }

  async function startVoyage(e, ticket) {
    if (enhanced) await uxReady;
    if (ticket !== loading) return false;
    teardownMap();
    voy = { warm: 0, culled: null, worlds: new Map(), slots: new Map(), defs: new Map(), loads: new Map(), queue: [], pairKey: '', lastT: -1, domId: null, trip: 0, drift: true, fx: null, fxSpin: null, F: null, Y: 0 };
    look.yaw = look.pitch = 0; look.camYaw = null; bindLook(); chrome(true);
    voy.gorge = createGorge({ U, quality, FAR_LAYER }); root.add(voy.gorge.group);
    const sp = V.startPose();
    voy.worlds = new Map();
    loadingVeil('Gathering the worlds…');
    await Promise.all(V.ORDER.map((id) => loadDef(id)));
    if (ticket !== loading || !voy) { loadingVeil(null); return false; }
    // build every world now, one per tick so the veil can count (the ride itself never builds)
    for (let i = 0; i < V.ORDER.length; i++) {
      loadingVeil(`Gathering the worlds · ${i + 1} / ${V.ORDER.length}`);
      await nextTick();
      if (ticket !== loading || !voy) { loadingVeil(null); return false; }
      buildWorld(V.ORDER[i]);
    }
    loadingVeil('Waking them up…');
    voy.warm = 2;   // the veil stays up until warmFrame has drawn everything once
    if (ticket !== loading || !voy) return false;
    entry = e; time = 0;
    def = {
      id: V.VOYAGE_ID, name: VOY_NAME, voyage: true, tile: 0, spawn: sp,
      tagline: 'Float one endless river through every world: the next one sweeps toward you on a seam of light.',
      atmosphere: {}, waterUniforms: {}, particles: {}, trail: {},
      windField: voyField, distanceToShore: voyShore,
    };
    for (const k of V.wantedReaches(sp.x, AHEAD)) placeSlot(k);
    blendTo(V.crossing(sp.x), true);
    if (!root.visible) enterWorld();
    if (ux && X) { ux.setMap(def, X); voy.bakeT = voy.lastT; }
    for (const ob of [water, trail, points]) ob.layers.enable(FAR_LAYER);
    wind.init = false;
    if (hud) hud.hidden = false;
    for (const f of listeners) try { f(e.id); } catch (err) { console.warn('[fantasy] listener', err); }
    return true;
  }

  // ultra: two maps' ultra settings at t across the crossing (colours lerp; an exposure neither sets stays null)
  function mixUltra(a, b, t) {
    const o = mixObj(a, b, t), col = (x, y) => (x == null && y == null ? null : new THREE.Color(x ?? y).lerp(new THREE.Color(y ?? x), t));
    o.bounce = col(a.bounce, b.bounce); o.wakeColor = col(a.wakeColor, b.wakeColor);
    o.water = { ...o.water, bed: col(a.water.bed, b.water.bed) };
    if (a.exposure == null && b.exposure == null) o.exposure = null;
    if (a.wakeGain == null && b.wakeGain == null) o.wakeGain = null;
    if (!o.shafts || !(o.shafts.gain > 0.02)) o.shafts = null;
    return o;
  }

  // stylized: two maps' palettes at t across the crossing
  function mixStylized(a, b, t) {
    const L = (x, y) => new THREE.Color(x).lerp(new THREE.Color(y), t), n = (x, y) => x + (y - x) * t;
    const o = { ...(t < 0.5 ? a : b) };
    for (const k of ['shadow', 'fogMid', 'fogHorizon', 'fogNear', 'fogFar', 'key']) o[k] = L(a[k], b[k]);
    for (const k of ['fogStart', 'fogEnd', 'fogHeightFalloff', 'fogAmount', 'skyHorizonMix', 'rim', 'shadowStrength', 'exposure', 'grain', 'split', 'edge']) o[k] = n(a[k], b[k]);
    o.bloom = { threshold: n(a.bloom.threshold, b.bloom.threshold), strength: n(a.bloom.strength, b.bloom.strength), radius: n(a.bloom.radius, b.bloom.radius) };
    const A = a.water, B = b.water;
    o.water = { shallow: L(A.shallow, B.shallow), mid: L(A.mid, B.mid), deep: L(A.deep, B.deep), bands: [n(A.bands[0], B.bands[0]), n(A.bands[1], B.bands[1])],
      foamWidth: n(A.foamWidth, B.foamWidth), ripple: n(A.ripple, B.ripple) };
    return o;
  }

  // a slot's map coordinates: x wraps on its tile, z also loses the reach's offset
  const slotXZ = (s, x, z) => [wrapD(x, s.T), wrapD(z - s.zo, s.T)];

  // Worlds are built ONCE per voyage (all ten, behind the loading veil) and kept: a reach just borrows its map's world,
  // which is moved to that stretch of river (tile offset, seam range, river offset) and shown; leaving a reach hides it.
  // So nothing is built while you ride: no hitch at a crossing, and later loops cost nothing.
  function buildWorld(id) {
    if (!voy || voy.worlds.has(id)) return voy && voy.worlds.get(id);
    const d = voy.defs.get(id); if (!d) return null;
    const T = d.tile || 2400, ch = V.channelOf(id);
    const SU = Object.assign({}, U, {
      uWrapT: { value: T },
      uSeam: { value: new THREE.Vector4(0, 0, 1, 1) },
      uRivA: { value: new THREE.Vector3(...ch.a) }, uRivK: { value: new THREE.Vector3(...ch.k) }, uRivP: { value: new THREE.Vector3(...ch.p) },
      uRivO: { value: new THREE.Vector2(0, ch.width) },
    });
    const sk = createKit({ U: SU, T, quality, fxMaterial });
    const g = new THREE.Group(); g.name = `fantasy.voyage.${id}`; g.visible = false; root.add(g);
    let b = {};
    try { b = d.buildScene(g, sk) || {}; } catch (err) { console.warn('[voyage] build', id, err); }
    g.traverse((ob) => { ob.layers.enable(FAR_LAYER); if (ob.isMesh || ob.isPoints) { ob.castShadow = false; ob.receiveShadow = false; } });
    for (const c of g.children) {   // props small enough to slide out of the channel on the CPU (the big merged ones stay put)
      if (c.userData.noWrap) continue;
      _box.setFromObject(c); c.userData.partR = _box.isEmpty() ? Infinity : _box.getBoundingSphere(_sph).radius;
    }
    const w = { id, def: d, T, ch, SU, kit: sk, tile: g, built: b, k: null };
    voy.worlds.set(id, w);
    return w;
  }
  function placeSlot(k) {
    if (!voy || voy.slots.has(k)) return;
    const id = V.idOf(k);
    if (!voy.defs.has(id)) { loadDef(id); return; }
    const w = voy.worlds.get(id) || buildWorld(id);   // (only if the pre-build missed it)
    if (!w || (w.k != null && w.k !== k)) return;
    const zo = V.zOff(k);
    w.k = k; w.SU.uSeam.value.set(k * V.REACH, (k + 1) * V.REACH, 1, 1); w.SU.uRivO.value.x = zo;
    w.tile.position.z = zo; w.tile.visible = true;
    voy.slots.set(k, { k, id, def: w.def, T: w.T, zo, ch: w.ch, SU: w.SU, kit: w.kit, tile: w.tile, built: w.built, world: w });
  }
  function freeSlot(k) {
    const s = voy && voy.slots.get(k); if (!s) return;
    s.tile.visible = false; s.world.k = null; voy.slots.delete(k);
  }
  function disposeWorlds() {
    for (const w of voy.worlds.values()) {
      if (w.built && typeof w.built.dispose === 'function') try { w.built.dispose(); } catch (err) { console.warn('[voyage] dispose', err); }
      root.remove(w.tile); w.kit.dispose();
    }
    voy.worlds.clear(); voy.slots.clear();
  }

  // the loading veil while the worlds are built and warmed
  function loadingVeil(text) {
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
    let el = doc.getElementById('fl-voyage-loading');
    if (text == null) { if (el && el.parentNode) el.parentNode.removeChild(el); return null; }
    if (!el) {
      el = doc.createElement('div'); el.id = 'fl-voyage-loading';
      el.style.cssText = 'position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;'
        + 'background:radial-gradient(ellipse at 50% 60%,#2a1648 0%,#0a0614 70%);color:#f3ecff;font:500 15px/1.4 ui-sans-serif,system-ui,sans-serif;letter-spacing:.04em;pointer-events:none';
      doc.body.appendChild(el);
    }
    el.innerHTML = `<div style="font-size:22px;font-weight:600">The Dreaming River</div><div style="opacity:.8">${text}</div>`;
    return el;
  }
  const nextTick = () => new Promise((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : setTimeout(r, 0)));
  // warm-up: for the first frames after the build, every world is drawn (all visible, none culled) through the real
  // pipeline — same camera, composer, fog and passes as the ride — so every shader variant is compiled and every buffer
  // uploaded now, behind the veil, not on first sight. Frame 1 draws everything; frame 2 puts the worlds back.
  function warmFrame() {
    if (!voy.warm) return;
    if (voy.warm === 2) {
      voy.culled = [];
      for (const w of voy.worlds.values()) { w.tile.visible = true; w.tile.traverse((o) => { if (o.frustumCulled) { voy.culled.push(o); o.frustumCulled = false; } }); }
      const sg = new THREE.PlaneGeometry(1, 1), sm = swirlMat(0xffffff, 0.01, 1), sw = new THREE.Mesh(sg, sm);   // the crossing features' shader too
      sw.frustumCulled = false; sw.layers.enable(FAR_LAYER); root.add(sw); voy.warmMesh = sw;
    } else {
      if (voy.warmMesh) { root.remove(voy.warmMesh); voy.warmMesh.geometry.dispose(); voy.warmMesh.material.dispose(); voy.warmMesh = null; }
      for (const o of voy.culled) o.frustumCulled = true;
      for (const w of voy.worlds.values()) w.tile.visible = w.k != null;
      voy.culled = null; loadingVeil(null);
    }
    voy.warm--;
  }


  // the field at a world point: the two reaches of the crossing, blended (direction on the circle)
  function slotField(k, x, z, t) {
    const s = voy && voy.slots.get(k), d = s ? s.def : voy && voy.defs.get(V.idOf(k));
    if (!d || typeof d.windField !== 'function') return { speed: 1, direction: BASE_DIR, turbulence: 0, updraft: 0, drag: 0 };
    const T = d.tile || 2400, [a, b] = [wrapD(x, T), wrapD(z - V.zOff(k), T)];
    return d.windField(a, b, t) || {};
  }
  function voyField(x, z, t) {
    const c = V.crossing(x), fa = slotField(c.a, x, z, t);
    if (c.a === c.b || c.t <= 0) return fa;
    const fb = slotField(c.b, x, z, t), m = (p, q, d) => (p ?? d) + ((q ?? d) - (p ?? d)) * c.t;
    const da = fa.direction ?? BASE_DIR, db = fb.direction ?? BASE_DIR;
    return { speed: m(fa.speed, fb.speed, 1), direction: da + wrapA(db - da) * c.t, turbulence: m(fa.turbulence, fb.turbulence, 0),
      updraft: m(fa.updraft, fb.updraft, 0), drag: m(fa.drag, fb.drag, 0) };
  }
  function voyShore(x, z) {
    const s = voy && voy.slots.get(V.reachOf(x));
    if (!s || typeof s.def.distanceToShore !== 'function') return Infinity;
    const [a, b] = slotXZ(s, x, z); return s.def.distanceToShore(a, b);
  }

  // sky / light / fog / water / particles / trail for the boat's place in the crossing
  function blendTo(c, force = false) {
    const da = voy.defs.get(V.idOf(c.a)) || voy.defs.get(V.idOf(c.b)), db = voy.defs.get(V.idOf(c.b)) || da;
    if (!da) return;
    const key = `${c.a}:${c.b}`;
    if (!force && key === voy.pairKey && Math.abs(c.t - voy.lastT) < 0.002) return;
    voy.pairKey = key; voy.lastT = c.t;
    const t = da === db ? 0 : c.t, trip = 0.12 + 0.88 * c.trip;
    def.atmosphere = t > 0 ? mixAtmosphere(da.atmosphere || {}, db.atmosphere || {}, t) : (da.atmosphere || {});
    const wOf = (d) => {   // ultra: the map's ultra.waterUniforms over its water block (as setMap does)
      const W0 = d.waterUniforms || {}, UW = ultra && d.ultra && d.ultra.waterUniforms;
      return UW ? { ...W0, ...UW, glow: { ...(W0.glow || {}), ...(UW.glow || {}) } } : W0;
    };
    const W = t > 0 ? mixObj(wOf(da), wOf(db), t) : { ...wOf(da) };
    if (enhanced) X = t > 0 ? mixUltra(ultraOf(da), ultraOf(db), t) : ultraOf(da);
    if (stylized) SX = t > 0 ? mixStylized(stylizedOf(da), stylizedOf(db), t) : stylizedOf(da);
    W.iridescence = (W.iridescence || 0) + 0.1 * c.trip * c.trip;   // the water shimmers on the seam (kept faint: it carries far)
    def.waterUniforms = W;
    applyAtmosphere(U, def.atmosphere); applyWater(waterMat, W);
    if (X) { applyUltra(U, X); applyWaterUltra(waterMat, X, W); }
    if (SX) { applyStylized(U, SX); waterMat.uniforms.uUltraW.value.z = SX.water.foamWidth; if (sty) sty.setPalette(def, SX); }
    const A = def.atmosphere;
    fog.color.set((A.fog && A.fog.color) ?? (A.sky && A.sky.horizon) ?? 0x888888); fog.density = (A.fog && A.fog.density) ?? 0.0006;
    if (waves && typeof waves.setAmpScale === 'function') waves.setAmpScale(W.waveHeight ?? 1);
    // particles and trail change over half-way across (dimmed round the swap)
    const dom = t < 0.5 ? da : db, domId = t < 0.5 ? V.idOf(c.a) : V.idOf(c.b);
    if (domId !== voy.domId) {
      voy.domId = domId; def.particles = dom.particles || {}; def.trail = dom.trail || {};
      trailMat.dispose(); trailMat = trailMaterial(U, def.trail); trail.material = trailMat;
      pdef = X && dom.ultra && dom.ultra.particlesDef ? { ...def.particles, ...dom.ultra.particlesDef } : def.particles;
      ptMat.dispose(); ptMat = particleMaterial(U, pdef); points.material = ptMat;
      ptCount = Math.min(PT_MAX, Math.round((pdef.count || 900) * (quality === 'low' ? 0.5 : ultra ? X.particles : 1))); ptGeo.setDrawRange(0, ptCount); ptReady = false;
      if (ux && X && !force) { ux.setMap(def, X); voy.bakeT = c.t; }   // the dominant map's hull wake, and a fresh sky environment
      voy.ptBright = def.particles.brightness ?? 1;
    }
    ptMat.uniforms.uBright.value = (voy.ptBright ?? 1) * (1 - 0.55 * c.trip);
    voy.trip = trip;
    if (ux && X && voy.bakeT != null && Math.abs(c.t - voy.bakeT) > 0.12) { ux.bake(); voy.bakeT = c.t; }   // the sky keeps blending: re-light now and then
    U.uBreath.value = (quality === 'low' ? 0.1 : 0.14) + (quality === 'low' ? 0.3 : 0.5) * c.trip;   // m: the world breathes, swelling on the seam
  }

  function voyFrame(S, camera, dt, ctx) {
    const bx = S.position.x, bz = S.position.z, c = V.crossing(bx);
    voy.c = c;
    // slots: free what is out of range first (its world may be wanted again further on), then place what is wanted
    const want = V.wantedReaches(bx, AHEAD);
    for (const k of [...voy.slots.keys()]) if (!want.includes(k)) freeSlot(k);
    for (const k of want) placeSlot(k);
    warmFrame();
    blendTo(c);
    liftFrame(bx, bz);
    boat.group.visible = false;   // first person: you are the boat
    for (const s of voy.slots.values()) {
      const T = s.T, lz = bz - s.zo, W = s.ch.width;
      for (const ch of s.tile.children) {
        if (ch.userData.noWrap) continue;
        const h = ch.userData.home || (ch.userData.home = ch.position.clone());
        const x = h.x - T * Math.round((h.x - bx) / T); let z = h.z - T * Math.round((h.z - lz) / T);
        if (W > 0 && ch.userData.partR < 220) { const d0 = z - V.chanZ(s.ch, x), ad = Math.abs(d0); if (ad < 2 * W) z += Math.sign(d0) * (W - 0.5 * ad); }
        ch.position.x = x; ch.position.z = z;
      }
      // far backdrops fade by the slot's share of the crossing; near props are clipped to the reach by the seam
      const w = c.a === c.b ? (s.k === c.k ? 1 : 0) : s.k === c.a ? 1 - c.t : s.k === c.b ? c.t : 0;
      s.SU.uSeam.value.z = w * 1.1 - 0.05;
      _lb.set(bx, S.position.y, lz);
      if (s.built && s.built.update) try { s.built.update(dt, time, _lb); } catch (err) { console.warn('[voyage] update', s.id, err); s.built.update = null; }
    }
    const dom = voy.slots.get(c.t < 0.5 ? c.a : c.b);   // ring ripples: the dominant reach's ring, on its tile copy nearest the boat
    const Wd = def.waterUniforms;
    if (dom && Wd.ring) { const Tt = dom.T, cx = Wd.ring.x ?? 0, cz = (Wd.ring.z ?? 0) + dom.zo; waterMat.uniforms.uRing.value.x = cx + Tt * Math.round((bx - cx) / Tt); waterMat.uniforms.uRing.value.y = cz + Tt * Math.round((bz - cz) / Tt); }
    tripFrame(ctx);
  }

  // the trip pass (desktop composer) or a soft colour veil (mobile / no composer): strength = voy.trip
  function tripFrame(ctx) {
    const post = ctx && ctx.post, comp = post && post.composer;
    if (quality !== 'low' && comp && comp.passes && !tripPass && !tripP) {
      tripP = import('./trip.js').then((m) => {
        if (!comp.passes.length) return;
        tripPass = new m.TripPass();
        comp.insertPass(tripPass, Math.max(0, comp.passes.length - 1));   // before the output pass
        const sz = renderer.getDrawingBufferSize ? renderer.getDrawingBufferSize(new THREE.Vector2()) : null;
        if (sz) tripPass.setSize(sz.x, sz.y);
      }).catch((err) => console.warn('[voyage] trip pass', err));
    }
    if (tripPass) { tripPass.enabled = true; tripPass.uniforms.uTrip.value = voy.trip; tripPass.uniforms.uTime.value = time; return; }
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return;
    if (!veil) {
      veil = doc.createElement('div'); veil.id = 'fl-voyage-veil';
      veil.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;mix-blend-mode:screen;opacity:0;transition:opacity .25s linear';
      doc.body.appendChild(veil);
    }
    const h = (time * 18) % 360;
    veil.style.background = `radial-gradient(ellipse at 50% 55%, transparent 52%, hsla(${h.toFixed(0)},90%,62%,.55) 100%)`;
    veil.style.opacity = (Math.max(0, voy.trip - 0.12) * 0.7).toFixed(3);
  }

  // ---- verticality: the world rides up and down round the boat (the boat stays at the physics' y ≈ 0) ----
  const sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function swirlMat(tint, alpha, rainbow) {
    return new THREE.ShaderMaterial({
      name: 'voyage.swirl', uniforms: { uTime: U.uTime, uAlpha: { value: alpha }, uTint: { value: new THREE.Color(tint) }, uRainbow: { value: rainbow } },
      vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`uniform float uTime; uniform float uAlpha; uniform vec3 uTint; uniform float uRainbow; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
vec3 hue(float h){ return clamp(abs(fract(h + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
void main(){
  float s = sin(vUv.x * 6.2831 * 5.0 + vUv.y * 18.0 - uTime * 3.0), band = smoothstep(0.1, 1.0, s);
  float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5);
  vec3 c = mix(uTint, hue(fract(vUv.y * 0.6 + vUv.x - uTime * 0.08)), uRainbow);
  gl_FragColor = vec4(c * (0.5 + band), uAlpha * (0.25 + 0.75 * band) * (0.35 + 0.65 * fr));
  #include <colorspace_fragment>
}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
  }
  function clearFeature() {
    if (!voy || !voy.fx) return;
    root.remove(voy.fx.group); for (const x of voy.fx.res) x.dispose(); voy.fx = null;
  }
  // the meshes of the crossing nearest the boat: a tunnel (wormhole), a funnel (waterspout), glowing rails (flume)
  function buildFeature(F) {
    clearFeature();
    const g = new THREE.Group(); g.name = `fantasy.voyage.feature.${F.s}`; const res = [];
    const add = (geo, mat) => { res.push(geo, mat); const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 5; g.add(m); return m; };
    const { f, xs, La, Lb, z0, m } = F, yaw = -Math.atan(m);
    if (f.type === 4) {   // wormhole: a spinning tube of light along the river
      const geo = new THREE.CylinderGeometry(15, 15, f.span * 2, 48, 1, true); geo.rotateZ(Math.PI / 2);
      const t = add(geo, swirlMat(0x9a7aff, 0.55, 0.85)); t.position.set(xs, La + 3, z0); t.rotation.y = yaw;
      const geo2 = new THREE.TorusGeometry(16, 1.2, 12, 64); geo2.rotateY(Math.PI / 2);
      for (const d of [-1, 1]) { const r = add(d < 0 ? geo2 : geo2.clone(), swirlMat(0xffffff, 0.9, 1)); r.position.set(xs + d * f.span * Math.cos(yaw), La + 3, z0 - d * f.span * Math.sin(yaw)); r.rotation.y = yaw; }
    } else if (f.type === 3) {   // waterspout: a twisting funnel you ride up through
      const top = Math.max(La, Lb) + f.H + 30, pts = [];
      for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(f.span * (0.32 + 0.3 * t * t), Math.min(La, Lb) - 4 + t * (top - Math.min(La, Lb) + 4))); }
      const geo = new THREE.LatheGeometry(pts, 48);
      const c = add(geo, swirlMat(0xbfefff, 0.32, 0.35)); c.position.set(xs, 0, z0);
      voy.fxSpin = c;
    } else if (f.type === 2) {   // sky flume: two glowing rails along the raised band
      for (const side of [-1, 1]) {
        const pts = [];
        for (let x = xs - f.span * 1.05; x <= xs + f.span * 1.05; x += 6) { const zc = z0 + m * (x - xs); pts.push(new THREE.Vector3(x, V.elevation(x, zc, F) + 1.2, zc + side * (BAND_W + 3))); }
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 3, 0.55, 8, false), swirlMat(0xffe0a0, 0.95, 1));
      }
    }
    g.traverse((o) => o.layers.enable(FAR_LAYER));
    root.add(g);
    voy.fx = { s: F.s, group: g, res };
  }
  const BAND_W = V.BAND;

  // per frame: the boat's height on the river, the world offset, the water's lift uniforms
  function liftFrame(bx, bz) {
    const F = V.featureAt(bx), Y = V.elevation(bx, bz, F);
    voy.F = F; voy.Y = Y;
    const u = waterMat.uniforms;
    u.uLift.value.set(F.xs, F.La, F.Lb, F.f.span); u.uLift2.value.set(F.f.type, F.f.H, Y, BAND_W); u.uBandZ.value.set(F.z0, F.m);
    for (const s of voy.slots.values()) s.tile.position.y = V.level(s.k) - Y;
    if (!voy.fx || voy.fx.s !== F.s) buildFeature(F);
    voy.fx.group.position.y = -Y;
    if (voy.gorge) { const k = V.reachOf(bx); voy.gorge.keep([k - 1, k, k + 1, k + 2].slice(0, AHEAD + 3)); voy.gorge.update(Y, def.atmosphere); }
    if (voy.fxSpin && voy.fxSpin.parent) voy.fxSpin.rotation.y = time * 1.6;
    // the flat mirror is wrong on a slope: fade it out round rapids, flumes and spouts
    const near = F.f.type === 4 ? 1 : sst(F.f.span, F.f.span * 1.5, Math.abs(bx - F.xs));
    u.uMirror.value = (def.waterUniforms.mirror || 0) * near;
  }

  // the river current: carries the boat downstream on top of its own speed, and holds it on the river line
  function carry(sim, dt) {
    if (!voy || !sim || !sim.st || !(dt > 0)) return;
    const st = sim.st, m = V.riverSlope(st.px), n = Math.hypot(1, m);
    st.px += V.CURRENT * dt / n; st.pz += V.CURRENT * dt * m / n;
    st.pz += (V.riverZ(st.px) - st.pz) * Math.min(1, dt * 0.8);
  }

  // first person: eye on the boat looking down the river (up the flumes, down the falls, round inside a spout);
  // drag (mouse or touch) to look around, it eases back ahead ~2.5 s after letting go
  const look = { yaw: 0, pitch: 0, drag: null, last: -1e9, camYaw: null, camPitch: 0, bound: null };
  const _eye = new THREE.Vector3(), _dir = new THREE.Vector3();
  function bindLook() {
    const el = renderer.domElement;
    if (look.bound || !el || typeof el.addEventListener !== 'function') return;
    const down = (e) => { if (!voy || (e.button != null && e.button > 0)) return; look.drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; };
    const move = (e) => {
      if (!look.drag || e.pointerId !== look.drag.id) return;
      look.yaw -= (e.clientX - look.drag.x) * 0.0045; look.pitch = clamp(look.pitch - (e.clientY - look.drag.y) * 0.0035, -1.1, 1.1);
      look.drag.x = e.clientX; look.drag.y = e.clientY; look.last = time;
    };
    const up = () => { look.drag = null; look.last = time; };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    for (const k of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(k, up);
    look.bound = () => { el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); for (const k of ['pointerup', 'pointercancel', 'pointerleave']) el.removeEventListener(k, up); };
  }
  function cameraFP(cam, S, dt) {
    if (!voy || !cam) return false;
    const bx = S.position.x, bz = S.position.z, F = V.featureAt(bx), Y = V.elevation(bx, bz, F);
    _eye.set(bx, (S.position.y || 0) + 2.6, bz);   // eye height: seated high on the bow
    const lx = bx + 34, lz = V.riverZ(lx), ly = V.elevation(lx, lz) - Y + 0.8;
    _dir.set(lx - bx, ly - _eye.y, lz - bz).normalize();
    let spin = 0;
    if (F.f.type === 3) { const u = (bx - F.xs) / F.f.span; if (Math.abs(u) < 1) spin = 0.5 * Math.sin(Math.PI * (u + 1)); }   // swung round inside the spout, then ahead again
    if (!look.drag && time - look.last > 2.5) { const k = Math.min(1, dt * 1.2); look.yaw -= wrapA(look.yaw) * k; look.pitch -= look.pitch * k; }
    const ty = Math.atan2(-_dir.z, _dir.x) + spin + look.yaw, tp = Math.asin(clamp(_dir.y, -1, 1)) + look.pitch;
    const k = look.camYaw == null ? 1 : Math.min(1, dt * 6);
    look.camYaw = look.camYaw == null ? ty : look.camYaw + wrapA(ty - look.camYaw) * k; look.camPitch += (tp - look.camPitch) * k;
    const cp = Math.cos(look.camPitch);
    cam.position.copy(_eye);
    cam.up.set(0, 1, 0);
    cam.lookAt(_eye.x + Math.cos(look.camYaw) * cp, _eye.y + Math.sin(look.camPitch), _eye.z - Math.sin(look.camYaw) * cp);
    cam.updateMatrixWorld();
    return true;
  }
  const TAU_ = Math.PI * 2;

  // a float, not a sail: the sim's panels, bars and stats step aside while the river is up (the Menu button stays)
  function chrome(on) {
    if (!doc || !doc.body || !doc.body.classList) return;
    if (on && !doc.getElementById('fl-voyage-style') && typeof doc.createElement === 'function') {
      const st = doc.createElement('style'); st.id = 'fl-voyage-style';
      st.textContent = 'body.fl-voyage .fl-top,body.fl-voyage .fl-hud,body.fl-voyage .fl-panel,body.fl-voyage .fl-dock>:not(:first-child){display:none!important}body.fl-voyage #fl-fantasy-hud{top:10px}';
      doc.head.appendChild(st);
    }
    doc.body.classList.toggle('fl-voyage', !!on);
  }
  function voyHud() {
    const S_x = lastBoat.x, c = voy.c || V.crossing(0), here = V.idOf(c.t < 0.5 ? c.a : c.b);
    const head = c.a !== c.b ? `${mapName(V.idOf(c.a))} → ${mapName(V.idOf(c.b))}` : mapName(here);
    const F = voy.F, feat = F && Math.abs(S_x - F.xs) < F.f.span * 1.3 ? ` · ${F.f.name}` : '';
    return `${V.actOf(c.t < 0.5 ? c.a : c.b).replace(/^\S+ · /, '')} · ${head}${feat}`;
  }

  // Drift mode: hold the bow down the river (starboard tack, TWA from voyage.js). Call before windBegin. A helm change
  // from the sailor (the TWA moved since the last drift step) hands the helm back.
  function steer(sim) {
    if (!voy || !sim || !sim.st) return;   // the river always has the helm (a float, not a sail)
    const st = sim.st;
    if (st.tackSide < 0 && typeof sim.setTackSide === 'function') sim.setTackSide(1);
    sim.setControls({ twa: V.driftTwa(st.px, st.pz) });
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
    if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
    if (look.bound) { look.bound(); look.bound = null; }
    if (tripPass && saved.post && saved.post.composer) { saved.post.composer.removePass(tripPass); tripPass.dispose(); }
  }

  return {
    setMap, clear, cycle, update, prepass, windBegin, distanceToShore, field, dispose,
    steer, carry, camera: cameraFP, get voyage() { return voy ? { reach: voy.c ? voy.c.k : 0, crossing: voy.c || null, trip: voy.trip, drift: voy.drift, slots: [...voy.slots.keys()] } : null; },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    get active() { return !!(root.visible && def); }, get id() { return entry ? entry.id : null; }, get map() { return def; },
    get wind() { return wind; }, get counts() { return kit ? kit.counts : null; }, get sunDir() { return U.uSunDir.value; },
    root, uniforms: U, get ultra() { return ux; }, get stylized() { return sty; },
  };
}
