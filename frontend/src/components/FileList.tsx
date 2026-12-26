import { ArrowDown, ArrowUp, FileText, Image as ImageIcon, X } from 'lucide-react';
import { formatBytes } from '../lib/format';

interface Props {
  files: File[];
  onChange: (files: File[]) => void;
  reorder?: boolean;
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
        <li key={`${f.name}-${f.size}-${i}`} className="filelist__item">
          <span className="filelist__icon">
            {f.type.startsWith('image/') ? <ImageIcon size={18} /> : <FileText size={18} />}
          </span>
          <span className="filelist__name" title={f.name}>{reorder && <b>{i + 1}. </b>}{f.name}</span>
          <span className="muted small">{formatBytes(f.size)}</span>
          {reorder && (
            <>
              <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
              <button className="icon-btn" aria-label="Move down" disabled={i === files.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
            </>
          )}
          <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={16} /></button>
        </li>
      ))}
    </ul>
  );
}
