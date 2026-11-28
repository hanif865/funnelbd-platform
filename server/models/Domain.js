import mongoose from 'mongoose';

export const DOMAIN_TYPES = ['subdomain', 'custom'];

/**
 * A hostname that routes public traffic to an Account's funnels. Each Account
 * gets one `subdomain` (<slug>.<APP_DOMAIN>) on signup and may add `custom`
 * domains (their own theirshop.com), which need DNS + TLS (Cloudflare for SaaS or the built-in Let's Encrypt issuer)
 * before `verified` flips true. The request Host header is matched against
 * `host` to resolve which Account — and thus which funnels — to serve.
 */
const domainSchema = new mongoose.Schema(
  {
    host: { type: String, required: true, unique: true, lowercase: true, trim: true },
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    type: { type: String, enum: DOMAIN_TYPES, required: true },
    verified: { type: Boolean, default: false },
    isPrimary: { type: Boolean, default: false },
    // Custom-domain provisioning state.
    verificationToken: { type: String, default: '' }, // DNS TXT challenge
    cfHostnameId: { type: String, default: '' },       // Cloudflare for SaaS custom hostname id
    // HTTPS state (see services/tls.service.js).
    tls: {
      provider: { type: String, enum: ['', 'cloudflare', 'letsencrypt'], default: '' },
      status: { type: String, enum: ['none', 'pending', 'waiting_dns', 'active', 'error'], default: 'none' },
      error: { type: String, default: '' },
      issuedAt: Date,
      expiresAt: Date,
      lastAttemptAt: Date,
      attempts: { type: Number, default: 0 },
    },
  },
  { timestamps: true, collection: 'domains' }
);

export const Domain = mongoose.model('Domain', domainSchema);
export default Domain;
