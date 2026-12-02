// Meta campaigns: currency-aware spend, budgets on ad sets, 7-day range incl.
// today, and ROAS converted to taka. Graph is stubbed (no network).
import { makeT, mongoose } from './_harness.mjs';
import { saveMetaConfig, listCampaigns, __clearAdAccountInfoCache } from '../server/services/meta.service.js';
import { buildAdsReport } from '../server/services/adsReport.service.js';
import { invalidateSettingsCache } from '../server/services/settings.service.js';
import { Order } from '../server/models/index.js';

const { ObjectId } = mongoose.Types;

export default {
  name: 'Meta currency + budgets',
  seed: false,
  async fn() {
    const t = makeT('meta-currency');
    const { ok } = t;
    const accountId = new ObjectId();
    await saveMetaConfig(accountId, { accessToken: 'EAAtest', adAccountId: '777' });
    invalidateSettingsCache(); __clearAdAccountInfoCache();

    const urls = [];
    const real = global.fetch;
    global.fetch = async (url) => {
      urls.push(String(url));
      const path = String(url).split('?')[0].replace(/^.*graph\.facebook\.com\/v[\d.]+\//, '');
      if (path === 'act_777') return { ok: true, json: async () => ({ currency: 'USD', timezone_name: 'Asia/Dhaka' }) };
      return { ok: true, json: async () => ({ data: [{
        id: '555', name: 'Sales', status: 'ACTIVE', objective: 'OUTCOME_SALES',
        adsets: { data: [{ daily_budget: '500', effective_status: 'ACTIVE' }, { daily_budget: '300', effective_status: 'ACTIVE' }, { daily_budget: '900', effective_status: 'PAUSED' }] },
        insights: { data: [{ spend: '10.28', impressions: '1200', clicks: '40', actions: [{ action_type: 'link_click', value: '40' }, { action_type: 'purchase', value: '2' }, { action_type: 'omni_purchase', value: '2' }, { action_type: 'offsite_conversion.fb_pixel_purchase', value: '2' }] }] },
      }] }) };
    };
    try {
      const list = await listCampaigns(accountId);
      const c = list[0];
      ok(c.currency === 'USD' && c.spend === 10.28, 'spend kept in the account currency (USD)');
      ok(c.purchases === 2 && c.costPerPurchase === 5.14, 'purchases counted once (2) + cost per purchase $5.14');
      ok(c.dailyBudget === 8 && c.budgetLevel === 'adset', 'budget summed from the live ad sets ($5 + $3)');
      const fields = decodeURIComponent(urls.find((u) => u.includes('/campaigns')) || '');
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
      ok(fields.includes('time_range(') && fields.includes(`"until":"${today}"`), 'last 7 days includes today');

      // Report without a rate: no fake ROAS.
      await Order.create({ orderNumber: 99001, accountId, productId: new ObjectId(), customer: { name: 'ক', phone: '01712345678', address: 'ঢাকা' }, offerId: new ObjectId(), offerTitle: '1', unitPrice: 1200, quantity: 1, deliveryCharge: 0, subtotal: 1200, total: 1200, status: 'new', tracking: { campaignId: '555' } });
      const r1 = await buildAdsReport(accountId, { range: 'last_7d' });
      ok(r1.needsRate && r1.currency === 'USD' && r1.rows[0].roas === null && r1.totals.spendNative === 10.28, 'USD without a rate → ROAS hidden, spend shown as billed');

      await saveMetaConfig(accountId, { bdtRate: '125' });
      invalidateSettingsCache();
      const r2 = await buildAdsReport(accountId, { range: 'last_7d' });
      ok(!r2.needsRate && r2.rows[0].spend === 1285 && r2.rows[0].roas === 0.93, '$10.28 × ৳125 = ৳1285 → ROAS 1200/1285');
    } finally {
      global.fetch = real;
      __clearAdAccountInfoCache();
    }
    return t.result();
  },
};
