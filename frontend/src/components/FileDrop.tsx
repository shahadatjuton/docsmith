import { useRef, useState, type ReactNode } from 'react';
import { Upload } from 'lucide-react';

interface Props {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  compact?: boolean;
  label?: ReactNode;
  /** Accepted formats, shown under the button, e.g. "PDF, JPG, PNG". */
  hint?: string;
}

function matches(file: File, accept: string) {
  const parts = accept.split(',').map((s) => s.trim().toLowerCase());
  const name = file.name.toLowerCase();
  return parts.some((p) => (p.startsWith('.') ? name.endsWith(p) : p === file.type || (p.endsWith('/*') && file.type.startsWith(p.slice(0, -1)))));
}

export default function FileDrop({ accept, multiple, onFiles, compact, label, hint }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');

  const handle = (list: FileList | null) => {
    if (!list?.length) return;
    const all = Array.from(list);
    const ok = all.filter((f) => matches(f, accept));
    setError(ok.length < all.length ? `${all.length - ok.length} file(s) skipped: unsupported type.` : '');
    if (ok.length) onFiles(multiple ? ok : ok.slice(0, 1));
  };

  return (
    <div
      className={`drop ${over ? 'drop--over' : ''} ${compact ? 'drop--compact' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); handle(e.dataTransfer.files); }}
      onClick={() => input.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
    >
      <input ref={input} type="file" hidden accept={accept} multiple={multiple}
        onChange={(e) => { handle(e.target.files); e.target.value = ''; }} />
      {compact ? (
        <><Upload size={16} aria-hidden /><strong>{label ?? 'Add more files'}</strong></>
      ) : (
        <>
          <span className="drop__icon"><Upload size={24} aria-hidden /></span>
          {label ?? (
            <>
              <span className="drop__cta">Choose {multiple ? 'files' : 'a file'}</span>
              <span className="muted">or drop {multiple ? 'them' : 'it'} here</span>
            </>
          )}
          {hint && <span className="drop__hint">{hint}</span>}
        </>
      )}
      {error && <span className="drop__error">{error}</span>}
    </div>
  );
}
