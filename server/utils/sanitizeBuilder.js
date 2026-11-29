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
    (match, key) => {
      if (!Object.prototype.hasOwnProperty.call(rendered, key)) return match;
      const v = rendered[key];
      return typeof v === 'function' ? String(v() ?? '') : v; // functions render lazily
    }
  );
}

/**
 * Shortcodes merchants (and the AI) can type anywhere in builder HTML to pull
 * live data from the funnel:
 *   [checkout] [gallery] [hero] [hero style="split"] [reviews] [video]
 *   [photo 2] [price] [order-button] [order-button text="এখনই কিনুন"]
 * `blocks[name](args, state)` returns the HTML. Big blocks render at most once
 * (duplicate ids/scripts would break the order form or the slider); a later
 * duplicate becomes empty. A shortcode alone inside <p>…</p> drops the <p> so
 * block-level markup isn't nested inside a paragraph.
 */
export const SHORTCODE_NAMES = ['checkout', 'gallery', 'hero', 'reviews', 'video', 'photo', 'price', 'order-button'];
const ONCE = new Set(['checkout', 'gallery', 'hero', 'reviews', 'video']);
const SHORTCODE_RE = /\[(checkout|gallery|hero|reviews|video|photo|price|order-button)((?:\s+(?:[a-z-]+\s*=\s*(?:"[^"\]]*"|'[^'\]]*'|[^\s\]]+)|\d+))*)\s*\]/gi;

function parseArgs(str) {
  const args = {};
  const re = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))|(\d+)/gi;
  let m;
  while ((m = re.exec(str || ''))) {
    if (m[5]) args.n = parseInt(m[5], 10);
    else args[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return args;
}

/** Shortcode names used in `html`, in order (for the editor's block badges). */
export function findShortcodes(html) {
  const out = [];
  String(html || '').replace(SHORTCODE_RE, (m, name) => { out.push(name.toLowerCase()); return m; });
  return out;
}

export function expandShortcodes(html, blocks = {}) {
  const state = { used: new Set() };
  const unwrapped = String(html || '').replace(
    /<p\b[^>]*>\s*(\[(?:checkout|gallery|hero|reviews|video)\b[^\]]*\])\s*<\/p>/gi,
    '$1'
  );
  return unwrapped.replace(SHORTCODE_RE, (match, rawName, argStr) => {
    const name = rawName.toLowerCase();
    const fn = blocks[name];
    if (typeof fn !== 'function') return match;
    if (ONCE.has(name)) {
      if (state.used.has(name)) return '';
      state.used.add(name);
    }
    try {
      return String(fn(parseArgs(argStr), state) ?? '');
    } catch {
      return '';
    }
  });
}

export default { sanitizeBuilderHtml, sanitizeBuilderCss, injectDynamicBlocks, expandShortcodes, findShortcodes, SHORTCODE_NAMES };
