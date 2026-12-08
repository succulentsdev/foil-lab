// Fixed-step rigid-body force model for a foiling Hobie 14 Turbo.
// No three.js dependency (runs in node for tuning).
// Level frame: x = boat heading (horizontal), y = up, z = starboard (horizontal). Boat attitude R = Rz(pitch)·Rx(roll).
import { KT, G, RHO_WATER, RHO_AIR, MASS, HULL, RIG, CREW, RUDDER, SIM, BOAT, BOAT_CLASSES } from './constants.js';
import { FOILS, RUDDER_FOIL, sideSegments, classFoil } from './foils.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- tiny vector helpers (arrays [x,y,z]) ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// rotation R = Rz(th)·Rx(ph) applied to boat-local vector
function rot(v, cth, sth, cph, sph) {
  const y1 = v[1] * cph - v[2] * sph, z1 = v[1] * sph + v[2] * cph;
  return [v[0] * cth - y1 * sth, v[0] * sth + y1 * cth, z1];
}
// inverse rotation (level -> boat)
function rotT(v, cth, sth, cph, sph) {
  const x1 = v[0] * cth + v[1] * sth, y1 = -v[0] * sth + v[1] * cth;
  return [x1, y1 * cph + v[2] * sph, -y1 * sph + v[2] * cph];
}

// ---------- hydro/aero coefficients ----------
export const HYDRO = {
  wingSlope: 4.6,          // dCL/dα per rad (finite span)
  wingCL0: 0.18,           // section camber of the main lifting wings (× n_y; not struts or rudder elevators)
  strutSlope: 3.6,
  stallDeg: 13,
  cd0: 0.012,
  kInduced: 0.07,
  ventEnterDepth: 0.25,    // × chord
  ventExitDepth: 0.60,
  ventExitTime: 0.40,
  ventLiftFactor: 0.12,
  pierceVentAlphaDeg: 10,
  hullCf: 0.0065,
  hullWetAreaPt: 0.55,     // m² per buoyancy point at 0.1 m depth
  // wave-making drag coefficient × weight still on the hulls. Slender cat hulls make a small hump (was 0.11 / Fr 0.45 /
  // W 0.20 / base 0.02, a planing-dinghy number that left the boat stuck at ~4 kt below 13.5 kt TWS, then jumping to flight).
  waveHump: 0.02, waveHumpFr: 0.64, waveHumpW: 0.16, waveBase: 0.0,
  // look 35 (waves.physicsSync, Grant's swell; ?waves=classic: 1 / 0 / 0, the old coupling): share of the wave orbital
  // flow the hulls and foils feel, and extra damping of heave and pitch rate (1/s) for reentryTime s after a hull or a
  // ventilated main foil re-enters on a crest
  orbitalBlend: 0.42, reentryHeaveDamp: 2.5, reentryPitchDamp: 3.0, reentryTime: 0.4,
  buoyFrK: 0.7,            // dynamic stiffening of the hull points with Froude number: × (1 + buoyFrK·clamp(Fr − 0.35, 0, 1.2)) (was 0.35)
  buoyDamp: 330,           // N·s/m per point
  platformCdA: 1.1,        // windage of hulls, rig, crew (m²)
  refDraft: 0.10,          // m: hull depth at which a buoyancy point has hullWetAreaPt of wetted area / full lateral grip
  yawRateMax: 0.35,        // rad/s: helm's peak turn rate
  turnHeelGain: 0,         // share of the centrifugal roll moment (m·u·r·cgY) applied in turns (0 = off)
  planing: null,           // { liftK (m² planing area), frStart, frFull, xCP, cl0, clPitch, pitchMax } (ILCA)
  autoEaseStartDeg: 8.5,   // leeward heel where the crew starts dumping the main (assist)
  twistCE: 0.3,            // fraction the sail CE height drops at a full (40°) ease, from twist
  easeRateK: 1.5,          // heel-rate term of the easer (deg of ease per deg/s of heeling): catches gusts early
  // ---- yaw dynamics (ctl.yaw 'dynamic'; 'classic' = the old kinematic heading slew) ----
  // Iyaw comes from MASS.Iyaw, else Ipitch + Iroll. The rotating-frame cross terms (−r·w on surge, +r·u on sway) use the
  // per-axis total masses (Kirchhoff); the Munk yaw moment (mz − mx)·u·w that this implies is deliberately left out.
  hullClrFwd: 0.8,         // forward weighting of the hull's lateral grip (see the buoyancy loop)
  hullLatK: 0.2,           // overall scale of that grip: it reuses the heave damping constant, ~20× a low-AR hull's lift (keeps tacks alive)
  hullGripRefU: 4.0,       // m/s where the speed-scaled hull grip equals the old linear damper
  hullGripMin: 0.25,       // floor of that scaling (a stopped hull still resists sliding sideways)
  rudderMaxDeg: 30,        // blade travel each way
  rudderRateDeg: 120,      // deg/s at rest; slower at speed: rate / (1 + kt / rudderRateKt)
  rudderRateKt: 12,
  rudderStallCd: 1.8,      // separated-flow drag on a stalled rudder blade: × (sin²α − sin²α_stall)
  helmKpsi: 1.5,           // autopilot helmsman: yaw rate asked per rad of heading error (capped at yawRateMax)
  helmWc: 3.0,             // yaw-rate loop bandwidth (rad/s): rudder = Iyaw·Wc·e / (rudder authority · u²)
  helmWi: 1.2,             // integral rate on the same term (holds the weather helm)
  easeLateDeg: 6,          // Sim assist level: the last-resort easer starts this much later …
  easeLateGain: 0.5,       // … at this share of the gains
  helmFF: 2.0,             // yaw-rate feedforward × rudder sideslip (boards add yaw damping on top of the rudder's own)
  helmKd: 4.0,             // rate-error gain × rudder sideslip
  helmIMaxDeg: 8,          // cap on that integral (trim, not steering)
  jibHoldDeg: 25,          // the crew lets the backed jib go once the bow is this far past the wind (ctl.jibHold overrides)
  reverseCd: 0.12,         // chordwise drag of a foil section in reversed flow
  ventOnTau: 0.12,         // s: ventilation lift loss ramps in this fast …
  ventOffTau: 0.35,        // … and reattaches this slowly
};

export const DEFAULTS = {
  tws: 15, twa: 100, mainSheet: 78, jibSheet: 78, jibFurl: 1,
  crewX: -0.8, crewMode: 'trapeze', rake: 4.0, foil: 'J',
  yaw: 'dynamic',          // 'dynamic': yaw rate from forces and rudder | 'classic': heading slews to the TWA target
  helm: 'twa',             // 'twa': built-in helmsman steers to ctl.twa with the rudder | 'rudder': ctl.rudder (deg) is the tiller
  rudder: 0,               // deg, + turns the bow toward port (ψ increasing)
  autoEase: true,          // the crew dumps the main past autoEaseStartDeg · 'late' = last resort only (Sim) · false = never
  gust: 0,                 // puff strength: fraction of TWS a typical puff adds (0 = steady wind, 0.25 = gusty)
  shift: 0,                // wind shifts: amplitude in degrees (dynamic yaw only)
  windSeed: 1,             // the same seed gives the same puffs and shifts
};
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---- wind texture: deterministic gust cells drifting downwind plus slow shifts (ctl.gust, ctl.shift, ctl.windSeed) ----
// The true wind blows from world +z toward −z (as the waves do). Puffs are a sum of four long-crested travelling waves
// (wavelengths 70–220 m) carried downwind at 0.85 × TWS, so they can be seen coming; lulls are shallower than puffs.
// Shifts swing the direction slowly (periods 35–95 s) with a little spatial variation. Same seed → the same wind.
export function makeWindField(seed = 1) {
  let a = (seed >>> 0) || 1;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const comp = (lo, hi) => { const L = lo + (hi - lo) * rnd(), d = rnd() * Math.PI * 2, k = (2 * Math.PI) / L; return { kx: k * Math.cos(d), kz: k * Math.sin(d), ph: rnd() * Math.PI * 2, w: 0.5 + rnd() }; };
  const g = [comp(70, 140), comp(90, 180), comp(120, 220), comp(70, 220)], sp = comp(250, 400);
  const wSum = g.reduce((t, c) => t + c.w, 0);
  const T1 = 35 + 30 * rnd(), T2 = 60 + 35 * rnd(), p1 = rnd() * 6.283, p2 = rnd() * 6.283;
  // x, z: world metres; t: s; twsMs: mean TWS (m/s). Returns n (−0.6..1, puff > 0) and the shift (−1..1, + veers clockwise)
  return (x, z, t, twsMs) => {
    const zz = z + 0.85 * twsMs * t;   // the pattern rides downwind (toward −z)
    let n = 0; for (const c of g) n += c.w * Math.sin(c.kx * x + c.kz * zz + c.ph);
    n = (n / wSum) * 1.25; n = Math.max(-1, Math.min(1, n)); if (n < 0) n *= 0.6;   // rarely clipped: puffs vary
    const sh = 0.6 * Math.sin((2 * Math.PI * t) / T1 + p1) + 0.25 * Math.sin((2 * Math.PI * t) / T2 + p2) + 0.15 * Math.sin(sp.kx * x + sp.kz * zz + sp.ph);
    return { n, shift: sh };
  };
}

// Flight-rake schedule (fix list step 2). Real foilers take off with extra rake/AoA and take it off once up.
// While the hulls are in (flight < 0.5) use the sailor's rake; once flying, ease toward RAKE_FLY.min as the boat
// speeds up past the takeoff speed. Pure: returns the target; step() eases toward it with RAKE_FLY.tau.
// rideT / kI: while flying, the crew also trims rake to hold ride height (adds rake back as she sinks, takes it off
// while she is high), so a foil with a weak height gradient (the J's flat lower arc) settles instead of hunting.
export const RAKE_FLY = { min: 0.8, fromKt: 10.5, spanKt: 4.5, tau: 1.5, rideT: 0.42, kI: 3.0, kD: 6 };   // kD: deg per m/s of heave
export function flightRake(baseRake, flight, speedKt) {
  if (!(flight >= 0.5) || baseRake <= RAKE_FLY.min) return baseRake;
  const f = clamp((speedKt - RAKE_FLY.fromKt) / RAKE_FLY.spanKt, 0, 1);
  return baseRake + (RAKE_FLY.min - baseRake) * f * f * (3 - 2 * f);
}

// Boat class (constants.BOAT_CLASSES): override the shared constant objects in place (everything that imports them
// sees the class), from a snapshot of the Hobie values. Call sim.reset() afterwards so the foils are rebuilt.
const CLASS_TARGETS = { mass: MASS, hull: HULL, rig: RIG, crew: CREW, rudder: RUDDER, hydro: HYDRO };
const CLASS_BASE = {};
for (const [k, obj] of Object.entries(CLASS_TARGETS)) {
  CLASS_BASE[k] = {};
  for (const p of Object.values(BOAT_CLASSES)) for (const key of Object.keys(p[k] || {})) CLASS_BASE[k][key] = obj[key];
}
CLASS_BASE.hydro.buoyDamp = HYDRO.buoyDamp;   // derived per class (buoyZeta); the Hobie keeps its tuned value
export function setBoatClass(id) {
  const p = BOAT_CLASSES[id] || BOAT_CLASSES.hobie;
  for (const [k, obj] of Object.entries(CLASS_TARGETS)) Object.assign(obj, CLASS_BASE[k], p[k] || {});
  BOAT.id = p.id;
  BOAT.foil = classFoil(p);
  // scaling rule: heave damping per buoyancy point from the point stiffness and the mass it carries (ζ ≈ 0.5), so a
  // 7 t boat neither bounces like a trampoline nor freezes; the Hobie keeps its hand-tuned value
  const zeta = p.hydro && p.hydro.buoyZeta;
  if (zeta) { const n = hullPointCount(), kPt = HULL.waterplaneStiffness / n; HYDRO.buoyDamp = 2 * zeta * Math.sqrt(kPt * MASS.total / n); }
  return p.id;
}

// sail polar (RIG.sailPolar, per class): soft Dacron (Hobie / ILCA) by default; rigid / twin-skin wings peak higher,
// later and with far less profile and induced drag
const SAIL_SOFT = { clMax: 1.30, alphaPeak: 0.35, cd0: 0.05, kInduced: 0.075, luffAlpha: 0.10 };   // luffAlpha: below this AoA the cloth flogs
function sailCoeffs(alpha, P = SAIL_SOFT) {
  // alpha = angle of attack of the sail (rad). Returns CL, CD, luff (0..1)
  const la = P.luffAlpha ?? 0.10, luff = clamp((la - alpha) / la, 0, 1);
  const ap = P.alphaPeak, cm = P.clMax;
  let CL;
  if (alpha <= 0) CL = 0.15 * Math.sin(alpha * 3);           // luffing: flogging, ~no lift
  else if (alpha < ap) CL = cm * Math.sin((alpha / ap) * Math.PI / 2);
  else CL = cm - 0.50 * clamp((alpha - ap) / (Math.PI / 2 - ap), 0, 1.3);
  const sep = Math.max(0, alpha - (ap - 0.05));
  const CD = P.cd0 + P.kInduced * CL * CL + 1.15 * Math.sin(sep) ** 2 + 0.06 * luff;
  return { CL: CL * (1 - 0.85 * luff), CD, luff };
}

// buoyancy points: springPointsX stations × springPointsZ lateral positions (cat: the two hull centrelines; monohull:
// centreline plus ±0.35·beam points that carry springWeightsZ of the stiffness, for hydrostatic roll stability, GM;
// trimaran: main hull plus the floats, springPointsY lifting the floats' keel line above the main hull's)
const hullZs = () => HULL.springPointsZ || [-HULL.centreZ, HULL.centreZ];
const hullZw = () => HULL.springWeightsZ || hullZs().map(() => 1 / hullZs().length);
function hullPointCount() { return HULL.springPointsX.length * hullZs().length; }

// keel height of a hull station (banana rocker)
function keelY(x) {
  const u = x / HULL.halfLength;
  return (x >= 0 ? HULL.rockerBow : HULL.rockerStern) * u * u;
}

export function createSim(initial = {}) {
  // optional shared wave model (waves.js): hulls and foils then feel the same surface the water shader draws
  let waves = initial.waves || null;
  initial = { ...initial }; delete initial.waves;
  const ctl = { ...DEFAULTS, ...initial };
  const st = {};
  const out = {};             // last-step diagnostics for UI/visuals
  let segsMain = [], segsRud = [];

  function buildSegs() {
    const cf = BOAT.foil;                          // boat class appendages (null: the Hobie and its foil choice)
    const f = cf ? cf.main : (FOILS[ctl.foil] || FOILS.J), rf = cf ? cf.rudder : RUDDER_FOIL;
    const both = (g, x) => g.centre ? sideSegments(g, 'stbd').map(s => ({ ...s, side: 1, ...x }))   // centreline: once
      : [...sideSegments(g, 'port').map(s => ({ ...s, side: 0, ...x })), ...sideSegments(g, 'stbd').map(s => ({ ...s, side: 1, ...x }))];
    segsMain = both(f, {});
    segsRud = both(rf, { rudder: true });
    if (!cf && ctl.foil === 'N') segsRud = segsRud.filter(s => !s.elevator);   // stock rudders: no elevator
    for (const s of [...segsMain, ...segsRud]) {
      const span = norm(sub(s.b, s.a));
      let n = norm(cross(span, [1, 0, 0]));      // perpendicular to span and chord (boat frame)
      if (n[1] < -1e-6 || (Math.abs(n[1]) < 1e-6 && n[2] < 0)) n = scale(n, -1);
      s.n = n; s.span = span; s.lenFull = len(sub(s.b, s.a));
      s.isWing = s.kind === 'wing';
      s.flat = s.isWing && n[1] > 0.95;           // nearly horizontal lifting surface
      s.a0 = s.a; s.b0 = s.b; s.n0 = s.n;        // rest pose (boards down) for cant / retract
    }
    // helmsman scaling: yaw moment per rad of rudder per (m/s)² (about 60 % of each blade immersed)
    const rx = segsRud.filter(s => !s.elevator);
    st.rudX = rx.length ? rx.reduce((t, s) => t + Math.abs(s.a[0] - CREW.cgBoatX), 0) / rx.length : 2;   // rudder lever (m)
    st.rudK = Math.max(1e-3, 0.5 * RHO_WATER * HYDRO.strutSlope * rx.reduce((t, s) => t + 0.6 * s.lenFull * s.chord * Math.abs(s.a[0] - CREW.cgBoatX), 0));
    // differential (aileron) flap: +1 on the inboard half of each board's wing, −1 on the outboard half
    for (const side of [0, 1]) {
      const fl = segsMain.filter((g) => g.side === side && g.flap);
      if (!fl.length) continue;
      const zc = fl.reduce((t, g) => t + Math.abs(g.a[2] + g.b[2]) / 2, 0) / fl.length;
      for (const g of fl) g.rollSgn = Math.abs(g.a[2] + g.b[2]) / 2 < zc ? 1 : -1;
    }
  }

  // ---- boat class boards: AC50 windward board retracts up its case, AC75 windward arm cants up about its pivot ----
  // st.cant[side] 0 = down … 1 = up (side 0 port, 1 stbd). Windward goes up once flying; both drop in displacement
  // (u < downKt, or hull down below upKt + 6 kt) and for bothDownT s after a tack / gybe, then the new windward one rises over C.travel s.
  function cantPose(C, side, c, p) {               // boat-frame point p of a board on this side at cant c
    if (C.mode === 'retract') return [p[0], p[1] + C.yOffset * c, p[2]];
    const sg = side ? 1 : -1, a = sg * C.raise * c, ca = Math.cos(a), sa = Math.sin(a);
    const dz = p[2] - sg * C.pivot[0], dy = p[1] - C.pivot[1];
    return [p[0], C.pivot[1] + dz * sa + dy * ca, sg * C.pivot[0] + dz * ca - dy * sa];
  }
  function updateCant(dt) {
    const C = BOAT.foil && BOAT.foil.cant;
    if (!C) return;
    const kt = st.u / KT;
    if (kt < C.downKt) st.cantDisp = true; else if (kt > C.upKt) st.cantDisp = false;
    // recovery: hull down and rolled well to windward (the raised arm / board is pulling her over) -> drop it too
    const hlC = -st.ph * st.tackSide * R2D;
    if ((out.flight ?? 1) < 0.2 && hlC < -8) st.cantDisp = true;
    st.tackT += dt;
    const ww = st.tackSide > 0 ? 1 : 0, rate = dt / C.travel;
    for (let side = 0; side < 2; side++) {
      const tgt = side === ww && !st.cantDisp && st.tackT > C.bothDownT ? 1 : 0;
      st.cant[side] = dt > 0 ? st.cant[side] + clamp(tgt - st.cant[side], -rate, rate) : st.cant[side];
    }
    for (const s of segsMain) {
      if (C.fixedLines && C.fixedLines.includes(s.line)) continue;   // centreline board halves stay down
      const c = st.cant[s.side];
      s.a = cantPose(C, s.side, c, s.a0); s.b = cantPose(C, s.side, c, s.b0);
      if (C.mode !== 'retract') { const o = cantPose(C, s.side, c, [0, C.pivot[1], (s.side ? 1 : -1) * C.pivot[0]]), q = cantPose(C, s.side, c, add(s.n0, [0, C.pivot[1], (s.side ? 1 : -1) * C.pivot[0]])); s.n = sub(q, o); }
    }
  }

  function crewGeom() {
    // CREW.autoHike (dinghy assist): the sailor only hikes as far as the boat needs (st.hike 0..1 of the mode's lever)
    const lever = (CREW.lever[ctl.crewMode] ?? 0.6) * (CREW.autoHike ? st.hike ?? 1 : 1);
    const side = st.tackSide;                     // +1 starboard is windward
    const x = lerp(CREW.xRange[0], CREW.xRange[1], (ctl.crewX + 1) / 2);
    // Trapeze uses the hiking CG height on purpose: on the wire the crew stands on the rail with their CG about
    // as high over the tramp as a hiker's hips; what changes is the lever (CREW.lever). The demo, course and
    // flight tuning are set with this height.
    const y = (ctl.crewMode === 'trapeze' ? 0.75 : ctl.crewMode === 'hike' ? 0.75 : 0.85) + (HULL.tramY - 0.45);
    return { x, y, z: side * lever, lever };
  }

  // ---- course hooks (pass 3; kinematics only, the force model is untouched) ----
  // Heading for a TWA on the current tack: starboard (tackSide +1) ψ = TWA − 90°, port (−1) ψ = 270° − TWA,
  // i.e. the port-tack mirror image about dead downwind (ψ = 90°, bow toward world −z). Both meet at TWA 180°.
  // Dynamic yaw: the helm aims for the commanded tack (st.tackCmd); the crew and boards (st.tackSide) cross over when the
  // wind actually does, so mid-manoeuvre the boat is never set up for a wind it does not have yet.
  // (with wind shifts the target heading follows the shifted wind: the helmsman holds the TWA, as a wind-mode autopilot does)
  const psiForTwa = (twa) => ((st.tackCmd ?? st.tackSide) < 0 ? Math.PI - (twa - 90) * D2R : (twa - 90) * D2R) - (ctl.yaw !== 'classic' ? st.shiftNow || 0 : 0);
  // Gybe/tack hook: put the wind on the other side. The crew crosses smoothly (crewGeom), the sails swap
  // sides through the apparent-wind sign, and the helm keeps the same TWA on the new tack.
  function setTackSide(side) {
    const sd = side < 0 ? -1 : 1;
    st.tackCmd = sd;
    if (ctl.yaw === 'classic' || ctl.helm === 'rudder') {
      if (sd !== st.tackSide) st.tackT = 0;   // boat class boards: both down through the manoeuvre
      st.tackSide = sd;
    }
    st.psiTarget = psiForTwa(ctl.twa);
  }

  function reset(opts = {}) {
    // optional start pose for the course: px, pz (world m), tackSide (±1); not stored in ctl
    const { px: px0, pz: pz0, tackSide: side0, ...rest } = opts;
    opts = rest;
    Object.assign(ctl, opts);
    buildSegs();
    st.t = 0;
    st.u = opts.u0 ?? 0.8;     // surge m/s
    st.w = 0;                  // sway (level-frame z) m/s
    st.yc = 0;                 // CG height (set below)
    st.vy = 0;
    st.th = 0; st.q = 0;       // pitch, pitch rate
    st.ph = 0; st.p = 0;       // roll, roll rate
    st.tackSide = side0 === -1 ? -1 : 1;   // starboard tack (default): wind from starboard, crew on +z
    st.tackCmd = st.tackSide; st.jibTack = st.tackSide;
    st.psi = psiForTwa(ctl.twa); st.psiTarget = st.psi;
    st.px = Number.isFinite(px0) ? px0 : 0; st.pz = Number.isFinite(pz0) ? pz0 : 0;
    st.ease = 0; st.easeI = 0; // crew easing the main (rad)
    st.vent = [{ on: false, t: 0, k: 0 }, { on: false, t: 0, k: 0 }];   // k: lift-loss ramp 0..1
    st.ventRud = [{ on: false, t: 0, k: 0 }, { on: false, t: 0, k: 0 }];
    st.hike = CREW.autoHike ? CREW.autoHike.min : 1;
    st.crew = crewGeom();      // smoothed crew position
    st.cgB = cgBoat();
    st.capsized = false;
    st.reT = 0; st.wasWet = true; st.wasVent = false;   // look 35
    st.rakeTrim = 0;
    st.rakeUsed = ctl.rake;    // rake actually in use (differs from ctl.rake only with ctl.autoRake)
    st.flap = 0; st.flapI = 0; st.flapRoll = 0; st.elev = 0; st.cantUp = 0; // boat class: ride-height flap (rad) and its integral, windward foil raised (0..1)
    st.cant = [0, 0]; st.tackT = 99; st.cantDisp = true; st.r = 0;
    st.delta = 0; st.helmI = 0;   // rudder angle (rad), helmsman integral (rad)
    updateCant(0);
    if (waves && waves.setPhysLength) waves.setPhysLength(0.6 * HULL.length);   // scaling rule: longer hulls average out more chop
    // settle: CG height such that origin starts ~10 cm sunk
    st.yc = -0.11 + rot(st.cgB, 1, 0, 1, 0)[1];
    st.accum = 0;
    step(0);                   // fill diagnostics
  }

  function cgBoat() {
    const m = MASS.total, mc = MASS.crew, C = BOAT.foil && BOAT.foil.cant, ma = C && C.armMass ? C.armMass : 0;
    const mb = MASS.boat - 2 * ma;
    const c = st.crew;
    let x = mb * CREW.cgBoatX + mc * c.x, y = mb * CREW.cgBoatY + mc * c.y, z = mc * c.z;
    if (ma) for (let side = 0; side < 2; side++) {   // AC75: the 1.35 t arm + bulb swings up and out to windward
      const sg = side ? 1 : -1, p = cantPose(C, side, st.cant ? st.cant[side] : 0, [BOAT.foil.x, C.armCG[1], sg * C.armCG[0]]);
      x += ma * p[0]; y += ma * p[1]; z += ma * p[2];
    }
    return [x / m, y / m, z / m];
  }

  function setControls(c) {
    const foilChanged = c.foil && c.foil !== ctl.foil;
    Object.assign(ctl, c);
    if (foilChanged) buildSegs();
    if (c.twa !== undefined) st.psiTarget = psiForTwa(ctl.twa);
  }

  // ---------- one fixed step ----------
  function step(dt) {
    const m = MASS.total;
    updateCant(dt);
    // dinghy auto-hike: hike out while she heels past the target, come in when she heels to windward; target heel
    // ≈13° upwind, flattening to ≈4° off the wind (how an ILCA is sailed)
    const AH = CREW.autoHike;
    if (AH && dt > 0) {
      const tgt = lerp(AH.upwindDeg, AH.reachDeg, clamp((ctl.twa - 60) / 50, 0, 1));
      const hl = -st.ph * st.tackSide * R2D, hr = -st.p * st.tackSide * R2D;
      st.hike = clamp(st.hike + dt * AH.rate * (hl - tgt + 1.5 * hr), AH.min, 1);
    }
    // crew moves smoothly (≈0.6 s)
    const cTarget = crewGeom();
    const kc = dt > 0 ? 1 - Math.exp(-dt / 0.25) : 1;
    // keep the origin fixed while the CG shifts
    const c0 = Math.cos(st.th), s0 = Math.sin(st.th), c1 = Math.cos(st.ph), s1 = Math.sin(st.ph);
    const originY = st.yc - rot(st.cgB, c0, s0, c1, s1)[1];
    st.crew = { x: lerp(st.crew.x, cTarget.x, kc), y: lerp(st.crew.y, cTarget.y, kc), z: lerp(st.crew.z, cTarget.z, kc), lever: cTarget.lever };
    st.cgB = cgBoat();
    st.yc = originY + rot(st.cgB, c0, s0, c1, s1)[1];

    // ---- rudder: the tiller (helm 'rudder') or the helmsman's yaw-rate loop (helm 'twa'), slewed at a speed-sensitive rate ----
    const dyn = ctl.yaw !== 'classic';
    const dMax = HYDRO.rudderMaxDeg * D2R;
    if (dyn && dt > 0) {
      let dCmd;
      if (ctl.helm === 'rudder') dCmd = clamp((ctl.rudder || 0) * D2R, -dMax, dMax);
      else {
        const Iy = MASS.Iyaw ?? MASS.Ipitch + MASS.Iroll;
        if (st.shiftNow) st.psiTarget = psiForTwa(ctl.twa);   // track the shifting wind
        const rDes = clamp(HYDRO.helmKpsi * wrapPi(st.psiTarget - st.psi), -HYDRO.yawRateMax, HYDRO.yawRateMax);
        const uh = Math.max(Math.abs(st.u), 2);
        const per = Iy / (st.rudK * uh * uh);     // rad of rudder per rad/s² of yaw acceleration (inertia)
        const damp = st.rudX / uh;                 // rad of rudder per rad/s of yaw rate: the blade's own sideslip r·x/u
        const e = rDes - st.r;
        // feedforward on the asked rate (beats the yaw damping of rudders and boards), PI on the rate error
        const raw = HYDRO.helmFF * damp * rDes + (HYDRO.helmWc * per + HYDRO.helmKd * damp) * e + st.helmI;
        // anti-windup: the integral only holds the trim (weather helm), and stops charging while the blade is at its stop
        if (Math.abs(raw) < dMax || raw * e < 0) {
          const iMax = HYDRO.helmIMaxDeg * D2R;
          st.helmI = clamp(st.helmI + dt * HYDRO.helmWi * (HYDRO.helmWc * per + HYDRO.helmKd * damp) * e, -iMax, iMax);
        }
        // a helmsman keeps the blade near its best lift: no more than the stall angle plus what the turn itself takes off
        // the blade (r·x/u); a heavy boat's yaw-rate loop would otherwise slam it to the stop and drag her to a halt
        const dHelm = Math.min(dMax, HYDRO.stallDeg * D2R * 1.1 + Math.abs(st.r) * st.rudX / uh);
        dCmd = clamp(raw, -dHelm, dHelm);
        // going astern (stalled in a tack, blown back in irons) the rudder works reversed, so he reverses the helm
        if (st.u < -0.2) { dCmd = -dCmd; st.helmI = 0; }
      }
      const rate = HYDRO.rudderRateDeg * D2R / (1 + Math.abs(st.u) / KT / HYDRO.rudderRateKt);
      st.delta += clamp(dCmd - st.delta, -rate * dt, rate * dt);
    } else if (!dyn) st.delta = 0;
    const cth = c0, sth = s0, cph = c1, sph = s1;
    const cgL = rot(st.cgB, cth, sth, cph, sph);   // CG offset from origin, level frame
    const origin = [0, originY, 0];
    const cgPos = add(origin, cgL);
    const omega = [st.p, dyn ? st.r : 0, st.q];    // level-frame angular velocity (roll about x, yaw about y, pitch about z)
    const vCG = [st.u, st.vy, st.w];
    const velAt = (pL) => add(vCG, cross(omega, sub(pL, cgPos))); // pL = level-frame point (absolute)
    // ---- waves: surface height and orbital velocity at a level-frame point ----
    const cps0 = Math.cos(st.psi), sps0 = Math.sin(st.psi);
    const wx = (pL) => st.px + pL[0] * cps0 + pL[2] * sps0;
    const wz = (pL) => st.pz - pL[0] * sps0 + pL[2] * cps0;
    const surf = waves ? (pL) => waves.heightAt(wx(pL), wz(pL), st.t, true) : () => 0;   // look 36: the boat's filtered view of the chop
    const _ov = [0, 0, 0];
    const sync = !!(waves && waves.physicsSync);   // look 35
    const ob = sync ? HYDRO.orbitalBlend : 1;
    const waterVel = waves ? (pL) => {            // level frame
      waves.velocityAt(wx(pL), pL[1], wz(pL), st.t, _ov, true);
      return [(_ov[0] * cps0 - _ov[2] * sps0) * ob, _ov[1] * ob, (_ov[0] * sps0 + _ov[2] * cps0) * ob];
    } : () => [0, 0, 0];
    const relVel = (pL) => sub(velAt(pL), waterVel(pL));   // point velocity through the water

    let F = [0, -m * G, 0];
    let M = [0, 0, 0];
    const applyAt = (pL, f) => { F = add(F, f); M = add(M, cross(sub(pL, cgPos), f)); };

    // ---- hull buoyancy + hull drag (6 points) ----
    const contacts = [];
    let buoy = 0, wetArea = 0;
    const Fr = Math.abs(st.u) / Math.sqrt(G * HULL.length);
    const zs = hullZs(), zw = hullZw(), nX = HULL.springPointsX.length;
    const kSt = HULL.waterplaneStiffness / nX;               // per station (all lateral points together)
    const fyMin = -0.7 * m * G / (nX * zs.length), rd = HYDRO.refDraft;
    let nWet = 0;
    for (let iz = 0; iz < zs.length; iz++) {
      const kPt = kSt * zw[iz], dmp = HYDRO.buoyDamp;   // per-point heave damping (monohull side points too: roll damping)
      const yOff = HULL.springPointsY ? HULL.springPointsY[iz] : 0;   // trimaran floats: their keel sits above the main hull's
      for (const x of HULL.springPointsX) {
      const xr = x / HULL.halfLength, kx = xr > 0.2 ? 1.45 : xr < -0.2 ? 1.15 : 0.4;
        const pB = [x, keelY(x) + yOff, zs[iz]];
        const pL = add(origin, rot(pB, cth, sth, cph, sph));
        const depth = surf(pL) - pL[1];
        contacts.push({ local: pB, depth });
        if (depth > 0) {
          const v = relVel(pL);
          const d = Math.min(depth, HULL.depth);
          let fy = kPt * kx * d * (1 + HYDRO.buoyFrK * clamp(Fr - 0.35, 0, 1.2)) - dmp * v[1];
          fy = Math.max(fy, fyMin);
          buoy += Math.max(fy, 0); nWet++;
          // also lateral hull grip. Dynamic yaw: a hull at leeway is a very low-AR foil whose side force sits toward its bow,
          // so the grip is weighted forward (1 + hullClrFwd·x/halfLength); without it a rockered bow leaves the grip aft (lee helm)
          // and it is lift-like, so it scales with the flow speed past the hull, sideways slide included (equal to the old
          // linear damper at hullGripRefU): slow in a tack,
          // the hulls no longer lock her heading, and her momentum carries her through the wind
          const gw = dyn ? (ctl.hullLatK ?? HYDRO.hullLatK) * Math.max(0.1, 1 + HYDRO.hullClrFwd * xr) * clamp(Math.hypot(st.u, st.w) / HYDRO.hullGripRefU, HYDRO.hullGripMin, 1.5) : 1;
          applyAt(pL, [0, fy, -dmp * 2.5 * gw * v[2] * Math.min(1, depth / rd)]);
          const a = HYDRO.hullWetAreaPt * zw[iz] * zs.length * Math.pow(clamp(depth / rd, 0, 3), 0.6);
          wetArea += a;
          // friction drag at this point. Monohull side points (springPointsZ) are roll-stiffness stand-ins, not hulls: their
          // drag acts on the centreline, else a heeled hull drags from a deep leeward point and yaws her away (yaw only)
          const qv = 0.5 * RHO_WATER * v[0] * Math.abs(v[0]);
          applyAt(HULL.springPointsZ ? add(origin, rot([x, keelY(x), 0], cth, sth, cph, sph)) : pL, [-qv * a * HYDRO.hullCf, 0, 0]);
        }
      }
    }
    // wave-making: scales with the weight the hulls still carry
    const cw = HYDRO.waveBase * clamp(Fr / 0.3, 0, 1) + HYDRO.waveHump * Math.exp(-(((Fr - HYDRO.waveHumpFr) / HYDRO.waveHumpW) ** 2));
    const waveDrag = buoy * cw * Math.sign(st.u);
    applyAt([cgPos[0], originY, 0], [-waveDrag, 0, 0]);
    // planing lift (HYDRO.planing, ILCA): dynamic lift on the wet bottom above Fr ≈ 0.55, rising with bow-up trim
    let planeLift = 0;
    const PL = HYDRO.planing;
    if (PL && nWet > 0) {
      const ramp = clamp((Fr - PL.frStart) / (PL.frFull - PL.frStart), 0, 1);
      const cl = PL.cl0 + PL.clPitch * clamp(st.th, 0, PL.pitchMax);
      // planing area shrinks as she rises: scale by the wetted area against the static (refDraft) wetted area
      const wetK = clamp(wetArea / (HYDRO.hullWetAreaPt * nX * zs.length), 0, 1);
      planeLift = Math.min(0.5 * RHO_WATER * st.u * st.u * PL.liftK * cl * ramp * wetK, 0.9 * m * G);
      // planing drag: the lift vector tilts back with trim (L·tan τ, ≥ 2°)
      const dPlane = planeLift * Math.max(Math.tan(st.th), 0.035);
      applyAt(add(origin, rot([PL.xCP, 0, 0], cth, sth, cph, sph)), [-dPlane, planeLift, 0]);
      // centre of pressure moves aft as trim rises (Savitsky): bow-up moment below PL.trimEq, bow-down above it
      M[2] += planeLift * (PL.pitchBias || 0) * (1 - st.th / (PL.trimEq || 0.07));
    }

    // ---- foils ----
    let liftVert = 0, liftMain = 0, liftRudder = 0, foilDrag = 0;
    const liftSide = [0, 0], wetSide = [0, 0];   // main foils per side (0 port, 1 stbd): vertical lift N, wetted area m²
    const piercings = [];
    const ventNow = [false, false];
    // auto rake (ctl.autoRake, set by demo.js / course.js / app.js Manual toggle): the T foil stays on fixed rake,
    // so its height instability is not masked
    const cf = BOAT.foil, rc = cf && cf.rideCtl;
    if (rc) st.rakeUsed = ctl.autoRake ? rc.rake0 : ctl.rake;     // active flight: fixed board rake, the flap flies her
    else if (ctl.autoRake && ctl.foil !== 'T' && ctl.foil !== 'N') {
      const fl = out.flight ?? 0, RF = cf && cf.rakeFly ? { ...RAKE_FLY, ...cf.rakeFly } : RAKE_FLY;
      if (dt > 0 && fl >= 0.5) st.rakeTrim = clamp((st.rakeTrim || 0) + dt * RF.kI * (RF.rideT - (out.ride ?? 0)), -RAKE_FLY.min, Math.max(0, ctl.rake - RAKE_FLY.min));
      const rt = fl >= 0.5 ? clamp(flightRake(ctl.rake, fl, st.u / KT) + (st.rakeTrim || 0), 0, Math.max(ctl.rake, RAKE_FLY.min)) : ctl.rake;
      if (dt > 0) st.rakeUsed += (rt - st.rakeUsed) * (1 - Math.exp(-dt / RAKE_FLY.tau));
    } else st.rakeUsed = ctl.rake;
    // auto-rake heave damping: the crew feathers rake against vertical speed (fast, on top of the slow trim)
    const rakeD = !rc && ctl.autoRake && ctl.foil !== 'T' && ctl.foil !== 'N' && (out.flight ?? 0) >= 0.5 ? ((cf && cf.rakeFly && cf.rakeFly.kD) ?? RAKE_FLY.kD ?? 0) * st.vy : 0;
    const rakeRad = (st.rakeUsed - rakeD) * D2R;
    // boat class: closed-loop ride-height flap (AC75 / AC50 FCS). Auto on: PID on keel height about rc.target, with the
    // Rake slider as a ride trim (−0.4 … +0.5 m about the default 4°); Auto off: no controller, the slider is raw rake.
    let rideTarget = null;
    if (rc && dt > 0) {
      if (ctl.autoRake) {
        rideTarget = rc.target + clamp((ctl.rake - 4) * 0.15, -0.4, 0.5);
        const e = rideTarget - originY;
        if ((out.flight ?? 0) > 0.5) st.flapI = clamp(st.flapI + dt * rc.ki * e, -rc.max, rc.max);
        const tgt = clamp(rc.kp * e - rc.kd * st.vy + st.flapI - (rc.kh || 0) * Math.max(0, st.ph * st.tackSide), -rc.max, rc.max);   // ph·tackSide > 0: heeled to windward
        st.flap += (tgt - st.flap) * (1 - Math.exp(-dt / 0.12));
        // roll: differential flap holds heel at rc.heelT (one leeward wing alone is roll-unstable); pitch: the rudder
        // elevator holds trim at rc.pitchT (more elevator lift = stern up = bow down)
        const hl = -st.ph * st.tackSide * R2D, hr = -st.p * st.tackSide * R2D;
        const flying = (out.flight ?? 0) > 0.3;
        // one-sided: it only stops a roll to windward (inboard lift); leeward overpower is the heel easer's job
        st.rollI = flying ? clamp((st.rollI || 0) + dt * rc.kri * (rc.heelT - hl), 0, rc.rollMax) : 0;
        const rTgt = flying ? clamp(rc.kr * (rc.heelT - hl) - rc.krd * hr + st.rollI, 0, rc.rollMax) : 0;
        st.flapRoll += (rTgt - st.flapRoll) * (1 - Math.exp(-dt / 0.1));
        const eTgt = clamp(rc.kpP * (st.th - rc.pitchT * D2R) + rc.kdP * st.q, -rc.elevMax, rc.elevMax);
        st.elev += (eTgt - st.elev) * (1 - Math.exp(-dt / 0.1));
      } else { st.flap *= Math.exp(-dt / 0.3); st.flapI = 0; st.flapRoll = 0; st.elev = 0; }
    }
    st.cantUp = cf && cf.cant ? st.cant[st.tackSide > 0 ? 1 : 0] : 0;
    const upSide = -1;   // boards are moved by updateCant: a raised one is simply out of the water
    const flowUpCh = (pL) => rotT(relVel(pL), cth, sth, cph, sph);  // section velocity through the water, boat frame
    const doSeg = (s) => {
      const aL = add(origin, rot(s.a, cth, sth, cph, sph));
      const bL = add(origin, rot(s.b, cth, sth, cph, sph));
      let ta = 0, tb = 1;  // immersed parameter range
      const sa = surf(aL), sb = surf(bL);
      const ya = aL[1] - sa, yb = bL[1] - sb;           // heights above the local wave surface
      if (ya >= 0 && yb >= 0) return;
      if (ya < 0 && yb >= 0) { tb = ya / (ya - yb); piercings.push({ local: add(s.a, scale(sub(s.b, s.a), tb)), seg: s }); }
      else if (ya >= 0 && yb < 0) { ta = ya / (ya - yb); piercings.push({ local: add(s.a, scale(sub(s.b, s.a), ta)), seg: s }); }
      const pa = add(s.a, scale(sub(s.b, s.a), ta)), pb = add(s.a, scale(sub(s.b, s.a), tb));
      const mid = scale(add(pa, pb), 0.5);
      const midL = add(origin, rot(mid, cth, sth, cph, sph));
      const area = len(sub(pb, pa)) * s.chord;
      if (area < 1e-5) return;
      const vB = flowUpCh(midL);                 // boat-frame velocity of the section
      const ux = vB[0];
      if (ux < 0.2) {                            // reverse / very slow flow: no lift, flat-plate drag
        // a rudder blade turned by δ presents its turned face (so she steers backwards, reversed, as a real boat does);
        // a section going trailing edge first has a much higher chordwise drag than one going forwards
        const nn = s.rudder && !s.elevator ? [-Math.sin(st.delta) * s.n[2], s.n[1], Math.cos(st.delta) * s.n[2]] : s.n;
        const vn = dot(vB, nn), k = 0.5 * RHO_WATER * area, cx = HYDRO.reverseCd;
        const fB = [-k * cx * vB[0] * Math.abs(vB[0]) - k * 1.1 * vn * Math.abs(vn) * nn[0], -k * 1.1 * vn * Math.abs(vn) * nn[1], -k * 1.1 * vn * Math.abs(vn) * nn[2]];
        const fL = rot(fB, cth, sth, cph, sph);
        applyAt(midL, fL); foilDrag += -fL[0];
        return;
      }
      const wn = -dot(vB, s.n);                  // water velocity along the normal
      let incidence = 0;
      if (!s.rudder) incidence = rakeRad * s.n[1] + (s.flap ? st.flap + st.flapRoll * (s.rollSgn || 0) : 0);
      else if (s.elevator) incidence = RUDDER.elevatorRake + st.elev;
      else incidence = st.delta * s.n[2];        // rudder blade (vertical): the tiller angle
      const alpha = incidence + Math.atan2(wn, ux);
      const slope = s.isWing ? HYDRO.wingSlope : HYDRO.strutSlope;
      const stall = HYDRO.stallDeg * D2R;
      let CL = (s.isWing && !s.rudder ? (HYDRO.wingCL0 || 0) * s.n[1] : 0) + slope * alpha;
      if (Math.abs(alpha) > stall) CL = slope * stall * Math.sign(alpha) * Math.max(0.55, 1 - (Math.abs(alpha) - stall) * 3);
      // depth effects
      const sm = sa + (sb - sa) * (ta + tb) / 2;
      const depthMid = sm - midL[1];
      const depthTop = -Math.max(ya + (yb - ya) * ta, ya + (yb - ya) * tb);
      let fac = 1 - 0.35 * Math.exp(-Math.max(0, depthMid) / (s.chord * 1.2));   // free-surface loss
      // ventilation
      if (s.isWing && !s.rudder) {
        const v = st.vent[s.side];
        if (s.flat) {
          // a fully submerged wing (T) draws air down once it is within a quarter chord of the surface;
          // the flat tip/elbow of a surface-piercing foil only ventilates when it actually breaks the surface
          const enter = ctl.foil === 'T' || rc ? HYDRO.ventEnterDepth * s.chord : 0.005;   // fully submerged T wings
          if (depthTop < enter) { if (!v.on) { v.on = true; v.t = 0; v.kind = 'flat'; } }
          fac *= 1 - (1 - HYDRO.ventLiftFactor) * v.k;
        } else if (ta > 0 || tb < 1) {               // surface-piercing segment
          if (Math.abs(alpha) > HYDRO.pierceVentAlphaDeg * D2R) { if (!v.on) { v.on = true; v.t = 0; v.kind = 'pierce'; } }
          if (v.on && v.kind === 'pierce') v.alpha = Math.max(v.alpha || 0, Math.abs(alpha));
          fac *= 1 - 0.55 * v.k;
        }
        if (v.on) ventNow[s.side] = true;
      }
      if (s.rudder && s.elevator) {
        const v = st.ventRud[s.side];
        if (depthTop < HYDRO.ventEnterDepth * s.chord) { if (!v.on) { v.on = true; v.t = 0; } }
        fac *= 1 - (1 - HYDRO.ventLiftFactor) * v.k;
      }
      CL *= fac;
      const q = 0.5 * RHO_WATER * (ux * ux + wn * wn);
      let CD = HYDRO.cd0 + HYDRO.kInduced * CL * CL + (fac < 0.5 ? 0.03 : 0);
      if (s.rudder && !s.elevator && Math.abs(alpha) > stall) CD += HYDRO.rudderStallCd * (Math.sin(Math.abs(alpha)) ** 2 - Math.sin(stall) ** 2);
      // lift ⟂ to local flow, in the plane of n and x
      const flowDir = norm([-ux + s.n[0] * wn, s.n[1] * wn, s.n[2] * wn]); // water direction (boat frame)
      const liftDir = norm(sub(s.n, scale(flowDir, dot(s.n, flowDir))));
      const fB = add(scale(liftDir, q * area * CL), scale(flowDir, q * area * CD));
      const fL = rot(fB, cth, sth, cph, sph);
      applyAt(midL, fL);
      if (s.isWing) { liftVert += fL[1]; if (s.rudder) liftRudder += fL[1]; else liftMain += fL[1]; }
      if (!s.rudder) { liftSide[s.side] += fL[1]; wetSide[s.side] += area; }
      foilDrag += -fL[0];
    };
    for (const s of segsMain) if (s.side !== upSide) doSeg(s);
    for (const s of segsRud) doSeg(s);
    // ventilation recovery (horizontal wings: need depth + time; piercing: alpha back down)
    const ramp = (v) => { if (dt > 0) v.k += ((v.on ? 1 : 0) - v.k) * (1 - Math.exp(-dt / (v.on ? HYDRO.ventOnTau : HYDRO.ventOffTau))); };
    for (let side = 0; side < 2; side++) {
      ramp(st.vent[side]); ramp(st.ventRud[side]);
      const v = st.vent[side];
      if (v.on && st.cant && st.cant[side] > 0.5) v.on = false;   // board raised clear: nothing left to ventilate
      if (v.on) {
        v.t += dt;
        const deep = foilTopDepth(side, origin, cth, sth, cph, sph, surf);
        const flatChord = (segsMain.find(g => g.side === side && g.flat) || { chord: 0.15 }).chord;
        if (v.kind === 'flat') {
          if (v.t > HYDRO.ventExitTime && deep > HYDRO.ventExitDepth * flatChord) v.on = false;
        } else if (v.t > HYDRO.ventExitTime && (v.alpha || 0) < 6 * D2R) v.on = false;
        v.alpha = 0;
      }
      const r = st.ventRud[side];
      if (r.on) {
        r.t += dt;
        const pB = [RUDDER.x, RUDDER.tipY, (side ? 1 : -1) * RUDDER.z];
        const rL = add(origin, rot(pB, cth, sth, cph, sph));
        const d = surf(rL) - rL[1];
        if (r.t > HYDRO.ventExitTime && d > HYDRO.ventExitDepth * RUDDER.elevatorChord) r.on = false;
      }
    }

    // ---- look 35: crest re-entry (a hull touching down again, or a ventilated main foil biting again) ----
    if (sync && dt > 0) {
      const wet = contacts.some((c) => c.depth > 0), vent = st.vent[0].on || st.vent[1].on;
      if ((wet && !st.wasWet && st.vy < 0) || (!vent && st.wasVent)) st.reT = HYDRO.reentryTime;
      st.wasWet = wet; st.wasVent = vent;
      st.reT = Math.max(0, (st.reT || 0) - dt);
    }
    // ---- sails ----
    // wind texture at the mast: puffs scale the true wind, shifts swing its direction
    let tws = ctl.tws * KT, shiftR = 0;
    if ((ctl.gust || 0) > 0 || (ctl.shift || 0) > 0) {
      if (!st.wind || st.windSeed !== ctl.windSeed) { st.wind = makeWindField(ctl.windSeed); st.windSeed = ctl.windSeed; }
      const wf = st.wind(st.px, st.pz, st.t, tws);
      tws *= 1 + (ctl.gust || 0) * wf.n; shiftR = (ctl.shift || 0) * D2R * wf.shift;
      st.windN = wf.n;
    } else st.windN = 0;
    st.twsNow = tws; st.shiftNow = shiftR;
    const twa = ctl.twa * D2R;
    // apparent wind: "from" vector in level frame (x fwd, z stbd)
    // dynamic yaw: the true wind is fixed in the world, so its angle follows the actual heading (signed, + from starboard)
    const twaS = dyn ? wrapPi(st.psi + Math.PI / 2 + shiftR) : twa * st.tackSide;
    const fx = tws * Math.cos(twaS) + st.u, fz = tws * Math.sin(twaS) + st.w;
    const aws = Math.hypot(fx, fz);
    const awa = Math.atan2(fz, fx);                // + = from starboard
    const awaAbs = Math.abs(awa);
    const lee = -Math.sign(awa || 1);              // leeward side (+1 stbd / −1 port)
    const qa = 0.5 * RHO_AIR * aws * aws;
    const heelCos = Math.max(0.2, Math.cos(st.ph));
    // crew plays the mainsheet to keep the boat on its feet
    const heelLee = st.ph * lee * R2D;             // + = heeling to leeward
    if (dt > 0) {
      const heelRate = st.p * lee * R2D;
      // crew plays the mainsheet (PI on leeward heel, plus rate damping)
      const e0 = lerp(HYDRO.autoEaseDispDeg ?? HYDRO.autoEaseStartDeg ?? 8.5, HYDRO.autoEaseStartDeg ?? 8.5, clamp(out.flight ?? 0, 0, 1));
      // ctl.autoEase: true = the crew plays the main · 'late' (Sim) = only a last-resort dump, easeLateDeg later and at
      // easeLateGain of the gains (a foiling cat is roll-unstable with nobody on the sheet) · false = nobody at all
      const easeOn = ctl.autoEase !== false, late = ctl.autoEase === 'late';
      const e1 = e0 + (late ? HYDRO.easeLateDeg : 0), kg = late ? HYDRO.easeLateGain : 1;
      st.easeI = easeOn ? clamp((st.easeI || 0) + dt * 3.0 * kg * (heelLee - e1), 0, 40) : 0;
      const target = easeOn ? clamp(kg * ((heelLee - e1) * 2.0 + heelRate * (HYDRO.easeRateK ?? 0.9)) + st.easeI, 0, 55) * D2R : 0;
      st.ease += (target - st.ease) * (1 - Math.exp(-dt / 0.30));
    }
    const SP = RIG.sailPolar || SAIL_SOFT;
    let dMain, dJib;
    if (RIG.trim === 'awa') {
      // foiling classes sail in their own apparent wind (always well forward): the trimmers hold an angle of attack
      // rather than a sheet length; the sheet sets how hard (100 = 0.95 of the polar's peak, 0 = eased right off)
      const aT = (s) => SP.alphaPeak * (0.95 * clamp(s, 0, 100) / 100);
      // the heel easer depowers a wing by flattening flap camber / twisting the top off (force falls, L/D holds) rather
      // than by sheeting out to a low-L/D angle of attack: sailForce scales the whole force by wingDp
      dMain = clamp(awaAbs - aT(ctl.mainSheet), 2 * D2R, 82 * D2R);
      dJib = clamp(awaAbs - aT(ctl.jibSheet) + 1 * D2R, 2 * D2R, 80 * D2R);
    } else {
      const sheetToAngle = (s) => (4 + (1 - s / 100) * 76) * D2R;
      dMain = Math.min(sheetToAngle(ctl.mainSheet) + st.ease, 82 * D2R);
      dJib = Math.min(sheetToAngle(ctl.jibSheet) + 3 * D2R + st.ease * 0.4, 80 * D2R);
    }
    const mainC = sailCoeffs(awaAbs - dMain, SP);
    const jibC = sailCoeffs(awaAbs - dJib, SP);
    const furl = clamp(ctl.jibFurl, 0, 1);
    let drive = 0, sideF = 0;
    // easing the main also twists off the head: the CE comes down (less heeling arm per unit drive)
    const twistK = 1 - (HYDRO.twistCE ?? 0) * clamp(st.ease / (40 * D2R), 0, 1);
    const wingDp = RIG.trim === 'awa' ? clamp(1 - st.ease / ((RIG.depowerDeg ?? 35) * D2R), 0.1, 1) : 1;
    // ls: the side the sail lies on (+1 stbd / −1 port); normally the leeward side. A backed jib (held on its old side as
    // the bow crosses the wind) has the wind on its wrong face: flat-plate force that pushes the bow onto the new tack.
    const sailForce = (sheetAng, area, ce, ls = lee) => {
      area *= wingDp;
      const ceL = add(origin, rot([ce[0] - (dyn ? RIG.ceAftX || 0 : 0), ce[1] * twistK, ce[2]], cth, sth, cph, sph));
      // apparent wind at the CE: roll rate swings the rig sideways (aerodynamic roll damping)
      const fzc = fz + st.p * (ceL[1] - cgPos[1]);
      const awsC = Math.hypot(fx, fzc) || 1e-6, awaS = Math.atan2(fzc, fx);
      const aoa = -ls * awaS - sheetAng;             // = |awa| − sheet angle when the sail is to leeward
      let CL, CD;
      // backed = the sail is held on the windward side (ls ≠ lee) with the wind on its wrong face: flat plate. A sail simply
      // eased past the wind on its normal side luffs and flags (sailCoeffs' luffing branch), it does not back.
      if (aoa > -0.1 || ls === lee) { const C = sailCoeffs(aoa, SP); CL = C.CL; CD = C.CD; }
      else { const a = Math.min(-aoa, Math.PI / 2); CL = -1.2 * Math.sin(a) * Math.cos(a); CD = SP.cd0 + 1.2 * Math.sin(a) ** 2; }   // backed
      const qc = 0.5 * RHO_AIR * awsC * awsC;
      const L = qc * area * CL * heelCos, D = qc * area * CD * heelCos * (RIG.cdK ?? 1);   // cdK: boat class
      // drag along the apparent wind, lift square to it: the wind direction turned 90° toward the sail's side
      // (identical to the old L·sin|awa| − D·cos|awa| form for a sail to leeward)
      const wx = -fx / awsC, wz = -fzc / awsC;
      const px = ls * wz, pz = -ls * wx;
      const fxs = D * wx + L * px;
      const fzs = D * wz + L * pz;
      drive += fxs; sideF += fzs * lee;
      // heeled rig: a leeward heel tips the sail force down a little, a windward heel gives some aero lift
      applyAt(ceL, [fxs, -fzs * Math.sin(st.ph), fzs]);
    };
    sailForce(dMain, RIG.mainArea, RIG.mainCE);
    if (furl > 0.02) sailForce(dJib, RIG.jibArea * furl, RIG.jibCE, dyn ? -st.jibTack : lee);
    // windage of platform/crew along apparent wind
    {
      const Fw = qa * HYDRO.platformCdA;
      const p = add(origin, rot([0, 1.0, 0], cth, sth, cph, sph));
      applyAt(p, [-Fw * Math.cos(awa), 0, -Fw * Math.sin(awa)]);
    }

    // ---- integrate (semi-implicit Euler) ----
    const crewLever = Math.abs(st.crew.z);
    const Iroll = MASS.Iroll + MASS.crew * crewLever * crewLever * 0.8;
    const Ipitch = MASS.Ipitch;
    if (dt > 0 && !st.capsized) {
      // dynamic yaw: the level frame turns with the boat at r, so surge and sway pick up the cross terms (she skids).
      // Kirchhoff form with the per-axis added masses: mx·u̇ = Fx − mz·r·w, mz·ẇ = Fz + mx·r·u (Munk yaw moment left out)
      const mx = m * 1.05, mz = m * 1.6;
      const rw = dyn ? mz * st.r * st.w : 0, ru = dyn ? mx * st.r * st.u : 0;
      st.u += ((F[0] - rw) / mx) * dt;
      st.vy += (F[1] / (m * 1.15)) * dt;
      st.w += ((F[2] + ru) / mz) * dt;
      // turning (classic only): a share of the centrifugal roll moment; dynamic yaw heels her through the foil side force
      const Mturn = dyn ? 0 : (HYDRO.turnHeelGain || 0) * m * st.u * (st.r || 0) * st.cgB[1];
      st.p += ((M[0] + Mturn) / Iroll) * dt;
      st.q += (M[2] / Ipitch) * dt;
      if (st.reT > 0) { st.vy *= Math.exp(-HYDRO.reentryHeaveDamp * dt); st.q *= Math.exp(-HYDRO.reentryPitchDamp * dt); }   // look 35
      st.u = dyn ? Math.max(st.u, -3) : Math.max(st.u, 0);   // dynamic: she can be blown backwards in irons
      st.yc += st.vy * dt;
      st.ph += st.p * dt;
      st.th += st.q * dt;
      if (dyn) {
        st.r += (M[1] / (MASS.Iyaw ?? MASS.Ipitch + MASS.Iroll)) * dt;
        st.psi = wrapPi(st.psi + st.r * dt);
        // the crew and boards follow the wind: once it is clearly (5°) on the other side they cross over
        const wdir = st.psi + Math.PI / 2 + (st.shiftNow || 0);   // signed TWA (+ from starboard) incl. the shift
        const sw = Math.sin(wdir);
        if (st.tackSide * sw < -0.087) { st.tackSide = -st.tackSide; st.tackT = 0; }
        // the jib is held aback until the bow is jibHoldDeg past the wind (upwind); off the wind it simply follows the tack
        if (Math.abs(wrapPi(wdir)) > Math.PI / 2 || st.jibTack * sw < -Math.sin((ctl.jibHold ?? HYDRO.jibHoldDeg) * D2R)) st.jibTack = st.tackSide;
        if (ctl.helm === 'rudder') {
          st.tackCmd = st.tackSide;
          st.psiTarget = st.psi;
          ctl.twa = Math.abs(wrapPi(wdir)) * R2D;   // the TWA she is actually sailing (UI, auto-trim)
        }
      } else {
        // yaw (classic): helm steers toward the heading for the requested TWA
        const dpsi = wrapPi(st.psiTarget - st.psi);
        const yr = HYDRO.yawRateMax * dt, dps = clamp(dpsi, -yr, yr);
        st.psi += dps; st.r = dps / dt;
      }
      // world position (heading ψ: local +x -> (cosψ, 0, −sinψ); +z -> (sinψ, 0, cosψ))
      const cps = Math.cos(st.psi), sps = Math.sin(st.psi);
      st.px += (st.u * cps + st.w * sps) * dt;
      st.pz += (-st.u * sps + st.w * cps) * dt;
      st.t += dt;
      if (Math.abs(st.ph) > 70 * D2R) st.capsized = true;
    }

    // ---- diagnostics ----
    const oY = st.yc - rot(st.cgB, Math.cos(st.th), Math.sin(st.th), Math.cos(st.ph), Math.sin(st.ph))[1];
    const minHullDepth = Math.max(...contacts.map(c => c.depth));
    Object.assign(out, {
      t: st.t, ride: oY, u: st.u, w: st.w, pitch: st.th, roll: st.ph, heading: st.psi, px: st.px, pz: st.pz,
      speedKt: st.u / KT, leewayDeg: Math.atan2(-st.w * st.tackSide, Math.max(st.u, 0.1)) * R2D,
      liftVert, liftMain, liftRudder, liftSide, wetSide, cant: st.cant ? [st.cant[0], st.cant[1]] : [0, 0], planeLift, rideTarget, liftPct: (liftVert / (m * G)) * 100, buoy, waveDrag, foilDrag, drive, sideF,
      aws, awa, tws, mainAngle: dMain * lee, jibAngle: dJib * lee, ease: st.ease,
      mainLuff: mainC.luff, jibLuff: jibC.luff,
      mainLoad: clamp(mainC.CL / SP.clMax, 0, 1), jibLoad: clamp(jibC.CL / SP.clMax, 0, 1),
      jibFurl: furl, ventilating: [st.vent[0].on, st.vent[1].on], ventRudder: [st.ventRud[0].on, st.ventRud[1].on],
      contacts, piercings, flight: clamp(-minHullDepth / (0.02 * HULL.length), 0, 1), hullDepthMax: minHullDepth,
      crew: { x: st.crew.x, y: st.crew.y, side: st.tackSide, mode: ctl.crewMode, lever: st.crew.lever },
      windKt: st.twsNow / KT, windShiftDeg: st.shiftNow * R2D, puff: st.windN,
      rudderDeg: st.delta * R2D, yawRate: st.r, twaTrue: Math.abs(twaS) * R2D, Myaw: M[1], ventK: [st.vent[0].k, st.vent[1].k],
      capsized: st.capsized, foil: ctl.foil, boatClass: BOAT.id, flap: st.flap, cantUp: st.cantUp || 0, Fr, rake: st.rakeUsed, autoRake: !!ctl.autoRake && ctl.foil !== 'T' && ctl.foil !== 'N',
    });
    return out;
  }

  function foilTopDepth(side, origin, cth, sth, cph, sph, surf) {
    // shallowest point of the flat wing on this side (T foil), below the local surface
    let d = Infinity;
    for (const s of segsMain) {
      if (s.side !== side || !s.flat) continue;
      for (const p of [s.a, s.b]) { const pL = add(origin, rot(p, cth, sth, cph, sph)); d = Math.min(d, surf(pL) - pL[1]); }
    }
    return d;
  }

  // advance by real time dt using the fixed 120 Hz step (deterministic)
  // onStep(out, h) runs after every fixed step (the takeoff demo hooks in here, so it is frame-rate independent)
  function advance(dt, onStep) {
    const h = 1 / SIM.hz;
    st.accum += Math.min(dt, 0.1);
    let n = 0;
    while (st.accum >= h && n < 24) { step(h); if (onStep) onStep(out, h); st.accum -= h; n++; }
    return out;
  }

  reset(initial);
  function setWaves(w) { waves = w || null; if (waves && waves.setPhysLength) waves.setPhysLength(0.6 * HULL.length); }
  return { ctl, st, out, reset, setControls, setTackSide, step, advance, setWaves, HYDRO, get waves() { return waves; } };
}
