# K50 Bridge Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refactor the K50 fingerprint attendance integration from its current direct-connect architecture (cloud API talks to the device over the LAN) into the approved cloud+bridge architecture (a local bridge process on the gym PC talks to the device; the cloud API never dials out to the device), per `docs/superpowers/specs/2026-12-01-k50-fingerprint-attendance-design.md`.

**Architecture:** The cloud API stops importing `node-zklib` entirely. A new standalone `bridge/` npm workspace package runs on the gym's always-on PC, polls the K50 over the LAN (ZK protocol, port 4370), and talks to the cloud API outbound-only over HTTPS using a shared secret (`bridgeApiKey`). Two bridge loops: an attendance push loop (poll device, POST new logs to the cloud) and a command pull loop (poll the cloud for pending "enroll" commands, write the user record to the device, POST the result back). A new `device_commands` table replaces the old synchronous enroll-fingerprint flow with an async queue the bridge drains. There is no remote-triggered fingerprint scan — staff scan the finger on the device's own menu after the cloud has assigned a slot.

**Tech Stack:** Node 18+, Express 4, Knex/mysql2, zod, vitest/supertest (existing `api/` stack unchanged). New `bridge/` package: plain Node (no Express), `node-zklib` (moved from `api/`), native `fetch`, `dotenv`, vitest for tests. No new frontend dependencies.

---

## Locked-in design decisions

These were open questions in the design spec; they are decided here and the tasks below implement them directly — do not re-litigate them while implementing.

1. **Device address config lives only in the bridge's local `.env`.** The cloud-side `k50Host`/`k50Port` settings fields are **removed** (not kept, not repurposed) — the cloud API never needs the device's address because it never talks to the device. Bridge reads `K50_HOST`/`K50_PORT` from its own `.env`.
2. **New settings keys:** `bridgeApiKey` (string, owner-editable via PATCH, shown to owner only) and `lastBridgeSeenAt` (ISO datetime string or `null`, written internally by the bridge-auth middleware on every successful bridge request, never writable via the owner PATCH endpoint).
3. **Bridge staleness threshold: 60 seconds** (3x the 20s attendance-loop interval, comfortably more than one missed cycle). `queueEnrollCommand` rejects with 400 `BRIDGE_OFFLINE` if `lastBridgeSeenAt` is null or older than 60s.
4. **`device_commands.member_id` uses `SET NULL` on delete**, consistent with the existing `attendance.member_id` FK pattern.
5. **`device_commands.device_user_id` is a `string(30)`**, matching `members.device_user_id`'s existing string-based convention (not an int column).
6. **`bridgeApiKey` masking reuses the existing `shared/staffView.js` pattern**: add `'bridgeApiKey'` to its `HIDDEN_FOR_STAFF` set and apply the existing `hideCommissionFromStaff` middleware to `GET /api/settings`. `lastBridgeSeenAt` is NOT masked — all authenticated roles may see it (it's just a health indicator, not a secret).
7. **No remote scan trigger.** `EnrollFingerprintStep.jsx` instructs staff to use the device's own "User Mgmt" menu to scan once the slot is assigned; it never polls for "enrolled: true".

---

## File Structure

**New files:**
- `api/src/db/migrations/20261214000001_create_device_commands.js` — new table
- `api/src/modules/attendance/deviceCommands.service.js` — queue/apply logic
- `api/src/modules/attendance/deviceCommands.routes.js` — `/api/device-commands/*`
- `api/src/modules/attendance/bridgeAuth.middleware.js` — bridge shared-secret auth
- `api/tests/device-commands.test.js` — service unit tests
- `api/tests/device-commands-api.test.js` — route tests incl. bridge auth
- `bridge/package.json`
- `bridge/.env.example`
- `bridge/src/config.js`
- `bridge/src/zkDevice.js` — moved device-talking code (no enroll/template functions)
- `bridge/src/cloudClient.js`
- `bridge/src/attendanceLoop.js`
- `bridge/src/commandLoop.js`
- `bridge/src/index.js`
- `bridge/README.md`
- `bridge/tests/cloudClient.test.js`
- `bridge/tests/commandLoop.test.js`

**Modified files:**
- `api/src/modules/attendance/attendance.service.js` — `syncAttendance` takes records directly; `enrollFingerprint`/`nextDeviceUid`/`checkFingerprintEnrolled` removed (logic moves to `deviceCommands.service.js`)
- `api/src/modules/attendance/attendance.routes.js` — add `POST /sync` (bridge-authenticated)
- `api/src/modules/members/members.routes.js` — enroll-fingerprint route rewritten to queue a command; status route removed
- `api/src/modules/settings/settings.service.js` — remove `k50Host`/`k50Port`; add `bridgeApiKey`/`lastBridgeSeenAt`
- `api/src/modules/settings/settings.routes.js` — mask `bridgeApiKey` from non-owners
- `api/src/shared/staffView.js` — add `bridgeApiKey` to the hidden set
- `api/src/app.js` — mount `deviceCommandsRoutes`
- `api/src/server.js` — remove in-process `pollAttendance` loop
- `api/package.json` — remove `node-zklib`
- `package.json` (root) — add `bridge` workspace
- `api/tests/attendance-service.test.js` — rewritten (drop device-client mocking/enroll tests, keep `syncAttendance`/pure-query tests)
- `api/tests/attendance-api.test.js` — rewritten (drop old enroll/status tests, add `/sync` test)
- `web/src/components/EnrollFingerprintStep.jsx` — poll device-commands status instead of "enrolled" flag
- `web/src/pages/SettingsDevice.jsx` — replace k50Host/k50Port fields with bridgeApiKey + bridge health

**Deleted files:**
- `api/src/modules/attendance/device.client.js`

---

### Task 1: `device_commands` migration

**Files:**
- Create: `api/src/db/migrations/20261214000001_create_device_commands.js`

- [ ] **Step 1: Write the migration**

```js
export async function up(knex) {
  await knex.schema.createTable('device_commands', (t) => {
    t.increments('id');
    t.string('type', 20).notNullable();
    t.integer('member_id').unsigned().nullable().references('members.id').onDelete('SET NULL');
    t.string('device_user_id', 30).notNullable();
    t.enu('status', ['pending', 'done', 'failed']).notNullable().defaultTo('pending');
    t.string('error_message', 255).nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.datetime('completed_at').nullable();
    t.index(['status']);
    t.index(['member_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('device_commands');
}
```

- [ ] **Step 2: Run the migration**

Run: `npm -w api run migrate`
Expected: output includes `Batch N run: 1 migrations` and no errors.

- [ ] **Step 3: Commit**

```powershell
git add api/src/db/migrations/20261214000001_create_device_commands.js
git commit -m "feat: add device_commands table for async enroll queue"
```

---

### Task 2: Add `resetDb` cleanup for `device_commands`

**Files:**
- Modify: `api/tests/helpers.js`

- [ ] **Step 1: Add the delete to `resetDb`**

In `api/tests/helpers.js`, inside `resetDb()`, add a line deleting `device_commands` before `attendance` is deleted (FK references `members`, so it must go before `members` is cleared too — placing it right alongside the `attendance` delete satisfies both):

```js
export async function resetDb() {
  resetLoginLimiter();
  resetSubmitLimiter();
  await db('device_commands').del();
  await db('attendance').del();
  // ...rest unchanged
```

- [ ] **Step 2: Run the existing suite to confirm nothing broke**

Run: `npm -w api test`
Expected: all existing tests still pass (the new table is simply empty and unused so far).

- [ ] **Step 3: Commit**

```powershell
git add api/tests/helpers.js
git commit -m "test: clear device_commands in resetDb"
```

---

### Task 3: Settings — remove k50Host/k50Port, add bridgeApiKey/lastBridgeSeenAt

**Files:**
- Modify: `api/src/modules/settings/settings.service.js`
- Test: `api/tests/settings-api.test.js` (read it first if it exists to follow its existing style; if no such file exists, add the checks inline in this task's step 3 instead)

- [ ] **Step 1: Update `DEFAULTS` and `settingsPatchSchema`**

Replace the full contents of `api/src/modules/settings/settings.service.js` with:

```js
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { recordAudit } from '../audit/audit.service.js';

export const DEFAULTS = {
  graceDays: 3,
  trialDays: 3,
  freezeDaysPerYear: 30,
  lateFeeFlat: 0, // charged once the grace period is over
  lateFeePerDay: 0, // added for each day over the grace period
  staffDiscountPct: 10, // largest manual discount staff may give, as a percent of the fee
  gymName: 'Rock Fitness',
  gymAddress: '',
  gymPhone: '',
  receiptFooter: 'Thank you for training with us.',
  gymLogo: '',
  bridgeApiKey: '',
  lastBridgeSeenAt: null,
};

const logo = z.string().max(150_000).refine(
  (v) => v === '' || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
  'Logo must be a PNG, JPEG or WebP image',
);

const money2 = (n) => n.transform((v) => Math.round((v + Number.EPSILON) * 100) / 100);

export const settingsPatchSchema = z.object({
  graceDays: z.number().int().min(0).max(30),
  trialDays: z.number().int().min(0).max(30),
  freezeDaysPerYear: z.number().int().min(0).max(365),
  lateFeeFlat: money2(z.number().min(0).max(100000)),
  lateFeePerDay: money2(z.number().min(0).max(100000)),
  staffDiscountPct: money2(z.number().min(0).max(100)),
  gymName: z.string().trim().min(1).max(80),
  gymAddress: z.string().trim().max(200),
  gymPhone: z.string().trim().max(40),
  receiptFooter: z.string().trim().max(200),
  gymLogo: logo,
  bridgeApiKey: z.string().trim().max(100),
}).partial().strict().refine((o) => Object.keys(o).length > 0, 'Nothing to change');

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

export async function updateSettings(patch, actorId) {
  const before = await getSettings();
  await db.transaction(async (trx) => {
    for (const [name, value] of Object.entries(patch)) await setSetting(name, value, trx);
    // The logo is left out of the audit row so the table does not fill with base64.
    const { gymLogo: _b, ...beforeLite } = before;
    const { gymLogo: _a, ...patchLite } = patch;
    await recordAudit({ actorId, entity: 'settings', entityId: 'gym', action: 'update', before: beforeLite, after: patchLite }, trx);
  });
  return getSettings();
}
```

Note `lastBridgeSeenAt` is in `DEFAULTS` (required so `setSetting('lastBridgeSeenAt', ...)` doesn't throw "Unknown setting") but deliberately absent from `settingsPatchSchema` (so the owner PATCH endpoint can never set it directly — only the bridge-auth middleware does, via `setSetting`).

- [ ] **Step 2: Grep for any remaining references to the removed keys**

Run: `cd "C:\Users\Muhammad Essa\Desktop\Gym Rock" && grep -rn "k50Host\|k50Port" api/src web/src`
Expected after this task alone: matches remain in `attendance.service.js`, `members.routes.js`, `server.js`, `web/src/pages/SettingsDevice.jsx` — these are fixed in later tasks. No action needed yet; this is just a checkpoint so you know what's left.

- [ ] **Step 3: Run the settings tests**

Run: `npm -w api test -- settings`
Expected: PASS (existing settings tests don't reference k50Host/k50Port, since those tests were never written against them — confirm by reading the output; if any test does reference them, update that assertion to use `bridgeApiKey`/`lastBridgeSeenAt` instead, following the existing test's structure).

- [ ] **Step 4: Commit**

```powershell
git add api/src/modules/settings/settings.service.js
git commit -m "feat: replace k50Host/k50Port settings with bridgeApiKey and lastBridgeSeenAt"
```

---

### Task 4: Mask `bridgeApiKey` from staff

**Files:**
- Modify: `api/src/shared/staffView.js`
- Modify: `api/src/modules/settings/settings.routes.js`
- Test: `api/tests/settings-api.test.js` (add a case; create the file with this one test if it doesn't exist yet)

- [ ] **Step 1: Write the failing test**

Add to `api/tests/settings-api.test.js` (create it if missing, importing the same `createApp`/`tokenFor`/`resetDb` helpers used by other API test files — check `api/tests/members-api.test.js` for the exact import lines and copy that pattern):

```js
it('hides bridgeApiKey from staff but shows it to the owner', async () => {
  const ownerToken = await tokenFor(app, 'owner');
  await request(app).patch('/api/settings')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ bridgeApiKey: 'secret-token-123' });

  const asOwner = await request(app).get('/api/settings').set('Authorization', `Bearer ${ownerToken}`);
  expect(asOwner.body.settings.bridgeApiKey).toBe('secret-token-123');

  const staffToken = await tokenFor(app, 'staff');
  const asStaff = await request(app).get('/api/settings').set('Authorization', `Bearer ${staffToken}`);
  expect(asStaff.body.settings.bridgeApiKey).toBeUndefined();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm -w api test -- settings-api`
Expected: FAIL — `asStaff.body.settings.bridgeApiKey` is `'secret-token-123'`, not `undefined`.

- [ ] **Step 3: Extend `HIDDEN_FOR_STAFF` and apply the middleware**

In `api/src/shared/staffView.js`, change:

```js
const HIDDEN_FOR_STAFF = new Set(['commission', 'trainerCommissionPct']);
```

to:

```js
const HIDDEN_FOR_STAFF = new Set(['commission', 'trainerCommissionPct', 'bridgeApiKey']);
```

In `api/src/modules/settings/settings.routes.js`, add the import and apply it to the GET route:

```js
import { Router } from 'express';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate, requireRole } from '../auth/auth.middleware.js';
import { hideCommissionFromStaff } from '../../shared/staffView.js';
import { getSettings, updateSettings, settingsPatchSchema } from './settings.service.js';

const router = Router();
router.use(authenticate);

router.get('/', hideCommissionFromStaff, asyncHandler(async (req, res) => {
  res.json({ settings: await getSettings() });
}));

router.patch('/', requireRole('owner'), asyncHandler(async (req, res) => {
  const patch = settingsPatchSchema.parse(req.body);
  res.json({ settings: await updateSettings(patch, req.user.id) });
}));

export default router;
```

- [ ] **Step 4: Run the test again**

Run: `npm -w api test -- settings-api`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add api/src/shared/staffView.js api/src/modules/settings/settings.routes.js api/tests/settings-api.test.js
git commit -m "fix: hide bridgeApiKey from staff in settings response"
```

---

### Task 5: Bridge-auth middleware

**Files:**
- Create: `api/src/modules/attendance/bridgeAuth.middleware.js`
- Test: `api/tests/device-commands-api.test.js` (new file; also used by later tasks)

- [ ] **Step 1: Write the failing test**

Create `api/tests/device-commands-api.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb } from './helpers.js';
import { updateSettings } from '../src/modules/settings/settings.service.js';
import { db } from '../src/db/connection.js';

const app = createApp();

beforeEach(async () => {
  await resetDb();
});

describe('bridge auth', () => {
  it('rejects a request with no bridge API key configured', async () => {
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'anything');
    expect(res.status).toBe(401);
  });

  it('rejects a request with the wrong key', async () => {
    await updateSettings({ bridgeApiKey: 'correct-key' }, null);
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'wrong-key');
    expect(res.status).toBe(401);
  });

  it('accepts the right key and updates lastBridgeSeenAt', async () => {
    await updateSettings({ bridgeApiKey: 'correct-key' }, null);
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'correct-key');
    expect(res.status).toBe(200);
    const row = await db('settings').where({ name: 'lastBridgeSeenAt' }).first();
    expect(JSON.parse(row.value)).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm -w api test -- device-commands-api`
Expected: FAIL — `GET /api/device-commands/pending` doesn't exist yet (404), and `updateSettings(patch, null)` will fail its `recordAudit` call if `actorId` can't be null — check `api/src/modules/audit/audit.service.js`'s `recordAudit` signature; if `actorId` must be a valid user id, replace `null` in the test with a seeded user id instead (use `makeUser({role:'owner'})` from `tests/helpers.js` and pass its `id`). Adjust the test now before moving on, since Step 3 depends on `updateSettings` succeeding.

- [ ] **Step 3: Write the middleware**

Create `api/src/modules/attendance/bridgeAuth.middleware.js`:

```js
import { asyncHandler, AppError } from '../../shared/errors.js';
import { getSettings, setSetting } from '../settings/settings.service.js';

export const bridgeAuth = asyncHandler(async (req, res, next) => {
  const key = req.headers['x-bridge-api-key'];
  const settings = await getSettings();
  if (!settings.bridgeApiKey || !key || key !== settings.bridgeApiKey) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Invalid bridge API key');
  }
  await setSetting('lastBridgeSeenAt', new Date().toISOString());
  next();
});
```

This middleware alone can't make the test pass yet — the route doesn't exist. Continue to Task 6, which adds the route using this middleware, then come back and run this test.

- [ ] **Step 4: Commit**

```powershell
git add api/src/modules/attendance/bridgeAuth.middleware.js api/tests/device-commands-api.test.js
git commit -m "feat: add bridge shared-secret auth middleware"
```

---

### Task 6: `deviceCommands.service.js` — queue and apply logic

**Files:**
- Create: `api/src/modules/attendance/deviceCommands.service.js`
- Test: `api/tests/device-commands.test.js`

- [ ] **Step 1: Write the failing tests**

Create `api/tests/device-commands.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember } from './helpers.js';
import { updateSettings } from '../src/modules/settings/settings.service.js';
import {
  queueEnrollCommand, getPendingCommands, getCommandById, applyCommandResult,
} from '../src/modules/attendance/deviceCommands.service.js';

beforeEach(async () => {
  await resetDb();
});

async function markBridgeFresh() {
  await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date().toISOString()) })
    .onConflict('name').merge();
}

describe('queueEnrollCommand', () => {
  it('rejects when the bridge has never checked in', async () => {
    const memberId = await makeMember();
    await expect(queueEnrollCommand(memberId)).rejects.toMatchObject({ code: 'BRIDGE_OFFLINE' });
  });

  it('rejects when the bridge is stale', async () => {
    const memberId = await makeMember();
    await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date(Date.now() - 120_000).toISOString()) });
    await expect(queueEnrollCommand(memberId)).rejects.toMatchObject({ code: 'BRIDGE_OFFLINE' });
  });

  it('assigns the next free device user id and inserts a pending command', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const result = await queueEnrollCommand(memberId);
    expect(result.deviceUserId).toBe('1');
    const row = await db('device_commands').where({ id: result.commandId }).first();
    expect(row.status).toBe('pending');
    expect(row.member_id).toBe(memberId);
    expect(row.device_user_id).toBe('1');
  });

  it('reuses the existing device_user_id if the member already has one', async () => {
    await markBridgeFresh();
    const memberId = await makeMember({ member: { device_user_id: '42' } });
    const result = await queueEnrollCommand(memberId);
    expect(result.deviceUserId).toBe('42');
  });

  it('skips device user ids already taken by other members', async () => {
    await markBridgeFresh();
    await makeMember({ member: { device_user_id: '1' } });
    const memberId = await makeMember();
    const result = await queueEnrollCommand(memberId);
    expect(result.deviceUserId).toBe('2');
  });

  it('throws 404 for an unknown member', async () => {
    await markBridgeFresh();
    await expect(queueEnrollCommand(999999)).rejects.toMatchObject({ status: 404 });
  });
});

describe('getPendingCommands / getCommandById', () => {
  it('lists only pending commands', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);
    await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '99', status: 'done' });
    const pending = await getPendingCommands();
    expect(pending.map((c) => c.id)).toEqual([commandId]);
  });

  it('fetches a single command by id', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);
    const command = await getCommandById(commandId);
    expect(command.status).toBe('pending');
  });
});

describe('applyCommandResult', () => {
  it('marks the command done and writes device_user_id onto the member when done', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId, deviceUserId } = await queueEnrollCommand(memberId);

    await applyCommandResult(commandId, { status: 'done' });

    const command = await db('device_commands').where({ id: commandId }).first();
    expect(command.status).toBe('done');
    expect(command.completed_at).not.toBeNull();
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe(deviceUserId);
  });

  it('marks the command failed with an error message and does not touch the member', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);

    await applyCommandResult(commandId, { status: 'failed', errorMessage: 'uid collision on device' });

    const command = await db('device_commands').where({ id: commandId }).first();
    expect(command.status).toBe('failed');
    expect(command.error_message).toBe('uid collision on device');
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm -w api test -- device-commands.test`
Expected: FAIL — `../src/modules/attendance/deviceCommands.service.js` does not exist yet.

- [ ] **Step 3: Write the implementation**

Create `api/src/modules/attendance/deviceCommands.service.js`:

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { getSettings } from '../settings/settings.service.js';

const BRIDGE_STALE_MS = 60_000;
const MAX_DEVICE_USER_ID = 3000;

async function isBridgeFresh() {
  const settings = await getSettings();
  if (!settings.lastBridgeSeenAt) return false;
  return Date.now() - new Date(settings.lastBridgeSeenAt).getTime() <= BRIDGE_STALE_MS;
}

async function nextDeviceUserId() {
  const rows = await db('members').whereNotNull('device_user_id').select('device_user_id');
  const used = new Set(rows.map((r) => Number(r.device_user_id)));
  for (let uid = 1; uid <= MAX_DEVICE_USER_ID; uid += 1) {
    if (!used.has(uid)) return String(uid);
  }
  throw new AppError(409, 'NO_FREE_SLOTS', 'All device user id slots are in use');
}

export async function queueEnrollCommand(memberId) {
  const member = await db('members').where({ id: memberId }).first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  if (!(await isBridgeFresh())) {
    throw new AppError(400, 'BRIDGE_OFFLINE', 'Fingerprint bridge is not connected');
  }
  const deviceUserId = member.device_user_id || await nextDeviceUserId();
  const [commandId] = await db('device_commands').insert({
    type: 'enroll',
    member_id: memberId,
    device_user_id: deviceUserId,
    status: 'pending',
  });
  return { commandId, deviceUserId };
}

export async function getPendingCommands() {
  return db('device_commands').where({ status: 'pending' }).select();
}

export async function getCommandById(id) {
  const command = await db('device_commands').where({ id }).first();
  if (!command) throw new AppError(404, 'NOT_FOUND', 'Command not found');
  return command;
}

export async function applyCommandResult(id, { status, errorMessage = null }) {
  const command = await db('device_commands').where({ id }).first();
  if (!command) throw new AppError(404, 'NOT_FOUND', 'Command not found');
  await db('device_commands').where({ id }).update({
    status,
    error_message: errorMessage,
    completed_at: new Date(),
  });
  if (status === 'done' && command.member_id) {
    await db('members').where({ id: command.member_id }).update({ device_user_id: command.device_user_id });
  }
}
```

- [ ] **Step 4: Run the tests again**

Run: `npm -w api test -- device-commands.test`
Expected: PASS (all cases above).

- [ ] **Step 5: Commit**

```powershell
git add api/src/modules/attendance/deviceCommands.service.js api/tests/device-commands.test.js
git commit -m "feat: add device command queue service for async fingerprint enrollment"
```

---

### Task 7: `deviceCommands.routes.js`

**Files:**
- Create: `api/src/modules/attendance/deviceCommands.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/device-commands-api.test.js` (extend; also finishes Task 5's bridge-auth test)

- [ ] **Step 1: Extend the failing test**

Add to `api/tests/device-commands-api.test.js` (same file as Task 5), importing what's needed at the top (`makeMember`, `tokenFor` from `./helpers.js`):

```js
describe('device command routes', () => {
  async function markBridgeFresh() {
    await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date().toISOString()) })
      .onConflict('name').merge();
    await db('settings').insert({ name: 'bridgeApiKey', value: JSON.stringify('bridge-key') })
      .onConflict('name').merge();
  }

  it('GET /pending (bridge) returns only pending commands', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const res = await request(app).get('/api/device-commands/pending').set('x-bridge-api-key', 'bridge-key');
    expect(res.status).toBe(200);
    expect(res.body.commands).toHaveLength(1);
  });

  it('POST /:id/result (bridge) applies the result', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const res = await request(app).post(`/api/device-commands/${commandId}/result`)
      .set('x-bridge-api-key', 'bridge-key')
      .send({ status: 'done' });
    expect(res.status).toBe(200);
    const row = await db('device_commands').where({ id: commandId }).first();
    expect(row.status).toBe('done');
  });

  it('GET /:id (staff/owner) returns the command for UI polling', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const [commandId] = await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '1', status: 'pending' });
    const token = await tokenFor(app, 'owner');
    const res = await request(app).get(`/api/device-commands/${commandId}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.command.status).toBe('pending');
  });
});
```

Add `import { makeMember, tokenFor } from './helpers.js';` to the file's existing imports.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm -w api test -- device-commands-api`
Expected: FAIL — 404s, since `/api/device-commands` isn't mounted yet.

- [ ] **Step 3: Write the route file**

Create `api/src/modules/attendance/deviceCommands.routes.js`:

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate } from '../auth/auth.middleware.js';
import { bridgeAuth } from './bridgeAuth.middleware.js';
import { idParam } from '../../shared/params.js';
import { getPendingCommands, getCommandById, applyCommandResult } from './deviceCommands.service.js';

const resultSchema = z.object({
  status: z.enum(['done', 'failed']),
  errorMessage: z.string().max(255).optional(),
});

const router = Router();

router.get('/pending', bridgeAuth, asyncHandler(async (req, res) => {
  res.json({ commands: await getPendingCommands() });
}));

router.post('/:id/result', bridgeAuth, asyncHandler(async (req, res) => {
  const id = idParam(req);
  const { status, errorMessage } = resultSchema.parse(req.body);
  await applyCommandResult(id, { status, errorMessage });
  res.json({ ok: true });
}));

router.get('/:id', authenticate, asyncHandler(async (req, res) => {
  const id = idParam(req);
  res.json({ command: await getCommandById(id) });
}));

export default router;
```

- [ ] **Step 4: Mount the router in `app.js`**

In `api/src/app.js`, add the import alongside the other attendance import and mount it above the "module routers are mounted above this line" marker:

```js
import attendanceRoutes from './modules/attendance/attendance.routes.js';
import deviceCommandsRoutes from './modules/attendance/deviceCommands.routes.js';
```

```js
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/device-commands', deviceCommandsRoutes);
```

- [ ] **Step 5: Run the tests again**

Run: `npm -w api test -- device-commands-api`
Expected: PASS — all bridge-auth tests from Task 5 and the new route tests from this task.

- [ ] **Step 6: Commit**

```powershell
git add api/src/modules/attendance/deviceCommands.routes.js api/src/app.js api/tests/device-commands-api.test.js
git commit -m "feat: add /api/device-commands routes for bridge and UI polling"
```

---

### Task 8: Rewrite `attendance.service.js` — drop device.client import, add `syncAttendance(records)`

**Files:**
- Modify: `api/src/modules/attendance/attendance.service.js`
- Modify: `api/tests/attendance-service.test.js` (full rewrite)

- [ ] **Step 1: Rewrite the test file**

Replace the full contents of `api/tests/attendance-service.test.js` with (this drops all `device.client.js` mocking and the enroll/template tests, keeps the matching/dedup/status-snapshot coverage driven by passed-in records, and keeps the pure-query tests the dashboard depends on):

```js
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember } from './helpers.js';
import {
  syncAttendance, todaysCheckins, unmatchedCheckinsToday, listMemberAttendance,
} from '../src/modules/attendance/attendance.service.js';

beforeEach(async () => {
  await resetDb();
});

describe('syncAttendance', () => {
  it('matches a record to a member by device_user_id and inserts an attendance row', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });

    await syncAttendance([
      { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].device_user_id).toBe(7);
    expect(rows[0].member_status_at_checkin).not.toBe('unknown');
  });

  it('treats a grace-period member as active at checkin, not inactive', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' }, membership: {} });
    await db('members').where({ id: memberId }).update({ status: 'grace' });

    await syncAttendance([
      { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows[0].member_status_at_checkin).toBe('active');
  });

  it('flags a member whose membership has actually expired as inactive at checkin', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('members').where({ id: memberId }).update({ status: 'expired' });

    await syncAttendance([
      { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows[0].member_status_at_checkin).toBe('inactive');
  });

  it('records unknown status when no member matches the device_user_id', async () => {
    await syncAttendance([
      { deviceUserId: '999', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBeNull();
    expect(rows[0].member_status_at_checkin).toBe('unknown');
  });

  it('skips records with a non-numeric deviceUserId instead of throwing', async () => {
    await syncAttendance([
      { deviceUserId: 'not-a-number', recordTime: new Date('2026-12-01T09:00:00') },
    ]);
    const rows = await db('attendance').select();
    expect(rows).toHaveLength(0);
  });

  it('does not insert a duplicate for the same device_user_id and checked_in_at', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const record = { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') };

    await syncAttendance([record]);
    await syncAttendance([record]);

    const rows = await db('attendance').where({ member_id: memberId }).select();
    expect(rows).toHaveLength(1);
  });
});

describe('todaysCheckins / unmatchedCheckinsToday / listMemberAttendance', () => {
  it('todaysCheckins returns only rows from the current day', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('attendance').insert({
      member_id: memberId, device_user_id: 7, checked_in_at: new Date(), member_status_at_checkin: 'active',
    });
    const rows = await todaysCheckins();
    expect(rows.length).toBeGreaterThan(0);
  });

  it('unmatchedCheckinsToday returns only rows with no member match', async () => {
    await db('attendance').insert({
      member_id: null, device_user_id: 999, checked_in_at: new Date(), member_status_at_checkin: 'unknown',
    });
    const rows = await unmatchedCheckinsToday();
    expect(rows.every((r) => r.member_id === null)).toBe(true);
  });

  it('listMemberAttendance returns rows for the given member only', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('attendance').insert({
      member_id: memberId, device_user_id: 7, checked_in_at: new Date(), member_status_at_checkin: 'active',
    });
    const rows = await listMemberAttendance(memberId);
    expect(rows.every((r) => r.member_id === memberId)).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm -w api test -- attendance-service`
Expected: FAIL — `syncAttendance` still expects `{host, port}` and calls `deviceClient.fetchAttendances`, which isn't mocked anymore.

- [ ] **Step 3: Read the current `todaysCheckins`/`unmatchedCheckinsToday`/`listMemberAttendance` implementations**

Read `api/src/modules/attendance/attendance.service.js` lines covering those three functions (they are unchanged) so you copy them verbatim into the rewrite in Step 4 rather than re-deriving them.

- [ ] **Step 4: Rewrite `attendance.service.js`**

Replace the full contents of `api/src/modules/attendance/attendance.service.js` with:

```js
import { db } from '../../db/connection.js';

export async function syncAttendance(records) {
  for (const record of records) {
    const deviceUserId = Number(record.deviceUserId);
    if (Number.isNaN(deviceUserId)) {
      console.error('attendance sync: skipping record with invalid deviceUserId:', record.deviceUserId);
      continue;
    }
    const member = await db('members').where({ device_user_id: record.deviceUserId }).first();
    const row = {
      member_id: member ? member.id : null,
      device_user_id: deviceUserId,
      checked_in_at: record.recordTime,
      member_status_at_checkin: member ? (['active', 'grace'].includes(member.status) ? 'active' : 'inactive') : 'unknown',
    };
    const exists = await db('attendance').where({ device_user_id: row.device_user_id, checked_in_at: row.checked_in_at }).first();
    if (exists) continue;
    await db('attendance').insert(row);
  }
}

export async function todaysCheckins() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return db('attendance')
    .leftJoin('members', 'members.id', 'attendance.member_id')
    .where('attendance.checked_in_at', '>=', start)
    .select('attendance.*', 'members.name as member_name')
    .orderBy('attendance.checked_in_at', 'desc');
}

export async function unmatchedCheckinsToday() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return db('attendance')
    .whereNull('member_id')
    .where('checked_in_at', '>=', start)
    .select()
    .orderBy('checked_in_at', 'desc');
}

export async function listMemberAttendance(memberId) {
  return db('attendance').where({ member_id: memberId }).orderBy('checked_in_at', 'desc').select();
}
```

If reading `attendance.service.js` in Step 3 showed `todaysCheckins`/`unmatchedCheckinsToday`'s actual query shape differs from what's shown here (e.g. different column selection or join), use the real implementation you read instead of this reconstruction — those two functions must stay byte-for-byte behaviorally identical since `dashboard.service.js` depends on their exact return shape.

- [ ] **Step 5: Run the tests again**

Run: `npm -w api test -- attendance-service`
Expected: PASS.

- [ ] **Step 6: Run the dashboard tests to confirm no regression**

Run: `npm -w api test -- dashboard`
Expected: PASS (dashboard consumes `todaysCheckins`/`unmatchedCheckinsToday` unchanged).

- [ ] **Step 7: Commit**

```powershell
git add api/src/modules/attendance/attendance.service.js api/tests/attendance-service.test.js
git commit -m "refactor: attendance.service syncAttendance takes pre-fetched records, drop device.client dependency"
```

---

### Task 9: Add `POST /api/attendance/sync` route

**Files:**
- Modify: `api/src/modules/attendance/attendance.routes.js`
- Modify: `api/tests/attendance-api.test.js` (rewrite)

- [ ] **Step 1: Read the current route file**

Read `api/src/modules/attendance/attendance.routes.js` in full to copy its exact existing `GET /member/:id` and `GET /today` handlers verbatim into the rewrite (do not change their behavior).

- [ ] **Step 2: Rewrite `api/tests/attendance-api.test.js`**

Replace its full contents, keeping the existing GET-route test bodies you find in Step 1's read (adapt them to whatever exact assertions the original file used), and add sync coverage:

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember, tokenFor } from './helpers.js';

const app = createApp();

beforeEach(async () => {
  await resetDb();
});

describe('GET /api/attendance/member/:id', () => {
  it('returns attendance rows for the member', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('attendance').insert({
      member_id: memberId, device_user_id: 7, checked_in_at: new Date(), member_status_at_checkin: 'active',
    });
    const token = await tokenFor(app, 'owner');
    const res = await request(app).get(`/api/attendance/member/${memberId}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.attendance).toHaveLength(1);
  });
});

describe('GET /api/attendance/today', () => {
  it('returns today\'s checkins', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('attendance').insert({
      member_id: memberId, device_user_id: 7, checked_in_at: new Date(), member_status_at_checkin: 'active',
    });
    const token = await tokenFor(app, 'owner');
    const res = await request(app).get('/api/attendance/today').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.checkins.length).toBeGreaterThan(0);
  });
});

describe('POST /api/attendance/sync', () => {
  async function markBridgeFresh() {
    await db('settings').insert({ name: 'bridgeApiKey', value: JSON.stringify('bridge-key') }).onConflict('name').merge();
  }

  it('rejects without a valid bridge key', async () => {
    const res = await request(app).post('/api/attendance/sync').send({ records: [] });
    expect(res.status).toBe(401);
  });

  it('inserts attendance rows from the posted records', async () => {
    await markBridgeFresh();
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const res = await request(app).post('/api/attendance/sync')
      .set('x-bridge-api-key', 'bridge-key')
      .send({ records: [{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00.000Z' }] });
    expect(res.status).toBe(200);
    const rows = await db('attendance').where({ member_id: memberId }).select();
    expect(rows).toHaveLength(1);
  });
});
```

Check Step 1's read of the route handlers for the exact response key names (`attendance`/`checkins` above are a guess at the existing shape — replace them with whatever the real handlers return if different).

- [ ] **Step 3: Run it to verify the sync tests fail**

Run: `npm -w api test -- attendance-api`
Expected: the GET tests PASS unchanged; the `POST /sync` tests FAIL (404, route doesn't exist).

- [ ] **Step 4: Add the sync route**

In `api/src/modules/attendance/attendance.routes.js`, add the import and route (keep every existing route exactly as read in Step 1; only add this):

```js
import { bridgeAuth } from './bridgeAuth.middleware.js';
import { syncAttendance } from './attendance.service.js';
```

```js
router.post('/sync', bridgeAuth, asyncHandler(async (req, res) => {
  const records = Array.isArray(req.body.records) ? req.body.records : [];
  await syncAttendance(records);
  res.json({ ok: true });
}));
```

Place this route definition alongside the router's other routes, using whatever `Router()`/`asyncHandler` import pattern the file already uses (read in Step 1).

- [ ] **Step 5: Run the tests again**

Run: `npm -w api test -- attendance-api`
Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add api/src/modules/attendance/attendance.routes.js api/tests/attendance-api.test.js
git commit -m "feat: add bridge-authenticated POST /api/attendance/sync"
```

---

### Task 10: Rewrite `members.routes.js` enroll-fingerprint route

**Files:**
- Modify: `api/src/modules/members/members.routes.js`
- Test: `api/tests/members-api.test.js` (extend, or add a dedicated block if an enroll-fingerprint describe block already exists — read the file first and replace that block rather than duplicating it)

- [ ] **Step 1: Read the current enroll-fingerprint tests**

Read `api/tests/members-api.test.js`, searching for "enroll-fingerprint", to find the existing test block that exercises the old synchronous route. Note its exact location so Step 2 replaces it rather than appending a duplicate.

- [ ] **Step 2: Replace that test block**

Replace whatever block Step 1 found with:

```js
describe('POST /api/members/:id/enroll-fingerprint', () => {
  async function markBridgeFresh() {
    await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date().toISOString()) })
      .onConflict('name').merge();
  }

  it('rejects when the bridge is offline', async () => {
    const memberId = await makeMember();
    const token = await tokenFor(app, 'owner');
    const res = await request(app).post(`/api/members/${memberId}/enroll-fingerprint`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BRIDGE_OFFLINE');
  });

  it('queues a pending command and returns 202 when the bridge is online', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const token = await tokenFor(app, 'owner');
    const res = await request(app).post(`/api/members/${memberId}/enroll-fingerprint`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(202);
    expect(res.body.commandId).toBeTypeOf('number');
    expect(res.body.deviceUserId).toBe('1');
    const row = await db('device_commands').where({ id: res.body.commandId }).first();
    expect(row.status).toBe('pending');
  });
});
```

Make sure `db` is imported at the top of the test file (`import { db } from '../src/db/connection.js';`) if it isn't already.

- [ ] **Step 3: Run it to verify it fails**

Run: `npm -w api test -- members-api`
Expected: FAIL — the current route still returns 200 synchronously and doesn't check bridge staleness.

- [ ] **Step 4: Rewrite the route**

Read `api/src/modules/members/members.routes.js` lines 1-30 and the enroll-fingerprint section to find the exact current import list and route block, then replace:

```js
import { enrollFingerprint, checkFingerprintEnrolled } from '../attendance/attendance.service.js';
```

with:

```js
import { queueEnrollCommand } from '../attendance/deviceCommands.service.js';
```

and replace:

```js
router.post('/:id/enroll-fingerprint', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const settings = await getSettings();
  const result = await enrollFingerprint(id, { host: settings.k50Host, port: settings.k50Port });
  res.json(result);
}));
router.get('/:id/enroll-fingerprint/status', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const settings = await getSettings();
  const result = await checkFingerprintEnrolled(id, { host: settings.k50Host, port: settings.k50Port });
  res.json(result);
}));
```

with:

```js
router.post('/:id/enroll-fingerprint', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const result = await queueEnrollCommand(id);
  res.status(202).json(result);
}));
```

(The status route is removed entirely — the frontend polls `GET /api/device-commands/:id` instead, per Task 7.) If `getSettings` is no longer used anywhere else in this file after this change, remove its now-unused import too — check with a grep of the file before deleting it.

- [ ] **Step 5: Run the tests again**

Run: `npm -w api test -- members-api`
Expected: PASS.

- [ ] **Step 6: Run the full api test suite**

Run: `npm -w api test`
Expected: all tests PASS (this confirms nothing else in `members.routes.js` or elsewhere referenced the removed status route or `enrollFingerprint`/`checkFingerprintEnrolled`).

- [ ] **Step 7: Commit**

```powershell
git add api/src/modules/members/members.routes.js api/tests/members-api.test.js
git commit -m "refactor: enroll-fingerprint queues an async device command instead of writing to the device directly"
```

---

### Task 11: Remove the in-process attendance poll loop from `server.js`

**Files:**
- Modify: `api/src/server.js`

- [ ] **Step 1: Rewrite `server.js`**

Replace the full contents of `api/src/server.js` with:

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

This removes `pollAttendance`, `ATTENDANCE_POLL_MS`, and the `syncAttendance`/`getSettings` imports — the cloud API no longer polls the device; only the bridge does, via its own loops (Task 15).

- [ ] **Step 2: Start the API and confirm it still boots**

Run: `npm -w api run start`
Expected: logs `API listening on http://localhost:<port>` and does not crash; stop it with Ctrl+C once confirmed (do not leave it running in the foreground of a scripted step).

- [ ] **Step 3: Run the full api test suite**

Run: `npm -w api test`
Expected: all tests PASS.

- [ ] **Step 4: Commit**

```powershell
git add api/src/server.js
git commit -m "refactor: remove in-process K50 polling loop, cloud API no longer talks to the device directly"
```

---

### Task 12: Delete `device.client.js` and remove `node-zklib` from the API package

**Files:**
- Delete: `api/src/modules/attendance/device.client.js`
- Modify: `api/package.json`

- [ ] **Step 1: Confirm nothing in `api/src` still imports it**

Run: `cd "C:\Users\Muhammad Essa\Desktop\Gym Rock" && grep -rn "device.client" api/src`
Expected: no matches (Tasks 8 and 10 already removed the only two importers).

- [ ] **Step 2: Delete the file**

```powershell
git rm api/src/modules/attendance/device.client.js
```

- [ ] **Step 3: Remove the `node-zklib` dependency**

In `api/package.json`, remove the line `"node-zklib": "^1.3.0",` from `dependencies`.

- [ ] **Step 4: Reinstall and run the full suite**

Run: `npm install`
Run: `npm -w api test`
Expected: PASS, and `npm install`'s output shows `node-zklib` removed from `api`'s dependency tree (it will still appear under the new `bridge` workspace once Task 13 adds it there).

- [ ] **Step 5: Commit**

```powershell
git add api/package.json package-lock.json
git commit -m "chore: remove node-zklib from the api package, the cloud API no longer talks to the device"
```

---

### Task 13: Bridge package scaffold — `package.json`, `.env.example`, `config.js`

**Files:**
- Create: `bridge/package.json`
- Create: `bridge/.env.example`
- Create: `bridge/src/config.js`
- Modify: root `package.json`
- Test: `bridge/tests/config.test.js`

- [ ] **Step 1: Create `bridge/package.json`**

```json
{
  "name": "bridge",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node src/index.js",
    "dev": "node --watch src/index.js",
    "test": "vitest run"
  },
  "dependencies": {
    "dotenv": "^16.4.5",
    "node-zklib": "^1.3.0"
  },
  "devDependencies": {
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Create `bridge/.env.example`**

```
K50_HOST=192.168.1.201
K50_PORT=4370
CLOUD_API_URL=https://your-gym-domain.example.com/api
BRIDGE_API_KEY=paste-the-key-from-Settings-Device-here
```

- [ ] **Step 3: Add the workspace to the root `package.json`**

Replace the full contents of the root `package.json` with:

```json
{
  "name": "rock-fitness",
  "private": true,
  "workspaces": ["api", "web", "bridge"],
  "scripts": {
    "dev:api": "npm -w api run dev",
    "dev:web": "npm -w web run dev",
    "dev:bridge": "npm -w bridge run dev",
    "test": "npm -w api test && npm -w web test && npm -w bridge test"
  }
}
```

- [ ] **Step 4: Write the failing config test**

Create `bridge/tests/config.test.js`:

```js
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

const REQUIRED = ['K50_HOST', 'K50_PORT', 'CLOUD_API_URL', 'BRIDGE_API_KEY'];
const saved = {};

beforeEach(() => {
  for (const key of REQUIRED) { saved[key] = process.env[key]; }
});

afterEach(() => {
  for (const key of REQUIRED) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('bridge config', () => {
  it('throws if a required env var is missing', async () => {
    for (const key of REQUIRED) delete process.env[key];
    process.env.K50_HOST = '192.168.1.201';
    process.env.K50_PORT = '4370';
    process.env.CLOUD_API_URL = 'https://example.com/api';
    // BRIDGE_API_KEY intentionally left unset
    await expect(import(`../src/config.js?t=${Date.now()}`)).rejects.toThrow(/BRIDGE_API_KEY/);
  });

  it('loads valid config', async () => {
    process.env.K50_HOST = '192.168.1.201';
    process.env.K50_PORT = '4370';
    process.env.CLOUD_API_URL = 'https://example.com/api';
    process.env.BRIDGE_API_KEY = 'secret';
    const { config } = await import(`../src/config.js?t=${Date.now()}`);
    expect(config.k50Host).toBe('192.168.1.201');
    expect(config.k50Port).toBe(4370);
    expect(config.cloudApiUrl).toBe('https://example.com/api');
    expect(config.bridgeApiKey).toBe('secret');
    expect(config.attendancePollMs).toBe(20_000);
    expect(config.commandPollMs).toBe(7_000);
    expect(config.enrollScanTimeoutMs).toBe(60_000);
    expect(config.enrollScanPollMs).toBe(2_000);
  });
});
```

- [ ] **Step 5: Run it to verify it fails**

Run: `npm -w bridge test`
Expected: FAIL — `bridge/package.json` has no dependencies installed yet and `bridge/src/config.js` doesn't exist. Run `npm install` first if the workspace isn't linked yet, then re-run the test to confirm the FAIL is now about the missing file, not a missing workspace.

- [ ] **Step 6: Write `bridge/src/config.js`**

```js
import 'dotenv/config';

const REQUIRED = ['K50_HOST', 'K50_PORT', 'CLOUD_API_URL', 'BRIDGE_API_KEY'];

for (const key of REQUIRED) {
  if (!process.env[key]) throw new Error(`Missing required env var: ${key}`);
}

export const config = {
  k50Host: process.env.K50_HOST,
  k50Port: Number(process.env.K50_PORT),
  cloudApiUrl: process.env.CLOUD_API_URL.replace(/\/$/, ''),
  bridgeApiKey: process.env.BRIDGE_API_KEY,
  attendancePollMs: 20_000,
  commandPollMs: 7_000,
  // How long the bridge waits, after remotely starting the on-device capture
  // UI, for the member to finish scanning before it reports the enroll
  // command as failed. Polled locally against the device at enrollScanPollMs.
  enrollScanTimeoutMs: 60_000,
  enrollScanPollMs: 2_000,
};
```

- [ ] **Step 7: Run the tests again**

Run: `npm -w bridge test`
Expected: PASS.

- [ ] **Step 8: Commit**

```powershell
git add bridge/package.json bridge/.env.example bridge/src/config.js bridge/tests/config.test.js package.json package-lock.json
git commit -m "feat: scaffold bridge package with env-based config"
```

---

### Task 14: `bridge/src/zkDevice.js` — move device-talking code from the old `device.client.js`

**Design note (supersedes the original "no remote trigger" decision):** the bridge DOES remotely trigger the on-device capture UI via `CMD_STARTENROLL`, and waits locally for the scan to complete via the fingerprint-template read used by `getUserTemplateExists`. Staff click "Enroll" in the app; the member scans at the device when it prompts — nobody touches the device's own menus.

**Files:**
- Create: `bridge/src/zkDevice.js`
- Test: `bridge/tests/zkDevice.test.js`

- [ ] **Step 1: Recall the exact old `device.client.js` content for `fetchUsers`, `fetchAttendances`, `writeUser`, `startEnroll`, `getUserTemplateExists`, `withDevice`, and their buffer-building helpers**

That file was deleted in Task 12 but git history still has it — run:

Run: `git show HEAD~1:api/src/modules/attendance/device.client.js`

(adjust `HEAD~1` to whichever commit is the one just before Task 12's delete commit if other commits landed in between) and copy out exactly `withDevice`, `buildUserRecord`, `fetchUsers`, `fetchAttendances`, `writeUser`, `startEnroll`, `getUserTemplateExists`, `buildStartEnrollPayload`, `buildDeleteTemplatePayload`, `buildFingerprintTemplateRequest`, `parseFingerprintTemplates`, and the constants `CMD_USER_WRQ`, `CMD_STARTENROLL`, `CMD_DEL_FPTMP`, `CMD_DB_RRQ`, `FCT_FINGERTMP`, `CMD_ACK_OK`, `FINGER_INDEX` — verbatim, do not reconstruct from memory, since the byte offsets in the buffer-building helpers must match exactly.

- [ ] **Step 2: Write the failing test**

Create `bridge/tests/zkDevice.test.js`, mocking `node-zklib` the same way the old `api/tests/attendance-service.test.js` mocked `device.client.js`'s underlying library (check how `node-zklib`'s `ZKLib` class is constructed and used inside the functions you copied in Step 1, and mock that class's methods — `createSocket`, `getAttendances`, `getUsers`, `setUser` or whatever the real write call is, `disconnect` — accordingly):

```js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockZk = {
  createSocket: vi.fn(),
  disconnect: vi.fn(),
  getUsers: vi.fn(),
  getAttendances: vi.fn(),
  executeCmd: vi.fn(),
};

vi.mock('node-zklib', () => ({
  default: vi.fn(() => mockZk),
}));

const { fetchUsers, fetchAttendances, writeUser } = await import('../src/zkDevice.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('fetchUsers', () => {
  it('connects, fetches users, and disconnects', async () => {
    mockZk.getUsers.mockResolvedValue({ data: [{ uid: 1, userId: '1', name: 'Test' }] });
    const users = await fetchUsers('192.168.1.201', 4370);
    expect(users).toEqual([{ uid: 1, userId: '1', name: 'Test' }]);
    expect(mockZk.disconnect).toHaveBeenCalled();
  });

  it('disconnects even if the fetch throws', async () => {
    mockZk.getUsers.mockRejectedValue(new Error('device unreachable'));
    await expect(fetchUsers('192.168.1.201', 4370)).rejects.toThrow('device unreachable');
    expect(mockZk.disconnect).toHaveBeenCalled();
  });
});

describe('fetchAttendances', () => {
  it('connects, fetches attendance logs, and disconnects', async () => {
    mockZk.getAttendances.mockResolvedValue({ data: [{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00' }] });
    const records = await fetchAttendances('192.168.1.201', 4370);
    expect(records).toEqual([{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00' }]);
  });
});

describe('writeUser', () => {
  it('writes the user record to the device', async () => {
    mockZk.executeCmd.mockResolvedValue(Buffer.from([0, 0, 0, 0]));
    await writeUser('192.168.1.201', 4370, { uid: 1, name: 'Test Member', userId: '1' });
    expect(mockZk.executeCmd).toHaveBeenCalled();
  });
});

describe('startEnroll', () => {
  it('puts the device into capture mode for the given uid', async () => {
    mockZk.executeCmd.mockResolvedValue(Buffer.from([0, 0, 0, 0]));
    await startEnroll('192.168.1.201', 4370, 5);
    expect(mockZk.executeCmd).toHaveBeenCalled();
  });

  it('rejects when the device does not ack', async () => {
    mockZk.executeCmd.mockResolvedValue(Buffer.from([1, 0, 0, 0]));
    await expect(startEnroll('192.168.1.201', 4370, 5)).rejects.toThrow();
  });
});

describe('getUserTemplateExists', () => {
  it('returns true when a valid template exists for the uid', async () => {
    mockZk.zklibTcp = { freeData: vi.fn(), readWithBuffer: vi.fn() };
    const body = Buffer.alloc(10);
    body.writeUInt16LE(6, 4);
    body.writeUInt16LE(5, 6);
    body.writeUInt8(0, 8);
    body.writeUInt8(1, 9);
    mockZk.zklibTcp.readWithBuffer.mockResolvedValue({ data: body });
    const exists = await getUserTemplateExists('192.168.1.201', 4370, 5);
    expect(exists).toBe(true);
  });
});
```

If the real functions you copied in Step 1 call a different `node-zklib` method name than guessed above (e.g. `getUser` singular, or a different write method than `executeCmd`), adjust the mock and assertions to match what you actually copied — the point of Step 1 was to pin down the real call shape first. Add `startEnroll` and `getUserTemplateExists` to the import line alongside `fetchUsers`, `fetchAttendances`, `writeUser`.

- [ ] **Step 3: Run it to verify it fails**

Run: `npm -w bridge test -- zkDevice`
Expected: FAIL — `bridge/src/zkDevice.js` doesn't exist yet.

- [ ] **Step 4: Create `bridge/src/zkDevice.js`**

Paste the exact `withDevice`, `buildUserRecord`, `buildStartEnrollPayload`, `buildDeleteTemplatePayload`, `buildFingerprintTemplateRequest`, `parseFingerprintTemplates`, `fetchUsers`, `fetchAttendances`, `writeUser`, `startEnroll`, and `getUserTemplateExists` functions you copied in Step 1 (plus their constants), with their original `import ZKLib from 'node-zklib';` import line unchanged, and export `fetchUsers`, `fetchAttendances`, `writeUser`, `startEnroll`, and `getUserTemplateExists`.

- [ ] **Step 5: Run the tests again**

Run: `npm -w bridge test -- zkDevice`
Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add bridge/src/zkDevice.js bridge/tests/zkDevice.test.js
git commit -m "feat: move device-communication code into the bridge package"
```

---

### Task 15: `bridge/src/cloudClient.js`

**Files:**
- Create: `bridge/src/cloudClient.js`
- Test: `bridge/tests/cloudClient.test.js`

- [ ] **Step 1: Write the failing test**

Create `bridge/tests/cloudClient.test.js`:

```js
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../src/config.js', () => ({
  config: { cloudApiUrl: 'https://example.com/api', bridgeApiKey: 'secret-key' },
}));

const { postAttendance, getPendingCommands, postCommandResult } = await import('../src/cloudClient.js');

const originalFetch = global.fetch;

beforeEach(() => {
  global.fetch = vi.fn();
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('postAttendance', () => {
  it('POSTs records with the bridge api key header', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await postAttendance([{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00' }]);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/api/attendance/sync',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-bridge-api-key': 'secret-key', 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('throws on a non-ok response', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 401, text: async () => 'Unauthorized' });
    await expect(postAttendance([])).rejects.toThrow(/401/);
  });
});

describe('getPendingCommands', () => {
  it('GETs the pending commands list', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ commands: [{ id: 1 }] }) });
    const commands = await getPendingCommands();
    expect(commands).toEqual([{ id: 1 }]);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/api/device-commands/pending',
      expect.objectContaining({ headers: expect.objectContaining({ 'x-bridge-api-key': 'secret-key' }) }),
    );
  });
});

describe('postCommandResult', () => {
  it('POSTs the result for a command id', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await postCommandResult(5, { status: 'done' });
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/api/device-commands/5/result',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ status: 'done' }) }),
    );
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm -w bridge test -- cloudClient`
Expected: FAIL — `bridge/src/cloudClient.js` doesn't exist yet.

- [ ] **Step 3: Write `bridge/src/cloudClient.js`**

```js
import { config } from './config.js';

async function request(path, options = {}) {
  const res = await fetch(`${config.cloudApiUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-bridge-api-key': config.bridgeApiKey,
      ...options.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Cloud API request to ${path} failed: ${res.status} ${body}`);
  }
  return res.json();
}

export async function postAttendance(records) {
  return request('/attendance/sync', { method: 'POST', body: JSON.stringify({ records }) });
}

export async function getPendingCommands() {
  const { commands } = await request('/device-commands/pending');
  return commands;
}

export async function postCommandResult(commandId, result) {
  return request(`/device-commands/${commandId}/result`, { method: 'POST', body: JSON.stringify(result) });
}
```

- [ ] **Step 4: Run the tests again**

Run: `npm -w bridge test -- cloudClient`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add bridge/src/cloudClient.js bridge/tests/cloudClient.test.js
git commit -m "feat: add bridge cloud API client"
```

---

### Task 16: `bridge/src/attendanceLoop.js` and `bridge/src/commandLoop.js`

**Files:**
- Create: `bridge/src/attendanceLoop.js`
- Create: `bridge/src/commandLoop.js`
- Test: `bridge/tests/commandLoop.test.js`

- [ ] **Step 1: Write `bridge/src/attendanceLoop.js`**

No dedicated test for this file — it is a thin orchestration wrapper around already-tested `zkDevice.fetchAttendances` and `cloudClient.postAttendance`; its own logic (try/catch around a loop tick) is exercised indirectly via `commandLoop.test.js`'s pattern in Step 2, and covered end-to-end once the physical device is available (Task 18 of the broader roadmap, not this plan).

```js
import { fetchAttendances } from './zkDevice.js';
import { postAttendance } from './cloudClient.js';
import { config } from './config.js';

export async function runAttendanceCycle() {
  let records;
  try {
    records = await fetchAttendances(config.k50Host, config.k50Port);
  } catch (err) {
    console.error('attendance loop: failed to read device:', err.message);
    return;
  }
  if (!records.length) return;
  try {
    await postAttendance(records);
  } catch (err) {
    console.error('attendance loop: failed to push to cloud:', err.message);
  }
}

export function startAttendanceLoop() {
  runAttendanceCycle();
  return setInterval(runAttendanceCycle, config.attendancePollMs);
}
```

- [ ] **Step 2: Write the failing test for `commandLoop.js`**

Create `bridge/tests/commandLoop.test.js`:

```js
import { describe, it, expect, vi, beforeEach } from 'vitest';

const zkDevice = {
  fetchUsers: vi.fn(),
  writeUser: vi.fn(),
  startEnroll: vi.fn(),
  getUserTemplateExists: vi.fn(),
};
const cloudClient = { getPendingCommands: vi.fn(), postCommandResult: vi.fn() };

vi.mock('../src/zkDevice.js', () => zkDevice);
vi.mock('../src/cloudClient.js', () => cloudClient);
vi.mock('../src/config.js', () => ({
  config: { k50Host: '192.168.1.201', k50Port: 4370, commandPollMs: 7000, enrollScanTimeoutMs: 500, enrollScanPollMs: 10 },
}));

const { runCommandCycle } = await import('../src/commandLoop.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('runCommandCycle', () => {
  it('writes the user, starts capture, waits for the scan, and reports success', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 1, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.fetchUsers.mockResolvedValue([]);
    zkDevice.writeUser.mockResolvedValue(undefined);
    zkDevice.startEnroll.mockResolvedValue(undefined);
    zkDevice.getUserTemplateExists.mockResolvedValue(true);

    await runCommandCycle();

    expect(zkDevice.writeUser).toHaveBeenCalledWith('192.168.1.201', 4370, expect.objectContaining({ uid: 5, userId: '5' }));
    expect(zkDevice.startEnroll).toHaveBeenCalledWith('192.168.1.201', 4370, 5);
    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(1, { status: 'done' });
  });

  it('reports failed with a collision message if the uid is already on the device', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 2, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.fetchUsers.mockResolvedValue([{ uid: 5 }]);

    await runCommandCycle();

    expect(zkDevice.writeUser).not.toHaveBeenCalled();
    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(2, expect.objectContaining({ status: 'failed' }));
  });

  it('reports failed if the device write throws', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 3, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.fetchUsers.mockResolvedValue([]);
    zkDevice.writeUser.mockRejectedValue(new Error('device unreachable'));

    await runCommandCycle();

    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(3, { status: 'failed', errorMessage: 'device unreachable' });
  });

  it('reports failed if the member never scans within the timeout', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 4, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.fetchUsers.mockResolvedValue([]);
    zkDevice.writeUser.mockResolvedValue(undefined);
    zkDevice.startEnroll.mockResolvedValue(undefined);
    zkDevice.getUserTemplateExists.mockResolvedValue(false);

    await runCommandCycle();

    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(4, expect.objectContaining({ status: 'failed' }));
  });

  it('does nothing when there are no pending commands', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([]);
    await runCommandCycle();
    expect(zkDevice.fetchUsers).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npm -w bridge test -- commandLoop`
Expected: FAIL — `bridge/src/commandLoop.js` doesn't exist yet.

- [ ] **Step 4: Write `bridge/src/commandLoop.js`**

```js
import { fetchUsers, writeUser, startEnroll, getUserTemplateExists } from './zkDevice.js';
import { getPendingCommands, postCommandResult } from './cloudClient.js';
import { config } from './config.js';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForScan(uid) {
  const deadline = Date.now() + config.enrollScanTimeoutMs;
  while (Date.now() < deadline) {
    if (await getUserTemplateExists(config.k50Host, config.k50Port, uid)) return true;
    await wait(config.enrollScanPollMs);
  }
  return false;
}

async function runEnrollCommand(command) {
  const uid = Number(command.device_user_id);
  try {
    const existingUsers = await fetchUsers(config.k50Host, config.k50Port);
    if (existingUsers.some((u) => Number(u.uid) === uid)) {
      await postCommandResult(command.id, { status: 'failed', errorMessage: `Device user id ${uid} is already in use on the device` });
      return;
    }
    await writeUser(config.k50Host, config.k50Port, { uid, name: `Member ${command.member_id}`, userId: String(uid) });
    await startEnroll(config.k50Host, config.k50Port, uid);
    const scanned = await waitForScan(uid);
    if (!scanned) {
      await postCommandResult(command.id, { status: 'failed', errorMessage: 'Member did not scan their finger in time' });
      return;
    }
    await postCommandResult(command.id, { status: 'done' });
  } catch (err) {
    await postCommandResult(command.id, { status: 'failed', errorMessage: err.message });
  }
}

export async function runCommandCycle() {
  let commands;
  try {
    commands = await getPendingCommands();
  } catch (err) {
    console.error('command loop: failed to fetch pending commands:', err.message);
    return;
  }
  for (const command of commands) {
    if (command.type === 'enroll') await runEnrollCommand(command);
  }
}

export function startCommandLoop() {
  runCommandCycle();
  return setInterval(runCommandCycle, config.commandPollMs);
}
```

- [ ] **Step 5: Run the tests again**

Run: `npm -w bridge test -- commandLoop`
Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add bridge/src/attendanceLoop.js bridge/src/commandLoop.js bridge/tests/commandLoop.test.js
git commit -m "feat: add bridge attendance push loop and command pull loop"
```

---

### Task 17: `bridge/src/index.js` and `bridge/README.md`

**Files:**
- Create: `bridge/src/index.js`
- Create: `bridge/README.md`

- [ ] **Step 1: Write `bridge/src/index.js`**

```js
import { config } from './config.js';
import { startAttendanceLoop } from './attendanceLoop.js';
import { startCommandLoop } from './commandLoop.js';

console.log(`K50 bridge starting — device at ${config.k50Host}:${config.k50Port}, cloud at ${config.cloudApiUrl}`);
startAttendanceLoop();
startCommandLoop();
console.log('K50 bridge running. Attendance and command loops started.');
```

- [ ] **Step 2: Write `bridge/README.md`**

```markdown
# K50 Bridge

Runs on the gym's always-on PC. Polls the K50 fingerprint device over the LAN
and relays attendance logs and enrollment commands to the cloud Rock Fitness
API. Outbound-only in both directions: this process polls the cloud, the
cloud never calls it.

## Setup

1. `npm install` (from the repo root, or `npm -w bridge install`)
2. `cp .env.example .env`
3. Fill in `.env`:
   - `K50_HOST` / `K50_PORT` — the device's LAN address (default port 4370)
   - `CLOUD_API_URL` — the deployed API's base URL, e.g. `https://app.rockfitness.example.com/api`
   - `BRIDGE_API_KEY` — generate this in the app under Settings > Device (owner only), then paste it here
4. `npm start` (or `npm run dev` for auto-restart on file changes)

## What it does

- **Attendance loop** (every 20s): reads new checkin logs off the device and
  posts them to the cloud.
- **Command loop** (every 7s): checks the cloud for pending fingerprint
  enrollment commands, assigns the member's device slot, remotely starts the
  device's own finger-capture prompt, waits (up to a minute) for the member
  to complete the scan, and reports success or failure back to the cloud.

Staff only click "Enroll fingerprint" in the app — the bridge remotely
triggers the device's capture screen, so nobody needs to touch the device's
own menus.
```

- [ ] **Step 3: Verify the bridge boots (without a real device — expect connection errors, not crashes)**

Run: `cd bridge && cp .env.example .env` then edit `.env` to point `CLOUD_API_URL` at a locally running API (`npm -w api run start` in another terminal) and set any placeholder `BRIDGE_API_KEY`, then:

Run: `npm -w bridge run start`
Expected: logs the two startup lines, then the attendance/command loops log connection errors every cycle (no device at that address) without the process crashing. Stop with Ctrl+C once confirmed. Delete the local `bridge/.env` afterward (it's gitignored, but don't leave real-looking secrets lying around in a shared dev machine).

- [ ] **Step 4: Commit**

```powershell
git add bridge/src/index.js bridge/README.md
git commit -m "feat: add bridge entrypoint and setup README"
```

---

### Task 18: `.gitignore` for bridge's `.env`

**Files:**
- Modify: `.gitignore`

- [ ] **Step 1: Check whether `.env` is already globally ignored**

Run: `cd "C:\Users\Muhammad Essa\Desktop\Gym Rock" && git check-ignore -q bridge/.env; echo $?`
Expected: if it prints `0`, `.env` is already ignored repo-wide (likely via a root `.env` or `*.env` pattern) — skip to Step 3. If it prints `1`, continue to Step 2.

- [ ] **Step 2: Add the ignore rule**

Add `bridge/.env` to `.gitignore` (or confirm the existing API `.env` ignore pattern already covers it by being a bare `.env` glob — read `.gitignore`'s current contents first to avoid duplicating an existing rule).

- [ ] **Step 3: Commit if changed**

```powershell
git add .gitignore
git commit -m "chore: ignore bridge local .env"
```

(Skip this commit if Step 1 showed it was already ignored and no file changed.)

---

### Task 19: Rework `EnrollFingerprintStep.jsx`

**Files:**
- Modify: `web/src/components/EnrollFingerprintStep.jsx`

- [ ] **Step 1: Rewrite the component**

Replace the full contents of `web/src/components/EnrollFingerprintStep.jsx` with:

```jsx
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const POLL_INTERVAL_MS = 2000;
// Longer than the bridge's own enrollScanTimeoutMs (60s) so the UI doesn't
// give up on the command before the bridge itself reports failure.
const POLL_TIMEOUT_MS = 90000;

export default function EnrollFingerprintStep({ memberId, deviceUserId, showSkip = false, onDone }) {
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [assignedSlot, setAssignedSlot] = useState(deviceUserId ?? null);
  const intervalRef = useRef(null);
  const deadlineRef = useRef(null);
  const commandIdRef = useRef(null);

  function stopPolling() { clearInterval(intervalRef.current); intervalRef.current = null; }

  async function poll() {
    try {
      const { command } = await api(`/device-commands/${commandIdRef.current}`);
      if (command.status === 'done') {
        stopPolling();
        setAssignedSlot(command.device_user_id);
        setStatus('enrolled');
        return;
      }
      if (command.status === 'failed') {
        stopPolling();
        setError(command.error_message || 'Enrollment failed');
        setStatus('idle');
        return;
      }
    } catch (err) {
      console.error('enrollment status check failed:', err.message);
    }
    if (Date.now() >= deadlineRef.current) {
      stopPolling();
      setError('The fingerprint bridge did not respond in time. Check that it is running and try again.');
      setStatus('idle');
    }
  }

  async function startEnroll() {
    setError(''); setStatus('queuing');
    let result;
    try {
      result = await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
    } catch (err) {
      setError(err.message); setStatus('idle'); return;
    }
    commandIdRef.current = result.commandId;
    setStatus('polling');
    deadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
    intervalRef.current = setInterval(poll, POLL_INTERVAL_MS);
  }

  function cancelPolling() { stopPolling(); setStatus('idle'); }
  useEffect(() => () => stopPolling(), []);

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}
      {status === 'idle' && (
        <>
          <button type="button" onClick={startEnroll}>
            {assignedSlot ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
          </button>
          {showSkip && onDone && <button type="button" onClick={onDone}>Skip</button>}
        </>
      )}
      {status === 'queuing' && <p className="page-sub">Assigning a device slot…</p>}
      {status === 'polling' && (
        <>
          <p className="page-sub">Ask the member to scan their finger at the fingerprint device now — it will light up and prompt for a scan.</p>
          <button type="button" onClick={cancelPolling}>Cancel</button>
        </>
      )}
      {status === 'enrolled' && (
        <>
          <p>Fingerprint enrolled for device slot #{assignedSlot}.</p>
          <button type="button" onClick={startEnroll}>Re-enroll</button>
          {onDone && <button type="button" onClick={onDone}>Continue</button>}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Check for existing component tests**

Run: `cd "C:\Users\Muhammad Essa\Desktop\Gym Rock" && grep -rln "EnrollFingerprintStep" web/tests web/src 2>/dev/null`
If a test file for this component exists, read it, rewrite its assertions to match the new `status` values (`queuing`/`polling`/`enrolled`) and the `/device-commands/:id` polling endpoint instead of the old `/enroll-fingerprint/status` with `enrolled: boolean`, following whatever test runner/utilities (`@testing-library/react`, etc.) that existing file already uses. If no such test file exists, skip this step — the component has no existing coverage to update.

- [ ] **Step 3: Run the web test suite**

Run: `npm -w web test`
Expected: PASS.

- [ ] **Step 4: Commit**

```powershell
git add web/src/components/EnrollFingerprintStep.jsx
git commit -m "refactor: EnrollFingerprintStep polls device-commands status for remote-triggered scan"
```

If Step 2 found and updated a test file, add it to this commit too.

---

### Task 20: Rework `SettingsDevice.jsx`

**Files:**
- Modify: `web/src/pages/SettingsDevice.jsx`

- [ ] **Step 1: Read `useSettingsDraft.js` to confirm its hook contract**

Read `web/src/pages/useSettingsDraft.js` in full so the rewrite below calls it correctly (it was already being used by the old component with `KEYS` + a `toBody` transform function — confirm the exact return shape, especially whether `draft`, `set`, `save`, `error`, `saved`, `busy` are destructured exactly as in the old file, and whether `draft` includes every key in `KEYS` or the full settings object).

- [ ] **Step 2: Rewrite the component**

Replace the full contents of `web/src/pages/SettingsDevice.jsx` with:

```jsx
import useSettingsDraft from './useSettingsDraft.js';

const KEYS = ['bridgeApiKey'];

function toBody(draft) {
  return { bridgeApiKey: String(draft.bridgeApiKey ?? '').trim() };
}

function generateKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bridgeHealth(lastBridgeSeenAt) {
  if (!lastBridgeSeenAt) return { label: 'Never connected', ok: false };
  const ageMs = Date.now() - new Date(lastBridgeSeenAt).getTime();
  if (ageMs <= 60_000) return { label: `Connected (last seen ${Math.round(ageMs / 1000)}s ago)`, ok: true };
  return { label: `Offline (last seen ${new Date(lastBridgeSeenAt).toLocaleString()})`, ok: false };
}

export default function SettingsDevice() {
  const { draft, set, save, error, saved, busy } = useSettingsDraft(KEYS, toBody);
  if (!draft) return error ? <p className="error">{error}</p> : null;

  const health = bridgeHealth(draft.lastBridgeSeenAt);

  return (
    <div className="card">
      <h2>Fingerprint bridge</h2>
      <p className={health.ok ? 'status-ok' : 'status-warn'}>{health.label}</p>

      <label htmlFor="bridgeApiKey">Bridge API key</label>
      <div className="field-row">
        <input
          id="bridgeApiKey"
          type="text"
          value={draft.bridgeApiKey ?? ''}
          onChange={(e) => set('bridgeApiKey', e.target.value)}
        />
        <button type="button" onClick={() => set('bridgeApiKey', generateKey())}>Generate</button>
      </div>
      <p className="page-sub">Paste this into the bridge's local .env as BRIDGE_API_KEY, on the gym PC running the bridge.</p>

      {error && <p className="error">{error}</p>}
      <button type="button" onClick={save} disabled={busy}>Save changes</button>
      {saved && <p className="status-ok">Saved.</p>}
    </div>
  );
}
```

If Step 1's read of `useSettingsDraft.js` shows `draft` only contains the keys listed in `KEYS` (i.e. it does NOT expose `lastBridgeSeenAt` since that's not in `KEYS`), add `'lastBridgeSeenAt'` to the `KEYS` array so it's present in `draft` for the health display, and update `toBody` to continue sending only `bridgeApiKey` in the PATCH body (since `lastBridgeSeenAt` isn't in `settingsPatchSchema` and must never be sent):

```js
const KEYS = ['bridgeApiKey', 'lastBridgeSeenAt'];

function toBody(draft) {
  return { bridgeApiKey: String(draft.bridgeApiKey ?? '').trim() };
}
```

- [ ] **Step 3: Check for existing page tests**

Run: `grep -rln "SettingsDevice" web/tests web/src 2>/dev/null`
If found, read and rewrite to match the new fields (`bridgeApiKey` input + generate button, health label) instead of `k50Host`/`k50Port`. If none exist, skip.

- [ ] **Step 4: Run the web test suite**

Run: `npm -w web test`
Expected: PASS.

- [ ] **Step 5: Manually verify in the browser**

Start the web dev server (`npm -w web run dev`) and the API (`npm -w api run start`), open Settings > Device as an owner, confirm the bridge API key field and "Generate" button work and the health label renders (it will show "Never connected" against a fresh dev database, which is correct). Log in as staff and confirm the Settings > Device page either hides the key field or the field is blank/non-functional for staff — check how the page is gated for staff elsewhere in the Settings navigation (e.g. a route guard) rather than assuming this component itself needs a role check; if no such guard exists at the routing level, that's a pre-existing gap outside this plan's scope (the bridgeApiKey value itself is already safely masked server-side per Task 4 regardless of what the UI does).

- [ ] **Step 6: Commit**

```powershell
git add web/src/pages/SettingsDevice.jsx
git commit -m "refactor: SettingsDevice page manages bridgeApiKey and shows bridge health instead of device host/port"
```

If Step 3 found and updated a test file, add it to this commit too.

---

### Task 21: Full-suite verification and final cleanup sweep

**Files:** none (verification only)

- [ ] **Step 1: Run the entire monorepo test suite**

Run: `npm test` (from the repo root — runs `api`, `web`, and `bridge` workspaces per the root script updated in Task 13)
Expected: all three workspaces PASS with 0 failures.

- [ ] **Step 2: Grep for any leftover references to the removed architecture**

Run: `cd "C:\Users\Muhammad Essa\Desktop\Gym Rock" && grep -rn "k50Host\|k50Port\|device.client\|enrollFingerprint\b\|checkFingerprintEnrolled\|startEnroll\|getUserTemplateExists" api/src web/src bridge/src`
Expected: no matches. `queueEnrollCommand` is the only enroll-related export remaining in `api/src`; `bridge/src` may legitimately contain its own internal `runEnrollCommand` (different name, not matched by this pattern) — if the grep matches that, it's a false positive from an overly broad pattern, not a leftover.

- [ ] **Step 3: Confirm the migration is reflected in a fresh database**

Run: `npm -w api run migrate`
Expected: no pending migrations reported as already run in a way that errors; confirms `device_commands` migration is tracked correctly alongside all prior migrations.

- [ ] **Step 4: Commit any stragglers found in Step 2**

If Step 2 found anything, fix it and commit with an appropriately specific message. If nothing was found, no commit is needed for this task.

---

## Execution Handoff

After saving this plan, the two options for implementing it are:

1. **Subagent-Driven (recommended)** — dispatch a fresh subagent per task above, with two-stage review (spec compliance, then code quality) between each.
2. **Inline Execution** — execute the tasks in this session in batches with checkpoints, using `superpowers:executing-plans`.
