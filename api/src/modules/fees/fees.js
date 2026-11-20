// Pure fee rules. No database access. Money is rounded to 2 decimals at every step.
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Receipt number shown to members, e.g. R-00042. */
export const receiptNo = (id) => `R-${String(id).padStart(5, '0')}`;

/** Late fee: nothing within grace; after it, a flat amount plus a daily amount. */
export function lateFeeFor({ daysOver, graceDays, flat, perDay }) {
  if (daysOver <= graceDays) return 0;
  return round2(flat + perDay * (daysOver - graceDays));
}

/** Discount in money, kept between 0 and the subtotal. */
export function discountAmount(subtotal, { kind, value }) {
  const raw = kind === 'percent' ? (subtotal * value) / 100 : value;
  return round2(Math.min(Math.max(raw, 0), subtotal));
}

/** Trainer commission on the amount actually paid. Fixed at payment time. */
export const commissionFor = (paid, pct) => round2((paid * pct) / 100);

/**
 * What one cycle payment costs. `fees` is { admissionFee, monthlyFee, trainerFee } from the
 * membership. The admission fee is charged only on the first payment. The discount applies to
 * the fees, not to the late fee. The owner may waive the late fee.
 */
export function computeCharge({ firstPayment, fees, daysOver, settings, discount = null, waiveLateFee = false }) {
  const admissionFee = firstPayment ? Number(fees.admissionFee) : 0;
  const baseFee = Number(fees.monthlyFee);
  const trainerFee = Number(fees.trainerFee);
  const subtotal = round2(admissionFee + baseFee + trainerFee);
  const discountValue = discount ? discountAmount(subtotal, discount) : 0;
  const lateGross = lateFeeFor({
    daysOver,
    graceDays: settings.graceDays,
    flat: settings.lateFeeFlat,
    perDay: settings.lateFeePerDay,
  });
  const lateWaived = waiveLateFee ? lateGross : 0;
  const lateFee = round2(lateGross - lateWaived);
  const amountDue = round2(subtotal - discountValue + lateFee);
  return { admissionFee, baseFee, trainerFee, subtotal, discount: discountValue, lateFee, lateWaived, amountDue };
}
