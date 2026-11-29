import { useState } from 'react';
import Icon from '../components/Icon.jsx';
import MediaPicker from '../components/MediaPicker.jsx';

/** Show a field only when its `showIf: [key, value]` condition matches. */
export const visible = (f, values) => !f.showIf || values[f.showIf[0]] === f.showIf[1];

/** One form control for a block field (types from server/blocks/registry.js). */
export default function FieldEditor({ field: f, value, onChange }) {
  const [picker, setPicker] = useState(false);

  switch (f.type) {
    case 'textarea':
      return <textarea rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'code':
      return <textarea className="aib-code" rows={8} value={value ?? ''} onChange={(e) => onChange(e.target.value)} spellCheck={false} />;
    case 'number':
      return <input type="number" min="0" max="999" value={value ?? 0} onChange={(e) => onChange(Number(e.target.value))} style={{ maxWidth: 120 }} />;
    case 'toggle':
      return (
        <label className="pb-toggle">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          <span>{value ? 'On' : 'Off'}</span>
        </label>
      );
    case 'select':
      return (
        <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          {(f.options || []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      );
    case 'color':
      return (
        <div className="pb-color">
          <input type="color" value={value || '#ffffff'} onChange={(e) => onChange(e.target.value)} />
          <span className="muted">{value || 'Default'}</span>
          {value && <button type="button" className="btn-ghost sm" onClick={() => onChange('')}>Reset</button>}
        </div>
      );
    case 'image':
      return (
        <div className="pb-image">
          {value ? <img src={value} alt="" /> : <div className="pb-image-empty">No image</div>}
          <div className="pb-image-btns">
            <button type="button" className="btn-ghost sm" onClick={() => setPicker(true)}><Icon name="image" size={13} /> {value ? 'Change' : 'Choose'}</button>
            {value && <button type="button" className="btn-ghost sm danger" onClick={() => onChange('')}>Remove</button>}
          </div>
          {picker && <MediaPicker onPick={({ url }) => { onChange(url); setPicker(false); }} onClose={() => setPicker(false)} />}
        </div>
      );
    case 'list':
      return <ListEditor field={f} value={Array.isArray(value) ? value : []} onChange={onChange} />;
    default:
      return <input value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={f.type === 'url' ? 'https://…' : ''} />;
  }
}

/** Repeating items (cards, FAQ questions, table rows…): add / remove / reorder. */
function ListEditor({ field: f, value, onChange }) {
  const blank = () => Object.fromEntries(f.fields.map((sf) => [sf.key, sf.def ?? (sf.type === 'toggle' ? false : '')]));
  const set = (i, k, v) => onChange(value.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= value.length) return; const l = [...value]; [l[i], l[j]] = [l[j], l[i]]; onChange(l); };
  return (
    <div className="pb-list">
      {value.map((it, i) => (
        <div className="pb-list-item" key={i}>
          <div className="pb-list-head">
            <b>#{i + 1}</b>
            <span className="muted pb-list-peek">{String(it[f.fields[0].key] || '').slice(0, 40)}</span>
            <button type="button" className="btn-ghost sm icon-only" onClick={() => move(i, -1)} disabled={i === 0} title="Up"><Icon name="up" size={12} /></button>
            <button type="button" className="btn-ghost sm icon-only" onClick={() => move(i, 1)} disabled={i === value.length - 1} title="Down"><Icon name="down" size={12} /></button>
            <button type="button" className="btn-ghost sm icon-only danger" onClick={() => onChange(value.filter((_, j) => j !== i))} title="Remove"><Icon name="trash" size={12} /></button>
          </div>
          {f.fields.map((sf) => (
            <div className="fld pb-fld" key={sf.key}>
              <label>{sf.label}</label>
              <FieldEditor field={sf} value={it[sf.key]} onChange={(v) => set(i, sf.key, v)} />
            </div>
          ))}
        </div>
      ))}
      <button type="button" className="btn-ghost sm" onClick={() => onChange([...value, blank()])}><Icon name="plus" size={13} /> Add {f.label.replace(/s$/, '').toLowerCase()}</button>
    </div>
  );
}
