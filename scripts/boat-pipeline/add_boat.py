"""add-boat: boat name -> spec -> raw mesh -> Blender prep -> assets/models/boats/<slug>/model.glb + manifest.

  add-boat "Laser Dinghy"
  add-boat "AC75" --mesh raw\\ac75.glb --bow -y --inspect
  add-boat "Nacra 17" --loa 5.25 --beam 2.59 --type foiling_catamaran --image https://.../side.jpg

(add-boat.bat in the project root runs this with py / python.)
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import PIPE, event, find_blender, load_env, log, stage  # noqa: E402


def main():
    p = argparse.ArgumentParser(prog="add-boat", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("name")
    p.add_argument("--mesh", help="local .glb/.gltf/.stl/.obj/.fbx (skips download / AI / parametric)")
    p.add_argument("--image", help="hull reference image (URL or file) for Meshy / Tripo image-to-3D")
    p.add_argument("--inspect", action="store_true", help="open the processed scene in the Blender GUI afterwards")
    p.add_argument("--bow", default=None, choices=["auto", "+x", "-x", "+y", "-y"], help="bow direction of the raw mesh (Blender axes, after import)")
    p.add_argument("--up", default=None, choices=["auto", "z", "y"], help="up axis of the raw mesh after import")
    p.add_argument("--auto", action="store_true", help="web spec lookup + reference image search + free HF image-to-3D (Boat Studio mode)")
    p.add_argument("--no-ai", action="store_true", help="with --auto: skip Hugging Face Spaces (reference only, parametric hull)")
    p.add_argument("--type", choices=["monohull", "catamaran", "foiling_monohull", "foiling_catamaran"])
    for k in ("loa", "beam", "mastHeight", "draft", "waterlineOffsetY"):
        p.add_argument(f"--{k}", type=float)
    a = p.parse_args()
    load_env()
    blender = find_blender()

    event("stage", n=1, state="running", label="Spec & reference")
    spec, work = stage("1_resolve_spec.py").run(a.name, {k: getattr(a, k) for k in ("type", "loa", "beam", "mastHeight", "draft", "waterlineOffsetY")}, web=a.auto)
    image, ref = a.image, {}
    if a.auto and not a.mesh and not a.image:
        import web_lookup
        refp, ref = web_lookup.fetch_reference(spec["name"], work, (spec.get("_lookup") or {}).get("leadImage"), spec)
        image = str(refp) if refp else None
    event("spec", slug=spec["slug"], spec={k: v for k, v in spec.items() if k not in ("lines", "hull", "deckRecess", "crossbeams", "colors", "bustle")},
          ref=ref, refPath=f"work/{spec['slug']}/ref.png" if ref and (work / "ref.png").is_file() else None)
    event("stage", n=1, state="done")

    event("stage", n=2, state="running", label="Image-to-3D")
    raw, hints = stage("2_fetch_mesh.py").run(spec, work, mesh=a.mesh, image=image, ai=a.auto and not a.no_ai)
    event("stage", n=2, state="done", source="parametric" if "parametric" in raw.name else raw.name)
    event("stage", n=3, state="running", label="Blender prep")

    final, blend = work / "final.glb", work / "prep.blend"
    cmd = [blender, "--background", "--factory-startup", "--python", str(PIPE / "3_blender_prep.py"), "--",
           "--input", str(raw), "--spec", str(work / "boat-spec.json"), "--output", str(final), "--blend", str(blend),
           "--bow", a.bow or hints.get("bow", "auto"), "--up", a.up or hints.get("up", "auto"),
           "--frame", hints.get("frame", "auto") if not (a.bow or a.up) else "auto"]
    log("blender: prep + Draco export (headless)")
    r = subprocess.run(cmd, capture_output=True, text=True)
    (work / "blender.log").write_text(r.stdout + "\n--- stderr ---\n" + r.stderr, encoding="utf-8")
    line = next((l for l in r.stdout.splitlines() if l.startswith("PREP_RESULT ")), None)
    if r.returncode != 0 or not line or not final.is_file():
        raise SystemExit(f"add-boat: Blender prep failed (see {work / 'blender.log'})\n{r.stdout[-2500:]}\n{r.stderr[-2500:]}")
    prep = json.loads(line[len("PREP_RESULT "):])
    log(f"blender: bow {prep['bow']}, scale {prep['scale']}, tris {prep['trisIn']} -> {prep['tris']}, size {prep['size']} m")

    event("stage", n=3, state="done", tris=prep["tris"], size=prep["size"])
    event("stage", n=4, state="running", label="Register")
    src = "parametric" if "parametric" in raw.name else ("ai" if raw.name.startswith("raw") and a.auto and not a.mesh else "mesh")
    extra = {"meshSource": src, **({"reference": ref} if ref else {}), **({"lookup": spec["_lookup"]} if spec.get("_lookup") else {})}
    dest, size = stage("4_register_boat.py").run(spec, final, prep, blend=blend, extra=extra)
    event("stage", n=4, state="done")
    event("result", slug=spec["slug"], modelPath=f"models/boats/{spec['slug']}/model.glb")
    if a.inspect:
        subprocess.Popen([blender, str(blend)])
        log(f"inspect: opened {blend} in Blender (re-export over {dest} by hand, or rerun with --bow/--up)")
    log("done")


if __name__ == "__main__":
    main()
