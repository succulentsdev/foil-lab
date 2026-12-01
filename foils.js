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
  const yW = -0.95, half = 0.45;
  const zy = [[MOUNT_Z, MOUNT_Y], [MOUNT_Z, yW]];
  const strut = build(zy, [0.12], ['strut']);
  const wing = build([[MOUNT_Z - half, yW], [MOUNT_Z, yW], [MOUNT_Z + half, yW]], [0.16, 0.16], ['wing', 'wing']);
  return {
    points: strut.points, wingPoints: wing.points,
    segments: [...strut.segments, ...wing.segments],
  };
}

// ---- J foil: vertical strut, curved elbow, inboard arm rising at 30° dihedral that pierces the surface.
function makeJ() {
  const r = 0.14, dihedral = 30 * D2R, armLen = 0.62;
  const yElbowTop = -0.80;
  const zy = [[MOUNT_Z, MOUNT_Y], [MOUNT_Z, yElbowTop]];
  // elbow: centre inboard of the strut, sweep from angle 0 (pointing +z) down to -(90+...) so the
  // tangent turns from straight down to "inboard and up at 30°"
  const cz = MOUNT_Z - r, cy = yElbowTop;
  const a0 = 0, a1 = -(Math.PI / 2 + dihedral);
  // points on arc relative to centre: angle measured from +z toward +y
  const elbow = arc(cy, cz, r, a0, a1, 6);
  zy.push(...elbow);
  const [ez, ey] = elbow[elbow.length - 1];
  const tz = ez - armLen * Math.cos(dihedral), ty = ey + armLen * Math.sin(dihedral);
  const nArm = 6;
  for (let i = 1; i <= nArm; i++) {
    const f = i / nArm;
    zy.push([ez + (tz - ez) * f, ey + (ty - ey) * f]);
  }
  const chords = [], kinds = [];
  for (let i = 0; i < zy.length - 1; i++) {
    if (i === 0) { chords.push(0.13); kinds.push('strut'); }
    else if (i <= 6) { chords.push(0.18); kinds.push('wing'); }   // elbow: lifts according to its local normal
    else { chords.push(0.20); kinds.push('wing'); }
  }
  return build(zy, chords, kinds);
}

// ---- Z foil: vertical strut, 45° canted inboard-down section (pierces), horizontal inboard tip.
function makeZ() {
  const yKnee = -0.35, cantLen = 0.66, tipLen = 0.20, cant = 45 * D2R;
  const zC = MOUNT_Z - cantLen * Math.cos(cant), yC = yKnee - cantLen * Math.sin(cant);
  const zy = [[MOUNT_Z, MOUNT_Y], [MOUNT_Z, yKnee]];
  const nC = 4;
  for (let i = 1; i <= nC; i++) { const f = i / nC; zy.push([MOUNT_Z + (zC - MOUNT_Z) * f, yKnee + (yC - yKnee) * f]); }
  zy.push([zC - tipLen * 0.5, yC], [zC - tipLen, yC]);
  const chords = [0.13, 0.18, 0.18, 0.18, 0.18, 0.18, 0.18];
  const kinds = ['strut', 'wing', 'wing', 'wing', 'wing', 'wing', 'wing'];
  return build(zy, chords, kinds);
}

export const FOILS = {
  J: {
    id: 'J', name: 'J foil',
    blurb: 'Surface-piercing, self-correcting: the inboard arm rises at 30°, so it sheds lift as the boat climbs.',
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
};
export const FOIL_TYPES = ['J', 'Z', 'T'];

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
