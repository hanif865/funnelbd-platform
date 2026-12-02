// Guided ad launch: PAUSED-first creation, minor-unit budget, activate step,
// readiness guard. Graph is stubbed via global.fetch — no network, no live Meta.
import { callController as call, makeT } from './_harness.mjs';
import { Account, Product, AdLaunch } from '../server/models/index.js';
import { saveMetaConfig, __clearAdAccountInfoCache } from '../server/services/meta.service.js';
import { createLaunch, activateLaunch, draftPlan } from '../server/services/adLaunch.service.js';
import { createAdLaunch } from '../server/controllers/meta.controller.js';
import { invalidateSettingsCache } from '../server/services/settings.service.js';

function stubGraph() {
  const calls = [];
  const real = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const path = String(url).split('?')[0].replace(/^.*graph\.facebook\.com\/v[\d.]+\//, '');
    const body = opts.body ? Object.fromEntries(new URLSearchParams(opts.body)) : {};
    calls.push({ path, method: opts.method || 'GET', body });
    if (/^act_\d+$/.test(path) && !opts.body) return { ok: true, json: async () => ({ currency: global.__metaCur || 'BDT', timezone_name: 'Asia/Dhaka' }) };
    let id = 'obj_1';
    if (/\/campaigns$/.test(path)) id = 'camp_1';
    else if (/\/adsets$/.test(path)) id = 'set_1';
    else if (/\/adcreatives$/.test(path)) id = 'cre_1';
    else if (/\/ads$/.test(path)) id = 'ad_1';
    return { ok: true, json: async () => ({ id }) };
  };
  return { calls, restore: () => { global.fetch = real; } };
}

const PLAN = {
  campaignName: 'Belt — COD', primaryText: 'দারুণ অফার 🔥', headline: 'স্লিমিং বেল্ট',
  description: 'ক্যাশ অন ডেলিভারি', cta: 'ORDER_NOW', dailyBudget: 300,
  ageMin: 18, ageMax: 45, genders: 'female',
  destinationUrl: 'https://shop.example.com/funnel-step/belt/', imageUrl: 'https://shop.example.com/img/belt.jpg',
};

export default {
  name: 'Ad launch: PAUSED-first create + activate + guard',
  seed: false,
  async fn() {
    const t = makeT('ad-launch');
    const { ok } = t;
    invalidateSettingsCache();

    const A = await Account.create({ name: 'Acme', slug: 'acme-launch' });
    const product = await Product.create({ name: 'Slimming Belt', slug: 'belt', accountId: A._id, images: ['/uploads/belt.jpg'] });

    // No Page id yet → not ready to create.
    await saveMetaConfig(A._id, { accessToken: 'EAAtoken', adAccountId: '999' });
    let threw = false;
    try { await createLaunch(A._id, PLAN, { productId: product._id }); } catch (e) { threw = /Connect a Facebook Page/i.test(e.message); }
    ok(threw, 'createLaunch blocked until a Page id is set');

    const disc = await call(createAdLaunch, { accountId: String(A._id), body: { plan: PLAN, funnel: String(product._id) } });
    ok(disc.status === 400, 'controller returns 400 when Page not configured');

    // Add Page id → ready.
    await saveMetaConfig(A._id, { pageId: '555000' });

    const g = stubGraph();
    let launch;
    try {
      launch = await createLaunch(A._id, PLAN, { productId: product._id, by: 'Tester' });
    } finally {
      g.restore();
    }

    ok(launch.status === 'paused', 'launch recorded as paused');
    ok(launch.campaignId === 'camp_1' && launch.adsetId === 'set_1' && launch.creativeId === 'cre_1' && launch.adId === 'ad_1', 'all four ids captured in order');

    const byPath = (re) => g.calls.find((c) => re.test(c.path));
    const camp = byPath(/\/campaigns$/);
    const set = byPath(/\/adsets$/);
    const cre = byPath(/\/adcreatives$/);
    const ad = byPath(/\/ads$/);
    ok(camp.body.status === 'PAUSED' && camp.body.special_ad_categories === '[]', 'campaign created PAUSED with special_ad_categories');
    ok(camp.body.objective === 'OUTCOME_TRAFFIC', 'no pixel → traffic objective');
    ok(set.body.status === 'PAUSED' && set.body.daily_budget === '30000', 'ad set PAUSED, budget in minor units (৳300→30000)');
    ok(set.body.optimization_goal === 'LINK_CLICKS', 'no pixel → link-click optimization');
    ok(/"countries":\["BD"\]/.test(set.body.targeting) && /"genders":\[2\]/.test(set.body.targeting), 'targets Bangladesh + women');
    ok(/"page_id":"555000"/.test(cre.body.object_story_spec) && cre.body.object_story_spec.includes('shop.example.com'), 'creative uses the Page + destination link');
    ok(ad.body.status === 'PAUSED', 'ad created PAUSED');

    ok(/campaign_id=\{\{campaign\.id\}\}/.test(cre.body.url_tags || ''), 'creative tags clicks with the campaign id (ROAS matching)');

    // USD ad account: a ৳ budget must be converted, never sent as dollars.
    __clearAdAccountInfoCache(); global.__metaCur = 'USD';
    const g3 = stubGraph();
    let refused = '';
    try { await createLaunch(A._id, PLAN, { productId: product._id }); } catch (e) { refused = e.message; } finally { g3.restore(); }
    ok(/billed in USD/.test(refused) && !g3.calls.some((c) => /\/adsets$/.test(c.path)), 'USD account without a taka rate → refused, nothing created');
    await saveMetaConfig(A._id, { bdtRate: '120' });
    invalidateSettingsCache();
    const g4 = stubGraph();
    let usd;
    try { usd = await createLaunch(A._id, PLAN, { productId: product._id }); } finally { g4.restore(); }
    const set4 = g4.calls.find((c) => /\/adsets$/.test(c.path));
    ok(set4.body.daily_budget === '250' && usd.currency === 'USD' && usd.budgetNative === 2.5 && usd.dailyBudget === 300, '৳300 at ৳120/$ → $2.50/day (250 cents)');
    __clearAdAccountInfoCache(); global.__metaCur = undefined;

    // NONE of the create calls ever set ACTIVE.
    ok(!g.calls.some((c) => c.body.status === 'ACTIVE'), 'create never sets ACTIVE');

    // Activate = the money step: flips all three to ACTIVE and stamps who/when.
    const g2 = stubGraph();
    let activated;
    try {
      activated = await activateLaunch(A._id, launch._id, { by: 'Tester' });
    } finally {
      g2.restore();
    }
    ok(activated.status === 'active' && activated.activatedBy === 'Tester' && activated.activatedAt, 'activate marks active + records who');
    const activeTargets = g2.calls.filter((c) => c.body.status === 'ACTIVE').map((c) => c.path);
    ok(activeTargets.includes('ad_1') && activeTargets.includes('set_1') && activeTargets.includes('camp_1'), 'ad + ad set + campaign all set ACTIVE');

    // Persisted + isolated.
    const stored = await AdLaunch.findById(launch._id).lean();
    ok(stored && String(stored.accountId) === String(A._id) && stored.status === 'active', 'launch persisted under the account');

    // draftPlan works without AI (fallback) and reflects Page readiness.
    const draft = await draftPlan(A._id, product._id);
    ok(draft.plan.destinationUrl.endsWith('/funnel-step/belt/'), 'draft destination derived from funnel slug');
    ok(draft.plan.imageUrl.startsWith('http'), 'draft image made absolute');
    ok(draft.meta.canCreate === true && draft.meta.aiUsed === false, 'draft reports readiness + AI off');

    return t.result();
  },
};
