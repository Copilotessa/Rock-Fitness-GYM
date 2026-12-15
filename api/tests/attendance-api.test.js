import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setSetting } from '../src/modules/settings/settings.service.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember, makeAttendance, tokenFor } from './helpers.js';

const app = createApp();
beforeEach(async () => {
  await resetDb();
});

describe('GET /api/attendance/member/:id', () => {
  it('returns attendance history for a member, newest first', async () => {
    const memberId = await makeMember({ member: { device_user_id: '1' } });
    await makeAttendance({ member_id: memberId, checked_in_at: new Date('2026-12-01T09:00:00') });
    await makeAttendance({ member_id: memberId, checked_in_at: new Date('2026-12-02T09:00:00') });

    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/attendance/member/${memberId}`)
      .set('Authorization', `Bearer ${t}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(new Date(res.body[0].checkedInAt).getTime()).toBeGreaterThan(
      new Date(res.body[1].checkedInAt).getTime(),
    );
  });

  it('is accessible to staff, not just owner', async () => {
    const memberId = await makeMember({ member: { device_user_id: '1' } });
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/attendance/member/${memberId}`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
  });

  it('requires login', async () => {
    const memberId = await makeMember({ member: { device_user_id: '1' } });
    const res = await request(app).get(`/api/attendance/member/${memberId}`);
    expect(res.status).toBe(401);
  });
});

describe('GET /api/attendance/today', () => {
  it("returns today's check-ins, newest first", async () => {
    const memberId = await makeMember({ member: { device_user_id: '1' } });
    await makeAttendance({ member_id: memberId, device_user_id: 1, checked_in_at: new Date() });
    await makeAttendance({ member_id: null, device_user_id: 2, checked_in_at: new Date() });

    const t = await tokenFor(app, 'owner');
    const res = await request(app).get('/api/attendance/today').set('Authorization', `Bearer ${t}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
  });

  it('requires login', async () => {
    const res = await request(app).get('/api/attendance/today');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/attendance/sync', () => {
  it('rejects without a valid bridge key', async () => {
    const res = await request(app)
      .post('/api/attendance/sync')
      .send({ records: [] });
    expect(res.status).toBe(401);
  });

  it('rejects with the wrong bridge key', async () => {
    await db('settings').insert({ name: 'bridgeApiKey', value: JSON.stringify('bridge-key') }).onConflict('name').merge();
    const res = await request(app)
      .post('/api/attendance/sync')
      .set('x-bridge-api-key', 'wrong-key')
      .send({ records: [] });
    expect(res.status).toBe(401);
  });

  it('inserts attendance rows from records with a valid bridge key', async () => {
    await db('settings').insert({ name: 'bridgeApiKey', value: JSON.stringify('bridge-key') }).onConflict('name').merge();
    const memberId = await makeMember({ member: { device_user_id: '7' } });

    const res = await request(app)
      .post('/api/attendance/sync')
      .set('x-bridge-api-key', 'bridge-key')
      .send({ records: [{ deviceUserId: '7', recordTime: '2026-12-10 08:00:00' }] });

    expect(res.status).toBe(200);
    const rows = await db('attendance').where({ member_id: memberId });
    expect(rows).toHaveLength(1);
  });

  it('does not require a logged-in user session', async () => {
    await setSetting('bridgeApiKey', 'bridge-key');
    const res = await request(app)
      .post('/api/attendance/sync')
      .set('x-bridge-api-key', 'bridge-key')
      .send({ records: [] });
    expect(res.status).toBe(200);
  });
});
