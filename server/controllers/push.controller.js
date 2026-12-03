import mongoose from 'mongoose';
import { getPublicKey, saveSubscription, removeSubscription, listDevices, sendToAccount } from '../services/push.service.js';

function acct(req) {
  const id = req.accountId;
  return id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

/** GET /api/admin/push → VAPID public key + this account's devices. */
export async function getPush(req, res, next) {
  try {
    const devices = await listDevices(acct(req));
    res.json({
      publicKey: await getPublicKey(),
      devices: devices.map((d) => ({ id: d._id, device: d.device, createdAt: d.createdAt, lastOkAt: d.lastOkAt, mine: String(d.adminId) === String(req.admin?._id), endpointTail: d.endpoint.slice(-16) })),
    });
  } catch (err) { next(err); }
}

/** POST /api/admin/push/subscribe { subscription } */
export async function subscribePush(req, res, next) {
  try {
    await saveSubscription({ accountId: acct(req), adminId: req.admin?._id, subscription: req.body?.subscription, userAgent: req.headers['user-agent'] });
    res.json({ ok: true });
  } catch (err) {
    if (/Invalid push/.test(err.message)) return res.status(400).json({ error: err.message });
    next(err);
  }
}

/** POST /api/admin/push/unsubscribe { endpoint } */
export async function unsubscribePush(req, res, next) {
  try {
    await removeSubscription({ accountId: acct(req), endpoint: req.body?.endpoint });
    res.json({ ok: true });
  } catch (err) { next(err); }
}

/** POST /api/admin/push/test → a sample alert to every device of the account. */
export async function testPush(req, res, next) {
  try {
    const r = await sendToAccount(acct(req), { title: '🔔 Test notification', body: 'New-order alerts are working on this device.', url: '/admin/orders', tag: 'test' });
    res.json({ ok: true, ...r });
  } catch (err) { next(err); }
}
