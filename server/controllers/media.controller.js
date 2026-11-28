import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { Media, Domain, Product, Offer, Setting } from '../models/index.js';
import { UPLOAD_DIR, VARIANT_WIDTHS } from '../services/image.service.js';

function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Public origin for share links: the account's primary domain, else this host. */
async function originFor(req, accountId) {
  const dom = accountId ? await Domain.findOne({ accountId, verified: true, isPrimary: true }).select('host').lean() : null;
  const host = dom?.host || req.get?.('host') || '';
  return host ? `https://${host}` : '';
}

/** Record an uploaded image in the library (called by the upload handler). */
export async function recordMedia({ accountId, url, name, width, height, bytes, originalBytes, uploadedBy }) {
  return Media.create({
    accountId: accountId && mongoose.isValidObjectId(accountId) ? accountId : null,
    url,
    name: String(name || '').replace(/\.[a-z0-9]+$/i, '').slice(0, 160),
    width, height, bytes, originalBytes,
    uploadedBy: uploadedBy || null,
  });
}

/** GET /api/admin/media?q=&page= → this account's images, newest first. */
export async function listMedia(req, res, next) {
  try {
    const accountId = acct(req);
    const limit = 60;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const filter = { accountId };
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q) filter.name = { $regex: escapeRe(q), $options: 'i' };
    const [items, total, origin] = await Promise.all([
      Media.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Media.countDocuments(filter),
      originFor(req, accountId),
    ]);
    res.json({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)), origin });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/media/:id → rename. */
export async function updateMedia(req, res, next) {
  try {
    const name = String(req.body?.name ?? '').trim().slice(0, 160);
    const m = await Media.findOneAndUpdate({ _id: req.params.id, accountId: acct(req) }, { $set: { name } }, { new: true }).lean();
    if (!m) return res.status(404).json({ error: 'Image not found.' });
    res.json({ ok: true, item: m });
  } catch (err) {
    next(err);
  }
}

/** Where (if anywhere) this account still uses the image. */
async function usage(accountId, url) {
  const re = new RegExp(escapeRe(url));
  const [products, offers, settings] = await Promise.all([
    Product.find({ accountId }).lean(),
    Offer.find({ accountId }).select('name image').lean(),
    Setting.find({ accountId }).lean(),
  ]);
  const used = [];
  for (const p of products) if (re.test(JSON.stringify(p))) used.push(`Funnel “${p.name || p.slug}”`);
  for (const o of offers) if (re.test(JSON.stringify(o))) used.push(`Offer “${o.name || ''}”`);
  for (const s of settings) if (re.test(JSON.stringify(s.value))) used.push('Settings');
  return used;
}

/** DELETE /api/admin/media/:id[?force=1] → remove the image (refuses while in use unless forced). */
export async function deleteMedia(req, res, next) {
  try {
    const accountId = acct(req);
    const m = await Media.findOne({ _id: req.params.id, accountId }).lean();
    if (!m) return res.status(404).json({ error: 'Image not found.' });
    const used = await usage(accountId, m.url);
    if (used.length && req.query.force !== '1') {
      return res.status(409).json({ error: `This image is used in: ${used.join(', ')}. Delete anyway?`, usedIn: used });
    }
    await Media.deleteOne({ _id: m._id });
    // Only delete the file when no other library row (another account) points at it.
    if (!(await Media.exists({ url: m.url }))) {
      const base = path.basename(m.url); // <id>.webp — never a path
      if (/^[A-Za-z0-9_-]+\.webp$/.test(base)) {
        const id = base.replace(/\.webp$/, '');
        await Promise.all([base, ...VARIANT_WIDTHS.map((w) => `${id}-${w}.webp`)].map((f) => fs.unlink(path.join(UPLOAD_DIR, f)).catch(() => {})));
      }
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export default { recordMedia, listMedia, updateMedia, deleteMedia };
