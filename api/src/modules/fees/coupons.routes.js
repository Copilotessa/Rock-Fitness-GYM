import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { listCoupons, createCoupon, updateCoupon } from './coupons.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z
  .object({
    code: z.string().trim().min(2).max(40),
    type: z.enum(['percent', 'flat']),
    value: z.number().positive().max(10_000_000),
    expiresOn: dateStr.nullable().optional(),
    usageLimit: z.number().int().positive().nullable().optional(),
  })
  .refine((c) => c.type !== 'percent' || c.value <= 100, { message: 'A percent coupon cannot exceed 100' });
const patchSchema = z.object({
  active: z.boolean().optional(),
  expiresOn: dateStr.nullable().optional(),
  usageLimit: z.number().int().positive().nullable().optional(),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ coupons: await listCoupons() });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  res.status(201).json({ coupon: await createCoupon(createSchema.parse(req.body), req.user.id) });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ coupon: await updateCoupon(idParam(req), patchSchema.parse(req.body), req.user.id) });
}));

export default router;
