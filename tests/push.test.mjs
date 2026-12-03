// Web Push for the admin PWA: subscription validation, per-account sending,
// dead-subscription cleanup and the "new order" alert. The push transport is
// stubbed (no network).
import { makeT, mongoose } from './_harness.mjs';
import { PushSubscription, Product } from '../server/models/index.js';
import {
  getPublicKey, saveSubscription, removeSubscription, listDevices, sendToAccount, notifyNewOrder, __setPushSender,
} from '../server/services/push.service.js';

const { ObjectId } = mongoose.Types;
const sub = (n) => ({ endpoint: `https://push.example.com/send/${n}`, keys: { p256dh: 'BPk' + n, auth: 'au' + n } });

export default {
  name: 'Push notifications',
  seed: false,
  async fn() {
    const t = makeT('push');
    const { ok } = t;
    const accA = new ObjectId();
    const accB = new ObjectId();
    const sent = [];
    __setPushSender(async (s, payload, opts) => { sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload), opts }); });
    try {
      const pk = await getPublicKey();
      ok(typeof pk === 'string' && pk.length > 40, 'VAPID public key is created on first use');
      ok((await getPublicKey()) === pk, 'the same VAPID key is reused');

      // Validation
      let bad = 0;
      for (const s of [null, { endpoint: 'http://x/1', keys: { p256dh: 'a', auth: 'b' } }, { endpoint: 'https://x/1' }, { endpoint: 'https://x/1', keys: { p256dh: 1, auth: 'b' } }]) {
        await saveSubscription({ accountId: accA, subscription: s }).catch(() => { bad++; });
      }
      ok(bad === 4, 'non-https / missing-key subscriptions are rejected');

      const ua = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
      await saveSubscription({ accountId: accA, subscription: sub(1), userAgent: ua });
      await saveSubscription({ accountId: accA, subscription: sub(1), userAgent: ua }); // same device again
      await saveSubscription({ accountId: accA, subscription: sub(2) });
      await saveSubscription({ accountId: accB, subscription: sub(3) });
      const devA = await listDevices(accA);
      ok(devA.length === 2, 'one row per device (re-subscribe does not duplicate)');
      ok(devA.some((d) => d.device === 'Android · Chrome'), 'device label from the user agent');

      // Sending is per account
      const r = await sendToAccount(accA, { title: 'hi' });
      ok(r.sent === 2 && sent.every((s) => !s.endpoint.endsWith('/3')), "only the account's own devices get the push");
      ok(sent[0].opts.urgency === 'high' && sent[0].opts.vapidDetails.publicKey === pk, 'sent with high urgency + VAPID');

      // Dead subscription (410) is removed; a temporary error just counts a failure
      __setPushSender(async (s) => {
        if (s.endpoint.endsWith('/1')) { const e = new Error('gone'); e.statusCode = 410; throw e; }
        const e = new Error('server'); e.statusCode = 500; throw e;
      });
      const r2 = await sendToAccount(accA, { title: 'x' });
      ok(r2.sent === 0 && r2.removed === 1, '410 Gone removes the subscription');
      const left = await PushSubscription.find({ accountId: accA }).lean();
      ok(left.length === 1 && left[0].failures === 1, '500 keeps the device and counts a failure');

      // New-order alert
      sent.length = 0;
      __setPushSender(async (s, payload) => { sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) }); });
      const product = await Product.create({ accountId: accA, name: 'Energy Booster', slug: 'eb-push' }).catch(() => null);
      const orderId = new ObjectId();
      const res = await notifyNewOrder({
        _id: orderId, accountId: accA, orderNumber: 1042, total: 1250, productId: product?._id,
        customer: { name: 'Rahim' }, deliveryZoneName: 'ঢাকার ভিতরে',
      });
      ok(res.sent === 1 && sent.length === 1, 'new order alert goes to the account device');
      const p = sent[0]?.payload || {};
      ok(p.title === '🛒 New order #1042 · ৳1,250', 'title has order number + total');
      ok(p.url === `/admin/orders/${orderId}` && p.tag === `order-${orderId}`, 'tap opens the order');
      ok(p.body.startsWith('Rahim'), 'body names the customer');

      await PushSubscription.updateMany({ accountId: accA }, { $set: { 'events.newOrder': false } });
      sent.length = 0;
      await notifyNewOrder({ _id: new ObjectId(), accountId: accA, orderNumber: 1, total: 1 });
      ok(sent.length === 0, 'devices with new-order alerts off get nothing');
      ok((await notifyNewOrder(null)).sent === 0, 'bad input never throws');

      await removeSubscription({ accountId: accB, endpoint: sub(2).endpoint });
      ok((await listDevices(accA)).length === 1, "an account cannot remove another account's device");
      await removeSubscription({ accountId: accB, endpoint: sub(3).endpoint });
      ok((await listDevices(accB)).length === 0, 'unsubscribe removes the device');
    } finally {
      __setPushSender(null);
    }
    return t.result();
  },
};
