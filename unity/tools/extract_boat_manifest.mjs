// extract_boat_manifest.mjs — assets/models/boats/manifest.json (the add-boat pipeline's .glb boats) as a flat list Unity's JsonUtility reads
// (phase 7b): <assets>/Data/Baked/boat/glb-boats.json  { boats: [{ slug, name, classId, model, replace[], waterlineY, pivots{} }] }.
// waterlineY = what boatAssetLoader.attachClassHulls puts the glb's origin at in the class frame: BOAT_CLASSES[classId].hull.glbWaterlineY, else
// spec.waterlineOffsetY. `replace` is the class meshes the glb hides (empty = the class's meshes named hull*). Only entries with a classId
// (the ones that stand in for a sim class); the .glb files themselves are never read here. Run: node unity/tools/extract_boat_manifest.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { BOAT_CLASSES } = await import(pathToFileURL(path.join(repo, 'constants.js')).href);
const man = JSON.parse(readFileSync(path.join(repo, 'assets', 'models', 'boats', 'manifest.json'), 'utf8'));
const boats = Object.values(man.boats).filter((e) => e && e.classId).map((e) => {
  const cw = BOAT_CLASSES[e.classId] && BOAT_CLASSES[e.classId].hull && BOAT_CLASSES[e.classId].hull.glbWaterlineY;
  return {
    slug: e.slug, name: e.name, classId: e.classId, model: e.modelPath, replace: Array.isArray(e.replace) ? e.replace : [],
    waterlineY: Number.isFinite(cw) ? cw : (e.spec && e.spec.waterlineOffsetY) || 0,
    pivots: Object.entries(e.pivots || {}).map(([name, p]) => ({ name, p })),
  };
});
const out = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab', 'Data', 'Baked', 'boat'); mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'glb-boats.json'), JSON.stringify({ boats }, null, 1) + '\n');
console.log(boats.map((b) => `${b.slug} -> ${b.classId} y ${b.waterlineY} replace ${b.replace.length}`).join('\n'));
