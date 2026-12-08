// extract_terrain_glsl.mjs — terrain.js's ground-material patches (the onBeforeCompile snippets patchMaterial splices into
// MeshStandardMaterial, look tables resolved) as two GLSL functions for Unity, and the uniforms terrain.js feeds them:
//   <out>/TERRAIN_GROUND_FS.glsl, <out>/TERRAIN_GROUND_FS_LITE.glsl   (high / low: GROUND_LITE)
//       ter_surface(diffuseColor, roughnessFactor, normal, terWetOut)   color_fragment + roughnessmap + normal_fragment_*
//       ter_post()                                                      FS_HAZE (after tone mapping) + FS_FOG
//   Runtime/Presentation/Generated/TerrainLookData.cs                 the ground uniforms at night and by day
// The varyings (vTerWorld, vTerLocal, vTerFogDepth, vTerDetail, vTerH, vTerSlope) are in the web frame, filled by the
// hand-written vertex stage in TerrainGround.shader (VS_PROJECT). Run from the repo root (build_terrain_shaders.sh does):
//   node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_terrain_glsl.mjs <out>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'foillab-terrain-glsl'));
mkdirSync(out, { recursive: true });

// terrain.js keeps its snippets module-private: load a copy that also exports them
let src = readFileSync(path.join(repo, 'terrain.js'), 'utf8');
src = src.replace(/from '\.\/([^']+)'/g, (_, f) => `from '${pathToFileURL(path.join(repo, f)).href}'`);
src = src.replace(/new URL\('\.\/assets\//g, `new URL('${pathToFileURL(path.join(repo, 'assets')).href}/`);
{ const anchor = '  const fog = { color: new THREE.Color(0.6, 0.7, 0.8)';
  if (src.split(anchor).length !== 2) throw new Error('terrain.js: U anchor moved');
  src = src.replace(anchor, '  __lastU = U;\n' + anchor); }
src += '\nexport let __lastU = null;\nexport const __GLSL = { FS_DECL, FS_CANOPY_DECL, FS_DETAIL, FS_ORTHO, FS_GROUND, FS_GROUND_ROUGH, FS_CANOPY_NORMAL, FS_GROUND_NORMAL, FS_HAZE, FS_FOG, UNIFORM_NAMES, GROUND_UNIFORMS };\n';
const tmp = path.join(out, 'terrain_export.mjs');
writeFileSync(tmp, src);
const m = await import(pathToFileURL(tmp).href);
const G = m.__GLSL;

for (const [file, lite] of [['TERRAIN_GROUND_FS', false], ['TERRAIN_GROUND_FS_LITE', true]]) {
  const glsl = `// terrain.js patchMaterial(terrainMat, U, 'ground') fragment snippets, in three's chunk order
#define TERRAIN_DETAIL
#define TERRAIN_GROUND
${lite ? '#define GROUND_LITE\n' : ''}uniform vec3 diffuse;   // the material colour (applyMode tint)
${G.FS_DECL}
${G.FS_CANOPY_DECL}
void ter_surface(inout vec4 diffuseColor, inout float roughnessFactor, inout vec3 normal, out float terWetOut) {
// <color_fragment>
${G.FS_DETAIL}
${G.FS_ORTHO}
${G.FS_GROUND}
// <roughnessmap_fragment>
${G.FS_GROUND_ROUGH}
// <normal_fragment_begin>
${G.FS_CANOPY_NORMAL}
// <normal_fragment_maps>
${G.FS_GROUND_NORMAL}
  terWetOut = terWet;   // FS_GROUND_SPEC: radiance *= 1.0 + terWet
}
void ter_post() {
// after <tonemapping_fragment>
${G.FS_HAZE}
// after <colorspace_fragment>
${G.FS_FOG}
}
`;
  writeFileSync(path.join(out, file + '.glsl'), glsl);
}

// the tree material (patchMaterial(treeMat, U, 'tree'): no TERRAIN_DETAIL / GROUND) only keeps the haze and fog
writeFileSync(path.join(out, 'TERRAIN_TREE_FS.glsl'), `// terrain.js patchMaterial(treeMat, U, 'tree'): the haze / fog after tone mapping
${G.FS_DECL}
void ter_post() {
${G.FS_HAZE}
${G.FS_FOG}
}
`);

// ---- uniforms ---------------------------------------------------------------------------------------------------
const THREE = await import('three');
// createTerrain with no DEM data (no createImageBitmap here) leaves the grids unbuilt; the uniforms object U is complete
// from the start and setMode / setFog / setAtmosphere write it, so read it through the hook added to the copy above
const t = m.createTerrain(null, { quality: 'high', resort: false });
const U = () => m.__lastU;
const keep = new Set([...G.UNIFORM_NAMES, ...G.GROUND_UNIFORMS, 'uOrthoNearHalf', 'uOrthoMidHalf']);
const snap = () => {
  const u = U(), rows = [];
  if (!u) throw new Error('terrain.js: U hook did not fire');
  for (const k of Object.keys(u).sort()) {
    if (!keep.has(k)) continue;
    const v = u[k].value;
    if (typeof v === 'number') rows.push([k, 'Float', [v]]);
    else if (v && v.isColor) rows.push([k, 'Vector', [v.r, v.g, v.b, 0]]);
    else if (v && v.isVector3) rows.push([k, 'Vector', [v.x, v.y, v.z, 0]]);
    else if (v && v.isVector2) rows.push([k, 'Vector', [v.x, v.y, 0, 0]]);
  }
  return rows;
};
// app.js setTimeOfDay: night = setMode + setAtmosphere(night haze); day = setMode + setFog(atmosphere fog colour,
// density) — the fog colour / density are atmosphere.js's (EnvLookData.AtmFogColor / AtmFogDensity, set at runtime)
t.setMode('night');
t.setAtmosphere({ hazeColor: new THREE.Color(0.0066, 0.019, 0.040), skyColor: new THREE.Color(0.004, 0.008, 0.02), hazeDensity: 1 / 6000 });
const night = snap();
t.setMode('day');
t.setFog(new THREE.Color(0.6, 0.7, 0.8), 1);
const day = snap();

m.createTerrain(null, { quality: 'low', resort: false });   // 'low' (GROUND_LITE): its own ground-layer distance
const groundFarLow = m.__lastU.uGroundFar.value;

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x)) + 'f';
const table = (name, rows) => `        public static readonly EnvLookData.E[] ${name} =\n        {\n${rows.map(([k, kind, v]) => `            new EnvLookData.E("${k}", EnvLookData.K.${kind}, ${v.map(f).join(', ')}),`).join('\n')}\n        };\n`;
const cs = `// GENERATED by unity/tools/extract_terrain_glsl.mjs from the web build's terrain.js — do not edit; rerun
// unity/tools/build_terrain_shaders.sh. The ground material's uniforms (patchMaterial: haze, fog, Firewatch fog bands,
// ground layers, ortho) as app.js leaves them at night (setAtmosphere) and by day (setFog). By day uFogColor and
// uFogDensity are atmosphere.js's: set them from EnvLookData.AtmFogColor / AtmFogDensity. uFogSunDir (toward the sun,
// web frame) follows the sun every frame. Colours linear; uShoreField / uOrthoNear / uOrthoMid are textures.
namespace FoilLab
{
    public static class TerrainLookData
    {
${table('GroundNight', night)}
${table('GroundDay', day)}
        /// <summary>terrain.js applyMode: the ground / tree material colour (night tint) and uLightScale.</summary>
        public static readonly float[] NightTint = { 0.8f, 0.9f, 1.05f };
        public const float NightLightScale = 0.07f;
        /// <summary>QUALITY.low.groundFar: uGroundFar with GROUND_LITE.</summary>
        public const float GroundFarLow = ${f(groundFarLow)};
    }
}
`;
writeFileSync(path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab', 'Runtime', 'Presentation', 'Generated', 'TerrainLookData.cs'), cs);
console.log(`terrain glsl -> ${out}; uniforms night ${night.length}, day ${day.length}`);
