import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronDown, ChevronUp, Download, FolderOpen, Maximize, Minus, PanelLeft, PenLine, Plus, Printer, RotateCw, Search, X,
} from 'lucide-react';
import 'pdfjs-dist/web/pdf_viewer.css';
import FileDrop from '../components/FileDrop';
import { isPasswordError, loadViewerModule, openPdf, renderThumb, type PDFDocumentProxy } from '../lib/pdfjs';
import { downloadBlob } from '../lib/format';
import { canPrint } from '../lib/platform';
import { setHandoff, takeHandoff } from '../lib/handoff';
import ToolHeader from '../components/ToolHeader';
import { toolById } from '../tools';

type ViewerMod = Awaited<ReturnType<typeof loadViewerModule>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export default function Viewer() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(() => takeHandoff()[0] ?? null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [needPassword, setNeedPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [sidebar, setSidebar] = useState(() => window.innerWidth > 800);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState({ current: 0, total: 0 });
  const [pageInput, setPageInput] = useState('1');
  const [hasForm, setHasForm] = useState(false);
  const [formDirty, setFormDirty] = useState(false);

  const container = useRef<HTMLDivElement>(null);
  const viewerEl = useRef<HTMLDivElement>(null);
  const viewer = useRef<Any>(null);
  const bus = useRef<Any>(null);
  const findInput = useRef<HTMLInputElement>(null);

  // Read the chosen file.
  useEffect(() => {
    if (!file) return;
    setError('');
    file.arrayBuffer().then((b) => setBytes(new Uint8Array(b)));
    document.title = `${file.name} — Docsmith`;
    return () => { document.title = 'Docsmith — All-in-one PDF tools'; };
  }, [file]);

  // Open with pdf.js.
  const load = useCallback(async (pw?: string) => {
    if (!bytes) return;
    try {
      const d = await openPdf(bytes, pw);
      setNeedPassword(false);
      setDoc(d);
      setFormDirty(false);
      d.getFieldObjects().then((f) => setHasForm(Boolean(f && Object.keys(f).length))).catch(() => setHasForm(false));
      d.annotationStorage.onSetModified = () => setFormDirty(true);
    } catch (e) {
      if (isPasswordError(e)) { setNeedPassword(true); if (pw) setError('Wrong password.'); return; }
      setError('This file could not be opened. It may be damaged or not a PDF.');
    }
  }, [bytes]);
  useEffect(() => { load(); }, [load]);

  // Set up the pdf.js viewer once a document is loaded.
  useEffect(() => {
    if (!doc || !container.current) return;
    let cancelled = false;
    let mod: ViewerMod;
    (async () => {
      mod = await loadViewerModule();
      if (cancelled) return;
      const eventBus = new mod.EventBus();
      const linkService = new mod.PDFLinkService({ eventBus });
      const findController = new mod.PDFFindController({ eventBus, linkService });
      const v = new mod.PDFViewer({
        container: container.current!, viewer: viewerEl.current!, eventBus, linkService, findController,
        removePageBorders: false,
      } as Any);
      linkService.setViewer(v);
      eventBus.on('pagesinit', () => { v.currentScaleValue = window.innerWidth < 800 ? 'page-width' : 'auto'; });
      eventBus.on('pagechanging', (e: Any) => { setPage(e.pageNumber); setPageInput(String(e.pageNumber)); });
      eventBus.on('scalechanging', (e: Any) => setScale(e.scale));
      eventBus.on('updatefindmatchescount', (e: Any) => setMatches(e.matchesCount));
      eventBus.on('updatefindcontrolstate', (e: Any) => e.matchesCount && setMatches(e.matchesCount));
      v.setDocument(doc);
      linkService.setDocument(doc);
      viewer.current = v;
      bus.current = eventBus;
    })();
    return () => { cancelled = true; viewer.current?.setDocument(null); viewer.current = null; };
  }, [doc]);

  // Thumbnails, rendered lazily one after another.
  useEffect(() => {
    if (!doc || !sidebar) return;
    let stop = false;
    (async () => {
      const out: string[] = [];
      for (let i = 1; i <= doc.numPages && !stop; i++) {
        try { out.push(await renderThumb(doc, i, 120)); } catch { out.push(''); }
        if (i % 4 === 0 || i === doc.numPages) setThumbs([...out]);
      }
    })();
    return () => { stop = true; };
  }, [doc, sidebar]);

  const find = (findPrevious = false, again = true) => {
    bus.current?.dispatch('find', { source: null, type: again ? 'again' : '', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious, matchDiacritics: false });
  };
  useEffect(() => { if (query) find(false, false); else setMatches({ current: 0, total: 0 }); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f' && doc) { e.preventDefault(); setFindOpen(true); setTimeout(() => findInput.current?.select(), 0); }
      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) { e.preventDefault(); zoom(1.2); }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); zoom(1 / 1.2); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc]);

  const zoom = (f: number) => { if (viewer.current) viewer.current.currentScale = Math.min(5, Math.max(0.25, viewer.current.currentScale * f)); };
  const goTo = (n: number) => { if (viewer.current && doc) viewer.current.currentPageNumber = Math.min(doc.numPages, Math.max(1, n)); };
  const rotate = () => { if (viewer.current) viewer.current.pagesRotation = (viewer.current.pagesRotation + 90) % 360; };

  const print = () => {
    if (!bytes) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    frame.src = url;
    frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); };
    document.body.appendChild(frame);
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000);
  };

  /** The file as it is now: with typed-in form values if the user filled the form. */
  const currentFile = async (): Promise<File> => {
    if (!file) throw new Error('No file');
    if (doc && formDirty) {
      const data = await doc.saveDocument();
      return new File([data], file.name.replace(/(\.pdf)?$/i, '_filled.pdf'), { type: 'application/pdf' });
    }
    return file;
  };
  const download = async () => { const f = await currentFile(); downloadBlob(f, f.name); };
  const openIn = async (route: string) => { if (file) { setHandoff([await currentFile()]); navigate(route); } };
  const close = () => { setHasForm(false); setFormDirty(false); setFile(null); setBytes(null); setDoc(null); setThumbs([]); setQuery(''); setFindOpen(false); };

  if (!file) {
    return (
      <div className="tool">
        <ToolHeader tool={toolById('view')!} description="Open a PDF to read, search and print it. Nothing is uploaded." />
        <FileDrop accept=".pdf,application/pdf" onFiles={(f) => setFile(f[0])} />
      </div>
    );
  }

  return (
    <div className="viewer">
      <div className="toolbar">
        <button className="icon-btn" title="Toggle thumbnails" onClick={() => setSidebar((s) => !s)}><PanelLeft size={18} /></button>
        <span className="toolbar__name" title={file.name}>{file.name}</span>
        <div className="toolbar__group">
          <button className="icon-btn" title="Previous page" onClick={() => goTo(page - 1)}><ChevronUp size={18} /></button>
          <input className="page-input" inputMode="numeric" value={pageInput} aria-label="Page number"
            onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => { if (e.key === 'Enter') goTo(Number(pageInput) || page); }}
            onBlur={() => { if (Number(pageInput)) goTo(Number(pageInput)); else setPageInput(String(page)); }} />
          <span className="muted small">/ {doc?.numPages ?? '–'}</span>
          <button className="icon-btn" title="Next page" onClick={() => goTo(page + 1)}><ChevronDown size={18} /></button>
        </div>
        <div className="toolbar__group">
          <button className="icon-btn" title="Zoom out" onClick={() => zoom(1 / 1.2)}><Minus size={18} /></button>
          <span className="small zoom-label">{Math.round(scale * 100)}%</span>
          <button className="icon-btn" title="Zoom in" onClick={() => zoom(1.2)}><Plus size={18} /></button>
          <button className="icon-btn" title="Fit width" onClick={() => { if (viewer.current) viewer.current.currentScaleValue = 'page-width'; }}><Maximize size={18} /></button>
          <button className="icon-btn hide-sm" title="Rotate view" onClick={rotate}><RotateCw size={18} /></button>
        </div>
        <div className="toolbar__group">
          <button className="icon-btn" title="Search (Ctrl+F)" onClick={() => { setFindOpen((o) => !o); setTimeout(() => findInput.current?.focus(), 0); }}><Search size={18} /></button>
          {canPrint() && <button className="icon-btn hide-sm" title="Print" onClick={print}><Printer size={18} /></button>}
          <button className="icon-btn" title={formDirty ? 'Save filled form' : 'Download'} onClick={download}><Download size={18} /></button>
          <button className="btn btn--sm hide-sm" onClick={() => openIn('/edit')}><PenLine size={15} /> Edit</button>
          <button className="icon-btn" title="Open another file" onClick={close}><FolderOpen size={18} /></button>
        </div>
      </div>

      {hasForm && (
        <div className="formbar">
          <span>This PDF has fillable fields — click a field to type.</span>
          <button className="btn btn--primary btn--sm" disabled={!formDirty} onClick={download}><Download size={15} /> Save filled form</button>
        </div>
      )}

      {findOpen && (
        <div className="findbar">
          <input ref={findInput} autoFocus value={query} placeholder="Find in document" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') find(e.shiftKey); if (e.key === 'Escape') setFindOpen(false); }} />
          <span className="muted small">{query ? `${matches.current || 0} of ${matches.total}` : ''}</span>
          <button className="icon-btn" title="Previous match" onClick={() => find(true)}><ChevronUp size={16} /></button>
          <button className="icon-btn" title="Next match" onClick={() => find(false)}><ChevronDown size={16} /></button>
          <button className="icon-btn" title="Close search" onClick={() => { setFindOpen(false); setQuery(''); }}><X size={16} /></button>
        </div>
      )}

      <div className="viewer__body">
        {sidebar && doc && (
          <aside className="thumbs">
            {Array.from({ length: doc.numPages }, (_, i) => (
              <button key={i} className={`thumb ${page === i + 1 ? 'thumb--on' : ''}`} onClick={() => goTo(i + 1)}>
                {thumbs[i] ? <img src={thumbs[i]} alt={`Page ${i + 1}`} /> : <span className="thumb__ph" />}
                <span className="small">{i + 1}</span>
              </button>
            ))}
          </aside>
        )}
        <div className="viewer__stage">
          {needPassword ? (
            <form className="panel pw" onSubmit={(e) => { e.preventDefault(); load(password); }}>
              <h3>This PDF is password protected</h3>
              <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" />
              {error && <p className="error small">{error}</p>}
              <button className="btn btn--primary">Open</button>
            </form>
          ) : error ? (
            <div className="center-msg"><p className="error">{error}</p><button className="btn" onClick={close}>Open another file</button></div>
          ) : null}
          <div ref={container} className="pdf-container">
            <div ref={viewerEl} className="pdfViewer" />
          </div>
        </div>
      </div>
    </div>
  );
}
