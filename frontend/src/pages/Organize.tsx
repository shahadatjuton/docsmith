import { useEffect, useRef, useState } from 'react';
import { degrees, PDFDocument } from 'pdf-lib';
import { ArrowLeft, ArrowRight, Copy, Download, FilePlus2, FileX, Loader2, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import FileDrop from '../components/FileDrop';
import { isPasswordError, openPdf, renderThumb, type PDFDocumentProxy } from '../lib/pdfjs';
import { baseName, downloadBlob, uid } from '../lib/format';
import { takeHandoff } from '../lib/handoff';
import ToolHeader from '../components/ToolHeader';
import { toolById } from '../tools';

interface Source { name: string; bytes: Uint8Array; doc: PDFDocumentProxy; color: string }
interface Item { id: string; src: number; page: number; rotation: number; blank?: { w: number; h: number } }

const COLORS = ['#2563eb', '#e5322d', '#16a34a', '#ca8a04', '#7c3aed', '#0891b2', '#db2777'];

export default function Organize() {
  const [sources, setSources] = useState<Source[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dragId = useRef<string | null>(null);
  const [dropAt, setDropAt] = useState<string | null>(null);
  const handoffDone = useRef(false);
  const sourcesRef = useRef<Source[]>([]);

  const addFiles = async (files: File[]) => {
    setBusy(true);
    setError('');
    const newSources: Source[] = [];
    const failed: string[] = [];
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const doc = await openPdf(bytes);
        newSources.push({ name: f.name, bytes, doc, color: '' });
      } catch (e) {
        failed.push(isPasswordError(e) ? `${f.name} (password protected — unlock it first)` : f.name);
      }
    }
    const base = sourcesRef.current.length;
    const withColor = newSources.map((s, i) => ({ ...s, color: COLORS[(base + i) % COLORS.length] }));
    const newItems: Item[] = [];
    withColor.forEach((s, i) => {
      for (let p = 0; p < s.doc.numPages; p++) newItems.push({ id: uid(), src: base + i, page: p, rotation: 0 });
    });
    sourcesRef.current = [...sourcesRef.current, ...withColor];
    setSources(sourcesRef.current);
    setItems((its) => [...its, ...newItems]);
    if (failed.length) setError(`Could not open: ${failed.join(', ')}`);
    setBusy(false);
  };

  useEffect(() => {
    if (handoffDone.current) return;
    handoffDone.current = true;
    const h = takeHandoff();
    if (h.length) addFiles(h);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Render thumbnails that are missing.
  useEffect(() => {
    let stop = false;
    (async () => {
      for (const it of items) {
        if (stop) return;
        const key = `${it.src}:${it.page}`;
        if (it.blank || thumbs[key]) continue;
        try {
          const url = await renderThumb(sources[it.src].doc, it.page + 1, 180);
          if (!stop) setThumbs((t) => ({ ...t, [key]: url }));
        } catch {
          if (!stop) setThumbs((t) => ({ ...t, [key]: 'failed' }));
        }
        return; // one at a time; the state update re-runs this effect
      }
    })();
    return () => { stop = true; };
  }, [items, thumbs, sources]);

  const mutate = (fn: (items: Item[]) => Item[]) => setItems((its) => fn(its));
  const rotate = (id: string, d: number) => mutate((its) => its.map((i) => (i.id === id ? { ...i, rotation: (i.rotation + d + 360) % 360 } : i)));
  const removeItem = (id: string) => { mutate((its) => its.filter((i) => i.id !== id)); setSelected((s) => { const n = new Set(s); n.delete(id); return n; }); };
  const duplicate = (id: string) => mutate((its) => its.flatMap((i) => (i.id === id ? [i, { ...i, id: uid() }] : [i])));
  const move = (id: string, d: number) => mutate((its) => {
    const idx = its.findIndex((i) => i.id === id); const to = idx + d;
    if (to < 0 || to >= its.length) return its;
    const n = [...its]; const [x] = n.splice(idx, 1); n.splice(to, 0, x); return n;
  });
  const insertBlank = (id: string) => mutate((its) => its.flatMap((i) => {
    if (i.id !== id) return [i];
    const vp = { w: 595, h: 842 };
    return [i, { id: uid(), src: -1, page: -1, rotation: 0, blank: vp }];
  }));

  const targets = (id: string) => (selected.has(id) ? Array.from(selected) : [id]);
  const rotateSel = (d: number) => selected.forEach((id) => rotate(id, d));
  const deleteSel = () => { mutate((its) => its.filter((i) => !selected.has(i.id))); setSelected(new Set()); };

  const onDrop = (overId: string) => {
    const from = dragId.current;
    dragId.current = null;
    setDropAt(null);
    if (!from || from === overId) return;
    const moving = targets(from);
    mutate((its) => {
      const moved = its.filter((i) => moving.includes(i.id));
      const rest = its.filter((i) => !moving.includes(i.id));
      const at = rest.findIndex((i) => i.id === overId);
      const fromIdx = its.findIndex((i) => i.id === from);
      const overIdx = its.findIndex((i) => i.id === overId);
      rest.splice(at + (fromIdx < overIdx ? 1 : 0), 0, ...moved);
      return rest;
    });
  };

  const exportPdf = async () => {
    setBusy(true);
    setError('');
    try {
      const out = await PDFDocument.create();
      const loaded: PDFDocument[] = [];
      for (const s of sources) loaded.push(await PDFDocument.load(s.bytes, { ignoreEncryption: true }));
      for (const it of items) {
        if (it.blank) {
          const p = out.addPage([it.blank.w, it.blank.h]);
          if (it.rotation) p.setRotation(degrees(it.rotation));
          continue;
        }
        const [p] = await out.copyPages(loaded[it.src], [it.page]);
        p.setRotation(degrees((p.getRotation().angle + it.rotation) % 360));
        out.addPage(p);
      }
      const bytes = await out.save();
      const name = sources.length === 1 ? `${baseName(sources[0].name)}_organized.pdf` : 'organized.pdf';
      downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    } catch (e) {
      setError(`Could not create the PDF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!sources.length) {
    return (
      <div className="tool">
        <ToolHeader tool={toolById('organize')!}
          description="Reorder, rotate, delete, duplicate and insert pages. Add several PDFs to combine them. Your files stay on this device." />
        {busy ? <div className="center-msg"><Loader2 className="spin" /> Opening…</div> : <FileDrop accept=".pdf,application/pdf" multiple onFiles={addFiles} />}
        {error && <div className="alert alert--error">{error}</div>}
      </div>
    );
  }

  return (
    <div className="organize">
      <div className="toolbar">
        <span className="toolbar__name">{items.length} pages{sources.length > 1 ? ` from ${sources.length} files` : ''}</span>
        <div className="toolbar__group">
          {selected.size > 0 ? (
            <>
              <span className="small muted">{selected.size} selected</span>
              <button className="icon-btn" title="Rotate selected left" onClick={() => rotateSel(-90)}><RotateCcw size={18} /></button>
              <button className="icon-btn" title="Rotate selected right" onClick={() => rotateSel(90)}><RotateCw size={18} /></button>
              <button className="icon-btn" title="Delete selected" onClick={deleteSel}><Trash2 size={18} /></button>
              <button className="btn btn--sm btn--ghost" onClick={() => setSelected(new Set())}>Clear selection</button>
            </>
          ) : <span className="small muted hide-sm">Drag pages to reorder · click to select</span>}
        </div>
        <div className="toolbar__group">
          <label className="btn btn--sm">
            <FilePlus2 size={16} /> Add PDF
            <input type="file" hidden multiple accept=".pdf,application/pdf" onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
          </label>
          <button className="btn btn--sm btn--ghost" onClick={() => { sourcesRef.current = []; setSources([]); setItems([]); setThumbs({}); setSelected(new Set()); }}><FileX size={16} /> Reset</button>
          <button className="btn btn--primary btn--sm" onClick={exportPdf} disabled={busy || !items.length}>
            {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />} Save & download
          </button>
        </div>
      </div>
      {error && <div className="alert alert--error">{error}</div>}
      {sources.length > 1 && (
        <div className="legend">
          {sources.map((s) => <span key={s.name + s.color}><i style={{ background: s.color }} /> {s.name}</span>)}
        </div>
      )}
      <div className="pages-grid">
        {items.map((it, idx) => {
          const thumb = it.blank ? null : thumbs[`${it.src}:${it.page}`];
          const isSel = selected.has(it.id);
          return (
            <div
              key={it.id}
              className={`pcard ${isSel ? 'pcard--sel' : ''} ${dropAt === it.id ? 'pcard--drop' : ''}`}
              draggable
              onDragStart={(e) => { dragId.current = it.id; e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(e) => { e.preventDefault(); setDropAt(it.id); }}
              onDragLeave={() => setDropAt((d) => (d === it.id ? null : d))}
              onDrop={(e) => { e.preventDefault(); onDrop(it.id); }}
              onClick={(e) => setSelected((s) => {
                const n = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? s : []);
                if (s.has(it.id) && (e.ctrlKey || e.metaKey || e.shiftKey)) n.delete(it.id); else n.add(it.id);
                return n;
              })}
            >
              <div className="pcard__img">
                {it.blank ? <div className="pcard__blank">Blank page</div>
                  : thumb && thumb !== 'failed' ? <img src={thumb} alt={`Page ${it.page + 1}`} style={{ transform: `rotate(${it.rotation}deg)` }} draggable={false} />
                  : thumb === 'failed' ? <div className="pcard__blank">Preview unavailable</div> : <Loader2 className="spin muted" />}
              </div>
              <div className="pcard__label">
                {sources.length > 1 && !it.blank && <i style={{ background: sources[it.src].color }} />}
                <span>{idx + 1}</span>
              </div>
              <div className="pcard__actions" onClick={(e) => e.stopPropagation()}>
                <button className="icon-btn" title="Move left" onClick={() => move(it.id, -1)}><ArrowLeft size={14} /></button>
                <button className="icon-btn" title="Rotate left" onClick={() => rotate(it.id, -90)}><RotateCcw size={14} /></button>
                <button className="icon-btn" title="Rotate right" onClick={() => rotate(it.id, 90)}><RotateCw size={14} /></button>
                <button className="icon-btn" title="Duplicate" onClick={() => duplicate(it.id)}><Copy size={14} /></button>
                <button className="icon-btn" title="Insert blank page after" onClick={() => insertBlank(it.id)}><FilePlus2 size={14} /></button>
                <button className="icon-btn" title="Delete" onClick={() => removeItem(it.id)}><Trash2 size={14} /></button>
                <button className="icon-btn" title="Move right" onClick={() => move(it.id, 1)}><ArrowRight size={14} /></button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
