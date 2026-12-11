import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import {
  listRegistrationRequests,
  getProofPath,
  approveRegistrationRequest,
  rejectRegistrationRequest,
} from './registration.service.js';

const router = Router();
router.use(authenticate);

const rejectSchema = z.object({ reason: z.string().trim().min(1).max(255) });
const listQuerySchema = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() });

router.get('/', asyncHandler(async (req, res) => {
  const { status } = listQuerySchema.parse(req.query);
  res.json({ requests: await listRegistrationRequests(status) });
}));

router.get('/:id/proof', asyncHandler(async (req, res) => {
  const id = idParam(req);
  res.sendFile(await getProofPath(id));
}));

router.post('/:id/approve', requireRole('owner'), asyncHandler(async (req, res) => {
  const id = idParam(req);
  res.json(await approveRegistrationRequest(id, req.user));
}));

router.post('/:id/reject', requireRole('owner'), asyncHandler(async (req, res) => {
  const id = idParam(req);
  const { reason } = rejectSchema.parse(req.body);
  res.json(await rejectRegistrationRequest(id, reason, req.user));
}));

export default router;
