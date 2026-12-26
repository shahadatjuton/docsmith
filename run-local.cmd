@echo off
rem Starts Docsmith on this computer and opens it in your browser (http://127.0.0.1:8765).
rem Uses the project's own Python environment, so it also works where Windows blocks unsigned apps.
rem Files never leave this computer (except when you use the optional AI tools).
setlocal
set "ROOT=%~dp0"
set "PY=%ROOT%backend\.venv\Scripts\pythonw.exe"
if not exist "%PY%" (
  echo Python environment not found. Run:  cd backend ^&^& python -m venv .venv ^&^& .venv\Scripts\pip install -r requirements.txt
  pause
  exit /b 1
)

rem Personal use: no guest limits.
set "QUOTAS_ENABLED=false"
set "RATE_LIMIT_PER_MIN=100000"
set "ANON_DAILY_TASKS=100000"
set "MAX_UPLOAD_MB=1000"
set "STATIC_DIR=%ROOT%frontend\dist"

rem Start the engine only if it isn't running yet.
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8765/api/health) | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  pushd "%ROOT%backend"
  start "" "%PY%" server.py --host 127.0.0.1 --port 8765
  popd
  powershell -NoProfile -Command "for ($i=0; $i -lt 60; $i++) { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8765/api/health) | Out-Null; exit 0 } catch { Start-Sleep -Milliseconds 500 } }; exit 1"
)
start "" http://127.0.0.1:8765/
