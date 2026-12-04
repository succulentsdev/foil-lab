// refractiveWater.js
// Upgraded clear-water lake shader for Three.js (r155+, AgX tone mapping).
// Features: Depth-rejected refraction, 28-wave spectral normals + capillaries with GGX glints (look 41), sunlit Worley caustics on the bed (look 38), 3-zone Beer-Lambert optical gradient,
// rotated anti-stipple normals, wind scaling, backlit SSS, crisp sun glints,
// animated shoreline swash, and warm world-space lakebed caustics.

import * as THREE from 'three';
import { NW, JONSWAP_SEA, SEA, chopScale } from './waves.js';
import { LOOK } from './look.js';
import { PU, PALETTE_GLSL } from './palette.js';   // look 43: the water palette is LOOK.depthWater now (shared with env.js's far water)
const rwTint = (hex) => { const c = new THREE.Color(hex), m = LOOK.depthWater.tintMul || [1, 1, 1]; return c.set(c.r * m[0], c.g * m[1], c.b * m[2]); };   // linear R,G,B gain, as env.js   // look 41: the sim's own sea (the boat rides these waves)

// ---- look 41 (threejs-spectral-ocean / threejs-water-optics): spectral surface normals ------------------------------
// The surface is normal-only (a flat plane; the boat's waves are displaced by env.js), built from ONE evaluation of:
//  · the resolved band: the sim's 14 JONSWAP waves (waves.js fillUniforms each frame; 10 → 0.8 m), so the normals move
//    exactly with the crests the hulls and foils feel;
//  · the tail band: 14 more JONSWAP waves, 0.8 → 0.08 m, with capillary-gravity dispersion ω² = gk + (σ/ρ)k³, broad
//    cos² spreading and seeded phases (28 waves at irrational wavelengths: no parallel bands, no tile, any distance);
//  · a centimetre capillary layer: domain-warped gradient noise at 4.1 and 1.9 cm.
// Every band fades by its pixel footprint (fwidth of world xz, which carries the grazing 1/cos stretch) and hands the
// lost slope variance, plus the unresolved rest of Cox–Munk (0.003 + 0.00512·U), to the GGX roughness: distant glints
// become a silky sheen instead of aliasing. Resolved 0.013 + tail 0.015 = 0.028 vs Cox–Munk 0.029 at 10 kt.
const RW = Object.freeze({
  tailFrom: 0.8, tailTo: 0.08, tailCount: 14, tailSpread: 1.5, seed: 41,   // m, m, waves, cos^(2s) exponent, seed
  capLam: [0.041, 0.019],      // m: capillary noise layers
  capSlope: 0.055,             // their slope amplitude at 10 kt (× wind)
  capFade: [8.0, 30.0],        // m from the camera: capillaries fade out over this range
  alphaMin: 0.0009,            // GGX α² floor (the sun's own angular size, ≈ 0.27° radius, plus a little)
  sunIntensity: 3.8,           // sun irradiance (look.js daylight.sunIntensity)
  glintPeak: 6.5,              // soft-clip peak of the added HDR glint (display units; only these exceed bloom's 1.2)
  frontGlow: 0x20c5b0,         // sunlit wave fronts: turquoise-emerald subsurface glow (sRGB)
  frontK: 0.28,                // its strength
  backK: 0.32,                 // shaded wave backs: share pulled toward the deep sapphire-teal
  frontSlope: 0.09,            // slope toward / away from the sun at which front / back reach full weight
  fresnelMax: 0.9,             // Schlick F0 0.02, capped here at the very horizon
  broadRoughness: 0.42,        // broad atmospheric sheen lobe GGX α (tune: 0.35–0.55)
  broadStrength: 0.55,         // its irradiance multiplier (tune: 0.3–0.8)
});
const TAIL = (() => {
  const g = 9.81, U = SEA.windKt * 0.514444, F = SEA.fetchKm * 1000, X = Math.min(g * F / (U * U), 2.17e4);
  const alpha = 0.076 * Math.pow(X, -0.22), wp = 22 * (g / U) * Math.pow(X, -0.33);
  const S = (w) => { const sg = w <= wp ? 0.07 : 0.09, r = Math.exp(-((w - wp) ** 2) / (2 * sg * sg * wp * wp)); return alpha * g * g / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * Math.pow(SEA.gamma, r); };
  const om = (k) => Math.sqrt(g * k + 0.074 / 1000 * k * k * k);
  let seed = RW.seed >>> 0; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const k0 = 2 * Math.PI / RW.tailFrom, k1 = 2 * Math.PI / RW.tailTo, base = Math.atan2(SEA.dir[1], SEA.dir[0]), out = [];
  for (let i = 0; i < RW.tailCount; i++) {
    const ka = k0 * Math.pow(k1 / k0, i / RW.tailCount), kb = k0 * Math.pow(k1 / k0, (i + 1) / RW.tailCount), k = Math.sqrt(ka * kb);
    const wa = om(ka), wb = om(kb); let e = 0; const dw = (wb - wa) / 200; for (let j = 0; j < 200; j++) e += S(wa + (j + 0.5) * dw) * dw;
    // direction from cos^(2s)(Δθ/2), s = tailSpread (broad: short waves scatter round the wind), by rejection
    let th = 0; for (let t = 0; t < 64; t++) { const c = -Math.PI + 2 * Math.PI * rnd(); if (rnd() < Math.pow(Math.abs(Math.cos(c / 2)), 2 * RW.tailSpread)) { th = c; break; } }
    const a = Math.sqrt(2 * e), ang = base + th;
    out.push([Math.cos(ang), Math.sin(ang), k, om(k), a, 0, rnd() * 2 * Math.PI, 2 * Math.PI / k]);
  }
  return out;
})();
const f4 = (v) => v.map((x) => (+x).toFixed(6)).join(', ');
const TAIL_GLSL = `const vec4 RW_TA[${TAIL.length}] = vec4[${TAIL.length}](${TAIL.map((t) => `vec4(${f4(t.slice(0, 4))})`).join(', ')});
  const vec4 RW_TB[${TAIL.length}] = vec4[${TAIL.length}](${TAIL.map((t) => `vec4(${f4(t.slice(4, 8))})`).join(', ')});`;
const lin = (hex) => new THREE.Color(hex);

const vertexShader = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragmentShader = PALETTE_GLSL + /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform sampler2D tNormal;
  uniform vec2  uResolution;
  uniform float uNear;
  uniform float uFar;
  uniform float uTime;
  uniform float uWindSpeed;       // knots (4 = glassy, 12 = chop, 20+ = strong)

  uniform vec3  uAbsorb;          // Beer-Lambert extinction per metre (R >> G > B)
  uniform vec3  uShallowTint;     // look 35: freshwater green-olive shallows (Lake CdA)
  uniform vec3  uMidColor;        // vibrant mid-depth emerald-teal
  uniform vec3  uDeepColor;       // rich deep sapphire-navy
  uniform vec3  uSSSColor;        // backlit wave-facet turquoise glow
  uniform float uRefractStrength; // screen-space UV offset
  uniform float uNormalStrength;  // base ripple steepness
  uniform vec2  uNormalScale;     // world-space tiling of the two normal layers
  uniform float uBroadRoughness;  // broad sheen lobe GGX α
  uniform float uBroadStrength;   // broad sheen lobe strength
  // sky/sun palette uniforms come from PALETTE_GLSL: uP_skyHorizon, uP_skyMid, uP_skyZenith, uP_sunGlow, uP_sunColor, uFwSunDir
  uniform float uFoamWidth;
  uniform float uCausticStrength; // look 38: env.js DW_CSTR (strength 1.2 x shallowBoost 1.35)
  // look 41: spectral surface
  #define RW_NS ${NW}
  #define RW_NT ${TAIL.length}
  uniform vec4  uSeaA[RW_NS];     // the sim's waves (waves.js fillUniforms): dir.x, dir.z, k, ω
  uniform vec4  uSeaB[RW_NS];     //                                          amp, horizontal amp, phase, wavelength
  uniform float uWaveTime;        // the sim clock the physics uses (S.t)
  uniform float uTailGain;        // the tail's wind scale (chopScale)
  uniform float uSunIntensity;
  uniform vec3  uFrontColor;      // sunlit wave fronts' subsurface glow (linear)
  ${TAIL_GLSL}

  varying vec3 vWorldPos;

  float viewZ(float fragDepth) {
    float z = fragDepth * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
  }

  // 37-degree rotation matrix to prevent parallel/grid tiling stripes
  const mat2 ROT37 = mat2(0.7986, -0.6018, 0.6018, 0.7986);
  const mat2 ROT71 = mat2(0.3256, -0.9455, 0.9455, 0.3256);   // look 38
  const mat2 ROTC  = mat2(0.28, -0.96, 0.96, 0.28);           // look 38: env.js ROT2 (caustic counter-layer)

  // look 38: hash + drifting Worley cell edges, the same caustic lace as env.js laceW (look 12/26/31)
  vec2 rwHash22(vec2 p) {
    p = mod(p, 4096.0);
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }
  float rwLace(vec2 p, float t, float w) {
    vec2 i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = 0.5 + 0.42 * sin(t * 0.6 + 6.2831 * rwHash22(i + g));
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
    return 1.0 - smoothstep(0.0, w, d2 - d1);
  }

  // look 41: gradient noise with analytic derivatives (x = value, yz = gradient), for the capillary layer
  vec2 rwGrad(vec2 i) { float h = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453) * 6.2831853; return vec2(cos(h), sin(h)); }
  vec3 rwGnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    vec2 ga = rwGrad(i), gb = rwGrad(i + vec2(1.0, 0.0)), gc = rwGrad(i + vec2(0.0, 1.0)), gd = rwGrad(i + vec2(1.0, 1.0));
    float va = dot(ga, f), vb = dot(gb, f - vec2(1.0, 0.0)), vc = dot(gc, f - vec2(0.0, 1.0)), vd = dot(gd, f - vec2(1.0, 1.0));
    float k = va - vb - vc + vd;
    return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
                ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(vb, vc) - va));
  }
  // look 41: one evaluation of the resolved + tail + capillary bands at world p. foot = pixel footprint (m). Returns the
  // normal; resVar = resolved slope variance, lostVar = variance faded out by the footprint (→ roughness)
  vec3 seaNormal(vec2 p, float t, float foot, float dist, float windFactor, out float resVar, out float lostVar) {
    vec3 n = vec3(0.0, 1.0, 0.0);
    resVar = 0.0; lostVar = 0.0;
    for (int i = 0; i < RW_NS; i++) {
      vec4 A = uSeaA[i], B = uSeaB[i];
      if (B.x <= 0.0) continue;
      float f = 1.0 - smoothstep(0.3 * B.w, 0.7 * B.w, foot);
      float th = A.z * dot(A.xy, p) - A.w * t + B.z, s = sin(th), c = cos(th), ka = A.z * B.x;
      n.x += f * ka * A.x * s; n.z += f * ka * A.y * s; n.y -= f * A.z * B.y * c;
      resVar += f * 0.5 * ka * ka; lostVar += (1.0 - f) * 0.5 * ka * ka;
    }
    for (int i = 0; i < RW_NT; i++) {
      vec4 A = RW_TA[i], B = RW_TB[i];
      float f = 1.0 - smoothstep(0.3 * B.w, 0.7 * B.w, foot);
      float th = A.z * dot(A.xy, p) - A.w * t + B.z, s = sin(th), ka = A.z * B.x * uTailGain;
      n.x += f * ka * A.x * s; n.z += f * ka * A.y * s;
      resVar += f * 0.5 * ka * ka; lostVar += (1.0 - f) * 0.5 * ka * ka;
    }
    { // centimetre capillaries: two domain-warped gradient-noise octaves, drifting with the wind, near the camera only
      vec2 wq = p * 3.1 + vec2(t * 0.21, -t * 0.17);
      vec2 warp = vec2(rwGnoise(wq).x, rwGnoise(ROT71 * wq + 7.3).x);
      float near = 1.0 - smoothstep(${RW.capFade[0].toFixed(1)}, ${RW.capFade[1].toFixed(1)}, dist);
      float amp = ${RW.capSlope.toFixed(4)} * uTailGain * near;
      for (int o = 0; o < 2; o++) {
        float lam = o == 0 ? ${RW.capLam[0].toFixed(4)} : ${RW.capLam[1].toFixed(4)};
        float f = 1.0 - smoothstep(0.25 * lam, 0.6 * lam, foot);
        vec2 q = (o == 0 ? p : ROT37 * p) / lam + warp * 0.6 + vec2(t * 0.9, t * 0.6) * float(o + 1);
        vec2 gr = rwGnoise(q).yz;
        if (o == 1) gr = ROT37 * gr;
        float a = amp * (o == 0 ? 1.0 : 0.6);
        n.xz -= f * a * gr;
        resVar += f * 0.25 * a * a; lostVar += (1.0 - f) * 0.25 * a * a;
      }
    }
    return normalize(n);
  }
  // GGX microfacet specular (Trowbridge–Reitz D, Smith–Schlick G, Schlick F with F0 0.02)
  float rwGGX(vec3 N, vec3 V, vec3 L, float a2) {
    vec3 H = normalize(V + L);
    float nh = max(dot(N, H), 0.0), nv = max(dot(N, V), 1e-3), nl = max(dot(N, L), 0.0), vh = max(dot(V, H), 0.0);
    float d = nh * nh * (a2 - 1.0) + 1.0, D = a2 / (3.14159265 * d * d);
    float k = 0.5 * sqrt(a2), G = (nl / (nl * (1.0 - k) + k)) * (nv / (nv * (1.0 - k) + k));
    float F = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
    return D * G * F / (4.0 * nv);   // = BRDF (D·G·F / 4·n·l·n·v) × the cosine n·l
  }
  vec3 rwSky(vec3 R) {
    float ry = max(R.y, 0.02);
    // sun-azimuth warmth: reflected rays pointing toward the sun's horizontal direction get the warm horizon tint
    vec2 Rxz = R.xz + vec2(1e-6, 0.0); vec2 Sxz = uFwSunDir.xz + vec2(1e-6, 0.0);
    float sunAz = max(dot(normalize(Rxz), normalize(Sxz)), 0.0);
    // warm horizon only near the horizon (ry < 0.25); above that it fades into the mid-sky band
    vec3 horizCol = mix(uP_skyHorizon, uP_sunGlow, pow(sunAz, 2.0) * smoothstep(0.25, 0.0, ry));
    // 3-zone gradient: horizon → mid-sky → zenith (matches sky.js and palette.js presets)
    vec3 midCol = mix(horizCol, uP_skyMid, smoothstep(0.05, 0.3, ry));
    return mix(midCol, uP_skyZenith, smoothstep(0.22, 0.75, ry));
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);
    vec3 L = normalize(uFwSunDir);
    float windFactor = clamp((uWindSpeed - 4.0) / 16.0, 0.0, 1.0);

    // look 41: spectral normal (resolved + tail + capillary), footprint-filtered; roughness from what it could not resolve
    vec2 fwp = fwidth(vWorldPos.xz);
    float foot = max(max(fwp.x, fwp.y), 1e-4);
    float resVar, lostVar;
    vec3 N = seaNormal(vWorldPos.xz, uWaveTime, foot, dist, windFactor, resVar, lostVar);
    float Um = uWindSpeed * 0.514444;
    float coxMunk = 0.003 + 0.00512 * Um;
    float a2 = max(${RW.alphaMin.toFixed(5)}, lostVar + max(coxMunk - resVar - lostVar, 0.0));   // GGX α² ≈ unresolved mean-square slope

    // ---- water thickness along the view ray ----
    float surfZ  = viewZ(gl_FragCoord.z);
    float floorZ = viewZ(texture2D(tDepth, uv).r);
    float thick  = max(floorZ - surfZ, 0.0);

    // ---- depth-rejected, clamped screen-space refraction ----
    vec2 offs = N.xz * uRefractStrength * clamp(thick * 0.45, 0.0, 1.0);
    vec2 ruv  = clamp(uv + offs, vec2(0.002), vec2(0.998));
    float rFloorZ = viewZ(texture2D(tDepth, ruv).r);
    if (rFloorZ < surfZ) {
      ruv = uv;
      rFloorZ = floorZ;
    }
    // look 35: no hard line where the floor runs past the camera's far plane (depth = 1 -> rThick jumped to ~300 m):
    // cap the optical thickness at 60 m, deeper than the 22 m channel seen obliquely, so it settles into the deep colour
    float rThick = min(max(rFloorZ - surfZ, 0.0), 60.0);

    vec3 bottom  = texture2D(tScene, ruv).rgb;   // look 38: single crisp sample again (look 37's 5-tap blur removed)

    // ---- look 38: sunlit caustics on the bed (env.js's dual-layer drifting Worley lace, look 26–36) ----
    // In ?water=refractive mode env.js's water is off near the camera, and that is where the caustics were drawn, so
    // this water draws them itself. Bed point = the view ray continued to the floor depth; caustics fade with depth
    // below the surface (exp(-0.28 d), gone by 14 m) and distance (gone by 140 m), and need the sun above the horizon.
    {
      vec3 bp = cameraPosition - V * (dist * rFloorZ / max(surfZ, 1e-4));
      float dBed = vWorldPos.y - bp.y;
      if (dBed > 0.02 && dBed < 14.0 && dist < 140.0 && L.y > 0.0) {
        vec2 cp = bp.xz * 0.82;   // look 42: slightly finer filaments
        float tc = uTime * 0.5;
        cp += 0.55 * (vec2(texture2D(tNormal, cp * 0.031 + vec2(tc * 0.004, 0.3)).b, texture2D(tNormal, ROT71 * cp * 0.031 - vec2(0.6, tc * 0.003)).b) - 0.5) * 2.0;
        vec2 dsp = 0.015 * normalize(N.xz + vec2(1e-4, 0.0));   // slight chromatic dispersion along the ripple normal
        vec3 cau;
        for (int ch = 0; ch < 3; ch++) {
          vec2 cq = cp + dsp * float(ch - 1);
          float c1 = rwLace(cq + vec2(0.31, -0.17) * tc, tc, 0.22);
          float c2 = rwLace(ROTC * cq * 1.37 - vec2(0.31, -0.17) * tc * 1.1 + 5.3, tc * 1.21, 0.22);
          cau[ch] = mix(0.2, 0.6 * c1 * c2 + 0.2 * (c1 + c2), 0.9);
        }
        float cf = smoothstep(0.05, 0.5, dBed) * exp(-dBed * 0.28) * (1.0 - smoothstep(5.6, 14.0, dBed))
                 * (1.0 - smoothstep(84.0, 140.0, dist)) * smoothstep(0.0, 0.25, L.y);
        bottom *= 1.0 + uCausticStrength * cau * cf * vec3(1.0, 0.95, 0.82);   // warm sunlit filaments
      }
    }

    // ---- 3-zone Beer-Lambert optical curve (Golden Shallows -> Mid Teal -> Deep Navy) ----
    vec3 T = exp(-uAbsorb * rThick);
    float distDarken = smoothstep(55.0, 220.0, dist) * 0.45;
    // look 38: the far pass (app.js farCam.near = 280 m) draws env.js's water into the same depth buffer first, and
    // that water has no depth model past the near pass: a flat deep body even over the 5 m shelf. Where it took over
    // at 280 m the bright shelf ended on a circle around the camera (the curved seam). Ease this water into the same
    // deep body by 270 m (bed transmission → 0, volume → deep colour), so nothing changes at the hand-off.
    float farFade = smoothstep(150.0, 270.0, dist);
    T *= 1.0 - farFade;
    // three-colour freshwater gradient. look 38: back to look 35/36's ramps, which are exactly env.js dwVolume, so
    // this near water and env.js's far water (past the near camera's 320 m) are one body again (look 37's differing
    // ramps made the curved hand-off line stand out)
    float g1 = 1.0 - exp(-rThick * 0.24);
    float g2 = (1.0 - exp(-rThick * 0.085)) * smoothstep(0.0, ${(LOOK.depthWater.volume?.ease ?? 4.0).toFixed(2)}, rThick);
    vec3 volumeColor = mix(uShallowTint, uMidColor, g1);
    volumeColor = mix(volumeColor, uDeepColor, clamp(g2 + distDarken, 0.0, 1.0));
    volumeColor = mix(volumeColor, uDeepColor, farFade);   // look 38: meets env.js's far body at 280 m

    // Keep shallow volume scatter restrained so warm sand/flora shine cleanly through
    float scatterWeight = 1.0 - exp(-rThick * 0.28);
    vec3 refracted = bottom * T + volumeColor * (1.0 - T);   // look 38: pure Beer-Lambert, no haze veil

    // ---- subtle backlit wave-facet SSS (Sea of Thieves sunlit-liquid pop) ----
    float backLight = pow(clamp(dot(V, -L + N * 0.4), 0.0, 1.0), 3.0);
    float slopeMask = clamp(length(N.xz) * 3.5, 0.0, 1.0);
    refracted += uSSSColor * backLight * slopeMask * mix(0.08, 0.38, windFactor) * scatterWeight;

    // ---- look 41: wave fronts and backs. Slope toward the sun (+) = a sunlit front: a little turquoise-emerald
    // subsurface glow through the thin crest; slope away (−) = a shaded back: the body pulled toward deep sapphire-teal,
    // where the sky reflection then dominates. Every slope reads as thick glossy liquid.
    vec2 sunH = normalize(L.xz + vec2(1e-4, 0.0));
    float toSun = dot(N.xz, sunH);
    float front = smoothstep(0.0, ${RW.frontSlope.toFixed(3)}, toSun), back = smoothstep(0.0, ${RW.frontSlope.toFixed(3)}, -toSun);
    float sunUp = smoothstep(0.02, 0.25, L.y);
    refracted += uFrontColor * front * ${RW.frontK.toFixed(3)} * sunUp * (0.35 + 0.65 * scatterWeight);
    refracted = mix(refracted, uDeepColor * 0.85, back * ${RW.backK.toFixed(3)} * (0.3 + 0.7 * scatterWeight));

    // ---- look 41: slope-integrated sky reflection: 4 stratified normals across the unresolved slope spread (σ = √α²),
    // Schlick Fresnel F0 0.02 per sample (no fixed 0.58 cap: grazing water mirrors the sky, capped only at ${RW.fresnelMax}) ----
    float sg = sqrt(a2);
    vec3 skyAcc = vec3(0.0); float Fm = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = (i == 0 ? vec2(0.7, 0.3) : (i == 1 ? vec2(-0.3, 0.7) : (i == 2 ? vec2(-0.7, -0.3) : vec2(0.3, -0.7)))) * sg;
      vec3 Ni = normalize(N + vec3(o.x, 0.0, o.y));
      float Fi = min(0.02 + 0.98 * pow(1.0 - clamp(dot(Ni, V), 0.0, 1.0), 5.0), ${RW.fresnelMax.toFixed(3)});
      skyAcc += rwSky(reflect(-V, Ni)) * Fi; Fm += Fi;
    }
    Fm *= 0.25;
    vec3 col = refracted * (1.0 - Fm) + skyAcc * 0.25;

    // ---- broad atmospheric sunset sheen: soft warm lift across all off-axis water ----
    // Uses the FLAT macroscale normal (0,1,0) so back-facing micro-facets never zero out the G term.
    // The broad α spreads the lobe across all wave-slope orientations seen from outside the sun path.
    {
      float broadA2 = uBroadRoughness * uBroadRoughness;
      float broadSpec = rwGGX(vec3(0.0, 1.0, 0.0), V, L, broadA2) * uBroadStrength * sunUp;
      col += uP_sunColor * broadSpec;
    }

    // ---- look 41: GGX sun specular (replaces the Blinn sheen + sparkle). Roughness = the unresolved slope variance, so
    // near facets give crisp HDR glints and far water a silky sheen. Added after tone mapping (below) as display-HDR,
    // so only these exceed bloom's 1.2 threshold.
    float glintHDR = rwGGX(N, V, L, a2) * uSunIntensity * sunUp;
    glintHDR = ${RW.glintPeak.toFixed(2)} * (1.0 - exp(-glintHDR / ${RW.glintPeak.toFixed(2)}));

    // ---- animated shoreline swash foam ----
    // look 38: two incommensurate samples (rotated 71°, 0.45 and 0.173 m⁻¹): one sample of the integer-frequency height
    // map is a lattice, and the foam threshold turned it into a dot grid over the whole shallow band
    float waveNoise = texture2D(tNormal, vWorldPos.xz * 0.45 + vec2(uTime * 0.04, -uTime * 0.03)).b * 0.55
                    + texture2D(tNormal, ROT71 * vWorldPos.xz * 0.173 + vec2(-uTime * 0.025, uTime * 0.035) + 0.37).b * 0.45;
    // look 38: thick follows the bed mesh's triangle facets near the waterline (a sawtooth contour); break it with
    // world-space noise at two scales (~±9 cm) before any threshold, so the foam feathers onto the wet sand
    float edgeN = texture2D(tNormal, ROT71 * vWorldPos.xz * 0.083 + vec2(0.13, uTime * 0.006)).b * 0.65
                + texture2D(tNormal, vWorldPos.xz * 0.29 - vec2(uTime * 0.01, 0.41)).b * 0.35;
    float thickN = max(thick + (edgeN - 0.5) * 0.18, 0.0);
    float swash = sin(thickN * 14.0 - uTime * 2.0 + waveNoise * 4.0) * 0.5 + 0.5;
    float shoreMask = 1.0 - smoothstep(0.0, uFoamWidth, thickN);
    float foam = shoreMask * smoothstep(0.42, 0.68, waveNoise * 0.7 + swash * 0.45);
    col = mix(col, vec3(0.96, 0.97, 0.98), foam * 0.65);

    // Soft shoreline alpha feathering (zero hard polygon edge on wet sand)
    float edgeAlpha = smoothstep(0.0, 0.12, max(thick, thickN));   // noise may only widen the feather, never cut holes   // look 38: wider, noise-broken (was 0.06 on raw thick: stair-steps)
    gl_FragColor = vec4(col, edgeAlpha);

    #include <tonemapping_fragment>
    gl_FragColor.rgb += uP_sunColor * glintHDR * (1.0 - foam) * edgeAlpha;   // look 41: HDR glint on top of the tone-mapped water
    #include <colorspace_fragment>
  }
`;

export function createRefractiveWater({
  renderer,
  scene,
  camera,
  normalMap,
  size = 4000,
  waterLevel = 0,
  absorb = new THREE.Vector3(...LOOK.depthWater.absorption),   // look 38: crisp, jewel-like, slightly less clear than look 36 (look 37: 0.54, 0.135, 0.165; look 36: 0.46, 0.095, 0.125). Mirrored in look.js depthWater.absorption
  shallowTint = rwTint(LOOK.depthWater.shallowTint),   // look 38 (look 37: #286e4c, look 36: #2a6b48). Mirrored in look.js depthWater
  midColor = rwTint(LOOK.depthWater.midTeal),      // look 38 (look 37: #0c7a72, look 36: #0a6e63)
  deepColor = new THREE.Color(LOOK.depthWater.deepEdge),     // look 38 (look 37: #053854, look 36: #042c40)
  causticStrength = 1.9,                     // look 38: env.js caustics.strength 1.2 x shallowBoost 1.35
  sssColor = new THREE.Color('#18e0cc'),
  sea = null,                                 // look 41: the sim's waves.js sea (createWaves); null = the static 10 kt JONSWAP list
  sunIntensity = RW.sunIntensity,
  broadRoughness = RW.broadRoughness,
  broadStrength = RW.broadStrength,
} = {}) {
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;

  const dbSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(dbSize.x, dbSize.y, {
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(dbSize.x, dbSize.y),
  });

  const uniforms = {
    tScene: { value: rt.texture },
    tDepth: { value: rt.depthTexture },
    tNormal: { value: normalMap },
    uResolution: { value: dbSize.clone() },
    uNear: { value: camera.near },
    uFar: { value: camera.far },
    uTime: { value: 0 },
    uWindSpeed: { value: 10.0 },
    uAbsorb: { value: absorb },
    uShallowTint: { value: shallowTint },
    uMidColor: { value: midColor },
    uDeepColor: { value: deepColor },
    uSSSColor: { value: sssColor },
    uRefractStrength: { value: 0.028 },
    uNormalStrength: { value: 0.24 },
    uNormalScale: { value: new THREE.Vector2(0.06, 0.15) },
    uBroadRoughness: { value: broadRoughness },
    uBroadStrength: { value: broadStrength },
    uFoamWidth: { value: 0.12 },   // look 38: a waterline band (0.35 m of water covered ~19 m of the gentle shelf in dots)
    uCausticStrength: { value: causticStrength },
    uSeaA: { value: Array.from({ length: NW }, () => new THREE.Vector4()) },   // look 41
    uSeaB: { value: Array.from({ length: NW }, () => new THREE.Vector4()) },
    uWaveTime: { value: 0 },
    uTailGain: { value: 1 },
    uSunIntensity: { value: sunIntensity },
    uFrontColor: { value: lin(RW.frontGlow) },
  };
  // wire in live palette uniforms (uP_skyHorizon/Mid/Zenith, uP_sunColor, uP_sunGlow, uFwSunDir, etc.)
  Object.assign(uniforms, PU);
  // look 41: without a live sea, the static 10 kt calm JONSWAP list (the same numbers waves.js uses)
  function fillStatic(windKt) {
    const g = chopScale(windKt);
    JONSWAP_SEA.forEach((c, i) => {
      if (i >= NW) return;
      uniforms.uSeaA.value[i].set(c.dx, c.dz, c.k, c.om);
      uniforms.uSeaB.value[i].set(c.a * g, SEA.choppiness * c.a * g, c.ph, c.lam);
    });
  }
  fillStatic(10);

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: true,
  });

  const geo = new THREE.PlaneGeometry(size, size, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = waterLevel;

  function update(time, windSpeed = 10.0, waveTime = time) {
    uniforms.uTime.value = time;
    uniforms.uWindSpeed.value = windSpeed;
    uniforms.uWaveTime.value = waveTime;   // look 41: the physics clock, so the normals ride the boat's waves
    uniforms.uTailGain.value = chopScale(windSpeed);
    if (sea && typeof sea.fillUniforms === 'function') sea.fillUniforms(uniforms.uSeaA.value, uniforms.uSeaB.value); else fillStatic(windSpeed);
    uniforms.uNear.value = camera.near;
    uniforms.uFar.value = camera.far;

    mesh.visible = false;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(prev);
    mesh.visible = true;
  }

  function resize() {
    renderer.getDrawingBufferSize(dbSize);
    rt.setSize(dbSize.x, dbSize.y);
    uniforms.uResolution.value.copy(dbSize);
  }

  return { mesh, material, uniforms, update, resize, renderTarget: rt };
}

// Patches a MeshStandardMaterial (lakebed/rocks) with crisp, warm, depth-faded caustics.
export function addCaustics(material, {
  texture,
  waterLevel = 0,
  scale = 0.35,
  intensity = 0.42,   // look 36 (look 35: 0.38)
  fadePerMetre = 0.26,
} = {}) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const causticUniforms = {
    tCaustic: { value: texture },
    uTime: { value: 0 },
    uWaterLevel: { value: waterLevel },
    uCausticScale: { value: scale },
    uCausticIntensity: { value: intensity },
    uCausticFade: { value: fadePerMetre },
  };
  material.userData.causticUniforms = causticUniforms;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, causticUniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCWorld;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvCWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vCWorld;
         uniform sampler2D tCaustic;
         uniform float uTime, uWaterLevel, uCausticScale, uCausticIntensity, uCausticFade;
         float causticAt(vec2 p) {
           vec2 a = p + vec2( uTime * 0.028,  uTime * 0.018);
           vec2 b = p * 1.37 + vec2(-uTime * 0.022, uTime * 0.032);
           return min(texture2D(tCaustic, a).r, texture2D(tCaustic, b).r);
         }`
      )
      .replace(
        '#include <aomap_fragment>',
        `{
           float below = uWaterLevel - vCWorld.y;
           if (below > 0.0) {
             vec2 p = vCWorld.xz * uCausticScale;
             vec3 c = vec3(causticAt(p), causticAt(p + 0.0035), causticAt(p + 0.007));
             c = pow(c, vec3(2.8)) * vec3(1.0, 0.95, 0.82); // thin, warm sunlit filaments
             float fade = exp(-below * uCausticFade) * smoothstep(0.0, 0.25, below);
             reflectedLight.directDiffuse += diffuseColor.rgb * c * uCausticIntensity * fade;
           }
         }
         #include <aomap_fragment>`
      );
  };
  material.needsUpdate = true;
  return causticUniforms;
}
