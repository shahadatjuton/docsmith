"""Write text in any script onto PDF pages.

Latin-1 text uses the built-in Helvetica (fast, tiny). Everything else (Bengali, Hindi, Arabic, Cyrillic, Greek…)
is laid out by MuPDF's HTML engine (HarfBuzz shaping) with the bundled Noto fonts, then stamped onto the page
as real, searchable vector text.
"""
from __future__ import annotations

import html
import math
from functools import lru_cache
from pathlib import Path

import pymupdf

FONT = "helv"
FONT_DIR = Path(__file__).resolve().parent / "fonts"
UNICODE_DOCS: set[int] = set()  # ids of documents that received embedded Noto text

_CSS = """
@font-face { font-family: ns; src: url(NotoSans-Regular.ttf); }
@font-face { font-family: ns; src: url(NotoSans-Bold.ttf); font-weight: bold; }
@font-face { font-family: nb; src: url(NotoSansBengali-Regular.ttf); }
@font-face { font-family: nb; src: url(NotoSansBengali-Bold.ttf); font-weight: bold; }
@font-face { font-family: nd; src: url(NotoSansDevanagari-Regular.ttf); }
@font-face { font-family: nd; src: url(NotoSansDevanagari-Bold.ttf); font-weight: bold; }
@font-face { font-family: na; src: url(NotoSansArabic-Regular.ttf); }
@font-face { font-family: na; src: url(NotoSansArabic-Bold.ttf); font-weight: bold; }
p { margin: 0; white-space: nowrap; font-family: ns, nb, nd, na; }
"""


def is_simple(text: str) -> bool:
    """True if the built-in Helvetica can show every character."""
    return all(ord(c) < 256 for c in text)


def _is_rtl(text: str) -> bool:
    for c in text:
        o = ord(c)
        if 0x0600 <= o <= 0x08FF or 0xFB50 <= o <= 0xFEFF:
            return True
        if c.isalpha():
            return False
    return False


@lru_cache(maxsize=64)
def _stamp(text: str, size: float, color: tuple, opacity: float):
    """Lay out one line; returns (single-page doc cropped to the text, width, height, ascent)."""
    doc = pymupdf.open()
    page = doc.new_page(width=max(200, size * len(text) * 1.6 + 50), height=size * 4)
    rgb = "#%02x%02x%02x" % tuple(round(c * 255) for c in color)
    css = _CSS + f"p {{ font-size: {size}px; color: {rgb}; }}"
    direction = ' dir="rtl"' if _is_rtl(text) else ""
    page.insert_htmlbox(page.rect, f"<p{direction}>{html.escape(text)}</p>", css=css,
                        archive=pymupdf.Archive(str(FONT_DIR)), opacity=opacity)
    spans = [s for b in page.get_text("dict")["blocks"] for line in b.get("lines", []) for s in line["spans"]]
    if not spans:
        return doc, 0.0, 0.0, 0.0
    box = pymupdf.Rect(spans[0]["bbox"])
    for s in spans[1:]:
        box |= s["bbox"]
    pad = size * 0.05
    box = pymupdf.Rect(box.x0 - pad, box.y0 - pad, box.x1 + pad, box.y1 + pad) & page.mediabox
    ascent = spans[0]["origin"][1] - box.y0
    page.set_cropbox(box)
    return doc, box.width, box.height, ascent


def text_width(text: str, size: float) -> float:
    if is_simple(text):
        return pymupdf.get_text_length(text, FONT, size)
    return _stamp(text, size, (0, 0, 0), 1.0)[1]


def put_text(page: pymupdf.Page, point: pymupdf.Point, text: str, size: float,
             color=(0, 0, 0), opacity: float = 1.0, angle: float = 0.0) -> None:
    """Draw `text` with its baseline starting at `point` (visible page coordinates), rotated `angle`° CCW."""
    if is_simple(text):
        p = point * page.derotation_matrix
        morph = None
        if angle:
            pivot = pymupdf.Point(p.x + pymupdf.get_text_length(text, FONT, size) / 2, p.y - size / 3)
            morph = (pivot, pymupdf.Matrix(angle))
        page.insert_text(p, text, fontsize=size, fontname=FONT, color=color,
                         fill_opacity=opacity, rotate=page.rotation, morph=morph, overlay=True)
        return

    src, w, h, ascent = _stamp(text, size, tuple(color), float(opacity))
    if not w:
        return
    # Box of the unrotated text in visible coordinates, then the bounding box after rotating around its centre.
    cx, cy = point.x + w / 2, point.y - ascent + h / 2
    a = math.radians(angle)
    bw = abs(w * math.cos(a)) + abs(h * math.sin(a))
    bh = abs(w * math.sin(a)) + abs(h * math.cos(a))
    target = pymupdf.Rect(cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2)
    UNICODE_DOCS.add(id(page.parent))  # remember: fonts need subsetting before saving
    page.show_pdf_page(target * page.derotation_matrix, src, 0, rotate=angle + page.rotation, overlay=True)
