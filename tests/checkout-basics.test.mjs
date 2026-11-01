// A funnel must always be able to take orders: core fields + delivery zones.
import { callController as call, makeT, mongoose } from './_harness.mjs';
import { FormField, DeliveryZone, Order, Offer } from '../server/models/index.js';
import { createFunnel } from '../server/controllers/funnel.controller.js';
import { createField, updateField } from '../server/controllers/catalog.controller.js';
import { createOrder, OrderValidationError } from '../server/services/order.service.js';
import { ensureCheckoutBasics } from '../server/services/provision.service.js';

const { ObjectId } = mongoose.Types;
const FORM = { fullname: 'Karim', mobile: '01711000001', addr: 'Road 1, Dhaka' };

export default {
  name: 'Checkout basics: core fields + zones',
  seed: false,
  async fn() {
    const t = makeT('checkout-basics');
    const { ok } = t;

    // ── An account's first funnel works straight away ───────────────────────
    const accountId = new ObjectId();
    const made = await call(createFunnel, { accountId, body: { name: 'First' } });
    const pid = made.body.funnel._id;
    const names = (await FormField.find({ productId: pid }).lean()).map((f) => f.name).sort();
    ok(names.join() === 'address,name,phone', 'first funnel gets the core fields');
    ok((await DeliveryZone.countDocuments({ productId: pid })) === 2, 'first funnel gets delivery zones');
    await ensureCheckoutBasics(accountId, pid);
    ok((await FormField.countDocuments({ productId: pid })) === 3, 'ensureCheckoutBasics is idempotent');

    // ── A funnel broken the old way: fields under other names ───────────────
    const accB = new ObjectId();
    const pidB = new ObjectId();
    const custom = (name, label, type = 'text') => FormField.create({ accountId: accB, productId: pidB, name, label, type, required: true, active: true });
    const fName = await custom('fullname', 'Name');
    const fPhone = await custom('mobile', 'Phone', 'number');
    const fAddr = await custom('addr', 'Address', 'textarea');
    const size = await FormField.create({ accountId: accB, productId: pidB, name: 'size', label: 'Size', type: 'select', options: ['M'], active: true });
    const zone = await DeliveryZone.create({ accountId: accB, productId: pidB, name: 'Z', charge: 60, active: true });
    const offer = await Offer.create({ accountId: accB, productId: pidB, title: 'O', price: 500, quantity: 1, active: true });
    const payload = { offerId: String(offer._id), quantity: 1, deliveryZoneId: String(zone._id), fields: FORM };

    let err = null;
    await createOrder(payload, { accountId: accB }).catch((e) => { err = e; });
    ok(err instanceof OrderValidationError, 'missing core fields → clear validation error, not a raw 500');
    ok((await Order.countDocuments({ accountId: accB })) === 0, 'no broken order saved');

    const put = (f, coreRole) => call(updateField, { accountId: accB, params: { id: String(f._id) }, body: { coreRole } });
    ok((await put(fName, 'hacked')).status === 400, 'unknown core role rejected');
    ok((await put(size, 'phone')).status === 400, 'a dropdown cannot become a core field');
    ok((await put(fName, 'name')).status === 200, 'field mapped to name');
    ok((await put(fAddr, 'name')).status === 400, 'cannot map two fields to name');
    await put(fPhone, 'phone');
    await put(fAddr, 'address');
    const phone = await FormField.findById(fPhone._id).lean();
    ok(phone.name === 'phone' && phone.isCore && phone.required && phone.type === 'text', 'phone field becomes a core text field');

    const order = await createOrder({ ...payload, fields: { name: 'Karim', phone: '01711000001', address: 'Road 1, Dhaka' } }, { accountId: accB });
    ok(order.customer.name === 'Karim' && order.customer.phone === '01711000001', 'order succeeds after mapping');

    // ── Adding a core field by name ─────────────────────────────────────────
    const accC = new ObjectId();
    const pidC = new ObjectId();
    const add = (name) => call(createField, { accountId: accC, query: { funnel: String(pidC) }, body: { label: name, name, type: 'text' } });
    const added = await add('phone');
    ok(added.status === 201 && added.body.field.isCore && added.body.field.required, 'missing core field can be added and is locked as core');
    ok((await add('phone')).status === 400, 'a second phone field is refused');

    return t.result();
  },
};
