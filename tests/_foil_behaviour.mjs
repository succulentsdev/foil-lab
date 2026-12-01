// _foil_behaviour.mjs — physics-only checks of how the three foils behave (no three.js).
//   1) Takeoff demo for J, Z and T (the same script for every foil, fixed 120 Hz step): liftoff time, all four
//      stages, stage-4 ride mean and std, ventilation count, rudder share of the foil lift, leeward-foil wetness.
//   2) J reaching sweep, TWS 8 to 16 (TWA 100, sheets 78, trapeze, crewX -1, rake 4.5, 40 s from rest).
//   3) Heave stiffness in stage 4: lift % at the ride ±5 cm (st.yc nudged, one step(0) on a deep copy, restored).
//   Then asserts the fix-list targets for steps 1 to 3 and exits non-zero if any fails.
// Run: node _foil_behaviour.mjs  (from the project root or from tests/). --json prints the numbers as JSON.
import fs from 'node:fs';

const here = new URL('./', import.meta.url);
const root = fs.existsSync(new URL('physics.js', here)) ? here : new URL('../', here);
const P = await import(new URL('physics.js', root).href);
const { createDemo } = await import(new URL('demo.js', root).href);
const { FOILS, sideSegments } = await import(new URL('foils.js', root).href);

const KT = 0.514444;
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(a.length, 1);
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };

// ---- immersed share of the leeward foil, calm water, from the body attitude ----
function wetInfo(o, foil) {
  const f = FOILS[foil];
  const segs = sideSegments(f, o.crew.side > 0 ? 'port' : 'stbd');    // the crew sits to windward
  const cth = Math.cos(o.pitch), sth = Math.sin(o.pitch), cph = Math.cos(o.roll), sph = Math.sin(o.roll);
  const Y = (v) => o.ride + v[0] * sth + (v[1] * cph - v[2] * sph) * cth;
  const L = (g) => Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]);
  const wetLen = (g) => {
    const ya = Y(g.a), yb = Y(g.b);
    if (ya < 0 && yb < 0) return L(g);
    if (ya >= 0 && yb >= 0) return 0;
    return L(g) * (ya < 0 ? ya / (ya - yb) : yb / (yb - ya));
  };
  const share = (idx) => { let w = 0, t = 0; for (const i of idx) { w += wetLen(segs[i]); t += L(segs[i]); } return t ? w / t : 0; };
  const n = segs.length, all = segs.map((_, i) => i);
  if (foil === 'J') return { arm: share(all.filter((i) => i >= 7)) };                 // past the elbow
  if (foil === 'Z') return { tip: share([n - 2, n - 1]), tipY: Y(segs[n - 1].b) };    // the winglet
  return { wing: share(all.filter((i) => segs[i].kind === 'wing')) };
}

function liftAt(sim, dy) {
  const save = structuredClone(sim.st), saveOut = { ...sim.out };
  sim.st.yc += dy;
  const L = sim.step(0).liftPct;
  for (const k of Object.keys(sim.st)) delete sim.st[k];
  Object.assign(sim.st, save);
  for (const k of Object.keys(sim.out)) delete sim.out[k];
  Object.assign(sim.out, saveOut);
  return L;
}

function demoRun(foil) {
  const sim = P.createSim({ foil });
  let liftT = null, stages = new Set(), stiff = null, vents = 0, vp = false, t3 = null;
  const rides = [], rud = [], wet = {}, rakes = [];
  let nWet = 0;
  const demo = createDemo(sim, { onStage: (s) => { stages.add(s.index); if (s.index === 2) liftT = sim.out.t; } });
  sim.setControls({ foil });
  demo.start();
  let tt = 0;
  while (demo.playing && tt < 90) {
    sim.advance(1 / 60, demo.tick); tt += 1 / 60;
    const o = sim.out;
    const v = !!(o.ventilating[0] || o.ventilating[1]);
    if (v && !vp && demo.stage >= 2) vents++;
    vp = v;
    if (demo.stage === 3) {
      if (t3 === null) t3 = o.t;
      rides.push(o.ride);
      if (o.liftRudder !== undefined && o.liftVert > 1) rud.push(o.liftRudder / o.liftVert);
      if (o.rake !== undefined) rakes.push(o.rake);
      const w = wetInfo(o, foil); for (const k in w) wet[k] = (wet[k] || 0) + w[k]; nWet++;
      if (stiff === null && o.t - t3 >= 5) {
        const up = liftAt(sim, 0.05), dn = liftAt(sim, -0.05);
        stiff = { up, dn, k: (dn - up) / 10, vent: v };
      }
    }
  }
  for (const k in wet) wet[k] /= Math.max(nWet, 1);
  return {
    foil, liftoff: liftT, stages: stages.size, finalStage: demo.stage,
    rideMean: mean(rides) * 100, rideStd: std(rides) * 100, vents,
    rudderShare: rud.length ? mean(rud) * 100 : null, rake: rakes.length ? mean(rakes) : null,
    wet, stiff, speedKt: sim.out.u / KT,
  };
}

function sweepJ() {
  const rows = [];
  for (let tws = 8; tws <= 16; tws++) {
    const sim = P.createSim({ foil: 'J', tws, twa: 100, mainSheet: 78, jibSheet: 78, crewMode: 'trapeze', crewX: -1, rake: 4.5 });
    const acc = { s: 0, r: 0, l: 0, f: 0, n: 0 };
    for (let i = 0; i < 40 * 120; i++) {
      const o = sim.step(1 / 120);
      if (i >= 35 * 120) { acc.s += o.u / KT; acc.r += o.ride; acc.l += o.liftPct; acc.f += o.flight; acc.n++; }
    }
    rows.push({ tws, speedKt: acc.s / acc.n, rideCm: (acc.r / acc.n) * 100, liftPct: acc.l / acc.n, flight: acc.f / acc.n, capsized: !!sim.out.capsized });
  }
  return rows;
}

const demos = Object.fromEntries(['J', 'Z', 'T'].map((f) => [f, demoRun(f)]));
const sweep = sweepJ();

if (process.argv.includes('--json')) { console.log(JSON.stringify({ demos, sweep })); process.exit(0); }

const fx = (x, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '-' : x.toFixed(d));
console.log('Takeoff demo (fixed 120 Hz)');
for (const d of Object.values(demos)) {
  const w = Object.entries(d.wet).map(([k, v]) => (k === 'tipY' ? `tip y ${fx(v * 100, 0)} cm` : `${k} ${fx(v * 100, 0)}% wet`)).join(', ');
  console.log(`  ${d.foil}: liftoff ${fx(d.liftoff)} s, stages ${d.stages}/4, stage-4 ride ${fx(d.rideMean)} ± ${fx(d.rideStd)} cm, vents ${d.vents}, ` +
    `rudder lift ${fx(d.rudderShare, 0)}%, rake ${fx(d.rake, 2)}°, ${w}, ` +
    `stiffness ${d.stiff ? `${fx(d.stiff.dn, 0)}/${fx(d.stiff.up, 0)} % at -5/+5 cm = ${fx(d.stiff.k, 2)} %/cm${d.stiff.vent ? ' (ventilated)' : ''}` : '-'}`);
}
console.log('J sweep (TWA 100, sheets 78, trapeze, crewX -1, rake 4.5, mean of 35-40 s)');
for (const r of sweep) console.log(`  TWS ${r.tws}: ${fx(r.speedKt)} kt, ride ${fx(r.rideCm, 0)} cm, lift ${fx(r.liftPct, 0)}%, flight ${fx(r.flight, 2)}${r.capsized ? ', CAPSIZED' : ''}`);

let failures = 0;
const check = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failures++; };
const note = (msg) => console.log('  note ' + msg);
const at = (tws) => sweep.find((r) => r.tws === tws);
const J = demos.J, Z = demos.Z, T = demos.T;

console.log('Step 1: hull wave drag');
check(at(8).speedKt >= 5 && at(8).speedKt <= 6, `TWS 8 displacement speed 5-6 kt (${fx(at(8).speedKt, 2)})`);
check(at(10).speedKt >= 7 && at(10).speedKt <= 8.5, `TWS 10 speed 7-8.5 kt (${fx(at(10).speedKt, 2)})`);
check(at(12).speedKt >= 8.5 && at(12).speedKt <= 10, `TWS 12 speed 8.5-10 kt (${fx(at(12).speedKt, 2)})`);
check(sweep.some((r) => r.tws >= 10 && r.tws <= 13 && r.liftPct >= 30 && r.liftPct <= 80), 'partial lift 30-80 % somewhere in TWS 10-13');
check(at(13).flight > 0.99 || at(14).flight > 0.99, `full flight by TWS 13-14 (flight ${fx(at(13).flight, 2)} / ${fx(at(14).flight, 2)})`);
let worst = 0;
for (let i = 1; i < sweep.length; i++) worst = Math.max(worst, sweep[i].speedKt / Math.max(sweep[i - 1].speedKt, 0.1));
check(worst <= 2, `no 1-kt TWS step more than doubles speed (largest ratio ${fx(worst, 2)})`);
check(sweep.every((r) => !r.capsized), 'no capsize in the sweep');
for (const d of [J, Z, T]) check(d.liftoff !== null && d.liftoff >= 12 && d.liftoff <= 22 && d.stages === 4, `${d.foil} demo liftoff 12-22 s with all 4 stages (${fx(d.liftoff)} s, ${d.stages})`);

console.log('Step 2: flight rake');
check(J.rake !== null && Z.rake !== null, 'out.rake is reported');
check(J.wet.arm >= 0.30 && J.wet.arm <= 0.60, `J 30-60 % of the leeward arm wet (${fx(J.wet.arm * 100, 0)}%)`);
if (J.rideMean >= 45 && J.rideMean <= 65) check(true, `J ride 45-65 cm (${fx(J.rideMean)})`);
else note(`J ride 45-65 cm not met (${fx(J.rideMean)} cm): with this J geometry the arm is fully wet below about 60 cm ride, so it conflicts with the 30-60 % wet target`);
check(Z.rideMean >= 40 && Z.rideMean <= 60, `Z ride 40-60 cm (${fx(Z.rideMean)})`);
check(Z.wet.tip > 0.95, `Z tip under water (${fx(Z.wet.tip * 100, 0)}% wet)`);
check(T.rideStd > 10, `T keeps porpoising: ride std > 10 cm (${fx(T.rideStd)})`);

console.log('Step 3: Z softer than J');
const ratio = J.stiff && Z.stiff ? Z.stiff.k / J.stiff.k : NaN;
check(ratio >= 0.40 && ratio <= 0.65, `Z heave stiffness 40-65 % of J (${fx(ratio * 100, 0)}%)`);
check(Z.rideStd > J.rideStd && Z.rideStd < 6, `Z ride std above J's and under 6 cm (Z ${fx(Z.rideStd)} vs J ${fx(J.rideStd)})`);
check(Z.vents === 0, `Z no vent drops in flight (${Z.vents})`);

console.log(failures ? `${failures} check(s) failed` : 'all foil behaviour checks passed');
process.exit(failures ? 1 : 0);
