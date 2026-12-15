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
