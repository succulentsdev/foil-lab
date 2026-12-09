// extract_terrain.mjs — runs the web build's createTerrain() in Node and bakes everything it builds for Unity:
//   <assets>/Data/Baked/terrain/terrain-<quality>.bytes   gzip of the binary layout below (TerrainBake.cs reads it)
//   <assets>/Tests/EditMode/Golden/TerrainBake.txt         per-mesh counts and FNV-1a hashes of every array
//   <assets>/Tests/EditMode/Golden/TerrainQueries.txt      heightAt / isWater / distanceToShore / beachAt samples
// three.js is three r160's real source (stub/three-terrain.mjs), so the geometry, instance matrices and colours are the
// browser's own arrays. terrain.js goes down its browser path (fetch + createImageBitmap + OffscreenCanvas for the DEMs,
// the baked shore field, the lidar trees), emulated here on file: URLs; the DEM PNGs are decoded byte-exact, which is
// what a canvas returns for these opaque 8-bit RGB images with colorSpaceConversion 'none'.
// Run from the repo root:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_terrain.mjs [high|low]
//
// Layout: fltb.mjs (version 1).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab');
const quality = process.argv[2] === 'low' ? 'low' : 'high';
// a lake id as the third argument bakes that sailing area (areas.js reads ?lake= from location); default cda
const lake = process.argv[3] && process.argv[3] !== 'cda' ? process.argv[3] : null;
if (lake) globalThis.location = { search: '?lake=' + lake, hash: '' };
const suffix = lake ? '-' + lake : '';

import { writeFLTB, fnvOf } from './fltb.mjs';
import { decodePng } from './stub/browser-loaders.mjs';   // fetch / createImageBitmap / OffscreenCanvas on file: URLs

// ---- build ---------------------------------------------------------------------------------------------
const T = await import(pathToFileURL(path.join(repo, 'terrain.js')).href);
const terrain = T.createTerrain(null, { quality, resort: false });
if (!(await terrain.ready)) throw new Error('createTerrain did not build');
if (!lake && !terrain.shoreField.ready) throw new Error('baked shore field not applied');
const group = terrain.group;
group.updateMatrixWorld(true);

// ---- write (fltb.mjs: the layout is described there) -----------------------------------------------------
const { body, golden, meshes, mats } = writeFLTB(group, { tag: quality, title: `terrain-${quality}${suffix}: createTerrain() bake` });
const fnv = fnvOf;
const outDir = path.join(assets, 'Data', 'Baked', 'terrain');
mkdirSync(outDir, { recursive: true });
const gz = gzipSync(body, { level: 9 });
writeFileSync(path.join(outDir, `terrain-${quality}${suffix}.bytes`), gz);
mkdirSync(path.join(assets, 'Tests', 'EditMode', 'Golden'), { recursive: true });
writeFileSync(path.join(assets, 'Tests', 'EditMode', 'Golden', `TerrainBake-${quality}${suffix}.txt`), golden.join('\n') + '\n');

// ---- query samples (the terrain's own heightAt / isWater / distanceToShore / beachAt, world m, shift 0) -------------
if (quality === 'high') {
  let s = 0x2545f491; const rnd = () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d); s = Math.imul(s ^ (s >>> 12), 0x297a2d39); return ((s ^= s >>> 15) >>> 0) / 4294967296; };
  const q = ['# x z heightAt isWater distanceToShore beachAt (terrain.js, world m, shift 0); rings round the course, then wide'];
  const pts = [];
  for (let i = 0; i < 400; i++) pts.push(lake ? [-1500 + rnd() * 3000, -1500 + rnd() * 3000] : [-600 + rnd() * 2600, -1400 + rnd() * 2600]);   // shore field and course (a lake: round its origin)
  for (let i = 0; i < 200; i++) pts.push([-15000 + rnd() * 30000, -15000 + rnd() * 30000]);   // mid level
  for (let i = 0; i < 100; i++) pts.push([-45000 + rnd() * 90000, -45000 + rnd() * 90000]);   // far level and beyond
  for (const [x, z] of pts) q.push([x, z, terrain.heightAt(x, z), terrain.isWater(x, z) ? 1 : 0, terrain.distanceToShore(x, z), terrain.beachAt(x, z)].map((v) => String(v)).join(' '));   // shortest round-trip doubles
  writeFileSync(path.join(assets, 'Tests', 'EditMode', 'Golden', `TerrainQueries${suffix}.txt`), q.join('\n') + '\n');
}
console.log(`terrain-${quality}${suffix}: ${meshes.length} meshes, ${mats.length} materials, ${(body.length / 1048576).toFixed(1)} MiB raw, ${(gz.length / 1048576).toFixed(1)} MiB gz`);
