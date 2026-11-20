import { db } from '../../../db/connection.js';
import { round2 } from './fee-rows.js';

const sumOf = (rows, key) => round2(rows.reduce((s, r) => s + r[key], 0));

export default {
  name: 'daily-sales',
  title: 'Daily sales',
  ownerOnly: true,
  usesRange: true,
  columns: [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'receipts', label: 'Receipts', type: 'int' },
    { key: 'collected', label: 'Collected', type: 'money' },
    { key: 'discounts', label: 'Discounts', type: 'money' },
    { key: 'waived', label: 'Waived', type: 'money' },
    { key: 'outstanding', label: 'Outstanding', type: 'money' },
  ],
  async run({ from, to }) {
    const data = await db('fee_payments')
      .whereNull('reversed_at')
      .whereBetween('paid_on', [from, to])
      .groupBy('paid_on')
      .orderBy('paid_on')
      .select('paid_on as date')
      .count({ receipts: '*' })
      .sum({ collected: 'paid', discounts: 'discount', waived: 'waived', outstanding: 'balance' });
    const rows = data.map((r) => ({
      date: r.date,
      receipts: Number(r.receipts),
      collected: round2(r.collected),
      discounts: round2(r.discounts),
      waived: round2(r.waived),
      outstanding: round2(r.outstanding),
    }));
    return {
      rows,
      totals: {
        receipts: rows.reduce((s, r) => s + r.receipts, 0),
        collected: sumOf(rows, 'collected'),
        discounts: sumOf(rows, 'discounts'),
        waived: sumOf(rows, 'waived'),
        outstanding: sumOf(rows, 'outstanding'),
      },
    };
  },
};
