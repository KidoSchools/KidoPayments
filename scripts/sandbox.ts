/**
 * Local sandbox: a throwaway in-memory MongoDB with a demo team, for trying every role
 * on your own machine without Google sign-in. It never touches the real database.
 *
 *   npm run sandbox            (terminal 1: keep it running)
 *   npm run dev:sandbox        (terminal 2: the app, pointed at the sandbox)
 *
 * Then open http://localhost:3100, and in the browser console paste one of the
 * `document.cookie = ...` lines this prints to act as that person, and reload.
 * The tokens only match users in this throwaway database, so they do nothing against the real one.
 * Stopping this script deletes everything in the sandbox.
 */
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { signSession } from '../src/lib/session';
import { CostCategory, CostCentre } from '../src/models/Masters';
import { User } from '../src/models/User';
import { Vendor } from '../src/models/Vendor';

const PORT = 27099;

async function main() {
  const server = await MongoMemoryServer.create({ instance: { port: PORT, launchTimeout: 90_000 } });
  await mongoose.connect(server.getUri(), { dbName: 'kido-sandbox' });

  const [hq, krc] = await CostCentre.create([
    { code: 'K-26', name: 'Kido Corporate', type: 'head_office', company: 'kido' },
    { code: 'K-25', name: 'WTC Brigade', type: 'centre', company: 'kido' },
    { code: 'A-27', name: 'Amelio Corporate', type: 'head_office', company: 'amelio' },
    { code: 'A-19', name: 'Siruseri', type: 'centre', company: 'amelio' },
  ]);
  const [repairs] = await CostCategory.create([
    { code: 'RM', name: 'Repairs and maintenance', zohoAccount: 'Repairs and Maintenance', type: 'operating' },
    { code: 'ST', name: 'Stationery', zohoAccount: 'Printing and Stationery', type: 'operating' },
    { code: 'FF', name: 'Furniture and fixtures', zohoAccount: 'Furniture and Equipment', type: 'capital' },
  ]);
  const admin = await User.create({ email: 'sandbox.admin@kidoschools.in', name: 'Sandbox Admin', status: 'active', roles: ['admin', 'finance'], baseCostCentreId: hq._id });
  const l1 = await User.create({ email: 'sandbox.l1@kidoschools.in', name: 'Leela Approver', status: 'active', roles: ['approver_l1'] });
  const l2 = await User.create({ email: 'sandbox.l2@kidoschools.in', name: 'Ravi Approver', status: 'active', roles: ['approver_l2'] });
  const finance = await User.create({ email: 'sandbox.finance@kidoschools.in', name: 'Fatima Finance', status: 'active', roles: ['finance'] });
  const requester = await User.create({
    email: 'sandbox.requester@kidoschools.in',
    name: 'Priya Requester',
    status: 'active',
    roles: ['requester'],
    baseCostCentreId: krc._id,
    l1ApproverId: l1._id,
    l2ApproverId: l2._id,
  });
  await User.create({ email: 'sandbox.new@kidoschools.in', name: 'New Joiner', status: 'pending', roles: [] });
  await Vendor.create({
    legalName: 'Sharma Electricals Pvt Ltd',
    gstin: '29ABCDE1234F1Z5',
    pan: 'ABCDE1234F',
    entityType: 'company',
    accountsEmail: 'accounts@example.com',
    bank: { holder: 'Sharma Electricals Pvt Ltd', account: '000111222333', ifsc: 'HDFC0000001' },
    tdsRates: [{ categoryId: null, section: '194C', rate: 2 }],
    usualCategoryId: repairs._id,
    status: 'verified',
    createdBy: admin._id,
  });

  console.info(`\nSandbox MongoDB ready: ${server.getUri()}kido-sandbox`);
  console.info('Open http://localhost:3100, paste one line into the browser console, then reload:');
  for (const u of [admin, l1, l2, finance, requester]) {
    const token = await signSession({ sub: String(u._id), email: u.email, name: u.name }, 12);
    console.info(`\n  ${u.name} (${u.roles.join(', ')}):\n  document.cookie = "kp_session=${token}; path=/"`);
  }
  console.info('\nPress Ctrl+C to stop and delete the sandbox.');

  const stop = async () => {
    await mongoose.disconnect();
    await server.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
