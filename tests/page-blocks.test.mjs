// Block page builder: registry validation, HTML rendering (escaped, live
// blocks once), save rules, and the AI returning blocks instead of HTML.
import { callController as call, makeT } from './_harness.mjs';
import { Product } from '../server/models/index.js';
import * as catalog from '../server/controllers/catalog.controller.js';
import * as ai from '../server/controllers/ai.controller.js';
import { BLOCK_TYPES, cleanBlocks, newBlock, blocksForPrompt } from '../server/blocks/registry.js';
import { renderBlocks } from '../server/blocks/render.js';
import { __setModelOverride } from '../server/services/ai.service.js';

export default {
  name: 'Page builder blocks',
  seed: true,
  async fn() {
    const t = makeT('page-blocks');
    const { ok } = t;

    ok(BLOCK_TYPES.length >= 25, `block library has ${BLOCK_TYPES.length} blocks`);
    ok(BLOCK_TYPES.every((b) => newBlock(b.type)), 'every block type has valid defaults');

    // Validation: unknown types/props dropped, bad values fixed, once-blocks kept once.
    const cleaned = cleanBlocks([
      { type: 'hero', props: { title: 'হ্যালো', layout: 'weird', image: 'https://evil.com/x.png', hack: 1 }, style: { bg: 'red;}</style>', pad: 'l' } },
      { type: 'nope', props: {} },
      { type: 'checkout' }, { type: 'checkout' },
      { type: 'faq', props: { items: [{ q: 'প্রশ্ন', a: 'উত্তর', x: 'y' }] } },
    ]);
    ok(cleaned.length === 3, 'unknown type + duplicate order form removed');
    ok(cleaned[0].props.layout === 'centered' && cleaned[0].props.image === '' && !('hack' in cleaned[0].props), 'bad select/image/extra props cleaned');
    ok(cleaned[0].style.bg === '' && cleaned[0].style.pad === 'l', 'unsafe colour rejected, valid style kept');
    ok(Object.keys(cleaned[2].props.items[0]).join() === 'q,a', 'list items keep only known fields');

    // Rendering: text escaped, live blocks via ctx, gallery only once.
    let liveCalls = { checkout: 0, gallery: 0 };
    const ctx = {
      product: { name: 'পণ্য', images: ['/public/uploads/a.webp', '/public/uploads/b.webp'] },
      offers: [{ price: 990, comparePrice: 1500 }],
      storePhones: [{ number: '01700000000', telHref: 'tel:01700000000', waHref: 'https://wa.me/8801700000000' }],
      live: { checkout: () => { liveCalls.checkout++; return '<form id="orderForm"></form>'; }, gallery: () => { liveCalls.gallery++; return '<div id="gallery"></div>'; }, reviews: () => '', video: () => '' },
      sanitizeHtml: (h) => h.replace(/<script[\s\S]*?<\/script>/gi, ''),
    };
    const page = cleanBlocks([
      { type: 'hero', props: { title: '<b>x</b>', media: 'gallery', showPrice: true } },
      { type: 'checkout' },
      { type: 'gallery' },
      { type: 'photo', props: { photo: 2 } },
      { type: 'contact' },
      { type: 'html', props: { html: '<p>ok</p><script>bad()</script>' } },
    ]);
    const html = renderBlocks(page, ctx);
    ok(html.includes('&lt;b&gt;x&lt;/b&gt;') && !html.includes('<b>x</b>'), 'text is escaped');
    ok(liveCalls.gallery === 1 && liveCalls.checkout === 1, 'hero took the gallery; gallery block skipped; form once');
    ok(html.includes('৯৯০৳') && html.includes('b.webp') && html.includes('wa.me'), 'price, photo 2 and WhatsApp rendered');
    ok(html.includes('<p>ok</p>') && !html.includes('bad()'), 'custom HTML sanitised');
    ok((html.match(/data-block=/g) || []).length === 5, 'each rendered block is tagged for click-to-edit');

    // Design styles: colours → CSS vars/gradient, sizes/position → classes; junk dropped.
    const styled = cleanBlocks([{ type: 'heading', props: { title: 'শিরোনাম' }, style: { bg: '#14532d', bg2: '#166534', color: '#ffffff', titleColor: '#fde047', accent: '#f59e0b', titleSize: 'xl', fontSize: 'l', align: 'right', radius: 'l', evil: 'x', accentX: '1' } }]);
    ok(styled[0].style.titleSize === 'xl' && styled[0].style.align === 'right' && !('evil' in styled[0].style), 'style fields cleaned');
    const sh = renderBlocks(styled, ctx);
    ok(sh.includes('linear-gradient(135deg,#14532d,#166534)') && sh.includes('--fkb-title:#fde047') && sh.includes('--fkb-accent:#f59e0b'), 'gradient + heading/accent colours rendered');
    ok(/fkb-ts-xl/.test(sh) && /fkb-fs-l/.test(sh) && /fkb-align-right/.test(sh) && /fkb-r-l/.test(sh), 'size / position / corner classes rendered');
    ok(cleanBlocks([{ type: 'text', style: { bg: 'red;background:url(x)' } }])[0].style.bg === '', 'non-hex colour rejected');

    // Save rules.
    let r = await call(catalog.updateProduct, { body: { pageBlocks: { enabled: true, blocks: [{ type: 'hero', props: {} }] } } });
    ok(r.status === 400 && /Order form/.test(r.body.error), 'publishing without the order form is refused');
    r = await call(catalog.updateProduct, { body: { pageBlocks: { enabled: true, blocks: page } } });
    ok(r.status === 200 && r.body.product.pageBlocks.enabled && r.body.product.pageBlocks.blocks.length === page.length, 'block page saved + live');
    r = await call(catalog.updateProduct, { body: { pageBlocks: { blocks: page.slice(0, 2) } } });
    const p = await Product.findById(r.body.product._id).lean();
    ok(p.pageBlocksHistory.length === 1 && p.pageBlocksHistory[0].blocks.length === page.length, 'previous version kept in history');
    r = await call(catalog.updateProduct, { body: { builder: { enabled: true, html: '<section>[checkout]</section>' } } });
    ok(r.body.product.pageBlocks.enabled === false, 'publishing the HTML builder turns the block page off');

    // AI returns blocks (never HTML); the order form is added if forgotten.
    ok(blocksForPrompt().includes('"checkout"') && !blocksForPrompt().includes('"html"'), 'AI menu lists blocks (not custom HTML)');
    const env = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    try {
      __setModelOverride(async () => ({ text: JSON.stringify({ blocks: [{ type: 'hero', props: { title: 'এনার্জি বুস্টার' } }, { type: 'faq', props: { items: [{ q: 'ক?', a: 'খ' }] } }, { type: 'evil' }], fields: { name: 'এনার্জি বুস্টার' } }) }));
      r = await call(ai.generateLandingBlocks, { body: { productName: 'এনার্জি বুস্টার', options: { photoCount: 3 } } });
      ok(r.status === 200 && r.body.blocks.length === 3 && r.body.blocks.some((b) => b.type === 'checkout') && !r.body.blocks.some((b) => b.type === 'evil'), 'AI page: unknown block dropped, order form inserted');
      __setModelOverride(async () => ({ text: JSON.stringify({ props: { title: 'নতুন', items: [{ q: '১', a: '২' }] } }) }));
      r = await call(ai.generateLandingBlocks, { body: { block: { id: 'b1', type: 'faq', props: {}, style: {} }, instruction: 'x' } });
      ok(r.status === 200 && r.body.block.id === 'b1' && r.body.block.props.title === 'নতুন', 'AI edits one block');
    } finally {
      __setModelOverride(null);
      if (env) process.env.ANTHROPIC_API_KEY = env; else delete process.env.ANTHROPIC_API_KEY;
    }
    return t.result();
  },
};
