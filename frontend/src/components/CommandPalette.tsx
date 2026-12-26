import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { CornerDownLeft, Search } from 'lucide-react';
import { POPULAR, TOOLS, toneOf, toolById, type ToolDef } from '../tools';

const hrefOf = (t: ToolDef) => t.route ?? `/tool/${t.id}`;
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const paletteShortcut = isMac ? '⌘K' : 'Ctrl K';

/** Score how well a tool matches the query: title start > word start > anywhere in title > description. */
function score(t: ToolDef, q: string): number {
  const title = t.title.toLowerCase();
  if (title.startsWith(q)) return 0;
  if (title.split(/\s+/).some((w) => w.startsWith(q))) return 1;
  if (title.includes(q)) return 2;
  if (`${t.description} ${t.category}`.toLowerCase().includes(q)) return 3;
  return -1;
}

/** Quick tool search, opened with Ctrl/⌘+K from anywhere (or the search button in the top bar). */
export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return POPULAR.map((id) => toolById(id)).filter((t): t is ToolDef => Boolean(t));
    return TOOLS.map((t) => ({ t, s: score(t, query) })).filter((r) => r.s >= 0).sort((a, b) => a.s - b.s).map((r) => r.t).slice(0, 12);
  }, [q]);

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);
  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [sel]);

  if (!open) return null;
  const go = (t?: ToolDef) => { if (!t) return; onClose(); navigate(hrefOf(t)); };

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search tools" onMouseDown={(e) => e.stopPropagation()}>
        <label className="palette__search">
          <Search size={18} aria-hidden />
          <input
            ref={input} value={q} placeholder="Search tools…" aria-label="Search tools"
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={results[sel] ? `pal-${results[sel].id}` : undefined}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              else if (e.key === 'Enter') { e.preventDefault(); go(results[sel]); }
              else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }}
          />
          <kbd>Esc</kbd>
        </label>
        {!q && <p className="palette__hint">Popular tools</p>}
        <ul className="palette__list" id="palette-list" role="listbox" ref={list}>
          {results.map((t, i) => (
            <li key={t.id} id={`pal-${t.id}`} role="option" aria-selected={i === sel}
              className="palette__item" style={{ '--tone': toneOf(t) } as CSSProperties}
              onMouseMove={() => setSel(i)} onClick={() => go(t)}>
              <span className="tool-ico"><t.icon size={18} aria-hidden /></span>
              <span className="palette__text"><b>{t.title}</b><span>{t.category}</span></span>
              {i === sel && <CornerDownLeft size={16} className="palette__enter" aria-hidden />}
            </li>
          ))}
          {!results.length && <li className="palette__empty">No tools match “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
