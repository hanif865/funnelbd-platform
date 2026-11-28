import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config/index.js';
import { Domain } from '../models/index.js';
import { cfConfigured, createCustomHostname, getCustomHostnameStatus, deleteCustomHostname } from './cloudflare.service.js';
import { reportError } from './systemErrors.js';

/**
 * Automatic HTTPS for tenant custom domains.
 *
 *  • cloudflare — Cloudflare for SaaS issues + serves the cert (CF_* set).
 *  • acme       — this server gets a free Let's Encrypt cert itself (HTTP-01),
 *                 writes it to <certDir>/<host>/, and nginx serves it by SNI
 *                 (ssl_certificate …/$ssl_server_name/… — no reload needed).
 *                 Renewed automatically 30 days before expiry.
 *  • off        — nothing (dev/tests).
 *
 * Certificates are only ever requested for domains that are in the DB AND
 * verified by the owner's TXT record — never for an arbitrary Host header.
 */

const HOST_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const RENEW_BEFORE_MS = 30 * 24 * 3600 * 1000;
const SWEEP_MS = 60 * 60 * 1000;

export function tlsMode() {
  const m = config.tls.mode;
  if (m === 'cloudflare' || m === 'acme' || m === 'off') return m;
  if (cfConfigured()) return 'cloudflare';
  return config.isProd ? 'acme' : 'off';
}

// ── HTTP-01 challenges (served at /.well-known/acme-challenge/:token) ─────
// The web app runs as a single process (ecosystem: instances 1), so an
// in-memory map is enough; entries expire after 10 minutes.
const challenges = new Map();
function putChallenge(token, value) {
  challenges.set(token, { value, exp: Date.now() + 10 * 60 * 1000 });
}
export function getChallenge(token) {
  const c = challenges.get(String(token || ''));
  if (!c) return null;
  if (c.exp < Date.now()) { challenges.delete(token); return null; }
  return c.value;
}

/** Express handler for GET /.well-known/acme-challenge/:token */
export function acmeChallengeHandler(req, res) {
  const v = getChallenge(req.params.token);
  if (!v) return res.status(404).type('text/plain').send('not found');
  res.type('text/plain').send(v);
}

// ── Cert files ──────────────────────────────────────────────────────────
function hostDir(host) {
  if (!HOST_RE.test(host)) throw new Error('invalid host');
  return path.join(config.tls.certDir, host);
}

function groupId(name) {
  try {
    const line = fsSync.readFileSync('/etc/group', 'utf8').split('\n').find((l) => l.startsWith(name + ':'));
    return line ? parseInt(line.split(':')[2], 10) : null;
  } catch { return null; }
}

async function writeAtomic(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, data, { mode });
  const gid = process.platform === 'win32' || !config.tls.certGroup ? null : groupId(config.tls.certGroup);
  if (gid != null) await fs.chown(tmp, -1, gid).catch(() => {});
  await fs.rename(tmp, file);
}

async function saveCert(host, key, cert) {
  const dir = hostDir(host);
  await ensureCertRoot();
  await fs.mkdir(dir, { recursive: true, mode: 0o755 });
  await writeAtomic(path.join(dir, 'privkey.pem'), key, 0o640);
  await writeAtomic(path.join(dir, 'fullchain.pem'), cert, 0o644);
}

/** nginx workers (www-data) must be able to enter the cert root. */
async function ensureCertRoot() {
  await fs.mkdir(config.tls.certDir, { recursive: true, mode: 0o755 });
  if (process.platform !== 'win32') await fs.chmod(config.tls.certDir, 0o755).catch(() => {});
}

export async function removeCert(host) {
  try { await fs.rm(hostDir(host), { recursive: true, force: true }); } catch { /* ignore */ }
}

// ── ACME issuer (swappable in tests) ───────────────────────────────────
async function accountKey(acme) {
  const file = path.join(config.tls.certDir, '_account', 'account.key');
  try { return await fs.readFile(file); } catch { /* create */ }
  const key = await acme.crypto.createPrivateKey();
  await ensureCertRoot();
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, key, { mode: 0o600 });
  return key;
}

async function letsEncryptIssue(host) {
  const acme = (await import('acme-client')).default;
  const client = new acme.Client({
    directoryUrl: config.tls.acmeStaging ? acme.directory.letsencrypt.staging : acme.directory.letsencrypt.production,
    accountKey: await accountKey(acme),
  });
  const [key, csr] = await acme.crypto.createCsr({ commonName: host, altNames: [host] });
  const cert = await client.auto({
    csr,
    ...(config.tls.acmeEmail ? { email: config.tls.acmeEmail } : {}),
    termsOfServiceAgreed: true,
    challengePriority: ['http-01'],
    skipChallengeVerification: true, // we already self-checked reachability
    challengeCreateFn: async (_authz, challenge, keyAuthorization) => putChallenge(challenge.token, keyAuthorization),
    challengeRemoveFn: async (_authz, challenge) => { challenges.delete(challenge.token); },
  });
  const info = acme.crypto.readCertificateInfo(cert);
  return { key: String(key), cert: String(cert), expiresAt: info.notAfter };
}

/** Before asking Let's Encrypt: does http://<host>/ actually reach this server? */
async function defaultReachable(host) {
  const token = 'probe-' + crypto.randomBytes(12).toString('hex');
  const value = crypto.randomBytes(16).toString('hex');
  putChallenge(token, value);
  try {
    const r = await fetch(`http://${host}/.well-known/acme-challenge/${token}`, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
    return r.ok && (await r.text()).trim() === value;
  } catch {
    return false;
  } finally {
    challenges.delete(token);
  }
}

let issuer = letsEncryptIssue;
let reachable = defaultReachable;
export function __setTlsHooks({ issue, check } = {}) {
  issuer = issue || letsEncryptIssue;
  reachable = check || defaultReachable;
}

function backoffMs(attempts) {
  return Math.min(Math.max(attempts, 1) * 15 * 60 * 1000, 6 * 3600 * 1000);
}

function dnsHint() {
  const t = config.tls;
  if (t.serverIp) return `Point the domain's A record to ${t.serverIp}`;
  if (t.cnameTarget) return `Point the domain's CNAME to ${t.cnameTarget}`;
  return 'Point the domain to this server';
}

const inFlight = new Set();

/** Custom domains always; free subdomains only in acme mode (opt-out). */
function wantsCert(domain, mode) {
  if (domain.type === 'custom') return true;
  return domain.type === 'subdomain' && mode === 'acme' && config.tls.subdomainCerts;
}

/**
 * Issue (or renew) the cert for one verified custom domain and record the
 * outcome on domain.tls. Safe to call repeatedly; concurrent calls for the
 * same host are collapsed.
 */
export async function provisionDomainTls(domainId) {
  const mode = tlsMode();
  const domain = await Domain.findById(domainId);
  if (!domain || !domain.verified || !wantsCert(domain, mode)) return { skipped: true };

  if (mode === 'cloudflare') {
    if (domain.cfHostnameId) return refreshCloudflareStatus(domain);
    const r = await createCustomHostname(domain.host).catch((e) => ({ error: e.message }));
    if (r?.id) domain.cfHostnameId = r.id;
    domain.tls = {
      ...domain.tls,
      provider: 'cloudflare',
      status: r?.error ? 'error' : 'pending',
      error: r?.error || '',
      lastAttemptAt: new Date(),
    };
    await domain.save();
    return domain.tls;
  }
  if (mode !== 'acme') return { skipped: true };

  const host = domain.host;
  if (inFlight.has(host)) return { status: 'pending' };
  inFlight.add(host);
  try {
    const attempts = (domain.tls?.attempts || 0) + 1;
    await Domain.updateOne({ _id: domain._id }, {
      'tls.provider': 'letsencrypt', 'tls.status': domain.tls?.status === 'active' ? 'active' : 'pending',
      'tls.lastAttemptAt': new Date(), 'tls.attempts': attempts,
    });

    if (!(await reachable(host))) {
      const error = `${host} doesn't reach this server yet. ${dnsHint()} (if your DNS is on Cloudflare, set it to "DNS only" / grey cloud), wait a few minutes, then retry.`;
      if (domain.tls?.status !== 'active') await Domain.updateOne({ _id: domain._id }, { 'tls.status': 'waiting_dns', 'tls.error': error });
      return { status: 'waiting_dns', error };
    }

    const { key, cert, expiresAt } = await issuer(host);
    await saveCert(host, key, cert);
    const tls = { provider: 'letsencrypt', status: 'active', error: '', issuedAt: new Date(), expiresAt, lastAttemptAt: new Date(), attempts: 0 };
    await Domain.updateOne({ _id: domain._id }, { tls });
    return tls;
  } catch (err) {
    const error = String(err?.message || err).slice(0, 400);
    reportError('tls', err, { path: host });
    // An expiring-but-valid cert stays 'active' — only the error is noted.
    if (domain.tls?.status !== 'active') await Domain.updateOne({ _id: domain._id }, { 'tls.status': 'error', 'tls.error': error });
    else await Domain.updateOne({ _id: domain._id }, { 'tls.error': error });
    return { status: 'error', error };
  } finally {
    inFlight.delete(host);
  }
}

async function refreshCloudflareStatus(domain) {
  const r = await getCustomHostnameStatus(domain.cfHostnameId).catch((e) => ({ error: e.message }));
  if (r?.skipped) return { skipped: true };
  const sslStatus = r?.ssl?.status || '';
  const status = r?.error ? 'error' : sslStatus === 'active' && r.status === 'active' ? 'active' : 'pending';
  const validationErrors = (r?.ssl?.validation_errors || []).map((e) => e.message).filter(Boolean);
  domain.tls = {
    ...(domain.tls?.toObject ? domain.tls.toObject() : domain.tls),
    provider: 'cloudflare',
    status,
    error: r?.error || validationErrors.join('; ') || '',
    lastAttemptAt: new Date(),
  };
  await domain.save();
  return { ...domain.tls, cf: { hostname: r?.status, ssl: sslStatus } };
}

/** Called after a domain is deleted. */
export async function teardownDomainTls(domain) {
  if (domain.cfHostnameId) await deleteCustomHostname(domain.cfHostnameId).catch(() => {});
  if (domain.tls?.provider === 'letsencrypt') await removeCert(domain.host);
}

/** Verified custom domains that need a first cert, a retry, or a renewal. */
export async function domainsNeedingTls(now = Date.now()) {
  const mode = tlsMode();
  const list = await Domain.find({ verified: true }).lean();
  return list.filter((d) => wantsCert(d, mode)).filter((d) => {
    const t = d.tls || {};
    if (t.status === 'active') return t.provider !== 'letsencrypt' ? false : !t.expiresAt || new Date(t.expiresAt).getTime() - now < RENEW_BEFORE_MS;
    if (t.provider === 'cloudflare' && t.status === 'pending') return true; // poll CF
    const last = t.lastAttemptAt ? new Date(t.lastAttemptAt).getTime() : 0;
    return now - last >= backoffMs(t.attempts || 0);
  });
}

export async function runTlsSweep() {
  if (tlsMode() === 'off') return 0;
  const due = await domainsNeedingTls();
  for (const d of due) {
    await provisionDomainTls(d._id).catch((e) => reportError('tls', e, { path: d.host }));
  }
  return due.length;
}

export function startTlsSweep() {
  if (tlsMode() === 'off') return;
  console.log(`[tls] custom-domain HTTPS: ${tlsMode()}${tlsMode() === 'acme' ? ` (certs → ${config.tls.certDir})` : ''}`);
  const tick = () => runTlsSweep().catch((e) => reportError('tls', e));
  setTimeout(tick, 30 * 1000).unref?.();
  setInterval(tick, SWEEP_MS).unref?.();
}

export default { tlsMode, getChallenge, acmeChallengeHandler, provisionDomainTls, teardownDomainTls, runTlsSweep, startTlsSweep, domainsNeedingTls };
