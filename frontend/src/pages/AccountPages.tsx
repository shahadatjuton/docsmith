import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Crown, Loader2, LogOut } from 'lucide-react';
import {
  canPurchase, changePassword, deleteAccount, forgotPassword, login, logout, openBillingPortal, refreshUser,
  register, resetPassword, startCheckout, useAuth,
} from '../lib/auth';
import { getCapabilities, type Capabilities } from '../lib/api';

function useTitle(t: string) {
  useEffect(() => { document.title = `${t} — Docsmith`; return () => { document.title = 'Docsmith — All-in-one PDF tools'; }; }, [t]);
}

function useCaps() {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  useEffect(() => { getCapabilities().then(setCaps); }, []);
  return caps;
}

/** Only allow in-app redirects after login (no open redirects). */
function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/account';
}

function Card({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="auth">
      <div className="panel auth__card">
        <h1>{title}</h1>
        {children}
      </div>
      {footer && <p className="muted small auth__footer">{footer}</p>}
    </div>
  );
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

// ------------------------------------------------------------------ login / signup

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  useTitle(mode === 'login' ? 'Log in' : 'Create account');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const { user, loaded } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useSubmit();
  const caps = useCaps();

  useEffect(() => { if (loaded && user) navigate(next, { replace: true }); }, [loaded, user, next, navigate]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await (mode === 'login' ? login(email, password) : register(email, password));
      navigate(next, { replace: true });
    });
  };
  const free = caps?.plans?.free;

  return (
    <Card
      title={mode === 'login' ? 'Log in' : 'Create your free account'}
      footer={mode === 'login'
        ? <>No account yet? <Link to={`/signup?next=${encodeURIComponent(next)}`}>Sign up free</Link></>
        : <>Already have an account? <Link to={`/login?next=${encodeURIComponent(next)}`}>Log in</Link></>}
    >
      {mode === 'signup' && free && (
        <p className="muted small">Free accounts get {free.daily_tasks ? `${free.daily_tasks} tasks per day` : 'unlimited tasks'} and files up to {free.max_mb} MB.</p>
      )}
      <form className="options" onSubmit={submit}>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" type="password" required minLength={mode === 'signup' ? 8 : undefined}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          {mode === 'signup' && <small className="muted">At least 8 characters.</small>}
        </div>
        {error && <div className="alert alert--error">{error}</div>}
        <button className="btn btn--primary btn--block" disabled={busy}>
          {busy && <Loader2 size={16} className="spin" />} {mode === 'login' ? 'Log in' : 'Create account'}
        </button>
        {mode === 'login' && <Link to="/forgot-password" className="small">Forgot your password?</Link>}
        {mode === 'signup' && <p className="muted small">By creating an account you agree to the <Link to="/terms">terms</Link> and <Link to="/privacy">privacy policy</Link>.</p>}
      </form>
    </Card>
  );
}

export function ForgotPassword() {
  useTitle('Reset password');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useSubmit();
  return (
    <Card title="Reset your password" footer={<Link to="/login">Back to log in</Link>}>
      {sent ? (
        <p>If an account exists for <b>{email}</b>, we’ve sent a link to reset your password. Check your inbox (and spam folder).</p>
      ) : (
        <form className="options" onSubmit={(e) => { e.preventDefault(); run(async () => { await forgotPassword(email); setSent(true); }); }}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          {error && <div className="alert alert--error">{error}</div>}
          <button className="btn btn--primary btn--block" disabled={busy}>Send reset link</button>
        </form>
      )}
    </Card>
  );
}

export function ResetPassword() {
  useTitle('Choose a new password');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const { busy, error, run } = useSubmit();
  const token = params.get('token') ?? '';
  return (
    <Card title="Choose a new password">
      <form className="options" onSubmit={(e) => { e.preventDefault(); run(async () => { await resetPassword(token, password); navigate('/account', { replace: true }); }); }}>
        <div className="field">
          <label htmlFor="password">New password</label>
          <input id="password" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error && <div className="alert alert--error">{error}</div>}
        <button className="btn btn--primary btn--block" disabled={busy || !token}>Save password</button>
        {!token && <p className="error small">This link is incomplete. Request a new one.</p>}
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ pricing

export function Pricing() {
  useTitle('Pricing');
  const caps = useCaps();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [interval, setBillingInterval] = useState<'month' | 'year'>('month');
  const { busy, error, run } = useSubmit();
  const plans = caps?.plans;
  const prices = caps?.billing?.prices ?? {};
  const billingOn = Boolean(caps?.billing?.enabled);
  const tasks = (n?: number) => (n ? `${n} tasks per day` : 'Unlimited tasks');

  const upgrade = () => {
    if (!user) { navigate('/signup?next=/pricing'); return; }
    run(() => startCheckout(interval));
  };

  return (
    <div className="tool pricing">
      <div className="tool-head">
        <h1>Simple pricing</h1>
        <p className="muted">Reading, editing, signing and organizing are always free and unlimited — they run on your device.
          Plans only apply to tools processed on our servers (conversions, compression, OCR…).</p>
      </div>
      {params.get('checkout') === 'cancelled' && <div className="alert">Checkout was cancelled — you have not been charged.</div>}
      {prices.year && (
        <div className="chips" role="tablist">
          <button className={`chip ${interval === 'month' ? 'chip--on' : ''}`} onClick={() => setBillingInterval('month')}>Monthly</button>
          <button className={`chip ${interval === 'year' ? 'chip--on' : ''}`} onClick={() => setBillingInterval('year')}>Yearly</button>
        </div>
      )}
      <div className="plans">
        <div className="panel plan">
          <h3>Guest</h3>
          <p className="plan__price">Free</p>
          <ul>
            <li><Check size={16} /> {tasks(plans?.anonymous.daily_tasks)}</li>
            <li><Check size={16} /> Files up to {plans?.anonymous.max_mb ?? '–'} MB</li>
            <li><Check size={16} /> No sign-up needed</li>
          </ul>
          <Link className="btn btn--block" to="/">Start using tools</Link>
        </div>
        <div className="panel plan">
          <h3>Free account</h3>
          <p className="plan__price">Free</p>
          <ul>
            <li><Check size={16} /> {tasks(plans?.free.daily_tasks)}</li>
            <li><Check size={16} /> Files up to {plans?.free.max_mb ?? '–'} MB</li>
            <li><Check size={16} /> Use it on web, desktop and mobile</li>
          </ul>
          {user ? <span className="badge">{user.plan === 'free' ? 'Your current plan' : 'Included'}</span>
            : <Link className="btn btn--block" to="/signup?next=/pricing">Sign up free</Link>}
        </div>
        <div className="panel plan plan--pro">
          <h3><Crown size={18} /> Pro</h3>
          <p className="plan__price">{(interval === 'year' ? prices.year : prices.month) ?? '—'}<span className="muted small"> / {interval}</span></p>
          <ul>
            <li><Check size={16} /> {tasks(plans?.pro.daily_tasks)}</li>
            <li><Check size={16} /> Files up to {plans?.pro.max_mb ?? '–'} MB</li>
            <li><Check size={16} /> Cancel anytime</li>
          </ul>
          {user?.plan === 'pro' ? <span className="badge badge--ok">You have Pro</span>
            : !canPurchase() ? <span className="muted small">Not available in this app.</span>
            : !billingOn ? <span className="muted small">Coming soon.</span>
            : <button className="btn btn--primary btn--block" disabled={busy} onClick={upgrade}>{busy && <Loader2 size={16} className="spin" />} Upgrade to Pro</button>}
          {error && <div className="alert alert--error">{error}</div>}
        </div>
      </div>
      {billingOn && <p className="muted small center">Payments are processed securely by Stripe. Prices may exclude local taxes.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ account

function UsageBar({ used, limit }: { used: number; limit: number }) {
  if (!limit) return <p className="muted small">{used} tasks today · unlimited</p>;
  const pct = Math.min(100, Math.round((used / limit) * 100));
  return (
    <div className="usage">
      <div className="progress"><div className="progress__bar" style={{ width: `${pct}%` }} /></div>
      <span className="muted small">{used} of {limit} tasks used today · resets at midnight UTC</span>
    </div>
  );
}

const fmtDate = (s: number | null) => (s ? new Date(s * 1000).toLocaleDateString() : '');

export function Account() {
  useTitle('Your account');
  const { user, loaded } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const caps = useCaps();
  const billing = useSubmit();
  const pw = useSubmit();
  const del = useSubmit();
  const [pwForm, setPwForm] = useState({ current: '', next: '' });
  const [pwDone, setPwDone] = useState(false);
  const [delPassword, setDelPassword] = useState('');
  const [activating, setActivating] = useState(params.get('checkout') === 'success');

  useEffect(() => { if (loaded && !user) navigate('/login?next=/account', { replace: true }); }, [loaded, user, navigate]);

  // After Stripe Checkout the webhook may take a few seconds: poll until Pro shows up.
  useEffect(() => {
    if (!activating) return;
    let tries = 0;
    const t = setInterval(async () => {
      const u = await refreshUser();
      if (u?.plan === 'pro' || ++tries > 15) { setActivating(false); setParams({}, { replace: true }); clearInterval(t); }
    }, 2000);
    return () => clearInterval(t);
  }, [activating, setParams]);

  if (!user) return <div className="center-msg"><Loader2 className="spin" /></div>;
  const sub = user.subscription;
  const billingOn = Boolean(caps?.billing?.enabled);

  return (
    <div className="tool account">
      <div className="tool-head"><h1>Your account</h1><p className="muted">{user.email}</p></div>

      {activating && <div className="alert"><Loader2 size={18} className="spin" /> Thanks! Activating your Pro plan…</div>}
      {!activating && params.get('checkout') === 'success' && user.plan === 'pro' && <div className="alert">🎉 Welcome to Pro!</div>}

      <div className="panel settings-block">
        <h3>{user.plan === 'pro' ? <><Crown size={18} /> Pro plan</> : 'Free plan'}</h3>
        {user.quotas_enabled && <UsageBar used={user.usage.today} limit={user.usage.daily_tasks} />}
        <p className="muted small">Files up to {user.usage.max_mb} MB per task.</p>
        {sub?.status && (
          <p className="small">
            Subscription: <b>{sub.status}</b>
            {sub.current_period_end && (sub.cancel_at_period_end
              ? <> — ends on {fmtDate(sub.current_period_end)}</>
              : <> — renews on {fmtDate(sub.current_period_end)}</>)}
          </p>
        )}
        {billing.error && <div className="alert alert--error">{billing.error}</div>}
        <div className="row row--start">
          {user.plan !== 'pro' && canPurchase() && billingOn && <Link className="btn btn--primary" to="/pricing"><Crown size={16} /> Upgrade to Pro</Link>}
          {sub && canPurchase() && billingOn && (
            <button className="btn" disabled={billing.busy} onClick={() => billing.run(openBillingPortal)}>
              {billing.busy && <Loader2 size={16} className="spin" />} Manage subscription & invoices
            </button>
          )}
        </div>
      </div>

      <div className="panel settings-block">
        <h3>Change password</h3>
        <form className="options" onSubmit={(e) => { e.preventDefault(); setPwDone(false); pw.run(async () => { await changePassword(pwForm.current, pwForm.next); setPwForm({ current: '', next: '' }); setPwDone(true); }); }}>
          <div className="field"><label htmlFor="cur">Current password</label><input id="cur" type="password" autoComplete="current-password" required value={pwForm.current} onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })} /></div>
          <div className="field"><label htmlFor="new">New password</label><input id="new" type="password" autoComplete="new-password" minLength={8} required value={pwForm.next} onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })} /></div>
          {pw.error && <div className="alert alert--error">{pw.error}</div>}
          {pwDone && <p className="ok small">Password changed. Other devices were logged out.</p>}
          <div className="row row--start"><button className="btn" disabled={pw.busy}>Save new password</button></div>
        </form>
      </div>

      <div className="panel settings-block">
        <h3>Log out or delete account</h3>
        <div className="row row--start"><button className="btn" onClick={async () => { await logout(); navigate('/'); }}><LogOut size={16} /> Log out</button></div>
        <details>
          <summary className="small">Delete my account…</summary>
          <p className="muted small">This permanently deletes your account{user.plan === 'pro' ? ' and cancels your subscription immediately' : ''}. It can’t be undone.</p>
          <form className="row row--start" onSubmit={(e) => { e.preventDefault(); del.run(async () => { await deleteAccount(delPassword); navigate('/'); }); }}>
            <input type="password" placeholder="Your password" required value={delPassword} onChange={(e) => setDelPassword(e.target.value)} style={{ maxWidth: 240 }} />
            <button className="btn btn--danger" disabled={del.busy}>Delete account permanently</button>
          </form>
          {del.error && <div className="alert alert--error">{del.error}</div>}
        </details>
      </div>
    </div>
  );
}
