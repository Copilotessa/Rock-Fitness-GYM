import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, makeUser, loginToken, tokenFor } from './helpers.js';
import { db } from '../src/db/connection.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function setup() {
  const owner = await makeUser({ username: 'boss', role: 'owner' });
  const staff = await makeUser({ username: 'desk', displayName: 'Desk', role: 'staff' });
  const token = await loginToken(app, owner);
  return { owner, staff, token };
}

describe('user management', () => {
  it('staff cannot manage users', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app).patch('/api/users/1').set(auth(t)).send({ status: 'disabled' });
    expect(res.status).toBe(403);
  });

  it('renames a user and changes their role', async () => {
    const { staff, token } = await setup();
    const res = await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({ displayName: 'Front Desk', role: 'owner' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ displayName: 'Front Desk', role: 'owner', status: 'active' });
    expect(JSON.stringify(res.body)).not.toMatch(/password|\$2[aby]\$/);
  });

  it('disabling a user locks them out immediately', async () => {
    const { staff, token } = await setup();
    const staffToken = await loginToken(app, staff);
    await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({ status: 'disabled' }).expect(200);
    expect((await request(app).get('/api/auth/me').set(auth(staffToken))).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ username: 'desk', password: 'pass1234' })).status).toBe(401);
  });

  it('refuses to disable or demote yourself', async () => {
    const { owner, token } = await setup();
    const a = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ status: 'disabled' });
    const b = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ role: 'staff' });
    expect(a.status).toBe(409);
    expect(a.body.error.code).toBe('SELF_CHANGE');
    expect(b.status).toBe(409);
    expect(b.body.error.code).toBe('SELF_CHANGE');
  });

  it('refuses to remove the last active owner even when another owner is disabled', async () => {
    const { owner, token } = await setup();
    const second = await makeUser({ username: 'second', role: 'owner' });
    await db('users').where({ id: second.id }).update({ status: 'disabled' });
    const res = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ role: 'staff' });
    expect(res.status).toBe(409);
    expect((await db('users').where({ id: owner.id }).first()).role).toBe('owner');
  });

  it('refuses self change even when another owner exists', async () => {
    const { owner, token } = await setup();
    await makeUser({ username: 'second', role: 'owner' });
    const res = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ role: 'staff' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SELF_CHANGE');
  });

  it('lets an owner rename themselves', async () => {
    const { owner, token } = await setup();
    const res = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ displayName: 'The Boss' });
    expect(res.status).toBe(200);
    expect(res.body.user.displayName).toBe('The Boss');
  });

  it('resets a password and the new one works', async () => {
    const { staff, token } = await setup();
    await request(app).post(`/api/users/${staff.id}/reset-password`).set(auth(token)).send({ password: 'brandnew99' }).expect(204);
    expect((await request(app).post('/api/auth/login').send({ username: 'desk', password: 'pass1234' })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ username: 'desk', password: 'brandnew99' })).status).toBe(200);
  });

  it('rejects a short password, an empty patch and an unknown user', async () => {
    const { staff, token } = await setup();
    expect((await request(app).post(`/api/users/${staff.id}/reset-password`).set(auth(token)).send({ password: 'short' })).status).toBe(400);
    expect((await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({})).status).toBe(400);
    expect((await request(app).patch('/api/users/99999').set(auth(token)).send({ displayName: 'X' })).status).toBe(404);
    expect((await request(app).post('/api/users/99999/reset-password').set(auth(token)).send({ password: 'longenough1' })).status).toBe(404);
  });

  it('audits changes without the password hash', async () => {
    const { staff, token } = await setup();
    await request(app).post(`/api/users/${staff.id}/reset-password`).set(auth(token)).send({ password: 'brandnew99' });
    await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({ displayName: 'Renamed' });
    const rows = await db('audit_log').where({ entity: 'user' });
    expect(rows.find((r) => r.action === 'reset-password')).toBeTruthy();
    expect(rows.find((r) => r.action === 'update')).toBeTruthy();
    expect(JSON.stringify(rows)).not.toMatch(/\$2[aby]\$/);
  });
});
