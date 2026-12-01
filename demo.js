// Deterministic "Watch takeoff" demo. Same script for every foil, so J, Z and T can be compared fairly.
// The script drives the sim controls on the fixed physics step and reports stages for the HUD and camera.

export const DEMO_CONDITIONS = { tws: 15, twa: 100, rake: 4.5 };
// look 36 (Grant): the demo launches ~50 m off the beach east of NIC (world x, m off the shore), where the shoreline runs
// along her reach, so she flies ~40–55 m off over the clear shelf (app.js turns this into a start pose via course.js)
export const DEMO_START = { x: 480, offset: 90 };   // look 46: 90 m off shore = 12–15 ft zone with new 3-zone bathy

const TEXT = {
  displacement: {
    title: 'Displacement',
    text: 'Sheets eased, crew on the tramp. The hulls carry the full 395 lb and push a bow wave.',
  },
  skimming: {
    title: 'Hull skimming',
    text: 'Sheets on, crew out on the wire and aft. Foil lift is taking weight off the hulls and the drag hump drops away.',
  },
  liftoff: {
    title: 'Liftoff',
    text: 'Both hulls clear the water. The foils now carry the whole boat.',
  },
  flight: {
    J: { title: 'Steady flight', text: 'The J arm pierces the surface: climb higher and less of it is wet, so lift falls and the boat settles. Self-correcting.' },
    Z: { title: 'Steady flight', text: 'The 45° canted section sheds lift as the boat climbs; the flat tip carries the rest. Mostly self-correcting, with small height wobbles.' },
    T: { title: 'Unstable flight', text: 'A flat T wing makes the same lift at any depth, so nothing stops the climb until it breaches, ventilates and drops. Watch it porpoise.' },
  },
};
export const STAGE_KEYS = ['displacement', 'skimming', 'liftoff', 'flight'];

export function createDemo(sim, hooks = {}) {
  // hooks: onStage(stage), onControls(partial), onCamera(preset, opts), onToast(text), onDone()
  let playing = false, t = 0, stage = -1, liftT = null, foil = 'J', ventPrev = false, ventCount = 0, doneAt = null;
  const ramps = {};

  function setStage(i) {
    stage = i;
    const key = STAGE_KEYS[i];
    const tx = key === 'flight' ? TEXT.flight[foil] : TEXT[key];
    hooks.onStage && hooks.onStage({ index: i, count: STAGE_KEYS.length, key, title: tx.title, text: tx.text });
    const cam = ['orbit', 'follow', 'bow', 'follow'][i];   // stage 1 opens on the Orbit view (Drone view removed)
    hooks.onCamera && hooks.onCamera(cam, { duration: i === 0 ? 0.01 : 2.0 });
  }

  function ramp(name, to, dur) { ramps[name] = { from: sim.ctl[name], to, t: 0, dur }; }

  function start() {
    foil = sim.ctl.foil;
    const init = {
      ...DEMO_CONDITIONS, foil, mainSheet: 8, jibSheet: 8, jibFurl: 0, crewX: 0.2, crewMode: 'tramp', autoRake: false,
    };
    const pose = hooks.startPose ? hooks.startPose() : null;   // look 36: near the beach when the shore is known
    sim.reset({ ...init, u0: 1.6, ...(pose || {}) });
    for (const k of Object.keys(ramps)) delete ramps[k];
    hooks.onControls && hooks.onControls(init);
    playing = true; t = 0; liftT = null; ventPrev = false; ventCount = 0; doneAt = null;
    setStage(0);
    ramp('jibFurl', 1, 2.5);           // roll out the jib
  }

  function stop() { playing = false; for (const k of Object.keys(ramps)) delete ramps[k]; }

  // called once per fixed physics step
  function tick(o, h) {
    if (!playing) return;
    t += h;
    // ramps
    const changed = {};
    for (const [k, r] of Object.entries(ramps)) {
      r.t += h;
      const f = Math.min(1, r.t / r.dur);
      const v = r.from + (r.to - r.from) * (f * f * (3 - 2 * f));
      changed[k] = Math.round(v * 1000) / 1000;
      if (f >= 1) delete ramps[k];
    }
    if (Object.keys(changed).length) { sim.setControls(changed); hooks.onControls && hooks.onControls(changed); }

    // scripted crew actions at fixed times
    if (stage === 0 && Math.abs(t - 7.5) < h / 2) {     // (was 4.5 s; lower hull drag lifts off sooner, this keeps liftoff in 12–22 s)
      ramp('mainSheet', 78, 1.5); ramp('jibSheet', 78, 1.5);
    }
    if (stage === 0 && Math.abs(t - 8.3) < h / 2) {     // (was 5.3 s)
      sim.setControls({ crewMode: 'hike' }); hooks.onControls && hooks.onControls({ crewMode: 'hike' });
    }
    // look 36: the short chop's orbital flow can push liftPct over 30 % for a moment while still slow with the sheets
    // off; only count lift once the sheets are on and the crew is hiking (else she trapezes out unpowered and rolls in)
    if (stage === 0 && ((o.liftPct > 30 && t > 8.5) || o.speedKt > 9)) {
      setStage(1);
      sim.setControls({ crewMode: 'trapeze' }); hooks.onControls && hooks.onControls({ crewMode: 'trapeze' });
      ramp('crewX', -1, 1.5);
    }
    if (stage === 1 && o.flight > 0.99) {
      setStage(2); liftT = t;
      // once up, the crew takes rake off (physics.flightRake; the T foil stays on fixed rake so it still porpoises)
      sim.setControls({ autoRake: true }); hooks.onControls && hooks.onControls({ autoRake: true });
    }
    if (stage === 2 && t - liftT > 3.5) setStage(3);

    // ventilation events (any main foil)
    const v = o.ventilating[0] || o.ventilating[1];
    if (v && !ventPrev && stage >= 2) {
      ventCount++;
      if (foil === 'T' && (ventCount === 1 || ventCount === 3)) hooks.onToast && hooks.onToast(ventCount === 1
        ? 'Breach! The T wing reached the surface and ventilated. Lift collapses.'
        : 'Again: climb, breach, ventilate, drop. That repeating cycle is the T foil\'s height instability.');
    }
    ventPrev = v;
    if (stage === 3 && doneAt === null) doneAt = t + (foil === 'T' ? 14 : 10);
    if (doneAt !== null && t >= doneAt) { playing = false; hooks.onDone && hooks.onDone(); }
  }

  return {
    start, stop, tick,
    get playing() { return playing; },
    get stage() { return stage; },
    get time() { return t; },
  };
}
