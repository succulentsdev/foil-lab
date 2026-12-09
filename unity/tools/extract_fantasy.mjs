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
import { maskOf } from './fantasy_features.mjs';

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
  // update() moves some props with the boat (the horizon rings, a far volcano ...): found by running it with the boat at two places, on a second copy of the scene.
  // follow = [dx/dBoatX, dz/dBoatZ] of the mesh's translation (its first instance's for instanced props), 0 or 1 in practice
  const follow = new Map();
  {
    const kit2 = core.createKit({ U: core.createSharedUniforms(), T: d.tile, quality: 'high', fxMaterial: (u, o) => mats.fxMaterial(u, o) });
    const g2 = new THREE.Group(), b2 = d.buildScene(g2, kit2), ms2 = []; g2.traverse((o) => { if (o.isMesh) ms2.push(o); });
    const tr = (o) => { if (o.isInstancedMesh) return [o.instanceMatrix.array[12], o.instanceMatrix.array[14]]; g2.updateMatrixWorld(true); return [o.matrixWorld.elements[12], o.matrixWorld.elements[14]]; };
    if (b2 && b2.update) {
      b2.update(0.016, 0, new THREE.Vector3(0, 0, 0)); const t0 = ms2.map(tr);
      b2.update(0.016, 0, new THREE.Vector3(100, 0, -60)); const t1 = ms2.map(tr);
      ms2.forEach((o, i) => { const fx = (t1[i][0] - t0[i][0]) / 100, fz = (t1[i][1] - t0[i][1]) / -60; if (Math.abs(fx) > 0.01 || Math.abs(fz) > 0.01) follow.set(i, [Math.round(fx * 1000) / 1000, Math.round(fz * 1000) / 1000]); });
    }
  }
  // update() animation of plain (non-instanced) meshes, sampled: ANIM_F world matrices, ANIM_DT s apart, stepping update() in order so dt-accumulated spins carry on
  // (the loop wraps at ANIM_F * ANIM_DT, so a spin or a slow sine pops once per loop). Instanced props go to <id>-anim.bytes.
  const ANIM_F = 48, ANIM_DT = 2, anim = new Map(), animI = new Map();
  const inst12 = (o) => { const a = o.instanceMatrix.array, r = []; for (let n = 0; n < o.count; n++) { const b = n * 16; r.push(a[b], a[b + 1], a[b + 2], a[b + 4], a[b + 5], a[b + 6], a[b + 8], a[b + 9], a[b + 10], a[b + 12], a[b + 13], a[b + 14]); } return r; };
  {
    const kit3 = core.createKit({ U: core.createSharedUniforms(), T: d.tile, quality: 'high', fxMaterial: (u, o) => mats.fxMaterial(u, o) });
    const g3 = new THREE.Group(), b3 = d.buildScene(g3, kit3), ms3 = []; g3.traverse((o) => { if (o.isMesh) ms3.push(o); });
    if (b3 && b3.update) {
      const boat3 = new THREE.Vector3(0, 0, 0), frames = [];
      for (let k = 0; k < ANIM_F; k++) { b3.update(ANIM_DT, k * ANIM_DT, boat3); g3.updateMatrixWorld(true); frames.push(ms3.map((o) => (o.isInstancedMesh ? inst12(o) : Array.from(o.matrixWorld.elements)))); }
      ms3.forEach((o, i) => {
        if (o.isInstancedMesh) {   // instanced props: [frame][instance][12] (the 3x4 of each instance matrix), kept in <id>-anim.bytes
          let mv = false; for (let k = 1; k < ANIM_F && !mv; k++) for (let j = 0; j < frames[k][i].length; j++) if (Math.abs(frames[k][i][j] - frames[0][i][j]) > 1e-4) { mv = true; break; }
          if (mv) animI.set(i, { count: o.count, data: Float32Array.from(frames.flatMap((f) => f[i])) });
          return;
        }
        let moves = false; for (let k = 1; k < ANIM_F && !moves; k++) for (let j = 0; j < 16; j++) if (Math.abs(frames[k][i][j] - frames[0][i][j]) > 1e-4) { moves = true; break; }
        if (moves) anim.set(i, frames.flatMap((f) => f[i].map((v) => Math.round(v * 1e4) / 1e4)));
      });
    }
  }
  const order = []; g.traverse((o) => { if (o.isMesh) order.push(o); });
  const { body, golden } = writeFLTB(g, {
    tag: d.id, title: `fantasy ${d.id}`,
    v2: {
      meshExtra: (o) => ({ noWrap: !!(o.userData && o.userData.noWrap), layers: o.layers ? o.layers.mask : 1, follow: follow.get(order.indexOf(o)) || [0, 0], anim: anim.get(order.indexOf(o)) || undefined }),
      // the fx material as FantasyMapView reads it: feature mask (additive included), colours (linear) and the numeric uniforms by short name
      matExtra: (m) => {
        const u = m.uniforms || {}, a = (k) => { const v = u[k] && u[k].value; return v && v.toArray ? v.toArray() : v; };
        return { fx: !!m.userData.fx, feat: maskOf(m.defines), color: a('uColor'), color2: a('uColor2'), emissive: a('uEmissive'), emissive2: a('uEmissive2'), rim: a('uRim'),
          rimPow: a('uRimPow'), params: a('uParams'), params2: a('uParams2'), detail: a('uDetail'), alpha: a('uAlpha'), spec: a('uSpec'), sway: a('uSway') };
      },
      rootExtra: { id: d.id, tile: d.tile },
    },
  });
  writeFileSync(path.join(outDir, `fantasy-${d.id}.bytes`), gzipSync(body, { level: 9 }));
  if (animI.size) {   // FANM: u32 magic, u32 frames, u32 meshes; per mesh u32 meshIndex (bake order), u32 instances, f32[frames * instances * 12]; gzip
    const parts = [Buffer.alloc(12)]; parts[0].writeUInt32LE(0x4d4e4146, 0); parts[0].writeUInt32LE(ANIM_F, 4); parts[0].writeUInt32LE(animI.size, 8);
    for (const [i, m] of animI) { const h = Buffer.alloc(8); h.writeUInt32LE(i, 0); h.writeUInt32LE(m.count, 4); parts.push(h, Buffer.from(m.data.buffer)); }
    writeFileSync(path.join(outDir, `fantasy-${d.id}-anim.bytes`), gzipSync(Buffer.concat(parts), { level: 9 }));
  }
  core.applyAtmosphere(U, d.atmosphere || {});   // the resolved shared sky / light / fog uniforms (core.js defaults applied): u = [{ n, v: [..] }]
  const SKY_U = ['uSunDir', 'uSunCol', 'uAmbSky', 'uAmbGround', 'uFogCol', 'uFogSun', 'uFogDen', 'uFogHeight', 'uZenith', 'uMid', 'uHorizon', 'uBelow', 'uSunDisc', 'uSun',
    'uNebA', 'uNebB', 'uNebC', 'uNeb', 'uNebAxis', 'uAurA', 'uAurB', 'uAur', 'uCloudLit', 'uCloudDark', 'uCloud', 'uStars'];
  const u = SKY_U.map((n) => { const v = U[n].value; return { n, v: typeof v === 'number' ? [v] : v.toArray() }; });
  const wm = mats.waterMaterial(U, null); mats.applyWater(wm, d.waterUniforms || {});   // the water's resolved uniforms: w = [{ n, v: [..] }]
  const WATER_U = ['uDeep', 'uShallow', 'uFoam', 'uGlowA', 'uGlowB', 'uGlowC', 'uLook', 'uFx', 'uFx2', 'uLanes', 'uRing', 'uMirror', 'uSpecPow', 'uFoamAmt', 'uR0', 'uSalt', 'uDispFade'];
  const w = WATER_U.map((n) => { const v = wm.uniforms[n].value; return { n, v: typeof v === 'number' ? [v] : v.toArray() }; });
  const meta = { ...clean({ id: d.id, name: d.name, tagline: d.tagline, category: d.category, tile: d.tile, spawn: d.spawn, atmosphere: d.atmosphere, waterUniforms: d.waterUniforms, particles: d.particles, trail: d.trail }),
    exposure: (d.atmosphere && d.atmosphere.exposure) ?? 1, animFrames: ANIM_F, animDt: ANIM_DT, waveHeight: (d.waterUniforms && d.waterUniforms.waveHeight) ?? 1, u, w };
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
