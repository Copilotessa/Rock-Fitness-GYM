import { enrollFingerprint } from './zkDevice.js';
import { getPendingCommands, postCommandResult } from './cloudClient.js';
import { config } from './config.js';

// Remotely opens the device's fingerprint-capture UI for the assigned uid
// and waits (polling the device's own finger-template count) for staff to
// actually scan the member's finger on it, up to enrollScanTimeoutMs.
async function runEnrollCommand(command) {
  const uid = Number(command.device_user_id);
  try {
    await enrollFingerprint(config.k50Host, config.k50Port, {
      uid,
      name: `Member ${command.member_id}`,
      userId: String(uid),
      timeoutMs: config.enrollScanTimeoutMs,
      pollMs: config.enrollScanPollMs,
    });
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
