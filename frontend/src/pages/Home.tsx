import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { CATEGORIES, TOOLS, type Category, type ToolDef } from '../tools';
import { getCapabilities, type Capabilities } from '../lib/api';
import { apiBase, isNative, needsServerSetting } from '../lib/platform';
import { hasLocal } from '../lib/localTools';

export function toolHref(t: ToolDef) {
  return t.route ?? `/tool/${t.id}`;
}

/** Mobile apps run these tools on the phone itself (offline, nothing uploaded). */
export function runsOnDevice(t: ToolDef) {
  return isNative() && hasLocal(t.api);
}

/** Why a tool can't run here, or '' if it can. */
export function unavailable(t: ToolDef, caps: Capabilities | null): string {
  if (!t.api) return '';
  if (runsOnDevice(t)) return '';
  if (needsServerSetting() && !apiBase()) return 'Needs a server — set it in Settings';
  if (!caps) return ''; // unknown: let the user try
  return t.needs && !caps[t.needs] ? 'Not enabled on this server' : '';
}

export default function Home() {
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<Category | 'All'>('All');
  const [caps, setCaps] = useState<Capabilities | null>(null);
  useEffect(() => { getCapabilities().then(setCaps); }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TOOLS.filter((t) => (cat === 'All' || t.category === cat) &&
      (!q || `${t.title} ${t.description} ${t.category}`.toLowerCase().includes(q)));
  }, [query, cat]);

  return (
    <div className="home">
      <section className="hero">
        <h1>Every tool you need to work with PDFs</h1>
        <p className="muted">Read, edit, sign, merge, split, compress and convert PDFs — free and easy to use.</p>
        <div className="search">
          <Search size={18} aria-hidden />
          <input type="search" placeholder="Search tools — e.g. “word”, “compress”, “sign”" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Search tools" />
        </div>
        <div className="chips" role="tablist">
          {(['All', ...CATEGORIES] as const).map((c) => (
            <button key={c} role="tab" aria-selected={cat === c} className={`chip ${cat === c ? 'chip--on' : ''}`} onClick={() => setCat(c)}>{c}</button>
          ))}
        </div>
      </section>

      <section className="grid">
        {shown.map((t) => {
          const off = unavailable(t, caps);
          return (
            <Link key={t.id} to={toolHref(t)} className={`card ${off ? 'card--off' : ''}`}>
              <span className="card__icon" style={{ background: t.color }}><t.icon size={22} color="#fff" aria-hidden /></span>
              <h3>{t.title}</h3>
              <p>{t.description}</p>
              {off && <span className="badge">{off}</span>}
            </Link>
          );
        })}
        {!shown.length && <p className="muted">No tools match “{query}”.</p>}
      </section>
    </div>
  );
}
