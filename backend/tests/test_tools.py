"""End-to-end smoke tests for every tool. Run: python -m pytest backend/tests -q"""
from __future__ import annotations

import io
import json
import zipfile

import pymupdf
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.utils import which

client = TestClient(app)


def make_pdf(pages: int = 3, with_table: bool = True) -> bytes:
    doc = pymupdf.open()
    for i in range(pages):
        page = doc.new_page()
        page.insert_text((72, 72), f"Hello page {i + 1} contact: jane@example.com", fontsize=14)
        if with_table:
            y = 120
            for r, row in enumerate([("Name", "Qty", "Price"), ("Apple", "3", "1.50"), ("Pear", "10", "2.25")]):
                for c, cell in enumerate(row):
                    rect = pymupdf.Rect(72 + c * 120, y + r * 24, 192 + c * 120, y + 24 + r * 24)
                    page.draw_rect(rect, color=(0, 0, 0), width=0.8)
                    page.insert_text((rect.x0 + 4, rect.y1 - 7), cell, fontsize=11)
        pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 400, 300), 0)
        pix.set_rect(pix.irect, (30, 120, 200))
        page.insert_image(pymupdf.Rect(72, 300, 472, 600), pixmap=pix)
    return doc.tobytes()


def make_png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (300, 200), (200, 50, 50)).save(buf, "PNG")
    return buf.getvalue()


PDF = ("doc.pdf", make_pdf(), "application/pdf")
PDF2 = ("other.pdf", make_pdf(2), "application/pdf")
PNG = ("pic.png", make_png(), "image/png")


def call(tool, files, **opts):
    return client.post(f"/api/tools/{tool}", files=[("files", f) for f in files], data=opts)


def ok(resp, ext):
    assert resp.status_code == 200, resp.text
    cd = resp.headers["content-disposition"]
    assert ext in cd, cd
    assert len(resp.content) > 50
    return resp.content


def pdf_pages(data: bytes) -> int:
    return pymupdf.open("pdf", data).page_count


def test_capabilities():
    assert "merge" in client.get("/api/capabilities").json()["tools"]


def test_merge():
    assert pdf_pages(ok(call("merge", [PDF, PDF2, PNG]), ".pdf")) == 6


def test_split_ranges_zip():
    data = ok(call("split", [PDF], mode="ranges", ranges="1-2,3"), ".zip")
    assert len(zipfile.ZipFile(io.BytesIO(data)).namelist()) == 2


def test_split_bad_range():
    r = call("split", [PDF], mode="ranges", ranges="5-9")
    assert r.status_code == 400 and "outside" in r.json()["detail"]


def test_remove_extract_rotate():
    assert pdf_pages(ok(call("remove_pages", [PDF], pages="2"), ".pdf")) == 2
    assert pdf_pages(ok(call("extract_pages", [PDF], pages="3,1"), ".pdf")) == 2
    rot = pymupdf.open("pdf", ok(call("rotate", [PDF], angle="90", pages="1"), ".pdf"))
    assert rot[0].rotation == 90 and rot[1].rotation == 0


def test_compress_never_bigger():
    data = ok(call("compress", [PDF], level="high"), ".pdf")
    assert len(data) <= len(PDF[1])


@pytest.mark.parametrize("tool,ext,opts", [
    ("pdf_to_word", ".docx", {}),
    ("pdf_to_excel", ".xlsx", {}),
    ("pdf_to_powerpoint", ".pptx", {"dpi": "72"}),
    ("pdf_to_image", ".zip", {"format": "jpg", "dpi": "72"}),
    ("pdf_to_text", ".txt", {}),
    ("pdf_to_html", ".html", {}),
    ("repair", ".pdf", {}),
    ("crop", ".pdf", {"top": "10", "left": "10"}),
    ("extract_images", ".zip", {}),
    ("watermark", ".pdf", {"text": "CONFIDENTIAL", "position": "tiled"}),
    ("page_numbers", ".pdf", {"template": "Page {n} of {total}", "position": "bottom-right"}),
    ("header_footer", ".pdf", {"header": "{filename}", "footer": "{date}"}),
    ("redact", ".pdf", {"terms": "Apple", "emails": "true"}),
    ("flatten", ".pdf", {}),
    ("metadata", ".pdf", {"title": "My title", "author": "Me"}),
    ("grayscale", ".pdf", {}),
])
def test_single_file_tools(tool, ext, opts):
    ok(call(tool, [PDF], **opts), ext)


def test_excel_has_table():
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(ok(call("pdf_to_excel", [PDF]), ".xlsx")))
    values = [c.value for row in wb.worksheets[0].iter_rows() for c in row]
    assert "Apple" in values and 10 in values


def test_redact_removes_text():
    data = ok(call("redact", [PDF], terms="Apple", emails="true"), ".pdf")
    text = pymupdf.open("pdf", data)[0].get_text()
    assert "Apple" not in text and "jane@example.com" not in text and "Pear" in text


def test_image_watermark():
    ok(call("watermark", [PDF, PNG], opacity="0.5"), ".pdf")


def test_images_to_pdf():
    assert pdf_pages(ok(call("images_to_pdf", [PNG, PNG], page_size="a4", margin="10"), ".pdf")) == 2


def test_protect_and_unlock():
    locked = ok(call("protect", [PDF], password="secret123"), ".pdf")
    assert pymupdf.open("pdf", locked).needs_pass
    r = call("merge", [("locked.pdf", locked, "application/pdf"), PDF])
    assert r.status_code == 400 and "password" in r.json()["detail"]
    assert call("unlock", [("l.pdf", locked, "application/pdf")], password="nope").status_code == 400
    unlocked = ok(call("unlock", [("l.pdf", locked, "application/pdf")], password="secret123"), ".pdf")
    assert not pymupdf.open("pdf", unlocked).needs_pass


def test_rejects_wrong_type():
    r = call("compress", [("x.exe", b"MZ...", "application/octet-stream")])
    assert r.status_code == 400


def test_rejects_garbage_pdf():
    r = call("compress", [("x.pdf", b"not a pdf", "application/pdf")])
    assert r.status_code == 400


@pytest.mark.skipif(not which("soffice", "libreoffice"), reason="LibreOffice not installed")
def test_office_to_pdf():
    ok(call("office_to_pdf", [("note.txt", b"Hello world", "text/plain")]), ".pdf")


@pytest.mark.skipif(not which("tesseract"), reason="Tesseract not installed")
def test_ocr():
    ok(call("ocr", [PDF], skip_text="false", dpi="100"), ".pdf")


def test_unicode_text_tools():
    """Bengali / Hindi / Arabic / Cyrillic text is shaped with the bundled Noto fonts, also on rotated pages."""
    doc = pymupdf.open("pdf", make_pdf(2))
    doc[1].set_rotation(90)
    src = ("r.pdf", doc.tobytes(), "application/pdf")
    out = ok(call("watermark", [src], text="গোপনীয় CONFIDENTIAL", rotation="30"), ".pdf")
    out = ok(call("page_numbers", [("a.pdf", out, "application/pdf")], template="পৃষ্ঠা {n} / {total}"), ".pdf")
    out = ok(call("header_footer", [("b.pdf", out, "application/pdf")], header="नमस्ते — مرحبا — Привет"), ".pdf")
    result = pymupdf.open("pdf", out)
    assert "CONFIDENTIAL" in result[0].get_text() and "Привет" in result[1].get_text()
    assert len(out) < len(src[1]) * 2  # fonts are subset, not embedded whole per stamp


def test_scanned_pdf_warning_and_reserved_fields():
    scanned = pymupdf.open()
    page = scanned.new_page()
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 300, 300), 0)
    pix.set_rect(pix.irect, (200, 200, 200))
    page.insert_image(page.rect, pixmap=pix)
    r = call("pdf_to_word", [("scan.pdf", scanned.tobytes(), "application/pdf")])
    assert r.status_code == 200 and "OCR" in r.headers.get("x-docsmith-warning", "")
    r = call("pdf_to_word", [PDF], __warning="injected")
    assert "x-docsmith-warning" not in r.headers


def test_seo_and_monitoring_endpoints(monkeypatch):
    import app.main as m

    assert "Sitemap:" in client.get("/robots.txt").text
    assert "<urlset" in client.get("/sitemap.xml").text
    assert client.post("/api/client-error", content=b"TypeError: boom").json() == {"ok": True}
    assert client.get("/api/admin/stats").status_code == 404  # disabled without ADMIN_TOKEN
    monkeypatch.setattr(m, "ADMIN_TOKEN", "secret")
    assert client.get("/api/admin/stats", headers={"Authorization": "Bearer wrong"}).status_code == 404
    stats = client.get("/api/admin/stats", headers={"Authorization": "Bearer secret"}).json()
    assert stats["tools"]["merge"]["ok"] >= 1


# --------------------------------------------------------------------------- new tools


def make_photo(fmt="JPEG", size=(1200, 800), alpha=False) -> bytes:
    """A noisy gradient so compression has real work to do."""
    import random

    random.seed(1)
    im = Image.new("RGBA" if alpha else "RGB", size)
    px = im.load()
    for y in range(0, size[1]):
        for x in range(0, size[0]):
            n = random.randint(0, 30)
            c = (x * 255 // size[0], y * 255 // size[1], 128 + n)
            px[x, y] = c + ((255 if x > 50 else 0),) if alpha else c
    buf = io.BytesIO()
    im.save(buf, fmt, quality=98) if fmt == "JPEG" else im.save(buf, fmt)
    return buf.getvalue()


JPG_BIG = ("photo.jpg", make_photo(), "image/jpeg")
PNG_ALPHA = ("logo.png", make_photo("PNG", (400, 300), alpha=True), "image/png")


def img(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data))


@pytest.mark.parametrize("fmt,pil", [("jpg", "JPEG"), ("png", "PNG"), ("webp", "WEBP"), ("avif", "AVIF"),
                                     ("gif", "GIF"), ("bmp", "BMP"), ("tiff", "TIFF"), ("ico", "ICO")])
def test_image_convert(fmt, pil):
    data = ok(call("image_convert", [PNG_ALPHA], format=fmt), f".{fmt}")
    assert img(data).format == pil


def test_image_convert_many_zips_and_flattens_alpha():
    data = ok(call("image_convert", [PNG_ALPHA, JPG_BIG], format="jpg", background="#00ff00"), ".zip")
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        names = zf.namelist()
        assert sorted(names) == ["logo.jpg", "photo.jpg"]
        corner = Image.open(zf.open("logo.jpg")).getpixel((5, 5))
        assert corner[1] > 200 and corner[0] < 60  # transparent area painted green


def test_heic_roundtrip():
    from app.tools import HEIF_SUPPORT

    if not HEIF_SUPPORT:
        pytest.skip("pillow-heif not installed")
    heic = ok(call("image_convert", [JPG_BIG], format="heic"), ".heic")
    back = ok(call("image_convert", [("phone.heic", heic, "image/heic")], format="jpg"), ".jpg")
    assert img(back).size == (1200, 800)
    ok(call("images_to_pdf", [("phone.heic", heic, "image/heic")]), ".pdf")


def test_image_compress_keeps_resolution():
    data = ok(call("image_compress", [JPG_BIG], quality="70"), ".jpg")
    assert len(data) < len(JPG_BIG[1])
    assert img(data).size == (1200, 800)


def test_image_compress_lossy_png_and_webp():
    png = ok(call("image_compress", [PNG_ALPHA]), ".png")
    assert len(png) < len(PNG_ALPHA[1])
    webp = ok(call("image_compress", [PNG_ALPHA], format="webp"), ".webp")
    assert img(webp).mode == "RGBA"


def test_image_compress_target_size():
    data = ok(call("image_compress", [JPG_BIG], mode="target", target_kb="60"), ".jpg")
    assert len(data) <= 60 * 1024
    assert img(data).size == (1200, 800)
    assert call("image_compress", [JPG_BIG], mode="target", target_kb="1").status_code == 400


def test_image_resize():
    data = ok(call("image_resize", [JPG_BIG], mode="percent", percent="50"), ".jpg")
    assert img(data).size == (600, 400)
    data = ok(call("image_resize", [JPG_BIG], mode="dimensions", width="300"), ".jpg")
    assert img(data).size == (300, 200)
    data = ok(call("image_resize", [JPG_BIG], mode="dimensions", width="300", height="300", keep_ratio="false"), ".jpg")
    assert img(data).size == (300, 300)
    data = ok(call("image_resize", [JPG_BIG], mode="none", rotate="90", flip="horizontal", format="png"), ".png")
    assert img(data).size == (800, 1200)


def test_merge_order_interleave_and_blank():
    a = ("a.pdf", make_pdf(2, with_table=False), "application/pdf")
    b = ("b.pdf", make_pdf(2, with_table=False), "application/pdf")
    data = ok(call("merge", [a, b], order="interleave"), ".pdf")
    assert pdf_pages(data) == 4
    data = ok(call("merge", [a, b, PNG], blank_between="true"), ".pdf")
    assert pdf_pages(data) == 2 + 2 + 1 + 2
    data = ok(call("merge", [("p10.pdf", a[1], "application/pdf"), ("p2.pdf", make_pdf(1), "application/pdf")],
                   order="name"), ".pdf")
    assert pymupdf.open("pdf", data).get_toc()[0][1] == "p2"


@pytest.mark.skipif(not which("soffice", "libreoffice"), reason="LibreOffice not installed")
def test_merge_with_office_file():
    data = ok(call("merge", [PDF, ("note.txt", b"hello world", "text/plain")]), ".pdf")
    assert pdf_pages(data) >= 4


def test_split_by_size_and_bookmarks():
    data = ok(call("split", [PDF], mode="size", max_mb="0.001"), ".zip")
    assert len(zipfile.ZipFile(io.BytesIO(data)).namelist()) == 3
    doc = pymupdf.open("pdf", make_pdf(4))
    doc.set_toc([[1, "One", 1], [1, "Two", 3]])
    data = ok(call("split", [("book.pdf", doc.tobytes(), "application/pdf")], mode="bookmarks"), ".zip")
    assert len(zipfile.ZipFile(io.BytesIO(data)).namelist()) == 2
    assert call("split", [PDF], mode="bookmarks").status_code == 400


def test_compress_target():
    ok(call("compress", [PDF], level="target", target_mb="50"), ".pdf")


def test_remove_blank():
    doc = pymupdf.open("pdf", make_pdf(2))
    doc.new_page(1)
    data = ok(call("remove_blank", [("b.pdf", doc.tobytes(), "application/pdf")]), ".pdf")
    assert pdf_pages(data) == 2
    assert call("remove_blank", [PDF]).status_code == 400


@pytest.mark.parametrize("per,sheets", [("2", 2), ("4", 1), ("9", 1)])
def test_nup(per, sheets):
    assert pdf_pages(ok(call("nup", [PDF], per_sheet=per, borders="true"), ".pdf")) == sheets


def test_page_size():
    data = ok(call("page_size", [PDF], size="letter"), ".pdf")
    r = pymupdf.open("pdf", data)[0].rect
    assert round(r.width) == 612 and round(r.height) == 792


def test_compare():
    doc = pymupdf.open("pdf", make_pdf(2))
    doc[0].insert_text((72, 700), "A brand new sentence", fontsize=12)
    data = ok(call("compare", [PDF, ("new.pdf", doc.tobytes(), "application/pdf")]), ".pdf")
    out = pymupdf.open("pdf", data)
    assert out.page_count == 1 + 3
    assert "Words added: 4" in out[0].get_text()


def test_remove_annotations_and_sanitize():
    doc = pymupdf.open("pdf", make_pdf(1))
    doc[0].add_text_annot((100, 100), "note")
    doc.embfile_add("secret.txt", b"secret")
    doc.set_metadata({"author": "Someone"})
    raw = ("a.pdf", doc.tobytes(), "application/pdf")
    out = pymupdf.open("pdf", ok(call("remove_annotations", [raw]), ".pdf"))
    assert not list(out[0].annots())
    out = pymupdf.open("pdf", ok(call("sanitize", [raw], comments="true"), ".pdf"))
    assert out.embfile_count() == 0 and not out.metadata.get("author")


def test_ebook_to_pdf():
    import zipfile as zf_mod

    buf = io.BytesIO()
    with zf_mod.ZipFile(buf, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zf_mod.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        z.writestr("c.opf", '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title><dc:identifier id="i">x</dc:identifier></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>')
        z.writestr("c1.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter</h1><p>' + "Words here. " * 400 + "</p></body></html>")
    data = ok(call("ebook_to_pdf", [("book.epub", buf.getvalue(), "application/epub+zip")]), ".pdf")
    assert "Chapter" in pymupdf.open("pdf", data)[0].get_text()


def test_pdf_to_markdown_and_csv():
    md = ok(call("pdf_to_markdown", [PDF]), ".md").decode()
    assert "Hello page 1" in md
    csv = ok(call("pdf_to_excel", [PDF], format="csv"), ".zip")
    assert len(zipfile.ZipFile(io.BytesIO(csv)).namelist()) >= 3


# --------------------------------------------------------------------------- scanning, signatures, bookmarks, booklet


def make_document_photo() -> bytes:
    """A white A4-ish page with text lines, tilted in perspective on a dark table, like a phone photo."""
    import cv2
    import numpy as np

    page = np.full((1188, 840, 3), 235, np.uint8)
    for i in range(22):
        cv2.rectangle(page, (80, 120 + i * 45), (80 + 520 + (i % 4) * 40, 132 + i * 45), (40, 40, 40), -1)
    photo = np.full((1600, 1200, 3), (60, 45, 35), np.uint8)
    src = np.float32([[0, 0], [839, 0], [839, 1187], [0, 1187]])
    dst = np.float32([[230, 160], [960, 230], [1010, 1400], [170, 1350]])
    warped = cv2.warpPerspective(page, cv2.getPerspectiveTransform(src, dst), (1200, 1600),
                                 dst=photo, borderMode=cv2.BORDER_TRANSPARENT)
    ok, buf = cv2.imencode(".jpg", warped)
    return buf.tobytes()


def test_scan_to_pdf_finds_and_flattens_the_page():
    photo = ("receipt.jpg", make_document_photo(), "image/jpeg")
    data = ok(call("scan_to_pdf", [photo], page_size="fit", deskew="false"), ".pdf")
    doc = pymupdf.open("pdf", data)
    w, h = doc[0].rect.width, doc[0].rect.height
    assert 1.3 < h / w < 1.6, (w, h)          # page aspect (~1.41), not the photo's 1.33 with the table around it
    img = doc.extract_image(doc[0].get_images()[0][0])
    corner = Image.open(io.BytesIO(img["image"])).convert("L").getpixel((5, 5))
    assert corner > 200                        # dark table cropped away, paper whitened
    for mode in ("bw", "gray", "original"):
        ok(call("scan_to_pdf", [photo, photo], filter=mode), ".pdf")


def test_clean_scan_straightens_and_whitens():
    import cv2
    import numpy as np

    page = np.full((1100, 850), 205, np.uint8)  # greyish paper
    for i in range(20):
        cv2.rectangle(page, (80, 100 + i * 45), (700, 112 + i * 45), 30, -1)
    m = cv2.getRotationMatrix2D((425, 550), 4, 1.0)
    page = cv2.warpAffine(page, m, (850, 1100), borderValue=205)
    ok_, png = cv2.imencode(".png", page)
    doc = pymupdf.open()
    p = doc.new_page(width=612, height=792)
    p.insert_image(p.rect, stream=png.tobytes())
    data = ok(call("clean_scan", [("scan.pdf", doc.tobytes(), "application/pdf")]), ".pdf")
    out = pymupdf.open("pdf", data)
    pix = out[0].get_pixmap(dpi=40, colorspace=pymupdf.csGRAY)
    assert pix.pixel(3, 3)[0] > 240            # background now white

    from app.tools.scan import deskew
    _, angle = deskew(np.asarray(Image.open(io.BytesIO(png.tobytes()))))
    assert 3 < abs(angle) < 5


def test_clean_scan_keeps_an_already_clean_page_white_and_is_fast():
    # A digital page that is almost all white paper used to come out completely black (and took ~15 s per page).
    import time

    start = time.time()
    data = ok(call("clean_scan", [PDF]), ".pdf")
    assert time.time() - start < 10
    pix = pymupdf.open("pdf", data)[0].get_pixmap(dpi=30, colorspace=pymupdf.csGRAY)
    white = sum(1 for b in pix.samples if b > 230) / len(pix.samples)
    assert white > 0.6, f"only {white:.0%} of the page is white"


@pytest.mark.skipif(not which("tesseract"), reason="Tesseract not installed")
def test_image_ocr():
    im = Image.new("RGB", (900, 200), "white")
    from PIL import ImageDraw, ImageFont
    ImageDraw.Draw(im).text((20, 60), "Hello Docsmith", fill="black", font=ImageFont.load_default(64))
    buf = io.BytesIO(); im.save(buf, "PNG")
    txt = ok(call("image_ocr", [("t.png", buf.getvalue(), "image/png")]), ".txt").decode()
    assert "Docsmith" in txt


def test_sign_self_signed_then_verify():
    signed = ok(call("sign_certificate", [PDF], mode="self", name="Jane Tester", email="jane@example.com",
                     reason="Approved", location="Dhaka"), ".pdf")
    report = ok(call("verify_signatures", [("signed.pdf", signed, "application/pdf")]), ".pdf")
    text = pymupdf.open("pdf", report)[0].get_text()
    assert "Jane Tester" in text and "Integrity: OK" in text and "Reason: Approved" in text
    # tampering after signing must be detected
    tampered = signed.replace(b"Hello page 1", b"Hallo page 1")
    if tampered != signed:
        r = call("verify_signatures", [("t.pdf", tampered, "application/pdf")])
        assert r.status_code == 400 or "FAILED" in pymupdf.open("pdf", r.content)[0].get_text()


def test_sign_with_uploaded_certificate_and_wrong_password(tmp_path):
    from app.tools.sign import make_self_signed
    p12 = make_self_signed("Acme Ltd", "", "s3cret", tmp_path / "c.p12").read_bytes()
    cert = ("acme.pfx", p12, "application/x-pkcs12")
    signed = ok(call("sign_certificate", [PDF, cert], password="s3cret", visible="false"), ".pdf")
    assert pymupdf.open("pdf", signed).page_count == 3
    r = call("sign_certificate", [PDF, cert], password="wrong")
    assert r.status_code == 400 and "password" in r.json()["detail"].lower()
    assert call("verify_signatures", [PDF]).status_code == 400   # no signatures


def test_bookmarks_modes():
    doc = pymupdf.open()
    for i, title in enumerate(["Introduction", "Methods", "Results"]):
        page = doc.new_page()
        page.insert_text((72, 80), title, fontsize=24)
        page.insert_text((72, 120), "Body text " * 8, fontsize=11)
        page.insert_text((72, 160), "Body text again " * 6, fontsize=11)
    raw = ("report.pdf", doc.tobytes(), "application/pdf")
    toc = pymupdf.open("pdf", ok(call("bookmarks", [raw]), ".pdf")).get_toc()
    assert [t[1] for t in toc] == ["Introduction", "Methods", "Results"]
    toc = pymupdf.open("pdf", ok(call("bookmarks", [raw], mode="custom", entries="Start | 1\n  Details | 2\nEnd | 3"), ".pdf")).get_toc()
    assert toc == [[1, "Start", 1], [2, "Details", 2], [1, "End", 3]]
    assert len(pymupdf.open("pdf", ok(call("bookmarks", [raw], mode="pages"), ".pdf")).get_toc()) == 3
    assert call("bookmarks", [raw], mode="custom", entries="Bad line").status_code == 400


def test_booklet_order():
    doc = pymupdf.open()
    for i in range(5):
        doc.new_page().insert_text((72, 72), f"P{i + 1}", fontsize=20)
    data = ok(call("booklet", [("b.pdf", doc.tobytes(), "application/pdf")]), ".pdf")
    out = pymupdf.open("pdf", data)
    assert out.page_count == 4                 # 5 pages -> 8 with blanks -> 2 sheets, 2 sides each
    first = out[0].get_text("words")
    left = [w[4] for w in first if w[0] < out[0].rect.width / 2]
    right = [w[4] for w in first if w[0] >= out[0].rect.width / 2]
    assert left == [] and right == ["P1"]      # front of sheet 1: (blank page 8, page 1)


def test_image_crop_and_watermark():
    data = ok(call("image_crop", [JPG_BIG], ratio="1:1"), ".jpg")
    assert img(data).size == (800, 800)
    framed = Image.new("RGB", (400, 300), "white"); framed.paste(Image.new("RGB", (100, 80), "red"), (150, 110))
    buf = io.BytesIO(); framed.save(buf, "PNG")
    data = ok(call("image_crop", [("f.png", buf.getvalue(), "image/png")], mode="trim"), ".png")
    assert img(data).size == (100, 80)
    data = ok(call("image_crop", [JPG_BIG], mode="margins", top="100", bottom="100", left="0", right="200"), ".jpg")
    assert img(data).size == (1000, 600)
    for pos in ("bottom-right", "middle-center", "tiled"):
        data = ok(call("image_watermark", [PNG_ALPHA], text="© Docsmith", position=pos, color="#ff0000"), ".png")
        out = img(data)
        assert out.size == (400, 300) and out.mode == "RGBA"
    assert call("image_watermark", [JPG_BIG], text="").status_code == 400


def test_sign_repairs_broken_pdf_structure():
    broken = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
              b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF")
    signed = ok(call("sign_certificate", [("broken.pdf", broken, "application/pdf")], mode="self", name="Jane"), ".pdf")
    report = ok(call("verify_signatures", [("s.pdf", signed, "application/pdf")]), ".pdf")
    assert "Integrity: OK" in pymupdf.open("pdf", report)[0].get_text()


# --------------------------------------------------------------------------- Markdown to PDF, AI tools (Claude mocked)


def test_markdown_to_pdf():
    md = ("# Report\n\nSome **bold** text and a list:\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n"
          "## বাংলা\n\nআমার সোনার বাংলা\n\n<script>alert(1)</script>\n")
    data = ok(call("markdown_to_pdf", [("notes.md", md.encode(), "text/markdown")]), ".pdf")
    text = pymupdf.open("pdf", data)[0].get_text()
    assert "Report" in text and "bold" in text and "আমার" in text
    assert "<script>" in text or "alert" in text    # raw HTML is shown as text, never interpreted
    long_md = "\n\n".join(f"Paragraph {i} " + "word " * 80 for i in range(60))
    assert pdf_pages(ok(call("markdown_to_pdf", [("long.md", long_md.encode(), "text/markdown")]), ".pdf")) > 3


def test_ai_tools_disabled_without_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    r = call("ai_summarize", [PDF])
    assert r.status_code == 400 and "isn't enabled" in r.json()["detail"].lower() or "aren't enabled" in r.json()["detail"].lower()
    assert client.get("/api/capabilities").json()["ai"] is False


def _fake_message(*blocks, stop="end_turn"):
    from types import SimpleNamespace as NS
    return NS(stop_reason=stop, content=[NS(type="text", text=t, citations=c) for t, c in blocks])


def test_ai_chat_builds_answer_with_page_citations(monkeypatch):
    from types import SimpleNamespace as NS
    from app.tools import ai
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    seen = {}

    def fake_ask(messages, system, **kw):
        seen["messages"] = messages
        return _fake_message(("The total is ", None),
                             ("$1.50 per apple", [NS(start_page_number=1, cited_text="Apple 3 1.50")]),
                             (" and $2.25 per pear.", [NS(start_page_number=2, cited_text="Pear 10 2.25")]))
    monkeypatch.setattr(ai, "_ask", fake_ask)
    history = json.dumps([{"question": "What is this?", "answer": "A price list."}])
    data = json.loads(ok(call("ai_chat", [PDF], question="What do fruits cost?", history=history), ".json"))
    assert data["answer"] == "The total is $1.50 per apple [1] and $2.25 per pear. [2]"
    assert [c["page"] for c in data["citations"]] == [1, 2]
    msgs = seen["messages"]
    assert msgs[0]["content"][0]["type"] == "document" and msgs[0]["content"][0]["citations"] == {"enabled": True}
    assert msgs[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert [m["role"] for m in msgs] == ["user", "assistant", "user"] and msgs[-1]["content"] == "What do fruits cost?"
    assert call("ai_chat", [PDF], question="").status_code == 400


def test_ai_summarize_and_translate(monkeypatch):
    from app.tools import ai
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    calls = []

    def fake_ask(messages, system, **kw):
        calls.append(system)
        if "translator" in system:
            return _fake_message((messages[0]["content"].replace("Hello", "আমার"), None))
        return _fake_message(("**Key point:** prices of fruit.", None))
    monkeypatch.setattr(ai, "_ask", fake_ask)
    md = ok(call("ai_summarize", [PDF], style="bullets"), ".md").decode()
    assert "Summary of doc.pdf" in md and "Key point" in md
    ok(call("ai_summarize", [PDF], output="pdf", language="bn"), ".pdf")
    assert "Bengali" in calls[-1]
    data = ok(call("ai_translate", [PDF], language="bn"), ".pdf")
    assert "আমার" in pymupdf.open("pdf", data)[0].get_text()  # (conjuncts render fine but extract poorly)
    assert call("ai_translate", [PDF], language="xx").status_code == 400


def test_ai_refusal_and_api_errors_become_messages(monkeypatch):
    import anthropic
    from app.tools import ai
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")

    class FakeStream:
        def __init__(self, exc=None, msg=None): self.exc, self.msg = exc, msg
        def __enter__(self):
            if self.exc: raise self.exc
            return self
        def __exit__(self, *a): return False
        def get_final_message(self): return self.msg

    class FakeClient:
        def __init__(self, stream): self.beta = type("B", (), {"messages": type("M", (), {"stream": lambda _s, **kw: stream})()})()

    monkeypatch.setattr(ai, "_client", lambda: FakeClient(FakeStream(msg=_fake_message(("", None), stop="refusal"))))
    r = call("ai_summarize", [PDF])
    assert r.status_code == 400 and "declined" in r.json()["detail"]
    req = __import__("httpx").Request("POST", "https://api.anthropic.com/v1/messages")
    err = anthropic.AuthenticationError("bad key", response=__import__("httpx").Response(401, request=req), body=None)
    monkeypatch.setattr(ai, "_client", lambda: FakeClient(FakeStream(exc=err)))
    r = call("ai_summarize", [PDF])
    assert r.status_code == 400 and "API key" in r.json()["detail"]
