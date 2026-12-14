import { Router } from 'express';
import { asyncHandler } from '../../shared/errors.js';
import { bridgeAuth } from './bridgeAuth.middleware.js';

const router = Router();

// TODO(Task 6): expand this route to return real pending device commands.
router.get('/pending', bridgeAuth, asyncHandler(async (req, res) => {
  res.json({ commands: [] });
}));

export default router;
