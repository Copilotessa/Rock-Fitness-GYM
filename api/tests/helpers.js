import request from 'supertest';
import { db } from '../src/db/connection.js';
import { createUser } from '../src/modules/auth/auth.service.js';
import { resetLoginLimiter } from '../src/modules/auth/loginLimiter.js';

export async function resetDb() {
  resetLoginLimiter();
  await db('attendance').del();
  await db('ledger_entries').del();
  await db('expenses').del();
  await db('expense_heads').del();
  await db('fee_payments').del();
  await db('coupons').del();
  await db('accounts').del();
  await db('accounts').insert({ name: 'Cash book', type: 'cash' });
  await db('notes').del();
  await db('freezes').del();
  await db('memberships').del();
  await db('members').del();
  await db('packages').del();
  await db('trainers').del();
  await db('settings').del();
  await db('audit_log').del();
  await db('users').del();
}

export async function makeUser(overrides = {}) {
  const user = {
    username: 'owner',
    displayName: 'Owner',
    password: 'pass1234',
    role: 'owner',
    ...overrides,
  };
  const id = await createUser(user);
  return { id, ...user };
}

export async function loginToken(app, { username, password }) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  return res.body.token;
}

/** Create a user with the given role and return a login token for them. */
export async function tokenFor(app, role = 'owner') {
  const user = await makeUser({ username: role, displayName: role, role });
  return loginToken(app, user);
}

export async function makePackage(overrides = {}) {
  const [id] = await db('packages').insert({
    name: 'Monthly',
    gender: 'any',
    period: 'monthly',
    price: 2000,
    ...overrides,
  });
  return id;
}

export async function makeTrainer(overrides = {}) {
  const [id] = await db('trainers').insert({ name: 'Coach Ali', ...overrides });
  return id;
}

/** Insert a member plus a current membership directly (no API). Returns the member id. */
export async function makeMember({ packageId, trainerId = null, member = {}, membership = {} } = {}) {
  const pkg = packageId ?? (await makePackage());
  const [id] = await db('members').insert({
    name: 'Test Member',
    gender: 'male',
    phone: '03001234567',
    join_date: '2026-11-20',
    ...member,
  });
  await db('members').where({ id }).update({ member_code: `RF-${String(id).padStart(4, '0')}` });
  await db('memberships').insert({
    member_id: id,
    package_id: pkg,
    trainer_id: trainerId,
    start_date: member.join_date ?? '2026-11-20',
    monthly_fee: 2000,
    ...membership,
  });
  return id;
}

export async function cashAccountId() {
  return (await db('accounts').where({ type: 'cash' }).first()).id;
}

export async function makeBankAccount(overrides = {}) {
  const [id] = await db('accounts').insert({ name: 'HBL Current', type: 'bank', opening_balance: 0, ...overrides });
  return id;
}

export async function makeCoupon(overrides = {}) {
  const [id] = await db('coupons').insert({ code: 'HALF', type: 'percent', value: 50, ...overrides });
  return id;
}

export async function makeHead(name = 'Rent') {
  const [id] = await db('expense_heads').insert({ name });
  return id;
}

export async function makeAttendance(overrides = {}) {
  const [id] = await db('attendance').insert({
    member_id: null,
    device_user_id: 1,
    checked_in_at: new Date(),
    member_status_at_checkin: 'unknown',
    ...overrides,
  });
  return id;
}
