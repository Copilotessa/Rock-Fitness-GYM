import { describe, it, expect } from 'vitest';
import { lateFeeFor, discountAmount, commissionFor, computeCharge } from '../src/modules/fees/fees.js';

describe('lateFeeFor', () => {
  const o = { graceDays: 3, flat: 100, perDay: 10 };
  it('is zero within the grace period', () => {
    expect(lateFeeFor({ ...o, daysOver: 0 })).toBe(0);
    expect(lateFeeFor({ ...o, daysOver: 3 })).toBe(0);
  });
  it('is the flat amount plus a daily amount after grace', () => {
    expect(lateFeeFor({ ...o, daysOver: 4 })).toBe(110);
    expect(lateFeeFor({ ...o, daysOver: 10 })).toBe(170);
  });
  it('is zero when both rates are zero', () => {
    expect(lateFeeFor({ graceDays: 3, flat: 0, perDay: 0, daysOver: 30 })).toBe(0);
  });
});

describe('discountAmount', () => {
  it('takes a percent of the subtotal', () => {
    expect(discountAmount(2500, { kind: 'percent', value: 10 })).toBe(250);
  });
  it('takes a flat amount', () => {
    expect(discountAmount(2500, { kind: 'flat', value: 300 })).toBe(300);
  });
  it('never exceeds the subtotal', () => {
    expect(discountAmount(1000, { kind: 'flat', value: 5000 })).toBe(1000);
    expect(discountAmount(1000, { kind: 'percent', value: 150 })).toBe(1000);
  });
});

describe('commissionFor', () => {
  it('is a percent of what was paid', () => {
    expect(commissionFor(2000, 10)).toBe(200);
    expect(commissionFor(1999, 12.5)).toBe(249.88);
  });
});

describe('computeCharge', () => {
  const fees = { admissionFee: 500, monthlyFee: 2000, trainerFee: 300 };
  const settings = { graceDays: 3, lateFeeFlat: 100, lateFeePerDay: 10 };

  it('first payment includes the admission fee', () => {
    const c = computeCharge({ firstPayment: true, fees, daysOver: 0, settings });
    expect(c).toMatchObject({ admissionFee: 500, subtotal: 2800, discount: 0, lateFee: 0, amountDue: 2800 });
  });

  it('later payments leave the admission fee out', () => {
    const c = computeCharge({ firstPayment: false, fees, daysOver: 0, settings });
    expect(c).toMatchObject({ admissionFee: 0, subtotal: 2300, amountDue: 2300 });
  });

  it('adds a late fee and lets the owner waive it', () => {
    const late = computeCharge({ firstPayment: false, fees, daysOver: 10, settings });
    expect(late).toMatchObject({ lateFee: 170, amountDue: 2470 });
    const waived = computeCharge({ firstPayment: false, fees, daysOver: 10, settings, waiveLateFee: true });
    expect(waived).toMatchObject({ lateFee: 0, lateWaived: 170, amountDue: 2300 });
  });

  it('applies the discount to the fees but not to the late fee', () => {
    const c = computeCharge({ firstPayment: false, fees, daysOver: 10, settings, discount: { kind: 'percent', value: 10 } });
    expect(c).toMatchObject({ discount: 230, lateFee: 170, amountDue: 2240 });
  });
});
