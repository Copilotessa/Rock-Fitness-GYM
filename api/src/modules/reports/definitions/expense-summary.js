import { db } from '../../../db/connection.js';
import { round2 } from './fee-rows.js';

export default {
  name: 'expense-summary',
  title: 'Expense summary',
  ownerOnly: true,
  usesRange: true,
  columns: [
    { key: 'head', label: 'Head', type: 'text' },
    { key: 'entries', label: 'Entries', type: 'int' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'share', label: 'Share %', type: 'int' },
  ],
  extra: (q) => ({ headId: q.headId }),
  async run({ from, to, headId }) {
    const q = db('expenses as e')
      .join('expense_heads as h', 'h.id', 'e.head_id')
      .whereBetween('e.expense_date', [from, to])
      .groupBy('h.id', 'h.name')
      .orderBy([{ column: 'amount', order: 'desc' }, { column: 'h.name' }])
      .select('h.name as head')
      .count({ entries: '*' })
      .sum({ amount: 'e.amount' });
    if (headId) q.where('h.id', headId);
    const data = (await q).map((r) => ({ head: r.head, entries: Number(r.entries), amount: round2(r.amount) }));
    const total = round2(data.reduce((s, r) => s + r.amount, 0));
    const rows = data.map((r) => ({ ...r, share: total > 0 ? Math.round((r.amount / total) * 100) : 0 }));
    return {
      rows,
      totals: { entries: rows.reduce((s, r) => s + r.entries, 0), amount: total, share: rows.length ? 100 : 0 },
    };
  },
};
