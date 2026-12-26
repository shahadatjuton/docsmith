import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Server, XCircle } from 'lucide-react';
import { getCapabilities, testServer, type Capabilities } from '../lib/api';
import { apiBase, defaultServer, isDesktop, needsServerSetting, platformName, setServer, storedServer } from '../lib/platform';

/** Desktop app: the user's own Anthropic API key turns on the AI tools. Stored encrypted by the operating system. */
function AiKeySettings() {
  const bridge = window.docsmithDesktop;
  const [status, setStatus] = useState<{ configured: boolean; canStore: boolean } | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { bridge?.aiKeyStatus?.().then(setStatus); }, [bridge]);
  if (!bridge?.setAiKey || !status) return null;
  const save = async (value: string) => {
    setBusy(true); setError('');
    const res = await bridge.setAiKey!(value);
    if (!res.ok) { setError(res.error || 'Could not save the key.'); setBusy(false); }
    // on success the app restarts its engine and reloads this page
  };
  return (
    <div className="panel settings-block">
      <h3><KeyRound size={18} /> AI features</h3>
      <p className="muted small">
        Chat with PDF, Summarize and Translate use Claude by Anthropic. Add your own Anthropic API key to turn them on;
        usage is billed to your Anthropic account, and documents you use with these tools are sent to Anthropic.
        The key is stored encrypted on this computer.
      </p>
      {status.configured ? (
        <div className="row row--start">
          <span className="badge badge--ok"><CheckCircle2 size={13} /> AI tools are on</span>
          <button className="btn btn--sm" disabled={busy} onClick={() => save('')}>{busy ? <Loader2 size={14} className="spin" /> : null} Remove key</button>
        </div>
      ) : (
        <form className="row row--start" onSubmit={(e) => { e.preventDefault(); save(key); }}>
          <input type="password" autoComplete="off" placeholder="sk-ant-…" aria-label="Anthropic API key" value={key}
            onChange={(e) => setKey(e.target.value)} style={{ flex: '1 1 260px' }} disabled={!status.canStore} />
          <button className="btn btn--primary" type="submit" disabled={busy || !key.trim() || !status.canStore}>
            {busy ? <Loader2 size={16} className="spin" /> : null} Save key
          </button>
        </form>
      )}
      {!status.canStore && <p className="error small">This computer has no secure key storage, so the key can’t be saved.</p>}
      {error && <p className="error small"><XCircle size={14} /> {error}</p>}
      <p className="muted small">Get a key at console.anthropic.com → API keys.</p>
    </div>
  );
}

export default function Settings() {
  const [url, setUrl] = useState(storedServer() || defaultServer());
  const [state, setState] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [caps, setCaps] = useState<Capabilities | null>(null);

  useEffect(() => { getCapabilities().then(setCaps); }, []);

  const save = async () => {
    const value = url.trim().replace(/\/$/, '');
    if (value && !/^https?:\/\//.test(value)) { setState('error'); setMessage('The address must start with https:// (or http://).'); return; }
    setState('testing');
    try {
      if (value) await testServer(value);
      setServer(value);
      setCaps(await getCapabilities(true));
      setState('ok');
      setMessage(value ? 'Connected. Server tools are ready to use.' : 'Server removed. Only offline tools are available.');
    } catch (e) {
      setState('error');
      setMessage(`Could not connect: ${(e as Error).message || 'network error'}. Check the address and that the server allows this app (CORS).`);
    }
  };

  const features = caps && [
    ['Office documents to PDF', caps.office],
    ['OCR (scanned PDFs)', caps.ocr],
    ['PDF/A and best compression', caps.ghostscript],
    ['AI tools (Chat, Summarize, Translate)', Boolean(caps.ai)],
  ] as const;

  return (
    <div className="tool">
      <div className="tool-head"><h1>Settings</h1></div>

      {needsServerSetting() && (
        <div className="panel settings-block">
          <h3><Server size={18} /> Docsmith server</h3>
          <p className="muted small">
            Reading, editing, signing and organizing work offline on this device. Conversions, compression and the other
            server tools are processed by a Docsmith server — enter its address here.
          </p>
          <div className="field">
            <label htmlFor="server">Server address</label>
            <input id="server" type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="https://pdf.example.com"
              value={url} onChange={(e) => { setUrl(e.target.value); setState('idle'); }} />
          </div>
          <div className="row row--end">
            <button className="btn btn--primary" onClick={save} disabled={state === 'testing'}>
              {state === 'testing' ? <Loader2 size={16} className="spin" /> : null} Save & test
            </button>
          </div>
          {state === 'ok' && <p className="ok small"><CheckCircle2 size={14} /> {message}</p>}
          {state === 'error' && <p className="error small"><XCircle size={14} /> {message}</p>}
        </div>
      )}

      {isDesktop() && <AiKeySettings />}

      <div className="panel settings-block">
        <h3>About</h3>
        <p className="muted small">
          App: {platformName()}{isDesktop() ? ` ${window.docsmithDesktop!.version}` : ''}
          {' · '}Server: {isDesktop() ? 'built in (your files never leave this computer)' : apiBase() || (needsServerSetting() ? 'not set' : 'this website')}
        </p>
        {features && (
          <ul className="feature-list">
            {features.map(([label, on]) => (
              <li key={label}>{on ? <CheckCircle2 size={15} className="ok" /> : <XCircle size={15} className="muted" />} {label}{on ? '' : ' — not installed'}</li>
            ))}
          </ul>
        )}
        {isDesktop() && caps && !caps.office && (
          <p className="muted small">Install LibreOffice (libreoffice.org) to enable Word/Excel/PowerPoint → PDF, Tesseract for OCR and Ghostscript for PDF/A. The app finds them automatically after a restart.</p>
        )}
      </div>
    </div>
  );
}
