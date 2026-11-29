/**
 * Sanitise landing-builder output before it is stored and rendered.
 *
 * The builder HTML/CSS is authored by a tenant's own admin, so this is a
 * defence-in-depth pass (a compromised or careless admin, and multi-tenant
 * isolation), not a full HTML sanitiser. It strips the handful of vectors that
 * would let stored markup run script or break out of the page:
 *   - <script>/<iframe>/<object>/<embed> blocks (YouTube embeds come from the
 *     dynamic video partial, not raw builder markup)
 *   - inline event handlers (on*="…")
 *   - javascript:/data:text/html URLs in href/src
 *   - </style> breakouts and CSS expression()/@import/url(javascript:) in CSS
 *
 * NOTE (Phase 2 hardening): replace this regex pass with a real parser-based
 * sanitiser (e.g. sanitize-html) once the builder ships and the block set is
 * settled. Tracked in the builder roadmap.
 */

// Paired elements are removed with their contents. Void tags (link/meta/base)
// and any unclosed or stray opening/closing tags are removed on their own —
// never "to the end of the document", which used to wipe the whole page when
// the AI put a single <link> or <meta> at the top.
const SCRIPT_PAIRED = /<\s*(script|iframe|object|embed)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const SCRIPT_TAG = /<\s*\/?\s*(script|iframe|object|embed|link|meta|base)\b[^>]*>/gi;
const EVENT_ATTR = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const BAD_URL_ATTR = /\s(href|src|srcset|xlink:href)\s*=\s*(?:"\s*(?:javascript|data)\s*:[^"]*"|'\s*(?:javascript|data)\s*:[^']*'|(?:javascript|data)\s*:[^\s>]*)/gi;

/** @param {string} html @returns {string} */
export function sanitizeBuilderHtml(html) {
  let out = String(html || '');
  // Drop script-like elements entirely (including their contents).
  // Repeat until stable so split-up tags ("<scr<script></script>ipt>") can't
  // reassemble into a working one.
  for (let i = 0, prev = null; i < 5 && prev !== out; i++) {
    prev = out;
    out = out.replace(SCRIPT_PAIRED, '').replace(SCRIPT_TAG, '');
  }
  // Strip inline event handlers and dangerous URL schemes.
  out = out.replace(EVENT_ATTR, '');
  out = out.replace(BAD_URL_ATTR, '');
  return out;
}

/** @param {string} css @returns {string} */
export function sanitizeBuilderCss(css) {
  let out = String(css || '');
  // A stray </style> would end the inline <style> block and let raw markup through.
  out = out.replace(/<\s*\/?\s*style\b[^>]*>/gi, '');
  // CSS-based script vectors.
  out = out.replace(/expression\s*\(/gi, '');
  out = out.replace(/@import\b[^;]*;?/gi, '');
  out = out.replace(/url\(\s*(['"]?)\s*javascript:[^)]*\)/gi, 'none');
  return out;
}

/**
 * Replace the builder's dynamic-block placeholders with pre-rendered partial
 * HTML. Placeholders are `<section class="… fk-dyn-<key> …">…</section>` emitted
 * by the admin builder; `rendered[key]` is the live partial string (checkout,
 * gallery, …). An unknown key is left as-is (shows the editor label) so a typo
 * never silently drops the checkout.
 *
 * Placeholder sections never nest another <section>, so a non-greedy match to
 * the first </section> is safe.
 *
 * @param {string} html sanitised builder HTML
 * @param {Record<string,string>} rendered  key → partial HTML
 * @returns {string}
 */
export function injectDynamicBlocks(html, rendered = {}) {
  return String(html || '').replace(
    /<section\b[^>]*\bclass\s*=\s*"[^"]*\bfk-dyn-([a-z_]+)\b[^"]*"[^>]*>[\s\S]*?<\/section>/gi,
    (match, key) => (Object.prototype.hasOwnProperty.call(rendered, key) ? rendered[key] : match)
  );
}

export default { sanitizeBuilderHtml, sanitizeBuilderCss, injectDynamicBlocks };
