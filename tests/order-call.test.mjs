// Order confirmation call screen: config, customer answers, status untouched.
import { callController as call, makeT, mongoose } from './_harness.mjs';
import { Order } from '../server/models/index.js';
import {
  DEFAULT_TEXTS,
  normalizeOrderCall,
  isOrderCallActive,
  startOrderCall,
  recordOrderCallEvent,
  getOrderCallStats,
} from '../server/services/orderCall.service.js';
import { setFunnelSetting } from '../server/services/settings.service.js';
import { getOrderCallSettings, updateOrderCallSettings } from '../server/controllers/settings.controller.js';
import { getOrder } from '../server/controllers/admin.controller.js';
import { buildOrderConfirmJobs, buildMomentJobs } from '../server/services/tracking/index.js';
import { detectAudioExt } from '../server/controllers/upload.controller.js';

const { ObjectId } = mongoose.Types;

function makeOrder(accountId, productId) {
  return Order.create({
    orderNumber: Math.floor(Math.random() * 1e9),
    accountId,
    productId,
    customer: { name: 'ক্রেতা', phone: '01712345678', address: 'ঢাকা' },
    offerId: new ObjectId(),
    offerTitle: '1 pcs',
    unitPrice: 500,
    quantity: 1,
    deliveryCharge: 60,
    subtotal: 500,
    total: 560,
    status: 'new',
  });
}

export default {
  name: 'Order confirmation call screen',
  seed: false,
  async fn() {
    const t = makeT('order-call');
    const { ok } = t;
    const accountId = new ObjectId();
    const productId = new ObjectId();
    const audioUrl = '/public/uploads/1-a.mp3';

    // ── Config rules ────────────────────────────────────────────────────────
    const bad = normalizeOrderCall({ enabled: 1, audioUrl: 'https://evil.example/x.mp3', callerImage: '/public/uploads/../x', callerName: 'x'.repeat(99) });
    ok(bad.audioUrl === '' && bad.callerImage === '', 'external/traversal media URLs rejected');
    ok(bad.callerName.length === 60, 'caller name clipped');
    ok(!isOrderCallActive({ enabled: true, audioUrl: '' }), 'enabled without a voice file is not active');

    const off = await makeOrder(accountId, productId);
    ok((await startOrderCall(off)) === null, 'off by default: no call for the order');

    const refused = await call(updateOrderCallSettings, { accountId, query: { funnel: String(productId) }, body: { enabled: true } });
    ok(refused.status === 400, 'cannot enable without a voice file');
    const saved = await call(updateOrderCallSettings, { accountId, query: { funnel: String(productId) }, body: { enabled: true, audioUrl, callerName: 'Shop' } });
    ok(saved.status === 200 && saved.body.orderCall.enabled, 'config saved per funnel');

    // ── Answering ───────────────────────────────────────────────────────────
    const order = await makeOrder(accountId, productId);
    const started = await startOrderCall(order);
    ok(started?.token?.length === 24 && started.audioUrl === audioUrl, 'call started with a token + voice file');

    ok((await recordOrderCallEvent('x'.repeat(24), 'confirmed')).found === false, 'unknown token rejected');
    ok((await recordOrderCallEvent({ $ne: null }, 'confirmed')).found === false, 'object token (NoSQL injection) rejected');
    ok((await recordOrderCallEvent(started.token, 'delivered')).found === false, 'unknown event rejected');

    await recordOrderCallEvent(started.token, 'shown');
    await recordOrderCallEvent(started.token, 'accepted');
    const r1 = await recordOrderCallEvent(started.token, 'confirmed');
    ok(r1.response === 'confirmed', 'confirm recorded');
    ok(r1.justConfirmed === true && r1.order?.total === 560, 'first confirm flagged (→ OrderConfirmed event) with the order');
    const r2 = await recordOrderCallEvent(started.token, 'cancelled');
    ok(r2.response === 'confirmed', 'first answer is final');
    ok(!r2.justConfirmed && !(await recordOrderCallEvent(started.token, 'confirmed')).justConfirmed, 'repeat presses never re-send OrderConfirmed');

    // OrderConfirmed server event (Facebook custom event, deterministic id).
    const jobs = buildOrderConfirmJobs({ ...r1.order, _id: order._id });
    ok(jobs.length === 1 && jobs[0].eventName === 'OrderConfirmed' && jobs[0].eventId === `confirm_${order._id}` && jobs[0].eventInput.customData.value === 560, 'OrderConfirmed job built');
    ok(jobs[0].eventInput.userData.ph && jobs[0].eventInput.userData.ph[0] !== '0', 'customer phone sent hashed');

    // New browser moments map to Facebook custom events.
    const names = (m) => buildMomentJobs({ moment: m, eventId: 'x1' }).map((j) => `${j.platform}:${j.eventName}`).join(',');
    ok(names('scroll20') === 'facebook:Scroll20', 'Scroll20 → Facebook');
    ok(names('whatsapp_click') === 'facebook:WhatsAppClick' && names('order_click') === 'facebook:OrderButtonClick' && names('call_click') === 'facebook:CallClick', 'click custom events → Facebook');

    const after = await Order.findById(order._id).lean();
    ok(after.status === 'new', 'order status NOT changed by the answer');
    ok(after.statusHistory.length === 0, 'no status history entry');
    ok(after.notes.length === 1 && after.notes[0].by === 'Customer', 'exactly one customer note added');
    ok(after.orderCall.token === undefined, 'token hidden from normal reads');

    const viaAdmin = await call(getOrder, { accountId, params: { id: String(order._id) } });
    ok(viaAdmin.body.order.orderCall.response === 'confirmed', 'admin sees the answer');
    ok(!JSON.stringify(viaAdmin.body).includes(started.token), 'admin API never returns the token');

    const c2 = await makeOrder(accountId, productId);
    const s2 = await startOrderCall(c2);
    await recordOrderCallEvent(s2.token, 'shown');
    await recordOrderCallEvent(s2.token, 'cancelled');
    const cancelled = await Order.findById(c2._id).lean();
    ok(cancelled.orderCall.response === 'cancelled' && cancelled.status === 'new', 'cancel recorded, status still new');

    // ── Editable wording + caller number ────────────────────────────────────
    const cleaned = normalizeOrderCall({ callerPhone: '<b>01711-000000</b>', texts: { accept: '  Pick up  ', decline: '   ', hacked: 'x', ringing: 'y'.repeat(300) } });
    ok(cleaned.callerPhone === '01711-000000', 'caller number keeps only phone characters');
    ok(cleaned.texts.accept === 'Pick up' && !('decline' in cleaned.texts) && !('hacked' in cleaned.texts), 'blank + unknown text keys dropped');
    ok(cleaned.texts.ringing.length === 120, 'long text clipped');

    await setFunnelSetting('storeInfo', productId, accountId, { phones: [{ number: '01811000000' }] });
    await setFunnelSetting('orderCall', productId, accountId, { enabled: true, audioUrl, texts: { accept: 'Pick up' } });
    const custom = await startOrderCall(await makeOrder(accountId, productId));
    ok(custom.texts.accept === 'Pick up', 'custom text reaches the customer');
    ok(custom.texts.decline === DEFAULT_TEXTS.decline, 'blank text keeps the default');
    ok(custom.callerPhone === '01811000000', 'caller number falls back to the helpline');
    await setFunnelSetting('orderCall', productId, accountId, { enabled: true, audioUrl, callerPhone: '01911000000' });
    ok((await startOrderCall(await makeOrder(accountId, productId))).callerPhone === '01911000000', 'set caller number wins');

    // ── Stats + tenant isolation ────────────────────────────────────────────
    const stats = await getOrderCallStats(productId, accountId);
    ok(stats.shown === 2 && stats.accepted === 1 && stats.confirmed === 1 && stats.cancelled === 1, 'stats add up');
    const other = await call(getOrderCallSettings, { accountId: new ObjectId(), query: { funnel: String(productId) } });
    ok(other.body.orderCall.enabled === false && other.body.stats.shown === 0, 'another account sees nothing');

    await setFunnelSetting('orderCall', productId, accountId, { enabled: false, audioUrl });
    ok((await startOrderCall(await makeOrder(accountId, productId))) === null, 'turning it off stops new calls');

    // ── Voice file detection (by content) ───────────────────────────────────
    const pad = (s) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(16)]);
    ok(detectAudioExt(pad('ID3')) === 'mp3', 'mp3 (ID3) detected');
    ok(detectAudioExt(Buffer.concat([Buffer.from([0xff, 0xfb]), Buffer.alloc(16)])) === 'mp3', 'mp3 (frame sync) detected');
    ok(detectAudioExt(pad('\0\0\0\x20ftypM4A ')) === 'm4a', 'm4a detected');
    ok(detectAudioExt(pad('OggS')) === 'ogg', 'ogg detected');
    ok(detectAudioExt(pad('<script>alert(1)</script>')) === '', 'script disguised as audio rejected');
    ok(detectAudioExt(pad('RIFF')) === '', 'wav rejected');

    return t.result();
  },
};
