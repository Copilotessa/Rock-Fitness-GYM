# Payment Accounts (JazzCash / Easypaisa / HBL) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the gym classify its real JazzCash, Easypaisa, and HBL accounts in the existing `accounts` module (new `mobile_wallet` type, `provider`, `account_number`), with an owner-only edit endpoint — no live payment-gateway integration.

**Architecture:** Extend the existing `accounts` table/service/routes/UI in place, following the established patterns (zod validation, `requireRole('owner')` gating, `recordAudit`, derived balances via `ledger.service.js`). No new tables, no new modules.

**Tech Stack:** Express 4, Knex/mysql2, zod, vitest/supertest (api); React 18, vitest/@testing-library/react (web).

---

### Task 1: Migration — extend `type` enum, add `provider`/`account_number`

**Files:**
- Create: `api/src/db/migrations/20261210000001_accounts_payment_types.js`

- [ ] **Step 1: Write the migration**

```js
export async function up(knex) {
  await knex.raw("ALTER TABLE accounts MODIFY COLUMN type ENUM('cash','bank','mobile_wallet') NOT NULL");
  await knex.schema.alterTable('accounts', (t) => {
    t.string('provider', 40).nullable();
    t.string('account_number', 40).nullable();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('accounts', (t) => {
    t.dropColumn('provider');
    t.dropColumn('account_number');
  });
  await knex.raw("ALTER TABLE accounts MODIFY COLUMN type ENUM('cash','bank') NOT NULL");
}
```

- [ ] **Step 2: Run the migration against the dev and test databases**

Run: `cd api && npx knex migrate:latest` (uses `development` by default)
Run: `cd api && npx knex migrate:latest --env test`
Expected: both print `Batch ... run: 1 migrations` with no errors.

- [ ] **Step 3: Commit**

```bash
git add api/src/db/migrations/20261210000001_accounts_payment_types.js
git commit -m "feat: add mobile_wallet type, provider, account_number to accounts"
```

---

### Task 2: `accounts.service.js` — `createAccount` / `updateAccount`

**Files:**
- Modify: `api/src/modules/accounts/accounts.service.js`
- Test: `api/tests/accounts.test.js`

- [ ] **Step 1: Write the failing tests**

Add to `api/tests/accounts.test.js`, inside the existing `describe('accounts API', ...)` block (after the `'lets only the owner add a bank account'` test):

```js
  it('creates a mobile wallet account with provider and account number', async () => {
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Gym JazzCash', type: 'mobile_wallet', provider: 'JazzCash', accountNumber: '03001234567' };
    const res = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.account).toMatchObject({
      name: 'Gym JazzCash', type: 'mobile_wallet', provider: 'JazzCash', accountNumber: '03001234567', balance: 0,
    });
  });

  it('rejects a mobile wallet account with no provider', async () => {
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Gym Wallet', type: 'mobile_wallet', accountNumber: '03001234567' };
    const res = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(res.status).toBe(400);
  });

  it('creates a bank account with a provider name', async () => {
    const owner = await tokenFor(app, 'owner');
    const body = { name: 'Gym HBL', type: 'bank', provider: 'HBL', accountNumber: 'PK00HBL0000000000001', openingBalance: 1000 };
    const res = await request(app).post('/api/accounts').set(auth(owner)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.account).toMatchObject({ name: 'Gym HBL', type: 'bank', provider: 'HBL', accountNumber: 'PK00HBL0000000000001' });
  });

  it('lets the owner edit an account, but not staff', async () => {
    const owner = await tokenFor(app, 'owner');
    const staff = await tokenFor(app, 'staff');
    const id = await makeBankAccount({ name: 'Old Name', provider: 'HBL', account_number: '111' });
    const staffRes = await request(app).patch(`/api/accounts/${id}`).set(auth(staff)).send({ name: 'New Name' });
    expect(staffRes.status).toBe(403);
    const ownerRes = await request(app).patch(`/api/accounts/${id}`).set(auth(owner)).send({ name: 'New Name', accountNumber: '222' });
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.account).toMatchObject({ name: 'New Name', accountNumber: '222', provider: 'HBL' });
  });

  it('includes provider and account number in the staff view, but not balance', async () => {
    const staff = await tokenFor(app, 'staff');
    await makeBankAccount({ name: 'Gym HBL', provider: 'HBL', account_number: '333' });
    const res = await request(app).get('/api/accounts').set(auth(staff));
    const acc = res.body.accounts.find((a) => a.name === 'Gym HBL');
    expect(acc).toMatchObject({ provider: 'HBL', accountNumber: '333' });
    expect(acc.balance).toBeUndefined();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd api && npx vitest run tests/accounts.test.js`
Expected: FAIL — `createAccount`/`updateAccount` don't exist yet, `type: 'mobile_wallet'` rejected by current enum/schema, `PATCH` route doesn't exist (404).

- [ ] **Step 3: Implement `createAccount` and `updateAccount`**

Replace lines 1-13 and 40-47 of `api/src/modules/accounts/accounts.service.js`:

```js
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
```

```js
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
  const before = await getAccount(id);
  const changes = {};
  if (name !== undefined) changes.name = name;
  if (provider !== undefined) changes.provider = provider || null;
  if (accountNumber !== undefined) changes.account_number = accountNumber || null;
  if (active !== undefined) changes.active = active;
  await db.transaction(async (trx) => {
    await trx('accounts').where({ id }).update(changes);
    await recordAudit({ actorId, entity: 'account', entityId: id, action: 'update', before, after: changes }, trx);
  });
  return getAccount(id);
}
```

Leave `listAccounts`, `getAccount`, `defaultCashAccountId`, `resolveAccountId`, and `getLedger` unchanged.

- [ ] **Step 4: Update `accounts.routes.js`**

Replace the full contents of `api/src/modules/accounts/accounts.routes.js`:

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { listAccounts, createAccount, updateAccount, getLedger } from './accounts.service.js';

// YYYY-MM-DD that is a real calendar day (rejects 2026-02-31).
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Invalid date');
const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(['bank', 'mobile_wallet']),
  provider: z.string().trim().min(1).max(40).optional(),
  accountNumber: z.string().trim().min(1).max(40).optional(),
  openingBalance: z.number().min(0).max(1_000_000_000).optional(),
}).refine(
  (v) => v.type !== 'mobile_wallet' || !!v.provider,
  { message: 'provider is required for mobile_wallet accounts', path: ['provider'] },
);
const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  provider: z.string().trim().min(1).max(40).optional(),
  accountNumber: z.string().trim().min(1).max(40).optional(),
  active: z.boolean().optional(),
});
const rangeSchema = z.object({ from: dateStr.optional(), to: dateStr.optional() });

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const accounts = await listAccounts();
  // Staff can see how to point a member at an account, but not its balance.
  res.json({
    accounts: req.user.role === 'owner'
      ? accounts
      : accounts.map(({ id, name, type, provider, accountNumber, active }) => ({ id, name, type, provider, accountNumber, active })),
  });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const account = await createAccount(createSchema.parse(req.body), req.user.id);
  res.status(201).json({ account });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  const account = await updateAccount(idParam(req), updateSchema.parse(req.body), req.user.id);
  res.json({ account });
}));

router.get('/:id/ledger', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json(await getLedger(idParam(req), rangeSchema.parse(req.query)));
}));

export default router;
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd api && npx vitest run tests/accounts.test.js`
Expected: PASS (all tests in the file, including the pre-existing ones).

- [ ] **Step 6: Run the full API test suite**

Run: `cd api && npx vitest run`
Expected: PASS — no regressions in `fees`/`expenses` tests that create accounts via `createBankAccount` (none do; they use `makeBankAccount` test helper, which inserts directly).

- [ ] **Step 7: Commit**

```bash
git add api/src/modules/accounts/accounts.service.js api/src/modules/accounts/accounts.routes.js api/tests/accounts.test.js
git commit -m "feat: classify accounts as cash/bank/mobile_wallet with provider and account number"
```

---

### Task 3: `FeeDialog.jsx` — allow collecting fees into a mobile wallet

**Files:**
- Modify: `web/src/components/FeeDialog.jsx:101`

- [ ] **Step 1: Update the account filter**

Change line 101 from:

```js
                {accounts.filter((a) => a.type === 'bank').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
```

to:

```js
                {accounts.filter((a) => a.type === 'bank' || a.type === 'mobile_wallet').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
```

- [ ] **Step 2: Run the web test suite**

Run: `cd web && npx vitest run`
Expected: PASS — `Fees.test.jsx` doesn't assert on the exact option list, so no change needed there.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/FeeDialog.jsx
git commit -m "feat: allow collecting fees into mobile wallet accounts"
```

---

### Task 4: `Accounts.jsx` — type selector, provider/account number fields, edit action

**Files:**
- Modify: `web/src/pages/Accounts.jsx`
- Test: `web/src/pages/Accounts.test.jsx`

- [ ] **Step 1: Write the failing test**

Replace the full contents of `web/src/pages/Accounts.test.jsx`:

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
      { id: 2, name: 'HBL Current', type: 'bank', provider: 'HBL', accountNumber: '111', balance: 40000, active: true },
      { id: 3, name: 'Gym JazzCash', type: 'mobile_wallet', provider: 'JazzCash', accountNumber: '0300', balance: 5000, active: true },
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

  it('labels a mobile wallet tile with its provider', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    expect(await screen.findByText('JazzCash')).toBeTruthy();
  });

  it('hides the edit action from staff', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    await screen.findByText('HBL Current');
    expect(screen.queryByText('Edit')).toBeNull();
  });

  it('shows the owner an edit action that opens a pre-filled form', async () => {
    h.auth.user = { role: 'owner' };
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    await screen.findByText('HBL Current');
    await userEvent.click(screen.getAllByText('Edit')[0]);
    expect(screen.getByDisplayValue('HBL Current')).toBeTruthy();
    expect(screen.getByDisplayValue('111')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd web && npx vitest run src/pages/Accounts.test.jsx`
Expected: FAIL — no "JazzCash" text, no "Edit" button yet.

- [ ] **Step 3: Implement the updated `Accounts.jsx`**

Replace the full contents of `web/src/pages/Accounts.jsx`:

```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money } from '../lib/format.js';

const emptyForm = { id: null, name: '', type: 'bank', provider: '', accountNumber: '', openingBalance: '' };

export default function Accounts() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/accounts').then((d) => setRows(d.accounts));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  function startCreate() { setForm({ ...emptyForm }); }
  function startEdit(a) {
    setForm({ id: a.id, name: a.name, type: a.type, provider: a.provider || '', accountNumber: a.accountNumber || '', openingBalance: '' });
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    try {
      if (form.id) {
        await api(`/accounts/${form.id}`, {
          method: 'PATCH',
          body: { name: form.name, provider: form.provider, accountNumber: form.accountNumber },
        });
      } else {
        await api('/accounts', {
          method: 'POST',
          body: {
            name: form.name,
            type: form.type,
            provider: form.provider || undefined,
            accountNumber: form.accountNumber || undefined,
            openingBalance: Number(form.openingBalance || 0),
          },
        });
      }
      setForm(null);
      await load();
    } catch (err) { setError(err.message); }
  }

  const cash = rows?.find((a) => a.type === 'cash');
  const bankTotal = rows?.filter((a) => a.type === 'bank').reduce((s, a) => s + a.balance, 0) ?? 0;

  function chipLabel(a) {
    if (a.type === 'cash') return 'Cash';
    if (a.type === 'mobile_wallet') return a.provider || 'Mobile Wallet';
    return a.provider || 'Bank';
  }

  return (
    <>
      <PageHeader title="Accounts" sub="Cash in hand and bank balances">
        {isOwner && <button className="btn" onClick={startCreate}>Add account</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}
      {rows && (
        <div className="stat-strip stat-board">
          <StatCard label="Cash in hand" value={money(cash?.balance)} lead />
          <StatCard label="In banks" value={money(bankTotal)} />
        </div>
      )}
      {form && (
        <form className="card form-card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 520 }}>
          <div className="form-grid">
            <label className="field"><span>Account name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            {!form.id && (
              <label className="field"><span>Type</span>
                <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  <option value="bank">Bank</option>
                  <option value="mobile_wallet">Mobile Wallet</option>
                </select>
              </label>
            )}
            {(form.id ? true : form.type === 'mobile_wallet') && (
              <label className="field"><span>Provider</span><input className="input" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} placeholder="JazzCash" /></label>
            )}
            <label className="field"><span>Account number</span><input className="input" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} placeholder="03001234567" /></label>
            {!form.id && (
              <label className="field"><span>Opening balance</span><input className="input" type="number" min="0" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></label>
            )}
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="tile-grid">
        {rows?.map((a) => (
          <div key={a.id} className={`tile${a.active ? '' : ' is-off'}`}>
            <Link to={`/accounts/${a.id}`} className="tile-link">
              <div className="tile-top">
                <h2 className="tile-name">{a.name}</h2>
                <span className="chip">{chipLabel(a)}</span>
              </div>
              <div className="pkg-price">
                <span className="pkg-amount">{money(a.balance)}</span>
                <span className="pkg-period">Balance</span>
              </div>
            </Link>
            {isOwner && a.type !== 'cash' && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(a)}>Edit</button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
```

Note: the tile markup changes from a single `<Link className="tile">` to a `<div className="tile">` wrapping a `<Link className="tile-link">` plus the Edit button, because a clickable Edit button cannot be a descendant of an `<a>` without producing invalid/unreliable click targets. Add the matching CSS so the tile still looks identical to before:

- [ ] **Step 4: Add `.tile-link` styling**

In `web/src/theme.css`, find the existing `.tile` rule (it currently applies display/padding/color directly to the `<a className="tile">`). Add immediately after it:

```css
.tile-link {
  display: block;
  color: inherit;
  text-decoration: none;
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd web && npx vitest run src/pages/Accounts.test.jsx`
Expected: PASS (4/4 tests).

- [ ] **Step 6: Run the full web test suite**

Run: `cd web && npx vitest run`
Expected: PASS — no regressions (no other test queries `.tile` structure or clicks through to an account's ledger page from this component).

- [ ] **Step 7: Commit**

```bash
git add web/src/pages/Accounts.jsx web/src/pages/Accounts.test.jsx web/src/theme.css
git commit -m "feat: add account type/provider/account number fields and edit action to Accounts page"
```

---

### Task 5: Full regression pass

**Files:** none (verification only)

- [ ] **Step 1: Run the whole test suite**

Run: `npm test` (from repo root; runs `npm -w api test && npm -w web test`)
Expected: PASS, 0 failures.

- [ ] **Step 2: Manually smoke-test in the browser**

Start both dev servers (`npm run dev:api`, `npm run dev:web`), log in as owner, go to Accounts:
- Click "Add account", select Mobile Wallet, fill Provider "JazzCash" and Account number, save — confirm the new tile shows "JazzCash" as its chip.
- Click "Edit" on that tile, change the account number, save — confirm the tile reflects the change.
- Log in as staff, confirm no "Edit" button or "Add account" button appear, but tiles are still visible (name + chip, no balance).

No commit for this task — it's a verification checkpoint, not a code change.

---

## Out of scope (per the design spec)

- JazzCash/Easypaisa/HBL merchant API integration or automatic transaction verification.
- The public self-registration page and its payment-screenshot upload (separate plan).
- The door access-control mechanism (separate plan).
