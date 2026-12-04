// prismatic-salt-flats.js — Map 7: The Prismatic Salt Flats. A skin of water over a salt crust, flat as glass, mirroring
// a slowly turning nebula. Bismuth hopper crystals and iridescent quartz spires stand in the mirror, a loop of floating
// prismatic rings makes a gate course, and prism shards hang in the air. No chop; the wind swings in long, slow waves.
import * as THREE from 'three';
import { TAU, rng, wrapD, mergeGeoms, crystalGeometry, setInst } from './core.js';

const T = 3000;
const SPAWN = { x: 0, z: 60 };
const LOOP = { x: 0, z: -650, r: 650 };   // the gate course
const K1 = TAU / T;

// ---- layout ----
const L = rng(707);
const GATES = [];
for (let i = 0; i < 10; i++) {
  const th = Math.PI / 2 + (i / 10) * TAU;
  GATES.push({ x: LOOP.x + Math.cos(th) * LOOP.r, z: LOOP.z + Math.sin(th) * LOOP.r, ry: -th, hue: i % 2, ph: L() * TAU, roll: (i % 2 ? 1 : -1) * L.range(0.08, 0.16) });
}
const clearOfCourse = (x, z, pad) => {
  const d = Math.hypot(wrapD(x - LOOP.x, T), wrapD(z - LOOP.z, T));
  return Math.abs(d - LOOP.r) > pad && Math.hypot(wrapD(x - SPAWN.x, T), wrapD(z - SPAWN.z, T)) > 140;
};
const SITES = [];   // crystal clusters: { x, z, kind, size, seed }
for (let tries = 0; SITES.length < 26 && tries < 9000; tries++) {
  const x = L.range(-T / 2, T / 2), z = L.range(-T / 2, T / 2);
  if (!clearOfCourse(x, z, 90)) continue;
  if (SITES.some((s) => Math.hypot(wrapD(x - s.x, T), wrapD(z - s.z, T)) < 260)) continue;
  SITES.push({ x, z, kind: SITES.length % 2 ? 'quartz' : 'bismuth', size: L.range(0.7, 1.5), seed: 1 + Math.floor(L() * 1e6) });
}

// ---- geometry ----
// bismuth hopper crystal: square frames stepping up and in, each turned a little (the stair-step spiral)
function hopper(size, levels, twist) {
  const parts = [], h = size * 0.11, w = size * 0.075;
  for (let j = 0; j < levels; j++) {
    const s = size * (1 - (j / levels) * 0.88), y = j * h * 0.92, a = j * twist, m = new THREE.Matrix4().makeRotationY(a).setPosition(0, y, 0);
    for (const [bx, bz, sx, sz] of [[0, s / 2 - w / 2, s, w], [0, -s / 2 + w / 2, s, w], [s / 2 - w / 2, 0, w, s - 2 * w], [-s / 2 + w / 2, 0, w, s - 2 * w]]) {
      const g = new THREE.BoxGeometry(sx, h, sz); g.translate(bx, h / 2, bz); g.applyMatrix4(m); parts.push(g);
    }
  }
  const g = mergeGeoms(parts); for (const p of parts) p.dispose();
  return g;
}
function bismuthCluster(site) {
  const r = rng(site.seed), parts = [], n = 5 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const size = r.range(6, 30) * site.size, g = hopper(size, 9 + Math.floor(r() * 7), r.range(0.04, 0.12) * r.sign());
    const a = r() * TAU, d = i ? r.range(8, 42) * site.size : 0;
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * d, -size * r.range(0.05, 0.3), Math.sin(a) * d),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(r.range(-0.45, 0.45), r() * TAU, r.range(-0.45, 0.45))), new THREE.Vector3(1, 1, 1)));
    parts.push(g);
  }
  const g = mergeGeoms(parts); for (const p of parts) p.dispose(); g.computeVertexNormals();
  return g;
}
// quartz spires: a fan of tall pointed crystals from one root
function quartzCluster(site) {
  const r = rng(site.seed), parts = [], n = 5 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const hgt = (i ? r.range(22, 80) : r.range(85, 135)) * site.size;
    const g = crystalGeometry({ height: hgt, radius: hgt * r.range(0.06, 0.1), sides: 6, tip: r.range(0.12, 0.25) });
    const tilt = i ? r.range(0.12, 0.55) : r.range(0, 0.12), a = r() * TAU;
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * 4 * site.size, -3, Math.sin(a) * 4 * site.size),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(a) * tilt, r() * TAU, -Math.cos(a) * tilt, 'YXZ')), new THREE.Vector3(1, 1, 1)));
    parts.push(g);
  }
  const g = mergeGeoms(parts); for (const p of parts) p.dispose();
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
export default {
  id: 'prismatic-salt-flats',
  name: 'The Prismatic Salt Flats',
  tagline: 'Glide a mirror under a turning nebula and thread the floating prism gates.',
  category: 'psychedelic',
  tile: T,
  spawn: SPAWN,
  atmosphere: {
    sky: { zenith: 0x14052e, mid: 0x7a2ab0, horizon: 0xffc6e8, sunColor: 0xffe6b0, sunSize: 1.6, glow: 0.5, glowPower: 10, halo: 0.3, stars: 0.8,
      nebula: { a: 0xff2fb4, b: 0x20e8e0, c: 0xffd23a, amount: 1.4, scale: 1.6, spin: 0.02, band: 1.2, axis: [0.3, 0.9, 0.2] } },
    fog: { color: 0xe0b0e6, density: 0.00045, sunGlow: 0x553a20 },
    sun: { dir: [-0.4, 0.18, -0.9], color: 0xffe6b0, intensity: 1.0 },
    hemi: { sky: 0xb07ad8, ground: 0xe0c8f0, intensity: 1.1 },
    exposure: 1.0,
    bloom: { strength: 0.6, threshold: 0.75, radius: 0.7 },
    shafts: false,
  },
  waterUniforms: {
    deep: 0xb9a6d0, shallow: 0xf2ecf8, foam: 0xffffff,
    reflectivity: 1, fresnelPower: 1.2, r0: 0.62, clarity: 0, chop: 0.02, mirror: 0.92, specPower: 2000,
    waveHeight: 0, foamAmount: 0, iridescence: 0.35, salt: 0.55,
  },
  particles: { count: 1200, color: 0xff7ae0, color2: 0x7af0ff, size: 0.35, shape: 'streak', box: [120, 6, 120], y: [0.3, 6], brightness: 1.4 },
  trail: { mode: 'rainbow', width: 1.4, life: 14, brightness: 1.2 },

  // steady and smooth: the direction swings in long waves across the flats and in time; a lift through each gate
  windField(x, z, t) {
    let dir = -Math.PI / 2 + 0.38 * Math.sin(K1 * x + 0.05 * t) + 0.22 * Math.sin(2 * K1 * z - 0.031 * t + 1.3) + 0.12 * Math.sin(t * TAU / 90);
    let speed = 1.15 + 0.15 * Math.sin(K1 * (x + z) + 0.04 * t);
    for (const g of GATES) {
      const dx = wrapD(x - g.x, T), dz = wrapD(z - g.z, T), d2 = dx * dx + dz * dz;
      if (d2 < 90 * 90) speed += 0.25 * Math.exp(-d2 / (2 * 35 * 35));
    }
    return { speed, direction: dir, turbulence: 0.02, updraft: 0, drag: 0 };
  },

  buildScene(group, kit) {
    const r = rng(8);
    const bismuthMat = kit.fx({ name: 'salt.bismuth', features: ['IRID'], color: 0xb8a8c8, params: [0.85, 0.92, 1.2, 0], rim: 0x402060, rimPow: 3, spec: 0.6 });
    const quartzMat = kit.fx({ name: 'salt.quartz', features: ['ICE', 'IRID'], color: 0xd8c8ff, color2: 0xffffff, rim: 0xff8ae0, rimPow: 2.5, params: [0.55, 0.42, 1.4, 0] });
    const ringMat = kit.fx({ name: 'salt.ring', features: ['IRID'], color: 0xe8e0ff, params: [1.4, 0.9, 1.6, 0], rim: 0xffffff, rimPow: 4, spec: 0.8 });
    const haloMats = [kit.fx({ name: 'salt.halo.a', features: ['GLOW'], color: 0xff6ad8, alpha: 0.55, additive: true, transparent: true, depthWrite: false }),
      kit.fx({ name: 'salt.halo.b', features: ['GLOW'], color: 0x5af0ff, alpha: 0.55, additive: true, transparent: true, depthWrite: false })];
    const monoMat = kit.fx({ name: 'salt.monolith', features: ['IRID'], color: 0x1a1028, params: [1.1, 0.55, 2.0, 0], rim: 0x9a5aff, rimPow: 3, spec: 0.9 });
    const shardMat = kit.fx({ name: 'salt.shards', features: ['IRID'], color: 0xf0e8ff, params: [1.2, 0.85, 1.8, 0], rim: 0xffe0ff, rimPow: 2, spec: 1.0 });

    for (const s of SITES) {
      const m = kit.mesh(s.kind === 'bismuth' ? bismuthCluster(s) : quartzCluster(s), s.kind === 'bismuth' ? bismuthMat : quartzMat, `salt.${s.kind}`);
      m.position.set(s.x, 0, s.z); group.add(m);
    }

    // gates: a faceted ring (10-sided, square section) on its edge, a glow halo, a floating monolith each side
    const ringGeo = kit.geo(new THREE.TorusGeometry(28, 2.2, 4, 10));
    const haloGeo = kit.geo(new THREE.TorusGeometry(28, 4.2, 8, 40));
    const monoGeo = kit.geo(crystalGeometry({ height: 26, radius: 3.4, sides: 4, tip: 0.12 }));
    const gates = [];
    for (const g of GATES) {
      const gg = new THREE.Group(); gg.name = 'salt.gate'; gg.position.set(g.x, 0, g.z); gg.rotation.y = g.ry;
      const ring = kit.mesh(ringGeo, ringMat, 'salt.gate.ring'); ring.position.y = 22;
      const halo = kit.mesh(haloGeo, haloMats[g.hue], 'salt.gate.halo'); halo.position.y = 22; halo.renderOrder = 5;
      const monos = [-1, 1].map((side) => { const m = kit.mesh(monoGeo, monoMat, 'salt.gate.monolith'); m.position.set(side * 46, 6, 0); m.rotation.z = side * 0.12; gg.add(m); return m; });
      gg.add(ring, halo); group.add(gg);
      gates.push({ g, ring, halo, monos });
    }

    // prism shards hovering over the flats, turning slowly
    const shardGeo = crystalGeometry({ height: 3, radius: 0.55, sides: 5, tip: 0.35 });
    const shards = kit.instanced(shardGeo, shardMat, kit.n(260), 'salt.shards');
    const sh = [];
    for (let i = 0; i < shards.count; i++) {
      const near = GATES[i % GATES.length], a = r() * TAU, d = i % 3 ? r.range(30, 160) : r.range(160, 900);
      sh.push({ x: near.x + Math.cos(a) * d, z: near.z + Math.sin(a) * d, y: r.range(2, 16), s: r.range(0.6, 2.4), rx: r.range(-0.8, 0.8), rz: r.range(-0.8, 0.8), spin: r.range(-0.5, 0.5), ph: r() * TAU });
    }
    const placeShards = (time) => {
      for (let i = 0; i < shards.count; i++) { const p = sh[i]; setInst(shards, i, p.x, p.y + 0.8 * Math.sin(time * 0.5 + p.ph), p.z, p.ph + time * p.spin, p.s, p.rx, p.rz); }
      shards.instanceMatrix.needsUpdate = true;
    };
    placeShards(0);
    group.add(shards);

    return {
      update(dt, time) {
        for (const { g, ring, halo, monos } of gates) {
          ring.rotation.z += g.roll * dt; halo.rotation.z = -ring.rotation.z * 0.5;
          ring.position.y = halo.position.y = 22 + 0.6 * Math.sin(time * 0.4 + g.ph);
          monos.forEach((m, k) => { m.rotation.y += (k ? 0.2 : -0.2) * dt; m.position.y = 6 + 1.2 * Math.sin(time * 0.5 + g.ph + k * 2); });
        }
        placeShards(time);
      },
      dispose() {},
    };
  },
};
