import { AppError } from '../../../shared/errors.js';
import { getLedger } from '../../accounts/accounts.service.js';
import { round2 } from './fee-rows.js';

export default {
  name: 'cash-bank-ledger',
  title: 'Cash and bank ledger',
  ownerOnly: true,
  usesRange: true,
  columns: [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'debit', label: 'Debit', type: 'money' },
    { key: 'credit', label: 'Credit', type: 'money' },
    { key: 'balance', label: 'Balance', type: 'money' },
  ],
  extra: (q) => ({ accountId: q.accountId }),
  async run({ from, to, accountId }) {
    if (!accountId) throw new AppError(400, 'ACCOUNT_REQUIRED', 'Choose an account');
    const ledger = await getLedger(accountId, { from, to });
    const rows = [
      { date: from, description: 'Opening balance', debit: 0, credit: 0, balance: round2(ledger.openingBalance) },
      ...ledger.entries.map((e) => ({
        date: e.date,
        description: e.description,
        debit: round2(e.debit),
        credit: round2(e.credit),
        balance: round2(e.balance),
      })),
    ];
    return {
      rows,
      totals: {
        debit: round2(ledger.entries.reduce((s, e) => s + Number(e.debit), 0)),
        credit: round2(ledger.entries.reduce((s, e) => s + Number(e.credit), 0)),
        balance: round2(ledger.closingBalance),
      },
    };
  },
};
