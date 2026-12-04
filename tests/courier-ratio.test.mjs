// SafeCommerce Courier ratio API: response parsing, error handling, risk
// points, and saving the result on an order (stubbed fetch, no network).
import { makeT, mongoose } from './_harness.mjs';
import { Order } from '../server/models/index.js';
import {
  checkPhone, getBalance, checkOrder, courierRiskPoints, applyCourierRisk, normalizeRatio, balanceUrl, COURIER_RATIO_URL,
} from '../server/services/courierRatio.service.js';

const { ObjectId } = mongoose.Types;

const OK_BODY = {
  success: true, cached: false, phone: '01989309121',
  summary: { totalOrders: 20, deliveredOrders: 17, cancelledOrders: 3, successRatio: 85, riskLevel: 'SAFE', riskBadge: '🟢 নিরাপদ', recommendation: 'পাঠানো যায়।', isSafe: true },
  couriers: {
    steadfast: { courier: 'steadfast', success: true, successRatio: 90, totalOrders: 10, deliveredOrders: 9, cancelledOrders: 1 },
    pathao: { courier: 'pathao', success: true, successRatio: 80, totalOrders: 10, deliveredOrders: 8, cancelledOrders: 2 },
    redx: { courier: 'redx', success: false },
  },
  quota: { remaining: 41, limit: 50 },
};

function stub(status, body, seen = {}) {
  return async (url, init) => {
    seen.url = url; seen.headers = init?.headers;
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
}

export default {
  name: 'Courier ratio check',
  seed: false,
  async fn() {
    const t = makeT('courier-ratio');
    const { ok } = t;
    const cfg = { apiKey: 'crc_test_x', apiUrl: '' };

    // ── Request + parsing ───────────────────────────────────────────────────
    const seen = {};
    const r = await checkPhone('+8801989309121', cfg, { fetchImpl: stub(200, OK_BODY, seen) });
    ok(seen.url === COURIER_RATIO_URL + '?phone=01989309121', 'calls the default URL with the local 01… number');
    ok(seen.headers['x-api-key'] === 'crc_test_x', 'sends the key in x-api-key');
    ok(r.ok && r.total === 20 && r.delivered === 17 && r.cancelled === 3 && r.ratio === 85 && r.level === 'safe', 'summary parsed');
    ok(r.couriers.length === 2 && r.couriers[0].name === 'steadfast' && r.remaining === 41, 'failed couriers dropped; credits left kept');
    ok(balanceUrl({ apiUrl: 'https://x.test/api/v1/check' }) === 'https://x.test/api/v1/balance', 'balance URL derived from check URL');

    // ── Errors ──────────────────────────────────────────────────────────────
    ok((await checkPhone('01989309121', { apiKey: '' })).code === 'MISSING_API_KEY', 'no key → not called');
    ok((await checkPhone('12345', cfg, { fetchImpl: stub(200, OK_BODY) })).code === 'INVALID_PHONE', 'bad number → not called');
    const q = await checkPhone('01989309121', cfg, { fetchImpl: stub(429, { success: false, code: 'QUOTA_EXCEEDED', error: 'Monthly limit reached', balance: { remaining: 0 } }) });
    ok(!q.ok && q.code === 'QUOTA_EXCEEDED' && q.error === 'Monthly limit reached' && q.remaining === 0, 'quota denial passed through');
    ok((await checkPhone('01989309121', cfg, { fetchImpl: stub(502, { success: false, code: 'UPSTREAM_ERROR', error: 'x' }) })).error.includes('no credit used'), 'upstream error explained');
    ok((await checkPhone('01989309121', cfg, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).code === 'NETWORK', 'network failure handled');
    const bal = await getBalance(cfg, { fetchImpl: stub(200, { success: true, data: { limit: 50, used: 9, remaining: 41, limitPeriod: 'monthly', status: 'active' } }) });
    ok(bal.ok && bal.remaining === 41 && bal.limit === 50, 'balance parsed');

    // ── Risk points ─────────────────────────────────────────────────────────
    const mk = (delivered, cancelled) => normalizeRatio({ summary: { totalOrders: delivered + cancelled, deliveredOrders: delivered, cancelledOrders: cancelled, successRatio: delivered + cancelled ? Math.round((delivered / (delivered + cancelled)) * 100) : 0 } });
    ok(courierRiskPoints(mk(2, 8)).pts === 40, '20% delivered → +40');
    ok(courierRiskPoints(mk(6, 4)).pts === 20, '60% delivered → +20');
    ok(courierRiskPoints(mk(19, 1)).pts === -30, '95% of 20 → −30');
    ok(courierRiskPoints(mk(0, 0)).pts === 0 && /new customer/.test(courierRiskPoints(mk(0, 0)).text), 'no record → 0, noted');
    const r1 = applyCourierRisk({ score: 30, level: 'medium', reasons: ['Address too short'] }, mk(2, 8));
    ok(r1.score === 70 && r1.level === 'high' && r1.reasons[0].startsWith('Courier: only 20%'), 'bad courier ratio pushes a medium order to high');
    const r2 = applyCourierRisk(r1, mk(19, 1));
    ok(r2.score === 0 && r2.reasons.length === 2 && r2.reasons.filter((x) => x.startsWith('Courier:')).length === 1, 're-check replaces the earlier courier part (no double count)');

    // ── Saved on the order ──────────────────────────────────────────────────
    const acc = new ObjectId();
    const o = await Order.create({
      orderNumber: 1, accountId: acc, productId: new ObjectId(), offerId: new ObjectId(), deliveryZoneId: new ObjectId(),
      customer: { name: 'Rahim', phone: '01989309121', address: 'বাগেরহাট সদর' }, quantity: 1, unitPrice: 100, subtotal: 100, total: 100, deliveryCharge: 0,
      risk: { score: 10, level: 'low', reasons: ['Ordered from a computer, not a phone'] },
    });
    const bad = { ...OK_BODY, summary: { ...OK_BODY.summary, deliveredOrders: 2, cancelledOrders: 8, totalOrders: 10, successRatio: 20, riskLevel: 'HIGH_RISK' } };
    const res = await checkOrder(o._id, acc, { cfg, fetchImpl: stub(200, bad) });
    ok(res.order.courierCheck.ratio === 20 && res.order.courierCheck.level === 'high', 'result saved on the order');
    ok(res.order.risk.score === 50 && res.order.risk.level === 'medium' && res.order.risk.courierPts === 40, 'order risk updated with courier points');
    const res2 = await checkOrder(o._id, acc, { cfg, fetchImpl: stub(502, { success: false, code: 'UPSTREAM_ERROR' }) });
    ok(res2.order.courierCheck.ok && res2.order.courierCheck.ratio === 20 && /no credit/.test(res2.order.courierCheck.lastError), 'failed re-check keeps the earlier result');
    ok((await checkOrder(o._id, new ObjectId(), { cfg, fetchImpl: stub(200, OK_BODY) })) === null, "another shop can't check this order");

    return t.result();
  },
};
