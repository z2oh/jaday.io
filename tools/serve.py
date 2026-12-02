"""Local dev server for jaday.io.

Builds the site with bssg in --watch mode (rebuilds on changes under /www) and
serves the output with GitHub Pages-like behavior: extensionless URLs resolve to
`.html` files, directories serve `index.html`, and misses serve `404.html`.
Caching is disabled so reloads always pick up rebuilt files.

JSON from data.jaday.io is proxied through /__data/ since that origin blocks
localhost CORS (the photography page's collections.json preload link is rewritten
to point there). To preview manifest changes (e.g. new tags) before uploading
them, put files under workdir/data-overrides/, mirroring data.jaday.io paths:
  workdir/data-overrides/photos/<collection>/manifest.json

Usage: python tools/serve.py [--port 4000]
"""

import argparse
import http.server
import io
import os
import socket
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WWW = ROOT / "www"
OUT = ROOT / "workdir" / "www_out"
DATA_ORIGIN = "https://data.jaday.io"

DATA_OVERRIDES = ROOT / "workdir" / "data-overrides"
COLLECTIONS_URL = b'href="https://data.jaday.io/photos/collections.json"'


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(OUT), **kwargs)

    def send_head(self):
        # data.jaday.io doesn't send CORS headers for localhost, so proxy its JSON locally.
        if self.path.startswith("/__data/"):
            return self.proxy_data()
        if self.path.split("?", 1)[0] in ("/photography/", "/photography/index.html"):
            html = (OUT / "photography" / "index.html").read_bytes()
            html = html.replace(COLLECTIONS_URL, b'href="/__data/photos/collections.json"')
            return self.send_bytes(html, "text/html; charset=utf-8")

        path = self.translate_path(self.path)
        if not os.path.exists(path) and os.path.exists(path + ".html"):
            self.path = self.path.split("?", 1)[0].split("#", 1)[0] + ".html"
        elif not os.path.exists(path):
            body = (OUT / "404.html").read_bytes() if (OUT / "404.html").exists() else b"404"
            return self.send_bytes(body, "text/html; charset=utf-8", status=404)
        return super().send_head()

    def proxy_data(self):
        rel = self.path[len("/__data/"):].split("?", 1)[0]
        override = (DATA_OVERRIDES / rel).resolve()
        if override.is_relative_to(DATA_OVERRIDES.resolve()) and override.is_file():
            return self.send_bytes(override.read_bytes(), "application/json")
        url = f"{DATA_ORIGIN}/{rel}"
        try:
            # Cloudflare rejects urllib's default User-Agent.
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (local dev proxy)"})
            with urllib.request.urlopen(req) as resp:
                return self.send_bytes(resp.read(), resp.headers.get("Content-Type", "application/octet-stream"))
        except urllib.error.HTTPError as e:
            self.send_error(e.code)
            return None

    def send_bytes(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        return io.BytesIO(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class DualStackServer(http.server.ThreadingHTTPServer):
    """Listens on IPv6 and IPv4. Browsers resolve `localhost` to ::1 first, and an IPv4-only
    server costs ~1s per connection while they fall back to 127.0.0.1."""

    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4000)
    args = parser.parse_args()

    # Build once (blocking) so the server has content, then watch in the background.
    bssg = ["cargo", "run", "-q", "-p", "bssg", "--", "--www-path", str(WWW), "--out-path", str(OUT)]
    subprocess.run(bssg, cwd=ROOT, check=True)
    watcher = subprocess.Popen(bssg + ["--watch"], cwd=ROOT)

    try:
        server = DualStackServer(("::", args.port), Handler)
        print(f"Serving {OUT} at http://localhost:{args.port}", flush=True)
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        watcher.terminate()


if __name__ == "__main__":
    sys.exit(main())
