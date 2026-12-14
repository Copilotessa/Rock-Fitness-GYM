import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate } from '../auth/auth.middleware.js';
import { bridgeAuth } from './bridgeAuth.middleware.js';
import { idParam } from '../../shared/params.js';
import { getPendingCommands, getCommandById, applyCommandResult } from './deviceCommands.service.js';

const resultSchema = z.object({
  status: z.enum(['done', 'failed']),
  errorMessage: z.string().max(255).optional(),
});

const router = Router();

router.get('/pending', bridgeAuth, asyncHandler(async (req, res) => {
  res.json({ commands: await getPendingCommands() });
}));

router.post('/:id/result', bridgeAuth, asyncHandler(async (req, res) => {
  const id = idParam(req);
  const { status, errorMessage } = resultSchema.parse(req.body);
  await applyCommandResult(id, { status, errorMessage });
  res.json({ ok: true });
}));

router.get('/:id', authenticate, asyncHandler(async (req, res) => {
  const id = idParam(req);
  res.json({ command: await getCommandById(id) });
}));

export default router;
