import { useEffect, useRef, useState } from 'react';
import grapesjs from 'grapesjs';
import 'grapesjs/dist/css/grapes.min.css';
import { getToken } from '../api.js';
import { useFunnelApi, useFunnel } from '../funnel.jsx';
import { Notice } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

// Upload an image through the existing admin endpoint and return its URL.
async function uploadImage(file) {
  const fd = new FormData();
  fd.append('image', file);
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + getToken() },
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data.url;
}

// Dynamic blocks keep the live, server-rendered pieces (order form + gallery).
// In the editor they show only as a labelled placeholder; on the live page the
// server swaps the `fk-dyn-<key>` section for the real partial. Do NOT change
// these class names without updating server/utils/sanitizeBuilder.js.
const DYN = (key, label, hint) =>
  `<section class="fk-dyn fk-dyn-${key}" data-gjs-name="${label}">
     <div class="fk-dyn-ph"><strong>${label}</strong><span>${hint}</span></div>
   </section>`;

const BLOCKS = [
  { id: 'fk-section', label: 'Section', category: 'Layout',
    content: `<section class="fk-sec"><div class="fk-container"></div></section>` },
  { id: 'fk-2col', label: '2 Columns', category: 'Layout',
    content: `<div class="fk-row"><div class="fk-col"></div><div class="fk-col"></div></div>` },
  { id: 'fk-spacer', label: 'Spacer', category: 'Layout',
    content: `<div class="fk-spacer" style="height:40px"></div>` },
  { id: 'fk-heading', label: 'Heading', category: 'Content',
    content: `<h2 class="fk-h">আপনার শিরোনাম এখানে</h2>` },
  { id: 'fk-text', label: 'Text', category: 'Content',
    content: `<p class="fk-text">আপনার লেখা এখানে লিখুন। ক্লিক করে এডিট করুন।</p>` },
  { id: 'fk-image', label: 'Image', category: 'Content', content: { type: 'image' } },
  { id: 'fk-button', label: 'Order button', category: 'Content',
    content: `<a class="fk-btn js-scroll-checkout" href="#checkout">অর্ডার করুন</a>` },
  { id: 'fk-dyn-checkout', label: '🛒 Checkout form', category: 'Dynamic (live)',
    content: DYN('checkout', '🛒 Checkout form', 'লাইভ পেজে আসল অর্ডার ফর্ম দেখাবে') },
  { id: 'fk-dyn-gallery', label: '🖼 Product gallery', category: 'Dynamic (live)',
    content: DYN('gallery', '🖼 Product gallery', 'লাইভ পেজে প্রোডাক্ট ইমেজ স্লাইডার দেখাবে') },
];

// Minimal starter so a brand-new builder page is sellable from the first save.
const STARTER =
  `<section class="fk-sec"><div class="fk-container"><h2 class="fk-h">আপনার প্রোডাক্ট</h2></div></section>` +
  DYN('gallery', '🖼 Product gallery', 'লাইভ পেজে প্রোডাক্ট ইমেজ স্লাইডার দেখাবে') +
  DYN('checkout', '🛒 Checkout form', 'লাইভ পেজে আসল অর্ডার ফর্ম দেখাবে');

export default function Builder() {
  const fapi = useFunnelApi();
  const { current } = useFunnel();
  const holder = useRef(null);
  const editorRef = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [device, setDevice] = useState('Desktop');

  // Build the editor once, then load the funnel's saved builder content into it.
  useEffect(() => {
    if (!holder.current || editorRef.current) return;
    const editor = grapesjs.init({
      container: holder.current,
      height: '100%',
      fromElement: false,
      storageManager: false,
      assetManager: {
        uploadFile(e) {
          const files = e.dataTransfer ? e.dataTransfer.files : e.target.files;
          Promise.all([...files].map(uploadImage))
            .then((urls) => editor.AssetManager.add(urls))
            .catch((err) => setMsg(err.message));
        },
      },
      deviceManager: {
        devices: [
          { id: 'Desktop', name: 'Desktop', width: '' },
          { id: 'Mobile', name: 'Mobile', width: '375px', widthMedia: '480px' },
        ],
      },
      blockManager: { appendTo: '#fk-blocks', blocks: BLOCKS },
      layerManager: { appendTo: '#fk-layers' },
      traitManager: { appendTo: '#fk-traits' },
      selectorManager: { appendTo: '#fk-selectors' },
      styleManager: {
        appendTo: '#fk-styles',
        sectors: [
          { name: 'Typography', open: false, buildProps: ['font-family', 'font-size', 'font-weight', 'letter-spacing', 'color', 'line-height', 'text-align'] },
          { name: 'Dimension', open: false, buildProps: ['width', 'max-width', 'height', 'padding', 'margin'] },
          { name: 'Background', open: false, buildProps: ['background-color', 'background'] },
          { name: 'Border', open: false, buildProps: ['border-radius', 'border'] },
        ],
      },
      panels: { defaults: [] }, // the toolbar is our own React chrome
      canvas: { styles: ['/public/css/landing.css'] },
    });

    // Keep the dynamic placeholders atomic: not editable/droppable, so their
    // classes survive the export and the server can find them.
    editor.DomComponents.addType('fk-dyn', {
      isComponent: (el) => el.classList && el.classList.contains('fk-dyn'),
      model: { defaults: { droppable: false, editable: false, name: 'Dynamic block', resizable: false } },
    });

    editorRef.current = editor;

    fapi('/product').then((d) => {
      const b = d.product?.builder || {};
      editor.setComponents(b.html || STARTER);
      editor.setStyle(b.css || '');
      setEnabled(!!b.enabled);
      setLoaded(true);
    });

    return () => { editor.destroy(); editorRef.current = null; };
  }, [fapi]);

  function switchDevice(name) {
    editorRef.current?.setDevice(name);
    setDevice(name);
  }

  async function save() {
    const editor = editorRef.current;
    if (!editor) return;
    setBusy(true);
    setMsg('');
    try {
      let html = editor.getHtml();
      // Normalise away a wrapping <body> if this GrapesJS build adds one.
      html = html.replace(/^\s*<body[^>]*>/i, '').replace(/<\/body>\s*$/i, '').trim();
      const css = editor.getCss();
      await fapi('/product', { method: 'PUT', body: { builder: { enabled, html, css } } });
      setMsg(enabled ? 'Saved — the builder design is live on the page.' : 'Saved as draft (not live until you turn it on).');
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="builder-page">
      <div className="page-head">
        <div>
          <h1>Drag &amp; drop builder</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
            Drag blocks onto the canvas. The <b>Checkout form</b> and <b>Product gallery</b> blocks stay live — the real order form renders in their place on the published page.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="seg">
            <button className={device === 'Desktop' ? 'is-active' : ''} onClick={() => switchDevice('Desktop')} title="Desktop"><Icon name="monitor" size={15} /></button>
            <button className={device === 'Mobile' ? 'is-active' : ''} onClick={() => switchDevice('Mobile')} title="Mobile"><Icon name="smartphone" size={15} /></button>
          </div>
          <button className="btn-ghost sm" onClick={() => editorRef.current?.UndoManager.undo()} title="Undo"><Icon name="undo" size={15} /></button>
          <button className="btn-ghost sm" onClick={() => editorRef.current?.UndoManager.redo()} title="Redo"><Icon name="redo" size={15} /></button>
          <label className="builder-live-toggle" title="Show this builder design on the live page">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>Live on page</span>
          </label>
          <a className="btn-ghost sm" href={current?.slug ? `/funnel-step/${current.slug}/` : '/funnel-step/checkout/'} target="_blank" rel="noreferrer">Preview <Icon name="external" size={14} /></a>
          <button className="btn-primary" onClick={save} disabled={busy || !loaded}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      {msg && <div style={{ margin: '0 0 10px' }}><Notice type="ok">{msg}</Notice></div>}

      <div className="builder-shell">
        <aside className="builder-side builder-side-left">
          <div className="builder-side-title">Blocks</div>
          <div id="fk-blocks" />
        </aside>
        <div className="builder-canvas-wrap">
          {!loaded && <p className="muted" style={{ padding: 16 }}>Loading editor…</p>}
          <div ref={holder} className="builder-canvas" />
        </div>
        <aside className="builder-side builder-side-right">
          <div className="builder-side-title">Settings</div>
          <div id="fk-selectors" />
          <div id="fk-styles" />
          <div id="fk-traits" />
          <div className="builder-side-title">Layers</div>
          <div id="fk-layers" />
        </aside>
      </div>
    </div>
  );
}
