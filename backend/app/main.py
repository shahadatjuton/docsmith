"""PDF toolkit API server."""
from __future__ import annotations

import logging
import os
import re
import shutil
import tempfile
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from . import accounts, billing
from .accounts import QuotaError, check_quota, record_task
from .tools import REGISTRY
from .tools.ai import ai_enabled
from .utils import ToolError, which

log = logging.getLogger("pdftools")
logging.basicConfig(level=logging.INFO)

MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "100"))
MAX_HEAVY_JOBS = int(os.environ.get("MAX_HEAVY_JOBS", "2"))
MAX_JOBS = int(os.environ.get("MAX_JOBS", "8"))
RATE_LIMIT_PER_MIN = int(os.environ.get("RATE_LIMIT_PER_MIN", "30"))
# The mobile apps load the UI from these origins and call this server cross-origin.
APP_ORIGINS = "https://localhost,http://localhost,capacitor://localhost,ionic://localhost"
CORS_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", APP_ORIGINS).split(",") if o.strip()]
STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parents[2] / "frontend" / "dist"))
TRUST_PROXY = os.environ.get("TRUST_PROXY", "false").lower() == "true"
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "")      # enables GET /api/admin/stats
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")  # e.g. https://pdf.example.com (for sitemap.xml)

# Optional error monitoring: set SENTRY_DSN and `pip install sentry-sdk`.
if os.environ.get("SENTRY_DSN"):
    try:
        import sentry_sdk

        sentry_sdk.init(dsn=os.environ["SENTRY_DSN"], traces_sample_rate=0.0, send_default_pii=False)
    except ImportError:
        logging.getLogger("pdftools").warning("SENTRY_DSN is set but sentry-sdk is not installed")

STARTED = time.time()
usage: dict[str, dict[str, int]] = defaultdict(lambda: {"ok": 0, "failed": 0})

heavy_slots = threading.BoundedSemaphore(MAX_HEAVY_JOBS)
job_slots = threading.BoundedSemaphore(MAX_JOBS)

app = FastAPI(title="PDF Toolkit API", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(accounts.router)
app.include_router(billing.router)
if CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ORIGINS,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "X-Original-Size", "X-Docsmith-Warning"],
    )


# ----------------------------------------------------------------------------- rate limiting
_hits: dict[str, deque] = defaultdict(deque)
_hits_lock = threading.Lock()


def client_ip(request: Request) -> str:
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(ip: str) -> None:
    if RATE_LIMIT_PER_MIN <= 0:
        return
    now = time.monotonic()
    with _hits_lock:
        q = _hits[ip]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= RATE_LIMIT_PER_MIN:
            raise HTTPException(429, "Too many requests. Please wait a minute and try again.")
        q.append(now)
        if len(_hits) > 10000:  # don't let the table grow forever
            for k in [k for k, v in _hits.items() if not v]:
                del _hits[k]


# ----------------------------------------------------------------------------- endpoints
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/capabilities")
def capabilities():
    soffice = which("soffice", "libreoffice") or (
        Path(os.environ.get("PROGRAMFILES", "C:/Program Files")) / "LibreOffice/program/soffice.exe"
    ).exists()
    return {
        "tools": sorted(REGISTRY),
        "office": bool(soffice),
        "ghostscript": bool(which("gs", "gswin64c", "gswin32c")),
        "ocr": bool(which("tesseract")),
        "ai": ai_enabled(),
        "max_upload_mb": MAX_UPLOAD_MB,
        "accounts": accounts.QUOTAS_ENABLED,
        "plans": accounts.PLANS if accounts.QUOTAS_ENABLED else None,
        "billing": billing.billing_info(),
    }


def _safe_name(name: str) -> str:
    name = Path(name or "file").name
    name = re.sub(r"[^\w\-. ()]+", "_", name).strip(" .") or "file"
    return name[-120:]


@app.post("/api/tools/{name}")
async def run_tool(name: str, request: Request):
    tool = REGISTRY.get(name)
    if not tool:
        raise HTTPException(404, f"Unknown tool '{name}'.")
    check_rate_limit(client_ip(request))

    length = request.headers.get("content-length")
    try:
        subject, plan_mb = check_quota(request, int(length) if length and length.isdigit() else None)
    except QuotaError as q:
        return JSONResponse({"detail": q.message, "code": q.code}, status_code=q.status)
    limit_mb = min(MAX_UPLOAD_MB, plan_mb)
    limit = limit_mb * 1024 * 1024
    if length and length.isdigit() and int(length) > limit + 1024 * 1024:
        raise HTTPException(413, f"Upload too large. The limit is {limit_mb} MB.")

    workdir = Path(tempfile.mkdtemp(prefix="pdftool_"))
    cleanup = BackgroundTask(shutil.rmtree, workdir, ignore_errors=True)
    try:
        form = await request.form(max_files=tool.max_files + 1, max_fields=100)
        uploads = [v for v in form.getlist("files") if isinstance(v, UploadFile)]
        # "__" keys are reserved for tools to pass info back (e.g. warnings); never accept them from users.
        opts = {k: v for k, v in form.items() if isinstance(v, str) and not k.startswith("__")}

        if len(uploads) < tool.min_files:
            raise ToolError(f"Please upload at least {tool.min_files} file(s).")
        if len(uploads) > tool.max_files:
            raise ToolError(f"You can upload at most {tool.max_files} file(s) for this tool.")

        indir = workdir / "in"
        indir.mkdir()
        paths: list[Path] = []
        total = 0
        for i, up in enumerate(uploads):
            fname = _safe_name(up.filename or f"file{i}")
            ext = Path(fname).suffix.lower()
            if ext not in tool.accept:
                raise ToolError(f"'{fname}' has an unsupported file type for this tool.")
            dest = indir / f"{i:03d}_{fname}"
            with dest.open("wb") as fh:
                while chunk := await up.read(1024 * 1024):
                    total += len(chunk)
                    if total > limit:
                        raise HTTPException(413, f"Upload too large. The limit is {limit_mb} MB.")
                    fh.write(chunk)
            # strip our ordering prefix from the visible name
            final = indir / f"{i:03d}" / fname
            final.parent.mkdir()
            dest.rename(final)
            paths.append(final)
        await form.close()

        outdir = workdir / "out"
        outdir.mkdir()

        def work() -> Path:
            if not job_slots.acquire(timeout=120):
                raise ToolError("The server is busy. Please try again in a moment.")
            try:
                if tool.heavy:
                    if not heavy_slots.acquire(timeout=300):
                        raise ToolError("The server is busy. Please try again in a moment.")
                    try:
                        return tool.fn(paths, opts, outdir)
                    finally:
                        heavy_slots.release()
                return tool.fn(paths, opts, outdir)
            finally:
                job_slots.release()

        started = time.monotonic()
        try:
            result = await run_in_threadpool(work)
        except Exception:
            usage[name]["failed"] += 1
            raise
        usage[name]["ok"] += 1
        record_task(subject)
        log.info("tool=%s files=%d in=%dKB out=%dKB %.1fs", name, len(paths), total // 1024,
                 result.stat().st_size // 1024, time.monotonic() - started)
        filename = result.name
        return FileResponse(
            result,
            filename=filename,
            background=cleanup,
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
                "X-Original-Size": str(total),
                "Access-Control-Expose-Headers": "Content-Disposition, X-Original-Size, X-Docsmith-Warning",
                "Cache-Control": "no-store",
                **({"X-Docsmith-Warning": quote(opts["__warning"])} if opts.get("__warning") else {}),
            },
        )
    except ToolError as exc:
        shutil.rmtree(workdir, ignore_errors=True)
        return JSONResponse({"detail": str(exc)}, status_code=400)
    except HTTPException:
        shutil.rmtree(workdir, ignore_errors=True)
        raise
    except Exception:  # noqa: BLE001
        shutil.rmtree(workdir, ignore_errors=True)
        log.exception("tool %s failed", name)
        return JSONResponse(
            {"detail": "Something went wrong while processing your file. It may be damaged or unsupported."},
            status_code=500,
        )


# ----------------------------------------------------------------------------- monitoring
@app.post("/api/client-error")
async def client_error(request: Request):
    """The web/desktop/mobile UI reports crashes here so they show up in the server logs."""
    check_rate_limit(client_ip(request))
    body = (await request.body())[:4000].decode("utf-8", "replace")
    log.warning("client error: %s", " | ".join(body.splitlines()))
    return {"ok": True}


@app.get("/api/admin/stats")
def admin_stats(request: Request):
    if not ADMIN_TOKEN or request.headers.get("authorization") != f"Bearer {ADMIN_TOKEN}":
        raise HTTPException(404)
    return {"uptime_hours": round((time.time() - STARTED) / 3600, 2), "tools": usage}


# ----------------------------------------------------------------------------- SEO
@app.get("/robots.txt", include_in_schema=False)
def robots(request: Request):
    base = PUBLIC_URL or str(request.base_url).rstrip("/")
    lines = ["User-agent: *", "Disallow: /api/", f"Sitemap: {base}/sitemap.xml"]
    return PlainTextResponse("\n".join(lines) + "\n")


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap(request: Request):
    base = PUBLIC_URL or str(request.base_url).rstrip("/")
    routes_file = STATIC_DIR / "routes.txt"  # written by the frontend build
    routes = routes_file.read_text().split() if routes_file.exists() else ["/"]
    urls = "".join(f"<url><loc>{base}{r}</loc></url>" for r in routes)
    return Response(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>',
                    media_type="application/xml")


# ----------------------------------------------------------------------------- frontend (SPA)
if STATIC_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        candidate = (STATIC_DIR / path).resolve()
        if path and candidate.is_file() and STATIC_DIR.resolve() in candidate.parents:
            if candidate.name == "sw.js":  # the browser must always see the latest service worker
                return FileResponse(candidate, media_type="text/javascript", headers={"Cache-Control": "no-cache"})
            if candidate.suffix == ".webmanifest":
                return FileResponse(candidate, media_type="application/manifest+json")
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})
