import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowUp, Check, Copy, FileText, Loader2, RotateCcw } from 'lucide-react';
import FileDrop from '../components/FileDrop';
import ToolHeader from '../components/ToolHeader';
import { getCapabilities, runTool, type Capabilities } from '../lib/api';
import { takeHandoff } from '../lib/handoff';
import { renderMarkdown } from '../lib/markdown';
import { formatBytes } from '../lib/format';
import { toolById } from '../tools';

interface Citation { n: number; page: number | null; text: string }
interface Turn { question: string; answer?: string; citations?: Citation[]; error?: string }

const STARTERS = [
  'Summarize this document in a few sentences.',
  'What are the key dates, deadlines and amounts?',
  'What does this document ask me to do?',
  'List the main points as bullets.',
];

function Answer({ turn }: { turn: Turn }) {
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  if (turn.error) return <div className="alert alert--error"><AlertCircle size={18} /> {turn.error}</div>;
  if (turn.answer === undefined) return <div className="chat__thinking"><Loader2 size={16} className="spin" /> Reading the document…</div>;
  const cites = turn.citations ?? [];
  const copy = async () => { await navigator.clipboard.writeText(turn.answer ?? ''); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <div className="chat__answer">
      <div className="prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(turn.answer) }} />
      {cites.length > 0 && (
        <div className="cites">
          <span className="cites__label">Sources</span>
          {cites.map((c) => (
            <button key={c.n} className={`cite ${open === c.n ? 'cite--open' : ''}`} onClick={() => setOpen(open === c.n ? null : c.n)}
              aria-expanded={open === c.n}>
              [{c.n}] {c.page ? `Page ${c.page}` : 'Document'}
            </button>
          ))}
          {open !== null && <blockquote className="cites__quote">“{cites.find((c) => c.n === open)?.text}”</blockquote>}
        </div>
      )}
      <div className="chat__tools">
        <button className="btn btn--ghost btn--sm" onClick={copy}>{copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}</button>
      </div>
    </div>
  );
}

export default function Chat() {
  const tool = toolById('chat-pdf')!;
  const [file, setFile] = useState<File | null>(() => takeHandoff().find((f) => /\.pdf$/i.test(f.name)) ?? null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { getCapabilities().then(setCaps); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns]);
  useEffect(() => { if (file) inputRef.current?.focus(); }, [file]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || !file || busy) return;
    const history = turns.filter((t) => t.answer).map((t) => ({ question: t.question, answer: t.answer }));
    setTurns((cur) => [...cur, { question: q }]);
    setDraft('');
    setBusy(true);
    try {
      const res = await runTool('ai_chat', [file], { question: q, history: JSON.stringify(history) });
      const data = JSON.parse(await res.blob.text()) as { answer: string; citations: Citation[] };
      setTurns((cur) => cur.map((t, i) => (i === cur.length - 1 ? { ...t, answer: data.answer, citations: data.citations } : t)));
    } catch (e) {
      setTurns((cur) => cur.map((t, i) => (i === cur.length - 1 ? { ...t, error: (e as Error).message } : t)));
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const aiOff = caps !== null && !caps.ai;

  if (!file) {
    return (
      <div className="tool">
        <ToolHeader tool={tool} description="Ask anything about a document. Answers point to the pages they come from, so you can check them." />
        {aiOff && <div className="alert"><AlertCircle size={18} /><span>AI features aren’t set up on this server yet. The owner can enable them by adding an Anthropic API key.</span></div>}
        <FileDrop accept=".pdf,application/pdf" onFiles={(f) => setFile(f[0])} hint="PDF, up to 300 pages" />
      </div>
    );
  }

  return (
    <div className="tool chat">
      <ToolHeader tool={tool} description="Ask anything about this document. Answers point to the pages they come from." />
      <div className="chat__file">
        <FileText size={18} aria-hidden /><b>{file.name}</b><span className="muted small">{formatBytes(file.size)}</span>
        <button className="btn btn--ghost btn--sm" onClick={() => { setFile(null); setTurns([]); }}><RotateCcw size={14} /> Use another file</button>
      </div>
      {aiOff && <div className="alert"><AlertCircle size={18} /><span>AI features aren’t set up on this server yet.</span></div>}

      <div className="chat__log" aria-live="polite">
        {!turns.length && (
          <div className="chat__starters">
            <p className="muted">Try one of these, or type your own question below:</p>
            <div className="chat__starter-list">
              {STARTERS.map((s) => <button key={s} className="chip" onClick={() => ask(s)} disabled={busy || aiOff}>{s}</button>)}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className="chat__turn">
            <div className="chat__q">{t.question}</div>
            <Answer turn={t} />
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form className="chat__composer" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
        <textarea ref={inputRef} rows={1} value={draft} placeholder="Ask a question about the document…" aria-label="Your question"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(draft); } }} />
        <button className="btn btn--primary chat__send" type="submit" disabled={busy || !draft.trim() || aiOff} aria-label="Send question">
          {busy ? <Loader2 size={18} className="spin" /> : <ArrowUp size={18} />}
        </button>
      </form>
      <p className="chat__note muted small">Answers are written by AI and can be wrong. Check important details on the cited pages. <Link to="/privacy">How files are handled</Link></p>
    </div>
  );
}
