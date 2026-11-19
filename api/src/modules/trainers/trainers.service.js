import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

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

export async function listTrainers() {
  const rows = await db('trainers as t')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.trainer_id', 't.id').andOnVal('ms.is_current', 1);
    })
    .groupBy('t.id')
    .select('t.*')
    .count({ member_count: 'ms.id' })
    .orderBy('t.name');
  return rows.map(toTrainer);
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
  const used = await db('memberships').where({ trainer_id: id }).first();
  if (used) {
    throw new AppError(409, 'HAS_HISTORY', 'This trainer has members on record. Mark them inactive instead.');
  }
  await db('trainers').where({ id }).del();
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'delete', before });
}
