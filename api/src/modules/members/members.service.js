import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { todayStr, diffDays } from './lifecycle.js';

export const STATUSES = ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive'];

export function memberQuery(trx = db) {
  return trx('members as m')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.member_id', 'm.id').andOnVal('ms.is_current', 1);
    })
    .leftJoin('packages as p', 'p.id', 'ms.package_id')
    .leftJoin('trainers as t', 't.id', 'ms.trainer_id')
    .select(
      'm.*',
      'ms.id as membership_id',
      'ms.package_id',
      'ms.trainer_id',
      'ms.start_date',
      'ms.expiry_date',
      'ms.admission_fee',
      'ms.monthly_fee',
      'ms.trainer_fee',
      'ms.trainer_commission_pct',
      'p.name as package_name',
      'p.period as package_period',
      't.name as trainer_name',
    );
}

export function toMember(r, today = todayStr()) {
  return {
    id: r.id,
    memberCode: r.member_code,
    name: r.name,
    relativeName: r.relative_name,
    gender: r.gender,
    phone: r.phone,
    nic: r.nic,
    address: r.address,
    heightCm: r.height_cm,
    weightKg: r.weight_kg,
    photoPath: r.photo_path,
    status: r.blocked ? 'blocked' : r.status,
    lifecycleStatus: r.status,
    blocked: !!r.blocked,
    joinDate: r.join_date,
    deviceUserId: r.device_user_id,
    membership: r.membership_id
      ? {
          id: r.membership_id,
          packageId: r.package_id,
          packageName: r.package_name,
          packagePeriod: r.package_period,
          trainerId: r.trainer_id,
          trainerName: r.trainer_name,
          admissionFee: r.admission_fee,
          monthlyFee: r.monthly_fee,
          trainerFee: r.trainer_fee,
          trainerCommissionPct: r.trainer_commission_pct,
          startDate: r.start_date,
          expiryDate: r.expiry_date,
          daysLeft: r.expiry_date ? diffDays(r.expiry_date, today) : null,
        }
      : null,
  };
}

export async function getMember(id, trx = db) {
  const row = await memberQuery(trx).where('m.id', id).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  return toMember(row);
}

async function assertUsablePackage(trx, packageId, gender) {
  const pkg = await trx('packages').where({ id: packageId }).first();
  if (!pkg || !pkg.active) {
    throw new AppError(400, 'INVALID_PACKAGE', 'Choose an active package');
  }
  if (pkg.gender !== 'any' && pkg.gender !== gender) {
    throw new AppError(400, 'PACKAGE_GENDER', `This package is for ${pkg.gender} members only`);
  }
  return pkg;
}

async function assertUsableTrainer(trx, trainerId) {
  if (!trainerId) return;
  const trainer = await trx('trainers').where({ id: trainerId }).first();
  if (!trainer || trainer.status !== 'active') {
    throw new AppError(400, 'INVALID_TRAINER', 'Choose an active trainer');
  }
}

export async function createMember(input, actorId) {
  const today = todayStr();
  const id = await db.transaction(async (trx) => {
    const pkg = await assertUsablePackage(trx, input.packageId, input.gender);
    await assertUsableTrainer(trx, input.trainerId);
    const joinDate = input.joinDate ?? today;

    const [memberId] = await trx('members').insert({
      name: input.name,
      relative_name: input.relativeName ?? null,
      gender: input.gender,
      phone: input.phone,
      nic: input.nic ?? null,
      address: input.address ?? null,
      height_cm: input.heightCm ?? null,
      weight_kg: input.weightKg ?? null,
      status: 'trial',
      join_date: joinDate,
    });
    await trx('members')
      .where({ id: memberId })
      .update({ member_code: `RF-${String(memberId).padStart(4, '0')}` });
    await trx('memberships').insert({
      member_id: memberId,
      package_id: pkg.id,
      trainer_id: input.trainerId ?? null,
      admission_fee: input.admissionFee ?? 0,
      monthly_fee: input.monthlyFee ?? pkg.price,
      trainer_fee: input.trainerFee ?? 0,
      trainer_commission_pct: input.trainerCommissionPct ?? 0,
      start_date: joinDate,
    });
    await recordAudit(
      { actorId, entity: 'member', entityId: memberId, action: 'create', after: await getMember(memberId, trx) },
      trx,
    );
    return memberId;
  });
  return getMember(id);
}

export async function updateMember(id, input, actorId) {
  await db.transaction(async (trx) => {
    const before = await getMember(id, trx);
    const cols = {};
    const map = {
      name: 'name', relativeName: 'relative_name', gender: 'gender', phone: 'phone', nic: 'nic',
      address: 'address', heightCm: 'height_cm', weightKg: 'weight_kg',
    };
    for (const [key, col] of Object.entries(map)) {
      if (input[key] !== undefined) cols[col] = input[key];
    }
    if (Object.keys(cols).length) await trx('members').where({ id }).update(cols);

    // Only validate a trainer change; keeping a since-deactivated trainer is fine.
    if (input.trainerId !== undefined) {
      if (input.trainerId !== (before.membership?.trainerId ?? null)) {
        await assertUsableTrainer(trx, input.trainerId);
      }
      await trx('memberships').where({ member_id: id, is_current: 1 }).update({ trainer_id: input.trainerId });
    }
    const after = await getMember(id, trx);
    await recordAudit({ actorId, entity: 'member', entityId: id, action: 'update', before, after }, trx);
  });
  return getMember(id);
}

export async function listMembers(filters = {}) {
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const q = memberQuery();

  if (filters.q) {
    const like = `%${filters.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    q.where((w) => w.where('m.name', 'like', like).orWhere('m.phone', 'like', like).orWhere('m.member_code', 'like', like));
  }
  if (filters.status === 'blocked') q.where('m.blocked', 1);
  else if (STATUSES.includes(filters.status)) q.where('m.status', filters.status);
  if (filters.gender) q.where('m.gender', filters.gender);
  if (filters.packageId) q.where('ms.package_id', Number(filters.packageId));
  if (filters.trainerId) q.where('ms.trainer_id', Number(filters.trainerId));

  const rows = await q.orderBy('m.name').limit(limit).offset(offset);
  const today = todayStr();
  return rows.map((r) => toMember(r, today));
}

export async function memberStats() {
  const byStatus = await db('members').select('status').count({ n: '*' }).groupBy('status');
  const stats = { total: 0, trial: 0, active: 0, grace: 0, expired: 0, frozen: 0, inactive: 0 };
  for (const r of byStatus) {
    stats[r.status] = Number(r.n);
    stats.total += Number(r.n);
  }
  const blocked = await db('members').where({ blocked: 1 }).count({ n: '*' }).first();
  stats.blocked = Number(blocked.n);
  const monthStart = `${todayStr().slice(0, 7)}-01`;
  const fresh = await db('members').where('join_date', '>=', monthStart).count({ n: '*' }).first();
  stats.newThisMonth = Number(fresh.n);
  return stats;
}

export async function addNote(memberId, text, authorId) {
  await getMember(memberId);
  const [id] = await db('notes').insert({ member_id: memberId, author_id: authorId, text });
  return id;
}

export async function listNotes(memberId) {
  await getMember(memberId);
  const rows = await db('notes as n')
    .join('users as u', 'u.id', 'n.author_id')
    .where('n.member_id', memberId)
    .orderBy('n.id', 'desc')
    .select('n.id', 'n.text', 'n.created_at', 'u.display_name as author');
  return rows.map((r) => ({ id: r.id, text: r.text, createdAt: r.created_at, author: r.author }));
}

export async function listMemberAudit(memberId) {
  await getMember(memberId);
  const rows = await db('audit_log as a')
    .leftJoin('users as u', 'u.id', 'a.actor_id')
    .where({ 'a.entity': 'member', 'a.entity_id': String(memberId) })
    .orderBy('a.id', 'desc')
    .select('a.id', 'a.action', 'a.created_at', 'u.display_name as actor');
  return rows.map((r) => ({ id: r.id, action: r.action, createdAt: r.created_at, actor: r.actor }));
}
