"""Shared helpers for PDF tools."""
from __future__ import annotations

import re
import shutil
import subprocess
import zipfile
from pathlib import Path

import pymupdf


class ToolError(Exception):
    """An error caused by user input; its message is shown to the user."""


def open_pdf(path: Path, password: str | None = None) -> pymupdf.Document:
    try:
        doc = pymupdf.open(path)
    except Exception as exc:  # noqa: BLE001
        raise ToolError(f"'{path.name}' is not a valid PDF file.") from exc
    if not doc.is_pdf:
        doc.close()
        raise ToolError(f"'{path.name}' is not a PDF file.")
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            doc.close()
            raise ToolError(
                f"'{path.name}' is password protected. Use the Unlock PDF tool first"
                " (or the password you entered is wrong)."
            )
    return doc


def save_pdf(doc: pymupdf.Document, out: Path, **kwargs) -> Path:
    from .textrender import UNICODE_DOCS

    opts = {"garbage": 3, "deflate": True}
    if id(doc) in UNICODE_DOCS:
        UNICODE_DOCS.discard(id(doc))
        try:
            doc.subset_fonts()  # embed only the glyphs used by the stamped Noto text
        except Exception:  # noqa: BLE001 - subsetting is an optimisation only
            pass
        opts["garbage"] = 4  # also merges duplicate font/stamp objects
    opts.update(kwargs)
    doc.save(out, **opts)
    doc.close()
    return out


def parse_pages(spec: str | None, page_count: int, default_all: bool = True) -> list[int]:
    """Parse '1-3, 5, 8-' into sorted unique 0-based page indices."""
    spec = (spec or "").strip().lower()
    if not spec or spec == "all":
        if default_all:
            return list(range(page_count))
        raise ToolError("Please enter which pages to use, e.g. 1-3,5.")
    result: list[int] = []
    for group in parse_ranges(spec, page_count):
        result.extend(group)
    return sorted(set(result))


def parse_ranges(spec: str, page_count: int) -> list[list[int]]:
    """Parse '1-3, 5, 8-' into a list of 0-based page groups, preserving order."""
    groups: list[list[int]] = []
    for part in re.split(r"[,;\s]+", spec.strip()):
        if not part:
            continue
        m = re.fullmatch(r"(\d*)\s*-\s*(\d*)|(\d+)", part)
        if not m:
            raise ToolError(f"Invalid page range '{part}'. Use a format like 1-3,5,8-10.")
        if m.group(3):
            start = end = int(m.group(3))
        else:
            start = int(m.group(1)) if m.group(1) else 1
            end = int(m.group(2)) if m.group(2) else page_count
        if start < 1 or end < 1 or start > page_count or end > page_count:
            raise ToolError(f"Page range '{part}' is outside the document (1-{page_count}).")
        step = 1 if end >= start else -1
        groups.append(list(range(start - 1, end - 1 + step, step)))
    if not groups:
        raise ToolError("No pages selected.")
    return groups


def zip_files(files: list[Path], out: Path) -> Path:
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        used: set[str] = set()
        for f in files:
            name = f.name
            i = 1
            while name in used:
                name = f"{f.stem}-{i}{f.suffix}"
                i += 1
            used.add(name)
            zf.write(f, name)
    return out


def single_or_zip(files: list[Path], workdir: Path, zip_name: str) -> Path:
    if not files:
        raise ToolError("Nothing was produced.")
    if len(files) == 1:
        return files[0]
    return zip_files(files, workdir / zip_name)


def hex_to_rgb(value: str | None, default=(0, 0, 0)) -> tuple[float, float, float]:
    if not value:
        return default
    value = value.lstrip("#")
    if len(value) == 3:
        value = "".join(c * 2 for c in value)
    try:
        return tuple(int(value[i : i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]
    except ValueError:
        return default


def to_float(value, default: float, lo: float | None = None, hi: float | None = None) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        v = default
    if lo is not None:
        v = max(lo, v)
    if hi is not None:
        v = min(hi, v)
    return v


def to_bool(value) -> bool:
    return str(value).lower() in {"1", "true", "yes", "on"}


def stem(path: Path) -> str:
    return re.sub(r"[^\w\-. ]+", "_", path.stem)[:80] or "file"


def which(*names: str) -> str | None:
    for n in names:
        p = shutil.which(n)
        if p:
            return p
    return None


def run_cmd(args: list[str], timeout: int = 180, cwd: Path | None = None) -> None:
    try:
        proc = subprocess.run(
            args, capture_output=True, timeout=timeout, cwd=cwd, check=False
        )
    except subprocess.TimeoutExpired as exc:
        raise ToolError("The conversion took too long and was stopped.") from exc
    if proc.returncode != 0:
        msg = (proc.stderr or proc.stdout or b"").decode(errors="ignore")[-500:]
        raise RuntimeError(f"{args[0]} failed: {msg}")
