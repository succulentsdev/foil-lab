// tonemap.js — CPU twins of three r160's ACESFilmic and AgX tone mappers (linear sRGB in, display-referred linear out),
// plus a damped-Newton inverse. Look 18: day runs AgX, night stays ACES (LOOK.toneMapping / LOOK.toneMappingNight).
import * as THREE from 'three';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
// column-major 3×3, like GLSL mat3(vec3 col0, vec3 col1, vec3 col2)
const mul = (m, v) => [0, 1, 2].map((r) => m[0][r] * v[0] + m[1][r] * v[1] + m[2][r] * v[2]);

export function acesFilmic(rgb, exposure = 1) {
  const s = exposure / 0.6;
  const r = rgb[0] * s, g = rgb[1] * s, b = rgb[2] * s;
  const ir = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const ig = 0.07600 * r + 0.90834 * g + 0.01566 * b;
  const ib = 0.02840 * r + 0.13383 * g + 0.83777 * b;
  const fit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  const fr = fit(ir), fg = fit(ig), fb = fit(ib);
  return [
    clamp01(1.60475 * fr - 0.53108 * fg - 0.07367 * fb),
    clamp01(-0.10208 * fr + 1.10813 * fg - 0.00605 * fb),
    clamp01(-0.00327 * fr - 0.07276 * fg + 1.07602 * fb),
  ];
}

const S2R = [[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.0880], [0.0433, 0.0113, 0.8956]];
const R2S = [[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]];
const AI = [[0.856627153315983, 0.137318972929847, 0.11189821299995], [0.0951212405381588, 0.761241990602591, 0.0767994186031903], [0.0482516061458583, 0.101439036467562, 0.811302368396859]];
const AO = [[1.1271005818144368, -0.1413297634984383, -0.14132976349843826], [-0.11060664309660323, 1.157823702216272, -0.11060664309660294], [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405]];
const sig = (x) => { const x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; };
export function agx(rgb, exposure = 1) {
  let v = mul(S2R, rgb).map((x) => x * exposure);
  v = mul(AI, v).map((x) => sig(clamp01((Math.log2(Math.max(x, 1e-10)) + 12.47393) / (4.026069 + 12.47393))));
  v = mul(AO, v).map((x) => Math.pow(Math.max(0, x), 2.2));
  return mul(R2S, v).map(clamp01);
}

/** 'aces' | 'agx' from a LOOK value, falling back to ACES when this three has no AgX */
export function tmKind(v) { return v === 'agx' && THREE.AgXToneMapping != null ? 'agx' : 'aces'; }
export function tmConst(kind) { return kind === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping; }
export function kindOf(renderer) { return renderer && THREE.AgXToneMapping != null && renderer.toneMapping === THREE.AgXToneMapping ? 'agx' : 'aces'; }
export function toneMap(rgb, exposure = 1, kind = 'aces') { return kind === 'agx' ? agx(rgb, exposure) : acesFilmic(rgb, exposure); }

/** raw radiance whose tone-mapped image (at `exposure`) is the displayed linear colour t (damped Newton, numeric Jacobian) */
export function invertToneMap(t, exposure = 1, kind = 'aces') {
  const f0 = (x) => toneMap(x, exposure, kind);
  let x = t.map((v) => Math.max(v, 1e-4) * 0.8);
  for (let it = 0; it < 60; it++) {
    const f = f0(x), r = [f[0] - t[0], f[1] - t[1], f[2] - t[2]];
    if (Math.abs(r[0]) + Math.abs(r[1]) + Math.abs(r[2]) < 1e-6) break;
    const J = [0, 1, 2].map((j) => { const xe = x.slice(), h = Math.max(1e-5, x[j] * 1e-3); xe[j] += h; const fe = f0(xe); return [0, 1, 2].map((i) => (fe[i] - f[i]) / h); });
    // solve sum_j J[j][i] dx_j = r_i (Cramer)
    const a = [[J[0][0], J[1][0], J[2][0]], [J[0][1], J[1][1], J[2][1]], [J[0][2], J[1][2], J[2][2]]];
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(a);
    if (!Number.isFinite(D) || Math.abs(D) < 1e-14) break;
    const dx = [0, 1, 2].map((c) => det(a.map((row, i) => row.map((v, j) => (j === c ? r[i] : v)))) / D);
    x = x.map((v, i) => Math.max(1e-6, v - 0.8 * dx[i]));
  }
  return x;
}
