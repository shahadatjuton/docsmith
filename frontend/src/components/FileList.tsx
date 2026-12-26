import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, FileText, X } from 'lucide-react';
import { formatBytes } from '../lib/format';

interface Props {
  files: File[];
  onChange: (files: File[]) => void;
  reorder?: boolean;
}

const BROWSER_IMAGE = /\.(jpe?g|png|gif|webp|bmp|avif|svg)$/i;

/** First page of a PDF, or the image itself; a file-type badge for everything else. */
function FileThumb({ file }: { file: File }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    if (BROWSER_IMAGE.test(file.name)) {
      url = URL.createObjectURL(file);
      setSrc(url);
    } else if (/\.pdf$/i.test(file.name) && file.size < 80 * 1024 * 1024) {
      (async () => {
        try {
          const { openPdf, renderThumb } = await import('../lib/pdfjs');
          const doc = await openPdf(await file.arrayBuffer());
          const thumb = await renderThumb(doc, 1, 96);
          doc.destroy();
          if (alive) setSrc(thumb);
        } catch { /* password-protected or damaged: keep the badge */ }
      })();
    }
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [file]);

  const ext = (file.name.split('.').pop() || '').slice(0, 4).toUpperCase();
  return (
    <span className="fthumb">
      {src ? <img src={src} alt="" /> : <span className="fthumb__badge"><FileText size={16} aria-hidden />{ext}</span>}
    </span>
  );
}

export default function FileList({ files, onChange, reorder }: Props) {
  const move = (i: number, d: number) => {
    const next = [...files];
    const [f] = next.splice(i, 1);
    next.splice(i + d, 0, f);
    onChange(next);
  };
  return (
    <ul className="filelist">
      {files.map((f, i) => (
        <li key={`${f.name}-${f.size}-${f.lastModified}-${i}`} className="filelist__item">
          {reorder && files.length > 1 && <span className="filelist__pos">{i + 1}</span>}
          <FileThumb file={f} />
          <span className="filelist__meta">
            <span className="filelist__name" title={f.name}>{f.name}</span>
            <span className="muted small">{formatBytes(f.size)}</span>
          </span>
          {reorder && files.length > 1 && (
            <span className="filelist__order">
              <button className="icon-btn" aria-label={`Move ${f.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
              <button className="icon-btn" aria-label={`Move ${f.name} down`} disabled={i === files.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
            </span>
          )}
          <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={16} /></button>
        </li>
      ))}
    </ul>
  );
}
