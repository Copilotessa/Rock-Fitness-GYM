import { Router } from 'express';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { hideCommissionFromStaff } from '../../shared/staffView.js';
import { getSettings, updateSettings, settingsPatchSchema } from './settings.service.js';

const router = Router();
router.use(authenticate);

router.get('/', hideCommissionFromStaff, asyncHandler(async (req, res) => {
  res.json({ settings: await getSettings() });
}));

router.patch('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const patch = settingsPatchSchema.parse(req.body);
  res.json({ settings: await updateSettings(patch, req.user.id) });
}));

export default router;
