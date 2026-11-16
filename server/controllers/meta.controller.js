import mongoose from 'mongoose';
import {
  getMetaConfig, saveMetaConfig, metaConnected,
  listCampaigns as svcListCampaigns, setCampaignStatus as svcSetStatus, MetaError,
} from '../services/meta.service.js';
import { buildAdsReport } from '../services/adsReport.service.js';
import { generateAdsReportInsight, aiConfigured, AINotConfiguredError } from '../services/ai.service.js';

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
    return res.status(/not connected/i.test(err.message) ? 400 : 502).json({ error: err.message });
  }
  if (err instanceof AINotConfiguredError) return res.status(503).json({ error: err.message });
  return next(err);
}

const mask = (tok) => (tok ? '••••' + String(tok).slice(-4) : '');

/** GET /api/admin/meta → connection state (token masked). */
export async function getMetaSettings(req, res, next) {
  try {
    const cfg = await getMetaConfig(acct(req));
    res.json({
      connected: metaConnected(cfg),
      adAccountId: cfg.adAccountId,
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
    const cfg = await saveMetaConfig(acct(req), { accessToken: b.accessToken, adAccountId: b.adAccountId });
    res.json({ ok: true, connected: metaConnected(cfg), adAccountId: cfg.adAccountId, accessToken: mask(cfg.accessToken), accessTokenSet: !!cfg.accessToken });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/meta/campaigns → campaigns with 7-day stats. */
export async function listCampaigns(req, res, next) {
  try {
    const campaigns = await svcListCampaigns(acct(req));
    res.json({ campaigns });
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

export default { getMetaSettings, updateMetaSettings, listCampaigns, setCampaignStatus, getAdsReport, askAdsReport };
