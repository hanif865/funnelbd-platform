// Read-only ads/ROAS report: joins (stubbed) Meta spend to seeded order revenue,
// the AI analyst gating, and the controller's not-connected guard. No network:
// global.fetch is stubbed so the Graph call returns a fixed campaigns payload.
import { callController as call, makeT, mongoose } from './_harness.mjs';
import { Account, Order } from '../server/models/index.js';
import { saveMetaConfig } from '../server/services/meta.service.js';
import { buildAdsReport, REPORT_RANGES } from '../server/services/adsReport.service.js';
import { generateAdsReportInsight, AINotConfiguredError } from '../server/services/ai.service.js';
import { getAdsReport } from '../server/controllers/meta.controller.js';
import { invalidateSettingsCache } from '../server/services/settings.service.js';

// One tagged campaign (id 111), spend 1000.
const CAMPAIGNS_PAYLOAD = {
  data: [
    {
      id: '111', name: 'Belt — Sales', status: 'ACTIVE', effective_status: 'ACTIVE',
      objective: 'OUTCOME_SALES', daily_budget: '50000',
      insights: { data: [{ spend: '1000', impressions: '10000', clicks: '50', cpc: '20', ctr: '0.5' }] },
    },
  ],
};

async function makeOrder({ n, account, total, status, campaignId }) {
  return Order.create({
    orderNumber: n,
    accountId: account,
    customer: { name: 'T', phone: '8801700000000', address: 'Dhaka' },
    offerId: new mongoose.Types.ObjectId(),
    unitPrice: total, quantity: 1,
    deliveryCharge: 0, subtotal: total, total,
    status,
    tracking: campaignId ? { campaignId } : {},
  });
}

export default {
  name: 'Ads report: ROAS join + AI gating + guard',
  seed: false,
  async fn() {
    const t = makeT('ads-report');
    const { ok } = t;
    invalidateSettingsCache();

    ok(REPORT_RANGES.includes('last_7d') && REPORT_RANGES.includes('this_month'), 'ranges exposed');

    const A = await Account.create({ name: 'Acme', slug: 'acme-report' });

    // Disconnected → MetaError (surfaced as 400 by the controller).
    let threw = false;
    try { await buildAdsReport(A._id, { range: 'last_7d' }); } catch (e) { threw = /not connected/i.test(e.message); }
    ok(threw, 'buildAdsReport throws before any network when Meta is disconnected');

    const disc = await call(getAdsReport, { accountId: String(A._id), query: { range: 'last_7d' } });
    ok(disc.status === 400, 'getAdsReport returns 400 when not connected');

    // Connect + seed orders.
    await saveMetaConfig(A._id, { accessToken: 'EAAtoken-A-1', adAccountId: '999' });
    await makeOrder({ n: 1001, account: A._id, total: 600, status: 'delivered', campaignId: '111' });
    await makeOrder({ n: 1002, account: A._id, total: 400, status: 'new', campaignId: '111' });
    await makeOrder({ n: 1003, account: A._id, total: 500, status: 'cancelled', campaignId: '111' }); // excluded from revenue
    await makeOrder({ n: 1004, account: A._id, total: 300, status: 'new' }); // untagged

    // Stub the Graph fetch for the join.
    const realFetch = global.fetch;
    global.fetch = async () => ({ ok: true, json: async () => CAMPAIGNS_PAYLOAD });
    let report;
    try {
      report = await buildAdsReport(A._id, { range: 'last_7d' });
    } finally {
      global.fetch = realFetch;
    }

    const row = report.rows.find((r) => r.id === '111');
    ok(!!row, 'campaign row present');
    ok(row.spend === 1000, 'spend from insights');
    ok(row.revenue === 1000, 'row revenue = 600 + 400 (cancelled excluded)');
    ok(row.deliveredRevenue === 600, 'row delivered revenue = 600');
    ok(row.roas === 1 && row.deliveredRoas === 0.6, 'row ROAS placed 1.0 / delivered 0.6');

    const T = report.totals;
    ok(T.spend === 1000, 'total spend');
    ok(T.attributedRevenue === 1000 && T.attributedRoas === 1, 'attributed revenue + ROAS');
    ok(T.attributedDeliveredRoas === 0.6, 'attributed delivered ROAS');
    ok(T.allRevenue === 1300 && T.blendedRoas === 1.3, 'blended ROAS counts the untagged order');
    ok(T.unattributedOrders === 1, 'one untagged order');
    ok(/read-only/i.test(report.note), 'note states read-only');

    // AI analyst: gated by key, and refuses an empty report.
    const savedEnv = { p: process.env.AI_PROVIDER, a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENAI_API_KEY };
    try {
      process.env.AI_PROVIDER = 'anthropic';
      process.env.ANTHROPIC_API_KEY = '';
      let e1 = null;
      try { await generateAdsReportInsight({ report }); } catch (e) { e1 = e; }
      ok(e1 instanceof AINotConfiguredError, 'AI insight gated when no key');

      process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
      let e2 = null;
      try { await generateAdsReportInsight({ report: null }); } catch (e) { e2 = e; }
      ok(e2 && !(e2 instanceof AINotConfiguredError) && /report/i.test(e2.message), 'AI insight refuses a missing report');
    } finally {
      process.env.AI_PROVIDER = savedEnv.p ?? '';
      process.env.ANTHROPIC_API_KEY = savedEnv.a ?? '';
      process.env.OPENAI_API_KEY = savedEnv.o ?? '';
    }

    return t.result();
  },
};
