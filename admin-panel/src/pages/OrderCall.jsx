import { useEffect, useRef, useState } from 'react';
import { getToken } from '../api.js';
import { useFunnelApi } from '../funnel.jsx';
import ImageUploader from '../components/ImageUploader.jsx';
import Icon from '../components/Icon.jsx';
import { Notice } from '../components/ui.jsx';
import { num } from '../constants.js';

/**
 * Per-funnel settings for the confirmation call screen customers see right
 * after ordering, plus how it has performed over the last 30 days.
 */
export default function OrderCall() {
  const fapi = useFunnelApi();
  const [cfg, setCfg] = useState(null);
  const [stats, setStats] = useState(null);
  const [defaults, setDefaults] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  function apply(d) { setCfg(d.orderCall); setStats(d.stats); setDefaults(d.defaultTexts || {}); }
  useEffect(() => {
    setCfg(null);
    fapi('/order-call').then(apply).catch((e) => setMsg({ type: 'err', text: e.message }));
  }, [fapi]);

  const upd = (patch) => setCfg((c) => ({ ...c, ...patch }));
  const updText = (key, value) => setCfg((c) => ({ ...c, texts: { ...c.texts, [key]: value } }));

  async function save() {
    setBusy(true); setMsg(null);
    try {
      apply(await fapi('/order-call', { method: 'PUT', body: cfg }));
      setMsg({ type: 'ok', text: 'Saved.' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  if (!cfg) return msg ? <Notice type="err">{msg.text}</Notice> : <p className="muted">Loading…</p>;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Confirmation call</h1>
          <p className="page-sub">A call-style screen customers see on the page right after ordering.</p>
        </div>
      </div>

      {stats && stats.shown > 0 && (
        <div className="stat-grid">
          <Stat label="Shown" value={stats.shown} sub="Last 30 days" />
          <Stat label="Answered" value={stats.accepted} sub={pct(stats.accepted, stats.shown)} />
          <Stat label="Confirmed" value={stats.confirmed} sub={pct(stats.confirmed, stats.shown)} />
          <Stat label="Cancelled" value={stats.cancelled} sub={pct(stats.cancelled, stats.shown)} />
        </div>
      )}

      <div className="card">
        <div className="track-card-head">
          <h3>Call screen</h3>
          <label className="switch">
            <input type="checkbox" checked={cfg.enabled} disabled={!cfg.audioUrl} onChange={(e) => upd({ enabled: e.target.checked })} />
            <span>{cfg.enabled ? 'On' : 'Off'}</span>
          </label>
        </div>
        {!cfg.audioUrl && <p className="card-desc">Upload a voice file to turn this on.</p>}

        <div className="fld">
          <label>Voice message</label>
          <p className="fld-hint">Plays when the customer answers the call. MP3 works on every phone; M4A and OGG are also accepted, up to 10MB.</p>
          <AudioUploader value={cfg.audioUrl} onChange={(url) => upd({ audioUrl: url, enabled: url ? cfg.enabled : false })} />
        </div>
        <div className="fld">
          <label htmlFor="oc-name">Caller name</label>
          <input id="oc-name" value={cfg.callerName} maxLength={60} onChange={(e) => upd({ callerName: e.target.value })} placeholder="e.g. Khaleshaat" />
        </div>
        <div className="fld">
          <label htmlFor="oc-phone">Caller number</label>
          <p className="fld-hint">Shown under the name. Use your own support number. Left blank, the first helpline number from Settings is shown.</p>
          <input id="oc-phone" value={cfg.callerPhone || ''} maxLength={20} inputMode="tel" onChange={(e) => upd({ callerPhone: e.target.value })} placeholder="01XXXXXXXXX" />
        </div>
        <div className="fld">
          <label>Caller photo (optional)</label>
          <ImageUploader value={cfg.callerImage} onChange={(url) => upd({ callerImage: url })} />
        </div>

        {TEXT_GROUPS.map((group) => (
          <div key={group.title}>
            <h4>{group.title}</h4>
            <div className="two-col">
              {group.fields.map(([key, label]) => (
                <div className="fld" key={key}>
                  <label htmlFor={'oc-t-' + key}>{label}</label>
                  <input id={'oc-t-' + key} maxLength={120} value={cfg.texts?.[key] || ''} placeholder={defaults[key] || ''} onChange={(e) => updText(key, e.target.value)} />
                </div>
              ))}
            </div>
          </div>
        ))}

        <div className="save-bar">
          <button className="btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          {msg && <Notice type={msg.type}>{msg.text}</Notice>}
        </div>
      </div>

      <div className="card">
        <h3>How it works</h3>
        <p className="card-desc" style={{ margin: 0 }}>
          The screen appears 1–2 seconds after an order. It is not a phone call, so it costs nothing and only reaches
          customers still on the page. Their answer shows as a badge and a note on the order. It never changes the
          order status, so your team still decides what happens next.
        </p>
      </div>
    </div>
  );
}

// Every customer-facing line on the screen. Blank = the default in the placeholder.
const TEXT_GROUPS = [
  {
    title: 'While ringing',
    fields: [['ringing', 'Status line'], ['accept', 'Answer button'], ['decline', 'Decline button'], ['defaultName', 'Name if no caller name is set']],
  },
  {
    title: 'During the call',
    fields: [['answerPrompt', 'Prompt after the voice ends'], ['totalLabel', 'Label before the total'], ['confirm', 'Confirm button'], ['cancel', 'Cancel button'], ['later', 'Skip link']],
  },
  {
    title: 'When cancelling',
    fields: [['cancelAsk', 'Are-you-sure question'], ['cancelBack', 'Go back button'], ['cancelYes', 'Yes, cancel button']],
  },
  {
    title: 'After answering',
    fields: [['thanksConfirmed', 'Message after confirming'], ['thanksCancelled', 'Message after cancelling'], ['sendFailed', 'Message if sending fails']],
  },
];

const pct = (n, of) => (of ? Math.round((n / of) * 100) + '%' : '—');

function Stat({ label, value, sub }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{num(value)}</div>
      <div className="stat-sub">{sub}</div>
    </div>
  );
}

function AudioUploader({ value, onChange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inputRef = useRef();

  async function upload(file) {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      fd.append('audio', file);
      const res = await fetch('/api/admin/upload/audio', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + getToken() },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      onChange(data.url);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div>
      {value && <audio controls src={value} preload="none" style={{ width: '100%', maxWidth: 420, display: 'block', marginBottom: 8 }} />}
      <div className="upload-actions">
        <button type="button" className="btn-ghost sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          <Icon name="download" size={15} /> {busy ? 'Uploading…' : value ? 'Replace' : 'Upload voice file'}
        </button>
        {value && <button type="button" className="btn-ghost sm danger" onClick={() => onChange('')}>Remove</button>}
      </div>
      <input ref={inputRef} type="file" accept=".mp3,.m4a,.ogg,audio/mpeg,audio/mp4,audio/ogg" hidden onChange={(e) => upload(e.target.files[0])} />
      {err && <p className="err">{err}</p>}
    </div>
  );
}
