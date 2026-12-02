import mongoose from 'mongoose';
import {
  getMetaConfig, saveMetaConfig, metaConnected, metaCanCreate,
  listCampaigns as svcListCampaigns, setCampaignStatus as svcSetStatus, MetaError,
} from '../services/meta.service.js';
import { buildAdsReport } from '../services/adsReport.service.js';
import * as adLaunch from '../services/adLaunch.service.js';
import { generateAdsReportInsight, aiConfigured, AINotConfiguredError, AIOutputError } from '../services/ai.service.js';

function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

/** Optional funnel scope (?funnel=<id> or body.funnel) → productId ObjectId. */
function productId(req) {
  const f = req.query.funnel || req.body?.funnel;
  return f && mongoose.isValidObjectId(f) ? new mongoose.Types.ObjectId(f) : null;
}

/** Map a service error to the right HTTP status (shared by the report handlers). */
function sendServiceError(res, err, next) {
  if (err instanceof MetaError) {
    // Precondition / validation problems the user can fix → 400; a real Graph
    // API failure → 502.
    const precondition = /not connected|not ready|connect a|required|invalid|cannot be activated/i.test(err.message);
    return res.status(precondition ? 400 : 502).json({ error: err.message });
  }
  if (err instanceof AINotConfiguredError) return res.status(503).json({ error: err.message });
  if (err instanceof AIOutputError) return res.status(502).json({ error: err.message });
  if (/not found|invalid launch id|pick a funnel|funnel not found/i.test(err.message || '')) {
    return res.status(400).json({ error: err.message });
  }
  return next(err);
}

const mask = (tok) => (tok ? '••••' + String(tok).slice(-4) : '');

/** GET /api/admin/meta → connection state (token masked). */
export async function getMetaSettings(req, res, next) {
  try {
    const cfg = await getMetaConfig(acct(req));
    res.json({
      connected: metaConnected(cfg),
      canCreate: metaCanCreate(cfg),
      adAccountId: cfg.adAccountId,
      pageId: cfg.pageId,
      pixelId: cfg.pixelId,
      bdtRate: cfg.bdtRate,
      accessToken: mask(cfg.accessToken),
      accessTokenSet: !!cfg.accessToken,
    });
  } catch (err) {
    next(err);
  }
}

/** PUT /api/admin/meta → save token + ad account id (token kept if left masked). */
export async function updateMetaSettings(req, res, next) {
  try {
    const b = req.body || {};
    const cfg = await saveMetaConfig(acct(req), { accessToken: b.accessToken, adAccountId: b.adAccountId, pageId: b.pageId, pixelId: b.pixelId, bdtRate: b.bdtRate });
    res.json({ ok: true, connected: metaConnected(cfg), canCreate: metaCanCreate(cfg), adAccountId: cfg.adAccountId, pageId: cfg.pageId, pixelId: cfg.pixelId, bdtRate: cfg.bdtRate, accessToken: mask(cfg.accessToken), accessTokenSet: !!cfg.accessToken });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/meta/campaigns → campaigns with 7-day stats. */
export async function listCampaigns(req, res, next) {
  try {
    const campaigns = await svcListCampaigns(acct(req));
    const cfg = await getMetaConfig(acct(req));
    const currency = campaigns.find((c) => c.currency)?.currency || '';
    res.json({ campaigns, currency, bdtRate: currency && currency !== 'BDT' ? cfg.bdtRate : 1 });
  } catch (err) {
    if (err instanceof MetaError) return res.status(err.message.includes('not connected') ? 400 : 502).json({ error: err.message });
    next(err);
  }
}

/** PATCH /api/admin/meta/campaigns/:id/status → { status: 'ACTIVE'|'PAUSED' }. */
export async function setCampaignStatus(req, res, next) {
  try {
    const r = await svcSetStatus(acct(req), req.params.id, req.body?.status);
    res.json(r);
  } catch (err) {
    if (err instanceof MetaError) return res.status(err.message.includes('not connected') || err.message.includes('Invalid') ? 400 : 502).json({ error: err.message });
    next(err);
  }
}

/** GET /api/admin/meta/report?range=&funnel= → read-only spend + ROAS report. */
export async function getAdsReport(req, res, next) {
  try {
    const report = await buildAdsReport(acct(req), { range: req.query.range, productId: productId(req) });
    res.json({ report });
  } catch (err) {
    sendServiceError(res, err, next);
  }
}

/** POST /api/admin/meta/report/ask → { range, funnel, question } → AI insight. */
export async function askAdsReport(req, res, next) {
  try {
    if (!aiConfigured()) return res.status(503).json({ error: 'AI is not configured on the server.' });
    const report = await buildAdsReport(acct(req), { range: req.body?.range, productId: productId(req) });
    const answer = await generateAdsReportInsight({
      report,
      question: req.body?.question,
      language: req.body?.language,
    });
    res.json({ answer, report });
  } catch (err) {
    sendServiceError(res, err, next);
  }
}

const adminName = (req) => req.admin?.name || req.admin?.email || 'admin';

/** POST /api/admin/meta/ads/plan → AI-drafted (editable) ad plan for a funnel. */
export async function draftAdPlan(req, res, next) {
  try {
    const pid = req.body?.funnel || req.body?.productId;
    const out = await adLaunch.draftPlan(acct(req), pid, { language: req.body?.language });
    res.json(out);
  } catch (err) {
    if (err instanceof AINotConfiguredError) return res.status(503).json({ error: err.message });
    if (err instanceof AIOutputError) return res.status(502).json({ error: err.message });
    if (err instanceof MetaError) return res.status(/not connected|not ready/i.test(err.message) ? 400 : 502).json({ error: err.message });
    if (/funnel|product/i.test(err.message)) return res.status(400).json({ error: err.message });
    next(err);
  }
}

/** POST /api/admin/meta/ads/launch → create the campaign (all PAUSED). */
export async function createAdLaunch(req, res, next) {
  try {
    const launch = await adLaunch.createLaunch(acct(req), req.body?.plan || {}, {
      productId: req.body?.funnel || req.body?.productId,
      by: adminName(req),
    });
    res.json({ launch });
  } catch (err) {
    sendServiceError(res, err, next);
  }
}

/** POST /api/admin/meta/ads/launch/:id/activate → go live (the spending step). */
export async function activateAdLaunch(req, res, next) {
  try {
    const launch = await adLaunch.activateLaunch(acct(req), req.params.id, { by: adminName(req) });
    res.json({ launch });
  } catch (err) {
    sendServiceError(res, err, next);
  }
}

/** POST /api/admin/meta/ads/launch/:id/pause → stop an active launch. */
export async function pauseAdLaunch(req, res, next) {
  try {
    const launch = await adLaunch.pauseLaunch(acct(req), req.params.id, { by: adminName(req) });
    res.json({ launch });
  } catch (err) {
    sendServiceError(res, err, next);
  }
}

/** GET /api/admin/meta/ads/launches?funnel= → this account's launches. */
export async function listAdLaunches(req, res, next) {
  try {
    const launches = await adLaunch.listLaunches(acct(req), productId(req));
    res.json({ launches });
  } catch (err) {
    next(err);
  }
}

export default {
  getMetaSettings, updateMetaSettings, listCampaigns, setCampaignStatus,
  getAdsReport, askAdsReport,
  draftAdPlan, createAdLaunch, activateAdLaunch, pauseAdLaunch, listAdLaunches,
};
