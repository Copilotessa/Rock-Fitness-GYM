# Fingerprint Enrollment Status Polling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the one-shot "go scan now" alert with a polling status check that tells staff, in real time, whether a member's fingerprint scan on the K50 device actually completed.

**Architecture:** A new raw-protocol device read (`CMD_USERTEMP_RRQ`) tells the API whether a fingerprint template exists for a device uid; a new `GET /api/members/:id/enroll-fingerprint/status` route exposes that check; a single reusable `EnrollFingerprintStep` React component polls it every 2s for up to 120s after the existing enroll POST, and is used both as step 2 of the Add Member flow and as the replacement for the Attendance tab's enroll button.

**Tech Stack:** Express 4, Knex/mysql2, zod, vitest + supertest (backend); React 18, React Router 6, vitest + @testing-library/react (frontend).

---

## Task 1: `device.client.js` — `getUserTemplateExists`

**Files:**
- Modify: `api/src/modules/attendance/device.client.js`

This raw-protocol function has no dedicated unit test, consistent with the existing `fetchUsers`, `fetchAttendances`, and `writeUser` in this same file — none of them have a `device.client.test.js` (confirmed: no such file exists in `api/tests/`). All of them are exercised indirectly through mocking at the service-test layer, which Task 2 does for this new function. There is nothing to TDD here that isn't already covered by Task 2's tests, so this task is a direct implementation step.

- [ ] **Step 1: Read the current file to confirm line numbers before editing**

Run: `cat api/src/modules/attendance/device.client.js`

Confirm it still matches this (the constant and the last export, `writeUser`):

```js
import ZKLib from 'node-zklib';

const CMD_USER_WRQ = 8;
const CMD_ACK_OK = 2000;
```

and, as the final export in the file:

```js
export async function writeUser(host, port, { uid, name, userId }) {
  return withDevice(host, port, async (zk) => {
    const record = buildUserRecord({ uid, role: 0, password: '', name, cardno: 0, userId });
    const reply = await zk.executeCmd(CMD_USER_WRQ, record);
    const code = reply.readUInt16LE(0);
    if (code !== CMD_ACK_OK) throw new Error(`Device rejected user write (code ${code})`);
  });
}
```

- [ ] **Step 2: Add the `CMD_USERTEMP_RRQ` constant**

Change:

```js
const CMD_USER_WRQ = 8;
const CMD_ACK_OK = 2000;
```

To:

```js
const CMD_USER_WRQ = 8;
const CMD_USERTEMP_RRQ = 9;
const CMD_ACK_OK = 2000;
```

- [ ] **Step 3: Add `getUserTemplateExists` after `writeUser`**

Append this to the end of `api/src/modules/attendance/device.client.js`, after the existing `writeUser` export:

```js

export async function getUserTemplateExists(host, port, uid) {
  return withDevice(host, port, async (zk) => {
    const payload = Buffer.alloc(4);
    payload.writeUInt16LE(uid, 0);
    payload.writeUInt8(0, 2); // finger index
    payload.writeUInt8(1, 3); // flag
    const reply = await zk.executeCmd(CMD_USERTEMP_RRQ, payload);
    const code = reply.readUInt16LE(0);
    return code === CMD_ACK_OK && reply.length > 8;
  });
}
```

- [ ] **Step 4: Commit**

```bash
git add api/src/modules/attendance/device.client.js
git commit -m "$(cat <<'EOF'
feat: add getUserTemplateExists raw device read

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: `attendance.service.js` — `checkFingerprintEnrolled`

**Files:**
- Modify: `api/src/modules/attendance/attendance.service.js`
- Test: `api/tests/attendance-service.test.js`

- [ ] **Step 1: Add `getUserTemplateExists` to the mocked device client in the test file**

In `api/tests/attendance-service.test.js`, change:

```js
vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn(),
  fetchAttendances: vi.fn(),
  writeUser: vi.fn(),
}));

import * as deviceClient from '../src/modules/attendance/device.client.js';
import { syncAttendance, enrollFingerprint, nextDeviceUid } from '../src/modules/attendance/attendance.service.js';
```

To:

```js
vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn(),
  fetchAttendances: vi.fn(),
  writeUser: vi.fn(),
  getUserTemplateExists: vi.fn(),
}));

import * as deviceClient from '../src/modules/attendance/device.client.js';
import {
  syncAttendance, enrollFingerprint, nextDeviceUid, checkFingerprintEnrolled,
} from '../src/modules/attendance/attendance.service.js';
```

- [ ] **Step 2: Write the failing tests**

Append this `describe` block to the end of `api/tests/attendance-service.test.js`:

```js

describe('checkFingerprintEnrolled', () => {
  it('returns enrolled: true when the device reports a template exists', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(true);

    const result = await checkFingerprintEnrolled(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result).toEqual({ enrolled: true });
    expect(deviceClient.getUserTemplateExists).toHaveBeenCalledWith('192.168.1.201', 4370, 5);
  });

  it('returns enrolled: false when the device reports no template', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(false);

    const result = await checkFingerprintEnrolled(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result).toEqual({ enrolled: false });
  });

  it('returns enrolled: false without contacting the device when there is no device_user_id yet', async () => {
    const memberId = await makeMember({ member: { device_user_id: null } });

    const result = await checkFingerprintEnrolled(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result).toEqual({ enrolled: false });
    expect(deviceClient.getUserTemplateExists).not.toHaveBeenCalled();
  });

  it('throws a clear "device not configured" error instead of attempting a connection when host is empty', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });

    await expect(checkFingerprintEnrolled(memberId, { host: '', port: 4370 })).rejects.toMatchObject({
      code: 'DEVICE_NOT_CONFIGURED',
    });
    expect(deviceClient.getUserTemplateExists).not.toHaveBeenCalled();
  });

  it('404s for a nonexistent member', async () => {
    await expect(checkFingerprintEnrolled(999999, { host: '192.168.1.201', port: 4370 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd api && npx vitest run tests/attendance-service.test.js`
Expected: FAIL — `checkFingerprintEnrolled is not a function` (or similar import error).

- [ ] **Step 4: Implement `checkFingerprintEnrolled`**

In `api/src/modules/attendance/attendance.service.js`, append this function after `enrollFingerprint` (right before `export async function todaysCheckins()`):

```js
export async function checkFingerprintEnrolled(memberId, { host, port }) {
  if (!host) throw new AppError(400, 'DEVICE_NOT_CONFIGURED', 'Fingerprint device not configured');

  const member = await db('members').where({ id: memberId }).first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');

  if (!member.device_user_id) return { enrolled: false };

  const enrolled = await deviceClient.getUserTemplateExists(host, port, Number(member.device_user_id));
  return { enrolled };
}

```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd api && npx vitest run tests/attendance-service.test.js`
Expected: PASS — all tests in the file, including the 5 new `checkFingerprintEnrolled` tests.

- [ ] **Step 6: Commit**

```bash
git add api/src/modules/attendance/attendance.service.js api/tests/attendance-service.test.js
git commit -m "$(cat <<'EOF'
feat: add checkFingerprintEnrolled service function

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: `members.routes.js` — status route

**Files:**
- Modify: `api/src/modules/members/members.routes.js`
- Test: `api/tests/attendance-api.test.js`

- [ ] **Step 1: Add `getUserTemplateExists` to the mocked device client and import it as a namespace in the test file**

In `api/tests/attendance-api.test.js`, change:

```js
import { resetDb, makeMember, makeAttendance, tokenFor } from './helpers.js';

vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn().mockResolvedValue([]),
  fetchAttendances: vi.fn().mockResolvedValue([]),
  writeUser: vi.fn().mockResolvedValue(),
}));

const app = createApp();
```

To:

```js
import { resetDb, makeMember, makeAttendance, tokenFor } from './helpers.js';

vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn().mockResolvedValue([]),
  fetchAttendances: vi.fn().mockResolvedValue([]),
  writeUser: vi.fn().mockResolvedValue(),
  getUserTemplateExists: vi.fn().mockResolvedValue(false),
}));

import * as deviceClient from '../src/modules/attendance/device.client.js';

const app = createApp();
```

- [ ] **Step 2: Write the failing tests**

Append this `describe` block to the end of `api/tests/attendance-api.test.js`, right before the final `describe('owner can also access attendance routes', ...)` block closes (i.e. add it as a new top-level block after that one, at the end of the file):

```js

describe('GET /api/members/:id/enroll-fingerprint/status', () => {
  it('returns enrolled: true when the device reports a template', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(true);
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enrolled: true });
  });

  it('returns enrolled: false when the device reports no template', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(false);
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enrolled: false });
  });

  it('is accessible to staff, not just owner', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(false);
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
  });

  it('returns a clear error when the device is not configured, instead of attempting a connection', async () => {
    await setSetting('k50Host', '');
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    const t = await tokenFor(app, 'staff');
    const res = await request(app)
      .get(`/api/members/${memberId}/enroll-fingerprint/status`)
      .set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DEVICE_NOT_CONFIGURED');
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd api && npx vitest run tests/attendance-api.test.js`
Expected: FAIL — 404 (route doesn't exist yet) instead of the expected statuses.

- [ ] **Step 4: Add the route**

In `api/src/modules/members/members.routes.js`, change the import on line 15:

```js
import { enrollFingerprint } from '../attendance/attendance.service.js';
```

To:

```js
import { enrollFingerprint, checkFingerprintEnrolled } from '../attendance/attendance.service.js';
```

Then add the new route right after the existing `POST /:id/enroll-fingerprint` route and before `export default router;`:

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

router.get(
  '/:id/enroll-fingerprint/status',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    const settings = await getSettings();
    const result = await checkFingerprintEnrolled(id, { host: settings.k50Host, port: settings.k50Port });
    res.json(result);
  }),
);

export default router;
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd api && npx vitest run tests/attendance-api.test.js`
Expected: PASS — all tests in the file, including the 4 new status-route tests.

- [ ] **Step 6: Commit**

```bash
git add api/src/modules/members/members.routes.js api/tests/attendance-api.test.js
git commit -m "$(cat <<'EOF'
feat: add GET /members/:id/enroll-fingerprint/status route

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: `EnrollFingerprintStep.jsx` — shared component

**Files:**
- Create: `web/src/components/EnrollFingerprintStep.jsx`

Per the design spec, this component is verified manually in the browser preview, not with new automated component tests (consistent with the rest of this app's frontend testing approach — only form/navigation logic in pages gets `vitest` component tests today).

- [ ] **Step 1: Create the component**

Create `web/src/components/EnrollFingerprintStep.jsx`:

```jsx
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 120000;

export default function EnrollFingerprintStep({ memberId, deviceUserId, showSkip = false, onDone }) {
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const intervalRef = useRef(null);
  const deadlineRef = useRef(null);

  function stopPolling() {
    clearInterval(intervalRef.current);
    intervalRef.current = null;
  }

  async function poll() {
    try {
      const { enrolled } = await api(`/members/${memberId}/enroll-fingerprint/status`);
      if (enrolled) {
        stopPolling();
        setStatus('enrolled');
        return;
      }
    } catch (err) {
      console.error('enrollment status check failed:', err.message);
    }
    if (Date.now() >= deadlineRef.current) {
      stopPolling();
      setStatus('timed-out');
    }
  }

  async function startEnroll() {
    setError('');
    setStatus('writing');
    try {
      await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
    } catch (err) {
      setError(err.message);
      setStatus('idle');
      return;
    }
    setStatus('polling');
    deadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
    intervalRef.current = setInterval(poll, POLL_INTERVAL_MS);
  }

  function cancelPolling() {
    stopPolling();
    setStatus('idle');
  }

  useEffect(() => () => stopPolling(), []);

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}

      {status === 'idle' && (
        <div className="form-actions">
          <button className="btn btn-sm" onClick={startEnroll}>
            {deviceUserId ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
          </button>
          {showSkip && (
            <button className="btn btn-ghost btn-sm" onClick={() => onDone()}>Skip for now</button>
          )}
        </div>
      )}

      {status === 'writing' && <p className="page-sub">Enrolling…</p>}

      {status === 'polling' && (
        <div className="form-actions">
          <p className="page-sub">Waiting for scan on device…</p>
          <button className="btn btn-ghost btn-sm" onClick={cancelPolling}>Cancel</button>
        </div>
      )}

      {status === 'enrolled' && (
        <div className="form-actions">
          <p>✓ Fingerprint added</p>
          <button className="btn btn-ghost btn-sm" onClick={startEnroll}>Re-enroll fingerprint</button>
          {showSkip && <button className="btn btn-sm" onClick={() => onDone()}>Continue</button>}
        </div>
      )}

      {status === 'timed-out' && (
        <div className="form-actions">
          <p className="error">No scan detected</p>
          <button className="btn btn-sm" onClick={startEnroll}>Try again</button>
          {showSkip && (
            <button className="btn btn-ghost btn-sm" onClick={() => onDone()}>Skip for now</button>
          )}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Manually verify in the browser preview**

With the dev servers running (`npm run dev:api`, `npm run dev:web`), this will be exercised end-to-end once Tasks 5 and 6 wire it in. Defer the manual check to the end of Task 6, Step 3.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/EnrollFingerprintStep.jsx
git commit -m "$(cat <<'EOF'
feat: add EnrollFingerprintStep shared polling component

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: `MemberForm.jsx` — 2-step Add Member wizard

**Files:**
- Modify: `web/src/pages/MemberForm.jsx`
- Test: `web/src/pages/MemberForm.test.jsx`

The design spec names this file `MemberNew.jsx`, which does not exist in this codebase. The actual Add Member page — which also handles Edit Member via the `editing` flag — is `web/src/pages/MemberForm.jsx`. This task modifies its `!editing` (Add Member) branch only; the `editing` (Edit Member) branch and its tests are unaffected.

- [ ] **Step 1: Update the two "add" tests that submit, to expect the new enrollment step**

In `web/src/pages/MemberForm.test.jsx`, change the `'hides trainer commission and does not send it for staff'` test:

```js
  it('hides trainer commission and does not send it for staff', async () => {
    h.auth.user = { role: 'staff' };
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.queryByLabelText('Trainer commission %')).toBeNull();
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).not.toHaveProperty('trainerCommissionPct');
  });
```

To:

```js
  it('hides trainer commission and does not send it for staff', async () => {
    h.auth.user = { role: 'staff' };
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.queryByLabelText('Trainer commission %')).toBeNull();
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await screen.findByRole('button', { name: 'Skip for now' });
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).not.toHaveProperty('trainerCommissionPct');
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
  });
```

Then change the `'submits a new member and goes to the profile'` test:

```js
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
```

To:

```js
  it('submits a new member, shows the enrollment step, then goes to the profile on skip', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await screen.findByRole('button', { name: 'Enroll fingerprint' });
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).toMatchObject({
      name: 'Ali Raza', phone: '03011234567', gender: 'male', packageId: 1, monthlyFee: 3000,
    });
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd web && npx vitest run src/pages/MemberForm.test.jsx`
Expected: FAIL — `screen.findByRole('button', { name: 'Skip for now' })` times out, because the current code navigates straight to the profile page without showing an enrollment step.

- [ ] **Step 3: Add the import and `newMemberId` state**

In `web/src/pages/MemberForm.jsx`, change:

```js
import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { PERIOD_LABELS, money } from '../lib/format.js';
```

To:

```js
import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import EnrollFingerprintStep from '../components/EnrollFingerprintStep.jsx';
import { PERIOD_LABELS, money } from '../lib/format.js';
```

Then change:

```js
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
```

To:

```js
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newMemberId, setNewMemberId] = useState(null);
```

- [ ] **Step 4: Stop navigating immediately after a successful add; advance to the enrollment step instead**

Change:

```js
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
            ...(isOwner ? { trainerCommissionPct: Number(form.trainerCommissionPct || 0) } : {}),
          },
        });
        navigate(`/members/${member.id}`);
      }
```

To:

```js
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
            ...(isOwner ? { trainerCommissionPct: Number(form.trainerCommissionPct || 0) } : {}),
          },
        });
        setNewMemberId(member.id);
      }
```

- [ ] **Step 5: Render the enrollment step once a new member has been created**

Change:

```js
  return (
    <>
      <PageHeader
        title={editing ? 'Edit member' : 'Add member'}
        sub={editing ? form.name : 'New members start on a trial'}
        back={editing ? { to: `/members/${id}`, label: form.name || 'Member' } : { to: '/members', label: 'Members' }}
      />
      <form className="card form-card" onSubmit={submit}>
```

To:

```js
  if (newMemberId) {
    return (
      <>
        <PageHeader
          title="Add member"
          sub="Scan the member's fingerprint on the K50 device"
          back={{ to: '/members', label: 'Members' }}
        />
        <EnrollFingerprintStep
          memberId={newMemberId}
          deviceUserId={null}
          showSkip
          onDone={() => navigate(`/members/${newMemberId}`)}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={editing ? 'Edit member' : 'Add member'}
        sub={editing ? form.name : 'New members start on a trial'}
        back={editing ? { to: `/members/${id}`, label: form.name || 'Member' } : { to: '/members', label: 'Members' }}
      />
      <form className="card form-card" onSubmit={submit}>
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd web && npx vitest run src/pages/MemberForm.test.jsx`
Expected: PASS — all tests in the file, including the 2 updated "add" tests.

- [ ] **Step 7: Commit**

```bash
git add web/src/pages/MemberForm.jsx web/src/pages/MemberForm.test.jsx
git commit -m "$(cat <<'EOF'
feat: add fingerprint enrollment step to Add Member flow

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: `memberTabs.jsx` — `AttendanceTab` replacement

**Files:**
- Modify: `web/src/pages/memberTabs.jsx`

No test file exercises `AttendanceTab`'s enroll button today (confirmed: only `MemberDetail.jsx` and `memberTabs.jsx` itself reference "Enroll fingerprint" / "enroll-fingerprint" under `web/src`, no test file does), so there is nothing to update here beyond manual verification in Step 2.

- [ ] **Step 1: Replace the enroll button + `window.alert` with `EnrollFingerprintStep`**

In `web/src/pages/memberTabs.jsx`, change the import line:

```js
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import FeeDialog from '../components/FeeDialog.jsx';
import { money, shortDate, PERIOD_LABELS } from '../lib/format.js';
```

To:

```js
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import FeeDialog from '../components/FeeDialog.jsx';
import EnrollFingerprintStep from '../components/EnrollFingerprintStep.jsx';
import { money, shortDate, PERIOD_LABELS } from '../lib/format.js';
```

Then replace the entire `AttendanceTab` function:

```js
export function AttendanceTab({ memberId, deviceUserId }) {
  const [rows, setRows] = useState(null);
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/attendance/member/${memberId}`).then(setRows).catch((e) => setError(e.message));
  }, [memberId]);

  async function enroll() {
    if (deviceUserId && !window.confirm('This member already has a fingerprint slot. Re-enroll and overwrite it?')) {
      return;
    }
    setEnrolling(true);
    setError('');
    try {
      await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
      window.alert('Enrolled. Now go to the K50 device itself (User Mgmt menu) to scan the fingerprint.');
    } catch (err) {
      setError(err.message);
    } finally {
      setEnrolling(false);
    }
  }

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}
      <button className="btn btn-sm" onClick={enroll} disabled={enrolling}>
        {enrolling ? 'Enrolling…' : deviceUserId ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
      </button>
      <div className="table-wrap" style={{ marginTop: '1rem' }}>
        <table className="table">
          <thead><tr><th>Date</th><th>Time</th></tr></thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id}>
                <td>{shortDate(r.checkedInAt)}</td>
                <td>{new Date(r.checkedInAt).toLocaleTimeString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No check-ins yet.</p>}
      </div>
    </div>
  );
}
```

With:

```js
export function AttendanceTab({ memberId, deviceUserId }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/attendance/member/${memberId}`).then(setRows).catch((e) => setError(e.message));
  }, [memberId]);

  return (
    <>
      {error && <p className="error">{error}</p>}
      <EnrollFingerprintStep memberId={memberId} deviceUserId={deviceUserId} onDone={() => {}} />
      <div className="card" style={{ marginTop: '1rem' }}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Time</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id}>
                  <td>{shortDate(r.checkedInAt)}</td>
                  <td>{new Date(r.checkedInAt).toLocaleTimeString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows && rows.length === 0 && <p className="empty">No check-ins yet.</p>}
        </div>
      </div>
    </>
  );
}
```

- [ ] **Step 2: Manually verify in the browser preview**

With `npm run dev:api` and `npm run dev:web` running:

1. Navigate to `/members/new`, fill in the form, save. Confirm the enrollment step appears with an "Enroll fingerprint" button and a "Skip for now" button.
2. Click "Enroll fingerprint". Confirm it shows "Waiting for scan on device…" with a "Cancel" button, and that the status endpoint is being polled (check the Network tab for repeated `GET /api/members/:id/enroll-fingerprint/status` calls roughly every 2 seconds).
3. Click "Cancel" and confirm it returns to the idle state with a "Re-enroll fingerprint" button.
4. Click "Skip for now" and confirm it navigates to the new member's profile page.
5. Open an existing member's profile, go to the Attendance tab, and confirm the same enrollment UI now appears above the check-in history table, with no "Skip for now" button (since `showSkip` is not passed there).
6. If a real K50 device is reachable at the configured host/port, scan a fingerprint on it after clicking "Enroll fingerprint" and confirm the UI transitions to "✓ Fingerprint added" within the next poll tick. If no device is reachable, confirm that after ~120 seconds it transitions to "No scan detected" with a "Try again" button.

- [ ] **Step 3: Run the full test suites to confirm nothing else broke**

Run: `cd api && npx vitest run`
Expected: PASS — all backend tests.

Run: `cd web && npx vitest run`
Expected: PASS — all frontend tests.

- [ ] **Step 4: Commit**

```bash
git add web/src/pages/memberTabs.jsx
git commit -m "$(cat <<'EOF'
feat: replace Attendance tab enroll alert with polling step

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```
