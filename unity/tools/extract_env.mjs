// extract_env.mjs — evaluates the web build's env.js in Node (three.js replaced by stub/three-stub.mjs) and writes
//   <out>/glsl/<NAME>.glsl   the final water / sky GLSL, exactly as the browser compiles it (look tables resolved)
//   <out>/uniforms.json      the water and sky uniforms createEnvironment() builds, at night and after setTimeOfDay('day')
// Run from the repo root:  node --import ./unity/tools/stub/register.mjs unity/tools/extract_env.mjs <out>
// (unity/tools/build_shaders.sh runs it and then glsl2hlsl.py.)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'foillab-env'));
mkdirSync(path.join(out, 'glsl'), { recursive: true });

// env.js keeps its GLSL in module-private constants: load a copy that also exports them
let src = readFileSync(path.join(repo, 'env.js'), 'utf8');
src = src.replace(/from '\.\/([^']+)'/g, (_, f) => `from '${pathToFileURL(path.join(repo, f)).href}'`);
src += '\nexport const __GLSL = { GLSL_COMMON, GLSL_DAYWATER, GLSL_WAVES, GLSL_WAVE_NORMAL, GLSL_SKY, SKY_VS, SKY_FS, WATER_VS, WATER_FS, WATER_FS_LOW, WATER_FS_LITE, ENV_ACES, BATHY_GLSL };\n';
const tmp = path.join(out, 'env_export.mjs');
writeFileSync(tmp, src);

const THREE = await import('three');   // the stub (stub/hooks.mjs)
const m = await import(pathToFileURL(tmp).href);
for (const [k, v] of Object.entries(m.__GLSL)) writeFileSync(path.join(out, 'glsl', k + '.glsl'), v);

// wakefield.js likewise (its GPU wake simulation pass); WAKE_MAX_SRC is already substituted into the text
let wsrc = readFileSync(path.join(repo, 'wakefield.js'), 'utf8') + '\nexport const __GLSL = { WAKE_SIM_VS: SIM_VS, WAKE_SIM_FS: SIM_FS };\n';
writeFileSync(path.join(out, 'wakefield_export.mjs'), wsrc);
const wm = await import(pathToFileURL(path.join(out, 'wakefield_export.mjs')).href);
for (const [k, v] of Object.entries(wm.__GLSL)) writeFileSync(path.join(out, 'glsl', k + '.glsl'), v);

// createEnvironment against stand-ins: every ShaderMaterial records its uniforms (stub __materials)
const chain = () => { const st = new Map(); return new Proxy(function () {}, { get: (t, k) => (st.has(k) ? st.get(k) : k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator || k === 'then' ? undefined : chain()), set: (t, k, v) => { st.set(k, v); return true; }, defineProperty: (t, k, d) => { st.set(k, d.value); return true; }, apply: () => chain(), construct: () => chain() }); };
globalThis.window = { innerWidth: 1600, innerHeight: 900 };
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8 }, configurable: true });
const renderer = chain();   // app.js: AgX by day (LOOK.toneMapping), exposure LOOK.exposureDay; set before the atmosphere
const env = m.createEnvironment(renderer, chain(), { quality: 'high' });
// wake.js foam trails and fine spray: the final GLSL env.js built (waves and common chunks spliced in)
for (const [name, tag] of [['wake_foam', 'TRAIL'], ['wake_fine_spray', 'FINE']]) {
  const mat = THREE.__materials.find((x) => x.name === name);
  writeFileSync(path.join(out, 'glsl', tag + '_VS.glsl'), mat.vertexShader);
  writeFileSync(path.join(out, 'glsl', tag + '_FS.glsl'), mat.fragmentShader);
}
const ser = (v) => {
  if (v == null) return null;
  if (typeof v === 'number' || typeof v === 'boolean') return +v;
  if (Array.isArray(v)) return v.map(ser);
  if (v.isColor === true) return { c: [v.r, v.g, v.b] };
  if (v.isVector2 === true) return { v: [v.x, v.y] };
  if (v.isVector3 === true) return { v: [v.x, v.y, v.z] };
  if (v.isVector4 === true) return { v: [v.x, v.y, v.z, v.w] };
  if (v.isMatrix4 === true) return { m: v.elements };
  return { tex: true };
};
// wake.js trails / spray copy the scene light's colour every frame (env.update: uLightCol <- moon.color)
const sceneLight = () => THREE.__lights.find((l) => /^env\.(sun|moon)Light$/.test(l.name));
const snap = (rx = /^(env_(water|sky)|wake_foam|wake_fine_spray)$/) => {
  const o = {};
  for (const mat of THREE.__materials) {
    if (!rx.test(mat.name)) continue;
    if (/^wake_/.test(mat.name) && sceneLight()) mat.uniforms.uLightCol.value.copy(sceneLight().color);
    const u = {};
    for (const [k, x] of Object.entries(mat.uniforms)) u[k] = ser(x && typeof x === 'object' && 'value' in x ? x.value : x);
    o[mat.name] = { uniforms: u, defines: { ...mat.defines } };
  }
  return o;
};
const night = snap();
env.setTimeOfDay('day');
const day = snap();

// day with atmosphere.js (app.js: createAtmosphere(renderer, { scene, quality }) -> bakeEnvironment -> env.setAtmosphere)
const { LOOK } = await import(pathToFileURL(path.join(repo, 'look.js')).href);
renderer.toneMapping = LOOK.toneMapping === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = LOOK.exposureDay;
const A = await import(pathToFileURL(path.join(repo, 'atmosphere.js')).href);
const atm = A.createAtmosphere(renderer, { quality: 'high' });
atm.bakeEnvironment();
env.setAtmosphere(atm);
const dayAtm = snap();
const sm = atm.sky.material;
writeFileSync(path.join(out, 'glsl', 'ATM_SKY_VS.glsl'), sm.vertexShader);
writeFileSync(path.join(out, 'glsl', 'ATM_SKY_FS.glsl'), sm.fragmentShader);
const bake = THREE.__materials.find((x) => x.name === 'atm_skyBake');
writeFileSync(path.join(out, 'glsl', 'ATM_BAKE_FS.glsl'), bake.fragmentShader);
const uni = (mat) => Object.fromEntries(Object.entries(mat.uniforms).map(([k, x]) => [k, ser(x && typeof x === 'object' && 'value' in x ? x.value : x)]));
const col = (c) => [c.r, c.g, c.b];
const atmState = {
  defines: { ...sm.defines }, sky: uni(sm), bake: uni(bake), scale: atm.sky.scale.x,
  sunDir: [atm.sunDir.x, atm.sunDir.y, atm.sunDir.z], elevation: atm.elevation, bearing: atm.bearing,
  rig: { sunColor: col(atm.rig.sunColor), sunIntensity: atm.rig.sunIntensity, hemiSky: col(atm.rig.hemiSky),
    hemiGround: col(atm.rig.hemiGround), hemiIntensity: atm.rig.hemiIntensity, exposure: atm.rig.exposure },
  fogColor: col(atm.fogColor), fogDensity: atm.fogDensity, horizonColor: col(atm.horizonColor), zenithColor: col(atm.zenithColor),
  cloudDrift: atm.clouds.drift, toneMapping: LOOK.toneMapping, toneMappingNight: LOOK.toneMappingNight ?? 'aces',
  exposureNight: LOOK.exposureNight ?? null,
  wakeLook: { kelvin: LOOK.foam.kelvin, hullWMax: LOOK.foam.hullWMax, strutWMax: LOOK.foam.strutWMax, flyingScale: LOOK.foam.flyingScale, sprayRate: LOOK.spray.rate },
};
writeFileSync(path.join(out, 'atmosphere.json'), JSON.stringify(atmState, null, 1));
writeFileSync(path.join(out, 'uniforms.json'), JSON.stringify({ night, day, dayAtm }, null, 1));
console.log('extract_env: GLSL + uniforms written to', out);
