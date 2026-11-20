import { Router } from 'express';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate } from '../auth/auth.middleware.js';
import { dashboardFor } from './dashboard.service.js';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json(await dashboardFor(req.user.role));
}));

export default router;
