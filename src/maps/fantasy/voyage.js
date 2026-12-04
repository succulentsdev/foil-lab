// voyage.js — The Dreaming River: every fantasy map strung along one endless river. Pure route maths, no three.js
// scene state (runtime.js owns the map slots); this file says where the river runs, which world (reach) owns each stretch,
// how far through a crossing the boat is, and how Drift mode steers.
//
// The river flows toward world +x (a beam reach in the default wind, which blows toward −z). Reach k covers
// x ∈ [k·REACH, (k+1)·REACH) and shows map ORDER[k mod 10]. Each reach has a channel z = zOff(k) + Σ a·sin(k·x + p):
// the map's own canyon where it has one (Mirage, Trench), otherwise a gentle meander. zOff chains the reaches so the
// river is continuous; runtime.js shifts reach k's whole tile by zOff(k) in z, so a canyon map's canyon is the river.
//
// A crossing spans ±CROSS m round each boundary: t goes 0 → 1 across it (sky, water, light and particles blend), and
// trip = 4t(1−t) peaks on the line itself (the breath and the trip pass swell there).
export const TAU = Math.PI * 2;

export const VOYAGE_ID = 'dreaming-river';
export const REACH = 360;      // m of river per world (≈25 s at the float speed: tuned short so the crossings come often)
export const CROSS = 70;       // half-width of a crossing (m)
export const CURRENT = 9;      // m/s: the river carries the boat this fast on top of its own speed (runtime.js carry)

// the route (Act I awakening, II ascent, III astral night, IV fire & rebirth → back to the canopy dawn)
export const ORDER = ['flooded-canopy', 'sunken-megacity', 'chromatic-mirage', 'clockwork-lotus', 'cloud-sea', 'antarctic-labyrinth',
  'astral-coral-reverie', 'prismatic-salt-flats', 'bioluminescent-trench', 'volcanic-caldera'];
export const ACTS = ['I · Awakening', 'I · Awakening', 'I · Awakening', 'II · Ascent', 'II · Ascent', 'II · Ascent',
  'III · Astral night', 'III · Astral night', 'III · Astral night', 'IV · Fire & rebirth'];

// channels: z = Σ a sin(k x + p) in the map's tile coordinates; width = half-width the props are parted to (0: the map keeps
// its own channel clear). Canyon maps copy their centre line here (tests/_river.mjs checks they still match).
const K = (T) => TAU / T;
const MEANDER = { a: [110, 40, 15],   // a long, fairly straight gorge
  k: [TAU / 3100, TAU / 1300, TAU / 560], p: [0, 1.3, 2.2], width: 110 };   // props rooted inside 2× this slide out toward the gorge walls
export const CHANNELS = {
  'chromatic-mirage': { a: [300, 110, 40], k: [K(2600), 2 * K(2600), 3 * K(2600)], p: [0, 0.7, 2], width: 0 },
  'bioluminescent-trench': { a: [240, 80, 0], k: [K(2400), 2 * K(2400), 0], p: [0, 1, 0], width: 0 },
};
export const channelOf = (id) => CHANNELS[id] || MEANDER;
export const chanZ = (c, x) => c.a[0] * Math.sin(c.k[0] * x + c.p[0]) + c.a[1] * Math.sin(c.k[1] * x + c.p[1]) + c.a[2] * Math.sin(c.k[2] * x + c.p[2]);
export const chanDZ = (c, x) => c.a[0] * c.k[0] * Math.cos(c.k[0] * x + c.p[0]) + c.a[1] * c.k[1] * Math.cos(c.k[1] * x + c.p[1]) + c.a[2] * c.k[2] * Math.cos(c.k[2] * x + c.p[2]);

const mod = (a, n) => ((a % n) + n) % n;
export const reachOf = (x) => Math.floor(x / REACH);
export const idOf = (k) => ORDER[mod(k, ORDER.length)];
export const actOf = (k) => ACTS[mod(k, ACTS.length)];

// z offsets that make the river continuous at every boundary (memoised both ways from reach 0)
const zOffs = new Map([[0, 0]]);
export function zOff(k) {
  if (zOffs.has(k)) return zOffs.get(k);
  let v;
  if (k > 0) { const xb = k * REACH; v = zOff(k - 1) + chanZ(channelOf(idOf(k - 1)), xb) - chanZ(channelOf(idOf(k)), xb); }
  else { const xb = (k + 1) * REACH; v = zOff(k + 1) - chanZ(channelOf(idOf(k)), xb) + chanZ(channelOf(idOf(k + 1)), xb); }
  zOffs.set(k, v);
  return v;
}
export const riverZ = (x) => { const k = reachOf(x); return zOff(k) + chanZ(channelOf(idOf(k)), x); };
export const riverSlope = (x) => chanDZ(channelOf(idOf(reachOf(x))), x);

// where the boat is in the voyage: the two reaches being blended (a, b; equal mid-reach), t 0..1 from a to b, trip 0..1
export function crossing(x) {
  const k = reachOf(x), u = x - k * REACH;
  let a = k, b = k, s = 0;
  if (u < CROSS) { a = k - 1; b = k; s = (u + CROSS) / (2 * CROSS); }
  else if (u > REACH - CROSS) { a = k; b = k + 1; s = (u - (REACH - CROSS)) / (2 * CROSS); }
  const t = a === b ? 0 : s * s * (3 - 2 * s);
  return { k, u, a, b, t, trip: 4 * t * (1 - t) };
}

// the reaches that should be alive with the boat at x: its own, the next once it is 35% through (time to build it
// before the crossing), the previous until it is well past the crossing behind
// (ahead = 2 on desktop: the reach after next too, so the river never ends in empty water in view)
export function wantedReaches(x, ahead = 1) {
  const k = reachOf(x), u = x - k * REACH, out = [k, k + 1];
  if (u < CROSS + 30) out.push(k - 1);
  if (ahead > 1 && u > CROSS + 40) out.push(k + 2);
  return out;
}

// ---- verticality: every crossing is a feature that changes the river's level (the levels sum to zero round the loop)
// type: 1 rapids (a stepped cascade down), 2 sky flume (the river arcs up in a narrow band, lands on the new level),
// 3 waterspout (a spinning column lifts you), 4 wormhole (a tunnel of light, level). dL: level change (m), H: arc height (m),
// span: half-length (m). TRANS[i] is the crossing INTO reach i (mod 10): TRANS[0] = caldera → canopy.
export const TRANS = [
  { type: 1, name: 'falls', dL: -35, H: 0, span: 45 },          // caldera → canopy: down out of the fire into dawn
  { type: 1, name: 'rapids', dL: -40, H: 0, span: 60 },         // canopy → megacity: tumbling down into the drowned streets
  { type: 2, name: 'sky flume', dL: 30, H: 55, span: 120 },     // megacity → mirage: up the aqueduct's flume and over
  { type: 4, name: 'wormhole', dL: 0, H: 0, span: 70 },         // mirage → lotus
  { type: 3, name: 'waterspout', dL: 70, H: 35, span: 100 },    // lotus → cloud sea: lifted into the sky
  { type: 1, name: 'falls', dL: -60, H: 0, span: 50 },          // cloud sea → antarctic: over the cloud's edge
  { type: 4, name: 'wormhole', dL: 0, H: 0, span: 70 },         // antarctic → coral
  { type: 2, name: 'sky flume', dL: 35, H: 50, span: 120 },     // coral → salt flats
  { type: 1, name: 'rapids', dL: -45, H: 0, span: 60 },         // salt flats → trench: down into the dark
  { type: 3, name: 'waterspout', dL: 45, H: 35, span: 100 },    // trench → caldera: a column of steam and fire
];
export const transOf = (s) => TRANS[mod(s, TRANS.length)];
const levels = new Map([[0, 0]]);
export function level(k) {   // the water level of reach k (m)
  if (levels.has(k)) return levels.get(k);
  const v = k > 0 ? level(k - 1) + transOf(k).dL : level(k + 1) - transOf(k + 1).dL;
  levels.set(k, v); return v;
}
export const BAND = 18;   // half-width of a flume / spout's raised band (m), plus a 26 m edge
const terr = (t) => { t = Math.min(1, Math.max(0, t)) * 3; const i = Math.min(Math.floor(t), 2), f = t - i; const s = Math.min(1, Math.max(0, (f - 0.62) / 0.38)); return (i + s * s * (3 - 2 * s)) / 3; };
const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// the feature round the boundary nearest x: seam index s, its x, the two levels, the band's centre line (z = z0 + m·(x − xs))
export function featureAt(x) {
  const s = Math.round(x / REACH), xs = s * REACH, f = transOf(s);
  return { s, xs, f, La: level(s - 1), Lb: level(s), z0: riverZ(xs), m: riverSlope(xs) };
}
// the water's height at x, z (m, absolute; runtime.js subtracts the boat's) — materials.js WATER_VS mirrors this exactly
export function elevation(x, z, F = featureAt(x)) {
  const { f, xs, La, Lb } = F, u = (x - xs) / f.span;
  let e = La + (Lb - La) * (f.type === 1 ? terr((u + 1) * 0.5) : sst(-0.35, 0.35, u));
  if ((f.type === 2 || f.type === 3) && Math.abs(u) < 1) {
    const b = Math.cos(Math.PI / 2 * u) ** 2, dz = Math.abs(z - (F.z0 + F.m * (x - xs)));
    e += f.H * b * (1 - sst(BAND, BAND + 26, dz));
  }
  return e;
}

// Drift mode: the TWA (starboard tack, so ψ = TWA − 90°) that points the bow down the river, pure pursuit onto the
// centre line. ψ is the heading (bow = (cos ψ, −sin ψ) in x, z).
export const DRIFT = { look: 60, twaMin: 50, twaMax: 145 };
export function driftTwa(px, pz) {
  const psiR = -Math.atan(riverSlope(px));                         // along the channel
  const e = pz - riverZ(px);                                       // + : boat on the +z side → turn toward −z (ψ up)
  const psi = psiR + Math.atan(e / DRIFT.look);
  const twa = 90 + psi * 180 / Math.PI;
  return Math.max(DRIFT.twaMin, Math.min(DRIFT.twaMax, twa));
}

// the start: a short way into the first reach, on the river
export const START_X = 120;   // clear of the crossing behind
export const startPose = () => ({ x: START_X, z: riverZ(START_X) });
