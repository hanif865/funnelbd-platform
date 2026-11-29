/**
 * Block library for the page builder. Pure data (no Node imports) — the admin
 * panel imports this same file to draw the edit forms, the server uses it to
 * validate pages and the AI gets it as its menu of building blocks. The AI
 * never writes HTML: it picks blocks and fills in their fields.
 *
 * Field types: text, textarea, image (Media library URL), color, select,
 * toggle, number, url, list (array of objects with their own `fields`).
 * Customer-facing defaults are Bangla.
 */

// Per-block design. The AI sets these too (palette, sizes, alignment) so each
// block looks designed; the merchant can change any of them in the form.
const STYLE_FIELDS = [
  { key: 'bg', label: 'Background colour', type: 'color' },
  { key: 'bg2', label: 'Gradient to (optional)', type: 'color' },
  { key: 'color', label: 'Text colour', type: 'color' },
  { key: 'titleColor', label: 'Heading colour', type: 'color' },
  { key: 'accent', label: 'Button / highlight colour', type: 'color' },
  { key: 'titleSize', label: 'Heading size', type: 'select', options: [['m', 'Normal'], ['s', 'Small'], ['l', 'Large'], ['xl', 'Extra large']] },
  { key: 'fontSize', label: 'Text size', type: 'select', options: [['m', 'Normal'], ['s', 'Small'], ['l', 'Large']] },
  { key: 'align', label: 'Text position', type: 'select', options: [['center', 'Centre'], ['left', 'Left'], ['right', 'Right']] },
  { key: 'pad', label: 'Spacing', type: 'select', options: [['m', 'Normal'], ['s', 'Small'], ['l', 'Large'], ['none', 'None']] },
  { key: 'radius', label: 'Corner roundness', type: 'select', options: [['m', 'Normal'], ['none', 'Square'], ['s', 'Slight'], ['l', 'Very round']] },
];

export const BLOCK_CATEGORIES = [
  ['top', 'Top of page'],
  ['sell', 'Sell & order'],
  ['content', 'Content'],
  ['trust', 'Trust'],
  ['media', 'Images & video'],
  ['layout', 'Layout'],
];

export const BLOCK_TYPES = [
  // ── Top of page ──
  { type: 'announcement', name: 'Announcement bar', icon: '📢', cat: 'top', desc: 'A thin coloured strip with one short message.',
    fields: [{ key: 'text', label: 'Text', type: 'text', def: '🚚 সারাদেশে ক্যাশ অন ডেলিভারি — হাতে পেয়ে টাকা দিন' }],
    styleDef: { pad: 's' } },
  { type: 'hero', name: 'Hero', icon: '⭐', cat: 'top', desc: 'Big headline with the product picture and an order button.',
    fields: [
      { key: 'layout', label: 'Layout', type: 'select', def: 'centered', options: [['centered', 'Text above picture'], ['picture-first', 'Picture above text'], ['split', 'Picture left, text right'], ['split-reverse', 'Text left, picture right'], ['overlay', 'Text on the picture'], ['card', 'Coloured headline card']] },
      { key: 'badge', label: 'Small badge', type: 'text', def: '🔥 হট সেলিং' },
      { key: 'title', label: 'Headline', type: 'text', def: '' },
      { key: 'subtitle', label: 'Short description', type: 'textarea', def: '' },
      { key: 'media', label: 'Picture', type: 'select', def: 'gallery', options: [['gallery', 'Gallery slider'], ['photo', 'One gallery photo'], ['image', 'Image from Media library'], ['none', 'No picture']] },
      { key: 'photo', label: 'Gallery photo number', type: 'number', def: 1, showIf: ['media', 'photo'] },
      { key: 'image', label: 'Image', type: 'image', def: '', showIf: ['media', 'image'] },
      { key: 'showPrice', label: 'Show price', type: 'toggle', def: true },
      { key: 'button', label: 'Button text', type: 'text', def: 'এখনই অর্ডার করুন' },
    ] },
  { type: 'offer-banner', name: 'Offer banner', icon: '🎁', cat: 'top', desc: 'Eye-catching offer strip with a button.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'আজকের বিশেষ অফার!' },
      { key: 'text', label: 'Text', type: 'textarea', def: 'সীমিত সময়ের জন্য বিশেষ ছাড়ে অর্ডার করুন।' },
      { key: 'button', label: 'Button text', type: 'text', def: 'অফারটি নিন' },
    ],
    styleDef: { bg: '#fff7ed' } },
  { type: 'countdown', name: 'Countdown timer', icon: '⏳', cat: 'top', desc: 'Offer timer that counts down for each visitor.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: '⏰ অফার শেষ হতে বাকি' },
      { key: 'minutes', label: 'Minutes', type: 'number', def: 30 },
      { key: 'endText', label: 'Text when time is up', type: 'text', def: 'অফারটি এখনো চালু আছে — দ্রুত অর্ডার করুন!' },
    ] },

  // ── Sell & order ──
  { type: 'checkout', name: 'Order form', icon: '🛒', cat: 'sell', live: true, once: true, desc: 'The real order form with your offers. Required once.',
    fields: [{ key: 'title', label: 'Heading above the form (optional)', type: 'text', def: '' }] },
  { type: 'price', name: 'Price box', icon: '💰', cat: 'sell', live: true, desc: 'Current price (and old price crossed out) with a button.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'আজকের অফার মূল্য' },
      { key: 'note', label: 'Small note', type: 'text', def: 'ডেলিভারি চার্জ আলাদা' },
      { key: 'button', label: 'Button text', type: 'text', def: 'এখনই অর্ডার করুন' },
    ] },
  { type: 'button', name: 'Order button', icon: '👉', cat: 'sell', desc: 'A button that scrolls to the order form.',
    fields: [
      { key: 'text', label: 'Button text', type: 'text', def: 'এখনই অর্ডার করুন' },
      { key: 'look', label: 'Look', type: 'select', def: 'primary', options: [['primary', 'Main colour'], ['green', 'Green'], ['outline', 'Outline']] },
      { key: 'big', label: 'Big', type: 'toggle', def: true },
    ] },
  { type: 'contact', name: 'Call / WhatsApp', icon: '📞', cat: 'sell', live: true, desc: 'Call and WhatsApp buttons using your helpline numbers.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'অর্ডার করতে সমস্যা হচ্ছে?' },
      { key: 'text', label: 'Text', type: 'text', def: 'কল বা হোয়াটসঅ্যাপ করুন — আমরা অর্ডার নিয়ে নেব।' },
      { key: 'whatsapp', label: 'Show WhatsApp button', type: 'toggle', def: true },
    ] },

  // ── Content ──
  { type: 'heading', name: 'Heading', icon: '🔠', cat: 'content', desc: 'A section title with an optional line under it.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'শিরোনাম' },
      { key: 'subtitle', label: 'Sub-title', type: 'text', def: '' },
      { key: 'size', label: 'Size', type: 'select', def: 'l', options: [['xl', 'Very big'], ['l', 'Big'], ['m', 'Medium']] },
    ] },
  { type: 'text', name: 'Text', icon: '📝', cat: 'content', desc: 'Paragraphs of text (empty line = new paragraph).',
    fields: [{ key: 'text', label: 'Text', type: 'textarea', def: 'এখানে লেখা লিখুন।' }] },
  { type: 'features', name: 'Feature cards', icon: '🧩', cat: 'content', desc: 'Cards with an emoji, title and short text.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'কেন আমাদের পণ্য?' },
      { key: 'columns', label: 'Columns', type: 'select', def: '3', options: [['2', '2'], ['3', '3'], ['4', '4']] },
      { key: 'items', label: 'Cards', type: 'list', fields: [
        { key: 'icon', label: 'Emoji', type: 'text', def: '✨' },
        { key: 'title', label: 'Title', type: 'text', def: 'ফিচার' },
        { key: 'text', label: 'Text', type: 'textarea', def: '' },
      ], def: [{ icon: '🌿', title: 'প্রাকৃতিক উপাদান', text: '' }, { icon: '💪', title: 'দারুণ কার্যকর', text: '' }, { icon: '🚚', title: 'দ্রুত ডেলিভারি', text: '' }] },
    ] },
  { type: 'checklist', name: 'Benefit list', icon: '✅', cat: 'content', desc: 'A list of benefits with tick marks.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'কেন কিনবেন?' },
      { key: 'mark', label: 'Mark', type: 'select', def: '✅', options: [['✅', '✅'], ['✔️', '✔️'], ['⭐', '⭐'], ['🔥', '🔥'], ['👉', '👉']] },
      { key: 'items', label: 'Points', type: 'list', fields: [{ key: 'text', label: 'Point', type: 'text', def: '' }], def: [{ text: 'উপকারিতা ১' }, { text: 'উপকারিতা ২' }, { text: 'উপকারিতা ৩' }] },
    ] },
  { type: 'image-text', name: 'Picture + text', icon: '🖼️', cat: 'content', desc: 'A picture beside a title and text.',
    fields: [
      { key: 'source', label: 'Picture', type: 'select', def: 'photo', options: [['photo', 'Gallery photo'], ['image', 'Image from Media library']] },
      { key: 'photo', label: 'Gallery photo number', type: 'number', def: 2, showIf: ['source', 'photo'] },
      { key: 'image', label: 'Image', type: 'image', def: '', showIf: ['source', 'image'] },
      { key: 'side', label: 'Picture side', type: 'select', def: 'left', options: [['left', 'Left'], ['right', 'Right']] },
      { key: 'title', label: 'Title', type: 'text', def: '' },
      { key: 'text', label: 'Text', type: 'textarea', def: '' },
      { key: 'button', label: 'Button text (optional)', type: 'text', def: '' },
    ] },
  { type: 'steps', name: 'How to use (steps)', icon: '🔢', cat: 'content', desc: 'Numbered steps.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'কিভাবে ব্যবহার করবেন' },
      { key: 'items', label: 'Steps', type: 'list', fields: [
        { key: 'title', label: 'Step', type: 'text', def: '' },
        { key: 'text', label: 'Detail', type: 'textarea', def: '' },
      ], def: [{ title: 'ধাপ ১', text: '' }, { title: 'ধাপ ২', text: '' }, { title: 'ধাপ ৩', text: '' }] },
    ] },
  { type: 'faq', name: 'FAQ', icon: '❓', cat: 'content', desc: 'Questions that open to show the answer.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'সচরাচর জিজ্ঞাসা' },
      { key: 'items', label: 'Questions', type: 'list', fields: [
        { key: 'q', label: 'Question', type: 'text', def: '' },
        { key: 'a', label: 'Answer', type: 'textarea', def: '' },
      ], def: [{ q: 'ডেলিভারি কত দিনে?', a: 'ঢাকায় ১-২ দিন, ঢাকার বাইরে ২-৩ দিন।' }, { q: 'টাকা কখন দেব?', a: 'পণ্য হাতে পেয়ে টাকা দেবেন।' }] },
    ] },
  { type: 'comparison', name: 'Comparison table', icon: '⚖️', cat: 'content', desc: 'Us vs others (or before vs after).',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'আমাদের পণ্য বনাম অন্যরা' },
      { key: 'left', label: 'Left column title', type: 'text', def: 'আমাদের' },
      { key: 'right', label: 'Right column title', type: 'text', def: 'অন্যরা' },
      { key: 'rows', label: 'Rows', type: 'list', fields: [
        { key: 'label', label: 'Point', type: 'text', def: '' },
        { key: 'a', label: 'Left', type: 'text', def: '✅' },
        { key: 'b', label: 'Right', type: 'text', def: '❌' },
      ], def: [{ label: 'অরিজিনাল', a: '✅', b: '❌' }, { label: 'ক্যাশ অন ডেলিভারি', a: '✅', b: '❌' }] },
    ] },
  { type: 'specs', name: 'Specification table', icon: '📋', cat: 'content', desc: 'Two-column details (size, weight, ingredients…).',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'পণ্যের বিবরণ' },
      { key: 'rows', label: 'Rows', type: 'list', fields: [
        { key: 'label', label: 'Name', type: 'text', def: '' },
        { key: 'value', label: 'Value', type: 'text', def: '' },
      ], def: [{ label: 'ওজন', value: '' }, { label: 'উপাদান', value: '' }] },
    ] },

  // ── Trust ──
  { type: 'trust', name: 'Trust badges', icon: '🛡️', cat: 'trust', desc: 'A row of small promises with icons.',
    fields: [{ key: 'items', label: 'Badges', type: 'list', fields: [
      { key: 'icon', label: 'Emoji', type: 'text', def: '✅' },
      { key: 'text', label: 'Text', type: 'text', def: '' },
    ], def: [{ icon: '✅', text: '১০০% অরিজিনাল' }, { icon: '🚚', text: 'দ্রুত ডেলিভারি' }, { icon: '💵', text: 'ক্যাশ অন ডেলিভারি' }, { icon: '🔄', text: 'সহজ রিটার্ন' }] }] },
  { type: 'reviews', name: 'Review screenshots', icon: '💬', cat: 'trust', live: true, once: true, desc: 'Your customer review images (Landing page → reviews).',
    fields: [{ key: 'title', label: 'Title', type: 'text', def: 'সম্মানিত গ্রাহকদের মতামত' }] },
  { type: 'testimonials', name: 'Testimonials', icon: '🗣️', cat: 'trust', desc: 'Written customer quotes with star ratings.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'গ্রাহকরা যা বলছেন' },
      { key: 'items', label: 'Quotes', type: 'list', fields: [
        { key: 'name', label: 'Name', type: 'text', def: '' },
        { key: 'place', label: 'Place', type: 'text', def: '' },
        { key: 'text', label: 'Quote', type: 'textarea', def: '' },
        { key: 'stars', label: 'Stars (1-5)', type: 'number', def: 5 },
      ], def: [{ name: 'রহিম', place: 'ঢাকা', text: 'খুবই ভালো পণ্য।', stars: 5 }] },
    ] },
  { type: 'guarantee', name: 'Guarantee', icon: '🏅', cat: 'trust', desc: 'A promise box (return, money-back…).',
    fields: [
      { key: 'icon', label: 'Emoji', type: 'text', def: '🏅' },
      { key: 'title', label: 'Title', type: 'text', def: '১০০% সন্তুষ্টির গ্যারান্টি' },
      { key: 'text', label: 'Text', type: 'textarea', def: 'পণ্য পছন্দ না হলে ডেলিভারি ম্যানের সামনেই ফেরত দিতে পারবেন।' },
    ],
    styleDef: { bg: '#f0fdf4' } },
  { type: 'delivery', name: 'Delivery info', icon: '🚚', cat: 'trust', desc: 'Delivery charges and time by area.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: 'ডেলিভারি তথ্য' },
      { key: 'rows', label: 'Areas', type: 'list', fields: [
        { key: 'area', label: 'Area', type: 'text', def: '' },
        { key: 'charge', label: 'Charge', type: 'text', def: '' },
        { key: 'time', label: 'Time', type: 'text', def: '' },
      ], def: [{ area: 'ঢাকার ভিতরে', charge: '৬০ টাকা', time: '১-২ দিন' }, { area: 'ঢাকার বাইরে', charge: '১২০ টাকা', time: '২-৩ দিন' }] },
      { key: 'note', label: 'Note', type: 'text', def: 'পণ্য হাতে পেয়ে টাকা পরিশোধ করুন।' },
    ] },

  // ── Images & video ──
  { type: 'gallery', name: 'Gallery slider', icon: '🎞️', cat: 'media', live: true, once: true, desc: 'Your product photo slider (Landing page → gallery).',
    fields: [{ key: 'title', label: 'Title (optional)', type: 'text', def: '' }] },
  { type: 'photo', name: 'Gallery photo', icon: '📷', cat: 'media', live: true, desc: 'One photo from your product gallery.',
    fields: [
      { key: 'photo', label: 'Photo number', type: 'number', def: 1 },
      { key: 'caption', label: 'Caption', type: 'text', def: '' },
    ] },
  { type: 'image', name: 'Image', icon: '🖼️', cat: 'media', desc: 'Any image from your Media library.',
    fields: [
      { key: 'image', label: 'Image', type: 'image', def: '' },
      { key: 'caption', label: 'Caption', type: 'text', def: '' },
      { key: 'width', label: 'Width', type: 'select', def: 'm', options: [['s', 'Small'], ['m', 'Medium'], ['full', 'Full width']] },
    ] },
  { type: 'photo-grid', name: 'Photo grid', icon: '🗂️', cat: 'media', desc: 'Several images in a grid.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: '' },
      { key: 'items', label: 'Images', type: 'list', fields: [
        { key: 'image', label: 'Image', type: 'image', def: '' },
        { key: 'caption', label: 'Caption', type: 'text', def: '' },
      ], def: [] },
    ] },
  { type: 'video', name: 'Video', icon: '🎬', cat: 'media', live: true, desc: 'YouTube video — your product video or another link.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', def: '' },
      { key: 'url', label: 'YouTube link (empty = product video)', type: 'url', def: '' },
    ] },

  // ── Layout ──
  { type: 'spacer', name: 'Space / line', icon: '➖', cat: 'layout', desc: 'Empty space, optionally with a line.',
    fields: [
      { key: 'size', label: 'Height', type: 'select', def: 'm', options: [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']] },
      { key: 'line', label: 'Show a line', type: 'toggle', def: false },
    ],
    noStyle: true },
  { type: 'html', name: 'Custom HTML', icon: '</>', cat: 'layout', desc: 'For experts: your own HTML (scripts are removed).',
    fields: [{ key: 'html', label: 'HTML', type: 'code', def: '<div>…</div>' }] },
];

export const BLOCK_MAP = Object.fromEntries(BLOCK_TYPES.map((b) => [b.type, b]));
export { STYLE_FIELDS };

const MAX_TEXT = 600;
const MAX_LONG = 4000;
const MAX_ITEMS = 24;
const COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const IMG_RE = /^\/public\/uploads\/[\w.-]+\.(webp|png|jpe?g|gif|avif)$/i;

function cleanValue(f, v) {
  switch (f.type) {
    case 'text': return String(v ?? f.def ?? '').slice(0, MAX_TEXT);
    case 'textarea': return String(v ?? f.def ?? '').slice(0, MAX_LONG);
    case 'code': return String(v ?? f.def ?? '').slice(0, 40000);
    case 'url': { const s = String(v ?? '').trim().slice(0, 300); return /^https?:\/\//i.test(s) ? s : ''; }
    case 'image': { const s = String(v ?? '').trim(); return IMG_RE.test(s) ? s : ''; }
    case 'color': { const s = String(v ?? '').trim(); return COLOR_RE.test(s) ? s : ''; }
    case 'number': { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(999, n)) : (f.def ?? 0); }
    case 'toggle': return v === undefined ? !!f.def : !!v;
    case 'select': { const ok = (f.options || []).map((o) => o[0]); return ok.includes(String(v)) ? String(v) : (f.def ?? ok[0]); }
    case 'list': {
      const arr = Array.isArray(v) ? v : (f.def || []);
      return arr.slice(0, MAX_ITEMS).map((item) => cleanProps(f.fields, item || {}));
    }
    default: return '';
  }
}

function cleanProps(fields, props = {}) {
  const out = {};
  for (const f of fields) out[f.key] = cleanValue(f, props[f.key]);
  return out;
}

/** Defaults for a new block of `type` (props + style). */
export function newBlock(type) {
  const def = BLOCK_MAP[type];
  if (!def) return null;
  return {
    id: 'b' + Math.random().toString(36).slice(2, 9),
    type,
    props: cleanProps(def.fields, {}),
    style: cleanProps(STYLE_FIELDS, def.styleDef || {}),
  };
}

/**
 * Keep only known block types and known, well-typed fields. Blocks marked
 * `once` (order form, gallery, reviews) keep their first copy only.
 */
export function cleanBlocks(blocks) {
  const seen = new Set();
  const out = [];
  for (const b of Array.isArray(blocks) ? blocks.slice(0, 60) : []) {
    const def = b && BLOCK_MAP[b.type];
    if (!def) continue;
    if (def.once) { if (seen.has(b.type)) continue; seen.add(b.type); }
    out.push({
      id: /^[\w-]{1,24}$/.test(String(b.id || '')) ? String(b.id) : 'b' + Math.random().toString(36).slice(2, 9),
      type: b.type,
      props: cleanProps(def.fields, b.props || {}),
      style: cleanProps(STYLE_FIELDS, { ...(def.styleDef || {}), ...(b.style || {}) }),
    });
  }
  return out;
}

/** Compact description of the block menu for the AI prompt. */
export function blocksForPrompt() {
  const fieldDesc = (f) => {
    if (f.type === 'list') return `${f.key}: list of {${f.fields.map(fieldDesc).join(', ')}}`;
    if (f.type === 'select') return `${f.key}: one of ${f.options.map((o) => o[0]).join('|')}`;
    if (f.type === 'image') return `${f.key}: image (leave "")`;
    return `${f.key}: ${f.type}`;
  };
  return BLOCK_TYPES.filter((b) => b.type !== 'html')
    .map((b) => `- "${b.type}" (${b.name}${b.live ? ', LIVE store data' : ''}${b.once ? ', at most once' : ''}): ${b.desc} props { ${b.fields.map(fieldDesc).join('; ')} }`)
    .join('\n');
}

export default { BLOCK_TYPES, BLOCK_MAP, BLOCK_CATEGORIES, STYLE_FIELDS, newBlock, cleanBlocks, blocksForPrompt };
