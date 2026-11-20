import { listExpiring } from '../../fees/fees.service.js';
import { feeRows, feeTotals, FEE_COLUMNS } from './fee-rows.js';

export default {
  name: 'expiring',
  title: 'Expiring in 7 days',
  ownerOnly: false,
  usesRange: false,
  columns: FEE_COLUMNS,
  async run(_params, today) {
    const rows = feeRows(await listExpiring(today, 7));
    return { rows, totals: feeTotals(rows) };
  },
};
