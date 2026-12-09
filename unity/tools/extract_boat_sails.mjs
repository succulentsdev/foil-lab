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
const base = { side: 1, tws: 15 * KT, aws: 18 * KT, awa: 0.9, mainAngle: 0.7, jibAngle: 0.65, mainLoad: 0.8, mainLuff: 0, jibLoad: 0.7, jibLuff: 0, jibFurl: 1 };
const segs = [
  [60, {}],                                                                           // sheeted, steady
  [60, { side: -1, mainAngle: -0.7, jibAngle: -0.65, awa: -0.9 }],                     // tack: the sail swings across, camber side flips
  [40, { side: -1, mainAngle: -0.25, jibAngle: -0.22, mainLoad: 0.2, mainLuff: 0.6, jibLoad: 0.15, jibLuff: 0.5, jibFurl: 0.5, awa: -0.5 }],   // eased, luffing, jib half furled
  [40, { side: -1, mainAngle: -0.9, jibAngle: -0.8, mainLoad: 0.95, aws: 26 * KT, tws: 20 * KT, awa: -0.8 }],   // sheeted hard in a gust
];
const frames = [{ t: 0, dt: 0, side: 1, tws: 15 * KT, aws: 15 * KT, awa: 0.6, mainAngle: -0.2, jibAngle: -0.18, mainLoad: 0.6, mainLuff: 0, jibLoad: 0.6, jibLuff: 0, jibFurl: 1 }];
let t = 0; const dt = 1 / 60;
for (const [n, patch] of segs) for (let i = 0; i < n; i++) { t += dt; frames.push({ t, dt, ...base, ...patch }); }
const REC = new Set([0, 1, 20, 59, 61, 75, 119, 130, 150, 165, 200]), NRM = new Set([0, 59, 130, 200]);

const out = ['# boat.js update(S) sail scenario (extract_boat_sails.mjs). S i t dt side tws aws awa mainAngle jibAngle mainLoad mainLuff jibLoad jibLuff jibFurl'];
const f = (v) => String(Math.fround(v));
const arr = (a) => Array.from(a, f).join(' ');
const idxOf = (m) => m.geometry.index.array;
const recordIndex = () => { for (const [k, n] of [['mast', 'mast'], ['main', 'mainsail'], ['jib', 'jib']]) { const ia = idxOf(named[n]); out.push(`I ${k} ${ia.length} ${fnvOf(ia)} ${named[n].geometry.attributes.position.count}`); } };
frames.forEach((F, i) => {
  out.push(['S', i, F.t, F.dt, F.side, F.tws, F.aws, F.awa, F.mainAngle, F.jibAngle, F.mainLoad, F.mainLuff, F.jibLoad, F.jibLuff, F.jibFurl].join(' '));
});
// replay on a fresh boat (frame 0 is the construction call), recording
const boat2 = B.createBoat({ merge: true });
for (const k of Object.keys(named)) delete named[k];
boat2.group.traverse((o) => { if (o.isMesh && ['mast', 'mainsail', 'jib'].includes(o.name) && !named[o.name]) named[o.name] = o; });
for (const n of ['mast', 'mainsail', 'jib']) if (!named[n]) throw new Error('mesh ' + n + ' not found');
recordIndex();
frames.forEach((F, i) => {
  if (i > 0) boat2.update({
    t: F.t, dt: F.dt, foil: 'J',
    sail: { mainAngle: F.mainAngle, jibAngle: F.jibAngle, jibFurl: F.jibFurl, mainLuff: F.mainLuff, jibLuff: F.jibLuff, mainLoad: F.mainLoad, jibLoad: F.jibLoad },
    crew: { x: -0.4, side: F.side, mode: 'tramp', lever: 0.6 },
    wind: { tws: F.tws, aws: F.aws, awaLocal: F.awa },
  });
  if (!REC.has(i)) return;
  for (const [k, n] of [['mast', 'mast'], ['main', 'mainsail'], ['jib', 'jib']]) {
    const g = named[n].geometry;
    out.push(`P ${i} ${k} ${named[n].visible ? 1 : 0} ${arr(g.attributes.position.array)}`);
    if (NRM.has(i)) out.push(`N ${i} ${k} ${arr(g.attributes.normal.array)}`);
  }
});
writeFileSync(path.join(goldDir, 'BoatSails-hobie.txt'), out.join('\n') + '\n');
console.log(`BoatSails-hobie: ${frames.length} frames, ${out.length} lines, ${(out.join('\n').length / 1024).toFixed(0)} KiB`);
