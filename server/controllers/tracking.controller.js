import mongoose from 'mongoose';
import { EventLog, Order, EVENT_PLATFORMS, EVENT_STATUSES } from '../models/index.js';
import {
  getTrackingConfig,
  saveTrackingConfig,
  toAdminConfig,
} from '../services/tracking/config.js';
import { getDefaultProductId } from '../services/catalog.cache.js';

// The tenant this request belongs to (set by auth middleware).
function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

// Which funnel's tracking to edit — the account's default funnel, or ?funnel=.
async function targetFunnel(req) {
  const q = req.query.funnel;
  if (q && mongoose.isValidObjectId(q)) return q;
  return getDefaultProductId(acct(req));
}

/** GET /api/admin/tracking → config with tokens masked. */
export async function getTracking(req, res, next) {
  try {
    const cfg = await getTrackingConfig(await targetFunnel(req), acct(req));
    res.json({ tracking: toAdminConfig(cfg) });
  } catch (err) {
    next(err);
  }
}

/**
 * Keep the stored secret when the incoming value is blank or still the masked
 * placeholder (UI only sends a real value when the admin types a new one).
 */
function resolveSecret(incoming, stored) {
  if (incoming === undefined || incoming === null) return stored;
  const s = String(incoming);
  if (s === '' || s.startsWith('••••')) return stored;
  return s;
}

/**
 * PUT /api/admin/tracking → merge submitted settings over stored config,
 * preserving secrets that weren't re-entered. Admin-only.
 */
export async function updateTracking(req, res, next) {
  try {
    const accountId = acct(req);
    const pid = await targetFunnel(req);
    const cur = await getTrackingConfig(pid, accountId);
    const b = req.body || {};

    const next = {
      facebook: {
        enabled: !!b.facebook?.enabled,
        pixelId: (b.facebook?.pixelId ?? cur.facebook.pixelId).trim(),
        accessToken: resolveSecret(b.facebook?.accessToken, cur.facebook.accessToken),
        testEventCode: ((b.facebook?.testEventCode ?? cur.facebook.testEventCode) || '').trim(),
      },
      google: {
        enabled: !!b.google?.enabled,
        measurementId: (b.google?.measurementId ?? cur.google.measurementId).trim(),
        apiSecret: resolveSecret(b.google?.apiSecret, cur.google.apiSecret),
        adsConversionId: ((b.google?.adsConversionId ?? cur.google.adsConversionId) || '').trim(),
        adsConversionLabel: ((b.google?.adsConversionLabel ?? cur.google.adsConversionLabel) || '').trim(),
      },
      tiktok: {
        enabled: !!b.tiktok?.enabled,
        pixelId: (b.tiktok?.pixelId ?? cur.tiktok.pixelId).trim(),
        accessToken: resolveSecret(b.tiktok?.accessToken, cur.tiktok.accessToken),
        testEventCode: ((b.tiktok?.testEventCode ?? cur.tiktok.testEventCode) || '').trim(),
      },
    };

    await saveTrackingConfig(next, pid, accountId);
    res.json({ ok: true, tracking: toAdminConfig(next) });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/tracking/events → last N server-side event dispatches.
 * Query: platform, status, limit (default 100). Powers the Event Log viewer.
 */
export async function listEventLogs(req, res, next) {
  try {
    const { platform, status, funnel } = req.query;
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || '100', 10)));

    const accountId = acct(req);
    const funnelMatch = funnel && mongoose.isValidObjectId(funnel)
      ? { accountId, productId: new mongoose.Types.ObjectId(funnel) }
      : { accountId };
    const filter = { ...funnelMatch };
    if (platform && EVENT_PLATFORMS.includes(platform)) filter.platform = platform;
    if (status && EVENT_STATUSES.includes(status)) filter.status = status;

    const [events, counts] = await Promise.all([
      EventLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
      EventLog.aggregate([{ $match: funnelMatch }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);

    res.json({
      events,
      statusCounts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/tracking/orders?funnel=&limit= → recent orders, each with the
 * Facebook events of that visit (same session) from BOTH channels:
 *   server  → Conversion API; accepted = Facebook replied events_received ≥ 1
 *   browser → pixel; success = the request reached facebook.com, blocked = not
 */
export async function listOrderTracking(req, res, next) {
  try {
    const accountId = acct(req);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '30', 10)));
    const funnel = req.query.funnel;
    const match = { accountId, ...(funnel && mongoose.isValidObjectId(funnel) ? { productId: new mongoose.Types.ObjectId(funnel) } : {}) };
    const orders = await Order.find(match).sort({ createdAt: -1 }).limit(limit)
      .select('orderNumber createdAt customer.name total status productId tracking.externalId tracking.eventId').lean();
    if (!orders.length) return res.json({ orders: [] });

    const sessions = orders.map((o) => o.tracking?.externalId).filter(Boolean);
    const oldest = new Date(Math.min(...orders.map((o) => o.createdAt.getTime())) - 6 * 3600 * 1000);
    const logs = await EventLog.find({
      accountId,
      platform: 'facebook',
      createdAt: { $gte: oldest },
      $or: [{ orderId: { $in: orders.map((o) => o._id) } }, ...(sessions.length ? [{ sessionId: { $in: sessions } }] : [])],
    }).select('eventName eventId channel status error response orderId sessionId createdAt attempts').sort({ createdAt: 1 }).lean();

    const accepted = (l) => (l.channel === 'browser' ? l.status === 'success' : l.status === 'success' && (l.response?.events_received ?? 1) >= 1);
    const view = (l) => ({
      eventName: l.eventName,
      eventId: l.eventId,
      channel: l.channel || 'server',
      accepted: accepted(l),
      status: l.status,
      reason: l.channel === 'browser' ? l.error : (l.error || (l.response?.messages || []).map((m) => m.message || m).join('; ')),
      fbtrace: l.response?.fbtrace_id || '',
      at: l.createdAt,
    });

    res.json({
      orders: orders.map((o) => {
        const sid = o.tracking?.externalId || '';
        // This visit: events tied to the order, plus same-session events up to 2 days after it.
        const until = o.createdAt.getTime() + 2 * 864e5;
        const events = logs
          .filter((l) => String(l.orderId || '') === String(o._id) || (sid && l.sessionId === sid && l.createdAt.getTime() <= until && l.createdAt.getTime() >= o.createdAt.getTime() - 6 * 3600 * 1000))
          .map(view);
        const purchase = (ch) => events.find((e) => e.eventName === 'Purchase' && e.channel === ch) || null;
        return {
          _id: o._id,
          orderNumber: o.orderNumber,
          createdAt: o.createdAt,
          customer: o.customer?.name || '',
          total: o.total,
          status: o.status,
          purchase: { server: purchase('server'), browser: purchase('browser') },
          events,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
}

export default { getTracking, updateTracking, listEventLogs, listOrderTracking };
