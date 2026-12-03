import mongoose from 'mongoose';

/**
 * A browser/phone that asked for push notifications (Web Push). One row per
 * device endpoint; tied to the tenant + the admin who turned it on.
 */
const pushSubscriptionSchema = new mongoose.Schema(
  {
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    device: { type: String, default: '' }, // short label from the user agent
    events: { newOrder: { type: Boolean, default: true } },
    lastOkAt: { type: Date, default: null },
    failures: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const PushSubscription = mongoose.model('PushSubscription', pushSubscriptionSchema);
export default PushSubscription;
