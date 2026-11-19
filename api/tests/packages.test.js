import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, tokenFor, makePackage } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const body = { name: 'Gold', gender: 'any', period: 'quarterly', price: 5500 };

describe('packages API', () => {
  it('requires login', async () => {
    const res = await request(app).get('/api/packages');
    expect(res.status).toBe(401);
  });

  it('owner creates a package and it is audited', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/packages').set(auth(t)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.package).toMatchObject({ name: 'Gold', period: 'quarterly', price: 5500, active: true });
    const audit = await db('audit_log').where({ entity: 'package', action: 'create' });
    expect(audit).toHaveLength(1);
  });

  it('staff can list but not create, edit or delete', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makePackage();
    expect((await request(app).get('/api/packages').set(auth(t))).status).toBe(200);
    expect((await request(app).post('/api/packages').set(auth(t)).send(body)).status).toBe(403);
    expect((await request(app).patch(`/api/packages/${id}`).set(auth(t)).send({ price: 1 })).status).toBe(403);
    expect((await request(app).delete(`/api/packages/${id}`).set(auth(t))).status).toBe(403);
  });

  it('rejects invalid input', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/packages').set(auth(t)).send({ ...body, price: -5 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lists packages with a member count', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await makePackage({ name: 'Basic' });
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: id, start_date: '2026-11-20' });
    const res = await request(app).get('/api/packages').set(auth(t));
    expect(res.body.packages[0]).toMatchObject({ name: 'Basic', memberCount: 1 });
  });

  it('updates a package', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await makePackage();
    const res = await request(app).patch(`/api/packages/${id}`).set(auth(t)).send({ price: 2500, active: false });
    expect(res.status).toBe(200);
    expect(res.body.package).toMatchObject({ price: 2500, active: false });
  });

  it('deletes an unused package but refuses one with members', async () => {
    const t = await tokenFor(app, 'owner');
    const unused = await makePackage({ name: 'Unused' });
    expect((await request(app).delete(`/api/packages/${unused}`).set(auth(t))).status).toBe(204);

    const used = await makePackage({ name: 'Used' });
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: used, start_date: '2026-11-20' });
    const res = await request(app).delete(`/api/packages/${used}`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_HISTORY');
  });

  it('returns 404 for a missing package and 400 for a bad id', async () => {
    const t = await tokenFor(app, 'owner');
    expect((await request(app).get('/api/packages/9999').set(auth(t))).status).toBe(404);
    expect((await request(app).get('/api/packages/abc').set(auth(t))).status).toBe(400);
  });
});
