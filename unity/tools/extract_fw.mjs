// extract_fw.mjs — the Firewatch art layer (palette.js + fog.js + firewatchAtmosphere.js) for the Unity port, run with
// three r160's real maths (stub/three-terrain.mjs):
//   <out>/palette.json        PRESET_ORDER, PRESETS, LOOKS_X, C_KEYS, N_KEYS (the tables Palette.cs ports), and golden
//                             results: every SKY_PRESETS look through applyPreset (P.c linear, P.n, sunDir, the 64-texel
//                             fog ramp), plain and with two water looks, and setCpuGrade(true) (the phone path)
//   <out>/glsl/FW_FOG.glsl    fog.js FOG_GLSL (palette uniforms + fwFog)
//   <glsl>/WATER_FS_FW.glsl,  env.js's water fragment shaders after firewatchAtmosphere.js flattenWater's onBeforeCompile
//   WATER_FS_LITE_FW.glsl     (shore-foam tint, palette body flatten, shared fog; gated by uFwWater * uDay as on the web)
// Run from the repo root after extract_env.mjs:
//   node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_fw.mjs <extract_env out dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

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
  .replace(/from '\.\/(sky|clouds)\.js'/g, `from '${pathToFileURL(stub).href}'`) + '\nexport { flattenWater };\n';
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
