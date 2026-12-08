import mongoose from 'mongoose';
import { startTestDb, stopTestDb } from './db';

describe('test database', () => {
  beforeAll(startTestDb);
  afterAll(stopTestDb);

  it('starts an in-memory MongoDB', async () => {
    const res = await mongoose.connection.db!.command({ ping: 1 });
    expect(res.ok).toBe(1);
  });
});
