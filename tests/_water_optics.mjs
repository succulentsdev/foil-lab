// look 39: water optics + bathymetry checks (Grant's water brief, 1.5).
// Run from the project root like the other tests (node _water_optics.mjs, or node tests/_water_optics.mjs).
//  1. depth profile at 0, 10, 20, 40, 60, 150, 300 m from shore
//  2. calibration colours for both presets (straight down, sun 50°, mid-tan bed) within tolerance of the brief's table
//  3. colour gets monotonically darker and bluer with depth (0.25 m steps, 0–30 m)
//  4. the water shader through the GLSL parser (needs `three` and `@shaderfrog/glsl-parser`, as _terr_test does; skipped
//     with a note if they are not installed)
let W;
try { W = await import('./waterOptics.js'); } catch (e) { W = await import('../waterOptics.js'); }
const { DAY_WATER_OPTICS: O, waterColorJS, bathyCurve, bathyDepth, linearToSrgb } = W;

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) fails++; };
const hex = (rgb) => '#' + rgb.map((v) => Math.round(linearToSrgb(v) * 255).toString(16).padStart(2, '0')).join('');
const srgb = (rgb) => rgb.map((v) => linearToSrgb(v));
const fromHex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

// ---- 1. depth profile ----
console.log('\ndepth profile (look 37 shelf curve; bathyDepth adds the ±wander / humps / relief at world x, z):');
for (const d of [0, 10, 20, 40, 60, 150, 300]) {
  const c = bathyCurve(d), v = [[120, -300], [480, -150], [900, -600]].map(([x, z]) => bathyDepth(d, x, z));
  console.log(`  ${String(d).padStart(3)} m  curve ${c.toFixed(2).padStart(6)} m   at three points ${v.map((x) => x.toFixed(2)).join(' / ')} m`);
}
{
  let mono = true;
  for (let d = 0; d < 400; d += 0.5) if (bathyCurve(d + 0.5) < bathyCurve(d) - 1e-9) mono = false;
  ok(mono, 'curve deepens monotonically offshore');
  ok(bathyDepth(0, 100, 100) === 0 && bathyDepth(-5, 0, 0) === 0, 'depth 0 at and inside the waterline');
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 400; i++) { const x = i * 37.1, z = -i * 23.3, r = bathyDepth(85, x, z) / bathyCurve(85); lo = Math.min(lo, r); hi = Math.max(hi, r); }
  ok(lo > 0.55 && hi < 1.45, `drop-off wander at 85 m stays within ±(${O.wander} + relief): ×${lo.toFixed(2)}..×${hi.toFixed(2)}`);
}

// ---- 2. calibration ----
const CAL = {
  // look 40: the default preset's own table (Grant's art direction: golden sand → emerald-turquoise → sapphire-teal)
  lake: { 1: 0x9cae86, 3: 0x4fa290, 6: 0x22887f, 12: 0x136a74, 30: 0x0b4a6a },
  reef: { 2: 0x5fbfb0, 5: 0x23ab9f, 12: 0x147f80, 30: 0x0c5a60 },
  cda: { 2: 0x4fb4a6, 5: 0x1f8f8c, 12: 0x145f70, 30: 0x0e4f66 },
};
for (const preset of ['lake', 'reef', 'cda']) {
  console.log(`\n${preset}: σ ${O.presets[preset].sigma.join(' / ')}, scatter #${O.presets[preset].scatter.toString(16).padStart(6, '0')}, deep #${O.presets[preset].deep.toString(16).padStart(6, '0')}`);
  for (const [d, t] of Object.entries(CAL[preset])) {
    const m = srgb(waterColorJS(+d, { preset })), tt = fromHex(t);
    const within = m.every((v, i) => Math.abs(v - tt[i]) <= Math.max(O.cal.tol * tt[i], O.cal.tolAbs));
    ok(within, `${preset} ${String(d).padStart(2)} m: ${hex(waterColorJS(+d, { preset }))} vs brief #${t.toString(16).padStart(6, '0')}`);
  }
}

// ---- 3. darker and bluer with depth ----
for (const preset of ['lake', 'reef', 'cda']) {
  let darker = true, bluer = true, prevL = Infinity, prevB = -Infinity, at = '';
  for (let d = 0.25; d <= 30.001; d += 0.25) {
    const c = srgb(waterColorJS(d, { preset }));
    const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], B = c[2] / (c[0] + c[1] + c[2] + 1e-6);
    if (L > prevL + 1e-6) { darker = false; at ||= `${d} m (luminance)`; }
    if (B < prevB - 1e-6) { bluer = false; at ||= `${d} m (blue share)`; }
    prevL = L; prevB = B;
  }
  ok(darker && bluer, `${preset}: monotonically darker and bluer from 0.25 to 30 m${at ? ' — breaks at ' + at : ''}`);
}

// ---- 4. GLSL parser ----
let THREE, parser, preprocess, env;
try {
  THREE = await import('three');
  ({ parser } = await import('@shaderfrog/glsl-parser'));
  preprocess = (await import('@shaderfrog/glsl-parser/preprocessor/index.js')).default;
  try { env = await import('./env.js'); } catch (e) { env = await import('../env.js'); }
} catch (e) {
  console.log('\nskip GLSL check: ' + (e.code || e.message).toString().slice(0, 120) + ' (install three and @shaderfrog/glsl-parser to run it)');
}
if (env && env.WATER_SHADERS) {
  const resolve = (s) => s.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (m, n) => resolve(THREE.ShaderChunk[n] ?? (() => { throw new Error('missing chunk ' + n); })()));
  // three r160's prefixes (the parts these shaders use) + its GLSL 3 compatibility defines
  const PRE_V = 'precision highp float;\nprecision highp int;\nuniform mat4 modelMatrix;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nuniform mat4 viewMatrix;\nuniform mat3 normalMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;\nin vec3 position;\nin vec3 normal;\nin vec2 uv;\n#define attribute in\n#define varying out\n#define texture2D texture\n';
  const PRE_F = 'precision highp float;\nprecision highp int;\nuniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;\n#define varying in\nlayout(location = 0) out highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\n#define texture2D texture\n#define textureCube texture\nvec4 linearToOutputTexel(vec4 v) { return v; }\n';
  const builtin = /^(gl_\w+|texture|textureLod|textureSize|texelFetch|mix|clamp|smoothstep|step|pow|exp|exp2|log|log2|sqrt|inversesqrt|abs|sign|floor|ceil|fract|mod|min|max|sin|cos|tan|asin|acos|atan|radians|degrees|length|distance|dot|cross|normalize|reflect|refract|faceforward|dFdx|dFdy|fwidth|any|all|not|equal|notEqual|lessThan|greaterThan|lessThanEqual|greaterThanEqual|transpose|inverse|determinant|round|roundEven|trunc|isnan|isinf|vec[234]|ivec[234]|bvec[234]|uvec[234]|mat[234]|mat[234]x[234]|float|int|uint|bool|floatBitsToInt|floatBitsToUint|intBitsToFloat|uintBitsToFloat|packHalf2x16|unpackHalf2x16)$/;
  const combos = {
    'day high': { USE_REFR: '', WATER_SUNSHADOW: '', USE_WAKE: '', USE_PLANAR: '', USE_ATM_ENV: '', ENVMAP_TYPE_CUBE_UV: '', CUBEUV_TEXEL_WIDTH: '0.001', CUBEUV_TEXEL_HEIGHT: '0.001', CUBEUV_MAX_MIP: '8.0' },
    'day high, no planar': { USE_REFR: '', WATER_SUNSHADOW: '', USE_WAKE: '' },
    'low': { USE_REFR: '', WATER_LOW: '', USE_WAKE: '' },
    'no refraction': { WATER_SUNSHADOW: '' },
  };
  let n = 0;
  for (const [label, defs] of Object.entries(combos)) {
    for (const [kind, src] of [['vs', env.WATER_SHADERS.vs], ['fs', label === 'low' ? env.WATER_SHADERS.fsLow : env.WATER_SHADERS.fs]]) {
      const D = Object.entries(defs).map(([k, v]) => `#define ${k} ${v}`).join('\n') + '\n';
      const full = '#version 300 es\n' + D + (kind === 'vs' ? PRE_V : PRE_F) + resolve(src);
      try {
        const pp = preprocess(full, { preserve: { version: () => true } });
        const ast = parser.parse(pp, { quiet: true, failOnWarn: false });
        const undef = Object.entries(ast.scopes[0].bindings).filter(([k, v]) => v.declaration === undefined && !builtin.test(k)).map(([k]) => k);
        const fu = Object.entries(ast.scopes[0].functions || {}).filter(([, v]) => Object.values(v).some((o) => !o.declaration)).map(([k]) => k).filter((k) => !builtin.test(k));
        ok(!undef.length && !fu.length, `GLSL ${label} ${kind}: parses${undef.length || fu.length ? ' — undeclared: ' + [...undef, ...fu].join(', ') : ''}`);
        n++;
      } catch (e) { ok(false, `GLSL ${label} ${kind}: PARSE ERROR ${(e.message || '').slice(0, 300)}`); }
    }
  }
  console.log(`(${n} shader variants parsed)`);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
if (fails) process.exitCode = 1;
