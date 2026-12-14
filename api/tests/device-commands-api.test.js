import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb } from './helpers.js';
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
