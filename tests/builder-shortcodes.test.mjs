// AI builder shortcodes: [checkout] [gallery] [photo N] [order-button text=…]
// expand to live blocks, big blocks only once, <p> wrappers dropped.
import { makeT } from './_harness.mjs';
import { expandShortcodes, findShortcodes, injectDynamicBlocks, sanitizeBuilderHtml } from '../server/utils/sanitizeBuilder.js';
import { cleanBuilderOptions } from '../server/services/ai.service.js';

export default {
  name: 'Builder shortcodes + options',
  seed: false,
  async fn() {
    const t = makeT('builder-shortcodes');
    const { ok } = t;
    const blocks = {
      checkout: () => '<form id="orderForm">FORM</form>',
      gallery: () => '<div id="gallery">G</div>',
      photo: (a) => `<img data-n="${a.n || 1}">`,
      price: () => '<b>৳৯৯০</b>',
      'order-button': (a) => `<a class="btn">${a.text || 'অর্ডার'}</a>`,
    };

    let out = expandShortcodes('<section><p>[checkout]</p></section>', blocks);
    ok(out === '<section><form id="orderForm">FORM</form></section>', '[checkout] expands and its <p> wrapper is dropped');

    out = expandShortcodes('[gallery] text [gallery] [checkout] [checkout]', blocks);
    ok((out.match(/id="gallery"/g) || []).length === 1 && (out.match(/orderForm/g) || []).length === 1, 'big blocks render only once');

    out = expandShortcodes('[photo 2] [photo] [photo 3]', blocks);
    ok(out.includes('data-n="2"') && out.includes('data-n="1"') && out.includes('data-n="3"'), '[photo N] picks the photo number');

    out = expandShortcodes('[order-button text="এখনই কিনুন"] [order-button] [price]', blocks);
    ok(out.includes('>এখনই কিনুন<') && out.includes('>অর্ডার<') && out.includes('৳৯৯০'), 'button text arg + price');

    out = expandShortcodes('[unknown] [hero]', blocks);
    ok(out === '[unknown] [hero]', 'unknown / unsupported shortcodes left as text');

    ok(JSON.stringify(findShortcodes('<p>[checkout]</p>[photo 2][gallery]')) === JSON.stringify(['checkout', 'photo', 'gallery']), 'findShortcodes lists them in order');

    // Old placeholders still work and render lazily (unused ones never run).
    let ran = 0;
    out = injectDynamicBlocks('<section class="fk-dyn fk-dyn-checkout"></section>', { checkout: () => { ran++; return 'CO'; }, gallery: () => { ran += 10; return 'G'; } });
    ok(out === 'CO' && ran === 1, 'fk-dyn placeholders render lazily');

    // Shortcodes survive the sanitizer.
    ok(sanitizeBuilderHtml('<section data-fk-section="Hero">[gallery]<script>x</script></section>') === '<section data-fk-section="Hero">[gallery]</section>', 'shortcodes + data-fk-section kept by sanitizer');

    const o = cleanBuilderOptions({ hero: 'split', gallery: 'after-checkout', checkout: 'nope', sections: ['faq', 'hack', 'reviews'], photoCount: '4', tone: 'premium' });
    ok(o.hero === 'split' && o.gallery === 'after-checkout' && o.checkout === 'early' && o.sections.join() === 'faq,reviews' && o.photoCount === 4 && o.tone === 'premium', 'builder options cleaned to known values');
    ok(cleanBuilderOptions({ hero: '<x>' }).hero === 'auto', 'unknown hero → auto');
    return t.result();
  },
};
