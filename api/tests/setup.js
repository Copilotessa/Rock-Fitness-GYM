import { beforeAll, afterAll } from 'vitest';
import { db } from '../src/db/connection.js';

beforeAll(async () => {
  await db.migrate.latest();
});

afterAll(async () => {
  await db.destroy();
});
