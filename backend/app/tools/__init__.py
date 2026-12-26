"""Tool registry. Each tool takes uploaded files + options and returns one output file."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

ToolFn = Callable[[list[Path], dict[str, str], Path], Path]

PDF = {".pdf"}
IMAGES = {".jpg", ".jpeg", ".jfif", ".png", ".bmp", ".gif", ".tif", ".tiff", ".webp", ".avif", ".heic", ".heif"}
IMAGE_TOOL_INPUT = IMAGES | {".ico"}
EBOOKS = {".epub", ".mobi", ".fb2", ".xps", ".oxps", ".cbz", ".svg"}

try:  # HEIC/HEIF (iPhone photos). Optional: without it those files are rejected with a clear message.
    from pillow_heif import register_heif_opener

    register_heif_opener()
    HEIF_SUPPORT = True
except Exception:  # noqa: BLE001
    HEIF_SUPPORT = False
OFFICE = {
    ".doc", ".docx", ".odt", ".rtf", ".txt",
    ".xls", ".xlsx", ".ods", ".csv",
    ".ppt", ".pptx", ".odp",
    ".html", ".htm",
}


@dataclass
class Tool:
    name: str
    fn: ToolFn
    accept: set[str] = field(default_factory=lambda: set(PDF))
    min_files: int = 1
    max_files: int = 1
    heavy: bool = False  # limited concurrency (LibreOffice, OCR, Ghostscript...)


REGISTRY: dict[str, Tool] = {}


def tool(name: str, *, accept=None, min_files=1, max_files=1, heavy=False):
    def deco(fn: ToolFn) -> ToolFn:
        REGISTRY[name] = Tool(
            name=name,
            fn=fn,
            accept=set(accept) if accept else set(PDF),
            min_files=min_files,
            max_files=max_files,
            heavy=heavy,
        )
        return fn

    return deco


# Import modules so their @tool decorators register.
from . import ai, convert, edit, images, organize, pages, scan, security, sign  # noqa: E402,F401
