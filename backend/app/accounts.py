"""Accounts, sessions, plans and daily quotas.

Plans (all limits configurable with environment variables):
  anonymous  – not logged in:   ANON_DAILY_TASKS (10/day),  ANON_MAX_MB (25 MB per task)
  free       – free account:    FREE_DAILY_TASKS (30/day),  FREE_MAX_MB (50 MB per task)
  pro        – paid (Stripe):   PRO_DAILY_TASKS (0 = unlimited), PRO_MAX_MB (= MAX_UPLOAD_MB)
Only server-side work is metered; tools that run in the browser/app are always free.
Set QUOTAS_ENABLED=false to switch metering off (the desktop app does this).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import re
import secrets
import smtplib
import threading
import time
from collections import defaultdict, deque
from email.message import EmailMessage

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .db import cleanup, db, today

log = logging.getLogger("pdftools.accounts")

QUOTAS_ENABLED = os.environ.get("QUOTAS_ENABLED", "true").lower() != "false"
MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "100"))
SESSION_DAYS = int(os.environ.get("SESSION_DAYS", "30"))
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")
TRUST_PROXY = os.environ.get("TRUST_PROXY", "false").lower() == "true"


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


PLANS = {
    "anonymous": {"daily_tasks": _env_int("ANON_DAILY_TASKS", 10), "max_mb": min(_env_int("ANON_MAX_MB", 25), MAX_UPLOAD_MB)},
    "free": {"daily_tasks": _env_int("FREE_DAILY_TASKS", 30), "max_mb": min(_env_int("FREE_MAX_MB", 50), MAX_UPLOAD_MB)},
    "pro": {"daily_tasks": _env_int("PRO_DAILY_TASKS", 0), "max_mb": min(_env_int("PRO_MAX_MB", MAX_UPLOAD_MB), MAX_UPLOAD_MB)},
}
PRO_STATUSES = {"active", "trialing", "past_due"}  # past_due keeps Pro during Stripe's retry period

router = APIRouter(prefix="/api/auth", tags=["auth"])


# ----------------------------------------------------------------------------- helpers
def client_ip(request: Request) -> str:
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return "scrypt$16384$8$1$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()


def verify_password(password: str, stored: str) -> bool:
    try:
        _, n, r, p, salt_b64, hash_b64 = stored.split("$")
        digest = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt_b64), n=int(n), r=int(r), p=int(p), dklen=32)
        return hmac.compare_digest(digest, base64.b64decode(hash_b64))
    except Exception:  # noqa: BLE001
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


_attempts: dict[str, deque] = defaultdict(deque)
_attempts_lock = threading.Lock()


def throttle(request: Request, bucket: str, limit: int = 10, window: int = 600) -> None:
    """Slow down password guessing and signup/reset spam per IP."""
    key = f"{bucket}:{client_ip(request)}"
    now = time.monotonic()
    with _attempts_lock:
        q = _attempts[key]
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= limit:
            raise HTTPException(429, "Too many attempts. Please wait a few minutes and try again.")
        q.append(now)


EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$")


def _clean_email(email: str) -> str:
    email = (email or "").strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(400, "Please enter a valid email address.")
    return email


def _check_password(password: str) -> None:
    if len(password or "") < 8:
        raise HTTPException(400, "Your password must be at least 8 characters long.")
    if len(password) > 200:
        raise HTTPException(400, "That password is too long.")


def send_email(to: str, subject: str, body: str) -> bool:
    """Send via SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASSWORD/SMTP_FROM. Without SMTP the message is only logged."""
    host = os.environ.get("SMTP_HOST")
    if not host:
        log.warning("SMTP not configured — email to %s not sent. Subject: %s\n%s", to, subject, body)
        return False
    msg = EmailMessage()
    msg["From"] = os.environ.get("SMTP_FROM", os.environ.get("SMTP_USER", "no-reply@localhost"))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    port = int(os.environ.get("SMTP_PORT", "587"))
    try:
        if port == 465:
            server = smtplib.SMTP_SSL(host, port, timeout=20)
        else:
            server = smtplib.SMTP(host, port, timeout=20)
            server.starttls()
        with server:
            if os.environ.get("SMTP_USER"):
                server.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASSWORD", ""))
            server.send_message(msg)
        return True
    except Exception:  # noqa: BLE001
        log.exception("sending email to %s failed", to)
        return False


# ----------------------------------------------------------------------------- sessions & plans
def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = time.time()
    with db() as c:
        c.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
                  (_token_hash(token), user_id, now, now + SESSION_DAYS * 86400))
    return token


def _bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    return auth[7:].strip() if auth.lower().startswith("bearer ") else None


def current_user(request: Request) -> dict | None:
    token = _bearer(request)
    if not token:
        return None
    with db() as c:
        row = c.execute(
            "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
            (_token_hash(token), time.time()),
        ).fetchone()
    return dict(row) if row else None


def require_user(request: Request) -> dict:
    user = current_user(request)
    if not user:
        raise HTTPException(401, "Please log in.")
    return user


def plan_of(user: dict | None) -> str:
    if not user:
        return "anonymous"
    return "pro" if user.get("plan") == "pro" else "free"


def _subject(request: Request, user: dict | None) -> str:
    return f"u:{user['id']}" if user else f"ip:{client_ip(request)}"


def usage_today(subject: str) -> int:
    with db() as c:
        row = c.execute("SELECT tasks FROM usage WHERE subject = ? AND day = ?", (subject, today())).fetchone()
    return row["tasks"] if row else 0


class QuotaError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def check_quota(request: Request, size_bytes: int | None) -> tuple[str, int]:
    """Raise QuotaError if this request is over the caller's plan limits.
    Returns (usage subject, max upload size in MB for this caller)."""
    user = current_user(request)
    subject = _subject(request, user)
    if not QUOTAS_ENABLED:
        return subject, MAX_UPLOAD_MB
    plan = plan_of(user)
    limits = PLANS[plan]
    if size_bytes is not None and size_bytes > limits["max_mb"] * 1024 * 1024 + 1024 * 1024:
        hint = {"anonymous": " Log in for free to process files up to %d MB." % PLANS["free"]["max_mb"],
                "free": " Upgrade to Pro for files up to %d MB." % PLANS["pro"]["max_mb"]}.get(plan, "")
        raise QuotaError(413, "file_too_large", f"This file is larger than your plan's {limits['max_mb']} MB limit.{hint}")
    if limits["daily_tasks"] and usage_today(subject) >= limits["daily_tasks"]:
        hint = {"anonymous": " Create a free account to get %d per day, or go Pro for unlimited." % PLANS["free"]["daily_tasks"],
                "free": " Upgrade to Pro for unlimited tasks."}.get(plan, "")
        raise QuotaError(402, "daily_limit", f"You've used all {limits['daily_tasks']} free tasks for today.{hint}")
    return subject, limits["max_mb"]


def record_task(subject: str) -> None:
    if not QUOTAS_ENABLED:
        return
    with db() as c:
        c.execute("INSERT INTO usage (subject, day, tasks) VALUES (?, ?, 1) "
                  "ON CONFLICT(subject, day) DO UPDATE SET tasks = tasks + 1", (subject, today()))


def public_user(user: dict) -> dict:
    plan = plan_of(user)
    used = usage_today(f"u:{user['id']}")
    return {
        "email": user["email"],
        "plan": plan,
        "created_at": user["created_at"],
        "subscription": {
            "status": user.get("subscription_status"),
            "current_period_end": user.get("current_period_end"),
            "cancel_at_period_end": bool(user.get("cancel_at_period_end")),
        } if user.get("stripe_customer_id") else None,
        "usage": {"today": used, **PLANS[plan]},
        "quotas_enabled": QUOTAS_ENABLED,
    }


# ----------------------------------------------------------------------------- endpoints
class Credentials(BaseModel):
    email: str
    password: str


class EmailBody(BaseModel):
    email: str


class ResetBody(BaseModel):
    token: str
    password: str


class ChangePassword(BaseModel):
    current_password: str
    new_password: str


class DeleteBody(BaseModel):
    password: str


@router.post("/register")
def register(body: Credentials, request: Request):
    throttle(request, "register", limit=5, window=3600)
    email = _clean_email(body.email)
    _check_password(body.password)
    with db() as c:
        if c.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            raise HTTPException(409, "An account with this email already exists. Try logging in.")
        cur = c.execute("INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)",
                        (email, hash_password(body.password), time.time()))
        user_id = cur.lastrowid
    cleanup()
    token = create_session(user_id)
    with db() as c:
        user = dict(c.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
    return {"token": token, "user": public_user(user)}


@router.post("/login")
def login(body: Credentials, request: Request):
    throttle(request, "login", limit=10, window=600)
    email = (body.email or "").strip().lower()
    with db() as c:
        row = c.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if not row or not verify_password(body.password or "", row["password_hash"]):
        raise HTTPException(401, "Wrong email or password.")
    user = dict(row)
    return {"token": create_session(user["id"]), "user": public_user(user)}


@router.post("/logout")
def logout(request: Request):
    token = _bearer(request)
    if token:
        with db() as c:
            c.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))
    return {"ok": True}


@router.get("/me")
def me(request: Request):
    return public_user(require_user(request))


@router.get("/limits")
def limits(request: Request):
    """Plan limits and today's usage for the current visitor (logged in or not)."""
    user = current_user(request)
    plan = plan_of(user)
    return {"plan": plan, "quotas_enabled": QUOTAS_ENABLED, "today": usage_today(_subject(request, user)),
            "plans": PLANS}


@router.post("/forgot")
def forgot(body: EmailBody, request: Request):
    throttle(request, "forgot", limit=5, window=3600)
    email = (body.email or "").strip().lower()
    with db() as c:
        row = c.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if row:
            token = secrets.token_urlsafe(32)
            c.execute("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                      (_token_hash(token), row["id"], time.time() + 3600))
            base = PUBLIC_URL or str(request.base_url).rstrip("/")
            send_email(email, "Reset your Docsmith password",
                       f"Someone (hopefully you) asked to reset your Docsmith password.\n\n"
                       f"Open this link within 1 hour to choose a new password:\n{base}/reset-password?token={token}\n\n"
                       f"If you didn't ask for this, you can ignore this email.")
    # Same answer whether or not the account exists (don't reveal registered emails).
    return {"ok": True}


@router.post("/reset")
def reset(body: ResetBody, request: Request):
    throttle(request, "reset", limit=10, window=600)
    _check_password(body.password)
    with db() as c:
        row = c.execute("SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?",
                        (_token_hash(body.token or ""), time.time())).fetchone()
        if not row:
            raise HTTPException(400, "This reset link is invalid or has expired. Please request a new one.")
        c.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(body.password), row["user_id"]))
        c.execute("DELETE FROM password_resets WHERE user_id = ?", (row["user_id"],))
        c.execute("DELETE FROM sessions WHERE user_id = ?", (row["user_id"],))  # log out everywhere
    return {"token": create_session(row["user_id"])}


@router.post("/change-password")
def change_password(body: ChangePassword, request: Request):
    user = require_user(request)
    throttle(request, "change-password", limit=10, window=600)
    if not verify_password(body.current_password, user["password_hash"]):
        raise HTTPException(400, "Your current password is wrong.")
    _check_password(body.new_password)
    current = _token_hash(_bearer(request) or "")
    with db() as c:
        c.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(body.new_password), user["id"]))
        c.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", (user["id"], current))
    return {"ok": True}


@router.post("/delete-account")
def delete_account(body: DeleteBody, request: Request):
    user = require_user(request)
    if not verify_password(body.password, user["password_hash"]):
        raise HTTPException(400, "Wrong password.")
    if user.get("stripe_subscription_id") and user.get("subscription_status") in PRO_STATUSES:
        from .billing import cancel_subscription_now

        cancel_subscription_now(user["stripe_subscription_id"])
    with db() as c:
        c.execute("DELETE FROM users WHERE id = ?", (user["id"],))
        c.execute("DELETE FROM usage WHERE subject = ?", (f"u:{user['id']}",))
    return {"ok": True}
