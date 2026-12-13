#!/usr/bin/env python3
"""Poster Studio: serves the Generative Flowers folder, lists installed fonts and makes QR / barcode symbols.

  server.py [port]      default 8773, bound to localhost only; open http://localhost:8773/poster-studio/
  GET  /api/fonts       -> {"faces": [{"id", "family", "style", "weight", "italic", "variable", "ext"}]} from fc-list
  GET  /api/font?id=N   -> that font file (only files fc-list reported, never an arbitrary path)
  GET  /api/status      -> {"ok": true}
  POST /api/symbol      -> {"kind": "qr"|"code128", "data", "ecc"} -> QR modules or Code 128 bars (see symbol())

No printer code: Poster Studio exports PNG files (a colour preview and one black-and-white separation per ink).
"""
import json
import subprocess
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                                            # Generative Flowers: so ../shared and ../illustrated-printer load
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8773
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
MAX_BODY = 200_000
FONT_EXTS = {".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"}
FONT_TYPES = {".ttf": "font/ttf", ".otf": "font/otf", ".ttc": "font/collection", ".otc": "font/collection",
              ".woff": "font/woff", ".woff2": "font/woff2"}

# Code 128 bar/space widths for symbol values 0-105, then STOP (7 elements); start codes are 103-105
C128 = ["212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", "221312", "231212",
        "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
        "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321", "232121", "111323", "131123", "131321",
        "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
        "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
        "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
        "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", "111242", "121142", "121241", "114212",
        "124112", "124211", "411212", "421112", "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
        "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412", "211214", "211232", "2331112"]


def code128_bars(text):
    """Code 128 set B: a string of 1 (bar) / 0 (space), one char per module."""
    vals = [104] + [ord(c) - 32 for c in text]
    if any(not 0 <= v < 95 for v in vals[1:]):
        raise ValueError("Code 128 here takes plain ASCII text")
    vals.append((vals[0] + sum(i * v for i, v in enumerate(vals[1:], 1))) % 103)
    vals.append(106)
    out, bar = "", True
    for v in vals:
        for w in C128[v]:
            out += ("1" if bar else "0") * int(w)
            bar = not bar
        bar = True
    return out


def symbol(req):
    """{"kind": "qr", "data", "ecc"} -> {"modules": ["0110…", …]};  {"kind": "code128", "data"} -> {"bars": "1101…"} (one char per module)."""
    data = str(req.get("data", ""))[:2000]
    if not data:
        raise ValueError("needs some data")
    if req.get("kind") == "qr":
        try:
            import qrcode
        except ImportError:
            raise ValueError("QR needs the 'qrcode' package (sudo apt install python3-qrcode)")
        ecc = {"L": qrcode.constants.ERROR_CORRECT_L, "M": qrcode.constants.ERROR_CORRECT_M,
               "Q": qrcode.constants.ERROR_CORRECT_Q, "H": qrcode.constants.ERROR_CORRECT_H}.get(req.get("ecc"), qrcode.constants.ERROR_CORRECT_M)
        qr = qrcode.QRCode(error_correction=ecc, box_size=1, border=0)
        qr.add_data(data)
        qr.make(fit=True)
        return {"modules": ["".join("1" if c else "0" for c in row) for row in qr.get_matrix()]}
    if req.get("kind") == "code128":
        return {"bars": code128_bars(data)}
    raise ValueError("unknown symbol kind")


# fontconfig weight -> CSS weight
FC_WEIGHTS = [(0, 100), (40, 200), (50, 300), (75, 350), (80, 400), (100, 500), (180, 600), (200, 700), (205, 800), (210, 900), (215, 950)]


def css_weight(fc):
    try:
        fc = float(str(fc).split()[0].strip("[]"))
    except ValueError:
        return 400
    return min(FC_WEIGHTS, key=lambda p: abs(p[0] - fc))[1]


def list_fonts():
    """Every installed face fc-list knows, one entry per family + style. Faces past the first in a collection
    file are left out: the browser can only load a collection's first face."""
    fmt = "%{family[0]}\t%{style[0]}\t%{weight}\t%{slant}\t%{variable}\t%{index}\t%{file}\n"
    try:
        out = subprocess.run(["fc-list", "--format", fmt], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return [], []
    seen, faces, files = set(), [], []
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) != 7:
            continue
        family, style, weight, slant, variable, index, path = parts
        ext = Path(path).suffix.lower()
        try:
            face_index = int(index) & 0xFFFF
        except ValueError:
            face_index = 0
        if ext not in FONT_EXTS or face_index or not family or (family, style) in seen:
            continue
        seen.add((family, style))
        try:
            italic = int(float(slant.split()[0].strip("[]"))) >= 100
        except ValueError:
            italic = False
        faces.append({"id": len(files), "family": family, "style": style or "Regular", "weight": css_weight(weight),
                      "italic": italic, "variable": variable == "True", "ext": ext})
        files.append(path)
    faces.sort(key=lambda f: (f["family"].lower(), f["italic"], f["weight"], f["style"]))
    return faces, files


FACES, FONT_FILES = list_fonts()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        p = urlparse(self.path).path
        self.send_header("Cache-Control", "public, max-age=86400" if p == "/api/font" else "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _host_ok(self):
        return self.headers.get("Host", "") in ALLOWED_HOSTS

    def do_GET(self):
        u = urlparse(self.path)
        if u.path.startswith("/api/"):
            if not self._host_ok():
                return self._json(403, {"error": "bad host"})
            if u.path == "/api/fonts":
                global FACES, FONT_FILES
                if "refresh" in u.query:
                    FACES, FONT_FILES = list_fonts()
                return self._json(200, {"faces": FACES})
            if u.path == "/api/font":
                return self._font(parse_qs(u.query).get("id", [""])[0])
            if u.path == "/api/status":
                return self._json(200, {"ok": True})
            return self._json(404, {"error": "not found"})
        if u.path.endswith(".py"):
            return self.send_error(404)
        super().do_GET()

    def _font(self, fid):
        try:
            path = FONT_FILES[int(fid)]
            data = Path(path).read_bytes()
        except (ValueError, IndexError, OSError):
            return self._json(404, {"error": "no such font"})
        self.send_response(200)
        self.send_header("Content-Type", FONT_TYPES.get(Path(path).suffix.lower(), "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if urlparse(self.path).path != "/api/symbol":
            return self._json(404, {"error": "not found"})
        origin = self.headers.get("Origin")
        if not self._host_ok() or (origin and origin.replace("http://", "") not in ALLOWED_HOSTS):
            return self._json(403, {"error": "forbidden"})
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return self._json(415, {"error": "expected application/json"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                return self._json(413, {"error": "bad size"})
            req = json.loads(self.rfile.read(length))
            return self._json(200, symbol(req))
        except ValueError as e:
            return self._json(400, {"error": str(e)})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Poster Studio on http://localhost:{PORT}/poster-studio/  ({len(FACES)} font faces)", flush=True)
    srv.serve_forever()
