"""Stage 2: get a raw hull mesh into work/<slug>/, three tiers so the pipeline never stalls:

1. --mesh <file>: copy a local .glb/.gltf/.stl/.obj/.fbx.
2. --image <url|file> with MESHY_API_KEY or TRIPO_API_KEY in .env: image-to-3D, poll, download raw.glb.
   (No automatic image search: pass a clean side or 3/4 view of the hull with --image.)
3. Otherwise: Blender builds a parametric proxy hull from boat-spec.json (parametric_hull.py).

Returns (raw_path, hints); hints tell stage 3 the source orientation when it is known.
"""
import base64
import json
import mimetypes
import os
import shutil
import subprocess
import time
import urllib.request
import uuid
from pathlib import Path

from common import PIPE, find_blender, log

MESH_EXT = {".glb", ".gltf", ".stl", ".obj", ".fbx"}
POLL_S, TIMEOUT_S = 8, 15 * 60


def _req(url, method="GET", key=None, body=None, headers=None):
    h = {"User-Agent": "boat-pipeline/1.0", **(headers or {})}
    if key:
        h["Authorization"] = f"Bearer {key}"
    data = body
    if isinstance(body, (dict, list)):
        data, h["Content-Type"] = json.dumps(body).encode(), "application/json"
    with urllib.request.urlopen(urllib.request.Request(url, data=data, method=method, headers=h), timeout=120) as r:
        raw = r.read()
    return json.loads(raw) if raw[:1] in (b"{", b"[") else raw


def _download(url, dest: Path):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "boat-pipeline/1.0"}), timeout=300) as r:
        dest.write_bytes(r.read())
    return dest


def _poll(fetch, done, failed, label):
    t0 = time.time()
    while time.time() - t0 < TIMEOUT_S:
        st = fetch()
        if done(st):
            return st
        if failed(st):
            raise RuntimeError(f"{label} task failed: {json.dumps(st)[:400]}")
        time.sleep(POLL_S)
    raise RuntimeError(f"{label} task timed out after {TIMEOUT_S // 60} min")


def _image_data_uri(path: Path):
    mime = mimetypes.guess_type(path.name)[0] or "image/png"
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def meshy(image: str, key: str, dest: Path):
    base = "https://api.meshy.ai/openapi/v1/image-to-3d"
    img = image if image.startswith("http") else _image_data_uri(Path(image))
    task = _req(base, "POST", key, {"image_url": img, "enable_pbr": True, "should_remesh": True,
                                    "target_polycount": 30000, "topology": "triangle"})["result"]
    log(f"meshy: task {task}, polling")
    st = _poll(lambda: _req(f"{base}/{task}", key=key), lambda s: s.get("status") == "SUCCEEDED",
               lambda s: s.get("status") in ("FAILED", "CANCELED", "EXPIRED"), "meshy")
    return _download(st["model_urls"]["glb"], dest)


def tripo(image: str, key: str, dest: Path):
    base = "https://api.tripo3d.ai/v2/openapi"
    if image.startswith("http"):
        ext = Path(image.split("?")[0]).suffix.lstrip(".").lower() or "jpg"
        file = {"type": "jpg" if ext == "jpeg" else ext, "url": image}
    else:
        p, bnd = Path(image), uuid.uuid4().hex
        body = (f"--{bnd}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{p.name}\"\r\n"
                f"Content-Type: {mimetypes.guess_type(p.name)[0] or 'image/png'}\r\n\r\n").encode() + p.read_bytes() + f"\r\n--{bnd}--\r\n".encode()
        up = _req(f"{base}/upload", "POST", key, body, {"Content-Type": f"multipart/form-data; boundary={bnd}"})
        ext = p.suffix.lstrip(".").lower()
        file = {"type": "jpg" if ext == "jpeg" else ext, "file_token": up["data"]["image_token"]}
    task = _req(f"{base}/task", "POST", key, {"type": "image_to_model", "file": file})["data"]["task_id"]
    log(f"tripo: task {task}, polling")
    st = _poll(lambda: _req(f"{base}/task/{task}", key=key)["data"], lambda s: s.get("status") == "success",
               lambda s: s.get("status") in ("failed", "cancelled", "banned", "expired", "unknown"), "tripo")
    out = st.get("output") or {}
    res = st.get("result") or {}
    url = out.get("pbr_model") or out.get("model") or (res.get("pbr_model") or {}).get("url") or (res.get("model") or {}).get("url")
    if not url:
        raise RuntimeError(f"tripo: no model URL in {json.dumps(st)[:400]}")
    return _download(url, dest)


# ---- free open-source image-to-3D on Hugging Face Spaces (gradio_client; HF_TOKEN optional) -----------------------
HF_SPACES = ["trellis-community/TRELLIS", "JeffreyXiang/TRELLIS", "microsoft/TRELLIS.2", "tencent/Hunyuan3D-2.1", "tencent/Hunyuan3D-2"]
# tried in order within a Space; on failure (e.g. textured run over the anonymous ZeroGPU limit) the next one runs
GEN_EPS = ["/generate_and_extract_glb", "/image_to_3d", "/start_generation", "/generation_all", "/shape_generation", "/generate", "/run"]
EXTRACT_EPS = ["/extract_glb", "/generate_glb", "/extract_model"]


def _walk_files(x, out):
    if isinstance(x, str):
        out.append(x)
    elif isinstance(x, dict):
        for k in ("path", "value", "name", "url"):
            if isinstance(x.get(k), str):
                out.append(x[k])
        for v in x.values():
            if isinstance(v, (list, tuple, dict)):
                _walk_files(v, out)
    elif isinstance(x, (list, tuple)):
        for v in x:
            _walk_files(v, out)
    return out


def _glb_in(result):
    files = [f for f in _walk_files(result, []) if f.lower().split("?")[0].endswith(".glb")]
    tex = [f for f in files if "textur" in f.lower() or "pbr" in f.lower()]
    return (tex or files or [None])[-1]


def _hf_call(client, eps, ep, image, deadline, label):
    """Fill an endpoint's inputs by name: image params get the file, the rest keep the Space's defaults."""
    from gradio_client import handle_file
    kw, used_image = {}, False
    for p in eps[ep].get("parameters", []):
        name, comp = p.get("parameter_name"), (p.get("component") or "").lower()
        if comp == "image" and not used_image:
            kw[name], used_image = handle_file(str(image)), True
        elif p.get("parameter_has_default"):
            kw[name] = p.get("parameter_default")
        elif comp == "gallery":
            kw[name] = []
        elif comp == "checkbox":
            kw[name] = False
        else:
            kw[name] = None
    job = client.submit(api_name=ep, **kw)
    last = 0.0
    while not job.done():
        if time.time() > deadline:
            job.cancel()
            raise TimeoutError(f"{label}{ep} still queued/running at the time limit")
        if time.time() - last > 20:
            st = job.status()
            rank = f", queue {st.rank}/{st.queue_size}" if getattr(st, "rank", None) is not None else ""
            log(f"hf: {label}{ep} {getattr(st.code, 'name', st.code)}{rank}")
            last = time.time()
        time.sleep(2)
    return job.result()


def hf_space(space: str, image: Path, dest: Path, token: str | None):
    from gradio_client import Client
    try:
        client = Client(space, token=token or None, verbose=False)
    except TypeError:   # older gradio_client
        client = Client(space, hf_token=token or None, verbose=False)
    eps = client.view_api(return_format="dict", print_info=False).get("named_endpoints", {})
    log(f"hf: {space} endpoints: {', '.join(eps)}")
    gens = [e for e in GEN_EPS if e in eps]
    if not gens:
        raise RuntimeError("no image-to-3D endpoint")
    deadline = time.time() + float(os.environ.get("HF_TIMEOUT_MIN", "12")) * 60
    if "/start_session" in eps:
        client.predict(api_name="/start_session")
    if "/preprocess_image" in eps:   # TRELLIS: background removal + crop, its output is what image_to_3d expects
        pre = _walk_files(_hf_call(client, eps, "/preprocess_image", image, deadline, space), [])
        image = next((Path(f) for f in pre if Path(f).is_file()), image)
    glb, err = None, None
    for gen in gens:
        try:
            res = _hf_call(client, eps, gen, image, deadline, space)
            glb = _glb_in(res)
            if not glb:
                ext = next((e for e in EXTRACT_EPS if e in eps), None)
                if ext:
                    glb = _glb_in(_hf_call(client, eps, ext, image, deadline, space))
            if glb:
                break
            err = f"no .glb in {gen} result ({str(res)[:160]})"
        except TimeoutError:
            raise
        except Exception as e:
            err = f"{gen}: {str(e).splitlines()[0][:200] if str(e) else type(e).__name__}"
            log(f"hf: {space} {err}")
    if not glb:
        raise RuntimeError(err or "no .glb")
    if glb.startswith("http"):
        return _download(glb, dest)
    shutil.copyfile(glb, dest)
    return dest


def hf_chain(image: Path, work: Path):
    try:
        import gradio_client  # noqa: F401
    except ImportError:
        log("hf: gradio_client not installed (pip install gradio_client); skipping Hugging Face Spaces")
        return None
    spaces = [s.strip() for s in os.environ.get("HF_SPACES", "").split(",") if s.strip()] or HF_SPACES
    token = os.environ.get("HF_TOKEN") or None
    for sp in spaces:
        try:
            log(f"hf: trying {sp}")
            out = hf_space(sp, image, work / "raw.glb", token)
            if out.is_file() and out.stat().st_size > 1000:
                log(f"hf: {sp} -> {out.name} ({out.stat().st_size // 1024} KB)")
                return out
        except Exception as e:
            log(f"hf: {sp} failed ({str(e).splitlines()[0][:200] if str(e) else type(e).__name__})")
    return None


def parametric(spec_path: Path, work: Path):
    out = work / "raw_parametric.glb"
    cmd = [find_blender(), "--background", "--factory-startup", "--python", str(PIPE / "parametric_hull.py"),
           "--", "--spec", str(spec_path), "--output", str(out)]
    log("mesh: parametric proxy hull (Blender)")
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or not out.is_file():
        raise SystemExit(f"add-boat: parametric hull failed\n{r.stdout[-3000:]}\n{r.stderr[-3000:]}")
    return out


def run(spec: dict, work: Path, mesh: str | None = None, image: str | None = None, ai: bool = False):
    work.mkdir(parents=True, exist_ok=True)
    if mesh:
        src = Path(mesh).expanduser().resolve()
        if not src.is_file() or src.suffix.lower() not in MESH_EXT:
            raise SystemExit(f"add-boat: --mesh must be an existing {'/'.join(sorted(MESH_EXT))} file: {src}")
        dest = work / f"raw{src.suffix.lower()}"
        shutil.copyfile(src, dest)
        if src.suffix.lower() == ".gltf":   # copy sibling .bin / textures the .gltf points at
            for f in src.parent.iterdir():
                if f.is_file() and f != src and f.suffix.lower() in {".bin", ".png", ".jpg", ".jpeg", ".webp", ".ktx2"}:
                    shutil.copyfile(f, work / f.name)
        log(f"mesh: local {src.name}")
        return dest, {}
    if ai and image and Path(image).is_file():   # free HF Spaces first (TRELLIS -> Hunyuan3D), then paid keys, then parametric
        out = hf_chain(Path(image), work)
        if out:
            return out, {"up": "z"}   # glTF is Y-up -> Z-up after Blender import; a tall sail must not read as "up = length"
        log("mesh: Hugging Face Spaces unavailable / rate-limited")
    meshy_key, tripo_key = os.environ.get("MESHY_API_KEY"), os.environ.get("TRIPO_API_KEY")
    if image and (meshy_key or tripo_key):
        try:
            if meshy_key:
                return meshy(image, meshy_key, work / "raw_ai.glb"), {}
            return tripo(image, tripo_key, work / "raw_ai.glb"), {}
        except Exception as e:   # never stall: fall through to the parametric proxy
            log(f"mesh: image-to-3D failed ({e}); using the parametric proxy")
    elif meshy_key or tripo_key:
        log("mesh: API key set but no --image given; using the parametric proxy")
    return parametric(work / "boat-spec.json", work), {"bow": "+x", "up": "z", "frame": "final"}
