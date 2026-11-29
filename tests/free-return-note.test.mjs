// Free delivery → "refusing the parcel costs ৳X" note above the order button:
// settings defaults, save/sanitise, and the note rendered in the order form.
import ejs from 'ejs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callController as call, makeT } from './_harness.mjs';
import * as settings from '../server/controllers/settings.controller.js';

const VIEWS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../server/views');

export default {
  name: 'Free delivery return note',
  seed: true,
  async fn() {
    const t = makeT('free-return-note');
    const { ok } = t;

    let r = await call(settings.getGeneralSettings, { query: {} });
    ok(r.body.freeDelivery.returnNote === true && r.body.freeDelivery.returnCharge === 150 && /\{charge\}/.test(r.body.returnNoteDefaultText), 'defaults: note on, ৳150, default text');

    r = await call(settings.updateGeneralSettings, { query: {}, body: { freeDelivery: { allFree: true, returnNote: true, returnCharge: '120', returnText: 'ফেরত দিলে {charge} টাকা <script>x</script>' } } });
    r = await call(settings.getGeneralSettings, { query: {} });
    const fd = r.body.freeDelivery;
    ok(fd.allFree && fd.returnCharge === 120 && !/[<>]/.test(fd.returnText), 'saved: charge number, text without < >');

    // Render just the order-form partial with this setting.
    const render = (freeDelivery) => ejs.renderFile(path.join(VIEWS, 'partials/checkout.ejs'), {
      product: { name: 'P', content: {} }, offers: [], fields: [], zones: [], settings: { freeDelivery, storeInfo: {} },
      storePhones: [], imgSrcset: null, imgThumb: (s) => s, defaultOfferId: '', defaultZoneId: '',
    }, { root: VIEWS });
    let html = await render(fd);
    ok(/id="freeReturnNote"/.test(html) && html.includes('১২০ টাকা'), 'note rendered with the amount in Bangla digits');
    html = await render({ ...fd, returnNote: false });
    ok(!/freeReturnNote/.test(html), 'note hidden when turned off');
    html = await render({ enabled: false, allFree: false });
    ok(!/freeReturnNote/.test(html), 'no note when free delivery is off');
    return t.result();
  },
};
