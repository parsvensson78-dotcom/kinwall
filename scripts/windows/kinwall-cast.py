"""Kinwall's cast helper: lets the wall screen put a video on a TV's Chromecast.

Chromecasts are only reachable on the home network, so the wall screen's browser asks this small
helper on its own computer (http://localhost:5006, docs/integrations/sonos.md). It uses catt
(pip install catt); YouTube links open in the TV's own YouTube app.

  GET /devices                       -> ["Vardagsrum TV", ...]
  GET /play?device=NAME&url=URL      -> casts the URL (a YouTube link or a video file)
  GET /stop?device=NAME              -> stops what the TV casts
"""
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

# Windows' Smart App Control blocks protobuf's compiled module, which catt's Chromecast library
# loads; the pure-Python one works everywhere. Set before catt is imported.
os.environ.setdefault("PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION", "python")

import pychromecast  # noqa: E402  (installed with catt)
from catt.api import CattDevice, discover  # noqa: E402
from pychromecast.controllers.youtube import YouTubeController  # noqa: E402

HOST, PORT = "127.0.0.1", 5006
_lock = threading.Lock()
_names: list[str] = []
_found_at = 0.0


def device_names(fresh: bool = False) -> list[str]:
    """The Chromecasts on the network, looked up at most once a minute."""
    global _names, _found_at
    with _lock:
        if fresh or not _names or time.time() - _found_at > 60:
            _names = sorted(d.name for d in discover())
            _found_at = time.time()
        return list(_names)


def youtube_id(url: str) -> str | None:
    """The video id of a YouTube link (watch?v=, youtu.be/, /live/ or /embed/), else None."""
    u = urlparse(url)
    host = u.netloc.lower().removeprefix("www.").removeprefix("m.")
    if host == "youtu.be":
        return u.path.strip("/").split("/")[0] or None
    if host.endswith("youtube.com"):
        if u.path == "/watch":
            return parse_qs(u.query).get("v", [None])[0]
        parts = u.path.strip("/").split("/")
        if len(parts) >= 2 and parts[0] in ("live", "embed", "shorts"):
            return parts[1]
    return None


def play_youtube(name: str, video: str) -> None:
    """Opens the video in the TV's own YouTube app, which plays it on the account signed in on the
    TV (so YouTube Premium means no ads). catt's own YouTube route needs a download format that
    YouTube no longer offers."""
    casts, browser = pychromecast.get_listed_chromecasts(friendly_names=[name], timeout=10)
    try:
        if not casts:
            raise RuntimeError("no such TV")
        cast = casts[0]
        cast.wait(timeout=10)
        yt = YouTubeController()
        cast.register_handler(yt)
        yt.play_video(video)
        cast.disconnect(timeout=5)
    finally:
        browser.stop_discovery()


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: object) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:  # CORS preflight
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def do_GET(self) -> None:
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path == "/devices":
                return self._send(200, device_names(fresh="fresh" in q))
            name = q.get("device", "")
            if name not in device_names():
                return self._send(404, {"error": "no such TV", "tvs": device_names(fresh=True)})
            if url.path == "/play" and q.get("url", "").startswith(("https://", "http://")):
                video = youtube_id(q["url"])
                if video:
                    play_youtube(name, video)
                else:
                    CattDevice(name=name).play_url(q["url"], resolve=True)
                return self._send(200, {"ok": True})
            if url.path == "/stop":
                CattDevice(name=name).stop()
                return self._send(200, {"ok": True})
            return self._send(400, {"error": "unknown request"})
        except Exception as err:  # a TV that's off, a link catt can't play
            return self._send(502, {"error": str(err)[:200]})

    def log_message(self, fmt: str, *args: object) -> None:
        pass  # quiet: what was cast stays on this computer only


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
