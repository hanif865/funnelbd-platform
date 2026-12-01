// Location match keys: district from the typed address (no 'dhaka' guess),
// division as `st`, Cloudflare IP location only as a fallback.
import { makeT } from './_harness.mjs';
import { extractCity, divisionOf, geoFromHeaders, buildFacebookUserData, sha256Hex } from '../server/services/tracking/hash.util.js';
import { buildPurchaseJobs } from '../server/services/tracking/index.js';

export default {
  name: 'Location match keys',
  seed: false,
  async fn() {
    const t = makeT('geo-match');
    const { ok } = t;
    ok(extractCity('বাড়ি ১২, রোড ৩') === '', 'no district found → empty, not dhaka');
    ok(extractCity('কালিয়াকৈর, গাজীপুর, ঢাকা') === 'gazipur', 'district wins over the division name');
    ok(extractCity('টেকনাফ, কক্সবাজার, চট্টগ্রাম') === 'coxsbazar', 'Cox’s Bazar not Chattogram');
    ok(extractCity('মিরপুর ১০, ঢাকা') === 'dhaka', 'Dhaka address');
    ok(extractCity('বাসা ৫', 'ঢাকার বাইরে') === '', '"outside Dhaka" zone is not Dhaka');
    ok(extractCity('সোনাডাঙ্গা, খুলনা', 'ঢাকার মধ্যে') === 'khulna', 'typed address beats the zone');
    ok(extractCity('বাসা ৫', 'ঢাকার মধ্যে') === 'dhaka', 'inside-Dhaka zone used when the address has no district');
    ok(extractCity('রামগতি, লক্ষ্মীপুর') === 'lakshmipur' && extractCity('Bandarban sadar') === 'bandarban', 'hill/coastal districts added');
    ok(divisionOf('gazipur') === 'dhaka' && divisionOf('kurigram') === 'rangpur' && divisionOf('feni') === 'chattogram' && divisionOf('') === '', 'district → division');

    const g = geoFromHeaders({ 'cf-ipcity': 'Rangpur', 'cf-region': 'Rangpur Division', 'cf-ipcountry': 'BD' });
    ok(g.city === 'rangpur' && g.region === 'rangpur' && g.country === 'bd', 'Cloudflare location headers read');
    ok(geoFromHeaders({ 'cf-region': 'Chittagong' }).region === 'chattogram', 'region spelling normalised');
    ok(geoFromHeaders({}).city === '' && geoFromHeaders({ 'cf-ipcountry': 'XX' }).country === '', 'missing headers → empty');

    const ud = buildFacebookUserData({ phone: '01712345678', address: 'সদর, কুড়িগ্রাম' });
    ok(ud.ct[0] === sha256Hex('kurigram') && ud.st[0] === sha256Hex('rangpur'), 'ct + st (division) sent hashed');
    const noAddr = buildFacebookUserData({ phone: '01712345678', address: 'বাসা ৫' });
    ok(!noAddr.ct && !noAddr.st, 'unknown address → no ct/st at all');
    const fallback = buildFacebookUserData({ city: 'sylhet', region: '' });
    ok(fallback.st[0] === sha256Hex('sylhet'), 'IP city gives its division');

    const order = { _id: 'o1', orderNumber: 1, offerId: 'x', total: 500, customer: { phone: '01712345678', name: 'ক খ', address: 'বাসা ৫' }, tracking: { eventId: 'pur_1', geoCity: 'khulna', geoRegion: 'khulna' } };
    const fb = buildPurchaseJobs(order).find((j) => j.platform === 'facebook');
    ok(fb.eventInput.userData.ct[0] === sha256Hex('khulna') && fb.eventInput.userData.st[0] === sha256Hex('khulna'), 'Purchase falls back to the IP location stored on the order');
    const typed = buildPurchaseJobs({ ...order, customer: { ...order.customer, address: 'সদর, দিনাজপুর' } }).find((j) => j.platform === 'facebook');
    ok(typed.eventInput.userData.ct[0] === sha256Hex('dinajpur'), 'typed district beats the IP city');
    return t.result();
  },
};
