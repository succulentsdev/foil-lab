// _look01_test.mjs — look pass 01: screenshot views (?view= / dev keys) are deterministic and frozen; the LOOK
// config exists; a second start() in a browser hands back the running app.
// Run: node _look01_test.mjs
import * as THREE from 'three';
globalThis.__FOILLAB_NO_AUTOSTART = true;
const { start } = await import('./app.js');
const { LOOK } = await import('./look.js');

let failures = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) failures++; };
console.warn = () => {};
function fakeRenderer() {
  return {
    shadowMap: { enabled: false, needsUpdate: false, type: null }, info: { autoReset: true, reset() {}, render: { calls: 0, triangles: 0 }, memory: {} },
    domElement: { style: {}, clientWidth: 1280, clientHeight: 800, addEventListener() {}, removeEventListener() {}, getRootNode() { return this; }, ownerDocument: { addEventListener() {}, removeEventListener() {} }, setPointerCapture() {}, releasePointerCapture() {} },
    toneMappingExposure: 1, setPixelRatio() {}, getPixelRatio() { return 1; }, setSize() {}, setRenderTarget() {}, clear() {}, clearDepth() {}, render() {},
  };
}
function stubUI() {
  const log = []; let handlers = null;
  const api = { log, get handlers() { return handlers; } };
  for (const k of ['setFoil', 'setControls', 'setCamera', 'setDemoState', 'setTimeOfDay', 'setSea', 'setTelemetry', 'setStage', 'toast', 'setDriven', 'hideVeil', 'setHelm', 'setQuality'])
    api[k] = (...a) => log.push([k, ...a]);
  return { make: (root, h) => { handlers = h; return api; }, api };
}
const win = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, location: { search: '' }, navigator: { hardwareConcurrency: 8 }, addEventListener() {}, performance };
const host = { clientWidth: 1280, clientHeight: 800, appendChild() {} };
const none = { atmosphere: () => null, terrain: () => null, landmarks: () => null, course: () => null, shadows: () => null, post: () => null, buoys: () => null, assets: () => null };

ok(LOOK && typeof LOOK === 'object' && LOOK.views && LOOK.views.a && LOOK.views.d, 'LOOK exists with views A–D');
const shot = (app) => {
  const c = app.camera, s = app.sim.out;
  return [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w, c.fov, s.t, s.px, s.pz, s.u, s.ride].map((v) => v.toFixed(5)).join(',');
};
for (const key of ['a', 'b', 'c', 'd']) {
  const U1 = stubUI(), U2 = stubUI();
  const a1 = start({ renderer: fakeRenderer(), window: win, host, createUI: U1.make, loop: false, envOptions: { pmrem: false }, modules: none });
  const a2 = start({ renderer: fakeRenderer(), window: win, host, createUI: U2.make, loop: false, envOptions: { pmrem: false }, modules: none });
  await a1.ready; await a2.ready;
  for (let i = 0; i < 37; i++) a2.tick(1 / 60);          // different history before the jump
  a1.jumpView(key); a2.jumpView(key);
  for (let i = 0; i < 5; i++) { a1.tick(0); a2.tick(0); }  // frozen frames
  const s1 = shot(a1), s2 = shot(a2);
  ok(s1 === s2, `view ${key.toUpperCase()}: same frame from two different histories`);
  a1.tick(0); ok(shot(a1) === s1, `view ${key.toUpperCase()}: frozen (a further frame changes nothing)`);
  ok(a1.mode === (LOOK.views[key].tod === 'night' ? 'night' : 'day'), `view ${key.toUpperCase()}: time of day ${LOOK.views[key].tod}`);
  if (key === 'a') ok(a1.sim.out.flight < 0.5, 'view A: displacement (not flying)');
  if (key === 'b') ok(a1.sim.out.ride > 0.2, `view B: liftoff state (ride ${a1.sim.out.ride.toFixed(2)} m)`);
  a1.releaseView(); a1.tick(1 / 60); ok(a1.view === null, `view ${key.toUpperCase()}: 0 releases it`);
}
// second start() in a browser-like run returns the running app
{
  const g = globalThis;
  const fakeWin = g.window;
  const handle = { marker: 1 };
  g.window = { ...win, __FOILLAB_APP: handle };
  const doc = { getElementById: () => ({ clientWidth: 1, clientHeight: 1, querySelectorAll: () => [] }) };
  const r = start({ renderer: fakeRenderer(), document: doc, createUI: stubUI().make, loop: false, envOptions: { pmrem: false }, modules: none });
  ok(r === handle, 'a second start() hands back the running app (no second canvas or UI)');
  g.window = fakeWin;
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
