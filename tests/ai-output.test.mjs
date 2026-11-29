// AI builder: a cut-off or malformed model answer becomes a clear 502
// "try again" message instead of a 500 server error.
import { callController as call, makeT } from './_harness.mjs';
import * as ai from '../server/controllers/ai.controller.js';
import { __setModelOverride } from '../server/services/ai.service.js';

export default {
  name: 'AI output: truncation + bad JSON handled',
  seed: false,
  async fn() {
    const t = makeT('ai-output');
    const { ok } = t;
    const env = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    let seenMax = 0;
    try {
      __setModelOverride(async ({ maxTokens }) => { seenMax = maxTokens; return { text: '{"html":"<section>very long', truncated: true }; });
      let r = await call(ai.generateLandingHtml, { body: { productName: 'Belt' } });
      ok(r.status === 502 && /cut off/.test(r.body.error), 'cut-off answer → 502 with retry message');
      ok(seenMax >= 16000, 'builder asks for a long enough answer');

      __setModelOverride(async () => ({ text: '{"html": "<p>x</p>", "css": ', truncated: false }));
      r = await call(ai.generateLandingHtml, { body: { productName: 'Belt' } });
      ok(r.status === 502 && /expected format/.test(r.body.error), 'malformed JSON → 502');

      __setModelOverride(async () => ({ text: '{"html":"<section class=\\"fk-dyn fk-dyn-checkout\\"></section>","css":"","fields":{"name":"বেল্ট","content":{"buttonText":"অর্ডার"}}}', truncated: false }));
      r = await call(ai.generateLandingHtml, { body: { productName: 'Belt' } });
      ok(r.status === 200 && r.body.fields?.name === 'বেল্ট' && r.body.fields.content.buttonText === 'অর্ডার', 'valid answer → html + editor fields');
    } finally {
      __setModelOverride(null);
      if (env) process.env.ANTHROPIC_API_KEY = env; else delete process.env.ANTHROPIC_API_KEY;
    }
    return t.result();
  },
};
