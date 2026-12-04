# Look pass 01: bugs and setup (2026-11-30)

Backups of the files this pass changed: `_backup-pre-look01/`.

## What changed
- **One app, one canvas, one UI.** `start()` in a browser now hands back the running app if it is called a second
  time (the module loaded twice, or a host page re-running the script), and clears any stray canvas in `#stage`
  before adding its own. `createUI()` takes down a UI already living in `#ui` (listeners, timers, markup) before
  building, so only one HUD and one set of camera buttons can exist. In the code the UI was already built once with
  `innerHTML`, so the doubled HUD in the screenshot is most likely two app instances (two sims, hence the different
  values); the guard covers that and any re-mount.
- **Canvas fills the window.** Resize now also runs on `visualViewport` resize, `orientationchange`, a
  `ResizeObserver` on `#stage`, and a per-frame size/DPR check, and it re-applies the pixel-ratio cap when the DPR
  changes. Each resize updates `renderer.setSize`, both cameras' aspect + projection, and the post composer.
- **Overlapping "LIFT / WEIGHT" / "VENT" label:** fixed by the reviewer fix list (its HUD step 4), reused here.
- **Screenshot views.** `?view=a|b|c|d|d2` (and keys 1–5 with `?dev`, 0 to let it run): sets the time of day, runs
  the takeoff demo on J foils for a fixed time (deterministic 120 Hz physics; A/D = Displacement at 4 s,
  B/C/D2 = Liftoff at 19 s), parks the camera at a fixed pose relative to the boat (`LOOK.views`; C uses the Foil
  camera's own pose), pins the cloud drift and freezes time. The URL form waits for the sky, terrain, shadows and
  post to load first. A node test checks that two runs with different histories give the same frame.
- **`look.js`** exports `LOOK`, with every later pass's tunables in commented sections.
- **Perf meter** (`devtools.js`): fps, frame ms (worst), draw calls, triangles, geometries, textures, programs, pixel
  ratio, tier, anything the frame guard dropped. Shows with `?dev`, `?perf` or `?debug`. `renderer.info` no longer
  auto-resets per render, so the numbers cover the whole frame (both passes, planar, shadows, post).
- **Pixel ratio cap:** already `min(devicePixelRatio, 2)` desktop / 1.5 mobile in `quality.js`; kept.

## Unverified (needs a real browser and GPU)
- That the doubled HUD and the edge strip are gone on the artifact page (no browser here to reproduce them).
- fps / draw calls; the views' framing (poses were picked from code, not from a screenshot).
- Baseline screenshots: only CPU previews here (`tests/_preview_render.mjs`, which does not run the real shaders).
  Real A–D baselines: open the page with `?view=a` … `?view=d` and screenshot.
