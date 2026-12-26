"""Organize & optimize: merge, split, remove/extract pages, rotate, compress, repair, crop."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

import pymupdf

from . import IMAGES, OFFICE, PDF, tool
from ..utils import (
    ToolError,
    open_pdf,
    parse_pages,
    parse_ranges,
    run_cmd,
    save_pdf,
    single_or_zip,
    stem,
    to_bool,
    to_float,
    which,
    zip_files,
)


def _image_page(doc: pymupdf.Document, path: Path) -> None:
    from .convert import _load_image

    data, w, h = _load_image(path)
    page = doc.new_page(width=w * 0.75, height=h * 0.75)
    page.insert_image(page.rect, stream=data)


@tool("merge", accept=PDF | IMAGES | OFFICE, min_files=2, max_files=100)
def merge(files, opts, workdir: Path) -> Path:
    order = opts.get("order", "upload")
    if order == "name":
        files = sorted(files, key=lambda f: [int(t) if t.isdigit() else t.lower()
                                             for t in re.split(r"(\d+)", f.name)])
    office = [f for f in files if f.suffix.lower() in OFFICE]
    converted: dict[Path, Path] = {}
    if office:
        from .convert import office_convert

        converted = dict(zip(office, office_convert(office, workdir)))

    parts: list[tuple[Path, pymupdf.Document]] = []
    for f in files:
        if f.suffix.lower() in IMAGES:
            d = pymupdf.open()
            _image_page(d, f)
        else:
            d = open_pdf(converted.get(f, f))
        parts.append((f, d))

    out = pymupdf.open()
    toc = []
    if order == "interleave":
        # Alternate pages: 1st of each file, then 2nd of each... (e.g. front/back scans).
        if to_bool(opts.get("reverse_last")):
            last = parts[-1][1]
            last.select(list(range(last.page_count - 1, -1, -1)))
        for i in range(max(d.page_count for _, d in parts)):
            for _, d in parts:
                if i < d.page_count:
                    out.insert_pdf(d, from_page=i, to_page=i)
    else:
        blank = to_bool(opts.get("blank_between"))
        for n, (f, d) in enumerate(parts):
            toc.append([1, f.stem, out.page_count + 1])
            out.insert_pdf(d)
            if blank and n < len(parts) - 1:
                last = out[-1].rect
                out.new_page(width=last.width, height=last.height)
    for _, d in parts:
        d.close()
    if toc and to_bool(opts.get("bookmarks", "true")):
        out.set_toc(toc)
    return save_pdf(out, workdir / "merged.pdf")


def _groups_by_size(doc: pymupdf.Document, limit: float) -> list[list[int]]:
    """Greedy page groups whose saved size stays under `limit` bytes (a single huge page stays alone)."""
    groups, cur = [], []
    for p in range(doc.page_count):
        trial = pymupdf.open()
        trial.insert_pdf(doc, from_page=(cur or [p])[0], to_page=p)
        size = len(trial.tobytes(garbage=3, deflate=True))
        trial.close()
        if cur and size > limit:
            groups.append(cur)
            cur = [p]
        else:
            cur.append(p)
    if cur:
        groups.append(cur)
    return groups


@tool("split")
def split(files, opts, workdir: Path) -> Path:
    src_path = files[0]
    doc = open_pdf(src_path)
    n = doc.page_count
    mode = opts.get("mode", "ranges")
    if mode == "every":
        size = int(to_float(opts.get("every"), 1, 1, n))
        groups = [list(range(i, min(i + size, n))) for i in range(0, n, size)]
    elif mode == "all":
        groups = [[i] for i in range(n)]
    elif mode == "size":
        groups = _groups_by_size(doc, to_float(opts.get("max_mb"), 5, 0.001) * 1024 * 1024)
    elif mode == "bookmarks":
        starts = sorted({p - 1 for lvl, _t, p in doc.get_toc() if lvl == 1 and 1 <= p <= n} | {0})
        if len(starts) < 2:
            raise ToolError("This PDF has no (or only one) top-level bookmark to split at.")
        groups = [list(range(a, b)) for a, b in zip(starts, starts[1:] + [n]) if b > a]
    else:
        groups = parse_ranges(opts.get("ranges") or "", n)

    outputs = []
    for g in groups:
        part = pymupdf.open()
        for p in g:
            part.insert_pdf(doc, from_page=p, to_page=p)
        label = f"{g[0] + 1}" if len(g) == 1 else f"{g[0] + 1}-{g[-1] + 1}"
        outputs.append(save_pdf(part, workdir / f"{stem(src_path)}_pages_{label}.pdf"))
    doc.close()
    if to_bool(opts.get("merge_output")) and len(outputs) > 1:
        merged = pymupdf.open()
        for o in outputs:
            merged.insert_pdf(pymupdf.open(o))
        return save_pdf(merged, workdir / f"{stem(src_path)}_split.pdf")
    return single_or_zip(outputs, workdir, f"{stem(src_path)}_split.zip")


@tool("remove_pages")
def remove_pages(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    pages = parse_pages(opts.get("pages"), doc.page_count, default_all=False)
    if len(pages) >= doc.page_count:
        raise ToolError("You can't remove every page of the document.")
    doc.delete_pages(pages)
    return save_pdf(doc, workdir / f"{stem(files[0])}_removed.pdf")


@tool("extract_pages")
def extract_pages(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    groups = parse_ranges(opts.get("pages") or "", doc.page_count)
    order = [p for g in groups for p in g]
    doc.select(order)
    return save_pdf(doc, workdir / f"{stem(files[0])}_extracted.pdf")


@tool("rotate", max_files=20)
def rotate(files, opts, workdir: Path) -> Path:
    angle = int(to_float(opts.get("angle"), 90))
    if angle % 90:
        raise ToolError("Rotation must be a multiple of 90 degrees.")
    outputs = []
    for f in files:
        doc = open_pdf(f)
        for i in parse_pages(opts.get("pages"), doc.page_count):
            page = doc[i]
            page.set_rotation((page.rotation + angle) % 360)
        outputs.append(save_pdf(doc, workdir / f"{stem(f)}_rotated.pdf"))
    return single_or_zip(outputs, workdir, "rotated.zip")


COMPRESS_LEVELS = {
    # level: (image dpi threshold, target dpi, jpeg quality, ghostscript preset)
    "low": (220, 150, 80, "/printer"),
    "medium": (150, 110, 65, "/ebook"),
    "high": (100, 72, 45, "/screen"),
}


def _compress_one(src: Path, level: str | tuple, grayscale: bool, workdir: Path) -> Path:
    params = level if isinstance(level, tuple) else COMPRESS_LEVELS.get(level, COMPRESS_LEVELS["medium"])
    threshold, target, quality, gs_preset = params
    candidates: list[Path] = []

    doc = open_pdf(src)
    try:
        doc.rewrite_images(
            dpi_threshold=threshold, dpi_target=target, quality=quality, set_to_gray=grayscale
        )
    except Exception:  # noqa: BLE001 - some image types can't be rewritten; keep going
        pass
    doc.scrub(metadata=False, xml_metadata=False, javascript=True, thumbnails=True,
              reset_fields=False, reset_responses=False)
    mu_out = workdir / f"{stem(src)}_mu.pdf"
    save_pdf(doc, mu_out, garbage=4, deflate=True, deflate_images=True,
             deflate_fonts=True, clean=True, use_objstms=1)
    candidates.append(mu_out)

    gs = which("gs", "gswin64c", "gswin32c")
    if gs:
        gs_out = workdir / f"{stem(src)}_gs.pdf"
        args = [
            gs, "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.5", f"-dPDFSETTINGS={gs_preset}",
            "-dNOPAUSE", "-dBATCH", "-dQUIET", "-dDetectDuplicateImages=true",
            f"-dColorImageResolution={target}", f"-dGrayImageResolution={target}",
            f"-sOutputFile={gs_out}",
        ]
        if grayscale:
            args += ["-sColorConversionStrategy=Gray", "-dProcessColorModel=/DeviceGray"]
        try:
            run_cmd(args + [str(src)], timeout=300)
            candidates.append(gs_out)
        except Exception:  # noqa: BLE001 - fall back to the MuPDF result
            pass

    best = min(candidates, key=lambda p: p.stat().st_size)
    final = workdir / f"{stem(src)}_compressed.pdf"
    if best.stat().st_size >= src.stat().st_size and not grayscale:
        shutil.copy(src, final)  # already optimal; never return a bigger file
    else:
        shutil.copy(best, final)
    return final


@tool("compress", max_files=20, heavy=True)
def compress(files, opts, workdir: Path) -> Path:
    level = opts.get("level", "medium")
    gray = to_bool(opts.get("grayscale"))
    target_mb = to_float(opts.get("target_mb"), 0, 0)
    outputs = []
    for f in files:
        if level == "target":
            if target_mb <= 0:
                raise ToolError("Enter the target size in MB.")
            outputs.append(_compress_to_size(f, target_mb * 1024 * 1024, gray, workdir))
        else:
            outputs.append(_compress_one(f, level, gray, workdir))
    return single_or_zip(outputs, workdir, "compressed.zip")


# Progressively stronger settings tried for "compress to a target size".
TARGET_STEPS = [
    COMPRESS_LEVELS["low"], COMPRESS_LEVELS["medium"], COMPRESS_LEVELS["high"],
    (72, 60, 35, "/screen"), (60, 50, 30, "/screen"), (50, 40, 25, "/screen"),
]


def _compress_to_size(src: Path, limit: float, grayscale: bool, workdir: Path) -> Path:
    if src.stat().st_size <= limit:
        final = workdir / f"{stem(src)}_compressed.pdf"
        shutil.copy(src, final)
        return final
    best = None
    for i, step in enumerate(TARGET_STEPS):
        sub = workdir / f"t{i}"
        sub.mkdir()
        result = _compress_one(src, step, grayscale, sub)
        best = result
        if result.stat().st_size <= limit:
            break
    final = workdir / f"{stem(src)}_compressed.pdf"
    shutil.copy(best, final)
    if final.stat().st_size > limit:
        mb = final.stat().st_size / 1024 / 1024
        raise ToolError(
            f"The smallest we could get '{src.name}' was {mb:.1f} MB. Most of it is probably text, fonts or"
            " vector graphics, which can't be shrunk further. Try a larger target or split the PDF."
        )
    return final


@tool("repair")
def repair(files, opts, workdir: Path) -> Path:
    try:
        doc = pymupdf.open(files[0])  # MuPDF repairs broken xref tables on open
    except Exception as exc:  # noqa: BLE001
        raise ToolError("This file is too damaged to be repaired.") from exc
    if doc.needs_pass:
        raise ToolError("This PDF is password protected. Unlock it first.")
    return save_pdf(doc, workdir / f"{stem(files[0])}_repaired.pdf", garbage=4, clean=True)


@tool("crop")
def crop(files, opts, workdir: Path) -> Path:
    mm = 72 / 25.4
    top = to_float(opts.get("top"), 0, 0) * mm
    right = to_float(opts.get("right"), 0, 0) * mm
    bottom = to_float(opts.get("bottom"), 0, 0) * mm
    left = to_float(opts.get("left"), 0, 0) * mm
    doc = open_pdf(files[0])
    for i in parse_pages(opts.get("pages"), doc.page_count):
        page = doc[i]
        r = page.cropbox
        new = pymupdf.Rect(r.x0 + left, r.y0 + top, r.x1 - right, r.y1 - bottom)
        if new.width < 20 or new.height < 20:
            raise ToolError(f"The margins are too large for page {i + 1}.")
        page.set_cropbox(new)
    return save_pdf(doc, workdir / f"{stem(files[0])}_cropped.pdf")


@tool("extract_images")
def extract_images(files, opts, workdir: Path) -> Path:
    doc = open_pdf(files[0])
    min_size = int(to_float(opts.get("min_size"), 50, 0))
    seen: set[int] = set()
    outputs: list[Path] = []
    for pno in range(doc.page_count):
        for img in doc.get_page_images(pno):
            xref = img[0]
            if xref in seen:
                continue
            seen.add(xref)
            try:
                info = doc.extract_image(xref)
            except Exception:  # noqa: BLE001
                continue
            if not info or info["width"] < min_size or info["height"] < min_size:
                continue
            out = workdir / f"page{pno + 1}_img{len(outputs) + 1}.{info['ext']}"
            out.write_bytes(info["image"])
            outputs.append(out)
    doc.close()
    if not outputs:
        raise ToolError("No images were found in this PDF.")
    return zip_files(outputs, workdir / f"{stem(files[0])}_images.zip")
