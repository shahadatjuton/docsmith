"""Scanning: photos of documents to clean PDFs, cleaning up scanned PDFs, and text from images (OCR)."""
from __future__ import annotations

import io
import os
import subprocess
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image

from . import IMAGES, tool
from .images import open_image
from ..utils import ToolError, open_pdf, save_pdf, stem, to_bool, to_float, which

PAPER = {"a4": pymupdf.paper_rect("a4"), "letter": pymupdf.paper_rect("letter")}


def _cv2():
    try:
        import cv2  # opencv-python-headless (installed with pdf2docx)

        return cv2
    except ImportError as exc:  # pragma: no cover - always present in our builds
        raise ToolError("Scanning isn't available on this server (OpenCV is not installed).") from exc


# --------------------------------------------------------------------------- image processing


def _order_corners(pts: np.ndarray) -> np.ndarray:
    """Top-left, top-right, bottom-right, bottom-left."""
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]], dtype="float32")


def find_document(rgb: np.ndarray) -> np.ndarray | None:
    """Corners of the largest page-like quadrilateral in a photo, or None."""
    cv2 = _cv2()
    h, w = rgb.shape[:2]
    scale = 1000 / max(h, w)
    small = cv2.resize(rgb, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA) if scale < 1 else rgb
    scale = min(scale, 1.0)
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_RGB2GRAY), (5, 5), 0)
    edges = cv2.dilate(cv2.Canny(gray, 50, 150), np.ones((3, 3), np.uint8), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    area_min = 0.2 * small.shape[0] * small.shape[1]
    for c in sorted(contours, key=cv2.contourArea, reverse=True)[:8]:
        if cv2.contourArea(c) < area_min:
            break
        approx = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)
        if len(approx) == 4 and cv2.isContourConvex(approx):
            return _order_corners(approx.reshape(4, 2).astype("float32") / scale)
    return None


def flatten_page(rgb: np.ndarray, corners: np.ndarray) -> np.ndarray:
    """Perspective-correct the page so it fills the image as a flat rectangle."""
    cv2 = _cv2()
    tl, tr, br, bl = corners
    width = int(max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl)))
    height = int(max(np.linalg.norm(tr - br), np.linalg.norm(tl - bl)))
    dst = np.array([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]], dtype="float32")
    flat = cv2.warpPerspective(rgb, cv2.getPerspectiveTransform(corners, dst), (width, height), flags=cv2.INTER_CUBIC)
    m = max(2, int(min(width, height) * 0.008))  # trim the page edge / table sliver left by the detected outline
    return flat[m:height - m, m:width - m]


def whiten(rgb: np.ndarray) -> np.ndarray:
    """Even out lighting and turn a grey/yellow paper background white, keeping ink colours."""
    cv2 = _cv2()
    k = max(31, (min(rgb.shape[:2]) // 12) | 1)
    out = np.empty_like(rgb)
    for ch in range(3):
        c = rgb[:, :, ch]
        background = cv2.medianBlur(cv2.dilate(c, np.ones((7, 7), np.uint8)), k)
        out[:, :, ch] = cv2.divide(c, background, scale=255)
    # gentle contrast stretch so text stays dark. Skip it when the page is already (almost) all white paper:
    # then both percentiles are ~255 and stretching would turn the whole page black.
    lo, hi = np.percentile(out, (1, 99.5))
    if hi - lo < 40:
        return out
    return np.clip((out.astype(np.float32) - lo) * 255 / max(1, hi - lo), 0, 255).astype(np.uint8)


def black_and_white(rgb: np.ndarray) -> np.ndarray:
    cv2 = _cv2()
    gray = cv2.cvtColor(whiten(rgb), cv2.COLOR_RGB2GRAY)
    return cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 12)


def deskew(img: np.ndarray) -> tuple[np.ndarray, float]:
    """Straighten slightly rotated text. Returns the image and the angle corrected (degrees)."""
    cv2 = _cv2()
    gray = img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    small_scale = 1200 / max(gray.shape)
    small = cv2.resize(gray, None, fx=small_scale, fy=small_scale, interpolation=cv2.INTER_AREA) if small_scale < 1 else gray
    otsu = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[0]
    # On an almost blank (already white) page Otsu can pick the paper colour itself and mark the whole page as
    # "ink", which makes the line search below very slow and meaningless. Only clearly dark pixels count as ink.
    ink = np.where(small < min(otsu, 200), 255, 0).astype(np.uint8)
    share = float(np.count_nonzero(ink)) / ink.size
    if share < 0.001 or share > 0.4:
        return img, 0.0
    # Join letters into text-line blobs, then measure each long, thin blob's angle (minimum-area rectangle).
    # The length-weighted median of those angles is the page tilt; accurate to ~0.05 degrees and fast.
    ink = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3)))
    contours = cv2.findContours(ink, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[-2]
    angles, weights = [], []
    for c in contours:
        _, (w, h), a = cv2.minAreaRect(c)
        if w < h:  # OpenCV reports angles in (-90, 0]; make the long side the reference
            w, h, a = h, w, a - 90
        while a > 45:
            a -= 90
        while a < -45:
            a += 90
        if w >= small.shape[1] / 8 and w >= 5 * h and abs(a) < 15:
            angles.append(a)
            weights.append(w)
    if not angles:
        return img, 0.0
    order = np.argsort(angles)
    cum = np.cumsum(np.asarray(weights)[order])
    angle = float(np.asarray(angles)[order][np.searchsorted(cum, cum[-1] / 2)])
    if abs(angle) < 0.2:
        return img, 0.0
    h, w = img.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    border = 255 if img.ndim == 2 else (255, 255, 255)
    return cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=border), angle


def _encode(arr: np.ndarray, quality: int = 82) -> bytes:
    """JPEG for colour/grey pages, 1-bit PNG for black & white (very small)."""
    buf = io.BytesIO()
    if arr.ndim == 2 and set(np.unique(arr[::7, ::7]).tolist()) <= {0, 255}:
        Image.fromarray(arr).convert("1").save(buf, "PNG", optimize=True)
    else:
        Image.fromarray(arr).convert("L" if arr.ndim == 2 else "RGB").save(buf, "JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def _apply_filter(rgb: np.ndarray, mode: str) -> np.ndarray:
    cv2 = _cv2()
    if mode == "bw":
        return black_and_white(rgb)
    if mode == "gray":
        return cv2.cvtColor(whiten(rgb), cv2.COLOR_RGB2GRAY)
    if mode == "original":
        return rgb
    return whiten(rgb)  # "auto": enhanced colour


def _add_page(doc: pymupdf.Document, data: bytes, w: int, h: int, size: str, dpi: int = 200) -> None:
    if size in PAPER:
        r = PAPER[size]
        page_rect = pymupdf.Rect(0, 0, r.height, r.width) if w > h * 1.15 else r
    else:
        page_rect = pymupdf.Rect(0, 0, w * 72 / dpi, h * 72 / dpi)
    page = doc.new_page(width=page_rect.width, height=page_rect.height)
    page.insert_image(page.rect, stream=data, keep_proportion=True)


# --------------------------------------------------------------------------- tools


@tool("scan_to_pdf", accept=IMAGES, max_files=60, heavy=True)
def scan_to_pdf(files, opts, workdir: Path) -> Path:
    crop = opts.get("crop", "auto") == "auto"
    mode = opts.get("filter", "auto")
    size = opts.get("page_size", "a4")
    do_deskew = to_bool(opts.get("deskew", "true"))
    doc = pymupdf.open()
    for f in files:
        im = open_image(f).convert("RGB")
        rgb = np.asarray(im)
        if crop:
            corners = find_document(rgb)
            if corners is not None:
                rgb = flatten_page(rgb, corners)
        out = _apply_filter(rgb, mode)
        if do_deskew:
            out, _ = deskew(out)
        _add_page(doc, _encode(out), out.shape[1], out.shape[0], size)
    name = "scan.pdf" if len(files) > 1 else f"{stem(files[0])}.pdf"
    return save_pdf(doc, workdir / name, garbage=3)


@tool("clean_scan", heavy=True)
def clean_scan(files, opts, workdir: Path) -> Path:
    src = open_pdf(files[0])
    dpi = int(to_float(opts.get("dpi"), 200, 100, 300))
    mode = opts.get("filter", "auto")
    do_deskew = to_bool(opts.get("deskew", "true"))
    out = pymupdf.open()
    for page in src:
        pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
        rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        img = _apply_filter(rgb, mode)
        if do_deskew:
            img, _ = deskew(img)
        new = out.new_page(width=page.rect.width, height=page.rect.height)
        new.insert_image(new.rect, stream=_encode(img))
    src.close()
    return save_pdf(out, workdir / f"{stem(files[0])}_clean.pdf", garbage=3)


@tool("image_ocr", accept=IMAGES, max_files=30, heavy=True)
def image_ocr(files, opts, workdir: Path) -> Path:
    tesseract = which("tesseract")
    if not tesseract:
        raise ToolError("Text recognition isn't available on this server (Tesseract is not installed).")
    lang = "".join(c for c in opts.get("language", "eng") if c.isalnum() or c in "+_") or "eng"
    as_pdf = opts.get("output", "txt") == "pdf"
    env = dict(os.environ)
    if not env.get("TESSDATA_PREFIX"):
        try:
            env["TESSDATA_PREFIX"] = pymupdf.get_tessdata()
        except Exception:  # noqa: BLE001 - tesseract may find its data on its own
            pass
    texts, outputs = [], []
    for f in files:
        png = workdir / f"{stem(f)}_ocr_src.png"
        open_image(f).convert("RGB").save(png)  # HEIC/AVIF/WebP: tesseract reads PNG reliably
        if as_pdf:
            base = workdir / f"{stem(f)}_searchable"
            args = [tesseract, str(png), str(base), "-l", lang, "pdf"]
        else:
            args = [tesseract, str(png), "stdout", "-l", lang]
        try:
            proc = subprocess.run(args, capture_output=True, timeout=180, env=env, check=False)
        except subprocess.TimeoutExpired as exc:
            raise ToolError("Text recognition took too long and was stopped.") from exc
        if proc.returncode != 0:
            raise ToolError(f"Text recognition failed. Is the language '{lang}' installed on the server?")
        if as_pdf:
            outputs.append(base.with_suffix(".pdf"))
        else:
            texts.append((f.name, proc.stdout.decode("utf-8", errors="replace").strip()))
    if as_pdf:
        if len(outputs) > 1:
            merged = pymupdf.open()
            for o in outputs:
                merged.insert_pdf(pymupdf.open(o))
            return save_pdf(merged, workdir / "searchable.pdf")
        return outputs[0]
    if not any(t for _, t in texts):
        raise ToolError("No text was found in the image(s).")
    out = workdir / ("text.txt" if len(texts) > 1 else f"{stem(files[0])}.txt")
    body = "\n\n".join(f"===== {name} =====\n{t}" if len(texts) > 1 else t for name, t in texts)
    out.write_text(body + "\n", encoding="utf-8")
    return out

