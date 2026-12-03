import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { config } from './config/index.js';
import { connectDB } from './config/db.js';
import { sessionMiddleware } from './middlewares/session.js';
import { notFound, errorHandler } from './middlewares/error.js';
import publicRoutes from './routes/public.routes.js';
import adminRoutes from './routes/admin.routes.js';
import crmRoutes from './routes/crm.routes.js';
import { startFollowUpSweep } from './services/followup.service.js';
import { reportError, watchDbConnection } from './services/systemErrors.js';
import { minifyCss } from './utils/minifyCss.js';
import { acmeChallengeHandler, startTlsSweep } from './services/tls.service.js';
import { startAiSettingsRefresh } from './services/ai.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function assetVersion() {
  const hash = crypto.createHash('md5');
  for (const f of ['css/landing.css', 'js/tracker.js', 'js/checkout.js']) {
    try {
      hash.update(fs.readFileSync(path.join(ROOT, 'public', f)));
    } catch {
      /* missing file — ignore */
    }
  }
  return hash.digest('hex').slice(0, 8);
}

export function createApp() {
  const app = express();

  app.set('trust proxy', true); // behind Cloudflare/Nginx
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.locals.baseUrl = config.baseUrl;
  // Cache-busting token for landing css/js (?v=…): changes only when their
  // content changes, so browsers/Cloudflare pick up new code right after a deploy.
  app.locals.assetVersion = assetVersion();
  // In production, inline landing.css into the page (read once at boot) so the
  // stylesheet is not a render-blocking request — it's the main blocker on the
  // landing page. In dev we keep the external <link> for easy editing.
  app.locals.inlineCss = config.isProd
    ? (() => {
        try {
          return minifyCss(fs.readFileSync(path.join(ROOT, 'public', 'css', 'landing.css'), 'utf8'));
        } catch {
          return null; // fall back to the <link> in the template
        }
      })()
    : null;

  // Security headers. CSP is left off in Phase 1 (landing uses some inline
  // styles); it will be tightened during Phase 4 hardening.
  // Referrer: helmet's default `no-referrer` breaks YouTube embeds (Error 153)
  // and hides the landing page origin from ad platforms; send only the origin
  // cross-site (never full paths/query strings).
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  app.use(compression()); // gzip responses (HTML/JS/CSS/JSON) for faster mobile loads
  app.use(morgan(config.isProd ? 'combined' : 'dev'));
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  // Uploaded images: filenames are unique and never overwritten → cache for a
  // year, so repeat visitors load them from browser/CDN cache instantly.
  app.use(
    '/public/uploads',
    express.static(path.join(ROOT, 'public', 'uploads'), { maxAge: config.isProd ? '365d' : 0, immutable: config.isProd })
  );
  // Static assets (landing css/js + self-hosted fonts). CSS/JS are cache-busted
  // with ?v=<assetVersion> and font filenames are versioned, so none of these
  // URLs ever change content — safe to cache for a year, immutable.
  app.use('/public', express.static(path.join(ROOT, 'public'), { maxAge: config.isProd ? '365d' : 0, immutable: config.isProd }));

  // Let's Encrypt HTTP-01 challenges for tenant custom domains.
  app.get('/.well-known/acme-challenge/:token', acmeChallengeHandler);

  // Health check.
  app.get('/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

  // Admin API.
  app.use('/api/admin', adminRoutes);

  // CRM ingest feed (SafeCommerce) — secret-protected, read-only (+ optional
  // reverse status sync). Base URL for the CRM: <origin>/api/dizara/v1
  app.use('/api/dizara/v1', crmRoutes);

  // React admin panel (built). Served at /admin with SPA fallback.
  const adminDist = path.join(ROOT, 'admin-panel', 'dist');
  if (fs.existsSync(adminDist)) {
    app.use('/admin', express.static(adminDist, {
      // The service worker, manifest and app shell must never be served stale —
      // a cached old sw.js / index.html keeps phones on an old panel.
      setHeaders(res, file) {
        if (/(sw\.js|manifest\.webmanifest|index\.html)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
        if (/manifest\.webmanifest$/.test(file)) res.setHeader('Content-Type', 'application/manifest+json');
      },
    }));
    app.get(/^\/admin(\/.*)?$/, (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(adminDist, 'index.html')); });
  } else {
    app.get(/^\/admin(\/.*)?$/, (req, res) =>
      res
        .status(200)
        .send(
          '<h2>Admin panel not built yet</h2><p>Run <code>npm run admin:install &amp;&amp; npm run admin:build</code>, then reload.</p>'
        )
    );
  }

  // Public site (session cookie applies to visitor-facing routes).
  app.use(sessionMiddleware, publicRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

/**
 * Connect to MongoDB; if the first attempt fails, keep retrying in the
 * background instead of exiting — the web server stays up so the admin panel
 * can show *why* (System Status) rather than the whole site vanishing.
 */
async function connectWithRetry(delayMs = 15000) {
  try {
    await connectDB();
  } catch (err) {
    reportError('db', err);
    console.error(`[db] initial connect failed — retrying in ${delayMs / 1000}s`);
    setTimeout(() => connectWithRetry(delayMs), delayMs).unref?.();
  }
}

export async function start() {
  watchDbConnection();
  await connectWithRetry();
  const app = createApp();
  app.listen(config.port, config.host, () => {
    console.log(`[web] FunnelBD running → ${config.baseUrl} (env: ${config.env})`);
  });
  // Periodic abandoned-checkout follow-up (no-op unless SMS + follow-up enabled).
  startFollowUpSweep();
  startTlsSweep();
  startAiSettingsRefresh();
}

// Auto-start when run directly (`node server/app.js`). Process managers like
// PM2 load the file through their own wrapper, so they use server/web.js,
// which calls start() unconditionally.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((err) => {
    console.error('[web] failed to start:', err);
    process.exit(1);
  });
}

export default createApp;
