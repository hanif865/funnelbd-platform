// Fake-order protection: risk score, customer area, block rules, and the
// checkout pipeline refusing blocked customers without creating an order.
import { callController as call, makeT, mongoose } from './_harness.mjs';
import { Order } from '../server/models/index.js';
import { createFunnel } from '../server/controllers/funnel.controller.js';
import { Offer, DeliveryZone } from '../server/models/index.js';
import { createOrder } from '../server/services/order.service.js';
import { assessRisk, areaOf, checkBlocked, saveFraudGuard, setBlocked, getFraudGuard, aggregateAreas, BlockedOrderError } from '../server/services/risk.service.js';
import { invalidateSettingsCache } from '../server/services/settings.service.js';

const { ObjectId } = mongoose.Types;
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 15; CPH2579 Build/AP3A) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 [FBAN/FB4A]';
const PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

async function blocked(fn) {
  try { await fn(); return ''; } catch (e) { return e instanceof BlockedOrderError ? e.reason : 'other:' + e.message; }
}

export default {
  name: 'Fake-order protection',
  seed: false,
  async fn() {
    const t = makeT('risk');
    const { ok } = t;
    const acc = new ObjectId();

    // ── Area from the typed address ─────────────────────────────────────────
    const a1 = areaOf('বাগেরহাট সদর, পারকোড়ামারা', 'সারা দেশে ফ্রি');
    ok(a1.district === 'bagerhat' && a1.division === 'khulna', 'Bangla address → Bagerhat, Khulna');
    ok(areaOf('Cumilla moynatmoti').division === 'chattogram', 'English address → Cumilla, Chattogram');
    ok(areaOf('house 12', 'ঢাকার বাইরে').district === '', 'no district + "outside Dhaka" zone → unknown (no guess)');

    // ── Score ───────────────────────────────────────────────────────────────
    const clean = await assessRisk({ accountId: acc, customer: { name: 'মুস্তাকিম', phone: '01671234576', address: 'বাগেরহাট সদর, পারকোড়ামারা' }, tracking: { ip: '1.1.1.1', userAgent: PHONE_UA, geoCountry: 'bd', fillMs: 45000 } });
    ok(clean.level === 'low' && clean.score === 0 && clean.reasons.length === 0, 'a normal order is low risk with no reasons');

    const junk = await assessRisk({ accountId: acc, customer: { name: 'test', phone: '01711111111', address: 'dhaka' }, tracking: { ip: '2.2.2.2', userAgent: PC_UA, geoCountry: 'in', fillMs: 3000, webdriver: true } });
    ok(junk.level === 'high' && junk.score === 100, 'fake name + made-up phone + short address + foreign + bot → high (capped 100)');
    ok(junk.reasons.some((r) => /Name looks fake/.test(r)) && junk.reasons.some((r) => /outside Bangladesh \(IN\)/.test(r)) && junk.reasons.some((r) => /too fast/.test(r)), 'reasons explain why');

    // History: same number cancelled before → risk; delivered before → trust
    const base = { accountId: acc, orderNumber: 1, offerId: new ObjectId(), deliveryZoneId: new ObjectId(), offerTitle: 'x', unitPrice: 1, quantity: 1, subtotal: 1, total: 1, deliveryZoneName: 'z', deliveryCharge: 0 };
    await Order.create({ ...base, orderNumber: 1, customer: { name: 'A', phone: '01811000001', address: 'x' }, status: 'cancelled', tracking: { ip: '9.9.9.9' } });
    await Order.create({ ...base, orderNumber: 2, customer: { name: 'A', phone: '01811000001', address: 'x' }, status: 'returned', tracking: { ip: '9.9.9.9' } });
    await Order.create({ ...base, orderNumber: 3, customer: { name: 'B', phone: '01911000002', address: 'x' }, status: 'delivered', tracking: { ip: '9.9.9.9' } });
    await Order.create({ ...base, orderNumber: 4, customer: { name: 'C', phone: '01911000003', address: 'x' }, status: 'new', tracking: { ip: '9.9.9.9' } });
    const addr = 'বাড়ি ১২, রোড ৩, বাগেরহাট সদর';
    const bad = await assessRisk({ accountId: acc, customer: { name: 'Rahim', phone: '01811000001', address: addr }, tracking: { ip: '7.7.7.7', userAgent: PHONE_UA } });
    ok(bad.score === 50 && bad.level === 'medium' && /2 earlier orders/.test(bad.reasons[0]), '2 cancelled/returned before → +50');
    const good = await assessRisk({ accountId: acc, customer: { name: 'Karim', phone: '01911000002', address: addr }, tracking: { ip: '7.7.7.7', userAgent: PC_UA } });
    ok(good.score === 0 && good.reasons.some((r) => /delivered/.test(r)), 'a delivered customer is trusted');
    const sameIp = await assessRisk({ accountId: acc, customer: { name: 'Karim', phone: '01611000009', address: addr }, tracking: { ip: '9.9.9.9', userAgent: PHONE_UA } });
    ok(sameIp.score === 30 && /4 other orders from the same internet/.test(sameIp.reasons[0]), '4 orders from one IP in 24h → +30');
    const otherAcc = await assessRisk({ accountId: new ObjectId(), customer: { name: 'Rahim', phone: '01811000001', address: addr }, tracking: { ip: '9.9.9.9', userAgent: PHONE_UA } });
    ok(otherAcc.score === 0, "another store's history never counts");

    // ── Block rules ─────────────────────────────────────────────────────────
    invalidateSettingsCache();
    ok((await blocked(() => checkBlocked({ accountId: acc, phone: '01811000001', ip: '9.9.9.9' }))) === '', 'no rules → nothing blocked');
    await setBlocked(acc, { phone: '+8801722000111' });
    await setBlocked(acc, { ip: '5.5.5.5' });
    invalidateSettingsCache();
    const g = await getFraudGuard(acc);
    ok(g.blockedPhones.includes('01722000111') && g.blockedIps.includes('5.5.5.5'), 'block list stores normalized phone + IP');
    ok((await blocked(() => checkBlocked({ accountId: acc, phone: '01722000111', ip: '1.2.3.4' }))) === 'blocked-phone', 'blocked number refused');
    ok((await blocked(() => checkBlocked({ accountId: acc, phone: '01522000999', ip: '5.5.5.5' }))) === 'blocked-ip', 'blocked IP refused');
    ok((await blocked(() => checkBlocked({ accountId: new ObjectId(), phone: '01722000111', ip: '5.5.5.5' }))) === '', "one store's block list never affects another");
    await saveFraudGuard(acc, { ...g, maxPerIp: 4, blockForeign: true, autoBlockFailed: 2 });
    invalidateSettingsCache();
    ok((await blocked(() => checkBlocked({ accountId: acc, phone: '01522000999', ip: '9.9.9.9' }))) === 'ip-limit', '4 orders from one IP in 24h → limit reached');
    ok((await blocked(() => checkBlocked({ accountId: acc, phone: '01522000999', ip: '8.8.8.8', geo: { country: 'us' } }))) === 'foreign', 'foreign internet refused when on');
    ok((await blocked(() => checkBlocked({ accountId: acc, phone: '01811000001', ip: '8.8.8.8', geo: { country: 'bd' } }))) === 'failed-history', 'number with 2 cancelled/returned auto-blocked');
    await setBlocked(acc, { phone: '01722000111', blocked: false });
    invalidateSettingsCache();
    ok(!(await getFraudGuard(acc)).blockedPhones.includes('01722000111'), 'unblock removes the number');

    // ── Checkout pipeline ───────────────────────────────────────────────────
    const accB = new ObjectId();
    const made = await call(createFunnel, { accountId: accB, body: { name: 'Shop' } });
    const pid = made.body.funnel._id;
    const offer = await Offer.create({ accountId: accB, productId: pid, title: 'O', price: 500, quantity: 1, active: true });
    const zone = await DeliveryZone.findOne({ productId: pid }).lean();
    const pay = (fields, tracking = {}) => ({ offerId: String(offer._id), quantity: 1, deliveryZoneId: String(zone._id), fields, tracking });
    const o = await createOrder(pay({ name: 'মুস্তাকিম', phone: '01671234576', address: 'বাগেরহাট সদর, পারকোড়ামারা' }, { fillMs: 41000, webdriver: false }), { accountId: accB, ip: '3.3.3.3', userAgent: PHONE_UA, geo: { city: 'khulna', region: 'khulna', country: 'bd' } });
    ok(o.area.district === 'bagerhat' && o.area.division === 'khulna', 'new order stores the area');
    ok(o.risk.level === 'low' && o.tracking.geoCountry === 'bd' && o.tracking.fillMs === 41000, 'new order stores risk + IP country + fill time');
    const o2 = await createOrder(pay({ name: 'test', phone: '01733333333', address: 'abc' }, { fillMs: 2000 }), { accountId: accB, ip: '3.3.3.4', userAgent: PC_UA, geo: { country: 'bd' } });
    ok(o2.risk.level === 'high', 'a junk order is saved but marked high risk');

    await setBlocked(accB, { phone: '01744444444' });
    invalidateSettingsCache();
    let err = null;
    await createOrder(pay({ name: 'Rahim', phone: '01744444444', address: 'বাগেরহাট সদর' }), { accountId: accB, ip: '3.3.3.5' }).catch((e) => { err = e; });
    ok(err instanceof BlockedOrderError, 'blocked number → checkout refused');
    ok((await Order.countDocuments({ accountId: accB, 'customer.phone': '01744444444' })) === 0, 'no order created for a blocked number');
    const admin = await createOrder(pay({ name: 'Rahim', phone: '01744444444', address: 'বাগেরহাট সদর' }), { accountId: accB, skipDuplicateCheck: true });
    ok(!!admin._id, 'an admin-created order skips the block rules');

    const areas = await aggregateAreas({ accountId: accB });
    const bg = areas.find((x) => x.district === 'bagerhat');
    ok(bg && bg.orders === 2 && bg.division === 'khulna', 'area report groups orders by district');

    // ── Same device: incognito / other browser / blocking ───────────────────
    const accD = new ObjectId();
    const DEV = { deviceId: 'aaaaaaaaaaaaaaaaaaaaaaaa', fpBrowser: 'bbbbbbbbbbbbbbbb', fpDevice: 'cccccccccccccccc' };
    const baseD = { ...base, accountId: accD };
    await Order.create({ ...baseD, orderNumber: 11, customer: { name: 'Rakib', phone: '01811000011', address: addr }, status: 'cancelled', tracking: { ...DEV, ip: '103.10.20.30', net: '103.10.20' } });
    const scoreWith = (phone, tr) => assessRisk({ accountId: accD, customer: { name: 'Rahim', phone, address: addr }, tracking: { userAgent: PHONE_UA, ...tr } });
    const incog = await scoreWith('01911000022', { deviceId: 'dddddddddddddddddddddddd', fpBrowser: DEV.fpBrowser, fpDevice: 'abababababababab', ip: '103.10.20.31', net: '103.10.20' });
    const twin = await scoreWith('01911000022', { deviceId: 'dddddddddddddddddddddddd', fpBrowser: DEV.fpBrowser, fpDevice: DEV.fpDevice, ip: '9.8.7.6', net: '9.8.7' });
    ok(twin.score === 0, 'same model + browser version on another network → not matched (different person)');
    ok(incog.score === 40 && incog.reasons.some((r) => /Same device ordered with 1 other number/.test(r)) && incog.reasons.some((r) => /from this device cancelled/.test(r)), 'incognito (new id, same browser print) with a new number → caught (+40)');
    const otherBrowser = await scoreWith('01911000022', { deviceId: 'eeeeeeeeeeeeeeeeeeeeeeee', fpBrowser: 'ffffffffffffffff', fpDevice: DEV.fpDevice, ip: '103.10.20.99', net: '103.10.20' });
    ok(otherBrowser.score === 40, 'other browser, same phone + same network → caught');
    const sameModelElsewhere = await scoreWith('01911000022', { deviceId: 'eeeeeeeeeeeeeeeeeeeeeeee', fpBrowser: 'ffffffffffffffff', fpDevice: DEV.fpDevice, ip: '5.6.7.8', net: '5.6.7' });
    ok(sameModelElsewhere.score === 0, 'same phone model on another network → not matched (no false alarm)');
    const sameNumber = await scoreWith('01811000011', { ...DEV, ip: '103.10.20.30', net: '103.10.20' });
    ok(!sameNumber.reasons.some((r) => /other number/.test(r)), 'same device + same number is not "other numbers"');

    await setBlocked(accD, { device: { ...DEV, ip: '103.10.20.30' } });
    invalidateSettingsCache();
    const gd = await getFraudGuard(accD);
    ok(gd.blockedDevices.length === 3, 'blocking a device stores its 3 fingerprint codes');
    const tryDev = (tr) => blocked(() => checkBlocked({ accountId: accD, phone: '01999000001', ip: tr.ip, tracking: tr }));
    ok((await tryDev({ deviceId: 'dddddddddddddddddddddddd', fpBrowser: DEV.fpBrowser, ip: '103.10.20.5' })) === 'blocked-device', 'blocked device refused in incognito');
    ok((await tryDev({ deviceId: 'dddddddddddddddddddddddd', fpBrowser: DEV.fpBrowser, ip: '9.9.9.1' })) === '', 'same browser print on another network is not blocked');
    ok((await tryDev({ deviceId: DEV.deviceId, ip: '9.9.9.1' })) === 'blocked-device', 'the stored device id is blocked on any network');
    ok((await tryDev({ fpDevice: DEV.fpDevice, ip: '103.10.20.77' })) === 'blocked-device', 'blocked device refused in another browser on the same network');
    ok((await tryDev({ fpDevice: DEV.fpDevice, ip: '8.8.4.4' })) === '', 'same model elsewhere is not blocked');
    await setBlocked(accD, { device: { ...DEV, ip: '103.10.20.30' }, blocked: false });
    invalidateSettingsCache();
    ok((await getFraudGuard(accD)).blockedDevices.length === 0, 'unblock device clears its codes');
    await saveFraudGuard(accD, { ...(await getFraudGuard(accD)), maxPerDevice: 1 });
    invalidateSettingsCache();
    await Order.updateOne({ orderNumber: 11, accountId: accD }, { $set: { createdAt: new Date() } });
    ok((await tryDev({ fpBrowser: DEV.fpBrowser, ip: '103.10.20.200' })) === 'device-limit', '1 order per device per day → second refused');

    // Checkout stores the fingerprint; junk values are ignored
    const od = await createOrder(pay({ name: 'Nadim', phone: '01688000123', address: 'বাগেরহাট সদর, রোড ১' }, { ...DEV, deviceId: 'abcabcabcabcabcabcabcabc' }), { accountId: accB, ip: '2404:1c40:444:a77b:5880::1' });
    ok(od.tracking.fpDevice === DEV.fpDevice && od.tracking.deviceId === 'abcabcabcabcabcabcabcabc' && od.tracking.net === '2404:1c40:444:a77b', 'order stores device codes + IPv6 /64 network');

    return t.result();
  },
};
