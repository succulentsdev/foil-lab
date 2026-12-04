// cloud-sea.js — Map 3: Cloud Sea / Sky Islands. You sail the top of a sea of cloud, high above the world, in clear
// blue air. Three height layers:
//   near (30-150 m): mossy rock peaks and mesas breaking through the cloud (20-70 m, sail between them, an updraft off
//                    each), loose boulders hovering low overhead, iron chains hanging into the cloud;
//   mid (150-600 m): floating islands 70-150 m across, hanging 60-150 m up: grassy tops with pines, an inverted crag of
//                    rock beneath trailing roots and moss, waterfalls pouring off their rims into the cloud, chains
//                    mooring them to the peaks;
//   far (600 m+):    snow-capped mountain ranges all round, more islands drifting far off (rides with you).
import * as THREE from 'three';
import { TAU, rng, wrapD, jaggedColumn, rockGeometry, organicTube, setInst, scatter, ridgeRing, M4, mergeFree } from './core.js';

const T = 3000;
const K1 = TAU / T;
const SPAWN = { x: 0, z: 0 };
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx, T), wrapD(az - bz, T));

// ---- layout ----
const L = rng(3313);
const place = scatter(L, T);
const PEAKS = place([], 64, 140, (x, z) => dist(x, z, SPAWN.x, SPAWN.z) > 140,
  (x, z) => ({ x, z, r: L.range(14, 38), h: L.range(18, 70), mesa: L() < 0.35, seed: 1 + Math.floor(L() * 1e6) }));
const ISLANDS = place([], 22, 430, (x, z) => dist(x, z, SPAWN.x, SPAWN.z) > 220,
  (x, z) => { const R = L.range(35, 75); return { x, z, R, y: 1.15 * R + L.range(25, 70), ry: L() * TAU, seed: 1 + Math.floor(L() * 1e6), ph: L() * TAU }; });
// chains: each island moored to its nearest peak (if near), or hanging straight down into the cloud
const CHAINS = [];
for (const isl of ISLANDS) {
  const near = PEAKS.map((p) => ({ p, d: dist(isl.x, isl.z, p.x, p.z) })).filter((o) => o.d < 280 && o.d > isl.R).sort((a, b) => a.d - b.d).slice(0, 1);
  for (const { p } of near) CHAINS.push({ a: [isl.x, isl.y - 6, isl.z], b: [isl.x + wrapD(p.x - isl.x, T), p.h - 4, isl.z + wrapD(p.z - isl.z, T)], sag: 0.12, isl });
  if (!near.length) for (let k = 0; k < 2; k++) {
    const a = L() * TAU, d = isl.R * 0.55;
    CHAINS.push({ a: [isl.x + Math.cos(a) * d, isl.y - 4, isl.z + Math.sin(a) * d], b: [isl.x + Math.cos(a) * (d + 30), -6, isl.z + Math.sin(a) * (d + 30)], sag: 0.06, isl, foot: true });
  }
}
const FEET = CHAINS.filter((c) => c.foot).map((c) => ({ x: c.b[0], z: c.b[2] }));

// ---- geometry ----
// a peak breaking the cloud: a jagged spire or a flat-topped mesa with a broken shoulder
function peakGeometry(p, hi) {
  const r = rng(p.seed), parts = [];
  parts.push(jaggedColumn({ height: p.h + 12, radius: p.r, top: p.mesa ? r.range(0.65, 0.8) : r.range(0.15, 0.35), sides: hi ? 18 : 11, rings: hi ? 20 : 11, jag: p.mesa ? 0.08 : 0.14, seed: p.seed % 9973, lean: r.range(-0.08, 0.08) }));
  for (let k = 0; k < 2 + Math.floor(r() * 2); k++) {
    const a = r() * TAU, s = jaggedColumn({ height: p.h * r.range(0.3, 0.7), radius: p.r * r.range(0.35, 0.6), top: 0.3, sides: hi ? 12 : 8, rings: hi ? 10 : 6, jag: 0.15, seed: 11 + k + (p.seed % 89) });
    s.translate(Math.cos(a) * p.r * 0.75, 0, Math.sin(a) * p.r * 0.75); parts.push(s);
  }
  const g = mergeFree(parts); g.translate(0, -12, 0);
  return g;
}
// a floating island: a domed grassy top over an inverted crag, roots trailing from it (centre at the origin, top ≈ 0)
function islandGeometry(isl, hi) {
  const r = rng(isl.seed), R = isl.R, parts = [];
  const top = rockGeometry({ radius: R, detail: hi ? 5 : 4, rough: 0.18, seed: isl.seed % 997, squashY: 0.16, flatBottom: true });
  parts.push(top);
  const crag = jaggedColumn({ height: R * 1.15, radius: R * 0.98, top: 0.05, sides: hi ? 22 : 13, rings: hi ? 22 : 12, jag: 0.12, seed: isl.seed % 9973 });
  crag.rotateX(Math.PI); crag.translate(0, 0.5, 0); parts.push(crag);
  for (let k = 0; k < 3; k++) {   // secondary crags so the underside is not one cone
    const a = r() * TAU, d = R * r.range(0.35, 0.6), c = jaggedColumn({ height: R * r.range(0.4, 0.75), radius: R * r.range(0.25, 0.4), top: 0.06, sides: hi ? 12 : 8, rings: hi ? 10 : 6, jag: 0.14, seed: 3 + k + (isl.seed % 51) });
    c.rotateX(Math.PI); c.translate(Math.cos(a) * d, 0, Math.sin(a) * d); parts.push(c);
  }
  return mergeFree(parts);
}
function rootGeometry(isl, hi) {
  const r = rng(isl.seed + 5), R = isl.R, parts = [];
  for (let k = 0; k < (hi ? 14 : 8); k++) {
    const a = r() * TAU, d = R * r.range(0.15, 0.7), y0 = -R * 1.1 * (1 - d / R) + 2, len = r.range(10, 34), pts = [];
    for (let j = 0; j <= 6; j++) { const u = j / 6; pts.push(new THREE.Vector3(Math.cos(a) * (d + u * 3) + Math.sin(u * 4 + k) * 1.5, y0 - u * len, Math.sin(a) * (d + u * 3) + Math.cos(u * 5 + k) * 1.5)); }
    parts.push(organicTube(pts, { segments: hi ? 16 : 9, radial: hi ? 6 : 4, radius: (u) => 0.9 * (1 - 0.85 * u) + 0.1, bulge: 0.2, seed: k + 1 }));
  }
  return mergeFree(parts);
}
// a pine: trunk and three stacked cones (unit height ≈ 1)
function pineGeometry(hi) {
  const parts = [new THREE.CylinderGeometry(0.018, 0.03, 0.35, hi ? 7 : 5).translate(0, 0.17, 0)];
  for (let k = 0; k < 3; k++) { const c = new THREE.ConeGeometry(0.2 - k * 0.045, 0.42 - k * 0.06, hi ? 12 : 7, 1); c.translate(0, 0.38 + k * 0.2, 0); parts.push(c); }
  return mergeFree(parts);
}
// a waterfall sheet: unit length from the spout at y = 0 to y = 1 (BEAM fades it toward +y); each instance is turned
// upside down (rz = π) and stretched to its length, so it hangs from the rim and spreads as it falls
function fallGeometry(hi) {
  const g = new THREE.CylinderGeometry(1.6, 1.0, 1, hi ? 18 : 10, hi ? 12 : 6, true, -Math.PI / 2, Math.PI);
  g.translate(0, 0.5, 0);
  return g;
}
// a curtain of moss hanging from y = 0 (STRAND: uv.y = 0 at the top)
function curtainGeometry(w, h) {
  const g = new THREE.PlaneGeometry(w, h, 1, 5), uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - uv.getY(k));
  g.translate(0, -h / 2, 0);
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'cloud-sea',
  name: 'Cloud Sea / Sky Islands',
  tagline: 'Skim a sea of cloud between mossy peaks, under floating islands that pour waterfalls into the white.',
  category: 'fantasy',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x123e8c, mid: 0x3a7ac8, horizon: 0x86b0d8, below: 0xa0b8d0, sunColor: 0xfff4e0, sunSize: 0.9, glow: 0.35, glowPower: 30, halo: 0.08, stars: 0,
      clouds: { lit: 0xfff8f0, dark: 0x8aa0c0, amount: 0.3, scale: 0.7, speed: 0.012, top: 0.3 } },
    fog: { color: 0x9ab8d8, density: 0.00022, height: 160, sunGlow: 0xffe8c0 },
    sun: { dir: [0.4, 0.55, -0.73], color: 0xfff0dc, intensity: 1.25 },
    hemi: { sky: 0x9ac0f0, ground: 0xd8dce8, intensity: 0.85 },
    exposure: 0.95,
    bloom: { strength: 0.3, threshold: 0.9, radius: 0.5 },
    shafts: { color: 0xfff0d0, gain: 0.35 },
  },
  waterUniforms: {
    deep: 0x8a9ec0, shallow: 0xf2eee8, foam: 0xffffff,
    reflectivity: 0.1, fresnelPower: 4, r0: 0.02, clarity: 0, chop: 0.1, mirror: 0, specPower: 200,
    waveHeight: 0.35, foamAmount: 0, cloud: 1.0,
  },
  particles: { count: 500, color: 0xffffff, color2: 0xdce8ff, size: 0.5, shape: 'streak', box: [110, 10, 110], y: [0.5, 12], brightness: 0.45 },
  trail: { mode: 'foam', width: 1.6, life: 10, brightness: 0.8 },

  // a strong, clean high-altitude breeze; it lifts round each peak and swirls in their lee
  windField(x, z, t) {
    let up = 0, lee = 0;
    for (const p of PEAKS) {
      const dx = wrapD(x - p.x, T), dz = wrapD(z - p.z, T), d2 = dx * dx + dz * dz, R = p.r + 60;
      if (d2 > R * R * 4) continue;
      up += 0.8 * Math.exp(-d2 / (R * R)); lee += Math.exp(-d2 / (R * R * 1.5)) * Math.max(0, -dz / Math.sqrt(d2 + 1));
    }
    const dir = -Math.PI / 2 + 0.3 * Math.sin(K1 * x - 0.02 * t) + 0.15 * Math.sin(2 * K1 * z + 0.03 * t) + 0.1 * Math.sin(t * TAU / 60);
    return { speed: 1.2 + 0.1 * Math.sin(K1 * 2 * (x + z) + 0.04 * t) - 0.35 * Math.min(1, lee), direction: dir + 0.4 * Math.min(1, lee) * Math.sin(t * 0.5), turbulence: 0.03 + 0.2 * Math.min(1, lee), updraft: Math.min(1.2, up), drag: 0 };
  },

  // the peaks and the chain feet stand in the cloud; islands, boulders and the chains between are overhead
  distanceToShore(x, z) {
    let d = Infinity;
    for (const p of PEAKS) d = Math.min(d, dist(x, z, p.x, p.z) - p.r * 1.15);
    for (const f of FEET) d = Math.min(d, dist(x, z, f.x, f.z) - 3);
    return d;
  },

  buildScene(group, kit) {
    const r = rng(14), hi = kit.hi;
    // sunny grey rock with moss and grass on the tops, iron chains, pines; waterfalls as sunlit sheets of spray
    const rockMat = kit.fx({ name: 'sky.rock', features: ['MOSS', 'DETAIL'], color: 0x7c7a80, color2: 0x5a8a34, params2: [1e4, 2e4, 0, -1e4], detail: [0.25, 0.25, 0.5, 0.75], rim: 0x8ab0e0, rimPow: 3.5, spec: 0.2 });
    const rootMat = kit.fx({ name: 'sky.roots', features: ['BARK', 'MOSS'], color: 0x4a3a2c, color2: 0x5a8a34, params: [10, 0.2, 0, 0], params2: [1e4, 2e4, 0, -1e4], rim: 0x6a90c0, rimPow: 3, spec: 0.15 });
    const pineMat = kit.fx({ name: 'sky.pines', features: ['GRAD', 'SWAY'], color: 0x1c3a20, color2: 0x3e6a2a, params: [1, 1, 0.2, 1.0], sway: [0.4, 0.6, 1], rim: 0x5a8ac0, rimPow: 2.5, spec: 0.1 });
    const chainMat = kit.fx({ name: 'sky.chain', features: ['METAL', 'DETAIL'], color: 0x4a4440, detail: [2, 0.004, 0.6, 0.45], rim: 0x7a90b0, rimPow: 3, spec: 0.6 });
    const fallMat = kit.fx({ name: 'sky.waterfall', features: ['BEAM'], color: 0xf4fbff, params: [1.8, 1, 1, 1], additive: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const mossMat = kit.fx({ name: 'sky.curtains', features: ['STRAND', 'SWAY'], color: 0x2e4a24, color2: 0x8ab050, params: [14, 1, 1, 1], sway: [0.8, 0.5, -12], side: THREE.DoubleSide, rim: 0x6a90c0, rimPow: 2 });
    const farMat = kit.fx({ name: 'sky.far', features: ['FAR', 'GRAD', 'DETAIL'], color: 0x6a7490, color2: 0xf2f4fa, params: [1, 1, 230, 360], detail: [0.02, 2, 0.3, 0.8], rim: 0x9ab8e0, rimPow: 2.5, spec: 0.15, side: THREE.DoubleSide });

    // near layer: peaks and mesas through the cloud
    for (const p of PEAKS) { const m = kit.mesh(peakGeometry(p, hi), rockMat, 'sky.peak'); m.position.set(p.x, 0, p.z); m.rotation.y = r() * TAU; group.add(m); }
    // mid layer: the islands (bobbing gently), their roots, and pines on top
    const isles = [];
    const pineGeo = pineGeometry(hi), PINES = [];
    for (const isl of ISLANDS) {
      const g = new THREE.Group(); g.name = 'sky.island'; g.position.set(isl.x, isl.y, isl.z); g.rotation.y = isl.ry;
      g.add(kit.mesh(islandGeometry(isl, hi), rockMat, 'sky.island.rock'), kit.mesh(rootGeometry(isl, hi), rootMat, 'sky.island.roots'));
      group.add(g); isles.push({ isl, g });
      const n = Math.round(isl.R * 0.5);
      for (let k = 0; k < n; k++) { const a = r() * TAU, d = Math.sqrt(r()) * isl.R * 0.8; PINES.push({ isl, x: Math.cos(a) * d, z: Math.sin(a) * d, s: r.range(8, 18), ry: r() * TAU }); }
    }
    // pines, falls and moss curtains are instanced in tile space and follow their island's bob
    const pk = PINES.filter((_, i) => hi || i % 2 === 0);
    const pines = kit.instanced(pineGeo, pineMat, Math.max(1, pk.length), 'sky.pines');
    const FALLS = [], CURT = [];
    for (const isl of ISLANDS) {
      for (let k = 0; k < 1 + Math.floor(r() * 3); k++) { const a = r() * TAU; FALLS.push({ isl, a, w: r.range(3, 7), len: isl.y + 20 }); }
      for (let k = 0; k < 10; k++) { const a = r() * TAU; CURT.push({ isl, a, s: r.range(0.7, 1.4) }); }
    }
    const falls = kit.instanced(fallGeometry(hi), fallMat, Math.max(1, FALLS.length), 'sky.waterfalls'); falls.renderOrder = 6;
    const ck = CURT.filter((_, i) => hi || i % 2 === 0);
    const curtains = kit.instanced(curtainGeometry(9, 12), mossMat, Math.max(1, ck.length), 'sky.curtains');
    const bob = (isl, time) => 1.6 * Math.sin(time * 0.15 + isl.ph);
    const placeIslandProps = (time) => {
      pk.forEach((p, i) => { const c = Math.cos(p.isl.ry), s = Math.sin(p.isl.ry); setInst(pines, i, p.isl.x + p.x * c + p.z * s, p.isl.y + bob(p.isl, time) + p.isl.R * 0.08 * (1 - Math.hypot(p.x, p.z) / p.isl.R) - 1, p.isl.z - p.x * s + p.z * c, p.ry, p.s); });
      FALLS.forEach((f, i) => { const R = f.isl.R * 0.97; setInst(falls, i, f.isl.x + Math.cos(f.a) * R, f.isl.y + bob(f.isl, time) - 0.5, f.isl.z + Math.sin(f.a) * R, -f.a + Math.PI / 2, f.w, 0, Math.PI, f.len); });
      ck.forEach((c, i) => { const R = c.isl.R * 0.96; setInst(curtains, i, c.isl.x + Math.cos(c.a) * R, c.isl.y + bob(c.isl, time) - 1, c.isl.z + Math.sin(c.a) * R, -c.a + Math.PI / 2, c.s); });
      pines.instanceMatrix.needsUpdate = falls.instanceMatrix.needsUpdate = curtains.instanceMatrix.needsUpdate = true;
    };
    placeIslandProps(0);
    group.add(pines, falls, curtains);

    // iron chains: alternating links along a sagging curve (instanced; a few hundred links)
    const linkGeo = new THREE.TorusGeometry(2.3, 0.6, 6, hi ? 12 : 9); linkGeo.scale(1, 1.6, 1);
    const LINKS = [];
    for (const c of CHAINS) {
      const A = new THREE.Vector3(...c.a), Bv = new THREE.Vector3(...c.b), len = A.distanceTo(Bv), n = Math.floor(len / 5.8);
      const mid = A.clone().lerp(Bv, 0.5); mid.y -= len * c.sag;
      const curve = new THREE.QuadraticBezierCurve3(A, mid, Bv);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, p = curve.getPointAt(t), tg = curve.getTangentAt(t);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tg);
        if (k % 2) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
        LINKS.push({ p, q, isl: c.isl, t });
      }
    }
    const links = kit.instanced(linkGeo, chainMat, Math.max(1, LINKS.length), 'sky.chains');
    const m4 = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), P = new THREE.Vector3();
    const placeLinks = (time) => {
      LINKS.forEach((l, i) => { P.copy(l.p); P.y += bob(l.isl, time) * (1 - l.t); links.setMatrixAt(i, m4.compose(P, l.q, one)); });
      links.instanceMatrix.needsUpdate = true;
    };
    placeLinks(0);
    group.add(links);

    // boulders hovering low overhead, turning slowly
    const bGeos = [0, 1].map((v) => rockGeometry({ radius: 1, detail: hi ? 3 : 2, rough: 0.3, seed: 40 + v * 7, squashY: 0.8, flatBottom: false }));
    const BOULD = [];
    for (let i = 0; i < kit.n(220); i++) BOULD.push({ x: r.range(-T / 2, T / 2), z: r.range(-T / 2, T / 2), y: r.range(14, 70), s: r.range(1.5, 7), ph: r() * TAU, spin: r.range(-0.1, 0.1), v: i % 2 });
    const boulders = [0, 1].map((v) => kit.instanced(bGeos[v], rockMat, BOULD.filter((b) => b.v === v).length, `sky.boulders.${v}`));
    const placeBoulders = (time) => {
      const idx = [0, 0];
      for (const b of BOULD) setInst(boulders[b.v], idx[b.v]++, b.x, b.y + 1.2 * Math.sin(time * 0.3 + b.ph), b.z, b.ph + time * b.spin, b.s, 0.3, 0.2);
      boulders[0].instanceMatrix.needsUpdate = boulders[1].instanceMatrix.needsUpdate = true;
    };
    placeBoulders(0);
    group.add(...boulders);

    // far layer: snowy ranges and distant islands all round, riding with the boat
    const horizon = new THREE.Group(); horizon.name = 'sky.horizon'; horizon.userData.noWrap = true;
    for (const [R, hMin, hMax, seed, n] of [[2000, 120, 380, 6, 14], [2800, 220, 560, 2, 10]]) {
      const g = ridgeRing({ R, hMin, hMax, seed, base: -60, spires: (q) => {
        const out = [];
        for (let i = 0; i < 30; i++) {   // horn peaks
          const a = q() * TAU, hh = hMax * q.range(1.1, 1.7), c = jaggedColumn({ height: hh, radius: hh * q.range(0.18, 0.28), top: 0.04, sides: 9, rings: 14, jag: 0.12, seed: 5 + i });
          c.applyMatrix4(M4(Math.cos(a) * R * q.range(1.0, 1.08), -40, Math.sin(a) * R * q.range(1.0, 1.08), 0, q() * TAU, 0)); out.push(c);
        }
        for (let i = 0; i < n; i++) {   // floating islands far off
          const a = q() * TAU, rr = q.range(50, 120), c = jaggedColumn({ height: rr * 1.2, radius: rr, top: 0.05, sides: 12, rings: 8, jag: 0.12, seed: 50 + i });
          c.rotateX(Math.PI); c.applyMatrix4(M4(Math.cos(a) * R * 0.85, q.range(200, 420), Math.sin(a) * R * 0.85, 0, 0, 0)); out.push(c);
        }
        return out;
      } });
      const m = kit.mesh(g, farMat, 'sky.far.range'); m.frustumCulled = false; horizon.add(m);
    }
    group.add(horizon);

    return {
      update(dt, time, boat) {
        if (boat) horizon.position.set(boat.x, 0, boat.z);
        for (const { isl, g } of isles) g.position.y = isl.y + bob(isl, time);
        placeIslandProps(time); placeLinks(time); placeBoulders(time);
      },
      dispose() {},
    };
  },
};
