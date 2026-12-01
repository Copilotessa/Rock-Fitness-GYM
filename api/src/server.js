import { createApp } from './app.js';
import { config } from './config.js';
import { refreshStatuses } from './modules/members/lifecycle.service.js';
import { syncAttendance } from './modules/attendance/attendance.service.js';
import { getSettings } from './modules/settings/settings.service.js';

const HOUR_MS = 60 * 60 * 1000;
const ATTENDANCE_POLL_MS = 20_000;

async function refresh() {
  try {
    const changed = await refreshStatuses();
    if (changed) console.log(`Status refresh updated ${changed} member(s)`);
  } catch (err) {
    console.error('Status refresh failed', err);
  }
}

async function pollAttendance() {
  try {
    const settings = await getSettings();
    if (!settings.k50Host) return;
    await syncAttendance({ host: settings.k50Host, port: settings.k50Port });
  } catch (err) {
    console.error('attendance poll failed:', err.message);
  }
}

createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
  refresh();
  setInterval(refresh, HOUR_MS);
  pollAttendance();
  setInterval(pollAttendance, ATTENDANCE_POLL_MS);
});
