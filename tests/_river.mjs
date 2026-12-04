// _river.mjs — headless checks for the Dreaming River (src/maps/fantasy/voyage.js + runtime.js voyage mode). No GPU.
// Route: continuous at every boundary; the canyon reaches' river line runs down their canyon. Blend: end points match
// the maps. Drift: the real physics follows the river. Host: sails (then fast-forwards) through 4 crossings, checking
// slots built / freed, the seam and blend uniforms, and that every geometry, material and render target is freed.
// Run:  node tests/_river.mjs          (exits non-zero if a check fails)
import * as THREE from 'three';
import * as V from '../src/maps/fantasy/voyage.js';
import { mixAtmosphere, mixObj } from '../src/maps/fantasy/blend.js';
import { fantasyEntry } from '../src/maps/fantasy/index.js';
import { createFantasyHost } from '../src/maps/fantasy/runtime.js';
import { createSim, DEFAULTS } from '../physics.js';
import { createWaves } from '../waves.js';

const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); return ok; };
const KT = 0.514444;

// ---- route ----
let jump = 0;
for (let k = -12; k <= 12; k++) { const x = k * V.REACH; jump = Math.max(jump, Math.abs(V.riverZ(x - 1e-6) - V.riverZ(x))); }
check(jump < 0.01, `route: river jumps ${jump.toFixed(3)} m at a boundary`);
check(V.ORDER.length === 10 && new Set(V.ORDER).size === 10, 'route: ORDER is not the ten maps');
for (const id of V.ORDER) check(!!fantasyEntry(id), `route: ${id} is not in the registry`);
check(fantasyEntry(V.VOYAGE_ID) && fantasyEntry(V.VOYAGE_ID).voyage, 'route: the voyage entry is missing');
// elevation: continuous everywhere (incl. where the nearest crossing changes, mid-reach), levels close the loop
{ let worst = 0, lo = Infinity, hi = -Infinity;
  for (let x = -V.REACH * 12; x < V.REACH * 12; x += 0.5) { const z = V.riverZ(x), a = V.elevation(x, z), b = V.elevation(x + 0.5, V.riverZ(x + 0.5)); worst = Math.max(worst, Math.abs(b - a)); lo = Math.min(lo, a); hi = Math.max(hi, a); }
  check(worst < 4, `elevation: jumps ${worst.toFixed(2)} m in 0.5 m`);
  check(V.TRANS.reduce((s, t) => s + t.dL, 0) === 0 && V.level(10) === V.level(0), 'elevation: the loop does not close');
  console.log(`elevation: ${lo.toFixed(0)}…${hi.toFixed(0)} m, steepest ${(worst / 0.5).toFixed(2)} m/m`); }
let maxSlope = 0; for (let x = -20000; x < 20000; x += 7) maxSlope = Math.max(maxSlope, Math.abs(V.riverSlope(x)));
console.log(`route: ${V.ORDER.length} reaches × ${V.REACH} m, steepest bend ${(Math.atan(maxSlope) * 180 / Math.PI).toFixed(0)}° off the wind's beam`);

// canyon maps: the river line is in their water (the canyon centre), sampled along a whole tile
for (const id of Object.keys(V.CHANNELS)) {
  const def = (await fantasyEntry(id).load()).default, T = def.tile, c = V.channelOf(id);
  let wet = 0, n = 0;
  for (let i = 0; i < 400; i++) { const x = -T / 2 + (i + 0.5) * T / 400; n++; if (def.distanceToShore(x, V.chanZ(c, x)) > 15) wet++; }
  check(wet / n > 0.9, `${id}: river line out of the canyon (${(100 * wet / n).toFixed(0)}% clear)`);
  console.log(`${id}: river line ${(100 * wet / n).toFixed(0)}% inside the canyon`);
}

// ---- blend ----
{
  const a = (await fantasyEntry('flooded-canopy').load()).default, b = (await fantasyEntry('sunken-megacity').load()).default;
  const m0 = mixAtmosphere(a.atmosphere, b.atmosphere, 0), m1 = mixAtmosphere(a.atmosphere, b.atmosphere, 1);
  const same = (c, hex) => c.getHex() === new THREE.Color(hex).getHex();
  check(same(m0.sky.zenith, a.atmosphere.sky.zenith) && same(m1.sky.horizon, b.atmosphere.sky.horizon), 'blend: end points do not match the maps');
  const mh = mixAtmosphere(a.atmosphere, b.atmosphere, 0.5), w = mixObj(a.waterUniforms, b.waterUniforms, 0.5);
  check(Number.isFinite(mh.fog.density) && Number.isFinite(w.reflectivity) && w.glow && w.glow.a.isColor, 'blend: half-way mix is broken');
}

// ---- drift on the real physics (no host: steer straight from voyage.js) ----
{
  const sim = createSim({ ...DEFAULTS });
  const sp = V.startPose();
  sim.reset({ ...sim.ctl, tws: 14, twa: 90, u0: 5, px: sp.x, pz: sp.z, tackSide: 1 });
  const dt = 1 / 30; let worst = 0, sum = 0, n = 0;
  for (let f = 0; f < 30 * 150; f++) {
    sim.setControls({ twa: V.driftTwa(sim.st.px, sim.st.pz) });
    sim.advance(dt);
    if (f > 30 * 20) { const e = Math.abs(sim.st.pz - V.riverZ(sim.st.px)); worst = Math.max(worst, e); sum += e; n++; }
  }
  const run = sim.st.px - sp.x;
  check(run > 500, `drift: only ${run.toFixed(0)} m down the river in 150 s`);
  check(worst < 60, `drift: strays ${worst.toFixed(0)} m off the river line`);
  console.log(`drift: ${run.toFixed(0)} m in 150 s, off the line ${(sum / n).toFixed(1)} m mean / ${worst.toFixed(0)} m worst`);
}

// ---- host ----
const made = new Set(), freed = new WeakSet();
for (const C of [THREE.BufferGeometry, THREE.Material, THREE.WebGLRenderTarget]) {
  const d = C.prototype.dispose;
  C.prototype.dispose = function () { freed.add(this); return d.call(this); };
}
const track = (root) => root.traverse((o) => { if (o.geometry) made.add(o.geometry); const m = o.material; if (m) for (const x of [].concat(m)) made.add(x); });
const renderer = {
  toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, shadowMap: { autoUpdate: true }, rt: null,
  getDrawingBufferSize: (v) => v.set(1280, 720), getRenderTarget() { return this.rt; }, setRenderTarget(t) { this.rt = t; }, clear() {}, render() {},
};
const scene = new THREE.Scene();
const lake = new THREE.Group(); scene.add(lake);
const sun = new THREE.DirectionalLight(); scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(); scene.add(hemi);
const boat = { group: new THREE.Group() }; scene.add(boat.group);
const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 320); scene.add(camera);
const waves = createWaves({ spectrum: 'gerstner4' });
const S = { position: new THREE.Vector3(), t: 0 };
const env = { lights: { sun, hemi }, moonDir: new THREE.Vector3(), planarOn: true, setPlanar(b) { this.planarOn = b; }, waterHeightAt: (x, z) => waves.heightAt(x, z, S.t) };
const sim = createSim({ ...DEFAULTS, waves });
const toasts = [];
const host = createFantasyHost({ renderer, scene, env, waves, boat, FAR_LAYER: 1, quality: 'high', document: null, windKt: () => sim.ctl.tws, toast: (m) => toasts.push(m) });

const ok = await host.setMap(V.VOYAGE_ID);
check(ok && host.active && host.id === V.VOYAGE_ID && host.voyage, 'host: voyage did not start');
const sp = host.map.spawn;
sim.reset({ ...sim.ctl, tws: 14, twa: 90, u0: 5, px: sp.x, pz: sp.z, tackSide: 1 });
const tick = () => new Promise((r) => setImmediate(r));   // let module loads resolve between frames, as a browser would
const frame = (dt) => {
  waves.update(dt, sim.ctl.tws * KT, -Math.PI / 2);
  host.steer(sim);
  const restore = host.windBegin(sim, dt);
  sim.advance(dt);
  if (restore) restore();
  host.carry(sim, dt);
  const st = sim.st; S.t += dt; S.position.set(st.px, 0.5, st.pz);
  host.camera(camera, S, dt);
  const t0 = performance.now();
  host.update(S, camera, dt, {});
  host.prepass(camera);
  track(host.root);
  return performance.now() - t0;
};
// sail 40 s on drift
let nan = false;
for (let f = 0; f < 30 * 40; f++) { frame(1 / 30); await tick(); if (![sim.st.px, sim.st.pz, sim.st.u].every(Number.isFinite)) nan = true; }
check(!nan, 'host: physics went NaN');
check(camera.position.distanceTo(S.position) < 3 && Number.isFinite(camera.quaternion.w), 'host: the camera is not first person');
check(Math.abs(sim.st.pz - V.riverZ(sim.st.px)) < 60, 'host: drift left the river');
// fast-forward down the river through four crossings (teleporting the boat; the sim carries on from each spot)
const x0 = sim.st.px, x1 = V.REACH * 4.6;
let worstAny = 0, maxSlots = 0, seen = new Set(), worstMs = 0, builds = 0, lastSlots = '', peakTrip = 0, minTrip = 1, seamOk = true, breathMax = 0;
for (let x = x0; x < x1; x += 9) {
  sim.reset({ ...sim.ctl, u0: 6, px: x, pz: V.riverZ(x), tackSide: 1 });
  const ms = frame(1 / 30); await tick();
  worstAny = Math.max(worstAny, ms);
  const v = host.voyage, key = v.slots.join(',');
  if (key !== lastSlots) { if (v.slots.length > lastSlots.split(',').filter(Boolean).length) { builds++; worstMs = Math.max(worstMs, ms); } lastSlots = key; }
  maxSlots = Math.max(maxSlots, v.slots.length); seen.add(v.crossing.k);
  peakTrip = Math.max(peakTrip, v.trip); minTrip = Math.min(minTrip, v.trip);
  breathMax = Math.max(breathMax, host.uniforms.uBreath.value);
  if (!v.slots.includes(V.reachOf(x))) seamOk = false;
}
check(worstAny < 60, `host: a ride frame took ${worstAny.toFixed(0)} ms (a world was built mid-ride?)`);
check(maxSlots <= 4, `host: ${maxSlots} maps alive at once`);
check(seen.size >= 4, `host: only reached ${seen.size} reaches`);
check(seamOk, 'host: the boat sailed into a reach with no map built');
check(peakTrip > 0.9 && minTrip < 0.2, `host: trip range ${minTrip.toFixed(2)}–${peakTrip.toFixed(2)}`);
check(breathMax > 0.4 && breathMax < 0.8, `host: breath ${breathMax.toFixed(2)} m`);
// the helm: a sailor's TWA change hands the helm back
sim.setControls({ twa: sim.ctl.twa + 30 }); frame(1 / 30);
check(Math.abs(sim.ctl.twa - V.driftTwa(sim.st.px, sim.st.pz)) < 3 && toasts.length === 0, 'host: the river did not keep the helm');
console.log(`host: reaches ${[...seen].sort((a, b) => a - b).join(' ')} · up to ${maxSlots} maps alive · ${builds} slot changes, worst ride frame ${worstAny.toFixed(0)} ms · trip ${minTrip.toFixed(2)}–${peakTrip.toFixed(2)} · breath ≤ ${breathMax.toFixed(2)} m`);

// a plain map after the river, then back to the lake: everything freed
check(await host.setMap('clockwork-lotus') && !host.voyage, 'host: plain map after the river failed');
track(host.root);
host.clear();
check(lake.visible && renderer.toneMapping === THREE.NoToneMapping, 'host: lake not restored');
host.dispose();
const leaked = [...made].filter((x) => !freed.has(x));
check(leaked.length === 0, `dispose: ${leaked.length} not freed (${leaked.slice(0, 6).map((x) => x.name || x.type).join(', ')})`);
console.log(fails.length ? `\nFAIL\n- ${fails.join('\n- ')}` : `\nOK: river checked, ${made.size} GPU resources made and freed`);
process.exit(fails.length ? 1 : 0);
