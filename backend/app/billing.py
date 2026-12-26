"""Stripe subscriptions for the Pro plan.

Environment:
  STRIPE_SECRET_KEY        sk_live_… / sk_test_…
  STRIPE_WEBHOOK_SECRET    whsec_… (from the webhook endpoint you create in the Stripe dashboard)
  STRIPE_PRICE_MONTHLY     price_… of the monthly Pro price (required to enable billing)
  STRIPE_PRICE_YEARLY      price_… of the yearly Pro price (optional)
  PRO_PRICE_MONTHLY_LABEL  text shown on the pricing page, e.g. "$5"   (display only)
  PRO_PRICE_YEARLY_LABEL   e.g. "$48"                                   (display only)

Stripe webhook endpoint: https://<your-domain>/api/billing/webhook
Events to send: checkout.session.completed, customer.subscription.created,
                customer.subscription.updated, customer.subscription.deleted
"""
from __future__ import annotations

import logging
import os
import time

import stripe
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .accounts import PRO_STATUSES, PUBLIC_URL, require_user, throttle
from .db import db

log = logging.getLogger("pdftools.billing")

STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
PRICES = {"month": os.environ.get("STRIPE_PRICE_MONTHLY", ""), "year": os.environ.get("STRIPE_PRICE_YEARLY", "")}
LABELS = {"month": os.environ.get("PRO_PRICE_MONTHLY_LABEL", "$5"), "year": os.environ.get("PRO_PRICE_YEARLY_LABEL", "$48")}

stripe.api_key = STRIPE_SECRET_KEY
stripe.max_network_retries = 2

router = APIRouter(prefix="/api/billing", tags=["billing"])


def billing_enabled() -> bool:
    return bool(stripe.api_key and PRICES["month"])


def billing_info() -> dict:
    return {
        "enabled": billing_enabled(),
        "prices": {k: LABELS[k] for k, v in PRICES.items() if v},
    }


def _base(request: Request) -> str:
    return PUBLIC_URL or str(request.base_url).rstrip("/")


def _require_billing() -> None:
    if not billing_enabled():
        raise HTTPException(503, "Payments are not set up on this server yet.")


class CheckoutBody(BaseModel):
    interval: str = "month"


@router.post("/checkout")
def checkout(body: CheckoutBody, request: Request):
    _require_billing()
    user = require_user(request)
    throttle(request, "checkout", limit=20, window=600)
    price = PRICES.get(body.interval) or PRICES["month"]
    if user.get("plan") == "pro" and user.get("subscription_status") in PRO_STATUSES:
        raise HTTPException(400, "You already have Pro. Use “Manage subscription” to change your plan.")

    customer = user.get("stripe_customer_id")
    if not customer:
        customer = stripe.Customer.create(email=user["email"], metadata={"user_id": str(user["id"])})["id"]
        with db() as c:
            c.execute("UPDATE users SET stripe_customer_id = ? WHERE id = ?", (customer, user["id"]))

    base = _base(request)
    session = stripe.checkout.Session.create(
        mode="subscription",
        customer=customer,
        client_reference_id=str(user["id"]),
        line_items=[{"price": price, "quantity": 1}],
        allow_promotion_codes=True,
        subscription_data={"metadata": {"user_id": str(user["id"])}},
        success_url=f"{base}/account?checkout=success",
        cancel_url=f"{base}/pricing?checkout=cancelled",
    )
    return {"url": session["url"]}


@router.post("/portal")
def portal(request: Request):
    _require_billing()
    user = require_user(request)
    if not user.get("stripe_customer_id"):
        raise HTTPException(400, "You don't have a subscription yet.")
    session = stripe.billing_portal.Session.create(customer=user["stripe_customer_id"], return_url=f"{_base(request)}/account")
    return {"url": session["url"]}


def _period_end(sub) -> float | None:
    end = sub.get("current_period_end")
    if not end:  # newer Stripe API versions keep the period on the subscription items
        items = (sub.get("items") or {}).get("data") or []
        end = items[0].get("current_period_end") if items else None
    return float(end) if end else None


def apply_subscription(sub) -> None:
    """Set the user's plan from a Stripe subscription object."""
    customer = sub.get("customer")
    user_id = (sub.get("metadata") or {}).get("user_id")
    status = sub.get("status")
    plan = "pro" if status in PRO_STATUSES else "free"
    with db() as c:
        row = c.execute("SELECT id FROM users WHERE stripe_customer_id = ?", (customer,)).fetchone()
        if not row and user_id:
            row = c.execute("SELECT id FROM users WHERE id = ?", (int(user_id),)).fetchone()
        if not row:
            log.warning("subscription %s for unknown customer %s", sub.get("id"), customer)
            return
        c.execute(
            "UPDATE users SET plan = ?, stripe_customer_id = ?, stripe_subscription_id = ?, subscription_status = ?, "
            "current_period_end = ?, cancel_at_period_end = ? WHERE id = ?",
            (plan, customer, sub.get("id"), status, _period_end(sub), int(bool(sub.get("cancel_at_period_end"))), row["id"]),
        )
    log.info("user %s → %s (subscription %s is %s)", row["id"], plan, sub.get("id"), status)


@router.post("/webhook", include_in_schema=False)
async def webhook(request: Request):
    if not STRIPE_WEBHOOK_SECRET:
        raise HTTPException(503, "Webhook secret not configured.")
    payload = await request.body()
    try:
        event = stripe.Webhook.construct_event(payload, request.headers.get("stripe-signature", ""), STRIPE_WEBHOOK_SECRET)
    except (ValueError, stripe.error.SignatureVerificationError):
        raise HTTPException(400, "Invalid signature.")

    with db() as c:
        if c.execute("SELECT 1 FROM stripe_events WHERE id = ?", (event["id"],)).fetchone():
            return {"ok": True, "duplicate": True}

    obj = event["data"]["object"]
    kind = event["type"]
    if kind == "checkout.session.completed" and obj.get("mode") == "subscription":
        user_id = obj.get("client_reference_id")
        if user_id:
            with db() as c:
                c.execute("UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?) WHERE id = ?",
                          (obj.get("customer"), int(user_id)))
        if obj.get("subscription"):
            apply_subscription(stripe.Subscription.retrieve(obj["subscription"]))
    elif kind in ("customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"):
        apply_subscription(obj)

    with db() as c:
        c.execute("INSERT OR IGNORE INTO stripe_events (id, received_at) VALUES (?, ?)", (event["id"], time.time()))
    return {"ok": True}


def cancel_subscription_now(subscription_id: str) -> None:
    """Used when a user deletes their account."""
    if not stripe.api_key:
        return
    try:
        stripe.Subscription.cancel(subscription_id)
    except Exception:  # noqa: BLE001
        log.exception("could not cancel subscription %s", subscription_id)
