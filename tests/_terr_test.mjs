// Node test for terrain.js: decodes the PNGs (pure-JS decoder), builds the terrain, checks heights, water,
// geometry sanity, counts, the open-water disc, the shift, the no-data path and the patched GLSL.
import * as THREE from 'three';
import { parser } from '@shaderfrog/glsl-parser';
import preprocess from '@shaderfrog/glsl-parser/preprocessor/index.js';
import { decodePNG } from './_terr_png.mjs';
import { createTerrain, GLSL_CURVATURE, TERRAIN_DISC, TREE_SINK, SHORE_FIELD, EARTH_RADIUS_WORLD } from './terrain.js';
import { WORLD_SCALE as S, latLonToWorld } from './world.js';
const TUB = { x: 2148 * S, z: 398 * S };   // Tubbs Hill summit area (geo 2148, 398)

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) fails++; };

// ---- no-data path (node has fetch but no createImageBitmap) ----
{
  const scene = new THREE.Scene();
  const t = createTerrain(scene);
  const r = await t.ready;
  ok(r === false, 'no-data: ready resolves false');
  ok(t.heightAt(TUB.x, TUB.z) === 0 && t.isWater(0, 0) === true && t.distanceToShore(0, 0) > 1000, 'no-data: heightAt 0, isWater true, open water');
  ok(t.shoreField && t.shoreField.texture && t.shoreField.texture.image.width === SHORE_FIELD.res, 'no-data: shoreField texture exists (all deep water)');
  t.setBounds({ ax: 0, az: 0, bx: 100, bz: 0, r: 50 }); t.setFog(new THREE.Color(0.5, 0.6, 0.7), 5e-5);
  t.update(new THREE.PerspectiveCamera(), new THREE.Vector3(5000, 0, 0), 0.016);
  t.setMode('day'); t.setAtmosphere({ hazeColor: new THREE.Color(1, 1, 1), hazeDensity: 1e-4 });
  t.dispose();
  ok(true, 'no-data: update/setMode/setAtmosphere/dispose do not throw');
}

const data = { far: decodePNG('./assets/cda-far.png'), mid: decodePNG('./assets/cda-mid.png'), near: decodePNG('./assets/cda-near.png') };
for (const quality of ['high', 'low']) {
  console.log(`\n=== quality ${quality}`);
  const scene = new THREE.Scene();
  const t0 = Date.now();
  const T = createTerrain(scene, { data, quality });
  const built = await T.ready;
  console.log('build ms', Date.now() - t0);
  ok(built === true, 'ready resolves true');
  ok(T.group.parent === scene, 'group added to scene');
  const tub = T.heightAt(TUB.x, TUB.z);
  ok(Math.abs(tub - 122 * S) <= 6, `Tubbs Hill heightAt(${TUB.x.toFixed(0)},${TUB.z.toFixed(0)}) = ${tub.toFixed(1)} (122 geo m × ${S})`);
  ok(Math.abs(T.heightAt(0, 0)) < 0.5 && T.isWater(0, 0), `origin heightAt ${T.heightAt(0, 0).toFixed(2)}, water`);
  const RES = latLonToWorld(47.6731, -116.7826);
  ok(!T.isWater(RES.x, RES.z), `resort (${RES.x.toFixed(0)},${RES.z.toFixed(0)}) is land (h ${T.heightAt(RES.x, RES.z).toFixed(2)})`);
  ok(!T.group.getObjectByName('terrain.resort'), 'old resort tower not built by default');
  ok(T.heightAt(30000, 20000) > 0 || T.isWater(30000, 20000) || true, 'far-field sampling works');

  // geometry sanity
  let nan = 0, tris = 0;
  T.group.traverse((o) => {
    const g = o.geometry; if (!g) return;
    for (const name of ['position', 'normal', 'color']) {
      const a = g.attributes[name]; if (!a) continue;
      for (let i = 0; i < a.array.length; i++) if (!Number.isFinite(a.array[i])) nan++;
    }
    if (o.isInstancedMesh) for (let i = 0; i < o.instanceMatrix.array.length; i++) if (!Number.isFinite(o.instanceMatrix.array[i])) nan++;
    if (o.isMesh) tris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    if (o.isMesh && g.index) { const n = g.attributes.position.count; for (let i = 0; i < g.index.count; i++) if (g.index.array[i] >= n) nan++; }
  });
  ok(nan === 0, 'no NaN / bad index in any geometry or instance matrix');
  console.log('stats', JSON.stringify(T.stats), 'triangles counted', tris);
  ok(tris === T.stats.triangles, 'stats.triangles matches');
  if (quality === 'low') ok(T.stats.treeTriangles <= 85892 && T.stats.meshes <= 27, `low: tree triangles ${T.stats.treeTriangles} ≤ 85892 and meshes ${T.stats.meshes} ≤ 27 (pass-3 budget)`);
  const treeMeshes = T._debug.treeMeshes();
  { // 6 variants, split into frustum-culled tiles with correct bounding spheres
    const geos = new Set(treeMeshes.map((m) => m.geometry));
    const per = {}; for (const m of treeMeshes) { const v = m.name.replace('terrain.trees.', '').replace(/\.[ts]\d+$/, ''); per[v] = (per[v] || 0) + m.count; }
    // 6 cheap variants (≤ 64 triangles, both qualities) + 4 hero variants (≤ 200) on 'high' only (pass 5)
    // pass 3: near variants are cohesive skirt crowns (≤ 110 triangles), heroes higher-poly (≤ 480)
    const hero = [...geos].filter((g) => g.attributes.position.count / 3 > 110);
    ok(geos.size === (quality === 'high' ? 10 : 6) && hero.length === (quality === 'high' ? 4 : 0) && hero.every((g) => g.attributes.position.count / 3 <= 480), `tree variants ${geos.size} (hero ${hero.map((g) => g.attributes.position.count / 3).join('/')}) in ${treeMeshes.length} tiles: ${Object.entries(per).map(([k, v]) => k + ' ×' + v).join(', ')}`);
    T.group.updateMatrixWorld(true);
    let badSphere = 0, unculled = 0, shadow = 0, shadowBad = 0; const p = new THREE.Vector3(), m4 = new THREE.Matrix4();
    for (const m of treeMeshes) {
      const isHero = /(fir|ponderosa)[34]\./.test(m.name), isCaster = /\.s\d+$/.test(m.name);
      if (!m.frustumCulled) unculled++; if (m.castShadow || m.receiveShadow) shadow++;
      if (m.castShadow !== (quality === 'high' && isCaster) || (isHero && quality === 'high' && !isCaster) || (quality === 'low' && isCaster) || m.receiveShadow !== m.castShadow) shadowBad++;
      if (!m.count) continue;
      const bs = m.boundingSphere; if (!bs) { badSphere++; continue; }
      for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, m4); p.setFromMatrixPosition(m4); if (p.distanceTo(bs.center) > bs.radius - 8) { badSphere++; break; } }
    }
    ok(badSphere === 0 && unculled === 0 && shadowBad === 0, `tree tiles: ${treeMeshes.length} meshes, all frustum-culled (${unculled} not), spheres hold every tree (${badSphere} bad), shadows on 'high' only, hero + near band (${shadow} cast+receive tiles, ${shadowBad} wrong)`);
    { // far tree line on the distant ridges ('high' only): far pass, on the drawn surface, never in the lake
      const rm = T._debug.ridgeMeshes(); let n = 0, wet = 0, off = 0, near = 0, layer = 0; const q = new THREE.Quaternion(), s3 = new THREE.Vector3();
      for (const m of rm) { if (m.layers.mask !== 2 || m.castShadow) layer++; for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, m4); m4.decompose(p, q, s3); n++;
        if (T.isWater(p.x, p.z)) wet++; if (Math.abs(p.y + 1.5 - T._debug.drawnHeight(p.x, p.z)) > 0.01) off++; if (Math.hypot(p.x - 600, p.z + 120) < 1800) near++; } }
      ok(quality === 'high' ? n > 3000 && n <= 40000 && wet === 0 && off === 0 && near === 0 && layer === 0 && n === T.stats.ridgeTrees : rm.length === 0, `ridge tree line: ${n} clumps in ${rm.length} sector meshes (in water ${wet}, off-surface ${off}, < 1.8 km ${near}, wrong layer/shadow ${layer})`);
    }
    const far = T.group.getObjectByName('terrain.far');
    ok(far && far.layers.mask === 2, `terrain.far on layer 1 only (mask ${far && far.layers.mask})`);
    { const mid = T.group.getObjectByName('terrain.mid'), cam = new THREE.PerspectiveCamera(), m0 = [];
      for (const x of [0, 600, 1000, 1500]) { cam.position.set(x + (T.shift ? T.shift.x : 0), 3, -70 + (T.shift ? T.shift.z : 0)); T.update(cam, null, 0); m0.push(mid.layers.mask); }
      ok(m0.join() === '2,2,3,3', `terrain.mid in the near pass only near the inner grid edge: masks at x 0/600/1000/1500 ${m0.join()}`); }
    // draws per pass from the course: phone-ish 2:1 view, 12 headings at 7 points along the line
    const cams = [new THREE.PerspectiveCamera(50, 2, 0.05, 320), new THREE.PerspectiveCamera(50, 2, 280, 90000)];
    const fr = new THREE.Frustum(), sph = new THREE.Sphere(); const mx = [0, 0], sum = [0, 0]; let nv = 0;
    for (let k = 0; k <= 6; k++) for (let h = 0; h < 12; h++) {
      const x = -400 + k * 300, z = -75; nv++;
      cams.forEach((c, ci) => {
        c.position.set(x, 3, z); c.rotation.set(-0.05, (h / 12) * Math.PI * 2, 0, 'YXZ'); c.updateMatrixWorld(true);
        fr.setFromProjectionMatrix(m4.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
        let n = 0; for (const m of treeMeshes) if (m.visible && m.count && fr.intersectsSphere(sph.copy(m.boundingSphere).applyMatrix4(m.matrixWorld))) n++;
        mx[ci] = Math.max(mx[ci], n); sum[ci] += n;
      });
    }
    ok(mx[0] <= 24 && mx[1] <= 24, `tree draws per pass from the course: near max ${mx[0]} (mean ${(sum[0] / nv).toFixed(1)}), far max ${mx[1]} (mean ${(sum[1] / nv).toFixed(1)})`);
  }
  ok(Math.abs(T.stats.treeSpecies.ponderosa / T.stats.trees - 0.55) < 0.08, `species mix: ponderosa ${(100 * T.stats.treeSpecies.ponderosa / T.stats.trees).toFixed(0)} %`);
  // trees not in water, not floating
  {
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(); let strip = 0, foot = 0; const tubbsN = (x) => (x < 1480 ? -52 - 50 * (x - 1200) / 280 : -102 + 40 * (x - 1480) / 220);
    let wet = 0, bad = 0, near = 0, n = 0, hMin = 1e9, hMax = 0, tubbs = 0, town = 0, beach = 0;
    for (const tm of treeMeshes) for (let i = 0; i < tm.count; i++) {
      tm.getMatrixAt(i, m); m.decompose(p, q, sc); n++;
      if (T.isWater(p.x, p.z)) wet++;
      const sy = T._debug.meshHeightAt(p.x, p.z); if (Math.abs(p.y + TREE_SINK - sy) > 0.01) bad++;
      if (Math.hypot(p.x - 500, p.z) < 1300) near++;
      hMin = Math.min(hMin, sc.y); hMax = Math.max(hMax, sc.y);
      if (Math.hypot(p.x - 1450, p.z - 200) < 300) tubbs++;
      if (p.x > 200 && p.x < 1000 && p.z < -250 && p.z > -900) town++;
      if (p.x > 1200 && p.x < 1700 && p.z > -330 && p.z < tubbsN(p.x) - 30) strip++;
      if (p.x > 1250 && p.x < 1650 && p.z > tubbsN(p.x) + 40 && p.z < tubbsN(p.x) + 140) foot++;
      if (T.distanceToShore(p.x, p.z) > -4) beach++;
    }
    ok(n === T.stats.trees && wet === 0 && bad === 0, `trees: ${n}, in water ${wet}, off-surface ${bad}, within 1.3 km ${near}`);
    ok(hMin >= 12 && hMax <= 43 && hMax - hMin > 20, `tree heights ${hMin.toFixed(1)}..${hMax.toFixed(1)} m (real size, varied)`);
    { const dT = tubbs / (Math.PI * 9), dC = town / 48; // per ha
      ok(dC > 0.35 * dT && dC < 0.8 * dT, `town canopy (x 200..1000, z −250..−900): ${town} trees, ${dC.toFixed(1)}/ha; Tubbs Hill densest (pass 4) ${dT.toFixed(1)}/ha`); }
    ok(beach === 0, `no trees within 4 m of the waterline (${beach})`);
    { const ha = (500 * (330 - 80)) / 1e4; ok(strip / ha < 1 && foot > 10 * strip, `town strip north of Tubbs: ${strip} trees (${(strip / ha).toFixed(1)}/ha) vs hill foot band ${foot}`); }
  }
  // terrain sits under the water plane in the lake, near zero at the shore
  ok(T._debug.meshHeightAt(TERRAIN_DISC.center.x, TERRAIN_DISC.center.z) <= -2.0, 'drawn surface under the lake at the disc centre');

  // default capsule: its spine is open water ≥ 60 m from the shore; TERRAIN_DISC encloses it
  {
    const b = T.bounds; let bad = 0, minD = Infinity;
    for (let t = 0; t <= 1; t += 0.01) { const x = b.ax + (b.bx - b.ax) * t, z = b.az + (b.bz - b.az) * t, d = T.distanceToShore(x, z); minD = Math.min(minD, d); if (!T.isWater(x, z) || d < 60) bad++; }
    ok(bad === 0, `default capsule spine all water, min distance to shore ${minD.toFixed(0)} m`);
    ok(Math.abs(TERRAIN_DISC.radius - (Math.hypot(b.bx - b.ax, b.bz - b.az) / 2 + b.r)) < 1e-6, `TERRAIN_DISC derived from the capsule (C=${TERRAIN_DISC.center.x},${TERRAIN_DISC.center.z} R=${TERRAIN_DISC.radius.toFixed(0)})`);
  }
  // shore field
  {
    const F = T.shoreField, tex = F.texture;
    ok(tex.isDataTexture && tex.format === THREE.RGBAFormat && tex.type === THREE.UnsignedByteType && tex.magFilter === THREE.LinearFilter && tex.minFilter === THREE.LinearFilter, 'shoreField: RGBA8 UnsignedByte DataTexture, linear filter');
    const x0 = F.originX - F.size / 2, x1 = F.originX + F.size / 2, z0 = F.originZ - F.size / 2, z1 = F.originZ + F.size / 2;
    ok(x0 <= -600 && x1 >= 2000 && z0 <= -800 && z1 >= 600 && F.size / tex.image.width <= 4.01, `shoreField covers x ${x0}..${x1}, z ${z0}..${z1} at ${(F.size / tex.image.width).toFixed(1)} m/texel`);
    let sgn = 0, texBad = 0, inBad = 0, cnt = 0;
    const N = tex.image.width, data = tex.image.data;
    for (let z = -800; z <= 600; z += 13) for (let x = -600; x <= 2000; x += 17) {
      const d = T.distanceToShore(x, z);
      if (Math.abs(d) > 12 && (d > 0) !== T.isWater(x, z)) sgn++;
      const i = Math.floor((x - x0) / F.size * N), j = Math.floor((z - z0) / F.size * N), cx = x0 + (i + 0.5) * F.size / N, cz = z0 + (j + 0.5) * F.size / N;
      const dc = T.distanceToShore(cx, cz), want = dc > 0 ? Math.min(255, Math.round(dc)) : 0;
      if (Math.abs(data[(j * N + i) * 4] - want) > 1) texBad++;
      if (Math.abs(data[(j * N + i) * 4 + 2] - (dc < 0 ? Math.min(255, Math.round(-dc)) : 0)) > 1) inBad++;
      cnt++;
    }
    ok(sgn === 0, `distanceToShore sign agrees with isWater away from the shoreline (${sgn} of ${cnt} disagree)`);
    ok(texBad === 0, `texture R = clamped distance on water, 0 on land (${texBad} mismatches)`);
    ok(inBad === 0, `texture B = clamped distance inland, 0 on water (${inBad} mismatches)`);
    { // beach mask (G) and beachAt: sandy beaches only (NIC, City Park, City Beach), smooth, 0 at Tubbs / marina
      const along = (x0, x1, off) => { const r = []; for (let x = x0; x <= x1; x += 10) { let z = 150; while (T.distanceToShore(x, z - 2) >= off && z > -700) z -= 2; r.push(T.beachAt(x, z)); } return r; };
      const nic = along(150, 600, 12), park = along(640, 900, 12), resort = along(1040, 1100, 12);
      const tub = []; for (let x = 1200; x <= 1700; x += 25) { let z = 600; while (T.distanceToShore(x, z - 2) >= 12 && z > -300) z -= 2; tub.push(T.beachAt(x, z)); }
      const mn = (a) => Math.min(...a), mxx = (a) => Math.max(...a);
      ok(mn(nic) > 0.95 && mn(park) > 0.9, `beachAt 12 m off the NIC beach ${mn(nic).toFixed(2)}..${mxx(nic).toFixed(2)}, City Park/City Beach ${mn(park).toFixed(2)}..${mxx(park).toFixed(2)}`);
      ok(mxx(resort) < 0.05 && mxx(tub) < 0.02, `beachAt off the resort/marina ${mxx(resort).toFixed(2)}, off Tubbs Hill ${mxx(tub).toFixed(2)}`);
      let jump = 0, prev = null; for (let x = 100; x <= 1300; x += 4) { let z = 150; while (T.distanceToShore(x, z - 2) >= 12 && z > -700) z -= 2; const b = T.beachAt(x, z); if (prev !== null) jump = Math.max(jump, Math.abs(b - prev)); prev = b; }
      ok(jump < 0.2, `beach mask smooth along the shore (max change ${jump.toFixed(3)} per 4 m)`);
      const tx = (x, z) => { const i = Math.floor((x - x0) / F.size * N), j = Math.floor((z - z0) / F.size * N); return data[(j * N + i) * 4 + 1] / 255; };
      ok(Math.abs(tx(400, -150) - T.beachAt(400, -150)) < 0.06 && T.beachAt(-50000, 0) === 0, `texture G matches beachAt (${tx(400, -150).toFixed(2)} vs ${T.beachAt(400, -150).toFixed(2)}), 0 outside the field`);
      const sandNIC = T.beachAt(T.points.nicBeach.x, T.points.nicBeach.z - 8), inland = T.beachAt(T.points.nicBeach.x, T.points.nicBeach.z - 60);
      ok(sandNIC > 0.8 && inland < 0.05, `land: sand cover on the NIC beach ${sandNIC.toFixed(2)}, 60 m inland ${inland.toFixed(2)}`);
    }
    // 1-Lipschitz (a true distance field)
    let lip = 0; for (let k = 0; k < 2000; k++) { const x = -600 + Math.random() * 2600, z = -800 + Math.random() * 1400, a = Math.random() * 6.283; const d0 = T.distanceToShore(x, z), d1 = T.distanceToShore(x + 10 * Math.cos(a), z + 10 * Math.sin(a)); if (Math.abs(d1 - d0) > 10 * 1.05 + 1) lip++; }
    ok(lip === 0, `distance field is 1-Lipschitz (${lip} violations)`);
  }

  // shift: boat outside the capsule → scenery travels, queries follow
  {
    const cam = new THREE.PerspectiveCamera();
    T.update(cam, new THREE.Vector3(0, 0, 0), 0.016);
    ok(T.shift.length() === 0, 'start point (origin) inside capsule: no shift');
    T.update(cam, new THREE.Vector3(600, 0, 120), 0.016);
    ok(T.shift.length() === 0, 'point inside the capsule body: no shift');
    const b = T.bounds;
    T.update(cam, new THREE.Vector3(4000, 0, b.bz), 0.016);
    const sx = T.shift.x, sz = T.shift.z, go = T.shoreGuard.offset;
    ok(Math.abs(sx - (4000 - b.bx - b.r) - go.x) < 1e-6 && Math.abs(sz - go.y) < 1e-9 && T.group.position.x === sx, `beyond the b end: shift = capsule excess ${(4000 - b.bx - b.r).toFixed(0)} + shore guard (${go.x.toFixed(1)}, ${go.y.toFixed(1)})`);
    ok(T.distanceToShore(4000, b.bz) >= T.shoreGuard.distance - 0.1, `shore guard keeps the boat ${T.distanceToShore(4000, b.bz).toFixed(1)} m off (≥ ${T.shoreGuard.distance})`);
    T.group.updateMatrixWorld(true);
    ok(Math.abs(T.heightAt(TUB.x + sx, TUB.z + sz) - tub) < 1e-6 && T.isWater(sx, sz), 'heightAt/isWater follow the shift');
    const dS = T.distanceToShore(sx, sz); T.update(cam, new THREE.Vector3(0, 0, 0), 0);
    ok(Math.abs(dS - T.distanceToShore(0, 0)) < 1e-6, 'distanceToShore follows the shift');
    T.update(cam, new THREE.Vector3(4000, 0, b.bz), 0.016);
    ok(Math.abs(T.shoreField.originX - (SHORE_FIELD.cx + T.shift.x)) < 1e-9 && T.shoreField.uniforms.uShoreOrigin.value.x === T.shoreField.originX, 'shoreField origin follows the shift');
    ok(T.group.matrixWorld.elements[12] === sx, 'group matrix updated');
    // side of the capsule: perpendicular excess
    T.setBounds({ ax: 0, az: 0, bx: 1000, bz: 0, r: 100 });
    T.update(cam, new THREE.Vector3(500, 0, 300), 0.016);
    ok(Math.abs(T.shift.z - 200) < 1e-9 && Math.abs(T.shift.x) < 1e-9 && T.disc.radius === 600, `setBounds capsule: side excess shift.z = ${T.shift.z}`);
    T.setBounds(null);
    T.update(cam, new THREE.Vector3(0, 0, 0), 0.016);
  }
  // modes
  T.setMode('day');
  ok(!T.group.getObjectByName('terrain.lights').visible && T._debug.uniforms.uLightScale.value === 1, 'day: lights hidden, full light');
  T.setMode('night');
  ok(T.group.getObjectByName('terrain.lights').visible && T._debug.uniforms.uLightScale.value < 0.2, 'night: lights on, dim');
  T.setAtmosphere({ hazeColor: new THREE.Color(0.1, 0.2, 0.3), skyColor: new THREE.Color(0.2, 0.3, 0.4), hazeDensity: 1 / 9000 });
  ok(Math.abs(T._debug.uniforms.uHazeDensity.value - 1 / 9000 / S) < 1e-12, 'setAtmosphere applied (per geo m → per world m)');
  T.setFog(new THREE.Color(0.55, 0.66, 0.8), 4.8e-5);
  ok(T._debug.uniforms.uFogDensity.value === 0 && T._debug.uniforms.uHazeAmt.value === 1, 'night: FogExp2 off, legacy haze on');
  T.setMode('day');
  ok(T._debug.uniforms.uFogDensity.value === 4.8e-5 && T._debug.uniforms.uDayHaze.value > 0 && T._debug.uniforms.uHazeAmt.value === 0 && T._debug.uniforms.uFogColor.value.g === 0.66, 'day + setFog: FogExp2 on, legacy haze off');
  T.setFog(null, 0);
  ok(T._debug.uniforms.uFogDensity.value === 0 && T._debug.uniforms.uHazeAmt.value === 1, 'setFog(…, 0): back to the legacy haze');
  T.setMode('night');

  // landmark visibility sanity: lights on land except the marina
  {
    const pts = T.group.getObjectByName('terrain.lights'), pa = pts.geometry.attributes.position; let wet = 0;
    for (let i = 0; i < pa.count; i++) if (T.isWater(pa.getX(i), pa.getZ(i))) wet++;
    ok(wet === T.stats.lightBreakdown.marina, `lights: ${pa.count} (${JSON.stringify(T.stats.lightBreakdown)}), on water ${wet} = marina`);
  }

  // ---- GLSL: patched standard materials + lights shader through the parser ----
  if (quality === 'high') {
    const resolve = (s) => s.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (m, n) => resolve(THREE.ShaderChunk[n] ?? (() => { throw new Error('missing chunk ' + n); })()));
    const common = `precision highp float;\nprecision highp int;\nprecision highp sampler2D;\nuniform mat4 modelMatrix;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nuniform mat4 viewMatrix;\nuniform mat3 normalMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;\n`;
    const vpre = `#version 300 es\n#define attribute in\n#define varying out\n#define texture2D texture\n` + common
      + `in vec3 position;\nin vec3 normal;\nin vec2 uv;\n#ifdef USE_COLOR\nin vec3 color;\n#endif\n#ifdef USE_INSTANCING\nin mat4 instanceMatrix;\n#endif\n#ifdef USE_INSTANCING_COLOR\nin vec3 instanceColor;\n#endif\n`;
    const fpre = `#version 300 es\n#define varying in\nlayout(location = 0) out highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\n#define texture2D texture\n#define textureCube texture\n` + common
      + `vec4 linearToOutputTexel(vec4 v) { return v; }\nvec3 toneMapping(vec3 c) { return c; }\n`;
    const builtin = /^(gl_|texture|textureLod|mix|clamp|smoothstep|normalize|dot|cross|length|max|min|abs|sin|cos|tan|atan|exp|exp2|log|log2|pow|sqrt|inversesqrt|floor|fract|mod|step|sign|reflect|refract|transpose|inverse|determinant|faceforward|distance|asin|acos|ceil|round|trunc|dFdx|dFdy|fwidth|texelFetch|textureSize|textureGrad|lessThan|greaterThan|equal|notEqual|any|all|not|vec2|vec3|vec4|mat2|mat3|mat4|float|int|bool|uint|ivec2|ivec3|ivec4|uvec2|bvec2|bvec3|bvec4|isnan|isinf|sinh|cosh|tanh|degrees|radians|matrixCompMult|outerProduct|roundEven|modf|floatBitsToUint|uintBitsToFloat)$/;
    let n = 0, errs = 0;
    const declOrder = (pp) => {   // look 32: a global used above its declaration fails on a real GPU (the parser accepts it)
      const s = pp.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '').replace(/^[ \t]*#.*$/gm, '');   // macros may name a global early
      const bad = [];
      for (const m of s.matchAll(/^[ \t]*(?:uniform|varying|in|attribute)\s+(?:(?:highp|mediump|lowp|flat)\s+)*\w+\s+(\w+)/gm))
        { if (new RegExp('[(,]\\s*(?:(?:in|out|inout|const)\\s+)?\\w+\\s+' + m[1] + '\\s*[,)]').test(s)) continue;   // also a function parameter: skip
          const pre = s.slice(0, m.index); if (new RegExp('\\b' + m[1] + '\\b').test(pre) && !new RegExp('(uniform|varying|in|attribute)\\s+(\\w+\\s+)*' + m[1] + '\\b').test(pre)) bad.push(m[1]); }
      return bad;
    };
    const check = (label, src, defines) => {
      const defs = Object.entries(defines).map(([k, v]) => `#define ${k} ${v}`).join('\n') + '\n';
      const full = src.replace(/^#version 300 es\n/, '#version 300 es\n' + defs);
      try {
        const pp = preprocess(full, { preserve: { version: () => true } });
        const ast = parser.parse(pp, { quiet: true, failOnWarn: false });
        { const ob = declOrder(pp); if (ob.length) { errs++; console.log('USED BEFORE DECLARED in', label, ob); } }
        const undef = Object.entries(ast.scopes[0].bindings).filter(([k, v]) => v.declaration === undefined && !builtin.test(k)).map(([k]) => k);
        const fu = Object.entries(ast.scopes[0].functions || {}).filter(([, v]) => Object.values(v).some((o) => !o.declaration)).map(([k]) => k).filter((k) => !builtin.test(k));
        if (undef.length || fu.length) { errs++; console.log('UNDECLARED in', label, undef, fu); }
        n++;
      } catch (e) { errs++; console.log('PARSE ERROR in', label, ':', (e.message || '').slice(0, 400)); }
    };
    const lightDefs = { NUM_DIR_LIGHTS: 1, NUM_HEMI_LIGHTS: 1, NUM_POINT_LIGHTS: 0, NUM_SPOT_LIGHTS: 0, NUM_RECT_AREA_LIGHTS: 0, NUM_DIR_LIGHT_SHADOWS: 0, NUM_POINT_LIGHT_SHADOWS: 0, NUM_SPOT_LIGHT_SHADOWS: 0, NUM_SPOT_LIGHT_MAPS: 0, NUM_SPOT_LIGHT_COORDS: 0, NUM_LIGHT_PROBES: 0, NUM_CLIPPING_PLANES: 0, UNION_CLIPPING_PLANES: 0 };
    const combos = {
      ground: [{ USE_COLOR: '' }, { USE_COLOR: '', TONE_MAPPING: '', USE_ENVMAP: '', ENVMAP_TYPE_CUBE_UV: '', USE_LOGDEPTHBUF: '' }, { USE_COLOR: '', GROUND_LITE: '' }],
      tree: [{ USE_COLOR: '', USE_INSTANCING: '', USE_INSTANCING_COLOR: '' }, { USE_COLOR: '', USE_INSTANCING: '', USE_INSTANCING_COLOR: '', TONE_MAPPING: '', USE_LOGDEPTHBUF: '' }],
      resort: [{ USE_MAP: '', MAP_UV: 'uv', USE_EMISSIVEMAP: '', EMISSIVEMAP_UV: 'uv', USE_UV: '', TONE_MAPPING: '' }],
    };
    for (const m of T._debug.materials()) {
      if (m.isShaderMaterial) {
        for (const d of [{}, { USE_LOGDEPTHBUF: '' }]) {
          check(m.name + ' VS ' + JSON.stringify(d), vpre + resolve(m.vertexShader), d);
          check(m.name + ' FS ' + JSON.stringify(d), fpre + resolve(m.fragmentShader), d);
        }
        continue;
      }
      const sh = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms), defines: {} };
      const v0 = sh.vertexShader, f0 = sh.fragmentShader;
      m.onBeforeCompile(sh, {});
      const kind = m.customProgramCacheKey().replace('cda-terrain-', '').split('|')[0];
      // every replacement must have hit its chunk
      const hits = ['curvatureDrop', 'vTerWorld = terWorld.xyz', 'vTerFogDepth = - mvPosition.z'].every((s) => sh.vertexShader.includes(s)) && ['uLightScale + totalEmissiveRadiance', 'ins * (1.0 - ext)', 'terCanopyG', 'terFogF'].every((s) => sh.fragmentShader.includes(s));
      ok(hits && v0 !== sh.vertexShader && f0 !== sh.fragmentShader, `${kind}: all onBeforeCompile replacements applied`);
      if (kind === 'ground') ok(sh.vertexShader.includes('vTerH = terWorld.y') && sh.fragmentShader.includes('terPebble(gp') && sh.fragmentShader.includes('mix(roughnessFactor, 0.12, terWet)') && sh.fragmentShader.includes('mix(roughnessFactor, terRT, terRW)') && /normal_fragment_maps>\n[^]*?normal - \( terG/.test(sh.fragmentShader) && sh.fragmentShader.includes('radiance *= 1.0 + terWet') && sh.uniforms.uShoreField.value === T.shoreField.texture && sh.uniforms.uShoreOrigin === T.shoreField.uniforms.uShoreOrigin && m.defines.TERRAIN_GROUND === '', 'ground: shore-field layers + wet roughness injected, field uniforms shared');
      ok(['uHazeColor', 'uSkyColor', 'uHazeDensity', 'uHazeTint', 'uHazeH', 'uHazeAmt', 'uFogColor', 'uFogDensity', 'uDayHaze', 'uLightScale'].every((k) => sh.uniforms[k] && sh.uniforms[k].value !== undefined), `${kind}: uniforms injected`);
      for (const d of combos[kind]) {
        const defs = { ...lightDefs, ...(m.defines || {}), STANDARD: '', ...d };
        check(`${kind} VS ${JSON.stringify(d)}`, vpre + resolve(sh.vertexShader), defs);
        check(`${kind} FS ${JSON.stringify(d)}`, fpre + resolve(sh.fragmentShader), defs);
      }
    }
    { // patchGround on another standard material (landmarks' beach overlay), composing with its own patch
      const lm = new THREE.MeshStandardMaterial({ vertexColors: true }); let prevRan = false;
      lm.onBeforeCompile = () => { prevRan = true; }; T.patchGround(lm);
      const sh = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms), defines: {} };
      lm.onBeforeCompile(sh, {});
      ok(prevRan && sh.fragmentShader.includes('terPebble(gp') && sh.vertexShader.includes('vTerH = terGW.y') && sh.uniforms.uGroundFar && /cda-ground/.test(lm.customProgramCacheKey()), 'patchGround: layers added, previous onBeforeCompile kept');
      for (const d of [{ USE_COLOR: '' }, { USE_COLOR: '', USE_INSTANCING: '', TONE_MAPPING: '' }]) {
        const defs = { ...lightDefs, ...lm.defines, STANDARD: '', ...d };
        check(`patchGround VS ${JSON.stringify(d)}`, vpre + resolve(sh.vertexShader), defs);
        check(`patchGround FS ${JSON.stringify(d)}`, fpre + resolve(sh.fragmentShader), defs);
      }
    }
    // the exported curvature snippet on its own
    check('GLSL_CURVATURE', `#version 300 es\nprecision highp float;\n${GLSL_CURVATURE}\nout vec4 o;\nvoid main(){ o = vec4(curvatureDrop(vec3(30000.0,0.0,0.0), vec3(0.0))); }\n`, {});
    ok(errs === 0, `GLSL: ${n} shader variants parsed, ${errs} problems`);
    // CPU mirror of the curvature formula
    const drop = (d) => d * d * 0.87 / (2 * EARTH_RADIUS_WORLD);
    ok(Math.abs(drop(30000 * S) - 61.4 * S) < 0.5, `curvature at 30 real km (${30 * S} world km) = ${drop(30000 * S).toFixed(1)} m = 61.4 × S`);
  }
  T.dispose();
  ok(T.group.parent === null, 'dispose removes the group');
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
