"""Digital signatures (PAdES) with a certificate, and signature verification. Uses pyHanko (MIT)."""
from __future__ import annotations

import datetime as dt
import textwrap
from pathlib import Path

import pymupdf

from . import PDF, tool
from ..utils import ToolError, open_pdf, stem, to_bool, to_float

CERTS = {".p12", ".pfx"}
POSITIONS = ("bottom-right", "bottom-left", "top-right", "top-left")


def _pyhanko():
    try:
        from pyhanko.sign import fields, signers  # noqa: F401

        return True
    except ImportError as exc:
        raise ToolError("Digital signatures aren't available on this server (pyHanko is not installed).") from exc


def make_self_signed(name: str, email: str, password: str, out: Path) -> Path:
    """A personal certificate (PKCS#12). Valid signatures, but not vouched for by a certificate authority."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives.serialization import pkcs12
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    attrs = [x509.NameAttribute(NameOID.COMMON_NAME, name)]
    if email:
        attrs.append(x509.NameAttribute(NameOID.EMAIL_ADDRESS, email))
    subject = x509.Name(attrs)
    now = dt.datetime.now(dt.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject).issuer_name(subject).public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5)).not_valid_after(now + dt.timedelta(days=3 * 365))
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False,
                                     data_encipherment=False, key_agreement=False, key_cert_sign=False,
                                     crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.EMAIL_PROTECTION]), critical=False)
        .sign(key, hashes.SHA256())
    )
    out.write_bytes(pkcs12.serialize_key_and_certificates(
        name.encode(), key, cert, None, serialization.BestAvailableEncryption(password.encode())))
    return out


@tool("sign_certificate", accept=PDF | CERTS, max_files=2, heavy=True)
def sign_certificate(files, opts, workdir: Path) -> Path:
    _pyhanko()
    from pyhanko import stamp
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.sign import fields, signers

    pdfs = [f for f in files if f.suffix.lower() == ".pdf"]
    certs = [f for f in files if f.suffix.lower() in CERTS]
    if len(pdfs) != 1:
        raise ToolError("Add exactly one PDF to sign.")
    pdf = pdfs[0]
    password = opts.get("password") or ""

    if opts.get("mode", "upload") == "self":
        name = (opts.get("name") or "").strip()
        if not name:
            raise ToolError("Enter your name for the certificate.")
        password = password or "docsmith"
        cert_file = make_self_signed(name, (opts.get("email") or "").strip(), password, workdir / "self.p12")
    else:
        if not certs:
            raise ToolError("Add your certificate file (.pfx or .p12) next to the PDF, or create a personal certificate.")
        cert_file = certs[0]

    try:
        signer = signers.SimpleSigner.load_pkcs12(str(cert_file), passphrase=password.encode() if password else None)
    except Exception as exc:  # noqa: BLE001
        raise ToolError("The certificate couldn't be opened. Check the certificate password.") from exc
    if signer is None:
        raise ToolError("The certificate couldn't be opened. Check the certificate password.")

    # Encrypted or broken files can't be signed incrementally.
    doc = open_pdf(pdf)
    if doc.is_encrypted:
        raise ToolError("This PDF is password protected. Unlock it first, then sign it.")
    existing = sum(1 for p in doc for w in (p.widgets() or []) if w.field_type == pymupdf.PDF_WIDGET_TYPE_SIGNATURE)
    page_count = doc.page_count
    page_no = int(to_float(opts.get("page"), 1, 1, page_count)) - 1 if opts.get("page") not in (None, "", "last") else page_count - 1
    rect = doc[page_no].rect
    doc.close()

    field_name = f"Signature{existing + 1}"
    meta = signers.PdfSignatureMetadata(
        field_name=field_name,
        reason=(opts.get("reason") or "").strip() or None,
        location=(opts.get("location") or "").strip() or None,
    )
    kwargs = {}
    if to_bool(opts.get("visible", "true")):
        w, h, m = 220, 64, 28
        pos = opts.get("position", "bottom-right")
        x1 = rect.width - w - m if pos.endswith("right") else m
        y1 = m if pos.startswith("bottom") else rect.height - h - m  # PDF coordinates start at the bottom
        kwargs["new_field_spec"] = fields.SigFieldSpec(sig_field_name=field_name, on_page=page_no, box=(x1, y1, x1 + w, y1 + h))
        style = {"stamp_text": "Digitally signed by\n%(signer)s\n%(ts)s", "border_width": 1}
        try:  # a proper sans-serif font instead of the default Courier
            from pyhanko.pdf_utils.font.opentype import GlyphAccumulatorFactory
            from pyhanko.pdf_utils.text import TextBoxStyle

            font = Path(__file__).resolve().parents[1] / "fonts" / "NotoSans-Regular.ttf"
            style["text_box_style"] = TextBoxStyle(font=GlyphAccumulatorFactory(str(font)), font_size=9)
        except Exception:  # noqa: BLE001 - fall back to the built-in font
            pass
        kwargs["stamp_style"] = stamp.TextStampStyle(**style)
    pdf_signer = signers.PdfSigner(meta, signer=signer, **kwargs)

    out = workdir / f"{stem(pdf)}_signed.pdf"

    def sign_from(path: Path) -> None:
        with path.open("rb") as src, out.open("wb") as dst:
            pdf_signer.sign_pdf(IncrementalPdfFileWriter(src, strict=False), output=dst)

    try:
        sign_from(pdf)
    except Exception as exc:  # noqa: BLE001
        if existing:
            # Rewriting the file would break the signatures already in it.
            raise ToolError(f"The PDF couldn't be signed: {exc}") from exc
        # Damaged structure (e.g. a broken cross-reference table): repair a copy, then sign that.
        repaired = workdir / f"{stem(pdf)}_repaired.pdf"
        fixed = pymupdf.open(pdf)
        fixed.save(repaired, garbage=3, deflate=True)
        fixed.close()
        try:
            sign_from(repaired)
        except Exception as exc2:  # noqa: BLE001
            raise ToolError(f"The PDF couldn't be signed: {exc2}") from exc2
    return out


def _describe(name: str, emb, status) -> list[str]:
    from pyhanko.sign.validation import SignatureCoverageLevel

    subject = emb.signer_cert.subject.native
    signer = subject.get("common_name") or emb.signer_cert.subject.human_friendly
    if subject.get("email_address"):
        signer += f" <{subject['email_address']}>"
    when = status.signer_reported_dt.strftime("%Y-%m-%d %H:%M %Z") if status.signer_reported_dt else "not stated"
    whole = status.coverage == SignatureCoverageLevel.ENTIRE_FILE
    lines = [f"Signature: {name}", f"Signed by: {signer}", f"Signing time: {when}"]
    if status.intact and status.valid:
        lines.append("Integrity: OK. The signed content has not been changed since signing.")
    else:
        lines.append("Integrity: FAILED. The document was changed after signing, or the signature is broken.")
    if not whole and status.intact:
        lines.append("Note: content was added after this signature (for example another signature or form data).")
    lines.append("Signer identity: verified by a trusted authority." if status.trusted else
                 "Signer identity: not verified. The certificate isn't from an authority this checker trusts "
                 "(normal for personal or company-internal certificates).")
    if emb.sig_object.get("/Reason"):
        lines.append(f"Reason: {emb.sig_object['/Reason']}")
    if emb.sig_object.get("/Location"):
        lines.append(f"Location: {emb.sig_object['/Location']}")
    return lines


@tool("verify_signatures", heavy=True)
def verify_signatures(files, opts, workdir: Path) -> Path:
    _pyhanko()
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext

    import logging

    logging.getLogger("pyhanko").setLevel(logging.ERROR)  # untrusted certificates are explained in the report
    src = files[0]
    blocks: list[list[str]] = []
    try:
        with src.open("rb") as fh:
            reader = PdfFileReader(fh, strict=False)
            sigs = reader.embedded_signatures
            if not sigs:
                raise ToolError("This PDF has no digital signatures. (Drawn or typed signatures are just images.)")
            for emb in sigs:
                status = validate_pdf_signature(emb, ValidationContext(allow_fetching=False))
                blocks.append(_describe(emb.field_name, emb, status))
    except ToolError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ToolError(f"The signatures couldn't be checked: {exc}") from exc

    report = pymupdf.open()
    page = report.new_page()
    y = 72
    page.insert_text((60, y), "Signature report", fontsize=22)
    y += 26
    page.insert_text((60, y), f"{src.name} · checked {dt.datetime.now():%Y-%m-%d %H:%M}", fontsize=10, color=(.4, .4, .4))
    y += 30
    for block in blocks:
        ok = not any("FAILED" in line for line in block)
        wrapped = [w for line in block for w in (textwrap.wrap(line, 88) or [""])]
        if y + 15 * len(wrapped) > page.rect.height - 60:
            page = report.new_page()
            y = 72
        page.draw_rect(pymupdf.Rect(60, y - 11, 63, y + 15 * (len(wrapped) - 1) + 4), color=None,
                       fill=(0.1, .6, .3) if ok else (.8, .15, .1))
        for line in wrapped:
            page.insert_text((74, y), line, fontsize=11)
            y += 15
        y += 22
    out = workdir / f"{stem(src)}_signatures.pdf"
    report.save(out)
    return out
