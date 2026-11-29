import { useEffect, useRef, useState } from 'react';
import { api, getToken, getImpersonate } from '../api.js';
import { useFunnelApi, useFunnel } from '../funnel.jsx';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

// Raw-HTML preview: the builder-preview endpoint returns a full HTML page (with
// the live checkout/gallery injected), which we drop into an iframe via srcDoc.
async function fetchPreview(funnelId, html, css) {
  const qs = funnelId ? `?funnel=${encodeURIComponent(funnelId)}` : '';
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() };
  const imp = getImpersonate();
  if (imp) headers['X-Account-Id'] = imp;
  const res = await fetch('/api/admin/product/builder-preview' + qs, {
    method: 'POST',
    headers,
    body: JSON.stringify({ html, css }),
  });
  return res.text();
}

export default function Builder() {
  const fapi = useFunnelApi();
  const { current, funnelId } = useFunnel();
  const [loaded, setLoaded] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(true);
  const [provider, setProvider] = useState('');
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const [instruction, setInstruction] = useState('');
  const [html, setHtml] = useState('');
  const [css, setCss] = useState('');
  // Copy from the last AI run, written to the Landing page editor on save.
  const [fields, setFields] = useState(null);
  // Earlier saved designs (newest first) — restore after a bad save.
  const [history, setHistory] = useState([]);
  const [syncEditor, setSyncEditor] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [srcDoc, setSrcDoc] = useState('');
  const [log, setLog] = useState([]);
  const [device, setDevice] = useState('desktop');
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState('');       // '', 'generate', 'edit', 'preview', 'save'
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const codeDirty = useRef(false);

  // Load the funnel's current builder output + AI availability.
  useEffect(() => {
    setLoaded(false);
    fapi('/product').then((d) => {
      const p = d.product || {};
      const b = p.builder || {};
      setName(p.name || '');
      setHtml(b.html || '');
      setCss(b.css || '');
      setEnabled(!!b.enabled);
      setHistory(p.builderHistory || []);
      setLog([]);
      setLoaded(true);
      if (b.html) refreshPreview(b.html, b.css || '');
    });
  }, [fapi]);

  useEffect(() => {
    api('/ai/status').then((d) => { setAiConfigured(!!d.configured); setProvider(d.provider || ''); }).catch(() => {});
  }, []);

  async function refreshPreview(h = html, c = css) {
    setBusy('preview');
    try {
      setSrcDoc(await fetchPreview(funnelId, h, c));
    } catch (e) {
      setErr('Preview failed: ' + e.message);
    } finally {
      setBusy('');
    }
  }

  async function generate() {
    if (!name.trim()) { setErr('প্রোডাক্টের নাম দিন।'); return; }
    setBusy('generate'); setErr(''); setMsg('');
    try {
      const r = await fapi('/ai/landing-html', { method: 'POST', body: { productName: name, details, language: 'bn' } });
      setHtml(r.html); setCss(r.css); codeDirty.current = false;
      if (r.fields) setFields(r.fields);
      if (r.fields) setFields(r.fields);
      setLog((l) => [{ t: 'AI', text: 'নতুন ডিজাইন তৈরি হয়েছে' }, ...l]);
      await refreshPreview(r.html, r.css);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy('');
    }
  }

  async function applyEdit() {
    if (!instruction.trim()) return;
    setBusy('edit'); setErr(''); setMsg('');
    try {
      const r = await fapi('/ai/landing-html', { method: 'POST', body: { currentHtml: html, currentCss: css, instruction, language: 'bn' } });
      setHtml(r.html); setCss(r.css); codeDirty.current = false;
      setLog((l) => [{ t: 'You', text: instruction }, ...l]);
      setInstruction('');
      await refreshPreview(r.html, r.css);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy('');
    }
  }

  async function save() {
    setBusy('save'); setErr(''); setMsg('');
    try {
      const sync = syncEditor && fields;
      const body = { builder: { enabled, html, css } };
      if (sync) {
        if (fields.name) body.name = fields.name;
        if (fields.description) body.description = fields.description;
        if (fields.content && Object.keys(fields.content).length) body.content = fields.content;
      }
      const saved = await fapi('/product', { method: 'PUT', body });
      setHistory(saved.product?.builderHistory || []);
      if (sync) setFields(null); // applied — don't re-apply on the next save
      setMsg((enabled ? 'Saved — the AI design is live on the page.' : 'Saved as draft (turn on “Live on page” to publish).') + (sync ? ' Landing page editor texts updated too.' : ''));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy('');
    }
  }

  const anyBusy = !!busy;

  return (
    <div className="aib">
      <div className="page-head">
        <div>
          <h1>AI landing builder</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
            Describe the product; AI writes a landing page that fits your system. The order form, offers and gallery stay live. Refine it by asking for changes.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="seg">
            <button className={device === 'desktop' ? 'is-active' : ''} onClick={() => setDevice('desktop')} title="Desktop"><Icon name="monitor" size={15} /></button>
            <button className={device === 'mobile' ? 'is-active' : ''} onClick={() => setDevice('mobile')} title="Mobile"><Icon name="smartphone" size={15} /></button>
          </div>
          <label className="builder-live-toggle" title="Show this AI design on the live page">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>Live on page</span>
          </label>
          <a className="btn-ghost sm" href={current?.slug ? `/funnel-step/${current.slug}/` : '/funnel-step/checkout/'} target="_blank" rel="noreferrer">Live page <Icon name="external" size={14} /></a>
          {fields && (
            <label className="builder-live-toggle" title="Also write the AI's headline, benefits and texts (incl. order-form button/titles) into the Landing page & funnel editor">
              <input type="checkbox" checked={syncEditor} onChange={(e) => setSyncEditor(e.target.checked)} />
              <span>Update page editor texts</span>
            </label>
          )}
          {history.length > 0 && (
            <select
              className="funnel-filter"
              value=""
              title="Bring back an earlier saved design (then Save to keep it)"
              onChange={(e) => {
                const h = history[Number(e.target.value)];
                if (!h) return;
                if (html && !confirm('Load this earlier version? Your current unsaved changes will be replaced in the editor (nothing is saved until you click Save).')) return;
                setHtml(h.html || ''); setCss(h.css || ''); codeDirty.current = false; setFields(null);
                refreshPreview(h.html || '', h.css || '');
                setMsg('Earlier version loaded — click Save to make it the current design.');
              }}
            >
              <option value="">Versions ({history.length})</option>
              {history.map((h, i) => (
                <option key={i} value={i}>{new Date(h.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</option>
              ))}
            </select>
          )}
          <button className="btn-primary" onClick={save} disabled={anyBusy || !loaded || !html}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      {!aiConfigured && (
        <div style={{ margin: '0 0 10px' }}>
          <Notice type="warn">
            AI is not configured yet — the platform super-admin can add an API key under Platform → AI settings.
            You can still paste/edit HTML manually below.
          </Notice>
        </div>
      )}
      {aiConfigured && provider && (
        <p className="muted" style={{ margin: '0 0 10px', fontSize: '0.82rem' }}>
          AI provider: <b>{provider === 'openai' ? 'OpenAI (GPT)' : 'Claude (Anthropic)'}</b>
        </p>
      )}
      {err && <div style={{ margin: '0 0 10px' }}><Notice type="err">{err}</Notice></div>}
      {msg && <div style={{ margin: '0 0 10px' }}><Notice type="ok">{msg}</Notice></div>}

      <div className="aib-shell">
        {/* ── Controls ── */}
        <aside className="aib-panel">
          <div className="card">
            <h3 style={{ marginTop: 0 }}>১. প্রোডাক্টের তথ্য দিন</h3>
            <div className="fld">
              <label>প্রোডাক্টের নাম</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="যেমন: ম্যাগনেটিক স্লিমিং বেল্ট" />
            </div>
            <div className="fld">
              <label>বিস্তারিত / সেলিং পয়েন্ট <span className="muted">(ঐচ্ছিক)</span></label>
              <textarea rows={4} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="ফিচার, উপকারিতা, টার্গেট কাস্টমার, অফার আইডিয়া, টোন…" />
            </div>
            <button className="btn-primary" style={{ width: '100%' }} onClick={generate} disabled={anyBusy || !aiConfigured}>
              {busy === 'generate' ? 'তৈরি হচ্ছে…' : (html ? '✨ নতুন করে ডিজাইন করো' : '✨ ডিজাইন তৈরি করো')}
            </button>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>২. পরিবর্তন চাও?</h3>
            <p className="muted" style={{ marginTop: 0, fontSize: '0.84rem' }}>প্রিভিউ দেখে যা বদলাতে চাও লিখে দাও — AI ঠিক করে দেবে।</p>
            <div className="fld">
              <textarea rows={3} value={instruction} onChange={(e) => setInstruction(e.target.value)}
                placeholder="যেমন: হিরো সেকশনের রং সবুজ করো, উপরে একটা আর্জেন্সি টাইমার যোগ করো, রিভিউ সেকশন বড় করো…"
                disabled={!html || !aiConfigured} />
            </div>
            <button className="btn-primary" style={{ width: '100%' }} onClick={applyEdit} disabled={anyBusy || !html || !aiConfigured || !instruction.trim()}>
              {busy === 'edit' ? 'ঠিক করা হচ্ছে…' : 'পরিবর্তন প্রয়োগ করো'}
            </button>

            {log.length > 0 && (
              <ul className="aib-log">
                {log.map((e, i) => (
                  <li key={i}><b>{e.t}:</b> {e.text}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <button className="btn-ghost sm" onClick={() => setShowCode((s) => !s)} style={{ width: '100%' }}>
              {showCode ? 'HTML/CSS কোড লুকাও' : '< > HTML/CSS কোড দেখো / এডিট করো'}
            </button>
            {showCode && (
              <div style={{ marginTop: 10 }}>
                <div className="fld">
                  <label>HTML</label>
                  <textarea className="aib-code" rows={10} value={html} onChange={(e) => { setHtml(e.target.value); codeDirty.current = true; }} spellCheck={false} />
                </div>
                <div className="fld">
                  <label>CSS</label>
                  <textarea className="aib-code" rows={6} value={css} onChange={(e) => { setCss(e.target.value); codeDirty.current = true; }} spellCheck={false} />
                </div>
                <button className="btn-ghost sm" onClick={() => refreshPreview()} disabled={anyBusy}>প্রিভিউ রিফ্রেশ করো</button>
              </div>
            )}
          </div>
        </aside>

        {/* ── Live preview ── */}
        <div className="aib-preview-wrap">
          <div className="aib-preview-bar">
            <span className="muted" style={{ fontSize: '0.82rem' }}>
              {busy === 'preview' ? 'প্রিভিউ লোড হচ্ছে…' : 'লাইভ প্রিভিউ (checkout ও gallery আসল)'}
            </span>
            {html && <button className="btn-ghost sm" onClick={() => refreshPreview()} disabled={anyBusy}><Icon name="refresh" size={13} /> রিফ্রেশ</button>}
          </div>
          <div className={'aib-preview-stage ' + (device === 'mobile' ? 'is-mobile' : '')}>
            {html ? (
              <iframe title="preview" className="aib-iframe" srcDoc={srcDoc} />
            ) : (
              <div className="aib-empty">
                <div style={{ fontSize: 40 }}>✨</div>
                <p>প্রোডাক্টের তথ্য দিয়ে <b>“ডিজাইন তৈরি করো”</b> চাপো — এখানে লাইভ প্রিভিউ দেখাবে।</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
