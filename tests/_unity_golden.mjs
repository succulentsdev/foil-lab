// _unity_golden.mjs — reference traces from the JS physics for the Unity port's parity tests.
// Writes plain-text tables (space separated, shortest round-trip number formatting) to
//   unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden/
// Run:  node tests/_unity_golden.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as P from '../physics.js';
import { createWaves, JONSWAP_SEA } from '../waves.js';
import { trimFor } from '../course.js';

const H = 1 / 120, KT = 0.514444;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden');
mkdirSync(outDir, { recursive: true });
const num = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : (v > 0 ? 'Inf' : '-Inf')));
const write = (name, cols, rows) => writeFileSync(path.join(outDir, name + '.txt'), '# ' + cols.join(' ') + '\n' + rows.map((r) => r.map(num).join(' ')).join('\n') + '\n');

// ---- per-step state traces ----
const STATE = ['t', 'u', 'w', 'vy', 'yc', 'th', 'q', 'ph', 'p', 'psi', 'r', 'px', 'pz', 'delta', 'ease', 'rakeUsed', 'flap', 'cant0', 'cant1', 'tackSide', 'jibTack', 'hike'];
const OUT = ['ride', 'speedKt', 'leewayDeg', 'liftVert', 'foilDrag', 'drive', 'sideF', 'aws', 'awa', 'flight', 'planeLift', 'windKt', 'twaTrue', 'Myaw', 'buoy', 'waveDrag'];
const row = (sim) => [...STATE.map((k) => k === 'cant0' ? sim.st.cant[0] : k === 'cant1' ? sim.st.cant[1] : sim.st[k]), ...OUT.map((k) => sim.out[k])];

// scenario: boat class, controls, reset options, wave spectrum (null = flat), seconds, record every n steps, per-step hook
function scenario(name, { boat, ctl, reset = {}, waves = null, T = 3, every = 4, hook = null }) {
  P.setBoatClass(boat);
  let w = null;
  if (waves) { w = createWaves({ spectrum: waves }); w.setMode('chop'); }
  const sim = P.createSim({ ...ctl, waves: w });
  sim.reset({ ...ctl, ...reset });
  const rows = [row(sim)];
  const N = Math.round(T / H);
  for (let i = 0; i < N; i++) {
    if (w) w.update(H, sim.ctl.tws * KT, -Math.PI / 2);
    if (hook) hook(sim, i * H);
    sim.step(H);
    if ((i + 1) % every === 0) rows.push(row(sim));
  }
  write(name, [...STATE, ...OUT], rows);
}

const H14 = { tws: 15, twa: 100, mainSheet: 78, jibSheet: 78, crewMode: 'trapeze', crewX: -1, autoRake: true, rake: 4.0 };
const AC = { foil: 'J', twa: 100, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', crewX: -0.3, autoRake: true, rake: 4.0 };
const S = [
  ['hobie_j_reach', { boat: 'hobie', ctl: { ...H14, foil: 'J' }, reset: { u0: 3 } }],
  ['hobie_j_reach_30s', { boat: 'hobie', ctl: { ...H14, foil: 'J' }, reset: { u0: 3 }, T: 30, every: 120 }],
  ['hobie_t_fixed', { boat: 'hobie', ctl: { ...H14, foil: 'T', autoRake: false }, reset: { u0: 3 } }],
  ['hobie_z_classic', { boat: 'hobie', ctl: { ...H14, foil: 'Z', yaw: 'classic' }, reset: { u0: 3 } }],
  ['hobie_j_gerstner4', { boat: 'hobie', ctl: { ...H14, foil: 'J' }, reset: { u0: 3 }, waves: 'gerstner4' }],
  ['hobie_j_jonswap', { boat: 'hobie', ctl: { ...H14, foil: 'J' }, reset: { u0: 3 }, waves: 'jonswap' }],
  ['hobie_j_gusty', { boat: 'hobie', ctl: { ...H14, foil: 'J', gust: 0.25, shift: 10, windSeed: 7 }, reset: { u0: 3 } }],
  ['hobie_tiller', { boat: 'hobie', ctl: { ...H14, foil: 'J', helm: 'rudder', rudder: -12 }, reset: { u0: 3 } }],
  ['hobie_sim_assist', { boat: 'hobie', ctl: { ...H14, foil: 'J', autoEase: 'late', mainSheet: 65, jibSheet: 65 }, reset: { u0: 3 } }],
  ['ac75_reach', { boat: 'ac75', ctl: { ...AC, tws: 15 }, reset: { u0: 6 } }],
  ['ac50_reach', { boat: 'ac50', ctl: { ...AC, tws: 15 }, reset: { u0: 6 } }],
  ['ilca_reach', { boat: 'ilca', ctl: { foil: 'J', tws: 16, twa: 120, ...trimFor(120), crewMode: 'trapeze', crewX: -1 }, reset: { u0: 3 } }],
  ['hobie16_reach', { boat: 'hobie16', ctl: { foil: 'J', tws: 15, twa: 100, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze' }, reset: { u0: 3 } }],
  ['nacra17_reach', { boat: 'nacra17', ctl: { ...H14, foil: 'J' }, reset: { u0: 3 } }],
  ['49er_upwind', { boat: '49er', ctl: { foil: 'J', tws: 15, twa: 45, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze' }, reset: { u0: 3 } }],
  ['skiff18_reach', { boat: 'skiff18', ctl: { foil: 'J', tws: 15, twa: 100, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze' }, reset: { u0: 3 } }],
  ['imoca_reach', { boat: 'imoca', ctl: { foil: 'J', tws: 20, twa: 110, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', autoRake: true, rake: 4 }, reset: { u0: 4 } }],
  ['jclass_upwind', { boat: 'jclass', ctl: { foil: 'J', tws: 15, twa: 45, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze' }, reset: { u0: 3 } }],
  // a tack command mid-run (setTackSide) and a TWA change (setControls) exercise the helmsman and the crossing logic
  ['hobie_tack_cmd', { boat: 'hobie', ctl: { ...H14, foil: 'J', tws: 12, twa: 55, crewMode: 'hike' }, reset: { u0: 3 }, T: 6,
    hook: (sim, t) => { if (Math.abs(t - 1) < H / 2) sim.setTackSide(-sim.st.tackSide); } }],
  ['hobie_twa_change', { boat: 'hobie', ctl: { ...H14, foil: 'J' }, reset: { u0: 3 }, T: 4,
    hook: (sim, t) => { if (Math.abs(t - 0.5) < H / 2) sim.setControls({ twa: 60 }); } }],
];
for (const [name, s] of S) scenario(name, s);

// ---- advance(): real-time accumulator with uneven frame times ----
{
  P.setBoatClass('hobie');
  const sim = P.createSim({ ...H14, foil: 'J' });
  sim.reset({ ...H14, foil: 'J', u0: 3 });
  const rows = [row(sim)];
  const dts = [0.016, 0.0167, 0.033, 0.2, 0.001, 0.05];
  for (let i = 0; i < 120; i++) { sim.advance(dts[i % dts.length]); rows.push(row(sim)); }
  write('hobie_advance', [...STATE, ...OUT], rows);
}

// ---- wind field samples ----
{
  const rows = [];
  for (const seed of [1, 7, 8, 123456789]) {
    const f = P.makeWindField(seed);
    for (const [x, z, t, tws] of [[0, 0, 0, 7.7], [120, -40, 5, 7.7], [-300, 260, 33.3, 5.1], [1000, 1000, 117, 10.8]]) {
      const r = f(x, z, t, tws); rows.push([seed, x, z, t, tws, r.n, r.shift]);
    }
  }
  write('wind_field', ['seed', 'x', 'z', 't', 'tws', 'n', 'shift'], rows);
}

// ---- JONSWAP sea table ----
write('jonswap_sea', ['lam', 'k', 'om', 'dx', 'dz', 'a', 'ph', 'spread'], JONSWAP_SEA.map((c) => [c.lam, c.k, c.om, c.dx, c.dz, c.a, c.ph, c.spread]));

// ---- wave model samples (spectrum, mode, after 2 s of update at 12 kt) ----
{
  const rows = [];
  for (const [si, spec] of [['jonswap', 0], ['gerstner4', 1], ['classic', 2]].map(([s, i]) => [i, s])) {
    for (const mode of ['calm', 'chop']) {
      const w = createWaves({ spectrum: spec }); w.setMode(mode);
      for (let i = 0; i < 240; i++) w.update(H, 12 * KT, -Math.PI / 2);
      w.setPhysLength(0.6 * 4.27);
      const v = [0, 0, 0];
      for (const [x, z, t] of [[0, 0, 2], [3.3, -7.1, 2.5], [-15, 22, 9.75]]) {
        for (const phys of [false, true]) {
          const h = w.heightAt(x, z, t, phys); w.velocityAt(x, -0.4, z, t, v, phys);
          rows.push([si, mode === 'chop' ? 1 : 0, x, z, t, phys ? 1 : 0, h, v[0], v[1], v[2]]);
        }
      }
    }
  }
  write('waves', ['spectrum', 'chop', 'x', 'z', 't', 'phys', 'height', 'vx', 'vy', 'vz'], rows);
}
console.log('golden traces written to', path.relative(root, outDir));
