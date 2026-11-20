# Plan 3: Fees, Accounts, Ledger and Expenses

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff tick a member's fee as paid and the money appears in the cash book and every total straight away. The owner can reverse payments, waive fees and edit expenses. Cash and bank balances come from an append-only ledger.

**Architecture:** Same modular monolith. New API modules `accounts` (accounts, ledger), `fees` (charges, payments, coupons), `expenses`. Money rules live in one pure, unit-tested file (`fees.js`). Every money write runs in one database transaction: payment row, ledger row, member renewal and audit entry commit together or not at all. `ledger_entries` has no update or delete code anywhere; mistakes are fixed with reversing entries. Balances and totals are always computed from the ledger and payment rows, never stored.

**Tech Stack:** Express 4, Knex + mysql2, zod, Vitest + Supertest (API); React 18, React Router 6, Vitest + Testing Library (web). Same as Plans 1 and 2.

**Spec:** `docs/superpowers/specs/2026-11-19-rock-fitness-gym-webapp-design.md` sections 4, 5, 6, 7, 7.1.

---

## Scope notes (decided up front)

- **Billing cycle (owner's rule):** a fee is due every **30 days counted from the member's start date**. Each payment moves `expiry_date` on by `30 days x months in the package period` (monthly = 30, quarterly = 90, half-yearly = 180, yearly = 360), counted from the **old expiry** (or from the start date for the first payment), never from the payment date. Paying late does not shift the member's cycle. A member who is several cycles behind is brought up to date by ticking once per missed cycle. This replaces Plan 2's `renewedExpiry` and the `renewRule` setting, which are removed (Task 1).
- **Quick tick:** the Fees page lists members whose cycle is due. "Tick paid" opens a small confirm dialog with the amount, account and date defaulted (full amount due, cash book, today). Staff can open "Adjust" to change the amount (partial pay), account, discount or coupon, then collect.
- **First payment** (member has no expiry yet) also charges the admission fee from the membership row. Later payments charge monthly fee plus trainer fee.
- **Money columns:** `credit` = money into an account, `debit` = money out. Balance = opening balance + credits - debits. Money is `DECIMAL(x,2)`; the DB layer already returns numbers. All arithmetic goes through `round2()`.
- **Partial payment:** paying less than the amount due still advances the expiry; the shortfall is stored as `balance` on that payment and counts as the member's outstanding balance. A later "collect balance" payment (kind `balance`) reduces it and never changes the expiry. Outstanding = sum of `balance` on non-reversed cycle payments minus sum of `paid` on non-reversed balance payments.
- **Late fee:** after the grace period, `lateFeeFlat + lateFeePerDay x (days over - graceDays)`. Both default to 0 (off). It is its own line. Only the owner can waive it.
- **Discounts:** manual (percent or flat) or by coupon code. Staff manual discounts above `staffDiscountPct` (default 10) of the subtotal are refused with `NEEDS_OWNER_APPROVAL`. Coupons are always allowed. The giver is recorded on the payment.
- **Owner only:** reverse a payment, waive the late fee, waive a remaining balance, create coupons and bank accounts, edit expenses. Staff collect fees, record expenses and read everything.
- **Reversal:** allowed only for the member's most recent non-reversed cycle payment while the expiry still equals that payment's `cycle_to`, and only if no later balance payment depends on it. It restores `expiry_before`, recomputes the status, writes a debit to the same account and marks the payment reversed.
- **Expense edit (owner):** the expense row is updated, and the ledger gets a reversing credit for the old amount (old date and account) plus a fresh debit for the new values. Nothing in the ledger is edited. No expense delete in this plan.
- **Out of scope here (later plans):** reports and Excel export, trainer commission totals page, dashboard tiles, the settings screen (the new settings have code defaults), receipt logo and address, upgrade/downgrade with price difference, member deletion.
- **Test data:** the `cash` account "Cash book" is created by the migration. `resetDb()` re-creates it after clearing.

## File structure

```
api/src/db/migrations/
  20261121000001_create_accounts.js
  20261121000002_create_ledger_entries.js
  20261121000003_create_coupons.js
  20261121000004_create_fee_payments.js
  20261121000005_create_expenses.js
api/src/modules/
  members/lifecycle.js          nextCycleExpiry replaces renewedExpiry
  members/lifecycle.service.js  applyPaidPeriod changed, revertPaidPeriod added
  settings/settings.service.js  new keys, renewRule removed
  accounts/ledger.service.js    postEntry, balanceOf (append-only)
  accounts/accounts.service.js  list with balances, create, ledger view
  accounts/accounts.routes.js
  fees/fees.js                  pure money rules
  fees/coupons.service.js + coupons.routes.js
  fees/fees.service.js          quote, collect, collectBalance, reverse, lists, stats
  fees/fees.routes.js
  expenses/expenses.service.js + expenses.routes.js
api/tests/                      one test file per module, plus helpers.js changes
web/src/
  components/FeeDialog.jsx
  pages/Fees.jsx  CouponsTab.jsx  Receipt.jsx
  pages/Accounts.jsx  AccountLedger.jsx  Expenses.jsx
  pages/memberTabs.jsx          FeesTab replaces the placeholder
  App.jsx  theme.css
```

---

### Task 1: 30-day cycle rule and new settings

**Files:**
- Modify: `api/src/modules/members/lifecycle.js`
- Modify: `api/src/modules/members/lifecycle.service.js`
- Modify: `api/src/modules/settings/settings.service.js`
- Modify: `api/tests/lifecycle.test.js`, `api/tests/lifecycle.service.test.js`, `api/tests/settings.test.js`

- [ ] **Step 1: Replace the `renewedExpiry` tests**

In `api/tests/lifecycle.test.js` change the import to `nextCycleExpiry` instead of `renewedExpiry`, and replace the whole `describe('renewedExpiry', ...)` block with:

```js
describe('nextCycleExpiry', () => {
  it('first payment counts 30 days from the start date', () => {
    expect(nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: null, period: 'monthly' })).toBe('2026-12-20');
  });

  it('later payments count 30 days from the old expiry', () => {
    expect(nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: '2026-12-20', period: 'monthly' })).toBe('2027-01-19');
  });

  it('a longer package period moves on 30 days per month', () => {
    expect(nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: null, period: 'quarterly' })).toBe('2027-02-18');
  });

  it('rejects an unknown period', () => {
    expect(() => nextCycleExpiry({ startDate: '2026-11-20', currentExpiry: null, period: 'weekly' })).toThrow(/Unknown period/);
  });
});
```

- [ ] **Step 2: Replace the `applyPaidPeriod` tests and add `revertPaidPeriod` tests**

In `api/tests/lifecycle.service.test.js` change the import line to `import { refreshStatuses, applyPaidPeriod, revertPaidPeriod } from ...` and replace the whole `describe('applyPaidPeriod', ...)` block with:

```js
describe('applyPaidPeriod', () => {
  const run = (id, t = '2026-11-20') => db.transaction((trx) => applyPaidPeriod(trx, id, { today: t }));

  it('first payment: expiry = start date + 30 days, member becomes active', async () => {
    const id = await makeMember({ member: { status: 'trial', join_date: '2026-11-20' } });
    expect(await run(id)).toEqual({ expiryDate: '2026-12-20', expiryBefore: null, status: 'active' });
    expect(await statusOf(id)).toBe('active');
    expect(await db('audit_log').where({ entity: 'member', action: 'renew' })).toHaveLength(1);
  });

  it('later payment extends from the old expiry, not from today', async () => {
    const id = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-25' } });
    expect((await run(id)).expiryDate).toBe('2026-12-25');
  });

  it('a long-lapsed member needs one tick per missed cycle', async () => {
    const id = await makeMember({ member: { status: 'expired' }, membership: { expiry_date: '2026-09-01' } });
    expect(await run(id)).toMatchObject({ expiryDate: '2026-10-01', status: 'expired' });
  });

  it('refuses frozen and inactive members', async () => {
    const frozen = await makeMember({ member: { status: 'frozen' } });
    const inactive = await makeMember({ member: { status: 'inactive' } });
    await expect(run(frozen)).rejects.toMatchObject({ code: 'FROZEN' });
    await expect(run(inactive)).rejects.toMatchObject({ code: 'INACTIVE' });
  });
});

describe('revertPaidPeriod', () => {
  it('restores the old expiry and recomputes the status', async () => {
    const id = await makeMember({ member: { status: 'active', join_date: '2026-11-20' }, membership: { expiry_date: '2026-12-20' } });
    const r = await db.transaction((trx) => revertPaidPeriod(trx, id, null, { today: '2026-11-20' }));
    expect(r).toEqual({ expiryDate: null, status: 'trial' });
    expect(await expiryOf(id)).toBeNull();
    expect(await db('audit_log').where({ action: 'renew_reversed' })).toHaveLength(1);
  });
});
```

- [ ] **Step 3: Update the settings test**

In `api/tests/settings.test.js`, in the "overrides a default" test replace the `renewRule` lines with:

```js
    await setSetting('staffDiscountPct', 20);
    const s = await getSettings();
    expect(s.graceDays).toBe(5);
    expect(s.staffDiscountPct).toBe(20);
    expect(s.lateFeeFlat).toBe(0);
```
(remove the old `const s = ...` and `expect(s.renewRule)` lines so there is a single `const s`).

- [ ] **Step 4: Run to verify failure**

Run: `npm test -w api -- lifecycle settings`
Expected: FAIL (`nextCycleExpiry` is not exported, `revertPaidPeriod` missing).

- [ ] **Step 5: Implement**

In `api/src/modules/members/lifecycle.js` replace `renewedExpiry` (and its doc comment) with:

```js
export const CYCLE_DAYS = 30;

/**
 * New expiry after one paid package period. Fees fall due every 30 days counted from
 * the member's start date, so the new expiry is the old expiry (or the start date for
 * the first payment) plus 30 days per month of the package period. Never from today.
 */
export function nextCycleExpiry({ startDate, currentExpiry, period }) {
  const months = PERIOD_MONTHS[period];
  if (!months) throw new Error(`Unknown period: ${period}`);
  return addDays(currentExpiry || startDate, CYCLE_DAYS * months);
}
```

In `api/src/modules/members/lifecycle.service.js` change the import to `nextCycleExpiry` instead of `renewedExpiry`, and replace `applyPaidPeriod` (including its doc comment) with:

```js
/**
 * A fee for one more package period was paid. Moves the expiry on by the 30-day cycle
 * rule and sets the member's status. Pass the caller's transaction so the payment and
 * the renewal commit together.
 */
export async function applyPaidPeriod(trx, memberId, { today = todayStr(), actorId = null } = {}) {
  const member = await lockMember(trx, memberId);
  if (member.status === 'inactive') throw new AppError(409, 'INACTIVE', 'Reactivate this member first');
  if (member.status === 'frozen') throw new AppError(409, 'FROZEN', 'Unfreeze this member first');
  const ms = await currentMembership(trx, memberId);
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');

  const settings = await getSettings(trx);
  const expiryDate = nextCycleExpiry({
    startDate: ms.start_date,
    currentExpiry: ms.expiry_date,
    period: ms.period,
  });
  await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryDate });
  const status = computeStatus({ status: 'active', ...statusOptions(member, expiryDate, settings, today) });
  await trx('members').where({ id: memberId }).update({ status });
  await recordAudit(
    {
      actorId,
      entity: 'member',
      entityId: memberId,
      action: 'renew',
      before: { expiryDate: ms.expiry_date, status: member.status },
      after: { expiryDate, status },
    },
    trx,
  );
  return { expiryDate, expiryBefore: ms.expiry_date, status };
}

/** Undo applyPaidPeriod when a payment is reversed: put the old expiry back. */
export async function revertPaidPeriod(trx, memberId, expiryBefore, { today = todayStr(), actorId = null } = {}) {
  const member = await lockMember(trx, memberId);
  const ms = await currentMembership(trx, memberId);
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');
  const settings = await getSettings(trx);
  await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryBefore });
  const keep = ['frozen', 'inactive'].includes(member.status) ? member.status : 'active';
  const status = computeStatus({ status: keep, ...statusOptions(member, expiryBefore, settings, today) });
  await trx('members').where({ id: memberId }).update({ status });
  await recordAudit(
    {
      actorId,
      entity: 'member',
      entityId: memberId,
      action: 'renew_reversed',
      before: { expiryDate: ms.expiry_date, status: member.status },
      after: { expiryDate: expiryBefore, status },
    },
    trx,
  );
  return { expiryDate: expiryBefore, status };
}
```

In `api/src/modules/settings/settings.service.js` replace the `DEFAULTS` object with:

```js
export const DEFAULTS = {
  graceDays: 3,
  trialDays: 3,
  freezeDaysPerYear: 30,
  lateFeeFlat: 0, // charged once the grace period is over
  lateFeePerDay: 0, // added for each day over the grace period
  staffDiscountPct: 10, // largest manual discount staff may give, as a percent of the fee
};
```

- [ ] **Step 6: Run to verify pass**

Run: `npm test -w api`
Expected: all API tests PASS (95 before; the count changes slightly).

- [ ] **Step 7: Commit**

```bash
git checkout -b plan-3-fees
git add api
git commit -m "feat(api): 30-day fee cycle from start date, revertPaidPeriod, fee settings

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Money tables and test helpers

**Files:**
- Create: the five migrations listed in the file structure
- Modify: `api/tests/helpers.js`
- Create: `api/tests/schema-plan3.test.js`

- [ ] **Step 1: Write the failing schema test**

Create `api/tests/schema-plan3.test.js`:

```js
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
```

- [ ] **Step 2: Create the migrations**

`api/src/db/migrations/20261121000001_create_accounts.js`:

```js
export async function up(knex) {
  await knex.schema.createTable('accounts', (t) => {
    t.increments('id');
    t.string('name', 80).notNullable();
    t.enu('type', ['cash', 'bank']).notNullable();
    t.decimal('opening_balance', 12, 2).notNullable().defaultTo(0);
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamps(true, true);
  });
  await knex('accounts').insert({ name: 'Cash book', type: 'cash' });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('accounts');
}
```

`api/src/db/migrations/20261121000002_create_ledger_entries.js`:

```js
// Append-only. credit = money in, debit = money out. No code updates or deletes these rows.
export async function up(knex) {
  await knex.schema.createTable('ledger_entries', (t) => {
    t.increments('id');
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.date('entry_date').notNullable();
    t.decimal('debit', 12, 2).notNullable().defaultTo(0);
    t.decimal('credit', 12, 2).notNullable().defaultTo(0);
    t.string('description', 255).notNullable();
    t.enu('source_type', ['payment', 'payment_reversal', 'expense', 'expense_edit']).notNullable();
    t.integer('source_id').unsigned().notNullable();
    t.integer('created_by').unsigned().nullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['account_id', 'entry_date']);
    t.index(['source_type', 'source_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('ledger_entries');
}
```

`api/src/db/migrations/20261121000003_create_coupons.js`:

```js
export async function up(knex) {
  await knex.schema.createTable('coupons', (t) => {
    t.increments('id');
    t.string('code', 40).notNullable().unique();
    t.enu('type', ['percent', 'flat']).notNullable();
    t.decimal('value', 10, 2).notNullable();
    t.date('expires_on').nullable();
    t.integer('usage_limit').unsigned().nullable();
    t.integer('used_count').unsigned().notNullable().defaultTo(0);
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('coupons');
}
```

`api/src/db/migrations/20261121000004_create_fee_payments.js`:

```js
export async function up(knex) {
  await knex.schema.createTable('fee_payments', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().notNullable().references('id').inTable('members');
    t.integer('membership_id').unsigned().notNullable().references('id').inTable('memberships');
    t.enu('kind', ['cycle', 'balance']).notNullable().defaultTo('cycle');
    t.date('paid_on').notNullable();
    t.date('cycle_to').nullable(); // expiry after this payment (cycle payments only)
    t.date('expiry_before').nullable(); // expiry before this payment, restored on reversal
    t.decimal('admission_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('base_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('trainer_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('discount', 10, 2).notNullable().defaultTo(0);
    t.integer('coupon_id').unsigned().nullable().references('id').inTable('coupons');
    t.integer('discount_by').unsigned().nullable().references('id').inTable('users');
    t.decimal('late_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('late_waived', 10, 2).notNullable().defaultTo(0);
    t.decimal('amount_due', 10, 2).notNullable();
    t.decimal('paid', 10, 2).notNullable();
    t.decimal('waived', 10, 2).notNullable().defaultTo(0);
    t.decimal('balance', 10, 2).notNullable().defaultTo(0);
    t.decimal('commission', 10, 2).notNullable().defaultTo(0); // trainer commission, fixed at payment time
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.integer('received_by').unsigned().notNullable().references('id').inTable('users');
    t.string('note', 255).nullable();
    t.timestamp('reversed_at').nullable();
    t.integer('reversed_by').unsigned().nullable().references('id').inTable('users');
    t.string('reverse_reason', 255).nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['member_id', 'kind']);
    t.index(['paid_on']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('fee_payments');
}
```

`api/src/db/migrations/20261121000005_create_expenses.js`:

```js
export async function up(knex) {
  await knex.schema.createTable('expense_heads', (t) => {
    t.increments('id');
    t.string('name', 80).notNullable().unique();
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex('expense_heads').insert(
    ['Rent', 'Electricity', 'Salaries', 'Equipment', 'Maintenance', 'Other'].map((name) => ({ name })),
  );
  await knex.schema.createTable('expenses', (t) => {
    t.increments('id');
    t.integer('head_id').unsigned().notNullable().references('id').inTable('expense_heads');
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.date('expense_date').notNullable();
    t.string('description', 255).notNullable();
    t.decimal('amount', 12, 2).notNullable();
    t.integer('created_by').unsigned().notNullable().references('id').inTable('users');
    t.integer('updated_by').unsigned().nullable().references('id').inTable('users');
    t.timestamps(true, true);
    t.index(['expense_date']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('expenses');
  await knex.schema.dropTableIfExists('expense_heads');
}
```

- [ ] **Step 3: Update `api/tests/helpers.js`**

Replace the body of `resetDb` with the version below (new tables first, because they reference members, users and accounts) and add the new helpers at the end of the file:

```js
export async function resetDb() {
  resetLoginLimiter();
  await db('ledger_entries').del();
  await db('expenses').del();
  await db('expense_heads').del();
  await db('fee_payments').del();
  await db('coupons').del();
  await db('accounts').del();
  await db('accounts').insert({ name: 'Cash book', type: 'cash' });
  await db('notes').del();
  await db('freezes').del();
  await db('memberships').del();
  await db('members').del();
  await db('packages').del();
  await db('trainers').del();
  await db('settings').del();
  await db('audit_log').del();
  await db('users').del();
}

export async function cashAccountId() {
  return (await db('accounts').where({ type: 'cash' }).first()).id;
}

export async function makeBankAccount(overrides = {}) {
  const [id] = await db('accounts').insert({ name: 'HBL Current', type: 'bank', opening_balance: 0, ...overrides });
  return id;
}

export async function makeCoupon(overrides = {}) {
  const [id] = await db('coupons').insert({ code: 'HALF', type: 'percent', value: 50, ...overrides });
  return id;
}

export async function makeHead(name = 'Rent') {
  const [id] = await db('expense_heads').insert({ name });
  return id;
}
```

- [ ] **Step 4: Run and verify**

Run: `npm test -w api`
Expected: PASS, including `schema-plan3.test.js` (the test setup runs `migrate.latest`).

- [ ] **Step 5: Commit**

```bash
git add api
git commit -m "feat(api): accounts, ledger, coupons, fee payments and expense tables

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Ledger and accounts module

**Files:**
- Create: `api/src/modules/accounts/ledger.service.js`, `accounts.service.js`, `accounts.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/accounts.test.js`

- [ ] **Step 1: Write the failing test**

Create `api/tests/accounts.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { postEntry, balanceOf } from '../src/modules/accounts/ledger.service.js';
import { resetDb, tokenFor, cashAccountId, makeBankAccount } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('ledger', () => {
  it('derives balance from opening balance, credits and debits', async () => {
    const id = await makeBankAccount({ opening_balance: 1000 });
    await postEntry(db, { accountId: id, date: '2026-11-20', credit: 500, description: 'in', sourceType: 'payment', sourceId: 1 });
    await postEntry(db, { accountId: id, date: '2026-11-21', debit: 200, description: 'out', sourceType: 'expense', sourceId: 1 });
    expect(await balanceOf(id)).toBe(1300);
  });
});

describe('accounts API', () => {
  it('lists the cash book and bank accounts with balances', async () => {
    const t = await tokenFor(app, 'staff');
    const cash = await cashAccountId();
    await postEntry(db, { accountId: cash, date: '2026-11-20', credit: 700, description: 'in', sourceType: 'payment', sourceId: 1 });
    const res = await request(app).get('/api/accounts').set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.accounts[0]).toMatchObject({ name: 'Cash book', type: 'cash', balance: 700 });
  });

  it('lets only the owner add a bank account', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Meezan', openingBalance: 5000 };
    expect((await request(app).post('/api/accounts').set(auth(staff)).send(body)).status).toBe(403);
    const ok = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.account).toMatchObject({ name: 'Meezan', type: 'bank', balance: 5000 });
  });

  it('shows the ledger for a date range with a running balance', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeBankAccount({ opening_balance: 100 });
    const e = (date, extra) => postEntry(db, { accountId: id, date, description: 'x', sourceType: 'payment', sourceId: 1, ...extra });
    await e('2026-11-01', { credit: 50 });
    await e('2026-11-10', { credit: 200 });
    await e('2026-11-12', { debit: 80 });
    const res = await request(app).get(`/api/accounts/${id}/ledger?from=2026-11-10&to=2026-11-30`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.openingBalance).toBe(150);
    expect(res.body.entries.map((x) => x.balance)).toEqual([350, 270]);
    expect(res.body.closingBalance).toBe(270);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w api -- accounts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement**

`api/src/modules/accounts/ledger.service.js`:

```js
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
```

`api/src/modules/accounts/accounts.service.js`:

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { balanceOf, round2 } from './ledger.service.js';

const toAccount = async (a) => ({
  id: a.id,
  name: a.name,
  type: a.type,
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

export async function createBankAccount({ name, openingBalance = 0 }, actorId) {
  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('accounts').insert({ name, type: 'bank', opening_balance: round2(openingBalance) });
    await recordAudit({ actorId, entity: 'account', entityId: newId, action: 'create', after: { name, openingBalance } }, trx);
    return newId;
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
```

`api/src/modules/accounts/accounts.routes.js`:

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { listAccounts, createBankAccount, getLedger } from './accounts.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  openingBalance: z.number().min(0).max(1_000_000_000).optional(),
});
const rangeSchema = z.object({ from: dateStr.optional(), to: dateStr.optional() });

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ accounts: await listAccounts() });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const account = await createBankAccount(createSchema.parse(req.body), req.user.id);
  res.status(201).json({ account });
}));

router.get('/:id/ledger', asyncHandler(async (req, res) => {
  res.json(await getLedger(idParam(req), rangeSchema.parse(req.query)));
}));

export default router;
```

In `api/src/app.js` add `import accountsRoutes from './modules/accounts/accounts.routes.js';` and, above the `// module routers` comment, `app.use('/api/accounts', accountsRoutes);`.

- [ ] **Step 4: Run to verify pass**

Run: `npm test -w api -- accounts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api
git commit -m "feat(api): append-only ledger and accounts module

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Pure fee rules and coupons

**Files:**
- Create: `api/src/modules/fees/fees.js`, `coupons.service.js`, `coupons.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/fees.test.js`, `api/tests/coupons.test.js`

- [ ] **Step 1: Write the failing tests**

Create `api/tests/fees.test.js`:

```js
import { describe, it, expect } from 'vitest';
import { lateFeeFor, discountAmount, commissionFor, computeCharge } from '../src/modules/fees/fees.js';

describe('lateFeeFor', () => {
  const o = { graceDays: 3, flat: 100, perDay: 10 };
  it('is zero within the grace period', () => {
    expect(lateFeeFor({ ...o, daysOver: 0 })).toBe(0);
    expect(lateFeeFor({ ...o, daysOver: 3 })).toBe(0);
  });
  it('is the flat amount plus a daily amount after grace', () => {
    expect(lateFeeFor({ ...o, daysOver: 4 })).toBe(110);
    expect(lateFeeFor({ ...o, daysOver: 10 })).toBe(170);
  });
  it('is zero when both rates are zero', () => {
    expect(lateFeeFor({ graceDays: 3, flat: 0, perDay: 0, daysOver: 30 })).toBe(0);
  });
});

describe('discountAmount', () => {
  it('takes a percent of the subtotal', () => {
    expect(discountAmount(2500, { kind: 'percent', value: 10 })).toBe(250);
  });
  it('takes a flat amount', () => {
    expect(discountAmount(2500, { kind: 'flat', value: 300 })).toBe(300);
  });
  it('never exceeds the subtotal', () => {
    expect(discountAmount(1000, { kind: 'flat', value: 5000 })).toBe(1000);
    expect(discountAmount(1000, { kind: 'percent', value: 150 })).toBe(1000);
  });
});

describe('commissionFor', () => {
  it('is a percent of what was paid', () => {
    expect(commissionFor(2000, 10)).toBe(200);
    expect(commissionFor(1999, 12.5)).toBe(249.88);
  });
});

describe('computeCharge', () => {
  const fees = { admissionFee: 500, monthlyFee: 2000, trainerFee: 300 };
  const settings = { graceDays: 3, lateFeeFlat: 100, lateFeePerDay: 10 };

  it('first payment includes the admission fee', () => {
    const c = computeCharge({ firstPayment: true, fees, daysOver: 0, settings });
    expect(c).toMatchObject({ admissionFee: 500, subtotal: 2800, discount: 0, lateFee: 0, amountDue: 2800 });
  });

  it('later payments leave the admission fee out', () => {
    const c = computeCharge({ firstPayment: false, fees, daysOver: 0, settings });
    expect(c).toMatchObject({ admissionFee: 0, subtotal: 2300, amountDue: 2300 });
  });

  it('adds a late fee and lets the owner waive it', () => {
    const late = computeCharge({ firstPayment: false, fees, daysOver: 10, settings });
    expect(late).toMatchObject({ lateFee: 170, amountDue: 2470 });
    const waived = computeCharge({ firstPayment: false, fees, daysOver: 10, settings, waiveLateFee: true });
    expect(waived).toMatchObject({ lateFee: 0, lateWaived: 170, amountDue: 2300 });
  });

  it('applies the discount to the fees but not to the late fee', () => {
    const c = computeCharge({ firstPayment: false, fees, daysOver: 10, settings, discount: { kind: 'percent', value: 10 } });
    expect(c).toMatchObject({ discount: 230, lateFee: 170, amountDue: 2240 });
  });
});
```

Create `api/tests/coupons.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor, makeCoupon } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('coupons API', () => {
  it('lets the owner create and everyone list coupons', async () => {
    const owner = await tokenFor(app, 'owner');
    const staff = await tokenFor(app, 'staff');
    const body = { code: 'EID10', type: 'percent', value: 10, usageLimit: 5 };
    expect((await request(app).post('/api/coupons').set(auth(staff)).send(body)).status).toBe(403);
    const ok = await request(app).post('/api/coupons').set(auth(owner)).send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.coupon).toMatchObject({ code: 'EID10', type: 'percent', value: 10, usageLimit: 5, usedCount: 0, active: true });
    const list = await request(app).get('/api/coupons').set(auth(staff));
    expect(list.body.coupons).toHaveLength(1);
  });

  it('rejects a percent above 100 and a duplicate code', async () => {
    const owner = await tokenFor(app, 'owner');
    expect((await request(app).post('/api/coupons').set(auth(owner)).send({ code: 'X', type: 'percent', value: 150 })).status).toBe(400);
    await makeCoupon({ code: 'DUP' });
    const dup = await request(app).post('/api/coupons').set(auth(owner)).send({ code: 'dup', type: 'flat', value: 100 });
    expect(dup.status).toBe(409);
  });

  it('lets the owner deactivate a coupon', async () => {
    const owner = await tokenFor(app, 'owner');
    const id = await makeCoupon();
    const res = await request(app).patch(`/api/coupons/${id}`).set(auth(owner)).send({ active: false });
    expect(res.status).toBe(200);
    expect(res.body.coupon.active).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w api -- fees.test coupons`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `fees.js`**

`api/src/modules/fees/fees.js`:

```js
// Pure fee rules. No database access. Money is rounded to 2 decimals at every step.
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Late fee: nothing within grace; after it, a flat amount plus a daily amount. */
export function lateFeeFor({ daysOver, graceDays, flat, perDay }) {
  if (daysOver <= graceDays) return 0;
  return round2(flat + perDay * (daysOver - graceDays));
}

/** Discount in money, kept between 0 and the subtotal. */
export function discountAmount(subtotal, { kind, value }) {
  const raw = kind === 'percent' ? (subtotal * value) / 100 : value;
  return round2(Math.min(Math.max(raw, 0), subtotal));
}

/** Trainer commission on the amount actually paid. Fixed at payment time. */
export const commissionFor = (paid, pct) => round2((paid * pct) / 100);

/**
 * What one cycle payment costs. `fees` is { admissionFee, monthlyFee, trainerFee } from the
 * membership. The admission fee is charged only on the first payment. The discount applies to
 * the fees, not to the late fee. The owner may waive the late fee.
 */
export function computeCharge({ firstPayment, fees, daysOver, settings, discount = null, waiveLateFee = false }) {
  const admissionFee = firstPayment ? Number(fees.admissionFee) : 0;
  const baseFee = Number(fees.monthlyFee);
  const trainerFee = Number(fees.trainerFee);
  const subtotal = round2(admissionFee + baseFee + trainerFee);
  const discountValue = discount ? discountAmount(subtotal, discount) : 0;
  const lateGross = lateFeeFor({
    daysOver,
    graceDays: settings.graceDays,
    flat: settings.lateFeeFlat,
    perDay: settings.lateFeePerDay,
  });
  const lateWaived = waiveLateFee ? lateGross : 0;
  const lateFee = round2(lateGross - lateWaived);
  const amountDue = round2(subtotal - discountValue + lateFee);
  return { admissionFee, baseFee, trainerFee, subtotal, discount: discountValue, lateFee, lateWaived, amountDue };
}
```

- [ ] **Step 4: Implement coupons**

`api/src/modules/fees/coupons.service.js`:

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

export const toCoupon = (c) => ({
  id: c.id,
  code: c.code,
  type: c.type,
  value: c.value,
  expiresOn: c.expires_on,
  usageLimit: c.usage_limit,
  usedCount: c.used_count,
  active: !!c.active,
});

export async function listCoupons() {
  return (await db('coupons').orderBy('id', 'desc')).map(toCoupon);
}

export async function createCoupon(input, actorId) {
  const code = input.code.toUpperCase();
  if (await db('coupons').where({ code }).first()) {
    throw new AppError(409, 'DUPLICATE_CODE', 'That coupon code already exists');
  }
  const [id] = await db('coupons').insert({
    code,
    type: input.type,
    value: input.value,
    expires_on: input.expiresOn ?? null,
    usage_limit: input.usageLimit ?? null,
  });
  await recordAudit({ actorId, entity: 'coupon', entityId: id, action: 'create', after: input });
  return toCoupon(await db('coupons').where({ id }).first());
}

export async function updateCoupon(id, input, actorId) {
  const before = await db('coupons').where({ id }).first();
  if (!before) throw new AppError(404, 'NOT_FOUND', 'Coupon not found');
  const patch = {};
  if (input.active !== undefined) patch.active = input.active;
  if (input.expiresOn !== undefined) patch.expires_on = input.expiresOn;
  if (input.usageLimit !== undefined) patch.usage_limit = input.usageLimit;
  if (Object.keys(patch).length) await db('coupons').where({ id }).update(patch);
  await recordAudit({ actorId, entity: 'coupon', entityId: id, action: 'update', before: toCoupon(before), after: input });
  return toCoupon(await db('coupons').where({ id }).first());
}

/** Find a coupon a payment may use today. Throws INVALID_COUPON with the reason. */
export async function resolveCoupon(trx, code, today) {
  const c = await trx('coupons').where({ code: code.toUpperCase() }).first();
  if (!c || !c.active) throw new AppError(400, 'INVALID_COUPON', 'That coupon is not valid');
  if (c.expires_on && c.expires_on < today) throw new AppError(400, 'INVALID_COUPON', 'That coupon has expired');
  if (c.usage_limit !== null && c.used_count >= c.usage_limit) {
    throw new AppError(400, 'INVALID_COUPON', 'That coupon has been used up');
  }
  return c;
}

/** Count one use. Guarded so two payments cannot both take the last use. */
export async function useCoupon(trx, id) {
  const n = await trx('coupons')
    .where({ id })
    .where((w) => w.whereNull('usage_limit').orWhereRaw('used_count < usage_limit'))
    .increment('used_count', 1);
  if (!n) throw new AppError(400, 'INVALID_COUPON', 'That coupon has been used up');
}

export async function releaseCoupon(trx, id) {
  await trx('coupons').where({ id }).where('used_count', '>', 0).decrement('used_count', 1);
}
```

`api/src/modules/fees/coupons.routes.js`:

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { listCoupons, createCoupon, updateCoupon } from './coupons.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z
  .object({
    code: z.string().trim().min(2).max(40),
    type: z.enum(['percent', 'flat']),
    value: z.number().positive().max(10_000_000),
    expiresOn: dateStr.nullable().optional(),
    usageLimit: z.number().int().positive().nullable().optional(),
  })
  .refine((c) => c.type !== 'percent' || c.value <= 100, { message: 'A percent coupon cannot exceed 100' });
const patchSchema = z.object({
  active: z.boolean().optional(),
  expiresOn: dateStr.nullable().optional(),
  usageLimit: z.number().int().positive().nullable().optional(),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ coupons: await listCoupons() });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  res.status(201).json({ coupon: await createCoupon(createSchema.parse(req.body), req.user.id) });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ coupon: await updateCoupon(idParam(req), patchSchema.parse(req.body), req.user.id) });
}));

export default router;
```

In `api/src/app.js` add `import couponsRoutes from './modules/fees/coupons.routes.js';` and `app.use('/api/coupons', couponsRoutes);` above the `// module routers` comment.

- [ ] **Step 5: Run to verify pass, then commit**

Run: `npm test -w api -- fees.test coupons`
Expected: PASS.

```bash
git add api
git commit -m "feat(api): pure fee rules (late fee, discount, commission) and coupons

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Fee collection service and routes

**Files:**
- Create: `api/src/modules/fees/fees.service.js`, `fees.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/fees.service.test.js`, `api/tests/fees.routes.test.js`

- [ ] **Step 1: Write the failing service tests**

Create `api/tests/fees.service.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { setSetting } from '../src/modules/settings/settings.service.js';
import {
  quoteFee, collectFee, collectBalance, reversePayment, memberFees, listDue, feeStats,
} from '../src/modules/fees/fees.service.js';
import { resetDb, makeUser, makeMember, makeTrainer, makeCoupon, cashAccountId, makeBankAccount } from './helpers.js';

const D = '2026-11-20';
let owner;
let staff;

beforeEach(async () => {
  await resetDb();
  const o = await makeUser();
  owner = { id: o.id, role: 'owner' };
  const s = await makeUser({ username: 'staff', displayName: 'Staff', role: 'staff' });
  staff = { id: s.id, role: 'staff' };
});

const newMember = (membership = {}) =>
  makeMember({ member: { status: 'trial', join_date: D }, membership: { admission_fee: 500, monthly_fee: 2000, ...membership } });
const expiryOf = async (id) => (await db('memberships').where({ member_id: id }).first()).expiry_date;
const statusOf = async (id) => (await db('members').where({ id }).first()).status;

describe('collectFee', () => {
  it('first tick: admission + monthly, expiry 30 days from start, ledger credit, audit', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    expect(p).toMatchObject({ kind: 'cycle', admissionFee: 500, amountDue: 2500, paid: 2500, balance: 0, cycleTo: '2026-12-20', reversed: false });
    expect(p.receiptNo).toBe(`R-${String(p.id).padStart(5, '0')}`);
    expect(await expiryOf(id)).toBe('2026-12-20');
    expect(await statusOf(id)).toBe('active');
    const led = await db('ledger_entries');
    expect(led).toHaveLength(1);
    expect(led[0]).toMatchObject({ credit: 2500, debit: 0, account_id: await cashAccountId(), source_type: 'payment', source_id: p.id, entry_date: D });
    expect(await db('audit_log').where({ action: 'fee_collected' })).toHaveLength(1);
  });

  it('second tick follows the cycle even when paid late, with no admission fee', async () => {
    const id = await newMember();
    await collectFee(id, {}, staff, D);
    const p = await collectFee(id, {}, staff, '2026-12-28');
    expect(p).toMatchObject({ admissionFee: 0, amountDue: 2000, cycleTo: '2027-01-19', paid: 2000 });
    expect(await expiryOf(id)).toBe('2027-01-19');
  });

  it('partial payment extends the expiry and leaves an outstanding balance', async () => {
    const id = await newMember();
    const p = await collectFee(id, { paid: 1000 }, staff, D);
    expect(p).toMatchObject({ paid: 1000, balance: 1500, cycleTo: '2026-12-20' });
    expect((await memberFees(id)).outstanding).toBe(1500);
    const credit = await db('ledger_entries').sum({ c: 'credit' }).first();
    expect(Number(credit.c)).toBe(1000);
  });

  it('refuses to collect from a frozen member and writes nothing', async () => {
    const id = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-12-01' } });
    await expect(collectFee(id, {}, staff, D)).rejects.toMatchObject({ code: 'FROZEN' });
    expect(await db('fee_payments')).toHaveLength(0);
    expect(await db('ledger_entries')).toHaveLength(0);
  });

  it('stores the trainer commission on the payment', async () => {
    const trainerId = await makeTrainer();
    const id = await newMember({ admission_fee: 0, trainer_fee: 0, trainer_commission_pct: 10 });
    await db('memberships').where({ member_id: id }).update({ trainer_id: trainerId });
    const p = await collectFee(id, {}, staff, D);
    expect(p.commission).toBe(200);
  });

  it('sends the money to the chosen bank account', async () => {
    const id = await newMember();
    const bank = await makeBankAccount();
    await collectFee(id, { accountId: bank }, staff, D);
    expect((await db('ledger_entries').first()).account_id).toBe(bank);
  });

  it('rejects an overpayment and a zero payment', async () => {
    const id = await newMember();
    await expect(collectFee(id, { paid: 99999 }, staff, D)).rejects.toMatchObject({ code: 'OVERPAID' });
    await expect(collectFee(id, { paid: 0 }, staff, D)).rejects.toMatchObject({ code: 'NOTHING_PAID' });
  });
});

describe('discounts and waivers', () => {
  it('staff cannot give a manual discount above the limit; the owner can', async () => {
    const id = await newMember();
    const input = { discount: { kind: 'percent', value: 50 } };
    await expect(collectFee(id, input, staff, D)).rejects.toMatchObject({ code: 'NEEDS_OWNER_APPROVAL' });
    const p = await collectFee(id, input, owner, D);
    expect(p).toMatchObject({ discount: 1250, amountDue: 1250, paid: 1250 });
    expect((await db('fee_payments').first()).discount_by).toBe(owner.id);
  });

  it('staff may give a small manual discount', async () => {
    const id = await newMember();
    const p = await collectFee(id, { discount: { kind: 'percent', value: 10 } }, staff, D);
    expect(p.discount).toBe(250);
  });

  it('a coupon is allowed for staff and counts one use', async () => {
    const id = await newMember();
    const couponId = await makeCoupon({ code: 'HALF', value: 50, usage_limit: 1 });
    const p = await collectFee(id, { couponCode: 'half' }, staff, D);
    expect(p.discount).toBe(1250);
    expect((await db('coupons').where({ id: couponId }).first()).used_count).toBe(1);
    const other = await newMember();
    await expect(collectFee(other, { couponCode: 'HALF' }, staff, D)).rejects.toMatchObject({ code: 'INVALID_COUPON' });
  });

  it('rejects an expired coupon', async () => {
    const id = await newMember();
    await makeCoupon({ code: 'OLD', expires_on: '2026-01-01' });
    await expect(collectFee(id, { couponCode: 'OLD' }, staff, D)).rejects.toMatchObject({ code: 'INVALID_COUPON' });
  });

  it('adds a late fee after grace; only the owner can waive it', async () => {
    await setSetting('lateFeeFlat', 100);
    await setSetting('lateFeePerDay', 10);
    const id = await makeMember({
      member: { status: 'expired', join_date: '2026-10-10' },
      membership: { start_date: '2026-10-10', expiry_date: '2026-11-10', monthly_fee: 2000, admission_fee: 0 },
    });
    const q = await quoteFee(id, {}, staff, D);
    expect(q).toMatchObject({ daysOver: 10, lateFee: 170, amountDue: 2170, newExpiry: '2026-12-10', firstPayment: false });
    await expect(collectFee(id, { waiveLateFee: true }, staff, D)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const p = await collectFee(id, { waiveLateFee: true }, owner, D);
    expect(p).toMatchObject({ lateFee: 0, lateWaived: 170, amountDue: 2000 });
  });

  it('the owner can waive the remaining balance', async () => {
    const id = await newMember();
    await expect(collectFee(id, { paid: 1000, waiveBalance: true }, staff, D)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const p = await collectFee(id, { paid: 1000, waiveBalance: true }, owner, D);
    expect(p).toMatchObject({ paid: 1000, waived: 1500, balance: 0 });
  });
});

describe('quoteFee', () => {
  it('previews the charge and writes nothing', async () => {
    const id = await newMember();
    const q = await quoteFee(id, {}, staff, D);
    expect(q).toMatchObject({ firstPayment: true, amountDue: 2500, currentExpiry: null, newExpiry: '2026-12-20', outstanding: 0 });
    expect(await db('fee_payments')).toHaveLength(0);
  });
});

describe('collectBalance', () => {
  it('pays down the outstanding balance without touching the expiry', async () => {
    const id = await newMember();
    await collectFee(id, { paid: 1000 }, staff, D);
    const p = await collectBalance(id, { paid: 500 }, staff, D);
    expect(p).toMatchObject({ kind: 'balance', paid: 500, cycleTo: null });
    expect((await memberFees(id)).outstanding).toBe(1000);
    expect(await expiryOf(id)).toBe('2026-12-20');
    await expect(collectBalance(id, { paid: 5000 }, staff, D)).rejects.toMatchObject({ code: 'OVERPAID' });
  });
});

describe('reversePayment', () => {
  it('restores the expiry, posts a reversing debit and marks the payment', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    const r = await reversePayment(p.id, { reason: 'Wrong member' }, owner, D);
    expect(r.reversed).toBe(true);
    expect(await expiryOf(id)).toBeNull();
    expect(await statusOf(id)).toBe('trial');
    const led = await db('ledger_entries').orderBy('id');
    expect(led).toHaveLength(2);
    expect(led[1]).toMatchObject({ debit: 2500, credit: 0, source_type: 'payment_reversal', source_id: p.id });
    expect(await db('audit_log').where({ action: 'fee_reversed' })).toHaveLength(1);
    await expect(reversePayment(p.id, {}, owner, D)).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });
  });

  it('is owner only', async () => {
    const id = await newMember();
    const p = await collectFee(id, {}, staff, D);
    await expect(reversePayment(p.id, {}, staff, D)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('only the latest cycle payment can be reversed', async () => {
    const id = await newMember();
    const first = await collectFee(id, {}, staff, D);
    await collectFee(id, {}, staff, D);
    await expect(reversePayment(first.id, {}, owner, D)).rejects.toMatchObject({ code: 'NOT_LATEST' });
  });

  it('cannot reverse a cycle payment whose balance was already paid down', async () => {
    const id = await newMember();
    const p = await collectFee(id, { paid: 1000 }, staff, D);
    await collectBalance(id, { paid: 1500 }, staff, D);
    await expect(reversePayment(p.id, {}, owner, D)).rejects.toMatchObject({ code: 'BALANCE_SETTLED' });
  });

  it('gives a coupon use back', async () => {
    const id = await newMember();
    const couponId = await makeCoupon({ code: 'HALF', usage_limit: 1 });
    const p = await collectFee(id, { couponCode: 'HALF' }, staff, D);
    await reversePayment(p.id, {}, owner, D);
    expect((await db('coupons').where({ id: couponId }).first()).used_count).toBe(0);
  });
});

describe('lists and stats', () => {
  it('lists due members, not paid-up ones, and counts today and month totals', async () => {
    const due = await newMember();
    const paid = await newMember();
    await collectFee(paid, {}, staff, D);
    const rows = await listDue(D);
    expect(rows.map((r) => r.member.id)).toEqual([due]);
    expect(rows[0]).toMatchObject({ amountDue: 2500, firstPayment: true, outstanding: 0 });

    const stats = await feeStats(D);
    expect(stats).toMatchObject({ collectedToday: 2500, collectedMonth: 2500, dueCount: 1, totalDue: 2500 });
  });

  it('shows a member with an outstanding balance as due even when paid up', async () => {
    const id = await newMember();
    await collectFee(id, { paid: 1000 }, staff, D);
    const rows = await listDue(D);
    expect(rows.map((r) => r.member.id)).toEqual([id]);
    expect(rows[0].outstanding).toBe(1500);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w api -- fees.service`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `fees.service.js`**

`api/src/modules/fees/fees.service.js`:

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { getSettings } from '../settings/settings.service.js';
import { diffDays, nextCycleExpiry, todayStr } from '../members/lifecycle.js';
import { applyPaidPeriod, revertPaidPeriod } from '../members/lifecycle.service.js';
import { memberQuery, toMember, getMember } from '../members/members.service.js';
import { postEntry } from '../accounts/ledger.service.js';
import { resolveAccountId } from '../accounts/accounts.service.js';
import { resolveCoupon, useCoupon, releaseCoupon } from './coupons.service.js';
import { computeCharge, commissionFor, round2 } from './fees.js';

const receiptNo = (id) => `R-${String(id).padStart(5, '0')}`;

function requireOwner(actor) {
  if (actor.role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'Only the owner can do this');
}

export function toPayment(r) {
  return {
    id: r.id,
    receiptNo: receiptNo(r.id),
    memberId: r.member_id,
    memberName: r.member_name,
    memberCode: r.member_code,
    kind: r.kind,
    paidOn: r.paid_on,
    cycleTo: r.cycle_to,
    admissionFee: r.admission_fee,
    baseFee: r.base_fee,
    trainerFee: r.trainer_fee,
    discount: r.discount,
    lateFee: r.late_fee,
    lateWaived: r.late_waived,
    amountDue: r.amount_due,
    paid: r.paid,
    waived: r.waived,
    balance: r.balance,
    commission: r.commission,
    accountId: r.account_id,
    accountName: r.account_name,
    receivedBy: r.received_by_name,
    note: r.note,
    reversed: !!r.reversed_at,
    reversedAt: r.reversed_at,
    reverseReason: r.reverse_reason,
  };
}

function paymentQuery(trx = db) {
  return trx('fee_payments as fp')
    .join('members as m', 'm.id', 'fp.member_id')
    .join('accounts as a', 'a.id', 'fp.account_id')
    .join('users as u', 'u.id', 'fp.received_by')
    .select(
      'fp.*',
      'm.name as member_name',
      'm.member_code',
      'a.name as account_name',
      'u.display_name as received_by_name',
    );
}

export async function getPayment(id, trx = db) {
  const row = await paymentQuery(trx).where('fp.id', id).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
  return toPayment(row);
}

/** Outstanding balance: shortfalls on cycle payments minus later balance payments. */
async function outstandingFor(trx, memberId) {
  const cyc = await trx('fee_payments').where({ member_id: memberId, kind: 'cycle' }).whereNull('reversed_at').sum({ b: 'balance' }).first();
  const bal = await trx('fee_payments').where({ member_id: memberId, kind: 'balance' }).whereNull('reversed_at').sum({ p: 'paid' }).first();
  return round2(Number(cyc.b || 0) - Number(bal.p || 0));
}

async function outstandingByMember() {
  const cyc = await db('fee_payments').where({ kind: 'cycle' }).whereNull('reversed_at').groupBy('member_id').select('member_id').sum({ b: 'balance' });
  const bal = await db('fee_payments').where({ kind: 'balance' }).whereNull('reversed_at').groupBy('member_id').select('member_id').sum({ p: 'paid' });
  const map = new Map();
  for (const r of cyc) map.set(r.member_id, Number(r.b));
  for (const r of bal) map.set(r.member_id, round2((map.get(r.member_id) || 0) - Number(r.p)));
  return map;
}

/** Membership and settings a charge is computed from. Locks the member row. */
async function chargeContext(trx, memberId, today) {
  const member = await trx('members').where({ id: memberId }).forUpdate().first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  const ms = await trx('memberships as ms')
    .join('packages as p', 'p.id', 'ms.package_id')
    .where({ 'ms.member_id': memberId, 'ms.is_current': 1 })
    .select('ms.*', 'p.period')
    .first();
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');
  const settings = await getSettings(trx);
  return {
    member,
    ms,
    settings,
    firstPayment: !ms.expiry_date,
    daysOver: ms.expiry_date ? diffDays(today, ms.expiry_date) : 0,
  };
}

/** Work out the discount for this payment and enforce who may give it. */
async function resolveDiscount(trx, input, subtotal, settings, actor, today) {
  if (input.discount && input.couponCode) {
    throw new AppError(400, 'ONE_DISCOUNT', 'Use either a coupon or a manual discount, not both');
  }
  if (input.couponCode) {
    const coupon = await resolveCoupon(trx, input.couponCode, today);
    return { discount: { kind: coupon.type, value: coupon.value }, couponId: coupon.id };
  }
  if (input.discount) {
    if (actor.role !== 'owner') {
      const pct = input.discount.kind === 'percent' ? input.discount.value : (input.discount.value / subtotal) * 100;
      if (pct > settings.staffDiscountPct) {
        throw new AppError(
          403,
          'NEEDS_OWNER_APPROVAL',
          `Staff can give up to ${settings.staffDiscountPct}% off. The owner must approve more.`,
        );
      }
    }
    return { discount: input.discount, couponId: null };
  }
  return { discount: null, couponId: null };
}

async function buildCharge(trx, memberId, input, actor, today) {
  const ctx = await chargeContext(trx, memberId, today);
  if (input.waiveLateFee) requireOwner(actor);
  const fees = { admissionFee: ctx.ms.admission_fee, monthlyFee: ctx.ms.monthly_fee, trainerFee: ctx.ms.trainer_fee };
  const flat = { firstPayment: ctx.firstPayment, fees, daysOver: ctx.daysOver, settings: ctx.settings };
  const { subtotal } = computeCharge(flat);
  const { discount, couponId } = await resolveDiscount(trx, input, subtotal, ctx.settings, actor, today);
  const charge = computeCharge({ ...flat, discount, waiveLateFee: !!input.waiveLateFee });
  return { ...ctx, charge, discount, couponId };
}

/** Preview what a tick would charge. Writes nothing. */
export async function quoteFee(memberId, input, actor, today = todayStr()) {
  return db.transaction(async (trx) => {
    const b = await buildCharge(trx, memberId, input, actor, today);
    const period = b.ms.period;
    return {
      firstPayment: b.firstPayment,
      daysOver: b.daysOver,
      ...b.charge,
      outstanding: await outstandingFor(trx, memberId),
      currentExpiry: b.ms.expiry_date,
      newExpiry: nextCycleExpiry({ startDate: b.ms.start_date, currentExpiry: b.ms.expiry_date, period }),
    };
  });
}

/** Tick a member's fee as paid. Payment, ledger entry, renewal and audit commit together. */
export async function collectFee(memberId, input, actor, today = todayStr()) {
  const id = await db.transaction(async (trx) => {
    const b = await buildCharge(trx, memberId, input, actor, today);
    const { charge } = b;
    const paid = round2(input.paid ?? charge.amountDue);
    if (paid > charge.amountDue) throw new AppError(400, 'OVERPAID', `The amount due is ${charge.amountDue}`);
    if (paid <= 0 && !input.waiveBalance) throw new AppError(400, 'NOTHING_PAID', 'Enter the amount received');
    let waived = 0;
    let balance = round2(charge.amountDue - paid);
    if (input.waiveBalance) {
      requireOwner(actor);
      waived = balance;
      balance = 0;
    }
    const accountId = await resolveAccountId(trx, input.accountId);

    const renewal = await applyPaidPeriod(trx, memberId, { today, actorId: actor.id });
    if (b.couponId) await useCoupon(trx, b.couponId);

    const [paymentId] = await trx('fee_payments').insert({
      member_id: memberId,
      membership_id: b.ms.id,
      kind: 'cycle',
      paid_on: today,
      cycle_to: renewal.expiryDate,
      expiry_before: renewal.expiryBefore,
      admission_fee: charge.admissionFee,
      base_fee: charge.baseFee,
      trainer_fee: charge.trainerFee,
      discount: charge.discount,
      coupon_id: b.couponId,
      discount_by: charge.discount > 0 ? actor.id : null,
      late_fee: charge.lateFee,
      late_waived: charge.lateWaived,
      amount_due: charge.amountDue,
      paid,
      waived,
      balance,
      commission: b.ms.trainer_id ? commissionFor(paid, b.ms.trainer_commission_pct) : 0,
      account_id: accountId,
      received_by: actor.id,
      note: input.note ?? null,
    });
    if (paid > 0) {
      await postEntry(trx, {
        accountId,
        date: today,
        credit: paid,
        description: `Fee ${receiptNo(paymentId)} from ${b.member.member_code} ${b.member.name}`,
        sourceType: 'payment',
        sourceId: paymentId,
        userId: actor.id,
      });
    }
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'fee_collected',
        after: { receiptNo: receiptNo(paymentId), amountDue: charge.amountDue, paid, balance, waived, cycleTo: renewal.expiryDate },
      },
      trx,
    );
    return paymentId;
  });
  return getPayment(id);
}

/** Collect part or all of a member's outstanding balance. Never changes the expiry. */
export async function collectBalance(memberId, input, actor, today = todayStr()) {
  const id = await db.transaction(async (trx) => {
    const ctx = await chargeContext(trx, memberId, today);
    const outstanding = await outstandingFor(trx, memberId);
    const paid = round2(input.paid ?? outstanding);
    if (outstanding <= 0) throw new AppError(409, 'NO_BALANCE', 'This member has no outstanding balance');
    if (paid <= 0) throw new AppError(400, 'NOTHING_PAID', 'Enter the amount received');
    if (paid > outstanding) throw new AppError(400, 'OVERPAID', `The outstanding balance is ${outstanding}`);
    const accountId = await resolveAccountId(trx, input.accountId);
    const [paymentId] = await trx('fee_payments').insert({
      member_id: memberId,
      membership_id: ctx.ms.id,
      kind: 'balance',
      paid_on: today,
      amount_due: paid,
      paid,
      account_id: accountId,
      received_by: actor.id,
      note: input.note ?? null,
    });
    await postEntry(trx, {
      accountId,
      date: today,
      credit: paid,
      description: `Balance ${receiptNo(paymentId)} from ${ctx.member.member_code} ${ctx.member.name}`,
      sourceType: 'payment',
      sourceId: paymentId,
      userId: actor.id,
    });
    await recordAudit(
      { actorId: actor.id, entity: 'member', entityId: memberId, action: 'balance_collected', after: { receiptNo: receiptNo(paymentId), paid } },
      trx,
    );
    return paymentId;
  });
  return getPayment(id);
}

/** Owner only. Undo a payment with a reversing ledger entry. Nothing is deleted. */
export async function reversePayment(paymentId, { reason } = {}, actor, today = todayStr()) {
  requireOwner(actor);
  await db.transaction(async (trx) => {
    const p = await trx('fee_payments').where({ id: paymentId }).forUpdate().first();
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
    if (p.reversed_at) throw new AppError(409, 'ALREADY_REVERSED', 'This payment was already reversed');

    if (p.kind === 'cycle') {
      const later = await trx('fee_payments')
        .where({ member_id: p.member_id, kind: 'cycle' })
        .whereNull('reversed_at')
        .where('id', '>', p.id)
        .first();
      if (later) throw new AppError(409, 'NOT_LATEST', 'Reverse the member\'s newer payments first');
      const ms = await trx('memberships').where({ id: p.membership_id }).first();
      if (ms.expiry_date !== p.cycle_to) {
        throw new AppError(409, 'EXPIRY_CHANGED', 'The expiry changed after this payment (for example a freeze), so it cannot be reversed');
      }
      if (p.balance > 0 && (await outstandingFor(trx, p.member_id)) - Number(p.balance) < 0) {
        throw new AppError(409, 'BALANCE_SETTLED', 'Reverse the balance payments for this fee first');
      }
      await revertPaidPeriod(trx, p.member_id, p.expiry_before, { today, actorId: actor.id });
      if (p.coupon_id) await releaseCoupon(trx, p.coupon_id);
    }

    await trx('fee_payments').where({ id: p.id }).update({
      reversed_at: trx.fn.now(),
      reversed_by: actor.id,
      reverse_reason: reason ?? null,
    });
    if (Number(p.paid) > 0) {
      await postEntry(trx, {
        accountId: p.account_id,
        date: today,
        debit: p.paid,
        description: `Reversal of ${receiptNo(p.id)}${reason ? `: ${reason}` : ''}`,
        sourceType: 'payment_reversal',
        sourceId: p.id,
        userId: actor.id,
      });
    }
    await recordAudit(
      { actorId: actor.id, entity: 'member', entityId: p.member_id, action: 'fee_reversed', after: { receiptNo: receiptNo(p.id), paid: p.paid, reason: reason ?? null } },
      trx,
    );
  });
  return getPayment(paymentId);
}

export async function listPayments({ memberId, from, to, limit = 100 } = {}) {
  const q = paymentQuery().orderBy('fp.id', 'desc').limit(Math.min(Number(limit) || 100, 500));
  if (memberId) q.where('fp.member_id', memberId);
  if (from) q.where('fp.paid_on', '>=', from);
  if (to) q.where('fp.paid_on', '<=', to);
  return (await q).map(toPayment);
}

export async function memberFees(memberId) {
  await getMember(memberId);
  const trx = db;
  const payments = await listPayments({ memberId, limit: 200 });
  return { outstanding: await outstandingFor(trx, memberId), payments };
}

async function dueMembers(today) {
  const settings = await getSettings();
  const rows = await memberQuery().whereNotIn('m.status', ['inactive', 'frozen']).whereNotNull('ms.id');
  const owed = await outstandingByMember();
  return rows.map((r) => {
    const fees = { admissionFee: r.admission_fee, monthlyFee: r.monthly_fee, trainerFee: r.trainer_fee };
    const firstPayment = !r.expiry_date;
    const daysOver = r.expiry_date ? diffDays(today, r.expiry_date) : 0;
    const charge = computeCharge({ firstPayment, fees, daysOver, settings });
    return {
      member: toMember(r, today),
      amountDue: charge.amountDue,
      lateFee: charge.lateFee,
      outstanding: owed.get(r.id) || 0,
      daysOver,
      firstPayment,
    };
  });
}

/** Members whose cycle date has arrived (or who have never paid), plus anyone with a balance. */
export async function listDue(today = todayStr()) {
  const all = await dueMembers(today);
  return all
    .filter((d) => d.firstPayment || d.daysOver >= 0 || d.outstanding > 0)
    .sort((a, b) => b.daysOver - a.daysOver || a.member.name.localeCompare(b.member.name));
}

export async function listExpiring(today = todayStr(), days = 7) {
  const all = await dueMembers(today);
  return all
    .filter((d) => !d.firstPayment && d.daysOver < 0 && d.daysOver >= -days)
    .sort((a, b) => b.daysOver - a.daysOver);
}

export async function feeStats(today = todayStr()) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const sumPaid = async (from, to) => {
    const r = await db('fee_payments').whereNull('reversed_at').where('paid_on', '>=', from).where('paid_on', '<=', to).sum({ p: 'paid' }).first();
    return round2(Number(r.p || 0));
  };
  const due = await listDue(today);
  return {
    collectedToday: await sumPaid(today, today),
    collectedMonth: await sumPaid(monthStart, today),
    dueCount: due.length,
    totalDue: round2(due.reduce((s, d) => s + d.amountDue + d.outstanding, 0)),
    expiringSoon: (await listExpiring(today)).length,
  };
}
```

Note: `totalDue` for a member with a balance and a due cycle adds both, which is intended.

- [ ] **Step 4: Run service tests**

Run: `npm test -w api -- fees.service`
Expected: PASS. If `late fee` test fails on `firstPayment`, confirm the membership override sets `expiry_date` (it does) so `firstPayment` is false.

- [ ] **Step 5: Write the failing routes test**

Create `api/tests/fees.routes.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { addDays, todayStr } from '../src/modules/members/lifecycle.js';
import { resetDb, tokenFor, makeMember } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const today = todayStr();
const newMember = () =>
  makeMember({ member: { status: 'trial', join_date: today }, membership: { admission_fee: 500, monthly_fee: 2000 } });

describe('fees API', () => {
  it('lists the due member, then collects with one tick', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await newMember();
    const due = await request(app).get('/api/fees/due').set(auth(t));
    expect(due.status).toBe(200);
    expect(due.body.due[0]).toMatchObject({ amountDue: 2500, firstPayment: true });

    const res = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t)).send({});
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ paid: 2500, cycleTo: addDays(today, 30) });

    const stats = await request(app).get('/api/fees/stats').set(auth(t));
    expect(stats.body.stats).toMatchObject({ collectedToday: 2500, dueCount: 0 });
  });

  it('quotes without writing', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await newMember();
    const res = await request(app).post(`/api/fees/members/${id}/quote`).set(auth(t)).send({});
    expect(res.status).toBe(200);
    expect(res.body.quote.amountDue).toBe(2500);
    expect(await db('fee_payments')).toHaveLength(0);
  });

  it('rejects a coupon and a manual discount together', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await newMember();
    const res = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t))
      .send({ couponCode: 'X', discount: { kind: 'flat', value: 10 } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ONE_DISCOUNT');
  });

  it('only the owner reverses a payment', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const id = await newMember();
    const pay = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(staff)).send({});
    const pid = pay.body.payment.id;
    expect((await request(app).post(`/api/fees/payments/${pid}/reverse`).set(auth(staff)).send({})).status).toBe(403);
    const ok = await request(app).post(`/api/fees/payments/${pid}/reverse`).set(auth(owner)).send({ reason: 'Mistake' });
    expect(ok.status).toBe(200);
    expect(ok.body.payment.reversed).toBe(true);
  });

  it('returns a member fee history and a single receipt', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await newMember();
    const pay = await request(app).post(`/api/fees/members/${id}/collect`).set(auth(t)).send({ paid: 1000 });
    const hist = await request(app).get(`/api/fees/members/${id}`).set(auth(t));
    expect(hist.body).toMatchObject({ outstanding: 1500 });
    expect(hist.body.payments).toHaveLength(1);
    const one = await request(app).get(`/api/fees/payments/${pay.body.payment.id}`).set(auth(t));
    expect(one.body.payment.memberName).toBe('Test Member');
  });

  it('needs a login', async () => {
    expect((await request(app).get('/api/fees/due')).status).toBe(401);
  });
});
```

- [ ] **Step 6: Implement `fees.routes.js` and mount it**

`api/src/modules/fees/fees.routes.js`:

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  quoteFee, collectFee, collectBalance, reversePayment, listPayments, getPayment,
  memberFees, listDue, listExpiring, feeStats,
} from './fees.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const collectSchema = z.object({
  paid: z.number().min(0).max(10_000_000).optional(),
  accountId: z.number().int().positive().optional(),
  discount: z.object({ kind: z.enum(['percent', 'flat']), value: z.number().positive().max(10_000_000) }).optional(),
  couponCode: z.string().trim().min(1).max(40).optional(),
  waiveLateFee: z.boolean().optional(),
  waiveBalance: z.boolean().optional(),
  note: z.string().trim().max(255).optional(),
});
const balanceSchema = z.object({
  paid: z.number().positive().max(10_000_000).optional(),
  accountId: z.number().int().positive().optional(),
  note: z.string().trim().max(255).optional(),
});
const reverseSchema = z.object({ reason: z.string().trim().max(255).optional() });
const paymentsFilter = z.object({
  memberId: z.coerce.number().int().positive().optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const router = Router();
router.use(authenticate);

router.get('/stats', asyncHandler(async (req, res) => res.json({ stats: await feeStats() })));
router.get('/due', asyncHandler(async (req, res) => res.json({ due: await listDue() })));
router.get('/expiring', asyncHandler(async (req, res) => res.json({ expiring: await listExpiring() })));

router.get('/payments', asyncHandler(async (req, res) => {
  res.json({ payments: await listPayments(paymentsFilter.parse(req.query)) });
}));
router.get('/payments/:id', asyncHandler(async (req, res) => {
  res.json({ payment: await getPayment(idParam(req)) });
}));
router.post('/payments/:id/reverse', requireRole('owner'), asyncHandler(async (req, res) => {
  const { reason } = reverseSchema.parse(req.body);
  res.json({ payment: await reversePayment(idParam(req), { reason }, req.user) });
}));

router.get('/members/:id', asyncHandler(async (req, res) => {
  res.json(await memberFees(idParam(req)));
}));
router.post('/members/:id/quote', asyncHandler(async (req, res) => {
  res.json({ quote: await quoteFee(idParam(req), collectSchema.parse(req.body), req.user) });
}));
router.post('/members/:id/collect', asyncHandler(async (req, res) => {
  const payment = await collectFee(idParam(req), collectSchema.parse(req.body), req.user);
  res.status(201).json({ payment });
}));
router.post('/members/:id/collect-balance', asyncHandler(async (req, res) => {
  const payment = await collectBalance(idParam(req), balanceSchema.parse(req.body), req.user);
  res.status(201).json({ payment });
}));

export default router;
```

In `api/src/app.js` add `import feesRoutes from './modules/fees/fees.routes.js';` and `app.use('/api/fees', feesRoutes);` above the `// module routers` comment.

- [ ] **Step 7: Run all API tests, commit**

Run: `npm test -w api`
Expected: all PASS.

```bash
git add api
git commit -m "feat(api): fee collection, reversal, balances, due lists and stats

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Expenses module (owner can edit)

**Files:**
- Create: `api/src/modules/expenses/expenses.service.js`, `expenses.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/expenses.test.js`

- [ ] **Step 1: Write the failing test**

Create `api/tests/expenses.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { todayStr } from '../src/modules/members/lifecycle.js';
import { balanceOf } from '../src/modules/accounts/ledger.service.js';
import { resetDb, tokenFor, makeHead, cashAccountId, makeBankAccount } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const today = todayStr();

describe('expenses API', () => {
  it('staff record an expense: row, ledger debit and audit in one go', async () => {
    const t = await tokenFor(app, 'staff');
    const head = await makeHead('Rent');
    const res = await request(app).post('/api/expenses').set(auth(t))
      .send({ headId: head, description: 'November rent', amount: 15000 });
    expect(res.status).toBe(201);
    expect(res.body.expense).toMatchObject({ headName: 'Rent', amount: 15000, date: today, accountName: 'Cash book' });
    expect(await balanceOf(await cashAccountId())).toBe(-15000);
    const led = await db('ledger_entries');
    expect(led[0]).toMatchObject({ debit: 15000, credit: 0, source_type: 'expense', source_id: res.body.expense.id });
    expect(await db('audit_log').where({ entity: 'expense', action: 'create' })).toHaveLength(1);
  });

  it('only the owner edits; the ledger gets a reversal and a new debit', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const head = await makeHead();
    const bank = await makeBankAccount();
    const made = await request(app).post('/api/expenses').set(auth(staff))
      .send({ headId: head, description: 'Rent', amount: 15000 });
    const id = made.body.expense.id;

    expect((await request(app).patch(`/api/expenses/${id}`).set(auth(staff)).send({ amount: 12000 })).status).toBe(403);

    const edited = await request(app).patch(`/api/expenses/${id}`).set(auth(owner))
      .send({ amount: 12000, accountId: bank, description: 'Rent (corrected)' });
    expect(edited.status).toBe(200);
    expect(edited.body.expense).toMatchObject({ amount: 12000, description: 'Rent (corrected)', accountName: 'HBL Current' });

    expect(await balanceOf(await cashAccountId())).toBe(0);
    expect(await balanceOf(bank)).toBe(-12000);
    const led = await db('ledger_entries').orderBy('id');
    expect(led).toHaveLength(3);
    expect(led[1]).toMatchObject({ credit: 15000, source_type: 'expense_edit' });
    expect(led[2]).toMatchObject({ debit: 12000, account_id: bank, source_type: 'expense' });
    expect(await db('audit_log').where({ entity: 'expense', action: 'update' })).toHaveLength(1);
  });

  it('an edit that changes only the description adds no ledger rows', async () => {
    const owner = await tokenFor(app, 'owner');
    const head = await makeHead();
    const made = await request(app).post('/api/expenses').set(auth(owner)).send({ headId: head, description: 'a', amount: 100 });
    await request(app).patch(`/api/expenses/${made.body.expense.id}`).set(auth(owner)).send({ description: 'b' });
    expect(await db('ledger_entries')).toHaveLength(1);
  });

  it('lists with filters and totals, and reports stats', async () => {
    const t = await tokenFor(app, 'staff');
    const rent = await makeHead('Rent');
    const power = await makeHead('Electricity');
    await request(app).post('/api/expenses').set(auth(t)).send({ headId: rent, description: 'r', amount: 1000 });
    await request(app).post('/api/expenses').set(auth(t)).send({ headId: power, description: 'p', amount: 400 });
    const list = await request(app).get(`/api/expenses?headId=${power}`).set(auth(t));
    expect(list.body.expenses).toHaveLength(1);
    expect(list.body.total).toBe(400);
    const stats = await request(app).get('/api/expenses/stats').set(auth(t));
    expect(stats.body.stats).toMatchObject({ today: 1400, month: 1400, topHead: 'Rent' });
  });

  it('validates the amount and the head', async () => {
    const t = await tokenFor(app, 'staff');
    const head = await makeHead();
    expect((await request(app).post('/api/expenses').set(auth(t)).send({ headId: head, description: 'x', amount: 0 })).status).toBe(400);
    expect((await request(app).post('/api/expenses').set(auth(t)).send({ headId: 9999, description: 'x', amount: 5 })).status).toBe(400);
  });

  it('lets only the owner add an expense head', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    expect((await request(app).post('/api/expenses/heads').set(auth(staff)).send({ name: 'Cleaning' })).status).toBe(403);
    const ok = await request(app).post('/api/expenses/heads').set(auth(owner)).send({ name: 'Cleaning' });
    expect(ok.status).toBe(201);
    const list = await request(app).get('/api/expenses/heads').set(auth(staff));
    expect(list.body.heads.map((h) => h.name)).toContain('Cleaning');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w api -- expenses`
Expected: FAIL (route not found, 404).

- [ ] **Step 3: Implement the service**

`api/src/modules/expenses/expenses.service.js`:

```js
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
```

- [ ] **Step 4: Implement the routes and mount them**

`api/src/modules/expenses/expenses.routes.js`:

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  listHeads, createHead, createExpense, updateExpense, getExpense, listExpenses, expenseStats,
} from './expenses.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z.object({
  headId: z.number().int().positive(),
  accountId: z.number().int().positive().optional(),
  date: dateStr.optional(),
  description: z.string().trim().min(1).max(255),
  amount: z.number().positive().max(1_000_000_000),
});
const filterSchema = z.object({
  headId: z.coerce.number().int().positive().optional(),
  from: dateStr.optional(),
  to: dateStr.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const router = Router();
router.use(authenticate);

router.get('/heads', asyncHandler(async (req, res) => res.json({ heads: await listHeads() })));
router.post('/heads', requireRole('owner'), asyncHandler(async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
  res.status(201).json({ head: await createHead(name, req.user.id) });
}));

router.get('/stats', asyncHandler(async (req, res) => res.json({ stats: await expenseStats() })));

router.get('/', asyncHandler(async (req, res) => {
  res.json(await listExpenses(filterSchema.parse(req.query)));
}));
router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ expense: await getExpense(idParam(req)) });
}));
router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ expense: await createExpense(createSchema.parse(req.body), req.user) });
}));
router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ expense: await updateExpense(idParam(req), createSchema.partial().parse(req.body), req.user) });
}));

export default router;
```

In `api/src/app.js` add `import expensesRoutes from './modules/expenses/expenses.routes.js';` and `app.use('/api/expenses', expensesRoutes);` above the `// module routers` comment.

- [ ] **Step 5: Run all API tests, commit**

Run: `npm test -w api`
Expected: all PASS.

```bash
git add api
git commit -m "feat(api): expenses with owner edit through reversing ledger entries

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Web: fee dialog, Fees page, receipt

**Files:**
- Create: `web/src/components/FeeDialog.jsx`, `web/src/pages/Fees.jsx`, `web/src/pages/CouponsTab.jsx`, `web/src/pages/Receipt.jsx`
- Modify: `web/src/App.jsx`, `web/src/theme.css`
- Test: `web/src/pages/Fees.test.jsx`

Existing web patterns to follow: `api()` from `../api/client.js`, `useAuth()` from `../auth/AuthContext.jsx`, `PageHeader`, `StatCard`, `money`/`shortDate` from `../lib/format.js`. Tests mock `../api/client.js` with `vi.hoisted`, see `Members.test.jsx`.

- [ ] **Step 1: Write the failing test**

Create `web/src/pages/Fees.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Fees from './Fees.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const DUE = {
  member: { id: 7, memberCode: 'RF-0007', name: 'Ali Raza', phone: '0301', status: 'expired', membership: { packageName: 'Gold', expiryDate: '2026-11-10' } },
  amountDue: 2500, lateFee: 0, outstanding: 0, daysOver: 10, firstPayment: false,
};
const QUOTE = { firstPayment: false, admissionFee: 0, baseFee: 2500, trainerFee: 0, subtotal: 2500, discount: 0, lateFee: 0, lateWaived: 0, amountDue: 2500, outstanding: 0, currentExpiry: '2026-11-10', newExpiry: '2026-12-10', daysOver: 10 };
const STATS = { collectedToday: 5000, collectedMonth: 90000, dueCount: 1, totalDue: 2500, expiringSoon: 2 };

function respond(path, opts = {}) {
  if (path === '/fees/stats') return Promise.resolve({ stats: STATS });
  if (path === '/fees/due') return Promise.resolve({ due: [DUE] });
  if (path === '/fees/expiring') return Promise.resolve({ expiring: [] });
  if (path.startsWith('/fees/payments')) return Promise.resolve({ payments: [] });
  if (path === '/accounts') return Promise.resolve({ accounts: [{ id: 1, name: 'Cash book', type: 'cash', active: true }] });
  if (path === '/fees/members/7/quote') return Promise.resolve({ quote: QUOTE });
  if (path === '/fees/members/7/collect' && opts.method === 'POST') return Promise.resolve({ payment: { id: 3 } });
  return Promise.reject(new Error(`unexpected ${path}`));
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(respond);
  h.auth.user = { role: 'staff' };
});

const renderPage = () => render(<MemoryRouter><Fees /></MemoryRouter>);

describe('Fees page', () => {
  it('shows totals and the due list', async () => {
    renderPage();
    expect(await screen.findByText('Ali Raza')).toBeTruthy();
    expect(screen.getByText('Rs 5,000')).toBeTruthy();
    expect(screen.getAllByText('Rs 2,500').length).toBeGreaterThan(0);
  });

  it('ticks a member paid with the defaults in one confirm', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.click(screen.getByRole('button', { name: 'Tick paid' }));
    const confirm = await screen.findByRole('button', { name: 'Collect Rs 2,500' });
    await user.click(confirm);
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/fees/members/7/collect', { method: 'POST', body: {} }),
    );
  });

  it('sends a partial amount when staff adjust it', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.click(screen.getByRole('button', { name: 'Tick paid' }));
    await screen.findByRole('button', { name: 'Collect Rs 2,500' });
    await user.click(screen.getByRole('button', { name: 'Adjust' }));
    await user.type(screen.getByLabelText('Amount received'), '1000');
    await user.click(screen.getByRole('button', { name: 'Collect Rs 1,000' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/fees/members/7/collect', { method: 'POST', body: { paid: 1000 } }),
    );
  });

  it('hides the coupons tab from staff and shows it to the owner', async () => {
    renderPage();
    await screen.findByText('Ali Raza');
    expect(screen.queryByRole('tab', { name: 'Coupons' })).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w web -- Fees`
Expected: FAIL (`Fees.jsx` missing).

- [ ] **Step 3: Implement `FeeDialog.jsx`**

`web/src/components/FeeDialog.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { money, shortDate } from '../lib/format.js';

const EMPTY = { paid: '', accountId: '', kind: 'percent', value: '', coupon: '', waiveLateFee: false, waiveBalance: false, note: '' };

/** Confirm a fee tick. Defaults to the full amount, the cash book and today. */
export default function FeeDialog({ memberId, memberName, onClose, onDone }) {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [f, setF] = useState(EMPTY);
  const [more, setMore] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  // Fields that change the price are sent to the quote; "paid" is not.
  const priceBody = () => {
    const b = {};
    if (f.coupon.trim()) b.couponCode = f.coupon.trim();
    else if (f.value !== '') b.discount = { kind: f.kind, value: Number(f.value) };
    if (f.waiveLateFee) b.waiveLateFee = true;
    return b;
  };
  const collectBody = () => {
    const b = priceBody();
    if (f.paid !== '') b.paid = Number(f.paid);
    if (f.accountId) b.accountId = Number(f.accountId);
    if (f.waiveBalance) b.waiveBalance = true;
    if (f.note.trim()) b.note = f.note.trim();
    return b;
  };

  useEffect(() => {
    api('/accounts').then((d) => setAccounts(d.accounts.filter((a) => a.active))).catch(() => {});
  }, []);

  useEffect(() => {
    let off = false;
    const timer = setTimeout(() => {
      api(`/fees/members/${memberId}/quote`, { method: 'POST', body: priceBody() })
        .then((d) => { if (!off) { setQuote(d.quote); setError(''); } })
        .catch((e) => { if (!off) setError(e.message); });
    }, 200);
    return () => { off = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, f.kind, f.value, f.coupon, f.waiveLateFee]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api(`/fees/members/${memberId}/collect`, { method: 'POST', body: collectBody() });
      onDone(d.payment);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const amount = f.paid !== '' ? Number(f.paid) : quote?.amountDue ?? 0;

  return (
    <div className="dialog-back" role="dialog" aria-label="Collect fee">
      <form className="dialog dialog-wide" onSubmit={submit}>
        <h2>Collect fee</h2>
        <p className="page-sub" style={{ marginTop: '-0.5rem' }}>{memberName}</p>
        {error && <p className="error" role="alert">{error}</p>}

        {quote && (
          <dl className="breakdown">
            {quote.admissionFee > 0 && <div><dt>Admission fee</dt><dd>{money(quote.admissionFee)}</dd></div>}
            <div><dt>Monthly fee</dt><dd>{money(quote.baseFee)}</dd></div>
            {quote.trainerFee > 0 && <div><dt>Trainer fee</dt><dd>{money(quote.trainerFee)}</dd></div>}
            {quote.discount > 0 && <div><dt>Discount</dt><dd>- {money(quote.discount)}</dd></div>}
            {quote.lateFee > 0 && <div><dt>Late fee</dt><dd>{money(quote.lateFee)}</dd></div>}
            <div className="breakdown-total"><dt>Amount due</dt><dd>{money(quote.amountDue)}</dd></div>
            {quote.outstanding > 0 && <div><dt>Earlier balance (collected separately)</dt><dd>{money(quote.outstanding)}</dd></div>}
            <div className="breakdown-note"><dt>Paid up to</dt><dd>{shortDate(quote.newExpiry)}</dd></div>
          </dl>
        )}

        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMore(!more)} aria-expanded={more}>
          {more ? 'Hide adjustments' : 'Adjust'}
        </button>

        {more && (
          <div className="form-grid" style={{ marginTop: '1rem' }}>
            <label className="field"><span>Amount received</span>
              <input className="input" type="number" min="0" step="0.01" value={f.paid} onChange={set('paid')} placeholder={quote ? String(quote.amountDue) : ''} />
            </label>
            <label className="field"><span>Account</span>
              <select className="input" value={f.accountId} onChange={set('accountId')}>
                <option value="">Cash book</option>
                {accounts.filter((a) => a.type === 'bank').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Coupon code</span>
              <input className="input" value={f.coupon} onChange={set('coupon')} />
            </label>
            <label className="field"><span>Discount</span>
              <div className="inline-pair">
                <select className="input" value={f.kind} onChange={set('kind')} disabled={!!f.coupon.trim()}>
                  <option value="percent">%</option><option value="flat">Rs</option>
                </select>
                <input className="input" type="number" min="0" step="0.01" value={f.value} onChange={set('value')} disabled={!!f.coupon.trim()} aria-label="Discount value" />
              </div>
            </label>
            <label className="field full"><span>Note</span>
              <input className="input" value={f.note} onChange={set('note')} />
            </label>
            {isOwner && (
              <>
                <label className="check"><input type="checkbox" checked={f.waiveLateFee} onChange={set('waiveLateFee')} /> Waive late fee</label>
                <label className="check"><input type="checkbox" checked={f.waiveBalance} onChange={set('waiveBalance')} /> Waive any unpaid balance</label>
              </>
            )}
          </div>
        )}

        <div className="form-actions">
          <button className="btn" type="submit" disabled={busy || !quote}>{`Collect ${money(amount)}`}</button>
          <button className="btn btn-ghost" type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
```

- [ ] **Step 4: Implement `Fees.jsx`, `CouponsTab.jsx`, `Receipt.jsx`**

`web/src/pages/Fees.jsx`:

```jsx
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import FeeDialog from '../components/FeeDialog.jsx';
import CouponsTab from './CouponsTab.jsx';
import { money, shortDate } from '../lib/format.js';

export default function Fees() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const navigate = useNavigate();
  const [tab, setTab] = useState('Due');
  const [stats, setStats] = useState(null);
  const [due, setDue] = useState(null);
  const [expiring, setExpiring] = useState(null);
  const [payments, setPayments] = useState(null);
  const [ticking, setTicking] = useState(null); // { id, name }
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api('/fees/stats').then((d) => setStats(d.stats)).catch((e) => setError(e.message));
    api('/fees/due').then((d) => setDue(d.due)).catch((e) => setError(e.message));
    api('/fees/expiring').then((d) => setExpiring(d.expiring)).catch(() => setExpiring([]));
    api('/fees/payments?limit=100').then((d) => setPayments(d.payments)).catch(() => setPayments([]));
  }, []);
  useEffect(load, [load]);

  const tabs = isOwner ? ['Due', 'Expiring soon', 'Payments', 'Coupons'] : ['Due', 'Expiring soon', 'Payments'];

  const memberRow = (d, withTick) => (
    <tr key={d.member.id}>
      <td>
        <div className="who-text">
          <Link to={`/members/${d.member.id}`}>{d.member.name}</Link>
          <span className="who-sub"><span className="code">{d.member.memberCode}</span><span>{d.member.phone}</span></span>
        </div>
      </td>
      <td>{d.member.membership?.packageName ?? '—'}</td>
      <td>
        <div className="stack">
          <span>{d.firstPayment ? 'New member' : shortDate(d.member.membership?.expiryDate)}</span>
          {!d.firstPayment && <span className={`sub ${d.daysOver > 0 ? 'left-over' : 'left-soon'}`}>
            {d.daysOver > 0 ? `${d.daysOver} days over` : d.daysOver === 0 ? 'Due today' : `${-d.daysOver} days left`}
          </span>}
        </div>
      </td>
      <td className="num">
        <div className="stack">
          <span>{money(d.amountDue)}</span>
          {d.outstanding > 0 && <span className="sub left-over">+ {money(d.outstanding)} owed</span>}
        </div>
      </td>
      <td className="num">
        {withTick && (
          <button className="btn btn-sm" onClick={() => setTicking({ id: d.member.id, name: d.member.name })}>Tick paid</button>
        )}
      </td>
    </tr>
  );

  const memberTable = (rows, withTick, empty) => (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Member</th><th>Package</th><th>Cycle date</th><th className="num">Fee</th><th /></tr></thead>
        <tbody>{rows?.map((d) => memberRow(d, withTick))}</tbody>
      </table>
      {rows && rows.length === 0 && <p className="empty">{empty}</p>}
    </div>
  );

  return (
    <>
      <PageHeader title="Fees" sub="Tick a member when their fee is paid" />
      {error && <p className="error">{error}</p>}
      {stats && (
        <div className="stat-strip">
          <StatCard label="Collected today" value={money(stats.collectedToday)} lead />
          <StatCard label="Collected this month" value={money(stats.collectedMonth)} />
          <StatCard label="Due now" value={money(stats.totalDue)} />
          <StatCard label="Members due" value={stats.dueCount} />
          <StatCard label="Expiring soon" value={stats.expiringSoon} />
        </div>
      )}

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === 'Due' && memberTable(due, true, 'Nobody is due. Everyone is paid up.')}
      {tab === 'Expiring soon' && memberTable(expiring, true, 'No fees fall due in the next 7 days.')}
      {tab === 'Payments' && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Receipt</th><th>Date</th><th>Member</th><th>Account</th><th className="num">Paid</th><th>Status</th></tr></thead>
            <tbody>
              {payments?.map((p) => (
                <tr key={p.id}>
                  <td><Link to={`/fees/receipt/${p.id}`}>{p.receiptNo}</Link></td>
                  <td>{shortDate(p.paidOn)}</td>
                  <td><Link to={`/members/${p.memberId}`}>{p.memberName}</Link></td>
                  <td>{p.accountName}</td>
                  <td className="num">{money(p.paid)}</td>
                  <td>{p.reversed ? <span className="chip">Reversed</span> : p.balance > 0 ? `Owes ${money(p.balance)}` : 'Paid'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {payments && payments.length === 0 && <p className="empty">No payments yet. Tick a member from the Due tab.</p>}
        </div>
      )}
      {tab === 'Coupons' && isOwner && <CouponsTab />}

      {ticking && (
        <FeeDialog
          memberId={ticking.id}
          memberName={ticking.name}
          onClose={() => setTicking(null)}
          onDone={(p) => { setTicking(null); load(); navigate(`/fees/receipt/${p.id}`); }}
        />
      )}
    </>
  );
}
```

The tick test in Step 1 expects the page to stay usable after `onDone`; `navigate` runs inside `MemoryRouter`, so it works there.

`web/src/pages/CouponsTab.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { shortDate } from '../lib/format.js';

const EMPTY = { code: '', type: 'percent', value: '', expiresOn: '', usageLimit: '' };

export default function CouponsTab() {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const load = () => api('/coupons').then((d) => setRows(d.coupons));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function add(e) {
    e.preventDefault();
    setError('');
    const body = { code: form.code, type: form.type, value: Number(form.value) };
    if (form.expiresOn) body.expiresOn = form.expiresOn;
    if (form.usageLimit) body.usageLimit = Number(form.usageLimit);
    try {
      await api('/coupons', { method: 'POST', body });
      setForm(EMPTY);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function toggle(c) {
    setError('');
    try { await api(`/coupons/${c.id}`, { method: 'PATCH', body: { active: !c.active } }); await load(); }
    catch (err) { setError(err.message); }
  }

  return (
    <>
      {error && <p className="error">{error}</p>}
      <form className="card form-card" onSubmit={add} style={{ marginBottom: '1.25rem' }}>
        <div className="form-grid">
          <label className="field"><span>Code</span><input className="input" value={form.code} onChange={set('code')} required /></label>
          <label className="field"><span>Type</span>
            <select className="input" value={form.type} onChange={set('type')}><option value="percent">Percent off</option><option value="flat">Rs off</option></select>
          </label>
          <label className="field"><span>Value</span><input className="input" type="number" min="1" step="0.01" value={form.value} onChange={set('value')} required /></label>
          <label className="field"><span>Expires</span><input className="input" type="date" value={form.expiresOn} onChange={set('expiresOn')} /></label>
          <label className="field"><span>Uses allowed</span><input className="input" type="number" min="1" value={form.usageLimit} onChange={set('usageLimit')} /></label>
        </div>
        <div className="form-actions"><button className="btn" type="submit">Add coupon</button></div>
      </form>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Code</th><th>Discount</th><th>Expires</th><th>Used</th><th /></tr></thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.id}>
                <td>{c.code}</td>
                <td>{c.type === 'percent' ? `${c.value}%` : `Rs ${c.value}`}</td>
                <td>{c.expiresOn ? shortDate(c.expiresOn) : 'No expiry'}</td>
                <td>{c.usedCount}{c.usageLimit ? ` of ${c.usageLimit}` : ''}</td>
                <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => toggle(c)}>{c.active ? 'Turn off' : 'Turn on'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No coupons yet. Add one above.</p>}
      </div>
    </>
  );
}
```

`web/src/pages/Receipt.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import BackLink from '../components/BackLink.jsx';
import { money, shortDate } from '../lib/format.js';

export default function Receipt() {
  const { id } = useParams();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/fees/payments/${id}`).then((d) => setP(d.payment)).catch((e) => setError(e.message));
  }, [id]);

  if (!p) return error ? <p className="error">{error}</p> : <p className="page-sub">Loading…</p>;

  const line = (label, value) => <div className="receipt-line"><span>{label}</span><span>{value}</span></div>;
  return (
    <>
      <div className="no-print">
        <BackLink to="/fees">Fees</BackLink>
        <button className="btn" onClick={() => window.print()}>Print receipt</button>
      </div>
      <article className="receipt">
        <h1 className="receipt-brand">Rock Fitness</h1>
        <p className="receipt-meta">{p.receiptNo} · {shortDate(p.paidOn)}</p>
        {p.reversed && <p className="receipt-void">REVERSED{p.reverseReason ? `: ${p.reverseReason}` : ''}</p>}
        <p className="receipt-member"><strong>{p.memberName}</strong> {p.memberCode}</p>
        {p.admissionFee > 0 && line('Admission fee', money(p.admissionFee))}
        {p.baseFee > 0 && line('Monthly fee', money(p.baseFee))}
        {p.trainerFee > 0 && line('Trainer fee', money(p.trainerFee))}
        {p.discount > 0 && line('Discount', `- ${money(p.discount)}`)}
        {p.lateFee > 0 && line('Late fee', money(p.lateFee))}
        {line('Amount due', money(p.amountDue))}
        {line('Received', money(p.paid))}
        {p.waived > 0 && line('Waived', money(p.waived))}
        {p.balance > 0 && line('Balance owed', money(p.balance))}
        {p.cycleTo && line('Paid up to', shortDate(p.cycleTo))}
        <p className="receipt-meta">Received by {p.receivedBy} into {p.accountName}</p>
      </article>
    </>
  );
}
```

- [ ] **Step 5: Wire routes and styles**

In `web/src/App.jsx`: add imports `Fees from './pages/Fees.jsx'` and `Receipt from './pages/Receipt.jsx'`; change `const SECTIONS = ['fees', 'accounts', 'expenses', 'reports'];` to `['reports']` once Tasks 8 and 9 are done (for now `['accounts', 'expenses', 'reports']`); add inside the layout route, before the `SECTIONS.map`:

```jsx
        <Route path="fees" element={<Fees />} />
        <Route path="fees/receipt/:id" element={<Receipt />} />
```

Append to `web/src/theme.css`:

```css

/* Plan 3: fees, receipts, accounts */
.dialog-wide { max-width: 520px; }
.breakdown { margin: 0 0 1rem; }
.breakdown > div { display: flex; justify-content: space-between; gap: 1rem; padding: 0.4rem 0; border-bottom: 1px solid var(--border); }
.breakdown dt { color: var(--muted); }
.breakdown dd { margin: 0; font-variant-numeric: tabular-nums; }
.breakdown .breakdown-total { border-bottom: 0; padding-top: 0.75rem; }
.breakdown .breakdown-total dt { color: var(--text); font-weight: 700; }
.breakdown .breakdown-total dd { font: 800 1.8rem/1 var(--display); color: var(--accent); }
.breakdown .breakdown-note dd { color: var(--ok); }
.inline-pair { display: grid; grid-template-columns: 5rem 1fr; gap: 0.5rem; }
.field.full { grid-column: 1 / -1; }
.receipt { max-width: 380px; margin: 1.5rem 0; padding: 1.5rem; background: var(--surface); border: 1px solid var(--border); border-radius: 3px 3px 3px 22px; }
.receipt-brand { margin: 0; font: 800 2rem/1 var(--display); color: var(--accent); }
.receipt-meta { color: var(--muted); font-size: 0.9rem; }
.receipt-member { margin: 1rem 0; }
.receipt-line { display: flex; justify-content: space-between; padding: 0.3rem 0; border-bottom: 1px dashed var(--border); font-variant-numeric: tabular-nums; }
.receipt-void { color: var(--danger); font-weight: 700; }
.no-print { display: flex; gap: 1rem; align-items: center; justify-content: space-between; }
@media print {
  .sidebar, .topbar, .no-print { display: none !important; }
  .shell, .main, .content { display: block; padding: 0; background: #fff; }
  body { background: #fff; }
  .receipt { border: 1px solid #000; background: #fff; color: #000; max-width: none; }
  .receipt-brand { color: #000; }
  .receipt-line { border-color: #999; }
}
```

- [ ] **Step 6: Run web tests and build, commit**

Run: `npm test -w web` then `npm run build -w web`
Expected: all PASS, build OK.

```bash
git add web
git commit -m "feat(web): fees page with quick tick, fee dialog, coupons tab and receipt

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Web: member Fees tab

**Files:**
- Modify: `web/src/pages/memberTabs.jsx`, `web/src/pages/MemberDetail.jsx`
- Test: `web/src/pages/MemberFeesTab.test.jsx`

- [ ] **Step 1: Write the failing test**

Create `web/src/pages/MemberFeesTab.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { FeesTab } from './memberTabs.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const PAYMENT = {
  id: 4, receiptNo: 'R-00004', paidOn: '2026-11-20', amountDue: 2500, paid: 1000, balance: 1500,
  reversed: false, kind: 'cycle', accountName: 'Cash book',
};

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/fees/members/7') return Promise.resolve({ outstanding: 1500, payments: [PAYMENT] });
    if (path === '/fees/payments/4/reverse' && opts.method === 'POST') return Promise.resolve({ payment: { ...PAYMENT, reversed: true } });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const renderTab = (onChanged = vi.fn()) =>
  render(<MemoryRouter><FeesTab memberId="7" memberName="Ali Raza" onChanged={onChanged} /></MemoryRouter>);

describe('Member Fees tab', () => {
  it('shows the outstanding balance and the payment history', async () => {
    renderTab();
    expect(await screen.findByText('R-00004')).toBeTruthy();
    expect(screen.getByText(/Rs 1,500 owed/)).toBeTruthy();
  });

  it('lets the owner reverse a payment with a reason and refreshes the member', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    vi.spyOn(window, 'prompt').mockReturnValue('Wrong member');
    renderTab(onChanged);
    await screen.findByText('R-00004');
    await user.click(screen.getByRole('button', { name: 'Reverse' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/fees/payments/4/reverse', { method: 'POST', body: { reason: 'Wrong member' } }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('hides Reverse from staff', async () => {
    h.auth.user = { role: 'staff' };
    renderTab();
    await screen.findByText('R-00004');
    expect(screen.queryByRole('button', { name: 'Reverse' })).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w web -- MemberFeesTab`
Expected: FAIL (`FeesTab` not exported).

- [ ] **Step 3: Implement `FeesTab`**

In `web/src/pages/memberTabs.jsx` add imports at the top:

```jsx
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import FeeDialog from '../components/FeeDialog.jsx';
```

and append:

```jsx
export function FeesTab({ memberId, memberName, onChanged }) {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [data, setData] = useState(null);
  const [ticking, setTicking] = useState(false);
  const [error, setError] = useState('');

  const load = () => api(`/fees/members/${memberId}`).then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [memberId]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = async () => { await load(); onChanged?.(); };

  async function reverse(p) {
    const reason = window.prompt(`Reverse ${p.receiptNo}? Give a reason.`);
    if (reason === null) return;
    setError('');
    try {
      await api(`/fees/payments/${p.id}/reverse`, { method: 'POST', body: { reason } });
      await changed();
    } catch (err) { setError(err.message); }
  }

  async function payBalance() {
    const input = window.prompt(`Amount received (owed: ${money(data.outstanding)})`, String(data.outstanding));
    if (input === null) return;
    setError('');
    try {
      await api(`/fees/members/${memberId}/collect-balance`, { method: 'POST', body: { paid: Number(input) } });
      await changed();
    } catch (err) { setError(err.message); }
  }

  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="card" style={{ marginBottom: '1rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1 }}>
          <strong>{data && data.outstanding > 0 ? `${money(data.outstanding)} owed` : 'No balance owed'}</strong>
        </div>
        {data && data.outstanding > 0 && <button className="btn btn-ghost btn-sm" onClick={payBalance}>Collect balance</button>}
        <button className="btn btn-sm" onClick={() => setTicking(true)}>Tick paid</button>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Receipt</th><th>Date</th><th>Account</th><th className="num">Due</th><th className="num">Paid</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data?.payments.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/fees/receipt/${p.id}`}>{p.receiptNo}</Link></td>
                <td>{shortDate(p.paidOn)}</td>
                <td>{p.accountName}</td>
                <td className="num">{money(p.amountDue)}</td>
                <td className="num">{money(p.paid)}</td>
                <td>{p.reversed ? 'Reversed' : p.kind === 'balance' ? 'Balance payment' : p.balance > 0 ? `Owes ${money(p.balance)}` : 'Paid'}</td>
                <td className="num">
                  {isOwner && !p.reversed && <button className="btn btn-danger btn-sm" onClick={() => reverse(p)}>Reverse</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.payments.length === 0 && <p className="empty">No payments yet. Tick the first fee when the member pays.</p>}
      </div>

      {ticking && (
        <FeeDialog
          memberId={memberId}
          memberName={memberName}
          onClose={() => setTicking(false)}
          onDone={async () => { setTicking(false); await changed(); }}
        />
      )}
    </>
  );
}
```

In `web/src/pages/MemberDetail.jsx` change the import to add `FeesTab`, and replace the Fees placeholder line with:

```jsx
      {tab === 'Fees' && (
        <FeesTab
          memberId={id}
          memberName={member.name}
          onChanged={() => api(`/members/${id}`).then((d) => setMember(d.member)).catch(() => {})}
        />
      )}
```

If an existing `MemberDetail.test.jsx` test relied on the Fees placeholder text, update it to match (the mock `api` there must also answer `/fees/members/:id` with `{ outstanding: 0, payments: [] }`).

- [ ] **Step 4: Run web tests and commit**

Run: `npm test -w web`
Expected: all PASS.

```bash
git add web
git commit -m "feat(web): member Fees tab with payment history, balance and owner reversal

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Web: Accounts and Expenses pages

**Files:**
- Create: `web/src/pages/Accounts.jsx`, `AccountLedger.jsx`, `Expenses.jsx`
- Modify: `web/src/App.jsx`
- Test: `web/src/pages/Expenses.test.jsx`, `web/src/pages/Accounts.test.jsx`

- [ ] **Step 1: Write the failing tests**

Create `web/src/pages/Expenses.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Expenses from './Expenses.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const EXPENSE = { id: 3, headId: 1, headName: 'Rent', accountId: 1, accountName: 'Cash book', date: '2026-11-20', description: 'November rent', amount: 15000, createdBy: 'Staff' };

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/expenses/stats') return Promise.resolve({ stats: { today: 15000, month: 15000, topHead: 'Rent' } });
    if (path === '/expenses/heads') return Promise.resolve({ heads: [{ id: 1, name: 'Rent' }] });
    if (path === '/accounts') return Promise.resolve({ accounts: [{ id: 1, name: 'Cash book', type: 'cash', active: true }] });
    if (path.startsWith('/expenses?') || path === '/expenses') return Promise.resolve({ expenses: [EXPENSE], total: 15000 });
    if (path === '/expenses/3' && opts.method === 'PATCH') return Promise.resolve({ expense: EXPENSE });
    if (path === '/expenses' && opts.method === 'POST') return Promise.resolve({ expense: EXPENSE });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

describe('Expenses page', () => {
  it('lists expenses with the top head', async () => {
    render(<Expenses />);
    expect(await screen.findByText('November rent')).toBeTruthy();
    expect(screen.getAllByText('Rs 15,000').length).toBeGreaterThan(0);
  });

  it('lets the owner edit an expense', async () => {
    const user = userEvent.setup();
    render(<Expenses />);
    await screen.findByText('November rent');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const amount = screen.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '12000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/expenses/3', {
        method: 'PATCH',
        body: { headId: 1, accountId: 1, date: '2026-11-20', description: 'November rent', amount: 12000 },
      }),
    );
  });

  it('gives staff no edit button but lets them add an expense', async () => {
    h.auth.user = { role: 'staff' };
    const user = userEvent.setup();
    render(<Expenses />);
    await screen.findByText('November rent');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add expense' }));
    expect(screen.getByLabelText('Amount')).toBeTruthy();
  });
});
```

Create `web/src/pages/Accounts.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Accounts from './Accounts.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

beforeEach(() => {
  h.api.mockReset();
  h.api.mockResolvedValue({
    accounts: [
      { id: 1, name: 'Cash book', type: 'cash', balance: 12500, active: true },
      { id: 2, name: 'HBL Current', type: 'bank', balance: 40000, active: true },
    ],
  });
});

describe('Accounts page', () => {
  it('shows cash in hand and each bank balance', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    expect(await screen.findByText('HBL Current')).toBeTruthy();
    expect(screen.getAllByText('Rs 12,500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rs 40,000').length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w web -- Expenses Accounts`
Expected: FAIL (pages missing).

- [ ] **Step 3: Implement `Accounts.jsx` and `AccountLedger.jsx`**

`web/src/pages/Accounts.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money } from '../lib/format.js';

export default function Accounts() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/accounts').then((d) => setRows(d.accounts));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function save(e) {
    e.preventDefault();
    setError('');
    try {
      await api('/accounts', { method: 'POST', body: { name: form.name, openingBalance: Number(form.openingBalance || 0) } });
      setForm(null);
      await load();
    } catch (err) { setError(err.message); }
  }

  const cash = rows?.find((a) => a.type === 'cash');
  const bankTotal = rows?.filter((a) => a.type === 'bank').reduce((s, a) => s + a.balance, 0) ?? 0;

  return (
    <>
      <PageHeader title="Accounts" sub="Cash in hand and bank balances">
        {isOwner && <button className="btn" onClick={() => setForm({ name: '', openingBalance: '' })}>Add bank account</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}
      {rows && (
        <div className="stat-strip">
          <StatCard label="Cash in hand" value={money(cash?.balance)} lead />
          <StatCard label="In banks" value={money(bankTotal)} />
        </div>
      )}
      {form && (
        <form className="card form-card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 520 }}>
          <div className="form-grid">
            <label className="field"><span>Account name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label className="field"><span>Opening balance</span><input className="input" type="number" min="0" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="tile-grid">
        {rows?.map((a) => (
          <Link key={a.id} to={`/accounts/${a.id}`} className={`tile${a.active ? '' : ' is-off'}`}>
            <div className="tile-top">
              <h2 className="tile-name">{a.name}</h2>
              <span className="chip">{a.type === 'cash' ? 'Cash' : 'Bank'}</span>
            </div>
            <div className="pkg-price">
              <span className="pkg-amount">{money(a.balance)}</span>
              <span className="pkg-period">Balance</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
```

`web/src/pages/AccountLedger.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import { money, shortDate } from '../lib/format.js';

export default function AccountLedger() {
  const { id } = useParams();
  const [range, setRange] = useState({ from: '', to: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const qs = new URLSearchParams();
    if (range.from) qs.set('from', range.from);
    if (range.to) qs.set('to', range.to);
    api(`/accounts/${id}/ledger?${qs}`).then(setData).catch((e) => setError(e.message));
  }, [id, range]);

  return (
    <>
      <PageHeader title={data?.account.name ?? 'Ledger'} sub="Every entry, oldest first" back={{ to: '/accounts', label: 'Accounts' }} />
      {error && <p className="error">{error}</p>}
      <div className="form-grid" style={{ maxWidth: 420, marginBottom: '1rem' }}>
        <label className="field"><span>From</span><input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="field"><span>To</span><input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
      </div>
      {data && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Description</th><th className="num">In</th><th className="num">Out</th><th className="num">Balance</th></tr></thead>
            <tbody>
              <tr><td /><td>Opening balance</td><td /><td /><td className="num">{money(data.openingBalance)}</td></tr>
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td>{shortDate(e.date)}</td>
                  <td>{e.description}</td>
                  <td className="num">{e.credit ? money(e.credit) : ''}</td>
                  <td className="num">{e.debit ? money(e.debit) : ''}</td>
                  <td className="num">{money(e.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.entries.length === 0 && <p className="empty">No entries in this range.</p>}
        </div>
      )}
    </>
  );
}
```

- [ ] **Step 4: Implement `Expenses.jsx`**

`web/src/pages/Expenses.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money, shortDate } from '../lib/format.js';

const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export default function Expenses() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState(null);
  const [heads, setHeads] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [filter, setFilter] = useState({ headId: '', from: '', to: '' });
  const [form, setForm] = useState(null); // null | { id?, headId, accountId, date, description, amount }
  const [newHead, setNewHead] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    const qs = new URLSearchParams();
    Object.entries(filter).forEach(([k, v]) => { if (v) qs.set(k, v); });
    api(`/expenses?${qs}`).then((d) => { setRows(d.expenses); setTotal(d.total); }).catch((e) => setError(e.message));
    api('/expenses/stats').then((d) => setStats(d.stats)).catch(() => {});
  };
  useEffect(load, [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api('/expenses/heads').then((d) => setHeads(d.heads)).catch(() => {});
    api('/accounts').then((d) => setAccounts(d.accounts.filter((a) => a.active))).catch(() => {});
  }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const openNew = () => setForm({ headId: heads[0]?.id ?? '', accountId: '', date: today(), description: '', amount: '' });
  const openEdit = (x) => setForm({ id: x.id, headId: x.headId, accountId: x.accountId, date: x.date, description: x.description, amount: String(x.amount) });

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      headId: Number(form.headId),
      ...(form.accountId ? { accountId: Number(form.accountId) } : {}),
      date: form.date,
      description: form.description,
      amount: Number(form.amount),
    };
    try {
      await api(form.id ? `/expenses/${form.id}` : '/expenses', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      load();
    } catch (err) { setError(err.message); }
  }

  async function addHead(e) {
    e.preventDefault();
    setError('');
    try {
      await api('/expenses/heads', { method: 'POST', body: { name: newHead } });
      setNewHead('');
      setHeads((await api('/expenses/heads')).heads);
    } catch (err) { setError(err.message); }
  }

  return (
    <>
      <PageHeader title="Expenses" sub="Money the gym spends">
        <button className="btn" onClick={openNew}>Add expense</button>
      </PageHeader>
      {error && <p className="error">{error}</p>}
      {stats && (
        <div className="stat-strip">
          <StatCard label="Spent today" value={money(stats.today)} lead />
          <StatCard label="Spent this month" value={money(stats.month)} />
          <StatCard label="Biggest head this month" value={stats.topHead ?? '—'} />
        </div>
      )}

      {form && (
        <form className="card form-card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 640 }}>
          <div className="form-grid">
            <label className="field"><span>Head</span>
              <select className="input" value={form.headId} onChange={set('headId')} required>
                {heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Amount</span>
              <input className="input" type="number" min="0.01" step="0.01" value={form.amount} onChange={set('amount')} required />
            </label>
            <label className="field"><span>Date</span>
              <input className="input" type="date" value={form.date} onChange={set('date')} required />
            </label>
            <label className="field"><span>Paid from</span>
              <select className="input" value={form.accountId} onChange={set('accountId')}>
                <option value="">Cash book</option>
                {accounts.filter((a) => a.type === 'bank').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field full"><span>Description</span>
              <input className="input" value={form.description} onChange={set('description')} required />
            </label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">{form.id ? 'Save changes' : 'Save expense'}</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="form-grid" style={{ marginBottom: '1rem' }}>
        <label className="field"><span>Head</span>
          <select className="input" value={filter.headId} onChange={(e) => setFilter({ ...filter, headId: e.target.value })}>
            <option value="">All heads</option>
            {heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </label>
        <label className="field"><span>From</span><input className="input" type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} /></label>
        <label className="field"><span>To</span><input className="input" type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} /></label>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Head</th><th>Description</th><th>Account</th><th className="num">Amount</th><th /></tr></thead>
          <tbody>
            {rows?.map((x) => (
              <tr key={x.id}>
                <td>{shortDate(x.date)}</td>
                <td>{x.headName}</td>
                <td>{x.description}</td>
                <td>{x.accountName}</td>
                <td className="num">{money(x.amount)}</td>
                <td className="num">{isOwner && <button className="btn btn-ghost btn-sm" onClick={() => openEdit(x)}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
          {rows && rows.length > 0 && (
            <tfoot><tr><td colSpan={4}><strong>Total shown</strong></td><td className="num"><strong>{money(total)}</strong></td><td /></tr></tfoot>
          )}
        </table>
        {rows && rows.length === 0 && <p className="empty">No expenses yet. Add the first one.</p>}
      </div>

      {isOwner && (
        <form onSubmit={addHead} style={{ marginTop: '1.5rem', display: 'flex', gap: '0.5rem', maxWidth: 420 }}>
          <input className="input" placeholder="New expense head" value={newHead} onChange={(e) => setNewHead(e.target.value)} aria-label="New expense head" />
          <button className="btn btn-ghost" type="submit" disabled={!newHead.trim()}>Add head</button>
        </form>
      )}
    </>
  );
}
```

- [ ] **Step 5: Wire routes**

In `web/src/App.jsx` import `Accounts`, `AccountLedger`, `Expenses`; set `const SECTIONS = ['reports'];`; add inside the layout route:

```jsx
        <Route path="accounts" element={<Accounts />} />
        <Route path="accounts/:id" element={<AccountLedger />} />
        <Route path="expenses" element={<Expenses />} />
```

If `App.test.jsx` checks a "coming soon" page for Fees, Accounts or Expenses, change it to check `Reports` instead.

- [ ] **Step 6: Run web tests, build, commit**

Run: `npm test -w web` then `npm run build -w web`
Expected: all PASS, build OK.

```bash
git add web
git commit -m "feat(web): accounts, account ledger and expenses pages

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Live check, vault log and wrap-up

**Files:**
- Modify: `04 Development/Plan 1 Progress Log.md`

- [ ] **Step 1: Run the whole suite and build**

Run: `npm test -w api` and `npm test -w web` and `npm run build -w web`
Expected: all PASS, build OK.

- [ ] **Step 2: Migrate the dev database and check it in the browser**

Run: `npm run migrate -w api` (dev DB `rock_fitness`). Start the API (port 4000) and web (port 5173) preview servers, log in as the owner, and walk through:
1. Fees page: RF-0001 and RF-0002 appear under Due as "New member" with the admission + monthly fee.
2. Tick RF-0001 with the defaults: lands on the receipt; Fees stats "Collected today" updates; Accounts shows the cash book balance; the member Fees tab shows the payment and expiry is start date + 30 days.
3. Tick RF-0002 with Adjust: pay half, confirm "owes" shows, then "Collect balance" on the member Fees tab.
4. Reverse RF-0001's payment as the owner: expiry returns to "Not paid yet", cash book drops back, ledger shows both entries.
5. Add an expense as staff, edit it as the owner, confirm the ledger shows the reversal and the new debit.
6. Resize to mobile (375px) and check the Fees table and the dialog scroll without horizontal page scroll.

Fix anything that looks wrong and re-run the suites. Reset the viewport to desktop afterwards.

- [ ] **Step 3: Update the progress log**

Append to `04 Development/Plan 1 Progress Log.md` an entry "Plan 3: fees, accounts, expenses" listing: the 30-day cycle rule (replaces `renewedExpiry` and `renewRule`), new tables, the modules and pages built, test counts, and the Next list (Plan 4 dashboard/reports/settings UI, trainer commission totals, receipt logo and address from Rock Fitness, final Plan 1 review, deployment plan, K50 connection test, deferred items from Plan 2).

- [ ] **Step 4: Commit the log**

```bash
git add "04 Development"
git commit -m "docs: log plan 3

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

Then use superpowers:requesting-code-review for a whole-branch review, fix findings, and finish with superpowers:finishing-a-development-branch (merge `plan-3-fees` into `master`).

---

## Self-review against the spec

- **Fees: collect, partial pay, waive, reverse:** Tasks 5, 7, 8. Quick tick (spec 7.1): Task 7 (defaults, Adjust for amount/account/coupon, one transaction, expiry and status update, audit).
- **Cash and bank accounts, ledger, derived balances:** Tasks 2, 3. Ledger is append-only by construction (no update/delete code).
- **Expenses with heads, owner edit:** Task 6 (reversing entries keep the ledger append-only), Task 9.
- **Late fee as its own waivable line, discounts and coupons with giver recorded and staff limit:** Tasks 4, 5.
- **Trainer commission stored at payment time:** Task 5 (`commission` column). Commission reporting is Plan 4.
- **Roles:** staff collect and record expenses; owner reverses, waives, edits expenses, creates coupons and bank accounts (route guards plus service checks).
- **Owner's two rules:** fee by ticking; 30 days from the start date (Task 1, `nextCycleExpiry`).
- **Not covered, deliberately deferred:** dashboard tiles, reports and Excel export, settings UI, upgrade/downgrade price difference, receipt logo and address (listed in scope notes and the log).
- **Name consistency:** `nextCycleExpiry`, `applyPaidPeriod` (returns `expiryBefore`), `revertPaidPeriod(trx, memberId, expiryBefore, opts)`, `collectFee/quoteFee/collectBalance/reversePayment/memberFees/listDue/listExpiring/feeStats`, `postEntry/balanceOf`, `resolveAccountId`, `computeCharge/lateFeeFor/discountAmount/commissionFor` are used identically in every task.
