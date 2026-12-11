// classBoats.js — procedural Hobie 16, Nacra 17, ILCA (Laser), 49er, 18ft skiff, IMOCA 60, J-class, AC75 and AC50 models for the boat-class selector (boat.js mounts them beside
// the Hobie under one root; physics.setBoatClass swaps the force model). Same frame as boat.js: +x bow, +y up,
// +z starboard, origin at the keel line midships. Appendages come from the class profile (constants.BOAT_CLASSES),
// so what you see is what the physics sails on.
import * as THREE from 'three';
import { BOAT_CLASSES } from './constants.js';

const PI = Math.PI, HALF_PI = PI / 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.05, ...o });

// Hull: closed loft of U sections (bottom + crowned deck). sh: { L, B, D, rockerBow, rockerStern, transom (0..1 of B),
// sheerBow, sheerStern, bowP, flat (0 = round bilge .. 1 = boxy) }
function hullGeo(sh) {
  const NS = 40, NR = 24, half = sh.L / 2, pos = [], idx = [];
  const width = (u) => u >= 0 ? (sh.B / 2) * Math.pow(Math.max(0, 1 - Math.pow(u, sh.bowP || 2)), 0.7) + 0.004
    : (sh.B / 2) * (1 - (1 - (sh.transom ?? 0.7)) * u * u);
  const keel = (u) => (u >= 0 ? sh.rockerBow : sh.rockerStern) * u * u;
  const sheer = (u) => sh.D + (u >= 0 ? (sh.sheerBow || 0) : (sh.sheerStern || 0)) * u * u;
  const flat = sh.flat ?? 0.5;
  for (let i = 0; i <= NS; i++) {
    const u = -1 + 2 * i / NS, x = u * half, w = width(u), k = keel(u), s = sheer(u);
    for (let j = 0; j < NR; j++) {
      const t = j / NR;                       // 0..0.5 bottom (port sheer -> keel -> stbd sheer), 0.5..1 deck back
      if (t <= 0.5) {
        const th = -HALF_PI + t * 2 * PI;     // −90°..90°
        const c = Math.cos(th), sn = Math.sin(th);
        pos.push(x, k + (s - k) * (1 - Math.pow(c, 1 - 0.7 * flat)), w * Math.sign(sn) * Math.pow(Math.abs(sn), 1 - 0.6 * flat));
      } else {
        const z = w * (1 - 4 * (t - 0.5));    // stbd -> port across the deck
        pos.push(x, s + 0.04 * w * (1 - (z / Math.max(w, 1e-3)) ** 2), z);
      }
    }
  }
  for (let i = 0; i < NS; i++) for (let j = 0; j < NR; j++) {
    const a = i * NR + j, b = i * NR + (j + 1) % NR, c = a + NR, d = b + NR;
    idx.push(a, c, b, b, c, d);
  }
  const tc = pos.length / 3;                  // transom cap
  pos.push(-half, (keel(-1) + sheer(-1)) / 2, 0);
  for (let j = 0; j < NR; j++) idx.push(tc, j, (j + 1) % NR);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// box along a→b (y = span), x = chord (foil sections sit in the y–z plane, so the chord stays along x)
function strip(a, b, chord, thick, m) {
  const d = V().subVectors(b, a), L = d.length();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(chord, L, thick), m);
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
  return mesh;
}
function rod(a, b, r, m, r2 = r) {
  const d = V().subVectors(b, a), mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, d.length(), 10), m);
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
  return mesh;
}

// Soft sail: luff from tack (0,y0) to head up the luff, foot running aft (−x) to the clew, roach, camber to +z with the
// draft ≈ 40 % back, deepest mid-height, and the leech twisting off to leeward toward the head. UVs: u luff → leech, v foot → head.
// o: { slope (luff x per y: a raked luff), twist (rad at the head) }
function sailChord(foot, topChord, roach) { return (v) => foot * (1 - v) + topChord * v + roach * Math.sin(PI * v) * (1 - v * 0.3); }
function sailGeo(y0, y1, foot, topChord, roach, camber, o = {}) {
  const NV = 28, NF = 14, pos = [], uv = [], idx = [], ch = sailChord(foot, topChord, roach), sl = o.slope || 0, tw = o.twist ?? 0.16, fd = o.footDrop || 0;
  for (let i = 0; i <= NV; i++) {
    const v = i / NV, y = y0 + (y1 - y0) * v, c = ch(v), lx = sl * (y - y0), t = tw * v * v, ct = Math.cos(t), st = Math.sin(t);
    const dep = camber * (0.72 + 0.4 * Math.sin(PI * Math.min(1, v * 1.15))) * (v > 0.92 ? 1 - (v - 0.92) * 6 : 1);
    for (let j = 0; j <= NF; j++) {
      const f = j / NF, d = c * f, z = dep * c * 5.65 * f * Math.pow(1 - f, 1.6);
      pos.push(lx - d * ct + z * st * 0.3, y - fd * f * (1 - v) * (1 - v), z * ct + d * st);   // footDrop: foot curving down to the clew
      uv.push(f, v);
    }
  }
  for (let i = 0; i < NV; i++) for (let j = 0; j < NF; j++) {
    const a = i * (NF + 1) + j, b = a + 1, c = a + NF + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.addGroup(0, idx.length, 0); g.addGroup(0, idx.length, 1);   // one face, two sides
  g.userData.dims = { L: Math.hypot(y1 - y0, sl * (y1 - y0)), chord: ch };
  return g;
}
// Jib between tack, head and clew (absolute boat-frame points), camber to +z with the draft forward; built relative to the tack.
function jibGeo(tack, head, clew, camber, N = 18) {
  const pos = [], uv = [], idx = [], p = V(), NF = 10;
  for (let i = 0; i <= N; i++) {
    const v = i / N;
    const l = V().lerpVectors(tack, head, v), e = V().lerpVectors(clew, head, v), c = l.distanceTo(e);
    for (let j = 0; j <= NF; j++) {
      const f = j / NF;
      p.lerpVectors(l, e, f).sub(tack);
      pos.push(p.x, p.y, camber * (0.8 + 0.3 * Math.sin(PI * v)) * c * 5.65 * f * Math.pow(1 - f, 1.6));
      uv.push(f, v);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < NF; j++) { const a = i * (NF + 1) + j, b = a + 1, c = a + NF + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.addGroup(0, idx.length, 0); g.addGroup(0, idx.length, 1);
  const fc = clew.distanceTo(tack);
  g.userData.dims = { L: tack.distanceTo(head), chord: (v) => fc * (1 - v) + 0.02 };
  return g;
}

// Sail cloth: a canvas texture on the sail UVs (u luff → leech, v foot → head), so a sail reads as built cloth: panel seams,
// laminate strands, full-length battens in pockets, luff / leech / foot tapes, corner patches, colour panels, class insignia
// and sail number. s: { base, film (laminate: strands, sheen), seams (panel count), battens [v], partial (battens from the
// leech, fraction of chord), panels [[v0, v1, colour, slant]], logo, num, ink, tape, patch, uv (sun strip on leech / foot) }.
// dims (geometry userData.dims): luff length and chord(v), so lettering keeps its true proportions. No DOM (node): flat colour.
function sailMat(s, dims) {
  const m = new THREE.MeshStandardMaterial({ color: s.base, roughness: s.film ? 0.48 : 0.78, metalness: s.film ? 0.06 : 0, side: THREE.DoubleSide });
  if (typeof document === 'undefined' || !document.createElement) return m;
  // two canvases: lettering reads right from either side (the cloth is the same, only the text is mirrored)
  const tex = (mirror) => {
    const W = 512, H = 1024, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    if (!c) return null;
    const X = (u) => u * W, Y = (v) => (1 - v) * H;
    c.fillStyle = s.base; c.fillRect(0, 0, W, H);
    for (const [v0, v1, col, sl = 0] of s.panels || []) {      // colour panels (slant: rise toward the leech)
      c.fillStyle = col; c.beginPath();
      c.moveTo(0, Y(v0)); c.lineTo(W, Y(v0 + sl)); c.lineTo(W, Y(v1 + sl)); c.lineTo(0, Y(v1)); c.closePath(); c.fill();
    }
    if (s.film) {                                               // laminate: load-path strands fanning from the corners
      c.lineWidth = 1; c.strokeStyle = s.strand || 'rgba(255,255,255,0.10)';
      const fan = (u0, v0, n, a0, a1) => { for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; c.beginPath(); c.moveTo(X(u0), Y(v0)); c.lineTo(X(u0) + Math.cos(a) * 2400, Y(v0) - Math.sin(a) * 2400); c.stroke(); } };
      fan(1, 0, 46, PI * 0.5, PI * 0.98); fan(0.5, 1, 40, -PI * 0.95, -PI * 0.05); fan(0, 0, 18, 0.05, PI * 0.45);
    }
    c.fillStyle = s.seam || 'rgba(0,0,0,0.10)';                  // cross-cut panel seams
    for (let k = 1; k < (s.seams || 12); k++) c.fillRect(0, Y(k / (s.seams || 12)), W, 2);
    const bat = s.batten || 'rgba(20,22,26,0.55)';
    for (const v of s.battens || []) {                          // batten pockets (full length, or partial from the leech)
      const u0 = s.partial ? 1 - s.partial : 0.03;
      c.fillStyle = 'rgba(0,0,0,0.08)'; c.fillRect(X(u0), Y(v) - 7, X(0.985 - u0), 14);
      c.fillStyle = bat; c.fillRect(X(u0), Y(v) - (s.thin ? 1.5 : 3), X(0.985 - u0), s.thin ? 3 : 6);
      if (s.tell) { c.fillStyle = 'rgba(236,240,244,0.8)'; for (let k = 0; k < 5; k++) c.fillRect(X(0.55 + k * 0.07), Y(v) + 18, 14, 3); }   // telltale row
    }
    const tape = s.tape || 'rgba(30,32,36,0.65)';                 // luff bolt rope, leech and foot tapes
    c.fillStyle = tape; c.fillRect(0, 0, 9, H); c.fillRect(W - 7, 0, 7, H); c.fillRect(0, H - 8, W, 8);
    if (s.uv) { c.fillStyle = s.uv; c.fillRect(W - 46, 0, 46, H); c.fillRect(0, H - 40, W, 40); }   // furling sun strip
    c.fillStyle = s.patch || 'rgba(0,0,0,0.06)';                 // corner reinforcement patches (layered radial)
    for (const [u, v, r] of [[0, 0, 110], [1, 0, 130], [0, 1, 80], [1, 1, 80]]) for (const k of [1, 0.6]) { c.beginPath(); c.arc(X(u), Y(v), r * k, 0, 2 * PI); c.fill(); }
    const text = (str, u, v, hpx, col) => {                    // true-proportioned lettering at (u, v), hpx tall
      if (!str) return;
      const k = dims ? (dims.L * W) / (H * Math.max(0.2, dims.chord(v))) : 1;
      c.font = `800 ${hpx}px Arial, Helvetica, sans-serif`;
      const fit = Math.min(1, (W * 0.84) / Math.max(1, c.measureText(str).width * k));   // shrink to fit the chord
      if (fit < 1) c.font = `800 ${Math.floor(hpx * fit)}px Arial, Helvetica, sans-serif`;
      c.save(); c.translate(X(u), Y(v)); c.scale(mirror ? -k : k, 1); c.fillStyle = col;
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(str, 0, 0); c.restore();
    };
    if (s.inline) {                                             // in-line display letters: concentric white outlines
      const L = s.inline, k = dims ? (dims.L * W) / (H * Math.max(0.2, dims.chord(L.v[0]))) : 1;
      L.text.forEach((str, i) => {
        c.font = `700 ${L.h}px Arial, Helvetica, sans-serif`;
        const hp = Math.floor(L.h * Math.min(1, (W * 0.62) / Math.max(1, c.measureText(str).width * k)));
        c.save(); c.translate(X(0.42), Y(L.v[i])); c.scale(mirror ? -k : k, 1); c.font = `700 ${hp}px Arial, Helvetica, sans-serif`;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        for (const [lw, col] of [[26, L.col], [18, s.base], [10, L.col], [4, s.base]]) { c.lineWidth = lw; c.strokeStyle = col; c.strokeText(str, 0, 0); }
        c.restore();
      });
    }
    if (s.script) {                                             // big flowing script, stroked in one line weight
      const T = s.script, k = dims ? (dims.L * W) / (H * Math.max(0.2, dims.chord(T.v))) : 1;
      c.save(); c.translate(X(0.5), Y(T.v)); c.scale(mirror ? -k * 0.55 : k * 0.55, 1); c.rotate(-0.18);
      const ff = (h) => `italic 300 ${h}px "Brush Script MT", "Segoe Script", cursive, Georgia, serif`;
      c.font = ff(T.h); c.font = ff(Math.floor(T.h * Math.min(1, (W * 1.05) / Math.max(1, c.measureText(T.text).width * k * 0.55))));
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 13; c.strokeStyle = T.col; c.lineJoin = 'round'; c.strokeText(T.text, 0, 0);
      c.restore();
    }
    if (s.logo) text(s.logo, s.logoU ?? 0.5, s.logoV ?? 0.84, s.logoH || 60, s.logoInk || s.ink || '#14161a');
    if (s.num) text(s.num, 0.48, (s.numV ?? 0.66) + (mirror ? 0.05 : -0.05), s.numH || 46, s.ink || '#14161a');   // starboard number higher
    if (s.word) text(s.word, s.wordU ?? 0.45, s.wordV ?? 0.4, s.wordH || 70, s.wordInk || '#ffffff');
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  };
  const a = tex(false), b = tex(true);
  if (!a || !b) return m;
  m.map = a; m.color.set(0xffffff); m.side = THREE.FrontSide;
  const back = m.clone(); back.map = b; back.side = THREE.BackSide;
  return [m, back];
}
// a sail on the other tack: mirror the cambered cloth to leeward and swap its two lettering maps so text still reads right
function setTack(mesh, sg) {
  mesh.scale.z = sg;
  const a = mesh.material;
  if (Array.isArray(a) && a.sg !== sg) { a.sg = sg; const t = a[0].map; a[0].map = a[1].map; a[1].map = t; }
}
// Sail styles per class (cloth, panels, battens, insignia)
const SAILS = {
  hobie16: { main: { base: '#f5f4ef', seams: 16, battens: [0.12, 0.23, 0.34, 0.45, 0.56, 0.67, 0.78, 0.88], batten: 'rgba(60,64,70,0.45)',
    panels: [[0.10, 0.17, '#d8342c', 0.06], [0.17, 0.24, '#f0812a', 0.06], [0.24, 0.31, '#f6c61c', 0.06], [0.31, 0.38, '#2e9a49', 0.06], [0.38, 0.45, '#1f6fc2', 0.06]],
    logo: '16', logoH: 120, logoV: 0.8, logoInk: '#1f6fc2', num: '116', numV: 0.63, ink: '#1b2430' },
    jib: { base: '#f5f4ef', seams: 10, battens: [0.3, 0.55, 0.78], batten: 'rgba(60,64,70,0.45)',
      panels: [[0.12, 0.2, '#d8342c', 0.05], [0.2, 0.28, '#f0812a', 0.05], [0.28, 0.36, '#f6c61c', 0.05], [0.36, 0.44, '#2e9a49', 0.05], [0.44, 0.52, '#1f6fc2', 0.05]] } },
  nacra17: { main: { base: '#cfd3d7', film: true, strand: 'rgba(40,44,52,0.16)', seams: 9, battens: [0.1, 0.2, 0.31, 0.42, 0.53, 0.64, 0.75, 0.86], batten: 'rgba(16,18,22,0.85)',
    logo: 'NACRA 17', logoH: 34, logoV: 0.9, num: 'NZL 17', numV: 0.72, numH: 52 },
    jib: { base: '#cfd3d7', film: true, strand: 'rgba(40,44,52,0.16)', seams: 7, battens: [0.28, 0.52, 0.75], batten: 'rgba(16,18,22,0.85)' } },
  '49er': { main: { base: '#e9ebee', film: true, strand: 'rgba(30,34,40,0.14)', seams: 9, battens: [0.12, 0.25, 0.38, 0.51, 0.64, 0.77, 0.89], batten: 'rgba(16,18,22,0.8)',
    panels: [[0.52, 0.6, '#c8202a', 0.08]], logo: '49', logoH: 110, logoV: 0.86, logoInk: '#c8202a', num: 'GBR 49', numV: 0.7 },
    jib: { base: '#e9ebee', film: true, strand: 'rgba(30,34,40,0.14)', seams: 6, battens: [0.35, 0.65], partial: 0.35 } },
  skiff18: { main: { base: '#f3f3f1', film: true, strand: 'rgba(30,34,40,0.12)', seams: 10, battens: [0.1, 0.21, 0.32, 0.43, 0.54, 0.65, 0.76, 0.87], batten: 'rgba(16,18,22,0.8)',
    panels: [[0.3, 0.58, '#d3202b', 0.1]], word: 'FOIL LAB', wordV: 0.45, wordH: 82, logo: '18', logoH: 90, logoV: 0.85, logoInk: '#d3202b' },
    jib: { base: '#f3f3f1', film: true, strand: 'rgba(30,34,40,0.12)', seams: 7, panels: [[0.3, 0.55, '#d3202b', 0.08]], battens: [0.4, 0.7], partial: 0.3 } },
  corsairF27: { main: { base: '#f4f2ea', seams: 18, battens: [0.13, 0.27, 0.41, 0.55, 0.69, 0.83], batten: 'rgba(70,72,78,0.5)', tape: 'rgba(40,44,52,0.5)',
    logo: 'F27', logoH: 96, logoV: 0.84, logoInk: '#1d3f78', num: '28', numV: 0.68, numH: 120, ink: '#1d3f78' },
    jib: { base: '#f4f2ea', seams: 14, uv: '#1d3f78' } },
  imoca: { main: { base: '#25282e', film: true, strand: 'rgba(255,255,255,0.09)', seams: 10, battens: [0.1, 0.2, 0.3, 0.41, 0.52, 0.63, 0.74, 0.85, 0.94], batten: 'rgba(150,156,166,0.5)',
    tape: 'rgba(200,204,210,0.35)', patch: 'rgba(255,255,255,0.07)', panels: [[0.04, 0.12, '#2aa6dc', 0.16], [0.12, 0.17, '#f4c21a', 0.16], [0.17, 0.25, '#f2541b', 0.16]],
    word: 'FOIL LAB', wordV: 0.5, wordH: 92, num: 'FRA 60', numV: 0.76, numH: 56, ink: '#f2f3f5' },
    jib: { base: '#25282e', film: true, strand: 'rgba(255,255,255,0.09)', seams: 9, tape: 'rgba(200,204,210,0.35)', panels: [[0.05, 0.13, '#2aa6dc', 0.12], [0.13, 0.18, '#f4c21a', 0.12]] } },
  // AC40 launch scheme (class photo): charcoal 3Di with white battens and telltale rows, giant teal script 'AC40'
  // over white in-line 'AC 40' letters on the main; plain charcoal jib with white battens
  ac40: { main: { base: '#434850', film: true, strand: 'rgba(0,0,0,0.22)', seams: 1, battens: [0.12, 0.26, 0.4, 0.54, 0.68, 0.82, 0.93],
    batten: 'rgba(236,240,244,0.9)', thin: true, tell: true, tape: 'rgba(15,17,20,0.7)', patch: 'rgba(0,0,0,0.12)',
    inline: { text: ['AC', '40'], v: [0.76, 0.6], h: 190, col: '#f2f4f6' }, script: { text: 'AC40', v: 0.66, h: 420, col: '#20c4cc' } },
    jib: { base: '#434850', film: true, strand: 'rgba(0,0,0,0.22)', seams: 1, battens: [0.2, 0.42, 0.64, 0.84], batten: 'rgba(236,240,244,0.9)', thin: true, tell: true,
      tape: 'rgba(15,17,20,0.7)', patch: 'rgba(0,0,0,0.12)' } },
};
// Hang a drawn main on the glb's own spars: luff up the glb mast axis from its gooseneck (Pivot_Boom origin), foot along its
// boom, head at the class's mast top less headDrop, so the sail rides on the glb boom (never below it) and swings with it.
function hangSail(group, sail, pb, pm, o) {
  group.updateWorldMatrix(true, true);
  const gi = new THREE.Matrix4().copy(group.matrixWorld).invert(), bi = new THREE.Matrix4().copy(pb.matrixWorld).invert();
  const toG = new THREE.Matrix4().multiplyMatrices(gi, pm.matrixWorld);
  const base = V().applyMatrix4(toG), axis = V(0, 1, 0).transformDirection(toG);
  const head = base.clone().addScaledVector(axis, (o.topY - base.y) / Math.max(0.3, axis.y)).applyMatrix4(group.matrixWorld).applyMatrix4(bi);
  // glb boom in its own frame: length (aft-most vertex) and the top of the spar along its aft part (the foot's bolt rope)
  let minX = 0, topY = -Infinity;
  const p = V(), mm = new THREE.Matrix4();
  pb.traverse((m) => {
    if (!m.isMesh || m === sail || !m.geometry) return;
    const a = m.geometry.attributes.position; mm.multiplyMatrices(bi, m.matrixWorld);
    for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i).applyMatrix4(mm); if (Math.abs(p.z) < 0.25) { minX = Math.min(minX, p.x); if (p.x < -0.4 && p.x > -2.5) topY = Math.max(topY, p.y); } }
  });
  const foot = minX < -0.5 ? Math.min(o.foot * 1.25, -minX * 0.97) : o.foot;
  const y0 = (Number.isFinite(topY) ? Math.max(0, topY) : 0) + 0.005;
  const g = sailGeo(y0, head.y, foot, o.top, o.roach, o.camber ?? 0.09, { slope: head.x / Math.max(0.5, head.y - y0) });
  sail.geometry.dispose(); sail.geometry = g;
  if (Array.isArray(sail.material) && o.style) { for (const m of sail.material) m.map.dispose(); sail.material = sailMat(o.style, g.userData.dims); }
  pb.add(sail); sail.position.set(0, 0, 0); sail.rotation.set(0, 0, 0);
}
// Rigid wing element: lofted symmetric section, chord c(v) at height y, leading edge at x = 0, running aft.
function wingGeo(y0, y1, c0, c1, tk, N = 12, M = 16, lead = null) {   // lead(v): LE x offset (flap behind a tapered element)
  const pos = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const v = i / N, y = y0 + (y1 - y0) * v, c = c0 + (c1 - c0) * Math.pow(v, 1.2);
    for (let j = 0; j < M; j++) {
      const a = (j / M) * 2 * PI, xc = (1 - Math.cos(a)) / 2;           // 0 LE -> 1 TE -> 0
      const t = 5 * tk * (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc ** 3 - 0.1015 * xc ** 4);
      pos.push(-xc * c + (lead ? lead(v) : 0), y, (a < PI ? 1 : -1) * t * c);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = i * M + j, b = i * M + (j + 1) % M; idx.push(a, b, a + M, b, b + M, a + M); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function sailor(M, scale = 1) {
  const g = new THREE.Group();
  g.userData.isCrewFigure = true;
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.55, 4, 10), M.suit); body.position.y = 0.45; g.add(body);
  const vest = new THREE.Mesh(new THREE.CapsuleGeometry(0.185, 0.25, 4, 10), M.vest); vest.position.y = 0.6; g.add(vest);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), M.helmet); head.position.y = 1.0; g.add(head);
  g.scale.setScalar(scale);
  return g;
}

// Drawn glb foils (boatAssetLoader puts FoilArm_* / Daggerboard_* / Rudder_* on group.userData.glbFoils): they take the
// class's own cant / board lift and the helm, and the class's procedural foils are hidden. Visual only.
function glbFoils(group, ap) {
  const g = group.userData.glbFoils;
  if (!g) return null;
  if (!g.ready) {
    for (const o of [...ap.main, ...ap.rudders]) o.visible = false;
    for (const o of g.main) {
      o.userData.rest = o.position.clone();
      o.userData.slide = V(0, 1, 0).applyQuaternion(o.quaternion);   // board: up its (canted) case
      const w = o.children.find((c) => /^FoilWing_/.test(c.name));   // arm: lowered angle from pivot to wing junction
      if (w) o.userData.raise = 20 * PI / 180 - Math.atan2(w.position.y, Math.abs(w.position.z));
    }
    g.ready = true;
  }
  return g;
}
function appendages(p, M, root, opts = {}) {
  // returns { main: [stbdGroup, portGroup], rudders: [] } built from the class foil polylines
  const F = p.foil, sides = F.centre ? [1] : [1, -1], main = [];
  for (const s of sides) {
    const g = new THREE.Group(); g.name = 'foil_' + (s > 0 ? 'stbd' : 'port');
    F.main.forEach((line, li) => {
      for (let i = 0; i < line.length - 1; i++) {
        const a = V(0, line[i][1], line[i][0] * s), b = V(0, line[i + 1][1], line[i + 1][0] * s);
        const m = strip(a, b, F.chords[li][i], F.kinds[li][i] === 'wing' ? F.chords[li][i] * 0.13 : F.chords[li][i] * 0.11, M.foil);
        m.userData.isFoil = true; g.add(m);
      }
    });
    g.position.x = F.x;
    if (opts.pivot) {                          // canting arm: rotate about its pivot (first point of the first line)
      const pv = F.main[0][0], piv = new THREE.Group();
      piv.position.set(F.x, pv[1], pv[0] * s);
      g.position.set(0, -pv[1], -pv[0] * s);
      piv.add(g); root.add(piv); main.push(piv);
    } else { root.add(g); main.push(g); }
  }
  const R = F.rudder, rudders = [];
  for (const s of R.z === 0 ? [1] : [1, -1]) {
    const g = new THREE.Group();
    const blade = strip(V(0, R.yTop, 0), V(0, R.tipY, 0), R.chord, R.chord * 0.1, M.foil); blade.userData.isFoil = true; g.add(blade);
    if (R.elevSpan > 0) { const e = strip(V(0, R.tipY, -R.elevSpan / 2), V(0, R.tipY, R.elevSpan / 2), R.elevChord, R.elevChord * 0.12, M.foil); e.userData.isFoil = true; g.add(e); }
    g.position.set(R.x, 0, R.z * s); root.add(g); rudders.push(g);
  }
  return { main, rudders };
}

function materials() {
  return {
    hullW: mat(0xf1f0ea, { roughness: 0.35 }), hullDark: mat(0x1b2230, { roughness: 0.35, metalness: 0.2 }),
    hullRed: mat(0xb3202a, { roughness: 0.4 }), deck: mat(0xd9d6cc, { roughness: 0.7 }), nonSlip: mat(0x3b4048, { roughness: 0.9 }),
    foil: mat(0x2a2f36, { roughness: 0.3, metalness: 0.3 }), spar: mat(0xb9c0c8, { roughness: 0.3, metalness: 0.7 }),
    carbon: mat(0x22262b, { roughness: 0.35, metalness: 0.3 }),
    sailW: mat(0xf4f3ee, { roughness: 0.8, side: THREE.DoubleSide }), sailGrey: mat(0x8e959c, { roughness: 0.6, side: THREE.DoubleSide }),
    sailDark: mat(0x2c3138, { roughness: 0.5, side: THREE.DoubleSide }), wing: mat(0xe9e9e4, { roughness: 0.45 }),
    logo: mat(0xd2232a, { roughness: 0.7, side: THREE.DoubleSide }), net: mat(0x15181c, { roughness: 0.9, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    suit: mat(0x1f2730, { roughness: 0.8 }), vest: mat(0xe8622c, { roughness: 0.7 }), helmet: mat(0xf2f2f2, { roughness: 0.4 }),
  };
}

// ---------------------------------------------------------------- ILCA 7
function buildIlca(M) {
  const p = BOAT_CLASSES.ilca, H = p.hull, group = new THREE.Group(); group.name = 'class_ilca';
  const hull = new THREE.Mesh(hullGeo({ L: H.length, B: H.beamOverall, D: H.depth, rockerBow: 0.16, rockerStern: 0.03, transom: 0.72, sheerBow: 0.06, sheerStern: -0.02, bowP: 1.7, flat: 0.55 }), M.hullW);
  hull.name = 'hull_ilca'; group.add(hull);
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.05, 0.62), M.nonSlip); cockpit.position.set(-0.75, H.depth - 0.005, 0); cockpit.name = 'cockpit_ilca'; group.add(cockpit);
  const mastX = p.rig.mastX, deck = H.depth + 0.02;
  group.add(rod(V(mastX, deck, 0), V(mastX, p.rig.mastTopY, 0), 0.032, M.spar, 0.022));
  const rig = new THREE.Group(); rig.position.set(mastX, 0, 0); group.add(rig);   // swings with the boom
  const boomY = 1.05;
  rig.add(rod(V(0, boomY, 0), V(-2.75, boomY, 0), 0.03, M.spar));
  rig.add(rod(V(0, deck + 0.25, 0), V(-0.9, boomY, 0), 0.008, M.carbon));            // vang
  const sail = new THREE.Mesh(sailGeo(boomY + 0.03, p.rig.mastTopY - 0.1, 2.7, 0.12, 0.35, 0.09), M.sailW); rig.add(sail);
  const logo = new THREE.Mesh(new THREE.CircleGeometry(0.28, 3), M.logo); logo.position.set(-0.9, 4.9, 0.02); logo.rotation.z = -HALF_PI; rig.add(logo);
  const ap = appendages(p, M, group);
  group.add(rod(V(-2.05, deck + 0.05, 0), V(-1.1, deck + 0.12, 0), 0.016, M.carbon));   // tiller
  const crew = new THREE.Group(); group.add(crew);
  const s = sailor(M); s.position.set(-0.9, deck - 0.05, 0.62); s.rotation.x = 1.05; crew.add(s);   // hiking out
  const st = { side: 1, init: false };
  function update(S) {
    rig.rotation.y = S.sail.mainAngle;
    setTack(sail, Math.sign(S.sail.mainAngle) || 1);
    const side = S.crew.side < 0 ? -1 : 1, k = st.init ? 1 - Math.exp(-(S.dt || 0) / 0.4) : 1; st.init = true;
    st.side += (side - st.side) * k; crew.scale.z = st.side;
    s.rotation.x = (S.crew.mode === 'tramp' ? 0.3 : 1.05);
  }
  return { group, update, ap, helmFigures: [s] };
}

// ---------------------------------------------------------------- AC75
// AC75 / AC40 (canting-arm foiling monohulls). o: hull shape and dressing, crew pods, mast, twin-skin main, jib, crew
// stations (the aft ones are the helms). The glb (manifest classId) replaces the hull; update() cants its FoilArm_*.
function buildArmMono(M, id, o) {
  const p = BOAT_CLASSES[id], H = p.hull, group = new THREE.Group(); group.name = 'class_' + id;
  const hull = new THREE.Mesh(hullGeo({ L: H.length, B: H.beamOverall, D: H.depth, ...o.shape }), M.hullDark);
  hull.name = 'hull_' + id; group.add(hull);
  const ks = H.length / 20.7;   // dressing scaled from the AC75's
  const bustle = new THREE.Mesh(new THREE.BoxGeometry(13 * ks, 0.45 * ks, 0.7 * ks), M.hullDark); bustle.position.set(-2.5 * ks, 0.0, 0); bustle.name = 'hull_bustle'; group.add(bustle);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(14 * ks, 0.18 * ks, H.beamOverall * 0.92), M.hullRed); stripe.position.set(-1.5 * ks, H.depth - 0.25 * ks, 0); stripe.name = 'stripe_' + id; group.add(stripe);
  const deckY = o.deckY ?? H.depth + 0.04;   // o.deckY: the glb's deck at the mast (the AC40's sits well under the class depth)
  for (const s of [1, -1]) for (const x of o.pods.x) {   // crew cockpit pods
    const pod = new THREE.Mesh(new THREE.BoxGeometry(1.8 * ks, 0.06, 0.8 * ks), M.nonSlip); pod.position.set(x, deckY, s * o.pods.z); pod.name = 'pad_' + id; group.add(pod);
  }
  const R = p.rig, mastX = R.mastX;
  group.add(rod(V(mastX, deckY, 0), V(mastX, R.mastTopY, 0), 0.32 * ks, M.carbon, 0.14 * ks));
  const rig = new THREE.Group(); rig.position.set(mastX, 0, 0); group.add(rig);
  const sty = o.sails && SAILS[o.sails];   // styled cloth (AC40), else the plain grey / dark skins
  const ty = deckY + (o.main.tackY ?? 0.1);   // tack height over the deck (the AC40's foot clears the crew pods)
  const fd = o.main.footDrop || 0;
  const gA = sailGeo(ty, R.mastTopY - 0.6 * ks, o.main.foot, o.main.top, o.main.roach, 0.075, { twist: 0.1, footDrop: fd });
  const gB = sailGeo(ty, R.mastTopY - 0.6 * ks, o.main.foot - 0.2 * ks, o.main.top - 0.1 * ks, o.main.roachB ?? o.main.roach * 0.92, 0.075, { twist: 0.1, footDrop: fd });
  const mainA = new THREE.Mesh(gA, sty ? sailMat(sty.main, gA.userData.dims) : M.sailGrey);
  const mainB = new THREE.Mesh(gB, sty ? mainA.material : M.sailDark); mainB.position.z = -0.18 * ks;   // twin skin
  rig.add(mainA, mainB);
  const jTack = V(...o.jib.tack), jHead = V(mastX + 0.2 * ks, o.jib.headY, 0), jClew = V(o.jib.clewX, o.jib.clewY ?? deckY + 0.3 * ks, 0);
  const jib = new THREE.Group(); jib.position.copy(jTack); group.add(jib);
  const jg = jibGeo(jTack, jHead, jClew, 0.1), jibMesh = new THREE.Mesh(jg, sty ? sailMat(sty.jib, jg.userData.dims) : M.sailGrey); jib.add(jibMesh);
  const jibAxis = V().subVectors(jHead, jTack).normalize();
  group.add(rod(jTack, jHead, 0.02, M.carbon));
  const ap = appendages(p, M, group, { pivot: true });
  const crew = new THREE.Group(); group.add(crew);
  const helmFigures = [], helmX = o.crew.x[o.crew.x.length - 1];   // the aft pods: the helmsmen
  const CM = o.crew.dark ? { ...M, vest: M.carbon, helmet: M.hullDark } : M;   // dark kit, black helmets
  for (const x of o.crew.x) for (const z of [o.crew.z, -o.crew.z]) { const s = sailor(CM); s.position.set(x, o.crew.y, z); crew.add(s); if (x === helmX) helmFigures.push(s); }   // on the drawn hull's trench floors
  // cant: raise the windward arm by rotating it about its pivot so the tip comes up and out (≈20° above horizontal)
  const line = p.foil.main[0], tip = line[line.length - 1], piv = line[0];
  const aDown = Math.atan2(tip[1] - piv[1], tip[0] - piv[0]), raise = (20 * PI / 180) - aDown;
  const st = { up: [1, 0], init: false };      // [stbd, port] raise fraction
  function update(S) {
    rig.rotation.y = S.sail.mainAngle;
    const sg = Math.sign(S.sail.mainAngle) || 1; setTack(mainA, sg); setTack(mainB, sg); mainB.position.z = -0.18 * ks * sg;
    jib.quaternion.setFromAxisAngle(jibAxis, S.sail.jibAngle); setTack(jibMesh, Math.sign(S.sail.jibAngle) || 1);
    const side = S.crew.side < 0 ? -1 : 1, k = st.init ? 1 - Math.exp(-(S.dt || 0) / 0.8) : 1; st.init = true;
    const tgt = [side > 0 ? 1 : 0, side > 0 ? 0 : 1];
    for (let i = 0; i < 2; i++) { st.up[i] += (tgt[i] - st.up[i]) * k; ap.main[i].rotation.x = -(i === 0 ? 1 : -1) * raise * st.up[i]; }
    const gf = glbFoils(group, ap);
    if (gf) {
      gf.main.forEach((o, i) => { o.rotation.x = -(i === 0 ? 1 : -1) * (o.userData.raise || raise) * st.up[i]; });
      for (const r of gf.rudders) r.rotation.y = Math.max(-0.6, Math.min(0.6, +S.rudder || 0));
    }
  }
  return { group, update, ap, helmFigures };
}
const buildAc75 = (M) => buildArmMono(M, 'ac75', { shape: { rockerBow: 0.9, rockerStern: 0.12, transom: 0.8, sheerBow: 0.25, sheerStern: -0.1, bowP: 1.6, flat: 0.8 },
  pods: { x: [4.5, 1.5, -1.8, -5.2], z: 1.55 }, main: { foot: 7.6, top: 1.4, roach: 1.2, roachB: 1.1 }, jib: { tack: [12.2, 1.22, 0], headY: 22.5, clewX: 2.6 },
  crew: { x: [-0.2, -2.9, -5.6, -8.3], z: 1.31, y: 1.21 } });
// AC40: build_ac40.py — two crew pods each side (trimmers forward, helms aft), self-tacking J2 on the bow. Deck-sweeping
// square-top twin-skin main (foot ≈ 0.27, head ≈ 0.12 of the 17.9 m luff) and a self-tacker on the reference sheet's
// I 16.22 m / J 4.77 m forestay (build_ac40.py v11); blue / black cloth
const buildAc40 = (M) => buildArmMono(M, 'ac40', { shape: { rockerBow: 0.52, rockerStern: 0.07, transom: 0.8, sheerBow: 0.14, sheerStern: -0.06, bowP: 1.6, flat: 0.8 },
  // deck-sweeper: main tack flush on the 0.94 m deck at the mast, foot dropping ~0.31 m to the aft deck; jib tacked on
  // the 0.99 m foredeck, clew on the 0.95 m deck at x 1.0 (glb deck heights, build_ac40.py v13b reference-sheet profile)
  deckY: 0.94, pods: { x: [-1.3, -3.6], z: 1.0 }, main: { foot: 4.9, top: 2.1, roach: 0.8, tackY: 0.03, footDrop: 0.31 },
  jib: { tack: [5.17, 1.01, 0], headY: 16.9, clewX: 1.0, clewY: 0.97 }, sails: 'ac40',
  crew: { x: [-1.3, -3.6], z: 0.95, y: -0.05, dark: true } });

// ---------------------------------------------------------------- AC50 / F50 / AC72 (wing-sail foiling cats)
// o: drawn hull beam, cross beams, pod, net, wing (front / flap chords), jib corners, crew stations, drawn hull centres
// (hz), board lift up its case. The glb (manifest classId) replaces the hulls; update() then drives its boards / rudders.
function buildWingCat(M, id, o) {
  const p = BOAT_CLASSES[id], H = p.hull, group = new THREE.Group(); group.name = 'class_' + id;
  const hg = hullGeo({ L: H.length, B: o.hullB, D: H.depth, rockerBow: 0.45, rockerStern: 0.1, transom: 0.55, sheerBow: 0.15, sheerStern: -0.1, bowP: 1.3, flat: 0.4 });
  for (const s of [1, -1]) { const h = new THREE.Mesh(hg, M.hullW); h.position.z = s * H.centreZ; h.name = 'hull_' + id; group.add(h); }
  const beamY = H.depth + 0.1;
  for (const x of o.beams) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, H.centreZ * 2), M.carbon); b.position.set(x, beamY, 0); b.name = 'beam_' + id; group.add(b); }
  if (o.pod) {
    const pod = new THREE.Mesh(hullGeo({ L: o.pod.L, B: 0.9, D: 0.6, rockerBow: 0.3, rockerStern: 0.05, transom: 0.4, bowP: 1.5, flat: 0.3 }), M.carbon);
    pod.position.set(o.pod.x, beamY - 0.25, 0); pod.name = 'pod_' + id; group.add(pod);
  }
  const net = new THREE.Mesh(new THREE.PlaneGeometry(o.net.len, H.centreZ * 2 - 1), M.net); net.rotation.x = -HALF_PI; net.position.set(o.net.x, beamY + 0.12, 0); net.name = 'net_' + id; group.add(net);
  const R = p.rig, mastX = R.mastX;
  const W = o.wing, wing = new THREE.Group(); wing.position.set(mastX + W.pivot, 0, 0); group.add(wing);   // rotates about the main element's pivot
  const front = new THREE.Mesh(wingGeo(beamY + 0.4, R.mastTopY, W.c0, W.c1, 0.16), M.wing); wing.add(front);
  const flap = new THREE.Group(); flap.position.set(-W.c0 / 2, 0, 0); wing.add(flap);   // hinge ≈ mid-chord of the front element
  const fy0 = beamY + 0.4, fy1 = R.mastTopY - 0.6, frontC = (y) => W.c0 + (W.c1 - W.c0) * Math.pow((y - fy0) / (R.mastTopY - fy0), 1.2);
  const flapMesh = new THREE.Mesh(wingGeo(fy0, fy1, W.f0, W.f1, 0.10, 12, 16, (v) => W.c0 / 2 - frontC(fy0 + (fy1 - fy0) * v) * 0.92), M.wing); flap.add(flapMesh);
  const jTack = V(o.jib.tackX, beamY + 0.1, 0), jHead = V(mastX + W.pivot, o.jib.headY, 0), jClew = V(o.jib.clewX, beamY + 0.6, 0);
  const jib = new THREE.Group(); jib.position.copy(jTack); group.add(jib);
  const jibMesh = new THREE.Mesh(jibGeo(jTack, jHead, jClew, 0.09), M.sailW); jib.add(jibMesh);
  const jibAxis = V().subVectors(jHead, jTack).normalize();
  group.add(rod(jTack, jHead, 0.015, M.carbon));
  const ap = appendages(p, M, group), hz = o.hz;   // hz: drawn hull centres
  for (const r of ap.rudders) r.position.z = Math.sign(r.position.z) * hz;
  const crew = new THREE.Group(); group.add(crew);
  const helmFigures = [], helmX = o.crewX[o.crewX.length - 1];
  for (const x of o.crewX) { const s = sailor(M); s.position.set(x, o.crewY, hz); crew.add(s); if (x === helmX) helmFigures.push(s); }   // on the trench floor (aft: the helmsman)
  const st = { up: [1, 0], side: 1, init: false, gw: null, look: 0 };
  function update(S) {
    const a = S.sail.mainAngle, sg = Math.sign(a) || 1;
    wing.rotation.y = a * 0.85; flap.rotation.y = a * 0.25 + sg * 0.12;   // flap cambered to leeward
    // o.glbWing: the glb carries the wing (Pivot_Mast, its flaps Mast_Flap_*) and the jib; turn its wing the same way
    if (o.glbWing && !st.gw && st.look++ % 30 === 0) {
      const pm = group.getObjectByName('Pivot_Mast');
      if (pm) {
        const flaps = []; pm.traverse((c) => { if (/^Mast_Flap_/.test(c.name)) flaps.push({ f: c, q: c.quaternion.clone() }); });
        st.gw = { pm, q: pm.quaternion.clone(), flaps, qa: new THREE.Quaternion() };
        wing.visible = false; jib.visible = false;
      }
    }
    if (st.gw) {
      st.gw.pm.quaternion.copy(st.gw.q).multiply(st.gw.qa.setFromAxisAngle(UP, a * 0.85));
      for (const f of st.gw.flaps) f.f.quaternion.copy(f.q).multiply(st.gw.qa.setFromAxisAngle(UP, a * 0.25 + sg * 0.12));
    }
    jib.quaternion.setFromAxisAngle(jibAxis, S.sail.jibAngle); setTack(jibMesh, Math.sign(S.sail.jibAngle) || 1);
    const side = S.crew.side < 0 ? -1 : 1, dt = S.dt || 0, k = st.init ? 1 - Math.exp(-dt / 0.8) : 1; st.init = true;
    st.side += (side - st.side) * (st.init ? 1 - Math.exp(-dt / 0.5) : 1); crew.scale.z = st.side;
    const tgt = [side > 0 ? 1 : 0, side > 0 ? 0 : 1];
    for (let i = 0; i < 2; i++) { st.up[i] += (tgt[i] - st.up[i]) * k; ap.main[i].position.y = o.lift * st.up[i]; }   // board pulled up its case
    const gf = glbFoils(group, ap);
    if (gf) {
      gf.main.forEach((b, i) => { b.position.copy(b.userData.rest).addScaledVector(b.userData.slide, o.lift * st.up[i]); });
      for (const r of gf.rudders) r.rotation.y = Math.max(-0.6, Math.min(0.6, +S.rudder || 0));
    }
  }
  return { group, update, ap, helmFigures };
}
const buildAc50 = (M) => buildWingCat(M, 'ac50', { hullB: 0.95, beams: [2.6, -4.2], pod: { L: 5.5, x: 3.4 }, net: { len: 6.6, x: -0.8 },
  wing: { pivot: 0.8, c0: 3.2, c1: 1.1, f0: 2.0, f1: 0.7 }, jib: { tackX: 6.0, headY: 16.5, clewX: 1.6 },
  crewX: [0.6, -0.4, -2.1, -3.8, -4.9], crewY: 0.79, hz: 3.835, lift: 2.4, glbWing: true });   // the glb carries the wing and jib
// F50: build_f50.py — beams x 1.55 / −6.35, T-foil boards, crew in the windward hull's recessed pods (driver aft)
const buildF50 = (M) => buildWingCat(M, 'f50', { hullB: 0.92, beams: [1.55, -6.35], pod: null, net: { len: 7.3, x: -2.4 },
  wing: { pivot: 0.8, c0: 3.2, c1: 1.1, f0: 2.0, f1: 0.7 }, jib: { tackX: 6.6, headY: 16.8, clewX: 1.9 },
  crewX: [0.4, -1.2, -2.15, -4.35, -5.4], crewY: 0.79, hz: 3.94, lift: 2.4, glbWing: true });
// AC72: build_ac72.py — beams x 0.7 / −8.8, L boards at x −0.75, four grinding pedestals per hull (x −7.35 … −3.15),
// the helmsman aft at the wheel; 40 m wing with an 8.5 m chord
const buildAc72 = (M) => buildWingCat(M, 'ac72', { hullB: 1.4, beams: [0.7, -8.8], pod: { L: 7.5, x: 4.6 }, net: { len: 8.5, x: -4.0 },
  wing: { pivot: 1.3, c0: 5.2, c1: 1.8, f0: 3.3, f1: 1.2 }, jib: { tackX: 9.5, headY: 27.0, clewX: 3.0 },
  crewX: [1.2, -1.6, -3.15, -4.55, -5.95, -7.35, -9.2], crewY: 1.2, hz: 6.3, lift: 3.5, glbWing: true });

// ---------------------------------------------------------------- Hobie 16
// Procedural stand-in; the glb from scripts/boat-pipeline/build_hobie-16.py (manifest classId 'hobie16') replaces the
// hulls, frame and tramp (boatAssetLoader.attachClassHulls), and update() then turns its Pivot_Mast with the main
// (rotating mast, boom on it) and its Pivot_Rudder_* with the helm, hiding the drawn mast, boom and rudders.
function buildHobie16(M) {
  const p = BOAT_CLASSES.hobie16, H = p.hull, R = p.rig, group = new THREE.Group(); group.name = 'class_hobie16';
  const hg = hullGeo({ L: H.length, B: 0.40, D: H.depth, rockerBow: 0.45, rockerStern: 0.185, transom: 0.8, sheerBow: 0.21, sheerStern: 0.085, bowP: 1.6, flat: 0.45 });
  for (const s of [1, -1]) { const h = new THREE.Mesh(hg, M.hullW); h.position.z = s * H.centreZ; h.name = 'hull_hobie16'; group.add(h); }
  const frameY = H.tramY - 0.01;
  for (const x of H.crossbarX) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, H.centreZ * 2 + 0.06), M.carbon); b.position.set(x, frameY, 0); b.name = 'frame_hobie16'; group.add(b); }
  for (const s of [1, -1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(H.crossbarX[0] - H.crossbarX[1], 0.06, 0.05), M.carbon); r.position.set((H.crossbarX[0] + H.crossbarX[1]) / 2, frameY, s * H.centreZ); r.name = 'frame_hobie16'; group.add(r); }
  const tramp = new THREE.Mesh(new THREE.PlaneGeometry(H.crossbarX[0] - H.crossbarX[1] - 0.08, H.centreZ * 2 - 0.06), M.net);
  tramp.rotation.x = -HALF_PI; tramp.position.set((H.crossbarX[0] + H.crossbarX[1]) / 2, H.tramY, 0); tramp.name = 'tramp_hobie16'; group.add(tramp);
  // raked rotating mast: the rig turns about the mast axis
  const rake = 4 * PI / 180, mastL = (R.mastTopY - R.mastBaseY) / Math.cos(rake);
  const raked = new THREE.Group(); raked.position.set(R.mastX, R.mastBaseY, 0); raked.rotation.z = rake; group.add(raked);
  const rig = new THREE.Group(); raked.add(rig);
  const mast = rod(V(0, 0, 0), V(0, mastL, 0), 0.04, M.carbon, 0.03); rig.add(mast);
  const boomY = 0.5, boom = rod(V(0, boomY, 0), V(-2.55, boomY, 0), 0.035, M.carbon); rig.add(boom);
  const sg = sailGeo(boomY + 0.03, mastL - 0.1, 2.5, 0.3, 0.55, 0.09), sail = new THREE.Mesh(sg, sailMat(SAILS.hobie16.main, sg.userData.dims)); rig.add(sail);
  const hounds = 5.8, jTack = V(2.35, 0.75, 0), jHead = V(R.mastX - hounds * Math.sin(rake), R.mastBaseY + hounds * Math.cos(rake), 0), jClew = V(0.7, 1.15, 0);
  const jib = new THREE.Group(); jib.position.copy(jTack); group.add(jib);
  const jg = jibGeo(jTack, jHead, jClew, 0.09), jibMesh = new THREE.Mesh(jg, sailMat(SAILS.hobie16.jib, jg.userData.dims)); jib.add(jibMesh);
  const jibAxis = V().subVectors(jHead, jTack).normalize();
  group.add(rod(jTack, jHead, 0.006, M.carbon));                                         // forestay
  for (const s of [1, -1]) group.add(rod(V(-0.2, H.tramY, s * (H.centreZ + 0.05)), jHead, 0.005, M.carbon));   // shrouds
  const ap = appendages(p, M, group);
  for (const g of ap.main) g.visible = false;                                            // hull lateral plane: physics only
  const crew = new THREE.Group(); group.add(crew);
  const s = sailor(M); s.position.set(-0.6, H.tramY, 1.0); crew.add(s);
  const st = { side: 1, init: false, glb: null, look: 0 };
  function update(S) {
    const a = S.sail.mainAngle;
    rig.rotation.y = a; setTack(sail, Math.sign(a) || 1);
    jib.quaternion.setFromAxisAngle(jibAxis, S.sail.jibAngle); setTack(jibMesh, Math.sign(S.sail.jibAngle) || 1);
    const side = S.crew.side < 0 ? -1 : 1, k = st.init ? 1 - Math.exp(-(S.dt || 0) / 0.4) : 1; st.init = true;
    st.side += (side - st.side) * k; crew.scale.z = st.side;
    const mode = S.crew.mode;
    s.rotation.x = (mode === 'trapeze' ? 1.45 : mode === 'tramp' ? 0.3 : 1.05);
    s.position.z = mode === 'trapeze' ? 1.25 : 1.0;
    if (!st.glb && st.look++ % 30 === 0) {
      const m = group.getObjectByName('Pivot_Mast');
      if (m) {
        st.glb = { mast: m, q: m.quaternion.clone(), qa: new THREE.Quaternion(),
          rudders: ['Pivot_Rudder_Port', 'Pivot_Rudder_Stbd'].map((n) => group.getObjectByName(n)).filter(Boolean) };
        mast.visible = boom.visible = false;
        if (st.glb.rudders.length) for (const r of ap.rudders) r.visible = false;
        const pb = group.getObjectByName('Pivot_Boom');   // main onto the glb boom / mast
        if (pb) hangSail(group, sail, pb, m, { topY: R.mastTopY - 0.12, foot: 2.5, top: 0.3, roach: 0.55, style: SAILS.hobie16.main });
      }
    }
    if (st.glb) {
      st.glb.mast.quaternion.copy(st.glb.q).multiply(st.glb.qa.setFromAxisAngle(UP, a));
      for (const r of st.glb.rudders) r.rotation.y = clamp(+S.rudder || 0, -0.6, 0.6);
    }
  }
  return { group, update, ap, helmFigures: [s] };
}

// ---------------------------------------------------------------- Nacra 17 (foiling cat)
// Hobie 16 layout (twin hulls, beams, tramp, raked rotating mast) with the class's curved boards and T-foil rudders drawn
// from the profile. When the glb arrives its Daggerboard_* / rudder pivots take over (glbFoils), and its mast / boom pivots
// swing with the main.
function buildNacra17(M) {
  const p = BOAT_CLASSES.nacra17, H = p.hull, R = p.rig, group = new THREE.Group(); group.name = 'class_nacra17';
  const hg = hullGeo({ L: H.length, B: 0.36, D: H.depth, rockerBow: 0.25, rockerStern: 0.12, transom: 0.75, sheerBow: 0.12, sheerStern: 0.05, bowP: 1.3, flat: 0.4 });
  for (const s of [1, -1]) { const h = new THREE.Mesh(hg, M.hullW); h.position.z = s * H.centreZ; h.name = 'hull_nacra17'; group.add(h); }
  const frameY = H.tramY - 0.01;
  for (const x of H.crossbarX) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, H.centreZ * 2 + 0.06), M.carbon); b.position.set(x, frameY, 0); b.name = 'frame_nacra17'; group.add(b); }
  const tramp = new THREE.Mesh(new THREE.PlaneGeometry(H.crossbarX[0] - H.crossbarX[1] - 0.08, H.centreZ * 2 - 0.06), M.net);
  tramp.rotation.x = -HALF_PI; tramp.position.set((H.crossbarX[0] + H.crossbarX[1]) / 2, H.tramY, 0); tramp.name = 'tramp_nacra17'; group.add(tramp);
  const rake = 3 * PI / 180, mastL = (R.mastTopY - R.mastBaseY) / Math.cos(rake);
  const raked = new THREE.Group(); raked.position.set(R.mastX, R.mastBaseY, 0); raked.rotation.z = rake; group.add(raked);
  const rig = new THREE.Group(); raked.add(rig);
  const mast = rod(V(0, 0, 0), V(0, mastL, 0), 0.04, M.carbon, 0.025); rig.add(mast);
  const boomY = 0.15, boom = rod(V(0, boomY, 0), V(-2.3, boomY, 0), 0.03, M.carbon); rig.add(boom);
  const sg = sailGeo(boomY + 0.03, mastL - 0.1, 2.3, 0.7, 0.5, 0.09), sail = new THREE.Mesh(sg, sailMat(SAILS.nacra17.main, sg.userData.dims)); rig.add(sail);
  const hounds = 6.6, jTack = V(2.2, 0.62, 0), jHead = V(R.mastX - hounds * Math.sin(rake), R.mastBaseY + hounds * Math.cos(rake), 0), jClew = V(0.45, 1.0, 0);
  const jib = new THREE.Group(); jib.position.copy(jTack); group.add(jib);
  const jg = jibGeo(jTack, jHead, jClew, 0.09), jibMesh = new THREE.Mesh(jg, sailMat(SAILS.nacra17.jib, jg.userData.dims)); jib.add(jibMesh);
  const jibAxis = V().subVectors(jHead, jTack).normalize();
  group.add(rod(jTack, jHead, 0.005, M.carbon));
  for (const s of [1, -1]) group.add(rod(V(-0.1, H.tramY, s * (H.centreZ + 0.05)), jHead, 0.004, M.carbon));
  const ap = appendages(p, M, group);
  const crew = new THREE.Group(); group.add(crew);
  const sailors = [sailor(M), sailor(M)]; sailors[0].position.set(-0.4, H.tramY, 1.0); sailors[1].position.set(-1.3, H.tramY, 1.0); for (const s of sailors) crew.add(s);
  const st = { side: 1, init: false, glb: null, look: 0 };
  function update(S) {
    const a = S.sail.mainAngle;
    rig.rotation.y = a; setTack(sail, Math.sign(a) || 1);
    jib.quaternion.setFromAxisAngle(jibAxis, S.sail.jibAngle); setTack(jibMesh, Math.sign(S.sail.jibAngle) || 1);
    const side = S.crew.side < 0 ? -1 : 1, k = st.init ? 1 - Math.exp(-(S.dt || 0) / 0.4) : 1; st.init = true;
    st.side += (side - st.side) * k; crew.scale.z = st.side;
    const mode = S.crew.mode;
    for (const s of sailors) { s.rotation.x = (mode === 'trapeze' ? 1.45 : mode === 'tramp' ? 0.3 : 1.05); s.position.z = mode === 'trapeze' ? H.centreZ + 0.9 : H.centreZ; }
    glbFoils(group, ap);                                    // glb boards / rudders replace the drawn ones once loaded
    const rud = clamp(+S.rudder || 0, -0.6, 0.6);
    for (const r of ap.rudders) r.rotation.y = rud;
    if (!st.glb && st.look++ % 30 === 0) {
      const m = group.getObjectByName('Pivot_Mast');
      if (m) {
        st.glb = { mast: m, q: m.quaternion.clone(), qa: new THREE.Quaternion(),
          rudders: ['Pivot_Rudder_Port', 'Pivot_Rudder_Stbd'].map((n) => group.getObjectByName(n)).filter(Boolean) };
        mast.visible = boom.visible = false;
        if (st.glb.rudders.length) for (const r of ap.rudders) r.visible = false;
        const pb = group.getObjectByName('Pivot_Boom');   // main onto the glb boom (its foot was hanging below it)
        if (pb) hangSail(group, sail, pb, m, { topY: R.mastTopY - 0.15, foot: 2.3, top: 0.7, roach: 0.5, style: SAILS.nacra17.main });
      }
    }
    if (st.glb) {
      st.glb.mast.quaternion.copy(st.glb.q).multiply(st.glb.qa.setFromAxisAngle(UP, a));
      for (const r of st.glb.rudders) r.rotation.y = rud;
    }
  }
  return { group, update, ap, helmFigures: [sailors[1]] };   // the aft sailor steers
}

// ---------------------------------------------------------------- soft-rig monohulls (49er, 18ft skiff, J-class)
// One builder from the class profile plus a few drawing options: procedural hull (hidden when the glb arrives), wings or
// racks, mast, boom + main (swing with the main angle), jib, the class's own keel / board and rudder, and n sailors who
// move between centreline, wing / rail and the wire. When the glb is attached its Pivot_Boom swings with the main,
// Pivot_Rudder turns with the helm, and the procedural spars and rudder hide (as the Hobie 16 does with its mast).
function buildSoftMono(M, id, o) {
  const p = BOAT_CLASSES[id], H = p.hull, R = p.rig, group = new THREE.Group(); group.name = 'class_' + id;
  const hull = new THREE.Mesh(hullGeo({ L: o.loa, B: H.beamOverall, D: H.depth, ...o.shape }), o.hullMat ? M[o.hullMat] : M.hullW);
  hull.position.x = o.hullX || 0; hull.name = 'hull_' + id; group.add(hull);
  const deck = H.deckY;
  if (o.rack) {                                       // wings / racks: a flat deck out to rack each side
    for (const sd of [1, -1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(o.rack.len, 0.04, o.rack.out - H.beamOverall / 2), o.rack.net ? M.net : M.deck);
      w.position.set(o.rack.x, deck + 0.02, sd * (H.beamOverall / 2 + (o.rack.out - H.beamOverall / 2) / 2)); w.name = 'rack_' + id; group.add(w);
      const rail = rod(V(o.rack.x - o.rack.len / 2, deck + 0.03, sd * o.rack.out), V(o.rack.x + o.rack.len / 2, deck + 0.03, sd * o.rack.out), 0.02, M.carbon);
      rail.name = 'rack_' + id; group.add(rail);
    }
  }
  const mast = rod(V(R.mastX, R.mastBaseY, 0), V(R.mastX, R.mastTopY, 0), o.mastR, M[o.sparMat || 'carbon'], o.mastR * 0.7); group.add(mast);
  const rig = new THREE.Group(); rig.position.set(R.mastX, 0, 0); group.add(rig);   // swings with the main
  const boom = rod(V(0, o.boomY, 0), V(-o.boomLen, o.boomY + (o.boomRise || 0), 0), o.mastR * 0.8, M[o.sparMat || 'carbon']); rig.add(boom);
  const sty = o.sails && SAILS[o.sails];   // styled cloth, else the plain class colour
  const sg = sailGeo(o.boomY + o.mastR, R.mastTopY - o.headDrop, o.boomLen * 0.98, o.topChord, o.roach, 0.09);
  const sail = new THREE.Mesh(sg, sty ? sailMat(sty.main, sg.userData.dims) : M[o.sailMat || 'sailW']); rig.add(sail);
  const jTack = V(...o.jib.tack), jHead = V(...o.jib.head), jClew = V(...o.jib.clew);
  const jib = new THREE.Group(); jib.position.copy(jTack); group.add(jib);
  const jg = jibGeo(jTack, jHead, jClew, 0.09), jibMesh = new THREE.Mesh(jg, sty ? sailMat(sty.jib, jg.userData.dims) : M[o.sailMat || 'sailW']); jib.add(jibMesh);
  const jibAxis = V().subVectors(jHead, jTack).normalize();
  group.add(rod(jTack, jHead, o.mastR * 0.15, M.carbon));                                 // forestay
  const ap = appendages(p, M, group);
  const crew = new THREE.Group(); group.add(crew);
  const sailors = [];
  for (let i = 0; i < o.crewN; i++) { const s = sailor(M, o.crewScale || 1); s.position.set(o.crewX0 - i * o.crewDX, deck, 0.5); crew.add(s); sailors.push(s); }
  const st = { side: 1, init: false, glb: null, look: 0 };
  function update(S) {
    const a = S.sail.mainAngle;
    rig.rotation.y = a; setTack(sail, Math.sign(a) || 1);
    jib.quaternion.setFromAxisAngle(jibAxis, S.sail.jibAngle); setTack(jibMesh, Math.sign(S.sail.jibAngle) || 1);
    const side = S.crew.side < 0 ? -1 : 1, k = st.init ? 1 - Math.exp(-(S.dt || 0) / 0.4) : 1; st.init = true;
    st.side += (side - st.side) * k; crew.scale.z = st.side;
    // crew out as far as the physics puts them (lever), on the wire past the rack / wing edge, else sitting or hiking
    const mode = S.crew.mode, lv = Number.isFinite(S.crew.lever) ? S.crew.lever : 1;
    for (const s of sailors) {
      s.position.z = Math.max(0.3, Math.min(lv, (o.rack ? o.rack.out : H.beamOverall / 2) + (mode === 'trapeze' ? 1.0 : 0.2)));
      s.rotation.x = (mode === 'trapeze' && lv > (o.rack ? o.rack.out : H.beamOverall / 2) ? 1.45 : lv < 0.6 ? 0.2 : mode === 'tramp' ? 0.3 : 1.05);
    }
    if (!st.glb && st.look++ % 30 === 0) {
      const pm = group.getObjectByName('Pivot_Mast'), pb = group.getObjectByName('Pivot_Boom');
      const prs = ['Pivot_Rudder', 'Pivot_Rudder_Port', 'Pivot_Rudder_Stbd'].map((n) => group.getObjectByName(n)).filter(Boolean), pr = prs[0];
      const pk = o.keelCant ? group.getObjectByName('Pivot_Keel') : null;
      if (pm || pb || pr) {
        st.glb = { boom: pb, q: pb ? pb.quaternion.clone() : null, qa: new THREE.Quaternion(),
          rudders: prs.map((r) => ({ r, q: r.quaternion.clone() })), rqa: new THREE.Quaternion(), keel: pk, kq: pk ? pk.quaternion.clone() : null, kqa: new THREE.Quaternion() };
        if (pm) mast.visible = false;
        if (pb) boom.visible = false;
        if (pr) for (const r of ap.rudders) r.visible = false;
        if (o.glbHasKeel && (pm || pr)) for (const g of ap.main) g.visible = false;   // the glb hull carries its own keel
        if (sty && pb) hangSail(group, sail, pb, pm || pb, { topY: R.mastTopY - o.headDrop, foot: o.boomLen * 0.98, top: o.topChord, roach: o.roach, style: sty.main });
      }
    }
    if (st.glb) {
      if (st.glb.boom) st.glb.boom.quaternion.copy(st.glb.q).multiply(st.glb.qa.setFromAxisAngle(UP, a));
      st.glb.rqa.setFromAxisAngle(UP, clamp(+S.rudder || 0, -0.6, 0.6));
      for (const g of st.glb.rudders) g.r.quaternion.copy(g.q).multiply(st.glb.rqa);
      if (st.glb.keel) {   // canting keel: the physics' crew lever is the cant (o.keelCant.lever at o.keelCant.deg), bulb to windward
        const cant = clamp((Number.isFinite(S.crew.lever) ? S.crew.lever : 0) / o.keelCant.lever, 0, 1) * o.keelCant.deg * PI / 180;
        st.glb.keel.quaternion.copy(st.glb.kq).multiply(st.glb.kqa.setFromAxisAngle(V(1, 0, 0), -st.side * cant));
      }
    }
    for (const r of ap.rudders) r.rotation.y = clamp(+S.rudder || 0, -0.6, 0.6);
  }
  // the helm: the aft-most sailor on dinghies; none drawn at a keelboat's wheel (o.helmFigure: false)
  return { group, update, ap, helmFigures: o.helmFigure === false || !sailors.length ? [] : [sailors[sailors.length - 1]] };
}
const build49er = (M) => buildSoftMono(M, '49er', {
  loa: 4.99, shape: { rockerBow: 0.18, rockerStern: 0.02, transom: 0.92, sheerBow: 0.05, sheerStern: 0, bowP: 1.4, flat: 0.75 },
  rack: { x: -0.7, len: 2.2, out: 1.45 }, mastR: 0.035, boomY: 1.0, boomLen: 2.6, headDrop: 0.1, topChord: 0.9, roach: 0.35,
  jib: { tack: [2.35, 0.55, 0], head: [0.62, 6.1, 0], clew: [0.85, 0.95, 0] }, crewN: 2, crewX0: -0.3, crewDX: 0.75, sails: '49er',
});
const buildSkiff18 = (M) => buildSoftMono(M, 'skiff18', {
  loa: 5.49, shape: { rockerBow: 0.2, rockerStern: 0.02, transom: 0.9, sheerBow: 0.08, sheerStern: 0, bowP: 1.5, flat: 0.7 },
  rack: { x: -0.6, len: 2.6, out: 2.1, net: true }, mastR: 0.045, boomY: 1.05, boomLen: 3.3, headDrop: 0.15, topChord: 1.0, roach: 0.5,
  jib: { tack: [2.65, 0.75, 0], head: [0.32, 7.6, 0], clew: [1.0, 1.05, 0] }, crewN: 3, crewX0: 0.2, crewDX: 0.75, sails: 'skiff18',
});
// Persico 69F: build_persico-69f.py — racks along the aft 57 % (x −3.23 … 0.50, ±1.79), square-top main on an 11 m
// mast (gooseneck 1.05 m up, 3.43 m boom), jib tacked at the stem; three crew sitting out on the racks, helm aft
const buildPersico69f = (M) => buildSoftMono(M, 'persico69f', {
  loa: 6.9, shape: { rockerBow: 0.15, rockerStern: 0.04, transom: 0.9, sheerBow: 0.12, sheerStern: 0, bowP: 1.4, flat: 0.7 },
  rack: { x: -1.37, len: 3.73, out: 1.79 }, mastR: 0.06, boomY: 1.61, boomLen: 3.43, headDrop: 0.1, topChord: 1.5, roach: 0.6,
  jib: { tack: [3.4, 0.75, 0], head: [0.4, 9.1, 0], clew: [1.0, 1.05, 0] }, crewN: 3, crewX0: -0.6, crewDX: 0.8, glbHasKeel: true,   // the glb has its V foils and board
});
// Gitana 17: build_gitana-17.py — 35 m wing mast at x 4.2, boom 4.74 m up the mast, J tacked at the main bow; the glb
// carries the floats, arms, L foils and board (glbHasKeel); six crew in the central cockpit, helm at its aft end
const buildGitana17 = (M) => buildSoftMono(M, 'gitana17', {
  loa: 32.0, hullMat: 'hullDark', shape: { rockerBow: 1.6, rockerStern: 0.3, transom: 0.7, sheerBow: 0.4, sheerStern: 0.1, bowP: 1.5, flat: 0.5 },
  mastR: 0.45, boomY: 5.5, boomLen: 9.0, headDrop: 0.6, topChord: 2.6, roach: 2.0, sailMat: 'sailDark',
  jib: { tack: [15.6, 3.6, 0], head: [5.0, 33.0, 0], clew: [6.4, 4.6, 0] }, crewN: 6, crewX0: 0.5, crewDX: 1.1, glbHasKeel: true,
});
// Corsair F27: build_corsair-f27.py — rotating 11 m spar at x 1.62, gooseneck 0.46 m up, 3.95 m boom, hounds 10.06 m up;
// the glb carries the floats, akas, nets, board and kick-up rudder (glbHasKeel); two crew, helm at the tiller aft
const buildCorsairF27 = (M) => buildSoftMono(M, 'corsairF27', {
  loa: 8.25, shape: { rockerBow: 0.3, rockerStern: 0.1, transom: 0.6, sheerBow: 0.2, sheerStern: 0, bowP: 1.5, flat: 0.4 },
  mastR: 0.08, boomY: 2.2, boomLen: 3.95, headDrop: 0.15, topChord: 0.6, roach: 0.5,
  jib: { tack: [4.12, 1.46, 0], head: [1.75, 11.8, 0], clew: [1.25, 1.95, 0] }, crewN: 2, crewX0: -2.2, crewDX: 0.9, glbHasKeel: true, sails: 'corsairF27',
});
const buildJclass = (M) => buildSoftMono(M, 'jclass', {
  loa: 41.2, hullX: 0.0, hullMat: 'hullDark',
  shape: { rockerBow: 3.0, rockerStern: 2.4, transom: 0.2, sheerBow: 0.9, sheerStern: 0.45, bowP: 1.8, flat: 0.35 },
  mastR: 0.42, sparMat: 'carbon', boomY: 4.25, boomLen: 20.5, boomRise: 0.9, headDrop: 0.6, topChord: 1.4, roach: 2.5,
  jib: { tack: [18.3, 3.6, 0], head: [3.3, 44.0, 0], clew: [0.6, 4.6, 0] }, crewN: 6, crewScale: 1, crewX0: 4, crewDX: 2.6, glbHasKeel: true, helmFigure: false,
});

const buildImoca = (M) => buildSoftMono(M, 'imoca', {
  loa: 18.28, hullMat: 'hullDark', shape: { rockerBow: 1.4, rockerStern: 0.3, transom: 0.95, sheerBow: 0.25, sheerStern: 0.05, bowP: 1.2, flat: 0.8 },
  mastR: 0.22, boomY: 3.2, boomLen: 7.6, headDrop: 0.4, topChord: 1.6, roach: 1.2, sailMat: 'sailDark',
  jib: { tack: [9.1, 2.3, 0], head: [-0.4, 26.0, 0], clew: [-0.6, 3.0, 0] }, crewN: 1, crewX0: -5.5, crewDX: 0, glbHasKeel: true, sails: 'imoca',
  keelCant: { lever: 2.65, deg: 38 },
});

// ---------------------------------------------------------------- helm's eye (first-person camera)
// Where each class is steered from, in the boat frame (+x bow, +z = WINDWARD here; origin keel line midships):
//  x / rail: the helm station and the windward edge (rail, rack or hull) the posture is measured from
//  pose:     'sit'  dinghies and cats: sit / hike / wire from the physics crew mode and hike fraction
//            'stand' / 'seat': fixed stations (wheel, pod, cockpit side)
//  eyeH:     standing eye height above the sole;  dip / lee: gaze, degrees below the horizon and toward the leeward bow
// Stations: J-class helm cockpit aft of the wheel (build_j-class.py COCKPITS.helm, wheel x −14.6), IMOCA aft cockpit sole
// inside the coaming (build_imoca.py X_COCKPIT −5.1 … transom, COCKPIT_HALF 1.58), AC75 aft crew pods, AC50
// windward hull trench aft, skiffs and dinghies at the aft end of the rack / side deck, cats on the windward hull aft.
// The deck height under the station is ray-cast from the model actually drawn (glb or procedural), so the eye sits on it.
const HELM = {
  hobie16: { x: -1.15, rail: 1.20, pose: 'sit', wire: true, dip: 7, lee: 10 },
  nacra17: { x: -1.35, rail: 1.30, pose: 'sit', wire: true, dip: 7, lee: 10 },
  corsairF27: { x: -3.1, rail: 0.62, pose: 'sit', wire: false, dip: 7, lee: 10 },   // windward cockpit edge at the tiller
  ilca: { x: -0.85, rail: 0.64, pose: 'sit', wire: false, dip: 7, lee: 10 },
  '49er': { x: -1.10, rail: 1.42, pose: 'sit', wire: true, dip: 7, lee: 10 },
  skiff18: { x: -1.35, rail: 2.05, pose: 'sit', wire: true, dip: 7, lee: 10 },
  persico69f: { x: -2.2, rail: 1.79, pose: 'sit', wire: false, dip: 7, lee: 10 },   // aft end of the windward rack
  imoca: { x: -7.8, rail: 1.30, pose: 'stand', eyeH: 1.62, dip: 5, lee: 6 },
  gitana17: { x: -5.0, rail: 1.0, pose: 'stand', eyeH: 1.55, dip: 4, lee: 6 },   // aft end of the central cockpit   // standing in the aft cockpit, eye over the coachroof
  jclass: { x: -15.5, rail: 0.95, pose: 'stand', eyeH: 1.62, dip: 5, lee: 6 },
  ac75: { x: -8.3, rail: 1.31, pose: 'stand', eyeH: 1.50, dip: 5, lee: 6 },
  ac40: { x: -3.6, rail: 0.95, pose: 'stand', eyeH: 1.50, dip: 5, lee: 6 },   // helm pod aft (build_ac40.py)
  ac50: { x: -4.7, rail: 3.835, pose: 'stand', eyeH: 1.50, dip: 5, lee: 6 },
  f50: { x: -5.2, rail: 3.94, pose: 'stand', eyeH: 1.50, dip: 5, lee: 6 },   // driver's pod, windward hull aft (build_f50.py)
  ac72: { x: -9.2, rail: 6.3, pose: 'stand', eyeH: 1.62, dip: 5, lee: 6 },    // wheel aft of the pedestals, windward hull (build_ac72.py)
};
// posture offsets from the deck at the station: [outboard of the rail, above the deck]
const POSTURE = {
  cross: [-0.25, 0.85],   // crouched, crossing the boat in a tack
  sit: [-0.15, 0.82],     // sitting on the side deck / hull, upright
  hike: [0.55, 0.55],     // hips on the rail, leaning ~50° out
  wire: [1.50, 0.50],     // feet on the rail, near horizontal on the trapeze
  seat: [0.0, 0.82],
};
const DECK_PART = /^(hull|rack|cockpit|pad|pod|net|tramp|frame|beam|Hull|Deck|Foredeck|Coachroof|Wings|WingTramps|Trampoline|Frame|Cockpit|CaseTrunk)/;
const _ray = new THREE.Raycaster(), _ro = V(), _rd = V(), _inv = new THREE.Matrix4();

function isDeckMesh(o, top) {
  if (!o.isMesh || !o.visible) return false;
  for (let q = o; q && q !== top; q = q.parent) { if (!q.visible) return false; if (DECK_PART.test(q.name)) return true; }
  return false;
}
// highest deck / sole surface under (x, z) in the class frame (null: nothing drawn there)
function deckAt(group, x, z) {
  group.updateWorldMatrix(true, true);
  const meshes = [];
  group.traverse((o) => { if (isDeckMesh(o, group)) meshes.push(o); });
  _ro.set(x, 80, z).applyMatrix4(group.matrixWorld);
  _rd.set(0, -1, 0).transformDirection(group.matrixWorld);
  _ray.set(_ro, _rd); _ray.far = 200;
  const hit = _ray.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  _inv.copy(group.matrixWorld).invert();
  return hit.point.clone().applyMatrix4(_inv).y;
}

// eye (boat frame, + gaze) for a class model; out: { eye: Vector3, dip, lee, ok }
export function classHelmEye(id, model, S, out) {
  const H = HELM[id];
  if (!H || !model) { out.ok = false; return out; }
  const st = model.helmState || (model.helmState = { side: 1, init: false, deck: {} });
  const side = S.crew && S.crew.side < 0 ? -1 : 1, dt = S.dt || 0;
  st.side = st.init ? st.side + (side - st.side) * (1 - Math.exp(-dt / 0.6)) : side; st.init = true;   // crosses in ~1.5 s
  // deck under the station: re-cast whenever the drawn model changes (the glb arrives after the procedural one)
  const glb = model.group.children.some((c) => /^boatGLB\./.test(c.name));
  if (st.deck.glb !== glb) st.deck = { glb };
  const p = BOAT_CLASSES[id], key = H.pose === 'sit' ? H.rail - 0.1 : H.rail;
  if (!(key in st.deck)) st.deck[key] = deckAt(model.group, H.x, key);
  const deck = Number.isFinite(st.deck[key]) ? st.deck[key] : p.hull.deckY;
  // posture
  let off;
  if (H.pose === 'stand') off = [0, H.eyeH];
  else if (H.pose === 'seat') off = POSTURE.seat;
  else {
    const mode = S.crew && S.crew.mode, full = mode === 'trapeze' ? (H.wire ? POSTURE.wire : POSTURE.hike) : mode === 'hike' ? POSTURE.hike : POSTURE.sit;
    const lev = p.crew && p.crew.lever ? p.crew.lever[mode] : 0;
    // auto-hiking classes (ILCA, skiffs) hike only as far as the physics asks: blend from sitting by the hike fraction
    const f = p.crew && p.crew.autoHike && lev > 0 && S.crew && Number.isFinite(S.crew.lever) ? clamp(S.crew.lever / lev, 0, 1) : 1;
    off = [POSTURE.sit[0] + (full[0] - POSTURE.sit[0]) * f, POSTURE.sit[1] + (full[1] - POSTURE.sit[1]) * f];
  }
  // crossing in a tack: through a crouch on the centreline
  const w = Math.abs(st.side), oz = POSTURE.cross[0] + (off[0] - POSTURE.cross[0]) * w, oy = POSTURE.cross[1] + (off[1] - POSTURE.cross[1]) * w;
  out.eye.set(H.x, deck + oy, st.side * (H.rail + (H.pose === 'stand' ? 0 : oz)));
  out.dip = H.dip; out.lee = H.lee; out.ok = Number.isFinite(out.eye.x + out.eye.y + out.eye.z);
  return out;
}

// hide / show the helm's own figure while the camera is in their head
export function setClassFirstPerson(model, on) {
  if (model && model.helmFigures) for (const f of model.helmFigures) f.visible = !on;
}

// Build them all (cheap) up front so app-level traversals (underwater tint, shadow excludes) see them.
export function createClassBoats(root) {
  const M = materials(), refractive = [];
  const models = { hobie16: buildHobie16(M), ilca: buildIlca(M), ac75: buildAc75(M), ac40: buildAc40(M), ac50: buildAc50(M), f50: buildF50(M), ac72: buildAc72(M), '49er': build49er(M), skiff18: buildSkiff18(M), persico69f: buildPersico69f(M), jclass: buildJclass(M), nacra17: buildNacra17(M), imoca: buildImoca(M), gitana17: buildGitana17(M), corsairF27: buildCorsairF27(M) };
  for (const m of Object.values(models)) {
    // only the helm figure(s) show; the other crewmembers stay invisible
    const helm = new Set(m.helmFigures || []);
    m.group.traverse((o) => { if (o.userData.isCrewFigure && !helm.has(o)) o.visible = false; });
    m.group.visible = false;
    m.group.traverse((o) => { if (o.isMesh) { o.castShadow = o.material !== M.net; o.receiveShadow = true; if (/^hull/.test(o.name) || o.userData.isFoil) refractive.push(o); } });
    root.add(m.group);
  }
  return { models, refractive };
}
