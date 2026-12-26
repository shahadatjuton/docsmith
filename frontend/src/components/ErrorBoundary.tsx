import { Component, type ReactNode } from 'react';
import { apiBase } from '../lib/platform';

let reported = 0;
/** Send crash details to the Docsmith server log (at most 5 per page load; never file contents). */
export function reportError(error: unknown, where = '') {
  if (reported++ >= 5) return;
  const e = error as Error;
  const body = `${where} ${e?.name ?? 'Error'}: ${e?.message ?? String(error)} @ ${location.pathname}\n${(e?.stack ?? '').slice(0, 1500)}`;
  try {
    const base = apiBase();
    if (base || !window.Capacitor) fetch(`${base}/api/client-error`, { method: 'POST', body, keepalive: true }).catch(() => undefined);
  } catch { /* never let reporting crash the app */ }
}

window.addEventListener('error', (e) => reportError(e.error ?? e.message, 'window'));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));

export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error) { reportError(error, 'react'); }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="center-msg">
        <h2>Something went wrong</h2>
        <p>This page hit an unexpected error. Please reload and try again.</p>
        <div className="row">
          <button className="btn btn--primary" onClick={() => location.reload()}>Reload</button>
          <a className="btn" href="/">Back to all tools</a>
        </div>
      </div>
    );
  }
}
