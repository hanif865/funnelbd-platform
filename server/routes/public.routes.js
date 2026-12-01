import { Router } from 'express';
import {
  renderLanding,
  submitCheckout,
  trackMoment, trackBrowserStatus,
  saveDraft,
  recordOrderCall,
  saveExitLead,
  recordSectionDwell,
  recordEvent,
} from '../controllers/public.controller.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import { resolvePublicAccount } from '../services/domain.service.js';

const router = Router();

// Resolve which tenant this public request belongs to (from the Host header)
// before any landing render or checkout, so the right account's funnel is served.
router.use(resolvePublicAccount);

const MIN = 60 * 1000;
const checkoutLimit = rateLimit({ windowMs: 10 * MIN, max: 20 });
const exitLeadLimit = rateLimit({ windowMs: 10 * MIN, max: 20 });
const orderCallLimit = rateLimit({ windowMs: 10 * MIN, max: 60 });
const draftLimit = rateLimit({ windowMs: MIN, max: 120, silent: true });
const beaconLimit = rateLimit({ windowMs: MIN, max: 300, silent: true });

// Landing page (server-rendered). The default funnel keeps the legacy paths
// (ads point at /funnel-step/checkout/). These literals are registered first so
// "checkout" is never captured as a slug.
const landingPaths = [
  '/',
  '/funnel-step/checkout',
  '/funnel-step/checkout/',
  '/checkout',
  '/checkout/',
];
landingPaths.forEach((path) => {
  router.get(path, renderLanding);
});

// Per-funnel landing by slug: /funnel-step/<slug>/ (+ an explicit /checkout form).
['/funnel-step/:slug', '/funnel-step/:slug/', '/funnel-step/:slug/checkout', '/funnel-step/:slug/checkout/'].forEach((path) => {
  router.get(path, renderLanding);
});

// Order submission (AJAX).
router.post('/api/checkout', checkoutLimit, submitCheckout);

// Order confirmation call screen: shown / accepted / declined / confirmed / cancelled.
router.post('/api/order-call', orderCallLimit, recordOrderCall);

// Draft capture (incomplete orders).
router.post('/api/checkout/draft', draftLimit, saveDraft);

// Exit intent lead capture (phone + reason + 20৳ discount offer).
router.post('/api/checkout/exit-lead', exitLeadLimit, saveExitLead);

// Section dwell time & exit tracking beacon.
router.post('/api/analytics/section-dwell', beaconLimit, recordSectionDwell);

// Interaction events (call / whatsapp / order-button clicks).
router.post('/api/analytics/event', beaconLimit, recordEvent);

// Server-side mirror for browser tracking moments (pageview, add_to_cart, initiate).
router.post('/api/track', beaconLimit, trackMoment);
// Browser pixel delivery reports (did the facebook.com/tr request go out?).
router.post('/api/track/browser', beaconLimit, trackBrowserStatus);

export default router;
