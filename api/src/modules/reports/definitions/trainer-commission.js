import { db } from '../../../db/connection.js';
import { round2 } from './fee-rows.js';

/** Per-trainer collected and commission over a date range, by the trainer fixed on each payment. */
export async function commissionRows({ from, to, trainerId }) {
  const q = db('fee_payments as p')
    .join('trainers as t', 't.id', 'p.trainer_id')
    .whereNull('p.reversed_at')
    .whereBetween('p.paid_on', [from, to])
    .groupBy('t.id', 't.name')
    .orderBy('t.name')
    .select('t.id as trainerId', 't.name as trainer')
    .countDistinct({ members: 'p.member_id' })
    .sum({ collected: 'p.paid', commission: 'p.commission' });
  if (trainerId) q.where('t.id', trainerId);
  return (await q).map((r) => ({
    trainerId: r.trainerId,
    trainer: r.trainer,
    members: Number(r.members),
    collected: round2(r.collected),
    commission: round2(r.commission),
  }));
}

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
    const rows = (await commissionRows({ from, to, trainerId })).map(({ trainerId: _id, ...r }) => r);
    return {
      rows,
      totals: {
        collected: round2(rows.reduce((s, r) => s + r.collected, 0)),
        commission: round2(rows.reduce((s, r) => s + r.commission, 0)),
      },
    };
  },
};
