// blend.js — mixes two fantasy MapDefinition blocks (atmosphere, waterUniforms, particles, trail) for the Dreaming River's
// thresholds. Colours lerp, numbers lerp, a block one side lacks (an aurora, a nebula, a glow mode) fades in from zero, and
// switches (particle shape, trail mode, lanes, ring) flip at the half-way point. `bloom` adds a hue swing that peaks
// half-way across, so a crossing reads as a colour bloom rather than a fade.
import * as THREE from 'three';

const COLOR = new Set(['zenith', 'mid', 'horizon', 'below', 'sunColor', 'a', 'b', 'c', 'lit', 'dark', 'color', 'color2', 'sky', 'ground',
  'deep', 'shallow', 'foam', 'sunGlow']);
const PICK = new Set(['shape', 'mode', 'additive', 'lanes', 'ring', 'box', 'y']);
// what a missing number means (so a block one map lacks fades from its neutral value)
const NEUTRAL = { stars: 0, amount: 0, bio: 0, magma: 0, caustics: 0, rings: 0, lanes: 0, iridescence: 0, salt: 0, cloud: 0, dapple: 0,
  mirror: 0, clarity: 0, gain: 0, rise: 0, height: 0, exposure: 1, waveHeight: 1, foamAmount: 1, chop: 0.3, reflectivity: 1, fresnelPower: 5,
  r0: 0.02, specPower: 400, sunSize: 0.6, glow: 0.3, glowPower: 64, halo: 0.05, density: 0.0006, intensity: 1, brightness: 1 };
const FADE = new Set(['amount', 'bio', 'magma', 'caustics', 'rings', 'lanes', 'gain', 'strength']);
const lerp = (a, b, t) => a + (b - a) * t;

// a block that only one side has: the other side's copy with its strengths at zero
function faded(o) {
  const r = {}; for (const k of Object.keys(o)) r[k] = FADE.has(k) ? 0 : o[k]; return r;
}

function mixVal(key, a, b, t) {
  if (a == null && b == null) return null;   // neither side sets it (ultra blocks use null for 'leave it')
  if (a === undefined || a === null) a = b && typeof b === 'object' && !Array.isArray(b) ? faded(b) : (key in NEUTRAL ? NEUTRAL[key] : b);
  if (b === undefined || b === null) b = a && typeof a === 'object' && !Array.isArray(a) ? faded(a) : (key in NEUTRAL ? NEUTRAL[key] : a);
  if (PICK.has(key)) return t < 0.5 ? a : b;
  if (a === false && b === false) return false;
  if (a === false) a = faded(b); if (b === false) b = faded(a);
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => lerp(v, b[i] ?? v, t));
  if (COLOR.has(key) && !(typeof a === 'object' && !a.isColor)) return new THREE.Color(a).lerp(new THREE.Color(b), t);
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, t);
  if (typeof a === 'object' && typeof b === 'object' && !a.isColor) return mixObj(a, b, t);
  return t < 0.5 ? a : b;
}

export function mixObj(A = {}, B = {}, t = 0) {
  const out = {};
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (typeof A[k] === 'function' || typeof B[k] === 'function') continue;
    out[k] = mixVal(k, A[k], B[k], t);
  }
  return out;
}

// atmosphere with a hue swing (turns of the colour wheel at the middle of the crossing) on the sky and the fog
export function mixAtmosphere(A, B, t, swing = 0.045) {
  const o = mixObj(A, B, t), s = Math.sin(Math.PI * t), dh = swing * s, ds = 0.1 * s;
  if (dh && o.sky) for (const k of ['zenith', 'mid', 'horizon']) if (o.sky[k] && o.sky[k].isColor) o.sky[k].offsetHSL(dh, ds, 0);
  if (dh && o.fog && o.fog.color && o.fog.color.isColor) o.fog.color.offsetHSL(dh * 0.6, ds * 0.5, 0);
  if (o.shafts && !(o.shafts.gain > 0.02)) o.shafts = false;
  return o;
}
