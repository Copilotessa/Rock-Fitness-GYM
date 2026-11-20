import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { todayStr } from '../members/lifecycle.js';
import { postEntry, round2 } from '../accounts/ledger.service.js';
import { resolveAccountId } from '../accounts/accounts.service.js';

const toExpense = (r) => ({
  id: r.id,
  headId: r.head_id,
  headName: r.head_name,
  accountId: r.account_id,
  accountName: r.account_name,
  date: r.expense_date,
  description: r.description,
  amount: r.amount,
  createdBy: r.created_by_name,
});

const expenseQuery = (trx = db) =>
  trx('expenses as e')
    .join('expense_heads as h', 'h.id', 'e.head_id')
    .join('accounts as a', 'a.id', 'e.account_id')
    .join('users as u', 'u.id', 'e.created_by')
    .select('e.*', 'h.name as head_name', 'a.name as account_name', 'u.display_name as created_by_name');

export async function getExpense(id, trx = db) {
  const row = await expenseQuery(trx).where('e.id', id).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Expense not found');
  return toExpense(row);
}

export async function listHeads() {
  return (await db('expense_heads').where({ active: 1 }).orderBy('name')).map((h) => ({ id: h.id, name: h.name }));
}

export async function createHead(name, actorId) {
  if (await db('expense_heads').where({ name }).first()) {
    throw new AppError(409, 'DUPLICATE', 'That head already exists');
  }
  const [id] = await db('expense_heads').insert({ name });
  await recordAudit({ actorId, entity: 'expense_head', entityId: id, action: 'create', after: { name } });
  return { id, name };
}

async function assertHead(trx, headId) {
  const head = await trx('expense_heads').where({ id: headId }).first();
  if (!head || !head.active) throw new AppError(400, 'INVALID_HEAD', 'Choose an expense head');
}

export async function createExpense(input, actor, today = todayStr()) {
  const id = await db.transaction(async (trx) => {
    await assertHead(trx, input.headId);
    const accountId = await resolveAccountId(trx, input.accountId);
    const date = input.date ?? today;
    const amount = round2(input.amount);
    const [expenseId] = await trx('expenses').insert({
      head_id: input.headId,
      account_id: accountId,
      expense_date: date,
      description: input.description,
      amount,
      created_by: actor.id,
    });
    await postEntry(trx, {
      accountId,
      date,
      debit: amount,
      description: `Expense: ${input.description}`,
      sourceType: 'expense',
      sourceId: expenseId,
      userId: actor.id,
    });
    await recordAudit({ actorId: actor.id, entity: 'expense', entityId: expenseId, action: 'create', after: { ...input, amount, accountId, date } }, trx);
    return expenseId;
  });
  return getExpense(id);
}

/**
 * Owner edit. The expense row changes; the ledger is never edited. If the amount, date or
 * account changed, a reversing credit cancels the old debit and a new debit is posted.
 */
export async function updateExpense(id, input, actor) {
  await db.transaction(async (trx) => {
    const old = await trx('expenses').where({ id }).forUpdate().first();
    if (!old) throw new AppError(404, 'NOT_FOUND', 'Expense not found');
    if (input.headId !== undefined) await assertHead(trx, input.headId);
    const accountId = input.accountId !== undefined ? await resolveAccountId(trx, input.accountId) : old.account_id;
    const next = {
      head_id: input.headId ?? old.head_id,
      account_id: accountId,
      expense_date: input.date ?? old.expense_date,
      description: input.description ?? old.description,
      amount: input.amount !== undefined ? round2(input.amount) : Number(old.amount),
    };
    const moneyChanged =
      next.account_id !== old.account_id ||
      next.expense_date !== old.expense_date ||
      next.amount !== Number(old.amount);

    await trx('expenses').where({ id }).update({ ...next, updated_by: actor.id });
    if (moneyChanged) {
      await postEntry(trx, {
        accountId: old.account_id,
        date: old.expense_date,
        credit: old.amount,
        description: `Edit of expense #${id}: old entry reversed`,
        sourceType: 'expense_edit',
        sourceId: id,
        userId: actor.id,
      });
      await postEntry(trx, {
        accountId: next.account_id,
        date: next.expense_date,
        debit: next.amount,
        description: `Expense: ${next.description}`,
        sourceType: 'expense',
        sourceId: id,
        userId: actor.id,
      });
    }
    await recordAudit(
      { actorId: actor.id, entity: 'expense', entityId: id, action: 'update', before: old, after: next },
      trx,
    );
  });
  return getExpense(id);
}

export async function listExpenses({ headId, from, to, limit = 200 } = {}) {
  const q = expenseQuery().orderBy([{ column: 'e.expense_date', order: 'desc' }, { column: 'e.id', order: 'desc' }]);
  if (headId) q.where('e.head_id', headId);
  if (from) q.where('e.expense_date', '>=', from);
  if (to) q.where('e.expense_date', '<=', to);
  const rows = (await q.limit(Math.min(Number(limit) || 200, 500))).map(toExpense);
  return { expenses: rows, total: round2(rows.reduce((s, r) => s + Number(r.amount), 0)) };
}

export async function expenseStats(today = todayStr()) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const sum = async (from, to) => {
    const r = await db('expenses').where('expense_date', '>=', from).where('expense_date', '<=', to).sum({ s: 'amount' }).first();
    return round2(Number(r.s || 0));
  };
  const top = await db('expenses as e')
    .join('expense_heads as h', 'h.id', 'e.head_id')
    .where('e.expense_date', '>=', monthStart)
    .where('e.expense_date', '<=', today)
    .groupBy('h.name')
    .select('h.name')
    .sum({ s: 'e.amount' })
    .orderBy('s', 'desc')
    .first();
  return { today: await sum(today, today), month: await sum(monthStart, today), topHead: top ? top.name : null };
}
