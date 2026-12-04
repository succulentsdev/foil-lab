# Look 41: spectral surface normals and GGX glints for refractiveWater.js (`?water=refractive`)

Grant's 17:00 request. It stays on WebGL2, and the refraction, underwater flora and boat path are untouched.

Read first: `threejs-spectral-ocean/SKILL.md` and `threejs-water-optics/SKILL.md`. There is no `.claude/skills/` folder; these are the copies in the project root.

## 1. Surface normals: 28 spectral waves plus capillaries (refractiveWater.js `seaNormal`)
- **The route taken.** Grant allowed either a ping-pong FFT or a 24–32 wave JONSWAP spectrum. This uses the JONSWAP option, so the shading uses the very waves the physics uses. That matches the water-optics rule that normal motion must agree with the crests. The surface is normal-only: a flat plane, as before.
- **Resolved band:** the sim's own 14 JONSWAP waves (10 → 0.8 m, look 40).
  - `waves.js` `fillUniforms` feeds them every frame.
  - They run on the physics clock `S.t`, so the shading moves with the crests the hulls and foils ride.
- **Tail band:** 14 more JONSWAP waves from 0.8 m down to 8 cm.
  - Capillary-gravity dispersion ω² = gk + (σ/ρ)k³.
  - A broad cos^(2·1.5) spread around the NW, and seeded phases (seed 41).
  - The amplitudes come from the same 10 kt / 8 km spectrum and scale with `chopScale(wind)`.
- **Capillary layer:** two domain-warped gradient-noise octaves at 4.1 cm and 1.9 cm. They drift with the wind and fade out between 8 and 30 m from the camera.
- **Result:** 28 analytic waves at irrational wavelengths, so there are no parallel bands and no tile at any distance.
- **Filtering:**
  - Every band fades by its pixel footprint (`fwidth` of world xz, which includes the grazing stretch).
  - The lost slope variance, plus the unresolved rest of Cox–Munk (0.003 + 0.00512·U), becomes the GGX roughness α².
  - At 10 kt: resolved 0.013 + tail 0.015 = 0.028, against Cox–Munk's 0.029.

## 2. GGX specular and grazing contrast
- **GGX sun specular** (`rwGGX`: Trowbridge–Reitz D, Smith–Schlick G, Schlick F with F0 0.02) replaces the Blinn `pow(N·H, 64 / 480)` pair.
  - α² is the unresolved slope variance, so near facets give crisp glints and far water a silky sheen.
  - It is soft-clipped at 5 and added after tone mapping as display HDR, so these glints alone exceed bloom's 1.2 threshold (look 40).
- **Sky reflection** is integrated over 4 stratified normals across the unresolved slope spread.
  - Each sample uses Schlick Fresnel, capped at 0.9 only at the horizon.
  - The old fixed 0.58 cap is gone, so grazing water mirrors the azure sky.
- **Wave fronts and backs:**
  - A slope toward the sun (a sunlit front) gets a turquoise-emerald subsurface glow (#1fae96 × 0.22).
  - A slope away from the sun (a shaded back) pulls the body 32 % toward the deep sapphire-teal, where the sky reflection dominates.

## app.js
- In the refractive-water setup, the normal-map recipe's local `waves` array is renamed `nmWaves`. It hid the sim's sea.
- The sea is passed in as `sea: waves`.
- `refr.update(time, windKt, S.t)` now passes the physics clock.

The old normal map (`tNormal`) is still used, but only as noise for the caustic warp and the shore foam.

## Not verified
- No GPU was used and nothing was looked at. The generated fragment shader, from loading through a stand-in for three.js, has balanced brackets, no `undefined`, and helpers declared before use.
- **GLSL compile risk:** the `const vec4 RW_TA[14] = vec4[14](…)` array constructors need GLSL ES 3.00. That is what three r160 uses for a ShaderMaterial on WebGL2; a WebGL1 context would fail.
- **Cost:** 28 sin/cos waves, 2 capillary noise octaves, 4 sky samples and GGX per water pixel. On a phone this may cost frame rate. There is no low-tier variant yet.
