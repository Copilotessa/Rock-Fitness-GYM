import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeUser, loginToken } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

async function tokens() {
  await makeUser({ username: 'owner', role: 'owner' });
  await makeUser({ username: 'staffy', displayName: 'Staffy', role: 'staff' });
  return {
    owner: await loginToken(app, { username: 'owner', password: 'pass1234' }),
    staff: await loginToken(app, { username: 'staffy', password: 'pass1234' }),
  };
}

describe('/api/users (owner only)', () => {
  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(401);
  });

  it('returns 403 FORBIDDEN for staff', async () => {
    const { staff } = await tokens();
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${staff}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('lets the owner list users without password data', async () => {
    const { owner } = await tokens();
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${owner}`);
    expect(res.status).toBe(200);
    expect(res.body.users).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(res.body.users[0]).toHaveProperty('status');
  });

  it('lets the owner create a staff user who can then log in', async () => {
    const { owner } = await tokens();
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'newbie', displayName: 'New Bie', password: 'longenough1' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ username: 'newbie', role: 'staff' });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'newbie', password: 'longenough1' });
    expect(loginRes.status).toBe(200);
  });

  it('rejects a duplicate username with 409', async () => {
    const { owner } = await tokens();
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'staffy', displayName: 'Dup', password: 'longenough1' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('rejects a short password with 400', async () => {
    const { owner } = await tokens();
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'shorty', displayName: 'Shorty', password: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('writes an audit_log row when a user is created', async () => {
    const { owner } = await tokens();
    await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'audited', displayName: 'Audited', password: 'longenough1' });
    const rows = await db('audit_log');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'user', action: 'create' });
  });
});
