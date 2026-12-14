import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, makeMember, tokenFor } from './helpers.js';
import { updateSettings } from '../src/modules/settings/settings.service.js';
import { db } from '../src/db/connection.js';

const app = createApp();

beforeEach(async () => {
  await resetDb();
});

describe('bridge auth', () => {
  it('rejects a request with no bridge API key configured', async () => {
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'anything');
    expect(res.status).toBe(401);
  });

  it('rejects a request with the wrong key', async () => {
    await updateSettings({ bridgeApiKey: 'correct-key' }, null);
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'wrong-key');
    expect(res.status).toBe(401);
  });

  it('accepts the right key and updates lastBridgeSeenAt', async () => {
    await updateSettings({ bridgeApiKey: 'correct-key' }, null);
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'correct-key');
    expect(res.status).toBe(200);
    const row = await db('settings').where({ name: 'lastBridgeSeenAt' }).first();
    expect(JSON.parse(row.value)).not.toBeNull();
  });
});

describe('device command routes', () => {
  async function markBridgeFresh() {
    await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date().toISOString()) })
      .onConflict('name').merge();
    await db('settings').insert({ name: 'bridgeApiKey', value: JSON.stringify('bridge-key') })
      .onConflict('name').merge();
  }

  it('GET /pending (bridge) returns only pending commands', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'bridge-key');
    expect(res.status).toBe(200);
    expect(res.body.commands).toHaveLength(1);
  });

  it('POST /:id/result (bridge) applies the result', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const res = await request(app).post(`/api/device-commands/${commandId}/result`)
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'done' });
    expect(res.status).toBe(200);
    const row = await db('device_commands').where({ id: commandId }).first();
    expect(row.status).toBe('done');
  });

  it('GET /:id (staff/owner) returns the command for UI polling', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const token = await tokenFor(app, 'owner');
    const res = await request(app).get(`/api/device-commands/${commandId}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.command.status).toBe('pending');
  });

  it('GET /:id returns 404 for an unknown command id', async () => {
    const token = await tokenFor(app, 'owner');
    const res = await request(app).get('/api/device-commands/999999').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it('GET /:id returns 400 for a non-numeric id', async () => {
    const token = await tokenFor(app, 'owner');
    const res = await request(app).get('/api/device-commands/not-a-number').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('POST /:id/result records a failed status with errorMessage', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const res = await request(app).post(`/api/device-commands/${commandId}/result`)
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'failed', errorMessage: 'finger not readable' });
    expect(res.status).toBe(200);
    const row = await db('device_commands').where({ id: commandId }).first();
    expect(row.status).toBe('failed');
    expect(row.error_message).toBe('finger not readable');
  });

  it('POST /:id/result returns 404 for an unknown command id', async () => {
    await markBridgeFresh();
    const res = await request(app).post('/api/device-commands/999999/result')
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'done' });
    expect(res.status).toBe(404);
  });

  it('POST /:id/result returns 409 when the bridge retries an already-applied result', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const first = await request(app).post(`/api/device-commands/${commandId}/result`)
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'done' });
    expect(first.status).toBe(200);
    const retry = await request(app).post(`/api/device-commands/${commandId}/result`)
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'done' });
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('ALREADY_APPLIED');
  });

  it('POST /:id/result rejects an invalid status with a validation error', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const res = await request(app).post(`/api/device-commands/${commandId}/result`)
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'bogus' });
    expect(res.status).toBe(400);
  });
});
