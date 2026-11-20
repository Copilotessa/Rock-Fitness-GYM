import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

export const toCoupon = (c) => ({
  id: c.id,
  code: c.code,
  type: c.type,
  value: c.value,
  expiresOn: c.expires_on,
  usageLimit: c.usage_limit,
  usedCount: c.used_count,
  active: !!c.active,
});

export async function listCoupons() {
  return (await db('coupons').orderBy('id', 'desc')).map(toCoupon);
}

export async function createCoupon(input, actorId) {
  const code = input.code.toUpperCase();
  if (await db('coupons').where({ code }).first()) {
    throw new AppError(409, 'DUPLICATE_CODE', 'That coupon code already exists');
  }
  const [id] = await db('coupons').insert({
    code,
    type: input.type,
    value: input.value,
    expires_on: input.expiresOn ?? null,
    usage_limit: input.usageLimit ?? null,
  });
  await recordAudit({ actorId, entity: 'coupon', entityId: id, action: 'create', after: input });
  return toCoupon(await db('coupons').where({ id }).first());
}

export async function updateCoupon(id, input, actorId) {
  const before = await db('coupons').where({ id }).first();
  if (!before) throw new AppError(404, 'NOT_FOUND', 'Coupon not found');
  const patch = {};
  if (input.active !== undefined) patch.active = input.active;
  if (input.expiresOn !== undefined) patch.expires_on = input.expiresOn;
  if (input.usageLimit !== undefined) patch.usage_limit = input.usageLimit;
  if (Object.keys(patch).length) await db('coupons').where({ id }).update(patch);
  await recordAudit({ actorId, entity: 'coupon', entityId: id, action: 'update', before: toCoupon(before), after: input });
  return toCoupon(await db('coupons').where({ id }).first());
}

/** Find a coupon a payment may use today. Throws INVALID_COUPON with the reason. */
export async function resolveCoupon(trx, code, today) {
  const c = await trx('coupons').where({ code: code.toUpperCase() }).first();
  if (!c || !c.active) throw new AppError(400, 'INVALID_COUPON', 'That coupon is not valid');
  if (c.expires_on && c.expires_on < today) throw new AppError(400, 'INVALID_COUPON', 'That coupon has expired');
  if (c.usage_limit !== null && c.used_count >= c.usage_limit) {
    throw new AppError(400, 'INVALID_COUPON', 'That coupon has been used up');
  }
  return c;
}

/** Count one use. Guarded so two payments cannot both take the last use. */
export async function useCoupon(trx, id) {
  const n = await trx('coupons')
    .where({ id })
    .where((w) => w.whereNull('usage_limit').orWhereRaw('used_count < usage_limit'))
    .increment('used_count', 1);
  if (!n) throw new AppError(400, 'INVALID_COUPON', 'That coupon has been used up');
}

export async function releaseCoupon(trx, id) {
  await trx('coupons').where({ id }).where('used_count', '>', 0).decrement('used_count', 1);
}
