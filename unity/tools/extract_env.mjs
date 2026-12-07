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

// createEnvironment against stand-ins: every ShaderMaterial records its uniforms (stub __materials)
const chain = () => { const st = new Map(); return new Proxy(function () {}, { get: (t, k) => (st.has(k) ? st.get(k) : k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator || k === 'then' ? undefined : chain()), set: (t, k, v) => { st.set(k, v); return true; }, defineProperty: (t, k, d) => { st.set(k, d.value); return true; }, apply: () => chain(), construct: () => chain() }); };
globalThis.window = { innerWidth: 1600, innerHeight: 900 };
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8 }, configurable: true });
const env = m.createEnvironment(chain(), chain(), { quality: 'high' });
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
const snap = () => {
  const o = {};
  for (const mat of THREE.__materials) {
    if (!/^env_(water|sky)$/.test(mat.name)) continue;
    const u = {};
    for (const [k, x] of Object.entries(mat.uniforms)) u[k] = ser(x && typeof x === 'object' && 'value' in x ? x.value : x);
    o[mat.name] = { uniforms: u, defines: { ...mat.defines } };
  }
  return o;
};
const night = snap();
env.setTimeOfDay('day');
const day = snap();
writeFileSync(path.join(out, 'uniforms.json'), JSON.stringify({ night, day }, null, 1));
console.log('extract_env: GLSL + uniforms written to', out);
