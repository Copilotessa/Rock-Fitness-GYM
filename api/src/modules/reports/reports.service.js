import { AppError } from '../../shared/errors.js';
import { todayStr } from '../members/lifecycle.js';
import memberList from './definitions/member-list.js';
import dues from './definitions/dues.js';
import expiring from './definitions/expiring.js';
import dailySales from './definitions/daily-sales.js';
import trainerCommission from './definitions/trainer-commission.js';
import expenseSummary from './definitions/expense-summary.js';
import cashBankLedger from './definitions/cash-bank-ledger.js';
import attendance from './definitions/attendance.js';

// each definition: { name, title, ownerOnly, usesRange, columns, extra?(query), run(params, today) -> { rows, totals } }
export const REPORTS = [dailySales, dues, expiring, trainerCommission, memberList, cashBankLedger, expenseSummary, attendance];

export const listReports = (role) =>
  REPORTS.filter((r) => !r.ownerOnly || role === 'owner').map(({ name, title, usesRange, ownerOnly }) => ({
    name,
    title,
    usesRange,
    ownerOnly,
  }));

export function resolveRange({ from, to }, today = todayStr()) {
  const range = { from: from ?? `${today.slice(0, 7)}-01`, to: to ?? today };
  if (range.from > range.to) throw new AppError(400, 'INVALID_RANGE', 'From date must not be after to date');
  return range;
}

export async function runReport(name, role, query = {}, today = todayStr()) {
  const def = REPORTS.find((r) => r.name === name);
  if (!def) throw new AppError(404, 'NOT_FOUND', 'Unknown report');
  if (def.ownerOnly && role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'You do not have permission');
  const params = def.usesRange ? resolveRange(query, today) : {};
  const { rows, totals = null } = await def.run({ ...params, ...(def.extra?.(query) ?? {}) }, today);
  return { name: def.name, title: def.title, params, columns: def.columns, rows, totals };
}
