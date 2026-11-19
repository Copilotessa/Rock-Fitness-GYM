import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeUser } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

describe('POST /api/auth/login', () => {
  it('returns a token and the public user on valid credentials', async () => {
    await makeUser();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'pass1234' });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({
      id: expect.any(Number),
      username: 'owner',
      displayName: 'Owner',
      role: 'owner',
    });
    expect(JSON.stringify(res.body)).not.toContain('password');
  });

  it('rejects a wrong password with INVALID_CREDENTIALS', async () => {
    await makeUser();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'wrong-pass' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects an unknown user with the same error', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'ghost', password: 'pass1234' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects a disabled user', async () => {
    await makeUser({ username: 'gone' });
    await db('users').where({ username: 'gone' }).update({ status: 'disabled' });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'gone', password: 'pass1234' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns 400 VALIDATION_ERROR when fields are missing', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'owner' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('records last_login_at', async () => {
    await makeUser();
    await request(app).post('/api/auth/login').send({ username: 'owner', password: 'pass1234' });
    const row = await db('users').where({ username: 'owner' }).first();
    expect(row.last_login_at).not.toBeNull();
  });
});
