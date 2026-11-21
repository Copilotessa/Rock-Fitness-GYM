import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from './auth.middleware.js';
import { createUser, getUserById, publicUser, updateUser, resetPassword } from './auth.service.js';
import { recordAudit } from '../audit/audit.service.js';

const createSchema = z.object({
  username: z.string().trim().min(3).max(50),
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(100),
  role: z.enum(['owner', 'staff']).default('staff'),
});

const router = Router();
router.use(authenticate, requireRole('owner'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await db('users').orderBy('id');
    res.json({
      users: rows.map((r) => ({
        ...publicUser(r),
        status: r.status,
        lastLoginAt: r.last_login_at,
      })),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = createSchema.parse(req.body);
    const id = await createUser(input);
    const created = publicUser(await getUserById(id));
    await recordAudit({
      actorId: req.user.id,
      entity: 'user',
      entityId: id,
      action: 'create',
      after: created,
    });
    res.status(201).json({ user: created });
  }),
);

const patchSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100),
    role: z.enum(['owner', 'staff']),
    status: z.enum(['active', 'disabled']),
  })
  .partial()
  .strict()
  .refine((o) => Object.keys(o).length > 0, 'Nothing to change');
const passwordSchema = z.object({ password: z.string().min(8).max(100) }).strict();

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const row = await updateUser(idParam(req), patchSchema.parse(req.body), req.user.id);
    res.json({ user: { ...publicUser(row), status: row.status, lastLoginAt: row.last_login_at } });
  }),
);

router.post(
  '/:id/reset-password',
  asyncHandler(async (req, res) => {
    await resetPassword(idParam(req), passwordSchema.parse(req.body).password, req.user.id);
    res.status(204).end();
  }),
);

export default router;
