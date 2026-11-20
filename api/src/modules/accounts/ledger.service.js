import { db } from '../../db/connection.js';

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Append one ledger row. credit = money in, debit = money out.
 * This file deliberately has no update or delete: the ledger is append-only,
 * and mistakes are fixed by posting a reversing entry.
 */
export async function postEntry(
  trx,
  { accountId, date, debit = 0, credit = 0, description, sourceType, sourceId, userId = null },
) {
  await trx('ledger_entries').insert({
    account_id: accountId,
    entry_date: date,
    debit,
    credit,
    description,
    source_type: sourceType,
    source_id: sourceId,
    created_by: userId,
  });
}

/** Opening balance plus credits minus debits, optionally only entries before a date. */
export async function balanceOf(accountId, trx = db, before = null) {
  const acc = await trx('accounts').where({ id: accountId }).first();
  const q = trx('ledger_entries').where({ account_id: accountId });
  if (before) q.where('entry_date', '<', before);
  const sums = await q.sum({ d: 'debit', c: 'credit' }).first();
  return round2(Number(acc.opening_balance) + Number(sums.c || 0) - Number(sums.d || 0));
}
