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
- **Checked physically (on-device `Comm` menu) and confirmed this unit does not support ADMS/cloud push.** The `Comm` menu has only two entries: `PC Connection` (Device ID, Comm Key) and `Ethernet` (IP, subnet, gateway, DNS, `TCP COMM.Port` = 4370, DHCP off). There is no "Cloud Server Setting"/"ADMS"/"Web Server Setting" option on this firmware. The device can only be reached by something on its own local network dialing in on port 4370 — it cannot call out to a server itself.
- **The app is being deployed off-prem (cloud-hosted), not run on the gym's LAN.** This was an open question when the device-polling architecture below was first drafted; it's now decided. Since the K50 can't push and the cloud API can't reach into the gym's NATed network, a local bridge process is required (see Architecture below) — the "moving the server off the gym's LAN" item previously listed as out of scope is now exactly what's happening, which is why this section was rewritten.
- Rock Fitness's API (`api/`) is Express 4 + Knex/mysql2 + zod; the web app (`web/`) is React 18 + React Router 6. Existing role model: `owner` and `staff`, with owner-only financial data already locked down (see Plan 4 staff lockdown).

## Architecture

The deployed API does **not** talk to the K50 directly — it's cloud-hosted and the device is only reachable on the gym's local network. Instead, a small **bridge process** runs on an always-on machine at the gym (the plan is to reuse the gym's existing front-desk PC, launched via a startup script/scheduled task rather than dedicated hardware) and does the actual device talking, using the same `node-zklib`-based logic originally written for an in-process poller. The bridge is outbound-only in both directions — it never accepts an inbound connection — so it works behind the gym's regular NAT/firewall with zero network configuration there.

**Note (carried over from the original design):** `node-zklib` only exposes reads (`getUsers`, `getAttendances`, etc.) — it has no method to write a user to the device. Rather than add a second, unvalidated library for this (the only npm alternative found, `zkteco-js`, is explicitly marked "not recommended for use in production" and doesn't check the device's reply for success), the enrollment write is implemented on top of `node-zklib`'s own documented `executeCmd(command, data)` raw-command method, using the standard ZK protocol "write user" command (opcode `CMD_USER_WRQ = 8`, a 72-byte payload). This keeps a single, already-hardware-validated dependency. See the Enrollment flow section for the exact field layout.

Two loops run inside the bridge process:
1. **Attendance push loop** — polls the K50 every ~20 seconds for new attendance logs (`getAttendances()`), then `POST`s any new ones to the cloud API's `/api/attendance/sync`.
2. **Command pull loop** — polls the cloud API's `GET /api/device-commands/pending` every ~5-10 seconds (short interval since a staff member is typically standing at the device waiting for an enroll to go through). When a pending command is returned, the bridge executes it against the K50 and reports the result back via `POST /api/device-commands/:id/result`.

Device connection settings (`host`, `port` for the K50, reachable only from the bridge's local network) and the bridge's own API credentials live in the existing Settings table / a bridge-specific config file, editable by the owner. Any device/staff can trigger an enrollment from anywhere (the web app just writes a pending command row) — only the bridge ever talks to the K50 directly.

```
Gym LAN                                              Internet
┌─────────────┐   poll ~20s (pull)   ┌─────────────┐       outbound HTTPS only       ┌──────────────┐
│   K50       │ <──────────────────  │  Bridge      │ ── attendance sync (push) ───> │  Cloud        │
│ (ZK proto,  │ ── attendance logs ─>│  process     │                                 │  Express API  │
│  port 4370, │                      │  (gym PC,    │ <── poll ~5-10s: pending cmds ─│               │
│  no ADMS)   │ <── enroll command ─ │  node-zklib) │ ── POST command result ───────>│               │
└─────────────┘                      └─────────────┘                                 └──────┬────────┘
                                                                                              │
                                                                                         writes to
                                                                                              │
                                                                                       ┌───────▼───────┐
                                                                                       │  MySQL:        │
                                                                                       │  attendance    │
                                                                                       │  device_commands│
                                                                                       │  members.      │
                                                                                       │  device_user_id│
                                                                                       │  settings      │
                                                                                       └────────────────┘
```

Any device (staff phone, laptop, the gym PC itself) reaches the app the normal way — through the cloud web app, which talks to the cloud API. The cloud API never talks to the K50 itself; it only ever reads/writes rows that the bridge separately polls.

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

### New table: `device_commands`

| Column | Type | Notes |
|---|---|---|
| `id` | increments, PK | |
| `type` | string | e.g. `enroll` (only type for now) |
| `member_id` | integer, FK → `members.id` | member this command is for |
| `device_user_id` | integer | the device slot id to assign/write |
| `status` | enum: `pending`, `done`, `failed` | starts `pending`; set by the bridge's result report |
| `error_message` | string, nullable | set when `status = 'failed'` |
| `created_at` | datetime | |
| `completed_at` | datetime, nullable | set when the bridge reports a result |

The web app inserts a `pending` row when staff click "Enroll fingerprint"; the bridge's command pull loop picks it up, executes it, and reports back. This decouples "who asked for the enrollment" (any device, anywhere) from "who can actually talk to the device" (only the bridge).

### Settings addition

- `k50Host` — string, nullable (e.g. `"192.168.1.201"`) — used by the **bridge**, not the cloud API, since only the bridge is on the device's local network.
- `k50Port` — integer, default `4370`
- `bridgeApiKey` — string, nullable — a token the bridge sends on every request to the cloud API (`/api/attendance/sync`, `/api/device-commands/pending`, `/api/device-commands/:id/result`) so these endpoints aren't open to the public internet. Generated once by the owner from Settings, pasted into the bridge's local config.

All owner-only to edit, same as other settings fields. If `k50Host`/`k50Port` are unset, the bridge simply skips its device-facing work for that cycle (treated as "device not configured yet") rather than erroring. If `bridgeApiKey` is unset or doesn't match what the bridge sends, the cloud API rejects the bridge's requests with 401 — this is the only auth these endpoints get, since there's no human staff session involved.

## Enrollment flow

**Correction (made while writing the implementation plan, before any code was written):** The original version of this section assumed the device library could remotely trigger a fingerprint scan and wait for the device to confirm it was captured. Research done while writing the plan found this isn't reliably supported: `node-zklib` (the package validated in the spike) exposes no enroll-and-wait method at all, and the closest comparable Python library's own docs warn that remote-triggered enrollment "doesn't work with some tcp ZK8 devices" — with the K50 not on its list of confirmed-working devices. The K50 is a standalone terminal with its own on-device "User Mgmt" menu where the actual fingerprint scan happens locally, with live feedback from the device itself ("place finger again"); there's no network command for the app to trigger or observe that scan. The flow below reflects that: the app's job is to assign the device user id and push the user's name to the device so the right slot exists; a staff member completes the actual scan at the device itself. The user confirmed this corrected flow before the implementation plan was written.

1. On a member's profile (member detail view), if `device_user_id` is null, show an **"Enroll fingerprint"** button. If already set, show **"Re-enroll fingerprint"** plus the device slot for troubleshooting visibility.
2. Clicking it calls `POST /api/members/:id/enroll-fingerprint`. Available to both `owner` and `staff`. This can be clicked from anywhere — the member's own phone, a staff laptop, or the gym PC itself — since it only ever talks to the cloud API, never the device.
3. Cloud API, on that request:
   - Rejects with a clear error immediately if no bridge has synced recently (see "bridge health" below) — no point queuing a command nothing will pick up.
   - Picks the next free device user id (smallest unused positive integer in range 1–3000, not already stored in any member's `device_user_id`). Collision-checking against the device's own live user list happens on the bridge side at execution time (step 5 below), since the cloud API can't reach the device directly.
   - Inserts a `device_commands` row: `{ type: 'enroll', member_id, device_user_id, status: 'pending' }`. Returns 202 with the assigned id and a "queued" status — not a synchronous success, since the actual write now happens on the bridge's next poll.
4. The web UI shows "Assigning device slot…" while the command is pending, polling `GET /api/device-commands/:id` every ~2-3s for a short window (e.g. up to ~20s, comfortably longer than the bridge's command-poll interval) until it flips to `done` or `failed`, then shows the same confirmation/error messaging as before (see step 6 below for the exact wording).
5. The bridge, on picking up a pending `enroll` command:
   - Re-checks the device's live user list via `getUsers()` to confirm no collision before writing (the cloud-side check in step 3 is a first pass only, since it can't see the device's current state).
   - Connects to the device and sends a raw ZK protocol "write user" command (`CMD_USER_WRQ`, opcode 8) via `node-zklib`'s `executeCmd(command, data)`, with a 72-byte payload: 16-bit `uid` (the assigned device user id) at offset 0, 16-bit `role` (0) at offset 2, 8-byte `password` (empty) at offset 3, 24-byte `name` at offset 11, 16-bit `cardno` (0) at offset 35, 4 reserved bytes at offset 40, and the 9-byte ASCII `userid` string (the assigned id, stringified) at offset 48 — no fingerprint data is sent, this just creates the slot. The device's reply is checked for the `CMD_ACK_OK` command code; a different code (e.g. `CMD_ACK_ERROR`) is treated as a failed write, not a success.
   - Reports the result back to the cloud API via `POST /api/device-commands/:id/result` with `{ status: 'done' }` or `{ status: 'failed', error_message }`.
6. Cloud API, on receiving that result: if `done`, saves `device_user_id` on the member (this didn't happen in step 3, which only queued the intent) and marks the command `done`; if `failed`, marks it `failed` with the error message. The web UI (still polling from step 4) then shows a confirmation message: *"Device slot #<id> assigned to <name>. Go to the fingerprint device and use User Mgmt to scan their fingerprint for this ID."* or an error naming what went wrong (e.g. "Couldn't reach the fingerprint device").
7. Re-enrolling a member whose `device_user_id` is already set queues the same kind of `enroll` command with the same id/name (idempotent — the device already has that slot, and the write simply overwrites the record) rather than assigning a new one; this is for recovering a renamed slot or confirming the assignment, not for re-scanning (the actual fingerprint re-scan, if needed, is done at the device, which overwrites its own stored template for that id regardless of what the app does).

## Sync (polling) flow

1. The bridge process starts on the gym PC (launched via a Windows Task Scheduler entry/startup script — see Architecture above) and, if `k50Host`/`k50Port` are configured, runs two independent loops for as long as the process is up: an **attendance push loop** (~20s interval) and a **command pull loop** (~5-10s interval, covered in the Enrollment flow above).
2. Each attendance cycle:
   - Connect to the device, call `getAttendances()`.
   - `POST` any new logs to the cloud API's `/api/attendance/sync` (the bridge tracks its own last-synced position locally — e.g. the timestamp of the last log it sent — to avoid re-sending the whole log every cycle).
   - Disconnect from the device after each cycle (don't hold the connection open between polls, to avoid tying up the device's limited connection slots).
3. Cloud API, on receiving a batch via `/api/attendance/sync`:
   - For each log not already present in `attendance` (checked by the `(device_user_id, checked_in_at)` unique constraint — insert-or-ignore, a safety net against the bridge re-sending something), resolve `member_id` by matching `device_user_id` against `members.device_user_id`.
   - If matched: snapshot the member's current status (active/inactive, using the existing member lifecycle status logic) into `member_status_at_checkin`.
   - If not matched: insert with `member_id = null`, `member_status_at_checkin = 'unknown'`.
4. **Bridge health:** every request the bridge makes to the cloud API (attendance sync or command poll, authenticated via `bridgeApiKey`) updates a `lastBridgeSeenAt` timestamp in Settings. If the *device* is unreachable from the bridge for a cycle, that's logged locally on the gym PC and simply retried next interval — it's a separate concern from the bridge process itself being down or unable to reach the internet, which is what `lastBridgeSeenAt` going stale actually indicates.
5. A small indicator (e.g. on the Settings page, near the device fields) shows "Last synced: <time>" or "Not yet connected" / "X minutes ago, may be offline" if `lastBridgeSeenAt` is older than ~2 minutes, so staff have visibility into whether the link is healthy — without this being alarmist for normal short blips.

## Dashboard & reports

- **Dashboard**: a "Today's check-ins" card showing count and a short list (member name + time), with inactive-member check-ins visually flagged (e.g. a warning badge/color), consistent with existing dashboard card patterns. Visible to both owner and staff (attendance is not owner-only financial data).
- **Unmatched check-ins**: a small section (dashboard or its own simple list view) showing recent `member_id = null` rows, so staff notice and can act on stray fingerprints (e.g. the installer's test finger, or a mis-enrolled slot) rather than them silently accumulating.
- **New report**: `attendance` added to the existing reports registry (`api/src/modules/reports/definitions/`), following the existing pattern (`{name, title, ownerOnly: false, usesRange: true, columns, run}`), listing check-ins over a date range with member name, time, and status-at-checkin; filterable by member and by status. Available to staff (not owner-only), matching the "attendance log" data being non-financial.

## Error handling (reviewed explicitly per your request — this is the checklist to verify against before shipping)

| Scenario | Behavior |
|---|---|
| Device unreachable during the bridge's attendance poll cycle | Logged locally on the gym PC, retried next cycle, no user-facing error. "Last synced" indicator on the Settings page goes stale only if `lastBridgeSeenAt` itself stops updating (see below) — a device-unreachable cycle alone doesn't necessarily mean that, since the bridge is still up and still polling the cloud API. |
| Bridge process itself down, or gym PC offline/asleep/no internet | `lastBridgeSeenAt` stops updating entirely (neither attendance syncs nor command polls arrive) — this is what the staleness indicator is actually watching for, distinct from "device unreachable but bridge is fine." Pending enroll commands simply sit `pending` until the bridge comes back and picks them up; nothing is lost. |
| Device unreachable when the bridge tries to execute a pending enroll command | Bridge reports `{ status: 'failed', error_message: 'device unreachable' }` back to the cloud API; UI (which had been polling the command's status) shows "Couldn't reach the fingerprint device." |
| `k50Host`/`k50Port` not configured | Bridge's device-facing work no-ops entirely (not an error state, just inactive) — it still polls the cloud API for commands but can't execute device ones; enroll requests get queued but eventually fail with "device not configured," surfaced via the same result-reporting path. |
| No bridge has synced recently (`lastBridgeSeenAt` stale) when staff try to enroll | Cloud API rejects the enroll request immediately with a clear "fingerprint bridge not connected" error, rather than queuing a command nothing will ever pick up. |
| Staff assigns a device slot but never actually scans the finger at the device | Not an error the app can detect (the scan happens entirely on-device, outside the app's visibility) — the member simply won't produce check-ins yet. The confirmation message after assigning a slot explicitly tells staff to go complete the scan at the device, and an unmatched/no-check-ins member is visible the same way any non-checking-in member is (no special handling needed). |
| Duplicate attendance log (same device log fetched twice across polls, or re-sent by the bridge after a restart) | Prevented via the `(device_user_id, checked_in_at)` unique constraint on the cloud side — insert is a no-op on conflict, regardless of how many times the bridge sends it. |
| Device log for an unknown/unmapped device user id | Stored with `member_id = null`, `member_status_at_checkin = 'unknown'`, surfaced in the unmatched check-ins list — never silently dropped, never crashes the bridge or the API. |
| Two staff try to enroll different members into the same device slot concurrently | Cloud-side next-free-id selection checks the `members` table; the bridge re-checks the device's live user list immediately before writing, to minimize collision; the device itself will simply overwrite if a collision still occurs in a rare race — treated as an accepted low-probability edge case given this is a single-gym, low-concurrency tool, not a defect to add locking for. |
| Device returns malformed/unexpected data (firmware quirks) | Bridge wraps each cycle's device calls in try/catch; a parse failure is logged locally and treated the same as "device unreachable" for that cycle, never crashes the bridge process. |
| Member is deleted after having a `device_user_id` | `attendance.member_id` FK allows null on delete (or member soft-delete, matching however the existing members table handles removal) — historical attendance rows are kept but become unmatched rather than being deleted or erroring. |
| Re-enrolling overwrites an active fingerprint by mistake | Re-enroll requires an explicit confirm step in the UI (not a one-click accidental overwrite), since it destroys the prior fingerprint template for that member's slot. |
| Bridge process restarts mid-cycle | Both loops are stateless between cycles (no in-progress state persisted beyond the attendance "last synced position," which is just a timestamp) — on restart the bridge simply starts polling again, and the cloud-side unique constraint means re-fetched attendance logs can't be duplicated. A command that was `pending` when the bridge restarted is simply picked up again on the next command-poll cycle. |
| Bridge's requests to the cloud API aren't authenticated, or use a stale/wrong key | Cloud API rejects with 401 if `bridgeApiKey` doesn't match Settings; the bridge logs this locally and keeps retrying with its configured key (an owner fixing a mismatched key in Settings resolves it on the bridge's next cycle, no restart needed on either side). |

## Out of scope (for this phase)

- Automatically deactivating/blocking a member at the device level — the K50 cannot enforce this physically regardless, so no device-side access control is attempted.
- Multi-device support (multiple K50s or other ZK terminals) — single device only for now.
- Making the bridge itself redundant/highly-available (e.g. automatic failover to a second bridge machine if the gym PC is off) — single bridge process only for now; if the gym PC is down, syncing and enrollment simply pause until it's back, which is an accepted limitation for a single-gym tool.
- Re-querying/mutating the existing 1 pre-existing device user/39 logs beyond normal sync — they'll simply show up as unmatched check-ins once polling starts, with no special migration step.
