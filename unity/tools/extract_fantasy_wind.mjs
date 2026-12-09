// extract_fantasy_wind.mjs — the data each fantasy map's windField() closes over (phase 7d-2d), as <assets>/Data/Baked/fantasy/fantasy-<id>-wind.json.
// The maps keep these module-private, so a copy of each module is loaded that also exports them (after buildScene, which finishes some lists).
// The formulas themselves are FantasyWinds.cs (hand port, checked against Golden/FantasyWind-<id>.txt).
// Run from the repo root:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_fantasy_wind.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const outDir = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab', 'Data', 'Baked', 'fantasy');
const tmp = path.join(os.tmpdir(), 'foillab-fantasy-wind'); mkdirSync(tmp, { recursive: true });
const dir = path.join(repo, 'src', 'maps', 'fantasy');
const core = await import(pathToFileURL(path.join(dir, 'core.js')).href), mats = await import(pathToFileURL(path.join(dir, 'materials.js')).href);

const NAMES = {   // module constants the windField reads (plus ZW and the slush list for the labyrinth)
  'bioluminescent-trench': [], 'sunken-megacity': ['SITES'], 'cloud-sea': ['PEAKS'], 'volcanic-caldera': ['VENTS', 'AMPHI'], 'antarctic-labyrinth': ['BERGS', 'SLUSH', 'ZW'],
  'flooded-canopy': ['TREES', 'SHAFT_GROUPS'], 'prismatic-salt-flats': ['GATES'], 'astral-coral-reverie': ['HEROES'], 'clockwork-lotus': ['LOTUS'], 'chromatic-mirage': ['POOLS'],
};
const slim = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 1e9) / 1e9 : k === 'rel' || typeof x === 'function' || (x && typeof x === 'object' && x.isObject3D) ? undefined : x)));
for (const [id, names] of Object.entries(NAMES)) {
  let src = readFileSync(path.join(dir, id + '.js'), 'utf8');
  src = src.replace(/from '\.\/([^']+)'/g, (_, f) => `from '${pathToFileURL(path.join(dir, f)).href}'`);
  src += `\nexport const __WIND = () => ({ ${names.join(', ')} });\n`;
  const file = path.join(tmp, id + '.mjs'); writeFileSync(file, src);
  const m = await import(pathToFileURL(file).href), d = m.default;
  const U = core.createSharedUniforms();
  d.buildScene(new THREE.Group(), core.createKit({ U, T: d.tile, quality: 'high', fxMaterial: (u, o) => mats.fxMaterial(u, o) }));
  const data = slim(m.__WIND());
  writeFileSync(path.join(outDir, `fantasy-${id}-wind.json`), JSON.stringify(data));
  console.log(id, Object.entries(data).map(([k, v]) => `${k}:${Array.isArray(v) ? v.length : v}`).join(' '));
}
