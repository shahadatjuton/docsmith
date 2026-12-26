# Docsmith — all-in-one PDF tools (web, desktop, mobile)

## Download

| | |
|---|---|
| **Windows 10 / 11** | [**Download Docsmith for Windows**](https://github.com/shahadatjuton/docsmith/releases/latest) → `Docsmith-Setup-x.y.z.exe` |
| **macOS** (Apple silicon) | [Download the .dmg](https://github.com/shahadatjuton/docsmith/releases/latest) |
| **Linux** | [AppImage or .deb](https://github.com/shahadatjuton/docsmith/releases/latest) |

**Installing on Windows**
1. Download `Docsmith-Setup-x.y.z.exe` from the link above and open it.
2. If Windows shows *“Windows protected your PC”*, click **More info → Run anyway**
   (this appears because the installer isn't code-signed yet).
3. Click through the setup wizard. No administrator rights are needed.
4. Start Docsmith from the Start menu or the desktop shortcut.

After installing you can:
- double-click any PDF, or right-click it → **Open with → Docsmith**;
- right-click PDFs or images → **Show more options → Docsmith** to merge, compress or convert them directly;
- right-click the taskbar icon for quick access to popular tools and recent files.

Docsmith updates itself automatically. To uninstall, go to **Settings → Apps → Installed apps → Docsmith → Uninstall**.


One codebase, three apps:

| Version | What it is | Server tools run… |
|---|---|---|
| **Web app** | Host it for your users (Docker) | on your server |
| **Desktop app** (Windows, macOS, Linux) | Electron app with the PDF engine bundled inside — works offline | on the user's own computer |
| **Mobile app** (Android, iOS) | Capacitor app around the same UI | on your server (address set at build time or in Settings) |

Reading, editing, signing and organizing always run on the device itself in every version.

| Category | Tools |
|---|---|
| **View & edit** (in the browser, nothing uploaded) | Read PDF (search, zoom, thumbnails, print), Edit PDF (text, images, white-out, highlight, rectangles, ellipses, freehand), Sign PDF (draw / type / upload, saved on the device), Organize pages (drag to reorder, rotate, delete, duplicate, blank pages, combine several PDFs) |
| **AI assistant** (optional) | Chat with PDF (answers cite the pages they come from), Summarize (brief, detailed, bullets, action items; in 18 languages), Translate PDF (keeps headings, lists and tables). Powered by Claude, needs `ANTHROPIC_API_KEY` |
| **Organize** | Merge (PDFs, images and Word/Excel/PowerPoint files; sort by name, alternate pages for duplex scans, bookmarks, blank page between), Split (ranges / every N pages / every page / by file size / by chapter bookmarks), Remove pages, Extract pages, Rotate, Remove blank pages, Pages per sheet (N-up), Booklet printing, Compare two PDFs, Workflows (chain tools and run them on many files; saved recipes) |
| **Optimize** | Compress (3 levels or a target size in MB, optional grayscale, never returns a bigger file), Repair, Grayscale, Crop, Resize pages (A4, Letter, A3…), Clean up scans (straighten, whiten background) |
| **Convert from PDF** | Word (DOCX), Excel (XLSX or CSV, table detection), PowerPoint (PPTX), JPG/PNG/WebP, Extract images, Text, HTML, Markdown, PDF/A |
| **Convert to PDF** | Markdown to PDF, Scan to PDF (photos or phone camera: finds the page, flattens and cleans it), Word, Excel, PowerPoint, HTML (LibreOffice), Images to PDF (incl. HEIC/AVIF), eBooks (EPUB, MOBI, FB2, XPS, CBZ, SVG), OCR (searchable scanned PDFs, 12+ languages) |
| **Edit content** | Watermark (text or image, tiled), Page numbers, Header & footer, Redact (words, emails, phones, numbers), Flatten, Edit/remove metadata, Bookmarks (auto-detect headings, per page, or typed), Remove annotations |
| **Security** | Digital signatures with a certificate (.pfx/.p12, or a generated personal one), Verify signatures, Protect (AES-256 password + permissions), Unlock, Sanitize (remove JavaScript, attachments, metadata, links, comments) |
| **Image tools** | Convert images (JPG, PNG, WebP, AVIF, HEIC, GIF, BMP, TIFF, ICO, PDF), Compress images (keeps full resolution; by quality or to a target KB size; smart PNG), Resize / rotate / flip, Crop (aspect ratios, auto-trim, margins), Watermark, Image to text (OCR) — all in bulk |

Also: **Ctrl+K** (or `/`) opens a quick tool search anywhere, and the website can be **installed as an app** (offline reading, editing, signing and organizing).

## Architecture

```
frontend/   React + Vite + TypeScript — the shared UI for all three apps.
            pdf.js (viewer), pdf-lib (editor/sign/organize — runs on the device)
            src/lib/platform.ts adapts to web / desktop / mobile (server address, saving files)
backend/    FastAPI. PyMuPDF, pdf2docx, python-pptx, openpyxl, Pillow (+ pillow-heif for HEIC), pymupdf4llm (Markdown),
            OpenCV (scanning), pyHanko (digital signatures), Anthropic SDK (AI tools), markdown-it-py
            + LibreOffice (Office→PDF), Ghostscript (stronger compression, PDF/A), Tesseract (OCR)
            server.py + build_desktop.py freeze it into a standalone engine for the desktop app
desktop/    Electron shell: starts the bundled engine on a private local port, native Save dialog,
            "Open with Docsmith" file association, single instance, File › Open (Ctrl+O)
mobile/     Capacitor project (android/, ios/): saves results to Documents/Docsmith + share sheet
Dockerfile  Web app image: builds the frontend and serves it from the API on port 8000
.github/workflows/build.yml   CI that builds every version (see "Building all apps")
```

Every server tool is `POST /api/tools/<name>` with `multipart/form-data` (`files` + option fields) and returns the
result file. Each request is processed in its own temp folder that's deleted right after the response.
API docs: `/api/docs`. The server tools are in `backend/app/tools/`, and the UI catalogue is in `frontend/src/tools.ts`.

## Deploy (recommended: Docker)

```bash
docker compose up -d --build      # http://localhost:8080
```

The image includes LibreOffice, Ghostscript, Tesseract and fonts, so **every** tool works. Configure it in `docker-compose.yml`:

| Variable | Default | Meaning |
|---|---|---|
| `MAX_UPLOAD_MB` | 100 | Max total upload size per request |
| `MAX_JOBS` / `MAX_HEAVY_JOBS` | 8 / 2 | Concurrent jobs per worker (heavy = LibreOffice, OCR, compress, Word/Excel) |
| `RATE_LIMIT_PER_MIN` | 30 | Requests per IP per minute (0 disables) |
| `TRUST_PROXY` | false | Use `X-Forwarded-For` for client IP. Turn it on only behind your own reverse proxy |
| `WORKERS` | 2 | Uvicorn worker processes (≈ 1 per CPU core) |
| `PUBLIC_URL` | – | Your site address, used in `/sitemap.xml` and `/robots.txt` |
| `ADMIN_TOKEN` | – | Enables `GET /api/admin/stats` (per-tool usage and failures) with `Authorization: Bearer <token>` |
| `SENTRY_DSN` | – | Optional Sentry error monitoring (`pip install sentry-sdk`). Browser crashes are always logged via `/api/client-error` |
| `ANTHROPIC_API_KEY` | – | Turns on the AI tools (Chat with PDF, Summarize, Translate). Every AI request is billed to this key. Documents used with AI tools are sent to Anthropic, so say so in your privacy policy (the built-in one does). In the desktop app users add their own key in Settings (stored encrypted) |
| `AI_MODEL` / `AI_MAX_PAGES` / `AI_TRANSLATE_MAX_PAGES` | `claude-opus-5-5` / 300 / 60 | Model for the AI tools and page limits per request |
| `CORS_ORIGINS` | – | Comma-separated origins, only needed if the frontend is hosted on a different domain (then build it with `VITE_API_URL`) |

For production, put it behind a reverse proxy with HTTPS (Caddy, Nginx, Traefik or Cloudflare), and set the proxy's
body size limit (e.g. Nginx `client_max_body_size 110m;`) and a long read timeout (e.g. `proxy_read_timeout 300s;`) for big conversions.
Any VPS with 2+ GB RAM works (Hetzner, DigitalOcean, AWS Lightsail…). Render, Railway and Fly.io can also deploy the Dockerfile directly.

## Local development

```bash
# backend (Python 3.11+)
cd backend
python -m venv .venv && .venv/Scripts/activate      # Windows (Linux/macOS: source .venv/bin/activate)
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8765
python -m pytest tests -q                            # end-to-end tests for every tool

# frontend (Node 20+), in a second terminal
cd frontend
npm install
npm run dev                                          # http://localhost:5173 (proxies /api to :8765)
```

Without LibreOffice, Ghostscript or Tesseract installed locally, the tools that need them show
"Not enabled on this server". Everything else works. (Compress still works, using MuPDF only.)

## Desktop app (Windows / macOS / Linux)

```bash
# one-time: backend venv (see Local development) and frontend deps
cd desktop
npm install
npm start                 # development: uses backend/.venv Python and frontend/dist (run `npm run build` in frontend first)
npm run dist              # builds frontend + frozen engine (PyInstaller) + installer for the current OS
```

Output goes to `desktop/release/`: `Docsmith-Setup-x.y.z.exe` on Windows, a `.dmg` on macOS, and `.AppImage` + `.deb` on Linux.
Each OS builds its own installer, so build on that OS or use CI. The engine is frozen with no Python required.
Office→PDF, OCR and PDF/A light up automatically if the user has LibreOffice, Tesseract or Ghostscript installed.
**Sign your installers** (see `CSC_LINK` in the workflow). Unsigned Windows apps trigger SmartScreen warnings,
and PCs with Smart App Control turned on block them outright. Unsigned macOS apps need right-click › Open.

## Mobile apps (Android / iOS)

Offline on the phone (no server, nothing uploaded): read, fill forms, edit, sign, organize, merge, split, remove/extract
pages, rotate, crop, images to PDF, page numbers, header & footer, watermark, metadata, PDF to text and PDF to images.
Conversions (Word/Excel/PowerPoint), compression, OCR, protect/unlock and redact use your **hosted Docsmith server**.
Users can open PDFs from other apps ("Open with Docsmith" / "Share → Docsmith" on Android, "Open in Docsmith" on iOS).

```bash
cd mobile
npm install
DOCSMITH_SERVER=https://pdf.yourdomain.com npm run sync   # build the UI with your server as default, copy into android/ & ios/
npm run android      # opens Android Studio → Run, or Build › Generate Signed App Bundle for Google Play
npm run ios          # macOS only: opens Xcode → set your Team, Run / Archive for the App Store
npm run icons        # regenerate icons/splash from mobile/assets/
```

Requirements: Android Studio (JDK 21, Android SDK) for Android, and a Mac with Xcode plus an Apple Developer account
for iOS. Users can change the server in **Settings** (gear icon). The server already allows the apps' origins
(`https://localhost`, `capacitor://localhost`) through CORS. If you set `CORS_ORIGINS` yourself, keep those two in it.

## Building all apps (CI)

Push the repo to GitHub, and `.github/workflows/build.yml` will run the tests and then build:
the Docker image, the Windows/macOS/Linux installers, an Android APK, and an iOS simulator build (a compile check).
Download the results from the run's **Artifacts**. Set the repository variable `DOCSMITH_SERVER` to bake your server address
into the mobile apps, and the secrets `CSC_LINK` / `CSC_KEY_PASSWORD` to sign the desktop installers.

## Accounts, plans & payments (freemium)

| Plan | Who | Default limits (env vars) |
|---|---|---|
| Guest | not logged in (counted per IP) | `ANON_DAILY_TASKS=10`, `ANON_MAX_MB=25` |
| Free | free account | `FREE_DAILY_TASKS=30`, `FREE_MAX_MB=50` |
| Pro | paid subscription (Stripe) | `PRO_DAILY_TASKS=0` (unlimited), `PRO_MAX_MB` = `MAX_UPLOAD_MB` |

- Only **server** tasks count. Tools that run on the device (read, edit, sign, organize, and the offline tools in the mobile apps) are always free and unlimited.
- Accounts: email + password (scrypt-hashed), password reset by email, change password, delete account (also cancels the subscription).
  Data is stored in SQLite at `DATABASE_PATH` (`/data/docsmith.db` in Docker; the compose file keeps it in the `docsmith-data` volume — **back it up**).
- Password-reset emails need `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM`. Without SMTP, the reset link is only written to the server log.
- **The desktop app** has no plans or limits (`QUOTAS_ENABLED=false`), because it runs on the user's own computer.
- **The mobile apps** let users log in (Pro applies there too), but they never show prices or upgrade buttons. Apple and Google require
  their own in-app billing for digital subscriptions, so people subscribe on the website. Adding store in-app purchases is a separate project.

### Setting up Stripe

1. In the Stripe dashboard, create a product "Docsmith Pro" with a monthly price (and optionally a yearly one). Copy the `price_…` IDs.
2. Under Developers › Webhooks, add the endpoint `https://<your-domain>/api/billing/webhook` with the events
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`.
   Copy its signing secret (`whsec_…`).
3. Under Settings › Billing › Customer portal, enable it (it lets users cancel, switch plans and download invoices).
4. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY`, `PUBLIC_URL`, and the display
   labels `PRO_PRICE_MONTHLY_LABEL` / `PRO_PRICE_YEARLY_LABEL` (e.g. `$5`, `$48`). Restart the server.
5. Test with test-mode keys and the card `4242 4242 4242 4242`. The Pro badge appears on the account page a few seconds after paying.

Stripe isn't available to businesses registered in every country (for example Bangladesh). Check that it supports your country,
or register the business somewhere it is supported (e.g. via Stripe Atlas).

## Languages

Text you add (editor, watermark, page numbers, header & footer) supports Latin, Cyrillic, Greek, **Bengali, Hindi (Devanagari)
and Arabic**, using the bundled Noto fonts (`frontend/public/fonts`, `backend/app/fonts`, SIL Open Font License).
- **Server tools and the desktop app** write all scripts as real, searchable vector text, shaped by HarfBuzz.
- **Editor and offline mobile tools:** Bengali, Hindi and Arabic are drawn as sharp ~360 dpi images (shaped by the browser),
  with an invisible text layer underneath so the words stay searchable. Latin, Cyrillic and Greek are vector text.
- To add more scripts (e.g. Tamil, Thai, CJK), drop the Noto TTFs into both font folders and extend the ranges in
  `frontend/src/lib/unicodeText.ts` and the CSS in `backend/app/textrender.py`.

## Desktop auto-update

Push a tag such as `v1.1.0`. CI then builds the installers for all three OSes and publishes them to a GitHub Release.
Installed desktop apps check every 6 hours, download the update and ask to restart. macOS auto-update only works with a
signed and notarised app. Bump `desktop/package.json` → `version` locally if you build releases by hand.

## Things to know before going public

- **Licensing:** PyMuPDF (and pdf2docx, which depends on it) is **AGPL-3.0**. If you run this as a public service,
  the AGPL requires you to offer your source code to its users (e.g. a public GitHub link in the footer), or to buy a
  commercial license from Artifex. pdf.js, pdf-lib, React, FastAPI, LibreOffice, Ghostscript (AGPL too) and Tesseract are free to use.
- **Accounts and payments** are not built in. If you want to charge for the service, put auth and quotas in front of `/api/tools/*`.
- **Smart App Control (Windows 11)** blocks unsigned apps, and on such PCs it even blocks building the NSIS installer
  (electron-builder runs the unsigned setup stub). Build the installer in CI, or sign it.
- **PDF → Word/Excel** quality is good for digitally created PDFs. Scanned PDFs need OCR first.
- **Store releases:** Google Play needs a signed AAB (Android Studio › Generate Signed Bundle). The App Store needs a Mac,
  an Apple Developer account ($99/yr) and Xcode › Archive. The CI APK is a debug build, meant for testing and sideloading.
- No accounts, database or file storage: files only exist during the request. Add auth, quotas or payments in front of
  `/api/tools/*` if you need them.
# FileForge
