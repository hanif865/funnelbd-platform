import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null, index: true },
    name: { type: String, required: true, trim: true }, // hero headline
    // Slug is unique within an account (two tenants may both use "checkout").
    slug: { type: String, required: true, trim: true, lowercase: true },
    template: { type: String, default: 'classic' }, // landing colour theme key
    layout: { type: String, default: 'classic' },   // landing design/structure key
    description: { type: String, default: '' }, // benefit rich text (HTML)
    images: { type: [String], default: [] }, // hero gallery
    // Landing-page content editable from the admin Page Editor.
    content: {
      brandTagline: { type: String, default: 'অরিজিনাল পণ্যের প্রতিশ্রুতি – আপনার বিশ্বস্ত অনলাইন হাট' },
      checkoutBadge: { type: String, default: '⚡ দ্রুততম চেকআউট' },
      checkoutTitle: { type: String, default: 'অর্ডার কনফার্ম করতে নিচের ফর্মটি পূরণ করুন' },
      checkoutSubtitle: { type: String, default: 'সঠিক তথ্য দিয়ে ফর্মটি পূরণ করুন, দ্রুততম সময়ে আপনার ঠিকানায় পণ্য পৌঁছে দেওয়া হবে।' },
      offersTitle: { type: String, default: 'আপনার পছন্দের প্রোডাক্ট সিলেক্ট করুন' },
      buttonText: { type: String, default: 'অর্ডার কনফার্ম করুন' },
      sizeChartImage: { type: String, default: '' },
      heroBadge1: { type: String, default: '🔥 ধামাকা অফার' },
      heroBadge2: { type: String, default: '⭐ ১০০% অরিজিনাল প্রিমিয়াম কোয়ালিটি' },
      trendingBadge: { type: String, default: '🔥 হট ট্রেন্ডিং কালেকশন ২০২৬' },
      subheadline: { type: String, default: '' },      // bold headline under gallery
      heroSubtext: { type: String, default: '' },       // quote / description under headline
      heroHighlight: { type: String, default: 'ইনস্ট্যান্ট স্লিম লুক, নিয়মিত ব্যবহারেই কমবে পেটের মেদ' },
      videoUrl: { type: String, default: '' },          // optional YouTube shorts / video embed
      benefitTitle: { type: String, default: 'কেন কিনবেন?' },
      usageTitle: { type: String, default: 'কতক্ষণ ব্যবহার করবেন' },
      usageHtml: { type: String, default: '' },         // usage instructions (HTML)
      infoBar: { type: String, default: '' },           // black bar (size/color info)
      reviewsTitle: { type: String, default: 'সম্মানিত গ্রাহকদের মতামত' },
      reviewImages: { type: [String], default: [] },
      // Hero section layout (partials/hero.ejs). 'gallery' = original slider only.
      heroStyle: { type: String, default: 'gallery' },
      heroImageMode: { type: String, enum: ['gallery', 'single', 'video'], default: 'gallery' },
      heroVideo: { type: String, default: '' },        // MP4/WebM, plays muted on loop (heroImageMode = video)
      heroVideoVolume: { type: Number, default: 80, min: 0, max: 100 }, // when the visitor taps "sound on"
      heroImage: { type: String, default: '' },        // used when heroImageMode = single (and by "overlay")
      heroTitle: { type: String, default: '' },        // falls back to product.name
      heroDescription: { type: String, default: '' },  // falls back to subheadline
      heroAfterText: { type: String, default: '' },    // extra text after the image
      galleryAutoplay: { type: Boolean, default: true },
      // Landing font: 'hind' (Hind Siliguri) or 'solaiman' (SolaimanLipi).
      fontFamily: { type: String, enum: ['hind', 'solaiman'], default: 'hind' },
      // Background sound (starts on the visitor's first tap — browsers block
      // sound before that). Volume 0-100 set by the admin.
      bgAudioEnabled: { type: Boolean, default: false },
      bgAudioUrl: { type: String, default: '' },
      bgAudioVolume: { type: Number, default: 30, min: 0, max: 100 },
      bgAudioLoop: { type: Boolean, default: true },
    },
    // Drag-and-drop landing builder (Phase 1). When `enabled` and `html` is set,
    // the landing route renders the builder output (landing-builder.ejs) instead
    // of the fixed-section template; otherwise the `content` fields above are the
    // source of truth (backward-compatible). `html`/`css` are produced by the
    // admin GrapesJS editor; the checkout/gallery stay live via `fk-dyn-*` block
    // placeholders the server replaces with the real partials.
    builder: {
      enabled: { type: Boolean, default: false },
      html: { type: String, default: '' },
      css: { type: String, default: '' },
    },
    // Block page builder (server/blocks): a list of ready-made blocks with
    // their field values. When enabled it is the landing page.
    pageBlocks: {
      enabled: { type: Boolean, default: false },
      blocks: { type: [mongoose.Schema.Types.Mixed], default: [] },
    },
    pageBlocksHistory: {
      type: [{ blocks: [mongoose.Schema.Types.Mixed], savedAt: Date }],
      default: [],
    },
    // Previous builder designs (newest first, max 10) — restore after a bad save.
    builderHistory: {
      type: [{ html: String, css: String, savedAt: Date }],
      default: [],
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'products' }
);

// Slug unique per account (not globally).
productSchema.index({ accountId: 1, slug: 1 }, { unique: true });

export const Product = mongoose.model('Product', productSchema);
export default Product;
