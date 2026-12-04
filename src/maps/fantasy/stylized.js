// stylized.js — the Stylized visual mode for the fantasy maps (Firewatch + Risk of Rain 2): ?style=stylized, the
// lil-gui toggle, or localStorage 'foillab.style'. Never on the mobile tier. Owned by runtime.js next to ultra.js
// (which it reuses for the depth pre-pass, sky lighting and hull foam); the shading itself is the STYLIZED path in
// materials.js / core.js (4-stop fog ramp, matte soft-stepped light, tinted shadows, sky rim, banded water).
// This module owns: the art-filter pass (post.js createArtPass: split-tone, saturation ceiling, tinted depth edges,
// grain + dither) inserted before the OutputPass while a map is up, the stylized bloom / exposure, a small bow spray,
// and the "Stylized Mode" lil-gui folder (?gui=0 hides it).
import * as THREE from 'three';
import { particleMaterial } from './materials.js';

const SP_N = 120;   // bow spray particles
export const STYLE_KEY = 'foillab.style';

export function createStylized({ renderer, U, ux, root, waterMat, FAR_LAYER = 1, createArtPass }) {
  let S = null, def = null, art = null, comp = null, savedBloom = null, frame = 0;
  // live values (the GUI writes here; setPalette refreshes them from the map)
  const tune = { fogStart: 40, fogEnd: 5200, fogHeightFalloff: 0.012, rimStrength: 0.35, shadowTintStrength: 0.65,
    waterFoamWidth: 1.3, grainIntensity: 0.025, bloomIntensity: 0.42, edgeOpacity: 0.12, edgeOn: true };
  const _v = new THREE.Vector2(), _p = new THREE.Vector3(), _d = new THREE.Vector3();

  // ---- bow spray ----
  const spPos = new Float32Array(SP_N * 3), spSeed = new Float32Array(SP_N), spLife = new Float32Array(SP_N).fill(1), spVel = new Float32Array(SP_N * 3);
  for (let i = 0; i < SP_N; i++) spSeed[i] = Math.random();
  const spGeo = new THREE.BufferGeometry();
  spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3).setUsage(THREE.DynamicDrawUsage));
  spGeo.setAttribute('aSeed', new THREE.BufferAttribute(spSeed, 1));
  spGeo.setAttribute('aLife', new THREE.BufferAttribute(spLife, 1).setUsage(THREE.DynamicDrawUsage));
  let spMat = particleMaterial(U, { color: 0xffffff, size: 0.09, shape: 'dot', additive: false, brightness: 1.05 });
  const spray = new THREE.Points(spGeo, spMat); spray.name = 'fantasy.stylized.spray'; spray.frustumCulled = false; spray.renderOrder = 4;
  spray.layers.enable(FAR_LAYER); spray.visible = false; root.add(spray);
  let spNext = 0, spAcc = 0;

  function setPalette(d, s) {
    def = d; S = s;
    Object.assign(tune, { fogStart: s.fogStart, fogEnd: s.fogEnd, fogHeightFalloff: s.fogHeightFalloff, rimStrength: s.rim,
      shadowTintStrength: s.shadowStrength, waterFoamWidth: s.water.foamWidth, grainIntensity: s.grain, bloomIntensity: s.bloom.strength,
      edgeOpacity: s.edge, edgeOn: s.edgeOn !== false });
    const W = (d && d.waterUniforms) || {};
    spMat.uniforms.uColA.value.set(W.foam ?? 0xffffff); spMat.uniforms.uColB.value.set(W.foam ?? 0xffffff);
    if (gui) for (const c of gui.controllersRecursive()) c.updateDisplay();
  }

  function ensureArt(post) {
    if (art || !post || !post.composer || typeof createArtPass !== 'function') return;
    try {
      comp = post.composer; art = createArtPass();
      const ps = comp.passes;
      let at = ps.findIndex((p) => p.isOutputPass || (p.constructor && p.constructor.name === 'OutputPass'));
      if (at < 0) at = ps.length;   // no OutputPass found: append (it would then be last)
      comp.insertPass(art, at);
    } catch (e) { console.warn('[fantasy stylized] art pass unavailable', e); art = null; }
  }

  function update(S0, camera, dt, ctx = {}) {
    if (!S) return;
    const post = ctx.post;
    ensureArt(post);
    // tuned values into the shared uniforms (every frame, cheap)
    U.uFogRange.value.set(tune.fogStart, Math.max(tune.fogEnd, tune.fogStart + 1), tune.fogHeightFalloff, S.fogAmount);
    U.uStyl.value.x = tune.rimStrength; U.uStyl.value.y = tune.shadowTintStrength;
    waterMat.uniforms.uUltraW.value.z = tune.waterFoamWidth;
    renderer.toneMappingExposure = S.exposure ?? renderer.toneMappingExposure;
    if (post && post.bloom) {
      const b = post.bloom, hp = b.highPassUniforms;
      if (!savedBloom) savedBloom = { b, strength: b.strength, radius: b.radius, thr: hp && hp.luminosityThreshold ? hp.luminosityThreshold.value : b.threshold };
      b.strength = tune.bloomIntensity; b.radius = S.bloom.radius;
      if (hp && hp.luminosityThreshold) hp.luminosityThreshold.value = S.bloom.threshold; else b.threshold = S.bloom.threshold;
    }
    if (art) {
      const u = art.uniforms;
      u.uShadow.value.set(S.shadow); u.uKey.value.set(S.key);
      u.uSplit.value.x = S.split; u.uSplit.value.y = S.split * 0.6;
      u.uGrain.value.set(tune.grainIntensity, (frame = (frame + 1) % 997));
      const dp = waterMat.uniforms.uDepthP.value;   // ultra.js's depth pre-pass (on while a map is up)
      u.uDepthP.value.copy(dp); u.tDepth.value = ux ? ux.depthTexture : null;
      if (ux) { const ds = ux.depthSize; u.uTexel.value.set(1 / Math.max(1, ds.w), 1 / Math.max(1, ds.h)); }
      u.uEdge.value.set(tune.edgeOpacity, tune.edgeOn && u.tDepth.value ? 1 : 0);
      art.enabled = true;
    }
    updateSpray(dt, camera, ctx);
  }

  // a few drops thrown up and out from each bow, scaled by boat speed
  function updateSpray(dt, camera, ctx) {
    const v = U.uBoatVel.value, spd = v.length(), hs = ux ? ux.hulls : [];
    spray.visible = true;
    _d.copy(v).setY(0); if (spd > 0.01) _d.multiplyScalar(1 / spd);
    spAcc += dt * Math.max(0, spd - 2.5) * 9;   // ~9 drops / s per m/s over 2.5 m/s, per bow
    while (spAcc >= 1 && hs.length) {
      spAcc -= 1;
      for (const h of hs) {
        if (!h.hull) continue;
        _p.copy(h.center).applyMatrix4(h.hull.matrixWorld).addScaledVector(_d, 2.0);   // ~2 m ahead of mid-hull: the bow
        const i = spNext, k = i * 3; spNext = (spNext + 1) % SP_N;
        const side = (Math.random() - 0.5) * 2, up = 1.2 + Math.random() * 1.8;
        spPos[k] = _p.x; spPos[k + 1] = (typeof ctx.waterHeightAt === 'function' ? ctx.waterHeightAt(_p.x, _p.z) : 0) + 0.1; spPos[k + 2] = _p.z;
        spVel[k] = v.x * 0.55 - _d.z * side * 1.4; spVel[k + 1] = up; spVel[k + 2] = v.z * 0.55 + _d.x * side * 1.4;
        spLife[i] = 0;
      }
    }
    if (spAcc > 1) spAcc = 0;   // no hulls yet
    for (let i = 0; i < SP_N; i++) {
      if (spLife[i] >= 1) continue;
      const k = i * 3;
      spLife[i] = Math.min(1, spLife[i] + dt / 0.75);
      spVel[k + 1] -= 9.8 * dt;
      spPos[k] += spVel[k] * dt; spPos[k + 1] += spVel[k + 1] * dt; spPos[k + 2] += spVel[k + 2] * dt;
    }
    spGeo.attributes.position.needsUpdate = true; spGeo.attributes.aLife.needsUpdate = true;
    const h = renderer.getDrawingBufferSize(_v).y || 800;
    spMat.uniforms.uPixel.value = h * 0.5 / Math.tan(((camera && camera.fov) || 50) * Math.PI / 360);
  }

  // map out: art pass out of the composer, bloom back
  function clear() {
    S = null; def = null; spray.visible = false; spLife.fill(1);
    if (art && comp) { try { comp.removePass(art); } catch (e) { /* composer gone */ } art.dispose(); }
    art = null; comp = null;
    if (savedBloom) { const { b } = savedBloom, hp = b.highPassUniforms; b.strength = savedBloom.strength; b.radius = savedBloom.radius;
      if (hp && hp.luminosityThreshold) hp.luminosityThreshold.value = savedBloom.thr; else b.threshold = savedBloom.thr; savedBloom = null; }
  }

  // ---- lil-gui "Stylized Mode" folder ----
  let gui = null;
  const loc = typeof location !== 'undefined' ? location : null;
  if (loc && !/[?&]gui=0\b/.test(loc.search)) {
    import('three/addons/libs/lil-gui.module.min.js').then(({ GUI }) => {
      gui = new GUI({ title: 'Stylized Mode' });
      const ctl = { style: 'stylized' };
      gui.add(ctl, 'style', ['default', 'stylized']).name('visual style (reloads)').onChange((v) => setStyle(v));
      gui.add(tune, 'fogStart', 0, 1000, 1); gui.add(tune, 'fogEnd', 200, 20000, 10); gui.add(tune, 'fogHeightFalloff', 0, 0.1, 0.0005);
      gui.add(tune, 'rimStrength', 0, 1.5, 0.01); gui.add(tune, 'shadowTintStrength', 0, 1, 0.01); gui.add(tune, 'waterFoamWidth', 0, 5, 0.05);
      gui.add(tune, 'grainIntensity', 0, 0.08, 0.001); gui.add(tune, 'bloomIntensity', 0, 1.5, 0.01);
      gui.add(tune, 'edgeOpacity', 0, 0.5, 0.01); gui.add(tune, 'edgeOn').name('edge pass');
      gui.close();
    }).catch((e) => console.warn('[fantasy stylized] lil-gui unavailable', e));
  }

  function dispose() {
    clear();
    root.remove(spray); spGeo.dispose(); spMat.dispose();
    if (gui) { gui.destroy(); gui = null; }
  }

  return { setPalette, update, clear, dispose, tune, get artPass() { return art; } };
}

// switch the visual style: stored, put in the address, applied by a reload (materials bake their defines in)
export function setStyle(v) {
  const style = v === 'stylized' ? 'stylized' : 'default';
  try { if (style === 'default') localStorage.removeItem(STYLE_KEY); else localStorage.setItem(STYLE_KEY, style); } catch (e) { /* storage blocked */ }
  if (typeof location === 'undefined') return;
  const u = new URL(location.href);
  if (style === 'default') u.searchParams.delete('style'); else u.searchParams.set('style', style);
  location.href = u.toString();
}
