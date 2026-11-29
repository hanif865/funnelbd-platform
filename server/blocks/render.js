import { BLOCK_MAP } from './registry.js';

/**
 * Turn page blocks into HTML. All text is escaped — blocks hold plain data,
 * never markup (except the "Custom HTML" block, sanitised by the caller).
 *
 * ctx: {
 *   product, offers, storePhones, imgSrcset(src)?,
 *   live: { checkout(), gallery(), reviews(), video() }  // EJS partial renderers
 *   sanitizeHtml(html)                                    // for the html block
 * }
 */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const toBn = (n) => String(n == null ? '' : n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[+d]);
const paras = (t) => String(t || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const lines = (t) => esc(t).replace(/\n/g, '<br>');

function img(ctx, src, alt, cls = '', sizes = '(max-width: 980px) 100vw, 948px', eager = false) {
  if (!src) return '';
  const ss = typeof ctx.imgSrcset === 'function' ? ctx.imgSrcset(src) : '';
  return `<img class="${cls}" src="${esc(src)}"${ss ? ` srcset="${ss}" sizes="${sizes}"` : ''} alt="${esc(alt || '')}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" />`;
}

function photo(ctx, n) {
  const imgs = ctx.product.images || [];
  return imgs[Math.max(1, Number(n) || 1) - 1] || imgs[0] || '';
}

function orderButton(text, look = 'primary', big = true) {
  return `<a href="#checkout" class="fkb-btn fkb-btn-${esc(look)}${big ? ' fkb-btn-big' : ''} js-scroll-checkout">${esc(text || 'এখনই অর্ডার করুন')}</a>`;
}

function priceHtml(ctx) {
  const o = (ctx.offers || [])[0] || {};
  if (!o.price) return '';
  return `<div class="fkb-price">${o.comparePrice ? `<del>${toBn(o.comparePrice)}৳</del>` : ''}<b>${toBn(o.price)}৳</b></div>`;
}

function title(t, tag = 'h2') {
  return t ? `<${tag} class="fkb-title">${esc(t)}</${tag}>` : '';
}

const R = {
  announcement: (p) => `<div class="fkb-announce">${esc(p.text)}</div>`,

  hero(p, ctx, state) {
    let media = '';
    if (p.media === 'gallery' && !state.gallery) { state.gallery = true; media = ctx.live.gallery(); }
    else if (p.media === 'image' && p.image) media = img(ctx, p.image, ctx.product.name, 'fkb-hero-img', undefined, true);
    else if (p.media !== 'none') media = img(ctx, photo(ctx, p.photo), ctx.product.name, 'fkb-hero-img', undefined, true);
    const text = `${p.badge ? `<span class="fkb-badge">${esc(p.badge)}</span>` : ''}
      <h1 class="fkb-hero-title">${esc(p.title || ctx.product.name)}</h1>
      ${p.subtitle ? `<p class="fkb-hero-sub">${lines(p.subtitle)}</p>` : ''}
      ${p.showPrice ? priceHtml(ctx) : ''}
      ${p.button ? orderButton(p.button) : ''}`;
    if (p.layout === 'overlay') {
      const bg = p.media === 'image' && p.image ? p.image : photo(ctx, p.photo);
      return `<div class="fkb-hero fkb-hero-overlay">${bg ? img(ctx, bg, ctx.product.name, 'fkb-hero-bg', undefined, true) : ''}<div class="fkb-hero-text">${text}</div></div>`;
    }
    const mediaBox = media ? `<div class="fkb-hero-media">${media}</div>` : '';
    if (p.layout === 'split' || p.layout === 'split-reverse') {
      return `<div class="fkb-hero fkb-hero-split${p.layout === 'split-reverse' ? ' rev' : ''}">${mediaBox}<div class="fkb-hero-text">${text}</div></div>`;
    }
    if (p.layout === 'picture-first') return `<div class="fkb-hero">${mediaBox}<div class="fkb-hero-text">${text}</div></div>`;
    if (p.layout === 'card') return `<div class="fkb-hero"><div class="fkb-hero-text fkb-hero-card">${text}</div>${mediaBox}</div>`;
    return `<div class="fkb-hero"><div class="fkb-hero-text">${text}</div>${mediaBox}</div>`;
  },

  'offer-banner': (p) => `<div class="fkb-offer">${title(p.title)}${p.text ? `<p>${lines(p.text)}</p>` : ''}${p.button ? orderButton(p.button) : ''}</div>`,

  countdown: (p) => `<div class="fkb-countdown" data-fkb-countdown="${Math.max(1, Number(p.minutes) || 30)}" data-end="${esc(p.endText)}">${title(p.title, 'h3')}<div class="fkb-cd-clock"><span data-h>00</span>:<span data-m>00</span>:<span data-s>00</span></div><p class="fkb-cd-end" hidden></p></div>`,

  checkout: (p, ctx, state) => {
    if (state.checkout) return '';
    state.checkout = true;
    return `${p.title ? `<div class="fk-container">${title(p.title)}</div>` : ''}${ctx.live.checkout()}`;
  },

  price: (p, ctx) => `<div class="fkb-pricebox">${title(p.title, 'h3')}${priceHtml(ctx)}${p.note ? `<p class="fkb-note">${esc(p.note)}</p>` : ''}${p.button ? orderButton(p.button) : ''}</div>`,

  button: (p) => `<div class="fkb-btn-wrap">${orderButton(p.text, p.look, p.big)}</div>`,

  contact(p, ctx) {
    const phones = ctx.storePhones || [];
    if (!phones.length) return '';
    const first = phones[0];
    const wa = p.whatsapp ? phones.find((x) => x.waHref) : null;
    return `<div class="fkb-contact">${title(p.title, 'h3')}${p.text ? `<p>${esc(p.text)}</p>` : ''}<div class="fkb-contact-btns">
      <a class="fkb-btn fkb-btn-primary" href="${esc(first.telHref)}">📞 ${esc(first.number)}</a>
      ${wa ? `<a class="fkb-btn fkb-btn-green" href="${esc(wa.waHref)}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}</div></div>`;
  },

  heading: (p) => `<div class="fkb-heading fkb-heading-${esc(p.size)}"><h2>${esc(p.title)}</h2>${p.subtitle ? `<p>${esc(p.subtitle)}</p>` : ''}</div>`,

  text: (p) => `<div class="fkb-text">${paras(p.text)}</div>`,

  features: (p) => `${title(p.title)}<div class="fkb-grid fkb-cols-${esc(p.columns)}">${(p.items || []).map((it) => `<div class="fkb-card">${it.icon ? `<div class="fkb-card-icon">${esc(it.icon)}</div>` : ''}<h3>${esc(it.title)}</h3>${it.text ? `<p>${lines(it.text)}</p>` : ''}</div>`).join('')}</div>`,

  checklist: (p) => `${title(p.title)}<ul class="fkb-checklist">${(p.items || []).filter((it) => it.text).map((it) => `<li><span>${esc(p.mark)}</span>${esc(it.text)}</li>`).join('')}</ul>`,

  'image-text'(p, ctx) {
    const src = p.source === 'image' ? p.image : photo(ctx, p.photo);
    return `<div class="fkb-imgtext${p.side === 'right' ? ' rev' : ''}"><div class="fkb-imgtext-media">${img(ctx, src, p.title || ctx.product.name, 'fkb-img', '(max-width: 760px) 100vw, 460px')}</div><div class="fkb-imgtext-body">${title(p.title, 'h3')}${paras(p.text)}${p.button ? orderButton(p.button, 'primary', false) : ''}</div></div>`;
  },

  steps: (p) => `${title(p.title)}<ol class="fkb-steps">${(p.items || []).map((it, i) => `<li><span class="fkb-step-n">${toBn(i + 1)}</span><div><b>${esc(it.title)}</b>${it.text ? `<p>${lines(it.text)}</p>` : ''}</div></li>`).join('')}</ol>`,

  faq: (p) => `${title(p.title)}<div class="fkb-faq">${(p.items || []).filter((it) => it.q).map((it) => `<details><summary>${esc(it.q)}</summary><div>${paras(it.a)}</div></details>`).join('')}</div>`,

  comparison: (p) => `${title(p.title)}<div class="fkb-table-wrap"><table class="fkb-table fkb-compare"><thead><tr><th></th><th>${esc(p.left)}</th><th>${esc(p.right)}</th></tr></thead><tbody>${(p.rows || []).map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.a)}</td><td>${esc(r.b)}</td></tr>`).join('')}</tbody></table></div>`,

  specs: (p) => `${title(p.title)}<div class="fkb-table-wrap"><table class="fkb-table">${(p.rows || []).filter((r) => r.label || r.value).map((r) => `<tr><th>${esc(r.label)}</th><td>${esc(r.value)}</td></tr>`).join('')}</table></div>`,

  trust: (p) => `<div class="fkb-trust">${(p.items || []).filter((it) => it.text).map((it) => `<div><span>${esc(it.icon)}</span>${esc(it.text)}</div>`).join('')}</div>`,

  reviews: (p, ctx, state) => {
    if (state.reviews) return '';
    state.reviews = true;
    const live = ctx.live.reviews();
    return live ? `${p.title ? `<div class="fk-container">${title(p.title)}</div>` : ''}${live}` : '';
  },

  testimonials: (p) => `${title(p.title)}<div class="fkb-grid fkb-cols-2">${(p.items || []).filter((it) => it.text).map((it) => `<figure class="fkb-quote"><div class="fkb-stars">${'★'.repeat(Math.max(1, Math.min(5, it.stars || 5)))}</div><blockquote>${lines(it.text)}</blockquote><figcaption>— ${esc(it.name)}${it.place ? `, ${esc(it.place)}` : ''}</figcaption></figure>`).join('')}</div>`,

  guarantee: (p) => `<div class="fkb-guarantee"><div class="fkb-guarantee-icon">${esc(p.icon)}</div><div>${title(p.title, 'h3')}${p.text ? `<p>${lines(p.text)}</p>` : ''}</div></div>`,

  delivery: (p) => `${title(p.title)}<div class="fkb-table-wrap"><table class="fkb-table"><thead><tr><th>এলাকা</th><th>চার্জ</th><th>সময়</th></tr></thead><tbody>${(p.rows || []).filter((r) => r.area).map((r) => `<tr><td>${esc(r.area)}</td><td>${esc(r.charge)}</td><td>${esc(r.time)}</td></tr>`).join('')}</tbody></table></div>${p.note ? `<p class="fkb-note">${esc(p.note)}</p>` : ''}`,

  gallery: (p, ctx, state) => {
    if (state.gallery) return '';
    state.gallery = true;
    return `${p.title ? `<div class="fk-container">${title(p.title)}</div>` : ''}${ctx.live.gallery()}`;
  },

  photo: (p, ctx) => `<figure class="fkb-figure">${img(ctx, photo(ctx, p.photo), p.caption || ctx.product.name, 'fkb-img')}${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`,

  image: (p, ctx) => (p.image ? `<figure class="fkb-figure fkb-w-${esc(p.width)}">${img(ctx, p.image, p.caption, 'fkb-img')}${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>` : ''),

  'photo-grid': (p, ctx) => `${title(p.title)}<div class="fkb-photogrid">${(p.items || []).filter((it) => it.image).map((it) => `<figure>${img(ctx, it.image, it.caption, 'fkb-img', '(max-width: 760px) 50vw, 300px')}${it.caption ? `<figcaption>${esc(it.caption)}</figcaption>` : ''}</figure>`).join('')}</div>`,

  video(p, ctx) {
    const m = String(p.url || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    if (!m) return `${title(p.title)}${ctx.live.video()}`;
    return `${title(p.title)}<div class="fk-video-wrap shine-container"><button type="button" class="yt-facade" data-yt="${m[1]}" aria-label="ভিডিও চালু করুন"><img src="https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg" alt="" loading="lazy" decoding="async" width="480" height="360" /><span class="yt-play" aria-hidden="true"></span></button></div>`;
  },

  spacer: (p) => `<div class="fkb-spacer fkb-spacer-${esc(p.size)}">${p.line ? '<hr>' : ''}</div>`,

  html: (p, ctx) => (typeof ctx.sanitizeHtml === 'function' ? ctx.sanitizeHtml(p.html) : ''),
};

// Blocks whose live partial brings its own <section> + container.
const BARE = new Set(['checkout', 'gallery', 'reviews']);

export function renderBlocks(blocks, ctx) {
  const state = {};
  return (blocks || []).map((b) => {
    const def = BLOCK_MAP[b.type];
    const fn = R[b.type];
    if (!def || !fn) return '';
    let inner = '';
    try { inner = fn(b.props || {}, ctx, state); } catch { inner = ''; }
    if (!inner) return '';
    const s = b.style || {};
    // Colours were validated as #hex by cleanBlocks; sizes/positions are enums.
    const css = [
      s.bg && s.bg2 ? `background:linear-gradient(135deg,${s.bg},${s.bg2})` : s.bg ? `background:${s.bg}` : '',
      s.color ? `color:${s.color}` : '',
      s.titleColor ? `--fkb-title:${s.titleColor}` : '',
      s.accent ? `--fkb-accent:${s.accent}` : '',
    ].filter(Boolean).join(';');
    const cls = `fkb fkb--${b.type} fkb-pad-${s.pad || 'm'} fkb-align-${s.align || 'center'} fkb-ts-${s.titleSize || 'm'} fkb-fs-${s.fontSize || 'm'} fkb-r-${s.radius || 'm'}`;
    const label = esc(def.name);
    if (BARE.has(b.type)) return `<div class="${cls}" data-fk-section="${label}" data-block="${esc(b.id)}"${css ? ` style="${css}"` : ''}>${inner}</div>`;
    return `<section class="${cls}" data-fk-section="${label}" data-block="${esc(b.id)}"${css ? ` style="${css}"` : ''}><div class="fk-container">${inner}</div></section>`;
  }).join('\n');
}

export default { renderBlocks };
