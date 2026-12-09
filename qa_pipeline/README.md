# qa_pipeline — boat_qa.py

Batch visual QA of the fleet's `.glb` boats: headless Blender renders 7 standard angles per boat, Pillow builds the
sheets. Needs Blender (4.2+ for EEVEE Next; 3.x / 5.x fall back to EEVEE or Cycles) and Python 3.9+ with Pillow
(`python -m pip install Pillow`). Blender is found from `--blender`, `BLENDER_PATH` (environment or the repo's `.env`,
as the boat pipeline uses), `blender` on PATH, or the usual install folders.

| Pipeline | Output |
|---|---|
| `--mode compare` | `output/compare/<boat>/<boat>_compare.png` (renders left, `references/<boat>/` photos right), `angles/01..07.png`, `<boat>_audit_template.md`; `output/compare/audit_manifest.json` for every boat audited so far |
| `--mode share` | `output/share/<boat>/<boat>_sheet.png` (2400×1600, angles 01–06 + dimensions header), `angles/01..07.png`; copies of every sheet in `output/share/_all_sheets/` |

Angles: 01 side (ortho), 02 bow (ortho), 03 stern (ortho), 04 3/4 bow (35°/15°), 05 3/4 stern (145°/28°),
06 top (ortho), all framed on the Hull & Foils BBox (vertices up to deck + 2.5 m), and 07 full rig 3/4 on the Full BBox.
Targets for the audit come from `assets/models/boats/manifest.json`; `boat_specs.json` overrides them and fixes framing
(`deck_z`, `bow`). Options: `--res`, `--jobs`, `--engine`, `--tolerance`, `--keep-raw` / `--reuse-renders`
(re-stitch without Blender), `--models-dir`; `python qa_pipeline/boat_qa.py -h` lists them all.

```
python qa_pipeline/boat_qa.py --mode compare --all
python qa_pipeline/boat_qa.py --mode share --all
python qa_pipeline/boat_qa.py --mode share --boat ac40
```
