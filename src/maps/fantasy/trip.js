// trip.js — the Dreaming River's post pass (desktop composer only; inserted before the output pass by runtime.js).
// Kept subtle: a faint radial chromatic split, an echo of the last frames (slightly zoomed, turned and hue-shifted,
// only where it is brighter than the new frame) and a slow rainbow shimmer at the screen's edge. All of it scales
// with uTrip (≈0.12 mid-reach, 1 on a seam), so mid-reach it is barely there and on a crossing it is plainly felt.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS = /* glsl */`
uniform sampler2D tDiffuse; uniform sampler2D tPrev; uniform float uTrip; uniform float uTime; uniform vec3 uShadowTint; uniform vec3 uHighTint; uniform vec2 uRes;
varying vec2 vUv;
vec3 hue3(float h){ return clamp(abs(fract(h + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
vec3 hueRot(vec3 c, float a){ const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
void main(){
  vec2 c0 = vUv - 0.5; float r0 = length(c0);
  // breathing lens: slow concentric ripples, kept off the centre of view (comfort)
  vec2 uv = vUv + c0 * sin(r0 * 14.0 - uTime * 1.3) * (0.0025 + 0.006 * uTrip) * smoothstep(0.12, 0.5, r0);
  vec2 c = uv - 0.5; float r = length(c);
  // lens dispersion, strongest at the corners and on a crossing
  float ca = (0.002 + 0.004 * uTrip) * smoothstep(0.15, 0.72, r) * 2.0;
  vec3 col = vec3(texture2D(tDiffuse, uv + c * ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c * ca).b);
  // kaleidoscope: through the crossing the edges of the view fold into six turning mirrors
  float kz = smoothstep(0.35, 0.95, uTrip);
  if (kz > 0.001) {
    float an = atan(c.y, c.x) + uTime * 0.12, seg = 6.2831 / 6.0;
    an = abs(mod(an, seg) - seg * 0.5);
    vec2 kp = vec2(cos(an), sin(an)) * r * (1.0 + 0.08 * sin(uTime * 0.5));
    vec3 kc = hueRot(texture2D(tDiffuse, clamp(kp * vec2(uRes.y / uRes.x, 1.0) * 1.2 + 0.5, 0.001, 0.999)).rgb, uTime * 0.4);
    col = mix(col, max(col, kc), kz * 0.55 * smoothstep(0.1, 0.45, r));
  }
  // tracers: the last frames linger, zoomed, turned and hue-shifted, where brighter than the new frame
  float a = (0.002 + uTrip * 0.006) * sin(uTime * 0.21); mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
  vec3 echo = hueRot(texture2D(tPrev, R * (c * (0.99 - 0.006 * uTrip)) + 0.5).rgb, 0.25 + 0.5 * uTrip);
  col = mix(col, max(col, echo * 0.97), clamp(0.12 + uTrip * 0.3, 0.0, 0.42));
  col += hue3(fract(uTime * 0.05 + r * 0.9 + atan(c.y, c.x) / 6.2831)) * smoothstep(0.32, 0.78, r) * (0.02 + uTrip * 0.07) * (0.6 + 0.4 * dot(col, vec3(0.33)));
  { float l0 = dot(col, vec3(0.2126, 0.7152, 0.0722)); col = max(mix(vec3(l0), col, 1.18 + 0.2 * uTrip), 0.0); }   // saturation lift
  // split-tone grade: shadows lean to the biome's sky, highlights to its sun (tints are luminance-normalised)
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 tone = mix(uShadowTint, uHighTint, smoothstep(0.04, 0.7, lum));
  col = mix(col, col * tone, 0.14);
  // film grain (2%, animated) and dithering (smooths 8-bit sky banding after the output pass)
  vec2 px = vUv * uRes;
  float g = fract(sin(dot(px + fract(uTime * 37.0) * 91.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += col * g * 0.04 + (g * 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

export class TripPass extends Pass {
  constructor() {
    super();
    this.name = 'TripPass';
    this.uniforms = { tDiffuse: { value: null }, tPrev: { value: null }, uTrip: { value: 0 }, uTime: { value: 0 },
      uShadowTint: { value: new THREE.Color(1, 1, 1) }, uHighTint: { value: new THREE.Color(1, 1, 1) }, uRes: { value: new THREE.Vector2(1280, 720) } };
    this.material = new THREE.ShaderMaterial({ name: 'voyage.trip', uniforms: this.uniforms, vertexShader: VS, fragmentShader: FS, depthTest: false, depthWrite: false });
    this.quad = new FullScreenQuad(this.material);
    const o = { type: THREE.HalfFloatType, depthBuffer: false };
    this.prev = new THREE.WebGLRenderTarget(2, 2, o); this.next = new THREE.WebGLRenderTarget(2, 2, o);   // the echo, at half res
  }
  setSize(w, h) { this.uniforms.uRes.value.set(w, h); const x = Math.max(2, Math.round(w / 2)), y = Math.max(2, Math.round(h / 2)); this.prev.setSize(x, y); this.next.setSize(x, y); }
  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture; this.uniforms.tPrev.value = this.prev.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
    renderer.setRenderTarget(this.next); this.quad.render(renderer);   // keep this frame (with its echo) for the next one
    const t = this.prev; this.prev = this.next; this.next = t;
  }
  dispose() { this.material.dispose(); this.quad.dispose(); this.prev.dispose(); this.next.dispose(); }
}
