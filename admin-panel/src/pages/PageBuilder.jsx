import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, getImpersonate } from '../api.js';
import { useFunnelApi, useFunnel } from '../funnel.jsx';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import VoiceTextarea from '../components/VoiceTextarea.jsx';
import FieldEditor, { visible } from '../blocks/FieldEditor.jsx';
import { BLOCK_TYPES, BLOCK_MAP, BLOCK_CATEGORIES, STYLE_FIELDS, newBlock, cleanBlocks } from '../../../server/blocks/registry.js';

async function fetchPreview(funnelId, blocks) {
  const qs = funnelId ? `?funnel=${encodeURIComponent(funnelId)}` : '';
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() };
  const imp = getImpersonate();
  if (imp) headers['X-Account-Id'] = imp;
  const res = await fetch('/api/admin/product/builder-preview' + qs, { method: 'POST', headers, body: JSON.stringify({ blocks }) });
  return res.text();
}

const SECTIONS = [
  ['benefits', 'Benefits'], ['usage', 'How to use'], ['trust', 'Why trust us'], ['reviews', 'Customer reviews'], ['video', 'Product video'],
  ['faq', 'FAQ'], ['guarantee', 'Guarantee'], ['urgency', 'Limited offer'], ['specs', 'Spec table'], ['delivery', 'Delivery info'],
];
const HERO_CHOICES = [['auto', 'Let AI decide'], ['title-desc-top', 'Text above picture'], ['gallery-first', 'Picture above text'], ['split', 'Picture left, text right'], ['split-reverse', 'Text left, picture right'], ['overlay', 'Text on the picture'], ['card', 'Coloured headline card']];
const OPT_KEY = 'fbd_pagebuilder_opts';
const loadOpts = () => {
  const d = { hero: 'auto', gallery: 'hero', checkout: 'early', tone: 'bold', sections: ['benefits', 'trust', 'reviews', 'faq'] };
  try { return { ...d, ...JSON.parse(localStorage.getItem(OPT_KEY) || '{}') }; } catch { return d; }
};

/** One-line summary of a block for the list. */
function summary(b) {
  const p = b.props || {};
  const t = p.title || p.text || p.q || (p.items && p.items[0] && (p.items[0].title || p.items[0].text)) || '';
  return String(t).replace(/\s+/g, ' ').slice(0, 48);
}

export default function PageBuilder() {
  const fapi = useFunnelApi();
  const { current, funnelId } = useFunnel();
  const [loaded, setLoaded] = useState(false);
  const [blocks, setBlocks] = useState([]);
  const [enabled, setEnabled] = useState(false);
  const [history, setHistory] = useState([]);
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState('page');
  const [srcDoc, setSrcDoc] = useState('');
  const [device, setDevice] = useState('mobile');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [aiOk, setAiOk] = useState(false);
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const [opts, setOpts] = useState(loadOpts);
  const [info, setInfo] = useState({ photoCount: 0, hasReviews: false, hasVideo: false });
  const [pageAsk, setPageAsk] = useState('');
  const [blockAsk, setBlockAsk] = useState('');
  const [fields, setFields] = useState(null);
  const [syncEditor, setSyncEditor] = useState(true);
  const frameRef = useRef(null);
  const timer = useRef(null);

  useEffect(() => { try { localStorage.setItem(OPT_KEY, JSON.stringify(opts)); } catch { /* ignore */ } }, [opts]);
  useEffect(() => { api('/ai/status').then((d) => setAiOk(!!d.configured)).catch(() => {}); }, []);

  const refresh = useCallback(async (list) => {
    try { setSrcDoc(await fetchPreview(funnelId, list)); } catch (e) { setErr('Preview failed: ' + e.message); }
  }, [funnelId]);

  useEffect(() => {
    setLoaded(false);
    fapi('/product').then((d) => {
      const p = d.product || {};
      const pb = p.pageBlocks || {};
      const c = p.content || {};
      const list = cleanBlocks(pb.blocks || []);
      setBlocks(list); setEnabled(!!pb.enabled); setHistory(p.pageBlocksHistory || []);
      setName(p.name || ''); setInfo({ photoCount: (p.images || []).length, hasReviews: (c.reviewImages || []).length > 0, hasVideo: !!c.videoUrl });
      setSel(null); setDirty(false); setLoaded(true);
      setTab(list.length ? 'page' : 'ai');
      refresh(list);
    });
  }, [fapi, refresh]);

  /** Change the page; preview refreshes shortly after typing stops. */
  function update(list, { now = false } = {}) {
    setBlocks(list); setDirty(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => refresh(list), now ? 0 : 600);
  }

  const selIndex = blocks.findIndex((b) => b.id === sel);
  const selBlock = selIndex >= 0 ? blocks[selIndex] : null;
  const def = selBlock ? BLOCK_MAP[selBlock.type] : null;

  const setProp = (k, v) => update(blocks.map((b) => (b.id === sel ? { ...b, props: { ...b.props, [k]: v } } : b)));
  const setStyle = (k, v) => update(blocks.map((b) => (b.id === sel ? { ...b, style: { ...b.style, [k]: v } } : b)));
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= blocks.length) return; const l = [...blocks]; [l[i], l[j]] = [l[j], l[i]]; update(l, { now: true }); };
  const dup = (i) => { const c = { ...blocks[i], id: 'b' + Math.random().toString(36).slice(2, 9) }; if (BLOCK_MAP[c.type].once) { setErr(`${BLOCK_MAP[c.type].name} can only be on the page once.`); return; } const l = [...blocks]; l.splice(i + 1, 0, c); update(l, { now: true }); setSel(c.id); };
  const del = (i) => {
    const b = blocks[i];
    if (b.type === 'checkout' && !confirm('This is the ORDER FORM — without it nobody can order. Remove anyway?')) return;
    if (b.type !== 'checkout' && !confirm(`Remove the "${BLOCK_MAP[b.type].name}" block?`)) return;
    update(blocks.filter((_, k) => k !== i), { now: true }); setSel(null);
  };
  function add(type) {
    const def2 = BLOCK_MAP[type];
    if (def2.once && blocks.some((b) => b.type === type)) { setErr(`${def2.name} is already on the page.`); return; }
    const nb = newBlock(type);
    const at = selIndex >= 0 ? selIndex + 1 : blocks.length;
    const l = [...blocks]; l.splice(at, 0, nb);
    update(l, { now: true }); setSel(nb.id); setTab('page'); setErr('');
  }

  // Click a block in the preview to edit it; highlight the selected one.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const onLoad = () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      const st = doc.createElement('style');
      st.textContent = '[data-block]{cursor:pointer;transition:box-shadow .15s}[data-block]:hover{box-shadow:inset 0 0 0 2px rgba(225,29,72,.35)}[data-block].pb-sel{box-shadow:inset 0 0 0 3px #e11d48}';
      doc.head.appendChild(st);
      doc.addEventListener('click', (e) => {
        const el = e.target.closest('[data-block]');
        if (!el) return;
        if (e.target.closest('a,button,input,select,textarea,label,summary')) e.preventDefault();
        setSel(el.getAttribute('data-block')); setTab('page');
      }, true);
      mark();
    };
    frame.addEventListener('load', onLoad);
    return () => frame.removeEventListener('load', onLoad);
  }, [srcDoc]); // eslint-disable-line react-hooks/exhaustive-deps

  function mark(scroll = false) {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    doc.querySelectorAll('[data-block].pb-sel').forEach((el) => el.classList.remove('pb-sel'));
    const el = sel && doc.querySelector(`[data-block="${sel}"]`);
    if (el) {
      el.classList.add('pb-sel');
      // Scroll only inside the preview (scrollIntoView would also move the admin page).
      if (scroll) doc.defaultView.scrollTo({ top: el.getBoundingClientRect().top + doc.defaultView.scrollY - 8, behavior: 'smooth' });
    }
  }
  useEffect(() => { mark(true); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  async function generate() {
    if (!name.trim()) { setErr('Enter the product name.'); return; }
    if (blocks.length && !confirm('Create a new page? The current one stays in Versions after you save.')) return;
    setBusy('ai'); setErr(''); setMsg('');
    try {
      const r = await fapi('/ai/landing-blocks', { method: 'POST', body: { productName: name, details, language: 'bn', options: { ...opts, ...info } } });
      const list = cleanBlocks(r.blocks);
      update(list, { now: true }); setSel(null); setTab('page');
      if (r.fields) setFields(r.fields);
      setMsg(`AI built a page with ${list.length} blocks — click any block to edit it.`);
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  async function askPage() {
    if (!pageAsk.trim()) return;
    setBusy('ai'); setErr('');
    try {
      const r = await fapi('/ai/landing-blocks', { method: 'POST', body: { currentBlocks: blocks, instruction: pageAsk, language: 'bn', options: { ...opts, ...info } } });
      update(cleanBlocks(r.blocks), { now: true }); setPageAsk('');
      if (r.fields) setFields(r.fields);
      setMsg('Page updated by AI.');
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  async function askBlock() {
    if (!blockAsk.trim() || !selBlock) return;
    setBusy('ai'); setErr('');
    try {
      const r = await fapi('/ai/landing-blocks', { method: 'POST', body: { block: selBlock, instruction: blockAsk, language: 'bn' } });
      if (r.block) update(blocks.map((b) => (b.id === sel ? { ...r.block, id: sel } : b)), { now: true });
      setBlockAsk('');
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  async function save(publish) {
    setBusy('save'); setErr(''); setMsg('');
    try {
      const on = publish === undefined ? enabled : publish;
      const body = { pageBlocks: { enabled: on, blocks } };
      const sync = syncEditor && fields;
      if (sync) {
        if (fields.name) body.name = fields.name;
        if (fields.description) body.description = fields.description;
        if (fields.content && Object.keys(fields.content).length) body.content = fields.content;
      }
      const saved = await fapi('/product', { method: 'PUT', body });
      setEnabled(on); setDirty(false); setHistory(saved.product?.pageBlocksHistory || []);
      if (sync) setFields(null);
      setMsg(on ? 'Saved — this block page is live.' : 'Saved as a draft (not live yet).');
    } catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  }

  const grouped = useMemo(() => BLOCK_CATEGORIES.map(([k, l]) => [l, BLOCK_TYPES.filter((b) => b.cat === k)]), []);
  const hasCheckout = blocks.some((b) => b.type === 'checkout');
  const setOpt = (k, v) => setOpts((o) => ({ ...o, [k]: v }));

  return (
    <div className="aib pb">
      <div className="page-head">
        <div>
          <h1>Page builder</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>Build the landing page from ready-made blocks. Click a block (here or in the preview) to edit it with simple fields — AI can build the page for you from the same blocks.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="seg">
            <button className={device === 'desktop' ? 'is-active' : ''} onClick={() => setDevice('desktop')} title="Desktop"><Icon name="monitor" size={15} /></button>
            <button className={device === 'mobile' ? 'is-active' : ''} onClick={() => setDevice('mobile')} title="Mobile"><Icon name="smartphone" size={15} /></button>
          </div>
          <a className="btn-ghost sm" href={current?.slug ? `/funnel-step/${current.slug}/` : '/funnel-step/checkout/'} target="_blank" rel="noreferrer">Live page <Icon name="external" size={14} /></a>
          {fields && (
            <label className="builder-live-toggle" title="Also write the AI's headline and texts into the Landing page editor (used inside the order form)">
              <input type="checkbox" checked={syncEditor} onChange={(e) => setSyncEditor(e.target.checked)} /><span>Update editor texts</span>
            </label>
          )}
          {history.length > 0 && (
            <select className="funnel-filter" value="" title="Load an earlier saved version"
              onChange={(e) => { const h = history[Number(e.target.value)]; if (h && confirm('Load this earlier version? Nothing is saved until you click Save.')) { update(cleanBlocks(h.blocks), { now: true }); setSel(null); } }}>
              <option value="">Versions ({history.length})</option>
              {history.map((h, i) => <option key={i} value={i}>{new Date(h.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</option>)}
            </select>
          )}
          <button className="btn-ghost" onClick={() => save(false)} disabled={!!busy || !loaded || !blocks.length}>Save draft</button>
          <button className="btn-primary" onClick={() => save(true)} disabled={!!busy || !loaded || !blocks.length}>{busy === 'save' ? 'Saving…' : enabled ? (dirty ? 'Publish changes' : 'Published ✓') : 'Publish'}</button>
        </div>
      </div>

      {err && <div style={{ margin: '0 0 10px' }}><Notice type="err">{err}</Notice></div>}
      {msg && <div style={{ margin: '0 0 10px' }}><Notice type="ok">{msg}</Notice></div>}
      {blocks.length > 0 && !hasCheckout && <div style={{ margin: '0 0 10px' }}><Notice type="warn">No <b>Order form</b> block — add it from <b>+ Add block</b> so customers can order.</Notice></div>}

      <div className="aib-shell">
        <aside className="aib-panel">
          <div className="aib-tabs pb-tabs">
            {[['page', `☰ Page${blocks.length ? ` (${blocks.length})` : ''}`], ['add', '+ Add block'], ['ai', '✨ AI']].map(([k, l]) => (
              <button key={k} className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>

          {tab === 'page' && !selBlock && (
            <div className="card">
              {!blocks.length && <p className="muted" style={{ margin: 0 }}>Empty page. Use <b>✨ AI</b> to build one, or <b>+ Add block</b>.</p>}
              <ol className="pb-blocks">
                {blocks.map((b, i) => {
                  const d = BLOCK_MAP[b.type];
                  return (
                    <li key={b.id} className={'pb-block' + (d.live ? ' live' : '')} onClick={() => setSel(b.id)}>
                      <span className="pb-block-icon">{d.icon}</span>
                      <div className="pb-block-text"><b>{d.name}</b><span>{summary(b) || d.desc}</span></div>
                      <div className="pb-block-btns" onClick={(e) => e.stopPropagation()}>
                        <button className="btn-ghost sm icon-only" onClick={() => move(i, -1)} disabled={i === 0} title="Up"><Icon name="up" size={12} /></button>
                        <button className="btn-ghost sm icon-only" onClick={() => move(i, 1)} disabled={i === blocks.length - 1} title="Down"><Icon name="down" size={12} /></button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <button className="btn-ghost sm" style={{ marginTop: 10, width: '100%' }} onClick={() => setTab('add')}><Icon name="plus" size={13} /> Add block</button>
            </div>
          )}

          {tab === 'page' && selBlock && (
            <div className="card pb-editor">
              <div className="pb-editor-head">
                <button className="btn-ghost sm" onClick={() => setSel(null)}><Icon name="back" size={13} /> All blocks</button>
                <div className="pb-editor-tools">
                  <button className="btn-ghost sm icon-only" onClick={() => move(selIndex, -1)} disabled={selIndex === 0} title="Move up"><Icon name="up" size={13} /></button>
                  <button className="btn-ghost sm icon-only" onClick={() => move(selIndex, 1)} disabled={selIndex === blocks.length - 1} title="Move down"><Icon name="down" size={13} /></button>
                  <button className="btn-ghost sm icon-only" onClick={() => dup(selIndex)} title="Duplicate"><Icon name="copy" size={13} /></button>
                  <button className="btn-ghost sm icon-only danger" onClick={() => del(selIndex)} title="Remove"><Icon name="trash" size={13} /></button>
                </div>
              </div>
              <h3 className="pb-editor-title">{def.icon} {def.name}</h3>
              {def.live && <p className="pb-live-note">🔗 Shows live data from your store{selBlock.type === 'gallery' || selBlock.type === 'photo' ? ' (Landing page → gallery images)' : selBlock.type === 'reviews' ? ' (Landing page → review images)' : ''}.</p>}
              {def.fields.filter((f) => visible(f, selBlock.props)).map((f) => (
                <div className="fld pb-fld" key={f.key}>
                  <label>{f.label}</label>
                  <FieldEditor field={f} value={selBlock.props[f.key]} onChange={(v) => setProp(f.key, v)} />
                </div>
              ))}
              {!def.noStyle && (
                <details className="pb-style">
                  <summary>🎨 Design (colours, spacing)</summary>
                  {STYLE_FIELDS.map((f) => (
                    <div className="fld pb-fld" key={f.key}>
                      <label>{f.label}</label>
                      <FieldEditor field={f} value={selBlock.style?.[f.key]} onChange={(v) => setStyle(f.key, v)} />
                    </div>
                  ))}
                </details>
              )}
              {aiOk && (
                <div className="pb-ai-box">
                  <label className="lbl" style={{ marginTop: 0 }}>✨ Ask AI to change this block</label>
                  <VoiceTextarea rows={2} value={blockAsk} onChange={setBlockAsk} placeholder="যেমন: লেখা আরও আকর্ষণীয় করো, ২টা পয়েন্ট যোগ করো" />
                  <button className="btn-primary sm" onClick={askBlock} disabled={!!busy || !blockAsk.trim()}>{busy === 'ai' ? 'Working…' : 'Change block'}</button>
                </div>
              )}
            </div>
          )}

          {tab === 'add' && (
            <div className="card">
              <p className="muted" style={{ marginTop: 0, fontSize: '.84rem' }}>Click a block to add it {selBlock ? 'below the selected block' : 'at the end'}. 🔗 = live data from your store.</p>
              {grouped.map(([label, list]) => (
                <div key={label} className="pb-cat">
                  <div className="pb-cat-title">{label}</div>
                  <div className="pb-palette">
                    {list.map((b) => {
                      const used = b.once && blocks.some((x) => x.type === b.type);
                      return (
                        <button key={b.type} className="pb-pal" onClick={() => add(b.type)} disabled={used} title={b.desc}>
                          <span className="pb-pal-icon">{b.icon}</span>
                          <b>{b.name}{b.live ? ' 🔗' : ''}</b>
                          <span>{used ? 'Already on the page' : b.desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'ai' && (
            <div className="card">
              {!aiOk && <Notice type="warn">AI is not configured yet — the super-admin can add a key under Platform → AI settings. You can still build with blocks by hand.</Notice>}
              <div className="fld"><label>Product name</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="যেমন: হোম মেড এনার্জি বুস্টার" /></div>
              <div className="fld"><label>Details / selling points</label><VoiceTextarea rows={3} value={details} onChange={setDetails} placeholder="উপাদান, উপকারিতা, কার জন্য, অফার…" /></div>
              <div className="aib-opts">
                <div className="fld"><label>Hero</label><select value={opts.hero} onChange={(e) => setOpt('hero', e.target.value)}>{HERO_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div className="fld"><label>Gallery slider</label><select value={opts.gallery} onChange={(e) => setOpt('gallery', e.target.value)}><option value="hero">In the hero</option><option value="after-checkout">Below the order form</option><option value="none">Don’t use</option></select></div>
                <div className="fld"><label>Order form</label><select value={opts.checkout} onChange={(e) => setOpt('checkout', e.target.value)}><option value="early">Right after the hero</option><option value="middle">In the middle</option><option value="end">Near the end</option></select></div>
                <div className="fld"><label>Tone</label><select value={opts.tone} onChange={(e) => setOpt('tone', e.target.value)}><option value="bold">Bold &amp; urgent</option><option value="friendly">Warm &amp; friendly</option><option value="premium">Premium &amp; calm</option><option value="simple">Simple &amp; clear</option></select></div>
              </div>
              <div className="fld">
                <label>Include</label>
                <div className="aib-chips">
                  {SECTIONS.map(([k, l]) => {
                    const off = (k === 'reviews' && !info.hasReviews) || (k === 'video' && !info.hasVideo);
                    const on = opts.sections.includes(k) && !off;
                    return (
                      <label key={k} className={'aib-chip' + (on ? ' on' : '') + (off ? ' off' : '')} title={off ? 'Add review images / a video in the Landing page editor first' : ''}>
                        <input type="checkbox" checked={on} disabled={off} onChange={() => setOpt('sections', opts.sections.includes(k) ? opts.sections.filter((x) => x !== k) : [...opts.sections, k])} /> {l}
                      </label>
                    );
                  })}
                </div>
              </div>
              <button className="btn-primary" style={{ width: '100%' }} onClick={generate} disabled={!!busy || !aiOk}>{busy === 'ai' ? 'Building… (up to a minute)' : blocks.length ? '✨ Build a new page' : '✨ Build my page'}</button>
              {blocks.length > 0 && aiOk && (
                <div className="pb-ai-box">
                  <label className="lbl" style={{ marginTop: 0 }}>Or change the current page</label>
                  <VoiceTextarea rows={2} value={pageAsk} onChange={setPageAsk} placeholder="যেমন: একটা FAQ যোগ করো, রিভিউ উপরে আনো, রং সবুজ করো" />
                  <button className="btn-primary sm" onClick={askPage} disabled={!!busy || !pageAsk.trim()}>{busy === 'ai' ? 'Working…' : 'Apply'}</button>
                </div>
              )}
            </div>
          )}
        </aside>

        <div className="aib-preview-wrap">
          <div className="aib-preview-bar">
            <span className="muted" style={{ fontSize: '0.82rem' }}>Preview — click any block to edit it{dirty ? ' · unsaved changes' : ''}</span>
            <button className="btn-ghost sm" onClick={() => refresh(blocks)}><Icon name="refresh" size={13} /> Refresh</button>
          </div>
          <div className={'aib-preview-stage ' + (device === 'mobile' ? 'is-mobile' : '')}>
            {blocks.length ? <iframe ref={frameRef} title="preview" className="aib-iframe" srcDoc={srcDoc} /> : (
              <div className="aib-empty"><div style={{ fontSize: 40 }}>🧱</div><p>Build with <b>✨ AI</b> or add blocks — the live preview shows here.</p></div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
