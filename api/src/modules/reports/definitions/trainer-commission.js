import { db } from '../../../db/connection.js';
import { round2 } from './fee-rows.js';

export default {
  name: 'trainer-commission',
  title: 'Trainer commission',
  ownerOnly: true,
  usesRange: true,
  columns: [
    { key: 'trainer', label: 'Trainer', type: 'text' },
    { key: 'members', label: 'Members', type: 'int' },
    { key: 'collected', label: 'Collected', type: 'money' },
    { key: 'commission', label: 'Commission', type: 'money' },
  ],
  extra: (q) => ({ trainerId: q.trainerId }),
  async run({ from, to, trainerId }) {
    const q = db('fee_payments as p')
      .join('memberships as ms', 'ms.id', 'p.membership_id')
      .join('trainers as t', 't.id', 'ms.trainer_id')
      .whereNull('p.reversed_at')
      .whereBetween('p.paid_on', [from, to])
      .groupBy('t.id', 't.name')
      .orderBy('t.name')
      .select('t.name as trainer')
      .countDistinct({ members: 'p.member_id' })
      .sum({ collected: 'p.paid', commission: 'p.commission' });
    if (trainerId) q.where('t.id', trainerId);
    const rows = (await q).map((r) => ({
      trainer: r.trainer,
      members: Number(r.members),
      collected: round2(r.collected),
      commission: round2(r.commission),
    }));
    return {
      rows,
      totals: {
        collected: round2(rows.reduce((s, r) => s + r.collected, 0)),
        commission: round2(rows.reduce((s, r) => s + r.commission, 0)),
      },
    };
  },
};
