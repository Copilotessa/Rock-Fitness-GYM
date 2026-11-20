import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { addDays, todayStr } from '../src/modules/members/lifecycle.js';
import { refreshStatuses, applyPaidPeriod, revertPaidPeriod } from '../src/modules/members/lifecycle.service.js';
import { resetDb, tokenFor, makeMember, makePackage } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const today = todayStr();
const statusOf = async (id) => (await db('members').where({ id }).first()).status;
const expiryOf = async (id) =>
  (await db('memberships').where({ member_id: id, is_current: 1 }).first()).expiry_date;

describe('refreshStatuses', () => {
  it('moves active to grace to expired, leaves frozen and inactive alone', async () => {
    const grace = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-30' } });
    const expired = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-01' } });
    const frozen = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-11-01' } });
    const inactive = await makeMember({ member: { status: 'inactive' }, membership: { expiry_date: '2026-11-01' } });
    const trial = await makeMember({ member: { status: 'trial', join_date: '2026-10-01' } });

    const changed = await refreshStatuses('2026-12-01');

    expect(await statusOf(grace)).toBe('grace');
    expect(await statusOf(expired)).toBe('expired');
    expect(await statusOf(frozen)).toBe('frozen');
    expect(await statusOf(inactive)).toBe('inactive');
    expect(await statusOf(trial)).toBe('expired');
    expect(changed).toBe(3);
  });

  it('is idempotent: a second run changes nothing and keeps frozen/inactive members', async () => {
    const stale = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-01' } });
    const frozen = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-11-01' } });
    expect(await refreshStatuses('2026-12-01')).toBe(1);
    expect(await refreshStatuses('2026-12-01')).toBe(0);
    expect(await statusOf(stale)).toBe('expired');
    expect(await statusOf(frozen)).toBe('frozen');
  });

  it('ends a freeze whose days are up and returns the member to a computed status', async () => {
    const id = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-12-20' } });
    const ms = await db('memberships').where({ member_id: id }).first();
    await db('freezes').insert({ membership_id: ms.id, start_date: '2026-11-01', days: 10 });

    await refreshStatuses('2026-12-01');

    expect(await statusOf(id)).toBe('active');
    const freeze = await db('freezes').where({ membership_id: ms.id }).first();
    expect(freeze.ended_on).toBe('2026-11-11');
  });
});

describe('applyPaidPeriod', () => {
  const run = (id, t = '2026-11-20') => db.transaction((trx) => applyPaidPeriod(trx, id, { today: t }));

  it('first payment: expiry = start date + 30 days, member becomes active', async () => {
    const id = await makeMember({ member: { status: 'trial', join_date: '2026-11-20' } });
    expect(await run(id)).toEqual({ expiryDate: '2026-12-20', expiryBefore: null, status: 'active' });
    expect(await statusOf(id)).toBe('active');
    expect(await db('audit_log').where({ entity: 'member', action: 'renew' })).toHaveLength(1);
  });

  it('later payment extends from the old expiry, not from today', async () => {
    const id = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-25' } });
    expect((await run(id)).expiryDate).toBe('2026-12-25');
  });

  it('a long-lapsed member needs one tick per missed cycle', async () => {
    const id = await makeMember({ member: { status: 'expired' }, membership: { expiry_date: '2026-09-01' } });
    expect(await run(id)).toMatchObject({ expiryDate: '2026-10-01', status: 'expired' });
  });

  it('refuses frozen and inactive members', async () => {
    const frozen = await makeMember({ member: { status: 'frozen' } });
    const inactive = await makeMember({ member: { status: 'inactive' } });
    await expect(run(frozen)).rejects.toMatchObject({ code: 'FROZEN' });
    await expect(run(inactive)).rejects.toMatchObject({ code: 'INACTIVE' });
  });
});

describe('revertPaidPeriod', () => {
  it('restores the old expiry and recomputes the status', async () => {
    const id = await makeMember({ member: { status: 'active', join_date: '2026-11-20' }, membership: { expiry_date: '2026-12-20' } });
    const r = await db.transaction((trx) => revertPaidPeriod(trx, id, null, { today: '2026-11-20' }));
    expect(r).toEqual({ expiryDate: null, status: 'trial' });
    expect(await expiryOf(id)).toBeNull();
    expect(await db('audit_log').where({ action: 'renew_reversed' })).toHaveLength(1);
  });
});

describe('freeze and unfreeze', () => {
  const activeMember = (days = 20) =>
    makeMember({ member: { status: 'active' }, membership: { expiry_date: addDays(today, days) } });

  it('freezes within the yearly limit: status, expiry and freeze row', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await activeMember();
    const res = await request(app).post(`/api/members/${id}/freeze`).set(auth(t)).send({ days: 10, reason: 'Travel' });
    expect(res.status).toBe(200);
    expect(res.body.member.status).toBe('frozen');
    expect(await expiryOf(id)).toBe(addDays(today, 30));
    const freeze = await db('freezes').first();
    expect(freeze).toMatchObject({ days: 10, reason: 'Travel', approved_by: null, ended_on: null });
    expect(await db('audit_log').where({ entity: 'member', action: 'freeze' })).toHaveLength(1);
  });

  it('needs the owner beyond the yearly limit, and records who approved', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const id = await activeMember();
    const denied = await request(app).post(`/api/members/${id}/freeze`).set(auth(staff)).send({ days: 31 });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('NEEDS_OWNER_APPROVAL');

    const ok = await request(app).post(`/api/members/${id}/freeze`).set(auth(owner)).send({ days: 31 });
    expect(ok.status).toBe(200);
    const freeze = await db('freezes').first();
    expect(freeze.approved_by).not.toBeNull();
  });

  it('counts earlier freezes in the last 365 days against the limit', async () => {
    const staff = await tokenFor(app, 'staff');
    const id = await activeMember();
    const ms = await db('memberships').where({ member_id: id }).first();
    await db('freezes').insert({ membership_id: ms.id, start_date: addDays(today, -100), days: 25, ended_on: addDays(today, -75) });
    const res = await request(app).post(`/api/members/${id}/freeze`).set(auth(staff)).send({ days: 10 });
    expect(res.status).toBe(403);
  });

  it('only freezes active or grace members', async () => {
    const t = await tokenFor(app, 'staff');
    const trial = await makeMember({ member: { status: 'trial' } });
    const res = await request(app).post(`/api/members/${trial}/freeze`).set(auth(t)).send({ days: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_FREEZABLE');
  });

  it('validates the days', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await activeMember();
    expect((await request(app).post(`/api/members/${id}/freeze`).set(auth(t)).send({ days: 0 })).status).toBe(400);
  });

  it('unfreezing early gives back the unused days', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: addDays(today, 30) } });
    const ms = await db('memberships').where({ member_id: id }).first();
    await db('freezes').insert({ membership_id: ms.id, start_date: addDays(today, -4), days: 10 });

    const res = await request(app).post(`/api/members/${id}/unfreeze`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.member.status).toBe('active');
    expect(await expiryOf(id)).toBe(addDays(today, 24));
    const freeze = await db('freezes').first();
    expect(freeze).toMatchObject({ days: 4, ended_on: today });
  });

  it('refuses to unfreeze a member who is not frozen', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await activeMember();
    const res = await request(app).post(`/api/members/${id}/unfreeze`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_FROZEN');
  });
});

describe('deactivate and reactivate', () => {
  it('deactivates, then reactivates onto a fresh membership with status expired', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage();
    const id = await makeMember({ packageId: pkg, member: { status: 'active' }, membership: { expiry_date: addDays(today, 5) } });

    const off = await request(app).post(`/api/members/${id}/deactivate`).set(auth(t));
    expect(off.status).toBe(200);
    expect(off.body.member.status).toBe('inactive');
    expect((await request(app).post(`/api/members/${id}/deactivate`).set(auth(t))).status).toBe(409);

    const on = await request(app).post(`/api/members/${id}/reactivate`).set(auth(t));
    expect(on.status).toBe(200);
    expect(on.body.member.status).toBe('expired');
    expect(on.body.member.membership.expiryDate).toBeNull();
    expect(on.body.member.membership.packageId).toBe(pkg);
    const all = await db('memberships').where({ member_id: id });
    expect(all).toHaveLength(2);
    expect(all.filter((m) => m.is_current)).toHaveLength(1);
  });

  it('only reactivates inactive members', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'active' } });
    const res = await request(app).post(`/api/members/${id}/reactivate`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_INACTIVE');
  });

  it('refuses to deactivate a frozen member', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'frozen' } });
    const res = await request(app).post(`/api/members/${id}/deactivate`).set(auth(t));
    expect(res.status).toBe(409);
  });
});

describe('block and unblock', () => {
  it('is owner only, and keeps the underlying status', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const id = await makeMember({ member: { status: 'active' } });

    expect((await request(app).post(`/api/members/${id}/block`).set(auth(staff))).status).toBe(403);

    const blocked = await request(app).post(`/api/members/${id}/block`).set(auth(owner));
    expect(blocked.status).toBe(200);
    expect(blocked.body.member).toMatchObject({ status: 'blocked', lifecycleStatus: 'active', blocked: true });
    expect((await request(app).post(`/api/members/${id}/block`).set(auth(owner))).status).toBe(409);

    expect((await request(app).post(`/api/members/${id}/unblock`).set(auth(staff))).status).toBe(403);
    const open = await request(app).post(`/api/members/${id}/unblock`).set(auth(owner));
    expect(open.body.member).toMatchObject({ status: 'active', blocked: false });
    expect(await db('audit_log').where({ entity: 'member' }).whereIn('action', ['block', 'unblock'])).toHaveLength(2);
  });
});
