import { enrollFingerprint, deleteUser } from './zkDevice.js';
import { getPendingCommands, postCommandResult } from './cloudClient.js';
import { config } from './config.js';

// Remotely triggers the device's fingerprint-capture mode for the assigned
// uid and waits for the member to scan their finger (3 presses), up to
// enrollScanTimeoutMs. No one needs to be at the device's own menu.
async function runEnrollCommand(command) {
  const uid = Number(command.device_user_id);
  console.log(`command loop: picked up enroll command ${command.id} (uid ${uid}), starting capture...`);
  try {
    await enrollFingerprint(config.k50Host, config.k50Port, {
      uid,
      name: `Member ${command.member_id}`,
      userId: String(uid),
      timeoutMs: config.enrollScanTimeoutMs,
    });
    console.log(`command loop: enroll command ${command.id} (uid ${uid}) succeeded`);
    await postCommandResult(command.id, { status: 'done' });
  } catch (err) {
    console.log(`command loop: enroll command ${command.id} (uid ${uid}) failed: ${err.message}`);
    try {
      await postCommandResult(command.id, { status: 'failed', errorMessage: err.message });
    } catch (postErr) {
      // The cloud may have already recorded a result for this command (e.g. a
      // concurrent bridge instance got there first) - log and move on rather
      // than let a reporting failure crash the whole command loop.
      console.error(`command loop: failed to report result for command ${command.id}:`, postErr.message);
    }
  }
}

// Removes the member's fingerprint/uid record from the device so the slot
// can be reassigned later.
async function runDeleteCommand(command) {
  const uid = Number(command.device_user_id);
  try {
    await deleteUser(config.k50Host, config.k50Port, uid);
    await postCommandResult(command.id, { status: 'done' });
  } catch (err) {
    try {
      await postCommandResult(command.id, { status: 'failed', errorMessage: err.message });
    } catch (postErr) {
      console.error(`command loop: failed to report result for command ${command.id}:`, postErr.message);
    }
  }
}

let cycleInFlight = false;

export async function runCommandCycle() {
  if (cycleInFlight) return;
  cycleInFlight = true;
  try {
    let commands;
    try {
      commands = await getPendingCommands();
    } catch (err) {
      console.error('command loop: failed to fetch pending commands:', err.message);
      return;
    }
    for (const command of commands) {
      if (command.type === 'enroll') await runEnrollCommand(command);
      else if (command.type === 'delete') await runDeleteCommand(command);
    }
  } finally {
    cycleInFlight = false;
  }
}

// An enroll command can block one cycle for up to enrollScanTimeoutMs, far
// longer than commandPollMs, so the next cycle is scheduled only after the
// current one finishes (rather than via setInterval) to avoid fetching and
// running the same still-pending command concurrently.
export function startCommandLoop() {
  let stopped = false;
  const tick = async () => {
    await runCommandCycle();
    if (!stopped) timer = setTimeout(tick, config.commandPollMs);
  };
  let timer = setTimeout(tick, 0);
  return { stop: () => { stopped = true; clearTimeout(timer); } };
}
