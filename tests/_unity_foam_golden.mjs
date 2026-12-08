// _unity_foam_golden.mjs — reference traces of wake.js's foam trails and fine spray for the Unity port's parity tests
// (FoamTrailsParityTests / FoilSprayParityTests rebuild these scenarios exactly). Math.random is replaced by
// mulberry32 so the trail seeds and every droplet's randoms are reproducible; the buffers are read from the
// stub's BufferAttributes in the order wake.js creates them.
// Run:  node --import ./unity/tools/stub/register.mjs tests/_unity_foam_golden.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import { createFoamTrails, createFoilSpray } from '../wake.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'unity/FoilLab/Assets/FoilLab/Tests/EditMode/Golden');
mkdirSync(outDir, { recursive: true });
const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const num = (v) => String(v);
const lines = [];
const put = (row) => lines.push(row.map(num).join(' '));

// ---- trails: two hull sterns and a strut on a boat speeding up along +x, turning, a hull leaving the water, a jump ----
Math.random = mulberry32(12345);
let a0 = THREE.__attrs.length;
const foam = createFoamTrails({ small: true });
const [posA, aAA, aBA, idxA] = THREE.__attrs.slice(a0, a0 + 4);
const frames = [];
let t = 0;
for (let f = 0; f < 150; f++) {
  t += 1 / 60 + (f % 5) * 0.003;
  const v = Math.min(1 + f * 0.08, 9), hdg = f * 0.004, dx = Math.cos(hdg), dz = Math.sin(hdg);
  const bx = 3 * f * 0.1 + v * t * 0.5, bz = 2 * Math.sin(f * 0.02);
  if (f < 90) foam.feed('hP', 'hull', bx - 1.5 * dx - 0.6 * dz, bz - 1.5 * dz + 0.6 * dx, dx, dz, 0.7, v, t);
  else if (f === 90) foam.release('hP', t, 0.8);
  foam.feed('hS', 'hull', bx - 1.5 * dx + 0.6 * dz, bz - 1.5 * dz - 0.6 * dx, dx, dz, 0.5 + 0.3 * Math.sin(f * 0.1), v, t);
  if (f < 130) foam.feed('pSM0', 'strut', bx + (f >= 70 ? 4 : 0), bz + 0.8, dx * 2, dz * 2, 0.6, v, t);
  const st = foam.build(t);
  put([0, f, t, st.trails, st.vertices, st.indices, st.points]);
  if (f === 45 || f === 95 || f === 149) frames.push(f);
  if (frames[frames.length - 1] === f) {
    for (let k = 0; k < st.vertices; k++) put([1, f, k, posA.array[k * 3], posA.array[k * 3 + 2], ...aAA.array.slice(k * 4, k * 4 + 4), ...aBA.array.slice(k * 4, k * 4 + 4)]);
    put([2, f, ...idxA.array.slice(0, st.indices)]);
  }
}
writeFileSync(path.join(outDir, 'FoamTrails.txt'), '# 0 frame t trails vertices indices points | 1 frame k x z aA.xyzw aB.xyzw | 2 frame indices...\n' + lines.join('\n') + '\n');

// ---- spray: a main strut (stbd) and a rudder (port), speed ramp through 10-24 kt, a ventilation burst ----
lines.length = 0;
Math.random = mulberry32(777);
a0 = THREE.__attrs.length;
const fine = createFoilSpray({ small: true });
const [sPos, sVel, sPrm] = THREE.__attrs.slice(a0, a0 + 3);
t = 0;
const fwd = new THREE.Vector3(0.96, 0, 0.28).normalize(), stb = new THREE.Vector3(-fwd.z, 0, fwd.x);
for (let f = 0; f < 120; f++) {
  const dt = 1 / 60 + (f % 3) * 0.002;
  t += dt;
  const speed = 3 + f * 0.09, vel = fwd.clone().multiplyScalar(speed).addScaledVector(stb, 0.3);
  const vent = [0, f >= 40 && f < 70 ? 1 - (f - 40) / 30 : 0];
  const pierce = [
    { key: 'pSM0', pos: new THREE.Vector3(speed * t + 0.5, -0.01 + 0.03 * Math.sin(f * 0.3), 0.8), s: 0.9, side: 'S', station: 'M' },
    { key: 'pPR0', pos: new THREE.Vector3(speed * t - 2.1, 0.02, -0.4), s: 0.6, side: 'P', station: 'R' },
  ];
  const before = fine.stats().emitted;
  fine.update(dt, t, { pierce, speed, flight: Math.min(1, f / 80), fwd, stb, vel, vent, under: f === 100 });
  put([0, f, t, dt, speed, fine.stats().emitted - before, fine.stats().live]);
}
for (let i = 0; i < fine.stats().max; i++) if (sPrm.array[i * 4] > -1e5) put([1, i, ...sPos.array.slice(i * 3, i * 3 + 3), ...sVel.array.slice(i * 3, i * 3 + 3), ...sPrm.array.slice(i * 4, i * 4 + 4)]);
writeFileSync(path.join(outDir, 'FoilSpray.txt'), '# 0 frame t dt speed emitted live | 1 slot pos.xyz vel.xyz birth life size bright\n' + lines.join('\n') + '\n');
console.log('foam golden written; spray emitted', fine.stats().emitted);
