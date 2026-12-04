// sunken-megacity.js — Map 2: The Sunken Megacity. A drowned city at golden hour: you sail its avenues as canals,
// between weathered towers lit window by window, under a broken aqueduct-highway pouring waterfalls into the streets.
// Three height layers:
//   near (30-150 m): low-rise ruins (8-34 m) with moss and hanging vines, the elevated aqueduct (deck at 24 m on pier
//                    pairs, sail under it), broken spans with waterfalls and fallen slabs, toppled towers leaning across
//                    avenues (sail under the lean);
//   mid (150-600 m): downtown clusters of glass and concrete towers 60-125 m, some tilting, some with broken crowns of
//                    bare floor slabs, columns and rebar;
//   far (600 m+):    a skyline of tower silhouettes all round the horizon, windows coming on (rides with you).
// The streets lie under clear green water with caustic light; the wind swings through the avenues and gusts downtown.
import * as THREE from 'three';
import { TAU, rng, wrapD, setInst, facetedPrism, bevelBox, ridgeRing, M4, mergeFree } from './core.js';

const B = 180;              // block pitch: avenues 60 m wide run along every x = k·B and z = k·B
const AV = 30;              // half-width of an avenue
const T = B * 16;           // 2880
const K1 = TAU / T;
const SPAWN = { x: 0, z: B * 0.5 };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));
const NB = T / B;
const bIndex = (v) => ((Math.floor((v + T / 2) / B) % NB) + NB) % NB;          // block index along an axis
const bCentre = (i) => -T / 2 + (i + 0.5) * B;

// ---- layout ----
const L = rng(2207);
// downtown sites: tall towers fall off with distance from each
const SITES = [];
for (let t = 0; SITES.length < 7 && t < 4000; t++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2);
  if (dist(x, z, SPAWN.x, SPAWN.z) < 420) continue;
  if (SITES.every((s) => dist(x, z, s.x, s.z) > 760)) SITES.push({ x, z, R: L.range(240, 320) });
}
const downtown = (x, z) => SITES.reduce((m, s) => Math.max(m, 1 - dist(x, z, s.x, s.z) / s.R), 0);
// the aqueduct-highway: one along an x-avenue (runs in z), one along a z-avenue (runs in x); breaks with waterfalls
const VIADUCTS = [
  { axis: 'z', at: -3 * B, breaks: [-5 * B + 90, 90, 4 * B + 90] },          // breaks sit on a pier mid-block
  { axis: 'x', at: 3 * B, breaks: [-3 * B + 90, 2 * B + 90, 6 * B + 90] },
];
const SPAN = 60, DECK = 24;   // bays are centred on multiples of SPAN, so the piers (at bay ends) flank each crossing
const onViaduct = (v, x, z) => Math.abs(wrapD((v.axis === 'z' ? x : z) - v.at, T)) < AV;
// blocks
const BLOCKS = [];   // { i, j, cx, cz, b: [{ x, z, hw, hd, h, kind, broken, tilt: [rx, rz], seed }] }
const LN = rng(5150);
for (let i = 0; i < NB; i++) for (let j = 0; j < NB; j++) {
  const cx = bCentre(i), cz = bCentre(j), d = downtown(cx, cz), b = [];
  if (dist(cx, cz, SPAWN.x, SPAWN.z) < B * 0.9) {   // beside the start: low broken ruins either side of the avenue
    for (const [ox, oz] of [[-27, -27], [27, -27], [-27, 27], [27, 27]]) {
      if (LN() < 0.2) continue;
      b.push({ x: cx + ox, z: cz + oz, hw: LN.range(10, 17), hd: LN.range(10, 17), h: LN.range(9, 24), kind: LN() < 0.6 ? 'brick' : 'concrete', broken: LN() < 0.65, tilt: LN() < 0.3 ? [LN.range(-0.05, 0.05), LN.range(-0.05, 0.05)] : [0, 0], seed: 1 + Math.floor(LN() * 1e6) });
    }
    BLOCKS.push({ i, j, cx, cz, b }); continue;
  }
  if (d > 0) {
    const big = L() < 0.45 + 0.4 * d;
    const lots = big ? [[0, 0]] : [[-27, -27], [27, -27], [-27, 27], [27, 27]].filter(() => L() < 0.7);
    for (const [ox, oz] of lots) {
      const hw = big ? L.range(18, 30) : L.range(11, 21), hd = big ? L.range(18, 30) : L.range(11, 21);
      const h = Math.min(128, (40 + 85 * Math.pow(d, 0.8)) * L.range(0.65, 1.05) + L.range(0, 15));
      b.push({ x: cx + ox, z: cz + oz, hw, hd, h, kind: L() < 0.55 ? 'glass' : 'concrete', broken: h > 45 && L() < 0.33, tilt: L() < 0.3 ? [L.range(-0.07, 0.07), L.range(-0.07, 0.07)] : [0, 0], seed: 1 + Math.floor(L() * 1e6) });
    }
  } else if (L() < 0.58) {
    for (const [ox, oz] of [[-27, -27], [27, -27], [-27, 27], [27, 27]]) {
      if (L() < 0.4) continue;
      const hw = L.range(10, 22), hd = L.range(10, 22);
      b.push({ x: cx + ox + L.range(-4, 4), z: cz + oz + L.range(-4, 4), hw, hd, h: L.range(8, 34), kind: L() < 0.6 ? 'brick' : 'concrete', broken: L() < 0.4, tilt: L() < 0.2 ? [L.range(-0.05, 0.05), L.range(-0.05, 0.05)] : [0, 0], seed: 1 + Math.floor(L() * 1e6) });
    }
  }
  BLOCKS.push({ i, j, cx, cz, b });
}
// downtown towers stand straight and slim (crisp skyscraper silhouettes); only low-rise ruins settle into the mud
for (const blk of BLOCKS) for (const b of blk.b) {
  if (b.h > 55) { b.hw *= 0.74; b.hd *= 0.74; b.h = Math.min(175, b.h * 1.35); b.tilt = [0, 0]; b.broken = b.broken && b.seed % 3 === 0; }
  else if (b.h > 40) b.tilt = [0, 0];
}
const blockAt = (i, j) => BLOCKS[(((i % NB) + NB) % NB) * NB + (((j % NB) + NB) % NB)];
// toppled towers leaning across an avenue: the foot in one block, the top resting on a building across the street
const TOPPLED = [];
for (let t = 0; TOPPLED.length < 6 && t < 400; t++) {
  const i = Math.floor(L() * NB), j = Math.floor(L() * NB), blk = blockAt(i, j);
  if (!blk.b.length || downtown(blk.cx, blk.cz) > 0.15 || dist(blk.cx, blk.cz, SPAWN.x, SPAWN.z) < 400) continue;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]], [dx, dz] = dirs[Math.floor(L() * 4)];
  const across = blockAt(i + dx, j + dz); if (!across.b.length) continue;
  if (VIADUCTS.some((v) => onViaduct(v, blk.cx + dx * B / 2, blk.cz + dz * B / 2))) continue;
  if (TOPPLED.some((o) => dist(o.x, o.z, blk.cx, blk.cz) < 500)) continue;
  const len = L.range(115, 135), lean = L.range(0.98, 1.1);   // radians from vertical
  TOPPLED.push({ x: blk.cx + dx * 48, z: blk.cz + dz * 48, dx, dz, len, lean, w: L.range(15, 19), seed: 1 + Math.floor(L() * 1e6) });
  blk.b.push({ x: blk.cx + dx * 42, z: blk.cz + dz * 42, hw: 12, hd: 12, h: 6, kind: 'concrete', broken: true, tilt: [0, 0], seed: 3, stump: true });
  const rest = len * Math.cos(lean) - 3, tx = blk.cx + dx * (48 + len * Math.sin(lean)), tz = blk.cz + dz * (48 + len * Math.sin(lean));   // a building to rest on
  across.b.push({ x: tx, z: tz, hw: 16, hd: 16, h: rest, kind: 'brick', broken: false, tilt: [0, 0], seed: 1 + Math.floor(L() * 1e6) });
}
// broken highway overpasses crossing the start avenue (x = 0): concrete arch ribs under the deck, piers at the kerbs
// (and one broken span over the next avenue ahead of the start, its arch framing the view as you set off)
const OVERPASSES = [{ x: 0, z: B * 1.5, ry: 0, broken: false }, { x: 0, z: -B * 1.5, ry: 0, broken: true }, { x: B, z: SPAWN.z, ry: Math.PI / 2, broken: true, seed: 53 }];
const OP_DECK = 17, OP_PIER = 33;
// leaning radio masts standing in the flooded blocks, a red beacon blinking on top; the first few near the start
const RADIO = [], RADIO_H = 70;
{ const LR = rng(4417);
  const freeAt = (x, z, pad) => {
    if (Math.abs(wrapD(x, B)) < AV + pad || Math.abs(wrapD(z, B)) < AV + pad) return false;   // not on an avenue
    if (VIADUCTS.some((v) => Math.abs(wrapD((v.axis === 'z' ? x : z) - v.at, T)) < AV + pad)) return false;
    const blk = blockAt(bIndex(x), bIndex(z));
    return blk.b.every((b) => Math.abs(wrapD(x - b.x, T)) > b.hw + pad || Math.abs(wrapD(z - b.z, T)) > b.hd + pad);
  };
  for (let t = 0; RADIO.length < 9 && t < 6000; t++) {
    const near = RADIO.length < 3, a = LR() * TAU, rr = near ? LR.range(130, 330) : LR.range(350, T / 2);
    const x = SPAWN.x + Math.cos(a) * rr, z = SPAWN.z + Math.sin(a) * rr;
    if (!freeAt(x, z, 7) || RADIO.some((o) => dist(o.x, o.z, x, z) < (near ? 150 : 420))) continue;
    if (OVERPASSES.some((o) => dist(x, z, o.x, o.z) < 62)) continue;
    const la = LR() * TAU, lean = LR.range(0.07, 0.2);
    RADIO.push({ x, z, h: LR.range(55, 92), ry: LR() * TAU, rx: Math.cos(la) * lean, rz: Math.sin(la) * lean });
  }
}
// holographic buoys marking two racing avenues (x = 0 and z = 0), a pair every 90 m, cyan to port and magenta to starboard
const BUOYS = [];
for (let k = 0; k < T / 90; k++) {
  const along = -T / 2 + 45 + k * 90;
  for (const s of [-1, 1]) {
    if (Math.abs(wrapD(along, T)) > AV + 12) BUOYS.push({ x: s * 21, z: along, c: s });     // avenue x = 0 (runs in z)
    if (Math.abs(wrapD(along, T)) > AV + 12) BUOYS.push({ x: along, z: s * 21, c: -s });    // avenue z = 0 (runs in x)
  }
}
// the small solid things in the water: overpass piers, mast feet, buoy floats
const POSTS = [];
for (const o of OVERPASSES) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
  const lx = sx * OP_PIER, lz = sz * 5.5, c = Math.cos(o.ry), s = Math.sin(o.ry);
  POSTS.push({ x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c, r: 2.6 });
}
for (const o of RADIO) POSTS.push({ x: o.x, z: o.z, r: 5.5 });
for (const o of BUOYS) POSTS.push({ x: o.x, z: o.z, r: 1.5 });
// keep the viaduct piers' avenues clear of buildings that strayed into them (they never do: lots stay in the block)

// ---- geometry ----
// a tower with chamfered corners, set back in tiers; window grid from uv (y in metres, turns round)
function prism(hw, hd, h, y0, topBevel) {
  const g = facetedPrism({ height: h, radius: 1, sides: 4, chamfer: 0.1, tip: 0, topBevel });
  g.rotateY(Math.PI / 4); g.scale(hw * Math.SQRT2, 1, hd * Math.SQRT2); g.translate(0, y0 + 2, 0);
  return g;
}
function buildingGeometry(b, hi) {
  const r = rng(b.seed), parts = [], tiers = b.h > 50 ? 1 + Math.floor(r() * 3) : 1;
  let y = -14, hw = b.hw, hd = b.hd, top = b.broken ? b.h * r.range(0.72, 0.85) : b.h;
  for (let k = 0; k < tiers; k++) {
    const yEnd = k === tiers - 1 ? top : y + (top - y) * r.range(0.45, 0.7);
    parts.push(prism(hw, hd, yEnd - y, y, k === tiers - 1 && !b.broken ? 0.6 : 0.3));
    if (k < tiers - 1) { const ledge = bevelBox(hw * 2.12, 1.1, hd * 2.12, 0.35, 1); ledge.translate(0, yEnd - 0.4, 0); parts.push(ledge); }
    if (b.kind !== 'glass' && b.h > 30) for (let yb = y + r.range(10, 16); yb < yEnd - 4; yb += r.range(12, 18)) {   // cornice bands
      const band = bevelBox(hw * 2.06, 0.7, hd * 2.06, 0.25, 1); band.translate(0, yb, 0); parts.push(band);
    }
    if (b.kind === 'glass' && hi) for (let f = 0; f < 4; f++) {   // vertical mullion fins on the corners
      const sx = f & 1 ? 1 : -1, sz = f & 2 ? 1 : -1, fin = bevelBox(0.8, yEnd - y, 0.8, 0.2, 1);
      fin.translate(sx * hw * 0.93, y + 2, sz * hd * 0.93); parts.push(fin);
    }
    y = yEnd; hw *= r.range(0.7, 0.86); hd *= r.range(0.7, 0.86);
  }
  if (b.broken && !b.stump) {   // a ruined crown: floor slabs stepping back, bare columns, rebar
    const floors = 3 + Math.floor(r() * 3), side = r.sign(), ax = r() < 0.5;
    for (let f = 0; f < floors; f++) {
      const cov = 1 - f / (floors + 0.5) - r.range(0, 0.15), sw = (ax ? hw : hd) * 2 * cov, fy = top + f * 3.8;
      const slab = bevelBox(ax ? sw : hw * 2, 0.6, ax ? hd * 2 : sw, 0.2, 1);
      slab.translate(ax ? side * (hw - sw / 2) : 0, fy, ax ? 0 : side * (hd - sw / 2)); parts.push(slab);
      for (let c = 0; c < 6; c++) {
        if (r() < 0.35) continue;
        const u = (c % 3 - 1) * 0.66, v = c < 3 ? -0.85 : 0.85, cx = ax ? side * (hw - sw / 2) + u * sw / 2 : u * hw, cz = ax ? v * hd : side * (hd - sw / 2) + v * sw / 2 * 0.9;
        const col = bevelBox(0.9, f === floors - 1 ? r.range(1, 3.8) : 3.8, 0.9, 0.15, 1); col.translate(cx, fy + 0.6, cz); parts.push(col);
      }
    }
    for (let k = 0; k < 10; k++) {   // rebar spikes
      const sp = facetedPrism({ height: r.range(1.5, 4), radius: 0.09, sides: 4, chamfer: 0, tip: 0.1 });
      sp.applyMatrix4(M4(r.range(-hw, hw), top + r.range(0, floors * 3.8), r.range(-hd, hd), r.range(-0.5, 0.5), 0, r.range(-0.5, 0.5))); parts.push(sp);
    }
  } else if (!b.stump && b.h > 90) {   // a slim mast on the crown, so the tallest read as skyscrapers against the sky
    const m = facetedPrism({ height: r.range(10, 24), radius: 0.7, sides: 6, chamfer: 0, tip: 0.35 }); m.translate(0, top + 2, 0); parts.push(m);
    const plant = bevelBox(hw * 0.9, 3.5, hd * 0.9, 0.3, 1); plant.translate(0, top + 2, 0); parts.push(plant);
  } else if (!b.stump && b.h < 40 && r() < 0.5) {   // a rooftop tank or plant room
    const tank = r() < 0.5 ? new THREE.CylinderGeometry(2.4, 2.4, 3.5, hi ? 16 : 10).translate(0, 1.75, 0) : bevelBox(r.range(4, 8), 3, r.range(4, 8), 0.3, 1);
    tank.translate(r.range(-hw * 0.5, hw * 0.5), top + 2, r.range(-hd * 0.5, hd * 0.5)); parts.push(tank);
  }
  const g = mergeFree(parts);
  if (b.tilt[0] || b.tilt[1]) g.applyMatrix4(M4(0, 0, 0, b.tilt[0], 0, b.tilt[1]));   // settled into the mud
  return g;
}
// a toppled tower, lying along +x from its foot at the origin (rotated into place by the caller)
function toppledGeometry(o, hi) {
  const r = rng(o.seed), parts = [prism(o.w / 2, o.w / 2, o.len, -2, 0.4)];
  const ring = bevelBox(o.w * 1.08, 1.2, o.w * 1.08, 0.3, 1); ring.translate(0, o.len * 0.62, 0); parts.push(ring);
  for (let k = 0; k < 8; k++) { const sp = facetedPrism({ height: r.range(1.5, 3.5), radius: 0.09, sides: 4, chamfer: 0, tip: 0.1 }); sp.applyMatrix4(M4(r.range(-o.w / 2, o.w / 2), 1, r.range(-o.w / 2, o.w / 2), Math.PI + r.range(-0.4, 0.4), 0, r.range(-0.4, 0.4))); parts.push(sp); }
  const g = mergeFree(parts); g.rotateZ(-o.lean);   // tip over toward +x
  return g;
}
// one viaduct bay (60 m along x, centred): deck with an aqueduct trough on top, parapets, a pier pair with a crossbeam
function bayGeometry(hi, withPier = true) {
  const parts = [], segs = hi ? 2 : 1;
  const deck = bevelBox(SPAN + 0.2, 3.2, 26, 0.5, segs); deck.translate(0, DECK - 3.2, 0); parts.push(deck);
  for (const s of [-1, 1]) {
    const par = bevelBox(SPAN + 0.2, 1.6, 0.8, 0.25, 1); par.translate(0, DECK, s * 12.6); parts.push(par);
    const trough = bevelBox(SPAN + 0.2, 2.4, 1.0, 0.3, 1); trough.translate(0, DECK, s * 4.5); parts.push(trough);
  }
  for (let k = -2; k <= 2; k++) { const rib = bevelBox(1.4, 1.6, 25, 0.3, 1); rib.translate(k * 12, DECK - 4.6, 0); parts.push(rib); }
  if (withPier) {
    for (const s of [-1, 1]) {
      const p = facetedPrism({ height: DECK - 2.5, radius: 2.3, sides: 8, chamfer: 0.25, tip: 0, topBevel: 0.4 });
      p.translate(-SPAN / 2, -6, s * 10); parts.push(p);
      const cap = bevelBox(6, 1.8, 6, 0.4, 1); cap.translate(-SPAN / 2, DECK - 5.2, s * 10); parts.push(cap);
    }
    const beam = bevelBox(4, 2.4, 25, 0.4, 1); beam.translate(-SPAN / 2, DECK - 6.2, 0); parts.push(beam);
  }
  return mergeFree(parts);
}
// a broken deck end: half a bay snapped off ragged, with a fallen slab tipping into the water beyond it
function breakGeometry(hi) {
  const r = rng(91), parts = [];
  const deck = bevelBox(SPAN * 0.45, 3.2, 26, 0.5, hi ? 2 : 1); deck.translate(-SPAN * 0.275, DECK - 3.2, 0); parts.push(deck);
  for (let k = 0; k < 7; k++) { const chunk = bevelBox(r.range(2, 5), 3.2, r.range(2.5, 4.5), 0.3, 1); chunk.applyMatrix4(M4(r.range(-1.5, 1.5), DECK - 3.2 + r.range(-0.8, 0.3), -12 + k * 4, r.range(-0.2, 0.2), r.range(-0.3, 0.3), r.range(-0.4, 0.1))); parts.push(chunk); }
  for (let k = 0; k < 12; k++) { const sp = facetedPrism({ height: r.range(2, 5), radius: 0.1, sides: 4, chamfer: 0, tip: 0.1 }); sp.applyMatrix4(M4(1.5, DECK - 1.6 + r.range(-1, 1), r.range(-12, 12), r.range(-0.4, 0.4), 0, -Math.PI / 2 + r.range(-0.5, 0.3))); parts.push(sp); }
  const slab = bevelBox(SPAN * 0.5, 3.2, 25, 0.5, 1); slab.translate(SPAN * 0.25, -1.6, 0); slab.applyMatrix4(M4(3, DECK - 6, 0, 0.06, 0.08, -0.62)); parts.push(slab);
  for (const s of [-1, 1]) { const p = facetedPrism({ height: DECK - 2.5, radius: 2.3, sides: 8, chamfer: 0.25, tip: 0, topBevel: 0.4 }); p.translate(-SPAN / 2, -6, s * 10); parts.push(p); }
  return mergeFree(parts);
}
// a waterfall: a curved sheet from the spout at y = 0 to y = DECK (BEAM fades it out toward +y); each instance is
// turned upside down (rz = π) so it hangs from the spout and spreads as it falls
function fallGeometry(hi) {
  const g = new THREE.CylinderGeometry(4.2, 3.0, DECK, hi ? 20 : 12, hi ? 10 : 6, true, -Math.PI / 2, Math.PI);
  g.translate(0, DECK / 2, 0);
  return g;
}
// hanging vines: a curtain card hanging down from y = 0 (STRAND: uv.y = 0 at the top)
function vineGeometry(w, h) {
  const g = new THREE.PlaneGeometry(w, h, 1, 6), uv = g.attributes.uv, p = g.attributes.position;
  for (let k = 0; k < uv.count; k++) { uv.setY(k, 1 - uv.getY(k)); p.setZ(k, 0.6 * Math.pow((h / 2 - p.getY(k)) / h, 2)); }
  g.translate(0, -h / 2, 0.15);
  return g;
}
// a rod between two points (lattice members)
const _up = new THREE.Vector3(0, 1, 0);
function rod(a, b, rad, sides) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const g = new THREE.CylinderGeometry(rad, rad, len, sides, 1, true);
  g.translate(0, len / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, d.normalize())); g.translate(a.x, a.y, a.z);
  return g;
}
// a radio mast: three tapering legs with ring and zig-zag braces, a whip antenna and a couple of dishes (RADIO_H tall)
function mastGeometry(hi) {
  const parts = [], n = 12, sides = hi ? 6 : 4, P = (k, l) => {
    const t = k / n, y = -4 + t * (RADIO_H + 4), rr = 5.2 * (1 - t) + 0.9 * t, a = l * TAU / 3;
    return new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr);
  };
  for (let k = 0; k < n; k++) for (let l = 0; l < 3; l++) {
    parts.push(rod(P(k, l), P(k + 1, l), 0.32 * (1 - k / n) + 0.12, sides));
    parts.push(rod(P(k + 1, l), P(k + 1, (l + 1) % 3), 0.1, 4));
    parts.push(rod(P(k, l), P(k + 1, (l + 1) % 3), 0.09, 4));
  }
  parts.push(rod(new THREE.Vector3(0, RADIO_H - 1, 0), new THREE.Vector3(0, RADIO_H + 7, 0), 0.22, sides));
  for (const [y, a] of [[RADIO_H * 0.55, 0.4], [RADIO_H * 0.72, 2.6]]) {
    const dish = new THREE.CylinderGeometry(2.0, 0.3, 0.9, hi ? 14 : 8, 1, true); dish.rotateZ(Math.PI / 2);
    const rr = 5.2 * (1 - y / RADIO_H) + 1.6; dish.translate(rr, y, 0); dish.rotateY(a); parts.push(dish);
  }
  return mergeFree(parts);
}
// a highway overpass across a 60 m avenue (span along x): two arch ribs under the deck, piers at the kerbs; the
// broken one has lost its middle, one end sagging toward the water
function overpassGeometry(hi, broken, seed) {
  const r = rng(seed || (broken ? 31 : 17)), parts = [], segs = hi ? 2 : 1;
  const deckPart = (x0, x1) => {
    const len = x1 - x0, c = (x0 + x1) / 2;
    const d = bevelBox(len, 2.6, 15, 0.4, segs); d.translate(c, OP_DECK - 2.6, 0); parts.push(d);
    for (const sz of [-1, 1]) { const p = bevelBox(len, 1.3, 0.6, 0.2, 1); p.translate(c, OP_DECK, sz * 7.2); parts.push(p); }
  };
  if (!broken) deckPart(-46, 46);
  else {
    deckPart(-46, -9); deckPart(12, 46);
    for (let k = 0; k < 6; k++) { const ch = bevelBox(r.range(2, 4.5), 2.6, r.range(2, 4), 0.3, 1); ch.applyMatrix4(M4(-9 + r.range(-1, 1.5), OP_DECK - 2.6 + r.range(-0.6, 0.2), -6 + k * 2.4, r.range(-0.2, 0.2), r.range(-0.3, 0.3), r.range(-0.3, 0.1))); parts.push(ch); }
    for (let k = 0; k < 10; k++) { const sp = facetedPrism({ height: r.range(2, 4.5), radius: 0.09, sides: 4, chamfer: 0, tip: 0.1 }); sp.applyMatrix4(M4(-8.5, OP_DECK - 1.3 + r.range(-0.8, 0.8), r.range(-6.5, 6.5), r.range(-0.4, 0.4), 0, -Math.PI / 2 + r.range(-0.5, 0.4))); parts.push(sp); }
    const sag = bevelBox(18, 2.4, 14, 0.4, 1); sag.translate(-9, 0, 0); sag.applyMatrix4(M4(12, OP_DECK - 2.6, 0, 0.05, 0, 0.55)); parts.push(sag);
  }
  for (const sz of [-1, 1]) {   // arch ribs: a half ring of R 37 centred 20 m under the water, top just under the deck
    const arch = new THREE.TorusGeometry(37, 1.3, hi ? 8 : 5, hi ? 40 : 22, Math.PI); arch.translate(0, -20, sz * 5.5); parts.push(arch);
    for (const sx of [-1, 1]) {
      const p = facetedPrism({ height: OP_DECK + 4, radius: 2.4, sides: 8, chamfer: 0.25, tip: 0, topBevel: 0.4 }); p.translate(sx * OP_PIER, -6, sz * 5.5); parts.push(p);
    }
  }
  for (const sx of [-1, 1]) { const beam = bevelBox(4, 2.2, 15, 0.4, 1); beam.translate(sx * OP_PIER, OP_DECK - 4.4, 0); parts.push(beam); }
  for (let k = -4; k <= 4; k++) { if (broken && Math.abs(k * 9.5) < 11) continue; const st = bevelBox(0.9, 5, 0.9, 0.15, 1); const x = k * 9.5, ya = -20 + Math.sqrt(Math.max(0, 37 * 37 - x * x)); for (const sz of [-1, 1]) { const q = st.clone(); q.scale(1, Math.max(0.2, (OP_DECK - 2.6 - ya) / 5), 1); q.translate(x, (OP_DECK - 2.6 + ya) / 2, sz * 5.5); parts.push(q); } st.dispose(); }   // spandrel posts
  return mergeFree(parts);
}
// a holographic race buoy: a dark float with a short mast (solid), and its hologram (a ring and a light column)
function buoyFloatGeometry(hi) {
  const f = new THREE.CylinderGeometry(1.0, 1.35, 1.8, hi ? 14 : 8); f.translate(0, 0.2, 0);
  const m = new THREE.CylinderGeometry(0.12, 0.16, 2.6, 6); m.translate(0, 2.3, 0);
  return mergeFree([f, m]);
}
function buoyHoloGeometry(hi) {
  const ring = new THREE.TorusGeometry(1.7, 0.12, 6, hi ? 32 : 16); ring.translate(0, 5.0, 0);
  const ring2 = new THREE.TorusGeometry(1.1, 0.08, 6, hi ? 24 : 12); ring2.rotateX(Math.PI / 2); ring2.translate(0, 3.6, 0);
  const col = new THREE.CylinderGeometry(0.22, 0.22, 7.5, 8, 1, true); col.translate(0, 4.2, 0);
  return mergeFree([ring, ring2, col]);
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'sunken-megacity',
  name: 'Sunken Megacity',
  tagline: 'Sail the drowned avenues at golden hour, under a broken aqueduct pouring waterfalls into the streets.',
  category: 'fantasy',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x120f34, mid: 0x4a2a66, horizon: 0xc85a62, below: 0x2a3a46, sunColor: 0xffa070, sunSize: 1.6, glow: 0.5, glowPower: 10, halo: 0.18, stars: 0,
      clouds: { lit: 0xff9a7a, dark: 0x3a2e52, amount: 0.5, scale: 0.6, speed: 0.008, top: 0.32 } },
    fog: { color: 0x24525a, density: 0.00048, height: 90, sunGlow: 0x7a3048 },
    sun: { dir: [-0.62, 0.1, -0.77], color: 0xff9a70, intensity: 0.8 },
    hemi: { sky: 0x5a7aa0, ground: 0x2a2a34, intensity: 0.75 },
    exposure: 1.0,
    bloom: { strength: 0.45, threshold: 0.8, radius: 0.55 },
    shafts: { color: 0xffc080, gain: 0.35 },
  },
  waterUniforms: {
    deep: 0x0a2c30, shallow: 0x23605a, foam: 0xe8f4ec,
    reflectivity: 0.85, fresnelPower: 5, r0: 0.03, clarity: 0.35, chop: 0.35, mirror: 0.7, specPower: 700,
    waveHeight: 0.5, foamAmount: 0.2,
    glow: { a: 0x3ae0d0, b: 0x7a2a6a, caustics: 0.15 },
  },
  // stylized visual mode (?style=stylized): 4-stop fog ramp, shadow hue, rim, banded water; see core.js STYLIZED_DEFAULTS
  stylized: {
    shadow: 0x1a1b36, fogMid: 0x8a2e6b, fogHorizon: 0xf28482, fogStart: 30, fogEnd: 3800, fogHeightFalloff: 0.014, rim: 0.35, edge: 0.15, exposure: 1.04,
    water: { shallow: 0x4aa8a0, mid: 0x23605a, deep: 0x0a2c30, bands: [1.5, 8], foamWidth: 1.6 },   // crisp waterline foam on the ruins
  },
  // ultra tier (desktop): art direction for quality=ultra only; see core.js ULTRA_DEFAULTS
  ultra: {
    hdr: 0.85, bloom: { strength: 0.5, radius: 0.6 },   // lit rooms (tungsten / cyan) carry the glow
    fog: { density: 0.0009, falloff: 0.035 },
    water: { micro: 0.9, distortion: 0.06, absorb: [0.5, 0.14, 0.12], foamWidth: 1.6, foam: 0.85 },   // foam lapping the pillars
    waterUniforms: { glow: { caustics: 0.1 } },
    caustics: { amount: 0.5, scale: 0.16, speed: 0.5, falloff: 0.15 },
    bounce: 0x1a4a48,
  },
  particles: { count: 500, color: 0xffd8a0, color2: 0xfff0d0, size: 0.12, shape: 'dot', box: [90, 20, 90], y: [0.5, 25], rise: 0.02, brightness: 0.55 },
  trail: { mode: 'foam', width: 1.1, life: 12, brightness: 0.9 },

  // a westerly that swings through the avenues; downtown it is lighter and gustier between the towers
  windField(x, z, t) {
    const d = downtown(x, z);
    const dir = -Math.PI / 2 + 0.35 * Math.sin(K1 * x + 0.02 * t) + 0.18 * Math.sin(2 * K1 * z - 0.03 * t) + 0.12 * Math.sin(t * TAU / 80);
    const ax = 1 - Math.min(1, Math.abs(wrapD(x, B)) / AV), az = 1 - Math.min(1, Math.abs(wrapD(z, B)) / AV);   // 1 on an avenue's centre line
    const canyon = Math.max(ax, az), lee = (1 - canyon) * (0.35 + 0.65 * d);                                     // the blocks shelter, downtown most
    const gust = canyon * (0.12 + 0.1 * d) * (0.6 + 0.4 * Math.sin(0.5 * t + K1 * 7 * (x + z)));                // venturi down the canyons
    const speed = (1.1 - 0.25 * d + 0.08 * Math.sin(K1 * 2 * (x - z) + 0.05 * t)) * (1 - 0.3 * lee) + gust;
    return { speed, direction: dir + d * 0.3 * Math.sin(t * 0.4 + x * K1 * 9), turbulence: 0.03 + 0.15 * d + 0.05 * lee, updraft: 0, drag: 0 };
  },

  // the buildings and the viaduct piers are solid; avenues and plazas are open water
  distanceToShore(x, z) {
    let d = Infinity;
    const i0 = bIndex(x), j0 = bIndex(z);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const b of blockAt(i0 + di, j0 + dj).b) {
      const ex = Math.abs(wrapD(x - b.x, T)) - b.hw - 1, ez = Math.abs(wrapD(z - b.z, T)) - b.hd - 1;
      d = Math.min(d, ex > 0 && ez > 0 ? Math.hypot(ex, ez) : Math.max(ex, ez));
    }
    for (const v of VIADUCTS) {
      const across = wrapD((v.axis === 'z' ? x : z) - v.at, T), along = v.axis === 'z' ? z : x;
      if (Math.abs(across) > 20) continue;
      const pa = wrapD(along - SPAN / 2 - SPAN * Math.round((along - SPAN / 2) / SPAN), T);   // piers at SPAN/2 + k·SPAN
      for (const s of [-1, 1]) d = Math.min(d, Math.hypot(pa, across - s * 10) - 3.2);
      for (const b of v.breaks) d = Math.min(d, Math.max(Math.abs(wrapD(along - b, T)) - 10, Math.abs(across) - 13.5));   // the fallen slabs
    }
    for (const o of POSTS) d = Math.min(d, Math.hypot(wrapD(x - o.x, T), wrapD(z - o.z, T)) - o.r);
    return d;
  },

  buildScene(group, kit) {
    const r = rng(12), hi = kit.hi;
    // weathered concrete and brick with moss on the ledges and a dark wet band at the waterline; glass towers reflect
    // the sky; windows come on at random, warm and cool
    const common = { params2: [10, 30, 2.4, -1], rim: 0x3a2a20, rimPow: 3 };
    const concreteMat = kit.fx({ name: 'city.concrete', ultra: { rough: [0.78, 0.92], roughMix: 1, wet: 1.8 }, features: ['WINDOWS', 'MOSS', 'WET', 'DETAIL'], color: 0x3e4a4c, color2: 0x3e5a2a, emissive: 0xffa050, emissive2: 0xff4ab0, params: [1 / 3.2, 88, 0.72, 0], detail: [0.5, 0.025, 0.1, 0.88], spec: 0.1, ...common });
    const brickMat = kit.fx({ name: 'city.brick', ultra: { rough: [0.8, 0.93], roughMix: 1, wet: 1.8 }, features: ['WINDOWS', 'MOSS', 'WET', 'DETAIL'], color: 0x5e4444, color2: 0x48642c, emissive: 0xffa458, emissive2: 0xff5ac0, params: [1 / 3.0, 72, 0.76, 0], detail: [0.9, 0.02, 0.1, 0.9], spec: 0.1, ...common });
    const glassMat = kit.fx({ name: 'city.glass', ultra: { wet: 1.8 }, features: ['METAL', 'WINDOWS', 'WET', 'DETAIL'], color: 0x1e3440, color2: 0x3e5a2a, emissive: 0xffb060, emissive2: 0x3af0ff, params: [1 / 3.4, 120, 0.74, 0], detail: [0.08, 0.0, 0.4, 0.22], spec: 0.9, ...common });
    const deckMat = kit.fx({ name: 'city.viaduct', ultra: { rough: [0.78, 0.9], roughMix: 1, wet: 1.4 }, features: ['MOSS', 'WET', 'DETAIL'], color: 0x8a867a, color2: 0x48642c, params2: [14, 40, 2.4, 6], detail: [0.6, 0.03, 0.1, 0.9], rim: 0x3a2a20, rimPow: 3, spec: 0.1 });
    const fallMat = kit.fx({ name: 'city.waterfall', features: ['BEAM'], color: 0xd8f4f0, params: [1.6, 1, 1, DECK], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const splashMat = kit.fx({ name: 'city.splash', features: ['RIPPLE'], color: 0xe8fff8, params: [0.12, 7, 1.4, 1.1], additive: true, transparent: true, depthWrite: false });
    const vineMat = kit.fx({ name: 'city.vines', features: ['STRAND', 'SWAY'], color: 0x2a4a1e, color2: 0x9ac452, emissive: 0x16380e, params: [16, 1, 1, 1], sway: [0.5, 0.5, -9], side: THREE.DoubleSide, rim: 0x2a3a10, rimPow: 2 });
    const farMat = kit.fx({ name: 'city.far', features: ['FAR', 'WINDOWS'], color: 0x22263a, emissive: 0xffa050, emissive2: 0x4af0ff, params: [1 / 4.5, 54, 0.86, 0], rim: 0x6a5060, rimPow: 2.5, spec: 0.1, side: THREE.DoubleSide });
    const MAT = { concrete: concreteMat, brick: brickMat, glass: glassMat };

    // near and mid: every block, merged per material (each block wraps on its own, so nothing pops near the boat)
    for (const blk of BLOCKS) {
      if (!blk.b.length) continue;
      const by = { concrete: [], brick: [], glass: [] };
      for (const b of blk.b) { const g = buildingGeometry(b, hi); g.translate(wrapD(b.x - blk.cx, T), 0, wrapD(b.z - blk.cz, T)); by[b.kind].push(g); }
      for (const k of Object.keys(by)) if (by[k].length) { const m = kit.mesh(mergeFree(by[k]), MAT[k], `city.${k}`); m.position.set(blk.cx, 0, blk.cz); group.add(m); }
    }
    // toppled towers
    for (const o of TOPPLED) {
      const m = kit.mesh(toppledGeometry(o, hi), concreteMat, 'city.toppled');
      m.position.set(o.x, -2, o.z); m.rotation.y = Math.atan2(-o.dz, o.dx); group.add(m);
    }

    // the aqueduct-highway: bays instanced (each wraps on its own), broken ends with waterfalls and splashes
    const bayGeo = bayGeometry(hi), brkGeo = breakGeometry(hi);
    const bays = [], brks = [];
    for (const v of VIADUCTS) for (let k = 0; k < T / SPAN; k++) {
      const along = -T / 2 + k * SPAN, gap = v.breaks.some((b) => Math.abs(wrapD(along - b, T)) < SPAN * 0.75);
      const pos = (a) => (v.axis === 'z' ? [v.at, a] : [a, v.at]), ry = v.axis === 'z' ? -Math.PI / 2 : 0;
      if (!gap) { bays.push([...pos(along), ry]); continue; }
      // which side of the gap is this bay on: put a broken end facing the gap
      const b = v.breaks.find((bb) => Math.abs(wrapD(along - bb, T)) < SPAN * 0.75), side = Math.sign(wrapD(along - b, T)) || 1;
      brks.push({ p: pos(along), ry: ry + (side > 0 ? Math.PI : 0), along, v, side });
    }
    const bayInst = kit.instanced(bayGeo, deckMat, bays.length, 'city.viaduct');
    bays.forEach(([x, z, ry], i) => setInst(bayInst, i, x, 0, z, ry, 1));
    const brkInst = kit.instanced(brkGeo, deckMat, Math.max(1, brks.length), 'city.viaduct.break');
    brks.forEach((o, i) => setInst(brkInst, i, o.p[0], 0, o.p[1], o.ry, 1));
    group.add(bayInst, brkInst);
    const fallGeo = fallGeometry(hi), FALLS = [];
    for (const o of brks) for (const s of [-1, 1]) {   // two falls from the troughs at each broken end
      const c = Math.cos(o.ry), sn = Math.sin(o.ry), lx = 2.2, lz = s * 4.5;
      FALLS.push({ x: o.p[0] + lx * c + lz * sn, z: o.p[1] - lx * sn + lz * c, ry: o.ry });
    }
    const falls = kit.instanced(fallGeo, fallMat, Math.max(1, FALLS.length), 'city.waterfalls');
    const splashGeo = new THREE.PlaneGeometry(22, 22); splashGeo.rotateX(-Math.PI / 2);
    const splashes = kit.instanced(splashGeo, splashMat, Math.max(1, FALLS.length), 'city.splash');
    FALLS.forEach((f, i) => { setInst(falls, i, f.x, DECK - 1, f.z, f.ry + Math.PI / 2, 1, 0, Math.PI); setInst(splashes, i, f.x, 0.12, f.z, r() * TAU, 1); });
    falls.renderOrder = splashes.renderOrder = 6;
    group.add(falls, splashes);

    // hanging vines: off the viaduct parapets and the low-rise roof edges
    const vines = [];
    for (const [x, z, ry] of bays) for (const s of [-1, 1]) if (r() < 0.55) {
      const a = r.range(-25, 25), c = Math.cos(ry), sn = Math.sin(ry);
      vines.push([x + a * c + s * 13 * sn, DECK + 0.6, z - a * sn + s * 13 * c, ry + (s > 0 ? 0 : Math.PI), r.range(0.7, 1.4)]);
    }
    for (const blk of BLOCKS) for (const b of blk.b) if (!b.stump && r() < (b.h < 36 ? 0.85 : 0.6)) for (let k = 0; k < (b.h < 36 ? 3 : 4); k++) {
      const face = Math.floor(r() * 4), u = r.range(-0.75, 0.75);
      const [ox, oz, ry] = [[b.hw, u * b.hd, Math.PI / 2], [-b.hw, u * b.hd, -Math.PI / 2], [u * b.hw, b.hd, 0], [u * b.hw, -b.hd, Math.PI]][face];
      const y = b.h < 36 ? (b.broken ? b.h * 0.72 : b.h) + 0.2 : r.range(10, Math.min(32, b.h * 0.4));   // from the roof, or a ledge low on a tower
      vines.push([b.x + ox * 1.01, y, b.z + oz * 1.01, ry, r.range(0.9, 1.8)]);
    }
    const vk = vines.filter((_, i) => i % (hi ? 1 : 2) === 0);
    const vineInst = kit.instanced(vineGeometry(7, 9), vineMat, Math.max(1, vk.length), 'city.vines');
    vk.forEach(([x, y, z, ry, s], i) => setInst(vineInst, i, x, y, z, ry, s, 0, 0, s));
    group.add(vineInst);

    // broken highway overpasses across the start avenue, vines hanging off their parapets
    for (const o of OVERPASSES) {
      const m = kit.mesh(overpassGeometry(hi, o.broken, o.seed), deckMat, 'city.overpass'); m.position.set(o.x, 0, o.z); m.rotation.y = o.ry; group.add(m);
    }
    // leaning radio masts with blinking red beacons (top and part way up)
    const mastMat = kit.fx({ name: 'city.mast', features: ['METAL'], color: 0x2e2a30, spec: 0.5, rim: 0x5a3a40, rimPow: 3, detail: [0, 0, 0, 0.45] });
    const beaconMat = kit.fx({ name: 'city.beacon', features: ['GLOW', 'PULSE'], color: 0x5a0a08, emissive: 0xff2414, params2: [0, 1, 2.6, 0] });
    const haloMat = kit.fx({ name: 'city.beacon.halo', features: ['GLOW', 'PULSE'], color: 0xff3020, emissive: 0x200000, params2: [0, 1, 2.6, 0], alpha: 0.35, additive: true, transparent: true, depthWrite: false });
    const masts = kit.instanced(mastGeometry(hi), mastMat, RADIO.length, 'city.masts');
    const beacons = kit.instanced(new THREE.IcosahedronGeometry(0.9, hi ? 2 : 1), beaconMat, RADIO.length * 2, 'city.beacons');
    const halos = kit.instanced(new THREE.IcosahedronGeometry(3.2, hi ? 2 : 1), haloMat, RADIO.length * 2, 'city.beacon.halos');
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3();
    RADIO.forEach((o, i) => {
      const sy = o.h / RADIO_H; setInst(masts, i, o.x, 0, o.z, o.ry, 1, o.rx, o.rz, sy);
      mtx.compose(new THREE.Vector3(o.x, 0, o.z), q.setFromEuler(e.set(o.rx, o.ry, o.rz)), new THREE.Vector3(1, sy, 1));
      [[0, RADIO_H + 7.4, 0], [5.2 * 0.38 + 0.9 * 0.62 + 0.6, RADIO_H * 0.62 - 4 * 0.38, 0]].forEach(([lx, ly, lz], k) => {
        v.set(lx, ly, lz).applyMatrix4(mtx); setInst(beacons, i * 2 + k, v.x, v.y, v.z, 0, k ? 0.7 : 1); setInst(halos, i * 2 + k, v.x, v.y, v.z, 0, k ? 0.7 : 1);
      });
    });
    halos.renderOrder = 6;
    group.add(masts, beacons, halos);
    // holographic race buoys
    const floatMat = kit.fx({ name: 'city.buoy', features: ['METAL'], color: 0x1a2228, spec: 0.6, rim: 0x2a4a50, rimPow: 3, detail: [0, 0, 0, 0.3] });
    const holoMat = kit.fx({ name: 'city.buoy.holo', features: ['GLOW', 'PULSE'], color: 0xffffff, emissive: 0x0a1418, params2: [0, 1, 1.6, 0.3], alpha: 0.85, additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const floats = kit.instanced(buoyFloatGeometry(hi), floatMat, BUOYS.length, 'city.buoys');
    const holos = kit.instanced(buoyHoloGeometry(hi), holoMat, BUOYS.length, 'city.buoys.holo');
    const cCyan = new THREE.Color(0x30f0ff), cMag = new THREE.Color(0xff3ac8);
    BUOYS.forEach((o, i) => {
      const ry = Math.abs(o.x) < 30 ? Math.PI / 2 : 0;   // ring faces along its avenue
      setInst(floats, i, o.x, 0, o.z, ry, 1); setInst(holos, i, o.x, 0, o.z, ry, 1); holos.setColorAt(i, o.c > 0 ? cCyan : cMag);
    });
    holos.renderOrder = 6;
    group.add(floats, holos);

    // far layer: a skyline of tower silhouettes round the horizon, windows coming on
    const horizon = new THREE.Group(); horizon.name = 'city.horizon'; horizon.userData.noWrap = true;
    for (const [R, hMin, hMax, seed, n] of [[1700, 8, 30, 4, 90], [2500, 15, 60, 7, 120]]) {
      const g = ridgeRing({ R, hMin, hMax, seed, rows: 1, spires: (q) => {
        const out = [];
        for (let i = 0; i < n; i++) {
          const a = q() * TAU, hh = (R > 2000 ? 140 : 70) * q.range(0.5, 1.0) * (q() < 0.12 ? 2.4 : 1), w = q.range(14, 34);
          const t = facetedPrism({ height: hh, radius: w, sides: 4, chamfer: 0.08, tip: q() < 0.15 ? 0.25 : 0, topBevel: 1 });
          const ra = q.range(0.97, 1.06), rb = q.range(0.97, 1.06); q(); const ry = q() * TAU; q();   // (draws kept: same skyline, standing straight)
          t.applyMatrix4(M4(Math.cos(a) * R * ra, -10, Math.sin(a) * R * rb, 0, ry, 0)); out.push(t);
        }
        return out;
      } });
      const m = kit.mesh(g, farMat, 'city.far.skyline'); m.frustumCulled = false; horizon.add(m);
    }
    group.add(horizon);

    return {
      update(dt, time, boat) { if (boat) horizon.position.set(boat.x, 0, boat.z); },
      dispose() {},
    };
  },
};
