import {
  aiConfigured,
  aiProvider,
  generateLandingContent,
  generateLandingHtml as aiGenerateLandingHtml,
  generateBlockPage,
  AINotConfiguredError,
  AIOutputError,
} from '../services/ai.service.js';
import { sanitizeBuilderHtml, sanitizeBuilderCss } from '../utils/sanitizeBuilder.js';

/** GET /api/admin/ai/status → whether AI features are available + which provider. */
export function aiStatus(req, res) {
  res.json({ configured: aiConfigured(), provider: aiProvider() });
}

/** POST /api/admin/ai/landing → generate funnel copy from a product name + notes. */
export async function generateLanding(req, res, next) {
  try {
    const { productName, notes, language } = req.body || {};
    const result = await generateLandingContent({ productName, notes, language });
    res.json({ ok: true, ...result });
  } catch (err) {
    handleAiError(err, res, next);
  }
}

/**
 * POST /api/admin/ai/landing-html → generate or edit a full landing-page body.
 * Body: { productName, details, language }  (generate)
 *    or { currentHtml, currentCss, instruction, language }  (iterate)
 * Returns sanitised { html, css } the builder can store/preview directly.
 */
export async function generateLandingHtml(req, res, next) {
  try {
    const { productName, details, language, currentHtml, currentCss, instruction, sectionHtml, options } = req.body || {};
    const out = await aiGenerateLandingHtml({ productName, details, language, currentHtml, currentCss, instruction, sectionHtml, options });
    // `fields` = the same copy for the Landing page editor (name, benefits,
    // content texts); the builder saves it alongside the HTML so both stay in sync.
    const fields = out.fields
      ? { ...out.fields, description: sanitizeBuilderHtml(out.fields.description || ''), content: { ...out.fields.content, ...(out.fields.content?.usageHtml ? { usageHtml: sanitizeBuilderHtml(out.fields.content.usageHtml) } : {}) } }
      : null;
    res.json({
      ok: true,
      html: sanitizeBuilderHtml(out.html),
      css: sanitizeBuilderCss(out.css),
      fields,
    });
  } catch (err) {
    handleAiError(err, res, next);
  }
}

/**
 * POST /api/admin/ai/landing-blocks → build or change a block page.
 * Body: { productName, details, options }            (new page)
 *    or { currentBlocks, instruction }                (change the page)
 *    or { block, instruction }                        (change one block)
 */
export async function generateLandingBlocks(req, res, next) {
  try {
    const { productName, details, language, options, currentBlocks, instruction, block } = req.body || {};
    res.json({ ok: true, ...(await generateBlockPage({ productName, details, language, options, currentBlocks, instruction, block })) });
  } catch (err) {
    handleAiError(err, res, next);
  }
}

function handleAiError(err, res, next) {
  if (err instanceof AINotConfiguredError) {
    return res.status(503).json({ error: err.message });
  }
  if (err?.name === 'AuthenticationError' || err?.status === 401) {
    return res.status(503).json({ error: 'The AI API key is invalid. The platform super-admin can fix it under Platform → AI settings.' });
  }
  // The model answered but unusably (cut off / malformed): ask to retry,
  // not a server crash.
  if (err instanceof AIOutputError) return res.status(502).json({ error: err.message });
  if (err?.status === 429) return res.status(503).json({ error: 'The AI service is busy or out of credit right now. Try again in a minute.' });
  if (err?.message && /Enter a product name/.test(err.message)) {
    return res.status(400).json({ error: err.message });
  }
  next(err);
}

export default { aiStatus, generateLanding, generateLandingHtml, generateLandingBlocks };
