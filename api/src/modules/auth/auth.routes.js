import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { login, loginKeyFor } from './auth.service.js';
import { reserveLoginAttempt, releaseLoginAttempt } from './loginLimiter.js';
import { authenticate } from './auth.middleware.js';

const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});

const router = Router();

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    const ticket = reserveLoginAttempt(req.ip, await loginKeyFor(username));
    try {
      const result = await login(username, password);
      releaseLoginAttempt(ticket);
      res.json(result);
    } catch (err) {
      if (err.code !== 'INVALID_CREDENTIALS') releaseLoginAttempt(ticket);
      throw err;
    }
  }),
);

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

export default router;
