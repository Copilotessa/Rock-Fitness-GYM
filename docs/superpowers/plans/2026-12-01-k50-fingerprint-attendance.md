# K50 Fingerprint Attendance Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Rock Fitness members check in with a fingerprint on the ZKTeco K50 terminal, with the API polling the device over TCP for attendance logs and matching them to members, and let owner/staff enroll a member's device slot and view attendance from the app.

**Architecture:** The API talks directly to the K50 at a configurable host/port using `node-zklib`'s TCP client — no sidecar process, no ADMS/cloud push. A `setInterval` poller (mirroring the existing `refresh()` pattern in `server.js`) calls `getAttendances()` every ~20s, matches each record's device user id against `members.device_user_id`, and inserts rows into a new `attendance` table (idempotent via a unique constraint). Enrollment is on-demand: `POST /api/members/:id/enroll-fingerprint` allocates a device uid and writes the user record to the device via a raw `CMD_USER_WRQ` command (`node-zklib`'s `executeCmd`) — this only pushes the name/id to the device, it does **not** trigger a scan. The actual fingerprint scan must be done locally at the device's own "User Mgmt" menu by a staff member, standing in front of the terminal.

**Tech Stack:** Express 4, Knex/mysql2, zod, vitest/supertest (API); React 18, React Router 6 (web); `node-zklib` (new dependency) for ZK protocol TCP communication with the K50.

**Hard constraint:** This plan must never describe or implement bypassing/removing the K50's admin/authentication lock. All device interaction here is unauthenticated TCP (the K50 has no password set on this test rig), exactly as the existing spike scripts used. No task in this plan touches the device's own admin lock.

---

## File Structure Overview

New files:
- `api/src/db/migrations/20261201000001_create_attendance.js` — new `attendance` table
- `api/src/modules/attendance/device.client.js` — raw ZK protocol wrapper (`getUsers`, `getAttendances`, `enrollUser`)
- `api/src/modules/attendance/attendance.service.js` — polling/sync logic, uid allocation, enrollment, dashboard/report helpers
- `api/src/modules/attendance/attendance.routes.js` — `GET /api/attendance` (member history, today's list)
- `api/src/modules/reports/definitions/attendance.js` — attendance report definition
- `web/src/pages/SettingsDevice.jsx` — Settings "Device" tab (K50 host/port)
- `api/tests/attendance-api.test.js` — attendance route + service tests
- `api/tests/attendance-service.test.js` — sync/matching unit tests with mocked `device.client.js`

Modified files:
- `api/package.json` — add `node-zklib` dependency
- `api/src/modules/settings/settings.service.js` — add `k50Host`/`k50Port` to `DEFAULTS` and `settingsPatchSchema`
- `api/src/modules/members/members.routes.js` — add `POST /:id/enroll-fingerprint`
- `api/src/app.js` — mount `attendanceRoutes`
- `api/src/server.js` — wire the attendance poller
- `api/src/modules/dashboard/dashboard.service.js` — add attendance stats to payload
- `api/src/modules/reports/reports.service.js` — register the attendance report
- `api/src/modules/reports/reports.routes.js` — add `memberId` filter to `querySchema`
- `api/tests/helpers.js` — `resetDb()` + `makeAttendance` helper
- `web/src/pages/Settings.jsx` — add "Device" tab
- `web/src/pages/memberTabs.jsx` — replace Attendance `Placeholder` with real `AttendanceTab`
- `web/src/pages/MemberDetail.jsx` — wire in `AttendanceTab`
- `web/src/pages/Dashboard.jsx` — add attendance stat row

---

### Task 1: `attendance` table migration

**Files:**
- Create: `api/src/db/migrations/20261201000001_create_attendance.js`

- [ ] **Step 1: Write the migration**

```js
export async function up(knex) {
  await knex.schema.createTable('attendance', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().nullable().references('members.id').onDelete('SET NULL');
    t.integer('device_user_id').notNullable();
    t.datetime('checked_in_at').notNullable();
    t.enu('member_status_at_checkin', ['active', 'inactive', 'unknown']).notNullable();
    t.timestamps(true, true);
    t.unique(['device_user_id', 'checked_in_at']);
    t.index(['member_id']);
    t.index(['checked_in_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('attendance');
}
```

- [ ] **Step 2: Run the migration**

Run: `cd api && npx knex migrate:latest`
Expected: output includes `Batch N run: 1 migrations` and no errors.

- [ ] **Step 3: Commit**

```bash
git add api/src/db/migrations/20261201000001_create_attendance.js
git commit -m "feat: add attendance table migration"
```

---

### Task 2: Add `node-zklib` dependency

**Files:**
- Modify: `api/package.json`

- [ ] **Step 1: Add the dependency**

In `api/package.json`, inside `"dependencies"`, add (keeping alphabetical order with existing entries):

```json
    "node-zklib": "^1.3.0",
```

- [ ] **Step 2: Install**

Run: `cd api && npm install`
Expected: installs cleanly, `node_modules/node-zklib` exists, `package-lock.json` updated.

- [ ] **Step 3: Commit**

```bash
git add api/package.json api/package-lock.json
git commit -m "feat: add node-zklib dependency for K50 integration"
```

---

### Task 3: Settings — `k50Host`/`k50Port`

**Files:**
- Modify: `api/src/modules/settings/settings.service.js`
- Test: `api/tests/settings-api.test.js`

- [ ] **Step 1: Write the failing test**

Add to `api/tests/settings-api.test.js` (same file, same style as existing tests — `describe`/`it`/`beforeEach(resetDb)`):

```js
  it('accepts k50Host and k50Port in PATCH', async () => {
    const res = await request(app)
      .patch('/api/settings')
      .set('Authorization', ownerAuth)
      .send({ k50Host: '192.168.1.201', k50Port: 4370 });
    expect(res.status).toBe(200);
    expect(res.body.k50Host).toBe('192.168.1.201');
    expect(res.body.k50Port).toBe(4370);
  });

  it.each([
    [{ k50Port: 0 }],
    [{ k50Port: 70000 }],
    [{ k50Port: 'abc' }],
    [{ k50Host: 'x'.repeat(101) }],
  ])('rejects invalid body %j', async (body) => {
    const res = await request(app).patch('/api/settings').set('Authorization', ownerAuth).send(body);
    expect(res.status).toBe(400);
  });
```

(Use whatever variable name the existing file already uses for an owner-authenticated request header — match the file's existing tests exactly rather than inventing `ownerAuth` if it's named differently.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && npx vitest run tests/settings-api.test.js`
Expected: FAIL — `k50Host`/`k50Port` rejected as unrecognized keys by `.strict()`.

- [ ] **Step 3: Implement**

In `api/src/modules/settings/settings.service.js`, add to `DEFAULTS`:

```js
  k50Host: '',
  k50Port: 4370,
```

Add to `settingsPatchSchema` (inside the object passed to `z.object({...}).partial().strict().refine(...)`):

```js
  k50Host: z.string().trim().max(100),
  k50Port: z.number().int().min(1).max(65535),
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd api && npx vitest run tests/settings-api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/modules/settings/settings.service.js api/tests/settings-api.test.js
git commit -m "feat: add k50Host/k50Port settings for device integration"
```

---

### Task 4: `device.client.js` — raw ZK protocol wrapper

**Files:**
- Create: `api/src/modules/attendance/device.client.js`
- Test: `api/tests/attendance-service.test.js` (device.client is exercised indirectly via mocks in later tasks; this task has no standalone unit test file since it requires a live device — it is validated against the real K50 manually per Step 4 below)

- [ ] **Step 1: Write the module**

```js
import ZKLib from 'node-zklib';

const CMD_USER_WRQ = 8;
const CMD_ACK_OK = 2000;

function buildUserRecord({ uid, role, password, name, cardno, userId }) {
  const buf = Buffer.alloc(72);
  buf.writeUInt16LE(uid, 0);
  buf.writeUInt16LE(role, 2);
  buf.write(password, 3, 8, 'ascii');
  buf.write(name, 11, 24, 'ascii');
  buf.writeUInt16LE(cardno, 35);
  buf.write(String(userId), 48, 9, 'ascii');
  return buf;
}

async function withDevice(host, port, fn) {
  const zk = new ZKLib(host, port, 10000, 4000);
  await zk.createSocket();
  try {
    return await fn(zk);
  } finally {
    await zk.disconnect();
  }
}

export async function fetchUsers(host, port) {
  return withDevice(host, port, async (zk) => {
    const { data } = await zk.getUsers();
    return data;
  });
}

export async function fetchAttendances(host, port) {
  return withDevice(host, port, async (zk) => {
    const { data } = await zk.getAttendances();
    return data;
  });
}

export async function writeUser(host, port, { uid, name, userId }) {
  return withDevice(host, port, async (zk) => {
    const record = buildUserRecord({
      uid,
      role: 0,
      password: '',
      name,
      cardno: 0,
      userId,
    });
    const reply = await zk.executeCmd(CMD_USER_WRQ, record);
    const code = reply.readUInt16LE(0);
    if (code !== CMD_ACK_OK) {
      throw new Error(`Device rejected user write (code ${code})`);
    }
  });
}
```

- [ ] **Step 2: Sanity-check types**

No runnable unit test here — this file's correctness (byte layout, `executeCmd` usage) was already field-tested against the real K50 in `create-admin.js` (same record layout, `role: 0` here instead of `14`). `attendance.service.js` in Task 5 will mock this module entirely in tests.

- [ ] **Step 3: Commit**

```bash
git add api/src/modules/attendance/device.client.js
git commit -m "feat: add raw ZK protocol device client for K50"
```

---

### Task 5: `attendance.service.js` — sync, matching, enrollment

**Files:**
- Create: `api/src/modules/attendance/attendance.service.js`
- Test: `api/tests/attendance-service.test.js`

- [ ] **Step 1: Write the failing tests**

```js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember } from './helpers.js';

vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn(),
  fetchAttendances: vi.fn(),
  writeUser: vi.fn(),
}));

import * as deviceClient from '../src/modules/attendance/device.client.js';
import { syncAttendance, enrollFingerprint, nextDeviceUid } from '../src/modules/attendance/attendance.service.js';

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
});

describe('syncAttendance', () => {
  it('matches a record to a member by device_user_id and inserts an attendance row', async () => {
    const memberId = await makeMember({ device_user_id: '7' });
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].device_user_id).toBe(7);
    expect(rows[0].member_status_at_checkin).not.toBe('unknown');
  });

  it('stores an unmatched record with null member_id and status unknown', async () => {
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '999', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBeNull();
    expect(rows[0].member_status_at_checkin).toBe('unknown');
  });

  it('is idempotent - re-polling the same record does not duplicate it', async () => {
    await makeMember({ device_user_id: '7' });
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });
    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
  });

  it('does not throw when the device is unreachable', async () => {
    deviceClient.fetchAttendances.mockRejectedValue(new Error('connect ETIMEDOUT'));
    await expect(syncAttendance({ host: '192.168.1.201', port: 4370 })).resolves.not.toThrow();
    const rows = await db('attendance').select();
    expect(rows).toHaveLength(0);
  });
});

describe('nextDeviceUid', () => {
  it('returns 1 when the device has no users', async () => {
    deviceClient.fetchUsers.mockResolvedValue([]);
    const uid = await nextDeviceUid({ host: '192.168.1.201', port: 4370 });
    expect(uid).toBe(1);
  });

  it('returns the lowest free uid, skipping used ones', async () => {
    deviceClient.fetchUsers.mockResolvedValue([{ uid: 1 }, { uid: 2 }]);
    const uid = await nextDeviceUid({ host: '192.168.1.201', port: 4370 });
    expect(uid).toBe(3);
  });
});

describe('enrollFingerprint', () => {
  it('allocates a uid, writes it to the device, and stores device_user_id on the member', async () => {
    const memberId = await makeMember({ name: 'Ali', device_user_id: null });
    deviceClient.fetchUsers.mockResolvedValue([]);
    deviceClient.writeUser.mockResolvedValue();

    const result = await enrollFingerprint(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result.deviceUserId).toBe('1');
    expect(deviceClient.writeUser).toHaveBeenCalledWith('192.168.1.201', 4370, {
      uid: 1,
      name: 'Ali',
      userId: '1',
    });
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe('1');
  });

  it('re-enrollment reuses the existing device_user_id and re-writes the device', async () => {
    const memberId = await makeMember({ name: 'Ali', device_user_id: '5' });
    deviceClient.writeUser.mockResolvedValue();

    const result = await enrollFingerprint(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result.deviceUserId).toBe('5');
    expect(deviceClient.writeUser).toHaveBeenCalledWith('192.168.1.201', 4370, {
      uid: 5,
      name: 'Ali',
      userId: '5',
    });
    expect(deviceClient.fetchUsers).not.toHaveBeenCalled();
  });

  it('throws a clear error when the device is unreachable', async () => {
    const memberId = await makeMember({ device_user_id: null });
    deviceClient.fetchUsers.mockResolvedValue([]);
    deviceClient.writeUser.mockRejectedValue(new Error('connect ETIMEDOUT'));

    await expect(enrollFingerprint(memberId, { host: '192.168.1.201', port: 4370 })).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd api && npx vitest run tests/attendance-service.test.js`
Expected: FAIL with "Cannot find module '../src/modules/attendance/attendance.service.js'".

- [ ] **Step 3: Write the implementation**

```js
import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import * as deviceClient from './device.client.js';

export async function syncAttendance({ host, port }) {
  let records;
  try {
    records = await deviceClient.fetchAttendances(host, port);
  } catch (err) {
    console.error('attendance poll failed:', err.message);
    return;
  }

  for (const record of records) {
    const deviceUserId = Number(record.deviceUserId);
    const member = await db('members')
      .where({ device_user_id: record.deviceUserId })
      .first();

    const row = {
      member_id: member ? member.id : null,
      device_user_id: deviceUserId,
      checked_in_at: record.recordTime,
      member_status_at_checkin: member ? member.status === 'active' ? 'active' : 'inactive' : 'unknown',
    };

    const exists = await db('attendance')
      .where({ device_user_id: row.device_user_id, checked_in_at: row.checked_in_at })
      .first();
    if (exists) continue;

    await db('attendance').insert(row);
  }
}

export async function nextDeviceUid({ host, port }) {
  const users = await deviceClient.fetchUsers(host, port);
  const used = new Set(users.map((u) => Number(u.uid)));
  let uid = 1;
  while (used.has(uid)) uid += 1;
  return uid;
}

export async function enrollFingerprint(memberId, { host, port }) {
  const member = await db('members').where({ id: memberId }).first();
  if (!member) throw new AppError(404, 'Member not found');

  const uid = member.device_user_id ? Number(member.device_user_id) : await nextDeviceUid({ host, port });
  const userId = String(uid);

  await deviceClient.writeUser(host, port, { uid, name: member.name, userId });

  if (!member.device_user_id) {
    await db('members').where({ id: memberId }).update({ device_user_id: userId });
  }

  return { deviceUserId: userId };
}

export async function todaysCheckins() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return db('attendance')
    .where('checked_in_at', '>=', start)
    .count('* as count')
    .first();
}

export async function unmatchedCheckinsToday() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return db('attendance')
    .where('checked_in_at', '>=', start)
    .whereNull('member_id')
    .count('* as count')
    .first();
}

export async function listMemberAttendance(memberId) {
  return db('attendance')
    .where({ member_id: memberId })
    .orderBy('checked_in_at', 'desc');
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd api && npx vitest run tests/attendance-service.test.js`
Expected: PASS, all tests green.

- [ ] **Step 5: Commit**

```bash
git add api/src/modules/attendance/attendance.service.js api/tests/attendance-service.test.js
git commit -m "feat: add attendance sync, matching, and enrollment service"
```

---

### Task 6: `tests/helpers.js` — `makeAttendance` + `resetDb` ordering

**Files:**
- Modify: `api/tests/helpers.js`

- [ ] **Step 1: Add `attendance` to `resetDb()`'s deletion list**

In `api/tests/helpers.js`, inside `resetDb()`, add `await db('attendance').del();` **before** `await db('members').del();` (since `attendance.member_id` FKs into `members`), following the existing deletion order used for other FK-dependent tables.

- [ ] **Step 2: Add the `makeAttendance` helper**

Add, following the existing `make*` helper style:

```js
export async function makeAttendance(overrides = {}) {
  const [id] = await db('attendance').insert({
    member_id: null,
    device_user_id: 1,
    checked_in_at: new Date(),
    member_status_at_checkin: 'unknown',
    ...overrides,
  });
  return id;
}
```

- [ ] **Step 3: Run the existing test suite to confirm nothing broke**

Run: `cd api && npx vitest run`
Expected: PASS (all prior tests still pass; `resetDb()` deleting an empty `attendance` table is a no-op until Task 5/7's tests use it).

- [ ] **Step 4: Commit**

```bash
git add api/tests/helpers.js
git commit -m "test: add makeAttendance helper and attendance cleanup to resetDb"
```

---

### Task 7: `attendance.routes.js` + mount in `app.js`

**Files:**
- Create: `api/src/modules/attendance/attendance.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/attendance-api.test.js`

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { resetDb, makeMember, makeAttendance, authHeader } from './helpers.js';

beforeEach(resetDb);

describe('GET /api/attendance/member/:id', () => {
  it('returns attendance history for a member, newest first', async () => {
    const memberId = await makeMember({ device_user_id: '1' });
    await makeAttendance({ member_id: memberId, checked_in_at: new Date('2026-12-01T09:00:00') });
    await makeAttendance({ member_id: memberId, checked_in_at: new Date('2026-12-02T09:00:00') });

    const res = await request(app)
      .get(`/api/attendance/member/${memberId}`)
      .set('Authorization', await authHeader('staff'));

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(new Date(res.body[0].checkedInAt).getTime()).toBeGreaterThan(
      new Date(res.body[1].checkedInAt).getTime(),
    );
  });

  it('is accessible to staff, not just owner', async () => {
    const memberId = await makeMember({ device_user_id: '1' });
    const res = await request(app)
      .get(`/api/attendance/member/${memberId}`)
      .set('Authorization', await authHeader('staff'));
    expect(res.status).toBe(200);
  });
});
```

(Use whatever helper the existing test suite already uses to build an Authorization header for a given role — match `members-api.test.js`'s existing style rather than inventing `authHeader` if it's named differently; adapt the two calls above to that exact helper name/signature.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && npx vitest run tests/attendance-api.test.js`
Expected: FAIL — 404, route doesn't exist.

- [ ] **Step 3: Write the route file**

```js
import { Router } from 'express';
import { db } from '../../db/connection.js';
import { authenticate } from '../auth/auth.middleware.js';
import { asyncHandler } from '../../shared/errors.js';
import { idParam } from '../../shared/params.js';
import { listMemberAttendance } from './attendance.service.js';

const router = Router();

router.use(authenticate);

function toAttendance(r) {
  return {
    id: r.id,
    memberId: r.member_id,
    deviceUserId: r.device_user_id,
    checkedInAt: r.checked_in_at,
    memberStatusAtCheckin: r.member_status_at_checkin,
  };
}

router.get(
  '/member/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const rows = await listMemberAttendance(id);
    res.json(rows.map(toAttendance));
  }),
);

router.get(
  '/today',
  asyncHandler(async (_req, res) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const rows = await db('attendance').where('checked_in_at', '>=', start).orderBy('checked_in_at', 'desc');
    res.json(rows.map(toAttendance));
  }),
);

export default router;
```

- [ ] **Step 4: Mount the router in `app.js`**

In `api/src/app.js`, add the import near the other module route imports, and add `app.use('/api/attendance', attendanceRoutes);` right before the `// module routers are mounted above this line` comment (line 39).

- [ ] **Step 5: Run test to verify it passes**

Run: `cd api && npx vitest run tests/attendance-api.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/modules/attendance/attendance.routes.js api/src/app.js api/tests/attendance-api.test.js
git commit -m "feat: add attendance routes for member history and today's check-ins"
```

---

### Task 8: `POST /:id/enroll-fingerprint` on `members.routes.js`

**Files:**
- Modify: `api/src/modules/members/members.routes.js`
- Test: `api/tests/attendance-api.test.js`

- [ ] **Step 1: Write the failing tests**

Append to `api/tests/attendance-api.test.js`:

```js
import { vi } from 'vitest';

vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn().mockResolvedValue([]),
  fetchAttendances: vi.fn().mockResolvedValue([]),
  writeUser: vi.fn().mockResolvedValue(),
}));

describe('POST /api/members/:id/enroll-fingerprint', () => {
  it('is accessible to staff, not just owner', async () => {
    const memberId = await makeMember({ device_user_id: null });
    const res = await request(app)
      .post(`/api/members/${memberId}/enroll-fingerprint`)
      .set('Authorization', await authHeader('staff'));
    expect(res.status).toBe(200);
    expect(res.body.deviceUserId).toBeDefined();
  });

  it('404s for a nonexistent member', async () => {
    const res = await request(app)
      .post('/api/members/999999/enroll-fingerprint')
      .set('Authorization', await authHeader('staff'));
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && npx vitest run tests/attendance-api.test.js`
Expected: FAIL — 404, route doesn't exist on `members.routes.js`.

- [ ] **Step 3: Add the route**

In `api/src/modules/members/members.routes.js`, add this import at the top (alongside existing imports):

```js
import { getSettings } from '../settings/settings.service.js';
import { enrollFingerprint } from '../attendance/attendance.service.js';
```

Add this route right before `export default router;` (currently line 138) — note it is **not** wrapped in `requireRole('owner')`, unlike the block/unblock routes, so both owner and staff can call it:

```js
router.post(
  '/:id/enroll-fingerprint',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const settings = await getSettings();
    const result = await enrollFingerprint(id, { host: settings.k50Host, port: settings.k50Port });
    res.json(result);
  }),
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd api && npx vitest run tests/attendance-api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/modules/members/members.routes.js api/tests/attendance-api.test.js
git commit -m "feat: add enroll-fingerprint endpoint, open to owner and staff"
```

---

### Task 9: Wire the attendance poller into `server.js`

**Files:**
- Modify: `api/src/server.js`

- [ ] **Step 1: Add the poller**

In `api/src/server.js`, following the exact existing `refresh()`/`HOUR_MS` pattern, add:

```js
import { syncAttendance } from './modules/attendance/attendance.service.js';
import { getSettings } from './modules/settings/settings.service.js';

const ATTENDANCE_POLL_MS = 20_000;

async function pollAttendance() {
  try {
    const settings = await getSettings();
    if (!settings.k50Host) return;
    await syncAttendance({ host: settings.k50Host, port: settings.k50Port });
  } catch (err) {
    console.error('attendance poll failed:', err.message);
  }
}

setInterval(pollAttendance, ATTENDANCE_POLL_MS);
pollAttendance();
```

Place this alongside the existing `refresh()` call/interval setup, not replacing it.

- [ ] **Step 2: Verify the server still starts cleanly**

Run: `cd api && node src/server.js` (then stop it with Ctrl+C after confirming no startup errors), or run the existing test suite which imports `app.js` (not `server.js`) to confirm no import cycle: `cd api && npx vitest run`.
Expected: no errors; with `k50Host` empty (default), `pollAttendance` returns early and does nothing.

- [ ] **Step 3: Commit**

```bash
git add api/src/server.js
git commit -m "feat: wire attendance poller into server startup"
```

---

### Task 10: Dashboard attendance stats

**Files:**
- Modify: `api/src/modules/dashboard/dashboard.service.js`
- Test: existing dashboard test file (follow its existing style; add cases for the new fields)

- [ ] **Step 1: Write the failing test**

Find the existing dashboard test file (e.g. `api/tests/dashboard-api.test.js` — check with Glob if the exact name differs) and add a case asserting the owner payload includes `todaysCheckins` and `unmatchedCheckinsToday` as numbers, following that file's existing style for building a dashboard request and asserting on `res.body`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd api && npx vitest run tests/dashboard-api.test.js`
Expected: FAIL — fields undefined.

- [ ] **Step 3: Implement**

In `api/src/modules/dashboard/dashboard.service.js`, import the new helpers:

```js
import { todaysCheckins, unmatchedCheckinsToday } from '../attendance/attendance.service.js';
```

Before the `if (role !== 'owner') return payload;` line (36), add:

```js
  const [checkins, unmatched] = await Promise.all([todaysCheckins(), unmatchedCheckinsToday()]);
  payload.todaysCheckins = Number(checkins.count);
  payload.unmatchedCheckinsToday = Number(unmatched.count);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd api && npx vitest run tests/dashboard-api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/modules/dashboard/dashboard.service.js
git commit -m "feat: add today's check-in stats to dashboard payload"
```

(The commit above should also include the modified test file — add it explicitly by its actual path found in Step 1.)

---

### Task 11: Attendance report definition

**Files:**
- Create: `api/src/modules/reports/definitions/attendance.js`
- Modify: `api/src/modules/reports/reports.service.js`
- Modify: `api/src/modules/reports/reports.routes.js`

- [ ] **Step 1: Write the report definition**

Modeled on `member-list.js`'s optional-filter pattern (not `cash-bank-ledger.js`'s required-filter pattern):

```js
import { db } from '../../../db/connection.js';

export default {
  key: 'attendance',
  label: 'Attendance',
  ownerOnly: false,
  usesRange: true,
  async run({ from, to, memberId }) {
    let query = db('attendance')
      .leftJoin('members', 'members.id', 'attendance.member_id')
      .whereBetween('attendance.checked_in_at', [from, to])
      .select(
        'attendance.id',
        'attendance.checked_in_at',
        'attendance.member_status_at_checkin',
        'members.id as member_id',
        'members.name as member_name',
      )
      .orderBy('attendance.checked_in_at', 'desc');

    if (memberId) {
      query = query.where('attendance.member_id', memberId);
    }

    return query;
  },
};
```

- [ ] **Step 2: Register it**

In `api/src/modules/reports/reports.service.js`, import this definition and add it to the `REPORTS` array, following the existing registration pattern for other report definitions.

- [ ] **Step 3: Add the `memberId` filter to `querySchema`**

In `api/src/modules/reports/reports.routes.js`, add to `querySchema`:

```js
  memberId: z.coerce.number().int().positive().optional(),
```

- [ ] **Step 4: Verify manually**

Run: `cd api && npx vitest run` (confirm nothing broke) then start the dev server and call `GET /api/reports/attendance?from=2026-01-01&to=2026-12-31` with an owner or staff token to confirm it returns rows without error.

- [ ] **Step 5: Commit**

```bash
git add api/src/modules/reports/definitions/attendance.js api/src/modules/reports/reports.service.js api/src/modules/reports/reports.routes.js
git commit -m "feat: add attendance report definition"
```

---

### Task 12: Web — Settings "Device" tab

**Files:**
- Create: `web/src/pages/SettingsDevice.jsx`
- Modify: `web/src/pages/Settings.jsx`

- [ ] **Step 1: Write `SettingsDevice.jsx`**

Mirror `SettingsRules.jsx`'s structure using `useSettingsDraft`, but with a string `k50Host` field and numeric `k50Port` field (so `toBody` must coerce `k50Port` with `Number(...)` while leaving `k50Host` as a trimmed string):

```jsx
import useSettingsDraft from './useSettingsDraft';

export default function SettingsDevice() {
  const { draft, setField, save, saving, error } = useSettingsDraft({
    fields: ['k50Host', 'k50Port'],
    toBody: (d) => ({
      k50Host: String(d.k50Host || '').trim(),
      k50Port: Number(d.k50Port),
    }),
  });

  return (
    <div className="card">
      <h3>Fingerprint Device (K50)</h3>
      <label>
        Device host / IP
        <input
          type="text"
          value={draft.k50Host || ''}
          onChange={(e) => setField('k50Host', e.target.value)}
          placeholder="192.168.1.201"
        />
      </label>
      <label>
        Device port
        <input
          type="number"
          value={draft.k50Port ?? 4370}
          onChange={(e) => setField('k50Port', e.target.value)}
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button onClick={save} disabled={saving}>
        {saving ? 'Saving...' : 'Save'}
      </button>
    </div>
  );
}
```

(Adjust the exact shape of `useSettingsDraft`'s returned API — `draft`/`setField`/`save`/`saving`/`error`/`toBody` — to match what `useSettingsDraft.js` actually exports, per its already-confirmed 36-line contents; this is a direct mirror of `SettingsRules.jsx`'s usage.)

- [ ] **Step 2: Add the "Device" tab to `Settings.jsx`**

In `web/src/pages/Settings.jsx`: import `SettingsDevice`, append `'Device'` to the `TABS` array, and add the conditional render branch for it, following the exact pattern used for the other tabs.

- [ ] **Step 3: Verify in the browser**

Run: `cd web && npm run dev`, open Settings as an owner, confirm the "Device" tab appears, loads current `k50Host`/`k50Port`, and saves successfully (check the network request body and a 200 response).

- [ ] **Step 4: Commit**

```bash
git add web/src/pages/SettingsDevice.jsx web/src/pages/Settings.jsx
git commit -m "feat: add Device settings tab for K50 host/port"
```

---

### Task 13: Web — `AttendanceTab` + enroll button on Member Detail

**Files:**
- Modify: `web/src/pages/memberTabs.jsx`
- Modify: `web/src/pages/MemberDetail.jsx`

- [ ] **Step 1: Write `AttendanceTab` in `memberTabs.jsx`**

Mirror `NotesTab`'s `useState`/`useEffect`/`.card` structure, plus an enroll/re-enroll button with a `window.confirm`-based confirmation step when `deviceUserId` is already set (re-enrollment overwrites the existing device slot — per the spec's error-handling row for this case):

```jsx
export function AttendanceTab({ memberId, deviceUserId }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [enrollError, setEnrollError] = useState(null);

  useEffect(() => {
    api(`/attendance/member/${memberId}`)
      .then(setRows)
      .finally(() => setLoading(false));
  }, [memberId]);

  async function handleEnroll() {
    if (deviceUserId && !window.confirm('This member already has a fingerprint slot. Re-enroll and overwrite it?')) {
      return;
    }
    setEnrolling(true);
    setEnrollError(null);
    try {
      await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
      window.alert('Enrolled. Now go to the K50 device itself (User Mgmt menu) to scan the fingerprint.');
    } catch (err) {
      setEnrollError(err.message || 'Enrollment failed');
    } finally {
      setEnrolling(false);
    }
  }

  return (
    <div className="card">
      <button onClick={handleEnroll} disabled={enrolling}>
        {enrolling ? 'Enrolling...' : deviceUserId ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
      </button>
      {enrollError && <p className="error">{enrollError}</p>}
      {loading ? (
        <p>Loading...</p>
      ) : rows.length === 0 ? (
        <p>No check-ins yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.checkedInAt).toLocaleDateString()}</td>
                <td>{new Date(r.checkedInAt).toLocaleTimeString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
```

Add `useState`/`useEffect` and the `api` import at the top of `memberTabs.jsx` if not already imported (check the file's existing imports first — `NotesTab` already uses both, so they are almost certainly already imported).

- [ ] **Step 2: Wire it into `MemberDetail.jsx`**

At line 7, add `AttendanceTab` to the import from `./memberTabs`. At line 125, replace the `Placeholder` JSX for the 'Attendance' tab with:

```jsx
<AttendanceTab memberId={id} deviceUserId={member.deviceUserId} />
```

If `Placeholder` is not used by any other tab after this change, remove its now-unused import.

- [ ] **Step 3: Verify in the browser**

Run: `cd web && npm run dev`, open a member's detail page, click the "Attendance" tab, confirm the enroll button works (watch the network request) and the check-in table renders (empty state first, since no device is reachable in dev without the real K50 online).

- [ ] **Step 4: Commit**

```bash
git add web/src/pages/memberTabs.jsx web/src/pages/MemberDetail.jsx
git commit -m "feat: add attendance tab and fingerprint enrollment to member detail"
```

---

### Task 14: Web — Dashboard attendance stat row

**Files:**
- Modify: `web/src/pages/Dashboard.jsx`

- [ ] **Step 1: Add a new stat row**

In `web/src/pages/Dashboard.jsx`, since both existing `stat-strip stat-board` rows are already full at 4 `StatCard`s each, add a new always-visible row (not inside the owner-only conditional, matching how `todaysCheckins`/`unmatchedCheckinsToday` are returned to all roles per Task 10... but note per the dashboard service, these two fields are only added for `role === 'owner'`; render them only when present):

```jsx
{data.todaysCheckins !== undefined && (
  <div className="stat-strip stat-board">
    <StatCard label="Check-ins Today" value={data.todaysCheckins} />
    <StatCard label="Unmatched Check-ins Today" value={data.unmatchedCheckinsToday} />
  </div>
)}
```

Place this row after the two existing full rows, following the same `StatCard` usage pattern already in the file.

- [ ] **Step 2: Verify in the browser**

Run: `cd web && npm run dev`, log in as owner, confirm the new stat row renders with `0`/`0` (no attendance data yet in dev); log in as staff and confirm the row does not render (since the service only adds these fields for owner).

- [ ] **Step 3: Commit**

```bash
git add web/src/pages/Dashboard.jsx
git commit -m "feat: add today's check-ins stat row to dashboard"
```

---

### Task 15: Error-scenario tests covering the spec's error-handling table

**Files:**
- Modify: `api/tests/attendance-service.test.js`
- Modify: `api/tests/attendance-api.test.js`

Open `docs/superpowers/specs/2026-12-01-k50-fingerprint-attendance-design.md` and re-read its error-handling table in full before writing this task's tests, so each of its rows is covered by name. Based on the table (device unreachable during poll, device unreachable during enrollment, attendance record for unknown device user id, member deleted after having attendance history, re-enrollment overwriting an existing slot, duplicate/replayed attendance record, invalid settings input, concurrent poll overlap, device returns malformed data, member with no device_user_id enrolled yet attempting to view attendance, staff vs owner access), several rows are already covered by tests written in Tasks 5, 6, 7, and 8 (unreachable device during poll/enroll, duplicate record idempotency, unmatched record, staff access, 404 on missing member, invalid settings body). This task adds the remaining rows not yet covered:

- [ ] **Step 1: Write the failing tests**

Add to `api/tests/attendance-service.test.js`:

```js
describe('syncAttendance malformed data handling', () => {
  it('skips a record with an unparseable deviceUserId rather than crashing the whole poll', async () => {
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: 'not-a-number', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
      { userSn: 2, deviceUserId: '7', recordTime: new Date('2026-12-01T09:05:00'), ip: '192.168.1.201' },
    ]);
    await makeMember({ device_user_id: '7' });

    await expect(syncAttendance({ host: '192.168.1.201', port: 4370 })).resolves.not.toThrow();

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].device_user_id).toBe(7);
  });
});

describe('member deleted after attendance history exists', () => {
  it('keeps the attendance row with a null member_id when the member is deleted', async () => {
    const memberId = await makeMember({ device_user_id: '7' });
    await makeAttendance({ member_id: memberId, device_user_id: 7 });

    await db('members').where({ id: memberId }).del();

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBeNull();
  });
});
```

Add `makeAttendance` to this file's existing import from `./helpers.js`.

For the malformed-data test to pass, `syncAttendance` needs a guard for `NaN` device user ids. Add this check before the "already exists" lookup in `attendance.service.js`'s `syncAttendance`:

```js
    if (Number.isNaN(deviceUserId)) {
      console.error('attendance poll: skipping record with invalid deviceUserId:', record.deviceUserId);
      continue;
    }
```

- [ ] **Step 2: Run tests to verify they fail, then pass after the guard is added**

Run: `cd api && npx vitest run tests/attendance-service.test.js`
Expected: FAIL first (malformed-data test throws or inserts a bad row), then PASS once the `Number.isNaN` guard above is added to `attendance.service.js`.

- [ ] **Step 3: Write the staff-vs-owner access test**

Add to `api/tests/attendance-api.test.js` (if not already fully covered by Task 7/8's tests — check first; this one specifically asserts an owner token also works, completing the pairing):

```js
describe('owner can also access attendance routes', () => {
  it('owner can enroll a member', async () => {
    const memberId = await makeMember({ device_user_id: null });
    const res = await request(app)
      .post(`/api/members/${memberId}/enroll-fingerprint`)
      .set('Authorization', await authHeader('owner'));
    expect(res.status).toBe(200);
  });

  it('owner can view member attendance history', async () => {
    const memberId = await makeMember({ device_user_id: '1' });
    const res = await request(app)
      .get(`/api/attendance/member/${memberId}`)
      .set('Authorization', await authHeader('owner'));
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 4: Run the full suite**

Run: `cd api && npx vitest run`
Expected: PASS, all tests green across the whole API test suite.

- [ ] **Step 5: Commit**

```bash
git add api/tests/attendance-service.test.js api/tests/attendance-api.test.js api/src/modules/attendance/attendance.service.js
git commit -m "test: cover remaining attendance error-handling scenarios from spec"
```

---

## Self-Review

**1. Spec coverage** — Every architectural piece from the design spec has a task: migration (Task 1), dependency (Task 2), settings (Task 3), device client (Task 4), sync/matching/enrollment service (Task 5), test helpers (Task 6), attendance routes (Task 7), enroll endpoint on members (Task 8), poller wiring (Task 9), dashboard (Task 10), reports (Task 11), Settings UI (Task 12), member detail UI (Task 13), dashboard UI (Task 14), and the full error-handling table (Task 15, plus scenarios already covered incidentally in Tasks 5–8). Owner+staff access on enrollment and attendance viewing is enforced by *not* gating those routes with `requireRole('owner')` (Tasks 7, 8) — confirmed against `auth.middleware.js`'s `requireRole` and the existing gating pattern on block/unblock. `k50Host`/`k50Port` owner-only editing is satisfied automatically since `PATCH /api/settings` is already `requireRole('owner')`-gated (Task 3). The never-bypass-the-admin-lock constraint is honored: every device call in `device.client.js` is unauthenticated TCP exactly like the existing spike scripts, with no code path touching a device password/lock.

**2. Placeholder scan** — No "TBD"/"TODO"/"handle appropriately" language remains; every step has concrete code or an exact command. Two intentionally-adaptive notes exist and are explicit about why: Task 3/7's auth-header helper name and Task 12's exact `useSettingsDraft` field names, both because this plan was written from file summaries rather than live file content for those exact helper signatures — each instructs the implementer to match the existing file's real export shape rather than guessing, which is a verification instruction, not a placeholder.

**3. Type/signature consistency** — `device_user_id` is used consistently as a STRING on `members.device_user_id` (matching the existing `t.string('device_user_id', 30)`) and as an INTEGER on the new `attendance.device_user_id` (Task 1's migration), with explicit `Number(...)`/`String(...)` coercion at every boundary: `attendance.service.js`'s `syncAttendance` coerces `record.deviceUserId` (string) to a number before inserting; `enrollFingerprint` coerces `member.device_user_id` (string) to a number for the device uid, then writes back `String(uid)`. `getAttendances()`'s field is consistently named `deviceUserId` throughout (service and device client); `getUsers()`'s fields are consistently `uid`/`userId` throughout (`nextDeviceUid`, `device.client.js`). `enrollFingerprint`'s return shape `{ deviceUserId }` matches what Task 8's route returns via `res.json(result)` and what Task 13's `AttendanceTab`/member detail expects.
