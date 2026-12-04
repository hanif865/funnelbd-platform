import mongoose from 'mongoose';

export const ORDER_STATUSES = [
  'new', // নতুন
  'confirmed', // কনফার্মড
  'shipped', // কুরিয়ারে পাঠানো
  'delivered', // ডেলিভারড
  'cancelled', // ক্যানসেল
  'returned', // রিটার্ন
  'hold', // হোল্ড
];

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    by: { type: String, default: 'system' }, // admin name or 'system'
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const noteSchema = new mongoose.Schema(
  {
    text: { type: String, required: true },
    by: { type: String, default: 'system' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: Number, required: true, unique: true },

    // The funnel (product) this order came from. Stamped from the offer at
    // creation; backfilled for old orders by the default-funnel migration.
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null, index: true },

    customer: {
      name: { type: String, required: true, trim: true },
      phone: { type: String, required: true, trim: true }, // normalized 8801XXXXXXXXX
      address: { type: String, required: true, trim: true },
    },

    // Answers to dynamic (non-core) form fields, keyed by field.name.
    customFields: { type: mongoose.Schema.Types.Mixed, default: {} },
    customFieldLabels: { type: mongoose.Schema.Types.Mixed, default: {} },
    variantSummary: { type: String, default: '' },

    offerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer', required: true },
    offerTitle: { type: String, default: '' }, // snapshot for history
    unitPrice: { type: Number, required: true }, // snapshot of offer price
    quantity: { type: Number, required: true, min: 1 },

    deliveryZoneId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryZone', default: null },
    deliveryZoneName: { type: String, default: '' }, // snapshot
    deliveryCharge: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },

    subtotal: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },

    status: { type: String, enum: ORDER_STATUSES, default: 'new' },
    statusHistory: { type: [statusHistorySchema], default: [] },
    notes: { type: [noteSchema], default: [] },
    // Courier-status pixel events already fired (delivered/cancelled/returned) —
    // so a status flip-flop never double-sends the same conversion.
    trackedCourierEvents: { type: [String], default: [] },

    // Attribution + identifiers captured at order time — the fuel for
    // server-side Purchase events (Phase 2).
    tracking: {
      fbp: { type: String, default: '' },
      fbc: { type: String, default: '' },
      fbclid: { type: String, default: '' },
      gclid: { type: String, default: '' },
      ttclid: { type: String, default: '' },
      ttp: { type: String, default: '' },
      wbraid: { type: String, default: '' },
      gbraid: { type: String, default: '' },
      campaignId: { type: String, default: '' },
      adId: { type: String, default: '' },
      adsetId: { type: String, default: '' },
      utm: {
        source: { type: String, default: '' },
        medium: { type: String, default: '' },
        campaign: { type: String, default: '' },
        content: { type: String, default: '' },
        term: { type: String, default: '' },
        id: { type: String, default: '' },
      },
      ip: { type: String, default: '' },
      userAgent: { type: String, default: '' },
      // Visitor location by IP (Cloudflare) — fallback when the address has no district.
      geoCity: { type: String, default: '' },
      geoRegion: { type: String, default: '' },
      geoCountry: { type: String, default: '' }, // 2-letter, lowercase (Cloudflare)
      fillMs: { type: Number, default: null }, // first form touch → submit
      webdriver: { type: Boolean, default: false }, // automated browser flag
      // Device fingerprint (fake-order protection): deviceId = stored on the
      // device; fpBrowser = same browser even in incognito / cleared cookies;
      // fpDevice = same hardware across browsers (matched with the network).
      deviceId: { type: String, default: '' },
      fpBrowser: { type: String, default: '' },
      fpDevice: { type: String, default: '' },
      net: { type: String, default: '' }, // network prefix of the IP (/24 or /64)
      eventId: { type: String, default: '' }, // shared browser+server Purchase dedup id
      externalId: { type: String, default: '' }, // raw session id (hashed at send time)
      gaClientId: { type: String, default: '' }, // GA4 _ga client id for MP stitching
    },

    // Where the customer is, from the typed address (else the delivery zone).
    area: {
      district: { type: String, default: '' },
      division: { type: String, default: '' },
    },
    // Fake-order risk at order time (see risk.service). Never changes status.
    risk: {
      score: { type: Number, default: 0 },
      level: { type: String, default: '' }, // low | medium | high ('' = not scored)
      reasons: { type: [String], default: [] },
      courierPts: { type: Number, default: 0 }, // part of score from courierCheck
    },
    // Courier-wide parcel history for this number (SafeCommerce Courier API).
    courierCheck: {
      type: new mongoose.Schema({
        ok: Boolean,
        total: Number,
        delivered: Number,
        cancelled: Number,
        ratio: Number, // % delivered
        level: String, // safe | medium | high | new | unknown
        badge: String,
        advice: String,
        couriers: [{ _id: false, name: String, total: Number, delivered: Number, cancelled: Number, ratio: Number }],
        remaining: Number,
        code: String,
        error: String,
        lastError: String,
        checkedAt: Date,
      }, { _id: false }),
      default: undefined,
    },

    // Attribution source bucket derived from utm/click ids for dashboard.
    source: { type: String, default: 'Direct' }, // Facebook|Google|TikTok|Direct

    courier: {
      provider: { type: String, default: '' },
      consignmentId: { type: String, default: '' },
      trackingCode: { type: String, default: '' },
    },

    // Order confirmation "call" on the thank-you screen. Stored beside the order
    // on purpose: the customer's answer never changes `status`.
    orderCall: {
      token: { type: String, select: false }, // the customer's credential — never sent to admin lists
      shownAt: { type: Date, default: null },
      acceptedAt: { type: Date, default: null },
      declinedAt: { type: Date, default: null },
      response: { type: String, enum: ['', 'confirmed', 'cancelled'], default: '' },
      respondedAt: { type: Date, default: null },
    },

    // Last revision applied from the CRM reverse-sync (stale updates ignored).
    crmRev: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'orders' }
);

orderSchema.index({ 'customer.phone': 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ 'orderCall.token': 1 }, { sparse: true });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ accountId: 1, 'tracking.ip': 1, createdAt: -1 });
orderSchema.index({ accountId: 1, 'tracking.deviceId': 1 }, { partialFilterExpression: { 'tracking.deviceId': { $gt: '' } } });
orderSchema.index({ accountId: 1, 'tracking.fpBrowser': 1 }, { partialFilterExpression: { 'tracking.fpBrowser': { $gt: '' } } });
orderSchema.index({ accountId: 1, 'tracking.fpDevice': 1 }, { partialFilterExpression: { 'tracking.fpDevice': { $gt: '' } } });

export const Order = mongoose.model('Order', orderSchema);
export default Order;
