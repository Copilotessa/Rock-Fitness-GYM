# Fingerprint Enrollment Status Polling — Design

## Goal

Today, enrolling a member's fingerprint shows a one-shot alert ("Enrolled. Now go to the K50 device itself...") with no feedback on whether the scan actually happened. This spec adds a way for the app to ask the K50 device whether a fingerprint template now exists for a given user slot, and uses that to drive a "waiting for scan" UI — both as a step in the Add Member flow and as a replacement for the existing Attendance-tab enroll button.

Remotely triggering the device's own scan screen (`CMD_CAPTUREFINGER`) is explicitly out of scope here — it is unproven on the K50 and the user will test it separately. This spec only adds a way to *detect* that a scan (done manually at the device, as today) has completed.

## Architecture

The device write that creates a user slot (`enrollFingerprint` / `writeUser`, `CMD_USER_WRQ`) is unchanged. We add a parallel raw-protocol read, `CMD_USERTEMP_RRQ`, that asks the device "does this uid have a fingerprint template?" The frontend polls a new status endpoint every 2 seconds, for up to 120 seconds, after the enroll POST succeeds. A single reusable React component owns the whole wait-and-poll UI, used from both the Add Member wizard and the member profile's Attendance tab, so the behavior and look stay consistent.

## Components & data flow

**`api/src/modules/attendance/device.client.js`**
- New `getUserTemplateExists(host, port, uid)`:
  - Opens a device connection the same way `writeUser` does (`withDevice`).
  - Sends the raw command `CMD_USERTEMP_RRQ` (command code `9`) with a payload of `uid` (2 bytes LE) + finger index (1 byte, `0`) + flag (1 byte, `1`) — mirroring the existing `buildUserRecord`-style raw buffer construction already used for `CMD_USER_WRQ`.
  - Reads the reply's ACK code the same way `writeUser` does (`reply.readUInt16LE(0)`). `CMD_ACK_OK` (`2000`) with a data payload longer than the ACK header means a template exists; any other code (or a short/empty payload) means it does not.
  - Returns a boolean. Never throws for a normal "not found" reply — only for actual connection failures (same as the rest of `device.client.js`, left for the caller to handle).

**`api/src/modules/attendance/attendance.service.js`**
- New `checkFingerprintEnrolled(memberId, { host, port })`:
  - Throws `AppError(400, 'DEVICE_NOT_CONFIGURED', ...)` if `host` is empty, same guard as `enrollFingerprint`.
  - Looks up the member; throws `AppError(404, 'NOT_FOUND', ...)` if missing (same convention as `enrollFingerprint`).
  - If the member has no `device_user_id`, returns `{ enrolled: false }` without contacting the device.
  - Otherwise calls `deviceClient.getUserTemplateExists(host, port, Number(member.device_user_id))` and returns `{ enrolled: <result> }`.

**`api/src/modules/members/members.routes.js`**
- New route: `GET /api/members/:id/enroll-fingerprint/status`, same auth (staff + owner) as the existing `POST /:id/enroll-fingerprint`.
- Calls `checkFingerprintEnrolled(id, { host: settings.k50Host, port: settings.k50Port })` and returns its result as JSON.

**`web/src/components/EnrollFingerprintStep.jsx`** (new, shared)
- Props: `memberId`, `deviceUserId` (to know whether this is enroll vs re-enroll), `onDone` (called when the staff member is ready to move on, whether enrolled or skipped).
- States: `idle` (Enroll / Skip for now buttons) → `writing` (POST in flight) → `polling` (GET every 2s, "Waiting for scan on device…", Cancel button) → `enrolled` (checkmark, "Fingerprint added") or `timed-out` (120s elapsed, "No scan detected" with Try again / Skip for now).
- Cancel during polling just stops the interval and returns to a settled state (member already has the device slot from the POST, same as today) — it does not attempt to undo the device write.
- Clears its polling interval on unmount.

**`web/src/pages/MemberNew.jsx`** (Add Member)
- Becomes a 2-step flow. Step 1 is the existing form; on successful save, it keeps the returned `memberId` and advances to Step 2 instead of navigating away immediately.
- Step 2 renders `EnrollFingerprintStep`. Its `onDone` navigates to the new member's detail page, exactly where Add Member already lands today.

**`web/src/pages/memberTabs.jsx`** (`AttendanceTab`)
- Replaces the current "Enroll fingerprint" button + `window.alert` with `EnrollFingerprintStep`, `onDone` being a no-op (the tab already stays where it is).

## Error handling

- **Device not configured:** the status GET throws the same `DEVICE_NOT_CONFIGURED` error as the POST; the step shows "Fingerprint device not configured" instead of starting to poll.
- **Device unreachable during a poll tick:** that tick's request fails silently (logged, same style as `syncAttendance`'s existing `console.error` on poll failure) and polling continues to the next tick rather than aborting the whole window.
- **No `device_user_id` yet when status is checked:** returns `enrolled: false` rather than erroring (guards a state that shouldn't normally occur, since the POST always runs first).
- **Component unmounts mid-poll:** polling interval is cleared on unmount — no orphaned timers, no state updates after unmount.

## Testing

- `api/tests/attendance-service.test.js`: `checkFingerprintEnrolled` — returns `enrolled: true`/`false` based on a mocked `getUserTemplateExists`, returns `enrolled: false` when `device_user_id` is null, throws `DEVICE_NOT_CONFIGURED` when host is empty.
- `api/tests/attendance-api.test.js`: `GET /api/members/:id/enroll-fingerprint/status` — 200 with `enrolled` true/false, 400 when device not configured, accessible to staff (not just owner).
- Frontend: manual verification in the browser preview (consistent with how the rest of this app's UI is tested), not new component tests.

## Out of scope

- Remotely triggering the device's own fingerprint-scan screen (`CMD_CAPTUREFINGER`) — to be tested separately by the user against the real K50 before any decision to build on it.
- Any change to the existing device-write (`POST /enroll-fingerprint`) behavior or its device-not-configured guard.
