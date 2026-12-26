import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Server, XCircle } from 'lucide-react';
import { getCapabilities, testServer, type Capabilities } from '../lib/api';
import { apiBase, defaultServer, isDesktop, needsServerSetting, platformName, setServer, storedServer } from '../lib/platform';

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
