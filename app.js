// Hobie 14 Turbo Foil Lab — app wiring: physics + demo + shoreline autopilot + three.js scene + UI.
//
// Core modules (physics, demo, boat, env, cameras, ui, waves) are imported statically. Everything that
// dresses the day scene is loaded in the background and is OPTIONAL: if a module is missing or throws,
// the app keeps running without it (each call is feature-checked):
//   atmosphere.js  createAtmosphere(renderer, opts)       Preetham sky, PMREM env, light rig, fog
//   terrain.js     createTerrain(scene, opts)             DEM shores, trees, shoreField, setBounds, setFog
//   landmarks.js   createLandmarks(scene, { heightAt, isWater, distanceToShore, quality })
//   course.js      createCourse(sim, { distanceToShore, isWater, points })   NIC → Resort → gybe → back
//   shadows.js     createShadowRig(renderer, sunLight, { quality, scene, exclude })   boat map + shoreline map (high); policy in its header
//   post.js        createPost(renderer, { quality })   bloom; render(drawScene) draws the two passes through it
//
// start(opts) returns a small handle (used by _app_smoke.mjs); in a browser it runs itself.
import * as THREE from 'three';
import { createSim, DEFAULTS, setBoatClass } from './physics.js';
import { createDemo, DEMO_START } from './demo.js';
import { createBoat } from './boat.js';
import { createEnvironment } from './env.js';
import { createCameraRig, FOLLOW } from './cameras.js';
import { createUI } from './ui.js?v=6';
import { resolveQuality, saveChoice } from './quality.js';
const QNAME = { auto: 'Auto', ultra: 'Ultra', high: 'High', mobile: 'Mobile' };
import { createWaves } from './waves.js';
import { KT, HULL, BOAT_CLASS_IDS } from './constants.js';
import { LOOK } from './look.js';
import { installFirewatch, FW_ON } from './firewatchAtmosphere.js';   // firewatch prototype
import { AREA, AREA_ID, IS_CDA } from './areas.js';   // ?lake= sailing area (CdA default)
import { applyPreset, setWaterLook } from './palette.js';
import { createPerfMeter, devFlags } from './devtools.js';
import { FANTASY_IDS, fantasyFromURL } from './src/maps/fantasy/index.js';   // fantasy maps: registry only (the maps load on first pick)

const R2D = 180 / Math.PI;
const CONTROL_KEYS = ['tws', 'twa', 'mainSheet', 'jibSheet', 'crewX', 'crewMode', 'rake'];
// water presets (UI Scene → Water): palette water body colours / flatten + wave height multiplier
const WATER_LOOKS = {
  lake: { amp: 1 },
  glass: { amp: 0.2, n: { waterFlat: 0.45 } },
  mirror: { amp: 0.04, n: { waterFlat: 0.25 } },
  alpine: { amp: 0.7, c: { waterNear: 0x2fa8b0, waterFar: 0x1a5f8c } },
  lagoon: { amp: 0.6, c: { waterNear: 0x22d0c4, waterFar: 0x0e86b8 } },
  emerald: { amp: 1, c: { waterNear: 0x1f9a6a, waterFar: 0x0e5a4a } },
  glacial: { amp: 0.8, c: { waterNear: 0x8ac8c4, waterFar: 0x5a9aa8 }, n: { waterFlat: 0.7 } },
  tannin: { amp: 0.8, c: { waterNear: 0x6a4a2a, waterFar: 0x2a1e14 } },
  ocean: { amp: 2.2, c: { waterNear: 0x1a4a8a, waterFar: 0x0a2050 } },
  rough: { amp: 3.0, c: { waterNear: 0x4a5a60, waterFar: 0x26343a }, n: { waterFlat: 0.45 } },
};
// default scene presets, chosen at random on load: Lake Garda has its own set; every other lake map uses
// the Columbia River Gorge set. style = Firewatch/Classic water body; sky/water are the Scene picker values.
const MAP_PRESETS = {
  garda: [
    { sky: 'autumn', water: 'mirror', style: 'firewatch' },
    { sky: 'tropical', water: 'lagoon', style: 'classic' },
    { sky: 'alpenglow', water: 'glass', style: 'classic' },
    { sky: 'dusk', water: 'lake', style: 'firewatch' },
  ],
  default: [
    { sky: 'autumn', water: 'lake', style: 'classic' },
    { sky: 'tropical', water: 'lagoon', style: 'classic' },
    { sky: 'midday', water: 'mirror', style: 'firewatch' },
    { sky: 'alpenglow', water: 'glass', style: 'classic' },
    { sky: 'golden', water: 'emerald', style: 'classic' },
    { sky: 'dusk', water: 'lake', style: 'firewatch' },
  ],
};
const HELM_KEYS = ['twa', 'mainSheet', 'jibSheet', 'crewMode'];   // the controls that take the helm off the autopilot
const isFn = (o, k) => !!o && typeof o[k] === 'function';

// Course phases -> the line under the helm toggle
const PHASE_TEXT = {
  'reach-east': 'Reaching east along the shore: NIC → City Park → Resort',
  'reach-west': 'Reaching west along the shore: Resort → City Park → NIC',
  gybe: 'Gybing: bear away, sails and trapeze cross, carve round',
  capsized: 'Capsized: righting the boat on the course',
  idle: '',
};
// course.gybeEnd says which end of the loop the gybe is at ('east' = off the Resort, 'west' = off NIC)
function phaseText(p, c) {
  if (typeof p !== 'string' || !p) return '';
  if (p === 'gybe' && c && (c.gybeEnd === 'east' || c.gybeEnd === 'west')) {
    return `Gybing off ${c.gybeEnd === 'east' ? 'the Resort' : 'NIC'}: bear away, sails and trapeze cross, carve round`;
  }
  return p in PHASE_TEXT ? PHASE_TEXT[p] : p.replace(/[-_]+/g, ' ');
}

function warn(label, e) { console.warn(`[app] ${label}`, e); }
function safe(label, f) { try { return f(); } catch (e) { warn(label, e); return undefined; } }
// copy a colour given as THREE.Color, hex number, CSS string or [r, g, b] (linear) into target
function setColor(target, v) {
  if (!target || v == null) return;
  if (v.isColor) target.copy(v);
  else if (typeof v === 'number' || typeof v === 'string') target.set(v);
  else if (Array.isArray(v) && v.length >= 3) target.setRGB(v[0], v[1], v[2]);
}

function fail(msg) {
  const w = typeof window !== 'undefined' ? window : null;
  if (w && w.FoilLabVeil && w.FoilLabVeil.fail) w.FoilLabVeil.fail(msg);
  else if (typeof document !== 'undefined') { const d = document.createElement('p'); d.textContent = msg; document.body.appendChild(d); }
  else console.error(msg);
}

export function start(opts = {}) {
  const win = opts.window || (typeof window !== 'undefined' ? window : globalThis);
  const doc = opts.document || (typeof document !== 'undefined' ? document : null);
  const raf = opts.requestAnimationFrame || ((cb) => win.requestAnimationFrame(cb));
  const now = () => (win.performance || globalThis.performance || Date).now();
  const host = opts.host || doc.getElementById('stage');
  // look pass 01: exactly one running app per page. A second start() (the module loaded twice, a host page
  // re-running the script) used to mount a second canvas under the first and a second live UI/sim; it now hands
  // back the running app. Tests pass their own window/host and are not affected.
  const browserRun = !opts.window && !opts.host;
  if (browserRun && win.__FOILLAB_APP) { console.warn('[app] start() called again: reusing the running Foil Lab'); return win.__FOILLAB_APP; }
  if (browserRun && host && isFn(host, 'querySelectorAll')) for (const c of host.querySelectorAll('canvas')) c.remove();
  const FLAGS = devFlags(win);
  const _qs = `${(win.location && win.location.search) || ''}${(win.location && win.location.hash) || ''}`;
  const onLocalhost = !!(win.location && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(win.location.host));
  const FAST_DEV = (onLocalhost && !/[?&#]full=1\b/.test(_qs)) || /[?&#]fast=1\b/.test(_qs);
  // ?lab=1 water lab: no town / autopilot / assets, boat moored on the shelf drop-off, orbit camera, reload on save
  const YAW_CLASSIC = /[?&#]yaw=classic\b/.test(_qs);
  const Q_ASSIST = (_qs.match(/[?&#]assist=(full|sport|sim)\b/) || [])[1];   // ?assist=sim
  const Q_WIND = (_qs.match(/[?&#]wind=(steady|gusty|shifty)\b/) || [])[1];   // ?wind=gusty   // the old kinematic heading (A/D move the TWA target)
  const LAB = /[?&#]lab=1\b/.test(_qs) ? (AREA.lab || { x: 0, z: 0 }) : null;
  // perf audit: A/B switches for measuring on a phone (?debug shows the result): ?planar=0 ?refr=0 ?bloom=0
  // ?shadows=0 (no shadow maps at all) ?pr=1.0 (fixed pixel ratio, no adaptive steps); ?godrays=0 is look.js's
  const AB = {
    planar: !/[?&#]planar=0\b/.test(_qs), refr: !/[?&#]refr=0\b/.test(_qs), bloom: !/[?&#]bloom=0\b/.test(_qs),
    shadows: !/[?&#]shadows=0\b/.test(_qs), pr: +((/[?&#]pr=([\d.]+)/.exec(_qs) || [])[1]) || 0,
  };
  const tLog = (label, t0) => { if (FAST_DEV || FLAGS.dev || FLAGS.perf) console.log(`[foil load] ${label}: ${(performance.now() - t0).toFixed(0)} ms`); };

  // render tier (quality.js) first: the canvas only needs its own MSAA where no composer draws over it (mobile);
  // on 'high' post.js renders into an MSAA target and the canvas MSAA was pure waste (perf audit)
  const Q = resolveQuality(win, opts.quality);
  let renderer = opts.renderer;
  if (!renderer) {
    try {
      renderer = new THREE.WebGLRenderer({ antialias: Q.tier === 'mobile', powerPreference: 'high-performance' });
    } catch (e) {
      fail('This simulator needs WebGL2, which this browser could not start.');
      return null;
    }
  }
  // render tier (quality.js): 'high' = today's desktop path; 'mobile' = the 'low' module path + pixel ratio ≤ 1.5
  // (pass 01 checked: Math.min(devicePixelRatio, 2) on desktop, 1.5 on mobile, from quality.js)
  const tier = Q.tier;
  // look pass 10: adaptive resolution (LOOK.adaptive): perfGuard lowers adapt.pr when frames run over budget
  // perf audit: mobile starts below its cap (Q.startPixelRatio) and climbs when there is headroom
  const prFloor = Number.isFinite(Q.floor) ? Q.floor : LOOK.adaptive.floor;
  const adapt = { pr: AB.pr > 0 ? AB.pr : Q.startPixelRatio < Q.maxPixelRatio ? Q.startPixelRatio : Infinity, over: 0, under: 0, lastDown: -1e9, t: 0, steps: 0 };
  const pixelRatio = () => (AB.pr > 0 ? AB.pr : Math.min(win.devicePixelRatio || 1, Q.maxPixelRatio, adapt.pr));
  if (isFn(renderer, 'setPixelRatio')) renderer.setPixelRatio(pixelRatio());
  // pass 01: renderer.info covers the whole frame (two passes, planar, shadows, post); reset once per frame
  if (renderer.info && (FLAGS.dev || FLAGS.perf)) renderer.info.autoReset = false;   // look 01: the perf meter sums the whole frame
  if (isFn(renderer, 'setSize')) renderer.setSize(host.clientWidth || win.innerWidth, host.clientHeight || win.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // look pass 02: ACES kept over AgX (LOOK.toneMapping; numbers in LOOK02.md): the painted sunset sky stops are inverted
  // through ACES, and AgX greyed the oranges by ~20–30 % saturation while it only held their hue ~8° redder
  // look 18: AgX by day (LOOK.toneMapping), ACES at night (LOOK.toneMappingNight); three recompiles on the switch
  const tmFor = (v) => (v === 'agx' && THREE.AgXToneMapping != null ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping);
  let dayTM = tmFor(LOOK.toneMapping); const nightTM = tmFor(LOOK.toneMappingNight ?? 'aces');
  renderer.toneMapping = dayTM;
  if (renderer.shadowMap) {
    renderer.shadowMap.enabled = AB.shadows;
    // perf audit: phones take the plain 2×2 PCF (crisper, Firewatch-like edges); desktop keeps PCFSoft
    renderer.shadowMap.type = tier === 'mobile' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  }
  const nightExposure = Number.isFinite(LOOK.exposureNight) ? LOOK.exposureNight : 1;   // look pass 02: LOOK.exposureNight
  if (renderer.domElement && isFn(host, 'appendChild')) host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // Two passes share the screen: a far pass (sky, lake out to the shores, hills; near plane 280 m)
  // and a near pass (boat, wake, close water and shore; far plane 320 m) with a fresh depth buffer,
  // so a 0.05 m near plane and 40 km mountains both get good depth precision.
  const NEAR_FAR = 320, FAR_NEAR = 280, FAR_FAR = 90000, FAR_LAYER = 1;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, NEAR_FAR);
  const farCam = new THREE.PerspectiveCamera(50, 1, FAR_NEAR, FAR_FAR);
  farCam.layers.set(FAR_LAYER);
  renderer.autoClear = false;
  const onBothLayers = (root) => root && root.traverse && root.traverse((ob) => {
    if (ob.userData && ob.userData.farOnly) ob.layers.set(FAR_LAYER);
    else if (ob.userData && ob.userData.nearOnly) ob.layers.disable(FAR_LAYER);
    else ob.layers.enable(FAR_LAYER);
  });

  // one wave model for the water you see and the water the boat sails through
  const waves = createWaves({ mode: 'calm' });
  const quality = Q.quality;   // what the modules take: 'high' | 'low'
  // perf audit: phones with the Firewatch pass on get the lite water (?water=full keeps the full mobile water)
  const waterLite = tier === 'mobile' && FW_ON && !/[?&]water=full\b/.test((win.location && win.location.search) || '');
  const env = createEnvironment(renderer, scene, { waves, quality, waterLite, ...(AB.planar ? {} : { planar: false }), ...(AB.refr ? {} : { refraction: false }), ...(opts.envOptions || {}) });
  const boat = createBoat();
  scene.add(boat.group);
  if (env.tintUnderwater) env.tintUnderwater(boat.group);
  if (isFn(env, 'setNavLights') && boat.navU) env.setNavLights(boat.navU);   // look 09: nav lights tint the water
  const o_ = env.objects || {};
  for (const k of ['sky', 'stars', 'farWater']) if (o_[k]) o_[k].layers.set(FAR_LAYER);
  if (o_.water) o_.water.layers.enable(FAR_LAYER);
  for (const l of Object.values(env.lights || {})) l.layers.enable(FAR_LAYER);

  const sunLight = env.lights ? (env.lights.sun || env.lights.moon) : null;
  const hemiLight = env.lights ? env.lights.hemi : null;
  const fw = installFirewatch({ renderer, scene, env, FAR_LAYER, exclude: boat.group, mobile: tier === 'mobile' });   // firewatch prototype
  if (fw && fw.enabled) { dayTM = THREE.ACESFilmicToneMapping; renderer.toneMapping = dayTM; }

  // ---------- optional modules (loaded in the background) ----------
  const loaders = {
    atmosphere: () => import('./atmosphere.js'),
    terrain: () => import('./terrain.js'),
    landmarks: () => import('./landmarks.js'),
    course: () => import('./course.js'),
    shadows: () => (AB.shadows ? import('./shadows.js') : Promise.resolve(null)),
    post: () => import('./post.js'),
    buoys: () => import('./buoys.js'),
    r2ak: () => import('./r2ak.js'),
    harbors: () => import('./harbors.js'),   // ?lake=sydney / goldengate / ocean landmarks (assets/harbors.json)
    assets: () => import('./assetLoader.js'),
    // optional .hdr / .glb drop-ins (assets/manifest.json); none = no change
    models: () => import('./models/index.js'),  // img2threejs procedural models
    boats: () => import('./boatAssetLoader.js'),  // add-boat pipeline .glb hulls (assets/models/boats/manifest.json)
    ...(opts.modules || {}),
  };
  function load(name) {
    const f = loaders[name];
    if (typeof f !== 'function') return Promise.resolve(null);
    try { return Promise.resolve(f()).catch((e) => { warn(`${name}.js unavailable`, e); return null; }); }
    catch (e) { warn(`${name}.js unavailable`, e); return Promise.resolve(null); }
  }

  let atm = null, terrain = null, landmarks = null, course = null, customModels = null;
  let buoys = null;   // pass 5: night-lit course buoys
  let race = null, raceClock = 0;   // ?lake=r2ak: Race to Alaska gates + clock
  // night reflection sources: landmarks' (≤ 20) + the buoys' (≤ 4); env takes 24
  const nightSources = () => [...((landmarks && landmarks.nightLights) || []).slice(0, buoys ? 20 : 24), ...((buoys && buoys.nightLights) || []).slice(0, 4)];
  let shadowRig = null, post = null, viewW = 0, viewH = 0;
  let mode = 'night';
  const lastShift = { x: NaN, z: NaN }, shadowShift = { x: NaN, z: NaN };

  // ---- atmosphere (day sky, PMREM environment, light rig, fog) ----
  const atmReady = load('atmosphere').then((mod) => {
    const _t0 = performance.now();
    if (!mod || typeof mod.createAtmosphere !== 'function') return null;
    const a = safe('createAtmosphere', () => mod.createAtmosphere(renderer, { scene, quality }));
    if (!a) return null;
    if (a.sky) {
      if (!a.sky.parent) scene.add(a.sky);
      a.sky.traverse((ob) => ob.layers.set(FAR_LAYER));   // sky dome: far pass only
    }
    if (isFn(a, 'bakeEnvironment')) safe('atm.bakeEnvironment', () => a.bakeEnvironment());
    atm = a;
    if (isFn(env, 'setAtmosphere')) safe('env.setAtmosphere', () => env.setAtmosphere(a));
    applyLook(mode);
    tLog('atmosphere', _t0);
    return a;
  });

  // ---- sun shadow rig: boat map hugging the rig (2048² high, 1024² low) + shoreline map ('high'); see shadows.js ----
  const shadowsReady = load('shadows').then((mod) => {
    if (!mod || typeof mod.createShadowRig !== 'function' || !sunLight) return null;
    const r = safe('createShadowRig', () => mod.createShadowRig(renderer, sunLight, { quality, scene, exclude: boat.group }));
    shadowRig = r && isFn(r, 'update') ? r : null;
    if (shadowRig && shadowRig.wide && isFn(env, 'setWideShadow')) safe('env.setWideShadow', () => env.setWideShadow(shadowRig.wide));   // pass 5: tree/hill shadows on the water
    return shadowRig;
  });


  // ---- post-processing (bloom on 'high'; post.js decides; disabled = a plain draw to the screen) ----
  const postReady = load('post').then((mod) => {
    if (!mod || typeof mod.createPost !== 'function') return null;
    const p = safe('createPost', () => mod.createPost(renderer, { quality, ultra: Q.ultra }));
    if (!p || !isFn(p, 'render')) return null;
    if (isFn(p, 'setSize') && viewW > 0) safe('post.setSize', () => p.setSize(viewW, viewH));
    if (isFn(p, 'setMode')) safe('post.setMode', () => p.setMode(mode));
    post = p;
    if (!AB.bloom && isFn(p, 'setBloomEnabled')) p.setBloomEnabled(false);
    return p;
  });

  // ---- terrain -> shore field -> landmarks ----
  const terrainReady = load('terrain').then((mod) => {
    const _t0 = performance.now();
    if (!mod || typeof mod.createTerrain !== 'function') return null;
    const t = mod.createTerrain(scene, { renderer, quality, resort: false });
    if (mod.TERRAIN_DISC && !t.disc) t.disc = mod.TERRAIN_DISC;
    return Promise.resolve(t.ready).then((ok) => {
      if (ok === false) { console.warn('terrain: data did not load'); return null; }
      terrain = t;
      // look 35: the swells fade out in water under 1.8 m deep (same bathymetry as the drawn lakebed)
      if (isFn(waves, 'setDepthFn')) {
        const bd = typeof mod.bathyDepth === 'function' ? mod.bathyDepth : null;
        waves.setDepthFn((x, z) => { const d = distanceToShore(x, z); return !Number.isFinite(d) ? Infinity : d <= 0 ? 0 : bd ? bd(d) : 0.1 * d; });
      }
      // Manual (the default until Auto starts): no capsule slide, shore guard only as an 8 m last resort; the
      // course's shore keeper turns the boat away instead (setHelm switches it off entirely for Auto)
      if (isFn(t, 'setSlide')) safe('terrain.setSlide', () => t.setSlide(helm !== 'auto', manualSlide()));
      onBothLayers(t.group);
      if (isFn(env, 'invalidatePlanarCache')) env.invalidatePlanarCache();
      if (fw && fw.enabled && fw.patchObject) fw.patchObject(t.group);
      if (isFn(env, 'tintUnderwater') && t.group) safe('env.tintUnderwater(terrain)', () => env.tintUnderwater(t.group)); // lake bed in the refraction pre-pass
      if (t.shoreField && isFn(env, 'setShoreField')) safe('env.setShoreField', () => env.setShoreField(t.shoreField));
      // far water fades exactly like the land: share terrain's day height-haze uniforms (0 at night)
      const tu = t.uniforms || (t._debug && t._debug.uniforms);
      if (tu && tu.uDayHaze && tu.uHazeH && isFn(env, 'setDayHaze')) safe('env.setDayHaze', () => env.setDayHaze(tu.uDayHaze, tu.uHazeH));
      applyLook(mode);
      tLog('terrain', _t0);
      return t;
    });
  }).catch((e) => { warn('terrain unavailable', e); return null; });

  // Terrain queries in the terrain's UNSLID frame (as if shift = 0), the frame landmarks.points, the course
  // marks and the physics share. terrain.js answers in the slid world frame (local = world − shift), so add
  // the shift back. Safe before terrain loads.
  const sx = () => (terrain && terrain.shift ? terrain.shift.x || 0 : 0);
  const sz = () => (terrain && terrain.shift ? terrain.shift.z || 0 : 0);
  // fantasy maps (src/maps/fantasy): open water everywhere, bar the walls a map names (canyon, glacier)
  let fantasy = null, fantasyP = null, waterAmp = 1;
  const fantasyOn = () => !!(fantasy && fantasy.active);
  const distanceToShore = (x, z) => (fantasyOn() ? fantasy.distanceToShore(x, z) : terrain && isFn(terrain, 'distanceToShore') ? terrain.distanceToShore(x + sx(), z + sz()) : NaN);
  const isWater = (x, z) => (fantasyOn() ? true : terrain && isFn(terrain, 'isWater') ? terrain.isWater(x + sx(), z + sz()) : true);
  const heightAt = (x, z) => (fantasyOn() ? 0 : terrain && isFn(terrain, 'heightAt') ? terrain.heightAt(x + sx(), z + sz()) : 0);

  const _landmarksMod = LAB || !(IS_CDA || AREA.harbor) ? Promise.resolve(null) : load(IS_CDA ? 'landmarks' : 'harbors');   // start module fetch in parallel with terrain data
  const landmarksReady = terrainReady.then((t) => (t ? _landmarksMod : null)).then((mod) => {
    const _t0 = performance.now();
    if (!mod || typeof mod.createLandmarks !== 'function' || !terrain) return null;
    const lm = safe('createLandmarks', () => mod.createLandmarks(scene, { area: AREA, heightAt, isWater, distanceToShore, quality: FAST_DEV ? 'low' : quality, patchGround: isFn(terrain, 'patchGround') ? terrain.patchGround : undefined }));
    if (!lm) return null;
    const adopt = (root) => {   // near + far pass, underwater tint, reflections, Firewatch look; also for parts added later (lm.onAdd)
      onBothLayers(root);
      if (isFn(env, 'tintUnderwater')) safe('env.tintUnderwater(landmarks)', () => env.tintUnderwater(root));
      if (isFn(env, 'invalidatePlanarCache')) env.invalidatePlanarCache();
      if (fw && fw.enabled && fw.patchObject) fw.patchObject(root);
    };
    if (lm.group) {
      if (!lm.group.parent) scene.add(lm.group);
      adopt(lm.group);
      lm.onAdd = adopt;
    }
    landmarks = lm;
    // keep terrain trees out of buildings and off the docks/boardwalk
    if (isFn(terrain, 'clearTrees')) safe('terrain.clearTrees', () => terrain.clearTrees([...(lm.footprints || []), ...(lm.obstacles || [])]));
    lastShift.x = lastShift.z = NaN;   // (the next frame's slide check also hands env the night lights)
    if (isFn(env, 'setNightLights') && lm.nightLights) safe('env.setNightLights', () => env.setNightLights(nightSources(), terrain.shift || { x: 0, z: 0 }));
    safe('landmarks.setMode', () => isFn(lm, 'setMode') && lm.setMode(mode));
    tLog('landmarks', _t0);
    return lm;
  }).catch((e) => { warn('landmarks unavailable', e); return null; });

  // ---- shoreline course autopilot (after terrain + landmarks so it knows the shore and the marks) ----
  const courseReady = Promise.all([LAB || !IS_CDA ? null : load('course'), landmarksReady]).then(([mod]) => {
    if (!mod || typeof mod.createCourse !== 'function') return null;
    const points = landmarks && landmarks.points ? landmarks.points : undefined;
    const c = safe('createCourse', () => mod.createCourse(sim, {
      distanceToShore: terrain && isFn(terrain, 'distanceToShore') ? distanceToShore : undefined,
      isWater: terrain ? isWater : undefined,
      points,
      obstacles: landmarks && landmarks.obstacles ? landmarks.obstacles : undefined,
      // pass 2: Manual heading into the shore → Auto takes the helm there (no reset) and turns back to the route
      canTakeOver: () => !demoActive && helm === 'manual' && !fantasyOn(),   // the lake route's shore hand-back: never over a fantasy map (its walls are not the lake shore)
      onTakeover: (info) => takeOverAtShore(info),
    }));
    if (!c) return null;
    course = c;
    if (terrain && c.bounds && isFn(terrain, 'setBounds')) safe('terrain.setBounds', () => terrain.setBounds(c.bounds));
    // pass 5: channel buoys along the track (visual only), beacons lit in Night mode
    load('buoys').then((bm) => {
      if (!bm || typeof bm.createBuoys !== 'function' || !c.marks) return;
      const b = safe('createBuoys', () => bm.createBuoys(scene, { marks: c.marks, distanceToShore: terrain ? distanceToShore : undefined, quality }));
      if (!b) return;
      buoys = b;
      const sh = terrain && terrain.shift ? terrain.shift : { x: 0, z: 0 };
      safe('buoys.setShift', () => b.setShift(sh.x || 0, sh.z || 0));
      safe('buoys.setMode', () => b.setMode(mode));
      if (isFn(env, 'tintUnderwater')) safe('env.tintUnderwater(buoys)', () => env.tintUnderwater(b.group));
      if (isFn(env, 'setNightLights')) safe('env.setNightLights', () => env.setNightLights(nightSources(), sh));
    });
    return c;
  }).catch((e) => { warn('course unavailable', e); return null; }).then((c) => {
    courseSettled = true;
    const asked = pendingAuto;
    pendingAuto = false;
    // the owner should see the loop straight away: start it unless someone already took the helm;
    // also start it if Auto loop was pressed while course.js was still loading
    if (!demoActive && (asked || (c && autoOnLoad && mode === 'day' && !fantasyOn() && !fantasyFromURL(win)))) setHelm('auto', { quiet: !asked });   // the lake's Auto loop: not over a fantasy map (the course can finish loading after one is up)
    else ui.setHelm(helm);
    if (helm !== 'auto' && terrain && isFn(terrain, 'setSlide')) safe('terrain.setSlide', () => terrain.setSlide(true, manualSlide()));
    return c;
  });

  // Race to Alaska (?lake=r2ak): gates + clock (r2ak.js); the boat starts just short of the start line
  if (AREA.race && !LAB) load('r2ak').then((mod) => {
    if (!mod || typeof mod.createRace !== 'function') return;
    const r = safe('createRace', () => mod.createRace(scene, { gates: AREA.race.gates, tag: AREA.race.tag, toast: (t, o) => ui.toast(t, o), doc }));
    if (!r) return;
    race = r;
    onBothLayers(r.group);
    const p = r.startPose();
    if (p && !demoActive) safe('race.startPose', () => sim.reset({ ...sim.ctl, u0: 0.8, ...p }));
  }).catch((e) => warn('r2ak unavailable', e));

  // skyline for the water reflections, measured from the middle of the sailing area
  Promise.all([terrainReady, courseReady]).then(([t, c]) => {
    if (!t || !isFn(env, 'setHorizon') || !isFn(env, 'horizonFromHeights')) return;
    const b = c && c.bounds;
    const ctr = b && [b.ax, b.az, b.bx, b.bz].every(Number.isFinite)
      ? { x: (b.ax + b.bx) / 2, z: (b.az + b.bz) / 2 } : (t.disc ? t.disc.center : { x: 0, z: 0 });
    safe('skyline', () => {
      const sh = t.shift || { x: 0, z: 0 };
      env.setHorizon(env.horizonFromHeights((x, z) => (t.isWater(x + sh.x, z + sh.z) ? 0 : t.heightAt(x + sh.x, z + sh.z)), ctr.x, ctr.z), { skyHasTerrain: true });
    });
  });
  const ready = Promise.all([atmReady, terrainReady, landmarksReady, courseReady, shadowsReady, postReady]).then(() => {
    // Environment FX: the volumetric godrays raymarch the shoreline shadow cascade
    if (post && isFn(post, 'setGodraysLight') && shadowRig && shadowRig.wide && shadowRig.wide.light) {
      safe('post.setGodraysLight', () => post.setGodraysLight(shadowRig.wide.light, camera));
    }
    return true;
  });

  // ---- drop-in assets (assetLoader.js): HDRI environments and .glb models listed in assets/manifest.json.
  // Each falls back to the procedural sky / mesh it would replace; with no manifest entries nothing is touched.
  let assets = null;
  const assetsReady = Promise.all([load('assets'), atmReady, landmarksReady]).then(([mod]) => {
    const _t0 = performance.now();
    if (!mod || typeof mod.applyAssets !== 'function' || opts.assets === false || LAB) return null;
    return Promise.resolve(mod.applyAssets({
      renderer, scene, env, boat, terrain, landmarks,
      atmosphere: atm, tier, fastDev: FAST_DEV, manifest: opts.assetManifest, fetch: opts.fetch, ...(opts.assetOptions || {}) }))
      .then((a) => { assets = a || null; tLog('assets', _t0); return assets; });
  }).catch(() => null);   // a missing or broken asset keeps the procedural scene, silently

  // ---- add-boat pipeline hulls: load only the selected class GLB, once per class
  // (procedural rig, foils, physics stay; Hobie has no class GLB)
  const boatHullLoads = new Set();
  function loadBoatHull(id) {
    if (!id || id === 'hobie' || !BOAT_CLASS_IDS.includes(id) || LAB || opts.assets === false || boatHullLoads.has(id)) return;
    boatHullLoads.add(id);
    load('boats').then((mod) => (mod && typeof mod.attachClassHulls === 'function'
      ? mod.attachClassHulls({ boat, env, renderer, fetch: opts.fetch, classId: id }) : null)).catch(() => null);
  }
  loadBoatHull(new URLSearchParams((win.location && win.location.search) || '').get('boat'));

  // ---- img2threejs procedural models (models/index.js) ----
  const modelsReady = Promise.all([load('models'), terrainReady]).then(([mod]) => {
    const _t0 = performance.now();
    if (!mod || typeof mod.createModels !== 'function') return null;
    return Promise.resolve(mod.createModels(scene, { heightAt, isWater, distanceToShore, quality }))
      .then((m) => {
        if (m && m.group) { onBothLayers(m.group); customModels = m; }
        tLog('models', _t0); return customModels;
      });
  }).catch(() => null);

  // ---------- day / night look ----------
  function applyRig(a) {
    const r = a && a.rig;
    if (!r) return;
    if (sunLight) {
      setColor(sunLight.color, r.sunColor);
      if (Number.isFinite(r.sunIntensity)) sunLight.intensity = r.sunIntensity;
    }
    if (hemiLight) {
      setColor(hemiLight.color, r.hemiSky);
      setColor(hemiLight.groundColor, r.hemiGround);
      if (Number.isFinite(r.hemiIntensity)) hemiLight.intensity = r.hemiIntensity;
    }
  }
  function applyLook(want) {
    const m = (isFn(env, 'setTimeOfDay') ? env.setTimeOfDay(want) : want) === 'day' ? 'day' : 'night';
    mode = m;
    const day = m === 'day';
    const A = day ? atm : null;
    if (atm) {
      if (isFn(env, 'setAtmosphere')) safe('env.setAtmosphere', () => env.setAtmosphere(atm)); // env owns both skies' visibility
      else {                                           // env without the hook: swap the domes here
        if (o_.sky) o_.sky.visible = !day;
        if (isFn(atm, 'setVisible')) safe('atm.setVisible', () => atm.setVisible(day));
        else if (atm.sky) atm.sky.visible = day;
      }
    }
    if (A) applyRig(A);
    renderer.toneMappingExposure = A && A.rig && Number.isFinite(A.rig.exposure) ? A.rig.exposure : nightExposure;
    renderer.toneMapping = day ? dayTM : nightTM;   // look 18

    if (terrain) {
      safe('terrain.setMode', () => isFn(terrain, 'setMode') && terrain.setMode(m));
      if (A && isFn(terrain, 'setFog') && A.fogColor) {
        safe('terrain.setFog', () => terrain.setFog(A.fogColor, A.fogDensity));
      } else {
        // pre-atmosphere haze (linear colours matching env's own sky); day haze thin so Tubbs Hill stays crisp
        safe('terrain.setAtmosphere', () => isFn(terrain, 'setAtmosphere') && terrain.setAtmosphere(day
          ? { hazeColor: A && A.fogColor ? A.fogColor : new THREE.Color(0.52, 0.67, 0.82), skyColor: new THREE.Color(0.30, 0.48, 0.82), hazeDensity: 1 / 22000 }
          : { hazeColor: new THREE.Color(0.0066, 0.019, 0.040), skyColor: new THREE.Color(0.004, 0.008, 0.02), hazeDensity: 1 / 6000 }));   // pass 3: night haze = env's horizon colour, ~2.3× denser, so shore and ridges melt into the sky
      }
    }
    if (landmarks && isFn(landmarks, 'setMode')) safe('landmarks.setMode', () => landmarks.setMode(m));
    if (buoys) safe('buoys.setMode', () => buoys.setMode(m));
    if (isFn(boat, 'setSunDir')) {
      const dir = A && A.sunDir ? A.sunDir : env.moonDir;
      if (dir && dir.isVector3) safe('boat.setSunDir', () => boat.setSunDir(dir));
    }
    if (isFn(boat, 'setDaylight')) safe('boat.setDaylight', () => boat.setDaylight(day ? 1 : 0));
    if (post && isFn(post, 'setMode')) safe('post.setMode', () => post.setMode(m));   // post.js may skip bloom at night
    return m;
  }

  const sim = createSim({ ...DEFAULTS, waves, yaw: YAW_CLASSIC ? 'classic' : 'dynamic' });

  // ---- fantasy maps: loaded on first use (Scene ▸ Lake picker, [ / ] keys, ?map=<id>), switched without a reload ----
  function loadFantasy() {
    return fantasyP || (fantasyP = import('./src/maps/fantasy/runtime.js')
      .then((m) => (fantasy = m.createFantasyHost({ renderer, scene, env, waves, boat, FAR_LAYER, quality: Q.ultra ? 'ultra' : quality, style: Q.style, document: doc, getWaterAmp: () => waterAmp, windKt: () => sim.ctl.tws, toast: (m) => ui.toast(m) })))
      .catch((e) => { warn('fantasy maps unavailable', e); fantasyP = null; return null; }));
  }
  function setMapParam(id) {
    try { const u = new URL(win.location.href); if (id) u.searchParams.set('map', id); else u.searchParams.delete('map'); win.history.replaceState(null, '', u.href); } catch (_e) { /* no history */ }
  }
  function pickFantasy(id) {
    return loadFantasy().then((h) => {
      if (!h) return null;
      if (!id) { h.clear(); setMapParam(null); if (isFn(ui, 'setScene')) ui.setScene('lake', AREA_ID); ui.toast(`Back to ${AREA.name}.`); return null; }
      return h.setMap(id).then((ok) => {
        if (!ok) return null;
        if (demoActive) { stopDemo(false); ui.setDemoState('idle'); }
        if (helm === 'auto' || pendingAuto) setHelm('manual', { quiet: true });
        cancelCourseManoeuvre();
        const sp = (h.map && h.map.spawn) || { x: 0, z: 0 };
        sim.reset({ ...sim.ctl, ...(h.map.voyage ? { twa: 90 } : {}), u0: Math.max(sim.st.u || 0, 3), px: sp.x, pz: sp.z, tackSide: h.map.voyage ? 1 : sim.st.tackSide });   // the river: starboard, bow downstream (+x)
        rig.setPreset('follow', { instant: true }); ui.setCamera('follow');
        if (isFn(ui, 'setScene')) ui.setScene('lake', `fantasy:${id}`);
        setMapParam(id);
        ui.toast(`${h.map.name}: ${h.map.tagline}`);
        return id;
      });
    }).catch((e) => { warn('fantasy map', e); ui.toast("That map couldn't load. The console has the error."); return null; });
  }
  boat.setFoil(sim.ctl.foil);

  // onInterrupt: a drag on the canvas during the intro hands the view to Orbit (ui is created below)
  const rig = createCameraRig(camera, renderer.domElement || null, { waterHeightAt: env.waterHeightAt, onInterrupt: (p) => ui && ui.setCamera(p) });
  rig.setPreset('follow', { instant: true });

  // ---------- helm: shoreline autopilot or manual ----------
  let helm = 'manual';
  let autoOnLoad = opts.autoLoop !== false;   // cleared as soon as the user steers, plays the demo, etc.
  let lastPhase = null;
  let courseBroken = false;
  // Manual slide: with the course's shore keeper running, only an 8 m last-resort guard and no capsule (slide only
  // off the terrain's coverage); without it (course missing or broken) the old 15 m guard + capsule stays
  function manualSlide() { return course && !courseBroken ? { guard: 8, coverage: true } : { guard: 15, coverage: false }; }
  let courseSettled = false, pendingAuto = false;   // Auto loop pressed before course.js loaded
  // a one-off gybe (G) or the autopilot is steering: user input / the demo cancels it
  function cancelCourseManoeuvre() {
    if (course && course.gybeStage && isFn(course, 'stop')) safe('course.stop', () => course.stop());
  }
  function courseStep(out, h) {
    if (courseBroken) return;   // advance() runs several steps per frame: report the first error only
    try { course.update(h, out); }
    catch (e) {
      warn('course.update', e); courseBroken = true;
      const was = helm === 'auto';
      if (terrain && isFn(terrain, 'setSlide')) safe('terrain.setSlide', () => terrain.setSlide(true, manualSlide()));
      setHelm('manual', { quiet: true });
      ui.toast(was ? 'The autopilot hit an error and let go: you have the helm (Manual).' : 'The shore keeper hit an error and is off.');
    }
  }
  function setHelm(m, { quiet = false, tookOver = false } = {}) {
    if (m === 'auto') {
      if (!course && !courseSettled) {
        pendingAuto = true;
        ui.setHelm('auto', 'Loading the shoreline autopilot…');
        if (!quiet) ui.toast('Loading the shoreline autopilot…');
        return;
      }
      if (!course || !isFn(course, 'start')) {
        ui.setHelm('manual');
        if (!quiet) ui.toast('The shoreline autopilot is not available in this build.');
        return;
      }
      if (demoActive) stopDemo(false);
      const ok = safe('course.start', () => { course.start(); return true; });
      if (!ok) { ui.setHelm('manual'); return; }
      if (course.enabled === false) safe('course.enabled', () => { course.enabled = true; });
      // the Auto loop sails the real, fixed shoreline: no scenery slide (course.js keeps her off the land)
      if (terrain && isFn(terrain, 'setSlide')) safe('terrain.setSlide', () => terrain.setSlide(false));
      helm = 'auto';
      lastPhase = null;
      boat.setFoil(sim.ctl.foil);
      ui.setFoil(sim.ctl.foil);
      ui.setControls(pickControls(sim.ctl));
      ui.setHelm('auto', phaseText(course.phase, course));
      ui.setDriven(true, 'auto');
      if (!(isFn(rig, 'playIntro') && rig.introPlaying)) {   // the opening shot keeps running into the auto loop
        rig.setPreset('follow', { instant: true });
        ui.setCamera('follow');
      }
      if (!quiet) ui.toast('Autopilot: reaching along the shore from NIC past City Park to the Resort, gybe, and back.');
    } else {
      const was = helm === 'auto';
      helm = 'manual';
      pendingAuto = false;
      if (course && isFn(course, 'stop')) safe('course.stop', () => course.stop());
      if (course && course.enabled === true) safe('course.enabled', () => { course.enabled = false; });
      if (terrain && isFn(terrain, 'setSlide')) safe('terrain.setSlide', () => terrain.setSlide(true, manualSlide())); // Manual: last-resort guard only (keeper turns the boat)
      MAN.twa = sim.ctl.twa; MAN.shown = '';
      ui.setHelm('manual', '');
      manualStatus();
      if (was) {
        if (!demoActive) ui.setDriven(false);
        if (tookOver) ui.toast('You have the helm. The autopilot let go where you are.');
      }
    }
  }
  // pass 2: course.js has already switched itself to Auto where the boat is (heading up or gybing away from the
  // shore); mirror that here without restarting the loop or moving the camera
  let takeoverLockUntil = -Infinity;
  function takeOverAtShore() {
    helm = 'auto'; pendingAuto = false; lastPhase = null;
    if (terrain && isFn(terrain, 'setSlide')) safe('terrain.setSlide', () => terrain.setSlide(false));
    takeoverLockUntil = sim.st.t + 4;
    ui.setControls(pickControls(sim.ctl));
    ui.setHelm('auto', phaseText(course.phase, course));
    ui.setDriven(true, 'auto');
    ui.toast('Shore ahead: Auto took the helm to turn away and rejoin the route.');
  }
  const autoSailing = () => helm === 'auto' && !!course && course.enabled !== false && !demoActive;

  // ---------- pass 5: Manual mode: A/D steer port/starboard, W/S power 0..100 %, sheets auto-trimmed ----------
  // Trim schedule (sheet %: 0 eased … 100 hard) per true wind angle, the autopilot's table plus a close-hauled row;
  // the power setting scales the sheets from eased (sails luff, no drive) to the optimum.
  const MANUAL_TRIM = [[40, 92, 92], [60, 86, 86], [75, 84, 84], [90, 80, 80], [105, 74, 74], [120, 64, 62], [140, 50, 46], [160, 38, 34], [180, 28, 24]];
  function manualTrim(twa) {
    const T = MANUAL_TRIM, a = Math.min(Math.max(twa, T[0][0]), 180);
    for (let i = 1; i < T.length; i++) if (a <= T[i][0]) { const p = T[i - 1], q = T[i], t = (a - p[0]) / (q[0] - p[0]); return [p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]; }
    return [T[T.length - 1][1], T[T.length - 1][2]];
  }
  const MAN = { keys: { a: false, d: false, w: false, s: false, q: false, e: false, r: false, v: false, z: false, x: false }, assist: Q_ASSIST || 'full', power: 0.8, autoTrim: true, autoCrew: true, crewAt: 0, autoRake: true, twa: null, uiAt: 0, hintAt: -Infinity, shown: '',
    tiller: 0, trim: 0, hold: false };   // dynamic yaw: tiller angle (deg, + bow to port), helm trim it eases back to, TWA-slider heading hold
  const TWA_MIN = 40, TWA_MAX = 175, STEER_RATE = 32, POWER_RATE = 0.55;   // deg/s, fraction/s
  // assist levels (Manual only; the autopilot and the demo always keep their helpers):
  //   Full  — the crew trims (W/S = power), moves the weight, sets the rake, dumps the main in a gust
  //   Sport — you trim (W/S = sheets in / out); the crew still moves the weight, sets the rake and dumps the main
  //   Sim   — W/S sheets, R/V crew out / in, Z/X rake down / up; the crew dumps the main only as a last resort
  const ASSISTS = {
    full: { autoTrim: true, autoCrew: true, autoRake: true, autoEase: true, rightMs: 2600 },
    sport: { autoTrim: false, autoCrew: true, autoRake: true, autoEase: true, rightMs: 2600 },
    sim: { autoTrim: false, autoCrew: false, autoRake: false, autoEase: 'late', rightMs: 6000 },   // 'late': last-resort dump only
  };
  const WINDS = { steady: { gust: 0, shift: 0 }, gusty: { gust: 0.25, shift: 0 }, shifty: { gust: 0.25, shift: 10 } };
  const SHEET_RATE = 35, RAKE_RATE = 1.5;   // %/s, deg/s
  const assistNow = () => ASSISTS[MAN.assist] || ASSISTS.sport;
  function setAssist(level, { quiet = false } = {}) {
    if (!ASSISTS[level]) return;
    MAN.assist = level;
    const A = ASSISTS[level];
    MAN.autoTrim = A.autoTrim; MAN.autoCrew = A.autoCrew; MAN.autoRake = A.autoRake;
    if (isFn(ui, 'setAutoRake')) ui.setAutoRake(A.autoRake);
    if (isFn(ui, 'setAssist')) ui.setAssist(level);
    if (!quiet) ui.toast(level === 'full' ? 'Full assists: the crew trims, hikes, sets the rake and dumps the main in a gust. W/S = power.'
      : level === 'sport' ? 'Sport: you trim the sheets (W/S). The crew still hikes, sets the rake and dumps the main in a gust.'
      : 'Sim: W/S sheets, R/V crew out / in, Z/X rake. The crew only dumps the main as a last resort.');
    manualStatus();
  }
  function setWind(kind, { quiet = false } = {}) {
    const W = WINDS[kind]; if (!W) return;
    sim.setControls({ gust: W.gust, shift: W.shift });
    if (isFn(ui, 'setWind')) ui.setWind(kind);
    if (!quiet) ui.toast(kind === 'steady' ? 'Steady wind.' : kind === 'gusty' ? 'Gusty: puffs about a quarter over the mean wind roll down the lake.' : 'Shifty: puffs plus slow shifts of up to about 10°.');
  }
  // tiller (dynamic yaw): travel shrinks with speed (30° at rest, ~10° at 20 kt) and the hand moves slower at speed,
  // so a tap at full speed carves instead of stalling the blades; let go and it eases back to the helm trim (Q / E)
  const TILLER = !YAW_CLASSIC, TILLER_MAX = 30, TILLER_RATE = 50, TILLER_RETURN = 12, TRIM_RATE = 3;
  const tillerLimit = (kt) => Math.max(8, TILLER_MAX / (1 + Math.max(kt, 0) / 10));
  // who steers the sim: the player's tiller only in Manual with nothing else steering (demo, a G gybe, the shore
  // keeper, a TWA-slider heading hold); otherwise the built-in helmsman holds ctl.twa with the rudder
  function syncSimHelm() {
    const want = TILLER && helm === 'manual' && !demoActive && !MAN.hold && !(course && (course.gybeStage || course.keeping)) ? 'rudder' : 'twa';
    if (sim.ctl.helm === want) return want;
    if (want === 'rudder') { MAN.tiller = sim.out.rudderDeg || 0; sim.setControls({ helm: 'rudder', rudder: MAN.tiller }); }
    else sim.setControls({ helm: 'twa', twa: sim.ctl.twa });   // the helmsman picks up the heading she has now
    return want;
  }
  function manualHint() {
    const now = sim.st.t;
    if (now - MAN.hintAt < 4) return;
    MAN.hintAt = now;
    ui.toast('The autopilot has the helm. Press Manual to steer (A/D steer, W/S power).');
  }
  function manualStatus() {
    const steerTxt = sim.ctl.helm === 'rudder' ? `tiller ${Math.round(sim.out.rudderDeg || 0)}°${Math.abs(MAN.trim) > 0.4 ? ` (trim ${MAN.trim.toFixed(1)}°)` : ''} · A/D steer · Q/E trim` : MAN.hold ? 'holding TWA · A/D to steer' : 'A/D steer';
    const lvl = MAN.assist === 'full' ? 'Full' : MAN.assist === 'sim' ? 'Sim' : 'Sport';
    const pwTxt = MAN.autoTrim ? `Power ${Math.round(MAN.power * 100)} % · W/S power` : `Main ${Math.round(sim.ctl.mainSheet)} % · W/S sheets`;
    const t = `${lvl} · ${pwTxt}${MAN.autoCrew ? ' · auto-weight' : MAN.assist === 'sim' ? ' · R/V crew · Z/X rake' : ''} · ${steerTxt}`;
    if (t !== MAN.shown) { MAN.shown = t; ui.setHelm('manual', t); }
  }
  function manualStep(dt) {
    syncSimHelm();
    // the main-dumping crew: off only for a Sim sailor in Manual (the autopilot and the demo always have it)
    const easeWant = helm === 'manual' && !demoActive ? assistNow().autoEase : true;
    if (sim.ctl.autoEase !== easeWant) sim.setControls({ autoEase: easeWant });
    if (helm !== 'manual' || demoActive) return;
    // fix list step 2: in Manual the flight-rake schedule runs only behind the "Auto rake" toggle (default on)
    if (!!sim.ctl.autoRake !== MAN.autoRake) sim.setControls({ autoRake: MAN.autoRake });
    if (course && course.gybeStage) return;   // a G gybe is steering
    const k = MAN.keys;
    let changed = false;
    const side = sim.st.tackSide < 0 ? -1 : 1;   // +1 starboard tack: a turn to starboard heads up (TWA down)
    const steer = (k.a ? 1 : 0) - (k.d ? 1 : 0);   // +1 port, -1 starboard
    if (steer && MAN.hold) { MAN.hold = false; syncSimHelm(); }   // steering again ends a TWA-slider heading hold
    const onTiller = sim.ctl.helm === 'rudder';
    if (onTiller) {
      const kt = sim.out.speedKt || 0, lim = tillerLimit(kt);
      const tr = (k.q ? 1 : 0) - (k.e ? 1 : 0);
      if (tr) MAN.trim = Math.min(Math.max(MAN.trim + tr * TRIM_RATE * dt, -lim / 2), lim / 2);
      if (steer) MAN.tiller += steer * TILLER_RATE / (1 + kt / 15) * dt;
      else MAN.tiller += Math.min(Math.max(MAN.trim - MAN.tiller, -TILLER_RETURN * dt), TILLER_RETURN * dt);
      MAN.tiller = Math.min(Math.max(MAN.tiller, -lim), lim);
      if (Math.abs(MAN.tiller - (sim.ctl.rudder || 0)) > 0.01) sim.setControls({ rudder: MAN.tiller });
      MAN.twa = sim.ctl.twa;   // the TWA she is actually sailing drives the trim table
      if (steer || tr || sim.st.t - MAN.uiAt > 0.25) changed = true;   // keep the TWA readout following her heading
    } else {
      if (MAN.twa == null || !steer) MAN.twa = sim.ctl.twa;   // follow the slider / shore keeper between key presses
      if (steer) { MAN.twa = Math.min(Math.max(MAN.twa + steer * side * STEER_RATE * dt, TWA_MIN), TWA_MAX); changed = true; }
    }
    const pw = (k.w ? 1 : 0) - (k.s ? 1 : 0);
    const A = assistNow();
    const c = {};
    if (pw && A.autoTrim) { MAN.power = Math.min(Math.max(MAN.power + pw * POWER_RATE * dt, 0), 1); MAN.autoTrim = true; MAN.autoCrew = A.autoCrew; changed = true; }
    else if (pw) {   // Sport / Sim: W/S pull the sheets in / ease them (main and jib together)
      MAN.autoTrim = false;
      const d = pw * SHEET_RATE * dt;
      c.mainSheet = Math.min(Math.max(sim.ctl.mainSheet + d, 0), 100);
      c.jibSheet = Math.min(Math.max(sim.ctl.jibSheet + d, 0), 100);
    }
    if (!A.autoCrew) {   // Sim: R / V step the crew out / in (tramp ↔ hike ↔ trapeze), one step per 0.35 s held
      const cw = (k.r ? 1 : 0) - (k.v ? 1 : 0), order = ['tramp', 'hike', 'trapeze'];
      if (cw && sim.st.t - MAN.crewAt > 0.35) {
        const i = Math.max(0, order.indexOf(sim.ctl.crewMode)), ni = Math.min(Math.max(i + cw, 0), 2);
        if (ni !== i) { c.crewMode = order[ni]; MAN.crewAt = sim.st.t; MAN.autoCrew = false; }
      }
    }
    if (!MAN.autoRake) {   // Z / X: rake down / up while the flight schedule is off
      const rk = (k.x ? 1 : 0) - (k.z ? 1 : 0);
      if (rk) c.rake = Math.min(Math.max((sim.ctl.rake ?? 0) + rk * RAKE_RATE * dt, -2), 6);   // the Rake slider's range
    }
    if (steer && !onTiller) c.twa = MAN.twa;
    if (MAN.autoTrim) {
      // the trimmers trim to the wind she actually has (through a tack or a big turn that is not the target TWA)
      const twNow = Number.isFinite(sim.out.twaTrue) ? sim.out.twaTrue : MAN.twa;
      let [om, oj] = manualTrim(twNow); const p = MAN.power;
      if (twNow < 35) om = 20 + (om - 20) * Math.max(0, (twNow - 20) / 15);   // bow near the wind (tacking, in irons): let the main go
      const tm = 6 + (om - 6) * p, tj = 6 + (oj - 6) * p;
      const r = 60 * dt;   // the crew pulls/eases up to 60 %/s toward the target
      const m = sim.ctl.mainSheet + Math.min(Math.max(tm - sim.ctl.mainSheet, -r), r);
      const j = sim.ctl.jibSheet + Math.min(Math.max(tj - sim.ctl.jibSheet, -r), r);
      if (Math.abs(m - sim.ctl.mainSheet) > 0.01) c.mainSheet = m;
      if (Math.abs(j - sim.ctl.jibSheet) > 0.01) c.jibSheet = j;
    }
    // auto weight: the crew steps out (tramp → hike → trapeze) as she heels to leeward and back in when she heels
    // to windward, with a short dwell per move so it does not hunt. Heel + roll-rate lead so a gust is caught early.
    if (MAN.autoCrew && sim.st.t - MAN.crewAt > 0.6) {
      const lee = -side, heel = (sim.st.ph * lee + 0.35 * sim.st.p * lee) * 57.2958;
      const order = ['tramp', 'hike', 'trapeze'], i = Math.max(0, order.indexOf(sim.ctl.crewMode));
      const ni = heel > 9 ? Math.min(i + 1, 2) : heel < -1.5 ? Math.max(i - 1, 0) : i;
      if (ni !== i) { c.crewMode = order[ni]; MAN.crewAt = sim.st.t; }
    }
    if (Object.keys(c).length) { sim.setControls(c); changed = true; }
    if (changed && sim.st.t - MAN.uiAt > 0.1) { MAN.uiAt = sim.st.t; ui.setControls(pickControls(sim.ctl)); }
    manualStatus();
  }

  // ---------- UI ----------
  let demoActive = false;
  const pickControls = (o) => { const r = {}; for (const k of CONTROL_KEYS) if (o[k] !== undefined) r[k] = o[k]; return r; };

  if (LAB && doc) { const u = doc.getElementById('ui'); if (u) u.setAttribute('data-lab', '1'); }   // lab: hide sim panels, keep GFX overlay
  const makeUI = opts.createUI || createUI;
  const ui = makeUI(opts.uiRoot || (doc ? doc.getElementById('ui') : null), {
    onControl(name, value) {
      // only the helm (heading, sheets, crew mode) takes the boat off the autopilot; wind, rake, crew fore-aft etc. just apply
      // fix list step 2: moving the Rake slider hands rake back to the sailor (like the sheets and auto-trim)
      if (name === 'rake' && MAN.autoRake && helm === 'manual') {
        MAN.autoRake = false;
        if (isFn(ui, 'setAutoRake')) ui.setAutoRake(false);
        ui.toast('Auto rake off: you set the rake. Turn Auto rake back on under Foil rake.');
        sim.setControls({ autoRake: false });
      }
      if (!HELM_KEYS.includes(name) && !demoActive) { sim.setControls({ [name]: value }); return; }
      // pass 5: only the Manual button takes the helm. While Auto (or a pending Auto) sails, the helm controls
      // snap back to the autopilot's values and a hint says how to steer
      if (!demoActive && (helm === 'auto' || pendingAuto)) { ui.setControls(pickControls(sim.ctl)); manualHint(); return; }
      autoOnLoad = false;
      if (demoActive) stopDemo(true);
      cancelCourseManoeuvre();
      if (name === 'mainSheet' || name === 'jibSheet') { if (MAN.autoTrim) ui.toast(assistNow().autoTrim ? 'Auto-trim off: you are trimming. Press W or S to hand the sheets back.' : 'You are trimming the sheets.'); MAN.autoTrim = false; }
      if (name === 'twa') { MAN.twa = value; if (TILLER && helm === 'manual') { MAN.hold = true; syncSimHelm(); } }   // the slider hands the heading to the helmsman
      if (name === 'crewMode' && MAN.autoCrew && helm === 'manual') { MAN.autoCrew = false; ui.toast(assistNow().autoTrim ? 'Auto weight off: you placed the crew. Press W or S to hand the weight back.' : 'Auto weight off: you placed the crew. Pick an assist level to hand it back.'); }
      sim.setControls({ [name]: value });
    },
    onAutoRake(on) {
      MAN.autoRake = !!on;
      if (helm === 'manual' && !demoActive) sim.setControls({ autoRake: MAN.autoRake });
      ui.toast(MAN.autoRake ? 'Auto rake on: once flying, rake comes off as she speeds up.' : 'Auto rake off: she flies on the slider\'s rake.');
    },
    onBoatClass(id) {
      // boat class: swap the force model (physics.setBoatClass) and the model, keep position / heading / tack.
      // The demo and Auto loop are tuned for the Hobie, so the helm comes back to Manual.
      autoOnLoad = false;
      if (demoActive) stopDemo(false);
      if (helm === 'auto' || pendingAuto) setHelm('manual', { quiet: true });
      cancelCourseManoeuvre();
      const cls = setBoatClass(id), st = sim.st;
      boat.setBoatClass(cls);
      loadBoatHull(cls);
      if (rig.follow) {   // follow camera scaled to the hull length (the Hobie is 4.27 m)
        const k = Math.max(1, HULL.length / 4.27);
        for (const key of ['dist', 'camY', 'flyY', 'tgtAhead', 'tgtY', 'fitW']) rig.follow[key] = FOLLOW[key] * k;
      }
      sim.reset({ ...sim.ctl, u0: Math.min(Math.max(st.u, 0.8), 6), px: st.px, pz: st.pz, tackSide: st.tackSide });
      ui.setBoatClass(cls);
      ui.toast(cls === 'ilca' ? 'ILCA: no foils, she sails on her hull. Hike hard upwind.' : cls === 'ac75' ? 'AC75: the windward arm is up; the leeward foil lifts her once she is past ~12 kt.'
        : cls === 'ac40' ? 'AC40: a four-crew AC75. The windward arm is up; she lifts onto the leeward foil past ~12 kt.'
        : cls === 'ac50' ? 'AC50: wing sail, L boards; reach off to get her up on the foils.'
        : cls === 'f50' ? 'F50: SailGP wing cat on T-foils. Reach off to take off; the windward board lifts clear once she flies.'
        : cls === 'ac72' ? 'AC72: the 2013 Cup cat, 40 m wing. She lifts onto her L boards reaching; upwind she sails mostly on her hulls.'
        : cls === 'hobie16' ? 'Hobie 16: no foils, she sails on her hulls. Trapeze out and fly a hull.'
        : cls === 'corsairF27' ? 'Corsair F27: a folding trimaran. She sails on the main hull and the leeward float; ease in the gusts.'
        : cls === 'nacra17' ? 'Nacra 17: curved boards and T-foil rudders. Bear off to a reach and she lifts out past ~15 kt.'
        : cls === '49er' ? '49er: twin-trapeze skiff. Keep her flat and she planes past 15 kt on a reach.'
        : cls === 'skiff18' ? '18ft skiff: three on the wire off the racks, a huge rig. Ease early in the puffs.'
        : cls === 'persico69f' ? 'Persico 69F: three on the racks, fixed V foils. Bear off to a reach and she lifts out past ~12 kt.'
        : cls === 'imoca' ? 'IMOCA 60: one sailor, 8.5 t. The keel cants to windward and the leeward foil lifts her past 20 kt on a reach.'
        : cls === 'gitana17' ? 'Gitana 17: a 32 m, 16 t flying trimaran. Reach off and she lifts onto the leeward float foil past ~25 kt.'
        : cls === 'jclass' ? 'J-Class: 170 t and 40 m. She heels to 20° upwind, carries her way for a minute and tacks slowly.' : 'Hobie 14 Turbo.');
    },
    onFoil(id) {
      sim.setControls({ foil: id });
      boat.setFoil(id);
      ui.setFoil(id);
      if (demoActive) demo.start();
    },
    onDemoPlay() {
      autoOnLoad = false;
      if (helm === 'auto' || pendingAuto) setHelm('manual', { quiet: true });
      cancelCourseManoeuvre();
      demo.start();
      demoActive = true;
      // pass 4: Play / Replay restarts the choreographed takeoff camera from t = 0 (the demo's own camera cues are
      // ignored while it plays; a drag or a camera button stops it)
      if (isFn(rig, 'playIntro')) rig.playIntro({ instant: true, onDone: () => ui.setCamera('follow') });
      ui.setDemoState('playing');
      ui.setDriven(true, 'demo');
    },
    onDemoReset() {
      autoOnLoad = false;
      stopDemo(false);
      if (helm === 'auto' || pendingAuto) setHelm('manual', { quiet: true });
      cancelCourseManoeuvre();
      sim.reset({ ...DEFAULTS, foil: sim.ctl.foil, u0: 0.8, ...(nearShoreStart() || {}) });   // look 36: near the beach
      ui.setControls(pickControls(DEFAULTS));
      ui.setStage(null);
      ui.setDemoState('idle');
      rig.setPreset('follow');
      ui.setCamera('follow');
    },
    onCamera(name) {
      releaseView();
      rig.setPreset(name);
      ui.setCamera(name);
    },
    onTimeOfDay(t) {
      const was = mode;
      ui.setTimeOfDay(applyLook(t));
      // look 09: the switch rises out of a quick dip to dark (LOOK.night.fadeTime), so the new sky, fog and
      // environment map arrive without a pop; CSS only, nothing extra rendered
      const el = renderer.domElement, ft = LOOK.night.fadeTime;
      if (mode !== was && ft > 0 && el && isFn(el, 'animate')) safe('fade', () => el.animate([{ filter: 'brightness(0.15)' }, { filter: 'brightness(1)' }], { duration: ft * 1000, easing: 'ease-out' }));
    },
    onScene(kind, v) {
      if (kind === 'sky') {
        if (mode !== 'day') ui.setTimeOfDay(applyLook('day'));
        applyPreset(v);
      } else if (kind === 'water' && WATER_LOOKS[v]) {
        const W = WATER_LOOKS[v];
        setWaterLook(W.c, W.n);
        waterAmp = W.amp;
        if (isFn(waves, 'setAmpScale') && !fantasyOn()) waves.setAmpScale(W.amp);   // a fantasy map sets its own sea
      } else if (kind === 'lake' && /^fantasy:/.test(v)) {   // fantasy map: switched in place
        pickFantasy(v.slice(8));
        return;
      } else if (kind === 'lake' && v === AREA_ID && fantasyOn()) {   // back to this lake from a fantasy map
        pickFantasy(null);
        return;
      } else if (kind === 'lake' && v !== AREA_ID && win.location) {   // new DEM + frame: reload with ?lake=
        const u = new URL(win.location.href);
        u.searchParams.delete('map');
        if (v === 'cda') u.searchParams.delete('lake'); else u.searchParams.set('lake', v);
        win.location.href = u.href;
        return;
      }
      ui.setScene(kind, v);
    },
    onSea(m) {
      waves.setMode(m);
      ui.setSea(waves.mode);
      ui.toast(waves.spectrum === 'jonswap'   // look 40
        ? (waves.mode === 'chop' ? 'Chop on: the wind sea builds about a third steeper over a few seconds.' : 'Calm: the 10 kt NW lake chop, sized by the wind.')
        : waves.spectrum === 'gerstner4'
        ? (waves.mode === 'chop' ? 'Chop on: short wind chop on top of the swell. It builds over a few seconds.' : 'Swell only: four lake swells, sized by the wind.')
        : waves.mode === 'chop'
        ? 'Chop on: the short, steep wind waves that 10 to 15 kt raises on the lake. It builds over a few seconds.'
        : 'Calm water: just the breeze ripple.');
    },
    onWater(m) {
      if (fw && typeof fw.setWater === 'function') fw.setWater(m);
      if (isFn(ui, 'setWater')) ui.setWater(fw && fw.water ? fw.water : m);
      ui.toast(m === 'classic' ? 'Classic water: the green see-through body, lit by the firewatch sun.' : 'Firewatch water: palette body colours, sky horizon at grazing angles.');
    },
    onAssist(m) { setAssist(m); },
    onWind(m) { setWind(m); },
    onHelm(m) {
      if (m !== 'auto' || courseSettled) autoOnLoad = false;   // a pending Auto press keeps the on-load start
      setHelm(m === 'auto' ? 'auto' : 'manual', { tookOver: m !== 'auto' });
    },
    // Style: Default | Stylized (fantasy maps). Shaders bake it in, so a change reloads the page.
    onStyle(v) {
      const style = v === 'stylized' ? 'stylized' : 'default';
      if (style === 'stylized' && tier === 'mobile') { ui.setStyle('default'); ui.toast('Stylized needs Ultra or High quality.'); return; }
      try { if (style === 'default') win.localStorage.removeItem('foillab.style'); else win.localStorage.setItem('foillab.style', style); } catch (e) { /* storage blocked */ }
      ui.toast(`Switching to the ${style === 'stylized' ? 'Stylized' : 'Default'} look…`);
      try { const u = new URL(win.location.href); if (style === 'default') u.searchParams.delete('style'); else u.searchParams.set('style', style); win.location.href = u.toString(); }
      catch (e) { win.location.reload(); }
    },
    // Quality: Auto | High | Mobile. The tier is built into the modules, so a change of tier reloads the page.
    onQuality(c) {
      const saved = saveChoice(win, c);
      const next = resolveQuality(win, c);
      if (next.tier === tier) {
        ui.setQuality(next.choice, tier);
        if (!saved) setUrlQuality(next.choice, false);
        ui.toast(`Quality: ${QNAME[next.choice] || 'Auto'} (already ${QNAME[tier]} on this device).`);
        return;
      }
      ui.toast(`Switching to ${QNAME[next.tier]} quality…`);
      setUrlQuality(next.choice, true, saved);
    },
    onLook(key, value) {
      switch (key) {
        case 'exposure':
          LOOK.exposureDay = value;
          if (mode === 'day') renderer.toneMappingExposure = value;
          break;
        case 'bloomStrength':
          LOOK.bloom.strength = value;
          if (post && post.bloom) post.bloom.strength = value;
          break;
        case 'bloomThreshold':
          LOOK.bloom.threshold = value;
          if (post && post.bloom) {
            if (post.bloom.highPassUniforms && post.bloom.highPassUniforms.luminosityThreshold)
              post.bloom.highPassUniforms.luminosityThreshold.value = value;
            else post.bloom.threshold = value;
          }
          break;
        case 'reflBlurNear':
          LOOK.reflection.blurNear = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'reflBlurFar':
          LOOK.reflection.blurFar = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'godraysDensity':
          LOOK.godrays.density = value;
          if (post && isFn(post, 'setGodraysParams')) post.setGodraysParams({ density: value });
          break;
        case 'skyTint':
          LOOK.water.skyTint = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'sssIntensity':
          if (LOOK.water.crestSSS) LOOK.water.crestSSS.intensity = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'glitterNear':
          LOOK.water.glitterNear = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'glitterFar':
          LOOK.water.glitterFar = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'reflDistortionShore':
          LOOK.reflection.distortionShore = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'contactDark':
          LOOK.reflection.contactDark = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'shadowBody':
          LOOK.reflection.shadowBody = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'foamBright':
          LOOK.foam.maxBright = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
        case 'foamScale':
          LOOK.foam.scale = value;
          if (isFn(env, 'refreshLook')) env.refreshLook();
          break;
      }
    },
  });
  setAssist(MAN.assist, { quiet: true });   // Full (the old behaviour) unless ?assist= says otherwise
  setWind(Q_WIND || 'steady', { quiet: true });
  // water toggle: start the UI on the mode the firewatch pass actually installed (classic by default; ?water=firewatch opts in; ?fw=0 is classic)
  if (fw && fw.water && isFn(ui, 'setWater')) ui.setWater(fw.water);
  // keep a URL ?quality= / #quality= in step with the choice (it outranks storage), reloading if asked
  function setUrlQuality(choice, reload, saved = false) {
    const loc = win.location;
    if (!loc) return;
    try {
      const inUrl = /[?&#]quality=/.test(`${loc.search || ''}${loc.hash || ''}`);
      if (saved && !inUrl) { if (reload && isFn(loc, 'reload')) loc.reload(); return; }
      if (typeof URL !== 'function' || !loc.href) { if (reload && isFn(loc, 'reload')) loc.reload(); return; }
      const u = new URL(loc.href);
      u.searchParams.delete('quality');
      u.hash = u.hash.replace(/[#&]?quality=[a-z]+/i, '').replace(/^#?&/, '#');
      if (!saved) u.hash = (u.hash && u.hash !== '#' ? u.hash + '&' : '#') + 'quality=' + choice;
      if (reload && isFn(loc, 'replace')) loc.replace(u.href);
      else if (win.history && isFn(win.history, 'replaceState')) win.history.replaceState(null, '', u.href);
      if (reload && !isFn(loc, 'replace') && isFn(loc, 'reload')) loc.reload();
    } catch (e) { if (reload && isFn(loc, 'reload')) loc.reload(); }
  }
  // default scene preset for this map, chosen at random on load (MAP_PRESETS above). An explicit ?tod=,
  // ?night, ?fw=0, lab mode or a fantasy map keeps its own look; ?water=firewatch keeps that water body.
  const presetSearch = (win.location && win.location.search) || '';
  if (!LAB && !fantasyFromURL(win) && !/[?&](tod=|night\b|fw=0\b)/.test(presetSearch)) {
    const list = AREA_ID === 'garda' ? MAP_PRESETS.garda : MAP_PRESETS.default;
    const preset = list[Math.floor(Math.random() * list.length)];
    const W = WATER_LOOKS[preset.water];
    applyPreset(preset.sky);
    setWaterLook(W.c, W.n); waterAmp = W.amp;
    if (isFn(waves, 'setAmpScale')) waves.setAmpScale(W.amp);
    const sea = preset.water === 'mirror' || preset.water === 'glass' ? 'calm' : AREA.sea;
    if (sea && isFn(waves, 'setMode')) { waves.setMode(sea); ui.setSea(waves.mode); }
    const style = /[?&]water=firewatch\b/.test(presetSearch) ? 'firewatch' : preset.style;
    if (fw && typeof fw.setWater === 'function') fw.setWater(style);
    if (isFn(ui, 'setWater')) ui.setWater(fw && fw.water ? fw.water : style);
    if (isFn(ui, 'setScene')) { ui.setScene('sky', preset.sky); ui.setScene('water', preset.water); }
  }
  ui.setFoil(sim.ctl.foil);
  if (isFn(ui, 'setQuality')) ui.setQuality(Q.choice, tier);
  if (isFn(ui, 'setStyle')) ui.setStyle(Q.style);
  ui.setControls(pickControls(sim.ctl));
  ui.setCamera('follow');
  if (onLocalhost && doc && isFn(doc, 'createElement')) {
    const _btn = doc.createElement('button');
    _btn.id = 'fl-load-toggle'; _btn.textContent = FAST_DEV ? '⚡ Fast dev' : '🌍 Full load';
    _btn.title = FAST_DEV ? 'Fast dev mode active — click to load full scene (?full=1)' : 'Full scene — click for fast dev mode (?fast=1)';
    _btn.style.cssText = 'position:fixed;top:8px;right:8px;z-index:9999;padding:4px 10px;border-radius:5px;background:rgba(0,0,0,.6);color:#fff;border:1px solid rgba(255,255,255,.25);cursor:pointer;font:12px/1.4 system-ui';
    _btn.onclick = () => { try { const u = new URL(win.location.href); if (FAST_DEV) { u.searchParams.set('full', '1'); u.searchParams.delete('fast'); } else { u.searchParams.delete('full'); u.searchParams.set('fast', '1'); } win.location.href = u.href; } catch (_e) { win.location.reload(); } };
    if (doc.body) doc.body.appendChild(_btn); else if (host && isFn(host, 'appendChild')) host.appendChild(_btn);
  }
  // opening shot: wide over the bay → J-sweep in → starboard foil close-up at liftoff → past the bow → Follow.
  // Any camera button, or a drag on the view, stops it (?nointro or opts.intro === false skips it)
  const introSearch = (win.location && win.location.search) || '';
  if (opts.intro !== false && !/[?&]nointro\b/.test(introSearch) && isFn(rig, 'playIntro')) rig.playIntro({ instant: true });
  ui.setDemoState('idle');
  if (isFn(ui, 'setHelm')) ui.setHelm('manual');
  else ui.setHelm = () => {};

  // This pass is about the daytime lake, so the app opens in day (add ?night to open at night).
  const search = (win.location && win.location.search) || '';
  const startMode = opts.timeOfDay || (/[?&]night\b/.test(search) ? 'night' : 'day');
  ui.setTimeOfDay(applyLook(startMode));

  // ---------- demo ----------
  let stageClearAt = null;
  // look 36: start pose ~50 m off the beach over the clear shelf (course.js corridor at DEMO_START.x), or null (origin)
  function nearShoreStart() {
    if (race) return race.startPose();
    if (!course || !isFn(course, 'corridorZ')) return null;
    const pz = safe('course.corridorZ', () => course.corridorZ(DEMO_START.x, DEMO_START.offset));
    return Number.isFinite(pz) ? { px: DEMO_START.x, pz, tackSide: 1 } : null;
  }
  const demo = createDemo(sim, {
    startPose: nearShoreStart,
    onStage(s) { ui.setStage(s); stageClearAt = null; },
    onControls(c) { const p = pickControls(c); if (Object.keys(p).length) ui.setControls(p); },
    onCamera(p, o) { if (rig.introPlaying || VIEW.key) return; rig.setPreset(p, o); ui.setCamera(p); },   // pass 4: the takeoff camera has the view
    onToast(t) { ui.toast(t); },
    onDone() {
      demoActive = false;
      ui.setDemoState('done');
      ui.setDriven(false);
      stageClearAt = now() + 6000;
    },
  });
  function stopDemo(userTookOver) {
    if (!demoActive) return;
    demo.stop();
    demoActive = false;
    ui.setDriven(false);
    ui.setDemoState('idle');
    if (userTookOver) ui.toast('You have the helm. The demo stopped where it was.');
    stageClearAt = now() + 2500;
  }

  // ---------- render state ----------
  const S = {
    t: 0, dt: 0, foil: 'J',
    position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrixWorld: new THREE.Matrix4(),
    heading: 0, pitch: 0, roll: 0, speed: 0, velocity: new THREE.Vector3(), ride: 0, flight: 0,
    wind: { tws: 0, aws: 0, trueDir: new THREE.Vector3(0, 0, -1), awaLocal: 0 },
    sail: { mainAngle: 0, jibAngle: 0, jibFurl: 1, mainLuff: 0, jibLuff: 0, mainLoad: 0, jibLoad: 0 },
    crew: { x: 0, side: 1, mode: 'trapeze', lever: 2.2 },
    piercings: [], hullContacts: [], ventilating: [false, false], capsized: false,
    helm: { eye: new THREE.Vector3(), dip: 7, lee: 10, ok: false },   // first person: the helm's eye, boat frame (boat.helmEye)
  };
  const euler = new THREE.Euler(0, 0, 0, 'YZX');
  const ONE = new THREE.Vector3(1, 1, 1);
  const fwd = new THREE.Vector3(), stbd = new THREE.Vector3();
  const piercePool = [], contactPool = [];
  const poolVec = (pool, i) => (pool[i] || (pool[i] = { pos: new THREE.Vector3(), strength: 0, depth: 0 }));

  function buildState(o, dt) {
    S.t = o.t; S.dt = dt; S.foil = o.foil;
    S.heading = o.heading; S.pitch = o.pitch; S.roll = o.roll;
    S.ride = o.ride; S.speed = o.u; S.flight = o.flight;
    S.position.set(o.px, o.ride, o.pz);
    euler.set(o.roll, o.heading, o.pitch, 'YZX');
    S.quaternion.setFromEuler(euler);
    S.matrixWorld.compose(S.position, S.quaternion, ONE);
    fwd.set(Math.cos(o.heading), 0, -Math.sin(o.heading));
    stbd.set(Math.sin(o.heading), 0, Math.cos(o.heading));
    S.velocity.copy(fwd).multiplyScalar(o.u).addScaledVector(stbd, o.w);
    S.wind.tws = o.tws; S.wind.aws = o.aws; S.wind.awaLocal = o.awa;
    S.wind.trueDir.set(0, 0, -1);
    const sl = S.sail;
    sl.mainAngle = o.mainAngle; sl.jibAngle = o.jibAngle; sl.jibFurl = o.jibFurl;
    sl.mainLuff = o.mainLuff; sl.jibLuff = o.jibLuff; sl.mainLoad = o.mainLoad; sl.jibLoad = o.jibLoad;
    S.crew.x = o.crew.x; S.crew.side = o.crew.side; S.crew.mode = o.crew.mode; S.crew.lever = o.crew.lever;
    // drawn rudders turn with the helm: + rudder (bow to port) swings the blade's leading edge to starboard (−y rotation)
    S.rudder = -(o.rudderDeg || 0) * Math.PI / 180;
    const strength = Math.min(1, o.u / 7);
    S.piercings.length = 0;
    o.piercings.forEach((p, i) => {
      const e = poolVec(piercePool, i);
      e.pos.fromArray(p.local).applyMatrix4(S.matrixWorld);
      e.pos.y = waves.heightAt(e.pos.x, e.pos.z, o.t);
      e.strength = strength * (p.seg.rudder ? 0.6 : 1);
      S.piercings.push(e);
    });
    S.hullContacts.length = 0;
    o.contacts.forEach((c, i) => {
      const e = poolVec(contactPool, i);
      e.pos.fromArray(c.local).applyMatrix4(S.matrixWorld);
      e.depth = c.depth;
      S.hullContacts.push(e);
    });
    S.ventilating[0] = o.ventilating[0]; S.ventilating[1] = o.ventilating[1];
    S.capsized = o.capsized;
  }

  // ---------- events outside the demo ----------
  let lastVentToast = -1e9, leeVentPrev = false, capsizeAt = null;
  function freeSailEvents(o, t) {
    const lee = o.crew.side > 0 ? 0 : 1;            // leeward main foil index (0 = port)
    const v = o.ventilating[lee];
    if (!demoActive && v && !leeVentPrev && t - lastVentToast > 8000 && o.flight > 0.5) {
      ui.toast(o.foil === 'T' ? 'Breach: the T wing hit the surface and ventilated.' : 'Ventilation on the leeward foil: lift lost for a moment.');
      lastVentToast = t;
    }
    leeVentPrev = v;
    if (o.capsized && capsizeAt === null) {
      capsizeAt = t;
      if (demoActive) stopDemo(false);
      ui.toast('Capsized. Too much power for the righting moment. Resetting…');
    }
    if (capsizeAt !== null && !o.capsized) capsizeAt = null;   // already righted (the autopilot does that itself)
    // the autopilot rights the boat on its corridor after ~3 s; only step in if it has not after 8 s
    if (capsizeAt !== null && t - capsizeAt > (autoSailing() ? 8000 : assistNow().rightMs)) {
      capsizeAt = null;
      if (autoSailing() && isFn(course, 'start') && safe('course.start', () => { course.start(); return true; })) {
        rig.setPreset('follow', { instant: true });
      } else sim.reset({ ...sim.ctl, u0: 0.8, px: o.px, pz: o.pz, tackSide: sim.st.tackSide }); // right it where it is
    }
  }

  // ---------- look pass 01: screenshot views A–D (dev) ----------
  // ?view=a|b|c|d|d2, or keys 1–5 with ?dev: time of day, the takeoff demo run for a fixed number of seconds
  // (deterministic 120 Hz physics, J foils, demo conditions), the camera parked at a fixed pose relative to the
  // boat (LOOK.views), clouds pinned, then time frozen, so before/after shots match frame for frame. 0 or any
  // camera button lets it run again.
  const VIEW = { key: null, frozen: false, cam: null, preroll: false };
  const _vf = new THREE.Vector3(), _vs = new THREE.Vector3(), _vt = new THREE.Vector3();
  function placeViewCamera(c) {
    const h = S.heading, side = S.crew && S.crew.side < 0 ? -1 : 1;
    _vf.set(Math.cos(h), 0, -Math.sin(h));
    _vs.set(Math.sin(h), 0, Math.cos(h)).multiplyScalar(side);
    camera.position.copy(S.position).addScaledVector(_vf, -c.back).addScaledVector(_vs, c.side);
    camera.position.y = c.up;
    _vt.copy(S.position).addScaledVector(_vf, c.lookAhead);
    _vt.y = (S.ride || 0) + c.lookUp;
    camera.up.set(0, 1, 0);
    camera.lookAt(_vt);
    if (Number.isFinite(c.fov) && camera.fov !== c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
  }
  function releaseView() { VIEW.key = null; VIEW.cam = null; VIEW.frozen = false; }
  function jumpView(key) {
    const V = LOOK.views || {};
    const v = V[key];
    if (!v || key === 'states') return false;
    autoOnLoad = false;
    if (helm === 'auto' || pendingAuto) setHelm('manual', { quiet: true });
    cancelCourseManoeuvre();
    if (demoActive) stopDemo(false);
    ui.setTimeOfDay(applyLook(v.tod === 'night' ? 'night' : 'day'));
    sim.setControls({ foil: 'J' }); boat.setFoil('J'); ui.setFoil('J');
    VIEW.key = key; VIEW.cam = v.cam || null; VIEW.frozen = false; VIEW.preroll = true;
    rig.setPreset(v.camera || 'follow', { instant: true });   // also stops the opening shot
    ui.setCamera(v.camera || 'follow');
    demo.start(); demoActive = true;
    const secs = Number.isFinite((V.states || {})[v.state]) ? V.states[v.state] : 4;
    const h = 1 / 60;
    try { for (let i = 0, n = Math.round(secs / h); i < n; i++) tick(h); }   // nothing is drawn during the preroll
    finally { VIEW.preroll = false; }
    demo.stop(); demoActive = false; ui.setDriven(false); ui.setDemoState('idle');
    VIEW.frozen = true;
    clock.getDelta();
    ui.toast(`View ${key.toUpperCase()}: frozen for screenshots. Press 0 to let it run.`);
    return true;
  }

  // ---------- loop ----------
  // pass 01: the canvas must match the window exactly after any resize, phone rotation, address-bar slide or
  // DPR change (browser zoom, moving to another screen). Listeners: window resize, visualViewport resize,
  // orientationchange and a ResizeObserver on #stage; plus a cheap per-frame size check that catches anything else
  // (a strip of an older frame along the right/bottom edge was a buffer that kept its old size).
  let sizeKey = '';
  function resize() {
    const w = host.clientWidth || win.innerWidth || 1280, h = host.clientHeight || win.innerHeight || 800;
    sizeKey = `${w}x${h}@${win.devicePixelRatio || 1}`;
    if (isFn(renderer, 'setPixelRatio') && isFn(renderer, 'getPixelRatio') && renderer.getPixelRatio() !== pixelRatio()) renderer.setPixelRatio(pixelRatio());
    if (isFn(renderer, 'setSize')) renderer.setSize(w, h, false);
    if (renderer.domElement && renderer.domElement.style) {
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
    }
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    farCam.aspect = camera.aspect;
    farCam.updateProjectionMatrix();
    viewW = w; viewH = h;
    if (post && isFn(post, 'setSize')) safe('post.setSize', () => post.setSize(w, h));
  }
  if (isFn(win, 'addEventListener')) { win.addEventListener('resize', resize); win.addEventListener('orientationchange', () => raf(resize)); }
  if (win.visualViewport && isFn(win.visualViewport, 'addEventListener')) win.visualViewport.addEventListener('resize', resize);
  if (typeof win.ResizeObserver === 'function' && host && host.nodeType === 1) safe('ResizeObserver', () => new win.ResizeObserver(() => resize()).observe(host));
  function checkSize() {
    if (renderer.getPixelRatio && Math.abs(renderer.getPixelRatio() - pixelRatio()) > 0.01) resize();
  }
  resize();

  const clock = new THREE.Clock();
  const fly = { on: false, yaw: 0, pitch: 0, keys: { KeyW: 0, KeyA: 0, KeyS: 0, KeyD: 0, Space: 0, ShiftLeft: 0, ControlLeft: 0 } };
  const _fe = new THREE.Euler(0, 0, 0, 'YXZ');
  function flyTo(on) {
    fly.on = on; for (const k in fly.keys) fly.keys[k] = false;
    if (on) { _fe.setFromQuaternion(camera.quaternion, 'YXZ'); fly.yaw = _fe.y; fly.pitch = _fe.x; }
    else if (doc.pointerLockElement && doc.exitPointerLock) doc.exitPointerLock();
  }
  function flyStep(dt) {
    const k = fly.keys, sp = (k.ShiftLeft ? 200 : 10) * dt, sy = Math.sin(fly.yaw), cy = Math.cos(fly.yaw), sx = Math.sin(fly.pitch), cx = Math.cos(fly.pitch);
    const f = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0), r = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0), u = (k.Space ? 1 : 0) - (k.ControlLeft ? 1 : 0);
    camera.position.x += (-sy * cx * f + cy * r) * sp; camera.position.z += (-cy * cx * f - sy * r) * sp;   // W/S follow the view (pitch included), A/D strafe level
    camera.position.y += (sx * f + u) * sp;
    camera.quaternion.setFromEuler(_fe.set(fly.pitch, fly.yaw, 0, 'YXZ'));
    camera.updateMatrixWorld();
  }
  let teleAt = 0, hidden = false, wasAuto = false, keeperSeen = 0, keeperToastAt = -Infinity;
  if (doc && isFn(doc, 'addEventListener')) {
    doc.addEventListener('visibilitychange', () => { hidden = doc.hidden; clock.getDelta(); });
    // pass 5: W/A/S/D drive Manual mode (held keys; ignored while typing in a field)
    // creative fly cam (always in ?lab=1; localhost dev on F): WASD move along the view, Space up, Ctrl down, Shift super speed (20×), click to mouse-look, F back to the rig
    doc.addEventListener('keydown', (e) => {
      const tg = e.target && e.target.tagName;
      if (e.metaKey || e.altKey || tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT') return;
      if (e.code === 'KeyF' && !e.repeat && !e.ctrlKey && (LAB || FAST_DEV)) { flyTo(!fly.on); return; }
      const c = e.code.replace('Right', 'Left');   // right Shift/Ctrl count too
      if (!(c in fly.keys)) return;
      if (!fly.on && LAB) flyTo(true);
      if (fly.on) { fly.keys[c] = true; e.preventDefault(); }
    });
    doc.addEventListener('keyup', (e) => { const c = e.code.replace('Right', 'Left'); if (c in fly.keys) fly.keys[c] = false; });
    const cv = renderer.domElement;
    cv.addEventListener('click', () => { if (LAB && !fly.on) flyTo(true); if (fly.on && cv.requestPointerLock) cv.requestPointerLock(); });
    doc.addEventListener('mousemove', (e) => { if (fly.on && doc.pointerLockElement === cv) { fly.yaw -= e.movementX * 0.0022; fly.pitch = Math.max(-1.55, Math.min(1.55, fly.pitch - e.movementY * 0.0022)); } });
    const wasd = (down) => (e) => {
      if (fly.on || LAB) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = (e.key || '').toLowerCase();
      if (!(key in MAN.keys)) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (down && (helm === 'auto' || pendingAuto) && !demoActive) { if (!e.repeat) manualHint(); return; }
      if (helm !== 'manual' || demoActive) return;
      MAN.keys[key] = down;
      if (down) { autoOnLoad = false; e.preventDefault(); }
    };
    doc.addEventListener('keydown', wasd(true));
    doc.addEventListener('keyup', wasd(false));
    if (isFn(win, 'addEventListener')) win.addEventListener('blur', () => { for (const k in MAN.keys) MAN.keys[k] = false; });
    // G: one gybe now (the autopilot's manoeuvre; in Manual the helm comes back to you afterwards)
    doc.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'g' && e.key !== 'G')) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      gybeNow();
    });
    // C: cycle camera views (Follow -> Foil -> Helm -> Orbit)
    doc.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || fly.on || (e.key !== 'c' && e.key !== 'C')) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      const views = ['follow', 'bow', 'fpv', 'orbit'];
      const next = views[(views.indexOf(rig.preset) + 1) % views.length] || 'follow';
      releaseView();
      rig.setPreset(next);
      ui.setCamera(next);
      e.preventDefault();
    });
    // [ / ]: previous / next fantasy map; \: back to the lake
    doc.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.key !== '[' && e.key !== ']' && e.key !== '\\')) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (e.key === '\\') { if (fantasyOn()) pickFantasy(null); return; }
      const n = FANTASY_IDS.length, i = fantasyOn() ? FANTASY_IDS.indexOf(fantasy.id) : -1;
      pickFantasy(FANTASY_IDS[e.key === ']' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1]);
    });
  }
  function gybeNow() {
    if (demoActive || !course || !isFn(course, 'gybe')) return false;
    const started = safe('course.gybe', () => course.gybe());
    if (started && helm !== 'auto') ui.toast('Gybing: bearing away through dead downwind. The helm comes back to you after the carve.');
    return !!started;
  }

  // The two passes, drawn into whatever render target is bound: the screen, or post.js's composer input.
  // Far pass first without a shadow-map update (the near pass owns it), then a fresh depth buffer.
  // With shadows.js: the far pass refreshes only the shoreline map, and only when it is stale (its casters are the
  // layer-1 world: never the boat); the near pass refreshes only the boat map, with the world casters switched out.
  function drawScene() {
    renderer.clear(true, true, true);
    const sm = renderer.shadowMap.needsUpdate;
    const rigOn = !!(shadowRig && isFn(shadowRig, 'beginPass'));
    let farShadow = false;
    if (rigOn) { try { farShadow = !!shadowRig.beginPass('far'); } catch (e) { farShadow = false; } }
    renderer.shadowMap.needsUpdate = farShadow;
    // an HDRI background (only if the manifest asks for one) is drawn in the far pass alone, in place of the sky domes
    const bgx = isFn(env, 'iblBackground') ? env.iblBackground() : null;
    const bgState = bgx ? beginIblBackground(bgx) : null;
    try { renderer.render(scene, farCam); } finally {
      if (bgState) endIblBackground(bgState);
      if (rigOn) safe('shadowRig.endPass', () => shadowRig.endPass('far'));
    }
    renderer.shadowMap.needsUpdate = sm;
    renderer.clearDepth();
    if (rigOn) safe('shadowRig.beginPass', () => shadowRig.beginPass('near'));
    try { renderer.render(scene, camera); } finally { if (rigOn) safe('shadowRig.endPass', () => shadowRig.endPass('near')); }
  }

  function beginIblBackground(bg) {
    const domes = [o_.sky, o_.stars, atm && atm.sky].filter((d) => d && d.visible);
    const st = { bg: scene.background, bgi: scene.backgroundIntensity, domes };
    for (const d of domes) d.visible = false;
    scene.background = bg.texture;
    if (Number.isFinite(bg.intensity)) scene.backgroundIntensity = bg.intensity;
    return st;
  }
  function endIblBackground(st) {
    scene.background = st.bg; scene.backgroundIntensity = st.bgi;
    for (const d of st.domes) d.visible = true;
  }

  function tick(dt) {
    waves.update(dt, sim.ctl.tws * KT, -Math.PI / 2);   // wind from world +z: waves run toward -z
    const auto = autoSailing();
    if (wasAuto && !auto && helm === 'auto' && !demoActive) setHelm('manual', { quiet: true }); // course let go
    wasAuto = auto;
    manualStep(dt);   // pass 5: WASD + auto-trim
    if (LAB) { const st = sim.st; st.px = LAB.x; st.pz = LAB.z; st.u = 0; st.w = 0; }   // shortcut: a mooring that just holds x/z, waves still heave/pitch/roll it
    // course.update is a no-op in Manual unless a one-off gybe ('G') is in progress
    if (fantasyOn() && !demoActive && isFn(fantasy, 'steer')) fantasy.steer(sim);   // Dreaming River Drift mode: the river has the helm
    const fwind = fantasyOn() ? fantasy.windBegin(sim, dt) : null;   // fantasy maps: the map's wind field → this step's TWS / TWA
    const o = sim.advance(dt, demoActive ? demo.tick : course && !courseBroken && isFn(course, 'update') ? courseStep : null);
    if (fwind) fwind();
    if (fantasyOn() && isFn(fantasy, 'carry')) fantasy.carry(sim, dt);   // Dreaming River: the current carries the boat downstream
    buildState(o, dt);
    boat.group.position.copy(S.position);
    boat.group.quaternion.copy(S.quaternion);
    boat.update(S);
    if (isFn(boat, 'helmEye')) boat.helmEye(S, S.helm);
    if (isFn(boat, 'setFirstPerson')) boat.setFirstPerson(rig.preset === 'fpv' && !fly.on && !VIEW.key);
    if (fly.on) flyStep(dt); else rig.update(S, dt);
    if (!fly.on && fantasyOn() && fantasy.voyage && isFn(fantasy, 'camera')) fantasy.camera(camera, S, dt);   // Dreaming River: first person, drag to look
    if (VIEW.key && VIEW.cam) placeViewCamera(VIEW.cam);   // pass 01: screenshot views
    // slide the scenery first, so the water reads this frame's shore-field origin
    if (terrain) {
      terrain.update(camera, S.position, dt);
      const sh = terrain.shift;
      if (landmarks && sh && isFn(landmarks, 'setShift') && (sh.x !== lastShift.x || sh.z !== lastShift.z)) {
        lastShift.x = sh.x; lastShift.z = sh.z;
        landmarks.setShift(sh.x, sh.z);
        if (buoys) safe('buoys.setShift', () => buoys.setShift(sh.x, sh.z));
        if (isFn(env, 'setNightLights') && landmarks.nightLights) safe('env.setNightLights', () => env.setNightLights(nightSources(), sh));   // pass 3
      }
      // the shoreline shadow map is static between re-renders: a slide of the scenery makes it stale
      if (sh && (sh.x !== shadowShift.x || sh.z !== shadowShift.z)) {
        shadowShift.x = sh.x; shadowShift.z = sh.z;
        if (shadowRig && isFn(shadowRig, 'invalidate')) safe('shadowRig.invalidate', () => shadowRig.invalidate());
      }
    }
    env.update(S, camera);
    // after env.update (which aims its light at the boat): fit the sun's shadow camera round the rig.
    // env.moonDir is the direction env lights with (atm.sunDir by day, the moon at night).
    if (shadowRig) {
      const sd = env.moonDir && env.moonDir.isVector3 ? env.moonDir : atm && mode === 'day' ? atm.sunDir : null;
      try { shadowRig.update(S.position, sd, camera); } catch (e) {
        warn('shadowRig.update', e);
        safe('shadowRig.dispose', () => isFn(shadowRig, 'dispose') && shadowRig.dispose());   // gives env's light its own updates back
        if (isFn(env, 'setWideShadow')) safe('env.setWideShadow', () => env.setWideShadow(null));
        shadowRig = null;
      }
    }
    // day exposure follows the atmosphere's rig (it may retune it, e.g. with the sun or the clouds)
    if (mode === 'day' && atm && atm.rig && Number.isFinite(atm.rig.exposure) && renderer.toneMappingExposure !== atm.rig.exposure) {
      renderer.toneMappingExposure = atm.rig.exposure;
    }
    if (atm && isFn(atm, 'update')) atm.update(camera, VIEW.key ? 0 : undefined);
    safe('fw.update', () => fw.update({ camera, atm, terrain, post, mode }));   // firewatch prototype
    if (fantasyOn()) safe('fantasy.update', () => fantasy.update(S, camera, dt, { post }));   // after firewatch: the map's sky, lights, fog
    if (landmarks && isFn(landmarks, 'update')) landmarks.update(camera, dt, mode);
    if (buoys) safe('buoys.update', () => buoys.update(S.t ?? clock.elapsedTime, isFn(env, 'waterHeightAt') ? env.waterHeightAt : null));
    if (race) {
      const on = !fantasyOn();
      if (race.group.visible !== on) race.show(on);
      if (on) { raceClock += dt || 0; safe('race.update', () => race.update(S.position, terrain ? terrain.shift : null, raceClock)); }
    }
    // pass 4: conifer wrap/rim light follows the sun (by day) or the moon (night, faint and cool)
    if (terrain && terrain.treeLight) {
      const TL = terrain.treeLight, dayL = mode === 'day', sd = env.moonDir && env.moonDir.isVector3 ? env.moonDir : null;
      if (sd) TL.uTreeSun.value.copy(sd);
      TL.uTreeRimCol.value.setRGB(dayL ? 0.62 : 0.065, dayL ? 0.34 : 0.08, dayL ? 0.14 : 0.11);
      TL.uTreeWrap.value = dayL ? 0.4 : 0.24;
    }
    if (assets && isFn(assets, 'sync')) safe('assets.sync', () => assets.sync());   // glb trees follow the instanced forests
    if (VIEW.preroll) return o;   // pass 01: a screenshot view's preroll steps the sim and effects without drawing
    if (fantasyOn()) safe('fantasy.prepass', () => fantasy.prepass(camera));   // the lake water is hidden: its passes are skipped
    else {
      if (gpuT) gpuT.begin('refr');
      if (env.prepass) env.prepass(camera);
      if (gpuT) { gpuT.end(); gpuT.begin('planar'); }
      if (isFn(env, 'planarPass')) safe('env.planarPass', () => env.planarPass(camera));   // pass 4: planar water reflection
      if (gpuT) gpuT.end();
    }
    // far pass (no shadow-map update here: the near pass owns it)
    camera.updateMatrixWorld();
    farCam.position.copy(camera.position); farCam.quaternion.copy(camera.quaternion);
    if (farCam.fov !== camera.fov) { farCam.fov = camera.fov; farCam.updateProjectionMatrix(); }
    farCam.updateMatrixWorld();
    if (post && post.godraysOn && isFn(post, 'setGodraysSun')) {
      const sd = env.moonDir && env.moonDir.isVector3 ? env.moonDir : atm && mode === 'day' ? atm.sunDir : null;
      if (sd) post.setGodraysSun(sd);
    }
    renderer.setRenderTarget(null);
    if (gpuT) gpuT.begin('scene+post');
    if (post && post.enabled !== false) {
      try { post.render(drawScene); }
      catch (e) {
        warn('post.render failed; drawing without post-processing', e);
        post = null;
        renderer.setRenderTarget(null);
        drawScene();
      }
    } else drawScene();
    if (gpuT) { gpuT.end(); gpuT.poll(); }

    const t = now();
    freeSailEvents(o, t);
    if (stageClearAt !== null && t > stageClearAt && !demoActive) { ui.setStage(null); stageClearAt = null; }
    if (t - teleAt > 100) {
      teleAt = t;
      const lee = o.crew.side > 0 ? 0 : 1;
      ui.setTelemetry({
        speedKt: o.u / KT,
        rideCm: o.ride * 100,
        pitchDeg: o.pitch * R2D,
        rollDeg: -o.roll * o.crew.side * R2D,   // + = heeling to leeward
        liftPct: o.liftPct,
        ventilating: o.ventilating[lee],
        flying: o.flight > 0.99,
        flight: o.flight,
        rakeDeg: o.rake,
        autoRake: o.autoRake && Math.abs(o.rake - sim.ctl.rake) > 0.05,
        rudderDeg: o.rudderDeg, windKt: o.windKt, puff: o.puff, shiftDeg: o.windShiftDeg,
      });
      if (auto || (course && (course.gybeStage || course.keeping))) ui.setControls(pickControls(sim.ctl)); // autopilot/gybe/keeper moves sheets, heading, crew
      const kp = course && course.keeper;
      if (kp && kp.count !== keeperSeen) {
        // a gybe always says so; the step-by-step head-ups say it once per 20 s
        if (kp.count > keeperSeen && !auto && kp.mode && (kp.mode === 'gybe' || t - keeperToastAt > 20000)) {
          keeperToastAt = t;
          ui.toast(kp.mode === 'gybe' ? 'Shore ahead: gybing away. The helm is yours again after the carve.' : 'Shore ahead: heading up to keep clear.');
        }
        keeperSeen = kp.count;
      }
      if (auto) {
        const ph = `${course.phase}/${course.gybeEnd || ''}`;
        if (ph !== lastPhase) { lastPhase = ph; ui.setHelm('auto', phaseText(course.phase, course)); }
      }
    }
    return o;
  }

  // pass 4: frame-rate guard for the "RTX on" extras. Past the first 8 s (shader compiles), if the frame rate stays
  // under 45 fps for 3 s, the most expensive extra still on is switched off: SSAO first, then the planar reflection.
  const perf = { ema: 1 / 60, slow: 0, age: 0, fps: 60, dropped: [] };
  function perfGuard(d) {
    if (!(d > 0) || d > 0.5) return;
    // look pass 10: adaptive pixel ratio first. Over budget for holdS → step down by step (not below floor);
    // back up after a long stretch with headroom (vsync hides real headroom at 60 Hz, so also after 8 s under
    // budget, at most once per 10 s since the last step down, to avoid see-sawing)
    if (opts.adaptive !== false && !VIEW.key && !(AB.pr > 0)) {
      const A = LOOK.adaptive, ms = d * 1000, base = Math.min(win.devicePixelRatio || 1, Q.maxPixelRatio);
      adapt.t += d;
      adapt.over = ms > A.budgetMs ? adapt.over + d : Math.max(0, adapt.over - d);
      adapt.under = ms < A.headroomMs ? adapt.under + 2 * d : ms < A.budgetMs * 0.95 ? adapt.under + d : 0;
      const cur = pixelRatio();
      if (adapt.over > A.holdS && cur > prFloor + 1e-3 && perf.age > 3) {
        adapt.pr = Math.max(prFloor, cur - A.step); adapt.over = 0; adapt.under = 0; adapt.lastDown = adapt.t; adapt.steps++;
        resize(); return;
      }
      if (adapt.pr < base && adapt.under > 8 && adapt.t - adapt.lastDown > 10) {
        adapt.pr = adapt.pr + A.step >= base ? Infinity : adapt.pr + A.step; adapt.under = 0;
        resize();
      }
    }
    perf.age += d;
    perf.ema += (d - perf.ema) * 0.05;
    perf.fps = 1 / perf.ema;
    if (perf.age < 8) return;
    perf.slow = perf.fps < 45 ? perf.slow + d : Math.max(0, perf.slow - 0.5 * d);
    if (perf.slow < 3 || pixelRatio() > prFloor + 1e-3) return;   // look pass 10: resolution goes first
    perf.slow = 0; perf.ema = 1 / 60;
    // perf audit: shed the costliest extra still on (setAO never existed, so only the planar ever went before)
    if (post && isFn(post, 'setGodraysEnabled') && post.godraysOn) { post.setGodraysEnabled(false); perf.dropped.push('godrays'); }
    else if (isFn(env, 'setPlanar') && env.planarOn) { env.setPlanar(false); perf.dropped.push('planar'); }
    else if (post && isFn(post, 'setBloomEnabled') && post.bloomOn) { post.setBloomEnabled(false); perf.dropped.push('bloom'); }
  }
  // ?debug: a small overlay (fps, draw calls and triangles summed over every render of the frame, quality tier,
  // which extras are on, what the frame-rate guard dropped) and one console line every 5 s. Without the flag
  // nothing here runs and renderer.info keeps its default per-render reset.
  const dbg = /[?&]debug\b/.test(search) && renderer.info ? createDebugOverlay() : null;
  // perf audit: GPU time per pass in ?debug (EXT_disjoint_timer_query_webgl2: Chrome desktop / Android; not Safari).
  // Queries run back to back (WebGL allows one at a time) and are read a few frames later; values are 1 s averages.
  const gpuT = dbg ? createGpuTimer() : null;
  function createGpuTimer() {
    const gl = isFn(renderer, 'getContext') ? renderer.getContext() : null;
    const ext = gl && isFn(gl, 'getExtension') ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    if (!ext || !isFn(gl, 'createQuery')) return null;
    const pending = [], ms = {};
    let cur = null;
    return {
      begin(name) {
        if (cur || pending.length > 48) return;
        const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); cur = { name, q };
      },
      end() { if (!cur) return; gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(cur); cur = null; },
      poll() {
        const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
        while (pending.length && gl.getQueryParameter(pending[0].q, gl.QUERY_RESULT_AVAILABLE)) {
          const { name, q } = pending.shift();
          if (!disjoint) { const v = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; ms[name] = ms[name] == null ? v : ms[name] + (v - ms[name]) * 0.05; }
          gl.deleteQuery(q);
        }
      },
      text() { const k = Object.keys(ms); return k.length ? 'gpu ' + k.map((n) => `${n} ${ms[n].toFixed(1)}`).join(' / ') + ' ms' : 'gpu (waiting)'; },
    };
  }
  function createDebugOverlay() {
    renderer.info.autoReset = false;
    let el = null;
    if (doc && isFn(doc, 'createElement')) {
      el = doc.createElement('pre');
      el.id = 'fl-debug';
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;margin:0;padding:6px 8px;border-radius:6px;'
        + 'background:rgba(0,0,0,.62);color:#cfe;font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;pointer-events:none;white-space:pre';
      (doc.body || host).appendChild(el);
    }
    const last = { calls: 0, triangles: 0 };
    let drawnAt = -1e9, loggedAt = now();
    function extras() {
      return {
        planar: !!env.planarOn,
        bloom: !!(post && post.enabled && post.bloom),
        shoreShadow: !!(shadowRig && shadowRig.wide),
        refraction: !!(env.stats && env.stats.refraction),
      };
    }
    function line() {
      const x = extras();
      const on = Object.keys(x).filter((k) => x[k]).join(' ') || 'none';
      const o = sim.out || {}, lv = o.liftVert > 1 ? o.liftVert : 0;
      const rud = lv && Number.isFinite(o.liftRudder) ? `${((o.liftRudder / lv) * 100).toFixed(0)}%` : '-';
      return `fps ${perf.fps.toFixed(0)} | calls ${last.calls} | tris ${last.triangles} | tier ${tier} pr ${pixelRatio().toFixed(2)} | ${gpuT ? gpuT.text() : 'gpu timer n/a'} | extras ${on} | dropped ${perf.dropped.join(' ') || 'none'} | rudder lift ${rud}`;
    }
    return {
      begin() { renderer.info.reset(); },
      end() {
        last.calls = renderer.info.render.calls; last.triangles = renderer.info.render.triangles;
        const t = now();
        if (el && t - drawnAt > 250) { drawnAt = t; el.textContent = line().split(' | ').join('\n'); }
        if (t - loggedAt >= 5000) { loggedAt = t; console.log('[foil-lab debug] ' + line()); }
      },
      get last() { return last; }, extras, line,
    };
  }
  // pass 01: dev perf meter (?dev or ?perf; ?debug has the fix list's overlay above) and view keys (1–5 = A, B, C, D, D2; 0 = run again)
  const meter = (FLAGS.perf || (FLAGS.dev && !dbg)) && LOOK.dev.perfMeter
    ? createPerfMeter({ win, doc, renderer, LOOK, extra: () => `${tier}${perf.dropped.length ? ' −' + perf.dropped.join(' −') : ''}${VIEW.key ? '  view ' + VIEW.key.toUpperCase() : ''}` })
    : null;
  // always-on FPS counter (top-left); P toggles it. The full dev meter (?dev / ?perf) replaces it.
  const fpsEl = !meter && doc && doc.body ? doc.createElement('div') : null;
  const fpsC = { acc: 0, n: 0 };
  if (fpsEl) {
    fpsEl.style.cssText = 'position:fixed;left:8px;top:8px;z-index:40;pointer-events:none;font:12px/1.3 ui-monospace,monospace;color:#e9f1ff;background:rgba(3,6,13,.6);padding:3px 7px;border-radius:5px;';
    fpsEl.textContent = '-- fps'; doc.body.appendChild(fpsEl);
    doc.addEventListener('keydown', (e) => { const tg = e.target && e.target.tagName; if (e.code === 'KeyP' && !e.repeat && !e.ctrlKey && !e.metaKey && tg !== 'INPUT' && tg !== 'TEXTAREA' && tg !== 'SELECT') fpsEl.hidden = !fpsEl.hidden; });
  }
  if (doc && isFn(doc, 'addEventListener') && FLAGS.dev && LOOK.dev.viewKeys) {
    const KEYS = { 1: 'a', 2: 'b', 3: 'c', 4: 'd', 5: 'd2' };
    doc.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (e.key === '0') { if (VIEW.key) { releaseView(); ui.toast('View released: running again.'); } return; }
      if (KEYS[e.key]) safe('jumpView', () => jumpView(KEYS[e.key]));
    });
  }
  function frame() {
    raf(frame);
    if (hidden) return;
    const d = clock.getDelta();
    checkSize();
    if (renderer.info && isFn(renderer.info, 'reset')) renderer.info.reset();
    perfGuard(d);
    if (dbg) dbg.begin();
    tick(VIEW.frozen ? 0 : Math.min(d, 0.1));
    if (dbg) dbg.end();
    if (meter) meter.update(d);
    else if (fpsEl && d > 0) { fpsC.acc += d; fpsC.n++; if (fpsC.acc >= 0.5) { fpsEl.textContent = `${Math.round(fpsC.n / fpsC.acc)} fps`; fpsC.acc = fpsC.n = 0; } }
  }
  if (opts.loop !== false) {
    // Start once the initial scene's shaders have compiled behind the veil. Atmosphere, terrain,
    // landmarks, course, shadows and post-processing stream in afterwards; `ready` still gates
    // screenshot views, fantasy-map startup and lab setup below.
    const vl = win.FoilLabVeil;
    if (vl) vl.hold = true;
    let started = false;
    const go = () => {
      if (started) return; started = true;
      if (vl) vl.hold = false;
      frame();
      raf(() => raf(() => { if (ui.hideVeil) ui.hideVeil(); if (vl && vl.hide) vl.hide(); }));
    };
    const compile = isFn(renderer, 'compileAsync')
      ? Promise.resolve()
          .then(() => renderer.compileAsync(scene, camera))
          .then(() => renderer.compileAsync(scene, farCam))
      : Promise.resolve();
    compile.then(go, go);
  }
  // ?view=a…: wait for the optional modules (sky, terrain, shadows, post) so the frame is the finished look
  if (FLAGS.view && LOOK.views && LOOK.views[FLAGS.view]) ready.then(() => safe('jumpView', () => jumpView(FLAGS.view)));
  const startMap = fantasyFromURL(win);   // ?map=<id>: start in a fantasy map
  if (startMap && !LAB) ready.then(() => pickFantasy(startMap));
  if (LAB) ready.then(() => {
    autoOnLoad = false; MAN.autoTrim = false;
    sim.reset({ ...sim.ctl, mainSheet: 0, jibSheet: 0, crewMode: 'tramp', u0: 0, px: LAB.x, pz: LAB.z });
    ui.setControls(pickControls(sim.ctl));
    rig.setPreset('follow', { instant: true }); ui.setCamera('follow');
    let saved = null;
    try { saved = JSON.parse(win.sessionStorage.getItem('fl-lab-cam') || 'null'); } catch (_e) { /* no storage */ }
    if (saved && Number.isFinite(saved.yaw)) { camera.position.fromArray(saved.p); fly.on = true; fly.yaw = saved.yaw; fly.pitch = saved.pitch; }   // back where the fly cam was before a full reload
    win.addEventListener('beforeunload', () => { try { win.sessionStorage.setItem('fl-lab-cam', JSON.stringify(fly.on ? { p: camera.position.toArray(), yaw: fly.yaw, pitch: fly.pitch } : null)); } catch (_e) { /* no storage */ } });
    // hot water reload: poll Last-Modified of the files this page loaded. Saving look.js (water/reflection/foam/haze
    // sections) or env.js / waterOptics.js merges the new values into the live LOOK and swaps the water shader in place:
    // no terrain rebuild. Anything else (terrain, lakebed, flora, app code) still needs a full reload.
    const HOT = ['depthWater', 'water', 'reflection', 'foam', 'dayCalm', 'haze', 'glintHDR', 'waterChop', 'underwater', 'spray'];
    const files = [...new Set([win.location.pathname, ...performance.getEntriesByType('resource').map((e) => e.name)
      .filter((n) => n.startsWith(win.location.origin) && /\.(js|css|json|glsl)$/.test(new URL(n).pathname))])];
    const seen = new Map(), O = win.location.origin, plain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v.isColor);
    const merge = (dst, src) => { for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k]; for (const k of Object.keys(src)) { if (plain(src[k]) && plain(dst[k])) merge(dst[k], src[k]); else dst[k] = src[k]; } };
    const hotSwap = async (changed) => {
      const t = Date.now(), name = (f) => new URL(f, O).pathname.split('/').pop();
      if (changed.some((f) => name(f) === 'look.js')) {
        const nl = (await import(`./look.js?t=${t}`)).LOOK;
        const sig = (o, k) => JSON.stringify(o[k]);
        if (Object.keys({ ...nl, ...LOOK }).some((k) => !HOT.includes(k) && sig(nl, k) !== sig(LOOK, k))) return false;
        merge(LOOK, nl);
      }
      // env.js re-evaluated from source with its imports pinned to the live modules (waterOptics fresh), only to read the new shader text
      const src = (await (await fetch('./env.js', { cache: 'reload' })).text()).replace(/from '\.\/([\w.]+)'/g, (_m, f) => `from '${O}/${f}${f === 'waterOptics.js' ? '?t=' + t : ''}'`);
      const mod = await import(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      const m = env.waterMat, fs = m.defines.WATER_LITE !== undefined ? mod.WATER_SHADERS.fsLite : m.defines.WATER_LOW !== undefined ? mod.WATER_SHADERS.fsLow : mod.WATER_SHADERS.fs;
      if (m.fragmentShader !== fs || m.vertexShader !== mod.WATER_SHADERS.vs) { m.fragmentShader = fs; m.vertexShader = mod.WATER_SHADERS.vs; m.needsUpdate = true; }
      env.refreshLook(); applyLook(mode);
      return true;
    };
    const poll = async () => {
      if (doc.hidden) { win.setTimeout(poll, 1500); return; }
      const changed = [];
      await Promise.all(files.map(async (f) => {
        try { const m = (await fetch(f, { method: 'HEAD', cache: 'no-store' })).headers.get('last-modified'); if (seen.has(f) && m && seen.get(f) !== m) changed.push(f); seen.set(f, m); } catch (_e) { /* server busy: next poll */ }
      }));
      if (!changed.length) { win.setTimeout(poll, 1500); return; }
      const hot = changed.every((f) => /\/(look|env|waterOptics)\.js$/.test(f));
      if (hot) { try { if (await hotSwap(changed)) { console.log('[lab] water hot-swapped'); win.setTimeout(poll, 1500); return; } } catch (e) { console.warn('[lab] hot swap failed, reloading', e); } }
      await Promise.all(changed.map((f) => fetch(f, { cache: 'reload' }).catch(() => null)));
      win.location.reload();
    };
    win.setTimeout(poll, 1500);
  });

  const handle = {
    scene, camera, farCam, renderer, env, boat, sim, rig, ui, waves, ready, tick, applyLook, setHelm, gybeNow,
    get atmosphere() { return atm; }, get terrain() { return terrain; }, get landmarks() { return landmarks; },
    get course() { return course; }, get helm() { return helm; }, get mode() { return mode; },
    get demoActive() { return demoActive; },
    get perf() { return perf; }, debug: dbg, jumpView, releaseView, get view() { return VIEW.key; },
    get post() { return post; }, get shadowRig() { return shadowRig; }, get buoys() { return buoys; }, get fantasy() { return fantasy; },
    quality: Q.choice, tier, assetsReady, get assets() { return assets; },
  };
  if (browserRun) win.__FOILLAB_APP = handle;
  return handle;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !globalThis.__FOILLAB_NO_AUTOSTART) {
  try { if (!window.__FOILLAB_APP) window.__FOILLAB_APP = start(); } catch (e) { console.error(e); fail('The simulator failed to start: ' + (e && e.message ? e.message : e)); }
}
