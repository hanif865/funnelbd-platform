import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Load .env from project root (one level up from server/)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Central config. Validates required env at boot so the app fails fast
 * with a clear message instead of a cryptic runtime error later.
 */
function required(name) {
  const val = process.env[name];
  if (!val || val.trim() === '') {
    console.error(`\n[config] Missing required env var: ${name}`);
    console.error('  → .env ফাইলে এটা বসাও (দেখো .env.example)।\n');
    process.exit(1);
  }
  return val.trim();
}

const NODE_ENV = process.env.NODE_ENV || 'development';

function appName() {
  const name = (process.env.APP_NAME || 'funnelbd').trim();
  if (!/^[a-z0-9-]+$/.test(name)) {
    console.error(`\n[config] APP_NAME "${name}" is invalid — use lowercase letters, digits and dashes.\n`);
    process.exit(1);
  }
  return name;
}

export const config = {
  env: NODE_ENV,
  isProd: NODE_ENV === 'production',
  // Instance name — keeps several funnels on one server apart (PM2 process
  // names, Redis queue). Lowercase letters, digits and dashes.
  appName: appName(),
  port: parseInt(process.env.PORT || '3000', 10),
  // Loopback by default: only nginx (same machine) can reach the app, so it
  // can't be hit directly from the internet bypassing Cloudflare/nginx.
  host: (process.env.HOST || '127.0.0.1').trim(),
  baseUrl: (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
  // Root domain for free tenant subdomains (<account-slug>.<appDomain>).
  appDomain: (process.env.APP_DOMAIN || 'funnelbd.com').replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase().trim(),
  // Cloudflare for SaaS (optional) — provisions TLS for tenant custom domains.
  // When unset, custom domains still work at DNS level; TLS is handled elsewhere.
  cloudflare: {
    apiToken: (process.env.CF_API_TOKEN || '').trim(),
    zoneId: (process.env.CF_ZONE_ID || '').trim(),
    // Proxied hostname in the CF zone that tenant domains CNAME to (the
    // "fallback origin" of Cloudflare for SaaS), e.g. customers.funnelbd.com.
    fallbackHost: (process.env.CF_FALLBACK_HOST || '').trim().toLowerCase(),
  },
  // HTTPS for tenant custom domains.
  //   auto (default) → Cloudflare for SaaS when CF_* is set, otherwise the
  //                    built-in Let's Encrypt issuer in production, off in dev.
  //   cloudflare | acme | off → force one.
  tls: {
    mode: (process.env.TLS_MODE || 'auto').trim().toLowerCase(),
    // Where Let's Encrypt certs are written (<dir>/<host>/fullchain.pem +
    // privkey.pem). nginx reads them by SNI — see DEPLOY.md.
    certDir: path.resolve((process.env.TLS_CERT_DIR || '').trim() || path.resolve(__dirname, '../../certs')),
    // Group that may read the private keys (nginx workers). Ignored if absent.
    certGroup: (process.env.TLS_CERT_GROUP || 'www-data').trim(),
    acmeEmail: (process.env.ACME_EMAIL || '').trim(),
    acmeStaging: /^(1|true|yes)$/i.test(process.env.ACME_STAGING || ''),
    // What tenants point their domain at: the server's public IP (A record,
    // works for root domains too) and/or a DNS-only hostname (CNAME).
    serverIp: (process.env.SERVER_IP || '').trim(),
    cnameTarget: (process.env.CUSTOM_DOMAIN_TARGET || '').trim().toLowerCase(),
    // acme mode: also issue a cert per free subdomain (<slug>.APP_DOMAIN), so
    // no wildcard certificate is needed. Set 0 if nginx already serves a
    // *.APP_DOMAIN wildcard cert.
    subdomainCerts: !/^(0|false|no)$/i.test(process.env.TLS_SUBDOMAIN_CERTS || ''),
  },

  mongoUri: required('MONGODB_URI'),

  // Redis is optional in Phase 1 (queue not wired yet). Empty string => disabled.
  redisUrl: (process.env.REDIS_URL || '').trim(),

  jwt: {
    secret: required('JWT_SECRET'),
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },

  sessionCookieDays: parseInt(process.env.SESSION_COOKIE_DAYS || '30', 10),

  seedAdmin: {
    name: process.env.SEED_ADMIN_NAME || 'Admin',
    email: process.env.SEED_ADMIN_EMAIL || 'admin@funnelbd.local',
    password: process.env.SEED_ADMIN_PASSWORD || 'admin1234',
  },

  // Instant order push via Telegram (free). Leave both empty to disable.
  telegram: {
    botToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
  },

  // CRM ingest feed (SafeCommerce). The CRM polls /api/dizara/v1/* with this
  // shared secret. Empty => the feed is disabled (returns 401).
  crm: {
    secret: (process.env.CRM_INGEST_SECRET || '').trim(),
  },
};

export default config;
