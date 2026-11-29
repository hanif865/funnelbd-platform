import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import MediaPicker from '../components/MediaPicker.jsx';
import { BLOCKS, formatHtml, toVisual, fromVisual } from './sections.js';

/**
 * Edit one section. "Visual" lets anyone change text in place and swap
 * pictures by clicking them; live-data blocks show as locked chips. "Code"
 * shows the section's HTML neatly formatted.
 */
export default function SectionEditor({ section, css, onSave, onClose }) {
  const [mode, setMode] = useState('visual');
  const [code, setCode] = useState(section.html);
  const [picker, setPicker] = useState(null); // { img } to replace, or { insert: true }
  const frameRef = useRef(null);

  // Build the visual editing document.
  const srcDoc = `<!doctype html><html lang="bn"><head><meta charset="utf-8">
<link rel="stylesheet" href="/public/css/landing.css">
<style>${css || ''}</style>
<style>
  body { margin: 0; padding: 12px; outline: none; }
  body:focus-within { box-shadow: inset 0 0 0 2px #fda4af; }
  img { cursor: pointer; outline: 2px dashed transparent; outline-offset: 2px; }
  img:hover { outline-color: #e11d48; }
  .fk-sc-chip { display: inline-flex; align-items: center; gap: 6px; margin: 6px 0; padding: 10px 14px; border-radius: 10px; background: #eef2ff; border: 1px dashed #6366f1; color: #3730a3; font: 600 14px system-ui, sans-serif; cursor: default; user-select: none; }
  .fk-sc-chip small { color: #6366f1; font-weight: 500; }
</style></head><body class="khaleshaat-theme" contenteditable="true">${toVisual(mode === 'visual' ? code : '')}</body></html>`;

  useEffect(() => {
    if (mode !== 'visual') return undefined;
    const frame = frameRef.current;
    if (!frame) return undefined;
    const onLoad = () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      doc.addEventListener('click', (e) => {
        const img = e.target.closest && e.target.closest('img');
        if (img) { e.preventDefault(); setPicker({ img }); }
        const a = e.target.closest && e.target.closest('a');
        if (a) e.preventDefault(); // links shouldn't navigate inside the editor
      });
      // Size the frame to its content.
      const fit = () => { frame.style.height = Math.min(Math.max(doc.documentElement.scrollHeight, 240), 2000) + 'px'; };
      fit();
      new (frame.contentWindow.ResizeObserver || ResizeObserver)(fit).observe(doc.body);
    };
    frame.addEventListener('load', onLoad);
    return () => frame.removeEventListener('load', onLoad);
  }, [mode]);

  function readVisual() {
    const doc = frameRef.current?.contentDocument;
    return doc ? fromVisual(doc.body) : code;
  }

  function switchTo(next) {
    if (next === mode) return;
    if (mode === 'visual') setCode(readVisual());
    else setCode(formatHtml(code));
    setMode(next);
  }

  function cmd(name, value) {
    const doc = frameRef.current?.contentDocument;
    if (doc) { doc.execCommand(name, false, value); frameRef.current.contentWindow.focus(); }
  }

  function pick({ url, name }) {
    if (picker?.img) {
      picker.img.src = url;
      picker.img.removeAttribute('srcset');
      if (!picker.img.getAttribute('alt')) picker.img.setAttribute('alt', name || '');
    } else if (picker?.insert) {
      // fk-photo (landing.css) keeps it full-width on phones, max 600px.
      cmd('insertHTML', `<img class="fk-photo" src="${url}" alt="${(name || '').replace(/"/g, '')}">`);
    }
    setPicker(null);
  }

  function insertBlock(code) {
    cmd('insertHTML', toVisual(code));
  }

  function save() {
    onSave(formatHtml(mode === 'visual' ? readVisual() : code));
  }

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-box sec-editor" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Edit section: {section.name}</h3>
          <button className="btn-ghost" onClick={onClose}><Icon name="x" size={16} /></button>
        </div>

        <div className="sec-editor-bar">
          <div className="seg">
            <button className={mode === 'visual' ? 'is-active' : ''} onClick={() => switchTo('visual')}>✏️ Visual</button>
            <button className={mode === 'code' ? 'is-active' : ''} onClick={() => switchTo('code')}>&lt;/&gt; Code</button>
          </div>
          {mode === 'visual' && (
            <div className="sec-editor-tools">
              <button className="btn-ghost sm" onClick={() => cmd('bold')} title="Bold"><b>B</b></button>
              <button className="btn-ghost sm" onClick={() => cmd('italic')} title="Italic"><i>I</i></button>
              <button className="btn-ghost sm" onClick={() => setPicker({ insert: true })}><Icon name="image" size={14} /> Add image</button>
              <select className="funnel-filter" value="" onChange={(e) => { if (e.target.value) insertBlock(e.target.value); }} title="Insert live data at the cursor">
                <option value="">+ Live block</option>
                {BLOCKS.map((b) => <option key={b.code} value={b.code}>{b.icon} {b.name}</option>)}
              </select>
            </div>
          )}
        </div>

        {mode === 'visual' ? (
          <>
            <p className="muted" style={{ fontSize: '.8rem', margin: '0 0 6px' }}>Click any text to change it. Click a picture to replace it from the Media library. Blue boxes are live blocks from your store.</p>
            <iframe ref={frameRef} title="section" className="sec-editor-frame" srcDoc={srcDoc} />
          </>
        ) : (
          <textarea className="aib-code sec-editor-code" value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
        )}

        <div className="fr-actions" style={{ marginTop: 12, gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save}><Icon name="check" size={15} /> Apply</button>
        </div>
      </div>
      {picker && <MediaPicker onPick={pick} onClose={() => setPicker(null)} title={picker.img ? 'Replace this picture' : 'Add a picture'} />}
    </div>
  );
}
