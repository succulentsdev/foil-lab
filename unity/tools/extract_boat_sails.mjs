// extract_boat_sails.mjs — drives boat.js's real update(S) through a scripted sail scenario (trim, a tack, luffing, a furl
// and a gust) in Node and records, for HobieSails.cs to replay (Tests/EditMode/BoatSailsParityTests.cs):
//   Golden/BoatSails-hobie.txt   one `S` line per frame (every input update() reads for the sails and mast), `I` lines (mast, main
//                                and jib index data once: counts and FNV-1a), `P` lines (position arrays of mast / main /
//                                jib at chosen frames, float32 values) and `N` lines (their normals at fewer frames).
// Frame 0 is the call createBoat makes at construction (dt 0), so a fresh C# sail state starts where the JS one does.
// Run from the repo root:  node --import ./unity/tools/stub/register-boat.mjs unity/tools/extract_boat_sails.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { fnvOf } from './fltb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const goldDir = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab', 'Tests', 'EditMode', 'Golden');
mkdirSync(goldDir, { recursive: true });
const KT = 0.514444;

const B = await import(pathToFileURL(path.join(repo, 'boat.js')).href);
const named = {};

// ---- scenario: [frames, patch] segments over a base state --------------------------------------------------------
const base = { crewMode: 'tramp', crewX: -0.4, side: 1, tws: 15 * KT, aws: 18 * KT, awa: 0.9, mainAngle: 0.7, jibAngle: 0.65, mainLoad: 0.8, mainLuff: 0, jibLoad: 0.7, jibLuff: 0, jibFurl: 1 };
const segs = [
  [60, {}],                                                                           // sheeted, steady
  [60, { crewMode: 'hike', crewX: -0.2, side: -1, mainAngle: -0.7, jibAngle: -0.65, awa: -0.9 }],                     // tack: the sail swings across, camber side flips
  [40, { crewMode: 'trapeze', crewX: 0.1, side: -1, mainAngle: -0.25, jibAngle: -0.22, mainLoad: 0.2, mainLuff: 0.6, jibLoad: 0.15, jibLuff: 0.5, jibFurl: 0.5, awa: -0.5 }],   // eased, luffing, jib half furled
  [40, { crewMode: 'tramp', crewX: -0.9, side: -1, mainAngle: -0.9, jibAngle: -0.8, mainLoad: 0.95, aws: 26 * KT, tws: 20 * KT, awa: -0.8 }],   // sheeted hard in a gust
];
const frames = [{ t: 0, dt: 0, crewMode: 'tramp', crewX: -0.4, side: 1, tws: 15 * KT, aws: 15 * KT, awa: 0.6, mainAngle: -0.2, jibAngle: -0.18, mainLoad: 0.6, mainLuff: 0, jibLoad: 0.6, jibLuff: 0, jibFurl: 1 }];
let t = 0; const dt = 1 / 60;
for (const [n, patch] of segs) for (let i = 0; i < n; i++) { t += dt; frames.push({ t, dt, ...base, ...patch }); }
frames.forEach((F, i) => { F.i0 = false; F.rudder = i ? 0.25 * Math.sin(0.1 * i) : 0; });   // S.rudder (three rotation.y, rad)
const REC = new Set([0, 1, 20, 59, 61, 75, 119, 130, 150, 165, 200]), NRM = new Set([0, 59, 130, 200]);

const out = ['# boat.js update(S) sail scenario (extract_boat_sails.mjs). S i t dt side tws aws awa mainAngle jibAngle mainLoad mainLuff jibLoad jibLuff jibFurl rudder crewMode crewX'];
const f = (v) => String(Math.fround(v));
const arr = (a) => Array.from(a, f).join(' ');
const idxOf = (m) => m.geometry.index.array;
const recordIndex = () => { for (const [k, n] of [['mast', 'mast'], ['main', 'mainsail'], ['jib', 'jib']]) { const ia = idxOf(named[n]); out.push(`I ${k} ${ia.length} ${fnvOf(ia)} ${named[n].geometry.attributes.position.count}`); } };
frames.forEach((F, i) => {
  out.push(['S', i, F.t, F.dt, F.side, F.tws, F.aws, F.awa, F.mainAngle, F.jibAngle, F.mainLoad, F.mainLuff, F.jibLoad, F.jibLuff, F.jibFurl, F.rudder, F.crewMode, F.crewX].join(' '));
});
// replay on a fresh boat (frame 0 is the construction call), recording
const boat2 = B.createBoat({ merge: true });
for (const k of Object.keys(named)) delete named[k];
boat2.group.traverse((o) => { if (o.isMesh && ['mast', 'mainsail', 'jib'].includes(o.name) && !named[o.name]) named[o.name] = o; });
for (const n of ['mast', 'mainsail', 'jib']) if (!named[n]) throw new Error('mesh ' + n + ' not found');
recordIndex();
{
  const d0 = [...boat2._dynamic];
  for (const [k, m] of [['batten', d0[4]], ['roll', d0[10]]]) { const ia = m.geometry.index.array; out.push(`I ${k} ${ia.length} ${fnvOf(ia)} ${m.geometry.attributes.position.count}`); }
  out.push(`C roll ${arr(d0[10].geometry.attributes.color.array)}`);
}
// rods and fittings the update loop moves, found by their place in createBoat's `dynamic` set (see boat.js: mast, hounds ring, mast cap,
// main, battens, clew block, traveller car, traveller block, sheet tail, jib, roll, jib sheets, fairlead, clew ring, forestay, halyard, tiller
// bar, universal joint, extension, knob, telltales, 4 sheet parts, 2 shrouds, 2 adjusters, 4 trapeze parts)
const dyn = [...boat2._dynamic], nd = dyn.length;
const RODS = { houndsRing: 1, mastCap: 2, clewBlock: 5, travCar: 6, travBlock: 7, jibSheet1: 11, jibSheet2: 12, jibFairlead: 13, jibClewRing: 14, forestay: 15, jibHalyard: 16, tillerBar: 17, tillerUJ: 18,
  tell0: 21, tell1: 22, tell2: 23, sheetTail: 8, extension: 19, extKnob: 20, trapW0: nd - 4, trapR0: nd - 3, trapW1: nd - 2, trapR1: nd - 1, sheet0: nd - 12, sheet1: nd - 11, sheet2: nd - 10, sheet3: nd - 9, shroudS: nd - 8, shroudP: nd - 7, adjS: nd - 6, adjP: nd - 5 };
const upv = (m) => { const v = new m.position.constructor(0, 1, 0).applyQuaternion(m.quaternion).multiplyScalar(m.scale.y); return v.add(m.position); };
let crewG = null; boat2.group.traverse((o) => { if (o.isGroup && o.name === 'crew') crewG = o; });
if (!crewG) throw new Error('crew group not found');
function crewRecord(i) {
  out.push(`G ${i} ${[crewG.position.x, crewG.position.y, crewG.position.z, crewG.scale.z].map(f).join(' ')}`);
  crewG.children.forEach((m, ix) => out.push(`W ${i} ${ix} ${m.visible ? 1 : 0} ${[m.position.x, m.position.y, m.position.z, m.quaternion.x, m.quaternion.y, m.quaternion.z, m.quaternion.w, m.scale.x, m.scale.y, m.scale.z].map(f).join(' ')}`));
}
function rigRecord(i) {
  crewRecord(i);
  for (const [k, ix] of Object.entries(RODS)) {
    const m = dyn[ix], a = m.position, b = m.userData.rod ? upv(m) : a;
    out.push(`R ${i} ${k} ${m.visible ? 1 : 0} ${[a.x, a.y, a.z, b.x, b.y, b.z, m.scale.x, m.rotation.y].map(f).join(' ')}`);
  }
}
frames.forEach((F, i) => {
  if (i > 0) boat2.update({
    t: F.t, dt: F.dt, foil: 'J', rudder: F.rudder,
    sail: { mainAngle: F.mainAngle, jibAngle: F.jibAngle, jibFurl: F.jibFurl, mainLuff: F.mainLuff, jibLuff: F.jibLuff, mainLoad: F.mainLoad, jibLoad: F.jibLoad },
    crew: F.i0 ? { x: -0.4, side: 1, mode: 'tramp', lever: 0.6 } : { x: F.crewX, side: F.side, mode: F.crewMode },
    wind: { tws: F.tws, aws: F.aws, awaLocal: F.awa },
  });
  if (!REC.has(i)) return;
  rigRecord(i);
  for (const [k, m] of [['batten', dyn[4]], ['roll', dyn[10]]]) {
    const g = m.geometry;
    out.push(`P ${i} ${k} 1 ${arr(g.attributes.position.array)}`);
    if (NRM.has(i)) out.push(`N ${i} ${k} ${arr(g.attributes.normal.array)}`);
  }
  for (const [k, n] of [['mast', 'mast'], ['main', 'mainsail'], ['jib', 'jib']]) {
    const g = named[n].geometry;
    out.push(`P ${i} ${k} ${named[n].visible ? 1 : 0} ${arr(g.attributes.position.array)}`);
    if (NRM.has(i)) out.push(`N ${i} ${k} ${arr(g.attributes.normal.array)}`);
  }
});
writeFileSync(path.join(goldDir, 'BoatSails-hobie.txt'), out.join('\n') + '\n');
console.log(`BoatSails-hobie: ${frames.length} frames, ${out.length} lines, ${(out.join('\n').length / 1024).toFixed(0)} KiB`);
