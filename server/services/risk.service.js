import { Order } from '../models/index.js';
import { getSettings, setSetting } from './settings.service.js';
import { toLocal } from '../utils/phone.js';
import { extractCity, divisionOf } from './tracking/hash.util.js';

/**
 * Fake-order protection.
 *
 *  - assessRisk(): a 0–100 score + plain reasons, stored on every new order so
 *    the admin sees at a glance which orders to call/verify first. It never
 *    blocks by itself.
 *  - checkBlocked(): the merchant's own rules (blocked numbers/IPs, foreign
 *    internet, orders per IP, numbers with past cancellations). A blocked
 *    checkout gets a polite message and no order is created.
 */

export const FRAUD_GUARD_KEY = 'fraudGuard';
export const FRAUD_DEFAULTS = {
  maxPerIp: 0, // orders per IP in 24h (0 = no limit). Mobile data often shares IPs — keep generous.
  blockForeign: false, // block checkouts from internet outside Bangladesh (VPN etc.)
  autoBlockFailed: 0, // block a number after N cancelled/returned orders (0 = off)
  maxPerDevice: 0, // orders from one device in 24h (0 = no limit)
  blockedPhones: [],
  blockedIps: [],
  blockedDevices: [], // tokens: d:<deviceId> | b:<fpBrowser>@<net> | h:<fpDevice>@<net>
  message: '',
};
export const BLOCK_MESSAGE_DEFAULT = 'দুঃখিত, এই মুহূর্তে আপনার অর্ডারটি অনলাইনে নেওয়া যাচ্ছে না। অর্ডার করতে অনুগ্রহ করে আমাদের হেল্পলাইনে কল করুন।';

export class BlockedOrderError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = 'BlockedOrderError';
    this.reason = reason;
  }
}

const cleanIp = (ip) => String(ip || '').trim().replace(/^::ffff:/, '').slice(0, 60);
const uniq = (arr) => [...new Set(arr)];
const HEX = /^[a-f0-9]{8,40}$/;
const DEVICE_TOKEN = /^(d:[a-f0-9]{8,40}|[bh]:[a-f0-9]{8,40}@[0-9a-f:.]{1,60})$/;

/** Network part of an IP: IPv4 /24 (1.2.3), IPv6 /64 (first 4 groups). */
export function netOf(ip) {
  const v = cleanIp(ip).toLowerCase();
  if (!v) return '';
  if (v.includes('.') && !v.includes(':')) return v.split('.').slice(0, 3).join('.');
  if (!v.includes(':')) return '';
  const [head, tail = ''] = v.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = v.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

/** The device fields of an order's tracking, cleaned. */
export function deviceOf(t = {}) {
  const pick = (v) => (HEX.test(String(v || '')) ? String(v) : '');
  return { deviceId: pick(t.deviceId), fpBrowser: pick(t.fpBrowser), fpDevice: pick(t.fpDevice), net: t.net || netOf(t.ip) };
}

/**
 * Block-list tokens for one device. The stored device id is unique on its
 * own; the two fingerprints count only together with the network, because
 * many people own the same phone model + browser version.
 */
export function deviceTokens(d = {}) {
  return [
    d.deviceId && 'd:' + d.deviceId,
    d.fpBrowser && d.net && 'b:' + d.fpBrowser + '@' + d.net,
    d.fpDevice && d.net && 'h:' + d.fpDevice + '@' + d.net,
  ].filter(Boolean);
}

/** Mongo $or matching other orders from the same device. null if no fingerprint. */
function sameDeviceOr(d) {
  const or = [];
  if (d.deviceId) or.push({ 'tracking.deviceId': d.deviceId });
  if (d.fpBrowser && d.net) or.push({ 'tracking.fpBrowser': d.fpBrowser, 'tracking.net': d.net });
  if (d.fpDevice && d.net) or.push({ 'tracking.fpDevice': d.fpDevice, 'tracking.net': d.net });
  return or.length ? or : null;
}

/** How another order matched this device (strongest first). */
function matchHow(d, t = {}) {
  if (d.deviceId && t.deviceId === d.deviceId) return 'same device';
  if (d.fpBrowser && t.fpBrowser === d.fpBrowser) return 'same browser (incognito / cleared)';
  return 'same phone, other browser';
}

/**
 * Other orders from the same device (any number/name), newest first.
 * `days` limits how far back; `excludeId` skips the order itself.
 */
export async function findSameDevice({ accountId, tracking, excludeId, days = 60, at = new Date(), limit = 20 }) {
  const d = deviceOf(tracking);
  const or = sameDeviceOr(d);
  if (!or) return [];
  const q = { accountId: accountId || null, $or: or, createdAt: { $gte: new Date(at.getTime() - days * 864e5), $lte: new Date(at.getTime() + 1000) } };
  if (excludeId) q._id = { $ne: excludeId };
  const rows = await Order.find(q).sort({ createdAt: -1 }).limit(limit)
    .select('orderNumber status customer.name customer.phone createdAt tracking.deviceId tracking.fpBrowser tracking.fpDevice tracking.net').lean();
  return rows.map((o) => ({ _id: o._id, orderNumber: o.orderNumber, status: o.status, name: o.customer?.name || '', phone: o.customer?.phone || '', createdAt: o.createdAt, how: matchHow(d, o.tracking) }));
}

export function normalizeFraudGuard(v = {}) {
  const phones = (Array.isArray(v.blockedPhones) ? v.blockedPhones : String(v.blockedPhones || '').split(/[\s,;]+/))
    .map((p) => toLocal(p)).filter((p) => /^01[3-9]\d{8}$/.test(p));
  const ips = (Array.isArray(v.blockedIps) ? v.blockedIps : String(v.blockedIps || '').split(/[\s,;]+/))
    .map(cleanIp).filter((ip) => /^[0-9a-f:.]{3,60}$/i.test(ip));
  const int = (n, max) => Math.max(0, Math.min(max, Math.round(Number(n) || 0)));
  const devices = (Array.isArray(v.blockedDevices) ? v.blockedDevices : []).map((x) => String(x || '').trim().toLowerCase()).filter((x) => DEVICE_TOKEN.test(x));
  return {
    maxPerIp: int(v.maxPerIp, 100),
    maxPerDevice: int(v.maxPerDevice, 100),
    blockedDevices: uniq(devices).slice(0, 3000),
    blockForeign: !!v.blockForeign,
    autoBlockFailed: int(v.autoBlockFailed, 20),
    blockedPhones: uniq(phones).slice(0, 2000),
    blockedIps: uniq(ips).slice(0, 2000),
    message: String(v.message || '').replace(/[<>]/g, '').trim().slice(0, 300),
  };
}

export async function getFraudGuard(accountId) {
  const s = await getSettings([FRAUD_GUARD_KEY], accountId);
  return { ...FRAUD_DEFAULTS, ...normalizeFraudGuard({ ...FRAUD_DEFAULTS, ...(s[FRAUD_GUARD_KEY] || {}) }) };
}

export async function saveFraudGuard(accountId, value) {
  const v = normalizeFraudGuard(value);
  await setSetting(FRAUD_GUARD_KEY, accountId, v);
  return v;
}

/** Add/remove one phone, IP or device (its fingerprint tokens) on the block list. */
export async function setBlocked(accountId, { phone, ip, device, blocked = true }) {
  const g = await getFraudGuard(accountId);
  const p = phone ? toLocal(phone) : '';
  const i = ip ? cleanIp(ip) : '';
  const edit = (list, item) => (!item ? list : blocked ? uniq([...list, item]) : list.filter((x) => x !== item));
  const tokens = device ? deviceTokens(deviceOf(device)) : [];
  const devices = blocked ? uniq([...g.blockedDevices, ...tokens]) : g.blockedDevices.filter((x) => !tokens.includes(x));
  return saveFraudGuard(accountId, { ...g, blockedPhones: edit(g.blockedPhones, p), blockedIps: edit(g.blockedIps, i), blockedDevices: devices });
}

/** Is this device on the block list? */
export function isDeviceBlocked(guard, tracking) {
  const tokens = deviceTokens(deviceOf(tracking));
  return tokens.some((x) => guard.blockedDevices.includes(x));
}

async function phoneHistory(accountId, phone, excludeId) {
  if (!phone) return { delivered: 0, failed: 0, total: 0 };
  const q = { accountId: accountId || null, 'customer.phone': phone };
  if (excludeId) q._id = { $ne: excludeId };
  const rows = await Order.find(q).select('status').lean();
  return {
    total: rows.length,
    delivered: rows.filter((o) => o.status === 'delivered').length,
    failed: rows.filter((o) => o.status === 'cancelled' || o.status === 'returned').length,
  };
}

async function ipOrders24h(accountId, ip, excludeId, at = new Date()) {
  if (!ip) return 0;
  const q = { accountId: accountId || null, 'tracking.ip': ip, createdAt: { $gte: new Date(at.getTime() - 864e5), $lte: at } };
  if (excludeId) q._id = { $ne: excludeId };
  return Order.countDocuments(q);
}

/** Throws BlockedOrderError when one of the merchant's rules says no. */
export async function checkBlocked({ accountId, phone, ip, geo = {}, tracking = {} }) {
  const g = await getFraudGuard(accountId);
  const msg = g.message || BLOCK_MESSAGE_DEFAULT;
  const p = toLocal(phone);
  const i = cleanIp(ip);
  if (p && g.blockedPhones.includes(p)) throw new BlockedOrderError(msg, 'blocked-phone');
  if (i && g.blockedIps.includes(i)) throw new BlockedOrderError(msg, 'blocked-ip');
  if (g.blockForeign && geo.country && geo.country !== 'bd') throw new BlockedOrderError(msg, 'foreign');
  if (g.maxPerIp > 0 && i && (await ipOrders24h(accountId, i)) >= g.maxPerIp) throw new BlockedOrderError(msg, 'ip-limit');
  if (g.autoBlockFailed > 0 && p && (await phoneHistory(accountId, p)).failed >= g.autoBlockFailed) throw new BlockedOrderError(msg, 'failed-history');
  const dev = { ...tracking, ip };
  if (g.blockedDevices.length && isDeviceBlocked(g, dev)) throw new BlockedOrderError(msg, 'blocked-device');
  if (g.maxPerDevice > 0 && (await findSameDevice({ accountId, tracking: dev, days: 1 })).length >= g.maxPerDevice) throw new BlockedOrderError(msg, 'device-limit');
  // A device that placed orders now auto-blocked for cancellations is refused too.
  if (g.autoBlockFailed > 0) {
    const same = await findSameDevice({ accountId, tracking: dev, days: 90, limit: 50 });
    if (same.filter((o) => o.status === 'cancelled' || o.status === 'returned').length >= g.autoBlockFailed) throw new BlockedOrderError(msg, 'device-failed-history');
  }
}

const JUNK_NAME = /(test|fake|demo|asdf|qwer|xxx|abc|^na$|^no$|null|undefined|টেস্ট|ফেক)/i;

function phoneLooksMadeUp(p) {
  const tail = String(p || '').slice(3); // after 01X
  if (/(\d)\1{5,}/.test(tail)) return true; // 01711111111
  return ['12345678', '23456789', '87654321', '98765432'].some((s) => tail.includes(s));
}

const isComputer = (ua = '') => /Windows NT|Macintosh|X11|CrOS/.test(ua) && !/Android|iPhone|iPad|Mobile/.test(ua);

/** Where the customer is: district/division from the typed address (else the zone). */
export function areaOf(address = '', zoneName = '') {
  const district = extractCity(address, zoneName);
  return { district, division: divisionOf(district) || '' };
}

/**
 * Score one order (new or existing). Returns { score, level, reasons[] }.
 * `o` is order-shaped: customer, tracking, accountId, _id, createdAt.
 */
export async function assessRisk(o) {
  const reasons = [];
  let score = 0;
  const add = (pts, text) => { score += pts; reasons.push(text); };
  const t = o.tracking || {};
  const c = o.customer || {};
  const phone = c.phone || '';
  const ip = cleanIp(t.ip);

  const h = await phoneHistory(o.accountId, phone, o._id);
  if (h.failed) add(Math.min(50, 25 * h.failed), `${h.failed} earlier order${h.failed > 1 ? 's' : ''} from this number cancelled/returned`);
  if (h.delivered) add(-25 * Math.min(2, h.delivered), `${h.delivered} earlier order${h.delivered > 1 ? 's' : ''} delivered to this number`);

  const sameIp = await ipOrders24h(o.accountId, ip, o._id, o.createdAt ? new Date(o.createdAt) : new Date());
  if (sameIp >= 4) add(30, `${sameIp} other orders from the same internet (IP) in 24h`);
  else if (sameIp >= 2) add(15, `${sameIp} other orders from the same internet (IP) in 24h`);

  const same = await findSameDevice({ accountId: o.accountId, tracking: t, excludeId: o._id, days: 30, at: o.createdAt ? new Date(o.createdAt) : new Date() });
  const otherNumbers = new Set(same.filter((x) => x.phone && x.phone !== phone).map((x) => x.phone));
  if (otherNumbers.size >= 3) add(40, `Same device ordered with ${otherNumbers.size} other numbers in 30 days`);
  else if (otherNumbers.size >= 1) add(20, `Same device ordered with ${otherNumbers.size} other number${otherNumbers.size > 1 ? 's' : ''} in 30 days`);
  const devFailed = same.filter((x) => x.status === 'cancelled' || x.status === 'returned').length;
  if (devFailed) add(Math.min(40, 20 * devFailed), `${devFailed} order${devFailed > 1 ? 's' : ''} from this device cancelled/returned`);

  if (t.geoCountry && t.geoCountry !== 'bd') add(35, `Internet from outside Bangladesh (${t.geoCountry.toUpperCase()}) — VPN?`);

  const name = String(c.name || '').trim();
  if (name.length < 3 || /\d/.test(name) || JUNK_NAME.test(name)) add(25, 'Name looks fake');
  if (phoneLooksMadeUp(phone)) add(20, 'Phone number looks made-up');

  const addr = String(c.address || '').trim();
  if (addr.length < 10) add(20, 'Address too short');
  else if (!extractCity(addr)) add(10, 'No district written in the address');

  if (t.webdriver) add(40, 'Ordered by an automated browser (bot)');
  if (typeof t.fillMs === 'number' && t.fillMs > 0 && t.fillMs < 8000) add(20, `Form filled in ${Math.round(t.fillMs / 1000)}s (too fast for a person)`);
  if (isComputer(t.userAgent)) add(5, 'Ordered from a computer, not a phone');

  score = Math.max(0, Math.min(100, score));
  const level = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low';
  return { score, level, reasons };
}

const HAS_DISTRICT = { $gt: [{ $strLenCP: { $ifNull: ['$area.district', ''] } }, 0] };

/**
 * Orders per area for a match. Area = district from the typed address; when
 * the address names none, the visitor's IP location is used (counted in byIp).
 */
export async function aggregateAreas(match, limit = 50) {
  const rows = await Order.aggregate([
    { $match: match },
    {
      $project: {
        status: 1,
        risky: { $eq: ['$risk.level', 'high'] },
        district: { $cond: [HAS_DISTRICT, '$area.district', { $ifNull: ['$tracking.geoCity', ''] }] },
        division: { $cond: [HAS_DISTRICT, '$area.division', { $ifNull: ['$tracking.geoRegion', ''] }] },
        byIp: { $not: [HAS_DISTRICT] },
      },
    },
    {
      $group: {
        _id: { district: '$district', division: '$division' },
        orders: { $sum: 1 },
        delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
        failed: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'returned']] }, 1, 0] } },
        risky: { $sum: { $cond: ['$risky', 1, 0] } },
        byIp: { $sum: { $cond: ['$byIp', 1, 0] } },
      },
    },
    { $sort: { orders: -1 } },
    { $limit: limit },
  ]);
  return rows.map((r) => ({ district: r._id.district || '', division: r._id.division || '', orders: r.orders, delivered: r.delivered, failed: r.failed, risky: r.risky, byIp: r.byIp }));
}

export default { findSameDevice, netOf, aggregateAreas, assessRisk, checkBlocked, getFraudGuard, saveFraudGuard, setBlocked, areaOf };
