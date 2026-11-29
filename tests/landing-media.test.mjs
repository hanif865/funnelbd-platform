// Landing media: video upload sniffing + new Product content fields persist.
import { makeT } from './_harness.mjs';
import { detectVideoExt, detectAudioExt } from '../server/controllers/upload.controller.js';
import { Product } from '../server/models/index.js';

const buf = (s, pad = 16) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(pad)]);

export default {
  name: 'Landing media: video sniffing + font/sound fields',
  seed: false,
  async fn() {
    const t = makeT('landing-media');
    const { ok } = t;

    ok(detectVideoExt(buf('\x00\x00\x00\x18ftypisom')) === 'mp4', 'MP4 (isom) detected');
    ok(detectVideoExt(buf('\x00\x00\x00\x18ftypmp42')) === 'mp4', 'MP4 (mp42) detected');
    ok(detectVideoExt(buf('\x00\x00\x00\x18ftypM4A ')) === '', 'audio-only M4A is not a video');
    ok(detectVideoExt(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 0])) === 'webm', 'WebM detected');
    ok(detectVideoExt(buf('<html><script>')) === '', 'HTML rejected');
    ok(detectAudioExt(buf('ID3\x03')) === 'mp3', 'audio sniffing unchanged');

    const p = await Product.create({ name: 'X', slug: 'media-x', content: { fontFamily: 'solaiman', bgAudioEnabled: true, bgAudioUrl: '/public/uploads/a.mp3', bgAudioVolume: 15, heroImageMode: 'video', heroVideo: '/public/uploads/v.mp4' } });
    const back = await Product.findById(p._id).lean();
    ok(back.content.fontFamily === 'solaiman' && back.content.bgAudioVolume === 15 && back.content.heroImageMode === 'video', 'font / sound / video fields saved');
    let bad = false;
    try { await Product.create({ name: 'Y', slug: 'media-y', content: { bgAudioVolume: 150 } }); } catch { bad = true; }
    ok(bad, 'volume above 100 rejected');
    return t.result();
  },
};
