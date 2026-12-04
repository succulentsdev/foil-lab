// trip.js — the Dreaming River's post pass (desktop composer only; inserted before the output pass by runtime.js).
// Kept subtle: a faint radial chromatic split, an echo of the last frames (slightly zoomed, turned and hue-shifted,
// only where it is brighter than the new frame) and a slow rainbow shimmer at the screen's edge. All of it scales
// with uTrip (≈0.12 mid-reach, 1 on a seam), so mid-reach it is barely there and on a crossing it is plainly felt.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS = /* glsl */`
uniform sampler2D tDiffuse; uniform sampler2D tPrev; uniform float uTrip; uniform float uTime;
varying vec2 vUv;
vec3 hue3(float h){ return clamp(abs(fract(h + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
vec3 hueRot(vec3 c, float a){ const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
void main(){
  vec2 c = vUv - 0.5; float r = length(c);
  float ca = uTrip * 0.0032 * (0.3 + r);
  vec3 col = vec3(texture2D(tDiffuse, vUv + c * ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - c * ca).b);
  float a = uTrip * 0.0035 * sin(uTime * 0.21); mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
  vec3 echo = hueRot(texture2D(tPrev, R * (c * 0.993) + 0.5).rgb, 0.35 * uTrip);
  col = mix(col, max(col, echo * 0.96), clamp(uTrip * 0.2, 0.0, 0.2));
  col += hue3(fract(uTime * 0.04 + r * 0.7 + atan(c.y, c.x) / 6.2831)) * smoothstep(0.38, 0.78, r) * uTrip * 0.035 * (0.6 + 0.4 * dot(col, vec3(0.33)));
  gl_FragColor = vec4(col, 1.0);
}`;

export class TripPass extends Pass {
  constructor() {
    super();
    this.name = 'TripPass';
    this.uniforms = { tDiffuse: { value: null }, tPrev: { value: null }, uTrip: { value: 0 }, uTime: { value: 0 } };
    this.material = new THREE.ShaderMaterial({ name: 'voyage.trip', uniforms: this.uniforms, vertexShader: VS, fragmentShader: FS, depthTest: false, depthWrite: false });
    this.quad = new FullScreenQuad(this.material);
    const o = { type: THREE.HalfFloatType, depthBuffer: false };
    this.prev = new THREE.WebGLRenderTarget(2, 2, o); this.next = new THREE.WebGLRenderTarget(2, 2, o);   // the echo, at half res
  }
  setSize(w, h) { const x = Math.max(2, Math.round(w / 2)), y = Math.max(2, Math.round(h / 2)); this.prev.setSize(x, y); this.next.setSize(x, y); }
  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture; this.uniforms.tPrev.value = this.prev.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
    renderer.setRenderTarget(this.next); this.quad.render(renderer);   // keep this frame (with its echo) for the next one
    const t = this.prev; this.prev = this.next; this.next = t;
  }
  dispose() { this.material.dispose(); this.quad.dispose(); this.prev.dispose(); this.next.dispose(); }
}
