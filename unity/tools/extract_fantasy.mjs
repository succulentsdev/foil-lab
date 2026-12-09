// extract_fantasy.mjs — bakes the ten fantasy maps (src/maps/fantasy/*, phase 7d) for Unity: per map
//   <assets>/Data/Baked/fantasy/fantasy-<id>.bytes   FLTB v2 of buildScene()'s tile at t = 0: every mesh (instanced props included) with its
//                                                    world matrix; each material's extra is { fx: the kit.fx() options } (fxMaterial's colours,
//                                                    features, params ...); mesh extra { noWrap, layers } (instanced props wrap round the boat)
//   <assets>/Data/Baked/fantasy/fantasy-<id>.json    the MapDefinition's data: id, name, tagline, category, tile, spawn, atmosphere, waterUniforms,
//                                                    particles, trail
//   <assets>/Tests/EditMode/Golden/Fantasy-<id>.txt  per-mesh hashes (as the other bakes)
//   <assets>/Tests/EditMode/Golden/FantasyWind-<id>.txt  windField samples (x z t -> speed direction turbulence updraft drag), for the C# port
// The shaders (fx / sky / water / particles / trail), the maps' update() animation and windField are not baked: they are ported by hand.
// Run from the repo root:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_fantasy.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import { writeFLTB } from './fltb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab');
const outDir = path.join(assets, 'Data', 'Baked', 'fantasy'), goldDir = path.join(assets, 'Tests', 'EditMode', 'Golden');
mkdirSync(outDir, { recursive: true }); mkdirSync(goldDir, { recursive: true });
const F = (rel) => import(pathToFileURL(path.join(repo, 'src', 'maps', 'fantasy', rel)).href);
const core = await F('core.js'), mats = await F('materials.js'), idx = await F('index.js');
const only = process.argv[2];
const clean = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'function' ? undefined : x && x.isColor ? '#' + x.getHexString() : x)));

for (const entry of idx.FANTASY_MAPS) {
  if (only && entry.id !== only) continue;
  const d = (await entry.load()).default;
  const U = core.createSharedUniforms();
  const kit = core.createKit({ U, T: d.tile, quality: 'high', fxMaterial: (u, o) => { const m = mats.fxMaterial(u, o); m.userData.fx = o; return m; } });
  const g = new THREE.Group(); g.name = `fantasy.tile.${d.id}`;
  d.buildScene(g, kit);
  g.updateMatrixWorld(true);
  const { body, golden } = writeFLTB(g, {
    tag: d.id, title: `fantasy ${d.id}`,
    v2: {
      meshExtra: (o) => ({ noWrap: !!(o.userData && o.userData.noWrap), layers: o.layers ? o.layers.mask : 1 }),
      matExtra: (m) => ({ fx: clean(m.userData.fx || null), kind: m.userData.fx ? 'fx' : 'other' }),
      rootExtra: { id: d.id, tile: d.tile },
    },
  });
  writeFileSync(path.join(outDir, `fantasy-${d.id}.bytes`), gzipSync(body, { level: 9 }));
  const meta = clean({ id: d.id, name: d.name, tagline: d.tagline, category: d.category, tile: d.tile, spawn: d.spawn, atmosphere: d.atmosphere, waterUniforms: d.waterUniforms, particles: d.particles, trail: d.trail });
  writeFileSync(path.join(outDir, `fantasy-${d.id}.json`), JSON.stringify(meta));
  const wf = [`# windField(x, z, t) -> speed direction turbulence updraft drag, tile coordinates`];
  if (typeof d.windField === 'function') {
    const r = core.rng(7), h = d.tile / 2;
    for (let i = 0; i < 120; i++) {
      const x = (r() * 2 - 1) * h, z = (r() * 2 - 1) * h, t = r() * 300, w = d.windField(x, z, t) || {};
      wf.push([x, z, t, w.speed ?? 1, w.direction ?? 0, w.turbulence ?? 0, w.updraft ?? 0, w.drag ?? 0].join(' '));
    }
  }
  writeFileSync(path.join(goldDir, `Fantasy-${d.id}.txt`), golden.join('\n') + '\n');
  writeFileSync(path.join(goldDir, `FantasyWind-${d.id}.txt`), wf.join('\n') + '\n');
  console.log(`fantasy-${d.id}: ${golden.length - 1} meshes, ${(body.length / 1048576).toFixed(1)} MiB raw, ${(gzipSync(body, { level: 9 }).length / 1048576).toFixed(1)} MiB gz`);
}
