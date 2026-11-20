import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { round2 } from './fees.js';
import { hideCommissionFromStaff } from '../../shared/staffView.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  quoteFee, collectFee, collectBalance, reversePayment, listPayments, getPayment,
  memberFees, listDue, listExpiring, feeStats,
} from './fees.service.js';

// YYYY-MM-DD that is a real calendar day (rejects 2026-02-31).
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Invalid date');
const money = (max) => z.number().max(max).refine((v) => round2(v) > 0, 'Amount must be at least 0.01');
const collectSchema = z.object({
  paid: z.number().min(0).max(10_000_000).refine((v) => v === 0 || round2(v) > 0, 'Amount must be at least 0.01').optional(),
  expectedExpiry: dateStr.nullable().optional(),
  accountId: z.number().int().positive().optional(),
  discount: z.object({ kind: z.enum(['percent', 'flat']), value: money(10_000_000) }).optional(),
  couponCode: z.string().trim().min(1).max(40).optional(),
  waiveLateFee: z.boolean().optional(),
  waiveBalance: z.boolean().optional(),
  note: z.string().trim().max(255).optional(),
});
const balanceSchema = z.object({
  paid: money(10_000_000).optional(),
  accountId: z.number().int().positive().optional(),
  note: z.string().trim().max(255).optional(),
});
const reverseSchema = z.object({ reason: z.string().trim().max(255).optional() });
const paymentsFilter = z.object({
  memberId: z.coerce.number().int().positive().optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const router = Router();
router.use(authenticate);
router.use(hideCommissionFromStaff);

router.get('/stats', requireRole('owner'), asyncHandler(async (req, res) => res.json({ stats: await feeStats() })));
router.get('/due', asyncHandler(async (req, res) => res.json({ due: await listDue() })));
router.get('/expiring', asyncHandler(async (req, res) => res.json({ expiring: await listExpiring() })));

router.get('/payments', asyncHandler(async (req, res) => {
  res.json({ payments: await listPayments(paymentsFilter.parse(req.query)) });
}));
router.get('/payments/:id', asyncHandler(async (req, res) => {
  res.json({ payment: await getPayment(idParam(req)) });
}));
router.post('/payments/:id/reverse', requireRole('owner'), asyncHandler(async (req, res) => {
  const { reason } = reverseSchema.parse(req.body);
  res.json({ payment: await reversePayment(idParam(req), { reason }, req.user) });
}));

router.get('/members/:id', asyncHandler(async (req, res) => {
  res.json(await memberFees(idParam(req)));
}));
router.post('/members/:id/quote', asyncHandler(async (req, res) => {
  res.json({ quote: await quoteFee(idParam(req), collectSchema.parse(req.body), req.user) });
}));
router.post('/members/:id/collect', asyncHandler(async (req, res) => {
  const payment = await collectFee(idParam(req), collectSchema.parse(req.body), req.user);
  res.status(201).json({ payment });
}));
router.post('/members/:id/collect-balance', asyncHandler(async (req, res) => {
  const payment = await collectBalance(idParam(req), balanceSchema.parse(req.body), req.user);
  res.status(201).json({ payment });
}));

export default router;
