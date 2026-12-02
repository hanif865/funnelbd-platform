import mongoose from 'mongoose';

// Our record of an ad created through the guided launch. It is an audit trail of
// a money-adjacent action: what plan was approved, which Meta objects it created,
// and when/who activated it (the step that actually starts spending). Everything
// is created PAUSED; `active` is only reached via an explicit activate call.
export const AD_LAUNCH_STATUSES = ['paused', 'active', 'failed'];

const adLaunchSchema = new mongoose.Schema(
  {
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null, index: true },

    name: { type: String, default: '' },
    status: { type: String, enum: AD_LAUNCH_STATUSES, default: 'paused' },

    // Meta Graph object ids created, in creation order.
    campaignId: { type: String, default: '' },
    adsetId: { type: String, default: '' },
    creativeId: { type: String, default: '' },
    adId: { type: String, default: '' },

    objective: { type: String, default: '' },
    optimizationGoal: { type: String, default: '' },
    dailyBudget: { type: Number, default: 0 }, // TAKA per day (what the user entered)
    currency: { type: String, default: '' }, // ad account currency at creation
    budgetNative: { type: Number, default: 0 }, // daily budget actually sent to Meta, in `currency`
    destinationUrl: { type: String, default: '' },

    // Snapshot of the approved plan (audit — what the human signed off on).
    plan: { type: mongoose.Schema.Types.Mixed, default: {} },

    activatedAt: { type: Date, default: null },
    activatedBy: { type: String, default: '' },
    pausedBy: { type: String, default: '' },
    error: { type: String, default: '' },
  },
  { timestamps: true, collection: 'adlaunches' }
);

adLaunchSchema.index({ accountId: 1, createdAt: -1 });

export const AdLaunch = mongoose.model('AdLaunch', adLaunchSchema);
export default AdLaunch;
