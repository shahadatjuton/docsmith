import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, CheckCircle2, Copy, Download, Loader2, RotateCcw, WifiOff } from 'lucide-react';
import FileDrop from '../components/FileDrop';
import FileList from '../components/FileList';
import ToolHeader from '../components/ToolHeader';
import CameraButton from '../components/CameraButton';
import OptionsForm, { defaultValues, visibleOptions } from '../components/OptionsForm';
import { acceptLabel, acceptsFile, toneOf, toolById, type ToolDef } from '../tools';
import { getCapabilities, runTool, type Capabilities, type ToolResult } from '../lib/api';
import { downloadBlob, formatBytes } from '../lib/format';
import { isDesktop, isNative } from '../lib/platform';
import { setHandoff, takeHandoff } from '../lib/handoff';
import { runsOnDevice, toolHref, unavailable } from './Home';
import { localSupports, runLocalTool } from '../lib/localTools';
import { ApiError, accountsAvailable, canPurchase, useAuth } from '../lib/auth';
import { renderMarkdown } from '../lib/markdown';

type Status = 'idle' | 'working' | 'done' | 'error';

/** Text results (summaries, Markdown, extracted text) are shown on the page, not only downloaded. */
function TextPreview({ blob, filename }: { blob: Blob; filename: string }) {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { blob.text().then(setText); }, [blob]);
  if (text === null) return null;
  const isMd = /\.(md|markdown)$/i.test(filename);
  const copy = async () => { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <div className="preview">
      <div className="preview__bar">
        <span className="muted small">Preview</span>
        <button className="btn btn--sm" onClick={copy}>{copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy text</>}</button>
      </div>
      {isMd
        ? <div className="preview__body prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
        : <pre className="preview__body">{text}</pre>}
    </div>
  );
}

const NEXT_STEPS = ['view', 'edit', 'sign', 'compress', 'merge', 'split', 'protect', 'page-numbers', 'watermark', 'pdf-to-word'];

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
    if (off) return off.startsWith('Needs a server') ? off : 'This tool isn’t available here yet (see the note above).';
    if (files.length < minFiles) return `Add at least ${minFiles} files.`;
    for (const o of visibleOptions(tool.options, values)) {
      if (o.required && !String(values[o.name] ?? '').trim()) return `Please fill in “${o.label}”.`;
    }
    if (tool.id === 'protect' && values.password !== values.confirm) return 'The passwords don’t match.';
    if (tooBig) return `Files are larger than the ${planMb} MB limit of your plan.`;
    return '';
  }, [off, files, values, tool, minFiles, tooBig, planMb]);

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
    <ToolHeader tool={tool}>
      {onDevice && <span className="badge badge--ok"><WifiOff size={13} aria-hidden /> Works offline on this device</span>}
    </ToolHeader>
  );

  if (status === 'done' && result) {
    const isPdf = result.filename.toLowerCase().endsWith('.pdf');
    const saved = result.originalSize - result.blob.size;
    return (
      <div className="tool" style={{ '--tone': toneOf(tool) } as CSSProperties}>
        {header}
        <div className="panel result">
          <CheckCircle2 size={40} className="result__check" aria-hidden />
          <h2>Your file is ready</h2>
          <p className="result__file"><b>{result.filename}</b><span className="muted"> · {formatBytes(result.blob.size)}</span></p>
          {/\.(md|markdown|txt)$/i.test(result.filename) && result.blob.size < 400_000 && <TextPreview blob={result.blob} filename={result.filename} />}
          {result.warning && (
            <div className="alert"><AlertCircle size={18} /><span>{result.warning} <Link to="/tool/ocr">Open the OCR tool</Link></span></div>
          )}
          {(tool.id === 'compress' || tool.id === 'compress-image') && (
            saved > 0 ? (
              <div className="saving" aria-label={`Reduced from ${formatBytes(result.originalSize)} to ${formatBytes(result.blob.size)}`}>
                <div className="saving__row"><span>Before</span><span className="saving__bar"><i style={{ width: '100%' }} /></span><span>{formatBytes(result.originalSize)}</span></div>
                <div className="saving__row saving__row--after"><span>After</span><span className="saving__bar"><i style={{ width: `${Math.max(2, (result.blob.size / result.originalSize) * 100)}%` }} /></span><span>{formatBytes(result.blob.size)}</span></div>
                <p><b>{Math.round((saved / result.originalSize) * 100)}% smaller</b></p>
              </div>
            ) : <p className="muted">This file is already well optimized, so it couldn’t be made smaller.</p>
          )}
          <div className="row">
            <button className="btn btn--primary btn--lg" onClick={() => downloadBlob(result.blob, result.filename)}><Download size={18} /> {isNative() ? 'Save / share' : 'Download again'}</button>
            <button className="btn btn--lg" onClick={reset}><RotateCcw size={16} /> Start over</button>
          </div>
          {isPdf && (
            <div className="next">
              <span className="next__label">Continue with</span>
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
    <div className="tool" style={{ '--tone': toneOf(tool) } as CSSProperties}>
      {header}
      {off && (
        <div className="alert"><AlertCircle size={18} />
          {off.startsWith('Needs a server')
            ? <span>This tool runs on a Docsmith server. <Link to="/settings">Set your server address in Settings</Link>.</span>
            : tool.needs === 'ai'
              ? <span>AI features aren’t set up on this server. The owner can enable them by adding an Anthropic API key{isDesktop() ? ' in Settings' : ''}.</span>
              : <span>This tool needs {tool.needs === 'office' ? 'LibreOffice' : tool.needs === 'ocr' ? 'Tesseract OCR' : 'Ghostscript'} on the server, which isn’t installed.</span>}
        </div>
      )}
      {!files.length ? (
        <>
          <FileDrop accept={tool.accept} multiple={tool.multiple} onFiles={addFiles}
            hint={`${acceptLabel(tool)}${tool.minFiles ? ` · at least ${tool.minFiles} files` : ''}`} />
          {tool.camera && <div className="camera-row"><span className="muted">or</span><CameraButton large onFiles={addFiles} /></div>}
        </>
      ) : (
        <div className="workspace">
          <div className="panel">
            <div className="panel__head">
              <h2 className="panel__title">{files.length} file{files.length > 1 ? 's' : ''}</h2>
              {tool.reorder && files.length > 1 && <span className="muted small">Use the arrows to set the order</span>}
            </div>
            <FileList files={files} onChange={setFiles} reorder={tool.reorder} />
            {(tool.multiple || files.length === 0) && <FileDrop compact accept={tool.accept} multiple={tool.multiple} onFiles={addFiles} />}
            {tool.camera && <div className="camera-row camera-row--compact"><CameraButton label="Photograph another page" onFiles={addFiles} /></div>}
          </div>
          <div className="panel side">
            {tool.options?.length ? <><h2 className="panel__title">Options</h2><OptionsForm options={tool.options} values={values} onChange={setValues} /></> : <p className="muted">No options needed. Just press the button.</p>}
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
              <button className="btn btn--primary btn--lg btn--block side__action" disabled={Boolean(validation)} onClick={start}>{tool.actionLabel}<ArrowRight size={18} aria-hidden /></button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
