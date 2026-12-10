import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { postEntry, balanceOf } from '../src/modules/accounts/ledger.service.js';
import { resetDb, tokenFor, cashAccountId, makeBankAccount } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('ledger', () => {
  it('derives balance from opening balance, credits and debits', async () => {
    const id = await makeBankAccount({ opening_balance: 1000 });
    await postEntry(db, { accountId: id, date: '2026-11-20', credit: 500, description: 'in', sourceType: 'payment', sourceId: 1 });
    await postEntry(db, { accountId: id, date: '2026-11-21', debit: 200, description: 'out', sourceType: 'expense', sourceId: 1 });
    expect(await balanceOf(id)).toBe(1300);
  });
});

describe('accounts API', () => {
  it('lists the cash book and bank accounts with balances', async () => {
    const t = await tokenFor(app, 'owner');
    const cash = await cashAccountId();
    await postEntry(db, { accountId: cash, date: '2026-11-20', credit: 700, description: 'in', sourceType: 'payment', sourceId: 1 });
    const res = await request(app).get('/api/accounts').set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.accounts[0]).toMatchObject({ name: 'Cash book', type: 'cash', balance: 700 });
  });

  it('lets only the owner add a bank account', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Meezan', type: 'bank', openingBalance: 5000 };
    expect((await request(app).post('/api/accounts').set(auth(staff)).send(body)).status).toBe(403);
    const ok = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.account).toMatchObject({ name: 'Meezan', type: 'bank', balance: 5000 });
  });

  it('creates a mobile wallet account with provider and account number', async () => {
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Gym JazzCash', type: 'mobile_wallet', provider: 'JazzCash', accountNumber: '03001234567' };
    const res = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.account).toMatchObject({
      name: 'Gym JazzCash', type: 'mobile_wallet', provider: 'JazzCash', accountNumber: '03001234567', balance: 0,
    });
  });

  it('rejects a mobile wallet account with no provider', async () => {
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Gym Wallet', type: 'mobile_wallet', accountNumber: '03001234567' };
    const res = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(res.status).toBe(400);
  });

  it('creates a bank account with a provider name', async () => {
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Gym HBL', type: 'bank', provider: 'HBL', accountNumber: 'PK00HBL0000000000001', openingBalance: 1000 };
    const res = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.account).toMatchObject({ name: 'Gym HBL', type: 'bank', provider: 'HBL', accountNumber: 'PK00HBL0000000000001' });
  });

  it('lets the owner edit an account, but not staff', async () => {
    const owner = await tokenFor(app, 'owner');
    const staff = await tokenFor(app, 'staff');
    const id = await makeBankAccount({ name: 'Old Name', provider: 'HBL', account_number: '111' });
    const staffRes = await request(app).patch(`/api/accounts/${id}`).set(auth(staff)).send({ name: 'New Name' });
    expect(staffRes.status).toBe(403);
    const ownerRes = await request(app).patch(`/api/accounts/${id}`).set(auth(owner)).send({ name: 'New Name', accountNumber: '222' });
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.account).toMatchObject({ name: 'New Name', accountNumber: '222', provider: 'HBL' });
  });

  it('includes provider and account number in the staff view, but not balance', async () => {
    const staff = await tokenFor(app, 'staff');
    await makeBankAccount({ name: 'Gym HBL', provider: 'HBL', account_number: '333' });
    const res = await request(app).get('/api/accounts').set(auth(staff));
    const acc = res.body.accounts.find((a) => a.name === 'Gym HBL');
    expect(acc).toMatchObject({ provider: 'HBL', accountNumber: '333' });
    expect(acc.balance).toBeUndefined();
  });

  it('shows the ledger for a date range with a running balance', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await makeBankAccount({ opening_balance: 100 });
    const e = (date, extra) => postEntry(db, { accountId: id, date, description: 'x', sourceType: 'payment', sourceId: 1, ...extra });
    await e('2026-11-01', { credit: 50 });
    await e('2026-11-10', { credit: 200 });
    await e('2026-11-12', { debit: 80 });
    const res = await request(app).get(`/api/accounts/${id}/ledger?from=2026-11-10&to=2026-11-30`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.openingBalance).toBe(150);
    expect(res.body.entries.map((x) => x.balance)).toEqual([350, 270]);
    expect(res.body.closingBalance).toBe(270);
  });
});
