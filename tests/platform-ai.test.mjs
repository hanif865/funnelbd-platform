// Super-admin platform AI settings: saved in DB, keys masked, empty = keep,
// clear removes, and the AI gate (aiConfigured) follows the saved key.
import { callController as call, makeT } from './_harness.mjs';
import * as sa from '../server/controllers/superadmin.controller.js';
import { aiConfigured, aiProvider, loadAiSettings } from '../server/services/ai.service.js';
import { Setting } from '../server/models/index.js';

export default {
  name: 'Platform AI settings (super-admin)',
  seed: false,
  async fn() {
    const t = makeT('platform-ai');
    const { ok } = t;
    const env = { a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENAI_API_KEY, p: process.env.AI_PROVIDER };
    delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY; delete process.env.AI_PROVIDER;
    try {
      await loadAiSettings();
      let r = await call(sa.getPlatformAi, {});
      ok(r.body.configured === false && r.body.anthropic.key.set === false, 'starts unconfigured');

      const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz-1234';
      r = await call(sa.updatePlatformAi, { body: { provider: 'anthropic', anthropicKey: KEY, anthropicModel: 'claude-opus-5-5' } });
      ok(r.body.ok && r.body.configured === true && aiConfigured() === true, 'saving a key enables AI');
      ok(!JSON.stringify(r.body).includes(KEY) && r.body.anthropic.key.masked.endsWith('1234'), 'key is never returned in full');
      const row = await Setting.findOne({ key: 'platform:ai', accountId: null }).lean();
      ok(row?.value?.anthropicKey === KEY, 'stored as platform setting (accountId null)');

      r = await call(sa.updatePlatformAi, { body: { provider: 'anthropic', anthropicKey: '', anthropicModel: 'claude-sonnet-5-5' } });
      ok(r.body.anthropic.key.set && r.body.anthropic.model === 'claude-sonnet-5-5', 'empty key field keeps the saved key');

      r = await call(sa.updatePlatformAi, { body: { provider: 'openai', anthropicKey: '' } });
      ok(aiProvider() === 'openai' && aiConfigured() === false, 'switching to a provider without a key → not configured');

      r = await call(sa.updatePlatformAi, { body: { provider: 'anthropic', anthropicKey: 'bad key' } });
      ok(r.status === 400, 'key with spaces rejected');

      r = await call(sa.updatePlatformAi, { body: { provider: 'anthropic', clearAnthropicKey: true } });
      ok(r.body.anthropic.key.set === false && aiConfigured() === false, 'clear removes the key');
    } finally {
      if (env.a) process.env.ANTHROPIC_API_KEY = env.a;
      if (env.o) process.env.OPENAI_API_KEY = env.o;
      if (env.p) process.env.AI_PROVIDER = env.p;
      await Setting.deleteMany({ key: 'platform:ai' });
      await loadAiSettings();
    }
    return t.result();
  },
};
