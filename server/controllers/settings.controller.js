import mongoose from 'mongoose';
import { getSettings, setSetting, getFunnelSetting, setFunnelSetting } from '../services/settings.service.js';
import { getSmsConfig, SMS_DEFAULTS } from '../services/sms.service.js';
import { getCourierConfig, saveCourierConfig, COURIER_DEFAULTS } from '../services/courier.service.js';
import { getBalance as courierRatioBalance } from '../services/courierRatio.service.js';
import { normalizeStoreInfo } from '../services/storeInfo.js';
import { getDefaultProductId } from '../services/catalog.cache.js';
import { ORDER_CALL_KEY, DEFAULT_TEXTS, getOrderCallConfig, normalizeOrderCall, getOrderCallStats } from '../services/orderCall.service.js';

// The tenant this request belongs to (set by auth middleware).
function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

// storeInfo + freeDelivery are per funnel within the account.
async function targetFunnel(req) {
  const accountId = acct(req);
  const q = req.query.funnel;
  if (q && mongoose.isValidObjectId(q)) return q;
  return getDefaultProductId(accountId);
}

const COOLDOWN_DEFAULT = {
  enabled: true,
  hours: 24,
  message: 'আপনার অর্ডারটি আমরা ইতিমধ্যে পেয়েছি! আমাদের টিম শীঘ্রই যোগাযোগ করবে।',
};
// returnNote*: when an order ships free, tell the buyer up front that refusing
// the parcel costs the return delivery charge ({charge} is filled in).
export const RETURN_NOTE_DEFAULT_TEXT = 'পণ্যটি যদি কোনো কারণে আপনি রিসিভ করতে না চান, তাহলে {charge} টাকা ডেলিভারি চার্জ দিয়ে ফেরত দিতে পারবেন।';
const FREE_DELIVERY_DEFAULT = { enabled: false, threshold: 0, allFree: false, returnNote: true, returnCharge: 150, returnText: '' };

function maskKey(k) {
  if (!k) return '';
  return String(k).length <= 4 ? '••••' : '••••' + String(k).slice(-4);
}

/** GET /api/admin/settings → general settings (SMS api key masked). */
export async function getGeneralSettings(req, res, next) {
  try {
    const accountId = acct(req);
    const pid = await targetFunnel(req);
    const s = await getSettings(['duplicateCooldown'], accountId);
    const [freeDelivery, storeInfo, sms] = await Promise.all([
      getFunnelSetting('freeDelivery', pid, accountId, null),
      getFunnelSetting('storeInfo', pid, accountId, null),
      getSmsConfig(accountId),
    ]);
    res.json({
      duplicateCooldown: s.duplicateCooldown || COOLDOWN_DEFAULT,
      freeDelivery: { ...FREE_DELIVERY_DEFAULT, ...(freeDelivery || {}) },
      returnNoteDefaultText: RETURN_NOTE_DEFAULT_TEXT,
      storeInfo: normalizeStoreInfo(storeInfo),
      sms: { ...sms, apiKey: maskKey(sms.apiKey), apiKeySet: !!sms.apiKey },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/admin/settings → update any subset of general settings. Admin-only.
 * SMS api key is preserved if left blank/masked.
 */
export async function updateGeneralSettings(req, res, next) {
  try {
    const b = req.body || {};
    const accountId = acct(req);
    const pid = await targetFunnel(req);

    if (b.duplicateCooldown) {
      await setSetting('duplicateCooldown', accountId, {
        enabled: !!b.duplicateCooldown.enabled,
        hours: Number(b.duplicateCooldown.hours) || 24,
        message: String(b.duplicateCooldown.message || '').trim(),
      });
    }
    if (b.freeDelivery) {
      await setFunnelSetting('freeDelivery', pid, accountId, {
        enabled: !!b.freeDelivery.enabled,
        threshold: Number(b.freeDelivery.threshold) || 0,
        allFree: !!b.freeDelivery.allFree,
        returnNote: b.freeDelivery.returnNote !== false,
        returnCharge: Math.max(0, Math.min(5000, Math.round(Number(b.freeDelivery.returnCharge ?? 150)) || 0)),
        // Plain text only (it is also embedded in the page's script data).
        returnText: String(b.freeDelivery.returnText || '').replace(/[<>]/g, '').trim().slice(0, 300),
      });
    }
    if (b.storeInfo) {
      await setFunnelSetting('storeInfo', pid, accountId, normalizeStoreInfo(b.storeInfo));
    }
    if (b.sms) {
      const cur = await getSmsConfig(accountId);
      const incomingKey = b.sms.apiKey;
      const apiKey = !incomingKey || String(incomingKey).startsWith('••••') ? cur.apiKey : String(incomingKey);
      await setSetting('sms', accountId, {
        ...SMS_DEFAULTS,
        ...cur,
        ...b.sms,
        apiKey,
        paramNames: { ...SMS_DEFAULTS.paramNames, ...(b.sms.paramNames || cur.paramNames) },
        templates: { ...SMS_DEFAULTS.templates, ...(cur.templates || {}), ...(b.sms.templates || {}) },
      });
    }

    // Return the fresh, masked view.
    return getGeneralSettings(req, res, next);
  } catch (err) {
    next(err);
  }
}

// ─── Courier config (admin-only, secrets masked) ────────────
function keepSecret(incoming, stored) {
  if (incoming === undefined || incoming === null) return stored;
  const s = String(incoming);
  return s === '' || s.startsWith('••••') ? stored : s;
}

/** GET /api/admin/courier → provider config with secrets masked. */
export async function getCourierSettings(req, res, next) {
  try {
    const c = await getCourierConfig(acct(req));
    res.json({
      courier: {
        provider: c.provider,
        steadfast: { enabled: c.steadfast.enabled, apiKey: maskKey(c.steadfast.apiKey), apiKeySet: !!c.steadfast.apiKey, secretKey: maskKey(c.steadfast.secretKey), secretKeySet: !!c.steadfast.secretKey, baseUrl: c.steadfast.baseUrl },
        pathao: { enabled: c.pathao.enabled, clientId: c.pathao.clientId, clientSecret: maskKey(c.pathao.clientSecret), clientSecretSet: !!c.pathao.clientSecret, username: c.pathao.username, password: maskKey(c.pathao.password), passwordSet: !!c.pathao.password, storeId: c.pathao.storeId, baseUrl: c.pathao.baseUrl },
        fraudCheck: { externalEnabled: c.fraudCheck.externalEnabled, autoCheck: c.fraudCheck.autoCheck !== false, apiUrl: c.fraudCheck.apiUrl, apiKey: maskKey(c.fraudCheck.apiKey), apiKeySet: !!c.fraudCheck.apiKey },
      },
    });
  } catch (err) {
    next(err);
  }
}

/** PUT /api/admin/courier → merge, preserving unentered secrets. Admin-only. */
export async function updateCourierSettings(req, res, next) {
  try {
    const accountId = acct(req);
    const cur = await getCourierConfig(accountId);
    const b = req.body || {};
    const next_ = {
      provider: b.provider ?? cur.provider,
      steadfast: {
        enabled: !!b.steadfast?.enabled,
        apiKey: keepSecret(b.steadfast?.apiKey, cur.steadfast.apiKey),
        secretKey: keepSecret(b.steadfast?.secretKey, cur.steadfast.secretKey),
        baseUrl: (b.steadfast?.baseUrl ?? cur.steadfast.baseUrl) || COURIER_DEFAULTS.steadfast.baseUrl,
      },
      pathao: {
        enabled: !!b.pathao?.enabled,
        clientId: (b.pathao?.clientId ?? cur.pathao.clientId) || '',
        clientSecret: keepSecret(b.pathao?.clientSecret, cur.pathao.clientSecret),
        username: (b.pathao?.username ?? cur.pathao.username) || '',
        password: keepSecret(b.pathao?.password, cur.pathao.password),
        storeId: (b.pathao?.storeId ?? cur.pathao.storeId) || '',
        baseUrl: (b.pathao?.baseUrl ?? cur.pathao.baseUrl) || COURIER_DEFAULTS.pathao.baseUrl,
      },
      fraudCheck: {
        externalEnabled: !!b.fraudCheck?.externalEnabled,
        autoCheck: b.fraudCheck?.autoCheck === undefined ? cur.fraudCheck.autoCheck !== false : !!b.fraudCheck.autoCheck,
        apiUrl: String((b.fraudCheck?.apiUrl ?? cur.fraudCheck.apiUrl) || '').trim() || COURIER_DEFAULTS.fraudCheck.apiUrl,
        apiKey: keepSecret(b.fraudCheck?.apiKey, cur.fraudCheck.apiKey),
      },
    };
    await saveCourierConfig(next_, accountId);
    return getCourierSettings(req, res, next);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/courier/ratio-balance → credits left on the SafeCommerce Courier API key. */
export async function getCourierRatioBalance(req, res, next) {
  try {
    const c = await getCourierConfig(acct(req));
    res.json(await courierRatioBalance(c.fraudCheck));
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/order-call → this funnel's call screen config + 30-day stats. */
export async function getOrderCallSettings(req, res, next) {
  try {
    const accountId = acct(req);
    const pid = await targetFunnel(req);
    const [orderCall, stats] = await Promise.all([
      getOrderCallConfig(pid, accountId),
      getOrderCallStats(pid, accountId),
    ]);
    res.json({ orderCall, stats, defaultTexts: DEFAULT_TEXTS });
  } catch (err) {
    next(err);
  }
}

/** PUT /api/admin/order-call → save this funnel's call screen config. */
export async function updateOrderCallSettings(req, res, next) {
  try {
    const cfg = normalizeOrderCall(req.body || {});
    if (cfg.enabled && !cfg.audioUrl) {
      return res.status(400).json({ error: 'Upload a voice file before turning this on.' });
    }
    await setFunnelSetting(ORDER_CALL_KEY, await targetFunnel(req), acct(req), cfg);
    return getOrderCallSettings(req, res, next);
  } catch (err) {
    next(err);
  }
}

export default { getOrderCallSettings, updateOrderCallSettings, getGeneralSettings, updateGeneralSettings, getCourierSettings, updateCourierSettings };
