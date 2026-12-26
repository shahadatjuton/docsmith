"""Conversions to and from PDF."""
from __future__ import annotations

import html
import io
import os
import tempfile
from pathlib import Path

import pymupdf
from PIL import Image, ImageOps

from . import IMAGES, OFFICE, PDF, tool
from ..utils import (
    ToolError,
    open_pdf,
    parse_pages,
    run_cmd,
    save_pdf,
    single_or_zip,
    stem,
    to_float,
    which,
    zip_files,
)

# --------------------------------------------------------------------------- from PDF


@tool("pdf_to_word", heavy=True)
def pdf_to_word(files, opts, workdir: Path) -> Path:
    from pdf2docx import Converter

    src = files[0]
    doc = open_pdf(src)  # validate (and reject encrypted files) with a friendly error
    if not any(page.get_text().strip() for page in doc):
        opts["__warning"] = ("This PDF looks scanned (it has no text), so the Word file only contains images. "
                             "Run the OCR tool first to get editable text.")
    doc.close()
    out = workdir / f"{stem(src)}.docx"
    cv = Converter(str(src))
    try:
        cv.convert(str(out), multi_processing=False)
    finally:
        cv.close()
    return out


def _words_to_rows(page: pymupdf.Page, gap: float = 9.0) -> list[list[str]]:
    """Fallback for pages without detected tables: split each text line into cells on large gaps."""
    lines: dict[tuple[int, int], list] = {}
    for w in page.get_text("words", sort=True):
        lines.setdefault((w[5], w[6]), []).append(w)
    rows = []
    for words in sorted(lines.values(), key=lambda ws: (round(ws[0][1]), ws[0][0])):
        words.sort(key=lambda w: w[0])
        cells, cur, last_x1 = [], [], None
        for w in words:
            if last_x1 is not None and w[0] - last_x1 > gap:
                cells.append(" ".join(cur))
                cur = []
            cur.append(w[4])
            last_x1 = w[2]
        cells.append(" ".join(cur))
        rows.append(cells)
    return rows


def _cell_value(v):
    if v is None:
        return None
    s = str(v).strip()
    num = s.replace(",", "")
    try:
        if num and num.lstrip("-").replace(".", "", 1).isdigit():
            return float(num) if "." in num else int(num)
    except ValueError:
        pass
    return s


@tool("pdf_to_excel", heavy=True)
def pdf_to_excel(files, opts, workdir: Path) -> Path:
    from openpyxl import Workbook
    from openpyxl.utils import get_column_letter

    src = files[0]
    doc = open_pdf(src)
    wb = Workbook()
    wb.remove(wb.active)
    mode = opts.get("mode", "tables")
    one_sheet = opts.get("layout", "per_table") == "single"
    single = wb.create_sheet("Data") if one_sheet else None

    def write(ws, rows):
        for r in rows:
            ws.append([_cell_value(c) for c in r])
        for col in ws.columns:
            width = max((len(str(c.value)) for c in col if c.value is not None), default=8)
            ws.column_dimensions[get_column_letter(col[0].column)].width = min(60, width + 2)

    found = 0
    for pno in parse_pages(opts.get("pages"), doc.page_count):
        page = doc[pno]
        tables = []
        if mode == "tables":
            try:
                tables = [t.extract() for t in page.find_tables().tables]
            except Exception:  # noqa: BLE001
                tables = []
        if not tables:
            rows = _words_to_rows(page)
            if rows:
                tables = [rows]
        for ti, rows in enumerate(tables, 1):
            found += 1
            if single is not None:
                write(single, rows)
                single.append([])
            else:
                name = f"Page {pno + 1}" + (f" ({ti})" if len(tables) > 1 else "")
                write(wb.create_sheet(name[:31]), rows)
    doc.close()
    if not found:
        raise ToolError("No text or tables were found. This looks like a scanned PDF — run the OCR tool first, then convert.")
    if opts.get("format") == "csv":
        import csv

        csvs = []
        for ws in wb.worksheets:
            path = workdir / f"{stem(src)}_{ws.title.replace(' ', '_').replace('(', '').replace(')', '')}.csv"
            with path.open("w", newline="", encoding="utf-8-sig") as fh:  # BOM so Excel detects UTF-8
                w = csv.writer(fh)
                for row in ws.iter_rows(values_only=True):
                    w.writerow(["" if v is None else v for v in row])
            csvs.append(path)
        return single_or_zip(csvs, workdir, f"{stem(src)}_csv.zip")
    out = workdir / f"{stem(src)}.xlsx"
    wb.save(out)
    return out


@tool("pdf_to_powerpoint", heavy=True)
def pdf_to_powerpoint(files, opts, workdir: Path) -> Path:
    from pptx import Presentation
    from pptx.util import Emu

    src = files[0]
    doc = open_pdf(src)
    dpi = int(to_float(opts.get("dpi"), 150, 72, 300))
    prs = Presentation()
    first = doc[0].rect
    prs.slide_width = Emu(int(first.width * 12700))
    prs.slide_height = Emu(int(first.height * 12700))
    blank = prs.slide_layouts[6]
    for page in doc:
        slide = prs.slides.add_slide(blank)
        png = page.get_pixmap(dpi=dpi).tobytes("png")
        slide.shapes.add_picture(io.BytesIO(png), 0, 0, prs.slide_width, prs.slide_height)
        text = page.get_text().strip()
        if text:
            slide.notes_slide.notes_text_frame.text = text[:5000]
    doc.close()
    out = workdir / f"{stem(src)}.pptx"
    prs.save(out)
    return out


@tool("pdf_to_image")
def pdf_to_image(files, opts, workdir: Path) -> Path:
    src = files[0]
    doc = open_pdf(src)
    fmt = opts.get("format", "jpg").lower()
    dpi = int(to_float(opts.get("dpi"), 150, 36, 400))
    quality = int(to_float(opts.get("quality"), 85, 10, 100))
    outputs = []
    pages = parse_pages(opts.get("pages"), doc.page_count)
    if len(pages) * dpi > 300 * 400:
        raise ToolError("Too many pages at this resolution. Lower the DPI or select fewer pages.")
    for pno in pages:
        pix = doc[pno].get_pixmap(dpi=dpi, alpha=False)
        out = workdir / f"{stem(src)}_page{pno + 1}.{fmt}"
        if fmt == "png":
            pix.save(out)
        elif fmt == "webp":
            Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(out, "WEBP", quality=quality)
        else:
            pix.save(out, jpg_quality=quality)
        outputs.append(out)
    doc.close()
    return single_or_zip(outputs, workdir, f"{stem(src)}_images.zip")


@tool("pdf_to_text")
def pdf_to_text(files, opts, workdir: Path) -> Path:
    src = files[0]
    doc = open_pdf(src)
    parts = []
    for pno in parse_pages(opts.get("pages"), doc.page_count):
        parts.append(f"===== Page {pno + 1} =====\n{doc[pno].get_text(sort=True)}")
    doc.close()
    out = workdir / f"{stem(src)}.txt"
    out.write_text("\n\n".join(parts), encoding="utf-8")
    return out


@tool("pdf_to_html")
def pdf_to_html(files, opts, workdir: Path) -> Path:
    src = files[0]
    doc = open_pdf(src)
    body = []
    for page in doc:
        body.append(f'<section class="page" id="page-{page.number + 1}">{page.get_text("xhtml")}</section>')
    doc.close()
    title = html.escape(src.stem)
    out = workdir / f"{stem(src)}.html"
    out.write_text(
        f"<!doctype html><html><head><meta charset='utf-8'><title>{title}</title>"
        "<style>body{font-family:sans-serif;max-width:900px;margin:auto;padding:16px}"
        ".page{border-bottom:1px solid #ccc;padding:24px 0}img{max-width:100%}</style>"
        f"</head><body>{''.join(body)}</body></html>",
        encoding="utf-8",
    )
    return out


@tool("pdf_to_pdfa", heavy=True)
def pdf_to_pdfa(files, opts, workdir: Path) -> Path:
    gs = which("gs", "gswin64c", "gswin32c")
    if not gs:
        raise ToolError("PDF/A conversion isn't available on this server (Ghostscript is not installed).")
    src = files[0]
    open_pdf(src).close()
    level = opts.get("level", "2")
    out = workdir / f"{stem(src)}_pdfa.pdf"
    run_cmd([
        gs, f"-dPDFA={level}", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-dNOOUTERSAVE",
        "-sColorConversionStrategy=RGB", "-dPDFACompatibilityPolicy=1",
        "-sDEVICE=pdfwrite", f"-sOutputFile={out}", str(src),
    ], timeout=300)
    return out


# --------------------------------------------------------------------------- to PDF


def office_convert(files: list[Path], workdir: Path) -> list[Path]:
    """Convert Office/HTML/text files to PDF with LibreOffice. Returns PDFs in the input order."""
    soffice = which("soffice", "libreoffice")
    if not soffice:
        win = Path(os.environ.get("PROGRAMFILES", "C:/Program Files")) / "LibreOffice/program/soffice.exe"
        soffice = str(win) if win.exists() else None
    if not soffice:
        raise ToolError("Office conversion isn't available on this server (LibreOffice is not installed).")
    outdir = workdir / "office_out"
    outdir.mkdir(exist_ok=True)
    # A private profile dir lets several conversions run in parallel.
    with tempfile.TemporaryDirectory() as profile:
        run_cmd([
            soffice, f"-env:UserInstallation=file:///{Path(profile).as_posix().lstrip('/')}",
            "--headless", "--norestore", "--convert-to", "pdf", "--outdir", str(outdir),
            *[str(f) for f in files],
        ], timeout=240)
    outputs = []
    for f in files:
        pdf = outdir / f"{f.stem}.pdf"
        if not pdf.exists():
            raise ToolError(f"'{f.name}' could not be converted.")
        outputs.append(pdf)
    return outputs


@tool("office_to_pdf", accept=OFFICE, max_files=20, heavy=True)
def office_to_pdf(files, opts, workdir: Path) -> Path:
    outputs = office_convert(files, workdir)
    if len(outputs) > 1 and opts.get("merge") in ("true", "1", "on"):
        merged = pymupdf.open()
        for o in outputs:
            merged.insert_pdf(pymupdf.open(o))
        return save_pdf(merged, workdir / "converted.pdf")
    return single_or_zip(outputs, workdir, "converted.zip")


PAGE_SIZES = {"a4": pymupdf.paper_rect("a4"), "letter": pymupdf.paper_rect("letter"),
              "legal": pymupdf.paper_rect("legal"), "a3": pymupdf.paper_rect("a3")}


def _load_image(path: Path) -> tuple[bytes, int, int]:
    try:
        im = Image.open(path)
        im.seek(0)
        im = ImageOps.exif_transpose(im)
    except Exception as exc:  # noqa: BLE001
        raise ToolError(f"'{path.name}' is not a valid image.") from exc
    buf = io.BytesIO()
    if im.mode in ("RGBA", "LA", "P"):
        im.convert("RGBA").save(buf, "PNG", optimize=True)
    else:
        im.convert("RGB").save(buf, "JPEG", quality=92)
    return buf.getvalue(), im.width, im.height


@tool("images_to_pdf", accept=IMAGES, max_files=100)
def images_to_pdf(files, opts, workdir: Path) -> Path:
    size = opts.get("page_size", "fit").lower()
    orientation = opts.get("orientation", "auto")
    margin = to_float(opts.get("margin"), 0, 0, 100) * 72 / 25.4
    doc = pymupdf.open()
    for f in files:
        data, w, h = _load_image(f)
        if size == "fit":
            page_rect = pymupdf.Rect(0, 0, w * 0.75 + 2 * margin, h * 0.75 + 2 * margin)
        else:
            base = PAGE_SIZES.get(size, PAGE_SIZES["a4"])
            landscape = orientation == "landscape" or (orientation == "auto" and w > h)
            page_rect = pymupdf.Rect(0, 0, base.height, base.width) if landscape else base
        page = doc.new_page(width=page_rect.width, height=page_rect.height)
        target = pymupdf.Rect(margin, margin, page_rect.width - margin, page_rect.height - margin)
        page.insert_image(target, stream=data, keep_proportion=True)
    return save_pdf(doc, workdir / ("images.pdf" if len(files) > 1 else f"{stem(files[0])}.pdf"))


@tool("ocr", heavy=True)
def ocr(files, opts, workdir: Path) -> Path:
    if not which("tesseract"):
        raise ToolError("OCR isn't available on this server (Tesseract is not installed).")
    tessdata = os.environ.get("TESSDATA_PREFIX") or pymupdf.get_tessdata()
    lang = "".join(c for c in opts.get("language", "eng") if c.isalnum() or c in "+_") or "eng"
    dpi = int(to_float(opts.get("dpi"), 300, 100, 400))
    skip_text = opts.get("skip_text", "true") in ("true", "1", "on")
    src = open_pdf(files[0])
    out = pymupdf.open()
    for page in src:
        if skip_text and page.get_text().strip():
            out.insert_pdf(src, from_page=page.number, to_page=page.number)
            continue
        pix = page.get_pixmap(dpi=dpi)
        try:
            ocr_pdf = pymupdf.open("pdf", pix.pdfocr_tobytes(language=lang, tessdata=tessdata))
        except Exception as exc:  # noqa: BLE001
            raise ToolError(f"OCR failed. Is the language '{lang}' installed on the server?") from exc
        new = out.new_page(width=page.rect.width, height=page.rect.height)
        new.show_pdf_page(new.rect, ocr_pdf, 0)
    src.close()
    return save_pdf(out, workdir / f"{stem(files[0])}_ocr.pdf", garbage=4)


