// cameras.js — camera rig for the Hobie 14 Turbo foil sim.
//
// export createCameraRig(camera, domElement, options?) -> {
//   setPreset(name, opts?), preset (getter), update(S, dt), dispose(), controls (getter, orbit only)
// }
// export PRESETS = [{ id, label }]
//
// Presets: 'follow', 'bow' (Foil close-up), 'orbit' (OrbitControls, target tracks the boat), and 'intro': the
// choreographed opening shot (playIntro), which ends by gliding into 'follow'. Any setPreset() or a drag on the
// canvas stops the intro (a drag hands the view to Orbit where it is; options.onInterrupt(preset) is told).
//
// How it works: every non-orbit preset produces a desired camera position and look target each frame.
// Both are expressed RELATIVE to the boat, in a frame that yaws with a smoothed copy of the boat heading:
//   rel = (a, y, c): a = metres forward, c = metres to starboard, y = ABSOLUTE world height.
// The rig smooths these relative coordinates with an exact critically damped spring, so a boat moving at
// 10 m/s causes no lag at all, while preset changes, tacks (windward side flips) and ride-height changes
// glide (~1.2 s, no overshoot, eases in and out). Orientation = lookAt(smoothed pos, smoothed target),
// slerped from the previous frame's orientation.
//
// Frames (SPEC): world Y up, water y = 0. Boat-local +x bow, +y up, +z starboard.
// heading = yaw about +y, so boat forward in world = (cos h, 0, -sin h), starboard = (sin h, 0, cos h).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MAIN_FOIL_X, MOUNT_Z } from './foils.js';

export const PRESETS = [
  { id: 'follow', label: 'Follow' },
  { id: 'bow', label: 'Foil' },
  { id: 'orbit', label: 'Orbit' },
];

const D2R = Math.PI / 180;
const DEFAULT_GLIDE = 1.2;       // s; critically damped with omega = 6/duration -> ~98% settled, eases in/out
const FOIL_STRUT_Z = MOUNT_Z;    // main foil strut station
const FOIL_TIP_Y = -0.85;        // representative foil tip depth below the keel origin (−0.6 … −0.95)

// Per-preset tuning.
//  omega:   steady-state smoothing of the relative camera pose (higher = stiffer)
//  hOmega:  heading-follow smoothing (low = the camera swings wide through turns)
//  fov:     vertical field of view (deg), glided
//  minY:    clamp above the water (spec: 0.15, bow 0.25)
//  speedFov: extra fov (deg) blended in from ~6 to ~20 kt, a classic sense-of-speed cue (follow only)
const CFG = {
  // follow: a close chase just off the windward quarter, low enough that the near shore (60–120 m to
  // leeward on the shoreline loop) and the Resort stay in frame behind the boat
  follow: { omega: 4.0, hOmega: 3.0, fov: 54, minY: 0.15, speedFov: 4 },
  bow: { omega: 4.5, hOmega: 9.0, fov: 60, minY: 0.25 },
  intro: { omega: 5.0, hOmega: 2.5, fov: 50, minY: 0.22 },
  orbit: { omega: 4.0, hOmega: 3.0, fov: 50, minY: 0.15 },
  // first person: the helm's eye (boat.helmEye: each class's real station and posture), rigid to the boat once the glide
  // lands. hfov: horizontal field of view held on any screen shape (vertical derived, 50–100°). roll / pitch: share of the
  // boat's heel and pitch the view takes; a sailor's head stays nearer level than the boat (head-righting), and a
  // near-level horizon keeps the water, the bow and the sails readable.
  fpv: { omega: 22.0, hOmega: 12.0, fov: 74, hfov: 96, minY: 0.08, roll: 0.35, pitch: 0.6 },
};

// Follow framing (Pass 4: the boat ~2–3x larger on screen than the Pass 3 build).
//  dist:   metres from the boat origin to the camera, horizontally, on a line az° to windward of dead astern
//  camY:   camera height above the water (+ flyY × ride height once foiling)
//  tgt*:   look target: metres ahead of the boat origin, height above the water (+ ride), metres to leeward
//  fitW:   metres of boat (hulls, beam, booms) kept inside fitFrac of the frame WIDTH: on a narrow (portrait)
//          screen the camera backs off just enough for that, so phones still see the whole boat
export const FOLLOW = { dist: 7.2, az: 42, camY: 3.0, flyY: 0.6, tgtAhead: 0.7, tgtY: 1.8, tgtLee: 0.35, fitW: 5.2, fitFrac: 0.86 };

// Intro choreography (playIntro). Keyframes in the smoothed-heading boat frame: [a fwd, y, c windward, ride k]:
// c is metres to WINDWARD (× the smoothed crew side), y metres above the water plus ride × k. Special keys:
// 'foilCam' / 'foil' = the Foil preset's exact camera / aim; 'followCam' / 'followTgt' = the Follow pose.
// Phases (all slow, eased, cancellable): hold the chase angle 30 m further back → J-swoop down and in →
// takeoff watch (hold low astern until the boat lifts) → stern orbit, boat centred, into the Foil pose →
// Foil hold → bow pass, panning back on the boat → arc down the windward side into Follow.
const FOIL_Y = (ride) => (ride + FOIL_TIP_Y) * 0.5 + 0.05;   // aim between the waterline and the foil tip (world y)
export const INTRO = {
  wide: { hold: 1.6, cam: [-56, 30, 22], tgt: [16, 0.4, 0] },
  swoop: { dur: 10.0,
    cam: [[-56, 30, 22], [-42, 17, 16], [-27, 7.5, 9], [-15.5, 3.0, 3.6], [-10, 2.2, 1.6, 0.6]],
    tgt: [[16, 0.4, 0], [10, 0.6, 0], [4.5, 0.85, 0], [1.4, 1.0, 0, 1], [0.6, 1.0, 0, 1]] },
  takeoff: { min: 1.2, max: 12.0, flight: 0.35 },   // s (after the swoop); liftoff = S.flight above this
  sternOrbit: { dur: 6.5,
    cam: [[-10, 2.2, 1.6, 0.6], [-9.6, 1.9, -1.8, 0.6], [-6.8, 1.4, -6.4, 0.7], [MAIN_FOIL_X - 1.2, 0.85, -5.6, 0.75], 'foilCam'],
    tgt: [[0.6, 1.0, 0, 1], [0.4, 1.0, 0, 1], [0.4, 0.9, -0.2, 1], [MAIN_FOIL_X * 0.6, 0.55, -0.5, 1], 'foil'] },
  holdFoil: 2.6,
  bowPass: { dur: 6.5,
    cam: ['foilCam', [MAIN_FOIL_X + 4.2, 1.0, -3.6, 0.8], [7.6, 1.7, -0.4, 0.8], [5.6, 2.3, 4.8, 0.8]],
    tgt: ['foil', [0.8, 0.7, -0.9, 1], [0.5, 1.0, 0, 1], [0.3, 1.2, 0, 1]] },
  sideArc: { dur: 5.5,
    cam: [[5.6, 2.3, 4.8, 0.8], [0.6, 2.7, 7.4, 0.7], [-3.6, 3.0, 6.8, 0.6], 'followCam'],
    tgt: [[0.3, 1.2, 0, 1], [0.4, 1.5, 0, 1], [0.6, 1.7, 0, 1], 'followTgt'] },
  toFollow: 0.8,   // s: hand-off glide (the arc already ends on the Follow pose)
};
const ease = (u) => { u = u < 0 ? 0 : u > 1 ? 1 : u; return u * u * u * (u * (u * 6 - 15) + 10); };   // smootherstep
function catmull(pts, u, out) {   // uniform Catmull-Rom through pts (Vector3), u 0..1
  const n = pts.length - 1, f = Math.min(Math.max(u, 0), 1) * n, i = Math.min(Math.floor(f), n - 1), t = f - i;
  const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, n)];
  const t2 = t * t, t3 = t2 * t;
  for (const k of ['x', 'y', 'z']) {
    out[k] = 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
  }
  return out;
}

const wrapPi = (a) => {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
};
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);

// Exact critically damped step toward a fixed target. Returns [x, v].
function critStep(x, v, target, omega, dt) {
  const y0 = x - target;
  const e = Math.exp(-omega * dt);
  const k = v + omega * y0;
  const y = (y0 + k * dt) * e;
  const nv = (v - omega * k * dt) * e;
  return [target + y, nv];
}

class Spring3 {
  constructor() { this.x = new THREE.Vector3(); this.v = new THREE.Vector3(); }
  snap(p) { this.x.copy(p); this.v.set(0, 0, 0); }
  step(target, omega, dt) {
    for (const k of ['x', 'y', 'z']) {
      const [nx, nv] = critStep(this.x[k], this.v[k], target[k], omega, dt);
      this.x[k] = nx; this.v[k] = nv;
    }
  }
}

// Camera offset from the look target as (azimuth, elevation, log distance), each critically damped.
// Gliding in these coordinates makes the camera ARC around the boat (and dolly in/out smoothly) instead of
// cutting straight through it, and it can never pass through its own look target.
class OffsetSpring {
  constructor() { this.az = 0; this.el = 0; this.lr = 0; this.vaz = 0; this.vel = 0; this.vlr = 0; }
  static decompose(off) {
    const len = Math.max(off.length(), 0.05);
    return [Math.atan2(off.z, off.x), Math.asin(clamp(off.y / len, -1, 1)), Math.log(len)];
  }
  snap(off) { [this.az, this.el, this.lr] = OffsetSpring.decompose(off); this.vaz = this.vel = this.vlr = 0; }
  step(off, omega, dt) {
    const [az, el, lr] = OffsetSpring.decompose(off);
    [this.az, this.vaz] = critStep(this.az, this.vaz, this.az + wrapPi(az - this.az), omega, dt);
    this.az = wrapPi(this.az);
    [this.el, this.vel] = critStep(this.el, this.vel, el, omega, dt);
    this.el = clamp(this.el, -1.45, 1.45);
    [this.lr, this.vlr] = critStep(this.lr, this.vlr, lr, omega, dt);
  }
  get(out) {
    const len = Math.exp(this.lr), hz = len * Math.cos(this.el);
    return out.set(hz * Math.cos(this.az), len * Math.sin(this.el), hz * Math.sin(this.az));
  }
}

export function createCameraRig(camera, domElement = null, options = {}) {
  // options.waterHeightAt(x, z, t): optional (env.js); clamps are then relative to the local wave height.
  // options.manageFov (default true): the rig glides camera.fov per preset.
  let waterHeightAt = typeof options.waterHeightAt === 'function' ? options.waterHeightAt : null;
  const manageFov = options.manageFov !== false;
  const follow = { ...FOLLOW, ...(options.follow || {}) };   // options.follow: tuning overrides (tests)

  let preset = 'follow';
  let shake = false;
  let initialised = false;
  let transitionT = 1e9;           // time since the last preset change
  let glideOmega = 6 / DEFAULT_GLIDE, glideTime = DEFAULT_GLIDE * 1.35;
  let prevMinY = CFG.follow.minY;  // clamp used while gliding out of 'bow'
  let clock = 0;
  let speedK = 0;                  // 0..1, boat speed between ~6 and ~20 kt (for speedFov)

  // smoothed boat-frame state
  let hS = 0, hV = 0;              // smoothed heading + rate
  let sideS = 1, sideV = 0;        // smoothed windward side (+1 stbd, −1 port)
  let windS = 1, windV = 0;        // follow: smoothed sine of the true wind angle (+ = wind from starboard)
  let fovS = camera.fov || 50, fovV = 0;
  const offSpring = new OffsetSpring(); // camera offset from the look target (rel frame)
  const tgtSpring = new Spring3();  // rel look target
  const curTarget = new THREE.Vector3(); // world look target actually used last frame

  // intro state
  const intro = { on: false, phase: '', t: 0, onDone: null };
  const _ip = [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector3()), _it = [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector3());
  const onInterrupt = typeof options.onInterrupt === 'function' ? options.onInterrupt : null;

  // orbit state
  let controls = null;
  let orbitLive = false;           // false while gliding into orbit
  let orbitCamOffLocal = null;     // user's camera offset from the target, boat-heading frame (remembered)
  let orbitTgtOffLocal = null;     // target offset from the boat origin, boat-heading frame
  const lastBoatPos = new THREE.Vector3();
  let haveLastBoat = false;

  // scratch
  const _boat = new THREE.Vector3();
  const _desPos = new THREE.Vector3();
  const _desTgt = new THREE.Vector3();
  const _w = new THREE.Vector3();
  const _w2 = new THREE.Vector3();
  const _relPos = new THREE.Vector3();
  const _relTgt = new THREE.Vector3();
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _mw = new THREE.Matrix4();
  const UP = new THREE.Vector3(0, 1, 0);
  const _fe = new THREE.Euler(0, 0, 0, 'YXZ'), _fq = new THREE.Quaternion(), _fd = new THREE.Vector3();
  let fpvOk = false;   // this frame's helm eye + gaze are valid
  // Follow/Foil drag look: orbit the preset camera around its target. Helm look: cursor position maps
  // directly to gaze yaw/pitch, smoothed in update(), so moving the mouse is enough.
  let lookYaw = 0, lookPitch = 0, lookYawT = 0, lookPitchT = 0, dragLook = null;
  let helmYaw = 0, helmPitch = 0, helmYawT = 0, helmPitchT = 0;
  const _lookOff = new THREE.Vector3(), _lookDir = new THREE.Vector3(), _lookRight = new THREE.Vector3();

  // ---- frame helpers (smoothed heading frame) -------------------------------------------------
  function relToWorld(rel, boat, h, out) {
    const ch = Math.cos(h), sh = Math.sin(h);
    // forward (ch, 0, -sh), starboard (sh, 0, ch)
    out.set(boat.x + rel.x * ch + rel.z * sh, rel.y, boat.z - rel.x * sh + rel.z * ch);
    return out;
  }
  function worldToRel(world, boat, h, out) {
    const ch = Math.cos(h), sh = Math.sin(h);
    const dx = world.x - boat.x, dz = world.z - boat.z;
    out.set(dx * ch - dz * sh, world.y, dx * sh + dz * ch);
    return out;
  }
  // boat-local (yaw-only, true heading) offset -> world
  function yawLocalToWorld(lx, y, lz, boat, h, out) {
    const ch = Math.cos(h), sh = Math.sin(h);
    out.set(boat.x + lx * ch + lz * sh, y, boat.z - lx * sh + lz * ch);
    return out;
  }

  // follow's windward factor: k·sin(true wind angle), + = wind from starboard, clamped to ±1. Falls back to
  // the crew's side without wind info (or in a calm). k < 1/(az in rad) keeps the camera's world azimuth
  // monotonic through a gybe (it slows near dead downwind instead of swinging back).
  function windSide(S, h, side) {
    const td = S && S.wind && S.wind.trueDir;
    if (!td || !Number.isFinite(td.x) || !Number.isFinite(td.z)) return side;
    const l = Math.hypot(td.x, td.z);
    if (l < 1e-6) return side;
    // wind comes FROM -trueDir; starboard = (sin h, 0, cos h)
    const s = -(td.x * Math.sin(h) + td.z * Math.cos(h)) / l;
    return clamp(1.15 * s, -1, 1);
  }

  function waterAt(x, z, t) {
    if (!waterHeightAt) return 0;
    const w = waterHeightAt(x, z, t);
    return Number.isFinite(w) ? w : 0;
  }

  // Follow pose in the smoothed-heading frame (rel camera + rel target), shared with the intro's last key
  function followRel(ride, cam, tgt) {
    // close chase off the windward quarter, at about the crew's eye height, looking at the middle of the
    // rig and a little to leeward, so the hulls, crew and sails fill the frame and the leeward shore
    // (and the Resort) sit on the horizon behind them. The side term glides, so a gybe swings the camera
    // round the stern without a cut. On a narrow screen the camera backs off to keep fitW in frame.
    const F = follow, flying = Math.max(0, ride);
    const tanH = Math.tan(clamp(fovS, 20, 100) * D2R / 2) * clamp(finite(camera.aspect, 1.6), 0.3, 4);
    const d = Math.max(F.dist, F.fitW / (2 * tanH * F.fitFrac));
    // az° to windward of dead astern × the sine of the true wind angle (windS): continuous through a gybe
    const az = clamp(windS, -1, 1) * F.az * D2R;
    cam.set(-d * Math.cos(az), F.camY + flying * F.flyY, d * Math.sin(az));
    tgt.set(F.tgtAhead, F.tgtY + flying, -sideS * F.tgtLee);
  }

  // ---- presets: desired world camera position + look target ----------------------------------
  function desired(name, S, boat, h, ride, t) {
    const side = sideS; // smoothed windward side
    const flying = Math.max(0, ride);
    if (name === 'follow') {
      // close chase off the windward quarter, at about the crew's eye height, looking at the middle of the
      // rig and a little to leeward, so the hulls, crew and sails fill the frame and the leeward shore
      // (and the Resort) sit on the horizon behind them. Everything is in the smoothed-heading frame and
      // the side term glides, so a gybe's 180° turn swings the camera round the stern without a cut.
      followRel(ride, _relPos, _relTgt);
      relToWorld(_relPos, boat, hS, _desPos);
      relToWorld(_relTgt, boat, hS, _desTgt);
    } else if (name === 'bow') {
      // Off the leeward bow quarter, ~2.5 m from the leeward main foil, just above the water, looking back
      // at the foil so its underwater part and the waterline both show. Azimuth around the foil station
      // follows the smoothed side, so a tack swings the camera out AHEAD of the bows, not through them.
      const lee = -side;
      const R = 3.0, az = lee * 52 * D2R;
      const lx = MAIN_FOIL_X + R * Math.cos(az), lz = R * Math.sin(az);
      const camY = 0.32 + 0.75 * Math.max(0, ride + 0.1);
      yawLocalToWorld(lx, camY, lz, boat, h, _desPos);
      // aim between the waterline and the foil tip, on the leeward strut (follows heel via matrixWorld)
      const aimWorldY = (ride + FOIL_TIP_Y) * 0.5 + 0.05;
      _w2.set(MAIN_FOIL_X, aimWorldY - ride, lee * FOIL_STRUT_Z * 0.95).applyMatrix4(_mw);
      if (!Number.isFinite(_w2.x + _w2.y + _w2.z)) yawLocalToWorld(MAIN_FOIL_X, aimWorldY, lee * FOIL_STRUT_Z, boat, h, _w2);
      _desTgt.copy(_w2);
    } else if (name === 'fpv') {
      const hl = S.helm;
      if (hl && hl.ok) {
        // the helm's eye, carried rigidly by the boat (heel, pitch, heave); gaze along the heading, turned toward the
        // leeward bow (lee°, follows the smoothed tack side) and dipped dip° below the horizon so bow, jib and water show
        _desPos.copy(hl.eye).applyMatrix4(_mw);
        const look = h + clamp(sideS, -1, 1) * finite(hl.lee, 10) * D2R + helmYaw;
        _fe.set(-finite(hl.dip, 7) * D2R + CFG.fpv.pitch * finite(S.pitch) + helmPitch, look - Math.PI / 2, -CFG.fpv.roll * finite(S.roll), 'YXZ');
        _fq.setFromEuler(_fe);
        _desTgt.copy(_desPos).add(_fd.set(0, 0, -20).applyQuaternion(_fq));
        fpvOk = Number.isFinite(_desPos.x + _desPos.y + _desPos.z + _desTgt.x + _desTgt.y + _desTgt.z);
        if (fpvOk) return;
      }
      fpvOk = false;
      // fallback (no helm station from the boat): crew station on the windward side, look ahead along the centreline
      const c = S.crew || {}, cx = finite(c.x), cy = Number.isFinite(c.y) ? c.y : 0.9;
      const lz = side * Math.min(Math.max(finite(c.lever), MOUNT_Z), 1.6);
      _desPos.set(cx, cy + 0.75, lz).applyMatrix4(_mw);
      _desTgt.set(cx + 12, cy + 0.2, lz * 0.3).applyMatrix4(_mw);
      _lookOff.subVectors(_desTgt, _desPos).applyAxisAngle(UP, helmYaw);
      _lookDir.copy(_lookOff).normalize();
      _lookRight.crossVectors(_lookDir, UP);
      if (_lookRight.lengthSq() > 1e-8) _lookOff.applyAxisAngle(_lookRight.normalize(), helmPitch);
      _desTgt.copy(_desPos).add(_lookOff);
      if (!Number.isFinite(_desPos.x + _desPos.y + _desPos.z + _desTgt.x)) { yawLocalToWorld(cx, 1.6 + ride, lz, boat, h, _desPos); yawLocalToWorld(cx + 12, 1.0 + ride, 0, boat, h, _desTgt); }
    } else if (name === 'intro') {
      introPose(S, boat, ride);
    } else { // orbit (glide-in target)
      if (!orbitTgtOffLocal) orbitTgtOffLocal = new THREE.Vector3(0, 0.9, 0);
      if (!orbitCamOffLocal) {
        // default: front quarter from leeward, shows sails' face and the leeward foil
        const lee = -side;
        orbitCamOffLocal = new THREE.Vector3(6.0, 2.6 + flying * 0.3, lee * 6.5);
      }
      const tx = orbitTgtOffLocal, cx = orbitCamOffLocal;
      yawLocalToWorld(tx.x, 0, tx.z, boat, h, _desTgt); _desTgt.y = boat.y + tx.y;
      yawLocalToWorld(tx.x + cx.x, 0, tx.z + cx.z, boat, h, _desPos); _desPos.y = _desTgt.y + cx.y;
    }
  }

  // ---- intro -----------------------------------------------------------------------------------
  // key -> rel Vector3 (a, y, c); c is to windward (× smoothed side). Special keys: the Foil and Follow poses.
  function key(k, ride, out) {
    const w = sideS, lee = -sideS;
    if (k === 'foil') return out.set(MAIN_FOIL_X, FOIL_Y(ride), lee * FOIL_STRUT_Z * 0.95);
    if (k === 'foilCam') {   // = the 'bow' (Foil) preset: R 3.0 m round the leeward foil station, 52° off the bow
      const az = lee * 52 * D2R;
      return out.set(MAIN_FOIL_X + 3.0 * Math.cos(az), 0.32 + 0.75 * Math.max(0, ride + 0.1), 3.0 * Math.sin(az));
    }
    if (k === 'followCam') return followRel(ride, out, _w2), out;
    if (k === 'followTgt') return followRel(ride, _w2, out), out;
    return out.set(k[0], k[1] + (k[3] || 0) * Math.max(0, ride), w * k[2]);
  }
  function introPath(P, u, ride, boat) {
    const e = ease(u), n = P.cam.length;
    for (let i = 0; i < n; i++) { key(P.cam[i], ride, _ip[i]); key(P.tgt[i], ride, _it[i]); }
    catmull(_ip.slice(0, n), e, _w);
    relToWorld(_w, boat, hS, _desPos);
    catmull(_it.slice(0, n), e, _w);
    relToWorld(_w, boat, hS, _desTgt);
  }
  const HOLD = (P) => ({ cam: [P.cam, P.cam], tgt: [P.tgt, P.tgt] });
  function introPose(S, boat, ride) {
    const I = INTRO, ph = intro.phase, u = (P) => intro.t / P.dur;
    if (ph === 'wide') introPath(HOLD(I.wide), 0, ride, boat);
    else if (ph === 'swoop') introPath(I.swoop, u(I.swoop), ride, boat);
    else if (ph === 'takeoff') introPath(I.swoop, 1, ride, boat);
    else if (ph === 'sternOrbit') introPath(I.sternOrbit, u(I.sternOrbit), ride, boat);
    else if (ph === 'holdFoil') introPath(I.sternOrbit, 1, ride, boat);
    else if (ph === 'bowPass') introPath(I.bowPass, u(I.bowPass), ride, boat);
    else introPath(I.sideArc, u(I.sideArc), ride, boat);
  }
  function stepIntro(S, dt) {
    intro.t += dt;
    const I = INTRO, next = (p) => { intro.phase = p; intro.t = 0; };
    switch (intro.phase) {
      case 'wide': if (intro.t >= I.wide.hold) next('swoop'); break;
      case 'swoop': if (intro.t >= I.swoop.dur) next('takeoff'); break;
      case 'takeoff': if ((intro.t >= I.takeoff.min && finite(S.flight) > I.takeoff.flight) || intro.t >= I.takeoff.max) next('sternOrbit'); break;
      case 'sternOrbit': if (intro.t >= I.sternOrbit.dur) next('holdFoil'); break;
      case 'holdFoil': if (intro.t >= I.holdFoil) next('bowPass'); break;
      case 'bowPass': if (intro.t >= I.bowPass.dur) next('sideArc'); break;
      case 'sideArc': if (intro.t >= I.sideArc.dur) endIntro(); break;
      default: break;
    }
  }
  function endIntro() {
    const cb = intro.onDone;
    intro.on = false; intro.phase = '';
    setPreset('follow', { duration: INTRO.toFollow });
    if (cb) cb('follow');
  }
  // playIntro({ instant = true, onDone }): start the opening shot (snaps to the wide view unless instant: false)
  function playIntro(opts = {}) {
    setPreset('intro', { instant: opts.instant !== false, duration: 2.0 });
    if (opts.instant !== false) initialised = false;   // pass 4: a replay always restarts from the opening pose
    if (controls) controls.enabled = false;            // no OrbitControls input while the intro plays
    intro.on = true; intro.phase = 'wide'; intro.t = 0; intro.onDone = typeof opts.onDone === 'function' ? opts.onDone : null;
  }
  // pass 4: only a real DRAG (> 6 px with a button held) on the canvas stops the intro — a tap does not. The drag
  // hands the view to Orbit where it is and is replayed to OrbitControls so the same drag orbits at once.
  if (domElement && typeof domElement.addEventListener === 'function') {
    let down = null;
    domElement.addEventListener('pointerdown', (e) => { down = intro.on && e ? { x: e.clientX || 0, y: e.clientY || 0, e } : null; });
    domElement.addEventListener('pointerup', () => { down = null; });
    domElement.addEventListener('pointercancel', () => { down = null; });
    domElement.addEventListener('pointermove', (e) => {
      if (!down || !intro.on || !e) return;
      if (e.buttons === 0) { down = null; return; }
      if (Math.hypot((e.clientX || 0) - down.x, (e.clientY || 0) - down.y) < 6) return;
      const d0 = down.e; down = null;
      setPreset('orbit');
      ensureControls();
      if (controls) goLive();
      if (onInterrupt) onInterrupt('orbit');
      // replay the press to OrbitControls (it registered its pointerdown after ours and missed this one)
      try {
        const PE = typeof PointerEvent === 'function' ? PointerEvent : null;
        if (PE && typeof domElement.dispatchEvent === 'function') domElement.dispatchEvent(new PE('pointerdown', { pointerId: d0.pointerId, pointerType: d0.pointerType, button: d0.button, buttons: e.buttons, clientX: d0.clientX, clientY: d0.clientY, bubbles: true }));
      } catch (err) { /* the next drag orbits */ }
    });
  }

  if (domElement && typeof domElement.addEventListener === 'function') {
    domElement.addEventListener('pointerdown', (e) => {
      if (!e || (preset !== 'follow' && preset !== 'bow') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      dragLook = { id: e.pointerId, x: e.clientX || 0, y: e.clientY || 0 };
      try { domElement.setPointerCapture(e.pointerId); } catch (err) { /* drag still tracks over the canvas */ }
      if (domElement.style) domElement.style.cursor = 'grabbing';
    });
    domElement.addEventListener('pointermove', (e) => {
      if (!e) return;
      if (preset === 'fpv' && e.pointerType !== 'touch') {
        const r = typeof domElement.getBoundingClientRect === 'function' ? domElement.getBoundingClientRect() : null;
        const w = r && r.width > 0 ? r.width : finite(domElement.clientWidth, 1);
        const hgt = r && r.height > 0 ? r.height : finite(domElement.clientHeight, 1);
        const nx = clamp((((e.clientX || 0) - (r ? r.left : 0)) / w) * 2 - 1, -1, 1);
        const ny = clamp((((e.clientY || 0) - (r ? r.top : 0)) / hgt) * 2 - 1, -1, 1);
        helmYawT = -nx * 1.25;       // cursor right looks right (heading increases to port, so yaw sign flips)
        helmPitchT = -ny * 0.65;     // cursor up looks up
        return;
      }
      if (!dragLook || e.pointerId !== dragLook.id || (preset !== 'follow' && preset !== 'bow')) return;
      if (e.buttons === 0) { dragLook = null; return; }
      lookYawT -= ((e.clientX || 0) - dragLook.x) * 0.0035;   // drag right looks right
      lookPitchT = clamp(lookPitchT - ((e.clientY || 0) - dragLook.y) * 0.0035, -0.9, 0.9);
      dragLook.x = e.clientX || 0; dragLook.y = e.clientY || 0;
    });
    const endDrag = (e) => {
      if (!dragLook || (e && e.pointerId !== dragLook.id)) return;
      dragLook = null;
      if (domElement.style) domElement.style.cursor = (preset === 'follow' || preset === 'bow') ? 'grab' : '';
    };
    domElement.addEventListener('pointerup', endDrag);
    domElement.addEventListener('pointercancel', endDrag);
  }

  function minYFor(name) {
    const m = CFG[name].minY;
    // while gliding OUT of 'bow' keep the bow clamp until the camera has climbed away
    if (prevMinY > m && transitionT < glideTime) return prevMinY;
    return m;
  }

  // ---- orbit controls ---------------------------------------------------------------------------
  function ensureControls() {
    if (controls || !domElement) return controls;
    const p = camera.position.clone(), q = camera.quaternion.clone();
    controls = new OrbitControls(camera, domElement);
    camera.position.copy(p); camera.quaternion.copy(q); // constructor calls lookAt(0,0,0)
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.5;
    controls.maxDistance = 90;
    controls.maxPolarAngle = Math.PI * 0.52;  // a touch below horizontal; y is clamped anyway
    controls.enabled = false;
    controls.addEventListener('start', () => {
      if (preset === 'orbit' && !orbitLive) goLive(); // user grabbed the view mid-glide: hand over at once
    });
    return controls;
  }

  function goLive() {
    orbitLive = true;
    if (!controls) return;
    controls.target.copy(curTarget);
    controls.enabled = true;
    camera.lookAt(controls.target);
  }

  function rememberOrbitOffsets(boat, h) {
    // store the user's view in the boat-heading frame so re-entering orbit restores it
    if (!controls) return;
    const ch = Math.cos(h), sh = Math.sin(h);
    const tdx = controls.target.x - boat.x, tdz = controls.target.z - boat.z;
    orbitTgtOffLocal = new THREE.Vector3(tdx * ch - tdz * sh, controls.target.y - boat.y, tdx * sh + tdz * ch);
    const cdx = camera.position.x - controls.target.x, cdz = camera.position.z - controls.target.z;
    orbitCamOffLocal = new THREE.Vector3(cdx * ch - cdz * sh, camera.position.y - controls.target.y, cdx * sh + cdz * ch);
  }

  let lastHeading = 0;
  const lastBoatForOrbit = new THREE.Vector3();

  // ---- public ---------------------------------------------------------------------------------
  function setPreset(name, opts = {}) {
    if (!CFG[name]) { console.warn('[cameras] unknown preset', name); return; }
    if (intro.on && name !== 'intro') { intro.on = false; intro.phase = ''; }   // any camera choice stops the intro
    if (typeof opts.shake === 'boolean') shake = opts.shake;
    if (name === preset && initialised) return;
    const from = preset;
    const wasLive = from === 'orbit' && orbitLive;
    if (from === 'orbit') {
      if (orbitLive && haveLastBoat) rememberOrbitOffsets(lastBoatForOrbit, lastHeading);
      if (controls) controls.enabled = false;
      orbitLive = false;
    }
    prevMinY = CFG[from].minY;
    preset = name;
    lookYaw = 0; lookPitch = 0; lookYawT = 0; lookPitchT = 0; dragLook = null;
    helmYaw = 0; helmPitch = 0; helmYawT = 0; helmPitchT = 0;
    if (domElement && domElement.style) domElement.style.cursor = (name === 'follow' || name === 'bow') ? 'grab' : '';
    transitionT = 0;
    const dur = Number.isFinite(opts.duration) && opts.duration > 0.05 ? opts.duration : DEFAULT_GLIDE;
    glideOmega = 6 / dur; glideTime = dur * 1.35;
    if (wasLive && initialised && haveLastBoat) {
      // the user moved the camera in orbit: restart the springs (at rest) from where it actually is
      tgtSpring.snap(worldToRel(curTarget, lastBoatPos, hS, _w));
      offSpring.snap(worldToRel(camera.position, lastBoatPos, hS, _w).sub(tgtSpring.x));
    }
    // otherwise the springs keep their state and velocity, so a change mid-glide stays smooth
    if (name === 'orbit') {
      ensureControls();
      if (controls) controls.enabled = false; // enabled once the glide lands (or the user grabs it)
    }
    if (opts.instant) initialised = false; // next update snaps
  }

  function update(S, dtArg) {
    let dt = finite(dtArg, finite(S && S.dt, 1 / 60));
    dt = clamp(dt, 0, 0.1);
    clock += dt;
    transitionT += dt;
    if (!S || !S.position) return;
    const t = finite(S.t, clock);

    _boat.set(finite(S.position.x), finite(S.position.y), finite(S.position.z));
    const ride = finite(S.ride, _boat.y);
    let h = S.heading;
    if (!Number.isFinite(h) && S.quaternion) {
      _w.set(1, 0, 0).applyQuaternion(S.quaternion);
      h = Math.atan2(-_w.z, _w.x);
    }
    h = finite(h);
    if (S.matrixWorld) _mw.copy(S.matrixWorld);
    else if (S.quaternion) _mw.compose(_boat, S.quaternion, _w.set(1, 1, 1));
    else _mw.makeRotationY(h).setPosition(_boat);
    const side = S.crew && Number.isFinite(S.crew.side) ? Math.sign(S.crew.side) || 1 : 1;
    const cfg = CFG[preset];
    speedK = clamp((finite(S.speed) - 3) / 7, 0, 1);

    if (!initialised) {
      hS = h; hV = 0; sideS = side; sideV = 0; windS = windSide(S, h, side); windV = 0;
      fovS = manageFov ? fovTarget(cfg) : camera.fov; fovV = 0;
    } else {
      // heading follows with per-preset lag (critically damped on the wrapped error)
      const [nh, nv] = critStep(hS, hV, hS + wrapPi(h - hS), cfg.hOmega, dt);
      hS = wrapPi(nh); hV = nv;
      [sideS, sideV] = critStep(sideS, sideV, side, 1.8, dt);   // tack swing ~2 s
      [windS, windV] = critStep(windS, windV, windSide(S, h, side), 3.0, dt);
    }

    // ---- orbit, live: user owns the view; carry it along with the boat ----
    if (preset === 'orbit' && orbitLive && controls) {
      if (haveLastBoat) {
        _w.subVectors(_boat, lastBoatPos);
        camera.position.add(_w);
        controls.target.add(_w);
      }
      controls.update();
      const minY = cfg.minY + waterAt(camera.position.x, camera.position.z, t);
      if (camera.position.y < minY) { camera.position.y = minY; camera.lookAt(controls.target); }
      curTarget.copy(controls.target);
      glideFov(cfg, dt);
      lastBoatPos.copy(_boat); haveLastBoat = true;
      lastBoatForOrbit.copy(_boat); lastHeading = h;
      initialised = true;
      return;
    }

    // ---- spring-smoothed presets (and the glide into orbit) ----
    if (preset === 'intro' && intro.on) {
      stepIntro(S, dt);
      if (preset !== 'intro') { lastBoatPos.copy(_boat); haveLastBoat = true; return update(S, 0); }   // handed to follow this frame
    }
    if (preset === 'fpv') {
      const k = 1 - Math.exp(-10 * dt);
      helmYaw += (helmYawT - helmYaw) * k;
      helmPitch += (helmPitchT - helmPitch) * k;
    }
    if (preset === 'follow' || preset === 'bow') {
      const k = 1 - Math.exp(-18 * dt);
      lookYaw += (lookYawT - lookYaw) * k;
      lookPitch += (lookPitchT - lookPitch) * k;
    }
    desired(preset, S, _boat, h, ride, t);
    const relPos = worldToRel(_desPos, _boat, hS, _relPos);
    const relTgt = worldToRel(_desTgt, _boat, hS, _relTgt);
    if (!initialised) {
      tgtSpring.snap(relTgt); offSpring.snap(relPos.sub(relTgt));
    } else {
      const om = transitionT < glideTime ? glideOmega : cfg.omega;
      tgtSpring.step(relTgt, om, dt);
      offSpring.step(relPos.sub(relTgt), om, dt);
    }

    const pos = relToWorld(offSpring.get(_relPos).add(tgtSpring.x), _boat, hS, _w);
    const tgt = relToWorld(tgtSpring.x, _boat, hS, _w2);

    if (preset === 'follow' && (lookYaw !== 0 || lookPitch !== 0)) {
      // Follow drag only pans the gaze: camera position stays exactly on the preset path.
      _lookOff.subVectors(tgt, pos).applyAxisAngle(UP, lookYaw);
      _lookDir.copy(_lookOff).normalize();
      _lookRight.crossVectors(_lookDir, UP);
      if (_lookRight.lengthSq() > 1e-8) _lookOff.applyAxisAngle(_lookRight.normalize(), lookPitch);
      tgt.copy(pos).add(_lookOff);
    } else if (preset === 'bow' && (lookYaw !== 0 || lookPitch !== 0)) {
      _lookOff.subVectors(pos, tgt).applyAxisAngle(UP, lookYaw);
      _lookDir.copy(_lookOff).multiplyScalar(-1).normalize();
      _lookRight.crossVectors(_lookDir, UP);
      if (_lookRight.lengthSq() > 1e-8) _lookOff.applyAxisAngle(_lookRight.normalize(), lookPitch);
      pos.copy(tgt).add(_lookOff);
    }

    // clamp above the water
    const minY = minYFor(preset) + waterAt(pos.x, pos.z, t);
    if (pos.y < minY) {
      pos.y = minY;
    }

    // optional subtle shake when skimming hard (hulls still wet, fast)
    if (shake && preset !== 'intro' && preset !== 'orbit' && preset !== 'fpv') {
      const flight = clamp(finite(S.flight), 0, 1);
      const amp = 0.035 * clamp((finite(S.speed) - 4.5) / 5, 0, 1) * (1 - flight)
        + (S.ventilating && (S.ventilating[0] || S.ventilating[1]) ? 0.03 : 0);
      if (amp > 0) {
        pos.x += amp * (Math.sin(t * 13.1) * 0.6 + Math.sin(t * 23.7 + 1.3) * 0.4);
        pos.y += amp * (Math.sin(t * 17.3 + 0.7) * 0.6 + Math.sin(t * 29.9) * 0.4);
        pos.z += amp * (Math.sin(t * 11.7 + 2.1) * 0.6 + Math.sin(t * 31.3 + 0.4) * 0.4);
      }
    }

    // first person, landed: exactly at the helm's eye and gaze (no spring lag, so the boat does not swim in the view)
    const fpvView = preset === 'fpv' && fpvOk;
    if (fpvView && (!initialised || transitionT >= glideTime)) {
      pos.copy(_desPos); tgt.copy(_desTgt);
      const wy = CFG.fpv.minY + waterAt(pos.x, pos.z, t);
      if (pos.y < wy) pos.y = wy;
    }

    camera.position.copy(pos);
    curTarget.copy(tgt);

    if (fpvView) {
      // the helm's gaze (partial heel / pitch, so the horizon tilts a little with the boat)
      if (!initialised || transitionT >= glideTime) camera.quaternion.copy(_fq);
      else camera.quaternion.slerp(_fq, 1 - Math.exp(-9 * dt));
    } else if (pos.distanceToSquared(tgt) > 1e-8) {
      // orientation: look-at, slerped (snappy enough not to drift the subject, smooth through glides)
      _m.lookAt(pos, tgt, UP);
      _q.setFromRotationMatrix(_m);
      if (!initialised) camera.quaternion.copy(_q);
      else {
        const k = transitionT < glideTime ? 9 : 16;
        camera.quaternion.slerp(_q, 1 - Math.exp(-k * dt));
      }
    }
    glideFov(cfg, dt);
    camera.updateMatrixWorld();

    // orbit glide landed -> hand the camera to OrbitControls
    if (preset === 'orbit' && !orbitLive) {
      if (!controls) ensureControls();
      if (controls) {
        controls.target.copy(curTarget);
        if (transitionT >= glideTime) goLive();
      }
    }

    lastBoatPos.copy(_boat); haveLastBoat = true;
    lastBoatForOrbit.copy(_boat); lastHeading = h;
    initialised = true;
  }

  // vertical fov (deg) for a preset; hfov presets hold their horizontal field on any aspect (phones in portrait too)
  function fovTarget(cfg) {
    if (cfg.hfov) {
      const a = clamp(finite(camera.aspect, 1.6), 0.3, 4);
      return clamp(2 * Math.atan(Math.tan(cfg.hfov * D2R / 2) / a) / D2R, 50, 100);
    }
    return cfg.fov + (cfg.speedFov || 0) * speedK;
  }
  function glideFov(cfg, dt) {
    if (!manageFov) return;
    const target = fovTarget(cfg);
    if (!initialised) { fovS = target; fovV = 0; }
    else [fovS, fovV] = critStep(fovS, fovV, target, 3.5, dt);
    if (Math.abs(camera.fov - fovS) > 1e-3) {
      camera.fov = fovS;
      camera.updateProjectionMatrix();
    }
  }

  function dispose() {
    if (controls) { controls.dispose(); controls = null; }
  }

  return {
    follow,   // live follow-pose tuning (app.js scales it to the boat class)
    setPreset,
    playIntro,
    get introPlaying() { return intro.on; },
    get introPhase() { return intro.phase; },
    update,
    dispose,
    get preset() { return preset; },
    get controls() { return controls; },
    get target() { return curTarget; },
    setWaterHeightFn(fn) { waterHeightAt = typeof fn === 'function' ? fn : null; },
  };
}
