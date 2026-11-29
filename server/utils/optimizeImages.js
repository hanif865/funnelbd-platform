import fs from 'node:fs';
import path from 'node:path';
import { UPLOAD_DIR, buildSrcset } from '../services/image.service.js';

/**
 * Speed pass for builder / block pages (AI-written HTML often has full-size
 * images, absolute URLs on another of our domains, and no lazy loading).
 *
 *  1. `https://<any host>/public/uploads/x.webp` → `/public/uploads/x.webp`
 *     when that file is ours (exists in uploads) — no extra DNS/TLS
 *     connection to another domain.
 *  2. Our WebP uploads without a srcset get one (240/480/800 variants), so
 *     phones download the small file.
 *  3. The first image (the likely LCP) loads eagerly with high priority;
 *     every later image is lazy + async and loses any high priority.
 *
 * Returns { html, lcp } — lcp = { src, srcset, sizes } of the first image, for
 * a <link rel="preload"> in the page head.
 */
const exists = new Map();
function ours(file) {
  if (exists.has(file)) return exists.get(file);
  const ok = /^[\w.-]+$/.test(file) && fs.existsSync(path.join(UPLOAD_DIR, file));
  exists.set(file, ok);
  return ok;
}

export function localizeUploadUrls(text) {
  return String(text || '').replace(/https?:\/\/[a-z0-9.-]+(?::\d+)?\/public\/uploads\/([\w.-]+)/gi, (m, file) => (ours(file) ? `/public/uploads/${file}` : m));
}

const DEFAULT_SIZES = '(max-width: 640px) 100vw, 600px';

export function optimizePageImages(html) {
  let first = null;
  let i = 0;
  const out = localizeUploadUrls(html).replace(/<img\b([^>]*?)\/?>/gi, (tag, attrs) => {
    const srcM = attrs.match(/\ssrc\s*=\s*"([^"]*)"/i);
    const src = srcM ? srcM[1] : '';
    let a = attrs;
    const has = (name) => new RegExp(`\\s${name}\\s*=`, 'i').test(a);

    // 2. srcset for our full-size WebP uploads (not for -240/-480/-800 variants).
    if (src && !has('srcset') && /^\/public\/uploads\/[\w.-]+\.webp$/i.test(src) && !/-(240|480|800)\.webp$/i.test(src)) {
      const ss = buildSrcset(src);
      if (ss) a += ` srcset="${ss}"${has('sizes') ? '' : ` sizes="${DEFAULT_SIZES}"`}`;
    }

    // 3. priority: first image eager/high, the rest lazy.
    a = a.replace(/\sfetchpriority\s*=\s*"[^"]*"/i, '');
    if (i === 0) {
      a = a.replace(/\sloading\s*=\s*"[^"]*"/i, '') + ' loading="eager" fetchpriority="high"';
      const ssM = a.match(/\ssrcset\s*=\s*"([^"]*)"/i);
      const szM = a.match(/\ssizes\s*=\s*"([^"]*)"/i);
      first = src ? { src, srcset: ssM ? ssM[1] : '', sizes: szM ? szM[1] : (ssM ? DEFAULT_SIZES : '') } : null;
    } else if (!has('loading')) {
      a += ' loading="lazy"';
    }
    if (!has('decoding')) a += ' decoding="async"';
    i++;
    return `<img${a}>`;
  });
  return { html: out, lcp: first };
}

export default { optimizePageImages, localizeUploadUrls };
