import { db } from '../../db/connection.js';

export const DEFAULTS = {
  graceDays: 3,
  trialDays: 3,
  freezeDaysPerYear: 30,
  lateFeeFlat: 0, // charged once the grace period is over
  lateFeePerDay: 0, // added for each day over the grace period
  staffDiscountPct: 10, // largest manual discount staff may give, as a percent of the fee
};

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
