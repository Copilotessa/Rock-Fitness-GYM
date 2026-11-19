import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { login } from './auth.service.js';
import { checkLoginAllowed, recordLoginFailure, clearLoginFailures } from './loginLimiter.js';
import { authenticate } from './auth.middleware.js';

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1).max(128),
});

const router = Router();

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    const key = username.toLowerCase();
    checkLoginAllowed(req.ip, key);
    try {
      const result = await login(username, password);
      clearLoginFailures(key);
      res.json(result);
    } catch (err) {
      if (err.code === 'INVALID_CREDENTIALS') recordLoginFailure(req.ip, key);
      throw err;
    }
  }),
);

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

export default router;
