// probe_class_boats.mjs — which nodes of each classBoats.js model move, and with which S input (phase 7 survey). Run: node --import ./unity/tools/stub/register-boat.mjs unity/tools/probe_class_boats.mjs
import * as THREE from 'three';
import { createClassBoats } from '/home/claude/foil-lab/classBoats.js';
const cb = createClassBoats(new THREE.Group());
const base = () => ({ t: 1, dt: 10, rudder: 0, foil: 'J', sail: { mainAngle: 0.3, jibAngle: 0.2, jibFurl: 1, mainLuff: 0, jibLuff: 0, mainLoad: 0.5, jibLoad: 0.5 }, crew: { x: -0.4, side: 1, mode: 'tramp', lever: 0.6 }, wind: { awaLocal: 0.6, tws: 7, aws: 8 } });
const vars = { mainAngle: (S) => S.sail.mainAngle = -0.7, jibAngle: (S) => S.sail.jibAngle = -0.6, side: (S) => S.crew.side = -1, hike: (S) => S.crew.mode = 'hike', trap: (S) => S.crew.mode = 'trapeze', rudder: (S) => S.rudder = 0.4, crewx: (S) => S.crew.x = 0.2, awa: (S) => S.wind.awaLocal = -0.8, load: (S) => S.sail.mainLoad = 0.9 };
const key = (o) => o.matrix.elements.map(v => v.toFixed(5)).join();
for (const [id, m] of Object.entries(cb.models)) {
  const nodes = []; m.group.traverse(o => nodes.push(o));
  const run = (f) => { const S = base(); f && f(S); for (let i = 0; i < 4; i++) m.update(S); m.group.updateMatrixWorld(true); return nodes.map(key); };
  const b = run(null); const rep = {};
  for (const [vn, f] of Object.entries(vars)) { try { const r = run(f); r.forEach((k, i) => { if (k !== b[i]) (rep[vn] ||= []).push(nodes[i].name || nodes[i].type + i); }); run(null); } catch (e) { rep[vn] = ['ERR ' + e.message]; } }
  console.log(id, JSON.stringify(Object.fromEntries(Object.entries(rep).map(([k, v]) => [k, v.length + ':' + v.slice(0, 4).join('|')]))));
}
