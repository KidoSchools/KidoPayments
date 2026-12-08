import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let server: MongoMemoryServer | null = null;

/** Starts an in-memory MongoDB and connects Mongoose to it. Call in beforeAll. */
export async function startTestDb(): Promise<void> {
  // Windows security scanning can make the first start slow.
  server = await MongoMemoryServer.create({ instance: { launchTimeout: 90_000 } });
  process.env.MONGODB_URI = server.getUri();
  process.env.MONGODB_DB = 'kido-test';
  await mongoose.connect(server.getUri(), { dbName: 'kido-test' });
}

/** Clears every collection between tests. */
export async function resetTestDb(): Promise<void> {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

export async function stopTestDb(): Promise<void> {
  await mongoose.disconnect();
  await server?.stop();
  server = null;
}
