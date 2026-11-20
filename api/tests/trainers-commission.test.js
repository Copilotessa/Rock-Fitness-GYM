import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { collectFee, collectBalance, reversePayment } from '../src/modules/fees/fees.service.js';
import { updateMember } from '../src/modules/members/members.service.js';
import { listTrainers, trainerCommission } from '../src/modules/trainers/trainers.service.js';
import { resetDb, makeUser, makeMember, makeTrainer, loginToken } from './helpers.js';

const app = createApp();
const auth = (t) => ({ Authorization: `Bearer ${t}` });
let owner;

beforeEach(async () => {
  await resetDb();
  const o = await makeUser();
  owner = { id: o.id, role: 'owner' };
});

const member = (name, trainerId, pct = 10) =>
  makeMember({
    trainerId,
    member: { name, status: 'trial', join_date: '2026-11-01' },
    membership: { admission_fee: 0, monthly_fee: 2000, trainer_commission_pct: pct },
  });

describe('trainer commission', () => {
  it('lists commissionMonth for the current month, excluding reversed and older payments', async () => {
    const t1 = await makeTrainer({ name: 'Coach Ali' });
    const t2 = await makeTrainer({ name: 'Coach Sara' });
    const a = await member('A', t1);
    const b = await member('B', t1);
    const c = await member('C', t1);
    await collectFee(a, {}, owner, '2026-11-05'); // 200
    await collectFee(b, { paid: 1000 }, owner, '2026-11-06'); // 100
    await collectBalance(b, { paid: 400 }, owner, '2026-11-10'); // 40
    const rev = await collectFee(c, {}, owner, '2026-11-07');
    await reversePayment(rev.id, { reason: 'x' }, owner, '2026-11-07');
    await collectFee(await member('D', t1), {}, owner, '2026-10-30'); // last month
    const list = await listTrainers('2026-11-20');
    expect(list.find((t) => t.id === t1).commissionMonth).toBe(340);
    expect(list.find((t) => t.id === t2).commissionMonth).toBe(0);
  });

  it('GET /api/trainers/:id/commission returns payments newest first and current members', async () => {
    const t1 = await makeTrainer({ name: 'Coach Ali' });
    const a = await member('A', t1);
    const b = await member('B', t1);
    const p1 = await collectFee(a, {}, owner, '2026-11-05');
    const p2 = await collectFee(b, { paid: 1000 }, owner, '2026-11-06');
    const rev = await collectFee(await member('C', t1), {}, owner, '2026-11-07');
    await reversePayment(rev.id, {}, owner, '2026-11-07');
    const r = await trainerCommission(t1, { from: '2026-11-01', to: '2026-11-30' }, '2026-11-20');
    expect(r.trainer.id).toBe(t1);
    expect(r.total).toBe(300);
    expect(r.payments.map((p) => p.id)).toEqual([p2.id, p1.id]);
    expect(r.payments[0]).toEqual({
      id: p2.id, receiptNo: p2.receiptNo, paidOn: '2026-11-06', memberId: b, memberName: 'B', kind: 'cycle', paid: 1000, commission: 100,
    });
    expect(r.members.map((m) => m.name)).toEqual(['A', 'B', 'C']);
    expect(Object.keys(r.members[0]).sort()).toEqual(['code', 'id', 'name', 'status']);
  });

  it('serves staff, 404s unknown trainers, rejects bad ranges', async () => {
    await makeUser({ username: 'staff', displayName: 'Staff', role: 'staff' });
    const token = await loginToken(app, { username: 'staff', password: 'pass1234' });
    const t1 = await makeTrainer();
    const ok = await request(app).get(`/api/trainers/${t1}/commission`).set(auth(token));
    expect(ok.status).toBe(200);
    expect(ok.body.total).toBe(0);
    expect((await request(app).get('/api/trainers/9999/commission').set(auth(token))).status).toBe(404);
    const bad = await request(app).get(`/api/trainers/${t1}/commission?from=2026-11-10&to=2026-11-01`).set(auth(token));
    expect(bad.status).toBe(400);
    expect((await request(app).get(`/api/trainers/${t1}/commission`)).status).toBe(401);
  });

  it('keeps old commission with the old trainer after a trainer change', async () => {
    const t1 = await makeTrainer({ name: 'Coach Ali' });
    const t2 = await makeTrainer({ name: 'Coach Sara' });
    const a = await member('A', t1);
    await collectFee(a, {}, owner, '2026-11-05');
    await updateMember(a, { trainerId: t2 }, owner.id);
    const list = await listTrainers('2026-11-20');
    expect(list.find((t) => t.id === t1).commissionMonth).toBe(200);
    expect(list.find((t) => t.id === t2).commissionMonth).toBe(0);
    const old = await trainerCommission(t1, {}, '2026-11-20');
    expect(old.payments).toHaveLength(1);
    expect(old.members).toHaveLength(0);
    expect((await trainerCommission(t2, {}, '2026-11-20')).members.map((m) => m.name)).toEqual(['A']);
  });
});
