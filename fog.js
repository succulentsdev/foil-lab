// fog.js — stylised gradient fog shared by every surface (built-ins via ShaderChunk, terrain, water).
// fwFog(colour, worldPos): 1D ramp by sqrt(view distance) -> soft-banded so ridges read as stepped layers,
// height falloff (valleys hold fog, peaks keep uP_fogPeak of it), sun-side tint toward the sun glow,
// contrast flattened with distance so far ridges become flat silhouettes. All in linear (the pass's working space).
import * as THREE from 'three';
import { PU, PALETTE_GLSL } from './palette.js';

export const FOG_GLSL = PALETTE_GLSL + /* glsl */`
vec3 fwFog(vec3 c, vec3 wp) {
  vec3 v = wp - cameraPosition; float d = length(v); vec3 dir = v / max(d, 1e-3);
  float u = sqrt(clamp(d / uP_fogEnd, 0.0, 1.0));
  // soft steps: each ridge band reads a notch lighter than the one in front
  float st = 7.0, b = u * st, fb = fract(b);
  u = mix(u, (floor(b) + smoothstep(0.35, 0.65, fb)) / st, uP_fogBands);
  vec4 r = texture2D(uFwRamp, vec2(u, 0.5));
  float hf = exp(-max(wp.y, 0.0) / max(uP_fogHeight, 1.0));
  float amt = r.a * mix(uP_fogPeak, 1.0, hf);
  float sd = pow(max(dot(dir, uFwSunDir), 0.0), 5.0) * uP_fogSun;
  vec3 fc = mix(r.rgb, uP_sunGlow, sd * 0.8);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, vec3(l), u * u * uP_fogFlatten);
  c = mix(c, fc, amt);
  return max(c, uP_shadowFloor);
}
`;

// built-in materials: the chunk path only runs where onBeforeCompile prepended '#define FW_FOG' (attachFog);
// anything compiled before the sweep reaches it keeps three's stock fog until its recompile.
const O = { pv: THREE.ShaderChunk.fog_pars_vertex, v: THREE.ShaderChunk.fog_vertex, pf: THREE.ShaderChunk.fog_pars_fragment, f: THREE.ShaderChunk.fog_fragment };
export function installFogChunks() {
  THREE.ShaderChunk.fog_pars_vertex = O.pv + '\n#if defined(USE_FOG) && defined(FW_FOG)\nvarying vec3 vFwFogW;\n#endif\n';
  THREE.ShaderChunk.fog_vertex = O.v + '\n#if defined(USE_FOG) && defined(FW_FOG)\nvFwFogW = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif\n';
  THREE.ShaderChunk.fog_pars_fragment = O.pf + '\n#if defined(USE_FOG) && defined(FW_FOG)\nvarying vec3 vFwFogW;\n' + FOG_GLSL + '#endif\n';
  THREE.ShaderChunk.fog_fragment = '#if defined(USE_FOG) && defined(FW_FOG)\ngl_FragColor.rgb = fwFog(gl_FragColor.rgb, vFwFogW);\n#else\n' + O.f + '\n#endif\n';
}

// call inside a material's onBeforeCompile: shares the palette uniforms; chunk=true turns on the built-in path
export function attachFog(sh, chunk = false) {
  Object.assign(sh.uniforms, PU);
  if (chunk) { sh.vertexShader = '#define FW_FOG\n' + sh.vertexShader; sh.fragmentShader = '#define FW_FOG\n' + sh.fragmentShader; }
}
