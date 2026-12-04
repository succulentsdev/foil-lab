"""Shared helpers for the add-boat pipeline (plain Python 3.10+, standard library only)."""
import importlib.util
import json
import os
import re
import shutil
import sys
from pathlib import Path

PIPE = Path(__file__).resolve().parent            # scripts/boat-pipeline
ROOT = PIPE.parent.parent                          # project root (served by tools/serve.py)
WORK = PIPE / "work"
SPECS = PIPE / "specs"
BOATS_OUT = ROOT / "assets" / "models" / "boats"   # served as assets/models/boats/...
DEFAULT_BLENDER = [r"D:\Blender\blender.exe", r"C:\Program Files\Blender Foundation\Blender\blender.exe"]


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def load_env() -> None:
    """Read KEY=VALUE lines from <root>/.env into os.environ (existing variables win)."""
    f = ROOT / ".env"
    if not f.is_file():
        return
    for line in f.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def find_blender() -> str:
    cand = [os.environ.get("BLENDER_PATH"), shutil.which("blender"), *DEFAULT_BLENDER]
    for c in cand:
        if c and Path(c).is_file():
            return c
    sys.exit("add-boat: Blender not found. Set BLENDER_PATH in .env (e.g. BLENDER_PATH=D:\\Blender\\blender.exe).")


def stage(filename: str):
    """Import a numbered stage script (1_resolve_spec.py ...) as a module."""
    p = PIPE / filename
    spec = importlib.util.spec_from_file_location(p.stem, p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read_json(p: Path):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def write_json(p: Path, data) -> None:
    Path(p).parent.mkdir(parents=True, exist_ok=True)
    Path(p).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def log(msg: str) -> None:
    print(f"[add-boat] {msg}", flush=True)


def event(kind: str, **data) -> None:
    """Machine-readable progress line for tools/boat-studio (ignored on the command line)."""
    print("@@EVENT " + json.dumps({"type": kind, **data}), flush=True)
