import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Notice, Pill } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

// Super-admin only: the platform-wide AI provider + API key used by every
// tenant's AI landing builder and ad planner. Keys are write-only here — the
// server only ever returns a masked preview.
export default function PlatformAI() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ provider: 'anthropic', anthropicKey: '', anthropicModel: '', openaiKey: '', openaiModel: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  function apply(d) {
    setData(d);
    setForm({ provider: d.provider, anthropicKey: '', anthropicModel: d.anthropic.model, openaiKey: '', openaiModel: d.openai.model });
  }
  useEffect(() => { api('/superadmin/ai').then(apply).catch((e) => setMsg({ ok: false, text: e.message })); }, []);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(extra = {}) {
    setBusy(true); setMsg(null);
    try {
      const d = await api('/superadmin/ai', { method: 'PUT', body: { ...form, ...extra } });
      apply(d);
      setMsg({ ok: true, text: 'Saved.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  async function test() {
    setBusy(true); setMsg(null);
    try {
      const r = await api('/superadmin/ai/test', { method: 'POST' });
      setMsg(r.ok ? { ok: true, text: `Working — ${r.provider} replied.` } : { ok: false, text: r.error || 'Test failed.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  if (!data) return <div>{msg ? <Notice type="err">{msg.text}</Notice> : <p className="muted">Loading…</p>}</div>;

  const providers = [
    { id: 'anthropic', label: 'Claude (Anthropic)', keyField: 'anthropicKey', modelField: 'anthropicModel', info: data.anthropic, hint: 'console.anthropic.com → API keys (starts with sk-ant-api03-)', clear: 'clearAnthropicKey' },
    { id: 'openai', label: 'OpenAI', keyField: 'openaiKey', modelField: 'openaiModel', info: data.openai, hint: 'platform.openai.com → API keys (starts with sk-)', clear: 'clearOpenaiKey' },
  ];

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>AI settings</h1>
          <p className="muted" style={{ margin: 0 }}>Platform-wide API key for the AI landing builder and ad planner. Used for every merchant; usage is billed to this key.</p>
        </div>
        {data.configured ? <Pill color="#10b981">AI active</Pill> : <Pill color="#f59e0b">Not configured</Pill>}
      </div>

      {msg && <Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice>}

      <div className="card">
        <h3>Provider</h3>
        <div className="fr-actions" style={{ gap: 16, flexWrap: 'wrap' }}>
          {providers.map((p) => (
            <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="radio" name="provider" checked={form.provider === p.id} onChange={() => setForm((f) => ({ ...f, provider: p.id }))} />
              {p.label}
            </label>
          ))}
        </div>
      </div>

      {providers.map((p) => (
        <div className="card" key={p.id} style={{ opacity: form.provider === p.id ? 1 : 0.7 }}>
          <h3>{p.label} {form.provider === p.id && <Pill color="#0ea5e9" small>In use</Pill>}</h3>
          <label className="lbl">API key</label>
          <p className="muted" style={{ margin: '0 0 6px', fontSize: '.84rem' }}>
            {p.info.key.set
              ? <>Saved: <code>{p.info.key.masked}</code> {p.info.key.source === 'env' ? '(from server .env)' : '(set here)'} — leave empty to keep it.</>
              : <>No key yet. {p.hint}</>}
          </p>
          <input type="password" autoComplete="off" placeholder={p.info.key.set ? 'Paste a new key to replace' : 'Paste API key'} value={form[p.keyField]} onChange={set(p.keyField)} />
          <label className="lbl">Model</label>
          <input value={form[p.modelField]} onChange={set(p.modelField)} />
          {p.info.key.set && p.info.key.source === 'panel' && (
            <div className="fr-actions" style={{ marginTop: 8 }}>
              <button className="btn-ghost sm danger" disabled={busy} onClick={() => { if (confirm('Remove this saved key?')) save({ [p.clear]: true, [p.keyField]: '' }); }}>
                <Icon name="trash" size={14} /> Remove key
              </button>
            </div>
          )}
        </div>
      ))}

      <div className="fr-actions" style={{ gap: 8 }}>
        <button className="btn-primary" onClick={() => save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button className="btn-ghost" onClick={test} disabled={busy || !data.configured}><Icon name="check" size={15} /> Test connection</button>
      </div>
    </div>
  );
}
