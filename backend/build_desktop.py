"""Freeze the API server into a standalone folder for the desktop app (no Python needed on the user's PC).

    python build_desktop.py      ->  dist/docsmith-server/docsmith-server[.exe]
"""
import os
import shutil
from pathlib import Path

import PyInstaller.__main__

PyInstaller.__main__.run([
    "server.py",
    "--name", "docsmith-server",
    "--onedir",            # starts much faster than --onefile
    "--noconfirm",
    "--clean",
    "--console",           # Electron hides the window; keeps stdin/stdout pipes working
    "--collect-submodules", "uvicorn",
    "--collect-submodules", "app",
    "--add-data", f"app/fonts{os.pathsep}app/fonts",   # Noto fonts for non-Latin text
    "--collect-data", "pptx",
    "--collect-data", "docx",
    "--hidden-import", "pdf2docx",
    "--collect-all", "pillow_heif",   # HEIC/HEIF images (iPhone photos)
    "--collect-submodules", "pyhanko",                # digital signatures (imported lazily)
    "--collect-submodules", "pyhanko_certvalidator",
    "--collect-data", "pyhanko",
    "--collect-all", "uharfbuzz",                     # fonts in signature stamps
    "--hidden-import", "cv2",                         # document scanning
    "--collect-submodules", "anthropic",              # AI tools (Claude), imported lazily
    "--collect-submodules", "markdown_it",            # Markdown to PDF
    # Not used by Docsmith, but pulled in by dependencies (layout AI model, GUI, test tools):
    "--exclude-module", "onnxruntime",
    "--exclude-module", "pymupdf.layout",
    "--exclude-module", "pymupdf_layout",
    "--exclude-module", "pymupdf4llm",
    "--exclude-module", "tkinter",
    "--exclude-module", "pytest",
])

# Trim files that are never loaded.
root = Path("dist/docsmith-server/_internal")
for pattern in ("cv2/opencv_videoio_ffmpeg*", "pymupdf/mupdf-devel", "pymupdf/layout"):
    for p in root.glob(pattern):
        shutil.rmtree(p) if p.is_dir() else p.unlink()
print("size: %.0f MB" % (sum(f.stat().st_size for f in Path("dist/docsmith-server").rglob("*") if f.is_file()) / 2**20))
