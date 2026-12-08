import mongoose from 'mongoose';
import { config } from './config';

/**
 * Shared Mongoose connection. Cached on globalThis so Next.js hot reloads
 * and serverless instances reuse one connection pool.
 */
const globalForDb = globalThis as unknown as { mongoosePromise?: Promise<typeof mongoose> };

export async function connectDb(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (!globalForDb.mongoosePromise) {
    const { MONGODB_URI, MONGODB_DB } = config();
    mongoose.set('strictQuery', true);
    globalForDb.mongoosePromise = mongoose
      .connect(MONGODB_URI, { dbName: MONGODB_DB, serverSelectionTimeoutMS: 15_000, maxPoolSize: 10 })
      .catch((err) => {
        globalForDb.mongoosePromise = undefined;
        throw err;
      });
  }
  return globalForDb.mongoosePromise;
}
