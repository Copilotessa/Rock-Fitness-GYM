import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate } from '../auth/auth.middleware.js';
import { listReports, runReport } from './reports.service.js';
import { toWorkbookBuffer } from './xlsx.js';

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Invalid date');
const querySchema = z.object({
  from: dateStr.optional(),
  to: dateStr.optional(),
  format: z.enum(['json', 'xlsx']).default('json'),
  status: z.string().max(20).optional(),
  trainerId: z.coerce.number().int().positive().optional(),
  headId: z.coerce.number().int().positive().optional(),
  accountId: z.coerce.number().int().positive().optional(),
  memberId: z.coerce.number().int().positive().optional(),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ reports: listReports(req.user.role) });
}));

router.get('/:name', asyncHandler(async (req, res) => {
  const { format, ...query } = querySchema.parse(req.query);
  const report = await runReport(req.params.name, req.user.role, query);
  if (format === 'json') return res.json({ report });
  const range = report.params.from ? `-${report.params.from}-to-${report.params.to}` : '';
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${report.name}${range}.xlsx"`,
  });
  return res.send(Buffer.from(await toWorkbookBuffer(report)));
}));

export default router;
