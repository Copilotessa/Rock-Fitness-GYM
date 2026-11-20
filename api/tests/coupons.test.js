import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor, makeCoupon } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('coupons API', () => {
  it('lets the owner create and everyone list coupons', async () => {
    const owner = await tokenFor(app, 'owner');
    const staff = await tokenFor(app, 'staff');
    const body = { code: 'EID10', type: 'percent', value: 10, usageLimit: 5 };
    expect((await request(app).post('/api/coupons').set(auth(staff)).send(body)).status).toBe(403);
    const ok = await request(app).post('/api/coupons').set(auth(owner)).send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.coupon).toMatchObject({ code: 'EID10', type: 'percent', value: 10, usageLimit: 5, usedCount: 0, active: true });
    const list = await request(app).get('/api/coupons').set(auth(staff));
    expect(list.body.coupons).toHaveLength(1);
  });

  it('rejects a percent above 100 and a duplicate code', async () => {
    const owner = await tokenFor(app, 'owner');
    expect((await request(app).post('/api/coupons').set(auth(owner)).send({ code: 'X', type: 'percent', value: 150 })).status).toBe(400);
    await makeCoupon({ code: 'DUP' });
    const dup = await request(app).post('/api/coupons').set(auth(owner)).send({ code: 'dup', type: 'flat', value: 100 });
    expect(dup.status).toBe(409);
  });

  it('lets the owner deactivate a coupon', async () => {
    const owner = await tokenFor(app, 'owner');
    const id = await makeCoupon();
    const res = await request(app).patch(`/api/coupons/${id}`).set(auth(owner)).send({ active: false });
    expect(res.status).toBe(200);
    expect(res.body.coupon.active).toBe(false);
  });
});
