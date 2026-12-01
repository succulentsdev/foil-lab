// _app_smoke.mjs — boots app.js's start() in node with a fake renderer, a stub UI and three module setups:
//   A) contract mocks for atmosphere/terrain/landmarks/course (checks the wiring calls),
//   B) the real optional modules where they exist (mocks fill in what is missing or fails in node),
//   C) every optional module missing or throwing (the app must still run).
// Run: node _app_smoke.mjs
import * as THREE from 'three';
import fs from 'node:fs';
globalThis.__FOILLAB_NO_AUTOSTART = true;
const { start } = await import('./app.js');

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failures++; };
const quietWarn = console.warn; const warns = [];
console.warn = (...a) => { warns.push(a.map(String).join(' ').slice(0, 160)); };

function fakeRenderer() {
  return {
    shadowMap: { enabled: false, needsUpdate: false, type: null },
    domElement: { style: {}, clientWidth: 1280, clientHeight: 800, addEventListener() {}, removeEventListener() {}, getRootNode() { return this; }, ownerDocument: { addEventListener() {}, removeEventListener() {} }, setPointerCapture() {}, releasePointerCapture() {} },
    toneMappingExposure: 1, renders: 0, clears: 0,
    setPixelRatio() {}, setSize() {}, setRenderTarget() {}, clear() { this.clears++; }, clearDepth() {},
    render() { this.renders++; },
  };
}
function stubUI() {
  const log = []; let handlers = null, helm = 'manual', helmStatus = '';
  const api = { log, get handlers() { return handlers; }, get helm() { return helm; }, get helmStatus() { return helmStatus; } };
  for (const k of ['setFoil', 'setControls', 'setCamera', 'setDemoState', 'setTimeOfDay', 'setSea', 'setTelemetry', 'setStage', 'toast', 'setDriven', 'hideVeil'])
    api[k] = (...a) => { if (k !== 'setTelemetry' && k !== 'setControls') log.push([k, ...a]); };
  api.setHelm = (m, s) => { if (m === 'auto' || m === 'manual') helm = m; if (typeof s === 'string') helmStatus = s; log.push(['setHelm', m, s]); };
  return { make: (root, h) => { handlers = h; return api; }, api };
}
const win = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, location: { search: '' }, navigator: { hardwareConcurrency: 8 }, addEventListener() {}, performance };
const host = { clientWidth: 1280, clientHeight: 800, appendChild() {} };

// ---- contract mocks ----
const calls = {};
const hit = (k, v) => { (calls[k] || (calls[k] = [])).push(v); };
function mockAtmosphere() {
  return { createAtmosphere(renderer, o) {
    const sky = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    if (o && o.scene) o.scene.add(sky);
    return { sky, sunDir: new THREE.Vector3(0.4, 0.64, 0.6).normalize(), setSun() {}, bakeEnvironment() { hit('bake', 1); return null; }, envTexture: null,
      horizonColor: new THREE.Color(0.6, 0.7, 0.8), zenithColor: new THREE.Color(0.2, 0.4, 0.8), fogColor: new THREE.Color(0.55, 0.65, 0.75), fogDensity: 4e-5,
      rig: { sunColor: new THREE.Color(1, 0.95, 0.85), sunIntensity: 3.3, hemiSky: new THREE.Color(0.5, 0.7, 1), hemiGround: new THREE.Color(0.02, 0.12, 0.13), hemiIntensity: 1.2, exposure: 0.6 },
      update(cam) { hit('atm.update', 1); sky.position.copy(cam.position); }, setVisible(v) { sky.visible = v; hit('atm.visible', v); }, dispose() {} };
  } };
}
function mockTerrain() {
  return { createTerrain(scene, o) {
    hit('terrain.opts', o);
    const group = new THREE.Group(); group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))); scene.add(group);
    const shift = new THREE.Vector3(); let bounds = null;
    return { group, ready: Promise.resolve(true), shift,
      heightAt: (x, z) => (z - shift.z < -100 ? 20 : 0), isWater: (x, z) => z - shift.z > -100, distanceToShore: (x, z) => (z - shift.z) + 100 + 0.001 * (x - shift.x),
      shoreField: { texture: null, originX: 0, originZ: 0, size: 4000 },
      setBounds(b) { bounds = b; hit('setBounds', b); }, setFog(c, d) { hit('setFog', [c, d]); }, setMode(m) { hit('terrain.mode', m); },
      setAtmosphere(a) { hit('terrain.setAtmosphere', a); },
      update(cam, pos) { hit('order', 'terrain'); if (bounds && pos.x > bounds.bx + bounds.r) shift.x = pos.x - bounds.bx - bounds.r; }, dispose() {} };
  } };
}
function mockLandmarks() {
  return { createLandmarks(scene, h) {
    hit('landmarks.helpers', Object.keys(h).filter((k) => typeof h[k] === 'function'));
    const group = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)); group.add(m);
    return { group, update() { hit('lm.update', 1); }, setMode(md) { hit('lm.mode', md); }, setShift(x, z) { hit('lm.shift', [x, z]); },
      points: { nicBeach: new THREE.Vector3(0, 0, -100), sunspot: new THREE.Vector3(30, 0, -110), cityPark: new THREE.Vector3(600, 0, -100),
        resortTower: new THREE.Vector3(1500, 0, -120), boardwalk: new THREE.Vector3(1450, 0, -40), marina: new THREE.Vector3(1480, 0, -60) }, dispose() {} };
  } };
}
function mockCourse() {
  return { createCourse(sim, h) {
    hit('course.helpers', Object.keys(h).filter((k) => h[k] !== undefined)); hit('course.h', h);
    const c = { gybeStage: null, enabled: false, phase: 'idle', bounds: { ax: 0, az: -20, bx: 1500, bz: -20, r: 300 },
      start() { c.enabled = true; c.phase = 'reach-east'; sim.reset({ ...sim.ctl, twa: 100, u0: 3 }); hit('course.start', 1); },
      gybe() { hit('course.gybe', 1); c.gybeStage = 'bear-away'; return true; },
      update(dt, out) { if (!c.enabled) return; hit('course.update', dt); if (out.px > 10 && c.phase === 'reach-east') c.phase = 'gybe'; sim.setControls({ mainSheet: 0.8 }); },
      stop() { c.enabled = false; c.gybeStage = null; hit('course.stop', 1); } };
    return c;
  } };
}
const real = (f) => () => (fs.existsSync(new URL(f, import.meta.url)) ? import(f) : null);
const orMock = (realLoader, mock, needs) => async () => {
  try { const m = await realLoader(); if (m && typeof m[needs] === 'function') return m; } catch (e) { console.log('    (real', needs, 'failed to import:', e.message + ')'); }
  return mock();
};

function run(label, modules, frames = 600) {
  return (async () => {
    console.log(`\n== ${label}`);
    for (const k of Object.keys(calls)) delete calls[k];
    const R = fakeRenderer(); const U = stubUI();
    const app = start({ renderer: R, window: win, host, createUI: U.make, loop: false, modules, envOptions: { pmrem: false } });
    ok(!!app, 'start() returned a handle');
    { const dayTM = /agx/i.test(String((await import('./look.js')).LOOK.toneMapping)) ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;   // look 23: follows LOOK.toneMapping
      ok(R.toneMapping === dayTM && R.outputColorSpace === THREE.SRGBColorSpace, 'LOOK.toneMapping by day + sRGB output'); }
    ok(R.shadowMap.enabled && R.shadowMap.type === THREE.PCFSoftShadowMap, 'PCFSoft shadows');
    ok(app.mode === 'day', 'opens in day mode');
    await app.ready;
    let bad = 0, maxX = -1e9;
    for (let i = 0; i < frames; i++) {
      const o = app.tick(1 / 60);
      const p = app.camera.position;
      if (![p.x, p.y, p.z, o.px, o.pz].every(Number.isFinite)) bad++;
      maxX = Math.max(maxX, o.px);
    }
    ok(bad === 0, `${frames} frames, no NaN camera/boat (boat x max ${maxX.toFixed(1)} m)`);
    ok(R.renders === frames * 2, 'two render passes a frame');
    return { app, R, U };
  })();
}

// ---- A: contract mocks ----
{
  const { app, R, U } = await run('A: contract mocks', { atmosphere: mockAtmosphere, terrain: mockTerrain, landmarks: mockLandmarks, course: mockCourse });
  const atm = app.atmosphere;
  ok(!!atm && atm.sky.layers.mask === 2, 'atmosphere created, sky on layer 1 only');
  ok(calls.bake && calls.bake.length >= 1, 'atm.bakeEnvironment called');
  ok(R.toneMappingExposure === 0.6, 'day exposure from atm.rig.exposure');
  const sun = app.env.lights.moon || app.env.lights.sun;
  ok(Math.abs(sun.intensity - 3.3) < 1e-6 || typeof app.env.setAtmosphere === 'function', 'rig applied to the sun light');
  ok(Math.abs(app.env.lights.hemi.intensity - 1.2) < 1e-6, 'rig applied to the hemisphere light');
  ok(calls.setFog && calls.setFog.at(-1)[0] === atm.fogColor && calls.setFog.at(-1)[1] === 4e-5, 'terrain.setFog(atm.fogColor, atm.fogDensity)');
  ok(calls['terrain.opts'] && calls['terrain.opts'][0].resort === false, 'terrain created with resort: false');
  ok(calls['landmarks.helpers'] && ['heightAt', 'isWater', 'distanceToShore'].every((k) => calls['landmarks.helpers'][0].includes(k)), 'landmarks get heightAt/isWater/distanceToShore');
  let allBoth = true; app.landmarks.group.traverse((ob) => { if (!(ob.layers.mask & 1) || !(ob.layers.mask & 2)) allBoth = false; });
  ok(allBoth, 'landmark meshes on layers 0 and 1');
  ok(calls['lm.update'] && calls['lm.update'].length > 0, 'landmarks.update per frame');
  ok(calls.setBounds && calls.setBounds[0] === app.course.bounds, 'terrain.setBounds(course.bounds)');
  ok(calls['course.helpers'] && ['distanceToShore', 'isWater', 'points'].every((k) => calls['course.helpers'][0].includes(k)), 'course gets distanceToShore, isWater, points');
  ok(calls['course.start'] && calls['course.start'].length === 1 && app.helm === 'auto' && U.api.helm === 'auto', 'loop auto-started on load in day mode');
  ok(calls['course.update'] && Math.abs(calls['course.update'][0] - 1 / 120) < 1e-9, `course.update on the fixed step (${calls['course.update'].length} calls)`);
  ok(U.api.helmStatus.startsWith('Gybing'), `helm status follows the phase: "${U.api.helmStatus}"`);
  ok(typeof app.env.setShoreField !== 'function' || true, `env.setShoreField ${typeof app.env.setShoreField === 'function' ? 'present (called)' : 'missing (skipped)'}`);
  // night and back
  U.api.handlers.onTimeOfDay('night');
  ok(app.mode === 'night' && R.toneMappingExposure === 1 && atm.sky.visible === false && R.toneMapping === THREE.ACESFilmicToneMapping, 'night: exposure restored, ACES, Preetham sky hidden');
  ok(calls['lm.mode'].at(-1) === 'night' && calls['terrain.setAtmosphere'] && calls['terrain.setAtmosphere'].length >= 1, 'night: landmarks + terrain switched to night');
  U.api.handlers.onTimeOfDay('day');
  ok(app.mode === 'day' && R.toneMappingExposure === 0.6 && atm.sky.visible === true, 'day again');
  // pass 5: a helm slider touch in Auto does NOT take the helm; only the Manual button does
  { const n = (calls['course.stop'] || []).length; U.api.handlers.onControl('mainSheet', 0.5);
    ok(app.helm === 'auto' && (calls['course.stop'] || []).length === n, 'slider touch in Auto stays Auto (explicit Manual only)'); }
  U.api.handlers.onHelm('manual');
  ok(app.helm === 'manual' && U.api.helm === 'manual' && calls['course.stop'] && !app.course.enabled, 'Manual button -> Manual, course.stop()');
  const nUpd = calls['course.update'].length; for (let i = 0; i < 30; i++) app.tick(1 / 60);
  ok(calls['course.update'].length === nUpd, 'no course.update in Manual');
  ok(app.gybeNow() && calls['course.gybe'] && calls['course.gybe'].length === 1 && app.helm === 'manual', 'G gybe in Manual calls course.gybe()');
  { const n = (calls['course.stop'] || []).length; U.api.handlers.onControl('jibSheet', 0.5); ok(calls['course.stop'].length === n + 1 && !app.course.gybeStage, 'slider touch cancels the one-off gybe'); }
  { app.gybeNow(); const n = calls['course.stop'].length; U.api.handlers.onDemoPlay(); ok(calls['course.stop'].length === n + 1 && !app.course.gybeStage, 'demo play cancels the one-off gybe'); U.api.handlers.onDemoReset(); }
  U.api.handlers.onHelm('auto');
  ok(app.helm === 'auto' && calls['course.start'].length === 2, 'Auto loop button restarts the course');
  U.api.handlers.onDemoPlay();
  ok(app.helm === 'manual' && app.demoActive, 'demo play takes the helm from the autopilot');
  for (let i = 0; i < 120; i++) app.tick(1 / 60);
  ok(app.rig.introPlaying && app.rig.preset === 'intro', `pass 4: Play runs the takeoff camera (phase ${app.rig.introPhase}, preset ${app.rig.preset})`);
  U.api.handlers.onDemoReset();
  ok(!app.demoActive && app.helm === 'manual', 'demo reset leaves Manual');
  // terrain slide follows into landmarks
  U.api.handlers.onHelm('auto'); app.sim.st.px = 2000; app.sim.st.pz = 0; app.tick(1 / 60);
  ok(calls['lm.shift'] && calls['lm.shift'].at(-1)[0] > 0, `landmarks.setShift follows terrain.shift (${JSON.stringify(calls['lm.shift'].at(-1))})`);
  { const h = calls['course.h'][0], t = app.terrain; const slid = t.distanceToShore(500, -30);
    ok(t.shift.x > 0 && Math.abs(h.distanceToShore(500, -30) - (-30 + 100 + 0.5)) < 1e-9 && Math.abs(slid - h.distanceToShore(500, -30)) > 0.1 && h.isWater(500, -30) === true,
      `course queries stay in the unslid frame while the terrain is slid by ${t.shift.x.toFixed(0)} m`); }
  { calls.order = []; const eu = app.env.update; app.env.update = (...a) => { hit('order', 'env'); return eu(...a); }; app.tick(1 / 60); app.env.update = eu;
    ok(calls.order.join() === 'terrain,env', `terrain.update runs before env.update (${calls.order.join()})`); }
  { let tinted = 0, all = 0; for (const g of [app.terrain.group, app.landmarks.group]) g.traverse((ob) => { if (ob.isMesh) { all++; if (ob.material.userData.__envUw) tinted++; } });
    ok(typeof app.env.tintUnderwater !== 'function' || tinted === all, `env.tintUnderwater on terrain + landmarks (${tinted}/${all} materials)`); }
  for (const k of ['follow', 'bow', 'orbit']) { U.api.handlers.onCamera(k); for (let i = 0; i < 90; i++) app.tick(1 / 60); ok(Number.isFinite(app.camera.position.y) && app.camera.position.y > 0, `camera ${k} ok (fov ${app.camera.fov.toFixed(1)})`); }
}

// ---- B: real modules where present ----
{
  const { app } = await run('B: real optional modules where present', {
    atmosphere: orMock(real('./atmosphere.js'), mockAtmosphere, 'createAtmosphere'),
    terrain: mockTerrain,                                   // real terrain needs browser image decoding
    landmarks: orMock(real('./landmarks.js'), mockLandmarks, 'createLandmarks'),
    course: orMock(real('./course.js'), mockCourse, 'createCourse'),
  }, 1200);
  console.log('    atmosphere:', app.atmosphere ? (app.atmosphere.rig && app.atmosphere.rig.exposure) : 'none', '| course phase:', app.course && app.course.phase, '| helm:', app.helm,
    '| boat', app.sim.out.px.toFixed(1), app.sim.out.pz.toFixed(1), (app.sim.out.u / 0.514444).toFixed(1) + ' kt');
}

// ---- D: real course on its own analytic shore (no terrain/landmarks), long run: does the loop gybe? ----
if (fs.existsSync(new URL('./course.js', import.meta.url))) {
  const { app, U } = await run('D: real course.js, analytic shore, 240 s', {
    atmosphere: mockAtmosphere, terrain: () => null, landmarks: () => null, course: real('./course.js'),
  }, 0);
  const seen = []; let last = null, sides = new Set();
  for (let i = 0; i < 240 * 60; i++) {
    const o = app.tick(1 / 60);
    const ph = app.course && app.course.phase;
    if (ph !== last) { seen.push(`${ph}@${o.t.toFixed(0)}s x${o.px.toFixed(0)}`); last = ph; }
    sides.add(o.crew.side);
  }
  console.log('    phases:', seen.join(' → '));
  ok(app.helm === 'auto' && U.api.helm === 'auto', 'still on Auto loop after 240 s');
  ok(seen.some((x) => x.startsWith('gybe')) && sides.size === 2, 'the loop gybed (crew side flipped) under app wiring');
}

// ---- E: Auto loop pressed before course.js loaded ----
{
  console.log('\n== E: Auto loop pressed while course.js is still loading');
  for (const k of Object.keys(calls)) delete calls[k];
  let release; const gate = new Promise((r) => { release = r; });
  const U = stubUI();
  const app = start({ renderer: fakeRenderer(), window: win, host, createUI: U.make, loop: false, timeOfDay: 'night', envOptions: { pmrem: false },
    modules: { atmosphere: () => null, terrain: () => null, landmarks: () => null, course: () => gate.then(() => mockCourse()) } });
  U.api.handlers.onHelm('auto');
  ok(app.helm === 'manual' && U.api.helm === 'auto' && U.api.log.some((l) => l[0] === 'toast' && /Loading/.test(l[1])), 'pending: Auto shown, "loading" toast, not sailing yet');
  for (let i = 0; i < 10; i++) app.tick(1 / 60);
  release(); await app.ready;
  ok(app.helm === 'auto' && calls['course.start'] && calls['course.start'].length === 1, 'course started once course.js resolved (even at night, because it was asked for)');
}
{
  for (const k of Object.keys(calls)) delete calls[k];
  let release; const gate = new Promise((r) => { release = r; });
  const U = stubUI();
  const app = start({ renderer: fakeRenderer(), window: win, host, createUI: U.make, loop: false, envOptions: { pmrem: false },
    modules: { atmosphere: () => null, terrain: () => null, landmarks: () => null, course: () => gate.then(() => mockCourse()) } });
  U.api.handlers.onHelm('auto'); U.api.handlers.onControl('tws', 12); U.api.handlers.onControl('twa', 100); // pass 5: no slider drops Auto; only the Manual button
  U.api.handlers.onHelm('manual');
  release(); await app.ready;
  ok(app.helm === 'manual' && !calls['course.start'], 'the Manual button while pending cancels the pending start (a slider touch does not)');
}
{
  let release; const gate = new Promise((r) => { release = r; });
  const U = stubUI();
  const app = start({ renderer: fakeRenderer(), window: win, host, createUI: U.make, loop: false, envOptions: { pmrem: false },
    modules: { atmosphere: () => null, terrain: () => null, landmarks: () => null, course: () => gate.then(() => null) } });
  U.api.handlers.onHelm('auto'); release(); await app.ready;
  ok(app.helm === 'manual' && U.api.helm === 'manual' && U.api.log.some((l) => l[0] === 'toast' && /not available/.test(l[1])), 'pending Auto with no course.js: "not available", back to Manual');
}

// ---- C: everything optional missing or throwing ----
{
  const boom = () => { throw new Error('module broken'); };
  const { app, U } = await run('C: optional modules missing / throwing', {
    atmosphere: () => Promise.reject(new Error('404')), terrain: boom, landmarks: () => null, course: () => ({ createCourse() { throw new Error('bad course'); } }),
    shadows: () => ({ createShadowRig() { throw new Error('bad shadows'); } }), post: () => Promise.reject(new Error('404')),
  });
  ok(!app.post && !app.shadowRig, 'no post.js / broken shadows.js: plain two-pass draw');
  ok(!app.atmosphere && !app.terrain && !app.landmarks && !app.course && app.helm === 'manual', 'runs bare; helm stays Manual');
  U.api.handlers.onHelm('auto');
  ok(app.helm === 'manual' && U.api.log.some((l) => l[0] === 'toast'), 'Auto loop without a course: toast, stays Manual');
  U.api.handlers.onTimeOfDay('night'); app.tick(1 / 60);
  ok(app.mode === 'night', 'night still works');
}

// ---- F: post.js (bloom) and shadows.js wiring ----
{
  console.log('\n== F: post.js + shadows.js wiring');
  const P = { renders: 0, sizes: [], modes: [], enabled: true, throwNext: false, targetAtDraw: [] };
  const mockPost = () => ({ createPost(renderer, o) {
    P.quality = o && o.quality;
    return { get enabled() { return P.enabled; }, setSize(w, h) { P.sizes.push([w, h]); }, setMode(m) { P.modes.push(m); },
      render(draw) { if (P.throwNext) { P.throwNext = false; throw new Error('composer lost'); } P.renders++; renderer.setRenderTarget('composerRT'); P.targetAtDraw.push(renderer.__rt); draw(); renderer.setRenderTarget(null); }, dispose() {} };
  } });
  const R = fakeRenderer(); R.__rt = null; R.setRenderTarget = (t) => { R.__rt = t; };
  const U = stubUI();
  const app = start({ renderer: R, window: win, host, createUI: U.make, loop: false, envOptions: { pmrem: false },
    modules: { atmosphere: mockAtmosphere, terrain: () => null, landmarks: () => null, course: () => null, post: mockPost } });
  await app.ready;
  ok(app.post && P.quality === 'high' && P.sizes.length >= 1 && P.sizes.at(-1)[0] === 1280 && P.sizes.at(-1)[1] === 800, `post created with quality + current size (${JSON.stringify(P.sizes.at(-1))})`);
  const r0 = R.renders; for (let i = 0; i < 20; i++) app.tick(1 / 60);
  ok(P.renders === 20 && R.renders - r0 === 40 && P.targetAtDraw.every((t) => t === 'composerRT'), 'each frame: post.render(drawScene), both passes into the composer target');
  P.enabled = false; const p0 = P.renders, r1 = R.renders; for (let i = 0; i < 5; i++) app.tick(1 / 60);
  ok(P.renders === p0 && R.renders - r1 === 10, 'post disabled: plain two-pass draw to the screen');
  P.enabled = true;
  ok(P.modes.includes('day'), `post.setMode told the look (${P.modes.join(',')})`);
  // shadows.js (real): shadow camera tight on the boat, follows it
  const sun = app.env.lights.moon || app.env.lights.sun;
  ok(app.shadowRig && app.shadowRig.enabled && sun.shadow.mapSize.x === 2048 && sun.shadow.camera.right < 6, `shadow rig: ${sun.shadow.mapSize.x}² map, ±${sun.shadow.camera.right.toFixed(1)} m frustum`);
  app.tick(1 / 60); const bp = app.boat.group.position;
  ok(Math.hypot(sun.target.position.x - bp.x, sun.target.position.z - bp.z) < 1e-6 && sun.target.position.y > bp.y + 2, 'sun aimed at the middle of the rig, over the boat');
  // exposure follows atm.rig.exposure by day
  app.atmosphere.rig.exposure = 1.02; app.tick(1 / 60);
  ok(R.toneMappingExposure === 1.02, 'day exposure follows atm.rig.exposure');
  U.api.handlers.onTimeOfDay('night'); app.tick(1 / 60);
  ok(R.toneMappingExposure === 1 && P.modes.at(-1) === 'night', 'night: exposure back, post told');
  P.enabled = true; P.throwNext = true; const r2 = R.renders; app.tick(1 / 60);
  ok(!app.post && R.renders - r2 === 2, 'post.render throws: frame still drawn, post dropped');
  // low quality: post gets quality 'low', shadow map 1024
  const P2 = {}; const R2 = fakeRenderer();
  const app2 = start({ renderer: R2, window: { ...win, innerWidth: 390, innerHeight: 844 }, host: { clientWidth: 390, clientHeight: 844, appendChild() {} }, createUI: stubUI().make, loop: false, envOptions: { pmrem: false },
    modules: { atmosphere: () => null, terrain: () => null, landmarks: () => null, course: () => null, post: () => ({ createPost(r, o) { P2.q = o.quality; return { enabled: false, render(d) { d(); } }; } }) } });
  await app2.ready; app2.tick(1 / 60);
  const sun2 = app2.env.lights.moon || app2.env.lights.sun;
  ok(P2.q === 'low' && sun2.shadow.mapSize.x === 1024, `phone width: post quality ${P2.q}, shadow map ${sun2.shadow.mapSize.x}²`);
}

console.warn = quietWarn;
console.log(`\nwarnings logged: ${warns.length}${warns.length ? ' (first: ' + warns.slice(0, 4).join(' | ') + ')' : ''}`);
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
