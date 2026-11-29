/**
 * Small, safe CSS minifier for the inlined landing stylesheet: drops comments
 * and collapses whitespace around punctuation. Quoted strings (e.g. `content`)
 * are left exactly as written.
 */
export function minifyCss(css) {
  const parts = String(css || '').split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
  return parts
    .map((p, i) => (i % 2
      ? p
      : p
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s*([{};,>])\s*/g, '$1')
        .replace(/:\s+/g, ':')
        .replace(/;}/g, '}')))
    .join('')
    .trim();
}

export default minifyCss;
