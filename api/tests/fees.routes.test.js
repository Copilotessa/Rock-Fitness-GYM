import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { addDays, todayStr } from '../src/modules/members/lifecycle.js';
import { resetDb, tokenFor, makeMember } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const today = todayStr();
const newMember = () =>
  makeMember({ member: { status: 'trial', join_date: today }, membership: { admission_fee: 500, monthly_fee: 2000 } });

describe('fees API', () => {
  it('lists the due member, then collects with one tick', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await newMember();
    const due = await request(app).get('/api/fees/due').set(auth(t));
    expect(due.status).toBe(200);
    expect(due.body.due[0]).toMatchObject({ amountDue: 2500, firstPayment: true });

    const res = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t)).send({});
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ paid: 2500, cycleTo: addDays(today, 30) });

    const stats = await request(app).get('/api/fees/stats').set(auth(await tokenFor(app, 'owner')));
    expect(stats.body.stats).toMatchObject({ collectedToday: 2500, dueCount: 0 });
  });

  it('quotes without writing', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await newMember();
    const res = await request(app).post(`/api/fees/members/${id}/quote`).set(auth(t)).send({});
    expect(res.status).toBe(200);
    expect(res.body.quote.amountDue).toBe(2500);
    expect(await db('fee_payments')).toHaveLength(0);
  });

  it('rejects a coupon and a manual discount together', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await newMember();
    const res = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t))
      .send({ couponCode: 'X', discount: { kind: 'flat', value: 10 } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ONE_DISCOUNT');
  });

  it('only the owner reverses a payment', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const id = await newMember();
    const pay = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(staff)).send({});
    const pid = pay.body.payment.id;
    expect((await request(app).post(`/api/fees/payments/${pid}/reverse`).set(auth(staff)).send({})).status).toBe(403);
    const ok = await request(app).post(`/api/fees/payments/${pid}/reverse`).set(auth(owner)).send({ reason: 'Mistake' });
    expect(ok.status).toBe(200);
    expect(ok.body.payment.reversed).toBe(true);
  });

  it('returns a member fee history and a single receipt', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await newMember();
    const pay = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t)).send({ paid: 1000 });
    const hist = await request(app).get(`/api/fees/members/${id}`).set(auth(t));
    expect(hist.body).toMatchObject({ outstanding: 1500 });
    expect(hist.body.payments).toHaveLength(1);
    const one = await request(app).get(`/api/fees/payments/${pay.body.payment.id}`).set(auth(t));
    expect(one.body.payment.memberName).toBe('Test Member');
  });

  it('needs a login', async () => {
    expect((await request(app).get('/api/fees/due')).status).toBe(401);
  });

  it('rejects impossible dates and sub-cent amounts with 400', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await newMember();
    const bad = await request(app).get('/api/fees/payments?from=2026-02-31').set(auth(t));
    expect(bad.status).toBe(400);
    expect((await request(app).get('/api/expenses?to=2026-02-31').set(auth(t))).status).toBe(400);
    expect((await request(app).get('/api/accounts/1/ledger?from=2026-02-31').set(auth(t))).status).toBe(400);
    const cent = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t))
      .send({ discount: { kind: 'flat', value: 0.001 } });
    expect(cent.status).toBe(400);
    const sub = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t)).send({ paid: 0.001 });
    expect(sub.status).toBe(400);
  });
});
