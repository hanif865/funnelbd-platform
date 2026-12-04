import webpush from 'web-push';
import { Setting, PushSubscription, Product } from '../models/index.js';
import { config } from '../config/index.js';

/**
 * Web Push for the admin PWA (new-order alerts). The VAPID key pair is created
 * once and kept in the platform settings (accountId null, key 'platform:webpush'),
 * so no env setup is needed. Sending never throws into the caller.
 */
export const PLATFORM_PUSH_KEY = 'platform:webpush';
let vapid = null;
let sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
export function __setPushSender(fn) { sender = fn || ((sub, payload, opts) => webpush.sendNotification(sub, payload, opts)); }

export async function getVapid() {
  if (vapid) return vapid;
  let row = await Setting.findOne({ accountId: null, key: PLATFORM_PUSH_KEY }).lean();
  if (!row?.value?.publicKey || !row?.value?.privateKey) {
    const keys = webpush.generateVAPIDKeys();
    // Insert-only so two processes starting together can't create two key pairs.
    await Setting.updateOne(
      { accountId: null, key: PLATFORM_PUSH_KEY },
      { $setOnInsert: { value: { publicKey: keys.publicKey, privateKey: keys.privateKey } } },
      { upsert: true }
    );
    row = await Setting.findOne({ accountId: null, key: PLATFORM_PUSH_KEY }).lean();
  }
  vapid = { publicKey: row.value.publicKey, privateKey: row.value.privateKey };
  return vapid;
}

export async function getPublicKey() {
  return (await getVapid()).publicKey;
}

function deviceLabel(ua = '') {
  const s = String(ua);
  const os = /iPhone|iPad/.test(s) ? 'iPhone' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : 'Device';
  const br = /Edg\//.test(s) ? 'Edge' : /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

const validSub = (s) => s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 2000
  && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string' && s.keys.p256dh.length < 200 && s.keys.auth.length < 100;

export async function saveSubscription({ accountId, adminId, subscription, userAgent }) {
  if (!validSub(subscription)) throw new Error('Invalid push subscription.');
  await PushSubscription.updateOne(
    { endpoint: subscription.endpoint },
    { $set: { accountId: accountId || null, adminId: adminId || null, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }, device: deviceLabel(userAgent), failures: 0 } },
    { upsert: true }
  );
}

export async function removeSubscription({ accountId, endpoint }) {
  if (typeof endpoint !== 'string') return;
  await PushSubscription.deleteOne({ endpoint, accountId: accountId || null });
}

export async function listDevices(accountId) {
  return PushSubscription.find({ accountId: accountId || null }).select('device createdAt lastOkAt adminId endpoint').sort({ createdAt: -1 }).lean();
}

/** Send one payload to every device of an account. Returns { sent, removed }. */
export async function sendToAccount(accountId, payload, filter = {}) {
  const subs = await PushSubscription.find({ accountId: accountId || null, ...filter }).lean();
  if (!subs.length) return { sent: 0, removed: 0 };
  const v = await getVapid();
  const body = JSON.stringify(payload);
  const opts = {
    TTL: 6 * 3600,
    urgency: 'high',
    vapidDetails: { subject: `mailto:no-reply@${config.appDomain || 'funnelbd.app'}`, publicKey: v.publicKey, privateKey: v.privateKey },
  };
  let sent = 0, removed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await sender({ endpoint: s.endpoint, keys: s.keys }, body, opts);
      sent++;
      await PushSubscription.updateOne({ _id: s._id }, { $set: { lastOkAt: new Date(), failures: 0 } });
    } catch (err) {
      const code = err?.statusCode;
      // 404/410 = the browser dropped this subscription; forget it.
      if (code === 404 || code === 410 || (s.failures || 0) >= 20) {
        await PushSubscription.deleteOne({ _id: s._id });
        removed++;
      } else {
        await PushSubscription.updateOne({ _id: s._id }, { $inc: { failures: 1 } });
      }
    }
  }));
  return { sent, removed };
}

const taka = (n) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-US');

/** "New order" alert for the order's account. Fire-and-forget safe. */
export async function notifyNewOrder(order) {
  try {
    if (!order?._id) return { sent: 0, removed: 0 };
    let product = '';
    if (order.productId) product = (await Product.findById(order.productId).select('name').lean())?.name || '';
    const what = [order.offerTitle, product].filter(Boolean)[0] || '';
    return await sendToAccount(order.accountId, {
      title: `${order.risk?.level === 'high' ? '⚠️ Risky order' : '🛒 New order'} #${order.orderNumber} · ${taka(order.total)}`,
      body: [order.customer?.name, what, order.deliveryZoneName].filter(Boolean).join(' · ').slice(0, 180),
      url: `/admin/orders/${order._id}`,
      tag: `order-${order._id}`,
    }, { 'events.newOrder': { $ne: false } });
  } catch {
    return { sent: 0, removed: 0 };
  }
}

export default { getPublicKey, saveSubscription, removeSubscription, listDevices, sendToAccount, notifyNewOrder };
