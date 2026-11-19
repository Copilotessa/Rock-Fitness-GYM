import request from 'supertest';
import { db } from '../src/db/connection.js';
import { createUser } from '../src/modules/auth/auth.service.js';
import { resetLoginLimiter } from '../src/modules/auth/loginLimiter.js';

export async function resetDb() {
  resetLoginLimiter();
  await db('notes').del();
  await db('freezes').del();
  await db('memberships').del();
  await db('members').del();
  await db('packages').del();
  await db('trainers').del();
  await db('settings').del();
  await db('audit_log').del();
  await db('users').del();
}

export async function makeUser(overrides = {}) {
  const user = {
    username: 'owner',
    displayName: 'Owner',
    password: 'pass1234',
    role: 'owner',
    ...overrides,
  };
  const id = await createUser(user);
  return { id, ...user };
}

export async function loginToken(app, { username, password }) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  return res.body.token;
}
