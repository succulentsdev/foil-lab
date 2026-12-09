// firewatchAtmosphere.js — PROTOTYPE "Firewatch" world pass. Wires palette.js (presets + timeOfDay), sky.js, fog.js and
// post.js's grade pass into the scene; owns the lights rig, matte/shadow-tint material unification, foliage + terrain
// flat shading and the water hookup. Physics / foils / wake untouched. No colour literals here: see palette.js.
//
// app.js:  import { installFirewatch } from './firewatchAtmosphere.js';   (static import: patches chunks before compile)
//          const fw = installFirewatch({ renderer, scene, env, FAR_LAYER, exclude: boat.group });
//          per frame, after atm.update(): fw.update({ camera, atm, terrain, post });
// ?fw=0 disables the pass. ?tod=0..3 picks the start time of day. ?gui=0 hides the lil-gui panel.

import * as THREE from 'three';
import { P, PU, PALETTE_GLSL, PRESETS, PRESET_ORDER, setTimeOfDay, setCpuGrade } from './palette.js';
import { FOG_GLSL, installFogChunks, attachFog } from './fog.js';
import { makeSky } from './sky.js';
import { makeClouds } from './clouds.js';

const GRADE_SUN = typeof location !== 'undefined' && /[?&]gradesun=1\b/.test(location.search);   // perf audit: grade sun halo (untuned) opt-in
const SHAFTS_ON = typeof location !== 'undefined' && /[?&]shafts=1\b/.test(location.search);   // ShaftsPass off until restyled (?shafts=1 to test)
const ON = typeof location === 'undefined' || !/[?&]fw=0\b/.test(location.search);
export const FW_ON = ON;   // perf audit: app.js picks the Firewatch-lite water on phones only when the pass is on
if (ON) installFogChunks();

// ---- water toggle: 'firewatch' (palette-flattened water) or 'classic' (the DW Beer-Lambert body).
// Default classic; ?water=firewatch starts firewatch. One uniform, no recompile: flattenWater gates its
// palette flatten + foam tint on uFwWater, and on uDay so the night DW optics are never flattened.
let waterMode = (typeof location !== 'undefined' && /[?&]water=firewatch\b/.test(location.search)) ? 'firewatch' : 'classic';
function applyWaterMode() { PU.uFwWater.value = waterMode === 'firewatch' ? 1 : 0; }

// ---- matte material unification + shadow tint (built-in lit materials) ----
function unifyMaterial(mat) {
  if (!mat || mat.userData.fw || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial)) return;
  mat.userData.fw = true;
  if ('roughness' in mat) { mat.roughness = 1; mat.metalness = 0; }
  if ('clearcoat' in mat) mat.clearcoat = 0;
  if ('specularIntensity' in mat) mat.specularIntensity = 0;
  if (mat.isMeshPhongMaterial) { mat.shininess = 0; mat.specular && mat.specular.setScalar(0); }
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    attachFog(sh, true);
    // shadowed areas only see indirect light: re-hue it toward the palette shadow tint (energy kept) -> blue/plum, never black
    if (sh.fragmentShader.includes('#include <lights_fragment_end>')) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  { vec3 ind = reflectedLight.indirectDiffuse; float li = dot(ind, vec3(0.3333));
    vec3 tn = uP_shadowTint / max(dot(uP_shadowTint, vec3(0.3333)), 1e-3);
    reflectedLight.indirectDiffuse = mix(ind, li * tn, uP_shadowTintAmt); }`);
      sh.fragmentShader = sh.fragmentShader.replace('#define FW_FOG\n', '#define FW_FOG\n' + PU_DECL);
    }
  };
  mat.customProgramCacheKey = ((k) => function () { return (k ? k.call(this) : '') + '|fw2'; })(mat.customProgramCacheKey);
  mat.needsUpdate = true;
}
// fog_pars_fragment carries the palette uniforms only when USE_FOG; materials with fog:false need them declared
const PU_DECL = '#if !(defined(USE_FOG) && defined(FW_FOG))\n' + FOG_GLSL + '#endif\n';

// ---- terrain.js ground / tree materials (fog:false, own haze): flat palette + wrap light + shared fog ----
function flattenTerrain(mat, kind) {
  if (mat.userData.fw) return;
  mat.userData.fw = true;
  mat.roughness = 1; mat.metalness = 0; mat.envMapIntensity = 0;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    const fs = sh.fragmentShader;
    if (!fs.includes('vTerWorld') || !fs.includes('#include <premultiplied_alpha_fragment>')) return;
    attachFog(sh);
    let pal = '';
    if (kind === 'tree') pal = `
    // height ramp: cool dark base -> warm light tips; half-Lambert wrap so the back side never dies
    float tH = ${fs.includes('vTreeLoc') ? 'clamp(vTreeLoc.y, 0.0, 1.0)' : '0.6'};
    float wrap = ndl * 0.5 + 0.5;
    vec3 pal = mix(uP_treeBase, uP_treeMid, smoothstep(0.05, 0.6, tH));
    pal = mix(pal, uP_treeTip, smoothstep(0.55, 1.0, tH) * 0.8);
    pal *= mix(0.55, 1.05, smoothstep(0.25, 0.9, wrap));
    pal = mix(pal, mix(pal, uP_shadowTint, 0.25), 1.0 - smoothstep(0.3, 0.6, wrap));
    // warm rim toward the sun on the crowns
    vec3 vd = normalize(cameraPosition - vTerWorld);
    float rim = pow(1.0 - max(dot(fwN, vd), 0.0), 3.0) * max(dot(-vd, uFwSunDir), 0.0);
    pal += uP_treeRim * rim * smoothstep(0.3, 0.9, tH) * 0.5;
    c = mix(c, pal, uP_treeFlat);`;
    else if (kind === 'ground') pal = `
    float lum = dot(fwAlb, vec3(0.2126, 0.7152, 0.0722));
    float sand = smoothstep(0.08, 0.18, lum) * smoothstep(0.0, 0.04, fwAlb.r - fwAlb.b) * (1.0 - smoothstep(6.0, 15.0, vTerWorld.y));
    float cliff = smoothstep(0.42, 0.7, vTerSlope);
    float grass = smoothstep(0.0, 0.03, fwAlb.g - max(fwAlb.r, fwAlb.b)) * (1.0 - smoothstep(250.0, 600.0, vTerWorld.y));
    vec3 pal = mix(uP_ground, uP_grass, grass);
    pal = mix(pal, uP_cliff, cliff);
    pal = mix(pal, uP_beach, sand * (1.0 - cliff));
    pal *= mix(0.62, 1.0, lit);
    pal = mix(pal, pal * uP_shadowTint * 3.0, (1.0 - lit) * uP_shadowTintAmt * 0.35);
    c = mix(c, pal, uP_groundFlat);`;
    sh.fragmentShader = 'vec3 fwAlb;\n' + FOG_GLSL + fs
      .replace('#include <lights_fragment_begin>', 'fwAlb = diffuseColor.rgb;\n#include <lights_fragment_begin>')
      .replace('#include <premultiplied_alpha_fragment>', `{
    vec3 c = gl_FragColor.rgb;
    vec3 fwN = normalize(cross(dFdx(vTerWorld), dFdy(vTerWorld)));
    if (dot(fwN, cameraPosition - vTerWorld) < 0.0) fwN = -fwN;
    float ndl = dot(fwN, uFwSunDir);
    float lit = smoothstep(-0.02, 0.12, ndl);
    ${pal}
    gl_FragColor.rgb = fwFog(c, vTerWorld);
  }
  #include <premultiplied_alpha_fragment>`);
  };
  mat.customProgramCacheKey = ((k) => function () { return (k ? k.call(this) : '') + '|fwFlat2'; })(mat.customProgramCacheKey);
  mat.needsUpdate = true;
}

// ---- water: keep env.js's shader; flatten toward the palette body colours and run the shared fog ----
function flattenWater(mat) {
  if (!mat || mat.userData.fw) return;
  mat.userData.fw = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    if (!sh.fragmentShader.includes('varying vec3 vWorld;')) return;
    attachFog(sh);
    // shore foam: tinted toward the palette horizon, ~70 % opacity (wake/crest foam unchanged)
    sh.fragmentShader = sh.fragmentShader.replace('col = mix(col, foamCol, foam);', `float fwSh = clamp(shoreFoam / max(foam, 1e-3), 0.0, 1.0);
    float fwW = uFwWater * uDay;   // firewatch water only, day only: classic and night keep the DW foam
    foamCol = mix(foamCol, mix(foamCol, uP_skyHorizon * max(foamCol.r, max(foamCol.g, foamCol.b)), 0.45), fwSh * fwW);
    col = mix(col, foamCol, foam * mix(1.0, 0.7, fwSh * fwW));`);
    sh.fragmentShader = FOG_GLSL + 'uniform float uFwWater;\n' + sh.fragmentShader.replace(/\}\s*$/, `
  if (cameraPosition.y > vWorld.y - 0.05 && uFwWater > 0.5 && uDay > 0.5) {
    float fwA = max(gl_FragColor.a, 1e-3);
    vec3 c = gl_FragColor.rgb / fwA;
    float d = length(vWorld - cameraPosition);
    vec3 base = mix(uP_waterNear, uP_waterFar, smoothstep(15.0, 600.0, d));
    // sky horizon in the far water + a warm sun path
    base = mix(base, uP_skyHorizon * 0.8, smoothstep(300.0, 2500.0, d) * 0.4);
    vec3 vd = normalize(vWorld - cameraPosition);
    float sp = pow(max(dot(normalize(vec3(vd.x, 0.0, vd.z)), normalize(vec3(uFwSunDir.x, 0.0, uFwSunDir.z))), 0.0), 40.0);
    base += uP_sunGlow * sp * 0.25 * (1.0 - smoothstep(0.1, 0.5, uFwSunDir.y));
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 flatC = mix(base * (1.0 + (l - 0.3) * 0.3), c, smoothstep(0.7, 0.95, l));
    c = mix(c, flatC, uP_waterFlat);
    gl_FragColor.rgb = fwFog(c, vWorld) * fwA;
  }
}
`);
  };
  mat.customProgramCacheKey = ((k) => function () { return (k ? k.call(this) : '') + '|fwWater2'; })(mat.customProgramCacheKey);
  mat.needsUpdate = true;
}

// ---- lil-gui: timeOfDay slider, per-preset colour/number editing, JSON dump ----
async function makeGUI() {
  // palette editor: on localhost, or ?gui=1 / ?dev anywhere (kept off the hosted page and phones); ?gui=0 hides it
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  const devHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(location.host);
  if (/[?&]gui=0\b/.test(location.search) || !(devHost || /[?&](gui=1|dev)\b/.test(location.search))) return null;
  const { GUI } = await import('three/addons/libs/lil-gui.module.min.js');
  const gui = new GUI({ title: 'Firewatch palette' });
  gui.domElement.style.top = '44px';
  const st = { timeOfDay: P.timeOfDay, edit: 'morning', dump: () => console.log(JSON.stringify(PRESETS, null, 2)) };
  gui.add(st, 'timeOfDay', 0, PRESET_ORDER.length - 1, 0.01).name('time of day (0 morn · 3 dusk)').onChange((v) => setTimeOfDay(v));
  for (const [i, k] of PRESET_ORDER.entries()) gui.add({ [k]: () => { st.timeOfDay = i; setTimeOfDay(i); gui.controllersRecursive().forEach((c) => c.updateDisplay()); } }, k);
  let folder = null;
  const build = () => {
    if (folder) folder.destroy();
    folder = gui.addFolder('edit preset: ' + st.edit); folder.close();
    const pr = PRESETS[st.edit];
    const re = () => setTimeOfDay(st.timeOfDay);
    for (const k of Object.keys(pr.c)) folder.addColor(pr.c, k).onChange(re);
    for (const k of Object.keys(pr.n)) folder.add(pr.n, k).onChange(re);
    folder.add(pr, 'lut').name('lut (.cube url)').onFinishChange(re);
  };
  gui.add(st, 'edit', PRESET_ORDER).onChange(build);
  gui.add(st, 'dump').name('log presets JSON');
  build();
  return gui;
}

// mobile (perf audit): no composer on phones, so the grade runs on the palette colours (palette.js setCpuGrade),
// the vignette is a CSS overlay, and by day the PMREM sky map is left off scene.environment (the matte Firewatch
// materials barely show it, and Standard samples it per pixel even at envMapIntensity 0); the hemisphere fill is
// raised by MOBILE_HEMI_BOOST to make up the lost sky fill.
const MOBILE_HEMI_BOOST = 1.35;
export function installFirewatch({ renderer, scene, env, FAR_LAYER = 1, exclude = null, mobile = false } = {}) {
  if (!ON) return { update() {}, enabled: false };
  if (mobile) setCpuGrade(true);
  let vignetteEl = null;
  if (mobile && typeof document !== 'undefined' && renderer && renderer.domElement && renderer.domElement.parentNode) {
    vignetteEl = document.createElement('div');
    vignetteEl.className = 'fw-vignette';
    vignetteEl.setAttribute('aria-hidden', 'true');
    // fixed over the viewport (the sim fills it), above the canvas and below #ui (z-index 10) and the panels
    vignetteEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;'
      + 'background:radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,1) 100%);opacity:0';
    renderer.domElement.insertAdjacentElement('afterend', vignetteEl);
  }
  // toggle stays visible so lab mode can be switched off
  const sky = makeSky();
  sky.layers.set(FAR_LAYER);
  scene.add(sky);
  const clouds = makeClouds({ lite: mobile });
  clouds.group.traverse((o) => o.layers.set(FAR_LAYER));
  scene.add(clouds.group);
  makeGUI().catch((e) => console.warn('fw: gui unavailable', e));

  const excluded = new Set();
  if (exclude) exclude.traverse((o) => excluded.add(o));
  let shaftsPass = null, gradePass = null, gradeTried = false, lutPass = null, lutUrl = '', comp = null;
  const tmpV = new THREE.Vector3();

  function patchObject(root) {
    if (!root || !root.traverse) return;
    root.traverse((o) => {
      if (!o.isMesh || excluded.has(o) || o === sky || o.name === 'fw.cloud') return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (!m) continue;
        if (m.name === 'env_water' || m.name === 'env_far_water') { flattenWater(m); continue; }
        if (/water/i.test(o.name) || /water/i.test(m.name || '')) continue;
        const key = m.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey ? String(m.customProgramCacheKey()) : '';
        const t = /^cda-terrain-(\w+)/.exec(key);
        if (t) flattenTerrain(m, t[1]); else unifyMaterial(m);
      }
    });
  }
  patchObject(scene);

  function syncLUT() {
    if (!comp || P.lut === lutUrl) return;
    lutUrl = P.lut;
    if (lutPass) { comp.removePass(lutPass); lutPass = null; }
    if (!lutUrl) return;
    const want = lutUrl;
    import('./post.js').then((m) => m.loadLUTPass(want)).then((p) => {
      if (!p || want !== lutUrl) return;
      lutPass = p; comp.insertPass(p, Math.max(1, comp.passes.length - 1));
    });
  }

  function update({ camera, atm, terrain, post, mode = 'day' } = {}) {
    const day = mode === 'day';
    sky.visible = day;
    clouds.update(performance.now() * 0.001, day);
    if (vignetteEl) vignetteEl.style.opacity = day ? String(Math.min(1, (P.n.vignette || 0) * 1.6)) : '0';
    if (!day) return;
    if (mobile && scene.environment) scene.environment = null;   // see MOBILE_HEMI_BOOST (env.js re-bakes into it)
    if (renderer.toneMapping !== THREE.ACESFilmicToneMapping) renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = P.n.exposure;
    if (atm) {
      if (atm.sky && atm.sky !== sky) atm.sky.visible = false;
      if (atm.rig) atm.rig.exposure = P.n.exposure;
      if (atm.sunDir && atm.sunDir.isVector3) atm.sunDir.copy(P.sunDir);
    }
    if (env && env.objects && env.objects.sky) env.objects.sky.visible = false;
    if (env && env.objects && env.objects.stars) env.objects.stars.visible = false;
    sky.position.copy(camera.position);

    // lights (re-asserted each frame: env/atm write their rig every frame)
    const L = env && env.lights;
    const sun = L && (L.moon || L.sun);
    if (sun) {
      sun.color.copy(P.c.sunColor); sun.intensity = P.n.sunIntensity;
      if (sun.target) sun.position.copy(sun.target.position).addScaledVector(P.sunDir, 40);
      if (env.moonDir && env.moonDir.isVector3) env.moonDir.copy(P.sunDir);
    }
    if (L && L.hemi) { L.hemi.color.copy(P.c.skyMid); L.hemi.groundColor.copy(P.c.bounce); L.hemi.intensity = P.n.hemiIntensity * (mobile ? MOBILE_HEMI_BOOST : 1); }

    // terrain runs its own haze (fog:false) under ours: hand it the far colour, nearly off
    if (terrain && typeof terrain.setFog === 'function' && !terrain.__fwFog) {
      terrain.__fwFog = true; try { terrain.setFog(P.c.fogFar.clone(), 1 / 9000); } catch (e) { /* optional */ }
    }

    const now = performance.now();

    // post: bloom + grade (+ LUT)
    if (post && post.bloom) {
      const b = post.bloom;
      b.strength = P.n.bloomStrength; b.radius = 0.8;
      if (b.highPassUniforms && b.highPassUniforms.luminosityThreshold) b.highPassUniforms.luminosityThreshold.value = P.n.bloomThreshold;
    }
    // volumetric godrays take the palette's shaft tint; strength follows shaftStrength (midday 0 keeps a faint floor)
    if (post && post.godraysOn && P.c.shaftColor) {
      const gain = 0.1 + 0.6 * P.n.shaftStrength;
      if (typeof post.updateGodraysTint === 'function') post.updateGodraysTint(P.c.shaftColor, gain);
      else if (typeof post.setGodraysParams === 'function') post.setGodraysParams({ color: P.c.shaftColor, addGain: gain });
    }
    comp = post && post.composer;
    if (comp && !gradeTried) {
      gradeTried = true;
      import('./post.js').then((m) => {
        gradePass = m.createGradePass(PU, PALETTE_GLSL);
        comp.insertPass(gradePass, Math.max(1, comp.passes.length - 1));   // before post.js's output pass
        if (SHAFTS_ON) try {   // stylized screen-space shafts just before the grade (replaces the grade's own luminance shafts)
          shaftsPass = new m.ShaftsPass({ scene, sky, PU, PALETTE_GLSL, farLayer: FAR_LAYER });
          shaftsPass.setSize(comp.renderTarget1.width, comp.renderTarget1.height);
          comp.insertPass(shaftsPass, comp.passes.indexOf(gradePass));
          gradePass.uniforms.uLegacyShafts.value = 0;
        } catch (e) { shaftsPass = null; console.warn('fw: shafts pass unavailable', e); }
      }).catch((e) => console.warn('fw: grade pass unavailable', e));
    }
    syncLUT();
    if (lutPass) lutPass.intensity = P.n.lutAmount;
    if (gradePass) {
      // perf audit fix: 1000 m lies past the near camera's 320 m far plane, so z > 1 and uSunOn was always 0 (the grade's
      // halo + legacy shafts never ran). 100 m projects correctly, but the effect was never tuned, so it stays off
      // unless ?gradesun=1 (the look is unchanged by default; the 40-tap shaft loop is now skipped while it is off).
      tmpV.copy(camera.position).addScaledVector(P.sunDir, GRADE_SUN ? 100 : 1000).project(camera);
      const vis = tmpV.z < 1 && Math.abs(tmpV.x) < 1.6 && Math.abs(tmpV.y) < 1.6;
      gradePass.uniforms.uSunUV.value.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5);
      gradePass.uniforms.uSunOn.value = vis ? 1 : 0;
      gradePass.uniforms.uAspect.value = camera.aspect || 1;
      gradePass.uniforms.uTime.value = now * 0.001;
      if (shaftsPass) {   // fades out as the sun leaves the frame; off behind the camera
        tmpV.copy(camera.position).addScaledVector(P.sunDir, 100).project(camera);   // own 100 m projection (inside far plane); grade keeps 1000
        const U = shaftsPass.uniforms, edge = Math.max(Math.abs(tmpV.x), Math.abs(tmpV.y));
        shaftsPass.camera = camera;
        U.uSunUV.value.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5);
        U.uSunOn.value = tmpV.z < 1 ? 1 - THREE.MathUtils.smoothstep(edge, 1.0, 1.6) : 0;
        U.uAspect.value = camera.aspect || 1; U.uTime.value = now * 0.001;
      }
    }
  }

  applyWaterMode();   // classic body by default; ?water=firewatch opts into palette water
  return { update, patchObject, P, setTimeOfDay, sky, clouds, enabled: true,
    setWater(mode) { if (mode === 'firewatch' || mode === 'classic') { waterMode = mode; applyWaterMode(); } },
    get water() { return waterMode; } };
}
