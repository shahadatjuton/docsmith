"""Standalone entry point, used by the desktop app (and handy for running without the uvicorn CLI).

    python server.py --port 8765 [--host 127.0.0.1] [--static ../frontend/dist] [--parent-pid PID]
"""
from __future__ import annotations

import argparse
import os
import sys
import threading


def _exit_with_parent(pid: int) -> None:
    """Never outlive the desktop app, even if it crashes."""
    if sys.platform == "win32":
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if handle:
            kernel32.WaitForSingleObject(handle, 0xFFFFFFFF)  # INFINITE
    else:
        import time

        while True:
            try:
                os.kill(pid, 0)  # signal 0 = existence check only (POSIX)
            except OSError:
                break
            time.sleep(2)
    os._exit(0)


def main() -> None:
    p = argparse.ArgumentParser(description="Docsmith API server")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--static", help="Folder with the built frontend")
    p.add_argument("--parent-pid", type=int,
                   help="Exit when this process ends (the desktop app passes its own PID)")
    args = p.parse_args()

    if args.static:
        os.environ["STATIC_DIR"] = args.static
    if args.parent_pid:
        threading.Thread(target=_exit_with_parent, args=(args.parent_pid,), daemon=True).start()

    import uvicorn
    from app.main import app  # imported after STATIC_DIR is set

    uvicorn.run(app, host=args.host, port=args.port, log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
