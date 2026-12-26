"""More PDF tools: remove blank pages, N-up, resize pages, compare, clean-up, eBooks and Markdown."""
from __future__ import annotations

import difflib
from pathlib import Path

import pymupdf

from . import EBOOKS, tool
from ..utils import ToolError, open_pdf, parse_pages, save_pdf, single_or_zip, stem, to_bool, to_float

PAPER = {k: pymupdf.paper_rect(k) for k in ("a3", "a4", "a5", "letter", "legal", "tabloid")}
MM = 72 / 25.4


def _sheet(size: str, like: pymupdf.Rect, orientation: str) -> pymupdf.Rect:
    base = like if size == "same" else PAPER.get(size, PAPER["a4"])
    portrait = pymupdf.Rect(0, 0, min(base.width, base.height), max(base.width, base.height))
    landscape = pymupdf.Rect(0, 0, portrait.height, portrait.width)
    if orientation == "landscape":
        return landscape
    if orientation == "portrait":
        return portrait
    return landscape if like.width > like.height else portrait  # auto: follow the source page


# --------------------------------------------------------------------------- remove blank pages


def _ink_ratio(page: pymupdf.Page) -> float:
    pix = page.get_pixmap(dpi=40, colorspace=pymupdf.csGRAY)
    data = pix.samples
    dark = sum(1 for b in data if b < 235)
    return dark / max(1, len(data))


@tool("remove_blank")
def remove_blank(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    # sensitivity: share of non-white pixels below which a page counts as blank
    threshold = {"strict": 0.0005, "normal": 0.003, "loose": 0.01}.get(opts.get("sensitivity", "normal"), 0.003)
    blank = [p.number for p in doc if not p.get_text().strip() and _ink_ratio(p) <= threshold]
    if not blank:
        raise ToolError("No blank pages were found.")
    if len(blank) == doc.page_count:
        raise ToolError("Every page looks blank, so nothing was removed.")
    doc.delete_pages(blank)
    return save_pdf(doc, workdir / f"{stem(files[0])}_no_blanks.pdf")


# --------------------------------------------------------------------------- N-up


@tool("nup")
def nup(files, opts, workdir: Path) -> Path:
    per = int(to_float(opts.get("per_sheet"), 4))
    grids = {2: (2, 1), 4: (2, 2), 6: (3, 2), 8: (4, 2), 9: (3, 3), 16: (4, 4)}
    if per not in grids:
        raise ToolError("Pages per sheet must be 2, 4, 6, 8, 9 or 16.")
    src = open_pdf(files[0])
    first = src[0].rect
    cols, rows = grids[per]
    # 2-up and 8-up look best on a sheet turned the other way from the source page
    orientation = opts.get("orientation", "auto")
    if orientation == "auto" and per in (2, 8):
        orientation = "portrait" if first.width > first.height else "landscape"
    sheet = _sheet(opts.get("sheet", "a4"), first, orientation)
    if sheet.height > sheet.width and cols > rows:
        cols, rows = rows, cols
    margin = to_float(opts.get("margin"), 5, 0, 30) * MM
    borders = to_bool(opts.get("borders"))
    order = opts.get("order", "rows")
    cw = (sheet.width - 2 * margin) / cols
    ch = (sheet.height - 2 * margin) / rows

    out = pymupdf.open()
    for start in range(0, src.page_count, per):
        page = out.new_page(width=sheet.width, height=sheet.height)
        for i, pno in enumerate(range(start, min(start + per, src.page_count))):
            r, c = (divmod(i, cols) if order == "rows" else divmod(i, rows)[::-1])
            cell = pymupdf.Rect(margin + c * cw, margin + r * ch, margin + (c + 1) * cw, margin + (r + 1) * ch)
            page.show_pdf_page(cell + (2, 2, -2, -2), src, pno, keep_proportion=True)
            if borders:
                page.draw_rect(cell, color=(0.6, 0.6, 0.6), width=0.5)
    src.close()
    return save_pdf(out, workdir / f"{stem(files[0])}_{per}up.pdf")


# --------------------------------------------------------------------------- resize pages


@tool("page_size")
def page_size(files, opts, workdir: Path) -> Path:
    size = opts.get("size", "a4")
    if size not in PAPER:
        raise ToolError("Unknown page size.")
    margin = to_float(opts.get("margin"), 0, 0, 50) * MM
    orientation = opts.get("orientation", "auto")
    src = open_pdf(files[0])
    pages = set(parse_pages(opts.get("pages"), src.page_count))
    out = pymupdf.open()
    for page in src:
        if page.number not in pages:
            out.insert_pdf(src, from_page=page.number, to_page=page.number)
            continue
        sheet = _sheet(size, page.rect, orientation)
        new = out.new_page(width=sheet.width, height=sheet.height)
        new.show_pdf_page(sheet + (margin, margin, -margin, -margin), src, page.number, keep_proportion=True)
    src.close()
    return save_pdf(out, workdir / f"{stem(files[0])}_{size}.pdf")


# --------------------------------------------------------------------------- compare


def _words(page: pymupdf.Page):
    return [(w[4], pymupdf.Rect(w[:4])) for w in page.get_text("words", sort=True)]


@tool("compare", min_files=2, max_files=2)
def compare(files, opts, workdir: Path) -> Path:
    """Side-by-side report: removed words in red on the left, added words in green on the right."""
    old, new = open_pdf(files[0]), open_pdf(files[1])
    out = pymupdf.open()
    gap = 24
    red, green = (0.9, 0.15, 0.15), (0.1, 0.7, 0.25)
    total_add = total_del = changed_pages = 0
    out.new_page()  # summary page, filled in at the end

    for i in range(max(old.page_count, new.page_count)):
        po = old[i] if i < old.page_count else None
        pn = new[i] if i < new.page_count else None
        wo, wn = (_words(po) if po else []), (_words(pn) if pn else [])
        ro = po.rect if po else pymupdf.Rect(0, 0, pn.rect.width, pn.rect.height)
        rn = pn.rect if pn else pymupdf.Rect(0, 0, ro.width, ro.height)
        page = out.new_page(width=ro.width + rn.width + gap, height=max(ro.height, rn.height) + 30)
        left = pymupdf.Rect(0, 30, ro.width, 30 + ro.height)
        right = pymupdf.Rect(ro.width + gap, 30, ro.width + gap + rn.width, 30 + rn.height)
        if po:
            page.show_pdf_page(left, old, i)
        if pn:
            page.show_pdf_page(right, new, i)
        page.draw_line((ro.width + gap / 2, 0), (ro.width + gap / 2, page.rect.height), color=(0.7, 0.7, 0.7), width=0.5)

        adds = dels = 0
        sm = difflib.SequenceMatcher(a=[w[0] for w in wo], b=[w[0] for w in wn], autojunk=False)
        for tag, a0, a1, b0, b1 in sm.get_opcodes():
            if tag in ("delete", "replace"):
                for _, r in wo[a0:a1]:
                    page.draw_rect(r + (left.x0, left.y0, left.x0, left.y0), color=None, fill=red, fill_opacity=0.3)
                dels += a1 - a0
            if tag in ("insert", "replace"):
                for _, r in wn[b0:b1]:
                    page.draw_rect(r + (right.x0, right.y0, right.x0, right.y0), color=None, fill=green, fill_opacity=0.3)
                adds += b1 - b0
        if not po or not pn:
            adds, dels = len(wn), len(wo)
        total_add += adds
        total_del += dels
        changed_pages += bool(adds or dels)
        label = f"Page {i + 1}:  {dels} removed (red, left)  ·  {adds} added (green, right)"
        if not po:
            label = f"Page {i + 1}: only in the new file"
        elif not pn:
            label = f"Page {i + 1}: only in the old file"
        page.insert_text((12, 20), label, fontsize=10, color=(0.2, 0.2, 0.2))

    lines = [
        "PDF comparison",
        "",
        f"Old file: {files[0].name}  ({old.page_count} pages)",
        f"New file: {files[1].name}  ({new.page_count} pages)",
        "",
        f"Pages with changes: {changed_pages}",
        f"Words removed: {total_del}",
        f"Words added: {total_add}",
        "",
        "Removed text is highlighted in red on the left, added text in green on the right.",
        "Only text is compared; changes to images or layout are not highlighted.",
    ]
    y = 80
    summary = out[0]
    for n, line in enumerate(lines):
        summary.insert_text((60, y), line, fontsize=22 if n == 0 else 12)
        y += 34 if n == 0 else 20
    old.close()
    new.close()
    return save_pdf(out, workdir / "comparison.pdf")


# --------------------------------------------------------------------------- clean-up


@tool("remove_annotations", max_files=20)
def remove_annotations(files, opts, workdir: Path) -> Path:
    keep_links = to_bool(opts.get("keep_links", "true"))
    keep_forms = to_bool(opts.get("keep_forms", "true"))
    outputs = []
    for f in files:
        doc = open_pdf(f)
        for page in doc:
            for annot in list(page.annots() or []):
                page.delete_annot(annot)
            if not keep_forms:
                for w in list(page.widgets() or []):
                    page.delete_widget(w)
            if not keep_links:
                for link in page.get_links():
                    page.delete_link(link)
        outputs.append(save_pdf(doc, workdir / f"{stem(f)}_clean.pdf"))
    return single_or_zip(outputs, workdir, "cleaned.zip")


@tool("sanitize", max_files=20)
def sanitize(files, opts, workdir: Path) -> Path:
    """Remove hidden or risky content: scripts, attachments, links, metadata, comments."""
    outputs = []
    for f in files:
        doc = open_pdf(f)
        doc.scrub(
            attached_files=to_bool(opts.get("attachments", "true")),
            embedded_files=to_bool(opts.get("attachments", "true")),
            javascript=to_bool(opts.get("javascript", "true")),
            metadata=to_bool(opts.get("metadata", "true")),
            xml_metadata=to_bool(opts.get("metadata", "true")),
            remove_links=to_bool(opts.get("links")),
            hidden_text=to_bool(opts.get("hidden_text")),
            reset_fields=False,
            reset_responses=to_bool(opts.get("comments")),
            redactions=False,
            thumbnails=True,
            clean_pages=True,
        )
        if to_bool(opts.get("comments")):
            for page in doc:
                for annot in list(page.annots() or []):
                    page.delete_annot(annot)
        outputs.append(save_pdf(doc, workdir / f"{stem(f)}_sanitized.pdf", garbage=4, clean=True))
    return single_or_zip(outputs, workdir, "sanitized.zip")


# --------------------------------------------------------------------------- eBooks & Markdown


@tool("ebook_to_pdf", accept=EBOOKS, max_files=20, heavy=True)
def ebook_to_pdf(files, opts, workdir: Path) -> Path:
    size = PAPER.get(opts.get("page_size", "a5"), PAPER["a5"])
    font = to_float(opts.get("font_size"), 11, 6, 30)
    outputs = []
    for f in files:
        try:
            doc = pymupdf.open(f)
        except Exception as exc:  # noqa: BLE001
            raise ToolError(f"'{f.name}' could not be opened. It may be damaged or DRM-protected.") from exc
        if doc.is_reflowable:
            doc.layout(width=size.width, height=size.height, fontsize=font)
        pdf = pymupdf.open("pdf", doc.convert_to_pdf())
        toc = doc.get_toc()
        if toc:
            try:
                pdf.set_toc(toc)
            except Exception:  # noqa: BLE001 - bookmarks are a bonus
                pass
        doc.close()
        outputs.append(save_pdf(pdf, workdir / f"{stem(f)}.pdf"))
    if len(outputs) > 1 and to_bool(opts.get("merge")):
        merged = pymupdf.open()
        for o in outputs:
            merged.insert_pdf(pymupdf.open(o))
        return save_pdf(merged, workdir / "ebooks.pdf")
    return single_or_zip(outputs, workdir, "ebooks.zip")


@tool("pdf_to_markdown", heavy=True)
def pdf_to_markdown(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    pages = parse_pages(opts.get("pages"), doc.page_count)
    try:
        import pymupdf4llm

        md = pymupdf4llm.to_markdown(doc, pages=pages, show_progress=False)
    except ImportError:
        md = "\n\n---\n\n".join(doc[p].get_text() for p in pages)
    doc.close()
    if not md.strip():
        raise ToolError("No text was found. This looks like a scanned PDF — run the OCR tool first.")
    out = workdir / f"{stem(files[0])}.md"
    out.write_text(md, encoding="utf-8")
    return out

