import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Circle, Download, Eraser, FolderOpen, Highlighter, ImagePlus, Loader2, Minus, MousePointer2, Pencil, Plus,
  Signature, Square, Trash2, Type, Undo2,
} from 'lucide-react';
import FileDrop from '../components/FileDrop';
import SignatureModal, { fileToAsset, type ImageAsset } from '../components/SignatureModal';
import { isPasswordError, openPdf, type PageViewport, type PDFDocumentProxy } from '../lib/pdfjs';
import { exportEdits, FONT_CSS, LINE_HEIGHT, type El, type ElType, type FontKey } from '../lib/exportEdits';
import { baseName, downloadBlob, uid } from '../lib/format';
import { takeHandoff } from '../lib/handoff';

type Tool = 'select' | 'text' | 'whiteout' | 'highlight' | 'rect' | 'ellipse' | 'draw' | 'place';

interface Style { color: string; opacity: number; strokeWidth: number; fontSize: number; font: FontKey; bold: boolean; filled: boolean }

const TOOL_DEFAULTS: Partial<Record<ElType, Partial<Style>>> = {
  whiteout: { color: '#ffffff', opacity: 1 },
  highlight: { color: '#fde047', opacity: 0.4 },
};

const TOOLBAR: { id: Tool; label: string; icon: typeof Type }[] = [
  { id: 'select', label: 'Select / move', icon: MousePointer2 },
  { id: 'text', label: 'Add text', icon: Type },
  { id: 'whiteout', label: 'White-out (cover content)', icon: Eraser },
  { id: 'highlight', label: 'Highlight', icon: Highlighter },
  { id: 'rect', label: 'Rectangle', icon: Square },
  { id: 'ellipse', label: 'Ellipse', icon: Circle },
  { id: 'draw', label: 'Freehand drawing', icon: Pencil },
];

type Action =
  | { kind: 'create'; page: number; x0: number; y0: number; id: string; overlay: HTMLElement }
  | { kind: 'draw'; page: number; id: string; overlay: HTMLElement }
  | { kind: 'move'; id: string; x0: number; y0: number; orig: El; moved: boolean }
  | { kind: 'resize'; id: string; x0: number; y0: number; orig: El };

function bbox(points: [number, number][]) {
  const xs = points.map((p) => p[0]); const ys = points.map((p) => p[1]);
  const x = Math.min(...xs); const y = Math.min(...ys);
  return { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) };
}

export default function Editor({ mode }: { mode: 'edit' | 'sign' }) {
  const [file, setFile] = useState<File | null>(() => takeHandoff()[0] ?? null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [viewports, setViewports] = useState<PageViewport[]>([]);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>('select');
  const [elements, setElements] = useState<El[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [style, setStyle] = useState<Style>({ color: '#111827', opacity: 1, strokeWidth: 2, fontSize: 14, font: 'helv', bold: false, filled: false });
  const [pending, setPending] = useState<ImageAsset | null>(null);
  const [sigOpen, setSigOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const history = useRef<El[][]>([]);
  const action = useRef<Action | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const elementsRef = useRef(elements);
  elementsRef.current = elements;

  // ------------------------------------------------------------------ loading
  useEffect(() => {
    if (!file) return;
    file.arrayBuffer().then((b) => setBytes(new Uint8Array(b)));
  }, [file]);

  useEffect(() => {
    if (!bytes) return;
    let cancelled = false;
    (async () => {
      try {
        const d = await openPdf(bytes);
        const vps: PageViewport[] = [];
        for (let i = 1; i <= d.numPages; i++) vps.push((await d.getPage(i)).getViewport({ scale: 1 }));
        if (cancelled) return;
        const maxW = Math.max(...vps.map((v) => v.width));
        const avail = (stage.current?.clientWidth ?? window.innerWidth) - 48;
        setZoom(Math.max(0.4, Math.min(1.5, avail / maxW)));
        setViewports(vps);
        setDoc(d);
        if (mode === 'sign') setSigOpen(true);
      } catch (e) {
        setError(isPasswordError(e) ? 'This PDF is password protected. Unlock it first with the “Unlock PDF” tool.' : 'This file could not be opened.');
      }
    })();
    return () => { cancelled = true; };
  }, [bytes, mode]);

  // ------------------------------------------------------------------ state helpers
  const pushHistory = useCallback(() => {
    history.current.push(elementsRef.current);
    if (history.current.length > 100) history.current.shift();
  }, []);
  const update = (id: string, patch: Partial<El>) => setElements((els) => els.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  const remove = (id: string) => { pushHistory(); setElements((els) => els.filter((e) => e.id !== id)); setSelected(null); setEditing(null); };
  const undo = () => { const prev = history.current.pop(); if (prev) { setElements(prev); setSelected(null); setEditing(null); } };

  const sel = elements.find((e) => e.id === selected) ?? null;

  const applyStyle = (patch: Partial<Style>) => {
    setStyle((s) => ({ ...s, ...patch }));
    if (sel) {
      pushHistory();
      const p: Partial<El> = { ...patch };
      if (sel.type === 'text' && patch.fontSize) {
        p.fontSize = patch.fontSize;
      }
      update(sel.id, p);
    }
  };

  // ------------------------------------------------------------------ keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = editing || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !typing) { e.preventDefault(); remove(selected); }
      if (e.key === 'Escape') { setEditing(null); setSelected(null); setTool('select'); setPending(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------------ pointer handling
  const pointIn = (overlay: HTMLElement, e: { clientX: number; clientY: number }) => {
    const r = overlay.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom] as [number, number];
  };

  const newEl = (page: number, type: ElType, x: number, y: number, extra: Partial<El> = {}): El => {
    const d = TOOL_DEFAULTS[type] ?? {};
    return {
      id: uid(), page, type, x, y, w: 0, h: 0,
      color: d.color ?? style.color, opacity: d.opacity ?? style.opacity, strokeWidth: style.strokeWidth,
      filled: style.filled, ...extra,
    };
  };

  const onPagePointerDown = (page: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const overlay = e.currentTarget;
    const [x, y] = pointIn(overlay, e);
    if (editing) { setEditing(null); }
    if (tool === 'select') { setSelected(null); return; }
    e.preventDefault();
    pushHistory();

    if (tool === 'text') {
      const el = newEl(page, 'text', x, y - style.fontSize * 0.6, { text: '', fontSize: style.fontSize, font: style.font, bold: style.bold, w: 10, h: style.fontSize * LINE_HEIGHT });
      setElements((els) => [...els, el]);
      setSelected(el.id);
      setEditing(el.id);
      setTool('select');
      return;
    }
    if (tool === 'place' && pending) {
      const k = Math.min(1, 180 / pending.w, 120 / pending.h);
      const w = pending.w * k; const h = pending.h * k;
      const el = newEl(page, 'image', x - w / 2, y - h / 2, { w, h, src: pending.src, mime: pending.mime, opacity: 1 });
      setElements((els) => [...els, el]);
      setSelected(el.id);
      setPending(null);
      setTool('select');
      return;
    }
    if (tool === 'draw') {
      const el = newEl(page, 'draw', x, y, { points: [[x, y]], w: 1, h: 1 });
      setElements((els) => [...els, el]);
      action.current = { kind: 'draw', page, id: el.id, overlay };
    } else {
      const el = newEl(page, tool as ElType, x, y);
      setElements((els) => [...els, el]);
      action.current = { kind: 'create', page, x0: x, y0: y, id: el.id, overlay };
    }
    overlay.setPointerCapture(e.pointerId);
  };

  const onElementPointerDown = (el: El, e: React.PointerEvent, handle = false) => {
    if (e.button !== 0) return;
    if (tool !== 'select' || editing === el.id) return;
    e.stopPropagation();
    e.preventDefault();
    if (editing) setEditing(null);
    setSelected(el.id);
    pushHistory();
    action.current = handle
      ? { kind: 'resize', id: el.id, x0: e.clientX, y0: e.clientY, orig: el }
      : { kind: 'move', id: el.id, x0: e.clientX, y0: e.clientY, orig: el, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const a = action.current;
    if (!a) return;
    if (a.kind === 'create') {
      const [x, y] = pointIn(a.overlay, e);
      update(a.id, { x: Math.min(x, a.x0), y: Math.min(y, a.y0), w: Math.abs(x - a.x0), h: Math.abs(y - a.y0) });
    } else if (a.kind === 'draw') {
      const p = pointIn(a.overlay, e);
      setElements((els) => els.map((el) => {
        if (el.id !== a.id) return el;
        const points = [...(el.points ?? []), p];
        return { ...el, points, ...bbox(points) };
      }));
    } else if (a.kind === 'move') {
      const dx = (e.clientX - a.x0) / zoom; const dy = (e.clientY - a.y0) / zoom;
      if (Math.abs(dx) + Math.abs(dy) > 1) a.moved = true;
      const o = a.orig;
      update(a.id, { x: o.x + dx, y: o.y + dy, ...(o.points ? { points: o.points.map(([px, py]) => [px + dx, py + dy] as [number, number]) } : {}) });
    } else if (a.kind === 'resize') {
      const o = a.orig;
      const dx = (e.clientX - a.x0) / zoom; const dy = (e.clientY - a.y0) / zoom;
      if (o.type === 'text') {
        const k = Math.max(0.2, (o.h + dy) / o.h);
        update(a.id, { fontSize: Math.max(4, Math.round((o.fontSize ?? 14) * k * 2) / 2) });
      } else if (o.type === 'image') {
        const w = Math.max(10, o.w + dx);
        update(a.id, { w, h: (w * o.h) / o.w });
      } else {
        const w = Math.max(4, o.w + dx); const h = Math.max(4, o.h + dy);
        const patch: Partial<El> = { w, h };
        if (o.points) patch.points = o.points.map(([px, py]) => [o.x + ((px - o.x) * w) / o.w, o.y + ((py - o.y) * h) / o.h]);
        update(a.id, patch);
      }
    }
  };

  const onPointerUp = () => {
    const a = action.current;
    action.current = null;
    if (!a) return;
    if (a.kind === 'create') {
      // Read the latest state (pointer events can arrive faster than React renders).
      setElements((els) => els.map((el) => {
        if (el.id !== a.id || el.w >= 4 || el.h >= 4) return el;
        // A click instead of a drag: use a sensible default size.
        const size = el.type === 'highlight' ? { w: 120, h: 16 } : { w: 120, h: 60 };
        return { ...el, ...size, x: el.x - size.w / 2, y: el.y - size.h / 2 };
      }));
      setSelected(a.id);
      setTool('select');
    } else if (a.kind === 'move' && !a.moved) {
      history.current.pop(); // a plain click shouldn't create an undo step
    }
  };

  // ------------------------------------------------------------------ images
  const addImageFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      setPending(await fileToAsset(f));
      setTool('place');
    } catch {
      setError('That image could not be loaded.');
    }
  };

  // ------------------------------------------------------------------ save
  const save = async () => {
    if (!bytes || !file) return;
    setSaving(true);
    setError('');
    try {
      const out = await exportEdits(bytes, elements, viewports);
      downloadBlob(new Blob([out], { type: 'application/pdf' }), `${baseName(file.name)}_${mode === 'sign' ? 'signed' : 'edited'}.pdf`);
    } catch (e) {
      setError((e as Error).message || 'Saving failed.');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (elements.length && !window.confirm('Discard your changes and open another file?')) return;
    setFile(null); setBytes(null); setDoc(null); setViewports([]); setElements([]); history.current = []; setError('');
  };

  // ------------------------------------------------------------------ render
  if (!file) {
    return (
      <div className="tool">
        <div className="tool-head">
          <h1>{mode === 'sign' ? 'Sign PDF' : 'Edit PDF'}</h1>
          <p className="muted">{mode === 'sign' ? 'Create your signature and place it on the document.' : 'Add text, images, shapes, highlights and drawings.'} Everything happens in your browser — your file is never uploaded.</p>
        </div>
        <FileDrop accept=".pdf,application/pdf" onFiles={(f) => setFile(f[0])} />
      </div>
    );
  }

  const showStyle = sel ?? (tool !== 'select' && tool !== 'place' ? { type: tool } : null);
  const t = showStyle?.type;

  return (
    <div className="editor">
      <div className="toolbar">
        <span className="toolbar__name" title={file.name}>{file.name}</span>
        <div className="toolbar__group tools">
          {TOOLBAR.map((b) => (
            <button key={b.id} className={`icon-btn ${tool === b.id ? 'icon-btn--on' : ''}`} title={b.label} aria-label={b.label} aria-pressed={tool === b.id}
              onClick={() => { setTool(b.id); setSelected(null); setEditing(null); setPending(null); }}>
              <b.icon size={18} />
            </button>
          ))}
          <button className="icon-btn" title="Add image" aria-label="Add image" onClick={() => imageInput.current?.click()}><ImagePlus size={18} /></button>
          <button className={`btn btn--sm ${mode === 'sign' ? 'btn--accent' : ''}`} onClick={() => setSigOpen(true)}><Signature size={16} /> Sign</button>
          <input ref={imageInput} type="file" accept="image/*" hidden onChange={(e) => { addImageFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <div className="toolbar__group">
          <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!history.current.length} onClick={undo}><Undo2 size={18} /></button>
          <button className="icon-btn" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.3, z / 1.2))}><Minus size={18} /></button>
          <span className="small zoom-label">{Math.round(zoom * 100)}%</span>
          <button className="icon-btn" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, z * 1.2))}><Plus size={18} /></button>
          <button className="icon-btn" title="Open another file" aria-label="Open another file" onClick={close}><FolderOpen size={18} /></button>
          <button className="btn btn--primary btn--sm" onClick={save} disabled={saving || !doc}>
            {saving ? <Loader2 size={16} className="spin" /> : <Download size={16} />} Save & download
          </button>
        </div>
      </div>

      <div className="stylebar">
        {!showStyle && <span className="muted small">{tool === 'place' ? 'Click on a page to place it. Press Esc to cancel.' : 'Pick a tool above, or click an item on the page to change it. Double-click text to edit it.'}</span>}
        {showStyle && (<>
          {t !== 'image' && (
            <label className="stylebar__item">Color <input type="color" value={sel?.color ?? (TOOL_DEFAULTS[t as ElType]?.color ?? style.color)} onChange={(e) => applyStyle({ color: e.target.value })} /></label>
          )}
          {t === 'text' && (
            <>
              <label className="stylebar__item">Font
                <select value={sel?.font ?? style.font} onChange={(e) => applyStyle({ font: e.target.value as FontKey })}>
                  <option value="helv">Helvetica</option><option value="times">Times</option><option value="courier">Courier</option>
                </select>
              </label>
              <label className="stylebar__item">Size <input type="number" min={4} max={200} value={sel?.fontSize ?? style.fontSize} onChange={(e) => applyStyle({ fontSize: Number(e.target.value) || 12 })} /></label>
              <label className="stylebar__item check"><input type="checkbox" checked={sel?.bold ?? style.bold} onChange={(e) => applyStyle({ bold: e.target.checked })} /> Bold</label>
            </>
          )}
          {(t === 'rect' || t === 'ellipse' || t === 'draw') && (
            <label className="stylebar__item">Line <input type="range" min={0.5} max={20} step={0.5} value={sel?.strokeWidth ?? style.strokeWidth} onChange={(e) => applyStyle({ strokeWidth: Number(e.target.value) })} /></label>
          )}
          {(t === 'rect' || t === 'ellipse') && (
            <label className="stylebar__item check"><input type="checkbox" checked={sel?.filled ?? style.filled} onChange={(e) => applyStyle({ filled: e.target.checked })} /> Filled</label>
          )}
          <label className="stylebar__item">Opacity <input type="range" min={0.1} max={1} step={0.05} value={sel?.opacity ?? (TOOL_DEFAULTS[t as ElType]?.opacity ?? style.opacity)} onChange={(e) => applyStyle({ opacity: Number(e.target.value) })} /></label>
          {sel && <button className="btn btn--sm btn--ghost" onClick={() => remove(sel.id)}><Trash2 size={15} /> Delete</button>}
        </>)}
      </div>

      {error && <div className="alert alert--error editor__error">{error}<button className="icon-btn" onClick={() => setError('')}>×</button></div>}

      <div ref={stage} className={`editor__stage tool-${tool}`} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        {!doc && !error && <div className="center-msg"><Loader2 className="spin" /> Loading…</div>}
        {doc && viewports.map((vp, i) => (
          <div key={i} className="epage" style={{ width: vp.width * zoom, height: vp.height * zoom }}>
            <PageCanvas doc={doc} index={i} zoom={zoom} />
            <div className="epage__overlay" onPointerDown={(e) => onPagePointerDown(i, e)}>
              {elements.filter((el) => el.page === i).map((el) => (
                <ElementView key={el.id} el={el} zoom={zoom} selected={el.id === selected} editing={el.id === editing}
                  onPointerDown={onElementPointerDown}
                  onDoubleClick={() => { if (el.type === 'text') { setSelected(el.id); setEditing(el.id); } }}
                  onText={(text) => update(el.id, { text })}
                  onSize={(w, h) => update(el.id, { w, h })}
                  onBlurEmpty={() => { setElements((els) => els.filter((x) => x.id !== el.id)); setEditing(null); }}
                />
              ))}
            </div>
            <span className="epage__num">{i + 1}</span>
          </div>
        ))}
      </div>

      {sigOpen && (
        <SignatureModal onClose={() => setSigOpen(false)} onDone={(a) => { setSigOpen(false); setPending(a); setTool('place'); }} />
      )}
    </div>
  );
}

function PageCanvas({ doc, index, zoom }: { doc: PDFDocumentProxy; index: number; zoom: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = canvas.current!;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let cancelled = false;
    (async () => {
      const page = await doc.getPage(index + 1);
      if (cancelled) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: zoom * dpr });
      const off = document.createElement('canvas');
      off.width = Math.ceil(vp.width); off.height = Math.ceil(vp.height);
      task = page.render({ canvasContext: off.getContext('2d')!, viewport: vp });
      try {
        await task.promise;
        const c = canvas.current;
        if (!c || cancelled) return;
        c.width = off.width; c.height = off.height;
        c.getContext('2d')!.drawImage(off, 0, 0);
      } catch { /* cancelled */ }
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [visible, zoom, doc, index]);

  return <canvas ref={canvas} className="epage__canvas" />;
}

interface ElProps {
  el: El; zoom: number; selected: boolean; editing: boolean;
  onPointerDown: (el: El, e: React.PointerEvent, handle?: boolean) => void;
  onDoubleClick: () => void;
  onText: (t: string) => void;
  onSize: (w: number, h: number) => void;
  onBlurEmpty: () => void;
}

function ElementView({ el, zoom, selected, editing, onPointerDown, onDoubleClick, onText, onSize, onBlurEmpty }: ElProps) {
  const textRef = useRef<HTMLDivElement>(null);
  const z = zoom;

  // Set initial text once; afterwards the contentEditable owns its content.
  useLayoutEffect(() => {
    if (el.type === 'text' && textRef.current) textRef.current.innerText = el.text ?? '';
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (editing && textRef.current) {
      const n = textRef.current;
      n.focus();
      const r = document.createRange(); r.selectNodeContents(n); r.collapse(false);
      const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r);
    }
  }, [editing]);

  // Keep the text box size in sync for selection outlines / resize maths.
  useLayoutEffect(() => {
    if (el.type !== 'text' || !textRef.current) return;
    const w = textRef.current.offsetWidth / z; const h = textRef.current.offsetHeight / z;
    if (Math.abs(w - el.w) > 0.5 || Math.abs(h - el.h) > 0.5) onSize(w, h);
  });

  const common: React.CSSProperties = { left: el.x * z, top: el.y * z };
  const handle = selected && !editing && (
    <span className="handle" onPointerDown={(e) => onPointerDown(el, e, true)} />
  );

  if (el.type === 'text') {
    return (
      <div className={`el el--text ${selected ? 'el--sel' : ''} ${editing ? 'el--editing' : ''}`} style={common}
        onPointerDown={(e) => onPointerDown(el, e)} onDoubleClick={onDoubleClick}>
        <div
          ref={textRef}
          className="el__text"
          contentEditable={editing}
          suppressContentEditableWarning
          spellCheck={false}
          style={{ fontSize: (el.fontSize ?? 14) * z, color: el.color, opacity: el.opacity, fontFamily: FONT_CSS[el.font ?? 'helv'], fontWeight: el.bold ? 700 : 400, lineHeight: LINE_HEIGHT }}
          onInput={(e) => onText((e.target as HTMLDivElement).innerText)}
          onBlur={(e) => { if (!(e.target as HTMLDivElement).innerText.trim()) onBlurEmpty(); }}
          onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }}
          data-placeholder="Type here"
        />
        {handle}
      </div>
    );
  }

  const box: React.CSSProperties = { ...common, width: el.w * z, height: el.h * z };
  let inner: React.ReactNode = null;
  let cls = '';
  let st: React.CSSProperties = {};
  switch (el.type) {
    case 'whiteout': st = { background: el.color, opacity: el.opacity }; cls = 'el--whiteout'; break;
    case 'highlight': st = { background: el.color, opacity: el.opacity, mixBlendMode: 'multiply' }; break;
    case 'rect':
    case 'ellipse':
      st = { border: `${el.strokeWidth * z}px solid ${el.color}`, opacity: el.opacity, borderRadius: el.type === 'ellipse' ? '50%' : 0, background: el.filled ? el.color : 'transparent' };
      break;
    case 'image': inner = <img src={el.src} alt="" draggable={false} style={{ opacity: el.opacity }} />; break;
    case 'draw': {
      const pts = (el.points ?? []).map(([x, y]) => `${(x - el.x) * z},${(y - el.y) * z}`).join(' ');
      inner = (
        <svg width={Math.max(1, el.w * z)} height={Math.max(1, el.h * z)} style={{ overflow: 'visible', opacity: el.opacity }}>
          <polyline points={pts} fill="none" stroke={el.color} strokeWidth={el.strokeWidth * z} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
      break;
    }
  }
  return (
    <div className={`el ${cls} ${selected ? 'el--sel' : ''}`} style={box}
      onPointerDown={(e) => onPointerDown(el, e)}>
      {inner ?? <div className="el__fill" style={st} />}
      {handle}
    </div>
  );
}
