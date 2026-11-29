import jsBeautify from 'js-beautify';

// Live-data shortcodes the server understands (server/utils/sanitizeBuilder.js).
export const BLOCKS = [
  { code: '[checkout]', name: 'Order form', icon: '🛒', desc: 'The real order form with your offers. Use once.' },
  { code: '[gallery]', name: 'Gallery slider', icon: '🖼️', desc: 'Your product photo slider (from Landing page → gallery). Use once.' },
  { code: '[hero]', name: 'Hero section', icon: '⭐', desc: 'The hero layout chosen in the Landing page editor.' },
  { code: '[photo 1]', name: 'One product photo', icon: '📷', desc: 'Photo number N from your gallery — e.g. [photo 2].' },
  { code: '[price]', name: 'Price', icon: '💰', desc: 'The current offer price (with the old price crossed out).' },
  { code: '[order-button]', name: 'Order button', icon: '👉', desc: 'Scrolls to the order form. Custom text: [order-button text="এখনই কিনুন"].' },
  { code: '[reviews]', name: 'Customer reviews', icon: '💬', desc: 'Your review screenshots (from Landing page → reviews).' },
  { code: '[video]', name: 'Product video', icon: '🎬', desc: 'Your YouTube video (from Landing page → video).' },
];

const SC_RE = /\[(checkout|gallery|hero|reviews|video|photo|price|order-button)\b[^\]]*\]/gi;
const BLOCK_ICON = Object.fromEntries(BLOCKS.map((b) => [b.code.replace(/[[\]]/g, '').split(' ')[0], b.icon]));

export function shortcodesIn(html) {
  return [...String(html || '').matchAll(SC_RE)].map((m) => m[0]);
}

export function formatHtml(html) {
  try {
    return jsBeautify.html(String(html || ''), {
      indent_size: 2,
      wrap_line_length: 0,
      preserve_newlines: false,
      end_with_newline: false,
      inline: ['a', 'b', 'strong', 'i', 'em', 'span', 'del', 'small', 'br', 'sup', 'sub', 'u', 'mark'],
    }).trim();
  } catch {
    return String(html || '').trim();
  }
}

export function formatCss(css) {
  try {
    return jsBeautify.css(String(css || ''), { indent_size: 2 }).trim();
  } catch {
    return String(css || '');
  }
}

let seq = 0;
const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

function nameFor(el) {
  const named = el.getAttribute && el.getAttribute('data-fk-section');
  if (named) return named;
  const dyn = (el.className && String(el.className).match(/fk-dyn-([a-z_]+)/)) || null;
  if (dyn) return dyn[1] === 'checkout' ? 'Order form' : dyn[1] === 'gallery' ? 'Gallery' : dyn[1];
  const h = el.querySelector && el.querySelector('h1, h2, h3, h4');
  const text = (h ? h.textContent : el.textContent || '').trim().replace(/\s+/g, ' ');
  if (shortcodesIn(el.outerHTML || '').length && text.replace(SC_RE, '').trim() === '') {
    const sc = shortcodesIn(el.outerHTML)[0].replace(/[[\]]/g, '').split(' ')[0];
    return (BLOCKS.find((b) => b.code.includes(sc)) || {}).name || 'Block';
  }
  return text ? text.slice(0, 40) : (el.tagName || 'Section').toLowerCase();
}

/** Split page HTML into top-level sections the editor can show one by one. */
export function splitSections(html) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  const out = [];
  let loose = '';
  const flushLoose = () => {
    if (loose.trim()) out.push({ id: newId(), name: 'Text', html: formatHtml(`<section data-fk-section="Text">${loose}</section>`) });
    loose = '';
  };
  doc.body.childNodes.forEach((node) => {
    if (node.nodeType === 1) {
      flushLoose();
      out.push({ id: newId(), name: nameFor(node), html: formatHtml(node.outerHTML) });
    } else if (node.nodeType === 3 && node.textContent.trim()) {
      loose += node.textContent;
    }
  });
  flushLoose();
  return out;
}

export function joinSections(list) {
  return list.map((s) => s.html.trim()).filter(Boolean).join('\n\n');
}

/** Set (or add) the data-fk-section name on a section's root element. */
export function renameSection(html, name) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const el = doc.body.firstElementChild;
  if (!el) return html;
  el.setAttribute('data-fk-section', name);
  return formatHtml(el.outerHTML);
}

export function newSection(name, inner) {
  return { id: newId(), name, html: formatHtml(`<section data-fk-section="${name.replace(/"/g, '')}" class="fk-sec">\n<div class="fk-container">\n${inner}\n</div>\n</section>`) };
}

// ── Visual editing helpers: shortcodes become non-editable chips ──
export function toVisual(html) {
  return String(html || '').replace(SC_RE, (m) => {
    const key = m.replace(/[[\]]/g, '').split(/\s/)[0].toLowerCase();
    const label = (BLOCKS.find((b) => b.code.slice(1).startsWith(key)) || {}).name || key;
    return `<span class="fk-sc-chip" contenteditable="false" data-sc="${m.replace(/"/g, '&quot;')}">${BLOCK_ICON[key] || '🧩'} ${label} <small>${m.replace(/</g, '&lt;')}</small></span>`;
  });
}

export function fromVisual(root) {
  root.querySelectorAll('.fk-sc-chip').forEach((chip) => {
    chip.replaceWith(root.ownerDocument.createTextNode(chip.getAttribute('data-sc') || ''));
  });
  return formatHtml(root.innerHTML);
}
