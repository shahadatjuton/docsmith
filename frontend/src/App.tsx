import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Crown, Search, Settings as SettingsIcon, ShieldCheck, UserRound } from 'lucide-react';
import { accountsAvailable, canPurchase, useAuth } from './lib/auth';
import { setHandoff } from './lib/handoff';
import { isDesktop, isNative, listenForOpenedFiles, type DesktopOpenRequest } from './lib/platform';
import ErrorBoundary from './components/ErrorBoundary';
import CommandPalette, { paletteShortcut } from './components/CommandPalette';
import Home from './pages/Home';
import { Privacy, Terms } from './pages/Legal';
import ToolPage from './pages/ToolPage';

const Viewer = lazy(() => import('./pages/Viewer'));
const Editor = lazy(() => import('./pages/Editor'));
const Organize = lazy(() => import('./pages/Organize'));
const Settings = lazy(() => import('./pages/Settings'));
const Chat = lazy(() => import('./pages/Chat'));
const Workflows = lazy(() => import('./pages/Workflows'));
const AccountPages = import('./pages/AccountPages');
const Login = lazy(() => AccountPages.then((m) => ({ default: () => <m.AuthForm mode="login" /> })));
const Signup = lazy(() => AccountPages.then((m) => ({ default: () => <m.AuthForm mode="signup" /> })));
const ForgotPassword = lazy(() => AccountPages.then((m) => ({ default: m.ForgotPassword })));
const ResetPassword = lazy(() => AccountPages.then((m) => ({ default: m.ResetPassword })));
const Account = lazy(() => AccountPages.then((m) => ({ default: m.Account })));
const Pricing = lazy(() => AccountPages.then((m) => ({ default: m.Pricing })));

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden>
      <rect width="32" height="32" rx="7.5" fill="#E8590C" />
      <path d="M9.5 5.5h9.25l5.25 5.25V26.5h-14.5z" fill="#fff" />
      <path d="M18.75 5.5v5.25H24z" fill="#FFC9A3" />
      <path d="M16.75 14.25l1.3 3.2 3.2 1.3-3.2 1.3-1.3 3.2-1.3-3.2-3.2-1.3 3.2-1.3z" fill="#E8590C" />
    </svg>
  );
}

function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Docsmith home">
      <LogoMark />
      <span>Docsmith</span>
    </Link>
  );
}

export default function App() {
  const location = useLocation();
  const { pathname } = location;
  const navigate = useNavigate();
  const fullscreen = /^\/(view|edit|sign|organize)/.test(pathname);
  // Remount a page when the desktop app opens new files into it while it's already showing.
  const openedKey = String((location.state as { opened?: number } | null)?.opened ?? '');
  const { user } = useAuth();
  const [palette, setPalette] = useState(false);
  // Ctrl/⌘+K opens the tool search from anywhere; "/" too, when not typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setPalette((o) => !o); }
      else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { setPalette(false); }, [pathname]);
  // Braces matter: newer browsers return a Promise from scrollTo, which React would treat as a cleanup.
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  // Desktop: files passed by Windows (double-click, "Open with Docsmith", the Explorer right-click
  // "Docsmith" menu, the taskbar jump list, or dropped onto the window) open in the right tool.
  useEffect(() => {
    const bridge = window.docsmithDesktop;
    if (!bridge) return;
    const open = (req: DesktopOpenRequest) => {
      setHandoff(req.files.map((f) => new File([f.data], f.name, { type: f.type })));
      navigate(req.route, { state: { opened: Date.now() } });
    };
    bridge.takeOpenedFiles().then((req) => req && open(req));
    bridge.onOpenFiles(open);
  }, [navigate]);

  // Mobile: PDFs opened from other apps ("Open with Docsmith" / "Share → Docsmith").
  useEffect(() => {
    listenForOpenedFiles(
      (file) => { setHandoff([file]); navigate('/view', { state: { opened: Date.now() } }); },
      (msg) => window.alert(msg),
    );
  }, [navigate]);

  const footer = isDesktop()
    ? 'Everything is processed on this computer — your files never leave it.'
    : isNative()
      ? 'Reading, editing, signing and organizing happen on this device. Server tools send the file to your Docsmith server, which deletes it right after processing.'
      : 'Your files are processed securely and deleted from the server right after processing. Reading, editing, signing and organizing happen entirely in your browser.';

  return (
    <div className={`app ${fullscreen ? 'app--full' : ''}`}>
      <header className="topbar">
        <Logo />
        <nav className="topnav">
          <NavLink to="/view">Read</NavLink>
          <NavLink to="/edit">Edit</NavLink>
          <NavLink to="/tool/merge">Merge</NavLink>
          <NavLink to="/tool/compress">Compress</NavLink>
          <NavLink to="/tool/pdf-to-word" className="hide-sm">Convert</NavLink>
          <NavLink to="/" end>All tools</NavLink>
        </nav>
        <div className="topbar__right">
          <button className="quick-search" onClick={() => setPalette(true)} aria-label="Search tools" title={`Search tools (${paletteShortcut})`}>
            <Search size={16} aria-hidden /><span className="hide-sm">Search tools</span><kbd className="hide-sm">{paletteShortcut}</kbd>
          </button>
          {canPurchase() && <NavLink to="/pricing" className="hide-sm topnav-link">Pricing</NavLink>}
          {accountsAvailable() && (user
            ? <NavLink to="/account" className="account-link" title={user.email}>{user.plan === 'pro' ? <Crown size={16} /> : <UserRound size={16} />}<span className="hide-sm">Account</span></NavLink>
            : <NavLink to="/login" className="btn btn--sm">Log in</NavLink>)}
          <NavLink to="/settings" className="settings-link" aria-label="Settings" title="Settings"><SettingsIcon size={18} /></NavLink>
        </div>
      </header>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <main className="main">
        <ErrorBoundary resetKey={pathname}>
        <Suspense fallback={<div className="center-msg">Loading…</div>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/tool/:id" element={<ToolPage />} />
            <Route path="/view" element={<Viewer key={location.key} />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/account" element={<Account />} />
            <Route path="/pricing" element={<Pricing />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/edit" element={<Editor key={openedKey} mode="edit" />} />
            <Route path="/sign" element={<Editor key={openedKey} mode="sign" />} />
            <Route path="/organize" element={<Organize key={openedKey} />} />
            <Route path="/chat" element={<Chat key={openedKey} />} />
            <Route path="/workflows" element={<Workflows key={openedKey} />} />
            <Route path="*" element={<div className="center-msg"><h2>Page not found</h2><Link to="/">Back to all tools</Link></div>} />
          </Routes>
        </Suspense>
        </ErrorBoundary>
      </main>
      {!fullscreen && (
        <footer className="footer">
          <ShieldCheck size={16} aria-hidden />
          <span>{footer} <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link></span>
        </footer>
      )}
    </div>
  );
}
