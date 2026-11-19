import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeUser, loginToken } from './helpers.js';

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

describe('GET /api/auth/me', () => {
  it('returns 401 UNAUTHENTICATED without a token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 for a garbage token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer nonsense');
    expect(res.status).toBe(401);
  });

  it('returns the current user with a valid token', async () => {
    await makeUser();
    const token = await loginToken(app, { username: 'owner', password: 'pass1234' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('owner');
    expect(res.body.user.role).toBe('owner');
  });

  it('rejects a token whose user was disabled afterwards', async () => {
    await makeUser();
    const token = await loginToken(app, { username: 'owner', password: 'pass1234' });
    await db('users').where({ username: 'owner' }).update({ status: 'disabled' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});

describe('login hardening', () => {
  it('locks a username after 5 failed attempts, even for the right password', async () => {
    await makeUser();
    for (let i = 0; i < 5; i += 1) {
      const bad = await request(app)
        .post('/api/auth/login')
        .send({ username: 'owner', password: 'wrong-pass' });
      expect(bad.status).toBe(401);
    }
    const locked = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'pass1234' });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('a successful login clears the failure count', async () => {
    await makeUser();
    for (let i = 0; i < 3; i += 1) {
      await request(app).post('/api/auth/login').send({ username: 'owner', password: 'wrong-pass' });
    }
    const ok = await request(app).post('/api/auth/login').send({ username: 'owner', password: 'pass1234' });
    expect(ok.status).toBe(200);
    for (let i = 0; i < 4; i += 1) {
      await request(app).post('/api/auth/login').send({ username: 'owner', password: 'wrong-pass' });
    }
    const still = await request(app).post('/api/auth/login').send({ username: 'owner', password: 'pass1234' });
    expect(still.status).toBe(200);
  });

  it('rejects a password longer than 128 characters with 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'x'.repeat(129) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('counts parallel attempts, so a burst cannot exceed the limit', async () => {
    await makeUser();
    const results = await Promise.all(
      Array.from({ length: 15 }, () =>
        request(app).post('/api/auth/login').send({ username: 'owner', password: 'wrong-pass' }),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((x) => x === 401)).toHaveLength(5);
    expect(statuses.filter((x) => x === 429)).toHaveLength(10);
  });

  it('shares one bucket across case variants of the same username', async () => {
    await makeUser();
    for (const name of ['Owner', 'OWNER', 'oWner', 'owneR', 'OwNeR']) {
      await request(app).post('/api/auth/login').send({ username: name, password: 'wrong-pass' });
    }
    const res = await request(app).post('/api/auth/login').send({ username: 'owner', password: 'pass1234' });
    expect(res.status).toBe(429);
  });

  it('rejects a username longer than 64 characters with 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'u'.repeat(65), password: 'pass1234' });
    expect(res.status).toBe(400);
  });

  it('treats unknown usernames like real ones (no shared bucket oracle)', async () => {
    await makeUser();
    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/api/auth/login').send({ username: 'ghost-one', password: 'wrong-pass' });
    }
    const sameGhost = await request(app).post('/api/auth/login').send({ username: 'ghost-one', password: 'x' });
    const otherGhost = await request(app).post('/api/auth/login').send({ username: 'ghost-two', password: 'x' });
    expect(sameGhost.status).toBe(429);
    expect(otherGhost.status).toBe(401);
  });
});
