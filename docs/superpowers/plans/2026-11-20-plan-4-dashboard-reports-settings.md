# Plan 4: Dashboard, Reports, Settings, Trainer Commission and User Management

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner can see how the gym is doing on one screen, run and export the seven v1 reports, edit every gym setting without touching the database, see what each trainer has earned, and manage staff accounts.

**Architecture:** Same modular monolith. A new read-only `reports` module holds a registry of report definitions. Each definition returns the same shape (`{ title, columns, rows, totals }`), and that one shape feeds the web table, the print view and the Excel export, so a report is written once. Settings gain a validated PATCH route. User management extends the existing `users` router. The dashboard is one API call that returns role-appropriate figures. Everything is derived from existing tables (`fee_payments`, `ledger_entries`, `expenses`, `members`, `memberships`); this plan adds no migration.

**Tech Stack:** Express 4, Knex + mysql2, zod, Vitest + Supertest, plus `exceljs` for `.xlsx` (API); React 18, React Router 6, Vitest + Testing Library (web). No new web dependency.

**Spec:** `docs/superpowers/specs/2026-11-19-rock-fitness-gym-webapp-design.md` sections 4, 6, 7, 8.

---

## Scope notes (decided up front)

- **In scope:** settings API and page (all spec settings), user management (API and page), reports engine with the seven v1 reports, Excel export and print, trainer commission (list column, detail page, report), dashboard (API and page), receipts reading gym details from settings.
- **Out of scope (stays deferred):** server timezone in `todayStr`, auditing of automatic status changes, gender-vs-package check on change, freeze during grace, reactivation inside the trial window, upgrade/downgrade pricing, member deletion, deployment hardening (trust proxy, helmet, production CORS, graceful shutdown), the K50 device.
- **Settings keys** (`settings.service.js` is the single source of defaults and limits):

| Key | Default | Rule |
|---|---|---|
| `graceDays` | 3 | integer 0-30 |
| `trialDays` | 3 | integer 0-30 |
| `freezeDaysPerYear` | 30 | integer 0-365 |
| `lateFeeFlat` | 0 | number 0-100000 |
| `lateFeePerDay` | 0 | number 0-100000 |
| `staffDiscountPct` | 10 | number 0-100 |
| `gymName` | `Rock Fitness` | string 1-80 |
| `gymAddress` | `` | string 0-200 |
| `gymPhone` | `` | string 0-40 |
| `receiptFooter` | `Thank you for training with us.` | string 0-200 |
| `gymLogo` | `` | empty, or a `data:image/png|jpeg|webp;base64,` URL of at most 150,000 characters |

  The spec's "renew-from rule" no longer exists (Plan 3 replaced it with the fixed 30-day cycle). The spec's "receipt format" is covered by name, address, phone, footer and logo; the receipt number format `R-00001` stays fixed.
- **Who sees what:** Any logged-in user can read settings (the receipt page needs the gym details). Only the owner can change them. Reports: member list, dues and expiring are open to staff; daily sales, trainer commission, expense summary and cash/bank ledger are owner-only (spec: owner views financial reports). Dashboard: staff get today's collection, new members, expiring and members due; the owner also gets cash in hand, bank total, today's expenses and the month's net.
- **User management rules:** owner only. An owner cannot disable or demote themselves, and the last active owner can never be disabled or demoted. Disabling takes effect at once because `authenticate` reads the user row on every request. Resetting a password does not log other sessions out (tokens last `JWT_EXPIRES_IN`); that is acceptable for one gym and noted for the deployment plan.
- **Report shape:** `{ title, params, columns: [{ key, label, type }], rows: [ {key: value} ], totals: { key: value } | null }`. Column `type` is one of `text`, `date`, `int`, `money`. Dates are `YYYY-MM-DD` strings, money is a number rounded to 2 places. The web formats by `type`; the workbook sets cell number formats by `type`.
- **Date params:** `from` and `to` are optional `YYYY-MM-DD`. Reports that need a range default to the first of the current month through today. A range where `from > to` is a 400 `INVALID_RANGE`.
- **Test conventions:** API tests use `resetDb()`, `tokenFor(app, 'owner' | 'staff')` and `makePackage` from `api/tests/helpers.js`, hit the app with supertest and call services with an explicit `today` string where the service accepts one. Web tests mock `api` from `../api/client.js` the way `Fees.test.jsx` does.

## File structure

```
api/src/
  app.js                                   json limit, mount settings + reports + dashboard
  modules/settings/settings.service.js     new keys, schema, updateSettings
  modules/settings/settings.routes.js      GET /, PATCH /
  modules/auth/auth.service.js             updateUser, resetPassword
  modules/auth/users.routes.js             PATCH /:id, POST /:id/reset-password
  modules/reports/reports.service.js       registry + runReport
  modules/reports/definitions/*.js         one file per report
  modules/reports/xlsx.js                  toWorkbookBuffer(report)
  modules/reports/reports.routes.js        GET /, GET /:name
  modules/dashboard/dashboard.service.js   dashboardFor(role, today)
  modules/dashboard/dashboard.routes.js    GET /
  modules/trainers/trainers.service.js     commissionMonth on list, commission detail
  modules/trainers/trainers.routes.js      GET /:id/commission
api/tests/
  settings-api.test.js  users-manage.test.js  reports-core.test.js  reports-members.test.js
  reports-money.test.js  trainers-commission.test.js  dashboard.test.js
web/src/
  api/client.js                            download() helper
  hooks/useGym.js                          gym details for receipts
  pages/Settings.jsx  SettingsGym.jsx  SettingsRules.jsx  SettingsUsers.jsx
  pages/Reports.jsx  ReportView.jsx
  pages/Dashboard.jsx  TrainerDetail.jsx  Trainers.jsx  Receipt.jsx
  App.jsx  theme.css
  (a .test.jsx beside each new page)
```

---

### Task 1: Settings API and JSON body limit

**Files:**
- Modify: `api/src/modules/settings/settings.service.js`
- Create: `api/src/modules/settings/settings.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/settings-api.test.js` (existing `settings.test.js` must keep passing)

- [ ] **Step 1: Write the failing tests** in `api/tests/settings-api.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor } from './helpers.js';
import { getSettings } from '../src/modules/settings/settings.service.js';
import { db } from '../src/db/connection.js';

const app = createApp();
beforeEach(resetDb);

describe('settings api', () => {
  it('lets any logged-in user read settings with defaults', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body.settings.gymName).toBe('Rock Fitness');
    expect(res.body.settings.graceDays).toBe(3);
  });

  it('requires login', async () => {
    expect((await request(app).get('/api/settings')).status).toBe(401);
  });

  it('refuses a staff change', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send({ graceDays: 5 });
    expect(res.status).toBe(403);
  });

  it('lets the owner change several settings at once and audits it', async () => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`)
      .send({ graceDays: 5, gymName: 'Rock Fitness Lahore', lateFeeFlat: 200 });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ graceDays: 5, gymName: 'Rock Fitness Lahore', lateFeeFlat: 200 });
    expect((await getSettings()).graceDays).toBe(5);
    const audit = await db('audit_log').where({ entity: 'settings' }).first();
    expect(audit).toBeTruthy();
  });

  it.each([
    [{ graceDays: -1 }],
    [{ graceDays: 1.5 }],
    [{ staffDiscountPct: 101 }],
    [{ gymName: '' }],
    [{ gymLogo: 'http://evil.example/x.png' }],
    [{ unknownKey: 1 }],
    [{}],
  ])('rejects invalid body %j', async (body) => {
    const t = await tokenFor(app, 'owner');
    const res = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send(body);
    expect(res.status).toBe(400);
  });

  it('accepts a small png data URL logo and refuses an oversized one', async () => {
    const t = await tokenFor(app, 'owner');
    const ok = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`)
      .send({ gymLogo: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(ok.status).toBe(200);
    const big = `data:image/png;base64,${'A'.repeat(150_001)}`;
    const bad = await request(app).patch('/api/settings').set('Authorization', `Bearer ${t}`).send({ gymLogo: big });
    expect(bad.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -w api -- settings-api`
Expected: FAIL (404 on `/api/settings`).

- [ ] **Step 3: Extend `settings.service.js`.** Keep `getSettings` and `setSetting`. Replace `DEFAULTS` and add the schema and `updateSettings`:

```js
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

export const DEFAULTS = {
  graceDays: 3,
  trialDays: 3,
  freezeDaysPerYear: 30,
  lateFeeFlat: 0,
  lateFeePerDay: 0,
  staffDiscountPct: 10,
  gymName: 'Rock Fitness',
  gymAddress: '',
  gymPhone: '',
  receiptFooter: 'Thank you for training with us.',
  gymLogo: '',
};

const logo = z.string().max(150_000).refine(
  (v) => v === '' || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
  'Logo must be a PNG, JPEG or WebP image',
);

export const settingsPatchSchema = z.object({
  graceDays: z.number().int().min(0).max(30),
  trialDays: z.number().int().min(0).max(30),
  freezeDaysPerYear: z.number().int().min(0).max(365),
  lateFeeFlat: z.number().min(0).max(100000),
  lateFeePerDay: z.number().min(0).max(100000),
  staffDiscountPct: z.number().min(0).max(100),
  gymName: z.string().trim().min(1).max(80),
  gymAddress: z.string().trim().max(200),
  gymPhone: z.string().trim().max(40),
  receiptFooter: z.string().trim().max(200),
  gymLogo: logo,
}).partial().strict().refine((o) => Object.keys(o).length > 0, 'Nothing to change');

// getSettings and setSetting stay exactly as they are.

export async function updateSettings(patch, actorId) {
  const before = await getSettings();
  await db.transaction(async (trx) => {
    for (const [name, value] of Object.entries(patch)) await setSetting(name, value, trx);
    const { gymLogo: _b, ...beforeLite } = before;
    const { gymLogo: _a, ...patchLite } = patch;
    await recordAudit({ actorId, entity: 'settings', entityId: 'gym', action: 'update', before: beforeLite, after: patchLite }, trx);
  });
  return getSettings();
}
```

The audit row leaves the logo out so the audit table does not fill with base64.

- [ ] **Step 4: Create `settings.routes.js`:**

```js
import { Router } from 'express';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { getSettings, updateSettings, settingsPatchSchema } from './settings.service.js';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ settings: await getSettings() });
}));

router.patch('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const patch = settingsPatchSchema.parse(req.body);
  res.json({ settings: await updateSettings(patch, req.user.id) });
}));

export default router;
```

- [ ] **Step 5: Mount it and raise the JSON limit** in `api/src/app.js`: add `import settingsRoutes from './modules/settings/settings.routes.js';`, change `express.json()` to `express.json({ limit: '300kb' })` (the logo is up to 150 KB of text), and add `app.use('/api/settings', settingsRoutes);` above the "module routers" comment. Confirm `errorHandler` turns a `ZodError` into 400 (it already does for the other routes); if the test for `{}` returns 500, fix there.

- [ ] **Step 6: Run** `npm test -w api` — all pass (155 existing plus the new ones).

- [ ] **Step 7: Commit**

```bash
git add api && git commit -m "feat(api): settings read/update endpoints with validation and audit"
```

---

### Task 2: User management API

**Files:**
- Modify: `api/src/modules/auth/auth.service.js`, `api/src/modules/auth/users.routes.js`
- Test: `api/tests/users-manage.test.js`

- [ ] **Step 1: Write the failing tests:**

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, makeUser, loginToken, tokenFor } from './helpers.js';
import { db } from '../src/db/connection.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function setup() {
  const owner = await makeUser({ username: 'boss', role: 'owner' });
  const staff = await makeUser({ username: 'desk', displayName: 'Desk', role: 'staff' });
  const token = await loginToken(app, owner);
  return { owner, staff, token };
}

describe('user management', () => {
  it('staff cannot manage users', async () => {
    const t = await tokenFor(app, 'staff');
    const res = await request(app).patch('/api/users/1').set(auth(t)).send({ status: 'disabled' });
    expect(res.status).toBe(403);
  });

  it('renames a user and changes their role', async () => {
    const { staff, token } = await setup();
    const res = await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({ displayName: 'Front Desk', role: 'owner' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ displayName: 'Front Desk', role: 'owner' });
  });

  it('disabling a user locks them out immediately', async () => {
    const { staff, token } = await setup();
    const staffToken = await loginToken(app, staff);
    await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({ status: 'disabled' }).expect(200);
    expect((await request(app).get('/api/auth/me').set(auth(staffToken))).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ username: 'desk', password: 'pass1234' })).status).toBe(401);
  });

  it('refuses to disable or demote yourself', async () => {
    const { owner, token } = await setup();
    const a = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ status: 'disabled' });
    const b = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ role: 'staff' });
    expect(a.status).toBe(409);
    expect(a.body.error.code).toBe('LAST_OWNER');
    expect(b.status).toBe(409);
  });

  it('refuses to remove the last active owner even when another owner is disabled', async () => {
    const { owner, token } = await setup();
    const second = await makeUser({ username: 'second', role: 'owner' });
    await db('users').where({ id: second.id }).update({ status: 'disabled' });
    const res = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ role: 'staff' });
    expect(res.status).toBe(409);
  });

  it('allows demoting yourself when another active owner exists? No: self changes are always refused', async () => {
    const { owner, token } = await setup();
    await makeUser({ username: 'second', role: 'owner' });
    const res = await request(app).patch(`/api/users/${owner.id}`).set(auth(token)).send({ role: 'staff' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SELF_CHANGE');
  });

  it('resets a password and the new one works', async () => {
    const { staff, token } = await setup();
    await request(app).post(`/api/users/${staff.id}/reset-password`).set(auth(token)).send({ password: 'brandnew99' }).expect(204);
    expect((await request(app).post('/api/auth/login').send({ username: 'desk', password: 'pass1234' })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ username: 'desk', password: 'brandnew99' })).status).toBe(200);
  });

  it('rejects a short password, an empty patch and an unknown user', async () => {
    const { staff, token } = await setup();
    expect((await request(app).post(`/api/users/${staff.id}/reset-password`).set(auth(token)).send({ password: 'short' })).status).toBe(400);
    expect((await request(app).patch(`/api/users/${staff.id}`).set(auth(token)).send({})).status).toBe(400);
    expect((await request(app).patch('/api/users/99999').set(auth(token)).send({ displayName: 'X' })).status).toBe(404);
  });

  it('audits changes without the password hash', async () => {
    const { staff, token } = await setup();
    await request(app).post(`/api/users/${staff.id}/reset-password`).set(auth(token)).send({ password: 'brandnew99' });
    const row = await db('audit_log').where({ entity: 'user', action: 'reset-password' }).first();
    expect(row).toBeTruthy();
    expect(JSON.stringify(row)).not.toMatch(/\$2[aby]\$/);
  });
});
```

Delete the oddly named "allows demoting yourself" test title when writing it; call it `refuses self change even when another owner exists`. The rule is simple: you cannot change your own role or status (error `SELF_CHANGE`); the last-active-owner guard (`LAST_OWNER`) protects against removing another owner when that leaves none.

- [ ] **Step 2: Run** `npm test -w api -- users-manage` — FAIL.

- [ ] **Step 3: Add to `auth.service.js`:**

```js
export async function updateUser(id, patch, actorId) {
  return db.transaction(async (trx) => {
    const user = await trx('users').where({ id }).forUpdate().first();
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const changesAccess = (patch.role && patch.role !== user.role) || (patch.status && patch.status !== user.status);
    if (changesAccess && id === actorId) {
      throw new AppError(409, 'SELF_CHANGE', 'You cannot change your own role or status');
    }
    const losesOwner = user.role === 'owner' && user.status === 'active'
      && ((patch.role && patch.role !== 'owner') || patch.status === 'disabled');
    if (losesOwner) {
      const others = await trx('users').where({ role: 'owner', status: 'active' }).whereNot({ id }).forUpdate().count({ n: '*' }).first();
      if (Number(others.n) === 0) throw new AppError(409, 'LAST_OWNER', 'There must be at least one active owner');
    }
    const cols = {};
    if (patch.displayName !== undefined) cols.display_name = patch.displayName;
    if (patch.role !== undefined) cols.role = patch.role;
    if (patch.status !== undefined) cols.status = patch.status;
    await trx('users').where({ id }).update(cols);
    const after = await trx('users').where({ id }).first();
    await recordAudit({ actorId, entity: 'user', entityId: id, action: 'update', before: { ...publicUser(user), status: user.status }, after: { ...publicUser(after), status: after.status } }, trx);
    return after;
  });
}

export async function resetPassword(id, password, actorId) {
  const user = await db('users').where({ id }).first();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
  const hash = await bcrypt.hash(password, 10);
  await db.transaction(async (trx) => {
    await trx('users').where({ id }).update({ password_hash: hash });
    await recordAudit({ actorId, entity: 'user', entityId: id, action: 'reset-password' }, trx);
  });
}
```

Add `import { recordAudit } from '../audit/audit.service.js';` to the imports (check it is not already imported; `auth.service.js` must not create an import cycle with `audit.service.js`, which only imports `db`).

- [ ] **Step 4: Add routes to `users.routes.js`** (before `export default router`). Import `updateUser, resetPassword` and `idParam` from `../../shared/params.js`:

```js
const patchSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  role: z.enum(['owner', 'staff']),
  status: z.enum(['active', 'disabled']),
}).partial().strict().refine((o) => Object.keys(o).length > 0, 'Nothing to change');
const passwordSchema = z.object({ password: z.string().min(8).max(100) }).strict();

router.patch('/:id', asyncHandler(async (req, res) => {
  const row = await updateUser(idParam(req), patchSchema.parse(req.body), req.user.id);
  res.json({ user: { ...publicUser(row), status: row.status, lastLoginAt: row.last_login_at } });
}));

router.post('/:id/reset-password', asyncHandler(async (req, res) => {
  await resetPassword(idParam(req), passwordSchema.parse(req.body).password, req.user.id);
  res.status(204).end();
}));
```

- [ ] **Step 5: Run** `npm test -w api` — all pass.

- [ ] **Step 6: Commit**

```bash
git add api && git commit -m "feat(api): edit, disable and reset password for users with last-owner guard"
```

---

### Task 3: Reports engine, Excel export and the three open reports

**Files:**
- Create: `api/src/modules/reports/reports.service.js`, `reports.routes.js`, `xlsx.js`, `definitions/member-list.js`, `definitions/dues.js`, `definitions/expiring.js`
- Modify: `api/src/app.js`, `api/package.json` (add `exceljs`)
- Test: `api/tests/reports-core.test.js`, `api/tests/reports-members.test.js`

- [ ] **Step 1: Install the library:** `npm install exceljs -w api`.

- [ ] **Step 2: Write the core tests** (`reports-core.test.js`):

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor } from './helpers.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('reports core', () => {
  it('lists the reports a role may run', async () => {
    const staff = await tokenFor(app, 'staff');
    const res = await request(app).get('/api/reports').set(auth(staff));
    expect(res.status).toBe(200);
    const names = res.body.reports.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['member-list', 'dues', 'expiring']));
    expect(names).not.toContain('daily-sales');
  });

  it('owner sees all seven', async () => {
    const owner = await tokenFor(app, 'owner');
    const res = await request(app).get('/api/reports').set(auth(owner));
    expect(res.body.reports).toHaveLength(7);
  });

  it('refuses a financial report for staff and an unknown one for everyone', async () => {
    const staff = await tokenFor(app, 'staff');
    expect((await request(app).get('/api/reports/daily-sales').set(auth(staff))).status).toBe(403);
    expect((await request(app).get('/api/reports/nope').set(auth(staff))).status).toBe(404);
  });

  it('rejects bad dates and from > to', async () => {
    const owner = await tokenFor(app, 'owner');
    expect((await request(app).get('/api/reports/daily-sales?from=2026-13-01').set(auth(owner))).status).toBe(400);
    const res = await request(app).get('/api/reports/daily-sales?from=2026-05-02&to=2026-05-01').set(auth(owner));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RANGE');
  });

  it('exports xlsx with a header row, typed cells and a totals row', async () => {
    const owner = await tokenFor(app, 'owner');
    const res = await request(app).get('/api/reports/daily-sales?format=xlsx&from=2026-05-01&to=2026-05-31')
      .set(auth(owner)).buffer().parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/daily-sales-2026-05-01-to-2026-05-31\.xlsx/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).getCell(1).value).toBeTruthy();
  });
});
```

- [ ] **Step 3: Write `xlsx.js`:**

```js
import ExcelJS from 'exceljs';

const FORMATS = { money: '#,##0.00', int: '0', date: 'yyyy-mm-dd' };

export async function toWorkbookBuffer(report) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(report.title.slice(0, 31));
  ws.columns = report.columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: c.type === 'text' ? 28 : 16,
    style: FORMATS[c.type] ? { numFmt: FORMATS[c.type] } : {},
  }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of report.rows) {
    ws.addRow(report.columns.reduce((o, c) => {
      const v = row[c.key];
      o[c.key] = c.type === 'date' && v ? new Date(`${v}T00:00:00Z`) : v;
      return o;
    }, {}));
  }
  if (report.totals) {
    const t = ws.addRow(report.columns.reduce((o, c) => ({ ...o, [c.key]: report.totals[c.key] ?? '' }), {}));
    t.font = { bold: true };
  }
  return wb.xlsx.writeBuffer();
}
```

- [ ] **Step 4: Write `reports.service.js`** (registry, date handling):

```js
import { AppError } from '../../shared/errors.js';
import { todayStr } from '../members/lifecycle.js';
import memberList from './definitions/member-list.js';
import dues from './definitions/dues.js';
import expiring from './definitions/expiring.js';
// the four financial definitions are added in Task 4

export const REPORTS = [memberList, dues, expiring];
// each definition: { name, title, ownerOnly, usesRange, run(params) -> { rows, totals } , columns }

export const listReports = (role) =>
  REPORTS.filter((r) => !r.ownerOnly || role === 'owner').map(({ name, title, usesRange, ownerOnly }) => ({ name, title, usesRange, ownerOnly }));

export function resolveRange({ from, to }, today = todayStr()) {
  const range = { from: from ?? `${today.slice(0, 7)}-01`, to: to ?? today };
  if (range.from > range.to) throw new AppError(400, 'INVALID_RANGE', 'From date must not be after to date');
  return range;
}

export async function runReport(name, role, query, today = todayStr()) {
  const def = REPORTS.find((r) => r.name === name);
  if (!def) throw new AppError(404, 'NOT_FOUND', 'Unknown report');
  if (def.ownerOnly && role !== 'owner') throw new AppError(403, 'FORBIDDEN', 'You do not have permission');
  const params = def.usesRange ? resolveRange(query, today) : {};
  const { rows, totals = null } = await def.run({ ...params, ...(def.extra?.(query) ?? {}) }, today);
  return { name: def.name, title: def.title, params, columns: def.columns, rows, totals };
}
```

`todayStr` is exported from `members/lifecycle.js` (check the import path with `grep -n "export function todayStr"`; it is at `lifecycle.js:12`).

- [ ] **Step 5: Write `reports.routes.js`:**

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate } from '../auth/auth.middleware.js';
import { listReports, runReport } from './reports.service.js';
import { toWorkbookBuffer } from './xlsx.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Invalid date');
const querySchema = z.object({
  from: dateStr.optional(),
  to: dateStr.optional(),
  format: z.enum(['json', 'xlsx']).default('json'),
  status: z.string().max(20).optional(),
  trainerId: z.coerce.number().int().positive().optional(),
  headId: z.coerce.number().int().positive().optional(),
  accountId: z.coerce.number().int().positive().optional(),
});

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ reports: listReports(req.user.role) });
}));

router.get('/:name', asyncHandler(async (req, res) => {
  const { format, ...query } = querySchema.parse(req.query);
  const report = await runReport(req.params.name, req.user.role, query);
  if (format === 'json') return res.json({ report });
  const range = report.params.from ? `-${report.params.from}-to-${report.params.to}` : '';
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${report.name}${range}.xlsx"`,
  });
  res.send(Buffer.from(await toWorkbookBuffer(report)));
}));

export default router;
```

Mount in `app.js`: `app.use('/api/reports', reportsRoutes);`.

- [ ] **Step 6: Write the three definitions.** Each file default-exports `{ name, title, ownerOnly, usesRange, columns, extra?, run }`. Read `members.service.js` (`memberQuery`, `toMember`) and `fees.service.js` (`listDue`, `listExpiring`) first and reuse them; do not copy their SQL.

`member-list.js`: name `member-list`, title `Member list`, `ownerOnly: false`, `usesRange: false`. Columns: `code` text, `name` text, `phone` text, `status` text, `package` text, `trainer` text, `joined` date, `expiry` date. `extra: (q) => ({ status: q.status, trainerId: q.trainerId })`. `run({ status, trainerId })` calls `listMembers({ status, trainerId, limit: 500 })` and maps each member to the row. Totals: `{ name: 'Members', code: rows.length }` is wrong for typed columns; use `totals: null`. Note `listMembers` caps at 500: raise the cap to 5000 for this call by adding an optional `maxLimit` argument, or page through it with `offset` until a short page returns (preferred, no change to the cap).

`dues.js`: name `dues`, title `Fees due`, `usesRange: false`, `ownerOnly: false`. Columns: `code`, `name`, `phone`, `package` (text), `cycleDate` date, `daysOver` int, `amountDue` money, `outstanding` money. `run` maps `listDue(today)`. For a first payment `cycleDate` is null and `daysOver` is null. Totals: `{ amountDue: sum, outstanding: sum }`.

`expiring.js`: name `expiring`, title `Expiring in 7 days`, same shape using `listExpiring(today)`; totals sum `amountDue`.

- [ ] **Step 7: Write `reports-members.test.js`** covering: member-list returns one row per member with the package and trainer names, `status=active` filters, `trainerId` filters; dues lists a member past expiry with the right `daysOver` and `amountDue` and a totals row; expiring lists a member whose expiry is within 7 days and omits one 20 days out. Build the members with the same helpers `fees.test.js` uses (read it for the member + membership setup) and pass `today` through `runReport(name, 'owner', {}, '2026-05-10')` so dates are deterministic.

- [ ] **Step 8: Run** `npm test -w api` — all pass.

- [ ] **Step 9: Commit**

```bash
git add api package-lock.json && git commit -m "feat(api): reports engine with Excel export, member list, dues and expiring"
```

---

### Task 4: Financial reports

**Files:**
- Create: `api/src/modules/reports/definitions/daily-sales.js`, `trainer-commission.js`, `expense-summary.js`, `cash-bank-ledger.js`
- Modify: `api/src/modules/reports/reports.service.js` (register them)
- Test: `api/tests/reports-money.test.js`

All four are `ownerOnly: true`, `usesRange: true`. Money sums go through `round2`. Reversed payments (`reversed_at IS NOT NULL`) are excluded everywhere.

- [ ] **Step 1: Write the failing tests.** Seed with `collectFee` (see `fees.service.test.js` for a working setup that creates a package, trainer, member and membership) and `createExpense`, passing explicit dates, then assert:

  - `daily-sales`: one row per day that had money in, columns `date` date, `receipts` int (count of non-reversed payments), `collected` money, `discounts` money, `waived` money, `outstanding` money (sum of `balance`); totals row sums each. A reversed payment is excluded. Days with nothing are omitted.
  - `trainer-commission`: one row per trainer with a commission in range: `trainer` text, `members` int (distinct members paid), `collected` money, `commission` money; totals sum. A reversed payment's commission is excluded; a balance payment's commission is included (Plan 3 rule); a member with no trainer is not listed. Optional `trainerId` query narrows it.
  - `expense-summary`: one row per head: `head` text, `entries` int, `amount` money, `share` int percent of the total (rounded); totals row. Optional `headId` narrows it. Range filter uses `expense_date`.
  - `cash-bank-ledger`: requires `accountId` (400 `ACCOUNT_REQUIRED` if missing); rows are `date`, `description`, `debit`, `credit`, `balance`; an opening row (`description: 'Opening balance'`, `balance: opening`) comes first; totals `{ debit, credit, balance: closing }`. Reuse `getLedger(accountId, { from, to })`.

- [ ] **Step 2: Run** `npm test -w api -- reports-money` — FAIL.

- [ ] **Step 3: Implement.** SQL sketches (adapt names to the schema; check column names against the migrations):

```js
// daily-sales
db('fee_payments').whereNull('reversed_at').whereBetween('paid_on', [from, to])
  .groupBy('paid_on').orderBy('paid_on')
  .select('paid_on as date').count({ receipts: '*' })
  .sum({ collected: 'paid', discounts: 'discount', waived: 'waived', outstanding: 'balance' });

// trainer-commission
db('fee_payments as p')
  .join('memberships as ms', 'ms.id', 'p.membership_id')
  .join('trainers as t', 't.id', 'ms.trainer_id')
  .whereNull('p.reversed_at').whereBetween('p.paid_on', [from, to])
  .groupBy('t.id', 't.name').orderBy('t.name')
  .select('t.name as trainer').countDistinct({ members: 'p.member_id' })
  .sum({ collected: 'p.paid', commission: 'p.commission' });

// expense-summary
db('expenses as e').join('expense_heads as h', 'h.id', 'e.head_id')
  .whereBetween('e.expense_date', [from, to]).groupBy('h.id', 'h.name').orderBy('amount', 'desc')
  .select('h.name as head').count({ entries: '*' }).sum({ amount: 'e.amount' });
```

mysql2 returns `SUM` of decimals as strings: wrap with `Number()` then `round2` (the existing services do this; see `feeStats`). Percent `share` = `Math.round((amount / total) * 100)` with a zero-total guard. Extra params: `extra: (q) => ({ trainerId: q.trainerId })` etc.

- [ ] **Step 4: Register** the four in `REPORTS` in `reports.service.js`, in this order: `daily-sales`, `dues`, `expiring`, `trainer-commission`, `member-list`, `cash-bank-ledger`, `expense-summary` (the spec's order).

- [ ] **Step 5: Run** `npm test -w api` — all pass, including the `owner sees all seven` test from Task 3.

- [ ] **Step 6: Commit**

```bash
git add api && git commit -m "feat(api): daily sales, trainer commission, expense summary and ledger reports"
```

---

### Task 5: Trainer commission in the trainers API

**Files:**
- Modify: `api/src/modules/trainers/trainers.service.js`, `trainers.routes.js`
- Test: `api/tests/trainers-commission.test.js`

- [ ] **Step 1: Write the failing tests:**
  - `GET /api/trainers` rows gain `commissionMonth` (number): the trainer's non-reversed `commission` summed over payments whose `paid_on` is in the current month (first of month through today), joined through `memberships.trainer_id`. A trainer with none gets `0`. A reversed payment is excluded.
  - `GET /api/trainers/:id/commission?from=&to=` returns `{ trainer, total, payments: [{ id, receiptNo, paidOn, memberId, memberName, kind, paid, commission }], members: [{ id, name, code, status }] }`. `payments` are that trainer's non-reversed payments in the range (default: this month), newest first. `members` are the trainer's current members (memberships with `is_current = 1`). 404 for an unknown trainer. Staff may read it (spec: trainers page is open); keep it behind `authenticate` only.
  - Commission is attributed by the membership row on the payment, so a trainer change later does not move old commission (create a payment, then change the member's trainer through `updateMember`, and check the old trainer still has the commission).

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement.** In `listTrainers()` add a second query summing commission per trainer for the month and merge it into each `toTrainer` row as `commissionMonth`. In a new `trainerCommission(id, { from, to })` reuse the SQL shape from the `trainer-commission` report. To avoid two copies, export a small helper `commissionRows({ from, to, trainerId })` from the report definition's module and call it from both places; the trainers service may import from `reports` here because reports are read-only and spec section 4 allows them to join across tables. Add `receiptNo` by importing the formatter: move `receiptNo` out of `fees.service.js` into `fees/fees.js` as an export and import it in both.

- [ ] **Step 4: Add the route** `router.get('/:id/commission', ...)` using `idParam(req)` and the same `dateStr` zod helper (copy the 4-line regex helper; do not export from another router).

- [ ] **Step 5: Run** `npm test -w api` — all pass.

- [ ] **Step 6: Commit**

```bash
git add api && git commit -m "feat(api): trainer commission this month and per-trainer commission history"
```

---

### Task 6: Dashboard API

**Files:**
- Create: `api/src/modules/dashboard/dashboard.service.js`, `dashboard.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/dashboard.test.js`

- [ ] **Step 1: Write the failing tests** (call `dashboardFor(role, today)` for the logic and one supertest for auth/role):

```js
// staff payload
{ today: { collected, receipts, newMembers }, members: { active, expiringSoon, dueCount, totalDue }, recentPayments: [...] }
// owner adds
{ money: { cashInHand, inBanks, expensesToday, monthCollected, monthExpenses, monthNet } }
```

  Assert: `collected` equals today's non-reversed `paid`; `receipts` counts them; `newMembers` counts members with `join_date = today`; `active` counts members with status `active`; `expiringSoon`, `dueCount`, `totalDue` equal `feeStats(today)`; `recentPayments` is the last 8 non-reversed payments (same fields as the Payments tab: `id, receiptNo, paidOn, memberId, memberName, paid`); owner `cashInHand` is the cash account's `balanceOf`, `inBanks` the sum of bank accounts' balances (use `listAccounts()`); `monthNet = monthCollected - monthExpenses` where `monthExpenses` is `expenseStats(today).month`. Staff payload must not contain a `money` key at all. A reversed payment is excluded from `collected`.

- [ ] **Step 2: Implement** by composing existing services (`feeStats`, `expenseStats`, `memberStats`, `listAccounts`, `listPayments({ limit: 8 })`); no new SQL beyond `receipts` and `newMembers`, which are two `count` queries. Route: `GET /api/dashboard` behind `authenticate`, `res.json(await dashboardFor(req.user.role))`. Mount at `/api/dashboard`.

- [ ] **Step 3: Run** `npm test -w api` — all pass.

- [ ] **Step 4: Commit**

```bash
git add api && git commit -m "feat(api): role-aware dashboard endpoint"
```

---

### Task 7: Web, client download helper and Settings (gym details and rules)

**Files:**
- Modify: `web/src/api/client.js`, `web/src/App.jsx`, `web/src/theme.css`
- Create: `web/src/pages/Settings.jsx`, `SettingsGym.jsx`, `SettingsRules.jsx`, `Settings.test.jsx`

- [ ] **Step 1: Write the failing test** `Settings.test.jsx` (mock `api`): renders tabs Gym, Rules, Users; Gym tab loads values from `GET /settings` into the fields; changing "Gym name" and pressing "Save changes" calls `api('/settings', { method: 'PATCH', body: { gymName: 'X' ... } })` with only the Gym fields and shows "Saved"; an API error shows its message in an element with class `error`; Rules tab fields are numeric and send numbers not strings; uploading a file over 100 KB shows "Logo must be under 100 KB" without calling the API.

- [ ] **Step 2: Add `download` to `client.js`:**

```js
export async function download(path, filename) {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (res.status === 401 && token) {
    tokenStore.clear();
    window.dispatchEvent(new Event('rf:unauthorized'));
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error?.message || 'Download failed');
  }
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 3: Build the page.** `Settings.jsx` is a tab strip (reuse the `.tabs` / `.tab` classes from Fees) over `SettingsGym`, `SettingsRules`, and `SettingsUsers` (Task 8). Each tab loads `GET /settings` itself, keeps a local draft, and saves with `PATCH /settings` sending only its own keys. Layout follows the existing `.card.form-card` + `.form-grid` + `.form-actions` pattern (see `Expenses.jsx`). `SettingsGym`: gym name, address, phone, receipt footer, logo. The logo control is a file input accepting PNG, JPEG or WebP; read it with `FileReader.readAsDataURL`, refuse files over 100 KB with the message above, show a preview and a "Remove logo" button that sets `gymLogo: ''`. `SettingsRules`: grace days, trial days, freeze days per year, late fee flat, late fee per day, staff discount limit (%); each with a one-line hint underneath ("Days after expiry before a late fee applies"). Number inputs use `Number(value)`; blank is refused client-side with "Enter a number".

- [ ] **Step 4: Wire the route.** In `App.jsx` replace the `ComingSoon title="Settings"` element with `<Settings />` (keep the owner-only `ProtectedRoute`).

- [ ] **Step 5: Style** (append to `theme.css`; reuse existing tokens, no new colours): `.logo-pick` (flex row, 4rem square preview with the gym border), `.field-hint` (small muted text under an input). Keep every control at least 44px tall and let the form grid collapse to one column under 720px, as the other forms do.

- [ ] **Step 6: Run** `npm test -w web` and `npm run build -w web` — pass. Check the page in the Browser pane at desktop and mobile widths (run the app through `.claude/launch.json`), save a change and reload to confirm it persisted.

- [ ] **Step 7: Commit**

```bash
git add web && git commit -m "feat(web): settings page with gym details and rules tabs"
```

---

### Task 8: Web, Users tab

**Files:**
- Create: `web/src/pages/SettingsUsers.jsx`, `SettingsUsers.test.jsx`
- Modify: `web/src/pages/Settings.jsx`

- [ ] **Step 1: Write the failing test:** lists users with role and status chips; "Add user" opens a form (username, display name, password, role) and posts to `/users`; "Disable" on another user calls `PATCH /users/:id` with `{ status: 'disabled' }` after a confirm dialog; the row for the logged-in user shows no Disable or role controls (matches the API's `SELF_CHANGE` rule); "Reset password" opens a small form and posts to `/users/:id/reset-password`; an API error such as `LAST_OWNER` is shown inline.

- [ ] **Step 2: Implement.** Table with columns Name (display name over username), Role, Status, Last login (use `shortDate`), actions. Actions are quiet buttons: Edit name/role (inline form), Reset password, Disable / Enable. Confirm before Disable using the same confirm pattern other pages use (read `MemberDetail.jsx` for the existing confirm UI; if none, use `window.confirm`, which the tests can stub). The current user's id comes from `useAuth()`.

- [ ] **Step 3: Run** `npm test -w web`, build, and check the tab in the Browser pane.

- [ ] **Step 4: Commit**

```bash
git add web && git commit -m "feat(web): user management tab"
```

---

### Task 9: Web, Reports

**Files:**
- Create: `web/src/pages/Reports.jsx`, `ReportView.jsx`, `Reports.test.jsx`
- Modify: `web/src/App.jsx` (remove `reports` from `SECTIONS`; add routes `reports` and `reports/:name`), `web/src/theme.css` (print rules)

- [ ] **Step 1: Write the failing tests:** `/reports` lists the reports from `GET /reports` as a grid of tiles (title only, linked to `/reports/:name`); `/reports/daily-sales` fetches `GET /reports/daily-sales?from=...&to=...`, renders a header cell per column and a row per record, formats `money` with `money()`, `date` with `shortDate()`, and shows the totals row in a `<tfoot>`; changing the From date re-fetches; "Export Excel" calls `download('/reports/daily-sales?format=xlsx&from=..&to=..', 'daily-sales.xlsx')`; "Print" calls `window.print`; a report with no rows shows "No records for this period."; a report with `usesRange: false` shows no date inputs; the `cash-bank-ledger` report shows an Account select (from `GET /accounts`) and does not fetch until one is chosen.

- [ ] **Step 2: Implement `ReportView`.** Controls bar (`.no-print`): From, To (default to the first of the month and today, in local time, using the same `today()` helper as `Expenses.jsx`), report-specific filters (Account for the ledger, Trainer for trainer-commission from `GET /trainers`, Head for expense-summary from `GET /expenses/heads`, Status for member-list), then the Export and Print buttons. Below: `<h1>` title, a subtitle `shortDate(from) to shortDate(to)` when the report uses a range and "As of {today}" otherwise, then one `.table-wrap` table. Columns of type `money` and `int` get the `num` class. Print uses the existing `.no-print` rules; add `@media print` rules so the table fills the page, borders are black and the gym name from settings prints above the title (load it with `useGym`, Task 10).

- [ ] **Step 3: Run** `npm test -w web`, build, and in the Browser pane open each report, confirm the numbers match the Fees and Expenses pages for the same period, export one workbook and open it, and use the print preview.

- [ ] **Step 4: Commit**

```bash
git add web && git commit -m "feat(web): reports page with filters, Excel export and print"
```

---

### Task 10: Web, Dashboard, Trainer detail and receipt gym details

**Files:**
- Create: `web/src/hooks/useGym.js`, `web/src/pages/TrainerDetail.jsx`, `TrainerDetail.test.jsx`, `Dashboard.test.jsx`
- Modify: `web/src/pages/Dashboard.jsx`, `Trainers.jsx`, `Receipt.jsx`, `App.jsx`, `theme.css`

- [ ] **Step 1: `useGym.js`:** fetches `GET /settings` once per page mount and returns `{ name, address, phone, footer, logo }` with the defaults while loading. The receipt and report print header use it.

- [ ] **Step 2: Receipt.** Replace the hard-coded "Rock Fitness" heading with `gym.name`, show the logo (`<img alt="">` only when set), the address and phone lines when set, and the footer text at the bottom. Update the existing receipt test if one asserts the old heading.

- [ ] **Step 3: Dashboard.** Write the test first: with a staff payload the page shows four stat cards (Collected today, New members, Due now, Expiring soon) and no money-balance cards; with an owner payload it also shows Cash in hand (the lead card), In banks, Spent today and Net this month. Recent payments list links each row to `/fees/receipt/:id`. Quick links row: Add member, Collect fees, Add expense (owner and staff both). Loading and error states match the other pages. Use `className="stat-strip stat-board"` for the figures so they are not cramped; the existing board CSS handles the wrapping. Remove the "Live figures arrive..." placeholder.

- [ ] **Step 4: Trainer detail.** Route `trainers/:id`. Shows the trainer's name and phone, a stat board (Commission this month, Members, Collected this month), a "Members" table, and a "Commission history" table with a From/To filter that re-fetches `GET /trainers/:id/commission`. In `Trainers.jsx` add a Commission column (`commissionMonth`, formatted with `money`) and make the name a link to the detail page. Tests: detail page renders both tables from a mocked response; the Trainers list shows the commission figure.

- [ ] **Step 5: Run** `npm test -w web`, build, and look at Dashboard, Trainers, a trainer detail and a receipt in the Browser pane at 1280px and 375px widths as both owner and staff.

- [ ] **Step 6: Commit**

```bash
git add web && git commit -m "feat(web): live dashboard, trainer detail page and receipt gym details"
```

---

### Task 11: Final verification, review and log

- [ ] **Step 1:** `npm test -w api`, `npm test -w web`, `npm run build -w web` all pass. Count the tests and note the totals.
- [ ] **Step 2:** Walk the whole flow in the running app as owner and then staff: change a setting and see it on a receipt, create a staff user and log in as them, disable them and confirm the session ends, collect a fee, then confirm the dashboard, daily-sales report, trainer commission page and cash ledger all show the same amount.
- [ ] **Step 3:** Dispatch a fresh reviewer subagent over the whole Plan 4 diff (`git diff <base>..HEAD`) for correctness, role leaks (a staff token must never reach a financial figure or owner route) and test gaps. Fix findings with a fix subagent; re-run all suites.
- [ ] **Step 4:** Add a "Plan 4 built" entry to `04 Development/Plan 1 Progress Log.md` (what shipped, test counts, deferred items unchanged) and commit.
- [ ] **Step 5:** Merge to `master` the same way as Plan 3 (`--no-ff`), log the merge, and leave the branch for deletion.

---

## Self-review against the spec

- Spec section 7 pages: Dashboard (Task 10), Trainers with commission this month and `/trainers/:id` (Tasks 5, 10), Reports with date filters, Print, Export (Tasks 3, 4, 9), Settings with users, gym details and logo, lifecycle rules, receipt format (Tasks 1, 7, 8). Section 7.1 user rules (add, reset password, disable, change role) are Tasks 2 and 8.
- Spec section 8 reports: daily sales, dues, expiring fees, trainer commission, member list, cash/bank ledger, expense summary are Tasks 3 and 4. Excel and print are Tasks 3 and 9.
- Spec section 6 "owner views the full dashboard and financial reports": role split in the scope notes and Tasks 3, 4 and 6, tested for staff.
- Spec section 4 "reports are read-only and may join across tables": reports run SELECTs only and write nothing.
- No migration is needed because every figure derives from tables that exist.
- Names used across tasks: `commissionMonth`, `dashboardFor`, `runReport`, `listReports`, `toWorkbookBuffer`, `download`, `useGym`, `updateSettings`, `settingsPatchSchema`, `updateUser`, `resetPassword`, error codes `SELF_CHANGE`, `LAST_OWNER`, `INVALID_RANGE`, `ACCOUNT_REQUIRED`.
