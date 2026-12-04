// godrays.js — Native Three.js r160 port of three-good-godrays (n8python / Anderson Mancini):
// Three fullscreen shader passes working together:
//   1. GODRAYS_VS / GODRAYS_FS  — Raymarches the directional shadow frustum using slab intersection,
//      interleaved gradient noise jitter, Beer-Lambert accumulation, Mie phase, and y=0 water clamping.
//   2. BILATERAL_FS               — Edge-preserving 7x7 Gaussian bilateral blur keeping linear depth in .a.
//   3. COMPOSITOR_VS / COMPOSITOR_FS — Joint bilateral depth-aware upsampling (4x4 16-tap JBU) into
//      the full-resolution scene buffer before Bloom + DisplayOutputPass.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CLOUD_U, CLOUD_MAX } from './clouds.js';

const GODRAYS_VS = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldRay;

uniform mat4 cameraProjectionMatrixInv;
uniform mat4 cameraMatrixWorld;

void main() {
  vec2 ndcXY = position.xy;
  vUv = ndcXY * 0.5 + 0.5;

  vec3 viewRay = vec3(
    cameraProjectionMatrixInv[0][0] * ndcXY.x + cameraProjectionMatrixInv[3][0],
    cameraProjectionMatrixInv[1][1] * ndcXY.y + cameraProjectionMatrixInv[3][1],
    cameraProjectionMatrixInv[3][2]
  );
  vWorldRay = mat3(cameraMatrixWorld) * viewRay;

  gl_Position = vec4(ndcXY, 1.0, 1.0);
}
`;

const GODRAYS_FS = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldRay;

uniform sampler2D sceneDepth;
uniform vec3 lightPos;
uniform vec3 cameraPos;
uniform vec2 resolution;
uniform mat4 cameraProjectionMatrixInv;
uniform mat4 cameraMatrixWorld;
uniform sampler2D shadowMap;
uniform float texelSizeY;
uniform float lightCameraNear;
uniform float lightCameraFar;
uniform float near;
uniform float far;
uniform float density;
uniform float maxDensity;
uniform float distanceAttenuation;
uniform vec3 fNormals[6];
uniform float fConstants[6];
uniform float raymarchSteps;
uniform float raymarchStepSize;
uniform float minSteps;
uniform float maxSteps;
uniform float shadowTexelWorldSize;
uniform mat4 premultipliedLightCameraMatrix;

// Lake-scene optical shaping
uniform vec3 uSunDir;
uniform float uPhasePower;
uniform float uPhaseFloor;
uniform float uHeightFalloff;
uniform vec4 uCloudC[CLOUD_MAX];
uniform vec3 uCloudR[CLOUD_MAX];
uniform int uCloudN;

// 1 = sun reaches p; 0 = a cloud ellipsoid sits on the ray from p toward the sun (clouds.js)
float cloudLit(vec3 p) {
  vec3 L = normalize(uSunDir);
  float o = 0.0;
  for (int i = 0; i < CLOUD_MAX; i++) {
    if (i >= uCloudN) break;
    vec4 c = uCloudC[i];
    vec3 r = uCloudR[i];
    if (p.y > c.y + r.y) continue;
    vec3 oc = (p - c.xyz) / r;
    vec3 d = L / r;
    float t = max(-dot(oc, d) / dot(d, d), 0.0);
    o = max(o, (1.0 - smoothstep(0.6, 1.0, length(oc + d * t))) * c.w);
  }
  return 1.0 - o;
}

#include <packing>

float linearize_depth(float depth, float zNear, float zFar) {
  return zNear * zFar / (zFar + depth * (zNear - zFar));
}

vec3 WorldPosFromDepth(float depth) {
  float ndcZ = depth * 2.0 - 1.0;
  float invW = 1.0 / (cameraProjectionMatrixInv[2][3] * ndcZ + cameraProjectionMatrixInv[3][3]);
  return vWorldRay * invW + cameraMatrixWorld[3].xyz;
}

vec3 projectToShadowMap(vec3 worldPos) {
  vec4 lightSpacePos = premultipliedLightCameraMatrix * vec4(worldPos, 1.0);
  lightSpacePos /= lightSpacePos.w;
  return lightSpacePos.xyz * 0.5 + 0.5;
}

vec3 inShadow(vec3 worldPos) {
  vec3 shadowMapUV = projectToShadowMap(worldPos);
  if (shadowMapUV.x < 0.0 || shadowMapUV.x > 1.0 || shadowMapUV.y < 0.0 || shadowMapUV.y > 1.0 || shadowMapUV.z < 0.0 || shadowMapUV.z > 1.0) {
    return vec3(1.0, 0.0, 0.0);
  }
  vec4 packedDepth = texture2D(shadowMap, shadowMapUV.xy);
  float depth = unpackRGBAToDepth(packedDepth);
  depth = lightCameraNear + (lightCameraFar - lightCameraNear) * depth;
  float lightDist = lightCameraNear + (lightCameraFar - lightCameraNear) * shadowMapUV.z;
  float edgeD = min(min(shadowMapUV.x, 1.0 - shadowMapUV.x), min(shadowMapUV.y, 1.0 - shadowMapUV.y));
  float edgeFade = smoothstep(0.0, 0.06, edgeD);
  // Subtle bias avoids self-shadow noise inside thin canopies while keeping crisp tree trunks/branches
  return vec3(float((lightDist - 0.15) > depth), lightDist, edgeFade);
}

float sdPlane(vec3 p, vec3 n, float h) {
  return dot(p, n) + h;
}

void main() {
  float depth = texture2D(sceneDepth, vUv).x;
  float linearDepth = linearize_depth(depth, near, far);

  vec3 worldPos = WorldPosFromDepth(depth);
  vec3 direction = normalize(worldPos - cameraPos);
  float distToTarget = distance(worldPos, cameraPos);

  float tEntry = 0.0;
  float tExit = distToTarget;
  // Lake water has depthWrite = false; terminate rays cleanly at the water surface (y = 0)
  if (cameraPos.y > 0.0 && direction.y < -1e-4) {
    float tWater = -cameraPos.y / direction.y;
    if (tWater > 0.0) tExit = min(tExit, tWater);
  }

  bool missed = false;
  for (int i = 0; i < 6; i++) {
    float denom = dot(fNormals[i], direction);
    float dist = sdPlane(cameraPos, fNormals[i], fConstants[i]);
    if (abs(denom) < 1e-6) {
      if (dist > 0.0) {
        missed = true;
        break;
      }
    } else {
      float t = -dist / denom;
      if (denom < 0.0) tEntry = max(tEntry, t);
      else tExit = min(tExit, t);
    }
  }

  if (missed || tEntry >= tExit) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, linearDepth);
    return;
  }

  // Keep immediate foreground air (0..14 m around the boat) crystal-clear so hull/water stay crisp
  tEntry = max(tEntry, 14.0);
  if (tEntry >= tExit) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, linearDepth);
    return;
  }

  float startOffset = tEntry > 0.0 ? 0.001 : 0.0;
  vec3 startPos = cameraPos + (tEntry + startOffset) * direction;
  vec3 endPos = cameraPos + tExit * direction;
  float rayLength = distance(startPos, endPos);
  float densityFactor = rayLength * density;

  // Directional Mie-style forward-scattering phase (clamp base >= 1e-4 so GLSL pow() never emits NaN)
  float cosSun = max(dot(direction, normalize(uSunDir)), 1e-4);
  float phase = mix(uPhaseFloor, 1.0, pow(cosSun, uPhasePower));

  float baseSteps;
  if (raymarchStepSize > 0.0) {
    float effectiveStepSize = max(raymarchStepSize, shadowTexelWorldSize * 0.5);
    baseSteps = clamp(rayLength / effectiveStepSize, minSteps, maxSteps);
  } else {
    baseSteps = raymarchSteps;
  }

  float noise = fract(52.9829189 * fract(0.06711056 * gl_FragCoord.x + 0.00583715 * gl_FragCoord.y));
  float samplesFloat = max(1.0, floor(baseSteps + ((baseSteps / 8.0) + 2.0) * noise + 0.5));
  int samples = int(clamp(samplesFloat, 1.0, 128.0));
  float earlyOutThreshold = -log(max(1.0 - maxDensity, 1e-4)) * samplesFloat;
  float invHF = 1.0 / max(uHeightFalloff, 1.0);
  float illum = 0.0;
  int stepsTaken = samples;

  for (int i = 0; i < 128; i++) {
    if (i >= samples) break;
    vec3 samplePos = mix(startPos, endPos, (float(i) + noise) / samplesFloat);
    vec3 shadowInfo = inShadow(samplePos);
    float shadowAmount = (1.0 - shadowInfo.x) * shadowInfo.z * cloudLit(samplePos);
    float hWeight = exp(-max(samplePos.y, 0.0) * invHF);
    float attenBase = clamp(1.0 - shadowInfo.y / max(lightCameraFar, 1.0), 1e-4, 1.0);
    float atten = pow(attenBase, distanceAttenuation);
    illum += shadowAmount * hWeight * phase * densityFactor * atten;
    if (illum > earlyOutThreshold) {
      stepsTaken = i + 1;
      break;
    }
  }
  illum = max(illum / samplesFloat, 0.0);

  #if defined(DEBUG_STEPS)
  float t = clamp(float(stepsTaken) / 150.0, 0.0, 1.0);
  gl_FragColor = vec4(0.0, t, 0.0, linearDepth);
  #else
  gl_FragColor = vec4(vec3(clamp(1.0 - exp(-illum), 0.0, maxDensity)), linearDepth);
  #endif
}
`;

const COMPOSITOR_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BILATERAL_FS = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 resolution;
uniform float bSigma;
varying vec2 vUv;

#define KSIZE 3
#define MSIZE 7
const float kernel[MSIZE] = float[MSIZE](0.0, 0.3910404587, 0.3969502784, 0.39894, 0.3969502784, 0.3910404587, 0.0);

float normpdf(in float x, in float sigma) {
  return 0.39894 * exp(-0.5 * x * x / (sigma * sigma)) / sigma;
}

void main() {
  ivec2 maxCoord = max(ivec2(resolution) - 1, ivec2(0));
  ivec2 fragCoord = clamp(ivec2(vUv * resolution), ivec2(0), maxCoord);
  vec4 centerSample = texelFetch(tInput, fragCoord, 0);

  #if defined(DEBUG_STEPS)
  gl_FragColor = centerSample;
  #else
  float c = centerSample.r;
  float finalValue = 0.0;
  float bZ = 1.0 / normpdf(0.0, bSigma);
  float totalFactor = 0.0;
  for (int i = -KSIZE; i <= KSIZE; ++i) {
    for (int j = -KSIZE; j <= KSIZE; ++j) {
      ivec2 sc = clamp(fragCoord + ivec2(i, j), ivec2(0), maxCoord);
      float cc = texelFetch(tInput, sc, 0).r;
      float factor = normpdf(cc - c, bSigma) * bZ * kernel[KSIZE + j] * kernel[KSIZE + i];
      totalFactor += factor;
      finalValue += factor * cc;
    }
  }
  gl_FragColor = vec4(vec3(totalFactor > 0.0 ? finalValue / totalFactor : c), centerSample.a);
  #endif
}
`;

const COMPOSITOR_FS = /* glsl */ `
#include <common>
uniform sampler2D godrays;
uniform sampler2D sceneDiffuse;
uniform sampler2D sceneDepth;
uniform vec2 resolution;
uniform vec2 godraysResolution;
uniform float near;
uniform float far;
uniform vec3 color;
uniform float addGain;
uniform float uSunElevation;
uniform float uHorizonUvY;
uniform vec2 uSunScreenPos;
varying vec2 vUv;

#define DITHERING
#include <dithering_pars_fragment>

float linearize_depth(float depth, float zNear, float zFar) {
  return zNear * zFar / (zFar + depth * (zNear - zFar));
}

void main() {
  float rawDepth = texture2D(sceneDepth, vUv).x;
  float correctDepth = linearize_depth(rawDepth, near, far);

  vec2 texelSize = 1.0 / max(godraysResolution, vec2(1.0));
  vec2 texelPos = vUv * godraysResolution - 0.5;
  vec2 base = floor(texelPos);
  vec2 f = texelPos - base;

  float totalWeight = 0.0;
  float totalIllum = 0.0;

  #if defined(DEBUG_STEPS)
  vec3 totalColor = vec3(0.0);
  #endif

  for (int y = -JBU_EXTENT; y <= 1 + JBU_EXTENT; y++) {
    for (int x = -JBU_EXTENT; x <= 1 + JBU_EXTENT; x++) {
      vec2 sampleUv = clamp((base + vec2(float(x), float(y)) + 0.5) * texelSize, vec2(0.001), vec2(0.999));
      vec4 data = texture2D(godrays, sampleUv);
      float sampleDepth = data.a;
      vec2 d = vec2(float(x), float(y)) - f;
      float spatialW = exp(-dot(d, d) / (2.0 * JBU_SPATIAL_SIGMA * JBU_SPATIAL_SIGMA));
      float depthDiff = (sampleDepth - correctDepth) / max(correctDepth, 0.001);
      float depthW = exp(-0.5 * depthDiff * depthDiff / (JBU_DEPTH_SIGMA * JBU_DEPTH_SIGMA));
      float w = spatialW * depthW;
      totalWeight += w;
      totalIllum += data.r * w;
      #if defined(DEBUG_STEPS)
      totalColor += data.rgb * w;
      #endif
    }
  }

  float bestChoice = clamp(totalWeight > 0.0 ? totalIllum / totalWeight : 0.0, 0.0, 1.0);

  // Clip rays below the horizon (water surface bleed)
  float horizonMask = smoothstep(uHorizonUvY - 0.005, uHorizonUvY + 0.03, vUv.y);
  // Radial falloff from sun — kills straight spokes to screen edges
  vec2 toSun = (vUv - uSunScreenPos) * vec2(resolution.x / resolution.y, 1.0);
  float radialFalloff = pow(clamp(1.0 - length(toSun), 0.0, 1.0), 2.5);
  bestChoice *= horizonMask * radialFalloff;

  vec4 diffuse = texture2D(sceneDiffuse, vUv);

  #if defined(DEBUG_STEPS)
  gl_FragColor = vec4(totalWeight > 0.0 ? totalColor / totalWeight : vec3(0.0), diffuse.a);
  #else
  float sunsetBoost = 1.0 + 1.6 * smoothstep(0.28, 0.0, uSunElevation);
  vec3 scattered = mix(max(diffuse.rgb, vec3(0.0)), color, bestChoice * 0.55) + color * (bestChoice * addGain * sunsetBoost);
  gl_FragColor = vec4(scattered, diffuse.a);
  #endif

  #include <dithering_fragment>
}
`;

const SCRATCH_MAT4 = new THREE.Matrix4();
const SCRATCH_FRUSTUM = new THREE.Frustum();
const SCRATCH_VEC = new THREE.Vector3();
const SCRATCH_FWD = new THREE.Vector3();
const SCRATCH_POS = new THREE.Vector3();

export class GodraysPass extends Pass {
  constructor(opts = {}) {
    super();
    this.needsSwap = true;
    this.light = opts.light || null;
    this.camera = opts.camera || null;
    this.onDepthBlitFail = typeof opts.onDepthBlitFail === 'function' ? opts.onDepthBlitFail : null;

    this.params = {
      density: opts.density ?? 0.015,
      maxDensity: opts.maxDensity ?? 0.42,
      distanceAttenuation: opts.distanceAttenuation ?? 0.50,
      addGain: opts.addGain ?? 0.22,
      phasePower: opts.phasePower ?? 2.4,
      phaseFloor: opts.phaseFloor ?? 0.22,
      heightFalloff: opts.heightFalloff ?? 54,
      color: new THREE.Color(opts.color ?? 0xfff0be),
      resolutionScale: opts.resolutionScale ?? 0.5,
      stepSize: opts.stepSize ?? 1.8,
      minSteps: opts.minSteps ?? 24,
      maxSteps: opts.maxSteps ?? 64,
      blurVariance: opts.blurVariance ?? 0.08,
      debugSteps: !!opts.debugSteps,
    };

    const rtOpts = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.godraysRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.blurRT = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.depthCopyRT = null;
    this.blitChecked = false;
    this.blitFailed = false;
    this.lastWidth = 1;
    this.lastHeight = 1;

    this.illumMat = new THREE.ShaderMaterial({
      name: 'GodraysIllumMaterial',
      uniforms: {
        density: { value: this.params.density },
        maxDensity: { value: this.params.maxDensity },
        distanceAttenuation: { value: this.params.distanceAttenuation },
        sceneDepth: { value: null },
        lightPos: { value: new THREE.Vector3() },
        cameraPos: { value: new THREE.Vector3() },
        resolution: { value: new THREE.Vector2(1, 1) },
        premultipliedLightCameraMatrix: { value: new THREE.Matrix4() },
        cameraProjectionMatrixInv: { value: new THREE.Matrix4() },
        cameraMatrixWorld: { value: new THREE.Matrix4() },
        shadowMap: { value: null },
        texelSizeY: { value: 1 / 4096 },
        lightCameraNear: { value: 50 },
        lightCameraFar: { value: 1000 },
        near: { value: 0.05 },
        far: { value: 320 },
        fNormals: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
        fConstants: { value: [0, 0, 0, 0, 0, 0] },
        raymarchSteps: { value: 48 },
        raymarchStepSize: { value: this.params.stepSize },
        minSteps: { value: this.params.minSteps },
        maxSteps: { value: this.params.maxSteps },
        shadowTexelWorldSize: { value: 0.2 },
        uSunDir: { value: new THREE.Vector3(0.5, 0.3, -0.7).normalize() },
        uPhasePower: { value: this.params.phasePower },
        uPhaseFloor: { value: this.params.phaseFloor },
        uHeightFalloff: { value: this.params.heightFalloff },
        ...CLOUD_U,
      },
      defines: Object.assign({ CLOUD_MAX }, this.params.debugSteps ? { DEBUG_STEPS: '' } : {}),
      depthWrite: false,
      depthTest: false,
      vertexShader: GODRAYS_VS,
      fragmentShader: GODRAYS_FS,
    });

    this.bilateralMat = new THREE.ShaderMaterial({
      name: 'GodraysBilateralMaterial',
      uniforms: {
        tInput: { value: this.godraysRT.texture },
        resolution: { value: new THREE.Vector2(1, 1) },
        bSigma: { value: this.params.blurVariance },
      },
      defines: this.params.debugSteps ? { DEBUG_STEPS: '' } : {},
      depthWrite: false,
      depthTest: false,
      vertexShader: COMPOSITOR_VS,
      fragmentShader: BILATERAL_FS,
    });

    this.compositorMat = new THREE.ShaderMaterial({
      name: 'GodraysCompositorMaterial',
      uniforms: {
        godrays: { value: this.blurRT.texture },
        sceneDiffuse: { value: null },
        sceneDepth: { value: null },
        near: { value: 0.05 },
        far: { value: 320 },
        color: { value: this.params.color.clone() },
        addGain: { value: this.params.addGain },
        uSunElevation: { value: 0.3 },
        uHorizonUvY: { value: 0.5 },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.6) },
        resolution: { value: new THREE.Vector2(1, 1) },
        godraysResolution: { value: new THREE.Vector2(1, 1) },
      },
      defines: {
        JBU_EXTENT: '1',
        JBU_SPATIAL_SIGMA: '1.0',
        JBU_DEPTH_SIGMA: '0.02',
        ...(this.params.debugSteps ? { DEBUG_STEPS: '' } : {}),
      },
      depthWrite: false,
      depthTest: false,
      vertexShader: COMPOSITOR_VS,
      fragmentShader: COMPOSITOR_FS,
    });

    this.fsQuad = new FullScreenQuad(this.illumMat);
  }

  setLight(light, camera) {
    if (light) this.light = light;
    if (camera) this.camera = camera;
  }

  setSunDir(sunDir) {
    if (sunDir && sunDir.isVector3 && sunDir.lengthSq() > 1e-8) {
      const n = SCRATCH_VEC.copy(sunDir).normalize();
      this.illumMat.uniforms.uSunDir.value.copy(n);
      this.compositorMat.uniforms.uSunElevation.value = Math.max(0, n.y);
    }
  }

  updateTint(color, addGain) {
    if (color != null) this.compositorMat.uniforms.color.value.copy(color);
    if (Number.isFinite(addGain)) this.compositorMat.uniforms.addGain.value = addGain;
  }

  setParams(partial = {}) {
    const P = this.params;
    if (partial.color != null) P.color.set(partial.color);
    for (const k of ['density', 'maxDensity', 'distanceAttenuation', 'addGain', 'phasePower', 'phaseFloor', 'heightFalloff', 'resolutionScale', 'stepSize', 'minSteps', 'maxSteps', 'blurVariance']) {
      if (Number.isFinite(partial[k])) P[k] = partial[k];
    }
    if (partial.debugSteps !== undefined) P.debugSteps = !!partial.debugSteps;

    const iu = this.illumMat.uniforms;
    iu.density.value = P.density;
    iu.maxDensity.value = P.maxDensity;
    iu.distanceAttenuation.value = P.distanceAttenuation;
    iu.raymarchStepSize.value = P.stepSize;
    iu.minSteps.value = P.minSteps;
    iu.maxSteps.value = P.maxSteps;
    iu.uPhasePower.value = P.phasePower;
    iu.uPhaseFloor.value = P.phaseFloor;
    iu.uHeightFalloff.value = P.heightFalloff;

    this.bilateralMat.uniforms.bSigma.value = P.blurVariance;

    const cu = this.compositorMat.uniforms;
    cu.color.value.copy(P.color);
    cu.addGain.value = P.addGain;

    for (const mat of [this.illumMat, this.bilateralMat, this.compositorMat]) {
      const has = mat.defines.DEBUG_STEPS !== undefined;
      if (P.debugSteps !== has) {
        if (P.debugSteps) mat.defines.DEBUG_STEPS = '';
        else delete mat.defines.DEBUG_STEPS;
        mat.needsUpdate = true;
      }
    }
  }

  ensureDepthCopyTarget(w, h) {
    if (this.depthCopyRT && this.depthCopyRT.width === w && this.depthCopyRT.height === h) return this.depthCopyRT;
    if (this.depthCopyRT) {
      this.depthCopyRT.depthTexture?.dispose();
      this.depthCopyRT.dispose();
    }
    const dtex = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    dtex.format = THREE.DepthFormat;
    dtex.minFilter = THREE.NearestFilter;
    dtex.magFilter = THREE.NearestFilter;
    this.depthCopyRT = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: dtex,
    });
    return this.depthCopyRT;
  }

  resolveDepthTexture(renderer, readBuffer) {
    if (readBuffer.depthTexture) return readBuffer.depthTexture;
    const gl = renderer.getContext();
    const w = readBuffer.width;
    const h = readBuffer.height;
    const copyRT = this.ensureDepthCopyTarget(w, h);

    const srcProps = renderer.properties.get(readBuffer);
    const srcFB = srcProps.__webglMultisampledFramebuffer || srcProps.__webglFramebuffer;
    let dstProps = renderer.properties.get(copyRT);
    let dstFB = dstProps?.__webglFramebuffer;

    if (!dstFB) {
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(copyRT);
      renderer.clear();
      renderer.setRenderTarget(prev);
      dstProps = renderer.properties.get(copyRT);
      dstFB = dstProps?.__webglFramebuffer;
    }
    if (!srcFB || !dstFB) return null;

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcFB);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstFB);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);

    if (!this.blitChecked) {
      this.blitChecked = true;
      const err = gl.getError();
      if (err !== gl.NO_ERROR) {
        this.blitFailed = true;
        while (gl.getError() !== gl.NO_ERROR) { /* drain GL errors */ }
        if (this.onDepthBlitFail) this.onDepthBlitFail();
        return null;
      }
    }
    return copyRT.depthTexture;
  }

  updateMatrices() {
    const light = this.light;
    const cam = this.camera;
    const shadow = light.shadow;
    const shadowCam = shadow.camera;
    const iu = this.illumMat.uniforms;
    const cu = this.compositorMat.uniforms;

    light.getWorldPosition(iu.lightPos.value);
    shadowCam.updateMatrixWorld();
    shadowCam.matrixWorldInverse.copy(shadowCam.matrixWorld).invert();
    SCRATCH_MAT4.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);
    iu.premultipliedLightCameraMatrix.value.copy(SCRATCH_MAT4);
    SCRATCH_FRUSTUM.setFromProjectionMatrix(SCRATCH_MAT4);

    // Clamp frustum far plane to distanceAttenuation cutoff so rays don't march empty space
    const lFar = shadowCam.far;
    const atten = iu.distanceAttenuation.value;
    const effectiveFar = atten <= 0 ? lFar : Math.min(lFar, lFar * (1.0 - Math.pow(0.005, 1.0 / atten)));
    if (effectiveFar < lFar) {
      shadowCam.getWorldDirection(SCRATCH_FWD);
      shadowCam.getWorldPosition(SCRATCH_POS);
      SCRATCH_VEC.copy(SCRATCH_POS).addScaledVector(SCRATCH_FWD, effectiveFar);
      SCRATCH_FWD.negate();
      SCRATCH_FRUSTUM.planes[4].setFromNormalAndCoplanarPoint(SCRATCH_FWD, SCRATCH_VEC);
    }
    for (let i = 0; i < 6; i++) {
      const plane = SCRATCH_FRUSTUM.planes[i];
      iu.fNormals.value[i].copy(plane.normal).multiplyScalar(-1);
      iu.fConstants.value[i] = -plane.constant;
    }

    iu.shadowTexelWorldSize.value = (shadowCam.right - shadowCam.left) / Math.max(shadow.mapSize.x, 1);
    iu.lightCameraNear.value = shadowCam.near;
    iu.lightCameraFar.value = lFar;
    iu.shadowMap.value = shadow.map.texture;
    iu.texelSizeY.value = 1 / Math.max(shadow.map.height * 2, 1);

    cam.updateMatrixWorld();
    iu.cameraPos.value.copy(cam.position);
    iu.cameraProjectionMatrixInv.value.copy(cam.projectionMatrixInverse);
    iu.cameraMatrixWorld.value.copy(cam.matrixWorld);
    iu.near.value = cam.near;
    iu.far.value = cam.far;
    cu.near.value = cam.near;
    cu.far.value = cam.far;

    // Horizon UV: project a waterline point (y=0) far in front of camera to screen y
    cam.getWorldDirection(SCRATCH_FWD);
    SCRATCH_FWD.y = 0;
    if (SCRATCH_FWD.lengthSq() < 1e-6) SCRATCH_FWD.set(0, 0, -1);
    else SCRATCH_FWD.normalize();
    SCRATCH_POS.copy(cam.position).addScaledVector(SCRATCH_FWD, 500).setY(0);
    SCRATCH_POS.project(cam);
    cu.uHorizonUvY.value = (SCRATCH_POS.y + 1) * 0.5;

    // Sun screen UV (project world light pos to NDC)
    SCRATCH_VEC.copy(iu.lightPos.value).project(cam);
    cu.uSunScreenPos.value.set((SCRATCH_VEC.x + 1) * 0.5, (SCRATCH_VEC.y + 1) * 0.5);
  }

  setSize(width, height) {
    this.lastWidth = Math.max(1, Math.round(width));
    this.lastHeight = Math.max(1, Math.round(height));
    const scale = this.params.resolutionScale;
    const gw = Math.max(1, Math.ceil(this.lastWidth * scale));
    const gh = Math.max(1, Math.ceil(this.lastHeight * scale));

    this.godraysRT.setSize(gw, gh);
    this.blurRT.setSize(gw, gh);
    this.illumMat.uniforms.resolution.value.set(gw, gh);
    this.bilateralMat.uniforms.resolution.value.set(gw, gh);
    this.compositorMat.uniforms.resolution.value.set(this.lastWidth, this.lastHeight);
    this.compositorMat.uniforms.godraysResolution.value.set(gw, gh);
  }

  render(renderer, writeBuffer, readBuffer) {
    const light = this.light;
    const cam = this.camera;
    if (!this.enabled || this.blitFailed || !light || !cam || !light.shadow?.map?.texture || this.params.maxDensity <= 0.001) {
      this.needsSwap = false;
      return;
    }

    const depthTex = this.resolveDepthTexture(renderer, readBuffer);
    if (!depthTex) {
      this.needsSwap = false;
      return;
    }
    this.needsSwap = true;

    if (this.lastWidth !== readBuffer.width || this.lastHeight !== readBuffer.height) {
      this.setSize(readBuffer.width, readBuffer.height);
    }

    this.updateMatrices();
    this.illumMat.uniforms.sceneDepth.value = depthTex;
    this.compositorMat.uniforms.sceneDepth.value = depthTex;
    this.compositorMat.uniforms.sceneDiffuse.value = readBuffer.texture;

    const prevTone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    try {
      // Pass 1: Low-res raymarch illumination through the shoreline shadow cascade
      this.fsQuad.material = this.illumMat;
      renderer.setRenderTarget(this.godraysRT);
      this.fsQuad.render(renderer);

      // Pass 2: Edge-preserving bilateral filter (depth stored cleanly in .a)
      this.fsQuad.material = this.bilateralMat;
      renderer.setRenderTarget(this.blurRT);
      this.fsQuad.render(renderer);

      // Pass 3: Joint bilateral depth-aware upsampling compositor into full-res scene buffer
      this.fsQuad.material = this.compositorMat;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.fsQuad.render(renderer);
    } finally {
      renderer.toneMapping = prevTone;
    }
  }

  dispose() {
    this.godraysRT.dispose();
    this.blurRT.dispose();
    if (this.depthCopyRT) {
      this.depthCopyRT.depthTexture?.dispose();
      this.depthCopyRT.dispose();
    }
    this.illumMat.dispose();
    this.bilateralMat.dispose();
    this.compositorMat.dispose();
    this.fsQuad.dispose();
  }
}
