import { listDue } from '../../fees/fees.service.js';
import { feeRows, feeTotals, FEE_COLUMNS } from './fee-rows.js';

export default {
  name: 'dues',
  title: 'Fees due',
  ownerOnly: false,
  usesRange: false,
  columns: FEE_COLUMNS,
  async run(_params, today) {
    const rows = feeRows(await listDue(today));
    return { rows, totals: feeTotals(rows) };
  },
};
