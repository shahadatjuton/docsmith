import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, FileText, Image as ImageIcon, Search, ShieldCheck, Upload, X } from 'lucide-react';
import { CATEGORIES, CATEGORY_META, POPULAR, TOOLS, toneOf, toolById, toolsForFiles, type ToolDef } from '../tools';
import { getCapabilities, type Capabilities } from '../lib/api';
import { apiBase, isDesktop, isNative, needsServerSetting } from '../lib/platform';
import { hasLocal } from '../lib/localTools';
import { setHandoff } from '../lib/handoff';
import { formatBytes } from '../lib/format';

export function toolHref(t: ToolDef) {
  return t.route ?? `/tool/${t.id}`;
}

/** Mobile apps run these tools on the phone itself (offline, nothing uploaded). */
export function runsOnDevice(t: ToolDef) {
  return isNative() && hasLocal(t.api);
}

/** Why a tool can't run here, or '' if it can. */
export function unavailable(t: ToolDef, caps: Capabilities | null): string {
  if (t.needs === 'ai' && caps && !caps.ai) return 'AI isn’t set up on this server';
  if (!t.api) return '';
  if (runsOnDevice(t)) return '';
  if (needsServerSetting() && !apiBase()) return 'Needs a server — set it in Settings';
  if (!caps) return ''; // unknown: let the user try
  return t.needs && !caps[t.needs] ? 'Not enabled on this server' : '';
}

const slug = (c: string) => c.toLowerCase().replace(/[^a-z]+/g, '-');

/** One entry in the tool directory: icon beside the name, so the list scans like a menu. */
function ToolRow({ tool, off }: { tool: ToolDef; off?: string }) {
  return (
    <Link to={toolHref(tool)} className={`tool-row ${off ? 'tool-row--off' : ''}`} style={{ '--tone': toneOf(tool) } as CSSProperties}>
      <span className="tool-ico"><tool.icon size={20} aria-hidden /></span>
      <span className="tool-row__text">
        <span className="tool-row__title">{tool.title}</span>
        <span className="tool-row__desc">{off || tool.description}</span>
      </span>
    </Link>
  );
}

/** "Drop files to start": suggests the tools that fit what was dropped. */
function StartDrop() {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [showAll, setShowAll] = useState(false);
  const suggestions = useMemo(() => toolsForFiles(files), [files]);

  const take = (list: FileList | null) => { if (list?.length) { setFiles(Array.from(list)); setShowAll(false); } };
  const open = (t: ToolDef) => { setHandoff(files); navigate(toolHref(t)); };

  if (files.length) {
    const shown = showAll ? suggestions : suggestions.slice(0, 8);
    const total = files.reduce((s, f) => s + f.size, 0);
    return (
      <div className="start start--picked">
        <div className="start__files">
          <span className="start__count">
            {files.every((f) => f.type.startsWith('image/')) ? <ImageIcon size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
            {files.length === 1 ? files[0].name : `${files.length} files`}
            <span className="muted">· {formatBytes(total)}</span>
          </span>
          <button className="btn btn--ghost btn--sm" onClick={() => setFiles([])}><X size={16} /> Clear</button>
        </div>
        {suggestions.length ? (
          <>
            <p className="start__ask">What would you like to do?</p>
            <div className="suggest">
              {shown.map((t) => (
                <button key={t.id} className="suggest__item" style={{ '--tone': toneOf(t) } as CSSProperties} onClick={() => open(t)}>
                  <span className="tool-ico"><t.icon size={18} aria-hidden /></span>
                  <span>{t.title}</span>
                  <ArrowRight size={16} className="suggest__go" aria-hidden />
                </button>
              ))}
            </div>
            {suggestions.length > 8 && !showAll && (
              <button className="btn btn--ghost btn--sm start__more" onClick={() => setShowAll(true)}>Show all {suggestions.length} tools for these files</button>
            )}
          </>
        ) : (
          <p className="muted">No single tool takes this mix of files. Try dropping files of one type, or pick a tool below.</p>
        )}
      </div>
    );
  }

  return (
    <div
      className={`start ${over ? 'start--over' : ''}`}
      role="button" tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
    >
      <input ref={input} type="file" hidden multiple onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
      <span className="start__icon"><Upload size={22} aria-hidden /></span>
      <span className="start__title">Drop files here, or <u>browse</u></span>
      <span className="muted">PDFs, Word, Excel, PowerPoint, images or eBooks. We’ll suggest what you can do with them.</span>
    </div>
  );
}

export default function Home() {
  const [query, setQuery] = useState('');
  const [caps, setCaps] = useState<Capabilities | null>(null);
  useEffect(() => { getCapabilities().then(setCaps); }, []);
  const { hash } = useLocation();
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView(); }, [hash]);

  const q = query.trim().toLowerCase();
  const sections = useMemo(() => {
    const match = (t: ToolDef) => !q || `${t.title} ${t.description} ${t.category}`.toLowerCase().includes(q);
    const list: { id: string; title: string; blurb: string; tools: ToolDef[] }[] = CATEGORIES.map((c) => ({ id: slug(c), title: c, blurb: CATEGORY_META[c].blurb, tools: TOOLS.filter((t) => t.category === c && match(t)) }));
    if (!q) list.unshift({ id: 'popular', title: 'Popular', blurb: 'The tools people reach for most.', tools: POPULAR.map((id) => toolById(id)).filter((t): t is ToolDef => Boolean(t)) });
    return list.filter((s) => s.tools.length);
  }, [q]);
  const count = sections.filter((s) => s.id !== 'popular').reduce((n, s) => n + s.tools.length, 0);

  const privacy = isDesktop()
    ? 'Everything runs on this computer. Your files never leave it.'
    : isNative()
      ? 'Many tools run right on your phone, even offline.'
      : 'Files are deleted right after processing. Reading, editing and signing never leave your browser.';

  return (
    <div className="home">
      <section className="intro">
        <h1>What would you like to do with your files?</h1>
        <p className="intro__lede">Merge, compress, convert, edit and sign PDFs. Convert and shrink images too.</p>
        <StartDrop />
        <p className="intro__privacy"><ShieldCheck size={15} aria-hidden /> {privacy}</p>
      </section>

      <div className="dir">
        <nav className="dir__nav" aria-label="Tool categories">
          {sections.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={s.id === 'popular' ? 'dir__popular' : undefined} style={s.id === 'popular' ? undefined : { '--tone': CATEGORY_META[s.title as keyof typeof CATEGORY_META].color } as CSSProperties}>
              <span>{s.title}</span><span className="dir__n">{s.tools.length}</span>
            </a>
          ))}
        </nav>

        <div className="dir__main">
          <div className="dir__head">
            <h2>{q ? `${count} matching tool${count === 1 ? '' : 's'}` : `All tools`}</h2>
            <label className="search">
              <Search size={17} aria-hidden />
              <input type="search" placeholder="Search tools, e.g. “word” or “compress”" value={query}
                onChange={(e) => setQuery(e.target.value)} aria-label="Search tools" />
            </label>
          </div>

          {sections.map((s) => (
            <section key={s.id} id={s.id} className="dir__section">
              <header className="dir__section-head">
                <h3>{s.title}</h3>
                <p className="muted">{s.blurb}</p>
              </header>
              <div className="tool-grid">
                {s.tools.map((t) => <ToolRow key={`${s.id}-${t.id}`} tool={t} off={unavailable(t, caps)} />)}
              </div>
            </section>
          ))}
          {!sections.length && (
            <div className="empty">
              <p>No tools match “{query}”.</p>
              <button className="btn btn--sm" onClick={() => setQuery('')}>Clear search</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
