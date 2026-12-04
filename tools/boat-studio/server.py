"""Boat Studio: local web UI for the add-boat pipeline (scripts/boat-pipeline). Standard library only.

  boat-studio.bat            (or: python tools/boat-studio/server.py [port])  ->  http://localhost:4175

POST /api/generate {name, noAi?, image?: {name, b64}, mesh?: {name, b64}} -> {job}
GET  /api/jobs/<id>/events   SSE: {type: stage|spec|log|result|end, ...} (replays from the start on reconnect)
GET  /api/boats              assets/models/boats/manifest.json
DELETE /api/boats/<slug>     removes assets/models/boats/<slug>/ and its manifest entry
GET  /api/status             Blender / gradio_client / rembg / HF_TOKEN availability
Static: / -> ui/, /assets/models/boats/* (add ?dl=1 to download), /work/<slug>/ref*.png|jpg
"""
import base64
import importlib.util
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse, parse_qs

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PIPE = ROOT / "scripts" / "boat-pipeline"
BOATS = ROOT / "assets" / "models" / "boats"
WORK = PIPE / "work"
UI = HERE / "ui"
sys.path.insert(0, str(PIPE))
from common import find_blender, load_env, slugify  # noqa: E402

JOBS = {}
LOCK = threading.Lock()   # one pipeline run at a time (Blender + HF quotas)


class Job:
    def __init__(self, name):
        self.id, self.name, self.events, self.done = uuid.uuid4().hex[:10], name, [], False
        self.cv = threading.Condition()

    def push(self, ev):
        with self.cv:
            self.events.append(ev)
            self.cv.notify_all()


def run_job(job: Job, args: list):
    with LOCK:
        cmd = [sys.executable, "-u", str(PIPE / "add_boat.py"), job.name, "--auto", *args]
        job.push({"type": "log", "line": "$ add_boat " + " ".join([json.dumps(job.name), "--auto", *args])})
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        try:
            p = subprocess.Popen(cmd, cwd=str(PIPE), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                 encoding="utf-8", errors="replace", env=env)
            for line in p.stdout:
                line = line.rstrip("\n")
                if line.startswith("@@EVENT "):
                    try:
                        job.push(json.loads(line[8:]))
                        continue
                    except ValueError:
                        pass
                if line.strip():
                    job.push({"type": "log", "line": line})
            code = p.wait()
        except Exception as e:
            job.push({"type": "log", "line": f"studio: failed to start pipeline ({e})"})
            code = -1
        job.done = True
        job.push({"type": "end", "code": code})


def status():
    try:
        blender = find_blender()
    except SystemExit:
        blender = None
    has = lambda m: importlib.util.find_spec(m) is not None
    return {"blender": blender, "gradio_client": has("gradio_client"), "rembg": has("rembg"),
            "hfToken": bool(os.environ.get("HF_TOKEN")), "busy": LOCK.locked()}


def read_manifest():
    f = BOATS / "manifest.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {"boats": {}}


def safe_under(base: Path, rel: str):
    p = (base / unquote(rel)).resolve()
    return p if p.is_file() and base.resolve() in p.parents else None


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        pass

    def send(self, code, body=b"", ctype="application/json", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def file(self, p: Path, download=False):
        if not p:
            return self.send(404, {"error": "not found"})
        ctype = {".glb": "model/gltf-binary", ".js": "text/javascript", ".blend": "application/octet-stream"}.get(
            p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        extra = {"Content-Disposition": f'attachment; filename="{p.parent.name}-{p.name}"'} if download else None
        self.send(200, p.read_bytes(), ctype, extra)

    def do_GET(self):
        u = urlparse(self.path)
        path, q = u.path, parse_qs(u.query)
        if path in ("/", "/index.html"):
            return self.file(UI / "index.html")
        if path.startswith("/ui/"):
            return self.file(safe_under(UI, path[4:]))
        if path.startswith("/assets/models/boats/"):
            return self.file(safe_under(BOATS, path[len("/assets/models/boats/"):]), download="dl" in q)
        if path.startswith("/work/") and re.search(r"/ref[\w]*\.(png|jpg)$", path):
            return self.file(safe_under(WORK, path[6:]))
        if path == "/api/boats":
            return self.send(200, read_manifest())
        if path == "/api/status":
            return self.send(200, status())
        m = re.fullmatch(r"/api/jobs/(\w+)/events", path)
        if m:
            return self.sse(JOBS.get(m.group(1)))
        if path == "/favicon.ico":
            return self.send(204)
        self.send(404, {"error": "not found"})

    def sse(self, job):
        if not job:
            return self.send(404, {"error": "no such job"})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        i = 0
        try:
            while True:
                with job.cv:
                    while i >= len(job.events) and not job.done:
                        if not job.cv.wait(15):
                            break
                    batch, i = job.events[i:], len(job.events)
                for ev in batch:
                    self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
                if not batch:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
                if job.done and i >= len(job.events):
                    break
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        self.close_connection = True

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}

    def do_POST(self):
        if urlparse(self.path).path != "/api/generate":
            return self.send(404, {"error": "not found"})
        b = self.body()
        name = str(b.get("name") or "").strip()[:80]
        if not slugify(name):
            return self.send(400, {"error": "enter a boat name"})
        if LOCK.locked():
            return self.send(409, {"error": "a boat is already generating; wait for it to finish"})
        args = ["--no-ai"] if b.get("noAi") else []
        up = WORK / slugify(name) / "upload"
        for key, flag, exts in (("image", "--image", {".png", ".jpg", ".jpeg", ".webp"}),
                                ("mesh", "--mesh", {".glb", ".gltf", ".stl", ".obj", ".fbx"})):
            f = b.get(key)
            if f and f.get("b64"):
                ext = Path(f.get("name", "")).suffix.lower()
                if ext not in exts:
                    return self.send(400, {"error": f"{key}: expected {', '.join(sorted(exts))}"})
                up.mkdir(parents=True, exist_ok=True)
                dest = up / f"{key}{ext}"
                dest.write_bytes(base64.b64decode(f["b64"].split(",")[-1]))
                args += [flag, str(dest)]
        job = Job(name)
        JOBS[job.id] = job
        threading.Thread(target=run_job, args=(job, args), daemon=True).start()
        self.send(200, {"job": job.id})

    def do_DELETE(self):
        m = re.fullmatch(r"/api/boats/([a-z0-9-]+)", urlparse(self.path).path)
        if not m:
            return self.send(404, {"error": "not found"})
        slug = m.group(1)
        mf = read_manifest()
        if slug not in mf.get("boats", {}):
            return self.send(404, {"error": f"no boat '{slug}'"})
        del mf["boats"][slug]
        (BOATS / "manifest.json").write_text(json.dumps(mf, indent=2) + "\n", encoding="utf-8")
        d = BOATS / slug
        if d.is_dir() and d.resolve().parent == BOATS.resolve():
            shutil.rmtree(d)
        self.send(200, {"deleted": slug})


def main():
    load_env()
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("BOAT_STUDIO_PORT", "4175"))
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    srv.daemon_threads = True
    print(f"Boat Studio: http://localhost:{port}  (Ctrl+C to stop)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
