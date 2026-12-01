// _sky_test.mjs — node check of atmosphere.js (no WebGL): values, contract, GLSL parse of the patched Sky.
import * as THREE from 'three';
import { parser } from '@shaderfrog/glsl-parser';
import preprocess from '@shaderfrog/glsl-parser/preprocessor/index.js';
import { createAtmosphere } from './atmosphere.js';
import { dirToBearing } from './world.js';
const warn = console.warn; console.warn = () => {};
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const stub = { getContext() { return null; }, setRenderTarget() { throw new Error('no WebGL'); }, getRenderTarget() { return null; } };
const atm = createAtmosphere(stub, {});
const hex = (c) => '#' + c.getHexString();
const s = atm.sunDir;
console.log('sunDir', s.toArray().map((v) => v.toFixed(4)).join(', '),
  ' elev', (Math.asin(s.y) * 180 / Math.PI).toFixed(2), ' bearing', dirToBearing(s.x, s.z).toFixed(2));
console.log('horizonColor', hex(atm.horizonColor), ' zenithColor', hex(atm.zenithColor), ' fogColor', hex(atm.fogColor), '(sRGB displayed)');
console.log('horizonRadiance', atm.horizonRadiance.toArray().map((v) => v.toFixed(3)).join(','), ' zenithRadiance', atm.zenithRadiance.toArray().map((v) => v.toFixed(3)).join(','));
console.log('fogDensity', atm.fogDensity, ' T@5/10/15/25/30 km:', [5, 10, 15, 25, 30].map((k) => (atm.transmittance(k * 1000) * 100).toFixed(0) + '%').join(' '));
const r = atm.rig;
console.log('rig sun', hex(r.sunColor), r.sunIntensity.toFixed(2), ' hemi', hex(r.hemiSky), hex(r.hemiGround), r.hemiIntensity, ' exposure', r.exposure);
for (const [el, b] of [[60, 215], [40, 215], [40, 260], [20, 250], [8, 280]]) {
  atm.setSun(el, b);
  console.log(`  sun ${el}°/${b}°: horizon ${hex(atm.horizonColor)} zenith ${hex(atm.zenithColor)} fog ${hex(atm.fogColor)} sunColor ${hex(r.sunColor)} I=${r.sunIntensity.toFixed(2)}`);
}
atm.setSun(35, 215);
ok(Math.abs(Math.asin(atm.sunDir.y) * 180 / Math.PI - 35) < 1e-6, 'elevation');
// pass 4 contract: default sun 35°/215°, exposure ≈ 1, clouds API, clouds in the dome AND the bake
{ const a2 = createAtmosphere(stub, {});
  ok(Math.abs(a2.elevation - 14) < 1e-9 && Math.abs(a2.bearing - 215) < 1e-9, 'default sun 14°/215° (sunset pass)');
  ok(a2.rig.exposure >= 0.95 && a2.rig.exposure <= 1.1, 'day exposure ~1.0: ' + a2.rig.exposure);
  ok(a2.clouds && typeof a2.clouds.setCoverage === 'function' && a2.clouds.coverage > 0, 'atm.clouds { coverage, setCoverage }');
  const U2 = a2.sky.material.uniforms, c0 = a2.clouds.coverage;
  a2.clouds.setCoverage(0.6); ok(U2.uCloudCov.value === 0.6 && a2.params.clouds.cov === 0.6, 'setCoverage → uniform + CPU params');
  const th6 = U2.uCloudThresh.value; a2.clouds.setCoverage(0.1);
  ok(U2.uCloudThresh.value > th6, 'less cover → higher fbm threshold');
  a2.clouds.setCoverage(c0);
  // measured cover over the upper sky ≈ requested coverage (quantile mapping), with near-zenith samples
  let hit = 0, N = 0; const C = a2.params.clouds;
  for (let i = 0; i < 4000; i++) { const x = (i % 63) * 0.731 + 3.1, y = Math.floor(i / 63) * 0.677 - 7.3; N++; if ((await import('./atmosphere.js')).cloudFbm(x, y, 0, C.octaves) > C.thresh) hit++; }
  ok(Math.abs(hit / N - C.cov) < 0.06, `fbm cover ${(hit / N).toFixed(2)} vs coverage ${C.cov}`);
  // clouds actually change the CPU sky somewhere overhead, and 'mean' mode is deterministic
  const { skyRadiance } = await import('./atmosphere.js');
  let diff = 0; for (let k = 0; k < 200; k++) { const az = k * 0.37, el = 0.2 + (k % 17) * 0.07; const d = { x: Math.cos(el) * Math.cos(az), y: Math.sin(el), z: Math.cos(el) * Math.sin(az) };
    const a = skyRadiance(d, a2.sunDir, a2.params, { sunDisc: 0 }), b = skyRadiance(d, a2.sunDir, a2.params, { sunDisc: 0, clouds: false }); diff += Math.abs(a[1] - b[1]) > 0.05 ? 1 : 0; }
  ok(diff > 20 && diff < 180, 'clouds cover part of the sky: ' + diff + '/200 samples');
  // cloud tops brighter than the clear zenith once tone mapped, and close to white
  const lit = a2.params.clouds.lit; ok(lit[1] > a2.zenithRadiance.g * 2, 'sunlit cloud brighter than the zenith');
  // update(): parallax with the camera + drift
  const cam2 = new THREE.PerspectiveCamera(); cam2.position.set(500, 3, -200); a2.update(cam2);
  ok(Math.abs(U2.uCloudOffset.value.x - 500) < 50 && Math.abs(U2.uCloudOffset.value.y + 200) < 50, 'cloud offset follows the camera xz');
  // low quality: 3 octaves, no self-shadow sample
  const a3 = createAtmosphere(stub, { quality: 'low' });
  ok(a3.sky.material.defines.ATM_CLOUD_OCT === 3 && 'ATM_CLOUD_CHEAP' in a3.sky.material.defines && a3.params.clouds.cheap, 'low quality: cheap clouds');
  ok(a2.sky.material.defines.ATM_CLOUD_OCT === 5, 'high quality: 5 octaves');
  a2.dispose(); a3.dispose(); }
ok(Math.abs(dirToBearing(atm.sunDir.x, atm.sunDir.z) - 215) < 1e-6, 'bearing');
ok(atm.sky.isMesh && atm.sky.isSky, 'sky is a Sky mesh');
ok(atm.sky.layers.mask === 2, 'sky on layer 1 only');
ok(atm.sky.frustumCulled === false && atm.sky.scale.x === 450000, 'scale/culling');
ok(atm.sky.material.uniforms.sunPosition.value.equals(atm.sunDir), 'uniform sunPosition');
for (const u of ['uLift', 'uSkyGain', 'uCloudCov', 'uCloudThresh', 'uCloudOffset', 'uCloudLit', 'uCloudShade', 'uCloudCurve', 'uCloudHazeDist']) ok(u in atm.sky.material.uniforms, 'uniform ' + u);
ok(atm.bakeEnvironment() === null && atm.envTexture === null, 'bake returns null without WebGL');
const cam = new THREE.PerspectiveCamera(); cam.position.set(123, 4, -56); atm.update(cam);
ok(atm.sky.position.equals(cam.position), 'update centres dome');
atm.setVisible(false); ok(atm.sky.visible === false, 'setVisible(false)'); atm.setVisible(true);
for (const k of ['horizonColor', 'zenithColor', 'fogColor']) ok(atm[k].isColor, k);
ok(atm.zenithColor.b > atm.zenithColor.r && atm.zenithColor.b > atm.zenithColor.g, 'zenith is a cool lilac (pass 6b: soft lilac, not deep blue)');
ok(atm.horizonColor.r > atm.zenithColor.r * 2, 'horizon paler than zenith');
// CPU model vs the dome uniforms: the CPU colour of "up" equals zenithColor
ok(atm.colorAt(new THREE.Vector3(0, 1, 0)).getHex() === atm.zenithColor.getHex(), 'colorAt(up) == zenith');

// GLSL parse (visible and bake fragment + vertex)
const resolve = (src) => src.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (m, n) => resolve(THREE.ShaderChunk[n]));
const common = 'precision highp float;\nuniform mat4 modelMatrix;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nuniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\nuniform float toneMappingExposure;\n';
const vpre = '#version 300 es\n#define attribute in\n#define varying out\n' + common + 'in vec3 position;\n';
const fpre = '#version 300 es\n#define varying in\n#define TONE_MAPPING\n#define toneMapping ACESFilmicToneMapping\nlayout(location = 0) out highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\n' + common;
const scene = new THREE.Scene(); // find bake material via a fresh atmosphere internals: re-create
const mats = [['visible', atm.sky.material]];
// the bake material is not exported; rebuild it the same way
const { patchSkyFragment } = await import('./atmosphere.js');
const { Sky } = await import('three/addons/objects/Sky.js');
mats.push(['bake', { vertexShader: Sky.SkyShader.vertexShader, fragmentShader: patchSkyFragment(Sky.SkyShader.fragmentShader, true), defines: { ATM_CLOUD_OCT: 5 } }]);
mats.push(['bake-low', { vertexShader: Sky.SkyShader.vertexShader, fragmentShader: patchSkyFragment(Sky.SkyShader.fragmentShader, true), defines: { ATM_CLOUD_OCT: 3, ATM_CLOUD_CHEAP: '' } }]);
mats.push(['visible-nodefines', { vertexShader: atm.sky.material.vertexShader, fragmentShader: atm.sky.material.fragmentShader, defines: {} }]);
for (const [name, m] of mats) for (const [stage, pre, src] of [['VS', vpre, m.vertexShader], ['FS', fpre, m.fragmentShader]]) {
  try {
    const defs = Object.entries(m.defines || {}).map(([k, v]) => `#define ${k} ${v}\n`).join('');
    const ast = parser.parse(preprocess(pre.replace('#version 300 es\n', '#version 300 es\n' + defs) + resolve(src), { preserve: { version: () => true } }), { quiet: true, failOnWarn: false });
    const undef = Object.entries(ast.scopes[0].bindings).filter(([k, v]) => v.declaration === undefined && !/^gl_/.test(k)).map(([k]) => k);
    console.log(`GLSL ${name} ${stage}: parsed`, undef.length ? 'undeclared: ' + undef.join(',') : 'ok');
  } catch (e) { fails++; console.log(`GLSL ${name} ${stage}: PARSE ERROR`, (e.message || '').slice(0, 300)); }
}
ok(/uChroma/.test(atm.sky.material.fragmentShader), 'visible shader patched');
// pass 5: soft fBM clouds (no cut-out), directional shading, CPU constants pasted into the GLSL, horizon haze
{ const { CLOUD_K, cloudLayer } = await import('./atmosphere.js');
  const fs = atm.sky.material.fragmentShader;
  ok(fs.includes(`a *= ${CLOUD_K.persist}`) && fs.includes(`${CLOUD_K.edgeGain} * dot( n.yz, sxz )`) && fs.includes('atmHaze( retColor, upY )'), 'GLSL uses the CPU port\'s constants + haze');
  ok(!/smoothstep\( t - sf/.test(fs), 'no smoothstep cut-out in the cloud density');
  const a5 = createAtmosphere(stub, {}), C5 = a5.params.clouds, sky = [0.05, 0.18, 0.6];
  // opacity along a straight overhead line: count the pixels that are partly transparent (soft edges)
  let mid = 0, tot = 0, prev = null, jumps = 0;
  for (let i = 0; i < 2000; i++) { const x = (i - 1000) * 0.0006, d = { x, y: Math.sqrt(1 - x * x), z: 0.2 * x }; const L = Math.hypot(d.x, d.y, d.z); d.x /= L; d.y /= L; d.z /= L;
    const c = cloudLayer(sky, d, a5.sunDir, C5, true), al = (c[1] - sky[1]) / Math.max(C5.lit[1] * 0.6 - sky[1], 1e-3); tot++; if (al > 0.08 && al < 0.75) mid++;
    if (prev != null && Math.abs(c[1] - prev) > 0.25) jumps++; prev = c[1]; }
  ok(mid / tot > 0.08 && jumps === 0, `feathered edges: ${(100 * mid / tot).toFixed(0)} % of an overhead line half-transparent, ${jumps} hard steps`);
  // sun-facing side of clouds brighter than the far side (mean over many cloudy samples, 'high' and 'low')
  for (const q of ['high', 'low']) { const aq = createAtmosphere(stub, { quality: q }), Cq = aq.params.clouds, s = aq.sunDir;
    const sl = Math.hypot(s.x, s.z), sx = s.x / sl, sz = s.z / sl; let tw = 0, aw = 0, nt = 0, na = 0;
    for (let i = 0; i < 4000; i++) { const az = i * 2.399963, el = (40 + (i % 37)) * Math.PI / 180;
      const d = { x: Math.cos(el) * Math.cos(az), y: Math.sin(el), z: Math.cos(el) * Math.sin(az) };
      const D = Cq.height / d.y, px = (Cq.offset[0] + d.x * D) / Cq.scale, pz = (Cq.offset[1] + d.z * D) / Cq.scale;
      const { cloudFbmD } = await import('./atmosphere.js'); const [n, gx, gz] = cloudFbmD(px, pz, 0, Cq.octaves);
      if (Math.abs(n - Cq.thresh) > 0.08) continue;   // edges only
      const c = cloudLayer(sky, d, s, Cq, true)[1], e = -(gx * sx + gz * sz);
      if (e > 0.1) { tw += c; nt++; } else if (e < -0.1) { aw += c; na++; } }
    ok(nt > 30 && na > 30 && tw / nt > aw / na * 1.08, `${q}: sun-facing cloud edges brighter (${(tw / nt).toFixed(3)} vs ${(aw / na).toFixed(3)}, n=${nt}/${na})`);
    aq.dispose(); }
  // warmer horizon than the clear sky just above it, deeper zenith than pass 4 (#3e7fd1)
  const hz = a5.horizonColor, zn = a5.zenithColor;
  ok(hz.r / hz.b > 0.98 && zn.b > zn.g * 1.9, `warm skyline r/b ${(hz.r / hz.b).toFixed(2)}, cobalt zenith ${'#' + zn.getHexString()}`);
  a5.dispose(); }
atm.dispose();
console.warn = warn;
console.log(fails ? `${fails} FAILED` : 'all checks passed');
