// Page speed pass for builder pages: own-upload URLs made same-site, srcset
// added, first image eager/high (and reported for preload), others lazy.
import fs from 'node:fs';
import path from 'node:path';
import { makeT } from './_harness.mjs';
import { UPLOAD_DIR } from '../server/services/image.service.js';
import { optimizePageImages, localizeUploadUrls } from '../server/utils/optimizeImages.js';

export default {
  name: 'Page speed: builder images',
  seed: false,
  async fn() {
    const t = makeT('page-speed');
    const { ok } = t;
    const id = `speed-${Date.now()}`;
    const files = [`${id}.webp`, `${id}-240.webp`, `${id}-480.webp`, `${id}-800.webp`, `${id}b.webp`];
    for (const f of files) fs.writeFileSync(path.join(UPLOAD_DIR, f), 'x');
    try {
      const html = `<section><img src="https://merchant.example.com/public/uploads/${id}.webp" alt="hero" fetchpriority="high" loading="lazy">`
        + `<img src="/public/uploads/${id}b.webp" fetchpriority="high"><img src="https://cdn.other.com/public/uploads/notours.webp"><img src="/x.png" loading="eager"></section>`;
      const { html: out, lcp } = optimizePageImages(html);
      ok(out.includes(`src="/public/uploads/${id}.webp"`) && !out.includes('merchant.example.com'), 'our upload on another domain made same-site');
      ok(out.includes('https://cdn.other.com/public/uploads/notours.webp'), 'unknown files on other hosts left alone');
      ok(lcp && lcp.src === `/public/uploads/${id}.webp` && /-480\.webp 480w/.test(lcp.srcset) && lcp.sizes, 'first image reported for preload with srcset');
      const imgs = out.match(/<img[^>]*>/g);
      ok(/loading="eager"/.test(imgs[0]) && /fetchpriority="high"/.test(imgs[0]) && !/loading="lazy"/.test(imgs[0]), 'first image eager + high priority');
      ok(!/fetchpriority/.test(imgs[1]) && /loading="lazy"/.test(imgs[1]), 'later images lazy, priority removed');
      ok(/loading="eager"/.test(imgs[3]), 'an explicit loading value on later images is kept');
      ok(imgs.every((i) => /decoding="async"/.test(i)), 'decoding async added');
      ok(localizeUploadUrls(`.hero{background:url(https://a.b/public/uploads/${id}.webp)}`) === `.hero{background:url(/public/uploads/${id}.webp)}`, 'CSS background URLs localized too');
    } finally {
      for (const f of files) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
    }
    return t.result();
  },
};
