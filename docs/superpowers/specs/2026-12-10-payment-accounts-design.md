# Payment Accounts (JazzCash / Easypaisa / HBL) — Design

## Context

Rock Fitness currently has an `accounts` module with exactly two account
types: a single seeded `cash` "Cash book" and `bank` rows created via a
staff-facing "Add bank account" form (name + opening balance only). These
accounts are the posting target for fee collection and expenses — there is no
separate "payment method" concept anywhere in the codebase; picking an
account *is* how a payment's destination is recorded.

This feature extends `accounts` so the gym's real JazzCash, Easypaisa, and
HBL accounts can be registered, each carrying its own identifying number.
This is a deliberately small, self-contained feature: it does **not** include
any live payment-gateway integration (no Safepay/merchant API calls to
verify transactions) — that was explicitly ruled out for now in favor of
manual record-keeping. It exists primarily so the upcoming public
self-registration feature has real account numbers to display to
prospective members; it also makes the existing staff-facing accounts page
useful for recording mobile wallet balances.

## Data model

Migration adds three columns to `accounts`:

- `type` — extend the existing enum from `['cash', 'bank']` to
  `['cash', 'bank', 'mobile_wallet']`. HBL accounts are modeled as `bank`
  (already supported); JazzCash and Easypaisa are `mobile_wallet`.
- `provider` — nullable string, free text (e.g. `'JazzCash'`, `'Easypaisa'`,
  `'HBL'`). Free text rather than a second enum so a new bank or wallet
  provider never needs a migration.
- `account_number` — nullable string. Holds a phone number for mobile
  wallets or an account number/IBAN for bank accounts.

No changes to `ledger_entries` or `ledger.service.js` — balance is still
derived live via `balanceOf()`, unaffected by the new columns.

## API

**`accounts.service.js`**
- `createBankAccount({name, openingBalance}, actorId)` is replaced by
  `createAccount({name, type, provider, accountNumber, openingBalance}, actorId)`,
  inserting all three new/changed fields. `type: 'cash'` is not creatable via
  this path (only the seeded cash book exists, same as today).
- New `updateAccount(id, {name, provider, accountNumber, active}, actorId)` —
  updates the row in place; does not touch `type` (an account's category
  doesn't change after creation) or `opening_balance` (already immutable
  today).
- `listAccounts`/`getAccount`'s `toAccount` mapping includes `provider` and
  `account_number` for everyone (staff included) — only `opening_balance`
  and the derived balance stay owner-only, matching today's split.

**`accounts.routes.js`**
- `createSchema` (zod) becomes:
  ```js
  const createSchema = z.object({
    name: z.string().trim().min(1).max(80),
    type: z.enum(['bank', 'mobile_wallet']),
    provider: z.string().trim().min(1).max(40).optional(),
    accountNumber: z.string().trim().min(1).max(40).optional(),
    openingBalance: z.number().min(0).max(1e9).optional(),
  }).refine(
    (v) => v.type !== 'mobile_wallet' || !!v.provider,
    { message: 'provider is required for mobile_wallet accounts', path: ['provider'] },
  );
  ```
- New `updateSchema`:
  ```js
  const updateSchema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    provider: z.string().trim().min(1).max(40).optional(),
    accountNumber: z.string().trim().min(1).max(40).optional(),
    active: z.boolean().optional(),
  });
  ```
- New route: `PATCH /:id`, owner-only (`requireRole('owner')`), validates
  with `updateSchema`, calls `updateAccount`.
- Existing `POST /` switches to `createSchema`/`createAccount`.

## Web UI (`web/src/pages/Accounts.jsx`)

- "Add bank account" button/heading becomes "Add account".
- The create form gains a **Type** selector (Bank / Mobile Wallet). When
  Mobile Wallet is selected, a **Provider** field appears (free text, e.g.
  "JazzCash"); for Bank it's optional (e.g. "HBL"). An **Account number**
  field is always shown (optional).
- Each account tile gets an **Edit** action (visible to owner only, same
  gating as the balance) opening the same form pre-filled with that
  account's current name/provider/account_number, submitting `PATCH /:id`.
- Tile chip logic (`Cash` / `Bank`) gains a third case: `Mobile Wallet`
  accounts show their `provider` as the chip label (e.g. "JazzCash") instead
  of a generic "Mobile Wallet" chip, since the provider is the useful label.
- `FeeDialog.jsx`'s account selector (currently filters to `type === 'bank'`
  only) is extended to also include `type === 'mobile_wallet'` accounts, so
  staff can record a fee as paid into a wallet.

## Testing

`api/tests/accounts.test.js` additions:
- Creating a `mobile_wallet` account without `provider` → 400.
- Creating a `mobile_wallet` account with `provider`/`accountNumber` → 201,
  row has correct `type`/`provider`/`account_number`.
- Creating a `bank` account with `provider: 'HBL'` → 201.
- `PATCH /:id` as owner → 200, fields updated; as staff → 403.
- `GET /` as staff includes `provider`/`account_number` but not balance.

## Out of scope

- Any JazzCash/Easypaisa/HBL merchant API integration or automatic
  transaction verification (explicitly deferred; manual record-keeping only
  for now).
- The public self-registration page that will display these accounts
  (separate feature/spec, built next).
- The door access-control mechanism (separate feature, not yet explored).
