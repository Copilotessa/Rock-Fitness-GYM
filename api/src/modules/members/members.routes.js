import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  createMember, updateMember, getMember, listMembers, memberStats,
  addNote, listNotes, listMemberAudit,
} from './members.service.js';
import {
  freezeMember, unfreezeMember, deactivateMember, reactivateMember, blockMember, unblockMember,
} from './lifecycle.service.js';

const freezeSchema = z.object({
  days: z.number().int().min(1).max(365),
  reason: z.string().trim().max(255).optional(),
});

// Empty strings become null so clearing a field in a form works.
const optionalText = (max) =>
  z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const positiveInt = z.number().int().positive();

const profile = z.object({
  name: z.string().trim().min(1).max(100),
  relativeName: optionalText(100),
  gender: z.enum(['male', 'female']),
  phone: z.string().trim().min(5).max(30),
  nic: optionalText(20),
  address: optionalText(255),
  heightCm: z.number().min(50).max(250).nullable().optional(),
  weightKg: z.number().min(10).max(400).nullable().optional(),
});

const createSchema = profile.extend({
  packageId: positiveInt,
  trainerId: positiveInt.nullable().optional(),
  admissionFee: z.number().min(0).default(0),
  monthlyFee: z.number().min(0).optional(),
  trainerFee: z.number().min(0).default(0),
  trainerCommissionPct: z.number().min(0).max(100).default(0),
  joinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const updateSchema = profile.partial().extend({ trainerId: positiveInt.nullable().optional() });
const noteSchema = z.object({ text: z.string().trim().min(1).max(1000) });

const router = Router();
router.use(authenticate);

router.get('/stats', asyncHandler(async (req, res) => {
  res.json({ stats: await memberStats() });
}));

router.get('/', asyncHandler(async (req, res) => {
  res.json({ members: await listMembers(req.query) });
}));

router.post('/', asyncHandler(async (req, res) => {
  const member = await createMember(createSchema.parse(req.body), req.user.id);
  res.status(201).json({ member });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ member: await getMember(idParam(req)) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const member = await updateMember(idParam(req), updateSchema.parse(req.body), req.user.id);
  res.json({ member });
}));

router.get('/:id/notes', asyncHandler(async (req, res) => {
  res.json({ notes: await listNotes(idParam(req)) });
}));

router.post('/:id/notes', asyncHandler(async (req, res) => {
  const { text } = noteSchema.parse(req.body);
  await addNote(idParam(req), text, req.user.id);
  res.status(201).json({ notes: await listNotes(idParam(req)) });
}));

router.get('/:id/audit', asyncHandler(async (req, res) => {
  res.json({ audit: await listMemberAudit(idParam(req)) });
}));

router.post('/:id/freeze', asyncHandler(async (req, res) => {
  const member = await freezeMember(idParam(req), freezeSchema.parse(req.body), req.user);
  res.json({ member });
}));

router.post('/:id/unfreeze', asyncHandler(async (req, res) => {
  res.json({ member: await unfreezeMember(idParam(req), req.user) });
}));

router.post('/:id/deactivate', asyncHandler(async (req, res) => {
  res.json({ member: await deactivateMember(idParam(req), req.user) });
}));

router.post('/:id/reactivate', asyncHandler(async (req, res) => {
  res.json({ member: await reactivateMember(idParam(req), req.user) });
}));

router.post('/:id/block', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ member: await blockMember(idParam(req), req.user) });
}));

router.post('/:id/unblock', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ member: await unblockMember(idParam(req), req.user) });
}));

export default router;
