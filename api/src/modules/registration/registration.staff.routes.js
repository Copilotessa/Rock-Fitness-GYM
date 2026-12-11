import { Router } from 'express';
import path from 'node:path';
import { z } from 'zod';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { db } from '../../db/connection.js';
import { UPLOAD_DIR } from './registration.upload.js';
import {
  listRegistrationRequests,
  approveRegistrationRequest,
  rejectRegistrationRequest,
} from './registration.service.js';

const router = Router();
router.use(authenticate);

const rejectSchema = z.object({ reason: z.string().min(1).max(255) });

router.get('/', asyncHandler(async (req, res) => {
  res.json({ requests: await listRegistrationRequests(req.query.status) });
}));

router.get('/:id/proof', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const row = await db('registration_requests').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Registration request not found');
  res.sendFile(path.resolve(UPLOAD_DIR, path.basename(row.proof_image_path)));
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
