import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

const toPackage = (r) => ({
  id: r.id,
  name: r.name,
  gender: r.gender,
  period: r.period,
  price: r.price,
  active: !!r.active,
  ...(r.member_count !== undefined ? { memberCount: Number(r.member_count) } : {}),
});

const toColumns = (input) => {
  const cols = {};
  for (const k of ['name', 'gender', 'period', 'price', 'active']) {
    if (input[k] !== undefined) cols[k] = input[k];
  }
  return cols;
};

export async function listPackages() {
  const rows = await db('packages as p')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.package_id', 'p.id').andOnVal('ms.is_current', 1);
    })
    .groupBy('p.id')
    .select('p.*')
    .count({ member_count: 'ms.id' })
    .orderBy('p.name');
  return rows.map(toPackage);
}

export async function getPackage(id) {
  const row = await db('packages').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Package not found');
  return toPackage(row);
}

export async function createPackage(input, actorId) {
  const [id] = await db('packages').insert(toColumns(input));
  const created = await getPackage(id);
  await recordAudit({ actorId, entity: 'package', entityId: id, action: 'create', after: created });
  return created;
}

export async function updatePackage(id, input, actorId) {
  const before = await getPackage(id);
  const cols = toColumns(input);
  if (Object.keys(cols).length) await db('packages').where({ id }).update(cols);
  const after = await getPackage(id);
  await recordAudit({ actorId, entity: 'package', entityId: id, action: 'update', before, after });
  return after;
}

export async function deletePackage(id, actorId) {
  const before = await getPackage(id);
  const used = await db('memberships').where({ package_id: id }).first();
  if (used) {
    throw new AppError(409, 'HAS_HISTORY', 'This package has members on record. Deactivate it instead.');
  }
  await db('packages').where({ id }).del();
  await recordAudit({ actorId, entity: 'package', entityId: id, action: 'delete', before });
}
