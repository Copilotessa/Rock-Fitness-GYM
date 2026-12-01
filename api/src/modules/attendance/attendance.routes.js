import { Router } from 'express';
import { db } from '../../db/connection.js';
import { authenticate } from '../auth/auth.middleware.js';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { listMemberAttendance } from './attendance.service.js';

const router = Router();

router.use(authenticate);

function toAttendance(r) {
  return {
    id: r.id,
    memberId: r.member_id,
    deviceUserId: r.device_user_id,
    checkedInAt: r.checked_in_at,
    memberStatusAtCheckin: r.member_status_at_checkin,
  };
}

router.get(
  '/member/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const rows = await listMemberAttendance(id);
    res.json(rows.map(toAttendance));
  }),
);

router.get(
  '/today',
  asyncHandler(async (_req, res) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const rows = await db('attendance').where('checked_in_at', '>=', start).orderBy('checked_in_at', 'desc');
    res.json(rows.map(toAttendance));
  }),
);

export default router;
