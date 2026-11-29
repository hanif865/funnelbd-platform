import { useRef, useState } from 'react';
import { getToken, getImpersonate } from '../api.js';
import Icon from './Icon.jsx';

/**
 * Upload one audio or video file (kind = 'audio' | 'video') to
 * /api/admin/upload/<kind>; returns the stored URL via onChange. Shows a
 * player preview when a value is set.
 */
export default function FileUploader({ kind = 'audio', value, onChange, volume, hint }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inputRef = useRef(null);
  const playerRef = useRef(null);
  const accept = kind === 'video' ? 'video/mp4,video/webm' : 'audio/mpeg,audio/mp4,audio/ogg,.mp3,.m4a,.ogg';

  async function upload(file) {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      fd.append(kind, file);
      const headers = { Authorization: 'Bearer ' + getToken() };
      const imp = getImpersonate();
      if (imp) headers['X-Account-Id'] = imp;
      const res = await fetch('/api/admin/upload/' + kind, { method: 'POST', headers, body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      onChange(data.url);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  // Preview at the chosen volume (0-100).
  const applyVolume = (el) => {
    playerRef.current = el;
    if (el && volume != null) el.volume = Math.max(0, Math.min(1, volume / 100));
  };

  return (
    <div>
      {value && kind === 'audio' && <audio ref={applyVolume} controls src={value} preload="none" style={{ width: '100%', maxWidth: 420, display: 'block', marginBottom: 8 }} />}
      {value && kind === 'video' && <video ref={applyVolume} controls src={value} preload="metadata" playsInline style={{ width: '100%', maxWidth: 360, display: 'block', marginBottom: 8, borderRadius: 8, background: '#0f172a' }} />}
      <div className="upload-actions" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn-ghost sm" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Icon name="plus" size={14} /> {busy ? 'Uploading…' : value ? `Replace ${kind}` : `Upload ${kind}`}
        </button>
        {value && (
          <button type="button" className="btn-ghost sm danger" onClick={() => onChange('')}>
            <Icon name="trash" size={14} /> Remove
          </button>
        )}
        <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => upload(e.target.files?.[0])} />
      </div>
      {hint && <p className="muted" style={{ fontSize: '.8rem', margin: '4px 0 0' }}>{hint}</p>}
      {err && <p className="err" style={{ margin: '4px 0 0' }}>{err}</p>}
    </div>
  );
}
