// "Orders → Facebook" log: browser delivery reports + server events linked to
// each order by its session, with accepted / blocked per channel.
import { callController as call, makeT, mongoose } from './_harness.mjs';
import { Order, EventLog } from '../server/models/index.js';
import { trackBrowserStatus } from '../server/controllers/public.controller.js';
import { listOrderTracking } from '../server/controllers/tracking.controller.js';

const { ObjectId } = mongoose.Types;

export default {
  name: 'Orders → Facebook log',
  seed: false,
  async fn() {
    const t = makeT('order-fb-log');
    const { ok } = t;
    const accountId = new ObjectId();
    const productId = new ObjectId();
    const order = await Order.create({
      orderNumber: 77001, accountId, productId,
      customer: { name: 'ক্রেতা', phone: '01712345678', address: 'ঢাকা' },
      offerId: new ObjectId(), offerTitle: '1', unitPrice: 500, quantity: 1, deliveryCharge: 60, subtotal: 500, total: 560, status: 'new',
      tracking: { externalId: 'sess-abc', eventId: 'pur_test123456' },
    });

    // Server side: Purchase accepted, InitiateCheckout rejected by Facebook.
    await EventLog.create({ platform: 'facebook', channel: 'server', eventName: 'Purchase', eventId: 'pur_test123456', orderId: order._id, sessionId: 'sess-abc', accountId, status: 'success', response: { events_received: 1 } });
    await EventLog.create({ platform: 'facebook', channel: 'server', eventName: 'InitiateCheckout', eventId: 'ic_1', sessionId: 'sess-abc', accountId, status: 'failed', error: 'Invalid parameter' });
    await EventLog.create({ platform: 'facebook', channel: 'server', eventName: 'PageView', eventId: 'pv_other', sessionId: 'someone-else', accountId, status: 'success', response: { events_received: 1 } });

    // Browser reports: Purchase blocked (suppressed), PageView sent.
    const reqWithSession = (body) => new Promise((resolve) => {
      const req = { body: { accountId: String(accountId), productId: String(productId), ...body }, sessionId: 'sess-abc' };
      const res = { status() { return this; }, end() { resolve(); } };
      trackBrowserStatus(req, res);
    });
    await reqWithSession({ eventName: 'Purchase', eventId: 'pur_test123456', ok: false, reason: 'suppressed' });
    await reqWithSession({ eventName: 'PageView', eventId: 'pv_1234', ok: true });
    await reqWithSession({ eventName: 'PageView', eventId: 'pv_1234', ok: true }); // duplicate report ignored
    await reqWithSession({ eventName: 'EvilEvent', eventId: 'x_1234', ok: true });           // unknown event ignored

    const browserPurchase = await EventLog.findOne({ channel: 'browser', eventName: 'Purchase' }).lean();
    ok(browserPurchase && browserPurchase.status === 'blocked' && browserPurchase.error === 'suppressed' && String(browserPurchase.orderId) === String(order._id), 'browser Purchase report linked to its order, marked blocked');
    ok((await EventLog.countDocuments({ channel: 'browser', eventName: 'PageView' })) === 1, 'duplicate browser report ignored');
    ok(!(await EventLog.findOne({ eventName: 'EvilEvent' })), 'unknown event names rejected');

    const r = await call(listOrderTracking, { accountId, query: {} });
    const row = r.body.orders.find((o) => o.orderNumber === 77001);
    ok(row && row.purchase.server?.accepted === true && row.purchase.browser?.accepted === false && row.purchase.browser.reason === 'suppressed', 'Purchase: server accepted, browser suppressed');
    const ic = row.events.find((e) => e.eventName === 'InitiateCheckout');
    ok(ic && ic.accepted === false && /Invalid parameter/.test(ic.reason), 'rejected server event shows the reason');
    ok(!row.events.some((e) => e.eventId === 'pv_other'), 'events of other visitors are not mixed in');
    ok(row.events.some((e) => e.eventName === 'PageView' && e.channel === 'browser' && e.accepted), 'same-visit browser PageView included');
    return t.result();
  },
};
