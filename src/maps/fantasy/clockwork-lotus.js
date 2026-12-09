// clockwork-lotus.js — Map 9: The Clockwork Lotus Sanctuary. Surreal Zen calm: warm gold mist, a rose-quartz sky and
// still jade water. A colossal golden astrolabe turns slowly in the sky over the centre, and the water pulses with
// rings that spread out from under it. Three height layers:
//   near (30-150 m): glowing lotus blossoms 14-34 m tall on giant pads, weathered stone torii to sail through,
//                    floating lanterns and lily pads, koi of light swimming under the boat;
//   mid (150-600 m): a ring of great torii 80-110 m round the sanctuary, floating stone obelisks with gold bands,
//                    and the astrolabe itself, 140-260 m up;
//   far (600 m+):    misty karst peaks all round, rose-gold in the haze.
import * as THREE from 'three';
import { TAU, rng, wrapD, organicTube, rockGeometry, jaggedColumn, facetedPrism, bevelBox, setInst, ridgeRing, butteGeometry, M4, mergeFree, scatter } from './core.js';

const T = 2400;
const K1 = TAU / T;
const CENTRE = { x: 0, z: 0 };
const SPAWN = { x: -700, z: 320 };   // out past the great torii, west of the centre: the default starboard reach (bow toward +x) frames the astrolabe dead ahead
const ASTRO_Y = 240, ASTRO_S = 1.3;   // the astrolabe's centre and scale: high in the sky over the centre, big enough to dominate it from the start line
const RING_WL = 46;   // metres between the pulse rings on the water (and in the wind)
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(9091), place = scatter(L, T);
const GREAT = [];   // the ring of great torii, facing the centre
for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU + 0.2; GREAT.push({ x: Math.cos(a) * 620, z: Math.sin(a) * 620, ry: -a, h: 84 + 22 * ((k * 5) % 3) / 2, span: 70 }); }
const greatFeet = (g) => [-1, 1].map((sd) => ({ x: g.x + Math.cos(g.ry + Math.PI / 2) * sd * g.span / 2, z: g.z - Math.sin(g.ry + Math.PI / 2) * sd * g.span / 2 }));
const LOTUS = [], TORII = [], OBELISKS = [];
const clear = (x, z, pad) => dist(x, z, CENTRE.x, CENTRE.z) > 150 + pad && dist(x, z, SPAWN.x, SPAWN.z) > 90 + pad
  && GREAT.every((g) => dist(x, z, g.x, g.z) > g.span * 0.7 + pad);
place(LOTUS, 34, 150, (x, z) => clear(x, z, 30), (x, z) => ({ x, z, h: L.range(14, 34), pad: 0, seed: 1 + Math.floor(L() * 1e4), ry: L() * TAU, hue: Math.floor(L() * 3) }));
for (const o of LOTUS) o.pad = o.h * L.range(1.1, 1.5);
place(TORII, 18, 260, (x, z) => clear(x, z, 40) && LOTUS.every((o) => dist(x, z, o.x, o.z) > o.pad + 50),
  (x, z) => ({ x, z, h: L.range(30, 52), span: L.range(26, 40), ry: L() * TAU, lean: L.range(-0.04, 0.04) }));
place(OBELISKS, 26, 220, () => true, (x, z) => ({ x, z, y: L.range(40, 95), h: L.range(24, 48), ph: L() * TAU, ry: L() * TAU }));
const toriiFeet = (o) => [-1, 1].map((sd) => ({ x: o.x + Math.cos(o.ry) * sd * o.span / 2, z: o.z - Math.sin(o.ry) * sd * o.span / 2 }));

// ---- geometry ----
// one lotus petal (length 1): a cupped, tapering blade, base at the origin, pointing up +y before tilt
function petal(segU, segV) {
  const g = new THREE.PlaneGeometry(1, 1, segU, segV), p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const u = p.getX(k), v = p.getY(k) + 0.5, w = 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, v * 0.92 + 0.04)), 0.75) * (1 - 0.35 * v);
    const x = u * 2 * w, cup = 0.55 * (u * 2) * (u * 2) * w, tipCurl = 0.12 * v * v;
    p.setXYZ(k, x, v, cup + tipCurl);
  }
  g.computeVertexNormals(); return g;
}
// a blossom: three whorls of petals round a glowing seed pod (unit height)
function lotusGeometry(seed, hi) {
  const r = rng(seed), parts = [], base = petal(hi ? 6 : 4, hi ? 10 : 6);
  const whorls = [[8, 0.55, 0.95], [10, 0.95, 0.85], [12, 1.35, 0.7]];   // count, tilt from vertical, length
  whorls.forEach(([n, tilt, len], w) => {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + w * 0.31 + r.range(-0.06, 0.06), g = base.clone();
      g.scale(len, len, len); g.applyMatrix4(M4(0, 0.05 + 0.02 * w, 0, -(tilt + r.range(-0.08, 0.08)), 0, 0)); g.applyMatrix4(M4(0, 0, 0, 0, -a + Math.PI / 2, 0));
      g.translate(Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08); parts.push(g);
    }
  });
  base.dispose();
  return mergeFree(parts);
}
function podGeometry(hi) {
  const prof = [[0, 0.12], [0.16, 0.14], [0.2, 0.3], [0.18, 0.36], [0, 0.37]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(prof, hi ? 24 : 14);
}
// a pad: a shallow disc with an upturned rim and a notch (radius 1)
function padGeometry(n) {
  const s = new THREE.Shape(), notch = 0.22;
  s.moveTo(0, 0);
  for (let i = 0; i <= n; i++) { const a = notch / 2 + (i / n) * (TAU - notch); s.lineTo(Math.cos(a), Math.sin(a)); }
  s.lineTo(0, 0);
  const g = new THREE.ShapeGeometry(s, 1); g.rotateX(-Math.PI / 2);
  // subdivide radially by rebuilding as a ring-strip so the rim can turn up
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k), d = Math.hypot(x, z); p.setY(k, 0.06 * Math.pow(d, 6)); }
  const rim = new THREE.TorusGeometry(1, 0.025, n > 30 ? 4 : 3, n, TAU - notch); rim.rotateX(Math.PI / 2); rim.rotateY(-notch / 2); rim.translate(0, 0.06, 0);
  const out = mergeFree([g, rim]); out.computeVertexNormals(); return out;
}
// a torii: two tapering pillars, a tie beam, and an upswept top beam over a straight one (height 1 ≈ the pillars)
function toriiGeometry({ h, span, hi }) {
  const parts = [], pr = h * 0.045;
  for (const sd of [-1, 1]) {
    const c = new THREE.CylinderGeometry(pr * 0.9, pr * 1.1, h + 8, hi ? 20 : 12, 1); c.translate(sd * span / 2, h / 2 - 4, 0); parts.push(c);
    const foot = new THREE.CylinderGeometry(pr * 1.5, pr * 1.6, 3, hi ? 20 : 12); foot.translate(sd * span / 2, -0.5, 0); parts.push(foot);
  }
  const nuki = bevelBox(span + pr * 5, pr * 1.3, pr * 1.1, pr * 0.2, 2); nuki.translate(0, h * 0.74, 0); parts.push(nuki);
  const shimaki = bevelBox(span + pr * 7, pr * 1.2, pr * 1.6, pr * 0.2, 2); shimaki.translate(0, h * 0.94, 0); parts.push(shimaki);
  // kasagi: an upswept beam (curved box via a tube with a square-ish section)
  const W = span / 2 + pr * 6, pts = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10 * 2 - 1; pts.push(new THREE.Vector3(t * W, h * 0.94 + pr * 1.6 + 0.06 * h * Math.pow(Math.abs(t), 2.4), 0)); }
  const kas = organicTube(pts, { segments: hi ? 40 : 20, radial: 4, radius: (t) => pr * (0.95 + 0.25 * Math.pow(Math.abs(t * 2 - 1), 3)), bulge: 0, seed: 3 });
  parts.push(kas);
  const tab = bevelBox(pr * 1.3, h * 0.17, pr * 0.9, pr * 0.15, 1); tab.translate(0, h * 0.77, 0); parts.push(tab);
  return mergeFree(parts);
}
// the astrolabe: nested graduated rings, a meridian band and a core, as separate parts so they can turn
function astrolabeParts(hi) {
  const ring = (R, tube, ticks) => {
    const parts = [new THREE.TorusGeometry(R, tube, hi ? 16 : 10, hi ? 220 : 120)];
    const tk = bevelBox(tube * 0.8, tube * 3.2, tube * 0.8, tube * 0.15, 1);
    for (let i = 0; i < ticks; i++) { const a = (i / ticks) * TAU, t = tk.clone(); t.translate(0, -tube * 1.6, 0); t.rotateZ(-Math.PI / 2 + a); t.translate(Math.cos(a) * (R + tube * 1.6), Math.sin(a) * (R + tube * 1.6), 0); parts.push(t); }
    tk.dispose();
    const band = new THREE.TorusGeometry(R - tube * 2.2, tube * 0.35, 8, hi ? 160 : 90); parts.push(band);
    return mergeFree(parts);
  };
  return [ring(130, 3.2, 72), ring(104, 2.6, 60), ring(80, 2.2, 48), ring(56, 1.8, 36)];
}
// a koi of light (length 1, nose +x)
function koiGeometry(hi) {
  const prof = []; for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push(new THREE.Vector2(0.11 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.8) * (1 - 0.5 * t), t * 0.8 - 0.4)); }
  const body = new THREE.LatheGeometry(prof, hi ? 12 : 8); body.rotateZ(-Math.PI / 2); body.scale(1, 0.75, 1);
  const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(-0.15, 0.12, -0.3, 0.18); s.quadraticCurveTo(-0.22, 0, -0.3, -0.18); s.quadraticCurveTo(-0.15, -0.12, 0, 0);
  const tail = new THREE.ShapeGeometry(s, 6); tail.translate(-0.38, 0, 0);
  return mergeFree([body, tail]);
}
// a paper lantern on the water
function lanternGeometry(hi) {
  const prof = [[0, 0], [0.18, 0.02], [0.28, 0.2], [0.3, 0.4], [0.26, 0.58], [0.14, 0.66], [0, 0.66]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(prof, hi ? 10 : 6);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'clockwork-lotus',
  name: 'The Clockwork Lotus Sanctuary',
  tagline: 'Circle a sanctuary of glowing lotus and stone torii under a turning golden astrolabe, reading the pulses of wind it sends across the jade water.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x3a3a7e, mid: 0xc08aa8, horizon: 0xffc898, below: 0xc8a08a, sunColor: 0xffe2b0, sunSize: 2.2, glow: 0.6, glowPower: 8, halo: 0.35, stars: 0.15,
      clouds: { lit: 0xffd8c0, dark: 0xb07a9a, amount: 0.35, scale: 0.8, speed: 0.005, top: 0.3 } },
    fog: { color: 0xc8a090, density: 0.00034, height: 55, sunGlow: 0xffc080 },
    sun: { dir: [-0.5, 0.16, -0.85], color: 0xffd8a8, intensity: 1.05 },
    hemi: { sky: 0xe8b8c8, ground: 0x5a8a6a, intensity: 1.0 },
    exposure: 1.0,
    bloom: { strength: 0.42, threshold: 0.84, radius: 0.6 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0x06322a, shallow: 0x1e9a78, foam: 0xfff4e0,
    reflectivity: 0.5, fresnelPower: 5, r0: 0.02, clarity: 0.3, chop: 0.05, mirror: 0.42, specPower: 1200,
    waveHeight: 0.12, foamAmount: 0.05,
    glow: { a: 0xffc060, b: 0x6affc0, rings: 0.9 },
    ring: { x: CENTRE.x, z: CENTRE.z, wavelength: RING_WL, speed: 1.6 },
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x3d2638, fogMid: 0xc98878, fogHorizon: 0xfae3c6, fogStart: 25, fogEnd: 4500, fogHeightFalloff: 0.02, rim: 0.3, exposure: 1.06, key: 0xffe2b0,   // heavy golden height fog
    water: { shallow: 0x6ad8a8, mid: 0x1e9a78, deep: 0x06322a, bands: [1.2, 6], foamWidth: 1.1, ripple: 0.8 },
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.75, bloom: { strength: 0.45, radius: 0.65 },
    fog: { density: 0.0016, falloff: 0.03, sunPower: 5 },   // warm golden mist hugging the water round the torii
    shafts: { color: 0xffd890, gain: 0.5 },
    water: { micro: 0.5, distortion: 0.04, absorb: [0.4, 0.1, 0.14], foamWidth: 1.1, foam: 0.6 },
    particles: 1.6, bounce: 0x6a5a2a,
  },
  particles: { count: 700, color: 0xffb0c8, color2: 0xffe0a0, size: 0.22, shape: 'petal', box: [100, 18, 100], y: [0.3, 18], rise: 0.02, brightness: 1.0 },
  trail: { mode: 'foam', width: 1.0, life: 18, brightness: 0.8 },

  // pulses of wind spread outward from under the astrolabe: the breeze swings toward the outward direction as each
  // ring passes, then back; torii and blossoms make small lees
  windField(x, z, t) {
    const dx = wrapD(x - CENTRE.x, T), dz = wrapD(z - CENTRE.z, T), rd = Math.hypot(dx, dz), out = Math.atan2(dz, dx);
    const edge = Math.max(Math.abs(dx), Math.abs(dz)), fade = edge < 900 ? 1 : edge > 1150 ? 0 : 1 - (edge - 900) / 250;   // calm at the tile seam
    const pulse = Math.pow(0.5 + 0.5 * Math.sin(rd / RING_WL * TAU - t * 1.6 * 0.35), 3) * Math.exp(-rd / 900) * fade;
    const base = -Math.PI / 2 + 0.18 * Math.sin(K1 * x + 0.008 * t) + 0.1 * Math.sin(K1 * 2 * z);
    const d = base + Math.atan2(Math.sin(out - base), Math.cos(out - base)) * 0.55 * pulse;
    let lee = 0; for (const o of LOTUS) { const q = dist(x, z, o.x, o.z) - o.pad; if (q < 50) lee = Math.max(lee, 1 - Math.max(0, q) / 50); }
    return { speed: 0.85 + 0.35 * pulse - 0.2 * lee, direction: d, turbulence: 0.03 + 0.1 * pulse + 0.06 * lee, updraft: 0, drag: 0 };
  },

  // blossom pads, torii and great-torii pillars are solid; the astrolabe and obelisks float overhead
  distanceToShore(x, z) {
    let d = Infinity;
    for (const o of LOTUS) d = Math.min(d, dist(x, z, o.x, o.z) - o.pad * 0.95);
    for (const o of TORII) for (const f of toriiFeet(o)) d = Math.min(d, dist(x, z, f.x, f.z) - o.h * 0.07 - 1);
    for (const g of GREAT) for (const f of greatFeet(g)) d = Math.min(d, dist(x, z, f.x, f.z) - g.h * 0.07 - 1);
    return d;
  },

  buildScene(group, kit) {
    const r = rng(33), hi = kit.hi;
    const petalMat = kit.fx({ name: 'lotus.petals', features: ['CORAL'], color: 0xffd8e8, color2: 0xff7ab8, emissive: 0xffc070, emissive2: 0xff5aa8, params: [1, 1, 0.05, 1.1], rim: 0xffe8f0, rimPow: 2.2, spec: 0.4, side: THREE.DoubleSide });
    const podMat = kit.fx({ name: 'lotus.pod', features: ['GLOW', 'PULSE'], color: 0xffd070, emissive: 0xffb040, params2: [0, 1, 0.9, 0] });
    const padMat = kit.fx({ name: 'lotus.pad', features: ['GRAD', 'DETAIL'], color: 0x1a5a3a, color2: 0x6ab86a, params: [1, 1, 0, 0.06], detail: [3, 0.04, 0.4, 0.55], rim: 0xc8e8a0, rimPow: 3, spec: 0.35, side: THREE.DoubleSide });
    const stoneMat = kit.fx({ name: 'lotus.torii', ultra: { rough: [0.72, 0.88], roughMix: 1 }, features: ['GRAD', 'DETAIL', 'WET'], color: 0x6a2a22, color2: 0xb04a32, params: [1, 1, 0, 40], params2: [0, 1, 1.2, 0], detail: [0.5, 0.08, 0.1, 0.88], rim: 0xffb090, rimPow: 3, spec: 0.1 });
    const greatMat = kit.fx({ name: 'lotus.great', ultra: { rough: [0.78, 0.92], roughMix: 1 }, features: ['GRAD', 'DETAIL', 'WET'], color: 0x5a3a36, color2: 0xa87a62, params: [1, 1, 0, 110], params2: [0, 1, 1.5, 0], detail: [0.25, 0.15, 0.1, 0.88], rim: 0xffc8a0, rimPow: 3, spec: 0.1 });
    const goldMat = kit.fx({ name: 'lotus.gold', ultra: { rough: [0.12, 0.35], roughMix: 1 }, features: ['METAL', 'DETAIL'], color: 0xd8a040, detail: [0.6, 0.004, 0.4, 0.25], rim: 0xffe0a0, rimPow: 3, spec: 0.9 });
    const glyphMat = kit.fx({ name: 'lotus.glyph', features: ['GLOW', 'PULSE'], color: 0x2a1a08, emissive: 0xffc860, params2: [0, 1, 0.5, 0.02] });
    const obelMat = kit.fx({ name: 'lotus.obelisk', ultra: { rough: [0.8, 0.92], roughMix: 1 }, features: ['GRAD', 'DETAIL'], color: 0x4a4250, color2: 0x8a7a80, params: [1, 1, 0, 48], detail: [0.4, 0.06, 0.1, 0.88], rim: 0xffc8b0, rimPow: 3, spec: 0.1 });
    const beamMat = kit.fx({ name: 'lotus.beam', features: ['BEAM'], color: 0xffd890, params: [0.5, 0, 0, 150], alpha: 0.5, additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const koiMat = kit.fx({ name: 'lotus.koi', features: ['GLOW'], color: 0xffffff, emissive: 0x3a1a00, alpha: 0.7, additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const lanternMat = kit.fx({ name: 'lotus.lantern', features: ['GLOW', 'PULSE'], color: 0xffa860, emissive: 0xff8a30, params2: [0, 1, 1.2, 0] });
    const farMat = kit.fx({ name: 'lotus.far', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x4a4a6a, color2: 0xc8a0a8, params: [1, 1, -10, 320], detail: [0.03, 1.5, 0.1, 0.93], rim: 0xffc8a8, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });

    // blossoms on their pads (3 blossom variants, instanced; each pad scaled to its blossom)
    const lot = [0, 1, 2].map((v) => lotusGeometry(70 + v * 11, hi));
    const padG = padGeometry(hi ? 64 : 36);
    const blossoms = lot.map((g, v) => kit.instanced(g, petalMat, Math.max(1, LOTUS.filter((o) => o.hue === v).length), `lotus.blossom.${v}`));
    const pods = kit.instanced(podGeometry(hi), podMat, LOTUS.length, 'lotus.pod');
    const bigPads = kit.instanced(padG, padMat, LOTUS.length, 'lotus.pad.big');
    const pcols = [0xffffff, 0xffd0e8, 0xfff0d0].map((c) => new THREE.Color(c)), vi = [0, 0, 0];
    LOTUS.forEach((o, i) => {
      const k = vi[o.hue]++;
      setInst(blossoms[o.hue], k, o.x, 0.4, o.z, o.ry, o.h); blossoms[o.hue].setColorAt(k, pcols[o.hue]);
      setInst(pods, i, o.x, 0.4, o.z, o.ry, o.h);
      setInst(bigPads, i, o.x, 0.15, o.z, o.ry, o.pad);
    });
    group.add(...blossoms, pods, bigPads);
    // lily pads and lanterns drifting in the open water
    const PADS = [];
    for (let t = 0; PADS.length < kit.n(900) && t < 30000; t++) {
      const x = r.range(-T / 2, T / 2), z = r.range(-T / 2, T / 2);
      if (LOTUS.some((o) => dist(x, z, o.x, o.z) < o.pad + 4) || dist(x, z, SPAWN.x, SPAWN.z) < 20) continue;
      PADS.push({ x, z, s: r.range(1.2, 4.5) });
    }
    const pads = kit.instanced(padGeometry(hi ? 20 : 14), padMat, PADS.length, 'lotus.pads');
    PADS.forEach((o, i) => setInst(pads, i, o.x, 0.05, o.z, r() * TAU, o.s));
    const LN = kit.n(260), lanterns = kit.instanced(lanternGeometry(hi), lanternMat, LN, 'lotus.lanterns');
    const LAN = [];
    for (let i = 0; i < LN; i++) LAN.push({ x: r.range(-T / 2, T / 2), z: r.range(-T / 2, T / 2), s: r.range(0.9, 1.6), ph: r() * TAU });
    group.add(pads, lanterns);
    function placeLanterns(t) {
      LAN.forEach((o, i) => setInst(lanterns, i, o.x + 3 * Math.sin(t * 0.03 + o.ph), 0.1 + 0.08 * Math.sin(t * 0.9 + o.ph), o.z + 3 * Math.cos(t * 0.025 + o.ph), o.ph, o.s));
      lanterns.instanceMatrix.needsUpdate = true;
    }

    // torii in the water, and the ring of great torii round the sanctuary
    for (const o of TORII) { const m = kit.mesh(toriiGeometry({ h: o.h, span: o.span, hi }), stoneMat, 'lotus.torii'); m.position.set(o.x, 0, o.z); m.rotation.set(o.lean, o.ry, 0); group.add(m); }
    for (const g of GREAT) { const m = kit.mesh(toriiGeometry({ h: g.h, span: g.span, hi }), greatMat, 'lotus.great'); m.position.set(g.x, 0, g.z); m.rotation.y = g.ry + Math.PI / 2; group.add(m); }

    // floating obelisks with gold bands (instanced; they bob and turn slowly)
    const obG = facetedPrism({ height: 1, radius: 0.12, sides: 4, chamfer: 0.2, tip: 0.1 });
    obG.translate(0, -0.5, 0);
    const bandG = new THREE.CylinderGeometry(0.135, 0.135, 0.035, 4, 1); bandG.rotateY(Math.PI / 4);
    const bands = mergeFree([0.1, 0.3, -0.25].map((y) => bandG.clone().translate(0, y, 0))); bandG.dispose();
    const obel = kit.instanced(obG, obelMat, OBELISKS.length, 'lotus.obelisks'), obBands = kit.instanced(bands, goldMat, OBELISKS.length, 'lotus.obelisks.bands');
    group.add(obel, obBands);
    function placeObelisks(t) {
      OBELISKS.forEach((o, i) => { const y = o.y + 4 * Math.sin(t * 0.15 + o.ph), ry = o.ry + t * 0.02; setInst(obel, i, o.x, y, o.z, ry, o.h, 0, 0.05 * Math.sin(t * 0.1 + o.ph)); setInst(obBands, i, o.x, y, o.z, ry, o.h, 0, 0.05 * Math.sin(t * 0.1 + o.ph)); });
      obel.instanceMatrix.needsUpdate = obBands.instanceMatrix.needsUpdate = true;
    }

    // the astrolabe over the centre: rings turning on different axes, a glowing core and a shaft of light to the water
    const astro = new THREE.Group(); astro.name = 'lotus.astrolabe'; astro.position.set(CENTRE.x, 0, CENTRE.z);
    const rings = astrolabeParts(hi).map((g, k) => { const m = kit.mesh(g, goldMat, `lotus.astrolabe.ring${k}`); m.position.y = ASTRO_Y; m.scale.setScalar(ASTRO_S); astro.add(m); return m; });
    const glyphs = (() => { const parts = []; for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU, b = bevelBox(5, 9, 0.6, 0.4, 1); b.translate(0, -4.5, 0); b.rotateZ(-Math.PI / 2 + a); b.translate(Math.cos(a) * 118, Math.sin(a) * 118, 0); parts.push(b); } return mergeFree(parts); })();
    const gm = kit.mesh(glyphs, glyphMat, 'lotus.astrolabe.glyphs'); rings[0].add(gm);
    const core = kit.mesh(new THREE.IcosahedronGeometry(14, hi ? 4 : 2), podMat, 'lotus.astrolabe.core'); core.position.y = ASTRO_Y; core.scale.setScalar(ASTRO_S); astro.add(core);
    const shaft = kit.mesh(new THREE.CylinderGeometry(10, 26, ASTRO_Y - 14, hi ? 32 : 18, 1, true).translate(0, (ASTRO_Y - 14) / 2, 0), beamMat, 'lotus.astrolabe.beam'); shaft.rotation.z = Math.PI; shaft.position.y = ASTRO_Y - 14; astro.add(shaft);
    const plinth = kit.mesh(mergeFree([rockGeometry({ radius: 26, detail: hi ? 4 : 3, rough: 0.2, seed: 9, squashY: 0.35, flatBottom: true }), new THREE.CylinderGeometry(18, 22, 3, hi ? 48 : 24).translate(0, 7, 0)]), greatMat, 'lotus.plinth');
    plinth.position.y = -2; astro.add(plinth);
    group.add(astro);

    // koi of light circling round and under the boat
    const KN = kit.n(40), koi = kit.instanced(koiGeometry(hi), koiMat, KN, 'lotus.koi');
    const KO = [];
    for (let i = 0; i < KN; i++) { KO.push({ R: r.range(6, 34), w: r.range(0.08, 0.2) * (r() < 0.5 ? -1 : 1), ph: r() * TAU, y: r.range(-2.2, -0.6), s: r.range(1.6, 3.4), wob: r() * TAU });
      koi.setColorAt(i, new THREE.Color([0xffa040, 0xfff0d8, 0xff6a50, 0xffd070][i % 4])); }
    group.add(koi);
    const bt = { x: SPAWN.x, z: SPAWN.z };
    function placeKoi(t) {
      KO.forEach((k, i) => {
        const a = t * k.w + k.ph, R = k.R * (1 + 0.2 * Math.sin(t * 0.3 + k.wob));
        const sg = Math.sign(k.w), x = bt.x + Math.cos(a) * R, z = bt.z + Math.sin(a) * R, head = Math.atan2(-Math.cos(a) * sg, -Math.sin(a) * sg);
        setInst(koi, i, x, k.y + 0.2 * Math.sin(t + k.wob), z, head + 0.25 * Math.sin(t * 4 + k.wob), k.s);
      });
      koi.instanceMatrix.needsUpdate = true;
    }

    // far: misty karst peaks all round
    const horizon = new THREE.Group(); horizon.name = 'lotus.horizon'; horizon.userData.noWrap = true;
    const far = kit.mesh(ridgeRing({ R: 1650, hMin: 50, hMax: 150, seed: 41, rows: 3, profile: 'smooth', spires: (q) => {
      const out = [];
      for (let i = 0; i < 34; i++) {   // rounded karst towers rising out of the haze, in loose groups
        const a = (Math.floor(i / 3) / 12) * TAU + q.range(-0.12, 0.12), hh = q.range(160, 380);
        const c = butteGeometry({ height: hh, radius: hh * q.range(0.16, 0.26), seed: 60 + i, cap: 'round', sides: 18 });
        const d = 1900 * q.range(0.95, 1.12); c.applyMatrix4(M4(Math.cos(a) * d, -20, Math.sin(a) * d, 0, q() * TAU, 0)); out.push(c);
      }
      return out;
    } }), farMat, 'lotus.far'); far.frustumCulled = false;
    horizon.add(far);
    group.add(horizon);

    placeLanterns(0); placeObelisks(0); placeKoi(0);
    return {
      update(dt, time, boat) {
        if (boat) { horizon.position.set(boat.x, 0, boat.z); bt.x = boat.x; bt.z = boat.z; }
        rings[0].rotation.set(0.35, time * 0.03, 0); rings[1].rotation.set(time * 0.05, 0.6, 0.2);
        rings[2].rotation.set(1.2, -time * 0.07, time * 0.02); rings[3].rotation.set(time * 0.09, 1.0, -time * 0.04);
        core.rotation.y = time * 0.2;
        placeLanterns(time); placeObelisks(time); placeKoi(time);
      },
      dispose() {},
    };
  },
};
