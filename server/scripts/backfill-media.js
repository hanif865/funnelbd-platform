import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { Media, Product, Offer, Setting } from '../models/index.js';
import { UPLOAD_DIR } from '../services/image.service.js';

/**
 * Add images uploaded before the media library existed to each account's
 * library: every /public/uploads/<id>.webp referenced by that account's
 * funnels, offers or settings (and still on disk) gets a Media row.
 *
 *   node server/scripts/backfill-media.js           # dry run
 *   node server/scripts/backfill-media.js --apply   # write
 *
 * Idempotent: images already in an account's library are skipped.
 */
const apply = process.argv.includes('--apply');
const RE = /\/public\/uploads\/([A-Za-z0-9_-]+)\.webp/g;

await connectDB();
const found = new Map(); // `${accountId}|${url}` → { accountId, url, name }

function scan(accountId, doc, label) {
  const text = JSON.stringify(doc);
  for (const m of text.matchAll(RE)) {
    const id = m[1];
    if (/-(240|480|800)$/.test(id)) continue; // responsive variant, not an original
    const url = `/public/uploads/${id}.webp`;
    const k = `${accountId}|${url}`;
    if (!found.has(k)) found.set(k, { accountId, url, name: label });
  }
}

for (const p of await Product.find().lean()) scan(p.accountId, p, p.name || p.slug || 'Funnel image');
for (const o of await Offer.find().lean()) scan(o.accountId, o, o.name || 'Offer image');
for (const s of await Setting.find({ key: { $not: /^platform:/ } }).lean()) scan(s.accountId, s.value, s.key);

let added = 0, missing = 0, existing = 0;
for (const f of found.values()) {
  const file = path.join(UPLOAD_DIR, path.basename(f.url));
  if (!fs.existsSync(file)) { missing++; continue; }
  if (await Media.exists({ accountId: f.accountId, url: f.url })) { existing++; continue; }
  added++;
  if (apply) {
    const st = fs.statSync(file);
    await Media.create({ accountId: f.accountId, url: f.url, name: f.name, bytes: st.size, createdAt: st.mtime });
  }
}
console.log(`${added} image(s) ${apply ? 'added' : 'would be added'}, ${existing} already in library, ${missing} referenced but missing on disk.${apply ? '' : ' Re-run with --apply to write.'}`);
await mongoose.disconnect();
