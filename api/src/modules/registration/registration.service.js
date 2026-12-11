import path from 'node:path';
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { createMember } from '../members/members.service.js';
import { collectFee } from '../fees/fees.service.js';
import { recordAudit } from '../audit/audit.service.js';
import { UPLOAD_DIR } from './registration.upload.js';

export async function listPublicPackages() {
  const rows = await db('packages').where({ active: true }).select('id', 'name', 'period', 'price', 'gender');
  return rows.map((r) => ({ id: r.id, name: r.name, period: r.period, price: Number(r.price), gender: r.gender }));
}

export async function listPublicAccounts() {
  const rows = await db('accounts')
    .where({ active: true })
    .select('id', 'name', 'type', 'provider', 'account_number');
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    provider: r.provider,
    accountNumber: r.account_number,
  }));
}

export async function createRegistrationRequest(input, proofImagePath) {
  const existing = await db('registration_requests').where({ phone: input.phone, status: 'pending' }).first();
  if (existing) {
    throw new AppError(409, 'DUPLICATE_PENDING', 'You already have a pending request — we will call you soon');
  }

  const pkg = await db('packages').where({ id: input.packageId, active: true }).first();
  if (!pkg) throw new AppError(400, 'INVALID_PACKAGE', 'Package not found or inactive');
  const account = await db('accounts').where({ id: input.accountId, active: true }).first();
  if (!account) throw new AppError(400, 'INVALID_ACCOUNT', 'Account not found or inactive');
  if (account.type !== 'cash' && !proofImagePath) {
    throw new AppError(400, 'MISSING_FILE', 'Proof image is required');
  }

  const [id] = await db('registration_requests').insert({
    name: input.name,
    relative_name: input.relativeName ?? null,
    gender: input.gender,
    phone: input.phone,
    nic: input.nic ?? null,
    address: input.address ?? null,
    height_cm: input.heightCm ?? null,
    weight_kg: input.weightKg ?? null,
    package_id: pkg.id,
    account_id: account.id,
    amount_due: pkg.price,
    proof_image_path: proofImagePath ?? null,
    status: 'pending',
  });
  return id;
}

function toRegistrationRequest(row) {
  return {
    id: row.id,
    name: row.name,
    relativeName: row.relative_name,
    gender: row.gender,
    phone: row.phone,
    nic: row.nic,
    address: row.address,
    heightCm: row.height_cm,
    weightKg: row.weight_kg,
    packageId: row.package_id,
    accountId: row.account_id,
    amountDue: Number(row.amount_due),
    hasProof: !!row.proof_image_path,
    status: row.status,
    rejectionReason: row.rejection_reason,
    memberId: row.member_id,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
  };
}

export async function listRegistrationRequests(status) {
  let query = db('registration_requests as r')
    .join('packages as p', 'p.id', 'r.package_id')
    .join('accounts as a', 'a.id', 'r.account_id')
    .select('r.*', 'p.name as package_name', 'a.name as account_name')
    .orderBy('r.created_at', 'desc');
  if (status) query = query.where('r.status', status);
  const rows = await query;
  return rows.map((r) => ({ ...toRegistrationRequest(r), packageName: r.package_name, accountName: r.account_name }));
}

export async function getRegistrationRequest(id) {
  const row = await db('registration_requests').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Registration request not found');
  return toRegistrationRequest(row);
}

export async function getProofPath(id) {
  const row = await db('registration_requests').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Registration request not found');
  if (!row.proof_image_path) throw new AppError(404, 'NO_PROOF', 'This request has no proof image (cash payment)');
  return path.resolve(UPLOAD_DIR, path.basename(row.proof_image_path));
}

/**
 * Atomically claims a pending registration request by moving it straight to its final status in
 * one conditional UPDATE, so two concurrent reviews of the same request can't both pass the
 * pending check before either writes (TOCTOU). The `registration_requests.status` column is a
 * MySQL/Knex enum of only pending/approved/rejected, so there is no intermediate "reviewing"
 * value available without a migration — hence claiming directly to the final status rather than
 * via a transitional state.
 */
async function claimPending(id, finalStatus, extraFields = {}) {
  // Do the conditional UPDATE first — it is the only thing that actually closes the race. Only
  // fall back to a read afterwards, to tell a 404 (no such request) apart from a 409 (already
  // reviewed) for the response.
  const affected = await db('registration_requests')
    .where({ id, status: 'pending' })
    .update({ status: finalStatus, ...extraFields });
  if (affected === 0) {
    const row = await db('registration_requests').where({ id }).first();
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Registration request not found');
    throw new AppError(409, 'ALREADY_REVIEWED', 'This request was already reviewed');
  }
  return db('registration_requests').where({ id }).first();
}

export async function approveRegistrationRequest(id, actor) {
  // Claim the row (pending -> approved) before doing any work, closing the double-approval race.
  // Known residual limitation: claiming sets status='approved' immediately, before createMember
  // or collectFee run. If createMember throws, no member/payment exist yet — safe-ish, but a
  // retry will always hit the claim's 409 (the row is already 'approved'), so it still needs
  // manual reconciliation rather than being auto-retryable. If createMember succeeds but the
  // later collectFee throws (createMember commits its own transaction independently), there is
  // now an orphaned members row with no fee_payments row and no member_id recorded back on this
  // request. Either way the request is stuck in a terminal 'approved' state with no member_id,
  // and retries always 409 — full atomicity would need createMember/collectFee to accept an
  // external transaction, which is a separate, out-of-scope refactor (they open their own
  // internal transactions today).
  const reg = await claimPending(id, 'approved', { reviewed_by: actor.id, reviewed_at: db.fn.now() });

  const member = await createMember(
    {
      name: reg.name,
      relativeName: reg.relative_name,
      gender: reg.gender,
      phone: reg.phone,
      nic: reg.nic,
      address: reg.address,
      heightCm: reg.height_cm,
      weightKg: reg.weight_kg,
      packageId: reg.package_id,
    },
    actor.id,
  );

  await collectFee(member.id, { accountId: reg.account_id, paid: Number(reg.amount_due) }, actor);

  await db('registration_requests').where({ id }).update({ member_id: member.id });

  await recordAudit({ actorId: actor.id, entity: 'registration_request', entityId: id, action: 'approve', after: { memberId: member.id } });

  return getRegistrationRequest(id);
}

export async function rejectRegistrationRequest(id, reason, actor) {
  // Claim the row (pending -> rejected) atomically; rejection creates nothing, so this single
  // conditional update is also the complete write — no follow-up step needed.
  await claimPending(id, 'rejected', { rejection_reason: reason, reviewed_by: actor.id, reviewed_at: db.fn.now() });

  await recordAudit({ actorId: actor.id, entity: 'registration_request', entityId: id, action: 'reject', after: { reason } });

  return getRegistrationRequest(id);
}
