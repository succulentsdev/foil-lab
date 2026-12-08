// extract_fw.mjs — the Firewatch art layer (palette.js + fog.js + firewatchAtmosphere.js) for the Unity port, run with
// three r160's real maths (stub/three-terrain.mjs):
//   <out>/palette.json        PRESET_ORDER, PRESETS, LOOKS_X, C_KEYS, N_KEYS (the tables Palette.cs ports), and golden
//                             results: every SKY_PRESETS look through applyPreset (P.c linear, P.n, sunDir, the 64-texel
//                             fog ramp), plain and with two water looks, and setCpuGrade(true) (the phone path)
//   <out>/glsl/FW_FOG.glsl    fog.js FOG_GLSL (palette uniforms + fwFog)
//   <glsl>/WATER_FS_FW.glsl,  env.js's water fragment shaders after firewatchAtmosphere.js flattenWater's onBeforeCompile
//   WATER_FS_LITE_FW.glsl     (shore-foam tint, palette body flatten, shared fog; gated by uFwWater * uDay as on the web)
//   <glsl>/FW_FLAT_GROUND.glsl, flattenTerrain's block as fw_flat(fwAlb) (palette ground / tree, wrap light, fwFog), and
//   FW_FLAT_TREE.glsl         unifyMaterial's shadow tint as fw_shadowTint(ind) after FOG_GLSL (FW_UNIFY.glsl)
//   <glsl>/FW_CLOUDS_FS.glsl  clouds.js's fragment shader; <out>/clouds.json the cloud field (lobes, placement, drift,
//                             the unit icosahedra) and golden vertices / positions for both detail levels
// Run from the repo root after extract_env.mjs:
//   node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_fw.mjs <extract_env out dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const out = path.resolve(process.argv[2]);
mkdirSync(path.join(out, 'glsl'), { recursive: true });
const abs = (src) => src.replace(/from '\.\/([^']+)'/g, (_, f) => `from '${pathToFileURL(path.join(repo, f)).href}'`);

// palette.js with its private tables exported
let pal = abs(readFileSync(path.join(repo, 'palette.js'), 'utf8')) + '\nexport { LOOKS_X, C_KEYS, N_KEYS, buildRamp, rampData };\n';
writeFileSync(path.join(out, 'palette_export.mjs'), pal);
const PM = await import(pathToFileURL(path.join(out, 'palette_export.mjs')).href);

// fog.js: FOG_GLSL is a string, but its module top reads THREE.ShaderChunk (absent here): load a copy without the chunk
// installer, importing the same palette instance
let fog = readFileSync(path.join(repo, 'fog.js'), 'utf8');
fog = fog.replace(/\/\/ built-in materials:[\s\S]*?\nexport function installFogChunks\(\) \{[\s\S]*?\n\}\n/, 'export function installFogChunks() {}\n');
fog = fog.replace(/from '\.\/palette\.js'/, `from '${pathToFileURL(path.join(out, 'palette_export.mjs')).href}'`);
writeFileSync(path.join(out, 'fog_export.mjs'), fog);
const FM = await import(pathToFileURL(path.join(out, 'fog_export.mjs')).href);
writeFileSync(path.join(out, 'glsl', 'FW_FOG.glsl'), FM.FOG_GLSL);

// firewatchAtmosphere.js flattenWater, verbatim, on stand-ins for sky.js / clouds.js
const stub = path.join(out, 'fw_stubs.mjs');
writeFileSync(stub, 'export function makeSky() { return {}; }\nexport function makeClouds() { return {}; }\n');
let fw = readFileSync(path.join(repo, 'firewatchAtmosphere.js'), 'utf8');
fw = fw.replace(/from '\.\/fog\.js'/, `from '${pathToFileURL(path.join(out, 'fog_export.mjs')).href}'`)
  .replace(/from '\.\/palette\.js'/, `from '${pathToFileURL(path.join(out, 'palette_export.mjs')).href}'`)
  .replace(/from '\.\/(sky|clouds)\.js'/g, `from '${pathToFileURL(stub).href}'`) + '\nexport { flattenWater, flattenTerrain, unifyMaterial };\n';
writeFileSync(path.join(out, 'fw_export.mjs'), fw);
const W = await import(pathToFileURL(path.join(out, 'fw_export.mjs')).href);
for (const name of ['WATER_FS', 'WATER_FS_LITE']) {
  const mat = { userData: {}, onBeforeCompile: null, customProgramCacheKey: () => '' };
  W.flattenWater(mat);
  const sh = { fragmentShader: readFileSync(path.join(out, 'glsl', name + '.glsl'), 'utf8'), vertexShader: '', uniforms: {} };
  mat.onBeforeCompile(sh, null);
  if (!sh.fragmentShader.includes('uFwWater * uDay')) throw new Error(`flattenWater did not patch ${name}`);
  writeFileSync(path.join(out, 'glsl', name + '_FW.glsl'), sh.fragmentShader);
}

// flattenTerrain (terrain.js ground / tree materials): its onBeforeCompile on a stand-in fragment shader carrying only the
// markers it needs, so the spliced block comes out verbatim as fw_flat(fwAlb) (fwAlb: diffuseColor before lighting)
for (const [kind, file] of [['ground', 'FW_FLAT_GROUND'], ['tree', 'FW_FLAT_TREE']]) {
  const mat = { userData: {}, onBeforeCompile: null, customProgramCacheKey: () => 'cda-terrain-' + kind };
  W.flattenTerrain(mat, kind);
  const sh = { vertexShader: '', uniforms: {}, fragmentShader: 'varying vec3 vTerWorld;\nvarying float vTerSlope;\n'
    + (kind === 'tree' ? 'varying vec3 vTreeLoc;\n' : '') + 'void fw_flat_body() {\n#include <lights_fragment_begin>\n#include <premultiplied_alpha_fragment>\n}\n' };
  mat.onBeforeCompile(sh, null);
  let f = sh.fragmentShader;
  const cut = (a, b) => { if (!f.includes(a)) throw new Error(`flattenTerrain ${kind}: '${a.trim()}' missing`); f = f.replace(a, b); };
  cut('vec3 fwAlb;\n', '');
  cut('fwAlb = diffuseColor.rgb;\n', '');
  cut('void fw_flat_body() {', 'void fw_flat(vec3 fwAlb) {');
  if (kind === 'tree' && !f.includes('vTreeLoc.y')) throw new Error('flattenTerrain tree: no vTreeLoc ramp');
  writeFileSync(path.join(out, 'glsl', file + '.glsl'), f);
}
// unifyMaterial (every other lit built-in material): the shadow tint it splices after <lights_fragment_end>, as a
// function of the indirect diffuse; its fog is fwFog through three's fog chunk (FOG_GLSL, prepended)
{
  const mat = { isMeshStandardMaterial: true, userData: {}, roughness: 0.5, metalness: 0, onBeforeCompile: null, customProgramCacheKey: () => '' };
  W.unifyMaterial(mat);
  if (mat.roughness !== 1 || mat.metalness !== 0) throw new Error('unifyMaterial: matte settings moved');
  const sh = { vertexShader: '', uniforms: {}, fragmentShader: 'void fw_tint_body() {\n#include <lights_fragment_end>\n}\n' };
  mat.onBeforeCompile(sh, null);
  const m = /#include <lights_fragment_end>\n([\s\S]*)\n\}\n?$/.exec(sh.fragmentShader);
  if (!m || !m[1].includes('uP_shadowTintAmt')) throw new Error('unifyMaterial: shadow tint block not found');
  writeFileSync(path.join(out, 'glsl', 'FW_UNIFY.glsl'), FM.FOG_GLSL
    + 'vec3 fw_shadowTint(vec3 fwInd) {\n' + m[1].split('reflectedLight.indirectDiffuse').join('fwInd') + '\n  return fwInd;\n}\n');
}

// clouds.js: the fragment shader, and the cloud field as built (lobes per cloud, cluster placement and drift), plus three's
// unit icosahedra (detail 2, and 1 for makeClouds({ lite })); the vertices are rebuilt from these in FwClouds.cs
{
  let cs = abs(readFileSync(path.join(repo, 'clouds.js'), 'utf8'));
  const rep = (a, b) => { if (cs.split(a).length !== 2) throw new Error(`clouds.js: anchor moved: ${a}`); cs = cs.replace(a, b); };
  rep('function addCloud(out, lobes, ox, oy, oz, seed) {', 'function addCloud(out, lobes, ox, oy, oz, seed) {\n  __rec.push({ lobes: lobes.map((l) => l.slice()), ox, oy, oz, seed });');
  rep('      const geo = new THREE.BufferGeometry();', '      __clouds.push(__rec.splice(0));\n      const geo = new THREE.BufferGeometry();');
  rep('  return { group, update, material: mat };', '  return { group, update, material: mat, clusters };');
  cs += '\nconst __rec = []; export const __clouds = [];\nexport { LAYERS, ANCHOR, NORTH, EAST, WIND, DETAIL };\n';
  const cp = path.join(out, 'clouds_export.mjs');
  writeFileSync(cp, cs);
  const CM = await import(pathToFileURL(cp).href);
  const ico = (d) => { const g = new THREE.IcosahedronGeometry(1, d); return Array.from(g.attributes.position.array); };
  const built = {};
  for (const lite of [false, true]) {
    CM.__clouds.length = 0;
    const c = CM.makeClouds({ lite });
    if (!lite) writeFileSync(path.join(out, 'glsl', 'FW_CLOUDS_FS.glsl'), c.material.fragmentShader);
    const meshes = c.group.children, gold = [];
    meshes.forEach((m, i) => {
      const P = m.geometry.attributes.position.array, N = m.geometry.attributes.normal.array, H = m.geometry.attributes.aH.array;
      const n = P.length / 3, picks = [0, 1, Math.floor(n / 3), Math.floor(n / 2) + 7, n - 1];
      gold.push({ n, v: picks.map((k) => [k, P[3 * k], P[3 * k + 1], P[3 * k + 2], N[3 * k], N[3 * k + 1], N[3 * k + 2], H[k]]) });
    });
    const at = (t) => { c.update(t, true); return meshes.map((m) => [m.position.x, m.position.y, m.position.z]); };
    built[lite ? 'lite' : 'high'] = { clouds: CM.__clouds.map((cl) => cl.slice()), gold, pos0: at(0), pos1: at(1234.5),
      occU: { n: CM.CLOUD_U.uCloudN.value, c: CM.CLOUD_U.uCloudC.value.map((v) => v.toArray()), r: CM.CLOUD_U.uCloudR.value.map((v) => v.toArray()) },
      meta: c.clusters.map((k) => ({ e: k.e, n: k.n, base: k.base, er: k.er, speed: k.speed, order: k.mesh.renderOrder,
        occ: k.occ, cx: k.cx, hx: k.hx, top: k.top, depth: k.depth })) };
  }
  if (JSON.stringify(built.high.clouds) !== JSON.stringify(built.lite.clouds)) throw new Error('clouds: lite changed the lobes');
  writeFileSync(path.join(out, 'clouds.json'), JSON.stringify({
    anchor: CM.ANCHOR.toArray(), north: CM.NORTH.toArray(), east: CM.EAST.toArray(), detail: CM.DETAIL,
    unit: { [CM.DETAIL]: ico(CM.DETAIL), [CM.DETAIL - 1]: ico(CM.DETAIL - 1) },
    clouds: built.high.clouds, meta: built.high.meta, topLite: built.lite.meta.map((k) => k.top), cloudMax: CM.CLOUD_MAX,
    golden: { high: built.high, lite: built.lite },
  }));
  for (const b of Object.values(built)) delete b.clouds;
  console.log(`extract_fw: ${built.high.meta.length} cloud clusters, flattenTerrain ground / tree, unifyMaterial tint`);
}

// tables + golden
const hexes = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v]));
const snap = () => ({
  c: Object.fromEntries(PM.C_KEYS.map((k) => [k, [PM.P.c[k].r, PM.P.c[k].g, PM.P.c[k].b]])),
  n: Object.fromEntries(PM.N_KEYS.map((k) => [k, PM.P.n[k]])),
  sunDir: [PM.P.sunDir.x, PM.P.sunDir.y, PM.P.sunDir.z],
  ramp: Array.from(PM.rampData), timeOfDay: PM.P.timeOfDay,
});
const golden = [];
const WL = { alpine: [{ waterNear: 0x2fa8b0, waterFar: 0x1a5f8c }, null], glass: [null, { waterFlat: 0.45 }] };   // app.js WATER_LOOKS
for (const name of PM.SKY_PRESETS) { PM.setWaterLook(null, null); PM.applyPreset(name); golden.push({ preset: name, water: null, grade: false, ...snap() }); }
for (const [w, [c, n]] of Object.entries(WL)) for (const name of ['morning', 'dusk', 'storm']) {
  PM.applyPreset(name); PM.setWaterLook(c, n); golden.push({ preset: name, water: w, grade: false, ...snap() });
}
PM.setWaterLook(null, null);
PM.setCpuGrade(true);
for (const name of ['morning', 'golden', 'overcast']) { PM.applyPreset(name); golden.push({ preset: name, water: null, grade: true, ...snap() }); }
PM.setCpuGrade(false);
PM.setTimeOfDay(1.5); golden.push({ preset: 'tod1.5', water: null, grade: false, ...snap() });
writeFileSync(path.join(out, 'palette.json'), JSON.stringify({
  order: PM.PRESET_ORDER, cKeys: PM.C_KEYS, nKeys: PM.N_KEYS, presets: hexes(PM.PRESETS), looksX: hexes(PM.LOOKS_X), skyPresets: PM.SKY_PRESETS, golden,
}));
console.log(`extract_fw: ${golden.length} golden looks, FW water shaders, FW_FOG`);
