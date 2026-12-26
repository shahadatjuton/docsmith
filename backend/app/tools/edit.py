"""Page content tools: watermark, page numbers, header/footer, redact, flatten, metadata."""
from __future__ import annotations

import datetime as dt
import io
from pathlib import Path

import pymupdf
from PIL import Image

from . import IMAGES, PDF, tool
from ..utils import (
    ToolError,
    hex_to_rgb,
    open_pdf,
    parse_pages,
    save_pdf,
    stem,
    to_bool,
    to_float,
)

from ..textrender import put_text as _put_text, text_width


def _anchor(rect: pymupdf.Rect, position: str, width: float, size: float, margin: float):
    v, _, h = position.partition("-")
    if h == "left":
        x = rect.x0 + margin
    elif h == "right":
        x = rect.x1 - margin - width
    else:
        x = rect.x0 + (rect.width - width) / 2
    if v == "top":
        y = rect.y0 + margin + size
    elif v == "middle":
        y = rect.y0 + rect.height / 2 + size / 3
    else:
        y = rect.y1 - margin
    return pymupdf.Point(x, y)


@tool("watermark", accept=PDF | IMAGES, max_files=2)
def watermark(files, opts, workdir: Path) -> Path:
    pdfs = [f for f in files if f.suffix.lower() == ".pdf"]
    images = [f for f in files if f.suffix.lower() in IMAGES]
    if len(pdfs) != 1:
        raise ToolError("Upload exactly one PDF (plus an optional image to use as watermark).")
    doc = open_pdf(pdfs[0])
    opacity = to_float(opts.get("opacity"), 0.3, 0.02, 1)
    angle = to_float(opts.get("rotation"), 45, -180, 180)
    position = opts.get("position", "middle-center")
    layer_below = opts.get("layer") == "below"
    pages = parse_pages(opts.get("pages"), doc.page_count)

    if images:
        im = Image.open(images[0]).convert("RGBA")
        alpha = im.getchannel("A").point(lambda a: int(a * opacity))
        im.putalpha(alpha)
        buf = io.BytesIO()
        im.save(buf, "PNG")
        data = buf.getvalue()
        scale = to_float(opts.get("image_scale"), 50, 5, 100) / 100
        for pno in pages:
            page = doc[pno]
            r = page.rect
            w = r.width * scale
            h = w * im.height / im.width
            if h > r.height * scale:
                h = r.height * scale
                w = h * im.width / im.height
            pt = _anchor(r, position, w, h, 24)
            box = pymupdf.Rect(pt.x, pt.y - h, pt.x + w, pt.y)
            if position.startswith("middle"):
                box = pymupdf.Rect(pt.x, r.y0 + (r.height - h) / 2, pt.x + w, r.y0 + (r.height + h) / 2)
            page.insert_image(box * page.derotation_matrix, stream=data, overlay=not layer_below,
                              rotate=(-page.rotation) % 360)
    else:
        text = (opts.get("text") or "").strip()
        if not text:
            raise ToolError("Enter the watermark text (or upload an image).")
        size = to_float(opts.get("font_size"), 48, 6, 300)
        color = hex_to_rgb(opts.get("color"), (0.8, 0, 0))
        width = text_width(text, size)
        for pno in pages:
            page = doc[pno]
            r = page.rect
            if position == "tiled":
                step_x, step_y = width + size * 3, size * 6
                y = r.y0 + size
                while y < r.y1 + step_y:
                    x = r.x0 - width / 2
                    while x < r.x1:
                        _put_text(page, pymupdf.Point(x, y), text, size, color, opacity, angle)
                        x += step_x
                    y += step_y
            else:
                _put_text(page, _anchor(r, position, width, size, 36), text, size, color, opacity, angle)
            if layer_below:
                page.clean_contents()
    return save_pdf(doc, workdir / f"{stem(pdfs[0])}_watermarked.pdf")


def _fill_template(tpl: str, n: int, total: int, filename: str) -> str:
    return (tpl.replace("{n}", str(n)).replace("{total}", str(total))
               .replace("{date}", dt.date.today().isoformat()).replace("{filename}", filename))


@tool("page_numbers")
def page_numbers(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    tpl = opts.get("template") or "{n}"
    position = opts.get("position", "bottom-center")
    size = to_float(opts.get("font_size"), 11, 5, 72)
    margin = to_float(opts.get("margin"), 10, 0, 100) * 72 / 25.4
    color = hex_to_rgb(opts.get("color"), (0, 0, 0))
    start = int(to_float(opts.get("start"), 1))
    pages = parse_pages(opts.get("pages"), doc.page_count)
    total = len(pages) + start - 1
    for i, pno in enumerate(pages):
        page = doc[pno]
        text = _fill_template(tpl, i + start, total, files[0].stem)
        width = text_width(text, size)
        _put_text(page, _anchor(page.rect, position, width, size, margin), text, size, color)
    return save_pdf(doc, workdir / f"{stem(files[0])}_numbered.pdf")


@tool("header_footer")
def header_footer(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    header = opts.get("header") or ""
    footer = opts.get("footer") or ""
    if not header.strip() and not footer.strip():
        raise ToolError("Enter a header and/or footer text.")
    align = opts.get("align", "center")
    size = to_float(opts.get("font_size"), 10, 5, 72)
    margin = to_float(opts.get("margin"), 10, 0, 100) * 72 / 25.4
    color = hex_to_rgb(opts.get("color"), (0.2, 0.2, 0.2))
    pages = parse_pages(opts.get("pages"), doc.page_count)
    for i, pno in enumerate(pages):
        page = doc[pno]
        for tpl, v in ((header, "top"), (footer, "bottom")):
            if tpl.strip():
                text = _fill_template(tpl, i + 1, len(pages), files[0].stem)
                width = text_width(text, size)
                _put_text(page, _anchor(page.rect, f"{v}-{align}", width, size, margin), text, size, color)
    return save_pdf(doc, workdir / f"{stem(files[0])}_header_footer.pdf")


@tool("redact")
def redact(files, opts, workdir: Path) -> Path:
    import re

    doc = open_pdf(files[0])
    raw = opts.get("terms") or ""
    terms = [t.strip() for t in re.split(r"[\n,]", raw) if t.strip()]
    patterns = {
        "emails": r"[\w.+-]+@[\w-]+\.[\w.-]+",
        "phones": r"\+?\d[\d\s().-]{7,}\d",
        "numbers": r"\b\d{4,}\b",
    }
    regexes = [re.compile(patterns[k]) for k in patterns if to_bool(opts.get(k))]
    if not terms and not regexes:
        raise ToolError("Enter at least one word/phrase or choose a pattern to redact.")
    fill = hex_to_rgb(opts.get("color"), (0, 0, 0))
    count = 0
    for pno in parse_pages(opts.get("pages"), doc.page_count):
        page = doc[pno]
        found = list(terms)
        if regexes:
            text = page.get_text()
            for rx in regexes:
                found.extend(m.group(0).strip() for m in rx.finditer(text))
        for term in set(found):
            for quad in page.search_for(term, quads=True):
                page.add_redact_annot(quad, fill=fill)
                count += 1
        page.apply_redactions()
    if not count:
        raise ToolError("None of the given text was found in the document.")
    if to_bool(opts.get("strip_metadata", "true")):
        doc.set_metadata({})
        doc.del_xml_metadata()
    return save_pdf(doc, workdir / f"{stem(files[0])}_redacted.pdf", garbage=4, clean=True)


@tool("flatten")
def flatten(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    doc.bake(annots=True, widgets=True)
    return save_pdf(doc, workdir / f"{stem(files[0])}_flattened.pdf")


META_KEYS = ("title", "author", "subject", "keywords", "creator", "producer")


@tool("metadata")
def metadata(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    if opts.get("mode") == "strip":
        doc.set_metadata({})
        doc.del_xml_metadata()
    else:
        meta = dict(doc.metadata or {})
        for k in META_KEYS:
            if k in opts:
                meta[k] = opts[k]
        doc.set_metadata(meta)
    return save_pdf(doc, workdir / f"{stem(files[0])}.pdf")


@tool("grayscale", heavy=True)
def grayscale(files, opts, workdir: Path) -> Path:
    """Render-free grayscale: recolor images and vector colors via MuPDF where possible."""
    doc = open_pdf(files[0])
    try:
        doc.recolor(1)  # 1 = gray components
    except Exception as exc:  # noqa: BLE001
        raise ToolError("This PDF could not be converted to grayscale.") from exc
    return save_pdf(doc, workdir / f"{stem(files[0])}_grayscale.pdf", garbage=4)
