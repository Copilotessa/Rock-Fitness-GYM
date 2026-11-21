import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  listTrainers, getTrainer, trainerCommission, createTrainer, updateTrainer, deleteTrainer,
} from './trainers.service.js';

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).nullable().optional(),
  isPersonalTrainer: z.boolean().default(false),
  isGymTrainer: z.boolean().default(true),
  status: z.enum(['active', 'inactive']).default('active'),
});

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Invalid date');
const rangeSchema = z.object({ from: dateStr.optional(), to: dateStr.optional() });

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ trainers: await listTrainers(undefined, { includeCommission: req.user.role === 'owner' }) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ trainer: await getTrainer(idParam(req)) });
}));

router.get('/:id/commission', requireRole('owner'), asyncHandler(async (req, res) => {
  const { from, to } = rangeSchema.parse(req.query);
  if (from && to && from > to) throw new AppError(400, 'INVALID_RANGE', 'From must not be after to');
  res.json(await trainerCommission(idParam(req), { from, to }));
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const created = await createTrainer(schema.parse(req.body), req.user.id);
  res.status(201).json({ trainer: created });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  const updated = await updateTrainer(idParam(req), schema.partial().parse(req.body), req.user.id);
  res.json({ trainer: updated });
}));

router.delete('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  await deleteTrainer(idParam(req), req.user.id);
  res.status(204).end();
}));

export default router;
