"""Security tools: protect and unlock."""
from __future__ import annotations

import secrets
from pathlib import Path

import pymupdf

from . import tool
from ..utils import ToolError, open_pdf, save_pdf, stem, to_bool


@tool("protect")
def protect(files, opts, workdir: Path) -> Path:
    user_pw = opts.get("password") or ""
    if len(user_pw) < 4:
        raise ToolError("Please choose a password with at least 4 characters.")
    if opts.get("confirm") is not None and opts.get("confirm") != user_pw:
        raise ToolError("The passwords don't match.")
    owner_pw = opts.get("owner_password") or secrets.token_urlsafe(16)
    perm = pymupdf.PDF_PERM_ACCESSIBILITY
    if to_bool(opts.get("allow_print", "true")):
        perm |= pymupdf.PDF_PERM_PRINT | pymupdf.PDF_PERM_PRINT_HQ
    if to_bool(opts.get("allow_copy", "true")):
        perm |= pymupdf.PDF_PERM_COPY
    if to_bool(opts.get("allow_modify", "false")):
        perm |= pymupdf.PDF_PERM_MODIFY | pymupdf.PDF_PERM_ASSEMBLE
    if to_bool(opts.get("allow_annotate", "true")):
        perm |= pymupdf.PDF_PERM_ANNOTATE | pymupdf.PDF_PERM_FORM
    doc = open_pdf(files[0])
    return save_pdf(
        doc,
        workdir / f"{stem(files[0])}_protected.pdf",
        encryption=pymupdf.PDF_ENCRYPT_AES_256,
        user_pw=user_pw,
        owner_pw=owner_pw,
        permissions=perm,
    )


@tool("unlock")
def unlock(files, opts, workdir: Path) -> Path:
    doc = pymupdf.open(files[0])
    if not doc.is_encrypted and not doc.needs_pass:
        raise ToolError("This PDF is not password protected.")
    if doc.needs_pass and not doc.authenticate(opts.get("password") or ""):
        raise ToolError("Wrong password.")
    return save_pdf(doc, workdir / f"{stem(files[0])}_unlocked.pdf", encryption=pymupdf.PDF_ENCRYPT_NONE)
