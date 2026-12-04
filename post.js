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
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { LOOK } from './look.js';
import { GodraysPass } from './godrays.js';   // Environment FX: volumetric shadow-map godrays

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
  samples: 2,        // MSAA of the scene target (WebGL2); perf audit: 4 → 2 (flat Firewatch shapes hold up at ×2)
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
    // look 48: split-tone (LOOK.grade.*.split): luminance-normalised tints, cool shadows / warm highlights; amount 0 = off
    float sl = clamp( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0, 1.0 );
    c *= mix( vec3( 1.0 ), uSplitLo.rgb, uSplitLo.a * ( 1.0 - smoothstep( 0.05, 0.5, sl ) ) );
    c *= mix( vec3( 1.0 ), uSplitHi.rgb, uSplitHi.a * smoothstep( 0.45, 0.95, sl ) );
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
      uSplitLo: { value: new THREE.Vector4() }, uSplitHi: { value: new THREE.Vector4() },   // look 48
    });
    this.setSplit(G);
    const fs = this.material.fragmentShader, k = fs.indexOf('sRGBTransferOETF( gl_FragColor );'), e = k < 0 ? -1 : fs.indexOf('#endif', k);
    if (e > 0) {
      this.material.fragmentShader = fs.slice(0, e + 6) + '\n' + GRADE_FS + fs.slice(e + 6);
      this.material.fragmentShader = this.material.fragmentShader.replace('varying vec2 vUv;', 'varying vec2 vUv;\nuniform vec3 uLift, uGamma, uGain;\nuniform float uSat, uContrast;\nuniform vec2 uVig;\nuniform vec2 uGrain;\nuniform vec4 uSplitLo, uSplitHi;');
      this.material.needsUpdate = true;
      this.graded = true;
    }
  }
  setGrade(mode) {
    const G = LOOK.grade[mode === 'night' ? 'night' : 'day'];
    if (!this.uniforms.uLift) return;
    this.uniforms.uLift.value.set(...G.lift); this.uniforms.uGamma.value.set(...G.gamma);
    this.uniforms.uGain.value.set(...G.gain); this.uniforms.uSat.value = G.saturation; this.uniforms.uContrast.value = G.contrast ?? 1;
    this.setSplit(G);
  }
  setSplit(G) {   // look 48: hex tint → rgb / luminance, so the tint shifts hue without changing brightness
    const S = G.split || {}, c = new THREE.Color();
    const put = (u, hex, amt) => { c.set(hex ?? 0xffffff); const l = Math.max(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, 1e-3); u.value.set(c.r / l, c.g / l, c.b / l, hex == null ? 0 : (amt ?? 0)); };
    put(this.uniforms.uSplitLo, S.shadows, S.shadowAmt); put(this.uniforms.uSplitHi, S.highlights, S.highlightAmt);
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
  if (P.ultra) P.samples = Math.max(P.samples, 4);   // ultra tier: 4× MSAA on the HalfFloat scene target (the fantasy host sets its bloom)
  let composer = null, drawPass = null, godraysPass = null, bloom = null, output = null, enabled = false, mode = 'day';
  let size = { w: 0, h: 0 };

  const isFn = (o, k) => !!o && typeof o[k] === 'function';
  const webgl2 = !!(renderer && renderer.capabilities && renderer.capabilities.isWebGL2);
  // a half-float target that cannot be rendered to fails silently in GL (black frame, no exception):
  // only build the chain where the colour-buffer-float extension is there
  const ext = renderer && renderer.extensions;
  const floatOK = !ext || !isFn(ext, 'has') || ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');

  // godrays need the scene depth: if blitting the MSAA depth fails, rebuild the scene targets without MSAA + a depth texture
  function fallbackToDirectDepth() {
    if (!composer || !godraysPass) return;
    try {
      const w = composer.renderTarget2.width, h = composer.renderTarget2.height;
      const dtex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      dtex.format = THREE.DepthFormat;
      dtex.minFilter = THREE.NearestFilter;
      dtex.magFilter = THREE.NearestFilter;
      const mkRT = (withDepth) => {
        const t = new THREE.WebGLRenderTarget(w, h, {
          type: THREE.HalfFloatType, samples: 0, depthBuffer: true, stencilBuffer: false,
          ...(withDepth ? { depthTexture: dtex } : {}),
        });
        t.texture.colorSpace = THREE.LinearSRGBColorSpace;
        return t;
      };
      composer.renderTarget1.dispose();
      composer.renderTarget2.depthTexture?.dispose();
      composer.renderTarget2.dispose();
      const rt1 = mkRT(false), rt2 = mkRT(true);
      rt1.texture.name = 'post.spare';
      rt2.texture.name = 'post.scene';
      composer.renderTarget1 = rt1;
      composer.renderTarget2 = rt2;
      composer.writeBuffer = rt1;
      composer.readBuffer = rt2;
      godraysPass.blitFailed = false;
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('post: godrays direct depth fallback failed', e && e.message);
      if (godraysPass) godraysPass.enabled = false;
    }
  }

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
      composer.renderTarget1.texture.colorSpace = THREE.LinearSRGBColorSpace;
      composer.renderTarget2.texture.name = 'post.scene';
      composer.renderTarget1.texture.name = 'post.spare';
      drawPass = new DrawScenePass();
      composer.addPass(drawPass);
      const GR = LOOK.godrays || {};
      if (webgl2 && GR.on !== false) {
        try {
          godraysPass = new GodraysPass({ ...GR, onDepthBlitFail: fallbackToDirectDepth });
          godraysPass.enabled = true;
          composer.addPass(godraysPass);
        } catch (ge) {
          if (typeof console !== 'undefined') console.warn('post: godrays unavailable', ge && ge.message);
          godraysPass = null;
        }
      }
      bloom = new UnrealBloomPass(new THREE.Vector2(v.x, v.y), P.strength, P.radius, P.threshold);
      if (bloom.highPassUniforms && bloom.highPassUniforms.smoothWidth) bloom.highPassUniforms.smoothWidth.value = P.knee;
      const setBloomSize = bloom.setSize.bind(bloom);
      bloom.setSize = (w, h) => setBloomSize(Math.max(1, Math.round(w * P.bloomScale)), Math.max(1, Math.round(h * P.bloomScale)));
      output = new DisplayOutputPass();
      output.needsSwap = false;   // it draws to the screen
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
    try { if (godraysPass) godraysPass.dispose(); } catch (e) { /* ignore */ }
    try { if (bloom) bloom.dispose(); } catch (e) { /* ignore */ }
    try { if (output) output.dispose(); } catch (e) { /* ignore */ }
    try { if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); if (composer.copyPass && composer.copyPass.material) composer.copyPass.material.dispose(); } } catch (e) { /* ignore */ }
    composer = null; drawPass = null; godraysPass = null; bloom = null; output = null; enabled = false;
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
    if (godraysPass && mode === 'night') {   // by day firewatchAtmosphere.js drives the godrays from the palette + FX panel
      const GR = LOOK.godrays || {};
      godraysPass.setParams({ color: GR.nightColor ?? 0x6c92cc, density: GR.nightDensity ?? 0.006, maxDensity: GR.nightMaxDensity ?? 0.16 });
    }
    if (bloom) {
      const n = mode === 'night';
      bloom.strength = n ? P.nightStrength : P.strength;
      bloom.radius = n ? P.nightRadius : P.radius;
      if (bloom.highPassUniforms && bloom.highPassUniforms.luminosityThreshold) bloom.highPassUniforms.luminosityThreshold.value = n ? P.nightThreshold : P.threshold;
      else bloom.threshold = n ? P.nightThreshold : P.threshold;
    }
  }

  function dispose() { disposeChain(); }

  // ---- Environment FX: volumetric godrays control (driven per frame by app.js + firewatchAtmosphere.js) ----
  function setGodraysLight(light, camera) { if (godraysPass) godraysPass.setLight(light, camera); }
  function setGodraysSun(sunDir) { if (godraysPass) godraysPass.setSunDir(sunDir); }
  function setGodraysEnabled(on) { if (godraysPass) godraysPass.enabled = !!on; }
  // perf audit: the frame-rate guard sheds bloom too (it used to call a setAO that never existed)
  function setBloomEnabled(on) { if (bloom) bloom.enabled = !!on; }
  function setGodraysParams(p) { if (godraysPass) godraysPass.setParams(p); }
  function updateGodraysTint(color, addGain) { if (godraysPass) godraysPass.updateTint(color, addGain); }

  return {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v && !!composer; },
    get quality() { return quality; },
    get size() { return size; },
    bloom: bloom || null,
    get composer() { return composer; },   // firewatch prototype: grade/shaft pass hook
    get godrays() { return godraysPass; },
    get godraysOn() { return !!(enabled && godraysPass && godraysPass.enabled && !godraysPass.blitFailed); },
    get bloomOn() { return !!(enabled && bloom && bloom.enabled !== false); },
    setGodraysLight, setBloomEnabled, setGodraysSun, setGodraysEnabled, setGodraysParams, updateGodraysTint,
    setSize, render, setMode, dispose,
  };
}

// ---- firewatch grade: sun shafts, lift/gamma/gain, saturation, split-tone, vignette, grain (+ optional .cube LUT) ----
// Works on the composer's linear display-referred buffer; inserted before the OutputPass by firewatchAtmosphere.js.
// uniforms: the palette's shared uniform objects (palette.js PU) plus per-frame sun position / time.
export function createGradePass(PU, PALETTE_GLSL, samples = 40) {
  const mat = new THREE.ShaderMaterial({
    uniforms: Object.assign({ tDiffuse: { value: null }, uSunUV: { value: new THREE.Vector2(0.5, 0.5) }, uSunOn: { value: 1 }, uAspect: { value: 1 }, uTime: { value: 0 }, uLegacyShafts: { value: 1 } }, PU),
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: PALETTE_GLSL + /* glsl */`
uniform sampler2D tDiffuse; uniform vec2 uSunUV; uniform float uSunOn, uAspect, uTime, uLegacyShafts; varying vec2 vUv;
void main(){
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  // radial god rays: bright sky/sun pixels smeared toward the sun; tree silhouettes occlude naturally
  // (off = 0 once ShaftsPass is in the chain: it draws the stylized shafts instead)
  vec2 dlt = (vUv - uSunUV) / float(${samples}) * 0.9;
  vec2 uv = vUv; float w = 1.0, acc = 0.0;
  if (uLegacyShafts > 0.0 && uSunOn > 0.0) for (int i = 0; i < ${samples}; i++) {   // perf audit: no 40 full-res taps when the sun term is off
    uv -= dlt;
    vec3 s = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
    acc += smoothstep(0.22, 0.75, dot(s, vec3(0.3, 0.55, 0.15))) * w;
    w *= 0.965;
  }
  acc /= float(${samples});
  vec2 dd = (vUv - uSunUV) * vec2(uAspect, 1.0);
  float sd = length(dd);
  c += uP_shaftColor * acc * uLegacyShafts * uP_shaftStrength * 1.3 * uSunOn * (1.0 - smoothstep(0.15, 1.25, sd));
  // soft atmospheric sun halo (Firewatch-style glow wrapping the silhouettes)
  c += uP_shaftColor * uP_shaftStrength * uSunOn * (0.3 * exp(-sd * 6.0) + 0.03 * exp(-sd * 2.0));
  // lift / gamma / gain
  c = c * uP_gradeGain + uP_gradeLift * (1.0 - c);
  c = pow(max(c, 0.0), vec3(1.0 / max(uP_gamma, 0.01)));
  // saturation, then split-tone (cool shadows, warm highlights)
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uP_saturation);
  c = mix(c, c * uP_gradeShadow * 3.0, (1.0 - smoothstep(0.0, 0.25, l)) * uP_gradeAmount);
  c = mix(c, c * uP_gradeHighlight * 1.1, smoothstep(0.3, 0.9, l) * uP_gradeAmount);
  vec2 q = vUv - 0.5; c *= 1.0 - uP_vignette * smoothstep(0.25, 0.8, dot(q, q) * 2.0);
  float gn = fract(sin(dot(floor(gl_FragCoord.xy) + fract(uTime * 7.13) * 97.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  c += gn * uP_grain * (1.0 - 0.5 * clamp(dot(c, vec3(0.3, 0.55, 0.15)), 0.0, 1.0));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  return new ShaderPass(mat);   // ShaderMaterial in -> uniforms shared by reference
}

// ---- stylized screen-space sun shafts (Firewatch hard-edged beams), inserted before the grade pass ----
// 1. half-res occlusion mask: the sky dome drawn with its own shader (sun bright, clouds darker), then the whole
//    scene over it in flat black from the far camera (layer FAR) and the near camera, as in app.js's drawScene.
// 2. radial blur of that mask toward the sun (+ a sun disk that ignores occlusion, so rays still leak over a ridge).
// 3. full-res composite: narrow smoothstep (hard edges) × angular banding (separate beams), pow(1-d,2) length cap,
//    warm additive with the gaps darkened, plus a vertical glint band on bright water under the sun.
// Per frame the owner sets .camera and uniforms uSunUV / uSunOn / uAspect / uTime (firewatchAtmosphere.js).
export const SHAFTS_DEFAULTS = {
  samples: 56, decay: 0.96, density: 0.9, weight: 0.35, exposure: 0.6,
  edge: [0.35, 0.45], bandEdge: [0.35, 0.45], bandFreq: 18, length: 1.15, gapDark: 0.3, strength: 0.5, glint: 0.6,
};
const FS_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
export class ShaftsPass extends Pass {
  constructor({ scene, sky, PU, PALETTE_GLSL, farLayer = 1, farNear = 280, farFar = 90000, ...o } = {}) {
    super();
    const S = this.params = { ...SHAFTS_DEFAULTS, ...o };
    this.scene = scene; this.sky = sky; this.camera = null;
    this.farCam = new THREE.PerspectiveCamera(50, 1, farNear, farFar); this.farCam.layers.set(farLayer);
    const rt = () => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.maskRT = rt(); this.raysRT = rt(); this.raysRT.depthBuffer = false;
    this.black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, side: THREE.DoubleSide });
    this._cc = new THREE.Color();
    this.uniforms = {
      uSunUV: { value: new THREE.Vector2(0.5, 0.5) }, uSunOn: { value: 1 }, uAspect: { value: 1 }, uTime: { value: 0 },
      uDecay: { value: S.decay }, uDensity: { value: S.density }, uWeight: { value: S.weight }, uExposure: { value: S.exposure },
      uEdge: { value: new THREE.Vector2(...S.edge) }, uBandEdge: { value: new THREE.Vector2(...S.bandEdge) }, uBandFreq: { value: S.bandFreq },
      uLength: { value: S.length }, uGapDark: { value: S.gapDark }, uStrength: { value: S.strength }, uGlint: { value: S.glint },
    };
    const U = this.uniforms;
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ tMask: { value: this.maskRT.texture } }, U), vertexShader: FS_VS, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */`
uniform sampler2D tMask; uniform vec2 uSunUV; uniform float uAspect, uDecay, uDensity, uWeight, uExposure; varying vec2 vUv;
float occ(vec2 uv){
  float l = dot(texture2D(tMask, clamp(uv, 0.001, 0.999)).rgb, vec3(0.3, 0.55, 0.15));
  float d = length((uv - uSunUV) * vec2(uAspect, 1.0));
  return max(smoothstep(0.22, 0.75, l), 0.8 * (1.0 - smoothstep(0.012, 0.03, d)));   // sky / clouds + sun disk
}
void main(){
  vec2 dlt = (vUv - uSunUV) * uDensity / float(${S.samples});
  vec2 uv = vUv; float il = 1.0, acc = 0.0, tot = 0.0;
  for (int i = 0; i < ${S.samples}; i++) { uv -= dlt; acc += occ(uv) * il; tot += il; il *= uDecay; }
  gl_FragColor = vec4(acc / tot * uWeight * uExposure * 3.0, 0.0, 0.0, 1.0);   // 0..~0.63 at the defaults
}` });
    this.compMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ tDiffuse: { value: null }, tRays: { value: this.raysRT.texture }, tMask: { value: this.maskRT.texture } }, U, PU),
      vertexShader: FS_VS, depthTest: false, depthWrite: false,
      fragmentShader: PALETTE_GLSL + /* glsl */`
uniform sampler2D tDiffuse, tRays, tMask; uniform vec2 uSunUV, uEdge, uBandEdge;
uniform float uSunOn, uAspect, uTime, uBandFreq, uLength, uGapDark, uStrength, uGlint; varying vec2 vUv;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
void main(){
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float k = uSunOn * uP_shaftStrength * uStrength;
  if (k <= 0.0) { gl_FragColor = vec4(c, 1.0); return; }
  vec2 dd = (vUv - uSunUV) * vec2(uAspect, 1.0);
  float dist = length(dd);
  vec2 dir = dd / max(dist, 1e-4);
  float band = smoothstep(uBandEdge.x, uBandEdge.y, 0.5 + 0.5 * (2.0 * vn(dir * uBandFreq + uTime * 0.02) - 1.0));   // seamless around the sun
  float rays = smoothstep(uEdge.x, uEdge.y, texture2D(tRays, vUv).r);
  float len = pow(max(1.0 - dist / uLength, 0.0), 2.0);
  float sky = smoothstep(0.05, 0.2, dot(texture2D(tMask, vUv).rgb, vec3(0.3, 0.55, 0.15)));
  float field = rays * len * (1.0 - sky) * smoothstep(0.0, 0.08, dist);   // only over silhouettes; no pinwheel at the sun
  c *= 1.0 - uGapDark * field * (1.0 - band) * k;                       // darker air between beams
  c += uP_shaftColor * field * band * k * 0.55;                         // warm hard-edged beams
  // water: vertical glint band under the sun on bright, non-sky pixels
  float gx = (vUv.x - uSunUV.x) * uAspect;
  float under = (1.0 - smoothstep(-0.01, 0.0, vUv.y - uSunUV.y)) * exp(-gx * gx * 160.0);
  float hi = smoothstep(0.35, 1.2, dot(c, vec3(0.2126, 0.7152, 0.0722)));
  c += uP_shaftColor * under * hi * (1.0 - sky) * (0.4 + 0.6 * band) * uGlint * k;
  gl_FragColor = vec4(c, 1.0);
}` });
    this.quad = new FullScreenQuad(this.blurMat);
  }
  setSize(w, h) { const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1); this.maskRT.setSize(hw, hh); this.raysRT.setSize(hw, hh); }
  drawMask(renderer) {
    const sc = this.scene, cam = this.camera, fc = this.farCam, sm = renderer.shadowMap;
    fc.position.copy(cam.position); fc.quaternion.copy(cam.quaternion);
    if (fc.fov !== cam.fov || fc.aspect !== cam.aspect) { fc.fov = cam.fov; fc.aspect = cam.aspect; fc.updateProjectionMatrix(); }
    fc.updateMatrixWorld();
    renderer.getClearColor(this._cc); const ca = renderer.getClearAlpha();
    const bg = sc.background, ov = sc.overrideMaterial, au = sm.autoUpdate, nu = sm.needsUpdate, skyOn = this.sky ? this.sky.visible : false;
    sm.autoUpdate = false; sm.needsUpdate = false;
    renderer.setRenderTarget(this.maskRT); renderer.setClearColor(0x000000, 1); renderer.clear(true, true, true);
    try {
      if (this.sky && skyOn) renderer.render(this.sky, fc);   // sky + clouds with their own shader (depthWrite off)
      sc.background = null; sc.overrideMaterial = this.black; if (this.sky) this.sky.visible = false;
      renderer.render(sc, fc); renderer.clearDepth(); renderer.render(sc, cam);
    } finally {
      sc.background = bg; sc.overrideMaterial = ov; if (this.sky) this.sky.visible = skyOn;
      sm.autoUpdate = au; sm.needsUpdate = nu; renderer.setClearColor(this._cc, ca);
    }
  }
  render(renderer, writeBuffer, readBuffer) {
    if (!this.camera || !this.scene || this.uniforms.uSunOn.value <= 0) {   // sun off screen: plain copy
      this.compMat.uniforms.tDiffuse.value = readBuffer.texture; this.uniforms.uSunOn.value = 0;
    } else {
      this.drawMask(renderer);
      this.quad.material = this.blurMat; renderer.setRenderTarget(this.raysRT); this.quad.render(renderer);
      this.compMat.uniforms.tDiffuse.value = readBuffer.texture;
    }
    this.quad.material = this.compMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear && !this.renderToScreen) renderer.clear();
    this.quad.render(renderer);
  }
  dispose() { this.maskRT.dispose(); this.raysRT.dispose(); this.black.dispose(); this.blurMat.dispose(); this.compMat.dispose(); this.quad.dispose(); }
}

// optional per-preset .cube LUT (LUTPass, intensity = palette lutAmount); resolves null on any failure
export async function loadLUTPass(url) {
  try {
    const [{ LUTCubeLoader }, { LUTPass }] = await Promise.all([import('three/addons/loaders/LUTCubeLoader.js'), import('three/addons/postprocessing/LUTPass.js')]);
    const r = await new LUTCubeLoader().loadAsync(url);
    return new LUTPass({ lut: r.texture3D, intensity: 1 });
  } catch (e) { console.warn('post: LUT unavailable', url, e); return null; }
}

// ---- stylized visual mode (fantasy maps): the "art filter", inserted before OutputPass by src/maps/fantasy/stylized.js ----
// Works on the linear, display-referred composer buffer: split-toning (shadows toward the map's shadow hue, highlights
// toward its key-light tint), a soft saturation ceiling so no stray pixel breaks the palette, an optional faint Sobel
// edge on the depth pre-pass (tinted with the shadow hue, never black, foreground / mid-ground only), ~2–3 % animated
// monochrome grain, and triangular dither in display space against banding in the sky and fog gradients.
export function createArtPass() {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: null },
      uDepthP: { value: new THREE.Vector4(0, 0.3, 3000, 0) },   // x depth on, y near, z far
      uTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
      uShadow: { value: new THREE.Color(0x1c1438) }, uKey: { value: new THREE.Color(0xfff0dc) },
      uSplit: { value: new THREE.Vector4(0.35, 0.2, 0.85, 0) },   // x shadow push, y highlight push, z saturation ceiling
      uGrain: { value: new THREE.Vector2(0.025, 0) },              // amount, frame seed
      uEdge: { value: new THREE.Vector2(0.12, 1) },                // opacity, on
    },
    vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
uniform sampler2D tDiffuse; uniform sampler2D tDepth; uniform vec4 uDepthP; uniform vec2 uTexel;
uniform vec3 uShadow; uniform vec3 uKey; uniform vec4 uSplit; uniform vec2 uGrain; uniform vec2 uEdge;
varying vec2 vUv;
const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float linZ(vec2 uv){ float d = texture2D(tDepth, clamp(uv, vec2(0.0), vec2(1.0))).x;
  return -(uDepthP.y * uDepthP.z) / ((uDepthP.z - uDepthP.y) * d - uDepthP.z); }
void main(){
  vec4 src = texture2D(tDiffuse, vUv); vec3 c = max(src.rgb, 0.0);
  float l = dot(c, LW);
  vec3 tS = uShadow / max(dot(uShadow, LW), 1e-3), tK = uKey / max(dot(uKey, LW), 1e-3);
  c = mix(c, c * tS, uSplit.x * (1.0 - smoothstep(0.0, 0.45, l)));
  c = mix(c, c * tK, uSplit.y * smoothstep(0.45, 1.0, l));
  { float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), sat = (mx - mn) / max(mx, 1e-4);
    if (sat > uSplit.z) c = mix(vec3(dot(c, LW)), c, mix(1.0, uSplit.z / sat, 0.7)); }
  if (uEdge.y > 0.5 && uEdge.x > 0.0 && uDepthP.x > 0.5) {
    vec2 e = uTexel;
    float tl = linZ(vUv + vec2(-e.x, e.y)), t = linZ(vUv + vec2(0.0, e.y)), tr = linZ(vUv + e);
    float ml = linZ(vUv - vec2(e.x, 0.0)), m = linZ(vUv), mr = linZ(vUv + vec2(e.x, 0.0));
    float bl = linZ(vUv - e), b = linZ(vUv - vec2(0.0, e.y)), br = linZ(vUv + vec2(e.x, -e.y));
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl), gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
    float edge = smoothstep(0.05, 0.16, length(vec2(gx, gy)) / max(m, 1.0)) * (1.0 - smoothstep(500.0, 2200.0, m));
    c = mix(c, c * 0.35 + uShadow * 0.8, edge * uEdge.x);
  }
  float n = h12(gl_FragCoord.xy + uGrain.y * 61.7) + h12(gl_FragCoord.xy * 1.37 + uGrain.y * 17.3) - 1.0;   // triangular, -1..1
  c *= 1.0 + n * uGrain.x * (1.0 - 0.5 * clamp(l, 0.0, 1.0));
  vec3 s = pow(c, vec3(1.0 / 2.2)) + n / 255.0;
  gl_FragColor = vec4(pow(max(s, 0.0), vec3(2.2)), src.a);
}`,
  });
  pass.name = 'StylizedArtPass';
  return pass;
}
