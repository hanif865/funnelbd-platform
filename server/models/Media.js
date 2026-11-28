import mongoose from 'mongoose';

/**
 * An image in an account's media library. Every image uploaded through the
 * admin panel (product photos, offer images, library uploads) gets a row, so
 * the library shows them all. Files live in public/uploads as optimized WebP
 * (+ responsive -240/-480/-800 variants).
 */
const mediaSchema = new mongoose.Schema(
  {
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    url: { type: String, required: true }, // /public/uploads/<id>.webp
    name: { type: String, default: '', trim: true, maxlength: 160 },
    width: Number,
    height: Number,
    bytes: Number,
    originalBytes: Number,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  },
  { timestamps: true, collection: 'media' }
);

mediaSchema.index({ accountId: 1, createdAt: -1 });
mediaSchema.index({ url: 1 });

export const Media = mongoose.model('Media', mediaSchema);
export default Media;
