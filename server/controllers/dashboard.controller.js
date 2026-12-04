import mongoose from 'mongoose';
import { Order, IncompleteOrder, DailyStat } from '../models/index.js';
import { dhakaStartOf as startOf, dhakaYmd, DHAKA_TZ, DHAKA_OFFSET_MS } from '../utils/time.js';
import { aggregateAreas } from '../services/risk.service.js';

/** Orders + revenue in [from, to). Revenue excludes cancelled/returned. */
async function rangeStats(from, to, base = {}) {
  const match = { ...base, createdAt: { $gte: from, ...(to ? { $lt: to } : {}) } };
  const [agg] = await Order.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        revenue: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 0, '$total'] } },
      },
    },
  ]);
  return { orders: agg?.orders || 0, revenue: agg?.revenue || 0 };
}

/** Sum a Map-or-object field across DailyStat docs into a plain object. */
function sumMaps(docs, field) {
  const out = {};
  for (const d of docs) {
    const m = d[field];
    const obj = m instanceof Map ? Object.fromEntries(m) : (m || {});
    for (const [k, v] of Object.entries(obj)) out[k] = (out[k] || 0) + (Number(v) || 0);
  }
  return out;
}

/** GET /api/admin/dashboard → all the numbers the dashboard shows.
 *  ?funnel=<id> scopes everything to one funnel; omitted = all funnels. */
export async function getDashboard(req, res, next) {
  try {
    const now = new Date();
    const todayStart = startOf(0);
    const yesterdayStart = startOf(1);
    const weekStart = startOf(6);
    const monthStart = startOf(29);

    // Tenant scope + optional funnel scope. Empty funnel = all this account's.
    // Cast to ObjectId: aggregate $match does NOT auto-cast like find() does.
    const accountId = req.accountId && mongoose.isValidObjectId(req.accountId)
      ? new mongoose.Types.ObjectId(req.accountId)
      : null;
    const funnel = req.query.funnel;
    const pid = funnel && mongoose.isValidObjectId(funnel) ? new mongoose.Types.ObjectId(funnel) : null;
    const orderMatch = pid ? { accountId, productId: pid } : { accountId };
    const statMatch = pid ? { accountId, productId: pid } : { accountId };

    const [today, yesterday, week, month] = await Promise.all([
      rangeStats(todayStart, null, orderMatch),
      rangeStats(yesterdayStart, todayStart, orderMatch),
      rangeStats(weekStart, null, orderMatch),
      rangeStats(monthStart, null, orderMatch),
    ]);

    const aov = month.orders ? Math.round(month.revenue / month.orders) : 0;

    // Conversion: month orders ÷ month unique visitors (summed across the scope).
    const monthDate = dhakaYmd(monthStart);
    const visitAgg = await DailyStat.aggregate([
      { $match: { ...statMatch, date: { $gte: monthDate } } },
      { $group: { _id: null, visitors: { $sum: '$visitors' }, visits: { $sum: '$visits' } } },
    ]);
    const visitors = visitAgg[0]?.visitors || 0;
    const conversionRate = visitors ? +((month.orders / visitors) * 100).toFixed(1) : null;

    // Today at a glance: unique visitors, visits and interaction clicks
    // (call / whatsapp / order-button), summed across the scope's docs for today.
    const todayKey = dhakaYmd();
    const todayStats = await DailyStat.find({ ...statMatch, date: todayKey }).lean();
    const todayVisits = todayStats.reduce((s, d) => s + (d.visits || 0), 0);
    const todayVisitors = todayStats.reduce((s, d) => s + (d.visitors || 0), 0);
    const todayEvents = sumMaps(todayStats, 'events');
    const todayDetail = {
      visitors: todayVisitors,
      visits: todayVisits,
      orders: today.orders,
      revenue: today.revenue,
      calls: todayEvents.call || 0,
      whatsapp: todayEvents.whatsapp || 0,
      orderClicks: todayEvents.order_click || 0,
    };

    // Incomplete + recovery (scoped).
    const [incompleteActive, incompleteConverted, incompleteTotal] = await Promise.all([
      IncompleteOrder.countDocuments({ ...orderMatch, status: { $in: ['new', 'called'] } }),
      IncompleteOrder.countDocuments({ ...orderMatch, status: 'converted' }),
      IncompleteOrder.countDocuments({ ...orderMatch }),
    ]);
    const recoveryRate = incompleteTotal ? +((incompleteConverted / incompleteTotal) * 100).toFixed(1) : null;

    // Source breakdown (month).
    const sources = await Order.aggregate([
      { $match: { ...orderMatch, createdAt: { $gte: monthStart } } },
      { $group: { _id: '$source', count: { $sum: 1 }, revenue: { $sum: '$total' } } },
      { $sort: { count: -1 } },
    ]);

    // Status pipeline counts (all-time, scoped).
    const statusAgg = await Order.aggregate([
      { $match: orderMatch },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    // 30-day daily series (orders + revenue).
    const daily = await Order.aggregate([
      { $match: { ...orderMatch, createdAt: { $gte: monthStart } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: DHAKA_TZ } },
          orders: { $sum: 1 },
          revenue: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 0, '$total'] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    // Fill missing days with zeros.
    const series = [];
    for (let i = 29; i >= 0; i--) {
      const key = dhakaYmd(startOf(i));
      const found = daily.find((d) => d._id === key);
      series.push({ date: key, orders: found?.orders || 0, revenue: found?.revenue || 0 });
    }

    const recent = await Order.find(orderMatch).sort({ createdAt: -1 }).limit(10)
      .select('orderNumber customer.name customer.phone total status source createdAt').lean();

    // Section dwell time & exit drop-off analytics (30-day aggregate, scoped).
    const SECTION_LABELS = {
      checkout: 'Checkout form & packages',
      hero_showcase: 'Product gallery & showcase',
      benefits: 'Benefits & features',
      reviews: 'Customer reviews',
      size_chart: 'Size chart guide',
      usage: 'Usage instructions',
      product_video: 'Video demo',
      top_banner: 'Top banner',
      info_bar: 'Info bar',
      footer: 'Footer & helpline',
    };

    const sectionStats = await DailyStat.find({ ...statMatch, date: { $gte: monthDate } }).lean();
    const sectionDwellAgg = sumMaps(sectionStats, 'sectionDwell');
    const sectionExitsAgg = sumMaps(sectionStats, 'sectionExits');
    const sectionViewsAgg = sumMaps(sectionStats, 'sectionViews');

    const allKeys = new Set([...Object.keys(SECTION_LABELS), ...Object.keys(sectionDwellAgg), ...Object.keys(sectionExitsAgg)]);
    const sectionAnalytics = Array.from(allKeys).map((key) => ({
      key,
      label: SECTION_LABELS[key] || key,
      dwellSeconds: sectionDwellAgg[key] || 0,
      exits: sectionExitsAgg[key] || 0,
      views: sectionViewsAgg[key] || 0,
    })).sort((a, b) => b.dwellSeconds - a.dwellSeconds);

    const report = await rangeReport(parseRange(req.query), orderMatch, statMatch, SECTION_LABELS);

    res.json({
      report,
      cards: { today, yesterday, week, month, aov, conversionRate, visitors },
      todayDetail,
      incomplete: { active: incompleteActive, converted: incompleteConverted, recoveryRate },
      sources,
      statusCounts: Object.fromEntries(statusAgg.map((s) => [s._id, s.count])),
      series,
      recent,
      sectionAnalytics,
      generatedAt: now,
    });
  } catch (err) {
    next(err);
  }
}

export default { getDashboard };

// ── Selectable date range report ───────────────────────────────────────
const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_PRESETS = { today: [0, 0], yesterday: [1, 1], '7d': [6, 0], '30d': [29, 0], '90d': [89, 0] };
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Dhaka midnight (UTC instant) of a YYYY-MM-DD date. */
function ymdStart(ymd) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) - DHAKA_OFFSET_MS);
}

/**
 * ?range=today|yesterday|7d|30d|90d|custom (&from=&to= YYYY-MM-DD, inclusive,
 * Dhaka days) → { key, from, to } with `to` exclusive. Custom spans are capped
 * at 366 days.
 */
export function parseRange(q = {}) {
  let key = String(q.range || 'today');
  if (key === 'custom' && YMD_RE.test(q.from || '') && YMD_RE.test(q.to || '')) {
    let a = ymdStart(q.from);
    let b = ymdStart(q.to);
    if (b < a) [a, b] = [b, a];
    let from = a;
    const to = new Date(b.getTime() + DAY_MS);
    if (to - from > 366 * DAY_MS) from = new Date(to.getTime() - 366 * DAY_MS);
    return { key, from, to };
  }
  if (!RANGE_PRESETS[key]) key = 'today';
  const [back, end] = RANGE_PRESETS[key];
  return { key, from: startOf(back), to: new Date(startOf(end).getTime() + DAY_MS) };
}

const pct = (a, b) => (b ? +((a / b) * 100).toFixed(1) : null);
const change = (cur, prev) => (prev ? +(((cur - prev) / prev) * 100).toFixed(1) : cur ? null : 0);

async function visitStats(statMatch, from, to) {
  const docs = await DailyStat.find({ ...statMatch, date: { $gte: dhakaYmd(from), $lt: dhakaYmd(to) } }).lean();
  const events = sumMaps(docs, 'events');
  return {
    docs,
    visitors: docs.reduce((s, d) => s + (d.visitors || 0), 0),
    visits: docs.reduce((s, d) => s + (d.visits || 0), 0),
    calls: events.call || 0,
    whatsapp: events.whatsapp || 0,
    orderClicks: events.order_click || 0,
  };
}

const NOT_LOST = { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 0, '$total'] };

async function rangeReport({ key, from, to }, orderMatch, statMatch, sectionLabels) {
  const span = to - from;
  const prevFrom = new Date(from.getTime() - span);
  const inRange = { ...orderMatch, createdAt: { $gte: from, $lt: to } };
  const sum = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
  const hourly = span <= 2 * DAY_MS;

  const [cur, prev, visits, prevVisits, statusAgg, callAgg, sources, offers, seriesAgg, incTotal, incConverted, recent, areas, riskAgg] = await Promise.all([
    rangeStats(from, to, orderMatch),
    rangeStats(prevFrom, from, orderMatch),
    visitStats(statMatch, from, to),
    visitStats(statMatch, prevFrom, from),
    Order.aggregate([{ $match: inRange }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Order.aggregate([
      { $match: { ...inRange, 'orderCall.shownAt': { $ne: null } } },
      { $group: { _id: null, shown: { $sum: 1 }, accepted: sum({ $gt: ['$orderCall.acceptedAt', null] }), confirmed: sum({ $eq: ['$orderCall.response', 'confirmed'] }), cancelled: sum({ $eq: ['$orderCall.response', 'cancelled'] }) } },
    ]),
    Order.aggregate([
      { $match: inRange },
      { $group: { _id: '$source', count: { $sum: 1 }, revenue: { $sum: NOT_LOST } } },
      { $sort: { count: -1 } },
    ]),
    Order.aggregate([
      { $match: inRange },
      { $group: { _id: '$offerTitle', orders: { $sum: 1 }, qty: { $sum: '$quantity' }, revenue: { $sum: NOT_LOST } } },
      { $sort: { orders: -1 } },
      { $limit: 6 },
    ]),
    Order.aggregate([
      { $match: inRange },
      {
        $group: {
          _id: { $dateToString: { format: hourly ? '%Y-%m-%d %H' : '%Y-%m-%d', date: '$createdAt', timezone: DHAKA_TZ } },
          orders: { $sum: 1 },
          revenue: { $sum: NOT_LOST },
        },
      },
    ]),
    IncompleteOrder.countDocuments({ ...orderMatch, createdAt: { $gte: from, $lt: to } }),
    IncompleteOrder.countDocuments({ ...orderMatch, createdAt: { $gte: from, $lt: to }, status: 'converted' }),
    Order.find(inRange).sort({ createdAt: -1 }).limit(8).select('orderNumber customer.name customer.phone total status source createdAt orderCall.response risk').lean(),
    aggregateAreas(inRange, 12),
    Order.aggregate([{ $match: inRange }, { $group: { _id: '$risk.level', count: { $sum: 1 } } }]),
  ]);

  // Chart buckets: hours for a 1-2 day range, days otherwise (with visitors per day).
  const byKey = Object.fromEntries(seriesAgg.map((x) => [x._id, x]));
  const visitorsByDay = {};
  for (const d of visits.docs) visitorsByDay[d.date] = (visitorsByDay[d.date] || 0) + (d.visitors || 0);
  const series = [];
  const step = hourly ? 3600 * 1000 : DAY_MS;
  for (let t = from.getTime(); t < to.getTime() && series.length < 400; t += step) {
    const local = new Date(t + DHAKA_OFFSET_MS).toISOString();
    const k = hourly ? `${local.slice(0, 10)} ${local.slice(11, 13)}` : local.slice(0, 10);
    series.push({ key: k, orders: byKey[k]?.orders || 0, revenue: byKey[k]?.revenue || 0, ...(hourly ? {} : { visitors: visitorsByDay[k] || 0 }) });
  }

  const status = Object.fromEntries(statusAgg.map((s) => [s._id, s.count]));
  const confirmedish = (status.confirmed || 0) + (status.shipped || 0) + (status.delivered || 0);
  const settled = (status.delivered || 0) + (status.returned || 0);
  const c = callAgg[0] || {};

  // Section analytics for the same range.
  const dwell = sumMaps(visits.docs, 'sectionDwell');
  const exits = sumMaps(visits.docs, 'sectionExits');
  const views = sumMaps(visits.docs, 'sectionViews');
  const keys = new Set([...Object.keys(sectionLabels), ...Object.keys(dwell), ...Object.keys(exits)]);
  const sections = [...keys]
    .map((k) => ({ key: k, label: sectionLabels[k] || k, dwellSeconds: dwell[k] || 0, exits: exits[k] || 0, views: views[k] || 0 }))
    .sort((a, b) => b.dwellSeconds - a.dwellSeconds);

  const conv = pct(cur.orders, visits.visitors);
  const prevConv = pct(prev.orders, prevVisits.visitors);
  return {
    key,
    areas,
    risk: Object.fromEntries(riskAgg.map((x) => [x._id || 'unscored', x.count])),
    from: dhakaYmd(from),
    to: dhakaYmd(new Date(to.getTime() - 1)),
    granularity: hourly ? 'hour' : 'day',
    kpis: {
      revenue: cur.revenue,
      orders: cur.orders,
      aov: cur.orders ? Math.round(cur.revenue / cur.orders) : 0,
      visitors: visits.visitors,
      visits: visits.visits,
      conversionRate: conv,
      calls: visits.calls,
      whatsapp: visits.whatsapp,
      orderClicks: visits.orderClicks,
    },
    changes: {
      revenue: change(cur.revenue, prev.revenue),
      orders: change(cur.orders, prev.orders),
      visitors: change(visits.visitors, prevVisits.visitors),
      aov: change(cur.orders ? cur.revenue / cur.orders : 0, prev.orders ? prev.revenue / prev.orders : 0),
      conversionRate: change(conv || 0, prevConv || 0),
    },
    status,
    rates: {
      confirmRate: pct(confirmedish, cur.orders),
      cancelRate: pct(status.cancelled || 0, cur.orders),
      deliverySuccess: pct(status.delivered || 0, settled),
    },
    call: { shown: c.shown || 0, accepted: c.accepted || 0, confirmed: c.confirmed || 0, cancelled: c.cancelled || 0 },
    incomplete: { total: incTotal, converted: incConverted, recoveryRate: pct(incConverted, incTotal) },
    sources,
    offers,
    series,
    sections,
    recent,
  };
}
