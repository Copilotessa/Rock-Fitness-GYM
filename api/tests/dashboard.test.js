import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { dashboardFor } from '../src/modules/dashboard/dashboard.service.js';
import { collectFee, reversePayment } from '../src/modules/fees/fees.service.js';
import { createExpense } from '../src/modules/expenses/expenses.service.js';
import { resetDb, makeUser, makeMember, makeHead, makeBankAccount, cashAccountId, loginToken, makeAttendance } from './helpers.js';

const app = createApp();
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const TODAY = '2026-11-20';
let owner;

beforeEach(async () => {
  await resetDb();
  const o = await makeUser();
  owner = { id: o.id, role: 'owner' };
});

const member = (name, joinDate = TODAY, status = 'trial') =>
  makeMember({
    member: { name, status, join_date: joinDate },
    membership: { admission_fee: 0, monthly_fee: 2000 },
  });

describe('dashboardFor', () => {
  it('returns staff figures without any money key', async () => {
    const a = await member('A');
    const b = await member('B');
    const c = await member('C', '2026-10-01');
    await collectFee(a, {}, owner, TODAY); // 2000
    await collectFee(b, { paid: 1500 }, owner, TODAY); // 1500
    const rev = await collectFee(c, {}, owner, TODAY);
    await reversePayment(rev.id, { reason: 'x' }, owner, TODAY);
    const d = await dashboardFor('staff', TODAY);
    expect(Object.keys(d).sort()).toEqual(['members', 'recentPayments', 'today']);
    expect('money' in d).toBe(false);
    expect(d.today).toEqual({ collected: 3500, receipts: 2, newMembers: 2 });
    expect(Object.keys(d.members).sort()).toEqual(['active', 'dueCount', 'expiringSoon', 'totalDue']);
    expect(d.recentPayments).toHaveLength(2);
    expect(Object.keys(d.recentPayments[0]).sort()).toEqual(['id', 'memberId', 'memberName', 'paid', 'paidOn', 'receiptNo']);
    expect(d.recentPayments[0].paid).toBe(1500);
  });

  it('counts active members and caps recent payments at 8', async () => {
    await member('Act', '2026-09-01', 'active');
    for (let i = 0; i < 9; i += 1) {
      const m = await member(`M${i}`);
      await collectFee(m, {}, owner, TODAY);
    }
    const d = await dashboardFor('staff', TODAY);
    expect(d.members.active).toBe(10); // 1 seeded active + 9 trial members activated by their first payment
    expect(d.recentPayments).toHaveLength(8);
  });

  it('adds money for the owner', async () => {
    const bank = await makeBankAccount({ opening_balance: 1000 });
    const a = await member('A');
    const b = await member('B');
    await collectFee(a, {}, owner, TODAY); // cash 2000
    await collectFee(b, { accountId: bank }, owner, TODAY); // bank 1000 + 2000
    const head = await makeHead();
    await createExpense({ headId: head, amount: 500, description: 'Rent', accountId: await cashAccountId(), date: TODAY }, owner, TODAY);
    const d = await dashboardFor('owner', TODAY);
    expect(d.money).toEqual({
      cashInHand: 1500, inBanks: 3000, expensesToday: 500, monthCollected: 4000, monthExpenses: 500, monthNet: 3500,
    });
    expect(d.today.collected).toBe(4000);
  });

  it('includes today\'s attendance stats for the owner', async () => {
    const a = await member('A');
    await makeAttendance({ member_id: a, device_user_id: 1, checked_in_at: new Date() });
    await makeAttendance({ member_id: null, device_user_id: 2, checked_in_at: new Date() });
    const d = await dashboardFor('owner', TODAY);
    expect(d.todaysCheckins).toBe(2);
    expect(d.unmatchedCheckinsToday).toBe(1);
  });
});

describe('GET /api/dashboard', () => {
  it('requires login and is role-aware', async () => {
    expect((await request(app).get('/api/dashboard')).status).toBe(401);
    await makeUser({ username: 'staff', displayName: 'Staff', role: 'staff' });
    const st = await loginToken(app, { username: 'staff', password: 'pass1234' });
    const ow = await loginToken(app, { username: 'owner', password: 'pass1234' });
    const s = await request(app).get('/api/dashboard').set(auth(st));
    expect(s.status).toBe(200);
    expect('money' in s.body).toBe(false);
    const o = await request(app).get('/api/dashboard').set(auth(ow));
    expect(o.body.money).toBeDefined();
  });
});
