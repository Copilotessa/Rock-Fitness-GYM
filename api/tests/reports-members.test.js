import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { runReport } from '../src/modules/reports/reports.service.js';
import { collectFee } from '../src/modules/fees/fees.service.js';
import { resetDb, tokenFor, makeUser, makeMember, makePackage, makeTrainer } from './helpers.js';

const app = createApp();
const TODAY = '2026-05-10';
beforeEach(resetDb);

const active = (name, expiry, extra = {}) =>
  makeMember({
    packageId: extra.packageId,
    trainerId: extra.trainerId ?? null,
    member: { name, status: extra.status ?? 'active', join_date: '2026-03-01', phone: extra.phone ?? '0300111' },
    membership: { expiry_date: expiry, monthly_fee: 2000 },
  });

describe('member-list report', () => {
  it('returns one row per member with package and trainer names', async () => {
    const pkg = await makePackage({ name: 'Gold' });
    const trainer = await makeTrainer({ name: 'Coach Sara' });
    await active('Zed', '2026-06-01', { packageId: pkg, trainerId: trainer });
    await active('Amir', '2026-06-01', { packageId: pkg });
    const r = await runReport('member-list', 'staff', {}, TODAY);
    expect(r.title).toBe('Member list');
    expect(r.totals).toBeNull();
    expect(r.columns.map((c) => c.key)).toEqual(['code', 'name', 'phone', 'status', 'package', 'trainer', 'joined', 'expiry']);
    expect(r.rows.map((x) => x.name)).toEqual(['Amir', 'Zed']);
    expect(r.rows[1]).toMatchObject({ package: 'Gold', trainer: 'Coach Sara', status: 'active', joined: '2026-03-01', expiry: '2026-06-01' });
    expect(r.rows[0].trainer).toBe('');
    expect(r.rows[0].code).toMatch(/^RF-/);
  });

  it('filters by status and trainerId', async () => {
    const pkg = await makePackage();
    const t1 = await makeTrainer({ name: 'T1' });
    const t2 = await makeTrainer({ name: 'T2' });
    await active('A', '2026-06-01', { packageId: pkg, trainerId: t1 });
    await active('B', '2026-06-01', { packageId: pkg, trainerId: t2, status: 'expired' });
    expect((await runReport('member-list', 'staff', { status: 'expired' }, TODAY)).rows.map((x) => x.name)).toEqual(['B']);
    expect((await runReport('member-list', 'staff', { trainerId: t1 }, TODAY)).rows.map((x) => x.name)).toEqual(['A']);
  });

  it('returns every member, past the 500-row page size', async () => {
    const pkg = await makePackage();
    const [first] = await db('members').insert({ name: 'seed', gender: 'male', phone: '1', join_date: '2026-01-01' });
    await db('memberships').insert({ member_id: first, package_id: pkg, start_date: '2026-01-01' });
    const rows = Array.from({ length: 519 }, (_, i) => ({ name: `M${String(i).padStart(4, '0')}`, gender: 'male', phone: '1', join_date: '2026-01-01' }));
    await db.batchInsert('members', rows, 200);
    const r = await runReport('member-list', 'staff', {}, TODAY);
    expect(r.rows).toHaveLength(520);
  });

  it('is available to staff over HTTP', async () => {
    const staff = await tokenFor(app, 'staff');
    await active('A', '2026-06-01');
    const res = await request(app).get('/api/reports/member-list').set({ Authorization: `Bearer ${staff}` });
    expect(res.status).toBe(200);
    expect(res.body.report.rows).toHaveLength(1);
    expect(res.body.report.name).toBe('member-list');
  });
});

describe('dues report', () => {
  it('lists a member past expiry with days over and amount due, plus totals', async () => {
    await active('Late', '2026-05-01');
    await active('Fine', '2026-06-20');
    const r = await runReport('dues', 'staff', {}, TODAY);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Late', cycleDate: '2026-05-01', daysOver: 9, amountDue: 2000, outstanding: 0 });
    expect(r.totals).toEqual({ amountDue: 2000, outstanding: 0 });
  });

  it('shows a first payment with no cycle date and sums totals', async () => {
    await makeMember({ member: { name: 'New', status: 'trial', join_date: TODAY }, membership: { admission_fee: 500, monthly_fee: 2000 } });
    await active('Late', '2026-05-05');
    const r = await runReport('dues', 'staff', {}, TODAY);
    const fresh = r.rows.find((x) => x.name === 'New');
    expect(fresh).toMatchObject({ cycleDate: null, daysOver: null, amountDue: 2500 });
    expect(r.totals.amountDue).toBe(4500);
  });

  it('includes outstanding balances from partial payments', async () => {
    const o = await makeUser();
    const id = await makeMember({ member: { name: 'Partial', status: 'trial', join_date: '2026-04-10' }, membership: { admission_fee: 0, monthly_fee: 2000 } });
    await collectFee(id, { paid: 1500 }, { id: o.id, role: 'owner' }, '2026-04-10');
    const r = await runReport('dues', 'staff', {}, '2026-04-20');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Partial', outstanding: 500 });
    expect(r.totals.outstanding).toBe(500);
  });
});

describe('expiring report', () => {
  it('lists members expiring within 7 days and omits ones further out', async () => {
    await active('Soon', '2026-05-12');
    await active('Edge', '2026-05-17');
    await active('Far', '2026-05-30');
    await active('Overdue', '2026-05-01');
    const r = await runReport('expiring', 'staff', {}, TODAY);
    expect(r.rows.map((x) => x.name).sort()).toEqual(['Edge', 'Soon']);
    const soon = r.rows.find((x) => x.name === 'Soon');
    expect(soon).toMatchObject({ cycleDate: '2026-05-12', daysOver: -2, amountDue: 2000 });
    expect(r.totals).toEqual({ amountDue: 4000, outstanding: 0 });
  });

  it('exports dues as xlsx', async () => {
    const staff = await tokenFor(app, 'staff');
    await active('Late', '2026-05-01');
    const res = await request(app).get('/api/reports/dues?format=xlsx').set({ Authorization: `Bearer ${staff}` }).buffer().parse((r, cb) => {
      const c = [];
      r.on('data', (d) => c.push(d));
      r.on('end', () => cb(null, Buffer.concat(c)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('dues.xlsx');
    expect(res.body.length).toBeGreaterThan(100);
  });
});
