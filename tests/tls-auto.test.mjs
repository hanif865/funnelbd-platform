// Automatic HTTPS for custom domains: built-in Let's Encrypt (acme) mode and
// the Cloudflare-for-SaaS DNS target. The ACME issuer + reachability probe are
// faked via the tls.service test hooks; cert files go to a temp dir.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callController as call, makeT } from './_harness.mjs';
import { Account, Domain } from '../server/models/index.js';
import * as domains from '../server/controllers/domain.controller.js';
import { invalidateDomainCache, __setTxtResolver } from '../server/services/domain.service.js';
import {
  __setTlsHooks, tlsMode, provisionDomainTls, domainsNeedingTls, runTlsSweep, acmeChallengeHandler,
} from '../server/services/tls.service.js';
import { config } from '../server/config/index.js';

function fakeRes() {
  return {
    statusCode: 200, ctype: '', body: null,
    status(c) { this.statusCode = c; return this; },
    type(t) { this.ctype = t; return this; },
    send(b) { this.body = b; return this; },
  };
}

export default {
  name: 'TLS: automatic HTTPS for custom domains',
  seed: false,
  async fn() {
    const t = makeT('tls-auto');
    const { ok } = t;
    invalidateDomainCache();
    const saved = { ...config.tls };
    const savedCf = { ...config.cloudflare };
    const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbd-certs-'));

    try {
      ok(tlsMode() === 'off', 'auto mode is off outside production (no CF)');

      config.tls.mode = 'acme';
      config.tls.certDir = certDir;
      config.tls.serverIp = '203.0.113.7';
      ok(tlsMode() === 'acme', 'TLS_MODE=acme forces the built-in issuer');

      const A = await Account.create({ name: 'Acme', slug: 'tlsacme' });
      const asA = (e = {}) => ({ accountId: A._id, ...e });

      // DNS instructions point at the server IP (A record), not a proxied CNAME.
      let r = await call(domains.addDomain, asA({ body: { host: 'shop.tls-test.com' } }));
      ok(r.status === 201 && r.body.instructions.route.type === 'A' && r.body.instructions.route.value === '203.0.113.7', 'acme mode → A record to SERVER_IP');
      const dom = r.body.domain;

      // Fake ACME: DNS not ready first, then reachable + issued.
      let reach = false;
      let issued = 0;
      let challengeSeen = null;
      __setTlsHooks({
        check: async () => reach,
        issue: async (host) => {
          issued++;
          return { key: `KEY-${host}`, cert: `CERT-${host}`, expiresAt: new Date(Date.now() + 90 * 864e5) };
        },
      });

      // Verify (TXT ok) → HTTPS starts in the background.
      __setTxtResolver(async (name) => (name === '_funnelbd-challenge.shop.tls-test.com' ? [[dom.verificationToken]] : []));
      r = await call(domains.verifyDomain, asA({ params: { id: String(dom._id) } }));
      ok(r.body.verified === true && r.body.tls?.status === 'pending', 'verify kicks off HTTPS (pending)');
      await new Promise((res) => setTimeout(res, 50));
      let d = await Domain.findById(dom._id).lean();
      ok(d.tls.status === 'waiting_dns' && /203\.0\.113\.7/.test(d.tls.error) && issued === 0, 'unreachable host → waiting_dns with a clear hint, no ACME call');

      // Retry is throttled to once a minute.
      r = await call(domains.retryDomainTls, asA({ params: { id: String(dom._id) } }));
      ok(r.status === 429, 'retry within a minute → 429');

      // Not due again until the backoff passes.
      ok(!(await domainsNeedingTls()).some((x) => String(x._id) === String(dom._id)), 'sweep respects backoff');
      ok((await domainsNeedingTls(Date.now() + 16 * 60 * 1000)).some((x) => String(x._id) === String(dom._id)), 'due again after backoff');

      // DNS fixed → issued, files written, status active.
      reach = true;
      const tls = await provisionDomainTls(dom._id);
      ok(tls.status === 'active' && issued === 1, 'reachable → cert issued');
      ok(fs.readFileSync(path.join(certDir, 'shop.tls-test.com', 'fullchain.pem'), 'utf8') === 'CERT-shop.tls-test.com'
        && fs.readFileSync(path.join(certDir, 'shop.tls-test.com', 'privkey.pem'), 'utf8') === 'KEY-shop.tls-test.com', 'cert + key written under certDir/<host>/');
      r = await call(domains.domainTlsStatus, asA({ params: { id: String(dom._id) } }));
      ok(r.body.mode === 'acme' && r.body.tls.status === 'active' && r.body.tls.provider === 'letsencrypt', 'status endpoint reports active');

      // Fresh cert isn't renewed; one near expiry is.
      ok(!(await domainsNeedingTls()).length, 'fresh cert not due');
      await Domain.updateOne({ _id: dom._id }, { 'tls.expiresAt': new Date(Date.now() + 10 * 864e5) });
      ok((await runTlsSweep()) === 1 && issued === 2, 'cert expiring in 10 days is renewed by the sweep');

      // A failed renewal keeps the still-valid cert active.
      await Domain.updateOne({ _id: dom._id }, { 'tls.expiresAt': new Date(Date.now() + 5 * 864e5) });
      __setTlsHooks({ check: async () => true, issue: async () => { throw new Error('rate limited'); } });
      await provisionDomainTls(dom._id);
      d = await Domain.findById(dom._id).lean();
      ok(d.tls.status === 'active' && d.tls.error === 'rate limited', 'failed renewal keeps active, records error');

      // Unverified domains never get a cert.
      const un = await Domain.create({ host: 'nope.tls-test.com', accountId: A._id, type: 'custom', verified: false });
      ok((await provisionDomainTls(un._id)).skipped === true, 'unverified domain → no cert');

      // Free subdomains get their own cert in acme mode (no wildcard needed).
      const sub = await Domain.create({ host: `tlsacme.${config.appDomain}`, accountId: A._id, type: 'subdomain', verified: true, isPrimary: true });
      __setTlsHooks({ check: async () => true, issue: async (host) => ({ key: 'K', cert: `C-${host}`, expiresAt: new Date(Date.now() + 90 * 864e5) }) });
      ok((await provisionDomainTls(sub._id)).status === 'active', 'acme mode → free subdomain gets a cert');
      config.tls.subdomainCerts = false;
      await Domain.updateOne({ _id: sub._id }, { $unset: { tls: 1 } });
      ok((await provisionDomainTls(sub._id)).skipped === true, 'TLS_SUBDOMAIN_CERTS=0 → subdomains skipped');
      config.tls.subdomainCerts = true;

      // Challenge endpoint: unknown token → 404.
      const res = fakeRes();
      acmeChallengeHandler({ params: { token: 'nope' } }, res);
      ok(res.statusCode === 404, 'unknown ACME token → 404');

      // Delete removes the cert files.
      r = await call(domains.deleteDomain, asA({ params: { id: String(dom._id) } }));
      ok(r.body.ok && !fs.existsSync(path.join(certDir, 'shop.tls-test.com')), 'disconnect removes cert files');

      // Cloudflare for SaaS: CNAME → fallback origin host.
      config.tls.mode = 'cloudflare';
      config.cloudflare.fallbackHost = 'customers.example-platform.com';
      r = await call(domains.addDomain, asA({ body: { host: 'cf.tls-test.com' } }));
      ok(r.body.instructions.route.type === 'CNAME' && r.body.instructions.route.value === 'customers.example-platform.com', 'cloudflare mode → CNAME to CF_FALLBACK_HOST');
      r = await call(domains.listDomains, asA());
      ok(r.body.tlsMode === 'cloudflare' && r.body.tlsAuto === true, 'list reports TLS mode');
    } finally {
      Object.assign(config.tls, saved);
      Object.assign(config.cloudflare, savedCf);
      __setTlsHooks();
      __setTxtResolver((name) => import('node:dns/promises').then((m) => m.resolveTxt(name)));
      fs.rmSync(certDir, { recursive: true, force: true });
    }
    return t.result();
  },
};
