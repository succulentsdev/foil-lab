// _river.mjs — headless checks for the Dreaming River (voyage.js route + runtime.js voyage mode: worlds, raft, set pieces,
// gorges). No GPU. Route: continuous, the canyon biomes' river line runs down their canyon. Elevation: smooth (no
// steps), the loop closes, gentle enough to ride. Pace: ~45 s a biome. Host: rides (then teleports) through every biome,
// checking world reuse, set pieces, the raft camera on the deck, frame time, and that every GPU resource is freed.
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
for (const id of V.ORDER) check(!!fantasyEntry(id) && !!V.channelOf(id), `route: ${id} missing`);
check(fantasyEntry(V.VOYAGE_ID) && fantasyEntry(V.VOYAGE_ID).voyage, 'route: the voyage entry is missing');
for (const id of Object.keys(V.CHANNELS).filter((i) => V.CHANNELS[i].width === 0)) {
  const def = (await fantasyEntry(id).load()).default, T = def.tile, c = V.channelOf(id);
  let wet = 0, n = 0;
  for (let i = 0; i < 400; i++) { const x = -T / 2 + (i + 0.5) * T / 400; n++; if (def.distanceToShore(x, V.chanZ(c, x)) > 15) wet++; }
  check(wet / n > 0.9, `${id}: river line out of the canyon (${(100 * wet / n).toFixed(0)}% clear)`);
}

// ---- elevation & pace ----
{
  let worstJump = 0, worstSlope = 0, lo = Infinity, hi = -Infinity;
  for (let x = -V.LOOP; x < V.LOOP; x += 0.5) {
    const a = V.waterY(x, V.riverZ(x)), b = V.waterY(x + 0.5, V.riverZ(x + 0.5));
    worstJump = Math.max(worstJump, Math.abs(b - a)); worstSlope = Math.max(worstSlope, Math.abs(V.pathSlope(x))); lo = Math.min(lo, a); hi = Math.max(hi, a);
  }
  check(worstSlope < 0.5, `elevation: steepest ${worstSlope.toFixed(2)} m/m (too steep to ride smoothly)`);
  check(worstJump < 0.3, `elevation: jumps ${worstJump.toFixed(2)} m in 0.5 m`);
  check(V.level(10) === V.level(0), 'elevation: the loop does not close');
  // time per biome (integrating the raft's speed)
  const secs = [];
  for (let k = 0; k < 10; k++) { let t = 0; for (let x = k * V.REACH; x < (k + 1) * V.REACH; x += 0.5) t += 0.5 / V.raftSpeed(x); secs.push(t); }
  check(Math.min(...secs) > 35 && Math.max(...secs) < 60, `pace: ${secs.map((t) => t.toFixed(0)).join(' ')} s a biome`);
  console.log(`elevation: ${lo.toFixed(0)}…${hi.toFixed(0)} m, steepest ${worstSlope.toFixed(2)} m/m · pace ${secs.map((t) => t.toFixed(0)).join(' ')} s a biome`);
}

// ---- blend ----
{
  const a = (await fantasyEntry('flooded-canopy').load()).default, b = (await fantasyEntry('sunken-megacity').load()).default;
  const m0 = mixAtmosphere(a.atmosphere, b.atmosphere, 0), m1 = mixAtmosphere(a.atmosphere, b.atmosphere, 1);
  const same = (c, hex) => c.getHex() === new THREE.Color(hex).getHex();
  check(same(m0.sky.zenith, a.atmosphere.sky.zenith) && same(m1.sky.horizon, b.atmosphere.sky.horizon), 'blend: end points do not match the maps');
  check(Number.isFinite(mixObj(a.waterUniforms, b.waterUniforms, 0.5).reflectivity), 'blend: half-way mix is broken');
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
const tick = () => new Promise((r) => setImmediate(r));
const frame = (dt) => {
  waves.update(dt, sim.ctl.tws * KT, -Math.PI / 2);
  host.steer(sim);
  const restore = host.windBegin(sim, dt);
  sim.advance(dt);
  if (restore) restore();
  host.carry(sim, dt);
  const st = sim.st; S.t += dt; S.position.set(st.px, 0.5, st.pz);
  const t0 = performance.now();
  host.camera(camera, S, dt);
  host.update(S, camera, dt, {});
  host.prepass(camera);
  track(host.root);
  return performance.now() - t0;
};
// ride 30 s
let nan = false; const x0 = sim.st.px;
for (let f = 0; f < 30 * 30; f++) { frame(1 / 30); await tick(); if (![sim.st.px, sim.st.pz, camera.position.y].every(Number.isFinite)) nan = true; }
check(!nan, 'host: NaN while riding');
const run = sim.st.px - x0;
check(run > 150 && run < 400, `host: the raft covered ${run.toFixed(0)} m in 30 s`);
check(Math.abs(sim.st.pz - V.riverZ(sim.st.px)) < 0.5, 'host: the raft left the path');
const eyeUp = camera.position.y;
check(eyeUp > 1.8 && eyeUp < 3.6 && Math.hypot(camera.position.x - S.position.x, camera.position.z - S.position.z) < 4, `host: the camera is not on the deck (eye ${eyeUp.toFixed(2)} m)`);
// teleport-ride through the whole loop (frames along the path)
let worstAny = 0, maxSlots = 0, seen = new Set();
for (let x = sim.st.px; x < V.LOOP + 200; x += 6) {
  host.voyage && null;
  sim.reset({ ...sim.ctl, u0: 6, px: x, pz: V.riverZ(x), tackSide: 1 });
  host.teleport(x);
  const ms = frame(1 / 30); await tick();
  worstAny = Math.max(worstAny, ms);
  const v = host.voyage; maxSlots = Math.max(maxSlots, v.slots.length); seen.add(V.biomeIndex(V.reachOf(x)));
  if (!v.slots.includes(V.reachOf(x))) check(false, `host: no world at x ${x.toFixed(0)}`);
}
check(seen.size === 10, `host: only reached ${seen.size} biomes`);
check(maxSlots <= 3, `host: ${maxSlots} worlds placed at once`);
check(worstAny < 60, `host: a ride frame took ${worstAny.toFixed(0)} ms`);
check(host.voyage.setpieces >= 1, 'host: no set pieces along the river');
console.log(`host: ${run.toFixed(0)} m in 30 s · all ${seen.size} biomes · ≤ ${maxSlots} worlds placed · worst ride frame ${worstAny.toFixed(0)} ms · eye ${eyeUp.toFixed(2)} m`);

// a plain map after the river, then back to the lake: everything freed
check(await host.setMap('clockwork-lotus') && !host.voyage, 'host: plain map after the river failed');
track(host.root);
host.clear();
check(lake.visible && boat.group.visible, 'host: lake / boat not restored');
host.dispose();
const leaked = [...made].filter((x) => !freed.has(x));
check(leaked.length === 0, `dispose: ${leaked.length} not freed (${leaked.slice(0, 6).map((x) => x.name || x.type).join(', ')})`);
console.log(fails.length ? `\nFAIL\n- ${fails.join('\n- ')}` : `\nOK: river checked, ${made.size} GPU resources made and freed`);
process.exit(fails.length ? 1 : 0);
