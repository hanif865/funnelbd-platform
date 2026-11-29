import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { Setting } from '../models/index.js';
import { BLOCK_MAP, cleanBlocks, blocksForPrompt } from '../blocks/registry.js';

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
// Platform-wide AI settings saved by the super-admin (Setting, accountId
// null, key 'platform:ai'). Values set there win over the env vars. Kept in
// memory so the sync helpers below stay sync; refreshed on save + every minute.
export const PLATFORM_AI_KEY = 'platform:ai';
let dbCfg = {};

export async function loadAiSettings() {
  try {
    const row = await Setting.findOne({ accountId: null, key: PLATFORM_AI_KEY }).lean();
    dbCfg = row?.value && typeof row.value === 'object' ? row.value : {};
  } catch { /* DB down — keep last known */ }
  return dbCfg;
}

export async function saveAiSettings(value) {
  await Setting.updateOne({ accountId: null, key: PLATFORM_AI_KEY }, { $set: { value } }, { upsert: true });
  dbCfg = value;
}

export function startAiSettingsRefresh() {
  loadAiSettings();
  setInterval(loadAiSettings, 60 * 1000).unref?.();
}

/** Effective settings (DB first, then env) + where each key came from. */
export function aiSettings() {
  const pick = (dbVal, envVal) => (dbVal ? { value: dbVal, source: 'panel' } : envVal ? { value: envVal, source: 'env' } : { value: '', source: '' });
  return {
    provider: String(dbCfg.provider || process.env.AI_PROVIDER || 'anthropic').toLowerCase() === 'openai' ? 'openai' : 'anthropic',
    anthropicKey: pick(dbCfg.anthropicKey, process.env.ANTHROPIC_API_KEY),
    anthropicModel: dbCfg.anthropicModel || process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
    openaiKey: pick(dbCfg.openaiKey, process.env.OPENAI_API_KEY),
    openaiModel: dbCfg.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o',
  };
}

function provider() {
  return aiSettings().provider;
}
export function aiProvider() {
  return provider();
}

const anthropicModel = () => aiSettings().anthropicModel;
const openaiModel = () => aiSettings().openaiModel;

export function aiConfigured() {
  const s = aiSettings();
  return s.provider === 'openai' ? !!s.openaiKey.value : !!s.anthropicKey.value;
}

// Clients are rebuilt whenever the key changes.
let _anthropic = null;
let _openai = null;
function anthropicClient() {
  const key = aiSettings().anthropicKey.value;
  if (!_anthropic || _anthropic._fbdKey !== key) {
    _anthropic = new Anthropic({ apiKey: key });
    _anthropic._fbdKey = key;
  }
  return _anthropic;
}
function openaiClient() {
  const key = aiSettings().openaiKey.value;
  if (!_openai || _openai._fbdKey !== key) {
    _openai = new OpenAI({ apiKey: key });
    _openai._fbdKey = key;
  }
  return _openai;
}

/** Tiny round-trip to check the key + model work. Returns { ok, error? }. */
export async function testAi() {
  if (!aiConfigured()) return { ok: false, error: 'No API key set for the selected provider.' };
  try {
    const text = await callModel({ system: 'Reply with the single word OK.', user: 'ping', maxTokens: 10 });
    return { ok: true, provider: provider(), reply: String(text).slice(0, 40) };
  } catch (err) {
    return { ok: false, provider: provider(), error: String(err?.message || err).slice(0, 300) };
  }
}

/**
 * Provider-agnostic single-shot completion. Both funnel generators ask the
 * model for one JSON object; the caller extracts it with extractJson (robust to
 * either SDK's output). Keeps the system/user split so the same prompts work
 * across providers.
 * @param {{ system: string, user: string, maxTokens?: number }} args
 * @returns {Promise<string>} the model's text output
 */
// Test hook: replace the provider call with fn({ system, user, maxTokens }) → { text, truncated }.
let modelOverride = null;
export function __setModelOverride(fn) { modelOverride = fn || null; }

async function callModel({ system, user, maxTokens = 4000, requireComplete = false }) {
  let text = '';
  let truncated = false;
  if (modelOverride) {
    ({ text = '', truncated = false } = await modelOverride({ system, user, maxTokens }));
  } else if (provider() === 'openai') {
    const resp = await openaiClient().chat.completions.create({
      model: openaiModel(),
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });
    text = resp.choices?.[0]?.message?.content || '';
    truncated = resp.choices?.[0]?.finish_reason === 'length';
  } else {
    const resp = await anthropicClient().messages.create({
      model: anthropicModel(),
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    });
    text = (resp.content || []).find((b) => b.type === 'text')?.text || '';
    truncated = resp.stop_reason === 'max_tokens';
  }
  // JSON answers that hit the length limit are cut mid-way and can't be parsed.
  if (truncated && requireComplete) throw new AIOutputError('The AI answer was too long and got cut off. Try again, or ask for a shorter page.');
  return text;
}

/** The model answered, but not in a usable form (cut off / not valid JSON). */
export class AIOutputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AIOutputError';
  }
}

export class AINotConfiguredError extends Error {
  constructor() {
    super('AI is not configured. The platform super-admin can add an API key under Platform → AI settings.');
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
  if (!text) throw new AIOutputError('The AI returned an empty answer. Please try again.');
  // Strip accidental code fences, then take the outermost { … }.
  const cleaned = String(text).replace(/```json\s*|\s*```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new AIOutputError('The AI answer was not in the expected format. Please try again.');
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw new AIOutputError('The AI answer was not in the expected format. Please try again.');
  }
}

/** Keep only the Landing-page-editor fields the funnel accepts. */
function cleanEditorFields(data, fallbackName = '') {
  const content = {};
  for (const k of CONTENT_KEYS) {
    if (typeof data?.content?.[k] === 'string' && data.content[k].trim()) content[k] = data.content[k].slice(0, 4000);
  }
  return {
    name: String(data?.name || fallbackName || '').slice(0, 200),
    description: typeof data?.description === 'string' ? data.description.slice(0, 8000) : '',
    content,
  };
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

  const text = await callModel({ system: systemPrompt(language), user: userMsg, maxTokens: 6000, requireComplete: true });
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

// How each hero layout (same keys as the Landing page editor) should look.
const HERO_LAYOUTS = {
  gallery: 'the product gallery slider first ([gallery] or [photo 1]), with only a short headline after it',
  'title-top': 'a big headline, then the product gallery/photo',
  'title-desc-top': 'a big headline and a short 1–2 line description, then the product gallery/photo',
  'full-stack': 'a small badge, a big headline and a short description, then the gallery/photo, then a line of extra text, the [price] and an [order-button]',
  'gallery-first': 'the gallery/photo first, then the headline and a short description',
  'gallery-price': 'the gallery/photo first, then the headline, the [price] and an [order-button]',
  split: 'two columns on desktop — photo on the left, headline + description + [price] + [order-button] on the right (stacked on mobile)',
  'split-reverse': 'two columns on desktop — headline + description + [price] + [order-button] on the left, photo on the right (stacked on mobile)',
  overlay: 'a large [photo 1] with the headline and an [order-button] laid over it on a dark gradient',
  card: 'a bold coloured card holding a small badge, the headline and a short description, then the gallery/photo',
  highlight: 'a bright highlight band with one key promise, then the headline, the gallery/photo and a short description',
  minimal: 'calm and centred — headline, short description, the photo, then an [order-button]',
};
const SECTION_OPTIONS = {
  benefits: 'Benefits / why buy (5–7 concrete points)',
  usage: 'How to use',
  trust: 'Why trust us (original product, cash on delivery, fast delivery, easy return)',
  reviews: 'Customer reviews — put the [reviews] shortcode in this section',
  video: 'Product video — put the [video] shortcode in this section',
  faq: 'FAQ (4–6 common questions with short answers)',
  guarantee: 'Guarantee / return policy',
  urgency: 'Limited-time offer / urgency (no fake countdown numbers)',
  specs: 'Size / specification table',
  delivery: 'Delivery & payment info (charges, time, COD)',
};

/** Clean the builder options the admin chose (everything optional). */
export function cleanBuilderOptions(o = {}) {
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  return {
    hero: HERO_LAYOUTS[o.hero] ? o.hero : 'auto',
    gallery: pick(o.gallery, ['hero', 'after-checkout', 'none'], 'hero'),
    checkout: pick(o.checkout, ['early', 'middle', 'end'], 'early'),
    sections: Array.isArray(o.sections) ? o.sections.filter((s) => SECTION_OPTIONS[s]).slice(0, 10) : null,
    tone: pick(o.tone, ['bold', 'friendly', 'premium', 'simple'], 'bold'),
    photoCount: Math.max(0, Math.min(20, parseInt(o.photoCount, 10) || 0)),
    hasReviews: !!o.hasReviews,
    hasVideo: !!o.hasVideo,
  };
}

function builderSystemPrompt(language, opts = cleanBuilderOptions()) {
  const lang = language === 'en' ? 'English' : 'Bangla (বাংলা)';
  const photos = opts.photoCount
    ? `The funnel has ${opts.photoCount} product photo(s): use [photo 1] … [photo ${opts.photoCount}] to show a specific one (e.g. inside a benefits section).`
    : 'The funnel has no product photos yet — use [gallery] only once and do not use [photo N].';
  const galleryRule = {
    hero: 'Put [gallery] (the live image slider) inside the Hero section.',
    'after-checkout': 'Put [gallery] (the live image slider) in its own section right AFTER the order form section. In the hero use [photo 1] instead.',
    none: 'Do NOT use [gallery]. Use [photo N] where a picture helps.',
  }[opts.gallery];
  const checkoutRule = {
    early: 'Put the order form section ([checkout]) right after the Hero (COD buyers decide fast).',
    middle: 'Put the order form section ([checkout]) after the benefits/trust sections, in the middle of the page.',
    end: 'Put the order form section ([checkout]) near the end, after the content sections (before FAQ/footer-like sections).',
  }[opts.checkout];
  const wanted = (opts.sections && opts.sections.length ? opts.sections : ['benefits', 'trust', 'reviews', 'faq'])
    .filter((s) => (s !== 'reviews' || opts.hasReviews) && (s !== 'video' || opts.hasVideo))
    .map((s) => `   - ${SECTION_OPTIONS[s]}`);
  const tone = { bold: 'bold, urgent and energetic', friendly: 'warm and friendly', premium: 'premium, elegant and calm', simple: 'simple and clear' }[opts.tone];

  return [
    `You are a landing-page builder for a Bangladeshi single-product cash-on-delivery (COD) e-commerce funnel.`,
    `You output the BODY of a high-converting, mobile-first landing page as HTML + CSS that plugs into an existing system.`,
    ``,
    `Return ONLY a single JSON object (no markdown, no commentary) with keys "html", "css" and "fields":`,
    `- "html": the page body markup (NO <html>, <head>, <body>, <script>, <style>, <link>, <meta>, <iframe> tags).`,
    `- "css": plain CSS rules for the classes you used (NO <style> tag). Include @media rules for mobile.`,
    ``,
    `STRUCTURE — the merchant edits the page section by section, so:`,
    `a. The html is ONLY a list of top-level <section data-fk-section="Name"> elements — nothing outside them. "Name" is a short English label the merchant sees, e.g. "Hero", "Order form", "Benefits", "Reviews", "FAQ".`,
    `b. One idea per section. Wrap each section's content in <div class="fk-container">.`,
    `c. Write the HTML neatly indented (2 spaces), one element per line, so non-technical people can read it.`,
    ``,
    `LIVE DATA SHORTCODES — the server replaces these with real, working parts of the store. Put each one on its own line:`,
    `- [checkout] — the real order form with offers. EXACTLY ONCE, alone in a section named "Order form". Never write your own form, inputs, offer cards or prices.`,
    `- [gallery] — the live product image slider. At most once.`,
    `- [photo N] — product photo number N.`,
    `- [price] — the current offer price.`,
    `- [order-button] or [order-button text="…"] — a button that scrolls to the order form. Use it for every call to action.`,
    `- [reviews] — the store's customer review screenshots. [video] — the product video.`,
    ``,
    `THIS PAGE:`,
    `1. Hero layout: ${opts.hero === 'auto' ? 'your choice — make it strong and clear' : HERO_LAYOUTS[opts.hero]}.`,
    `2. ${galleryRule}`,
    `3. ${checkoutRule}`,
    `4. ${photos}`,
    `5. Content sections to include (in a sensible order):`,
    ...wanted,
    `6. Tone: ${tone}.`,
    `7. Use these utility classes freely: fk-container, fk-sec (section padding), fk-row + fk-col (responsive columns), fk-h (heading), fk-text (paragraph). Add your OWN classes and style them in "css".`,
    `8. NO external resources: no CDNs, Google Fonts, remote images, background-image URLs. Use text, emoji, CSS shapes/gradients and the shortcodes.`,
    `9. Never style the inside of the live blocks: no CSS for broad selectors like "img" or ".your-box img" around [gallery] or [checkout] — style only your own elements by class (e.g. .hero-photo).`,
    ``,
    `Write ALL customer-facing text in ${lang}. Punchy, benefit-led, trustworthy. No fake medical or health claims.`,
    ``,
    `ALSO return a third key "fields" — the same copy as structured data for the page editor and the live order form:`,
    `- "fields.name": the main product headline used on the page.`,
    `- "fields.description": the benefits as an HTML <ul><li>…</li></ul> list.`,
    `- "fields.content": object with these string keys: ${CONTENT_KEYS.join(', ')}. "usageHtml" is an HTML <ul> list; the rest are short plain strings. "buttonText", "checkoutTitle", "checkoutSubtitle" and "offersTitle" appear inside the order form, so make them match the page.`,
    `When editing, return "fields" updated to match the edited page.`,
  ].join('\n');
}

const SECTION_EDIT_SYSTEM = [
  `You edit ONE section of a Bangladeshi COD landing page. You get its HTML and an instruction.`,
  `Return ONLY a JSON object {"html": "...", "css": "..."}:`,
  `- "html": the full updated <section data-fk-section="…"> element (keep its data-fk-section name unless asked to rename).`,
  `- "css": ONLY new CSS rules this change needs (empty string if none). Do not repeat existing rules.`,
  `Keep every shortcode ([checkout], [gallery], [photo N], [price], [order-button], [reviews], [video]) unless told to remove it. No <script>, <style>, <link>, <iframe>, external images or fonts.`,
  `Customer-facing text stays in the same language as the section. Write the HTML neatly indented.`,
].join('\n');

/**
 * Generate or iteratively edit a full landing-page body, or one section.
 * - generate: { productName, details, options }
 * - edit page: { currentHtml, currentCss, instruction }
 * - edit one section: { sectionHtml, instruction } → { html (the section), css (new rules) }
 * @returns {Promise<{ html: string, css: string, fields: object|null }>}
 */
export async function generateLandingHtml({ productName = '', details = '', language = 'bn', currentHtml = '', currentCss = '', instruction = '', sectionHtml = '', options = {} } = {}) {
  if (!aiConfigured()) throw new AINotConfiguredError();
  const opts = cleanBuilderOptions(options);

  if (sectionHtml && instruction) {
    const userMsg = `<section_html>\n${String(sectionHtml).slice(0, 16000)}\n</section_html>\n\nInstruction:\n${String(instruction).slice(0, 2000)}\n\nReturn the JSON now.`;
    const text = await callModel({ system: SECTION_EDIT_SYSTEM, user: userMsg, maxTokens: 8000, requireComplete: true });
    const data = extractJson(text);
    return { html: typeof data?.html === 'string' ? data.html : '', css: typeof data?.css === 'string' ? data.css : '', fields: null };
  }

  const editing = !!(currentHtml && instruction);
  const name = String(productName || '').trim();
  if (!editing && !name) throw new Error('Enter a product name.');

  const userMsg = editing
    ? `Here is the current landing page.\n\n<current_html>\n${String(currentHtml).slice(0, 24000)}\n</current_html>\n\n<current_css>\n${String(currentCss).slice(0, 12000)}\n</current_css>\n\n` +
      `Apply this change, keeping everything else intact, keeping the <section data-fk-section> structure and keeping [checkout] exactly once:\n${String(instruction).slice(0, 2000)}\n\nReturn the FULL updated JSON now.`
    : `Product: ${name}\n` +
      (details ? `Seller notes / details: ${String(details).slice(0, 3000)}\n` : '') +
      `Build the landing page JSON now.`;

  const text = await callModel({ system: builderSystemPrompt(language, opts), user: userMsg, maxTokens: 16000, requireComplete: true });
  const data = extractJson(text);
  return {
    html: typeof data?.html === 'string' ? data.html : '',
    css: typeof data?.css === 'string' ? data.css : '',
    fields: data?.fields && typeof data.fields === 'object' ? cleanEditorFields(data.fields, name) : null,
  };
}

// ── AI BLOCK PAGE (picks ready-made blocks, fills their fields) ─────────
// The AI never writes HTML here: it returns a JSON list of blocks from the
// library (server/blocks/registry.js); the server validates every field.

const HERO_TO_BLOCK = {
  gallery: 'picture-first', 'title-top': 'centered', 'title-desc-top': 'centered', 'full-stack': 'centered',
  'gallery-first': 'picture-first', 'gallery-price': 'picture-first', split: 'split', 'split-reverse': 'split-reverse',
  overlay: 'overlay', card: 'card', highlight: 'centered', minimal: 'centered',
};
const SECTION_TO_BLOCK = {
  benefits: 'checklist or features', usage: 'steps', trust: 'trust', reviews: 'reviews (and/or testimonials)', video: 'video',
  faq: 'faq', guarantee: 'guarantee', urgency: 'countdown or offer-banner', specs: 'specs', delivery: 'delivery',
};

function blockPageSystem(language, opts) {
  const lang = language === 'en' ? 'English' : 'Bangla (বাংলা)';
  const wanted = (opts.sections && opts.sections.length ? opts.sections : ['benefits', 'trust', 'reviews', 'faq'])
    .filter((s) => (s !== 'reviews' || opts.hasReviews) && (s !== 'video' || opts.hasVideo))
    .map((s) => `   - ${s} → use ${SECTION_TO_BLOCK[s]}`);
  const tone = { bold: 'bold, urgent and energetic', friendly: 'warm and friendly', premium: 'premium, elegant and calm', simple: 'simple and clear' }[opts.tone];
  return [
    `You design high-converting landing pages for a Bangladeshi single-product cash-on-delivery (COD) store`,
    `by choosing READY-MADE BLOCKS and filling in their fields. You never write HTML or CSS.`,
    ``,
    `Return ONLY a JSON object: {"blocks": [ {"type": "...", "props": {...}, "style": {...}} ], "fields": {...}}`,
    ``,
    `BLOCK MENU (use only these types and only these props):`,
    blocksForPrompt(),
    ``,
    `DESIGN — you are also the designer. Give EVERY block a "style" object:`,
    `  {"bg": "#rrggbb", "bg2": "#rrggbb" (optional gradient end), "color": "#rrggbb" (text), "titleColor": "#rrggbb", "accent": "#rrggbb" (buttons/badges/highlights),`,
    `   "titleSize": "s|m|l|xl", "fontSize": "s|m|l", "align": "center|left|right", "pad": "s|m|l|none", "radius": "none|s|m|l"}`,
    `  - Pick ONE cohesive palette that suits the product (e.g. greens/earth tones for natural food, deep navy + gold for premium) and use it on every block.`,
    `  - Alternate light section backgrounds (white / a soft tint) so blocks are clearly separated; use a bold colour or gradient for the hero, offer and countdown.`,
    `  - Keep strong contrast (dark text on light backgrounds, white text on dark ones). Make the hero headline "l" or "xl", section headings "m" or "l".`,
    `  - Centre short promotional blocks; left-align long reading blocks (text, steps, FAQ) when it reads better.`,
    ``,
    `RULES:`,
    `1. Exactly ONE "checkout" block (the real order form). ${{ early: 'Put it right after the hero.', middle: 'Put it in the middle, after the benefits/trust blocks.', end: 'Put it near the end, before the FAQ.' }[opts.checkout]}`,
    `2. Start with a "hero" block using layout "${opts.hero === 'auto' ? 'centered (or what fits best)' : HERO_TO_BLOCK[opts.hero] || 'centered'}". ${{ hero: 'Hero media: "gallery".', 'after-checkout': 'Hero media: "photo" (photo 1); put a "gallery" block right AFTER the checkout block.', none: 'Hero media: "photo". Do not use the "gallery" block.' }[opts.gallery]}`,
    `3. ${opts.photoCount ? `The store has ${opts.photoCount} product photo(s) — "photo" / "image-text" blocks may use photo numbers 1–${opts.photoCount}.` : 'The store has no product photos yet — avoid "photo" and "image-text" blocks.'} Leave every "image" field as "".`,
    `4. Include these content parts (sensible order, 8–14 blocks in total):`,
    ...wanted,
    `5. Add "button" blocks (or a button text) after key sections so buyers can always jump to the order form.`,
    `6. Tone: ${tone}. Write ALL customer-facing text in ${lang}. Concrete, benefit-led, trustworthy. No fake medical claims, no fake reviewer names presented as real.`,
    `7. "testimonials" only if the seller notes contain real quotes; otherwise use "reviews" (live screenshots) when available.`,
    ``,
    `ALSO return "fields" (page-editor copy that also appears inside the live order form):`,
    `- "fields.name": main headline; "fields.description": benefits as <ul><li>…</li></ul>;`,
    `- "fields.content": object with these string keys: ${CONTENT_KEYS.join(', ')}. "buttonText", "checkoutTitle", "checkoutSubtitle" and "offersTitle" appear in the order form.`,
  ].join('\n');
}

/**
 * Build (or rework) a block page.
 * - new page: { productName, details, options }
 * - change the page: { currentBlocks, instruction }
 * - change one block: { block, instruction } → { block }
 */
export async function generateBlockPage({ productName = '', details = '', language = 'bn', options = {}, currentBlocks = null, instruction = '', block = null } = {}) {
  if (!aiConfigured()) throw new AINotConfiguredError();
  const opts = cleanBuilderOptions(options);

  if (block && instruction) {
    const def = BLOCK_MAP[block.type];
    if (!def) throw new AIOutputError('Unknown block type.');
    const system = [
      `You edit ONE block of a Bangladeshi COD landing page. You never write HTML.`,
      `Block type "${block.type}" (${def.name}). Allowed props: ${blocksForPrompt().split('\n').find((l) => l.startsWith(`- "${block.type}"`)) || ''}`,
      `Style (change it when the instruction is about looks): {"bg","bg2","color","titleColor","accent": "#rrggbb", "titleSize": "s|m|l|xl", "fontSize": "s|m|l", "align": "center|left|right", "pad": "s|m|l|none", "radius": "none|s|m|l"}. Keep good contrast.`,
      `Return ONLY JSON: {"props": {...all props...}, "style": {...}}. Keep the same language as the current text.`,
    ].join('\n');
    const user = `Current block:\n${JSON.stringify({ props: block.props, style: block.style }).slice(0, 12000)}\n\nInstruction:\n${String(instruction).slice(0, 1500)}`;
    const data = extractJson(await callModel({ system, user, maxTokens: 4000, requireComplete: true }));
    const [clean] = cleanBlocks([{ id: block.id, type: block.type, props: data?.props || {}, style: data?.style || block.style }]);
    return { block: clean };
  }

  const editing = Array.isArray(currentBlocks) && currentBlocks.length && instruction;
  const name = String(productName || '').trim();
  if (!editing && !name) throw new Error('Enter a product name.');
  const user = editing
    ? `Current page blocks:\n${JSON.stringify(currentBlocks.map((b) => ({ type: b.type, props: b.props, style: b.style }))).slice(0, 30000)}\n\nApply this change and return the FULL updated JSON (keep blocks you were not asked to change exactly as they are):\n${String(instruction).slice(0, 2000)}`
    : `Product: ${name}\n${details ? `Seller notes / details: ${String(details).slice(0, 3000)}\n` : ''}Build the block page JSON now.`;
  const data = extractJson(await callModel({ system: blockPageSystem(language, opts), user, maxTokens: 12000, requireComplete: true }));
  const blocks = cleanBlocks(data?.blocks);
  if (!blocks.length) throw new AIOutputError('The AI did not return any usable blocks. Please try again.');
  if (!blocks.some((b) => b.type === 'checkout')) {
    // Never leave a page without its order form.
    const at = Math.min(1, blocks.length);
    blocks.splice(at, 0, cleanBlocks([{ type: 'checkout', props: {} }])[0]);
  }
  return {
    blocks,
    fields: data?.fields && typeof data.fields === 'object' ? cleanEditorFields(data.fields, name) : null,
  };
}

// ── AI ad-report analyst (READ-ONLY) ────────────────────────
// Given a computed ads/ROAS report (from adsReport.service), answer the seller's
// questions or give an overview. This NEVER takes an action: it does not create,
// edit, pause or spend on ads — it only reads the numbers it is handed. The
// report is built server-side; the model only sees it as context.

function adsAnalystSystemPrompt(language) {
  const lang = language === 'en' ? 'English' : 'Bangla (বাংলা)';
  return [
    `You are a performance-marketing analyst for a Bangladeshi single-product cash-on-delivery (COD) e-commerce business running Meta (Facebook) ads.`,
    `You are READ-ONLY. You analyse the numbers you are given and give clear, practical advice. You CANNOT and MUST NOT create, edit, pause, resume, or spend on any ad, change any budget, or claim to have done so. If asked to take such an action, explain that the seller must do it themselves from the Meta Ads screen — you can only advise.`,
    `Reason about the data you are given only. Do not invent campaigns, numbers, or dates. If the data is empty or spend is zero, say so plainly.`,
    `Key metrics: ROAS = revenue ÷ ad spend (a number like 2.5 means ৳2.5 back per ৳1 spent). "attributed" = only orders that carried a campaign id; "blended" = all order revenue ÷ total spend. "delivered" ROAS counts only delivered (realised COD) revenue and is the most honest profit signal for COD. CPA = spend ÷ orders. Amounts are in BDT (৳).`,
    `For COD, remind the seller when useful that placed-order ROAS overstates profit because some orders cancel or return; the delivered figure is closer to reality.`,
    `Write ALL of your answer in ${lang}. Be concise and specific: cite the actual campaign names and numbers. When giving recommendations, keep them to a short, prioritised list. Do not use markdown tables; short bullet points or plain sentences are fine.`,
  ].join('\n');
}

/**
 * Analyse a read-only ads report. Returns plain text (no JSON).
 * @param {{ report: object, question?: string, language?: 'bn'|'en' }} args
 * @returns {Promise<string>}
 */
export async function generateAdsReportInsight({ report, question = '', language = 'bn' } = {}) {
  if (!aiConfigured()) throw new AINotConfiguredError();
  if (!report || typeof report !== 'object') throw new Error('No report to analyse.');

  const q = String(question || '').trim().slice(0, 600);
  const user =
    `Here is the current Meta ad performance + ROAS report as JSON. Analyse only this.\n\n` +
    `<report>\n${JSON.stringify(report).slice(0, 14000)}\n</report>\n\n` +
    (q
      ? `The seller asks: "${q}"\nAnswer that question using the report.`
      : `Give a short overview: overall spend and ROAS (mention both placed and delivered), which campaigns are winning and which are wasting money, and 2–4 prioritised, read-only recommendations the seller could act on.`);

  const text = await callModel({ system: adsAnalystSystemPrompt(language), user, maxTokens: 1500 });
  return String(text || '').trim();
}

// ── AI ad-plan drafter (guided launch) ──────────────────────
// Drafts the creative + budget + audience for a new Meta ad from the funnel's
// product. It does NOT choose the objective, geo or optimization — the service
// fixes those to an always-valid combo (Bangladesh, pixel-aware) so the Graph
// payload can never be malformed by the model. Nothing here creates or spends.

function adPlanSystemPrompt(language) {
  const lang = language === 'en' ? 'English' : 'Bangla (বাংলা)';
  return [
    `You are a Meta (Facebook) ads copywriter for a Bangladeshi single-product cash-on-delivery (COD) e-commerce funnel.`,
    `Draft a conversion-focused ad for the given product. The ad links to the product's landing page.`,
    `Return ONLY a single JSON object (no markdown, no commentary) with exactly these keys:`,
    `- "campaignName": string — a short internal name (e.g. "Slimming Belt — COD — <month>"). English is fine here.`,
    `- "primaryText": string — the main ad body (2–4 short lines, benefit-led, with 1–3 tasteful emojis). Customer-facing.`,
    `- "headline": string — max ~40 chars, punchy. Customer-facing.`,
    `- "description": string — max ~30 chars, a supporting line (e.g. "Cash on delivery"). Customer-facing.`,
    `- "cta": one of SHOP_NOW, ORDER_NOW, BUY_NOW, GET_OFFER, LEARN_MORE.`,
    `- "dailyBudget": number — a sensible starting DAILY budget in BDT for a COD test (a realistic beginner value, e.g. 300–800).`,
    `- "ageMin": integer 13–65. "ageMax": integer 13–65 (>= ageMin).`,
    `- "genders": one of "all", "male", "female" — based on who the product suits.`,
    `Write campaignName in English; write primaryText, headline and description in ${lang}. No fake medical or health claims. Do not invent prices or guarantees not implied by the product.`,
  ].join('\n');
}

/**
 * Draft an ad plan from product details. Returns the model's suggested copy +
 * budget + audience (the service validates/normalises before use).
 * @param {{ productName:string, details?:string, language?:'bn'|'en' }} input
 * @returns {Promise<object>}
 */
export async function generateAdPlan({ productName, details = '', language = 'bn' } = {}) {
  if (!aiConfigured()) throw new AINotConfiguredError();
  const name = String(productName || '').trim();
  if (!name) throw new Error('A product name is required to draft an ad.');

  const user =
    `Product: ${name}\n` +
    (details ? `Details / benefits: ${String(details).slice(0, 2000)}\n` : '') +
    `Draft the ad plan JSON now.`;

  const text = await callModel({ system: adPlanSystemPrompt(language), user, maxTokens: 2000, requireComplete: true });
  return extractJson(text);
}

export default { aiConfigured, aiProvider, generateLandingContent, generateLandingHtml, generateAdsReportInsight, generateAdPlan, AINotConfiguredError };
