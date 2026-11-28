// Media library: per-account list/search/rename/delete, in-use guard, file
// cleanup, and that only the owner account can touch its images.
import fs from 'node:fs';
import path from 'node:path';
import { callController as call, makeT } from './_harness.mjs';
import { Account, Domain, Media, Product } from '../server/models/index.js';
import * as media from '../server/controllers/media.controller.js';
import { UPLOAD_DIR } from '../server/services/image.service.js';

export default {
  name: 'Media library',
  seed: false,
  async fn() {
    const t = makeT('media');
    const { ok } = t;
    const A = await Account.create({ name: 'A', slug: 'media-a' });
    const B = await Account.create({ name: 'B', slug: 'media-b' });
    await Domain.create({ host: 'shop-a.example.com', accountId: A._id, type: 'custom', verified: true, isPrimary: true });
    const asA = (e = {}) => ({ accountId: A._id, ...e });
    const asB = (e = {}) => ({ accountId: B._id, ...e });

    // Fake uploaded files.
    const id = `test-${Date.now()}`;
    const files = [`${id}.webp`, `${id}-240.webp`, `${id}-480.webp`];
    for (const f of files) fs.writeFileSync(path.join(UPLOAD_DIR, f), 'x');
    const url = `/public/uploads/${id}.webp`;

    const m = await media.recordMedia({ accountId: String(A._id), url, name: 'Red belt.jpg', width: 800, height: 800, bytes: 1000 });
    await media.recordMedia({ accountId: String(A._id), url: '/public/uploads/other.webp', name: 'Blue cap' });
    ok(m.name === 'Red belt', 'name keeps the file name without extension');

    let r = await call(media.listMedia, asA({ query: {} }));
    ok(r.body.total === 2 && r.body.origin === 'https://shop-a.example.com', 'A lists its images; links use the primary domain');
    r = await call(media.listMedia, asA({ query: { q: 'belt' } }));
    ok(r.body.total === 1 && r.body.items[0].name === 'Red belt', 'search by name');
    r = await call(media.listMedia, asB({ query: {} }));
    ok(r.body.total === 0, 'B sees none of A’s images');

    r = await call(media.updateMedia, asB({ params: { id: String(m._id) }, body: { name: 'hack' } }));
    ok(r.status === 404, 'B cannot rename A’s image');
    r = await call(media.updateMedia, asA({ params: { id: String(m._id) }, body: { name: 'Leather belt' } }));
    ok(r.body.item.name === 'Leather belt', 'rename');

    r = await call(media.deleteMedia, asB({ params: { id: String(m._id) }, query: {} }));
    ok(r.status === 404, 'B cannot delete A’s image');

    // In use on a funnel → 409 unless forced.
    await Product.create({ accountId: A._id, name: 'Belt', slug: 'belt-m', images: [url] });
    r = await call(media.deleteMedia, asA({ params: { id: String(m._id) }, query: {} }));
    ok(r.status === 409 && /Belt/.test(r.body.error), 'in-use image needs confirmation');
    ok(fs.existsSync(path.join(UPLOAD_DIR, files[0])), 'file kept after refused delete');

    r = await call(media.deleteMedia, asA({ params: { id: String(m._id) }, query: { force: '1' } }));
    ok(r.body.ok && !(await Media.findById(m._id)), 'forced delete removes the row');
    ok(files.every((f) => !fs.existsSync(path.join(UPLOAD_DIR, f))), 'file + variants removed from disk');

    for (const f of files) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
    return t.result();
  },
};
