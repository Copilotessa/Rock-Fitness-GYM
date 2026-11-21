export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const FEE_COLUMNS = [
  { key: 'code', label: 'Code', type: 'text' },
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'phone', label: 'Phone', type: 'text' },
  { key: 'package', label: 'Package', type: 'text' },
  { key: 'cycleDate', label: 'Cycle date', type: 'date' },
  { key: 'daysOver', label: 'Days over', type: 'int' },
  { key: 'amountDue', label: 'Amount due', type: 'money' },
  { key: 'outstanding', label: 'Outstanding', type: 'money' },
];

/** Map listDue/listExpiring entries to report rows. A first payment has no cycle date. */
export const feeRows = (items) =>
  items.map((d) => ({
    code: d.member.memberCode,
    name: d.member.name,
    phone: d.member.phone,
    package: d.member.membership?.packageName ?? '',
    cycleDate: d.firstPayment ? null : d.member.membership?.expiryDate ?? null,
    daysOver: d.firstPayment ? null : d.daysOver,
    amountDue: round2(d.amountDue),
    outstanding: round2(d.outstanding),
  }));

export const feeTotals = (rows) => ({
  amountDue: round2(rows.reduce((s, r) => s + r.amountDue, 0)),
  outstanding: round2(rows.reduce((s, r) => s + r.outstanding, 0)),
});
