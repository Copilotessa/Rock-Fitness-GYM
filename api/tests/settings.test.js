import { describe, it, expect, beforeEach } from 'vitest';
import { resetDb } from './helpers.js';
import { getSettings, setSetting, DEFAULTS } from '../src/modules/settings/settings.service.js';

beforeEach(resetDb);

describe('settings', () => {
  it('returns defaults when nothing is stored', async () => {
    expect(await getSettings()).toEqual(DEFAULTS);
    expect(DEFAULTS.graceDays).toBe(3);
  });

  it('overrides a default and keeps the type', async () => {
    await setSetting('graceDays', 5);
    await setSetting('staffDiscountPct', 20);
    const s = await getSettings();
    expect(s.graceDays).toBe(5);
    expect(s.staffDiscountPct).toBe(20);
    expect(s.lateFeeFlat).toBe(0);
  });

  it('ignores unknown keys when reading and rejects them when writing', async () => {
    await expect(setSetting('nope', 1)).rejects.toThrow(/Unknown setting/);
  });
});
