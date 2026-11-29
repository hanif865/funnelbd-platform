import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Icon from './Icon.jsx';

/** Modal: pick an image from the media library. onPick({ url, name }). */
export default function MediaPicker({ onPick, onClose, title = 'Choose an image' }) {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    const id = setTimeout(() => {
      setLoading(true);
      api('/media', { params: { q } })
        .then((d) => { if (live) setItems(d.items || []); })
        .catch((e) => { if (live) setErr(e.message); })
        .finally(() => { if (live) setLoading(false); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(id); };
  }, [q]);

  return (
    <div className="modal" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="modal-box media-picker" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="btn-ghost" onClick={onClose}><Icon name="x" size={16} /></button>
        </div>
        <div className="media-search" style={{ maxWidth: 'none', marginBottom: 12 }}>
          <Icon name="search" size={16} />
          <input autoFocus placeholder="Search images" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {err && <p className="err">{err}</p>}
        <div className="media-picker-grid">
          {items.map((m) => (
            <button type="button" key={m._id} className="media-picker-item" onClick={() => onPick({ url: m.url, name: m.name })} title={m.name}>
              <img src={m.url.replace(/\.webp$/, '-240.webp')} onError={(e) => { if (!e.currentTarget.dataset.f) { e.currentTarget.dataset.f = 1; e.currentTarget.src = m.url; } }} alt={m.name} loading="lazy" />
              <span>{m.name || 'Untitled'}</span>
            </button>
          ))}
          {!loading && items.length === 0 && (
            <p className="muted" style={{ gridColumn: '1 / -1' }}>No images found. Upload images in <b>Media library</b> first.</p>
          )}
        </div>
      </div>
    </div>
  );
}
