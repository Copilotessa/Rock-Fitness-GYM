import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate, requireRole } from './auth.middleware.js';
import { createUser, getUserById, publicUser } from './auth.service.js';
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

export default router;
