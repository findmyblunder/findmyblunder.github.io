"""Runs the site on this computer and opens it in your browser.

    python serve.py             http://localhost:8000, or the next free port
    python serve.py 9000        another port
    python serve.py --no-open   without opening a browser
"""
import argparse
import socket
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    # Windows often lists .js under the wrong type, and browsers refuse to run modules sent that way.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".wasm": "application/wasm",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # so edits show up on reload
        super().end_headers()

    def log_message(self, *args):
        pass


def taken(port):
    """Whether a program already answers on this port. Windows would let two share it."""
    try:
        socket.create_connection(("localhost", port), timeout=0.2).close()
        return True
    except OSError:
        return False


parser = argparse.ArgumentParser(description="Runs the site on this computer.")
parser.add_argument("port", nargs="?", type=int, default=8000)
parser.add_argument("--no-open", action="store_true", help="do not open a browser")
options = parser.parse_args()

port = next(p for p in range(options.port, options.port + 100) if not taken(p))
url = f"http://localhost:{port}"
with ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=Path(__file__).parent)) as server:
    print(f"Find My Blunder is running at {url}. Press Ctrl+C to stop.", flush=True)
    if not options.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
