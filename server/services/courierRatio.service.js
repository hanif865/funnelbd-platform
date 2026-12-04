import { Order } from '../models/index.js';
import { toLocal } from '../utils/phone.js';
import { getCourierConfig } from './courier.service.js';

/**
 * SafeCommerce Courier ratio check (courier.safecommerce.net).
 *
 * GET <apiUrl>?phone=01XXXXXXXXX with header x-api-key → the number's parcel
 * history across Steadfast / Pathao / RedX / Paperfly: total, delivered,
 * cancelled, success ratio and a risk level. Each check costs one credit of
 * the monthly quota, so a new order is checked once and the result is kept on
 * the order (order.courierCheck); the admin can re-check on demand.
 *
 * Never blocks checkout: the automatic check runs after the order is saved.
 */
export const COURIER_RATIO_URL = 'https://courier.safecommerce.net/api/v1/check';
const TIMEOUT_MS = 25000; // the API scrapes couriers live; a fresh number can take ~10–20s

const RISK_MAP = { HIGH_RISK: 'high', MODERATE_RISK: 'medium', SAFE: 'safe', NO_RECORD: 'new' };

export function ratioUrl(cfg) {
  return String(cfg?.apiUrl || '').trim() || COURIER_RATIO_URL;
}
export function balanceUrl(cfg) {
  return ratioUrl(cfg).replace(/\/check(\?.*)?$/, '/balance');
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** API response → the compact shape stored on the order. */
export function normalizeRatio(data) {
  const s = data?.summary || {};
  const couriers = Object.entries(data?.couriers || {})
    .map(([key, c]) => ({
      name: String(c?.courier || key),
      ok: c?.success !== false,
      total: num(c?.totalOrders),
      delivered: num(c?.deliveredOrders),
      cancelled: num(c?.cancelledOrders),
      ratio: c?.successRatio == null ? null : num(c.successRatio),
    }))
    .filter((c) => c.ok);
  return {
    ok: true,
    total: num(s.totalOrders),
    delivered: num(s.deliveredOrders),
    cancelled: num(s.cancelledOrders),
    ratio: s.successRatio == null ? null : Math.round(num(s.successRatio)),
    level: RISK_MAP[s.riskLevel] || 'unknown',
    badge: String(s.riskBadge || ''),
    advice: String(s.recommendation || ''),
    couriers,
    remaining: data?.quota?.remaining ?? null,
    checkedAt: new Date(),
    error: '',
    code: '',
  };
}

const ERROR_TEXT = {
  MISSING_API_KEY: 'API key missing — add it in Settings → Courier.',
  INVALID_API_KEY: 'API key is wrong — check it in Settings → Courier.',
  UPSTREAM_ERROR: 'Courier sites are busy right now (no credit used). Try again later.',
  TIMEOUT: 'Courier check took too long. Try again.',
  NETWORK: 'Could not reach the courier check server.',
};

function fail(code, error, extra = {}) {
  return { ok: false, code, error: ERROR_TEXT[code] || error || 'Courier check failed.', checkedAt: new Date(), ...extra };
}

/**
 * Check one phone. Returns normalizeRatio() on success or { ok:false, code, error }.
 * `fetchImpl` is injectable for tests.
 */
export async function checkPhone(phone, cfg, { fetchImpl = fetch } = {}) {
  if (!cfg?.apiKey) return fail('MISSING_API_KEY');
  const local = toLocal(phone);
  if (!/^01\d{9}$/.test(local)) return fail('INVALID_PHONE', 'Not a valid Bangladeshi number.');
  const url = ratioUrl(cfg);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url + (url.includes('?') ? '&' : '?') + 'phone=' + encodeURIComponent(local), {
      headers: { 'x-api-key': cfg.apiKey, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (!data) return fail('BAD_RESPONSE', `Courier check server answered HTTP ${res.status}.`);
    if (!res.ok || data.success === false || !data.summary) {
      const code = data.code || (res.status === 401 ? 'INVALID_API_KEY' : `HTTP_${res.status}`);
      return fail(code, data.error, { remaining: data.balance?.remaining ?? null });
    }
    return normalizeRatio(data);
  } catch (e) {
    return fail(e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', e?.message);
  } finally {
    clearTimeout(timer);
  }
}

/** Remaining credits etc. from /balance — { ok, limit, used, remaining, limitPeriod, resetsAt, expiresAt, status }. */
export async function getBalance(cfg, { fetchImpl = fetch } = {}) {
  if (!cfg?.apiKey) return { ok: false, error: ERROR_TEXT.MISSING_API_KEY };
  try {
    const res = await fetchImpl(balanceUrl(cfg), { headers: { 'x-api-key': cfg.apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) return { ok: false, error: data?.error || `HTTP ${res.status}` };
    const d = data.data || {};
    return {
      ok: true, status: d.status || '', limitPeriod: d.limitPeriod || '', limit: d.limit ?? null, used: d.used ?? null,
      remaining: d.remaining ?? null, resetsAt: d.resetsAt || null, expiresAt: d.expiresAt || null, customerName: d.customerName || '',
    };
  } catch (e) {
    return { ok: false, error: e?.message || 'Could not reach the courier check server.' };
  }
}

/**
 * Risk points from a courier check (added to the order's risk score).
 * Uses the ratio itself, so it stays sensible even if the API's own level changes.
 */
export function courierRiskPoints(cc) {
  if (!cc?.ok) return { pts: 0, text: '' };
  const settled = cc.delivered + cc.cancelled;
  if (!cc.total || !settled) return { pts: 0, text: 'Courier: no earlier parcels (new customer)' };
  const r = cc.ratio ?? Math.round((cc.delivered / settled) * 100);
  const tail = `${r}% delivered (${cc.delivered}/${settled} parcels)`;
  if (r < 50 && cc.cancelled >= 2) return { pts: 40, text: `Courier: only ${tail}` };
  if (r < 70) return { pts: 20, text: `Courier: only ${tail}` };
  if (r >= 90 && cc.delivered >= 3) return { pts: -30, text: `Courier: ${tail}` };
  if (r >= 80) return { pts: -15, text: `Courier: ${tail}` };
  return { pts: 0, text: `Courier: ${tail}` };
}

/** Replace any earlier courier part of a risk with this check's part. */
export function applyCourierRisk(risk, cc) {
  const base = risk || {};
  const prevPts = num(base.courierPts);
  const { pts, text } = courierRiskPoints(cc);
  const score = Math.max(0, Math.min(100, num(base.score) - prevPts + pts));
  const reasons = (base.reasons || []).filter((r) => !String(r).startsWith('Courier:'));
  if (text) reasons.unshift(text);
  return { score, level: score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low', reasons, courierPts: pts };
}

/**
 * Run the check for an order and save it. A failed check is saved too (so the
 * admin sees why), but never overwrites an earlier successful result.
 */
export async function checkOrder(orderOrId, accountId, opts = {}) {
  const order = orderOrId?.customer
    ? orderOrId
    : await Order.findOne({ _id: orderOrId, accountId }).select('customer.phone risk courierCheck').lean();
  if (!order) return null;
  const cfg = opts.cfg || (await getCourierConfig(accountId)).fraudCheck;
  const cc = await checkPhone(order.customer?.phone, cfg, opts);
  const $set = {};
  if (cc.ok) {
    $set.courierCheck = cc;
    if (order.risk?.level) $set.risk = applyCourierRisk(order.risk, cc);
  } else if (!order.courierCheck?.ok) {
    $set.courierCheck = cc;
  } else {
    $set['courierCheck.lastError'] = cc.error;
  }
  const saved = await Order.findOneAndUpdate({ _id: order._id, accountId }, { $set }, { new: true }).lean();
  return { check: cc, order: saved };
}

/** After a new order is saved: check it if the merchant turned on auto-check. Never throws. */
export async function autoCheckNewOrder(order) {
  try {
    if (!order?.customer?.phone) return;
    const cfg = (await getCourierConfig(order.accountId)).fraudCheck;
    if (!cfg.externalEnabled || !cfg.autoCheck || !cfg.apiKey) return;
    await checkOrder(order, order.accountId, { cfg });
  } catch {
    /* never affects the order */
  }
}

export default { checkPhone, getBalance, checkOrder, autoCheckNewOrder, courierRiskPoints, applyCourierRisk, normalizeRatio };
