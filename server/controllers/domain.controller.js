import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Domain } from '../models/index.js';
import { config } from '../config/index.js';
import { invalidateDomainCache, verifyTxtOwnership, CHALLENGE_PREFIX } from '../services/domain.service.js';
import { tlsMode, provisionDomainTls, teardownDomainTls } from '../services/tls.service.js';

function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

function cleanHost(h) {
  return String(h || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
}

// Hostname like shop.example.com (at least one dot, valid labels).
const HOST_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

/**
 * Where a tenant points their domain so traffic (and HTTPS) reaches us.
 *  - cloudflare: CNAME -> the proxied fallback origin of Cloudflare for SaaS.
 *  - acme/off:   A -> server IP (works for root domains too), or CNAME -> a
 *                DNS-only target. Never CNAME to a Cloudflare-proxied app
 *                domain: Cloudflare blocks that cross-account (error 1014).
 */
function routeRecord(host) {
  if (tlsMode() === 'cloudflare') {
    return { type: 'CNAME', name: host, value: config.cloudflare.fallbackHost || config.appDomain };
  }
  if (config.tls.serverIp) return { type: 'A', name: host, value: config.tls.serverIp };
  return { type: 'CNAME', name: host, value: config.tls.cnameTarget || config.appDomain };
}

/** DNS records a tenant must add to connect + prove ownership of a custom domain. */
function dnsInstructions(host, token) {
  return {
    route: routeRecord(host),
    // Prove ownership.
    txt: { type: 'TXT', name: `${CHALLENGE_PREFIX}.${host}`, value: token },
  };
}

/** Admin-panel shape of a domain. */
function present(d) {
  return {
    ...d,
    instructions: d.type === 'custom' && !d.verified ? dnsInstructions(d.host, d.verificationToken) : null,
    // Still useful after verification (e.g. HTTPS waiting on DNS).
    route: d.type === 'custom' ? routeRecord(d.host) : null,
  };
}

/** GET /api/admin/domains → this account's domains + the add-domain context. */
export async function listDomains(req, res, next) {
  try {
    const domains = await Domain.find({ accountId: acct(req) }).sort({ createdAt: 1 }).lean();
    res.json({
      domains: domains.map(present),
      appDomain: config.appDomain,
      tlsMode: tlsMode(),
      tlsAuto: tlsMode() !== 'off',
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/domains → connect a custom domain (unverified until DNS is set). */
export async function addDomain(req, res, next) {
  try {
    const accountId = acct(req);
    if (!accountId) return res.status(400).json({ error: 'No account is associated with your login yet.' });
    const host = cleanHost(req.body?.host);
    if (!HOST_RE.test(host)) return res.status(400).json({ error: 'Enter a valid domain, e.g. shop.example.com' });
    if (host === config.appDomain || host.endsWith('.' + config.appDomain)) {
      return res.status(400).json({ error: `${config.appDomain} subdomains are managed automatically — add your own domain here.` });
    }
    if (await Domain.findOne({ host })) return res.status(400).json({ error: 'This domain is already connected.' });

    const verificationToken = 'fbd-verify-' + crypto.randomBytes(12).toString('hex');
    const domain = await Domain.create({ host, accountId, type: 'custom', verified: false, verificationToken });
    invalidateDomainCache();
    res.status(201).json({ ok: true, domain, instructions: dnsInstructions(host, verificationToken) });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/domains/:id/verify → check the TXT record, then provision TLS. */
export async function verifyDomain(req, res, next) {
  try {
    const domain = await Domain.findOne({ _id: req.params.id, accountId: acct(req) });
    if (!domain) return res.status(404).json({ error: 'Domain not found.' });
    if (domain.type !== 'custom') return res.status(400).json({ error: 'Only custom domains need verification.' });

    const owned = await verifyTxtOwnership(domain.host, domain.verificationToken);
    if (!owned) {
      return res.json({ ok: false, verified: false, error: 'The TXT record was not found yet. DNS changes can take a few minutes to propagate.' });
    }

    domain.verified = true;
    const auto = tlsMode() !== 'off';
    if (auto) {
      domain.set('tls.status', 'pending');
      domain.set('tls.error', '');
    }
    await domain.save();
    invalidateDomainCache();
    // HTTPS is issued in the background (Let's Encrypt takes ~10-30s); the
    // panel polls GET /domains/:id/tls. The hourly sweep retries failures.
    if (auto) provisionDomainTls(domain._id).catch(() => {});
    res.json({ ok: true, verified: true, tls: auto ? { status: 'pending' } : { skipped: true } });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/domains/:id/tls → current HTTPS state of a custom domain. */
export async function domainTlsStatus(req, res, next) {
  try {
    const domain = await Domain.findOne({ _id: req.params.id, accountId: acct(req) }).lean();
    if (!domain) return res.status(404).json({ error: 'Domain not found.' });
    res.json({ mode: tlsMode(), tls: domain.tls || { status: 'none' } });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/domains/:id/tls → retry HTTPS now (after fixing DNS). */
export async function retryDomainTls(req, res, next) {
  try {
    const domain = await Domain.findOne({ _id: req.params.id, accountId: acct(req) });
    if (!domain) return res.status(404).json({ error: 'Domain not found.' });
    if (domain.type !== 'custom' || !domain.verified) return res.status(400).json({ error: 'Verify the domain first.' });
    if (tlsMode() === 'off') return res.status(400).json({ error: 'Automatic HTTPS is turned off on this server.' });
    const last = domain.tls?.lastAttemptAt ? new Date(domain.tls.lastAttemptAt).getTime() : 0;
    if (Date.now() - last < 60 * 1000) return res.status(429).json({ error: 'Please wait a minute before retrying.' });
    const tls = await provisionDomainTls(domain._id);
    res.json({ ok: true, mode: tlsMode(), tls });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/domains/:id/primary → make a verified domain the primary one. */
export async function setPrimaryDomain(req, res, next) {
  try {
    const accountId = acct(req);
    const domain = await Domain.findOne({ _id: req.params.id, accountId });
    if (!domain) return res.status(404).json({ error: 'Domain not found.' });
    if (!domain.verified) return res.status(400).json({ error: 'Verify the domain before making it primary.' });
    await Domain.updateMany({ accountId }, { isPrimary: false });
    domain.isPrimary = true;
    await domain.save();
    invalidateDomainCache();
    res.json({ ok: true, domain });
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/admin/domains/:id → disconnect a custom domain. */
export async function deleteDomain(req, res, next) {
  try {
    const domain = await Domain.findOne({ _id: req.params.id, accountId: acct(req) });
    if (!domain) return res.status(404).json({ error: 'Domain not found.' });
    if (domain.type === 'subdomain') return res.status(400).json({ error: 'The free subdomain cannot be removed.' });
    await domain.deleteOne();
    await teardownDomainTls(domain).catch(() => {});
    invalidateDomainCache();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export default { listDomains, addDomain, verifyDomain, domainTlsStatus, retryDomainTls, setPrimaryDomain, deleteDomain };
