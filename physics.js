// Fixed-step rigid-body force model for a foiling Hobie 14 Turbo.
// No three.js dependency (runs in node for tuning).
// Level frame: x = boat heading (horizontal), y = up, z = starboard (horizontal). Boat attitude R = Rz(pitch)·Rx(roll).
import { KT, G, RHO_WATER, RHO_AIR, MASS, HULL, RIG, CREW, RUDDER, SIM } from './constants.js';
import { FOILS, RUDDER_FOIL, sideSegments } from './foils.js';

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
  buoyFrK: 1.2,            // dynamic stiffening of the hull points with Froude number: × (1 + buoyFrK·clamp(Fr − 0.35, 0, 1.2)) (was 0.35)
  buoyDamp: 330,           // N·s/m per point
  platformCdA: 2.2,        // windage of hulls, rig, crew
};

export const DEFAULTS = {
  tws: 15, twa: 100, mainSheet: 78, jibSheet: 78, jibFurl: 1,
  crewX: -0.8, crewMode: 'trapeze', rake: 4.5, foil: 'J',
};

// Flight-rake schedule (fix list step 2). Real foilers take off with extra rake/AoA and take it off once up.
// While the hulls are in (flight < 0.5) use the sailor's rake; once flying, ease toward RAKE_FLY.min as the boat
// speeds up past the takeoff speed. Pure: returns the target; step() eases toward it with RAKE_FLY.tau.
export const RAKE_FLY = { min: 1.5, fromKt: 11, spanKt: 4, tau: 1.5 };
export function flightRake(baseRake, flight, speedKt) {
  if (!(flight >= 0.5) || baseRake <= RAKE_FLY.min) return baseRake;
  const f = clamp((speedKt - RAKE_FLY.fromKt) / RAKE_FLY.spanKt, 0, 1);
  return baseRake + (RAKE_FLY.min - baseRake) * f * f * (3 - 2 * f);
}

function sailCoeffs(alpha) {
  // alpha = angle of attack of the sail (rad). Returns CL, CD, luff (0..1)
  const luff = clamp((0.10 - alpha) / 0.10, 0, 1);
  let CL;
  if (alpha <= 0) CL = 0.15 * Math.sin(alpha * 3);           // luffing: flogging, ~no lift
  else if (alpha < 0.35) CL = 1.30 * Math.sin((alpha / 0.35) * Math.PI / 2);
  else CL = 1.30 - 0.50 * clamp((alpha - 0.35) / (Math.PI / 2 - 0.35), 0, 1.3);
  const sep = Math.max(0, alpha - 0.30);
  const CD = 0.05 + 0.075 * CL * CL + 1.15 * Math.sin(sep) ** 2 + 0.06 * luff;
  return { CL: CL * (1 - 0.85 * luff), CD, luff };
}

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
    const f = FOILS[ctl.foil] || FOILS.J;
    segsMain = [...sideSegments(f, 'port').map(s => ({ ...s, side: 0 })), ...sideSegments(f, 'stbd').map(s => ({ ...s, side: 1 }))];
    segsRud = [...sideSegments(RUDDER_FOIL, 'port').map(s => ({ ...s, side: 0, rudder: true })), ...sideSegments(RUDDER_FOIL, 'stbd').map(s => ({ ...s, side: 1, rudder: true }))];
    for (const s of [...segsMain, ...segsRud]) {
      const span = norm(sub(s.b, s.a));
      let n = norm(cross(span, [1, 0, 0]));      // perpendicular to span and chord (boat frame)
      if (n[1] < -1e-6 || (Math.abs(n[1]) < 1e-6 && n[2] < 0)) n = scale(n, -1);
      s.n = n; s.span = span; s.lenFull = len(sub(s.b, s.a));
      s.isWing = s.kind === 'wing';
      s.flat = s.isWing && n[1] > 0.95;           // nearly horizontal lifting surface
    }
  }

  function crewGeom() {
    const lever = CREW.lever[ctl.crewMode] ?? 0.6;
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
  const psiForTwa = (twa) => (st.tackSide < 0 ? Math.PI - (twa - 90) * D2R : (twa - 90) * D2R);
  // Gybe/tack hook: put the wind on the other side. The crew crosses smoothly (crewGeom), the sails swap
  // sides through the apparent-wind sign, and the helm keeps the same TWA on the new tack.
  function setTackSide(side) {
    st.tackSide = side < 0 ? -1 : 1;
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
    st.psi = psiForTwa(ctl.twa); st.psiTarget = st.psi;
    st.px = Number.isFinite(px0) ? px0 : 0; st.pz = Number.isFinite(pz0) ? pz0 : 0;
    st.ease = 0; st.easeI = 0; // crew easing the main (rad)
    st.vent = [{ on: false, t: 0 }, { on: false, t: 0 }];
    st.ventRud = [{ on: false, t: 0 }, { on: false, t: 0 }];
    st.crew = crewGeom();      // smoothed crew position
    st.cgB = cgBoat();
    st.capsized = false;
    st.reT = 0; st.wasWet = true; st.wasVent = false;   // look 35
    st.rakeUsed = ctl.rake;    // rake actually in use (differs from ctl.rake only with ctl.autoRake)
    // settle: CG height such that origin starts ~10 cm sunk
    st.yc = -0.11 + rot(st.cgB, 1, 0, 1, 0)[1];
    st.accum = 0;
    step(0);                   // fill diagnostics
  }

  function cgBoat() {
    const m = MASS.total, mc = MASS.crew, mb = MASS.boat;
    const c = st.crew;
    return [(mb * CREW.cgBoatX + mc * c.x) / m, (mb * CREW.cgBoatY + mc * c.y) / m, (mc * c.z) / m];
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
    // crew moves smoothly (≈0.6 s)
    const cTarget = crewGeom();
    const kc = dt > 0 ? 1 - Math.exp(-dt / 0.25) : 1;
    // keep the origin fixed while the CG shifts
    const c0 = Math.cos(st.th), s0 = Math.sin(st.th), c1 = Math.cos(st.ph), s1 = Math.sin(st.ph);
    const originY = st.yc - rot(st.cgB, c0, s0, c1, s1)[1];
    st.crew = { x: lerp(st.crew.x, cTarget.x, kc), y: lerp(st.crew.y, cTarget.y, kc), z: lerp(st.crew.z, cTarget.z, kc), lever: cTarget.lever };
    st.cgB = cgBoat();
    st.yc = originY + rot(st.cgB, c0, s0, c1, s1)[1];

    const cth = c0, sth = s0, cph = c1, sph = s1;
    const cgL = rot(st.cgB, cth, sth, cph, sph);   // CG offset from origin, level frame
    const origin = [0, originY, 0];
    const cgPos = add(origin, cgL);
    const omega = [st.p, 0, st.q];                 // level-frame angular velocity (roll about x, pitch about z)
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
    const kPt = HULL.waterplaneStiffness / 6;
    for (const side of [-1, 1]) {
      for (const x of HULL.springPointsX) {
      const kx = x > 0.5 ? 1.45 : x < -0.5 ? 1.15 : 0.4;
        const pB = [x, keelY(x), side * HULL.centreZ];
        const pL = add(origin, rot(pB, cth, sth, cph, sph));
        const depth = surf(pL) - pL[1];
        contacts.push({ local: pB, depth });
        if (depth > 0) {
          const v = relVel(pL);
          const d = Math.min(depth, HULL.depth);
          let fy = kPt * kx * d * (1 + HYDRO.buoyFrK * clamp(Fr - 0.35, 0, 1.2)) - HYDRO.buoyDamp * v[1];
          fy = Math.max(fy, -200);
          buoy += Math.max(fy, 0);
          applyAt(pL, [0, fy, -HYDRO.buoyDamp * 2.5 * v[2] * Math.min(1, depth / 0.1)]); // also lateral hull grip
          const a = HYDRO.hullWetAreaPt * Math.pow(clamp(depth / 0.10, 0, 3), 0.6);
          wetArea += a;
          // friction drag at this point
          const qv = 0.5 * RHO_WATER * v[0] * Math.abs(v[0]);
          applyAt(pL, [-qv * a * HYDRO.hullCf, 0, 0]);
        }
      }
    }
    // wave-making: scales with the weight the hulls still carry
    const cw = HYDRO.waveBase * clamp(Fr / 0.3, 0, 1) + HYDRO.waveHump * Math.exp(-(((Fr - HYDRO.waveHumpFr) / HYDRO.waveHumpW) ** 2));
    const waveDrag = buoy * cw * Math.sign(st.u);
    applyAt([cgPos[0], originY, 0], [-waveDrag, 0, 0]);

    // ---- foils ----
    let liftVert = 0, liftMain = 0, liftRudder = 0, foilDrag = 0;
    const piercings = [];
    const ventNow = [false, false];
    // auto rake (ctl.autoRake, set by demo.js / course.js / app.js Manual toggle): the T foil stays on fixed rake,
    // so its height instability is not masked
    if (ctl.autoRake && ctl.foil !== 'T') {
      if (dt > 0) st.rakeUsed += (flightRake(ctl.rake, out.flight ?? 0, st.u / KT) - st.rakeUsed) * (1 - Math.exp(-dt / RAKE_FLY.tau));
    } else st.rakeUsed = ctl.rake;
    const rakeRad = st.rakeUsed * D2R;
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
      if (ux < 0.2) return;                      // ignore reverse/very slow flow
      const wn = -dot(vB, s.n);                  // water velocity along the normal
      let incidence = 0;
      if (!s.rudder) incidence = rakeRad * s.n[1];
      else if (s.elevator) incidence = RUDDER.elevatorRake;
      const alpha = incidence + Math.atan2(wn, ux);
      const slope = s.isWing ? HYDRO.wingSlope : HYDRO.strutSlope;
      const stall = HYDRO.stallDeg * D2R;
      let CL = slope * alpha;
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
          const enter = ctl.foil === 'T' ? HYDRO.ventEnterDepth * s.chord : 0.005;
          if (depthTop < enter) { if (!v.on) { v.on = true; v.t = 0; v.kind = 'flat'; } }
          if (v.on) fac *= HYDRO.ventLiftFactor;
        } else if (ta > 0 || tb < 1) {               // surface-piercing segment
          if (Math.abs(alpha) > HYDRO.pierceVentAlphaDeg * D2R) { if (!v.on) { v.on = true; v.t = 0; v.kind = 'pierce'; } }
          if (v.on && v.kind === 'pierce') v.alpha = Math.max(v.alpha || 0, Math.abs(alpha));
          if (v.on) fac *= 0.45;
        }
        if (v.on) ventNow[s.side] = true;
      }
      if (s.rudder && s.elevator) {
        const v = st.ventRud[s.side];
        if (depthTop < HYDRO.ventEnterDepth * s.chord) { if (!v.on) { v.on = true; v.t = 0; } }
        if (v.on) fac *= HYDRO.ventLiftFactor;
      }
      CL *= fac;
      const q = 0.5 * RHO_WATER * (ux * ux + wn * wn);
      const CD = HYDRO.cd0 + HYDRO.kInduced * CL * CL + (fac < 0.5 ? 0.03 : 0);
      // lift ⟂ to local flow, in the plane of n and x
      const flowDir = norm([-ux + s.n[0] * wn, s.n[1] * wn, s.n[2] * wn]); // water direction (boat frame)
      const liftDir = norm(sub(s.n, scale(flowDir, dot(s.n, flowDir))));
      const fB = add(scale(liftDir, q * area * CL), scale(flowDir, q * area * CD));
      const fL = rot(fB, cth, sth, cph, sph);
      applyAt(midL, fL);
      if (s.isWing) { liftVert += fL[1]; if (s.rudder) liftRudder += fL[1]; else liftMain += fL[1]; }
      foilDrag += -fL[0];
    };
    for (const s of segsMain) doSeg(s);
    for (const s of segsRud) doSeg(s);
    // ventilation recovery (horizontal wings: need depth + time; piercing: alpha back down)
    for (let side = 0; side < 2; side++) {
      const v = st.vent[side];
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
    const tws = ctl.tws * KT;
    const twa = ctl.twa * D2R;
    // apparent wind: "from" vector in level frame (x fwd, z stbd)
    const fx = tws * Math.cos(twa) + st.u, fz = tws * Math.sin(twa) * st.tackSide + st.w;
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
      st.easeI = clamp((st.easeI || 0) + dt * 3.0 * (heelLee - 4), 0, 40);
      const target = clamp((heelLee - 4) * 2.0 + heelRate * 0.9 + st.easeI, 0, 55) * D2R;
      st.ease += (target - st.ease) * (1 - Math.exp(-dt / 0.30));
    }
    const sheetToAngle = (s) => (4 + (1 - s / 100) * 76) * D2R;
    const dMain = Math.min(sheetToAngle(ctl.mainSheet) + st.ease, 82 * D2R);
    const dJib = Math.min(sheetToAngle(ctl.jibSheet) + 3 * D2R + st.ease * 0.4, 80 * D2R);
    const mainC = sailCoeffs(awaAbs - dMain);
    const jibC = sailCoeffs(awaAbs - dJib);
    const furl = clamp(ctl.jibFurl, 0, 1);
    let drive = 0, sideF = 0;
    const sailForce = (C, area, ce) => {
      const L = qa * area * C.CL * heelCos, D = qa * area * C.CD * heelCos;
      const fxs = L * Math.sin(awaAbs) - D * Math.cos(awaAbs);
      const fzs = (L * Math.cos(awaAbs) + D * Math.sin(awaAbs)) * lee;   // toward leeward
      drive += fxs; sideF += fzs * lee;
      const ceL = add(origin, rot([ce[0], ce[1], ce[2]], cth, sth, cph, sph));
      // force acts horizontally in the level frame (sail is heeled but wind is horizontal)
      applyAt(ceL, [fxs, 0, fzs]);
    };
    sailForce(mainC, RIG.mainArea, RIG.mainCE);
    if (furl > 0.02) sailForce(jibC, RIG.jibArea * furl, RIG.jibCE);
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
      st.u += (F[0] / (m * 1.05)) * dt;
      st.vy += (F[1] / (m * 1.15)) * dt;
      st.w += (F[2] / (m * 1.6)) * dt;
      st.p += (M[0] / Iroll) * dt;
      st.q += (M[2] / Ipitch) * dt;
      if (st.reT > 0) { st.vy *= Math.exp(-HYDRO.reentryHeaveDamp * dt); st.q *= Math.exp(-HYDRO.reentryPitchDamp * dt); }   // look 35
      st.u = Math.max(st.u, 0);
      st.yc += st.vy * dt;
      st.ph += st.p * dt;
      st.th += st.q * dt;
      // yaw: helm steers toward the heading for the requested TWA
      const dpsi = Math.atan2(Math.sin(st.psiTarget - st.psi), Math.cos(st.psiTarget - st.psi));
      st.psi += clamp(dpsi, -0.35 * dt, 0.35 * dt);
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
      liftVert, liftMain, liftRudder, liftPct: (liftVert / (m * G)) * 100, buoy, waveDrag, foilDrag, drive, sideF,
      aws, awa, tws, mainAngle: dMain * lee, jibAngle: dJib * lee, ease: st.ease,
      mainLuff: mainC.luff, jibLuff: jibC.luff,
      mainLoad: clamp(mainC.CL / 1.3, 0, 1), jibLoad: clamp(jibC.CL / 1.3, 0, 1),
      jibFurl: furl, ventilating: [st.vent[0].on, st.vent[1].on], ventRudder: [st.ventRud[0].on, st.ventRud[1].on],
      contacts, piercings, flight: clamp(-minHullDepth / 0.08, 0, 1), hullDepthMax: minHullDepth,
      crew: { x: st.crew.x, y: st.crew.y, side: st.tackSide, mode: ctl.crewMode, lever: st.crew.lever },
      capsized: st.capsized, foil: ctl.foil, Fr, rake: st.rakeUsed, autoRake: !!ctl.autoRake && ctl.foil !== 'T',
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
  function setWaves(w) { waves = w || null; }
  return { ctl, st, out, reset, setControls, setTackSide, step, advance, setWaves, HYDRO, get waves() { return waves; } };
}
