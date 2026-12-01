// sky.js — gradient skydome: below-horizon / horizon / mid / zenith stops, big soft sun disk + wide glow,
// horizon haze band, flat cumulus masses. Colours are palette uniforms (linear), shared by reference.
import * as THREE from 'three';
import { PU, PALETTE_GLSL } from './palette.js';

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    name: 'fw_sky', side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    uniforms: PU,
    vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_Position = p.xyww; }`,
    fragmentShader: PALETTE_GLSL + /* glsl */`
varying vec3 vDir;
// signed cloud field in lobe space (> 0 inside): lumpy lobe cluster, noise-broken edge, flat-ish base
float fwCloudF(vec2 q, float fk) {
  float m = 0.0;
  for (int j = 0; j < 7; j++) {
    float fj = float(j), h = fract(sin(fk * 7.1 + fj * 3.7) * 43758.5);
    vec2 c = vec2(-1.2 + fj * 0.4 + (h - 0.5) * 0.2, 0.1 + (0.25 + 0.3 * h) * (1.0 - abs(fj - 3.0) / 3.5));
    float r = 0.34 + 0.3 * h * (1.0 - abs(fj - 3.0) / 4.5);
    m = max(m, r - length(q - c));
  }
  vec2 nq = q * 5.0 + fk * 11.0;
  float n = sin(nq.x * 1.3 + sin(nq.y * 1.7)) * sin(nq.y * 1.9 + nq.x * 0.6) * 0.5 + 0.5;
  return min(m - (n - 0.5) * 0.06, q.y + 0.22 + (n - 0.5) * 0.12);
}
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
  // flat cumulus masses near the horizon (azimuth, height space): one flat fill = the sky at that height, darkened,
  // hard edge, bright rim only on the edge facing the sun
  float az = atan(d.z, d.x), sAz = atan(uFwSunDir.z, uFwSunDir.x);
  vec3 cFill = col * 0.82;
  for (int k = 0; k < 5; k++) {
    float fk = float(k);
    float ca = 0.3 + fk * 1.25, sc = 0.07 + 0.03 * fract(fk * 0.618);
    vec2 q = vec2(atan(sin(az - ca), cos(az - ca)) * 0.8, y - (0.06 + 0.03 * fract(fk * 0.37))) / sc;
    float m = smoothstep(-0.01, 0.01, fwCloudF(q, fk));
    if (m < 0.001) continue;
    vec2 toSun = normalize(vec2(atan(sin(sAz - az), cos(sAz - az)) * 0.8, uFwSunDir.y - y) + 1e-5);
    float rim = 1.0 - smoothstep(-0.01, 0.01, fwCloudF(q + toSun * 0.07, fk));
    col = mix(col, mix(cFill, uP_cloudLit, rim * 0.85), m);
  }
  // horizon haze band (matches the fog's far end so terrain melts into the sky)
  col = mix(col, uP_fogHorizon, (1.0 - smoothstep(0.0, 0.06, abs(y - 0.01))) * 0.55);
  gl_FragColor = vec4(col, 1.0);
}`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(80000, 48, 24), mat);
  m.name = 'fw.sky'; m.frustumCulled = false; m.renderOrder = -10;
  return m;
}
