import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { todayStr } from '../members/lifecycle.js';
import { receiptNo, round2 } from '../fees/fees.js';
import { commissionRows } from '../reports/definitions/trainer-commission.js';

const toTrainer = (r) => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  isPersonalTrainer: !!r.is_personal_trainer,
  isGymTrainer: !!r.is_gym_trainer,
  status: r.status,
  ...(r.member_count !== undefined ? { memberCount: Number(r.member_count) } : {}),
});

const toColumns = (input) => {
  const cols = {};
  if (input.name !== undefined) cols.name = input.name;
  if (input.phone !== undefined) cols.phone = input.phone;
  if (input.isPersonalTrainer !== undefined) cols.is_personal_trainer = input.isPersonalTrainer;
  if (input.isGymTrainer !== undefined) cols.is_gym_trainer = input.isGymTrainer;
  if (input.status !== undefined) cols.status = input.status;
  return cols;
};

/** includeCommission is for owners only: staff must not see what trainers earn. */
export async function listTrainers(today = todayStr(), { includeCommission = true } = {}) {
  const rows = await db('trainers as t')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.trainer_id', 't.id').andOnVal('ms.is_current', 1);
    })
    .groupBy('t.id')
    .select('t.*')
    .count({ member_count: 'ms.id' })
    .orderBy('t.name');
  if (!includeCommission) return rows.map(toTrainer);
  const commission = new Map(
    (await commissionRows({ from: `${today.slice(0, 7)}-01`, to: today })).map((r) => [r.trainerId, r.commission]),
  );
  return rows.map((r) => ({ ...toTrainer(r), commissionMonth: commission.get(r.id) ?? 0 }));
}

/** A trainer's commission-earning payments in a range (default this month) and current members. */
export async function trainerCommission(id, { from, to } = {}, today = todayStr()) {
  const trainer = await getTrainer(id);
  const start = from ?? `${today.slice(0, 7)}-01`;
  const end = to ?? today;
  const payments = (
    await db('fee_payments as p')
      .join('members as m', 'm.id', 'p.member_id')
      .where('p.trainer_id', id)
      .whereNull('p.reversed_at')
      .whereBetween('p.paid_on', [start, end])
      .orderBy('p.id', 'desc')
      .select('p.id', 'p.paid_on', 'p.member_id', 'm.name as member_name', 'p.kind', 'p.paid', 'p.commission')
  ).map((r) => ({
    id: r.id,
    receiptNo: receiptNo(r.id),
    paidOn: r.paid_on,
    memberId: r.member_id,
    memberName: r.member_name,
    kind: r.kind,
    paid: Number(r.paid),
    commission: Number(r.commission),
  }));
  const members = (
    await db('memberships as ms')
      .join('members as m', 'm.id', 'ms.member_id')
      .where({ 'ms.trainer_id': id, 'ms.is_current': 1 })
      .orderBy('m.name')
      .select('m.id', 'm.name', 'm.member_code', 'm.status')
  ).map((r) => ({ id: r.id, name: r.name, code: r.member_code, status: r.status }));
  return {
    trainer,
    total: round2(payments.reduce((s, p) => s + p.commission, 0)),
    payments,
    members,
  };
}

export async function getTrainer(id) {
  const row = await db('trainers').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Trainer not found');
  return toTrainer(row);
}

export async function createTrainer(input, actorId) {
  const [id] = await db('trainers').insert(toColumns(input));
  const created = await getTrainer(id);
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'create', after: created });
  return created;
}

export async function updateTrainer(id, input, actorId) {
  const before = await getTrainer(id);
  const cols = toColumns(input);
  if (Object.keys(cols).length) await db('trainers').where({ id }).update(cols);
  const after = await getTrainer(id);
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'update', before, after });
  return after;
}

export async function deleteTrainer(id, actorId) {
  const before = await getTrainer(id);
  const used =
    (await db('memberships').where({ trainer_id: id }).first()) ||
    (await db('fee_payments').where({ trainer_id: id }).first());
  if (used) {
    throw new AppError(409, 'HAS_HISTORY', 'This trainer has members on record. Mark them inactive instead.');
  }
  await db('trainers').where({ id }).del();
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'delete', before });
}
