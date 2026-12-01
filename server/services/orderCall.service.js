import mongoose from 'mongoose';
import { nanoid } from 'nanoid';
import { Order } from '../models/index.js';
import { getFunnelSetting } from './settings.service.js';
import { normalizeStoreInfo } from './storeInfo.js';

/**
 * Order confirmation "call": right after checkout the landing page shows a
 * phone-call style screen. Accepting it plays the merchant's uploaded voice
 * message, then the customer taps Confirm or Cancel.
 *
 * It is a web screen, not a telephone call: no carrier, no per-call cost, and
 * it only reaches customers still on the page.
 *
 * The customer's answer is stored beside the order (order.orderCall + a note).
 * It deliberately never touches order.status — staff decide what to do with it,
 * so CRM sync, courier and pixel events are unaffected.
 */
export const ORDER_CALL_KEY = 'orderCall';
const DEFAULTS = { enabled: false, callerName: '', callerPhone: '', callerImage: '', audioUrl: '', texts: {} };
const UPLOAD_URL = /^\/public\/uploads\/[\w.-]+$/;
const MAX_TEXT = 120;

/** Customer-facing wording. Each merchant can override any of it per funnel;
 *  a blank field keeps the default. */
export const DEFAULT_TEXTS = {
  defaultName: 'অর্ডার কনফার্মেশন',
  ringing: 'অর্ডার কনফার্মেশন কল আসছে…',
  accept: 'রিসিভ করুন',
  decline: 'কেটে দিন',
  answerPrompt: 'আপনার উত্তর দিন',
  confirm: 'কনফার্ম করুন',
  cancel: 'বাতিল করুন',
  later: 'এখন না',
  totalLabel: 'মোট:',
  cancelAsk: 'আপনি কি সত্যিই অর্ডারটি বাতিল করতে চান?',
  cancelBack: 'না, ফিরে যাই',
  cancelYes: 'হ্যাঁ, বাতিল করুন',
  thanksConfirmed: 'ধন্যবাদ! আপনার উত্তর আমরা পেয়েছি।',
  thanksCancelled: 'আপনার অনুরোধ আমরা পেয়েছি। আমাদের প্রতিনিধি যোগাযোগ করবেন।',
  sendFailed: 'পাঠানো যায়নি — আবার চেষ্টা করুন।',
};

const NOTE_TEXT = {
  confirmed: 'Customer confirmed this order on the call screen.',
  cancelled: 'Customer asked to cancel this order on the call screen.',
};

/** Keep only known keys with a non-blank value. */
function cleanTexts(raw) {
  const out = {};
  for (const key of Object.keys(DEFAULT_TEXTS)) {
    const v = String(raw?.[key] ?? '').trim().slice(0, MAX_TEXT);
    if (v) out[key] = v;
  }
  return out;
}

/** The first helpline number of a funnel, used when no caller number is set. */
async function fallbackPhone(productId, accountId) {
  const info = await getFunnelSetting('storeInfo', productId, accountId, null);
  return normalizeStoreInfo(info).phone;
}

/** Sanitize a submitted config. Media must be our own uploads (rendered on the
 *  public page, so an arbitrary external URL is never accepted). */
export function normalizeOrderCall(raw = {}) {
  const media = (v) => (UPLOAD_URL.test(String(v || '')) ? String(v) : '');
  return {
    enabled: !!raw.enabled,
    callerName: String(raw.callerName || '').trim().slice(0, 60),
    callerPhone: String(raw.callerPhone || '').replace(/[^\d+\-\s()]/g, '').trim().slice(0, 20),
    texts: cleanTexts(raw.texts),
    callerImage: media(raw.callerImage),
    audioUrl: media(raw.audioUrl),
  };
}

export async function getOrderCallConfig(productId, accountId = null) {
  const stored = await getFunnelSetting(ORDER_CALL_KEY, productId, accountId, null);
  return { ...DEFAULTS, ...(stored || {}) };
}

/** A call needs a voice file — enabled without one would ring into silence. */
export function isOrderCallActive(cfg) {
  return !!(cfg?.enabled && cfg?.audioUrl);
}

/**
 * Prepare the call for a new order. Returns what the browser needs, or null when
 * the funnel has it off. Never throws: a call problem must not fail a checkout
 * that has already been saved.
 */
export async function startOrderCall(order) {
  try {
    const cfg = await getOrderCallConfig(order.productId, order.accountId || null);
    if (!isOrderCallActive(cfg)) return null;
    // Unguessable: this token is the customer's only credential, so nobody can
    // answer for someone else's order by guessing an order number.
    const token = nanoid(24);
    await Order.updateOne({ _id: order._id }, { $set: { 'orderCall.token': token } });
    const accountId = order.accountId || null;
    return {
      token,
      callerName: cfg.callerName,
      callerPhone: cfg.callerPhone || (await fallbackPhone(order.productId, accountId)),
      callerImage: cfg.callerImage,
      audioUrl: cfg.audioUrl,
      texts: { ...DEFAULT_TEXTS, ...cleanTexts(cfg.texts) },
    };
  } catch (err) {
    console.error('[order-call] could not start:', err.message);
    return null;
  }
}

const STAMPS = { shown: 'orderCall.shownAt', accepted: 'orderCall.acceptedAt', declined: 'orderCall.declinedAt' };

/**
 * Record a step of the call. The first answer is final: a repeated tap (or a
 * replayed request) can't flip it or add a second note.
 * @returns {Promise<{ found: boolean, response?: string }>}
 */
export async function recordOrderCallEvent(token, event) {
  if (typeof token !== 'string' || !/^[\w-]{16,40}$/.test(token)) return { found: false };
  const now = new Date();

  if (STAMPS[event]) {
    const field = STAMPS[event];
    await Order.updateOne({ 'orderCall.token': token, [field]: null }, { $set: { [field]: now } });
  } else if (NOTE_TEXT[event]) {
    var answered = await Order.updateOne(
      { 'orderCall.token': token, 'orderCall.response': '' },
      {
        $set: { 'orderCall.response': event, 'orderCall.respondedAt': now },
        $push: { notes: { text: NOTE_TEXT[event], by: 'Customer', at: now } },
      }
    );
  } else {
    return { found: false };
  }

  const order = await Order.findOne({ 'orderCall.token': token })
    .select('orderCall.response orderNumber total offerId productId accountId customer deliveryZoneName tracking')
    .lean();
  if (!order) return { found: false };
  return {
    found: true,
    response: order.orderCall?.response || '',
    // true only for the request that actually recorded "confirmed" (not repeats).
    justConfirmed: event === 'confirmed' && !!answered?.modifiedCount,
    order,
  };
}

/** Funnel totals for the admin page (last 30 days). */
export async function getOrderCallStats(productId, accountId = null) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const oid = (v) => (v && mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(v) : null);
  const sum = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
  const [row] = await Order.aggregate([
    { $match: { accountId: oid(accountId), productId: oid(productId), createdAt: { $gte: since }, 'orderCall.shownAt': { $ne: null } } },
    {
      $group: {
        _id: null,
        shown: { $sum: 1 },
        accepted: sum({ $gt: ['$orderCall.acceptedAt', null] }),
        confirmed: sum({ $eq: ['$orderCall.response', 'confirmed'] }),
        cancelled: sum({ $eq: ['$orderCall.response', 'cancelled'] }),
      },
    },
  ]);
  return { shown: row?.shown || 0, accepted: row?.accepted || 0, confirmed: row?.confirmed || 0, cancelled: row?.cancelled || 0 };
}

export default { normalizeOrderCall, getOrderCallConfig, isOrderCallActive, startOrderCall, recordOrderCallEvent, getOrderCallStats };
