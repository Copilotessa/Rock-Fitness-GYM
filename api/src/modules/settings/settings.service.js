import { z } from 'zod';
import { db } from '../../db/connection.js';
import { recordAudit } from '../audit/audit.service.js';

export const DEFAULTS = {
  graceDays: 3,
  trialDays: 3,
  freezeDaysPerYear: 30,
  lateFeeFlat: 0, // charged once the grace period is over
  lateFeePerDay: 0, // added for each day over the grace period
  staffDiscountPct: 10, // largest manual discount staff may give, as a percent of the fee
  gymName: 'Rock Fitness',
  gymAddress: '',
  gymPhone: '',
  receiptFooter: 'Thank you for training with us.',
  gymLogo: '',
  k50Host: '',
  k50Port: 4370,
};

const logo = z.string().max(150_000).refine(
  (v) => v === '' || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
  'Logo must be a PNG, JPEG or WebP image',
);

const money2 = (n) => n.transform((v) => Math.round((v + Number.EPSILON) * 100) / 100);

export const settingsPatchSchema = z.object({
  graceDays: z.number().int().min(0).max(30),
  trialDays: z.number().int().min(0).max(30),
  freezeDaysPerYear: z.number().int().min(0).max(365),
  lateFeeFlat: money2(z.number().min(0).max(100000)),
  lateFeePerDay: money2(z.number().min(0).max(100000)),
  staffDiscountPct: money2(z.number().min(0).max(100)),
  gymName: z.string().trim().min(1).max(80),
  gymAddress: z.string().trim().max(200),
  gymPhone: z.string().trim().max(40),
  receiptFooter: z.string().trim().max(200),
  gymLogo: logo,
  k50Host: z.string().trim().max(100),
  k50Port: z.number().int().min(1).max(65535),
}).partial().strict().refine((o) => Object.keys(o).length > 0, 'Nothing to change');

export async function getSettings(trx = db) {
  const out = { ...DEFAULTS };
  for (const row of await trx('settings')) {
    if (row.name in DEFAULTS) out[row.name] = JSON.parse(row.value);
  }
  return out;
}

export async function setSetting(name, value, trx = db) {
  if (!(name in DEFAULTS)) throw new Error(`Unknown setting: ${name}`);
  const json = JSON.stringify(value);
  await trx('settings').insert({ name, value: json }).onConflict('name').merge({ value: json });
}

export async function updateSettings(patch, actorId) {
  const before = await getSettings();
  await db.transaction(async (trx) => {
    for (const [name, value] of Object.entries(patch)) await setSetting(name, value, trx);
    // The logo is left out of the audit row so the table does not fill with base64.
    const { gymLogo: _b, ...beforeLite } = before;
    const { gymLogo: _a, ...patchLite } = patch;
    await recordAudit({ actorId, entity: 'settings', entityId: 'gym', action: 'update', before: beforeLite, after: patchLite }, trx);
  });
  return getSettings();
}
