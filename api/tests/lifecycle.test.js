import { describe, it, expect } from 'vitest';
import {
  addDays, addMonths, diffDays, computeStatus, nextCycleExpiry, PERIOD_MONTHS,
} from '../src/modules/members/lifecycle.js';

describe('date helpers', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('adds months and clamps to the end of a short month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-20', 3)).toBe('2027-02-20');
    expect(addMonths('2026-11-20', 12)).toBe('2027-11-20');
  });

  it('diffs days as a minus b', () => {
    expect(diffDays('2026-11-20', '2026-11-17')).toBe(3);
    expect(diffDays('2026-11-17', '2026-11-20')).toBe(-3);
  });

  it('maps periods to months', () => {
    expect(PERIOD_MONTHS).toEqual({ monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 });
  });
});

describe('computeStatus', () => {
  const base = { joinDate: '2026-10-01', graceDays: 3, trialDays: 3 };

  it('is active up to and including the expiry date', () => {
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-20' })).toBe('active');
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-10' })).toBe('active');
  });

  it('is grace for graceDays after expiry, then expired', () => {
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-21' })).toBe('grace');
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-23' })).toBe('grace');
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-24' })).toBe('expired');
  });

  it('keeps frozen and inactive as they are', () => {
    expect(computeStatus({ ...base, status: 'frozen', expiryDate: '2026-01-01', today: '2026-11-20' })).toBe('frozen');
    expect(computeStatus({ ...base, status: 'inactive', expiryDate: '2026-12-31', today: '2026-11-20' })).toBe('inactive');
  });

  it('is trial while there is no expiry and the trial window is open, then expired', () => {
    const t = { ...base, status: 'trial', expiryDate: null, joinDate: '2026-11-20' };
    expect(computeStatus({ ...t, today: '2026-11-20' })).toBe('trial');
    expect(computeStatus({ ...t, today: '2026-11-23' })).toBe('trial');
    expect(computeStatus({ ...t, today: '2026-11-24' })).toBe('expired');
  });
});

describe('nextCycleExpiry', () => {
  it('first payment counts 30 days from the start date', () => {
    expect(nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: null, period: 'monthly' })).toBe('2026-12-20');
  });

  it('later payments count 30 days from the old expiry', () => {
    expect(nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: '2026-12-20', period: 'monthly' })).toBe('2027-01-19');
  });

  it('a longer package period moves on 30 days per month', () => {
    expect(nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: null, period: 'quarterly' })).toBe('2027-02-18');
  });

  it('rejects an unknown period', () => {
    expect(() => nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: null, period: 'weekly' })).toThrow(/Unknown period/);
  });
});
