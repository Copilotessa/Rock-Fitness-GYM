import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, cashAccountId } from './helpers.js';

beforeEach(resetDb);
const cols = async (table) => Object.keys(await db(table).columnInfo());

describe('plan 3 schema', () => {
  it('has the expected columns', async () => {
    expect(await cols('accounts')).toEqual(
      expect.arrayContaining(['id', 'name', 'type', 'opening_balance', 'active']),
    );
    expect(await cols('ledger_entries')).toEqual(
      expect.arrayContaining([
        'id', 'account_id', 'entry_date', 'debit', 'credit', 'description',
        'source_type', 'source_id', 'created_by', 'created_at',
      ]),
    );
    expect(await cols('coupons')).toEqual(
      expect.arrayContaining(['id', 'code', 'type', 'value', 'expires_on', 'usage_limit', 'used_count', 'active']),
    );
    expect(await cols('fee_payments')).toEqual(
      expect.arrayContaining([
        'id', 'member_id', 'membership_id', 'kind', 'paid_on', 'cycle_to', 'expiry_before',
        'admission_fee', 'base_fee', 'trainer_fee', 'discount', 'coupon_id', 'discount_by',
        'late_fee', 'late_waived', 'amount_due', 'paid', 'waived', 'balance', 'commission',
        'account_id', 'received_by', 'note', 'reversed_at', 'reversed_by', 'reverse_reason',
      ]),
    );
    expect(await cols('expense_heads')).toEqual(expect.arrayContaining(['id', 'name', 'active']));
    expect(await cols('expenses')).toEqual(
      expect.arrayContaining([
        'id', 'head_id', 'account_id', 'expense_date', 'description', 'amount', 'created_by', 'updated_by',
      ]),
    );
  });

  it('seeds a cash book and returns money as numbers', async () => {
    const id = await cashAccountId();
    const acc = await db('accounts').where({ id }).first();
    expect(acc).toMatchObject({ name: 'Cash book', type: 'cash', opening_balance: 0 });
  });
});
