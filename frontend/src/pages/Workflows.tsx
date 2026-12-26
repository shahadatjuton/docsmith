import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, CheckCircle2, Download, Loader2, Play, Plus, Save, Trash2, X } from 'lucide-react';
import { zipSync } from 'fflate';
import FileDrop from '../components/FileDrop';
import FileList from '../components/FileList';
import ToolHeader from '../components/ToolHeader';
import OptionsForm, { defaultValues, visibleOptions } from '../components/OptionsForm';
import { getCapabilities, runTool, type Capabilities } from '../lib/api';
import { unavailable } from './Home';
import { downloadBlob } from '../lib/format';
import { takeHandoff } from '../lib/handoff';
import { toneOf, toolById, type ToolDef } from '../tools';

type Values = Record<string, string | boolean>;
interface Step { key: number; toolId: string; values: Values }
interface Recipe { name: string; steps: { toolId: string; values: Values }[] }

/** Tools that take one PDF and return one PDF, so they can be chained. */
const CHAINABLE = ['compress', 'rotate', 'page-numbers', 'header-footer', 'watermark', 'protect', 'unlock', 'metadata', 'flatten',
  'grayscale', 'crop', 'remove-pages', 'extract-pages', 'remove-blank-pages', 'resize-pages', 'clean-scan', 'bookmarks', 'redact',
  'sanitize', 'remove-annotations', 'repair', 'ocr', 'pdf-to-pdfa', 'n-up', 'booklet', 'translate-pdf'];
/** Tools whose result isn't a PDF: allowed only as the last step. */
const FINAL_ONLY = ['pdf-to-word', 'pdf-to-excel', 'pdf-to-powerpoint', 'pdf-to-jpg', 'pdf-to-text', 'pdf-to-markdown', 'summarize-pdf', 'split'];

const PRESETS: Recipe[] = [
  { name: 'Prepare for email', steps: [{ toolId: 'compress', values: { level: 'medium' } }] },
  { name: 'Make scans searchable', steps: [{ toolId: 'clean-scan', values: {} }, { toolId: 'ocr', values: {} }, { toolId: 'compress', values: { level: 'low' } }] },
  { name: 'Share safely', steps: [{ toolId: 'sanitize', values: {} }, { toolId: 'remove-annotations', values: {} }, { toolId: 'protect', values: {} }] },
  { name: 'Number and stamp', steps: [{ toolId: 'page-numbers', values: { template: 'Page {n} of {total}' } }, { toolId: 'watermark', values: { text: 'DRAFT' } }] },
  { name: 'Archive copy', steps: [{ toolId: 'ocr', values: {} }, { toolId: 'pdf-to-pdfa', values: {} }] },
];

const STORE = 'docsmith.workflows';
function loadSaved(): Recipe[] {
  try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; }
}
function storeSaved(list: Recipe[]) {
  try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* private mode: recipes just aren't remembered */ }
}

const NEEDS: Record<string, string> = { office: 'LibreOffice', ocr: 'Tesseract OCR', ghostscript: 'Ghostscript', ai: 'an Anthropic API key' };

let nextKey = 1;
const makeStep = (toolId: string, values: Values = {}): Step => ({ key: nextKey++, toolId, values: { ...defaultValues(toolById(toolId)?.options), ...values } });

type FileState = { name: string; status: 'waiting' | 'running' | 'done' | 'error'; step?: string; error?: string; out?: { blob: Blob; name: string } };

export default function Workflows() {
  const tool = toolById('workflows')!;
  const [files, setFiles] = useState<File[]>(() => takeHandoff().filter((f) => /\.pdf$/i.test(f.name)));
  const [steps, setSteps] = useState<Step[]>([makeStep('compress')]);
  const [saved, setSaved] = useState<Recipe[]>(loadSaved);
  const [run, setRun] = useState<FileState[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  useEffect(() => { getCapabilities().then(setCaps); }, []);

  const lastIsFinal = steps.length > 0 && FINAL_ONLY.includes(steps[steps.length - 1].toolId);
  const choices = useMemo(() => [...CHAINABLE, ...FINAL_ONLY].map((id) => toolById(id)).filter((t): t is ToolDef => Boolean(t?.api)), []);

  const problems = useMemo(() => {
    const list: string[] = [];
    if (!files.length) list.push('Add at least one PDF.');
    if (!steps.length) list.push('Add at least one step.');
    steps.forEach((s, i) => {
      const t = toolById(s.toolId)!;
      const off = unavailable(t, caps);
      if (off) list.push(t.needs ? `Step ${i + 1} (${t.title}) needs ${NEEDS[t.needs]}, which isn’t set up here. Remove it or pick another step.` : `Step ${i + 1} (${t.title}): ${off}.`);
      if (FINAL_ONLY.includes(s.toolId) && i < steps.length - 1) list.push(`“${t.title}” doesn’t produce a PDF, so it must be the last step.`);
      for (const o of visibleOptions(t.options, s.values)) {
        if (o.required && !String(s.values[o.name] ?? '').trim()) list.push(`Step ${i + 1} (${t.title}): fill in “${o.label}”.`);
      }
      if (s.toolId === 'protect' && s.values.password !== s.values.confirm) list.push(`Step ${i + 1} (Protect): the passwords don’t match.`);
    });
    return list;
  }, [files, steps, caps]);

  const setStep = (key: number, patch: Partial<Step>) => setSteps((cur) => cur.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (i: number, d: number) => setSteps((cur) => { const n = [...cur]; const [s] = n.splice(i, 1); n.splice(i + d, 0, s); return n; });
  const useRecipe = (r: Recipe) => { setSteps(r.steps.map((s) => makeStep(s.toolId, s.values))); setRun(null); };
  const saveRecipe = (name: string) => {
    name = name.trim();
    if (!name) return;
    setNaming(null);
    // Passwords are never saved.
    const clean = steps.map((s) => ({ toolId: s.toolId, values: Object.fromEntries(Object.entries(s.values).filter(([k]) => !/password|confirm/i.test(k))) }));
    const list = [...saved.filter((r) => r.name !== name), { name, steps: clean }];
    setSaved(list); storeSaved(list);
  };
  const removeRecipe = (name: string) => { const list = saved.filter((r) => r.name !== name); setSaved(list); storeSaved(list); };

  const start = async () => {
    if (problems.length) return;
    setBusy(true);
    const state: FileState[] = files.map((f) => ({ name: f.name, status: 'waiting' }));
    setRun([...state]);
    for (let i = 0; i < files.length; i++) {
      let current: File = files[i];
      state[i] = { ...state[i], status: 'running' };
      try {
        for (const s of steps) {
          const t = toolById(s.toolId)!;
          state[i] = { ...state[i], step: t.title };
          setRun([...state]);
          const opts: Values = { ...(t.defaults ?? {}) };
          visibleOptions(t.options, s.values).forEach((o) => { opts[o.name] = s.values[o.name]; });
          const res = await runTool(t.api!, [current], opts);
          current = new File([res.blob], res.filename, { type: res.blob.type });
        }
        state[i] = { ...state[i], status: 'done', step: undefined, out: { blob: current, name: current.name } };
      } catch (e) {
        state[i] = { ...state[i], status: 'error', error: (e as Error).message };
      }
      setRun([...state]);
    }
    setBusy(false);
  };

  const done = run?.filter((r) => r.out) ?? [];
  const downloadAll = async () => {
    if (done.length === 1) { downloadBlob(done[0].out!.blob, done[0].out!.name); return; }
    const entries: Record<string, Uint8Array> = {};
    for (const r of done) {
      let name = r.out!.name; let n = 1;
      while (entries[name]) name = r.out!.name.replace(/(\.[^.]+)?$/, `-${n++}$1`);
      entries[name] = new Uint8Array(await r.out!.blob.arrayBuffer());
    }
    downloadBlob(new Blob([zipSync(entries)], { type: 'application/zip' }), 'workflow-results.zip');
  };

  return (
    <div className="tool">
      <ToolHeader tool={tool} />
      <div className="wf">
        <section className="panel wf__steps">
          <div className="panel__head">
            <h2 className="panel__title">Steps</h2>
            <button className="btn btn--ghost btn--sm" disabled={!steps.length}
              onClick={() => setNaming(steps.map((s) => toolById(s.toolId)?.title).join(' → '))}><Save size={14} /> Save workflow</button>
          </div>
          {naming !== null && (
            <form className="wf__name" onSubmit={(e) => { e.preventDefault(); saveRecipe(naming); }}>
              <input type="text" value={naming} autoFocus aria-label="Workflow name" onChange={(e) => setNaming(e.target.value)} />
              <button className="btn btn--primary btn--sm" type="submit">Save</button>
              <button className="btn btn--ghost btn--sm" type="button" onClick={() => setNaming(null)}>Cancel</button>
            </form>
          )}
          <ol className="wf__list">
            {steps.map((s, i) => {
              const t = toolById(s.toolId)!;
              return (
                <li key={s.key} className="wf__step" style={{ '--tone': toneOf(t) } as CSSProperties}>
                  <div className="wf__step-head">
                    <span className="wf__num">{i + 1}</span>
                    <span className="tool-ico"><t.icon size={18} aria-hidden /></span>
                    <b>{t.title}</b>
                    <span className="wf__actions">
                      <button className="icon-btn" aria-label="Move step up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                      <button className="icon-btn" aria-label="Move step down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                      <button className="icon-btn" aria-label={`Remove ${t.title}`} onClick={() => setSteps((cur) => cur.filter((x) => x.key !== s.key))}><Trash2 size={16} /></button>
                    </span>
                  </div>
                  {t.options && t.options.length > 0 && (
                    <details className="wf__opts" open={t.options.some((o) => o.required)}>
                      <summary>Options</summary>
                      <OptionsForm options={t.options} values={s.values} onChange={(v) => setStep(s.key, { values: v })} />
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
          {adding ? (
            <div className="wf__picker">
              <div className="wf__picker-head"><b>Add a step</b><button className="icon-btn" aria-label="Close" onClick={() => setAdding(false)}><X size={16} /></button></div>
              <div className="wf__choices">
                {choices.map((t) => (
                  <button key={t.id} className="suggest__item" style={{ '--tone': toneOf(t) } as CSSProperties}
                    disabled={lastIsFinal || Boolean(unavailable(t, caps))} title={unavailable(t, caps) || undefined}
                    onClick={() => { setSteps((cur) => [...cur, makeStep(t.id)]); setAdding(false); }}>
                    <span className="tool-ico"><t.icon size={16} aria-hidden /></span><span>{t.title}</span>
                  </button>
                ))}
              </div>
              {lastIsFinal && <p className="muted small">The last step doesn’t produce a PDF, so nothing can follow it.</p>}
            </div>
          ) : (
            <button className="btn wf__add" onClick={() => setAdding(true)}><Plus size={16} /> Add a step</button>
          )}
          <div className="wf__recipes">
            <span className="muted small">Recipes:</span>
            {PRESETS.map((r) => <button key={r.name} className="chip" onClick={() => useRecipe(r)}>{r.name}</button>)}
            {saved.map((r) => (
              <span key={r.name} className="chip chip--saved">
                <button onClick={() => useRecipe(r)}>{r.name}</button>
                <button aria-label={`Delete ${r.name}`} onClick={() => removeRecipe(r.name)}><X size={12} /></button>
              </span>
            ))}
          </div>
        </section>

        <section className="panel wf__files">
          <h2 className="panel__title">Files</h2>
          {files.length ? <FileList files={files} onChange={setFiles} /> : null}
          <FileDrop compact={files.length > 0} accept=".pdf,application/pdf" multiple onFiles={(f) => setFiles((cur) => [...cur, ...f])} hint="PDF files" />
          {problems.length > 0 && <ul className="wf__problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <button className="btn btn--primary btn--lg btn--block" disabled={busy || problems.length > 0} onClick={start}>
            {busy ? <><Loader2 size={18} className="spin" /> Working…</> : <><Play size={18} /> Run on {files.length || ''} file{files.length === 1 ? '' : 's'}</>}
          </button>

          {run && (
            <div className="wf__run">
              <ul className="wf__status">
                {run.map((r, i) => (
                  <li key={i}>
                    {r.status === 'done' ? <CheckCircle2 size={16} className="ok" /> : r.status === 'error' ? <AlertCircle size={16} className="error" />
                      : r.status === 'running' ? <Loader2 size={16} className="spin" /> : <span className="wf__dot" />}
                    <span className="wf__fname">{r.name}</span>
                    <span className="muted small">{r.status === 'running' ? r.step : r.status === 'error' ? r.error : r.status === 'done' ? r.out?.name : 'Waiting'}</span>
                  </li>
                ))}
              </ul>
              {!busy && done.length > 0 && (
                <button className="btn btn--primary btn--block" onClick={downloadAll}><Download size={16} /> Download {done.length > 1 ? `all ${done.length} results (.zip)` : 'result'}</button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
