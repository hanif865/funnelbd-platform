// Drag & drop landing builder (Phase 1): save path, sanitisation, and the
// dynamic-block injection that keeps the live checkout/gallery working.
import { callController as call, makeT } from './_harness.mjs';
import { Product } from '../server/models/index.js';
import * as catalog from '../server/controllers/catalog.controller.js';
import {
  sanitizeBuilderHtml,
  sanitizeBuilderCss,
  injectDynamicBlocks,
} from '../server/utils/sanitizeBuilder.js';
import { aiConfigured, aiProvider } from '../server/services/ai.service.js';

export default {
  name: 'Landing builder: save + sanitise + dynamic blocks',
  seed: true,
  async fn() {
    const t = makeT('landing-builder');
    const { ok } = t;

    // ── AI provider gating (unit) ──
    const savedEnv = { p: process.env.AI_PROVIDER, a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENAI_API_KEY };
    try {
      process.env.AI_PROVIDER = 'anthropic';
      process.env.ANTHROPIC_API_KEY = '';
      process.env.OPENAI_API_KEY = 'sk-test';
      ok(aiProvider() === 'anthropic', 'provider reads AI_PROVIDER (anthropic)');
      ok(aiConfigured() === false, 'anthropic provider needs ANTHROPIC_API_KEY (openai key ignored)');
      process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
      ok(aiConfigured() === true, 'configured once anthropic key is set');
      process.env.AI_PROVIDER = 'openai';
      process.env.OPENAI_API_KEY = '';
      ok(aiProvider() === 'openai' && aiConfigured() === false, 'openai provider needs OPENAI_API_KEY');
      process.env.OPENAI_API_KEY = 'sk-openai-test';
      ok(aiConfigured() === true, 'configured once openai key is set');
      process.env.AI_PROVIDER = 'anything-else';
      ok(aiProvider() === 'anthropic', 'unknown provider falls back to anthropic');
    } finally {
      process.env.AI_PROVIDER = savedEnv.p ?? '';
      process.env.ANTHROPIC_API_KEY = savedEnv.a ?? '';
      process.env.OPENAI_API_KEY = savedEnv.o ?? '';
    }

    // ── Sanitiser (unit) ──
    const dirty = `<section class="fk-sec" onload="alert(1)">
      <script>steal()</script>
      <a href="javascript:evil()">x</a>
      <h2 class="fk-h">ঠিক আছে</h2></section>`;
    const clean = sanitizeBuilderHtml(dirty);
    ok(!/<script/i.test(clean), 'strips <script>');
    ok(!/onload/i.test(clean), 'strips inline event handlers');
    ok(!/javascript:/i.test(clean), 'strips javascript: URLs');
    ok(/fk-h/.test(clean) && /ঠিক আছে/.test(clean), 'keeps safe markup + Bangla text');

    const css = sanitizeBuilderCss('.x{color:red} </style><script>bad()</script> a{width:expression(1)}');
    ok(!/<\/style>/i.test(css), 'css: strips </style> breakout');
    ok(!/expression\(/i.test(css), 'css: strips expression()');
    ok(/color:red/.test(css), 'css: keeps real rules');

    // ── Dynamic-block injection ──
    const html = `<section class="fk-sec"><h2>hi</h2></section>
      <section class="fk-dyn fk-dyn-gallery"><div class="fk-dyn-ph">gallery</div></section>
      <section class="fk-dyn fk-dyn-checkout"><div class="fk-dyn-ph">checkout</div></section>`;
    const out = injectDynamicBlocks(html, {
      checkout: '<section id="checkout">LIVE FORM</section>',
      gallery: '<section id="gallery">LIVE GALLERY</section>',
    });
    ok(out.includes('LIVE FORM') && out.includes('LIVE GALLERY'), 'placeholders replaced by live partials');
    ok(!/fk-dyn-ph/.test(out), 'editor placeholder markup removed');
    ok(out.includes('<h2>hi</h2>'), 'non-dynamic content preserved');
    // Unknown key is left as-is (never silently drops a block).
    const keep = injectDynamicBlocks('<section class="fk-dyn fk-dyn-unknown">x</section>', {});
    ok(/fk-dyn-unknown/.test(keep), 'unknown dynamic key left intact');

    // ── Save path via updateProduct ──
    let r = await call(catalog.updateProduct, {
      body: { builder: { enabled: true, html: '<section class="fk-sec" onclick="x()">hi</section>', css: '.fk-sec{padding:10px}' } },
    });
    ok(r.status === 200 && r.body.product.builder.enabled === true, 'builder enabled saved');
    const saved = await Product.findById(r.body.product._id).lean();
    ok(saved.builder.html.includes('hi') && !/onclick/i.test(saved.builder.html), 'html stored sanitised');
    ok(saved.builder.css.includes('padding:10px'), 'css stored');

    // Partial update: toggling enabled keeps the stored html/css.
    r = await call(catalog.updateProduct, { body: { builder: { enabled: false } } });
    ok(r.body.product.builder.enabled === false, 'enabled toggled off');
    const saved2 = await Product.findById(r.body.product._id).lean();
    ok(saved2.builder.html.includes('hi'), 'html retained when only enabled changes');

    // Regression: a <link>/<meta> at the top used to wipe the whole design.
    r = await call(catalog.updateProduct, { body: { builder: { enabled: true, html: '<link href="https://fonts.googleapis.com/css" rel="stylesheet"><section class="hero">নতুন ডিজাইন</section>', css: '.hero{color:red}' } } });
    let p3 = await Product.findById(saved.product?._id || r.body.product._id).lean();
    ok(r.status === 200 && p3.builder.html === '<section class="hero">নতুন ডিজাইন</section>', '<link> stripped, rest of the design kept');
    ok(p3.builderHistory.length >= 1 && p3.builderHistory[0].html.includes('hi'), 'previous design kept in history');

    // Saving something that sanitises to nothing is refused — design untouched.
    r = await call(catalog.updateProduct, { body: { builder: { html: '<script>alert(1)</script>' } } });
    p3 = await Product.findById(p3._id).lean();
    ok(r.status === 400 && p3.builder.html.includes('নতুন ডিজাইন'), 'empty-after-sanitise save refused');
    r = await call(catalog.updateProduct, { body: { builder: { enabled: true, html: '   ' } } });
    ok(r.status === 400, 'publishing an empty design refused');

    // History is capped at 10.
    for (let i = 0; i < 12; i++) await call(catalog.updateProduct, { body: { builder: { html: `<p>v${i}</p>` } } });
    p3 = await Product.findById(p3._id).lean();
    ok(p3.builderHistory.length === 10 && p3.builderHistory[0].html === '<p>v10</p>', 'history keeps the newest 10');

    // A product with no builder output stays on the fixed layout (enabled defaults false).
    const fresh = await Product.create({ name: 'X', slug: 'x-builder', accountId: null });
    ok(fresh.builder.enabled === false && fresh.builder.html === '', 'new product defaults: builder off');

    return t.result();
  },
};
