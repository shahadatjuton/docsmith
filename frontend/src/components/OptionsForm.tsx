import type { Option } from '../tools';

type Values = Record<string, string | boolean>;

export function defaultValues(options: Option[] = []): Values {
  const v: Values = {};
  options.forEach((o) => {
    v[o.name] = o.default ?? (o.type === 'checkbox' ? false : o.type === 'select' ? o.options?.[0]?.value ?? '' : '');
  });
  return v;
}

export function visibleOptions(options: Option[] = [], values: Values) {
  return options.filter((o) => !o.showIf || o.showIf(values));
}

export default function OptionsForm({ options, values, onChange }: { options: Option[]; values: Values; onChange: (v: Values) => void }) {
  const set = (name: string, value: string | boolean) => onChange({ ...values, [name]: value });
  return (
    <div className="options">
      {visibleOptions(options, values).map((o) => {
        const id = `opt-${o.name}`;
        const value = values[o.name];
        if (o.type === 'checkbox') {
          return (
            <label key={o.name} className="check">
              <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(o.name, e.target.checked)} />
              <span>{o.label}</span>
            </label>
          );
        }
        return (
          <div key={o.name} className="field">
            <label htmlFor={id}>
              {o.label}
              {o.type === 'range' && <span className="muted"> — {String(value)}</span>}
            </label>
            {o.type === 'select' ? (
              <select id={id} value={String(value)} onChange={(e) => set(o.name, e.target.value)}>
                {o.options?.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            ) : o.type === 'textarea' ? (
              <textarea id={id} rows={4} value={String(value)} placeholder={o.placeholder} onChange={(e) => set(o.name, e.target.value)} />
            ) : (
              <input
                id={id}
                type={o.type}
                value={String(value)}
                placeholder={o.placeholder}
                min={o.min}
                max={o.max}
                step={o.step ?? (o.type === 'number' ? 'any' : undefined)}
                autoComplete={o.type === 'password' ? 'new-password' : undefined}
                onChange={(e) => set(o.name, e.target.value)}
              />
            )}
            {o.help && <small className="muted">{o.help}</small>}
          </div>
        );
      })}
    </div>
  );
}
