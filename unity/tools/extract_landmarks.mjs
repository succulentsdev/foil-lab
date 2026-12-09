// extract_landmarks.mjs — runs landmarks.js createLandmarks() and buoys.js createBuoys() in Node on the baked terrain
// (as app.js wires them: heightAt / isWater / distanceToShore; the buoys on course.js's marks from course.json) and
// bakes what they build for Unity, in fltb.mjs's version-2 layout:
//   <assets>/Data/Baked/landmarks/landmarks-<high|low>.bytes   (gzip) LandmarksView.cs / TerrainBake.cs
//   <assets>/Data/Baked/landmarks/buoys-<high|low>.bytes       (gzip) BuoysView.cs
//   <assets>/Tests/EditMode/Golden/LandmarksBake-<q>.txt, BuoysBake-<q>.txt   per-mesh counts and FNV-1a hashes
// Version 2 adds, per mesh: nightOnly (visible only after setMode('night'): the window glows), hideBeyond / bs (update()'s
// far-prop culling: SMALL parts hidden past 2200 m, boats / masts past 3500 m, from the instanced bounding sphere);
// per material: its DataTextures (map, emissiveMap, roughnessMap, metalnessMap with their uv matrices; the shore
// drape's contact-AO texture), emissive colour and intensity by day and by night (applyMode), Points size; and per
// bake the PointLights (position, colour, distance, decay, intensity by day / night) and, for the buoys, the list.
// Not baked: opts.patchGround (the terrain's ground layers on the shore drape: not ported) and env.tintUnderwater.
// Run from the repo root:  node --import ./unity/tools/stub/register-terrain.mjs unity/tools/extract_landmarks.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import { writeFLTB } from './fltb.mjs';
import './stub/browser-loaders.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'unity', 'FoilLab', 'Assets', 'FoilLab');
const imp = (f) => import(pathToFileURL(path.join(repo, f)).href);
const outDir = path.join(assets, 'Data', 'Baked', 'landmarks'), goldDir = path.join(assets, 'Tests', 'EditMode', 'Golden');
mkdirSync(outDir, { recursive: true }); mkdirSync(goldDir, { recursive: true });

const T = await imp('terrain.js');
const terrain = T.createTerrain(null, { quality: 'high', resort: false });
if (!(await terrain.ready)) throw new Error('createTerrain did not build');
const L = await imp('landmarks.js');
const B = await imp('buoys.js');
const { LOOK } = await imp('look.js');
const course = JSON.parse(readFileSync(path.join(assets, 'Data', 'Baked', 'course.json'), 'utf8'));

// landmarks.js update(): which parts it hides far from the camera, and from how far
const lmSrc = readFileSync(path.join(repo, 'landmarks.js'), 'utf8');
const smallM = /const SMALL = \[([^\]]*)\];/.exec(lmSrc);
if (!smallM || !lmSrc.includes("o.visible = d < (n === 'landmarks.boats' || n === 'landmarks.masts' ? 3500 : 2200);")) throw new Error('landmarks.js update(): culling rule moved');
const SMALL = smallM[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
const hideBeyond = (n) => (SMALL.includes(n) ? (n === 'landmarks.boats' || n === 'landmarks.masts' ? 3500 : 2200) : 0);

const uvMat = (t) => { t.updateMatrix(); return Array.from(t.matrix.elements); };
const MAPS = ['map', 'emissiveMap', 'roughnessMap', 'metalnessMap'];
const lin = (c) => [c.r, c.g, c.b];

function emit(name, group, title, v2) {
  group.updateMatrixWorld(true);
  const { body, golden, meshes, mats, texs } = writeFLTB(group, { tag: name, title, v2 });
  const gz = gzipSync(body, { level: 9 });
  writeFileSync(path.join(outDir, `${name}.bytes`), gz);
  writeFileSync(path.join(goldDir, `${name.startsWith('buoys') ? 'BuoysBake' : 'LandmarksBake'}-${name.split('-')[1]}.txt`), golden.join('\n') + '\n');
  console.log(`${name}: ${meshes.length} meshes, ${mats.length} materials, ${texs.length} textures, ${(body.length / 1048576).toFixed(1)} MiB raw, ${(gz.length / 1048576).toFixed(1)} MiB gz`);
}

for (const quality of ['high', 'low']) {
  // ---- landmarks ----
  const lm = L.createLandmarks(null, { quality, heightAt: terrain.heightAt, isWater: terrain.isWater, distanceToShore: terrain.distanceToShore });
  if (lm.ready) await lm.ready;
  const g = lm.group;
  g.updateMatrixWorld(true);
  const objs = []; g.traverse((o) => objs.push(o));
  const mats = new Set(); g.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => mats.add(m)); });
  const day = { vis: new Map(objs.map((o) => [o, o.visible])), em: new Map([...mats].map((m) => [m, m.emissiveIntensity])), li: new Map() };
  g.traverse((o) => { if (o.isPointLight) day.li.set(o, o.intensity); });
  lm.setMode('night');
  const night = { vis: new Map(objs.map((o) => [o, o.visible])), em: new Map([...mats].map((m) => [m, m.emissiveIntensity])), li: new Map() };
  g.traverse((o) => { if (o.isPointLight) night.li.set(o, o.intensity); });
  lm.setMode('day');
  const visible = (o, st) => { for (let p = o; p && p !== g; p = p.parent) if (!st.vis.get(p)) return false; return true; };
  const lights = [];
  g.traverse((o) => {
    if (!o.isPointLight) return;
    const p = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    lights.push({ p: p.toArray(), color: lin(o.color), distance: o.distance, decay: o.decay, day: day.li.get(o), night: night.li.get(o) });
  });
  emit(`landmarks-${quality}`, g, `landmarks-${quality}: createLandmarks() bake`, {
    meshExtra(o) {
      const x = {};
      if (!visible(o, day) && visible(o, night)) x.nightOnly = true;
      const hb = hideBeyond(o.name);
      if (hb) {
        if (!o.boundingSphere) o.computeBoundingSphere ? o.computeBoundingSphere() : o.geometry.computeBoundingSphere();
        const bs = o.boundingSphere || o.geometry.boundingSphere;
        x.hideBeyond = hb; x.bs = [bs.center.x, bs.center.y, bs.center.z, bs.radius];
      }
      return x;
    },
    matExtra(m, texIndex) {
      const x = {};
      const maps = {};
      for (const k of MAPS) if (m[k]) maps[k] = [texIndex(m[k]), ...uvMat(m[k])];
      if (Object.keys(maps).length) x.maps = maps;
      if (m.emissive) { x.emissive = lin(m.emissive); x.emissiveIntensity = day.em.get(m) ?? m.emissiveIntensity; x.emissiveIntensityNight = night.em.get(m) ?? m.emissiveIntensity; }
      if (m.isPointsMaterial) { x.size = m.size; x.sizeAttenuation = m.sizeAttenuation; }
      if (Object.hasOwn(m, 'customProgramCacheKey') && m.customProgramCacheKey() === 'lm-shore-ao') {
        const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <aomap_fragment>' };
        m.onBeforeCompile(sh, {});
        x.contactAO = { tex: texIndex(sh.uniforms.uLmAO.value), box: sh.uniforms.uLmAOBox.value.toArray(), direct: sh.uniforms.uLmAODirect.value };
      }
      return x;
    },
    rootExtra: { lights, stats: lm.stats },
  });

  // ---- buoys ----
  const scene = { add() {}, remove() {} };
  const bu = B.createBuoys(scene, { marks: course.marks, distanceToShore: terrain.distanceToShore, quality });
  const bg = bu.group;
  const idx = new Map(); bg.children.forEach((c, i) => idx.set(c, i));
  const rc = new THREE.Color(LOOK.boat.rimColor);
  const COLS = {};
  const buoys = bg.children.map((c, i) => {
    const b = bu.list[i];
    const bulb = c.children.find((p) => p.material && p.material.emissive && p.material.emissive.getHex() !== 0);
    COLS[b.kind] = lin(bulb.material.emissive);
    const light = c.children.find((p) => p.isPointLight);
    return { x: b.x, z: b.z, kind: b.kind, lit: !!b.lit, rotY: c.rotation.y, light: light ? { p: light.position.toArray(), color: lin(light.color), distance: light.distance, decay: light.decay } : null };
  });
  if (buoys.length !== bu.list.length) throw new Error('buoys: list / groups differ');
  emit(`buoys-${quality}`, bg, `buoys-${quality}: createBuoys() bake on course.json marks`, {
    meshExtra(o) { return { buoy: idx.get(o.parent), part: o.parent.children.indexOf(o) }; },
    matExtra(m) { return m.emissive ? { emissive: lin(m.emissive), emissiveIntensity: m.emissiveIntensity } : {}; },
    rootExtra: { buoys, colors: COLS, rim: [rc.r * LOOK.boat.rimStrength, rc.g * LOOK.boat.rimStrength, rc.b * LOOK.boat.rimStrength, LOOK.boat.rimPower] },
  });
}
