import { useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';

export interface ImageAsset { src: string; mime: 'image/png' | 'image/jpeg'; w: number; h: number }

const FONTS = ['Dancing Script', 'Great Vibes', 'Caveat'];
const INKS = ['#111827', '#1d4ed8', '#b91c1c'];
const STORE = 'docsmith.signatures';

function loadSaved(): ImageAsset[] {
  try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; }
}
function saveSaved(list: ImageAsset[]) {
  try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, 4))); } catch { /* storage unavailable */ }
}

/** Crop transparent borders from a canvas and return a PNG asset. */
function trimCanvas(c: HTMLCanvasElement): ImageAsset | null {
  const ctx = c.getContext('2d')!;
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { src: out.toDataURL('image/png'), mime: 'image/png', w: out.width, h: out.height };
}

/** Load any browser-supported image file and normalise it to PNG/JPEG (max 2000px). */
export async function fileToAsset(file: File): Promise<ImageAsset> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Unsupported image')); i.src = url;
    });
    const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const png = file.type === 'image/png' || file.type === 'image/gif' || file.type === 'image/webp' || file.type === 'image/svg+xml';
    return png
      ? { src: c.toDataURL('image/png'), mime: 'image/png', w: c.width, h: c.height }
      : { src: c.toDataURL('image/jpeg', 0.9), mime: 'image/jpeg', w: c.width, h: c.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function SignatureModal({ onClose, onDone }: { onClose: () => void; onDone: (a: ImageAsset) => void }) {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [ink, setInk] = useState(INKS[0]);
  const [name, setName] = useState('');
  const [font, setFont] = useState(FONTS[0]);
  const [saved, setSaved] = useState<ImageAsset[]>(loadSaved);
  const [empty, setEmpty] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || tab !== 'draw') return;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.6;
    setEmpty(true);
  }, [tab]);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const finish = (asset: ImageAsset | null) => {
    if (!asset) return;
    const list = [asset, ...saved.filter((s) => s.src !== asset.src)];
    saveSaved(list);
    onDone(asset);
  };

  const fromTyped = async () => {
    if (!name.trim()) return;
    await document.fonts.load(`64px "${font}"`).catch(() => undefined);
    const c = document.createElement('canvas');
    c.width = 1400; c.height = 260;
    const ctx = c.getContext('2d')!;
    ctx.font = `120px "${font}", cursive`;
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    ctx.fillText(name.trim(), 20, 130, 1360);
    finish(trimCanvas(c));
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Create signature">
        <div className="modal__head">
          <h3>Your signature</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {saved.length > 0 && (
          <div className="saved-sigs">
            <span className="muted small">Saved on this device:</span>
            {saved.map((s, i) => (
              <span key={i} className="saved-sig">
                <button onClick={() => onDone(s)}><img src={s.src} alt="Saved signature" /></button>
                <button className="icon-btn" aria-label="Forget signature" onClick={() => { const l = saved.filter((_, j) => j !== i); setSaved(l); saveSaved(l); }}><Trash2 size={14} /></button>
              </span>
            ))}
          </div>
        )}
        <div className="tabs">
          {(['draw', 'type', 'upload'] as const).map((t) => (
            <button key={t} className={`tab ${tab === t ? 'tab--on' : ''}`} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          {tab !== 'upload' && (
            <span className="inks">
              {INKS.map((c) => <button key={c} aria-label={`Ink ${c}`} className={`ink ${ink === c ? 'ink--on' : ''}`} style={{ background: c }} onClick={() => setInk(c)} />)}
            </span>
          )}
        </div>

        {tab === 'draw' && (
          <>
            <canvas
              ref={canvas}
              className="sig-canvas"
              onPointerDown={(e) => {
                drawing.current = true;
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
                const ctx = canvas.current!.getContext('2d')!;
                ctx.strokeStyle = ink;
                ctx.beginPath();
                ctx.moveTo(...pos(e));
                ctx.lineTo(...pos(e));
                ctx.stroke();
                setEmpty(false);
              }}
              onPointerMove={(e) => {
                if (!drawing.current) return;
                const ctx = canvas.current!.getContext('2d')!;
                ctx.lineTo(...pos(e));
                ctx.stroke();
              }}
              onPointerUp={() => { drawing.current = false; }}
            />
            <div className="row row--end">
              <button className="btn" onClick={() => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setEmpty(true); }}>Clear</button>
              <button className="btn btn--primary" disabled={empty} onClick={() => finish(trimCanvas(canvas.current!))}>Use signature</button>
            </div>
          </>
        )}

        {tab === 'type' && (
          <>
            <input className="sig-name" autoFocus placeholder="Type your name" value={name} onChange={(e) => setName(e.target.value)} />
            <div className="font-picks">
              {FONTS.map((f) => (
                <button key={f} className={`font-pick ${font === f ? 'font-pick--on' : ''}`} style={{ fontFamily: `"${f}", cursive`, color: ink }} onClick={() => setFont(f)}>
                  {name || 'Your Name'}
                </button>
              ))}
            </div>
            <div className="row row--end"><button className="btn btn--primary" disabled={!name.trim()} onClick={fromTyped}>Use signature</button></div>
          </>
        )}

        {tab === 'upload' && (
          <label className="drop">
            <input type="file" hidden accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (f) finish(await fileToAsset(f)); }} />
            <strong>Upload an image of your signature</strong>
            <span className="muted small">PNG with a transparent background works best.</span>
          </label>
        )}
      </div>
    </div>
  );
}
