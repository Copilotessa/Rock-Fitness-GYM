import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  resetDb, makeUser, loginToken, makePackage, makeTrainer, cashAccountId, makeHead,
} from './helpers.js';

const app = createApp();
const auth = (t) => ({ Authorization: `Bearer ${t}` });
let owner;
let staff;

beforeEach(async () => {
  await resetDb();
  owner = await loginToken(app, await makeUser({ username: 'boss', role: 'owner' }));
  staff = await loginToken(app, await makeUser({ username: 'desk', role: 'staff' }));
});

const deepHasKey = (v, key) =>
  !!v && typeof v === 'object' && (key in v || Object.values(v).some((x) => deepHasKey(x, key)));

describe('staff cannot read owner-level money', () => {
  it('accounts list is limited for staff, full for owner; ledger is owner-only', async () => {
    const cash = await cashAccountId();
    const s = await request(app).get('/api/accounts').set(auth(staff));
    expect(s.status).toBe(200);
    expect(Object.keys(s.body.accounts[0]).sort()).toEqual(['accountNumber', 'active', 'id', 'name', 'provider', 'type']);
    const o = await request(app).get('/api/accounts').set(auth(owner));
    expect(o.body.accounts[0]).toHaveProperty('balance');
    expect(o.body.accounts[0]).toHaveProperty('openingBalance');
    expect((await request(app).get(`/api/accounts/${cash}/ledger`).set(auth(staff))).status).toBe(403);
    expect((await request(app).get(`/api/accounts/${cash}/ledger`).set(auth(owner))).status).toBe(200);
  });

  it('fee stats are owner-only', async () => {
    expect((await request(app).get('/api/fees/stats').set(auth(staff))).status).toBe(403);
    expect((await request(app).get('/api/fees/stats').set(auth(owner))).status).toBe(200);
  });

  it('expense stats give staff only today', async () => {
    const s = await request(app).get('/api/expenses/stats').set(auth(staff));
    expect(s.status).toBe(200);
    expect(Object.keys(s.body.stats)).toEqual(['today']);
    const o = await request(app).get('/api/expenses/stats').set(auth(owner));
    expect(Object.keys(o.body.stats).sort()).toEqual(['month', 'today', 'topHead']);
  });

  it('commission is hidden from staff in member and payment payloads', async () => {
    const packageId = await makePackage();
    const trainerId = await makeTrainer();
    const body = {
      name: 'Zed', gender: 'male', phone: '03001112222', packageId, trainerId,
      trainerFee: 500, trainerCommissionPct: 20,
    };
    const created = await request(app).post('/api/members').set(auth(owner)).send(body);
    expect(created.status).toBe(201);
    expect(created.body.member.membership.trainerCommissionPct).toBe(20);
    const id = created.body.member.id;

    const collect = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(staff)).send({ paid: 2500 });
    expect(collect.status).toBe(201);
    expect(deepHasKey(collect.body, 'commission')).toBe(false);
    const payId = collect.body.payment.id;

    for (const url of [`/api/members/${id}`, '/api/members', `/api/fees/members/${id}`, '/api/fees/payments', `/api/fees/payments/${payId}`]) {
      const r = await request(app).get(url).set(auth(staff));
      expect(r.status).toBe(200);
      expect(deepHasKey(r.body, 'commission')).toBe(false);
      expect(deepHasKey(r.body, 'trainerCommissionPct')).toBe(false);
    }
    const ownerPay = await request(app).get(`/api/fees/payments/${payId}`).set(auth(owner));
    expect(ownerPay.body.payment.commission).toBe(500);
    const ownerMember = await request(app).get(`/api/members/${id}`).set(auth(owner));
    expect(ownerMember.body.member.membership.trainerCommissionPct).toBe(20);
  });

  it('staff cannot set trainerCommissionPct on create or update', async () => {
    const packageId = await makePackage();
    const base = { name: 'Zed', gender: 'male', phone: '03001112222', packageId };
    const r = await request(app).post('/api/members').set(auth(staff)).send({ ...base, trainerCommissionPct: 10 });
    expect(r.status).toBe(403);
    const ok = await request(app).post('/api/members').set(auth(staff)).send(base);
    expect(ok.status).toBe(201);
    const u = await request(app).patch(`/api/members/${ok.body.member.id}`).set(auth(staff)).send({ trainerCommissionPct: 10 });
    expect(u.status).toBe(403);
  });

  it('expense creation still works for staff (dialog needs account list)', async () => {
    const headId = await makeHead();
    const r = await request(app).post('/api/expenses').set(auth(staff)).send({ headId, description: 'x', amount: 10 });
    expect(r.status).toBe(201);
  });
});

describe('report and settings validation', () => {
  it('member-list report rejects unknown status', async () => {
    expect((await request(app).get('/api/reports/member-list?status=bogus').set(auth(owner))).status).toBe(400);
    expect((await request(app).get('/api/reports/member-list?status=active').set(auth(owner))).status).toBe(200);
    expect((await request(app).get('/api/reports/member-list?status=blocked').set(auth(owner))).status).toBe(200);
  });

  it('rounds late fee and staff discount to 2 decimals', async () => {
    const r = await request(app).patch('/api/settings').set(auth(owner))
      .send({ lateFeeFlat: 10.126, lateFeePerDay: 1.005, staffDiscountPct: 5.555 });
    expect(r.status).toBe(200);
    const g = await request(app).get('/api/settings').set(auth(owner));
    expect(g.body.settings.lateFeeFlat).toBe(10.13);
    expect(g.body.settings.staffDiscountPct).toBe(5.56);
  });
});
