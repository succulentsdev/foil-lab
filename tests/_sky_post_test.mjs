// _sky_post_test.mjs — node check of post.js with a recording mock renderer (no WebGL): pass order, targets,
// tone mapping applied once (materials into the flagged target; OutputPass sRGB only), low/fallback paths.
import { LOOK } from './look.js';
import * as THREE from 'three';
import { createPost } from './post.js';
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
console.warn = () => {};
function mockRenderer(o = {}) {
  const log = [];
  let rt = null;
  const r = {
    log, capabilities: { isWebGL2: true }, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1,
    outputColorSpace: THREE.SRGBColorSpace, autoClear: false, state: { buffers: { stencil: { setTest() {}, setFunc() {} } } },
    getContext() { return {}; }, getSize(v) { return v.set(1280, 720); }, getPixelRatio() { return o.pr ?? 1.5; },
    setRenderTarget(t) { rt = t; log.push(['target', t ? t.texture.name || 'rt' : 'screen']); },
    getRenderTarget() { return rt; }, clear() { log.push(['clear']); }, clearDepth() { log.push(['clearDepth']); },
    getClearColor(c) { return c.set(0, 0, 0); }, getClearAlpha() { return 1; }, setClearColor() {},
    render(scene, cam) {
      if (o.throwOnRender) throw new Error('boom');
      const m = scene && scene.material;
      log.push(['render', m ? (m.name || m.type) : 'scene', rt ? (rt.texture.name || 'rt') : 'screen', r.toneMapping, rt ? !!rt.isXRRenderTarget : null, rt ? rt.texture.colorSpace : null]);
    },
  };
  return r;
}
const drawScene = (r) => () => { r.log.push(['draw', r.getRenderTarget() ? r.getRenderTarget().texture.name : 'screen', r.getRenderTarget() ? r.getRenderTarget().isXRRenderTarget : null]); r.clear(); r.clearDepth(); };

// high: composer chain
{ const r = mockRenderer(); const post = createPost(r, { quality: 'high' });
  ok(post.enabled === true, 'high: enabled');
  post.setSize(1000, 600);
  r.log.length = 0;
  post.render(drawScene(r));
  const L = r.log;
  const iDraw = L.findIndex((e) => e[0] === 'draw');
  ok(iDraw >= 0 && L[iDraw][1] === 'post.scene' && L[iDraw][2] === true, 'drawScene runs into the scene target, flagged for material tone mapping');
  const renders = L.filter((e) => e[0] === 'render');
  const hp = renders.findIndex((e) => /LuminosityHighPass|UnrealBloom|ShaderMaterial/.test(e[1]));
  ok(renders.length > 5, `bloom chain renders (${renders.length} full-screen passes)`);
  const last = renders[renders.length - 1];
  ok(last[1] === 'OutputShader' && last[2] === 'screen' && last[3] === THREE.NoToneMapping, 'last pass: OutputPass to the screen with tone mapping OFF (sRGB only)');
  ok(r.toneMapping === THREE.ACESFilmicToneMapping, 'renderer.toneMapping restored to ACES after the frame');
  const sceneT = renders.filter((e) => e[2] === 'post.scene');
  ok(sceneT.every((e) => e[4] === false), 'bloom blend into the scene target is not flagged (no extra tone mapping)');
  ok(sceneT.length === 1, 'bloom adds into the scene target once');
  const t = L.filter((e) => e[0] === 'target').map((e) => e[1]);
  ok(!t.includes('post.spare'), 'second composer target never bound (OutputPass does not swap)');
  r.log.length = 0; post.render(drawScene(r));
  ok(r.log.find((e) => e[0] === 'draw')[1] === 'post.scene', 'next frame draws into the same target');
  post.setMode('night'); ok(Math.abs(post.bloom.strength - LOOK.bloom.nightStrength) < 1e-9, 'night strength = LOOK.bloom.nightStrength (look pass 10)');
  post.setMode('day'); ok(Math.abs(post.bloom.strength - LOOK.bloom.strength) < 1e-9 && post.bloom.threshold > 1.0 && post.bloom.threshold <= 1.5, 'day threshold above 1 (look 40: only the HDR water glints bloom): ' + post.bloom.threshold);
  // bloom runs at half the drawing-buffer size
  ok(post.bloom.renderTargetBright.width === Math.round(Math.round(1000 * 1.5 * 0.5) / 2), 'bloom chain at bloomScale: bright target ' + post.bloom.renderTargetBright.width);
  post.enabled = false; r.log.length = 0; post.render(drawScene(r));
  ok(r.log[0][0] === 'target' && r.log[0][1] === 'screen' && r.log.find((e) => e[0] === 'draw')[1] === 'screen', 'enabled=false: direct draw to the screen');
  post.dispose(); }

// low: no composer at all
{ const r = mockRenderer(); const post = createPost(r, { quality: 'low' });
  ok(post.enabled === false && post.bloom === null, 'low: no bloom, no targets');
  r.log.length = 0; post.render(drawScene(r));
  ok(r.log.map((e) => e[0]).join(',') === 'target,draw,clear,clearDepth' && r.log[0][1] === 'screen', 'low: setRenderTarget(null) then drawScene');
  post.setSize(10, 10); post.dispose(); }

// no float colour buffers: no chain
{ const r = mockRenderer(); r.extensions = { has: () => false }; const post = createPost(r, {}); ok(post.enabled === false, 'no EXT_color_buffer_(half_)float: drawn directly'); }
{ const r = mockRenderer(); r.extensions = { has: (n) => n === 'EXT_color_buffer_float' }; const post = createPost(r, {}); ok(post.enabled === true, 'EXT_color_buffer_float: bloom on'); post.dispose(); }
// no WebGL (node renderer stub) and failures fall back
{ const post = createPost({ setRenderTarget() {} }, {}); ok(post.enabled === false, 'no renderer API: disabled'); }
{ const r = mockRenderer({ throwOnRender: true }); const post = createPost(r, {});
  r.log.length = 0; let drew = 0; post.render(() => { drew++; });
  ok(post.enabled === false && drew >= 1 && r.getRenderTarget() === null, 'error in the chain: disabled and drawn directly'); }
console.log(fails ? `${fails} FAILED` : 'all post checks passed');
