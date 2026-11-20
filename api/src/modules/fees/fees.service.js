import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { getSettings } from '../settings/settings.service.js';
import { diffDays, nextCycleExpiry, todayStr } from '../members/lifecycle.js';
import { applyPaidPeriod, revertPaidPeriod, lockMember } from '../members/lifecycle.service.js';
import { memberQuery, toMember, getMember } from '../members/members.service.js';
import { postEntry } from '../accounts/ledger.service.js';
import { resolveAccountId } from '../accounts/accounts.service.js';
import { resolveCoupon, useCoupon, releaseCoupon } from './coupons.service.js';
import { computeCharge, commissionFor, round2, receiptNo } from './fees.js';

function requireOwner(actor) {
  if (actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'Only the owner can do this');
}

export function toPayment(r) {
  return {
    id: r.id,
    receiptNo: receiptNo(r.id),
    memberId: r.member_id,
    memberName: r.member_name,
    memberCode: r.member_code,
    kind: r.kind,
    paidOn: r.paid_on,
    cycleTo: r.cycle_to,
    admissionFee: r.admission_fee,
    baseFee: r.base_fee,
    trainerFee: r.trainer_fee,
    discount: r.discount,
    lateFee: r.late_fee,
    lateWaived: r.late_waived,
    amountDue: r.amount_due,
    paid: r.paid,
    waived: r.waived,
    balance: r.balance,
    commission: r.commission,
    accountId: r.account_id,
    accountName: r.account_name,
    receivedBy: r.received_by_name,
    note: r.note,
    reversed: !!r.reversed_at,
    reversedAt: r.reversed_at,
    reverseReason: r.reverse_reason,
  };
}

function paymentQuery(trx = db) {
  return trx('fee_payments as fp')
    .join('members as m', 'm.id', 'fp.member_id')
    .join('accounts as a', 'a.id', 'fp.account_id')
    .join('users as u', 'u.id', 'fp.received_by')
    .select(
      'fp.*',
      'm.name as member_name',
      'm.member_code',
      'a.name as account_name',
      'u.display_name as received_by_name',
    );
}

export async function getPayment(id, trx = db) {
  const row = await paymentQuery(trx).where('fp.id', id).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
  return toPayment(row);
}

/** Outstanding balance: shortfalls on cycle payments minus later balance payments. */
async function outstandingFor(trx, memberId) {
  const cyc = await trx('fee_payments').where({ member_id: memberId, kind: 'cycle' }).whereNull('reversed_at').sum({ b: 'balance' }).first();
  const bal = await trx('fee_payments').where({ member_id: memberId, kind: 'balance' }).whereNull('reversed_at').sum({ p: 'paid' }).first();
  return round2(Number(cyc.b || 0) - Number(bal.p || 0));
}

async function outstandingByMember() {
  const cyc = await db('fee_payments').where({ kind: 'cycle' }).whereNull('reversed_at').groupBy('member_id').select('member_id').sum({ b: 'balance' });
  const bal = await db('fee_payments').where({ kind: 'balance' }).whereNull('reversed_at').groupBy('member_id').select('member_id').sum({ p: 'paid' });
  const map = new Map();
  for (const r of cyc) map.set(r.member_id, Number(r.b));
  for (const r of bal) map.set(r.member_id, round2((map.get(r.member_id) || 0) - Number(r.p)));
  return map;
}

/** Membership and settings a charge is computed from. Locks the member row. */
async function chargeContext(trx, memberId, today) {
  const member = await trx('members').where({ id: memberId }).forUpdate().first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  const ms = await trx('memberships as ms')
    .join('packages as p', 'p.id', 'ms.package_id')
    .where({ 'ms.member_id': memberId, 'ms.is_current': 1 })
    .select('ms.*', 'p.period')
    .first();
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');
  const settings = await getSettings(trx);
  return {
    member,
    ms,
    settings,
    firstPayment: !ms.expiry_date,
    daysOver: ms.expiry_date ? diffDays(today, ms.expiry_date) : 0,
  };
}

/** Work out the discount for this payment and enforce who may give it. */
async function resolveDiscount(trx, input, subtotal, settings, actor, today) {
  if (input.discount && input.couponCode) {
    throw new AppError(400, 'ONE_DISCOUNT', 'Use either a coupon or a manual discount, not both');
  }
  if (input.couponCode) {
    const coupon = await resolveCoupon(trx, input.couponCode, today);
    return { discount: { kind: coupon.type, value: coupon.value }, couponId: coupon.id };
  }
  if (input.discount) {
    if (actor.role !== 'owner') {
      const pct = input.discount.kind === 'percent' ? input.discount.value : (input.discount.value / subtotal) * 100;
      if (pct > settings.staffDiscountPct) {
        throw new AppError(
          403,
          'NEEDS_OWNER_APPROVAL',
          `Staff can give up to ${settings.staffDiscountPct}% off. The owner must approve more.`,
        );
      }
    }
    return { discount: input.discount, couponId: null };
  }
  return { discount: null, couponId: null };
}

async function buildCharge(trx, memberId, input, actor, today) {
  const ctx = await chargeContext(trx, memberId, today);
  if (input.waiveLateFee) requireOwner(actor);
  const fees = { admissionFee: ctx.ms.admission_fee, monthlyFee: ctx.ms.monthly_fee, trainerFee: ctx.ms.trainer_fee };
  const flat = { firstPayment: ctx.firstPayment, fees, daysOver: ctx.daysOver, settings: ctx.settings };
  const { subtotal } = computeCharge(flat);
  const { discount, couponId } = await resolveDiscount(trx, input, subtotal, ctx.settings, actor, today);
  const charge = computeCharge({ ...flat, discount, waiveLateFee: !!input.waiveLateFee });
  return { ...ctx, charge, discount, couponId };
}

/** Preview what a tick would charge. Writes nothing. */
export async function quoteFee(memberId, input, actor, today = todayStr()) {
  return db.transaction(async (trx) => {
    const b = await buildCharge(trx, memberId, input, actor, today);
    const period = b.ms.period;
    return {
      firstPayment: b.firstPayment,
      daysOver: b.daysOver,
      ...b.charge,
      outstanding: await outstandingFor(trx, memberId),
      currentExpiry: b.ms.expiry_date,
      newExpiry: nextCycleExpiry({ startDate: b.ms.start_date, currentExpiry: b.ms.expiry_date, period }),
    };
  });
}

/** Tick a member's fee as paid. Payment, ledger entry, renewal and audit commit together. */
export async function collectFee(memberId, input, actor, today = todayStr()) {
  const id = await db.transaction(async (trx) => {
    const b = await buildCharge(trx, memberId, input, actor, today);
    const { charge } = b;
    if (input.expectedExpiry !== undefined && input.expectedExpiry !== (b.ms.expiry_date ?? null)) {
      throw new AppError(409, 'STALE_QUOTE', "This member's fee was just updated. Reload and try again.");
    }
    const paid = round2(input.paid ?? charge.amountDue);
    if (paid > charge.amountDue) throw new AppError(400, 'OVERPAID', `The amount due is ${charge.amountDue}`);
    if (paid <= 0 && charge.amountDue > 0 && !input.waiveBalance) throw new AppError(400, 'NOTHING_PAID', 'Enter the amount received');
    let waived = 0;
    let balance = round2(charge.amountDue - paid);
    if (input.waiveBalance) {
      requireOwner(actor);
      waived = balance;
      balance = 0;
    }
    const accountId = await resolveAccountId(trx, input.accountId);

    const renewal = await applyPaidPeriod(trx, memberId, { today, actorId: actor.id });
    if (b.couponId) await useCoupon(trx, b.couponId);

    const [paymentId] = await trx('fee_payments').insert({
      member_id: memberId,
      membership_id: b.ms.id,
      kind: 'cycle',
      paid_on: today,
      cycle_to: renewal.expiryDate,
      expiry_before: renewal.expiryBefore,
      admission_fee: charge.admissionFee,
      base_fee: charge.baseFee,
      trainer_fee: charge.trainerFee,
      discount: charge.discount,
      coupon_id: b.couponId,
      discount_by: charge.discount > 0 ? actor.id : null,
      late_fee: charge.lateFee,
      late_waived: charge.lateWaived,
      amount_due: charge.amountDue,
      paid,
      waived,
      balance,
      trainer_id: b.ms.trainer_id ?? null,
      commission: b.ms.trainer_id ? commissionFor(paid, b.ms.trainer_commission_pct) : 0,
      account_id: accountId,
      received_by: actor.id,
      note: input.note ?? null,
    });
    if (paid > 0) {
      await postEntry(trx, {
        accountId,
        date: today,
        credit: paid,
        description: `Fee ${receiptNo(paymentId)} from ${b.member.member_code} ${b.member.name}`,
        sourceType: 'payment',
        sourceId: paymentId,
        userId: actor.id,
      });
    }
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'fee_collected',
        after: { receiptNo: receiptNo(paymentId), amountDue: charge.amountDue, paid, balance, waived, cycleTo: renewal.expiryDate },
      },
      trx,
    );
    return paymentId;
  });
  return getPayment(id);
}

/** Collect part or all of a member's outstanding balance. Never changes the expiry. */
export async function collectBalance(memberId, input, actor, today = todayStr()) {
  const id = await db.transaction(async (trx) => {
    const ctx = await chargeContext(trx, memberId, today);
    const outstanding = await outstandingFor(trx, memberId);
    const paid = round2(input.paid ?? outstanding);
    if (outstanding <= 0) throw new AppError(409, 'NO_BALANCE', 'This member has no outstanding balance');
    if (paid <= 0) throw new AppError(400, 'NOTHING_PAID', 'Enter the amount received');
    if (paid > outstanding) throw new AppError(400, 'OVERPAID', `The outstanding balance is ${outstanding}`);
    const accountId = await resolveAccountId(trx, input.accountId);
    const [paymentId] = await trx('fee_payments').insert({
      member_id: memberId,
      membership_id: ctx.ms.id,
      kind: 'balance',
      paid_on: today,
      amount_due: paid,
      paid,
      trainer_id: ctx.ms.trainer_id ?? null,
      commission: ctx.ms.trainer_id ? commissionFor(paid, ctx.ms.trainer_commission_pct) : 0,
      account_id: accountId,
      received_by: actor.id,
      note: input.note ?? null,
    });
    await postEntry(trx, {
      accountId,
      date: today,
      credit: paid,
      description: `Balance${receiptNo(paymentId)} from ${ctx.member.member_code} ${ctx.member.name}`,
      sourceType: 'payment',
      sourceId: paymentId,
      userId: actor.id,
    });
    await recordAudit(
      { actorId: actor.id, entity: 'member', entityId: memberId, action: 'balance_collected', after: { receiptNo: receiptNo(paymentId), paid } },
      trx,
    );
    return paymentId;
  });
  return getPayment(id);
}

/** Owner only. Undo a payment with a reversing ledger entry. Nothing is deleted. */
export async function reversePayment(paymentId, { reason } = {}, actor, today = todayStr()) {
  requireOwner(actor);
  await db.transaction(async (trx) => {
    const head = await trx('fee_payments').where({ id: paymentId }).first();
    if (!head) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
    await lockMember(trx, head.member_id);
    const p = await trx('fee_payments').where({ id: paymentId }).forUpdate().first();
    if (p.reversed_at) throw new AppError(409, 'ALREADY_REVERSED', 'This payment was already reversed');

    if (p.kind === 'cycle') {
      const later = await trx('fee_payments')
        .where({ member_id: p.member_id, kind: 'cycle' })
        .whereNull('reversed_at')
        .where('id', '>', p.id)
        .first();
      if (later) throw new AppError(409, 'NOT_LATEST', 'Reverse the member\'s newer payments first');
      const ms = await trx('memberships').where({ id: p.membership_id }).first();
      if (!ms || !ms.is_current) {
        throw new AppError(409, 'OLD_MEMBERSHIP', 'This payment belongs to a previous membership, so it cannot be reversed');
      }
      if (ms.expiry_date !== p.cycle_to) {
        throw new AppError(409, 'EXPIRY_CHANGED', 'The expiry changed after this payment (for example a freeze), so it cannot be reversed');
      }
      if (p.balance > 0 && (await outstandingFor(trx, p.member_id)) - Number(p.balance) < 0) {
        throw new AppError(409, 'BALANCE_SETTLED', 'Reverse the balance payments for this fee first');
      }
      await revertPaidPeriod(trx, p.member_id, p.expiry_before, { today, actorId: actor.id });
      if (p.coupon_id) await releaseCoupon(trx, p.coupon_id);
    }

    await trx('fee_payments').where({ id: p.id }).update({
      reversed_at: trx.fn.now(),
      reversed_by: actor.id,
      reverse_reason: reason ?? null,
    });
    if (Number(p.paid) > 0) {
      await postEntry(trx, {
        accountId: p.account_id,
        date: today,
        debit: p.paid,
        description: `Reversal of ${receiptNo(p.id)}${reason ? `: ${reason}` : ''}`,
        sourceType: 'payment_reversal',
        sourceId: p.id,
        userId: actor.id,
      });
    }
    await recordAudit(
      { actorId: actor.id, entity: 'member', entityId: p.member_id, action: 'fee_reversed', after: { receiptNo: receiptNo(p.id), paid: p.paid, reason: reason ?? null } },
      trx,
    );
  });
  return getPayment(paymentId);
}

export async function listPayments({ memberId, from, to, limit = 100, excludeReversed = false } = {}) {
  const q = paymentQuery().orderBy('fp.id', 'desc').limit(Math.min(Number(limit) || 100, 500));
  if (excludeReversed) q.whereNull('fp.reversed_at');
  if (memberId) q.where('fp.member_id', memberId);
  if (from) q.where('fp.paid_on', '>=', from);
  if (to) q.where('fp.paid_on', '<=', to);
  return (await q).map(toPayment);
}

export async function memberFees(memberId) {
  await getMember(memberId);
  const trx = db;
  const payments = await listPayments({ memberId, limit: 200 });
  return { outstanding: await outstandingFor(trx, memberId), payments };
}

async function dueMembers(today) {
  const settings = await getSettings();
  const rows = await memberQuery().whereNotIn('m.status', ['inactive', 'frozen']).whereNotNull('ms.id');
  const owed = await outstandingByMember();
  return rows.map((r) => {
    const fees = { admissionFee: r.admission_fee, monthlyFee: r.monthly_fee, trainerFee: r.trainer_fee };
    const firstPayment = !r.expiry_date;
    const daysOver = r.expiry_date ? diffDays(today, r.expiry_date) : 0;
    const charge = computeCharge({ firstPayment, fees, daysOver, settings });
    return {
      member: toMember(r, today),
      amountDue: charge.amountDue,
      lateFee: charge.lateFee,
      outstanding: owed.get(r.id) || 0,
      daysOver,
      firstPayment,
    };
  });
}

/** Members whose cycle date has arrived (or who have never paid), plus anyone with a balance. */
export async function listDue(today = todayStr()) {
  const all = await dueMembers(today);
  return all
    .filter((d) => d.firstPayment || d.daysOver >= 0 || d.outstanding > 0)
    .sort((a, b) => b.daysOver - a.daysOver || a.member.name.localeCompare(b.member.name));
}

export async function listExpiring(today = todayStr(), days = 7) {
  const all = await dueMembers(today);
  return all
    .filter((d) => !d.firstPayment && d.daysOver < 0 && d.daysOver >= -days)
    .sort((a, b) => b.daysOver - a.daysOver);
}

export async function feeStats(today = todayStr()) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const sumPaid = async (from, to) => {
    const r = await db('fee_payments').whereNull('reversed_at').where('paid_on', '>=', from).where('paid_on', '<=', to).sum({ p: 'paid' }).first();
    return round2(Number(r.p || 0));
  };
  const due = await listDue(today);
  return {
    collectedToday: await sumPaid(today, today),
    collectedMonth: await sumPaid(monthStart, today),
    dueCount: due.length,
    totalDue: round2(due.reduce((s, d) => s + (d.firstPayment || d.daysOver >= 0 ? d.amountDue : 0) + d.outstanding, 0)),
    expiringSoon: (await listExpiring(today)).length,
  };
}
