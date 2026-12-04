"""Foil Lab dev server: serves the project folder on http://localhost:8141 (this computer only).

- Every response carries Cache-Control: no-store, so a plain reload always runs the latest edits.
- Exclusive port: if 8141 is already taken (another server is running), it exits with a message instead of
  quietly starting a second copy (python -m http.server allows duplicates on Windows).
- GET /__build returns the newest save time of the site's .js/.html/.css files (for the corner build stamp).

Usage: python tools/serve.py [port]
"""
import http.server, json, os, socket, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8141
SKIP = {'node_modules', 'dist', 'docs', 'tools', 'tests', 'assets', 'models', '.claude', 'Claude outputs'}


def newest_build():
    best, name = 0.0, ''
    for d, dirs, files in os.walk(ROOT):
        dirs[:] = [x for x in dirs if x not in SKIP and not x.startswith(('_', '.', 'threejs-'))]
        for f in files:
            if f.endswith(('.js', '.html', '.css')):
                t = os.path.getmtime(os.path.join(d, f))
                if t > best: best, name = t, os.path.relpath(os.path.join(d, f), ROOT).replace('\\', '/')
    return best, name


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        if self.path.split('?')[0] == '/__build':
            t, f = newest_build()
            body = json.dumps({'mtime': t, 'file': f}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt, *args):   # quiet: only errors
        if args and str(args[1]).startswith(('4', '5')): super().log_message(fmt, *args)


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):   # Windows: refuse to share the port
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


if __name__ == '__main__':
    try:
        srv = Server(('127.0.0.1', PORT), Handler)
    except OSError:
        print(f'  Port {PORT} is already in use: a Foil Lab server is probably running already.')
        print(f'  Open http://localhost:{PORT}/ or close the other server first.')
        sys.exit(1)
    print(f'  Foil Lab serving {ROOT} at http://localhost:{PORT}/ (no-cache)')
    try: srv.serve_forever()
    except KeyboardInterrupt: pass
