import { Router } from 'express';
import rateLimit, { MemoryStore, ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { registrationUpload } from './registration.upload.js';
import { listPublicPackages, listPublicAccounts, createRegistrationRequest } from './registration.service.js';

const router = Router();

// Keep a reference to the store so tests can reset it between runs (see resetSubmitLimiter below),
// the same way loginLimiter.js exposes resetLoginLimiter() for its own in-memory counters.
const submitLimiterStore = new MemoryStore();

const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  store: submitLimiterStore,
});

/** Call between tests so each one starts with a fresh submission quota. */
export function resetSubmitLimiter() {
  submitLimiterStore.resetAll();
}

const optionalNumber = () =>
  z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().optional());

const submitSchema = z.object({
  name: z.string().min(1).max(100),
  relativeName: z.string().max(100).optional(),
  gender: z.enum(['male', 'female']),
  phone: z.string().min(1).max(30),
  nic: z.string().max(20).optional(),
  address: z.string().max(255).optional(),
  heightCm: optionalNumber(),
  weightKg: optionalNumber(),
  packageId: z.coerce.number().int().positive(),
  accountId: z.coerce.number().int().positive(),
});

router.get('/packages', asyncHandler(async (req, res) => {
  res.json({ packages: await listPublicPackages() });
}));

router.get('/accounts', asyncHandler(async (req, res) => {
  res.json({ accounts: await listPublicAccounts() });
}));

router.post(
  '/registration-requests',
  submitLimiter,
  (req, res, next) => {
    registrationUpload.single('proofImage')(req, res, (err) => {
      if (err?.code === 'LIMIT_FILE_SIZE') {
        next(new AppError(400, 'FILE_TOO_LARGE', 'Proof image must be 5MB or smaller'));
        return;
      }
      if (err?.code === 'LIMIT_UNEXPECTED_FILE') {
        next(new AppError(400, 'UNEXPECTED_FIELD', 'Proof image must be uploaded as the "proofImage" field'));
        return;
      }
      next(err);
    });
  },
  asyncHandler(async (req, res) => {
    const input = submitSchema.parse(req.body);
    const proofImagePath = req.file ? `registration-proofs/${req.file.filename}` : null;
    const id = await createRegistrationRequest(input, proofImagePath);
    res.status(201).json({ id });
  }),
);

export default router;
