import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken, getImpersonate } from '../api.js';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

// Account-wide image library: upload (any format → optimized WebP), copy a
// shareable link or <img> tag, rename, delete. Not funnel-scoped.
async function uploadFile(file) {
  const fd = new FormData();
  fd.append('name', file.name);
  fd.append('image', file);
  const headers = { Authorization: 'Bearer ' + getToken() };
  const imp = getImpersonate();
  if (imp) headers['X-Account-Id'] = imp;
  const res = await fetch('/api/admin/upload', { method: 'POST', headers, body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

function kb(n) {
  if (!n) return '';
  return n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}

export default function MediaLibrary() {
  const [data, setData] = useState({ items: [], total: 0, page: 1, pages: 1, origin: '' });
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState(null);
  const [progress, setProgress] = useState(null); // { done, total }
  const [drag, setDrag] = useState(false);
  const [sel, setSel] = useState(null);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    const d = await api('/media', { params: { q, page } });
    setData(d);
    setSel((s) => (s ? d.items.find((x) => x._id === s._id) || null : null));
  }, [q, page]);
  useEffect(() => {
    const id = setTimeout(() => { load().catch((e) => setMsg({ ok: false, text: e.message })); }, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, q]);

  async function uploadAll(files) {
    const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif|avif)$/i.test(f.name));
    if (!list.length) return;
    setMsg(null);
    const errors = [];
    setProgress({ done: 0, total: list.length });
    for (let i = 0; i < list.length; i++) {
      try { await uploadFile(list[i]); }
      catch (e) { errors.push(`${list[i].name}: ${e.message}`); }
      setProgress({ done: i + 1, total: list.length });
    }
    setProgress(null);
    setPage(1);
    await load();
    setMsg(errors.length ? { ok: false, text: errors.join(' · ') } : { ok: true, text: `${list.length} image${list.length > 1 ? 's' : ''} uploaded.` });
  }

  const fullUrl = (m) => (data.origin || window.location.origin) + m.url;

  const [copiedId, setCopiedId] = useState(null);
  async function copyLink(m) {
    if (await copy(fullUrl(m))) {
      setCopiedId(m._id);
      setTimeout(() => setCopiedId((id) => (id === m._id ? null : id)), 1800);
    } else {
      setMsg({ ok: false, text: 'Copy failed — open the image details and copy the link manually.' });
    }
  }

  async function doCopy(text, label) {
    setMsg((await copy(text)) ? { ok: true, text: `${label} copied.` } : { ok: false, text: 'Copy failed — select and copy manually.' });
  }

  async function rename(m, name) {
    if (name === m.name) return;
    try { await api('/media/' + m._id, { method: 'PATCH', body: { name } }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  async function remove(m) {
    if (!confirm('Delete this image?')) return;
    try {
      await api('/media/' + m._id, { method: 'DELETE' });
    } catch (e) {
      if (e.status !== 409 ||!confirm(e.message + '\n\nThe page will show a broken image.')) { setMsg({ ok: false, text: e.message }); return; }
      try { await api('/media/' + m._id, { method: 'DELETE', params: { force: 1 } }); }
      catch (e2) { setMsg({ ok: false, text: e2.message }); return; }
    }
    setSel(null);
    await load();
  }

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); uploadAll(e.dataTransfer.files); }}
    >
      <div className="page-head">
        <div>
          <h1>Media library</h1>
          <p className="muted" style={{ margin: 0 }}>Upload images once, then copy the link to use on your pages, in the AI builder, or to share. Images are optimized to WebP automatically.</p>
        </div>
        <button className="btn-primary" onClick={() => fileRef.current?.click()} disabled={!!progress}>
          <Icon name="plus" size={16} /> {progress ? `Uploading ${progress.done}/${progress.total}…` : 'Upload images'}
        </button>
        <input ref={fileRef} type="file" accept="image/*,.heic,.heif,.avif" multiple hidden onChange={(e) => { uploadAll(e.target.files); e.target.value = ''; }} />
      </div>

      {msg && <Notice type={msg.ok ? 'ok' : 'err'}>{msg.text}</Notice>}

      <div className="media-toolbar card">
        <div className="media-search">
          <Icon name="search" size={16} />
          <input placeholder="Search images by name" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        <span className="media-count">{data.total} image{data.total === 1 ? '' : 's'}</span>
        <div className={'media-drop' + (drag ? ' on' : '')} onClick={() => fileRef.current?.click()} role="button" tabIndex={0}>
          <Icon name="image" size={18} />
          <span><b>Drop images here</b> or click to upload · JPG, PNG, WebP, HEIC up to 15MB</span>
        </div>
      </div>

      <div className="media-layout">
        <div className="media-grid">
          {data.items.map((m) => (
            <div key={m._id} className={'media-tile' + (sel?._id === m._id ? ' sel' : '')}>
              <button type="button" className="media-thumb" onClick={() => setSel(m)} title="Show details">
                <img src={m.url.replace(/\.webp$/, '-240.webp')} onError={(e) => { if (!e.currentTarget.dataset.f) { e.currentTarget.dataset.f = 1; e.currentTarget.src = m.url; } }} alt={m.name} loading="lazy" />
              </button>
              <div className="media-info">
                <div className="media-name" title={m.name}>{m.name || 'Untitled'}</div>
                <div className="media-meta">{[m.width && m.height ? `${m.width}×${m.height}` : '', kb(m.bytes)].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="media-actions">
                <button type="button" className={'btn-primary sm media-copy-btn' + (copiedId === m._id ? ' done' : '')} onClick={() => copyLink(m)}>
                  <Icon name={copiedId === m._id ? 'check' : 'copy'} size={14} /> {copiedId === m._id ? 'Copied' : 'Copy link'}
                </button>
                <a className="btn-ghost sm icon-only" href={m.url} target="_blank" rel="noreferrer" title="Open"><Icon name="external" size={14} /></a>
                <button type="button" className="btn-ghost sm icon-only" onClick={() => setSel(m)} title="Details"><Icon name="edit" size={14} /></button>
              </div>
            </div>
          ))}
          {data.items.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>{q ? 'No images match.' : 'No images yet — upload your first one.'}</div>}
        </div>

        {sel && (
          <aside className="card media-detail">
            <div className="media-detail-head">
              <b>Image details</b>
              <button className="btn-ghost sm" onClick={() => setSel(null)} title="Close"><Icon name="x" size={14} /></button>
            </div>
            <a href={sel.url} target="_blank" rel="noreferrer"><img src={sel.url} alt={sel.name} className="media-preview" /></a>
            <label className="lbl">Name</label>
            <input key={sel._id} defaultValue={sel.name} onBlur={(e) => rename(sel, e.target.value.trim())} />
            <p className="muted" style={{ fontSize: '.8rem', margin: '6px 0' }}>
              {sel.width && sel.height ? `${sel.width}×${sel.height} · ` : ''}{kb(sel.bytes)}
              {sel.originalBytes ? ` (was ${kb(sel.originalBytes)})` : ''} · {new Date(sel.createdAt).toLocaleDateString()}
            </p>
            <label className="lbl">Link</label>
            <div className="media-copy">
              <input readOnly value={fullUrl(sel)} onFocus={(e) => e.target.select()} />
              <button className="btn-primary sm" onClick={() => doCopy(fullUrl(sel), 'Link')}><Icon name="copy" size={14} /> Copy</button>
            </div>
            <label className="lbl">HTML</label>
            <div className="media-copy">
              <input readOnly value={`<img src="${fullUrl(sel)}" alt="${sel.name || ''}" loading="lazy">`} onFocus={(e) => e.target.select()} />
              <button className="btn-ghost sm" onClick={() => doCopy(`<img src="${fullUrl(sel)}" alt="${(sel.name || '').replace(/"/g, '')}" loading="lazy">`, 'HTML')}><Icon name="copy" size={14} /></button>
            </div>
            <div className="fr-actions" style={{ marginTop: 12, gap: 6 }}>
              <a className="btn-ghost sm" href={sel.url} target="_blank" rel="noreferrer"><Icon name="external" size={14} /> Open</a>
              <button className="btn-ghost sm danger" onClick={() => remove(sel)}><Icon name="trash" size={14} /> Delete</button>
            </div>
          </aside>
        )}
      </div>

      {data.pages > 1 && (
        <div className="fr-actions" style={{ justifyContent: 'center', gap: 8, marginTop: 14 }}>
          <button className="btn-ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="muted" style={{ alignSelf: 'center' }}>Page {data.page} of {data.pages}</span>
          <button className="btn-ghost sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
