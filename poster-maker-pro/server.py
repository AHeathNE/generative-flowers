#!/usr/bin/env python3
"""Poster Maker Pro: serves the Generative Flowers folder and prints to either thermal printer.

  server.py [port]      default 8772, bound to localhost only; open http://localhost:8772/poster-maker-pro/
  GET  /api/fonts       -> {"faces": [{"id", "family", "style", "weight", "italic", "variable", "ext"}]} from fc-list
  GET  /api/font?id=N   -> that font file (only files fc-list reported, never an arbitrary path)
  GET  /api/status      -> {"epson": {...}, "zebra": {...}}
  POST /api/symbol      -> {"kind": "qr"|"code128", "data", "ecc"} -> QR modules or Code 128 bars (see symbol())
  POST /api/print       -> {"printer": "epson"|"zebra", "width", "height", "data": base64 1-bit rows (MSB first, 1 = black),
                            epson: "speed", "long"; zebra: "copies", "darkness", "speed" (2-5 in/s)}

Epson jobs go through ../server.py (ESC/POS, found by USB vendor ID); Zebra jobs through
~/Desktop/Label Maker Thermal/label-printer (ZPL). Each job is kept as print-output/last-<printer>.pbm.
"""
import base64
import binascii
import json
import os
import subprocess
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                                            # Generative Flowers: so ../shared and ../illustrated-printer load
OUT = HERE / "print-output"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8772
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
LABEL_PRINTER = Path(os.environ.get("LABEL_PRINTER_DIR", Path.home() / "Desktop/Label Maker Thermal/label-printer"))
MAX_BODY = 12_000_000
FONT_EXTS = {".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"}
FONT_TYPES = {".ttf": "font/ttf", ".otf": "font/otf", ".ttc": "font/collection", ".otc": "font/collection",
              ".woff": "font/woff", ".woff2": "font/woff2"}

sys.path.insert(0, str(ROOT))
import server as epson  # noqa: E402  (the Generative Flowers print server: build_job, send, printer_status)

try:
    sys.path.insert(0, str(LABEL_PRINTER))
    import printers as zebra  # noqa: E402
    import label_canvas  # noqa: E402  (Code 128 encoder)
    from PIL import Image  # noqa: E402
    ZEBRA_ERROR = None
except ImportError as e:  # the Epson side still works without the label-printer code
    zebra, label_canvas, ZEBRA_ERROR = None, None, f"Zebra support not loaded ({e})"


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
        if label_canvas is None:
            raise ValueError(ZEBRA_ERROR)
        return {"bars": "".join(("1" if is_bar else "0") * w for is_bar, w in label_canvas.code128_bars(data))}
    raise ValueError("unknown symbol kind")

ZEBRA_MAX_W = 832          # GK420d print head, in dots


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


def epson_status():
    st = epson.printer_status()
    return {"ready": bool(st.get("found") and st.get("writable")), "message": st.get("message", "")}


def zebra_status():
    if zebra is None:
        return {"ready": False, "message": ZEBRA_ERROR}
    dev = next(iter(zebra.list_devices("zebra")), None)
    ok = bool(dev) and os.access(dev, os.W_OK)
    return {"ready": ok, "message": f"Zebra found ({dev})" if ok else ("No permission for " + dev if dev else "No Zebra found. Is it plugged in and on?")}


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
                return self._json(200, {"epson": epson_status(), "zebra": zebra_status()})
            return self._json(404, {"error": "not found"})
        if "print-output" in u.path or u.path.endswith(".py"):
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
        route = urlparse(self.path).path
        if route not in ("/api/print", "/api/symbol"):
            return self._json(404, {"error": "not found"})
        # only our own page may print: right Host, same Origin, and a JSON body (a foreign page can't send one without a preflight)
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
            if route == "/api/symbol":
                try:
                    return self._json(200, symbol(req))
                except ValueError as e:
                    return self._json(400, {"error": str(e)})
            printer = req["printer"]
            width, height = int(req["width"]), int(req["height"])
            raster = base64.b64decode(req["data"], validate=True)
        except (KeyError, ValueError, TypeError, binascii.Error):
            return self._json(400, {"error": "malformed request"})
        if width % 8 or len(raster) != width // 8 * height:
            return self._json(400, {"error": "width must be a multiple of 8 and the data must match the size"})
        OUT.mkdir(exist_ok=True)
        if printer == "epson":
            return self._print_epson(req, width, height, raster)
        if printer == "zebra":
            return self._print_zebra(req, width, height, raster)
        return self._json(400, {"error": "unknown printer"})

    def _print_epson(self, req, width, height, raster):
        long_job = bool(req.get("long"))
        max_rows = epson.MAX_STRIP_ROWS if long_job else epson.MAX_ROWS
        try:
            speed = int(req.get("speed", 0))
        except (TypeError, ValueError):
            speed = -1
        if width != epson.WIDTH_DOTS or not 8 <= height <= max_rows or not 0 <= speed <= 17:
            return self._json(400, {"error": f"expected width {epson.WIDTH_DOTS}, height 8-{max_rows}, speed 0-17"})
        (OUT / "last-epson.pbm").write_bytes(f"P4\n{width} {height}\n".encode() + raster)
        job = epson.build_job(raster, height, 9, (), speed)
        try:
            epson.send(job)
        except epson.PrinterError as e:
            return self._json(503, {"error": str(e)})
        except subprocess.TimeoutExpired:
            return self._json(504, {"error": "printer timed out"})
        self._json(200, {"ok": True, "message": f"Sent {width} × {height} dots to the Epson"})

    def _print_zebra(self, req, width, height, raster):
        if zebra is None:
            return self._json(503, {"error": ZEBRA_ERROR})
        try:
            copies = max(1, min(50, int(req.get("copies", 1))))
            darkness = max(0, min(30, int(req.get("darkness", 15))))
            speed = max(2, min(5, int(req.get("speed", 3))))   # inches per second (^PR); slower burns each dot longer
        except (TypeError, ValueError):
            return self._json(400, {"error": "bad copies, darkness or speed"})
        if width > ZEBRA_MAX_W or not 8 <= height <= 6 * 203 + 8:
            return self._json(400, {"error": f"label must be at most {ZEBRA_MAX_W} dots wide and 6 in long"})
        (OUT / "last-zebra.pbm").write_bytes(f"P4\n{width} {height}\n".encode() + raster)
        bmp = Image.frombytes("1", (width, height), bytes(b ^ 0xFF for b in raster))   # PIL "1": a set bit is white
        try:
            # printers.encode always prints at 3 in/s, so build the ZPL here with the chosen speed (same saved top offset)
            top = round(zebra.get_offset("zebra") * zebra.DPI)
            zebra.send("zebra", zebra.zp.to_zpl(bmp, copies, darkness, speed, top), "auto")
        except (OSError, ValueError) as e:
            return self._json(503, {"error": str(e)})
        self._json(200, {"ok": True, "message": f"Sent {copies} × {width} × {height} dots to the Zebra at {speed} in/s, darkness {darkness}"})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Poster Maker Pro on http://localhost:{PORT}/poster-maker-pro/  ({len(FACES)} font faces)", flush=True)
    srv.serve_forever()
