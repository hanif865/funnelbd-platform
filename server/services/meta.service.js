import { getSetting, setSetting } from './settings.service.js';

/**
 * Meta (Facebook) Marketing API — per tenant. Each account pastes its own
 * long-lived access token (ads_read / ads_management) and ad-account id; we use
 * them to list campaigns and pause/resume them from the panel. No OAuth app
 * required. Token is a secret (stored, never returned in full).
 *
 * Graph API docs: https://developers.facebook.com/docs/marketing-apis/
 */
const GRAPH = 'https://graph.facebook.com/v21.0';
const SETTING_KEY = 'meta';

/** Normalize an ad-account id to the `act_<digits>` form Graph expects. */
export function normalizeAdAccount(id) {
  const s = String(id || '').trim();
  if (!s) return '';
  const digits = s.replace(/^act_/i, '').replace(/\D/g, '');
  return digits ? `act_${digits}` : '';
}

/** Keep only digits (for page/pixel ids pasted with stray characters). */
const digits = (v) => String(v ?? '').replace(/\D/g, '');

export async function getMetaConfig(accountId) {
  const s = (await getSetting(SETTING_KEY, accountId, {})) || {};
  return {
    accessToken: s.accessToken || '',
    adAccountId: normalizeAdAccount(s.adAccountId),
    pageId: digits(s.pageId),   // Facebook Page that ads are published from (needed to create ads)
    pixelId: digits(s.pixelId), // optional — enables conversion-optimised ad sets
  };
}

export async function saveMetaConfig(accountId, { accessToken, adAccountId, pageId, pixelId }) {
  const cur = await getMetaConfig(accountId);
  // Keep the stored token when the incoming value is blank or the mask.
  const token = !accessToken || String(accessToken).startsWith('••••') ? cur.accessToken : String(accessToken).trim();
  await setSetting(SETTING_KEY, accountId, {
    accessToken: token,
    adAccountId: normalizeAdAccount(adAccountId ?? cur.adAccountId),
    pageId: pageId !== undefined ? digits(pageId) : cur.pageId,
    pixelId: pixelId !== undefined ? digits(pixelId) : cur.pixelId,
  });
  return getMetaConfig(accountId);
}

export function metaConnected(cfg) {
  return !!(cfg.accessToken && cfg.adAccountId);
}

/** Creating ads additionally needs a Facebook Page id (for the ad creative). */
export function metaCanCreate(cfg) {
  return !!(metaConnected(cfg) && cfg.pageId);
}

class MetaError extends Error {
  constructor(message) { super(message); this.name = 'MetaError'; }
}

async function graph(path, { token, method = 'GET', params = {}, body } = {}) {
  const qs = new URLSearchParams({ ...params, access_token: token }).toString();
  const url = `${GRAPH}/${path}?${qs}`;
  let res;
  try {
    res = await fetch(url, body ? { method, body: new URLSearchParams(body).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } : { method });
  } catch (e) {
    throw new MetaError('Could not reach Meta: ' + e.message);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new MetaError(data.error?.message || `Meta API error (HTTP ${res.status}).`);
  }
  return data;
}

const money = (minor) => (Number(minor) || 0) / 100; // Meta budgets are in minor units

// Date presets we allow in the insights sub-query. The value is spliced into the
// Graph `fields` string, so it MUST come from this allow-list (never user input).
export const INSIGHT_PRESETS = ['today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'this_month', 'last_month'];
const INSIGHT_PRESET_SET = new Set(INSIGHT_PRESETS);

/**
 * List the ad account's campaigns with spend/impressions/clicks for `datePreset`
 * (default last_7d). Spend/CTR/CPC are in the ad account's currency.
 */
export async function listCampaigns(accountId, datePreset = 'last_7d') {
  const cfg = await getMetaConfig(accountId);
  if (!metaConnected(cfg)) throw new MetaError('Meta is not connected.');

  const preset = INSIGHT_PRESET_SET.has(String(datePreset)) ? String(datePreset) : 'last_7d';
  const data = await graph(`${cfg.adAccountId}/campaigns`, {
    token: cfg.accessToken,
    params: {
      limit: '50',
      fields: `id,name,status,effective_status,objective,daily_budget,lifetime_budget,insights.date_preset(${preset}){spend,impressions,clicks,cpc,ctr}`,
    },
  });

  const campaigns = (data.data || []).map((c) => {
    const ins = c.insights?.data?.[0] || {};
    return {
      id: c.id,
      name: c.name,
      status: c.status, // ACTIVE | PAUSED | ...
      effectiveStatus: c.effective_status,
      objective: c.objective,
      dailyBudget: c.daily_budget ? money(c.daily_budget) : null,
      lifetimeBudget: c.lifetime_budget ? money(c.lifetime_budget) : null,
      spend: Number(ins.spend) || 0,
      impressions: Number(ins.impressions) || 0,
      clicks: Number(ins.clicks) || 0,
      ctr: ins.ctr != null ? Number(ins.ctr) : null,
    };
  });
  return campaigns;
}

/** Alias: campaigns with insights for a chosen date preset (read-only reporting). */
export const campaignInsights = listCampaigns;

/** Pause or resume one campaign. status must be ACTIVE or PAUSED. */
export async function setCampaignStatus(accountId, campaignId, status) {
  const cfg = await getMetaConfig(accountId);
  if (!metaConnected(cfg)) throw new MetaError('Meta is not connected.');
  const next = String(status).toUpperCase();
  if (!['ACTIVE', 'PAUSED'].includes(next)) throw new MetaError('Invalid status.');
  await graph(String(campaignId), { token: cfg.accessToken, method: 'POST', body: { status: next } });
  return { ok: true, status: next };
}

// ── Ad creation (guided launch) ──────────────────────────────
// Every create below forces status:'PAUSED' — this module NEVER creates a live,
// spending ad. Going live is a separate, explicit step (setEntityStatus ACTIVE),
// driven by a human confirm in the UI. These take `cfg` (loaded once by the
// orchestrator) rather than an accountId.

/** Valid Meta objectives / optimization goals we allow (guards the Graph payload). */
export const AD_OBJECTIVES = ['OUTCOME_TRAFFIC', 'OUTCOME_SALES', 'OUTCOME_ENGAGEMENT', 'OUTCOME_LEADS'];
export const AD_CTAS = ['SHOP_NOW', 'ORDER_NOW', 'LEARN_MORE', 'BUY_NOW', 'GET_OFFER', 'SIGN_UP'];

/** Create a PAUSED campaign. Returns its id. */
export async function createCampaign(cfg, { name, objective }) {
  if (!metaCanCreate(cfg)) throw new MetaError('Meta is not ready to create ads (connect a token, ad account and Page first).');
  const obj = AD_OBJECTIVES.includes(objective) ? objective : 'OUTCOME_TRAFFIC';
  const data = await graph(`${cfg.adAccountId}/campaigns`, {
    token: cfg.accessToken,
    method: 'POST',
    body: {
      name: String(name || 'Campaign').slice(0, 400),
      objective: obj,
      status: 'PAUSED',
      special_ad_categories: JSON.stringify([]), // required by Graph
    },
  });
  return data.id;
}

/** Create a PAUSED ad set with a daily budget (minor units) + targeting. Returns id. */
export async function createAdSet(cfg, { name, campaignId, dailyBudgetMinor, optimizationGoal, billingEvent = 'IMPRESSIONS', targeting }) {
  if (!metaCanCreate(cfg)) throw new MetaError('Meta is not ready to create ads.');
  const body = {
    name: String(name || 'Ad set').slice(0, 400),
    campaign_id: String(campaignId),
    status: 'PAUSED',
    daily_budget: String(Math.round(Number(dailyBudgetMinor) || 0)),
    billing_event: billingEvent,
    optimization_goal: optimizationGoal,
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    targeting: JSON.stringify(targeting || { geo_locations: { countries: ['BD'] } }),
  };
  // Conversion optimisation needs a pixel + event.
  if (optimizationGoal === 'OFFSITE_CONVERSIONS' && cfg.pixelId) {
    body.promoted_object = JSON.stringify({ pixel_id: cfg.pixelId, custom_event_type: 'PURCHASE' });
  }
  const data = await graph(`${cfg.adAccountId}/adsets`, { token: cfg.accessToken, method: 'POST', body });
  return data.id;
}

/** Create an ad creative (link ad) from the Page. Returns id. */
export async function createAdCreative(cfg, { name, message, link, headline, description, imageUrl, cta = 'SHOP_NOW' }) {
  if (!metaCanCreate(cfg)) throw new MetaError('Meta is not ready to create ads.');
  if (!link) throw new MetaError('A destination link is required for the ad.');
  const ctaType = AD_CTAS.includes(cta) ? cta : 'SHOP_NOW';
  const link_data = {
    message: String(message || ''),
    link: String(link),
    call_to_action: { type: ctaType, value: { link: String(link) } },
  };
  if (imageUrl) link_data.picture = String(imageUrl);
  if (headline) link_data.name = String(headline).slice(0, 255);
  if (description) link_data.description = String(description).slice(0, 255);
  const data = await graph(`${cfg.adAccountId}/adcreatives`, {
    token: cfg.accessToken,
    method: 'POST',
    body: {
      name: String(name || 'Creative').slice(0, 400),
      object_story_spec: JSON.stringify({ page_id: cfg.pageId, link_data }),
    },
  });
  return data.id;
}

/** Create a PAUSED ad binding a creative to an ad set. Returns id. */
export async function createAd(cfg, { name, adsetId, creativeId }) {
  if (!metaCanCreate(cfg)) throw new MetaError('Meta is not ready to create ads.');
  const data = await graph(`${cfg.adAccountId}/ads`, {
    token: cfg.accessToken,
    method: 'POST',
    body: {
      name: String(name || 'Ad').slice(0, 400),
      adset_id: String(adsetId),
      status: 'PAUSED',
      creative: JSON.stringify({ creative_id: String(creativeId) }),
    },
  });
  return data.id;
}

/** Set ACTIVE/PAUSED on any entity (campaign, ad set, ad) by id. */
export async function setEntityStatus(cfg, id, status) {
  const next = String(status).toUpperCase();
  if (!['ACTIVE', 'PAUSED'].includes(next)) throw new MetaError('Invalid status.');
  await graph(String(id), { token: cfg.accessToken, method: 'POST', body: { status: next } });
  return next;
}

export { MetaError };
export default {
  getMetaConfig, saveMetaConfig, metaConnected, metaCanCreate,
  listCampaigns, campaignInsights, setCampaignStatus, normalizeAdAccount, INSIGHT_PRESETS,
  createCampaign, createAdSet, createAdCreative, createAd, setEntityStatus, AD_OBJECTIVES, AD_CTAS,
  MetaError,
};
