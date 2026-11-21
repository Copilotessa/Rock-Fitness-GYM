import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { todayStr } from '../src/modules/members/lifecycle.js';
import { balanceOf } from '../src/modules/accounts/ledger.service.js';
import { resetDb, tokenFor, makeHead, cashAccountId, makeBankAccount } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const today = todayStr();

describe('expenses API', () => {
  it('staff record an expense: row, ledger debit and audit in one go', async () => {
    const t = await tokenFor(app, 'staff');
    const head = await makeHead('Rent');
    const res = await request(app).post('/api/expenses').set(auth(t))
      .send({ headId: head, description: 'November rent', amount: 15000 });
    expect(res.status).toBe(201);
    expect(res.body.expense).toMatchObject({ headName: 'Rent', amount: 15000, date: today, accountName: 'Cash book' });
    expect(await balanceOf(await cashAccountId())).toBe(-15000);
    const led = await db('ledger_entries');
    expect(led[0]).toMatchObject({ debit: 15000, credit: 0, source_type: 'expense', source_id: res.body.expense.id });
    expect(await db('audit_log').where({ entity: 'expense', action: 'create' })).toHaveLength(1);
  });

  it('only the owner edits; the ledger gets a reversal and a new debit', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const head = await makeHead();
    const bank = await makeBankAccount();
    const made = await request(app).post('/api/expenses').set(auth(staff))
      .send({ headId: head, description: 'Rent', amount: 15000 });
    const id = made.body.expense.id;

    expect((await request(app).patch(`/api/expenses/${id}`).set(auth(staff)).send({ amount: 12000 })).status).toBe(403);

    const edited = await request(app).patch(`/api/expenses/${id}`).set(auth(owner))
      .send({ amount: 12000, accountId: bank, description: 'Rent (corrected)' });
    expect(edited.status).toBe(200);
    expect(edited.body.expense).toMatchObject({ amount: 12000, description: 'Rent (corrected)', accountName: 'HBL Current' });

    expect(await balanceOf(await cashAccountId())).toBe(0);
    expect(await balanceOf(bank)).toBe(-12000);
    const led = await db('ledger_entries').orderBy('id');
    expect(led).toHaveLength(3);
    expect(led[1]).toMatchObject({ credit: 15000, source_type: 'expense_edit' });
    expect(led[2]).toMatchObject({ debit: 12000, account_id: bank, source_type: 'expense' });
    expect(await db('audit_log').where({ entity: 'expense', action: 'update' })).toHaveLength(1);
  });

  it('an edit that changes only the description adds no ledger rows', async () => {
    const owner = await tokenFor(app, 'owner');
    const head = await makeHead();
    const made = await request(app).post('/api/expenses').set(auth(owner)).send({ headId: head, description: 'a', amount: 100 });
    await request(app).patch(`/api/expenses/${made.body.expense.id}`).set(auth(owner)).send({ description: 'b' });
    expect(await db('ledger_entries')).toHaveLength(1);
  });

  it('lists with filters and totals, and reports stats', async () => {
    const t = await tokenFor(app, 'staff');
    const rent = await makeHead('Rent');
    const power = await makeHead('Electricity');
    await request(app).post('/api/expenses').set(auth(t)).send({ headId: rent, description: 'r', amount: 1000 });
    await request(app).post('/api/expenses').set(auth(t)).send({ headId: power, description: 'p', amount: 400 });
    const list = await request(app).get(`/api/expenses?headId=${power}`).set(auth(t));
    expect(list.body.expenses).toHaveLength(1);
    expect(list.body.total).toBe(400);
    const stats = await request(app).get('/api/expenses/stats').set(auth(await tokenFor(app, 'owner')));
    expect(stats.body.stats).toMatchObject({ today: 1400, month: 1400, topHead: 'Rent' });
  });

  it('validates the amount and the head', async () => {
    const t = await tokenFor(app, 'staff');
    const head = await makeHead();
    expect((await request(app).post('/api/expenses').set(auth(t)).send({ headId: head, description: 'x', amount: 0 })).status).toBe(400);
    expect((await request(app).post('/api/expenses').set(auth(t)).send({ headId: 9999, description: 'x', amount: 5 })).status).toBe(400);
  });

  it('lets only the owner add an expense head', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    expect((await request(app).post('/api/expenses/heads').set(auth(staff)).send({ name: 'Cleaning' })).status).toBe(403);
    const ok = await request(app).post('/api/expenses/heads').set(auth(owner)).send({ name: 'Cleaning' });
    expect(ok.status).toBe(201);
    const list = await request(app).get('/api/expenses/heads').set(auth(staff));
    expect(list.body.heads.map((h) => h.name)).toContain('Cleaning');
  });
});
