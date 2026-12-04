# Look 42: clean lakebed, lush green flora, crisp water

- look.js: kelp 1,600 tufts (5-7 blades, 0.9-2.2 m, depth 0.4-4.2 m) in forest #244d2a, emerald #346e38, olive #4d7a36 and moss #6b8f3a; eelgrass bushes 1,000 (0.7-1.2 m x 0.35-0.75 m), 55 % packed round kelp roots, 25 % on stones, root AO 0.45; coral count 0; granite palette neutral grey-brown; weed base #2d3e28 / #384328; sand stays #a89268.
- underwaterLife.js: kelp roots feed the bush placement (`kelpShare`). Sway still pinned at the root (aH = 0). Flora meshes keep their names, so env.tintUnderwater still draws them in the refraction pre-pass.
- waterOptics.js: lakebed rock colours are grey-brown granite (no ochre, rust or blue).
- refractiveWater.js: normal strength 0.24, caustics 18 % finer (0.68 -> 0.82) and strength 1.5 (was 1.62). Normal layers keep the 37 deg rotation (ROT37) and the 0.06 / 0.15 scales.
- Not run on a GPU. Tests: _water_optics, _wave_sync, _foil_behaviour pass.
