# Handoff: Boat Studio + boat-pipeline changes (2026-12-04)

Supersedes the older HANDOFF.md for anything about boats.

## What exists now
- **Boat Studio** is a local web app at `http://localhost:4175`. Start it with `boat-studio.bat` (or `python tools/boat-studio/server.py`). It's also in `.claude/launch.json` as `boat-studio`.
  - The flow: type a boat name → Generate → live 4-stage progress (SSE) → Three.js preview with wireframe, pivot-axes and waterline toggles → library sidebar (view, download `.glb`/`.blend`, delete).
- It's **Python standard library only, no Node** (Node isn't installed and the repo has no package.json). Don't add Node, Express or a package.json.
- The server runs the existing pipeline as a subprocess: `scripts/boat-pipeline/add_boat.py <name> --auto [--no-ai] [--image f] [--mesh f]`. The pipeline prints `@@EVENT {json}` lines, and the server streams them to the UI.

## Conventions (kept on purpose)
- Output goes to `assets/models/boats/<slug>/model.glb` (Draco) plus `master.blend` (textures packed). The registry is `assets/models/boats/manifest.json`.
- The model frame is the sim's: **+X bow, +Y up, +Z starboard, waterline at Y=0.** The `public/models` paths and -Z bow frame were rejected.
- The sim loads boats through the existing `boatAssetLoader.js` (root), which returns `{ root, hull, pivots, spec, ... }`. No new loader was added.
- Manifest entries now also carry `blendPath`, `meshSource` (`parametric` | `ai` | `mesh`), `reference` (the photo's URL and source, and the background-removal method) and `lookup` (the Wikipedia title and URL).

## Pipeline changes (`scripts/boat-pipeline/`)
- `web_lookup.py` (new):
  - Wikipedia and Wikidata spec lookup with sanity checks on the parsed values.
  - A built-in class table for Hobie 14/16, Moth, 49er and Optimist. AC75, AC50 and Laser stay as `specs/*.json` presets.
  - Reference photo search: the Wikipedia lead image first, then Wikimedia Commons, then DuckDuckGo.
  - Background removal: `rembg` if installed, otherwise a built-in border flood-fill. With the built-in method, the image-to-3D models get `ref_input.png` (the plain photo cropped square around the boat) so they run their own background removal.
- `1_resolve_spec.py`: `run(..., web=True)` uses the web lookup and class table when there's no preset.
- `2_fetch_mesh.py`: adds the Hugging Face chain through `gradio_client`.
  - It tries `trellis-community/TRELLIS`, then `JeffreyXiang/TRELLIS`, `microsoft/TRELLIS.2`, `tencent/Hunyuan3D-2.1` and `tencent/Hunyuan3D-2`.
  - It reads each Space's endpoints at runtime and tries each generate endpoint in turn.
  - After that come Meshy/Tripo (if keys are set), then the parametric hull. It never crashes.
- `3_blender_prep.py` adds three things:
  - `drop_debris()` removes loose fragments.
  - `trim_to_rig()` is a safety net for AI meshes with background fused to the hull: it scales from mast height and trims to roughly LOA × beam.
  - Textures are packed and the `.blend` is saved compressed.
- `4_register_boat.py`: copies `master.blend` and takes extra manifest fields.
- `common.py`: adds `event()`.
- `add_boat.py`: adds the `--auto` and `--no-ai` flags and emits the stage events.

## Render & Critique Safeguards

- **Separate Hull-Only vs. Full-Rig Framing:** In `tools/render_sheet.py`, compute the bounding box for `side.png`, `bow.png`, `stern.png`, and `top.png` using **only the hull, frame, and appendages** (temporarily excluding tall masts/sails from the bounding-box math) so the hull always fills the frame. Only include the full mast in a dedicated `full_rig_iso.png`.
- **Check Clearance & Curves Explicitly:** During self-critique, explicitly verify:
  1. **Sheerline vs. Keel:** Confirm whether the reference boat has a flat sheerline or curved rocker, and do not leave curved decks flat.
  2. **Structural Gaps:** Check vertical clearance (e.g., pylon height, bridge-deck clearance, foil-arm gap) against the side-view reference photo.
  3. **Symmetry Check:** Compare the bow/stern orthographic renders directly against reference cross-sections to verify whether hulls should be symmetrical or asymmetrical.

## Setup on a new machine
- Python 3.10 or newer, then `pip install gradio_client`. `rembg` is optional.
- Blender 5.x: set `BLENDER_PATH` in `.env` (default `D:\Blender\blender.exe`).
- Copy `.env.example` to `.env`. Fill in `HF_TOKEN` (free, read access) for real Hugging Face quota. `HF_SPACES` and `HF_TIMEOUT_MIN=12` are optional.
- The game itself is `start-sim.bat` (port 8141). Three.js loads from a CDN.

## Known state / limits
- Without `HF_TOKEN`, the free GPU tier refuses TRELLIS and Hunyuan textured runs (over the GPU-time cap or out of quota). Only Hunyuan3D-2.1 `/shape_generation` (untextured) works, and the daily quota runs out after about 2 runs.
- The textured AI path is **unverified**.
- The current `laser-dinghy` entry is the parametric fallback.
- AC75 and AC50 have no `master.blend` until they're regenerated.
- The end-to-end UI test passed with zero console errors and pivot axes rendering.

## Next step
Add `HF_TOKEN` to `.env`, regenerate "Laser Dinghy", and check that the textured AI mesh comes out with the right orientation and scale.
