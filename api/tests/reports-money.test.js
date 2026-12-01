import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { runReport } from '../src/modules/reports/reports.service.js';
import { collectFee, collectBalance, reversePayment } from '../src/modules/fees/fees.service.js';
import { createExpense } from '../src/modules/expenses/expenses.service.js';
import {
  resetDb, loginToken, makeUser, makeMember, makeTrainer, makeHead, makeBankAccount, cashAccountId,
} from './helpers.js';

const app = createApp();
const auth = (t) => ({ Authorization: `Bearer ${t}` });
let owner;
let staff;
const login = (role) => loginToken(app, { username: role, password: 'pass1234' });

beforeEach(async () => {
  await resetDb();
  const o = await makeUser();
  owner = { id: o.id, role: 'owner' };
  const s = await makeUser({ username: 'staff', displayName: 'Staff', role: 'staff' });
  staff = { id: s.id, role: 'staff' };
});

const member = (name, { trainerId = null, pct = 0, joined = '2026-04-01' } = {}) =>
  makeMember({
    trainerId,
    member: { name, status: 'trial', join_date: joined },
    membership: { admission_fee: 0, monthly_fee: 2000, trainer_commission_pct: pct },
  });

/** Payments used by daily-sales and trainer-commission. */
async function seedSales() {
  const t1 = await makeTrainer({ name: 'Coach Ali' });
  const t2 = await makeTrainer({ name: 'Coach Sara' });
  const a = await member('A', { trainerId: t1, pct: 10 });
  const b = await member('B', { trainerId: t1, pct: 10 });
  const c = await member('C', { trainerId: t2, pct: 5 });
  const e = await member('E', { trainerId: t1, pct: 10 });
  const f = await member('F');
  const g = await member('G');
  await collectFee(a, {}, owner, '2026-05-02'); // 2000, commission 200
  await collectFee(b, { paid: 1000 }, owner, '2026-05-03'); // 1000, balance 1000, commission 100
  await collectFee(c, { discount: { kind: 'percent', value: 10 } }, owner, '2026-05-03'); // 1800, discount 200, commission 90
  await collectFee(f, { paid: 1500, waiveBalance: true }, owner, '2026-05-03'); // 1500, waived 500
  await collectBalance(b, { paid: 400 }, owner, '2026-05-04'); // 400, commission 40
  const rev = await collectFee(e, {}, owner, '2026-05-05'); // reversed below
  await reversePayment(rev.id, { reason: 'mistake' }, owner, '2026-05-05');
  await collectFee(g, {}, owner, '2026-04-30'); // outside the range
  return { t1, t2 };
}

describe('daily-sales report', () => {
  it('groups by day, sums every column, omits empty days, reversed payments and out-of-range days', async () => {
    await seedSales();
    const r = await runReport('daily-sales', 'owner', { from: '2026-05-01', to: '2026-05-31' }, '2026-05-31');
    expect(r.params).toEqual({ from: '2026-05-01', to: '2026-05-31' });
    expect(r.columns.map((c) => c.type)).toEqual(['date', 'int', 'money', 'money', 'money', 'money']);
    expect(r.rows).toEqual([
      { date: '2026-05-02', receipts: 1, collected: 2000, discounts: 0, waived: 0, outstanding: 0 },
      { date: '2026-05-03', receipts: 3, collected: 4300, discounts: 200, waived: 500, outstanding: 1000 },
      { date: '2026-05-04', receipts: 1, collected: 400, discounts: 0, waived: 0, outstanding: 0 },
    ]);
    expect(r.totals).toEqual({ receipts: 5, collected: 6700, discounts: 200, waived: 500, outstanding: 1000 });
  });

  it('defaults to the month so far', async () => {
    await seedSales();
    const r = await runReport('daily-sales', 'owner', {}, '2026-05-03');
    expect(r.params).toEqual({ from: '2026-05-01', to: '2026-05-03' });
    expect(r.rows.map((x) => x.date)).toEqual(['2026-05-02', '2026-05-03']);
  });

  it('returns empty rows and zero totals when nothing was collected', async () => {
    const r = await runReport('daily-sales', 'owner', { from: '2026-05-01', to: '2026-05-31' });
    expect(r.rows).toEqual([]);
    expect(r.totals).toMatchObject({ receipts: 0, collected: 0 });
  });
});

describe('trainer-commission report', () => {
  it('sums per trainer, counts distinct members, includes balance payments, excludes reversed and trainerless', async () => {
    await seedSales();
    const r = await runReport('trainer-commission', 'owner', { from: '2026-05-01', to: '2026-05-31' }, '2026-05-31');
    expect(r.rows).toEqual([
      { trainer: 'Coach Ali', members: 2, collected: 3400, commission: 340 },
      { trainer: 'Coach Sara', members: 1, collected: 1800, commission: 90 },
    ]);
    expect(r.totals).toEqual({ collected: 5200, commission: 430 });
  });

  it('narrows by trainerId', async () => {
    const { t2 } = await seedSales();
    const r = await runReport('trainer-commission', 'owner', { from: '2026-05-01', to: '2026-05-31', trainerId: t2 }, '2026-05-31');
    expect(r.rows.map((x) => x.trainer)).toEqual(['Coach Sara']);
    expect(r.totals).toEqual({ collected: 1800, commission: 90 });
  });

  it('respects the date range', async () => {
    await seedSales();
    const r = await runReport('trainer-commission', 'owner', { from: '2026-05-04', to: '2026-05-31' }, '2026-05-31');
    expect(r.rows).toEqual([{ trainer: 'Coach Ali', members: 1, collected: 400, commission: 40 }]);
  });
});

describe('expense-summary report', () => {
  async function seedExpenses() {
    const rent = await makeHead('Rent');
    const power = await makeHead('Electricity');
    const other = await makeHead('Other');
    await createExpense({ headId: rent, date: '2026-05-02', description: 'May rent', amount: 3000 }, owner);
    await createExpense({ headId: rent, date: '2026-05-20', description: 'Extra', amount: 1000 }, owner);
    await createExpense({ headId: power, date: '2026-05-05', description: 'Bill', amount: 1000 }, owner);
    await createExpense({ headId: other, date: '2026-04-30', description: 'Last month', amount: 500 }, owner);
    return { rent, power };
  }

  it('groups by head with counts, amounts and percent shares, within the range', async () => {
    await seedExpenses();
    const r = await runReport('expense-summary', 'owner', { from: '2026-05-01', to: '2026-05-31' });
    expect(r.rows).toEqual([
      { head: 'Rent', entries: 2, amount: 4000, share: 80 },
      { head: 'Electricity', entries: 1, amount: 1000, share: 20 },
    ]);
    expect(r.totals).toEqual({ entries: 3, amount: 5000, share: 100 });
  });

  it('narrows by headId', async () => {
    const { power } = await seedExpenses();
    const r = await runReport('expense-summary', 'owner', { from: '2026-05-01', to: '2026-05-31', headId: power });
    expect(r.rows).toEqual([{ head: 'Electricity', entries: 1, amount: 1000, share: 100 }]);
    expect(r.totals.amount).toBe(1000);
  });

  it('has zero totals and no rows when there are no expenses', async () => {
    const r = await runReport('expense-summary', 'owner', { from: '2026-05-01', to: '2026-05-31' });
    expect(r.rows).toEqual([]);
    expect(r.totals).toEqual({ entries: 0, amount: 0, share: 0 });
  });
});

describe('cash-bank-ledger report', () => {
  async function seedLedger() {
    const cash = await cashAccountId();
    const bank = await makeBankAccount({ opening_balance: 500 });
    await db('accounts').where({ id: cash }).update({ opening_balance: 1000 });
    const head = await makeHead('Rent');
    const a = await member('A');
    const b = await member('B');
    await collectFee(a, {}, owner, '2026-05-02'); // cash +2000
    await createExpense({ headId: head, date: '2026-05-10', description: 'Rent', amount: 300 }, owner); // cash -300
    await collectFee(b, { paid: 1000, accountId: bank }, owner, '2026-05-12'); // bank +1000
    return { cash, bank };
  }

  it('starts with the opening balance and runs a balance to the closing figure', async () => {
    const { cash } = await seedLedger();
    const r = await runReport('cash-bank-ledger', 'owner', { from: '2026-05-05', to: '2026-05-31', accountId: cash });
    expect(r.columns.map((c) => c.key)).toEqual(['date', 'description', 'debit', 'credit', 'balance']);
    expect(r.rows[0]).toMatchObject({ description: 'Opening balance', balance: 3000 });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[1]).toMatchObject({ date: '2026-05-10', debit: 300, credit: 0, balance: 2700 });
    expect(r.totals).toEqual({ debit: 300, credit: 0, balance: 2700 });
  });

  it('reports a bank account on its own', async () => {
    const { bank } = await seedLedger();
    const r = await runReport('cash-bank-ledger', 'owner', { from: '2026-05-01', to: '2026-05-31', accountId: bank });
    expect(r.rows[0]).toMatchObject({ description: 'Opening balance', balance: 500 });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[1]).toMatchObject({ credit: 1000, balance: 1500 });
    expect(r.totals).toEqual({ debit: 0, credit: 1000, balance: 1500 });
  });

  it('shows a reversal as a debit and still balances', async () => {
    const cash = await cashAccountId();
    const a = await member('A');
    const p = await collectFee(a, {}, owner, '2026-05-02');
    await reversePayment(p.id, { reason: 'oops' }, owner, '2026-05-03');
    const r = await runReport('cash-bank-ledger', 'owner', { from: '2026-05-01', to: '2026-05-31', accountId: cash });
    expect(r.totals).toEqual({ debit: 2000, credit: 2000, balance: 0 });
  });

  it('requires an account', async () => {
    await expect(runReport('cash-bank-ledger', 'owner', {})).rejects.toMatchObject({ status: 400, code: 'ACCOUNT_REQUIRED' });
  });
});

describe('financial reports over HTTP', () => {
  it('lists all eight reports for the owner, in spec order', async () => {
    const t = await login('owner');
    const res = await request(app).get('/api/reports').set(auth(t));
    expect(res.body.reports.map((x) => x.name)).toEqual([
      'daily-sales', 'dues', 'expiring', 'trainer-commission', 'member-list', 'cash-bank-ledger', 'expense-summary', 'attendance',
    ]);
  });

  it('refuses every financial report for staff', async () => {
    const t = await login('staff');
    for (const name of ['daily-sales', 'trainer-commission', 'expense-summary', 'cash-bank-ledger']) {
      // eslint-disable-next-line no-await-in-loop
      const res = await request(app).get(`/api/reports/${name}`).set(auth(t));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('rejects a bad date and from > to', async () => {
    const t = await login('owner');
    expect((await request(app).get('/api/reports/daily-sales?from=2026-13-01').set(auth(t))).status).toBe(400);
    const res = await request(app).get('/api/reports/daily-sales?from=2026-05-02&to=2026-05-01').set(auth(t));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RANGE');
  });

  it('returns ACCOUNT_REQUIRED for the ledger without an account', async () => {
    const t = await login('owner');
    const res = await request(app).get('/api/reports/cash-bank-ledger').set(auth(t));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ACCOUNT_REQUIRED');
  });

  it('serves daily-sales as json, then as xlsx with typed cells and a totals row', async () => {
    await seedSales();
    const t = await login('owner');
    const token = t;
    const q = 'from=2026-05-01&to=2026-05-31';
    const json = await request(app).get(`/api/reports/daily-sales?${q}`).set(auth(token));
    expect(json.status).toBe(200);
    expect(json.body.report.totals.collected).toBe(6700);

    const res = await request(app).get(`/api/reports/daily-sales?${q}&format=xlsx`).set(auth(token)).buffer().parse((r, cb) => {
      const c = [];
      r.on('data', (d) => c.push(d));
      r.on('end', () => cb(null, Buffer.concat(c)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/daily-sales-2026-05-01-to-2026-05-31\.xlsx/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).getCell(1).value).toBe('Date');
    expect(ws.getRow(2).getCell(1).value.toISOString().slice(0, 10)).toBe('2026-05-02');
    expect(ws.getRow(2).getCell(3).value).toBe(2000);
    expect(ws.rowCount).toBe(1 + 3 + 1);
    expect(ws.getRow(5).getCell(3).value).toBe(6700);
    expect(ws.getRow(5).font.bold).toBe(true);
  });
});
