// shadows.js — the sun's shadows (owner: light helper, pass 5): two cascades of one sun on 'high', one on 'low'.
//
// export createShadowRig(renderer, sunLight, { quality, scene, exclude, mapSize, radius, lift, distance, wide }) -> {
//   update(boatPosition, sunDir, camera), beginPass('far'|'near'), endPass('far'|'near'), invalidate(),
//   enabled, mapSize, radius, texel /*m per boat-map texel*/, wide /*shoreline cascade or null*/, stats, dispose
// }
//
// ================================================ SHADOW POLICY (every owner follows this) ==========================
// Cascade A, "boat map" (both qualities): env.js's sun/moon DirectionalLight (env.lights.moon). 2048² high / 1024² low,
//   an orthographic box of ±5.2 m round the rig (≈5 mm texels high), depth bias 12 mm, rendered every frame in the
//   NEAR pass. Casters: the boat only (boat.js meshes: layer 0, never layer 1). Every world caster (anything with
//   castShadow and layer 1 enabled) is switched out of this map for that render, so a noCull terrain grid or a tree
//   tile next to the boat never costs a draw here.
// Cascade B, "shoreline map" ('high' only): a second, black DirectionalLight 'shadows.shoreLight' (intensity 0: it
//   lights nothing, it only owns a shadow map). 2048², a light-space box fitted to a 300 m × 300 m patch of ground
//   (≈0.15 m texels) round the boat, pushed ~70 m ahead along the view, texel-snapped. Rendered in the FAR pass
//   (farCam, layer 1), so its casters are exactly the layer-1 objects with castShadow: terrain, trees, landmarks —
//   never the boat. It is static between re-renders: it re-renders only when its snapped box moves > 15 m, the sun
//   moves, the scenery slides (app.js calls invalidate()), or after 3 s (tree LOD swaps). Amortised it costs one
//   world shadow pass every ~2 s of sailing; while the Manual-mode scenery slide is active it re-renders each frame.
// Both maps darken the SAME sun: a global patch of three's <lights_fragment_begin> (below) multiplies the first two
//   directional shadows into the shadow of both of the first two directional lights (the black one stays black), and
//   fades each map to "lit" over the outer 6 % of its box, so the shoreline shadows end softly ~150 m out.
// 'low' (phones): cascade A only, 1024². World objects: castShadow = false and receiveShadow = false on 'low'
//   (no world map exists there, so casting would buy nothing and receiving would only add a shadow lookup).
//   Grounding on 'low' comes from the beach helper's contact shadows/AO and the trees' baked vertical gradient.
//
// Flags each owner sets in its own code ('high'; on 'low' everything below is false except the boat):
//   terrain grids      'near': castShadow + receiveShadow.  'mid' and 'far': neither (noCull and big; the box's far
//                      corner is ~265 m out, inside the near pass, so they never show its shadows).  Keep the default material.shadowSide
//                      (BackSide for FrontSide materials): lit slopes then write no depth and cannot self-shadow.
//   trees              near/mid instanced tiles (within ~400 m of the sailing corridor): castShadow + receiveShadow;
//                      frustum culling against the box drops the rest, so a tile's bounding sphere must be tight.
//                      Far-ridge forest layer: neither.
//   landmarks          resort, Hagadone HQ, Sunspot shack, bridge, boardwalk, docks, beached boats/kayaks:
//                      castShadow + receiveShadow. Flat ground overlays (beach/berm/sand decals, contact-shadow
//                      quads): receiveShadow only, never castShadow. Transparent glass: castShadow false.
//   every world caster must have layer 1 enabled (app.js's onBothLayers already does this for terrain/landmarks).
// What a receiver needs:
//   * a lit three material (Standard / Physical / Lambert / Phong, onBeforeCompile patches included) that keeps
//     `#include <lights_fragment_begin>` and `#include <shadowmap_pars_fragment>` / `<shadowmap_vertex>` (or replaces
//     them with code that loops over every directional shadow, as boat.js's sail patch does), and receiveShadow = true;
//   * vertex displacement (wind sway, curvature that moves vertices sideways) must be repeated in a customDepthMaterial,
//     or the shadow will not follow; alpha cut-outs via material.map/alphaMap + alphaTest are honoured by three's own
//     depth material; procedural (shader) alpha needs a customDepthMaterial with the same discard;
//   * a custom ShaderMaterial (water) samples maps itself: the boat map is env.lights.moon.shadow (as now); the
//     shoreline map is rig.wide.map / rig.wide.matrix / rig.wide.bias / rig.wide.normalBias (null until rendered),
//     with the same 6 % edge fade (rig.wide.fade).
// =====================================================================================================================
//
// Call order each frame (app.js): env.update() (aims the light at the boat) -> rig.update(boat, sunDir, camera) ->
// drawScene: beginPass('far'); render far; endPass('far'); clearDepth; beginPass('near'); render near; endPass('near').
// env.prepass() turns renderer.shadowMap.autoUpdate off and asks for one update a frame; beginPass('far') returns
// whether the far render must open that gate (shoreline map dirty). Per-light shadow.autoUpdate is false on both
// lights; the rig sets shadow.needsUpdate per pass.
import * as THREE from 'three';
import { LOOK } from './look.js';

const FAR_LAYER = 1;

const DEF = {
  radius: 5.2,      // m: bounding sphere of the boat (hulls 4.3 × 2.3 m, mast head 7.6 m) incl. heel + rake
  lift: 3.0,        // m: sphere centre above the boat origin (about mid-rig)
  distance: 40,     // m: light distance from the sphere centre (only its direction matters for a sun)
  depthPad: 1.5,    // m: extra depth range in front of / behind the sphere
  biasM: LOOK.shadow.biasM,   // m: depth bias in world metres (look pass 02: LOOK.shadow; converted to three's normalised bias)
};

// shoreline cascade ('high')
export const WIDE_DEFAULTS = {
  mapSize: 2048,
  half: 150,        // m: half the side of the square ground patch the box covers (texel = 2·half / mapSize)
  ahead: 70,        // m: box centre pushed ahead of the boat along the camera's horizontal view direction
  step: 15,         // m: re-render when the snapped box centre moved more than this
  maxAge: 3.0,      // s: …or after this long (tree tiles swap LOD, docked boats bob)
  minSinEl: 0.25,   // light-space height of the box = 2·half·max(sin(elevation), this)
  distance: 700,    // m: light distance from the box centre along the sun direction
  depthFront: 650,  // m: depth range toward the sun (casters up to ~350 m above the receivers at 35°)
  depthBack: 300,   // m: depth range away from the sun (receivers down-slope / behind the centre)
  biasM: 0.05,      // m: depth bias in world metres
  normalBias: 0.25, // m: ≈1.7 texels; receivers offset along their normal (no acne on lit planes up to ~75°)
  fade: 0.06,       // fraction of the box over which the shadow fades to lit at its edge (same in the shader)
};

// ---------------------------------------------------------------------------------------------- shader patch
// three r160 <lights_fragment_begin>, directional block: replaced so the first two directional shadow maps (the two
// cascades of the one sun) both attenuate the first two directional lights; lights with a black colour are skipped.
const DIR_BLOCK_FROM = /* glsl */`
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif

		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
`;
const DIR_BLOCK_TO = /* glsl */`
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1 && ( UNROLLED_LOOP_INDEX < 2 )
		directLight.color *= directLight.visible ? dirShadowPair : 1.0;
		#elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif

		if ( any( greaterThan( directLight.color, vec3( 0.0 ) ) ) ) RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
`;
const PAIR_HEAD_FROM = /* glsl */`
	DirectionalLight directionalLight;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif
`;
const PAIR_HEAD_TO = PAIR_HEAD_FROM + /* glsl */`
	// shadows.js: shadow of the sun = boat-map shadow × shoreline-map shadow, each faded out at its box edge
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
	float dirShadowPair = 1.0;
	if ( receiveShadow ) {
		vec2 spEdge0 = vDirectionalShadowCoord[ 0 ].xy / vDirectionalShadowCoord[ 0 ].w;
		vec2 spEdge1 = vDirectionalShadowCoord[ 1 ].xy / vDirectionalShadowCoord[ 1 ].w;
		spEdge0 = min( spEdge0, 1.0 - spEdge0 );
		spEdge1 = min( spEdge1, 1.0 - spEdge1 );
		float spSh0 = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
		float spSh1 = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
		dirShadowPair = mix( 1.0, spSh0, smoothstep( 0.0, ${WIDE_DEFAULTS.fade.toFixed(3)}, min( spEdge0.x, spEdge0.y ) ) )
			* mix( 1.0, spSh1, smoothstep( 0.0, ${WIDE_DEFAULTS.fade.toFixed(3)}, min( spEdge1.x, spEdge1.y ) ) );
	}
	#endif
`;
let pairState = null;   // 'patched' | 'unsupported'
/** installs the two-cascade patch into THREE.ShaderChunk.lights_fragment_begin (idempotent); true when active */
export function installShadowPairChunk() {
  if (pairState) return pairState === 'patched';
  const src = THREE.ShaderChunk.lights_fragment_begin;
  // whitespace-tolerant match (three's build strips blank lines and indentation differs between builds)
  const loose = (t) => new RegExp(t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'));
  const dirAt = src ? src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )') : -1;
  const reHead = loose(PAIR_HEAD_FROM), reBlock = loose(DIR_BLOCK_FROM);
  const tail = dirAt < 0 ? '' : src.slice(dirAt);
  if (dirAt < 0 || !reHead.test(tail) || !reBlock.test(tail)) {
    pairState = 'unsupported';
    if (typeof console !== 'undefined') console.warn('shadows: unknown three.js lights chunk, shoreline cascade off');
    return false;
  }
  THREE.ShaderChunk.lights_fragment_begin = src.slice(0, dirAt)
    + tail.replace(reHead, () => PAIR_HEAD_TO).replace(reBlock, () => DIR_BLOCK_TO);
  pairState = 'patched';
  return true;
}
installShadowPairChunk();   // at import: before the shoreline light exists, every program built with two maps has it

// ---------------------------------------------------------------------------------------------- rig
export function createShadowRig(renderer, sunLight, opts = {}) {
  const o = { ...DEF, ...opts };
  const low = opts.quality === 'low';
  // pass 4 ("RTX on"): the boat map goes to 4096² on 'high' where the GPU allows (≈2.5 mm texels over the ±5.2 m box),
  // so the mast, sails, rigging and crew cast razor-sharp shadows on the trampoline, hulls and the water
  const maxTex = renderer && renderer.capabilities && renderer.capabilities.maxTextureSize || 4096;
  // look pass 02: capped at LOOK.shadow.mapHigh (2048) / mapLow (1024): soft shadows need no 4096² map
  const mapSize = Number.isFinite(opts.mapSize) ? opts.mapSize : Math.min(low ? LOOK.shadow.mapLow : LOOK.shadow.mapHigh, maxTex);
  const sh = sunLight && sunLight.shadow;
  if (!sh || !sh.camera || !sh.camera.isOrthographicCamera) {
    return { enabled: false, mapSize: 0, radius: o.radius, texel: NaN, wide: null, stats: {}, update() {}, beginPass() { return false; }, endPass() {}, invalidate() {}, dispose() {} };
  }

  sunLight.castShadow = true;
  if (sh.mapSize.x !== mapSize || sh.mapSize.y !== mapSize) {
    sh.mapSize.set(mapSize, mapSize);
    if (sh.map) { sh.map.dispose(); sh.map = null; }   // three reallocates it at the new size
  }
  if (renderer && renderer.shadowMap) {
    renderer.shadowMap.enabled = true;
    if (renderer.shadowMap.type == null || renderer.shadowMap.type === THREE.BasicShadowMap) renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  // ---- cascade A: the boat map (unchanged from pass 4) ----
  const cam = sh.camera;
  const R = o.radius;
  const range = 2 * (R + o.depthPad);
  cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R;
  cam.near = Math.max(0.1, o.distance - R - o.depthPad);
  cam.far = o.distance + R + o.depthPad;
  cam.updateProjectionMatrix();
  sh.bias = -o.biasM / range;
  sh.normalBias = LOOK.shadow.normalBias;
  const tightAuto = sh.autoUpdate;
  sh.autoUpdate = false;     // the rig asks for it once a frame, in the near pass
  sh.needsUpdate = true;

  const centre = new THREE.Vector3();
  const dir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const target = sunLight.target;
  const stats = { frames: 0, tightRenders: 0, wideRenders: 0, worldCasters: 0 };

  // ---- cascade B: the shoreline map ('high') ----
  const LW = LOOK.shadow.world || {};   // look 33: ±180 m, 4096² where the GPU allows, three's normalised bias
  const W = { ...WIDE_DEFAULTS, ...(LW.half ? { half: LW.half } : {}), ...(LW.mapSize ? { mapSize: Math.min(LW.mapSize, maxTex) } : {}),
    ...(Number.isFinite(LW.normalBias) ? { normalBias: LW.normalBias } : {}), ...(opts.wide || {}) };
  const wantWide = !low && opts.wide !== false && opts.cascades !== 1 && installShadowPairChunk();
  let wl = null;
  const wide = wantWide ? {
    get light() { return wl; },
    mapSize: W.mapSize, half: W.half, texel: (2 * W.half) / W.mapSize, fade: W.fade,
    get map() { return wl && wl.shadow.map ? wl.shadow.map.texture : null; },
    get matrix() { return wl ? wl.shadow.matrix : null; },
    get bias() { return wl ? wl.shadow.bias : 0; },
    get normalBias() { return wl ? wl.shadow.normalBias : 0; },
    centre: new THREE.Vector3(), dirty: true, age: Infinity,
  } : null;
  if (wide) {
    wl = new THREE.DirectionalLight(0x000000, 0);
    wl.name = 'shadows.shoreLight';
    wl.castShadow = true;
    wl.shadow.mapSize.set(W.mapSize, W.mapSize);
    wl.shadow.autoUpdate = false;
    wl.shadow.needsUpdate = false;
    const wc = wl.shadow.camera;
    wc.near = Math.max(1, W.distance - W.depthFront);
    wc.far = W.distance + W.depthBack;
    wl.shadow.bias = Number.isFinite(LW.bias) && !(opts.wide && opts.wide.biasM != null) ? LW.bias : -W.biasM / (wc.far - wc.near);
    wl.shadow.normalBias = W.normalBias;
    wl.layers.mask = sunLight.layers.mask;   // same passes as the sun: no light-count change between them
    wl.matrixAutoUpdate = true;
  }
  function attachWide() {
    if (!wl || wl.parent) return;
    const parent = opts.scene || sunLight.parent;
    if (!parent) return;
    parent.add(wl); parent.add(wl.target);
  }
  attachWide();

  // world casters (castShadow + layer 1, not under opts.exclude): switched out of the boat map
  const excl = [].concat(opts.exclude || []).filter(Boolean);
  let world = [], worldAt = -Infinity, worldOff = false, lastRootCount = -1;
  const isExcluded = (ob) => { for (let p = ob; p; p = p.parent) if (excl.includes(p)) return true; return false; };
  function collectWorld() {
    world = [];
    const root = opts.scene || sunLight.parent;
    if (!root || !root.traverse) return;
    root.traverse((ob) => {
      if ((ob.isMesh || ob.isLine || ob.isPoints) && ob.castShadow && ob.layers.isEnabled(FAR_LAYER) && !isExcluded(ob)) world.push(ob);
    });
    lastRootCount = root ? root.children.length : -1;
    stats.worldCasters = world.length;
  }

  // light-space frame of the shoreline box (three's shadow camera: lookAt with up = +y)
  const ax = new THREE.Vector3(), ay = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const lastDir = new THREE.Vector3(), P = new THREE.Vector3(), fwd = new THREE.Vector3();
  let lastT = null;
  const nowS = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  function fitWide(bx, bz, camera) {
    attachWide();
    if (!wl) return;
    const t = nowS();
    const dt = lastT == null ? 0 : Math.min(1, Math.max(0, t - lastT)); lastT = t;
    wide.age += dt;
    // sun basis
    ax.crossVectors(up, dir); if (ax.lengthSq() < 1e-8) ax.set(1, 0, 0); ax.normalize();
    ay.crossVectors(dir, ax).normalize();
    const sinEl = Math.max(W.minSinEl, Math.abs(dir.y));
    // ground point to cover: the boat, pushed ahead along the horizontal view direction
    P.set(bx, 0, bz);
    if (camera && camera.matrixWorld) {
      fwd.set(-camera.matrixWorld.elements[8], 0, -camera.matrixWorld.elements[10]);
      if (fwd.lengthSq() > 1e-6) P.addScaledVector(fwd.normalize(), W.ahead);
    }
    // texel-snapped centre in light space (x and y texels differ: the box is square on the ground)
    const hx = W.half, hy = W.half * sinEl;
    const tx = (2 * hx) / W.mapSize, ty = (2 * hy) / W.mapSize;
    const px = Math.round(P.dot(ax) / tx) * tx, py = Math.round(P.dot(ay) / ty) * ty, pz = P.dot(dir);
    P.set(0, 0, 0).addScaledVector(ax, px).addScaledVector(ay, py).addScaledVector(dir, pz);
    const sunMoved = lastDir.dot(dir) < 0.99999;
    if (wide.dirty || sunMoved || P.distanceTo(wide.centre) > W.step || wide.age > W.maxAge) {
      const wc = wl.shadow.camera;
      if (wc.right !== hx || wc.top !== hy) {
        wc.left = -hx; wc.right = hx; wc.top = hy; wc.bottom = -hy;
        wc.updateProjectionMatrix();
      }
      wide.centre.copy(P);
      wl.target.position.copy(P);
      wl.position.copy(P).addScaledVector(dir, W.distance);
      wl.target.updateMatrixWorld();
      wl.updateMatrixWorld();
      wl.layers.mask = sunLight.layers.mask;
      lastDir.copy(dir);
      wide.dirty = true;
      wide.age = 0;
      wide.texelX = tx; wide.texelY = ty;
    }
  }

  function update(boatPosition, sunDir, camera) {
    stats.frames++;
    if (sunDir && Number.isFinite(sunDir.x) && Number.isFinite(sunDir.y) && Number.isFinite(sunDir.z) && sunDir.lengthSq() > 1e-8) {
      dir.copy(sunDir).normalize();
    } else if (target) {
      // no direction given: keep whatever env aimed it along
      const d = sunLight.position.clone().sub(target.position);
      if (d.lengthSq() > 1e-8) dir.copy(d.normalize());
    }
    const bx = boatPosition && Number.isFinite(boatPosition.x) ? boatPosition.x : 0;
    const bz = boatPosition && Number.isFinite(boatPosition.z) ? boatPosition.z : 0;
    const by = boatPosition && Number.isFinite(boatPosition.y) ? Math.max(-0.5, Math.min(2, boatPosition.y)) : 0;
    centre.set(bx, by + o.lift, bz);   // the rig's middle, floating or flying (foil tips stay inside: −1 m)
    if (target) {
      target.position.copy(centre);
      target.updateMatrixWorld();
    }
    sunLight.position.copy(centre).addScaledVector(dir, o.distance);
    sunLight.updateMatrixWorld();
    if (wide) fitWide(bx, bz, camera);
    const root = opts.scene || sunLight.parent;
    const rootCount = root ? root.children.length : -1;
    if ((wide && wide.dirty) || stats.frames - worldAt > 120 || rootCount !== lastRootCount) { collectWorld(); worldAt = stats.frames; }
  }

  /** before a render: 'far' may refresh the shoreline map (returns true if it must), 'near' refreshes the boat map */
  function beginPass(pass) {
    if (pass === 'far') {
      sh.needsUpdate = false;
      const go = !!(wide && wl && wl.parent && wide.dirty);
      if (wl) wl.shadow.needsUpdate = go;
      return go;
    }
    sh.needsUpdate = true;
    if (wl) wl.shadow.needsUpdate = false;
    worldOff = world.length > 0;
    for (let i = 0; i < world.length; i++) world[i].castShadow = false;
    return true;
  }
  function endPass(pass) {
    if (pass === 'far') {
      // three clears shadow.needsUpdate once it has drawn the map; clear it here too (a renderer without GL)
      if (wide && wl && wl.parent && wide.dirty) { wl.shadow.needsUpdate = false; wide.dirty = false; stats.wideRenders++; }
      return;
    }
    if (sh.needsUpdate === false) stats.tightRenders++;
    sh.needsUpdate = false;
    if (worldOff) for (let i = 0; i < world.length; i++) world[i].castShadow = true;
    worldOff = false;
  }
  function invalidate() { if (wide) wide.dirty = true; worldAt = -Infinity; }

  function dispose() {
    if (worldOff) for (let i = 0; i < world.length; i++) world[i].castShadow = true;
    worldOff = false; world = [];
    sh.autoUpdate = tightAuto !== false;
    if (wl) {
      if (wl.parent) { wl.parent.remove(wl.target); wl.parent.remove(wl); }
      if (wl.shadow.map) { wl.shadow.map.dispose(); wl.shadow.map = null; }
      wl.dispose && wl.dispose();
      wl = null;
    }
  }

  return {
    enabled: true, mapSize, radius: R, texel: (2 * R) / mapSize,
    get wide() { return wl ? wide : null; },
    get shoreLight() { return wl; },
    stats,
    update, beginPass, endPass, invalidate, dispose,
  };
}
