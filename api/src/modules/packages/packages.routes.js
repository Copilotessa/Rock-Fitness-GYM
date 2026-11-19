import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  listPackages, getPackage, createPackage, updatePackage, deletePackage,
} from './packages.service.js';

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  gender: z.enum(['male', 'female', 'any']).default('any'),
  period: z.enum(['monthly', 'quarterly', 'half_yearly', 'yearly']),
  price: z.number().positive().max(10000000),
  active: z.boolean().default(true),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ packages: await listPackages() });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ package: await getPackage(idParam(req)) });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const created = await createPackage(schema.parse(req.body), req.user.id);
  res.status(201).json({ package: created });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  const updated = await updatePackage(idParam(req), schema.partial().parse(req.body), req.user.id);
  res.json({ package: updated });
}));

router.delete('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  await deletePackage(idParam(req), req.user.id);
  res.status(204).end();
}));

export default router;
