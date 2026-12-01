# K50 Fingerprint Attendance Integration — Design

## Goal

Connect the gym's ZKTeco K50 fingerprint terminal to Rock Fitness so that:
- Staff/owner can enroll a member's fingerprint directly from the member's profile.
- Check-ins on the device are automatically pulled into the app as attendance records, matched to members.
- Check-ins from members whose package/fees have lapsed are visibly flagged for staff, since the K50 is a standalone logger and cannot physically block entry.
- Attendance shows up on the dashboard and as a report, same way other data in the app does.

## Current state (as of this design)

- The K50 is reachable over TCP port 4370 using the ZK protocol. Confirmed working with both `pyzk` (Python) and `node-zklib` (Node, npm) against this exact unit: firmware `Ver 6.60 Apr 13 2022`, serial `ANM4245000243`, currently holding 1 enrolled user (an installer test fingerprint, not a member) and 39 attendance records.
- The device is not yet physically installed on the gym's real network. It was tested over a direct laptop-to-device Ethernet cable, with the device on its factory-default static IP `192.168.1.201`. The gym's eventual real IP for the device is unknown and will be set later when it's permanently wired in.
- Rock Fitness's API (`api/`) is Express 4 + Knex/mysql2 + zod; the web app (`web/`) is React 18 + React Router 6. Existing role model: `owner` and `staff`, with owner-only financial data already locked down (see Plan 4 staff lockdown).

## Architecture

The API talks to the K50 directly over the ZK protocol using the `node-zklib` npm package — no separate runtime or sidecar process. This was validated with a spike: `node-zklib` connected to the device and returned matching counts (1 user, 39 logs) to the already-proven `pyzk` check.

**Note (added while writing the implementation plan):** `node-zklib` only exposes reads (`getUsers`, `getAttendances`, etc.) — it has no method to write a user to the device. Rather than add a second, unvalidated library for this (the only npm alternative found, `zkteco-js`, is explicitly marked "not recommended for use in production" and doesn't check the device's reply for success), the enrollment write is implemented on top of `node-zklib`'s own documented `executeCmd(command, data)` raw-command method, using the standard ZK protocol "write user" command (opcode `CMD_USER_WRQ = 8`, a 72-byte payload). This keeps a single, already-hardware-validated dependency. See the Enrollment flow section for the exact field layout.

Two new pieces of server-side logic:
1. **Attendance poller** — a `setInterval`-based background job in the API process, polling the device every ~20 seconds for new attendance logs and writing them into a new `attendance` table.
2. **Enrollment command** — an on-demand, synchronous-feeling API call triggered from a member's profile, which sends a live fingerprint-enroll command to the device and waits (with a timeout) for the device to report success or failure.

Device connection settings (`host`, `port`) live in the existing Settings table, editable by the owner through the existing Settings page — this lets the IP be updated later (when the device moves to the gym's real network) without a deploy.

```
┌─────────────┐        poll every ~20s        ┌──────────────┐
│   K50       │ <───────────────────────────── │  Express API │
│ (ZK proto,  │ ── attendance logs (pull) ───> │  (poller +   │
│  port 4370) │                                 │   enroll     │
│             │ <── enroll command (on demand) │   endpoint)  │
└─────────────┘                                 └──────┬───────┘
                                                        │
                                                   writes to
                                                        │
                                                 ┌───────▼───────┐
                                                 │  MySQL:        │
                                                 │  attendance    │
                                                 │  members.      │
                                                 │  device_user_id│
                                                 │  settings      │
                                                 └────────────────┘
```

## Data model

### New table: `attendance`

| Column | Type | Notes |
|---|---|---|
| `id` | increments, PK | |
| `member_id` | integer, nullable, FK → `members.id` | null when the device's user id doesn't match any member (e.g. stray/installer fingerprint) |
| `device_user_id` | integer | the raw user id reported by the device for this log |
| `checked_in_at` | datetime | timestamp of the check-in, as reported by the device |
| `member_status_at_checkin` | enum: `active`, `inactive`, `unknown` | snapshotted at write time; `unknown` when `member_id` is null |
| `created_at` | datetime | when this row was written by the poller |

Unique constraint on (`device_user_id`, `checked_in_at`) to make poller writes idempotent (dedupe) — re-polling the same log twice must not create duplicate rows.

### `members` table addition

- `device_user_id` — integer, nullable, unique. The device-side fingerprint slot assigned to this member. Null until enrolled. The ZK protocol's "write user" command restricts this to the range 1–3000 (a 16-bit field), so the K50 supports at most 3000 enrolled users; next-free-id allocation must stay within that range and surface a clear "no free device slots" error if it's exhausted (not expected in practice for a single gym, but must not crash).

### Settings addition

- `k50Host` — string, nullable (e.g. `"192.168.1.201"`)
- `k50Port` — integer, default `4370`

Both owner-only to edit, same as other settings fields. If either is unset, the poller simply skips its cycle (treated as "device not configured yet") rather than erroring.

## Enrollment flow

**Correction (made while writing the implementation plan, before any code was written):** The original version of this section assumed the device library could remotely trigger a fingerprint scan and wait for the device to confirm it was captured. Research done while writing the plan found this isn't reliably supported: `node-zklib` (the package validated in the spike) exposes no enroll-and-wait method at all, and the closest comparable Python library's own docs warn that remote-triggered enrollment "doesn't work with some tcp ZK8 devices" — with the K50 not on its list of confirmed-working devices. The K50 is a standalone terminal with its own on-device "User Mgmt" menu where the actual fingerprint scan happens locally, with live feedback from the device itself ("place finger again"); there's no network command for the app to trigger or observe that scan. The flow below reflects that: the app's job is to assign the device user id and push the user's name to the device so the right slot exists; a staff member completes the actual scan at the device itself. The user confirmed this corrected flow before the implementation plan was written.

1. On a member's profile (member detail view), if `device_user_id` is null, show an **"Enroll fingerprint"** button. If already set, show **"Re-enroll fingerprint"** plus the device slot for troubleshooting visibility.
2. Clicking it calls `POST /api/members/:id/enroll-fingerprint`. Available to both `owner` and `staff`.
3. Server:
   - Rejects with a clear error immediately if `k50Host`/`k50Port` aren't configured in Settings.
   - Picks the next free device user id (smallest unused positive integer in range 1–3000, not already stored in any member's `device_user_id`, and not colliding with ids already enrolled on the device itself — checked via `getUsers()` before assigning).
   - Connects to the device and sends a raw ZK protocol "write user" command (`CMD_USER_WRQ`, opcode 8) via `node-zklib`'s `executeCmd(command, data)`, with a 72-byte payload: 16-bit `uid` (the assigned device user id) at offset 0, 16-bit `role` (0) at offset 2, 8-byte `password` (empty) at offset 3, 24-byte `name` at offset 11, 16-bit `cardno` (0) at offset 35, 4 reserved bytes at offset 40, and the 9-byte ASCII `userid` string (the assigned id, stringified) at offset 48 — no fingerprint data is sent, this just creates the slot. The device's reply is checked for the `CMD_ACK_OK` command code; a different code (e.g. `CMD_ACK_ERROR`) is treated as a failed write, not a success.
   - On success: saves `device_user_id` on the member, returns 200 with the assigned id.
   - On device-unreachable or other device error: returns an error immediately (fails fast, no retry loop), nothing is saved, member can retry.
4. The web UI shows a short-lived "Assigning device slot…" spinner while the request is in flight, then on success a confirmation message: *"Device slot #<id> assigned to <name>. Go to the fingerprint device and use User Mgmt to scan their fingerprint for this ID."* On error, a message naming what went wrong (e.g. "Couldn't reach the fingerprint device").
5. Re-enrolling a member whose `device_user_id` is already set re-sends the same `CMD_USER_WRQ` write with the same id/name (idempotent — the device already has that slot, and the write simply overwrites the record) rather than assigning a new one; this is for recovering a renamed slot or confirming the assignment, not for re-scanning (the actual fingerprint re-scan, if needed, is done at the device, which overwrites its own stored template for that id regardless of what the app does).

## Sync (polling) flow

1. On API server startup, a poller starts (if `k50Host`/`k50Port` are configured) and runs on a ~20 second interval for as long as the process is up.
2. Each cycle:
   - Connect to the device, call `getAttendances()`.
   - For each log not already present in `attendance` (checked by the `(device_user_id, checked_in_at)` unique constraint — insert-or-ignore), resolve `member_id` by matching `device_user_id` against `members.device_user_id`.
   - If matched: snapshot the member's current status (active/inactive, using the existing member lifecycle status logic) into `member_status_at_checkin`.
   - If not matched: insert with `member_id = null`, `member_status_at_checkin = 'unknown'`.
   - Disconnect from the device after each cycle (don't hold the connection open between polls, to avoid tying up the device's limited connection slots).
3. If the device is unreachable for a cycle: log the failure server-side, update an in-memory/DB "last successful sync" timestamp is *not* updated, and the poller simply retries on the next interval. No error surfaces to users during normal operation.
4. A small indicator (e.g. on the Settings page, near the device fields) shows "Last synced: <time>" or "Not yet connected" / "X minutes ago, may be offline" if the last successful sync is older than ~2 minutes, so staff have visibility into whether the link is healthy — without this being alarmist for normal short blips.

## Dashboard & reports

- **Dashboard**: a "Today's check-ins" card showing count and a short list (member name + time), with inactive-member check-ins visually flagged (e.g. a warning badge/color), consistent with existing dashboard card patterns. Visible to both owner and staff (attendance is not owner-only financial data).
- **Unmatched check-ins**: a small section (dashboard or its own simple list view) showing recent `member_id = null` rows, so staff notice and can act on stray fingerprints (e.g. the installer's test finger, or a mis-enrolled slot) rather than them silently accumulating.
- **New report**: `attendance` added to the existing reports registry (`api/src/modules/reports/definitions/`), following the existing pattern (`{name, title, ownerOnly: false, usesRange: true, columns, run}`), listing check-ins over a date range with member name, time, and status-at-checkin; filterable by member and by status. Available to staff (not owner-only), matching the "attendance log" data being non-financial.

## Error handling (reviewed explicitly per your request — this is the checklist to verify against before shipping)

| Scenario | Behavior |
|---|---|
| Device unreachable during a poll cycle | Logged server-side, retried next cycle, no user-facing error. "Last synced" indicator goes stale. |
| Device unreachable when enrolling | Enroll endpoint returns a clear error immediately (fails fast, doesn't hang waiting on a dead connection); UI shows "Couldn't reach the fingerprint device." |
| `k50Host`/`k50Port` not configured | Poller no-ops entirely (not an error state, just inactive); enroll endpoint returns a clear "Device not configured" error rather than attempting a connection. |
| Staff assigns a device slot but never actually scans the finger at the device | Not an error the app can detect (the scan happens entirely on-device, outside the app's visibility) — the member simply won't produce check-ins yet. The confirmation message after assigning a slot explicitly tells staff to go complete the scan at the device, and an unmatched/no-check-ins member is visible the same way any non-checking-in member is (no special handling needed). |
| Duplicate attendance log (same device log fetched twice across polls) | Prevented via the `(device_user_id, checked_in_at)` unique constraint — insert is a no-op on conflict. |
| Device log for an unknown/unmapped device user id | Stored with `member_id = null`, `member_status_at_checkin = 'unknown'`, surfaced in the unmatched check-ins list — never silently dropped, never crashes the poller. |
| Two staff try to enroll different members into the same device slot concurrently | Next-free-id selection re-checks both the `members` table and the device's live user list immediately before enrolling, to minimize collision; the device itself will simply overwrite if a collision still occurs in a rare race — treated as an accepted low-probability edge case given this is a single-gym, low-concurrency tool, not a defect to add locking for. |
| Device returns malformed/unexpected data (firmware quirks) | Poller wraps each cycle's device calls in try/catch; a parse failure is logged and treated the same as "device unreachable" for that cycle, never crashes the server process. |
| Member is deleted after having a `device_user_id` | `attendance.member_id` FK allows null on delete (or member soft-delete, matching however the existing members table handles removal) — historical attendance rows are kept but become unmatched rather than being deleted or erroring. |
| Re-enrolling overwrites an active fingerprint by mistake | Re-enroll requires an explicit confirm step in the UI (not a one-click accidental overwrite), since it destroys the prior fingerprint template for that member's slot. |
| Server restarts mid-poll-cycle | Poller is stateless between cycles (no in-progress state persisted) — on restart it simply starts polling again from "now," and the unique constraint means it can safely re-fetch recent logs without duplicating them. |

## Out of scope (for this phase)

- Automatically deactivating/blocking a member at the device level — the K50 cannot enforce this physically regardless, so no device-side access control is attempted.
- Multi-device support (multiple K50s or other ZK terminals) — single device only for now.
- Moving the server off the gym's LAN (cloud-hosted) — explicitly deferred; this design assumes the server runs on the same local network as the device.
- Re-querying/mutating the existing 1 pre-existing device user/39 logs beyond normal sync — they'll simply show up as unmatched check-ins once polling starts, with no special migration step.
