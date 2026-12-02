import mongoose from 'mongoose';
import { config } from '../config/index.js';
import { Product, Domain, AdLaunch } from '../models/index.js';
import {
  getMetaConfig, metaCanCreate, MetaError,
  createCampaign, createAdSet, createAdCreative, createAd, setEntityStatus,
  AD_CTAS, getAdAccountInfo, bdtRateFor,
} from './meta.service.js';
import { generateAdPlan, aiConfigured } from './ai.service.js';

/**
 * Guided ad launch: draft a plan with AI, create the whole campaign in Meta as
 * PAUSED, and later activate it on an explicit human step. SAFETY: createLaunch
 * NEVER produces a live ad — every Graph object is created PAUSED. Only
 * activateLaunch sets ACTIVE (the step that starts spending), and it records who
 * did it and when. The AI only drafts copy/budget/audience; this service fixes
 * the objective, geo and optimization to an always-valid, pixel-aware combo.
 */

const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/** Absolute landing URL for a funnel, on the account's primary domain. */
async function destinationFor(accountId, product) {
  const dom =
    (await Domain.findOne({ accountId, isPrimary: true }).lean()) ||
    (await Domain.findOne({ accountId, verified: true }).lean());
  const origin = dom?.host ? `https://${dom.host}` : config.baseUrl;
  const slug = product.slug || 'checkout';
  return { origin, url: `${origin}/funnel-step/${slug}/` };
}

/** Make a product image absolute so Meta can fetch it. */
function absImage(origin, img) {
  const s = String(img || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return origin + (s.startsWith('/') ? '' : '/') + s;
}

async function loadProduct(accountId, productId) {
  const q = productId && mongoose.isValidObjectId(productId) ? { _id: productId } : null;
  if (!q) throw new Error('Pick a funnel to advertise.');
  if (accountId) q.accountId = accountId;
  const product = await Product.findOne(q).lean();
  if (!product) throw new Error('Funnel not found.');
  return product;
}

/** Normalise an (AI or user) plan into exactly the fields we create from. */
function normalizePlan(raw = {}, fallbackName = 'Product') {
  const cta = AD_CTAS.includes(raw.cta) ? raw.cta : 'SHOP_NOW';
  const ageMin = clampInt(raw.ageMin, 13, 65, 18);
  const ageMax = clampInt(raw.ageMax, ageMin, 65, 50);
  const genders = ['male', 'female', 'all'].includes(raw.genders) ? raw.genders : 'all';
  return {
    campaignName: String(raw.campaignName || `${fallbackName} — COD`).slice(0, 120),
    primaryText: String(raw.primaryText || '').slice(0, 1200),
    headline: String(raw.headline || fallbackName).slice(0, 60),
    description: String(raw.description || '').slice(0, 60),
    cta,
    dailyBudget: Math.max(100, Math.round(Number(raw.dailyBudget) || 300)), // BDT/day, min 100
    ageMin,
    ageMax,
    genders,
    destinationUrl: String(raw.destinationUrl || '').trim(),
    imageUrl: String(raw.imageUrl || '').trim(),
  };
}

/**
 * Draft a plan for a funnel. Uses AI when configured; otherwise returns a sane
 * editable skeleton from the product so the flow still works. Creates nothing.
 */
export async function draftPlan(accountId, productId, { language = 'bn' } = {}) {
  const product = await loadProduct(accountId, productId);
  const { origin, url } = await destinationFor(accountId, product);
  const imageUrl = absImage(origin, (product.images || [])[0]);
  const details = stripHtml(product.description).slice(0, 2000);

  let draft = {};
  if (aiConfigured()) {
    draft = await generateAdPlan({ productName: product.name, details, language });
  } else {
    draft = {
      campaignName: `${product.name} — COD`,
      primaryText: details || product.name,
      headline: product.name,
      description: 'ক্যাশ অন ডেলিভারি',
      cta: 'ORDER_NOW',
      dailyBudget: 300,
      ageMin: 18, ageMax: 50, genders: 'all',
    };
  }

  const plan = normalizePlan({ ...draft, destinationUrl: url, imageUrl }, product.name);
  const cfg = await getMetaConfig(accountId);
  return {
    plan,
    meta: {
      productId: String(product._id),
      productName: product.name,
      pageConfigured: !!cfg.pageId,
      pixelConfigured: !!cfg.pixelId,
      canCreate: metaCanCreate(cfg),
      aiUsed: aiConfigured(),
    },
  };
}

/** Build the Meta targeting object from a plan. */
function targetingFor(plan) {
  const t = { geo_locations: { countries: ['BD'] }, age_min: plan.ageMin, age_max: plan.ageMax };
  if (plan.genders === 'male') t.genders = [1];
  else if (plan.genders === 'female') t.genders = [2];
  return t;
}

/**
 * Create the whole campaign in Meta, all PAUSED, and record it. Returns the
 * AdLaunch doc. Throws MetaError when Meta isn't ready or Graph rejects a call;
 * a mid-way failure is recorded as a 'failed' launch with whatever was created.
 */
export async function createLaunch(accountId, rawPlan, { productId = null, by = 'admin', language = 'bn' } = {}) {
  const cfg = await getMetaConfig(accountId);
  if (!metaCanCreate(cfg)) {
    throw new MetaError('Connect a Facebook Page (and ad account + token) before creating ads.');
  }

  const product = productId ? await loadProduct(accountId, productId).catch(() => null) : null;
  const plan = normalizePlan(rawPlan, product?.name || 'Product');
  if (!plan.destinationUrl) throw new MetaError('A destination link is required.');
  if (!plan.primaryText) throw new MetaError('Ad text is required.');

  // Objective + optimization: conversions only when a pixel is configured,
  // otherwise optimise for link clicks (works without a pixel).
  const usePixel = !!cfg.pixelId;
  const objective = usePixel ? 'OUTCOME_SALES' : 'OUTCOME_TRAFFIC';
  const optimizationGoal = usePixel ? 'OFFSITE_CONVERSIONS' : 'LINK_CLICKS';

  // The plan's budget is in TAKA. Meta takes the budget in the ad account's own
  // currency — a USD account given 30000 "minor units" would spend $300/day.
  const info = await getAdAccountInfo(cfg);
  if (!info.currency) throw new MetaError('Could not read your ad account currency from Meta — try again.');
  const rate = bdtRateFor(info.currency, cfg);
  if (!rate) {
    throw new MetaError(`Your ad account is billed in ${info.currency}. Set "Taka per 1 ${info.currency}" under Connection first, so the ৳ budget is converted correctly.`);
  }
  const budgetNative = +(plan.dailyBudget / rate).toFixed(2); // account currency, major units
  const dailyBudgetMinor = Math.round(budgetNative * 100);

  const ids = { campaignId: '', adsetId: '', creativeId: '', adId: '' };
  try {
    ids.campaignId = await createCampaign(cfg, { name: plan.campaignName, objective });
    ids.adsetId = await createAdSet(cfg, {
      name: `${plan.campaignName} — Ad set`,
      campaignId: ids.campaignId,
      dailyBudgetMinor, // account currency, minor units
      optimizationGoal,
      targeting: targetingFor(plan),
    });
    ids.creativeId = await createAdCreative(cfg, {
      name: `${plan.campaignName} — Creative`,
      message: plan.primaryText,
      link: plan.destinationUrl,
      headline: plan.headline,
      description: plan.description,
      imageUrl: plan.imageUrl,
      cta: plan.cta,
    });
    ids.adId = await createAd(cfg, {
      name: `${plan.campaignName} — Ad`,
      adsetId: ids.adsetId,
      creativeId: ids.creativeId,
    });
  } catch (err) {
    await AdLaunch.create({
      accountId: accountId || null,
      productId: product?._id || (productId && mongoose.isValidObjectId(productId) ? productId : null),
      name: plan.campaignName,
      status: 'failed',
      ...ids,
      objective, optimizationGoal, dailyBudget: plan.dailyBudget, currency: info.currency, budgetNative,
      destinationUrl: plan.destinationUrl, plan,
      error: err instanceof MetaError ? err.message : String(err?.message || err),
    });
    throw err instanceof MetaError ? err : new MetaError('Could not create the ad: ' + (err?.message || err));
  }

  return AdLaunch.create({
    accountId: accountId || null,
    productId: product?._id || (productId && mongoose.isValidObjectId(productId) ? productId : null),
    name: plan.campaignName,
    status: 'paused',
    ...ids,
    objective, optimizationGoal, dailyBudget: plan.dailyBudget, currency: info.currency, budgetNative,
    destinationUrl: plan.destinationUrl, plan,
  });
}

async function findLaunch(accountId, id) {
  if (!mongoose.isValidObjectId(id)) throw new Error('Invalid launch id.');
  const q = { _id: id };
  if (accountId) q.accountId = accountId;
  const doc = await AdLaunch.findOne(q);
  if (!doc) throw new Error('Launch not found.');
  return doc;
}

/**
 * Activate a paused launch — the money step. Sets the campaign, ad set and ad
 * all ACTIVE. The human already confirmed in the UI; we record who/when.
 */
export async function activateLaunch(accountId, id, { by = 'admin' } = {}) {
  const doc = await findLaunch(accountId, id);
  if (doc.status === 'failed') throw new MetaError('This launch failed to create and cannot be activated.');
  const cfg = await getMetaConfig(accountId);
  if (!metaCanCreate(cfg)) throw new MetaError('Meta is not connected.');

  // Activate inner-to-outer so nothing runs until all three are live.
  if (doc.adId) await setEntityStatus(cfg, doc.adId, 'ACTIVE');
  if (doc.adsetId) await setEntityStatus(cfg, doc.adsetId, 'ACTIVE');
  if (doc.campaignId) await setEntityStatus(cfg, doc.campaignId, 'ACTIVE');

  doc.status = 'active';
  doc.activatedAt = new Date();
  doc.activatedBy = String(by || 'admin');
  await doc.save();
  return doc;
}

/** Pause an active launch again (campaign level is enough to stop spend). */
export async function pauseLaunch(accountId, id, { by = 'admin' } = {}) {
  const doc = await findLaunch(accountId, id);
  const cfg = await getMetaConfig(accountId);
  if (!metaCanCreate(cfg)) throw new MetaError('Meta is not connected.');
  if (doc.campaignId) await setEntityStatus(cfg, doc.campaignId, 'PAUSED');
  doc.status = 'paused';
  doc.pausedBy = String(by || 'admin');
  await doc.save();
  return doc;
}

export async function listLaunches(accountId, productId = null) {
  const q = {};
  if (accountId) q.accountId = accountId;
  if (productId && mongoose.isValidObjectId(productId)) q.productId = productId;
  return AdLaunch.find(q).sort({ createdAt: -1 }).limit(50).lean();
}

export default { draftPlan, createLaunch, activateLaunch, pauseLaunch, listLaunches };
