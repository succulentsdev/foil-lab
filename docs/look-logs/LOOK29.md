# Look 29: less sky washout, brighter turquoise body

Water fragment shader and uniforms only. Physics, boat, sun specular and sparkle lobes untouched.

- Sky Fresnel `clamp(0.015 + 0.42(1 − N·V)^5.5, 0.015, 0.42)`, day and night; covers the sky IBL and the planar reflection together (planar is mixed into the sky sample before the Fresnel blend). Replaces look 28's 0.02/0.80/4 capped 0.78.
- Whole reflection (sky + planar) desaturated 25 % with Rec.601 luma before the blend. Replaces look 28's 10 % on the planar only.
- Blend stays `mix(body, refl, Fresnel)`; sun specular, GGX glints and the sparkle lobe are still added afterwards at output, unchanged.
- New `uShallowScatterColor` #16c4be; `uDeepScatterColor` #0a5882 (was #083b54). Volume = `mix(deep, shallow, exp(−d·0.16)) × (0.65 + 0.35·max(L.y, 0.15))`, used where the flat deep colour was.
- Absorption 0.38 / 0.062 / 0.040 (was 0.42 / 0.082 / 0.048).
- Caustic strength ×1.35 (2.2 → 2.97); caustics already stop at 6 m, so the boost covers exactly 0–6 m.

GPU look unverified.
