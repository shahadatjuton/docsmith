import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Download, Loader2, RotateCcw } from 'lucide-react';
import FileDrop from '../components/FileDrop';
import FileList from '../components/FileList';
import OptionsForm, { defaultValues, visibleOptions } from '../components/OptionsForm';
import { toolById, type ToolDef } from '../tools';
import { getCapabilities, runTool, type Capabilities, type ToolResult } from '../lib/api';
import { downloadBlob, formatBytes } from '../lib/format';
import { isNative } from '../lib/platform';
import { setHandoff, takeHandoff } from '../lib/handoff';
import { runsOnDevice, toolHref, unavailable } from './Home';
import { localSupports, runLocalTool } from '../lib/localTools';
import { ApiError, accountsAvailable, canPurchase, useAuth } from '../lib/auth';

type Status = 'idle' | 'working' | 'done' | 'error';

const NEXT_STEPS = ['view', 'edit', 'sign', 'compress', 'merge', 'split', 'protect', 'page-numbers', 'watermark', 'pdf-to-word'];

function acceptsFile(tool: ToolDef, f: File) {
  const name = f.name.toLowerCase();
  return tool.accept.split(',').some((a) => a.startsWith('.') && name.endsWith(a.trim()));
}

export default function ToolPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const tool = toolById(id);
  if (!tool || !tool.api) {
    return <div className="center-msg"><h2>Tool not found</h2><Link to="/">Back to all tools</Link></div>;
  }
  // New key when the desktop app opens files into this tool, so they replace the current ones.
  const opened = (location.state as { opened?: number } | null)?.opened ?? '';
  return <ToolRunner key={`${tool.id}:${opened}`} tool={tool} />;
}

function ToolRunner({ tool }: { tool: ToolDef }) {
  const navigate = useNavigate();
  const [files, setFiles] = useState<File[]>(() => takeHandoff().filter((f) => acceptsFile(tool, f)));
  const [values, setValues] = useState(() => defaultValues(tool.options));
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState<number | null>(0);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState<string | undefined>();
  const { user } = useAuth();
  const [result, setResult] = useState<ToolResult | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => { getCapabilities().then(setCaps); }, []);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    document.title = `${tool.title} — Free online PDF tool | Docsmith`;
    const meta = document.querySelector('meta[name="description"]');
    const previous = meta?.getAttribute('content') ?? '';
    meta?.setAttribute('content', `${tool.description} Free, no sign-up, files deleted after processing.`);
    return () => { document.title = 'Docsmith — All-in-one PDF tools'; meta?.setAttribute('content', previous); };
  }, [tool.title, tool.description]);

  const addFiles = (more: File[]) => setFiles((cur) => (tool.multiple ? [...cur, ...more] : more.slice(0, 1)));
  const minFiles = tool.minFiles ?? 1;
  const off = unavailable(tool, caps);
  const onDevice = runsOnDevice(tool) && localSupports(tool.api, files, values);
  // Size limit of the visitor's plan (guest / free / pro), or the server's absolute limit.
  const planMb = caps?.plans ? caps.plans[user ? user.plan : 'anonymous'].max_mb : caps?.max_upload_mb;
  const tooBig = !onDevice && planMb !== undefined && files.reduce((s, f) => s + f.size, 0) > planMb * 1024 * 1024;

  const validation = useMemo(() => {
    if (files.length < minFiles) return `Add at least ${minFiles} files.`;
    for (const o of visibleOptions(tool.options, values)) {
      if (o.required && !String(values[o.name] ?? '').trim()) return `Please fill in “${o.label}”.`;
    }
    if (tool.id === 'protect' && values.password !== values.confirm) return 'The passwords don’t match.';
    if (tooBig) return `Files are larger than the ${planMb} MB limit of your plan.`;
    return '';
  }, [files, values, tool, minFiles, tooBig, planMb]);

  const start = async () => {
    if (validation) return;
    setStatus('working');
    setError('');
    setProgress(0);
    abort.current = new AbortController();
    const opts: Record<string, string | boolean> = { ...(tool.defaults ?? {}) };
    visibleOptions(tool.options, values).forEach((o) => { opts[o.name] = values[o.name]; });
    try {
      if (onDevice) setProgress(null);
      const res = onDevice
        ? await runLocalTool(tool.api!, files, opts)
        : await runTool(tool.api!, files, opts, setProgress, abort.current.signal);
      setResult(res);
      setStatus('done');
      downloadBlob(res.blob, res.filename);
    } catch (e) {
      if ((e as Error).name === 'AbortError') { setStatus('idle'); return; }
      setError((e as Error).message);
      setErrorCode(e instanceof ApiError ? e.code : undefined);
      setStatus('error');
    }
  };

  const reset = () => { setFiles([]); setResult(null); setStatus('idle'); setError(''); };

  const continueWith = (nextId: string) => {
    const next = toolById(nextId);
    if (!result || !next) return;
    setHandoff([new File([result.blob], result.filename, { type: 'application/pdf' })]);
    navigate(toolHref(next));
  };

  const header = (
    <div className="tool-head">
      <Link to="/" className="back"><ArrowLeft size={16} /> All tools</Link>
      <span className="card__icon" style={{ background: tool.color }}><tool.icon size={24} color="#fff" aria-hidden /></span>
      <h1>{tool.title}</h1>
      <p className="muted">{tool.description}</p>
      {onDevice && <span className="badge badge--ok">Works offline · runs on this device</span>}
    </div>
  );

  if (status === 'done' && result) {
    const isPdf = result.filename.toLowerCase().endsWith('.pdf');
    const saved = result.originalSize - result.blob.size;
    return (
      <div className="tool">
        {header}
        <div className="panel result">
          <CheckCircle2 size={44} className="ok" aria-hidden />
          <h2>Done! Your file is ready.</h2>
          <p className="muted">{result.filename} · {formatBytes(result.blob.size)}</p>
          {result.warning && (
            <div className="alert"><AlertCircle size={18} /><span>{result.warning} <Link to="/tool/ocr">Open the OCR tool</Link></span></div>
          )}
          {tool.id === 'compress' && (
            <p className="saving">
              {saved > 0
                ? <>Reduced by <b>{Math.round((saved / result.originalSize) * 100)}%</b> ({formatBytes(result.originalSize)} → {formatBytes(result.blob.size)})</>
                : 'This PDF is already well optimized — it could not be made smaller.'}
            </p>
          )}
          <div className="row">
            <button className="btn btn--primary btn--lg" onClick={() => downloadBlob(result.blob, result.filename)}><Download size={18} /> {isNative() ? 'Save / share' : 'Download again'}</button>
            <button className="btn" onClick={reset}><RotateCcw size={16} /> Start over</button>
          </div>
          {isPdf && (
            <div className="next">
              <span className="muted small">Continue with:</span>
              {NEXT_STEPS.filter((n) => n !== tool.id).slice(0, 7).map((n) => {
                const t = toolById(n)!;
                return <button key={n} className="chip" onClick={() => continueWith(n)}><t.icon size={14} /> {t.title}</button>;
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="tool">
      {header}
      {off && (
        <div className="alert"><AlertCircle size={18} />
          {off.startsWith('Needs a server')
            ? <span>This tool runs on a Docsmith server. <Link to="/settings">Set your server address in Settings</Link>.</span>
            : <span>This tool needs {tool.needs === 'office' ? 'LibreOffice' : tool.needs === 'ocr' ? 'Tesseract OCR' : 'Ghostscript'} on the server, which isn’t installed.</span>}
        </div>
      )}
      {!files.length ? (
        <FileDrop accept={tool.accept} multiple={tool.multiple} onFiles={addFiles} />
      ) : (
        <div className="workspace">
          <div className="panel">
            <h3 className="panel__title">{files.length} file{files.length > 1 ? 's' : ''} selected{tool.reorder && files.length > 1 ? ' — set the order' : ''}</h3>
            <FileList files={files} onChange={setFiles} reorder={tool.reorder} />
            {(tool.multiple || files.length === 0) && <FileDrop compact accept={tool.accept} multiple={tool.multiple} onFiles={addFiles} />}
          </div>
          <div className="panel side">
            {tool.options?.length ? <><h3 className="panel__title">Options</h3><OptionsForm options={tool.options} values={values} onChange={setValues} /></> : <p className="muted">No options needed — just press the button.</p>}
            {status === 'error' && <div className="alert alert--error"><AlertCircle size={18} /> {error}</div>}
            {(status === 'error' && (errorCode === 'daily_limit' || errorCode === 'file_too_large')) || (tooBig && accountsAvailable()) ? (
              <div className="upsell">
                {!user && <Link className="btn btn--sm" to={`/signup?next=${encodeURIComponent(`/tool/${tool.id}`)}`}>Create free account</Link>}
                {canPurchase() && user?.plan !== 'pro' && <Link className="btn btn--primary btn--sm" to="/pricing">See Pro</Link>}
              </div>
            ) : null}
            {validation && files.length > 0 && <p className="muted small">{validation}</p>}
            {status === 'working' ? (
              <div className="progress-box">
                <div className="progress"><div className={`progress__bar ${progress === null ? 'progress__bar--busy' : ''}`} style={{ width: `${(progress ?? 1) * 100}%` }} /></div>
                <span className="muted small"><Loader2 size={14} className="spin" /> {progress === null ? (onDevice ? 'Processing on this device…' : 'Processing… this can take a moment for large files.') : `Uploading… ${Math.round((progress ?? 0) * 100)}%`}</span>
                <button className="btn btn--ghost" onClick={() => abort.current?.abort()}>Cancel</button>
              </div>
            ) : (
              <button className="btn btn--primary btn--lg btn--block" disabled={Boolean(validation)} onClick={start}>{tool.actionLabel}</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
