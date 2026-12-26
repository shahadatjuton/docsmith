"""Render Markdown to a well-typeset PDF with MuPDF's HTML engine and the bundled Noto fonts
(Latin, Cyrillic, Greek, Bengali, Devanagari and Arabic, shaped by HarfBuzz)."""
from __future__ import annotations

import io
from pathlib import Path

import pymupdf

FONT_DIR = Path(__file__).resolve().parent / "fonts"

_CSS = """
@font-face { font-family: ns; src: url(NotoSans-Regular.ttf); }
@font-face { font-family: ns; src: url(NotoSans-Bold.ttf); font-weight: bold; }
@font-face { font-family: nb; src: url(NotoSansBengali-Regular.ttf); }
@font-face { font-family: nb; src: url(NotoSansBengali-Bold.ttf); font-weight: bold; }
@font-face { font-family: nd; src: url(NotoSansDevanagari-Regular.ttf); }
@font-face { font-family: nd; src: url(NotoSansDevanagari-Bold.ttf); font-weight: bold; }
@font-face { font-family: na; src: url(NotoSansArabic-Regular.ttf); }
@font-face { font-family: na; src: url(NotoSansArabic-Bold.ttf); font-weight: bold; }
body { font-family: ns, nb, nd, na; font-size: %(size)spt; line-height: 1.5; color: #1d2026; }
h1 { font-size: 1.9em; margin: 0 0 .5em; line-height: 1.2; }
h2 { font-size: 1.45em; margin: 1.3em 0 .45em; line-height: 1.25; }
h3 { font-size: 1.2em; margin: 1.1em 0 .4em; }
h4, h5, h6 { font-size: 1em; margin: 1em 0 .3em; }
p { margin: 0 0 .7em; }
ul, ol { margin: 0 0 .7em; padding-left: 1.4em; }
li { margin: 0 0 .25em; }
a { color: #c2410c; text-decoration: none; }
blockquote { margin: 0 0 .8em; padding-left: .9em; border-left: 3px solid #d6d9df; color: #4b515c; }
code { font-family: monospace; font-size: .92em; background-color: #f1f3f6; }
pre { font-family: monospace; font-size: .88em; background-color: #f1f3f6; padding: 8px; margin: 0 0 .8em; white-space: pre-wrap; }
table { border-collapse: collapse; margin: 0 0 .9em; }
th, td { border: 1px solid #cfd4dc; padding: 4px 7px; text-align: left; vertical-align: top; }
th { background-color: #f1f3f6; font-weight: bold; }
hr { border: 0; border-top: 1px solid #d6d9df; margin: 1.2em 0; }
"""


def markdown_to_html(md: str) -> str:
    from markdown_it import MarkdownIt

    # Raw HTML is disabled: Markdown formatting only, nothing the renderer could fetch or execute.
    return MarkdownIt("commonmark", {"html": False, "linkify": False}).enable(["table", "strikethrough"]).render(md)


def markdown_to_pdf(md: str, out: Path, *, page: str = "a4", font_size: float = 11, page_numbers: bool = True,
                    title: str | None = None) -> Path:
    body = markdown_to_html(md)
    story = pymupdf.Story(html=f"<body>{body}</body>", user_css=_CSS % {"size": font_size},
                          archive=pymupdf.Archive(str(FONT_DIR)))
    mediabox = pymupdf.paper_rect(page if page in ("a4", "letter", "a5", "legal") else "a4")
    where = mediabox + (56, 60, -56, -64)
    buf = io.BytesIO()
    writer = pymupdf.DocumentWriter(buf)
    more = True
    pages = 0
    while more and pages < 2000:
        device = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(device)
        writer.end_page()
        pages += 1
    writer.close()

    doc = pymupdf.open("pdf", buf.getvalue())
    if title:
        doc.set_metadata({"title": title})
    if page_numbers and doc.page_count > 1:
        for p in doc:
            label = f"{p.number + 1} / {doc.page_count}"
            p.insert_text((p.rect.width / 2 - len(label) * 2.4, p.rect.height - 30), label, fontsize=9, color=(.45, .45, .5))
    try:
        doc.subset_fonts()  # embed only the letters actually used (the full Noto fonts are ~600 KB)
    except Exception:  # noqa: BLE001 - subsetting is an optimisation only
        pass
    doc.save(out, garbage=4, deflate=True)
    doc.close()
    return out
