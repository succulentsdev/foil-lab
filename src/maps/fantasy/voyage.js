// voyage.js — The Dreaming River: route maths (no three.js scene state; runtime.js owns worlds, raft and camera).
//
// The river flows toward world +x. Reach k covers x ∈ [k·REACH, (k+1)·REACH) and shows biome ORDER[k mod 10]; the
// boundary into reach k sits at x = k·REACH and is a ~4 s "transition scene" (a mist bank + a portal landmark) inside
// which the worlds swap. Each biome rides for ~45 s.
//
// Path: predetermined but winding — each biome has its own channel z = zOff(k) + Σ a·sin(2π/L·x + p) (the canyon maps use
// their own canyon), and because x keeps growing the same biome bends differently on every loop. zOff chains the reaches.
//
// Elevation: every reach has a water level (LEVELS) and some boundaries carry a long, smooth feature (C²-smooth stairs
// over 250–450 m) that takes the raft between levels — cascades out of the Mirage gorge, a parted-sea descent into the
// Trench, a vent lift into the Caldera, a sky ramp up into the Cloud Sea, a long glide back down to the Coral sea. The
// feature only shapes a band of water along the path (`band` m); the level of the open water steps inside the mist.
// materials.js WATER_VS mirrors waterY() exactly.
export const TAU = Math.PI * 2;
export const VOYAGE_ID = 'dreaming-river';

export const BIOME = 360;                 // m of a biome (~45 s at SPEED)
export const TRANS_LEN = 32;              // m of the transition scene (~4 s)
export const REACH = BIOME + TRANS_LEN;   // 392 m: one biome and its exit
export const CFG = { speed: 8, fade: 110, paused: false };   // m/s; crossfade width (m); tunable from the Voyage GUI

// order and spatial character (the brief's compression vs release pacing)
export const ORDER = ['astral-coral-reverie', 'chromatic-mirage', 'prismatic-salt-flats', 'sunken-megacity', 'flooded-canopy',
  'clockwork-lotus', 'antarctic-labyrinth', 'bioluminescent-trench', 'volcanic-caldera', 'cloud-sea'];
export const SPACE = ['Open sea', 'Hero gorge', 'Open expanse', 'Urban corridor', 'Overhead tunnel', 'Open basin',
  'Channeled labyrinth', 'Abyssal gorge', 'Dramatic bowl', 'Boundless finale'];
export const ACTS = SPACE;   // (HUD label)

// channels: amplitudes a (m), wavelengths L (m), phases p; width = props rooted within 2× it slide out of the path
const ch = (a, L, p, width) => ({ a, k: L.map((l) => (l ? TAU / l : 0)), p, width });
export const CHANNELS = {
  'astral-coral-reverie': ch([120, 45, 18], [820, 330, 150], [0.4, 2.1, 4.0], 110),
  'chromatic-mirage': { a: [300, 110, 40], k: [TAU / 2600, 2 * TAU / 2600, 3 * TAU / 2600], p: [0, 0.7, 2], width: 0 },
  'prismatic-salt-flats': ch([100, 50, 18], [700, 300, 140], [1.7, 0.3, 2.9], 110),
  'sunken-megacity': ch([70, 26, 9], [430, 150, 75], [0.9, 2.6, 1.1], 90),
  'flooded-canopy': ch([60, 30, 12], [380, 190, 95], [2.2, 0.5, 3.3], 80),
  'clockwork-lotus': ch([140, 30, 10], [1100, 400, 160], [0.1, 1.9, 0.6], 110),
  'antarctic-labyrinth': ch([80, 38, 14], [420, 200, 95], [3.0, 1.2, 0.2], 90),
  'bioluminescent-trench': { a: [240, 80, 0], k: [TAU / 2400, 2 * TAU / 2400, 0], p: [0, 1, 0], width: 0 },
  'volcanic-caldera': ch([130, 50, 16], [900, 340, 150], [1.4, 3.6, 2.4], 110),
  'cloud-sea': ch([150, 60, 20], [1000, 380, 170], [2.7, 0.8, 1.6], 120),
};
export const channelOf = (id) => CHANNELS[id];
export const chanZ = (c, x) => c.a[0] * Math.sin(c.k[0] * x + c.p[0]) + c.a[1] * Math.sin(c.k[1] * x + c.p[1]) + c.a[2] * Math.sin(c.k[2] * x + c.p[2]);
export const chanDZ = (c, x) => c.a[0] * c.k[0] * Math.cos(c.k[0] * x + c.p[0]) + c.a[1] * c.k[1] * Math.cos(c.k[1] * x + c.p[1]) + c.a[2] * c.k[2] * Math.cos(c.k[2] * x + c.p[2]);
export const chanDDZ = (c, x) => -(c.a[0] * c.k[0] ** 2 * Math.sin(c.k[0] * x + c.p[0]) + c.a[1] * c.k[1] ** 2 * Math.sin(c.k[1] * x + c.p[1]) + c.a[2] * c.k[2] ** 2 * Math.sin(c.k[2] * x + c.p[2]));

const mod = (a, n) => ((a % n) + n) % n;
export const reachOf = (x) => Math.floor(x / REACH);
export const idOf = (k) => ORDER[mod(k, ORDER.length)];
export const biomeIndex = (k) => mod(k, ORDER.length);
export const actOf = (k) => SPACE[mod(k, SPACE.length)];

const zOffs = new Map([[0, 0]]);
export function zOff(k) {
  if (zOffs.has(k)) return zOffs.get(k);
  let v;
  if (k > 0) { const xb = k * REACH; v = zOff(k - 1) + chanZ(channelOf(idOf(k - 1)), xb) - chanZ(channelOf(idOf(k)), xb); }
  else { const xb = (k + 1) * REACH; v = zOff(k + 1) - chanZ(channelOf(idOf(k)), xb) + chanZ(channelOf(idOf(k + 1)), xb); }
  zOffs.set(k, v); return v;
}
export const riverZ = (x) => { const k = reachOf(x); return zOff(k) + chanZ(channelOf(idOf(k)), x); };
export const riverSlope = (x) => chanDZ(channelOf(idOf(reachOf(x))), x);
export const riverCurv = (x) => { const c = channelOf(idOf(reachOf(x))), m = chanDZ(c, x); return chanDDZ(c, x) / Math.pow(1 + m * m, 1.5); };

// ---- elevation ----
// water level of each biome (m). The loop closes: cloud → coral returns to 0.
export const LEVELS = [0, 0, -30, -30, -30, -30, -30, -70, -55, 10];
// the feature on the boundary INTO biome i: before / after (m of path either side of the boundary), n smooth steps with a
// `pool` share of flat water between them, band (m half-width of the water that follows the path), spin (raft turns)
export const FEATURES = [
  { name: 'cloud glide', before: 120, after: 160, n: 1, pool: 0, band: 34, spin: 0 },        // cloud sea → coral: a long glide down
  { name: 'sea gate', before: 0, after: 0, n: 1, pool: 0, band: 30, spin: 0 },               // between two sea stacks into the canyon
  { name: 'cascades', before: 270, after: 40, n: 3, pool: 0.4, band: 150, spin: 0 },         // stepped pools out of the gorge
  { name: 'crystal arch', before: 0, after: 0, n: 1, pool: 0, band: 30, spin: 0 },
  { name: 'root arch', before: 0, after: 0, n: 1, pool: 0, band: 30, spin: 0 },
  { name: 'torii gate', before: 0, after: 0, n: 1, pool: 0, band: 30, spin: 0 },
  { name: 'snow veil', before: 0, after: 0, n: 1, pool: 0, band: 30, spin: 0 },
  { name: 'parted sea', before: 160, after: 160, n: 1, pool: 0, band: 22, spin: 1 },         // down between walls of water, turning
  { name: 'vent lift', before: 60, after: 100, n: 2, pool: 0.3, band: 26, spin: 0 },
  { name: 'sky ramp', before: 220, after: 220, n: 2, pool: 0.25, band: 20, spin: 0 },        // a river climbing into the sky
];
const featOf = (s) => FEATURES[mod(s, FEATURES.length)];
export const level = (k) => LEVELS[mod(k, LEVELS.length)];
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);   // C² ease (zero slope and curvature at both ends)
export function stairs(t, n, pool) {
  t = Math.min(1, Math.max(0, t)) * n; const i = Math.min(Math.floor(t), n - 1), f = t - i;
  const u = pool > 0 ? Math.min(1, Math.max(0, (f - pool * 0.5) / (1 - pool))) : f;
  return (i + smoother(u)) / n;
}
// the path's water height at x (m, absolute)
export function pathY(x) {
  const s1 = reachOf(x) + 1, s0 = s1 - 1, x1 = s1 * REACH, x0 = s0 * REACH, f1 = featOf(s1), f0 = featOf(s0);
  if (f1.before > 0 && x >= x1 - f1.before) return level(s1 - 1) + (level(s1) - level(s1 - 1)) * stairs((x - (x1 - f1.before)) / (f1.before + f1.after), f1.n, f1.pool);
  if (f0.after > 0 && x <= x0 + f0.after) return level(s0 - 1) + (level(s0) - level(s0 - 1)) * stairs((x - (x0 - f0.before)) / (f0.before + f0.after), f0.n, f0.pool);
  return level(s0);
}
// the open water's level (steps inside the transition mist, smoothed over its length)
export function baseY(x) {
  const s = Math.round(x / REACH), xb = s * REACH, u = Math.min(1, Math.max(0, (x - xb) / TRANS_LEN + 0.5));
  return level(s - 1) + (level(s) - level(s - 1)) * smoother(u);
}
// the band of water that follows the path round x (half-width; the feature's if inside one)
export function bandAt(x) {
  const s1 = reachOf(x) + 1, s0 = s1 - 1, f1 = featOf(s1), f0 = featOf(s0);
  if (x >= s1 * REACH - f1.before - 30) return f1.band;
  if (x <= s0 * REACH + f0.after + 30) return f0.band;
  return 30;
}
const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export function waterY(x, z) {
  const m = riverSlope(x), d = Math.abs(z - riverZ(x)) / Math.sqrt(1 + m * m), w = bandAt(x);
  const b = 1 - sst(w, w + 26, d), base = baseY(x);
  return base + (pathY(x) - base) * b;
}
export const pathSlope = (x) => (pathY(x + 0.5) - pathY(x - 0.5)) / Math.hypot(1, riverSlope(x));   // rise per m travelled

// ---- the raft ----
// speed along the path: a little faster down a chute, slower up a ramp (never stalls)
export const raftSpeed = (x) => { const g = pathSlope(x); return CFG.speed * Math.max(0.82, Math.min(1.6, 1 - 1.6 * g)); };
// how far the raft has turned away from the flow (rad): a lazy wander, plus a full turn down the parted sea
export function raftYaw(x, t) {
  let y = 0.45 * Math.sin(0.11 * t) + 0.22 * Math.sin(0.27 * t + 1.3);
  const s = Math.round(x / REACH), f = featOf(s);
  if (f.spin) y += f.spin * TAU * sst(s * REACH - f.before, s * REACH + f.after, x);
  return y;
}
export const headingAt = (x) => Math.atan2(-riverSlope(x), 1);   // ψ of the flow (bow = (cos ψ, −sin ψ) in x, z)

// ---- crossings ----
// the boundary nearest x; t: crossfade from a to b (most of it just before the mist); mist: 0..1 bell on the boundary
export function crossing(x) {
  const k = reachOf(x), s = Math.round(x / REACH), xb = s * REACH, F = CFG.fade;
  const t = sst(xb - 0.7 * F, xb + 0.3 * F, x);
  const a = s - 1, b = s;
  const mist = Math.exp(-(((x - xb) / (TRANS_LEN * 0.75)) ** 2));
  if (t <= 0) return { k, s, xb, a, b: a, t: 0, mist, trip: 0.12 + 0.88 * mist };
  if (t >= 1) return { k, s, xb, a: b, b, t: 0, mist, trip: 0.12 + 0.88 * mist };
  return { k, s, xb, a, b, t, mist, trip: 0.12 + 0.88 * Math.max(mist, 4 * t * (1 - t) * 0.6) };
}
// visible window (strict): the current biome; the next only from ~130 m before its boundary (before the crossfade
// starts); the previous only until 20 m past the transition. Everything else is hidden and paused.
export const NEXT_LEAD = 130, PREV_TAIL = TRANS_LEN + 20;
export const wantedReaches = (x) => { const k = reachOf(x), u = x - k * REACH, out = [k]; if (u > REACH - NEXT_LEAD) out.push(k + 1); if (u < PREV_TAIL) out.push(k - 1); return out; };
export const featureName = (x) => { const s = Math.round(x / REACH), f = featOf(s), xb = s * REACH; return x > xb - f.before - 40 && x < xb + f.after + 40 ? f.name : ''; };
export const featureOf = featOf;

// the start: a little way into the first biome
export const START_X = 40;
export const startPose = () => ({ x: START_X, z: riverZ(START_X) });
// one loop of the voyage (m) and where a progress fraction / biome lands inside the loop the boat is on
export const LOOP = REACH * ORDER.length;
export const loopBase = (x) => Math.floor(x / LOOP) * LOOP;
