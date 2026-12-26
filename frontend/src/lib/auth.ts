/**
 * Accounts on the Docsmith server: login state, plan & usage, Stripe checkout/portal.
 * The session token is kept in localStorage and sent as a Bearer header (works for web, desktop and mobile).
 */
import { useSyncExternalStore } from 'react';
import { apiBase, isDesktop, isNative } from './platform';

const TOKEN_KEY = 'docsmith.token';

export interface PlanLimits { daily_tasks: number; max_mb: number }
export interface User {
  email: string;
  plan: 'free' | 'pro';
  created_at: number;
  subscription: { status: string | null; current_period_end: number | null; cancel_at_period_end: boolean } | null;
  usage: { today: number } & PlanLimits;
  quotas_enabled: boolean;
}

let token: string | null = (() => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } })();
let user: User | null = null;
let loaded = false;
const listeners = new Set<() => void>();
let snapshot: { user: User | null; loaded: boolean; token: string | null } = { user, loaded, token };
const emit = () => { snapshot = { user, loaded, token }; listeners.forEach((l) => l()); };

function setToken(t: string | null) {
  token = t;
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
}

export function authHeader(): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Accounts are a hosted-server feature: not used by the desktop app (everything is local and unlimited). */
export const accountsAvailable = () => !isDesktop();
/** App-store rules require in-app billing for digital subscriptions, so the mobile apps never sell Pro. */
export const canPurchase = () => !isNative() && !isDesktop();

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...authHeader(), ...(init.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection.', 0);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = typeof body?.detail === 'string' ? body.detail : `Request failed (${res.status}).`;
    throw new ApiError(detail, res.status, body?.code);
  }
  return body as T;
}

export async function refreshUser(): Promise<User | null> {
  if (!token) { user = null; loaded = true; emit(); return null; }
  try {
    user = await call<User>('/api/auth/me');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { setToken(null); user = null; }
  }
  loaded = true;
  emit();
  return user;
}

async function startSession(r: { token: string }) {
  setToken(r.token);
  await refreshUser();
}

export const register = (email: string, password: string) =>
  call<{ token: string }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) }).then(startSession);

export const login = (email: string, password: string) =>
  call<{ token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }).then(startSession);

export async function logout() {
  await call('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  setToken(null);
  user = null;
  emit();
}

export const forgotPassword = (email: string) =>
  call('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) });

export const resetPassword = (resetToken: string, password: string) =>
  call<{ token: string }>('/api/auth/reset', { method: 'POST', body: JSON.stringify({ token: resetToken, password }) }).then(startSession);

export const changePassword = (current_password: string, new_password: string) =>
  call('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password, new_password }) });

export async function deleteAccount(password: string) {
  await call('/api/auth/delete-account', { method: 'POST', body: JSON.stringify({ password }) });
  setToken(null);
  user = null;
  emit();
}

export async function startCheckout(interval: 'month' | 'year') {
  const { url } = await call<{ url: string }>('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ interval }) });
  window.location.href = url;
}

export async function openBillingPortal() {
  const { url } = await call<{ url: string }>('/api/billing/portal', { method: 'POST' });
  window.location.href = url;
}

export function useAuth() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => snapshot,
  );
}

if (accountsAvailable()) refreshUser();
