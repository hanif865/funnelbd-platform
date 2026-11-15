import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

/**
 * AI generation for the landing-page builder (copy + full HTML). Provider-
 * agnostic: `AI_PROVIDER=anthropic` (default, Claude) or `AI_PROVIDER=openai`
 * (GPT). The selected provider's key gates the feature; when unset the feature
 * is cleanly unavailable rather than erroring deep in a request.
 *
 * Env:
 *   AI_PROVIDER=anthropic|openai
 *   ANTHROPIC_API_KEY=...   ANTHROPIC_MODEL=claude-opus-5-5 (default)
 *   OPENAI_API_KEY=...      OPENAI_MODEL=gpt-4o (default)
 */
function provider() {
  return String(process.env.AI_PROVIDER || 'anthropic').toLowerCase() === 'openai' ? 'openai' : 'anthropic';
}
export function aiProvider() {
  return provider();
}

const anthropicModel = () => process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const openaiModel = () => process.env.OPENAI_MODEL || 'gpt-4o';

export function aiConfigured() {
  return provider() === 'openai' ? !!process.env.OPENAI_API_KEY : !!process.env.ANTHROPIC_API_KEY;
}

let _anthropic = null;
let _openai = null;
function anthropicClient() {
  if (!_anthropic) _anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY
  return _anthropic;
}
function openaiClient() {
  if (!_openai) _openai = new OpenAI(); // reads OPENAI_API_KEY
  return _openai;
}

/**
 * Provider-agnostic single-shot completion. Both funnel generators ask the
 * model for one JSON object; the caller extracts it with extractJson (robust to
 * either SDK's output). Keeps the system/user split so the same prompts work
 * across providers.
 * @param {{ system: string, user: string, maxTokens?: number }} args
 * @returns {Promise<string>} the model's text output
 */
async function callModel({ system, user, maxTokens = 4000 }) {
  if (provider() === 'openai') {
    const resp = await openaiClient().chat.completions.create({
      model: openaiModel(),
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });
    return resp.choices?.[0]?.message?.content || '';
  }
  const resp = await anthropicClient().messages.create({
    model: anthropicModel(),
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
  });
  return (resp.content || []).find((b) => b.type === 'text')?.text || '';
}

export class AINotConfiguredError extends Error {
  constructor() {
    super('AI is not configured. Set ANTHROPIC_API_KEY on the server to enable it.');
    this.name = 'AINotConfiguredError';
  }
}

// The content keys we let the model fill (a subset of Product.content), plus the
// headline (name) and benefits HTML (description) and a few offer ideas.
const CONTENT_KEYS = [
  'brandTagline', 'subheadline', 'heroSubtext', 'heroHighlight',
  'benefitTitle', 'usageTitle', 'usageHtml', 'infoBar',
  'offersTitle', 'buttonText', 'checkoutTitle', 'checkoutSubtitle',
  'reviewsTitle', 'trendingBadge',
];

function systemPrompt(language) {
  const lang = language === 'en' ? 'English' : 'Bangla (বাংলা)';
  return [
    `You write high-converting single-product cash-on-delivery (COD) sales funnel copy for Bangladeshi e-commerce.`,
    `Write ALL customer-facing text in ${lang}. Keep it punchy, benefit-led, trustworthy and mobile-friendly. No fake medical claims.`,
    `Return ONLY a single JSON object (no markdown, no commentary) with exactly these top-level keys:`,
    `- "name": string — the main product headline.`,
    `- "description": string — benefits as an HTML <ul><li>…</li></ul> list (5–7 concrete benefits).`,
    `- "content": object with these string keys: ${CONTENT_KEYS.join(', ')}. "usageHtml" is an HTML <ul> list; the rest are short plain strings (badges may use an emoji).`,
    `- "offers": array of 2–3 objects { "title": string, "price": number, "quantity": number } — realistic COD package tiers (e.g. 1pc / 2pc combo). Prices in BDT as plausible placeholders the seller will edit.`,
    `Do not include any key other than name, description, content, offers.`,
  ].join('\n');
}

function extractJson(text) {
  if (!text) throw new Error('Empty AI response.');
  // Strip accidental code fences, then take the outermost { … }.
  const cleaned = String(text).replace(/```json\s*|\s*```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('AI response was not JSON.');
  return JSON.parse(cleaned.slice(start, end + 1));
}

/**
 * @param {{productName:string, notes?:string, language?:'bn'|'en'}} input
 * @returns {Promise<{name:string, description:string, content:object, offers:any[]}>}
 */
export async function generateLandingContent({ productName, notes = '', language = 'bn' } = {}) {
  if (!aiConfigured()) throw new AINotConfiguredError();
  const name = String(productName || '').trim();
  if (!name) throw new Error('Enter a product name.');

  const userMsg =
    `Product: ${name}\n` +
    (notes ? `Seller notes / details: ${String(notes).slice(0, 2000)}\n` : '') +
    `Generate the funnel copy JSON now.`;

  const text = await callModel({ system: systemPrompt(language), user: userMsg, maxTokens: 4000 });
  const data = extractJson(text);

  // Sanitize to exactly what the funnel accepts.
  const content = {};
  for (const k of CONTENT_KEYS) {
    if (typeof data?.content?.[k] === 'string') content[k] = data.content[k];
  }
  const offers = Array.isArray(data?.offers)
    ? data.offers.slice(0, 4).map((o) => ({
        title: String(o?.title || '').slice(0, 120),
        price: Math.max(0, Math.round(Number(o?.price) || 0)),
        quantity: Math.max(1, Math.round(Number(o?.quantity) || 1)),
      })).filter((o) => o.title)
    : [];

  return {
    name: String(data?.name || name).slice(0, 200),
    description: typeof data?.description === 'string' ? data.description : '',
    content,
    offers,
  };
}

// ── AI landing BUILDER (full HTML) ───────────────────────────
// Unlike generateLandingContent (which fills fixed copy fields), this produces a
// complete landing-page body (HTML + CSS) that the builder render pipeline shows
// via Product.builder. The model MUST keep the live order form + gallery by
// emitting the fk-dyn-* placeholders the server replaces with real partials.

function builderSystemPrompt(language) {
  const lang = language === 'en' ? 'English' : 'Bangla (বাংলা)';
  return [
    `You are a landing-page builder for a Bangladeshi single-product cash-on-delivery (COD) e-commerce funnel.`,
    `You output the BODY of a high-converting, mobile-first landing page as HTML + CSS that plugs into an existing system.`,
    ``,
    `Return ONLY a single JSON object (no markdown, no commentary) with exactly two string keys:`,
    `- "html": the page body markup (NO <html>, <head>, <body>, <script>, <style>, <iframe> tags).`,
    `- "css": plain CSS rules for the classes you used (NO <style> tag). Include @media rules for mobile.`,
    ``,
    `HARD REQUIREMENTS — the page breaks without these:`,
    `1. Include EXACTLY ONE \`<section class="fk-dyn fk-dyn-checkout"></section>\` where the order form belongs. The server injects the real, working checkout form here. NEVER write your own <form>, inputs, offer cards or order button inside it — leave it empty.`,
    `2. Include EXACTLY ONE \`<section class="fk-dyn fk-dyn-gallery"></section>\` where the product image slider belongs. The server injects the real gallery. Leave it empty.`,
    `3. Put the checkout block high on the page (COD buyers decide fast). A strong hero above it, then the checkout, then benefits/trust/reviews below.`,
    `4. For any "order now" call-to-action button, use \`<a class="fk-btn js-scroll-checkout" href="#checkout">…</a>\` so it scrolls to the injected form. Do not invent checkout buttons of your own.`,
    `5. Use these existing utility classes freely: fk-container (centered width wrapper — wrap each section's content in one), fk-sec (section vertical padding), fk-row + fk-col (responsive columns), fk-h (heading), fk-text (paragraph), fk-btn (button). You may add your OWN classes and style them in "css".`,
    `6. NO external resources: no CDNs, Google Fonts, <link>, remote images, background-image URLs, or <script>. Use only text, emoji, CSS shapes/gradients, and the two dynamic blocks. The system font + stylesheet are already loaded.`,
    ``,
    `Write ALL customer-facing text in ${lang}. Punchy, benefit-led, trustworthy. No fake medical or health claims.`,
  ].join('\n');
}

/**
 * Generate or iteratively edit a full landing-page body.
 * - generate: pass { productName, details }.
 * - edit: pass { currentHtml, currentCss, instruction } (productName optional).
 * @returns {Promise<{ html: string, css: string }>}
 */
export async function generateLandingHtml({ productName = '', details = '', language = 'bn', currentHtml = '', currentCss = '', instruction = '' } = {}) {
  if (!aiConfigured()) throw new AINotConfiguredError();
  const editing = !!(currentHtml && instruction);
  const name = String(productName || '').trim();
  if (!editing && !name) throw new Error('Enter a product name.');

  const userMsg = editing
    ? `Here is the current landing page.\n\n<current_html>\n${String(currentHtml).slice(0, 24000)}\n</current_html>\n\n<current_css>\n${String(currentCss).slice(0, 12000)}\n</current_css>\n\n` +
      `Apply this change, keeping everything else intact and keeping both fk-dyn placeholders exactly once:\n${String(instruction).slice(0, 2000)}\n\nReturn the FULL updated JSON now.`
    : `Product: ${name}\n` +
      (details ? `Seller notes / details: ${String(details).slice(0, 3000)}\n` : '') +
      `Build the landing page JSON now.`;

  const text = await callModel({ system: builderSystemPrompt(language), user: userMsg, maxTokens: 8000 });
  const data = extractJson(text);
  return {
    html: typeof data?.html === 'string' ? data.html : '',
    css: typeof data?.css === 'string' ? data.css : '',
  };
}

export default { aiConfigured, aiProvider, generateLandingContent, generateLandingHtml, AINotConfiguredError };
