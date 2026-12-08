// extract_course.mjs — the shoreline autopilot's inputs and reference behaviour for Unity's CourseAutopilot:
//   <assets>/Data/Baked/course.json    landmarks.js's points and obstacles (the course's marks and docks), course.js's
//                                       COURSE settings, and the marks / bounds createCourse computes from them on the
//                                       real terrain (distanceToShore / isWater of the baked terrain)
//   <assets>/Tests/EditMode/Golden/CourseReplay-auto.txt.gz, CourseReplay-keeper.txt.gz
//       every physics step (120 Hz) of a run with the real physics.js and course.js: what the course read (sim.out,
//       sim.st, sim.ctl) and what it did (controls sent, setTackSide / reset calls, phase, gybe stage), so the C# port is
//       replayed open loop against exactly the same inputs. 'auto': start() and 200 s of the loop (both gybes);
//       'keeper': Manual sailing (autopilot off) heading for the shore, the keeper and the hand-back taking over, 90 s.
// Run from the repo root:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_course.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import './stub/browser-loaders.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab');
const imp = (f) => import(pathToFileURL(path.join(repo, f)).href);

const T = await imp('terrain.js');
const terrain = T.createTerrain(null, { quality: 'high', resort: false });
if (!(await terrain.ready)) throw new Error('terrain did not build');
const L = await imp('landmarks.js');
const lm = L.createLandmarks(null, { quality: 'high', heightAt: terrain.heightAt, isWater: terrain.isWater, distanceToShore: terrain.distanceToShore });
if (lm.ready) await lm.ready;
const C = await imp('course.js');
const P = await imp('physics.js');

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const points = pick(lm.points, ['nicBeach', 'resortTower', 'boardwalkStart', 'boardwalk']);
for (const k of Object.keys(points)) points[k] = points[k] ? { x: points[k].x, z: points[k].z } : null;
const obstacles = lm.obstacles.map((o) => ({ x: o.x, z: o.z, r: o.r || 0 }));

const CREW = ['tramp', 'hike', 'trapeze'];
function record(name, setup, seconds) {
  const sim = P.createSim();
  const calls = [];
  const wrap = { ...sim, get ctl() { return sim.ctl; }, get st() { return sim.st; }, get out() { return sim.out; },
    setControls(c) { calls.push('C' + Object.entries(c).map(([k, v]) => `${k}=${typeof v === 'number' ? v : v}`).join(',')); return sim.setControls(c); },
    setTackSide(s) { calls.push('T' + s); return sim.setTackSide(s); },
    reset(o) { calls.push('R' + JSON.stringify(o)); return sim.reset(o); } };
  const course = C.createCourse(wrap, { distanceToShore: terrain.distanceToShore, isWater: terrain.isWater, points: lm.points, obstacles: lm.obstacles,
    canTakeOver: () => true, onTakeover: () => calls.push('H') });
  setup(sim, course);
  const lines = [`# ${name}: per step: t | out px pz heading roll flight speedKt sideF capsized | st t tackSide p | ctl twa mainSheet jibSheet crewMode autoRake | calls | phase gybeStage`];
  lines.push('# marks ' + JSON.stringify(course.marks) + ' bounds ' + JSON.stringify(course.bounds));
  if (calls.length) { lines.push('# setup calls ' + calls.join(';')); calls.length = 0; }
  const h = 1 / 120, n = Math.round(seconds * 120);
  for (let i = 0; i < n; i++) {
    sim.step(h);
    const o = sim.out, s = sim.st, c = sim.ctl;
    const before = [o.px, o.pz, o.heading, o.roll, o.flight, o.speedKt, o.sideF, o.capsized ? 1 : 0, '|', s.t, s.tackSide, s.p, '|', c.twa, c.mainSheet, c.jibSheet, CREW.indexOf(c.crewMode), c.autoRake ? 1 : 0].join(' ');
    course.update(h, o);
    lines.push(`${before} | ${calls.join(';') || '-'} | ${course.phase} ${course.gybeStage || '-'}`);
    calls.length = 0;
  }
  writeFileSync(path.join(assets, 'Tests', 'EditMode', 'Golden', `CourseReplay-${name}.txt.gz`), gzipSync(lines.join('\n') + '\n', { level: 9 }));
  return { course, steps: n };
}

const auto = record('auto', (sim, course) => course.start(), 200);
// keeper: a Manual sailor on port tack broad reaching in toward the City Park shore (TWA 130°), autopilot off
record('keeper', (sim, course) => {
  const x = 620, z = course.corridorZ(x, 140);
  sim.reset({ twa: 130, mainSheet: 64, jibSheet: 62, crewMode: 'trapeze', u0: 6, px: x, pz: z, tackSide: -1, autoRake: true });
}, 90);

const out = { points, obstacles, config: C.COURSE, marks: auto.course.marks, bounds: auto.course.bounds };
writeFileSync(path.join(assets, 'Data', 'Baked', 'course.json'), JSON.stringify(out, null, 1));
console.log(`course: ${obstacles.length} obstacles, marks xW ${out.marks.xW.toFixed(1)} xE ${out.marks.xE.toFixed(1)}; replays written`);
