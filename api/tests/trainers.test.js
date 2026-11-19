import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, tokenFor, makePackage, makeTrainer } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('trainers API', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/trainers')).status).toBe(401);
  });

  it('owner creates a trainer with defaults and it is audited', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/trainers').set(auth(t)).send({ name: 'Coach Sara', phone: '0300' });
    expect(res.status).toBe(201);
    expect(res.body.trainer).toMatchObject({
      name: 'Coach Sara', isPersonalTrainer: false, isGymTrainer: true, status: 'active',
    });
    expect(await db('audit_log').where({ entity: 'trainer', action: 'create' })).toHaveLength(1);
  });

  it('staff can list but not create', async () => {
    const t = await tokenFor(app, 'staff');
    await makeTrainer();
    expect((await request(app).get('/api/trainers').set(auth(t))).status).toBe(200);
    expect((await request(app).post('/api/trainers').set(auth(t)).send({ name: 'X' })).status).toBe(403);
  });

  it('rejects an empty name', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/trainers').set(auth(t)).send({ name: '  ' });
    expect(res.status).toBe(400);
  });

  it('lists trainers with member counts and updates them', async () => {
    const t = await tokenFor(app, 'owner');
    const trainerId = await makeTrainer({ name: 'Coach Ali' });
    const pkg = await makePackage();
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: pkg, trainer_id: trainerId, start_date: '2026-11-20' });

    const list = await request(app).get('/api/trainers').set(auth(t));
    expect(list.body.trainers[0]).toMatchObject({ name: 'Coach Ali', memberCount: 1 });

    const up = await request(app).patch(`/api/trainers/${trainerId}`).set(auth(t)).send({ status: 'inactive' });
    expect(up.body.trainer.status).toBe('inactive');
  });

  it('deletes an unused trainer but refuses one with members', async () => {
    const t = await tokenFor(app, 'owner');
    const unused = await makeTrainer({ name: 'Unused' });
    expect((await request(app).delete(`/api/trainers/${unused}`).set(auth(t))).status).toBe(204);

    const used = await makeTrainer({ name: 'Used' });
    const pkg = await makePackage();
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: pkg, trainer_id: used, start_date: '2026-11-20' });
    const res = await request(app).delete(`/api/trainers/${used}`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_HISTORY');
  });
});
