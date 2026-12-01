import { db } from '../../db/connection.js';
import { todayStr } from '../members/lifecycle.js';
import { feeStats, listPayments } from '../fees/fees.service.js';
import { memberStats } from '../members/members.service.js';
import { listAccounts } from '../accounts/accounts.service.js';
import { expenseStats } from '../expenses/expenses.service.js';
import { round2 } from '../fees/fees.js';
import { todaysCheckins, unmatchedCheckinsToday } from '../attendance/attendance.service.js';

const count = async (q) => Number((await q.count({ n: '*' }).first()).n);

/** One payload per role. Staff never receive the `money` block. */
export async function dashboardFor(role, today = todayStr()) {
  const fees = await feeStats(today);
  const members = await memberStats();
  const receipts = await count(db('fee_payments').whereNull('reversed_at').where('paid_on', today));
  const newMembers = await count(db('members').where('join_date', today));
  const recent = await listPayments({ limit: 8, excludeReversed: true });

  const payload = {
    today: { collected: fees.collectedToday, receipts, newMembers },
    members: {
      active: members.active,
      expiringSoon: fees.expiringSoon,
      dueCount: fees.dueCount,
      totalDue: fees.totalDue,
    },
    recentPayments: recent.map((p) => ({
      id: p.id,
      receiptNo: p.receiptNo,
      paidOn: p.paidOn,
      memberId: p.memberId,
      memberName: p.memberName,
      paid: Number(p.paid),
    })),
  };
  if (role !== 'owner') return payload;

  const [checkins, unmatched] = await Promise.all([todaysCheckins(), unmatchedCheckinsToday()]);
  payload.todaysCheckins = Number(checkins.count);
  payload.unmatchedCheckinsToday = Number(unmatched.count);

  const accounts = await listAccounts();
  const expenses = await expenseStats(today);
  const sum = (list) => round2(list.reduce((s, a) => s + Number(a.balance), 0));
  payload.money = {
    cashInHand: sum(accounts.filter((a) => a.type === 'cash')),
    inBanks: sum(accounts.filter((a) => a.type === 'bank')),
    expensesToday: expenses.today,
    monthCollected: fees.collectedMonth,
    monthExpenses: expenses.month,
    monthNet: round2(fees.collectedMonth - expenses.month),
  };
  return payload;
}
