import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  listHeads, createHead, createExpense, updateExpense, getExpense, listExpenses, expenseStats,
} from './expenses.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z.object({
  headId: z.number().int().positive(),
  accountId: z.number().int().positive().optional(),
  date: dateStr.optional(),
  description: z.string().trim().min(1).max(255),
  amount: z.number().positive().max(1_000_000_000),
});
const filterSchema = z.object({
  headId: z.coerce.number().int().positive().optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const router = Router();
router.use(authenticate);

router.get('/heads', asyncHandler(async (req, res) => res.json({ heads: await listHeads() })));
router.post('/heads', requireRole('owner'), asyncHandler(async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
  res.status(201).json({ head: await createHead(name, req.user.id) });
}));

router.get('/stats', asyncHandler(async (req, res) => res.json({ stats: await expenseStats() })));

router.get('/', asyncHandler(async (req, res) => {
  res.json(await listExpenses(filterSchema.parse(req.query)));
}));
router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ expense: await getExpense(idParam(req)) });
}));
router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ expense: await createExpense(createSchema.parse(req.body), req.user) });
}));
router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ expense: await updateExpense(idParam(req), createSchema.partial().parse(req.body), req.user) });
}));

export default router;
