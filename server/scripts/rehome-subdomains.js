import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { config } from '../config/index.js';
import { Account, Domain } from '../models/index.js';

/**
 * After changing APP_DOMAIN: move every account's free subdomain from the old
 * root to <slug>.<APP_DOMAIN>. Custom domains are untouched.
 *
 *   node server/scripts/rehome-subdomains.js           # dry run (shows changes)
 *   node server/scripts/rehome-subdomains.js --apply   # write
 *
 * Idempotent: subdomains already on APP_DOMAIN are skipped. The old TLS state
 * is cleared so the new host gets its own certificate.
 */
const apply = process.argv.includes('--apply');

await connectDB();
const subs = await Domain.find({ type: 'subdomain' }).lean();
const accounts = new Map((await Account.find({ _id: { $in: subs.map((d) => d.accountId) } }).select('slug').lean()).map((a) => [String(a._id), a]));

let changed = 0;
for (const d of subs) {
  const slug = accounts.get(String(d.accountId))?.slug || d.host.split('.')[0];
  const host = `${slug}.${config.appDomain}`;
  if (d.host === host) continue;
  if (await Domain.findOne({ host, _id: { $ne: d._id } }).select('_id').lean()) {
    console.log(`  ! skip ${d.host} → ${host} (already taken)`);
    continue;
  }
  console.log(`  ${d.host} → ${host}`);
  changed++;
  if (apply) await Domain.updateOne({ _id: d._id }, { $set: { host }, $unset: { tls: 1 } });
}

console.log(`\n${changed} subdomain(s) ${apply ? 'moved' : 'would move'} to *.${config.appDomain}${apply ? '' : ' — re-run with --apply to write'}.`);
await mongoose.disconnect();
