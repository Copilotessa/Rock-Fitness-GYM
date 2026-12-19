import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { getSettings } from '../settings/settings.service.js';
import { addDays, diffDays, computeStatus, nextCycleExpiry, todayStr } from './lifecycle.js';
import { getMember } from './members.service.js';
import { queueDeleteCommand } from '../attendance/deviceCommands.service.js';

export async function lockMember(trx, id) {
  const row = await trx('members').where({ id }).forUpdate().first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  return row;
}

function currentMembership(trx, memberId) {
  return trx('memberships as ms')
    .join('packages as p', 'p.id', 'ms.package_id')
    .where({ 'ms.member_id': memberId, 'ms.is_current': 1 })
    .select('ms.*', 'p.period')
    .first();
}

const statusOptions = (member, expiryDate, settings, today) => ({
  expiryDate,
  joinDate: member.join_date,
  today,
  graceDays: settings.graceDays,
  trialDays: settings.trialDays,
});

/**
 * Recompute every member's stored status from today's date and end freezes whose
 * days are up. Run at server start and hourly. Returns how many members changed.
 */
export async function refreshStatuses(today = todayStr()) {
  const settings = await getSettings();
  return db.transaction(async (trx) => {
    const open = await trx('freezes as f')
      .join('memberships as ms', 'ms.id', 'f.membership_id')
      .whereNull('f.ended_on')
      .select('f.id', 'f.start_date', 'f.days', 'ms.member_id');
    for (const f of open) {
      const end = addDays(f.start_date, f.days);
      if (end <= today) {
        await trx('freezes').where({ id: f.id }).update({ ended_on: end });
        await trx('members').where({ id: f.member_id }).update({ status: 'active' });
        await recordAudit(
          { entity: 'member', entityId: f.member_id, action: 'freeze_ended', after: { endedOn: end } },
          trx,
        );
      }
    }

    const rows = await trx('members as m')
      .leftJoin('memberships as ms', function join() {
        this.on('ms.member_id', 'm.id').andOnVal('ms.is_current', 1);
      })
      .whereNotIn('m.status', ['inactive', 'frozen'])
      .select('m.id', 'm.status', 'm.join_date', 'ms.expiry_date');

    let changed = 0;
    for (const r of rows) {
      const next = computeStatus({
        status: r.status,
        ...statusOptions(r, r.expiry_date, settings, today),
      });
      if (next !== r.status) {
        // Guard on the status we read so a concurrent freeze/deactivate/reactivate wins.
        const n = await trx('members').where({ id: r.id, status: r.status }).update({ status: next });
        changed += n;
      }
    }
    return changed;
  });
}

/**
 * A fee for one more package period was paid. Moves the expiry on by the 30-day cycle
 * rule and sets the member's status. Pass the caller's transaction so the payment and
 * the renewal commit together.
 */
export async function applyPaidPeriod(trx, memberId, { today = todayStr(), actorId = null } = {}) {
  const member = await lockMember(trx, memberId);
  if (member.status === 'inactive') throw new AppError(409, 'INACTIVE', 'Reactivate this member first');
  if (member.status === 'frozen') throw new AppError(409, 'FROZEN', 'Unfreeze this member first');
  const ms = await currentMembership(trx, memberId);
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');

  const settings = await getSettings(trx);
  const expiryDate = nextCycleExpiry({
    startDate: ms.start_date,
    currentExpiry: ms.expiry_date,
    period: ms.period,
  });
  await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryDate });
  const status = computeStatus({ status: 'active', ...statusOptions(member, expiryDate, settings, today) });
  await trx('members').where({ id: memberId }).update({ status });
  await recordAudit(
    {
      actorId,
      entity: 'member',
      entityId: memberId,
      action: 'renew',
      before: { expiryDate: ms.expiry_date, status: member.status },
      after: { expiryDate, status },
    },
    trx,
  );
  return { expiryDate, expiryBefore: ms.expiry_date, status };
}

/** Undo applyPaidPeriod when a payment is reversed: put the old expiry back. */
export async function revertPaidPeriod(trx, memberId, expiryBefore, { today = todayStr(), actorId = null } = {}) {
  const member = await lockMember(trx, memberId);
  const ms = await currentMembership(trx, memberId);
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');
  const settings = await getSettings(trx);
  await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryBefore });
  const keep = ['frozen', 'inactive'].includes(member.status) ? member.status : 'active';
  const status = computeStatus({ status: keep, ...statusOptions(member, expiryBefore, settings, today) });
  await trx('members').where({ id: memberId }).update({ status });
  await recordAudit(
    {
      actorId,
      entity: 'member',
      entityId: memberId,
      action: 'renew_reversed',
      before: { expiryDate: ms.expiry_date, status: member.status },
      after: { expiryDate: expiryBefore, status },
    },
    trx,
  );
  return { expiryDate: expiryBefore, status };
}

export async function freezeMember(memberId, { days, reason }, actor, today = todayStr()) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (!['active', 'grace'].includes(member.status)) {
      throw new AppError(409, 'NOT_FREEZABLE', 'Only active members can be frozen');
    }
    const ms = await currentMembership(trx, memberId);
    if (!ms || !ms.expiry_date) {
      throw new AppError(409, 'NO_ACTIVE_PERIOD', 'This member has no paid period to freeze');
    }
    const settings = await getSettings(trx);
    const row = await trx('freezes as f')
      .join('memberships as m2', 'm2.id', 'f.membership_id')
      .where('m2.member_id', memberId)
      .where('f.start_date', '>', addDays(today, -365))
      .sum({ d: 'f.days' })
      .first();
    const used = Number(row.d || 0);
    const overLimit = used + days > settings.freezeDaysPerYear;
    if (overLimit && actor.role !== 'owner') {
      throw new AppError(
        403,
        'NEEDS_OWNER_APPROVAL',
        `Freezes are limited to ${settings.freezeDaysPerYear} days a year. The owner must approve more.`,
      );
    }

    await trx('freezes').insert({
      membership_id: ms.id,
      start_date: today,
      days,
      reason: reason || null,
      approved_by: overLimit ? actor.id : null,
    });
    const expiryDate = addDays(ms.expiry_date, days);
    await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryDate });
    await trx('members').where({ id: memberId }).update({ status: 'frozen' });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'freeze',
        before: { status: member.status, expiryDate: ms.expiry_date },
        after: { status: 'frozen', expiryDate, days, reason: reason || null, approvedByOwner: overLimit },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export async function unfreezeMember(memberId, actor, today = todayStr()) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (member.status !== 'frozen') throw new AppError(409, 'NOT_FROZEN', 'This member is not frozen');
    const freeze = await trx('freezes as f')
      .join('memberships as ms', 'ms.id', 'f.membership_id')
      .where('ms.member_id', memberId)
      .whereNull('f.ended_on')
      .orderBy('f.id', 'desc')
      .select('f.*')
      .first();
    const ms = await currentMembership(trx, memberId);

    const elapsed = freeze
      ? Math.min(Math.max(diffDays(today, freeze.start_date), 0), freeze.days)
      : 0;
    const unused = freeze ? freeze.days - elapsed : 0;
    const expiryDate = ms?.expiry_date ? addDays(ms.expiry_date, -unused) : null;

    if (freeze) await trx('freezes').where({ id: freeze.id }).update({ ended_on: today, days: elapsed });
    if (ms) await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryDate });

    const settings = await getSettings(trx);
    const status = computeStatus({ status: 'active', ...statusOptions(member, expiryDate, settings, today) });
    await trx('members').where({ id: memberId }).update({ status });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'unfreeze',
        before: { status: 'frozen', expiryDate: ms?.expiry_date ?? null },
        after: { status, expiryDate, unusedDaysReturned: unused },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export async function deactivateMember(memberId, actor) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (member.status === 'inactive') throw new AppError(409, 'ALREADY_INACTIVE', 'Already inactive');
    if (member.status === 'frozen') throw new AppError(409, 'FROZEN', 'Unfreeze this member first');
    await trx('members').where({ id: memberId }).update({ status: 'inactive' });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'deactivate',
        before: { status: member.status },
        after: { status: 'inactive' },
      },
      trx,
    );
  });
  // Runs after the status-change transaction commits (its own transaction,
  // run separately to avoid locking the same members row twice at once).
  await queueDeleteCommand(memberId);
  return getMember(memberId);
}

export async function reactivateMember(memberId, actor, today = todayStr()) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (member.status !== 'inactive') throw new AppError(409, 'NOT_INACTIVE', 'This member is not inactive');
    const old = await currentMembership(trx, memberId);
    if (!old) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership to restart');

    await trx('memberships').where({ id: old.id }).update({ is_current: 0 });
    await trx('memberships').insert({
      member_id: memberId,
      package_id: old.package_id,
      trainer_id: old.trainer_id,
      admission_fee: 0,
      monthly_fee: old.monthly_fee,
      trainer_fee: old.trainer_fee,
      trainer_commission_pct: old.trainer_commission_pct,
      start_date: today,
    });
    await trx('members').where({ id: memberId }).update({ status: 'expired' });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'reactivate',
        before: { status: 'inactive' },
        after: { status: 'expired', newMembershipFrom: today },
      },
      trx,
    );
  });
  return getMember(memberId);
}

async function setBlocked(memberId, actor, blocked) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (!!member.blocked === blocked) {
      throw new AppError(409, blocked ? 'ALREADY_BLOCKED' : 'NOT_BLOCKED', blocked ? 'Already blocked' : 'This member is not blocked');
    }
    await trx('members').where({ id: memberId }).update({ blocked });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: blocked ? 'block' : 'unblock',
        before: { blocked: !blocked },
        after: { blocked },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export const blockMember = (memberId, actor) => setBlocked(memberId, actor, true);
export const unblockMember = (memberId, actor) => setBlocked(memberId, actor, false);
