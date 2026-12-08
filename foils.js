// Foil catalogue — one source of truth for physics (force segments) and boat.js (meshes).
// Boat-local frame: +x bow, +y up, +z starboard; origin at keel line, midships, centreline.
// Each foil is described for the STARBOARD side (z > 0); port mirrors z -> -z.
// A foil is a polyline; each segment carries a chord and a kind:
//   'strut' — mostly vertical, gives side force (leeway resistance) and drag
//   'wing'  — lifting surface (horizontal or canted); lift acts along its normal
import { RUDDER } from './constants.js';

const D2R = Math.PI / 180;
export const MAIN_FOIL_X = 0.55;      // main foils mounted at the front crossbar station
export const MOUNT_Z = 0.765;         // strut plane, just inboard of the flat inboard hull side (z 0.807 at max beam)
const MOUNT_Y = 0.18;                 // where the strut leaves the hull side

function arc(cy, cz, r, a0, a1, n) {  // points on a circle in the y–z plane (angles from +z, CCW toward +y)
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push([cz + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts; // [z, y]
}

function build(zy, chords, kinds) {
  // zy: [[z,y],...] polyline; chords/kinds per segment
  const pts = zy.map(([z, y]) => [MAIN_FOIL_X, y, z]);
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    segs.push({ a: pts[i], b: pts[i + 1], chord: chords[i], kind: kinds[i] });
  }
  return { points: pts, segments: segs };
}

// ---- T foil: vertical strut + fully submerged horizontal wing (inherently unstable in height)
function makeT() {
  const yW = -0.85, half = 0.38;
  const zy = [[MOUNT_Z, MOUNT_Y], [MOUNT_Z, yW]];
  const strut = build(zy, [0.11], ['strut']);
  const wing = build([[MOUNT_Z - half, yW], [MOUNT_Z, yW], [MOUNT_Z + half, yW]], [0.13, 0.13], ['wing', 'wing']);
  return {
    points: strut.points, wingPoints: wing.points,
    segments: [...strut.segments, ...wing.segments],
  };
}

// ---- J foil (A-Class / Nacra style C/J): vertical strut to y -0.22, then one smooth arc (R 0.56 m) curving inboard
// and down through ~75° to y ≈ -0.76. The lifting arc's normal points up-and-inboard, so leeway loads the leeward foil
// (righting moment, low leeway), and the wetted arc shrinks as she climbs: ride settles in the 35–48 cm band.
function makeJ() {
  const yTop = -0.22, R = 0.56, sweep = 80 * D2R, nArc = 8, chord = 0.15;
  const zy = [[MOUNT_Z, MOUNT_Y], [MOUNT_Z, yTop]];
  zy.push(...arc(yTop, MOUNT_Z - R, R, 0, -sweep, nArc));
  const chords = [0.13], kinds = ['strut'];
  for (let i = 0; i < nArc; i++) { chords.push(chord); kinds.push('wing'); }
  return build(zy, chords, kinds);
}

// ---- Z foil: vertical strut, 45° canted inboard-down section (pierces), horizontal inboard tip.
function makeZ() {
  const yKnee = -0.30, cantLen = 0.58, tipLen = 0.16, cant = 45 * D2R;
  const zC = MOUNT_Z - cantLen * Math.cos(cant), yC = yKnee - cantLen * Math.sin(cant);
  const zy = [[MOUNT_Z, MOUNT_Y], [MOUNT_Z, yKnee]];
  const nC = 4;
  for (let i = 1; i <= nC; i++) { const f = i / nC; zy.push([MOUNT_Z + (zC - MOUNT_Z) * f, yKnee + (yC - yKnee) * f]); }
  zy.push([zC - tipLen * 0.5, yC], [zC - tipLen, yC]);
  const chords = [0.12, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15];
  const kinds = ['strut', 'wing', 'wing', 'wing', 'wing', 'wing', 'wing'];
  return build(zy, chords, kinds);
}

export const FOILS = {
  J: {
    id: 'J', name: 'J foil',
    blurb: 'Surface-piercing, self-correcting: the curved arm sweeps inboard and down, so it sheds lift as the boat climbs and leeway loads the leeward foil.',
    ...makeJ(),
  },
  Z: {
    id: 'Z', name: 'Z foil',
    blurb: 'Surface-piercing, self-correcting: the 45° canted section sheds lift with height; the flat tip carries the rest.',
    ...makeZ(),
  },
  T: {
    id: 'T', name: 'T foil',
    blurb: 'Fully submerged flat wing: lift does not change with height, so without a height controller it climbs, breaches and ventilates.',
    ...makeT(),
  },
  // stock Hobie 14: no foils. The asymmetric hulls' lateral plane stands in as a short, long-chord strut per side
  // (no lifting wing), and physics drops the rudder elevators for this configuration.
  N: {
    id: 'N', name: 'No foils',
    blurb: 'Stock Hobie 14: the asymmetric hulls give the grip, nothing lifts. She sails low and flies a hull instead.',
    ...build([[MOUNT_Z, MOUNT_Y], [MOUNT_Z, -0.2]], [1.1], ['strut']),
  },
};
export const FOIL_TYPES = ['J', 'Z', 'T', 'N'];

// Rudder with T elevator (same on every configuration).
export const RUDDER_FOIL = (() => {
  const x = RUDDER.x, z = RUDDER.z, yTop = 0.20, yTip = RUDDER.tipY, h = RUDDER.elevatorSpan / 2;
  const blade = { a: [x, yTop, z], b: [x, yTip, z], chord: 0.16, kind: 'strut' };
  const e1 = { a: [x, yTip, z - h], b: [x, yTip, z], chord: RUDDER.elevatorChord, kind: 'wing', elevator: true };
  const e2 = { a: [x, yTip, z], b: [x, yTip, z + h], chord: RUDDER.elevatorChord, kind: 'wing', elevator: true };
  return { segments: [blade, e1, e2], points: [blade.a, blade.b], wingPoints: [e1.a, e1.b, e2.b] };
})();

// Mirror helper: returns segments for 'stbd' (+z) or 'port' (−z).
export function sideSegments(foil, side) {
  const s = side === 'port' ? -1 : 1;
  return foil.segments.map(g => ({
    ...g,
    a: [g.a[0], g.a[1], g.a[2] * s],
    b: [g.b[0], g.b[1], g.b[2] * s],
  }));
}

// Boat-class appendages (constants.BOAT_CLASSES[id].foil): main foil + rudder in the same { segments } form.
// Main 'wing' segments carry flap: true (the ride-height controller's flap acts on them).
export function classFoil(p) {
  const F = p && p.foil;
  if (!F) return null;
  const segs = [];
  F.main.forEach((line, li) => {
    for (let i = 0; i < line.length - 1; i++) {
      const kind = F.kinds[li][i];
      segs.push({ a: [F.x, line[i][1], line[i][0]], b: [F.x, line[i + 1][1], line[i + 1][0]], chord: F.chords[li][i], kind, flap: kind === 'wing', line: li });
    }
  });
  const R = F.rudder, rs = [{ a: [R.x, R.yTop, R.z], b: [R.x, R.tipY, R.z], chord: R.chord, kind: 'strut' }];
  if (R.elevSpan > 0) {
    const h = R.elevSpan / 2;
    rs.push({ a: [R.x, R.tipY, R.z - h], b: [R.x, R.tipY, R.z], chord: R.elevChord, kind: 'wing', elevator: true },
      { a: [R.x, R.tipY, R.z], b: [R.x, R.tipY, R.z + h], chord: R.elevChord, kind: 'wing', elevator: true });
  }
  // cant: mode 'retract' (AC50: the windward board slides yOffset m up its case) or 'arms' (AC75: the windward arm swings
  // about its pivot, the first point of main[0], until the tip is 20° above horizontal; the same angle classBoats.js draws).
  // cant.fixedLines: main lines that stay down on both sides (a centreline board split into half-struts, Gitana 17)
  let cant = null;
  if (F.cant) {
    const line = F.main[0], piv = line[0], tip = line[line.length - 1];
    cant = { mode: 'retract', yOffset: 2.4, upKt: 12, downKt: 8, travel: 1.5, bothDownT: 1.0, armMass: 0, ...F.cant };
    if (cant.mode === 'arms') {
      cant.pivot = [piv[0], piv[1]];
      cant.raise = 20 * D2R - Math.atan2(tip[1] - piv[1], tip[0] - piv[0]);
      cant.armCG = cant.armCG || [tip[0], tip[1]];
    }
  }
  return {
    main: { segments: segs, centre: !!F.centre }, rudder: { segments: rs, centre: R.z === 0 },
    x: F.x, cant, rakeFly: F.rakeFly || null,   // per-class auto-rake gains over RAKE_FLY (passive foilers other than the Hobie)
    rideCtl: F.rideCtl ? { ki: 0, rake0: 2, heelT: 0, kr: 0.02, krd: 0.01, kri: 0.01, rollMax: 0.20, pitchT: 0.8, kpP: 1.0, kdP: 0.4, elevMax: 0.07, ...F.rideCtl } : null,
  };
}
