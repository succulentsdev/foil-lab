// _fantasy_maps.mjs — headless checks for the fantasy maps (src/maps/fantasy). No GPU: builds every map that has a file,
// samples its wind field, sails the real physics through it for a few seconds via the map host, switches maps, and
// checks that every geometry, material and render target is freed. Shaders are not compiled here (no WebGL in node).
// Run:  node tests/_fantasy_maps.mjs [ids...]          (exits non-zero if a check fails)
import fs from 'node:fs';
import * as THREE from 'three';
import { FANTASY_MAPS } from '../src/maps/fantasy/index.js';
import { createFantasyHost } from '../src/maps/fantasy/runtime.js';
import { createSim, DEFAULTS } from '../physics.js';
import { createWaves } from '../waves.js';

const KT = 0.514444;
const want = process.argv.slice(2);
const here = new URL('../src/maps/fantasy/', import.meta.url);
const maps = FANTASY_MAPS.filter((m) => fs.existsSync(new URL(`${m.id}.js`, here)) && (!want.length || want.includes(m.id)));
const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); return ok; };
const fin = (v) => Number.isFinite(v);

// every geometry / material / render target made from here on, and whether it was freed
const made = new Set(), freed = new WeakSet();
for (const C of [THREE.BufferGeometry, THREE.Material, THREE.WebGLRenderTarget]) {
  const d = C.prototype.dispose;
  C.prototype.dispose = function () { freed.add(this); return d.call(this); };
}
const track = (root) => root.traverse((o) => { if (o.geometry) made.add(o.geometry); const m = o.material; if (m) for (const x of [].concat(m)) made.add(x); });

// fakes for the renderer and the lake environment
const renderer = {
  toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, shadowMap: { autoUpdate: true }, renders: 0, rt: null,
  getDrawingBufferSize: (v) => v.set(1280, 720), getRenderTarget() { return this.rt; }, setRenderTarget(t) { this.rt = t; }, clear() {}, render() { this.renders++; },
};
const scene = new THREE.Scene();
const lake = new THREE.Group(); lake.name = 'lake'; scene.add(lake);
const sun = new THREE.DirectionalLight(); scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(); scene.add(hemi);
const boat = { group: new THREE.Group() }; scene.add(boat.group);
const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 320); scene.add(camera);
const waves = createWaves({ spectrum: 'gerstner4' });
const env = { lights: { sun, hemi }, moonDir: new THREE.Vector3(), planarOn: true, setPlanar(b) { this.planarOn = b; }, waterHeightAt: (x, z) => waves.heightAt(x, z, S.t) };
const sim = createSim({ ...DEFAULTS, waves });
const S = { position: new THREE.Vector3(), t: 0 };
const host = createFantasyHost({ renderer, scene, env, waves, boat, FAR_LAYER: 1, quality: 'high', document: null, windKt: () => sim.ctl.tws });
track(host.root);

for (const entry of maps) {
  const id = entry.id, t0 = Date.now();
  const def = (await entry.load()).default;
  for (const k of ['id', 'name', 'tagline', 'category', 'atmosphere', 'waterUniforms', 'windField', 'buildScene']) check(def[k] != null, `${id}: missing ${k}`);
  check(def.id === id, `${id}: id is ${def.id}`);
  check(['fantasy', 'psychedelic'].includes(def.category), `${id}: category ${def.category}`);
  check(def.particles && def.particles.count > 0, `${id}: no wind particles`);

  // wind field: finite, sane, seamless across the tile edge
  const T = def.tile; let bad = 0, maxSeam = 0, lo = Infinity, hi = -Infinity;
  for (const t of [0, 37.5, 250]) for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const x = -T / 2 + (i + 0.5) * T / 40, z = -T / 2 + (j + 0.5) * T / 40, f = def.windField(x, z, t);
    if (![f.speed, f.direction, f.turbulence ?? 0, f.updraft ?? 0, f.drag ?? 0].every(fin)) bad++;
    lo = Math.min(lo, f.speed); hi = Math.max(hi, f.speed);
  }
  for (let i = 0; i < 60; i++) {
    const u = -T / 2 + (i / 60) * T, e = 0.01;
    for (const [a, b] of [[def.windField(T / 2 - e, u, 5), def.windField(-T / 2 + e, u, 5)], [def.windField(u, T / 2 - e, 5), def.windField(u, -T / 2 + e, 5)]])
      maxSeam = Math.max(maxSeam, Math.abs(a.speed - b.speed), Math.abs(Math.atan2(Math.sin(a.direction - b.direction), Math.cos(a.direction - b.direction))));
  }
  check(bad === 0, `${id}: ${bad} non-finite wind samples`);
  check(lo >= 0 && hi < 3.5, `${id}: wind multiplier out of range ${lo.toFixed(2)}..${hi.toFixed(2)}`);
  check(maxSeam < 0.05, `${id}: wind field jumps ${maxSeam.toFixed(3)} at the tile edge`);

  // host: switch in, sail 6 s, count what was built
  const ok = await host.setMap(id);
  check(ok && host.active && host.id === id, `${id}: setMap failed`);
  track(host.root);
  const sp = def.spawn || { x: 0, z: 0 };
  sim.reset({ ...sim.ctl, tws: 14, twa: 95, u0: 5, px: sp.x, pz: sp.z, tackSide: 1 });
  let tris = 0, draws = 0, inst = 0;
  host.root.traverse((o) => { if (!o.isMesh && !o.isPoints) return; draws++; const g = o.geometry, n = g.index ? g.index.count / 3 : g.attributes.position.count / 3; tris += o.isInstancedMesh ? n * o.count : o.isMesh ? n : 0; if (o.isInstancedMesh) inst++; });
  let nanAt = -1, maxKt = 0, shift = [Infinity, -Infinity], mult = [Infinity, -Infinity];
  const dt = 1 / 60;
  for (let f = 0; f < 360; f++) {
    waves.update(dt, sim.ctl.tws * KT, -Math.PI / 2);
    const restore = host.windBegin(sim, dt);
    sim.advance(dt);
    if (restore) restore();
    const st = sim.st; S.t += dt; S.position.set(st.px, 0.5, st.pz);
    camera.position.set(st.px + 12, 4, st.pz + 12); camera.lookAt(S.position); camera.updateMatrixWorld();
    host.update(S, camera, dt, {});
    host.prepass(camera);
    if (nanAt < 0 && ![st.px, st.pz, st.psi, st.u].every(fin)) nanAt = f;
    maxKt = Math.max(maxKt, Math.abs(st.u || 0) / KT);
    const w = host.wind; shift[0] = Math.min(shift[0], w.shiftDeg); shift[1] = Math.max(shift[1], w.shiftDeg); mult[0] = Math.min(mult[0], w.mult); mult[1] = Math.max(mult[1], w.mult);
  }
  check(nanAt < 0, `${id}: physics went NaN at frame ${nanAt}`);
  check(sim.ctl.tws === 14 && sim.ctl.twa === 95, `${id}: wind controls not restored (${sim.ctl.tws}, ${sim.ctl.twa})`);
  check(!lake.visible, `${id}: lake world still visible`);
  check(renderer.toneMapping === THREE.ACESFilmicToneMapping, `${id}: tone mapping not set`);
  const mirror = (def.waterUniforms.mirror || 0) > 0;
  console.log(`${id}: built in ${Date.now() - t0} ms · ${draws} draws (${inst} instanced) · ${(tris / 1000).toFixed(0)}k tris · wind ×${mult[0].toFixed(2)}–${mult[1].toFixed(2)}, shift ${shift[0].toFixed(0)}…${shift[1].toFixed(0)}° · boat ${maxKt.toFixed(1)} kt max${mirror ? ' · mirror on' : ''}`);
}

// switch back to the lake and free everything
if (maps.length) {
  const counts = host.clear();
  check(!host.active && host.root.visible === false, 'clear: host still active');
  check(lake.visible, 'clear: lake world not restored');
  check(env.planarOn === true, 'clear: lake planar reflection not restored');
  check(renderer.toneMapping === THREE.NoToneMapping, 'clear: tone mapping not restored');
  check(counts && counts.geometries > 0, 'clear: map resources not counted');
}
host.dispose();
const leaked = [...made].filter((x) => !freed.has(x));
check(leaked.length === 0, `dispose: ${leaked.length} not freed (${leaked.slice(0, 6).map((x) => x.name || x.type).join(', ')})`);
console.log(fails.length ? `\nFAIL\n- ${fails.join('\n- ')}` : `\nOK: ${maps.length} map(s), ${made.size} GPU resources made and freed`);
process.exit(fails.length ? 1 : 0);
