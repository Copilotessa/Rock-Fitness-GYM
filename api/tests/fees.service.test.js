import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { setSetting } from '../src/modules/settings/settings.service.js';
import {
  quoteFee, collectFee, collectBalance, reversePayment, memberFees, listDue, feeStats,
} from '../src/modules/fees/fees.service.js';
import { deactivateMember, reactivateMember } from '../src/modules/members/lifecycle.service.js';
import { resetDb, makeUser, makeMember, makeTrainer, makeCoupon, cashAccountId, makeBankAccount } from './helpers.js';

const D = '2026-11-20';
let owner;
let staff;

beforeEach(async () => {
  await resetDb();
  const o = await makeUser();
  owner = { id: o.id, role: 'owner' };
  const s = await makeUser({ username: 'staff', displayName: 'Staff', role: 'staff' });
  staff = { id: s.id, role: 'staff' };
});

const newMember = (membership = {}) =>
  makeMember({ member: { status: 'trial', join_date: D }, membership: { admission_fee: 500, monthly_fee: 2000, ...membership } });
const expiryOf = async (id) => (await db('memberships').where({ member_id: id }).first()).expiry_date;
const statusOf = async (id) => (await db('members').where({ id }).first()).status;

describe('collectFee', () => {
  it('first tick: admission + monthly, expiry 30 days from start, ledger credit, audit', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    expect(p).toMatchObject({ kind: 'cycle', admissionFee: 500, amountDue: 2500, paid: 2500, balance: 0, cycleTo: '2026-12-20', reversed: false });
    expect(p.receiptNo).toBe(`R-${String(p.id).padStart(5, '0')}`);
    expect(await expiryOf(id)).toBe('2026-12-20');
    expect(await statusOf(id)).toBe('active');
    const led = await db('ledger_entries');
    expect(led).toHaveLength(1);
    expect(led[0]).toMatchObject({ credit: 2500, debit: 0, account_id: await cashAccountId(), source_type: 'payment', source_id: p.id, entry_date: D });
    expect(await db('audit_log').where({ action: 'fee_collected' })).toHaveLength(1);
  });

  it('second tick follows the cycle even when paid late, with no admission fee', async () => {
    const id = await newMember();
    await collectFee(id, {}, staff, D);
    const p = await collectFee(id, {}, staff, '2026-12-28');
    expect(p).toMatchObject({ admissionFee: 0, amountDue: 2000, cycleTo: '2027-01-19', paid: 2000 });
    expect(await expiryOf(id)).toBe('2027-01-19');
  });

  it('partial payment extends the expiry and leaves an outstanding balance', async () => {
    const id = await newMember();
    const p = await collectFee(id, { paid: 1000 }, staff, D);
    expect(p).toMatchObject({ paid: 1000, balance: 1500, cycleTo: '2026-12-20' });
    expect((await memberFees(id)).outstanding).toBe(1500);
    const credit = await db('ledger_entries').sum({ c: 'credit' }).first();
    expect(Number(credit.c)).toBe(1000);
  });

  it('refuses to collect from a frozen member and writes nothing', async () => {
    const id = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-12-01' } });
    await expect(collectFee(id, {}, staff, D)).rejects.toMatchObject({ code: 'FROZEN' });
    expect(await db('fee_payments')).toHaveLength(0);
    expect(await db('ledger_entries')).toHaveLength(0);
  });

  it('stores the trainer commission on the payment', async () => {
    const trainerId = await makeTrainer();
    const id = await newMember({ admission_fee: 0, trainer_fee: 0, trainer_commission_pct: 10 });
    await db('memberships').where({ member_id: id }).update({ trainer_id: trainerId });
    const p = await collectFee(id, {}, staff, D);
    expect(p.commission).toBe(200);
  });

  it('sends the money to the chosen bank account', async () => {
    const id = await newMember();
    const bank = await makeBankAccount();
    await collectFee(id, { accountId: bank }, staff, D);
    expect((await db('ledger_entries').first()).account_id).toBe(bank);
  });

  it('rejects an overpayment and a zero payment', async () => {
    const id = await newMember();
    await expect(collectFee(id, { paid: 99999 }, staff, D)).rejects.toMatchObject({ code: 'OVERPAID' });
    await expect(collectFee(id, { paid: 0 }, staff, D)).rejects.toMatchObject({ code: 'NOTHING_PAID' });
  });
});

describe('discounts and waivers', () => {
  it('staff cannot give a manual discount above the limit; the owner can', async () => {
    const id = await newMember();
    const input = { discount: { kind: 'percent', value: 50 } };
    await expect(collectFee(id, input, staff, D)).rejects.toMatchObject({ code: 'NEEDS_OWNER_APPROVAL' });
    const p = await collectFee(id, input, owner, D);
    expect(p).toMatchObject({ discount: 1250, amountDue: 1250, paid: 1250 });
    expect((await db('fee_payments').first()).discount_by).toBe(owner.id);
  });

  it('staff may give a small manual discount', async () => {
    const id = await newMember();
    const p = await collectFee(id, { discount: { kind: 'percent', value: 10 } }, staff, D);
    expect(p.discount).toBe(250);
  });

  it('a coupon is allowed for staff and counts one use', async () => {
    const id = await newMember();
    const couponId = await makeCoupon({ code: 'HALF', value: 50, usage_limit: 1 });
    const p = await collectFee(id, { couponCode: 'half' }, staff, D);
    expect(p.discount).toBe(1250);
    expect((await db('coupons').where({ id: couponId }).first()).used_count).toBe(1);
    const other = await newMember();
    await expect(collectFee(other, { couponCode: 'HALF' }, staff, D)).rejects.toMatchObject({ code: 'INVALID_COUPON' });
  });

  it('rejects an expired coupon', async () => {
    const id = await newMember();
    await makeCoupon({ code: 'OLD', expires_on: '2026-01-01' });
    await expect(collectFee(id, { couponCode: 'OLD' }, staff, D)).rejects.toMatchObject({ code: 'INVALID_COUPON' });
  });

  it('adds a late fee after grace; only the owner can waive it', async () => {
    await setSetting('lateFeeFlat', 100);
    await setSetting('lateFeePerDay', 10);
    const id = await makeMember({
      member: { status: 'expired', join_date: '2026-10-10' },
      membership: { start_date: '2026-10-10', expiry_date: '2026-11-10', monthly_fee: 2000, admission_fee: 0 },
    });
    const q = await quoteFee(id, {}, staff, D);
    expect(q).toMatchObject({ daysOver: 10, lateFee: 170, amountDue: 2170, newExpiry: '2026-12-10', firstPayment: false });
    await expect(collectFee(id, { waiveLateFee: true }, staff, D)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const p = await collectFee(id, { waiveLateFee: true }, owner, D);
    expect(p).toMatchObject({ lateFee: 0, lateWaived: 170, amountDue: 2000 });
  });

  it('the owner can waive the remaining balance', async () => {
    const id = await newMember();
    await expect(collectFee(id, { paid: 1000, waiveBalance: true }, staff, D)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const p = await collectFee(id, { paid: 1000, waiveBalance: true }, owner, D);
    expect(p).toMatchObject({ paid: 1000, waived: 1500, balance: 0 });
  });
});

describe('collectFee guards', () => {
  it('rejects a second collect with the same expectedExpiry', async () => {
    const id = await newMember();
    const q = await quoteFee(id, {}, staff, D);
    await collectFee(id, { expectedExpiry: q.currentExpiry }, staff, D);
    await expect(collectFee(id, { expectedExpiry: q.currentExpiry }, staff, D))
      .rejects.toMatchObject({ status: 409, code: 'STALE_QUOTE', message: "This member's fee was just updated. Reload and try again." });
    expect(await db('fee_payments')).toHaveLength(1);
  });

  it('allows paying 0 when a 100% discount makes the amount due 0', async () => {
    const id = await newMember();
    const p = await collectFee(id, { paid: 0, discount: { kind: 'percent', value: 100 } }, owner, D);
    expect(p).toMatchObject({ amountDue: 0, paid: 0, balance: 0 });
    expect(await expiryOf(id)).toBe('2026-12-20');
    await expect(collectFee(await newMember(), { paid: 0 }, staff, D)).rejects.toMatchObject({ code: 'NOTHING_PAID' });
  });

  it('totalDue ignores members who are not yet due', async () => {
    const id = await newMember();
    await collectFee(id, {}, staff, D);
    await newMember({ admission_fee: 0 });
    const paidUp = await newMember();
    await collectFee(paidUp, { paid: 1000 }, staff, D);
    const stats = await feeStats(D);
    expect(stats.totalDue).toBe(2000 + 1500);
  });
});

describe('quoteFee', () => {
  it('previews the charge and writes nothing', async () => {
    const id = await newMember();
    const q = await quoteFee(id, {}, staff, D);
    expect(q).toMatchObject({ firstPayment: true, amountDue: 2500, currentExpiry: null, newExpiry: '2026-12-20', outstanding: 0 });
    expect(await db('fee_payments')).toHaveLength(0);
  });
});

describe('collectBalance', () => {
  it('pays down the outstanding balance without touching the expiry', async () => {
    const id = await newMember();
    await collectFee(id, { paid: 1000 }, staff, D);
    const p = await collectBalance(id, { paid: 500 }, staff, D);
    expect(p).toMatchObject({ kind: 'balance', paid: 500, cycleTo: null });
    expect((await memberFees(id)).outstanding).toBe(1000);
    expect(await expiryOf(id)).toBe('2026-12-20');
    await expect(collectBalance(id, { paid: 5000 }, staff, D)).rejects.toMatchObject({ code: 'OVERPAID' });
  });

  it('accrues the trainer commission on the amount received', async () => {
    const trainerId = await makeTrainer();
    const id = await newMember({ admission_fee: 0, trainer_fee: 0, trainer_commission_pct: 10 });
    await db('memberships').where({ member_id: id }).update({ trainer_id: trainerId });
    const first = await collectFee(id, { paid: 1000 }, staff, D);
    const bal = await collectBalance(id, { paid: 500 }, staff, D);
    expect(first.commission).toBe(100);
    expect(bal.commission).toBe(50);
  });
});

describe('reversePayment', () => {
  it('restores the expiry, posts a reversing debit and marks the payment', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    const r = await reversePayment(p.id, { reason: 'Wrong member' }, owner, D);
    expect(r.reversed).toBe(true);
    expect(await expiryOf(id)).toBeNull();
    expect(await statusOf(id)).toBe('trial');
    const led = await db('ledger_entries').orderBy('id');
    expect(led).toHaveLength(2);
    expect(led[1]).toMatchObject({ debit: 2500, credit: 0, source_type: 'payment_reversal', source_id: p.id });
    expect(await db('audit_log').where({ action: 'fee_reversed' })).toHaveLength(1);
    await expect(reversePayment(p.id, {}, owner, D)).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });
  });

  it('is owner only', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    await expect(reversePayment(p.id, {}, staff, D)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('only the latest cycle payment can be reversed', async () => {
    const id = await newMember();
    const first = await collectFee(id, {}, staff, D);
    await collectFee(id, {}, staff, D);
    await expect(reversePayment(first.id, {}, owner, D)).rejects.toMatchObject({ code: 'NOT_LATEST' });
  });

  it('cannot reverse a cycle payment whose balance was already paid down', async () => {
    const id = await newMember();
    const p = await collectFee(id, { paid: 1000 }, staff, D);
    await collectBalance(id, { paid: 1500 }, staff, D);
    await expect(reversePayment(p.id, {}, owner, D)).rejects.toMatchObject({ code: 'BALANCE_SETTLED' });
  });

  it('cannot reverse a payment from a previous membership', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    await deactivateMember(id, owner);
    await reactivateMember(id, owner, D);
    const before = await db('memberships').where({ member_id: id, is_current: 1 }).first();
    await expect(reversePayment(p.id, {}, owner, D)).rejects.toMatchObject({ status: 409 });
    const after = await db('memberships').where({ member_id: id, is_current: 1 }).first();
    expect(after.expiry_date).toBe(before.expiry_date);
    expect((await db('fee_payments').where({ id: p.id }).first()).reversed_at).toBeNull();
  });

  it('gives a coupon use back', async () => {
    const id = await newMember();
    const couponId = await makeCoupon({ code: 'HALF', usage_limit: 1 });
    const p = await collectFee(id, { couponCode: 'HALF' }, staff, D);
    await reversePayment(p.id, {}, owner, D);
    expect((await db('coupons').where({ id: couponId }).first()).used_count).toBe(0);
  });
});

describe('lists and stats', () => {
  it('lists due members, not paid-up ones, and counts today and month totals', async () => {
    const due = await newMember();
    const paid = await newMember();
    await collectFee(paid, {}, staff, D);
    const rows = await listDue(D);
    expect(rows.map((r) => r.member.id)).toEqual([due]);
    expect(rows[0]).toMatchObject({ amountDue: 2500, firstPayment: true, outstanding: 0 });

    const stats = await feeStats(D);
    expect(stats).toMatchObject({ collectedToday: 2500, collectedMonth: 2500, dueCount: 1, totalDue: 2500 });
  });

  it('shows a member with an outstanding balance as due even when paid up', async () => {
    const id = await newMember();
    await collectFee(id, { paid: 1000 }, staff, D);
    const rows = await listDue(D);
    expect(rows.map((r) => r.member.id)).toEqual([id]);
    expect(rows[0].outstanding).toBe(1500);
  });
});
