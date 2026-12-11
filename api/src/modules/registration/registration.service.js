import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';

export async function listPublicPackages() {
  const rows = await db('packages').where({ active: true }).select('id', 'name', 'period', 'price', 'gender');
  return rows.map((r) => ({ id: r.id, name: r.name, period: r.period, price: Number(r.price), gender: r.gender }));
}

export async function listPublicAccounts() {
  const rows = await db('accounts')
    .where({ active: true })
    .select('id', 'name', 'type', 'provider', 'account_number', 'active');
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    provider: r.provider,
    accountNumber: r.account_number,
    active: Boolean(r.active),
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
    proof_image_path: proofImagePath,
    status: 'pending',
  });
  return id;
}
