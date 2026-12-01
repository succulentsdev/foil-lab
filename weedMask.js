// weedMask.js — look 32: one weed-bed mask shared by the lakebed shader (terrain.js FS_GROUND) and the kelp /
// rock placement (underwaterLife.js), so the 3D kelp grows exactly where the floor is painted as weed.
//
// weedMask(x, z, depth) → 0..1 in the terrain group's local frame (metres; depth > 0 under the water).
// Elongated, domain-warped fBM patches (stretched along LOOK.lakebed.weedMask.angle) mixed with a band that follows
// the depth contours, so the beds run roughly parallel to the shoreline with clear sandy lanes between them.
//
// The lattice hash is an integer permutation (mod 289, every product < 2^24), so float32 on the GPU and doubles in
// JS give the same lattice values; the two versions differ only by interpolation rounding (~1e-6).

const P = 289;
const mod = (x) => x - P * Math.floor(x / P);
const perm = (x) => mod((x * 34 + 1) * x);
const hash = (i, j) => perm(mod(perm(mod(i)) + mod(j))) / P;
function vn(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, z) => 0.5 * vn(x, z) + 0.3 * vn(x * 2.03 + 17.1, z * 2.03 - 4.7) + 0.2 * vn(x * 4.11 - 9.3, z * 4.11 + 13.9);

/** @param {object} W LOOK.lakebed.weedMask */
export function weedMask(x, z, depth, W) {
  const ca = Math.cos(W.angle), sa = Math.sin(W.angle);
  const wx = (fbm(x / W.warpScale + 3.1, z / W.warpScale - 7.7) - 0.5) * 2 * W.warp;
  const wz = (fbm(x / W.warpScale - 11.3, z / W.warpScale + 5.9) - 0.5) * 2 * W.warp;
  const qx = x + wx, qz = z + wz;
  const u = qx * ca + qz * sa, w = -qx * sa + qz * ca;
  const s = fbm(u / W.length, w / W.width);
  const band = 0.5 + 0.5 * Math.sin(depth * W.bandFreq + fbm(qx / 31 + 2.2, qz / 31 - 6.4) * 4.0);
  const m = s * (1 - W.band) + band * W.band;
  return Math.min(1, Math.max(0, (m - W.mid) * W.contrast + 0.5));
}

// look 33: medium-frequency dapple (~3 m) and the painted cover: smoothstep(e0, e1, weedMask) · (0.4 + 0.6 · dapple),
// so bed edges break into feathered tendrils with sand showing through
export function weedDetail(x, z, W) { return fbm(x / W.detailScale + 41.3, z / W.detailScale - 23.9); }
// look 36: ultra-gradual: smoothstep(edge) then a second smoothstep, so the cover eases in over a very wide band (no blob
// edge); the dapple only thins it (dappleMin + (1 − dappleMin)·dapple, look 33: 0.4 + 0.6·dapple)
export function weedCover(x, z, depth, W) {
  let t = Math.min(1, Math.max(0, (weedMask(x, z, depth, W) - W.edge[0]) / (W.edge[1] - W.edge[0])));
  t = t * t * (3 - 2 * t); if (W.soften) t = t * t * (3 - 2 * t);
  const dm = W.dappleMin ?? 0.4;
  return t * (dm + (1 - dm) * weedDetail(x, z, W));
}

/** GLSL twin of weedMask (float weedMask(vec2 xz, float depth)); constants baked from LOOK.lakebed.weedMask */
export function weedMaskGLSL(W) {
  const f = (v) => (+v).toFixed(5);
  return /* glsl */ `
float wmMod(float x) { return x - 289.0 * floor(x / 289.0); }
float wmPerm(float x) { return wmMod((x * 34.0 + 1.0) * x); }
float wmHash(vec2 c) { return wmPerm(wmMod(wmPerm(wmMod(c.x)) + wmMod(c.y))) / 289.0; }
float wmVn(vec2 p) {
  vec2 i = floor(p), f = p - i; vec2 u = f * f * (3.0 - 2.0 * f);
  float a = wmHash(i), b = wmHash(i + vec2(1.0, 0.0)), c = wmHash(i + vec2(0.0, 1.0)), d = wmHash(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float wmFbm(vec2 p) { return 0.5 * wmVn(p) + 0.3 * wmVn(p * 2.03 + vec2(17.1, -4.7)) + 0.2 * wmVn(p * 4.11 + vec2(-9.3, 13.9)); }
float weedMask(vec2 xz, float depth) {   // look 32: shared with underwaterLife.js (weedMask.js)
  vec2 wv = (vec2(wmFbm(xz / ${f(W.warpScale)} + vec2(3.1, -7.7)), wmFbm(xz / ${f(W.warpScale)} + vec2(-11.3, 5.9))) - 0.5) * ${f(2 * W.warp)};
  vec2 q = xz + wv;
  vec2 r = vec2(q.x * ${f(Math.cos(W.angle))} + q.y * ${f(Math.sin(W.angle))}, -q.x * ${f(Math.sin(W.angle))} + q.y * ${f(Math.cos(W.angle))});
  float s = wmFbm(r / vec2(${f(W.length)}, ${f(W.width)}));
  float band = 0.5 + 0.5 * sin(depth * ${f(W.bandFreq)} + wmFbm(q / 31.0 + vec2(2.2, -6.4)) * 4.0);
  float m = s * ${f(1 - W.band)} + band * ${f(W.band)};
  return clamp((m - ${f(W.mid)}) * ${f(W.contrast)} + 0.5, 0.0, 1.0);
}
float weedDetail(vec2 xz) { return wmFbm(xz / ${f(W.detailScale)} + vec2(41.3, -23.9)); }   // look 33
float weedCover(float wm, vec2 xz) {   // look 36: double smoothstep, gentle dapple (weedMask.js weedCover)
  float t = smoothstep(${f(W.edge[0])}, ${f(W.edge[1])}, wm);${W.soften ? '\n  t = t * t * (3.0 - 2.0 * t);' : ''}
  return t * (${f(W.dappleMin ?? 0.4)} + ${f(1 - (W.dappleMin ?? 0.4))} * weedDetail(xz));
}
`;
}
