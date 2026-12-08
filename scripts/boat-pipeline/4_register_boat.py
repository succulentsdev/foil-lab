"""Stage 4: copy the final .glb to assets/models/boats/<slug>/model.glb and upsert assets/models/boats/manifest.json.

Manifest entries carry slug, name, classId (the BOAT_CLASSES id whose procedural hull the glb replaces, or null),
modelPath (relative to assets/), spec and pivots (metres, sim frame +X bow / +Y up / +Z stbd, waterline at Y 0).
boatAssetLoader.js reads it at runtime.
"""
import shutil
from datetime import datetime, timezone
from pathlib import Path

from common import BOATS_OUT, log, read_json, write_json

MAX_BYTES = 2 * 1024 * 1024


def run(spec: dict, final_glb: Path, prep: dict, blend: Path | None = None, extra: dict | None = None):
    slug = spec["slug"]
    dest = BOATS_OUT / slug / "model.glb"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(final_glb, dest)
    blend_rel = None
    if blend and Path(blend).is_file():   # packed master .blend next to the glb (Unity / later re-export)
        shutil.copyfile(blend, dest.parent / "master.blend")
        blend_rel = f"models/boats/{slug}/master.blend"
    size = dest.stat().st_size
    if size > MAX_BYTES:
        log(f"warning: {dest.name} is {size / 1048576:.2f} MB (over 2 MB); consider a lower TRI_TARGET or smaller textures")
    mf = BOATS_OUT / "manifest.json"
    manifest = read_json(mf) if mf.is_file() else {}
    manifest.setdefault("_readme", "Written by scripts/boat-pipeline (add-boat). Frame: +X bow, +Y up, +Z starboard, "
                                   "waterline at Y 0. classId: the procedural class hull this glb replaces in the sim.")
    boats = manifest.setdefault("boats", {})
    boats[slug] = {
        "slug": slug, "name": spec["name"], "classId": spec.get("classId"),
        "modelPath": f"models/boats/{slug}/model.glb",
        **({"blendPath": blend_rel} if blend_rel else {}),
        **(extra or {}),
        "spec": {k: v for k, v in spec.items() if k not in ("pivots", "hull", "lines", "deckRecess", "bustle", "crossbeams", "pod", "prod", "nets", "slabs", "sidePockets", "blisters", "appendages", "colors", "replace") and not k.startswith("_")},
        **({"replace": spec["replace"]} if spec.get("replace") else {}),
        "pivots": prep.get("pivots", {}),
        "bytes": size, "tris": prep.get("tris"),
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    write_json(mf, manifest)
    log(f"registered {slug}: {dest.relative_to(BOATS_OUT.parent.parent.parent)} ({size / 1024:.0f} KB, {prep.get('tris')} tris)")
    return dest, size
