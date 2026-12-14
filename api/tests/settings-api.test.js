import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor } from './helpers.js';
import { getSettings } from '../src/modules/settings/settings.service.js';
import { db } from '../src/db/connection.js';

const app = createApp();
beforeEach(resetDb);

describe('settings api', () => {
  it('lets any logged-in user read settings with defaults', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body.settings.gymName).toBe('Rock Fitness');
    expect(res.body.settings.graceDays).toBe(3);
  });

  it('requires login', async () => {
    expect((await request(app).get('/api/settings')).status).toBe(401);
  });

  it('refuses a staff change', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send({ graceDays: 5 });
    expect(res.status).toBe(403);
  });

  it('lets the owner change several settings at once and audits it', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`)
      .send({ graceDays: 5, gymName: 'Rock Fitness Lahore', lateFeeFlat: 200 });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ graceDays: 5, gymName: 'Rock Fitness Lahore', lateFeeFlat: 200 });
    expect((await getSettings()).graceDays).toBe(5);
    const audit = await db('audit_log').where({ entity: 'settings' }).first();
    expect(audit).toBeTruthy();
  });

  it.each([
    [{ graceDays: -1 }],
    [{ graceDays: 1.5 }],
    [{ staffDiscountPct: 101 }],
    [{ gymName: '' }],
    [{ gymLogo: 'http://evil.example/x.png' }],
    [{ unknownKey: 1 }],
    [{}],
  ])('rejects invalid body %j', async (body) => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send(body);
    expect(res.status).toBe(400);
  });

  it('accepts a small png data URL logo and refuses an oversized one', async () => {
    const t = await tokenFor(app, 'owner');
    const ok = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`)
      .send({ gymLogo: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(ok.status).toBe(200);
    const big = `data:image/png;base64,${'A'.repeat(150_001)}`;
    const bad = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send({ gymLogo: big });
    expect(bad.status).toBe(400);
  });

  it('accepts k50Host and k50Port in PATCH', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`)
      .send({ k50Host: '192.168.1.201', k50Port: 4370 });
    expect(res.status).toBe(200);
    expect(res.body.settings.k50Host).toBe('192.168.1.201');
    expect(res.body.settings.k50Port).toBe(4370);
  });

  it.each([
    [{ k50Port: 0 }],
    [{ k50Port: 70000 }],
    [{ k50Port: 'abc' }],
    [{ k50Host: 'x'.repeat(101) }],
  ])('rejects invalid k50 body %j', async (body) => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send(body);
    expect(res.status).toBe(400);
  });

  it('hides bridgeApiKey from staff but shows it to the owner', async () => {
    const ownerToken = await tokenFor(app, 'owner');
    await request(app).patch('/api/settings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ bridgeApiKey: 'secret-token-123' });

    const asOwner = await request(app).get('/api/settings').set('Authorization', `Bearer ${ownerToken}`);
    expect(asOwner.body.settings.bridgeApiKey).toBe('secret-token-123');

    const staffToken = await tokenFor(app, 'staff');
    const asStaff = await request(app).get('/api/settings').set('Authorization', `Bearer ${staffToken}`);
    expect(asStaff.body.settings.bridgeApiKey).toBeUndefined();
  });
});
