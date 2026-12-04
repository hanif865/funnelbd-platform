import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { Order } from '../models/index.js';
import { assessRisk, areaOf } from '../services/risk.service.js';

/**
 * Give existing orders an area (district/division from the address) and a
 * fake-order risk score, like new orders get at checkout.
 *
 *   node server/scripts/backfill-risk.js          # dry run (prints a summary)
 *   node server/scripts/backfill-risk.js --apply  # write
 *
 * Only touches orders not scored yet (risk.level ''). Status is never changed.
 */
const apply = process.argv.includes('--apply');
await connectDB();
const orders = await Order.find({ $or: [{ 'risk.level': { $in: ['', null] } }, { risk: { $exists: false } }] })
  .select('accountId customer tracking deliveryZoneName createdAt orderNumber')
  .sort({ createdAt: 1 })
  .lean();
const tally = { low: 0, medium: 0, high: 0 };
for (const o of orders) {
  const area = areaOf(o.customer?.address, o.deliveryZoneName);
  const risk = await assessRisk(o);
  tally[risk.level]++;
  if (apply) await Order.updateOne({ _id: o._id }, { $set: { area, risk } });
}
console.log(`${apply ? 'Updated' : 'Would update'} ${orders.length} orders →`, tally);
await mongoose.disconnect();
