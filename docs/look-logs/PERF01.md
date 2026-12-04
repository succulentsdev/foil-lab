# Perf 01 — background overhead (trees, far hills, shadows, reflection, far plane)

Tunables: `LOOK.perf` in look.js.

- 3D trees only within 350 m of the course line (NIC spit to Tubbs). The kept trees keep their exact positions, sizes and tints (the generator still draws every random number). 'high': 34000 → 2074 trees; 'low': 3500 → 544.
- Far ridge clumps off (`ridgeTrees: false`, up to 40000 instances before). Forested terrain past 350–700 m from the camera blends 55 % toward a dark conifer canopy #22382a, mottled by the existing canopy noise.
- 220–350 m from the course: a 6-triangle cone crown LOD (was skirt / hero trees).
- Trees split into ≤ 4 chunks per set along the course line (≥ 250 trees each), each with its own bounding sphere, frustum-culled. 'high': 13 tree meshes (was 40+ tiles), ≤ 13 tree draws per pass from the course.
- Shadows: trees cast + receive only within 180 m of the course (was hero + 400 m). Landmark props whose nearest point is > 180 m from the course: castShadow and receiveShadow off.
- Planar reflection: landmark props > 350 m from the course (except the Resort) are hidden for the reflection render; hero trees are drawn there with the skirt crown (proxy geometry swap). Done with the existing per-pass hide list, not camera.layers, because these objects share layers 0 + 1 with the far pass (layers can only add, not subtract). Reflection camera far stays 60 km (no cut line).
- Far pass camera.far: 90 km → 1.15 × the farthest ground (land or lake) visible from 120 m above the course, ≥ 6 km (≈ 33 km on this DEM). Sky and stars draw at z = w, so they are unaffected; fog unchanged (nothing visible is clipped).
- Terrain triangles on 'high': ~3.07 M → 0.89 M (trees 293 k).
