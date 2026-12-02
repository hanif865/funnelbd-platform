import { Order } from '../models/index.js';
import { dhakaStartOf, dhakaYmd, DHAKA_OFFSET_MS } from '../utils/time.js';
import { campaignInsights, getMetaConfig, bdtRateFor, MetaError } from './meta.service.js';

/**
 * Read-only ad performance + ROAS report. It joins Meta campaign spend (from the
 * Marketing API) to FunnelBD's own order revenue, matched per campaign via each
 * order's `tracking.campaignId`. Nothing here spends money or changes an ad — it
 * only reads and computes, so the AI layer on top stays safe.
 *
 * ROAS = order revenue ÷ ad spend. We report two flavours of revenue:
 *  - revenue: all orders except cancelled/returned (an order placed = money due)
 *  - delivered: only delivered orders (realised COD cash)
 * and two attributions:
 *  - attributed: orders that carried a campaign id (precise, per-campaign)
 *  - blended: ALL order revenue in the window ÷ total spend (catches orders that
 *    lost their campaign id, e.g. CRM imports — a floor on true ROAS)
 *
 * Caveat baked into `note`: spend uses the ad account's timezone while orders use
 * Bangladesh time, and spend is in the ad account's currency (assumed BDT), so
 * day edges and currency can skew the numbers slightly.
 */

export const REPORT_RANGES = ['today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'this_month'];

const RANGE_LABELS = {
  today: 'Today',
  yesterday: 'Yesterday',
  last_7d: 'Last 7 days',
  last_14d: 'Last 14 days',
  last_30d: 'Last 30 days',
  this_month: 'This month',
};

/** The order-side (Dhaka-time) window matching a Meta date preset. */
function orderWindow(range) {
  if (range === 'today') return { from: dhakaStartOf(0), to: null };
  if (range === 'yesterday') return { from: dhakaStartOf(1), to: dhakaStartOf(0) };
  if (range === 'this_month') {
    const firstYmd = dhakaYmd().slice(0, 8) + '01'; // YYYY-MM-01
    const from = new Date(new Date(firstYmd + 'T00:00:00Z').getTime() - DHAKA_OFFSET_MS);
    return { from, to: null };
  }
  const days = range === 'last_14d' ? 14 : range === 'last_30d' ? 30 : 7;
  return { from: dhakaStartOf(days - 1), to: null }; // last N Dhaka days incl. today
}

const roas = (rev, spend) => (spend > 0 ? +(rev / spend).toFixed(2) : null);

/**
 * @param {mongoose.Types.ObjectId|null} accountId  tenant scope (already an ObjectId)
 * @param {{ range?: string, productId?: mongoose.Types.ObjectId|null }} opts
 * @returns {Promise<object>} the full report (safe to serialise / show / hand to AI)
 */
export async function buildAdsReport(accountId, { range = 'last_7d', productId = null } = {}) {
  if (!REPORT_RANGES.includes(range)) range = 'last_7d';

  // Throws MetaError('Meta is not connected.') when no token — surfaced as 400.
  const rawCampaigns = await campaignInsights(accountId, range);
  // Spend comes in the ad account's currency (often USD in Bangladesh); revenue is
  // taka. Convert with the admin-set rate so ROAS isn't off by ~120×.
  const currency = rawCampaigns.find((c) => c.currency)?.currency || 'BDT';
  const rate = bdtRateFor(currency, await getMetaConfig(accountId));
  const needsRate = !rate;
  const campaigns = rawCampaigns.map((c) => ({ ...c, spendNative: c.spend, spend: needsRate ? 0 : +(c.spend * rate).toFixed(2) }));

  const { from, to } = orderWindow(range);
  const match = { createdAt: { $gte: from, ...(to ? { $lt: to } : {}) } };
  if (accountId) match.accountId = accountId;
  if (productId) match.productId = productId;

  const NET = { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 0, '$total'] };
  const DELIVERED = { $cond: [{ $eq: ['$status', 'delivered'] }, '$total', 0] };

  // Revenue grouped by the campaign id each order carried.
  const byCampaign = await Order.aggregate([
    { $match: match },
    {
      $group: {
        _id: { $ifNull: ['$tracking.campaignId', ''] },
        orders: { $sum: 1 },
        revenue: { $sum: NET },
        delivered: { $sum: DELIVERED },
        deliveredOrders: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
      },
    },
  ]);
  const byId = new Map(byCampaign.map((r) => [String(r._id || ''), r]));

  // All orders in the window (for blended ROAS + totals).
  const [all] = await Order.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        revenue: { $sum: NET },
        delivered: { $sum: DELIVERED },
      },
    },
  ]);
  const allOrders = all?.orders || 0;
  const allRevenue = all?.revenue || 0;
  const allDelivered = all?.delivered || 0;

  const rows = campaigns.map((c) => {
    const o = byId.get(String(c.id)) || { orders: 0, revenue: 0, delivered: 0, deliveredOrders: 0 };
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      objective: c.objective,
      spend: c.spend,
      spendNative: c.spendNative,
      impressions: c.impressions,
      clicks: c.clicks,
      ctr: c.ctr,
      orders: o.orders,
      revenue: o.revenue,
      deliveredRevenue: o.delivered,
      deliveredOrders: o.deliveredOrders,
      roas: needsRate ? null : roas(o.revenue, c.spend),
      deliveredRoas: needsRate ? null : roas(o.delivered, c.spend),
      cpa: !needsRate && o.orders > 0 && c.spend > 0 ? Math.round(c.spend / o.orders) : null,
    };
  });

  // Attributed totals = sum over orders whose campaign id matches a live campaign.
  const knownIds = new Set(campaigns.map((c) => String(c.id)));
  let attrOrders = 0, attrRevenue = 0, attrDelivered = 0;
  for (const r of byCampaign) {
    if (knownIds.has(String(r._id || ''))) {
      attrOrders += r.orders;
      attrRevenue += r.revenue;
      attrDelivered += r.delivered;
    }
  }
  const totalSpend = +campaigns.reduce((s, c) => s + (Number(c.spend) || 0), 0).toFixed(2);
  const totalSpendNative = +campaigns.reduce((s, c) => s + (Number(c.spendNative) || 0), 0).toFixed(2);

  return {
    range,
    rangeLabel: RANGE_LABELS[range] || range,
    window: { from, to: to || new Date() },
    rows,
    totals: {
      spend: totalSpend,
      spendNative: totalSpendNative,
      campaigns: campaigns.length,
      activeCampaigns: campaigns.filter((c) => c.status === 'ACTIVE').length,
      attributedOrders: attrOrders,
      attributedRevenue: attrRevenue,
      attributedDelivered: attrDelivered,
      attributedRoas: roas(attrRevenue, totalSpend),
      attributedDeliveredRoas: roas(attrDelivered, totalSpend),
      allOrders,
      allRevenue,
      allDelivered,
      blendedRoas: roas(allRevenue, totalSpend),
      blendedDeliveredRoas: roas(allDelivered, totalSpend),
      avgCpa: attrOrders > 0 && totalSpend > 0 ? Math.round(totalSpend / attrOrders) : null,
      unattributedOrders: Math.max(0, allOrders - attrOrders),
    },
    currency, // ad account currency; `spend` fields are converted to BDT (spendNative = as billed)
    bdtRate: rate,
    needsRate,
    note:
      'Per-campaign revenue is matched via each order\'s tracking.campaignId. "Attributed" counts only orders that carried a campaign id; "blended" divides ALL order revenue in the window by total spend. Spend uses the ad account timezone while orders use Bangladesh time, so day edges can differ slightly. Read-only — no ad was changed.',
    generatedAt: new Date(),
  };
}

export default { buildAdsReport, REPORT_RANGES };
