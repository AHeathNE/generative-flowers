#!/usr/bin/env python3
"""Local server for Generative Flowers.

Serves this folder as static files and exposes a tiny print API for an Epson
TM-T20III (80 mm, 203 dpi, 576 printable dots) over USB:

  GET  /api/printer   -> is a printer reachable, and how
  POST /api/print     -> {"width": 576, "height": N, "data": <base64 1-bit raster>}

The printer is found by USB vendor ID (Epson, 04b8), never by "lp0", so a
different printer (e.g. a Brother on /dev/usb/lp0) is never written to.
Order of attempts:
  1. PRINTER_DEVICE env var (explicit device path)
  2. an Epson /dev/usb/lpN found through sysfs
  3. a CUPS queue (PRINTER_QUEUE env var, or one whose URI mentions EPSON / TM-T)
     sent as a raw job with `lp -o raw`
  POST /api/scan       -> {"dpi":300,"mode":"Gray","x","y","w","h" (mm, optional)} -> image/png from the flatbed scanner (scanimage)
  POST /api/pdf-ocr    -> raw PDF bytes (scanned pages) -> {"text": ..., "pages": n} via pdftoppm + tesseract
  POST /api/pdf-images -> raw PDF bytes -> {"images": [{"page", "width", "height", "png": base64, "caption", "above"}]}
                          via pdfimages (+ pdftotext -bbox-layout / pdftohtml for positions)
  POST /api/pdf-text   -> raw PDF bytes (?layout=1 keeps columns) -> {"text": ...} via pdftotext
  POST /api/print-text -> {"font":"A"|"B","size":1-8,"pages":[{"lines":[...],"footer":str|null,"rows":int|null}]}
                          Text mode in the printer's own font; one cut per page.
Every job is also saved to ./print-output/last.pbm so you can look at what was sent.
"""
import base64
import binascii
import json
import os
import html as htmllib
import re
import shutil
import struct
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
import subprocess
import sys
import unicodedata
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "print-output"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
EPSON_VID = "04b8"
WIDTH_DOTS = 576          # TM-T20III: 80 mm paper, 72 mm printable at 8 dots/mm
MAX_ROWS = 2400           # 300 mm
MAX_STRIP_ROWS = 14000    # one stitched print with cuts in the middle (about 1.7 m)
CHUNK_ROWS = 256          # rows per GS v 0 command (printer limit is 2303)
SCAN_LOCK = threading.Lock()
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}


# Text mode (must match text-printer/index.html). Dots at 203 dpi.
FONTS = {"A": (12, 24, 30), "B": (9, 17, 22)}   # char width, char height, line pitch
PAGE_PAD = 16             # blank dots at top and bottom of every page
FOOTER_PITCH = 30
MAX_TEXT_BYTES = 12_000_000     # text jobs can carry base64 raster images
MAX_IMAGE_ROWS = 2400
MAX_PDF_BYTES = 40_000_000
MAX_OCR_PAGES = 80
OCR_INSTALL = "OCR is not installed. In a terminal run: sudo apt install tesseract-ocr"


class PrinterError(Exception):
    pass


def find_epson_device():
    """Return /dev/usb/lpN for an Epson printer, or None."""
    for node in sorted(Path("/sys/class/usbmisc").glob("lp*")):
        try:
            usb_dev = (node / "device").resolve().parent
            if (usb_dev / "idVendor").read_text().strip().lower() == EPSON_VID:
                return f"/dev/usb/{node.name}"
        except OSError:
            continue
    return None


def find_cups_queue():
    queue = os.environ.get("PRINTER_QUEUE")
    if queue:
        return queue
    try:
        out = subprocess.run(["lpstat", "-v"], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    for line in out.splitlines():
        m = re.match(r"device for (\S+):\s*(.*)", line)
        if m and re.search(r"epson|tm-?t", m.group(2) + m.group(1), re.I):
            return m.group(1)
    return None


def locate_printer():
    """-> (method, target) or (None, hint)."""
    explicit = os.environ.get("PRINTER_DEVICE")
    if explicit:
        return "device", explicit
    dev = find_epson_device()
    if dev:
        return "device", dev
    queue = find_cups_queue()
    if queue:
        return "cups", queue
    return None, "No Epson printer found. Check the USB cable and that it is switched on."


def printer_status():
    method, target = locate_printer()
    if method is None:
        return {"found": False, "message": target}
    if method == "device" and not os.access(target, os.W_OK):
        return {
            "found": True, "writable": False, "method": method, "target": target,
            "message": f"Found {target} but this user cannot write to it (see README: udev rule).",
        }
    return {"found": True, "writable": True, "method": method, "target": target,
            "message": f"Epson found ({method}: {target})"}


def build_job(raster: bytes, height: int, cut_margin_mm: float = 0, cuts=(), speed: int = 0, cut: bool = True) -> bytes:
    """ESC/POS: initialise, raster image in strips (GS v 0), feed + partial cut.

    cut_margin_mm > 0 leaves that much blank paper below the last printed row before the
    cut (the drawing tools send 9). 0 keeps the original behaviour (used by other tools).

    cuts: rows after which to cut in the middle of the print (GS V 1, partial cut, no feed). That
    cut lands where the paper is at the cutter, which is the head-to-cutter distance before the
    row just printed, so the tile printer sends it that far past each join to cut exactly at the join."""
    bpr = WIDTH_DOTS // 8
    cut_at = set(cuts)
    job = bytearray(b"\x1b@")                               # ESC @  initialise
    if speed:                                               # GS ( K 2 0 50 m: print speed, 1 = slowest; slower prints heavier
        job += b"\x1d(K\x02\x002" + bytes([speed])
    y = 0
    while y < height:
        n = min(CHUNK_ROWS, height - y)
        for c in sorted(cut_at):                            # end the strip at the next cut row
            if y < c < y + n:
                n = c - y
                break
        job += b"\x1dv0\x00" + struct.pack("<HH", bpr, n)   # GS v 0 m xL xH yL yH
        job += raster[y * bpr:(y + n) * bpr]
        y += n
        if y in cut_at:
            job += b"\x1dV\x01"                            # GS V 1: partial cut, no feed
    if not cut:                                             # one print sent as several jobs: no feed, no cut until the last
        return bytes(job)
    if cut_margin_mm > 0:
        dots = round(cut_margin_mm * 203 / 25.4)            # 9 mm -> 72 dots
        job += b"\x1dP" + bytes([203, 203])                 # GS P: motion units = 1 dot (1/203 in)
        job += b"\x1dVB" + bytes([min(dots, 255)])          # GS V 66 n: feed to cutter + n dots, partial cut
    else:
        job += b"\x1dVB\x03"                                # GS V 66 3: feed to cutter, partial cut
    return bytes(job)


def _norm(t: str) -> str:
    return re.sub(r"[^a-z0-9]", "", t.lower())


def pdf_text_lines(pdf: Path):
    """pdftotext -bbox-layout -> {page: {"w", "h", "blocks": [{"x0","y0","x1","y1","lines":[{"text","x0","y0","x1","y1","order"}]}]}}"""
    try:
        r = subprocess.run(["pdftotext", "-bbox-layout", "-enc", "UTF-8", str(pdf), "-"], capture_output=True, timeout=120)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return {}
    if r.returncode != 0:
        return {}
    doc = r.stdout.decode("utf-8", errors="replace")
    pages = {}
    for pn, pm in enumerate(re.finditer(r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', doc, re.S), 1):
        blocks, order = [], 0
        for bm in re.finditer(r'<block xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</block>', pm.group(3), re.S):
            lines = []
            for lm in re.finditer(r'<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</line>', bm.group(5), re.S):
                words = [htmllib.unescape(w) for w in re.findall(r"<word[^>]*>([^<]*)</word>", lm.group(5))]
                lines.append({"text": " ".join(words), "x0": float(lm.group(1)), "y0": float(lm.group(2)),
                              "x1": float(lm.group(3)), "y1": float(lm.group(4)), "order": order})
                order += 1
            blocks.append({"x0": float(bm.group(1)), "y0": float(bm.group(2)), "x1": float(bm.group(3)), "y1": float(bm.group(4)), "lines": lines})
        pages[pn] = {"w": float(pm.group(1)), "h": float(pm.group(2)), "blocks": blocks}
    return pages


def pdf_image_boxes(pdf: Path, tmp: Path):
    """pdftohtml -xml -> {page: [(x0, y0, x1, y1) in PDF points, in content order]}"""
    try:
        r = subprocess.run(["pdftohtml", "-xml", "-stdout", "-nodrm", str(pdf.name)], cwd=str(tmp), capture_output=True, timeout=120)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return {}
    xml = r.stdout.decode("utf-8", errors="replace")
    out = {}
    for pm in re.finditer(r'<page number="(\d+)"[^>]*height="([\d.]+)" width="([\d.]+)">(.*?)(?=<page |</pdf2xml>)', xml, re.S):
        pn, zoom_w = int(pm.group(1)), float(pm.group(3))
        for im in re.finditer(r'<image top="(-?\d+)" left="(-?\d+)" width="(\d+)" height="(\d+)"', pm.group(4)):
            top, left, w, h = (float(v) for v in im.groups())
            out.setdefault(pn, []).append((left, top, left + w, top + h, zoom_w))
    return out


def describe_images(pdf: Path, tmp: Path, images: list):
    """Add "caption" (text printed under the photo) and "above" (the last lines of text above it, in reading order)."""
    pages = pdf_text_lines(pdf)
    boxes = pdf_image_boxes(pdf, tmp)
    # running headers/footers repeat on many pages: never captions or anchors
    seen = {}
    for pn, pg in pages.items():
        for b in pg["blocks"]:
            for ln in b["lines"]:
                seen.setdefault(_norm(ln["text"]), set()).add(pn)
    repeated = {k for k, v in seen.items() if len(v) >= 3 and k}
    by_page = {}
    for im in images:
        by_page.setdefault(im["page"], []).append(im)
    for pn, ims in by_page.items():
        pg, bxs = pages.get(pn), boxes.get(pn, [])
        for im in ims:
            im["caption"], im["above"] = None, None
        if not pg or not bxs:
            continue
        # pair this page's photos with their boxes by closest aspect ratio
        free = list(bxs)
        for im in ims:
            if not free:
                break
            ar = im["width"] / im["height"]
            best = min(free, key=lambda b: abs((b[2] - b[0]) / max(1, b[3] - b[1]) - ar))
            free.remove(best)
            zoom = best[4] / pg["w"]
            x0, y0, x1, y1 = best[0] / zoom, best[1] / zoom, best[2] / zoom, best[3] / zoom
            im["box"] = [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)]
            marker = re.compile(r"^\d{1,3}\s*/\s*\d{1,3}$")           # "07/09" page markers
            cands = [b for b in pg["blocks"]
                     if not all(_norm(l["text"]) in repeated or marker.match(l["text"].strip()) for l in b["lines"])]
            # caption: the block starting just below the photo, overlapping it horizontally
            best_cap = None
            for b in cands:
                overlap = min(x1, b["x1"]) - max(x0, b["x0"])
                if overlap < 0.3 * min(x1 - x0, max(1.0, b["x1"] - b["x0"])):
                    continue
                gap = b["y0"] - y1
                if -4 <= gap <= 40 and (best_cap is None or gap < best_cap[0]):
                    best_cap = (gap, b)
            if not best_cap:                                  # or a short block beside it, level with the photo
                for b in cands:
                    side = min(abs(b["x0"] - x1), abs(x0 - b["x1"]))
                    level = b["y0"] >= y0 - 4 and b["y0"] <= y1 and b["x1"] - b["x0"] < 0.6 * (x1 - x0) + 120
                    if side <= 25 and level and len(b["lines"]) <= 4 and (best_cap is None or side < best_cap[0]):
                        best_cap = (side, b)
            if best_cap:
                text = " ".join(l["text"] for l in best_cap[1]["lines"]).strip()
                if 0 < len(text) <= 240:
                    im["caption"] = text
            # anchor: last two lines above the photo in reading order
            above = [l for b in cands for l in b["lines"] if l["y1"] <= y0 + 4 and not (im["caption"] and l["text"] in im["caption"])]
            above.sort(key=lambda l: l["order"])
            if above:
                im["above"] = " ".join(l["text"] for l in above[-2:])
    return images


def clean_page_image(png: Path):
    """Scans of typed pages are speckled, and Tesseract reads the specks as punctuation. Stretch the contrast,
    blur slightly, threshold (Otsu) and median-filter: specks vanish while typewriter strokes and full stops stay.
    (Tesseract's confidence on a test page rose from 74 to 91.) Skipped quietly if Pillow/numpy are missing."""
    try:
        import numpy as np
        from PIL import Image, ImageFilter, ImageOps
    except ImportError:
        return
    img = ImageOps.autocontrast(Image.open(png).convert("L"), cutoff=1).filter(ImageFilter.GaussianBlur(1))
    a = np.asarray(img)
    hist = np.bincount(a.ravel(), minlength=256).astype(float)
    total, sum_all = a.size, float((np.arange(256) * hist).sum())
    w_b = sum_b = best = 0.0
    thr = 128
    for t in range(256):
        w_b += hist[t]
        if w_b == 0:
            continue
        w_f = total - w_b
        if w_f == 0:
            break
        sum_b += t * hist[t]
        var = w_b * w_f * (sum_b / w_b - (sum_all - sum_b) / w_f) ** 2
        if var > best:
            best, thr = var, t
    bw = img.point(lambda v: 0 if v < thr else 255).filter(ImageFilter.MedianFilter(7))
    bw.save(png)


def parse_line(item):
    """A text line (str), a styled text line {"text", "font", "size", "bold", "align"}, or a photo
    {"raster": base64, "rows": n} -> str, dict with "text", or {"raster": bytes, "rows": n}."""
    if isinstance(item, dict) and "text" in item:
        font, size, align = item.get("font", "A"), int(item.get("size", 1)), item.get("align", "left")
        if font not in FONTS or not 1 <= size <= 8 or align not in ("left", "center", "right"):
            raise ValueError("bad styled line")
        pitch = item.get("pitch")            # optional line pitch in dots (the side-bar calendar uses 24 so blocks touch)
        if pitch is not None and not 8 <= int(pitch) <= 255:
            raise ValueError("bad pitch")
        return {"text": str(item["text"]), "font": font, "size": size, "bold": bool(item.get("bold")), "align": align,
                "pitch": int(pitch) if pitch is not None else None}
    if isinstance(item, dict):
        rows = int(item["rows"])
        raster = base64.b64decode(item["raster"], validate=True)
        if not 1 <= rows <= MAX_IMAGE_ROWS or len(raster) != WIDTH_DOTS // 8 * rows:
            raise ValueError("bad image")
        return {"raster": raster, "rows": rows}
    return str(item)


def encode_text(line: str) -> bytes:
    """PC437 (printer default). Accents are kept where PC437 has them, else stripped, else '?'."""
    out = bytearray()
    for ch in line:
        try:
            out += ch.encode("cp437")
            continue
        except UnicodeEncodeError:
            pass
        base = unicodedata.normalize("NFKD", ch).encode("ascii", "ignore")
        out += base if base else b"?"
    return bytes(out)


def feed(dots: int) -> bytes:
    out = bytearray()
    while dots > 0:
        n = min(dots, 255)
        out += b"\x1bJ" + bytes([n])           # ESC J n: feed n motion units
        dots -= n
    return bytes(out)


def raster_cmds(raster: bytes, rows: int) -> bytes:
    """GS v 0 strips of a WIDTH_DOTS-wide 1-bit image."""
    bpr = WIDTH_DOTS // 8
    out = bytearray()
    for y in range(0, rows, CHUNK_ROWS):
        n = min(CHUNK_ROWS, rows - y)
        out += b"\x1dv0\x00" + struct.pack("<HH", bpr, n) + raster[y * bpr:(y + n) * bpr]
    return bytes(out)


def build_text_job(font: str, size: int, pages: list, density: int = 0, emphasis: bool = False, speed: int = 0, cut_margin_mm: float = 0) -> bytes:
    _, char_h, pitch1 = FONTS[font]
    pitch = pitch1 * size
    job = bytearray(b"\x1b@")                   # initialise
    job += b"\x1dP" + bytes([203, 203])         # GS P: motion units = 1 dot (1/203 in)
    if density:                                 # GS ( K 2 0 49 m: print density, 1-127 = stronger (darker), 0 = standard
        job += b"\x1d(K\x02\x001" + bytes([density])
    if speed:                                   # GS ( K 2 0 50 m: print speed, 1 = slowest ... 17; slower prints heavier
        job += b"\x1d(K\x02\x002" + bytes([speed])
    if emphasis:                                # ESC E 1: emphasized (bold) text, a second way to print darker
        job += b"\x1bE\x01"
    for page in pages:
        lines, footer, rows = page["lines"], page["footer"], page["rows"]
        job += b"\x1bM" + (b"\x01" if font == "B" else b"\x00")
        job += b"\x1d!" + bytes([((size - 1) << 4) | (size - 1)])
        job += b"\x1b3" + bytes([pitch])        # ESC 3 n: line pitch
        job += b"\x1ba\x00"                      # left aligned
        job += feed(PAGE_PAD)
        used = PAGE_PAD
        for line in lines:
            if isinstance(line, dict) and "text" in line:     # styled line: own font, size, weight, alignment
                lp = line.get("pitch") or FONTS[line["font"]][2] * line["size"]
                job += b"\x1bM" + (b"\x01" if line["font"] == "B" else b"\x00")
                job += b"\x1d!" + bytes([((line["size"] - 1) << 4) | (line["size"] - 1)])
                job += b"\x1b3" + bytes([lp]) + b"\x1bE" + (b"\x01" if line["bold"] else b"\x00")
                job += b"\x1ba" + bytes([{"left": 0, "center": 1, "right": 2}[line["align"]]])
                job += encode_text(line["text"]) + b"\n"
                # back to the job's defaults for the lines that follow
                job += b"\x1bE\x00\x1ba\x00\x1bM" + (b"\x01" if font == "B" else b"\x00")
                job += b"\x1d!" + bytes([((size - 1) << 4) | (size - 1)]) + b"\x1b3" + bytes([pitch])
                used += lp
            elif isinstance(line, dict):                # a photo: full-width raster strip
                job += raster_cmds(line["raster"], line["rows"])
                used += line["rows"]
            else:
                job += encode_text(line) + b"\n"
                used += pitch
        if rows is None:
            if not cut_margin_mm:               # with a cut margin, the margin below replaces the page pad
                job += feed(PAGE_PAD)
        else:
            tail = PAGE_PAD + (FOOTER_PITCH if footer else 0)
            if used + tail > rows:
                raise ValueError("page content does not fit the page length")
            job += feed(rows - used - tail)
            if footer:
                job += b"\x1bM\x00\x1d!\x00\x1b3" + bytes([FOOTER_PITCH]) + b"\x1ba\x01"
                job += encode_text(footer) + b"\n" + b"\x1ba\x00"
            job += feed(PAGE_PAD)
        if cut_margin_mm:                       # GS V 66 n: feed to cutter + n dots (1/203 in), partial cut
            job += b"\x1dVB" + bytes([min(round(cut_margin_mm * 203 / 25.4), 255)])
        else:
            job += b"\x1dVB\x00"                # GS V 66 0: feed to cutter, partial cut
    return bytes(job)


def send(job: bytes):
    method, target = locate_printer()
    if method is None:
        raise PrinterError(target)
    if method == "device":
        try:
            with open(target, "wb", buffering=0) as dev:
                dev.write(job)
        except PermissionError:
            raise PrinterError(f"No permission to write to {target} (see README: udev rule).")
        except OSError as e:
            raise PrinterError(f"Could not write to {target}: {e}")
    else:
        r = subprocess.run(["lp", "-d", target, "-o", "raw", "-"], input=job, capture_output=True, timeout=60)
        if r.returncode != 0:
            raise PrinterError(f"CUPS error: {r.stderr.decode(errors='replace').strip()}")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")  # always serve the latest sketch.js
        super().end_headers()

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
        if self.path.split("?")[0] == "/api/printer":
            if not self._host_ok():
                return self._json(403, {"error": "bad host"})
            return self._json(200, printer_status())
        super().do_GET()

    def do_POST(self):
        route = self.path.split("?")[0]
        if route not in ("/api/print", "/api/print-text", "/api/pdf-text", "/api/pdf-images", "/api/pdf-ocr", "/api/detect-text", "/api/scan"):
            return self._json(404, {"error": "not found"})
        # Only our own pages may print: right Host, same Origin, and a JSON content type
        # (which a foreign page can't send without a CORS preflight we never approve).
        origin = self.headers.get("Origin")
        if not self._host_ok() or (origin and origin.replace("http://", "") not in ALLOWED_HOSTS):
            return self._json(403, {"error": "forbidden"})
        if route == "/api/pdf-text":
            return self._pdf_text()
        if route == "/api/pdf-images":
            return self._pdf_images()
        if route == "/api/pdf-ocr":
            return self._pdf_ocr()
        if route == "/api/detect-text":
            return self._detect_text()
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return self._json(415, {"error": "expected application/json"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_TEXT_BYTES:
                return self._json(413, {"error": "bad size"})
            req = json.loads(self.rfile.read(length))
        except (ValueError, TypeError):
            return self._json(400, {"error": "malformed request"})
        if route == "/api/print-text":
            return self._print_text(req)
        if route == "/api/scan":
            return self._scan(req)
        try:
            width, height = int(req["width"]), int(req["height"])
            raster = base64.b64decode(req["data"], validate=True)
            cut_margin_mm = float(req.get("cutMarginMm", 0))   # optional; the drawing tools send 9
            cuts = [int(c) for c in req.get("cuts", [])]       # optional: cut mid-print after these rows
            speed = int(req.get("speed", 0))                   # optional: print speed 1-17 (0 = printer default); slower = darker
            if not 0 <= speed <= 17:
                raise ValueError
        except (KeyError, ValueError, TypeError, binascii.Error):
            return self._json(400, {"error": "malformed request"})
        long_job = bool(req.get("long"))                       # optional: a single long strip (the tile printer sets it above 2400 rows)
        max_rows = MAX_STRIP_ROWS if (cuts or long_job) else MAX_ROWS
        if len(cuts) > 60 or any(not 8 <= c < height for c in cuts):
            return self._json(400, {"error": "cuts must be up to 60 row numbers inside the print"})
        if width != WIDTH_DOTS or not 8 <= height <= max_rows or len(raster) != WIDTH_DOTS // 8 * height:
            return self._json(400, {"error": f"expected width {WIDTH_DOTS}, height 8-{max_rows}"})
        if not 0 <= cut_margin_mm <= 30:
            return self._json(400, {"error": "cutMarginMm must be 0-30"})

        OUT.mkdir(exist_ok=True)
        (OUT / "last.pbm").write_bytes(f"P4\n{width} {height}\n".encode() + raster)
        job = build_job(raster, height, cut_margin_mm, cuts, speed, cut=req.get("cut", True) is not False)   # optional: false = no cut at the end (video printer chunks)
        (OUT / "last.escpos").write_bytes(job)
        self._send_job(job)

    def _pdf_text(self):
        if not self.headers.get("Content-Type", "").startswith("application/pdf"):
            return self._json(415, {"error": "expected application/pdf"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_PDF_BYTES:
            return self._json(413, {"error": "bad size"})
        data = self.rfile.read(length)
        args = ["pdftotext", "-enc", "UTF-8"] + (["-layout"] if "layout=1" in self.path else []) + ["-", "-"]
        try:
            r = subprocess.run(args, input=data, capture_output=True, timeout=120)
        except FileNotFoundError:
            return self._json(501, {"error": "pdftotext is not installed on this machine"})
        except subprocess.TimeoutExpired:
            return self._json(504, {"error": "PDF took too long to read"})
        if r.returncode != 0:
            return self._json(422, {"error": "Could not read that PDF: " + r.stderr.decode(errors="replace").strip()[:200]})
        self._json(200, {"text": r.stdout.decode("utf-8", errors="replace")})

    def _pdf_ocr(self):
        """Render each page of a scanned PDF and read it with Tesseract. Pages are joined with a form feed
        so the cleanup can see the page breaks."""
        if not self.headers.get("Content-Type", "").startswith("application/pdf"):
            return self._json(415, {"error": "expected application/pdf"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_PDF_BYTES:
            return self._json(413, {"error": "bad size"})
        data = self.rfile.read(length)
        if not shutil.which("tesseract"):
            return self._json(501, {"error": OCR_INSTALL})
        lang = "eng"
        m = re.search(r"lang=([a-z_+]+)", self.path)
        if m:
            lang = m.group(1)
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / "in.pdf").write_bytes(data)
            try:
                r = subprocess.run(["pdftoppm", "-r", "300", "-gray", "-png", "-l", str(MAX_OCR_PAGES), str(tmp / "in.pdf"), str(tmp / "pg")],
                                   capture_output=True, timeout=300)
            except FileNotFoundError:
                return self._json(501, {"error": "pdftoppm is not installed on this machine"})
            except subprocess.TimeoutExpired:
                return self._json(504, {"error": "Rendering the PDF took too long"})
            if r.returncode != 0:
                return self._json(422, {"error": "Could not read that PDF: " + r.stderr.decode(errors="replace").strip()[:200]})
            pages = sorted(tmp.glob("pg-*.png"))

            def ocr(png):
                clean_page_image(png)
                # one OpenMP thread per Tesseract: we already run several pages at once, and letting each use every
                # core makes them fight (load 15 on 4 cores) and run far slower
                out = subprocess.run(["tesseract", str(png), "stdout", "-l", lang, "--psm", "3"],
                                     capture_output=True, timeout=300, env={**os.environ, "OMP_THREAD_LIMIT": "1"})
                if out.returncode != 0:
                    raise RuntimeError(out.stderr.decode(errors="replace").strip()[:200])
                return out.stdout.decode("utf-8", errors="replace").replace("\f", "").rstrip()

            try:
                with ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 2)) as pool:
                    texts = list(pool.map(ocr, pages))
            except subprocess.TimeoutExpired:
                return self._json(504, {"error": "OCR took too long"})
            except RuntimeError as e:
                return self._json(422, {"error": f"OCR failed: {e}"})
        self._json(200, {"text": "\f".join(texts) + "\f", "pages": len(texts)})

    def _detect_text(self):
        """Image (PNG/JPEG bytes) -> word boxes from Tesseract, as fractions of the image size:
        {"words": [{"x","y","w","h","conf","line"}]}. Used by the Censor Printer to find text to hide."""
        if not self.headers.get("Content-Type", "").startswith("image/"):
            return self._json(415, {"error": "expected an image"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_PDF_BYTES:
            return self._json(413, {"error": "bad size"})
        data = self.rfile.read(length)
        if not shutil.which("tesseract"):
            return self._json(501, {"error": OCR_INSTALL})
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "in.img"
            src.write_bytes(data)
            try:
                r = subprocess.run(["tesseract", str(src), "stdout", "--psm", "11", "tsv"],
                                   capture_output=True, timeout=120)
            except subprocess.TimeoutExpired:
                return self._json(504, {"error": "Text detection took too long"})
            if r.returncode != 0:
                return self._json(422, {"error": "Could not read that image: " + r.stderr.decode(errors="replace").strip()[:200]})
        rows = [l.split("\t") for l in r.stdout.decode("utf-8", errors="replace").splitlines()[1:]]
        rows = [c for c in rows if len(c) == 12]
        full = [c for c in rows if c[0] == "1"]            # level 1 = the page: gives the image size
        if not full:
            return self._json(200, {"words": []})
        iw, ih = int(full[0][8]), int(full[0][9])
        words = []
        for c in rows:
            if c[0] != "5" or not c[11].strip():
                continue
            conf = float(c[10])
            if conf < 20:
                continue
            x, y, w, h = (int(v) for v in c[6:10])
            words.append({"x": x / iw, "y": y / ih, "w": w / iw, "h": h / ih, "conf": conf, "text": c[11],
                          "line": f"{c[2]}-{c[3]}-{c[4]}"})
        self._json(200, {"words": words})

    def _pdf_images(self):
        if not self.headers.get("Content-Type", "").startswith("application/pdf"):
            return self._json(415, {"error": "expected application/pdf"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_PDF_BYTES:
            return self._json(413, {"error": "bad size"})
        data = self.rfile.read(length)
        images = []
        with tempfile.TemporaryDirectory() as tmp:
            pdf = Path(tmp) / "in.pdf"
            pdf.write_bytes(data)
            try:
                r = subprocess.run(["pdfimages", "-png", "-p", str(pdf), str(Path(tmp) / "img")],
                                   capture_output=True, timeout=120)
            except FileNotFoundError:
                return self._json(501, {"error": "pdfimages is not installed on this machine"})
            except subprocess.TimeoutExpired:
                return self._json(504, {"error": "PDF took too long to read"})
            if r.returncode != 0:
                return self._json(422, {"error": "Could not read that PDF: " + r.stderr.decode(errors="replace").strip()[:200]})
            total = 0
            for f in sorted(Path(tmp).glob("img-*.png")):
                m = re.match(r"img-(\d+)-(\d+)\.png", f.name)
                raw = f.read_bytes()
                if not m or raw[:8] != b"\x89PNG\r\n\x1a\n":
                    continue
                width, height = struct.unpack(">II", raw[16:24])
                if width < 60 or height < 60:                  # icons, rules, masks
                    continue
                total += len(raw)
                if len(images) >= 60 or total > 40_000_000:
                    break
                images.append({"page": int(m.group(1)), "width": width, "height": height,
                               "png": base64.b64encode(raw).decode()})
            try:
                describe_images(pdf, Path(tmp), images)
            except Exception:                                  # positions are a bonus: never fail the extraction
                pass
        self._json(200, {"images": images})

    def _print_text(self, req):
        try:
            font, size = req["font"], int(req["size"])
            pages = [{"lines": [parse_line(l) for l in p["lines"]],
                      "footer": str(p["footer"]) if p.get("footer") else None,
                      "rows": int(p["rows"]) if p.get("rows") else None} for p in req["pages"]]
            if font not in FONTS or not 1 <= size <= 8 or not pages:
                raise ValueError
            if any(p["rows"] is not None and not 100 <= p["rows"] <= MAX_ROWS for p in pages):
                raise ValueError
            density, emphasis = int(req.get("density", 0)), bool(req.get("emphasis", False))
            speed = int(req.get("speed", 0))
            cut_margin = float(req.get("cutMarginMm", 0))
            if not 0 <= density <= 127 or not 0 <= speed <= 17 or not 0 <= cut_margin <= 30:
                raise ValueError
            job = build_text_job(font, size, pages, density, emphasis, speed, cut_margin)
        except (KeyError, ValueError, TypeError):
            return self._json(400, {"error": "malformed or oversized text job"})
        OUT.mkdir(exist_ok=True)
        (OUT / "last-text.escpos").write_bytes(job)
        self._send_job(job)

    def _scan(self, req):
        """Flatbed scan -> PNG bytes (Content-Type image/png). One scan at a time. The device is the first one
        `scanimage -L` lists (eSCL/airscan preferred), or SCANNER_DEVICE."""
        if not shutil.which("scanimage"):
            return self._json(501, {"error": "scanimage is not installed (sudo apt install sane-utils sane-airscan)"})
        try:
            dpi = int(req.get("dpi", 300))
            mode = "Color" if req.get("mode") == "Color" else "Gray"
            geo = {k: float(req[k]) for k in ("x", "y", "w", "h") if req.get(k) is not None}
            if dpi not in (100, 200, 300, 600) or any(v < 0 for v in geo.values()):
                raise ValueError
        except (ValueError, TypeError):
            return self._json(400, {"error": "malformed scan request"})
        if not SCAN_LOCK.acquire(blocking=False):
            return self._json(409, {"error": "A scan is already running"})
        try:
            dev = os.environ.get("SCANNER_DEVICE")
            if not dev:
                lst = subprocess.run(["scanimage", "-f", "%d|%v %m%n"], capture_output=True, text=True, timeout=30).stdout
                devs = [l.split("|")[0] for l in lst.splitlines() if "|" in l]
                dev = next((d for d in devs if d.startswith("airscan:")), devs[0] if devs else None)
            if not dev:
                return self._json(503, {"error": "No scanner found (scanimage -L lists none)"})
            cmd = ["scanimage", "-d", dev, "--format=tiff", "--resolution", str(dpi), "--mode", mode, "--source", "Flatbed"]
            if {"x", "y", "w", "h"} <= geo.keys():
                cmd += ["-l", f"{geo['x']:.1f}", "-t", f"{geo['y']:.1f}", "-x", f"{geo['w']:.1f}", "-y", f"{geo['h']:.1f}"]
            try:
                r = subprocess.run(cmd, capture_output=True, timeout=180)
            except subprocess.TimeoutExpired:
                return self._json(504, {"error": "The scan took too long"})
            if r.returncode != 0 or not r.stdout:
                return self._json(502, {"error": "Scan failed: " + r.stderr.decode(errors="replace").strip()[-200:]})
            with tempfile.TemporaryDirectory() as tmp:
                src, dst = Path(tmp) / "s.tif", Path(tmp) / "s.png"
                src.write_bytes(r.stdout)
                from PIL import Image
                Image.open(src).save(dst, "PNG")
                png = dst.read_bytes()
        finally:
            SCAN_LOCK.release()
        OUT.mkdir(exist_ok=True)
        (OUT / "last-scan.png").write_bytes(png)
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Content-Length", str(len(png)))
        self.end_headers()
        self.wfile.write(png)

    def _send_job(self, job):
        try:
            send(job)
        except PrinterError as e:
            return self._json(503, {"error": str(e)})
        except subprocess.TimeoutExpired:
            return self._json(504, {"error": "printer timed out"})
        self._json(200, {"ok": True, "bytes": len(job)})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Serving {ROOT} on http://localhost:{PORT}", flush=True)
    srv.serve_forever()
