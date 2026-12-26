"""AI tools powered by Claude: summarize a PDF, ask questions about it (answers cite pages), translate it.

Enabled only when the server has Anthropic credentials (ANTHROPIC_API_KEY). Every call is billed to that key.
Optional settings: AI_MODEL (default claude-opus-5-5), AI_MAX_PAGES (default 300), AI_TRANSLATE_MAX_PAGES (default 60).
"""
from __future__ import annotations

import base64
import json
import os
from pathlib import Path

from . import tool
from ..docrender import markdown_to_pdf
from ..utils import ToolError, open_pdf, stem, to_bool

MODEL = os.environ.get("AI_MODEL", "claude-opus-5-5")
MAX_PAGES = int(os.environ.get("AI_MAX_PAGES", "300"))
TRANSLATE_MAX_PAGES = int(os.environ.get("AI_TRANSLATE_MAX_PAGES", "60"))
MAX_PDF_BYTES = 22 * 1024 * 1024  # base64 grows by a third; the API accepts requests up to 32 MB

LANGUAGES = {
    "en": "English", "bn": "Bengali (Bangla)", "hi": "Hindi", "ar": "Arabic", "ur": "Urdu", "es": "Spanish",
    "fr": "French", "de": "German", "pt": "Portuguese", "it": "Italian", "nl": "Dutch", "ru": "Russian",
    "tr": "Turkish", "id": "Indonesian", "ms": "Malay", "el": "Greek", "pl": "Polish", "uk": "Ukrainian",
}


def ai_enabled() -> bool:
    if os.environ.get("AI_ENABLED", "").lower() in {"0", "false", "no", "off"}:
        return False
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


def _require() -> None:
    if not ai_enabled():
        raise ToolError("AI features aren't enabled on this server (no Anthropic API key is configured).")


def _client():
    import anthropic

    return anthropic.Anthropic(max_retries=2, timeout=600)


def _check_pdf(path: Path, max_pages: int = MAX_PAGES) -> int:
    doc = open_pdf(path)
    pages = doc.page_count
    doc.close()
    if pages > max_pages:
        raise ToolError(f"This PDF has {pages} pages. AI tools handle up to {max_pages}; split it first.")
    if path.stat().st_size > MAX_PDF_BYTES:
        raise ToolError("This PDF is too large for the AI tools (over 22 MB). Compress or split it first.")
    return pages


def _pdf_block(path: Path, *, citations: bool = False, cache: bool = False) -> dict:
    block = {
        "type": "document",
        "source": {"type": "base64", "media_type": "application/pdf", "data": base64.standard_b64encode(path.read_bytes()).decode()},
        "title": path.name,
    }
    if citations:
        block["citations"] = {"enabled": True}
    if cache:
        block["cache_control"] = {"type": "ephemeral"}  # follow-up questions reuse the processed document
    return block


def _ask(messages: list, system: str, *, max_tokens: int = 16000, effort: str = "medium"):
    """One Claude request (streamed, so long outputs don't time out). Returns the final message."""
    import anthropic

    try:
        with _client().beta.messages.stream(
            model=MODEL,
            max_tokens=max_tokens,
            system=system,
            messages=messages,
            output_config={"effort": effort},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",  # if the model declines on policy grounds, the API retries on a fallback model
        ) as stream:
            message = stream.get_final_message()
    except anthropic.AuthenticationError as exc:
        raise ToolError("The AI service rejected this server's API key. Ask the site owner to check it.") from exc
    except anthropic.PermissionDeniedError as exc:
        raise ToolError("This server's API key isn't allowed to use the AI model.") from exc
    except anthropic.RateLimitError as exc:
        raise ToolError("The AI service is busy right now. Please try again in a minute.") from exc
    except anthropic.BadRequestError as exc:
        raise ToolError(f"The AI service couldn't process this document: {exc.message}") from exc
    except anthropic.APIStatusError as exc:
        raise ToolError("The AI service had a problem. Please try again later.") from exc
    except anthropic.APIConnectionError as exc:
        raise ToolError("Couldn't reach the AI service. Check the server's internet connection.") from exc
    if message.stop_reason == "refusal":
        raise ToolError("The AI declined to work with this document.")
    return message


def _text(message) -> str:
    return "".join(b.text for b in message.content if b.type == "text").strip()


# --------------------------------------------------------------------------- summarize

SUMMARY_STYLES = {
    "brief": "Write a short summary: one paragraph of 3-5 sentences, then the 3 most important points as bullets.",
    "detailed": "Write a thorough summary organized with Markdown headings that follow the document's own structure. "
                "Keep numbers, names, dates and conclusions exact.",
    "bullets": "Summarize as a bulleted list of the key points, most important first. One line per point.",
    "actions": "List what the reader needs to do or decide: action items, deadlines, amounts, obligations and risks, "
               "each with the page it comes from. Then add a two-sentence overview.",
}


@tool("ai_summarize", heavy=True)
def ai_summarize(files, opts, workdir: Path) -> Path:
    _require()
    pdf = files[0]
    _check_pdf(pdf)
    style = SUMMARY_STYLES.get(opts.get("style", "brief"), SUMMARY_STYLES["brief"])
    lang = LANGUAGES.get(opts.get("language", ""), "")
    lang_rule = f" Write the summary in {lang}." if lang else " Write the summary in the document's main language."
    system = ("You summarize documents for busy readers. Base every statement on the document; if something is unclear "
              "or missing, say so rather than guessing. Use Markdown." + lang_rule)
    msg = _ask([{"role": "user", "content": [_pdf_block(pdf), {"type": "text", "text": style}]}], system)
    summary = _text(msg)
    if not summary:
        raise ToolError("The AI returned an empty summary. Please try again.")
    md = f"# Summary of {pdf.name}\n\n{summary}\n"
    if opts.get("output", "md") == "pdf":
        return markdown_to_pdf(md, workdir / f"{stem(pdf)}_summary.pdf", title=f"Summary of {pdf.name}")
    out = workdir / f"{stem(pdf)}_summary.md"
    out.write_text(md, encoding="utf-8")
    return out


# --------------------------------------------------------------------------- chat (questions with page citations)


@tool("ai_chat", heavy=True)
def ai_chat(files, opts, workdir: Path) -> Path:
    """Answers a question about the PDF. `history` is a JSON list of earlier {question, answer} pairs.
    Returns JSON: {"answer": str, "citations": [{"n", "page", "text"}]}."""
    _require()
    pdf = files[0]
    _check_pdf(pdf)
    question = (opts.get("question") or "").strip()
    if not question:
        raise ToolError("Type a question about the document.")
    if len(question) > 4000:
        raise ToolError("That question is too long.")
    try:
        history = json.loads(opts.get("history") or "[]")[-10:]  # keep the last 10 turns
    except json.JSONDecodeError as exc:
        raise ToolError("The conversation history couldn't be read.") from exc

    turns = [(str(h.get("question", ""))[:4000], str(h.get("answer", ""))[:8000]) for h in history
             if isinstance(h, dict) and h.get("question") and h.get("answer")]
    first_q = turns[0][0] if turns else question
    messages: list = [{"role": "user", "content": [_pdf_block(pdf, citations=True, cache=True), {"type": "text", "text": first_q}]}]
    if turns:
        messages.append({"role": "assistant", "content": turns[0][1]})
        for q, a in turns[1:]:
            messages += [{"role": "user", "content": q}, {"role": "assistant", "content": a}]
        messages.append({"role": "user", "content": question})

    system = ("You answer questions about the attached document. Answer from the document and cite it. If the "
              "document doesn't contain the answer, say that plainly instead of guessing. Be concise; use Markdown "
              "for lists or tables when it helps. Answer in the language of the question.")
    msg = _ask(messages, system, max_tokens=8000)

    answer, citations, seen = "", [], {}
    for block in msg.content:
        if block.type != "text":
            continue
        answer += block.text
        marks = []
        for c in getattr(block, "citations", None) or []:
            page = getattr(c, "start_page_number", None)
            text = (getattr(c, "cited_text", "") or "").strip()
            key = (page, text[:80])
            if key not in seen:
                seen[key] = len(citations) + 1
                citations.append({"n": seen[key], "page": page, "text": text[:400]})
            if seen[key] not in marks:
                marks.append(seen[key])
        if marks:
            answer += "".join(f" [{n}]" for n in marks)
    out = workdir / "answer.json"
    out.write_text(json.dumps({"answer": answer.strip(), "citations": citations}, ensure_ascii=False), encoding="utf-8")
    return out


# --------------------------------------------------------------------------- translate


def _page_markdown(pdf: Path) -> list[str]:
    doc = open_pdf(pdf)
    try:
        import pymupdf4llm

        chunks = pymupdf4llm.to_markdown(doc, page_chunks=True, show_progress=False)
        pages = [c.get("text", "") if isinstance(c, dict) else str(c) for c in chunks]
    except Exception:  # noqa: BLE001 - plain text is a fine fallback
        pages = [p.get_text() for p in doc]
    doc.close()
    return pages


@tool("ai_translate", heavy=True)
def ai_translate(files, opts, workdir: Path) -> Path:
    _require()
    pdf = files[0]
    _check_pdf(pdf, TRANSLATE_MAX_PAGES)
    lang = LANGUAGES.get(opts.get("language", "en"))
    if not lang:
        raise ToolError("Choose a language to translate into.")
    pages = _page_markdown(pdf)
    if not "".join(pages).strip():
        raise ToolError("No text was found. This looks like a scanned PDF. Run the OCR tool first, then translate.")

    # Translate in chunks of whole pages so long documents never exceed the output limit.
    chunks, cur = [], ""
    for text in pages:
        if cur and len(cur) + len(text) > 12000:
            chunks.append(cur)
            cur = ""
        cur += text.strip() + "\n\n"
    if cur.strip():
        chunks.append(cur)

    system = (f"You are a professional translator. Translate the user's Markdown into {lang}. Keep the meaning, tone, "
              "numbers, names and the Markdown structure (headings, lists, tables, emphasis) exactly. Don't add notes, "
              "explanations or anything that isn't a translation. Reply with the translated Markdown only.")
    translated = []
    for chunk in chunks:
        msg = _ask([{"role": "user", "content": chunk}], system, max_tokens=32000, effort="low")
        translated.append(_text(msg))
    md = "\n\n".join(translated)
    if opts.get("output", "pdf") == "md":
        out = workdir / f"{stem(pdf)}_{opts.get('language', 'xx')}.md"
        out.write_text(md, encoding="utf-8")
        return out
    title = f"{pdf.stem} ({lang})"
    return markdown_to_pdf(md, workdir / f"{stem(pdf)}_{opts.get('language', 'xx')}.pdf", title=title,
                           page_numbers=to_bool(opts.get("page_numbers", "true")))
