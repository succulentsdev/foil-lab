// sky.js — gradient skydome: below-horizon / horizon / mid / zenith stops, big soft sun disk + wide glow,
// horizon haze band (3D cumulus: clouds.js). Colours are palette uniforms (linear), shared by reference.
import * as THREE from 'three';
import { PU, PALETTE_GLSL } from './palette.js';

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    name: 'fw_sky', side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    uniforms: PU,
    vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_Position = p.xyww; }`,
    fragmentShader: PALETTE_GLSL + /* glsl */`
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),u.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),u.x),u.y); }
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir); float y = d.y;
  vec3 col = mix(uP_skyHorizon, uP_skyMid, smoothstep(0.0, 0.28, y));
  col = mix(col, uP_skyZenith, smoothstep(0.22, 0.75, y));
  col = mix(col, uP_skyBelow, smoothstep(0.0, -0.08, y));
  float s = max(dot(d, uFwSunDir), 0.0);
  // wide glow, stronger on the horizon; big soft disk
  float glow = pow(s, 6.0) * 0.45 + pow(s, 40.0) * 0.5;
  col += uP_sunGlow * glow * (1.0 - smoothstep(0.0, 0.6, y) * 0.5);
  col = mix(col, uP_sunGlow * 1.8 + uP_sunColor * 0.4, smoothstep(0.9985, 0.9992, s));
  // horizon haze band (matches the fog's far end so terrain melts into the sky)
  col = mix(col, uP_fogHorizon, (1.0 - smoothstep(0.0, 0.06, abs(y - 0.01))) * 0.55);
  // faint cirrus-style wisps near zenith (complement the 3D cirrus mesh layer)
  float cirY = smoothstep(0.42, 0.88, y);
  vec2 cUV = d.xz / max(d.y, 0.05) * 0.00014;
  float wisp = vnoise(cUV * 7.0) * vnoise(cUV * 18.0 + vec2(1.3, 0.7));
  wisp = smoothstep(0.28, 0.58, wisp) * cirY * 0.14;
  col = mix(col, uP_cloudLit * 0.88 + uP_skyZenith * 0.12, wisp);
  gl_FragColor = vec4(col, 1.0);
}`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(80000, 48, 24), mat);
  m.name = 'fw.sky'; m.frustumCulled = false; m.renderOrder = -10;
  return m;
}
