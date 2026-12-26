"""Tiny SQLite data layer for accounts, sessions, password resets and daily usage.

SQLite in WAL mode handles a single server comfortably (thousands of users). The database file lives at
DATABASE_PATH (default backend/data/docsmith.db; /data/docsmith.db in Docker — mount it as a volume).
"""
from __future__ import annotations

import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path

DB_PATH = Path(os.environ.get("DATABASE_PATH", Path(__file__).resolve().parents[1] / "data" / "docsmith.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at REAL NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free',              -- 'free' | 'pro'
    stripe_customer_id TEXT UNIQUE,
    stripe_subscription_id TEXT,
    subscription_status TEXT,                        -- Stripe status: active, trialing, past_due, canceled…
    current_period_end REAL,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS usage (
    subject TEXT NOT NULL,                           -- 'u:<user id>' or 'ip:<address>'
    day TEXT NOT NULL,                               -- UTC date, YYYY-MM-DD
    tasks INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (subject, day)
);
CREATE TABLE IF NOT EXISTS stripe_events (
    id TEXT PRIMARY KEY,                             -- processed webhook event ids (idempotency)
    received_at REAL NOT NULL
);
"""

_init_lock = threading.Lock()
_initialized: set[str] = set()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=15, isolation_level=None)  # autocommit; explicit BEGIN when needed
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 15000")
    key = str(DB_PATH)
    if key not in _initialized:
        with _init_lock:
            if key not in _initialized:
                conn.execute("PRAGMA journal_mode = WAL")
                conn.executescript(SCHEMA)
                _initialized.add(key)
    return conn


@contextmanager
def db():
    conn = _connect()
    try:
        yield conn
    finally:
        conn.close()


def today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())


def cleanup() -> None:
    """Drop expired sessions/resets and old usage rows (called opportunistically)."""
    now = time.time()
    cutoff = time.strftime("%Y-%m-%d", time.gmtime(now - 8 * 86400))
    with db() as c:
        c.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
        c.execute("DELETE FROM password_resets WHERE expires_at < ?", (now,))
        c.execute("DELETE FROM usage WHERE day < ?", (cutoff,))
