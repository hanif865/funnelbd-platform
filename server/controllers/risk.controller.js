import mongoose from 'mongoose';
import { getFraudGuard, saveFraudGuard, setBlocked, aggregateAreas, BLOCK_MESSAGE_DEFAULT } from '../services/risk.service.js';

function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

/** GET /api/admin/fraud-guard */
export async function getGuard(req, res, next) {
  try {
    res.json({ guard: await getFraudGuard(acct(req)), defaultMessage: BLOCK_MESSAGE_DEFAULT });
  } catch (err) { next(err); }
}

/** PUT /api/admin/fraud-guard */
export async function updateGuard(req, res, next) {
  try {
    res.json({ ok: true, guard: await saveFraudGuard(acct(req), req.body || {}) });
  } catch (err) { next(err); }
}

/** POST /api/admin/fraud-guard/block { phone?, ip?, blocked } */
export async function blockOne(req, res, next) {
  try {
    const { phone, ip, device, blocked = true } = req.body || {};
    if (!phone && !ip && !device) return res.status(400).json({ error: 'Give a phone, an IP or a device.' });
    const g = await setBlocked(acct(req), { phone, ip, device: device && typeof device === 'object' ? device : null, blocked: blocked !== false });
    res.json({ ok: true, guard: g });
  } catch (err) { next(err); }
}

/**
 * GET /api/admin/orders/areas?dateFrom&dateTo&funnel → orders per area.
 * Area = district from the typed address; when the address names none, the
 * visitor's IP location (Cloudflare) is used and marked as such.
 */
export async function orderAreas(req, res, next) {
  try {
    const accountId = acct(req);
    const match = { accountId };
    const { dateFrom, dateTo, funnel } = req.query;
    if (funnel && mongoose.isValidObjectId(funnel)) match.productId = new mongoose.Types.ObjectId(funnel);
    if (dateFrom || dateTo) {
      match.createdAt = {};
      if (dateFrom) match.createdAt.$gte = new Date(dateFrom);
      if (dateTo) match.createdAt.$lte = new Date(new Date(dateTo).setHours(23, 59, 59, 999));
    }
    res.json({ areas: await aggregateAreas(match, 80) });
  } catch (err) { next(err); }
}
