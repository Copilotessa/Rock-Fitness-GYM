import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setSetting } from '../src/modules/settings/settings.service.js';
import { resetDb, makeMember, makeAttendance, tokenFor } from './helpers.js';
import * as deviceClient from '../src/modules/attendance/device.client.js';

vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn().mockResolvedValue([]),
  fetchAttendances: vi.fn().mockResolvedValue([]),
  writeUser: vi.fn().mockResolvedValue(),
  startEnroll: vi.fn().mockResolvedValue(),
  getUserTemplateExists: vi.fn().mockResolvedValue(false),
}));

const app = createApp();
beforeEach(async () => {
  await resetDb();
  await setSetting('k50Host', '192.168.1.201');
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

describe('POST /api/members/:id/enroll-fingerprint', () => {
  it('is accessible to staff, not just owner', async () => {
    const memberId = await makeMember({ member: { device_user_id: null } });
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .post(`/api/members/${memberId}/enroll-fingerprint`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body.deviceUserId).toBeDefined();
  });

  it('404s for a nonexistent member', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .post('/api/members/999999/enroll-fingerprint')
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(404);
  });

  it('returns a clear error when the device is not configured, instead of attempting a connection', async () => {
    await setSetting('k50Host', '');
    const memberId = await makeMember({ member: { device_user_id: null } });
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .post(`/api/members/${memberId}/enroll-fingerprint`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DEVICE_NOT_CONFIGURED');
  });
});

describe('owner can also access attendance routes', () => {
  it('owner can enroll a member', async () => {
    const memberId = await makeMember({ member: { device_user_id: null } });
    const t = await tokenFor(app, 'owner');
    const res = await request(app)
      .post(`/api/members/${memberId}/enroll-fingerprint`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
  });

  it('owner can view member attendance history', async () => {
    const memberId = await makeMember({ member: { device_user_id: '1' } });
    const t = await tokenFor(app, 'owner');
    const res = await request(app)
      .get(`/api/attendance/member/${memberId}`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
  });
});

describe('GET /api/members/:id/enroll-fingerprint/status', () => {
  it('returns enrolled: true when the device reports a template', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(true);
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enrolled: true });
  });

  it('returns enrolled: false when the device reports no template', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(false);
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enrolled: false });
  });

  it('is accessible to staff, not just owner', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(false);
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
  });

  it('returns a clear error when the device is not configured, instead of attempting a connection', async () => {
    await setSetting('k50Host', '');
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DEVICE_NOT_CONFIGURED');
  });
});
