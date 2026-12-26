"""Accounts, quotas and Stripe billing."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
import uuid

import pymupdf
import pytest
from fastapi.testclient import TestClient

import app.accounts as accounts
import app.billing as billing
from app.db import db
from app.main import app

client = TestClient(app)


def small_pdf() -> bytes:
    d = pymupdf.open()
    d.new_page().insert_text((72, 72), "hi")
    return d.tobytes()


def signup(email: str | None = None, password: str = "correct horse 1") -> tuple[str, str]:
    email = email or f"user-{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/auth/register", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return email, r.json()["token"]


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def no_throttle(monkeypatch):
    monkeypatch.setattr(accounts, "throttle", lambda *a, **k: None)
    monkeypatch.setattr(billing, "throttle", lambda *a, **k: None)


# ----------------------------------------------------------------------------- accounts
def test_register_login_me_logout():
    email, token = signup()
    me = client.get("/api/auth/me", headers=auth(token)).json()
    assert me["email"] == email and me["plan"] == "free" and me["usage"]["today"] == 0

    assert client.post("/api/auth/register", json={"email": email.upper(), "password": "another pass"}).status_code == 409
    assert client.post("/api/auth/login", json={"email": email, "password": "wrong password"}).status_code == 401
    token2 = client.post("/api/auth/login", json={"email": email.upper(), "password": "correct horse 1"}).json()["token"]

    client.post("/api/auth/logout", headers=auth(token2))
    assert client.get("/api/auth/me", headers=auth(token2)).status_code == 401
    assert client.get("/api/auth/me", headers=auth(token)).status_code == 200  # other session unaffected


def test_validation():
    assert client.post("/api/auth/register", json={"email": "not-an-email", "password": "longenough"}).status_code == 400
    assert client.post("/api/auth/register", json={"email": "a@b.co", "password": "short"}).status_code == 400
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=auth("garbage")).status_code == 401


def test_passwords_are_hashed():
    email, _ = signup(password="my secret pw")
    with db() as c:
        stored = c.execute("SELECT password_hash FROM users WHERE email = ?", (email,)).fetchone()[0]
    assert "my secret pw" not in stored and stored.startswith("scrypt$")


def test_password_reset_flow(monkeypatch):
    email, old_token = signup()
    sent = {}
    monkeypatch.setattr(accounts, "send_email", lambda to, subject, body: sent.update(to=to, body=body))
    assert client.post("/api/auth/forgot", json={"email": email}).status_code == 200
    assert client.post("/api/auth/forgot", json={"email": "nobody@example.com"}).status_code == 200  # no account leak
    reset_token = sent["body"].split("token=")[1].split()[0]
    assert sent["to"] == email

    assert client.post("/api/auth/reset", json={"token": "bad", "password": "new password 2"}).status_code == 400
    r = client.post("/api/auth/reset", json={"token": reset_token, "password": "new password 2"})
    assert r.status_code == 200
    assert client.get("/api/auth/me", headers=auth(old_token)).status_code == 401  # logged out everywhere
    assert client.post("/api/auth/login", json={"email": email, "password": "new password 2"}).status_code == 200
    assert client.post("/api/auth/reset", json={"token": reset_token, "password": "again pass 3"}).status_code == 400  # single use


def test_change_password_and_delete_account():
    email, token = signup()
    bad = client.post("/api/auth/change-password", headers=auth(token), json={"current_password": "nope", "new_password": "whatever12"})
    assert bad.status_code == 400
    ok = client.post("/api/auth/change-password", headers=auth(token), json={"current_password": "correct horse 1", "new_password": "brand new pw"})
    assert ok.status_code == 200
    assert client.post("/api/auth/login", json={"email": email, "password": "brand new pw"}).status_code == 200

    assert client.post("/api/auth/delete-account", headers=auth(token), json={"password": "wrong"}).status_code == 400
    assert client.post("/api/auth/delete-account", headers=auth(token), json={"password": "brand new pw"}).status_code == 200
    assert client.post("/api/auth/login", json={"email": email, "password": "brand new pw"}).status_code == 401


# ----------------------------------------------------------------------------- quotas
def run(token: str | None = None, size_padding: int = 0):
    files = [("files", ("a.pdf", small_pdf() + b"%" * size_padding, "application/pdf"))]
    return client.post("/api/tools/repair", files=files, headers=auth(token) if token else {})


def test_daily_limits_per_plan(monkeypatch):
    plans = {k: dict(v) for k, v in accounts.PLANS.items()}
    plans["anonymous"]["daily_tasks"] = 2
    plans["free"]["daily_tasks"] = 3
    monkeypatch.setattr(accounts, "PLANS", plans)
    with db() as c:
        c.execute("DELETE FROM usage")

    assert run().status_code == 200 and run().status_code == 200
    r = run()
    assert r.status_code == 402 and r.json()["code"] == "daily_limit" and "free account" in r.json()["detail"]

    _, token = signup()  # logged-in users have their own counter
    assert [run(token).status_code for _ in range(3)] == [200, 200, 200]
    r = run(token)
    assert r.status_code == 402 and "Pro" in r.json()["detail"]
    assert client.get("/api/auth/me", headers=auth(token)).json()["usage"]["today"] == 3

    with db() as c:  # Pro: unlimited
        c.execute("UPDATE users SET plan = 'pro' WHERE id = (SELECT MAX(id) FROM users)")
    assert run(token).status_code == 200


def test_file_size_limit_per_plan(monkeypatch):
    plans = {k: dict(v) for k, v in accounts.PLANS.items()}
    plans["anonymous"]["max_mb"] = 1
    monkeypatch.setattr(accounts, "PLANS", plans)
    r = run(size_padding=3 * 1024 * 1024)
    assert r.status_code == 413 and r.json()["code"] == "file_too_large"


def test_limits_endpoint_and_capabilities():
    caps = client.get("/api/capabilities").json()
    assert caps["accounts"] is True and "pro" in caps["plans"] and caps["billing"]["enabled"] is False
    assert client.get("/api/auth/limits").json()["plan"] == "anonymous"


# ----------------------------------------------------------------------------- billing
WHSEC = "whsec_test_secret"


def stripe_post(event: dict, secret: str = WHSEC):
    payload = json.dumps(event)
    ts = int(time.time())
    sig = hmac.new(secret.encode(), f"{ts}.{payload}".encode(), hashlib.sha256).hexdigest()
    return client.post("/api/billing/webhook", content=payload,
                       headers={"stripe-signature": f"t={ts},v1={sig}", "content-type": "application/json"})


def sub_event(kind: str, customer: str, status: str, cancel=False) -> dict:
    return {
        "id": f"evt_{uuid.uuid4().hex}", "object": "event", "type": kind, "api_version": "2024-06-20",
        "data": {"object": {"id": "sub_123", "object": "subscription", "customer": customer, "status": status,
                            "cancel_at_period_end": cancel, "current_period_end": 1900000000, "metadata": {}}},
    }


def test_checkout_requires_billing_and_login(monkeypatch):
    assert client.post("/api/billing/checkout", json={}).status_code == 503
    monkeypatch.setattr(billing.stripe, "api_key", "sk_test_x")
    monkeypatch.setitem(billing.PRICES, "month", "price_month")
    assert client.post("/api/billing/checkout", json={}).status_code == 401

    created = {}
    monkeypatch.setattr(billing.stripe.Customer, "create", staticmethod(lambda **kw: {"id": "cus_new"}))
    monkeypatch.setattr(billing.stripe.checkout.Session, "create",
                        staticmethod(lambda **kw: created.update(kw) or {"url": "https://checkout.stripe.com/c/pay/test"}))
    _, token = signup()
    r = client.post("/api/billing/checkout", headers=auth(token), json={"interval": "month"})
    assert r.status_code == 200 and r.json()["url"].startswith("https://checkout.stripe.com/")
    assert created["customer"] == "cus_new" and created["line_items"][0]["price"] == "price_month"
    assert created["mode"] == "subscription" and created["success_url"].endswith("/account?checkout=success")


def test_webhook_upgrades_and_downgrades(monkeypatch):
    monkeypatch.setattr(billing, "STRIPE_WEBHOOK_SECRET", WHSEC)
    email, token = signup()
    with db() as c:
        c.execute("UPDATE users SET stripe_customer_id = 'cus_hook' WHERE email = ?", (email,))

    assert stripe_post(sub_event("customer.subscription.updated", "cus_hook", "active"), secret="whsec_wrong").status_code == 400

    event = sub_event("customer.subscription.created", "cus_hook", "active")
    assert stripe_post(event).status_code == 200
    me = client.get("/api/auth/me", headers=auth(token)).json()
    assert me["plan"] == "pro" and me["subscription"]["status"] == "active"
    assert stripe_post(event).json().get("duplicate") is True  # idempotent

    stripe_post(sub_event("customer.subscription.updated", "cus_hook", "active", cancel=True))
    assert client.get("/api/auth/me", headers=auth(token)).json()["subscription"]["cancel_at_period_end"] is True

    stripe_post(sub_event("customer.subscription.deleted", "cus_hook", "canceled"))
    assert client.get("/api/auth/me", headers=auth(token)).json()["plan"] == "free"


def test_checkout_completed_links_customer(monkeypatch):
    monkeypatch.setattr(billing, "STRIPE_WEBHOOK_SECRET", WHSEC)
    email, token = signup()
    with db() as c:
        user_id = c.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()[0]
    monkeypatch.setattr(billing.stripe.Subscription, "retrieve", staticmethod(
        lambda sid: {"id": sid, "customer": "cus_checkout", "status": "active", "metadata": {"user_id": str(user_id)},
                     "items": {"data": [{"current_period_end": 1900000000}]}}))
    event = {"id": f"evt_{uuid.uuid4().hex}", "object": "event", "type": "checkout.session.completed",
             "data": {"object": {"object": "checkout.session", "mode": "subscription", "customer": "cus_checkout",
                                 "subscription": "sub_new", "client_reference_id": str(user_id)}}}
    assert stripe_post(event).status_code == 200
    me = client.get("/api/auth/me", headers=auth(token)).json()
    assert me["plan"] == "pro" and me["subscription"]["current_period_end"] == 1900000000
