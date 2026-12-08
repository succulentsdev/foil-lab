// _physics_gates.mjs — acceptance gates for the physics overhaul (Hobie 14 J/Z/T, ILCA, AC50, AC75).
// Physics only (no three.js). Calm-water steady states, a wave-coupled run per boat, the takeoff demo, the shoreline
// autopilot's gybes and the AC boards' cant logic. Every case runs 25–40 s at the fixed 120 Hz step.
// Run:  node tests/_physics_gates.mjs [--json]          (exits non-zero if a gate fails)
// or in the browser (served root):  (await import('/tests/_physics_gates.mjs')).runGates(location.origin + '/')
const KT = 0.514444, R2D = 180 / Math.PI, H = 1 / 120;

export async function runGates(base, opts = {}) {
  const P = await import(base + 'physics.js');
  const { createDemo } = await import(base + 'demo.js');
  const { createCourse, trimFor } = await import(base + 'course.js');
  const { createWaves } = await import(base + 'waves.js');
  const res = [];
  const gate = (name, ok, detail) => { res.push({ name, pass: !!ok, detail }); };
  const inR = (v, a, b) => v >= a && v <= b;
  const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const r2 = (x) => Math.round(x * 100) / 100;

  // steady run: settle T s, stats over the last `tail` s
  function run(boat, ctl, { T = 30, tail = 8, waves = false, onStep = null } = {}) {
    P.setBoatClass(boat);
    let w = null;
    if (waves) { w = createWaves({ spectrum: 'gerstner4' }); w.setMode('chop'); }
    const sim = P.createSim({ ...ctl, waves: w });
    sim.reset({ ...ctl, u0: ctl.u0 ?? 3 });
    const N = Math.round(T / H), nT = Math.round(tail / H);
    const A = { ride: [], kt: [], pitch: [], heel: [], lee: [], flight: [], lwShare: [], wwWet: [], planeLift: [] };
    let vent = 0, onsets = 0, vPrev = false, cap = false;
    for (let i = 0; i < N; i++) {
      if (w) w.update(H, ctl.tws * KT, -Math.PI / 2);
      const o = sim.step(H);
      if (onStep) onStep(sim, o, i * H);
      if (o.capsized) { cap = true; break; }
      if (i >= N - nT) {
        const ww = o.crew.side > 0 ? 1 : 0, lw = 1 - ww;
        A.ride.push(o.ride); A.kt.push(o.speedKt); A.pitch.push(o.pitch * R2D);
        A.heel.push(-o.roll * o.crew.side * R2D);                 // + = heeled to leeward
        A.lee.push(o.leewayDeg); A.flight.push(o.flight); A.planeLift.push(o.planeLift || 0);
        const tot = o.liftSide[0] + o.liftSide[1];
        A.lwShare.push(tot > 1 ? o.liftSide[lw] / tot : 0);
        A.wwWet.push(o.wetSide[ww]);
        const v = o.ventilating[0] || o.ventilating[1];
        if (v) vent++; if (v && !vPrev) onsets++; vPrev = v;
      }
    }
    if (cap) return { capsized: true };
    return {
      capsized: false, ride: r2(mean(A.ride)), rideMin: r2(Math.min(...A.ride)), rideMax: r2(Math.max(...A.ride)),
      kt: r2(mean(A.kt)), pitch: r2(mean(A.pitch)), heel: r2(mean(A.heel)), heelMax: r2(Math.max(...A.heel)), leeway: r2(mean(A.lee)),
      flight: r2(mean(A.flight)), vent: r2(vent / nT), onsets, lwShare: r2(mean(A.lwShare)), wwWet: r2(Math.max(...A.wwWet)),
      planeLift: Math.round(mean(A.planeLift)), rake: r2(sim.out.rake), cant: sim.out.cant.map(r2), sim,
    };
  }
  const show = (o) => { if (o.capsized) return 'CAPSIZED'; const { sim, ...rest } = o; return JSON.stringify(rest); };

  // ---------------- Hobie 14 ----------------
  const H14 = { tws: 15, twa: 100, mainSheet: 78, jibSheet: 78, crewMode: 'trapeze', crewX: -1, autoRake: true, rake: 4.0 };
  const J = run('hobie', { ...H14, foil: 'J' });
  // dynamic yaw (Dec 2026): the rudder now carries the helm load, so she sails at 1.5–2° of leeway (was < 1 with no yaw
  // moment at all) and the J/Z arcs turn some of that into lift: the speed band opens from 17.5 to 18.5 kt, leeway to 2.5°
  gate('H14 J 15kt/100: ride 0.35–0.50, 15–18.5 kt, pitch 1.0–2.3°, leeward > 55 %, no steady vent',
    !J.capsized && inR(J.ride, 0.35, 0.50) && inR(J.kt, 15, 18.5) && inR(J.pitch, 1.0, 2.3) && J.lwShare > 0.55 && J.vent === 0, show(J));
  const Z = run('hobie', { ...H14, foil: 'Z' });
  gate('H14 Z 15kt/100: ride 0.35–0.50, 15–18.5 kt, pitch 1.0–2.3°, leeway < 2.5°',
    !Z.capsized && inR(Z.ride, 0.35, 0.50) && inR(Z.kt, 15, 18.5) && inR(Z.pitch, 1.0, 2.3) && Math.abs(Z.leeway) < 2.5, show(Z));
  const T = run('hobie', { ...H14, foil: 'T', autoRake: false, rake: 4.0 });
  gate('H14 T fixed rake: porpoises (ride swing > 0.25 m, cyclic ventilation)',
    !T.capsized && T.rideMax - T.rideMin > 0.25 && T.onsets >= 2, show(T));
  const sweep = [12, 15, 18, 20].map((tws) => run('hobie', { ...H14, foil: 'J', tws }));
  const kts = sweep.map((o) => o.capsized ? NaN : o.kt);
  gate('H14 J speed rises 12→15→18→20 kt TWS, no 14.3 kt plateau, no capsize',
    kts.every((k, i) => Number.isFinite(k) && (i === 0 || k > kts[i - 1] + 0.2)) && kts[3] > 16.5, 'kt ' + kts.join(' / ') + ' heel ' + sweep.map((o) => o.heel).join(' / '));
  // gust: 15 → 21 kt for 6 s on a reach; she heels a little more but stays up
  {
    let hMax = 0;
    const g = run('hobie', { ...H14, foil: 'Z' }, { T: 40, tail: 14, onStep: (sim, o, t) => {
      if (t > 26 && t < 32) sim.setControls({ tws: 21 }); else if (t >= 32) sim.setControls({ tws: 15 });
      if (t > 26) hMax = Math.max(hMax, -o.roll * o.crew.side * R2D);
    } });
    gate('H14 gust 15→21 kt: heels dynamically (peak 8–14°), no capsize', !g.capsized && inR(hMax, 8, 14), 'peak heel ' + r2(hMax) + ' ' + show(g));
  }
  // takeoff demo, all three foils
  for (const foil of ['J', 'Z', 'T']) {
    P.setBoatClass('hobie');
    const sim = P.createSim({ foil });
    let lift = null;
    const demo = createDemo(sim, { onStage: (s) => { if (s.index === 2) lift = demo.time; } });
    sim.setControls({ foil }); demo.start();
    let t = 0;
    while (demo.playing && t < 60) { sim.step(H); demo.tick(sim.out, H); t += H; if (sim.out.capsized) break; }
    gate(`H14 ${foil} takeoff demo lifts off in 10–22 s`, lift !== null && inR(lift, 10, 22) && !sim.out.capsized, 'liftoff ' + (lift === null ? 'none' : r2(lift) + ' s'));
  }
  // shoreline autopilot: two clean gybes
  {
    P.setBoatClass('hobie');
    const sim = P.createSim({ foil: 'J' });
    const course = createCourse(sim);
    course.start();
    let t = 0;
    while (t < 420) { sim.step(H); course.update(H, sim.out); t += H; if (course.log.filter((e) => e.type === 'gybe-done').length >= 2) break; }
    const gy = course.log.filter((e) => e.type === 'gybe-done').length, bad = course.log.filter((e) => e.type === 'capsized' || e.type === 'aground').length;
    gate('H14 shoreline autopilot: 2 gybes, no capsize / grounding', gy >= 2 && bad === 0 && !sim.out.capsized, `gybes ${gy}, bad ${bad}, t ${r2(t)} s`);
  }

  // ---------------- ILCA ----------------
  const tr = (twa) => trimFor(twa);
  const ilcaFly = [8, 12, 15, 18].map((tws) => run('ilca', { foil: 'J', tws, twa: 100, ...tr(100), crewMode: 'trapeze', crewX: -0.6 }));
  gate('ILCA never foils (flight 0, no foil lift) at 8/12/15/18 kt', ilcaFly.every((o) => !o.capsized && o.flight === 0 && o.ride < 0.05),
    ilcaFly.map((o) => o.capsized ? 'CAP' : `${o.kt}kt ride ${o.ride}`).join(' | '));
  const iUp = run('ilca', { foil: 'J', tws: 12, twa: 45, mainSheet: 92, jibSheet: 0, crewMode: 'trapeze', crewX: -0.3 });
  gate('ILCA upwind 45°/12 kt: 4.5–5.8 kt, heel 10–18°', !iUp.capsized && inR(iUp.kt, 4.5, 5.8) && inR(iUp.heel, 10, 18), show(iUp));
  const iRch = run('ilca', { foil: 'J', tws: 16, twa: 120, ...tr(120), crewMode: 'trapeze', crewX: -1 });
  gate('ILCA broad reach 120°/16 kt: planes at 9–13 kt, pitch +2–5°, no capsize', !iRch.capsized && inR(iRch.kt, 9, 13) && inR(iRch.pitch, 2, 5) && iRch.planeLift > 0, show(iRch));

  // ---------------- AC50 / AC75 ----------------
  const AC = { foil: 'J', twa: 100, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', crewX: -0.3, autoRake: true, rake: 4.0, u0: 6 };
  for (const [id, g] of [['ac50', { kt: [34, 42], ride: [1.1, 1.45], pitch: [0, 2], heel: [-3, 6], up: [26, 33], upTwa: 48 }],
    ['f50', { kt: [34, 43], ride: [1.15, 1.5], pitch: [0, 2], heel: [-3, 6], up: [26, 33], upTwa: 48 }],
    ['ac72', { kt: [36, 44], ride: [1.4, 1.8], pitch: [-0.5, 2], heel: [-3, 6], up: [13, 30], upTwa: 48, upFly: false }],
    ['ac75', { kt: [38, 48], ride: [1.25, 1.65], pitch: [0, 2], heel: [-4, 4], up: [30, 37], upTwa: 45 }],
    ['ac40', { kt: [33, 42], ride: [0.85, 1.15], pitch: [-0.5, 2], heel: [-4, 5], up: [24, 31], upTwa: 46 }]]) {
    const U = id.toUpperCase();
    const reach = run(id, { ...AC, tws: 15 }, { T: 40 });
    gate(`${U} 15kt/100: ${g.kt[0]}–${g.kt[1]} kt, ride ${g.ride[0]}–${g.ride[1]}, pitch ${g.pitch[0]}–${g.pitch[1]}°, heel ${g.heel[0]}–${g.heel[1]}°, windward board dry`,
      !reach.capsized && inR(reach.kt, ...g.kt) && inR(reach.ride, ...g.ride) && inR(reach.pitch, ...g.pitch) && inR(reach.heel, ...g.heel) && reach.wwWet === 0, show(reach));
    const up = run(id, { ...AC, tws: 15, twa: g.upTwa, u0: 14 }, { T: 40 });   // bears up from a foiling start
    gate(`${U} upwind ${g.upTwa}°/15 kt: ${g.upFly === false ? 'sails' : 'foils'} at ${g.up[0]}–${g.up[1]} kt`, !up.capsized && (g.upFly === false || up.flight > 0.99) && inR(up.kt, ...g.up), show(up));
    const lo = [10, 18].map((tws) => run(id, { ...AC, tws, u0: 12 }, { T: 40 }));
    gate(`${U} 10 / 18 kt TWS reach: flies, windward board dry, no capsize`, lo.every((o) => !o.capsized && o.flight > 0.99 && o.wwWet === 0),
      lo.map((o) => o.capsized ? 'CAP' : `${o.kt}kt ride ${o.ride} heel ${o.heel}`).join(' | '));
    const wv = run(id, { ...AC, tws: 15 }, { T: 40, waves: true });
    gate(`${U} wave-coupled 15 kt chop: flies, no capsize`, !wv.capsized && wv.flight > 0.95, show(wv));
    // boards: both down while slow, windward up once flying, both down again right after a tack/gybe
    {
      P.setBoatClass(id);
      const sim = P.createSim({ ...AC, tws: 15 }); sim.reset({ ...AC, tws: 15, u0: 1 });
      const slow = sim.out.cant.slice();
      for (let i = 0; i < 40 / H; i++) sim.step(H);
      const flying = sim.out.cant.slice();
      // dynamic yaw: the reach-to-reach gybe takes real time, and the boards swap when the wind crosses the stern
      const side0 = sim.st.tackSide;
      sim.setTackSide(-side0);
      for (let i = 0; i < 30 / H && sim.st.tackSide === side0; i++) sim.step(H);
      let inTack = [0, 0];
      for (let i = 0; i < 2.2 / H; i++) { sim.step(H); if (i * H > 1.6 && i * H < 1.7) inTack = sim.out.cant.slice(); }   // after the old windward board's travel
      for (let i = 0; i < 12 / H; i++) sim.step(H);
      const after = sim.out.cant.slice(), ww = sim.st.tackSide > 0 ? 1 : 0;
      gate(`${U} boards: both down slow, windward up flying, both down in the tack, new windward up after`,
        slow[0] === 0 && slow[1] === 0 && Math.max(...flying) > 0.99 && Math.max(...inTack) < 0.6 && after[ww] > 0.99 && after[1 - ww] === 0 && !sim.out.capsized,
        JSON.stringify({ slow, flying: flying.map(r2), inTack: inTack.map(r2), after: after.map(r2) }));
    }
  }
  // ---------------- dynamic yaw (rudder, helm balance, turns, tack, irons) ----------------
  {
    const D2R = Math.PI / 180;
    const flyH = (extra = {}) => { P.setBoatClass('hobie'); const c = { ...H14, foil: 'J', ...extra }; const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); for (let i = 0; i < 30 / H; i++) sim.step(H); return sim; };
    // classic mode is the old model, unchanged
    const C = run('hobie', { ...H14, foil: 'J', yaw: 'classic' });
    gate('H14 J classic yaw (?yaw=classic) still matches the old steady state: 16–17.2 kt, ride 0.35–0.50',
      !C.capsized && inR(C.kt, 16, 17.2) && inR(C.ride, 0.35, 0.50), show(C));
    // turn response: the helmsman reaches a 40° head-up / bear-away briskly, without overshoot
    const turn = (boat, from, to, u0) => {
      P.setBoatClass(boat); const c = { ...(boat === 'hobie' ? H14 : { autoRake: true }), foil: 'J', tws: 15, twa: from };
      const sim = P.createSim(c); sim.reset({ ...c, u0 }); for (let i = 0; i < 30 / H; i++) sim.step(H);
      sim.setControls({ twa: to }); let tR = null, peak = from, lee = 0;
      for (let i = 0; i < 12 / H; i++) { const o = sim.step(H); if (tR === null && Math.abs(o.twaTrue - to) < 2) tR = i * H; peak = to > from ? Math.max(peak, o.twaTrue) : Math.min(peak, o.twaTrue); lee = Math.max(lee, Math.abs(o.leewayDeg)); }
      return { tR, over: Math.abs(peak - to), lee, cap: sim.out.capsized };
    };
    const tH = [turn('hobie', 100, 60, 3), turn('hobie', 60, 100, 3)], tA = [turn('ac75', 100, 60, 12), turn('ac75', 60, 100, 12)];
    // peak leeway = the skid at turn entry of a full-rate 40° head-up (under a second); the hulls' light lateral grip lets her slide
    gate('Turns: 40° in 1.5–4 s (H14) / 2.5–6 s (AC75), overshoot < 5°, peak (entry-skid) leeway < 18°, no capsize',
      tH.every((r) => r.tR !== null && inR(r.tR, 1.5, 4) && r.over < 5 && r.lee < 18 && !r.cap) && tA.every((r) => r.tR !== null && inR(r.tR, 2.5, 6) && r.over < 5 && r.lee < 18 && !r.cap),
      JSON.stringify([...tH, ...tA].map((r) => ({ t: r.tR && r2(r.tR), over: r2(r.over), lee: r2(r.lee) }))));
    // helm balance: a controllable rudder angle hull-down, flying, and right through the takeoff
    const bal = [];
    for (const [boat, u0] of [['hobie', 1], ['ac50', 1], ['ac75', 1]]) {
      P.setBoatClass(boat); const c = { ...(boat === 'hobie' ? H14 : { autoRake: true }), foil: 'J', tws: 15 };
      const sim = P.createSim(c); sim.reset({ ...c, u0 }); let mx = 0, disp = null;
      for (let i = 0; i < 40 / H; i++) { const o = sim.step(H); if (i * H > 3) mx = Math.max(mx, Math.abs(o.rudderDeg)); if (disp === null && o.flight < 0.1 && i * H > 6) disp = o.rudderDeg; }
      bal.push({ boat, max: r2(mx), disp: disp === null ? null : r2(disp), fly: r2(sim.out.rudderDeg), flight: r2(sim.out.flight) });
    }
    gate('Helm balance from rest at 15 kt / 100°: |rudder| < 10° through the takeoff, < 6° flying, all three take off',
      bal.every((b) => b.max < 10 && Math.abs(b.fly) < 6 && b.flight > 0.99), JSON.stringify(bal));
    // a hard 30° rudder throw at speed bleeds far more speed than a 12° turn (the stalled / sideslipping blade drags)
    const thr = [12, 30].map((d) => { const sim = flyH(); sim.setControls({ helm: 'rudder', rudder: -d }); for (let i = 0; i < 1.5 / H; i++) sim.step(H); return { d, kt: r2(sim.out.speedKt), cap: sim.out.capsized }; });
    gate('Rudder: a 30° throw at ~17 kt costs ≥ 2 kt more than a 12° one over 1.5 s, no capsize',
      thr[0].kt - thr[1].kt >= 2 && !thr[0].cap && !thr[1].cap, JSON.stringify(thr));
    // manual tack on the tiller (12 kt TWS, close reach): through the wind, crew across, no capsize, finite state
    {
      P.setBoatClass('hobie'); const c = { ...H14, foil: 'J', tws: 12, twa: 55, mainSheet: 90, jibSheet: 90, crewMode: 'hike' };
      const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); for (let i = 0; i < 25 / H; i++) sim.step(H);
      const side0 = sim.st.tackSide; sim.setControls({ helm: 'rudder', rudder: -20 }); let ok = true, t = 0, flipT = null;
      for (; t < 20; t += H) { const o = sim.step(H); if (!Number.isFinite(o.u + o.heading + o.roll)) ok = false; if (flipT === null && sim.st.tackSide !== side0) flipT = t;
        sim.setControls({ rudder: sim.st.tackSide !== side0 && o.twaTrue > 40 ? 0 : (o.u < 0 ? 20 : -20) }); if (o.capsized) break; }
      gate('Manual tack on the tiller (12 kt TWS): crew across in < 5 s, sailing the new tack at > 6 kt after 20 s, no capsize / NaN',
        ok && flipT !== null && flipT < 5 && sim.out.speedKt > 6 && !sim.out.capsized, `flip ${flipT && r2(flipT)} s, end twa ${r2(sim.out.twaTrue)}, kt ${r2(sim.out.speedKt)}`);
    }
    // irons: dead into the wind she slows, drifts astern, and a reversed tiller plus the backed jib get her out
    {
      P.setBoatClass('hobie'); const c = { ...H14, foil: 'J', tws: 12, twa: 90, mainSheet: 60, jibSheet: 60, crewMode: 'tramp' };
      const sim = P.createSim(c); sim.reset({ ...c, u0: 1 }); sim.setControls({ helm: 'rudder', rudder: 0 }); sim.st.psi = -Math.PI / 2 + 0.03;
      let minU = 9, ok = true, out = null;
      for (let t = 0; t < 30; t += H) { const o = sim.step(H); minU = Math.min(minU, o.u); if (!Number.isFinite(o.u + o.heading + o.roll + o.w)) ok = false;
        if (t > 4) sim.setControls({ rudder: o.u < 0 ? 25 : -25 }); if (out === null && o.twaTrue > 35) out = t; }
      // (≈ 13 s since an over-eased main luffs instead of wrongly "backing" and shoving her out)
      gate('Irons: drifts astern (u < 0), out of irons (TWA > 35°) within 15 s, no capsize / NaN',
        ok && minU < 0 && out !== null && out < 15 && !sim.out.capsized, `min u ${r2(minU)} m/s, out at ${out && r2(out)} s`);
    }
  }

  // ---------------- wind texture and the Sim assist level ----------------
  {
    const gusty = (seed, extra = {}) => {
      P.setBoatClass('hobie'); const c = { ...H14, foil: 'J', gust: 0.25, shift: 10, windSeed: seed, ...extra };
      const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); let lo = 99, hi = 0, twaErr = 0, trace = 0;
      for (let i = 0; i < 120 / H; i++) { const o = sim.step(H); lo = Math.min(lo, o.windKt); hi = Math.max(hi, o.windKt);
        if (i * H > 30) twaErr = Math.max(twaErr, Math.abs(o.twaTrue - 100)); if (i % 120 === 0) trace = (trace * 31 + Math.round(o.px * 1000) + Math.round(o.pz * 1000)) % 1e9; }
      return { lo: r2(lo), hi: r2(hi), twaErr: r2(twaErr), trace, cap: sim.out.capsized, kt: r2(sim.out.speedKt) };
    };
    const a1 = gusty(7), a2 = gusty(7), b1 = gusty(8);
    gate('Wind field: same seed → identical 120 s run, another seed differs, puffs 0.8–1.3 × TWS',
      a1.trace === a2.trace && a1.trace !== b1.trace && a1.lo >= 12 && a1.hi <= 19.5 && a1.hi > 16.5, JSON.stringify({ a1, b1 }));
    gate('Gusty + shifty 120 s (Full assists): helmsman holds TWA within 4° through the shifts, no capsize',
      !a1.cap && !b1.cap && a1.twaErr < 4 && b1.twaErr < 4, `twaErr ${a1.twaErr} / ${b1.twaErr}, kt ${a1.kt} / ${b1.kt}`);
    // Sim: only a last-resort easer. She flies on the edge, survives a 15 → 21 kt gust, and a timely ease lowers the heel peak
    const simRun = (ease) => {
      P.setBoatClass('hobie'); const c = { ...H14, foil: 'J', mainSheet: 65, jibSheet: 65, autoEase: 'late' };
      const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); for (let i = 0; i < 30 / H; i++) sim.step(H);
      const fly0 = sim.out.flight; sim.setControls({ tws: 21 }); let mx = 0, done = false;
      for (let i = 0; i < 10 / H; i++) { const o = sim.step(H); const heel = -o.roll * o.crew.side * R2D; mx = Math.max(mx, heel);
        if (ease && !done && heel > 17) { sim.setControls({ mainSheet: 35, jibSheet: 45 }); done = true; } }
      return { fly0: r2(fly0), peak: r2(mx), cap: sim.out.capsized };
    };
    const sNo = simRun(false), sYes = simRun(true);
    gate('Sim assists: flies at 15 kt on the edge, survives a 21 kt gust, a timely ease cuts the heel peak by ≥ 2°',
      sNo.fly0 > 0.99 && !sNo.cap && !sYes.cap && sNo.peak - sYes.peak >= 2, JSON.stringify({ sNo, sYes }));
  }

  // ---------------- new boat classes: 49er, 18ft skiff, J-class ----------------
  {
    const TT = [[40, 92, 92], [60, 86, 86], [75, 84, 84], [90, 80, 80], [105, 74, 74], [120, 64, 62], [140, 50, 46], [160, 38, 34], [180, 28, 24]];
    const trimFor = (twa) => { const a = Math.min(Math.max(twa, 40), 180); for (let i = 1; i < TT.length; i++) if (a <= TT[i][0]) { const p = TT[i - 1], q = TT[i], t = (a - p[0]) / (q[0] - p[0]); return [p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]; } return [28, 24]; };
    // mirrors app.js auto-trim: trim to the real TWA, and let the main go when the bow is near the wind
    const autoTrim = (sim, power = 1) => { const tw = sim.out.twaTrue ?? sim.ctl.twa; let [om, oj] = trimFor(tw); if (tw < 35) om = 20 + (om - 20) * Math.max(0, (tw - 20) / 15); const r = 60 * H;
      sim.setControls({ mainSheet: sim.ctl.mainSheet + clampN(6 + (om - 6) * power - sim.ctl.mainSheet, -r, r), jibSheet: sim.ctl.jibSheet + clampN(6 + (oj - 6) * power - sim.ctl.jibSheet, -r, r) }); };
    function clampN(v, a, b) { return v < a ? a : v > b ? b : v; }
    const WL = { '49er': 0.14, skiff18: 0.13, jclass: 1.30 };
    const steady = (id, twa, T) => {
      P.setBoatClass(id); const c = { tws: 15, twa, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', foil: 'J' };
      const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); let hx = 0;
      for (let i = 0; i < T / H; i++) { const o = sim.step(H); autoTrim(sim); if (i * H > T - 10) hx = Math.max(hx, -o.roll * o.crew.side * R2D); }
      const o = sim.out; return { kt: r2(o.speedKt), heel: r2(hx), rud: r2(o.rudderDeg), lee: r2(o.leewayDeg), cap: o.capsized };
    };
    const rest = (id) => { P.setBoatClass(id); const c = { tws: 0.01, twa: 90, foil: 'J' }; const sim = P.createSim(c); sim.reset({ ...c, u0: 0 }); for (let i = 0; i < 40 / H; i++) sim.step(H); return r2(-sim.out.ride); };
    const R = {}; for (const id of ['49er', 'skiff18', 'jclass']) R[id] = rest(id);
    gate('New classes float at the drawn waterline: skiffs within 4 cm, J-class within 10 cm',
      Math.abs(R['49er'] - WL['49er']) < 0.04 && Math.abs(R.skiff18 - WL.skiff18) < 0.04 && Math.abs(R.jclass - WL.jclass) < 0.10, JSON.stringify(R));
    const e49 = [steady('49er', 45, 40), steady('49er', 100, 40)], e18 = [steady('skiff18', 45, 40), steady('skiff18', 100, 40)];
    gate('49er 15 kt: upwind 45° 8–10.5 kt, two-sail reach 100° 14–19 kt, flat (< 14°), |rudder| < 6°, no capsize',
      inR(e49[0].kt, 8, 10.5) && inR(e49[1].kt, 14, 19) && e49.every((r) => r.heel < 14 && Math.abs(r.rud) < 6 && !r.cap), JSON.stringify(e49));
    gate('18ft skiff 15 kt: upwind 45° 9.5–12 kt, two-sail reach 100° 16–21 kt, flat (< 14°), |rudder| < 6°, no capsize',
      inR(e18[0].kt, 9.5, 12) && inR(e18[1].kt, 16, 21) && e18.every((r) => r.heel < 14 && Math.abs(r.rud) < 6 && !r.cap), JSON.stringify(e18));
    const ej = [steady('jclass', 45, 120), steady('jclass', 100, 120)];
    gate('J-Class 15 kt: upwind 45° 8.5–11 kt at 15–25° heel, reach 100° 10–13 kt, light weather helm (0 to 6° upwind)',
      inR(ej[0].kt, 8.5, 11) && inR(ej[0].heel, 15, 25) && inR(ej[1].kt, 10, 13) && inR(ej[0].rud, 0, 6) && ej.every((r) => !r.cap), JSON.stringify(ej));
    // autopilot tacks (the shore keeper's manoeuvre) with the trimmers following the real TWA
    const tack = (id, T, wait) => {
      P.setBoatClass(id); const c = { tws: 15, twa: 45, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', foil: 'J' };
      const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); for (let i = 0; i < T / H; i++) { sim.step(H); autoTrim(sim); }
      const s0 = sim.st.tackSide; sim.setTackSide(-s0); let flip = null, cap = false;
      for (let i = 0; i < wait / H; i++) { const o = sim.step(H); autoTrim(sim); if (flip === null && sim.st.tackSide !== s0) flip = r2(i * H); if (o.capsized) { cap = true; break; } }
      return { flip, twa: r2(sim.out.twaTrue), kt: r2(sim.out.speedKt), cap };
    };
    const tk = { '49er': tack('49er', 30, 20), skiff18: tack('skiff18', 30, 20), jclass: tack('jclass', 90, 120) };
    // IMOCA 60: canting keel as the crew lever, retracting C/J foils carrying a third to a half of her on a reach
    {
      const WLi = 0.40, rI = rest('imoca');
      const st = (twa, tws) => { P.setBoatClass('imoca'); const c = { tws, twa, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', foil: 'J', autoRake: true, rake: 4 };
        const sim = P.createSim(c); sim.reset({ ...c, u0: 4 }); for (let i = 0; i < 90 / H; i++) { sim.step(H); autoTrim(sim); }
        return { kt: r2(sim.out.speedKt), lift: r2(sim.out.liftPct), rud: r2(sim.out.rudderDeg), cap: sim.out.capsized }; };
      const im = [st(45, 15), st(100, 15), st(110, 20)], it = tack('imoca', 60, 90);
      gate('IMOCA 60: floats within 10 cm, upwind 8.5–12 kt, reach 15 kt 19–25 kt, 20 kt 25–32 kt with the foil carrying 35–60 %, light helm, tacks',
        Math.abs(rI - WLi) < 0.10 && inR(im[0].kt, 8.5, 12) && inR(im[1].kt, 19, 25) && inR(im[2].kt, 25, 32) && inR(im[2].lift, 35, 60)
          && im.every((r) => Math.abs(r.rud) < 6 && !r.cap) && it.flip !== null && it.flip < 15 && inR(it.twa, 40, 50) && !it.cap, JSON.stringify({ rest: rI, im, tack: it }));
    }
    gate('Autopilot tacks: skiffs across in < 4 s, J-Class in < 35 s; all back to 40–50° TWA and moving (skiffs > 7 kt, J > 6 kt)',
      tk['49er'].flip < 4 && tk.skiff18.flip < 4 && tk.jclass.flip < 35 && Object.values(tk).every((r) => r.flip !== null && inR(r.twa, 40, 50) && !r.cap)
        && tk['49er'].kt > 7 && tk.skiff18.kt > 7 && tk.jclass.kt > 6, JSON.stringify(tk));
  }

  // Corsair F27: 1.4 t displacement trimaran (floats' keel above the main hull's)
  {
    const up = run('corsairF27', { foil: 'J', tws: 12, twa: 45, mainSheet: 92, jibSheet: 92, crewMode: 'trapeze', crewX: -0.3 });
    gate('F27 upwind 45°/12 kt: 6.5–9 kt, heel 3–12°, no capsize', !up.capsized && inR(up.kt, 6.5, 9) && inR(up.heel, 3, 12), show(up));
    const rch = run('corsairF27', { foil: 'J', tws: 15, twa: 100, ...tr(100), crewMode: 'trapeze', crewX: -0.6 });
    gate('F27 reach 100°/15 kt: 10–14.5 kt on the leeward float, no capsize', !rch.capsized && inR(rch.kt, 10, 14.5) && rch.heel > 2, show(rch));
    const lt = run('corsairF27', { foil: 'J', tws: 8, twa: 90, ...tr(90), crewMode: 'trapeze', crewX: -0.6 });
    gate('F27 beam reach 90°/8 kt: 5.5–9 kt', !lt.capsized && inR(lt.kt, 5.5, 9), show(lt));
    const wv = run('corsairF27', { foil: 'J', tws: 15, twa: 100, ...tr(100), crewMode: 'trapeze', crewX: -0.6 }, { waves: true });
    gate('F27 wave-coupled 15 kt chop: no capsize', !wv.capsized && wv.kt > 7, show(wv));
  }

  // Gitana 17: 16 t foiling trimaran (leeward float L foil + centreboard, float T rudders, float keels above the main hull's)
  {
    const GF = { foil: 'J', twa: 100, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', crewX: -0.3, autoRake: true, rake: 4.0, u0: 6 };
    const r15 = run('gitana17', { ...GF, tws: 15 }, { T: 40 });
    gate('Gitana 17 15 kt/100: flies at 28–36 kt, heel 3–10°, no capsize', !r15.capsized && r15.flight > 0.9 && inR(r15.kt, 28, 36) && inR(r15.heel, 3, 10), show(r15));
    const r18 = run('gitana17', { ...GF, tws: 18, u0: 12 }, { T: 40 });
    gate('Gitana 17 18 kt/100: flies at 31–40 kt', !r18.capsized && r18.flight > 0.9 && inR(r18.kt, 31, 40), show(r18));
    const up = run('gitana17', { ...GF, tws: 15, twa: 48, u0: 14 }, { T: 40 });
    gate('Gitana 17 upwind 48°/15 kt: 20–31 kt, no capsize', !up.capsized && inR(up.kt, 20, 31), show(up));
    const wv = run('gitana17', { ...GF, tws: 15 }, { T: 40, waves: true });
    gate('Gitana 17 wave-coupled 15 kt chop: sails on, no capsize', !wv.capsized && wv.kt > 20, show(wv));
    P.setBoatClass('gitana17');
    const sim = P.createSim({ ...GF, tws: 15 }); sim.reset({ ...GF, tws: 15, u0: 6 });
    for (let i = 0; i < 40 / H; i++) sim.step(H);
    const ww = sim.st.tackSide > 0 ? 1 : 0;
    gate('Gitana 17 windward float foil raised, leeward down, centreboard halves both down', sim.out.cant[ww] > 0.95 && sim.out.cant[1 - ww] < 0.05,
      `cant ${sim.out.cant.map(r2).join(' / ')}`);
  }

  // Persico 69F: fixed V foils, crew on the racks; flies reaching (as the Nacra, she sails upwind on her hull here)
  {
    const PF = { foil: 'J', twa: 100, mainSheet: 80, jibSheet: 80, crewMode: 'trapeze', crewX: -0.3, autoRake: true, rake: 4.0, u0: 6 };
    const r15 = run('persico69f', { ...PF, tws: 15 }, { T: 40 });
    gate('69F 15 kt/100: flies at 24–30 kt, ride 0.4–0.9, no capsize', !r15.capsized && r15.flight > 0.99 && inR(r15.kt, 24, 30) && inR(r15.ride, 0.4, 0.9), show(r15));
    const r10 = run('persico69f', { ...PF, tws: 10, u0: 12 }, { T: 40 });
    gate('69F 10 kt/100: takes off, 14–21 kt', !r10.capsized && r10.flight > 0.99 && inR(r10.kt, 14, 21), show(r10));
    const up = run('persico69f', { foil: 'J', tws: 12, twa: 45, mainSheet: 92, jibSheet: 92, crewMode: 'trapeze', crewX: -0.3 });
    gate('69F upwind 45°/12 kt: sails at 5–10 kt, heel under 15°, no capsize', !up.capsized && inR(up.kt, 5, 10) && up.heel < 15, show(up));
    const wv = run('persico69f', { ...PF, tws: 15 }, { T: 40, waves: true });
    gate('69F wave-coupled 15 kt chop: flies, no capsize', !wv.capsized && wv.flight > 0.9, show(wv));
  }

  // Nacra 17: floats at the drawn waterline, takes off on a 15 kt reach and flies steady (no phugoid)
  {
    P.setBoatClass('nacra17');
    const rs = P.createSim({ tws: 0.01, twa: 90, foil: 'J', crewMode: 'tramp' }); rs.reset({ tws: 0.01, twa: 90, foil: 'J', crewMode: 'tramp', u0: 0 });
    for (let i = 0; i < 20 / H; i++) rs.step(H);
    const c = { ...H14, foil: 'J' }; const sim = P.createSim(c); sim.reset({ ...c, u0: 3 }); let tf = null, mn = 9, mx = -9;
    for (let i = 0; i < 70 / H; i++) { const o = sim.step(H); if (tf === null && o.flight > 0.99) tf = i * H; if (i * H > 40) { mn = Math.min(mn, o.ride); mx = Math.max(mx, o.ride); } }
    const n = { rest: r2(-rs.out.ride), takeoff: tf && r2(tf), ride: [r2(mn), r2(mx)], kt: r2(sim.out.speedKt), cap: sim.out.capsized };
    gate('Nacra 17 15 kt/100: floats within 4 cm of 0.12 m, airborne < 12 s, steady ride 0.4–0.95 m (swing < 0.15), 17–23 kt',
      Math.abs(n.rest - 0.12) < 0.04 && tf !== null && tf < 12 && mn > 0.4 && mx < 0.95 && mx - mn < 0.15 && inR(n.kt, 17, 23) && !n.cap, JSON.stringify(n));
  }

  // wave-coupled Hobie / ILCA
  {
    const wj = run('hobie', { ...H14, foil: 'J' }, { waves: true });
    gate('H14 J wave-coupled 15 kt chop: flies, < 20 % ventilation, no capsize', !wj.capsized && wj.flight > 0.9 && wj.vent < 0.2, show(wj));
    const wi = run('ilca', { foil: 'J', tws: 15, twa: 100, ...tr(100), crewMode: 'trapeze', crewX: -0.6 }, { waves: true });
    gate('ILCA wave-coupled 15 kt chop: sails, no capsize, no foiling', !wi.capsized && wi.flight === 0, show(wi));
  }
  P.setBoatClass('hobie');
  const failed = res.filter((r) => !r.pass).length;
  return { failed, total: res.length, results: res };
}

// node entry
if (typeof process !== 'undefined' && process.argv && /_physics_gates\.mjs$/.test(process.argv[1] || '')) {
  const { pathToFileURL } = await import('node:url');
  const path = await import('node:path');
  const root = pathToFileURL(path.resolve(path.dirname(process.argv[1]), '..') + path.sep).href;
  const out = await runGates(root);
  if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
  else for (const r of out.results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
  console.log(`${out.total - out.failed}/${out.total} gates pass`);
  process.exit(out.failed ? 1 : 0);
}
