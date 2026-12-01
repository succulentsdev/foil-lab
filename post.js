// post.js — light bloom for the daytime scene (owner: sky helper, pass 4).
//
//   createPost(renderer, { quality }) → { enabled, setSize(w, h), render(drawScene), setMode(mode), bloom, dispose }
//
// render(drawScene): drawScene is app.js's two-pass draw (clear; far camera; clearDepth; near camera) and
// must draw into the CURRENT render target (it must not call setRenderTarget itself). With post enabled:
//
//   scene → HalfFloat target (MSAA ×4 on WebGL2)  →  UnrealBloomPass (adds a glow in place)  →  OutputPass → screen
//
// Tone mapping and colour space — each is applied exactly once:
//  * ACES (renderer.toneMapping, renderer.toneMappingExposure) stays where it is today: in the materials.
//    Three r160 only tone-maps when drawing to the screen or to an XR target, so the scene target is
//    flagged `isXRRenderTarget` (texture.colorSpace = Linear) for the duration of drawScene: every
//    tone-mapped material then applies ACES exactly as on screen and writes linear, display-referred
//    values; the project's toneMapped:false shaders (water, wake, night sky, terrain fog), which output
//    display-referred colour by design, and three's fog (mixed after tone mapping) are unchanged.
//    Moving ACES into the OutputPass instead would tone-map those shaders twice and need fog colours in
//    scene-referred units — a change in every owner's shaders.
//  * sRGB: OutputPass is the only place the sRGB transfer runs; it is run with tone mapping OFF.
//  * The bloom therefore works on display-referred values: threshold 0.9 (pass 5; soft knee 0.9–0.98) picks
//    out near-white only —
//    sun glints on the crests (which add above 1.0 in the float target), glass and chrome catching the
//    sun, sunlit sail cloth and spray at their brightest.
// Differences from the direct path you may notice: alpha blending (wake foam, spray, sails) and fog now
// blend in linear rather than in sRGB-encoded values (slightly brighter mid-transparency), and with
// samples = 0 (WebGL1 / old drivers) the scene loses MSAA.
//
// 'low' quality (phones): no composer, no targets — render() just draws to the screen. Also falls back to
// the direct path if anything here throws (no WebGL in node, a missing addon, …).

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOOK } from './look.js';

// look pass 10: bloom from LOOK.bloom (the values below are the pass-5 defaults they replace)
export const POST_DEFAULTS = {
  threshold: 0.9,    // display-referred luminance (linear, 0..1; > 1 only for additive glints) — pass 5: was 0.95
  knee: 0.08,        // pass 5: smoothWidth of the high pass (three's 0.01 switches the glow on at one value, which
                     // flickers on glints that hover there); the glow ramps in over threshold … threshold + knee
  strength: 0.25,
  radius: 0.35,
  nightStrength: 0.3,   // pass 4: 0.42 → 0.3 (water no longer blooms); dock lamps / lit windows; set 0 to turn bloom off at night (pass 3: 0.25 → 0.42, soft halation)
  nightThreshold: 0.6,  // pass 4: 0.42 → 0.6 so only lit windows and lamps bloom; pass 3: night windows sit at ~0.4–0.8 display-referred, so the night high pass starts lower
  nightRadius: 0.5,     // pass 4: 0.6 → 0.5; pass 3: wider, softer halo at night
  samples: 4,        // MSAA of the scene target (WebGL2)
  bloomScale: 0.5,   // bloom chain resolution relative to the drawing buffer (it is a blur anyway)
  ...{ threshold: LOOK.bloom.threshold, knee: LOOK.bloom.knee, strength: LOOK.bloom.strength, radius: LOOK.bloom.radius,
    nightThreshold: LOOK.bloom.nightThreshold, nightStrength: LOOK.bloom.nightStrength, nightRadius: LOOK.bloom.nightRadius },
};

// draws the app's scene into the composer's read buffer, tone-mapped by the materials (see above)
class DrawScenePass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.draw = null;
  }
  render(renderer, writeBuffer, readBuffer) {
    if (!this.draw) return;
    const target = this.renderToScreen ? null : readBuffer;
    if (target) {
      target.texture.colorSpace = THREE.LinearSRGBColorSpace;
      target.isXRRenderTarget = true;        // r160: materials tone-map and encode to texture.colorSpace
    }
    renderer.setRenderTarget(target);
    try { this.draw(); } finally { if (target) target.isXRRenderTarget = false; }
  }
}

// OutputPass with tone mapping off: only the sRGB (renderer.outputColorSpace) transfer, then (look pass 10) a
// gentle lift / gamma / gain + saturation grade per time of day (LOOK.grade) and a vignette (LOOK.vignette),
// both in display (sRGB-encoded) space, in the same full-screen draw: no extra pass or target
const GRADE_FS = /* glsl */`
#ifdef SRGB_TRANSFER
  {
    vec3 c = gl_FragColor.rgb;
    c = uGain * ( c + uLift * ( 1.0 - c ) );
    c = pow( max( c, vec3( 0.0 ) ), 1.0 / uGamma );
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    c = mix( vec3( l ), c, uSat );
    c = ( c - 0.5 ) * uContrast + 0.5;   // look 22: mid-grey pivot contrast (LOOK.grade.*.contrast)
    vec2 vq = ( vUv - 0.5 ) * uVig.y;
    c *= 1.0 - uVig.x * dot( vq, vq ) * 2.0;
    // look pass 11: fine film grain (LOOK.grain), luminance-only, strongest in the mid-tones, new every frame
    vec2 gq = floor( gl_FragCoord.xy ) + uGrain.y * vec2( 37.0, 17.0 );
    float gn = fract( sin( dot( gq, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
    c += uGrain.x * gn * ( 0.35 + 2.6 * l * ( 1.0 - l ) );
    gl_FragColor.rgb = c;
  }
#endif
`;
class DisplayOutputPass extends OutputPass {
  constructor() {
    super();
    const G = LOOK.grade.day;
    Object.assign(this.uniforms, {
      uLift: { value: new THREE.Vector3(...G.lift) }, uGamma: { value: new THREE.Vector3(...G.gamma) },
      uGain: { value: new THREE.Vector3(...G.gain) }, uSat: { value: G.saturation }, uContrast: { value: G.contrast ?? 1 },
      uVig: { value: new THREE.Vector2(LOOK.vignette.darkness, LOOK.vignette.offset) },
      uGrain: { value: new THREE.Vector2(LOOK.grain ?? 0, 0) },   // look 11: amplitude, frame seed
    });
    const fs = this.material.fragmentShader, k = fs.indexOf('sRGBTransferOETF( gl_FragColor );'), e = k < 0 ? -1 : fs.indexOf('#endif', k);
    if (e > 0) {
      this.material.fragmentShader = fs.slice(0, e + 6) + '\n' + GRADE_FS + fs.slice(e + 6);
      this.material.fragmentShader = this.material.fragmentShader.replace('varying vec2 vUv;', 'varying vec2 vUv;\nuniform vec3 uLift, uGamma, uGain;\nuniform float uSat, uContrast;\nuniform vec2 uVig;\nuniform vec2 uGrain;');
      this.material.needsUpdate = true;
      this.graded = true;
    }
  }
  setGrade(mode) {
    const G = LOOK.grade[mode === 'night' ? 'night' : 'day'];
    if (!this.uniforms.uLift) return;
    this.uniforms.uLift.value.set(...G.lift); this.uniforms.uGamma.value.set(...G.gamma);
    this.uniforms.uGain.value.set(...G.gain); this.uniforms.uSat.value = G.saturation; this.uniforms.uContrast.value = G.contrast ?? 1;
  }
  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    if (this.uniforms.uGrain) this.uniforms.uGrain.value.y = (this.uniforms.uGrain.value.y + 1) % 4096;   // look 11
    const tm = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    try { super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive); } finally { renderer.toneMapping = tm; }
  }
}

export function createPost(renderer, opts = {}) {
  const P = { ...POST_DEFAULTS, ...opts };
  const quality = P.quality === 'low' ? 'low' : 'high';
  let composer = null, drawPass = null, bloom = null, output = null, enabled = false, mode = 'day';
  let size = { w: 0, h: 0 };

  const isFn = (o, k) => !!o && typeof o[k] === 'function';
  const webgl2 = !!(renderer && renderer.capabilities && renderer.capabilities.isWebGL2);
  // a half-float target that cannot be rendered to fails silently in GL (black frame, no exception):
  // only build the chain where the colour-buffer-float extension is there
  const ext = renderer && renderer.extensions;
  const floatOK = !ext || !isFn(ext, 'has') || ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');

  if (quality !== 'low' && P.enabled !== false && floatOK && renderer && isFn(renderer, 'getContext') && isFn(renderer, 'getSize')) {
    try {
      const v = renderer.getSize(new THREE.Vector2()), pr = isFn(renderer, 'getPixelRatio') ? renderer.getPixelRatio() : 1;
      const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(v.x * pr)), Math.max(1, Math.floor(v.y * pr)), {
        type: THREE.HalfFloatType, samples: webgl2 ? P.samples : 0, depthBuffer: true, stencilBuffer: false,
      });
      rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
      composer = new EffectComposer(renderer, rt);
      // the scene is drawn into the composer's read buffer (renderTarget2, a clone); with no swapping
      // passes it stays that one, and renderTarget1 is never bound (no GPU memory)
      composer.renderTarget2.texture.colorSpace = THREE.LinearSRGBColorSpace;
      composer.renderTarget2.texture.name = 'post.scene';
      composer.renderTarget1.texture.name = 'post.spare';
      drawPass = new DrawScenePass();
      bloom = new UnrealBloomPass(new THREE.Vector2(v.x, v.y), P.strength, P.radius, P.threshold);
      if (bloom.highPassUniforms && bloom.highPassUniforms.smoothWidth) bloom.highPassUniforms.smoothWidth.value = P.knee;
      const setBloomSize = bloom.setSize.bind(bloom);
      bloom.setSize = (w, h) => setBloomSize(Math.max(1, Math.round(w * P.bloomScale)), Math.max(1, Math.round(h * P.bloomScale)));
      output = new DisplayOutputPass();
      output.needsSwap = false;   // it draws to the screen: keep one scene target (the second is never allocated)
      composer.addPass(drawPass);
      composer.addPass(bloom);
      composer.addPass(output);
      composer.setSize(v.x, v.y);   // CSS px × the composer's pixel ratio (the constructor took drawing-buffer px)
      enabled = true;
      size = { w: v.x, h: v.y };
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('post: bloom unavailable, drawing directly', e && e.message);
      disposeChain();
    }
  }

  function disposeChain() {
    try { if (bloom) bloom.dispose(); } catch (e) { /* ignore */ }
    try { if (output) output.dispose(); } catch (e) { /* ignore */ }
    try { if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); if (composer.copyPass && composer.copyPass.material) composer.copyPass.material.dispose(); } } catch (e) { /* ignore */ }
    composer = null; drawPass = null; bloom = null; output = null; enabled = false;
  }

  function direct(drawScene) {
    renderer.setRenderTarget(null);
    drawScene();
  }

  function render(drawScene) {
    if (typeof drawScene !== 'function') return;
    if (!enabled || !composer || (mode === 'night' && !(P.nightStrength > 0))) { direct(drawScene); return; }
    drawPass.draw = drawScene;
    try {
      composer.render();
    } catch (e) {
      // one failure turns the chain off for good (e.g. float targets not renderable on this GPU)
      if (typeof console !== 'undefined') console.warn('post: disabled after an error', e && e.message);
      disposeChain();
      direct(drawScene);
    } finally {
      if (drawPass) drawPass.draw = null;
    }
  }

  function setSize(w, h) {
    size = { w, h };
    if (!composer) return;
    if (isFn(renderer, 'getPixelRatio')) composer.setPixelRatio(renderer.getPixelRatio());   // also resizes
    composer.setSize(w, h);
  }

  /** 'day' | 'night' — night uses nightStrength (0 = draw directly, no bloom) */
  function setMode(m) {
    mode = m === 'night' ? 'night' : 'day';
    if (output && isFn(output, 'setGrade')) output.setGrade(mode);   // look pass 10
    if (bloom) {
      const n = mode === 'night';
      bloom.strength = n ? P.nightStrength : P.strength;
      bloom.radius = n ? P.nightRadius : P.radius;
      if (bloom.highPassUniforms && bloom.highPassUniforms.luminosityThreshold) bloom.highPassUniforms.luminosityThreshold.value = n ? P.nightThreshold : P.threshold;
      else bloom.threshold = n ? P.nightThreshold : P.threshold;
    }
  }

  function dispose() { disposeChain(); }

  return {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v && !!composer; },
    get quality() { return quality; },
    get size() { return size; },
    bloom: bloom || null,
    setSize, render, setMode, dispose,
  };
}
