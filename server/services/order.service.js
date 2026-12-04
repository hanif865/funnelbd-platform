import { notifyNewOrder } from './push.service.js';
import { assessRisk, checkBlocked, areaOf, deviceOf } from './risk.service.js';
import { autoCheckNewOrder } from './courierRatio.service.js';
import { nanoid } from 'nanoid';
import { Order, Counter, IncompleteOrder } from '../models/index.js';
import { getSettings, getFunnelSetting } from './settings.service.js';
import { CORE_FIELD_NAMES } from './provision.service.js';
import { reportError } from './systemErrors.js';
import { getCatalog, getFunnelFields, findActiveOffer, findActiveZone } from './catalog.cache.js';
import { normalizePhone, isValidBDPhone } from '../utils/phone.js';

/**
 * Thrown for expected, user-facing validation problems (bad phone, missing
 * field, etc.). The route handler turns these into a 422 with the message.
 */
export class OrderValidationError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = 'OrderValidationError';
    this.fields = fields; // { fieldName: 'error msg' }
  }
}

/** Signals a duplicate within cooldown — handled as a polite 200, not an error. */
export class DuplicateOrderError extends Error {
  constructor(message, existingOrder) {
    super(message);
    this.name = 'DuplicateOrderError';
    this.existingOrder = existingOrder;
  }
}

/**
 * Compute delivery charge, applying free-delivery rules from settings.
 *   - allFree: everything ships free
 *   - enabled + subtotal >= threshold: this order ships free
 */
export function computeDeliveryCharge(zoneCharge, subtotal, freeDelivery) {
  if (freeDelivery?.allFree) return 0;
  if (freeDelivery?.enabled && subtotal >= (freeDelivery.threshold || 0)) return 0;
  return zoneCharge;
}

/**
 * The authoritative price calculation. Never trusts client-sent totals — it
 * refetches the offer and zone and recomputes from scratch.
 *
 * Pricing model: an offer is a card (e.g. "2 pcs — 1,099৳"); the quantity
 * stepper multiplies that card. subtotal = offer.price × quantity.
 */
export async function calculatePricing({ offer: offerIn, offerId, quantity, deliveryZoneId, discount = 0, accountId = null }) {
  const offer = offerIn || (await findActiveOffer(offerId, accountId));
  if (!offer) throw new OrderValidationError('নির্বাচিত অফারটি এখন আর নেই।', { offerId: 'invalid' });

  const zone = await findActiveZone(deliveryZoneId, offer.accountId || accountId);
  if (!zone) {
    throw new OrderValidationError('ডেলিভারি এলাকা সঠিক নয়।', { deliveryZoneId: 'invalid' });
  }

  const qty = Math.max(1, Math.floor(Number(quantity) || 1));
  const subtotal = offer.price * qty;

  // Free-delivery rules are per funnel within the account.
  const freeDelivery = await getFunnelSetting('freeDelivery', offer.productId, offer.accountId || null, { enabled: false, threshold: 0, allFree: false });
  const deliveryCharge = computeDeliveryCharge(zone.charge, subtotal, freeDelivery);
  const validDiscount = Math.max(0, Math.min(Number(discount) || 0, 100));
  const total = Math.max(0, subtotal + deliveryCharge - validDiscount);

  return { offer, zone, quantity: qty, subtotal, deliveryCharge, discount: validDiscount, total };
}

/**
 * Validate the dynamic form answers against the live form_fields config.
 * Splits answers into the three core customer fields and the rest
 * (customFields). Enforces required + phone format server-side.
 */
export async function validateFields(fields = {}, productId = null, accountId = null) {
  const defs = productId ? await getFunnelFields(accountId, productId) : (await getCatalog(accountId)).fields;
  // A funnel without these can't produce a valid order. Stop with a clear reason
  // instead of failing later as a raw database validation error.
  const missingCore = CORE_FIELD_NAMES.filter((n) => !defs.some((d) => d.name === n));
  if (missingCore.length) {
    reportError('checkout:fields', new Error(`Funnel ${productId} cannot take orders: no "${missingCore.join('", "')}" field. Fix it under Checkout form.`));
    throw new OrderValidationError('এই মুহূর্তে অর্ডার নেওয়া যাচ্ছে না — অনুগ্রহ করে আমাদের কল করুন।', { _: 'config' });
  }

  const errors = {};
  const customer = {};
  const customFields = {};

  for (const def of defs) {
    const raw = fields[def.name];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    const isEmpty = value === undefined || value === null || value === '';

    if (def.required && isEmpty) {
      errors[def.name] = `${def.label} প্রয়োজন`;
      continue;
    }
    if (isEmpty) continue;

    // Option-based fields must match one of the configured options.
    if ((def.type === 'radio' || def.type === 'select') && def.options?.length) {
      if (!def.options.includes(value)) {
        errors[def.name] = `${def.label} সঠিক নয়`;
        continue;
      }
    }

    if (def.name === 'phone') {
      if (!isValidBDPhone(value)) {
        errors.phone = 'সঠিক মোবাইল নম্বর দিন (01XXXXXXXXX)';
        continue;
      }
      customer.phone = normalizePhone(value);
    } else if (def.name === 'name' || def.name === 'address') {
      customer[def.name] = String(value);
    } else {
      customFields[def.name] = value;
    }
  }

  if (Object.keys(errors).length) {
    throw new OrderValidationError('ফর্মে কিছু ভুল আছে।', errors);
  }

  const customFieldLabels = {};
  const variantParts = [];
  for (const def of defs) {
    if (!def.isCore && customFields[def.name] !== undefined) {
      customFieldLabels[def.name] = def.label;
      variantParts.push(`${def.label}: ${customFields[def.name]}`);
    }
  }
  const variantSummary = variantParts.join(' · ');

  return { customer, customFields, customFieldLabels, variantSummary };
}

/**
 * Duplicate guard: same phone within the cooldown window (default 24h).
 * Returns the offending order if a duplicate exists and the rule is enabled.
 */
export async function findDuplicate(phone, accountId = null) {
  const { duplicateCooldown } = await getSettings(['duplicateCooldown'], accountId);
  if (!duplicateCooldown?.enabled) return null;

  const hours = duplicateCooldown.hours || 24;
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  return Order.findOne({
    accountId,
    'customer.phone': phone,
    createdAt: { $gte: since },
    status: { $nin: ['cancelled'] },
  })
    .sort({ createdAt: -1 })
    .lean();
}

/**
 * Full order creation pipeline. Orchestrates validation, pricing, duplicate
 * check, and persistence. `meta` carries request-derived data (ip, ua,
 * tracking cookies, session id, attribution source).
 *
 * Throws OrderValidationError (→ 422) or DuplicateOrderError (→ polite 200).
 */
export async function createOrder(payload, meta = {}) {
  // Resolve the offer first so we know which funnel this order belongs to, and
  // validate the form against that funnel's fields.
  // Scope the offer lookup to the request's tenant (from the resolved host) so a
  // checkout can never reference another account's offer.
  const reqAccountId = meta.accountId || null;
  const offer = await findActiveOffer(payload.offerId, reqAccountId);
  if (!offer) throw new OrderValidationError('নির্বাচিত অফারটি এখন আর নেই।', { offerId: 'invalid' });
  const productId = offer.productId || null;
  const accountId = offer.accountId || null; // the tenant that owns this funnel

  const { customer, customFields, customFieldLabels, variantSummary } = await validateFields(payload.fields, productId, accountId);

  // Merchant's fake-order rules (blocked number/IP, foreign internet, per-IP
  // limit, numbers with past cancellations). Admin-created orders skip this.
  const device = deviceOf({ ...(payload.tracking || {}), ip: meta.ip });
  if (!meta.skipDuplicateCheck) await checkBlocked({ accountId, phone: customer.phone, ip: meta.ip, geo: meta.geo || {}, tracking: device });

  // Duplicate check before we spend an order number. Admin "convert to order"
  // passes skipDuplicateCheck since the admin is deliberately creating it.
  const dup = meta.skipDuplicateCheck ? null : await findDuplicate(customer.phone, accountId);
  if (dup) {
    const { duplicateCooldown } = await getSettings(['duplicateCooldown'], accountId);
    throw new DuplicateOrderError(duplicateCooldown?.message || 'আপনার অর্ডারটি আমরা ইতিমধ্যে পেয়েছি!', dup);
  }

  const pricing = await calculatePricing({
    offer,
    quantity: payload.quantity,
    deliveryZoneId: payload.deliveryZoneId,
    discount: payload.discount || 0,
    accountId,
  });

  const t = payload.tracking || {};
  const fillMs = Number.isFinite(Number(t.fillMs)) && Number(t.fillMs) > 0 ? Math.min(Math.round(Number(t.fillMs)), 864e5) : null;
  const trackingExtra = {
    geoCountry: meta.geo?.country || '',
    fillMs,
    webdriver: t.webdriver === true,
    ...device,
  };
  const area = areaOf(customer.address, pricing.zone?.name);
  const risk = meta.skipDuplicateCheck
    ? { score: 0, level: '', reasons: [] }
    : await assessRisk({ accountId, customer, tracking: { ip: meta.ip || '', userAgent: meta.userAgent || '', ...trackingExtra }, createdAt: new Date() }).catch(() => ({ score: 0, level: '', reasons: [] }));

  const orderNumber = await Counter.next('orderNumber', 1001);

  const order = await Order.create({
    orderNumber,
    accountId,
    productId,
    customer,
    customFields,
    customFieldLabels,
    variantSummary,
    offerId: pricing.offer._id,
    offerTitle: pricing.offer.title,
    unitPrice: pricing.offer.price,
    quantity: pricing.quantity,
    deliveryZoneId: pricing.zone._id,
    deliveryZoneName: pricing.zone.name,
    deliveryCharge: pricing.deliveryCharge,
    discount: pricing.discount,
    subtotal: pricing.subtotal,
    total: pricing.total,
    status: 'new',
    statusHistory: [{ status: 'new', by: 'system', at: new Date() }],
    tracking: {
      fbp: t.fbp || '',
      fbc: t.fbc || '',
      fbclid: t.fbclid || '',
      gclid: t.gclid || '',
      ttclid: t.ttclid || '',
      ttp: t.ttp || '',
      wbraid: t.wbraid || '',
      gbraid: t.gbraid || '',
      campaignId: t.campaignId || '',
      adId: t.adId || '',
      adsetId: t.adsetId || '',
      utm: t.utm || {},
      ip: meta.ip || '',
      userAgent: meta.userAgent || '',
      geoCity: meta.geo?.city || '',
      geoRegion: meta.geo?.region || '',
      ...trackingExtra,
      // Server generates the Purchase dedup id; returned to the browser so its
      // Purchase pixel fires with the same id and the platforms dedupe.
      eventId: t.eventId || meta.eventId || ('pur_' + nanoid()),
      externalId: meta.externalId || '', // raw session id, hashed at send time
      gaClientId: t.gaClientId || '',
    },
    source: meta.source || deriveSource(t),
    area,
    risk,
  });

  // The sale is now a real order, so it must not linger in the recovery
  // workflow. Convert every still-recoverable incomplete entry for this phone
  // — not just the current session's — so an abandoned checkout from an earlier
  // visit (a different session/cookie, same number) can't show up in both the
  // Incomplete list and Orders at once. Fire-and-forget; never blocks the order.
  // Push "new order" to the account's phones/desktops (PWA). Never blocks.
  notifyNewOrder(order).catch(() => {});
  // Courier-wide delivery ratio for this number (SafeCommerce Courier API), if
  // turned on. Runs after the order is saved, so checkout never waits on it.
  if (!meta.skipDuplicateCheck) autoCheckNewOrder(order).catch(() => {});

  if (customer.phone) {
    IncompleteOrder.updateMany(
      { accountId, phone: customer.phone, status: { $in: ['new', 'called'] } },
      { $set: { status: 'converted' } }
    ).catch(() => {});
  }

  return order;
}

/**
 * Rough attribution bucket from click ids / utm for the dashboard.
 * Note: fbp is deliberately NOT used — it's set for every visitor, not only
 * those arriving from Facebook. Only the click id (fbc/fbclid) proves a FB click.
 */
export function deriveSource(tracking = {}) {
  if (tracking.fbc || tracking.fbclid || tracking.campaignId || /facebook|fb|ig|instagram/i.test(tracking?.utm?.source || '')) return 'Facebook';
  if (tracking.ttclid || /tiktok/i.test(tracking?.utm?.source || '')) return 'TikTok';
  if (tracking.gclid || tracking.wbraid || tracking.gbraid || /google/i.test(tracking?.utm?.source || '')) return 'Google';
  if (tracking?.utm?.source) return tracking.utm.source;
  return 'Direct';
}

export default {
  createOrder,
  calculatePricing,
  validateFields,
  findDuplicate,
  computeDeliveryCharge,
  deriveSource,
  OrderValidationError,
  DuplicateOrderError,
};
