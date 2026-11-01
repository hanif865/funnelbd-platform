import { Product, Offer, FormField, DeliveryZone } from '../models/index.js';
import { setSetting } from './settings.service.js';

/**
 * Seed a brand-new account with a working starter funnel so it can take orders
 * immediately: one product at /funnel-step/checkout/, the three core checkout
 * fields plus size/colour, two delivery zones and one offer. All stamped with
 * the account. Customer-facing copy stays in Bangla; the owner edits it after.
 */
// What a checkout cannot work without: an order needs a customer name, phone and
// address, and a delivery zone to price against.
export const CORE_FIELD_NAMES = ['name', 'phone', 'address'];
const CORE_FIELDS = [
  { label: 'আপনার নাম', name: 'name', type: 'text', placeholder: 'পুরো নাম লিখুন' },
  { label: 'মোবাইল নম্বর', name: 'phone', type: 'text', placeholder: '01XXXXXXXXX' },
  { label: 'সম্পূর্ণ ঠিকানা', name: 'address', type: 'textarea', placeholder: 'গ্রাম/বাসা, থানা, জেলা' },
];

/**
 * Give a funnel whichever checkout basics it lacks: the core form fields, and
 * delivery zones if it has none. Existing fields and zones are left alone.
 */
export async function ensureCheckoutBasics(accountId, productId) {
  const existing = await FormField.find({ accountId, productId }).select('name order').lean();
  const have = new Set(existing.map((f) => f.name));
  const lastOrder = Math.max(0, ...existing.map((f) => f.order || 0));
  const missing = CORE_FIELDS.filter((f) => !have.has(f.name));
  if (missing.length) {
    await FormField.create(
      missing.map((f, i) => ({ ...f, accountId, productId, required: true, active: true, isCore: true, order: lastOrder + i + 1 }))
    );
  }
  if (!(await DeliveryZone.exists({ accountId, productId }))) {
    await DeliveryZone.create([
      { accountId, productId, name: 'ঢাকার ভিতরে', charge: 60, isDefault: true, active: true, order: 1 },
      { accountId, productId, name: 'ঢাকার বাইরে', charge: 120, isDefault: false, active: true, order: 2 },
    ]);
  }
}

export async function provisionStarterFunnel(accountId, { name = 'আমার প্রোডাক্ট' } = {}) {
  const product = await Product.create({
    accountId,
    name,
    slug: 'checkout',
    active: true,
    content: {
      offersTitle: 'আপনার প্যাকেজ বাছাই করুন',
      buttonText: 'অর্ডার কনফার্ম করুন',
    },
  });

  await ensureCheckoutBasics(accountId, product._id);

  await Offer.create({ accountId, productId: product._id, title: '১ পিস', price: 0, quantity: 1, isDefault: true, active: true, order: 1 });

  // Sensible per-account defaults so a new store behaves well out of the box
  // (duplicate guard on; a store-info shell to fill in). SMS/courier stay empty.
  await setSetting('duplicateCooldown', accountId, {
    enabled: true,
    hours: 24,
    message: 'আপনার অর্ডারটি আমরা ইতিমধ্যে পেয়েছি! আমাদের টিম শীঘ্রই যোগাযোগ করবে।',
  });
  await setSetting('storeInfo', accountId, { phones: [], phone: '', address: '' });

  return product;
}

export default { provisionStarterFunnel, ensureCheckoutBasics, CORE_FIELD_NAMES };
