# Plan 2: Members, Packages, Trainers and Membership Lifecycle

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can register members, manage packages and trainers, and move members through the lifecycle (trial, active, grace, expired, frozen, inactive, blocked), with a member profile page. No money yet: fee collection is Plan 3.

**Architecture:** Same modular monolith as Plan 1. New API modules `settings`, `packages`, `trainers`, `members` each follow `routes -> service`. Lifecycle rules live in one pure, fully unit-tested file (`lifecycle.js`) with no database access; a thin `lifecycle.service.js` applies them inside transactions and writes the audit log. Plan 3 will call `applyPaidPeriod` from inside its payment transaction, so renewing and money stay atomic.

**Tech Stack:** Express 4, Knex + mysql2, zod, Vitest + Supertest (API); React 18, React Router 6, Vitest + Testing Library (web). Same as Plan 1.

**Spec:** `docs/superpowers/specs/2026-11-19-rock-fitness-gym-webapp-design.md` sections 4, 5, 6, 7.

---

## Scope notes (decided up front)

- **Out of scope here (Plan 3):** fee collection, discounts and coupons, late fees, upgrade/downgrade with price difference, the "with dues" stat and filter, deleting members (needs the payment history check), trainer commission totals. The member page shows "Fees and ledger" and "Attendance" tabs as placeholders.
- **Expiry is set when the first fee is saved.** A new member starts as `trial` with a membership whose `expiry_date` is NULL. `applyPaidPeriod` (built here, used by Plan 3) sets the expiry and moves them to `active`.
- **Blocked is a flag, not a status value.** `members.blocked` is a boolean; the API reports `status: 'blocked'` while it is set, and the underlying lifecycle status keeps being maintained so unblocking restores the right state.
- **Stored status is refreshed** by `refreshStatuses()`: once at server start, then hourly. It also runs on every status-changing action. Staff cannot set a status directly except through the explicit actions (freeze, unfreeze, deactivate, reactivate). Only the owner can block and unblock.
- **Reactivation** closes the old membership, opens a fresh one on the same package/trainer with no expiry, and sets status `expired` until a fee is paid.
- **Dates and money:** the database layer returns `DATE` columns as `'YYYY-MM-DD'` strings and `DECIMAL` columns as JS numbers (Task 1 configures this). All date math is on those strings in UTC, so there are no timezone surprises.
- **Roles:** everyone logged in can read. Staff can create and edit members, add notes, freeze within the yearly limit, unfreeze, deactivate and reactivate. Owner only: create/edit/delete packages and trainers, block/unblock, freezes beyond the limit.
- **Settings** have code defaults (`graceDays 3`, `trialDays 3`, `freezeDaysPerYear 30`, `renewRule 'from_expiry'`) overridable from the `settings` table. The settings UI is Plan 4.

## File structure

```
api/src/
  db/migrations/
    20261120000001_create_settings.js
    20261120000002_create_packages.js
    20261120000003_create_trainers.js
    20261120000004_create_members.js
    20261120000005_create_memberships.js
    20261120000006_create_freezes.js
    20261120000007_create_notes.js
  shared/params.js                      idParam(req): validated numeric :id
  modules/settings/settings.service.js  getSettings, setSetting, DEFAULTS
  modules/packages/packages.service.js + packages.routes.js
  modules/trainers/trainers.service.js  + trainers.routes.js
  modules/members/
    lifecycle.js                        PURE: dates, computeStatus, renewedExpiry
    members.service.js                  create/get/list/update/stats/notes/audit
    lifecycle.service.js                refreshStatuses, applyPaidPeriod, freeze, unfreeze, deactivate, reactivate, block, unblock
    members.routes.js
  server.js                             MODIFY: start status refresher
  app.js                                MODIFY: mount routers
api/knexfile.js                         MODIFY: dateStrings + decimalNumbers
api/tests/                              one test file per module (+ helpers.js MODIFY)
web/src/
  components/StatusBadge.jsx, PageHeader.jsx (+ tests)
  pages/Packages.jsx, Trainers.jsx, Members.jsx, MemberForm.jsx, MemberDetail.jsx
  App.jsx MODIFY (routes), theme.css MODIFY (table, tabs, form-grid styles)
```

## Conventions for every task

- Work from the repo root. API tests: `npm test -w api`. Web tests: `npm test -w web`. Build: `npm run build -w web`.
- The test DB `rock_fitness_test` must be reachable (`docker start rock-mysql` if needed). Tests migrate automatically via `tests/setup.js`; for the dev DB run `npm run migrate -w api` if that script exists, otherwise `npx knex migrate:latest --knexfile knexfile.js` from `api/`.
- Commit after each task with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Error shape is always `{ error: { code, message, details } }` via `AppError`.

---

### Task 1: Date and decimal handling, settings table and service

**Files:**
- Modify: `api/knexfile.js`
- Create: `api/src/db/migrations/20261120000001_create_settings.js`
- Create: `api/src/modules/settings/settings.service.js`
- Modify: `api/tests/helpers.js`
- Test: `api/tests/settings.test.js`

- [ ] **Step 1: Write the failing test** `api/tests/settings.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { resetDb } from './helpers.js';
import { getSettings, setSetting, DEFAULTS } from '../src/modules/settings/settings.service.js';

beforeEach(resetDb);

describe('settings', () => {
  it('returns defaults when nothing is stored', async () => {
    expect(await getSettings()).toEqual(DEFAULTS);
    expect(DEFAULTS.graceDays).toBe(3);
  });

  it('overrides a default and keeps the type', async () => {
    await setSetting('graceDays', 5);
    await setSetting('renewRule', 'from_today');
    const s = await getSettings();
    expect(s.graceDays).toBe(5);
    expect(s.renewRule).toBe('from_today');
    expect(s.trialDays).toBe(3);
  });

  it('ignores unknown keys when reading and rejects them when writing', async () => {
    await expect(setSetting('nope', 1)).rejects.toThrow(/Unknown setting/);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w api -- settings`
Expected: FAIL (cannot find module `settings.service.js`).

- [ ] **Step 3: Configure date and decimal handling** in `api/knexfile.js`. Replace the `connection` helper:

```js
const connection = (database) => ({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database,
  dateStrings: ['DATE'], // DATE columns come back as 'YYYY-MM-DD', never as JS Date
  decimalNumbers: true, // DECIMAL columns come back as numbers, never as strings
});
```

- [ ] **Step 4: Create the migration** `api/src/db/migrations/20261120000001_create_settings.js`

```js
export async function up(knex) {
  await knex.schema.createTable('settings', (t) => {
    t.string('name', 50).primary();
    t.string('value', 255).notNullable(); // JSON-encoded
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('settings');
}
```

- [ ] **Step 5: Create the service** `api/src/modules/settings/settings.service.js`

```js
import { db } from '../../db/connection.js';

export const DEFAULTS = {
  graceDays: 3,
  trialDays: 3,
  freezeDaysPerYear: 30,
  renewRule: 'from_expiry', // or 'from_today'
};

export async function getSettings(trx = db) {
  const out = { ...DEFAULTS };
  for (const row of await trx('settings')) {
    if (row.name in DEFAULTS) out[row.name] = JSON.parse(row.value);
  }
  return out;
}

export async function setSetting(name, value, trx = db) {
  if (!(name in DEFAULTS)) throw new Error(`Unknown setting: ${name}`);
  const json = JSON.stringify(value);
  await trx('settings').insert({ name, value: json }).onConflict('name').merge({ value: json });
}
```

- [ ] **Step 6: Make `resetDb` clear settings.** In `api/tests/helpers.js`, inside `resetDb` add `await db('settings').del();` before the `audit_log` line.

- [ ] **Step 7: Run the tests**

Run: `npm test -w api`
Expected: PASS (all previous 29 tests plus 3 new).

- [ ] **Step 8: Commit**

```bash
git add api
git commit -m "feat(api): settings table with typed defaults, date/decimal handling"
```

---

### Task 2: Schema for packages, trainers, members, memberships, freezes, notes

**Files:**
- Create: the six migrations `20261120000002` to `20261120000007` listed below
- Modify: `api/tests/helpers.js`
- Test: `api/tests/schema-plan2.test.js`

- [ ] **Step 1: Write the failing test** `api/tests/schema-plan2.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb } from './helpers.js';

beforeEach(resetDb);

const cols = async (table) => Object.keys(await db(table).columnInfo());

describe('plan 2 schema', () => {
  it('has the expected columns', async () => {
    expect(await cols('packages')).toEqual(
      expect.arrayContaining(['id', 'name', 'gender', 'period', 'price', 'active']),
    );
    expect(await cols('trainers')).toEqual(
      expect.arrayContaining(['id', 'name', 'phone', 'is_personal_trainer', 'is_gym_trainer', 'status']),
    );
    expect(await cols('members')).toEqual(
      expect.arrayContaining([
        'id', 'member_code', 'name', 'relative_name', 'gender', 'phone', 'nic', 'address',
        'height_cm', 'weight_kg', 'photo_path', 'status', 'blocked', 'join_date', 'device_user_id',
      ]),
    );
    expect(await cols('memberships')).toEqual(
      expect.arrayContaining([
        'id', 'member_id', 'package_id', 'trainer_id', 'admission_fee', 'monthly_fee',
        'trainer_fee', 'trainer_commission_pct', 'start_date', 'expiry_date', 'is_current',
      ]),
    );
    expect(await cols('freezes')).toEqual(
      expect.arrayContaining(['id', 'membership_id', 'start_date', 'days', 'reason', 'approved_by', 'ended_on']),
    );
    expect(await cols('notes')).toEqual(
      expect.arrayContaining(['id', 'member_id', 'author_id', 'text', 'created_at']),
    );
  });

  it('returns DATE as a string and DECIMAL as a number', async () => {
    await db('packages').insert({ name: 'Gold', period: 'monthly', price: 1500.5 });
    const [pkg] = await db('packages');
    expect(pkg.price).toBe(1500.5);
    const [id] = await db('members').insert({ name: 'A', gender: 'male', phone: '1', join_date: '2026-11-20' });
    const member = await db('members').where({ id }).first();
    expect(member.join_date).toBe('2026-11-20');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w api -- schema-plan2`
Expected: FAIL (tables do not exist).

- [ ] **Step 3: Create the migrations**

`api/src/db/migrations/20261120000002_create_packages.js`
```js
export async function up(knex) {
  await knex.schema.createTable('packages', (t) => {
    t.increments('id');
    t.string('name', 100).notNullable();
    t.enu('gender', ['male', 'female', 'any']).notNullable().defaultTo('any');
    t.enu('period', ['monthly', 'quarterly', 'half_yearly', 'yearly']).notNullable();
    t.decimal('price', 10, 2).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('packages');
}
```

`api/src/db/migrations/20261120000003_create_trainers.js`
```js
export async function up(knex) {
  await knex.schema.createTable('trainers', (t) => {
    t.increments('id');
    t.string('name', 100).notNullable();
    t.string('phone', 30).nullable();
    t.boolean('is_personal_trainer').notNullable().defaultTo(false);
    t.boolean('is_gym_trainer').notNullable().defaultTo(true);
    t.enu('status', ['active', 'inactive']).notNullable().defaultTo('active');
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('trainers');
}
```

`api/src/db/migrations/20261120000004_create_members.js`
```js
export async function up(knex) {
  await knex.schema.createTable('members', (t) => {
    t.increments('id');
    t.string('member_code', 20).nullable().unique();
    t.string('name', 100).notNullable();
    t.string('relative_name', 100).nullable();
    t.enu('gender', ['male', 'female']).notNullable();
    t.string('phone', 30).notNullable();
    t.string('nic', 20).nullable();
    t.string('address', 255).nullable();
    t.decimal('height_cm', 5, 1).nullable();
    t.decimal('weight_kg', 5, 1).nullable();
    t.string('photo_path', 255).nullable();
    t.enu('status', ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive'])
      .notNullable()
      .defaultTo('trial');
    t.boolean('blocked').notNullable().defaultTo(false);
    t.date('join_date').notNullable();
    t.string('device_user_id', 30).nullable().unique();
    t.timestamps(true, true);
    t.index(['name']);
    t.index(['phone']);
    t.index(['status']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('members');
}
```

`api/src/db/migrations/20261120000005_create_memberships.js`
```js
export async function up(knex) {
  await knex.schema.createTable('memberships', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().notNullable().references('id').inTable('members');
    t.integer('package_id').unsigned().notNullable().references('id').inTable('packages');
    t.integer('trainer_id').unsigned().nullable().references('id').inTable('trainers');
    t.decimal('admission_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('monthly_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('trainer_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('trainer_commission_pct', 5, 2).notNullable().defaultTo(0);
    t.date('start_date').notNullable();
    t.date('expiry_date').nullable(); // set when the first fee is saved
    t.boolean('is_current').notNullable().defaultTo(true);
    t.timestamps(true, true);
    t.index(['member_id', 'is_current']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('memberships');
}
```

`api/src/db/migrations/20261120000006_create_freezes.js`
```js
export async function up(knex) {
  await knex.schema.createTable('freezes', (t) => {
    t.increments('id');
    t.integer('membership_id').unsigned().notNullable().references('id').inTable('memberships');
    t.date('start_date').notNullable();
    t.integer('days').notNullable();
    t.string('reason', 255).nullable();
    t.integer('approved_by').unsigned().nullable().references('id').inTable('users');
    t.date('ended_on').nullable();
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('freezes');
}
```

`api/src/db/migrations/20261120000007_create_notes.js`
```js
export async function up(knex) {
  await knex.schema.createTable('notes', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().notNullable().references('id').inTable('members');
    t.integer('author_id').unsigned().notNullable().references('id').inTable('users');
    t.text('text').notNullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('notes');
}
```

- [ ] **Step 4: Update `resetDb`** in `api/tests/helpers.js` so deletes respect foreign keys. Replace the whole function body:

```js
export async function resetDb() {
  resetLoginLimiter();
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
```

- [ ] **Step 5: Run the tests**

Run: `npm test -w api`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api
git commit -m "feat(api): schema for packages, trainers, members, memberships, freezes, notes"
```

---

### Task 3: Pure lifecycle rules

**Files:**
- Create: `api/src/modules/members/lifecycle.js`
- Test: `api/tests/lifecycle.test.js`

- [ ] **Step 1: Write the failing test** `api/tests/lifecycle.test.js`

```js
import { describe, it, expect } from 'vitest';
import {
  addDays, addMonths, diffDays, computeStatus, renewedExpiry, PERIOD_MONTHS,
} from '../src/modules/members/lifecycle.js';

describe('date helpers', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('adds months and clamps to the end of a short month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-20', 3)).toBe('2027-02-20');
    expect(addMonths('2026-11-20', 12)).toBe('2027-11-20');
  });

  it('diffs days as a minus b', () => {
    expect(diffDays('2026-11-20', '2026-11-17')).toBe(3);
    expect(diffDays('2026-11-17', '2026-11-20')).toBe(-3);
  });

  it('maps periods to months', () => {
    expect(PERIOD_MONTHS).toEqual({ monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 });
  });
});

describe('computeStatus', () => {
  const base = { joinDate: '2026-10-01', graceDays: 3, trialDays: 3 };

  it('is active up to and including the expiry date', () => {
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-20' })).toBe('active');
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-10' })).toBe('active');
  });

  it('is grace for graceDays after expiry, then expired', () => {
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-21' })).toBe('grace');
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-23' })).toBe('grace');
    expect(computeStatus({ ...base, status: 'active', expiryDate: '2026-11-20', today: '2026-11-24' })).toBe('expired');
  });

  it('keeps frozen and inactive as they are', () => {
    expect(computeStatus({ ...base, status: 'frozen', expiryDate: '2026-01-01', today: '2026-11-20' })).toBe('frozen');
    expect(computeStatus({ ...base, status: 'inactive', expiryDate: '2026-12-31', today: '2026-11-20' })).toBe('inactive');
  });

  it('is trial while there is no expiry and the trial window is open, then expired', () => {
    const t = { ...base, status: 'trial', expiryDate: null, joinDate: '2026-11-20' };
    expect(computeStatus({ ...t, today: '2026-11-20' })).toBe('trial');
    expect(computeStatus({ ...t, today: '2026-11-23' })).toBe('trial');
    expect(computeStatus({ ...t, today: '2026-11-24' })).toBe('expired');
  });
});

describe('renewedExpiry', () => {
  const base = { period: 'monthly', graceDays: 3, rule: 'from_expiry' };

  it('extends from the old expiry when still active', () => {
    expect(renewedExpiry({ ...base, currentExpiry: '2026-11-25', today: '2026-11-20' })).toBe('2026-12-25');
  });

  it('extends from the old expiry during grace', () => {
    expect(renewedExpiry({ ...base, currentExpiry: '2026-11-20', today: '2026-11-22' })).toBe('2026-12-20');
  });

  it('starts from today once expired', () => {
    expect(renewedExpiry({ ...base, currentExpiry: '2026-10-01', today: '2026-11-20' })).toBe('2026-12-20');
  });

  it('starts from today when there is no expiry yet', () => {
    expect(renewedExpiry({ ...base, currentExpiry: null, today: '2026-11-20', period: 'quarterly' })).toBe('2027-02-20');
  });

  it('always starts from today under the from_today rule', () => {
    expect(renewedExpiry({ ...base, rule: 'from_today', currentExpiry: '2026-11-25', today: '2026-11-20' })).toBe('2026-12-20');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w api -- lifecycle`
Expected: FAIL (cannot find module).

- [ ] **Step 3: Implement** `api/src/modules/members/lifecycle.js`

```js
// Pure lifecycle rules. No database access. All dates are 'YYYY-MM-DD' strings handled in UTC.
const DAY_MS = 86400000;

export const PERIOD_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const fmt = (d) => d.toISOString().slice(0, 10);

export function todayStr(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function addDays(s, n) {
  return fmt(new Date(parse(s).getTime() + n * DAY_MS));
}

export function addMonths(s, n) {
  const d = parse(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return fmt(d);
}

/** a minus b, in whole days */
export function diffDays(a, b) {
  return Math.round((parse(a).getTime() - parse(b).getTime()) / DAY_MS);
}

/**
 * The status a member should have today. `frozen` and `inactive` are explicit
 * states set by actions, so they are returned unchanged.
 */
export function computeStatus({ status, expiryDate, joinDate, today, graceDays, trialDays }) {
  if (status === 'frozen' || status === 'inactive') return status;
  if (!expiryDate) return diffDays(today, joinDate) <= trialDays ? 'trial' : 'expired';
  const over = diffDays(today, expiryDate);
  if (over <= 0) return 'active';
  if (over <= graceDays) return 'grace';
  return 'expired';
}

/** New expiry after a paid period. See spec section 5, "Renew". */
export function renewedExpiry({ currentExpiry, period, today, graceDays, rule }) {
  const months = PERIOD_MONTHS[period];
  if (!months) throw new Error(`Unknown period: ${period}`);
  const stillCovered = currentExpiry && diffDays(today, currentExpiry) <= graceDays;
  const from = rule === 'from_expiry' && stillCovered ? currentExpiry : today;
  return addMonths(from, months);
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -w api`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api
git commit -m "feat(api): pure membership lifecycle rules"
```


### Task 4: Packages API

**Files:**
- Create: `api/src/shared/params.js`
- Create: `api/src/modules/packages/packages.service.js`
- Create: `api/src/modules/packages/packages.routes.js`
- Modify: `api/src/app.js`
- Modify: `api/tests/helpers.js` (add `tokenFor`, `makePackage`)
- Test: `api/tests/packages.test.js`

- [ ] **Step 1: Add test helpers.** Append to `api/tests/helpers.js`:

```js
/** Create a user with the given role and return a login token for them. */
export async function tokenFor(app, role = 'owner') {
  const user = await makeUser({ username: role, displayName: role, role });
  return loginToken(app, user);
}

export async function makePackage(overrides = {}) {
  const [id] = await db('packages').insert({
    name: 'Monthly',
    gender: 'any',
    period: 'monthly',
    price: 2000,
    ...overrides,
  });
  return id;
}

export async function makeTrainer(overrides = {}) {
  const [id] = await db('trainers').insert({ name: 'Coach Ali', ...overrides });
  return id;
}
```

- [ ] **Step 2: Write the failing test** `api/tests/packages.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, tokenFor, makePackage } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const body = { name: 'Gold', gender: 'any', period: 'quarterly', price: 5500 };

describe('packages API', () => {
  it('requires login', async () => {
    const res = await request(app).get('/api/packages');
    expect(res.status).toBe(401);
  });

  it('owner creates a package and it is audited', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/packages').set(auth(t)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.package).toMatchObject({ name: 'Gold', period: 'quarterly', price: 5500, active: true });
    const audit = await db('audit_log').where({ entity: 'package', action: 'create' });
    expect(audit).toHaveLength(1);
  });

  it('staff can list but not create, edit or delete', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makePackage();
    expect((await request(app).get('/api/packages').set(auth(t))).status).toBe(200);
    expect((await request(app).post('/api/packages').set(auth(t)).send(body)).status).toBe(403);
    expect((await request(app).patch(`/api/packages/${id}`).set(auth(t)).send({ price: 1 })).status).toBe(403);
    expect((await request(app).delete(`/api/packages/${id}`).set(auth(t))).status).toBe(403);
  });

  it('rejects invalid input', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/packages').set(auth(t)).send({ ...body, price: -5 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lists packages with a member count', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await makePackage({ name: 'Basic' });
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: id, start_date: '2026-11-20' });
    const res = await request(app).get('/api/packages').set(auth(t));
    expect(res.body.packages[0]).toMatchObject({ name: 'Basic', memberCount: 1 });
  });

  it('updates a package', async () => {
    const t = await tokenFor(app, 'owner');
    const id = await makePackage();
    const res = await request(app).patch(`/api/packages/${id}`).set(auth(t)).send({ price: 2500, active: false });
    expect(res.status).toBe(200);
    expect(res.body.package).toMatchObject({ price: 2500, active: false });
  });

  it('deletes an unused package but refuses one with members', async () => {
    const t = await tokenFor(app, 'owner');
    const unused = await makePackage({ name: 'Unused' });
    expect((await request(app).delete(`/api/packages/${unused}`).set(auth(t))).status).toBe(204);

    const used = await makePackage({ name: 'Used' });
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: used, start_date: '2026-11-20' });
    const res = await request(app).delete(`/api/packages/${used}`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_HISTORY');
  });

  it('returns 404 for a missing package and 400 for a bad id', async () => {
    const t = await tokenFor(app, 'owner');
    expect((await request(app).get('/api/packages/9999').set(auth(t))).status).toBe(404);
    expect((await request(app).get('/api/packages/abc').set(auth(t))).status).toBe(400);
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npm test -w api -- packages`
Expected: FAIL (404 on routes, module not found).

- [ ] **Step 4: Create** `api/src/shared/params.js`

```js
import { AppError } from './errors.js';

/** Read and validate the numeric :id route parameter. */
export function idParam(req) {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n < 1) throw new AppError(400, 'BAD_ID', 'Invalid id');
  return n;
}
```

- [ ] **Step 5: Create** `api/src/modules/packages/packages.service.js`

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

const toPackage = (r) => ({
  id: r.id,
  name: r.name,
  gender: r.gender,
  period: r.period,
  price: r.price,
  active: !!r.active,
  ...(r.member_count !== undefined ? { memberCount: Number(r.member_count) } : {}),
});

const toColumns = (input) => {
  const cols = {};
  for (const k of ['name', 'gender', 'period', 'price', 'active']) {
    if (input[k] !== undefined) cols[k] = input[k];
  }
  return cols;
};

export async function listPackages() {
  const rows = await db('packages as p')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.package_id', 'p.id').andOnVal('ms.is_current', 1);
    })
    .groupBy('p.id')
    .select('p.*')
    .count({ member_count: 'ms.id' })
    .orderBy('p.name');
  return rows.map(toPackage);
}

export async function getPackage(id) {
  const row = await db('packages').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Package not found');
  return toPackage(row);
}

export async function createPackage(input, actorId) {
  const [id] = await db('packages').insert(toColumns(input));
  const created = await getPackage(id);
  await recordAudit({ actorId, entity: 'package', entityId: id, action: 'create', after: created });
  return created;
}

export async function updatePackage(id, input, actorId) {
  const before = await getPackage(id);
  const cols = toColumns(input);
  if (Object.keys(cols).length) await db('packages').where({ id }).update(cols);
  const after = await getPackage(id);
  await recordAudit({ actorId, entity: 'package', entityId: id, action: 'update', before, after });
  return after;
}

export async function deletePackage(id, actorId) {
  const before = await getPackage(id);
  const used = await db('memberships').where({ package_id: id }).first();
  if (used) {
    throw new AppError(409, 'HAS_HISTORY', 'This package has members on record. Deactivate it instead.');
  }
  await db('packages').where({ id }).del();
  await recordAudit({ actorId, entity: 'package', entityId: id, action: 'delete', before });
}
```

- [ ] **Step 6: Create** `api/src/modules/packages/packages.routes.js`

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  listPackages, getPackage, createPackage, updatePackage, deletePackage,
} from './packages.service.js';

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  gender: z.enum(['male', 'female', 'any']).default('any'),
  period: z.enum(['monthly', 'quarterly', 'half_yearly', 'yearly']),
  price: z.number().positive().max(10000000),
  active: z.boolean().default(true),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ packages: await listPackages() });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ package: await getPackage(idParam(req)) });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const created = await createPackage(schema.parse(req.body), req.user.id);
  res.status(201).json({ package: created });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  const updated = await updatePackage(idParam(req), schema.partial().parse(req.body), req.user.id);
  res.json({ package: updated });
}));

router.delete('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  await deletePackage(idParam(req), req.user.id);
  res.status(204).end();
}));

export default router;
```

- [ ] **Step 7: Mount the router.** In `api/src/app.js` add `import packagesRoutes from './modules/packages/packages.routes.js';` with the other imports, and add `app.use('/api/packages', packagesRoutes);` directly above the `// module routers are mounted above this line` comment.

- [ ] **Step 8: Run the tests**

Run: `npm test -w api`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add api
git commit -m "feat(api): packages CRUD with member counts and audit"
```

---

### Task 5: Trainers API

**Files:**
- Create: `api/src/modules/trainers/trainers.service.js`
- Create: `api/src/modules/trainers/trainers.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/trainers.test.js`

- [ ] **Step 1: Write the failing test** `api/tests/trainers.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, tokenFor, makePackage, makeTrainer } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('trainers API', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/trainers')).status).toBe(401);
  });

  it('owner creates a trainer with defaults and it is audited', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/trainers').set(auth(t)).send({ name: 'Coach Sara', phone: '0300' });
    expect(res.status).toBe(201);
    expect(res.body.trainer).toMatchObject({
      name: 'Coach Sara', isPersonalTrainer: false, isGymTrainer: true, status: 'active',
    });
    expect(await db('audit_log').where({ entity: 'trainer', action: 'create' })).toHaveLength(1);
  });

  it('staff can list but not create', async () => {
    const t = await tokenFor(app, 'staff');
    await makeTrainer();
    expect((await request(app).get('/api/trainers').set(auth(t))).status).toBe(200);
    expect((await request(app).post('/api/trainers').set(auth(t)).send({ name: 'X' })).status).toBe(403);
  });

  it('rejects an empty name', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).post('/api/trainers').set(auth(t)).send({ name: '  ' });
    expect(res.status).toBe(400);
  });

  it('lists trainers with member counts and updates them', async () => {
    const t = await tokenFor(app, 'owner');
    const trainerId = await makeTrainer({ name: 'Coach Ali' });
    const pkg = await makePackage();
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: pkg, trainer_id: trainerId, start_date: '2026-11-20' });

    const list = await request(app).get('/api/trainers').set(auth(t));
    expect(list.body.trainers[0]).toMatchObject({ name: 'Coach Ali', memberCount: 1 });

    const up = await request(app).patch(`/api/trainers/${trainerId}`).set(auth(t)).send({ status: 'inactive' });
    expect(up.body.trainer.status).toBe('inactive');
  });

  it('deletes an unused trainer but refuses one with members', async () => {
    const t = await tokenFor(app, 'owner');
    const unused = await makeTrainer({ name: 'Unused' });
    expect((await request(app).delete(`/api/trainers/${unused}`).set(auth(t))).status).toBe(204);

    const used = await makeTrainer({ name: 'Used' });
    const pkg = await makePackage();
    const [memberId] = await db('members').insert({ name: 'M', gender: 'male', phone: '12345', join_date: '2026-11-20' });
    await db('memberships').insert({ member_id: memberId, package_id: pkg, trainer_id: used, start_date: '2026-11-20' });
    const res = await request(app).delete(`/api/trainers/${used}`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_HISTORY');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w api -- trainers`
Expected: FAIL.

- [ ] **Step 3: Create** `api/src/modules/trainers/trainers.service.js`

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

const toTrainer = (r) => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  isPersonalTrainer: !!r.is_personal_trainer,
  isGymTrainer: !!r.is_gym_trainer,
  status: r.status,
  ...(r.member_count !== undefined ? { memberCount: Number(r.member_count) } : {}),
});

const toColumns = (input) => {
  const cols = {};
  if (input.name !== undefined) cols.name = input.name;
  if (input.phone !== undefined) cols.phone = input.phone;
  if (input.isPersonalTrainer !== undefined) cols.is_personal_trainer = input.isPersonalTrainer;
  if (input.isGymTrainer !== undefined) cols.is_gym_trainer = input.isGymTrainer;
  if (input.status !== undefined) cols.status = input.status;
  return cols;
};

export async function listTrainers() {
  const rows = await db('trainers as t')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.trainer_id', 't.id').andOnVal('ms.is_current', 1);
    })
    .groupBy('t.id')
    .select('t.*')
    .count({ member_count: 'ms.id' })
    .orderBy('t.name');
  return rows.map(toTrainer);
}

export async function getTrainer(id) {
  const row = await db('trainers').where({ id }).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Trainer not found');
  return toTrainer(row);
}

export async function createTrainer(input, actorId) {
  const [id] = await db('trainers').insert(toColumns(input));
  const created = await getTrainer(id);
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'create', after: created });
  return created;
}

export async function updateTrainer(id, input, actorId) {
  const before = await getTrainer(id);
  const cols = toColumns(input);
  if (Object.keys(cols).length) await db('trainers').where({ id }).update(cols);
  const after = await getTrainer(id);
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'update', before, after });
  return after;
}

export async function deleteTrainer(id, actorId) {
  const before = await getTrainer(id);
  const used = await db('memberships').where({ trainer_id: id }).first();
  if (used) {
    throw new AppError(409, 'HAS_HISTORY', 'This trainer has members on record. Mark them inactive instead.');
  }
  await db('trainers').where({ id }).del();
  await recordAudit({ actorId, entity: 'trainer', entityId: id, action: 'delete', before });
}
```

- [ ] **Step 4: Create** `api/src/modules/trainers/trainers.routes.js`

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import {
  listTrainers, getTrainer, createTrainer, updateTrainer, deleteTrainer,
} from './trainers.service.js';

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).nullable().optional(),
  isPersonalTrainer: z.boolean().default(false),
  isGymTrainer: z.boolean().default(true),
  status: z.enum(['active', 'inactive']).default('active'),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ trainers: await listTrainers() });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ trainer: await getTrainer(idParam(req)) });
}));

router.post('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const created = await createTrainer(schema.parse(req.body), req.user.id);
  res.status(201).json({ trainer: created });
}));

router.patch('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  const updated = await updateTrainer(idParam(req), schema.partial().parse(req.body), req.user.id);
  res.json({ trainer: updated });
}));

router.delete('/:id', requireRole('owner'), asyncHandler(async (req, res) => {
  await deleteTrainer(idParam(req), req.user.id);
  res.status(204).end();
}));

export default router;
```

- [ ] **Step 5: Mount** in `api/src/app.js`: import `trainersRoutes from './modules/trainers/trainers.routes.js'` and add `app.use('/api/trainers', trainersRoutes);` above the mount comment.

- [ ] **Step 6: Run the tests**

Run: `npm test -w api`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add api
git commit -m "feat(api): trainers CRUD with member counts and audit"
```

---

### Task 6: Members API (create, read, list, search, edit, stats)

**Files:**
- Create: `api/src/modules/members/members.service.js`
- Create: `api/src/modules/members/members.routes.js`
- Modify: `api/src/app.js`
- Modify: `api/tests/helpers.js` (add `makeMember`)
- Test: `api/tests/members.test.js`

- [ ] **Step 1: Add a helper.** Append to `api/tests/helpers.js`:

```js
/** Insert a member plus a current membership directly (no API). Returns the member id. */
export async function makeMember({ packageId, trainerId = null, member = {}, membership = {} } = {}) {
  const pkg = packageId ?? (await makePackage());
  const [id] = await db('members').insert({
    name: 'Test Member',
    gender: 'male',
    phone: '03001234567',
    join_date: '2026-11-20',
    ...member,
  });
  await db('members').where({ id }).update({ member_code: `RF-${String(id).padStart(4, '0')}` });
  await db('memberships').insert({
    member_id: id,
    package_id: pkg,
    trainer_id: trainerId,
    start_date: member.join_date ?? '2026-11-20',
    monthly_fee: 2000,
    ...membership,
  });
  return id;
}
```

- [ ] **Step 2: Write the failing test** `api/tests/members.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { todayStr } from '../src/modules/members/lifecycle.js';
import { resetDb, tokenFor, makePackage, makeTrainer, makeMember } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const newMember = (packageId, extra = {}) => ({
  name: 'Bilal Khan',
  gender: 'male',
  phone: '03001234567',
  packageId,
  ...extra,
});

describe('members API: create and read', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/members')).status).toBe(401);
  });

  it('staff registers a member: code, trial status, membership and audit', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage({ price: 2500 });
    const res = await request(app).post('/api/members').set(auth(t)).send(newMember(pkg, { admissionFee: 1000 }));
    expect(res.status).toBe(201);
    const m = res.body.member;
    expect(m.memberCode).toBe(`RF-${String(m.id).padStart(4, '0')}`);
    expect(m.status).toBe('trial');
    expect(m.joinDate).toBe(todayStr());
    expect(m.membership).toMatchObject({ packageId: pkg, monthlyFee: 2500, admissionFee: 1000, expiryDate: null });
    expect(await db('audit_log').where({ entity: 'member', action: 'create' })).toHaveLength(1);
  });

  it('rejects a missing package, an inactive package and a gender mismatch', async () => {
    const t = await tokenFor(app, 'staff');
    const missing = await request(app).post('/api/members').set(auth(t)).send(newMember(9999));
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('INVALID_PACKAGE');

    const inactive = await makePackage({ active: false });
    expect((await request(app).post('/api/members').set(auth(t)).send(newMember(inactive))).body.error.code).toBe('INVALID_PACKAGE');

    const ladies = await makePackage({ gender: 'female' });
    const mismatch = await request(app).post('/api/members').set(auth(t)).send(newMember(ladies));
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe('PACKAGE_GENDER');
  });

  it('rejects bad input', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage();
    const res = await request(app).post('/api/members').set(auth(t)).send(newMember(pkg, { phone: '1' }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('gets one member and 404s on a missing one', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember();
    const res = await request(app).get(`/api/members/${id}`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.member.name).toBe('Test Member');
    expect((await request(app).get('/api/members/9999').set(auth(t))).status).toBe(404);
  });

  it('edits profile fields and the trainer, and audits it', async () => {
    const t = await tokenFor(app, 'staff');
    const trainer = await makeTrainer();
    const id = await makeMember();
    const res = await request(app)
      .patch(`/api/members/${id}`)
      .set(auth(t))
      .send({ phone: '03111111111', address: '', trainerId: trainer });
    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ phone: '03111111111', address: null });
    expect(res.body.member.membership.trainerId).toBe(trainer);
    expect(await db('audit_log').where({ entity: 'member', action: 'update' })).toHaveLength(1);
  });
});

describe('members API: list, search, filter, stats', () => {
  it('lists and searches by name, phone and code', async () => {
    const t = await tokenFor(app, 'staff');
    const a = await makeMember({ member: { name: 'Ahmed Raza', phone: '0300111' } });
    await makeMember({ member: { name: 'Sana Malik', gender: 'female', phone: '0321999' } });

    const all = await request(app).get('/api/members').set(auth(t));
    expect(all.body.members).toHaveLength(2);

    const byName = await request(app).get('/api/members?q=ahmed').set(auth(t));
    expect(byName.body.members.map((m) => m.name)).toEqual(['Ahmed Raza']);

    const byPhone = await request(app).get('/api/members?q=0321').set(auth(t));
    expect(byPhone.body.members.map((m) => m.name)).toEqual(['Sana Malik']);

    const byCode = await request(app).get(`/api/members?q=RF-${String(a).padStart(4, '0')}`).set(auth(t));
    expect(byCode.body.members).toHaveLength(1);
  });

  it('filters by status, gender, package and trainer', async () => {
    const t = await tokenFor(app, 'staff');
    const p1 = await makePackage({ name: 'P1' });
    const p2 = await makePackage({ name: 'P2' });
    const tr = await makeTrainer();
    await makeMember({ packageId: p1, trainerId: tr, member: { status: 'active' } });
    await makeMember({ packageId: p2, member: { gender: 'female', status: 'expired' } });
    await makeMember({ packageId: p2, member: { blocked: true } });

    const get = async (qs) => (await request(app).get(`/api/members?${qs}`).set(auth(t))).body.members;
    expect(await get('status=active')).toHaveLength(1);
    expect(await get('status=expired')).toHaveLength(1);
    expect(await get('status=blocked')).toHaveLength(1);
    expect(await get('gender=female')).toHaveLength(1);
    expect(await get(`packageId=${p2}`)).toHaveLength(2);
    expect(await get(`trainerId=${tr}`)).toHaveLength(1);
  });

  it('reports blocked members as status blocked', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'active', blocked: true } });
    const res = await request(app).get(`/api/members/${id}`).set(auth(t));
    expect(res.body.member.status).toBe('blocked');
    expect(res.body.member.blocked).toBe(true);
  });

  it('returns stats', async () => {
    const t = await tokenFor(app, 'staff');
    await makeMember({ member: { status: 'active', join_date: todayStr() } });
    await makeMember({ member: { status: 'expired', join_date: '2020-01-01' } });
    await makeMember({ member: { status: 'frozen', join_date: '2020-01-01' } });
    await makeMember({ member: { status: 'active', blocked: true, join_date: '2020-01-01' } });
    const res = await request(app).get('/api/members/stats').set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.stats).toEqual({
      total: 4, trial: 0, active: 2, grace: 0, expired: 1, frozen: 1, inactive: 0, blocked: 1, newThisMonth: 1,
    });
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npm test -w api -- members`
Expected: FAIL.

- [ ] **Step 4: Create** `api/src/modules/members/members.service.js`

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { todayStr, diffDays } from './lifecycle.js';

const STATUSES = ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive'];

export function memberQuery(trx = db) {
  return trx('members as m')
    .leftJoin('memberships as ms', function join() {
      this.on('ms.member_id', 'm.id').andOnVal('ms.is_current', 1);
    })
    .leftJoin('packages as p', 'p.id', 'ms.package_id')
    .leftJoin('trainers as t', 't.id', 'ms.trainer_id')
    .select(
      'm.*',
      'ms.id as membership_id',
      'ms.package_id',
      'ms.trainer_id',
      'ms.start_date',
      'ms.expiry_date',
      'ms.admission_fee',
      'ms.monthly_fee',
      'ms.trainer_fee',
      'ms.trainer_commission_pct',
      'p.name as package_name',
      'p.period as package_period',
      't.name as trainer_name',
    );
}

export function toMember(r, today = todayStr()) {
  return {
    id: r.id,
    memberCode: r.member_code,
    name: r.name,
    relativeName: r.relative_name,
    gender: r.gender,
    phone: r.phone,
    nic: r.nic,
    address: r.address,
    heightCm: r.height_cm,
    weightKg: r.weight_kg,
    photoPath: r.photo_path,
    status: r.blocked ? 'blocked' : r.status,
    lifecycleStatus: r.status,
    blocked: !!r.blocked,
    joinDate: r.join_date,
    deviceUserId: r.device_user_id,
    membership: r.membership_id
      ? {
          id: r.membership_id,
          packageId: r.package_id,
          packageName: r.package_name,
          packagePeriod: r.package_period,
          trainerId: r.trainer_id,
          trainerName: r.trainer_name,
          admissionFee: r.admission_fee,
          monthlyFee: r.monthly_fee,
          trainerFee: r.trainer_fee,
          trainerCommissionPct: r.trainer_commission_pct,
          startDate: r.start_date,
          expiryDate: r.expiry_date,
          daysLeft: r.expiry_date ? diffDays(r.expiry_date, today) : null,
        }
      : null,
  };
}

export async function getMember(id, trx = db) {
  const row = await memberQuery(trx).where('m.id', id).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  return toMember(row);
}

async function assertUsablePackage(trx, packageId, gender) {
  const pkg = await trx('packages').where({ id: packageId }).first();
  if (!pkg || !pkg.active) {
    throw new AppError(400, 'INVALID_PACKAGE', 'Choose an active package');
  }
  if (pkg.gender !== 'any' && pkg.gender !== gender) {
    throw new AppError(400, 'PACKAGE_GENDER', `This package is for ${pkg.gender} members only`);
  }
  return pkg;
}

async function assertUsableTrainer(trx, trainerId) {
  if (!trainerId) return;
  const trainer = await trx('trainers').where({ id: trainerId }).first();
  if (!trainer || trainer.status !== 'active') {
    throw new AppError(400, 'INVALID_TRAINER', 'Choose an active trainer');
  }
}

export async function createMember(input, actorId) {
  const today = todayStr();
  const id = await db.transaction(async (trx) => {
    const pkg = await assertUsablePackage(trx, input.packageId, input.gender);
    await assertUsableTrainer(trx, input.trainerId);
    const joinDate = input.joinDate ?? today;

    const [memberId] = await trx('members').insert({
      name: input.name,
      relative_name: input.relativeName ?? null,
      gender: input.gender,
      phone: input.phone,
      nic: input.nic ?? null,
      address: input.address ?? null,
      height_cm: input.heightCm ?? null,
      weight_kg: input.weightKg ?? null,
      status: 'trial',
      join_date: joinDate,
    });
    await trx('members')
      .where({ id: memberId })
      .update({ member_code: `RF-${String(memberId).padStart(4, '0')}` });
    await trx('memberships').insert({
      member_id: memberId,
      package_id: pkg.id,
      trainer_id: input.trainerId ?? null,
      admission_fee: input.admissionFee ?? 0,
      monthly_fee: input.monthlyFee ?? pkg.price,
      trainer_fee: input.trainerFee ?? 0,
      trainer_commission_pct: input.trainerCommissionPct ?? 0,
      start_date: joinDate,
    });
    await recordAudit(
      { actorId, entity: 'member', entityId: memberId, action: 'create', after: await getMember(memberId, trx) },
      trx,
    );
    return memberId;
  });
  return getMember(id);
}

export async function updateMember(id, input, actorId) {
  await db.transaction(async (trx) => {
    const before = await getMember(id, trx);
    const cols = {};
    const map = {
      name: 'name', relativeName: 'relative_name', gender: 'gender', phone: 'phone', nic: 'nic',
      address: 'address', heightCm: 'height_cm', weightKg: 'weight_kg',
    };
    for (const [key, col] of Object.entries(map)) {
      if (input[key] !== undefined) cols[col] = input[key];
    }
    if (Object.keys(cols).length) await trx('members').where({ id }).update(cols);

    if (input.trainerId !== undefined) {
      await assertUsableTrainer(trx, input.trainerId);
      await trx('memberships').where({ member_id: id, is_current: 1 }).update({ trainer_id: input.trainerId });
    }
    const after = await getMember(id, trx);
    await recordAudit({ actorId, entity: 'member', entityId: id, action: 'update', before, after }, trx);
  });
  return getMember(id);
}

export async function listMembers(filters = {}) {
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const q = memberQuery();

  if (filters.q) {
    const like = `%${filters.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    q.where((w) => w.where('m.name', 'like', like).orWhere('m.phone', 'like', like).orWhere('m.member_code', 'like', like));
  }
  if (filters.status === 'blocked') q.where('m.blocked', 1);
  else if (STATUSES.includes(filters.status)) q.where('m.status', filters.status);
  if (filters.gender) q.where('m.gender', filters.gender);
  if (filters.packageId) q.where('ms.package_id', Number(filters.packageId));
  if (filters.trainerId) q.where('ms.trainer_id', Number(filters.trainerId));

  const rows = await q.orderBy('m.name').limit(limit).offset(offset);
  const today = todayStr();
  return rows.map((r) => toMember(r, today));
}

export async function memberStats() {
  const byStatus = await db('members').select('status').count({ n: '*' }).groupBy('status');
  const stats = { total: 0, trial: 0, active: 0, grace: 0, expired: 0, frozen: 0, inactive: 0 };
  for (const r of byStatus) {
    stats[r.status] = Number(r.n);
    stats.total += Number(r.n);
  }
  const blocked = await db('members').where({ blocked: 1 }).count({ n: '*' }).first();
  stats.blocked = Number(blocked.n);
  const monthStart = `${todayStr().slice(0, 7)}-01`;
  const fresh = await db('members').where('join_date', '>=', monthStart).count({ n: '*' }).first();
  stats.newThisMonth = Number(fresh.n);
  return stats;
}

export async function addNote(memberId, text, authorId) {
  await getMember(memberId);
  const [id] = await db('notes').insert({ member_id: memberId, author_id: authorId, text });
  return id;
}

export async function listNotes(memberId) {
  await getMember(memberId);
  const rows = await db('notes as n')
    .join('users as u', 'u.id', 'n.author_id')
    .where('n.member_id', memberId)
    .orderBy('n.id', 'desc')
    .select('n.id', 'n.text', 'n.created_at', 'u.display_name as author');
  return rows.map((r) => ({ id: r.id, text: r.text, createdAt: r.created_at, author: r.author }));
}

export async function listMemberAudit(memberId) {
  await getMember(memberId);
  const rows = await db('audit_log as a')
    .leftJoin('users as u', 'u.id', 'a.actor_id')
    .where({ 'a.entity': 'member', 'a.entity_id': String(memberId) })
    .orderBy('a.id', 'desc')
    .select('a.id', 'a.action', 'a.created_at', 'u.display_name as actor');
  return rows.map((r) => ({ id: r.id, action: r.action, createdAt: r.created_at, actor: r.actor }));
}
```

- [ ] **Step 5: Create** `api/src/modules/members/members.routes.js` (lifecycle action routes are added in Task 7)

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { authenticate } from '../auth/auth.middleware.js';
import {
  createMember, updateMember, getMember, listMembers, memberStats,
  addNote, listNotes, listMemberAudit,
} from './members.service.js';

// Empty strings become null so clearing a field in a form works.
const optionalText = (max) =>
  z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const positiveInt = z.number().int().positive();

const profile = z.object({
  name: z.string().trim().min(1).max(100),
  relativeName: optionalText(100),
  gender: z.enum(['male', 'female']),
  phone: z.string().trim().min(5).max(30),
  nic: optionalText(20),
  address: optionalText(255),
  heightCm: z.number().min(50).max(250).nullable().optional(),
  weightKg: z.number().min(10).max(400).nullable().optional(),
});

const createSchema = profile.extend({
  packageId: positiveInt,
  trainerId: positiveInt.nullable().optional(),
  admissionFee: z.number().min(0).default(0),
  monthlyFee: z.number().min(0).optional(),
  trainerFee: z.number().min(0).default(0),
  trainerCommissionPct: z.number().min(0).max(100).default(0),
  joinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const updateSchema = profile.partial().extend({ trainerId: positiveInt.nullable().optional() });
const noteSchema = z.object({ text: z.string().trim().min(1).max(1000) });

const router = Router();
router.use(authenticate);

router.get('/stats', asyncHandler(async (req, res) => {
  res.json({ stats: await memberStats() });
}));

router.get('/', asyncHandler(async (req, res) => {
  res.json({ members: await listMembers(req.query) });
}));

router.post('/', asyncHandler(async (req, res) => {
  const member = await createMember(createSchema.parse(req.body), req.user.id);
  res.status(201).json({ member });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ member: await getMember(idParam(req)) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const member = await updateMember(idParam(req), updateSchema.parse(req.body), req.user.id);
  res.json({ member });
}));

router.get('/:id/notes', asyncHandler(async (req, res) => {
  res.json({ notes: await listNotes(idParam(req)) });
}));

router.post('/:id/notes', asyncHandler(async (req, res) => {
  const { text } = noteSchema.parse(req.body);
  await addNote(idParam(req), text, req.user.id);
  res.status(201).json({ notes: await listNotes(idParam(req)) });
}));

router.get('/:id/audit', asyncHandler(async (req, res) => {
  res.json({ audit: await listMemberAudit(idParam(req)) });
}));

export default router;
```

- [ ] **Step 6: Mount** in `api/src/app.js`: import `membersRoutes from './modules/members/members.routes.js'` and add `app.use('/api/members', membersRoutes);` above the mount comment.

- [ ] **Step 7: Run the tests**

Run: `npm test -w api`
Expected: PASS. If the `status=blocked` or stats test fails because `blocked: true` is inserted as `true`, that is fine for MySQL (stored as 1); do not change the test.

- [ ] **Step 8: Commit**

```bash
git add api
git commit -m "feat(api): members create, read, list, search, filter, edit and stats"
```


### Task 7: Lifecycle service and action routes

Freeze, unfreeze, deactivate, reactivate, block, unblock, the status refresher, and `applyPaidPeriod` (called by Plan 3 inside its payment transaction).

**Files:**
- Create: `api/src/modules/members/lifecycle.service.js`
- Modify: `api/src/modules/members/members.routes.js`
- Test: `api/tests/lifecycle.service.test.js`

- [ ] **Step 1: Write the failing test** `api/tests/lifecycle.service.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { addDays, todayStr } from '../src/modules/members/lifecycle.js';
import { refreshStatuses, applyPaidPeriod } from '../src/modules/members/lifecycle.service.js';
import { resetDb, tokenFor, makeMember, makePackage } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const today = todayStr();
const statusOf = async (id) => (await db('members').where({ id }).first()).status;
const expiryOf = async (id) =>
  (await db('memberships').where({ member_id: id, is_current: 1 }).first()).expiry_date;

describe('refreshStatuses', () => {
  it('moves active to grace to expired, leaves frozen and inactive alone', async () => {
    const grace = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-30' } });
    const expired = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-01' } });
    const frozen = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-11-01' } });
    const inactive = await makeMember({ member: { status: 'inactive' }, membership: { expiry_date: '2026-11-01' } });
    const trial = await makeMember({ member: { status: 'trial', join_date: '2026-10-01' } });

    const changed = await refreshStatuses('2026-12-01');

    expect(await statusOf(grace)).toBe('grace');
    expect(await statusOf(expired)).toBe('expired');
    expect(await statusOf(frozen)).toBe('frozen');
    expect(await statusOf(inactive)).toBe('inactive');
    expect(await statusOf(trial)).toBe('expired');
    expect(changed).toBe(3);
  });

  it('ends a freeze whose days are up and returns the member to a computed status', async () => {
    const id = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: '2026-12-20' } });
    const ms = await db('memberships').where({ member_id: id }).first();
    await db('freezes').insert({ membership_id: ms.id, start_date: '2026-11-01', days: 10 });

    await refreshStatuses('2026-12-01');

    expect(await statusOf(id)).toBe('active');
    const freeze = await db('freezes').where({ membership_id: ms.id }).first();
    expect(freeze.ended_on).toBe('2026-11-11');
  });
});

describe('applyPaidPeriod', () => {
  it('activates a trial member: expiry = today + period', async () => {
    const id = await makeMember({ member: { status: 'trial', join_date: today } });
    const result = await db.transaction((trx) => applyPaidPeriod(trx, id, { today: '2026-11-20' }));
    expect(result).toEqual({ expiryDate: '2026-12-20', status: 'active' });
    expect(await statusOf(id)).toBe('active');
    expect(await db('audit_log').where({ entity: 'member', action: 'renew' })).toHaveLength(1);
  });

  it('extends from the old expiry for an active member', async () => {
    const id = await makeMember({ member: { status: 'active' }, membership: { expiry_date: '2026-11-25' } });
    const result = await db.transaction((trx) => applyPaidPeriod(trx, id, { today: '2026-11-20' }));
    expect(result.expiryDate).toBe('2026-12-25');
  });

  it('starts from today for an expired member', async () => {
    const id = await makeMember({ member: { status: 'expired' }, membership: { expiry_date: '2026-09-01' } });
    const result = await db.transaction((trx) => applyPaidPeriod(trx, id, { today: '2026-11-20' }));
    expect(result.expiryDate).toBe('2026-12-20');
  });

  it('refuses frozen and inactive members', async () => {
    const frozen = await makeMember({ member: { status: 'frozen' } });
    const inactive = await makeMember({ member: { status: 'inactive' } });
    await expect(db.transaction((trx) => applyPaidPeriod(trx, frozen))).rejects.toMatchObject({ code: 'FROZEN' });
    await expect(db.transaction((trx) => applyPaidPeriod(trx, inactive))).rejects.toMatchObject({ code: 'INACTIVE' });
  });
});

describe('freeze and unfreeze', () => {
  const activeMember = (days = 20) =>
    makeMember({ member: { status: 'active' }, membership: { expiry_date: addDays(today, days) } });

  it('freezes within the yearly limit: status, expiry and freeze row', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await activeMember();
    const res = await request(app).post(`/api/members/${id}/freeze`).set(auth(t)).send({ days: 10, reason: 'Travel' });
    expect(res.status).toBe(200);
    expect(res.body.member.status).toBe('frozen');
    expect(await expiryOf(id)).toBe(addDays(today, 30));
    const freeze = await db('freezes').first();
    expect(freeze).toMatchObject({ days: 10, reason: 'Travel', approved_by: null, ended_on: null });
    expect(await db('audit_log').where({ entity: 'member', action: 'freeze' })).toHaveLength(1);
  });

  it('needs the owner beyond the yearly limit, and records who approved', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const id = await activeMember();
    const denied = await request(app).post(`/api/members/${id}/freeze`).set(auth(staff)).send({ days: 31 });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('NEEDS_OWNER_APPROVAL');

    const ok = await request(app).post(`/api/members/${id}/freeze`).set(auth(owner)).send({ days: 31 });
    expect(ok.status).toBe(200);
    const freeze = await db('freezes').first();
    expect(freeze.approved_by).not.toBeNull();
  });

  it('counts earlier freezes in the last 365 days against the limit', async () => {
    const staff = await tokenFor(app, 'staff');
    const id = await activeMember();
    const ms = await db('memberships').where({ member_id: id }).first();
    await db('freezes').insert({ membership_id: ms.id, start_date: addDays(today, -100), days: 25, ended_on: addDays(today, -75) });
    const res = await request(app).post(`/api/members/${id}/freeze`).set(auth(staff)).send({ days: 10 });
    expect(res.status).toBe(403);
  });

  it('only freezes active or grace members', async () => {
    const t = await tokenFor(app, 'staff');
    const trial = await makeMember({ member: { status: 'trial' } });
    const res = await request(app).post(`/api/members/${trial}/freeze`).set(auth(t)).send({ days: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_FREEZABLE');
  });

  it('validates the days', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await activeMember();
    expect((await request(app).post(`/api/members/${id}/freeze`).set(auth(t)).send({ days: 0 })).status).toBe(400);
  });

  it('unfreezing early gives back the unused days', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'frozen' }, membership: { expiry_date: addDays(today, 30) } });
    const ms = await db('memberships').where({ member_id: id }).first();
    await db('freezes').insert({ membership_id: ms.id, start_date: addDays(today, -4), days: 10 });

    const res = await request(app).post(`/api/members/${id}/unfreeze`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.member.status).toBe('active');
    expect(await expiryOf(id)).toBe(addDays(today, 24));
    const freeze = await db('freezes').first();
    expect(freeze).toMatchObject({ days: 4, ended_on: today });
  });

  it('refuses to unfreeze a member who is not frozen', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await activeMember();
    const res = await request(app).post(`/api/members/${id}/unfreeze`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_FROZEN');
  });
});

describe('deactivate and reactivate', () => {
  it('deactivates, then reactivates onto a fresh membership with status expired', async () => {
    const t = await tokenFor(app, 'staff');
    const pkg = await makePackage();
    const id = await makeMember({ packageId: pkg, member: { status: 'active' }, membership: { expiry_date: addDays(today, 5) } });

    const off = await request(app).post(`/api/members/${id}/deactivate`).set(auth(t));
    expect(off.status).toBe(200);
    expect(off.body.member.status).toBe('inactive');
    expect((await request(app).post(`/api/members/${id}/deactivate`).set(auth(t))).status).toBe(409);

    const on = await request(app).post(`/api/members/${id}/reactivate`).set(auth(t));
    expect(on.status).toBe(200);
    expect(on.body.member.status).toBe('expired');
    expect(on.body.member.membership.expiryDate).toBeNull();
    expect(on.body.member.membership.packageId).toBe(pkg);
    const all = await db('memberships').where({ member_id: id });
    expect(all).toHaveLength(2);
    expect(all.filter((m) => m.is_current)).toHaveLength(1);
  });

  it('only reactivates inactive members', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'active' } });
    const res = await request(app).post(`/api/members/${id}/reactivate`).set(auth(t));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_INACTIVE');
  });

  it('refuses to deactivate a frozen member', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'frozen' } });
    const res = await request(app).post(`/api/members/${id}/deactivate`).set(auth(t));
    expect(res.status).toBe(409);
  });
});

describe('block and unblock', () => {
  it('is owner only, and keeps the underlying status', async () => {
    const staff = await tokenFor(app, 'staff');
    const owner = await tokenFor(app, 'owner');
    const id = await makeMember({ member: { status: 'active' } });

    expect((await request(app).post(`/api/members/${id}/block`).set(auth(staff))).status).toBe(403);

    const blocked = await request(app).post(`/api/members/${id}/block`).set(auth(owner));
    expect(blocked.status).toBe(200);
    expect(blocked.body.member).toMatchObject({ status: 'blocked', lifecycleStatus: 'active', blocked: true });
    expect((await request(app).post(`/api/members/${id}/block`).set(auth(owner))).status).toBe(409);

    expect((await request(app).post(`/api/members/${id}/unblock`).set(auth(staff))).status).toBe(403);
    const open = await request(app).post(`/api/members/${id}/unblock`).set(auth(owner));
    expect(open.body.member).toMatchObject({ status: 'active', blocked: false });
    expect(await db('audit_log').where({ entity: 'member' }).whereIn('action', ['block', 'unblock'])).toHaveLength(2);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w api -- lifecycle.service`
Expected: FAIL (cannot find module).

- [ ] **Step 3: Create** `api/src/modules/members/lifecycle.service.js`

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { getSettings } from '../settings/settings.service.js';
import { addDays, diffDays, computeStatus, renewedExpiry, todayStr } from './lifecycle.js';
import { getMember } from './members.service.js';

async function lockMember(trx, id) {
  const row = await trx('members').where({ id }).forUpdate().first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  return row;
}

function currentMembership(trx, memberId) {
  return trx('memberships as ms')
    .join('packages as p', 'p.id', 'ms.package_id')
    .where({ 'ms.member_id': memberId, 'ms.is_current': 1 })
    .select('ms.*', 'p.period')
    .first();
}

const statusOptions = (member, expiryDate, settings, today) => ({
  expiryDate,
  joinDate: member.join_date,
  today,
  graceDays: settings.graceDays,
  trialDays: settings.trialDays,
});

/**
 * Recompute every member's stored status from today's date and end freezes whose
 * days are up. Run at server start and hourly. Returns how many members changed.
 */
export async function refreshStatuses(today = todayStr()) {
  const settings = await getSettings();
  return db.transaction(async (trx) => {
    const open = await trx('freezes as f')
      .join('memberships as ms', 'ms.id', 'f.membership_id')
      .whereNull('f.ended_on')
      .select('f.id', 'f.start_date', 'f.days', 'ms.member_id');
    for (const f of open) {
      const end = addDays(f.start_date, f.days);
      if (end <= today) {
        await trx('freezes').where({ id: f.id }).update({ ended_on: end });
        await trx('members').where({ id: f.member_id }).update({ status: 'active' });
        await recordAudit(
          { entity: 'member', entityId: f.member_id, action: 'freeze_ended', after: { endedOn: end } },
          trx,
        );
      }
    }

    const rows = await trx('members as m')
      .leftJoin('memberships as ms', function join() {
        this.on('ms.member_id', 'm.id').andOnVal('ms.is_current', 1);
      })
      .whereNotIn('m.status', ['inactive', 'frozen'])
      .select('m.id', 'm.status', 'm.join_date', 'ms.expiry_date');

    let changed = 0;
    for (const r of rows) {
      const next = computeStatus({
        status: r.status,
        ...statusOptions(r, r.expiry_date, settings, today),
      });
      if (next !== r.status) {
        await trx('members').where({ id: r.id }).update({ status: next });
        changed += 1;
      }
    }
    return changed;
  });
}

/**
 * A fee for one more period was paid. Sets the new expiry and the member's status.
 * Pass the caller's transaction so the payment and the renewal commit together.
 */
export async function applyPaidPeriod(trx, memberId, { today = todayStr(), actorId = null } = {}) {
  const member = await lockMember(trx, memberId);
  if (member.status === 'inactive') throw new AppError(409, 'INACTIVE', 'Reactivate this member first');
  if (member.status === 'frozen') throw new AppError(409, 'FROZEN', 'Unfreeze this member first');
  const ms = await currentMembership(trx, memberId);
  if (!ms) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership');

  const settings = await getSettings(trx);
  const expiryDate = renewedExpiry({
    currentExpiry: ms.expiry_date,
    period: ms.period,
    today,
    graceDays: settings.graceDays,
    rule: settings.renewRule,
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
  return { expiryDate, status };
}

export async function freezeMember(memberId, { days, reason }, actor, today = todayStr()) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (!['active', 'grace'].includes(member.status)) {
      throw new AppError(409, 'NOT_FREEZABLE', 'Only active members can be frozen');
    }
    const ms = await currentMembership(trx, memberId);
    if (!ms || !ms.expiry_date) {
      throw new AppError(409, 'NO_ACTIVE_PERIOD', 'This member has no paid period to freeze');
    }
    const settings = await getSettings(trx);
    const row = await trx('freezes as f')
      .join('memberships as m2', 'm2.id', 'f.membership_id')
      .where('m2.member_id', memberId)
      .where('f.start_date', '>', addDays(today, -365))
      .sum({ d: 'f.days' })
      .first();
    const used = Number(row.d || 0);
    const overLimit = used + days > settings.freezeDaysPerYear;
    if (overLimit && actor.role !== 'owner') {
      throw new AppError(
        403,
        'NEEDS_OWNER_APPROVAL',
        `Freezes are limited to ${settings.freezeDaysPerYear} days a year. The owner must approve more.`,
      );
    }

    await trx('freezes').insert({
      membership_id: ms.id,
      start_date: today,
      days,
      reason: reason || null,
      approved_by: overLimit ? actor.id : null,
    });
    const expiryDate = addDays(ms.expiry_date, days);
    await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryDate });
    await trx('members').where({ id: memberId }).update({ status: 'frozen' });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'freeze',
        before: { status: member.status, expiryDate: ms.expiry_date },
        after: { status: 'frozen', expiryDate, days, reason: reason || null, approvedByOwner: overLimit },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export async function unfreezeMember(memberId, actor, today = todayStr()) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (member.status !== 'frozen') throw new AppError(409, 'NOT_FROZEN', 'This member is not frozen');
    const freeze = await trx('freezes as f')
      .join('memberships as ms', 'ms.id', 'f.membership_id')
      .where('ms.member_id', memberId)
      .whereNull('f.ended_on')
      .orderBy('f.id', 'desc')
      .select('f.*')
      .first();
    const ms = await currentMembership(trx, memberId);

    const elapsed = freeze
      ? Math.min(Math.max(diffDays(today, freeze.start_date), 0), freeze.days)
      : 0;
    const unused = freeze ? freeze.days - elapsed : 0;
    const expiryDate = ms?.expiry_date ? addDays(ms.expiry_date, -unused) : null;

    if (freeze) await trx('freezes').where({ id: freeze.id }).update({ ended_on: today, days: elapsed });
    if (ms) await trx('memberships').where({ id: ms.id }).update({ expiry_date: expiryDate });

    const settings = await getSettings(trx);
    const status = computeStatus({ status: 'active', ...statusOptions(member, expiryDate, settings, today) });
    await trx('members').where({ id: memberId }).update({ status });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'unfreeze',
        before: { status: 'frozen', expiryDate: ms?.expiry_date ?? null },
        after: { status, expiryDate, unusedDaysReturned: unused },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export async function deactivateMember(memberId, actor) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (member.status === 'inactive') throw new AppError(409, 'ALREADY_INACTIVE', 'Already inactive');
    if (member.status === 'frozen') throw new AppError(409, 'FROZEN', 'Unfreeze this member first');
    await trx('members').where({ id: memberId }).update({ status: 'inactive' });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'deactivate',
        before: { status: member.status },
        after: { status: 'inactive' },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export async function reactivateMember(memberId, actor, today = todayStr()) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (member.status !== 'inactive') throw new AppError(409, 'NOT_INACTIVE', 'This member is not inactive');
    const old = await currentMembership(trx, memberId);
    if (!old) throw new AppError(409, 'NO_MEMBERSHIP', 'This member has no membership to restart');

    await trx('memberships').where({ id: old.id }).update({ is_current: 0 });
    await trx('memberships').insert({
      member_id: memberId,
      package_id: old.package_id,
      trainer_id: old.trainer_id,
      admission_fee: 0,
      monthly_fee: old.monthly_fee,
      trainer_fee: old.trainer_fee,
      trainer_commission_pct: old.trainer_commission_pct,
      start_date: today,
    });
    await trx('members').where({ id: memberId }).update({ status: 'expired' });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: 'reactivate',
        before: { status: 'inactive' },
        after: { status: 'expired', newMembershipFrom: today },
      },
      trx,
    );
  });
  return getMember(memberId);
}

async function setBlocked(memberId, actor, blocked) {
  await db.transaction(async (trx) => {
    const member = await lockMember(trx, memberId);
    if (!!member.blocked === blocked) {
      throw new AppError(409, blocked ? 'ALREADY_BLOCKED' : 'NOT_BLOCKED', blocked ? 'Already blocked' : 'This member is not blocked');
    }
    await trx('members').where({ id: memberId }).update({ blocked });
    await recordAudit(
      {
        actorId: actor.id,
        entity: 'member',
        entityId: memberId,
        action: blocked ? 'block' : 'unblock',
        before: { blocked: !blocked },
        after: { blocked },
      },
      trx,
    );
  });
  return getMember(memberId);
}

export const blockMember = (memberId, actor) => setBlocked(memberId, actor, true);
export const unblockMember = (memberId, actor) => setBlocked(memberId, actor, false);
```

- [ ] **Step 4: Add the action routes.** In `api/src/modules/members/members.routes.js`, change the auth import to `import { authenticate, requireRole } from '../auth/auth.middleware.js';`, add this import, the schema, and the routes (place the routes just above `export default router;`):

```js
import {
  freezeMember, unfreezeMember, deactivateMember, reactivateMember, blockMember, unblockMember,
} from './lifecycle.service.js';

const freezeSchema = z.object({
  days: z.number().int().min(1).max(365),
  reason: z.string().trim().max(255).optional(),
});
```

```js
router.post('/:id/freeze', asyncHandler(async (req, res) => {
  const member = await freezeMember(idParam(req), freezeSchema.parse(req.body), req.user);
  res.json({ member });
}));

router.post('/:id/unfreeze', asyncHandler(async (req, res) => {
  res.json({ member: await unfreezeMember(idParam(req), req.user) });
}));

router.post('/:id/deactivate', asyncHandler(async (req, res) => {
  res.json({ member: await deactivateMember(idParam(req), req.user) });
}));

router.post('/:id/reactivate', asyncHandler(async (req, res) => {
  res.json({ member: await reactivateMember(idParam(req), req.user) });
}));

router.post('/:id/block', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ member: await blockMember(idParam(req), req.user) });
}));

router.post('/:id/unblock', requireRole('owner'), asyncHandler(async (req, res) => {
  res.json({ member: await unblockMember(idParam(req), req.user) });
}));
```

- [ ] **Step 5: Run the tests**

Run: `npm test -w api`
Expected: PASS. (`req.user` already has `id` and `role` from `authenticate`.)

- [ ] **Step 6: Commit**

```bash
git add api
git commit -m "feat(api): membership lifecycle actions, status refresher, applyPaidPeriod"
```

---

### Task 8: Notes and audit endpoints tests, status refresher on the server

**Files:**
- Modify: `api/src/server.js`
- Test: `api/tests/member-notes.test.js`

- [ ] **Step 1: Write the failing test** `api/tests/member-notes.test.js`

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor, makeMember } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('member notes and audit trail', () => {
  it('adds notes newest first with the author name', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember();
    await request(app).post(`/api/members/${id}/notes`).set(auth(t)).send({ text: 'First' });
    const res = await request(app).post(`/api/members/${id}/notes`).set(auth(t)).send({ text: 'Second' });
    expect(res.status).toBe(201);
    expect(res.body.notes.map((n) => n.text)).toEqual(['Second', 'First']);
    expect(res.body.notes[0].author).toBe('staff');

    const list = await request(app).get(`/api/members/${id}/notes`).set(auth(t));
    expect(list.body.notes).toHaveLength(2);
  });

  it('rejects an empty note and a note on a missing member', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember();
    expect((await request(app).post(`/api/members/${id}/notes`).set(auth(t)).send({ text: ' ' })).status).toBe(400);
    expect((await request(app).post('/api/members/9999/notes').set(auth(t)).send({ text: 'x' })).status).toBe(404);
  });

  it('shows the audit trail for a member, newest first', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'active' } });
    await request(app).post(`/api/members/${id}/deactivate`).set(auth(t));
    await request(app).post(`/api/members/${id}/reactivate`).set(auth(t));
    const res = await request(app).get(`/api/members/${id}/audit`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.audit.map((a) => a.action)).toEqual(['reactivate', 'deactivate']);
    expect(res.body.audit[0].actor).toBe('staff');
  });
});
```

- [ ] **Step 2: Run it**

Run: `npm test -w api -- member-notes`
Expected: PASS already, because Task 6 built those endpoints. This task closes the test gap. If anything fails, fix the service or route, not the test.

- [ ] **Step 3: Start the refresher with the server.** Replace `api/src/server.js`:

```js
import { createApp } from './app.js';
import { config } from './config.js';
import { refreshStatuses } from './modules/members/lifecycle.service.js';

const HOUR_MS = 60 * 60 * 1000;

async function refresh() {
  try {
    const changed = await refreshStatuses();
    if (changed) console.log(`Status refresh updated ${changed} member(s)`);
  } catch (err) {
    console.error('Status refresh failed', err);
  }
}

createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
  refresh();
  setInterval(refresh, HOUR_MS);
});
```

- [ ] **Step 4: Smoke-check the server starts.** With the dev DB migrated (`npx knex migrate:latest --knexfile knexfile.js` from `api/`) run `npm run dev -w api`. Expected log: `API listening on http://localhost:4000` and no `Status refresh failed`. Stop it.

- [ ] **Step 5: Run the full API suite**

Run: `npm test -w api`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api
git commit -m "feat(api): member notes/audit tests and hourly status refresher"
```


## Web tasks

All web tests mock the API client with `vi.hoisted` + `vi.mock('../api/client.js', ...)`, same style as `ProtectedRoute.test.jsx`. Pages get the current user from `useAuth()` (mock `../auth/AuthContext.jsx` where role matters).

### Task 9: Shared UI pieces and theme additions

**Files:**
- Create: `web/src/components/StatusBadge.jsx`, `web/src/components/PageHeader.jsx`, `web/src/lib/format.js`
- Modify: `web/src/theme.css` (append)
- Test: `web/src/components/StatusBadge.test.jsx`

- [ ] **Step 1: Write the failing test** `web/src/components/StatusBadge.test.jsx`

```jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import StatusBadge from './StatusBadge.jsx';
import { money, shortDate } from '../lib/format.js';

describe('StatusBadge', () => {
  it('renders the status with a matching class', () => {
    render(<StatusBadge status="grace" />);
    const el = screen.getByText('Grace');
    expect(el.className).toContain('badge-grace');
  });
  it('labels blocked members', () => {
    render(<StatusBadge status="blocked" />);
    expect(screen.getByText('Blocked').className).toContain('badge-blocked');
  });
});

describe('format', () => {
  it('formats money and dates', () => {
    expect(money(1500)).toBe('Rs 1,500');
    expect(shortDate('2026-12-05')).toBe('5 Dec 2026');
    expect(shortDate(null)).toBe('—');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- StatusBadge`
Expected: FAIL (modules not found).

- [ ] **Step 3: Create the helpers**

`web/src/lib/format.js`:

```js
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-US')}`;

// 'YYYY-MM-DD' -> '5 Dec 2026'. Parsed by hand so the timezone can never shift the day.
export function shortDate(s) {
  if (!s) return '—';
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export const PERIOD_LABELS = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};
```

`web/src/components/StatusBadge.jsx`:

```jsx
const LABELS = {
  trial: 'Trial', active: 'Active', grace: 'Grace', expired: 'Expired',
  frozen: 'Frozen', inactive: 'Inactive', blocked: 'Blocked',
};

export default function StatusBadge({ status }) {
  return <span className={`badge badge-${status}`}>{LABELS[status] ?? status}</span>;
}
```

`web/src/components/PageHeader.jsx`:

```jsx
export default function PageHeader({ title, sub, children }) {
  return (
    <div className="page-head page-head-row">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}
```

- [ ] **Step 4: Append to** `web/src/theme.css`

```css
/* Plan 2: badges, tables, forms, tabs */
.badge-trial { background: #8b5cf6; color: #fff; }
.badge-blocked { background: #111; color: var(--danger); border: 1px solid var(--danger); }
.page-head-row { display: flex; justify-content: space-between; align-items: flex-end; gap: 1rem; flex-wrap: wrap; }
.page-actions { display: flex; gap: 0.6rem; flex-wrap: wrap; }
.btn-sm { padding: 0.4rem 0.9rem; font-size: 0.9rem; }
.btn-danger { background: transparent; color: var(--danger); border: 1px solid var(--danger); }
.btn-danger:hover:not(:disabled) { background: rgba(255, 90, 60, 0.12); }
a.btn { display: inline-block; text-decoration: none; text-align: center; }

.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 3px; background: var(--surface); }
.table { width: 100%; border-collapse: collapse; font-size: 0.95rem; }
.table th { text-align: left; padding: 0.7rem 1rem; color: var(--muted); font-weight: 500; font-size: 0.85rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
.table td { padding: 0.75rem 1rem; border-bottom: 1px solid var(--border); }
.table tr:last-child td { border-bottom: 0; }
.table tbody tr:hover { background: var(--surface-2); }
.table a { color: var(--text); font-weight: 600; text-decoration: none; }
.table a:hover { color: var(--accent); }
.table .num { text-align: right; font-variant-numeric: tabular-nums; }
.empty { padding: 2rem 1rem; text-align: center; color: var(--muted); }

.toolbar { display: flex; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 1rem; }
.toolbar .input { width: auto; min-width: 9rem; }
.toolbar .input.grow { flex: 1; min-width: 14rem; }

.stat-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 0.75rem; margin-bottom: 1.25rem; }
.stat-strip .stat { padding: 0.8rem 1rem; }
.stat-strip .stat-value { font-size: 2rem; margin-top: 0.2rem; }

.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 1.25rem; }
.form-grid .span-2 { grid-column: 1 / -1; }
.form-section { margin: 1.5rem 0 0.75rem; font: 800 1.4rem/1 var(--display); letter-spacing: 0.02em; }
.form-actions { display: flex; gap: 0.75rem; margin-top: 0.5rem; }
.check { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 1.1rem; color: var(--text); }
.check input { width: 1.1rem; height: 1.1rem; accent-color: var(--accent); }
select.input { appearance: auto; }

.tabs { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border); margin: 1.5rem 0 1.25rem; overflow-x: auto; }
.tab { background: none; border: 0; border-bottom: 3px solid transparent; color: var(--muted); padding: 0.6rem 1rem; font: 600 0.95rem var(--body); cursor: pointer; white-space: nowrap; }
.tab:hover { color: var(--text); }
.tab.active { color: var(--text); border-bottom-color: var(--accent); }

.profile-head { display: flex; justify-content: space-between; gap: 1.5rem; flex-wrap: wrap; }
.profile-name { margin: 0; font: 800 clamp(2rem, 4vw, 3rem)/1 var(--display); }
.profile-meta { margin: 0.4rem 0 0; color: var(--muted); display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
.kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem 1.5rem; margin: 0; }
.kv dt { color: var(--muted); font-size: 0.85rem; }
.kv dd { margin: 0.1rem 0 0; font-weight: 600; }
.note { padding: 0.75rem 0; border-bottom: 1px solid var(--border); }
.note small { color: var(--muted); display: block; }
.dialog-back { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); display: grid; place-items: center; padding: 1rem; z-index: 10; }
.dialog { background: var(--surface); border: 1px solid var(--border); border-radius: 3px; padding: 1.5rem; width: 100%; max-width: 420px; }
.dialog h2 { margin: 0 0 1rem; font: 800 1.6rem/1 var(--display); }

@media (max-width: 720px) {
  .form-grid { grid-template-columns: 1fr; }
}
```

- [ ] **Step 5: Run the tests and the build**

Run: `npm test -w web` then `npm run build -w web`
Expected: PASS; build succeeds.

- [ ] **Step 6: Commit**

```bash
git add web
git commit -m "feat(web): shared status badge, page header, formatting and table/form styles"
```

---

### Task 10: Packages page (owner manages, staff read)

**Files:**
- Create: `web/src/pages/Packages.jsx`
- Test: `web/src/pages/Packages.test.jsx`

- [ ] **Step 1: Write the failing test** `web/src/pages/Packages.test.jsx`

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Packages from './Packages.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const PKGS = [
  { id: 1, name: 'Gold', gender: 'any', period: 'monthly', price: 3000, active: true, memberCount: 4 },
];

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockResolvedValue({ packages: PKGS });
});

describe('Packages page', () => {
  it('lists packages with member counts', async () => {
    render(<Packages />);
    expect(await screen.findByText('Gold')).toBeTruthy();
    expect(screen.getByText('Rs 3,000')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('lets the owner add a package', async () => {
    const user = userEvent.setup();
    render(<Packages />);
    await screen.findByText('Gold');
    await user.click(screen.getByRole('button', { name: 'Add package' }));
    await user.type(screen.getByLabelText('Name'), 'Silver');
    await user.type(screen.getByLabelText('Price'), '2000');
    h.api.mockResolvedValueOnce({ package: { id: 2 } }).mockResolvedValue({ packages: PKGS });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/packages', {
        method: 'POST',
        body: { name: 'Silver', gender: 'any', period: 'monthly', price: 2000, active: true },
      }),
    );
  });

  it('hides management controls from staff', async () => {
    h.auth.user = { role: 'staff' };
    render(<Packages />);
    await screen.findByText('Gold');
    expect(screen.queryByRole('button', { name: 'Add package' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});
```

(Needs `@testing-library/user-event`; install in Step 2 if missing: `npm i -D @testing-library/user-event -w web`.)

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- Packages`
Expected: FAIL (page missing, or user-event missing — install it and rerun).

- [ ] **Step 3: Create** `web/src/pages/Packages.jsx`

```jsx
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { money, PERIOD_LABELS } from '../lib/format.js';

const EMPTY = { name: '', gender: 'any', period: 'monthly', price: '', active: true };

export default function Packages() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null); // null = closed, else { id?, ...fields }
  const [error, setError] = useState('');

  const load = () => api('/packages').then((d) => setRows(d.packages));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      name: form.name, gender: form.gender, period: form.period,
      price: Number(form.price), active: form.active,
    };
    try {
      await api(form.id ? `/packages/${form.id}` : '/packages', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(p) {
    if (!window.confirm(`Delete package "${p.name}"?`)) return;
    setError('');
    try {
      await api(`/packages/${p.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.status === 409 ? 'This package has members or history. Mark it inactive instead.' : err.message);
    }
  }

  return (
    <>
      <PageHeader title="Packages" sub="Plans members can join">
        {isOwner && <button className="btn" onClick={() => setForm({ ...EMPTY })}>Add package</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}

      {form && (
        <form className="card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 640 }}>
          <div className="form-grid">
            <label className="field span-2"><span>Name</span>
              <input className="input" value={form.name} onChange={set('name')} required />
            </label>
            <label className="field"><span>For</span>
              <select className="input" value={form.gender} onChange={set('gender')}>
                <option value="any">Everyone</option><option value="male">Men</option><option value="female">Women</option>
              </select>
            </label>
            <label className="field"><span>Period</span>
              <select className="input" value={form.period} onChange={set('period')}>
                {Object.entries(PERIOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span>Price</span>
              <input className="input" type="number" min="1" value={form.price} onChange={set('price')} required />
            </label>
            <label className="check"><input type="checkbox" checked={form.active} onChange={set('active')} /> Active</label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>For</th><th>Period</th><th className="num">Price</th><th className="num">Members</th><th>Status</th>{isOwner && <th />}</tr>
          </thead>
          <tbody>
            {rows?.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.gender === 'any' ? 'Everyone' : p.gender === 'male' ? 'Men' : 'Women'}</td>
                <td>{PERIOD_LABELS[p.period]}</td>
                <td className="num">{money(p.price)}</td>
                <td className="num">{p.memberCount}</td>
                <td>{p.active ? 'Active' : 'Inactive'}</td>
                {isOwner && (
                  <td className="num">
                    <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...p })}>Edit</button>{' '}
                    <button className="btn btn-danger btn-sm" onClick={() => remove(p)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No packages yet.</p>}
      </div>
    </>
  );
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -w web -- Packages`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): packages page"
```

---

### Task 11: Trainers page

**Files:**
- Create: `web/src/pages/Trainers.jsx`
- Test: `web/src/pages/Trainers.test.jsx`

- [ ] **Step 1: Write the failing test** `web/src/pages/Trainers.test.jsx`

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Trainers from './Trainers.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const TRAINERS = [
  { id: 1, name: 'Bilal', phone: '0300', isPersonalTrainer: true, isGymTrainer: false, status: 'active', memberCount: 3 },
];

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockResolvedValue({ trainers: TRAINERS });
});

describe('Trainers page', () => {
  it('lists trainers with their type and member count', async () => {
    render(<Trainers />);
    expect(await screen.findByText('Bilal')).toBeTruthy();
    expect(screen.getByText('Personal')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('lets the owner add a trainer', async () => {
    const user = userEvent.setup();
    render(<Trainers />);
    await screen.findByText('Bilal');
    await user.click(screen.getByRole('button', { name: 'Add trainer' }));
    await user.type(screen.getByLabelText('Name'), 'Sana');
    h.api.mockResolvedValueOnce({ trainer: { id: 2 } }).mockResolvedValue({ trainers: TRAINERS });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/trainers', {
        method: 'POST',
        body: { name: 'Sana', phone: null, isPersonalTrainer: false, isGymTrainer: true, status: 'active' },
      }),
    );
  });

  it('hides management controls from staff', async () => {
    h.auth.user = { role: 'staff' };
    render(<Trainers />);
    await screen.findByText('Bilal');
    expect(screen.queryByRole('button', { name: 'Add trainer' })).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- Trainers`
Expected: FAIL.

- [ ] **Step 3: Create** `web/src/pages/Trainers.jsx`

```jsx
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';

const EMPTY = { name: '', phone: '', isPersonalTrainer: false, isGymTrainer: true, status: 'active' };

const typeLabel = (t) =>
  [t.isPersonalTrainer && 'Personal', t.isGymTrainer && 'Gym'].filter(Boolean).join(' + ') || '—';

export default function Trainers() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');

  const load = () => api('/trainers').then((d) => setRows(d.trainers));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      name: form.name,
      phone: form.phone ? form.phone : null,
      isPersonalTrainer: form.isPersonalTrainer,
      isGymTrainer: form.isGymTrainer,
      status: form.status,
    };
    try {
      await api(form.id ? `/trainers/${form.id}` : '/trainers', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(t) {
    if (!window.confirm(`Delete trainer "${t.name}"?`)) return;
    setError('');
    try {
      await api(`/trainers/${t.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.status === 409 ? 'This trainer has members or history. Mark them inactive instead.' : err.message);
    }
  }

  return (
    <>
      <PageHeader title="Trainers" sub="Gym and personal trainers">
        {isOwner && <button className="btn" onClick={() => setForm({ ...EMPTY })}>Add trainer</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}

      {form && (
        <form className="card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 640 }}>
          <div className="form-grid">
            <label className="field"><span>Name</span>
              <input className="input" value={form.name} onChange={set('name')} required />
            </label>
            <label className="field"><span>Phone</span>
              <input className="input" value={form.phone ?? ''} onChange={set('phone')} />
            </label>
            <label className="check"><input type="checkbox" checked={form.isGymTrainer} onChange={set('isGymTrainer')} /> Gym trainer</label>
            <label className="check"><input type="checkbox" checked={form.isPersonalTrainer} onChange={set('isPersonalTrainer')} /> Personal trainer</label>
            <label className="field"><span>Status</span>
              <select className="input" value={form.status} onChange={set('status')}>
                <option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Phone</th><th>Type</th><th className="num">Members</th><th>Status</th>{isOwner && <th />}</tr>
          </thead>
          <tbody>
            {rows?.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td>{t.phone || '—'}</td>
                <td>{typeLabel(t)}</td>
                <td className="num">{t.memberCount}</td>
                <td>{t.status === 'active' ? 'Active' : 'Inactive'}</td>
                {isOwner && (
                  <td className="num">
                    <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...t })}>Edit</button>{' '}
                    <button className="btn btn-danger btn-sm" onClick={() => remove(t)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No trainers yet.</p>}
      </div>
    </>
  );
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -w web -- Trainers`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): trainers page"
```

---

### Task 12: Members list

**Files:**
- Create: `web/src/pages/Members.jsx`
- Test: `web/src/pages/Members.test.jsx`

- [ ] **Step 1: Write the failing test** `web/src/pages/Members.test.jsx`

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Members from './Members.jsx';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api }));

const MEMBER = {
  id: 7, memberCode: 'RF-0007', name: 'Ali Raza', phone: '0301', gender: 'male', status: 'grace',
  membership: { packageName: 'Gold', trainerName: 'Bilal', expiryDate: '2026-11-30', daysLeft: 11 },
};
const STATS = { total: 10, trial: 1, active: 6, grace: 1, expired: 1, frozen: 0, inactive: 1, blocked: 0, newThisMonth: 2 };

function respond(path) {
  if (path.startsWith('/members/stats')) return Promise.resolve({ stats: STATS });
  if (path.startsWith('/members')) return Promise.resolve({ members: [MEMBER] });
  if (path === '/packages') return Promise.resolve({ packages: [{ id: 1, name: 'Gold' }] });
  if (path === '/trainers') return Promise.resolve({ trainers: [{ id: 1, name: 'Bilal' }] });
  return Promise.reject(new Error(path));
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(respond);
});

const renderPage = () => render(<MemoryRouter><Members /></MemoryRouter>);

describe('Members page', () => {
  it('shows the stats strip and the member row', async () => {
    renderPage();
    expect(await screen.findByText('Ali Raza')).toBeTruthy();
    expect(screen.getByText('RF-0007')).toBeTruthy();
    expect(screen.getByText('Grace')).toBeTruthy();
    expect(screen.getByText('11 days')).toBeTruthy();
    expect(await screen.findByText('Total')).toBeTruthy();
  });

  it('searches by name, phone or code', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.type(screen.getByPlaceholderText('Search name, phone or code'), 'ali');
    await waitFor(() =>
      expect(h.api.mock.calls.some(([p]) => p.startsWith('/members?') && p.includes('q=ali'))).toBe(true),
    );
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.selectOptions(screen.getByLabelText('Status'), 'expired');
    await waitFor(() =>
      expect(h.api.mock.calls.some(([p]) => p.startsWith('/members?') && p.includes('status=expired'))).toBe(true),
    );
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- Members`
Expected: FAIL.

- [ ] **Step 3: Create** `web/src/pages/Members.jsx`

```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { shortDate } from '../lib/format.js';

const STATUS_OPTIONS = ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive', 'blocked'];
const STAT_LABELS = [
  ['total', 'Total'], ['active', 'Active'], ['grace', 'Grace'], ['expired', 'Expired'],
  ['frozen', 'Frozen'], ['newThisMonth', 'New this month'],
];

function daysLabel(m) {
  const d = m.membership?.daysLeft;
  if (d === null || d === undefined) return '—';
  if (d < 0) return `${-d} days over`;
  return `${d} days`;
}

export default function Members() {
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({ status: '', gender: '', packageId: '', trainerId: '' });
  const [rows, setRows] = useState(null);
  const [stats, setStats] = useState(null);
  const [packages, setPackages] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/members/stats').then((d) => setStats(d.stats)).catch(() => {});
    api('/packages').then((d) => setPackages(d.packages)).catch(() => {});
    api('/trainers').then((d) => setTrainers(d.trainers)).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
    const timer = setTimeout(() => {
      api(`/members?${params}`)
        .then((d) => { setRows(d.members); setError(''); })
        .catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [q, filters]);

  const setFilter = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  return (
    <>
      <PageHeader title="Members" sub="Everyone who trains here">
        <Link className="btn" to="/members/new">Add member</Link>
      </PageHeader>

      {stats && (
        <div className="stat-strip">
          {STAT_LABELS.map(([k, label]) => (
            <div className="stat" key={k}>
              <div className="stat-label">{label}</div>
              <div className="stat-value">{stats[k]}</div>
            </div>
          ))}
        </div>
      )}

      <div className="toolbar">
        <input className="input grow" placeholder="Search name, phone or code" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" aria-label="Status" value={filters.status} onChange={setFilter('status')}>
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
        <select className="input" aria-label="Gender" value={filters.gender} onChange={setFilter('gender')}>
          <option value="">Any gender</option><option value="male">Male</option><option value="female">Female</option>
        </select>
        <select className="input" aria-label="Package" value={filters.packageId} onChange={setFilter('packageId')}>
          <option value="">All packages</option>
          {packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input" aria-label="Trainer" value={filters.trainerId} onChange={setFilter('trainerId')}>
          <option value="">All trainers</option>
          {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Code</th><th>Name</th><th>Phone</th><th>Package</th><th>Trainer</th><th>Expires</th><th>Left</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows?.map((m) => (
              <tr key={m.id}>
                <td>{m.memberCode}</td>
                <td><Link to={`/members/${m.id}`}>{m.name}</Link></td>
                <td>{m.phone}</td>
                <td>{m.membership?.packageName ?? '—'}</td>
                <td>{m.membership?.trainerName ?? '—'}</td>
                <td>{shortDate(m.membership?.expiryDate)}</td>
                <td>{daysLabel(m)}</td>
                <td><StatusBadge status={m.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No members match.</p>}
      </div>
    </>
  );
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -w web -- Members`
Expected: PASS. (Two "Gold"-style duplicates are not an issue here because only the row renders the package name; the package filter options are inside `<select>` and do not match `getByText('Ali Raza')`.)

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): members list with stats, search and filters"
```

---

### Task 13: Member form (add and edit)

**Files:**
- Create: `web/src/pages/MemberForm.jsx`
- Test: `web/src/pages/MemberForm.test.jsx`

Route usage: `/members/new` (add) and `/members/:id/edit` (edit). On edit, package, fees and join date are not editable here (changing fees belongs to Plan 3); name, contact, body details and trainer are.

- [ ] **Step 1: Write the failing test** `web/src/pages/MemberForm.test.jsx`

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import MemberForm from './MemberForm.jsx';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api }));

const PACKAGES = [
  { id: 1, name: 'Gold', gender: 'any', period: 'monthly', price: 3000, active: true },
  { id: 2, name: 'Ladies', gender: 'female', period: 'monthly', price: 2500, active: true },
];
const TRAINERS = [{ id: 5, name: 'Bilal', status: 'active' }];

function respond(path, opts) {
  if (path === '/packages') return Promise.resolve({ packages: PACKAGES });
  if (path === '/trainers') return Promise.resolve({ trainers: TRAINERS });
  if (path === '/members' && opts?.method === 'POST') return Promise.resolve({ member: { id: 42 } });
  return Promise.reject(new Error(path));
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(respond);
});

function renderAdd() {
  return render(
    <MemoryRouter initialEntries={['/members/new']}>
      <Routes>
        <Route path="/members/new" element={<MemberForm />} />
        <Route path="/members/:id" element={<p>profile page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MemberForm (add)', () => {
  it('only offers packages that fit the chosen gender, and defaults the fee', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.queryByRole('option', { name: /Ladies/ })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Gender'), 'female');
    expect(screen.getByRole('option', { name: /Ladies/ })).toBeTruthy();
  });

  it('submits a new member and goes to the profile', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).toMatchObject({
      name: 'Ali Raza', phone: '03011234567', gender: 'male', packageId: 1, monthlyFee: 3000,
    });
  });

  it('shows the server error', async () => {
    h.api.mockImplementation((path, opts) =>
      path === '/members' && opts?.method === 'POST'
        ? Promise.reject(new Error('Choose an active package'))
        : respond(path, opts),
    );
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    await user.type(screen.getByLabelText('Name'), 'Ali');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    expect(await screen.findByText('Choose an active package')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- MemberForm`
Expected: FAIL.

- [ ] **Step 3: Create** `web/src/pages/MemberForm.jsx`

```jsx
import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import { PERIOD_LABELS, money } from '../lib/format.js';

const BLANK = {
  name: '', relativeName: '', gender: 'male', phone: '', nic: '', address: '',
  heightCm: '', weightKg: '', packageId: '', trainerId: '',
  admissionFee: '0', monthlyFee: '', trainerFee: '0', trainerCommissionPct: '0',
};

const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

export default function MemberForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [form, setForm] = useState(BLANK);
  const [packages, setPackages] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/packages').then((d) => setPackages(d.packages.filter((p) => p.active)));
    api('/trainers').then((d) => setTrainers(d.trainers.filter((t) => t.status === 'active')));
    if (editing) {
      api(`/members/${id}`).then(({ member: m }) =>
        setForm({
          ...BLANK,
          name: m.name, relativeName: m.relativeName ?? '', gender: m.gender, phone: m.phone,
          nic: m.nic ?? '', address: m.address ?? '',
          heightCm: m.heightCm ?? '', weightKg: m.weightKg ?? '',
          trainerId: m.membership?.trainerId ?? '',
        }),
      ).catch((e) => setError(e.message));
    }
  }, [editing, id]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const fitting = packages.filter((p) => p.gender === 'any' || p.gender === form.gender);

  function pickGender(e) {
    const gender = e.target.value;
    const stillFits = packages.find((p) => String(p.id) === String(form.packageId) && (p.gender === 'any' || p.gender === gender));
    setForm({ ...form, gender, ...(stillFits ? {} : { packageId: '', monthlyFee: '' }) });
  }

  function pickPackage(e) {
    const pkg = packages.find((p) => String(p.id) === e.target.value);
    setForm({ ...form, packageId: e.target.value, monthlyFee: pkg ? String(pkg.price) : '' });
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const profile = {
      name: form.name, relativeName: form.relativeName || null, gender: form.gender, phone: form.phone,
      nic: form.nic || null, address: form.address || null,
      heightCm: numOrNull(form.heightCm), weightKg: numOrNull(form.weightKg),
    };
    try {
      if (editing) {
        await api(`/members/${id}`, {
          method: 'PATCH',
          body: { ...profile, trainerId: form.trainerId ? Number(form.trainerId) : null },
        });
        navigate(`/members/${id}`);
      } else {
        const { member } = await api('/members', {
          method: 'POST',
          body: {
            ...profile,
            packageId: Number(form.packageId),
            trainerId: form.trainerId ? Number(form.trainerId) : null,
            admissionFee: Number(form.admissionFee || 0),
            monthlyFee: Number(form.monthlyFee),
            trainerFee: Number(form.trainerFee || 0),
            trainerCommissionPct: Number(form.trainerCommissionPct || 0),
          },
        });
        navigate(`/members/${member.id}`);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={editing ? 'Edit member' : 'Add member'} sub={editing ? form.name : 'New members start on a trial'} />
      <form className="card" onSubmit={submit} style={{ maxWidth: 760 }}>
        {error && <p className="error">{error}</p>}

        <h2 className="form-section" style={{ marginTop: 0 }}>Personal</h2>
        <div className="form-grid">
          <label className="field"><span>Name</span>
            <input className="input" value={form.name} onChange={set('name')} required />
          </label>
          <label className="field"><span>Son / daughter / wife of</span>
            <input className="input" value={form.relativeName} onChange={set('relativeName')} />
          </label>
          <label className="field"><span>Gender</span>
            <select className="input" value={form.gender} onChange={pickGender}>
              <option value="male">Male</option><option value="female">Female</option>
            </select>
          </label>
          <label className="field"><span>Phone</span>
            <input className="input" value={form.phone} onChange={set('phone')} required />
          </label>
          <label className="field"><span>CNIC</span>
            <input className="input" value={form.nic} onChange={set('nic')} />
          </label>
          <label className="field"><span>Address</span>
            <input className="input" value={form.address} onChange={set('address')} />
          </label>
          <label className="field"><span>Height (cm)</span>
            <input className="input" type="number" value={form.heightCm} onChange={set('heightCm')} />
          </label>
          <label className="field"><span>Weight (kg)</span>
            <input className="input" type="number" value={form.weightKg} onChange={set('weightKg')} />
          </label>
        </div>

        <h2 className="form-section">Membership</h2>
        <div className="form-grid">
          {!editing && (
            <label className="field"><span>Package</span>
              <select className="input" value={form.packageId} onChange={pickPackage} required>
                <option value="">Choose…</option>
                {fitting.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} · {PERIOD_LABELS[p.period]} · {money(p.price)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="field"><span>Trainer</span>
            <select className="input" value={form.trainerId} onChange={set('trainerId')}>
              <option value="">No trainer</option>
              {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {!editing && (
            <>
              <label className="field"><span>Admission fee</span>
                <input className="input" type="number" min="0" value={form.admissionFee} onChange={set('admissionFee')} />
              </label>
              <label className="field"><span>Monthly fee</span>
                <input className="input" type="number" min="0" value={form.monthlyFee} onChange={set('monthlyFee')} required />
              </label>
              <label className="field"><span>Trainer fee</span>
                <input className="input" type="number" min="0" value={form.trainerFee} onChange={set('trainerFee')} />
              </label>
              <label className="field"><span>Trainer commission %</span>
                <input className="input" type="number" min="0" max="100" value={form.trainerCommissionPct} onChange={set('trainerCommissionPct')} />
              </label>
            </>
          )}
        </div>

        <div className="form-actions">
          <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save member'}</button>
          <Link className="btn btn-ghost" to={editing ? `/members/${id}` : '/members'}>Cancel</Link>
        </div>
      </form>
    </>
  );
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -w web -- MemberForm`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): member add and edit form"
```

---

### Task 14: Member profile page

**Files:**
- Create: `web/src/pages/MemberDetail.jsx`, `web/src/pages/memberTabs.jsx`
- Test: `web/src/pages/MemberDetail.test.jsx`

The header card shows name, code, status, and the quick actions valid for the member's current status. Tabs: Overview, Fees (placeholder for Plan 3), Membership, Attendance (placeholder for phase 2), Notes, Activity (audit trail).

- [ ] **Step 1: Write the failing test** `web/src/pages/MemberDetail.test.jsx`

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import MemberDetail from './MemberDetail.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const base = {
  id: 7, memberCode: 'RF-0007', name: 'Ali Raza', relativeName: null, gender: 'male', phone: '0301',
  nic: null, address: 'Lahore', heightCm: 175, weightKg: 80, status: 'active', lifecycleStatus: 'active',
  blocked: false, joinDate: '2026-10-01',
  membership: {
    id: 1, packageId: 1, packageName: 'Gold', packagePeriod: 'monthly', trainerId: null, trainerName: null,
    admissionFee: 0, monthlyFee: 3000, trainerFee: 0, trainerCommissionPct: 0,
    startDate: '2026-10-01', expiryDate: '2026-12-01', daysLeft: 12,
  },
};
let member;

function respond(path, opts) {
  if (path === '/members/7' && !opts) return Promise.resolve({ member });
  if (path === '/members/7/notes' && !opts) return Promise.resolve({ notes: [{ id: 1, text: 'Knee injury', author: 'staff', createdAt: '2026-11-01' }] });
  if (path === '/members/7/audit') return Promise.resolve({ audit: [{ id: 1, action: 'update', actor: 'owner', createdAt: '2026-11-02' }] });
  if (opts?.method === 'POST' && path.startsWith('/members/7/')) return Promise.resolve({ member });
  return Promise.reject(new Error(path));
}

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'staff' };
  member = { ...base };
  h.api.mockImplementation(respond);
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/members/7']}>
      <Routes><Route path="/members/:id" element={<MemberDetail />} /></Routes>
    </MemoryRouter>,
  );

describe('MemberDetail', () => {
  it('shows the profile header and overview', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Ali Raza' })).toBeTruthy();
    expect(screen.getByText('RF-0007')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('Lahore')).toBeTruthy();
  });

  it('offers freeze and deactivate for an active member, and not block to staff', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    expect(screen.getByRole('button', { name: 'Freeze' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deactivate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Block' })).toBeNull();
  });

  it('shows block to the owner', async () => {
    h.auth.user = { role: 'owner' };
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    expect(screen.getByRole('button', { name: 'Block' })).toBeTruthy();
  });

  it('freezes with a number of days', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('button', { name: 'Freeze' }));
    await user.clear(screen.getByLabelText('Days'));
    await user.type(screen.getByLabelText('Days'), '10');
    await user.click(screen.getByRole('button', { name: 'Freeze member' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/members/7/freeze', { method: 'POST', body: { days: 10, reason: undefined } }),
    );
  });

  it('offers reactivate for an inactive member', async () => {
    member = { ...base, status: 'inactive', lifecycleStatus: 'inactive' };
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Freeze' })).toBeNull();
  });

  it('adds a note on the Notes tab', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(await screen.findByText('Knee injury')).toBeTruthy();
    await user.type(screen.getByLabelText('New note'), 'Prefers mornings');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/members/7/notes', { method: 'POST', body: { text: 'Prefers mornings' } }),
    );
  });

  it('shows the activity trail', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('tab', { name: 'Activity' }));
    expect(await screen.findByText('update')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- MemberDetail`
Expected: FAIL.

- [ ] **Step 3: Create** `web/src/pages/memberTabs.jsx`

```jsx
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { money, shortDate, PERIOD_LABELS } from '../lib/format.js';

const Row = ({ label, children }) => (
  <div><dt>{label}</dt><dd>{children || '—'}</dd></div>
);

export function Overview({ member: m }) {
  const ms = m.membership;
  return (
    <div className="card">
      <dl className="kv">
        <Row label="Phone">{m.phone}</Row>
        <Row label="Gender">{m.gender === 'male' ? 'Male' : 'Female'}</Row>
        <Row label="Son / daughter / wife of">{m.relativeName}</Row>
        <Row label="CNIC">{m.nic}</Row>
        <Row label="Address">{m.address}</Row>
        <Row label="Height">{m.heightCm ? `${m.heightCm} cm` : null}</Row>
        <Row label="Weight">{m.weightKg ? `${m.weightKg} kg` : null}</Row>
        <Row label="Joined">{shortDate(m.joinDate)}</Row>
        <Row label="Package">{ms?.packageName}</Row>
        <Row label="Trainer">{ms?.trainerName}</Row>
        <Row label="Expires">{ms?.expiryDate ? shortDate(ms.expiryDate) : 'Not paid yet'}</Row>
      </dl>
    </div>
  );
}

export function MembershipTab({ member: m }) {
  const ms = m.membership;
  if (!ms) return <p className="empty">No membership.</p>;
  return (
    <div className="card">
      <dl className="kv">
        <Row label="Package">{ms.packageName}</Row>
        <Row label="Period">{PERIOD_LABELS[ms.packagePeriod]}</Row>
        <Row label="Started">{shortDate(ms.startDate)}</Row>
        <Row label="Expires">{ms.expiryDate ? shortDate(ms.expiryDate) : 'Not paid yet'}</Row>
        <Row label="Admission fee">{money(ms.admissionFee)}</Row>
        <Row label="Monthly fee">{money(ms.monthlyFee)}</Row>
        <Row label="Trainer fee">{money(ms.trainerFee)}</Row>
        <Row label="Trainer commission">{`${ms.trainerCommissionPct}%`}</Row>
      </dl>
    </div>
  );
}

export const Placeholder = ({ text }) => <p className="empty">{text}</p>;

export function NotesTab({ memberId }) {
  const [notes, setNotes] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/members/${memberId}/notes`).then((d) => setNotes(d.notes)).catch((e) => setError(e.message));
  }, [memberId]);

  async function add(e) {
    e.preventDefault();
    setError('');
    try {
      const d = await api(`/members/${memberId}/notes`, { method: 'POST', body: { text } });
      setNotes(d.notes);
      setText('');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}
      <form onSubmit={add}>
        <label className="field"><span>New note</span>
          <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button className="btn btn-sm" type="submit" disabled={!text.trim()}>Add note</button>
      </form>
      {notes?.map((n) => (
        <div className="note" key={n.id}>
          <div>{n.text}</div>
          <small>{n.author} · {shortDate(n.createdAt)}</small>
        </div>
      ))}
      {notes && notes.length === 0 && <p className="empty">No notes yet.</p>}
    </div>
  );
}

export function ActivityTab({ memberId }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api(`/members/${memberId}/audit`).then((d) => setRows(d.audit)).catch(() => setRows([]));
  }, [memberId]);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>When</th><th>Action</th><th>By</th></tr></thead>
        <tbody>
          {rows?.map((a) => (
            <tr key={a.id}><td>{shortDate(a.createdAt)}</td><td>{a.action}</td><td>{a.actor || 'system'}</td></tr>
          ))}
        </tbody>
      </table>
      {rows && rows.length === 0 && <p className="empty">Nothing recorded yet.</p>}
    </div>
  );
}
```

- [ ] **Step 4: Create** `web/src/pages/MemberDetail.jsx`

```jsx
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { Overview, MembershipTab, NotesTab, ActivityTab, Placeholder } from './memberTabs.jsx';

const TABS = ['Overview', 'Fees', 'Membership', 'Attendance', 'Notes', 'Activity'];

export default function MemberDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [member, setMember] = useState(null);
  const [tab, setTab] = useState('Overview');
  const [error, setError] = useState('');
  const [freezing, setFreezing] = useState(null); // null or { days, reason }

  const load = useCallback(
    () => api(`/members/${id}`).then((d) => setMember(d.member)).catch((e) => setError(e.message)),
    [id],
  );
  useEffect(() => { load(); }, [load]);

  async function act(action, body) {
    setError('');
    try {
      const d = await api(`/members/${id}/${action}`, { method: 'POST', ...(body ? { body } : {}) });
      setMember(d.member);
      setFreezing(null);
    } catch (err) {
      setError(err.message);
    }
  }

  if (!member) return error ? <p className="error">{error}</p> : <p className="page-sub">Loading…</p>;

  const s = member.lifecycleStatus;
  const confirmThen = (msg, fn) => () => { if (window.confirm(msg)) fn(); };

  return (
    <>
      <div className="card">
        <div className="profile-head">
          <div>
            <h1 className="profile-name">{member.name}</h1>
            <p className="profile-meta">
              <span>{member.memberCode}</span>
              <StatusBadge status={member.status} />
              {member.blocked && <StatusBadge status={s} />}
              {member.membership?.expiryDate && member.membership.daysLeft !== null && (
                <span>{member.membership.daysLeft >= 0 ? `${member.membership.daysLeft} days left` : `${-member.membership.daysLeft} days over`}</span>
              )}
            </p>
          </div>
          <div className="page-actions">
            <Link className="btn btn-ghost btn-sm" to={`/members/${id}/edit`}>Edit</Link>
            {['active', 'grace'].includes(s) && (
              <button className="btn btn-ghost btn-sm" onClick={() => setFreezing({ days: '7', reason: '' })}>Freeze</button>
            )}
            {s === 'frozen' && <button className="btn btn-ghost btn-sm" onClick={() => act('unfreeze')}>Unfreeze</button>}
            {s !== 'inactive' && s !== 'frozen' && (
              <button className="btn btn-ghost btn-sm" onClick={confirmThen('Deactivate this member?', () => act('deactivate'))}>Deactivate</button>
            )}
            {s === 'inactive' && <button className="btn btn-ghost btn-sm" onClick={() => act('reactivate')}>Reactivate</button>}
            {isOwner && !member.blocked && (
              <button className="btn btn-danger btn-sm" onClick={confirmThen('Block this member from entry?', () => act('block'))}>Block</button>
            )}
            {isOwner && member.blocked && <button className="btn btn-ghost btn-sm" onClick={() => act('unblock')}>Unblock</button>}
          </div>
        </div>
        {error && <p className="error" style={{ marginTop: '1rem' }}>{error}</p>}
      </div>

      {freezing && (
        <div className="dialog-back" role="dialog" aria-label="Freeze member">
          <form
            className="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              act('freeze', { days: Number(freezing.days), reason: freezing.reason || undefined });
            }}
          >
            <h2>Freeze membership</h2>
            <label className="field"><span>Days</span>
              <input className="input" type="number" min="1" max="365" value={freezing.days}
                onChange={(e) => setFreezing({ ...freezing, days: e.target.value })} />
            </label>
            <label className="field"><span>Reason</span>
              <input className="input" value={freezing.reason} onChange={(e) => setFreezing({ ...freezing, reason: e.target.value })} />
            </label>
            <div className="form-actions">
              <button className="btn" type="submit">Freeze member</button>
              <button className="btn btn-ghost" type="button" onClick={() => setFreezing(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Overview' && <Overview member={member} />}
      {tab === 'Fees' && <Placeholder text="Fee collection and the member's ledger arrive with the Fees module." />}
      {tab === 'Membership' && <MembershipTab member={member} />}
      {tab === 'Attendance' && <Placeholder text="Attendance appears once the fingerprint device is connected." />}
      {tab === 'Notes' && <NotesTab memberId={id} />}
      {tab === 'Activity' && <ActivityTab memberId={id} />}
    </>
  );
}
```

- [ ] **Step 5: Run the tests**

Run: `npm test -w web -- MemberDetail`
Expected: PASS. (The frozen-member header shows the `blocked` badge pair only when blocked: `StatusBadge status="blocked"` plus the lifecycle badge.)

- [ ] **Step 6: Commit**

```bash
git add web
git commit -m "feat(web): member profile page with lifecycle actions, notes and activity"
```

---

### Task 15: Wire the routes

**Files:**
- Modify: `web/src/App.jsx`
- Test: `web/src/App.test.jsx`

- [ ] **Step 1: Write the failing test** `web/src/App.test.jsx`

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';

vi.mock('./auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { role: 'owner', displayName: 'Owner' }, loading: false, logout: () => {} }),
}));
vi.mock('./api/client.js', () => ({
  api: () => new Promise(() => {}), // never resolves: we only check which page mounts
  tokenStore: { get: () => null, set() {}, clear() {} },
}));

const at = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

describe('App routes', () => {
  it('mounts the packages, trainers and members pages', () => {
    at('/packages');
    expect(screen.getByRole('heading', { name: 'Packages' })).toBeTruthy();
  });
  it('mounts the trainers page', () => {
    at('/trainers');
    expect(screen.getByRole('heading', { name: 'Trainers' })).toBeTruthy();
  });
  it('mounts the add member form', () => {
    at('/members/new');
    expect(screen.getByRole('heading', { name: 'Add member' })).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w web -- App.test`
Expected: FAIL (those paths still show ComingSoon).

- [ ] **Step 3: Update** `web/src/App.jsx`

Replace the imports/SECTIONS block and the routes so it reads:

```jsx
import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './auth/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ComingSoon from './pages/ComingSoon.jsx';
import Members from './pages/Members.jsx';
import MemberForm from './pages/MemberForm.jsx';
import MemberDetail from './pages/MemberDetail.jsx';
import Packages from './pages/Packages.jsx';
import Trainers from './pages/Trainers.jsx';

const SECTIONS = ['fees', 'accounts', 'expenses', 'reports'];
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="members" element={<Members />} />
        <Route path="members/new" element={<MemberForm />} />
        <Route path="members/:id" element={<MemberDetail />} />
        <Route path="members/:id/edit" element={<MemberForm />} />
        <Route path="packages" element={<Packages />} />
        <Route path="trainers" element={<Trainers />} />
        {SECTIONS.map((s) => (
          <Route key={s} path={s} element={<ComingSoon title={titleCase(s)} />} />
        ))}
        <Route
          path="settings"
          element={
            <ProtectedRoute roles={['owner']}>
              <ComingSoon title="Settings" />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
```

- [ ] **Step 4: Run all web tests and the build**

Run: `npm test -w web` then `npm run build -w web`
Expected: PASS; build succeeds. If `Layout` needs props the mock above does not give (e.g. `logout`), the mock already supplies `user`, `loading`, `logout`; extend it with whatever `Layout.jsx` reads from `useAuth()`.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): route members, packages and trainers pages"
```

---

### Task 16: Final verification

- [ ] **Step 1: Full test runs**

Run: `npm test -w api` then `npm test -w web`
Expected: all PASS (Plan 1 had 29 API and 5 web tests; Plan 2 adds more).

- [ ] **Step 2: Build**

Run: `npm run build -w web`
Expected: success.

- [ ] **Step 3: Migrate the dev database and smoke-test in the browser**

Run from `api/`: `npx knex migrate:latest --knexfile knexfile.js`. Start the API and web preview servers, sign in as `owner`, then walk this path and confirm each step works:

1. Packages: add "Gold" (monthly, Rs 3000, everyone). Add "Ladies" (female).
2. Trainers: add a gym trainer and a personal trainer.
3. Members: Add member (Male, package Gold). It lands on the profile with status Trial and `RF-0001`.
4. Members list: search by name, filter by status Trial, stats strip counts match.
5. Profile: Notes tab adds a note; Activity tab lists "create". Edit the member's phone and see it update.
6. Sign in as `staff1` (a second browser or private window): Packages and Trainers show no add/edit/delete buttons, and the profile shows no Block button.
7. Deactivate then Reactivate a member: status goes Inactive then Expired.

- [ ] **Step 4: Update the progress log** in the Obsidian vault (`04 Development/Plan 1 Progress Log.md`, or a new `Plan 2 Progress Log.md` beside it) with what was built and the test counts.

- [ ] **Step 5: Commit any final fixes**

```bash
git add -A
git commit -m "chore: plan 2 verification fixes"
```

(Skip this commit if the working tree is clean.)
