import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nanoid } from 'nanoid';
import { optimizeToWebpSet, ImageProcessingError } from '../services/image.service.js';
import { recordMedia } from './media.controller.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.resolve(__dirname, '../../public/uploads');
mkdirSync(UPLOAD_DIR, { recursive: true });

// Kept in memory: the original is never written to disk — only the optimized
// WebP is. Large originals are fine since they get shrunk before saving.
export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB original → typically <200KB WebP
  fileFilter: (req, file, cb) => {
    // Loose pre-check; sharp decides for real (content, not extension/mime).
    const ok = file.mimetype.startsWith('image/') || /\.(heic|heif|avif)$/i.test(file.originalname);
    if (!ok) return cb(new Error('Only images can be uploaded.'));
    cb(null, true);
  },
}).single('image');

/**
 * POST /api/admin/upload (multipart, field "image") → { url, width, height, ... }.
 * Any image format in, optimized WebP out. The returned URL is stored in
 * product.images / content.reviewImages / offer.image.
 */
export function handleUpload(req, res, next) {
  uploadMiddleware(req, res, async (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Image cannot be larger than 15MB.' : err.message;
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'No file received.' });

    try {
      const { buffer, width, height, variants } = await optimizeToWebpSet(req.file.buffer);
      const id = `${Date.now()}-${nanoid(8)}`;
      const filename = `${id}.webp`;
      await fs.writeFile(path.join(UPLOAD_DIR, filename), buffer);
      // Responsive variants (NAME-<w>.webp) for srcset. Best-effort — a failed
      // variant just means the browser falls back to the main image.
      await Promise.all(
        variants.map((v) => fs.writeFile(path.join(UPLOAD_DIR, `${id}-${v.width}.webp`), v.buffer).catch(() => {}))
      );

      const url = `/public/uploads/${filename}`;
      // Every upload shows up in the account's media library.
      const media = await recordMedia({
        accountId: req.accountId,
        url,
        name: req.body?.name || req.file.originalname,
        width, height, bytes: buffer.length, originalBytes: req.file.size,
        uploadedBy: req.admin?._id,
      }).catch(() => null);

      res.status(201).json({
        ok: true,
        id: media?._id,
        url,
        width,
        height,
        originalBytes: req.file.size,
        bytes: buffer.length,
      });
    } catch (e) {
      if (e instanceof ImageProcessingError) return res.status(400).json({ error: e.message });
      next(e);
    }
  });
}

// ─── Voice files (order confirmation call) ───────────────
const MAX_AUDIO_MB = 10;
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_MB * 1024 * 1024 },
}).single('audio');

/**
 * Identify the format from the file's bytes, not its name or claimed type, so
 * only real audio lands in the public folder. WAV is left out: nginx's default
 * mime.types doesn't know it, and Safari refuses to play untyped audio.
 */
export function detectAudioExt(b) {
  if (!b || b.length < 12) return '';
  if (b.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3'; // MPEG frame sync
  if (b.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  if (b.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  return '';
}

/** POST /api/admin/upload/audio (multipart, field "audio") → { url, bytes }. */
export function handleAudioUpload(req, res, next) {
  audioUpload(req, res, async (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `Voice file cannot be larger than ${MAX_AUDIO_MB}MB.` : err.message;
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    const ext = detectAudioExt(req.file.buffer);
    if (!ext) return res.status(400).json({ error: 'Use an MP3, M4A or OGG audio file.' });

    try {
      const filename = `${Date.now()}-${nanoid(8)}.${ext}`;
      await fs.writeFile(path.join(UPLOAD_DIR, filename), req.file.buffer);
      res.status(201).json({ ok: true, url: `/public/uploads/${filename}`, bytes: req.file.size });
    } catch (e) {
      next(e);
    }
  });
}

// ─── Hero video (landing page) ───────────────────────────
// 15MB keeps it under nginx's client_max_body_size (16m) and fast on mobile.
const MAX_VIDEO_MB = 15;
const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024 },
}).single('video');

/** MP4 (ISO-BMFF "ftyp", not an audio-only M4A) or WebM, by file bytes. */
export function detectVideoExt(b) {
  if (!b || b.length < 12) return '';
  if (b.toString('latin1', 4, 8) === 'ftyp') {
    const brand = b.toString('latin1', 8, 12);
    return /^M4A|^M4B/.test(brand) ? '' : 'mp4';
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  return '';
}

/** POST /api/admin/upload/video (multipart, field "video") → { url, bytes }. */
export function handleVideoUpload(req, res, next) {
  videoUpload(req, res, async (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `Video cannot be larger than ${MAX_VIDEO_MB}MB — shorten or compress it.` : err.message;
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    const ext = detectVideoExt(req.file.buffer);
    if (!ext) return res.status(400).json({ error: 'Use an MP4 or WebM video file.' });
    try {
      const filename = `${Date.now()}-${nanoid(8)}.${ext}`;
      await fs.writeFile(path.join(UPLOAD_DIR, filename), req.file.buffer);
      res.status(201).json({ ok: true, url: `/public/uploads/${filename}`, bytes: req.file.size });
    } catch (e) {
      next(e);
    }
  });
}

export default { handleUpload, handleAudioUpload, handleVideoUpload };
