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
  enrollment commands. For each pending command, the bridge writes the
  member's user record onto the device (assigning their `device_user_id`
  slot) and reports the result — `done` or `failed` — back to the cloud.

The bridge does **not** trigger or wait for a fingerprint scan. After staff
click "Enroll fingerprint" in the app and the bridge has written the slot,
staff must go to the device's own menu and scan the member's finger there.
The bridge has no way to know when that scan happens, and isn't designed to
wait for it.

## Shutdown

The process handles `SIGINT`/`SIGTERM` (e.g. Ctrl+C) by stopping both loops
and exiting cleanly.
