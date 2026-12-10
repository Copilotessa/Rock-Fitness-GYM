import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { balanceOf, round2 } from './ledger.service.js';

const toAccount = async (a) => ({
  id: a.id,
  name: a.name,
  type: a.type,
  provider: a.provider,
  accountNumber: a.account_number,
  openingBalance: a.opening_balance,
  active: !!a.active,
  balance: await balanceOf(a.id),
});

export async function listAccounts() {
  const rows = await db('accounts').orderBy([{ column: 'type', order: 'asc' }, { column: 'id', order: 'asc' }]);
  return Promise.all(rows.map(toAccount));
}

export async function getAccount(id) {
  const row = await db('accounts').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Account not found');
  return toAccount(row);
}

export async function defaultCashAccountId(trx = db) {
  const row = await trx('accounts').where({ type: 'cash', active: 1 }).orderBy('id').first();
  if (!row) throw new AppError(409, 'NO_CASH_ACCOUNT', 'No active cash book');
  return row.id;
}

/** The account a payment or expense goes to: the one asked for, else the cash book. */
export async function resolveAccountId(trx, accountId) {
  if (!accountId) return defaultCashAccountId(trx);
  const row = await trx('accounts').where({ id: accountId }).first();
  if (!row || !row.active) throw new AppError(400, 'INVALID_ACCOUNT', 'Choose an active account');
  return row.id;
}

export async function createAccount({ name, type, provider, accountNumber, openingBalance = 0 }, actorId) {
  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('accounts').insert({
      name,
      type,
      provider: provider || null,
      account_number: accountNumber || null,
      opening_balance: round2(openingBalance),
    });
    await recordAudit({ actorId, entity: 'account', entityId: newId, action: 'create', after: { name, type, provider, accountNumber, openingBalance } }, trx);
    return newId;
  });
  return getAccount(id);
}

export async function updateAccount(id, { name, provider, accountNumber, active }, actorId) {
  await db.transaction(async (trx) => {
    const old = await trx('accounts').where({ id }).forUpdate().first();
    if (!old) throw new AppError(404, 'NOT_FOUND', 'Account not found');
    const next = {
      name: name ?? old.name,
      provider: provider !== undefined ? (provider || null) : old.provider,
      account_number: accountNumber !== undefined ? (accountNumber || null) : old.account_number,
      active: active !== undefined ? active : old.active,
    };
    await trx('accounts').where({ id }).update(next);
    await recordAudit({ actorId, entity: 'account', entityId: id, action: 'update', before: old, after: next }, trx);
  });
  return getAccount(id);
}

export async function getLedger(accountId, { from, to } = {}) {
  const account = await getAccount(accountId);
  const opening = from ? await balanceOf(accountId, db, from) : account.openingBalance;
  const q = db('ledger_entries').where({ account_id: accountId }).orderBy([{ column: 'entry_date' }, { column: 'id' }]);
  if (from) q.where('entry_date', '>=', from);
  if (to) q.where('entry_date', '<=', to);
  let running = opening;
  const entries = (await q).map((e) => {
    running = round2(running + Number(e.credit) - Number(e.debit));
    return {
      id: e.id,
      date: e.entry_date,
      description: e.description,
      debit: e.debit,
      credit: e.credit,
      sourceType: e.source_type,
      sourceId: e.source_id,
      balance: running,
    };
  });
  return { account, openingBalance: opening, entries, closingBalance: running };
}
