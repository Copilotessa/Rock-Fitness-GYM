import { config } from './config.js';
import { startAttendanceLoop } from './attendanceLoop.js';
import { startCommandLoop } from './commandLoop.js';

console.log(`K50 bridge starting — device at ${config.k50Host}:${config.k50Port}, cloud at ${config.cloudApiUrl}`);

const attendanceTimer = startAttendanceLoop();
const commandTimer = startCommandLoop();

console.log('K50 bridge running. Attendance and command loops started.');

function shutdown(signal) {
  console.log(`K50 bridge received ${signal}, shutting down.`);
  clearInterval(attendanceTimer);
  clearInterval(commandTimer);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
