import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { listAccounts, createAccount, updateAccount, getLedger } from './accounts.service.js';

// YYYY-MM-DD that is a real calendar day (rejects 2026-02-31).
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Invalid date');
const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(['bank', 'mobile_wallet']).optional().default('bank'),
  provider: z.string().trim().min(1).max(40).optional(),
  accountNumber: z.string().trim().min(1).max(40).optional(),
  openingBalance: z.number().min(0).max(1_000_000_000).optional(),
}).refine(
  (v) => v.type !== 'mobile_wallet' || !!v.provider,
  { message: 'provider is required for mobile_wallet accounts', path: ['provider'] },
);
const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  provider: z.string().trim().min(1).max(40).optional(),
  accountNumber: z.string().trim().min(1).max(40).optional(),
  active: z.boolean().optional(),
});
const rangeSchema = z.object({ from: dateStr.optional(), to: dateStr.optional() });

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const accounts = await listAccounts();
  // Staff can see how to point a member at an account, but not its balance.
  res.json({
    accounts: req.user.role === 'owner'
      ? accounts
      : accounts.map(({ id, name, type, provider, accountNumber, active }) => ({ id, name, type, provider, accountNumber, active })),
  });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const account = await createAccount(createSchema.parse(req.body), req.user.id);
  res.status(201).json({ account });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  const account = await updateAccount(idParam(req), updateSchema.parse(req.body), req.user.id);
  res.json({ account });
}));

router.get('/:id/ledger', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json(await getLedger(idParam(req), rangeSchema.parse(req.query)));
}));

export default router;
