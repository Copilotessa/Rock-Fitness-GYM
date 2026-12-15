import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { todayStr } from '../src/modules/members/lifecycle.js';
import { resetDb, tokenFor, makePackage, makeTrainer, makeMember } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const newMember = (packageId, extra = {}) => ({
  name: 'Bilal Khan',
  gender: 'male',
  phone: '03001234567',
  packageId,
  ...extra,
});

describe('members API: create and read', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/members')).status).toBe(401);
  });

  it('staff registers a member: code, trial status, membership and audit', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage({ price: 2500 });
    const res = await request(app).post('/api/members').set(auth(t)).send(newMember(pkg, { admissionFee: 1000 }));
    expect(res.status).toBe(201);
    const m = res.body.member;
    expect(m.memberCode).toBe(`RF-${String(m.id).padStart(4, '0')}`);
    expect(m.status).toBe('trial');
    expect(m.joinDate).toBe(todayStr());
    expect(m.membership).toMatchObject({ packageId: pkg, monthlyFee: 2500, admissionFee: 1000, expiryDate: null });
    expect(await db('audit_log').where({ entity: 'member', action: 'create' })).toHaveLength(1);
  });

  it('rejects a missing package, an inactive package and a gender mismatch', async () => {
    const t = await tokenFor(app, 'staff');
    const missing = await request(app).post('/api/members').set(auth(t)).send(newMember(9999));
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('INVALID_PACKAGE');

    const inactive = await makePackage({ active: false });
    expect((await request(app).post('/api/members').set(auth(t)).send(newMember(inactive))).body.error.code).toBe('INVALID_PACKAGE');

    const ladies = await makePackage({ gender: 'female' });
    const mismatch = await request(app).post('/api/members').set(auth(t)).send(newMember(ladies));
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe('PACKAGE_GENDER');
  });

  it('rejects bad input', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage();
    const res = await request(app).post('/api/members').set(auth(t)).send(newMember(pkg, { phone: '1' }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('gets one member and 404s on a missing one', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember();
    const res = await request(app).get(`/api/members/${id}`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.member.name).toBe('Test Member');
    expect((await request(app).get('/api/members/9999').set(auth(t))).status).toBe(404);
  });

  it('edits profile fields and the trainer, and audits it', async () => {
    const t = await tokenFor(app, 'staff');
    const trainer = await makeTrainer();
    const id = await makeMember();
    const res = await request(app)
      .patch(`/api/members/${id}`)
      .set(auth(t))
      .send({ phone: '03111111111', address: '', trainerId: trainer });
    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ phone: '03111111111', address: null });
    expect(res.body.member.membership.trainerId).toBe(trainer);
    expect(await db('audit_log').where({ entity: 'member', action: 'update' })).toHaveLength(1);
  });
});

describe('members API: list, search, filter, stats', () => {
  it('lists and searches by name, phone and code', async () => {
    const t = await tokenFor(app, 'staff');
    const a = await makeMember({ member: { name: 'Ahmed Raza', phone: '0300111' } });
    await makeMember({ member: { name: 'Sana Malik', gender: 'female', phone: '0321999' } });

    const all = await request(app).get('/api/members').set(auth(t));
    expect(all.body.members).toHaveLength(2);

    const byName = await request(app).get('/api/members?q=ahmed').set(auth(t));
    expect(byName.body.members.map((m) => m.name)).toEqual(['Ahmed Raza']);

    const byPhone = await request(app).get('/api/members?q=0321').set(auth(t));
    expect(byPhone.body.members.map((m) => m.name)).toEqual(['Sana Malik']);

    const byCode = await request(app).get(`/api/members?q=RF-${String(a).padStart(4, '0')}`).set(auth(t));
    expect(byCode.body.members).toHaveLength(1);
  });

  it('filters by status, gender, package and trainer', async () => {
    const t = await tokenFor(app, 'staff');
    const p1 = await makePackage({ name: 'P1' });
    const p2 = await makePackage({ name: 'P2' });
    const tr = await makeTrainer();
    await makeMember({ packageId: p1, trainerId: tr, member: { status: 'active' } });
    await makeMember({ packageId: p2, member: { gender: 'female', status: 'expired' } });
    await makeMember({ packageId: p2, member: { blocked: true } });

    const get = async (qs) => (await request(app).get(`/api/members?${qs}`).set(auth(t))).body.members;
    expect(await get('status=active')).toHaveLength(1);
    expect(await get('status=expired')).toHaveLength(1);
    expect(await get('status=blocked')).toHaveLength(1);
    expect(await get('gender=female')).toHaveLength(1);
    expect(await get(`packageId=${p2}`)).toHaveLength(2);
    expect(await get(`trainerId=${tr}`)).toHaveLength(1);
  });

  it('reports blocked members as status blocked', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'active', blocked: true } });
    const res = await request(app).get(`/api/members/${id}`).set(auth(t));
    expect(res.body.member.status).toBe('blocked');
    expect(res.body.member.blocked).toBe(true);
  });

  it('returns stats', async () => {
    const t = await tokenFor(app, 'staff');
    await makeMember({ member: { status: 'active', join_date: todayStr() } });
    await makeMember({ member: { status: 'expired', join_date: '2020-01-01' } });
    await makeMember({ member: { status: 'frozen', join_date: '2020-01-01' } });
    await makeMember({ member: { status: 'active', blocked: true, join_date: '2020-01-01' } });
    const res = await request(app).get('/api/members/stats').set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.stats).toEqual({
      total: 4, trial: 0, active: 2, grace: 0, expired: 1, frozen: 1, inactive: 0, blocked: 1, newThisMonth: 1,
    });
  });
});

describe('POST /api/members/:id/enroll-fingerprint', () => {
  async function markBridgeFresh() {
    await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date().toISOString()) })
      .onConflict('name').merge();
  }

  it('rejects when the bridge is offline', async () => {
    const memberId = await makeMember();
    const token = await tokenFor(app, 'owner');
    const res = await request(app).post(`/api/members/${memberId}/enroll-fingerprint`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BRIDGE_OFFLINE');
  });

  it('queues a pending command and returns 202 when the bridge is online', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const token = await tokenFor(app, 'owner');
    const res = await request(app).post(`/api/members/${memberId}/enroll-fingerprint`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(202);
    expect(res.body.commandId).toBeTypeOf('number');
    expect(res.body.deviceUserId).toBe('1');
    const row = await db('device_commands').where({ id: res.body.commandId }).first();
    expect(row.status).toBe('pending');
  });
});

describe('members API: trainer edits and bad input', () => {
  it('lets a member with a deactivated trainer be edited, but not moved to another inactive trainer', async () => {
    const t = await tokenFor(app, 'staff');
    const trainer = await makeTrainer();
    const other = await makeTrainer({ name: 'Coach Two' });
    const id = await makeMember({ trainerId: trainer });
    await db('trainers').whereIn('id', [trainer, other]).update({ status: 'inactive' });

    const same = await request(app)
      .patch(`/api/members/${id}`).set(auth(t)).send({ phone: '03222222222', trainerId: trainer });
    expect(same.status).toBe(200);
    expect(same.body.member.phone).toBe('03222222222');
    expect(same.body.member.membership.trainerId).toBe(trainer);

    const moved = await request(app).patch(`/api/members/${id}`).set(auth(t)).send({ trainerId: other });
    expect(moved.status).toBe(400);
    expect(moved.body.error.code).toBe('INVALID_TRAINER');
  });

  it('rejects impossible join dates', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage();
    for (const joinDate of ['2026-02-31', '2026-13-45']) {
      const res = await request(app).post('/api/members').set(auth(t)).send(newMember(pkg, { joinDate }));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const ok = await request(app).post('/api/members').set(auth(t)).send(newMember(pkg, { joinDate: '2026-02-28' }));
    expect(ok.status).toBe(201);
  });

  it('rejects bad list filters with 400', async () => {
    const t = await tokenFor(app, 'staff');
    for (const qs of ['q=a&q=b', 'packageId=abc', 'trainerId=x', 'limit=abc', 'offset=-1', 'packageId=1&packageId=2']) {
      const res = await request(app).get(`/api/members?${qs}`).set(auth(t));
      expect(res.status, qs).toBe(400);
      expect(res.body.error.code, qs).toBe('VALIDATION_ERROR');
    }
    expect((await request(app).get('/api/members?limit=10&offset=0&q=a').set(auth(t))).status).toBe(200);
  });
});
