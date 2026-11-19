// Pure lifecycle rules. No database access. All dates are 'YYYY-MM-DD' strings handled in UTC.
const DAY_MS = 86400000;

export const PERIOD_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const fmt = (d) => d.toISOString().slice(0, 10);

export function todayStr(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function addDays(s, n) {
  return fmt(new Date(parse(s).getTime() + n * DAY_MS));
}

export function addMonths(s, n) {
  const d = parse(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return fmt(d);
}

/** a minus b, in whole days */
export function diffDays(a, b) {
  return Math.round((parse(a).getTime() - parse(b).getTime()) / DAY_MS);
}

/**
 * The status a member should have today. `frozen` and `inactive` are explicit
 * states set by actions, so they are returned unchanged.
 */
export function computeStatus({ status, expiryDate, joinDate, today, graceDays, trialDays }) {
  if (status === 'frozen' || status === 'inactive') return status;
  if (!expiryDate) return diffDays(today, joinDate) <= trialDays ? 'trial' : 'expired';
  const over = diffDays(today, expiryDate);
  if (over <= 0) return 'active';
  if (over <= graceDays) return 'grace';
  return 'expired';
}

/** New expiry after a paid period. See spec section 5, "Renew". */
export function renewedExpiry({ currentExpiry, period, today, graceDays, rule }) {
  const months = PERIOD_MONTHS[period];
  if (!months) throw new Error(`Unknown period: ${period}`);
  const stillCovered = currentExpiry && diffDays(today, currentExpiry) <= graceDays;
  const from = rule === 'from_expiry' && stillCovered ? currentExpiry : today;
  return addMonths(from, months);
}
