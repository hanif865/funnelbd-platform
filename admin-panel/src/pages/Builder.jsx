import { useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, getImpersonate } from '../api.js';
import { useFunnelApi, useFunnel } from '../funnel.jsx';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import VoiceTextarea from '../components/VoiceTextarea.jsx';
import MediaPicker from '../components/MediaPicker.jsx';
import SectionEditor from '../builder/SectionEditor.jsx';
import { HERO_STYLES } from '../constants.js';
import { BLOCKS, splitSections, joinSections, formatHtml, formatCss, shortcodesIn, renameSection, newSection } from '../builder/sections.js';

// Raw-HTML preview: the builder-preview endpoint returns a full HTML page (with
// the live checkout/gallery/shortcodes rendered), shown in an iframe via srcDoc.
async function fetchPreview(funnelId, html, css) {
  const qs = funnelId ? `?funnel=${encodeURIComponent(funnelId)}` : '';
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() };
  const imp = getImpersonate();
  if (imp) headers['X-Account-Id'] = imp;
  const res = await fetch('/api/admin/product/builder-preview' + qs, { method: 'POST', headers, body: JSON.stringify({ html, css }) });
  return res.text();
}

const SECTION_CHOICES = [
  { key: 'benefits', label: 'Benefits' },
  { key: 'usage', label: 'How to use' },
  { key: 'trust', label: 'Why trust us' },
  { key: 'reviews', label: 'Customer reviews' },
  { key: 'video', label: 'Product video' },
  { key: 'faq', label: 'FAQ' },
  { key: 'guarantee', label: 'Guarantee / return' },
  { key: 'urgency', label: 'Limited offer' },
  { key: 'specs', label: 'Size / spec table' },
  { key: 'delivery', label: 'Delivery & payment' },
];

const OPT_KEY = 'fbd_builder_opts';
function loadOpts() {
  try { return { hero: 'auto', gallery: 'hero', checkout: 'early', tone: 'bold', sections: ['benefits', 'trust', 'reviews', 'faq'], ...JSON.parse(localStorage.getItem(OPT_KEY) || '{}') }; }
  catch { return { hero: 'auto', gallery: 'hero', checkout: 'early', tone: 'bold', sections: ['benefits', 'trust', 'reviews', 'faq'] }; }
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
  const [productInfo, setProductInfo] = useState({ photoCount: 0, hasReviews: false, hasVideo: false });
  const [opts, setOpts] = useState(loadOpts);
  // Copy from the last AI run, written to the Landing page editor on save.
  const [fields, setFields] = useState(null);
  const [history, setHistory] = useState([]);
  const [syncEditor, setSyncEditor] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [srcDoc, setSrcDoc] = useState('');
  const [log, setLog] = useState([]);
  const [device, setDevice] = useState('desktop');
  const [tab, setTab] = useState('create');
  const [editing, setEditing] = useState(null);     // index of the section being edited
  const [aiFor, setAiFor] = useState(null);         // index of the section with the AI box open
  const [aiText, setAiText] = useState('');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const frameRef = useRef(null);

  const sections = useMemo(() => splitSections(html), [html]);

  useEffect(() => { try { localStorage.setItem(OPT_KEY, JSON.stringify(opts)); } catch { /* ignore */ } }, [opts]);

  // Load the funnel's current builder output.
  useEffect(() => {
    setLoaded(false);
    fapi('/product').then((d) => {
      const p = d.product || {};
      const b = p.builder || {};
      const c = p.content || {};
      setName(p.name || '');
      setHtml(b.html ? joinSections(splitSections(b.html)) : '');
      setCss(b.css ? formatCss(b.css) : '');
      setEnabled(!!b.enabled);
      setHistory(p.builderHistory || []);
      setProductInfo({ photoCount: (p.images || []).length, hasReviews: (c.reviewImages || []).length > 0, hasVideo: !!c.videoUrl });
      setLog([]);
      setLoaded(true);
      if (b.html) { refreshPreview(b.html, b.css || ''); setTab('sections'); }
    });
  }, [fapi]);

  useEffect(() => {
    api('/ai/status').then((d) => { setAiConfigured(!!d.configured); setProvider(d.provider || ''); }).catch(() => {});
  }, []);

  async function refreshPreview(h = html, c = css) {
    setBusy('preview');
    try { setSrcDoc(await fetchPreview(funnelId, h, c)); }
    catch (e) { setErr('Preview failed: ' + e.message); }
    finally { setBusy(''); }
  }

  /** Replace the section list, rebuild the page HTML and refresh the preview. */
  function commitSections(list, nextCss = css) {
    const nextHtml = joinSections(list);
    setHtml(nextHtml);
    if (nextCss !== css) setCss(nextCss);
    refreshPreview(nextHtml, nextCss);
  }

  function takeAiResult(r, label) {
    const h = joinSections(splitSections(r.html || ''));
    const c = formatCss(r.css || '');
    setHtml(h); setCss(c);
    if (r.fields) setFields(r.fields);
    setLog((l) => [{ t: 'AI', text: label }, ...l]);
    refreshPreview(h, c);
  }

  async function generate() {
    if (!name.trim()) { setErr('Enter the product name.'); return; }
    if (html && !confirm('Create a new design? The current one stays in Versions after you save.')) return;
    setBusy('generate'); setErr(''); setMsg('');
    try {
      const r = await fapi('/ai/landing-html', { method: 'POST', body: { productName: name, details, language: 'bn', options: { ...opts, ...productInfo } } });
      takeAiResult(r, 'New design created');
      setTab('sections');
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  async function applyEdit() {
    if (!instruction.trim()) return;
    setBusy('edit'); setErr(''); setMsg('');
    try {
      const r = await fapi('/ai/landing-html', { method: 'POST', body: { currentHtml: html, currentCss: css, instruction, language: 'bn', options: { ...opts, ...productInfo } } });
      takeAiResult(r, instruction);
      setInstruction('');
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  async function aiSection(i) {
    if (!aiText.trim()) return;
    setBusy('section'); setErr('');
    try {
      const r = await fapi('/ai/landing-html', { method: 'POST', body: { sectionHtml: sections[i].html, instruction: aiText, language: 'bn' } });
      if (!r.html || !r.html.trim()) throw new Error('The AI returned an empty section — nothing was changed.');
      const list = [...sections];
      list[i] = { ...list[i], html: formatHtml(r.html) };
      commitSections(list, r.css ? formatCss(css + '\n' + r.css) : css);
      setLog((l) => [{ t: sections[i].name, text: aiText }, ...l]);
      setAiText(''); setAiFor(null);
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  const move = (i, d) => { const j = i + d; if (j < 0 || j >= sections.length) return; const l = [...sections]; [l[i], l[j]] = [l[j], l[i]]; commitSections(l); };
  const duplicate = (i) => { const l = [...sections]; l.splice(i + 1, 0, { ...sections[i], id: sections[i].id + 'c' }); commitSections(l); };
  const remove = (i) => {
    const s = sections[i];
    if (shortcodesIn(s.html).includes('[checkout]') && !confirm('This section holds the ORDER FORM. Without it nobody can order. Delete anyway?')) return;
    if (!confirm(`Delete the "${s.name}" section?`)) return;
    commitSections(sections.filter((_, k) => k !== i));
  };
  const rename = (i) => {
    const n = prompt('Section name (only you see this):', sections[i].name);
    if (!n || !n.trim()) return;
    const l = [...sections]; l[i] = { ...l[i], name: n.trim(), html: renameSection(l[i].html, n.trim()) }; commitSections(l);
  };
  const addBlock = (b) => {
    const s = newSection(b.name, b.code);
    commitSections([...sections, s]);
    setMsg(`"${b.name}" added at the end of the page — use ↑ to move it.`);
    setTab('sections');
  };
  const addImage = ({ url, name: n }) => {
    setPicker(false);
    commitSections([...sections, newSection('Image', `<img class="fk-photo" src="${url}" alt="${(n || '').replace(/"/g, '')}">`)]);
    setMsg('Image section added at the end of the page — use ↑ to move it.');
    setTab('sections');
  };
  const addText = () => {
    commitSections([...sections, newSection('Text', '<h2 class="fk-h">নতুন শিরোনাম</h2>\n<p class="fk-text">এখানে লেখা লিখুন।</p>')]);
    setTab('sections');
  };

  // Scroll the preview to a section and flash it.
  function focusSection(i) {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    const named = doc.querySelectorAll('[data-fk-section]');
    const el = named.length === sections.length ? named[i] : doc.querySelectorAll('.fk-builder-body > *')[i];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.style.transition = 'box-shadow .3s'; el.style.boxShadow = 'inset 0 0 0 3px #e11d48';
    setTimeout(() => { el.style.boxShadow = ''; }, 1400);
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); setMsg(`Copied ${t}`); } catch { setMsg(t); }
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
      if (sync) setFields(null);
      setMsg((enabled ? 'Saved — the AI design is live on the page.' : 'Saved as draft (turn on “Live on page” to publish).') + (sync ? ' Landing page editor texts updated too.' : ''));
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  const anyBusy = !!busy;
  const hasCheckout = shortcodesIn(html).includes('[checkout]') || /fk-dyn-checkout/.test(html);
  const setOpt = (k, v) => setOpts((o) => ({ ...o, [k]: v }));
  const toggleSection = (k) => setOpts((o) => ({ ...o, sections: o.sections.includes(k) ? o.sections.filter((x) => x !== k) : [...o.sections, k] }));

  return (
    <div className="aib">
      <div className="page-head">
        <div>
          <h1>AI landing builder</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
            AI designs the page in sections. Edit any section in place, move it, or ask AI to change just that part. Live blocks keep your order form, gallery and reviews real.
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
            <label className="builder-live-toggle" title="Also write the AI's headline, benefits and texts (incl. order-form button/titles) into the Landing page editor">
              <input type="checkbox" checked={syncEditor} onChange={(e) => setSyncEditor(e.target.checked)} />
              <span>Update page editor texts</span>
            </label>
          )}
          {history.length > 0 && (
            <select className="funnel-filter" value="" title="Bring back an earlier saved design (then Save to keep it)"
              onChange={(e) => {
                const h = history[Number(e.target.value)];
                if (!h) return;
                if (html && !confirm('Load this earlier version into the editor? Nothing is saved until you click Save.')) return;
                const nh = joinSections(splitSections(h.html || '')); const nc = formatCss(h.css || '');
                setHtml(nh); setCss(nc); setFields(null); refreshPreview(nh, nc); setTab('sections');
                setMsg('Earlier version loaded — click Save to make it the current design.');
              }}>
              <option value="">Versions ({history.length})</option>
              {history.map((h, i) => <option key={i} value={i}>{new Date(h.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</option>)}
            </select>
          )}
          <button className="btn-primary" onClick={save} disabled={anyBusy || !loaded || !html}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      {!aiConfigured && <div style={{ margin: '0 0 10px' }}><Notice type="warn">AI is not configured yet — the platform super-admin can add an API key under Platform → AI settings. You can still build and edit sections by hand.</Notice></div>}
      {aiConfigured && provider && <p className="muted" style={{ margin: '0 0 10px', fontSize: '0.82rem' }}>AI provider: <b>{provider === 'openai' ? 'OpenAI (GPT)' : 'Claude (Anthropic)'}</b></p>}
      {err && <div style={{ margin: '0 0 10px' }}><Notice type="err">{err}</Notice></div>}
      {msg && <div style={{ margin: '0 0 10px' }}><Notice type="ok">{msg}</Notice></div>}
      {html && !hasCheckout && <div style={{ margin: '0 0 10px' }}><Notice type="warn">This page has no order form. Add the <b>Order form</b> block (Blocks tab) so customers can order.</Notice></div>}

      <div className="aib-shell">
        <aside className="aib-panel">
          <div className="aib-tabs">
            {[['create', '✨ Create'], ['sections', `☰ Sections${sections.length ? ` (${sections.length})` : ''}`], ['blocks', '🧩 Blocks'], ['code', '</> Code']].map(([k, l]) => (
              <button key={k} className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>

          {tab === 'create' && (
            <div className="card">
              <div className="fld">
                <label>Product name</label>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="যেমন: ম্যাগনেটিক স্লিমিং বেল্ট" />
              </div>
              <div className="fld">
                <label>Details / selling points <span className="muted">(optional)</span></label>
                <VoiceTextarea rows={3} value={details} onChange={setDetails} placeholder="ফিচার, উপকারিতা, টার্গেট কাস্টমার, অফার…" />
              </div>

              <div className="aib-opts">
                <div className="fld">
                  <label>Hero layout</label>
                  <select value={opts.hero} onChange={(e) => setOpt('hero', e.target.value)}>
                    <option value="auto">Let AI decide</option>
                    {HERO_STYLES.map((h) => <option key={h.key} value={h.key}>{h.label}</option>)}
                  </select>
                </div>
                <div className="fld">
                  <label>Gallery slider</label>
                  <select value={opts.gallery} onChange={(e) => setOpt('gallery', e.target.value)}>
                    <option value="hero">In the hero (top)</option>
                    <option value="after-checkout">Below the order form</option>
                    <option value="none">Don’t use (single photos only)</option>
                  </select>
                </div>
                <div className="fld">
                  <label>Order form position</label>
                  <select value={opts.checkout} onChange={(e) => setOpt('checkout', e.target.value)}>
                    <option value="early">Right after the hero</option>
                    <option value="middle">In the middle (after benefits)</option>
                    <option value="end">Near the end</option>
                  </select>
                </div>
                <div className="fld">
                  <label>Tone</label>
                  <select value={opts.tone} onChange={(e) => setOpt('tone', e.target.value)}>
                    <option value="bold">Bold &amp; urgent</option>
                    <option value="friendly">Warm &amp; friendly</option>
                    <option value="premium">Premium &amp; calm</option>
                    <option value="simple">Simple &amp; clear</option>
                  </select>
                </div>
              </div>
              <div className="fld">
                <label>Sections to include</label>
                <div className="aib-chips">
                  {SECTION_CHOICES.map((s) => {
                    const unavailable = (s.key === 'reviews' && !productInfo.hasReviews) || (s.key === 'video' && !productInfo.hasVideo);
                    return (
                      <label key={s.key} className={'aib-chip' + (opts.sections.includes(s.key) ? ' on' : '') + (unavailable ? ' off' : '')} title={unavailable ? 'Add review images / a video in the Landing page editor first' : ''}>
                        <input type="checkbox" checked={opts.sections.includes(s.key)} disabled={unavailable} onChange={() => toggleSection(s.key)} /> {s.label}
                      </label>
                    );
                  })}
                </div>
                <p className="muted" style={{ fontSize: '.76rem', margin: '6px 0 0' }}>Uses your {productInfo.photoCount} gallery photo{productInfo.photoCount === 1 ? '' : 's'}{productInfo.hasReviews ? ', review images' : ''}{productInfo.hasVideo ? ' and video' : ''}.</p>
              </div>
              <button className="btn-primary" style={{ width: '100%' }} onClick={generate} disabled={anyBusy || !aiConfigured}>
                {busy === 'generate' ? 'Designing… (up to a minute)' : (html ? '✨ Create a new design' : '✨ Create design')}
              </button>
            </div>
          )}

          {tab === 'sections' && (
            <>
              <div className="card sec-list-card">
                {sections.length === 0 && <p className="muted" style={{ margin: 0 }}>No sections yet. Create a design, or add blocks from the Blocks tab.</p>}
                <ol className="sec-list">
                  {sections.map((s, i) => {
                    const codes = shortcodesIn(s.html);
                    return (
                      <li key={s.id + i} className="sec-item">
                        <div className="sec-item-head" onClick={() => focusSection(i)} title="Show in preview">
                          <span className="sec-num">{i + 1}</span>
                          <b className="sec-name">{s.name}</b>
                          {codes.slice(0, 3).map((c, k) => {
                            const b = BLOCKS.find((x) => c.startsWith(x.code.split(' ')[0].replace(']', '')));
                            return <span key={k} className="sec-badge" title={c}>{b ? b.icon : '🧩'} {b ? b.name : c}</span>;
                          })}
                        </div>
                        <div className="sec-actions">
                          <button className="btn-primary sm" onClick={() => setEditing(i)}><Icon name="edit" size={13} /> Edit</button>
                          {aiConfigured && <button className="btn-ghost sm" onClick={() => { setAiFor(aiFor === i ? null : i); setAiText(''); }}>✨ AI</button>}
                          <button className="btn-ghost sm icon-only" onClick={() => move(i, -1)} disabled={i === 0} title="Move up"><Icon name="up" size={13} /></button>
                          <button className="btn-ghost sm icon-only" onClick={() => move(i, 1)} disabled={i === sections.length - 1} title="Move down"><Icon name="down" size={13} /></button>
                          <button className="btn-ghost sm icon-only" onClick={() => duplicate(i)} title="Duplicate"><Icon name="copy" size={13} /></button>
                          <button className="btn-ghost sm icon-only" onClick={() => rename(i)} title="Rename">Aa</button>
                          <button className="btn-ghost sm icon-only danger" onClick={() => remove(i)} title="Delete"><Icon name="trash" size={13} /></button>
                        </div>
                        {aiFor === i && (
                          <div className="sec-ai">
                            <VoiceTextarea rows={2} autoFocus value={aiText} onChange={setAiText} placeholder="এই সেকশনে কী বদলাবে? যেমন: লেখা ছোট করো, ৩টা পয়েন্ট যোগ করো, রং সবুজ করো" />
                            <button className="btn-primary sm" onClick={() => aiSection(i)} disabled={anyBusy || !aiText.trim()}>{busy === 'section' ? 'Working…' : 'Change this section'}</button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <div className="fr-actions" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                  <button className="btn-ghost sm" onClick={addText}><Icon name="plus" size={13} /> Text section</button>
                  <button className="btn-ghost sm" onClick={() => setPicker(true)}><Icon name="image" size={13} /> Image section</button>
                  <button className="btn-ghost sm" onClick={() => setTab('blocks')}>🧩 Live block</button>
                </div>
              </div>

              {aiConfigured && html && (
                <div className="card">
                  <label className="lbl" style={{ marginTop: 0 }}>Ask AI to change the whole page</label>
                  <VoiceTextarea rows={2} value={instruction} onChange={setInstruction} placeholder="যেমন: পুরো পেজের রং সবুজ করো, একটা FAQ সেকশন যোগ করো…" />
                  <button className="btn-primary sm" style={{ marginTop: 8 }} onClick={applyEdit} disabled={anyBusy || !instruction.trim()}>{busy === 'edit' ? 'Working…' : 'Apply to page'}</button>
                  {log.length > 0 && <ul className="aib-log">{log.map((e, i) => <li key={i}><b>{e.t}:</b> {e.text}</li>)}</ul>}
                </div>
              )}
            </>
          )}

          {tab === 'blocks' && (
            <div className="card">
              <p className="muted" style={{ marginTop: 0, fontSize: '.84rem' }}>
                Live blocks show real data from your store and update by themselves. <b>Add</b> puts one in a new section; or <b>copy</b> the short code and paste it anywhere inside a section.
              </p>
              <ul className="block-list">
                {BLOCKS.map((b) => (
                  <li key={b.code}>
                    <span className="block-icon">{b.icon}</span>
                    <div className="block-text"><b>{b.name}</b><span>{b.desc}</span><code>{b.code}</code></div>
                    <div className="block-btns">
                      <button className="btn-primary sm" onClick={() => addBlock(b)}>Add</button>
                      <button className="btn-ghost sm icon-only" onClick={() => copyText(b.code)} title="Copy code"><Icon name="copy" size={13} /></button>
                    </div>
                  </li>
                ))}
                <li>
                  <span className="block-icon">🗂️</span>
                  <div className="block-text"><b>Image from Media library</b><span>Any picture you uploaded.</span></div>
                  <div className="block-btns"><button className="btn-primary sm" onClick={() => setPicker(true)}>Add</button></div>
                </li>
              </ul>
            </div>
          )}

          {tab === 'code' && (
            <div className="card">
              <p className="muted" style={{ marginTop: 0, fontSize: '.84rem' }}>The whole page, formatted. For small changes use <b>Sections → Edit</b> instead.</p>
              <div className="fld"><label>HTML</label><textarea className="aib-code" rows={16} value={html} onChange={(e) => setHtml(e.target.value)} spellCheck={false} /></div>
              <div className="fld"><label>CSS</label><textarea className="aib-code" rows={8} value={css} onChange={(e) => setCss(e.target.value)} spellCheck={false} /></div>
              <div className="fr-actions" style={{ gap: 6 }}>
                <button className="btn-ghost sm" onClick={() => { const h = joinSections(splitSections(html)); const c = formatCss(css); setHtml(h); setCss(c); refreshPreview(h, c); }}>Format &amp; refresh preview</button>
              </div>
            </div>
          )}
        </aside>

        <div className="aib-preview-wrap">
          <div className="aib-preview-bar">
            <span className="muted" style={{ fontSize: '0.82rem' }}>{busy === 'preview' ? 'Loading preview…' : 'Live preview (order form, gallery and blocks are real)'}</span>
            {html && <button className="btn-ghost sm" onClick={() => refreshPreview()} disabled={anyBusy}><Icon name="refresh" size={13} /> Refresh</button>}
          </div>
          <div className={'aib-preview-stage ' + (device === 'mobile' ? 'is-mobile' : '')}>
            {html ? <iframe ref={frameRef} title="preview" className="aib-iframe" srcDoc={srcDoc} /> : (
              <div className="aib-empty"><div style={{ fontSize: 40 }}>✨</div><p>Fill in the product and click <b>Create design</b> — the live preview shows here.</p></div>
            )}
          </div>
        </div>
      </div>

      {editing != null && sections[editing] && (
        <SectionEditor
          section={sections[editing]}
          css={css}
          onClose={() => setEditing(null)}
          onSave={(newHtml) => {
            const l = [...sections]; l[editing] = { ...l[editing], html: newHtml }; commitSections(l); setEditing(null);
          }}
        />
      )}
      {picker && <MediaPicker onPick={addImage} onClose={() => setPicker(false)} title="Add an image section" />}
    </div>
  );
}
